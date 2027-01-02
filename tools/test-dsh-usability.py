"""Exercise the DSH chat surfaces with synthetic data and controllable RPC timing.

Run with python tools/test-dsh-usability.py. Requires Playwright Chromium.
No installed API service, Android device, real command or external call is used.
"""
from pathlib import Path
import runpy

from playwright.sync_api import sync_playwright

W = runpy.run_path(str(Path(__file__).with_name("test-work-ui.py")))
CHAT = ".ch-input textarea"
WORK = ".ch-top [data-chact=workspace]"
FILES = ".wk-dsh-actions [data-chact=openDshFiles]"
TERM = ".wk-dsh-actions [data-chact=openDshTerm]"
STUB = r"""() => {
  window.h=Chat._internal.dshHost;
  window.T={
    native:workRequest, catalog:'ok', open:[], closed:[], input:[], dirs:[], reads:[], prompts:[],
    delayDir:false, delayOpen:false, rejectRead:false,
    term:(id,data)=>__dshNativeEvent([{kind:'terminal',id,data}]),
    follow:e=>__dshNativeEvent([__evWrap(h.cur().dshSessionId,e)]),
    snapshot:{type:'snapshot',writable:true,sequence:2,info:{state:'running'},screen:'groups: cannot find name for group ID 1234\nshell$ '},
    notes:[]
  };
  window.addEventListener('unhandledrejection',e=>T.notes.push('unhandled: '+e.reason));
  window.workRequest = (op,args={},ms) => {
    if(op==='dsh_state' && T.status)return Promise.resolve(T.status);
    if(op==='dsh_rpc'){
      const m=args.method,a=args.args||{};
      if(m==='session/modelCatalog'){
        T.lookups=(T.lookups||0)+1;
        if(T.catalog==='delayed')return new Promise(resolve=>{T.resolveCatalog=resolve;});
        if(T.catalog==='fail')return Promise.reject(new Error('fixture failed'));
        if(T.catalog==='empty')return Promise.resolve({groups:[]});
        const models=Array.from({length:9},(_,i)=>({id:'id-probe-'+i,name:'Visible '+i}));
        if(T.literalModel)models[0].name=T.literalModel;
        models.push(models[1]);
        const groups=[{id:'llm-local',name:'Provider A',models}];
        if(T.mixed)groups.push({id:'imported-2',name:'Provider B',models:[models[1]]});
        return Promise.resolve({groups,
          default:{provider:'llm-local',model:'id-probe-0'}});
      }
      if(m==='session/list')return Promise.resolve({sessions:[]});
      if(m==='session/projections')return Promise.resolve({values:{permissions:{currentValue:'workspace-write'}}});
      if(m==='session/prompt' && T.rejectPrompt){
        T.prompts.push(a.request);
        return Promise.reject(new Error('not connected to local host'));
      }
      if(m==='workspaceFiles/list'){
        T.dirs.push(a.path);
        if(a.path==='.' && T.home)return Promise.resolve(T.home);
        if(a.path==='workspace' && T.brokenWorkspace)return Promise.reject(new Error('permission denied'));
        if(a.path==='slow' && T.delayDir)return new Promise(resolve=>{T.completeDir=resolve;});
        if(a.path==='broken')return Promise.reject(new Error('ENOENT'));
        const root=[
          {name:'.example',type:'directory'}, {name:'read.txt',type:'file',size:21},
          {name:'broken',type:'directory'}, {name:'slow',type:'directory'},
          {name:'..',type:'directory'}, {name:'bad/../prompt',type:'file'},
          {name:'foo\nbar',type:'file'}, {name:'notes',type:'directory'},
          {name:'0123456789'.repeat(16),type:'directory'}
        ];
        // Root path must never change to this untrusted response path.
        return Promise.resolve({path:'/unrelated',entries:a.path==='.'?root:
          [{name:'<untitled>.txt',type:'file',size:0}]});
      }
      if(m==='workspaceFiles/read'){
        T.reads.push([a.path,a.range.offset]);
        if(T.rejectRead)return Promise.reject(new Error('file unavailable'));
        if(T.delayRead)return new Promise(resolve=>{T.completeRead=resolve;});
        if(a.path.startsWith('notes'))return Promise.resolve({text:'',lines:0,eof:true});
        return Promise.resolve(a.range.offset===1?
          {text:'A\nB',lines:2,offset:1,version:'1',eof:false}:
          {text:'C',lines:1,offset:3,version:T.changed?'2':'1',eof:true});
      }
    }
    if(op==='dsh_term_open'){
      T.open.push(args.id);
      const res={id:args.id,attached:true,requireSnapshot:true};
      if(T.delayOpen)return new Promise(resolve=>{T.completeOpen=()=>resolve(res);});
      if(T.early)T.term(args.id,T.snapshot);
      return Promise.resolve(res);
    }
    if(op==='dsh_term_close'){T.closed.push(args.id);return Promise.resolve({closed:true});}
    if(op==='dsh_term_input'){
      T.input.push(args);
      if(T.transportFail)return Promise.reject(new Error('not delivered'));
      if(T.earlyAck)T.term(args.id,{type:'ack',sequence:T.last});
      return Promise.resolve({sent:true,lastSequence:T.last||1});
    }
    return T.native(op,args,ms);
  };
}"""


def scene(browser, errors, active=True):
    pg = W["scene"](browser)
    pg.set_default_timeout(5200)
    pg.on("pageerror", lambda error: errors.append(str(error)))
    pg.evaluate(W["fusion"])
    pg.evaluate(W["MOCK"])
    pg.evaluate(STUB)
    pg.click('[data-tab=chat]')
    pg.wait_for_selector('.ch-launch')
    if active:
        pg.click('.ch-launch [data-chact=openDsh]')
        pg.wait_for_selector('.ch-body .ch-md')
    return pg


def close(pg):
    assert not pg.evaluate("T.notes")
    pg.close()


def back(pg):
    assert pg.evaluate("window.__onBack()")


def fit(pg, selector):
    assert pg.eval_on_selector(selector, """el => {
      const r=el.getBoundingClientRect();
      return r.left>=-1 && r.right<=innerWidth+1 && el.scrollWidth<=el.clientWidth+1;
    }"""), f"horizontal overflow in {selector}"


def test_models(browser, errors):
    pg = scene(browser, errors, False)
    pg.evaluate("""() => {
        h.cur().engine='dsh';
        T.status={phase:'idle',enginePhase:'idle',linuxReady:true};
        h.render(); __dshCalls.length=0;
    }""")
    pg.click(WORK)
    pg.wait_for_selector('#wkDshSub[data-state=idle]')
    assert pg.evaluate("!__dshCreated && !__dshCalls.some(c=>['dsh_rpc','dsh_connect'].includes(c.op))")
    assert '设置权限' in pg.inner_text('#wkDshPermBox')
    pg.evaluate("T.status.enginePhase='ready'")
    pg.click('#wkDshSub')
    pg.wait_for_selector('#wkDshSub[data-state=ready]')
    pg.locator('.wk-dsh-actions [data-chact=dshModels]').click()
    pg.wait_for_selector('#chDshCat .ch-dmodel')
    assert pg.evaluate("!__dshCreated")
    for w, ht in [(320, 580), (390, 820), (412, 869)]:
        pg.set_viewport_size({"width": w, "height": ht})
        fit(pg, ".ch-sub")
    rows = pg.locator("#chDshCat .ch-dmodel:visible")
    assert rows.count() == 5
    pg.click('[data-dsh-more]')
    assert rows.count() == 9
    pg.click('[data-dsh-more]')
    pg.fill("#chModelSearch", "id-probe-8")
    assert rows.count() == 1 and 'Visible 8' in rows.first.inner_text()
    pg.fill("#chModelSearch", "no-such-model")
    assert rows.count() == 0 and pg.is_visible('[data-dsh-empty]')
    pg.fill("#chModelSearch", "")
    pg.evaluate("T.catalog='fail'")
    pg.click("[data-dsh-reload]")
    pg.wait_for_selector('.ch-dcatalog-note >> text=列表刷新失败')
    assert rows.count() == 5
    pg.evaluate("T.catalog='empty'")
    pg.click("[data-dsh-reload]")
    pg.wait_for_selector('.ch-dcatalog-note >> text=还没有可选模型')
    pg.evaluate("T.catalog='ok'")
    pg.click("[data-dsh-reload]")
    assert rows.count() == 5
    rows.last.click()
    pg.wait_for_function("h.cur().dshModel?.model==='id-probe-4'")
    assert pg.evaluate("__dshCreated===1 && __mockSelectCalls.length===1")
    pg.click('.ch-top [data-chact=model]')
    assert 'Visible 4' in rows.first.inner_text() and rows.first.get_attribute("aria-pressed") == "true"
    assert 'Provider A' in pg.inner_text('#chDshSource') and not rows.first.locator('small').is_visible()
    rows.first.get_by_text('Visible 4').wait_for()
    assert pg.get_by_role('button', name='Visible 4 Provider A', exact=True).is_visible()
    pg.evaluate('T.mixed=true')
    pg.click('[data-dsh-reload]')
    pg.wait_for_selector('#chDshCat [data-chpv^="imported-2/"]', state='attached')
    assert rows.count()==5 and not rows.first.locator('small').is_visible()
    pg.click('[data-dsh-more]')
    assert rows.count()==10 and rows.first.locator('small').is_visible()
    pg.fill('#chModelSearch','id-probe-1')
    assert rows.count()==2 and rows.locator('small:visible').all_text_contents()==['Provider A','Provider B']
    pg.fill('#chModelSearch','Provider B')
    assert rows.count()==1 and 'Provider B' in rows.first.inner_text()
    pg.fill('#chModelSearch','Provider A')
    assert rows.count()==9 and not rows.first.locator('small').is_visible()
    close(pg)
    print("PASS passive toolbox, status refresh, catalog retry, search by ID, duplicate rows, selected model")


