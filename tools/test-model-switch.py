"""离线验证同一会话换模型，控制引擎确认、拒绝和流式回复的时序。"""
from pathlib import Path
import runpy
from playwright.sync_api import sync_playwright

tools = Path(__file__).parent
offline = runpy.run_path(str(tools / "test-offline.py"))
fusion = runpy.run_path(str(tools / "test-chat-dsh-fusion.py"))


def check(pg):
    errors = []
    pg.on("pageerror", lambda error: errors.append(str(error)))
    pg.evaluate(fusion["MOCK_JS"])
    pg.click('#tabs [data-tab="chat"]')
    pg.evaluate("""() => {
      window.host = Chat._internal.dshHost;
      window.thread = host.cur();
      thread.msgs.push({role:"user",content:"保留普通对话",at:1});
      thread._dshReadyChain = {}; // 旧版本序列化的 Promise
      host.save();
      const old = window.workRequest;
      window.selections = [];
      window.workRequest = (op,args,ms) => {
        if (op === "dsh_rpc" && args.method === "session/selectModel") {
          return new Promise((ok,fail) => selections.push({request:args.args.request,ok,fail}));
        }
        return old(op,args,ms);
      };
      window.pick = id => { ChatDshFusion.pickModelValue("llm-local/"+id); };
      window.ask = text => ChatDshFusion.submit(thread,text);
      window.choose = i => selections[i].ok({selected:selections[i].request});
      window.events = list => __dshNativeEvent(list.map(e=>__evWrap(thread.dshSessionId,e)));
    }""")
    pg.evaluate("() => { pick('k3'); ask('第一条'); }")
    pg.wait_for_function("selections.length === 1")
    pg.wait_for_timeout(180)
    assert pg.evaluate("__dshCreated === 1 && !__dshPrompts.length && !thread.dshModel")
    pg.evaluate("choose(0)")
    pg.wait_for_function("__dshPrompts.length === 1")
    assert pg.evaluate("thread.msgs.some(m=>m.content==='保留普通对话')")
    assert pg.evaluate("thread === host.cur() && thread.dshModel.model === 'k3'")
    assert pg.evaluate("!Native.readFile('chat.json').includes('_dshReadyChain')")
    print("PASS 单次建会话，先确认再发，旧普通消息保留")
    pg.evaluate("""() => {
      events([__usrMsg(4,__dshPrompts[0].requestId,'第一条'),__rec('turn/start',5,{turn:1})]);
      pick('minimax-m4');
      ask('第二条');
    }""")
    pg.wait_for_function("selections.length===2")
    assert pg.evaluate("thread.dshModel.model==='k3' && __dshPrompts.length===1")
    pg.evaluate("choose(1)")
    pg.wait_for_function("__dshPrompts.length === 2")
    assert pg.evaluate("__dshPrompts[1].mode === 'queue' && __dshPrompts.every(p=>p.sessionId===thread.dshSessionId)")
    pg.evaluate("""() => events([__rec('model/selection',6,{model:'minimax-m4',provider:'llm-local'}),
          __asstMsg(7,1,1,'旧模型回复'),__rec('turn/end',8,{turn:1}),
          __usrMsg(9,__dshPrompts[1].requestId,'第二条'),__rec('turn/start',10,{turn:2}),
          __asstMsg(11,2,1,'新模型回复'),__rec('turn/end',12,{turn:2})])""")
    assert pg.evaluate("thread.msgs.filter(m=>/模型回复/.test(m.content)).map(m=>m.model)") == ["k3","minimax-m4"]
    print("PASS 流式期间切换不改写本轮，下一条排入同一个会话")
    pg.evaluate("() => { pick('k3'); pick('fast'); }")
    pg.wait_for_function("selections.length===3")
    pg.evaluate("choose(2)")
    pg.wait_for_function("selections.length===4")
    pg.evaluate("selections[3].ok({selected:{provider:'llm-local',model:'normalized'}})")
    pg.wait_for_function("thread.dshModel.model==='normalized'")
    pg.evaluate("() => {pick('no-such-model');ask('失败时不要发给旧模型');}")
    pg.wait_for_function("selections.length===5")
    pg.evaluate("selections[4].fail(Error('model unavailable'))")
    pg.wait_for_function("!ChatDshFusion.isBusy(thread)")
    assert pg.evaluate("thread.dshModel.model==='normalized' && __dshPrompts.length===2")
    assert pg.evaluate("document.querySelector('.ch-input textarea').value") == '失败时不要发给旧模型'
    print("PASS 连续选择、引擎规范化、失败保留草稿且不误发")
    pg.evaluate("""() => {
        ChatDshFusion.leave(thread);
        thread.msgs.push({role:'user',content:'普通对话续写',at:Date.now()});
        pick('k3');
    }""")
    pg.wait_for_function("selections.length===6")
    pg.evaluate("choose(5)")
    pg.wait_for_function("thread.dshModel.model==='k3'")
    assert pg.evaluate("thread.msgs.map(m=>m.content)") == ['保留普通对话','这是 DSH 历史回复','第一条','旧模型回复','第二条','新模型回复','普通对话续写']
    assert pg.evaluate("__dshCreated===1 && selections.every(sel=>sel.request.sessionId===thread.dshSessionId)")
    pg.click('.ch-top [data-chact=workspace]')
    assert pg.inner_text('.wk-identity small') == pg.inner_text('.ch-ttl small')
    pg.evaluate("window.__onBack()")
    assert not errors, errors
    print("PASS 跨引擎来回切换保留对话次序、会话标识和历史")


