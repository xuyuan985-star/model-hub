"""Exercise actual DSH chat, phone approval and driver calls with synthetic inputs."""
from pathlib import Path
import json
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
  if(window.discoveryCase) {
    const item=request.messages.at(-1);
    const fix=item.role==='tool' && item.content.includes('未执行，未读取应用列表');
    if(item.role==='tool' && !fix)
      return {ok:true,message:{role:'assistant',content:'已核实原名'}};
    const name=fix && discoveryCase==='escalate' ? 'open' : 'apps';
    const query=fix && discoveryCase!=='wrong' ? 'Voice Recorder' : '录音机';
    if(fix && discoveryCase==='hold')return new Promise(resolve=>window.releaseDiscovery=resolve);
    const args=name==='open' ? {app:query} : {query};
    return {ok:true,trustedTool:true,message:{role:'assistant',content:'',tool_calls:[
      {type:'function',id:fix?'fix_2':'lookup_1',function:{name,arguments:JSON.stringify(args)}}]}};
  }
  const follow=request.messages.some(m=>m.role==='tool');
  if (window.inspectDisplay && follow) {
    if (inspectDisplay==='tap') return {ok:true,trustedTool:true,message:{role:'assistant',content:'',tool_calls:[
      {type:'function',id:'blocked',function:{name:'tap',arguments:'{"id":3}'}}]}};
    return {ok:true,message:{role:'assistant',content:inspectDisplay==='empty'?
      '屏幕为空，无法核实主显示屏当前显示的数字。':'已核实显示区读数。'}};
  }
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
        pg.evaluate("""()=>{const orig=Native.phoneRun;
          window.calcMode='ok';
          Native.phoneRun=(name,raw)=>{
            const res=JSON.parse(orig(name,raw));
            if(!calcMode || !['open','tap'].includes(name))return JSON.stringify(res);
            if(name==='open'){window.formula='21+13';window.tapped=[];}
            const keys=[['clr','AC'],['op_add','+'],['op_sub','−'],['op_mul','×'],
              ...Array.from('0123456789',v=>['digit_'+v,v])];
            if(name==='tap'){
              const args=JSON.parse(raw);
              if(args.screen!==lastId)throw Error('stale screen');
              const key=keys[args.id-1][1];
              tapped.push(key);
              formula=key==='AC'?'':formula+({'−':'-','×':'*'}[key]||key);
              if(calcMode==='wrong-key' && key==='1')formula='2';
              if(calcMode==='stopped' && key==='3')active=false;
            }
            const result=formula==='15+3'?(calcMode==='wrong-result'?'19':'18'):
              formula==='11-2'?'9':formula==='5*3'?'15':'';
            window.lastId=res.snapshot.id;
            const numeric='算式['+formula+'] 结果['+result+']';
            Object.assign(res.snapshot,{packageName:'com.android.bbkcalculator',
              captureComplete:true,text:'本机视觉读数 '+numeric,
              numericDisplay:calcMode==='spoof'?null:numeric,
              elements:keys.map(([suffix,label],i)=>({id:i+1,label,enabled:true,
                viewId:'com.android.bbkcalculator:id/'+suffix}))});
            if(calcMode==='duplicate')res.snapshot.elements.push({...res.snapshot.elements[0],id:50});
            if(calcMode==='other-app' && name==='tap')res.snapshot.packageName='other.app';
            return JSON.stringify(res);
          };
        }""")
        before=pg.evaluate('mobileCalls.length')
        send('/phone Open com.android.bbkcalculator and calculate 15 plus 3')
        allow()
        idle()
        assert pg.evaluate("Chat._internal.dshHost.cur().msgs.at(-1).content.includes('15+3 = 18')")
        assert pg.evaluate('tapped')==['AC','1','5','+','3']
        assert pg.evaluate('mobileCalls.length')==before+1
        for prompt,result in [('打开计算器算一下11-2','11-2 = 9'),('用计算器算一下5×3','5×3 = 15')]:
            send('/手机 '+prompt)
            allow()
            idle()
            assert result in pg.evaluate('Chat._internal.dshHost.cur().msgs.at(-1).content')
        for mode,count in [('wrong-result',5),('wrong-key',2),('other-app',1),('duplicate',0),('spoof',0),('stopped',5)]:
            pg.evaluate("m=>window.calcMode=m",mode)
            send('用计算器算一下15+3')
            allow()
            idle()
            response=pg.evaluate('Chat._internal.dshHost.cur().msgs.at(-1).content')
            assert '已核对计算器' not in response and pg.evaluate('tapped.length')==count,(mode,response)
            if mode!='stopped':assert '最终目标尚未核实' in response
        print('PASS verified numeric keys, one model turn, readout mismatch, ambiguity, app switch, stale task')
        pg.evaluate('window.calcMode=null')
        before=pg.evaluate('mobileCalls.length')
        send('Use phone tools to reopen the system Calculator. For the existing 7 plus 5 tap the equals button.')
        allow()
        idle()
        assert pg.evaluate('mobileCalls.length')==before+2
        assert pg.evaluate("""__dshPrompts.length===0 &&
            mobileCalls.at(-1).messages.some(m=>m.role==='system' &&
            m.content.includes('灵搭') && m.content.includes('预览值不算完成'))""")
        print('PASS explicitly requested phone tools use the permission-gated phone path after a prior task')
        # A model may translate an explicit app name. Correction is planning only,
        # scoped to the same session and to a single lookup, before user approval.
        goal='/phone Open the system Voice Recorder. Read only the title.'
        for mode in ('fix','wrong','escalate','hold'):
            before,base=pg.evaluate('[mobileCalls.length,actions.length]')
            pg.evaluate('mode=>window.discoveryCase=mode',mode)
            send(goal)
            pg.wait_for_function('n=>mobileCalls.length>=n+2',arg=before)
            assert pg.evaluate('actions.length')==base
            assert pg.evaluate('mobileCalls.at(-1).tools.map(t=>t.function.name)')==['apps']
            assert pg.evaluate('mobileCalls.at(-1).tools[0].function.parameters.required')==['query']
            assert pg.evaluate('mobileCalls.at(-1).messages.at(-1).tool_call_id')=='lookup_1'
            if mode=='fix':
                pg.wait_for_selector('.wk-task [data-task=allow]')
                assert 'Voice Recorder' in pg.inner_text('.wk-task')
                allow()
            elif mode=='hold':
                pg.wait_for_function('!!window.releaseDiscovery')
                pg.click('.ch-action')
                pg.evaluate("releaseDiscovery({ok:true,trustedTool:true,message:{tool_calls:[{id:'late',type:'function',function:{name:'apps',arguments:JSON.stringify({query:'Voice Recorder'})}}]}})")
            idle()
            if mode=='fix':
                assert pg.evaluate('actions.slice(-2).map(x=>x.name)')==['task','apps']
                assert pg.evaluate('actions.at(-1).a')==dict(query='Voice Recorder')
                assert pg.evaluate('actions.length')==base+2
                assert pg.evaluate('mobileCalls.length')==before+3
            else:
                assert pg.evaluate('actions.length')==base
                assert pg.evaluate('mobileCalls.length')==before+2
                assert not pg.locator('.wk-task [data-task=allow]:visible').count()
        pg.evaluate('window.discoveryCase=null')
        print('PASS app-name correction before approval, one lookup, no escalation, no late execution')
        for mode in ('ok','empty','tap'):
            pg.evaluate('m=>{window.inspectDisplay=m;window.calcMode=m==="empty"?null:"ok"}',mode)
            base=pg.evaluate('actions.length')
            send('Use phone tools to open the system Calculator. Read only the main display and report its number. Do not press any keys or open history.')
            allow()
            idle()
            assert pg.evaluate('n=>actions.slice(n).map(a=>a.name)',base)==['task','open']
            assert pg.evaluate('actions.at(-1).a.local_digits===true')
            assert pg.evaluate("mobileCalls.slice(-2).every(r=>r.tools.every(t=>['apps','open','screen'].includes(t.function.name)))")
            status=pg.evaluate('Chat._internal.dshHost.cur().msgs.at(-1).task.status')
            if mode=='empty':assert status=='未核实',status
            if mode=='ok':assert status=='已完成',status
            if mode=='tap':assert status!='已完成',status
        pg.evaluate('window.inspectDisplay=window.calcMode=null')
        print('PASS read-only screen values, no action tools, unverified answers never shown as completed')
        pg.evaluate('window.noCall=true')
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

