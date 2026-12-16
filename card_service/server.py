"""Private card-save pilot. Local HTTP for an isolated host, optional TLS for USB devices."""
import argparse
import collections
import contextlib
import getpass
import http.server
import json
import logging
import os
from pathlib import Path
import re
import signal
import sqlite3
import ssl
import sys
import threading
import time

from archive import MAX_BYTES, Problem, decode
from features import PROFILE_MAX
from storage import Vault
import catalog

HOST = '127.0.0.1'
PORT = 38118
CAPABILITIES = {'service':'lingda-card-lab','api':2}


class LocalServer(http.server.ThreadingHTTPServer):
    daemon_threads = False
    allow_reuse_address = os.name != 'nt'
    request_queue_size = 8

    def __init__(self, vault, port=PORT, tls=None, *, points=None, assignments=None, handler=None):
        self.vault, self.tls = vault, tls
        if points is not None and points.vault is not vault:
            raise ValueError('Use the dedicated synthetic points vault')
        if assignments is not None and (tls is None or assignments.vault is not vault):
            raise ValueError('Assignments require their own TLS pilot vault')
        self.assignments = assignments
        self.points = points
        self.workers = threading.BoundedSemaphore(6)
        self.buckets = {}
        self.lock = threading.Lock()
        self.next_clean = 0
        super().__init__((HOST, port), handler or API)

    def limit(self, kind, maximum, period=60):
        with self.lock:
            now = time.monotonic()
            bucket = self.buckets.setdefault(kind, collections.deque())
            while bucket and bucket[0] <= now - period:
                bucket.popleft()
            if len(bucket) >= maximum:
                raise Problem(429, 'slow_down')
            bucket.append(now)

    def service_actions(self):
        if time.monotonic() >= self.next_clean:
            self.next_clean = time.monotonic() + 15
            try:
                self.vault.purge()
            except sqlite3.Error:
                logging.warning('Cleanup deferred')

    def process_request(self, request, addr):
        if not self.workers.acquire(blocking=False):
            return self.shutdown_request(request)
        try:
            super().process_request(request, addr)
        except Exception:
            self.workers.release()
            raise

    def process_request_thread(self, request, addr):
        try:
            request.settimeout(10)
            if self.tls:
                request = self.tls.wrap_socket(request, server_side=True)
            super().process_request_thread(request, addr)
        except (ssl.SSLError, OSError):
            request.close()
        finally:
            self.workers.release()

    def handle_error(self, request, client_address):
        logging.warning('Transport closed')


class API(http.server.BaseHTTPRequestHandler):
    server_version = 'LingdaCardLab'
    sys_version = ''

    def log_message(self, *_):
        # No raw request targets, identifiers, payloads, credentials, or authorization headers.
        pass

    def reply(self, status, value):
        result = json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf8')
        self.close_connection = True
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(result)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Connection', 'close')
        self.end_headers()
        self.wfile.write(result)

    def body(self, limit):
        sizes = self.headers.get_all('Content-Length', [])
        if len(sizes) != 1 or not re.fullmatch('[0-9]{1,10}', sizes[0]):
            raise Problem(411, 'length_required')
        n = int(sizes[0])
        if n > MAX_BYTES + 65536:
            raise Problem(413, 'too_large')
        raw = self.rfile.read(n)
        if len(raw) != n:
            raise Problem(400, 'truncated')
        if n > limit:
            raise Problem(413, 'too_large')
        if self.headers.get_content_type() != 'application/json' or self.headers.get('Content-Encoding'):
            raise Problem(415, 'json_required')
        return raw

    def route(self):
        vault = self.server.vault
        if self.headers.get('Origin') or self.headers.get('Transfer-Encoding'):
            raise Problem(403, 'native_only')
        endpoint = (self.command, self.path)
        # Consume bounded request bodies even for rejected operations. Otherwise a socket
        # closed with unread bytes can reset the connection before a 4xx reaches the client.
        if self.command in ('POST', 'PUT'):
            raw = self.body(PROFILE_MAX if self.path == '/v1/profile' else
                            MAX_BYTES if self.path == '/v1/cards' else 2048)
        if endpoint == ('GET', '/health'):
            with vault.connection() as db:
                db.execute('SELECT 1 FROM cards LIMIT 1')
            return {'ok': True}
        if endpoint == ('GET','/v1/capabilities'):
            return CAPABILITIES
        if endpoint == ('POST', '/v1/register'):
            if self.headers.get_all('Authorization'):
                raise Problem(403, 'invitation_only')
            self.server.limit('register', 8)
            return vault.register(decode(raw))
        if endpoint == ('POST', '/v1/session'):
            self.server.limit('login', 24)
            params = decode(raw)
            if type(params) is not dict or set(params) != {'account', 'password'}:
                raise Problem(400, 'invalid_login_format')
            return vault.login(params['account'], params['password'])
        auth = self.headers.get_all('Authorization', [])
        if len(auth) != 1 or not auth[0].startswith('Bearer '):
            raise Problem(401, 'session_expired')
        token = auth[0][7:]
        if self.server.assignments is not None and endpoint in (
                ('GET','/v2/assigned'), ('POST','/v2/assigned/resolve')):
            self.server.limit('assignment', 120)
            request=decode(raw) if self.command=='POST' else None
            if self.command=='POST' and type(request) is not dict:
                raise Problem(400,'bad_assignment')
            return self.server.assignments.resolve(token,request)
        if self.server.points is not None:
            if endpoint == ('GET', '/v2/points'):
                self.server.limit('wallet_read', 180)
                return self.server.points.snapshot(token)
            if self.command == 'POST' and self.path.startswith('/v2/points/'):
                self.server.limit('wallet_write', 120)
                return self.server.points.action(token, self.path[len('/v2/points/'):], decode(raw))
        if endpoint == ('DELETE', '/v1/session'):
            return vault.logout(token)
        if endpoint == ('GET', '/v1/stats'):
            return vault.stats(token)
        if endpoint == ('DELETE', '/v1/stats'):
            return vault.stats(token, 'withdraw')
        if endpoint == ('PUT', '/v1/stats'):
            self.server.limit('join', 36)
            return vault.stats(token, 'join', decode(raw))
        if endpoint == ('POST', '/v1/heartbeat'):
            self.server.limit('heartbeat', 240)
            return vault.stats(token, 'pulse', decode(raw))
        if endpoint == ('GET','/v1/catalog'):
            self.server.limit('catalog',60)
            return catalog.read(vault,token)
        if self.path == '/v1/reminder' and self.command in ('GET','POST','PUT'):
            self.server.limit('reminder',90)
            return catalog.reminder(vault,token,self.command,None if self.command=='GET' else decode(raw))
        if self.command == 'GET' and self.path in ('/v1/cards', '/v1/cards/meta', '/v1/profile', '/v1/profile/meta'):
            return vault.read(token, content=not self.path.endswith('/meta'), kind=self.path.split('/')[2])
        if self.command == 'PUT' and self.path in ('/v1/cards', '/v1/profile'):
            headers = self.headers.get_all('If-Match', [])
            if len(headers) != 1 or not re.fullmatch(r'"(0|[1-9][0-9]{0,14})"', headers[0]):
                raise Problem(428, 'revision_required')
            return vault.put(token, int(headers[0][1:-1]), raw, self.path.split('/')[2])
        raise Problem(404, 'not_found')

    def dispatch(self):
        try:
            status, result = 200, self.route()
        except Problem as exc:
            status, result = exc.status, {'error': exc.code}
        except (sqlite3.Error, OSError):
            status, result = 503, {'error': 'unavailable'}
        except Exception:
            status, result = 500, {'error': 'internal'}
        if self.path not in ('/health', '/v1/heartbeat', '/v1/stats'):
            logging.info('Card service %s %d', self.command, status)
        self.reply(status, result)

    do_POST = do_GET = do_PUT = do_DELETE = dispatch


