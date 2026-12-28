"""The selected text API must own DSH, plain chat, photos and phone.
Local Playwright + mock Android only. No network access, real keys or device required.
"""
from pathlib import Path
import runpy

from playwright.sync_api import sync_playwright


UI = runpy.run_path(str(Path(__file__).with_name('test-dsh-usability.py')))
INPUT = UI['CHAT']
MOCK = r"""() => {
    const cfg=Chat._internal.cfg, base='https://same.example/v1', orig=workRequest;
    window.S={cfg, base, operations:[], calls:[], sent:[], selected:{provider:'old',model:'eco'},
      creds:new Set(['svc_one_001','svc_two_002','a5']),writes:[],fault:'',model:'shared-id',
      original:Native.writeFile,old:h.cur(),message:'OK'};
    Native.hasSecret=id=>S.creds.has(id);
    Native.deleteSecret=id=>S.creds.delete(id);
    Native.setWorkSecret=(id,url,value)=>{if(S.creds.has(id))return false;S.creds.add(id);return true;};
    Native.replaceWorkSecret=(id,url,value)=>{
      if(!S.creds.has(id) || S.keyError)return false;
      S.writes.push([id,url]);return true;
    };
    Native.workServiceProblem=()=>null;
    const items=['svc_one_001','svc_two_002'].map((id,i)=>({
      id,label:'same.example',base,address:base,provider:'custom',
      model:S.model,models:['remote-id',S.model,'extra-'+i]
    }));
    Object.assign(cfg,{baseUrl:base,model:S.model,provider:'custom',directId:items[1].id,
      models:items[1].models.slice(),apiServices:items,activeAccountId:'',localId:'',mediaRoutes:{},
      capabilities:{[JSON.stringify([items[1].id,base,S.model])]:{vision:true,tools:true}}});
    Usage.accounts=[{id:'a5',baseUrl:base,providerId:'newapi',label:'account',defaultModel:'acct-id',models:['acct-id']}];
    h.cur().dshModel={...S.selected};
    Core.net=async (url,opt={})=>{
      if(!url.startsWith(S.base+'/') && !opt.headers?.Authorization)return {status:0,error:"offline"};
      S.calls.push({url,method:opt.method,auth:opt.headers.Authorization,body:opt.body});
      if(S.waitNetwork)await new Promise(r=>S.releaseNetwork=r);
      if(S.failure)return {status:S.failure,body:'{"error":{"message":"private detail"}}'};
      if(!opt.body)return {status:200,body:JSON.stringify({data:['listed','listed',{id:'new-one'},'sk-hidden']})};
      return {status:200,body:JSON.stringify({choices:[{message:{content:S.message}}]})};
    };
    window.workRequest=async(op,a,ms)=>{
      if(op==='dsh_import_service'){
        S.operations.push({op:'bind',a});
        if(S.waitBind)await new Promise(r=>S.releaseBind=r);
        if(S.fault==='bind')throw new Error('rejected');
        return {route:a.route,modelCount:2,defaultModel:S.fault==='model'?'other':a.model};
      }
      if(op==='dsh_rpc' && a.method==='session/selectModel'){
        const {provider,model}=a.args.request;
        S.operations.push({op:'select',provider,model});
        if(S.waitSelect)await new Promise(r=>S.releaseSelect=r);
        if(S.fault==='select')throw new Error('rejected');
        if(S.fault==='empty')return {};
        S.selected={provider,model:S.fault==='wrong'?'other':model};
        return {selected:{...S.selected}};
      }
      if(op==='dsh_rpc' && a.method==='session/projections')
        return {values:{modelSelection:{next:S.selected},permissions:{currentValue:'workspace-write'}}};
      if(op==='dsh_rpc' && a.method==='session/prompt'){
        S.sent.push({...S.selected,mode:a.args.request.mode});
      }
      if(op==='dsh_phone_complete'){
        S.phone=a;
        return {ok:true,message:{role:'assistant',content:'ok'}};
      }
      return orig(op,a,ms);
    };
    h.save();h.render();
}"""


def scene(browser, errors, active=True):
    pg = UI['scene'](browser, errors, active)
    pg.evaluate(MOCK)
    return pg


