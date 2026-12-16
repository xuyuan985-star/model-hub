"""Chromium -> real AccountClient on JVM -> HTTPS -> real SQLite. No device state or live origin."""
import argparse
import contextlib
import json
import os
from pathlib import Path
import runpy
import secrets
import subprocess
import sys
import tempfile
from urllib.parse import urlparse, unquote
import zipfile

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'card_service'))
from account_server import AccountVault, running_accounts
from lab_tls import issue_local_cert, PRIVATE
from server import tls_context, running
from storage import Vault

offline = runpy.run_path(str(ROOT/'tools/test-offline.py'))
validate = runpy.run_path(str(ROOT/'tools/stage-account.py'))['validate']


@contextlib.contextmanager
def driver(cp, work, port, cert=None):
    command = ['java','-cp',cp,'app.modelhub.AccountClientTest',str(port)]
    if cert:
        command.extend([str(cert),str(work/'test.jks')])
    with subprocess.Popen(command,stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                          encoding='utf8',text=True) as process:
        def invoke(op,raw='{}'):
            process.stdin.write(json.dumps(dict(op=op,raw=raw))+'\n')
            process.stdin.flush()
            line = process.stdout.readline()
            assert line, 'JVM ended before returning a response'
            value=json.loads(line)
            assert not (set(value)-{'ok','saved','account','nickname','expiresAt','error','expired','localOnly'})
            return value
        try:
            yield invoke
        finally:
            process.stdin.close()
            assert process.wait(timeout=8)==0