def test_import(browser, errors):
    pg = scene(browser, errors, False)
    pg.evaluate("""() => {
       Native.hasSecret=()=>false;
       Chat._internal.cfg.apiServices=[];
    }""")
    pg.click('.ch-top [data-chact=model]')
    pg.click('[data-chpick=dshImport]')
    assert pg.locator('.ch-dimp [data-dimp]').count() == 0
    pg.click('[data-dimp-settings]')
    pg.wait_for_selector('#chKey')
    assert pg.input_value('#chKey') == '' and pg.evaluate("!__dshCreated && !__dshPrompts.length")
    close(pg)

    pg = scene(browser, errors, False)
    pg.set_viewport_size({"width":320,"height":530})
    pg.evaluate("""() => {
        T.imports=[];
        const old=workRequest;
        Native.hasSecret=id=>id.startsWith('svc_');
        const cfg=Chat._internal.cfg;
        cfg.apiServices=[
          {id:'svc_xyz_001',base:'https://one.example/v1',label:'one.example'},
          {id:'svc_xyz_002',base:'https://one.example/v1',label:'one.example'},
          {id:'svc_xyz_003',base:'https://notvalid.example/v1?forbidden=yes',label:'invalid'}
        ];
        window.workRequest=(op,a,ms)=>{
            if(op!=='dsh_import_service')return old(op,a,ms);
            T.imports.push(a);
            return new Promise((resolve,reject)=>{
              T.complete=()=>resolve({route:a.route,modelCount:2,defaultModel:'id-probe-0'});
              T.reject=()=>reject(new Error('offline'));
            });
        };
    }""")
    pg.click('.ch-top [data-chact=model]')
    pg.click('[data-chpick=dshImport]')
    pg.wait_for_selector('.ch-dimp')
    fit(pg,'.ch-dimp')
    rows = pg.locator('.ch-dimp [data-dimp]')
    assert rows.count()==2 and 'forbidden' not in pg.inner_text('.ch-dimp')
    assert rows.first.inner_text() != rows.last.inner_text()
    pg.evaluate("""() => {
        T.catalog='fail';
        const b=document.querySelector('[data-dimp]');
        b.click(); b.click();
    }""")
    assert rows.first.is_disabled() and rows.last.is_disabled()
    pg.evaluate("T.complete()")
    pg.wait_for_selector('[data-dimp-refresh]')
    assert '已导入' in rows.first.inner_text()
    assert '导入失败' not in pg.inner_text('.ch-dimp')
    pg.click('[data-dimp-refresh]')
    assert rows.first.is_disabled() and pg.evaluate("T.imports.length===1")
    pg.evaluate("T.catalog='ok'")
    pg.click('[data-dimp-refresh]')
    pg.wait_for_selector('[data-dimp-done]')
    assert pg.evaluate("T.imports.length===1 && !('key' in T.imports[0]) && T.imports[0].serviceId==='svc_xyz_001'")
    assert pg.locator('#chDshCat .ch-dmodel').count()==9
    rows.last.click()
    pg.evaluate('T.reject()')
    pg.wait_for_selector('.ch-dimp-msg:has-text("导入失败")')
    assert rows.first.is_disabled() and rows.last.is_enabled()
    rows.last.click()
    pg.evaluate('T.complete()')
    pg.wait_for_selector('[data-dimp-done]')
    assert pg.evaluate("T.imports.length===3 && T.imports[2].route!==T.imports[0].route && !__dshCreated")
    pg.click('[data-dimp-done]')
    pg.wait_for_selector('.ch-dimp',state='detached')
    assert pg.is_visible('#chDshCat .ch-dmodel')
    close(pg)
    print("PASS provider setup shortcut, invalid URL filtering, single import per click, separate catalog retry")


def test_entry(browser, errors):
    pg = scene(browser, errors)
    pg.fill(CHAT, "入口测试草稿")
    pg.evaluate("T.thread=h.cur();T.sid=T.thread.dshSessionId;T.count=__dshCreated")
    current = '#tabs [aria-current=page]'
    pg.click('#tabs [data-tab=mine]')
    for i in range(2):
        pg.wait_for_selector('#mineDsh')
        assert pg.get_attribute(current,'data-tab') == 'mine'
        pg.click('#mineDsh')
        pg.wait_for_selector('.ch:not([hidden]) .ch-top')
        assert pg.get_attribute(current,'data-tab') == 'chat'
        assert pg.input_value(CHAT) == "入口测试草稿"
        assert pg.evaluate("h.cur()===T.thread && h.cur().dshSessionId===T.sid && __dshCreated===T.count")
        back(pg)
        pg.wait_for_selector('.ch:not([hidden]) .ch-top', state='hidden')
    assert pg.get_attribute(current,'data-tab') == 'mine'
    pg.click('#tabs [data-tab=chat]')
    assert pg.get_attribute(current,'data-tab') == 'chat'
    assert pg.input_value(CHAT) == "入口测试草稿"
    assert pg.evaluate("!__dshPrompts.length")
    close(pg)
    print("PASS Mine to DSH and Back, correct tab, same session and draft, no extra requests")


def test_startup(browser, errors):
    pg = scene(browser, errors, False)
    pg.evaluate("""() => {
        h.cur().engine='dsh';
        T.status={phase:'idle',linuxReady:true,enginePhase:'idle'};
        h.render();
        const old=workRequest;
        T.starts=0;
        window.workRequest=(op,a,ms)=>{
            if(op==='dsh_connect'){
                T.starts++;
                T.status={phase:'installing',enginePhase:'starting',linuxReady:false,
                    installPhase:'正在展开 Linux 运行环境',progress:1};
                return new Promise(resolve=>{T.start=()=>{
                    T.status={phase:'ready',enginePhase:'ready',linuxReady:true,connected:true};
                    resolve(T.status);
                }});
            }
            return old(op,a,ms);
        };
    }""")
    pg.click(WORK)
    pg.wait_for_selector('#wkDshSub[data-state=idle]')
    # A newly opened WebSocket still needs its mux ready handshake.
    pg.evaluate("T.status={connected:true,ready:false,phase:'connecting',linuxReady:true}")
    pg.click(TERM)
    pg.wait_for_selector('.ch-dterm [data-dsh-startup]:has-text("1%")')
    assert pg.is_disabled('[data-dt-in]') and not pg.is_visible('[data-dt-out]')
    assert '100%' not in pg.inner_text('.ch-dterm')
    back(pg)
    pg.wait_for_selector(".ch-dterm", state="detached")
    pg.click(FILES)
    pg.wait_for_selector('.ch-dfiles [data-dsh-startup]:has-text("1%")')
    assert pg.evaluate("T.starts===1&&!__dshCreated&&T.open.length===0")
    pg.evaluate("T.status.progress=23")
    pg.wait_for_selector('.ch-dfiles [data-dsh-startup]:has-text("23%")')
    pg.evaluate("T.start()")
    pg.wait_for_selector('[data-df-rel="read.txt"]')
    assert pg.evaluate("T.starts===1&&__dshCreated===1&&!T.open.length")
    back(pg)
    pg.wait_for_selector('#wkDshSub[data-state=ready]')
    pg.wait_for_selector('#wkDshPermBox:has-text("工作区写入")')
    assert not pg.is_visible('#chDshStatusText')
    close(pg)
    print("PASS slow startup, accurate progress, return, one connection, no orphan terminal and live status")