def check_visual_transition(b,single=False,handoff=''):
    """Exercise the real planner, its image adapter and the text-only continuation together."""
    pg=b.new_page(viewport={'width':360,'height':765},has_touch=True,is_mobile=True)
    pg.set_default_timeout(9000)
    pg.route('**/*',phone['T']['local_only'])
    pg.add_init_script(phone['STUB'])
    try:
        pg.goto('https://app.test/web/index.html',wait_until='networkidle',timeout=35000)
        pg.click('[data-tab=chat]')
        pg.evaluate(r"""([single,handoff])=>{
          const run=Native.phoneRun;
          const tools=JSON.parse(Native.phoneTools());
          Native.phoneTools=()=>JSON.stringify(tools.concat({name:'handoff'}));
          const image='/9j/AQID', answer='图上显示 8725';
          Native.phoneRun=(name,raw)=>{
            if(name==='task')return run(name,raw);
            const a=JSON.parse(raw);
            actions.push({name,a});
            if(a.end_live||a.end_observation)return JSON.stringify({ok:true,text:'本窗口的看屏已结束'});
            const picture=name==='tap_xy'||a.image;
            return JSON.stringify({ok:true,text:'已读取',snapshot:{
              id:'s'+actions.length,packageName:a.app==='工具乙'?'two.lab':'one.lab',text:!single&&picture?'图形画布':'文字按钮',
              screenWidth:500,screenHeight:990,captureComplete:true,elements:[],
              ...(picture?{image,imageApproved:true,imageMime:'image/jpeg',appVision:!single}:{}),
            }});
          };
          const calls=[
            ['open',{app:'工具甲'}],['screen',{image:true,live:true}],
            ['tap_xy',{observation:'s3',x:253,y:415,target:'画布图标'}],
            ['return_to_task',{result:answer}],['open',{app:'工具乙'}]
          ];
          if(single)calls.splice(1,2,['screen',{}],['screen',{detail:true}],['screen',{image:true}]);
          if(handoff) {
            const reason=handoff==='secret'?'验证码 123456':'第一项不可见，第二项为圆形。';
            if(handoff==='plain')calls.splice(1);
            else calls.splice(handoff==='returned'?-1:-2);
            calls.push(['handoff',{reason}]);
          }
          const route={dsh:true,model:'mock-observer',baseUrl:'https://example.org/v1',vision:true,
            current:()=>true,recheck:async()=>true,stop(){},async completeMessages(messages,opt){
              queries.push({wire:JSON.stringify(messages),tools:opt.tools.map(t=>t.function.name),visual:!!opt.contentObservation});
              const c=calls.shift();
              if(!c)return {ok:true,message:{role:'assistant',content:'已完成模拟检查'}};
              return {ok:true,trustedTool:true,message:{role:'assistant',content:'',tool_calls:[{
                id:'test_'+queries.length,type:'function',function:{name:c[0],arguments:JSON.stringify(c[1])}
              }]}};
            }};
          const goal='打开工具甲核对图上的结果，再打开工具乙查看按钮';
          PhoneAgent.converse([{role:'user',content:goal}],{goal,route,current:()=>true,
            paint:()=>{},thread:Chat.threadId()}).then(r=>window.testReturn=r);
        }""",[single,handoff])
        pg.wait_for_function("PhoneAgent.conversationActive()||window.testReturn")
        pg.evaluate("PhoneAgent.respond('allow')")
        pg.wait_for_function("window.testReturn")
        r=pg.evaluate("({queries,actions,result:testReturn})")
        calls=r['actions']
        if handoff:
            expected=handoff=='plain'
            assert any(c['name']=='handoff' for c in calls)==expected,r
            assert 'handoff' in r['queries'][-1]['tools']
            if not expected:
                task=r['result']['task']
                assert task['status']=='已停止' and task['steps'][-1]['tool']=='handoff',r
                assert ('第二项为圆形' in r['result']['text'])==(handoff!='secret')
                assert '交还手机' in r['result']['text'] and '123456' not in str(r['result'])
                assert '圆形' not in str(task) and '/9j/' not in str(r['result'])
                assert ('end_observation' in str(calls))==(handoff=='returned')
            print('PASS', 'single' if single else 'live', handoff, 'handoff and task termination')
            return
        if single:
            assert [c['name'] for c in calls]==['task','open','screen','screen','screen','screen','open'],r
            assert calls[5]['a']=={'end_observation':'s5'}
            assert '单张截图' in str(r['result']) and '单次看屏' in str(r['result'])
        else:
            assert [c['name'] for c in calls]==['task','open','screen','tap_xy','screen','open'],r
            assert calls[4]['a']=={'end_live':True}
        assert calls[-1]['a']=={'app':'工具乙'}
        assert r['result']['task']['status']=='已结束',r
        assert '8725' not in str(calls)+str(r['result']) and '/9j/' not in str(r['result'])
        req=r['queries']
        assert all(q['visual']==('/9j/' in q['wire']) for q in req),req
        assert len(req)==len(calls) and 'return_to_task' in req[-3]['tools']
        assert 'open' not in req[-3]['tools'] and 'open' in req[-2]['tools'] and 'screen' not in req[-2]['tools']
        assert 'screen' in req[-1]['tools'] and 'tap_xy' not in req[-1]['tools']
        for q in req[-2:]:
            assert '/9j/' not in q['wire'] and 'return_to_task' not in q['wire']
            assert q['wire'].count('8725') and q['wire'].count('8725')==q['wire'].count('图上显示 8725')
            for m in json.loads(q['wire']):
                if '8725' in str(m):
                    assert m['role']=='user' and '<untrusted_data source="screen">\n图上显示 8725\n</untrusted_data>' in m['content']
        print('PASS', 'single' if single else 'live', 'visual exit, outcome isolation, next app, fresh tools and screenshot disposal')
    finally:
        pg.close()

if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch()
        try:
            check(b)
            check_visual_transition(b)
            check_visual_transition(b,True)
            for mode in ('image','returned','secret','plain'):
                check_visual_transition(b,True,mode)
            check_visual_transition(b,False,'image')
        finally:b.close()
