# -*- coding: utf-8 -*-
"""「我的」页本机 DSH 卡片状态轮询回归（web/js/views-more.js 的 probeMineDsh）。

运行：
    python -X utf8 -B tools/test-mine-dsh-status.py

做法：Python 本地静态 HTTP 服务只托管最小测试页与真实的 web/js/views-more.js；
测试页 mock window.Core / Usage / Extra / LingdaIcon / RegistrationPage / workRequest，
通过 registerMoreViews(...).mine() 渲染真实「我的」页触发闭包内的 probeMineDsh()。
Playwright route 仅放行本地测试源，其余请求一律 abort。

场景：
  A. starting -> ready：前 3 次启动中（期间反复替换 #mineDshState 为全新同名节点），
     第 4 次运行中；终态后等待超过两个默认间隔，请求数不再增长。
  B. phase=error 且 linuxReady=true：显示「连接中断」而非「可启动」，最多 9 次请求后彻底停止。
  C. phase=idle 且 linuxReady=true：显示「可启动」，非终态继续轮询。
  D. 离开页面（移除 #mineDshState）后不再发后续 dsh_state 请求。
  E. workRequest reject：显示「待检测」并按间隔重试，恢复 ready 后进入「运行中」并停止。
  F. 无 workRequest 时不宣称已运行，不再引导用户到旧控制台。
  G. 响应为 null：显示「未启动」。
  H. 兼容 {value: state} 包装：显示「运行中」。
  I. 重复进入「我的」页：清掉上一轮未触发的 timer，不并发叠加请求。
  J. 旧一轮在途请求晚到：不覆盖新一轮轮询状态。
"""
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"

HARNESS_HTML = """<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>mine-dsh-status harness</title><link rel="icon" href="data:,"></head>
<body>
<div id="page"></div>
<script>
window.__dshCalls = [];
window.__dshHandler = null;
window.Core = {
  esc: function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); },
  settings: { theme: 'auto' }
};
window.Usage = {
  accounts: [], results: {},
  get: function () { return null; },
  all: function () { return []; },
  refreshAccount: function () { return Promise.resolve({ ok: true }); }
};
window.Extra = {};
window.LingdaIcon = function () { return '<svg></svg>'; };
window.RegistrationPage = {
  avatar: function () { return ''; },
  label: function () { return ''; },
  showIdentity: function () {},
  showAccount: function () {}
};
window.workRequest = function (op, params, timeout) {
  var n = window.__dshCalls.length + 1;
  window.__dshCalls.push({ op: op, params: params, timeout: timeout, at: Date.now() });
  if (typeof window.__dshHandler === 'function') return window.__dshHandler(n);
  return Promise.resolve({ ready: false, connected: false, phase: 'starting', linuxReady: true });
};
window.__renderMine = function () {
  var api = window.registerMoreViews({
    page: document.getElementById('page'),
    toast: function () {},
    openSheet: function () {},
    closeSheet: function () {},
    confirmSheet: function () {},
    render: function () {},
    go: function () {},
    pickDlg: function () {}
  });
  window.__mineApi = api;
  api.mine();
};
</script>
<script src="/web/js/views-more.js"></script>
</body></html>
"""


class HarnessHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlparse(self.path).path
        if path in ("/", "/harness.html"):
            body = HARNESS_HTML.encode("utf-8")
            ctype = "text/html; charset=utf-8"
        elif path == "/web/js/views-more.js":
            body = (WEB / "js" / "views-more.js").read_bytes()
            ctype = "application/javascript; charset=utf-8"
        elif path == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
            return
        else:
            self.send_response(404)
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        pass


SNAPSHOT_JS = """() => {
  var s = document.getElementById('mineDshState');
  var sub = document.getElementById('mineDshSub');
  var dot = document.getElementById('mineDshDot');
  return {
    state: s ? s.textContent : null,
    sub: sub ? sub.textContent : null,
    dot: dot ? dot.className : null,
    calls: window.__dshCalls.length,
    replaced: window.__dshReplaced || 0,
    sameFresh: !!s && s === window.__lastFreshNode,
    connected: !!(s && s.isConnected)
  };
}"""


def snapshot(page):
    return page.evaluate(SNAPSHOT_JS)


