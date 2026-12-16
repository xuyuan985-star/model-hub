"""No arguments starts an isolated integration test. --health probes a running local service read-only."""
import argparse
import concurrent.futures
import http.client
import json
from pathlib import Path
import secrets
import sqlite3
import ssl
import tempfile
import time

from archive import MAX_BYTES, SPEC, digest
from server import HOST, PORT, running
from storage import Vault


def request(port, method, path, token=None, data=None, revision=None, *, cert=None, timeout=8):
    headers = {'Accept': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    if data is not None:
        headers['Content-Type'] = 'application/json'
        if not isinstance(data, bytes):
            data = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    if revision is not None:
        headers['If-Match'] = f'"{revision}"'
    if cert:
        client = http.client.HTTPSConnection(HOST, port, timeout=timeout,
                                             context=ssl.create_default_context(cafile=str(cert)))
    else:
        client = http.client.HTTPConnection(HOST, port, timeout=timeout)
    try:
        client.request(method, path, data, headers)
        response = client.getresponse()
        if response.getheader('Cache-Control') != 'no-store':
            raise RuntimeError('Missing no-store on card response')
        return response.status, json.loads(response.read())
    finally:
        client.close()


def sample(level=4):
    data = {k: bounds[0] for k, bounds in SPEC['numbers'].items()}
    data.update({k: {} for k in SPEC['maps'] + SPEC['flags']})
    data.update(level=level, starter=1, opens=3, drawn=3, stardust=9,
                packs=dict(basic=7, sr=2, ssr=1, ur=0, v={'演示厂商': 3}),
                collected={'测试模型·甲': '演示厂商', 'test-b': '演示厂商'},
                counts=dict(R=2, SR=1, SSR=0, UR=0), dupe={'test-b': 1}, bookArt='auto',
                week=dict(k='', n=0), month=dict(k='', n=0), days=[],
                pity={k: dict(SR=0, SSR=0, UR=0) for k in ['since', 'best']})
    return data


def expect(result, code):
    if result[0] != code:
        raise AssertionError(f"Expected HTTP {code}, got {result[0]} / {result[1].get('error','unexpected')}")
    return result[1]


def integration():
    now = [int(time.time())]
    with tempfile.TemporaryDirectory(prefix='lingda-smoke-') as temp:
        unrelated = Path(temp) / 'different.db'
        connection = sqlite3.connect(unrelated)
        connection.execute('CREATE TABLE demo(n INTEGER)')
        connection.close()
        original = unrelated.read_bytes()
        try:
            Vault(unrelated).init()
        except RuntimeError:
            assert unrelated.read_bytes() == original
        else:
            raise AssertionError('Foreign database must be left untouched')
        print('PASS unrelated SQLite file left unchanged')
        path = Path(temp) / 'disposable.db'
        db = Vault(path, clock=lambda: now[0])
        db.init()
        users = [dict(account='test-'+suffix, password=secrets.token_urlsafe(20)) for suffix in ('east', 'west')]
        for user in users:
            db.add(**user)
        with running(db) as port:
            def call(*args):
                return request(port, *args)

            def login(user):
                return expect(call('POST', '/v1/session', None, user), 200)['token']

            expect(call('GET', '/health'), 200)
            expect(call('GET', '/v1/cards'), 401)
            expect(call('POST', '/v1/session', None, {}), 400)
            expect(call('POST', '/v1/session', None, {**users[0], 'password': secrets.token_hex(12)}), 401)
            alice, other, second = login(users[0]), login(users[1]), login(users[0])
            expect(call('POST', '/v1/register', alice, {}), 403)
            assert expect(call('GET', '/v1/cards/meta', alice), 200)['revision'] == 0
            data = sample()
            expect(call('PUT', '/v1/cards', alice, data), 428)
            saved = expect(call('PUT', '/v1/cards', alice, data, 0), 200)
            assert saved['revision'] == 1
            got = expect(call('GET', '/v1/cards', second), 200)
            assert json.loads(got['payload']) == data and digest(got['payload'].encode()) == saved['sha256']
            expect(call('PUT', '/v1/cards', alice, data, 0), 409)
            assert 'payload' not in expect(call('GET', '/v1/cards', other), 200)
            expect(call('GET', '/v1/cards?account=test-east', other), 404)
            large = sample(22)
            large.update(drawn=8500, counts=dict(R=8500, SR=0, SSR=0, UR=0),
                         collected={f'测试模型-{i}': '多字节演示厂商' for i in range(8500)}, dupe={})
            raw = json.dumps(large, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
            assert MAX_BYTES // 3 < len(raw) <= MAX_BYTES
            raw = raw.ljust(MAX_BYTES, b' ')
            receipt = expect(call('PUT', '/v1/cards', other, raw, 0), 200)
            fetched = expect(call('GET', '/v1/cards', other), 200)
            assert receipt['sha256'] == digest(raw) and fetched['payload'].encode() == raw
            expect(call('PUT', '/v1/cards', other, raw + b' ', 1), 413)
            assert json.loads(expect(call('GET', '/v1/cards', alice), 200)['payload'])['level'] == 4
            print('PASS login, first upload, exact fetch on second session, account isolation')
            print('PASS 768 KiB UTF-8 body identity including padding, 768 KiB + 1 rejected')
            for change in ({'level': -1}, {'counts': {}}, {'level': True}, {'days': ['2025-02-30']},
                           {'brawlStats': {}}, {'earned': {'tycoon-shop': 1}}, {'apiKey': 'forbidden'},
                           {'packs': []}, {'ach': {'__proto__': 1}}, {'timePending': 7},
                           {'sessions': []}, {'chats': []}, {'dupe': {'key': -1}}):
                expect(call('PUT', '/v1/cards', alice, dict(data, **change), 1), 422)
            expect(call('PUT', '/v1/cards', alice, b'{"x":1,"x":2}', 1), 400)
            expect(call('PUT', '/v1/cards', alice, b'{' + bytes(MAX_BYTES), 1), 413)
            assert expect(call('GET', '/v1/cards/meta', second), 200) == saved
            print('PASS format, size, duplicate keys, unrelated games and private fields rejected')
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                futures = [pool.submit(call, 'PUT', '/v1/cards', token, sample(i), 1)
                           for i, token in enumerate((alice, second), 10)]
                replies = [f.result() for f in futures]
            assert sorted(r[0] for r in replies) == [200, 409]
            winning = expect(call('GET', '/v1/cards', alice), 200)
            assert winning['revision'] == 2 and json.loads(winning['payload'])['level'] in (10, 11)
            print('PASS concurrent updates with identical version produce one write and one HTTP 409')
            expect(call('DELETE', '/v1/session', alice), 200)
            expect(call('GET', '/v1/cards', alice), 401)
            db.revoke(users[0]['account'])
            expect(call('GET', '/v1/cards/meta', second), 401)
            expect(call('PUT', '/v1/cards', second, data, 2), 401)
            now[0] += db.ttl + 1
            expect(call('GET', '/v1/cards', other), 401)
            expect(call('PUT', '/v1/cards', other, data, 1), 401)
            print('PASS logout, administrative revocation and expiry')
        reopened = Vault(path, clock=lambda: now[0])
        reopened.init()
        with running(reopened) as port:
            new_token = login(users[0])
            assert expect(call('GET', '/v1/cards', new_token), 200) == winning
            with reopened.connection(write=True) as conn:
                conn.execute("UPDATE cards SET content=X'00'")
            expect(call('GET', '/v1/cards', new_token), 409)
            print('PASS SQLite persistence after restart and damaged snapshot rejection')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--health', action='store_true')
    parser.add_argument('--port', type=int, default=PORT)
    parser.add_argument('--cert', type=Path)
    args = parser.parse_args()
    if not __debug__:
        parser.error('Run without -O so assertions are enabled')
    if args.health:
        if expect(request(args.port, 'GET', '/health', cert=args.cert), 200) != {'ok': True}:
            raise RuntimeError('Local health probe failed')
        print('PASS local health')
    else:
        integration()