def test_late_follow(browser, errors):
    pg = scene(browser, errors)
    pg.evaluate("""() => {
        const normal=workRequest;
        T.follows=[];
        window.workRequest=(op,a,ms)=>{
            if(op==='dsh_follow') return new Promise((resolve,reject)=>T.follows.push({resolve,reject,id:a.sessionId}));
            return normal(op,a,ms);
        };
        T.drop=()=>ChatDshFusion.handlePayload({kind:'mux-closed'});
        T.drop();
    }""")
    pg.wait_for_function('T.follows.length===1')
    pg.evaluate("T.drop()")
    pg.wait_for_function('T.follows.length===2',timeout=2400)
    assert pg.evaluate('T.follows.every(x=>x.id===h.cur().dshSessionId)')
    pg.evaluate("""() => {
        T.follows[1].resolve({following:true});
        T.follows[0].reject(new Error('retired transport'));
    }""")
    pg.wait_for_timeout(2150)
    assert pg.evaluate('T.follows.length===2 && !T.prompts.length')
    assert pg.evaluate('ChatDshFusion._internal.rts[h.cur().dshSessionId].following')
    close(pg)
    print("PASS late subscription response cannot swallow or replace a new subscription, no prompt replay")


def test_groups(browser, errors):
    pg = scene(browser, errors, False)
    pg.click('.ch-top [data-chact=model]')
    pg.wait_for_selector('[data-dsh-reload]')
    assert pg.inner_text('[data-dsh-reload]') == '查看模型'
    assert pg.evaluate("!T.lookups && !__dshCreated && !__dshCalls.some(c=>c.op==='dsh_connect')")
    pg.click('[data-dsh-reload]')
    pg.wait_for_selector('#chDshCat .ch-dmodel')
    assert pg.evaluate("T.lookups === 1 && !__dshCreated")
    close(pg)

    pg = scene(browser, errors)
    pg.set_viewport_size({"width": 320, "height": 546})
    pg.evaluate("""() => {
        h.cur().dshModel={provider:'llm-local',model:'id-probe-5'};
        h.render();
    }""")
    pg.click('.ch-top [data-chact=model]')
    pg.click('.ch-sub [data-chact=modelPicker]')
    pick = '.ch-model-picker '
    pg.wait_for_selector(pick + '.lopt.on')
    assert 'Visible 5' in pg.locator(pick + '.lopt').first.inner_text()
    assert pg.locator(pick + '.lopt.on').count() == 1
    assert 'Visible 0' in pg.locator(pick + '.lopt:has(.lopt-badge)').first.inner_text()
    # A selection may change the engine's catalog default. Never reassign the
    # reset badge to a selection that won't be picked by the reset button.
    assert pg.evaluate("""() => {
        let cat=ChatDshFusion.cachedCatalog();
        cat.default={provider:'llm-local',model:'id-probe-5'};
        let items=ChatDshFusion.pickerItems(h.cur());
        let fresh={engine:'dsh',dshModel:null};
        return ChatDshFusion.modelLabel(fresh)==='id-probe-5' &&
          ChatDshFusion.modelLabel(fresh)===ChatDshFusion.imageTarget(fresh).model &&
          items[0].sub==='Visible 0' && items.filter(x=>x.badge).map(x=>x.modelId).join()==='id-probe-0';
    }""")
    back(pg)
    pg.wait_for_selector(pick + '.lopt.on', state='detached')
    pg.fill('#chModelSearch', 'id-probe-7')
    pg.click('.ch-sub [data-chact=modelPicker]')
    pg.click(pick + '.ld-gchip:has-text("Provider A")')
    y = pg.locator(pick + '.ld-search').bounding_box()['y']
    pg.fill(pick + '.ld-search', 'id-probe-7')
    assert pg.locator(pick + '.lopt').count() == 1
    assert abs(pg.locator(pick + '.ld-search').bounding_box()['y'] - y) < 1
    pg.evaluate("T.catalog='delayed'")
    pg.click(pick + '[data-mp-act=refresh]')
    pg.wait_for_function("!!T.resolveCatalog")
    assert pg.is_disabled(pick + '[data-mp-act=refresh]')
    pg.evaluate("""T.resolveCatalog({groups:[
      {id:'llm-other',name:'Provider B',models:[{id:'id-probe-7',name:'Other'}]},
      {id:'llm-local',name:'Provider A',models:[{id:'id-probe-7',name:'Renamed 7'},
        {id:'id-probe-5',name:'Visible 5'}]}
    ]})""")
    pg.wait_for_selector(pick + '.lopt:has-text("Renamed 7")')
    assert pg.input_value(pick + '.ld-search') == 'id-probe-7'
    assert pg.locator(pick + '.lopt').count() == 1
    pg.fill(pick + '.ld-search', '')
    assert pg.locator(pick + '.lopt').count() == 2
    assert 'Visible 5' in pg.locator(pick + '.lopt.on').inner_text()
    fit(pg, pick + '.ch-model-picker-actions')
    pg.click(pick + '[data-mp-act=back]')
    assert pg.input_value('#chModelSearch') == 'id-probe-7'
    assert 'Renamed 7' in pg.inner_text('#chDshCat')
    pg.click('#chDshPermBox button')
    opts = pg.locator('.ch-permission-picker .lopt')
    opts.first.wait_for()
    assert opts.count() == 3 and '只读' in opts.first.inner_text()
    assert '完整权限' in opts.last.inner_text() and '单独授权' in opts.last.inner_text()
    assert pg.locator('.ch-permission-picker .lopt svg').count() >= 3
    fit(pg, '.ch-permission-picker .lopt:last-child')
    back(pg)
    pg.wait_for_selector('#chDshPermBox button')
    close(pg)
    print("PASS ordinary chat lazy startup, grouped model filter, delayed update, exact selection and permission picker")


def test_files(browser, errors):
    pg = scene(browser, errors)
    pg.click('[data-chact=attach]')
    assert pg.inner_text('[data-ch-device-file]') == '手机文件'
    pg.click('[data-ch-engine-shortcut]')
    pg.wait_for_selector('[data-df-rel="read.txt"]')
    assert pg.locator('[data-df-open]').count() == 5
    assert pg.locator('[data-df-open]').first.get_attribute('data-df-dir') == "1"
    assert not pg.locator('[data-df-rel=".example"]').count()
    pg.click("[data-df-hidden]")
    pg.wait_for_selector('[data-df-rel=".example"]')
    pg.click("[data-df-hidden]")
    pg.set_viewport_size({"width": 320, "height": 640})
    fit(pg, '.ld-body')
    pg.click('[data-df-rel^="0123"]')
    pg.wait_for_selector('[data-df-crumb^="0123"]')
    fit(pg, '.ch-dcrumbs')
    back(pg)
    pg.click('[data-df-rel="broken"]')
    err = pg.locator('.ch-dfiles .err')
    err.wait_for()
    assert not pg.locator('[data-df-open]').count()
    assert '空的' not in pg.inner_text('.ch-dfiles')
    back(pg)
    pg.evaluate("T.delayDir=true")
    pg.click('[data-df-rel="slow"]')
    pg.wait_for_function("!!T.completeDir")
    back(pg)
    pg.wait_for_selector('[data-df-rel="read.txt"]')
    pg.evaluate("T.completeDir({entries:[{type:'file',name:'late'}]})")
    assert not pg.locator('[data-df-rel*=late]').count()
    pg.evaluate("T.delayRead=true")
    pg.click('[data-df-rel="read.txt"]')
    pg.wait_for_function("!!T.completeRead")
    assert pg.is_disabled('[data-df-ref]')
    back(pg)
    pg.evaluate("T.delayRead=false;T.completeRead({text:'late',lines:1,eof:true});T.rejectRead=true")
    pg.click('[data-df-rel="read.txt"]')
    err.wait_for()
    assert pg.is_disabled('[data-df-ref]') and not pg.locator('.ch-dfile-pre').count()
    pg.evaluate("T.rejectRead=false")
    pg.click('[data-df-retry]')
    assert pg.text_content('.ch-dfile-pre') == 'A\nB'
    pg.evaluate("T.changed=true")
    pg.click('[data-df-more]')
    err.wait_for()
    assert '已修改' in err.inner_text() and pg.is_disabled('[data-df-ref]')
    pg.evaluate("T.changed=false")
    pg.click('[data-df-retry]')
    pg.click('[data-df-more]')
    assert pg.text_content('.ch-dfile-pre') == 'A\nB\nC'
    assert pg.evaluate("T.reads.slice(-2)") == [["read.txt", 1], ["read.txt", 3]]
    back(pg)
    pg.click('[data-df-rel="notes"]')
    pg.click('[data-df-rel="notes/<untitled>.txt"]')
    assert pg.is_visible('text=空文件') and pg.is_enabled('[data-df-ref]')
    back(pg)
    assert pg.is_visible('[data-df-rel="notes/<untitled>.txt"]')
    back(pg)
    pg.click('[data-df-rel="read.txt"]')
    pg.click('[data-df-ref]')
    pg.wait_for_selector(".ch-dfiles", state="detached")
    assert pg.input_value(CHAT) == "@read.txt " and pg.evaluate('!__dshPrompts.length')
    close(pg)

    pg = scene(browser, errors, False)
    pg.fill(CHAT, "保留草稿")
    pg.click(WORK)
    pg.click(FILES)
    pg.click('[data-df-rel="read.txt"]')
    assert not pg.evaluate("h.cur().engine==='dsh'")
    assert '切换到 DSH' in pg.inner_text('[data-df-ref]')
    pg.click('[data-df-ref]')
    pg.wait_for_selector(".ch-dfiles", state="detached")
    assert pg.input_value(CHAT) == "保留草稿 @read.txt "
    assert pg.evaluate("!__dshPrompts.length && h.cur().engine==='dsh'")
    close(pg)
    print("PASS workspace back, hidden files, stale requests, paging, versions, explicit reference without auto-send")


