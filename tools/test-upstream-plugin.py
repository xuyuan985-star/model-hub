"""Launch the pinned public dsh and upstream bridge in an isolated HOME. No model calls."""
import os, json, tempfile, time, pathlib, re, subprocess, socket, shutil, http.client
from contextlib import contextmanager
Path=pathlib.Path
GO=Path(os.environ['DSH_GO']).resolve()
NODE=Path(os.environ['DSH_PREFIX']).resolve()/'node_modules/@deepseek-ai/dsh'
def begin():
    assert json.loads((NODE/'package.json').read_text())['version']=='0.3.0-rc.2'
    assert json.loads((GO/'runtime/bridge/dsh-go-bridge/package.json').read_text())['version']=='0.5.0'
@contextmanager
def runtime():
    begin()
    with tempfile.TemporaryDirectory() as tmp:
        base=Path(tmp)
        (base/'.dsh').mkdir()
        with socket.socket() as s:
            s.bind(('127.0.0.1',0))
            port=s.getsockname()[1]
        profile=base/'.dsh/profiles/web'
        env=dict(PATH=os.environ['PATH'], HOME=tmp,DSH_HOME=str(base/'.dsh'),LANG='C.UTF-8',NO_COLOR='1',
                 DSH_TELEMETRY_DISABLED='1',npm_config_offline='true',NO_UPDATE_NOTIFIER='1',CI='1')
        local='local-lingda-text'
        source=base/local
        shutil.copytree(Path(__file__).resolve().parents[1]/'web/seed'/local,source)
        subprocess.run(['node',str(NODE/'lib/bin.js'),'plugin','--profile','web','add',str(source)],
                       cwd=tmp,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=75,check=True)
        installed=json.loads((profile/'package.json').read_text())
        modules=profile/'node_modules'
        assert local in installed['dsh']['profile']['bundles'] and (modules/local/'index.js').read_bytes()==(source/'index.js').read_bytes()
        print('PASS actual dsh plugin --profile web add, bundled local-lingda-text registered')

        fixture=base/'fixture';fixture.mkdir()
        entry='wave10-config-fixture-package'
        (fixture/'fixture.mjs').write_text((GO/'runtime/tests/plugin-config-fixture.mjs').read_text().replace('__PREFIX__',str(NODE.parents[2])))
        (fixture/'package.json').write_text(json.dumps(dict(name=entry,version='1.0.0',type='module',
          exports={'.':'./fixture.mjs','./package.json':'./package.json'})))
        (fixture/'cordis.patch.yml').write_text(json.dumps([dict(insert=[dict(id='fixture-a',name=entry,config=dict(secret='SYNTHETIC_FORBIDDEN'))])]))
        (modules/entry).symlink_to(fixture,target_is_directory=True)
        (fixture/'node_modules').symlink_to(NODE.parents[1],target_is_directory=True)
        bundle=base/'bundle';bundle.mkdir()
        (bundle/'node_modules').symlink_to(modules,target_is_directory=True)
        (bundle/'index.mjs').write_text('export function apply(){}')
        (bundle/'package.json').write_text(json.dumps(dict(name='config-owner',version='1.0.0',type='module',
            exports={'.':'./index.mjs','./package.json':'./package.json','./cordis.patch.yml':'./cordis.patch.yml'},
            dsh={'bundle':{'patch':'./cordis.patch.yml'}})))
        shutil.move(fixture/'cordis.patch.yml',bundle/'cordis.patch.yml')
        (modules/'config-owner').symlink_to(bundle,target_is_directory=True)
        quick='dsh-go-example-quick'
        quickdir=GO/'examples/plugins'/quick
        (modules/quick).symlink_to(quickdir,target_is_directory=True)
        installed['dependencies'].update({'config-owner':'file:'+str(bundle),entry:'file:'+str(fixture),quick:'file:'+str(quickdir)})
        installed['dsh']['profile']['bundles'].extend([quick,'config-owner'])
        (profile/'package.json').write_text(json.dumps(installed))
        rows=[dict(id=x,disabled=True) for x in ['session-title-llm','llm-pi-ai','llm-deepseek-account','session-telemetry-otel','web-search-deepseek','web-deepseek-api','web-fetch-http','tool-web']]
        rows.append(dict(insert=[
          dict(id='dsh-go-bridge',name=str(GO/'runtime/bridge/dsh-go-bridge/lib/index.js')),
          dict(id='dsh-go-example-toolbox',name=str(GO/'examples/plugins/dsh-go-example-toolbox/lib/index.js'))]))
        (profile/'cordis.patch.yml').write_text(json.dumps(rows))
        with tempfile.TemporaryFile('w+') as log:
            p=subprocess.Popen(['node',str(NODE/'lib/bin.js'),'web','--host','127.0.0.1','--port',str(port),'--no-open'],cwd=tmp,env=env,stdout=log,stderr=log)
            try:
                for _ in range(160):
                    data=os.pread(log.fileno(),1024*512,0).decode('utf8','replace')
                    launch=re.search(r'dsh web: http://127\.0\.0\.1:\d+/\?token=([a-zA-Z0-9_-]+)',data)
                    if launch:break
                    if p.poll() is not None:break
                    time.sleep(.25)
                if not launch:
                    raise RuntimeError('boot failed '+re.sub(r'(token=|sk-)\S+','[hidden]',data)[-1200:])
                yield port,launch[1]
            finally:
                p.terminate()
                try:p.wait(4)
                except subprocess.TimeoutExpired:p.kill();p.wait()
