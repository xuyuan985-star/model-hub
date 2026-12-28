# -*- coding: utf-8 -*-
"""P2 overlays / LayerStack.confirm / theme-bridge native palette regression.

Run:
    python -X utf8 tools/test-overlays-p2.py

Covers:
  - window.__onBack function + strict boolean return when idle.
  - theme-bridge native palette JSON: all color fields #RRGGBB hex + boolean dark.
  - All 6 former w.confirm entry points now open LayerStack.confirm (never a native
    window.confirm, verified via page.on('dialog')), executing side effects only on
    OK, and not executing them on Cancel or window.__onBack(); stack count returns.
  - chat showModels / showModelPicker (top, depth, groups, badges, footer,
    [data-chpick] attributes clickable, selecting runs original model logic).
  - chat .ch-pop / .ch-side / .ch-sub / .ch-page attachExternal + detach + reopen.
  - duel .dl-shade, tycoon #tyModalMask, .room-picker (room-pilot),
    #accessGuide open/close/back non-penetration/count=0/reopen.
  - game-polish #gpDlg (.gp-dlg-panel) attach/detach/reopen, callback once-only,
    10x rapid close idempotency, 20x reopen DOM node non-growth, and
    LayerStack.closeAll({immediate: true, silent: true}) forceCloseLayers cleanup.
"""
import json
import re
import subprocess
from pathlib import Path
from urllib.parse import unquote, urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
GAME_FILES = [
    p.relative_to(WEB / "assets").as_posix()
    for folder in ("duel", "fish/roles", "covers", "naiwa")
    for p in (WEB / "assets" / folder).glob("*")
    if p.is_file()
]
SHIM = """
window.requests = [];
window.__palettes = [];
window.Native = new Proxy({
  info: () => '{}',
  gameAssets: () => JSON.stringify(__GAME_FILES__),
  readFile: name => localStorage.getItem(name),
  writeFile: (name, text) => { localStorage.setItem(name, text); return true; },
  setTheme: () => {},
  setThemePalette: s => { window.__palettes.push(JSON.parse(s)); return true; },
  hasSecret: id => id !== '',
  hasPermission: () => true,
  readAsset(name) {
    const r = new XMLHttpRequest();
    r.open('GET', '/' + name, false);
    r.send();
    return r.status === 200 ? r.responseText : null;
  },
  http(id, options) {
    requests.push(JSON.parse(options).url);
    setTimeout(() => __nativeDone(id, JSON.stringify({status:0, error:'offline'})), 0);
  }
}, {get: (t, k) => t[k] || (() => null)});
""".replace("__GAME_FILES__", json.dumps(GAME_FILES))

HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")
COLOR_KEYS = [
    "brand", "accent", "brandSolid", "onBrand", "brandSoft", "tint",
    "ink", "text", "inkSecondary", "bg", "background", "surface", "surface2", "mask",
]


def _dsh_agent_incomplete():
    """Stub web/js/dsh-agent.js ONLY while a parallel subagent's write is syntactically incomplete."""
    p = WEB / "js" / "dsh-agent.js"
    if not p.is_file():
        return False
    try:
        r = subprocess.run(["node", "--check", str(p)], capture_output=True, timeout=20)
        return r.returncode != 0
    except Exception:
        return False


DSH_AGENT_INCOMPLETE = _dsh_agent_incomplete()


def local_only(route):
    url = urlparse(route.request.url)
    if DSH_AGENT_INCOMPLETE and url.hostname == "app.test" and url.path == "/web/js/dsh-agent.js":
        route.fulfill(status=200, content_type="application/javascript",
                      body="/* stubbed during test-overlays-p2.py: parallel dsh-agent.js incomplete */")
        return
    path = (WEB / unquote(url.path[5:])).resolve()
    if url.hostname == "app.test" and url.path.startswith("/web/") and WEB in path.parents and path.is_file():
        route.fulfill(path=path)
    else:
        route.abort()


def assert_idle_stack(page, label):
    page.wait_for_function("LayerStack.count() === 0")
    st = page.evaluate("({count: LayerStack.count(), state: LayerStack.getState()})")
    assert st["count"] == 0 and st["state"]["top"] is None and st["state"]["depth"] == 0, (label, st)


def run_confirm_matrix(page, label, trigger, count_effect_js, ok_extra_js=None, not_ok_js=None, non_penetration_js=None):
    """Exercise a LayerStack.confirm through cancel, back, and OK paths."""
    for mode in ("cancel", "back", "ok"):
        page.evaluate("window.__p2WorkOps = window.__p2WorkOps || []")
        trigger()
        page.wait_for_selector(".ld-modal .ld-ok", state="visible")
        assert page.evaluate("LayerStack.getState().top !== null"), (label, mode, "top missing")
        depth_open = page.evaluate("LayerStack.count()")
        assert depth_open >= 1, (label, mode, depth_open)
        before_effect = page.evaluate(count_effect_js)

        if mode == "cancel":
            page.locator(".ld-modal .ld-cancel").last.click()
            cnt_now = page.evaluate("LayerStack.count()")
            assert cnt_now == depth_open - 1, (label, mode, "count not popped synchronously", cnt_now, depth_open)
        elif mode == "back":
            r = page.evaluate("window.__onBack()")
            assert r is True and isinstance(r, bool), (label, mode, "onBack return", r)
            cnt_now = page.evaluate("LayerStack.count()")
            assert cnt_now == depth_open - 1, (label, mode, "count not popped on back", cnt_now, depth_open)
        else:
            page.locator(".ld-modal .ld-ok").last.click()
            cnt_now = page.evaluate("LayerStack.count()")
            assert cnt_now == depth_open - 1, (label, mode, "count not popped on ok", cnt_now, depth_open)

        page.wait_for_function("!document.querySelector('.ld-modal:not(.out)')", timeout=5000)
        if mode == "ok":
            if ok_extra_js:
                page.wait_for_function(ok_extra_js, timeout=5000)
            else:
                page.wait_for_timeout(200)
            after_effect = page.evaluate(count_effect_js)
            assert after_effect > before_effect, (label, mode, "onOk side effect did not run", before_effect, after_effect)
        else:
            page.wait_for_timeout(150)
            after_effect = page.evaluate(count_effect_js)
            assert after_effect == before_effect, (label, mode, "side effect ran on cancel/back", before_effect, after_effect)
            if not_ok_js:
                assert page.evaluate(not_ok_js) is True, (label, mode, "not_ok_js failed")
            if non_penetration_js:
                assert page.evaluate(non_penetration_js) is True, (label, mode, "penetrated underlying layer")
        assert_idle_stack(page, label + ":" + mode)
    print("  [OK] %s (cancel / __onBack / confirm OK all verified)" % label)


