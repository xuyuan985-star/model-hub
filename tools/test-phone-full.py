"""Actual chat UI and model-response parser, with offline Native, phone and provider doubles."""
from pathlib import Path
import argparse
import runpy
import json
import subprocess
import tempfile
from playwright.sync_api import sync_playwright

T=runpy.run_path(str(Path(__file__).with_name("test-offline.py")))
STUB=T["SHIM"]+r"""
Native.trialBuild=()=>true;
window.getFlags=()=>JSON.parse(localStorage.getItem('testFlags')||'{}');
window.active=false;window.enabled=true;window.owner=0;window.actions=[];window.queries=[];
window.chooser='full';window.steps=0;window.changedModel=false;
Native.phoneApproval=id=>(getFlags()[id]||{}).mode||'ask';
Native.phoneChooseApproval=id=>{
  let flags=getFlags();flags[id]={mode:chooser,scope:chooser==='full'?(flags[id]||{}).scope||[]:[]};
  localStorage.setItem('testFlags',JSON.stringify(flags));__phoneApprovalChanged(id);return true;
};
Native.phoneForgetApproval=id=>{let flags=getFlags();delete flags[id];localStorage.setItem('testFlags',JSON.stringify(flags));};
Native.phoneRepeat=(id,type,target,context,keep)=>{
  const flags=getFlags(), f=flags[id],sig=JSON.stringify([type,target,context]);
  if(!f||f.mode!=='full'||(!enabled&&type!=='apps'))return '';
  if(keep&&!f.scope.includes(sig)){f.scope.push(sig);localStorage.setItem('testFlags',JSON.stringify(flags));}
  return f.scope.includes(sig)?(type==='apps'?'apps':'lab.test.neutral'):'';
};
Native.phoneTools=()=>JSON.stringify(['open','apps','tap','screen','type','scroll','key'].map(name=>({name})));
Native.phoneTaskBegin=Native.phoneTaskVisible=()=>true;Native.phoneAvailable=()=>enabled;
Native.phoneTaskState=()=>JSON.stringify({taskId:owner,active,paused:false,approval:Native.phoneApproval(Chat.threadId())});
Native.phoneBindConversation=(id,tid)=>id===Chat.threadId()&&tid===owner;
Native.phoneStop=()=>{active=false};
Native.phoneRun=(name,raw)=>{
  const a=JSON.parse(raw);
  actions.push({name,a});
  if(name==='task'){owner++;active=true;steps=0;return JSON.stringify({ok:true});}
  if(name==='apps')return JSON.stringify({ok:true,dataJson:'[["示例","lab.test.neutral"]]' });
  if(name==='tap'){
    steps++;
    if(window.cut===steps){chooser='ask';Native.phoneChooseApproval(Chat.threadId());}
  }
  let q=steps===3?'挑战完成':'请点击数字 '+(steps+1);
  return JSON.stringify({ok:true,text:'操作结束',snapshot:a.no_screen?null:{
    id:'s'+(actions.length+1),appLabel:'数字练习场',packageName:'lab.test.neutral',text:'LOCAL_ONLY '+q,
    elements:[{label:q},...[1,2,3].map(id=>({id,label:String(id),clickable:true}))]}});
};
window.installMock=()=>{Core.net=async(url,o)=>{
 if(!o?.body?.messages)return {status:0};
 const body=o.body,last=body.messages.at(-1);
 queries.push(body);
 let m={role:'assistant',content:'操作结束'};
 if(last.role==='user'&&(!JSON.stringify(last).includes('LOCAL_ONLY')||window.loop)){
   let q=last.content, fn=q.includes('安装')?{name:'apps',arguments:JSON.stringify({query:'计算器'})}:
    q.includes('危险')?{name:'tap',arguments:'{"id":2}'}:
    {name:'open',arguments:JSON.stringify({app:q.includes('时钟')?'时钟':'计算器'})};
   m={role:'assistant',content:'',tool_calls:[{type:'function',id:'request_A',function:fn}]};
   if(window.spoof)delete m.role;
 }
 return {status:200,body:JSON.stringify({choices:[{message:m}]})};
};};
"""