def test_workspace_landing(browser, errors):
    pg = scene(browser, errors)
    pg.evaluate("T.home={entries:[{type:'directory',name:'workspace'},{type:'file',name:'.hidden'}]}")
    pg.click(WORK)
    pg.click(FILES)
    root = '[data-df-crumb="."]'
    row = '[data-df-rel="workspace"]'
    entry = '[data-df-rel="workspace/<untitled>.txt"]'
    pg.wait_for_selector(entry)
    assert pg.evaluate('T.dirs') == ['.', 'workspace']
    back(pg)
    pg.wait_for_selector('.ch-dfiles', state='detached')
    pg.click(FILES)
    pg.wait_for_selector(entry)
    pg.click(root)
    pg.wait_for_selector(row)
    pg.click('[data-df-refresh]')
    pg.wait_for_selector(row)
    pg.click('[data-df-hidden]')
    assert pg.is_visible('[data-df-rel=".hidden"]')
    pg.click(row)
    pg.wait_for_selector(entry)
    back(pg)
    pg.wait_for_selector(row)
    back(pg)
    pg.evaluate("T.brokenWorkspace=true")
    pg.click(FILES)
    pg.wait_for_selector('.ch-dfiles .err')
    back(pg)
    pg.wait_for_selector(row)
    back(pg)
    pg.evaluate("T.brokenWorkspace=false;T.home.truncated=true")
    pg.click(FILES)
    pg.wait_for_selector(row)
    back(pg)
    pg.evaluate("T.home.truncated=false;T.home.entries.push({name:'keep.txt',type:'file'})")
    pg.click(FILES)
    pg.wait_for_selector('[data-df-rel="keep.txt"]')
    assert pg.is_visible(row) and pg.evaluate("!T.reads.length && !__dshPrompts.length")
    close(pg)
    print("PASS workspace opens directly, explicit root, Back, refresh, hidden items, partial and mixed listings")


def test_terminal(browser, errors):
    pg = scene(browser, errors)
    pg.click(WORK)
    pg.evaluate("T.delayOpen=true")
    pg.click(TERM)
    pg.wait_for_function("!!T.completeOpen")
    assert pg.is_disabled('[data-dt-send]') and pg.is_disabled('[data-dt-in]')
    pg.evaluate("ChatDshFusion.openTerminalSheet(h.cur())")
    assert len(pg.evaluate("T.open")) == 1
    back(pg)
    pg.wait_for_selector(".ch-dterm", state="detached")
    pg.evaluate("T.delayOpen=false")
    pg.click(TERM)
    pg.wait_for_function("T.open.length===2")
    pg.evaluate("T.completeOpen()")
    pg.wait_for_function("T.closed.length===1 && T.closed[0]===T.open[0]")
    assert pg.is_disabled('[data-dt-send]')
    pg.evaluate("T.term(T.open[1],T.snapshot)")
    inp, send = pg.locator('[data-dt-in]'), pg.locator('[data-dt-send]')
    out = pg.locator('[data-dt-out]')
    assert inp.is_enabled() and send.is_enabled()
    assert out.text_content() == 'shell$ ' and pg.is_visible('.ch-dterm-log')
    for width, height in [(320, 520), (390, 530), (412, 840)]:
        pg.set_viewport_size({'width': width, 'height': height})
        fit(pg, ".ld-body")
        assert pg.eval_on_selector('.ld-body', """el=>{
          const rect=el.getBoundingClientRect();
          return ['[data-dt-key]','[data-dt-in]','[data-dt-send]'].every(s=>{
            const r=el.querySelector(s).getBoundingClientRect();
            return r.top>=rect.top-1 && r.bottom<=rect.bottom+1;
          });
        }""")
    inp.fill("draft")
    inp.evaluate("""el => ['isComposing','repeat'].forEach(field=>el.dispatchEvent(
        new KeyboardEvent('keydown',{key:'Enter',bubbles:true,[field]:true})))""")
    assert not pg.evaluate('T.input.length')
    pg.evaluate("T.transportFail=true")
    inp.press('Enter')
    pg.wait_for_selector('[data-dt-st] >> text=发送失败')
    assert inp.input_value() == 'draft'
    pg.evaluate('T.transportFail=false;T.last=2')
    send.click()
    assert send.is_disabled() and inp.input_value() == 'draft'
    inp.press('Enter')
    pg.evaluate("T.term(T.open[1],{type:'ack',sequence:1})")
    assert inp.input_value() == 'draft' and pg.evaluate('T.input.length===2')
    inp.fill("next draft")
    pg.evaluate("T.term(T.open[1],{type:'ack',sequence:2})")
    assert inp.input_value() == 'next draft' and send.is_enabled()
    pg.evaluate("T.last=3;T.earlyAck=true")
    inp.press('Enter')
    assert inp.input_value() == ''
    pg.evaluate(r"""() => {
       T.term(T.open[1], {type:'output',sequence:3,data:'groups: cannot find name for group ID 1234\n'});
       T.term(T.open[1], {type:'output',sequence:3,data:'duplicate'});
       T.term(T.open[1], {type:'output',sequence:5,data:'gap'});
    }""")
    assert 'group ID 1234' in out.text_content() and 'duplicate' not in out.text_content()
    assert '部分输出' in out.text_content()
    pg.evaluate("T.last=4;T.earlyAck=false")
    inp.fill("keep")
    send.click()
    pg.evaluate("T.term(T.open[1],{type:'ack',sequence:4,refusal:'read-only'})")
    assert inp.input_value() == 'keep' and send.is_disabled()
    assert pg.locator('[data-dt-retry]').is_visible() and pg.locator('[data-dt-retry]').is_enabled()
    pg.evaluate("T.term(T.open[1],{type:'state',info:{state:'exited',exitCode:2},writable:false})")
    assert pg.is_visible('[data-dt-retry]') and '已结束' in out.text_content()
    pg.evaluate('T.early=true')
    pg.click('[data-dt-retry]')
    pg.wait_for_function("T.open.length===3 && !document.querySelector('[data-dt-in]').disabled")
    assert inp.input_value() == "keep" and out.text_content() == "shell$ "
    pg.evaluate("T.term(T.open[1],{type:'end'})")
    assert inp.is_enabled() and pg.evaluate("T.input.length===4")
    pg.evaluate('T.last=1;T.earlyAck=false')
    inp.fill('unconfirmed')
    send.click()
    assert send.is_disabled()
    pg.evaluate("T.term(T.open[2],{type:'end',error:'socket closed'})")
    retry = pg.locator('[data-dt-retry]')
    assert retry.is_visible() and retry.is_enabled() and '未收到确认' in out.text_content()
    pg.evaluate("T.term(T.open[2],{type:'ack',sequence:1})")
    assert inp.input_value() == 'unconfirmed'
    retry.click()
    pg.wait_for_function("T.open.length===4 && !document.querySelector('[data-dt-in]').disabled")
    assert inp.input_value() == 'unconfirmed' and pg.evaluate("T.input.length===5")
    back(pg)
    pg.wait_for_function("T.closed.length===4")
    assert pg.evaluate("T.closed.every((v,i)=>v===T.open[i])")
    close(pg)
    print("PASS terminal late open, IME, transport, early ACK, multiple ACKs, refusal, exit, reconnect and isolation")