def check_binding(browser, errors):
    pg = scene(browser, errors)
    assert 'shared-id' in pg.inner_text('.ch-ttl')
    pg.click('.ch-ttl')
    assert pg.locator('#chCloud [data-chpick=model].selected').count() == 1
    assert not pg.locator('#chDshCat,[data-chpick=dshImport]').count()
    assert pg.is_visible('#chDshPermBox') and '接口 2' in pg.inner_text('#chDshSource')
    pg.click('#chSwitchApi')
    pg.click('#chApiList [data-chpv=svc_one_001]')
    pg.wait_for_function("!ChatDshFusion.switching(h.cur()) && S.selected.provider==='lingda-svc-one-001'")
    assert '接口 1' in pg.inner_text('#chDshSource')
    assert pg.evaluate("S.cfg.directId==='svc_one_001' && h.cur()===S.old && S.old.engine==='dsh'")
    pg.click('#chCloud [data-chpv=remote-id]')
    pg.wait_for_function("S.selected.model==='remote-id' && !ChatDshFusion.switching(h.cur())")
    assert pg.evaluate("h.cur().engine==='dsh' && Chat.state().model===S.selected.model")
    pg.fill(INPUT, 'keep current provider')
    pg.click('.ch-action')
    pg.wait_for_function("S.sent.length===1")
    assert pg.evaluate("S.sent[0].provider==='lingda-svc-one-001' && S.sent[0].model==='remote-id'")
    assert pg.evaluate("""() => S.operations.filter(x=>x.op==='bind').every(x=>
      x.a.shared && x.a.serviceId==='svc_one_001' && !('key' in x.a) && !('apiKey' in x.a))""")
    assert not pg.evaluate('S.calls.length || T.notes.length')
    pg.close()
    print('PASS same host/key isolation, legacy DSH session, in-mode model change and dispatch')


def check_rejected(browser, errors):
    pg=scene(browser,errors)
    for reason in ('bind','model','wrong','empty','select'):
        pg.evaluate("err=>{S.fault=err;S.selected={provider:'old',model:'eco'};}",reason)
        pg.fill(INPUT,'keep draft '+reason)
        pg.click('.ch-action')
        pg.wait_for_function("reason=>document.querySelector('.ch-input textarea').value==='keep draft '+reason && !ChatDshFusion.isBusy(h.cur())",arg=reason)
        assert not pg.evaluate("S.sent.length || __dshPrompts.length || T.notes.length")
    pg.evaluate("S.fault='';S.waitBind=true")
    pg.fill(INPUT,'do not send after switch')
    pg.click('.ch-action')
    pg.wait_for_function("!!S.releaseBind")
    pg.click('.ch-ttl')
    pg.click('#chSwitchApi')
    pg.click('#chApiList [data-chpv=svc_one_001]')
    pg.evaluate("S.waitBind=false;S.releaseBind()")
    pg.wait_for_function("S.selected.provider==='lingda-svc-one-001' && !ChatDshFusion.switching(h.cur())")
    assert pg.input_value(INPUT)=='do not send after switch'
    assert not pg.evaluate("S.sent.length || __dshPrompts.length || T.notes.length")
    pg.click('#chCloud [data-chpv=remote-id]')
    pg.wait_for_function("!ChatDshFusion.switching(h.cur())")
    pg.click('.ch-action')
    pg.wait_for_function("S.sent.length===1")
    assert pg.evaluate("S.sent[0].model==='remote-id' && S.sent[0].provider==='lingda-svc-one-001'")
    pg.close()
    print('PASS bind errors, no acknowledgement, routing mismatch, switching during a queued send and deliberate retry')


def check_account(browser,errors):
    pg=scene(browser,errors)
    pg.click('.ch-ttl')
    pg.click('#chSwitchApi')
    pg.click('#chApiList [data-chpv=a5]')
    pg.wait_for_function("S.selected.provider==='lingda-a5' && S.selected.model==='acct-id'")
    assert pg.evaluate("h.cur().engine==='dsh' && h.sharedApi().account && !S.cfg.directId")
    pg.click('[data-chpick=plain]')
    pg.fill(INPUT,'a plain chat')
    pg.click('.ch-action')
    pg.wait_for_function("S.calls.length===1 && !Chat._internal.isBusy()")
    assert pg.evaluate("S.calls[0].auth==='Bearer {{secret:a5}}' && S.calls[0].body.model==='acct-id'")
    assert not pg.evaluate("S.sent.length || T.notes.length")
    pg.close()
    print('PASS shared usage-account endpoint and identity after exiting DSH')