# The synchronous test transport is intercepted in the browser context. No server
# listens on this path and no device/API call is made.
NATIVE_POLICY = r"""
{
 const policy=(op,fields={})=>{
   const x=new XMLHttpRequest();
   x.open('POST','https://app.test/test-only/approval',false);
   x.send(JSON.stringify({op,...fields}));
   return JSON.parse(x.responseText).value;
 };
 window.getFlags=()=>{
   const id=Chat.threadId();
   return {[id]:{mode:policy('mode',{id}),scope:Array(policy('count',{id}))}};
 };
 Native.phoneApproval=id=>policy('mode',{id});
 Native.phoneChooseApproval=id=>{
   const result=policy('choose',{id,owner,choice:chooser});
   if(result)__phoneApprovalChanged(id);
   return result;
 };
 Native.phoneForgetApproval=id=>policy('choose',{id,owner,choice:'ask'});
 Native.phoneRepeat=(id,kind,target,context,keep)=>{
   if(!enabled&&kind!=='apps')return '';
   return policy('receipt',{id,kind,target,context,keep});
 };
 Native.phoneBindConversation=(id,tid)=>id===Chat.threadId()&&policy('attach',{id,owner:tid});
 const original=Native.phoneRun;
 Native.phoneRun=(name,raw)=>{
   const result=original(name,raw);
   if(name==='task')owner=policy('begin');
   return result;
 };
 Native.phoneStop=()=>{active=false;policy('finish')};
}
"""


class NativePolicy:
    def __init__(self,classpath,folder):
        self.classpath=classpath
        self.file=Path(folder)/'policy.json'
        self.proc=None
        self.starts=0
        self.restart()

    def restart(self):
        self.close()
        self.starts+=1
        self.proc=subprocess.Popen(['java','-cp',self.classpath,'app.modelhub.PhoneChoiceEntryTest',self.file],
                                  stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding='utf-8')

    def serve(self,route):
        assert route.request.method=='POST'
        self.proc.stdin.write(json.dumps(route.request.post_data_json)+'\n')
        self.proc.stdin.flush()
        value=self.proc.stdout.readline()
        if not value:raise AssertionError('Approval JVM terminated')
        route.fulfill(body=value,content_type='application/json')

    def close(self):
        if self.proc is None:return
        self.proc.stdin.close()
        try:code=self.proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait()
            raise
        finally:self.proc.stdout.close()
        self.proc=None
        assert code==0
        text=self.file.read_text(encoding='utf-8')
        assert not any(x in text for x in ('计算器','时钟','手机号','neutral','minimax','glm-5','LOCAL_ONLY'))


