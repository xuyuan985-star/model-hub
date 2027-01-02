"""My -> public API -> XP or promotion -> external client and in-app chat over loopback TLS."""
import argparse
from http.client import HTTPSConnection
import ssl
from urllib.parse import urlsplit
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


def exercise(browser, rpc, vault, calls, secret, url, invite, cert, out):
    errors = []
    def bridge(op, raw):
        assert op in ('status','poolApply','poolUrl','poolCopy','assignedText','poolModels')
        result = rpc(op, raw)
        assert secret not in str(result) and 'credential' not in str(result)
        return result
    page = browser.new_page(viewport=dict(width=390, height=844), is_mobile=True, has_touch=True,
                            reduced_motion='reduce')
    page.set_default_timeout(7000)
    page.set_default_navigation_timeout(35000)
    page.on('pageerror', lambda e:errors.append(str(e)))
    page.route('**/*', login['offline']['local_only'])
    page.expose_function('accountRpc', bridge)
    scope=rpc('roomSession')['scope']
    rewards=dict(version=1,progress={'pack.first':1},claimed={'pack.first':1761000000000} if invite else {})
    # Both clients read the same temporary reward file. No synthetic XP function.
    rpc('testRewards',json.dumps(rewards))
    page.add_init_script(login['offline']['SHIM'] + 'window.scope='+json.dumps(scope)+';'+
        "Native.writeFile('app-rewards.json',"+json.dumps(json.dumps(rewards))+");"+"""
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
        page.tap('[data-tab=mine]')
        page.tap('#minePublicPool')
    def status(text):
        page.locator('#ldPoolStatus').filter(has_text=text).wait_for()
    def ready():
        page.locator('#ldPoolCopykey').wait_for()
        assert page.locator('#ldPoolActions button').all_text_contents()==['复制','复制','刷新']
        assert page.locator('#ldPoolActions input').count()==2
        assert not page.locator('#ldPoolEligibility').is_visible()
        assert page.locator('#ldPoolValuebase').input_value()==url
        assert set(page.locator('#ldPoolValuekey').input_value())=={'•'}
        assert page.locator('#ldPoolActions .pool-box').evaluate_all('''rows=>rows.length===2 && rows.every(row=>{
          const [field,copy]=row.children, a=field.getBoundingClientRect(),b=copy.getBoundingClientRect();
          return field.readOnly && a.width>0 && b.width>=44 && b.height>=44 && a.right<=b.left+1 &&
                 Math.abs(a.top-b.top)<2 && b.right<=row.getBoundingClientRect().right+1;
        })''')
    if invite:
        sheet()
        page.locator('#ldPoolApplyXp').wait_for()
        assert page.evaluate("!ops.includes('poolApply') && !AccountRoutes.active()")
        page.tap('#ldPoolApplyXp')
        status('暂时没有可发放')
        assert not page.locator('#ldPoolCopykey').count()
        vault.stock_pool(url,'pool-chat',secret,1)
        page.tap('#ldPoolRefresh')
        page.locator('#ldPoolApplyXp').wait_for()
        assert page.evaluate("ops.filter(x=>x==='poolApply').length") == 1
        page.tap('#ldPoolApplyXp')
        ready()
        assert page.evaluate('RewardCenter.claimedXp()')==15 and not vault.pool_pending()
    else:
        sheet()
        assert page.evaluate('RewardCenter.claimedXp()')==0
        assert rpc('poolApply',json.dumps(dict(route='xp',scope=scope)))['error']=='xp_required'
        page.locator('#ldPoolApplyPromo').evaluate('e=>{e.click();e.click()}')
        status('待审核')
        assert vault.pool_pending() == [(name,route)]
        vault.approve_pool(name,route,url,'pool-chat',secret,1)
    assert page.evaluate("ops.filter(x=>x==='poolApply').length") == (2 if invite else 1)
    assert not calls
    page.tap('#ldPoolRefresh')
    ready()
    assert page.evaluate("ops.filter(x=>x==='poolApply').length") == (2 if invite else 1)
    assert not page.locator('#ldPoolActions').evaluate('el=>el.scrollWidth>el.clientWidth+1')
    if out:page.screenshot(path=out/(route+'-ready.png'))
    values={}
    for field,label in [('key','API Key'),('base','固定 URL')]:
        page.get_by_role('button',name='复制 '+label,exact=True).tap()
        page.locator('#ldPoolCopyStatus').filter(has_text='已复制 '+label).wait_for()
        values[field]=rpc('testPaste')['text']
    assert values==dict(base=url,key=secret)
    assert secret not in page.evaluate('JSON.stringify([document.body.innerHTML,localStorage,sessionStorage])')
    # A separate HTTP client uses both copied fields and its configured model.
    target=urlsplit(values['base'])
    assert target.scheme=='https' and target.hostname=='127.0.0.1'
    client=HTTPSConnection(target.hostname,target.port,timeout=5,context=ssl.create_default_context(cafile=str(cert)))
    try:
        payload=dict(model='pool-chat',messages=[dict(role='user',content='External client')],stream=False)
        client.request('POST',target.path+'/chat/completions',json.dumps(payload),
                       {'Authorization':'Bearer '+values['key'],'Content-Type':'application/json'})
        response=client.getresponse()
        assert response.status==200 and json.loads(response.read())['choices'][0]['message']['content']=='TEST_LOCK_OK'
        assert calls==[('/v1/chat/completions',True,payload)]
    finally:
        client.close()
    calls.clear()
    print('PASS',route,'two inline copy controls, masked key and exact URL consumed by local HTTPS client')
    binding=rpc('status')['access']['pool']['binding']
    copy=dict(binding=binding,field='key',scope=scope)
    assert rpc('poolCopy',json.dumps(dict(copy,field='invalid')))['error']=='incompatible'
    assert rpc('poolCopy',json.dumps(dict(copy,scope='old')))['error']=='account_changed'
    assert rpc('poolCopy',json.dumps(dict(copy,binding='0'*32)))['error']=='assignment_expired'
    assert rpc('poolCopy',json.dumps(dict(copy,field='model')))['error']=='incompatible'
    assert rpc('poolUrl',json.dumps(dict(scope='old',binding=binding)))['error']=='account_changed'
    assert rpc('poolUrl',json.dumps(dict(scope=scope,binding='0'*32)))['error']=='assignment_expired'
    assert rpc('testPaste')['text']==url
    page.tap('#ldPoolClose')
    page.tap('[data-tab=chat]')
    page.tap('.ch-ttl')
    pool = page.locator('[data-chpick=assigned][data-chpv=pool]')
    assert '公益 API' in pool.locator('..').inner_text()
    assert pool.inner_text().startswith('pool-chat') and '公益 API' not in pool.inner_text()
    regular=page.locator('[data-chpick=assigned][data-chpv=text]')
    if invite:
        assert 'invite-chat' in regular.inner_text()
    else:
        assert not regular.count()
    assert not calls
    pool.tap()
    assert page.evaluate("AccountRoutes.route('text').model") == 'pool-chat'
    assert page.evaluate("!!AccountRoutes.phone().error && !AccountRoutes.route('image')")
    grants=page.evaluate("ops.filter(x=>x==='poolApply').length")
    login['verify_cross_scope'](page,calls,True,out)
    def chat(text):
        page.fill('.ch-input textarea',text)
        page.tap('.ch-action')
        page.wait_for_function('!Chat._internal.isBusy()')
    chat('Hello from public pool')
    assert 'TEST_LOCK_OK' in page.locator('.ch-msg.ch-a').last.inner_text()
    assert len(calls)==1 and calls[0][0]=='/v1/chat/completions' and calls[0][1]
    assert calls[0][2]['model']=='pool-chat' and not calls[0][2].get('tools')
    assert secret not in page.evaluate('JSON.stringify([document.body.innerText,localStorage,sessionStorage])')
    print('PASS',route,'refresh, model picker, credential absent from WebView, in-app chat, invite present:',invite)
    edit=page.locator('.ch-msg.ch-a').last.locator('[data-chretry]')
    assert '编辑重发' in edit.inner_text()
    page.fill('.ch-input textarea','Keep this draft')
    edit.tap()
    assert page.input_value('.ch-input textarea')=='Keep this draft'
    page.fill('.ch-input textarea','')
    edit.tap()
    assert page.input_value('.ch-input textarea')=='Hello from public pool'
    assert len(calls)==1 and not page.evaluate('Chat._internal.isBusy()')
    page.fill('.ch-input textarea','')
    page.wait_for_timeout(6200)
    chat('First message after provider idle timeout')
    assert 'TEST_LOCK_OK' in page.locator('.ch-msg.ch-a').last.inner_text()
    assert len(calls)==2 and calls[-1][1] and calls[-1][2]['model']=='pool-chat'
    assert calls[-1][2]['messages'][-1]['content']=='First message after provider idle timeout'
    print('PASS',route,'fresh pool connection after idle timeout, one POST')
    page.tap('.ch-ttl')
    page.locator('[data-chpick=poolModels]').tap()
    page.locator('[data-pool-model="pool-alt"]').wait_for()
    assert page.locator('[data-pool-model]').count()==2
    assert page.evaluate("AccountRoutes.route('text').model")=='pool-chat'
    assert 'sk-hidden' not in page.inner_text('body')
    page.tap('[data-pool-model="pool-alt"]')
    assert page.evaluate("AccountRoutes.label()")=='pool-alt'
    chat('Try the listed alternative')
    assert calls[-1][2]['model']=='pool-alt' and len(calls)==3
    assert [m['role'] for m in calls[-1][2]['messages']]==['system','user']
    denied=rpc('assignedText',json.dumps(dict(binding=binding,kind='text',requestId='ineligible-123',
        model='not-granted',tool='',pool=True,messages=[dict(role='user',content='blocked')])))
    assert denied.get('error')=='provider_denied' and len(calls)==3
    print('PASS explicit authenticated /models, no key in web, no context carry-over, denied unlisted model')
    vault.revoke_pool(name)
    assert rpc('poolCopy',json.dumps(copy))['error']=='assignment_expired'
    assert rpc('testPaste')['text']==url
    chat('Stop on revoke')
    assert len(calls)==3 and page.evaluate('!AccountRoutes.capture()')
    assert not page.evaluate("personalCalls") and page.evaluate("ops.filter(x=>x==='poolApply').length")==grants
    assert not page.locator('.ch-msg.ch-a [data-chretry]').count()
    print('PASS edit assigned text only on same grant, preserve draft, no replay, blocked on revoke')
    sheet()
    status('撤销')
    assert not page.locator('#ldPoolCopybase:visible,#ldPoolCopykey:visible').count()
    CAPABILITIES.pop('publicPool')
    try:
        sheet()
        status('暂不支持')
        assert not page.locator('#ldPoolApplyPromo:enabled,#ldPoolCopykey:enabled').count()
    finally:
        CAPABILITIES['publicPool']=1
    assert not errors,errors
    page.close()
    assert rpc('poolApply', json.dumps(dict(route='xp',scope='stale')))['error']=='account_changed'
    assert rpc('logout')['ok']
    assert rpc('poolCopy',json.dumps(copy))['error']=='session_expired'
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
                exercise(browser,rpc,vault,calls,secret,url,invite,cert,args.out)
        browser.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reader',type=Path,required=True)
    parser.add_argument('--json-jar',type=Path,required=True)
    parser.add_argument('--out',type=Path)
    args=parser.parse_args()
    if args.out:args.out.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        test(args,Path(tmp))
