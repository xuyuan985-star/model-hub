#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""DSH 前端模块（web/js/dsh-agent.js）A-K 全量验收测试。

运行方式：python -X utf8 -B tools/test-dsh-agent-ui.py
浏览器：默认 Playwright sync_playwright + Edge executable_path（缺失时回退 chromium），headless=True。
"""
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
JS_FILE = WEB / "js" / "dsh-agent.js"
CSS_FILE = WEB / "css" / "dsh-agent.css"
EDGE_PATH = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
ORIGIN = "https://app.test"

MOCK_INIT_JS = r"""
(function () {
  var cfg = window.__MOCK_CFG || {};
  window.__mockState = {
    calls: [],
    workResultCalls: [],
    workRequestCalls: [],
    toasts: [],
    termSeq: 0
  };
  window.__nativeCalls = window.__mockState.calls;
  window.__toasts = window.__mockState.toasts;
  window.__manualReplies = {};
  window.__mockFns = {};
  window.__closeCalls = 0;
  window.__openedRemote = 0;

  var defaultSessions = [
    {sessionId: 's1', title: '主会话一', updatedAt: 1700000001000},
    {sessionId: 's2', title: '子代理会话', parentSessionId: 's1', origin: 'subagent', updatedAt: 1700000002000},
    {sessionId: 's3', title: '已归档旧会话', archived: true, updatedAt: 1700000000500},
    {sessionId: 's4', title: '普通会话四', updatedAt: 1700000003000}
  ];
  window.__mockSessions = JSON.parse(JSON.stringify(cfg.sessions || defaultSessions));
  window.__mockConnected = cfg.initialReady !== undefined ? !!cfg.initialReady : false;
  window.__mockBundled = cfg.bundled !== undefined ? cfg.bundled : true;
  window.__mockDshExtra = {};
  window.__mockProjValues = {
    modelSelection: {provider: 'prov-a', model: 'model-alpha'},
    permissions: 'workspace-write'
  };
  window.__mockGoals = cfg.goals || {
    s1: {goal: {id: 'g-1', revision: 1, objective: '完成集成测试目标', phase: 'active', roundsStarted: 0, maxGoalRounds: 10}, roundsStarted: 0}
  };

  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

  function deliver(id, out, raw) {
    var value, err;
    out = out || {};
    if (raw) { value = out.value; err = out.error; }
    else {
      value = out.value !== undefined ? clone(out.value) : (out.error ? null : {});
      err = out.error ? String(out.error) : '';
    }
    window.__mockState.workResultCalls.push({id: id, value: value, error: err || ''});
    if (typeof window.__workResult === 'function') window.__workResult(id, {value: value, error: err || ''});
  }

  function goalWrap(g) {
    return g ? {goal: clone(g), roundsStarted: g.roundsStarted || 0} : {goal: null};
  }

  function defaultHandle(op, args) {
    if (op === 'dsh_state') {
      var st = {ready: !!window.__mockConnected, connected: !!window.__mockConnected, clientId: 'mock-client', generation: 1};
      for (var k in window.__mockDshExtra) st[k] = window.__mockDshExtra[k];
      return {value: st};
    }
    if (op === 'dsh_connect') {
      window.__mockConnected = true;
      return {value: {ready: true, connected: true, clientId: 'mock-client', generation: 2}};
    }
    if (op === 'dsh_disconnect') {
      window.__mockConnected = false;
      return {value: {ok: true}};
    }
    if (op === 'dsh_follow') return {value: {following: true, sessionId: args.sessionId}};
    if (op === 'dsh_unfollow') return {value: {unfollowed: true}};
    if (op === 'dsh_waterfall_result') return {value: {ok: true}};
    if (op === 'dsh_attach_question') return {value: {attached: true}};
    if (op === 'dsh_detach_question') return {value: {detached: true}};
    if (op === 'dsh_open_web') return {value: {opened: true}};
    if (op === 'dsh_import_service') {
      return {value: {route: args.serviceId || 'imported', modelCount: 5, defaultModel: 'model-alpha'}};
    }
    if (op === 'dsh_set_api_key') {
      return {value: {route: 'manual', modelCount: 3, defaultModel: 'manual-default-model'}};
    }
    if (op === 'dsh_safe_delete') return {value: {ok: true, mode: 'delete'}};
    if (op === 'dsh_term_open') {
      var tid = 'term-mock-' + (++window.__mockState.termSeq);
      return {value: {id: tid, termId: tid, sessionId: args.sessionId, attached: true, info: {id: tid, shell: {path: args.shellPath || '/bin/sh'}}}};
    }
    if (op === 'dsh_term_input') return {value: {ok: true}};
    if (op === 'dsh_term_resize') return {value: {resized: true, cols: args.cols, rows: args.rows}};
    if (op === 'dsh_term_close') return {value: {closed: true, id: args.id || args.termId}};
    if (op !== 'dsh_rpc') return {value: {}};

    var method = args.method || '';
    var margs = args.args || {};
    var req = margs.request || {};
    if (method === 'session/list') {
      return {value: {items: clone(window.__mockSessions)}};
    }
    if (method === 'session/rename') {
      var nt = req.title;
      window.__mockSessions.forEach(function (s) {
        if ((s.sessionId || s.id) === req.sessionId) s.title = nt;
      });
      return {value: {}};
    }
    if (method === 'session/fork') {
      return {value: window.__mockForkSessionId ? {sessionId: window.__mockForkSessionId} : {}};
    }
    if (method === 'workspace/archiveSession' || method === 'workspace/unarchiveSession') {
      var arch = method === 'workspace/archiveSession';
      window.__mockSessions.forEach(function (s) {
        if ((s.sessionId || s.id) === req.sessionId) s.archived = arch;
      });
      var ids = [];
      window.__mockSessions.forEach(function (s) { if (s.archived) ids.push(s.sessionId || s.id); });
      return {value: {archivedSessionIds: ids}};
    }
    if (method === 'session/create') {
      var sid = 's-new-' + (window.__mockSessions.length + 1);
      window.__mockSessions.unshift({sessionId: sid, title: '新会话', cwd: req.cwd, updatedAt: Date.now()});
      window.__mockLastCreatedId = sid;
      return {value: {sessionId: sid}};
    }
    if (method === 'session/selectModel') {
      window.__mockProjValues.modelSelection = {provider: req.provider, model: req.model};
      return {value: {}};
    }
    if (method === 'session/modelCatalog') {
      return {value: {groups: [
        {id: 'prov-a', name: '服务商A', models: [{id: 'model-alpha', name: 'Alpha 模型'}, {id: 'model-beta', name: 'Beta 模型'}]},
        {id: 'prov-b', name: '服务商B', models: [{id: 'model-gamma', name: 'Gamma 模型'}]}
      ]}};
    }
    if (method === 'session/projections') {
      return {value: {values: clone(window.__mockProjValues)}};
    }
    if (method === 'permissionPresets/catalog') {
      return {value: {presets: []}};
    }
    if (method === 'commands/execute') {
      return {value: {result: {kind: 'ok'}}};
    }
    if (method === 'session/prompt') return {value: {accepted: true}};
    if (method === 'session/cancel') return {value: {}};
    if (method === 'directoryPicker/list') {
      if (!('path' in margs)) {
        return {value: {path: '/data/mock/root', entries: [
          {name: 'proj-dir', path: '/data/mock/root/proj-dir', hidden: false},
          {name: 'other-dir', path: '/data/mock/root/other-dir', hidden: false}
        ]}};
      }
      if (margs.path === '/data/mock/root/proj-dir') {
        return {value: {path: margs.path, entries: [{name: 'sub-app', path: margs.path + '/sub-app', hidden: false}]}};
      }
      return {value: {path: margs.path, entries: []}};
    }
    if (method === 'terminal/shells') {
      return {value: {shells: [{path: '/bin/sh', name: 'sh'}, {path: '/bin/bash', name: 'bash'}]}};
    }
    if (method === 'workspaceFiles/list') {
      return {value: {path: margs.path === '.' ? '' : margs.path, truncated: false, entries: [
        {name: 'src', type: 'directory', size: 0},
        {name: 'README.md', type: 'file', size: 120}
      ]}};
    }
    if (method === 'workspaceFiles/read') {
      return {value: {text: '第一行内容\n第二行内容', lines: 2, eof: true, offset: (margs.range && margs.range.offset) || 1}};
    }
    if (method === 'userQuestions/answer') return {value: {ok: true}};
    if (method === 'goals/get') {
      var aid = margs.agentId || '';
      return {value: goalWrap(window.__mockGoals[aid] && window.__mockGoals[aid].goal ? window.__mockGoals[aid].goal : null)};
    }
    if (method === 'goals/pause' || method === 'goals/resume' || method === 'goals/edit' || method === 'goals/create' || method === 'goals/clear') {
      var gaid = margs.agentId || '';
      var cur = window.__mockGoals[gaid] && window.__mockGoals[gaid].goal;
      if (method === 'goals/clear') {
        window.__mockGoals[gaid] = null;
        return {value: {goal: null}};
      }
      if (!cur) cur = {id: 'g-new', revision: 0, objective: '', phase: 'active', roundsStarted: 0, maxGoalRounds: 10};
      cur.revision = (cur.revision || 1) + 1;
      if (method === 'goals/pause') cur.phase = 'paused';
      if (method === 'goals/resume') cur.phase = 'active';
      if (method === 'goals/edit' || method === 'goals/create') {
        cur.phase = 'active';
        if (margs.request && margs.request.objective) cur.objective = margs.request.objective;
      }
      window.__mockGoals[gaid] = {goal: cur, roundsStarted: cur.roundsStarted || 0};
      return {value: goalWrap(cur)};
    }
    return {value: {}};
  }

  function handleWorkOp(id, op, argsJson) {
    var args = {};
    try { args = argsJson ? JSON.parse(argsJson) : {}; } catch (e) { args = {}; }
    window.__mockState.calls.push({id: id, op: op, args: args, ts: Date.now()});
    var out = null;
    if (window.__mockFns && typeof window.__mockFns['op:' + op] === 'function') {
      out = window.__mockFns['op:' + op](args, id);
    }
    if (!out && op === 'dsh_rpc' && window.__mockFns && typeof window.__mockFns['rpc:' + (args.method || '')] === 'function') {
      out = window.__mockFns['rpc:' + args.method](args.args || {}, id);
    }
    if (out === null || out === undefined) out = defaultHandle(op, args);
    if (out === undefined) out = {};
    if (out.manual) {
      window.__manualReplies[id] = function (res) { deliver(id, res, true); };
      return;
    }
    var delay = out.delay != null ? out.delay : 0;
    setTimeout(function () { deliver(id, out, false); }, delay);
  }

  window.__workResult = function () {};
  var nativeObj = {
    workState: function () { return JSON.stringify({bundled: window.__mockBundled, ready: window.__mockBundled}); },
    hasSecret: function () { return false; },
    toast: function (msg) { window.__mockState.toasts.push(String(msg)); },
    setTheme: function () {},
    setThemePalette: function () {},
    readFile: function () { return ''; },
    writeFile: function () { return true; },
    info: function () { return '{}'; },
    openUrl: function () { return true; },
    copy: function () {}
  };
  if (!cfg.noBridge) {
    nativeObj.workOp = handleWorkOp;
  }
  window.Native = nativeObj;
})();
"""

HARNESS_HTML = """<!DOCTYPE html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="https://app.test/web/css/tokens.css">
<link rel="stylesheet" href="https://app.test/web/css/layers.css">
<link rel="stylesheet" href="https://app.test/web/css/dsh-agent.css">
</head>
<body style="margin:0">
<div id="app"></div>
<script src="https://app.test/web/vendor/markdown-it.min.js"></script>
<script src="https://app.test/web/vendor/purify.min.js"></script>
<script src="https://app.test/web/js/layer-stack.js"></script>
<script src="https://app.test/web/js/select-upgrade.js"></script>
<script src="https://app.test/web/js/dsh-agent.js"></script>
</body>
</html>
"""


def make_router(external_log):
    def handler(route):
        url = route.request.url
        parts = urlsplit(url)
        if parts.hostname != "app.test":
            external_log.append(url)
            return route.abort()
        path = unquote(parts.path)
        if path in ("/dsh-harness.html", "/"):
            return route.fulfill(status=200, content_type="text/html; charset=utf-8", body=HARNESS_HTML)
        if path == "/index.html" or path == "/web/index.html":
            return route.fulfill(status=200, content_type="text/html; charset=utf-8", path=str(WEB / "index.html"))
        rel = path[len("/web/"):] if path.startswith("/web/") else path.lstrip("/")
        candidate = (WEB / rel).resolve()
        try:
            candidate.relative_to(WEB.resolve())
        except ValueError:
            return route.abort()
        if candidate.is_file():
            return route.fulfill(path=str(candidate))
        if path.endswith("favicon.ico"):
            return route.fulfill(status=204, body="")
        return route.abort()
    return handler


def new_page(browser, cfg=None, index_mode=False, viewport=(390, 844), extra_init="", open_js="DEFAULT"):
    cfg = cfg or {}
    context = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]}, locale="zh-CN")
    context.add_init_script("window.__MOCK_CFG = " + json.dumps(cfg) + ";\n" + MOCK_INIT_JS + "\n" + extra_init)
    external_log = []
    context.route("**/*", make_router(external_log))
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("console", lambda m: errors.append("console.error: " + m.text) if m.type == "error" else None)
    url = ORIGIN + ("/web/index.html" if index_mode else "/dsh-harness.html")
    page.goto(url, wait_until="load")
    page.wait_for_function("typeof window.LingdaDsh === 'object'")
    if open_js == "DEFAULT":
        open_js = None if index_mode else "window.__dshHandle = window.LingdaDsh.open({});"
    if open_js:
        page.evaluate(open_js)
    return context, page, errors, external_log


def assert_clean(errors, external_log, label):
    assert not errors, label + " 出现未预期错误:\n" + "\n".join(errors[:10])
    assert not external_log, label + " 触发了外部网络请求: " + repr(external_log[:5])


def op_calls(page, op):
    return page.evaluate(
        "(op) => window.__mockState.calls.filter(function(c) { return c.op === op; })", op
    )


def rpc_calls(page, method):
    return page.evaluate(
        "(m) => window.__mockState.calls.filter(function(c) { return c.op === 'dsh_rpc' && c.args && c.args.method === m; })",
        method,
    )


def wf_calls(page):
    return op_calls(page, "dsh_waterfall_result")


def wf_for(page, eid):
    return page.evaluate(
        "(eid) => window.__mockState.calls.filter(function(c) { return c.op === 'dsh_waterfall_result' && c.args && c.args.eventId === eid; })",
        eid,
    )


def push_events(page, payload):
    page.evaluate("(ev) => { window.__dshNativeEvent(ev); }", payload)


def follow_event(page, sid, seq, etype, data):
    push_events(page, {
        "kind": "follow",
        "sessionId": sid,
        "data": {
            "type": "event",
            "event": {"seq": seq, "time": 1700000000000 + seq * 10, "type": etype, "data": data},
        },
    })


def emit_approval(page, eid, sid="s1", req_over=None, top_over=None):
    req = {
        "toolName": "bash_exec",
        "reason": "English reason fallback",
        "displayReason": {"zh": "中文审批原因说明", "en": "English approval reason"},
    }
    if req_over:
        req.update(req_over)
    ev = {"kind": "waterfall", "event": "approval/request", "eventId": eid, "agentId": sid, "request": req}
    if top_over:
        ev.update(top_over)
    push_events(page, ev)


def emit_question(page, eid, questions, sid="s1", extra=None):
    ev = {
        "kind": "waterfall",
        "event": "user-questions/request",
        "eventId": eid,
        "agentId": sid,
        "request": {"questions": questions},
    }
    if extra:
        ev.update(extra)
        if "wait" in extra:
            ev["request"]["wait"] = extra["wait"]
    push_events(page, ev)


def wait_no_layers(page):
    expect(page.locator(".ld-modal, .ld-sheet")).to_have_count(0, timeout=5000)


CONTRAST_JS = r"""
function relLum(rgb) {
  var m = rgb.match(/[0-9.]+/g);
  if (!m) return 1;
  var c = [Number(m[0]) / 255, Number(m[1]) / 255, Number(m[2]) / 255].map(function (v) {
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function effBg(el) {
  var cur = el;
  while (cur && cur.nodeType === 1) {
    var bg = getComputedStyle(cur).backgroundColor;
    var m = bg.match(/[0-9.]+/g);
    if (m && (m.length === 3 || Number(m[3]) >= 0.95)) return bg;
    cur = cur.parentElement;
  }
  return 'rgb(255, 255, 255)';
}
function ratio(fg, bg) {
  var l1 = relLum(fg), l2 = relLum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
"""

# ------------------------------ A 静态检查 ------------------------------

NODE_MOCK_LOAD = r"""
const fs = require('fs');
const vm = require('vm');
const code = fs.readFileSync(process.argv[1], 'utf8');
function makeEl(tag) {
  const el = {
    tagName: (tag || 'div').toUpperCase(), style: {}, children: [], childNodes: [],
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    attrs: {}, dataset: {}, hidden: false, innerHTML: '', textContent: '', value: '',
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { return c; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k] !== undefined ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    closest() { return null; }, focus() {}, blur() {}, click() {}, remove() {}
  };
  return el;
}
const doc = {
  body: makeEl('body'), documentElement: makeEl('html'), activeElement: null,
  createElement: makeEl, createTextNode(t) { return {nodeValue: t}; },
  querySelector() { return null; }, querySelectorAll() { return []; },
  getElementById() { return null; }, addEventListener() {}, removeEventListener() {}
};
const store = {};
const win = {
  document: doc, navigator: {userAgent: 'node-mock'}, location: {href: 'http://localhost/', protocol: 'http:'},
  localStorage: {getItem(k) { return store[k] || null; }, setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; }},
  setTimeout, clearTimeout, setInterval, clearInterval,
  addEventListener() {}, removeEventListener() {}, matchMedia() { return {matches: false, addEventListener() {}}; },
  innerWidth: 390, innerHeight: 844, scrollTo() {}, JSON, Promise, Date, Math, Object, Array, String, Number, Boolean, RegExp, Error, TypeError, Map, Set
};
win.window = win;
const sandbox = {window: win, document: doc, navigator: win.navigator, localStorage: win.localStorage, setTimeout, clearTimeout, setInterval, clearInterval, console: {log() {}, warn() {}, info() {}, debug() {}}};
vm.createContext(sandbox);
vm.runInContext(code, sandbox, {filename: 'dsh-agent.js'});
if (!win.LingdaDsh || typeof win.LingdaDsh.mount !== 'function' || typeof win.LingdaDsh.open !== 'function' || typeof win.LingdaDsh.close !== 'function') {
  throw new Error('LingdaDsh API missing after IIFE load');
}
if (win.__dshNativeEvent !== win.__dshEvent || typeof win.__dshNativeEvent !== 'function') {
  throw new Error('__dshNativeEvent/__dshEvent alias missing');
}
win.__dshNativeEvent('[{"kind":"unknown-probe-kind"}]');
win.__dshNativeEvent('not json at all');
win.__dshNativeEvent(null);
win.__dshNativeEvent({kind: 'ready', clientId: 'c', generation: 1});
win.LingdaDsh._internal.handleNativeEvent([]);
console.log('NODE_MOCK_LOAD_OK');
"""


def test_a(browser):
    node = shutil.which("node") or "node"
    r = subprocess.run([node, "--check", str(JS_FILE)], capture_output=True, text=True)
    assert r.returncode == 0, "node --check 失败: " + r.stderr

    src = JS_FILE.read_text(encoding="utf-8")
    assert chr(96) not in src, "JS 含反引号"
    assert "=>" not in src, "JS 含箭头函数"
    assert not re.search(r"(?<![A-Za-z0-9_$])(let|const)(?![A-Za-z0-9_$])", src), "JS 含 let/const 独立单词"
    assert not re.search(r"\.at\s*\(", src), "JS 含 .at("
    assert "Object.hasOwn" not in src
    assert "console.error" not in src
    assert "??" not in src and "?." not in src

    css = CSS_FILE.read_text(encoding="utf-8").lower()
    for bad in (":is(", ":where(", ":has(", "color-mix(", "oklch("):
        assert bad not in css, "CSS 含禁用特性 " + bad

    r2 = subprocess.run([node, "-e", NODE_MOCK_LOAD, str(JS_FILE)], capture_output=True, text=True)
    assert r2.returncode == 0 and "NODE_MOCK_LOAD_OK" in r2.stdout, "Node mock 加载失败: " + r2.stderr + r2.stdout

    ctx, page, errors, ext = new_page(browser)
    try:
        page.wait_for_function("typeof window.LingdaDsh === 'object' && typeof window.__dshNativeEvent === 'function'")
        api = page.evaluate("""(function () {
          return {
            mount: typeof LingdaDsh.mount,
            open: typeof LingdaDsh.open,
            close: typeof LingdaDsh.close,
            aliasSame: window.__dshNativeEvent === window.__dshEvent,
            internalKeys: ['controllers','active','request','handleNativeEvent','mdHtml','normalizeGoal','uuid4','stripAnsi','readServices','openContinuedQuestion'].every(function (k) { return LingdaDsh._internal && LingdaDsh._internal[k] !== undefined; })
          };
        })()""")
        assert api["mount"] == "function" and api["open"] == "function" and api["close"] == "function"
        assert api["aliasSame"] and api["internalKeys"]
        assert_clean(errors, ext, "A")
    finally:
        ctx.close()
    print("  PASS A 静态门禁（node --check、ES5/CSS 禁用特性、Node mock 加载、接口与全局钩子）")


# ------------------------------ B 无桥降级 ------------------------------

def test_b(browser):
    ctx, page, errors, ext = new_page(
        browser, {"noBridge": True},
        open_js="window.__dshHandle = window.LingdaDsh.open({onOpenRemote: function () { window.__openedRemote++; }});",
    )
    try:
        page.wait_for_selector("[data-dsh-view='guide']:not([hidden])", timeout=5000)
        guide_text = page.locator("[data-dsh-view='guide']").inner_text()
        assert "桥" in guide_text or "本机" in guide_text or "环境" in guide_text
        go_remote = page.locator("[data-dsh='go-remote']")
        expect(go_remote.first).to_be_visible()
        go_remote.first.click()
        page.wait_for_function("window.__openedRemote === 1")
        assert page.evaluate("window.LingdaDsh._internal.controllers[0].state.view") == "guide"
        assert_clean(errors, ext, "B1-noBridge")
    finally:
        ctx.close()

    ctx, page, errors, ext = new_page(browser, {"bundled": False, "initialReady": False})
    try:
        page.wait_for_selector("[data-dsh-view='guide']:not([hidden])", timeout=5000)
        expect(page.locator("[data-dsh='go-remote']").first).to_be_visible()
        fc = page.locator("[data-dsh='force-connect']")
        expect(fc.first).to_be_visible()
        before = len(op_calls(page, "dsh_connect"))
        fc.first.click()
        page.wait_for_function("(n) => window.__mockState.calls.filter(function(c){return c.op==='dsh_connect';}).length > n", arg=before)
        assert_clean(errors, ext, "B2-forceConnect")
    finally:
        ctx.close()
    print("  PASS B 无桥降级（无 workOp 显示引导+go-remote 回调，bundled=false 显示 force-connect 并发 dsh_connect）")


# ------------------------------ C 导入与手动 Key ------------------------------

def test_c(browser):
    services = [{"id": "svc-alpha", "base": "https://api.svc-alpha.example/v1", "api": "openai-completions", "hasKey": True, "label": "服务甲"}]
    ctx, page, errors, ext = new_page(browser, {"initialReady": True}, open_js=None)
    try:
        page.evaluate("(svcs) => { window.__dshHandle = window.LingdaDsh.open({apiServices: svcs}); }", services)
        page.wait_for_selector("[data-dsh-view='home']:not([hidden])", timeout=5000)
        page.wait_for_selector(".dsh-svc-card[data-sid='svc-alpha']", timeout=5000)
        imp_btn = page.locator("[data-dsh-import='svc-alpha']")
        expect(imp_btn).to_be_visible()
        imp_btn.click()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_import_service';})")
        imp = [c for c in op_calls(page, "dsh_import_service")][-1]["args"]
        assert imp.get("serviceId") == "svc-alpha" and imp.get("base") == "https://api.svc-alpha.example/v1", imp
        assert "key" not in imp, "dsh_import_service 绝不传 key"

        page.locator("[data-dsh='toggle-manual']").click()
        form = page.locator("#dshManualForm")
        expect(form).to_be_visible()
        page.locator("input[name='dshBase']").fill("https://api.manual.example/v1")

        for bad_key in ("bad key with space", "{{secret:abc123}}"):
            page.locator("input[name='dshKey']").fill(bad_key)
            n_before = len(op_calls(page, "dsh_set_api_key"))
            page.locator("[data-dsh='manual-submit']").click()
            expect(page.locator("[data-dsh-manual-err], .dsh-manual-err").first).not_to_have_text("")
            assert len(op_calls(page, "dsh_set_api_key")) == n_before, "非法 key 不应触发 dsh_set_api_key"

        secret_ok = "sk-live-OK-1234567890abcdef"
        page.evaluate("""(key) => {
          window.__mockFns['op:dsh_set_api_key'] = function (args) {
            window.__capturedKeyArgs = args;
            return {value: {route: 'manual', modelCount: 7, defaultModel: 'model-manual-x'}, delay: 300};
          };
        }""", secret_ok)
        page.locator("input[name='dshKey']").fill(secret_ok)
        page.evaluate("window.__dshLastToast = ''; document.querySelector('.dsh-manual-err, [data-dsh-manual-err]').textContent = '';")
        immediate_val = page.evaluate("""(function () {
          document.querySelector('[data-dsh="manual-submit"]').click();
          return document.querySelector('input[name="dshKey"]').value;
        })()""")
        assert immediate_val == "", "点击提交后 input 必须同步清空，实际: " + repr(immediate_val)
        page.wait_for_function("(window.__dshLastToast || '').indexOf('已导入') !== -1")
        last_toast = page.evaluate("window.__dshLastToast || ''")
        assert "7" in last_toast and "model-manual-x" in last_toast, last_toast
        assert page.evaluate("window.__capturedKeyArgs.key") == secret_ok

        secret_err = "sk-secret-FAIL-9876543210xyz"
        page.evaluate("""(key) => {
          window.__mockFns['op:dsh_set_api_key'] = function (args) {
            return {error: '上游拒绝密钥 ' + key + ' 无效', delay: 20};
          };
        }""", secret_err)
        page.locator("input[name='dshKey']").fill(secret_err)
        page.evaluate("document.querySelector('.dsh-manual-err, [data-dsh-manual-err]').textContent = ''; window.__dshLastToast = '';")
        page.locator("[data-dsh='manual-submit']").click()
        page.wait_for_function('document.querySelector(".dsh-manual-err, [data-dsh-manual-err]").textContent.length > 0 && document.querySelector("input[name=dshKey]").value === ""')
        err_txt = page.locator(".dsh-manual-err, [data-dsh-manual-err]").first.inner_text()
        assert len(err_txt) > 0
        body_txt = page.evaluate("document.body.innerText")
        assert secret_err not in body_txt, "错误后完整 key 泄露到 DOM 文本!"
        assert secret_err not in page.evaluate("document.documentElement.innerHTML"), "完整 key 泄露到 HTML 属性/值!"
        assert "sk-secret-FAIL-9876543210xyz" not in "".join(page.evaluate("window.__toasts")), "完整 key 泄露到 toast!"
        assert "***" in body_txt, "脱敏后的错误提示应包含 ***"
        assert_clean(errors, ext, "C")
    finally:
        ctx.close()
    print("  PASS C 密钥导入（import_service 无 key、非法 key 拦截不发请求、提交同步清空输入、成功 toast 模型数、失败 key 脱敏）")


# ------------------------------ D 连接、会话管理与新建 ------------------------------

def test_d(browser):
    ctx, page, errors, ext = new_page(browser, {"initialReady": False, "bundled": True})
    try:
        page.wait_for_selector("[data-dsh-view='guide']:not([hidden])", timeout=5000)
        conn_btn = page.locator("[data-dsh='connect']").first
        expect(conn_btn).to_be_visible()
        conn_btn.click()
        page.wait_for_selector("[data-dsh-view='home']:not([hidden])", timeout=5000)
        assert len(op_calls(page, "dsh_connect")) >= 1

        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_rpc' && c.args.method==='session/list';})")
        sl = rpc_calls(page, "session/list")[0]
        assert sl["args"]["args"] == {"_request": {}}, sl["args"]

        expect(page.locator(".dsh-s-item[data-sid='s1']")).to_have_count(1)
        expect(page.locator(".dsh-s-item[data-sid='s4']")).to_have_count(1)
        expect(page.locator(".dsh-s-item[data-sid='s2']")).to_have_count(0)
        expect(page.locator(".dsh-s-item[data-sid='s3']")).to_have_count(0)

        page.locator("[data-dsh='toggle-archived']").click()
        expect(page.locator(".dsh-s-item[data-sid='s3']")).to_have_count(1)
        expect(page.locator(".dsh-s-item[data-sid='s2']")).to_have_count(0)
        page.locator("[data-dsh='toggle-archived']").click()
        expect(page.locator(".dsh-s-item[data-sid='s3']")).to_have_count(0)

        # ⋯ 菜单：重命名
        page.locator(".dsh-s-item[data-sid='s1'] button[data-dsh-menu]").click()
        expect(page.locator(".dsh-m-rename")).to_be_visible()
        page.locator(".dsh-m-rename").click()
        rin = page.locator("input[name='dshRenameVal']")
        expect(rin).to_be_visible()
        rin.fill("改名后的主会话")
        page.locator("#dshRenameOk").click()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_rpc' && c.args.method==='session/rename';})")
        ren = rpc_calls(page, "session/rename")[-1]["args"]["args"]
        assert ren == {"request": {"sessionId": "s1", "title": "改名后的主会话"}}, ren
        expect(page.locator(".dsh-s-item[data-sid='s1']")).to_contain_text("改名后的主会话")
        wait_no_layers(page)

        # ⋯ 菜单：分叉
        page.locator(".dsh-s-item[data-sid='s1'] button[data-dsh-menu]").click()
        expect(page.locator(".dsh-m-fork")).to_be_visible()
        page.locator(".dsh-m-fork").click()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_rpc' && c.args.method==='session/fork';})")
        fork_args = rpc_calls(page, "session/fork")[-1]["args"]["args"]
        assert fork_args == {"request": {"sessionId": "s1"}}, fork_args
        page.wait_for_function("(window.__dshLastToast || '').indexOf('已分叉') !== -1")
        assert page.evaluate("window.LingdaDsh._internal.controllers[0].state.view") == "home"
        wait_no_layers(page)

        # ⋯ 菜单：归档与取消归档
        page.locator(".dsh-s-item[data-sid='s4'] button[data-dsh-menu]").click()
        expect(page.locator(".dsh-m-arch")).to_be_visible()
        page.locator(".dsh-m-arch").click()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_rpc' && c.args.method==='workspace/archiveSession';})")
        arch_args = rpc_calls(page, "workspace/archiveSession")[-1]["args"]["args"]
        assert arch_args == {"request": {"sessionId": "s4", "stopActivity": True}}, arch_args
        expect(page.locator(".dsh-s-item[data-sid='s4']")).to_have_count(0)
        page.wait_for_function("(window.__dshLastToast || '').indexOf('已归档') !== -1")
        wait_no_layers(page)
        page.locator("[data-dsh='toggle-archived']").click()
        expect(page.locator(".dsh-s-item[data-sid='s4']")).to_have_count(1)
        page.locator(".dsh-s-item[data-sid='s4'] button[data-dsh-menu]").click()
        expect(page.locator(".dsh-m-arch")).to_be_visible()
        page.locator(".dsh-m-arch").click()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_rpc' && c.args.method==='workspace/unarchiveSession';})")
        unarch_args = rpc_calls(page, "workspace/unarchiveSession")[-1]["args"]["args"]
        assert unarch_args == {"request": {"sessionId": "s4"}}, unarch_args
        wait_no_layers(page)
        page.locator("[data-dsh='toggle-archived']").click()
        expect(page.locator(".dsh-s-item[data-sid='s4']")).to_have_count(1)

        # dsh_safe_delete 三种分支
        page.evaluate("""(function () {
          window.__mockSessions.push(
            {sessionId: 's-del', title: '永久删除目标', updatedAt: 1700000004001},
            {sessionId: 's-arc', title: '降级归档目标', updatedAt: 1700000004002},
            {sessionId: 's-err', title: '失败保留目标', updatedAt: 1700000004003}
          );
          window.__mockFns['op:dsh_safe_delete'] = function (args) {
            if (args.sessionId === 's-del') {
              window.__mockSessions = window.__mockSessions.filter(function (s) { return s.sessionId !== 's-del'; });
              return {value: {ok: true, mode: 'delete'}, delay: 20};
            }
            if (args.sessionId === 's-arc') {
              return {value: {ok: true, mode: 'archive'}, delay: 20};
            }
            return {error: '引擎拒绝删除该会话', delay: 20};
          };
          return window.__dshHandle.refresh();
        })()""")
        for sid in ("s-del", "s-arc", "s-err"):
            expect(page.locator(".dsh-s-item[data-sid='" + sid + "']")).to_have_count(1)

        page.locator(".dsh-s-item[data-sid='s-del'] button[data-dsh-menu]").click()
        page.locator(".dsh-m-del").click()
        expect(page.locator("#dshDelGo")).to_be_visible()
        page.locator("#dshDelGo").click()
        expect(page.locator(".dsh-s-item[data-sid='s-del']")).to_have_count(0)
        page.wait_for_function("(window.__dshLastToast || '').indexOf('已永久删除') !== -1")
        d_args = [c["args"] for c in op_calls(page, "dsh_safe_delete") if c["args"].get("sessionId") == "s-del"]
        assert d_args and d_args[-1] == {"sessionId": "s-del"}, d_args
        wait_no_layers(page)

        page.locator(".dsh-s-item[data-sid='s-arc'] button[data-dsh-menu]").click()
        page.locator(".dsh-m-del").click()
        expect(page.locator("#dshDelGo")).to_be_visible()
        page.locator("#dshDelGo").click()
        page.wait_for_function("(window.__dshLastToast || '').indexOf('安全归档') !== -1")
        assert "已永久删除" not in page.evaluate("window.__dshLastToast")
        wait_no_layers(page)

        page.locator(".dsh-s-item[data-sid='s-err'] button[data-dsh-menu]").click()
        page.locator(".dsh-m-del").click()
        expect(page.locator("#dshDelGo")).to_be_visible()
        page.locator("#dshDelGo").click()
        page.wait_for_function("(window.__dshLastToast || '').indexOf('未删除') !== -1")
        expect(page.locator(".dsh-s-item[data-sid='s-err']")).to_have_count(1)
        wait_no_layers(page)

        # 新建会话：目录选择 + 模型选择 + session/create + session/selectModel
        page.evaluate("""(function () {
          var ctrls = window.LingdaDsh._internal.controllers;
          var ctrl = ctrls[ctrls.length - 1];
          ctrl.state.modelCatalog = {groups: [{id: 'prov-a', name: 'A', models: [{id: 'model-alpha', name: 'Alpha'}, {id: 'model-beta', name: 'Beta'}]}]};
        })()""")
        page.locator("[data-dsh='new-session']").click()
        expect(page.locator(".dsh-new-sheet")).to_be_visible()
        page.locator("[data-dsh='browse-cwd']").click()
        page.wait_for_selector("[data-cwd-dir='0']")
        dir_root_calls = rpc_calls(page, "directoryPicker/list")
        assert len(dir_root_calls) >= 1
        assert "path" not in dir_root_calls[0]["args"]["args"], dir_root_calls[0]["args"]
        page.locator("[data-cwd-dir='0']").click()
        page.wait_for_function('(function(){ var b = document.querySelectorAll("[data-cwd-dir]")[0]; return b && b.textContent.indexOf("sub-app") !== -1; })()')
        dir_calls = rpc_calls(page, "directoryPicker/list")
        assert dir_calls[-1]["args"]["args"] == {"path": "/data/mock/root/proj-dir"}, dir_calls[-1]["args"]
        page.locator("[data-dsh='use-cwd']").click()
        assert page.locator("input[name='dshNewCwd']").input_value() == "/data/mock/root/proj-dir"
        page.select_option("select[name='dshNewModel']", "m1")
        page.locator("#dshCreateOk").click()
        page.wait_for_function("window.LingdaDsh._internal.controllers.some(function(c){return c.state.view === 'chat' && c.state.curId;})")
        new_id = page.evaluate("window.__mockLastCreatedId")
        create_calls = rpc_calls(page, "session/create")
        assert len(create_calls) == 1
        create_args = create_calls[0]["args"]["args"]
        assert create_args["request"]["cwd"] == "/data/mock/root/proj-dir", create_args
        assert "model" not in create_args["request"] and "model" not in create_args, create_args
        sel_calls = rpc_calls(page, "session/selectModel")
        assert sel_calls and sel_calls[-1]["args"]["args"]["request"] == {
            "sessionId": new_id, "provider": "prov-a", "model": "model-beta"
        }, sel_calls
        page.wait_for_function("(id) => window.__mockState.calls.some(function(c){return c.op==='dsh_follow' && c.args.sessionId===id;})", arg=new_id)
        wait_no_layers(page)
        assert_clean(errors, ext, "D")
    finally:
        ctx.close()
    print("  PASS D 连接与会话管理（dsh_connect→home、session/list {_request:{}}、子代理过滤、归档切换、改名/分叉/归档、删除三分支、目录浏览与新建选模型）")


# ------------------------------ E 会话流与 Markdown/工具/发送 ------------------------------

def test_e(browser):
    ctx, page, errors, ext = new_page(browser, {"initialReady": True})
    try:
        page.wait_for_selector("[data-dsh-view='home']:not([hidden])")
        page.evaluate("window.__dshHandle.openSession('s1')")
        page.wait_for_function("window.__dshHandle.ctrl ? window.__dshHandle.ctrl.state.curId === 's1' : window.LingdaDsh._internal.controllers.some(function(c){return c.state.curId==='s1';})")
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_follow';})")
        fol = [c for c in op_calls(page, "dsh_follow") if c["args"].get("sessionId") == "s1"]
        assert fol and fol[-1]["args"] == {"sessionId": "s1", "maxMessages": 80}, fol[-1]["args"]

        records = [
            {"seq": 1, "time": 1, "type": "turn/start", "data": {"turn": 1}},
            {"seq": 2, "time": 2, "type": "user/message", "data": {"role": "user", "content": [{"type": "text", "text": "用户问题原文"}]}},
            {"seq": 3, "time": 3, "type": "assistant/message", "data": {"turn": 1, "step": 1, "message": {"role": "assistant", "content": [{"type": "text", "text": "这是 **粗体词** 测试 <script>window.__xss=1</script> 结束"}]}}},
            {"seq": 4, "time": 4, "type": "tool/call", "data": {"turn": 1, "step": 1, "callId": "call-1", "name": "read_file", "arguments": '{"path":"a.txt"}'}},
        ]
        push_events(page, {
            "kind": "follow", "sessionId": "s1",
            "data": {
                "type": "snapshot", "cursor": 4, "hasMore": False,
                "records": [{"event": r} for r in records],
                "projections": {"values": {"modelSelection": {"provider": "prov-a", "model": "model-alpha"}}},
            },
        })
        expect(page.locator(".dsh-m-md strong").filter(has_text="粗体词").first).to_be_visible()
        expect(page.locator(".dsh-root script")).to_have_count(0)
        assert page.evaluate("typeof window.__xss") == "undefined"
        expect(page.locator(".dsh-msg-user").filter(has_text="用户问题原文")).to_have_count(1)
        tcard = page.locator(".dsh-tool[data-call-id='call-1']")
        expect(tcard.locator(".dsh-t-status")).to_have_text("执行中")
        expect(page.locator("[data-dsh-running]")).to_be_visible()

        follow_event(page, "s1", 5, "tool/result", {
            "turn": 1, "step": 1,
            "message": {"role": "tool", "toolCallId": "call-1", "isError": False, "content": [{"type": "text", "text": "读取成功 ok"}]},
        })
        expect(tcard.locator(".dsh-t-status")).to_have_text("完成")

        # 流式草稿：start + chunk(0,1) + 重复 index 忽略 + end(committed) + 持久消息去重
        push_events(page, {"kind": "follow", "sessionId": "s1", "data": {
            "type": "assistant-stream",
            "frame": {"type": "start", "attemptId": "att-1", "turn": 2, "step": 1, "startedAfterSeq": 5},
        }})
        for idx, txt in ((0, "你好"), (1, "世界"), (0, "重复甲"), (1, "重复乙")):
            push_events(page, {"kind": "follow", "sessionId": "s1", "data": {
                "type": "assistant-stream",
                "frame": {"type": "chunk", "attemptId": "att-1", "index": idx, "chunk": {"type": "text-delta", "text": txt}},
            }})
        expect(page.locator("[data-dsh-msgs-inner]")).to_contain_text("你好世界")
        assert "重复" not in page.locator("[data-dsh-msgs-inner]").inner_text()
        push_events(page, {"kind": "follow", "sessionId": "s1", "data": {
            "type": "assistant-stream",
            "frame": {"type": "end", "attemptId": "att-1", "outcome": {"kind": "committed"}},
        }})
        follow_event(page, "s1", 6, "assistant/message", {
            "turn": 2, "step": 1,
            "message": {"role": "assistant", "content": [{"type": "text", "text": "你好世界"}]},
        })
        page.wait_for_function("(function () { var list = document.querySelectorAll('.dsh-m-md'); var n = 0; for (var i=0;i<list.length;i++) if (list[i].textContent.trim() === '你好世界') n++; return n === 1; })()")
        follow_event(page, "s1", 7, "turn/end", {"turn": 2})
        expect(page.locator("[data-dsh-running]")).to_be_hidden()

        # composer：steer 模式发送、同步清空、乐观渲染与持久 user/message 去重、stop
        page.locator("button.dsh-mode[data-mode='steer']").click()
        assert page.locator("button.dsh-mode[data-mode='steer']").evaluate("el => el.classList.contains('on')")
        page.locator("#dshInput").fill("引导消息ABC")
        imm = page.evaluate('(function () { document.querySelector("[data-dsh=send]").click(); return document.querySelector("#dshInput").value; })()')
        assert imm == "", "发送后输入框应立即清空"
        expect(page.locator(".dsh-msg-user").filter(has_text="引导消息ABC")).to_have_count(1)
        sp = rpc_calls(page, "session/prompt")
        assert len(sp) == 1
        sreq = sp[0]["args"]["args"]["request"]
        assert sreq["sessionId"] == "s1" and sreq["mode"] == "steer", sreq
        assert re.match(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", sreq["requestId"]), sreq["requestId"]
        assert sreq["content"] == [{"type": "text", "text": "引导消息ABC"}], sreq["content"]

        follow_event(page, "s1", 8, "user/message", {
            "role": "user", "content": [{"type": "text", "text": "引导消息ABC"}],
            "source": {"kind": "user", "rpcId": sreq["requestId"]},
        })
        expect(page.locator(".dsh-msg-user").filter(has_text="引导消息ABC")).to_have_count(1)

        page.locator("[data-dsh='stop']").click()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_rpc' && c.args.method==='session/cancel';})")
        assert rpc_calls(page, "session/cancel")[-1]["args"]["args"] == {"request": {"sessionId": "s1"}}

        # workRequest 优先路径与回退路径切换验证
        wr = page.evaluate("""(async function () {
          var ctrl0Calls = window.__mockState.calls.length;
          window.__wrSeen = [];
          window.workRequest = function (name, args) { window.__wrSeen.push(name); return Promise.resolve({ok: true, viaWorkRequest: true}); };
          var r1 = await window.LingdaDsh._internal.request('dsh_state', {});
          delete window.workRequest;
          var r2 = await window.LingdaDsh._internal.request('dsh_state', {});
          var nativeOps = window.__mockState.calls.slice(ctrl0Calls).map(function (c) { return c.op; });
          return {r1: r1, r2: r2, wrSeen: window.__wrSeen, nativeOps: nativeOps, workRequestGone: typeof window.workRequest !== 'function'};
        })()""")
        assert wr["r1"].get("viaWorkRequest") is True and wr["wrSeen"] == ["dsh_state"], wr
        assert wr["workRequestGone"] and "dsh_state" in wr["nativeOps"], wr
        assert_clean(errors, ext, "E")
    finally:
        ctx.close()
    print("  PASS E 会话跟随流（dsh_follow、snapshot markdown 粗体与 XSS 净化、tool 状态流转、流式草稿与去重、turn/end、steer 发送同步清空与 rpcId 去重、stop、workRequest 优先级）")


# ------------------------------ F 模型 / 权限 / 目标 ------------------------------

def test_f(browser):
    ctx, page, errors, ext = new_page(browser, {"initialReady": True})
    try:
        page.wait_for_selector("[data-dsh-view='home']:not([hidden])")
        page.evaluate("window.__dshHandle.openSession('s1')")
        expect(page.locator("[data-dsh='pick-model']")).to_be_visible()
        page.locator("[data-dsh='pick-model']").click()
        expect(page.locator(".lopt[data-value='m2']")).to_be_visible()
        assert len(rpc_calls(page, "session/modelCatalog")) >= 1
        page.locator(".lopt[data-value='m2']").click()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_rpc' && c.args.method==='session/selectModel';})")
        msel = rpc_calls(page, "session/selectModel")[-1]["args"]["args"]["request"]
        assert msel == {"sessionId": "s1", "provider": "prov-b", "model": "model-gamma"}, msel
        wait_no_layers(page)

        # 危险权限：二次确认 + 勾选框初始禁用 + commands/execute 平铺参数
        page.locator("[data-dsh='pick-permission']").click()
        expect(page.locator(".lopt[data-value='danger-full-access']")).to_be_visible()
        page.locator(".lopt[data-value='danger-full-access']").click()
        expect(page.locator("#dshPermOk")).to_be_visible()
        expect(page.locator("#dshPermOk")).to_be_disabled()
        assert len(rpc_calls(page, "commands/execute")) == 0
        page.evaluate("document.querySelector('.ld-check-input').click()")
        expect(page.locator("#dshPermOk")).to_be_enabled()
        page.locator("#dshPermOk").click()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_rpc' && c.args.method==='commands/execute';})")
        ce = rpc_calls(page, "commands/execute")[-1]["args"]["args"]
        assert ce == {"agentId": "s1", "line": "/permission danger-full-access", "submittedAttachments": []}, ce
        wait_no_layers(page)

        # 只读权限直接切换不弹确认
        page.locator("[data-dsh='pick-permission']").click()
        expect(page.locator(".lopt[data-value='read-only']")).to_be_visible()
        page.locator(".lopt[data-value='read-only']").click()
        page.wait_for_function("window.__mockState.calls.filter(function(c){return c.op==='dsh_rpc' && c.args.method==='commands/execute';}).length >= 2")
        ce2 = rpc_calls(page, "commands/execute")[-1]["args"]["args"]
        assert ce2 == {"agentId": "s1", "line": "/permission read-only", "submittedAttachments": []}, ce2
        assert page.locator("#dshPermOk").count() == 0
        wait_no_layers(page)

        # Goal 栏：目标文本、暂停/恢复/清除的 ref {id, revision} 与界面更新
        gbox = page.locator("[data-dsh-goal]")
        expect(gbox).to_be_visible()
        expect(gbox.locator(".dsh-goal-obj")).to_contain_text("完成集成测试目标")
        page.locator("[data-dsh='goal-pause']").click()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_rpc' && c.args.method==='goals/pause';})")
        gp = [c["args"]["args"] for c in rpc_calls(page, "goals/pause")][-1]
        assert gp == {"agentId": "s1", "ref": {"id": "g-1", "revision": 1}}, gp
        expect(page.locator("[data-dsh='goal-resume']")).to_be_visible()

        page.locator("[data-dsh='goal-resume']").click()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_rpc' && c.args.method==='goals/resume';})")
        gr = [c["args"]["args"] for c in rpc_calls(page, "goals/resume")][-1]
        assert gr == {"agentId": "s1", "ref": {"id": "g-1", "revision": 2}}, gr
        expect(page.locator("[data-dsh='goal-pause']")).to_be_visible()

        page.locator("[data-dsh='goal-clear']").click()
        expect(page.locator("#dshGoalClearOk")).to_be_visible()
        page.locator("#dshGoalClearOk").click()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_rpc' && c.args.method==='goals/clear';})")
        gc = [c["args"]["args"] for c in rpc_calls(page, "goals/clear")][-1]
        assert gc == {"agentId": "s1", "ref": {"id": "g-1", "revision": 3}}, gc
        expect(gbox).to_be_hidden()
        wait_no_layers(page)
        assert_clean(errors, ext, "F")
    finally:
        ctx.close()
    print("  PASS F 模型/权限/目标（modelCatalog 分组选择、危险权限勾选确认平铺 commands/execute、read-only 直接切换、goal 目标显示与 pause/resume/clear ref）")


# ------------------------------ G 审批卡 ------------------------------

def test_g(browser):
    ctx, page, errors, ext = new_page(browser, {"initialReady": True})
    try:
        page.wait_for_selector("[data-dsh-view='home']:not([hidden])")
        page.evaluate("window.__dshHandle.openSession('s1')")
        expect(page.locator("[data-dsh-approvals]")).to_be_attached()

        emit_approval(page, "ap-1", "s1")
        emit_approval(page, "ap-2", "s-other-99")
        emit_approval(page, "ap-1", "s1")  # 重复 eventId 去重
        expect(page.locator(".dsh-ap")).to_have_count(2)
        card2 = page.locator(".dsh-ap[data-eid='ap-2']")
        expect(card2.locator(".dsh-ap-from")).not_to_have_text("")
        expect(card2.locator("[data-ap-go]")).to_be_visible()
        expect(page.locator(".dsh-ap[data-eid='ap-1'] .dsh-ap-reason")).to_contain_text("中文审批原因说明")
        assert "English reason fallback" not in page.locator(".dsh-ap[data-eid='ap-1'] .dsh-ap-reason").inner_text()

        # allowOnce 双击（含绕过 disabled 的重复触发）只发一次，成功后移除
        page.evaluate("""(function () {
          window.__mockFns['op:dsh_waterfall_result'] = function (args) {
            if (args.eventId === 'ap-fail') return {error: '模拟结果提交失败', delay: 20};
            return {value: {ok: true}, delay: 200};
          };
        })()""")
        page.evaluate("""(function () {
          var b = document.querySelector(".dsh-ap[data-eid='ap-1'] button[data-ap='allowOnce']");
          b.click();
          b.click();
          b.disabled = false;
          b.click();
        })()""")
        w1 = wf_for(page, "ap-1")
        assert len(w1) == 1, "双击必须只发一次 waterfall result: " + repr(w1)
        assert w1[0]["args"]["outcome"] == {"kind": "result", "value": "allowed-once"}, w1[0]["args"]
        expect(page.locator(".dsh-ap[data-eid='ap-1']")).to_have_count(0)

        # 跨会话卡直接 reject
        page.locator(".dsh-ap[data-eid='ap-2'] button[data-ap='reject']").click()
        expect(page.locator(".dsh-ap[data-eid='ap-2']")).to_have_count(0)
        w2 = wf_for(page, "ap-2")
        assert len(w2) == 1 and w2[0]["args"]["outcome"] == {"kind": "result", "value": "rejected"}, w2

        # pass -> outcome {kind: 'next'}
        emit_approval(page, "ap-pass", "s1")
        page.locator(".dsh-ap[data-eid='ap-pass'] button[data-ap='pass']").click()
        expect(page.locator(".dsh-ap[data-eid='ap-pass']")).to_have_count(0)
        w3 = wf_for(page, "ap-pass")
        assert len(w3) == 1 and w3[0]["args"]["outcome"] == {"kind": "next"}, w3

        # waterfall-cancel 移除卡片且不发结果
        emit_approval(page, "ap-cancel", "s1")
        expect(page.locator(".dsh-ap[data-eid='ap-cancel']")).to_have_count(1)
        push_events(page, {"kind": "waterfall-cancel", "eventId": "ap-cancel"})
        expect(page.locator(".dsh-ap[data-eid='ap-cancel']")).to_have_count(0)
        assert len(wf_for(page, "ap-cancel")) == 0

        # 提交失败保留卡片、按钮恢复可用、显示错误文案
        emit_approval(page, "ap-fail", "s1")
        page.locator(".dsh-ap[data-eid='ap-fail'] button[data-ap='allowOnce']").click()
        expect(page.locator(".dsh-ap[data-eid='ap-fail'] .dsh-ap-err")).not_to_have_text("")
        expect(page.locator(".dsh-ap[data-eid='ap-fail']")).to_have_count(1)
        expect(page.locator(".dsh-ap[data-eid='ap-fail'] button[data-ap='allowOnce']")).to_be_enabled()

        # 持久事件 approval/asked 不产生审批卡
        follow_event(page, "s1", 50, "approval/asked", {"callId": "c-ask", "reason": "持久事件不应建卡"})
        expect(page.locator(".dsh-ap")).to_have_count(1)
        assert_clean(errors, ext, "G")
    finally:
        ctx.close()
    print("  PASS G 审批（去重、跨会话徽标/按钮、displayReason.zh 优先、allowOnce 双击只发一次、reject/pass、waterfall-cancel、失败保留恢复、approval/asked 不建卡）")


# ------------------------------ H 提问卡 ------------------------------

def test_h(browser):
    ctx, page, errors, ext = new_page(browser, {"initialReady": True})
    try:
        page.wait_for_selector("[data-dsh-view='home']:not([hidden])")
        page.evaluate("window.__dshHandle.openSession('s1')")
        expect(page.locator("[data-dsh-qs]")).to_be_attached()

        # 单选自动提交 B，selected 存 label 且无 custom
        emit_question(page, "q-single", [{"id": "qid-a", "question": "选择选项", "options": [{"label": "A", "description": "甲"}, {"label": "B", "description": "乙"}]}])
        page.locator(".dsh-qcard[data-eid='q-single'] button.dsh-q-opt[data-opt='1']").click()
        expect(page.locator(".dsh-qcard[data-eid='q-single']")).to_have_count(0)
        w1 = wf_for(page, "q-single")
        assert len(w1) == 1
        ans1 = w1[0]["args"]["outcome"]
        assert ans1["kind"] == "result" and ans1["value"]["answers"][0]["selected"] == ["B"], ans1
        assert "custom" not in ans1["value"]["answers"][0]

        # 多选 A,C 只在 submit 时发 RPC
        emit_question(page, "q-multi", [{"id": "qid-m", "question": "多选", "multiSelect": True, "options": [{"label": "A"}, {"label": "B"}, {"label": "C"}]}])
        card_m = page.locator(".dsh-qcard[data-eid='q-multi']")
        card_m.locator("button.dsh-q-opt[data-opt='0']").click()
        card_m.locator("button.dsh-q-opt[data-opt='2']").click()
        assert len(wf_for(page, "q-multi")) == 0, "多选未提交前不应发 RPC"
        card_m.locator("button.dsh-q-submit").click()
        expect(card_m).to_have_count(0)
        ans_m = wf_for(page, "q-multi")[0]["args"]["outcome"]["value"]["answers"][0]
        assert sorted(ans_m["selected"]) == ["A", "C"] and "custom" not in ans_m, ans_m

        # 自定义回答：selected 为空数组、custom 为未 trim 原文
        emit_question(page, "q-custom", [{"id": "qc", "question": "自定义问题", "options": [{"label": "A"}]}])
        card_c = page.locator(".dsh-qcard[data-eid='q-custom']")
        card_c.locator("input.dsh-q-custom").fill("  自定义原文保留空格  ")
        card_c.locator("button.dsh-q-submit").click()
        expect(card_c).to_have_count(0)
        ans_c = wf_for(page, "q-custom")[0]["args"]["outcome"]["value"]["answers"][0]
        assert ans_c["selected"] == [] and ans_c["custom"] == "  自定义原文保留空格  ", ans_c

        # 拒绝回答
        emit_question(page, "q-rej", [{"id": "qr", "question": "拒绝测试", "options": [{"label": "A"}]}])
        page.locator(".dsh-qcard[data-eid='q-rej'] button.dsh-q-reject").click()
        expect(page.locator(".dsh-qcard[data-eid='q-rej']")).to_have_count(0)
        out_r = wf_for(page, "q-rej")[0]["args"]["outcome"]
        assert out_r["kind"] == "rejected" and out_r["error"]["name"] == "UserQuestionError", out_r

        # plan-review：detail 经 mdHtml 渲染、普通选项不发 RPC、批准发 intent.approve
        emit_question(page, "q-plan", [{
            "id": "qp", "question": "审阅计划", "detail": "请查看 **计划详情加粗**",
            "intent": {"kind": "plan-review", "approve": "批准执行方案"},
            "options": [{"label": "修改后再审"}, {"label": "批准执行方案"}],
        }])
        card_p = page.locator(".dsh-qcard[data-eid='q-plan']")
        expect(card_p.locator(".dsh-q-detail strong")).to_have_text("计划详情加粗")
        card_p.locator("button.dsh-q-opt[data-opt='0']").click()
        assert len(wf_for(page, "q-plan")) == 0, "plan-review 普通选项点击不应直接发 RPC"
        card_p.locator("button.dsh-q-approve").click()
        expect(card_p).to_have_count(0)
        ans_p = wf_for(page, "q-plan")[0]["args"]["outcome"]["value"]["answers"][0]
        assert ans_p["selected"] == ["批准执行方案"], ans_p

        # 限时提问：attach、倒计时、remainingMs=0 触发 ASK_TIMED_OUT 一次并移除
        emit_question(page, "q-timed", [{"id": "qt", "question": "限时回答", "options": [{"label": "甲"}, {"label": "乙"}]}],
                      extra={"wait": {"callId": "call-t1", "timed": True}})
        expect(page.locator(".dsh-qcard[data-eid='q-timed']")).to_be_visible()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_attach_question' && c.args.sessionId==='s1' && c.args.callId==='call-t1';})")
        push_events(page, {"kind": "question-wait", "sessionId": "s1", "callId": "call-t1", "data": {"remainingMs": 5000}})
        expect(page.locator(".dsh-qcard[data-eid='q-timed'] .dsh-q-timer")).to_contain_text("剩余")
        expect(page.locator(".dsh-qcard[data-eid='q-timed'] .dsh-q-timer")).to_contain_text("5")
        push_events(page, {"kind": "question-wait", "sessionId": "s1", "callId": "call-t1", "data": {"remainingMs": 0}})
        expect(page.locator(".dsh-qcard[data-eid='q-timed']")).to_have_count(0)
        page.wait_for_timeout(300)
        wts = wf_for(page, "q-timed")
        assert len(wts) == 1, "超时必须且只发一次结果: " + repr(wts)
        out_t = wts[0]["args"]["outcome"]
        assert out_t["kind"] == "rejected" and out_t["error"]["name"] == "UserQuestionError" and out_t["error"]["code"] == "ASK_TIMED_OUT", out_t

        # question-wait-end 移除卡片且不发 waterfall 结果
        emit_question(page, "q-we", [{"id": "qwe", "question": "等待结束", "options": [{"label": "甲"}]}],
                      extra={"wait": {"callId": "call-we", "timed": True}})
        expect(page.locator(".dsh-qcard[data-eid='q-we']")).to_be_visible()
        push_events(page, {"kind": "question-wait-end", "sessionId": "s1", "callId": "call-we"})
        expect(page.locator(".dsh-qcard[data-eid='q-we']")).to_have_count(0)
        assert len(wf_for(page, "q-we")) == 0

        # 问题的 waterfall-cancel 也不发结果
        emit_question(page, "q-wc", [{"id": "qwc", "question": "取消问题", "options": [{"label": "甲"}]}])
        expect(page.locator(".dsh-qcard[data-eid='q-wc']")).to_be_visible()
        push_events(page, {"kind": "waterfall-cancel", "eventId": "q-wc"})
        expect(page.locator(".dsh-qcard[data-eid='q-wc']")).to_have_count(0)
        assert len(wf_for(page, "q-wc")) == 0

        # continued 提问：走 userQuestions/answer RPC 而非 waterfall result
        page.evaluate("window.LingdaDsh._internal.openContinuedQuestion({sessionId: 's1', callId: 'cont-call-1', questions: [{id: 'cq1', question: '继续补充问题', options: [{label: '选甲'}, {label: '选乙'}]}]});")
        cont_card = page.locator(".dsh-qcard[data-eid='cont-cont-call-1']")
        expect(cont_card).to_be_visible()
        wf_before = len(wf_calls(page))
        cont_card.locator("button.dsh-q-opt[data-opt='1']").click()
        expect(cont_card).to_have_count(0)
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_rpc' && c.args.method==='userQuestions/answer';})")
        uq = rpc_calls(page, "userQuestions/answer")[-1]["args"]["args"]
        assert uq == {"agentId": "s1", "callId": "cont-call-1", "answer": {"answers": [{"id": "cq1", "selected": ["选乙"]}]}}, uq
        assert len(wf_calls(page)) == wf_before, "continued 回答不得调用 waterfall result"
        assert_clean(errors, ext, "H")
    finally:
        ctx.close()
    print("  PASS H 提问（单选 B 无 custom、多选 A/C 提交、custom 原文、reject UserQuestionError、plan-review detail/批准、timed attach/倒计时/ASK_TIMED_OUT、wait-end 移除、continued userQuestions/answer）")


# ------------------------------ I 受控终端与文件子视图 ------------------------------

def test_i(browser):
    ctx, page, errors, ext = new_page(browser, {"initialReady": True})
    try:
        page.wait_for_selector("[data-dsh-view='home']:not([hidden])")
        page.evaluate("window.__dshHandle.openSession('s1')")
        page.locator("[data-dsh='open-term']").click()
        expect(page.locator("[data-dsh-sub='term']")).to_be_visible()

        page.locator("[data-dsh='term-start']").click()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_term_open';})")
        t_open = op_calls(page, "dsh_term_open")[-1]["args"]
        assert t_open.get("sessionId") == "s1" and "cols" in t_open and "rows" in t_open, t_open
        page.wait_for_function("!!window.LingdaDsh._internal.controllers[0].state.term.id")
        tid = page.evaluate("window.LingdaDsh._internal.controllers[0].state.term.id")
        assert tid, "dsh_term_open 返回 id 后应写入 term.id"

        page.locator("[data-tkey='up']").click()
        page.locator("[data-tkey='ctrl-c']").click()
        page.wait_for_function("window.__mockState.calls.filter(function(c){return c.op==='dsh_term_input';}).length >= 2")
        tin = op_calls(page, "dsh_term_input")
        assert tin[0]["args"] == {"id": tid, "data": chr(27) + "[A"}, tin[0]["args"]
        assert tin[1]["args"] == {"id": tid, "data": chr(3)}, tin[1]["args"]

        page.evaluate("window.__preDom = document.querySelector('pre.dsh-term-out'); window.__inDom = document.querySelector('input.dsh-term-in');")
        after_val = page.evaluate('(function () { var i = document.querySelector("input.dsh-term-in"); i.value = "ls -la"; document.querySelector("[data-dsh=term-send]").click(); return i.value; })()')
        assert after_val == "", "term-send 后输入框必须同步清空"
        page.wait_for_function("(id) => window.__mockState.calls.some(function(c){return c.op==='dsh_term_input' && c.args.id===id && c.args.data==='ls -la'+String.fromCharCode(13);})", arg=tid)

        push_events(page, {"kind": "terminal", "id": tid, "data": {"type": "output", "sequence": 1, "data": chr(27) + "[32mhello-ansi" + chr(27) + "[0m\r\n"}})
        expect(page.locator("pre.dsh-term-out")).to_contain_text("hello-ansi")
        pre_txt = page.locator("pre.dsh-term-out").text_content()
        assert chr(27) not in pre_txt, "终端输出渲染到 pre.textContent 前必须剥离 ANSI 控制序列"
        assert page.evaluate("document.querySelector('pre.dsh-term-out') === window.__preDom && document.querySelector('input.dsh-term-in') === window.__inDom"), "终端 pre/input DOM 引用不得被重建"

        push_events(page, {"kind": "terminal", "id": tid, "data": {"type": "end"}})
        expect(page.locator("[data-dsh-term-status]")).to_contain_text("终端已结束")
        expect(page.locator("pre.dsh-term-out")).to_contain_text("hello-ansi")

        page.locator("[data-dsh='term-stop']").click()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_term_close';})")
        assert any(c["args"].get("id") == tid for c in op_calls(page, "dsh_term_close"))

        # 文件子视图顺带覆盖（列表参数 workspaceFileScopeId + '@' 引用）
        page.locator("[data-dsh-sub='term'] [data-dsh='close-sub']").click()
        expect(page.locator("[data-dsh-sub='term']")).to_be_hidden()
        page.locator("[data-dsh='open-files']").click()
        expect(page.locator("[data-dsh-sub='files']")).to_be_visible()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_rpc' && c.args.method==='workspaceFiles/list';})")
        fl = rpc_calls(page, "workspaceFiles/list")[-1]["args"]["args"]
        assert fl.get("workspaceFileScopeId") == "s1" and fl.get("path") == ".", fl
        expect(page.locator(".dsh-f-row")).to_have_count(2)
        page.locator("button.dsh-f-at").last.click()
        assert "@" in page.locator("#dshInput").input_value()

        all_ops = page.evaluate("window.__mockState.calls.map(function(c) { return c.op; })")
        assert all(op.startswith("dsh_") for op in all_ops), "终端/控制通道只能使用 dsh_* 原生 op: " + repr(set(all_ops))
        assert_clean(errors, ext, "I")
    finally:
        ctx.close()
    print("  PASS I 受控终端（term_open/输入方向键 Ctrl-C/send 同步清空、pre 与 input DOM 引用不变、ANSI 剥离、end 状态、term_close、文件列表与 @ 引用、全部原生 op 均为 dsh_*）")


# ------------------------------ J 断线重连与 Back 层级 ------------------------------

def test_j(browser):
    ctx, page, errors, ext = new_page(browser, {"initialReady": True})
    try:
        page.wait_for_selector("[data-dsh-view='home']:not([hidden])")
        page.evaluate("window.__dshHandle.openSession('s1')")
        push_events(page, {"kind": "follow", "sessionId": "s1", "data": {
            "type": "snapshot", "cursor": 2, "hasMore": False,
            "records": [{"event": {"seq": 1, "time": 1, "type": "user/message", "data": {"content": [{"type": "text", "text": "断线前的消息"}]}}}],
            "projections": {"values": {}},
        }})
        expect(page.locator(".dsh-msg-user").filter(has_text="断线前的消息")).to_have_count(1)

        n_conn = len(op_calls(page, "dsh_connect"))
        n_fol = len(op_calls(page, "dsh_follow"))
        push_events(page, {"kind": "mux-closed", "reason": "测试断线"})
        expect(page.locator("[data-dsh-conn-banner]")).to_be_visible()
        expect(page.locator(".dsh-msg-user").filter(has_text="断线前的消息")).to_have_count(1)

        page.wait_for_function("(n) => window.__mockState.calls.filter(function(c){return c.op==='dsh_connect';}).length > n", arg=n_conn, timeout=3500)
        page.wait_for_function("(n) => window.__mockState.calls.filter(function(c){return c.op==='dsh_follow';}).length > n", arg=n_fol, timeout=3500)
        expect(page.locator("[data-dsh-conn-banner]")).to_be_hidden()
        assert [c for c in op_calls(page, "dsh_follow") if c["args"].get("sessionId") == "s1"][-1]["args"]["sessionId"] == "s1"

        # 手动断开不再自动重连
        page.evaluate("window.__onBack()")
        expect(page.locator("[data-dsh='disconnect']").first).to_be_visible()
        n_conn2 = len(op_calls(page, "dsh_connect"))
        page.locator("[data-dsh='disconnect']").first.click()
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_disconnect';})")
        page.wait_for_timeout(1600)
        assert len(op_calls(page, "dsh_connect")) == n_conn2, "手动断开后不得自动发起 dsh_connect"
        assert_clean(errors, ext, "J-reconnect")
    finally:
        ctx.close()

    # Back 层级（overlay 独占注册 BackDispatcher，绝不改 window.__onBack）
    ctx, page, errors, ext = new_page(
        browser, {"initialReady": True},
        open_js="window.__dshHandle = window.LingdaDsh.open({onClose: function () { window.__closeCalls++; }});",
    )
    try:
        page.wait_for_selector("[data-dsh-view='home']:not([hidden])")
        page.evaluate("window.__backRef0 = window.__onBack; null")
        page.evaluate("window.__dshHandle.openSession('s1')")
        page.locator("[data-dsh='open-term']").click()
        expect(page.locator("[data-dsh-sub='term']")).to_be_visible()

        # 1) 弹出的 LayerStack modal 优先于 overlay 子视图被 Back 关闭
        page.evaluate("window.LayerStack.modal({title: '叠层测试', html: '<p id=bdLayerBody>内容</p>'});")
        expect(page.locator(".ld-modal")).to_be_visible()
        expect(page.locator(".dsh-overlay")).to_be_visible()
        page.evaluate("window.__onBack()")
        expect(page.locator(".ld-modal")).to_have_count(0)
        expect(page.locator(".dsh-overlay")).to_be_visible()
        assert page.evaluate("window.LingdaDsh._internal.controllers[0].state.subview") == "term"

        # 2) 子视图 -> 3) chat -> 4) home -> 关闭 overlay
        assert page.evaluate("window.__onBack()") in (True, 1)
        page.wait_for_function("window.LingdaDsh._internal.controllers[0].state.subview === ''")
        assert page.evaluate("window.LingdaDsh._internal.controllers[0].state.view") == "chat"
        expect(page.locator(".dsh-overlay")).to_be_visible()

        assert page.evaluate("window.__onBack()") in (True, 1)
        page.wait_for_function("window.LingdaDsh._internal.controllers[0].state.view === 'home'")
        expect(page.locator("[data-dsh-view='home']")).to_be_visible()
        expect(page.locator(".dsh-overlay")).to_be_visible()
        assert page.evaluate("window.__closeCalls") == 0

        assert page.evaluate("window.__onBack()") in (True, 1)
        page.wait_for_function("document.querySelectorAll('.dsh-overlay').length === 0")
        assert page.evaluate("window.__closeCalls") == 1, "用户 Back 关闭 overlay 应恰好调用一次 opts.onClose"
        assert page.evaluate("window.__onBack === window.__backRef0"), "window.__onBack 引用不得被改写"

        # 编程 close 不触发 onClose，且 open/close 都不改 __onBack
        page.evaluate("window.__dshHandle = window.LingdaDsh.open({onClose: function () { window.__closeCalls++; }});")
        expect(page.locator(".dsh-overlay")).to_be_visible()
        page.evaluate("window.LingdaDsh.close()")
        page.wait_for_function("document.querySelectorAll('.dsh-overlay').length === 0")
        assert page.evaluate("window.__closeCalls") == 1
        assert page.evaluate("window.__onBack === window.__backRef0")
        assert_clean(errors, ext, "J-back")
    finally:
        ctx.close()
    print("  PASS J 断线与 Back（mux-closed 保留消息与横幅、自动 dsh_connect 并重新 dsh_follow、手动断开不重连；modal→子视图→chat→home→overlay Back 逐级、onClose 一次、__onBack 不变）")


# ------------------------------ K 共存、三档视口与对比度 ------------------------------

def test_k(browser):
    # K1 真实 index.html 共存与 LingdaDsh.open/close
    ctx, page, errors, ext = new_page(browser, {"initialReady": True}, index_mode=True, open_js=None)
    try:
        page.wait_for_function("!!(window.Chat && window.LayerStack && window.LingdaDsh)", timeout=25000)
        n_script = page.evaluate("Array.prototype.filter.call(document.querySelectorAll('script'), function (s) { return (s.getAttribute('src') || '').indexOf('dsh-agent.js') !== -1; }).length")
        assert n_script == 1, "index.html 应只引入一次 dsh-agent.js: " + str(n_script)
        page.evaluate("window.__backRefIdx = window.__onBack; null")
        page.evaluate("window.__idxHandle = window.LingdaDsh.open({});")
        expect(page.locator(".dsh-overlay")).to_be_visible()
        assert page.evaluate("window.__onBack === window.__backRefIdx")
        assert page.evaluate("typeof window.Chat === 'object' && typeof window.LayerStack === 'object'")
        page.evaluate("window.LingdaDsh.close()")
        page.wait_for_function("document.querySelectorAll('.dsh-overlay').length === 0")
        assert page.evaluate("window.__onBack === window.__backRefIdx")
        assert_clean(errors, ext, "K-index.html")
    finally:
        ctx.close()

    # K2/K3 三档视口无横向溢出 + 浅深主题对比度
    long_token = "SuperLongUnbrokenTokenWithoutAnySpace0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ" * 6
    sessions = [
        {"sessionId": "s1", "title": "超长会话标题" + long_token, "updatedAt": 1700000001000},
        {"sessionId": "s4", "title": "普通会话", "updatedAt": 1700000003000},
    ]
    ctx, page, errors, ext = new_page(browser, {"initialReady": True, "sessions": sessions})
    try:
        page.wait_for_selector("[data-dsh-view='home']:not([hidden])")
        page.evaluate("window.__dshHandle.openSession('s1')")
        expect(page.locator("[data-dsh-approvals]")).to_be_attached()

        code_block = "```python\nfor item in range(100): print('" + long_token + "')\n```"
        md_text = "**加粗内容** 与普通段落 " + long_token + " 以及 `inline" + long_token + "`\n\n" + code_block
        push_events(page, {"kind": "follow", "sessionId": "s1", "data": {
            "type": "snapshot", "cursor": 3, "hasMore": False,
            "records": [
                {"event": {"seq": 1, "time": 1, "type": "user/message", "data": {"content": [{"type": "text", "text": long_token}]}}},
                {"event": {"seq": 2, "time": 2, "type": "assistant/message", "data": {"turn": 1, "step": 1, "message": {"content": [{"type": "text", "text": md_text}]}}}},
            ],
            "projections": {"values": {}},
        }})
        emit_approval(page, "ap-k", "s1", req_over={"toolName": "very_long_tool_name_" + long_token, "displayReason": {"zh": "长审批理由 " + long_token}})
        emit_question(page, "q-k", [{
            "id": "qk1", "question": "长问题文本 " + long_token, "detail": "说明 **重点** " + long_token,
            "options": [{"label": "超长选项 " + long_token}, {"label": "乙"}],
        }])
        expect(page.locator(".dsh-ap[data-eid='ap-k']")).to_be_visible()
        expect(page.locator(".dsh-qcard[data-eid='q-k']")).to_be_visible()

        viewports = [(360, 740), (390, 844), (412, 915)]

        def overflow_check(tag):
            metrics = page.evaluate("""(function () {
              var root = document.querySelector('.dsh-root');
              return {docW: document.documentElement.scrollWidth, bodyW: document.body.scrollWidth, winW: window.innerWidth, rootW: root ? root.scrollWidth : 0};
            })()""")
            assert metrics["docW"] <= metrics["winW"] + 1, tag + " document 横向溢出: " + repr(metrics)
            assert metrics["bodyW"] <= metrics["winW"] + 1, tag + " body 横向溢出: " + repr(metrics)
            assert metrics["rootW"] <= metrics["winW"] + 1, tag + " .dsh-root 横向溢出: " + repr(metrics)

        def cards_bounds_check(tag):
            bad = page.evaluate("""(function () {
              var out = [];
              document.querySelectorAll('.dsh-ap, .dsh-qcard, .dsh-composer, .dsh-chat-hd').forEach(function (el) {
                var st = getComputedStyle(el);
                if (st.display === 'none' || el.hidden) return;
                var r = el.getBoundingClientRect();
                if (r.width > 0 && (r.left < -1 || r.right > window.innerWidth + 1)) out.push([el.className, r.left, r.right, window.innerWidth]);
              });
              return out;
            })()""")
            assert not bad, tag + " 卡片/容器超出视口边界: " + repr(bad[:3])

        for w, h in viewports:
            page.set_viewport_size({"width": w, "height": h})
            overflow_check("chat %dx%d" % (w, h))
            cards_bounds_check("chat %dx%d" % (w, h))

        contrast_expr = "(function () {" + CONTRAST_JS + """
  var out = {};
  var root = document.querySelector('.dsh-root');
  var visBtns = [];
  root.querySelectorAll('.dsh-btn-primary').forEach(function (b) {
    if (b.getClientRects().length > 0) visBtns.push(b);
  });
  out.primaryCount = visBtns.length;
  out.buttons = visBtns.map(function (b) { return ratio(getComputedStyle(b).color, effBg(b)); });
  out.rootText = ratio(getComputedStyle(root).color, effBg(root));
  var bodyEl = root.querySelector('.dsh-m-md') || root.querySelector('.dsh-q-text');
  out.bodyText = bodyEl ? ratio(getComputedStyle(bodyEl).color, effBg(bodyEl)) : out.rootText;
  return out;
})()"""
        for theme in ("light", "dark"):
            page.evaluate("(t) => { document.documentElement.setAttribute('data-theme', t); document.body.setAttribute('data-theme', t); }", theme)
            page.wait_for_timeout(50)
            ratios = page.evaluate(contrast_expr)
            assert ratios["primaryCount"] >= 1, theme + " 主题下应有可见主按钮"
            for br in ratios["buttons"]:
                assert br >= 4.5, theme + " 主按钮对比度不足: " + str(ratios)
            assert ratios["rootText"] >= 4.5, theme + " 根文本对比度不足: " + repr(ratios)
            assert ratios["bodyText"] >= 4.5, theme + " 正文对比度不足: " + repr(ratios)

        page.evaluate("document.documentElement.setAttribute('data-theme', 'light'); document.body.setAttribute('data-theme', 'light');")
        page.evaluate("window.__onBack()")
        expect(page.locator("[data-dsh-view='home']")).to_be_visible()
        for w, h in viewports:
            page.set_viewport_size({"width": w, "height": h})
            overflow_check("home %dx%d" % (w, h))
        assert_clean(errors, ext, "K-responsive")
    finally:
        ctx.close()
    print("  PASS K 共存/响应式/对比度（真实 index.html Chat+LayerStack+LingdaDsh 共存与 __onBack 不变、360/390/412 首页与会话含长代码/审批/提问卡无横向溢出、浅深色按钮与正文对比度 >= 4.5）")


# ------------------------------ L 首次初始化引导（自动解压进度 / 空错误条 / 超时） ------------------------------

def test_l(browser):
    src = JS_FILE.read_text(encoding="utf-8")
    assert "if (op === 'dsh_connect') return 600000;" in src, "dsh_connect 超时应为 600000ms"
    css = CSS_FILE.read_text(encoding="utf-8")
    assert ".dsh-guide-err[hidden]" in css and ".dsh-guide-err:empty" in css, "空错误条应有 CSS 双保险隐藏"

    # L1: 未连接 guide：无空红条、按钮文案、等待连接文案
    ctx, page, errors, ext = new_page(browser)
    try:
        page.wait_for_selector("[data-dsh-view='guide']:not([hidden])", timeout=5000)
        err_box = page.locator("[data-dsh-view='guide'] .dsh-guide-err")
        expect(err_box).to_be_hidden()
        assert page.locator("[data-dsh-view='guide'] .dsh-guide-err").count() == 1
        assert page.locator("[data-dsh-view='guide'] .dsh-guide-err").get_attribute("hidden") is not None
        assert "等待连接" in page.locator("[data-dsh-view='guide'] .dsh-progress-text").inner_text()
        assert "启动并连接本机 DSH" in page.locator("[data-dsh='connect']").inner_text()
        assert "首次初始化 Linux 运行环境" in page.locator("[data-dsh-view='guide'] .dsh-guide-desc").inner_text()
        assert_clean(errors, ext, "L1-guide")
    finally:
        ctx.close()

    # L2: 点击连接后自动进入引擎启动/解压进度（installPhase + progress 来自 dsh_state），完成后进 home
    ctx, page, errors, ext = new_page(browser)
    try:
        page.wait_for_selector("[data-dsh-view='guide']:not([hidden])", timeout=5000)
        page.evaluate("""(function () {
          window.__mockDshExtra = {linuxReady: false, linuxBundled: true, installPhase: '正在启动本机 DSH 引擎', progress:1};
          window.__mockFns['op:dsh_connect'] = function () { return {delay: 2600, value: {ready: true, connected: true, clientId: 'mock-client', generation: 2}}; };
        })()""")
        page.locator("[data-dsh='connect']").click()
        page.wait_for_function("(function(){var e=document.querySelector('[data-dsh-view=guide] .dsh-progress-text');return e && e.textContent.indexOf('正在启动本机 DSH 引擎')>=0;})()", timeout=3000)
        txt = page.locator("[data-dsh-view='guide'] .dsh-progress-text").inner_text()
        assert "正在启动本机 DSH 引擎 1%" in txt and "100%" not in txt, txt
        expect(page.locator("[data-dsh-view='guide'] .dsh-guide-err")).to_be_hidden()
        assert page.locator("[data-dsh='connect']").is_disabled()
        page.evaluate("window.__mockDshExtra = {linuxReady: false, linuxBundled: true, installPhase: '正在展开 Linux 运行环境', progress: 42};")
        page.wait_for_function("(function(){var e=document.querySelector('[data-dsh-view=guide] .dsh-progress-text');return e && e.textContent.indexOf('42%')>=0;})()", timeout=4000)
        txt2 = page.locator("[data-dsh-view='guide'] .dsh-progress-text").inner_text()
        assert "正在展开 Linux 运行环境 42%" in txt2, txt2
        fill = page.locator("[data-dsh-view='guide'] .dsh-progress-fill").get_attribute("style") or ""
        assert "width:42%" in fill.replace(" ", ""), fill
        expect(page.locator("[data-dsh-view='guide'] .dsh-guide-err")).to_be_hidden()
        page.wait_for_selector("[data-dsh-view='home']:not([hidden])", timeout=8000)
        assert page.evaluate("window.LingdaDsh._internal.controllers[0].state.guidePct") is None
        assert_clean(errors, ext, "L2-progress")
    finally:
        ctx.close()

    # L3: 连接失败（如未准备 Linux / 启动超时）显示清晰错误条与重试按钮，不再是空红条
    ctx, page, errors, ext = new_page(browser)
    try:
        page.wait_for_selector("[data-dsh-view='guide']:not([hidden])", timeout=5000)
        page.evaluate("""(function () {
          window.__mockFns['op:dsh_connect'] = function () { return {delay: 30, error: '请先在工具中准备 Linux'}; };
        })()""")
        page.locator("[data-dsh='connect']").click()
        page.wait_for_selector("[data-dsh-view='guide'] .dsh-guide-err:not([hidden])", timeout=5000)
        expect(page.locator("[data-dsh-view='guide'] .dsh-guide-err")).to_be_visible()
        et = page.locator("[data-dsh-view='guide'] .dsh-guide-err").inner_text()
        assert "请先在工具中准备 Linux" in et, et
        assert "重试连接" in page.locator("[data-dsh='connect']").inner_text()
        assert page.locator("[data-dsh-view='guide'] .dsh-guide-err").get_attribute("hidden") is None
        assert_clean(errors, ext, "L3-error")
    finally:
        ctx.close()
    print("  PASS L 首次初始化引导（空错误条隐藏、dsh_connect 600s 超时、启动/解压百分比文案与进度条、失败错误条与重试）")


def test_m(browser):
    ctx, page, errors, ext = new_page(browser, {"initialReady": True})
    try:
        page.wait_for_selector("[data-dsh-view='home']:not([hidden])")
        page.evaluate("window.__dshHandle.openSession('s1')")
        page.wait_for_function("window.__dshHandle.ctrl ? window.__dshHandle.ctrl.state.curId === 's1' : window.LingdaDsh._internal.controllers.some(function(c){return c.state.curId==='s1';})")
        page.wait_for_function("window.__mockState.calls.some(function(c){return c.op==='dsh_follow';})")

        # M1: 引擎返回 ok 但 accepted:false → 移除待确认、恢复输入、toast 明确原因
        page.evaluate("(function () { window.__mockFns['rpc:session/prompt'] = function () { return {delay: 20, value: {accepted: false, reason: 'session/agent-busy'}}; }; })()")
        page.locator("#dshInput").fill("被拒绝的消息")
        page.locator("[data-dsh='send']").click()
        page.wait_for_function("window.__mockState.toasts.some(function(t){return t.indexOf('发送失败')>=0 && t.indexOf('session/agent-busy')>=0;})")
        assert page.locator("#dshInput").input_value() == "被拒绝的消息"
        assert page.locator(".dsh-pending").count() == 0
        assert page.evaluate("window.LingdaDsh._internal.controllers[0].state.pendingPrompts.length") == 0

        # M2: 回执缺少 accepted → 同样拒绝并提示
        page.evaluate("(function () { window.__mockState.toasts.length = 0; window.__mockFns['rpc:session/prompt'] = function () { return {delay: 20, value: {}}; }; })()")
        page.locator("#dshInput").fill("空回执消息")
        page.locator("[data-dsh='send']").click()
        page.wait_for_function("window.__mockState.toasts.some(function(t){return t.indexOf('发送失败')>=0 && t.indexOf('引擎未受理该消息')>=0;})")
        assert page.locator("#dshInput").input_value() == "空回执消息"
        assert page.locator(".dsh-pending").count() == 0

        # M3: accepted:true 保留待确认，投影确认后移除；turn/end 错误原因显示在对话中
        page.evaluate("(function () { window.__mockState.toasts.length = 0; window.__mockFns['rpc:session/prompt'] = function () { return {delay: 20, value: {accepted: true}}; }; })()")
        page.locator("#dshInput").fill("你好")
        page.locator("[data-dsh='send']").click()
        page.wait_for_function("window.LingdaDsh._internal.controllers[0].state.pendingPrompts.length === 1")
        assert page.locator(".dsh-pending").count() == 1
        req = rpc_calls(page, "session/prompt")[-1]["args"]["args"]["request"]
        follow_event(page, "s1", 100, "turn/start", {"turn": 1})
        follow_event(page, "s1", 101, "user/message", {"role": "user", "content": [{"type": "text", "text": "你好"}], "source": {"kind": "user", "rpcId": req["requestId"]}})
        expect(page.locator(".dsh-msg-user").filter(has_text="你好")).to_have_count(1)
        assert page.locator(".dsh-pending").count() == 0
        follow_event(page, "s1", 102, "turn/end", {"turn": 1, "reason": {"kind": "error", "error": {"message": "401 Invalid API Key"}}})
        expect(page.locator(".dsh-turn-err")).to_be_visible()
        assert "401 Invalid API Key" in page.locator(".dsh-turn-err").inner_text()
        expect(page.locator("[data-dsh-running]")).to_be_hidden()

        # M4: 下一轮正常结束清除错误提示并显示回复
        follow_event(page, "s1", 103, "turn/start", {"turn": 2})
        expect(page.locator(".dsh-turn-err")).to_have_count(0)
        follow_event(page, "s1", 104, "assistant/message", {"turn": 2, "step": 1, "message": {"role": "assistant", "content": [{"type": "text", "text": "你好，我在。"}]}})
        follow_event(page, "s1", 105, "turn/end", {"turn": 2, "reason": {"kind": "completed"}})
        expect(page.locator(".dsh-m-md").filter(has_text="你好，我在。")).to_be_visible()
        expect(page.locator(".dsh-turn-err")).to_have_count(0)
        assert_clean(errors, ext, "M-prompt-receipt")
    finally:
        ctx.close()
    print("  PASS M 发送回执与回合错误（accepted:false/缺 accepted 移除待确认并提示、accepted:true 投影确认、turn/end 错误显示与下一轮清除）")


def test_n(browser):
    # Force the last progress read to land after the connect reply.
    ctx, page, errors, ext = new_page(browser)
    try:
        page.wait_for_selector("[data-dsh-view='guide']:not([hidden])")
        page.evaluate("""() => {
          __mockFns['op:dsh_state'] = (_, id) => {window.lateState=id; return {manual:true};};
        }""")
        page.locator("[data-dsh='connect']").click()
        page.wait_for_selector("[data-dsh-view='home']:not([hidden])")
        page.evaluate("() => __manualReplies[lateState]({value:{ready:false, connected:false, generation:1, progress:33}})")
        st=page.evaluate("LingdaDsh._internal.controllers[0].state")
        assert st['conn']['ready'] and st['conn']['connected'] and st['conn']['generation']==2, 'late progress overrode a connected engine'
        assert st['guidePct'] is None
        # An in-flight reconnect must not undo an explicit disconnect.
        page.evaluate("""() => {
          __mockFns['op:dsh_connect'] = (_, id) => {window.lateConnect=id; return {manual:true};};
        }""")
        push_events(page, {"kind":"mux-closed","reason":"test offline"})
        page.wait_for_function('window.lateConnect',timeout=4000)
        # The independent ready event can precede the connect RPC response.
        push_events(page, {"kind":"ready","generation":2,"clientId":"mock-client"})
        page.locator("[data-dsh='disconnect']").first.click()
        page.wait_for_function("window.__mockState.calls.some(c=>c.op==='dsh_disconnect')")
        page.evaluate("() => __manualReplies[lateConnect]({value:{ready:true,connected:true,generation:3}})")
        st=page.evaluate("LingdaDsh._internal.controllers[0].state")
        assert not st['wantConnected'] and not st['conn']['connected'] and not st['conn']['ready']
        assert st['conn']['generation']!=3, 'reconnect result escaped manual disconnect'
        expect(page.locator("[data-dsh-view='guide']")).to_be_visible()
        assert_clean(errors,ext,'N-late-replies')
    finally:
        ctx.close()
    print('  PASS N late progress and reconnect replies cannot undo the current user choice')


def main():
    with sync_playwright() as p:
        launch_kw = {"headless": True}
        if Path(EDGE_PATH).is_file():
            launch_kw["executable_path"] = EDGE_PATH
        browser = p.chromium.launch(**launch_kw)
        tests = [
            ("A", test_a), ("B", test_b), ("C", test_c), ("D", test_d), ("E", test_e),
            ("F", test_f), ("G", test_g), ("H", test_h), ("I", test_i), ("J", test_j), ("K", test_k), ("L", test_l), ("M", test_m), ("N", test_n),
        ]
        passed = []
        try:
            for name, fn in tests:
                print("[运行] " + name, flush=True)
                fn(browser)
                passed.append(name)
        finally:
            browser.close()
    print("全部通过: " + ", ".join(passed) + " (%d/%d) -> 100%% PASS" % (len(passed), len(tests)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