def probe(port,token):
    conn=http.client.HTTPConnection('127.0.0.1',port,timeout=10)
    conn.request('GET','/?token='+token)
    r=conn.getresponse()
    assert r.status in (302,303),r.status
    cookie=r.getheader('Set-Cookie').split(';')[0];r.read()
    def call(path,body=None):
        conn.request('GET' if body is None else 'POST','/dsh-go/v1/'+path,None if body is None else json.dumps(body),{'Cookie':cookie,'Content-Type':'application/json'})
        res=conn.getresponse();data=res.read()
        return res.status,json.loads(data)
    code,c=call('contributions?v=1&app=2.3.3&locale=zh-CN&surfaces=composer.actions,composer.tools,message.actions,session.actions')
    assert code==200,code
    print('bridge',c['bridge'],'plugins',[(p['pkg'],p['state'],p['contributes'].get('composer.tools')) for p in c['plugins']])
    req=dict(v=1,locale='zh-CN',pkg='dsh-go-example-toolbox',surface='composer.tools',id='count',context={'draft':'灵搭🌍'},scope={'sessionId':'offline'})
    success=call('invoke',req)
    assert success[0]==200 and success[1]['effects'][0]['text']=='输入框里有 3 个字'
    assert call('invoke',dict(req,id='gone'))[0]==404 and call('invoke',dict(req,v=99))[0]==400
    print('PASS count=3, bad version 400 and absent action 404')
    print('config',call('plugin-config')[0],[(e['entryId'],e.get('package'),e['configurable'],e['writable'],e.get('reason'),e.get('state'),e.get('kind'),e.get('bundle'),e.get('source')) for e in call('plugin-config')[1]['entries'] if 'fixture' in e['entryId']])
    conn.close()

