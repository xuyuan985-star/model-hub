"""Actual index.html in Chromium, isolated native secret slots and deterministic network doubles."""
from pathlib import Path
import os,runpy
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).parent
offline=runpy.run_path(str(ROOT/'test-offline.py'))
shared=runpy.run_path(str(ROOT/'test-shared-api.py'))
def shot(pg,name):
    if os.environ.get('SHOTS'):
        pg.wait_for_timeout(260)
        pg.screenshot(path=os.environ['SHOTS']+'/'+name+'.png')
def close(pg):
    pg.evaluate('window.__onBack()')
    pg.wait_for_selector('.ch-sub',state='hidden')
def send(pg,text='给我一个简短回复'):
    pg.fill('.ch-input textarea',text)
    pg.click('.ch-action')
    pg.wait_for_function('!Chat._internal.isBusy()')
def fresh(browser,errors):
    pg=offline['new_scene'](browser)
    pg.on('pageerror',lambda e:errors.append(str(e)))
    pg.click('[data-tab=chat]')
    pg.click('.ch-ttl')
    assert not pg.locator('.ch-suggestions,[data-pool-model]').count()
    close(pg)
    pg.click('#chCommonApi')
    assert not pg.input_value('#chKey') and not pg.input_value('#chBase')
    pg.close()
    print('PASS new guest, empty API, no preloaded public key or model grants')
def legacy(browser,errors):
    bootstrap=r"""
    Native.hasSecret=id=>['svc_one_001','svc_two_002'].includes(id);
    window.credWrites=0;
    Native.setWorkSecret=Native.replaceWorkSecret=()=>{credWrites++;return false};
    if(!localStorage.getItem('chat.json')){
      const base='https://same.example/v1';
      const apiServices=['svc_one_001','svc_two_002'].map((id,i)=>({id,base,address:base,label:'接口 '+(i+1),
        model:'p'+i,models:['base'+i],provider:'custom',rememberedModels:['custom'+i]}));
      Native.writeFile('chat.json',JSON.stringify({v:1,cfg:{provider:'custom',baseUrl:base,baseUrlSrc:'user',model:'p1',
        directId:'svc_two_002',models:['original'],rememberedModels:['legacy'],apiServices},
        sessions:[{id:'history',title:'保留记录',msgs:[{role:'assistant',content:'以前的回复',at:1693612345678}]}],curId:'history'}));
      localStorage.setItem('lingda.dsh.imported',JSON.stringify({
        svc_one_001:{route:'lingda-svc-one-001',defaultModel:'work-one'},
        svc_two_002:{route:'lingda-svc-two-002',defaultModel:'work-two'}}));
      localStorage.setItem('lingda.dsh.lastModel',JSON.stringify({provider:'lingda-svc-one-001',model:'saved-choice'}));
    }"""
    pg=offline['new_scene'](browser,bootstrap=bootstrap)
    pg.on('pageerror',lambda e:errors.append(str(e)))
    for repeat in (False,True):
        if repeat:pg.reload(wait_until='networkidle')
        pg.click('[data-tab=chat]')
        assert pg.evaluate("""() => {
          const c=Chat._internal.cfg;
          return !credWrites && c.apiServices.length===2 && c.directId==='svc_two_002' &&
            c.models.includes('original') && c.models.includes('base1') && c.rememberedModels.includes('legacy') &&
            !c.models.includes('work-one') && c.models.includes('work-two') &&
            c.apiServices[0].models.includes('saved-choice') && c.apiServices[0].rememberedModels.includes('custom0') &&
            Chat._internal.dshHost.cur().msgs[0].content==='以前的回复'
        }""")
        pg.click('.ch-ttl')
        if not repeat:
            pg.click('#chPinEdit')
            pg.check('[data-pin="original"]')
            pg.check('[data-pin="base1"]')
            for name in ['custom1','legacy','work-two']:
                pg.uncheck('[data-pin="'+name+'"]')
            pg.locator('.ch-pin-row').filter(has_text='base1').locator('[data-move="-1"]').click()
            shot(pg,'shortcuts')
            pg.click('#chPinSave')
        assert pg.locator('#chCloud [data-chpick=model]').evaluate_all('xs=>xs.map(x=>x.dataset.chpv)')==['base1','original']
        pg.click('#chCloud [data-chpv=base1]')
        assert pg.evaluate("Chat.state().model==='base1' && !credWrites")
    pg.click('.ch-ttl')
    pg.click('#chSwitchApi')
    pg.click('#chApiList [data-chpv=svc_one_001]')
    assert pg.evaluate("Chat._internal.cfg.directId==='svc_one_001' && !credWrites")
    assert 'original' not in pg.locator('#chCloud').inner_text() and 'work-one' in pg.locator('#chCloud').inner_text()
    pg.close()
    print('PASS dual settings, same-host isolation, history and manual models, ordered shortcuts after reload and switch')
