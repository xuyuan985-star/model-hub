"""Exercise generated IP-only webroot validation and HTTPS login with a temporary, loopback-only Nginx."""
import argparse
from contextlib import contextmanager
import http.client
import json
import os
from pathlib import Path
import runpy
import secrets
import socket
import ssl
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'card_service'))
from account_server import AccountVault, CAPABILITIES, running_accounts
from lab_tls import issue_local_cert, PRIVATE

prepare = runpy.run_path(str(ROOT/'tools/prepare-account-ip.py'))
LOCAL = '127.0.0.1'


def free_port():
    with socket.socket() as sock:
        sock.bind((LOCAL,0))
        return sock.getsockname()[1]


@contextmanager
def proxy(binary, base, conf, port):
    (base/'logs').mkdir()
    (base/'temp').mkdir()
    (base/'ip-test.conf').write_text('worker_processes 1;\ndaemon off;\n'
        'events { worker_connections 64; }\nhttp {\n'+conf+'\n}\n',encoding='ascii')
    args = [str(binary), '-p', base.as_posix()+'/', '-c','ip-test.conf']
    opts = dict(cwd=base,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    check=subprocess.run([*args,'-t'],capture_output=True,**opts)
    if check.returncode:
        print(check.stderr.decode(errors='replace'))
        if (base/'logs/error.log').exists(): print((base/'logs/error.log').read_text(errors='replace')[-800:])
        check.check_returncode()
    process = subprocess.Popen(args,**opts)
    try:
        for _ in range(100):
            if process.poll() is not None:
                raise RuntimeError('Nginx did not start')
            try:
                with socket.create_connection((LOCAL,port),timeout=.3):
                    break
            except OSError:
                time.sleep(.05)
        else:
            raise RuntimeError('Nginx startup timed out')
        yield
    finally:
        if process.poll() is None:
            subprocess.run([*args,'-s','quit'],timeout=10,**opts)
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.terminate()
                process.wait(timeout=5)


def test(binary,base):
    for address in ('localhost', '10.0.0.1', '127.0.0.1','0.0.0.0','0.1.1.1',
                    'https://1.1.1.1','1.1.1.1:443','1.1.1.1\n', '239.1.1.1','::1'):
        try:
            prepare['config'](address)
        except ValueError:
            continue
        raise AssertionError('Invalid IP was accepted')
    ip='1.1.1.1'  # rendered text only. All sockets are local.
    files=prepare['config'](ip)
    assert files['account-origin.txt']=='https://'+ip
    assert 'listen 443 ssl default_server;' in files['account-https.conf']
    assert 'listen 80 default_server;' in files['account-http.conf']
    assert 'proxy_pass' not in files['account-http.conf']
    assert 'nginx -t' in files['lingda-account-renew']
    cert=issue_local_cert(base)
    tls=ssl.create_default_context(cafile=str(cert))
    token=secrets.token_urlsafe(32)
    challenge='/.well-known/acme-challenge/'+token
    item=base/'webroot'/challenge.lstrip('/')
    item.parent.mkdir(parents=True)
    item.write_text('verification',encoding='ascii')
    vault=AccountVault(base/'account.db')
    vault.init()
    with running_accounts(vault) as app:
        http_port=free_port()
        https_port=free_port()
        while http_port==https_port:
            https_port=free_port()
        http_conf=files['account-http.conf'].replace('listen 80 ',f'listen {LOCAL}:{http_port} ')
        https_conf=files['account-https.conf'].replace('listen 443 ',f'listen {LOCAL}:{https_port} ')
        conf=(http_conf+https_conf).replace(ip,LOCAL).replace('/var/www/lingda-acme','webroot')
        conf=conf.replace('/etc/letsencrypt/live/lingda-account-ip/fullchain.pem',cert.name)
        conf=conf.replace('/etc/letsencrypt/live/lingda-account-ip/privkey.pem',PRIVATE)
        conf=conf.replace('127.0.0.1:38119',LOCAL+':'+str(app))
        assert conf.count('listen ')==conf.count('listen 127.0.0.1:')==2
        def request(method,path,expected=200,*,secure=True,data=None,bearer=None,host=LOCAL):
            conn=(http.client.HTTPSConnection(LOCAL,https_port,context=tls,timeout=6) if secure
                else http.client.HTTPConnection(LOCAL,http_port,timeout=6))
            headers={'Host':host}
            if bearer: headers['Authorization']='Bearer '+bearer
            if data is not None: headers['Content-Type']='application/json'
            try:
                conn.request(method,path,headers=headers,body=None if data is None else json.dumps(data))
                response=conn.getresponse()
                assert response.status==expected,(method,path,expected,response.status)
                return response.read()
            finally:
                conn.close()
        with proxy(binary,base,conf,https_port):
            assert request('GET',challenge,secure=False)==b'verification'
            request('GET',challenge,404,secure=False,host='not-an-account.test')
            request('POST',challenge,403,secure=False)
            request('GET','/v1/capabilities',404,secure=False)
            request('POST','/v1/session',404,secure=False,data={})
            print('PASS HTTP serves only the matching IP challenge. No plain HTTP login')
            for path in ('/admin','/operator/','/v1/users','/health','/v1/cards','/v1/session?x=1'):
                request('GET',path,400 if '?' in path else 404)
            request('GET','/v1/capabilities',404,host='not-an-account.test')
            assert json.loads(request('GET','/v1/capabilities'))==CAPABILITIES
            creds=dict(account='ip-check',password=secrets.token_urlsafe(20))
            reg=dict(creds,nickname='小满',termsVersion='account-v1',invite=vault.issue())
            key=json.loads(request('POST','/v1/register',data=reg))['token']
            request('DELETE','/v1/session',bearer=key)
            request('GET','/v1/session',401,bearer=key)
            key=json.loads(request('POST','/v1/session',data=creds))['token']
            assert json.loads(request('GET','/v1/session',bearer=key))['nickname']=='小满'
            time.sleep(3)
            stats=json.loads(request('GET','/v1/stats',bearer=key))
            assert not stats['here']
            consent=dict(version=stats['version'],revision=stats['revision'])
            request('POST','/v1/heartbeat',403,bearer=key,data=consent)
            request('PUT','/v1/stats',bearer=key,data=consent)
            request('POST','/v1/heartbeat',bearer=key,data=consent)
            assert vault.users()['online']==1
            request('DELETE','/v1/stats',bearer=key)
            assert vault.users()['online']==0
            request('DELETE','/v1/session',bearer=key)
            print('PASS HTTPS IP certificate, no SNI, proxy allowlist, signup, logout, re-login, opt-in and heartbeat')


if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--nginx',type=Path,required=True)
    args=cli.parse_args()
    with TemporaryDirectory(prefix='ld-ip-') as tmp:
        test(args.nginx.resolve(strict=True),Path(tmp))