def test_editor(browser, errors):
    pg = scene(browser, errors)
    pg.evaluate("""() => {
      T.follow(__usrMsg(4,'older','原始问题'));
      T.follow(__rec('turn/start',5,{turn:1}));
      T.follow(__asstMsg(6,1,1,'已完成任务'));
      T.follow(__rec('turn/end',7,{turn:1}));
    }""")
    edit = pg.locator('.ch-body [data-chretry]').last
    edit.wait_for()
    assert "编辑重发" in edit.inner_text()
    length = pg.evaluate("h.cur().msgs.length")
    pg.fill(CHAT, '新内容')
    edit.click()
    assert pg.input_value(CHAT) == '新内容'
    pg.fill(CHAT, '')
    edit.click()
    assert pg.input_value(CHAT) == '原始问题'
    assert pg.evaluate("!__dshPrompts.length && !Chat._internal.isBusy() && h.cur().msgs.length") == length
    pg.evaluate("T.rejectPrompt=true;ChatDshFusion.submit(h.cur(),'不会自动重发','chat')")
    pg.wait_for_selector('[data-ch-edit-prompt]')
    assert pg.evaluate("T.prompts.length===1 && !ChatDshFusion.isBusy(h.cur())")
    assert "发送未完成" in pg.inner_text('.ch-body')
    pg.evaluate("T.follow(__usrMsg(8,T.prompts[0].requestId,'不会自动重发'))")
    pg.wait_for_selector('[data-ch-edit-prompt]', state="detached")
    assert '发送未完成' not in pg.inner_text('.ch-body')
    assert pg.inner_text('.ch-body').count('不会自动重发') == 1
    assert pg.evaluate("T.prompts.length===1")
    pg.evaluate("""() => {
        ChatDshFusion.submit(h.cur(),'在排队中取消','chat');
        ChatDshFusion.stop(h.cur());
    }""")
    assert pg.input_value(CHAT) == '在排队中取消'
    assert pg.evaluate('T.prompts.length===1 && !__dshPrompts.length')
    close(pg)
    print("PASS DSH draft restoration, no destructive retry, late delivery confirmation, cancel before dispatch")


def test_commands(browser, errors):
    pg = scene(browser, errors, False)
    pg.evaluate("h.cur().engine='dsh';h.render()")
    pg.fill(CHAT, "/compact")
    pg.click('.ch-action')
    assert pg.input_value(CHAT) == "/compact"
    assert pg.evaluate("!__dshCreated && !__dshPrompts.length")
    pg.evaluate("""() => {
        const old=workRequest;
        window.workRequest=(op,a,ms)=>op==='dsh_follow'?Promise.resolve({}):old(op,a,ms);
    }""")
    pg.fill(CHAT, "/permission")
    pg.click('.ch-action')
    pg.wait_for_selector('.ch-launch .ch-dnotice:has-text("工作区写入")')
    assert pg.locator('.ch-launch .ch-q').count() == 6 and pg.evaluate("!h.cur().msgs.length")
    pg.click('.ch-launch [data-chact=dshPermission]')
    pg.wait_for_selector('.ch-permission-picker .lopt.on:has-text("工作区写入")')
    back(pg)
    pg.fill(CHAT, "/compact")
    pg.click('.ch-action')
    assert pg.input_value(CHAT) == "/compact"
    assert pg.evaluate("!!h.cur().dshSessionId && !__dshPrompts.length && !__dshCalls.some(c=>c.args?.method==='commands/execute')")
    close(pg)

    pg = scene(browser, errors)
    pg.evaluate("""() => {
        const old=workRequest;
        T.commands=[];
        window.workRequest=(op,a,ms)=>{
            if(op==='dsh_rpc' && a.method==='commands/execute'){
                T.commands.push(a.args);
                return new Promise(resolve=>{T.finish=res=>resolve({result:res})});
            }
            return old(op,a,ms);
        };
    }""")
    pg.fill(CHAT, "/permission")
    pg.click('.ch-action')
    pg.wait_for_selector('.ch-dnotice:has-text("当前执行权限")')
    pg.fill(CHAT, "/compact")
    pg.click('.ch-action')
    pg.wait_for_function("T.commands.length===1")
    pg.evaluate("ChatDshFusion.submit(h.cur(), '/compact', 'chat')")
    assert pg.evaluate("T.commands.length===1")
    pg.evaluate("T.finish({kind:'success',text:'<b>completed</b>'})")
    pg.wait_for_selector('.ch-dnotice:has-text("已压缩")')
    assert pg.locator(".ch-dnotice b").count() == 0
    pg.evaluate("""() => {
        T.follow(__usrMsg(55,'probe','后续任务'));
        T.follow(__asstMsg(56,2,1,'后续回复'));
    }""")
    pg.wait_for_selector('.ch-u:has-text("后续任务")')
    body = pg.inner_text('.ch-body')
    assert body.index("查询时权限") < body.index('completed') < body.index('后续任务'), body
    assert not pg.locator('.ch-body [data-dsh-permission-label]').count()
    assert pg.locator('.ch-dnotice').count() == 2 and not pg.locator('.ch-errmsg').count()
    pg.fill(CHAT, '/compact')
    pg.click('.ch-action')
    pg.wait_for_function("T.commands.length===2")
    pg.fill(CHAT, '新草稿')
    pg.evaluate("T.finish({kind:'error',text:'cannot compact'})")
    assert pg.input_value(CHAT) == '/compact\n新草稿'
    assert pg.locator('.ch-dnotice').count() == 2
    assert pg.evaluate("!__dshPrompts.length && T.commands.every(x=>x.line==='/compact'&&x.agentId===h.cur().dshSessionId)")
    close(pg)
    print("PASS slash commands, no prompts, no false success, timeline order, failure keeps draft")


def test_live_permission(browser, errors):
    pg = scene(browser, errors)
    pg.evaluate("""() => {
        const old = workRequest;
        T.pv = 'workspace-write';
        T.changes = [];
        window.workRequest = (op,a,ms) => {
            if(op==='dsh_rpc' && a.method==='session/list')
                return Promise.resolve({items:[{sessionId:h.cur().dshSessionId, projections:{
                    kind:'cached',values:{permissions:{currentValue:'danger-full-access'}}}}]});
            if(op==='dsh_rpc' && a.method==='commands/execute' && a.args.line.startsWith('/permission ')) {
                T.changes.push(a.args.line);
                return new Promise(resolve=>T.confirm=ok=>{
                    if(ok) T.pv=a.args.line.split(' ')[1];
                    resolve({result:{kind:'success'}});
                });
            }
            if(op==='dsh_rpc' && a.method==='session/projections')
                return Promise.resolve({values:{permissions:{currentValue:T.pv}}});
            return old(op,a,ms);
        };
    }""")
    button = '.ch-body [data-chact=dshPermission]'
    pg.fill(CHAT, '/permission')
    pg.click('.ch-action')
    pg.wait_for_selector('.ch-dnotice:has-text("当前执行权限：工作区写入")')
    pg.click(button)
    pg.click('.ch-permission-picker .lopt[data-value="read-only"]')
    pg.wait_for_function('T.changes.length===1')
    pg.wait_for_selector('.ch-dnotice:has-text("正在切换执行权限")')
    assert pg.is_disabled(button)
    pg.evaluate("T.confirm(true)")
    pg.wait_for_selector('.ch-dnotice:has-text("当前执行权限：只读")')
    pg.evaluate("h.render()")
    pg.wait_for_selector('.ch-dnotice:has-text("当前执行权限：只读")')
    pg.click(button)
    pg.wait_for_selector('.ch-permission-picker .lopt.on:has-text("只读")')
    pg.click('.ch-permission-picker .lopt[data-value="workspace-write"]')
    pg.wait_for_function('T.changes.length===2')
    pg.evaluate("T.confirm(false)")
    pg.wait_for_selector('.ch-dnotice:has-text("当前执行权限：只读")')
    assert pg.is_enabled(button)
    pg.evaluate("""() => {
        T.follow(__usrMsg(55,'probe','后续任务'));
        T.follow(__asstMsg(56,2,1,'后续回复'));
    }""")
    pg.wait_for_selector('.ch-u:has-text("后续任务")')
    assert '查询时权限：工作区写入' in pg.inner_text('.ch-body')
    assert not pg.locator(button).count()
    pg.fill(CHAT, '/permission')
    pg.click('.ch-action')
    pg.wait_for_selector('.ch-dnotice:has-text("当前执行权限：只读")')
    assert pg.locator(button).count() == 1 and pg.evaluate("!__dshPrompts.length")
    close(pg)
    print("PASS current permission tracks engine confirmation, history keeps original value, no stale actions")