def check_setup(browser,errors):
    pg=scene(browser,errors,False)
    pg.evaluate("Chat.showSettings()")
    assert pg.is_visible('#chApiTest') and not pg.is_visible('.route-import:not([data-route-maintain])')
    pg.click('#chApiTest')
    pg.wait_for_function("document.querySelector('#chApiResult').textContent.includes('调用成功')")
    assert pg.evaluate("""() => S.calls.length===1 && S.calls[0].auth==='Bearer {{secret:svc_two_002}}' &&
      S.calls[0].body.messages.length===1 && S.calls[0].body.model===S.model &&
      S.calls[0].url===S.base+'/chat/completions' && !S.calls[0].body.tools""")
    for code in (401,403,404,402,429,503):
        pg.evaluate("c=>S.failure=c",code)
        pg.click('#chApiTest')
        pg.wait_for_function("c=>document.querySelector('#chApiResult').textContent.includes(c)",arg=str(code))
        assert 'private' not in pg.inner_text('#chApiResult')
    pg.evaluate("S.failure=0")
    pg.fill('#chAlias','renamed')
    pg.click('[data-chpick=save]')
    assert pg.evaluate("S.cfg.apiServices.length===2 && S.cfg.apiServices[1].label==='renamed' && !S.writes.length")
    pg.click('.ch-sub [data-chact=settings]')
    pg.fill('#chKey','new-opaque-value')
    pg.evaluate("S.keyError=true")
    pg.click('[data-chpick=save]')
    assert '保存失败' in pg.inner_text('#chMsg')
    assert pg.evaluate("!S.writes.length && S.cfg.apiServices.length===2")
    pg.evaluate("S.keyError=false")
    pg.click('[data-chpick=save]')
    assert pg.evaluate("S.writes.length===1 && S.writes[0][0]==='svc_two_002' && S.cfg.apiServices.length===2")
    pg.click('.ch-sub [data-chact=settings]')
    pg.click('#chAddApi')
    assert not pg.input_value('#chBase') and not pg.input_value('#chModel') and not pg.input_value('#chKey')
    pg.evaluate("() => {Native.workServiceProblem=base=>base.includes('unknown.example')?'不在已登记的接口主机名单里':'';}")
    pg.fill('#chBase','https://unknown.example/v1')
    pg.focus('#chKey')
    assert '尚未支持' in pg.inner_text('#chAddressProblem')
    assert not pg.input_value('#chKey')
    pg.fill('#chBase','https://same.example/v1/chat/completions')
    assert not pg.is_visible('#chAddressProblem')
    pg.fill('#chModel','manual/own:v1')
    pg.click('[data-chpick=save]')
    assert 'Key' in pg.inner_text('#chMsg')
    pg.fill('#chKey','temporary-secret')
    pg.click('[data-chpick=save]')
    assert pg.evaluate("S.cfg.apiServices.length===3 && S.cfg.model==='manual/own:v1' && S.cfg.baseUrl===S.base && !JSON.stringify(S.cfg).includes('temporary-secret')")
    pg.evaluate("S.failure=404")
    pg.click('[data-chpick=models]')
    pg.wait_for_function("document.querySelector('#chModelStatus').textContent.includes('404')")
    assert pg.evaluate("""() => S.cfg.model==='manual/own:v1' && S.calls.length===8 &&
      S.calls.filter(c=>c.url===S.base+'/chat/completions').length===7 &&
      S.calls[7].url===S.base+'/models' && S.calls[7].method==='GET'"""), pg.evaluate(
        "[S.cfg.model,S.calls.map(c=>c.method)]")
    pg.evaluate("S.failure=0;S.waitNetwork=true")
    pg.click('[data-chpick=models]')
    pg.wait_for_function("!!S.releaseNetwork")
    pg.click('#chSwitchApi')
    pg.click('#chApiList [data-chpv=svc_two_002]')
    pg.evaluate("S.waitNetwork=false;S.releaseNetwork()")
    assert pg.evaluate("!S.cfg.models.includes('new-one') && S.cfg.directId==='svc_two_002' && S.cfg.model===S.model")
    pg.evaluate("Native.writeFile=(name,value)=>name==='chat.json'?false:S.original(name,value)")
    pg.click('#chSwitchApi')
    pg.click('#chApiList [data-chpv=svc_one_001]')
    assert pg.evaluate("S.cfg.directId==='svc_two_002' && S.cfg.model===S.model")
    pg.evaluate("Native.writeFile=S.original")
    assert not pg.evaluate("T.notes.length")
    pg.close()
    print('PASS real test request shape, errors, edit, key replacement, manual model, stale discovery, rollback')