def new_page(browser, origin):
    page = browser.new_page(viewport={"width": 390, "height": 844})
    page.set_default_timeout(10000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    local_netloc = urlparse(origin).netloc

    def only_local(route):
        u = urlparse(route.request.url)
        if u.scheme in ("data", "blob", "about") or (u.scheme in ("http", "https") and u.netloc == local_netloc):
            route.continue_()
        else:
            route.abort()

    page.route("**/*", only_local)
    page.goto(origin + "/harness.html", wait_until="load")
    page.wait_for_function("typeof window.registerMoreViews === 'function'")
    return page, errors


def scenario_a(browser, origin):
    page, errors = new_page(browser, origin)
    page.evaluate("""() => {
      window.__dshReplaced = 0;
      window.__lastFreshNode = null;
      window.__dshHandler = function (n) {
        if (n <= 3) {
          var old = document.getElementById('mineDshState');
          if (old && old.parentNode) {
            var fresh = document.createElement('span');
            fresh.id = 'mineDshState';
            fresh.textContent = '检测中';
            old.parentNode.replaceChild(fresh, old);
            window.__lastFreshNode = fresh;
            window.__dshReplaced++;
          }
          return { ready: false, connected: false, phase: 'starting', linuxReady: true };
        }
        return { ready: true, connected: true, phase: 'ready', linuxReady: true };
      };
    }""")
    page.evaluate("window.__renderMine()")
    page.wait_for_function("document.getElementById('mineDshState') && document.getElementById('mineDshState').textContent === '启动中'")
    a1 = snapshot(page)
    assert a1["state"] == "启动中" and a1["sub"] == "正在启动本机引擎…" and a1["dot"] == "mt-dot", a1
    # 等第 3 次 starting 落到被替换后的最新节点上
    page.wait_for_function("window.__dshCalls.length >= 3 && window.__dshReplaced === 3 && document.getElementById('mineDshState').textContent === '启动中'")
    a3 = snapshot(page)
    assert a3["state"] == "启动中" and a3["sameFresh"] is True and a3["connected"] is True, a3
    # 第 4 次 ready 发生在约 4.5s 后，超过旧实现 2.5s 的两次探测窗口
    page.wait_for_function("document.getElementById('mineDshState') && document.getElementById('mineDshState').textContent === '运行中'", timeout=15000)
    a4 = snapshot(page)
    assert a4["state"] == "运行中" and a4["sub"] == "本机引擎已就绪，点击继续对话", a4
    assert "ok" in a4["dot"].split(), a4
    assert a4["calls"] == 4 and a4["replaced"] == 3 and a4["sameFresh"] is True and a4["connected"] is True, a4
    calls_info = page.evaluate("window.__dshCalls.map(function (c) { return { op: c.op, timeout: c.timeout, keys: Object.keys(c.params || {}).length, at: c.at }; })")
    assert all(c["op"] == "dsh_state" and c["timeout"] == 8000 and c["keys"] == 0 for c in calls_info), calls_info
    gaps = [calls_info[i]["at"] - calls_info[i - 1]["at"] for i in range(1, len(calls_info))]
    assert all(g >= 1300 for g in gaps), gaps
    assert calls_info[3]["at"] - calls_info[0]["at"] >= 3000, gaps
    page.wait_for_timeout(3600)
    a5 = snapshot(page)
    assert a5["calls"] == 4, a5
    assert a5["state"] == "运行中" and a5["sub"] == "本机引擎已就绪，点击继续对话" and "ok" in a5["dot"].split(), a5
    assert not errors, errors
    page.close()
    print("A OK starting->ready：跨 2.5s 持续轮询、替换节点后仍更新、终态后停止（calls=4, gaps=%s）" % gaps)


def scenario_b(browser, origin):
    page, errors = new_page(browser, origin)
    page.evaluate("""() => {
      window.__dshHandler = function () {
        return { ready: false, connected: false, phase: 'error', linuxReady: true };
      };
    }""")
    page.evaluate("window.__renderMine()")
    page.wait_for_function("document.getElementById('mineDshState') && document.getElementById('mineDshState').textContent === '连接中断'")
    b1 = snapshot(page)
    assert b1["state"] == "连接中断" and b1["state"] != "可启动", b1
    assert b1["sub"] == "点击查看或重新连接本机引擎" and b1["dot"] == "mt-dot", b1
    # 第 9 次请求发生在 8 * 1.5s = 12s
    page.wait_for_function("window.__dshCalls.length === 9", timeout=25000)
    b9 = snapshot(page)
    assert b9["calls"] == 9 and b9["state"] == "连接中断" and b9["sub"] == "点击查看或重新连接本机引擎" and b9["dot"] == "mt-dot", b9
    page.wait_for_timeout(3600)
    b10 = snapshot(page)
    assert b10["calls"] == 9, b10
    assert not errors, errors
    page.close()
    print("B OK error+linuxReady：显示连接中断而非可启动，最多 9 次请求后彻底停止（calls=9）")


def scenario_c(browser, origin):
    page, errors = new_page(browser, origin)
    page.evaluate("""() => {
      window.__dshHandler = function () {
        return { ready: false, connected: false, phase: 'idle', linuxReady: true };
      };
    }""")
    page.evaluate("window.__renderMine()")
    page.wait_for_function("document.getElementById('mineDshState') && document.getElementById('mineDshState').textContent === '可启动'")
    c1 = snapshot(page)
    assert c1["state"] == "可启动" and c1["sub"] == "本机环境已就绪，点击开始对话" and c1["dot"] == "mt-dot", c1
    page.wait_for_timeout(1800)
    c2 = snapshot(page)
    assert c2["calls"] >= 2, c2
    assert not errors, errors
    page.close()
    print("C OK idle+linuxReady：显示可启动，非终态继续轮询（calls>=2）")


def scenario_d(browser, origin):
    page, errors = new_page(browser, origin)
    page.evaluate("""() => {
      window.__dshHandler = function () {
        return { ready: false, connected: false, phase: 'starting', linuxReady: true };
      };
    }""")
    page.evaluate("window.__renderMine()")
    page.wait_for_function("window.__dshCalls.length === 1 && document.getElementById('mineDshState') && document.getElementById('mineDshState').textContent === '启动中'")
    d1 = snapshot(page)
    assert d1["state"] == "启动中" and d1["calls"] == 1, d1
    page.evaluate("var s = document.getElementById('mineDshState'); if (s && s.parentNode) s.parentNode.removeChild(s);")
    assert page.evaluate("document.getElementById('mineDshState') === null") is True
    page.wait_for_timeout(3600)
    d2 = snapshot(page)
    assert d2["calls"] == 1 and d2["state"] is None, d2
    assert not errors, errors
    page.close()
    print("D OK 离开页面移除 #mineDshState 后不再发后续请求（calls=1）")


def scenario_e(browser, origin):
    page, errors = new_page(browser, origin)
    page.evaluate("""() => {
      window.__dshHandler = function (n) {
        if (n <= 2) return Promise.reject(new Error('dsh_state failed'));
        return { ready: true, connected: true, phase: 'ready', linuxReady: true };
      };
    }""")
    page.evaluate("window.__renderMine()")
    page.wait_for_function("document.getElementById('mineDshState') && document.getElementById('mineDshState').textContent === '待检测'")
    e1 = snapshot(page)
    assert e1["state"] == "待检测" and e1["sub"] == "点击查看或启动本机 DSH" and e1["dot"] == "mt-dot", e1
    page.wait_for_function("document.getElementById('mineDshState') && document.getElementById('mineDshState').textContent === '运行中'", timeout=12000)
    e3 = snapshot(page)
    assert e3["state"] == "运行中" and e3["sub"] == "本机引擎已就绪，点击继续对话" and "ok" in e3["dot"].split(), e3
    assert e3["calls"] == 3, e3
    page.wait_for_timeout(3600)
    e4 = snapshot(page)
    assert e4["calls"] == 3, e4
    assert not errors, errors
    page.close()
    print("E OK reject：显示待检测并按间隔重试，恢复 ready 后进入运行中并停止（calls=3）")


def scenario_f(browser, origin):
    page, errors = new_page(browser, origin)
    page.evaluate("() => { window.workRequest = undefined; }")
    page.evaluate("window.__renderMine()")
    f1 = snapshot(page)
    assert f1["state"] == "暂不可用" and f1["sub"] == "当前版本未包含本机 DSH" and f1["dot"] == "mt-dot", f1
    assert f1["calls"] == 0, f1
    assert not errors, errors
    page.close()
    print("F OK 无 workRequest 时准确提示不可用")


def scenario_g(browser, origin):
    page, errors = new_page(browser, origin)
    page.evaluate("() => { window.__dshHandler = function () { return null; }; }")
    page.evaluate("window.__renderMine()")
    page.wait_for_function("document.getElementById('mineDshState') && document.getElementById('mineDshState').textContent === '未启动'")
    g1 = snapshot(page)
    assert g1["state"] == "未启动" and g1["sub"] == "点击查看或启动本机 DSH" and g1["dot"] == "mt-dot", g1
    assert not errors, errors
    page.close()
    print("G OK null 响应：未启动")


def scenario_h(browser, origin):
    page, errors = new_page(browser, origin)
    page.evaluate("""() => {
      window.__dshHandler = function () {
        return { value: { ready: true, connected: true, phase: 'ready', linuxReady: true }, error: null };
      };
    }""")
    page.evaluate("window.__renderMine()")
    page.wait_for_function("document.getElementById('mineDshState') && document.getElementById('mineDshState').textContent === '运行中'")
    h1 = snapshot(page)
    assert h1["state"] == "运行中" and h1["sub"] == "本机引擎已就绪，点击继续对话" and "ok" in h1["dot"].split(), h1
    assert h1["calls"] == 1, h1
    assert not errors, errors
    page.close()
    print("H OK {value:state} 兼容解析：运行中")


def scenario_engine(browser, origin):
    page, errors = new_page(browser, origin)
    page.evaluate("""() => {
      window.__dshHandler = n => ({ ready:false, connected:false, phase:'idle',
        linuxReady:true, enginePhase:window.__dshCalls.length < 2 ? 'starting' : 'ready' });
      window.__renderMine();
    }""")
    page.wait_for_function("document.getElementById('mineDshState').textContent === '启动中'")
    page.wait_for_function("document.getElementById('mineDshState').textContent === '运行中'")
    assert snapshot(page)['calls'] == 2
    assert not errors, errors
    page.close()
    print("PASS direct RPC engine state without event subscription")


def scenario_i(browser, origin):
    page, errors = new_page(browser, origin)
    page.evaluate("""() => {
      window.__dshHandler = function () {
        return { ready: false, connected: false, phase: 'starting', linuxReady: true };
      };
    }""")
    page.evaluate("window.__renderMine()")
    page.wait_for_function("window.__dshCalls.length === 1")
    page.wait_for_timeout(300)
    page.evaluate("window.__mineApi.mine()")
    page.wait_for_function("window.__dshCalls.length === 2")
    # 第一轮 timer 本应在约 1.5s 触发；第二轮首次重试在约 1.8s。
    # 若入口未清旧 timer，2.3s 时会有 4 次请求；清理后应只有第二轮自身产生的第 3 次。
    page.wait_for_timeout(2000)
    i1 = snapshot(page)
    assert i1["calls"] == 3, i1
    assert i1["state"] == "启动中" and i1["sub"] == "正在启动本机引擎…", i1
    assert not errors, errors
    page.close()
    print("I OK 重复进入：清掉上一轮 timer，不并发叠加请求（calls=3）")


def scenario_j(browser, origin):
    page, errors = new_page(browser, origin)
    page.evaluate("""() => {
      window.__pending = [];
      window.__dshHandler = function (n) {
        if (n === 1) return new Promise(function (resolve) { window.__pending.push(resolve); });
        return { ready: false, connected: false, phase: 'starting', linuxReady: true };
      };
    }""")
    page.evaluate("window.__renderMine()")
    page.wait_for_function("window.__dshCalls.length === 1")
    page.wait_for_timeout(200)
    page.evaluate("window.__mineApi.mine()")
    page.wait_for_function("window.__dshCalls.length === 2")
    page.wait_for_function("document.getElementById('mineDshState') && document.getElementById('mineDshState').textContent === '启动中'")
    page.evaluate("() => { var r = window.__pending.shift(); r({ ready: true, connected: true, phase: 'ready', linuxReady: true }); }")
    page.wait_for_timeout(300)
    j1 = snapshot(page)
    assert j1["state"] == "启动中" and j1["calls"] == 2, j1
    assert not errors, errors
    page.close()
    print("J OK 旧一轮在途回调失效：不覆盖新一轮轮询状态")


def main():
    server = ThreadingHTTPServer(("127.0.0.1", 0), HarnessHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    origin = "http://127.0.0.1:%d" % port
    try:
        with sync_playwright() as p:
            launch_kw = {"headless": True}
            if Path(EDGE).is_file():
                launch_kw["executable_path"] = EDGE
            browser = p.chromium.launch(**launch_kw)
            try:
                scenario_a(browser, origin)
                scenario_b(browser, origin)
                scenario_c(browser, origin)
                scenario_d(browser, origin)
                scenario_e(browser, origin)
                scenario_f(browser, origin)
                scenario_g(browser, origin)
                scenario_h(browser, origin)
                scenario_engine(browser, origin)
                scenario_i(browser, origin)
                scenario_j(browser, origin)
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=3)
    print("PASS tools/test-mine-dsh-status.py")


if __name__ == "__main__":
    main()
