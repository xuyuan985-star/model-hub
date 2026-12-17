"""Short-lived local operator console. No admin route is exposed by the app listener."""
import argparse
import base64
import binascii
import collections
import getpass
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import sys
import tempfile
import time
from urllib.parse import parse_qs, urlsplit

from archive import Problem, decode
from server import API, HOST, LocalServer
from storage import Vault, derive

ADMIN_PORT = 38120
TITLE = '已同意统计的近5分钟在线账号'
HEADER = b'operator:'
DEFAULT_TTL = 15 * 60
FILES = Path(__file__).resolve().parent
COOKIE = 'LingdaPrivateOperator'
LOGIN = '''<main class="login"><form autocomplete="off" method="post" action="/operator/login">
<div class="mark">%%LOGO%% 灵搭</div><h1>管理后台</h1>
<label for="password">管理员口令</label>
<input id="password" name="password" type="password" required maxlength="128" autocomplete="off" autofocus>
<p role="alert">%%ERROR%%</p><button class="primary" type="submit">登录</button>
</form></main>'''
LOGO = '''<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" aria-hidden="true" viewBox="0 0 108 108"><rect width="108" height="108" rx="26" fill="#3531C9"/><path fill="white" d="M 51,17 C 35,17 20,31 19,48 C 18,57 21,65 27,72 L 38,61 C 35,57 34,53 35,48 C 36,39 43,33 51,33 L 57,33 L 73,17 Z"/><path fill="white" d="M 57,91 C 73,91 88,77 89,60 C 90,51 87,43 81,36 L 70,47 C 73,51 74,55 73,60 C 72,69 65,75 57,75 L 51,75 L 35,91 Z"/><path fill="white" d="M 54,39 Q 56,52 69,54 Q 56,56 54,69 Q 52,56 39,54 Q 52,52 54,39 Z"/></svg>'''


def require(ok, status=403, code='denied'):
    if not ok:
        raise Problem(status, code)


def html(nonce, data=None, error=''):
    # The dashboard never loads an external asset. The login form has no script.
    body = LOGIN.replace('%%ERROR%%', error)
    if data is not None:
        safe = json.dumps(data, ensure_ascii=True, separators=(',', ':')).replace('<', '\\u003c')
        body = (FILES/'admin.html').read_text('utf8').replace('%%TITLE%%', TITLE)
        body += '<script nonce="'+nonce+'">(()=>{"use strict";const initial='+safe+';\n'
        body += (FILES/'admin.js').read_text('utf8')+'\n})();</script>'
    css = (FILES/'admin.css').read_text('utf8')
    return ('''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light dark"><link rel="icon" href="data:,">
<title>灵搭管理后台</title><style nonce="'''+nonce+'">'+css+'</style></head><body>'+
            body.replace('%%LOGO%%', LOGO, 1)+'</body></html>').encode('utf-8')