@contextmanager
def driver(port,token):
    child=subprocess.Popen(['java','-cp',os.environ['LD_PLUGIN_CP'],'app.modelhub.LivePluginDriver',str(port)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
    try:
        child.stdin.write(token+'\n')
        def call(op,data=None):
            child.stdin.write(json.dumps(dict(op=op,data=data or {}))+'\n')
            child.stdin.flush()
            return json.loads(child.stdout.readline())
        yield call
    finally:
        child.stdin.close()
        child.wait(5)

def web(rpc):
    import runpy
    from playwright.sync_api import sync_playwright
    lib=runpy.run_path(str(Path(__file__).with_name('test-offline.py')))
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        pg=lib['new_scene'](browser)
        pg.set_default_timeout(15000)
        seen=[];errors=[]
        pg.on('pageerror',lambda err:errors.append(str(err)))
        def dispatch(op,args):
            assert op in ['plugins','pluginActions','plugin_invoke','pluginConfigList','pluginConfigGet','pluginConfigSet']
            seen.append(op)
            return rpc(op,json.loads(args))
        pg.expose_function('callDSH',dispatch)
        pg.evaluate("""() => {
          Native.workState=()=>JSON.stringify({bundled:true,ready:true,plugins:true});
          Native.workOp=(id,op,args)=>callDSH(op,args).then(data=>__workResult(id,data));
        }""")
        pg.click('[data-tab=chat]')
        pg.click('.ch-launch [data-worktab=plugins]')
        pg.click('.ch-page [data-scope=work]')
        pg.wait_for_selector('.ch-page .ws-query')
        pg.fill('.ch-page .ws-query','dsh-go-example-toolbox')
        pg.wait_for_selector('[data-ws-run$=":count"]')
        assert not pg.locator('[data-ws-run$=":pick"]').count()
        def shot(name):
            if os.environ.get('SHOTS'):
                pg.wait_for_timeout(260)
                pg.screenshot(path=os.environ['SHOTS']+'/'+name+'.png')
        shot('plugin-live')
        pg.click('[data-ws-run$=":count"]')
        pg.fill('#wsRunInput','灵搭🌍')
        pg.click('[data-ws-run-go]')
        pg.wait_for_function("document.querySelector('.ws-run-pre')?.textContent==='输入框里有 3 个字'")
        assert seen.count('plugin_invoke')==1
        shot('plugin-receipt')
        print('PASS real Web UI through Java WorkHost and dsh web, single count invocation, no fake panel action')
        pg.click('[data-ws-run-cancel]')
        pg.fill('.ch-page .ws-query','config-owner')
        assert pg.locator('[data-config-id="fixture-a"]').count()==1
        before=rpc('pluginConfigGet',dict(name='config-owner',id='fixture-a'))['value']
        assert 'SYNTHETIC_FORBIDDEN' not in json.dumps(before) and 'secret' not in before['fields']
        stale=dict(name='config-owner',id='fixture-a',revision=before['revision'],value='forbidden')
        assert 'error' in rpc('pluginConfigSet',dict(stale,field='secret'))
        pg.click('[data-config-id="fixture-a"]')
        pg.wait_for_selector('[data-config-index]')
        assert 'SYNTHETIC_FORBIDDEN' not in pg.inner_text('body')
        row=pg.locator('label.fld').filter(has_text='ordinary')
        row.locator('input').fill('ordinary-new')
        row.locator('..').locator('button').click()
        pg.wait_for_function("document.querySelector('[data-config-msg]')?.textContent.includes('已保存')")
        shot('plugin-config')
        assert rpc('pluginConfigGet',dict(name='config-owner',id='fixture-a'))['value']['fields']['ordinary']=='ordinary-new'
        print('PASS actual runtime configuration updated, sensitive fields absent')
        assert 'error' in rpc('pluginConfigSet',dict(stale,field='ordinary'))
        assert rpc('pluginConfigGet',dict(name='config-owner',id='fixture-a'))['value']['fields']['ordinary']=='ordinary-new'
        print('PASS rejected secret write and stale revision, value preserved')
        assert not errors,errors
        browser.close()
if __name__=='__main__':
    with runtime() as args:
        probe(*args)
        with driver(*args) as rpc:
            quick='dsh-go-example-quick'
            rows=rpc('plugins')['value']
            assert any(x['name']==quick and x['enabled'] for x in rows)
            assert not any(x['name']=='dsh-go-example-toolbox' for x in rows)
            for enabled in (False, True):
                result=rpc('enable',dict(name=quick,enabled=enabled))
                assert next(x['enabled'] for x in result['value'] if x['name']==quick)==enabled
                actions=rpc('pluginActions')['value']
                assert any(x['pkg']==quick for x in actions)==enabled
            print('PASS real manager disable/enable, capability removal and return')
            native=next(a for a in actions if a['id']=='outline' and a['pkg']=='local-lingda-text')
            assert native['acceptsText'] and any(a.get('acceptsText')==False for a in actions)
            assert all(a['surface']!='session.actions' for a in actions)
            print('PASS official wants restricted to supported text surfaces, no synthetic session')
            local=rpc('plugin_invoke',dict(key=native['key'],rev=native['rev'],text='# 云端候选\n正文\n## 安装'))
            assert local['value']['text']=='# 云端候选\n## 安装' and local['value']['usedStatic'] is False
            print('PASS real installed local-lingda-text outline, 2 headings, no static fallback')
            one=next(a for a in actions if a['id']=='count')
            result=rpc('plugin_invoke',dict(key=one['key'],rev=one['rev'],text='灵搭🌍'))
            assert result['value']['text']=='输入框里有 3 个字' and result['value']['usedStatic'] is False
            for key,version in [(one['key'],'0.0.0'),(one['key']+'-deleted',one['rev'])]:
                assert 'error' in rpc('plugin_invoke',dict(key=key,rev=version,text='blocked'))
            print('PASS Java checked dynamic result, rejected stale version and missing operation')
            assert 'error' in rpc('pluginConfigGet',dict(id='credentials',name='config-owner'))
            configs=rpc('pluginConfigList')['value']
            print('configurable',len(configs))
            web(rpc)
