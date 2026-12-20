"""Disposable loopback integration. No input, deployment, production DB or external traffic."""
from concurrent.futures import ThreadPoolExecutor
import secrets
from threading import Barrier
import time

from account_pilot import sandbox
from archive import Problem
from pilot_client import Device
from smoke import sample


def fails(error, fn, *args, **kwargs):
    try:
        fn(*args, **kwargs)
    except Problem as exc:
        assert exc.code==error,(exc.code,error)
        return
    raise AssertionError('unexpected success: '+error)


def saves(a, second, b, passwords):
    ns='cards.v1'
    a.guest[ns]=sample()
    fails('wrong_account',a.adopt,ns,'bravo')
    a.adopt(ns,'alpha')
    assert ns not in a.guest
    second.preview(ns)
    second.resolve('cloud')
    assert second.slots['alpha', ns]==(1,sample())
    a.edit(ns,sample(6))
    second.edit(ns,sample(7))
    barrier=Barrier(2)
    def attempt(client):
        barrier.wait(timeout=4)
        try:
            client.push(ns)
            return 'saved'
        except Problem as e:
            return e.code
    with ThreadPoolExecutor(2) as pool:
        outcomes=list(pool.map(attempt,[a,second]))
    assert sorted(outcomes)==['revision_conflict','saved']
    loser, winner=(second,a) if outcomes[0]=='saved' else (a,second)
    before=loser.slots['alpha',ns]
    loser.preview(ns)
    loser.resolve('cancel')
    assert loser.slots['alpha',ns]==before
    loser.preview(ns)
    winner.push(ns)
    fails('revision_conflict',loser.resolve,'local')
    loser.preview(ns)
    loser.resolve('local')
    winner.preview(ns)
    winner.resolve('cloud')
    assert winner.slots['alpha',ns]==(4,before[1])
    a.edit('brawl.v1',{'rounds':4,'team':1})
    a.push('brawl.v1')
    second.preview('brawl.v1')
    second.resolve('cloud')
    assert second.slots['alpha','brawl.v1'][1]['rounds']==4
    assert b.call('save/get',namespace=ns)['revision']==0
    fails('wrong_account',b.http,'/pilot/save/get',dict(target='alpha',namespace=ns),b.session[1])
    fails('invalid_request',b.call,'save/get',namespace='../points')
    fails('invalid_request',b.call,'save/put',namespace='brawl.v1',expected=0,payload={'points':5})
    fails('invalid_save',a.call,'save/put',namespace=ns,expected=4,payload=dict(sample(),points=9))
    a.preview(ns)
    old=a.session
    a.connect('bravo',passwords[1])
    fails('account_changed',a.call,'save/put',_scope=old,namespace=ns,expected=0,payload=sample())
    fails('no_preview',a.resolve,'cloud')
    assert ('bravo',ns) not in a.slots
    a.connect('alpha',passwords[0])
    print('PASS guest target, concurrent CAS, explicit cancel/local/cloud, stale preview, namespaces and account isolation')


def models(v,a,second,b,c,clock):
    provider=v.access
    with v.connection() as db:
        uids=[v.owner(db,d.session[1]) for d in (a,b,c)]
    uid=uids[0]
    assert a.refresh()['models']==['fixture-fast','fixture-chat']
    assert b.refresh()['models']==['fixture-long']
    assert c.refresh()['models']==[]
    fails('unbound',provider.publish,uids[2],['fixture-long'])
    single=v.issue_for(['fixture-long'])
    c.http('/v1/session',dict(redeemInvite=single),c.session[1])
    assert c.refresh()['models']==['fixture-long']
    fails('already_bound',c.http,'/v1/session',dict(redeemInvite=single),c.session[1])
    assert a.refresh()==second.refresh()
    assert 'credential' not in a.refresh()
    a.personal={'model':'own'}
    fails('invalid_request',provider.publish,uid,['paid'])
    fails('model_denied',b.choose,'fixture-chat')
    fails('model_denied',b.call,'free/ticket',version=1,model='fixture-fast')
    fails('native_only',a.http,'/pilot/free/ticket',dict(target='alpha',model='fixture-chat',version=1),a.session[1])
    a.choose('fixture-chat')
    assert a.send_free(provider.mock_upstream)['billed']==0
    t=a.call('free/ticket',model='fixture-fast',version=1)
    fails('scope_denied',provider.mock_upstream,t['origin'],t['credential'],'fixture-chat')
    fails('untrusted_origin',provider.mock_upstream,'https://other.invalid',t['credential'],'fixture-fast')
    provider.publish(uid,['fixture-long'])
    fails('scope_denied',provider.mock_upstream,t['origin'],t['credential'],'fixture-fast')
    fails('policy_changed',a.call,'free/ticket',model='fixture-fast',version=1)
    fails('choose_again',a.send_free,provider.mock_upstream)
    assert a.personal=={'model':'own'} and second.refresh()['models']==['fixture-long']
    provider.publish(uid,rollback=1)
    assert a.refresh()['rollbackOf']==1 and a.refresh()['version']==3
    a.choose('fixture-fast')
    assert a.send_free(provider.mock_upstream)['model']=='fixture-fast'
    provider.publish(uid)
    assert a.refresh()['revoked'] and not second.refresh()['models']
    assert b.refresh()['models']==['fixture-long']
    assert a.call('free/usage')['entries'][0]['balance'] is None
    provider.record(uid,'legacy_points','points',457,43,clock[0])
    provider.record(uid,'provider','tokens',123,5,clock[0])
    assert [x['balance'] for x in second.call('free/usage')['entries']]==[457,123]
    assert b.call('free/usage')['entries'][0]['balance'] is None
    short=b.call('free/ticket',version=1,model='fixture-long')
    clock[0]+=301
    fails('scope_denied',provider.mock_upstream,short['origin'],short['credential'],short['model'])
    assert a.call('free/usage')['entries'][1]['status']=='stale'
    provider.record(uid,'provider','tokens',120,8,clock[0])
    assert a.call('free/usage')['entries'][1]['consumed']==8
    assert a.call('release/status')['revision']==1
    v.release=dict(v.release,revision=2,withdrawn=True,revokedBuilds=[10114],rollbackOf=1)
    assert a.call('release/status')['withdrawn']
    print('PASS restricted free choice, stale ticket denial, immediate revoke/rollback, independent usage and release withdrawal')


