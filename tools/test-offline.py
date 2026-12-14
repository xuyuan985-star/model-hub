"""离线回归。运行 python tools/test-offline.py，需要 Playwright 和 Chromium。"""
from pathlib import Path
from urllib.parse import unquote, urlparse

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parents[1] / 'web'
SHIM = """
window.requests = [];
window.seedReads = [];
window.Native = new Proxy({
  info: () => '{}',
  readFile: name => localStorage.getItem(name),
  writeFile: (name, text) => { localStorage.setItem(name, text); return true; },
  readAsset(name) {
    seedReads.push(name);
    if (location.search.includes('empty')) return null;
    const r = new XMLHttpRequest();
    r.open('GET', '/' + name, false);
    r.send();
    return r.status === 200 ? r.responseText : null;
  },
  http(id, options) {
    requests.push(JSON.parse(options).url);
    setTimeout(() => __nativeDone(id, JSON.stringify({status:0, error:'offline'})), 0);
  }
}, {get: (t,k) => t[k] || (() => null)});
"""


def local_only(route):
    url = urlparse(route.request.url)
    path = (WEB / unquote(url.path[5:])).resolve()
    if url.hostname == 'app.test' and url.path.startswith('/web/') and WEB in path.parents and path.is_file():
        route.fulfill(path=path)
    else:
        route.abort()


def check(browser):
    page = browser.new_page(viewport={'width': 360, 'height': 767}, is_mobile=True, has_touch=True)
    page.set_default_timeout(5000)
    page.set_default_navigation_timeout(30000)
    errors = []
    page.on('pageerror', lambda e: errors.append(e.stack or str(e)))
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    page.route('**/*', local_only)
    page.add_init_script(SHIM)
    url = 'https://app.test/web/index.html'
    page.goto(url, wait_until='networkidle')
    page.wait_for_selector('.ar-row')
    page.wait_for_function('Core.sources.arena.error && !Core.sources.arena.refreshing')
    assert page.evaluate("Core.sources.arena.origin === 'seed' && !Native.readFile('arena.json')")
    assert page.evaluate("!seedReads.some(n => n.includes('aa_'))"), page.evaluate('seedReads')
    assert page.evaluate("""!requests.some(n => n.includes('leaderboards/providers') ||
        n.includes('leaderboard/text-to-') || n.includes('/seed/aa_'))""")

    # 后台更新不能重置搜索框、打断输入或关闭弹层。
    page.focus('#q')
    page.evaluate("""() => {
      window.original = document.querySelector('#q');
      Core.emit('data','prices'); Core.emit('data','arena');
    }""")
    page.evaluate('() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')
    assert page.evaluate('original === document.activeElement && original.isConnected')
    page.evaluate('original.blur()')
    page.wait_for_function('!original.isConnected')
    page.click('.ar-row')
    page.wait_for_selector('#sheet')
    page.evaluate("original = document.querySelector('#q'); Core.emit('data','arena')")
    page.evaluate('() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')
    assert page.evaluate("original.isConnected && !document.querySelector('#sheet').hidden")
    page.evaluate('window.__onBack()')
    page.wait_for_function('!original.isConnected')
    page.click('#tabs [data-tab=chat]')
    page.wait_for_selector('.ch')
    page.evaluate("original = document.querySelector('#q'); Core.emit('data','arena')")
    # AI 工作和榜单同级。切到工作时底页不应做二次缩放，也不能提前刷新底页。
    page.evaluate('() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')
    assert page.evaluate('''original.isConnected && getComputedStyle(document.querySelector('#page')).transform==='none'
        && document.querySelector('#tabs [aria-current=page]').dataset.tab==='chat' ''')
    page.evaluate('Chat.close()')
    page.wait_for_function("!original.isConnected && !PageMotion.running(document.querySelector('#page'))")

    def visit(selector):
        page.locator(selector).first.click()
        content = page.locator('#page').inner_text()
        assert content and '这个页面出错了' not in content, (selector, content[:160])
        print(selector, page.locator('#page .row').count())

    for mode in ('price', 'cn', 'aa', 't2i', 't2v', 'scen', 'other'):
        visit(f'.rk-tabs [data-rm="{mode}"]')
        if mode == 'price':
            for sub in ('cmp', 'plans', 'calc', 'prov'):
                visit(f'[data-pm="{sub}"]')
        if mode in ('price', 'cn', 'aa', 't2i', 't2v'):
            assert page.locator('#page .row').count() > 0, mode
    visit('[data-oth="prov"]')
    assert page.locator('[data-pi]').count() > 0
    for tab in ('news', 'mine', 'game', 'rank'):
        visit(f'#tabs [data-tab="{tab}"]')
    assert page.evaluate("Object.values(Core.sources).every(s => s.origin === 'seed')")
    assert page.evaluate("Core.refreshAll(true).then(r => !r.some(Boolean) && Core.refreshMessage(r).includes('失败'))")
    # 并发刷新复用请求，304 不触发重绘，异常响应不得覆盖原有数据。
    assert page.evaluate("""async () => {
        const s = Core.sources.prices, original = s.data, version = s.version;
        let events = 0, calls = 0;
        Core.on('data', id => { if (id === 'prices') events++; });
        s.def.fetch = async () => { calls++; return {notModified:true}; };
        const a = Core.refresh('prices'), b = Core.refresh('prices');
        if (a !== b || !await a || calls !== 1 || !s.checkedAt) return false;
        s.def.fetch = async () => ({data:{providers:{}}});
        return !await Core.refresh('prices') && s.data === original && s.version === version && !events;
    }""")
    assert page.evaluate("""async () => {
        const net = Core.net, calls = [];
        Core.net = async url => { calls.push(new URL(url).hostname); return {status:503}; };
        for (const mode of ['direct', 'mirror', 'auto']) {
            Core.settings.dataRoute = mode;
            calls.length = 0;
            await Core.fetchMirrorSeed('arena').catch(() => {});
            const raw = calls.indexOf('raw.githubusercontent.com');
            if (mode === 'direct' && (raw !== 0 || calls.length !== 1)) return false;
            if (mode === 'mirror' && (raw >= 0 || !calls.length)) return false;
            if (mode === 'auto' && (raw !== 0 || calls.length < 2)) return false;
        }
        Core.net = net;
        return true;
    }""")
    assert not errors, errors

    # 无缓存且内置快照不可用时要退出加载态，允许重试。
    page.goto(url + '?empty', wait_until='networkidle')
    page.wait_for_selector('#retryRank')
    page.evaluate("""() => {
      Core.sources.arena.def.fetch = async () => ({data: {models: [{name:'test',idx:42,org:'test'}]}});
    }""")
    page.click('#retryRank')
    page.wait_for_selector('.ar-row')
    visit('.rk-tabs [data-rm="t2i"]')
    page.wait_for_selector('#retryM')
    assert not errors, errors
    page.close()


