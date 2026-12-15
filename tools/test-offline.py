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
    assert page.locator('.wk-drawer [data-chact=help]').count() == 1
    page.click('.wk-drawer [data-chact=settings]')
    assert page.is_visible('[data-ws-hide=api]')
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

    page.click('[data-chact=attach]')
    with page.expect_file_chooser() as chooser:
        page.click('[data-ws=pick]')
    chooser.value.set_files(WEB/'assets/px/ref-gpt.png')
    page.wait_for_selector('#wsDraft img')
    assert not page.evaluate('calls.length')
    assert not page.evaluate("Chat.runGoal('unauthorized fixture')")
    assert not page.evaluate('calls.length')
    page.click('#wsDraft img')
    page.wait_for_selector('.ld-photo.ld-loaded')
    assert page.evaluate('__onBack()')
    page.click('[data-ws=remove]')
    assert not page.is_visible('#wsDraft')
    with page.expect_file_chooser() as chooser:
        page.click('[data-chact=attach]')
    chooser.value.set_files(WEB/'assets/px/ref-gpt.png')
    page.wait_for_selector('#wsDraft img')
    send()
    assert page.evaluate("calls[0].messages.at(-1).content.filter(c=>c.type==='image_url').length===2")
    assert page.evaluate("!JSON.stringify(Chat._internal.sessions()).includes('data:image/')")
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
        window.phases=[];Native.phoneTaskVisible=()=>false;
        Native.phoneTaskProgress=(step,phase)=>phases.push([step,phase]);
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
    page.wait_for_selector('.pa-cf')
    assert '通知已关闭' in page.inner_text('.wk-task')
    assert page.evaluate('phases.some(p=>p[0]===1 && p[1]===3)')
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
    page.click('[data-launch=pack]')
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
            const result=input.action==='save'?{saved:true}:input.model==='magi-2'?{id:'job1'}:{name:'a.png'};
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
    assert not page.locator('[data-chpv="deepseek-v4.1-flash"]').count()
    assert not page.locator('#chEffort').is_visible()
    page.click('[data-chpv="deepseek-v4.1-flash-1214"]')
    assert page.evaluate('Chat.features().tools && Chat.features().vision')
    assert page.locator('#chEffort').is_visible()
    page.click('[data-studio=pick]')
    assert 'HappyWan' not in page.inner_text('.ch-sub') and '1080p · 5 秒' in page.inner_text('.ch-sub')
    assert not page.locator('[data-studio^=time-],[data-studio=happywan]').count()
    page.click('[data-studio="ratio-16:9"]')
    page.click('[data-studio="seedream-5.5"]')
    assert not page.locator('#chEffort').is_visible()
    page.fill('.ch-input textarea','山林和云')
    page.click('.ch-action')
    page.wait_for_selector('.ld-art img',state='attached')
    assert page.evaluate("art.length===1 && art[0].model==='seedream-5.5' && art[0].ratio==='16:9'")
    page.click('[data-studio=magi-2]')
    page.fill('.ch-input textarea','云朵缓慢移动')
    page.click('.ch-action')
    page.wait_for_function("document.querySelector('.ch-body').innerText.includes('视频生成中')")
    assert page.evaluate("art.length===2 && art[1].model==='magi-2'")
    page.reload(wait_until='networkidle')
    page.click('[data-tab=chat]')
    page.wait_for_function("art.length===1 && art[0].id==='job1' && !art[0].prompt")
    assert page.evaluate('''() => {
        const old={msgs:[{studio:{model:'happywan',name:'old.mp4',duration:10,ratio:'16:9'}},
            {studio:{model:'happywan',id:'retired-job',ratio:'16:9'}}]};
        const count=art.length;
        Trial.resume(old,()=>{});
        Trial.action('poll-1',old,()=>{},()=>{});
        const holder=document.createElement('div');
        holder.innerHTML=old.msgs.map(Trial.render).join('');
        if(art.length!==count || !holder.querySelector('video') || !holder.querySelector('[data-studio=save-0]') ||
            holder.querySelector('[data-studio=poll-1]') || holder.innerText.includes('HappyWan'))return false;
        Trial.action('save-0',old,()=>{},()=>{});
        return art.at(-1).action==='save' && art.at(-1).name==='old.mp4';
    }''')
    assert not errors,errors
    page.close()
    print('trial locked models, image and Magi-2 resume OK')