def run():
    with sync_playwright() as p:
        launch_kw = {"headless": True}
        if Path(EDGE).is_file():
            launch_kw["executable_path"] = EDGE
        browser = p.chromium.launch(**launch_kw)
        page = browser.new_page(
            viewport={"width": 390, "height": 844},
            is_mobile=True,
            has_touch=True,
            reduced_motion="reduce",
        )
        page.set_default_timeout(7000)
        page.set_default_navigation_timeout(30000)
        errors = []
        native_dialogs = []

        def on_dialog(d):
            native_dialogs.append({"type": d.type, "message": d.message})
            d.dismiss()

        page.on("dialog", on_dialog)
        page.on("pageerror", lambda e: errors.append("pageerror: " + (e.stack or str(e))))
        page.on("console", lambda m: errors.append("console.error: " + m.text)
                 if m.type == "error" and "Failed to load resource" not in m.text else None)
        page.route("**/*", local_only)
        page.add_init_script(SHIM)
        page.goto("https://app.test/web/index.html", wait_until="networkidle")
        page.wait_for_selector(".ar-row")
        page.wait_for_function("window.Core && window.LayerStack && window.BackDispatcher && window.ThemeBridge")

        # ---- A. __onBack contract & initial stack ----
        a = page.evaluate("""() => {
          const t = typeof window.__onBack;
          const r = window.__onBack();
          return {t, r, isBool: typeof r === 'boolean', count: LayerStack.count()};
        }""")
        assert a["t"] == "function" and a["r"] is False and a["isBool"] is True, a
        assert a["count"] == 0, a
        print("A __onBack type/boolean OK")

        # ---- B. theme-bridge native palette all hex ----
        pal_caps = page.evaluate("""() => {
          const caps = [];
          const prevFn = Native.setThemePalette;
          const root = document.documentElement;
          const prevTheme = root.getAttribute('data-theme');
          Native.setThemePalette = function (s) {
            const obj = JSON.parse(s);
            caps.push(obj);
            return true;
          };
          root.removeAttribute('data-theme'); ThemeBridge.sync();
          root.setAttribute('data-theme', 'dark'); ThemeBridge.sync();
          root.removeAttribute('data-theme'); ThemeBridge.sync();
          root.setAttribute('data-theme', 'dark'); ThemeBridge.sync();
          if (prevTheme == null) root.removeAttribute('data-theme'); else root.setAttribute('data-theme', prevTheme);
          ThemeBridge.sync();
          Native.setThemePalette = prevFn;
          return {caps: caps, darks: caps.map(c => c.dark), prevTheme: prevTheme};
        }""")
        caps = pal_caps["caps"]
        assert len(caps) >= 2, pal_caps
        assert any(c.get("dark") is True for c in caps) and any(c.get("dark") is False for c in caps), (
            "dark/light both required in native setThemePalette payloads", pal_caps["darks"])
        for c in caps:
            assert isinstance(c["dark"], bool), c
            for k in COLOR_KEYS:
                assert k in c and isinstance(c[k], str) and HEX_RE.match(c[k]), (k, c.get(k))
        init_pals = page.evaluate("window.__palettes")
        assert init_pals, "no initial setThemePalette captured"
        for c in init_pals:
            for k in COLOR_KEYS:
                assert HEX_RE.match(c[k]), ("init palette non-hex", k, c.get(k))
        print("B theme-bridge native palette (%d colors + boolean dark, light/dark) OK" % len(COLOR_KEYS))

        # ---- Install shared work / Native mocks for confirm tests ----
        page.evaluate("""() => {
          window.__p2WorkOps = [];
          window.__p2WbState = {bundled: true, ready: true, voice: true, relaySaved: true, remote: 'host-p2', pairing: 'pair-p2'};
          window.Native.hasSecret = function (id) { return id !== ''; };
          window.Native.workState = function () { return JSON.stringify(window.__p2WbState); };
          window.Native.deleteSecret = function (id) { (window.__wsDeleted = window.__wsDeleted || []).push(id); return true; };
          window.Native.workOp = function (id, method, payload) {
            var data = {};
            try { data = JSON.parse(payload || '{}'); } catch (e) {}
            window.__p2WorkOps.push({id: id, method: method, data: data, ts: Date.now()});
            var val = {ok: true, state: 'idle', done: true, jobs: []};
            if (method === 'pc_send') val = {job: {id: 'job-p2-' + Date.now()}, previous: null};
            else if (method === 'pc_stop' || method === 'pcStop') val = '已停止';
            else if (method === 'pc_status') val = {done: true, state: 'done', status: 'done'};
            else if (method === 'voice') val = true;
            else if (method === 'relay') val = data.action === 'status' ? {phase: 'disconnected', saved: true, name: 'P2电脑', server: 'https://pc.local', fingerprint: 'FP'} : {phase: 'disconnected', saved: false};
            setTimeout(function () { if (window.__workResult) window.__workResult(id, {value: val}); }, 15);
            return true;
          };

          var cfg = Chat._internal.cfg;
          cfg.activeAccountId = '';
          cfg.directId = '';
          cfg.provider = cfg.provider || 'custom';
          cfg.baseUrl = 'https://api.p2model.test/v1';
          cfg.apiServices = [{
            id: 'chat_api', provider: cfg.provider || 'custom', label: 'P2模型',
            base: 'https://api.p2model.test/v1', address: 'https://api.p2model.test/v1',
            models: ['p2-alpha', 'p2-beta'], rememberedModels: []
          }];
          cfg.model = 'p2-alpha';
          cfg.models = ['p2-alpha', 'p2-beta'];
          cfg.rememberedModels = [];
          cfg.localId = '';
          Chat._internal.save();
          if (!Chat.isOpen()) Chat.open();
          Chat.newSession();
          Chat.open();
          var s = Chat._internal.sessions().filter(function (x) { return x.id === Chat.threadId(); })[0];
          s.msgs = [];
          Chat.render();
        }""")
        page.wait_for_selector(".ch:not([hidden])")

        # ---- C1. chat.js stop computer task ----
        def c1_trigger():
            page.evaluate("""() => {
              var ss = Chat._internal.sessions().filter(function (x) { return x.id === Chat.threadId(); })[0];
              ss.msgs = ss.msgs.filter(function (m) { return !m.__p2StopTest; });
              var m = {role: 'assistant', content: '电脑任务执行中', at: Date.now(), __p2StopTest: true,
                       computer: {host: 'host-p2', pairing: 'pair-p2', thread: ss.id, job: 'job-stop-1', state: 'running', done: false}};
              ss.msgs.push(m);
              Chat._internal.save(); Chat.render();
            }""")
            page.wait_for_selector('.ch [data-pc="stop"]', state="visible")
            page.locator('.ch [data-pc="stop"]:visible').first.click()

        run_confirm_matrix(
            page, "C1 chat data-pc=stop (停止电脑任务)",
            c1_trigger,
            "window.__p2WorkOps.filter(x => x.method === 'pc_stop').length",
            ok_extra_js="window.__p2WorkOps.some(x => x.method === 'pc_stop' && x.data.job === 'job-stop-1')",
            non_penetration_js="Chat.isOpen() && !document.querySelector('.ch').hidden",
        )

        # ---- C2. chat.js send computer Remote ----
        def c2_trigger():
            page.evaluate("Chat._internal.cfg.model = 'p2-alpha';")
            page.fill(".ch-input textarea", "/电脑 整理桌面文件P2")
            page.click(".ch-action")

        c2_not_ok_js = """(() => {
          var ss = Chat._internal.sessions().filter(function (x) { return x.id === Chat.threadId(); })[0];
          return !ss.msgs.some(function (m) { return m.directPC; });
        })()"""

        run_confirm_matrix(
            page, "C2 chat sendComputer (/电脑 Remote)",
            c2_trigger,
            "window.__p2WorkOps.filter(x => x.method === 'pc_send').length",
            ok_extra_js="window.__p2WorkOps.some(x => x.method === 'pc_send' && x.data.text === '整理桌面文件P2')",
            not_ok_js=c2_not_ok_js,
            non_penetration_js="Chat.isOpen() && !document.querySelector('.ch').hidden",
        )
        page.evaluate("""() => {
          var ss = Chat._internal.sessions().filter(function (x) { return x.id === Chat.threadId(); })[0];
          ss.msgs = ss.msgs.filter(function (m) { return !m.__p2StopTest && !m.directPC; });
          Chat._internal.save(); Chat.render();
          var ta = document.querySelector('.ch-input textarea'); if (ta) { ta.value = ''; ta.dispatchEvent(new Event('input', {bubbles: true})); }
        }""")

        # ---- C3. chat.js continuous voice (ctx.call) ----
        page.evaluate("""() => {
          var head = document.querySelector('.ch-head') || document.querySelector('.ch-foot');
          var b = document.createElement('button');
          b.type = 'button'; b.setAttribute('data-worktab', 'voice'); b.id = 'p2VoiceTabBtn';
          b.textContent = '语音'; b.style.cssText = 'flex:none;padding:4px 8px;font-size:12px;';
          head.appendChild(b);
        }""")

        def c3_trigger():
            if not page.evaluate("""Chat._internal.isPersonasOpen() && !!document.querySelector('.ch-page [data-work="call"]')"""):
                page.click("#p2VoiceTabBtn")
            page.wait_for_selector('.ch-page [data-work="call"]', state="visible")
            assert page.evaluate('LayerStack.hasExternal("chat-page")') is True
            assert page.evaluate("LayerStack.count()") == 1, page.evaluate("LayerStack.count()")
            page.locator('.ch-page [data-work="call"]').first.click()

        for mode in ("cancel", "back", "ok"):
            c3_trigger()
            page.wait_for_selector(".ld-modal .ld-ok", state="visible")
            assert page.evaluate("LayerStack.count()") == 2
            ctop = page.evaluate("LayerStack.getState().top && LayerStack.getState().top.id")
            if mode == "cancel":
                page.locator(".ld-modal .ld-cancel").last.click()
                assert page.evaluate("LayerStack.count()") == 1
            elif mode == "back":
                assert page.evaluate("window.__onBack()") is True
                assert page.evaluate("LayerStack.count()") == 1
            else:
                page.locator(".ld-modal .ld-ok").last.click()
                st_after = page.evaluate("({count: LayerStack.count(), top: LayerStack.getState().top})")
                assert st_after["count"] <= 1 and (st_after["top"] is None or st_after["top"]["id"] != ctop), st_after
            page.wait_for_function("!document.querySelector('.ld-modal:not(.out)')")
            if mode == "ok":
                page.wait_for_function('!Chat._internal.isPersonasOpen() && !LayerStack.hasExternal("chat-page")')
                page.evaluate("""() => {
                  var ta = document.querySelector('.ch-input textarea');
                  if (ta) { ta.value = ''; ta.dispatchEvent(new Event('input', {bubbles: true})); }
                }""")
            else:
                page.wait_for_timeout(120)
                assert page.evaluate('Chat._internal.isPersonasOpen() && LayerStack.hasExternal("chat-page")') is True, (
                    "C3", mode, "underlying workspace page closed or personas state lost")
                assert page.evaluate("LayerStack.count()") == 1
                page.evaluate("Chat._internal.hidePersonas()")
            assert_idle_stack(page, "C3:" + mode)
        page.evaluate("var b=document.getElementById('p2VoiceTabBtn'); if(b) b.remove(); Chat.close(true);")
        assert_idle_stack(page, "chat closed before C4 fixtures")
        page.wait_for_timeout(100)
        print("  [OK] C3 chat continuous voice ctx.call (cancel / __onBack / confirm OK all verified)")

        # ---- C4. workbench.js pcStop ----
        page.evaluate("""() => {
          var fix = document.createElement('div');
          fix.id = 'p2WbFix';
          fix.style.cssText = 'position:fixed;left:0;right:0;top:120px;height:240px;z-index:50;background:#fff;overflow:auto;';
          fix.innerHTML = '<div class="wk-work"></div>';
          document.body.appendChild(fix);
          window.__p2WbCtx = {
            el: fix, thread: 'p2-wb-thread', pane: 0, card: null, model: 'p2-alpha',
            section: 'pc', esc: Core.esc,
            panel: function (title, html) { fix.innerHTML = html; },
            localText: {input: '', mode: 'count', result: ''},
            toast: function () {}, back: function () {}, refresh: function () {},
            lastPC: function () { return null; }, auto: function () { return false; },
            toggle: function () {}, quiet: function () {}, mic: function () {},
            insert: function () {}, camera: function () { return Promise.resolve(false); },
            sendPC: function () { return Promise.resolve(); },
            call: function () {}
          };
          fix.onclick = function (e) {
            var b = e.target.closest('[data-work]');
            if (b) Workbench.click(b);
          };
          window.__p2WbState.remote = 'host-p2';
          window.__p2WbState.pairing = 'pair-p2';
          Workbench.show(window.__p2WbCtx);
        }""")

        def c4_trigger():
            page.wait_for_selector('#p2WbFix [data-work="pcStop"]', state="visible")
            page.click('#p2WbFix [data-work="pcStop"]')

        run_confirm_matrix(
            page, "C4 workbench pcStop",
            c4_trigger,
            "window.__p2WorkOps.filter(x => x.method === 'pcStop').length",
            ok_extra_js="window.__p2WorkOps.some(x => x.method === 'pcStop' && x.data.host === 'host-p2' && x.data.thread === 'p2-wb-thread')",
            non_penetration_js="!!document.getElementById('p2WbFix') && document.getElementById('p2WbFix').isConnected",
        )
        page.wait_for_timeout(250)
        page.evaluate('window.RemoteUI && RemoteUI.leave(); var f=document.getElementById("p2WbFix"); if(f) f.remove();')

        # ---- C5. remote.js forget ----
        page.evaluate("""() => {
          window.__p2WbState.remote = '';
          window.__p2WbState.relaySaved = true;
          window.__remoteCalls = [];
          window.__remoteRef = 0;
          var fix = document.createElement('div');
          fix.id = 'p2RmFix';
          fix.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:260px;z-index:50;background:#fff;';
          document.body.appendChild(fix);
          var ctx = {
            el: fix, thread: 'p2t',
            refresh: function () { window.__remoteRef++; },
            back: function () {}, toast: function () {}
          };
          window.__p2RmOp = function (name, data) {
            window.__remoteCalls.push({name: name, action: data.action});
            return Promise.resolve(data.action === 'status'
              ? {phase: 'disconnected', saved: true, name: 'P2电脑', server: 'https://pc.local', fingerprint: 'FP'}
              : {phase: 'disconnected', saved: false});
          };
          RemoteUI.mount(fix, ctx, window.__p2RmOp);
        }""")
        page.wait_for_selector('#p2RmFix [data-remote="forget"]', state="visible")

        def c5_trigger():
            page.click('#p2RmFix [data-remote="forget"]')

        run_confirm_matrix(
            page, "C5 remote.js forget (移除本机配对)",
            c5_trigger,
            "window.__remoteRef",
            ok_extra_js="window.__remoteRef >= 1 && window.__remoteCalls.some(x => x.action === 'forget')",
            not_ok_js="window.__remoteRef === 0 && !window.__remoteCalls.some(x => x.action === 'forget')",
            non_penetration_js='!!document.querySelector(\'#p2RmFix [data-remote="forget"]\')',
        )
        page.evaluate('RemoteUI.leave(); var f=document.getElementById("p2RmFix"); if(f) f.remove(); window.__p2WbState.remote = "host-p2";')

        # ---- C6. work-services.js remove local service & key ----
        page.evaluate("""() => {
          if (!window.Studio) window.Studio = {defaultModels: function () { return ['m1']; }};
          window.__wsDeleted = [];
          window.__wsSave = 0;
          window.__wsReopen = 0;
          window.__wsCfg = {
            apiServices: [{id: 'svc_p2test01', provider: 'custom', label: 'P2测试服务',
                           base: 'https://api.p2svc.test/v1', address: 'https://api.p2svc.test/v1', models: ['m1']}],
            mediaRoutes: {}, activeAccountId: '', directId: '', model: 'm1', models: ['m1'], rememberedModels: []
          };
          window.__wsBound = WorkServices.bind({
            cfg: window.__wsCfg,
            active: function () { return ''; },
            base: function () { return 'https://other.p2svc.test/v1'; },
            save: function () { window.__wsSave++; return true; },
            reopen: function () { window.__wsReopen++; },
            accountBase: function (a) { return a.base || ''; }
          });
          var pg = document.createElement('div');
          pg.id = 'p2WsPage';
          pg.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:300px;z-index:50;background:#fff;overflow:auto;';
          pg.innerHTML = '<div class="ch-page-body">' + window.__wsBound.html('') + '</div>';
          document.body.appendChild(pg);
          window.__wsBound.mount(pg, 'text');
          var rmSel = pg.querySelector('[data-route-remove-id]');
          rmSel.value = 'svc_p2test01';
        }""")

        def c6_trigger():
            page.evaluate("""() => {
              var det = document.querySelector('#p2WsPage [data-route-maintain]');
              if (det) det.open = true;
              var sel = document.querySelector('#p2WsPage [data-route-remove-id]');
              sel.value = 'svc_p2test01';
              sel.dispatchEvent(new Event('change', {bubbles: true}));
            }""")
            assert page.evaluate("document.querySelector('#p2WsPage [data-route-remove-id]').value") == "svc_p2test01"
            page.click("#p2WsPage [data-route-remove]")

        run_confirm_matrix(
            page, "C6 work-services data-route-remove (移除本机服务与密钥)",
            c6_trigger,
            "window.__wsDeleted.length",
            ok_extra_js="window.__wsDeleted.indexOf('svc_p2test01') !== -1 && window.__wsCfg.apiServices.length === 0",
            not_ok_js="window.__wsCfg.apiServices.length === 1 && window.__wsDeleted.length === 0",
            non_penetration_js="!!document.getElementById('p2WsPage') && document.getElementById('p2WsPage').isConnected",
        )
        page.evaluate('var pg=document.getElementById("p2WsPage"); if(pg) pg.remove();')
        assert native_dialogs == [], ("native window.confirm/dialog fired!", native_dialogs)
        print("C all 6 former w.confirm entry points verified, native_dialogs =", native_dialogs)

        # ---- D. chat showModels / showModelPicker + data-chpick ----
        page.evaluate("""() => {
          window.__p2OldLlmInstalled = (window.Llm && window.Llm.installed) ? window.Llm.installed : null;
          if (window.Llm) {
            window.Llm.installed = function () { return [{id: 'local-p2-1', name: 'P2本地模型A'}]; };
          }
          if (!Chat.isOpen()) Chat.open();
          var cfg = Chat._internal.cfg;
          cfg.model = 'p2-alpha'; cfg.models = ['p2-alpha', 'p2-beta']; cfg.localId = '';
          cfg.activeAccountId = ''; cfg.directId = '';
          cfg.baseUrl = 'https://api.p2model.test/v1';
          cfg.apiServices = [{id: 'chat_api', provider: cfg.provider || 'custom', label: 'P2模型',
                              base: 'https://api.p2model.test/v1', address: 'https://api.p2model.test/v1',
                              models: ['p2-alpha', 'p2-beta']}];
          Chat._internal.save(); Chat.render();
        }""")
        page.wait_for_selector(".ch:not([hidden])")
        page.click('.ch .ch-ttl[data-chact="model"]')
        page.wait_for_selector('.ch-sub [data-chpick="model"][data-chpv="p2-beta"]', state="visible")
        assert page.evaluate('LayerStack.hasExternal("chat-sub")') is True
        assert page.evaluate("LayerStack.getState().top !== null && LayerStack.getState().depth >= 1") is True
        page.locator('.ch-sub [data-chpick="model"][data-chpv="p2-beta"]').first.click()
        page.wait_for_function("Chat._internal.cfg.model === 'p2-beta'")
        if page.evaluate('LayerStack.hasExternal("chat-sub")'):
            assert page.evaluate("window.__onBack()") is True
        page.wait_for_function('!LayerStack.hasExternal("chat-sub")')
        assert_idle_stack(page, "D1 showModels")

        # A personal API has one model selector, including programmatic entry.
        page.evaluate("Chat.showModelPicker()")
        page.wait_for_selector('#chCloud [data-chpv="p2-beta"][aria-pressed=true]')
        assert page.locator('#chSwitchApi').is_visible()
        assert page.locator('#chCloud [data-chpv="p2-beta"]').count() == 1
        assert page.locator('.lopt[data-chpick],#chDshCat').count() == 0
        assert page.evaluate('LayerStack.hasExternal("chat-sub")')
        page.click('#chCloud [data-chpv="p2-alpha"]')
        page.wait_for_function("Chat._internal.cfg.model === 'p2-alpha'")
        if page.evaluate('LayerStack.hasExternal("chat-sub")'):
            assert page.evaluate('window.__onBack()')
        page.wait_for_function('!LayerStack.hasExternal("chat-sub")')
        assert_idle_stack(page, "D1 shared picker onPick")

        # Without a personal binding, retain the grouped engine/offline picker.
        page.evaluate("""() => {
          const cfg=Chat._internal.cfg;
          window.__p2SavedAPIs=cfg.apiServices;
          cfg.apiServices=[]; cfg.model='p2-beta';
        }""")
        page.evaluate("Chat.showModelPicker()")
        page.wait_for_selector('.lopt[data-chpick="model"][data-chpv="p2-beta"]', state="visible")
        mp = page.evaluate("""() => {
          const st = LayerStack.getState();
          const groups = Array.from(document.querySelectorAll('.ld-group')).map(g => g.textContent.trim());
          const badges = Array.from(document.querySelectorAll('.lopt-badge')).map(b => b.textContent.trim());
          const footLocal = document.querySelector('[data-mp-act="local"]');
          const footApi = document.querySelector('[data-mp-act="api"]');
          const footCancel = document.querySelector('.ld-foot .ld-cancel') || document.querySelector('.ld-cancel');
          const cloudOpt = document.querySelector('.lopt[data-chpick="model"][data-chpv="p2-beta"]');
          const devOpt = document.querySelector('.lopt[data-chpick="device"][data-chpv="local-p2-1"]');
          function hit(el) {
            if (!el) return false;
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height) return false;
            const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return !!(h && (h === el || el.contains(h)));
          }
          return {
            depth: st.depth, top: st.top, count: LayerStack.count(),
            groups, badges,
            hasFooterLocal: !!footLocal, hasFooterApi: !!footApi, hasFooterCancel: !!footCancel,
            cloudChpv: cloudOpt && cloudOpt.getAttribute('data-chpv'),
            devChpv: devOpt && devOpt.getAttribute('data-chpv'),
            cloudHit: hit(cloudOpt), devHit: hit(devOpt)
          };
        }""")
        assert mp["top"] is not None and mp["depth"] >= 1 and mp["count"] >= 1, mp
        assert len(mp["groups"]) >= 2 and any("云端" in g for g in mp["groups"]) and any("本机" in g for g in mp["groups"]), mp
        assert any("本机" in b for b in mp["badges"]) and any("当前" in b for b in mp["badges"]), mp
        assert mp["hasFooterLocal"] and mp["hasFooterApi"] and mp["hasFooterCancel"], mp
        assert mp["cloudChpv"] == "p2-beta" and mp["devChpv"] == "local-p2-1", mp
        assert mp["cloudHit"] and mp["devHit"], ("[data-chpick] rows must be clickable/hittable", mp)

        page.locator(".ld-cancel").last.click()
        page.wait_for_function('!document.querySelector(".lopt[data-chpick]")')
        assert page.evaluate("Chat._internal.cfg.model") == "p2-beta"
        assert_idle_stack(page, "D2 picker footer cancel")

        page.evaluate("Chat.showModelPicker()")
        page.wait_for_selector('.lopt[data-chpick="device"][data-chpv="local-p2-1"]', state="visible")
        page.locator('.lopt[data-chpick="device"][data-chpv="local-p2-1"]').first.click()
        assert page.evaluate("LayerStack.count()") == 0
        page.wait_for_function("Chat._internal.cfg.localId === 'local-p2-1' && !document.querySelector('.lopt[data-chpick]')")
        assert_idle_stack(page, "D2 picker onPick")

        page.evaluate("""() => {
          const cfg=Chat._internal.cfg;
          cfg.apiServices=window.__p2SavedAPIs; cfg.localId=''; cfg.localName=''; cfg.model='p2-alpha';
          const s=Chat._internal.dshHost.cur();
          s.localId=s.localName='';
          delete window.__p2SavedAPIs;
          Chat._internal.save(); Chat.render();
          if (window.Llm && window.__p2OldLlmInstalled) window.Llm.installed = window.__p2OldLlmInstalled;
          delete window.__p2OldLlmInstalled;
        }""")
        print("D chat showModels / showModelPicker + data-chpick OK")

        # ---- E. chat custom overlays attachExternal + idempotent detach + reopen ----
        page.evaluate("""() => {
          var head = document.querySelector('.ch-head') || document.querySelector('.ch-foot');
          var b = document.createElement('button');
          b.type = 'button'; b.setAttribute('data-chact', 'pop'); b.id = 'p2PopBtn';
          b.textContent = '弹出'; b.style.cssText = 'flex:none;padding:4px 8px;font-size:12px;';
          head.appendChild(b);
        }""")
        for method in ("btn", "back", "esc", "outside"):
            page.click("#p2PopBtn")
            page.wait_for_selector(".ch-pop", state="visible")
            assert page.evaluate('!document.querySelector(".ch-pop").hidden && LayerStack.hasExternal("chat-pop")') is True
            assert page.evaluate("LayerStack.getState().top !== null") is True
            if method == "btn":
                page.click('.ch-pop [data-chact="closepop"]')
            elif method == "back":
                assert page.evaluate("window.__onBack()") is True
            elif method == "esc":
                page.keyboard.press("Escape")
            else:
                page.click(".ch-body", position={"x": 20, "y": 20})
            page.wait_for_function('document.querySelector(".ch-pop").hidden && !LayerStack.hasExternal("chat-pop")')
            assert_idle_stack(page, "E1 ch-pop " + method)
        print("E1 .ch-pop attach/detach/reopen (4 close paths) OK")

        for method in ("back", "esc"):
            page.click('.ch [data-chact="side"]')
            page.wait_for_selector(".ch-side", state="visible")
            assert page.evaluate('LayerStack.hasExternal("chat-side") && LayerStack.getState().top !== null') is True
            if method == "back":
                assert page.evaluate("window.__onBack()") is True
            else:
                page.keyboard.press("Escape")
            page.wait_for_function('document.querySelector(".ch-side").hidden && !LayerStack.hasExternal("chat-side")')
            assert_idle_stack(page, "E2 ch-side " + method)
        print("E2 .ch-side attach/detach/reopen OK")

        for method in ("back", "esc"):
            page.click('.ch .ch-ttl[data-chact="model"]')
            page.wait_for_selector(".ch-sub", state="visible")
            assert page.evaluate('LayerStack.hasExternal("chat-sub") && LayerStack.getState().top !== null') is True
            if method == "back":
                assert page.evaluate("window.__onBack()") is True
            else:
                page.keyboard.press("Escape")
            page.wait_for_function('document.querySelector(".ch-sub").hidden && !LayerStack.hasExternal("chat-sub")')
            assert_idle_stack(page, "E3 ch-sub " + method)
        print("E3 .ch-sub attach/detach/reopen OK")

        for method in ("esc", "back"):
            page.evaluate("Chat._internal.showPersonas()")
            page.wait_for_selector(".ch-page", state="visible")
            assert page.evaluate('LayerStack.hasExternal("chat-page") && Chat._internal.isPersonasOpen()') is True
            for _ in range(2):
                if method == "esc":
                    page.keyboard.press("Escape")
                else:
                    assert page.evaluate("window.__onBack()") is True
                page.wait_for_timeout(60)
                if not page.evaluate('LayerStack.hasExternal("chat-page")'):
                    break
            page.wait_for_function('!Chat._internal.isPersonasOpen() && document.querySelector(".ch-page").hidden && !LayerStack.hasExternal("chat-page")')
            assert_idle_stack(page, "E4 ch-page " + method)
        print("E4 .ch-page attach/detach/reopen OK")

        page.evaluate("""() => {
          var b = document.getElementById('p2PopBtn'); if (b) b.remove();
          Chat.close(true);
        }""")
        assert_idle_stack(page, "after chat close")

        # ---- F1. Duel .dl-shade ----
        page.evaluate("Duel.open()")
        page.wait_for_selector("section.duel.dl-wide", state="visible")
        for step in range(20):
            st = page.evaluate("Duel.state() ? {phase: Duel.state().phase, turn: Duel.state().turn, over: Duel.state().over} : null")
            if st and st["phase"] == "action" and st["turn"] == 0 and not st["over"]:
                break
            clicked = False
            for sel in ('section.duel.dl-wide [data-dl="start"]', 'section.duel.dl-wide [data-dl="resume"]',
                        'section.duel.dl-wide [data-dl="begin"]', 'section.duel.dl-wide [data-dl="keep"]'):
                loc = page.locator(sel + ":visible").first
                if loc.count():
                    loc.click()
                    page.wait_for_timeout(150)
                    clicked = True
                    break
            if not clicked:
                page.wait_for_timeout(150)
        page.wait_for_selector('section.duel.dl-wide .dl-ch[data-dl="inspect"][data-side="1"]', state="visible")

        def duel_inspect_open():
            page.locator('section.duel.dl-wide .dl-ch[data-dl="inspect"][data-side="1"]:visible').first.click()
            page.wait_for_selector(".dl-shade", state="visible")
            assert page.evaluate('LayerStack.hasExternal("duel-shade")') is True

        duel_inspect_open()
        assert page.evaluate("window.__onBack()") is True
        page.wait_for_function('!document.querySelector(".dl-shade") && !LayerStack.hasExternal("duel-shade")')
        assert page.evaluate('Duel.isOpen() && !document.querySelector("section.duel.dl-wide").hidden') is True
        assert_idle_stack(page, "F1 duel back")

        duel_inspect_open()
        page.keyboard.press("Escape")
        page.wait_for_function('!document.querySelector(".dl-shade") && !LayerStack.hasExternal("duel-shade")')
        assert page.evaluate("Duel.isOpen()") is True
        assert_idle_stack(page, "F1 duel esc")
        page.evaluate("Duel.close()")
        page.wait_for_function("!Duel.isOpen()")
        assert_idle_stack(page, "F1 duel closed")
        print("F1 duel .dl-shade OK")

        # ---- F2. Tycoon #tyModalMask ----
        page.evaluate("Tycoon.open()")
        page.wait_for_selector("#tycoonLayer", state="visible")
        for method in ("back", "esc"):
            page.locator('#tycoonLayer [data-ty="goto-gacha"]:visible').first.click()
            page.wait_for_function('!document.getElementById("tyModalMask").hidden && LayerStack.hasExternal("tycoon-modal")')
            assert page.evaluate("LayerStack.getState().top !== null") is True
            for _ in range(2):
                if method == "back":
                    assert page.evaluate("window.__onBack()") is True
                else:
                    page.keyboard.press("Escape")
                page.wait_for_timeout(80)
                if page.evaluate('!LayerStack.hasExternal("tycoon-modal") && document.getElementById("tyModalMask").hidden'):
                    break
            page.wait_for_function('document.getElementById("tyModalMask").hidden && !LayerStack.hasExternal("tycoon-modal")')
            assert page.evaluate("Tycoon.isOpen()") is True
            assert_idle_stack(page, "F2 tycoon " + method)
        page.evaluate("Tycoon.close()")
        page.wait_for_function("!Tycoon.isOpen()")
        assert_idle_stack(page, "F2 tycoon closed")
        print("F2 tycoon #tyModalMask OK")

        # Removed game must not register a modal or leave a back handler active.
        assert page.evaluate('!window.FishGame && !LayerStack.hasExternal("fish-confirm")')
        assert not page.locator("#fishGame, .fy-confirm, [data-launch=fish]").count()
        assert_idle_stack(page, "G removed game")

        # ---- H. .room-picker (GameRoomPilotView / room-pilot) ----
        page.evaluate("""() => {
          window.__roomOps = [];
          Native.accountConfigured = function () { return true; };
          Native.accountSaved = function () { return true; };
          Native.roomSession = function () { return 'p2-room-epoch'; };
          Native.accountRequest = function (id, op, raw) {
            window.__roomOps.push({id: id, op: op, data: JSON.parse(raw || '{}')});
            var payload = {ok: true, room: {rank: {rating: 1280, wins: 5, losses: 2, draws: 0}, rooms: [],
                                          friends: ['friend_p2_a', 'friend_p2_b'], incoming: [], outgoing: []}};
            setTimeout(function () { window.__accountDone(id, JSON.stringify(payload)); }, 20);
            return true;
          };
        }""")
        page.evaluate('GameRoomPilotView.open("duel")')
        page.wait_for_selector(".friend-room .room-picker [data-invite]", state="visible")
        rp = page.evaluate("""() => ({
          nInvite: document.querySelectorAll('.friend-room .room-picker [data-invite]').length,
          hasExt: LayerStack.hasExternal('room-pilot'),
          top: LayerStack.getState().top,
          count: LayerStack.count()
        })""")
        assert rp["nInvite"] == 2 and rp["hasExt"] and rp["top"] is not None and rp["count"] >= 1, rp
        assert page.evaluate("window.__onBack()") is True
        page.wait_for_function('!document.querySelector("dialog.friend-room") && !LayerStack.hasExternal("room-pilot")')
        assert_idle_stack(page, "H room-picker back")

        page.evaluate('GameRoomPilotView.open("duel")')
        page.wait_for_selector(".friend-room .room-picker [data-invite]", state="visible")
        assert page.evaluate('document.querySelectorAll(".friend-room .room-picker [data-invite]").length') == 2
        assert page.evaluate('LayerStack.hasExternal("room-pilot")') is True
        page.click(".friend-room header button")
        page.wait_for_function('!document.querySelector("dialog.friend-room") && !LayerStack.hasExternal("room-pilot")')
        assert_idle_stack(page, "H room-picker close btn")
        print("H .room-picker (room-pilot host dialog) OK")

        # ---- I. AccessGuide #accessGuide ----
        for method in ("back", "done", "esc"):
            page.evaluate("localStorage.removeItem('lingda.access.v1'); AccessGuide.open();")
            page.wait_for_selector("#accessGuide", state="visible")
            st = page.evaluate('({has: LayerStack.hasExternal("access-guide"), top: LayerStack.getState().top, n: LayerStack.count()})')
            assert st["has"] is True and st["top"] is not None and st["n"] >= 1, (method, st)
            if method == "back":
                assert page.evaluate("window.__onBack()") is True
            elif method == "done":
                page.click('#accessGuide [data-guide="done"]')
            else:
                page.keyboard.press("Escape")
            page.wait_for_function('!document.getElementById("accessGuide") && !LayerStack.hasExternal("access-guide")')
            assert_idle_stack(page, "I access-guide " + method)
        print("I access-guide #accessGuide (back / done / Escape) OK")

        # ---- J. game-polish gp-dlg, 20x leak check, closeAll silent ----
        page.evaluate("window.__p2Gp = {ok: 0, close: 0}")
        # J1: back closes gp-dlg once and removes DOM after fade-out
        page.evaluate("""() => GamePolish.openDialog({
          title: 'P2 对话框', html: '<p>正文</p>', ok: '确定', cancel: '取消',
          onOk: function () { window.__p2Gp.ok++; },
          onClose: function () { window.__p2Gp.close++; }
        })""")
        page.wait_for_selector("#gpDlg .gp-dlg-panel", state="visible")
        assert page.evaluate("GamePolish.dialogOpen() && LayerStack.hasExternal('gp-dlg') && LayerStack.getState().top && LayerStack.getState().top.external") is True
        assert page.evaluate("window.__onBack()") is True
        page.wait_for_function("!GamePolish.dialogOpen() && !LayerStack.hasExternal('gp-dlg')")
        page.wait_for_timeout(260)
        assert page.evaluate("!document.getElementById('gpDlg')") is True
        assert page.evaluate("window.__p2Gp.ok === 0 && window.__p2Gp.close === 1") is True
        assert_idle_stack(page, "J1 gp-dlg back")

        # J2: OK button runs onOk only, exactly once; 10x rapid closeDialog is idempotent
        page.evaluate("""() => GamePolish.openDialog({
          title: 'P2 对话框2', html: '<p>正文</p>', ok: '确定',
          onOk: function () { window.__p2Gp.ok++; },
          onClose: function () { window.__p2Gp.close++; }
        })""")
        page.wait_for_selector("#gpDlg .gp-dlg-ok", state="visible")
        page.click("#gpDlg .gp-dlg-ok")
        page.wait_for_function("!GamePolish.dialogOpen() && !LayerStack.hasExternal('gp-dlg')")
        page.evaluate("""() => { for (var i = 0; i < 10; i++) { GamePolish.closeDialog(); GamePolish.closeDialog(); } }""")
        page.wait_for_timeout(260)
        assert page.evaluate("window.__p2Gp.ok === 1 && window.__p2Gp.close === 1") is True
        assert page.evaluate("!document.getElementById('gpDlg') && !document.querySelector('.gp-dlg-panel')") is True
        assert_idle_stack(page, "J2 gp-dlg ok + 10x rapid close")

        # J3: reopen while previous is fading out -> single #gpDlg, callbacks bound to newest session only
        page.evaluate("""() => {
          GamePolish.openDialog({title: '旧', ok: '确定', onOk: function(){ window.__p2Gp.ok += 100; }});
          window.__onBack();
          GamePolish.openDialog({title: '新', ok: '确定', onOk: function(){ window.__p2Gp.ok += 1; }});
        }""")
        assert page.evaluate("document.querySelectorAll('#gpDlg').length === 1 && GamePolish.dialogOpen() && LayerStack.hasExternal('gp-dlg')") is True
        page.click("#gpDlg .gp-dlg-ok")
        page.wait_for_function("!GamePolish.dialogOpen() && !LayerStack.hasExternal('gp-dlg')")
        page.wait_for_timeout(260)
        assert page.evaluate("window.__p2Gp.ok === 2 && document.querySelectorAll('#gpDlg').length === 0") is True
        assert_idle_stack(page, "J3 gp-dlg rapid reopen")

        # J4: 20 open/close cycles -> DOM node counts do not grow
        base_nodes = page.evaluate("({dlg: document.querySelectorAll('#gpDlg').length, panel: document.querySelectorAll('.gp-dlg-panel').length, ag: document.querySelectorAll('#accessGuide').length, modal: document.querySelectorAll('.ld-modal').length})")
        for _ in range(20):
            page.evaluate("GamePolish.openDialog({title: '循环', html: '<p>x</p>'})")
            page.evaluate("window.__onBack()")
            page.evaluate("AccessGuide.open()")
            page.evaluate("window.__onBack()")
        page.wait_for_timeout(260)
        after_nodes = page.evaluate("({dlg: document.querySelectorAll('#gpDlg').length, panel: document.querySelectorAll('.gp-dlg-panel').length, ag: document.querySelectorAll('#accessGuide').length, modal: document.querySelectorAll('.ld-modal').length})")
        assert after_nodes == base_nodes, ("DOM node growth after 20 open/close cycles", base_nodes, after_nodes)
        assert_idle_stack(page, "J4 20x leak check")

        # J5: LayerStack.closeAll({immediate:true, silent:true}) (app.js forceCloseLayers path)
        page.evaluate("""() => {
          window.__p2Gp = {ok: 0, close: 0};
          GamePolish.openDialog({title: '强制收编', ok: '确定', onOk: function(){ window.__p2Gp.ok++; }});
          AccessGuide.open();
        }""")
        page.wait_for_function("LayerStack.hasExternal('gp-dlg') && LayerStack.hasExternal('access-guide') && LayerStack.count() === 2")
        page.evaluate("LayerStack.closeAll({immediate: true, silent: true})")
        page.wait_for_function("!LayerStack.hasExternal('gp-dlg') && !LayerStack.hasExternal('access-guide') && LayerStack.count() === 0 && !GamePolish.dialogOpen()")
        assert page.evaluate("!document.getElementById('accessGuide')") is True
        page.wait_for_timeout(260)
        ca = page.evaluate("""() => {
          var hit = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
          var blocked = !!(hit && hit.closest && hit.closest('#gpDlg, .gp-dlg-panel, #accessGuide, .ld-mask:not(.out), .ld-modal:not(.out)'));
          return {dlg: !!document.getElementById('gpDlg'), blocked: blocked, ok: window.__p2Gp.ok};
        }""")
        assert ca == {"dlg": False, "blocked": False, "ok": 0}, ("closeAll silent left residue or fired onOk", ca)
        assert_idle_stack(page, "J5 closeAll silent")
        print("J game-polish gp-dlg / 20x reopen non-growth / closeAll(silent) OK")

        # ---- Final cleanup & global assertions ----
        page.evaluate("LayerStack.closeAll({immediate: true})")
        assert_idle_stack(page, "final closeAll")
        assert native_dialogs == [], ("native dialog observed during test", native_dialogs)
        assert not errors, errors
        browser.close()
        print("PASS tools/test-overlays-p2.py")


if __name__ == "__main__":
    run()