def test_save_retry(browser, errors):
    pg = scene(browser, errors)
    pg.set_viewport_size({"width": 320, "height": 568})
    pg.evaluate("""() => {
        T.write=Native.writeFile;
        T.before=JSON.stringify(h.cur().msgs);
        Native.writeFile=(name,value)=>name!=='chat.json' && T.write(name,value);
    }""")
    pg.fill(CHAT, "请保留原文，稍后手动提交")
    pg.click(".ch-action")
    pg.wait_for_selector("#chSaveWarning")
    fit(pg, "#chSaveWarning")
    assert pg.input_value(CHAT) == "请保留原文，稍后手动提交"
    assert pg.evaluate("T.before===JSON.stringify(h.cur().msgs) && !__dshPrompts.length && !ChatDshFusion.isBusy(h.cur())")
    pg.click('#chSaveWarning button')
    assert pg.is_visible('#chSaveWarning')
    pg.evaluate("Native.writeFile=T.write")
    pg.click('#chSaveWarning button')
    assert not pg.is_visible("#chSaveWarning") and pg.evaluate("!__dshPrompts.length")
    assert pg.input_value(CHAT) == "请保留原文，稍后手动提交"
    pg.click(".ch-action")
    pg.wait_for_function("__dshPrompts.length===1")
    assert pg.evaluate("__dshPrompts[0].content[0].text==='请保留原文，稍后手动提交'")
    close(pg)
    print("PASS failed writes keep the original draft, retry only saves and never dispatches")


def test_dsh_history(browser, errors):
    pg = scene(browser, errors)
    pg.set_viewport_size({"width": 320, "height": 568})
    pg.evaluate("""() => {
        const old = workRequest;
        T.initial=h.cur(); T.count=h.sessions().length; T.history=[];
        T.wrong=false; T.reads=0; T.paused=false; T.pages=[];
        localStorage.setItem('lingda.dsh.archivedIds', '["archive"]');
        localStorage.setItem('lingda.dsh.deleting.removed', '1');
        window.workRequest=(op,a,ms)=>{
            if(op==='dsh_follow' && a.sessionId==='recovered') return Promise.resolve({});
            if(op==='dsh_rpc' && a.method==='session/page') {
                T.pages.push(a.args.request);
                return new Promise(r=>T.pageDone=r);
            }
            if(op!=='dsh_history')return old(op,a,ms);
            T.history.push(a);
            if(!a.sessionId) return Promise.resolve({items:[
                {sessionId:'archive'}, {sessionId:'removed'}, {sessionId:h.cur().dshSessionId},
                {sessionId:'__proto__'}, {sessionId:'../test'},
                {sessionId:'recovered',title:'<img src=x onerror=alert(1)>'+'标题'.repeat(70),updatedAt:1234567890},
                {sessionId:'recovered'}
            ]});
            T.reads++;
            const result={sessionId:T.wrong?'other':'recovered',snapshot:{type:'snapshot', cursor:7, hasMore:true,
                projections:{values:{modelSelection:{next:{provider:'provider',model:'route-proof'}}}},
                records:[__usrMsg(5,'past','找回测试问题'),__asstMsg(6,1,1,'找回测试回复')]}};
            if(T.paused) return new Promise(r=>T.done=()=>r(result));
            return Promise.resolve(result);
        };
    }""")
    entry = '[data-chpick=dshHistory]'
    choice = '.ch-recovery [data-restore-row]'
    pg.fill(CHAT, "旧草稿继续保留")
    pg.click('.ch-menu')
    pg.click('[data-chact=sessions]')
    fit(pg, '.ch-history-heading')
    assert pg.evaluate("!T.history.length")
    pg.click(entry)
    pg.wait_for_selector(choice)
    assert pg.locator(choice).count() == 1 and not pg.locator(choice + ' img').count()
    fit(pg, '.ch-recovery')
    pg.evaluate("T.paused=true")
    pg.click(choice)
    pg.wait_for_function("T.reads===1")
    back(pg)
    pg.wait_for_selector(".ch-history-heading")
    pg.evaluate("T.done()")
    assert pg.evaluate("T.initial===h.cur() && h.sessions().length===T.count")
    pg.evaluate("T.paused=false;T.wrong=true")
    pg.click(entry)
    pg.click(choice)
    pg.wait_for_selector('.ch-recovery [role=alert]')
    assert pg.evaluate("T.initial===h.cur() && h.sessions().length===T.count")
    pg.evaluate("""() => {
        T.wrong=false; T.write=Native.writeFile;
        Native.writeFile=(n,v)=>n!=='chat.json' && T.write(n,v);
    }""")
    pg.click(entry)
    pg.click(choice)
    pg.wait_for_selector('.ch-recovery [role=alert]:has-text("原会话仍在")')
    assert pg.evaluate("T.initial===h.cur() && h.sessions().length===T.count")
    pg.evaluate("Native.writeFile=T.write")
    pg.click(entry)
    pg.click(choice)
    pg.wait_for_selector('.ch-u:has-text("找回测试问题")')
    pg.wait_for_selector('.ch-md:has-text("找回测试回复")')
    assert pg.evaluate("""() => {
        const saved=JSON.parse(Native.readFile('chat.json'));
        return saved.curId===h.cur().id && h.cur().engine==='dsh' && h.cur().dshModel.model==='route-proof' &&
            saved.sessions.filter(s=>s.dshSessionId==='recovered').length===1 &&
            saved.sessions.length===T.count+1 && !__dshPrompts.length;
    }""")
    earlier = '#chEarlier button'
    pg.eval_on_selector('.ch-body', 'el=>el.scrollTop=0')
    pg.wait_for_selector(earlier)
    pg.click(earlier)
    pg.wait_for_function("T.pages.length===1")
    assert pg.is_disabled(earlier)
    assert pg.evaluate("T.pages[0]") == {
        "address": {"kind":"session", "sessionId":"recovered"},
        "throughSeq":7, "beforeSeq":5, "maxMessages":80,
    }
    pg.evaluate("T.pageDone({records:[__usrMsg(5,'past','重复边界')],hasMore:true})")
    pg.wait_for_function("!document.querySelector('#chEarlier button').disabled")
    assert '重复边界' not in pg.inner_text('.ch-body')
    pg.click(earlier)
    pg.wait_for_function("T.pages.length===2")
    pg.evaluate("""T.pageDone({records:[
        __usrMsg(1,'old','更早问题'),__asstMsg(2,0,1,'更早回答'),
        __usrMsg(5,'past','重复边界')],hasMore:false})""")
    pg.wait_for_selector('.ch-u:has-text("更早问题")')
    assert not pg.is_visible(earlier)
    pg.evaluate("h.render()")
    assert pg.evaluate("""() => {
        const content=JSON.parse(Native.readFile('chat.json')).sessions.find(s=>s.id===h.cur().id).msgs.map(m=>m.content);
        return content.join(',')==='更早问题,更早回答,找回测试问题,找回测试回复' && !h.cur().dshEarlier &&
            h.cur().msgs.map(m=>m.content).join(',')===content.join(',') && !__dshPrompts.length;
    }""")
    pg.click('.ch-menu')
    pg.click('[data-chact=sessions]')
    pg.click(entry)
    pg.wait_for_selector('.ch-recovery:has-text("没有需要找回")')
    pg.click('.ch-sub [data-chact=close]')
    pg.wait_for_selector('.ch-history-heading')
    pg.click('[data-chpick=open]')
    assert pg.input_value(CHAT) == '旧草稿继续保留' and pg.evaluate("!__dshPrompts.length")
    close(pg)
    print("PASS opt-in DSH history recovery, paging, duplicates, close, wrong session, failed writes, old draft preserved")


