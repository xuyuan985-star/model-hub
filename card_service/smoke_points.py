"""Run the actual lab CLI and HTTPS API with a fresh account, port, database and certificate."""
from contextlib import contextmanager
import json
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile

from lab_tls import issue_local_cert, PRIVATE
from smoke import request


def main():
    if not __debug__:
        raise RuntimeError('Enable Python assertions to run tests')
    with tempfile.TemporaryDirectory(prefix='lingda-wallet-') as temp:
        root=Path(temp)
        vault=root/'isolated'
        cert=issue_local_cert(root)
        cmd=[sys.executable,'-BEs',str(Path(__file__).with_name('points_lab.py')),'--state',str(vault)]

        def control(op):
            return subprocess.check_output(cmd+[op],text=True,encoding='utf-8',timeout=30).strip()

        @contextmanager
        def serving():
            stop=root/secrets.token_hex(6)
            proc=subprocess.Popen(cmd+['serve','--port','0','--cert',cert,'--key',root/PRIVATE,
                                       '--stop-file',stop],stdout=subprocess.PIPE,text=True,encoding='utf-8')
            try:
                line=proc.stdout.readline().strip()
                match=re.fullmatch(r'Synthetic rewards lab on https://127\.0\.0\.1:(\d+)',line)
                if not match:raise RuntimeError('Expected a loopback-only HTTPS lab')
                yield int(match[1])
            finally:
                stop.touch()
                try:
                    if proc.wait(timeout=12):raise RuntimeError('Local lab did not stop cleanly')
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=5)
                    raise
                finally:proc.stdout.close()

        control('init')
        u=dict(account='test-'+secrets.token_hex(4),password=secrets.token_urlsafe(20))
        with serving() as port:
            def call(method,path,token=None,data=None,code=200):
                status,payload=request(port,method,path,token,data,cert=cert)
                if status!=code:raise AssertionError((method,path,status))
                return payload

            assert call('GET','/health')['ok']
            info=call('POST','/v1/register',data=dict(u,invite=control('invite'),nickname='青禾',termsVersion='test-terms-v1'))
            assert not info['stats']['granted']
            tk=info['token']

            def points(op=None,data=None,code=200):
                return call('POST' if op else 'GET','/v2/points'+('/'+op if op else ''),tk,data,code)

            def action(state,op,**extra):
                return points(op,dict(extra,requestId=state['requests'][op]))

            first=points()
            control('pause')
            assert points()['paused']
            assert points('sign',dict(requestId=first['requests']['sign']),503)['error']=='paused'
            control('resume')
            signed=action(first,'sign')
            assert signed['balance']=='6'
            puzzle=action(signed,'start')
            challenge=puzzle['puzzle']
            numbers=challenge['numbers']
            pair=next([i,j] for i in range(6) for j in range(i+1,6)
                      if numbers[i]+numbers[j]==challenge['target'])
            won=action(puzzle,'answer',choice=pair,round=challenge['round'])
            assert won['balance']=='10' and not won['callsTotal']
            called=action(won,'use')
            assert called['balance']=='9.9988' and called['result']['tokens']==30
            assert called['result']['points']=='-0.0012' and called['callsTotal']==1

        with serving() as port:
            tk=call('POST','/v1/session',data=u)['token']
            old=action(won,'use')
            assert old['result']['replay'] and old['callsTotal']==1 and old['balance']==called['balance']
            entry=json.loads(control('summary'))
            assert entry['confirmed']==entry['attempts']==1 and entry['reservedAndSpent']==120
            call('DELETE','/v1/session',tk)
            points(code=401)
        print('PASS isolated CLI init, invite, HTTPS registration, pause/resume, earn, direct use, restart replay, summary and logout')


if __name__=='__main__':
    main()