class Console(LocalServer):
    def __init__(self, vault, password, port=ADMIN_PORT, lifetime=DEFAULT_TTL, *, manage=False, demo=False, rewards=None, assignments=None):
        if not isinstance(password, str) or not 16 <= len(password) <= 128 or not password.strip() or not password.isprintable():
            raise ValueError('An ephemeral operator passphrase of 16–128 characters is required')
        if not 1 <= lifetime <= 1800:
            raise ValueError('Operator lifetime must be 1..1800 seconds')
        self.accounts = getattr(vault, 'account_console', False)
        if self.accounts and (manage or demo or rewards is not None or assignments is not None):
            raise ValueError('Account service console is read-only')
        self.salt = secrets.token_bytes(16)
        self.verifier = derive(password, self.salt)
        self.deadline = time.monotonic() + lifetime
        self.denied = collections.deque()
        self.inflight = 0
        self.sessions = {}
        if rewards is not None and rewards.vault is not vault:
            raise ValueError('Unrelated reward database')
        if assignments is not None and assignments.vault is not vault:
            raise ValueError('Unrelated binding database')
        self.manage, self.demo, self.rewards = manage, demo, rewards
        super().__init__(vault, port)
        self.assignments=assignments
        self.RequestHandlerClass = AdminRequest

    def verify(self, supplied):
        with self.lock:
            now = time.monotonic()
            if now >= self.deadline:
                return False
            while self.denied and self.denied[0] <= now - 60:
                self.denied.popleft()
            if len(self.denied) + self.inflight >= 6:
                raise Problem(429, 'slow_down')
            self.inflight += 1
        passed = False
        try:
            if not isinstance(supplied, str) or not 16 <= len(supplied) <= 128:
                return False
            passed = hmac.compare_digest(derive(supplied, self.salt), self.verifier) and time.monotonic() < self.deadline
            return passed
        finally:
            with self.lock:
                self.inflight -= 1
                if not passed:
                    self.denied.append(time.monotonic())

    def basic(self, headers):
        # Compatibility for local read-only scripts. No writes with Basic or app bearer tokens.
        values = headers.get_all('Authorization', [])
        if not values:
            return False
        supplied = None
        if len(values) == 1 and values[0].startswith('Basic ') and len(values[0]) <= 768:
            try:
                raw = base64.b64decode(values[0][6:], validate=True)
                if raw.startswith(HEADER):
                    supplied = raw[len(HEADER):].decode('utf-8')
            except (binascii.Error, UnicodeError, ValueError):
                pass
        return self.verify(supplied)

    def issue_session(self):
        key = secrets.token_urlsafe(32)
        with self.lock:
            now = time.monotonic()
            require(now < self.deadline, 401)
            self.sessions = {k: t for k, t in self.sessions.items() if t > now}
            require(len(self.sessions) < 6, 429)
            self.sessions[Vault.key(key)] = min(self.deadline, now + DEFAULT_TTL)
        return key

    def session(self, headers, *, close=False):
        raw = headers.get_all('Cookie', [])
        if len(raw) != 1 or headers.get_all('Authorization', []):
            return False
        values = [entry.strip()[len(COOKIE)+1:] for entry in raw[0].split(';')
                  if entry.strip().startswith(COOKIE+'=')]
        if len(values) != 1:
            return False
        key = Vault.key(values[0])
        with self.lock:
            valid = time.monotonic() < min(self.deadline, self.sessions.get(key, 0))
            if close or not valid:
                self.sessions.pop(key, None)
            return valid

    def dashboard(self, page=1, limit=20, search='', *, basic=False):
        data = self.vault.users(page, limit, search=search, dashboard=True)
        data['accounts'] = self.accounts
        if self.accounts and not data['optedIn']:
            data['online'] = 0
        data.update(bindings=self.assignments is not None and not basic,
                    grants=self.rewards is not None and not basic, manage=self.manage and not basic, demo=self.demo, basic=basic,
                    expiresIn=max(0, min(DEFAULT_TTL, int(self.deadline-time.monotonic()))))
        if data['manage']:
            data['invites'] = self.vault.open_invites()
        return data


def query_args(query):
    try:
        fields = parse_qs(query, strict_parsing=True, keep_blank_values=True, max_num_fields=2) if query else {}
    except ValueError:
        raise Problem(400, 'invalid_page') from None
    if set(fields)-{'page','limit'} or any(len(v)!=1 or not re.fullmatch('[1-9][0-9]{0,6}',v[0]) for v in fields.values()):
        raise Problem(400, 'invalid_page')
    return {key: int(v[0]) for key, v in fields.items()}


