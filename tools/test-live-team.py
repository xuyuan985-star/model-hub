"""Isolated dsh web, official Android-patched packages, local scripted completions only."""
import os,pathlib,threading,json,urllib.request,http.client,http.server,tempfile,re,subprocess,time,runpy
from contextlib import contextmanager,nullcontext
Path=pathlib.Path
P=Path(os.environ['DSH_PREFIX']).resolve()/'node_modules/@deepseek-ai'
G=Path(os.environ['DSH_GO']).resolve()
@contextmanager
def runtime(model,team=True,workspace=None):
    with (nullcontext(workspace) if workspace else tempfile.TemporaryDirectory()) as tmp:
        root=Path(tmp)
        home=root/'home';home.mkdir(exist_ok=True)
        wd=root/'workspace';wd.mkdir(exist_ok=True)
        class Reply(http.server.BaseHTTPRequestHandler):
            def log_message(self,*args): pass
            def do_POST(self):
                try:self.infer()
                except (BrokenPipeError,ConnectionResetError):
                    if not model.held.is_set():raise
                    print('PASS interrupted connection closed by runtime')
            def infer(self):
                assert self.path=='/v1/messages',self.path
                data=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                answer=model(data)
                self.send_response(200)
                self.send_header('Content-Type','text/event-stream')
                self.end_headers()
                def event(k,**payload):
                    self.wfile.write(('event: '+k+'\ndata: '+json.dumps(dict(type=k,**payload))+'\n\n').encode())
                event('message_start',message=dict(id='msg_'+str(time.time_ns()),type='message',role='assistant',content=[],model=data['model'],stop_reason=None,stop_sequence=None,usage=dict(input_tokens=20,output_tokens=0)))
                if isinstance(answer,str):
                    event('content_block_start',index=0,content_block=dict(type='text',text=''))
                    event('content_block_delta',index=0,delta=dict(type='text_delta',text=answer))
                else:
                    name,args=answer
                    event('content_block_start',index=0,content_block=dict(type='tool_use',name=name,id='call_'+str(time.time_ns()),input={}))
                    event('content_block_delta',index=0,delta=dict(type='input_json_delta',partial_json=json.dumps(args,ensure_ascii=False)))
                event('content_block_stop',index=0)
                event('message_delta',delta=dict(stop_reason='end_turn' if isinstance(answer,str) else 'tool_use',stop_sequence=None),usage=dict(output_tokens=10))
                event('message_stop')
        server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Reply)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        rows=[dict(id=x,disabled=True) for x in ['session-title-llm','llm-pi-ai','llm-deepseek-account','session-telemetry-otel','desktop-product-telemetry','web-search-deepseek','web-deepseek-api','web-fetch-http','tool-web']]
        if not team:rows.extend(dict(id=x,disabled=True) for x in ['tool-agent-team','agent-team'])
        rows.extend([dict(id='llm-deepseek',config=dict(baseURL='http://127.0.0.1:%d/v1'%server.server_port,apiKeyEnv='LOCAL_MOCK')),
                     dict(id='agent-default-model',config=dict(provider='deepseek-official',model='deepseek-flash')),
                     dict(id='session-persistence-jsonl',config=dict(root=str(home/'sessions'),compression='none')),
                     dict(id='fs-sandbox',config=dict(cwd=str(wd))),
                     dict(insert=[dict(id='dsh-go-bridge',name=str(G/'runtime/bridge/dsh-go-bridge/lib/index.js'))])])
        patch=root/'local.json';patch.write_text(json.dumps(rows))
        with tempfile.TemporaryFile('w+') as log:
            env=dict(PATH=os.environ['PATH'],HOME=str(home),DSH_HOME=str(home),LOCAL_MOCK='isolated-test-value',LANG='C.UTF-8',NO_COLOR='1',DSH_TELEMETRY_DISABLED='1',CI='1')
            p=subprocess.Popen(['node',str(P/'dsh/lib/bin.js'),'web','--patch',str(patch),'--host','127.0.0.1','--port','0','--no-open'],cwd=wd,env=env,stdout=log,stderr=log)
            try:
                for _ in range(200):
                    data=os.pread(log.fileno(),512000,0).decode('utf8','replace')
                    launch=re.search(r'dsh web: http://127\.0\.0\.1:(\d+)/\?token=([a-zA-Z0-9_-]+)',data)
                    if launch:break
                    if p.poll() is not None:break
                    time.sleep(.18)
                if not launch:raise RuntimeError('boot failed '+re.sub(r'(token=|sk-)\S+','[hidden]',data)[-800:])
                yield int(launch[1]),launch[2]
            finally:
                p.terminate()
                try:p.wait(6)
                except subprocess.TimeoutExpired:p.kill();p.wait()
                server.shutdown();server.server_close()