def check(browser, dest, native=None):
    errors=[]
    def new(state=None):
        ctx=browser.new_context(viewport={'width':360,'height':765},has_touch=True,is_mobile=True,
                                reduced_motion='reduce',storage_state=state)
        page=ctx.new_page()
        page.set_default_timeout(4800)
        page.set_default_navigation_timeout(26000)
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',T['local_only'])
        if native:page.route('https://app.test/test-only/approval',native.serve)
        page.add_init_script(STUB+(NATIVE_POLICY if native else ''))
        page.goto('https://app.test/web/index.html',wait_until='networkidle')
        page.evaluate('installMock()')
        page.click('[data-tab=chat]')
        return page
    pg=new()
    goal='打开计算器'
    def send(text=goal):
        pg.fill('.ch-input textarea',text)
        pg.click('.ch-action')
    def prompt():
        pg.wait_for_selector('.wk-task [data-task=allow]')
    def decide(decision='allow'):
        pg.click('[data-task='+decision+']')
        wait()
    def wait():
        pg.wait_for_function("!Chat._internal.isBusy()")
    def shot(name):
        if dest:pg.screenshot(path=dest/(name+'.png'))
    def count():
        return pg.evaluate('actions.length')
    try:
        send()
        prompt()
        assert not count()
        pg.click('.wk-task [data-phone-approval]')
        pg.wait_for_selector('[data-repeat-ok]')
        assert not count() and 'Full' in pg.inner_text('.wk-task')
        shot('05-session')
        decide()
        assert count()==2
        id1=pg.evaluate('Chat.threadId()')
        assert pg.evaluate('getFlags()[Chat.threadId()].scope.length')==1
        calls=pg.evaluate("queries.length")
        send()
        wait()
        assert count()==4 and pg.evaluate("queries.length")==calls+1
        assert pg.evaluate("actions.at(-1).a.no_screen===true && actions.at(-1).a.app==='lab.test.neutral'")
        shot('06-reused')
        for other in ('打开时钟','打开计算器，然后读取界面','危险操作'):
            send(other)
            prompt()
            assert count()==4
            decide('cancel')
        pg.evaluate("window.spoof=true")
        send()
        prompt()
        assert not pg.locator('[data-repeat-ok]').count()
        decide('cancel')
        pg.evaluate("window.spoof=false")
        pg.evaluate("window.enabled=false")
        send()
        prompt()
        pg.click('[data-task=allow]')
        pg.wait_for_selector('[data-task=permission]')
        assert count()==4
        decide('cancel')
        pg.evaluate("window.enabled=true")
        # New WebView with existing local and native test prefs.
        pg.reload(wait_until='networkidle')
        pg.evaluate("installMock()")
        pg.click('[data-tab=chat]')
        send()
        wait()
        assert count()==2 and pg.evaluate('Chat.threadId()')==id1
        # Recreate a cold browser context with storage only, no in-memory JS or native task.
        storage=pg.context.storage_state()
        pg.context.close()
        if native:native.restart()
        pg=new(storage)
        send()
        wait()
        assert count()==2 and pg.evaluate('Chat.threadId()')==id1
        pg.click('.ch-new')
        send()
        prompt()
        assert count()==2 and pg.evaluate('Chat.threadId()')!=id1 and 'Full' not in pg.inner_text('.wk-task')
        decide('cancel')
        pg.click('.ch-menu')
        pg.click('[data-chside=open][data-chsv="'+id1+'"]')
        send()
        wait()
        assert count()==4
        pg.click('.ch-ttl')
        pg.click('[data-chpick=model][data-chpv="minimax-m4"]' if pg.evaluate("Chat.state().model!=='minimax-m4'") else '[data-chpick=model][data-chpv="glm-5.4"]')
        if pg.locator('[data-chact=close]:visible').count():pg.locator('[data-chact=close]:visible').last.click()
        send()
        prompt()
        assert count()==4
        decide()
        send()
        wait()
        assert count()==8
        ask='手机安装了计算器吗'
        send(ask)
        prompt()
        decide()
        send(ask)
        wait()
        assert count()==10 and pg.evaluate("actions.at(-1).name==='apps'")
        training='打开数字练习场，按屏幕提示点数字，连续完成三题。'
        sent=pg.evaluate('queries.length')
        send(training)
        prompt()
        decide()
        send(training)
        wait()
        assert count()==20 and pg.evaluate('queries.length')==sent
        assert pg.evaluate("actions.at(-4).a.app==='lab.test.neutral' && steps===3")
        send('打开时钟')
        prompt()
        pg.evaluate("window.chooser='ask'")
        pg.click('.wk-task [data-phone-approval]')
        assert not pg.locator('[data-repeat-ok]').count()
        assert pg.evaluate("getFlags()[Chat.threadId()].scope.length===0")
        decide('cancel')
        send()
        prompt()
        pg.evaluate("window.chooser='full'")
        pg.click('.wk-task [data-phone-approval]')
        assert count()==20
        decide('cancel')
        send()
        prompt()
        assert count()==20
        decide('cancel')
        pg.evaluate("window.chooser='ask'")
        send()
        prompt()
        pg.click('.wk-task [data-phone-approval]')
        pg.evaluate('window.loop=true')
        decide()
        assert count()==22, 'repeated identical launch should never run'
        assert '已拦截重复启动' in pg.inner_text('.ch-body')
        # Downgrade on the first tap, both when granting a new receipt and when reusing one.
        pg.evaluate("window.loop=false;window.cut=1;window.chooser='full'")
        send(training)
        prompt()
        pg.click('.wk-task [data-phone-approval]')
        pg.wait_for_selector('[data-repeat-ok]')
        decide()
        assert pg.evaluate("steps===1 && !active && Native.phoneApproval(Chat.threadId())==='ask'"),'first grant continued after revocation'
        assert count()==25
        pg.evaluate("window.cut=0;window.chooser='full'")
        send(training)
        prompt()
        pg.click('.wk-task [data-phone-approval]')
        pg.wait_for_selector('[data-repeat-ok]')
        decide()
        assert count()==30 and pg.evaluate("steps===3 && actions.at(-4).a.app==='lab.test.neutral'")
        pg.evaluate("window.cut=1")
        send(training)
        wait()
        assert count()==33 and pg.evaluate("steps===1 && !active")
        send(training)
        prompt()
        decide('cancel')
        assert count()==33 and pg.evaluate('getFlags()[Chat.threadId()].scope.length===0')
        print('PASS · downgrade at the first tap cancels remaining taps on initial and repeat grants')
        if native:
            storage=pg.context.storage_state()
            pg.context.close()
            native.restart()
            pg=new(storage)
            assert pg.evaluate("Chat.threadId()") == id1
            assert pg.evaluate("Native.phoneApproval(Chat.threadId())==='ask' && !getFlags()[Chat.threadId()].scope.length")
            send(training)
            prompt()
            decide('cancel')
            assert count()==0 and native.starts==3
            print('PASS · 3 independent JVM lifetimes, native policy persisted, revoked and still revoked after restart, synthetic device actions')
        def panel(text,manual=True):
            pg.click('.ch-top [data-chact=workspace]')
            pg.click('.wk-handset [data-chact=phone]')
            if manual:pg.fill('#paGoal',text)
            else:pg.eval_on_selector('#paGoal','(el,value)=>el.value=value',text)
            pg.click('[data-pa="act:start"]')
        def reused(text,submit=send):
            before=count()
            submit(text)
            pg.wait_for_function('!Chat._internal.isBusy() || document.querySelector("[data-task=allow]")')
            assert not pg.locator('[data-task=allow]').count(), 'Full asked again for '+text
            assert count()>before and pg.evaluate('Chat.threadId()')==id1
        # A real edit and button click in the phone panel should carry the same
        # narrow permission as a real edit in chat. Prefills cannot claim it.
        pg.evaluate("window.cut=0;window.chooser='full'")
        send(training)
        prompt()
        pg.click('.wk-task [data-phone-approval]')
        pg.wait_for_selector('[data-repeat-ok]')
        decide()
        reused(training,panel)
        assert pg.evaluate('steps===3')
        panel(training,False)
        prompt()
        assert not pg.locator('[data-repeat-ok]').count()
        decide('cancel')
        reused('请打开数字练习场，按提示点击数字，完成3题')
        assert pg.evaluate('steps===3')
        find='打开数字练习场，向下滚动三次查找「星期五」。'
        panel(find)
        pg.wait_for_selector('[data-repeat-ok]')
        decide()
        reused(find[:-1])
        assert pg.evaluate("actions.at(-1).name==='scroll'")
        for different in (training.replace('三题','四题'),find.replace('星期五','星期六'),find.replace('三次','两次')):
            send(different)
            prompt()
            decide('cancel')
        print('PASS · same typed task via phone panel and chat, normalized steps, different targets and prefills isolated')
        # Explicit picker completion is scoped to the active ordinary card.
        # A poll, another confirmation ID, or a sensitive follow-up cannot use it.
        pg.evaluate("""()=>{
          window.decisions=[];
          window.chooser='ask';
          Native.phoneChooseApproval(Chat.threadId());
          window.chooser='full';
          const choose=Native.phoneChooseApproval, run=Native.phoneRun;
          Native.phoneChooseApproval=(id,dark,pending)=>{
            if(!choose(id))return false;
            __phoneApprovalChanged(id,'wrong');
            if(decisions.length)throw Error('unrelated picker completion');
            __phoneApprovalChanged(id,pending);
            return true;
          };
          Native.phoneRun=(name,args)=>name==='task'?run(name,args):
            JSON.stringify({ok:true,confirmId:'step1',confirmRound:true,confirmBody:'向下滚动'});
          Native.phoneConfirm=(id,decision)=>{
            decisions.push([id,decision]);
            return JSON.stringify({ok:true,result:id==='step1'?
              {text:'已滚动',confirmId:'step2',confirmRound:false,confirmBody:'发送'}:{text:'已取消'}});
          };
        }""")
        send('浏览列表')
        prompt()
        pg.click('[data-task=allow]')
        pg.click('.pa-cf [data-phone-approval]')
        pg.wait_for_function("document.querySelector('.pa-cf-body')?.textContent==='发送'")
        pg.evaluate("__phoneApprovalChanged(Chat.threadId(),'step2')")
        assert pg.evaluate('decisions')==[['step1','approved']]
        assert not pg.locator('.pa-cf [data-cf=task]').count()
        pg.click('.pa-cf [data-cf=cancel]')
        wait()
        assert pg.evaluate('decisions')==[['step1','approved'],['step2','cancel']]
        print('PASS · picker resumes only its pending ordinary step, next sensitive confirmation stays open')
        assert not errors,errors
        print('PASS · Full via chat card, same target, no automatic screen return, blocked other actions and stale response, WebView reload and cold browser, model/thread isolation, permission lost, lookup, local game, revoke and re-enable')
    except Exception:
        print('state',pg.locator('body').inner_text()[-320:],errors[-3:],pg.evaluate('actions.map(x=>x.name)'))
        shot('failed-approval')
        raise
    finally:
        pg.context.close()

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--screens',type=Path)
    parser.add_argument('--jvm-classpath',help='Compiled PhoneChoiceEntryTest, app classes, desktop org.json and Android SDK')
    opts=parser.parse_args()
    dest=opts.screens
    if dest:dest.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        try:
            if opts.jvm_classpath:
                with tempfile.TemporaryDirectory() as folder:
                    native=NativePolicy(opts.jvm_classpath,folder)
                    try:check(browser,dest,native)
                    finally:native.close()
            else:check(browser,dest)
        finally:browser.close()
