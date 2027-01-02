"""Cross-feature checks on the real WebView assets. No outgoing network.
Native HTTP bridge is simulated. Every personal text request is replayed only
to a loopback HTTP fixture. No real credentials or device permissions.
"""
import argparse
import contextlib
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import runpy
import threading

from playwright.sync_api import sync_playwright

offline = runpy.run_path(str(Path(__file__).with_name("test-offline.py")))
INPUT = '.ch-input textarea'
API = 'https://api.openai.com/v1'
ROUTE = '/v1/chat/completions'


@contextlib.contextmanager
def local_provider():
    calls = []

    class Provider(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            assert self.path == ROUTE
            data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            calls.append((self.headers['X-Test-Slot'], data))
            last = data['messages'][-1]['content']
            msg = dict(role='assistant', content='已回复')
            if last=='核对屏幕上的测试标题' and data.get('tools'):
                fn=dict(name='screen',arguments='{}')
                msg.update(content='',tool_calls=[dict(id='read_1',type='function',function=fn)])
            elif last.startswith('['):
                msg['content'] = json.dumps(['新闻译文'] * len(json.loads(last)))
            elif last.startswith('插件'):
                msg['content'] = '它是什么：主题\n能改什么：颜色\n有没有风险：检查来源\n值不值得装：按需安装'
            elif data.get('tools') and last in ('请画一只猫', '生成一段海上日出的视频'):
                kind = 'image' if '猫' in last else 'video'
                fn = dict(name='generate_'+kind, arguments=json.dumps(dict(prompt='海上日出')))
                assert fn['name'] in [t['function']['name'] for t in data['tools']]
                msg.update(content='', tool_calls=[dict(id='one_call', type='function', function=fn)])
            raw = json.dumps(dict(choices=[dict(message=msg)])).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    with ThreadingHTTPServer(('127.0.0.1', 0), Provider) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()

        def relay(slot, body):
            assert slot in ('A', 'B')
            c = http.client.HTTPConnection('127.0.0.1', server.server_port, timeout=4)
            try:
                c.request('POST', ROUTE, body.encode(), {'X-Test-Slot': slot, 'Content-Type': 'application/json'})
                r = c.getresponse()
                return dict(status=r.status, body=r.read().decode())
            finally:
                c.close()
        try:
            yield relay, calls
        finally:
            server.shutdown()


BOOT = r"""
window.slots=[],window.bridgeErrors=[],window.art=[],window.voice=[];
Native.hasSecret=id=>slots.includes(id);
Native.setWorkSecret=(id,base,value)=>{
  if (base!=='https://api.openai.com/v1'||!value||slots.includes(id)) return false;
  slots.push(id);return true;
};
Native.workServiceProblem=Native.workSecretProblem=()=>null;
Native.workState=()=>JSON.stringify({voice:true,bundled:true});
Native.hasPermission=()=>true;
Native.workOp=(id,method,raw)=>{
  const a=JSON.parse(raw);
  if(method==='voice')voice.push(a.action);
  setTimeout(()=>__workResult(id,{value:a.action==='listen'?'这是一次语音输入':true}),10);
};
Native.studio=(id,raw)=>{
  const t=JSON.parse(raw);art.push(t);
  setTimeout(()=>__studioDone(id,{error:'隔离环境未生成文件'}),10);
};
Native.http=(id,raw)=>{
  const q=JSON.parse(raw),ref=q.headers.Authorization;
  const done=r=>__nativeDone(id,JSON.stringify(r));
  if (!ref) {
    if (q.url.endsWith('/hold/mod.json')) {window.releaseDoc=()=>done({status:200,body:'{}'});return;}
    setTimeout(()=>done({status:0,error:'offline'}),1);return;
  }
  const i=slots.findIndex(s=>ref==='Bearer {{secret:'+s+'}}');
  if(i<0||i>1||q.url!=='https://api.openai.com/v1/chat/completions'||q.method!=='POST'){
    bridgeErrors.push('unexpected model endpoint or credential');done({status:403});return;
  }
  window.relay(i?'B':'A',q.body).then(r=>{
    if(window.hold){hold=false;window.releaseBatch=()=>done(r);}else done(r);
  },()=>{bridgeErrors.push('relay');done({status:0});});
};
"""


def news(pg, large=False):
    pg.evaluate("""large=>{
      const body='The latest research uncovers new trends in language processing and safe automation. ';
      const html='<html><title>Research update</title><article><h1>Research update</h1><p>'+
        body.repeat(large?51:1)+'</p><p>Read the complete summary here today.</p><pre>EXCLUDED</pre></article></html>';
      Viewer.openArticle({title:'Research update',url:'https://example.org/article'}, {html});
    }""", large)
    pg.click('.nw-story .nt-action')


def workshop(pg, delay=False):
    pg.click('.ch-launch [data-worktab=plugins]')
    pg.click('[data-scope=app]')
    pg.click('[data-seg=community]')
    pg.click('[data-cdetail=cm-brass-rank]')
    if delay:
        pg.evaluate("""()=>{
      const e=Community.cached().find(x=>x.id==='cm-brass-rank');
      delete e.manifest;e.path='community/hold/mod.json';
    }""")
    pg.click('#cmRe')


def shot(pg, name):
    if os.environ.get('SHOTS'):
        pg.wait_for_timeout(200)
        pg.screenshot(path=Path(os.environ['SHOTS'])/(name+'.png'))


def send(pg, text):
    pg.fill(INPUT, text)
    pg.click('.ch-action')
    pg.wait_for_function('!Chat._internal.isBusy()')


def scene(browser, relay, errors, seeded=True, phone=False):
    device=''
    if phone:
        stub=runpy.run_path(str(Path(__file__).with_name('test-phone-full.py')))['STUB']
        device=stub.removeprefix(offline['SHIM'])+';Native.trialBuild=()=>false;'
    pg = offline['new_scene'](browser, bootstrap=device+BOOT)
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.expose_function('relay', relay)
    pg.click('[data-tab=chat]')
    if seeded:
        pg.evaluate("""()=>{
          const base='https://api.openai.com/v1',model='test-text';
          const apiServices=['svc_one_001','svc_two_002'].map(id=>({id,model,base,address:base,models:[model],provider:'custom'}));
          slots.push(...apiServices.map(x=>x.id));
          Object.assign(Chat._internal.cfg,{apiServices,provider:'custom',model,models:[model],
            directId:slots[0],baseUrl:base,baseUrlSrc:'user'});
          Chat._internal.dshHost.save();Chat._internal.dshHost.render();
        }""")
    return pg


def finish(pg):
    assert not pg.evaluate('bridgeErrors.length')
    pg.close()


def switches(browser, relay, calls, errors, baseline):
    pg = scene(browser, relay, errors)
    calls.clear()
    pg.evaluate("window.hold=true")
    news(pg, True)
    pg.wait_for_function('!!window.releaseBatch')
    assert len(calls)==1 and calls[0][0]=='A'
    pg.evaluate('Chat._internal.cfg.directId=slots[1];releaseBatch()')
    pg.wait_for_function("document.querySelector('.nw-story .nt-action').textContent!=='停止'")
    print('OBSERVED news slots after switch', [x[0] for x in calls])
    shot(pg, 'news-switch')
    if not baseline:
        assert len(calls)==1 and '变化' in pg.inner_text('.nw-story')
        pg.click('.nw-story .nt-action')
        pg.wait_for_function("document.querySelector('.nw-story .nt-action').textContent==='查看原文'")
        assert len(calls)>=4 and all(c[0]=='B' for c in calls[1:])
        assert calls[0][1]['messages']==calls[1][1]['messages']
        print('PASS stopped mid-article, explicit retry under B retranslated the first batch')
    finish(pg)
    calls.clear()
    pg = scene(browser, relay, errors)
    workshop(pg, True)
    pg.wait_for_function("!!window.releaseDoc")
    pg.evaluate("Chat._internal.cfg.directId=slots[1];releaseDoc()")
    pg.wait_for_selector('#cmRe')
    print('OBSERVED community slots after switch', [c[0] for c in calls])
    pg.locator('#cmRe').scroll_into_view_if_needed()
    shot(pg, 'community-switch')
    if not baseline:
        assert not calls and '变化' in pg.inner_text('#cmSum')
        print('PASS changed service while reading manifest, no call, visible explanation')
    finish(pg)
    calls.clear()
    pg = scene(browser, relay, errors)
    if not baseline:
        send(pg,'/手机 读取当前页面')
        assert not calls and pg.is_visible('#wsNote [data-chact=settings]')
    send(pg, '请画一只猫')
    print('OBSERVED unconfigured image, text requests', len(calls))
    shot(pg, 'image-missing')
    if not baseline:
        assert not calls and pg.input_value(INPUT)=='请画一只猫'
        pg.click('#wsNote [data-chact=settings]')
        assert pg.is_visible('[data-route-page=image]') and pg.evaluate('slots.length')==2
        print('PASS missing capability preserves draft, opens API setup, no text fee')
    finish(pg)

def personal(browser, relay, calls, errors):
    pg=scene(browser, relay, errors, False)
    calls.clear()
    pg.click('#chCommonApi')
    pg.fill('#chBase', API)
    pg.fill('#chKey', 'offline-fixture-only')
    pg.fill('#chModel', 'test-text')
    pg.check('#chTools')
    pg.uncheck('#chStream')
    pg.click('[data-chpick=save]')
    pg.click('#chPinSave')
    pg.click('[data-chpick=model][data-chpv=test-text]')
    assert pg.evaluate("slots.length===1 && Chat.features().tools && !Native.readFile('chat.json').includes('offline-fixture-only')")
    send(pg, '普通对话')
    assert len(calls)==1 and calls[-1][1]['messages'][-1]['content']=='普通对话'
    pg.click('[data-chact=voice]')
    pg.wait_for_function("document.querySelector('.ch-input textarea').value==='这是一次语音输入'")
    assert len(calls)==1
    pg.click('.ch-action')
    pg.wait_for_function('!Chat._internal.isBusy()')
    assert len(calls)==2 and calls[-1][1]['messages'][-1]['content']=='这是一次语音输入'
    print('PASS personal API via settings, text and explicit send of simulated dictation')
    news(pg)
    pg.wait_for_function("document.querySelector('.nw-story .nt-action').textContent==='查看原文'")
    body = calls[-1][1]
    assert len(calls)==3 and len(body['messages'])==2 and body['max_tokens']==2700
    assert body['temperature']==0.1 and not body.get('tools')
    assert not any(x in str(body) for x in ('EXCLUDED','example.org','普通对话','语音输入'))
    print('PASS personal translation isolated, max_tokens=2700, temperature=0.1, no tools or conversation')
    pg.evaluate("Viewer.close({all:true})")
    pg.click('#chCommonApi')
    for kind,model in [('image','paint-1'),('video','film-1')]:
        pg.click('[data-route-tab='+kind+']')
        panel=pg.locator('[data-route-page='+kind+']')
        panel.locator('[data-route-source]').select_option(pg.evaluate('slots[0]'))
        panel.locator('[data-route-model]').fill(model)
        panel.locator('[data-route-save]').click()
        assert '已保存' in panel.inner_text()
    shot(pg,'reuse-video')
    pg.locator('.ch-page-back:visible').first.click()
    for i,(text,kind,model) in enumerate([('请画一只猫','image','paint-1'),('生成一段海上日出的视频','video','film-1')]):
        send(pg,text)
        pg.wait_for_function("n=>art.length===n",arg=i+1)
        assert pg.evaluate("art.at(-1).route.id===slots[0] && slots.length===1")
        job=pg.evaluate("art.at(-1)")
        assert job['route']['base']==API and job['model']==job['route']['model']==model and job['route']['kind']==kind
        assert len(calls)==4+i and [t['function']['name'] for t in calls[-1][1]['tools']]==['generate_'+kind]
    print('PASS same saved slot for both media routes, isolated tool requests, simulated studio failures')
    pg.click('[data-chact=new]')
    workshop(pg)
    pg.wait_for_selector('#cmRe')
    assert 'AI 生成' in pg.inner_text('#cmSum') and len(calls)==6
    assert len(calls[-1][1]['messages'])==2 and calls[-1][1]['max_tokens']==700 and not calls[-1][1].get('tools')
    assert all(slot=='A' and req['model']=='test-text' and not req['stream'] for slot,req in calls)
    pg.locator('#cmRe').scroll_into_view_if_needed()
    shot(pg, 'plugin-summary')
    print('PASS community AI via personal route, max_tokens=700, no tools; all six loopback requests validated')
    finish(pg)


def phone_switch(browser, relay, calls, errors):
    calls.clear()
    pg=scene(browser,relay,errors,phone=True)
    pg.evaluate('''()=>{
      const c=Chat._internal.cfg;
      c.capabilities={};for(const id of slots)c.capabilities[JSON.stringify([id,c.baseUrl,c.model])]={tools:true};
    }''')
    pg.click('#chVisionEntry')
    pg.fill('#paGoal','核对屏幕上的测试标题')
    pg.click('[data-pa="act:start"]')
    pg.wait_for_selector('.wk-task [data-task=allow]')
    assert len(calls)==1 and calls[0][0]=='A'
    body=calls[0][1]
    assert body['model']=='test-text' and body['tool_choice']=='auto'
    assert 'screen' in [t['function']['name'] for t in body['tools']]
    assert 'image_url' not in str(body) and not pg.evaluate('actions.length')
    pg.evaluate('Chat._internal.cfg.directId=slots[1]')
    pg.click('[data-task=allow]')
    pg.wait_for_function('!Chat._internal.isBusy()')
    assert len(calls)==1 and not pg.evaluate('actions.length')
    assert '改变' in pg.locator('.ch-msg.ch-a').last.inner_text()
    shot(pg,'phone-switch')
    finish(pg)
    print('PASS phone panel to personal text tools, same-host switch before approval, no device action or follow-up')


def empty(browser, relay, calls, errors):
    calls.clear()
    for module in ('news','community'):
        pg=scene(browser,relay,errors,False)
        if module=='news':
            news(pg)
            pg.click('.nt-pick')
        else:
            workshop(pg)
            pg.click('#cmChoose')
        pg.wait_for_selector('#chModelSearch')
        pg.locator('.ch-sub [data-chact=settings]').first.click()
        pg.wait_for_selector('#chKey')
        assert not calls and not pg.evaluate("Chat.state().hasKey")
        finish(pg)
    print('PASS no credential, model picker from news and community, no generated request')

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--observe-10125',action='store_true',help='Print observations only on the unchanged base')
    args=ap.parse_args()
    with sync_playwright() as pw, local_provider() as (relay,calls):
        browser=pw.chromium.launch()
        errors=[]
        if not args.observe_10125:
            phone_switch(browser,relay,calls,errors)
        switches(browser,relay,calls,errors,args.observe_10125)
        if not args.observe_10125:
            personal(browser,relay,calls,errors)
            empty(browser,relay,calls,errors)
        assert not errors,errors
        browser.close()