def shortcuts(browser,errors):
    pg=shared['scene'](browser,errors,False)
    pg.set_default_timeout(3200)
    ids=['flash-1214','pro','flash']
    pg.evaluate("""ids=>{
      S.cfg.models=ids.slice()
      S.cfg.modelShortcuts={[JSON.stringify([S.cfg.directId,S.base])]:ids}
    }""",ids)
    def models():
        return pg.locator('#chCloud [data-chpick=model]').evaluate_all('xs=>xs.map(e=>e.dataset.chpv)')
    def checked():
        return pg.locator('[data-pin]:checked').evaluate_all('xs=>xs.map(e=>e.dataset.pin)')
    pg.click('.ch-ttl')
    search=pg.locator('#chModelSearch')
    assert models()==ids
    search.fill('FLASH-121')
    assert models()==['flash-1214'],models()
    pg.click('#chExactId')
    assert models()==['FLASH-121']
    search.fill('flash-121')
    pg.click('#chPinEdit')
    assert pg.locator('[data-pin]').count()==1 and checked()==ids[:1]
    assert pg.locator('[data-move]:enabled').count()==0
    pg.click('#chExactId')
    pg.check('[data-pin="flash-121"]')
    search.fill('')
    assert checked()==ids+['flash-121']
    pg.click('[data-pin="flash-121"]')
    assert checked()==ids
    search.fill('flash')
    assert checked()==ids[::2]
    pg.click('[data-move="-1"]:enabled')
    assert checked()==ids[::-2]
    search.fill('')
    assert checked()==ids[::-1]
    pg.click('#chPinSave')
    assert models()==ids[::-1]
    close(pg)
    pg.click('#chMode')
    pg.wait_for_function("h.cur().engine==='dsh' && !ChatDshFusion.switching(h.cur())")
    pg.click('.ch-ttl')
    assert models()==ids[::-1]
    pg.click('#chPinEdit')
    for name in ids:
        pg.uncheck('[data-pin="'+name+'"]')
    pg.click('#chPinSave')
    pg.click('#chPinEdit')
    assert checked()==[]
    assert pg.evaluate("S.cfg.model===S.model && S.cfg.directId==='svc_two_002' && h.cur()===S.old && !S.writes.length && !S.calls.length")
    pg.close()
    print('PASS partial search, explicit custom ID, visible reordering, shared shortcuts and empty selection')
def modes(browser,errors):
    pg=shared['scene'](browser,errors,False)
    pg.evaluate('window.originalThread=h.cur().id')
    shot(pg,'home')
    pg.click('#chMode')
    pg.wait_for_function("h.cur().engine==='dsh' && !ChatDshFusion.switching(h.cur())")
    assert '本机 DSH' not in pg.inner_text('.ch-ttl')
    pg.click('.ch-ttl')
    pg.click('#chCloud [data-chpv="remote-id"]')
    pg.wait_for_function("S.selected.model==='remote-id' && !ChatDshFusion.switching(h.cur())")
    shot(pg,'work')
    pg.click('#chMode')
    assert pg.evaluate("h.cur().id===originalThread && h.cur().engine!=='dsh' && S.cfg.model==='remote-id' && !S.writes.length")
    send(pg)
    assert pg.evaluate("S.calls.length===1 && S.calls[0].body.model==='remote-id' && S.calls[0].auth.includes('svc_two_002')")
    pg.fill('.ch-input textarea','打开计算器，看看当前显示什么')
    pg.click('#chVisionEntry')
    pg.wait_for_selector('#paGoal')
    assert pg.input_value('#paGoal')=='打开计算器，看看当前显示什么'
    shot(pg,'vision')
    pg.close()
    print('PASS unified mode round trip, same conversation, same API/model, visible screen agent receives draft')
