"""Single-account snapshots with per-session access and transactional compare-and-swap."""
from contextlib import contextmanager
import hashlib
import hmac
import re
import secrets
import sqlite3
import time

from archive import SPEC, Problem, digest, validate
from features import (Features, schema, cleanup, invite_key, consent_state, TERMS_VERSION,
                      PROFILE_FORMAT, profile)

ACCOUNT = re.compile(r'test-[a-z0-9][a-z0-9-]{1,23}')
ROUNDS = 600_000
DB_VERSION = 1
APP_ID = 0x4C444353  # LDCS. Refuse unrelated SQLite files even if user_version matches.


def derive(password, salt):
    return hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt, ROUNDS)


class Vault(Features):
    application_id = APP_ID
    account_pattern = ACCOUNT
    password_min = 12
    terms_version = TERMS_VERSION
    open_registration = False

    def __init__(self, path, ttl=1800, clock=time.time):
        self.path, self.ttl, self.clock = path, ttl, clock

    @contextmanager
    def connection(self, write=False):
        db = sqlite3.connect(self.path, timeout=3, isolation_level=None)
        try:
            db.row_factory = sqlite3.Row
            db.execute('PRAGMA foreign_keys=ON')
            db.execute('PRAGMA synchronous=FULL')
            db.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
            yield db
            db.commit()
        finally:
            db.close()  # Uncommitted writes roll back, including any failed version checks.

    def init(self):
        with self.connection(write=True) as db:
            version = db.execute('PRAGMA user_version').fetchone()[0]
            owner = db.execute('PRAGMA application_id').fetchone()[0]
            if version and owner != self.application_id:
                raise RuntimeError('Database belongs to a different service')
            if version not in (0, DB_VERSION):
                raise RuntimeError('Unsupported card database version')
            if not version:
                if owner or db.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone():
                    raise RuntimeError('Refusing to initialize a nonempty database')
                db.execute('PRAGMA application_id='+str(self.application_id))
                db.execute('''CREATE TABLE accounts(
                  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, salt BLOB NOT NULL,
                  verifier BLOB NOT NULL, generation INTEGER NOT NULL DEFAULT 1)''')
                db.execute('''CREATE TABLE sessions(
                  key BLOB PRIMARY KEY NOT NULL, owner INTEGER NOT NULL REFERENCES accounts(id),
                  expires INTEGER NOT NULL)''')
                db.execute('CREATE INDEX session_owner ON sessions(owner)')
                db.execute('''CREATE TABLE cards(
                  owner INTEGER PRIMARY KEY REFERENCES accounts(id),
                  revision INTEGER NOT NULL CHECK(revision>0), saved INTEGER NOT NULL,
                  checksum TEXT NOT NULL, content BLOB NOT NULL)''')
                db.execute('PRAGMA user_version=1')
            schema(db)
            cleanup(db, int(self.clock()))

    def _credentials(self, account, password):
        if not (isinstance(account, str) and self.account_pattern.fullmatch(account)):
            raise Problem(400, 'invalid_login_format')
        self._valid_password(password)

    def _valid_password(self, password):
        if not (isinstance(password, str) and self.password_min <= len(password) <= 128 and
                password.isprintable() and password.strip()):
            raise Problem(400, 'invalid_login_format')

    def create(self, account, password, invitation=None, *, nickname=None, registered=False):
        self._credentials(account, password)
        code = None if invitation is None else invite_key(invitation)
        # Avoid expensive password hashing for invalid invites. Consumption still happens
        # inside the same write transaction as account creation and issuing the session.
        if code is not None:
            with self.connection() as db:
                if not db.execute('SELECT 1 FROM invites WHERE digest=? AND expires>?',
                                  (code, int(self.clock()))).fetchone():
                    raise Problem(400, 'invalid_invite')
        salt = secrets.token_bytes(16)
        verifier = derive(password, salt)
        with self.connection(write=True) as db:
            now = int(self.clock())
            if code is not None:
                self._consume_invite(db, code, now)
            try:
                owner = db.execute('INSERT INTO accounts(name,salt,verifier) VALUES(?,?,?)',
                                   (account, salt, verifier)).lastrowid
            except sqlite3.IntegrityError:
                raise Problem(409, 'account_exists') from None
            db.execute('INSERT INTO account_info(owner,created,nickname,terms_version) VALUES(?,?,?,?)',
                       (owner, now, nickname, self.terms_version if registered else None))
            if registered:
                return self._registered(db, owner, account, code, now)

    def _registered(self, db, owner, account, code, now):
        return self._session(db, owner, account)

    def _consume_invite(self, db, code, now):
        if not db.execute('DELETE FROM invites WHERE digest=? AND expires>?', (code, now)).rowcount:
            raise Problem(400, 'invalid_invite')

    def add(self, account, password):
        self.create(account, password)

    def register(self, params):
        fields = {'account', 'nickname', 'password', 'invite', 'termsVersion'}
        if self.open_registration and type(params) is dict and 'invite' not in params:
            params = dict(params, invite='')
        if type(params) is not dict or set(params) != fields:
            raise Problem(400, 'invalid_registration')
        if params['termsVersion'] != self.terms_version:
            raise Problem(400, 'terms_required')
        if not isinstance(params['account'], str) or not self.account_pattern.fullmatch(params['account']):
            raise Problem(400, 'invalid_account')
        nickname = params['nickname']
        if (not isinstance(nickname, str) or not 1 <= len(nickname) <= 24 or
                nickname != nickname.strip() or not nickname.isprintable()):
            raise Problem(400, 'invalid_nickname')
        try:
            self._credentials(params['account'], params['password'])
        except Problem:
            raise Problem(400, 'invalid_password') from None
        invite = params['invite']
        if self.open_registration and invite == '':
            invite = None
        else:
            invite_key(invite)  # Reject null, malformed codes and missing lab invitations.
        return self.create(params['account'], params['password'], invite, nickname=nickname, registered=True)

    def _session(self, db, owner, account):
        token = secrets.token_urlsafe(32)
        key, expires = self.key(token), int(self.clock()) + self.ttl
        db.execute('INSERT INTO sessions VALUES(?,?,?)', (key, owner, expires))
        nickname = db.execute('SELECT nickname FROM account_info WHERE owner=?', (owner,)).fetchone()[0]
        reply = dict(account=account, token=token, expiresAt=expires, stats=consent_state(db, owner, key))
        if nickname:
            reply['nickname'] = nickname
        return reply

    def revoke(self, account):
        with self.connection(write=True) as db:
            if not db.execute('UPDATE accounts SET generation=generation+1 WHERE name=?', (account,)).rowcount:
                raise Problem(404, 'no_test_account')
            db.execute('DELETE FROM sessions WHERE owner=(SELECT id FROM accounts WHERE name=?)', (account,))

    def login(self, account, password):
        self._credentials(account, password)
        with self.connection() as db:
            row = db.execute('SELECT * FROM accounts WHERE name=?', (account,)).fetchone()
        return self._password_session(row, password)

    def _password_session(self, row, password, valid_binding=None):
        proof = derive(password, row['salt'] if row else bytes(16))
        if not row or not hmac.compare_digest(proof, row['verifier']):
            raise Problem(401, 'invalid_login')
        with self.connection(write=True) as db:
            now = int(self.clock())
            db.execute('DELETE FROM sessions WHERE expires<=?', (now,))
            if not db.execute('SELECT 1 FROM accounts a JOIN account_info i ON i.owner=a.id WHERE a.id=? AND a.generation=? AND i.enabled=1',
                              (row['id'], row['generation'])).fetchone():
                raise Problem(401, 'session_expired')
            if valid_binding is not None and not valid_binding(db, row['id']):
                raise Problem(401, 'invalid_login')
            return self._session(db, row['id'], row['name'])

    @staticmethod
    def key(token):
        if not isinstance(token, str) or not re.fullmatch(r'[A-Za-z0-9_-]{43}', token):
            raise Problem(401, 'session_expired')
        return hashlib.sha256(token.encode('ascii')).digest()

    def owner(self, db, token):
        row = db.execute('SELECT s.owner FROM sessions s JOIN account_info i ON i.owner=s.owner WHERE s.key=? AND s.expires>? AND i.enabled=1',
                         (self.key(token), int(self.clock()))).fetchone()
        if not row:
            raise Problem(401, 'session_expired')
        return row['owner']

    def logout(self, token):
        with self.connection(write=True) as db:
            self.owner(db, token)
            db.execute('DELETE FROM sessions WHERE key=?', (self.key(token),))
        return {'signedOut': True}

    @staticmethod
    def _snapshot(kind):
        if kind == 'profile':
            return 'profiles', PROFILE_FORMAT, profile
        if kind == 'cards':
            return 'cards', SPEC['format'], validate
        raise Problem(404, 'not_found')

    def read(self, token, content, kind='cards'):
        table, fmt, check = self._snapshot(kind)
        with self.connection() as db:
            owner = self.owner(db, token)
            fields = 'revision,saved,checksum' + (',content' if content else '')
            row = db.execute('SELECT '+fields+' FROM '+table+' WHERE owner=?', (owner,)).fetchone()
            if not row:
                return dict(revision=0, format=fmt)
            result = dict(revision=row['revision'], savedAt=row['saved'],
                          sha256=row['checksum'], format=fmt)
            if content:
                raw = row['content']
                if not isinstance(raw, bytes) or not hmac.compare_digest(digest(raw), row['checksum']):
                    raise Problem(409, 'damaged_save')
                check(raw)
                result['payload'] = raw.decode('utf-8')
            return result

    def put(self, token, expected, raw, kind='cards'):
        table, fmt, check = self._snapshot(kind)
        with self.connection() as db:
            self.owner(db, token)
        check(raw)
        checksum = digest(raw)
        with self.connection(write=True) as db:
            owner = self.owner(db, token)
            row = db.execute('SELECT revision FROM '+table+' WHERE owner=?', (owner,)).fetchone()
            if expected != (row['revision'] if row else 0):
                raise Problem(409, 'revision_conflict')
            now = int(self.clock())
            db.execute('INSERT INTO '+table+'''(owner,revision,saved,checksum,content) VALUES(?,?,?,?,?)
                       ON CONFLICT(owner) DO UPDATE SET revision=excluded.revision, saved=excluded.saved,
                       checksum=excluded.checksum, content=excluded.content''',
                       (owner, expected + 1, now, checksum, raw))
        return dict(revision=expected + 1, savedAt=now, sha256=checksum, format=fmt)
