"""Chromium -> real AccountClient on JVM -> HTTPS -> real SQLite. No device state or live origin."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
import contextlib
import json
import os
from pathlib import Path
import runpy
import secrets
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlparse, unquote
import zipfile

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'card_service'))
from account_server import AccountVault, running_accounts
from admin import account_console
from smoke_admin import console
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
            if op=='roomSession':
                assert set(value)=={'scope'}
                return value
            if op=='rooms':
                assert not (set(value)-{'ok','saved','room','error'})
                return value
            if op=='poolUrl':
                assert not (set(value)-{'ok','saved','base','error'})
                return value
            if op=='poolModels':
                assert not (set(value)-{'ok','saved','models','error'})
                return value
            assert not (set(value)-{'ok','saved','account','nickname','expiresAt','error','expired','localOnly','openRegistration','access','text','calls','reasoning','phone','phoneBinding','sent'})
            return value
        try:
            yield invoke
        finally:
            process.stdin.close()
            assert process.wait(timeout=8)==0


def check_stale_read(cp,work,cert,tls):
    # Consume a GET on a previously healthy socket, then close without a reply.
    # The client can safely reissue this lookup on a fresh socket.
    seen=[]
    class Reused(BaseHTTPRequestHandler):
        protocol_version='HTTP/1.1'
        def log_message(self,*args): pass
        def do_GET(self):
            seen.append((self.path,self.client_address))
            if len(seen)==2:
                self.close_connection=True
                return
            body=json.dumps(dict(service='lingda-account',api=1,termsVersion='account-v1')).encode()
            self.send_response(200)
            self.send_header('Content-Type','application/json')
            self.send_header('Content-Length',str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    with ThreadingHTTPServer(('127.0.0.1',0),Reused) as http:
        http.socket=tls.wrap_socket(http.socket,server_side=True)
        threading.Thread(target=http.serve_forever,daemon=True).start()
        try:
            with driver(cp,work,http.server_port,cert) as client:
                assert client('status')['ok'] and client('status')['ok']
            assert [path for path,_ in seen]==['/v1/capabilities']*3
            assert seen[0][1]==seen[1][1] and seen[2][1]!=seen[1][1]
        finally:
            http.shutdown()
    print('PASS reconnect a stale reused account GET on a fresh socket')


@contextlib.contextmanager
def upstream(vault,tls):
    calls=[]
    secret=secrets.token_urlsafe(32)
    class Local(BaseHTTPRequestHandler):
        # A TLS gateway may forget an idle HTTP/1.1 connection without a FIN.
        # Simulate the first write disappearing after the gateway has read it.
        protocol_version='HTTP/1.1'
        last_response=None
        def log_message(self,*args): pass
        def do_GET(self):
            ok=self.path=='/v1/models' and self.headers.get('Authorization')=='Bearer '+secret
            body=json.dumps(dict(data=[{'id':'pool-alt'},'pool-chat',secret,'sk-hidden','pool-alt'])).encode()
            self.send_response(200 if ok else 403)
            self.send_header('Content-Type','application/json')
            self.send_header('Content-Length',str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        def do_POST(self):
            req=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            calls.append((self.path,self.headers.get('Authorization')=='Bearer '+secret,req))
            user=next(m['content'] for m in req['messages'] if m['role']=='user')
            if 'DROP_AFTER_RECEIPT' in user or (self.last_response and time.monotonic()-self.last_response >= 5):
                self.close_connection=True
                return
            status,reply=assigned_reply(req)
            body=json.dumps(reply).encode()
            self.send_response(status)
            if 'RETRY_ZERO' in user:
                self.send_header('Retry-After','0')
            self.last_response=time.monotonic()
            self.send_header('Content-Type','application/json')
            self.send_header('Content-Length',str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    with ThreadingHTTPServer(('127.0.0.1',0),Local) as http:
        http.socket=tls.wrap_socket(http.socket,server_side=True)
        threading.Thread(target=http.serve_forever,daemon=True).start()
        try:
            url='https://127.0.0.1:'+str(http.server_port)+'/v1'
            vault.configure(url,'sample/locked-1',secret,1)
            yield calls,secret,url
        finally:
            http.shutdown()


def assigned_reply(req):
    messages=req['messages']
    user=next(m['content'] for m in messages if m['role']=='user')
    msg=dict(role='assistant',content='TEST_LOCK_OK')
    def call(name,args,call_id):
        msg.update(content=None,tool_calls=[{'id':call_id,'type':'function',
                   'function':dict(name=name,arguments=json.dumps(args))}])
    if 'RETRY_ZERO' in user:
        return 503,dict(error=dict(code='temporarily_unavailable'))
    if 'ZERO_BALANCE' in user:
        return 429,dict(error=dict(code='insufficient_quota'))
    if 'EMPTY_WALLET' in user:
        return 200,dict(error=dict(type='INSUFFICIENT_BALANCE'))
    if 'BUSY_UPSTREAM' in user:
        return 429,dict(error=dict(code='rate_limit'))
    if 'REFUSED' in user:
        return 403,dict(error=dict(code='forbidden',message='private-failure-details'))
    if 'BAD_BATCH' in user:
        call('tap',dict(text='Test'),'tap_1')
        msg['tool_calls']*=2
        return 200,dict(choices=[dict(message=msg,finish_reason='tool_calls')])
    if 'BAD_PARTIAL' in user:
        call('tap',dict(text='Test'),'tap_1')
        return 200,dict(choices=[dict(message=msg,finish_reason='length')])
    if 'BAD_TOOL' in user:
        call('android_shell',{},'bad')
    elif 'BAD_SCREEN' in user:
        call('screen',dict(image=True),'bad')
    elif 'NO_TOOLS' in user:
        return 400,dict(error=dict(code='unsupported_tools'))
    elif '英译简体' in user:
        msg['content']=json.dumps(['新闻译文']*len(json.loads(user.split('\n')[-1])))
    elif 'tools' in req and 'ONLY_TEXT' not in user:
        seen=[m['name'] for m in messages if m['role']=='tool']
        if not seen: call('screen',{},'read_1')
        elif seen==['screen'] and 'LAB_BUTTON_READY' in messages[-1]['content']:
            call('tap',dict(text='LAB_BUTTON_READY'),'touch_1')
        elif seen==['screen','tap'] and 'LAB_BUTTON_DONE' in messages[-1]['content']:
            msg['content']='受控操作完成'
    return 200,dict(choices=[dict(message=msg,finish_reason='tool_calls' if 'tool_calls' in msg else 'stop')])


def verify_cross_scope(page, calls, pool, out):
    "Exercise a restricted grant with a distinct, fully configured personal route present."
    count=len(calls)
    page.evaluate('''()=>{
        const old=Native.http,id='svc_personal_001',model='private-test',base='https://api.openai.com/v1';
        window.personalCalls=0;
        Native.hasSecret=key=>key===id;
        Native.http=(n,raw)=>{
            if(JSON.parse(raw).headers.Authorization)personalCalls++;
            old(n,raw);
        };
        Native.studio=()=>{personalCalls++};
        Object.assign(Chat._internal.cfg,{directId:id,model,baseUrl:base,provider:'custom',
          apiServices:[{id,model,base,address:base,models:[model],provider:'custom'}],
          mediaRoutes:{image:{id,base,model:'paint-1'},video:{id,base,model:'film-1'}},
          capabilities:{[JSON.stringify([id,base,model])]:{tools:true,vision:true}}});
    }''')
    assert page.evaluate('Chat.state().hasKey && AccountRoutes.active() && !Chat.capturePersonal()')
    page.tap('#chMode')
    assert page.evaluate("Chat._internal.dshHost.cur().engine!=='dsh' && AccountRoutes.active()")
    for prompt in ['请画一只猫','生成一段海上日出的视频']+(['读屏并点击一次'] if pool else []):
        page.fill('.ch-input textarea',prompt)
        page.tap('.ch-action')
        assert page.input_value('.ch-input textarea')==prompt
        if '读屏' not in prompt:
            assert page.is_visible('#wsNote [data-chact=model]')
        page.fill('.ch-input textarea','')
    page.evaluate('''Viewer.openArticle({title:'Research update',url:'https://example.org/read'},
        {html:'<html><title>Update</title><article><p>New research on software engineering describes a series of useful improvements.</p><p>Read the complete study for further details about this method.</p></article></html>'})''')
    page.tap('.nw-story .nt-action')
    page.wait_for_selector('.nw-story .nt-pick')
    assert '未开通' in page.inner_text('.nw-story')
    if out:page.screenshot(path=out/('pool-blocked.png' if pool else 'assigned-blocked.png'))
    page.evaluate('Viewer.close({all:true})')
    if pool:
        # A saved DSH conversation must not bypass the normal work-mode check.
        page.evaluate('''()=>{
          Chat._internal.sessions().push({id:'older_dsh',title:'旧工作记录',at:1693612345678,
            engine:'dsh',dshSessionId:'fixture-old',msgs:[{role:'user',content:'保留历史'}]});
        }''')
        before=page.evaluate('Chat.threadId()')
        page.tap('[data-chact=side]')
        page.tap('[data-chside=open][data-chsv=older_dsh]')
        page.tap('[data-chpick=assigned][data-chpv=pool]')
        assert page.evaluate('Chat.threadId()')==before
        assert page.evaluate("Chat._internal.sessions().find(s=>s.id==='older_dsh').msgs[0].content==='保留历史'")
        page.tap('.ch-launch [data-worktab=plugins]')
        page.tap('[data-scope=app]')
        page.tap('[data-seg=community]')
        page.tap('[data-cdetail=cm-brass-rank]')
        page.tap('#cmRe')
        page.wait_for_selector('#cmChoose')
        assert '未开通' in page.inner_text('#cmSum')
        page.tap('#cmChoose')
        page.tap('[data-chpick=assigned][data-chpv=pool]')
    assert page.evaluate('!personalCalls && AccountRoutes.active()') and len(calls)==count
    print('PASS', 'pool' if pool else 'assigned', 'blocked unsupported features with personal API present, no fallback')


def check_features(page, vault, calls, url, secret, client, probe, out):
    def send(goal):
        page.fill('.ch-input textarea',goal)
        page.tap('.ch-action')
    def idle():
        page.wait_for_function('!Chat._internal.isBusy()')
    def ask():
        page.wait_for_selector('.wk-task [data-task=allow]')
    def decide(act):
        page.tap('[data-task='+act+']')
        idle()
    def select():
        page.tap('.ch-ttl')
        page.wait_for_selector('[data-chpick=assigned]')
        page.tap('[data-chpick=assigned]')
    def panel(goal):
        page.tap('.ch-top [data-chact=workspace]')
        assert '专属额度' in page.inner_text('.wk-identity + .wk-hint')
        assert 'sample/locked-1' in page.inner_text('.wk-identity')
        page.tap('.wk-handset [data-chact=phone]')
        page.fill('#paGoal',goal)
        page.tap('[data-pa="act:start"]')
    assert not page.evaluate('Chat.state().hasKey')
    assert page.evaluate('!AccountRoutes.route("image")&&!AccountRoutes.route("video")')
    assert page.evaluate('AccountRoutes.phone().error.includes("未开通")')
    phone=dict(probe,tool='phone',tools=['screen'],messages=[dict(role='system',content='test'),dict(role='user',content='test')])
    assert client('assignedText',json.dumps(phone))['error']=='unsupported_feature'
    assert len(calls)==1
    page.wait_for_timeout(6200)
    page.evaluate("Viewer.openArticle({title:'Research update',url:'https://example.org/read'},"
                  "{html:'<html><title>Research update</title><article><h1>Research update</h1><p>News about the latest generation of language models and new use cases in translation.</p><p>Read the latest research and implementation details here.</p><pre>HIDDEN_TEST_ONLY</pre></article></html>'})")
    page.tap('.nw-story .nt-action')
    page.wait_for_selector('.nt-action:has-text("使用专属模型翻译")')
    page.eval_on_selector('.nw-story .nt-action','button=>button.click()')
    assert len(calls)==1
    page.tap('.nw-story .nt-action')
    page.wait_for_function('document.querySelector(".nw-story .nt-action").textContent!=="停止"')
    assert '新闻译文' in page.inner_text('.nw-story'),(len(calls),page.inner_text('.nw-story')[:260],page.evaluate('trace.slice(-5)'))
    assert calls[-1][:2]==('/v1/chat/completions',True)
    assert calls[-1][2]['model']=='sample/locked-1' and calls[-1][2]['max_tokens']==4096 and calls[-1][2]['stream'] is False
    assert len(calls)==2 and len(calls[-1][2]['messages'])==1 and 'tools' not in calls[-1][2]
    assert all(x not in str(calls[-1]) for x in ['hello from test','example.org','HIDDEN_TEST_ONLY'])
    if out:page.screenshot(path=out/'assigned-news.png')
    page.evaluate("Viewer.close({all:true})")
    print('PASS fresh dedicated connection after provider idle timeout')
    print('PASS explicit assigned news translation with no personal API, no hidden history, tool or URL')
    vault.configure(url,'sample/locked-1',secret,1,phone_tools=True,news_translation=False)
    select()
    assert '未开通' in page.evaluate('AccountRoutes.news().then(x=>x.error)')
    assert page.evaluate('!!AccountRoutes.phone().current()')
    verify_cross_scope(page,calls,False,out)
    before=len(calls)
    assert not page.evaluate("PhoneAgent.start('打开测试按钮')")
    assert len(calls)==before and not page.evaluate('actions.length')
    for mode,expected in [('BAD_TOOL','不合规'),('BAD_SCREEN','不合规'),('NO_TOOLS','未开通此功能'),
                          ('BAD_BATCH','不合规'),('BAD_PARTIAL','不合规'),('BUSY_UPSTREAM','过于频繁'),
                          ('REFUSED','拒绝访问'),('EMPTY_WALLET','额度已用尽'),
                          ('DROP_AFTER_RECEIPT','连接中断'),('RETRY_ZERO','未重复提交'),
                          ('ZERO_BALANCE','额度已用尽'),('ONLY_TEXT','只返回了文字')]:
        before=len(calls)
        send('读取屏幕 '+mode)
        idle()
        assert expected in page.locator('.ch-msg.ch-a').last.inner_text(),mode
        assert 'private-failure-details' not in page.inner_text('body')
        assert len(calls)==before+1 and not page.evaluate('actions.length')
    print('PASS no model POST replay on lost reply or 503 Retry-After zero')
    print('PASS text-only, unsupported, insufficient balance and disallowed tool or screenshot all stop without fallback')
    send('读屏并点击一次')
    ask()
    decide('cancel')
    assert not page.evaluate('actions.length')
    page.evaluate('enabled=false')
    send('读屏检查状态')
    ask()
    page.tap('[data-task=allow]')
    page.wait_for_selector('[data-task=permission]')
    decide('cancel')
    assert not page.evaluate('actions.length')
    page.evaluate('enabled=true')
    start=len(calls)
    panel('读屏并点击一次本地测试按钮')
    ask()
    if out:page.screenshot(path=out/'assigned-approval.png')
    decide('allow')
    assert page.evaluate('actions.map(a=>a.name)')==['task','screen','tap']
    assert '受控操作完成' in page.inner_text('body')
    if out:page.screenshot(path=out/'assigned-done.png')
    flow=calls[start:]
    assert len(flow)==3 and all(p=='/v1/chat/completions' and ok for p,ok,_ in flow)
    assert all('hello from test' not in str(req) and '英译简体' not in str(req) for _,_,req in flow)
    assert [len(req['messages']) for _,_,req in flow]==[2,5,7]
    assert all([m['role'] for m in req['messages']].count('system')==1 for _,_,req in flow)
    # Keep both tool receipts but only the latest untrusted screen observation.
    assert [m['role'] for m in flow[-1][2]['messages']]==['system','user','assistant','tool','assistant','tool','user']
    assert 'LAB_BUTTON_DONE' in flow[-1][2]['messages'][-1]['content']
    assert [m['tool_call_id'] for m in flow[-1][2]['messages'] if m['role']=='tool']==['read_1','touch_1']
    assert all('<untrusted_data' in req['messages'][-1]['content'] for _,_,req in flow[1:])
    assert 'DO_NOT_EXPOSE' not in str(flow)
    assert 'LOCAL_ONLY' not in str(flow[0]) and 'LOCAL_ONLY' in str(flow[-1])
    assert 'LOCAL_ONLY' not in page.evaluate('JSON.stringify([localStorage,sessionStorage])')
    assert all('android_shell' not in str(req['tools']) and 'tap_xy' not in str(req['tools']) for _,_,req in flow)
    page.evaluate('hold=true')
    send('读屏测试停止')
    ask()
    page.tap('[data-task=allow]')
    page.wait_for_function('!!window.delayedResult')
    before=len(calls)
    decide('cancel')
    page.evaluate('delayedResult()')
    page.wait_for_timeout(100)
    assert len(calls)==before and page.evaluate('actions.filter(a=>a.name==="tap").length')==1
    assert not page.evaluate('active')
    page.evaluate('hold=false;badCallback=true')
    before=len(calls)
    send('读屏测试异常回传')
    ask()
    decide('allow')
    assert len(calls)==before+1 and not page.evaluate('active')
    assert '未回传有效结果' in page.locator('.ch-msg.ch-a').last.inner_text()
    page.evaluate('badCallback=false')
    send('读屏测试撤销')
    ask()
    vault.configure(url,'rotated',secrets.token_urlsafe(32),1)
    decide('allow')
    assert page.evaluate('actions.filter(a=>a.name==="task").length')==3
    assert not page.evaluate('AccountRoutes.capture()')
    assert page.evaluate("!personalCalls && !ops.includes('poolApply')")
    print('PASS real assigned HTTPS chain, app and phone-panel entry, read/tap/result, refusal, disconnected, late callback, rotation')


class ObservedAccountVault(AccountVault):
    """Record arrival times only in the disposable test. Never retain headers or identities."""
    def __init__(self, path):
        super().__init__(path)
        self.pulses = []
        self.stats_reads = 0
        self.legacy = False

    def current(self, token, direct=False):
        view = super().current(token, direct)
        if self.legacy:
            view.pop('stats', None)
        return view

    def stats(self, token, action='read', params=None):
        if action == 'join':
            raise AssertionError('The account client may not manufacture a voluntary opt-in')
        result = super().stats(token, action, params)
        if action == 'pulse':
            assert params == dict(version='session-v1', revision=1)
            self.pulses.append(time.monotonic())
        elif action == 'read':
            if self.legacy:
                result.pop('presence', None)
            self.stats_reads += 1
        return result


def check_presence(browser, page, client, vault, out, timed, credentials):
    def wait(condition, seconds=5):
        until = time.monotonic()+seconds
        while not condition():
            assert time.monotonic()<until, 'Expected online state did not arrive'
            page.wait_for_timeout(50)

    assert not page.locator('.rg-online,[data-online],[data-withdraw-all]').count()
    assert '在线统计' not in page.inner_text('main')
    assert page.evaluate('ops.join()') == 'status,register'
    wait(lambda: len(vault.pulses) == 1)
    assert vault.stats_reads == 1 and vault.users()['online'] == 1
    assert not vault.users(dashboard=True)['optedIn']
    assert 'stats' not in client('status')
    assert client('onlineJoin')['error'] == 'refresh'
    assert client('onlineWithdraw')['error'] == 'refresh'
    password=secrets.token_urlsafe(22)
    with console(account_console(vault.path),password) as server:
        admin=browser.new_page(viewport=dict(width=1120,height=720))
        admin.set_default_timeout(5000)
        origin='http://127.0.0.1:'+str(server.server_port)
        admin.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
        admin.clock.install()
        admin.goto(origin+'/')
        admin.fill('#password',password)
        admin.click('form button')
        admin.wait_for_selector('#online')
        assert admin.inner_text('#online')=='1' and '仅汇总' in admin.inner_text('tbody')
        assert '只读' in admin.inner_text('#environment') and not admin.is_visible('#invite')
        assert admin.request.post(origin+'/operator/invite',data={},headers={
            'Origin':origin,'X-Lingda-Operator':'1'}).status==403
        def auto_refresh(expected):
            with admin.expect_response(origin+'/operator/users'):
                admin.clock.fast_forward(15100)
            admin.wait_for_selector('#directory:not([aria-busy])')
            assert admin.inner_text('#online')==str(expected)

        auto_refresh(1)
        assert '已同意' not in admin.inner_text('#scope')
        if out:
            page.screenshot(path=out/'profile.png')
            admin.screenshot(path=out/'online-admin.png')
        admin.fill('#search','小满')
        with admin.expect_response(origin+'/operator/users'):
            admin.press('#search','Enter')
        admin.wait_for_selector('#directory:not([aria-busy])')
        client('background')
        client('foreground')
        client('foreground')
        page.wait_for_timeout(250)
        assert len(vault.pulses)==1
        if timed:
            print('Waiting for a real 90-second foreground interval')
            wait(lambda:len(vault.pulses)>=2,96)
            elapsed=vault.pulses[1]-vault.pulses[0]
            assert 88<=elapsed<=94 and len(vault.pulses)==2,elapsed
            client('background')
            page.wait_for_timeout(91000)
            assert len(vault.pulses)==2
            client('foreground')
            wait(lambda:len(vault.pulses)==3)
            print(f'PASS foreground interval {elapsed:.2f}s, 91s background silent, one immediate resume pulse')
        prior=len(vault.pulses)
        page.tap('[data-rg-back]')
        client('coldStart')
        wait(lambda:len(vault.pulses)==prior+1)
        assert vault.stats_reads == 2
        page.tap('#mineAccount')
        page.wait_for_selector('.rg-profile:visible')
        assert not page.locator('[data-online]').count()

        # An older server must keep working without a presence capability.
        prior = len(vault.pulses)
        vault.legacy = True
        assert client('restart')['account'] == credentials['account']
        wait(lambda: vault.stats_reads == 3)
        page.wait_for_timeout(250)
        assert len(vault.pulses) == prior
        vault.legacy = False
        client('coldStart')
        wait(lambda: len(vault.pulses) == prior+1)
        alternate = vault.login(**credentials)['token']
        assert not vault.current(alternate)['stats']['granted']
        vault.stats(alternate,'withdraw')
        prior = len(vault.pulses)
        client('coldStart')
        wait(lambda: vault.stats_reads == 5)
        auto_refresh(0)
        assert admin.input_value('#search') == '小满'
        assert len(vault.pulses) == prior and vault.users()['online'] == 0
        vault.logout(alternate)
        admin.click('#logout')
        admin.wait_for_selector('#password')
        admin.close()
    print('PASS automatic aggregate, no switch, no opt-in, restart, older service, admin refresh and cross-device withdrawal')


def check_form(browser, serve, client, vault, out,tls,timed=False):
    page = browser.new_page(viewport=dict(width=360,height=760),is_mobile=True,has_touch=True)
    page.set_default_timeout(8000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.expose_function('accountRpc',client)
    page.add_init_script(runpy.run_path(str(ROOT/'tools/test-phone-full.py'))['STUB']+"""
        Native.phoneAsyncReady=()=>true;
        Native.phoneExec=(id,name,raw)=>{
          let r=JSON.parse(Native.phoneRun(name,raw));
          if(name==='screen'||name==='tap'){
            if(name==='tap'&&JSON.parse(raw).text!=='LAB_BUTTON_READY')throw Error('unexpected button');
            r.snapshot.text='LOCAL_ONLY '+(name==='tap'?'LAB_BUTTON_DONE':'LAB_BUTTON_READY');
            r.snapshot.image='DO_NOT_EXPOSE';
            r.snapshot.elements=[{label:'DO_NOT_EXPOSE'}];
          }
          let send=()=>__phoneResult(id,window.badCallback?'':JSON.stringify(r));
          if(window.hold)window.delayedResult=send;
          else setTimeout(send,15);
        };
        Native.info=()=>JSON.stringify({packageName:'app.modelhub'});
        Native.trialBuild=()=>false;
        Native.accountConfigured=()=>true;
        window.ops=[];window.trace=[];
        let has=false;
        Native.accountSaved=()=>has;
        Native.accountRequest=(id,op,raw)=>{
          ops.push(op);
          accountRpc(op,raw).then(r=>{trace.push([op,r.error||'ok']);has=r.saved;delete r.saved;__accountDone(id,JSON.stringify(r));});
          return true;
        };
    """)
    page.goto('https://app.test/web/index.html',wait_until='networkidle')
    page.tap('[data-tab=mine]')
    assert not page.locator('#minePet').count()
    page.tap('[data-tab=chat]')
    page.tap('.ch-top [data-chact=workspace]')
    page.tap('[data-work=tab-pet]')
    page.wait_for_selector('.bd-room [data-buddy=tab2][aria-pressed=true]')
    assert page.locator('.ch-page-hd h2').inner_text()=='桌宠'
    if out:page.screenshot(path=out/'chat-pet.png')
    page.tap('.ch-page-back')
    page.wait_for_selector('.bd-room',state='hidden')
    page.tap('[data-tab=mine]')
    page.wait_for_selector('#mineAccount:visible')
    assert page.evaluate('ops.length===0') and not vault.pulses and not vault.stats_reads
    page.tap('#mineAccount')
    page.wait_for_selector('.rg-login input[name=account]:enabled')
    if out: page.screenshot(path=out/'login.png')
    assert page.inner_text('[data-card-op=signUp]')=='注册账号'
    page.tap('[data-card-op=signUp]')
    assert not page.evaluate('document.querySelector("#rg-invite").required')
    assert page.locator('.rg-control label').all_text_contents()==['账号昵称','账号','账号密码','邀请码（选填）']
    assert not page.locator('.rg-fields small,.rg-help,#rg-name-tip').count()
    page.tap('[data-rg-terms]')
    assert 'account-v1' in page.inner_text('article') and '游客不参与' in page.inner_text('article')
    assert page.evaluate('__onBack()')
    if out: page.screenshot(path=out/'register.png')
    who='sample77'
    password=f'{secrets.randbelow(1000000):06d}'
    invite=''
    page.tap('[data-register]')
    assert page.locator('#rg-nickname:focus').count() and page.inner_text('#rg-err-nickname')
    page.fill('#rg-nickname','小满 <雨>')
    page.keyboard.press('Enter')
    assert page.locator('#rg-account:focus').count()
    page.tap('[data-register]')
    assert page.inner_text('#rg-err-account')=='请输入账号'
    page.fill('#rg-account',who)
    page.keyboard.press('Enter')
    assert page.locator('#rg-password:focus').count()
    page.fill('#rg-password',password[:5])
    page.tap('[data-register]')
    assert '6 至 128' in page.inner_text('#rg-err-password') and page.evaluate('ops.join()')=='status'
    page.fill('#rg-password',password)
    page.keyboard.press('Enter')
    assert page.locator('#rg-invite:focus').count()
    print('PASS nickname first, account label, no help text, keyboard order and five-digit rejection')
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
    check_presence(browser,page,client,vault,out,timed,dict(account=who,password=password))
    assert client('restart')['account']==who
    page.tap('.rg-code-toggle')
    assert page.is_visible('[data-redeem]')
    assert '未绑定' in page.evaluate('AccountRoutes.news().then(x=>x.error)')
    invite=vault.issue()
    page.focus('#rg-code')
    page.keyboard.insert_text(invite+'\n'+invite)
    page.tap('[data-redeem] button')
    assert '35 位' in page.inner_text('.rg-access') and not page.evaluate("ops.includes('redeem')")
    page.fill('#rg-code','')
    page.keyboard.insert_text(' '+invite+'\u200b')
    page.tap('[data-redeem] button')
    page.wait_for_selector('[data-redeem]',state='hidden')
    assert '邀请码已绑定' in page.inner_text('.rg-access') and not page.input_value('#rg-code')
    assert '管理员还未配置' in page.evaluate('AccountRoutes.news().then(x=>x.error)')
    page.tap('[data-rg-back]')
    assert '个人资料' in page.inner_text('#mineAccount')
    page.tap('#mineAccount')
    page.wait_for_selector('.rg-profile:visible')
    assert not page.locator('[data-online]').count()
    assert vault.users()['online'] == 0
    page.tap('[data-logout]')
    page.wait_for_selector('.rg-login input[name=account]:enabled')
    assert not client('status')['saved']
    assert not client('localState')['saved'] and vault.users()['online']==0
    pulses=len(vault.pulses)
    page.fill('main [name=account]',who)
    page.fill('main [name=password]',secrets.token_urlsafe(18))
    page.tap('main form .rg-submit')
    page.wait_for_selector('.rg-status[data-error]')
    assert '不正确' in page.inner_text('.rg-status')
    page.fill('main [name=password]',password)
    page.tap('main form .rg-submit')
    page.wait_for_selector('.rg-profile:visible')
    assert not page.locator('[data-online]').count()
    page.wait_for_timeout(250)
    assert vault.users()['online'] == 0 and len(vault.pulses) == pulses
    # Register a second account with a live invitation against a disposable HTTPS upstream.
    page.tap('[data-logout]')
    page.wait_for_selector('.rg-login input[name=account]:enabled')
    with upstream(vault,tls) as (calls,secret,url):
        page.tap('[data-card-op=signUp]')
        for field,value in dict(account='second77',nickname='绑定测试',password=secrets.token_urlsafe(20)).items():
            page.fill('.registration-page [name='+field+']',value)
        page.check('[name=terms]')
        second_invite=vault.issue()
        before_register=page.evaluate("ops.filter(x=>x==='register').length")
        for malformed in (second_invite[:-1],second_invite+'\n'+second_invite):
            page.fill('#rg-invite','')
            page.keyboard.insert_text(malformed)
            page.tap('[data-register]')
            assert '35 位' in page.inner_text('#rg-err-invite')
            assert page.evaluate("ops.filter(x=>x==='register').length")==before_register
        page.fill('#rg-invite','')
        page.keyboard.insert_text(' \u200bld-'+second_invite[3:].upper()+' ')
        page.tap('[data-register]')
        page.wait_for_selector('.rg-profile:visible')
        print('PASS pasted invites preserved on signup and binding, incomplete and multiple codes rejected locally')
        assert not page.locator('[data-online],[data-withdraw-all]').count()
        for _ in range(100):
            if len(vault.pulses) == pulses+1: break
            page.wait_for_timeout(50)
        assert len(vault.pulses) == pulses+1 and vault.users()['online'] == 1
        print('PASS prior withdrawal sticks after login, new account automatically counted, no account mixing')
        assert not page.is_visible('.rg-access') and not page.is_visible('[data-redeem]')
        if out:page.screenshot(path=out/'registered-bound.png')
        info=client('restart')
        assert info['access']['models']=={'text':'sample/locked-1'}
        assert secret not in str(info) and url not in str(info) and not calls
        page.tap('[data-rg-back]')
        page.tap('[data-tab=chat]')
        page.tap('.ch-ttl')
        page.wait_for_selector('[data-chpick=assigned]')
        assert '已锁定' in page.inner_text('[data-account-models]')
        assert not page.locator('[data-account-models] input').count()
        if out:
            page.wait_for_timeout(500)
            page.screenshot(path=out/'locked-model.png')
        page.tap('[data-chpick=assigned]')
        page.fill('.ch-input textarea','hello from test')
        page.tap('.ch-action')
        page.wait_for_function('document.body.innerText.includes("TEST_LOCK_OK")')
        system=calls[0][2]['messages'][0]
        assert system['role']=='system' and '灵搭' in system['content'] and '仅文字' in system['content']
        original=[dict(role='user',content='hello from test')]
        assert calls==[('/v1/chat/completions',True,dict(model='sample/locked-1',messages=[system,*original],stream=False))]
        probe=dict(binding=info['access']['binding'],kind='text',requestId=secrets.token_hex(16),
                   model='unauthorized',messages=original,tool='')
        assert client('assignedText',json.dumps(probe))['error']=='assignment_expired'
        probe['model']='sample/locked-1'
        assert client('assignedText',json.dumps(dict(probe,messages=[system,*original])))['error']=='incompatible'
        assert len(calls)==1
        check_features(page,vault,calls,url,secret,client,probe,out)
        assert client('assignedText',json.dumps(probe))['error']=='assignment_expired'
        assert secret not in page.content()+page.evaluate('JSON.stringify([localStorage,sessionStorage,requests])')
        assert not errors,errors
        assert page.evaluate('__onBack()')
        page.tap('[data-tab=mine]')
        page.tap('#mineAccount')
        page.tap('[data-logout]')
        page.wait_for_selector('.rg-login input[name=account]:enabled')
        assert page.evaluate('!AccountRoutes.active() && !AccountRoutes.capture()')
        assert client('assignedText',json.dumps(probe))['error']=='session_expired'
        print('PASS signup auto-sync, isolated locked chat, forged model, rotation, logout, no credential in WebView')
    page.fill('main [name=account]',who)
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


def check_phones(page, client, vault, who, password, out):
    """The same WebView resources and native client against disposable HTTPS and a local SMS sink."""
    number='2025550143'
    target='+1'+number
    pretty='+1 (202) 555-0143'
    entry='[data-phone-open]'
    submit='.rg-phone-form [type=submit]'
    error='.rg-phone-form [role=status]'
    def profile():
        page.wait_for_selector(entry+':visible:enabled')
        assert page.inner_text('.rg-profile span')==who
        assert number not in page.inner_text('.rg-profile')
        assert not page.evaluate('document.querySelector("main").scrollWidth>document.querySelector("main").clientWidth')
    def reopen():
        page.tap('[data-rg-back]')
        page.tap('#mineAccount')
        profile()
    def signout():
        page.tap('[data-logout]')
        page.wait_for_selector('.rg-login input[name=account]:enabled')
        assert page.inner_text('[for=rg-account]')=='账号或手机号'
    def login(name):
        page.fill('main [name=account]',name)
        page.fill('main [name=password]',password)
        page.tap('main form .rg-submit')
    def unlink():
        page.tap(entry)
        assert not page.locator('#rg-mobile').count()
        page.fill('#rg-currentPassword',password)
        page.tap(submit)
        page.wait_for_selector('[data-phone-open]:text-is("绑定手机号"):enabled')
        profile()
    assert not page.locator(entry).count()
    vault.phone_mode='password'
    reopen()
    page.tap(entry)
    page.fill('#rg-mobile',pretty)
    page.fill('#rg-currentPassword',password)
    assert page.evaluate('__onBack()')
    assert not page.locator('#rg-currentPassword').count() and page.is_visible('.rg-profile')
    page.tap(entry)
    assert not page.input_value('#rg-mobile')
    page.fill('#rg-mobile','123')
    page.tap(submit)
    page.wait_for_selector(error+':has-text("手机号")')
    page.fill('#rg-mobile',pretty)
    page.fill('#rg-currentPassword',password+'x')
    page.tap(submit)
    page.wait_for_selector(error+':has-text("密码不正确")')
    assert not page.input_value('#rg-currentPassword') and client('status')['saved']
    page.fill('#rg-currentPassword',password)
    page.locator('.rg-phone-form').evaluate('f=>{f.requestSubmit();f.requestSubmit()}')
    page.wait_for_selector('[data-phone-open]:has-text("未验证"):enabled')
    profile()
    assert client('status')['phone']==dict(tail='0143',verified=False)
    signout()
    login(pretty)
    profile()
    assert not page.input_value('#rg-account') and not page.input_value('#rg-password')
    unlink()
    signout()
    login(target)
    page.wait_for_selector('.rg-status[data-error]')
    assert not client('status')['saved']
    login(who)
    profile()
    sent=[]
    vault.phone_mode='sms'
    vault.send_phone_code=lambda n,code:sent.append((n,code))
    reopen()
    page.tap(entry)
    assert page.inner_text(submit)=='发送验证码'
    if out: page.screenshot(path=out/'phone-link.png')
    page.fill('#rg-mobile',target)
    page.fill('#rg-currentPassword',password)
    page.tap(submit)
    page.wait_for_selector('#rg-smsCode:visible:enabled')
    assert len(sent)==1 and sent[0][0]==target
    page.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
    assert page.locator('#rg-mobile').evaluate('n=>n.readOnly') and not page.input_value('#rg-currentPassword')
    page.fill('#rg-smsCode','%06d'%((int(sent[0][1])+1)%1000000))
    page.tap(submit)
    page.wait_for_selector(error+':has-text("验证码错误")')
    page.fill('#rg-smsCode',sent[0][1])
    page.tap(submit)
    page.wait_for_selector('[data-phone-open]:has-text("已验证"):enabled')
    profile()
    assert client('status')['phone']==dict(tail='0143',verified=True)
    if out: page.screenshot(path=out/'phone-profile.png')
    signout()
    login(pretty)
    profile()
    page.tap(entry)
    assert page.evaluate("I18n.set('en')")
    page.wait_for_selector(submit+':has-text("Confirm unlink")')
    assert not page.evaluate(r"/[\u4e00-\u9fa5]/.test(document.querySelector('.rg-phone-form').innerText)")
    assert page.evaluate("I18n.set('zh')")
    page.tap('[data-phone-cancel]')
    unlink()
    assert not client('status').get('phone')
    stored=page.evaluate('JSON.stringify([localStorage,sessionStorage,requests])')
    assert number not in stored and pretty not in stored and password not in stored
    vault.phone_mode=''
    page.tap('[data-rg-back]')
    page.tap('#mineAccount')
    page.wait_for_selector('.rg-profile:visible')
    assert not page.locator(entry).count()
    print('PASS optional phone link, password recheck, disabled service, OTP sink, SMS return, login, unlink, privacy, English and legacy UI')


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
                    ROOT/'android/src/app/modelhub/phone/core/PhoneJson.java',
                    ROOT/'android/src/app/modelhub/phone/core/PhoneToolCatalog.java',
                    ROOT/'android/src/app/modelhub/AssignedPhone.java',
                    ROOT/'android/src/app/modelhub/AccountClient.java',ROOT/'tools/AccountClientTest.java'],check=True)
    cert = issue_local_cert(work)
    tls = tls_context(cert,work/PRIVATE)
    check_stale_read(cp,work,cert,tls)
    lab=Vault(work/'lab.db')
    lab.init()
    with running(lab,tls=tls) as port:
        with driver(cp,work,port) as invoke:
            assert invoke('status')['error']=='certificate'
        with driver(cp,work,port,cert) as invoke:
            assert invoke('status')['error']=='incompatible'
    print('PASS invalid build addresses, untrusted certificate and lab service rejected')
    vault=ObservedAccountVault(work/'auth.db')
    vault.init()
    with sync_playwright() as pw, contextlib.ExitStack() as stack:
        browser = pw.chromium.launch()
        with running_accounts(vault,tls=tls) as port:
            client=stack.enter_context(driver(cp,work,port,cert))
            assert client('status')['ok']
            client('lockStorage')
            assert client('login', json.dumps(dict(account='missing', password='unused'))) == {
                'ok': False, 'error': 'unlock_required', 'saved': False}
            client('unlockStorage')
            assert client('login', json.dumps(dict(account='missing', password='unused')))['error'] == 'invalid_login'
            print('PASS unavailable encrypted storage blocks auth and recovers after unlock')
            page,who,password=check_form(browser,serve,client,vault,args.out,tls,args.timed_online)
            page.fill('main [name=account]',who)
            page.fill('main [name=password]',password)
            page.tap('main form .rg-submit')
            page.wait_for_selector('.rg-profile:visible')
            assert not page.locator('[data-online]').count()
            check_phones(page,client,vault,who,password,args.out)
        # No foreground UI activity is required for the native timer.
        assert client('coldStart')['saved']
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
    parser.add_argument('--timed-online',action='store_true',help='Also wait through real foreground and background intervals')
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
            for name in (b'accountConfigured',b'accountRequest',b'accountSaved',b'session-v1'):
                assert name in dex
            for name in (b'accountOnlineEnabled',b'onlineJoin',b'onlineWithdraw'):
                assert name not in dex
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