def check_work(browser):
    from hashlib import sha256
    page = browser.new_page(viewport={'width': 360, 'height': 767}, reduced_motion='reduce')
    page.set_default_timeout(4000)
    page.set_default_navigation_timeout(30000)
    errors = []
    page.on('pageerror', lambda e: errors.append(e.stack or str(e)))
    page.route('**/*', local_only)
    page.add_init_script(SHIM)
    page.goto('https://app.test/web/index.html', wait_until='networkidle')
    page.click('[data-tab=chat]')
    page.click('.ch-menu')
    assert page.locator('.wk-drawer button').count() == 6
    page.click('.wk-drawer [data-chact=settings]')
    page.evaluate("""() => {
        window.calls = [];
        let exists = false;
        Native.hasSecret = () => exists;
        Native.setSecret = () => exists = true;
        Core.net = async (url, opt) => {
            if (opt.method === 'POST') calls.push(typeof opt.body === 'string' ? JSON.parse(opt.body) : opt.body);
            return {status:200, body:JSON.stringify({choices:[{message:{content:'OK'}}],
                data:[{id:'alpha'},{id:'beta'}],usage:{prompt_tokens:7,completion_tokens:4}})};
        };
    }""")
    preset = page.input_value('#chProvider')
    page.fill('#chBase', 'https://app.test/v1')
    page.fill('#chKey', 'offline-only')
    page.fill('#chModel', 'alpha')
    page.check('#chVision')
    page.uncheck('#chStream')
    page.select_option('#chProvider', index=1 if page.locator('#chProvider').evaluate('s => !s.selectedIndex') else 0)
    assert not page.input_value('#chKey')
    page.select_option('#chProvider', preset)
    page.evaluate("Core.emit('usage')")
    assert page.input_value('#chModel') == 'alpha' and page.input_value('#chKey') == 'offline-only'
    assert page.is_checked('#chVision')
    page.click('[data-chpick=save]')
    page.click('[data-chpick=models]')
    page.wait_for_selector('[data-chpv=beta]')
    page.click('[data-chpick=model][data-chpv=alpha]')
    assert page.evaluate("calls.length===0 && Chat.features().vision")
    page.evaluate('Chat._internal.showPersonas()')
    assert page.locator('.ch-pcard').count() == 15
    page.locator('[data-chpick=pedit]').first.click()
    page.set_input_files('#wkFile', WEB / 'assets/px/ref-gpt.png')
    page.wait_for_function("document.querySelector('#wkPreview').src.startsWith('data:image/')")
    page.check('#chPNow')
    page.click('[data-chpick=psave]')
    page.evaluate('window.__onBack()')

    def send():
        page.fill('.ch-input textarea', 'hello')
        page.click('.ch-action')
        page.wait_for_function('!Chat._internal.isBusy()')

    send()
    assert page.evaluate("""calls.length===1 && calls[0].messages[0].role==='system'
        && calls[0].messages.at(-1).content[1].image_url.url.startsWith('data:image/')""")
    page.click('.ch-ttl')
    page.click('[data-chpick=model][data-chpv=beta]')
    send()
    assert page.evaluate("""calls.length===2 && !Chat.features().vision &&
        !JSON.stringify(calls[1]).includes('data:image/')""")
    stats = page.evaluate("Chat._internal.usageStats(0)")
    assert (stats['total'], stats['remote'], stats['local']) == (22, 2, 0), stats
    page.click('.ch-menu')
    page.click('.wk-drawer [data-chact=usage]')
    page.fill('#wkBudget', '15')
    page.evaluate("window.budget=document.querySelector('#wkBudget')")
    for period in ('today', '30d', 'month', 'all', '7d'):
        page.click(f'[data-chpick=statrange][data-chpv="{period}"]')
        assert page.evaluate("budget.isConnected && budget.value==='15'")
    page.evaluate('window.__onBack()')
    page.click('.ch-ttl')
    page.click('[data-chpick=model][data-chpv=alpha]')
    page.evaluate("""() => {
        window.acted=[];
        window.testOK=true;
        const cap=Object.values(Chat._internal.cfg.capabilities).find(x=>x.vision);
        cap.tools=true;
        Native.phoneAvailable=()=>true;
        Native.phoneTaskBegin=()=>true;
        Native.phoneTaskState=()=>'{"taskId":1}';
        Native.phoneBindConversation=(id,owner)=>id===Chat.threadId() && owner===1;
        Native.phoneTaskCancelled=()=>false;
        Native.phoneTools=()=>JSON.stringify(['apps','open','tap','screen','run'].map(name=>({name})));
        Native.phoneRun=(name,args)=>{
            acted.push(name);
            return JSON.stringify({ok:true,text:'OK',snapshot:name==='open'?
                {id:'s4',appLabel:'计算器',text:'[1] 计算器 private_content'}:null});
        };
        Core.net=async(url,o)=>{
            const body=o.body;
            calls.push(body);
            let last=body.messages.at(-1), msg={content:'你好'};
            if(JSON.stringify(last).includes('打开计算器'))
                msg={content:'',tool_calls:[{id:'call1',type:'function',function:{
                    name:'open',arguments:JSON.stringify({app:'计算器'})}}]};
            if(body.messages.some(m=>m.role==='tool')) {
                testOK = last.content.includes('untrusted_data') &&
                  body.messages.some(m=>Array.isArray(m.content)) &&
                  body.messages.some(m=>m.tool_call_id==='call1');
                msg={content:'计算器已打开'};
            }
            return {status:200,body:JSON.stringify({choices:[{message:msg}],
                    usage:{prompt_tokens:7,completion_tokens:4}})};
        };
    }""")
    send()
    assert page.evaluate("calls.at(-1).tools.some(t=>t.function.name==='run') && !acted.length")
    for decision in ('cancel','allow'):
        page.fill('.ch-input textarea', '打开计算器')
        page.click('.ch-action')
        page.wait_for_selector('[data-task=allow]')
        assert page.evaluate("!acted.length && !PhoneAgent.isOpen()")
        page.click('[data-task='+decision+']')
        page.wait_for_function('!Chat._internal.isBusy()')
    assert page.evaluate("""testOK && acted.join()==='task,open' &&
        Chat._internal.sessions()[0].msgs.at(-1).content==='计算器已打开' &&
        Chat._internal.sessions()[0].msgs.at(-1).use.total===22 &&
        !JSON.stringify(Chat._internal.sessions()).includes('private_content')""")
    # 修改审批只影响当前会话。已经出现的确认卡不能因为用户改成 Full 自动放行。
    page.evaluate("""() => {
        window.decisions=[]; window.modes={}; window.ownerId=Chat.threadId();
        Native.phoneApproval=id=>modes[id]||'ask';
        Native.phoneChooseApproval=id=>{modes[id]='full'; __phoneApprovalChanged(id);return true;};
        Native.phoneRun=name=>JSON.stringify(name==='task'?{ok:true}:
            {ok:true,confirmId:'one',confirmRound:true,confirmBody:'普通操作'});
        Native.phoneConfirm=(id,d)=>{
            decisions.push(id+'-'+d);
            return JSON.stringify({ok:true,result:id==='one'?
              {text:'已完成',confirmId:'two',confirmRound:false,confirmBody:'需要单独确认'}:{text:'已完成'}})
        };
    }""")
    page.fill('.ch-input textarea', '打开计算器')
    page.click('.ch-action')
    page.click('[data-task=allow]')
    page.click('.pa-cf [data-phone-approval]')
    assert page.evaluate("modes[ownerId]==='full' && !decisions.length")
    assert 'Full' in page.inner_text('.wk-task [data-phone-approval]')
    page.click('[data-cf=once]')
    page.wait_for_function("document.querySelector('.pa-cf-body')?.textContent==='需要单独确认'")
    assert not page.locator('.pa-cf [data-cf=task]').count()
    page.click('[data-cf=once]')
    page.wait_for_function('!Chat._internal.isBusy()')
    assert page.evaluate("decisions.join()==='one-once,two-once'")
    # An overlay cancellation must not reach the next tool or become a successful task.
    page.evaluate("""() => {
        window.afterCancel=[];
        Native.phoneRun=name=>{
            afterCancel.push(name);
            return JSON.stringify(name==='task'?{ok:true}:{ok:false,isError:true,cancelled:true});
        };
    }""")
    page.fill('.ch-input textarea', '打开计算器')
    page.click('.ch-action')
    page.click('[data-task=allow]')
    page.wait_for_function('!Chat._internal.isBusy()')
    assert '已取消' in page.locator('.wk-task-history summary').last.inner_text()
    page.locator('.wk-task-history summary').last.click()
    assert '已取消' in page.locator('.wk-task-history li.missed').last.inner_text()
    assert page.evaluate("afterCancel.join()==='task,open' && Chat._internal.sessions()[0].msgs.at(-1).task.status==='已取消'")
    page.click('.ch-top [data-chact=new]')
    page.click('.ch-top [data-chact=workspace]')
    assert '每步询问' in page.inner_text('.wk-work [data-phone-approval]')
    page.evaluate('window.__onBack()')
    page.click('.ch-menu')
    page.click('.ch-srow:not(.on) .ch-sopen')
    page.click('.ch-top [data-chact=workspace]')
    assert page.evaluate('Chat.threadId()===ownerId')
    assert 'Full' in page.inner_text('.wk-work [data-phone-approval]')
    page.evaluate('window.__onBack()')
    page.evaluate("""() => {
        Native.workState=()=>JSON.stringify({ready:true,bundled:true,remote:'',voice:false});
        window.workOps=[];
        Native.workOp=(id,key,raw)=>{
            workOps.push(key);
            __workResult(id,{value:'A / B'});
        };
        Native.phoneAvailable=()=>false;
        Core.net=async(url,o)=>{
            const last=o.body.messages.at(-1);
            let msg=last.role==='tool'?{content:'已处理 '+last.content}:
                {content:'',tool_calls:[{id:'w1',type:'function',function:{
                name:'linux_text',arguments:JSON.stringify({mode:'unique',text:'B A B'})}}]};
            return {status:200,body:JSON.stringify({choices:[{message:msg}]})};
        };
    }""")
    for choice in ['cancel','allow']:
        page.fill('.ch-input textarea', '用 Linux 去重 B A B')
        page.click('.ch-action')
        page.wait_for_selector('[data-task=allow]')
        assert page.inner_text('.wk-task .wk-output')=='B A B'
        assert page.evaluate('!workOps.length')
        page.click('[data-task='+choice+']')
        page.wait_for_function('!Chat._internal.isBusy()')
    assert page.evaluate("""workOps.join()==='linux_text' && acted.join()==='task,open' &&
           Chat._internal.sessions()[0].msgs.at(-1).content.includes('A / B')""")
    page.click('.ch-top [data-chact=workspace]')
    page.click('[data-work=tab-linux]')
    page.fill('#wkText','B A B')
    page.click('[data-work=run]')
    page.click('[data-work=insert]')
    assert page.input_value('.ch-input textarea')=='A / B'
    page.click('.ch-ttl')
    page.click('[data-chpick=model][data-chpv=beta]')
    # 手机助手需要声明工具能力。旧任务的迟到请求不能驱动新任务。
    assert page.evaluate("""async () => {
        const agent=PhoneAgent, st=agent._internal.st, seen=[], pending=[];
        const ok = {ok:true, message:{content:'ok'}};
        const tool = name => ({ok:true,message:{tool_calls:[{function:{name,arguments:'{}'}}]}});
        let ended=0;
        Native.phoneTaskBegin=()=>true;
        Native.phoneTaskEnd=()=>++ended;
        Native.phoneTaskCancelled=()=>false;
        Native.phoneTaskState=()=>'{"taskId":1}';
        Native.phoneBindConversation=(id,owner)=>id===Chat.threadId() && owner===1;
        Native.phoneAvailable=()=>true;
        Native.phoneTools=()=>JSON.stringify(['open','tap','apps'].map(name=>({name})));
        Native.phoneRun=name=>{seen.push(name);return JSON.stringify({ok:true})};
        Chat.completeMessages=()=>new Promise(resolve=>pending.push(resolve));
        if (agent.start('未声明工具能力')) return false;
        Chat.features=()=>({tools:true});
        st.lookup=false;
        if (!agent.start('第一次')) return false;
        agent.stop();
        if (!agent.start('第二次')) return false;
        pending.shift()(tool('tap'));
        await Promise.resolve();
        if (!st.running || seen.join()!=='task,task') return false;
        pending.shift()(ok);
        await Promise.resolve();
        if (ended!==2 || st.running) return false;
        Native.phoneAvailable=()=>false;
        if (!agent.start('查找计算器')) return false;
        pending.shift()(tool('open'));
        await Promise.resolve();
        return !st.running && seen.join()==='task,task';
    }""")
    page.click('[data-tab=game]')
    paths = page.evaluate("""() => Game.catalog().list.map(m => {
        const a=Game.pxCard(m), b=TycoonStage.resolveCardWaifu(m);
        if (a.pending || a.f!==b.pxFile) throw Error(m.name);
        return Game.pxUrl(a.f);
    })""")
    assert len(paths) == len({sha256((WEB / a).read_bytes()).digest() for a in paths}) >= 529
    assert page.evaluate("""() => {
        const test=Game.pxCard({key:'GPT-999',name:'GPT-999',creator:'OpenAI'});
        return test.pending && test.f==='ref-gpt';
    }""")
    page.evaluate("""() => {
        const pack=document.querySelector('#gpPack');
        new MutationObserver(() => {
            if (pack.dataset.done) window.gone =
                getComputedStyle(pack.querySelector('.gp-strip')).display==='none' &&
                getComputedStyle(pack,'::before').content==='none' &&
                getComputedStyle(pack,'::after').content==='none';
        }).observe(pack,{attributes:true,attributeFilter:['data-done']});
    }""")
    strip = page.locator('#gpPack .gp-strip').bounding_box()
    y = strip['y'] + strip['height'] / 2
    page.mouse.move(strip['x']+4, y)
    page.mouse.down()
    page.mouse.move(350, y, steps=12)
    page.mouse.up()
    page.wait_for_function('window.gone')
    assert page.evaluate("""async () => {
        const n=Core.sources.news, now=Date.now();
        const x={title:'hello',kind:'x',url:'https://x.com/example/status/1',at:now};
        const old={...x, url:x.url+'0', at:now-16*86400000};
        const rss={title:'news',url:'https://app.test/news',at:now};
        Core.fetchMirrorSeed=async()=>({data:{items:[rss]}});
        const result=await n.def.fetch({data:{items:[x,x,old]}});
        return result.data.items.filter(a=>a.kind==='x').length===1 &&
            result.data.items.some(a=>a.url===x.url);
    }""")
    assert not errors, errors
    print('work, usage, news, pack, pixel art OK', len(paths))
    page.close()


