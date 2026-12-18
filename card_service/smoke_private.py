"""Synthetic data. Standalone Python 3.10+ private pilot checks, never uses a live service."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import secrets
import tempfile
import sqlite3
from archive import Problem
from features import WINDOW, STATS_VERSION
from server import running
from smoke import expect, request, sample
from storage import Vault, APP_ID


def test_user():
    return dict(account='test-' + secrets.token_hex(5), password=secrets.token_urlsafe(20))


def create_v1(path):
    with sqlite3.connect(path) as db:
        db.execute('PRAGMA application_id='+str(APP_ID))
        db.execute('PRAGMA user_version=1')
        db.execute('CREATE TABLE accounts(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE,salt BLOB NOT NULL,verifier BLOB NOT NULL,generation INTEGER NOT NULL DEFAULT 1)')
        db.execute('CREATE TABLE sessions(key BLOB PRIMARY KEY NOT NULL,owner INTEGER NOT NULL REFERENCES accounts(id),expires INTEGER NOT NULL)')
        db.execute('CREATE TABLE cards(owner INTEGER PRIMARY KEY REFERENCES accounts(id),revision INTEGER NOT NULL,saved INTEGER NOT NULL,checksum TEXT NOT NULL,content BLOB NOT NULL)')
        db.execute("INSERT INTO accounts(name,salt,verifier) VALUES('test-legacy',randomblob(16),randomblob(32))")


def integration():
    now = [1800000000]
    with tempfile.TemporaryDirectory(prefix='lingda-private-smoke-') as tmp:
        path = Path(tmp)/'private.sqlite3'
        create_v1(path)
        v = Vault(path, clock=lambda: now[0])
        v.init()
        assert v.users()['users'][0] == dict(accountId='test-legacy', createdAt=None, lastActive=None, status='not_opted_in')
        print('PASS additive upgrade of v1, no invented time or consent')
        a, b, c = test_user(), test_user(), test_user()
        def call(*args):
            return request(port, *args)
        def reg(person, invite, extra=None):
            return call('POST', '/v1/register', None, dict(dict(person, invite=invite, nickname='小舟', termsVersion='test-terms-v1'), **(extra or {})))
        def read(token):
            return expect(call('GET', '/v1/stats', token), 200)
        def agree(token, revision=1):
            return expect(call('PUT', '/v1/stats', token, dict(version=STATS_VERSION, revision=revision)), 200)
        def pulse(token, code=200, revision=1):
            return expect(call('POST', '/v1/heartbeat', token, dict(version=STATS_VERSION, revision=revision)), code)
        def login(user):
            return expect(call('POST', '/v1/session', None, user), 200)['token']
        with running(v) as port:
            expect(reg(a, None), 400)
            expect(reg(a, 'LD-' + 'a'*32, {'role':'admin'}), 400)
            revoked, expired = v.issue(), v.issue(1)
            v.retract(revoked)
            now[0] += 1
            expect(reg(a, revoked), 400)
            expect(reg(a, expired), 400)
            invite = v.issue()
            with ThreadPoolExecutor(max_workers=2) as pool:
                results = list(pool.map(lambda _: reg(a, invite), range(2)))
            assert sorted(r[0] for r in results) == [200,400]
            success = next(r[1] for r in results if r[0] == 200)
            assert set(success) == {'account','token','stats','expiresAt','nickname'}
            assert success['nickname']=='小舟'
            t1 = success['token']
            assert not success['stats']['granted'] and not success['stats']['here']
            expect(reg(b, invite), 400)
            expect(reg(b, None), 400)
            expect(reg(b, None), 429)
            with v.connection() as db:
                assert db.execute('SELECT COUNT(*) FROM accounts').fetchone()[0] == 2
                assert db.execute('SELECT COUNT(*) FROM invites').fetchone()[0] == 0
                assert not db.execute('SELECT 1 FROM stats_sessions').fetchone()
            print('PASS expiring, retractable invitations; one winner on simultaneous redemption, no account privilege or quota, rate limited')
        with running(v) as port:
            inv = v.issue()
            for update,reason in [({'termsVersion':None},'terms_required'),({'termsVersion':'unknown'},'terms_required'),
                    ({'nickname':'  '},'invalid_nickname'),({'nickname':'a'*25},'invalid_nickname'),
                    ({'nickname':'a\u202eb'},'invalid_nickname'),({'password':'short'},'invalid_password'),
                    ({'account':'invalid'},'invalid_account')]:
                result = expect(reg(b, inv, update), 400)
                assert result['error'] == reason
            assert not v.users()['online']
            v.retract(inv)
            print('PASS required terms, name, nickname and password errors leave invite intact')
        with running(v) as port:
            code = v.issue()
            expect(reg(a, code), 409)
            expect(reg(b, code, {'stats':'unknown'}), 400)
            b_res = expect(reg(b, code), 200)
            assert not b_res['stats']['granted']
            tb = b_res['token']
            inv = v.issue()
            expect(reg(c, inv, {'stats':STATS_VERSION}), 400)
            tc = expect(reg(c, inv), 200)['token']
            assert not read(tc)['here']
            agree(tc)
            assert read(tc)['here']
            t2 = login(a)
            for tok in [t1, t2, tb]:
                pulse(tok, 403)
            assert v.users()['online'] == 0
            expect(call('PUT', '/v1/stats', t1, dict(version='old',revision=1)), 403)
            expect(call('PUT', '/v1/stats', t1, dict(version=STATS_VERSION,revision=True)), 403)
            expect(call('POST', '/v1/heartbeat', tc, dict(version=STATS_VERSION,revision=1,at=now[0])), 403)
            assert v.users()['online'] == 0
            prefs = dict(theme='dark', currency='CNY', textModel='glm-5.4')
            expect(call('PUT','/v1/profile', t1,prefs), 428)
            expect(call('PUT','/v1/profile', t1,prefs,0), 200)
            saved = expect(call('GET','/v1/profile', t2), 200)
            assert saved['revision'] == 1 and json.loads(saved['payload']) == prefs
            assert 'payload' not in expect(call('GET','/v1/profile/meta', t2), 200)
            assert 'payload' not in expect(call('GET','/v1/profile', tb), 200)
            for invalid in (dict(prefs, key='synthetic'),dict(prefs, endpoint='custom'),dict(prefs, messages=[]),
                            dict(prefs, game={}),dict(prefs, theme='auto2'),dict(prefs, textModel=1),
                            dict(prefs, textModel='private-alias'),dict(prefs, currency=['CNY']),{}):
                expect(call('PUT', '/v1/profile', t2, invalid, 1),422)
            expect(call('PUT', '/v1/profile', t2, b'x'*513, 1),413)
            with ThreadPoolExecutor(max_workers=2) as pool:
                changes = list(pool.map(lambda t:call('PUT','/v1/profile',t,prefs,1),[t1,t2]))
            assert sorted(r[0] for r in changes) == [200,409]
            expect(call('PUT','/v1/cards', t1, sample(), 0), 200)
            assert expect(call('GET','/v1/profile/meta',t2),200)['revision'] == 2
            assert v.users()['online'] == 0 and not any(u['lastActive'] for u in v.users()['users'])
            print('PASS registration/login without opt-in, unknown policy off, no activity from business operations, non-consenting direct pulses rejected')
            print('PASS strict profile projection, separate save revisions, cross-account denial, concurrent edits protected')
            assert agree(t1)['here'] and not read(t2)['here']
            pulse(t2, 403)
            agree(t2)
            with ThreadPoolExecutor(max_workers=4) as pool:
                list(pool.map(pulse, [t1,t1,t2,t2]))
            assert v.users()['online'] == 1
            pulse(tc)
            assert v.users()['online'] == 2
            page1, page2 = v.users(1,2), v.users(2,2)
            assert page1['online'] == page2['online'] == 2 and len(page1['users']) == len(page2['users']) == 2
            assert page1['users']+page2['users'] == v.users()['users']
            now[0] += WINDOW - 1
            assert v.users()['online'] == 2
            now[0] += 1
            v.purge()
            assert v.users()['online'] == 2
            now[0] += 1
            assert v.users()['online'] == 0
            v.purge()
            with v.connection() as db:
                assert not db.execute('SELECT 1 FROM stats_sessions WHERE seen IS NOT NULL').fetchone()
            print('PASS 299/300/301s boundary, duplicate pulses, one account on two devices, stable pagination and cleanup')
            pulse(t1)
            pulse(t2)
            expect(call('DELETE','/v1/session', t1),200)
            assert v.users()['online'] == 1
            pulse(t1,401)
            expect(call('DELETE','/v1/stats',t2),200)
            assert v.users()['online'] == 0 and not read(t2)['here']
            pulse(t2,403)
            expect(call('PUT','/v1/stats', t2,dict(version=STATS_VERSION,revision=1)),409)
            with v.connection() as db:
                assert not db.execute('SELECT 1 FROM stats_sessions WHERE seen IS NOT NULL').fetchone()
            pulse(tc)
            v.revoke(c['account'])
            pulse(tc,401)
            assert v.users()['online'] == 0
            agree(t2,2)
            pulse(t2,200,2)
            with v.connection(write=True) as db:
                db.execute("UPDATE account_info SET stats_version='previous' WHERE stats_version<>''")
            v.init()
            assert not read(t2)['granted'] and v.users()['online'] == 0
            pulse(t2,403,2)
            agree(t2,3)
            pulse(t2,200,3)
            now[0] += v.ttl
            pulse(t2,401,3)
            expect(call('GET','/v1/profile',t2),401)
            assert v.users()['online'] == 0
            v.purge()
            with v.connection() as db:
                assert not db.execute('SELECT 1 FROM stats_sessions').fetchone()
            print('PASS logout, withdrawal clears all activity, stale opt-in rejected, policy upgrade, revocation and session expiration')
        assert all(x.encode() not in path.read_bytes() for x in [a['password'],invite,t1,t2,tc])
        print('PASS no plaintext test password, invite or bearer in SQLite')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run smoke tests without -O')
    integration()
