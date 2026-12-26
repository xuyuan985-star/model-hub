"""Exercise actual DSH chat, phone approval and driver calls with synthetic inputs."""
from pathlib import Path
import runpy
from playwright.sync_api import sync_playwright

here = Path(__file__).resolve().parent
phone = runpy.run_path(str(here / 'test-phone-full.py'))
fusion = runpy.run_path(str(here / 'test-chat-dsh-fusion.py'))
TRANSPORT = r"""
const original=window.workRequest;
window.mobileCalls=[];
window.workRequest=async (name,request,timeout)=>{
  if(name==='dsh_phone_cancel'){window.canceled=request.requestId;return {};}
  if(name!=='dsh_phone_complete')return original(name,request,timeout);
  mobileCalls.push(request);
  if(window.hold)return new Promise(resolve=>window.unblock=resolve);
  if(window.noCall)return {ok:true,message:{role:'assistant',content:'假装已经打开'}};
  const follow=request.messages.some(m=>m.role==='tool');
  if (window.readout && follow) {
    if(request.messages.some(m=>m.name==='tap'))return {ok:false,error:'summary offline'};
    return {ok:true,trustedTool:true,message:{role:'assistant',content:'',tool_calls:[
      {type:'function',id:'test_2',function:{name:'tap',arguments:'{"id":3}'}}]}};
  }
  const call={type:'function',id:'test_1',function:{name:'open',arguments:'{"app":"计算器"}'}};
  return {ok:true,trustedTool:!follow,message:follow?{role:'assistant',content:'已核实测试页面'}:
    {role:'assistant',content:'',tool_calls:[call]}};
};
"""

def check(b):
    pg=b.new_page(viewport={'width':360,'height':765},has_touch=True,is_mobile=True,reduced_motion='reduce')
    pg.set_default_timeout(7000)
    errors=[]
    pg.on('pageerror',lambda e:errors.append(str(e)))
    pg.route('**/*',phone['T']['local_only'])
    pg.add_init_script(phone['STUB'])
    pg.goto('https://app.test/web/index.html',wait_until='networkidle',timeout=35000)
    pg.evaluate('()=>{'+fusion['MOCK_JS']+TRANSPORT+'}')
    pg.click('[data-tab=chat]')
    pg.evaluate("()=>ChatDshFusion.enableForCurrent(true)")
    pg.wait_for_function("!!Chat._internal.dshHost.cur().dshSessionId")
    pg.wait_for_timeout(250)
    pg.evaluate("Chat._internal.dshHost.cur().dshModel={provider:'llm-local',model:'k3'}")
    def send(text):
        pg.fill('.ch-input textarea',text)
        pg.click('.ch-action')
    def allow():
        pg.click('.wk-task [data-task=allow]')
    def idle():
        pg.wait_for_function("!Chat._internal.isBusy()")
    try:
        pg.evaluate('enabled=false')
        send('/手机 检查是否安装计算器')
        allow()
        idle()
        assert pg.evaluate("actions.map(a=>a.name)")==['apps']
        send('/手机 打开计算器')
        allow()
        pg.wait_for_selector('.wk-task [data-task=permission]')
        assert pg.evaluate("actions.length===1")
        pg.evaluate('enabled=true')
        allow()
        idle()
        assert pg.evaluate("actions.map(a=>a.name)")==['apps','task','open']
        assert pg.evaluate("__dshPrompts.length===0 && mobileCalls.length===0")
        print('PASS DSH explicit local query and permission-gated foreground launch')
        send('打开计算器，看看当前显示什么')
        allow()
        idle()
        assert pg.evaluate("""mobileCalls.length===2 && mobileCalls.every(r=>r.provider==='llm-local'&&r.model==='k3'&&
          r.sessionId && !r.tools.some(t=>['task','android_shell','tap_xy','linux_text'].includes(t.function.name)))""")
        assert pg.evaluate("mobileCalls[0].messages.length===2 && !JSON.stringify(mobileCalls).includes('DSH 历史回复')")
        assert pg.evaluate("Chat._internal.dshHost.cur().msgs.at(-1).content==='已核实测试页面'")
        assert pg.evaluate("!JSON.stringify(Chat._internal.dshHost.cur().msgs).includes('LOCAL_ONLY')")
        print('PASS DSH selected model, follow-up evidence and history isolation')
        pg.click('[data-chact=attach]')
        pg.click('[data-chact=phone]')
        pg.wait_for_selector('#paGoal')
        assert 'DSH' in pg.inner_text('.wk-agent-status')
        pg.fill('#paGoal','打开计算器，核对当前页面')
        pg.click('[data-pa="act:start"]')
        pg.click('.wk-task [data-task=cancel]')
        idle()
        assert pg.evaluate("mobileCalls.length===3 && __dshPrompts.length===0 && actions.length===5")
        send('/手机 打开数字练习场，按屏幕提示点数字，完成3题')
        allow()
        idle()
        assert pg.evaluate("mobileCalls.length===3 && actions.filter(a=>a.name==='tap').length===3")
        print('PASS phone panel, cancel, prefix removal and native scenes')
        send('/phone Open com.android.bbkcalculator and calculate 12 plus 34')
        allow()
        idle()
        assert pg.evaluate("actions.at(-1).name==='open' && actions.at(-1).a.local_digits===true")
        assert pg.evaluate("mobileCalls.at(-1).tools.every(t=>['apps','open','screen','tap','handoff'].includes(t.function.name))")
        print('PASS local numeric option and individual action tools for calculator goals')
        pg.evaluate("""()=>{const orig=Native.phoneRun; Native.phoneRun=(name,raw)=>{
          const res=JSON.parse(orig(name,raw));
          if(name==='tap' && window.readout)Object.assign(res.snapshot,{packageName:'com.android.bbkcalculator',
            captureComplete:true,text:'本机视觉读数 算式[15+3] 结果['+window.readout+']'});
          return JSON.stringify(res);
        };window.readout='18';}""")
        send('/phone Open com.android.bbkcalculator and calculate 15 plus 3')
        allow()
        idle()
        assert pg.evaluate("Chat._internal.dshHost.cur().msgs.at(-1).content.includes('15+3 = 18')")
        pg.evaluate("window.readout='19'")
        send('用计算器算一下15+3')
        allow()
        idle()
        assert pg.evaluate("Chat._internal.dshHost.cur().msgs.at(-1).content.includes('最终目标尚未核实')")
        print('PASS verified readout finishes locally and a mismatched result cannot pass')
        pg.evaluate('window.readout=null;window.noCall=true')
        send('/手机 在计算器里计算 12 + 34')
        idle()
        assert pg.evaluate("Chat._internal.dshHost.cur().msgs.at(-1).err.includes('未操作')")
        pg.evaluate('window.hold=true')
        send('/手机 在计算器里计算 12 + 34')
        pg.wait_for_function('!!window.unblock')
        pg.click('.ch-action')
        idle()
        assert pg.evaluate('canceled===mobileCalls.at(-1).requestId')
        pg.evaluate("unblock({ok:true,message:{content:'过期回答'}})")
        send('打开 README.md 帮我检查文档')
        pg.wait_for_function('__dshPrompts.length===1')
        assert not errors,errors
        print('PASS no fake success, cancellation and ordinary DSH prompt')
    except Exception:
        print(errors,pg.evaluate("({last:Chat._internal.dshHost.cur().msgs.at(-1),calls:mobileCalls.length,actions:actions.map(a=>a.name),prompts:__dshPrompts.length,task:document.querySelector('.wk-task')?.innerText})"))
        raise
    finally:
        pg.close()

if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch()
        try:check(b)
        finally:b.close()