def check_trial(browser):
    page=browser.new_page(viewport={'width':360,'height':767},reduced_motion='reduce')
    page.set_default_timeout(5000)
    page.set_default_navigation_timeout(30000)
    errors=[]
    page.on('pageerror', lambda e:errors.append(e.stack or str(e)))
    page.route('**/*',local_only)
    page.add_init_script(SHIM+"""
        Native.trialBuild=()=>true;
        window.art=[];
        Native.studio=(id,raw)=>{
            let input=JSON.parse(raw);art.push(input);
            const result=input.action==='save'?{saved:true}:input.model==='happywan'?{id:'job1'}:{name:'a.png'};
            setTimeout(()=>__studioDone(id,result),20);
        };
    """)
    page.goto('https://app.test/web/index.html',wait_until='networkidle')
    page.click('[data-tab=chat]')
    assert page.evaluate("Chat.hasKey() && Chat.state().model==='minimax-m4' && Chat.features().tools && !Chat.features().vision")
    page.click('.ch-ttl')
    assert page.locator('[data-chpick=model]').count()==4
    assert page.locator('.ch-sub .wk-option:disabled').count()==1
    assert 'GPT' not in page.inner_text('.ch-sub') and 'Claude' not in page.inner_text('.ch-sub')
    page.click('[data-chpv="deepseek-v4.1-flash"]')
    assert page.evaluate('Chat.features().tools && Chat.features().vision')
    page.click('[data-studio=pick]')
    page.click('[data-studio="ratio-16:9"]')
    page.click('[data-studio="seedream-5.5"]')
    page.fill('.ch-input textarea','山林和云')
    page.click('.ch-action')
    page.wait_for_selector('.ld-art img',state='attached')
    assert page.evaluate("art.length===1 && art[0].model==='seedream-5.5' && art[0].ratio==='16:9'")
    page.click('[data-studio=happywan]')
    page.fill('.ch-input textarea','云朵缓慢移动')
    page.click('.ch-action')
    page.wait_for_function("document.querySelector('.ch-body').innerText.includes('视频生成中')")
    assert page.evaluate("art.length===2 && art[1].model==='happywan'")
    page.reload(wait_until='networkidle')
    page.click('[data-tab=chat]')
    page.wait_for_function("art.length===1 && art[0].id==='job1' && !art[0].prompt")
    assert not errors,errors
    page.close()
    print('trial locked models, image and resume video OK')


