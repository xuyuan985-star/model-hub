"""Public registration and authenticated account API, bound only to loopback behind an HTTPS reverse proxy."""
import argparse
import getpass
import hashlib
import json
import logging
import secrets
import tempfile
from urllib.parse import urlsplit
import os
from pathlib import Path
import re
import signal
import sys
import threading

from archive import Problem, decode
from server import API, LocalServer, running
from storage import Vault
import phone_binding
from friend_rooms import SCHEMA, account_room, tick_arena
from shutil import which
from features import WINDOW, cleanup, consent_state, invite_key

PORT = 38119
TERMS = 'account-v1'
PRESENCE = 'session-v1'
# SQLite INTEGER sentinel for permanent pool stock and grants. Never sent as a client timestamp.
POOL_PERMANENT = (1 << 63) - 1
CAPABILITIES = dict(service='lingda-account', api=1, termsVersion=TERMS, openRegistration=True, publicPool=1, poolXp=1,
                    friendRooms=1 if which('node') else 0)
CAPABILITIES['friendMatches'] = CAPABILITIES['friendRooms']
CAPABILITIES['roomArena'] = 2 if CAPABILITIES['friendRooms'] else 0


def provider_document(url, model, key, expires):
    # Only the local operator sets the destination. Never take it from the app.
    if not (type(url) is str and len(url) <= 384 and
            re.fullmatch(r'https://[a-z0-9][a-z0-9.-]+[a-z0-9](?::[0-9]{1,5})?(?:/[a-zA-Z0-9_-]+)*', url)
            and (urlsplit(url).port or 443) <= 65535 and urlsplit(url).port != 0
            and type(model) is str and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_./:-]{0,127}', model)
            and type(key) is str and re.fullmatch(r'[!-~]{12,1024}', key)
            and type(expires) is int and expires > 0):
        raise ValueError('Invalid provider')
    return dict(base=url, model=model, key=key, expires=expires)