def tls_context(cert, key):
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(cert, key)
    return ctx


@contextlib.contextmanager
def running(vault, port=0, tls=None, *, points=None, assignments=None, handler=None):
    """Used by integration tests with a disposable database and an OS-assigned port."""
    with LocalServer(vault, port, tls, points=points, assignments=assignments, handler=handler) as server:
        thread = threading.Thread(target=server.serve_forever, kwargs={'poll_interval': 0.05})
        thread.start()
        try:
            yield server.server_port
        finally:
            server.shutdown()
            thread.join()


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--db', required=True, type=Path)
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('init')
    create = commands.add_parser('add')
    create.add_argument('account')
    create.add_argument('--password-stdin', action='store_true')
    commands.add_parser('revoke').add_argument('account')
    issue = commands.add_parser('invite')
    issue.add_argument('--minutes', type=int, default=15)
    commands.add_parser('retract')
    srv = commands.add_parser('serve')
    srv.add_argument('--port', type=int, default=PORT)
    srv.add_argument('--cert', type=Path)
    srv.add_argument('--key', type=Path)
    srv.add_argument('--stop-file', type=Path, help='For temporary USB tests only')
    args = parser.parse_args()
    if args.command != 'init' and not args.db.is_file():
        parser.error('Initialize the isolated card database first')
    db = Vault(args.db)
    db.init()
    if args.command == 'init':
        print('Card database initialized')
    elif args.command == 'add':
        password = sys.stdin.readline().rstrip('\r\n') if args.password_stdin else getpass.getpass('Test password: ')
        db.add(args.account, password)
        print('Test account created')
    elif args.command == 'revoke':
        db.revoke(args.account)
        print('Sessions revoked')
    elif args.command == 'invite':
        # Only an operator with access to the local database sees the code, exactly once.
        print(db.issue(args.minutes * 60))
    elif args.command == 'retract':
        db.retract(getpass.getpass('Test invitation: ').strip())
        print('Invitation revoked')
    else:
        if bool(args.cert) != bool(args.key):
            parser.error('Provide both local TLS files')
        tls = tls_context(args.cert, args.key) if args.cert else None
        logging.basicConfig(level=logging.INFO, format='%(message)s')
        stop = threading.Event()
        for sig in (signal.SIGTERM, signal.SIGINT):
            signal.signal(sig, lambda *_: stop.set())
        with LocalServer(db, args.port, tls) as server:
            server.timeout = 0.5
            logging.info('Listening on %s:%d (TLS %s)', HOST, server.server_port, bool(tls))
            while not stop.is_set() and not (args.stop_file and args.stop_file.exists()):
                server.handle_request()
                server.service_actions()


if __name__ == '__main__':
    try:
        main()
    except Problem as error:
        sys.exit(error.code)
