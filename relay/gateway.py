"""Local TLS test relay. Routes only to an in-process text fixture; there is no live provider."""
import argparse
import asyncio
from contextlib import aclosing
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
from time import time

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse
import uvicorn

from meter import Ledger, MAX_INPUT, MAX_OUTPUT, RESERVE, reject
from mock_source import MODEL, MockSource, simulated

BODY_LIMIT=32*1024
OUTPUT_LIMIT=16*1024
MAX_FRAMES=512
TIMEOUT=45


def unique(pairs):
    obj=dict(pairs)
    if len(obj)!=len(pairs):
        raise ValueError('Duplicate field')
    return obj


def invalid(_):
    raise ValueError('Invalid number')


async def parse(request,streaming):
    if (request.headers.get('content-type','').split(';')[0].strip().lower()!='application/json' or
            'content-encoding' in request.headers):
        reject(415,'json_only')
    raw=bytearray()
    async for piece in request.stream():
        if len(raw)+len(piece)>BODY_LIMIT:
            reject(413,'body_too_large')
        raw.extend(piece)
    try:
        data=json.loads(raw.decode(),object_pairs_hook=unique,parse_constant=invalid)
        if type(data) is not dict or set(data)-{'model','messages','stream','max_tokens','temperature','stream_options'}:
            raise ValueError()
        stream=data.get('stream',False)
        if data['model']!=MODEL or type(stream) is not bool or (stream and not streaming):
            raise ValueError()
        if 'stream_options' in data:
            opts=data['stream_options']
            if not (stream and type(opts) is dict and set(opts)=={'include_usage'} and opts['include_usage'] is True):
                raise ValueError()
        messages=data['messages']
        if type(messages) is not list or not 1<=len(messages)<=24:
            raise ValueError()
        for msg in messages:
            if (type(msg) is not dict or set(msg)!={'role','content'} or
                    msg['role'] not in ('system','user','assistant') or type(msg['content']) is not str or
                    not msg['content'].strip() or len(msg['content'].encode())>16384):
                raise ValueError()
        n,temp=data.get('max_tokens',512),data.get('temperature',1)
        if type(n) is not int or not 1<=n<=MAX_OUTPUT or type(temp) not in (int,float) or not 0<=temp<=2:
            raise ValueError()
        return dict(model=MODEL,messages=messages,max_tokens=n,temperature=temp,stream=stream)
    except (ValueError,TypeError,KeyError,RecursionError):
        reject(400,'unsupported_text_request')


def usage_info(usage,n,output_size):
    a,b=usage['prompt_tokens'],usage['completion_tokens']
    if (type(a) is not int or type(b) is not int or not 1<=a<=MAX_INPUT or
            not 1<=b<=n or not 0<output_size<=min(OUTPUT_LIMIT,32*b) or
            ('total_tokens' in usage and (type(usage['total_tokens']) is not int or usage['total_tokens']!=a+b))):
        raise ValueError('Unconfirmed usage')
    return {'prompt_tokens':a,'completion_tokens':b,'total_tokens':a+b},a*2+b*8


def wire(obj):
    return b'data: '+json.dumps(obj,ensure_ascii=False,separators=(',',':')).encode('utf-8')+b'\n\n'


def completion_id():
    return {'id':'chatcmpl-'+secrets.token_hex(12),'created':int(time()),'model':MODEL}


async def events(ledger,ticket,streamer,data):
    meta=dict(completion_id(),object='chat.completion.chunk')
    size=frames=0
    usage=finish=None
    until=asyncio.get_running_loop().time()+TIMEOUT
    try:
        if not ledger.active(ticket):
            raise ValueError()
        async with aclosing(streamer(data)) as source:
            while True:
                remaining=until-asyncio.get_running_loop().time()
                if remaining<=0:
                    raise TimeoutError()
                try:
                    item=await asyncio.wait_for(source.__anext__(),remaining)
                except StopAsyncIteration:
                    break
                frames+=1
                if frames>MAX_FRAMES or not ledger.active(ticket) or item.get('model')!=MODEL or usage is not None:
                    raise ValueError()
                choices=item['choices']
                if finish:
                    if choices!=[]:
                        raise ValueError()
                    usage,cost=usage_info(item['usage'],data['max_tokens'],size)
                    continue
                if type(choices) is not list or len(choices)!=1 or 'usage' in item:
                    raise ValueError()
                chunk=choices[0]
                if chunk['index']!=0 or type(chunk['delta']) is not dict or set(chunk['delta'])-{'content'}:
                    raise ValueError()
                value=chunk['delta'].get('content','')
                if type(value) is not str:
                    raise ValueError()
                size+=len(value.encode())
                if size>min(OUTPUT_LIMIT,data['max_tokens']*32):
                    raise ValueError()
                finish=chunk.get('finish_reason')
                if finish not in (None,'stop','length') or (not value and not finish):
                    raise ValueError()
                if value:
                    yield wire(dict(meta,choices=[dict(index=0,delta={'content':value},finish_reason=None)]))
        if not usage or not finish or not ledger.settle(ticket,cost,size):
            raise ValueError()
        yield wire(dict(meta,choices=[dict(index=0,delta={},finish_reason=finish)]))
        yield wire(dict(meta,choices=[],usage=usage))
        yield b'data: [DONE]\n\n'
    except Exception:
        # No echoed message, upstream response, exception text or synthetic secret.
        ledger.unconfirmed(ticket)
        yield wire({'error':{'code':'upstream_unconfirmed','message':'Result unavailable'}})


