"""Separate TLS test listener for credential-bound direct connections. Never proxies requests."""
import base64
import hashlib
import http.server
from pathlib import Path
import re
import secrets
import sqlite3
import threading
import time
from contextlib import closing, contextmanager

from assignments import MODELS, valid
from archive import Problem, decode
from server import HOST, API

PORT = 38121


class Upstream(http.server.ThreadingHTTPServer):
    allow_reuse_address = False

    def __init__(self, issuer, tls, assets, *, clock=time.time, port=PORT):
        valid(tls is not None and port==PORT)
        self.issuer, self.clock = issuer, clock
        self.media = {}
        for k,path in [('image','icon.png'), ('video','fx/idle-shimmer.mp4')]:
            raw=(Path(assets)/path).read_bytes()
            valid(12 <= len(raw) < 2*1024*1024)
            self.media[k]=base64.b64encode(raw).decode('ascii')
        self.lock=threading.Lock()
        self.tasks={}
        self.ids=set()
        self.counts={k:0 for k in MODELS}
        self.polls=0
        self.fault=None
        self.pause=None
        self.signal=None
        self.tls=tls
        super().__init__((HOST,port),Request)

    def get_request(self):
        raw,addr=super().get_request()
        raw.settimeout(5)
        try:
            return self.tls.wrap_socket(raw,server_side=True),addr
        except Exception:
            raw.close()
            raise

    def handle_error(self, request, client_address):
        pass


class Request(API):
    def route(self):
        s=self.server
        valid(not self.headers.get('Transfer-Encoding') and not self.headers.get('Origin'))
        body=decode(self.body(65536)) if self.command=='POST' else {}
        auth=self.headers.get_all('Authorization',[])
        valid(len(auth)==1 and re.fullmatch(r'Bearer fixture_[\w-]{43}',auth[0]),401)
        credential=auth[0][7:]
        fingerprint=hashlib.sha256(credential.encode('ascii')).digest()
        with closing(sqlite3.connect(s.issuer)) as db:
            valid(db.execute('SELECT 1 FROM mock_credentials WHERE verification=? AND expires>?',
                             (fingerprint,int(s.clock()))).fetchone(),401)
        if s.fault=='redirect':
            self.send_response(307)
            self.send_header('Location','https://127.0.0.1:38118/v2/must-not-be-called')
            self.send_header('Content-Length','0')
            self.end_headers()
            return None
        if s.fault=='error':
            return self.reply(403,{'error':{'message':credential}})
        if s.fault=='echo':
            return dict(choices=[dict(message=dict(role='assistant',content=credential))])
        if s.signal:s.signal.set()
        if s.pause:s.pause.wait(3)
        poll=re.fullmatch(r'/v1/videos/([0-9a-f]{32})',self.path)
        with s.lock:
            if self.command=='GET' and poll:
                identifier=poll[1]
                valid(s.tasks.get(identifier)==fingerprint,403)
                s.polls+=1
                return dict(id=identifier,status='completed',b64_json=s.media['video'])
            kind={'/v1/chat/completions':'text','/v1/images/generations':'image','/v1/videos':'video'}.get(self.path)
            valid(self.command=='POST' and kind and type(body) is dict and body.get('model') in MODELS[kind],404)
            ids=self.headers.get_all('Idempotency-Key',[])
            valid(len(ids)==1 and re.fullmatch('[a-f0-9]{32}',ids[0]))
            receipt=(fingerprint,ids[0])
            valid(receipt not in s.ids,409)
            s.ids.add(receipt)
            s.counts[kind]+=1
            if kind=='text':
                valid(set(body) <= {'messages','model','stream','max_tokens','tools'})
                valid(body['messages'][-1]['role']=='user')
                message={'role':'assistant','content':'专属直连已收到这条消息。'}
                if body.get('tools'):
                    name=body['tools'][0]['function']['name']
                    valid(name in ('generate_image','generate_video'))
                    import json
                    args=json.dumps({'prompt':body['messages'][-1]['content']},separators=(',',':'))
                    message={'role':'assistant','content':None,'tool_calls':[dict(id='order',type='function',
                              function=dict(name=name,arguments=args))]}
                return dict(model=body['model'],choices=[dict(message=message)])
            valid(set(body)=={'model','prompt'} and type(body['prompt']) is str)
            if kind=='image':
                return dict(data=[dict(b64_json=s.media['image'])])
            identifier=secrets.token_hex(16)
            if len(s.tasks)>128:s.tasks.pop(next(iter(s.tasks)))
            s.tasks[identifier]=fingerprint
            return dict(id=identifier,status='queued')

    def serve(self):
        try:
            result=self.route()
            if result is not None:self.reply(200,result)
        except Problem as exc:
            self.reply(exc.status,{'error':'rejected'})
        except Exception:
            self.reply(500,{'error':'unavailable'})

    do_POST=do_GET=serve


@contextmanager
def running_mock(issuer, tls, *, clock=time.time, assets=None):
    root=Path(__file__).resolve().parents[1]/'web/assets' if assets is None else Path(assets)
    with Upstream(issuer,tls,root,clock=clock) as server:
        thread=threading.Thread(target=server.serve_forever,kwargs=dict(poll_interval=.1))
        thread.start()
        try:
            yield server
        finally:
            server.shutdown()
            thread.join()
