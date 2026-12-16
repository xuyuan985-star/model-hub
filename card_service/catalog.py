"""Private metadata only. No binary, install command, provider address or arbitrary URL is accepted."""
import argparse
import datetime
import json
import os
from pathlib import Path
import re
import secrets

from archive import Problem, decode, digest

CAP = 64 * 1024
PACKAGE = 'app.modelhub.trial'
KINDS = ('cards', 'profile')
GROUPS = {
    'app': {'ui','data','reader','game','tools','other'},
    'work': {'tools','search','files','voice','tasks','other'},
}
SCHEMA = (
    '''CREATE TABLE IF NOT EXISTS catalog_history (
        generation INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL,
        signer TEXT NOT NULL, checksum TEXT NOT NULL, content BLOB NOT NULL)''',
    '''CREATE TABLE IF NOT EXISTS reminders (
        owner INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        code TEXT NOT NULL, kind TEXT NOT NULL, expires INTEGER NOT NULL)''',
)


def check(ok, reason='invalid_catalog'):
    if not ok:
        raise Problem(422, reason)


def shape(d, keys):
    check(type(d) is dict and set(d)==set(keys.split()))


def short(s,n,empty=False):
    check(type(s) is str and len(s)<=n and (empty or s.strip()) and
          all(ch.isprintable() or ch=='\n' for ch in s) and
          not re.search(r'(://|[<>]|data:|javascript:)',s,re.I))


def valid_hash(s):
    check(type(s) is str and re.fullmatch('[0-9a-f]{64}',s))


def bounded(n,low,high):
    check(type(n) is int and low <= n <= high)


def version(v):
    check(type(v) is str and re.fullmatch(r'\d{1,6}(\.\d{1,6}){1,3}',v,re.ASCII))


