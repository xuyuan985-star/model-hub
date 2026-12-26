"""Opt-in and preference flows through the shared settings and game entry points."""
import argparse
import json
from pathlib import Path
import runpy
import secrets
import tempfile
from playwright.sync_api import sync_playwright

shared = runpy.run_path(str(Path(__file__).with_name('test-card-cloud.py')))
Client, Vault, running = (shared[k] for k in ('Client','Vault','running'))
from smoke_private import test_user
from smoke import request,expect


def settings(c):
    pg = c.pg
    pg.tap('[data-tab=mine]')
    pg.tap('#mineAccount')
    c.idle()


def signup(c, who, invite, consent=False):
    c.op('signUp')
    pg = c.pg
    assert not pg.locator('#cardBackup,[name=stats]').count()
    assert not pg.is_checked('[name=terms]')
    if not consent:
        c.photo('01-register')
        pg.tap('[data-rg-terms]')
        assert '5 分钟' in pg.inner_text('.registration-page article')
        c.photo('02-policy')
        assert pg.evaluate('window.__onBack()')
    assert not pg.is_checked('[name=terms]')
    c.register(who,invite)
    if consent:
        c.op('privacy')
        c.op('privacyOn')
    assert pg.locator('.cs-account b').inner_text() == who['account']
    assert not pg.locator('#cardBackup [name=password]').count()


