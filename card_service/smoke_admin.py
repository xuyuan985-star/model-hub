"""Offline admin authorization, auditing and data-minimization checks."""
import base64
import concurrent.futures
from contextlib import contextmanager
import http.client
import json
from pathlib import Path
import secrets
import tempfile
import threading
import time

from admin import Console, HOST, TITLE
from features import STATS_VERSION
from server import running
from smoke_private import test_user
from storage import Vault


@contextmanager
def console(vault, password, **options):
    with Console(vault, password, port=0, **options) as instance:
        t = threading.Thread(target=instance.serve_forever, kwargs={'poll_interval':0.05})
        t.start()
        try:
            yield instance
        finally:
            instance.shutdown()
            t.join()


def basic(value):
    return 'Basic ' + base64.b64encode(('operator:'+value).encode('utf-8')).decode('ascii')


def get(port, uri='/', auth=None, **extra):
    con = http.client.HTTPConnection(HOST, port, timeout=10)
    try:
        headers = dict(extra)
        if auth:
            headers['Authorization'] = auth
        con.request('GET', uri, headers=headers)
        reply = con.getresponse()
        assert reply.getheader('Cache-Control') == 'no-store'
        return reply.status, reply.read().decode('utf8')
    finally:
        con.close()


def integration():
    now = [1800000000]
    with tempfile.TemporaryDirectory(prefix='operator-scoped-') as root:
        password, other = secrets.token_urlsafe(24), secrets.token_urlsafe(24)
        v = Vault(Path(root)/'audit.sqlite3', clock=lambda: now[0])
        v.init()
        a, b = test_user(), test_user()
        key = v.register(dict(a, invite=v.issue(), nickname='小舟', termsVersion='test-terms-v1'))['token']
        v.register(dict(b, invite=v.issue(), nickname='小舟', termsVersion='test-terms-v1'))
        v.stats(key,'join',dict(revision=1,version=STATS_VERSION))
        v.stats(key,'pulse',dict(revision=1,version=STATS_VERSION))
        for bad in ('', '123', ' '*25):
            try:
                Console(v,bad,0)
                raise AssertionError('Accepted an invalid operator password')
            except ValueError:
                pass
        auth = basic(password)
        user = 'Bearer '+key
        with console(v,password) as app, running(v) as ordinary:
            port = app.server_port
            assert app.server_address[0] == HOST
            for path in ['/', '/v1/users']:
                for val in [None, user]:
                    code, body = get(port,path,val)
                    assert code == 401 and TITLE not in body and a['account'] not in body
                assert get(ordinary,path,user)[0] == 404
                assert get(ordinary,path,auth)[0] == 401
            assert get(port, '/', basic(other))[0] == 401
            assert get(port, '/', auth, Host='example.invalid')[0] == 403
            assert get(port, '/', auth, Origin='https://example.invalid')[0] == 403
            print('PASS admin closed to anonymous, normal session, wrong secret, cross-origin; admin auth unusable on user listener')
            status, page = get(port, '/', auth)
            assert status == 200 and TITLE in page and a['account'] in page and '未统计' in page
            for path in ('/v1/users', '/v1/users?'):
                status, raw = get(port, path, auth)
                assert status == 200
                default = json.loads(raw)
                assert default['limit'] == 20 and default['page'] == 1 and len(default['users']) == 2
            print('PASS console and API support default pagination with no query on Python 3.10+')
            obj = json.loads(get(port,'/v1/users?limit=1&page=1',auth)[1])
            assert obj['online'] == 1 and obj['total'] == 2 and len(obj['users']) == 1
            assert set(obj['users'][0]) == {'accountId','createdAt','lastActive','status','displayName'}
            for bad in ['limit=0','limit=51','page=-1','page=1&page=2','owner=1',
                        'page', 'limit=', 'page=1&', '&limit=1', 'limit=1&page=1&extra=1']:
                assert get(port,'/v1/users?'+bad,auth)[0] == 400
            v.stats(key, 'withdraw')
            assert json.loads(get(port, '/v1/users', auth)[1])['online'] == 0
            assert get(port,'/v1/cards',auth)[0] == 404
            assert get(port,'/v1/profile',auth)[0] == 404
            app.deadline = time.monotonic()-1
            assert get(port,'/',auth)[0] == 401
            assert get(port,'/v1/users',auth)[0] == 401
            print('PASS read-only data projection, withdrawal, pagination bounds and expired console')
        with console(v, other) as app:
            assert get(app.server_port, '/',auth)[0] == 401
            with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
                results = list(pool.map(lambda _: get(app.server_port,'/v1/users',user)[0],range(10)))
            assert results.count(429) == results.count(401) == 5
        with v.connection() as db:
            audit = [dict(r) for r in db.execute('SELECT * FROM admin_audit')]
            assert {r['result'] for r in audit} >= {200,401,403,429}
            assert all(set(r) == {'at','action','result'} for r in audit)
            assert not any(value in str(audit) for value in [a['account'], key, password, other, HOST])
        now[0] += 7*86400
        v.purge()
        with v.connection() as db:
            assert db.execute('SELECT count(*) FROM admin_audit').fetchone()[0] == 0
        print('PASS separate temporary identity, bounded concurrent attempts, redacted audit and 7-day cleanup')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run tests without -O')
    integration()
