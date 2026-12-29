"""离线回归。运行 python tools/test-offline.py，需要 Playwright 和 Chromium。"""
import json
from pathlib import Path
from urllib.parse import unquote, urlparse

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parents[1] / 'web'
GAME_FILES = [p.relative_to(WEB/'assets').as_posix() for folder in ('duel','fish/roles','covers','naiwa')
              for p in (WEB/'assets'/folder).glob('*') if p.is_file() and not p.name.endswith('-sheet.jpg')]
HAS_FISH = 'fish/apartment.png' in GAME_FILES and 'fish/roles/deepseek.jpg' in GAME_FILES
SHIM = """
window.requests = [];
window.seedReads = [];
window.Native = new Proxy({
  info: () => '{}',
  gameAssets: () => JSON.stringify("""+json.dumps(GAME_FILES)+"""),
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

    for mode in ('price', 'aa', 't2i', 't2v', 'prov'):
        visit(f'.rk-tabs [data-rm="{mode}"]')
        if mode == 'price':
            for sub in ('cmp', 'plans', 'calc', 'prov'):
                visit(f'[data-pm="{sub}"]')
        if mode in ('price', 'aa', 't2i', 't2v'):
            assert page.locator('#page .row').count() > 0, mode
    assert not page.locator('[data-oth], [data-rm=scen], [data-rm=other], [data-rm=cn]').count()
    assert page.locator('[data-pi]').count() > 0
    # Signal a real browser disconnect as well as blocking external requests.
    page.context.set_offline(True)
    assert not page.evaluate('navigator.onLine')
    for tab in ('news', 'mine', 'game', 'rank'):
        visit(f'#tabs [data-tab="{tab}"]')
    assert page.evaluate("Object.values(Core.sources).every(s => s.origin === 'seed')")
    assert page.evaluate("Core.refreshAll(true).then(r => !r.some(Boolean) && Core.refreshMessage(r).includes('失败'))")
    assert page.evaluate("!Core.sources.cn_bench && !seedReads.concat(requests).some(n=>n.includes('cn_bench'))")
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


def check_public_account(browser, out=None):
    """A normal package has a visible account entry and no account transport."""
    for width, height, theme in [(320, 640, 'dark'), (360, 784, 'light'), (704, 360, 'light')]:
        page = browser.new_page(viewport={'width': width, 'height': height}, is_mobile=True, has_touch=True,
                                reduced_motion='reduce' if width == 320 else 'no-preference', color_scheme=theme)
        page.set_default_timeout(5500)
        page.set_default_navigation_timeout(30000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.route('**/*', local_only)
        page.add_init_script(SHIM + """
            Native.info=()=>JSON.stringify({packageName:'app.modelhub'});
            Native.trialBuild=()=>false;
            // Observe the cold-start plugin index separately from the account screen.
            window.indexReads=[];
            const startupHttp=Native.http;
            Native.http=(id,raw)=>{
                const opt=JSON.parse(raw);
                if (opt.url.includes('/community/index.json')) indexReads.push(opt);
                return startupHttp(id,raw);
            };
            localStorage.setItem('settings.json', JSON.stringify({theme:""" + repr(theme) + """}));
        """)

        def shot(name):
            if out:
                page.wait_for_timeout(250)
                page.screenshot(path=str(out / f'{width}-{theme}-{name}.png'))

        def active(name):
            p = page.locator('main.registration-page')
            assert p.count() == 1 and p.get_attribute('data-route') == name
            assert p.evaluate("""e=>e.parentElement===document.body && e.scrollWidth<=e.clientWidth &&
                Math.abs(e.clientHeight-innerHeight)<=1""")
            assert page.locator('#app[inert][aria-hidden=true]').count() == 1

        try:
            page.goto('https://app.test/web/index.html', wait_until='networkidle')
            page.tap('[data-tab=mine]')
            assert not page.evaluate('!!(window.CardBackup || window.CardSaveNative || window.AccountRoutes)')
            assert page.is_visible('#mineAccount') and page.is_visible('.mine-identity')
            assert page.locator('.mine-head').evaluate("""e=>e.scrollWidth<=e.clientWidth+1 &&
                [...e.querySelectorAll('button')].every(b=>{
                    const r=b.getBoundingClientRect();
                    return r.height>=44 && b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
                })""")
            shot('mine')
            page.tap('#mineUsage')
            page.tap('[data-useg=quota]')
            page.tap('.ld-quota-box [data-add-quota]')
            page.wait_for_selector('#ks:visible')
            page.tap('.sp-sheet #cl')
            page.wait_for_selector('#ks:visible',state='hidden')
            assert page.is_visible('.ld-quota-box') and page.evaluate('window.__onBack()')
            page.wait_for_selector('.ld-usage-wrap',state='hidden')
            # Wait for the actual five-second background refresh and its fallbacks.
            # Keep the zero-request assertion below strict, even on slow machines.
            page.wait_for_function('() => !!window.Community && !!Community.promise && !Community.loading')
            assert page.evaluate("""() => {
                const index='https://raw.githubusercontent.com/xuyuan985-star/model-hub-community/main/community/index.json';
                const mirrors=['','https://ghproxy.net/','https://gh-proxy.com/','https://ghfast.top/'];
                return indexReads.length === mirrors.length && indexReads.every((r,i) =>
                    r.url === mirrors[i] + index && r.method === 'GET' && r.body === null &&
                    Object.keys(r.headers).length === 1 && r.headers['User-Agent'] === 'ModelHub');
            }""")
            print('PASS public workshop startup reads without credentials or request body', width,
                  page.evaluate('indexReads.length'))
            page.evaluate("""() => {
                window.accountWrites=[];
                const write=Native.writeFile;
                Native.writeFile=(k,v)=>{accountWrites.push(k);return write(k,v);};
                // Don't count the delayed startup check for the latest APK as an account request.
                if (window.Update) Update.autoCheck=()=>{};
                window.accountRequests=[];
                const http=Native.http;
                Native.http=(id,r)=>{
                    const opts=JSON.parse(r),u=new URL(opts.url);
                    accountRequests.push([opts.method||'GET',u.hostname,u.pathname]);
                    return http(id,r);
                };
            }""")
            page.tap('#mineAccount')
            active('login')
            assert page.locator('.rg-login input:disabled').count() == 2
            assert page.is_disabled('.rg-submit') and '尚未接入' in page.inner_text('.rg-status')
            shot('login')
            page.tap('[data-card-op=signUp]')
            active('register')
            assert page.locator('.registration-page input').evaluate_all(
                'xs=>xs.map(x=>x.name)') == ['nickname','account','password','invite','terms']
            assert not page.is_checked('[name=terms]')
            assert page.locator('.registration-page input:enabled').count() == 0
            assert page.is_disabled('[data-register]')
            assert not page.locator('.registration-page p,.registration-page [role=dialog]').count()
            page.locator('.registration-page form').evaluate('form=>form.requestSubmit()')
            shot('register')
            page.tap('[data-rg-terms]')
            active('registration-terms')
            assert '不会上传' in page.inner_text('article')
            assert page.evaluate('window.__onBack()')
            active('register')
            page.tap('[data-rg-back]')
            active('login')
            assert page.evaluate('window.__onBack()')
            assert not page.locator('.registration-page,#app[inert],#app[aria-hidden=true]').count()
            page.tap('#mineAccount')
            page.keyboard.press('Escape')
            assert not page.locator('.registration-page').count()
            assert page.is_visible('#mineAccount')
            assert page.evaluate('accountRequests.length===0 && accountWrites.length===0'), page.evaluate('[accountWrites, accountRequests]')
            page.tap('[data-tab=chat]')
            assert page.is_visible('.ch-top')
            assert not errors, errors
            print('PASS account entry, disabled credentials, terms, back and AI Work tab', width, theme)
        finally:
            page.close()


def check_work(browser, read_asset=None):
    from hashlib import sha256
    if read_asset is None:
        def read_asset(path):
            return (WEB / path).read_bytes()
    portrait = {'name': 'ref-gpt.png', 'mimeType': 'image/png', 'buffer': read_asset('assets/px/ref-gpt.png')}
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
        Native.setWorkSecret = Native.setSecret = () => exists = true;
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
    page.set_input_files('#wkFile', portrait)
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
        page.click('[data-chact=album]')
    chooser.value.set_files(portrait)
    page.wait_for_selector('#wsDraft img')
    assert not page.evaluate('calls.length')
    assert not page.evaluate("Chat.runGoal('unauthorized fixture')")
    assert not page.evaluate('calls.length')
    page.click('#wsDraft img')
    page.wait_for_selector('.ld-photo.ld-loaded')
    assert page.evaluate('__onBack()')
    page.click('[data-ws=remove]')
    assert not page.is_visible('#wsDraft')
    page.click('[data-chact=attach]')
    with page.expect_file_chooser() as chooser:
        page.click('[data-chact=album]')
    chooser.value.set_files(portrait)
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
        check_range_highlight(page, '.ch-page .wk-ranges')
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
        // Keep background GETs on the existing read fixture. They have no model
        // request body and must not be counted as chat turns.
        const readFixture=Core.net;
        Core.net=async(url,o)=>{
            if ((o.method||'GET')==='GET') return readFixture(url,o);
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
    assert page.evaluate("calls.length===3 && calls.at(-1).tools.some(t=>t.function.name==='run') && !acted.length")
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
    page.wait_for_selector('#wkMode + .ld-sel .ld-sel-t')
    assert page.eval_on_selector('#wkMode + .ld-sel .ld-sel-t', 'n=>n.scrollWidth<=n.clientWidth+1')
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
    # Discovery can lead to a real task. Never run speculative taps or a plan
    # overtaken by user input. Preserve matching tool IDs and only the current screen.
    assert page.evaluate("""async () => {
        const agent=PhoneAgent, seen=[], history=[];
        let note='', turn=0, lookup;
        const tool=(name,args={})=>({function:{name,arguments:args}});
        const tools=(...calls)=>({ok:true,message:{tool_calls:calls}});
        const done={ok:true,message:{content:'完成'}};
        Native.phoneAvailable=()=>true;
        Native.phoneTools=()=>JSON.stringify(['apps','open','tap','screen'].map(name=>({name})));
        Native.phoneTakeSteer=owner=>{if(owner!==1) throw Error('owner');const x=note;note='';return x};
        Native.phoneRun=name=>{
            seen.push(name);
            return JSON.stringify({ok:true,text:'计算器',snapshot:name==='open'?
              {id:'s2',text:'[7] 旧页面'}:name==='screen'?{id:'s'+seen.length,text:'屏幕 s'+seen.length+'·计算器·[8] 新页面'}:null});
        };
        const start=async goal=>{
            const result=agent.converse([{role:'user',content:goal}],{goal,current:()=>true,
                paint:x=>lookup=x.lookup});
            await Promise.resolve();
            agent.respond('allow');
            return result;
        };
        Chat.completeMessages=async messages=>{
            history.push(JSON.stringify(messages));
            switch(++turn){
            case 1:return tools(tool('apps',{query:'计算器'}));
            case 2:{
                let pair=messages.at(-2).tool_calls[0];
                if(!pair.id || pair.id!==messages.at(-1).tool_call_id ||
                    typeof pair.function.arguments!=='string')throw Error('tool id');
                return tools(tool('open',{app:'计算器'}),tool('tap',{id:1}));
            }
            case 3: note='改成只看结果'; return tools(tool('tap',{id:7}));
            case 4:return tools(tool('screen'));
            default:return done;
            }
        };
        await start('查找并打开计算器');
        if(lookup || seen.join()!=='task,apps,open,screen' || !history[2].includes('未执行')
            || !history[2].includes('旧页面') || !history[3].includes('改成只看结果')
            || history[4].includes('旧页面') || !history[4].includes('新页面')) return false;
        seen.length=turn=0;
        let nativeRun=Native.phoneRun,answer='';
        Native.phoneRun=name=>{seen.push(name);return JSON.stringify({ok:true,dataJson:'[]',
            text:'没有找到名称或包名含「计算器」的应用。'})};
        Chat.completeMessages=async msgs=>{
            if(!turn++)return tools(tool('apps',{query:'计算器'}));
            answer=msgs.at(-1).content;
            return done;
        };
        await start('有没有安装计算器');
        if(!lookup || seen.join()!=='apps' || !answer.includes('未找到'))return false;
        seen.length=turn=0;
        Native.phoneRun=name=>{
            if(name!=='open')return nativeRun(name);
            seen.push(name);
            return JSON.stringify({ok:false,error:'未找到',appUnresolved:true});
        };
        Chat.completeMessages=async()=>[tools(tool('open',{app:'计算器'})),tools(tool('apps',{query:'计算器'})),done][turn++];
        await start('打开计算器');
        if(seen.join()!=='task,open,apps')return false;
        Native.phoneRun=nativeRun;
        seen.length=0;
        Chat.completeMessages=async()=>tools(tool('screen'));
        await start('看看屏幕');
        if(seen.join()!=='task,screen,screen,screen') return false;
        seen.length=0;
        Native.phoneRun=name=>{seen.push(name);return JSON.stringify(name==='task'?{ok:true}:{ok:false,error:'目标不唯一'})};
        Chat.completeMessages=async()=>tools(tool('tap',{text:'确定'}),tool('open'));
        await start('点击确定');
        // An ambiguous target must stop both the tap retry and the queued open.
        return seen.join()==='task,tap';
    }""")
    page.click('[data-tab=game]')
    page.click('[data-launch=pack]')
    # The ranking feed changes independently of the bundled character roster.
    # Check every permanent binding even when a model has fallen out of the feed.
    paths, live = page.evaluate("""() => [
        Object.values(PX_MODELS).map(([, file]) => Game.pxUrl(file)),
        Game.catalog().list.map(m => {
            const a = Game.pxCard(m), b = TycoonStage.resolveCardWaifu(m);
            const entry = PX_MODELS[m.key] || PX_MODELS[m.name];
            if (a.f !== b.pxFile || a.pending !== !entry ||
                (entry ? entry[1] !== a.f : !/^(ref|orig)-/.test(a.f))) throw Error(m.name);
            return [Game.pxUrl(a.f), a.pending, m.key, m.creator];
        })
    ]""")
    assert len(paths) == len({sha256(read_asset(a)).digest() for a in paths}) >= 529
    matched = [path for path, pending, *_ in live if not pending]
    assert matched and len(set(matched)) == len(matched) and set(matched) <= set(paths)
    for fallback in {path for path, pending, *_ in live if pending}:
        assert read_asset(fallback), fallback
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
        const rss={title:'news',titleEn:'news',titleZh:'快讯',url:'https://app.test/news',at:now};
        // A legacy feed is deliberately supplemented by the packaged seed.
        // Verify both the isolated current feed and the mixed legacy feed.
        for (const legacy of [false,true]) {
            Core.fetchMirrorSeed=async()=>({data:{items:[rss],meta:{schema:legacy?1:2}}});
            const result=await n.def.fetch({data:{items:[x,x,old]}});
            const posts=result.data.items.filter(a=>a.kind==='x');
            if (!legacy && posts.length!==1) return false;
            if (posts.filter(a=>a.url===x.url).length!==1 || posts.some(a=>a.url===old.url)) return false;
        }
        return true;
    }""")
    assert not errors, errors
    print('work, usage, news, pack, pixel art OK', len(paths), 'registered,', len(live)-len(matched), 'pending')
    page.close()


