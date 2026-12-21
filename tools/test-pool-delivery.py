"""My -> public API -> approval -> model picker -> real AccountClient over loopback TLS."""
import argparse
import json
import os
from pathlib import Path
import runpy
import secrets
import subprocess
import tempfile

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
login = runpy.run_path(str(ROOT/'tools/test-account-login.py'))
from account_server import AccountVault, running_accounts, CAPABILITIES
from lab_tls import issue_local_cert, PRIVATE
from server import tls_context


def exercise(browser, rpc, vault, calls, secret, url, invite):
    errors = []
    def bridge(op, raw):
        result = rpc(op, raw)
        assert secret not in str(result) and 'credential' not in str(result)
        return result
    page = browser.new_page(viewport=dict(width=390, height=844), is_mobile=True, has_touch=True,
                            reduced_motion='reduce')
    page.set_default_timeout(7000)
    page.on('pageerror', lambda e:errors.append(str(e)))
    page.route('**/*', login['offline']['local_only'])
    page.expose_function('accountRpc', bridge)
    page.add_init_script(login['offline']['SHIM'] + 'window.scope='+json.dumps(rpc('roomSession')['scope'])+';'+"""
        Native.info=()=>JSON.stringify({packageName:'app.modelhub'});
        Native.trialBuild=()=>false;
        Native.accountConfigured=()=>true;
        Native.accountSaved=()=>!!scope;
        Native.roomSession=()=>scope;
        window.ops=[];
        Native.accountRequest=(id,op,raw)=>{
          ops.push(op);
          accountRpc(op,raw).then(r=>{
            if(!r.saved)window.scope='';
            delete r.saved;
            __accountDone(id,JSON.stringify(r));
          });
          return true;
        };
    """)
    name, route = ('alpha','xp') if invite else ('bravo','promo')
    def sheet():
        page.goto('https://app.test/web/index.html', wait_until='networkidle')
        page.evaluate('xp=>{RewardCenter.claimedXp=()=>xp}',15 if invite else 0)
        page.tap('[data-tab=mine]')
        page.tap('#minePublicPool')
    def status(text):
        page.locator('#ldPoolStatus').filter(has_text=text).wait_for()
    sheet()
    apply='#ldPoolApply' if invite else '#ldPoolApplyPromo'
    page.locator(apply+':enabled').wait_for()
    if not invite:
        assert not page.locator('#ldPoolApply').count()
    page.locator(apply).evaluate('e=>{e.click();e.click()}')
    status('待审核')
    assert vault.pool_pending() == [(name,route)]
    assert page.evaluate("ops.filter(x=>x==='poolApply').length") == 1
    assert not calls
    vault.approve_pool(name, route, url, 'pool-chat', secret, 1)
    page.tap('#ldPoolRefresh')
    status('已发放')
    page.tap('#ldPoolUse')
    pool = page.locator('[data-chpick=assigned][data-chpv=pool]')
    assert '公益 API' in pool.inner_text() and 'pool-chat' in pool.inner_text()
    regular=page.locator('[data-chpick=assigned][data-chpv=text]')
    if invite:
        assert 'invite-chat' in regular.inner_text()
    else:
        assert not regular.count()
    assert not calls
    pool.tap()
    assert page.evaluate("AccountRoutes.route('text').model") == 'pool-chat'
    assert page.evaluate("!!AccountRoutes.phone().error && !AccountRoutes.route('image')")
    def chat(text):
        page.fill('.ch-input textarea',text)
        page.tap('.ch-action')
        page.wait_for_function('!Chat._internal.isBusy()')
    chat('Hello from public pool')
    assert 'TEST_LOCK_OK' in page.locator('.ch-msg.ch-a').last.inner_text()
    assert len(calls)==1 and calls[0][0]=='/v1/chat/completions' and calls[0][1]
    assert calls[0][2]['model']=='pool-chat' and not calls[0][2].get('tools')
    assert secret not in page.evaluate('JSON.stringify([document.body.innerText,localStorage,sessionStorage])')
    print('PASS', route, 'approval, refresh, picker, native-only credential and local chat, invite present:', invite)
    vault.revoke_pool(name)
    chat('Stop on revoke')
    assert len(calls)==1 and page.evaluate('!AccountRoutes.capture()')
    sheet()
    status('撤销')
    assert not page.locator('#ldPoolUse:visible').count()
    CAPABILITIES.pop('publicPool')
    try:
        sheet()
        status('暂不支持')
        assert not page.locator('#ldPoolApply:enabled').count()
    finally:
        CAPABILITIES['publicPool']=1
    assert not errors,errors
    page.close()
    assert rpc('poolApply', json.dumps(dict(route='xp',scope='stale')))['error']=='account_changed'
    assert rpc('logout')['ok']
    assert rpc('poolApply', json.dumps(dict(route='xp',scope='stale')))['error']=='session_expired'
    if not invite:
        page = browser.new_page(viewport=dict(width=390,height=844),is_mobile=True,has_touch=True)
        page.route('**/*',login['offline']['local_only'])
        page.add_init_script(login['offline']['SHIM']+'Native.accountConfigured=()=>true;Native.accountSaved=()=>false;')
        sheet()
        page.tap('#ldPoolLogin')
        page.locator('.rg-login').wait_for()
        page.close()
    print('PASS revoked grant stops before inference, no fallback, old server, stale login, logout')


def test(args, work):
    src=ROOT/'android/src/app/modelhub'
    cp=os.pathsep.join(str(x) for x in [work,args.json_jar,*args.reader.glob('*.jar')])
    subprocess.run(['javac','--release','8','-encoding','UTF-8','-d',work,'-cp',cp,
                    src/'phone/core/PhoneJson.java',src/'phone/core/PhoneToolCatalog.java',
                    src/'AssignedPhone.java',src/'AccountClient.java',ROOT/'tools/AccountClientTest.java'],check=True)
    vault=AccountVault(work/'auth.db')
    vault.init()
    cert=issue_local_cert(work)
    tls=tls_context(cert,work/PRIVATE)
    with running_accounts(vault,tls=tls) as port, login['driver'](cp,work,port,cert) as rpc, sync_playwright() as pw:
        browser=pw.chromium.launch()
        for name, invite in (('alpha',True),('bravo',False)):
            with login['upstream'](vault,tls) as (calls,secret,url):
                vault.configure(url,'invite-chat',secrets.token_urlsafe(32),1)
                data=dict(account=name,nickname=name,password=secrets.token_urlsafe(20),
                          termsVersion='account-v1',invite=vault.issue() if invite else '')
                assert rpc('register',json.dumps(data))['ok']
                exercise(browser,rpc,vault,calls,secret,url,invite)
        browser.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reader',type=Path,required=True)
    parser.add_argument('--json-jar',type=Path,required=True)
    with tempfile.TemporaryDirectory() as tmp:
        test(parser.parse_args(),Path(tmp))
