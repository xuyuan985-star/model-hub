"""Explicit opt-in test for the reviewed marketplace release, in a throwaway local host."""
from pathlib import Path
from contextlib import contextmanager
import os,re,tarfile,json,tempfile,subprocess,time,hashlib,runpy,shutil
D=Path(os.environ['DSH_PREFIX']).resolve()
G=Path(os.environ['DSH_GO']).resolve()
HERE=Path(__file__).resolve().parent
T=runpy.run_path(str(HERE/'test-live-team.py'))
U=runpy.run_path(str(HERE/'test-upstream-plugin.py'))
PKG='dsh-agent-team-playbook'
VERSION='1.52.15'
TOOL='dsh-go-example-toolbox'
SHA='bd78e3aff787948514e5367bf05ad11426e51efbfa690f57342118ee57911216'
def verify(package,output):
    if hashlib.sha256(package.read_bytes()).hexdigest()!=SHA:raise ValueError('Unreviewed plugin')
    with tarfile.open(package,'r:gz') as archive:
        if len(archive.getmembers())!=76 or sum(m.size for m in archive)>24000000:raise ValueError('Unexpected package')
        for m in archive:
            if not m.isfile() or not m.name.startswith('package/') or '..' in Path(m.name).parts:raise ValueError(m.name)
            f=output/m.name[8:]
            if output not in f.resolve().parents or f.exists():raise ValueError(m.name)
            f.parent.mkdir(exist_ok=True,parents=True)
            f.write_bytes(archive.extractfile(m).read())
        meta=json.loads((output/'package.json').read_text())
        assert meta['name']==PKG and meta['version']==VERSION
        assert not set(meta.get('scripts',{})).intersection({'preinstall','install','postinstall'})
        assert not meta.get('dependencies')
        assert meta['main']=='lib/index.js'
        assert "on('open-playbook', () => ({ open: 'panel:playbook' }))" in (output/'lib/dshgo.js').read_text()
    print('PASS pinned playbook',VERSION,SHA,'no install hooks, panel-only composer action')