def check_restart(pg):
    pg.evaluate(fusion["MOCK_JS"])
    pg.click('[data-tab="chat"]')
    pg.evaluate("""() => {
      const h = Chat._internal.dshHost, s = h.cur();
      s.engine='dsh'; s.dshSessionId='existing';
      s.msgs=[{role:'user',content:'等待确认的旧消息',dshMirror:true,dshSeq:3,dshOptimistic:true,at:12}];
      s._dshReadyChain={};
      h.save();
    }""")
    pg.reload(wait_until='networkidle')
    pg.evaluate(fusion["MOCK_JS"])
    pg.click('[data-tab="chat"]')
    pg.wait_for_selector('.ch-body .ch-md >> text=这是 DSH 历史回复')
    pg.evaluate("window.thread = Chat._internal.dshHost.cur()")
    assert pg.evaluate("!ChatDshFusion.isBusy(thread) && thread.msgs[1].dshUnconfirmed && !__dshPrompts.length")
    pg.evaluate("""() => __dshNativeEvent([__evWrap('existing',__usrMsg(4,'old','等待确认的旧消息'))])""")
    pg.wait_for_function("!thread.msgs.some(m=>m.dshUnconfirmed)")
    assert pg.evaluate("thread.msgs.length===2 && thread.msgs[1].content==='等待确认的旧消息'")
    pg.fill('.ch-input textarea','重启后的第一条')
    pg.click('.ch-action')
    pg.wait_for_function("__dshPrompts.length===1")
    assert pg.evaluate("__dshPrompts[0].sessionId==='existing' && !__dshCreated")
    print("PASS 重开旧会话保留未确认原文，回放去重，不自动重发，可继续发消息")


def check_local(pg):
    pg.click('[data-tab="chat"]')
    pg.evaluate("""() => {
        Llm.installed=()=>[{id:'tiny',name:'本机测试模型'}];
        Llm.complete=()=>new Promise(resolve=>window.completeLocal=resolve);
        Chat.useLocal('tiny');
    }""")
    pg.fill('.ch-input textarea','离线测试')
    pg.click('.ch-action')
    pg.wait_for_function("window.completeLocal && Chat._internal.isBusy()")
    assert pg.inner_text('.ch-body .ch-meta b') == '本机测试模型'
    pg.evaluate("completeLocal({ok:true,text:'完成',prompt:'离线测试',tokens:2})")
    pg.wait_for_function("!Chat._internal.isBusy()")
    assert pg.inner_text('.ch-body .ch-meta b') == '本机测试模型'
    print("PASS 端侧模型在等待首字和生成结束后都显示实际模型")


def check_cloud(pg):
    pg.click('[data-tab="chat"]')
    pg.evaluate("""() => {
      window.thread = Chat._internal.dshHost.cur();
      window.calls = [];
      Core.net = async (url,o) => {
        if (!o || !o.body || !o.body.messages) return {status:0,error:'offline'};
        calls.push(o.body);
        if(calls.length===1) await new Promise(r=>window.finishTurn=r);
        return {status:200,body:JSON.stringify({choices:[{message:{content:'完成'}}]})};
      };
    }""")
    pg.fill('.ch-input textarea','介绍一下测试')
    pg.click('.ch-action')
    pg.wait_for_function("window.finishTurn && Chat._internal.isBusy()")
    pg.click('.ch-ttl')
    pg.click('[data-chpv="glm-5.4"]')
    assert pg.evaluate("Chat._internal.isBusy() && calls.length===1 && calls[0].model!=='glm-5.4'")
    pg.evaluate("finishTurn()")
    pg.wait_for_function("Chat.state().model==='glm-5.4' && !Chat._internal.isBusy()")
    pg.fill('.ch-input textarea','继续刚才的回答')
    pg.click('.ch-action')
    pg.wait_for_function("calls.length===2 && !Chat._internal.isBusy()")
    assert pg.evaluate("thread===Chat._internal.dshHost.cur() && calls[1].model==='glm-5.4'")
    assert pg.evaluate("calls[1].messages.some(m=>m.content==='介绍一下测试')")
    print("PASS 云端生成中选模型，本轮不中断，下轮使用新模型和原上下文")


