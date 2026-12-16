"""Explicitly enabled loopback-only account assignments. No production issuer or upstream."""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from archive import Problem, decode

ORIGIN = 'https://127.0.0.1:38121/v1'
MODELS = {'text':('mock-dialogue', 'mock-dialogue-2'),
          'image':('mock-image',), 'video':('mock-video',)}
IDENTIFIER = re.compile(r'[0-9a-f]{32}')


def valid(ok, status=400, detail='bad_assignment'):
    if not ok:
        raise Problem(status, detail)


def check_models(models):
    valid(type(models) is dict and models and all(
        kind in MODELS and model in MODELS[kind] for kind,model in models.items()))
    return models


def scope(row):
    valid(row['origin']==ORIGIN,503)
    models = check_models(decode(row['models'].encode('utf-8')))
    return dict(binding=row['binding'], models=models, expires=row['expires'])


def associated(owner, row):
    return json.dumps([owner, row['name'], row['origin'], scope(row)],sort_keys=True).encode()


def protect(path):
    # Kept outside the DB and any deployment artifacts. No export or provision-by-API.
    if not path.exists():
        try:
            with os.fdopen(os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'wb') as out:
                out.write(AESGCM.generate_key(bit_length=256))
        except FileExistsError:
            pass
    valid(path.is_file() and not path.is_symlink() and path.stat().st_size==32,503)
    if os.name!='nt':
        valid(not path.stat().st_mode & 0o077,503)
    return AESGCM(path.read_bytes())


class Assignments:
    """Only the dedicated synthetic account DB can opt in. The app listener cannot edit bindings."""
    def __init__(self, lab):
        self.vault = lab.vault
        self.root = Path(lab.vault.path).resolve().parent
        if self.root == Path(__file__).resolve().parent or self.root in Path(__file__).resolve().parents:
            raise ValueError('Use a dedicated private fixture directory')
        with self.vault.connection(write=True) as db:
            valid(db.execute('SELECT format FROM synthetic_rewards').fetchone()[0]=='points-lab-v2',503)
            db.execute('''CREATE TABLE IF NOT EXISTS account_routes(
                owner INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
                binding TEXT NOT NULL UNIQUE, name TEXT NOT NULL UNIQUE, origin TEXT NOT NULL,
                models TEXT NOT NULL, expires INTEGER NOT NULL, encrypted BLOB NOT NULL)''')
        self.cipher = protect(self.root/'assignment-wrap.bin')
        self.issuer_db = self.root/'mock-issuer.sqlite'
        with closing(sqlite3.connect(self.issuer_db)) as db:
            db.execute('''CREATE TABLE IF NOT EXISTS mock_credentials(
                name TEXT UNIQUE NOT NULL, verification BLOB PRIMARY KEY NOT NULL, expires INTEGER NOT NULL)''')
            db.commit()

    def describe(self, owner):
        valid(type(owner) is int and 0 < owner < 2**53)
        with self.vault.connection() as db:
            valid(db.execute('SELECT 1 FROM accounts WHERE id=?',(owner,)).fetchone(),404)
            row=db.execute('SELECT * FROM account_routes WHERE owner=?',(owner,)).fetchone()
            current = None
            if row:
                current = dict(**scope(row), name=row['name'], expired=row['expires']<=self.vault.clock())
        return dict(current=current, models=MODELS, origin=ORIGIN)

    def bind(self, owner, previous, name, origin, models, minutes):
        valid(type(owner) is int and 0 < owner < 2**53 and type(name) is str and
              re.fullmatch(r'[a-z][a-z0-9-]{2,31}',name) and not name.startswith(('sk-','ak-')))
        valid(origin==ORIGIN and type(minutes) is int and 1 <= minutes <= 1440)
        valid(type(previous) is str and (not previous or IDENTIFIER.fullmatch(previous)))
        check_models(models)
        # The independent simulated issuer creates a fresh named, expiring key. Only
        # a hash lives with the upstream. Rotation/unbinding does not revoke it there.
        secret = b'fixture_' + secrets.token_urlsafe(32).encode('ascii')
        with self.vault.connection(write=True) as db:
            now=int(self.vault.clock())
            valid(db.execute('SELECT 1 FROM account_info WHERE owner=? AND enabled=1',(owner,)).fetchone(),409)
            old=db.execute('SELECT binding FROM account_routes WHERE owner=?',(owner,)).fetchone()
            valid((old[0] if old else '')==previous,409,'assignment_changed')
            row=dict(binding=secrets.token_hex(16),name=name,origin=origin,
                     models=json.dumps(models,sort_keys=True),expires=now+minutes*60)
            nonce=secrets.token_bytes(12)
            sealed=nonce+self.cipher.encrypt(nonce,secret,associated(owner,row))
            # Do not expose a binding until the external issuer has acknowledged it.
            try:
                with closing(sqlite3.connect(self.issuer_db)) as provider:
                    provider.execute('DELETE FROM mock_credentials WHERE expires<=?',(now,))
                    provider.execute('INSERT INTO mock_credentials VALUES(?,?,?)',
                                     (name,hashlib.sha256(secret).digest(),row['expires']))
                    provider.commit()
            except sqlite3.IntegrityError:
                raise Problem(409,'duplicate_alias') from None
            db.execute('DELETE FROM account_routes WHERE owner=?',(owner,))
            db.execute('INSERT INTO account_routes VALUES(?,?,?,?,?,?,?)',
                       (owner,row['binding'],name,origin,row['models'],row['expires'],sealed))
            db.execute("INSERT INTO operator_changes VALUES(?,?,'assign',?,'bound')",
                       (now,owner,'bound' if old else 'empty'))
        return self.describe(owner)

    def remove(self, owner, previous):
        valid(type(owner) is int and 0 < owner < 2**53 and type(previous) is str and IDENTIFIER.fullmatch(previous))
        with self.vault.connection(write=True) as db:
            valid(db.execute('DELETE FROM account_routes WHERE owner=? AND binding=?',
                             (owner,previous)).rowcount==1,409,'assignment_changed')
            db.execute("INSERT INTO operator_changes VALUES(?,?,'assign','bound','empty')",
                       (int(self.vault.clock()),owner))
        return dict(ok=True)

    def resolve(self, token, request=None):
        with self.vault.connection() as db:
            owner=self.vault.owner(db, token)
            now=int(self.vault.clock())
            row=db.execute('SELECT * FROM account_routes WHERE owner=? AND expires>?',(owner,now)).fetchone()
            if request is None:
                return dict(route=scope(row) if row else None, now=now)
            valid(type(request) is dict and set(request)=={'binding','kind','model'})
            valid(row and request['binding']==row['binding'],403,'assignment_expired')
            data=scope(row)
            kind=request['kind']
            valid(isinstance(kind,str) and kind in data['models'] and data['models'][kind]==request['model'],
                  403,'model_restricted')
            blob=row['encrypted']
            value=self.cipher.decrypt(blob[:12],blob[12:],associated(owner,row))
            # This authenticated native-only response never enters a WebView callback.
            return dict(**request, origin=ORIGIN, expires=data['expires'], now=now,
                        credential=value.decode('ascii'))
