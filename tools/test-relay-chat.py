"""Tap AI Work in a disposable browser. The substituted Native HTTP bridge can reach only this test TLS socket."""
import argparse
import json
from pathlib import Path
import runpy
import sys
import tempfile

from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'relay'))
from meter import Ledger,RESERVE
from mock_source import MODEL,RESPONSE
from test_stream import serve_local,Controlled,URL,auth

offline=runpy.run_path(str(ROOT/'tools/test-offline.py'))


def exercise(browser,root,out):
    ledger=Ledger(root,total=6*RESERVE)
    source=Controlled()
    source.mode='normal'
    with serve_local(root,ledger,source) as client:
        # The WebView mock routes a synthetic service name to the pinned loopback TLS client.
        # The Android private-address block stays enabled in production.
        origin='https://relay-fixture.invalid'
        key=ledger.invite('screen',daily=2*RESERVE,rpm=20)
        calls=[]
        errors=[]
        page=browser.new_page(viewport={'width':360,'height':766},has_touch=True,is_mobile=True,reduced_motion='reduce')
        page.set_default_timeout(6500)
        page.set_default_navigation_timeout(35000)
        page.on('pageerror',lambda e:errors.append(type(e).__name__))
        page.route('**/*',offline['local_only'])
        def bridge(url,method,body,linked):
            dest=url.removeprefix(origin)
            if not ((dest,method) in [('/v1/models','GET'),(URL,'POST')] and
                    url==origin+dest and linked):
                return dict(status=0,error='disabled')
            if type(body) is str:
                body=json.loads(body)
            if method=='POST':
                assert body['model']==MODEL and body['stream'] is True
                assert all(type(msg['content']) is str for msg in body['messages'])
                result=client.post(URL,headers=auth(key),json=body)
            else:
                result=client.get('/v1/models',headers=auth(key))
            calls.append((method,result.status_code))
            return dict(status=result.status_code,body=result.text)
        page.expose_function('localPilot',bridge)
        page.add_init_script(offline['SHIM'])
        page.goto('https://app.test/web/index.html',wait_until='networkidle')
        page.tap('[data-tab="chat"]')
        page.tap('.ch-menu')
        page.tap('.wk-drawer [data-chact=settings]')
        page.evaluate("""() => {
          let stored='';
          Native.setWorkSecret=(id,base,value)=>{
            if(!id.startsWith('svc_')||base!=='https://relay-fixture.invalid/v1'||value.length!==43)return false;
            stored=id;return true;
          };
          Native.hasSecret=id=>!!stored && id===stored;
          Core.net=(url,opt)=>localPilot(url,opt.method,opt.body||null,
            !!stored && opt.headers.Authorization==='Bearer {{secret:'+stored+'}}');
        }""")
        page.select_option('#chProvider','custom')
        page.fill('#chBase',origin+'/v1')
        page.fill('#chKey',key)
        page.fill('#chModel','')
        page.check('#chStream')
        page.uncheck('#chVision')
        page.uncheck('#chTools')
        page.tap('[data-chpick=save]')
        assert not calls
        page.tap('[data-chpick=models]')
        page.tap('[data-chpick=model][data-chpv="deepseek-flash"]')
        if page.locator('.ch-sub [data-chact=close]').is_visible():
            page.tap('.ch-sub [data-chact=close]')
        assert calls==[('GET',200)]
        assert page.evaluate('Chat.state().stream && Chat.state().hasKey && !Chat.features().tools')
        assert key not in page.evaluate('JSON.stringify(localStorage)')
        def send(text,expected,step):
            page.fill('.ch-input textarea',text)
            page.tap('.ch-action')
            page.wait_for_function('!Chat._internal.isBusy()')
            last=page.locator('.ch-body .ch-msg.ch-a').last
            last.wait_for(state='visible')
            assert expected in last.inner_text(),('missing reply',step,calls)
            assert '再点重发' not in last.inner_text()
            assert not errors
            if out:
                page.wait_for_timeout(280)
                page.screenshot(path=out/('chat-'+step+'.png'))
        send('你好，做一次本地文字测试。',RESPONSE,'01-reply')
        assert calls==[('GET',200),('POST',200)] and source.started==1
        assert ledger.summary()['reservedAndSpent']==120
        print('PASS AI Work drawer -> custom endpoint -> refresh/select model -> send and read simulation, no automatic test message')
        source.mode='partial'
        send('这次检查中断反馈。','输出中途中断','02-interrupted')
        assert RESPONSE not in page.locator('.ch-body .ch-msg.ch-a').last.inner_text()
        assert source.started==2 and len(calls)==3
        send('再检查额度提示。','超出可用额度','03-budget')
        assert calls[-1]==('POST',429) and source.started==2 and len(calls)==4
        ledger.revoke('screen')
        send('最后检查撤销状态。','测试密钥无效或已撤销','04-revoked')
        assert calls[-1]==('POST',401) and source.started==2 and len(calls)==5
        assert ledger.summary()['reservedAndSpent']==RESERVE+120 and ledger.summary()['confirmed']==1
        print('PASS stream error after partial content is not a success, no resubmit, clear budget and revocation feedback')
        page.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--out',type=Path)
    args=parser.parse_args()
    if args.out:
        args.out.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='relay-ui-') as tmp, sync_playwright() as pw:
        browser=pw.chromium.launch()
        try:
            exercise(browser,Path(tmp),args.out)
        finally:
            browser.close()