def check_deepseek_balance(browser):
    for trial in (False, True):
        page = new_scene(browser, trial)
        page.evaluate("""() => {
            Usage.accounts = [{id:'demo', providerId:'deepseek', label:'DeepSeek'}];
            Usage.results.demo = {ok:false, error:'offline'};
            Native.http = (id, raw) => {
                const req = JSON.parse(raw);
                if (req.url !== 'https://api.deepseek.com/user/balance' || req.method !== 'GET' ||
                    req.headers.Authorization !== 'Bearer {{secret:demo}}') return;
                const body = JSON.stringify({balance_infos:[
                    {currency:'USD', total_balance:'99.00'},
                    {currency:'CNY', total_balance:'23.65', granted_balance:'3.65', topped_up_balance:'20.00'}
                ]});
                setTimeout(() => __nativeDone(id, JSON.stringify({status:200, body})), 0);
            };
        }""")
        page.click('[data-tab=mine]')
        page.click('#mineUsage')
        page.click('.ld-quota-box [data-acct=demo]')
        page.click('[data-q=demo]')
        page.wait_for_selector('.sp-sheet .big.good')
        detail = page.inner_text('.sp-sheet')
        assert all(value in detail for value in ('¥23.65', '¥3.65', '¥20.00'))
        assert '¥23.65' in page.inner_text('.ld-quota-box [data-acct=demo]')
        page.close()
    print('DeepSeek balance retry and CNY breakdown OK')


def check_range_highlight(page, selector):
    # 直接比较绘制后的滑块与选中按钮，避免只验证文字变色。
    delta = page.locator(selector).evaluate("""el => {
        const bg = getComputedStyle(el, '::before');
        const button = el.querySelector('[aria-pressed=true]').getBoundingClientRect();
        const x = el.getBoundingClientRect().left + parseFloat(bg.left) + new DOMMatrix(bg.transform).m41;
        return [Math.abs(x - button.left), Math.abs(parseFloat(bg.width) - button.width)];
    }""")
    assert max(delta) < 1, delta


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
    page.click('.ch-sub [data-chact=close]')
    page.wait_for_selector('#chEffort',state='hidden')
    page.click('[data-studio=pick]')
    assert 'HappyWan' not in page.inner_text('.ch-sub') and '1080p · 5 秒' in page.inner_text('.ch-sub')
    assert not page.locator('[data-studio^=time-],[data-studio=happywan]').count()
    check_range_highlight(page, '.ch-sub .wk-ranges')
    for ratio in ('9:16', '1:1', '16:9'):
        page.click(f'[data-studio="ratio-{ratio}"]')
        assert page.locator('.ch-sub .wk-ranges [aria-pressed=true]').inner_text() == ratio
        check_range_highlight(page, '.ch-sub .wk-ranges')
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
        if not page.locator('.ch-sub.on').count():page.click('.ch-ttl')
        page.click('[data-chpv="'+model+'"]')
    def finish():
        page.click('.ch-sub [data-chact=close]')
        page.wait_for_selector('#chEffort',state='hidden')
    def dial(step):
        box=page.locator('#chEffort .ef-rail').bounding_box()
        n=int(page.get_attribute('#chEffort input','max'))
        page.touchscreen.tap(box['x']+step*box['width']/n,box['y']+3)
    enter()
    assert page.evaluate("""() => {
        let old=JSON.parse(Native.readFile("chat.json"));
        return Chat.state().model==='deepseek-v4.1-flash-1214' && Chat.features().vision && Chat.features().tools &&
            old.cfg.model===Chat.state().model && old.cfg.rememberedModels.join()==='minimax-m4,deepseek-v4.1-flash-1214' &&
            old.sessions[0].msgs[0].model==='旧模型' && old.sessions[0].msgs[0].content==='保留消息';
    }""")
    assert not page.locator('#chEffort').count()
    page.click('.ch-ttl')
    assert '深入' in page.inner_text('.ch-sub #chEffort') and not page.locator('.ch-foot #chEffort').count()
    assert page.evaluate("document.querySelector('.ch-sub').scrollWidth<=document.querySelector('.ch-sub').clientWidth")
    box=page.locator('.ef-rail').bounding_box()
    touch=page.context.new_cdp_session(page)
    def gesture(event,ratio=0):
        points=[] if event in ['touchEnd','touchCancel'] else [{'x':box['x']+ratio*box['width'],'y':box['y']+3}]
        touch.send('Input.dispatchTouchEvent',{'type':event,'touchPoints':points})
    stored=page.evaluate("JSON.parse(Native.readFile('chat.json')).cfg.efforts")
    positions=set()
    gesture('touchStart',.67)
    for n in range(12,0,-1):
        gesture('touchMove',n*.05)
        page.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
        positions.add(page.evaluate("document.querySelector('.ef-thumb').style.transform"))
    assert len(positions)>=10 and stored==page.evaluate("JSON.parse(Native.readFile('chat.json')).cfg.efforts")
    gesture('touchCancel')
    assert page.get_attribute('#chEffort','data-level')=='high'
    gesture('touchStart',.15);gesture('touchMove',.96);gesture('touchEnd')
    assert page.get_attribute('#chEffort','data-level')=='max'
    print('Continuous thumb positions before release:',len(positions),'(12 touch moves), cancel restores, fast swipe commits')
    for i,level in enumerate(['low','medium','high','max']):
        if i:page.click('.ch-ttl')
        dial(i)
        assert page.get_attribute('#chEffort','data-level')==level
        if i==3:
            assert page.evaluate("""getComputedStyle(document.querySelector('.ef-star')).animationName==='none' &&
                getComputedStyle(document.querySelector('.ef-fill'),'::after').animationName==='none'""")
        finish()
        page.fill('.ch-input textarea','画一张日落风景图')
        page.click('.ch-action')
        page.wait_for_function('!Chat._internal.isBusy() && sent.length>'+str(i))
        assert page.evaluate("sent.at(-1).reasoning_effort") == level
        assert page.evaluate("sent.at(-1).model==='deepseek-v4.1-flash-1214' && sent.at(-1).tools.length>0")
    pick('glm-5.4')
    assert page.get_attribute('#chEffort input','max')=='2'
    dial(0)
    page.evaluate("Chat.complete({user:'测试'})")
    assert page.evaluate("sent.at(-1).reasoning_effort==='low'")
    pick('deepseek-v4.1-flash-eco')
    assert page.get_attribute('#chEffort','data-level')=='high'
    pick('minimax-m4')
    page.wait_for_selector('#chEffort',state='hidden')
    assert not page.locator('#chEffort').is_visible()
    page.evaluate("Chat.complete({user:'测试'})")
    assert page.evaluate("!('reasoning_effort' in sent.at(-1))")
    pick('deepseek-v4.1-flash-1214')
    finish()
    page.click('[data-studio=magi-2]')
    assert not page.locator('#chEffort').is_visible()
    page.click('[data-studio=chat]')
    enter()
    page.click('.ch-ttl')
    assert page.get_attribute('#chEffort','data-level')=='max'
    page.locator('#chEffort input').press('ArrowLeft')
    assert page.get_attribute('#chEffort','data-level')=='high'
    page.locator('#chEffort input').press('Home')
    assert page.get_attribute('#chEffort input','aria-valuetext')=='轻快，第 1 档，共 4 档'
    page.locator('#chEffort input').press('End')
    assert page.get_attribute('#chEffort','data-level')=='max'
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


def check_first_run(browser, out=None):
    for mode in ['offline','login','register','upgrade','resumed','saved']:
        page=browser.new_page(viewport={'width':320,'height':640},is_mobile=True,has_touch=True,reduced_motion='reduce')
        page.set_default_timeout(6500)
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',local_only)
        page.add_init_script(SHIM+'const mode='+json.dumps(mode)+';'+r"""
            const store=localStorage;
            if(mode==='upgrade'&&!store.getItem('setup')){
              store.setItem('setup','done');store.setItem('previous-save','preserved');
            }
            Native.setupStep=()=>store.getItem('setup')||(mode==='resumed'?'permissions':'account');
            Native.advanceSetup=value=>store.setItem('setup',value);
            Native.guideAvailable=Native.accountConfigured=()=>true;
            Native.accountSaved=()=>mode==='saved'||store.getItem('logged')==='yes';
            Native.hasPermission=Native.canNotify=()=>false;
            window.asked=[];window.ops=[];
            Native.permissionSettings=Native.requestPermission=id=>{
              asked.push(id);setTimeout(()=>__permResult(id,false),10)
            };
            Native.accountRequest=(id,op,raw)=>{
              ops.push(op);
              const response=mode==='offline'?{error:'offline'}:{ok:true,openRegistration:true};
              if(op==='login'||op==='register'){
                store.setItem('logged','yes');
                Object.assign(response,{account:'sample77',nickname:'样例',expiresAt:2000000000});
              }
              setTimeout(()=>__accountDone(id,JSON.stringify(response)),15);return true;
            };
        """)
        page.goto('https://app.test/web/index.html',wait_until='networkidle')
        if mode=='upgrade':
            assert page.evaluate("localStorage.getItem('previous-save')==='preserved' && !ops.length")
        else:
            if mode not in ('resumed','saved'):
                assert not page.is_visible('#accessGuide') and page.is_visible('[data-rg-guest]')
                assert page.locator('[data-rg-guest]').inner_text()=='跳过登录'
                if mode=='offline':
                    page.tap('[data-rg-guest]')
                    assert not page.evaluate('Native.accountSaved()')
                else:
                    if out:page.screenshot(path=out/('first-'+mode+'.png'))
                    if mode=='register':
                        page.tap('[data-card-op=signUp]')
                        page.fill('#rg-nickname','样例')
                        assert not page.is_checked('[name=terms]')
                        page.check('[name=terms]')
                    page.fill('main:visible [name=account]','sample77')
                    page.fill('main:visible [name=password]','sample-170')
                    page.tap('[data-register]' if mode=='register' else '.rg-login .rg-submit')
                    page.wait_for_function('Native.accountSaved()')
            page.wait_for_selector('#accessGuide')
            assert not page.locator('.registration-page,.ws-welcome').count()
            assert page.locator('[data-guide=select]').count()==5
            assert not page.locator('[data-guide=select][aria-pressed=true]').count()
            assert not page.evaluate('asked.length')
            if mode=='offline':
                if out:page.screenshot(path=out/'first-permissions.png')
                page.tap('[data-name=camera][data-guide=select]')
                page.tap('[data-name=record_audio][data-guide=select]')
                page.tap('[data-guide=continue]')
                page.tap('[data-guide=next]')
                assert not page.evaluate('asked.length')
                page.eval_on_selector('[data-guide=allow]','b=>b.click()')
                assert not page.evaluate('asked.length')
                page.tap('[data-guide=allow]')
                page.wait_for_selector('[data-guide=allow]:enabled')
                assert page.evaluate('asked.join()')=='record_audio'
                page.tap('[data-guide=next]')
            page.tap('[data-guide=done]')
        page.reload(wait_until='networkidle')
        assert not page.locator('.registration-page,#accessGuide,.ws-welcome').count()
        assert page.evaluate('!asked.length && !ops.length') and not errors,errors
        page.close()
    print('Fresh guest, login, register, upgrade, interrupted guide, saved login and one deliberate permission request OK')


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
            {role:'assistant',content:'',reasoning_content:'mock-tool-context',tool_calls:[{id:'c1',type:'function',function:spec}]};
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
    def generate(name,args,prompt):
        count=page.evaluate('art.length')
        page.evaluate("([name,args])=>window.spec={name,arguments:JSON.stringify(args)}",[name,args])
        page.fill('.ch-input textarea',prompt)
        page.click('.ch-action')
        page.wait_for_function('!Chat._internal.isBusy()')
        assert not page.locator('[data-task=allow]').count()
        assert page.evaluate('art.length')==count+int(prompt!=name)
    generate('generate_image',image,'generate_image')
    assert page.evaluate('!art.length')
    generate('generate_image',image,'画一张雪山日出')
    assert '正在提交图片' in page.inner_text('.gen-paint')
    page.evaluate("finishCreation()")
    page.wait_for_selector('.ld-art img',state='attached')
    assert page.evaluate("art.length===1 && art[0].ratio==='9:16' && art[0].model==='seedream-5.5'")
    generate('generate_video',{'prompt':'白云移动'},'生成一段白云移动的视频')
    assert '正在提交视频' in page.inner_text('.gen-film')
    page.evaluate("finishCreation()")
    page.wait_for_selector('.ld-art video',state='attached')
    page.evaluate("""() => {
        window.playingElement=document.querySelector('.ld-player video');
        playingElement.parentNode.dataset.state='playing';
    }""")
    assert page.evaluate("""art.length===2 && art[1].duration===5 && art[1].model==='magi-2'
        && sent.at(-1).messages.length===2 && !sent.at(-1).messages.some(m=>m.content.includes('雪山与日出'))""")
    ask('pc_send',{'text':'请计算 12 + 34'})
    assert page.evaluate("sent.some(s=>s.messages.some(m=>m.content.includes('生成完成') && m.content.includes('雪山与日出')))")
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
    page.click('.ch-sub [data-chact=close]')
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
    assert not page.locator('[data-guide=select][aria-pressed=true]').count()
    for option in page.locator('[data-guide=select]').all():
        option.click()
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
    page.fill('.ch-input textarea','dshgo://pair?gateway=local-test')
    page.click('.ch-action')
    page.wait_for_selector('.pc-error:has-text("局域网")')
    assert not page.evaluate("inspected.length||JSON.stringify(localStorage).includes('local-test')")
    assert not page.evaluate("(Native.readFile('chat-drafts.json')||'').includes('local-test')")
    page.evaluate('window.__onBack()')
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


