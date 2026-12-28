"""Disposable account-only listener. No cloud credentials, no existing database."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
import secrets
import time

from account_server import AccountVault, running_accounts, PORT, CAPABILITIES, PRESENCE
from admin import account_console, Console
from features import STATS_VERSION, WINDOW
from storage import Vault
from smoke import request, expect


def online_test(path):
    now = [int(time.time())]
    vault = AccountVault(path, ttl=1200, clock=lambda: now[0])
    vault.init()
    operator = account_console(path)
    operator.clock = vault.clock
    with running_accounts(vault) as port, Console(operator, secrets.token_urlsafe(20), port=0) as admin:
        def call(method, route, key=None, data=None, status=200):
            return expect(request(port, method, route, token=key, data=data), status)

        def pulse(key, status=200, rev=1, **extra):
            return call('POST', '/v1/heartbeat', key,
                        dict(version=STATS_VERSION, revision=rev, **extra), status)

        def count(n):
            state = admin.dashboard()
            assert operator.online_count() == dict(asOf=now[0], online=n, window=300)
            assert state['accounts'] and not state['manage'] and state['online'] == n
            assert n == sum(u['status'] == 'online' for u in state['users'])

        creds = dict(account='local-1', password=secrets.token_urlsafe(18))
        reg = dict(creds, nickname='青空', termsVersion='account-v1')
        a = call('POST', '/v1/register', data=reg)['token']
        b = call('POST', '/v1/session', data=creds)['token']
        c = call('POST', '/v1/register', data=dict(reg, account='local-2', nickname='云朵'))['token']
        join = dict(version=STATS_VERSION, revision=1)
        count(0)
        pulse(None, 401)
        pulse(a, 403)
        call('GET', '/v1/stats', status=401)
        call('PUT', '/v1/stats', a, dict(join, device='no'), 403)
        call('DELETE', '/v1/stats', a, {}, 400)
        assert call('PUT', '/v1/stats', a, join)['here']
        assert not call('GET', '/v1/stats', b)['here']
        assert not call('GET', '/v1/session', c)['stats']['granted']
        pulse(b, 403)
        pulse(a, 403, at=now[0])
        count(0)
        assert pulse(a) == dict(ok=True, window=300)
        count(1)
        for key in (b,c):
            call('PUT', '/v1/stats', key, join)
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(pulse, (a, b, b, c)))
        count(2)
        assert admin.dashboard(search='local-2')['online'] == 2
        now[0] += WINDOW
        vault.purge()
        count(2)
        pulse(a)
        now[0] += 1
        count(1)
        vault.purge()
        with vault.connection() as db:
            assert db.execute('SELECT count(seen) FROM stats_sessions').fetchone()[0] == 1
        pulse(b)
        call('DELETE', '/v1/session', a)
        count(1)
        pulse(a, 401)
        assert not call('DELETE', '/v1/stats', b)['granted']
        count(0)
        pulse(b, 403)
        call('PUT', '/v1/stats', b, join, 409)
        call('PUT', '/v1/stats', b, dict(join,revision=2))
        pulse(b, 403)
        pulse(b, rev=2)
        pulse(c)
        count(2)
        vault.operator_change(1,0,'enabled',False)
        count(1)
        pulse(b, 401, rev=2)
        now[0] += 850
        pulse(c)
        now[0] += 49
        count(0)
        pulse(c, 401)
        print('PASS private account dashboard, opt-in, strict body, session isolation, dedup, 300/301s, revoke, disable, expiry')


def foreground_test(path):
    now = [int(time.time())]
    vault = AccountVault(path, ttl=1000, clock=lambda: now[0])
    vault.init()
    with running_accounts(vault) as port:
        def call(method, route, key=None, data=None, status=200):
            return expect(request(port, method, route, token=key, data=data), status)

        def pulse(key, status=200, **extra):
            return call('POST', '/v1/heartbeat', key, dict(body, **extra), status)

        def count(expected):
            assert vault.online_count()['online'] == expected
            view = vault.users(dashboard=True, search='missing')
            assert view['online'] == expected and not view['users']
            assert all(u['lastActive'] is None for u in vault.users()['users'])

        creds = dict(account='test-one', password=secrets.token_urlsafe(18))
        reg = dict(creds, nickname='本机', termsVersion='account-v1')
        a = call('POST', '/v1/register', data=reg)['token']
        b = call('POST', '/v1/session', data=creds)['token']
        c = call('POST', '/v1/register', data=dict(reg, account='test-two'))['token']
        info = call('GET', '/v1/stats', a)
        assert info['presence'] == PRESENCE and not info['granted'] and not info['here']
        body = dict(version=PRESENCE, revision=info['revision'])
        count(0)
        pulse(None, 401)
        pulse(a, 403, timestamp=0)
        pulse(a, 403, revision=True)
        pulse(a, 403, revision=2)
        call('PUT', '/v1/stats', a, body, 403)
        count(0)
        with ThreadPoolExecutor(4) as pool:
            assert all(x == dict(ok=True, window=WINDOW) for x in pool.map(pulse, [a, b, b, c]))
        count(2)
        assert vault.users(dashboard=True)['optedIn'] == 0
        with vault.connection() as db:
            assert db.execute('SELECT count(*) FROM session_presence').fetchone()[0] == 3
            assert not db.execute('SELECT 1 FROM stats_sessions').fetchone()
        vault.init()
        now[0] += 299
        count(2)
        now[0] += 1
        vault.purge()
        count(2)
        pulse(a)
        now[0] += 1
        count(1)
        vault.purge()
        with vault.connection() as db:
            assert db.execute('SELECT count(*) FROM session_presence').fetchone()[0] == 1
        call('DELETE', '/v1/session', a)
        count(0)
        pulse(a, 401)
        pulse(b)
        call('DELETE', '/v1/stats', b)
        count(0)
        pulse(b, 403)
        pulse(b, 403, revision=2)
        fresh = call('POST', '/v1/session', data=creds)['token']
        assert 'presence' not in call('GET','/v1/stats', fresh)
        pulse(fresh, 403, revision=2)
        pulse(c)
        count(1)
        legacy = dict(version=STATS_VERSION, revision=1)
        call('PUT', '/v1/stats', c, legacy)
        call('POST', '/v1/heartbeat', c, legacy)
        assert vault.online_count()['online'] == 1
        vault.operator_change(2,0,'enabled',False)
        count(0)
        pulse(c, 401)
        with vault.connection() as db:
            assert not db.execute('SELECT 1 FROM session_presence').fetchone()
        print('PASS aggregate-only foreground presence, no implied opt-in, multi-device, legacy withdrawal, 299/300/301 s, logout and disable')


def smoke():
    with TemporaryDirectory() as work:
        online_test(Path(work) / 'presence.db')
        foreground_test(Path(work) / 'foreground.db')
        now = [int(time.time())]
        path = Path(work) / 'accounts.db'
        vault = AccountVault(path, ttl=60, clock=lambda: now[0])
        vault.init()
        for first, other in ((vault, Vault(path)), (Vault(Path(work)/'lab.db'), AccountVault(Path(work)/'lab.db'))):
            first.init()
            original = first.path.read_bytes()
            try:
                other.init()
            except RuntimeError:
                assert first.path.read_bytes() == original
            else:
                raise AssertionError('lab and account databases must be isolated')
        with running_accounts(vault) as port:
            def call(method, path, code=200, **kw):
                return expect(request(port, method, path, **kw), code)
            meta = call('GET', '/v1/capabilities')
            assert meta == dict(service='lingda-account', api=1, termsVersion='account-v1',
                                openRegistration=True, publicPool=1, poolXp=1, friendRooms=CAPABILITIES['friendRooms'],
                                friendMatches=CAPABILITIES['friendRooms'], roomArena=2 if CAPABILITIES['friendRooms'] else 0)
            assert call('GET', '/health')['ok']
            creds = dict(account='moon-33', password=secrets.token_urlsafe(20))
            reg = dict(creds, nickname='月亮🌒', invite=vault.issue(), termsVersion='account-v1')
            def register(code=400, **override):
                return call('POST','/v1/register',code,data={**reg, **override})
            assert register(termsVersion='test-terms-v1')['error']=='terms_required'
            assert register(account='abc')['error']=='invalid_account'
            assert register(invite=None)['error']=='invalid_invite'
            for invalid in ('1'*5, ' '*6, 'x'*129):
                assert register(password=invalid)['error']=='invalid_password'
            assert register(stats=True)['error']=='invalid_registration'
            with ThreadPoolExecutor(2) as pool:
                raced = list(pool.map(lambda _: request(port, 'POST','/v1/register',data=reg), range(2)))
            assert sorted(code for code, _ in raced) == [200,400]
            assert next(v for k,v in raced if k==400)['error']=='invalid_invite'
            signed = next(v for k,v in raced if k==200)
            a = signed['token']
            assert signed['nickname']==reg['nickname'] and not signed['stats']['granted']
            assert signed['access']==dict(active=False,state='pending')
            plain = {k:v for k,v in reg.items() if k!='invite'}
            minimum = dict(account='plain1',password=f'{secrets.randbelow(1000000):06d}')
            ordinary = call('POST','/v1/register',data={**plain,**minimum})
            assert call('POST','/v1/session',data=minimum)['account']==minimum['account']
            other = register(200,account='plain2',invite='',password='x'*128)
            print('PASS password bounds, six-digit signup and re-login')
            assert ordinary['access']==other['access']=={'active':False}
            register(400,account='plain3',invite=45)
            assert register(400,account='plain4',invite='bad')['error']=='invalid_invite'
            assert register(400,account='plain5',invite='',model='free')['error']=='invalid_registration'
            def redeem(tok, code, status):
                return call('POST','/v1/session',status,token=tok,data={'redeemInvite':code})
            one = vault.issue()
            assert redeem(a, one, 409)['error']=='already_bound'
            redeem('x'*43, one, 401)
            with ThreadPoolExecutor(2) as pool:
                responses=list(pool.map(lambda who: request(port,'POST','/v1/session',token=who['token'],
                    data={'redeemInvite':one}),[ordinary,other]))
            assert sorted(r[0] for r in responses)==[200,400]
            assert sum(vault.current(x['token'])['access'].get('state')=='pending' for x in (ordinary,other))==1
            mock = secrets.token_urlsafe(22)
            vault.configure('https://example.invalid/v1','vendor/chat-model',mock,1)
            direct = vault.current(a,True)['access']
            assert direct['credential']==mock and direct['model']=='vendor/chat-model'
            assert direct['phoneTools'] is False and direct['newsTranslation'] is True
            assert mock not in str(call('GET','/v1/session',token=a))
            assert vault.current(a)['access']['binding']==direct['binding']
            vault.configure('https://example.invalid/v1','vendor/chat-model',mock,1,
                            phone_tools=True, news_translation=False)
            updated = call('GET','/v1/session',token=a)['access']
            assert updated['phoneTools'] is True and updated['newsTranslation'] is False
            assert 'credential' not in updated and updated['binding']!=direct['binding']
            vault.configure('https://example.invalid/v1','next-model',secrets.token_urlsafe(24),1)
            assert vault.current(a)['access']['binding']!=direct['binding']
            assert mock.encode() not in path.read_bytes()
            print('PASS open registration, optional invite, pending assignment, single-use binding, credential isolation, rotation')
            second = vault.issue()
            register(409,invite=second)
            b = register(200,account='other22',invite=second)['token']
            assert vault.users()['online']==0
            with vault.connection() as db:
                assert db.execute('SELECT count(*) FROM invite_access').fetchone()[0]==3
                assert not db.execute("SELECT 1 FROM account_info WHERE terms_version IS NULL").fetchone()
            for url in ('/v1/cards','/v1/profile','/v1/users','/v1/catalog','/admin','/operator/','/v2/points','/v2/assigned'):
                call('GET',url,404,token=a)
            def me(token, code=200):
                return call('GET','/v1/session',code,token=token)
            assert me(a)['account']=='moon-33' and 'token' not in me(a)
            assert me(b)['account']=='other22'
            for name in ('moon-33', 'missing55'):
                assert call('POST','/v1/session',401,data=dict(creds, account=name, password=secrets.token_urlsafe(20)))['error']=='invalid_login'
            c = call('POST','/v1/session',data=creds)['token']
            assert a != c
            call('DELETE','/v1/session',token=a)
            me(a,401)
            assert me(c)['nickname']==reg['nickname']
            vault.revoke(creds['account'])
            me(c,401)
            assert me(b)['account']=='other22'
            d = call('POST','/v1/session',data=creds)['token']
            vault.operator_change(1,0,'enabled',False)
            me(d,401)
            assert call('POST','/v1/session',401,data=creds)['error']=='invalid_login'
            now[0]+=60
            me(b,401)
            vault.purge()
            with vault.connection() as db:
                assert not db.execute('SELECT 1 FROM sessions').fetchone()
                assert db.execute("SELECT DISTINCT terms_version FROM account_info").fetchall()[0][0]=='account-v1'
            print('PASS separate databases, invite race, registration, login, isolation, logout, revocation, disable, expiry')
            print('PASS no fabricated legacy opt-in, no lab, cloud, billing or admin routes')


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--health',action='store_true')
    parser.add_argument('--port',type=int,default=PORT)
    args=parser.parse_args()
    if args.health:
        live = expect(request(args.port,'GET','/v1/capabilities'),200)
        if (expect(request(args.port,'GET','/health'),200) != {'ok':True} or
                live.pop('phoneBinding', '') not in ('', 'sms', 'password') or live != CAPABILITIES):
            raise SystemExit('Wrong service or incompatible version')
        print('PASS account service health and protocol')
    else:
        smoke()
