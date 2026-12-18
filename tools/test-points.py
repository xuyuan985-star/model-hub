"""Disposable authenticated wallet tests. All requests terminate on 127.0.0.1 or MockTransport."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from dataclasses import replace
from itertools import combinations
import json
from pathlib import Path
import secrets
import sqlite3
import sys
import tempfile

if not Path(__file__).with_name('points_lab.py').is_file():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'card_service'))
from archive import Problem
from points_lab import Points, Rules, initialize, load, CST, RESERVE
from points_lab import display, MODEL
from meter import LEASE
from lab_tls import issue_local_cert
from server import running, tls_context
from smoke import request
from storage import Vault


def answer(s, correct=True):
    game = s['puzzle']
    pair = next([i,j] for i,j in combinations(range(6),2)
                if (game['numbers'][i]+game['numbers'][j]==game['target'])==correct)
    return dict(requestId=s['requests']['answer'],round=game['round'],choice=pair)


def parallel(n, call):
    with ThreadPoolExecutor(max_workers=n) as pool:
        return list(pool.map(lambda _:call(),range(n)))


def fail(op, code):
    try:
        op()
    except Problem as e:
        assert e.code==code,(e.code,code)
        return
    raise AssertionError('Expected '+code)


def account(v, name='test-player'):
    pw = secrets.token_urlsafe(18)
    v.add(name, pw)
    return lambda:v.login(name,pw)['token']


def send(lab, token, op, state=None):
    s=lab.snapshot(token) if state is None else state
    return lab.action(token,op,answer(s) if op=='answer' else dict(requestId=s['requests'][op]))


def harness(root):
    now=[datetime(2026,12,16,23,58,0,tzinfo=CST).timestamp()]
    rules=Rules(sign=16, starts=4, wins=2)
    v=initialize(root/'qa',rules,clock=lambda:now[0])
    lab=Points(v,rules)
    login=account(v)
    token=login()
    second=account(v,'test-other')()
    fresh=lab.snapshot(token)
    assert fresh['balance']=='0' and fresh['callsTotal']==0
    fail(lambda:send(lab,token,'use'),'not_enough_points')
    fail(lambda:lab.action(second,'sign',dict(requestId=fresh['requests']['sign'])),'stale_wallet')
    s=parallel(12,lambda:send(lab,token,'sign',fresh))
    assert {x['balance'] for x in s}=={'16'} and sum(not x['result']['replay'] for x in s)==1
    fail(lambda:send(lab,token,'sign'),'already_signed')
    fail(lambda:lab.action(token,'start',dict(requestId=fresh['requests']['sign'])),'request_conflict')
    stale=s[-1]
    rounds=parallel(8,lambda:send(lab,token,'start',stale))
    assert len({row['puzzle']['round'] for row in rounds})==1
    old=rounds[0]
    choice=answer(old)
    for invalid in [dict(choice,score=10000),dict(choice,day='2035-06-08'),dict(choice,choice=[1,1]),
                    dict(choice,choice=[True,1]),dict(choice,choice=[-1,2]),dict(choice,choice=[0,6]),
                    dict(choice,save='test'),dict(choice,model='other'),dict(choice,key='no-key')]:
        fail(lambda:lab.action(token,'answer',invalid),'invalid_action')
    fail(lambda:lab.action(second,'answer',choice),'stale_wallet')
    fail(lambda:lab.action(token,'answer',dict(choice,round='a'*32)),'round_closed')
    awarded=parallel(12,lambda:lab.action(token,'answer',choice))
    assert {x['balance'] for x in awarded}=={'20'} and sum(not x['result']['replay'] for x in awarded)==1
    fail(lambda:lab.action(token,'answer',answer(old,False)),'request_conflict')
    assert lab.snapshot(second)['balance']=='0'
    print('PASS 12 duplicate sign-ins, 8 starts, 12 claims, one credit; rejects score/save/time spoof and foreign round')

    earned=awarded[0]
    upper=lab.quote.upper
    assert earned['estimate']==display(upper) and earned['affordable']
    assert not any(key in earned for key in ('quota','pool','price','cost','turns','exchanged'))
    fail(lambda:lab.action(token,'redeem',dict(requestId='f'*32)),'not_found')
    with v.connection(write=True) as db:
        db.execute("""CREATE TRIGGER failed BEFORE INSERT ON point_entries
                      WHEN NEW.action='use' BEGIN SELECT RAISE(ABORT,'fixture'); END""")
    try:
        send(lab,token,'use',earned)
        raise AssertionError()
    except sqlite3.IntegrityError:
        pass
    with v.connection(write=True) as db:
        db.execute('DROP TRIGGER failed')
    assert lab.meter.summary()['attempts']==lab.source.calls==0 and lab.snapshot(token)=={k:v for k,v in earned.items() if k!='result'}
    usage=parallel(12,lambda:send(lab,token,'use',earned))
    assert lab.source.calls==1 and sum(not u['result']['replay'] for u in usage)==1
    confirmed=lab.meter.summary()
    assert confirmed['confirmed']==1 and confirmed['reservedAndSpent']==120
    actual=lab.snapshot(token)
    assert actual['balance']=='19.9988' and actual['callsToday']==actual['callsTotal']==1
    assert actual['held']=='0' and actual['entries'][0]['tokens']==30
    changed=Points(v,replace(rules,sign=11))
    old=send(changed,token,'use',earned)
    assert old['result']['points']=='-0.0012' and old['result']['replay']
    assert old['balance']=='19.9988' and old['rules']['sign']==11 and changed.source.calls==0
    fail(lambda:send(changed,token,'start',actual),'stale_wallet')
    print('PASS SQLite abort rolls back balances and meter, 12 simultaneous uses cause one invocation, restart replays receipt')

    prev=send(lab,token,'start')
    wrong=lab.action(token,'answer',answer(prev,False))
    assert wrong['balance']=='19.9988' and wrong['puzzle'] is None
    fail(lambda:lab.action(token,'answer',answer(prev)),'request_conflict')
    stale=send(lab,token,'start')
    now[0]+=120
    after=lab.snapshot(token)
    assert after['callsTotal']==1 and after['callsToday']==0
    assert not after['signed'] and after['day']=='2026-12-17' and not after['puzzle']
    fail(lambda:send(lab,token,'answer',stale),'stale_wallet')
    assert send(lab,token,'sign',fresh)['balance']=='19.9988'  # old retry over midnight
    assert not lab.snapshot(token)['signed']
    assert send(lab,token,'sign')['balance']=='35.9988'
    expired=send(lab,token,'start')
    now[0]+=rules.seconds
    fail(lambda:send(lab,token,'answer',expired),'round_closed')
    for _ in range(2):
        send(lab,token,'start')
        send(lab,token,'answer')
    fail(lambda:send(lab,token,'start'),'daily_game_limit')
    send(lab,second,'sign')
    book=lab.snapshot(token)
    assert book['more'] and len(book['entries'])==12
    page=lab.action(token,'history',{'before':book['entries'][-1]['seq']})
    assert page['entries'][-1]['seq']==1 and not page['more']
    assert all(x['action'] in {'sign'} for x in lab.snapshot(second)['entries'])
    print('PASS Shanghai midnight including delayed replay, wrong answer, exact expiry, wins and daily limits, scoped history, account-scoped history')

    # Incomplete evidence retains the entire hold. No retry.
    original=lab.source.complete
    async def damaged(data):
        reply=await original(data)
        del reply['usage']
        return reply
    lab.source.complete=damaged
    before=lab.snapshot(token)
    unknown=send(lab,token,'use',before)
    assert unknown['result']['status']=='unconfirmed' and 'response' not in unknown['result']
    assert send(lab,token,'use',before)['held']==before['estimate']
    assert lab.source.calls==2 and lab.meter.summary()['reservedAndSpent']==120+upper
    lab.meter.stop()
    fail(lambda:send(lab,token,'use'),'paused')
    assert lab.snapshot(token)['held']==before['estimate']
    (root/'qa'/'STOP').unlink()
    v.revoke('test-player')
    fail(lambda:lab.snapshot(token),'session_expired')
    t2=login()
    assert lab.snapshot(t2)['held']==before['estimate']
    v.logout(t2)
    fail(lambda:send(lab,t2,'sign',before),'session_expired')
    now[0]+=1800
    fail(lambda:lab.snapshot(second),'session_expired')
    clean=load(root/'qa')
    assert clean.meter.summary()['attempts']==2
    assert not any(b in Path(v.path).read_bytes() for b in (token.encode(),b'fixture.invalid','请回复一条固定'.encode()))
    print('PASS unknown usage stays reserved, stop switch, revoke, logout, session expiry, no message or token saved')


def limits(root):
    r=Rules(sign=10)
    store=initialize(root/'limits',r)
    lab=Points(store,r)
    token=account(store)()
    signed=send(lab,token,'sign')
    for key in ('account_budget','daily_budget','total_budget'):
        limited=Points(store,replace(r,**{key:lab.quote.upper-1}))
        fail(lambda:send(limited,token,'use'),'budget_reserved_or_spent')
        assert limited.source.calls==0 and lab.snapshot(token)['balance']=='10'
    with running(store) as port:
        for ver in ('v1','v2'):
            assert request(port,'GET','/'+ver+'/points',token)[0]==404
            assert request(port,'POST','/'+ver+'/points/sign',token,{})[0]==404
    for bad, error in [(lambda:initialize(root/'limits'),FileExistsError),
                       (lambda:Points(Vault(root/'ordinary.sqlite')),ValueError),
                       (lambda:Points(Vault(root/'points-test.sqlite')),ValueError)]:
        try:
            bad()
            raise AssertionError()
        except error:
            pass
    for kwargs in [dict(wins=True),dict(seconds=1),dict(total_budget=-1),dict(rpm=0),dict(win=1.2)]:
        try:
            Rules(**kwargs)
            raise AssertionError()
        except ValueError:
            pass
    file=root/'limits'/'model-rates.json'
    file.unlink()
    for value in [None,'{}','{"other":{"input":2,"output":8}}','{',
                  '{"deepseek-flash":{"input":true,"output":8}}',
                  '{"deepseek-flash":{"input":2,"input":7,"output":8}}',
                  '{"deepseek-flash":{"input":0,"output":8}}',
                  '{"deepseek-flash":{"input":1.1,"output":8}}',
                  '{"deepseek-flash":{"input":9,"output":2000000}}']:
        if value is not None:
            file.write_text(value,encoding='utf-8')
        for no_price in (lab,Points(store,r)):
            s=no_price.snapshot(token)
            assert s['estimate'] is None and 'use' not in s['requests'] and not s['affordable']
            fail(lambda:send(no_price,token,'use',signed),'price_unavailable')
            assert no_price.source.calls==0 and s['balance']=='10'
    file.write_text('{"deepseek-flash":{"input":1,"output":3}}',encoding='utf-8')
    priced=Points(store,r)
    fail(lambda:send(priced,token,'use',signed),'stale_wallet')
    charged=send(priced,token,'use')
    assert charged['balance']=='9.9995' and charged['result']['points']=='-0.0005'
    print('PASS 3 spending ceilings, fail-closed unknown or changed rates, fresh quote, isolated store and routes')


def interrupted(root):
    now=[1700000000]
    rules=Rules(rpm=60)
    v=initialize(root/'crash',rules,clock=lambda:now[0])
    lab=Points(v,rules)
    auth=account(v)()
    signed=send(lab,auth,'sign')
    original=lab._invoke
    lab._invoke=lambda ticket:None
    pending=send(lab,auth,'use',signed)
    assert pending['pending'] and pending['held']==pending['estimate'] and pending['callsTotal']==0
    assert pending['balance']=='5.9968'
    fail(lambda:send(lab,auth,'start',pending),'in_flight_limit')
    fail(lambda:send(lab,auth,'use',pending),'in_flight_limit')
    with v.connection() as db:
        ticket=db.execute('SELECT ticket FROM pending').fetchone()[0]
    lab._invoke=original
    now[0]+=LEASE+1
    recovered=Points(v,rules)
    event=recovered.action(auth,'history',dict(before=10))['entries'][0]
    assert event['status']=='released' and event['held']=='0' and event['balance']=='6'
    old=send(recovered,auth,'use',signed)
    assert old['result']['replay'] and old['balance']=='6'
    original(ticket)
    assert not lab.source.calls and not recovered.source.calls and not recovered.meter.summary()['reservedAndSpent']
    blocked=recovered.snapshot(auth)
    async def rejected(data):
        return {'model':MODEL,'executed':False,'error':{'code':'rejected_before_execution'}}
    recovered.source.complete=rejected
    released=send(recovered,auth,'use',blocked)
    assert released['result']['status']=='released' and released['callsTotal']==0 and released['balance']=='6'
    assert send(recovered,auth,'use',blocked)['result']['replay']
    assert recovered.meter.summary()['attempts']==0

    # Force the last SQLite operation to abort AFTER a verified response. Neither side
    # can commit alone. Expiration cannot release a request that was dispatched.
    with v.connection(write=True) as db:
        db.execute("""CREATE TRIGGER fail_post BEFORE UPDATE ON point_entries
                      WHEN NEW.status='ok' BEGIN SELECT RAISE(ABORT,'fixture'); END""")
    try:
        send(lab,auth,'use',released)
        raise AssertionError()
    except sqlite3.IntegrityError:
        pass
    with v.connection(write=True) as db:
        db.execute('DROP TRIGGER fail_post')
    assert lab.source.calls==1 and lab.meter.summary()['confirmed']==0
    now[0]+=LEASE+1
    old=send(recovered,auth,'use',released)
    assert old['result']['replay'] and old['result']['status']=='unconfirmed'
    assert old['balance']=='5.9968' and old['held']=='0.0032' and old['callsTotal']==0
    assert recovered.source.calls==0 and recovered.meter.summary()['reservedAndSpent']==lab.quote.upper
    new=send(lab,auth,'use')
    assert new['balance']=='5.9956' and new['held']=='0.0032' and new['callsTotal']==1
    assert lab.meter.summary()['reservedAndSpent']==lab.quote.upper+120
    print('PASS definite non-execution releases once, restart before vs after dispatch, atomic receipt failure holds without retry')


def settlement(root):
    now=[1700000000]
    rules=Rules(rpm=8)
    store=initialize(root/'settlement',rules,clock=lambda:now[0])
    lab=Points(store,rules)
    token=account(store)()
    send(lab,token,'sign')
    original=lab.source.complete
    for mode in ['small','large','mismatch','missing','timeout','bounds','wrong_model','bad_type']:
        async def varied(data):
            raw=await original(data)
            if mode in ('small','large','bounds','bad_type'):
                prompt,completion={'small':(1,1),'large':(64,24),'bounds':(65,1),'bad_type':(True,1)}[mode]
                raw['usage']=dict(prompt_tokens=prompt,completion_tokens=completion,total_tokens=prompt+completion)
            if mode=='mismatch':
                raw['usage']['total_tokens']=100
            if mode=='missing':
                del raw['usage']
            if mode=='timeout':
                raise TimeoutError()
            if mode=='wrong_model':
                raw['model']='unexpected'
            return raw
        lab.source.complete=varied
        before=lab.snapshot(token)
        state=send(lab,token,'use',before)
        if mode=='small':
            assert state['balance']=='5.9999' and state['callsTotal']==1 and state['result']['points']=='-0.0001'
        elif mode=='large':
            assert state['balance']=='5.9967' and state['callsTotal']==2 and state['result']['points']=='-0.0032'
        else:
            assert state['result']['status']=='unconfirmed' and state['result']['held']==state['estimate']
            assert state['callsTotal']==2 and state['result']['points']=='0'
        assert send(lab,token,'use',before)['result']['replay']
    assert lab.source.calls==8
    fail(lambda:send(lab,token,'use'),'per_minute_limit')
    now[0]+=61
    lab.source.complete=original
    for _ in range(7):
        s=send(lab,token,'use')
    assert s['callsTotal']==s['callsToday']==9 and s['held']=='0.0192' and s['balance']=='5.9691'
    print('PASS usage-dependent fractions, invalid usage or timeout retains maximum, burst limiter only, counters do not cap balance')


def compete(root):
    rules=Rules(total_budget=320)
    store=initialize(root/'compete',rules)
    lab=Points(store,rules)
    tokens=[account(store,'test-race-'+str(i))() for i in range(2)]
    for token in tokens:
        send(lab,token,'sign')
    def spend(t):
        try:
            return send(lab,t,'use')['result']['status']
        except Problem as e:
            return e.code
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(spend,tokens))==['budget_reserved_or_spent','ok']
    assert lab.source.calls==1 and sorted(lab.snapshot(t)['balance'] for t in tokens)==['5.9988','6']
    print('PASS concurrent accounts competing for final budget cannot overspend')


def transport(root):
    directory=root/'tls'
    directory.mkdir()
    cert=issue_local_cert(directory)
    vault=initialize(root/'http')
    points=Points(vault)
    login=account(vault)
    t=login()
    with running(vault,tls=tls_context(cert,directory/'local-server.key'),points=points) as port:
        def fetch(path='',data=None,token=t):
            return request(port,'POST' if data is not None else 'GET','/v2/points'+path,token,data,cert=cert)
        assert fetch(token=None)[0]==401 and fetch(token='bad')[0]==401
        status,current=fetch()
        assert status==200 and not current['signed']
        assert fetch('/sign',dict(requestId=current['requests']['sign'],day='x'))[0]==400
        results=parallel(4,lambda:fetch('/sign',dict(requestId=current['requests']['sign'])))
        assert all(code==200 and obj['balance']=='6' for code,obj in results)
        assert fetch('/redeem',dict(requestId='c'*32))[0]==404
        assert request(port,'GET','/v1/points',t,cert=cert)[0]==404
        for op in ['start','answer','use','use','use','use']:
            current=fetch()[1]
            data=answer(current) if op=='answer' else {'requestId':current['requests'][op]}
            status,res=fetch('/'+op,data)
            assert status==200 and res['result']['status']=='ok',(status,res.get('error'))
            assert fetch('/'+op,data)[1]['result']['replay']
        current=fetch()[1]
        for extras in [dict(url='https://example.invalid'),dict(prompt='synthetic'),dict(key='x'),dict(model='other'),dict(usage={}),dict(price=0),dict(turns=2),dict(points=50)]:
            assert fetch('/use',dict(requestId=current['requests']['use'],**extras))[0]==400
        assert current['callsTotal']==4 and current['balance']=='9.9952'
        assert fetch('/use',dict(requestId=current['requests']['use']))[1]['error']=='per_minute_limit'
        assert points.source.calls==4 and points.meter.summary()['reservedAndSpent']==480
        assert request(port,'DELETE','/v1/session',t,cert=cert)[0]==200
        assert fetch()[0]==401
    print('PASS real loopback HTTPS, session auth, concurrent login-account claims, direct spending, per-minute limit, no arbitrary destination, prompt, key or model')


def plans(root):
    now=[1800000000]
    private=root/'plans'
    rules=Rules(rpm=60)
    v=initialize(private,rules,clock=lambda:now[0])
    v.ttl=90000
    prices=private/'tier-limits.json'
    sample={'Free':'0.0032','Go':'0.0044','Plus':'0.006','Pro':'0.012'}
    prices.write_text(json.dumps(sample),'utf-8')
    lab=Points(v,rules)
    passwd=secrets.token_urlsafe(24)
    a=v.register(dict(account='test-rolling',nickname='云',password=passwd,termsVersion='test-terms-v1',invite=v.issue()))
    t1=a['token']
    login=lambda:v.login('test-rolling',passwd)['token']
    t2=login()
    s=lab.snapshot(t1)
    assert not a['stats']['granted'] and s['tier']=='Free' and s['balance']=='0' and s['claimable']
    assert s['window']['used']=='0' and s['window']['limit']=='0.0032' and s['window']['nextAt'] is None
    fail(lambda:lab.action(t1,'go',dict(requestId=s['requests']['go'],tier='Pro')),'invalid_action')
    s=send(lab,t1,'sign')
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(lambda t:send(lab,t,'use',s),[t1,t2]*4))
    first=lab.snapshot(t1)
    start=now[0]
    assert lab.source.calls==1 and first['callsTotal']==1 and first['window']['used']=='0.0012'
    assert not first['window']['fits'] and first['window']['availableAt']==start+18000
    fail(lambda:send(lab,login(),'use'),'window_full')
    assert lab.source.calls==1
    with ThreadPoolExecutor(max_workers=8) as pool:
        res=list(pool.map(lambda t:send(lab,t,'go',first),[t2,t1]*4))
    assert sum(not r['result']['replay'] for r in res)==1
    assert all(r['tier']=='Go' and not r['claimable'] and r['balance']==first['balance'] and
               r['window']['used']==first['window']['used'] and r['window']['limit']=='0.0044' for r in res)
    assert send(lab,t2,'go')['result']['replay']
    v.logout(t2)
    t2=login()
    now[0]+=40
    s=send(lab,t2,'use')
    assert s['window']['used']=='0.0024' and not s['window']['fits'] and s['window']['nextAt']==start+18000
    assert v.users(dashboard=True)['users'][0]['tier']=='Go'
    fail(lambda:send(lab,t1,'use'),'window_full')
    for value,expected in [('Plus','Plus'),('Pro','Pro'),('base','Go')]:
        user=v.users(dashboard=True)['users'][0]
        v.operator_change(user['id'],user['revision'],'tier',value)
        s=lab.snapshot(t1)
        assert s['tier']==expected and s['window']['limit']==sample[expected]
        assert s['window']['used']=='0.0024' and s['balance']=='5.9976' and not s['claimable']
    now[0]=start+17999
    fail(lambda:send(lab,t1,'use'),'window_full')
    now[0]+=1
    s=lab.snapshot(t1)
    assert s['window']['used']=='0.0012' and s['window']['fits'] and s['window']['nextAt']==start+18040
    now[0]+=40
    clean=Points(v,rules).snapshot(login())
    assert clean['window']['used']=='0' and clean['balance']=='5.9976' and clean['callsTotal']==2
    assert clean['window']['nextAt'] is None and clean['tier']=='Go'
    # Replaying an already paid request after expiry never sends again.
    assert send(lab,t1,'use',res[0])['result']['replay'] and lab.source.calls==2
    for bad in ['{}','false','{"Free":4}',json.dumps(dict(sample,Go='1e4')),json.dumps(dict(sample,Plus='-3'))]:
        prices.write_text(bad,'utf-8')
        closed=Points(v,rules)
        assert closed.snapshot(t1)['window']['limit'] is None
        fail(lambda:send(closed,t1,'use'),'tier_unavailable')
        assert closed.source.calls==0
    prices.unlink()
    fail(lambda:send(lab,t1,'use'),'tier_unavailable')
    prices.write_text(json.dumps(sample),'utf-8')
    async def lost(_):
        raise TimeoutError()
    lab.source.complete=lost
    state=send(lab,t1,'use')
    assert state['held']=='0.0032' and not state['window']['fits'] and state['window']['availableAt'] is None
    now[0]+=18001
    preserved=Points(v,rules).snapshot(login())
    assert preserved['held']==preserved['window']['used']=='0.0032'
    assert preserved['window']['nextAt'] is None and preserved['window']['spent']=='0'
    fail(lambda:send(lab,t1,'use'),'window_full')
    assert lab.meter.summary()['reservedAndSpent']==560
    print('PASS Free -> manual Go once across devices, Plus / Pro / base overrides, no gifts or resets, 17999/18000 s, no price fallback, unconfirmed holds cross windows')


def awards(root):
    now=[1800000000]
    private=root/'awards'
    v=initialize(private,clock=lambda:now[0])
    v.ttl=180000
    login=account(v)
    token=login()
    second=account(v,'test-other')()
    (private/'grant-policy.json').write_text(json.dumps(dict(maxEach=9,maxPerAccountDay=12,maxPerDay=16)),'utf8')
    lab=Points(v)
    signed=send(lab,token,'sign')
    wrong=send(lab,token,'start')
    fail(lambda:lab.action(token,'answer',{**answer(wrong),'xp':100000}),'invalid_action')
    fail(lambda:lab.action(token,'answer',{**answer(wrong),'achievement':'pair.first'}),'invalid_action')
    for op in ('award','grant','achievement','xp'):
        fail(lambda:lab.action(token,op,dict(amount=999)),'not_found')
    assert lab.action(token,'answer',answer(wrong,False))['achievementXp']==0
    for num in range(2):
        game=send(lab,token,'start')
        data=answer(game)
        receipts=parallel(5,lambda:lab.action(token,'answer',data))
        assert sum(not r['result']['replay'] for r in receipts)==1
        assert all(r['achievementXp']==4*(num+1) and len(r['achievements'])==num+1 and
                   r['balance']==str(6+4*(num+1)) for r in receipts)
        stale=lab.snapshot(token)
        fail(lambda:lab.action(token,'answer',dict(data,requestId=stale['requests']['answer'])),'round_closed')
    fail(lambda:send(lab,token,'start'),'daily_game_limit')
    assert lab.snapshot(second)['achievementXp']==0
    with v.connection() as db:
        sums=db.execute("""SELECT b.xp,p.change,p.event FROM earned_badges b
                           JOIN point_entries p ON p.owner=b.owner AND p.seq=b.seq""").fetchall()
        assert len(sums)==2 and all(str(r[0])==display(r[1]) and r[2].startswith('achievement:') for r in sums)
    req=secrets.token_hex(16)
    issue=lambda:lab.grant(1,req,9,'trial')
    attempts=parallel(9,issue)
    assert sum(not result['replay'] for result in attempts)==1
    assert lab.snapshot(token)['balance']=='23'
    fail(lambda:lab.grant(2,req,9,'trial'),'request_conflict')
    fail(lambda:lab.grant(1,req,8,'trial'),'request_conflict')
    for n,reason in [(True,'event'),(0,'trial'),(-1,'trial'),(1,''),(2,'arbitrary notes')]:
        fail(lambda:lab.grant(1,secrets.token_hex(16),n,reason),'invalid_action')
    fail(lambda:lab.grant(1,secrets.token_hex(16),4,'event'),'grant_limit')
    fail(lambda:lab.grant(2,secrets.token_hex(16),10,'event'),'grant_limit')
    def competing():
        try:lab.grant(1,secrets.token_hex(16),3,'event');return 'credited'
        except Problem as e:return e.code
    assert sorted(parallel(4,competing))==['credited','grant_limit','grant_limit','grant_limit']
    fail(lambda:lab.grant(2,secrets.token_hex(16),5,'trial'),'grant_limit')
    lab.grant(2,secrets.token_hex(16),4,'correction')
    assert lab.operator_ledger(2)['entries'][0]['reason']=='correction'
    assert lab.snapshot(second)['balance']=='4'
    now[0]+=86400
    assert issue()['replay'] and lab.snapshot(token)['achievements']==[] and lab.snapshot(token)['achievementXp']==8
    with v.connection(write=True) as db:
        db.execute("""CREATE TRIGGER fail_grant BEFORE INSERT ON operator_grants
                   BEGIN SELECT RAISE(ABORT,'fixture'); END""")
    try:
        lab.grant(1,secrets.token_hex(16),2,'trial')
        raise AssertionError('failed grant committed')
    except sqlite3.IntegrityError:
        pass
    with v.connection(write=True) as db:
        db.execute('DROP TRIGGER fail_grant')
        assert db.execute('SELECT count(*) FROM operator_grants').fetchone()[0]==3
        for owner,balance in [(1,'26'),(2,'4')]:
            row=db.execute('SELECT SUM(change)-SUM(held) FROM point_entries WHERE owner=?',(owner,)).fetchone()
            assert display(row[0])==balance
            assert not db.execute('PRAGMA foreign_key_check').fetchone()
    assert send(lab,token,'use')['balance']=='25.9988'
    print('PASS XP-backed daily badges, no user-reported XP, server grants, replay and race caps, atomic rollback and ledger equality')


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as temp:
        for test in (harness,limits,interrupted,settlement,compete,transport,plans,awards):
            test(Path(temp))
