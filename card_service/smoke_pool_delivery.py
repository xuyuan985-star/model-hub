"""Disposable account API + private operator. No real upstream or credentials."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
import secrets
import time

from account_server import AccountVault, running_accounts
from archive import Problem
from smoke import request, expect


def smoke():
    with TemporaryDirectory() as root:
        now = [int(time.time())]
        vault = AccountVault(Path(root)/'accounts.db', ttl=7*86400, clock=lambda: now[0])
        vault.init()
        def signup(name):
            return vault.register(dict(account=name, nickname=name, termsVersion='account-v1',
                                       password=secrets.token_urlsafe(20), invite=''))['token']
        a, b = signup('alpha'), signup('bravo')
        with running_accounts(vault) as port:
            def apply(token, route='promo', code=200, **extra):
                return expect(request(port, 'POST', '/v1/session', token,
                                      dict(applyPool=route, **extra)), code)
            def claim(token, code=200, **extra):
                answer=expect(request(port, 'POST', '/v1/session', token, dict(claimPoolXp=True, **extra)), code)
                return answer['pool'] if code==200 else answer
            def status(token):
                return expect(request(port, 'GET', '/v1/session', token), 200)['pool']
            apply(a, verified=True, code=400)
            apply(a, account='bravo', code=400)
            apply(a, 'invalid', code=400)
            with ThreadPoolExecutor(2) as workers:
                results = list(workers.map(apply, (a, a)))
            apply('invalid', code=401)
            pending = dict(state='pending', route='promo')
            assert results == [dict(pool=pending)]*2 and status(a) == pending
            assert status(b) == dict(state='none')
            assert vault.pool_pending() == [('alpha', 'promo')]
            assert claim(a)['state']=='empty' and status(a)==pending
            claim(a, 400, account='bravo')
            claim('invalid',401)
            assert not vault.current(a, True)['access']['active']
            print('PASS authenticated applications, duplicate taps, no client approval, separate accounts')

            url = 'https://example.invalid/v1'
            key = secrets.token_urlsafe(32)
            def deny(fn):
                try:
                    fn()
                except (Problem, ValueError):
                    return
                raise AssertionError('expected rejection')
            invite_key = secrets.token_urlsafe(32)
            vault.configure(url, 'invite-1', invite_key, 1)
            deny(lambda: vault.stock_pool(url, 'pool-1', invite_key, 1))
            vault.stock_pool(url,'pool-1',key,1)
            with ThreadPoolExecutor(2) as workers:
                issued=list(workers.map(claim,(a,a)))
            assert issued[0]==issued[1] and issued[0]['route']=='xp' and issued[0]['state']=='active'
            assert claim(b)['state']=='empty' and status(b)==dict(state='none')
            assert not vault.pool_pending() and key not in str(issued)
            assert apply(b, 'promo')['pool']['state'] == 'pending'
            deny(lambda: vault.configure(url, 'invite-1', key, 1))
            deny(lambda: vault.approve_pool('alpha', 'xp', url, 'changed', secrets.token_urlsafe(20), 1))
            active = status(a)
            assert active['state'] == 'active' and active['model'] == 'pool-1'
            assert key not in str(active) and 'base' not in active
            assert key not in str(vault.current(a, True))
            assert apply(a)['pool']['binding'] == active['binding']
            deny(lambda: vault.approve_pool('bravo', 'promo', url, 'pool-1', key, 1))
            assert status(b)['state'] == 'pending'
            vault.init()
            binding = active['binding']
            assert vault.current(a, True, binding)['access']['credential'] == key
            assert key not in str(vault.current(b, True, binding))
            vault.redeem(a, vault.issue())
            assert vault.current(a, True)['access']['model'] == 'invite-1'
            assert vault.current(a, True, binding)['access']['model'] == 'pool-1'
            print('PASS operator approval, unique credential, persistence, invite coexistence and isolation')
            path = vault._pool_file(binding)
            path.write_bytes(b'{}')
            assert status(a)['state'] == 'unavailable'
            assert not vault.current(a, True, binding)['access']['active']
            vault.revoke_pool('alpha')
            assert not path.exists()
            assert status(a)['state'] == 'revoked'
            assert apply(a)['pool']['state']=='revoked'
            assert claim(a)['state']=='revoked'
            assert not vault.current(a, True, binding)['access']['active']
            vault.reopen_pool('alpha')
            assert status(a)==dict(state='none')
            assert claim(a)['state']=='empty'
            vault.approve_pool('bravo', 'promo', url, 'pool-2', secrets.token_urlsafe(20), 1)
            previous = status(b)['binding']
            now[0] += 86400
            assert status(b)['state'] == 'expired'
            assert not vault.current(b, True, previous)['access']['active']
            print('PASS XP instant delivery, repeat claims, no stock, pending promotion upgrade, revoked claim')
            assert apply(b, 'promo')['pool']['state'] == 'pending'
            vault.approve_pool('bravo', 'promo', url, 'pool-3', secrets.token_urlsafe(20), 1)
            assert status(b)['binding'] != previous and not vault._pool_file(previous).exists()
            assert not vault.current(b, True, previous)['access']['active']
            vault.revoke('bravo')
            apply(b, 'promo', 401)
            claim(b,401)
            print('PASS revoked/expired grants, fresh review and revoked session')

            c = signup('charlie')
            vault.stock_pool(url,'stale',secrets.token_urlsafe(20),1)
            vault.stock_pool(url,'broken',secrets.token_urlsafe(20),2)
            with vault.connection() as db:
                broken=db.execute('SELECT binding FROM pool_stock ORDER BY expires DESC LIMIT 1').fetchone()[0]
            vault._pool_file(broken).write_bytes(b'{}')
            now[0]+=86400
            vault.stock_pool(url,'last',secrets.token_urlsafe(20),2)
            with ThreadPoolExecutor(2) as workers:
                race=list(workers.map(claim,(a,c)))
            assert sorted(r['state'] for r in race)==['active','empty']
            assert next(r['model'] for r in race if r['state']=='active')=='last'
            print('PASS two accounts contest last grant, expired and damaged inventory skipped')

            target, other = signup('reserved'), signup('other')
            vault.stock_pool(url, 'private', secrets.token_urlsafe(20), reserve_for='reserved')
            assert claim(other)['state']=='empty'
            grant=claim(target)
            assert grant['state']=='active' and grant['model']=='private'
            assert claim(target)['binding']==grant['binding']
            with vault.connection() as db:
                assert not db.execute('SELECT 1 FROM pool_reservations').fetchone()
            print('PASS reserved XP inventory is claimed once by its intended account')


if __name__ == '__main__':
    smoke()