def check_creation(browser):
    """Exercise the real composer with a controllable offline native bridge."""
    page=browser.new_page(viewport={'width':320,'height':690},is_mobile=True,has_touch=True)
    page.set_default_timeout(6000)
    page.set_default_navigation_timeout(30000)
    errors=[]
    page.on('pageerror',lambda exc:errors.append(str(exc)))
    page.route('**/*',local_only)
    page.add_init_script(SHIM+"""
        Native.trialBuild=()=>true;
        window.jobs=[];
        Native.studio=(id,data)=>jobs.push({id,payload:JSON.parse(data)});
    """)
    page.goto('https://app.test/web/index.html',wait_until='networkidle')
    page.click('[data-tab=chat]')
    def start(model,prompt):
        page.click('[data-studio="'+model+'"]')
        page.fill('.ch-input textarea',prompt)
        page.click('.ch-action')
    def reply(idx,data):
        page.evaluate('([i,r])=>__studioDone(jobs[i].id,r)',[idx,data])
    start('magi-2','云海')
    assert '正在提交视频' in page.inner_text('.gen-film')
    assert page.locator('.gen-film [role=progressbar]').get_attribute('aria-valuenow') is None
    page.evaluate('window.original=document.querySelector(".gen-film")')
    reply(0,dict(id="v1",state="queued"))
    assert '视频排队中' in page.inner_text('.gen-film')
    assert page.evaluate('original.isConnected')
    page.wait_for_function("original.querySelector('time').textContent!=='00:00'")
    page.click('.gen-film button')
    assert page.is_visible('.gen-film.gen-mini') and not page.is_visible('.gen-film .gen-plane')
    start('nano-banana-3','晨光')
    assert page.is_visible('.gen-film.gen-mini') and page.is_visible('.gen-paint')
    reply(1,dict(id="p2",state="running",percent=38))
    assert '38%' in page.inner_text('.gen-paint') and '%' not in page.inner_text('.gen-film')
    page.click('.gen-film button')
    page.emulate_media(reduced_motion='reduce')
    assert page.evaluate("""() => [...document.querySelectorAll('.ld-gen,.ld-gen *')].every(
        el=>getComputedStyle(el).animationName==='none')""")
    assert page.evaluate("Array.from(document.querySelectorAll('.ld-gen')).every(n=>n.scrollWidth<=n.clientWidth)")
    page.reload(wait_until='networkidle')
    page.click('[data-tab=chat]')
    page.wait_for_function('jobs.length===2')
    assert page.evaluate("jobs.every(t=>t.payload.id&&!t.payload.prompt)")
    assert '38%' in page.inner_text('.gen-paint')
    page.evaluate("window.original=document.querySelector('.gen-film');__studioTransfer(jobs[0].id,-1)")
    assert '正在下载视频' in page.inner_text('.gen-film')
    page.evaluate("__studioTransfer(jobs[0].id,64)")
    assert page.evaluate("original.isConnected && original.querySelector('.gen-meter').getAttribute('aria-valuenow')==='64'")
    reply(0,dict(error='下载超时'))
    assert page.is_visible('[data-studio^=poll-]') and page.locator('.ld-gen').count()==1
    page.click('[data-studio^=poll-]')
    assert page.evaluate("jobs.length===3 && jobs[2].payload.id==='v1' && !jobs[2].payload.prompt")
    page.evaluate("__studioTransfer(jobs[0].id,91)")
    assert '91%' not in page.inner_text('.gen-film')
    reply(2,dict(name='movie.mp4',bytes=10000))
    page.wait_for_selector('.ld-player video',state='attached')
    reply(1,dict(error='任务已过期',terminal=True))
    assert not page.locator('.ld-gen,[data-studio^=poll-]').count()
    assert '任务已过期' in page.inner_text('.gen-error')
    assert not errors,errors
    page.close()
    print('Creation cards, multi-task progress, collapse, recovery, retry and reduced motion OK')


def check_effort(browser):
    page=browser.new_page(viewport={'width':320,'height':640},is_mobile=True,has_touch=True,reduced_motion='reduce')
    page.set_default_timeout(5000)
    page.set_default_navigation_timeout(30000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(e.stack or str(e)))
    page.route('**/*',local_only)
    page.add_init_script(SHIM+"""
        Native.trialBuild=()=>true;
        if(!localStorage.getItem("chat.json"))Native.writeFile("chat.json",JSON.stringify({
            cfg:{model:"deepseek-v4.1-flash"},
            sessions:[{id:"previous",title:"旧记录",msgs:[{role:"assistant",content:"保留消息",model:"旧模型"}]}]
        }));
    """)
    def enter():
        page.goto('https://app.test/web/index.html',wait_until='networkidle')
        page.click('[data-tab=chat]')
        page.evaluate("""() => {
            window.sent=[];
            Core.net=async(url,o)=>{
                if(!o || !o.body || !o.body.messages)return {status:0,error:'offline'};
                sent.push(o.body);
                return {status:200,body:JSON.stringify({choices:[{message:{content:'完成'}}]})};
            }
        }""")
    def pick(model):
        page.click('.ch-ttl')
        page.click('[data-chpv="'+model+'"]')
    def dial(step):
        box=page.locator('#chEffort input').bounding_box()
        n=int(page.get_attribute('#chEffort input','max'))
        page.touchscreen.tap(box['x']+10+step*(box['width']-20)/n,box['y']+20)
    enter()
    assert page.evaluate("""() => {
        let old=JSON.parse(Native.readFile("chat.json"));
        return Chat.state().model==='deepseek-v4.1-flash-1214' && Chat.features().vision && Chat.features().tools &&
            old.cfg.model===Chat.state().model && old.cfg.rememberedModels.join()==='minimax-m4,deepseek-v4.1-flash-1214' &&
            old.sessions[0].msgs[0].model==='旧模型' && old.sessions[0].msgs[0].content==='保留消息';
    }""")
    assert '深入' in page.inner_text('#chEffort')
    for i,level in enumerate(['low','medium','high','max']):
        dial(i)
        assert page.get_attribute('#chEffort','data-level')==level
        page.fill('.ch-input textarea','回复完成')
        page.click('.ch-action')
        page.wait_for_function('!Chat._internal.isBusy() && sent.length>'+str(i))
        assert page.evaluate("sent.at(-1).reasoning_effort") == level
        assert page.evaluate("sent.at(-1).model==='deepseek-v4.1-flash-1214' && sent.at(-1).tools.length>0")
    assert page.evaluate("""getComputedStyle(document.querySelector('.ef-star')).animationName==='none' &&
        getComputedStyle(document.querySelector('.ef-fill'),'::after').animationName==='none'""")
    pick('glm-5.4')
    assert page.get_attribute('#chEffort input','max')=='2'
    dial(0)
    page.evaluate("Chat.complete({user:'测试'})")
    assert page.evaluate("sent.at(-1).reasoning_effort==='low'")
    pick('deepseek-v4.1-flash-eco')
    assert page.get_attribute('#chEffort','data-level')=='high'
    pick('minimax-m4')
    assert not page.locator('#chEffort').is_visible()
    page.evaluate("Chat.complete({user:'测试'})")
    assert page.evaluate("!('reasoning_effort' in sent.at(-1))")
    pick('deepseek-v4.1-flash-1214')
    page.click('[data-studio=magi-2]')
    assert not page.locator('#chEffort').is_visible()
    page.click('[data-studio=chat]')
    enter()
    assert page.get_attribute('#chEffort','data-level')=='max'
    page.locator('#chEffort input').press('ArrowLeft')
    assert page.get_attribute('#chEffort','data-level')=='high'
    assert page.evaluate("""() => {
        let url='https://api.deepseek.com', cfg={}, m='deepseek-flash';
        const e=WorkEffort.create(cfg,()=>url,id=>id,()=>{});
        const r=document.createElement('div');
        e.mount(r); cfg.model=m; e.sync(true,false);
        if(r.hidden || r.querySelector('input').max!=='2')return false;
        const a={model:m};e.apply(a);
        url='https://other.test/v1';
        const b={model:m};e.apply(b);
        return a.reasoning_effort==='high' && !('reasoning_effort' in b);
    }""")
    assert not errors,errors
    page.close()
    print('Flash 1214 migration, reasoning requests, touch, keyboard, persistence, reduced motion OK')


