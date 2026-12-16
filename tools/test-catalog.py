"""Card-lab entry points, real HTTP against temporary SQLite; Native transport simulated in Chromium."""
import argparse
import json
from pathlib import Path
import runpy
import tempfile

from playwright.sync_api import sync_playwright

acct=runpy.run_path(str(Path(__file__).with_name('test-private-account.py')))
Client,settings,Vault,running=(acct[k] for k in ('Client','settings','Vault','running'))
from smoke_private import test_user
from smoke_catalog import fixture, raw, TRIAL_SIGNER
from catalog import publish


def check(browser,v,port,out,release):
    user=test_user()
    v.add(**user)
    a,b=Client(browser,port,out,7),Client(browser,port,out,19,True)
    def inbox(c):
        if not c.pg.locator('.cs-feed details[open]').count():
            c.pg.tap('.cs-feed details summary')
    def feed(c,phrase):
        assert phrase in c.pg.inner_text('.cs-feed'), (phrase,c.pg.inner_text('.cs-status'))
    a.enter()
    a.login(user)
    a.op('first')
    a.op('feed')
    a.status('暂未提供')
    doc=fixture(release)
    publish(v,0,TRIAL_SIGNER,raw(doc))
    a.op('feedLoad')
    feed(a,'私有目录试用')
    assert not a.pg.locator('.cs-feed a,.cs-feed img,.cs-feed script,.cs-feed video').count()
    a.pg.locator('.cs-panel').evaluate('e=>e.scrollTop=0')
    a.photo('feed-01-overview')
    settings(b)
    b.login(user)
    b.op('feed')
    feed(b,'第 1 版')
    b.pg.locator('.cs-panel').evaluate('e=>e.scrollTop=0')
    b.photo('feed-02-narrow')
    q=b.pg.locator('[data-feed=q]')
    kind=b.pg.locator('[data-feed=type]')
    category=b.pg.locator('[data-feed=category]')
    section=b.pg.locator('[data-feed-results]')
    kind.select_option('work')
    assert '精读' not in section.inner_text()
    category.select_option('voice')
    assert '语音笔记' in section.inner_text() and '任务清单' not in section.inner_text()
    q.fill('待办')
    assert '暂无匹配' in section.inner_text()
    b.photo('feed-03-empty')
    category.select_option('tasks')
    assert '任务清单' in section.inner_text()
    q.fill('')
    kind.select_option('app')
    assert '精读' in section.inner_text() and category.input_value()==''
    assert '语音笔记' not in section.inner_text()
    b.photo('feed-04-filter')
    print('PASS game and settings routes, empty, 320px dark with reduced motion, preview-only search and groups')
    publish(v,1,TRIAL_SIGNER,raw(fixture(release,'第二版公告')))
    a.op('feedLoad')
    feed(a,'第二版公告')
    for fault in ('damage','wrong_signer','old_generation','offline'):
        a.mode=fault
        a.op('feedLoad')
        feed(a,'本机缓存')
        feed(a,'第二版公告')
        assert not a.pg.locator('.cs-feed a,.cs-feed img,.cs-feed script,.cs-feed video').count()
    a.photo('feed-05-offline')
    key='pilot-catalog.json'
    cache=a.save(key)
    assert len(cache)==2
    assert all(s not in json.dumps(cache) for s in [user['account'],user['password'],a.token])
    a.pg.evaluate("""key=>{const c=Core.store.get(key);c[0].generation=999;Core.store.set(key,c)}""",key)
    a.op('feedLoad')
    feed(a,'私有目录试用')
    feed(a,'离线')
    a.photo('feed-06-recovered')
    a.mode=''
    a.op('feedLoad')
    feed(a,'第二版公告')
    assert publish(v,2,TRIAL_SIGNER,rollback=1)==3
    a.op('feedLoad')
    feed(a,'第 3 版')
    feed(a,'私有目录试用')
    print('PASS bad signer with recomputed digest, bad digest, replay, offline, broken current cache, server rollback')
    inbox(a)
    a.op('feedPrefs')
    a.op('feedCreate')
    a.status('先在对应页面')
    inbox(a)
    a.op('feedCards')
    a.op('feedBack')
    assert a.calls.count('remind')==1
    inbox(a)
    a.op('feedCards')
    a.photo('feed-07-ask')
    a.op('feedCreate')
    a.status('已创建')
    inbox(b)
    b.op('feedCheck')
    feed(b,'待查看 · 抽卡存档')
    b.pg.locator('[data-card-op=feedSeen]').scroll_into_view_if_needed()
    b.photo('feed-08-received')
    b.op('feedSeen')
    a.op('feedCheck')
    feed(a,'暂无待查看')
    a.op('feedCards')
    a.op('feedCreate')
    a.op('feedCancel')
    a.status('已撤销')
    assert v.users()['online']==0 and 'pulse' not in a.calls+b.calls
    assert not any(k in a.calls+b.calls for k in ('read','profileRead'))
    assert b.save()['level']==19
    v.revoke(user['account'])
    b.op('feedLoad')
    b.status('已过期')
    assert not b.pg.locator('.cs-feed').count()
    for c in (a,b):
        c.close()
    print('PASS explicit create only, missing backup, cancel, recipient acknowledgement, no restore, no heartbeat, logout on revoke')


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--out',type=Path)
    p.add_argument('--local-manifest',type=Path)
    args=p.parse_args()
    if args.out:
        args.out.mkdir(exist_ok=True,parents=True)
    release=json.loads(args.local_manifest.read_bytes()) if args.local_manifest else None
    with tempfile.TemporaryDirectory(prefix='lingda-catalog-') as tmp, sync_playwright() as pw:
        vault=Vault(Path(tmp)/'vault.db')
        vault.init()
        with running(vault) as test_port:
            browser=pw.chromium.launch()
            try:
                check(browser,vault,test_port,args.out,release)
            finally:
                browser.close()
