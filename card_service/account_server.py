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
from friend_rooms import SCHEMA, account_room
from shutil import which
from features import WINDOW, cleanup, consent_state, invite_key

PORT = 38119
TERMS = 'account-v1'
PRESENCE = 'session-v1'
CAPABILITIES = dict(service='lingda-account', api=1, termsVersion=TERMS, openRegistration=True,
                    friendRooms=1 if which('node') else 0)
CAPABILITIES['friendMatches'] = CAPABILITIES['friendRooms']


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
            for statement in SCHEMA:
                db.execute(statement)
            db.execute('''CREATE TABLE IF NOT EXISTS invite_access(
                owner INTEGER PRIMARY KEY REFERENCES accounts(id),
                binding TEXT NOT NULL UNIQUE, claimed INTEGER NOT NULL)''')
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
        with tempfile.NamedTemporaryFile('w', dir=path.parent, delete=False) as out:
            json.dump(data, out)
            out.flush()
            os.fsync(out.fileno())
        os.replace(out.name, path)

    def _access(self, db, owner, direct):
        row = db.execute('SELECT binding FROM invite_access WHERE owner=?', (owner,)).fetchone()
        if not row:
            return {'active': False}
        now = int(self.clock())
        path = self.provider_file
        try:
            if path.is_symlink() or (os.name != 'nt' and path.stat().st_mode & 0o077):
                raise ValueError()
            with path.open(encoding='utf8') as f:
                data = json.loads(f.read(4096))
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

    def _session(self, db, owner, account):
        result = super()._session(db, owner, account)
        result['access'] = self._access(db, owner, False)
        return result

    def current(self, token, direct=False):
        with self.connection() as db:
            owner = self.owner(db, token)
            row = db.execute('''SELECT a.name, i.nickname, s.expires
                FROM accounts a JOIN account_info i ON i.owner=a.id
                JOIN sessions s ON s.owner=a.id WHERE a.id=? AND s.key=?''',
                (owner, self.key(token))).fetchone()
            return dict(account=row['name'], nickname=row['nickname'], expiresAt=row['expires'],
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
            return CAPABILITIES
        auth = self.headers.get_all('Authorization', [])
        if key == ('POST', '/v1/rooms') and CAPABILITIES['friendRooms']:
            raw = self.body(512)
            if len(auth) != 1 or not auth[0].startswith('Bearer '):
                raise Problem(401, 'session_expired')
            self.server.limit('rooms', 600)
            data = decode(raw)
            read = type(data) is dict and data.get('op') in ('view', 'inbox')
            with vault.connection(write=not read) as db:
                owner = vault.owner(db, auth[0][7:])
                if type(data) is dict and data.get('op') == 'request':
                    self.server.limit('friend_request', 20)
                return account_room(db, owner, data, int(vault.clock()))
        if key in (('POST', '/v1/register'), ('POST', '/v1/session')):
            raw = self.body(2048)
            if auth:
                if self.path != '/v1/session' or len(auth) != 1 or not auth[0].startswith('Bearer '):
                    raise Problem(400, 'unexpected_authorization')
                self.server.limit('redeem', 30)
                params = decode(raw)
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
            return vault.current(token, direct=self.headers.get('X-Lingda-Direct') == '1') if self.command == 'GET' else vault.logout(token)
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