class AccountVault(Vault):
    application_id = 0x4C444143  # LDAC, deliberately incompatible with the card lab
    account_console = True
    account_pattern = re.compile(r'[a-z][a-z0-9_-]{3,23}')
    terms_version = TERMS
    open_registration = True
    password_min = 6

    def init(self):
        super().init()
        with self.connection(write=True) as db:
            self.phone_key = phone_binding.initialize(db, self.path)
            self.phone_mode = phone_binding.configuration(self.path)
            for statement in SCHEMA:
                db.execute(statement)
            db.execute('''CREATE TABLE IF NOT EXISTS invite_access(
                owner INTEGER PRIMARY KEY REFERENCES accounts(id),
                binding TEXT NOT NULL UNIQUE, claimed INTEGER NOT NULL)''')
            db.execute('''CREATE TABLE IF NOT EXISTS pool_requests(
                owner INTEGER PRIMARY KEY REFERENCES accounts(id),
                route TEXT NOT NULL CHECK(route IN ('xp','promo')),
                status TEXT NOT NULL CHECK(status IN ('pending','active','revoked')),
                binding TEXT UNIQUE, expires INTEGER, checksum BLOB)''')
            db.execute('''CREATE TABLE IF NOT EXISTS pool_used_keys(
                fingerprint BLOB PRIMARY KEY NOT NULL)''')
            db.execute('''CREATE TABLE IF NOT EXISTS pool_stock(
                binding TEXT PRIMARY KEY NOT NULL, expires INTEGER NOT NULL,
                checksum BLOB NOT NULL, broken INTEGER NOT NULL DEFAULT 0)''')
            db.execute('''CREATE INDEX IF NOT EXISTS pool_next ON pool_stock(broken,expires)''')
            db.execute('''CREATE TABLE IF NOT EXISTS pool_reservations(
                binding TEXT PRIMARY KEY NOT NULL REFERENCES pool_stock(binding) ON DELETE CASCADE,
                owner INTEGER NOT NULL REFERENCES accounts(id))''')
            db.execute('''CREATE TABLE IF NOT EXISTS pool_rotation(
                binding TEXT PRIMARY KEY NOT NULL, expires INTEGER NOT NULL, checksum BLOB NOT NULL,
                assigned INTEGER NOT NULL DEFAULT 0, broken INTEGER NOT NULL DEFAULT 0)''')
            if 'slot' not in {r[1] for r in db.execute('PRAGMA table_info(pool_requests)')}:
                db.execute('ALTER TABLE pool_requests ADD COLUMN slot TEXT REFERENCES pool_rotation(binding)')
            # Operational liveness is aggregate-only. Do not create legacy
            # opt-in records or expose timestamps on individual user rows.
            db.execute('''CREATE TABLE IF NOT EXISTS session_presence(
                key BLOB PRIMARY KEY NOT NULL REFERENCES sessions(key) ON DELETE CASCADE,
                seen INTEGER NOT NULL)''')
            db.execute('''CREATE TRIGGER IF NOT EXISTS forget_presence
                AFTER UPDATE OF epoch ON account_info WHEN NEW.epoch != OLD.epoch
                BEGIN DELETE FROM session_presence
                WHERE key IN (SELECT key FROM sessions WHERE owner=NEW.owner); END''')
            self._clear_presence(db, int(self.clock()))

    @staticmethod
    def _clear_presence(db, now):
        db.execute('DELETE FROM session_presence WHERE seen<? OR seen>?', (now-WINDOW, now))

    def purge(self):
        with self.connection(write=True) as db:
            now = int(self.clock())
            cleanup(db, now)
            phone_binding.clean(db, now)
            tick_arena(db, now)
            db.execute('DELETE FROM rooms WHERE until<=?', (now,))
            self._clear_presence(db, now)

    @staticmethod
    def _presence_count(db, now, active, args):
        # The read-only console can also be pointed at a pre-upgrade database.
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='session_presence'").fetchone():
            return Vault._presence_count(db, now, active, args)
        return db.execute(active + '''SELECT COUNT(*) FROM (
            SELECT owner FROM active UNION
            SELECT s.owner FROM session_presence p JOIN sessions s ON s.key=p.key
            JOIN account_info i ON i.owner=s.owner
            WHERE s.expires>? AND i.enabled=1 AND p.seen BETWEEN ? AND ?)''',
            args + (now, now-WINDOW, now)).fetchone()[0]

    @staticmethod
    def _allowed(state):
        # A legacy withdrawal increments the account epoch. Never undo it
        # through a login, upgrade, second device or a late request.
        return state['revision'] == 1 or state['granted']

    def stats(self, token, action='read', params=None):
        if action == 'read':
            state = super().stats(token)
            if self._allowed(state):
                state['presence'] = PRESENCE
            return state
        if action != 'pulse' or type(params) is not dict or params.get('version') != PRESENCE:
            return super().stats(token, action, params)
        with self.connection(write=True) as db:
            owner, key = self.owner(db, token), self.key(token)
            state = consent_state(db, owner, key)
            if (set(params) != {'version', 'revision'} or type(params['revision']) is not int or
                    params['revision'] != state['revision'] or not self._allowed(state)):
                raise Problem(403, 'stats_inactive')
            db.execute('''INSERT INTO session_presence(key,seen) VALUES(?,?)
                          ON CONFLICT(key) DO UPDATE SET seen=excluded.seen''', (key, int(self.clock())))
            return dict(ok=True, window=WINDOW)

    @property
    def provider_file(self):
        return Path(self.path).parent / 'invite-provider.json'

    def configure(self, url, model, key, days, *, phone_tools=False, news_translation=True):
        if (type(days) is not int or not 1 <= days <= 3650 or
                type(phone_tools) is not bool or type(news_translation) is not bool):
            raise ValueError('Invalid expiry')
        data = provider_document(url.rstrip('/'), model, key, int(self.clock()) + days*86400)
        data.update(phoneTools=phone_tools, newsTranslation=news_translation)
        data['revision'] = secrets.token_hex(16)
        path = self.provider_file
        # Serialize both operator commands so simultaneous changes cannot reuse a pool key.
        with self.connection(write=True) as db:
            if db.execute('SELECT 1 FROM pool_used_keys WHERE fingerprint=?',
                          (hashlib.sha256(key.encode()).digest(),)).fetchone():
                raise ValueError('Already assigned to the public pool')
            with tempfile.NamedTemporaryFile('w', dir=path.parent, delete=False) as out:
                json.dump(data, out)
                out.flush()
                os.fsync(out.fileno())
            os.replace(out.name, path)

    def _invite_provider(self):
        path = self.provider_file
        if path.is_symlink() or (os.name != 'nt' and path.stat().st_mode & 0o077):
            raise ValueError('Unsafe provider file')
        with path.open(encoding='utf8') as f:
            data = json.loads(f.read(4096))
        if not isinstance(data, dict) or not isinstance(data.get('key'), str):
            raise ValueError('Invalid provider file')
        return data

    def _access(self, db, owner, direct):
        row = db.execute('SELECT binding FROM invite_access WHERE owner=?', (owner,)).fetchone()
        if not row:
            return {'active': False}
        now = int(self.clock())
        try:
            data = self._invite_provider()
            cfg = provider_document(data['base'], data['model'], data['key'], data['expires'])
            phone, news = data.get('phoneTools', False), data.get('newsTranslation', True)
            if type(phone) is not bool or type(news) is not bool:
                raise ValueError()
            if cfg['expires'] <= now:
                return dict(active=False, state='expired')
            revision = data['revision']
            if type(revision) is not str or not re.fullmatch('[0-9a-f]{32}', revision):
                raise ValueError()
        except (ValueError, TypeError, KeyError, OSError):
            return dict(active=False, state='pending')
        binding = hashlib.sha256((row[0]+revision).encode('ascii')).hexdigest()[:32]
        reply = dict(active=True, binding=binding, now=now, expires=min(now+86400,cfg['expires']),
                     model=cfg['model'], host=urlsplit(cfg['base']).hostname,
                     phoneTools=phone, newsTranslation=news)
        if direct:
            reply.update(base=cfg['base'], credential=cfg['key'])
        return reply

    def _bind(self, db, owner, now):
        db.execute('INSERT INTO invite_access VALUES(?,?,?)', (owner, secrets.token_hex(16), now))

    def _pool_file(self, binding):
        if not re.fullmatch('[0-9a-f]{32}', binding):
            raise ValueError('Invalid binding')
        return Path(self.path).parent / ('pool-' + binding + '.json')

    def _pool_document(self, row):
        # The client sees its own opaque grant, never another account's handle.
        slot = row['slot'] if 'slot' in row.keys() else None
        path = self._pool_file(slot or row['binding'])
        if path.is_symlink() or (os.name != 'nt' and path.stat().st_mode & 0o077):
            raise ValueError('Invalid pool file')
        with path.open('rb') as f:
            raw = f.read(4097)
        if len(raw) > 4096 or hashlib.sha256(raw).digest() != row['checksum']:
            raise ValueError('Invalid pool document')
        cfg = provider_document(**json.loads(raw))
        if cfg['expires'] != row['expires']:
            raise ValueError('Invalid pool expiry')
        return cfg

    def _pool(self, db, owner, requested=None):
        """Read public metadata, or one exact live binding for a native text request."""
        row = db.execute('SELECT * FROM pool_requests WHERE owner=?', (owner,)).fetchone()
        if not row:
            return dict(state='none')
        result = dict(state=row['status'], route=row['route'])
        if row['status'] != 'active':
            return result
        now = int(self.clock())
        if row['expires'] <= now:
            return dict(result, state='expired')
        try:
            cfg = self._pool_document(row)
        except (OSError, ValueError, TypeError, KeyError):
            return dict(result, state='unavailable')
        result.update(binding=row['binding'], model=cfg['model'], host=urlsplit(cfg['base']).hostname,
                      now=now, expires=min(now+86400, cfg['expires']))
        if requested == row['binding']:
            result.update(active=True, base=cfg['base'], credential=cfg['key'],
                          phoneTools=False, newsTranslation=False)
        return result

    def share_xp_keys(self, fingerprints):
        """Operator migration for an explicit set of permanent, distributable XP keys."""
        with self.connection(write=True) as db:
            pending = set(fingerprints)
            for table, condition, issued in (
                ('pool_requests', "route='xp' AND status='active' AND slot IS NULL", 1),
                ('pool_stock', 'broken=0 AND binding NOT IN (SELECT binding FROM pool_reservations)', 0),
            ):
                rows = db.execute(f'SELECT * FROM {table} WHERE {condition} AND expires=? ORDER BY rowid',
                                  (POOL_PERMANENT,)).fetchall()
                for row in rows:
                    cfg = self._pool_document(row)
                    fp = hashlib.sha256(cfg['key'].encode()).digest()
                    if fp not in pending:
                        continue
                    db.execute('INSERT INTO pool_rotation(binding,expires,checksum,assigned) VALUES(?,?,?,?)',
                               (row['binding'], row['expires'], row['checksum'], issued))
                    if issued:
                        db.execute('UPDATE pool_requests SET slot=binding WHERE owner=?', (row['owner'],))
                    else:
                        db.execute('DELETE FROM pool_stock WHERE binding=?', (row['binding'],))
                    pending.remove(fp)
            if pending:
                raise ValueError('Missing or ineligible XP keys')

    def claim_pool_xp(self, token):
        """Serialize XP assignments. Reading an existing grant never advances rotation."""
        with self.connection(write=True) as db:
            owner = self.owner(db, token)
            current = self._pool(db, owner)
            if current['state'] not in ('none', 'pending', 'expired'):
                return dict(pool=current)
            # Explicit reservations are private. Rotation only considers shared keys.
            while True:
                now = int(self.clock())
                row = db.execute("""SELECT s.*,0 shared FROM pool_stock s LEFT JOIN pool_reservations r
                    ON r.binding=s.binding WHERE s.broken=0 AND s.expires>? AND (r.owner IS NULL OR r.owner=?)
                    ORDER BY r.owner IS NULL,s.expires,s.rowid LIMIT 1""", (now, owner)).fetchone()
                if not row:
                    row = db.execute("""SELECT *,1 shared FROM pool_rotation WHERE broken=0 AND expires>?
                        ORDER BY assigned,rowid LIMIT 1""", (now,)).fetchone()
                if not row:
                    return dict(pool=dict(state='empty',route='xp'))
                try:
                    self._pool_document(row)
                    break
                except (OSError, ValueError, TypeError, KeyError):
                    table = 'pool_rotation' if row['shared'] else 'pool_stock'
                    db.execute(f'UPDATE {table} SET broken=1 WHERE binding=?', (row['binding'],))
            old = db.execute('SELECT binding FROM pool_requests WHERE owner=? AND slot IS NULL', (owner,)).fetchone()
            slot = row['binding'] if row['shared'] else None
            binding = secrets.token_hex(16) if slot else row['binding']
            db.execute("""INSERT INTO pool_requests(owner,route,status,binding,expires,checksum,slot)
                VALUES(?,'xp','active',?,?,?,?) ON CONFLICT(owner) DO UPDATE SET
                route='xp',status='active',binding=excluded.binding,expires=excluded.expires,
                checksum=excluded.checksum,slot=excluded.slot""", (owner, binding, row['expires'], row['checksum'], slot))
            if slot:
                db.execute('UPDATE pool_rotation SET assigned=assigned+1 WHERE binding=?', (slot,))
            else:
                db.execute('DELETE FROM pool_stock WHERE binding=?', (binding,))
            result = self._pool(db, owner)
        if old and old['binding']:
            self._pool_file(old['binding']).unlink(missing_ok=True)
        return dict(pool=result)

    def apply_pool(self, token, route):
        if route != 'promo':
            raise Problem(400, 'invalid_registration')
        with self.connection(write=True) as db:
            owner = self.owner(db, token)
            # The promotion always requires a separate operator decision.
            db.execute("""INSERT INTO pool_requests(owner,route,status) VALUES(?,?,'pending')
                ON CONFLICT(owner) DO UPDATE SET route=excluded.route,status='pending'
                WHERE status='active' AND expires<=?""",
                       (owner, route, int(self.clock())))
            return dict(pool=self._pool(db, owner))

    def pool_pending(self):
        with self.connection() as db:
            return [tuple(r) for r in db.execute("""SELECT a.name,p.route FROM pool_requests p
                JOIN accounts a ON a.id=p.owner JOIN account_info i ON i.owner=a.id
                WHERE p.status='pending' AND i.enabled=1 ORDER BY a.name""")]

    def approve_pool(self, account, route, url, model, key, days=None):
        """Handle promotion reviews and applications left pending by older releases."""
        if not account or route not in ('xp','promo'):
            raise ValueError('Invalid application')
        self._provide_pool(url, model, key, days, account, route)

    def stock_pool(self, url, model, key, days=None, *, reserve_for=None, shared=False):
        """A shared slot is permanent and cannot be reserved for one account."""
        if shared and (reserve_for is not None or days is not None):
            raise ValueError('Shared slots cannot be temporary or reserved')
        self._provide_pool(url, model, key, days, None, None, reserve_for, shared)

    def _provide_pool(self, url, model, key, days, account, route, reserve_for=None, shared=False):
        if days is not None and (type(days) is not int or not 1 <= days <= 365):
            raise ValueError('Invalid expiry')
        expiry = POOL_PERMANENT if days is None else int(self.clock()) + days*86400
        cfg = provider_document(url.rstrip('/'), model, key, expiry)
        raw = json.dumps(dict(url=cfg['base'], model=model, key=key, expires=cfg['expires'])).encode()
        binding = secrets.token_hex(16)
        path = self._pool_file(binding)
        created = False
        try:
            with self.connection(write=True) as db:
                row = None
                if account is not None:
                    row = db.execute("""SELECT p.owner,p.binding,p.slot FROM pool_requests p
                        JOIN accounts a ON a.id=p.owner JOIN account_info i ON i.owner=a.id
                        WHERE a.name=? AND p.route=? AND i.enabled=1 AND p.status='pending'""",
                                     (account, route)).fetchone()
                    if not row:
                        raise Problem(409, 'no_matching_pending_application')
                try:
                    if self._invite_provider()['key'] == key:
                        raise Problem(409, 'invite_key_not_allowed')
                except FileNotFoundError:
                    pass
                if not db.execute('INSERT OR IGNORE INTO pool_used_keys VALUES(?)',
                                  (hashlib.sha256(key.encode()).digest(),)).rowcount:
                    raise Problem(409, 'pool_key_already_used')
                with open(path, 'xb', opener=lambda p, flags: os.open(p, flags, 0o600)) as f:
                    created = True
                    f.write(raw)
                    f.flush()
                    os.fsync(f.fileno())
                values = (binding, cfg['expires'], hashlib.sha256(raw).digest())
                if shared:
                    db.execute('INSERT INTO pool_rotation(binding,expires,checksum) VALUES(?,?,?)', values)
                elif row is None:
                    db.execute('INSERT INTO pool_stock(binding,expires,checksum) VALUES(?,?,?)', values)
                    if reserve_for is not None:
                        if not db.execute("""INSERT INTO pool_reservations(binding,owner)
                            SELECT ?,a.id FROM accounts a JOIN account_info i ON i.owner=a.id
                            WHERE a.name=? AND i.enabled=1""", (binding, reserve_for)).rowcount:
                            raise ValueError('Unknown or disabled reservation account')
                else:
                    db.execute("""UPDATE pool_requests SET status='active',binding=?,expires=?,checksum=?,slot=NULL
                        WHERE owner=?""", (*values, row['owner']))
        except Exception:
            if created:
                path.unlink(missing_ok=True)
            raise
        if row and row['binding'] and not row['slot']:
            self._pool_file(row['binding']).unlink(missing_ok=True)

    def revoke_pool(self, account):
        with self.connection(write=True) as db:
            row = db.execute("""SELECT p.owner,p.binding,p.slot FROM pool_requests p
                JOIN accounts a ON a.id=p.owner WHERE a.name=?""", (account,)).fetchone()
            if not row:
                raise Problem(404, 'no_application')
            db.execute("""UPDATE pool_requests SET status='revoked',binding=NULL,expires=NULL,slot=NULL,
                checksum=NULL WHERE owner=?""", (row['owner'],))
        if row['binding'] and not row['slot']:
            self._pool_file(row['binding']).unlink(missing_ok=True)

    def reopen_pool(self, account):
        with self.connection(write=True) as db:
            if not db.execute("""DELETE FROM pool_requests WHERE status='revoked'
                    AND owner=(SELECT id FROM accounts WHERE name=?)""", (account,)).rowcount:
                raise Problem(409, 'not_revoked')

    def _registered(self, db, owner, account, code, now):
        if code is not None:
            self._bind(db, owner, now)
        return self._session(db, owner, account)

    def redeem(self, token, code):
        digest = invite_key(code)
        with self.connection(write=True) as db:
            owner = self.owner(db, token)
            if db.execute('SELECT 1 FROM invite_access WHERE owner=?', (owner,)).fetchone():
                raise Problem(409, 'already_bound')
            now = int(self.clock())
            self._consume_invite(db, digest, now)
            self._bind(db, owner, now)
        return self.current(token)

    def login(self, account, password):
        if not isinstance(account, str) or self.account_pattern.fullmatch(account):
            return super().login(account, password)
        if not phone_binding.mode(self):
            raise Problem(401, 'invalid_login')
        try:
            number = phone_binding.normalize(account)
        except Problem:
            raise Problem(400, 'invalid_login_format') from None
        self._valid_password(password)
        tag = phone_binding.lookup(self.phone_key, number)
        with self.connection() as db:
            row = db.execute('''SELECT a.* FROM accounts a JOIN account_phones p
                                ON p.owner=a.id WHERE p.lookup=?''', (tag,)).fetchone()

        def still_bound(db, owner):
            return db.execute('SELECT 1 FROM account_phones WHERE owner=? AND lookup=?',
                              (owner, tag)).fetchone() is not None

        return self._password_session(row, password, still_bound)

    def _session(self, db, owner, account):
        result = super()._session(db, owner, account)
        result['phone'] = phone_binding.summary(db, owner)
        result['access'] = self._access(db, owner, False)
        return result

    def current(self, token, direct=False, pool_binding=None):
        with self.connection() as db:
            owner = self.owner(db, token)
            row = db.execute('''SELECT a.name, i.nickname, s.expires
                FROM accounts a JOIN account_info i ON i.owner=a.id
                JOIN sessions s ON s.owner=a.id WHERE a.id=? AND s.key=?''',
                (owner, self.key(token))).fetchone()
            if pool_binding is not None:
                pool = self._pool(db, owner, pool_binding if direct else None)
                # Never substitute invitation access for a missing or changed public grant.
                access = pool if pool.get('active') else dict(active=False)
                return dict(account=row['name'], nickname=row['nickname'], expiresAt=row['expires'],
                            access=access)
            return dict(account=row['name'], nickname=row['nickname'], expiresAt=row['expires'],
                        phone=phone_binding.summary(db, owner),
                        pool=self._pool(db, owner),
                        stats=consent_state(db, owner, self.key(token)),
                        access=self._access(db, owner, direct))


