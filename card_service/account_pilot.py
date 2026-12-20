"""Local-only v2 routes. No production startup, migration, provider secrets or host parameter."""
from contextlib import contextmanager
import hashlib
import json
from pathlib import Path
import tempfile

from account_server import AccountAPI, AccountVault
from archive import MAX_BYTES, decode, validate
from friend_rooms import SCHEMA, handle, need
from free_access import FREE, FreeAccess
from features import invite_key
from server import running, tls_context
from lab_tls import issue_local_cert, PRIVATE


def encode(namespace, payload):
    need(namespace in ('cards.v1','brawl.v1') and type(payload) is dict)
    try:
        raw = json.dumps(payload, sort_keys=True, separators=(',',':'), ensure_ascii=False, allow_nan=False).encode()
    except (ValueError,UnicodeError,RecursionError):
        need(False,'invalid_save',422)
    if namespace=='cards.v1':
        validate(raw)
    else:
        need(payload.keys() <= {'rounds','solo','team','boss','series','modes','picks','naiwa'})
        for k,v in payload.items():
            if k in ('modes','picks'):
                need(type(v) is dict and all(i in ('0123' if k=='modes' else '0123456')
                     and len(i)==1 and type(n) is int and n==1 for i,n in v.items()))
            elif k=='naiwa':
                need(type(v) is bool)
            elif k=='rounds':
                need(type(v) is int and 0<=v<2**31)
            else:
                need(type(v) is int and v==1)
    return raw


def snapshot(db, owner, op, p, now):
    need(op in ('get','put'))
    need(set(p)==({'namespace'} if op=='get' else {'namespace','expected','payload'}))
    ns=p['namespace']
    need(ns in ('cards.v1','brawl.v1'))
    row=db.execute('SELECT * FROM continuity WHERE owner=? AND ns=?',(owner,ns)).fetchone()
    rev=row['rev'] if row else 0
    if op=='get':
        if not row:
            return dict(namespace=ns,revision=0)
        payload=decode(row['body'])
        need(hashlib.sha256(encode(ns,payload)).hexdigest()==row['checksum'],'corrupt',409)
        return dict(namespace=ns,revision=rev,payload=payload,sha256=row['checksum'],savedAt=row['saved'])
    need(type(p['expected']) is int and p['expected']==rev,'revision_conflict',409)
    raw=encode(ns,p['payload'])
    checksum=hashlib.sha256(raw).hexdigest()
    db.execute('''INSERT INTO continuity VALUES(?,?,?,?,?,?) ON CONFLICT(owner,ns) DO UPDATE SET
        rev=excluded.rev,body=excluded.body,checksum=excluded.checksum,saved=excluded.saved''',
        (owner,ns,rev+1,raw,checksum,now))
    return dict(namespace=ns,revision=rev+1,sha256=checksum,savedAt=now)


class PilotVault(AccountVault):
    def issue_for(self, models, seconds=900):
        need(models and all(m in FREE for m in models) and len(set(models))==len(models))
        code=self.issue(seconds)
        with self.connection(write=True) as db:
            db.execute('INSERT INTO offer VALUES(?,?)',(invite_key(code),json.dumps(models)))
        return code

    @staticmethod
    def attach(db, owner, digest):
        offer=db.execute('SELECT models FROM offer WHERE digest=?',(digest,)).fetchone()
        if offer:
            db.execute('INSERT INTO entitlement VALUES(?,?,?)',
                       (owner,offer[0],db.execute('SELECT binding FROM invite_access WHERE owner=?',
                                                 (owner,)).fetchone()[0]))
            db.execute('DELETE FROM offer WHERE digest=?',(digest,))

    def _registered(self, db, owner, account, code, now):
        reply=super()._registered(db,owner,account,code,now)
        if code is not None:
            self.attach(db,owner,code)
        return reply

    def redeem(self, token, code):
        key=invite_key(code)
        with self.connection(write=True) as db:
            owner=self.owner(db,token)
            need(not db.execute('SELECT 1 FROM invite_access WHERE owner=?',(owner,)).fetchone(),
                 'already_bound',409)
            now=int(self.clock())
            self._consume_invite(db,key,now)
            self._bind(db,owner,now)
            self.attach(db,owner,key)
        return self.current(token)


class PilotAPI(AccountAPI):
    def route(self):
        if not self.path.startswith('/pilot/'):
            return super().route()
        need(self.command=='POST' and 'Origin' not in self.headers and 'Transfer-Encoding' not in self.headers,
             'native_only',403)
        auth=self.headers.get_all('Authorization',[])
        need(len(auth)==1 and auth[0].startswith('Bearer '),'session_expired',401)
        group,sep,op=self.path[7:].partition('/')
        need(sep and group in ('save','social','free','release'),'not_found',404)
        self.server.limit('pilot',600)
        p=decode(self.body(MAX_BYTES+1024 if group=='save' else 2048))
        need(type(p) is dict)
        vault=self.server.vault
        with vault.connection(write=op not in ('view','inbox','find','get','policy','usage','ticket','status')) as db:
            uid=vault.owner(db,auth[0][7:])
            account=db.execute('SELECT name FROM accounts WHERE id=?',(uid,)).fetchone()[0]
            need(p.pop('target',None)==account,'wrong_account',403)
            now=int(vault.clock())
            if group=='save':
                result=snapshot(db,uid,op,p,now)
            elif group=='social':
                if op=='find':
                    self.server.limit('exact_search',15)
                result=handle(db,uid,op,p,now)
            elif group=='free':
                if op=='ticket':
                    need(self.headers.get('X-Lingda-Direct')=='1','native_only',403)
                result=vault.access.request(db,uid,op,p)
            else:
                need(op=='status' and not p)
                result=dict(vault.release,refreshedAt=now)
            return dict(result,target=account)


@contextmanager
def sandbox(clock):
    with tempfile.TemporaryDirectory(prefix='lingda-pilot-') as tmp:
        root=Path(tmp)
        cert=issue_local_cert(root)
        vault=PilotVault(root/'isolated.sqlite',clock=clock)
        vault.init()
        with vault.connection(write=True) as db:
            db.execute('CREATE TABLE offer(digest BLOB PRIMARY KEY, models TEXT NOT NULL)')
            db.execute('CREATE TABLE entitlement(owner INTEGER PRIMARY KEY REFERENCES invite_access(owner) ON DELETE CASCADE, models TEXT, binding TEXT)')
            for statement in SCHEMA:
                db.execute(statement)
            db.execute('''CREATE TABLE continuity(owner INTEGER REFERENCES accounts(id),ns TEXT,
                rev INTEGER,body BLOB,checksum TEXT,saved INTEGER, PRIMARY KEY(owner,ns))''')
        vault.access=FreeAccess(vault)
        vault.release=dict(simulation=True,revision=1,baseBuild=10113,targetBuild=10114,
                           configVersion=1,revokedBuilds=[],withdrawn=False,rollbackOf=None)
        with running(vault,tls=tls_context(cert,root/PRIVATE),handler=PilotAPI) as port:
            yield vault,port,cert
