"""Disposable account-only listener. No cloud credentials, no existing database."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
import secrets
import time

from account_server import AccountVault, running_accounts, PORT, CAPABILITIES
from storage import Vault
from smoke import request, expect


def smoke():
    with TemporaryDirectory() as work:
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
            assert meta == dict(service='lingda-account', api=1, termsVersion='account-v1', openRegistration=True)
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
            assert signed['nickname']==reg['nickname'] and 'stats' not in signed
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
            assert mock not in str(call('GET','/v1/session',token=a))
            assert vault.current(a)['access']['binding']==direct['binding']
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
            for url in ('/v1/cards','/v1/profile','/v1/stats','/v1/catalog','/admin','/v2/points','/v2/assigned'):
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
            print('PASS account-only routes, consent stays off, no lab, cloud, billing or admin routes')


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--health',action='store_true')
    parser.add_argument('--port',type=int,default=PORT)
    args=parser.parse_args()
    if args.health:
        if (expect(request(args.port,'GET','/health'),200) != {'ok':True} or
                expect(request(args.port,'GET','/v1/capabilities'),200) != CAPABILITIES):
            raise SystemExit('Wrong service or incompatible version')
        print('PASS account service health and protocol')
    else:
        smoke()