def check_form(browser, serve, client, vault, out):
    page = browser.new_page(viewport=dict(width=360,height=760),is_mobile=True,has_touch=True)
    page.set_default_timeout(8000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.expose_function('accountRpc',client)
    page.add_init_script(offline['SHIM']+"""
        Native.info=()=>JSON.stringify({packageName:'app.modelhub'});
        Native.trialBuild=()=>false;
        Native.accountConfigured=()=>true;
        window.ops=[];
        let has=false;
        Native.accountSaved=()=>has;
        Native.accountRequest=(id,op,raw)=>{
          ops.push(op);
          accountRpc(op,raw).then(r=>{has=r.saved;delete r.saved;__accountDone(id,JSON.stringify(r));});
          return true;
        };
    """)
    page.goto('https://app.test/web/index.html',wait_until='networkidle')
    page.tap('[data-tab=mine]')
    assert page.evaluate('ops.length===0')
    page.tap('#mineAccount')
    page.wait_for_selector('.rg-login input[name=account]:enabled')
    if out: page.screenshot(path=out/'login.png')
    page.tap('[data-card-op=signUp]')
    page.tap('[data-rg-terms]')
    assert 'account-v1' in page.inner_text('article') and '不会开启' in page.inner_text('article')
    assert page.evaluate('__onBack()')
    if out: page.screenshot(path=out/'register.png')
    who='sample77'
    password=secrets.token_urlsafe(18)
    invite=vault.issue()
    for field,value in dict(account=who,nickname='小满 <雨>',password=password,invite=invite).items():
        page.fill('.registration-page [name='+field+']',value)
    page.tap('[data-register]')
    assert '同意' in page.inner_text('#rg-err-terms') and page.evaluate('ops.join()')=='status'
    page.check('[name=terms]')
    page.locator('main form').evaluate('f=>{f.requestSubmit(); f.requestSubmit()}')
    page.wait_for_selector('.rg-profile:visible')
    assert page.evaluate('ops.join()')=='status,register'
    assert page.inner_text('.rg-profile b')=='小满 <雨>'
    assert not page.locator('.rg-profile b *').count()
    assert not page.locator('main [name=invite]').count() and not page.input_value('main [name=password]')
    if out: page.screenshot(path=out/'signed-in.png')
    assert client('restart')['account']==who
    page.tap('[data-rg-back]')
    assert page.inner_text('#mineAccount')=='我的账号'
    page.tap('#mineAccount')
    page.wait_for_selector('.rg-profile:visible')
    page.tap('[data-logout]')
    page.wait_for_selector('.rg-login input[name=account]:enabled')
    assert not client('status')['saved']
    page.fill('main [name=account]',who)
    page.fill('main [name=password]',secrets.token_urlsafe(18))
    page.tap('main form .rg-submit')
    page.wait_for_selector('.rg-status[data-error]')
    assert '不正确' in page.inner_text('.rg-status')
    page.fill('main [name=password]',password)
    page.tap('main form .rg-submit')
    page.wait_for_selector('.rg-profile:visible')
    vault.revoke(who)
    page.tap('[data-rg-back]')
    page.tap('#mineAccount')
    page.wait_for_selector('.rg-login input[name=account]:enabled')
    assert '失效' in page.inner_text('.rg-status')
    stored = page.evaluate('JSON.stringify([localStorage,sessionStorage,requests])')
    assert password not in stored and invite not in stored and who not in stored
    assert not errors,errors
    assert vault.users()['online']==0
    print('PASS form, terms, duplicate submit, nickname escaping, session restore, logout, wrong password, re-login, revocation')
    return page,who,password


def test(args,work,serve):
    for invalid in ('http://abc.com','https://account.com/a','https://a@abc.com',
                    'https://127.0.0.1','https://localhost','https://u.com?q=1','https://a.com:443'):
        try:
            validate(invalid)
        except ValueError:
            continue
        raise AssertionError('Invalid build address accepted')
    assert validate('https://account.example.com')
    jars = list(args.reader.glob('*.jar'))
    assert len(jars)==4
    cp = os.pathsep.join(map(str,[work,args.json_jar,*jars]))
    subprocess.run(['javac','--release','8','-encoding','UTF-8','-d',work,'-cp',cp,
                    ROOT/'android/src/app/modelhub/AccountClient.java',ROOT/'tools/AccountClientTest.java'],check=True)
    cert = issue_local_cert(work)
    tls = tls_context(cert,work/PRIVATE)
    lab=Vault(work/'lab.db')
    lab.init()
    with running(lab,tls=tls) as port:
        with driver(cp,work,port) as invoke:
            assert invoke('status')['error']=='certificate'
        with driver(cp,work,port,cert) as invoke:
            assert invoke('status')['error']=='incompatible'
    print('PASS invalid build addresses, untrusted certificate and lab service rejected')
    vault=AccountVault(work/'auth.db')
    vault.init()
    with sync_playwright() as pw, contextlib.ExitStack() as stack:
        browser = pw.chromium.launch()
        with running_accounts(vault,tls=tls) as port:
            client=stack.enter_context(driver(cp,work,port,cert))
            page,who,password=check_form(browser,serve,client,vault,args.out)
            page.fill('main [name=account]',who)
            page.fill('main [name=password]',password)
            page.tap('main form .rg-submit')
            page.wait_for_selector('.rg-profile:visible')
        page.tap('[data-logout]')
        page.wait_for_selector('[data-retry]:visible')
        assert '未确认' in page.inner_text('.rg-status')
        page.tap('[data-retry]')
        page.wait_for_selector('.rg-status[data-error]')
        assert not page.is_visible('main form') and not client('status')['saved']
        browser.close()
        print('PASS offline sign-out and retry without login credentials')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--json-jar',type=Path,required=True)
    parser.add_argument('--reader',type=Path,required=True)
    parser.add_argument('--apk',type=Path)
    parser.add_argument('--out',type=Path)
    args=parser.parse_args()
    if args.out: args.out.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp, contextlib.ExitStack() as stack:
        serve=offline['local_only']
        if args.apk:
            apk=stack.enter_context(zipfile.ZipFile(args.apk))
            validate(apk.read('assets/account-origin.txt').decode('ascii'))
            assert not {'assets/trial.bin','assets/card-save/local-public.pem','assets/usb-update-test.pem'}.intersection(apk.namelist())
            dex=apk.read('classes.dex')
            for name in (b'accountConfigured',b'accountRequest',b'accountSaved'):
                assert name in dex
            def serve(route):
                url=urlparse(route.request.url)
                name='assets'+unquote(url.path)
                if url.hostname!='app.test' or not name.startswith('assets/web/') or name not in apk.namelist():
                    return route.abort()
                return route.fulfill(body=apk.read(name),content_type={
                    'js':'application/javascript','html':'text/html','css':'text/css','svg':'image/svg+xml',
                    'json':'application/json'}.get(name.rsplit('.',1)[-1],'application/octet-stream'))
            print('PASS packaged origin, native bridge names, no private assets')
        test(args,Path(tmp),serve)