def validate_release(doc, signer):
    shape(doc,'packageName version versionCode signerSha256 size sha256 notes tag patches publishedAt')
    check(type(doc['publishedAt']) is str and re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z',doc['publishedAt']))
    try:
        datetime.datetime.strptime(doc['publishedAt'],'%Y-%m-%dT%H:%M:%SZ')
    except ValueError:
        raise Problem(422,'invalid_catalog') from None
    check(doc['packageName']==PACKAGE)
    version(doc['version'])
    check(doc['tag']=='v'+doc['version'])
    short(doc['notes'],1024,True)
    bounded(doc['versionCode'],2,2147483647)
    bounded(doc['size'],1024,2147483647)
    valid_hash(doc['signerSha256'])
    check(doc['signerSha256']==signer,'unexpected_signer')
    valid_hash(doc['sha256'])
    check(type(doc['patches']) is list and 1<=len(doc['patches'])<=12)
    sources=set()
    for patch in doc['patches']:
        shape(patch,'format name size sha256 fromVersion fromVersionCode fromSize fromSha256')
        check(patch['format']=='ld-apk-v1')
        version(patch['fromVersion'])
        bounded(patch['fromVersionCode'],1,doc['versionCode']-1)
        bounded(patch['fromSize'],1024,2147483647)
        bounded(patch['size'],96,doc['size']-1)
        valid_hash(patch['sha256'])
        valid_hash(patch['fromSha256'])
        check(len({patch['fromSha256'],patch['sha256'],doc['sha256']})==3)
        expected='delta-{}-{}-{}.ldp'.format(patch['fromVersionCode'],patch['fromSha256'][:16],doc['sha256'][:16])
        check(patch['name']==expected and expected not in sources)
        sources.add(expected)


def validate(raw,signer):
    check(isinstance(raw,bytes) and len(raw)<=CAP)
    doc=decode(raw)
    shape(doc,'format source release plugins notices')
    check(doc['format']=='pilot-catalog-v1' and doc['source']=='fixture')
    validate_release(doc['release'],signer)
    check(type(doc['plugins']) is list and len(doc['plugins'])<=80)
    seen=set()
    for entry in doc['plugins']:
        shape(entry,'id name version kind category description')
        check(type(entry['id']) is str and re.fullmatch('[a-z0-9][a-z0-9-]{0,47}',entry['id']))
        check(type(entry['kind']) is str and entry['kind'] in GROUPS and type(entry['category']) is str
              and entry['category'] in GROUPS[entry['kind']])
        key=(entry['kind'],entry['id'])
        check(key not in seen)
        seen.add(key)
        short(entry['name'],32)
        short(entry['description'],140,True)
        version(entry['version'])
    check(type(doc['notices']) is list and len(doc['notices'])<=5)
    for n in doc['notices']:
        shape(n,'title body')
        short(n['title'],56)
        short(n['body'],450)
    return doc


def checked(row):
    if not row:
        raise Problem(404,'no_catalog')
    raw=row['content']
    if not isinstance(raw,bytes) or digest(raw)!=row['checksum']:
        raise Problem(409,'damaged_catalog')
    validate(raw,row['signer'])
    return raw


def latest(db):
    return db.execute('SELECT * FROM catalog_history ORDER BY generation DESC LIMIT 1').fetchone()


def publish(vault, expected, signer, raw=None, rollback=None):
    if (raw is None)==(rollback is None):
        raise ValueError('Use a source file or one retained generation')
    with vault.connection(write=True) as db:
        current=latest(db)
        if (current['generation'] if current else 0)!=expected:
            raise Problem(409,'revision_conflict')
        if current and current['signer']!=signer:
            raise Problem(409,'unexpected_signer')
        if rollback is not None:
            check(rollback<expected)
            raw=checked(db.execute('SELECT * FROM catalog_history WHERE generation=?',(rollback,)).fetchone())
        doc=validate(raw,signer)
        normalized=json.dumps(doc,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode('utf8')
        check(len(normalized)<=CAP)
        if current and rollback is None:
            # Only the explicit rollback action may move the preview to a previous release.
            try:
                old=validate(checked(current),signer)['release']
            except Problem:
                raise Problem(409,'damaged_catalog') from None
            new=doc['release']
            check(new['versionCode']>=old['versionCode'])
            if new['versionCode']==old['versionCode']:
                check(new['sha256']==old['sha256'] and new['size']==old['size'])
        revision=db.execute('INSERT INTO catalog_history(created,signer,checksum,content) VALUES(?,?,?,?)',
                            (int(vault.clock()),signer,digest(normalized),normalized)).lastrowid
        db.execute('DELETE FROM catalog_history WHERE generation NOT IN (SELECT generation FROM catalog_history ORDER BY generation DESC LIMIT 4)')
    return revision


def read(vault,token):
    with vault.connection() as db:
        vault.owner(db,token)
        row=latest(db)
        raw=checked(row)
        return dict(generation=row['generation'],createdAt=row['created'],sha256=row['checksum'],payload=raw.decode('utf8'))


def reminder(vault,token,method,params=None):
    # Only a fixed, foreground inbox notice. Never accept a command, an Android target or arbitrary content.
    with vault.connection(write=True) as db:
        owner=vault.owner(db,token)
        now=int(vault.clock())
        db.execute('DELETE FROM reminders WHERE expires<=?',(now,))
        row=db.execute('SELECT code,kind,expires FROM reminders WHERE owner=?',(owner,)).fetchone()
        if method=='POST':
            if not (type(params) is dict and set(params)=={'kind','confirmed'} and
                    params['kind'] in KINDS and params['confirmed'] is True):
                raise Problem(400,'invalid_reminder')
            if row:
                raise Problem(409,'reminder_exists')
            table='cards' if params['kind']=='cards' else 'profiles'
            if not db.execute('SELECT 1 FROM '+table+' WHERE owner=?',(owner,)).fetchone():
                raise Problem(409,'missing_backup')
            code=secrets.token_hex(12)
            db.execute('INSERT INTO reminders VALUES(?,?,?,?)',(owner,code,params['kind'],now+300))
            return dict(id=code,kind=params['kind'],expiresAt=now+300)
        if method=='PUT':
            if not (type(params) is dict and set(params)=={'id','action'} and params['action'] in ('cancel','seen')):
                raise Problem(400,'invalid_reminder')
            if not row or params['id']!=row['code']:
                raise Problem(409,'no_reminder')
            db.execute('DELETE FROM reminders WHERE owner=?',(owner,))
            return dict(done=True)
        if method!='GET':
            raise Problem(405,'not_allowed')
        if row:
            return dict(id=row['code'],kind=row['kind'],expiresAt=row['expires'])
        return dict(empty=True)


def main():
    os.umask(0o077)
    from storage import Vault
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--db',type=Path,required=True)
    parser.add_argument('--signer',required=True)
    parser.add_argument('--expected',type=int,required=True)
    group=parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--source',type=Path)
    group.add_argument('--rollback',type=int)
    args=parser.parse_args()
    if not args.db.is_file():
        parser.error('Use an existing isolated vault')
    v=Vault(args.db)
    v.init()
    if args.source and args.source.stat().st_size>CAP:
        parser.error('Catalog exceeds 64 KiB')
    try:
        print('New preview generation',publish(v,args.expected,args.signer,
              args.source.read_bytes() if args.source else None,args.rollback))
    except Problem as error:
        parser.exit(1,error.code+'\n')


if __name__=='__main__':
    main()
