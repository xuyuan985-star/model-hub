"""Production chat entry with isolated native and provider doubles. No live account."""
import runpy
from pathlib import Path
from playwright.sync_api import sync_playwright

root=Path(__file__).parent
support=runpy.run_path(str(root/'test-dsh-phone.py'))
phone=support['phone']
service=runpy.run_path(str(root/'test-shared-api.py'))

def check(b):
    pg=b.new_page(viewport={'width':360,'height':765},has_touch=True,is_mobile=True)
    pg.set_default_timeout(5800)
    errors=[]
    pg.on('pageerror',lambda err:errors.append(str(err)))
    pg.route('**/*',phone['T']['local_only'])
    pg.add_init_script(phone['STUB'].replace('Native.trialBuild=()=>true','Native.trialBuild=()=>false'))
    pg.goto('https://app.test/web/index.html',wait_until='networkidle',timeout=35000)
    pg.click('[data-tab=chat]')
    pg.evaluate(support['fusion']['MOCK_JS'])
    pg.evaluate('window.h=Chat._internal.dshHost')
    pg.evaluate(service['MOCK'])
    pg.evaluate("""()=>{
      const orig=Native.phoneRun,stop=Native.phoneStop;
      Native.phoneStop=reason=>{window.stopReason=reason;stop(reason);};
      window.enabled=true;
      window.scopes=[];
      window.caseName='normal';
      window.planner='screen';
      Native.phoneRun=(name,args)=>{
        const r=JSON.parse(orig(name,args));
        if(r.snapshot){
          const s=r.snapshot;
          Object.assign(s,{captureComplete:caseName!=='partial',secure:caseName==='protected',
            appLabel:'示例应用',packageName:caseName==='switch' && name==='screen'?'lab.other':'lab.test.neutral',elements:[
              {label:'LOCAL_SECRET',editable:true,clickable:true,enabled:true},
              {label:'7',clickable:!['label','text'].includes(caseName),enabled:true,password:caseName==='password'}]});
        }
        return JSON.stringify(r);
      };
      Core.net=async(url,o)=>{
        if(!o.body?.messages)throw Error('unexpected network');
        const name=planner==='after' ? (scopes.length?'tap':'screen') : planner;
        scopes.push((o.body.tools||[]).map(t=>t.function.name));
        const message={role:'assistant',content:'',tool_calls:[{id:'scope_'+scopes.length,type:'function',
          function:{name,arguments:JSON.stringify(name==='screen'?{detail:true}:name==='open'?{app:'示例应用'}:{id:1})}}]};
        return {status:200,body:JSON.stringify({choices:[{message,finish_reason:'tool_calls'}]})};
      };
    }""")
    def send(text):
        pg.fill('.ch-input textarea',text)
        pg.click('.ch-action')
    def idle():
        pg.wait_for_function("!Chat._internal.isBusy()")
    def allow():
        pg.click('.wk-task [data-task=allow]')
        idle()
    def reset():
        pg.evaluate('actions.length=scopes.length=0')
    try:
        for work in (False,True):
            if work:
                pg.click('#chMode')
                pg.wait_for_function("h.cur().engine==='dsh' && !ChatDshFusion.switching(h.cur())")
            reset()
            pg.evaluate("window.planner='tap'")
            send('实时看屏，只观察，不要触摸屏幕')
            pg.wait_for_function("scopes.length || __dshPrompts.length")
            assert pg.evaluate('scopes[0]')==['screen'],pg.evaluate('scopes')
            idle()
            assert pg.evaluate('!actions.length && !__dshPrompts.length')
            print('PASS composer routes explicit observation to screen only, refuses unlisted tap',work)
            reset()
            pg.evaluate("window.planner='open'")
            send('实时看屏，只看当前屏幕数字，禁止任何操作')
            idle()
            assert pg.evaluate("!actions.length && !__dshPrompts.length && scopes.length===1 && scopes[0].join(',')==='screen'")
            print('PASS numeric display inspection does not grant launch',work)
            reset()
            pg.evaluate("window.planner='after'")
            send('实时看屏，只观察，不要触摸屏幕')
            pg.wait_for_selector('.wk-task [data-task=allow]')
            assert pg.evaluate('!actions.length')
            allow()
            assert pg.evaluate('actions.map(a=>a.name)')==['task','screen']
            assert pg.evaluate('scopes')==[['screen'],['screen']]
            assert pg.evaluate("!active && h.cur().msgs.at(-1).task.status!=='已完成'")
            print('PASS screen approval, observation feedback and unlisted follow-up tap blocked',work)
            reset()
            for q in ('你能看到我现在的屏幕吗？','你能看到我手机屏幕并操作手机吗？','你能实时看屏并操作手机吗？','Can you see my screen and control my phone?'):
                send(q)
                idle()
                assert pg.evaluate("h.cur().msgs.at(-1).phoneLocal && h.cur().msgs.at(-1).content.includes('(screen)')")
            assert pg.evaluate('!actions.length && !scopes.length && !__dshPrompts.length')
            print('PASS capability discovery has no device operation or inference',work)
            for bad in ('normal','protected','partial','password','label','text','switch'):
                reset()
                pg.evaluate('v=>window.caseName=v',bad)
                pg.evaluate("window.stopReason=null")
                kind='text' if bad=='text' else 'button'
                suffix='文字' if bad=='text' else '按钮'
                send('Open lab.test.neutral and check for '+kind+' 7' if work else '打开示例应用，看看屏幕上有没有「7」'+suffix)
                pg.wait_for_selector('.wk-task [data-task=allow]')
                assert pg.evaluate('!actions.length && !scopes.length')
                allow()
                names=pg.evaluate('actions.map(a=>a.name)')
                assert names[:2]==['task','open'] and all(n=='screen' for n in names[2:]),names
                assert pg.evaluate("!scopes.length && !__dshPrompts.length && !JSON.stringify(h.cur().msgs).includes('LOCAL_SECRET')")
                answer=pg.evaluate("h.cur().msgs.at(-1).content")
                good=bad in ('normal','text')
                assert ('已核实' in answer)==good,answer
                assert pg.evaluate("actions.filter(a=>a.name==='screen').every(a=>a.a.image===false && a.a.expected_app==='lab.test.neutral')")
                if bad in ('normal','label','text'):assert names==['task','open','screen'],names
                status=pg.evaluate("h.cur().msgs.at(-1).task.status")
                if bad=='label':assert '读到了「7」标签' in answer and status=='未核实',answer
                assert (status=='已完成')==good and pg.evaluate("stopReason==='done'")==good,(bad,status)
                if bad in ('partial','password','label'):assert pg.evaluate("stopReason==='unverified'")
                assert pg.evaluate('!active')
            print('PASS local button vs label, scoped fresh read, native stop status, wrong app, partial/protected pages, no content upload',work)
        assert not errors,errors
    finally:
        pg.close()

if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch()
        try:check(b)
        finally:b.close()
