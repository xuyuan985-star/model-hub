"""Offline-only fixtures. No APK, plugin code, message text or device command is served."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import tempfile

import catalog
from archive import Problem, digest
from smoke import expect, request, sample
from smoke_private import test_user
from server import running
from storage import Vault


# Public certificate fingerprint, not a credential. It is used only to check metadata.
TRIAL_SIGNER = '4d2e03687796019adbf5c152f7c753b2f9bb10d8c3bdb92d6fa0116d73cbff52'


def fixture(release=None, title='私有目录试用'):
    if release is None:
        target, src = digest(b'fixture-target'), digest(b'fixture-base')
        patch = dict(format='ld-apk-v1', name='delta-10113-'+src[:16]+'-'+target[:16]+'.ldp',
                     size=2031, sha256=digest(b'fixture-patch'), fromVersion='1.1.8',
                     fromVersionCode=10113, fromSize=609333000, fromSha256=src)
        release = dict(packageName=catalog.PACKAGE, version='1.1.8', versionCode=10114,
                       signerSha256=TRIAL_SIGNER, size=609333123, sha256=target, notes='清单测试',
                       tag='v1.1.8', patches=[patch], publishedAt='2026-12-15T18:00:00Z')
    return dict(format='pilot-catalog-v1', source='fixture', release=release,
                plugins=[
                    dict(id='read-test',name='精读助手',version='1.0',kind='app',category='reader',description='阅读标记的展示样例'),
                    dict(id='task-list',name='任务清单',version='1.1',kind='work',category='tasks',description='按先后整理待办'),
                    dict(id='voice-note',name='语音笔记',version='1.0',kind='work',category='voice',description='示例分类与版本展示')],
                notices=[dict(title=title, body='这里只展示测试数据。下载和安装仍由原更新入口处理。')])


def raw(obj):
    return json.dumps(obj,ensure_ascii=False,separators=(',',':')).encode()


def integration():
    now=[1800000000]
    with tempfile.TemporaryDirectory(prefix='private-catalog-') as tmp:
        vault=Vault(Path(tmp)/'demo.db',clock=lambda: now[0])
        vault.init()
        account,other=test_user(),test_user()
        t=vault.register(dict(account,invite=vault.issue(), nickname='小舟', termsVersion='test-terms-v1'))['token']
        b=vault.login(**account)['token']
        y=vault.register(dict(other,invite=vault.issue(), nickname='小舟', termsVersion='test-terms-v1'))['token']
        def attempt(status, *args, **kwargs):
            try:
                catalog.publish(vault,*args,**kwargs)
            except Problem as e:
                assert e.status==status, e.code
                return
            raise AssertionError('Expected catalog rejection')
        def get(token=t,path='/v1/catalog',status=200):
            return expect(request(port,'GET',path,token),status)
        first=fixture()
        with running(vault) as port:
            get(None,status=401)
            get(status=404)
            assert catalog.publish(vault,0,TRIAL_SIGNER,raw(first))==1
            c=get()
            assert json.loads(c['payload'])==first and digest(c['payload'].encode())==c['sha256']
            for user in (t,b,y):
                expect(request(port,'PUT','/v1/catalog',user,first),404)
                assert get(user)==c
            attempt(409,0,TRIAL_SIGNER,raw(first))
            attempt(409,1,'f'*64,raw(first))
            attempt(422,1,TRIAL_SIGNER,b' '*(catalog.CAP+1))
            attempt(400,1,TRIAL_SIGNER,b'{"a":0,"a":1}')
            for changes in (
                lambda f:f.update(source='live'), lambda f:f.update(url='https://example.invalid'),
                lambda f:f['release'].update(packageName='app.modelhub'),
                lambda f:f['release'].update(signerSha256='a'*64),
                lambda f:f['release'].update(sha256='f'*64),
                lambda f:f['release'].update(publishedAt='2026-02-29T10:00:00Z'),
                lambda f:f['release'].update(size=99999),
                lambda f:f['release']['patches'][0].update(name='../entry'),
                lambda f:f['release']['patches'][0].update(fromVersionCode=10114),
                lambda f:f['release']['patches'][0].update(fromSize=True),
                lambda f:f['release']['patches'][0].update(sha256=f['release']['sha256']),
                lambda f:f['release']['patches'].extend(f['release']['patches']),
                lambda f:f['plugins'][0].update(id='demo/name'),
                lambda f:f['plugins'][0].update(kind='user'),
                lambda f:f['plugins'][0].update(category='voice'),
                lambda f:f['plugins'][0].update(install='no'),
                lambda f:f['plugins'].append(f['plugins'][0]),
                lambda f:f['notices'][0].update(title='<b>html</b>'),
                lambda f:f['notices'][0].update(body='https://example.invalid')
            ):
                invalid=fixture()
                changes(invalid)
                attempt(422,1,TRIAL_SIGNER,raw(invalid))
            assert get()==c
            print('PASS read-only authenticated catalog, strict trial pin, complete patch metadata and fixture-only limits')
            def edit(title):
                try:
                    return catalog.publish(vault,1,TRIAL_SIGNER,raw(fixture(title=title)))
                except Problem as err:
                    return err.status
            with ThreadPoolExecutor(max_workers=2) as pool:
                assert sorted(pool.map(edit,['甲','乙']))==[2,409]
            assert get()['generation']==2 and get()['sha256']!=c['sha256']
            with vault.connection(True) as db:
                db.execute("UPDATE catalog_history SET content=x'00' WHERE generation=2")
            get(status=409)
            attempt(409,2,TRIAL_SIGNER,raw(first))
            assert catalog.publish(vault,2,TRIAL_SIGNER,rollback=1)==3
            assert get()['sha256']==c['sha256'] and get()['generation']==3
            for current in (3,4,5):
                catalog.publish(vault,current,TRIAL_SIGNER,raw(first))
            attempt(404,6,TRIAL_SIGNER,rollback=1)
            with vault.connection() as db:
                assert db.execute('SELECT COUNT(*) FROM catalog_history').fetchone()[0]==4
            print('PASS concurrent publish, damaged generation refused, explicit rollback, four-generation retention')
            route='/v1/reminder'
            def make(who=t,status=200,**extra):
                data={'kind':'cards','confirmed':True,**extra}
                return expect(request(port,'POST',route,who,data),status)
            def end(who,task,action,status=200):
                return expect(request(port,'PUT',route,who,dict(id=task['id'],action=action)),status)
            get(None,route,401)
            make(status=409)
            expect(request(port,'PUT','/v1/cards',t,sample(),0),200)
            for extra in (dict(confirmed=False),dict(confirmed=1),dict(kind='click'),dict(text='any'),dict(device='no')):
                make(status=400,**extra)
            task=make()
            assert set(task)=={'id','kind','expiresAt'} and task['expiresAt']==now[0]+300
            assert get(b,route)==task and get(y,route)=={'empty':True}
            end(y,task,'seen',409)
            end(b,task,'execute',400)
            make(status=409)
            end(t,task,'cancel')
            assert get(b,route)=={'empty':True}
            end(t,task,'cancel',409)
            task=make()
            now[0]+=299
            assert get(t,route)==task
            now[0]+=1
            assert get(t,route)=={'empty':True}
            end(t,task,'seen',409)
            expect(request(port,'PUT','/v1/profile',t,dict(theme='auto',currency='USD',textModel='minimax-m4'),0),200)
            end(b,make(kind='profile'),'seen')
            assert get(t,route)=={'empty':True} and vault.users()['online']==0
            vault.revoke(account['account'])
            get(b,route,401)
            get(t,status=401)
            print('PASS same-account opt-in inbox only, no device actions, cross-account isolation, 300s expiry, cancel, seen and revoke')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--example',type=Path,help='Write a new synthetic fixture and exit')
    args=parser.parse_args()
    if args.example:
        with args.example.open('xb') as stream:
            stream.write(raw(fixture()))
    else:
        integration()