def new_scene(browser,trial=False,bootstrap=""):
    page=browser.new_page(viewport={'width':360,'height':760},reduced_motion='reduce',is_mobile=True,has_touch=True)
    page.set_default_timeout(7000)
    page.set_default_navigation_timeout(30000)
    page.route('**/*',local_only)
    page.add_init_script(SHIM+(';Native.trialBuild=()=>true;' if trial else '')+bootstrap)
    page.goto('https://app.test/web/index.html',wait_until='networkidle')
    return page


def illustrated_scene(browser):
    """Exercise the original illustrated controls if the 3D scene fails to load."""
    page = new_scene(browser)
    page.route('**/assets/tide/hall.js', lambda route: route.abort())
    return page


def check_phone_scenes(browser):
    pg=new_scene(browser,True)
    errors=[]
    pg.on('pageerror',lambda e:errors.append(str(e)))
    pg.evaluate("""() => {
        window.calls=[];window.modelCalls=0;window.score=0;window.active=false;
        Native.phoneTools=()=>JSON.stringify(['open','screen','tap','type','scroll','key'].map(name=>({name})));
        Native.phoneTaskBegin=Native.phoneTaskVisible=Native.phoneBindConversation=Native.phoneAvailable=()=>true;
        Native.phoneTaskState=()=>JSON.stringify({taskId:3,active,paused:false});
        Native.phoneStop=()=>{active=false};
        Native.phoneRun=(name,raw)=>{
          calls.push(name);
          if(name==='task'){active=true;return JSON.stringify({ok:true});}
          const a=JSON.parse(raw);
          if(name==='tap'){
            if(a.id!==score+1||a.expected_prompt!=='请点击数字 '+(score+1)||a.expected_app!=='game')
              throw Error('wrong target');
            score++;
          }
          const q=score===3?'挑战完成':'请点击数字 '+(score+1);
          return JSON.stringify({ok:true,snapshot:{id:'s'+calls.length,appLabel:'数字练习场',packageName:'game',
             text:q,elements:[{label:q},...[1,2,3].map(id=>({id,label:String(id),clickable:true}))]}});
        };
        Chat.completeMessages=async history=>{window.historyData=JSON.stringify(history);modelCalls++;return {ok:true,text:'收到',message:{content:'收到'}}};
    }""")
    pg.click('[data-tab=chat]')
    def ask(text):
        pg.fill('.ch-input textarea',text)
        pg.click('.ch-action')
    goal='打开数字练习场，按屏幕提示点数字，连续完成三题。'
    ask(goal)
    pg.wait_for_selector('[data-task=allow]')
    assert pg.evaluate('!modelCalls && !calls.length')
    pg.click('[data-task=cancel]')
    assert pg.evaluate('!calls.length')
    ask(goal)
    pg.click('[data-task=allow]')
    pg.wait_for_function('score===3 && !active')
    assert pg.evaluate("calls.join() === 'task,open,tap,tap,tap' && !modelCalls")
    pg.locator('.wk-task-history summary').last.click()
    assert '本机处理' in pg.locator('.wk-task-history').last.inner_text()
    ask('普通问题')
    pg.wait_for_function('modelCalls===1')
    assert pg.evaluate("!historyData.includes('数字练习场')")
    # Keep the task paused longer than the dwell timer, then cancel it. No
    # subsequent system key, video click or remote call should escape the task.
    pg.evaluate("""()=>{
      window.paused=false;calls.length=0;
      Native.phoneTaskState=()=>JSON.stringify({taskId:3,active,paused});
      Native.phonePause=v=>{paused=v};
      Native.phoneRun=name=>{
        calls.push(name);
        if(name==='task'){active=true;return JSON.stringify({ok:true})}
        const snap={id:'s'+calls.length,screenWidth:1000,screenHeight:2000,packageName:'tv.danmaku.bili',
          text:'简介 评论 弹幕',elements:[]};
        if(name==='open'){
          snap.text='推荐 热门';
          snap.elements=[{id:2,label:'视频,测试',clickable:true,bounds:'100,100,600,800'}];
        }
        return JSON.stringify({ok:true,snapshot:snap});
      };
    }""")
    ask('打开B站，刷两条视频，每条停留2秒')
    pg.click('[data-task=allow]')
    pg.wait_for_function("calls.includes('tap')")
    pg.click('[data-task=pause]')
    pg.wait_for_timeout(2300)
    assert pg.evaluate('paused && calls.join()==="task,open,tap"')
    pg.click('[data-task=cancel]')
    pg.wait_for_timeout(450)
    assert pg.evaluate('!active && modelCalls===1 && calls.join()==="task,open,tap"')
    assert pg.evaluate(r"""async () => {
      const P=PhoneScenes,qq='com.tencent.mobileqq',bili='tv.danmaku.bili';
      const goal='QQ给「同学」发送「下午好」',test='QQ给「我的电脑」试填「临时草稿」，并清除';
      const check=(x,t)=>{if(!x)throw Error(t)};
      const run=async (q,reply)=>{
        let steps=[];
        try {let value=await P.run(P.parse(q),async(tool,a)=>{
          steps.push([tool,a]);return {snapshot:reply(steps.length,tool,a)};},async()=>{});
          return {ok:true,steps,value};
        }catch(e){return {steps,why:e.message};}
      };
      const chat=(title,v)=>({id:'s1',packageName:qq,screenHeight:2100,text:'会话',captureComplete:true,
        elements:[{id:1,label:title,bounds:'80,100,600,200'},{id:2,editable:true,focused:true,value:v,bounds:'80,1450,600,1600'},
          {id:3,label:'发送',clickable:true}]});
      const trial=await run(test,n=>chat('我的电脑',n===2?'临时草稿':''));
      check(trial.ok&&trial.steps.length===3&&trial.steps[2][1].expected_value==='临时草稿'&&!trial.steps[1][1].submit,'draft');
      check(P.parse('打开QQ，给同学发消息「你好」').send && !P.parse('用QQ给同学发送「你好」，不要发送').send,'scope');
      check(!P.parse('QQ给「同学」发送「下午好」并点其他按钮'),'no compound requests');
      const changed=await run(test,n=>chat('我的电脑',n===1?'':'新的原文'));
      check(!changed.ok&&changed.steps.length===2,'do not clear user edits');
      const group=await run(goal,()=>Object.assign(chat('同学',''),{text:'群公告'}));
      check(!group.ok&&!group.steps.some(r=>r[0]==='type'||r[0]==='tap'),'no group');
      const customSearch=await run(test,n=>({id:'s'+n,packageName:qq,text:'搜索',elements:n===1?[{label:'搜索',id:1,clickable:true}]:[]}));
      check(!customSearch.ok&&customSearch.why.includes('先在 QQ 打开')&&!customSearch.steps.some(r=>r[0]==='type'),'non-editable search');
      const old=await run(goal,()=>chat('同学','原文'));
      check(!old.ok&&old.steps.length===1,'keep original');
      const switched=await run(goal,n=>chat(n===1?'同学':'别人',''));
      check(!switched.ok&&switched.steps.length===2,'wrong chat');
      const uncertain=await run(goal,n=>chat('同学',n===1?'':'下午好'));
      check(!uncertain.ok&&uncertain.steps.length===3&&uncertain.steps[2][1].expected_title==='同学','no retry');
      const duplicate=await run(goal,n=>{
        let x=chat('同学',n===1?'':'下午好');x.elements.push({label:'发送',id:4,clickable:true});return x;});
      check(!duplicate.ok&&duplicate.steps.length===2,'ambiguous');
      const partial=await run(goal,n=>Object.assign(chat('同学',n===1?'':'下午好'),{captureComplete:false}));
      check(!partial.ok&&partial.steps.length===2,'no send on incomplete screen');
      const sent=await run(goal,n=>chat('同学',n===2?'下午好':''));
      check(sent.ok&&sent.steps.length===3&&sent.steps[2][1].expected_value==='下午好','one send');
      const unchanged=await run('打开数字练习场，按提示点数字，完成三题',()=>({id:'game',packageName:'game',
        appLabel:'数字练习场',text:'请点击数字 1',elements:[{label:'请点击数字 1'},{id:2,label:'1',clickable:true}]}));
      check(!unchanged.ok&&unchanged.steps.filter(r=>r[0]==='tap').length===1,'stale game question');
      const find='打开数字练习场，向下滚动三次查找「练习终点」，找到后返回';
      const listing=(n,t)=>({id:'s'+n,packageName:'game',appLabel:'数字练习场',elements:[{label:t}]});
      const found=await run(find,n=>listing(n,n===2?'练习终点':'第1行'));
      check(found.ok&&found.steps.map(r=>r[0]).join()==='open,scroll,key'&&
        found.steps[2][1].expected_prompt==='练习终点'&&found.steps[2][1].expected_app==='game','bounded find and back');
      const same=await run(find,n=>listing(n,'第1行'));
      check(!same.ok&&same.steps.length===2,'do not repeat a stuck scroll');
      const switchedApp=await run(find,n=>Object.assign(listing(n,'第1行'),{packageName:n===1?'game':'other'}));
      check(!switchedApp.ok&&switchedApp.steps.length===2,'stop on app change');
      const video='打开哔哩哔哩，刷2条视频，每条停留2秒';
      const result=await run(video,n=>({id:'s'+n,packageName:bili,screenWidth:1000,screenHeight:2000,
        text:n%3===1?'推荐 直播':'简介 评论 弹幕',elements:n%3===1?['视频,广告','视频,甲','视频,乙'].map((label,i)=>({
        label,clickable:true,id:i+1,bounds:'100,100,600,800'})):[]}));
      check(result.ok&&result.steps.filter(r=>r[0]==='tap').map(r=>r[1].id).join()==='2,3','two cards');
      check(result.steps.filter(r=>r[0]==='key').every(r=>r[1].key==='back'&&r[1].expected_app===bili),'guarded back');
      const refresh=await run('B站刷两条视频',n=>{
        const x={id:'s'+n,packageName:bili,screenWidth:1000,screenHeight:2000,elements:[]};
        if(n===2||n===3)return Object.assign(x,{unreadable:true});
        if(n===1||n===6||n===9)return Object.assign(x,{text:'热门 推荐',elements:['视频,甲,'+n+'播放','视频,乙'].map((label,i)=>({
          id:i+1,label,clickable:true,bounds:'100,100,600,800'}))});
        return Object.assign(x,{text:'简介 评论'});
      });
      check(refresh.ok&&refresh.steps.filter(r=>r[0]==='tap').map(r=>r[1].id).join()==='1,2','transition without replay');
      const interrupted=await run(video,n=>({id:'s'+n,packageName:n>2?'other':bili,screenWidth:1000,screenHeight:2000,
        text:n===1?'推荐 热门':'简介 评论',elements:n===1?[{label:'视频,甲',clickable:true,id:4,bounds:'100,100,600,800'}]:[]}));
      check(!interrupted.ok&&!interrupted.steps.some(r=>r[0]==='key'),'no back after switch');
      const vertical=await run('抖音刷2条视频',n=>({
        id:'s'+n,packageName:'com.ss.android.ugc.aweme',text:'点赞 评论 分享',
        elements:[{label:n>2?'这是第二条视频':'这是第一条视频'}]}));
      check(vertical.ok&&vertical.steps.map(r=>r[0]).join()==='open,screen,scroll,screen','vertical feed');
      const outside=await run(video,()=>({id:'s1',packageName:'other',elements:[]}));
      check(!outside.ok&&outside.steps.length===1,'wrong app');
      return !P.parse('讲解如何打开QQ')&&!P.parse('打开哔哩哔哩，刷20条视频');
    }""")
    assert not errors,errors
    pg.close()
    print('Local numeric game, confirmation, no cloud history, protected drafts and two video cards OK')


def check_phone_controls(browser):
    pg=new_scene(browser,True)
    pg.set_default_timeout(6000)
    errors=[]
    pg.on('pageerror',lambda exc:errors.append(str(exc)))
    pg.evaluate("""() => {
      window.flags={connected:true,active:false,paused:false,id:10,model:0,steps:[],ended:0};
      Native.phoneAvailable=()=>flags.connected;
      Native.phoneTools=()=>JSON.stringify(['open','screen','tap','scroll','key'].map(name=>({name})));
      Native.phoneTaskBegin=Native.phoneTaskVisible=Native.phoneBindConversation=Native.phoneAsyncReady=()=>true;
      Native.phoneTaskState=()=>JSON.stringify({active:flags.active,paused:flags.paused,taskId:flags.id});
      Native.phoneRun=name=>{if(name==='task'){flags.id++;flags.active=true;flags.paused=false;}return '{"ok":true}'};
      Native.phonePause=p=>flags.paused=p;
      Native.phoneTaskEnd=()=>flags.ended++;
      Native.phoneStop=()=>flags.active=false;
      Native.phoneExec=(id,name)=>{
        flags.steps.push(name);
        window.reply=()=>__phoneResult(id,JSON.stringify({ok:true,snapshot:{id:'s'+flags.id,packageName:'local.test',
          appLabel:'数字练习场',text:'请点击数字 1',elements:[{label:'请点击数字 1'},{label:'1',id:2,clickable:true}]}}));
        if(name==='tap')__phoneResult(id,JSON.stringify({ok:false,error:'点击后界面未变化，无法确认是否生效。'}));
      };
      Chat.completeMessages=()=>{flags.model++;throw Error('unexpected model call')};
    }""")
    pg.click('[data-tab=chat]')
    def begin():
        pg.evaluate('flags.steps=[];flags.connected=true')
        pg.fill('.ch-input textarea','打开数字练习场，按提示点数字，完成三题')
        pg.click('.ch-action')
        pg.click('[data-task=allow]')
        pg.wait_for_function("flags.steps.join()==='open' && flags.active")
    begin()
    pg.click('[data-task=pause]')
    pg.wait_for_function('flags.paused')
    pg.evaluate('reply()')
    pg.wait_for_timeout(450)
    assert pg.evaluate("flags.steps.join()==='open'")
    pg.click('[data-task=pause]')
    pg.wait_for_function("!flags.active && flags.steps.join()==='open,tap'")
    pg.wait_for_function("document.body.innerText.includes('点击结果未确认')")
    begin()
    pg.evaluate('()=>{window.late=reply;}')
    pg.click('[data-task=cancel]')
    pg.wait_for_function('!flags.active')
    begin()
    pg.evaluate('late()')
    pg.wait_for_timeout(300)
    assert pg.evaluate("flags.steps.join()==='open'&&flags.active")
    pg.evaluate('flags.connected=false')
    pg.wait_for_function('!flags.active')
    pg.wait_for_function("document.body.innerText.includes('无障碍服务已断开')")
    pg.evaluate('reply()')
    assert pg.evaluate("flags.steps.join()==='open' && flags.ended===3 && flags.model===0")
    assert not errors,errors
    pg.close()
    print('Phone in-chat controls OK: pause during a pending step, resume, ambiguous tap, stop, stale response, lost accessibility')


