"""Start the actual CLI on an ephemeral loopback socket. Only synthetic credentials."""
import json
import os
from pathlib import Path
import socket
import ssl
import subprocess
import sys
import tempfile
import time

import httpx

from test_gateway import certificates
from test_stream import URL, auth, payload, read_lines


def exercise(root):
    certificates(root)
    state=root/'state'
    args=[sys.executable,'-BE',str(Path(__file__).resolve().with_name('gateway.py')),'--state',str(state)]
    def run(*operation):
        result=subprocess.run(args+list(operation),cwd=root,capture_output=True,timeout=15)
        if result.returncode:
            raise RuntimeError('Failed CLI operation '+operation[0])
        return result.stdout.strip()
    token=run('invite','trial-user','--daily','5','--rpm','3').decode()
    assert len(token)==43
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        port=sock.getsockname()[1]
    command=args+['serve','--port',str(port),'--cert',str(root/'cert.pem'),'--key',str(root/'key.pem'),
                  '--daily','5','--total','6']
    stop_attempt=subprocess.run(command+['--live'],cwd=root,capture_output=True,timeout=12)
    assert stop_attempt.returncode==2
    server=subprocess.Popen(command,stdout=subprocess.PIPE,stderr=subprocess.PIPE,cwd=root,
                            creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    try:
        with httpx.Client(base_url=f'https://127.0.0.1:{port}',trust_env=False,timeout=5,
                          verify=ssl.create_default_context(cafile=str(root/'cert.pem'))) as client:
            for _ in range(120):
                assert server.poll() is None
                try:
                    if client.get('/v1/models',headers=auth(token)).status_code==200:
                        break
                except httpx.ConnectError:
                    pass
                time.sleep(.03)
            else:
                raise AssertionError('Local test service failed to start')
            with client.stream('POST',URL,json=payload(),headers=auth(token)) as res:
                parts=list(read_lines(res))
                assert parts[-1]=='done'
            report=json.loads(run('summary'))
            assert report['attempts']==report['confirmed']==1 and report['inFlight']==0
            assert report['reservedAndSpent']==120 and report['unconfirmed']==0
            run('stop')
            assert client.get('/v1/models',headers=auth(token)).status_code==503
            run('resume')
            run('revoke','trial-user')
            assert client.get('/v1/models',headers=auth(token)).status_code==401
    finally:
        if server.poll() is None:
            server.terminate()
        try:
            out,err=server.communicate(timeout=8)
        except subprocess.TimeoutExpired:
            server.kill()
            out,err=server.communicate()
    assert all(value not in out+err for value in [token.encode(),b'synthetic-private-message',b'127.0.0.1'])
    print('PASS real loopback CLI -> TLS -> streamed reply -> summary -> stop -> resume -> revoke, no live mode or payload logs')


if __name__=='__main__':
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix='relay-cli-') as tmp:
        exercise(Path(tmp))