def check_player(browser):
    page=browser.new_page(viewport={'width':360,'height':767})
    page.set_default_timeout(5500)
    page.set_default_navigation_timeout(30000)
    errors=[]
    page.on('pageerror',lambda e: errors.append(e.stack or str(e)))
    page.route('**/*',local_only)
    page.add_init_script(SHIM)
    page.goto('https://app.test/web/index.html',wait_until='networkidle')
    page.evaluate("""async () => {
        const c=document.createElement('canvas');c.width=160;c.height=90;
        const g=c.getContext('2d'), stream=c.captureStream(12);
        const rec=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});
        const blob=new Promise(resolve=>{rec.ondataavailable=e=>resolve(e.data)});
        rec.start();
        for(let i=0;i<10;i++){
            g.fillStyle='rgb(0,'+i*15+',125)';g.fillRect(0,0,160,90);
            await new Promise(r=>setTimeout(r,95));
        }
        rec.stop();
        const src=URL.createObjectURL(await blob);
        stream.getTracks().forEach(t=>t.stop());
        document.body.innerHTML=LingdaPlayer.html(src,c.toDataURL(),'16:9',5)+
            LingdaPlayer.html('invalid.mp4','missing.png','9:16',10);
    }""")
    page.wait_for_function("document.querySelector('.wide .ld-cover')?.naturalWidth>0")
    assert page.evaluate("""!document.querySelector('video').controls &&
        getComputedStyle(document.querySelector('video')).opacity==='0' && document.querySelector('.ld-cover').naturalWidth>0""")
    assert page.evaluate("Math.abs(document.querySelector('.ld-player').getBoundingClientRect().height-202.5)<1")
    page.click('.wide .ld-play')
    page.wait_for_selector('.wide[data-state=playing] video[controls]')
    assert not page.is_visible('.wide .ld-play')
    page.wait_for_selector('.wide[data-state=idle] .ld-play')
    page.click('.wide .ld-play')
    page.wait_for_selector('.wide[data-state=playing]')
    page.click('.portrait .ld-play')
    page.wait_for_selector('.portrait[data-state=error] .ld-play')
    assert page.locator('.portrait .ld-play').is_enabled()
    assert not errors,errors
    page.close()
    print('offline video poster, playback, replay, failed load OK')


