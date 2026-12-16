"""Isolated TLS integration with generated credentials, disposable state and no paid route."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime
import json
from pathlib import Path
import socket
import sqlite3
import ssl
import tempfile
import threading
import time

from fastapi import HTTPException
import httpx
import uvicorn

from gateway import application, OUTPUT_LIMIT, MAX_OUTPUT, MAX_FRAMES
from meter import Ledger, RESERVE, LEASE, CST
from mock_source import MockSource, MODEL, RESPONSE
from test_gateway import certificates


def until(assertion,sec=3):
    deadline=time.monotonic()+sec
    while time.monotonic()<deadline:
        if assertion():
            return
        time.sleep(.025)
    raise AssertionError('Timed out waiting for local fixture')


@contextmanager
def serve_local(root,ledger,source):
    certificates(root)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        base='https://127.0.0.1:'+str(sock.getsockname()[1])
        cfg=uvicorn.Config(application(ledger,source.complete,source.stream),ssl_certfile=str(root/'cert.pem'),
                           ssl_keyfile=str(root/'key.pem'),access_log=False,log_level='error',ws='none',proxy_headers=False)
        svc=uvicorn.Server(cfg)
        worker=threading.Thread(target=svc.run,kwargs={'sockets':[sock]},daemon=True)
        worker.start()
        try:
            until(lambda:svc.started)
            with httpx.Client(base_url=base,trust_env=False,verify=ssl.create_default_context(
                    cafile=str(root/'cert.pem')),timeout=8) as client:
                yield client
        finally:
            svc.should_exit=True
            worker.join(6)
            assert not worker.is_alive()


def auth(token):
    return {'Authorization':'Bearer '+token}


def payload(**changes):
    return dict({'model':MODEL,'messages':[{'role':'user','content':'synthetic-private-message'}],
                 'stream':True,'max_tokens':32},**changes)


URL='/v1/chat/completions'


def request(client,token,**changes):
    return client.post(URL,json=payload(**changes),headers=auth(token))


def parse(line):
    assert line.startswith('data: ')
    return json.loads(line[6:]) if line!='data: [DONE]' else 'done'


def read_lines(response):
    assert response.status_code==200 and response.headers['content-type'].startswith('text/event-stream')
    assert response.headers['cache-control']=='no-store'
    for line in response.iter_lines():
        if line:
            yield parse(line)


def normal(root):
    source=MockSource()
    ledger=Ledger(root,limit=6*RESERVE,total=6*RESERVE)
    key=ledger.invite('single',daily=6*RESERVE,rpm=12)
    extra=ledger.invite('low',daily=RESERVE)
    with serve_local(root,ledger,source) as c:
        assert c.get('/v1/models').status_code==401
        assert c.get('/v1/models',headers=auth(key)).json()['data'][0]['id']==MODEL
        for change in (dict(model='other'),dict(url='https://example.invalid/'),dict(base_url='private'),
                       dict(tools=[]),dict(user='external'),dict(stream=1),dict(max_tokens=MAX_OUTPUT+1),
                       dict(stream_options={'include_usage':False}),dict(messages=[{'role':'user','content':[]}])):
            assert request(c,key,**change).status_code==400
        headers={**auth(key),'content-type':'application/json'}
        assert c.post(URL,headers=headers,content='{"model":"m","model":"m"}').status_code==400
        assert c.post(URL+'?source=other',headers=headers,json=payload()).status_code==400
        assert c.post(URL,headers=dict(headers,Origin='https://fixture.invalid'),json=payload()).status_code==400
        assert not source.calls and not ledger.summary()['attempts']
        with c.stream('POST',URL,json=payload(stream_options={'include_usage':True}),headers=auth(key)) as resp:
            frames=[]
            times=[]
            for frame in read_lines(resp):
                if not frames:
                    assert ledger.summary()['inFlight']==1
                    assert ledger.summary()['reservedAndSpent']==RESERVE
                times.append(time.monotonic())
                frames.append(frame)
        assert frames[-1]=='done' and frames[-2]['usage']['total_tokens']==30
        assert frames[-3]['choices'][0]['finish_reason']=='stop'
        assert all(f['model']==MODEL for f in frames[:-1])
        assert len(set(f['id'] for f in frames[:-1]))==1
        assert ''.join(f['choices'][0]['delta']['content'] for f in frames[:-3])==RESPONSE
        assert len(frames)>5 and times[-1]-times[0]>.04
        assert ledger.summary()['reservedAndSpent']==120
        print('PASS pinned TLS, requested SSE,',len(frames)-3,'content frames, first to last',
              round(1000*(times[-1]-times[0])),'ms, complete usage, one reservation -> 120 test micro-units')
        res=request(c,key,max_tokens=1)
        assert res.status_code==200 and '"finish_reason":"length"' in res.text
        assert 'data: [DONE]' in res.text and '"completion_tokens":1' in res.text
        res=request(c,extra,stream=False)
        assert res.json()['choices'][0]['message']['content']==RESPONSE
        assert request(c,extra).status_code==429
        assert source.calls==3 and ledger.summary()['confirmed']==3
        ledger.revoke('single')
        assert request(c,key).status_code==401
        assert c.get('/v1/models',headers=auth(key)).status_code==401
        assert source.calls==3
        print('PASS fixed model and transport; text and stream request limits; no dispatch on invalid, exhausted or revoked')
    blob=(root/'meter.sqlite').read_bytes()
    for value in (key,extra,source._secret,'synthetic-private-message',RESPONSE,'127.0.0.1'):
        assert value.encode() not in blob
    print('PASS no test key, prompt, answer or network address persisted in SQLite')


class Controlled(MockSource):
    """Actor barriers make cancellation, revocation and concurrency tests deterministic."""
    def __init__(self):
        super().__init__()
        self.barrier=threading.Event()
        self.mode='barrier'
        self.started=0

    async def stream(self,data):
        self.started+=1
        chunk=dict(model=MODEL,choices=[dict(index=0,delta=dict(content='字'),finish_reason=None)])
        if self.mode=='oversize':
            yield dict(model=MODEL,choices=[dict(index=0,delta=dict(content='x'*(OUTPUT_LIMIT+1)))])
        if self.mode=='long':
            for _ in range(MAX_FRAMES+1):
                yield chunk
        if self.mode=='barrier':
            yield chunk
            # 10 ms polling can run early on a coarser event-loop clock.
            # Hold the fixture until the controlling thread explicitly releases it.
            if not await asyncio.to_thread(self.barrier.wait,5):
                raise ValueError('barrier')
        async for frame in super().stream(data):
            if 'usage' in frame:
                if self.mode=='missing':
                    return
                if self.mode=='bad':
                    frame['usage']['completion_tokens']=100000
                if self.mode=='partial':
                    raise ValueError('synthetic-private-failure')
                if self.mode=='duplicate':
                    yield frame
            yield frame

    async def complete(self,data):
        if self.mode=='missing':
            return {'choices':[{'message':{'content':'**'}}]}
        return await super().complete(data)


def controls(root):
    source=Controlled()
    ledger=Ledger(root,limit=12*RESERVE,total=12*RESERVE,concurrent=2)
    a,b,c=(ledger.invite(uid,daily=5*RESERVE,rpm=20) for uid in ('a','b','c'))
    with serve_local(root,ledger,source) as client:
        with client.stream('POST',URL,json=payload(),headers=auth(a)) as one:
            first=read_lines(one)
            assert next(first)['choices'][0]['delta']['content']=='字'
            assert request(client,a).status_code==429
            with client.stream('POST',URL,json=payload(),headers=auth(b)) as two:
                second=read_lines(two)
                assert next(second)['choices'][0]['delta']['content']=='字'
                assert request(client,c).status_code==429
                assert ledger.summary()['inFlight']==source.started==2
                ledger.revoke('a')
                source.barrier.set()
                assert [x['error']['code'] for x in first]==['upstream_unconfirmed']
                assert list(second)[-1]=='done'
        assert ledger.summary()['inFlight']==0 and ledger.summary()['reservedAndSpent']==RESERVE+120
        assert request(client,a).status_code==401
        print('PASS real parallel TLS streams, per-user and global concurrency slots, in-flight revoke, conservative debit')
        source.barrier.clear()
        with client.stream('POST',URL,json=payload(),headers=auth(b)) as stream:
            assert next(read_lines(stream))['choices'][0]['delta']['content']=='字'
        until(lambda: ledger.summary()['inFlight']==0)
        assert ledger.summary()['reservedAndSpent']==2*RESERVE+120
        with client.stream('POST',URL,json=payload(),headers=auth(c)) as resp:
            it=read_lines(resp)
            next(it)
            ledger.stop()
            assert request(client,b).status_code==503
            source.barrier.set()
            assert [x['error']['code'] for x in it]==['upstream_unconfirmed']
        assert Ledger(root).stopped()
        assert ledger.summary()['unconfirmed']==3
        (root/'STOP').unlink()
        source.mode='normal'
        assert request(client,b).status_code==200
        print('PASS disconnect releases slot without refund, site stop interrupts stream, persists across restart, resume')


def faults(root):
    source=Controlled()
    ledger=Ledger(root,limit=12*RESERVE,total=12*RESERVE)
    key=ledger.invite('test',daily=12*RESERVE,rpm=30)
    with serve_local(root,ledger,source) as client:
        for count,mode in enumerate(('missing','bad','partial','duplicate','oversize','long'),1):
            source.mode=mode
            res=request(client,key,max_tokens=MAX_OUTPUT)
            assert 'data: [DONE]' not in res.text and 'upstream_unconfirmed' in res.text,mode
            assert 'synthetic-private-failure' not in res.text and 'x'*100 not in res.text
            assert ledger.summary()['reservedAndSpent']==count*RESERVE
            assert ledger.summary()['unconfirmed']==count
        source.mode='missing'
        assert request(client,key,stream=False).status_code==502
        assert ledger.summary()['unconfirmed']==7
        print('PASS missing/excess/duplicate usage, damaged stream, oversized response, event limit; all stay fully reserved')


def durable(root):
    now=[datetime(2026,12,16,23,59,55,tzinfo=CST).timestamp()]
    db=Ledger(root,limit=RESERVE*2,total=RESERVE*2,clock=lambda:now[0])
    one,two=db.invite('one',daily=RESERVE*2),db.invite('two')
    ticket=db.check(one,True)
    with ThreadPoolExecutor(6) as pool:
        assert sum(pool.map(lambda _:db.settle(ticket,120),range(6)))==1
    rolling=db.check(two,True)
    now[0]+=8
    assert db.settle(rolling,72)
    with db.db(False) as conn:
        assert conn.execute("SELECT day, SUM(cost) FROM meter GROUP BY day").fetchall()==[('2026-12-16',192)]
    lost=db.check(one,True)
    now[0]+=LEASE
    newer=Ledger(root,limit=RESERVE*2,total=RESERVE*2,clock=lambda:now[0])
    assert not newer.settle(lost,0) and newer.summary()['inFlight']==0
    now[0]+=86400
    try:
        newer.check(two,True)
    except HTTPException as err:
        assert err.status_code==429 and err.detail=='budget_reserved_or_spent'
    else:
        raise AssertionError('Aggregate cap lost')
    assert newer.summary()['reservedAndSpent']==192+RESERVE
    print('PASS concurrent settlement exactly once, Beijing midnight ownership, crashed lease and cross-day aggregate cap')


def migration(root):
    legacy=root/'meter.sqlite'
    with sqlite3.connect(legacy) as conn:
        conn.executescript("""
        CREATE TABLE members(uid TEXT PRIMARY KEY,hashed TEXT UNIQUE,daily INTEGER,rpm INTEGER,enabled INTEGER);
        CREATE TABLE meter(day TEXT,uid TEXT,cost INTEGER,calls INTEGER,PRIMARY KEY(day,uid));
        CREATE TABLE recent(uid TEXT,ts REAL);
        INSERT INTO meter VALUES('2026-12-10','old',100,1);
        """)
    conn.close()
    db=Ledger(root)
    new=db.invite('new')
    assert db.settle(db.check(new,True),80)
    with sqlite3.connect(legacy) as conn:
        conn.execute("INSERT INTO meter VALUES('2026-12-11','old',90,1)")
    conn.close()
    assert db.summary()['reservedAndSpent']==270
    print('PASS legacy four-column ledger still writable, old charges retained, unknown outcomes conservative')


if __name__=='__main__':
    for check in (normal,controls,faults,durable,migration):
        with tempfile.TemporaryDirectory(prefix='lingda-relay-smoke-') as tmp:
            check(Path(tmp))
