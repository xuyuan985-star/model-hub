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
            def apply(token, route='xp', code=200, **extra):
                return expect(request(port, 'POST', '/v1/session', token,
                                      dict(applyPool=route, **extra)), code)
            def status(token):
                return expect(request(port, 'GET', '/v1/session', token), 200)['pool']
            apply(a, verified=True, code=400)
            apply(a, account='bravo', code=400)
            apply(a, 'invalid', code=400)
            with ThreadPoolExecutor(2) as workers:
                results = list(workers.map(apply, (a, a)))
            apply('invalid', code=401)
            pending = dict(state='pending', route='xp')
            assert results == [dict(pool=pending)]*2 and status(a) == pending
            assert status(b) == dict(state='none')
            assert vault.pool_pending() == [('alpha', 'xp')]
            assert apply(b, 'promo')['pool']['state'] == 'pending'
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
            deny(lambda: vault.approve_pool('alpha', 'promo', url, 'pool-1', key, 1))
            invite_key = secrets.token_urlsafe(32)
            vault.configure(url, 'invite-1', invite_key, 1)
            deny(lambda: vault.approve_pool('alpha', 'xp', url, 'pool-1', invite_key, 1))
            vault.approve_pool('alpha', 'xp', url, 'pool-1', key, 1)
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
            assert not vault.current(a, True, binding)['access']['active']
            vault.approve_pool('bravo', 'promo', url, 'pool-2', secrets.token_urlsafe(20), 1)
            previous = status(b)['binding']
            now[0] += 86400
            assert status(b)['state'] == 'expired'
            assert not vault.current(b, True, previous)['access']['active']
            assert apply(b, 'promo')['pool']['state'] == 'pending'
            vault.approve_pool('bravo', 'promo', url, 'pool-3', secrets.token_urlsafe(20), 1)
            assert status(b)['binding'] != previous and not vault._pool_file(previous).exists()
            assert not vault.current(b, True, previous)['access']['active']
            vault.revoke('bravo')
            apply(b, 'promo', 401)
            print('PASS revoked/expired grants, fresh review and revoked session')


if __name__ == '__main__':
    smoke()