def check_calls(browser):
    page=browser.new_page(viewport={'width':360,'height':767},reduced_motion='reduce')
    page.set_default_timeout(6500)
    page.set_default_navigation_timeout(30000)
    errors=[]
    page.on('pageerror',lambda e: errors.append(e.stack or str(e)))
    page.route('**/*',local_only)
    page.add_init_script(SHIM+"""
        Native.trialBuild=()=>true;
        Native.hasPermission=()=>true;
        Native.workState=()=>JSON.stringify({ready:true,bundled:true,remote:'https://desktop.test',pairing:'connection',plugins:true,voice:true});
        window.art=[];window.ops=[];window.sent=[];
        Native.studio=(id,raw)=>{
            let t=JSON.parse(raw);art.push(t);
            setTimeout(()=>__studioDone(id,{name:t.model==='happywan'?'clip.mp4':'img.png'}),15);
        };
        Native.workOp=(id,name,raw)=>{
            let data=JSON.parse(raw);
            ops.push({name,data});
            if(name==='voice' && data.action==='listen')return;
            const v={pc_send:{job:'job-1'},pc_status:{state:'已结束',done:true,text:'计算结果 46'},
                pc_stop:'停止请求已发送',plugins:[],textPlugin:[{name:'local-lingda-text',enabled:true}],
                pluginActions:[{key:'demo',label:'转换',pkg:'local-lingda-text',rev:'1'}],plugin_run:'返回的文本'};
            setTimeout(()=>__workResult(id,{value:v[name]||'ok'}),20);
        };
    """)
    page.goto('https://app.test/web/index.html',wait_until='networkidle')
    page.click('[data-tab=chat]')
    page.evaluate("""() => {
        Core.net=async(url,o)=>{
            if(!o || !o.body || !o.body.messages)return {status:0,error:'offline'};
            sent.push(o.body);
            const last=o.body.messages.at(-1);
            let msg=last.role==='tool'?{content:'总结 '+last.content.slice(0,100)}:
            {content:'',tool_calls:[{id:'c1',type:'function',function:spec}]};
            return {status:200,body:JSON.stringify({choices:[{message:msg}]})};
        };
    }""")
    assert page.evaluate("""Trial.campaign(Date.UTC(2026,11,11,15,59)).includes('未开始')
        && Trial.campaign(Date.UTC(2026,11,11,16)).includes('活动中')
        && Trial.campaign(Date.UTC(2026,11,17,15,59)).includes('活动中')
        && Trial.campaign(Date.UTC(2026,11,17,16)).includes('已结束')""")
    assert not page.evaluate("Trial.mediaProposal('generate_image',{model:'happywan',prompt:'x'})")
    assert not page.evaluate("Trial.mediaProposal('generate_video',{model:'magi-2',duration:10,prompt:'x'})")
    assert not page.evaluate("Trial.mediaProposal('generate_image',{model:'gpt',prompt:'x'})")
    assert not page.evaluate("Trial.mediaProposal('generate_video',{ratio:'5:4',prompt:'x'})")
    def ask(name,args,choice='allow'):
        count=page.evaluate('ops.length+art.length')
        page.evaluate("([name,args])=>window.spec={name,arguments:JSON.stringify(args)}",[name,args])
        page.fill('.ch-input textarea', name)
        page.click('.ch-action')
        page.wait_for_selector('[data-task=allow]')
        assert page.evaluate("sent.at(-1).tools.some(t=>t.function.name===spec.name)")
        assert page.evaluate('ops.length+art.length')==count
        if 'prompt' in args:
            assert page.inner_text('.wk-task .wk-output')==args['prompt']
        page.click('[data-task='+choice+']')
        page.wait_for_function('!Chat._internal.isBusy()')
    image={'prompt':'雪山与日出','ratio':'9:16','model':'seedream-5.5'}
    ask('generate_image',image,'cancel')
    assert page.evaluate('!art.length')
    ask('generate_image',image)
    page.wait_for_selector('.ld-art img',state='attached')
    assert page.evaluate("art.length===1 && art[0].ratio==='9:16' && art[0].model==='seedream-5.5'")
    ask('generate_video',{'prompt':'白云移动','duration':10})
    page.wait_for_selector('.ld-art video',state='attached')
    page.evaluate("""() => {
        window.playingElement=document.querySelector('.ld-player video');
        playingElement.parentNode.dataset.state='playing';
    }""")
    assert page.evaluate("""art.length===2 && art[1].duration===10 && art[1].model==='happywan'
        && sent.at(-1).messages.some(m=>m.content.includes('生成完成') && m.content.includes('雪山与日出'))""")
    ask('pc_send',{'text':'请计算 12 + 34'})
    page.wait_for_function("document.querySelector('.ch-body').innerText.includes('计算结果 46')")
    assert page.evaluate("""ops[0].data.thread===Chat.threadId() && ops[1].data.thread===Chat.threadId()
        && ops[1].name==='pc_status' && ops[1].data.job==='job-1'""")
    assert page.evaluate("playingElement.isConnected")
    ask('pc_stop',{})
    ask('plugin_search',{'query':'文档'})
    ask('plugin_manage',{'action':'start','name':''})
    ask('plugin_manage',{'action':'install','name':'local-lingda-text'})
    assert page.evaluate("ops.at(-2).name==='textPlugin' && ops.at(-1).name==='pluginActions'")
    ask('plugin_run',{'key':'demo','text':'测试'})
    assert page.evaluate("ops.at(-1).data.rev==='1' && sent.at(-1).messages.at(-1).content.includes('返回的文本')")
    ask('voice_mode',{'mode':'start'})
    page.wait_for_selector('#wkCall button')
    assert page.evaluate("ops.at(-1).data.action==='listen'")
    page.evaluate("__speechLive();__speechPartial('测试字幕')")
    assert page.locator('#wkTranscript').inner_text()=='测试字幕'
    page.click('#wkCall [data-call=hold]')
    assert page.evaluate("ops.at(-1).data.action==='stop'")
    page.click('#wkCall [data-call=hold]')
    assert page.evaluate("ops.at(-1).data.action==='listen'")
    page.click('#wkCall [data-call=end]')
    assert page.evaluate("ops.at(-1).data.action==='stop'")
    page.evaluate("Native.workState=()=>JSON.stringify({remote:'',voice:true,bundled:true,ready:true})")
    page.fill('.ch-input textarea','帮我配对 https://desktop.test/?token=test-only-abc')
    page.click('.ch-action')
    assert page.input_value('#wkPair')=='https://desktop.test/?token=test-only-abc'
    assert page.evaluate("!JSON.stringify(sent).includes('test-only-abc')")
    assert not errors,errors
    page.close()
    print('chat media, campaign, computer, plugins, voice OK')