def check_service_switch(pg):
    pg.evaluate(fusion['MOCK_JS'])
    pg.click('[data-tab="chat"]')
    pg.evaluate("""() => {
      Native.hasSecret = () => true;
      const base = 'https://test.example/v1';
      Chat._internal.cfg.apiServices = [
        {id:'chat_api',label:'原独立接口',base},
        {id:'svc_abc_123',label:'test.example',base},
        {id:'svc_def_456',label:'test.example',base}
      ];
      window.imported = [];
      const send = workRequest;
      window.workRequest = (op, args, ms) => {
        if (op === 'dsh_import_service') {
          imported.push(args);
          return Promise.resolve({modelCount:1});
        }
        if (op === 'dsh_rpc' && args.method === 'session/modelCatalog') {
          return Promise.resolve({routableProviders:['original'], groups:imported.map(x=>({
            id:x.route || 'original', name:x.displayName || '原线路', models:[{id:'deepseek-v4.1-flash-1214'}]
          }))});
        }
        return send(op,args,ms);
      };
    }""")
    pg.click('.ch-ttl')
    pg.click('[data-chpick="dshImport"]')
    for i in range(3):
        row = pg.locator('[data-dimp]').nth(i)
        row.click()
        pg.wait_for_function("i=>document.querySelectorAll('[data-dimp] .ch-drow-go')[i].textContent==='已导入'", arg=i)
    requests = pg.evaluate("imported")
    assert 'route' not in requests[0] and all('key' not in x for x in requests)
    assert requests[1]['route'] != requests[2]['route']
    assert requests[1]['displayName'] != requests[2]['displayName']
    assert pg.locator('#chDshCat [data-chpick="dshModel"]').count() == 3
    pg.evaluate("""() => {
      window.__onBack();
      const cfg = Chat._internal.cfg;
      cfg.provider = "custom";
      cfg.baseUrl = 'https://amr-link.open-design.ai/v1';
      cfg.model = 'deepseek-v4.1-flash-1214';
      const s = Chat._internal.dshHost.cur();
      s.engine = 'dsh';
      s.dshModel = {provider:imported[1].route,model:cfg.model};
      document.querySelector('.ch-sub').scrollTop = 1000;
    }""")
    pg.click('.ch-sub [data-chact="close"]')
    pg.click('.ch-ttl')
    assert pg.locator("#chDshSource").inner_text().endswith(requests[1]['displayName'])
    assert not pg.locator("#chEffort").is_visible()
    assert pg.locator(".ch-sub").evaluate("s=>s.scrollTop") == 0
    assert pg.evaluate("""() => {
      const t = Chat._internal.translate;
      return t({status:402, body:'{"error":{"message":"This workspace needs its first API wallet recharge."}}'}).includes('首次充值')
        && t({status:402,body:'{"details":{"billing_reason":"first_recharge_required"}}'}).includes('首次充值')
        && t({status:402,body:'{"code":"insufficient_balance"}'}).includes('余额不足');
    }""")
    print("PASS 同站点三条线路独立，导入立即刷新，首充与余额不足分开提示")


def check_inherited_model(pg):
    pg.evaluate(fusion['MOCK_JS'])
    pg.click('[data-tab="chat"]')
    pg.evaluate("""() => {
      const old = workRequest;
      window.restoreTries = [];
      window.workRequest = (op,args,ms) => {
        if (op==='dsh_rpc' && args.method==='session/selectModel') {
          restoreTries.push(args.args.request);
          if (restoreTries.length === 1) return Promise.reject(Error('测试线路暂不可用'));
          return Promise.resolve({selected:args.args.request});
        }
        return old(op,args,ms);
      };
      ChatDshFusion.setPreferred(true);
      localStorage.setItem('lingda.dsh.lastModel',JSON.stringify({provider:'lingda-svc-abc-123',model:'deepseek-v4.1-flash-1214'}));
    }""")
    pg.click('.ch-new')
    assert 'deepseek-v4.1-flash-1214' in pg.inner_text('.ch-ttl')
    pg.fill('.ch-input textarea','测试线路恢复')
    pg.click('.ch-action')
    pg.wait_for_function("restoreTries.length===1 && document.querySelector('.ch-input textarea').value==='测试线路恢复'")
    assert pg.evaluate("!Chat._internal.dshHost.cur().dshSessionId && !__dshPrompts.length")
    pg.click('.ch-action')
    pg.wait_for_function("__dshPrompts.length===1")
    assert pg.evaluate("""restoreTries.length===2 && restoreTries.every(x=>x.provider==='lingda-svc-abc-123')
        && restoreTries[1].sessionId!==restoreTries[0].sessionId && __dshPrompts[0].sessionId===restoreTries[1].sessionId""")
    print("PASS 新会话顶栏与继承模型一致，首次线路恢复失败不会改投默认线路")


if __name__ == '__main__':
    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            check(offline['new_scene'](browser))
            check_restart(offline['new_scene'](browser))
            check_local(offline['new_scene'](browser))
            check_cloud(offline['new_scene'](browser, True))
            check_service_switch(offline['new_scene'](browser))
            check_inherited_model(offline['new_scene'](browser))
        finally:
            browser.close()