def check_call_hint(browser, errors):
    pg=scene(browser,errors)
    pg.fill(INPUT,'test debit')
    pg.click('.ch-action')
    pg.wait_for_function('S.sent.length===1')
    pg.evaluate("""() => {
        T.follow(__usrMsg(4,__dshPrompts[0].requestId,'test debit'));
        T.follow(__rec('turn/start',5,{turn:1}));
        T.follow(__rec('turn/end',6,{turn:1,reason:{kind:'error',error:'HTTP 402 first_recharge_required'}}));
    }""")
    pg.wait_for_function("S.cfg.apiServices[1].lastIssue?.kind==='first'")
    pg.click('.ch-ttl')
    pg.click('#chSwitchApi')
    assert '首充' in pg.inner_text('#chApiList [data-api-issue=svc_two_002]')
    assert not pg.is_visible('#chApiList [data-api-issue=svc_one_001]')
    pg.click('[data-chpick=models]')
    pg.wait_for_selector('[data-chpv=listed]')
    assert '首充' in pg.inner_text('#chApiList [data-api-issue=svc_two_002]')
    pg.click('.ch-sub [data-chact=settings]')
    pg.click('#chApiTest')
    pg.wait_for_function("document.querySelector('#chApiResult').textContent.includes('调用成功')")
    pg.evaluate("h.render();h.render()")
    assert not pg.evaluate("S.cfg.apiServices[1].lastIssue || S.cfg.apiServices[0].lastIssue")
    assert not pg.is_visible('.ch-page [data-api-issue=svc_two_002]')
    pg.close()
    print('PASS per-API last billing error, GET does not clear it, verified POST clears it and old replay cannot reinstate it')


def check_error_notice(browser,errors):
    pg=scene(browser,errors)
    pg.evaluate("""() => {
        S.notices=[]; h.toast=msg=>S.notices.push(msg);
        S.emitError=args=>__dshNativeEvent({kind:'emit',event:'api-session/error',args});
        const id=h.cur().dshSessionId;
        S.emitError([id,'HTTP 402 first_recharge_required']);
        T.follow(__rec('turn/start',10,{turn:2}));
        T.follow(__rec('turn/end',11,{turn:2,reason:{kind:'error',error:'HTTP 402 first_recharge_required'}}));
        S.emitError([id,'HTTP 402 first_recharge_required']);
    }""")
    pg.wait_for_timeout(720)
    assert not pg.evaluate('S.notices.length')
    assert '首次充值' in pg.inner_text('.ch-body')
    pg.close()
    pg=scene(browser,errors)
    pg.evaluate("""() => {
        S.notices=[]; h.toast=msg=>S.notices.push(msg);
        S.emitError=args=>__dshNativeEvent({kind:'emit',event:'api-session/error',args});
        S.emitError(['unrelated-id','HTTP 401']);
        S.emitError([h.cur().dshSessionId]);
    }""")
    pg.wait_for_timeout(720)
    assert not pg.evaluate('S.notices.length')
    pg.evaluate("S.emitError([h.cur().dshSessionId,'HTTP 403 private server response'])")
    pg.wait_for_function('S.notices.length===1')
    assert pg.evaluate("S.notices[0].includes('403') && !S.notices[0].includes('private') && !S.notices[0].includes(h.cur().dshSessionId)")
    pg.evaluate("S.emitError({sessionId:h.cur().dshSessionId,message:'other private response'})")
    pg.wait_for_function('S.notices.length===2')
    assert not pg.evaluate("S.notices[1].includes('private') || T.notes.length")
    pg.close()
    print('PASS session error deduplication, owner isolation, standalone notice and redaction')