class MeteredStream(StreamingResponse):
    def __init__(self,ledger,ticket,source):
        super().__init__(source,media_type='text/event-stream',headers={'X-Accel-Buffering':'no'})
        self.ledger,self.ticket=ledger,ticket

    async def __call__(self,scope,receive,send):
        # Abort from the client or even a failure before iteration must not leak a slot.
        try:
            await super().__call__(scope,receive,send)
        finally:
            self.ledger.unconfirmed(self.ticket)
            await self.body_iterator.aclose()


class LocalOnly:
    """Keep framing and disconnect handling intact, including on a streaming response."""
    def __init__(self,app):
        self.app=app

    async def __call__(self,scope,receive,send):
        if scope['type']!='http':
            return await self.app(scope,receive,send)
        started=False
        async def respond(message):
            nonlocal started
            if message['type']=='http.response.start':
                started=True
                message['headers']=list(message.get('headers',[]))+[
                    (b'cache-control',b'no-store'),(b'x-content-type-options',b'nosniff')]
            await send(message)
        try:
            if scope['scheme']!='https':
                return await JSONResponse({'error':'tls_required'},400)(scope,receive,respond)
            if (scope.get('query_string') or any(k in (b'origin',b'forwarded',b'x-forwarded-host',b'x-forwarded-proto',
                                                    b'x-api-key',b'proxy-authorization') for k,_ in scope['headers'])):
                return await JSONResponse({'error':'unsupported_request'},400)(scope,receive,respond)
            await self.app(scope,receive,respond)
        except Exception:
            if not started:
                await JSONResponse({'error':'unavailable'},503)(scope,receive,respond)


def application(ledger,upstream,streamer=None):
    app=FastAPI(docs_url=None,redoc_url=None,openapi_url=None,redirect_slashes=False)
    app.add_middleware(LocalOnly)

    def authenticate(request):
        values=request.headers.getlist('authorization')
        if len(values)!=1 or not re.fullmatch(r'Bearer [A-Za-z0-9_-]{43}',values[0]):
            reject(401,'invitation_required')
        key=values[0][7:]
        ledger.check(key)
        return key

    @app.get('/v1/models')
    async def models(request:Request):
        authenticate(request)
        return {'object':'list','data':[{'id':MODEL,'object':'model'}]}

    @app.post('/v1/chat/completions')
    async def complete(request:Request):
        key=authenticate(request)
        try:
            data=await asyncio.wait_for(parse(request,streamer is not None),10)
        except asyncio.TimeoutError:
            reject(408,'request_timeout')
        ticket=ledger.check(key,reserve=True)
        if data['stream']:
            return MeteredStream(ledger,ticket,events(ledger,ticket,streamer,data))
        try:
            if not ledger.active(ticket):
                raise ValueError()
            result=await asyncio.wait_for(upstream(data),TIMEOUT)
            if result.get('model',MODEL)!=MODEL or len(result['choices'])!=1:
                raise ValueError()
            choice=result['choices'][0]
            answer=choice['message']['content']
            finish=choice.get('finish_reason','stop')
            if type(answer) is not str or finish not in ('stop','length'):
                raise ValueError()
            size=len(answer.encode())
            usage,cost=usage_info(result['usage'],data['max_tokens'],size)
            if not ledger.settle(ticket,cost,size):
                raise ValueError()
        except Exception:
            reject(502,'upstream_unconfirmed')
        finally:
            ledger.unconfirmed(ticket)
        return dict(completion_id(),object='chat.completion',usage=usage,
                    choices=[dict(index=0,message=dict(role='assistant',content=answer),finish_reason=finish)])
    return app


def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state',default=str(Path.home()/'.lingda-relay-lab'))
    sub=parser.add_subparsers(dest='cmd',required=True)
    invite=sub.add_parser('invite')
    invite.add_argument('alias')
    invite.add_argument('--daily',type=int,default=5,help='test units per day')
    invite.add_argument('--rpm',type=int,default=5)
    sub.add_parser('revoke').add_argument('alias')
    for name in ('stop','resume','summary'):
        sub.add_parser(name)
    serve=sub.add_parser('serve')
    serve.add_argument('--cert',required=True)
    serve.add_argument('--key',required=True)
    serve.add_argument('--port',type=int,default=8443)
    serve.add_argument('--daily',type=int,default=20,help='site test units per day')
    serve.add_argument('--total',type=int,default=20,help='site lifetime test units')
    args=parser.parse_args()
    if not 1024<=getattr(args,'port',8443)<=65535:
        parser.error('Use a non-privileged loopback port')
    try:
        store=Ledger(args.state,limit=getattr(args,'daily',20)*1_000_000,total=getattr(args,'total',20)*1_000_000)
        if args.cmd=='invite':
            print(store.invite(args.alias,args.daily*1_000_000,args.rpm))
        elif args.cmd=='revoke':
            store.revoke(args.alias)
        elif args.cmd=='stop':
            store.stop()
        elif args.cmd=='resume':
            (store.root/'STOP').unlink(missing_ok=True)
        elif args.cmd=='summary':
            print(json.dumps(store.summary(),sort_keys=True))
        else:
            source=MockSource()
            uvicorn.run(application(store,source.complete,source.stream),host='127.0.0.1',port=args.port,
                        ssl_certfile=args.cert,ssl_keyfile=args.key,access_log=False,log_level='error',
                        proxy_headers=False,limit_concurrency=16,server_header=False,ws='none')
    except (ValueError,sqlite3.Error,OSError):
        parser.exit(1,'Check isolated state, local certificate, unique test alias and limits.\n')


if __name__=='__main__':
    main()