@contextmanager
def start(package):
    with tempfile.TemporaryDirectory() as base:
        root=Path(base).resolve()
        wd=root/'workspace';wd.mkdir()
        home=root/'home';home.mkdir()
        lib=root/PKG
        verify(package,lib)
        env=dict(PATH=os.environ['PATH'],HOME=str(home),DSH_HOME=str(home/'.dsh'),TMPDIR=str(root),LANG='C.UTF-8',CI='1',NO_COLOR='1',
                 DSH_TELEMETRY_DISABLED='1',npm_config_offline='true',npm_config_ignore_scripts='true',NO_UPDATE_NOTIFIER='1')
        # Host DSH needs native addons and fsync. Bind only the pinned code, the Node
        # binary and system libraries read-only. No shell, user HOME or project mount.
        # Keep loopback shared with the verification JVM outside the mount namespace.
        node=Path(shutil.which('node')).resolve()
        cmd=['bwrap','--die-with-parent','--unshare-pid','--unshare-ipc','--unshare-uts',
             '--dev','/dev','--proc','/proc','--tmpfs','/tmp',
             '--ro-bind','/lib','/lib','--ro-bind','/lib64','/lib64',
             '--ro-bind',str(node),'/bin/node','--ro-bind',str(D),str(D),
             '--ro-bind',str(G/'runtime/bridge'),str(G/'runtime/bridge'),
             '--bind',str(root),str(root),'--ro-bind',str(lib),str(lib),
             '--chdir',str(wd),'--setenv','PATH','/bin','/bin/node','--no-global-search-paths',
             str(D/'node_modules/@deepseek-ai/dsh/lib/bin.js')]
        profile=home/'.dsh/profiles/web'
        # Profile installation delegates to pnpm offline. The sandboxed plugin host only sees Node.
        (home/'.npmrc').write_text('ignore-scripts=true\noffline=true\n')
        installer=['node',cmd[-1]]
        child=subprocess.run(installer+['plugin','--profile','web','add',str(lib)],env=env,cwd=wd,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=40)
        if child.returncode:raise RuntimeError(child.stderr.decode()[-500:])
        # Only the three reviewed files, from the same pinned DSH Go tag as the host.
        toolbox=root/TOOL
        for f,digest in [
            ('package.json','9b3fabe891fb5ebde7a40c35b4f062837c1ae5b3a63e06a04189cc5b703e93bf'),
            ('lib/index.js','f4f3a0fc1b860bc3a7c0dd1c256fad3a985aa4f135f1a94939074e70e43b840f'),
            ('cordis.patch.yml','632985fc48afbb2544ecdc21678253dcac10bf7d129e235fff9a9da88a50cb76')]:
            b=(G/'examples/plugins'/TOOL/f).read_bytes()
            if hashlib.sha256(b).hexdigest()!=digest:raise ValueError('Unreviewed toolbox')
            (toolbox/f).parent.mkdir(parents=True,exist_ok=True)
            (toolbox/f).write_bytes(b)
        cmd[cmd.index('--chdir'):cmd.index('--chdir')]=['--ro-bind',str(toolbox),str(toolbox)]
        subprocess.run(installer+['plugin','--profile','web','add',str(toolbox)],env=env,cwd=wd,
                       capture_output=True,check=True,timeout=40)
        (wd/'AGENTS.md').write_text('Unrelated isolated test file\n')
        pkg=json.loads((profile/'package.json').read_text())
        assert PKG in pkg['dsh']['profile']['bundles']
        assert (profile/'node_modules'/PKG/'lib/index.js').read_bytes()==(lib/'lib/index.js').read_bytes()
        print('PASS real offline dsh plugin --profile web add, isolated verified local package; lifecycle scripts disabled')
        rows=[dict(id=x,disabled=True) for x in ['session-title-llm','llm-pi-ai','llm-deepseek-account','session-telemetry-otel','desktop-product-telemetry','web-search-deepseek','web-deepseek-api','web-fetch-http','tool-web']]
        rows.append(dict(insert=[dict(id='dsh-go-bridge',name=str(G/'runtime/bridge/dsh-go-bridge/lib/index.js'))]))
        (profile/'cordis.patch.yml').write_text(json.dumps(rows))
        with tempfile.TemporaryFile('w+') as log:
            p=subprocess.Popen(cmd+['web','--host','127.0.0.1','--port','0','--no-open'],cwd=wd,env=env,stdout=log,stderr=log)
            try:
                for _ in range(200):
                    data=os.pread(log.fileno(),512000,0).decode('utf8','replace')
                    launch=re.search(r'dsh web: http://127\.0\.0\.1:(\d+)/\?token=([a-zA-Z0-9_-]+)',data)
                    if launch or p.poll() is not None:break
                    time.sleep(.18)
                if not launch:raise RuntimeError('no host '+re.sub(r'(token=|sk-)\S+','[hidden]',data)[-540:])
                yield int(launch[1]),launch[2],wd
            finally:
                p.terminate()
                try:p.wait(6)
                except subprocess.TimeoutExpired:p.kill();p.wait()
        assert (wd/'AGENTS.md').read_text()=='Unrelated isolated test file\n'
        print('PASS no project playbook installed, no model or production credential configured')

