"""Standalone rehearsal of the local TLS entry with a synthetic, local endpoint on 38128."""
import argparse
import json
from pathlib import Path
import runpy
import secrets
import sys
import tempfile
import ssl

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'card_service'))
from archive import Problem
from private_link import temporary, FORWARD
from server import running
from smoke import expect,request,sample
from smoke_private import test_user
from smoke_catalog import fixture, raw, TRIAL_SIGNER
from catalog import publish
from storage import Vault


def run():
    issue = runpy.run_path(str(ROOT/'tools/build-card-lab.py'))['issue_local_cert']
    with tempfile.TemporaryDirectory(prefix='lingda-local-forward-') as temp:
        tmp=Path(temp)
        cert=issue(tmp)
        mismatch=tmp/'other'
        mismatch.mkdir()
        wrong=issue(mismatch)
        v=Vault(tmp/'isolated.sqlite3')
        v.init()
        with running(v,FORWARD),temporary(cert,tmp/'local-server.key',port=0) as server:
            def call(*args):
                return request(server.server_port,*args,cert=cert)
            expect(call('GET','/health'),200)
            try:
                request(server.server_port,'GET','/health',cert=wrong)
                raise AssertionError('Mismatched test TLS certificate accepted')
            except ssl.SSLCertVerificationError:
                pass
            print('PASS local synthetic endpoint only, TLS trust mismatch rejected')
            user=test_user()
            a=expect(call('POST','/v1/register',None,dict(user,invite=v.issue(), nickname='小舟', termsVersion='test-terms-v1')),200)['token']
            b=expect(call('POST','/v1/session',None,user),200)['token']
            expect(call('PUT','/v1/cards',a,sample(),0),200)
            assert json.loads(expect(call('GET','/v1/cards',b),200)['payload'])==sample()
            expect(call('PUT','/v1/cards',a,sample(),0),409)
            profile=dict(currency='USD',textModel='minimax-m4',theme='auto')
            expect(call('PUT','/v1/profile',a,profile,0),200)
            assert json.loads(expect(call('GET','/v1/profile',b),200)['payload'])==profile
            large=fixture()
            large['plugins']=[dict(large['plugins'][0],id='entry-'+str(k),description='读'*132) for k in range(64)]
            assert publish(v,0,TRIAL_SIGNER,raw(large))==1
            assert json.loads(expect(call('GET','/v1/catalog',a),200)['payload'])==large
            expect(call('PUT','/v1/catalog',a,{}),403)
            reminder=expect(call('POST','/v1/reminder',a,dict(confirmed=True,kind='profile')),200)
            assert expect(call('GET','/v1/reminder',b),200)==reminder
            expect(call('PUT','/v1/reminder',b,dict(action='seen',id=reminder['id'])),200)
            assert expect(call('GET','/v1/reminder',a),200)=={'empty':True}
            print('PASS large read-only catalog over the bounded USB link, create and acknowledge fixed reminder')
            expect(call('GET','/v1/users',b),403)
            expect(call('GET','/v1/cards?account=test-extra',b),403)
            expect(call('POST','/v1/heartbeat',a,dict(version='online-v1',revision=1)),403)
            expect(call('DELETE','/v1/session',b),200)
            expect(call('GET','/v1/profile',b),401)
            print('PASS two sessions, cards and profile, stale version denial, no anonymous or admin API, no address overrides')


if __name__=='__main__':
    run()
