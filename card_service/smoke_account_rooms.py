"""Exercise only the normal account listener with a disposable account database."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import secrets
from tempfile import TemporaryDirectory
import time

from account_server import AccountVault, running_accounts
from smoke import request, expect


def test(root):
    now = [int(time.time())]
    vault = AccountVault(root/'test.sqlite', ttl=3600, clock=lambda: now[0])
    vault.init()
    with running_accounts(vault) as port:
        def call(token, op, game='duel', status=200, **args):
            return expect(request(port, 'POST', '/v1/rooms', token,
                                  dict(op=op, game=game, **args)), status)

        def register(name):
            data = dict(account=name, nickname=name, password=secrets.token_urlsafe(18),
                        termsVersion='account-v1')
            return expect(request(port, 'POST', '/v1/register', data=data), 200)['token']

        a, b, c = map(register, ['alpha', 'bravo', 'third'])
        call(None, 'inbox', status=401)
        call(a, 'find', account='bravo', status=400)
        call(a, 'create', account='alpha', status=404)
        call(a, 'create', game='other', status=400)
        call(a, 'inbox', target='bravo', status=400)
        call(a, 'request', account='bravo')
        assert call(b, 'inbox')['incoming'] == ['alpha']
        call(a, 'accept', account='bravo', status=403)
        call(a, 'create', account='bravo', status=403)
        call(b, 'accept', account='alpha')
        call(c, 'request', account='alpha')
        call(a, 'reject', account='third')
        call(c, 'request', account='alpha')
        call(a, 'accept', account='third')
        assert call(a, 'inbox')['friends'] == ['bravo', 'third']
        vault.init()
        for game, other in [('duel','brawl'),('brawl','duel')]:
            with ThreadPoolExecutor(2) as pool:
                r, dup = pool.map(lambda _: call(a, 'create', game, account='bravo'), range(2))
            assert dup == r and r['until'] == now[0]+900 and r['seat'] == 0
            code = r['code']
            assert not call(c, 'inbox', game)['rooms']
            assert all(v['code'] != code for v in call(b, 'inbox', other)['rooms'])
            assert call(b, 'inbox', game)['rooms'] == [dict(r, peer='alpha', seat=1)]
            call(c, 'join', game, code=code, rev=0, status=403)
            call(c, 'view', game, code=code, status=403)
            call(a, 'join', game, code=code, rev=0, status=403)
            call(b, 'join', other, code=code, rev=0, status=409)
            call(b, 'join', game, code=code, rev=1, status=409)
            call(b, 'join', game, code=code, rev=True, status=409)
            call(b, 'join', game, code=code, rev=0, seat=1, status=400)
            assert call(a, 'view', game, code=code)['phase']=='waiting'
            with ThreadPoolExecutor(2) as pool:
                state, again = pool.map(lambda _:call(b, 'join', game, code=code, rev=0), range(2))
            assert state == again == dict(r, seat=1, rev=1, phase='playing')
            host=call(a, 'view', game, code=code)
            match=host.pop('match')
            assert host == dict(state, seat=0)
            assert match['turn']==0 and match['actions']
            assert not call(b,'view',game,code=code)['match']['actions']
            assert call(a, 'create', game, account='bravo') == dict(state, seat=0)
            action=match['actions'][0]['id']
            call(b,'move',game,code=code,rev=1,action=action,status=422)
            call(b,'move',game,code=code,rev=1,action=code+'/1/1/0',status=409)
            call(a,'move',other,code=code,rev=1,action=action,status=409)
            call(a,'move',game,code=code,rev=1,action=action,winner=0,status=400)
            call(a,'move',game,code=code,rev=1,action=code+'/1/0/999',status=422)
            call(c,'move',game,code=code,rev=1,action=action,status=403)
            updated=call(a,'move',game,code=code,rev=1,action=action)
            call(a,'move',game,code=code,rev=1,action=action,status=409)
            assert updated['rev']==2 and updated==call(a,'view',game,code=code)
            if game=='brawl':
                guest=call(b,'view',game,code=code)['match']
                assert not guest['teams'] and 'picks' not in guest and 'seed' not in guest
                end=call(b,'move',game,code=code,rev=2,action=guest['actions'][1]['id'])
                assert end['phase']=='finished' and end['match']==call(a,'view',game,code=code)['match']
                assert end['match']['samples'] and end['match']['winner'] in (-1,0,1)
                call(b,'move',game,code=code,rev=3,action=code+'/3/1/0',status=409)
            free = call(b, 'create', game)
            call(a, 'join', other, code=free['code'], rev=0, status=409)
            call(c, 'view', game, code=free['code'],status=403)
            assert 'bravo' not in call(c,'inbox',game)['friends']
            call(c, 'join', game, code=free['code'], rev=0)
            assert call(c, 'view', game, code=free['code'])['seat']==1
            assert 'bravo' not in call(c,'inbox',game)['friends']
            call(a, 'join', game, code=free['code'], rev=0,status=403)
            assert call(b, 'create', game)['code']==free['code']
        now[0] += 900
        call(a, 'view', 'brawl', code=code, status=404)
        call(b, 'join', 'brawl', code=code, rev=0, status=404)
        assert not call(a, 'inbox')['rooms']
        vault.purge()
        with vault.connection() as db:
            assert not db.execute('SELECT * FROM rooms').fetchone()
        expect(request(port, 'DELETE','/v1/session', b), 200)
        call(b, 'inbox', status=401)
        print('PASS public room API: friends, directed and code rooms, game isolation, concurrent retries, expiry, logout')


if __name__ == '__main__':
    with TemporaryDirectory() as temp:
        test(Path(temp))