class AdminRequest(API):
    server_version = 'LingdaOperator'

    def send_error(self, code, message=None, explain=None):
        self.close_connection = True
        self.send_response(code)
        self.send_header('Content-Length', '0')
        self.end_headers()

    def login(self):
        self.action = 'login'
        require(not self.headers.get('Authorization'))
        sizes = self.headers.get_all('Content-Length', [])
        require(len(sizes) == 1 and re.fullmatch('[0-9]{1,4}', sizes[0]) and int(sizes[0]) <= 2048, 400)
        require(self.headers.get_content_type() == 'application/x-www-form-urlencoded', 415)
        try:
            body = self.rfile.read(int(sizes[0]))
            require(len(body) == int(sizes[0]), 400)
            fields = parse_qs(body.decode('ascii'), strict_parsing=True, keep_blank_values=True,
                              max_num_fields=1, errors='strict')
        except ValueError:
            raise Problem(400, 'bad_form') from None
        require(set(fields) == {'password'} and self.server.verify(fields['password'][0]), 401)
        self.cookie = self.server.issue_session()
        return 303, 'text/plain', b''

    def get_admin(self, url):
        basic = url.path != '/operator/'
        if basic:
            require(self.server.basic(self.headers), 401)
        else:
            require(self.server.session(self.headers), 401)
        require(url.path in ('/', '/operator/', '/v1/users'), 404)
        args = query_args(url.query)
        if url.path == '/v1/users':
            self.action = 'users'
            return self.json(self.server.vault.users(**args))
        self.action = 'summary'
        return 200, 'text/html', html(self.nonce, self.server.dashboard(**args, basic=basic))

    @staticmethod
    def json(data):
        return 200, 'application/json', json.dumps(data, separators=(',', ':')).encode('utf8')

    def post_admin(self, path):
        if path == '/operator/login':
            return self.login()
        require(self.headers.get_all('X-Lingda-Operator') == ['1'])
        require(self.server.session(self.headers), 401)
        data = decode(self.body(2048))
        require(type(data) is dict, 400)
        if path == '/operator/logout':
            self.action = 'logout'
            require(not data and self.server.session(self.headers, close=True), 401)
            self.cookie = ''
            return self.json(dict(ok=True))
        if path == '/operator/users':
            self.action = 'users'
            require(set(data) <= {'page', 'limit', 'search'}, 400)
            return self.json(self.server.dashboard(**data))
        if path in ('/operator/binding','/operator/bind','/operator/unbind'):
            self.action='binding'
            service=self.server.assignments
            require(service is not None)
            if path == '/operator/binding':
                require(set(data)=={'owner'},400)
                return self.json(service.describe(**data))
            self.server.limit('binding_change',12)
            if path == '/operator/bind':
                require(set(data)=={'owner','previous','name','origin','models','minutes'},400)
                return self.json(service.bind(**data))
            require(set(data)=={'owner','previous'},400)
            return self.json(service.remove(**data))
        if path == '/operator/ledger':
            self.action = 'ledger'
            require(self.server.rewards is not None)
            require(set(data) in ({'owner'}, {'owner','before'}), 400)
            return self.json(self.server.rewards.operator_ledger(**data))
        if path == '/operator/grant':
            self.action = 'grant'
            require(self.server.rewards is not None)
            self.server.limit('grants', 12)
            require(set(data) == {'owner','request','amount','reason'}, 400)
            return self.json(self.server.rewards.grant(**data))
        require(self.server.manage)
        self.server.limit('edits', 24)
        if path == '/operator/invite':
            self.action = 'invite'
            require(not data, 400)
            self.server.limit('invites', 6)
            return self.json(dict(invite=self.server.vault.issue()))
        if path == '/operator/retract':
            self.action = 'retract'
            require(set(data) == {'handle'}, 400)
            return self.json(self.server.vault.cancel_invite(data['handle']))
        if path == '/operator/account':
            self.action = 'account'
            require(set(data) == {'owner', 'revision', 'change', 'value'}, 400)
            return self.json(self.server.vault.operator_change(**data))
        raise Problem(404, 'not_found')

    def handle_admin(self):
        self.action, self.cookie, self.nonce = 'denied', None, secrets.token_hex(16)
        url = None
        try:
            self.server.limit('requests', 90)
            host = HOST+':'+str(self.server.server_port)
            source = self.headers.get_all('Origin', [])
            require(self.headers.get_all('Host') == [host] and source in ([], ['http://'+host]))
            require(self.headers.get('Sec-Fetch-Site') in (None, 'same-origin', 'none'))
            require(not self.headers.get('Transfer-Encoding') and not self.headers.get('Content-Encoding'))
            url = urlsplit(self.path)
            require(not (url.netloc or url.scheme or url.fragment) and self.path.startswith('/')
                    and not self.path.startswith('//'), 404)
            if self.command == 'GET':
                code, kind, payload = self.get_admin(url)
            else:
                require(self.command == 'POST' and not url.query and source == ['http://'+host])
                size = self.headers.get_all('Content-Length', [])
                require(len(size)==1 and re.fullmatch('[0-9]{1,4}',size[0]) and int(size[0]) <= 2048, 413)
                code, kind, payload = self.post_admin(url.path)
        except Problem as exc:
            code, kind = exc.status, 'text/plain'
            payload = b'Access denied'
            if url and url.path in ('/', '/operator/', '/operator/login') and code in (401, 429):
                error = '操作太频繁，请稍后再试' if code == 429 else (
                    '口令不正确或访问已到期' if self.action == 'login' else '')
                kind, payload = 'text/html', html(self.nonce, error=error)
        except (sqlite3.Error, ValueError, OSError):
            code, kind, payload = 503, 'text/plain', b'Unavailable'
        try:
            if code == 429:
                self.server.limit('audit_limit', 1)
            self.server.vault.audit(self.action, code)
        except Problem:
            pass
        except sqlite3.Error:
            code, payload, kind = 503, b'Unavailable', 'text/plain'
            self.cookie = None
        self.close_connection = True
        self.send_response(code)
        if code == 401 and url and url.path == '/v1/users':
            self.send_header('WWW-Authenticate','Basic realm="Lingda Private", charset="UTF-8"')
        if code == 303:
            self.send_header('Location','/operator/')
        if self.cookie is not None:
            self.send_header('Set-Cookie', COOKIE+'='+self.cookie+'; HttpOnly; SameSite=Strict; Path=/operator/'+
                             ('' if self.cookie else '; Max-Age=0'))
        self.send_header('Content-Type',kind+'; charset=utf-8')
        self.send_header('Cache-Control','no-store')
        self.send_header('Referrer-Policy','same-origin')
        self.send_header('Content-Security-Policy',
                         "default-src 'none'; style-src 'nonce-"+self.nonce+"'; script-src 'nonce-"+self.nonce+
                         "'; connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
        self.send_header('X-Frame-Options','DENY')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Length',str(len(payload)))
        self.send_header('Connection','close')
        self.end_headers()
        self.wfile.write(payload)

    do_GET = do_POST = do_PUT = do_DELETE = handle_admin


def run(vault, args, rewards=None, assignments=None):
    pw = getpass.getpass('本次管理员口令（请自行设置，至少 16 个字符，不回显） ')
    with Console(vault, pw, lifetime=args.minutes*60, manage=args.manage or args.demo, demo=args.demo, rewards=rewards, assignments=assignments) as srv:
        del pw
        srv.timeout = 0.5
        label = '账号服务 · 只读' if srv.accounts else ('临时演示数据' if args.demo else '本机测试数据')
        print('http://127.0.0.1:38120/ ·', label, '·', args.minutes, '分钟')
        try:
            while time.monotonic() < srv.deadline:
                srv.handle_request()
                srv.service_actions()
        except KeyboardInterrupt:
            pass


def account_console(path):
    # Never initialize a lab, migrate a database or read provider configuration here.
    from account_server import AccountVault
    if path.is_symlink() or not path.is_file():
        raise ValueError('An existing account database is required')
    vault = AccountVault(path)
    with vault.connection() as db:
        if db.execute('PRAGMA application_id').fetchone()[0] != vault.application_id:
            raise ValueError('Not an account service database')
    return vault


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--db',type=Path)
    source.add_argument('--account-db', type=Path, help='Read-only dashboard for the account service')
    source.add_argument('--assigned-lab',type=Path,help='Account bindings only, for the mock database')
    source.add_argument('--points-lab',type=Path,help='Allow ledger and grants for one isolated mock wallet')
    source.add_argument('--demo',action='store_true',help='Temporary synthetic data only')
    parser.add_argument('--minutes',type=int,choices=range(1,31),default=15)
    parser.add_argument('--online', action='store_true',
                        help='Print only the current online count, window and timestamp for --account-db')
    parser.add_argument('--manage',action='store_true',help='Enable invitation, tier and status operations')
    parser.add_argument('--assigned-mock',action='store_true',help='Enable per-account loopback assignment controls')
    args = parser.parse_args()
    if args.assigned_mock and not args.points_lab:
        parser.error('Use --points-lab with a dedicated local test database')
    if args.account_db and args.manage:
        parser.error('The account service console is read-only')
    if args.online and not args.account_db:
        parser.error('Use --online only with --account-db')
    if not args.online and not sys.stdin.isatty():
        parser.error('An interactive operator terminal is required')
    if args.account_db:
        try:
            vault = account_console(args.account_db)
            if args.online:
                print(json.dumps(vault.online_count()))
                return
        except (ValueError, sqlite3.Error):
            parser.error('Expected an initialized account service database')
        run(vault, args)
    elif args.points_lab or args.assigned_lab:
        from points_lab import load
        lab = load(args.points_lab or args.assigned_lab)
        bindings=None
        if args.assigned_mock or args.assigned_lab:
            from assignments import Assignments
            bindings=Assignments(lab)
        run(lab.vault,args,lab if args.points_lab else None,bindings)
    elif args.demo:
        with tempfile.TemporaryDirectory(prefix='lingda-operator-') as root:
            vault = Vault(Path(root)/'demo.sqlite')
            vault.init()
            for name, nickname in [('test-river','江舟'), ('test-cedar','青杉')]:
                vault.create(name,secrets.token_urlsafe(24),nickname=nickname)
            run(vault, args)
    else:
        if not args.db.is_file():
            parser.error('An initialized local pilot DB is required')
        db = Vault(args.db)
        db.init()
        run(db, args)


if __name__ == '__main__':
    main()