def panels(pg,op,rpc,sid,shot,wd):
    def press(selector):
        pg.locator(selector).click()
        pg.wait_for_function("""() => {
            const r=document.querySelector('.dp-sheet');
            return r&&!r.innerText.includes('正在核对')&&!!r.querySelector('button');
        }""")
        assert pg.evaluate("document.querySelector('.dp-sheet').scrollWidth<=document.querySelector('.dp-sheet').clientWidth+1")
    def choose(label):
        press('[data-panel=select]:text-is("'+label+'")')
    def action(label):
        press('[data-panel=action]:text-is("'+label+'")')
    def toggle(enabled):
        rows=rpc('enable',dict(name=TOOL,enabled=enabled))['value']
        x=next(x for x in rows if x['name']==TOOL)
        assert x['enabled']==enabled and not x['errorCode'] and not x['restartRequired']
    def body():return pg.inner_text('.dp-sheet')
    def enter():
        pg.click('#chPanels')
        pg.wait_for_selector('.dp-sheet section,.dp-sheet [role=alert]')
        assert not pg.locator('.dp-sheet [role=alert]').count(),body()
    def back():press('[data-panel=back]')
    assert pg.locator('#chPanels').is_visible()
    shot('panels-entry')
    pg.fill('.ch-input textarea','请保留这份草稿')
    enter()
    assert '协作规程参数 · 暂不支持' in body() and 'v1.52.15' in body() and 'v0.1.0' in body(),body()
    shot('panels')
    choose('协作规程')
    assert pg.locator('[data-panel=action]').count()==1,body()
    action('检查冲突…')
    assert '已打开「处理同名文件」' in body() and '1. AGENTS.md' in body(),body()
    assert pg.locator('.dp-sheet dd').all_text_contents()[1:]==['1 / 1','1. AGENTS.md']
    assert not pg.locator('.dp-sheet button:text-is("覆盖"),.dp-sheet button:text-is("备份")').count()
    shot('conflicts')
    # Move only the synthetic fixture. The plugin's actual feed polls every four seconds.
    marker=wd/'AGENTS.md'
    assert marker.read_text()=='Unrelated isolated test file\n'
    marker.rename(wd/'fixture.saved')
    try:
        pg.wait_for_timeout(4600)
        action('刷新')
        assert '已重新检测' in body() and '0 / 0' in body() and '安装到工作区' not in body(),body()
        shot('rescanned')
    finally:(wd/'fixture.saved').rename(marker)
    print('PASS native playbook -> open conflicts -> typed workspace rows 1/1 -> actual feed changed -> reload receipt and 0/0, read only')
    back()
    choose('状态')
    assert pg.inner_text('.dp-sheet strong')=='0'
    back()
    for _ in range(2):
        choose('标记这段对话')
        assert '已标记' in body()
    choose('状态')
    assert pg.inner_text('.dp-sheet strong')=='1'
    shot('marked')
    print('PASS real session.actions mark twice -> toast twice -> plugin metric 0 to 1, same session')
    back()
    choose('选模板')
    toggle(False)
    action('日报')
    assert pg.locator('.dp-sheet [role=alert]').count()==1 and not pg.locator('[data-panel=append]').count(),body()
    shot('stale')
    press('[data-panel=refresh]')
    assert '选模板' not in body()
    toggle(True)
    press('[data-panel=refresh]')
    choose('选模板')
    action('代码评审')
    text='评审这段改动，先说风险最高的问题。'
    assert text in body() and pg.input_value('.ch-input textarea')=='请保留这份草稿'
    shot('template')
    pg.click('[data-panel=append]')
    assert pg.input_value('.ch-input textarea')=='请保留这份草稿\n'+text
    assert pg.evaluate('h.cur().dshSessionId')==sid
    print('PASS disabled while open rejected, manual rediscovery after re-enable, real review template -> explicit append retaining draft, no send')
    assert 'error' in op('dsh_panel_read',dict(sessionId='not-followed'))
    meta=op('dsh_panel_read',dict(sessionId=sid))['value']
    args=dict(sessionId=sid,generation=meta['generation'],rev=meta['rev'],pkg=PKG,version=VERSION,id='conflicts',surface='panels',action='reload')
    for changes in [dict(generation=-1),dict(rev='stale'),dict(pkg='unreviewed'),dict(version='9.0.0'),
                    dict(id='settings'),dict(action='backup'),dict(action='overwrite'),dict(choice='foreign')]:
        assert 'error' in op('dsh_panel_act',dict(args,**changes)),changes
    assert op('dsh_panel_act',args)['value']['refresh']
    print('PASS no stale connection, stale catalog, unknown package, wrong version, unsupported surface, backup/overwrite or forged value; valid refresh still works')

