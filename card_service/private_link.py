"""USB test entry only. The operator must supply an approved, private loopback forward.
This process cannot create a tunnel, configure routes or choose an upstream host.
"""
import argparse
import contextlib
import http.client
import json
import os
from pathlib import Path
import re
import ssl
import threading
import time

from archive import MAX_BYTES, Problem
from features import PROFILE_MAX
from catalog import CAP as CATALOG_MAX
from server import API, LocalServer, HOST, PORT, CAPABILITIES, tls_context

FORWARD = 38128
READ = 2 * MAX_BYTES + 8192
ALLOWED = {
    'GET': {'/health','/v1/cards','/v1/cards/meta','/v1/profile','/v1/profile/meta','/v1/stats',
            '/v1/catalog','/v1/reminder'},
    'PUT': {'/v1/cards','/v1/profile','/v1/stats','/v1/reminder'},
    'DELETE': {'/v1/session','/v1/stats'},
    'POST': {'/v1/register','/v1/session','/v1/heartbeat','/v1/reminder'}
}


def exchange(method, path, body=None, headers=None):
    conn = http.client.HTTPConnection(HOST, FORWARD, timeout=6)
    try:
        conn.request(method, path, body, headers or {})
        res = conn.getresponse()
        if (res.getheader('Cache-Control') != 'no-store' or
                res.headers.get_content_type() != 'application/json' or
                res.status not in (200,400,401,403,404,409,411,413,415,422,428,429,500,503)):
            raise Problem(503,'private_link_unavailable')
        length = res.getheader('Content-Length','')
        limit = {('GET','/v1/cards'):READ, ('GET','/v1/catalog'):2*CATALOG_MAX+8192}.get((method,path),8192)
        if not re.fullmatch(r'[1-9][0-9]{0,7}',length) or int(length)>limit:
            raise Problem(503,'private_link_unavailable')
        raw = res.read(limit+1)
        if len(raw) != int(length):
            raise Problem(503,'private_link_unavailable')
        value = json.loads(raw.decode('utf-8'))
        if not isinstance(value,dict):
            raise Problem(503,'private_link_unavailable')
        if res.status != 200:
            reason = value.get('error')
            raise Problem(res.status,reason if isinstance(reason,str) and re.fullmatch('[a-z_]{2,40}',reason) else 'unavailable')
        return value
    except (http.client.HTTPException,OSError,ValueError):
        raise Problem(503,'private_link_unavailable') from None
    finally:
        conn.close()


def preflight():
    if exchange('GET','/v1/capabilities') != CAPABILITIES or exchange('GET','/health') != {'ok':True}:
        raise RuntimeError('The approved card pilot is not ready at 127.0.0.1:38128')


class MobileOnly(API):
    def route(self):
        if (self.headers.get('Origin') or self.headers.get('Transfer-Encoding') or
                self.path not in ALLOWED.get(self.command, set()) or
                self.headers.get_all('Host')!=[HOST+':'+str(self.server.server_port)]):
            raise Problem(403,'private_only')
        self.server.limit('private',180)
        data, headers = None, {}
        if self.command in ('POST','PUT'):
            limit = MAX_BYTES if self.path=='/v1/cards' else PROFILE_MAX if self.path=='/v1/profile' else 2048
            data = self.body(limit)
            headers['Content-Type']='application/json; charset=utf-8'
        auth = self.headers.get_all('Authorization',[])
        public = self.path=='/health' or (self.command=='POST' and self.path in ('/v1/session','/v1/register'))
        if not public:
            if len(auth)!=1 or not re.fullmatch(r'Bearer [a-zA-Z0-9_-]{43}',auth[0]):
                raise Problem(401,'session_expired')
            headers['Authorization']=auth[0]
        elif auth:
            raise Problem(403,'invitation_only')
        if self.command=='PUT' and self.path in ('/v1/cards','/v1/profile'):
            revision = self.headers.get_all('If-Match',[])
            if len(revision)!=1 or not re.fullmatch(r'"(0|[1-9][0-9]{0,14})"',revision[0]):
                raise Problem(428,'revision_required')
            headers['If-Match']=revision[0]
        return exchange(self.command,self.path,data,headers)


class Link(LocalServer):
    def __init__(self, cert, key, port=PORT):
        preflight()
        super().__init__(None,port,tls_context(cert,key))
        self.RequestHandlerClass=MobileOnly

    def service_actions(self):
        pass


@contextlib.contextmanager
def temporary(cert,key,port=PORT):
    with Link(cert,key,port) as server:
        thread=threading.Thread(target=server.serve_forever,kwargs={'poll_interval':.1})
        thread.start()
        try:
            yield server
        finally:
            server.shutdown()
            thread.join()


if __name__=='__main__':
    os.umask(0o077)
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--private-dir',type=Path,required=True)
    parser.add_argument('--minutes',type=int,default=15,choices=range(1,61))
    args=parser.parse_args()
    finish=time.monotonic()+60*args.minutes
    try:
        with Link(args.private_dir/'local-public.pem',args.private_dir/'local-server.key') as srv:
            print('Private card link ready. Pinned USB HTTPS 127.0.0.1:38118 -> approved local forward 127.0.0.1:38128 only.')
            srv.timeout=.5
            while time.monotonic()<finish:
                srv.handle_request()
    except (Problem,RuntimeError,OSError,ssl.SSLError) as err:
        parser.exit(1,'Private card link unavailable. Check operator-approved forwarding, pilot version and local TLS files.\n')
    except KeyboardInterrupt:
        pass