def check(browser, v, port, target):
    a, b = Client(browser,port,target,7), Client(browser,port,target,19,True)
    x,y=test_user(),test_user()
    pg = a.pg
    pg.tap('[data-tab=mine]')
    pg.tap('#minePrice')
    pg.tap('#pf_cur [data-pv="CNY"]')
    assert pg.is_visible('#pf_cur [data-pv="CNY"][aria-pressed=true]')
    pg.tap('#sheet #cl')
    pg.wait_for_selector('#sheet',state='hidden')
    pg.tap('#mineTheme')
    pg.locator('.ld-sheet').get_by_text('深色',exact=True).tap()
    pg.wait_for_selector('.lopt-label',state='hidden')
    pg.tap('[data-tab=chat]')
    pg.tap('.ch-ttl')
    pg.tap('[data-chpv="glm-5.4"]')
    pg.tap('.ch-sub [data-chact=close]')
    assert pg.evaluate('Chat.state().model') == 'glm-5.4'
    pg.evaluate("Core.saveSettings({privateSentinel:'never-send-this',customMirror:'https://example.invalid/test',favorites:['custom']})")
    settings(a)
    signup(a, x, v.issue())
    a.photo('03-private-default')
    assert a.calls == ['register'] and v.users()['online']==0
    a.op('profile')
    assert a.calls[-1]=='profileMeta'
    a.op('profileFirst')
    a.status('已备份')
    doc=json.loads(v.read(a.token,True,'profile')['payload'])
    assert doc == dict(theme='dark',currency='CNY',textModel='glm-5.4')
    assert v.read(a.token,False)['revision']==0
    print('PASS settings, model selector, registration separate from opt-in; exact three-field manual upload and no session data')

    settings(b)
    b.login(x)
    assert 'pulse' not in a.calls+b.calls
    b.op('profile')
    old=b.pg.evaluate('[Core.settings.theme,Core.settings.currency,Chat.state().model]')
    old_game=b.save()['level']
    for fault in ('damage','wrong_format'):
        b.mode=fault
        b.op('profilePreview')
        assert not b.pg.locator('[data-card-op=profileRestore]').count()
        assert b.pg.evaluate('[Core.settings.theme,Core.settings.currency,Chat.state().model]')==old
        b.op('profileRefresh')
    b.mode=''
    b.op('profilePreview')
    b.photo('04-profile-preview')
    b.op('profileRestore')
    b.op('profileCancel')
    assert b.pg.evaluate('[Core.settings.theme,Core.settings.currency,Chat.state().model]')==old
    b.op('profileRestore')
    b.pg.evaluate('window.failPreference=true')
    b.op('profileCommit')
    b.status('写入失败')
    assert b.pg.evaluate('[Core.settings.theme,Core.settings.currency,Chat.state().model]')==old
    b.pg.evaluate('window.failPreference=false')
    b.op('profileRefresh')
    b.op('profilePreview')
    b.op('profileRestore')
    b.photo('05-restore-confirm')
    b.op('profileCommit')
    b.status('已恢复')
    assert b.pg.evaluate('[document.documentElement.dataset.theme,Core.settings.currency,Chat.state().model]')==['dark','CNY','glm-5.4']
    b.photo('06-restored')
    assert b.save()['level']==old_game
    assert b.pg.evaluate('window.__onBack()') and not b.pg.locator('#cardBackup').count()
    b.pg.reload(wait_until='networkidle')
    assert b.pg.evaluate('[document.documentElement.dataset.theme,Core.settings.currency,Chat.state().model]')==['dark','CNY','glm-5.4']
    b.mode='offline'
    settings(b)
    b.op('profilePrevious')
    b.op('profileRestore')
    b.op('profileCommit')
    assert b.pg.evaluate('[Core.settings.theme,Core.settings.currency,Chat.state().model]')==old
    assert b.save()['level']==old_game
    print('PASS profile preview, cancel, digest and schema rejection, failed write rollback, explicit restore, restart, offline undo')

    a.op('privacy')
    assert 'pulse' not in a.calls+b.calls
    a.op('privacyOn')
    pg.wait_for_timeout(300)
    assert v.users()['online']==1 and a.calls.count('pulse')==1
    a.photo('07-consented')
    pg.evaluate("window.testInBackground=true;__privateForeground(false);window.dispatchEvent(new Event('online'))")
    pg.wait_for_timeout(300)
    assert a.calls.count('pulse')==1
    pg.evaluate("window.testInBackground=false;__privateForeground(true)")
    pg.wait_for_timeout(300)
    assert a.calls.count('pulse')==2
    a.mode='offline'
    a.op('privacyOff')
    a.status('本机已停发')
    a.photo('08-revoked-offline')
    pg.evaluate("__privateForeground(false);__privateForeground(true)")
    pg.wait_for_timeout(100)
    assert a.calls.count('pulse')==2
    pg.reload(wait_until='networkidle')
    a.mode=''
    settings(a)
    a.login(x)
    assert a.calls[-2:]==['login','withdraw'],a.calls
    assert not v.stats(a.token)['granted'] and v.users()['online']==0
    assert a.calls.count('pulse')==2
    a.op('logout')
    print('PASS consent required, foreground-only, immediate local stop offline, reconnect withdrawal before any further heartbeat')
    b.mode=''
    b.login(x)
    b.op('profile')
    b.op('profilePreview')
    rev=v.read(b.token,False,'profile')['revision']
    v.put(b.token,rev,json.dumps(doc).encode(),'profile')
    b.op('profileRestore')
    b.op('profileCommit')
    b.status('新版本')
    assert b.pg.evaluate('[Core.settings.theme,Core.settings.currency,Chat.state().model]')==old
    b.op('logout')
    assert b.pg.evaluate('window.__onBack()')
    b.enter()
    signup(b,y,v.issue(),True)
    b.pg.wait_for_timeout(250)
    assert v.users()['online']==1 and b.calls.count('pulse')==1
    b.op('privacy')
    b.op('privacyOff')
    b.status('已撤回')
    assert v.users()['online']==0
    b.op('privacyOn')
    b.pg.wait_for_timeout(250)
    assert v.users()['online']==1
    b.mode='offline'
    b.op('privacyOff')
    b.status('本机已停发')
    assert b.pg.locator('.cs-status[data-failed]').count()==1
    b.pg.evaluate('__privateForeground(false)')
    b.mode=''
    b.pg.evaluate('__privateForeground(true)')
    b.pg.wait_for_function("document.querySelector('.cs-status').textContent.includes('已同步撤回')")
    assert not b.pg.locator('.cs-status[data-failed]').count()
    assert '待同步撤回' not in b.pg.inner_text('#cardBackup')
    assert v.users()['online']==0
    b.photo('09-foreground-resync')
    b.op('logout')
    for c in [a,b]:
        stored=c.pg.evaluate('JSON.stringify(localStorage)')
        assert all(u['password'] not in stored for u in [x,y])
        c.close()
    print('PASS stale preference revision denied, game signup then separate opt-in and immediate online withdrawal')


if __name__ == '__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--out',type=Path)
    args=p.parse_args()
    if args.out:
        args.out.mkdir(exist_ok=True,parents=True)
    with tempfile.TemporaryDirectory(prefix='lingda-preferences-') as td, sync_playwright() as pw:
        vault=Vault(Path(td)/'vault.db')
        vault.init()
        with running(vault) as p:
            browser=pw.chromium.launch()
            try:
                check(browser,vault,p,args.out)
            finally:
                browser.close()