def check_model_guide(browser):
    """真实发送入口，拦截模型请求。固定断言使用打包快照，不调用真实密钥。"""
    pg=new_scene(browser,True)
    errors=[]
    pg.on('pageerror',lambda e: errors.append(str(e)))
    pg.evaluate("""() => {
        window.sent=[];window.created=0;Native.studio=()=>created++;
        Native.phoneTools=()=>JSON.stringify([{name:'apps'}]);
        Core.net=async(url,o)=>{
            if(!o.body||!o.body.messages)return {status:0,error:'offline'};
            sent.push(o.body);
            return {status:200,body:JSON.stringify({choices:[{message:{content:'测试回复'}}]})};
        };
    }""")
    def send(q):
        pg.fill('.ch-input textarea',q)
        pg.click('.ch-action')
        pg.wait_for_function("sent.length && document.querySelectorAll('.ch-a .ch-md').length===sent.length")
        return pg.evaluate('sent.at(-1)')
    for mode,selector in [('aa','[data-i]'),('t2i','[data-mi]'),('t2v','[data-mi]'),('price','[data-i]')]:
        pg.click('[data-rm='+mode+']')
        pg.locator('#page .row'+selector).first.click()
        pg.wait_for_selector('#sheet [data-ask-model]')
        pg.click('#sheet #cl')
    pg.click('[data-rm=llm]')
    pg.click('.ar-row')
    pg.click('#sheet [data-ask-model]')
    original=pg.input_value('.ch-input textarea')
    assert '怎么样' in original and pg.evaluate('sent.length===0')
    request=send(original)
    assert 'Arena 智能体' in request['messages'][-1]['content']
    assert '灵搭模型资料' in request['messages'][0]['content']
    assert pg.locator('.ch-u .ch-bub').last.inner_text()==original
    assert pg.evaluate('Chat._internal.sessions()[0].msgs[0].content')==original
    request=send('MiniMax M4 和 GLM-5.4 哪个更适合写代码？价格差多少？')
    question=request['messages'][-1]['content']
    assert 'MiniMax-M4 (Max)' in question and 'GLM-5.4' in question
    assert all(x in question for x in ['AA 大语言','Arena 智能体','编程','models.dev','每百万 tokens','工具调用'])
    assert 'ReLE 中文' not in question
    assert '灵搭榜单' not in request['messages'][-2]['content']
    assert 'AA 大语言' not in request['messages'][-3]['content']
    assert [t['function']['name'] for t in request['tools']]==['apps']
    pg.locator('.ch-sources summary').last.click()
    assert '每百万 tokens' in pg.locator('.ch-sources').last.inner_text()
    assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth')
    pg.evaluate("Core.saveSettings({currency:'CNY'})")
    question=send('那前者的价格呢？')['messages'][-1]['content']
    assert '人民币' in question and 'GLM-5.4' not in question
    assert pg.evaluate('Core.money(0.8)') in question
    question=send('和千问4 Max比呢？')['messages'][-1]['content']
    assert 'Qwen4 Max' in question and 'MiniMax-M4' in question
    q=send('DS V4.1 Flash 1214 怎么样？')['messages'][-1]['content']
    assert 'deepseek-v4.1-flash-1214' in q.lower().replace(' ', '-') and '每百万 tokens' in q
    # 1214 is in the bundled December snapshot. Use an absent build to keep
    # checking that a near match never inherits its scores or pricing.
    q=send('DS V4.1 Flash 9999 怎么样？')['messages'][-1]['content']
    assert '未收录' in q and '智能指数' not in q and '每百万 tokens' not in q
    q=send('MiniMax M4 Low 如何？')['messages'][-1]['content']
    assert 'MiniMax-M4 (Low)' in q and 'MiniMax-M4 (Max)' not in q
    assert 'AA 生图' in send('Nano Banana 3 怎么样')['messages'][-1]['content']
    assert '/分钟' in send('MAGI-2 怎么样')['messages'][-1]['content']
    assert pg.evaluate('created===0')
    plain=send('请用一句话解释潮汐。')
    assert all('灵搭模型资料' not in x['content'] and '"灵搭榜单"' not in x['content'] for x in plain['messages'])
    assert pg.evaluate("""() => [ModelGuide.lookup('苹果的 M4 芯片怎么样？'),
      ModelGuide.lookup('帮我写一篇关于 GPT-5 的小说'),ModelGuide.lookup('那它价格呢？',[])].every(x=>!x)""")
    assert pg.evaluate("""() => ModelGuide.lookup('当前模型怎么样',[],'MiniMax M4').keys[0]==='minimaxm4' &&
        !ModelGuide.lookup('灵搭的中文榜单前五名') &&
        ModelGuide.lookup('灵搭的智能体榜单前五名').lines[0].startsWith('Arena 智能体')""")
    missed=pg.evaluate(r"""() => ['aa','arena','aa_t2i','aa_t2v'].flatMap(id=>{
        let d=Core.sources[id].data;
        return (d.models||d.rows).filter(m=>{
            let r=ModelGuide.lookup(m.name+' 怎么样？结合灵搭榜单和价格，讲讲适合的场景和局限。');
            return !r || !r.lines.some(l=>l.split('\n')[1].startsWith(m.name+' · '));
        }).map(m=>m.name);
    })""")
    assert not missed,missed[:15]
    pg.evaluate("""() => {
        Core.sources.aa.data={models:[{name:'MiniMax M4',intelligenceIndex:87.51,doc:'NEVER_LEAK_ME'}]};
        Core.sources.aa.version++;
    }""")
    question=send('M4 怎么样？')['messages'][-1]['content']
    assert '87.51' in question and 'NEVER_LEAK_ME' not in question
    pg.reload(wait_until='networkidle')
    pg.click('[data-tab=chat]')
    assert '87.51' in pg.locator('.ch-sources').last.text_content()
    assert not errors,errors
    pg.close()

    # 公测配置不开工具，随后切换端侧模型，验证两条路径都能得到资料。
    pg=new_scene(browser)
    pg.on('pageerror',lambda e: errors.append(str(e)))
    pg.click('[data-tab=chat]')
    pg.click('.ch-menu')
    pg.click('.wk-drawer [data-chact=settings]')
    pg.evaluate("""() => {
        window.sent=[]; Native.hasSecret=Native.setWorkSecret=Native.setSecret=()=>true;
        Core.net=async(url,o)=>{
            if(o.body && o.body.messages)sent.push(o.body);
            return {status:200,body:JSON.stringify({choices:[{message:{content:'测试回复'}}]})};
        };
    }""")
    pg.fill('#chBase','https://app.test/v1')
    pg.fill('#chKey','offline-only')
    pg.fill('#chModel','test-model')
    pg.uncheck('#chTools')
    pg.uncheck('#chStream')
    pg.click('[data-chpick=save]')
    if pg.is_visible('.ch-page'):
        pg.evaluate('Chat.handleBack()')
    if pg.is_visible('.ch-sub.on'):
        pg.click('[data-chpick=model][data-chpv=test-model]')
    request=send('深度求索 V4 Pro 适合写代码吗？')
    assert 'tools' not in request and 'deepseek-v4-pro' in request['messages'][-1]['content'].lower().replace(' ', '-')
    pg.evaluate("""() => {
        Llm.installed=()=>[{id:'demo',name:'demo'}];
        Llm.complete=async(id,messages)=>{window.localMessages=messages;return {ok:true,text:'本机回复'};};
        Chat.useLocal('demo');
    }""")
    pg.fill('.ch-input textarea','MiniMax M4 和 GLM 5.4 怎么选？')
    pg.click('.ch-action')
    pg.wait_for_function('window.localMessages && document.querySelector(".ch-sources")')
    assert pg.evaluate("""() => localMessages[0].content.includes('灵搭模型资料') &&
       ['MiniMax-M4','GLM-5.4'].every(n=>localMessages.at(-1).content.includes(n)) &&
       localMessages.at(-1).content.length<1300 && sent.length===1""")
    assert not errors,errors
    pg.close()