def test_long_history(browser, errors):
    pg = scene(browser, errors)
    pg.set_viewport_size({"width":320,"height":600})
    pg.evaluate("""() => {
        const old=workRequest;
        T.initial=h.cur(); T.pages=[];
        T.rows=(first,n)=>Array.from({length:n},(_,i)=>{
            const seq=first+i;
            return seq%2 ? __usrMsg(seq,'req'+seq,'问题'+seq) : __asstMsg(seq,seq/2,1,'解答'+seq);
        });
        T.openPage=()=>__dshNativeEvent([{kind:'follow',sessionId:T.initial.dshSessionId,
            data:{type:'snapshot',cursor:164,records:T.rows(85,80),hasMore:true,projections:{values:{running:false}}}}]);
        T.initial.msgs=[];
        T.initial.dshEarlier={before:85,through:164};
        window.workRequest=(op,a,ms)=>{
            if(op==='dsh_rpc' && a.method==='session/page') {
                T.pages.push(a.args.request.beforeSeq);
                return new Promise(r=>T.done=r);
            }
            return old(op,a,ms);
        };
        T.openPage();
    }""")
    pg.wait_for_function("h.cur().msgs.length===80")
    pg.wait_for_selector('.ch-md:has-text("解答164")')
    button = '#chEarlier button'
    assert not pg.is_visible(button)
    pg.eval_on_selector(".ch-body","el=>el.scrollTop=0")
    pg.wait_for_selector(button)
    y = pg.locator('.ch-u:has-text("问题85")').bounding_box()['y']
    pg.click(button)
    pg.wait_for_function('T.pages.length===1')
    pg.evaluate("""() => {
        T.write=Native.writeFile;
        Native.writeFile=(n,v)=>n!=='chat.json' && T.write(n,v);
        T.done({records:T.rows(5,80),hasMore:true});
    }""")
    pg.wait_for_selector('#chSaveWarning')
    assert pg.evaluate('T.initial.dshEarlier.before===85 && T.initial.msgs.length===80')
    pg.evaluate("Native.writeFile=T.write")
    pg.click('#chSaveWarning button')
    pg.click(button)
    pg.wait_for_function('T.pages.length===2')
    pg.evaluate("T.done({records:T.rows(5,80),hasMore:true})")
    pg.wait_for_function('h.cur().msgs.length===160')
    pg.wait_for_timeout(150)
    y2 = pg.locator('.ch-u:has-text("问题85")').bounding_box()['y']
    assert abs(y2-y)<4, (y,y2)
    pg.evaluate('T.openPage()')
    pg.wait_for_timeout(150)
    assert pg.evaluate("T.initial.msgs.length===160 && T.initial.msgs[0].dshSeq===5")
    pg.eval_on_selector(".ch-body","el=>el.scrollTop=0")
    pg.click(button)
    pg.wait_for_function('T.pages.length===3')
    pg.click('[data-chact=new]')
    pg.evaluate("T.done({records:T.rows(1,4),hasMore:false})")
    assert pg.evaluate('T.initial!==h.cur() && !h.cur().msgs.length && T.initial.msgs.length===160')
    pg.click('.ch-menu')
    pg.click('.ch-sopen:has-text("问题5")')
    pg.eval_on_selector(".ch-body","el=>el.scrollTop=0")
    pg.click(button)
    pg.wait_for_function('T.pages.length===4')
    pg.evaluate("T.done({records:T.rows(1,4),hasMore:false})")
    pg.wait_for_function('h.cur().msgs.length===164')
    assert pg.evaluate("""T.pages.join(',')==='85,85,5,5' && !__dshPrompts.length &&
        T.initial.msgs.every((m,i)=>m.dshSeq===i+1) && !T.initial.dshEarlier""")
    close(pg)
    print("PASS 164 messages, scroll position, older pages, reconnect snapshot, rollback and late result isolation")


def test_usage_replay(browser, errors):
    pg = scene(browser, errors)
    pg.set_viewport_size({"width": 320, "height": 640})
    pg.evaluate("""() => {
        T.price = input => {
            Core.sources.prices={data:{providers:{
                another:{name:'Wrong',models:[{id:'sample-model',i:120,o:4}]},
                expected:{name:'Public <price>',models:[{id:'sample-model',i:input,cr:.5,o:4}]}
            }}};
        };
        T.replay=(output, provider='expected')=>{
            const m=__asstMsg(2,1,1,'计价记录');
            m.event.data.message.source={kind:'model',provider,model:'sample-model'};
            m.event.data.usage={inputTokens:1000,cacheReadTokens:1000,outputTokens:output};
            __dshNativeEvent([{kind:'follow',sessionId:h.cur().dshSessionId,data:{
                type:'snapshot',cursor:3,projections:{values:{running:false}},
                records:[__rec('turn/start',1,{turn:1}),m,__rec('turn/end',3,{turn:1})]}}]);
        };
        T.cost=()=>h.cur().msgs.find(m=>m.content==='计价记录').usd;
        T.price(2);
        T.replay(100);
    }""")
    pg.wait_for_selector('.ch-md:has-text("计价记录")')
    assert abs(pg.evaluate('T.cost()') - .0029) < 1e-9
    pg.click('.ch-usage summary')
    pg.wait_for_selector('.ch-price-ref:has-text("Public <price>")')
    assert not pg.locator('.ch-price-ref price').count()
    fit(pg, '.ch-price-ref')
    pg.evaluate("""() => {
        T.price(20);
        h.cur().dshModel={provider:'another', model:'sample-model'};
        T.replay(100);
    }""")
    pg.wait_for_timeout(150)
    assert abs(pg.evaluate("T.cost()") - .0029) < 1e-9
    assert pg.is_visible('.ch-price-ref')
    assert pg.evaluate("""JSON.parse(Native.readFile('chat.json')).sessions
        .find(s=>s.id===h.cur().id).msgs.some(m=>m.usd===T.cost()&&m.dshPriceSource==='Public <price>')""")
    pg.evaluate("T.replay(200)")
    pg.wait_for_function('Math.abs(T.cost()-.0213)<1e-9')
    # This provider has no cache quote. Its standard input price covers both sets of 1000 tokens.
    pg.evaluate("T.replay(200,'another')")
    pg.wait_for_function('Math.abs(T.cost()-.2408)<1e-9')
    assert pg.evaluate('!__dshPrompts.length && Math.abs(Chat._internal.usageStats(0).usd-.2408)<1e-9')
    # Unknown relay, no matching provider ID. The model's own published quote
    # beats an arbitrary reseller, and free cache reads are charged at zero.
    pg.evaluate("""() => {
        T.price(20);
        Core.sources.prices.data.providers.sample={name:'Sample',models:[{id:'alias',n:'Sample Model',i:3,cr:0,o:4}]};
        T.replay(200,'lingda-svc-import');
    }""")
    pg.wait_for_function('Math.abs(T.cost()-.0038)<1e-9')
    assert 'Sample' in pg.inner_text('.ch-price-ref')
    pg.evaluate("""() => {
        const p=Core.sources.prices.data.providers;
        Core.sources.prices.data={providers:{expected:p.expected,sample:p.sample,another:p.another}};
        T.replay(300,'lingda-svc-import');
    }""")
    pg.wait_for_function('Math.abs(T.cost()-.0042)<1e-9')
    close(pg)
    print("PASS DSH quote follows provider and model family, saved estimate, missing vs free cache, stats")


