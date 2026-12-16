"""No external transport. Both halves of the simulated model service run in process."""
import asyncio
from hashlib import sha256
import hmac
import json
import secrets

import httpx

MODEL='deepseek-flash'
SOURCE='https://lingda-text-fixture.invalid/v1/chat/completions'
RESPONSE='灵搭本机模拟响应'


def reply(n):
    text=RESPONSE[:n]
    used=min(n,10)
    return {
        'model':MODEL,
        'choices':[{'index':0,'message':{'role':'assistant','content':text},
                    'finish_reason':'length' if len(text)<len(RESPONSE) else 'stop'}],
        'usage':{'prompt_tokens':20,'completion_tokens':used,'total_tokens':20+used},
    }


async def simulated(data):
    return reply(data['max_tokens'])


class Frames(httpx.AsyncByteStream):
    def __init__(self, data):
        self.data=data

    async def __aiter__(self):
        def event(choices,**extra):
            value={'model':MODEL,'choices':choices,**extra}
            return b'data: '+json.dumps(value,ensure_ascii=False).encode()+b'\n\n'
        choice=self.data['choices'][0]
        text=choice['message']['content']
        for start in range(0,len(text),2):
            await asyncio.sleep(.045)
            yield event([dict(index=0,delta=dict(content=text[start:start+2]),finish_reason=None)])
        yield event([dict(index=0,delta={},finish_reason=choice['finish_reason'])])
        yield event([],usage=self.data['usage'])
        yield b'data: [DONE]\n\n'


class MockSource:
    """The client can supply no destination, upstream token, route or HTTP headers."""
    def __init__(self):
        self._secret=secrets.token_urlsafe(32)
        self._verify=sha256(('Bearer '+self._secret).encode()).digest()
        self.calls=0

    async def _handle(self,request):
        auth=request.headers.get('authorization','')
        if (str(request.url)!=SOURCE or request.method!='POST' or
                not hmac.compare_digest(sha256(auth.encode()).digest(),self._verify)):
            return httpx.Response(403)
        data=json.loads(request.content)
        if data['model']!=MODEL:
            return httpx.Response(400)
        self.calls+=1
        answer=reply(data['max_tokens'])
        if data['stream']:
            return httpx.Response(200,headers={'Content-Type':'text/event-stream'},stream=Frames(answer))
        return httpx.Response(200,json=answer)

    def _client(self):
        return httpx.AsyncClient(transport=httpx.MockTransport(self._handle),trust_env=False,follow_redirects=False,
                                 headers={'Authorization':'Bearer '+self._secret,'Accept-Encoding':'identity'})

    async def complete(self,data):
        async with self._client() as client:
            res=await client.post(SOURCE,json=data)
            if res.status_code!=200 or len(res.content)>65536:
                raise ValueError('Unconfirmed result')
            return res.json()

    async def stream(self,data):
        async with self._client() as client:
            async with client.stream('POST',SOURCE,json=data) as res:
                if res.status_code!=200 or res.headers.get('content-type')!='text/event-stream':
                    raise ValueError('Unavailable')
                total=0
                done=False
                async for line in res.aiter_lines():
                    if not line:
                        continue
                    total+=len(line.encode())
                    if done or total>256*1024 or not line.startswith('data: '):
                        raise ValueError('Invalid frame')
                    if line=='data: [DONE]':
                        done=True
                        continue
                    yield json.loads(line[6:])
                if not done:
                    raise ValueError('Missing terminator')