class AccountAPI(API):
    server_version = 'LingdaAccount'

    def route(self):
        # Never delegate unknown paths to the lab router.
        if 'Origin' in self.headers or 'Transfer-Encoding' in self.headers:
            raise Problem(403, 'native_only')
        vault = self.server.vault
        key = self.command, self.path
        if key == ('GET', '/health'):
            with vault.connection() as db:
                db.execute('SELECT 1 FROM accounts LIMIT 1')
            return {'ok': True}
        if key == ('GET', '/v1/capabilities'):
            mode = phone_binding.mode(vault)
            return dict(CAPABILITIES, phoneBinding=mode) if mode else CAPABILITIES
        auth = self.headers.get_all('Authorization', [])
        if key == ('POST', '/v1/rooms') and CAPABILITIES['friendRooms']:
            raw = self.body(512)
            if len(auth) != 1 or not auth[0].startswith('Bearer '):
                raise Problem(401, 'session_expired')
            self.server.limit('rooms', 600)
            data = decode(raw)
            read = type(data) is dict and data.get('op') in ('view', 'inbox')
            now = int(vault.clock())
            if read:
                with vault.connection() as db:
                    owner = vault.owner(db, auth[0][7:])
                    if not db.execute('SELECT 1 FROM arena_sessions WHERE due<=? LIMIT 1', (now,)).fetchone():
                        return dict(account_room(db, owner, data, now), serverTime=now)
            with vault.connection(write=True) as db:
                owner = vault.owner(db, auth[0][7:])
                if type(data) is dict and data.get('op') == 'request':
                    self.server.limit('friend_request', 20)
                if (type(data) is dict and data.get('op') == 'join' and
                        type(data.get('code')) is str and re.fullmatch('[0-9]{6}', data['code'])):
                    self.server.limit('room_join_%d' % owner, 18)
                now = int(vault.clock())
                tick_arena(db, now)
                return dict(account_room(db, owner, data, now), serverTime=now)
        if key in (('POST', '/v1/register'), ('POST', '/v1/session')):
            raw = self.body(2048)
            if auth:
                if self.path != '/v1/session' or len(auth) != 1 or not auth[0].startswith('Bearer '):
                    raise Problem(400, 'unexpected_authorization')
                params = decode(raw)
                if type(params) is dict and 'phoneAction' in params:
                    self.server.limit('phone_action', 60)
                    with vault.connection() as db:
                        owner = vault.owner(db, auth[0][7:])
                    self.server.limit('phone_owner_%d' % owner, 12)
                    return phone_binding.change(vault, auth[0][7:], params)
                if type(params) is dict and set(params) == {'claimPoolXp'} and params['claimPoolXp'] is True:
                    self.server.limit('pool_claim', 30)
                    return vault.claim_pool_xp(auth[0][7:])
                if type(params) is dict and set(params) == {'applyPool'}:
                    self.server.limit('pool_apply', 30)
                    return vault.apply_pool(auth[0][7:], params['applyPool'])
                self.server.limit('redeem', 30)
                if type(params) is not dict or set(params) != {'redeemInvite'}:
                    raise Problem(400, 'invalid_registration')
                return vault.redeem(auth[0][7:], params['redeemInvite'])
            params = decode(raw)
            if self.path == '/v1/register':
                self.server.limit('register', 24)
                return vault.register(params)
            if type(params) is not dict or set(params) != {'account', 'password'}:
                raise Problem(400, 'invalid_login_format')
            self.server.limit('login', 90)
            try:
                return vault.login(params['account'], params['password'])
            except Problem as exc:
                if exc.code in ('session_expired', 'invalid_login_format'):
                    raise Problem(401, 'invalid_login') from None
                raise
        if key in (('GET','/v1/session'), ('DELETE','/v1/session'),
                   ('GET','/v1/stats'), ('PUT','/v1/stats'), ('DELETE','/v1/stats'),
                   ('POST','/v1/heartbeat')):
            # Consume the small request even on a rejected session so a connection
            # close cannot replace the HTTP error with a transport reset.
            raw = self.body(256) if self.command in ('PUT', 'POST') else None
            if len(auth) != 1 or not auth[0].startswith('Bearer '):
                raise Problem(401, 'session_expired')
            token = auth[0][7:]
            if self.path == '/v1/heartbeat':
                # The session key and time are always resolved on the server.
                self.server.limit('heartbeat', 2400)
                return vault.stats(token, 'pulse', decode(raw))
            if self.path == '/v1/stats':
                if self.command == 'PUT':
                    self.server.limit('join', 120)
                    return vault.stats(token, 'join', decode(raw))
                if self.headers.get_all('Content-Length', ['0']) != ['0']:
                    self.body(256)
                    raise Problem(400, 'unexpected_body')
                return vault.stats(token, 'withdraw' if self.command == 'DELETE' else 'read')
            if self.command == 'DELETE':
                return vault.logout(token)
            direct = self.headers.get_all('X-Lingda-Direct', []) == ['1']
            bindings = self.headers.get_all('X-Lingda-Pool', [])
            if bindings:
                if not direct or len(bindings) != 1 or not re.fullmatch('[0-9a-f]{32}', bindings[0]):
                    raise Problem(400, 'invalid_binding')
                return vault.current(token, True, bindings[0])
            return vault.current(token, direct=direct)
        raise Problem(404, 'not_found')