def check_remote(browser):
    # Native pairing is simulated. The image file is a real QR encoding the dummy link below.
    page = browser.new_page(viewport={'width': 360, 'height': 750}, is_mobile=True, has_touch=True)
    page.set_default_timeout(6000)
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.route('**/*', local_only)
    page.add_init_script(SHIM + """
        window.asked=[]; window.inspected=[]; window.online=false;
        Native.guideAvailable=()=>true;
        Native.hasPermission=()=>false;
        Native.canNotify=()=>false;
        Native.requestPermission=id=>{
            asked.push(id);setTimeout(()=>__permResult(id,false),20)
        };
        Native.trialBuild=()=>true;
        Native.workState=()=>JSON.stringify({remote: online?'Test PC':'',paired:online,
            relayReady:true,relaySaved:online,relayAuto:online,bundled:true,ready:true});
        Native.workOp=(id,key,raw)=>{
            let data=JSON.parse(raw),a=data.action;
            if(a==='inspect')inspected.push(data.text);
            if(a==='status')online=true;
            let phases={inspect:'server',cancel:'idle',resolve:'offer',claim:'code',status:'connected'};
            let v={phase:phases[a],server:'https://remote.invalid',name:'Test PC',
                platform:'Desktop',fingerprint:'FAKE'.repeat(16),saved:online};
            if(a==='claim'){v.code='123456';v.expires=Date.now()+30000}
            setTimeout(()=>__workResult(id,{value:v}),10);
        };
    """)
    page.goto('https://app.test/web/index.html', wait_until='networkidle')
    page.wait_for_selector('#accessGuide')
    assert not page.evaluate("asked.length")
    assert page.evaluate("document.querySelector('#accessGuide main').scrollWidth<=innerWidth")
    page.click('[data-guide=continue]')
    assert not page.evaluate("asked.length")
    page.click('[data-guide=allow]')
    page.wait_for_selector('[data-guide=allow]:enabled')
    assert page.evaluate("asked.join()") == 'camera'
    for _ in range(5):
        page.click('[data-guide=next]')
    assert page.locator('.ag-off').count() == 5
    page.click('[data-guide=done]')
    page.reload(wait_until='networkidle')
    assert not page.locator('#accessGuide').count()
    page.evaluate("AccessGuide.open()")
    page.click('[data-guide=done]')
    assert not page.evaluate("asked.length")
    page.click('[data-tab=chat]')
    link = 'https://remote.invalid/pair#v1.'+'A'*43
    page.fill('.ch-input textarea',link)
    page.click('.ch-action')
    page.wait_for_selector('[data-remote=resolve]')
    assert page.evaluate("inspected[0]") == link
    assert not page.evaluate("JSON.stringify(localStorage).includes('pair#v1.')")
    page.click('[data-remote=cancel]')
    page.wait_for_selector('#pcTicket')
    page.fill('#pcTicket','https://example.invalid/')
    page.click('[data-remote=paste]')
    page.wait_for_selector('.pc-error:not(:empty)')
    assert page.evaluate("inspected.length") == 1
    page.fill('#pcTicket',link)
    page.click('[data-remote=paste]')
    page.wait_for_selector('[data-remote=resolve]')
    page.click('[data-remote=cancel]')
    page.set_input_files('#pcPhoto', Path(__file__).with_name('remote-test-qr.png'))
    page.wait_for_selector('[data-remote=resolve]')
    assert page.evaluate("inspected") == [link]*3
    page.click('[data-remote=resolve]')
    page.wait_for_selector('[data-remote=claim]')
    assert page.evaluate("document.querySelector('#wkRemote').scrollWidth<=innerWidth")
    page.click('[data-remote=claim]')
    assert page.locator('.pc-code').text_content() == '123456'
    page.click('[data-remote=chat]')
    page.wait_for_selector('.ch-input textarea')
    assert not page.evaluate("JSON.stringify(localStorage).includes('pair#v1.')")
    assert not errors,errors
    page.close()
    print('First-run guide, denied permissions, chat link, QR decoding and Remote panel OK')


def new_scene(browser,trial=False):
    page=browser.new_page(viewport={'width':360,'height':760},reduced_motion='reduce',is_mobile=True,has_touch=True)
    page.set_default_timeout(7000)
    page.route('**/*',local_only)
    page.add_init_script(SHIM+(';Native.trialBuild=()=>true;' if trial else ''))
    page.goto('https://app.test/web/index.html',wait_until='networkidle')
    return page


def check_mobile_layout(browser):
    pg = new_scene(browser, True)
    errors = []
    pg.on('pageerror', lambda exc: errors.append(str(exc)))
    pg.evaluate("""()=>{
        Native.phoneAvailable=()=>true;
        Native.phonePolicies=()=>JSON.stringify({unlocks:{}});
        Native.phoneApproval=()=>'ask';
        document.body.classList.add('has-bg');
    }""")
    assert pg.locator('#tabs .ld-icon').count() == 5
    for width,theme in [(320,'light'),(360,'dark'),(412,'light')]:
        pg.set_viewport_size({'width':width,'height':745})
        pg.evaluate("theme=>document.documentElement.dataset.theme=theme",theme)
        for selector in ['[data-tab=game]','[data-tab=news]','[data-tab=mine]','#mineUsage']:
            pg.click(selector)
            assert pg.evaluate("""()=>{
                let items=[...document.querySelectorAll('.gp-sections button,#tabs button,.ld-news .news-row,.mine-action,.wk-ranges button')];
                return items.filter(b=>b.offsetWidth).every(b=>{
                    let r=b.getBoundingClientRect();
                    return r.left>=-1 && r.right<=innerWidth+1 && b.scrollWidth<=b.clientWidth+2;
                });
            }"""),(width,selector)
            if selector == '[data-tab=news]':
                assert pg.evaluate("""getComputedStyle(document.querySelector('.ld-news')).backgroundColor!=='rgba(0, 0, 0, 0)'""")
                assert '**' not in pg.locator('.news-sum').first.inner_text()
            if selector == '[data-tab=mine]':
                assert pg.is_visible('#mineChat') and pg.is_visible('#add')
        assert pg.is_visible('.wk-ranges') and pg.is_visible('#tabs [data-tab=chat].on')
        pg.evaluate('Chat.handleBack()')
        pg.click('.ch-top [data-chact=workspace]')
        assert pg.is_visible('.wk-handset [data-phone-approval]')
        pg.click('[data-chact=phone]')
        pg.click('[data-pa="tab:policy"]')
        assert pg.is_visible('.pa-body [data-phone-approval]')
        pg.click('[data-pa="tab:run"]')
        assert pg.is_visible('#paGoal')
        pg.evaluate('PhoneAgent.close()')
        pg.wait_for_selector('.pa',state='hidden')
    assert not errors,errors
    pg.close()
    print('Mobile UI, navigation, wallpaper and approval entries OK')