def check_locked(browser,errors):
    for active in [True,False]:
        pg=scene(browser,errors,active)
        pg.evaluate("""() => {
          S.locked=true;S.confirms=0;
          Native.workSecretProblem=(id,url)=>S.locked?'密钥库需要解锁，请用锁屏密码解锁手机后重试。':'';
          Native.verifyWorkCredential=()=>{S.confirms++};
        }""")
        pg.fill(INPUT, 'keep this until authorized')
        pg.click('.ch-action')
        assert pg.is_visible('#chApiUnlock') and not pg.is_visible('#chApiTest')
        assert pg.input_value(INPUT)=='keep this until authorized'
        assert pg.evaluate('!S.calls.length && !S.sent.length && !S.operations.length && !S.confirms')
        pg.click('#chApiUnlock')
        assert pg.is_disabled('#chApiUnlock')
        pg.evaluate('window.__ldWorkCredentialResult(false);window.__ldCheckWorkKey()')
        assert '未完成验证' in pg.inner_text('#chApiResult')
        assert pg.is_enabled('#chApiUnlock') and not pg.is_visible('#chApiTest')
        pg.click('#chApiUnlock')
        pg.evaluate('window.__ldWorkCredentialResult(true);window.__ldCheckWorkKey()')
        assert '验证已完成' in pg.inner_text('#chApiResult')
        pg.evaluate('S.locked=false')
        pg.wait_for_selector('#chApiTest')
        assert pg.is_visible('#chApiTest') and not pg.is_visible('#chApiUnlock')
        assert pg.evaluate('S.confirms===2 && !S.calls.length && !S.sent.length && !S.operations.length')
        assert pg.input_value(INPUT)=='keep this until authorized'
        pg.click('.ch-page-back')
        pg.click('.ch-action')
        pg.wait_for_function('S.calls.length+S.sent.length===1')
        assert pg.evaluate('!T.notes.length && !window.__ldWorkCredentialResult')
        pg.close()
    print('PASS locked key in both modes, system cancellation, verification without auto-send, manual retry')


def check_offline_draft(browser,errors):
    pg=scene(browser,errors,False)
    pg.evaluate("""() => {
        window.Llm.installed=()=>[{id:'local-only',name:'offline'}];
        Chat.useLocal('local-only');
        S.offline=h.cur();
        S.offline.msgs.push({role:'user',content:'private local question',at:Date.now()});
        h.save();h.render();
    }""")
    pg.fill(INPUT,'private local draft')
    pg.click('.ch-ttl')
    pg.click('.ch-sub [data-chact=openDsh]')
    pg.wait_for_function("!!h.cur().dshSessionId")
    assert pg.evaluate("""h.cur()!==S.offline && S.offline.localId==='local-only' &&
        S.offline.msgs[0].content==='private local question' && !S.offline.engine &&
        !S.cfg.localId && Chat.state().model===S.model && h.cur().engine==='dsh'""")
    assert pg.input_value(INPUT)==''
    assert not pg.evaluate('S.calls.length || S.sent.length || T.notes.length')
    pg.fill(INPUT,'explicit new question')
    pg.click('.ch-action')
    pg.wait_for_function("S.sent.length===1")
    assert not pg.evaluate("JSON.stringify(__dshPrompts).includes('private local')")
    pg.close()
    print('PASS explicit DSH entry keeps local drafts and history in their original offline conversation')


def check_fallbacks(browser,errors):
    pg=scene(browser,errors)
    pg.evaluate("S.creds.delete('svc_two_002')")
    pg.fill(INPUT,'do not use a previous key')
    pg.click('.ch-action')
    pg.wait_for_selector('#chApiForm')
    assert pg.input_value(INPUT)=='do not use a previous key'
    assert pg.evaluate('!S.sent.length && !S.operations.length && !S.calls.length')
    pg.close()
    pg=scene(browser,errors)
    pg.evaluate("S.cfg.model=''")
    pg.fill(INPUT,'choose an exact model')
    pg.click('.ch-action')
    pg.wait_for_selector('#chModelSearch')
    assert pg.input_value(INPUT)=='choose an exact model'
    assert pg.evaluate('!S.sent.length && !S.operations.length && !S.calls.length')
    pg.fill('#chModelSearch','my/private:1')
    pg.click('[data-chpick="model"][data-chpv="my/private:1"]')
    pg.wait_for_function("!ChatDshFusion.switching(h.cur()) && S.selected.model==='my/private:1'")
    pg.click('.ch-action')
    pg.wait_for_function('S.sent.length===1')
    assert pg.evaluate("S.sent[0].model==='my/private:1' && S.sent[0].provider==='lingda-svc-two-002'")
    pg.close()
    print('PASS missing key and missing model do not silently use the old DSH provider')


if __name__=='__main__':
    errors=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        check_binding(browser,errors)
        check_rejected(browser,errors)
        check_account(browser,errors)
        check_setup(browser,errors)
        check_call_hint(browser,errors)
        check_error_notice(browser,errors)
        check_locked(browser,errors)
        check_fallbacks(browser,errors)
        check_offline_draft(browser,errors)
        assert not errors,errors
        browser.close()