def check_update_channels(browser):
    for trial in (False, True):
        # The real native bridge exists before the first script. Mock it before the
        # startup check can consume the pending job, including on a slow reload.
        pg = new_scene(browser, trial, bootstrap="""
          if (localStorage.getItem('pending-update.json')) {
            const pending=JSON.parse(localStorage.getItem('pending-update.json'));
            window.resumeChecks=[];
            Native.info=()=>JSON.stringify({version:'1.1.8',versionCode:10111,updateSigner:'9'.repeat(64),
              packageName:Native.trialBuild()?'app.modelhub.trial':'app.modelhub'});
            Native.updateWifi=()=>true;
            Native.updateRequest=raw=>{resumeChecks.push(JSON.parse(raw));return true;};
            Native.updateState=()=>JSON.stringify({sha:pending.sha256,delta:true,install:'exit',
              state:Native.trialBuild()?'ready':'missing'});
          }
        """)
        # Load progress into the game itself so flushForUpdate saves the same session.
        progress = {'level': 19, 'drawn': 42, 'brawlStats': {'rounds': 7}}
        pg.add_init_script("""
          if (!sessionStorage.updateSeeded) {
            localStorage.setItem('game.json',JSON.stringify(""" + json.dumps(progress) + """));
            sessionStorage.updateSeeded='yes';
          }
        """)
        pg.reload(wait_until='networkidle')
        assert pg.evaluate("Game.flushForUpdate()")
        before = pg.evaluate("Native.readFile('game.json')")
        assert progress.items() <= json.loads(before).items()
        pg.evaluate("""() => {
          Object.assign(Core.info, {version:'1.1.8',versionCode:10111,updateSigner:'9'.repeat(64),
            packageName:Update.privateOnly?'app.modelhub.trial':'app.modelhub'});
          window.checked=0;window.downloads=[];window.installs=[];window.wifi=true;
          window.fixture={packageName:Core.info.packageName,signerSha256:Core.info.updateSigner,version:'1.1.8',versionCode:10111,apkName:'modelhub.apk',size:612000000,
            publishedAt:'2099-01-01T00:00:00Z',sha256:'a'.repeat(64)};
          window.delta={format:'ld-apk-v1',fromVersion:'1.1.8',fromVersionCode:10111,
            fromSize:609000000,fromSha256:'c'.repeat(64),size:260000,sha256:'d'.repeat(64),
            name:'delta-10111-cccccccccccccccc-aaaaaaaaaaaaaaaa.ldp'};
          fixture.patches=[delta];
          window.invites=[];
          Native.checkTrialUpdate=(source,id)=>{
            invites.push(source);
            setTimeout(()=>__trialUpdate(id,JSON.stringify(fixture)),20);
            return true;
          };
          // Other startup probes may run during the retry loop. Only serve update metadata.
          Core.net = async url => {
            const path=new URL(url).pathname;
            if(!path.endsWith('/latest.json') && !path.endsWith('/releases/latest')) return {status:404,body:''};
            checked++;
            return {status:200, body:JSON.stringify(fixture)};
          };
          Native.updateWifi=()=>wifi;
          Native.updateRequest=raw=>{
            const req=JSON.parse(raw);downloads.push(req);
            window.job={sha:req.sha,delta:req.mode==='delta',auto:req.auto,line:0,state:'downloading',got:10000,total:req.size};
            return true;
          };
          Native.updateState=()=>JSON.stringify(job);
          window.exitChoices=[];
          Native.setExitUpdate=(sha,on)=>{if(sha!==job.sha)return false;
            exitChoices.push(on); job.install=on?'exit':'';return true;};
          Native.installReady=sha=>{installs.push(sha);return true;};
          Native.updatePause=()=>{job.state='paused';};
          Native.updateDiscard=sha=>{if(sha!==job.sha)return false;job.state='discarded';return true;};
        }""")
        pg.click('[data-tab=mine]')
        pg.click('#mineUpd')
        if trial:
            assert '请联系开发者获取内测更新包' in pg.locator('.sp-page').inner_text()
            assert not pg.locator('#dl,#ck,#mir,#cpUrl,#udGo,#autoWifi').count()
            assert pg.evaluate("""async () => {
              const old=checked;
              await Update.autoCheck(true); await Update.check();Update.start();
              return Update.privateOnly && checked===old && !downloads.length &&
                !Update.copyUrl({}) && !Update.latest;
            }""")
            pg.fill('#trialLink', 'http://app.test/trial-update.json')
            pg.click('#trialCheck')
            assert pg.evaluate('!invites.length && Update.problem.includes("HTTPS")')
            pg.evaluate("fixture.versionCode++;fixture.packageName='app.modelhub'")
            pg.click('#trialUsb')
            pg.wait_for_function('!Update.checking && Update.problem.includes("不匹配")')
            assert not pg.locator('#dl').count()
            pg.evaluate("fixture.packageName='app.modelhub.trial';wifi=false;fixture.signerSha256='1'.repeat(64)")
            pg.click('#trialUsb')
            pg.wait_for_function('!Update.checking && Update.problem.includes("适用")')
            assert not pg.evaluate('downloads.length')
            pg.evaluate("fixture.signerSha256=Core.info.updateSigner")
            pg.click('#trialUsb')
            pg.wait_for_selector('#dl')
            assert '增量包' in pg.inner_text('#upcard') and '节省' in pg.inner_text('#upcard')
            assert pg.evaluate('downloads.length===1 && downloads[0].auto && !downloads[0].wifiOnly && !downloads[0].urls && downloads[0].mode==="delta"')
            assert not pg.locator('#udGo,#downloadYes').count()
            pg.evaluate('Object.assign(job,{downloadSize:260000,downloaded:130000,delta:true});Update.resume()')
            assert '50%' in pg.inner_text('#dlBytes') and pg.inner_text('#dl') == '暂停'
            pg.evaluate('Object.assign(job,{state:"checkingBase",got:0,total:612000000});Update.resume()')
            assert '50%' in pg.inner_text('#dlBytes') and '核对' in pg.inner_text('#dlPhase')
            pg.evaluate('Object.assign(job,{state:"failed",recoverable:true});Update.resume()')
            pg.wait_for_function('!Update.dl && Update.record.recoverable')
            pg.evaluate('Update.autoCheck(true);Update.resume()')
            assert pg.evaluate('downloads.length===2 && Update.dl && downloads[1].auto && !downloads[1].wifiOnly')
            pg.evaluate('job.state="failed";job.message="当前安装包与增量基线不匹配"')
            pg.wait_for_function('!Update.dl && Update.problem.includes("基线")')
            assert not pg.locator('#fullUpdate,#cpUrl,#mir,#udGo').count()
            pg.click('#dl')
            # Feed native verification failures through the actual update card.
            failures = ['增量包损坏或不完整', '安装包签名与当前应用不符', '安装包包名不符', '安装包版本与更新清单不符', '系统无法解析安装包']
            for reason in failures:
                pg.evaluate("reason=>Object.assign(job,{state:'failed',downloaded:0,message:reason})", reason)
                pg.wait_for_function("!Update.dl && !Update.ready")
                assert reason in pg.inner_text('#upcard') and not pg.locator('#udGo').is_visible()
                assert pg.evaluate("!installs.length && Native.readFile('game.json')") == before
                pg.click('#dl')
            pg.evaluate('job.state="restoring"')
            pg.wait_for_function('Update.dl.phase==="restoring"')
            assert '还原安装包' in pg.inner_text('#upcard')
            pg.evaluate('job.state="ready"')
            pg.wait_for_selector('#udLater')
            assert pg.inner_text('#udLater') == '退出后更新'
            assert pg.inner_text('#udGo') == '现在更新'
            pg.click('#udLater')
            pg.wait_for_selector('#dlg',state='hidden')
            pg.evaluate("Update.resume();Update.autoCheck(true);document.dispatchEvent(new Event('visibilitychange'))")
            assert pg.evaluate('exitChoices.join()==="true" && !installs.length && !checked')
            assert pg.evaluate("downloads.length")==3+len(failures)
            assert not pg.locator('#udGo').is_visible()
            pg.click('#deferUpdate')
            assert pg.evaluate('exitChoices.join()==="true,false" && job.install===""')
            pg.click('#deferUpdate')
            pg.click('[data-tab=mine]')
            pg.evaluate("Native.takeUpdateOpen=()=>true;window.__updateOpen()")
            pg.wait_for_selector('#dl')
            assert pg.inner_text('#dl') == '现在更新' and pg.evaluate('!installs.length && !checked')
        else:
            pg.click('#ck')
            pg.wait_for_function('Update.latest && !Update.checking')
            assert pg.evaluate('!Update.latest.newer && !Update.privateOnly && !downloads.length')
            assert not pg.locator('#autoWifi').count()
            pg.evaluate("fixture.signerSha256='f'.repeat(64);fixture.versionCode++;Update.check()")
            pg.wait_for_function('!Update.checking')
            assert pg.evaluate('!downloads.length && !Update.hasDelta()')
            pg.evaluate("fixture.signerSha256=Core.info.updateSigner;fixture.patches=[];Update.check()")
            pg.wait_for_function('!Update.checking')
            assert pg.evaluate('!downloads.length && !Update.hasDelta()')
            pg.evaluate("fixture.patches=[delta];fixture.versionCode--;window.wifi=true;Update.check()")
            pg.wait_for_function('!Update.checking')
            # Change metadata and press Check in one event turn, before the scheduled startup check.
            pg.evaluate("fixture.versionCode++;Update.check()")
            pg.wait_for_function('Update.latest.isPatch && downloads.length===1')
            assert pg.evaluate('''downloads[0].auto && !downloads[0].wifiOnly && downloads[0].mode==="delta" &&
                !downloads[0].urls && downloads[0].patches[0].urls.every(u=>u.endsWith("/v1.1.8/"+delta.name))''')
            assert not pg.locator('#udGo').count()
            pg.evaluate('Update.autoCheck(true)')
            pg.evaluate('job.state="verifying"')
            pg.wait_for_function('Update.dl.phase==="verifying"')
            assert not pg.locator('#udGo').count() and pg.evaluate('downloads.length')==1
            pg.evaluate('job.state="ready"')
            pg.wait_for_selector('#udGo')
            assert '是否重启' in pg.inner_text('#dlg') and not pg.evaluate('installs.length')
            pg.evaluate('window.savedPut=Core.store.set; Core.store.set=()=>false')
            pg.click('#udGo')
            assert pg.evaluate('!installs.length && !Update.installing && Update.ready')
            pg.evaluate('Core.store.set=savedPut;window.wifi=false')
            pg.click('#udGo')
            pg.wait_for_function('installs.length === 1')
            pg.evaluate('job.install="permission";__installResult("permission","授权后重试")')
            pg.click('#dl')
            assert pg.evaluate('downloads.length===1 && installs.length===2')
            pg.evaluate('job.install="opened";__installResult("opened","已打开安装");Update.resume()')
            assert not pg.locator('#udGo').is_visible()
            pg.click('#discardUpdate')
            pg.click('#downloadYes')
            pg.evaluate("""() => {
              Core.settings.updateMirror='direct';window.wifi=false;
              fixture={tag_name:'v1.1.9',body:'versionCode 10113',published_at:'2099-01-01T00:00:00Z',
                assets:[{name:'different.apk'},{name:'modelhub.apk',size:613000000,digest:'sha256:'+'b'.repeat(64),
                browser_download_url:'https://github.com/xuyuan985-star/model-hub/releases/download/v1.1.9/modelhub.apk'}]};
              return Update.check();
            }""")
            assert not pg.locator('#udGo').is_visible()
            assert pg.evaluate('downloads.length===1 && !Update.hasDelta() && Update.latest.apk.name==="modelhub.apk"')
            pg.click('#dl')
            pg.click('#downloadNo')
            assert pg.evaluate('downloads.length===1')
            pg.click('#dl')
            pg.click('#downloadYes')
            pg.wait_for_function('downloads.length===2')
            assert pg.evaluate('downloads[1].mode==="full" && !downloads[1].auto && downloads[1].confirmedFull')
            pg.click('#dl')
            pg.wait_for_function('!Update.dl && Update.problem.includes("暂停")')
            pg.evaluate('Update.autoCheck(true)')
            assert pg.evaluate('downloads.length===2')
            pg.click('#discardUpdate')
            pg.click('#downloadNo')
            assert pg.evaluate('Update.record.downloaded===10000 && downloads.length===2')
            pg.click('#discardUpdate')
            pg.click('#downloadYes')
            assert pg.evaluate('!Update.dl && !Update.record && downloads.length===2')
            # A failed silent transfer stays failed, even on resume, until the user chooses what to do.
            pg.evaluate("""() => {
              fixture={version:'1.1.10',versionCode:10114,packageName:'app.modelhub',signerSha256:Core.info.updateSigner,size:613000000,
                sha256:'e'.repeat(64),patches:[{...delta,name:delta.name.replace('aaaaaaaaaaaaaaaa','eeeeeeeeeeeeeeee')}]};
              return Update.autoCheck(true);
            }""")
            pg.wait_for_function('downloads.length===3 && downloads[2].mode==="delta"')
            pg.evaluate('job.state="failed";job.downloaded=0;job.message="当前安装包与增量基线不匹配"')
            pg.wait_for_function('!Update.dl && Update.problem.includes("基线")')
            assert '基线不匹配' in pg.inner_text('#upcard') and not pg.locator('#udGo').is_visible()
            pg.evaluate('Update.autoCheck(true)')
            assert pg.evaluate('!downloads[2].wifiOnly && downloads[2].auto')
            pg.click('#fullUpdate')
            pg.click('#downloadNo')
            assert pg.evaluate('downloads.length===3 && !Update.dl && !Update.ready')
        # Recreate the WebView. A ready trial package should only be checked locally,
        # and a failed public delta must not start any network transfer on restart.
        pg.reload(wait_until='domcontentloaded')
        pg.evaluate("""() => {
          Object.assign(Core.info, {version:'1.1.8',versionCode:10111,updateSigner:'9'.repeat(64),
            packageName:Update.privateOnly?'app.modelhub.trial':'app.modelhub'});
          const prev=Core.store.get('pending-update.json',null);
          if(!prev)throw Error('lost update state');
          Core.net=async()=>({status:200,body:JSON.stringify({packageName:'app.modelhub',signerSha256:Core.info.updateSigner,version:prev.tag,
            versionCode:prev.versionCode,sha256:prev.sha256,size:prev.apk.size,patches:prev.patches})});
          return Update.autoCheck(true);
        }""")
        assert progress.items() <= pg.evaluate("JSON.parse(Native.readFile('game.json'))").items()
        if trial:
            assert pg.evaluate('Update.ready && Update.installPhase==="exit" && !Update.needsPrompt()')
            pg.click('[data-tab=mine]')
            pg.click('#mineUpd')
            pg.wait_for_function('Update.ready')
            pg.evaluate('''Native.updateState=()=>JSON.stringify({sha:Update.latest.sha256,state:"ready",delta:true,install:"confirm"});
                Update.resume();Update.resume()''')
            pg.wait_for_selector('#udGo')
            assert pg.inner_text('#udGo')=='继续安装'
            pg.click('#udLater')
            pg.wait_for_selector('#dlg',state='hidden')
            pg.evaluate('Update.autoCheck(true)')
            assert not pg.locator('#udGo').is_visible()
        else:
            pg.wait_for_function('!Update.dl && !Update.checking')
            assert pg.evaluate('!Update.ready && Update.hasDelta()')
        assert pg.evaluate('resumeChecks.length===1 && resumeChecks[0].cacheOnly && !resumeChecks[0].urls')
        pg.close()
    print('App settings: Wi-Fi / cellular delta, private isolation, signer, retry, pause, explicit full, save gate, now / exit, notification, WebView restart and prompt dedupe OK')