def exercise(args,wd):
    from playwright.sync_api import sync_playwright
    scene=runpy.run_path(str(HERE/'test-offline.py'))['new_scene']
    with U['driver'](*args) as rpc,T['driver'](*args) as op,sync_playwright() as pw:
        def toggle(flag):
            rows=rpc('enable',dict(name=PKG,enabled=flag))['value']
            item=next(x for x in rows if x['name']==PKG)
            assert item['enabled']==flag and not item['errorCode'] and not item['restartRequired']
        row=next(x for x in rpc('plugins')['value'] if x['name']==PKG)
        assert row['version']==VERSION and not row['errorCode']
        assert not [x for x in rpc('pluginActions')['value'] if x['pkg']==PKG and x['id']=='open-playbook']
        print('PASS installed release 1.52.15 discovered, native-only panel absent from text actions')
        toggle(False)
        browser=pw.chromium.launch()
        pg=scene(browser)
        pg.set_default_timeout(18000)
        pg.set_viewport_size({'width':360,'height':767})
        errors=[];calls=[]
        pg.on('pageerror',lambda e:errors.append(str(e)))
        def dispatch(name,data):
            if not name.startswith('dsh_') and name!='events':return {'error':'disabled'}
            method=data.get('method') or data.get('action')
            if name!='events':calls.append((name,method))
            if method in ('session/prompt','commands/execute'):return {'error':'unexpected request'}
            return op(name,data)
        pg.expose_function('localDSH',dispatch)
        pg.evaluate("""() => {
            window.h=Chat._internal.dshHost;
            Native.workState=()=>JSON.stringify({bundled:true,ready:true,plugins:true});
            Native.workOp=(id,k,v)=>localDSH(k,JSON.parse(v)).then(r=>__workResult(id,r));
            let pumping=false;
            window.pump=setInterval(async()=>{
                if(pumping)return;
                pumping=true;
                try{const r=await localDSH('events',{});if(r.value.length)__dshNativeEvent(r.value);}
                finally{pumping=false;}
            },100);
        }""")
        def click(k):
            pg.click('[data-team="'+k+'"]')
            pg.wait_for_selector('[data-team=refresh]:not([disabled])')
        def shot(tag):
            if os.environ.get('SHOTS'):
                pg.wait_for_timeout(270)
                pg.screenshot(path=os.environ['SHOTS']+'/'+tag+'.png')
        try:
            pg.click('[data-tab=chat]')
            assert not pg.locator('#chPanels').is_visible()
            pg.click('#chMode')
            pg.wait_for_function("h.cur().engine==='dsh' && h.cur().dshSessionId")
            sid=pg.evaluate('h.cur().dshSessionId')
            pg.click('#chTeamEntry')
            click('guide')
            assert '请先在插件工坊启用' in pg.inner_text('.dt-sheet'),pg.inner_text('.dt-sheet')[:190]
            shot('playbook-off')
            toggle(True)
            click('refresh')
            assert pg.locator('[data-team=guideHelp]').is_visible(),pg.inner_text('.dt-sheet')[:190]
            click('guideHelp')
            assert '用法：/atp' in pg.inner_text('.dt-sheet'),pg.inner_text('.dt-sheet')[:225]
            shot('playbook-help')
            click('guideSummary')
            assert '多智能体协作规程（agent-team-playbook）' in pg.inner_text('.dt-sheet')
            shot('playbook-summary')
            toggle(False)
            click('guideHelp')
            assert pg.locator('[role=alert]').count() and not pg.locator('.dt-sheet details').count()
            click('refresh')
            assert '请先在插件工坊启用' in pg.inner_text('.dt-sheet')
            toggle(True)
            click('refresh');click('guideHelp')
            assert '用法：/atp' in pg.inner_text('.dt-sheet')
            print('PASS UI disabled state, real re-enable, /atp help and summary, stale button refused, refresh recovery')
            pg.click('[data-team=close]')
            panels(pg,op,rpc,sid,shot,wd)
            assert 'error' in op('dsh_rpc',dict(method='commands/execute',args={'agentId':sid,'line':'/atp help','submittedAttachments':[]}))
            pg.fill('.ch-input textarea','/atp help')
            pg.click('.ch-action')
            pg.wait_for_timeout(500)
            assert not any(method in ('session/prompt','commands/execute') for _,method in calls)
            assert not errors,errors
            print('PASS no automatic slash command forwarding, no prompt or generic command bypass')
        except Exception:
            shot('failed')
            raise
        finally:
            pg.evaluate('clearInterval(pump)')
            browser.close()

if __name__=='__main__':
    with start(Path(os.environ['LD_PLAYBOOK_TGZ'])) as args:
        exercise(args[:2],args[2])
