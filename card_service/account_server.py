"""Invitation-only account API, bound only to loopback behind an HTTPS reverse proxy."""
import argparse
import logging
import os
from pathlib import Path
import re
import signal
import sys
import threading

from archive import Problem, decode
from server import API, LocalServer, running
from storage import Vault

PORT = 38119
TERMS = 'account-v1'
CAPABILITIES = dict(service='lingda-account', api=1, termsVersion=TERMS)


class AccountVault(Vault):
    application_id = 0x4C444143  # LDAC, deliberately incompatible with the card lab
    account_pattern = re.compile(r'[a-z][a-z0-9_-]{3,23}')
    terms_version = TERMS

    def _session(self, db, owner, account):
        result = super()._session(db, owner, account)
        del result['stats']
        return result

    def current(self, token):
        with self.connection() as db:
            owner = self.owner(db, token)
            row = db.execute('''SELECT a.name, i.nickname, s.expires
                FROM accounts a JOIN account_info i ON i.owner=a.id
                JOIN sessions s ON s.owner=a.id WHERE a.id=? AND s.key=?''',
                (owner, self.key(token))).fetchone()
            return dict(account=row['name'], nickname=row['nickname'], expiresAt=row['expires'])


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
        if key in (('POST', '/v1/register'), ('POST', '/v1/session')):
            raw = self.body(2048)
            if auth:
                raise Problem(400, 'unexpected_authorization')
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
        if key in (('GET','/v1/session'), ('DELETE','/v1/session')):
            if len(auth) != 1 or not auth[0].startswith('Bearer '):
                raise Problem(401, 'session_expired')
            token = auth[0][7:]
            return vault.current(token) if self.command == 'GET' else vault.logout(token)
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
    for name in ('enable', 'disable', 'revoke'):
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