def check_companion(browser):
    pg = new_scene(browser, True)
    errors=[]
    pg.on('pageerror',lambda e:errors.append(str(e)))
    pg.on('dialog',lambda d:d.accept())
    def setup():
        pg.evaluate("""() => {
            window.voices=[];window.sent=[];window.desk=false;
            Native.hasPermission=()=>true;
            Native.desktopPetActive=()=>desk;
            Native.desktopPet=(act,art)=>{desk=act!=='stop';window.petArt=art;return true;};
            Native.workState=()=>JSON.stringify({bundled:true,voice:true});
            Native.workOp=(id,name,raw)=>{
              if(name==='voice')voices.push(JSON.parse(raw));
              setTimeout(()=>__workResult(id,{value:true}),10);
            };
            Core.net=async(url,o)=>{
              if(!o.body||!o.body.messages)return {status:0,error:'offline'};
              sent.push(o.body);
              return {status:200,body:JSON.stringify({choices:[{message:{content:'已收到'}}]})};
            };
        }""")
        pg.click('[data-tab=chat]')
    def submit(text):
        pg.fill('.ch-input textarea',text)
        pg.click('.ch-action')
    def back():
        pg.evaluate('window.__onBack()')
        pg.wait_for_selector('.ch-page',state='hidden')
    setup()
    pg.click('[data-worktab=voice]')
    pg.click('[data-buddy=choose]')
    pg.click('[data-chpick=puse][data-chpv=guide_deepseek]')
    pg.click('[data-chpick=pmemory]')
    pg.fill('.bd-editor textarea','只属于蓝卡的记忆')
    pg.click('.bd-save')
    pg.click('[data-buddy=edit0]')
    pg.fill('.bd-editor textarea','蓝卡专属测试')
    pg.click('.bd-save')
    pg.click('[data-buddy=tab0]')
    pg.locator('[data-bval=rate]').press('ArrowRight')
    pg.click('[data-buddy=preview]')
    assert pg.evaluate('voices.at(-1).rate===1.05')
    pg.evaluate('__speechEnd(true)')
    pg.click('[data-buddy=tab2]')
    pg.wait_for_selector('.bd-intro canvas[data-frame]')
    pg.wait_for_selector('.bd-intro canvas[data-skin=snow]')
    assert pg.locator('[data-buddy=skin-snow]').get_attribute('aria-pressed')=='true'
    assert pg.locator('[data-preview]').count()==13
    for action in pg.locator('[data-preview]').all():
        action.click()
        assert pg.locator('.bd-intro canvas').get_attribute('data-clip')==action.get_attribute('data-preview')
    pg.emulate_media(reduced_motion='no-preference')
    pg.click('[data-preview=spin]')
    # Timings are shared with Android. A tap holds its final cell until the
    # gesture restores the mood, even when that callback is late.
    assert pg.evaluate("""async()=>{
        const c=document.createElement('canvas');
        c.hidden=true;c.style.display='none';document.body.appendChild(c);
        try {
            const expected={idle:4200,walk:734,wave:1500,done:1000,spin:1000,
                listening:1800,bow:1667,drag:1234,sleep:3000,working:1750,
                speaking:1450,thinking:2500,error:2400};
            for (const [id,ms] of Object.entries(expected)) {
                if (PetMotion.play(c,id,true)!==ms) throw Error('duration '+id);
            }
            if (PetMotion.react(c,'spin')!==1000) return false;
            await new Promise(done=>setTimeout(done,1200));
            return c.dataset.frame==='95';
        } finally {PetMotion.stop(c); c.remove();}
    }""")
    pg.wait_for_function('''() => {
        const el=document.querySelector('.bd-intro canvas');
        window.seenSpin=window.seenSpin||new Set();
        seenSpin.add(el.dataset.frame);
        return seenSpin.size>=12 && el.getContext('2d').getImageData(0,0,160,160).data.some(v=>v);
    }''')
    pg.emulate_media(reduced_motion='reduce')
    pg.click('[data-preview=bow]')
    frame=pg.locator('.bd-intro canvas').get_attribute('data-frame')
    pg.wait_for_timeout(180)
    assert frame==pg.locator('.bd-intro canvas').get_attribute('data-frame')
    pg.emulate_media(reduced_motion='no-preference')
    pg.click('[data-buddy=pet]')
    pg.click('[data-buddy=desktop]')
    pg.click('#bdNo')
    assert not pg.evaluate('desk')
    pg.click('[data-buddy=desktop]')
    pg.click('#bdYes')
    pg.wait_for_function("desk && document.querySelector('[data-buddy=desktop]').getAttribute('aria-checked')==='true'")
    assert pg.evaluate("petArt==='assets/pets/pet-idle.webp'")
    for skin in ['maid','snow','maid']:
        pg.click('[data-buddy=skin-'+skin+']')
        pg.wait_for_selector('.bd-intro canvas[data-skin='+skin+']')
        assert pg.evaluate('petArt')==('assets/px/ref-deepseek.png' if skin=='maid' else 'assets/pets/pet-idle.webp')
    pg.evaluate('desk=false;__onResume()')
    pg.wait_for_selector('[data-buddy=desktop][aria-checked=false]')
    pg.click('[data-buddy=desktop]')
    pg.click('#bdYes')
    pg.wait_for_selector('[data-buddy=desktop][aria-checked=true]')
    pg.click('[data-buddy=desktop]')
    back()
    pg.wait_for_selector('#buddyPet')
    pg.wait_for_selector('#buddyPet canvas[data-frame][data-skin=maid]')
    check_pet_hold(pg,'#buddyPet')
    pg.evaluate("Companion.mood('working')")
    pg.wait_for_selector('#buddyPet canvas[data-clip=working]')
    pg.evaluate("Companion.mood('idle')")
    assert pg.evaluate('document.querySelector("#buddyPet").getBoundingClientRect().right <= innerWidth')
    pg.click('#buddyPet')
    pg.wait_for_selector('#buddyPet[data-reaction]')
    assert not pg.is_visible('.bd-room')
    pg.wait_for_selector('#buddyPet[data-reaction]',state='detached')
    assert int(pg.locator('#buddyPet canvas').get_attribute('data-frame')) < 8
    pg.dblclick('#buddyPet')
    pg.wait_for_selector('.bd-room')
    back()
    submit('测试 1')
    pg.wait_for_selector('[data-remember]')
    assert pg.evaluate("JSON.stringify(sent.at(-1).messages[0]).includes('蓝卡专属测试')")
    pg.click('[data-remember]')
    assert pg.input_value('.bd-editor textarea')=='已收到'
    pg.click('[data-buddy=recall]')
    back()
    submit('测试 2')
    pg.wait_for_function('sent.length===2')
    assert not pg.evaluate("JSON.stringify(sent.at(-1)).includes('蓝卡专属测试')")
    pg.reload(wait_until='networkidle')
    setup()
    assert pg.evaluate('PetMotion.skin()')=='maid'
    submit('/记忆')
    pg.wait_for_selector('[data-buddy=recall][aria-checked=false]')
    assert '蓝卡专属测试' in pg.inner_text('.bd-room')
    pg.click('[data-buddy=recall]')
    pg.click('[data-buddy=choose]')
    pg.click('[data-chpick=puse][data-chpv=guide_qwen]')
    pg.click('[data-chpick=pmemory]')
    assert not pg.locator('.bd-room article').count()
    back()
    submit('测试 3')
    pg.wait_for_function('sent.length===1')
    assert not pg.evaluate("JSON.stringify(sent.at(-1)).includes('蓝卡专属测试')")
    submit('/记忆')
    pg.click('[data-buddy=choose]')
    pg.click('[data-chpick=puse][data-chpv=guide_deepseek]')
    pg.click('[data-chpick=pmemory]')
    pg.click('[data-buddy=del0]')
    pg.click('#bdYes')
    assert not pg.locator('.bd-room article').count()
    assert not errors, errors
    pg.close()
    print('Voice preset, scoped memory, recall/deletion/reload, pet controls and isolation OK')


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
                assert pg.is_visible('.mine-identity') and pg.is_visible('#mineUsage')
                assert not pg.locator('#add,#mineAlert,[data-acct]').count()
        assert pg.is_visible('.ld-router-screen') and pg.is_visible('[data-useg]')
        pg.click('[data-useg=quota]')
        assert pg.is_visible('.ld-quota-box [data-add-quota]') and pg.is_visible('.ld-quota-box #mineAlert')
        assert not pg.is_visible('.ch')
        pg.evaluate('AppRouter.closeAll()')
        pg.click('[data-tab=chat]')
        pg.wait_for_selector('.ch', state='visible')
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
        for(const [tab,sign] of [['mine',1],['chat',-1],['game',1],['chat',0],['rank',-1],['news',1]]) {
            find('[data-tab='+tab+']').click();
            const view=find(tab==='chat'?'.ch':'#page'), anims=view.getAnimations();
            if (find('#tabs [aria-current=page]').dataset.tab!==tab) return false;
            if (sign===0) { if (anims.length || find('#page').getAnimations().length) return false; continue; }
            const [a,...others]=anims;
            if (!a || others.length ||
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


def check_pet_hold(pg, selector):
    """Hold still, shift the pointer, and hold again. Only the middle frames may repeat."""
    pet=pg.locator(selector)
    canvas=pet if selector=='#petSprite' else pet.locator('canvas')
    bounds=pet.bounding_box()
    x,y=bounds['x']+bounds['width']/2,bounds['y']+bounds['height']/2
    pg.mouse.move(x,y)
    pg.mouse.down()
    try:
        pg.wait_for_function("""sel=>{
            const el=document.querySelector(sel),c=el.querySelector('canvas')||el;
            return c.dataset.clip==='drag'&&Number(c.dataset.frame)===67;
        }""",arg=selector)
        canvas.evaluate("""c=>{
            window.held=[Number(c.dataset.frame)];
            window.frameWatch=new MutationObserver(()=>held.push(Number(c.dataset.frame)));
            frameWatch.observe(c,{attributes:true,attributeFilter:['data-frame']});
        }""")
        pg.wait_for_timeout(1100)
        pg.mouse.move(x-8 if x>50 else x+8,y,steps=2)
        pg.wait_for_timeout(1050)
        frames=pg.evaluate('frameWatch.disconnect(); held')
        assert set(frames)=={67,68,69} and frames.count(67)>=2, (selector,frames)
        assert canvas.get_attribute('data-clip')=='drag'
    finally:
        pg.mouse.up()
    pg.wait_for_function("""sel=>{
        const el=document.querySelector(sel);
        return (el.querySelector('canvas')||el).dataset.clip!=='drag'&&!el.dataset.flight;
    }""",arg=selector)
    print('Continuous hold and release OK',selector,canvas.get_attribute('data-skin'))


def check_pet_throw(pg, selector):
    pet=pg.locator(selector)
    pg.emulate_media(reduced_motion='no-preference')
    pg.wait_for_timeout(80)
    check_pet_hold(pg,selector)
    def throw():
        r=pet.bounding_box()
        x,y=r['x']+r['width']/2,r['y']+r['height']/2
        pg.mouse.move(x,y)
        pg.mouse.down()
        pg.mouse.move(x-25,y-215,steps=2)
        pg.mouse.up()
        pg.wait_for_function("sel=>document.querySelector(sel).dataset.flight==='outside'",arg=selector)
        assert pet.evaluate("e=>getComputedStyle(e).visibility==='hidden' && e.getBoundingClientRect().bottom<15")
    throw()
    pg.wait_for_function("sel=>document.querySelector(sel).dataset.flight==='fall'",arg=selector)
    pg.wait_for_function("sel=>document.querySelector(sel).dataset.flight==='bounce'",arg=selector)
    pg.wait_for_function("sel=>!document.querySelector(sel).dataset.flight",arg=selector)
    r=pet.bounding_box()
    assert r and r['y']>pg.viewport_size['height']/2 and r['x']>=-1
    # A pause before release should discard earlier momentum.
    pg.mouse.move(r['x']+r['width']/2,r['y']+r['height']/2)
    pg.mouse.down()
    pg.mouse.move(170,345)
    pg.wait_for_timeout(160)
    pg.mouse.up()
    pg.wait_for_timeout(80)
    assert not pet.get_attribute('data-flight')
    assert abs(pet.bounding_box()['y']+r['height']/2-345)<2
    throw()
    pg.evaluate("document.querySelector('#dlg').hidden=false")
    pg.wait_for_function("sel=>!document.querySelector(sel).dataset.flight",arg=selector)
    pg.evaluate("document.querySelector('#dlg').hidden=true")
    pet.wait_for(state='visible')
    assert pet.bounding_box()['y']>=0
    pg.emulate_media(reduced_motion='reduce')


def check_app_plugins(browser):
    import json
    catalog = json.loads((WEB/'seed/app-plugins.json').read_text('utf-8'))
    legacy = json.loads((WEB/'seed/app-plugin-legacy.json').read_text('utf-8'))
    for mod_id, mod in catalog.items():
        assert mod == json.loads((WEB.parent/'plugins'/mod_id/'mod.json').read_text('utf-8'))

    pg=browser.new_page(viewport={'width':320,'height':675},is_mobile=True,has_touch=True,reduced_motion='reduce')
    pg.set_default_timeout(6000)
    pg.set_default_navigation_timeout(30000)
    errors=[]
    pg.on('pageerror',lambda e:errors.append(str(e)))
    pg.route('**/*',local_only)
    pg.add_init_script(SHIM+";Native.info=()=>JSON.stringify({version:'1.1.8'});")
    pg.goto('https://app.test/web/index.html',wait_until='networkidle')
    pg.click('[data-tab=chat]')
    pg.click('.ch-launch [data-worktab=plugins]')
    pg.click('[data-scope=app]')
    assert pg.locator('.ws-entry').count()==5
    for mod_id in catalog:
        pg.click('[data-dl="'+mod_id+'"]')
    assert pg.evaluate("""!requests.some(url=>url.endsWith('/mod.json')) &&
        Mods.enabledId==='rose-ink' && Mods.effectId==='hall-podium' &&
        Mods.petId==='desktop-pet' && Mods.backgroundId==='palace'""")
    pg.click('[data-switch=ocean-blue]')
    pg.click('.ch-page-back')
    pg.click('[data-tab=rank]')
    pg.wait_for_selector('#petSprite')
    pg.click('#petSprite')
    assert pg.evaluate("Pet.state()==='surprised'")
    pet=pg.locator('#petSprite')
    first=pet.get_attribute('data-clip')
    pg.tap('#petSprite')
    assert first!=pet.get_attribute('data-clip') and pet.get_attribute('data-reaction')
    bounds=pet.bounding_box()
    pg.mouse.move(bounds['x']+48,bounds['y']+48)
    pg.mouse.down()
    pg.wait_for_function("Pet.state()==='drag'")
    pg.mouse.move(95,235)
    pg.mouse.up()
    assert abs(pet.bounding_box()['x']-47)<2 and pg.evaluate("Pet.state()==='idle'")
    check_pet_throw(pg,'#petSprite')
    pg.evaluate("document.querySelector('#dlg').hidden=false")
    pg.wait_for_selector('#petSprite',state='hidden')
    pg.evaluate("document.querySelector('#dlg').hidden=true")
    pg.wait_for_selector('#petSprite')
    assert pg.evaluate("""document.querySelector('.pod-1') &&
        getComputedStyle(document.querySelector('.pod-1')).backgroundImage.includes('gradient') &&
        getComputedStyle(document.documentElement).getPropertyValue('--zhu').trim()==='#006884'""")
    pg.evaluate("document.documentElement.dataset.theme='dark';Core.emit('theme')")
    assert pg.evaluate("""document.querySelector('#bgLayer').style.backgroundImage.includes('bg-dark') &&
        getComputedStyle(document.documentElement).getPropertyValue('--zhu').trim()==='#57D4EB'""")
    pg.focus('#q')
    pg.wait_for_selector('#petSprite',state='hidden')
    pg.click('[data-tab=game]')
    assert not pg.is_visible('#petSprite')
    pg.click('[data-tab=chat]')
    pg.fill('.ch-input textarea','/插件')
    pg.click('.ch-action')
    pg.click('.wk-shop [data-scope=app]')
    pg.click('.wk-shop [data-seg=installed]')
    assert pg.locator('.wk-shop .ws-entry').count()==5
    pg.click('.wk-shop [data-switch=hall-podium]')
    assert pg.evaluate("!Mods.effectId && !document.body.classList.contains('pod-gold')")
    assert pg.evaluate("""async () => {
        const old=Core.net,entry={id:'remote-test',version:'1.0.0',path:'remote/mod.json'};
        Core.net=async()=>({status:200,body:JSON.stringify({...Mods.get('ocean-blue'),version:'3.0.0'})});
        const result=await Workshop.install(entry);
        Core.net=old;
        return !result.ok && Mods.get('ocean-blue').version==='1.1.0';
    }""")

    # Recreate a 1.1.3 profile with retired ids, an unmodified theme, an edited
    # theme, a disabled effect and an incompatible third-party plugin.
    old={m['id']:m for m in reversed(legacy)}
    old['rose-ink']['light']['--zhu']='#FF0099'
    source=[old[k] for k in ('ocean-blue','rose-ink','day-hall','night-hall','blue-fish','hall-podium')]
    source.append(dict(old['rose-ink'],id='expired',maxApp='1.1.7'))
    pg.evaluate("""list=>{
        Core.store.set('mods.json',{list,enabled:'ocean-blue',effect:null,pet:'blue-fish',background:'night-hall'});
        Core.store.set('workshop.json',{list:list.map(m=>({...m,path:'plugins/'+m.id+'/mod.json'}))});
    }""",source)
    for _ in range(2):
        pg.reload(wait_until='networkidle')
        assert pg.evaluate("""Mods.list().length===6 && Mods.enabledId==='ocean-blue' &&
            Mods.get('ocean-blue').version==='1.1.0' && Mods.get('rose-ink').light['--zhu']==='#FF0099' &&
            Mods.get('rose-ink').version==='1.0.0' && Mods.petId==='desktop-pet' &&
            Mods.backgroundId==='palace' && !Mods.effectId && !Mods.enable('expired') &&
            !Workshop.cached().some(m=>m.id==='day-hall') &&
            Workshop.cached().find(m=>m.id==='ocean-blue').version==='1.1.0'""")
    assert pg.evaluate("""async () => {
        const list=await Community.refresh();
        for (const id of ['cm-ink-night','cm-brass-rank','cm-token-ruler']) {
            const result=await Community.install(list.find(e=>e.id===id));
            if (!result.ok) return false;
        }
        Mods.enableEffect('cm-brass-rank');
        const medals=[...document.querySelectorAll('.row.pod .seal')];
        if (medals.length!==3 || !medals.every(e=>
            getComputedStyle(e).backgroundImage.includes('medal-bronze')))return false;
        Mods.enable('cm-token-ruler');
        const bar=document.createElement('div');
        bar.className='wk-bars';
        document.body.append(bar);
        const lines=getComputedStyle(bar).backgroundImage.includes('repeating-linear-gradient');
        bar.remove();
        Mods.enable('ocean-blue');
        return lines;
    }""")
    pg.evaluate("Core.store.set('companion.json',{'card:':{pet:true}})")
    pg.reload(wait_until='networkidle')
    pg.wait_for_selector('#buddyPet')
    assert not pg.is_visible('#petSprite')
    check_pet_throw(pg,'#buddyPet')
    pg.evaluate("Mods.remove('desktop-pet'); Mods.remove('palace'); Mods.remove('ocean-blue')")
    assert pg.evaluate("!document.querySelector('#petSprite,#bgLayer') && !Mods.enabledId")
    assert not errors,errors
    pg.close()
    print('Official App plugin upgrade, offline install, two entry points and stacking OK')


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
       const v=name==='plugin_invoke'?{text:'整理结果 '+a.text}:name==='pluginActions'?entries.filter(p=>p.enabled).map(p=>({pkg:p.name,label:'整理文字',key:'demo:clean',rev:'1'})):
            name==='pc_send'?{job:'dev1'}:name==='pc_status'?{state:'已完成',done:true,text:'任务回复'}:entries
       setTimeout(()=>__workResult(id,{value:v}),10)
     }
     window.confirm=()=>true
    }""")
    pg.click('[data-tab=chat]')
    pg.click('.ch-launch [data-worktab=plugins]')
    pg.wait_for_selector('[data-scope=app]')
    pg.click('[data-quick=table]')
    pg.click('[data-ws-example]')
    pg.click('[data-ws-run-go]')
    assert '| --- |' in pg.inner_text('.ws-run-pre')
    pg.fill('#wsRunInput','A,B\n"Hello, world","A|B"')
    assert not pg.is_visible('.ws-run-result')
    pg.click('[data-ws-run-go]')
    assert 'Hello, world | A\\|B' in pg.inner_text('.ws-run-pre')
    pg.fill('#wsRunInput','a,b\nc')
    pg.click('[data-ws-run-go]')
    assert pg.is_visible('.ws-run-status.is-error') and not pg.is_visible('.ws-run-result')
    pg.click('[data-ws-run-cancel]')
    pg.click('[data-quick=clean]')
    pg.fill('#wsRunInput',' beta\nalpha\n\nbeta ')
    pg.click('[data-ws-run-go]')
    assert pg.inner_text('.ws-run-pre')=='beta\nalpha'
    pg.click('[data-ws-run-cancel]')
    pg.click('[data-quick=time]')
    pg.fill('#wsRunInput','1704067200')
    pg.click('[data-ws-run-go]')
    assert '2024-01-01T00:00:00.000Z' in pg.inner_text('.ws-run-pre')
    pg.click('[data-ws-run-cancel]')
    assert not pg.evaluate("ops.some(o=>['setup','pluginsStart','plugin_invoke'].includes(o[0]))")
    pg.click('[data-scope=app]')
    pg.click('[data-seg=community]')
    pg.wait_for_selector('[data-cdetail]')
    assert pg.locator('#cmBody .ws-entry').count()>=3
    pg.click('[data-cdl=cm-brass-rank]')
    pg.wait_for_selector('[data-switch=cm-brass-rank][aria-pressed=true]')
    pg.click('[data-switch=cm-brass-rank]')
    pg.wait_for_selector('[data-switch=cm-brass-rank][aria-pressed=false]')
    assert pg.evaluate("Mods.effectId!=='cm-brass-rank'")
    pg.click('[data-seg=list]')
    pg.evaluate("Workshop.cached=()=>[{id:'unknown',category:'custom',name:'test',version:'1.0.0'}]")
    pg.fill('#appQuery','empty-filter-42')
    pg.click('[data-cat=other]')
    assert '没有匹配' in pg.inner_text('#appResults')
    pg.fill('#appQuery','')
    assert pg.locator('[data-detail=unknown]').count()==1
    pg.click('[data-seg=installed]')
    pg.click('[data-scope=work]')
    pg.click('[data-plugin-op=local]')
    pg.click('#okDo')
    pg.wait_for_selector('[data-ws-run]')
    pg.click('[data-scope=work]')
    pg.click('[data-wfilter=all]')
    pg.click('[data-wcat=creative]')
    pg.fill('.ws-query','AnySearch')
    assert pg.locator('.ws-blank').count()==1
    pg.click('[data-wcat=search]')
    assert pg.locator('.ws-package').count()==1
    pg.locator('[data-plugin-op=install]').first.click()
    pg.click('#okDo')
    pg.wait_for_selector('[data-plugin-op=enable]')
    pg.click('[data-plugin-op=enable]')
    pg.click('#okDo')
    pg.wait_for_selector('[data-plugin-op=disable]')
    pg.click('[data-plugin-op=disable]')
    pg.wait_for_selector('[data-plugin-op=enable]')
    pg.click('[data-plugin-op=remove]')
    pg.click('#okDo')
    pg.wait_for_function('entries.length===1')
    pg.click('[data-clearfilters]')
    pg.evaluate("entries.push({name:'unclassified',enabled:false,removable:true})")
    pg.click('[data-wservice]')
    pg.click('[data-plugin-op=refresh]')
    pg.click('[data-wfilter=installed]')
    pg.click('[data-wcat=other]')
    pg.wait_for_selector('.ws-package:has-text("unclassified")')
    pg.click('[data-wservice]')
    pg.click('[data-plugin-op=stop]')
    pg.click('#okDo')
    pg.wait_for_selector('[data-wfilter=all][aria-pressed=true]')
    pg.click('[data-wservice]')
    pg.click('[data-plugin-op=start]')
    pg.wait_for_selector('[data-wservice][aria-expanded=false]')
    pg.click('[data-wservice]')
    pg.wait_for_selector('[data-plugin-op=stop]')
    pg.click('.ch-page-back')
    pg.click('.ch-top [data-chact=workspace]')
    pg.click('[data-work=workshop]')
    pg.wait_for_selector('.wk-shop .ws-query')
    assert not pg.input_value('.ch-input textarea')
    pg.evaluate('window.__onBack()')
    pg.fill('.ch-input textarea','/插件')
    pg.click('.ch-action')
    pg.wait_for_selector('.wk-shop .ws-query')
    pg.click('.wk-shop [data-wfilter=installed]')
    pg.click('.wk-shop [data-ws-run]')
    pg.fill('#wsRunInput','ABC')
    pg.click('[data-ws-run-go]')
    pg.click('[data-ws-run-insert]')
    assert pg.input_value('.ch-input textarea')=='整理结果 ABC'
    assert pg.evaluate("ops.filter(o=>o[0]==='plugin_invoke').length===1")
    pg.fill('.ch-input textarea','/电脑 计算一个结果')
    pg.click('.ch-action')
    pg.locator('.ld-ok').click()
    pg.wait_for_selector('.wk-computer pre')
    assert pg.locator('.wk-computer pre').inner_text()=='任务回复'
    assert pg.evaluate("ops.filter(o=>o[0]==='pc_send').length===1")
    pg.evaluate("""() => {
      live=false;
      Native.workState=()=>JSON.stringify({ready:true,bundled:true,plugins:live,
        phase:live?'':'正在启动本机 DSH 引擎'});
      Workbench.restoreInventory();
    }""")
    pg.click('.ch-top [data-chact=workspace]')
    pg.click('[data-work=workshop]')
    pg.wait_for_selector('.ws-state:has-text("启动")')
    assert not pg.locator('[data-plugin-op=local]').count()
    pg.fill('.wk-shop .ws-query','灵搭')
    pg.evaluate("live=true")
    pg.wait_for_selector('.wk-shop [data-ws-run]')
    assert pg.input_value('.wk-shop .ws-query')=='灵搭'
    assert pg.evaluate("ops.filter(o=>o[0]==='textPlugin').length===1")
    pg.close()
    print('Workshop, plugin install/enable/disable/remove, computer direct command OK')


def check_preferences(browser):
    for trial in (False,True):
        pg=new_scene(browser,trial)
        errors=[]
        pg.on('pageerror',lambda e:errors.append(str(e)))
        def prefs():
            pg.click('[data-tab=mine]')
            pg.wait_for_selector('#minePrice')
        themes={'auto':'跟随系统','dark':'深色','light':'浅色'}
        def choose(key,value):
            if key=='th':
                pg.click('#mineTheme')
                pg.locator('.ld-sheet').get_by_text(themes[value],exact=True).click()
                pg.wait_for_selector('.lopt-label',state='hidden')
                return
            if key in ('cur', 'bl'):
                pg.click('#minePrice')
                pg.click('#pf_'+key+' [data-pv="'+value+'"]')
                pg.click('#sheet #cl')
                pg.wait_for_selector('#sheet',state='hidden')
                return
            assert key=='dr'
            pg.click('#mAa')
            pg.click('#pf_dr')
            pg.click('#dlg [data-pv="'+value+'"]')
            pg.wait_for_selector('#dlg',state='hidden')
            pg.click('[data-mine-back]')
        def check_state(cur,theme,night=False):
            assert ('美元 $' if cur=='USD' else '人民币 ¥') in pg.inner_text('#minePriceVal')
            assert pg.inner_text('#mineThemeVal')==themes[theme]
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
            prefs()
            check_state(cur,theme)
            pg.reload(wait_until='networkidle')
            prefs()
            check_state(cur,theme)
            prices(cur)
        prefs()
        choose('bl','5')
        assert '5 : 1' in pg.inner_text('#minePriceVal')
        pg.click('[data-tab=rank]')
        pg.click('[data-rm=llm]')
        pg.click('#fBtn')
        pg.click('#dlg [data-tier=all]')
        pg.click('#fCl')
        prefs()
        choose('dr','mirror')
        assert pg.evaluate("Core.settings.blend===5 && Core.settings.rankFilters.llm.tier==='all' && Core.settings.dataRoute==='mirror'")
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
    pg.evaluate('window.__onBack()')
    pg.click('[data-chact=workspace]')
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


def check_library_swipes(browser):
    pg=browser.new_page(viewport={'width':390,'height':879},is_mobile=True,has_touch=True)
    pg.route('**/*',local_only)
    pg.add_init_script(SHIM)
    pg.goto('https://app.test/web/index.html',wait_until='networkidle')
    pg.click('[data-tab=game]')
    pg.wait_for_selector('.lib-cover[aria-current=true]')
    # Simulate a WebView which drops unsupported :has() selectors.
    pg.evaluate("""()=>{
        for(const sheet of document.styleSheets)if(sheet.href?.endsWith('library.css')){
            for(let i=sheet.cssRules.length-1;i>=0;i--)
                if(sheet.cssRules[i].selectorText?.includes(':has('))sheet.deleteRule(i);
        }
        window.historyOfCovers=[];
        const start=document.querySelector('[data-start]');
        new MutationObserver(()=>historyOfCovers.push(start.textContent))
          .observe(start,{childList:true});
    }""")
    def aligned(name):
        pg.wait_for_function("""name=>{
            let b=document.querySelector('.lib-cover[aria-current=true]'),t=b.parentNode;
            return b.dataset.launch===name &&
              Math.abs(t.scrollLeft+t.clientWidth/2-b.offsetLeft-b.offsetWidth/2)<2;
        }""",arg=name,timeout=3500)
    for width,height in [(320,568),(360,800),(432,960),(820,1180),(390,879)]:
        pg.set_viewport_size({'width':width,'height':height})
        assert pg.evaluate("""()=>{
            const hall=document.querySelector('.lib-hall'),page=hall.parentNode;
            return getComputedStyle(hall.querySelector('.lib-cover')).scrollSnapStop==='always' &&
              getComputedStyle(page).paddingBottom==='0px' &&
              getComputedStyle(page).backgroundColor==='rgb(16, 21, 38)' &&
              hall.getBoundingClientRect().bottom>=document.getElementById('tabs').getBoundingClientRect().top-1 &&
              page.scrollWidth<=page.clientWidth;
        }"""),(width,height)
    pg.click('[data-move="1"]')
    aligned('pack')
    assert pg.evaluate('historyOfCovers.join()')=='进入抽卡'
    touch=pg.context.new_cdp_session(pg)
    for direction,game,title in [(1,'tycoon','进入商业街'),(-1,'pack','进入抽卡')]:
        pg.evaluate('historyOfCovers.length=0')
        for i in range(17):
            touch.send('Input.dispatchTouchEvent',{'type':'touchMove' if i else 'touchStart',
                'touchPoints':[{'x':195+direction*(144-i*18),'y':210+5*i}]})
            pg.wait_for_timeout(22)
        touch.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
        aligned(game)
        assert pg.evaluate('historyOfCovers.join()')==title
        assert not pg.locator('#pullBar').count()
    pg.set_viewport_size({'width':360,'height':704})
    aligned('pack')
    pg.click('[data-tab=mine]')
    assert not pg.locator('#page.game-library').count()
    pg.close()
    print('Game hall on legacy WebView, 5 sizes, arrows, both touch directions, resize and exit OK')


def check_web_games(browser):
    entries = json.loads((WEB / 'seed/web-games.json').read_text(encoding='utf-8'))[::-1]
    ids = [g['id'] for g in entries]
    assert ids[0] == 'fiftieth-floor' and len(set(ids)) == len(ids) == 10
    assert not set(ids).intersection({'ojigi-hanko', 'grandpa-gp', 'typo-swipe'})
    pg = new_scene(browser)
    errors, remote = [], []
    # No network is required by the test. Fail the last poster once, then recover.
    posters = ['https://tesaguridesu.com/games/'+i+'/media/'+i+
               ('-grid-zh-Hans-v2.jpg' if i == 'tissue-rush' else '-list-zh-Hans-v1.jpg') for i in ids]
    def poster(route):
        req = route.request
        assert req.resource_type == 'image' and req.url in posters and 'referer' not in req.headers
        if req.url == posters[-1] and remote.count(req.url) == 1:
            route.abort()
        else:
            route.fulfill(path=WEB / 'assets/lingda.svg', content_type='image/svg+xml')
    pg.route('https://tesaguridesu.com/**', poster)
    pg.on('pageerror', lambda exc: errors.append(str(exc)))
    pg.on('request', lambda req: remote.append(req.url) if 'tesaguridesu.com' in req.url else None)
    pg.evaluate("""() => {
        window.openedGames = [];
        Native.openWebGame = (id, compatibility) => {openedGames.push([id, compatibility]);return true};
        Native.openUrl = () => {throw Error('External browser')};
    }""")
    pg.tap('[data-tab=game]')
    pg.tap('[data-move="1"]')
    pg.wait_for_selector('[data-launch=pack][aria-current=true]')
    assert not remote
    pg.tap('[data-shelf=web]')
    assert not pg.is_visible('.lib-track') and not pg.is_visible('.lib-actions')
    assert pg.inner_text('.lib-hall header em') == '10 款'
    assert not set(ids).intersection(pg.evaluate('GameLibrary.ids'))
    assert pg.locator('[data-web-game] b').all_text_contents() == [g['name'] for g in entries]
    assert pg.locator('[data-web-game] img').evaluate_all('images=>images.map(i=>i.src)') == posters
    failed = pg.locator('[data-web-game=tissue-rush]')
    failed.locator('.lib-web-art.failed').wait_for()
    assert failed.is_enabled() and failed.locator('img').evaluate("img=>getComputedStyle(img).visibility==='hidden'")
    # Reproduce the missing WebAssembly exception API on Android WebView 91.
    pg.evaluate("() => {window.savedTag = WebAssembly.Tag; WebAssembly.Tag = undefined}")
    failed.tap()
    assert pg.evaluate('openedGames.pop()') == ['tissue-rush', True]
    pg.evaluate("() => {WebAssembly.Tag = window.savedTag; delete window.savedTag}")
    pg.evaluate("window.dispatchEvent(new Event('online'))")
    pg.wait_for_function("""Array.from(document.querySelectorAll('[data-web-game] img'))
        .every(img=>img.naturalWidth>0 && img.naturalHeight>0)""")
    assert not pg.locator('.lib-web-art.failed').count()
    for width, height in [(320,568), (535,740), (720,360), (820,1180), (390,844)]:
        pg.set_viewport_size({'width': width, 'height': height})
        assert pg.evaluate("""() => {
            const page = document.querySelector('#page');
            return page.clientWidth === page.scrollWidth &&
              Array.from(page.querySelectorAll('[data-web-game] b')).every(b=>b.getClientRects().length===1) &&
              Array.from(page.querySelectorAll('[data-web-game] img')).every(i=>
                i.clientWidth===i.clientHeight && i.clientWidth>0 && getComputedStyle(i).objectFit==='contain'
                && i.getBoundingClientRect().bottom<=i.closest('button').querySelector('b').getBoundingClientRect().top)
        }"""), width
    for card in pg.locator('[data-web-game]').all():
        card.tap()
    assert pg.evaluate('openedGames') == [[i, False] for i in ids]
    # Returning from the player must leave the same part of the grid visible.
    top = pg.evaluate("document.querySelector('#page').scrollTop")
    pg.evaluate("window.__onResume && window.__onResume()")
    assert top > 0 and pg.evaluate("document.querySelector('#page').scrollTop") == top
    pg.evaluate("() => { Native.openWebGame = () => false; }")
    pg.tap('[data-web-game=tissue-rush]')
    assert '无法打开网页游戏' in pg.inner_text('#toast')
    assert pg.evaluate('window.__onBack()')
    assert pg.is_visible('[data-launch=pack][aria-current=true]')
    assert not pg.is_visible('.lib-web')
    assert not errors and sorted(remote) == sorted(posters+[posters[-1]]), (errors, remote)
    pg.close()
    print('Official web game posters, offline fallback, retry, dispatch, layout and return OK')


def check_neon_tide(browser):
    pg = new_scene(browser)
    errors = []
    pg.on('pageerror', lambda exc: errors.append(str(exc)))
    pg.tap('[data-tab=game]')
    card = pg.locator('[data-launch=neon-tide][aria-current=true]')
    card.wait_for()
    assert pg.inner_text('.lib-hall header em').replace(' ', '') == '01/05'
    assert pg.locator('.lib-dots i').first.evaluate("el=>el.classList.contains('active')")
    assert pg.is_hidden('.lib-friend') and pg.inner_text('[data-start]') == '进入潮汐航线'
    assert card.locator('b').all_text_contents() == ['潮汐航线']
    assert card.locator('img').evaluate("img=>img.naturalWidth>0 && img.naturalWidth*5===img.naturalHeight*4")
    pg.evaluate("""() => {
        window.starts=0;
        Native.openNeonTide=()=>{starts++;return true};
    }""")
    card.tap()
    pg.tap('[data-start]')
    assert pg.evaluate('starts') == 2 and card.is_visible()
    pg.evaluate('Native.openNeonTide=()=>false')
    pg.tap('[data-start]')
    assert '无法启动潮汐航线' in pg.inner_text('#toast') and card.is_visible()
    # An older app shell must never navigate the main WebView into game code.
    pg.evaluate("""() => {
        delete Native.openNeonTide;
        Native.info=()=>JSON.stringify({packageName:'app.modelhub'});
    }""")
    card.tap()
    assert '版本' in pg.inner_text('#toast') and card.is_visible()
    # A browser preview can follow the packaged relative URL without the Android bridge.
    pg.evaluate("Native.info=()=>'{}'")
    url = 'https://app.test/web/assets/neon-tide/index.html'
    pg.route(url, lambda route: route.fulfill(content_type='text/html', body='<title>Neon Tide</title>'))
    pg.tap('[data-start]')
    pg.wait_for_url(url)
    assert pg.title() == 'Neon Tide' and not errors, errors
    pg.close()
    print('Neon Tide offline cover, native handoff, old-shell guard and browser fallback OK')


def check_library(browser):
    pg=new_scene(browser)
    pg.set_viewport_size({'width':320,'height':650})
    pg.click('[data-tab=game]')
    assert pg.inner_text('[data-tab=game]')=='游戏'
    pg.wait_for_function("Array.from(document.querySelectorAll('.lib-cover img')).every(img=>img.naturalWidth)")
    assert pg.locator('.lib-cover').count()==5
    assert pg.evaluate("GameLibrary.ids.join(',')==='neon-tide,pack,tycoon,brawl,duel' && !window.Fish && !window.GamePacks.fish")
    assert pg.locator('.lib-cover b').all_text_contents()==['潮汐航线','星海典藏','星樱商业街','电子斗蛐蛐','模型对决']
    assert pg.evaluate("document.documentElement.scrollWidth<=innerWidth && getComputedStyle(document.querySelector('.lib-cover')).animationName==='none'")
    for name in ['抽卡','商业街','电子斗蛐蛐','对决','潮汐航线']:
        pg.click('[data-move="1"]')
        pg.wait_for_timeout(100)
        assert pg.inner_text('[data-start]')=='进入'+name
    for k in ['pack','book','ach','reward']:
        pg.click('[data-launch='+k+']')
        if k=='ach':
            pg.wait_for_selector('.rc-dialog .rc-entry')
            assert pg.locator('[data-app-game]').count()==pg.evaluate('GameTrophies.games.length')
        elif k=='book':
            pg.wait_for_selector('.gp-album-nav [data-book-back][aria-label="返回游戏"]')
            assert not pg.locator('.gp-sections').count()
        else:
            pg.wait_for_selector('[data-seg='+k+'].on')
        if k=='pack':
            assert pg.locator('.gp-sections [data-seg]').count()==3
            assert not pg.locator('[data-seg=book]').count()
            entry=pg.locator('.gp-shelf-row [data-open-book]')
            rect=entry.bounding_box()
            assert rect['x']>160 and rect['y']>325
            for use_system in (True,False):
                entry.click()
                pg.wait_for_selector('.gp-album-nav [data-book-back][aria-label="返回抽卡"]')
                assert not pg.locator('.gp-sections,#gpPack,#page.noscroll').count()
                assert pg.locator('#tabs [data-tab=game].on').count()
                if use_system: assert pg.evaluate('window.__onBack()')
                else: pg.click('[data-book-back]')
                pg.wait_for_selector('#page.noscroll #gpPack')
                assert pg.locator('[data-seg=pack].on').count()
        if k=='book' and 'covers/last-token.jpg' not in GAME_FILES:
            assert pg.is_visible('.gp-book-classic') and pg.inner_text('.gp-book-hd b')=='0'
        elif k=='book':
            pg.wait_for_function("document.querySelector('.gp-book-hd img')?.naturalWidth===2880")
            assert pg.inner_text('.gp-book-hd b')=='0'
            assert pg.evaluate("""()=>{
                const r=document.querySelector('.gp-book-hd img').getBoundingClientRect()
                return Math.abs(r.width-2*r.height)<1 &&
                    document.querySelector('.gp').getBoundingClientRect().bottom>=
                    document.querySelector('#tabs').getBoundingClientRect().top-1
            }""")
            pg.click('.gp-book-hd img')
            pg.wait_for_selector('.ld-photo.ld-loaded')
            pg.click('.ld-plus')
            assert pg.inner_text('.ld-fit')!='100%'
            assert pg.evaluate('window.__onBack()')
            assert not pg.locator('.ld-photo').count()
            assert pg.inner_text('.gp-book-hd b')=='0'
        if k=='pack': assert pg.evaluate('window.__onBack()')
        else: pg.evaluate('window.__onBack()')
        pg.wait_for_selector('.lib-hall')
        assert not pg.locator('#page.game-cards').count()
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
    for theme in ('dark','light'):
        pg.evaluate("theme=>document.documentElement.dataset.theme=theme",theme)
        assert pg.evaluate("""()=>{
            const el=document.querySelector('.gp-chip[data-bf=ALL][aria-pressed=true]')
            const style=getComputedStyle(el)
            const luma=s=>s.match(/[0-9]+/g).slice(0,3).map(Number).reduce((a,c,i)=>
                a+[.2126,.7152,.0722][i]*(c<=10?c/3294.6:((c/255+.055)/1.055)**2.4),0)
            const a=luma(style.color),b=luma(style.backgroundColor)
            return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5
        }""")
    pg.click('[data-book-back]')
    pg.wait_for_selector('.lib-hall')
    pg.close()
    print('Game library, covers, legacy inventory, navigation and back OK')


def check_friend_entry(browser):
    for game, entry, title in [('brawl','[data-bf=friends]','电子斗蛐蛐'),('duel','[data-dl=friends]','模型对决')]:
        pg = new_scene(browser)
        pg.set_viewport_size({'width':320, 'height':568})
        pg.tap('[data-tab=game]')
        assert pg.is_hidden('.lib-friend') and not pg.locator('.lib-room-pilot').count()
        for _ in range(pg.evaluate('GameLibrary.ids').index(game)):
            pg.tap('[data-move="1"]')
        pg.wait_for_selector('[data-launch='+game+'][aria-current=true]')
        pg.tap('.lib-friend')
        assert title in pg.inner_text('.friend-room h2')
        assert pg.evaluate('window.__onBack()')
        pg.tap('[data-start]')
        if game == 'brawl':
            assert pg.is_disabled('[data-bf=single]')
        assert pg.inner_text(entry) == '好友排位'
        pg.tap(entry)
        panel = pg.locator('.friend-room')
        assert title in panel.inner_text() and '我的 → 检查更新' in panel.inner_text()
        assert not panel.locator('input').count()
        assert pg.evaluate('window.__onBack()') and pg.is_visible(entry)
        pg.evaluate("() => {Object.assign(Native,{accountConfigured:()=>true,roomSession:()=>''})}")
        pg.tap(entry)
        assert '登录 / 注册' in panel.inner_text()
        panel.locator('header button').tap()
        pg.evaluate("""() => {
            window.joins=[];
            Object.assign(Native, {
              roomSession:()=>'fixture',accountSaved:()=>true,
              accountRequest:(id,op,raw)=>{
                const r=JSON.parse(raw);
                if(r.op==='join'){
                  joins.push([r.game,r.code]);
                  __accountDone(id,JSON.stringify({ok:false,error:'room_unavailable'}));
                  return true;
                }
                const rank={rating:1000,position:0,wins:0,losses:0,draws:0};
                const room={...r,rank,rooms:[],friends:[],incoming:[],outgoing:[]};
                __accountDone(id,JSON.stringify({ok:true,room}));
                return true;
              }
            });
        }""")
        if game == 'duel':
            pg.set_viewport_size({'width':770, 'height':360})
        pg.tap(entry)
        assert panel.locator('[data-queue]').is_visible()
        field=panel.locator('.friend-join input')
        assert field.get_attribute('maxlength') == '6' and field.get_attribute('inputmode') == 'numeric'
        field.tap()
        if game == 'duel':
            # The immersive WebView may keep its full height under the keyboard.
            assert panel.locator('[type=submit]').bounding_box()['y'] < 90
        field.fill('12a')
        assert field.input_value() == '12'
        panel.locator('[type=submit]').tap()
        panel.get_by_text('请输入 6 位数字房间号',exact=True).wait_for()
        assert pg.evaluate('joins') == []
        field.fill('123456')
        panel.locator('[type=submit]').tap()
        panel.get_by_text('房间已过期或不存在',exact=False).wait_for()
        assert pg.evaluate('joins') == [[game,'123456']]
        assert pg.evaluate('window.__onBack()') and pg.is_visible(entry)
        pg.close()
    print('Friend entry, offline/login guidance, game binding and back OK')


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
            check_phone_scenes(chromium)
            check_phone_controls(chromium)
            check_model_guide(chromium)
            check_update_channels(chromium)
            check_companion(chromium)
            check_reader(chromium)
            check_app_plugins(chromium)
            check_shop(chromium)
            check_preferences(chromium)
            check_tool_states(chromium)
            check_library_swipes(chromium)
            check_library(chromium)
            check_neon_tide(chromium)
            check_web_games(chromium)
            check_friend_entry(chromium)
            check_pack_touch(chromium)
            check_brawl(chromium)
            check_remote(chromium)
            check_public_account(chromium)
            check_work(chromium)
            check_deepseek_balance(chromium)
            check_trial(chromium)
            check_effort(chromium)
            check_creation(chromium)
            check_calls(chromium)
            check_starter(chromium)
            check_first_run(chromium)
            check_player(chromium)
            print('offline smoke OK')
        finally:
            chromium.close()
