"""回放 DSH 提权与会话切换。不调用真实模型，不执行终端命令。"""
import runpy
from pathlib import Path
from playwright.sync_api import sync_playwright

tools = Path(__file__).resolve().parent
offline = runpy.run_path(str(tools / 'test-offline.py'))
fusion = runpy.run_path(str(tools / 'test-chat-dsh-fusion.py'))


def check(pg, out=None):
    errors = []
    pg.on('pageerror', lambda exc: errors.append(str(exc)))
    pg.evaluate(fusion['MOCK_JS'])
    pg.click('[data-tab=chat]')
    pg.evaluate("""() => {
      window.h=Chat._internal.dshHost;
      window.s=h.cur();
      Object.assign(s,{engine:'dsh',dshSessionId:'front',msgs:[]});
      window.fusion=ChatDshFusion;
      window.evt=(id,sid='front',reason='escalate sandbox to danger-full-access: synthetic read')=>
        fusion.handlePayload({kind:'waterfall',event:'approval/request',eventId:id,agentId:sid,
          request:{reason,toolName:'bash',command:'pwd',displayReason:{zh:'仅查询当前工作目录'}}});
      window.snapshot=(pv)=>fusion.handlePayload({kind:'follow',sessionId:'front',data:{
        type:'snapshot',records:[],projections:{values:{permissions:{currentValue:pv},running:true}}
      }});
      window.state='workspace-write';
      window.fail='';
      window.order=[];
      window.cmds=[];
      window.orig=workRequest;
      window.workRequest=async(op,req,ms)=>{
        const method=req.method, a=req.args;
        if (method==='commands/execute') {
          cmds.push(a);
          order.push('command');
          if(fail==='error')return {result:{kind:'error',text:'unknown preset danger-full-access'}};
          if(!fail)state=a.line.split(' ')[1];
          return {result:{kind:'success',text:'preset '+a.line.split(' ')[1]}};
        }
        if(method==='session/projections') {
          order.push('verify');
          if(a.request.sessionId!=='front')throw new Error('wrong session');
          if(window.delay)await new Promise(r=>window.release=r);
          return {values:{permissions:{currentValue:state}}};
        }
        if(method==='session/list') {
          const saved=state;
          if(window.holdList)await new Promise(r=>window.releaseList=r);
          return {items:[{sessionId:'front',projections:{values:{permissions:{currentValue:saved}}}}]};
        }
        if(method==='session/prompt')order.push('send');
        if(op==='dsh_waterfall_result')order.push('answer');
        return orig(op,req,ms);
      };
      h.render();
      snapshot(state);
      evt('a');
    }""")
    full = '[data-dshf=apFull][data-dsid=a]'
    pg.wait_for_selector(full)
    if out:
        pg.screenshot(path=str(out / 'permission-card.png'))
    pg.evaluate("""() => {
      window.originalButton=document.querySelector('[data-dshf=apFull]');
      evt('a'); evt('other','back');
      fusion.syncCards();
    }""")
    assert pg.evaluate("document.querySelector('[data-dshf=apFull]')===originalButton && !document.querySelector('[data-dsid=other]')")
    pg.click(full)
    pg.click('.ld-cancel')
    pg.wait_for_function('LayerStack.count()===0')
    assert pg.evaluate("!cmds.length&&!__wfResults.length")
    pg.evaluate("window.fail='error'")
    pg.click(full)
    pg.click('.ld-ok')
    pg.wait_for_function("cmds.length===1 && !document.querySelector('[data-dshf=apFull]').disabled")
    assert pg.evaluate("!__wfResults.length && fusion._internal.permCache.front==='workspace-write'")
    pg.evaluate("window.fail='mismatch'")
    pg.click(full)
    pg.click('.ld-ok')
    pg.wait_for_function("cmds.length===2 && !document.querySelector('[data-dshf=apFull]').disabled")
    assert pg.evaluate("!__wfResults.length && fusion._internal.permCache.front==='workspace-write'")
    print('PASS 取消、引擎报错和权限回读不一致均不批准，重放卡片不闪动')

    pg.evaluate("""() => {
      window.fail=''; window.delay=true; window.holdList=true; order.length=0;
      window.stale=fusion.fetchPermissionPreset(s);
    }""")
    pg.wait_for_function("!!window.releaseList")
    pg.click(full)
    pg.click('.ld-ok')
    pg.wait_for_function("!!window.release")
    pg.evaluate("fusion.submit(s,'synthetic prompt')")
    assert pg.evaluate("!__wfResults.length && !__dshPrompts.length")
    pg.evaluate("release()")
    pg.wait_for_function("!!__wfResults.length && !!__dshPrompts.length")
    pg.evaluate("async()=>{releaseList();await stale;window.delay=false;window.holdList=false;evt('a');}")
    assert pg.evaluate("""order.slice(0,2).join(',')==='command,verify' &&
      cmds.every(c=>c.agentId==='front'&&c.line==='/permission danger-full-access') &&
      fusion._internal.permCache.front==='danger-full-access' &&
      __wfResults.length===1 && __wfResults[0].eventId==='a' &&
      __wfResults[0].outcome.value==='allowed-once' &&
      !document.querySelector('[data-dsid=a]')"""), pg.evaluate("order")
    print('PASS 当前会话 Full 先核验再放行本次及发送，迟到的列表和重复事件不覆盖结果')

    pg.click('.ch-top [data-chact=workspace]')
    pg.wait_for_selector('#wkDshPermBox [data-chf-perm]')
    assert '当前：完整权限' in pg.inner_text('#wkDshPermBox')
    if out:
        pg.screenshot(path=str(out / 'permission-tools.png'))
    pg.click('#wkDshPermBox [data-chf-perm]')
    pg.click('.lopt[data-value=workspace-write]')
    pg.wait_for_function("document.querySelector('#wkDshPermBox').innerText.includes('当前：工作区写入')")
    pg.evaluate("h.closeToolbox()")
    assert pg.evaluate("cmds.length===4 && state==='workspace-write'")
    pg.evaluate("evt('non','front','some other approval')")
    assert pg.locator('[data-dshf=apFull]').count() == 0
    pg.click('[data-dshf=apDeny][data-dsid=non]')
    assert pg.evaluate("__wfResults[1].outcome.value==='rejected' && cmds.length===4")
    pg.evaluate("evt('once')")
    pg.click('[data-dshf=apAllow][data-dsid=once]')
    assert pg.evaluate("__wfResults[2].outcome.value==='allowed-once' && cmds.length===4")
    pg.evaluate("evt('cancelled')")
    pg.click('[data-dshf=apFull][data-dsid=cancelled]')
    pg.evaluate("fusion.handlePayload({kind:'waterfall-cancel',eventId:'cancelled'})")
    pg.click('.ld-ok')
    assert pg.evaluate("cmds.length===4 && __wfResults.length===3")
    print('PASS 工作工具收回 Full、普通审批、允许一次、拒绝、过期请求与跨会话隔离')
    pg.evaluate("""async () => {
      window.fail='error';
      const pending=fusion.setPermissionPreset(s,'danger-full-access');
      fusion.submit(s,'must stay in composer');
      await pending;
    }""")
    pg.wait_for_function("document.querySelector('.ch-input textarea').value==='must stay in composer'")
    assert pg.evaluate("__dshPrompts.length===1 && __wfResults.length===3 && cmds.length===5")
    pg.evaluate("""() => {
      snapshot('danger-full-access');
      window.saved=s;
      h.render();
      Chat._internal.showModels();
    }""")
    pg.wait_for_function("document.querySelector('#chDshPermBox').innerText.includes('当前：完整权限')")
    pg.click('#chDshPermBox [data-chf-perm]')
    pg.evaluate("Chat.newSession('new')")
    pg.click('.lopt[data-value=danger-full-access]')
    pg.wait_for_selector('.lopt[data-value=danger-full-access]', state='detached')
    assert pg.evaluate("h.cur()!==saved && cmds.length===5 && !h.cur().dshSessionId")
    assert not errors, errors
    print('PASS 授权失败保留草稿、恢复引擎权限快照，旧选择器不能给新会话授权')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            check(offline['new_scene'](browser))
        finally:
            browser.close()