def running_accounts(vault, port=0, tls=None):
    if not isinstance(vault, AccountVault):
        raise ValueError('Account database required')
    return running(vault, port, tls, handler=AccountAPI)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--db', required=True, type=Path)
    commands = parser.add_subparsers(dest='action', required=True)
    commands.add_parser('init')
    commands.add_parser('invite').add_argument('--minutes', type=int, default=15)
    commands.add_parser('pool-pending')
    commands.add_parser('pool-revoke').add_argument('account')
    commands.add_parser('pool-reopen').add_argument('account')
    approval = commands.add_parser('pool-approve')
    approval.add_argument('account')
    approval.add_argument('--route', required=True, choices=('xp','promo'))
    stock = commands.add_parser('pool-stock')
    stock.add_argument('--shared', action='store_true', help='Permanent reusable key for XP rotation')
    stock.add_argument('--reserve-for', help='Only this existing account can claim this subkey via XP')
    for target in (approval, stock):
        target.add_argument('--base', required=True)
        target.add_argument('--model', required=True)
        target.add_argument('--days', type=int, help='Optional 1-365 day limit. Omit for permanent access.')
    provider = commands.add_parser('provider')
    provider.add_argument('--base', required=True)
    provider.add_argument('--model', required=True)
    provider.add_argument('--days', required=True, type=int)
    provider.add_argument('--phone-tools', action='store_true',
                          help='Allow foreground phone tools for a tool-capable chat model')
    provider.add_argument('--no-news-translation', action='store_true')
    for name in ('enable', 'disable', 'revoke', 'unbind'):
        commands.add_parser(name).add_argument('account')
    commands.add_parser('serve').add_argument('--port', type=int, default=PORT)
    args = parser.parse_args()
    if args.db.is_symlink() or (args.action != 'init' and not args.db.is_file()):
        parser.error('Initialize a dedicated account database first')
    vault = AccountVault(args.db, ttl=7*86400)
    vault.init()
    if args.action == 'init':
        print('Account database ready')
    elif args.action == 'invite':
        print(vault.issue(args.minutes*60))
    elif args.action == 'pool-pending':
        for name, route in vault.pool_pending():
            print(name, route)
    elif args.action in ('pool-approve', 'pool-stock'):
        if not sys.stdin.isatty():
            parser.error('Use a private interactive terminal for the restricted key')
        try:
            key = getpass.getpass('Exportable, unique, restricted provider subkey: ')
            if args.action == 'pool-stock':
                vault.stock_pool(args.base, args.model, key, args.days, reserve_for=args.reserve_for, shared=args.shared)
            else:
                vault.approve_pool(args.account, args.route, args.base, args.model, key, args.days)
        except ValueError:
            parser.error('Invalid pool provider settings')
        print('Added one restricted subkey' if args.action=='pool-stock' else 'Approved one account')
    elif args.action == 'pool-reopen':
        vault.reopen_pool(args.account)
        print('Account may claim again. Previous credentials remain unbound.')
    elif args.action == 'pool-revoke':
        vault.revoke_pool(args.account)
        print('Delivery stopped. Revoke any previously distributed subkey at the provider.')
    elif args.action == 'provider':
        if not sys.stdin.isatty():
            parser.error('Use a private interactive terminal for the provider key')
        try:
            vault.configure(args.base, args.model, getpass.getpass('Model-restricted upstream key: '), args.days,
                            phone_tools=args.phone_tools, news_translation=not args.no_news_translation)
        except ValueError:
            parser.error('Invalid provider settings')
        print('Updated invite provider')
    elif args.action == 'unbind':
        with vault.connection(write=True) as db:
            if not db.execute('DELETE FROM invite_access WHERE owner=(SELECT id FROM accounts WHERE name=?)',
                              (args.account,)).rowcount:
                raise Problem(404, 'no_binding')
        print('Removed assignment. Also revoke any previously distributed key at its provider.')
    elif args.action == 'revoke':
        vault.revoke(args.account)
        print('All sessions revoked')
    elif args.action in ('enable','disable'):
        with vault.connection() as db:
            row = db.execute('''SELECT a.id, i.change_seq FROM accounts a
                    JOIN account_info i ON a.id=i.owner WHERE a.name=?''', (args.account,)).fetchone()
        if not row:
            raise Problem(404, 'no_account')
        vault.operator_change(row['id'], row['change_seq'], 'enabled', args.action=='enable')
        print('Account status changed')
    else:
        logging.basicConfig(level=logging.WARNING, format='%(message)s')
        stop = threading.Event()
        for sig in (signal.SIGTERM, signal.SIGINT):
            signal.signal(sig, lambda *_: stop.set())
        with LocalServer(vault, args.port, handler=AccountAPI) as server:
            server.timeout = .5
            while not stop.is_set():
                server.handle_request()
                server.service_actions()


if __name__ == '__main__':
    try:
        main()
    except Problem as error:
        sys.exit(error.code)