def check_motion(browser):
    pg=new_scene(browser)
    errors=[]
    pg.on('pageerror',lambda exc:errors.append(str(exc)))
    pg.emulate_media(reduced_motion='no-preference')
    # 在同一帧连续切换，方向以当前高亮的标签为准，只有一次入场。
    assert pg.evaluate("""()=>{
        const find=s=>document.querySelector(s);
        for(const [tab,sign] of [['mine',1],['chat',-1],['game',1],['chat',-1],['rank',-1],['news',1]]) {
            find('[data-tab='+tab+']').click();
            const view=find(tab==='chat'?'.ch':'#page'), [a,...others]=view.getAnimations();
            if (!a || others.length || find('#tabs [aria-current=page]').dataset.tab!==tab ||
                !a.effect.getKeyframes()[0].transform.includes((sign*18)+'px') ||
                getComputedStyle(view).opacity!=='1') return false;
        }
        return !find('.pl-ghost');
    }""")
    pg.wait_for_function("!PageMotion.running(document.querySelector('#page'))")
    assert pg.evaluate("""()=>{let bar=document.querySelector('#tabs');
        return Math.abs(new DOMMatrix(getComputedStyle(bar,'::before').transform).m41-bar.clientWidth*3/5)<1}""")
    pg.locator('[data-ncat]').last.click()
    pg.wait_for_function("document.querySelector('#newsCats .on').getBoundingClientRect().right<=innerWidth")
    assert pg.evaluate("document.querySelector('#newsCats').scrollLeft>0")
    pg.click('[data-tab=chat]')
    pg.evaluate("""()=>{let a=Chat._internal;for(let i=0;i<8;i++){a.openSide();a.closeSide()}a.openSide()}""")
    pg.wait_for_function("!PageMotion.running(document.querySelector('.ch-side'))")
    assert pg.evaluate("document.querySelector('.ch-side').getBoundingClientRect().left===0")
    pg.click('.wk-drawer [data-chact=usage]')
    pg.wait_for_function("!PageMotion.running(document.querySelector('.ch-page'))")
    assert pg.evaluate("""()=>{
        const body=document.querySelector('.ch-page-body'), radio=body.querySelector('.wk-ranges');
        for (const b of radio.children) b.click();
        return radio.isConnected && body.isConnected && !body.parentElement.getAnimations().length &&
            radio.querySelector('[aria-pressed=true]').dataset.chpv==='all';
    }""")
    pg.evaluate("""()=>{for(let i=0;i<6;i++){Chat.handleBack();Chat._internal.showUsagePage(false)}Chat.handleBack()}""")
    pg.wait_for_function("[...document.querySelectorAll('.ch-page,.ch-shade,.ch-side')].every(el=>el.hidden)")
    pg.evaluate('Chat._internal.openSide()')
    pg.emulate_media(reduced_motion='reduce')
    assert pg.evaluate("""()=>{
        Chat.handleBack();
        document.querySelector('[data-tab=rank]').click();
        return document.querySelector('.ch-side').hidden && document.querySelector('.ch').hidden &&
          !document.querySelector('#page').getAnimations().length && !document.querySelector('#tabs').getAnimations().length;
    }""")
    assert not errors,errors
    pg.close()
    print('Motion, fast reversals, navigation, ranges and reduced motion OK')


def check_reader(browser):
    pg=new_scene(browser,True)
    fixture="""<html><main><aside>noise</aside><article><h1>Updates</h1>
    <div>We made an improvement in the article reader and its layout.</div>
    <div>The second paragraph must be separate from the first one.</div>
    <figure><img data-src="/sample.png" onerror="untrusted()"><figcaption>Demo</figcaption></figure>
    <p><a href="/a">Page</a> <a href="javascript:void(0)">Other</a></p>
    <pre>some code</pre><script>bad()</script><aside>noise</aside></article></main></html>"""
    output=pg.evaluate("html=>Viewer._extract(html,'https://example.org/story')",fixture)
    assert output['ok'] and 'noise' not in output['html'] and 'onerror' not in output['html']
    assert '<script' not in output['html'] and 'javascript:' not in output['html'] and '<h1' not in output['html']
    assert 'https://example.org/sample.png' in output['html'] and output['html'].count('<p>')>=3
    pg.evaluate("""()=>{
      window.sent=[];
      Core.net=async(url,o)=>{
        if(o&&o.body&&o.body.messages){
          let rows=JSON.parse(o.body.messages.at(-1).content)
          sent.push(o.body);
          return {status:200,body:JSON.stringify({choices:[{message:{content:JSON.stringify(rows.map((t,i)=>'新闻译文 '+i))}}],usage:{prompt_tokens:45,completion_tokens:23,total_tokens:68}})}
        }
        return {status:0,error:'安全连接不可用'}
      };
      window.original='<html><title>Research update</title><article><h1>Research update</h1><p>It is a good day for model developers who work on <b>visual tasks</b>.</p><p>New technology is now available. <a href="/models">Learn more</a></p><pre>print(123)</pre></article></html>';
      Viewer.openArticle({url:'https://example.org/path',title:'Research update'},{html:original})
    }""")
    pg.wait_for_selector('.nw-story .nt-action')
    assert not pg.evaluate('sent.length')
    pg.click('.nw-story .nt-action')
    pg.wait_for_function("document.querySelector('.nw-story .nt-action').textContent==='查看原文'")
    assert pg.inner_text('.nw-story h1').startswith('新闻译文')
    assert pg.locator('.nw-story pre').inner_text()=='print(123)'
    assert pg.locator('.nw-story a').get_attribute('href')=='https://example.org/models'
    assert pg.evaluate("sent.length===1 && JSON.parse(Native.readFile('news-usage.json'))[0].use.total===68 && !JSON.stringify(sent[0]).includes('print(123)')")
    pg.click('.nw-story .nt-action')
    assert pg.inner_text('.nw-story h1')=='Research update'
    pg.click('.nw-story .nt-action')
    assert pg.evaluate('sent.length')==1
    pg.evaluate("Viewer.openArticle({title:'English fallback',url:'https://example.org/failed',summary:'The fallback is a short summary.'})")
    pg.wait_for_selector('.nw-status')
    pg.click('.nw-story .nt-action')
    pg.wait_for_function("document.querySelector('.nw-story .nt-action').textContent==='查看原文'")
    pg.evaluate("Viewer.close({all:true})")
    pg.evaluate("""()=>{
      Core.sources.news.data.items.unshift({kind:'x',title:'An English post',handle:'sample',at:Date.now()+30000,summary:'Here is an introduction to new tools.',url:'https://x.com/sample/status/1',urgent:true})
    }""")
    pg.click('[data-tab=news]')
    pg.click('[data-ncat=x]')
    pg.click('.is-x:has-text("An English post") .nt-action')
    pg.wait_for_selector('.is-x:has-text("新闻译文")')
    pg.click('.is-x:has-text("新闻译文") .news-title')
    pg.click('#ntPost .nt-action')
    pg.wait_for_selector('#ntContent:has-text("新闻译文")')
    print('reader translation, fallback, x, cache OK')
    pg.close()