def rooms(a,b,c,second,passwords,clock):
    fails('no_peer',a.call,'social/find',account='bra')
    assert a.call('social/find',account='bravo')==dict(account='bravo')
    fails('friends_only',a.call,'social/create',account='bravo',game='duel')
    a.call('social/request',account='bravo')
    fails('already_requested',b.call,'social/request',account='alpha')
    fails('not_recipient',a.call,'social/accept',account='bravo')
    assert b.call('social/reject',account='alpha')['state']=='rejected'
    a.call('social/request',account='bravo')
    assert b.call('social/accept',account='alpha')['state']=='friends'
    fails('already_requested',a.call,'social/request',account='bravo')
    r=a.call('social/create',account='bravo',game='duel')
    assert b.call('social/inbox')['rooms'][0]['code']==r['code']
    b.call('social/decline',code=r['code'],rev=0)
    fails('not_waiting',b.call,'social/join',code=r['code'],rev=1)
    code=a.call('social/create',account='bravo',game='duel')['code']
    fails('not_member',c.call,'social/join',code=code,rev=0)
    b.call('social/join',code=code,rev=0)
    fails('revision_conflict',b.call,'social/join',code=code,rev=0)
    fails('not_member',c.call,'social/view',code=code)
    fails('not_your_turn',b.call,'social/move',code=code,rev=1,choice=0)
    fails('illegal_move',a.call,'social/move',code=code,rev=1,choice=9999)
    fails('invalid_request',a.call,'social/move',code=code,rev=1,choice=0,winner=0)
    state=a.call('social/move',code=code,rev=1,choice=0)
    fails('revision_conflict',a.call,'social/move',code=code,rev=1,choice=0)
    second.connect('alpha',passwords[0])
    assert second.call('social/view',code=code)==state
    assert b.call('social/leave',code=code,rev=2)['state']['winner']==0
    # Play out live server-selected legal actions until the rules engine ends the duel.
    code=a.call('social/create',game='duel')['code']
    b.call('social/join',code=code,rev=0)
    for _ in range(150):
        current=a.call('social/view',code=code)
        if current['phase']=='finished':
            break
        actor=(a,b)[current['state']['turn']]
        view=actor.call('social/view',code=code)
        choices=view['state']['choices']
        index=next((i for i,c in enumerate(choices) if c['type']=='act'),
                   next(i for i,c in enumerate(choices) if c['type']=='end'))
        actor.call('social/move',code=code,rev=view['rev'],choice=index)
    assert current['phase']=='finished' and current['state']['winner'] in (-1,0,1)
    assert b.call('social/view',code=code)['state']==current['state']
    code=a.call('social/create',game='brawl')['code']
    b.call('social/join',code=code,rev=0)
    fails('not_member',c.call,'social/move',code=code,rev=1,choice=1)
    a.call('social/move',code=code,rev=1,choice=2)
    result=b.call('social/move',code=code,rev=2,choice=3)
    assert result['phase']=='finished' and result['state']['winner'] in (-1,0,1)
    assert second.call('social/view',code=code)['state']==result['state']
    clock[0]+=901
    fails('room_unavailable',a.call,'social/view',code=code)
    print('PASS exact peers, rejection, duplicate requests, directed invite and code, re-login, illegal input/seat, duel and brawl, TTL')


if __name__=='__main__':
    now=[int(time.time())]
    with sandbox(lambda:now[0]) as (vault,port,cert):
        a,second,b,c=[Device(port,cert) for _ in range(4)]
        pw=[secrets.token_hex(12) for _ in range(3)]
        a.connect('alpha',pw[0],vault.issue_for(['fixture-fast','fixture-chat']))
        second.connect('alpha',pw[0])
        b.connect('bravo',pw[1],vault.issue_for(['fixture-long']))
        c.connect('charlie',pw[2],'')
        saves(a,second,b,pw)
        models(vault,a,second,b,c,now)
        rooms(a,b,c,second,pw,now)
        vault.revoke('alpha')
        fails('session_expired',a.call,'save/get',namespace='cards.v1')
        print('PASS revoked login rejected')