def test_dsh_language(browser, errors):
    pg = scene(browser, errors)
    pg.set_viewport_size({"width":320,"height":630})
    # Names and previews that coincide with dictionary entries are data.
    pg.evaluate("""() => {
        const m=h.cur().msgs.find(m=>m.role==='assistant' && m.dshMirror);
        m.model='设置';m.content='设置';m.reason='关于';
        m.use={total:22885,inTok:22700,outTok:185,cr:18432,cw:0,hitRate:81.2};
        m.usd=.0008;m.dshPriceSource='刷新';
        m.dshTools=[{id:'a',name:'新建',status:'err',args:'{"path":"刷新"}',output:'工具'}];
        m.activityOrder=[{from:0,to:2},{tool:'a'}];
        h.cur().dshModel={provider:'llm-local',model:'id-probe-0'};
        T.literalModel='设置';
        h.renderList();
        I18n.set('en');
    }""")
    pg.wait_for_function("I18n.lang()==='en'")
    pg.click('.ch-progress > summary')
    pg.click('.ch-dtool > summary')
    pg.click('.ch-usage > summary')
    assert '1 reasoning step · 1 tool call' in pg.inner_text('.ch-progress > summary')
    assert '1 failure' in pg.inner_text('.ch-progress > summary')
    assert 'Input 22,700' in pg.inner_text('.ch-usage') and 'Cached 81.2%' in pg.inner_text('.ch-usage')
    assert 'Reference price from 刷新' in pg.inner_text('.ch-usage')
    assert pg.get_attribute(CHAT, 'placeholder') == 'Ask local DSH…'
    assert pg.evaluate("""() => I18n.t('29 条任务结果未读')==='29 unread results' &&
        I18n.t('AI 工作，1 条未读结果')==='AI Work, 1 unread result'""")
    pg.evaluate("""() => {
        h.cur().dshModel.model='sample-long-model-id-preview-2026';
        h.syncHeader();
    }""")
    pg.wait_for_function("""() => document.querySelector('.ch-ttl').getAttribute('aria-label') ===
        'Switch model, sample-long-model-id-preview-2026'""")
    for width in [320,360,390]:
        pg.set_viewport_size({"width":width,"height":630})
        assert pg.eval_on_selector('.ch-ttl small', """el => {
            const tail=el.querySelector('.ch-dhead > span:last-child');
            return tail && tail.textContent==='-2026' &&
                el.innerText==='sample-long-model-id-preview-2026' &&
                tail.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1;
        }""")
    pg.set_viewport_size({"width":320,"height":630})
    pg.evaluate("h.cur().dshModel.model='Sample M4';h.syncHeader()")
    assert pg.inner_text('.ch-ttl small') == 'Sample M4'
    pg.evaluate("h.cur().dshModel.model='id-probe-0';h.syncHeader()")
    def check_names():
        assert pg.inner_text('.ch-meta b') == '设置'
        assert pg.inner_text('.ch-step-preview') == '关于'
        assert pg.inner_text('.ch-dtool > summary b') == '新建'
        assert pg.inner_text('.ch-dt-sum') == '刷新'
        assert pg.inner_text('.ch-dtool pre:last-child') == '工具'
        assert pg.inner_text('.ch-bub > .ch-md').strip() == '设置'
    check_names()
    fit(pg,'.ch-body')
    pg.click('.ch-top [data-chact=model]')
    pg.click('[data-dsh-reload]')
    pg.wait_for_selector('#chDshCat .ch-dmodel:has-text("设置")')
    pg.evaluate("h.syncHeader()")
    pg.wait_for_function("document.querySelector('.ch-ttl').getAttribute('aria-label') === 'Switch model, 设置'")
    assert pg.inner_text('.ch-ttl small') == '设置'
    assert pg.evaluate("I18n.t('本机 DSH · 设置')==='Local DSH · 设置'")
    pg.click('[data-chact=modelPicker]')
    pg.wait_for_selector('.ch-model-picker .lopt-label:has-text("设置")')
    fit(pg,'.ch-model-picker')
    back(pg)
    back(pg)
    pg.evaluate("I18n.set('zh')")
    pg.wait_for_selector('.ch-progress > summary:has-text("1 段思考")')
    assert '缓存 81.2%' in pg.inner_text('.ch-usage')
    check_names()
    close(pg)
    print("PASS English DSH controls, names and file paths preserved in both languages at 320px")


def test_text_file(browser, errors):
    for active in [False, True]:
        pg = scene(browser, errors, active)
        pg.fill(CHAT, "前文")
        pg.click('[data-chact=attach]')
        with pg.expect_file_chooser() as chooser:
            pg.click('[data-chact=document]')
        payload = ("a"*5999 + "🙂" + "文"*512 + " END")
        chooser.value.set_files({"name":"probe.txt","mimeType":"text/plain","buffer":payload.encode()})
        pg.wait_for_selector('#wsNote')
        text = pg.input_value(CHAT)
        assert text.startswith('前文\n\n[附件: probe.txt]\n')
        if active:
            assert text.endswith(payload)
        else:
            assert text.endswith('a'*5999) and '6000' in pg.inner_text('#wsNote')
        assert pg.evaluate("!__dshPrompts.length")
        close(pg)
    print("PASS device file import, complete DSH text, plain chat limit with warning, no auto-send")


def test_picture(browser, errors):
    pg = scene(browser, errors)
    pg.evaluate("""() => {
        const base='https://images.example/v1', id='svc_pic_001', model='image-test';
        Native.hasSecret=key=>key===id;
        const cfg=Chat._internal.cfg;
        cfg.apiServices=[{id,base,label:'Images'}];
        cfg.capabilities={[JSON.stringify([id,base,model])]:{vision:true}};
        h.cur().dshModel={provider:'lingda-svc-pic-001',model};
        T.hostTarget={provider:'lingda-svc-other',model};
        const old=workRequest;
        window.workRequest=(op,a,ms)=>op==='dsh_rpc' && a.method==='session/projections' ?
          Promise.resolve({values:{modelSelection:{next:T.hostTarget}}}) : old(op,a,ms);
        h.render();
    }""")
    image = pg.screenshot(clip={"x": 0, "y": 0, "width": 8, "height": 8})
    pg.click('[data-chact=attach]')
    with pg.expect_file_chooser() as chooser:
        pg.click('[data-chact=album]')
    chooser.value.set_files({"name":"probe.png", "mimeType":"image/png", "buffer":image})
    pg.wait_for_selector('#wsDraft img')
    assert "image-test" in pg.inner_text('#wsDraft')
    assert "本机 DSH 记录" in pg.inner_text('#wsDraft')
    assert pg.evaluate("!__dshPrompts.length")
    pg.fill(CHAT, '图片问题')
    pg.evaluate("""() => {
        T.write=Native.writeFile;
        Native.writeFile=(name,value)=>name!=='chat.json' && T.write(name,value);
    }""")
    pg.click('.ch-action')
    pg.wait_for_selector('#chSaveWarning')
    assert pg.is_visible('#wsDraft img') and pg.input_value(CHAT) == '图片问题'
    pg.evaluate("Native.writeFile=T.write")
    pg.click('#chSaveWarning button')
    assert pg.is_visible('#wsDraft img') and pg.evaluate("!__dshPrompts.length")
    pg.click('.ch-action')
    pg.wait_for_function("document.querySelector('.ch-input textarea').value==='图片问题' && !ChatDshFusion.isBusy(h.cur())")
    assert pg.is_visible('#wsDraft img') and pg.evaluate("!__dshPrompts.length")
    pg.evaluate("T.hostTarget=h.cur().dshModel")
    pg.click('.ch-action')
    pg.wait_for_function("__dshPrompts.length===1")
    assert pg.evaluate("""() => {
        const r=__dshPrompts[0], p=r.content.at(-1);
        return r.mode==='queue' && p.type==='image' && p.mediaType==='image/jpeg' &&
          p.data.startsWith('/9j/') && r.content[0].text==='图片问题' &&
          !JSON.stringify(h.cur()).includes(p.data);
    }""")
    assert not pg.is_visible('#wsDraft')
    pg.wait_for_selector('.ch-u .ws-photo')
    pg.evaluate("""() => {
      const r=__dshPrompts[0], event=__usrMsg(4,r.requestId,'图片问题');
      event.event.data.message.content.push({type:'image',attachment:{id:'fixture'},offloaded:true});
      T.follow(event);
      T.follow(__rec('turn/start',5,{turn:1}));
      T.follow(__asstMsg(6,1,1,'mock'));
      T.follow(__rec('turn/end',7,{turn:1}));
    }""")
    pg.wait_for_selector('.ch-u .ws-gone >> text=模型只收到了图片占位符')
    assert pg.locator('.ch-u .ws-photo').count() == 1
    assert pg.evaluate("!JSON.stringify(h.cur()).includes(__dshPrompts[0].content.at(-1).data)")
    pg.click('.ch-body [data-chretry]')
    assert pg.input_value(CHAT) == '图片问题' and not pg.is_visible('#wsDraft')
    assert pg.evaluate('__dshPrompts.length===1')
    pg.evaluate("h.cur().dshModel={provider:'lingda-svc-other',model:'image-test'};h.render()")
    pg.click('[data-chact=attach]')
    pg.click('[data-chact=album]')
    pg.wait_for_selector('#wsNote >> text=请在本机 DSH')
    assert not pg.is_visible('#wsDraft')
    close(pg)
    print("PASS scoped DSH photos, changed Host route, JPEG payload, offloaded marker, no photo in chat JSON")


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        errors = []
        for test in (test_models, test_import, test_entry, test_startup, test_late_follow, test_groups,
                     test_files, test_workspace_landing, test_terminal, test_editor, test_commands, test_live_permission,
                     test_save_retry, test_dsh_history, test_long_history, test_usage_replay, test_dsh_language,
                     test_text_file, test_picture):
            test(browser, errors)
            assert not errors, errors
        browser.close()