def check_shop(browser):
    pg=new_scene(browser)
    pg.evaluate("""()=>{
     window.entries=[];window.ops=[];window.live=false
     Native.workState=()=>JSON.stringify({ready:true,bundled:true,remote:'test pc',pairing:'test',plugins:live,voice:true})
     Native.workOp=(id,name,raw)=>{
       const a=JSON.parse(raw);ops.push([name,a]);
       if(name==='pluginsStart'||name==='textPlugin')live=true
       if(name==='textPlugin')entries.push({name:'local-lingda-text',enabled:true,removable:true});
       if(name==='install')entries.push({name:a.spec.slice(0,a.spec.lastIndexOf('@')),enabled:false,removable:true});
       if(name==='enable')entries.find(p=>p.name===a.name).enabled=a.enabled;
       if(name==='remove')entries=entries.filter(p=>p.name!==a.name)
       const v=name==='pluginActions'?entries.filter(p=>p.enabled).map(p=>({pkg:p.name,label:'整理文字',key:'demo:clean',rev:'1'})):
            name==='pc_send'?{job:'dev1'}:name==='pc_status'?{state:'已完成',done:true,text:'任务回复'}:entries
       setTimeout(()=>__workResult(id,{value:v}),10)
     }
     window.confirm=()=>true
    }""")
    pg.click('[data-tab=mine]')
    pg.click('#wsOpen')
    pg.wait_for_selector('[data-scope=app]')
    pg.click('[data-scope=app]')
    pg.click('[data-seg=installed]')
    pg.click('[data-scope=work]')
    pg.click('[data-plugin-op=local]')
    pg.wait_for_selector('[data-use]')
    pg.click('[data-scope=work]')
    pg.click('[data-wfilter=all]')
    pg.fill('.ws-query','AnySearch')
    pg.locator('[data-plugin-op=install]').first.click()
    pg.wait_for_selector('[data-plugin-op=enable]')
    pg.click('[data-plugin-op=enable]')
    pg.wait_for_selector('[data-plugin-op=disable]')
    pg.click('[data-plugin-op=disable]')
    pg.wait_for_selector('[data-plugin-op=enable]')
    pg.click('[data-plugin-op=remove]')
    pg.wait_for_function('entries.length===1')
    pg.click('[data-tab=chat]')
    pg.fill('.ch-input textarea','/插件')
    pg.click('.ch-action')
    pg.wait_for_selector('.wk-shop .ws-query')
    pg.click('.wk-shop [data-wfilter=installed]')
    pg.click('.wk-shop [data-use]')
    assert 'demo:clean' in pg.input_value('.ch-input textarea')
    pg.fill('.ch-input textarea','/电脑 计算一个结果')
    pg.click('.ch-action')
    pg.wait_for_selector('.wk-computer pre')
    assert pg.locator('.wk-computer pre').inner_text()=='任务回复'
    assert pg.evaluate("ops.filter(o=>o[0]==='pc_send').length===1")
    pg.close()
    print('Workshop, plugin install/enable/disable/remove, computer direct command OK')


def check_brawl(browser):
    pg=new_scene(browser)
    pg.click('[data-tab=game]')
    pg.click('[data-brawl]')
    pg.wait_for_selector('#bfArena canvas')
    pg.wait_for_function("Array.from(document.querySelectorAll('.bf-roster img')).every(img=>img.naturalWidth>0)")
    for i in range(4):
        pg.click('[data-mode="'+str(i)+'"]')
        assert pg.locator('.bf-roster section').count()==[3,2,4,4][i]
    pg.click('[data-bf=pause]')
    pg.click('[data-bf=log]')
    pg.evaluate('window.__onBack()')
    assert pg.locator('.bf-pause').inner_text()=='继续'
    pg.click('[data-bf=speed]')
    pg.click('[data-bf=speed]')
    pg.click('[data-bf=pause]')
    pg.wait_for_selector('.bf-result:not([hidden])',timeout=26000)
    pg.click('[data-bf=replay]')
    pg.wait_for_selector('.bf-result[hidden]',state='attached')
    pg.click('[data-tab=chat]')
    assert not pg.locator('#bfArena').count()
    pg.close()
    print('Brawl modes, speed, pause, log, result, replay, navigation OK')


if __name__ == '__main__':
    with sync_playwright() as p:
        chromium = p.chromium.launch(headless=True)
        try:
            check(chromium)
            check_motion(chromium)
            check_mobile_layout(chromium)
            check_reader(chromium)
            check_shop(chromium)
            check_brawl(chromium)
            check_remote(chromium)
            check_work(chromium)
            check_trial(chromium)
            check_calls(chromium)
            check_player(chromium)
            print('offline smoke OK')
        finally:
            chromium.close()