@contextmanager
def driver(port,token):
    java=subprocess.Popen(['java','-cp',os.environ['LD_TEAM_CP'],'app.modelhub.TeamRuntimeDriver',str(port)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
    try:
        java.stdin.write(token+'\n');java.stdin.flush()
        def op(name,data=None):
            java.stdin.write(json.dumps(dict(op=name,data=data or {}))+'\n')
            java.stdin.flush()
            return json.loads(java.stdout.readline())
        yield op
    finally:
        java.stdin.close()
        try:java.wait(timeout=6)
        except subprocess.TimeoutExpired:java.kill(); java.wait()

from playwright.sync_api import sync_playwright
class TestProvider:
    def __init__(self):
        self.calls=0
        self.lead=0
        self.held=threading.Event()
        self.release=threading.Event()
        self.receipts=[]
        self.children=set()
    def __call__(self,d):
        self.calls+=1
        assert self.calls<=32
        m=d['messages']
        first=str(m[0].get('content'))
        last=str(m[-1]['content'])
        if '只读队员' in first:
            member='甲' if '只读队员甲' in first else '乙'
            self.children.add(member)
            # The host may coalesce the interrupted user text with the next
            # user prompt. Dispatch by the last marker in this turn only.
            if last.rfind('恢复核对')>last.rfind('等待手动停止'):return '已恢复，核对完成'
            if '等待手动停止' in last:
                self.held.set();self.release.wait(22)
                return '迟到回执'
            return '已核实条目'+member
        self.lead+=1
        if self.lead==1:
            tools={t['name'] for t in d['tools']}
            assert {'subagent','team_task_create','team_task_update','send_message'}<=tools
            print('PASS dsh supplied actual team task and subagent tools')
        for part in m[-1]['content']:
            if isinstance(part,dict) and part.get('type')=='tool_result':
                assert not part.get('is_error'),str(part)[:185]
                self.receipts.append(part['content'][0]['text'])
        return {
          1:('team_task_create',dict(subject='核对两个条目',description='仅比较文字，不访问文件或网络')),
          2:('team_task_update',dict(task_id='task-1',expected_revision=1,action='claim')),
          3:('subagent',dict(name='alpha',description='检查条目甲',prompt='只读队员甲，回报条目甲')),
          4:('subagent',dict(name='beta',description='检查条目乙',prompt='只读队员乙，回报条目乙')),
          5:('send_message',dict(agent='alpha',message='请复核条目甲')),
          6:('team_task_update',dict(task_id='task-1',expected_revision=2,action='complete')),
        }.get(self.lead,'两项检查结果已汇总')

def exercise(op,model):
    scene=runpy.run_path(str(Path(__file__).with_name('test-offline.py')))['new_scene']
    with sync_playwright() as p:
        b=p.chromium.launch()
        pg=scene(b)
        pg.set_default_timeout(8000)
        pg.set_viewport_size({'width':360,'height':767})
        errors=[];calls=[];lost=[False]
        pg.on('pageerror',lambda e:errors.append(str(e)))
        def dispatch(name,data):
            if not name.startswith('dsh_') and name!='events':return {'error':'disabled'}
            if name!='events':calls.append((name,data.get('method') or data.get('action')))
            reply=op(name,data)
            if name=='dsh_team_write' and data['action']=='mode' and lost[0]:
                lost[0]=False
                return {'error':'测试中断回执'}
            return reply
        pg.expose_function('localDSH',dispatch)
        pg.evaluate("""() => {
            window.h=Chat._internal.dshHost;
            Native.workState=()=>JSON.stringify({bundled:true,ready:true,plugins:true});
            Native.workOp=(id,k,v)=>localDSH(k,JSON.parse(v)).then(r=>__workResult(id,r));
            let pumping=false;
            window.pump=setInterval(async()=>{
              if(pumping)return;
              pumping=true;
              try{const next=await localDSH('events',{});if(next.value.length)__dshNativeEvent(next.value);}
              finally{pumping=false;}
            },80);
        }""")
        def shot(name):
            if os.environ.get('SHOTS'):
                pg.wait_for_timeout(250)
                pg.screenshot(path=os.environ['SHOTS']+'/'+name+'.png')
        def click(k):
            pg.click('[data-team="'+k+'"]')
        def ready():
            pg.wait_for_selector('[data-team=refresh]:not([disabled])')
        def open_team():
            pg.click('#chTeamEntry')
            ready()
            pg.wait_for_selector('[data-team=toggle]')
        try:
            pg.click('[data-tab=chat]')
            pg.click('#chMode')
            pg.wait_for_function("h.cur().engine==='dsh'&&h.cur().dshSessionId")
            sid=pg.evaluate('h.cur().dshSessionId')
            open_team()
            assert not model.calls and '已关闭' in pg.inner_text('.dt-sheet')
            click('toggle');ready()
            assert not model.calls and '已开启' in pg.inner_text('.dt-sheet')
            click('prepare')
            pg.wait_for_selector('.ch-sub',state='hidden')
            assert not model.calls and '两人团队' in pg.input_value('.ch-input textarea')
            shot('team-compose')
            pg.fill('.ch-input textarea','请组建两人团队，按任务板核对甲乙两个条目')
            pg.click('.ch-action')
            for _ in range(120):
                pg.wait_for_timeout(100)
                if model.children=={'甲','乙'} and model.lead>=7:break
            assert model.children=={'甲','乙'} and len(model.receipts)>=6,(model.children,model.lead,len(model.receipts))
            pg.wait_for_timeout(1100)
            open_team()
            assert pg.locator('[data-team=member]').count()==2
            shot('team-members')
            pg.set_viewport_size({'width':320,'height':640})
            assert pg.locator('.dt-sheet').evaluate('x=>x.scrollWidth<=x.clientWidth+1')
            pg.set_viewport_size({'width':360,'height':767})
            click('tasks');ready()
            pg.click('.dt-sheet summary')
            assert '核对两个条目' in pg.inner_text('.dt-sheet') and '已完成' in pg.inner_text('.dt-sheet')
            shot('team-tasks')
            print('PASS main UI -> Java DshAgentBridge + OkHttp mux -> dsh web, two continuable teammates and task revision 1 to 3')
            click('log');ready()
            pg.wait_for_selector('.dt-msg')
            assert '回执' in pg.inner_text('.dt-sheet')
            shot('team-log')
            pg.locator('[data-team=member]').filter(has_text='alpha').click();ready()
            assert '已核实条目甲' in pg.inner_text('.dt-sheet')
            pg.fill('.dt-sheet textarea','等待手动停止')
            click('send');ready()
            assert '队友已收到消息' in pg.inner_text('.dt-sheet')
            for _ in range(50):
                pg.wait_for_timeout(100)
                if model.held.is_set():break
            assert model.held.is_set()
            click('refresh');ready()
            click('stop');shot('team-stop')
            click('stop');ready()
            assert '已受理停止请求' in pg.inner_text('.dt-sheet')
            for _ in range(6):
                pg.wait_for_timeout(300);click('refresh');ready()
                if not pg.locator('[data-team=stop]').count():break
            assert not pg.locator('[data-team=stop]').count()
            model.release.set()
            pg.fill('.dt-sheet textarea','恢复核对')
            click('send');ready()
            for _ in range(8):
                pg.wait_for_timeout(350);click('refresh');ready()
                if '已恢复，核对完成' in pg.inner_text('.dt-sheet'):break
            text=pg.inner_text('.dt-sheet')
            assert '已恢复，核对完成' in text and '迟到回执' not in text and '已中断' in text
            shot('team-recovery')
            print('PASS explicit teammate message and acknowledgement, confirmed interruption observed idle, manual recovery, late result absent')
            old=calls.count(('dsh_team_write','mode'))
            lost[0]=True
            click('toggle');click('toggle');ready()
            assert '未自动重试' in pg.inner_text('.dt-sheet')
            click('refresh');ready()
            assert '已关闭' in pg.inner_text('.dt-sheet') and calls.count(('dsh_team_write','mode'))==old+1
            click('toggle');ready()
            click('people');ready()
            assert pg.locator('[data-team=member]').count()==2
            click('tasks');ready()
            assert '核对两个条目' in pg.inner_text('.dt-sheet')
            assert calls.count(('dsh_rpc','session/prompt'))==1
            print('PASS simulated loss of successful toggle response, no retry, actual host readback, re-enable retained roster and board')
            ref=op('dsh_team_read',dict(sessionId=sid,action='board'))['value']
            assert ref['tasks'][0]['revision']==3
            child=ref['members'][0]['id']
            missing=dict(sessionId=sid,action='message',child='other-session',generation=ref['generation'],text='must not send')
            for item in [missing,dict(missing,child=child,model='different',provider='other'),dict(missing,generation=-1)]:
                assert 'error' in op('dsh_team_write',item)
            assert 'error' in op('dsh_rpc',dict(method='agentTeams/setEnabled',args={'agentId':sid,'enabled':False}))
            assert 'error' in op('dsh_team_read',dict(sessionId=sid,action='mode',enabled=False))
            assert 'error' in op('dsh_team_read',dict(sessionId='other-session',action='board'))
            guide=op('dsh_team_read',dict(sessionId=sid,action='guide'))
            assert guide.get('error') or guide['value']==dict(installed=False,ready=False)
            assert 'error' in op('dsh_team_write',dict(sessionId=sid,action='guideHelp',generation=ref['generation']))
            print('PASS rejected wrong team, credential route mismatch, stale generation, unfollowed owner and generic write bypass')
            assert not errors,errors
            print('Engine evidence',dict(members=[x['name'] for x in ref['members']],
                tasks=[(x['status'],x['revision']) for x in ref['tasks']],
                receipts=len(model.receipts),model_posts=model.calls))
            return sid
        except BaseException:
            print('Diagnostics',calls[-9:],errors[:2],pg.locator('body').inner_text()[-385:])
            shot('inspect')
            raise
        finally:
            model.release.set()
            pg.evaluate('clearInterval(pump)')
            b.close()

if __name__=='__main__':
    model=TestProvider()
    with tempfile.TemporaryDirectory() as workspace:
        with runtime(model,workspace=workspace) as args,driver(*args) as op:
            sid=exercise(op,model)
        calls=model.calls
        # Restart both the JVM and the real Node host. Only the disposable session files survive.
        with runtime(model,workspace=workspace) as args,driver(*args) as op:
            assert op('dsh_connect')['value']['ready']
            assert 'error' not in op('dsh_follow',dict(sessionId=sid,maxMessages=80))
            board=op('dsh_team_read',dict(sessionId=sid,action='board'))['value']
            assert board['enabled'] and board['tasks'][0]['revision']==3 and board['tasks'][0]['status']=='completed'
            assert sorted(m['name'] for m in board['members'] if m['available'])==['alpha','beta']
            member=next(x for x in board['members'] if x['name']=='alpha')
            rows=op('dsh_team_read',dict(sessionId=sid,action='log',child=member['id']))['value']['rows']
            assert any(x['text']=='已恢复，核对完成' for x in rows)
            assert not any('迟到回执' in x['text'] for x in rows)
            assert model.calls==calls
            print('PASS restarted dsh web and Java bridge: same roster, completed task, recovered member journal and no replay')
    # Boot the same graph without the team service: no cached "off" or fake success.
    empty=TestProvider()
    with runtime(empty,team=False) as args,driver(*args) as op:
        assert op('dsh_connect')['value']['ready']
        sid=op('dsh_rpc',dict(method='session/create',args={'request':{}}))['value']['sessionId']
        assert 'error' not in op('dsh_follow',dict(sessionId=sid,maxMessages=80))
        result=op('dsh_team_read',dict(sessionId=sid,action='board'))
        assert '未提供智能体团队' in result.get('error',''),list(result)
        assert not empty.calls
        print('PASS actual dsh web boot without agent-team: unsupported, no false status, zero inference')