def check_starter(browser):
    page=browser.new_page(viewport={'width':320,'height':640},is_mobile=True,has_touch=True,reduced_motion='reduce')
    page.set_default_timeout(6000)
    page.route('**/*',local_only)
    page.add_init_script(SHIM+"Native.guideAvailable=()=>true;")
    page.goto('https://app.test/web/index.html',wait_until='networkidle')
    assert not page.is_visible('#accessGuide')
    page.evaluate("window.posts=[];Core.net=async (url,options)=>{if(options?.method==='POST')posts.push(url);return {status:500}};true")
    page.click('[data-start=try]')
    page.wait_for_selector('#wsEditor')
    assert page.evaluate('__onBack()')
    page.click('[data-ws-hide=home]')
    assert not page.is_visible('.ws-example')
    page.click('.ch-menu')
    page.click('.wk-drawer [data-chact=help]')
    page.click('.ws-example .ws-try')
    page.fill('#wsEditor textarea','带水，收快递，带水')
    page.click('[data-ws=run]')
    assert page.locator('.ws-result label').count()==2
    page.locator('.ws-result input').first.check()
    assert page.evaluate('!posts.length && !Chat._internal.usageStats(0).total')
    page.reload(wait_until='networkidle')
    assert not page.is_visible('.ws-welcome')
    page.click('#tabs [data-tab=chat]')
    assert page.locator('.ws-result input').first.is_checked()
    assert page.is_visible('.ws-next [data-chact=settings]')
    page.close()
    print('Optional first launch, offline example, persistence, skip and reopen OK')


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
    page.evaluate("() => { window.film=document.querySelector('.wide video'); film.pause(); }")
    for _ in range(2):
        page.click('.wide .ld-expand')
        page.wait_for_selector('dialog.wide.is-full')
        assert page.evaluate("film.isConnected && film === document.querySelector('.is-full video') && !film.controls")
        page.set_viewport_size({'width':767,'height':360})
        assert page.locator('.is-full').bounding_box()['width']==767
        assert page.evaluate("window.__onBack()")
        page.set_viewport_size({'width':360,'height':767})
        assert page.evaluate("film.controls && film.paused && film.isConnected")
    page.evaluate("film.play()")
    page.wait_for_selector('.wide[data-state=idle] .ld-play')
    page.click('.portrait .ld-expand')
    page.wait_for_selector('.portrait.is-full[data-state=error]')
    page.click('.ld-leave')
    page.click('.portrait .ld-play')
    page.wait_for_selector('.portrait[data-state=error] .ld-play')
    assert page.locator('.portrait .ld-play').is_enabled()
    page.click('.portrait .ld-play')
    page.wait_for_selector('.portrait[data-state=error]')
    page.evaluate('''() => {
        const img = new Image();
        img.dataset.mediaImage = '';
        img.width=100; img.src=document.querySelector('.wide .ld-cover').src;
        document.body.prepend(img);
    }''')
    page.click('[data-media-image]')
    page.dblclick('.ld-canvas',delay=45)
    assert page.inner_text('.ld-fit')=='240%'
    page.click('.ld-fit')
    page.evaluate('''() => {
        let el=document.querySelector('.ld-canvas');
        el.setPointerCapture=()=>{};
        const touch=(name,id,x)=>el.dispatchEvent(new PointerEvent(name,{pointerId:id,clientX:x,clientY:375}));
        touch("pointerdown",1,150);touch("pointerdown",2,210);touch("pointermove",1,60);
        touch("pointermove",2,300);touch("pointerup",1,60);touch("pointerup",2,300);
    }''')
    assert page.inner_text('.ld-fit')=='400%'
    before=page.locator('.ld-canvas img').bounding_box()['x']
    page.mouse.move(150,380);page.mouse.down();page.mouse.move(215,380);page.mouse.up()
    assert page.locator('.ld-canvas img').bounding_box()['x']>before+40
    page.keyboard.press('Escape')
    page.wait_for_selector('.ld-photo',state='detached')
    # The bubble must recover as well as the full image after a transient 404.
    from base64 import b64decode
    png=b64decode(page.evaluate("document.querySelector('.wide .ld-cover').src.split(',')[1]"))
    restored=[]
    def transient(route):
        route.fulfill(status=200 if restored else 404,content_type='image/png',
                      headers={'Cache-Control':'no-store'},body=png if restored else b'')
    page.route('**/retry-photo.png',transient)
    page.evaluate("()=>{const im=document.querySelector('[data-media-image]');im.alt='作品';im.src='retry-photo.png'}")
    page.wait_for_selector('img.ld-broken')
    page.click('img.ld-broken')
    page.wait_for_selector('.ld-reload:enabled')
    restored.append(True)
    page.click('.ld-reload')
    page.wait_for_selector('.ld-photo.ld-loaded')
    assert page.evaluate("window.__onBack()")
    page.wait_for_function("()=>{const i=document.querySelector('[data-media-image]');return i.naturalWidth>0 && !i.classList.contains('ld-broken') && i.alt==='作品'}")
    page.evaluate("()=>{document.querySelector('.wide video').play=()=>new Promise(()=>{})}")
    page.click('.wide .ld-play')
    page.wait_for_selector('.wide[data-state=loading]')
    page.click('.wide .ld-play')
    page.wait_for_selector('.wide[data-state=idle]')
    page.click('.wide .ld-play')
    page.evaluate("Object.defineProperty(document,'hidden',{value:true});document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_selector('.wide[data-state=idle]')
    assert not errors,errors
    page.close()
    print('offline video poster, playback, full screen, replay, failed load OK')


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
            window.finishCreation=()=>__studioDone(id,{name:t.model==='magi-2'?'clip.mp4':'img.png'});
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
            {content:'',reasoning_content:'mock-tool-context',tool_calls:[{id:'c1',type:'function',function:spec}]};
            return {status:200,body:JSON.stringify({choices:[{message:msg}]})};
        };
    }""")
    assert page.evaluate("""Trial.campaign(Date.UTC(2026,11,11,15,59)).includes('未开始')
        && Trial.campaign(Date.UTC(2026,11,11,16)).includes('活动中')
        && Trial.campaign(Date.UTC(2026,11,17,15,59)).includes('活动中')
        && Trial.campaign(Date.UTC(2026,11,17,16)).includes('已结束')""")
    assert not page.evaluate("Trial.mediaProposal('generate_video',{model:'happywan',prompt:'x'})")
    assert not page.evaluate("Trial.mediaProposal('generate_image',{model:'magi-2',prompt:'x'})")
    assert page.evaluate('''() => {
        const tools=Trial.mediaTools(),video=tools.find(t=>t.function.name==='generate_video').function.parameters.properties;
        return !JSON.stringify(tools).toLowerCase().includes('happywan') && video.model.enum.join()==='magi-2' &&
            video.duration.enum.join()==='5' && Trial.mediaProposal('generate_video',{prompt:'x'}).media.model==='magi-2';
    }''')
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
    assert '正在提交图片' in page.inner_text('.gen-paint')
    page.evaluate("finishCreation()")
    page.wait_for_selector('.ld-art img',state='attached')
    assert page.evaluate("art.length===1 && art[0].ratio==='9:16' && art[0].model==='seedream-5.5'")
    ask('generate_video',{'prompt':'白云移动'})
    assert '正在提交视频' in page.inner_text('.gen-film')
    page.evaluate("finishCreation()")
    page.wait_for_selector('.ld-art video',state='attached')
    page.evaluate("""() => {
        window.playingElement=document.querySelector('.ld-player video');
        playingElement.parentNode.dataset.state='playing';
    }""")
    assert page.evaluate("""art.length===2 && art[1].duration===5 && art[1].model==='magi-2'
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
    page.click('.ch-ttl')
    page.click('[data-chpv="deepseek-v4.1-flash-1214"]')
    page.locator('#chEffort input').press('End')
    ask('plugin_run',{'key':'demo','text':'测试'})
    assert page.evaluate("ops.at(-1).data.rev==='1' && sent.at(-1).messages.at(-1).content.includes('返回的文本')")
    assert page.evaluate('''sent.slice(-2).every(r=>r.reasoning_effort==='max' && r.model==='deepseek-v4.1-flash-1214')
        && sent.at(-1).messages.some(m=>m.tool_calls && m.reasoning_content==='mock-tool-context')
        && !Native.readFile('chat.json').includes('mock-tool-context')''')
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
            if(a==='status'||a==='connect')online=true;
            if(a==='disconnect')online=false;
            let phases={inspect:'server',cancel:'idle',resolve:'offer',claim:'code',status:'connected',disconnect:'disconnected',connect:'connected'};
            let v={phase:phases[a],server:'https://remote.invalid',name:'Test PC',
                platform:'Desktop',fingerprint:'FAKE'.repeat(16),saved:online||a==='disconnect'};
            if(a==='claim'){v.code='123456';v.expires=Date.now()+30000}
            setTimeout(()=>__workResult(id,{value:v}),10);
        };
    """)
    page.goto('https://app.test/web/index.html', wait_until='networkidle')
    assert not page.locator('#accessGuide').count()
    page.click('[data-start=permissions]')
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
    page.click('[data-remote=scan]')
    page.wait_for_function("document.querySelector('.pc-error')?.textContent.includes('未开启相机')")
    assert page.locator('#pcTicket').count()==1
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
    page.click('[data-remote=disconnect]')
    page.wait_for_selector('[data-remote=connect]')
    assert not page.evaluate('online')
    page.click('[data-remote=connect]')
    page.wait_for_selector('[data-remote=chat]')
    assert page.evaluate('online')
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


def check_update_channels(browser):
    for trial in (False, True):
        pg = new_scene(browser, trial)
        pg.evaluate("""() => {
          Object.assign(Core.info, {version:'1.1.7',versionCode:10110});
          window.checked = 0;
          window.downloads = [];
          window.fixture = {version:'1.1.7',versionCode:10110,apkName:'modelhub.apk',
            publishedAt:'2099-01-01T00:00:00Z',sha256:'a'.repeat(64)};
          Core.net = async () => { checked++; return {status:200, body:JSON.stringify(fixture)}; };
          Native.downloadApk = (id,url,sha) => {
            downloads.push(url); __apkProgress(id,4,5);
            __apkDone(id, JSON.stringify({ok:true,sha256:sha}));
          };
          Native.installApk = sha => JSON.stringify({ok:true});
        }""")
        pg.click('[data-tab=mine]')
        pg.click('#miscOpen')
        pg.click('#mUp')
        if trial:
            assert '请联系开发者获取内测更新包' in pg.locator('.sp-page').inner_text()
            assert not pg.locator('#dl,#ck,#mir,#cpUrl,#udGo').count()
            assert pg.evaluate("""async () => {
              const old=checked;
              await Update.autoCheck(true); await Update.check();
              const r=await Update.download({name:'modelhub.apk'});
              return Update.privateOnly && checked===old && !r.ok && !downloads.length &&
                !Update.copyUrl({}) && !Update.latest;
            }""")
        else:
            pg.click('#ck')
            pg.wait_for_function('Update.latest && !Update.checking')
            assert pg.evaluate('!Update.latest.newer && !Update.privateOnly')
            pg.evaluate('fixture.versionCode++')
            pg.click('#ck')
            pg.wait_for_selector('#udGo')
            assert pg.evaluate('Update.latest.isPatch')
            pg.click('#udGo')
            pg.wait_for_function('downloads.length === 1 && !Update.dl')
            assert pg.evaluate('downloads[0].endsWith("/v1.1.7/modelhub.apk")')
            assert pg.evaluate("""async () => {
              Core.settings.updateMirror='direct';
              fixture={tag_name:'v1.1.7',body:'versionCode 10110',published_at:'2099-01-01T00:00:00Z',
                assets:[{name:'different.apk'},{name:'modelhub.apk',digest:'sha256:'+'a'.repeat(64)}]};
              const api=await Update.check();
              return !api.newer && api.apk.name==='modelhub.apk';
            }""")
        pg.close()
    print('Private contact-only updates, public version codes, release selection and download OK')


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
        pg.click('.wk-handset [data-chact=phone]')
        pg.click('[data-pa="tab:policy"]')
        assert pg.is_visible('.pa-body [data-phone-approval]')
        pg.click('[data-pa="tab:run"]')
        assert pg.is_visible('#paGoal')
        pg.evaluate('PhoneAgent.close()')
        pg.wait_for_selector('.pa',state='hidden')
    assert not errors,errors
    pg.close()
    print('Mobile UI, navigation, wallpaper and approval entries OK')


def check_work_transitions(browser):
    pg = new_scene(browser, True)
    errors = []
    pg.on('pageerror', lambda exc: errors.append(str(exc)))
    pg.emulate_media(reduced_motion='no-preference')
    pg.click('#tabs [data-tab=chat]')
    pg.wait_for_function("!PageMotion.running(document.querySelector('.ch'))")
    for width, height in [(320,640),(360,741),(360,767),(360,804),(390,820),(412,915)]:
        pg.set_viewport_size({'width':width,'height':height})
        pg.wait_for_function("""() => {
            const box = document.querySelector('.ch-body');
            return box.scrollHeight <= box.clientHeight + 1 && box.scrollWidth <= box.clientWidth &&
              document.querySelectorAll('.ch-qs .ch-q').length === 6 &&
              box.getBoundingClientRect().bottom - document.querySelector('.ch-qs').getBoundingClientRect().bottom >= 16 &&
              document.querySelector('.ch-foot').scrollWidth <= innerWidth;
        }""")
    # Returning to the selected row should dismiss the drawer, keeping the composer intact.
    pg.fill('.ch-input textarea', '保留这条未发送的草稿')
    pg.click('.ch-menu')
    pg.click('.ch-side [aria-current=true]')
    pg.wait_for_selector('.ch-side',state='hidden')
    assert pg.input_value('.ch-input textarea') == '保留这条未发送的草稿'
    pg.click('.ch-menu')
    pg.click('[data-chside=search]')
    pg.fill('#chSideQ','新')
    assert pg.evaluate("""()=>{let q=document.activeElement;Chat.render();
        return q.id==='chSideQ' && q===document.activeElement && q.value==='新'}""")
    pg.click('[data-chside=search]')
    # There is only one transition while moving from drawer to workspace.
    assert pg.evaluate("""()=>{const $=s=>document.querySelector(s);
        $('.wk-drawer [data-chact=workspace]').click();
        return PageMotion.running($('.ch-side')) && !PageMotion.running($('.ch-page')) &&
          $('.ch-page').classList.contains('show') && $('.ch-menu').getAttribute('aria-expanded')==='false'}""")
    pg.wait_for_selector('.ch-side',state='hidden')
    pg.evaluate('window.__onBack()')
    pg.wait_for_selector('.ch-page',state='hidden')
    pg.click('.ch-menu')
    pg.click('.wk-drawer [data-chact=model]')
    assert pg.evaluate("document.querySelector('.ch-shade').hidden && !document.querySelector('.ch-mask').hidden")
    pg.wait_for_function("!PageMotion.running(document.querySelector('.ch-sub'))")
    # Reopening during dismissal can't leave a stale callback to unmount the sheet.
    assert pg.evaluate("""()=>{const $=s=>document.querySelector(s);
        for(let i=0;i<4;i++){Chat.handleBack();$('.ch-ttl').click()}
        return $('.ch-sub').getAnimations().length===1 && $('.ch-mask').getAnimations().length===1}""")
    pg.wait_for_function("!PageMotion.running(document.querySelector('.ch-sub'))")
    assert pg.is_visible('.ch-sub .wk-option')
    pg.evaluate('Chat.handleBack()')
    pg.emulate_media(reduced_motion='reduce')
    pg.wait_for_selector('.ch-sub',state='hidden')
    assert pg.evaluate("""()=>{const $=s=>document.querySelector(s);
        $('.ch-ttl').click();Chat.handleBack();
        $('.ch-menu').click();Chat.handleBack();
        return ['.ch-sub','.ch-mask','.ch-shade','.ch-side'].every(s=>$(s).hidden && !$(s).getAnimations().length)}""")
    assert not errors,errors
    pg.close()
    print('AI work entry, compact layouts, drawer continuity, sheet reversal and reduced motion OK')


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
    pg=new_scene(browser,trial=True)
    pg.evaluate("""()=>{
     window.entries=[];window.ops=[];window.live=false
     Native.workState=()=>JSON.stringify({ready:true,bundled:true,remote:'test pc',pairing:'test',plugins:live,voice:true})
     Native.workOp=(id,name,raw)=>{
       const a=JSON.parse(raw);ops.push([name,a]);
       if(name==='pluginsStart'||name==='textPlugin')live=true
       if(name==='pluginsStop')live=false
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
    pg.evaluate("Workshop.cached=()=>[{id:'unknown',category:'custom',name:'test',version:'1.0.0'}]")
    pg.fill('#appQuery','empty-filter-42')
    pg.click('[data-cat=other]')
    assert '没有匹配' in pg.inner_text('#appResults')
    pg.fill('#appQuery','')
    assert pg.locator('[data-detail=unknown]').count()==1
    pg.click('[data-seg=installed]')
    pg.click('[data-scope=work]')
    pg.click('[data-plugin-op=local]')
    pg.wait_for_selector('[data-use]')
    pg.click('[data-scope=work]')
    pg.click('[data-wfilter=all]')
    pg.click('[data-wcat=creative]')
    pg.fill('.ws-query','AnySearch')
    assert pg.locator('.ws-blank').count()==1
    pg.click('[data-wcat=search]')
    assert pg.locator('.ws-package').count()==1
    pg.locator('[data-plugin-op=install]').first.click()
    pg.wait_for_selector('[data-plugin-op=enable]')
    pg.click('[data-plugin-op=enable]')
    pg.wait_for_selector('[data-plugin-op=disable]')
    pg.click('[data-plugin-op=disable]')
    pg.wait_for_selector('[data-plugin-op=enable]')
    pg.click('[data-plugin-op=remove]')
    pg.wait_for_function('entries.length===1')
    pg.click('[data-clearfilters]')
    pg.evaluate("entries.push({name:'unclassified',enabled:false,removable:true})")
    pg.click('[data-plugin-op=refresh]')
    pg.click('[data-wfilter=installed]')
    pg.click('[data-wcat=other]')
    pg.wait_for_selector('.ws-package:has-text("unclassified")')
    pg.click('[data-plugin-op=stop]')
    pg.wait_for_selector('[data-wfilter=all][aria-pressed=true]')
    pg.click('[data-plugin-op=start]')
    pg.wait_for_selector('[data-plugin-op=stop]')
    pg.click('[data-tab=chat]')
    pg.click('[data-worktab=plugins]')
    pg.wait_for_selector('.wk-shop .ws-query')
    assert not pg.input_value('.ch-input textarea')
    pg.evaluate('window.__onBack()')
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


def check_preferences(browser):
    for trial in (False,True):
        pg=new_scene(browser,trial)
        errors=[]
        pg.on('pageerror',lambda e:errors.append(str(e)))
        def prefs():
            pg.click('[data-tab=mine]')
            pg.click('#miscOpen')
            pg.click('#mSt')
            pg.wait_for_selector('#pf_cur')
        def choose(key,value):
            pg.click('#pf_'+key)
            pg.click('#dlg [data-pv="'+value+'"]')
            pg.wait_for_selector('#dlg',state='hidden')
        def check_state(cur,theme,night=False):
            assert pg.inner_text('#pf_cur')==('美元 $' if cur=='USD' else '人民币 ¥')
            assert pg.inner_text('#pf_th')=={'auto':'跟随系统','dark':'深色','light':'浅色'}[theme]
            expected=('dark' if night else 'light') if theme=='auto' else theme
            assert pg.evaluate("""()=>{const s=JSON.parse(Native.readFile('settings.json'));
                return [Core.settings.currency,s.currency,Core.settings.theme,s.theme,document.documentElement.dataset.theme]}""")==[cur,cur,theme,theme,expected]
        def prices(cur):
            pg.click('[data-tab=rank]')
            pg.click('[data-rm=price]')
            row=pg.locator('#page [data-i]').first
            assert 'GPT-5 Nano' in row.inner_text()
            expected=['$0.05','$0.4','$0.138'] if cur=='USD' else ['¥0.35','¥2.8','¥0.963']
            assert all(x in row.inner_text() for x in expected),row.inner_text()
            row.click()
            assert all(x in pg.inner_text('#sheet') for x in expected)
            pg.evaluate('window.__onBack()')
        # Simulate a known, cached exchange rate without relying on the live feed.
        pg.evaluate("Native.writeFile('fx.json',JSON.stringify({fetchedAt:Date.now(),data:{CNY:7}}))")
        pg.reload(wait_until='networkidle')
        for cur,theme in [('CNY','dark'),('USD','light'),('CNY','auto'),('USD','auto')]:
            prefs()
            choose('cur',cur)
            choose('th',theme)
            check_state(cur,theme)
            pg.evaluate('window.__onSystemTheme(true)')
            check_state(cur,theme,True)
            pg.evaluate('window.__onSystemTheme(false)')
            pg.evaluate('window.__onBack()')
            pg.click('#mSt')
            check_state(cur,theme)
            pg.reload(wait_until='networkidle')
            prefs()
            check_state(cur,theme)
            prices(cur)
        prefs()
        choose('bl','5')
        choose('dd','0')
        choose('dr','mirror')
        assert pg.evaluate("Core.settings.blend===5 && !Core.settings.aaDedupe && Core.settings.dataRoute==='mirror'")
        pg.evaluate("()=>{Native.writeFile=()=>false}")
        choose('cur','CNY')
        choose('th','dark')
        check_state('USD','auto')
        assert not errors,errors
        pg.close()
    print('Preferences, persistence, system theme, write failure and USD/CNY list/detail prices OK')


def check_tool_states(browser):
    pg=new_scene(browser,trial=True)
    pg.evaluate("""() => {
       Native.workState=()=>JSON.stringify({ready:false,bundled:false,voice:false,remote:''})
    }""")
    pg.click('[data-tab=chat]')
    pg.click('.ch-qs [data-chact=phone]')
    pg.wait_for_selector('#paGoal')
    pg.evaluate('window.__onBack()')
    pg.wait_for_selector('.pa',state='hidden')
    pg.click('[data-worktab=voice]')
    pg.wait_for_selector('.wk-group button:disabled')
    assert '不支持语音输入' in pg.inner_text('.wk-group')
    assert not pg.evaluate("Workbench.tools().some(t=>t.function.name==='voice_mode'&&t.function.parameters.properties.mode.enum.includes('start'))")
    pg.click('[data-work=tab-linux]')
    pg.wait_for_selector('.wk-group button:disabled')
    assert '缺少 Linux' in pg.inner_text('.wk-group')
    pg.click('[data-work=workshop]')
    assert not pg.locator('[data-plugin-op=install]').count()
    assert '仅可浏览' in pg.inner_text('.ws-service')
    pg.evaluate('window.__onBack()')
    pg.click('[data-worktab=pc]')
    assert '无法使用 Remote 扫码' in pg.inner_text('.wk-group')
    pg.evaluate('window.__onBack()')
    pg.close()
    print('Unavailable Linux, voice, plugins, Remote and back OK')


def check_pack_touch(browser):
    for reduced in (False, True):
        pg=new_scene(browser)
        errors=[]
        pg.on('pageerror', lambda exc: errors.append(str(exc)))
        pg.emulate_media(reduced_motion='reduce' if reduced else 'no-preference')
        pg.set_viewport_size({'width':320 if reduced else 405,'height':640 if reduced else 840})
        pg.tap('#tabs [data-tab=game]')
        pg.tap('[data-launch=pack]')
        pg.wait_for_selector('#gpPack .foil-print')
        pg.wait_for_timeout(700)
        pack=pg.locator('#gpPack')
        assert pg.evaluate("getComputedStyle(document.querySelector('.foil-hull')).animationName==='none'")==reduced
        before=int(pack.get_attribute('data-count'))
        client=pg.context.new_cdp_session(pg)
        def touch(kind,x=None,y=None):
            points=[] if x is None else [{'x':x,'y':y}]
            client.send('Input.dispatchTouchEvent',{'type':'touch'+kind,'touchPoints':points})
        def drag(distance,reverse=False,retrace=False,vertical=False):
            pack.wait_for(state='visible')
            box=pack.bounding_box()
            w=box['width']
            x=box['x']+w*(.86 if reverse else .14)
            y=box['y']+(.45*box['height'] if vertical else 20)
            touch('Start',x,y)
            for i in range(1,17):
                touch('Move',x+i/16*w*distance*(-1 if reverse else 1),y+(i*7 if vertical else 0))
            if retrace:
                touch('Move',x+12,y)
                touch('Move',x+distance*w,y)
            touch('End')
        drag(.08,vertical=True)
        pg.wait_for_timeout(1200)
        drag(.18)
        pg.wait_for_timeout(280)
        drag(.59,retrace=True)
        pg.wait_for_timeout(290)
        assert not pg.locator('#gpOv').count() and not pack.get_attribute('data-done')
        assert pg.evaluate("document.querySelector('#gpPack').style.getPropertyValue('--pull')==='0.000'")
        assert int(pack.get_attribute('data-count'))==before
        for reverse in (False, True):
            drag(.625,reverse)
            pg.wait_for_selector('#gpOv.landed')
            assert not pg.locator('#gpStrip').is_visible()
            if not pg.locator('#gpOv .gp-card.settled').count():
                pg.tap('#gpTip')
                pg.wait_for_selector('#gpOv .gp-card.settled')
            pg.tap('#gpTip')
            pg.wait_for_selector('#gpOv',state='detached')
            pg.wait_for_timeout(850 if not reduced else 250)
            before-=1
            assert int(pack.get_attribute('data-count'))==before
            assert pg.locator('#gpStrip').is_visible()
        assert not errors,errors
        pg.close()
    print('Pouch vertical, short, reversing, continuous L/R tears, collect and return, reduced motion OK')


def check_library(browser):
    pg=new_scene(browser)
    pg.set_viewport_size({'width':320,'height':650})
    pg.click('[data-tab=game]')
    assert pg.inner_text('[data-tab=game]')=='游戏'
    pg.wait_for_function("Array.from(document.querySelectorAll('.lib-cover img')).every(img=>img.naturalWidth)")
    assert pg.locator('.lib-cover').count()==4
    assert pg.evaluate("document.documentElement.scrollWidth<=innerWidth && getComputedStyle(document.querySelector('.lib-cover')).animationName==='none'")
    for name in ['商业街','电子斗蛐蛐','对决','抽卡']:
        pg.click('[data-move="1"]')
        pg.wait_for_timeout(100)
        assert pg.inner_text('[data-start]')=='进入'+name
    for k in ['pack','book','ach','reward']:
        pg.click('[data-launch='+k+']')
        pg.wait_for_selector('[data-seg='+k+'].on')
        if k=='pack': pg.click('[data-hall]')
        else: pg.evaluate('window.__onBack()')
        pg.wait_for_selector('.lib-hall')
    for k in ['tycoon','duel']:
        pg.click('[data-launch='+k+']')
        pg.wait_for_timeout(180)
        assert pg.evaluate('window.__onBack()')
        pg.wait_for_selector('[data-launch='+k+'][aria-current=true]')
    pg.evaluate("""()=>{
        Game.grantPacks({basic:1})
        const old=JSON.parse(Native.readFile('game.json'))
        old.collected={'unsynced-test-card':'Example', [Game.catalog().list[0].key]:'Example'}
        localStorage.setItem('library-fixture',JSON.stringify(old))
    }""")
    # The document being closed flushes its own state. Load the fixture after that flush.
    pg.add_init_script("localStorage.setItem('game.json',localStorage.getItem('library-fixture'))")
    pg.reload(wait_until='networkidle')
    pg.click('[data-tab=game]')
    pg.click('[data-launch=book]')
    assert pg.inner_text('.gp-book-hd b')=='2' and '另有 1 张' in pg.inner_text('.gp-catalog-note')
    assert pg.evaluate("Game.collectedMap()['unsynced-test-card']==='Example'")
    pg.close()
    print('Game library, covers, legacy inventory, navigation and back OK')


def check_brawl(browser):
    pg=new_scene(browser)
    pg.click('[data-tab=game]')
    pg.click('[data-brawl]')
    pg.wait_for_selector('.bf-draft')
    assert not pg.locator('#bfArena canvas').count()
    assert pg.is_disabled('[data-bf=single]')
    pg.wait_for_function("Array.from(document.querySelectorAll('.bf-pick img')).every(img=>img.naturalWidth>0)")
    for i in range(4):
        pg.click('[data-mode="'+str(i)+'"]')
        assert pg.locator('.bf-slots button').count()==[3,2,4,4][i]
        assert not pg.locator('#bfArena canvas').count()
    pg.click('[data-bf=random]')
    pg.click('[data-bf=single]')
    pg.wait_for_selector('#bfArena canvas')
    assert pg.locator('.bf-roster section').count()==4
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
            check_work_transitions(chromium)
            check_mobile_layout(chromium)
            check_update_channels(chromium)
            check_reader(chromium)
            check_shop(chromium)
            check_preferences(chromium)
            check_tool_states(chromium)
            check_library(chromium)
            check_pack_touch(chromium)
            check_brawl(chromium)
            check_remote(chromium)
            check_work(chromium)
            check_trial(chromium)
            check_effort(chromium)
            check_creation(chromium)
            check_calls(chromium)
            check_starter(chromium)
            check_player(chromium)
            print('offline smoke OK')
        finally:
            chromium.close()