def params(browser,errors):
    pg=shared['scene'](browser,errors,False)
    def service(base,model):
        pg.evaluate("""([base,model])=>{
          S.base=S.cfg.baseUrl=S.cfg.apiServices[1].base=S.cfg.apiServices[1].address=base;
          S.cfg.model=model; S.cfg.models=[model]; h.save(); h.render();
        }""",[base,model])
    service('https://api.deepseek.com','deepseek-flash')
    send(pg)
    assert pg.evaluate("S.calls.at(-1).body.thinking.type==='enabled' && S.calls.at(-1).body.reasoning_effort==='high' && !('temperature' in S.calls.at(-1).body) && S.calls.at(-1).body.max_tokens===4096")
    pg.click('#chCommonApi')
    pg.click('.ch-api-limits summary')
    pg.uncheck('#chThink')
    pg.fill('#chTemperature','0.35')
    pg.fill('#chOutput','1324')
    shot(pg,'advanced')
    pg.click('[data-chpick=save]')
    close(pg);send(pg)
    assert pg.evaluate("S.calls.at(-1).body.thinking.type==='disabled' && !('reasoning_effort' in S.calls.at(-1).body) && S.calls.at(-1).body.temperature===0.35 && S.calls.at(-1).body.max_tokens===1324")
    pg.click('#chCommonApi')
    pg.click('.ch-api-limits summary')
    pg.click('#chParamReset')
    pg.click('[data-chpick=save]')
    close(pg);send(pg)
    assert pg.evaluate("S.calls.at(-1).body.thinking.type==='enabled' && S.calls.at(-1).body.max_tokens===4096")
    service('https://api.minimax.io/v1','MiniMax-M4')
    send(pg)
    assert pg.evaluate("S.calls.at(-1).body.max_completion_tokens===4096 && !('max_tokens' in S.calls.at(-1).body) && !('temperature' in S.calls.at(-1).body)")
    service('https://custom.example/v1','MiniMax-M4')
    send(pg)
    assert pg.evaluate("!['temperature','max_completion_tokens','reasoning_effort','thinking'].some(x=>x in S.calls.at(-1).body)")
    pg.evaluate("S.failure=403;S.before=S.calls.length")
    send(pg)
    assert pg.evaluate("S.calls.length===S.before+1 && S.cfg.directId==='svc_two_002' && !S.operations.length")
    pg.close()
    print('PASS direct DeepSeek/MiniMax wire fields, limits, user override, reset, unsupported proxy, 403 no fallback')
def endpoint(browser,errors):
    pg=shared['scene'](browser,errors,False)
    pg.evaluate("""() => {
      S.base='https://api.deepseek.com/v1';
      S.cfg.apiServices[1].base=S.base;
      S.cfg.apiServices[1].address=S.cfg.baseUrl=S.base+'/chat/completions/';
      S.cfg.model='deepseek-flash'; S.cfg.models=[S.cfg.model,'outdated','keep-user-choice']; h.save();h.render();
    }""")
    pg.click('#chCommonApi')
    pg.click('.ch-api-limits summary')
    assert pg.is_visible('#chThink') and pg.is_checked('#chThink')
    pg.click('[data-chpick=save]');close(pg);send(pg)
    assert pg.evaluate("S.calls.at(-1).url===S.base+'/chat/completions' && S.calls.at(-1).body.reasoning_effort==='high' && S.calls.at(-1).body.thinking.type==='enabled'")
    pg.click('.ch-ttl')
    pg.click('#chPinEdit')
    pg.check('[data-pin="keep-user-choice"]')
    pg.click('[data-chpick=models]')
    pg.wait_for_selector('[data-pin="new-one"]')
    assert not pg.locator('[data-pin="outdated"]').count()
    assert pg.is_checked('[data-pin="keep-user-choice"]')
    assert not pg.locator('[data-pin="sk-hidden"]').count()
    pg.check('[data-pin="new-one"]')
    shot(pg,'refreshed-catalog')
    pg.click('#chPinSave')
    assert pg.locator('#chCloud [data-chpick=model]').evaluate_all('xs=>xs.map(x=>x.dataset.chpv)')==['deepseek-flash','keep-user-choice','new-one']
    pg.close()
    print('PASS pasted official completion URL, consistent thought controls and wire fields; refresh retains explicit choices, drops stale unselected rows')

def account(browser,errors):
    pg=offline['new_scene'](browser,bootstrap="""
      Native.trialBuild=()=>false;Native.accountConfigured=()=>true;Native.accountSaved=()=>true;
      Native.accountRequest=(id,op)=>{(window.ops||(window.ops=[])).push(op);setTimeout(()=>__accountDone(id,JSON.stringify({
        ok:true,account:'offline',nickname:'测试',expiresAt:2000000000,access:{active:false}})),5);return true};
    """)
    pg.on('pageerror',lambda e:errors.append(str(e)))
    pg.click('[data-tab=chat]');pg.click('.ch-ttl')
    pg.wait_for_selector('.ch-suggestions')
    assert pg.locator('.ch-suggestions [data-offer]').count()==3
    assert not pg.evaluate("ops.includes('poolApply') || AccountRoutes.active() || Chat.state().hasKey")
    shot(pg,'catalog')
    pg.click('[data-model="MiniMax-M4"]')
    assert pg.input_value('#chModel')=='MiniMax-M4' and pg.input_value('#chBase')=='https://api.minimax.io/v1'
    assert not pg.input_value('#chKey') and not pg.evaluate("ops.includes('poolApply')")
    pg.close()
    print('PASS login catalog available without credentials, user prompted to configure, no claim on login')
if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        failures=[]
        for step in (fresh,account,legacy,shortcuts,modes,params,endpoint):
            errors=[]
            try:
                step(browser,errors)
                assert not errors,errors
            except Exception as e:
                import traceback
                traceback.print_exc()
                failures.append(step.__name__)
        browser.close()
        assert not failures,failures
