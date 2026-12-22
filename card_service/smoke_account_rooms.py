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
        def lookup(token, code, game='duel'):
            return call(token,'view',game,code=code)

        def submit(token, view, action, **args):
            return call(token, 'move', view['game'], code=view['code'],rev=view['rev'],action=action['id'], **args)

        def agreement(game, code, tokens):
            states=[lookup(t,code,game) for t in tokens]
            assert states[0]['phase']==states[1]['phase']=='finished'
            left,right=[s['match'] for s in states]
            assert left['winner']==right['winner'] and left['teams']==right['teams']
            assert left['change']==-right['change']
            assert left['rating']+right['rating']==2000
            return left

        for game,other in [('duel','brawl'),('brawl','duel')]:
            def create(_):
                return call(a,'create',game,account='bravo')
            with ThreadPoolExecutor(2) as pool:
                r,dup=pool.map(create,range(2))
            assert dup==r and r['until']==now[0]+900 and r['seat']==0
            code=r['code']
            assert len(code)==6 and code.isascii() and code.isdigit()
            for bad in ('abcdef123456','121','12A001','0123456','１２３４５６',123456):
                call(b,'join',game,code=bad,rev=0,status=400)
            assert not call(c,'inbox',game)['rooms']
            assert all(v['code']!=code for v in call(b,'inbox',other)['rooms'])
            assert call(b,'inbox',game)['rooms'][0]['code']==code
            call(c,'join',game,code=code,rev=0,status=403)
            call(c,'view',game,code=code,status=403)
            call(a,'join',game,code=code,rev=0,status=403)
            call(b,'join',other,code=code,rev=0,status=409)
            call(b,'join',game,code=code,rev=1,status=409)
            call(b,'join',game,code=code,rev=True,status=409)
            call(b,'join',game,code=code,rev=0,seat=1,status=400)
            assert lookup(a,code,game)['phase']=='waiting'
            with ThreadPoolExecutor(2) as pool:
                state,again=pool.map(lambda _:call(b,'join',game,code=code,rev=0),range(2))
            assert state==again and state['seat']==1 and state['rev']==1 and state['phase']=='playing'
            host=lookup(a,code,game)
            turn=host['match']['turn']
            tokens=[a,b]
            player,rival=tokens[turn],tokens[1-turn]
            current=lookup(player,code,game)
            assert not lookup(rival,code,game)['match']['actions']
            assert call(a,'create',game,account='bravo')['code']==code
            action=current['match']['actions'][0]['id']
            call(rival,'move',game,code=code,rev=1,action=action,status=422)
            call(rival,'move',game,code=code,rev=1,action=code+'/1/'+str(1-turn)+'/0',status=409)
            call(player,'move',other,code=code,rev=1,action=action,status=409)
            call(player,'move',game,code=code,rev=1,action=action,winner=0,status=400)
            call(player,'move',game,code=code,rev=1,action=code+'/1/'+str(turn)+'/999',status=422)
            call(c,'move',game,code=code,rev=1,action=action,status=403)
            updated=call(player,'move',game,code=code,rev=1,action=action)
            call(player,'move',game,code=code,rev=1,action=action,status=409)
            assert updated['rev']==2 and updated==lookup(player,code,game)
            if game=='brawl':
                guest=lookup(b,code,game)
                assert not guest['match']['teams'] and 'picks' not in guest['match'] and 'seed' not in guest['match']
                combat=submit(b,guest,guest['match']['actions'][1])
                assert combat['phase']=='fighting' and combat['match']['winner']==-2
                assert combat['match']['picks']==[0,1] and combat['match']['starts']==now[0]+3
                assert 'rating' not in combat['match']
                now[0]=combat['due']
                done=agreement(game,code,tokens)
                assert done['winner'] in (-1,0,1) and done['frames']>0
                call(b,'move',game,code=code,rev=3,action=code+'/3/1/0',status=409)
            else:
                for _ in range(160):
                    view=lookup(a,code)
                    if view['phase']=='finished':
                        break
                    who=tokens[view['match']['turn']]
                    view=lookup(who,code)
                    m=view['match']
                    assert 'private' not in m and 'seed' not in m
                    assert len(m['self']['hand'])==m['teams'][view['seat']]['hand']
                    assert all(type(side['hand']) is int and type(side['deck']) is int for side in m['teams'])
                    acts=m['actions']
                    pick=next((x for kind in ('keep','act','end','switch') for x in acts if x['kind']==kind),None)
                    assert pick,acts
                    submit(who,view,pick)
                assert agreement(game,code,tokens)['reason']=='victory'
            before=call(a,'inbox',game)['rank']
            assert before['wins']+before['draws']+before['losses']==1
            vault.init()
            assert before==call(a,'inbox',game)['rank']
            print('PASS',game,code,'authoritative finish, opposing views and a single Elo settlement',flush=True)
            free=call(b,'create',game)
            call(a,'join',other,code=free['code'],rev=0,status=409)
            call(c,'view',game,code=free['code'],status=403)
            assert 'bravo' not in call(c,'inbox',game)['friends']
            call(c,'join',game,code=free['code'],rev=0)
            assert lookup(c,free['code'],game)['seat']==1
            assert 'bravo' not in call(c,'inbox',game)['friends']
            call(a,'join',game,code=free['code'],rev=0,status=403)
            assert call(b,'create',game)['code']==free['code']
            call(b,'leave',game,code=free['code'],rev=1)
            assert lookup(c,free['code'],game)['match']['reason']=='resign'
            call(b,'leave',game,code=free['code'],rev=1,status=409)
        call(a,'queue',team=[0,0,1,0],status=400)
        call(a,'queue',team=[0,1,2,7],status=400)
        queue=call(a,'queue',team=[1,2,3,0])
        assert call(a,'queue')['code']==queue['code']
        call(c,'join',code=queue['code'],rev=0,status=403)
        matched=call(b,'queue',team=[3,6,7,2])
        assert matched['code']==queue['code'] and matched['phase']=='playing'
        q=lookup(a,queue['code'])
        assert [u['hero'] for u in q['match']['teams'][1]['units']]==[3,6,7]
        turn=q['match']['turn']
        actor=[a,b][turn]
        view=lookup(actor,q['code'])
        roll=next(i for i in view['match']['actions'] if i['kind']=='reroll')
        for bad in (0,False,10000000):
            submit(actor,view,roll,mask=bad,status=422)
        assert submit(actor,view,roll,mask=1)['rev']==2
        now[0]+=91
        with ThreadPoolExecutor(2) as pool:
            ends=list(pool.map(lambda t:lookup(t,q['code']),[a,b]))
        assert all(e['match']['winner']==1-turn and e['match']['reason']=='timeout' for e in ends)
        assert ends[0]['match']['change']==-ends[1]['match']['change']
        cancelled=call(a,'queue')
        call(a,'leave',code=cancelled['code'],rev=0)
        assert lookup(a,cancelled['code'])['phase']=='closed'
        refused=call(a,'create',account='bravo')
        call(b,'decline',code=refused['code'],rev=0)
        assert lookup(a,refused['code'])['phase']=='declined'
        print('PASS ranked queue, lineup, dice, cancellation, refusal and timeouts')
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
