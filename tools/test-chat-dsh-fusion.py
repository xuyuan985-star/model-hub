"""DSH 深度融合离线测试：本机 DSH 作为灵搭当前对话的执行引擎（无独立分段/独立页）。"""
import importlib.util
import json
import re
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("layer_stack_helpers", str(HERE / "test-layer-stack.py"))
tls = importlib.util.module_from_spec(spec)
sys.modules["layer_stack_helpers"] = tls
spec.loader.exec_module(tls)

MOCK_JS = r"""
window.__dshCalls = [];
window.__wfResults = [];
window.__dshPrompts = [];
window.__dshCreated = 0;
window.__termInputs = [];
window.__mockSelectCalls = [];
window.__mockFailSelectModel = false;
function __rec(type, seq, data) { return { event: { type: type, seq: seq, time: 1700000000000 + seq, data: data } }; }
window.__rec = __rec;
window.__asstMsg = function (seq, turn, step, text) {
  var part = { type: 'text', text: text };
  var msg = { role: 'assistant', content: [part] };
  return __rec('assistant/message', seq, { turn: turn, step: step, message: msg });
};
window.__usrMsg = function (seq, rpcId, text) {
  var part = { type: 'text', text: text };
  var src = { kind: 'user', rpcId: rpcId };
  var msg = { role: 'user', source: src, content: [part] };
  return __rec('user/message', seq, { message: msg });
};
window.__evWrap = function (sessionId, e) { return { kind: 'follow', sessionId: sessionId, data: { type: 'event', event: e } }; };
window.__streamWrap = function (sessionId, frame) { return { kind: 'follow', sessionId: sessionId, data: { type: 'assistant-stream', frame: frame } }; };
window.__chunk = function (sessionId, attId, idx, chunk) { return window.__streamWrap(sessionId, { type: 'chunk', attemptId: attId, index: idx, chunk: chunk }); };
window.workRequest = function (op, args, timeoutMs) {
  window.__dshCalls.push({ op: op, args: args, timeout: timeoutMs || 0 });
  var P = function (v) { return Promise.resolve(v); };
  if (op === 'dsh_state' || op === 'dsh_connect') return P({ ready: true, connected: true, phase: 'ready', clientId: 'cid1', generation: 1, port: 40735, origin: 'http://127.0.0.1:40735' });
  if (op === 'dsh_follow') {
    var sid = args.sessionId;
    setTimeout(function () {
      var snap = { type: 'snapshot', cursor: 3, records: [
        __rec('turn/start', 1, { turn: 0 }),
        __asstMsg(2, 0, 1, '这是 DSH 历史回复'),
        __rec('turn/end', 3, { turn: 0 })
      ], projections: { values: { title: 'DSH 会话', running: false } } };
      window.__dshNativeEvent([{ kind: 'follow', sessionId: sid, data: snap }]);
    }, 15);
    return P({ sessionId: sid, following: true });
  }
  if (op === 'dsh_unfollow') return P({});
  if (op === 'dsh_waterfall_result') { window.__wfResults.push({ eventId: args.eventId, outcome: args.outcome }); return P({ ok: true }); }
  if (op === 'dsh_attach_question') return P({ attached: true });
  if (op === 'dsh_detach_question') return P({ attached: false });
  if (op === 'dsh_term_open') return P({ id: 'term-1', termId: 'term-1', sessionId: args.sessionId, attached: true });
  if (op === 'dsh_term_input') {
    window.__termInputs.push(args);
    setTimeout(function () { window.__dshNativeEvent([{ kind: 'terminal', id: args.id, data: { type: 'output', data: 'echo:' + args.data } }]); }, 10);
    return P({ ok: true });
  }
  if (op === 'dsh_term_close') return P({ closed: true, id: args.id });
  if (op === 'dsh_rpc') {
    var m = args.method, a = args.args || {};
    if (m === 'session/modelCatalog') return P({ groups: [{ id: 'llm-local', name: '本机模型服务', models: [{ id: 'minimax-m4', name: 'MiniMax M4' }, { id: 'k3', name: 'Kimi K3' }] }], default: { provider: 'llm-local', model: 'minimax-m4' } });
    if (m === 'session/create') { window.__dshCreated += 1; return P({ sessionId: 'dsh-s-' + window.__dshCreated }); }
    if (m === 'session/selectModel') {
      var smReq = (a && a.request) || {};
      window.__mockSelectCalls.push({ provider: smReq.provider, model: smReq.model, sessionId: smReq.sessionId || '' });
      if (window.__mockFailSelectModel) return Promise.reject(new Error('model not found: ' + smReq.provider + '/' + smReq.model));
      return P({ ok: true });
    }
    if (m === 'session/prompt') { window.__dshPrompts.push(a.request); return P({ requestId: a.request.requestId }); }
    if (m === 'session/cancel') return P({ ok: true });
    if (m === 'commands/execute') return P({ result: { text: '上下文已压缩' } });
    if (m === 'workspaceFiles/list') {
      if (a.path === '.' || !a.path) return P({ path: '.', entries: [{ name: 'src', type: 'directory' }, { name: 'README.md', type: 'file', size: 2048 }, { name: 'hello.py', type: 'file', size: 12 }] });
      return P({ path: a.path, entries: [{ name: 'main.py', type: 'file', size: 512 }] });
    }
    if (m === 'workspaceFiles/read') {
      if (a.path === 'hello.py') return P({ text: 'print(1)', offset: 1, lines: 1, eof: true });
      return P({ text: 'print("hello DSH")\n', offset: 1, lines: 1, eof: true });
    }
  }
  return P({});
};
"""


def push_events(page, events):
    page.evaluate("(evs) => window.__dshNativeEvent(evs)", events)


def cur_info(page):
    return page.evaluate("""() => {
      var h = Chat._internal.dshHost, s = h.cur();
      return {
        engine: s.engine, dshSessionId: s.dshSessionId || '', title: s.title || '',
        msgs: s.msgs.map(function (m) { return { role: m.role, content: m.content || '', tools: (m.dshTools || []).map(function(t){return {name:t.name,status:t.status,output:t.output};}) }; }),
        busy: ChatDshFusion.isBusy(s)
      };
    }""")




def tail_state(page):
    return page.evaluate("""() => {
      var layer = document.querySelector('.ch:not([hidden])');
      var s = Chat._internal.dshHost.cur();
      var last = s.msgs.length ? s.msgs[s.msgs.length - 1] : null;
      var msgs = layer ? Array.prototype.slice.call(layer.querySelectorAll('.ch-body > .ch-msg')) : [];
      var tail = msgs.length ? msgs[msgs.length - 1] : null;
      var bub = tail ? tail.querySelector('.ch-bub') : null;
      return {
        msgCount: s.msgs.length,
        lastRole: last ? last.role : '',
        lastContent: last ? String(last.content || '') : '',
        lastStreaming: !!(last && last.streaming),
        waiting: ChatDshFusion.isWaiting(s),
        busy: ChatDshFusion.isBusy(s),
        domCount: msgs.length,
        tailMi: tail ? tail.getAttribute('data-mi') : null,
        tailCls: tail ? tail.className : '',
        tailText: bub ? String(bub.textContent || '').trim() : '',
        tailHasTyping: !!(tail && tail.querySelector('.ch-typing')),
        tailIsTypingOnly: !!(tail && bub && bub.querySelector('.ch-typing') && !bub.querySelector('.ch-md'))
      };
    }""")


def assert_tail_not_orphan(tail, tag):
    assert tail["lastRole"] == "assistant", f"{tag} 末条应为 assistant: {tail}"
    assert tail["waiting"] is False, f"{tag} 末条为 assistant 时 isWaiting 必须为 false: {tail}"
    assert tail["lastStreaming"] is False, f"{tag} 已完成的 assistant 气泡不应残留 streaming 打字态: {tail}"
    assert tail["tailHasTyping"] is False and tail["tailIsTypingOnly"] is False, f"{tag} 末尾出现孤立 typing 空壳: {tail}"
    assert tail["tailText"] != "", f"{tag} 末尾出现空 ch-bub: {tail}"
    assert tail["domCount"] == tail["msgCount"], f"{tag} 列表尾部多出额外气泡节点: dom={tail['domCount']} msgs={tail['msgCount']} {tail}"
    assert tail["tailMi"] == str(tail["msgCount"] - 1), f"{tag} 末尾气泡未对应最后一条消息: tailMi={tail['tailMi']} msgs={tail['msgCount']}"


def composer_geom(page):
    return page.evaluate("""() => {
      var layer = document.querySelector('.ch:not([hidden])');
      var composer = layer.querySelector('.ch-composer');
      var input = layer.querySelector('.ch-input');
      var action = layer.querySelector('.ch-action');
      var voice = layer.querySelector('[data-chact=voice]');
      var cards = document.getElementById('chDshCards');
      var card = cards ? cards.querySelector('.ch-dcard') : null;
      var R = function (el) { if (!el) return null; var b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
      var acs = action ? getComputedStyle(action) : null;
      var vcs = voice ? getComputedStyle(voice) : null;
      return {
        state: composer.getAttribute('data-state'),
        composer: R(composer), input: R(input), action: R(action), voice: R(voice), cards: R(cards), card: R(card), bar: R(layer.querySelector('.ch-composer-bar')),
        cardsHidden: cards ? cards.hidden : true,
        actionOpacity: acs ? parseFloat(acs.opacity) : 0,
        actionBg: acs ? acs.backgroundColor : '',
        actionPos: acs ? acs.position : '',
        voicePos: vcs ? vcs.position : '',
        voiceOpacity: vcs ? parseFloat(vcs.opacity) : 0,
        voiceVisibility: vcs ? vcs.visibility : '',
        voiceDisplay: vcs ? vcs.display : '',
        voiceCount: document.querySelectorAll('[data-chact=voice]').length,
        voiceVisible: !!(voice && voice.offsetWidth > 0 && voice.offsetHeight > 0),
        actionHasUp: !!(action && action.querySelector('.ch-act-ico svg path')),
        actionHasStop: !!(action && action.querySelector('.ch-stop-sq'))
      };
    }""")


def _rect_center(r):
    return ((r["left"] + r["right"]) / 2.0, (r["top"] + r["bottom"]) / 2.0)


def _rects_overlap(a, b):
    return not (a["right"] <= b["left"] + 0.5 or b["right"] <= a["left"] + 0.5 or a["bottom"] <= b["top"] + 0.5 or b["bottom"] <= a["top"] + 0.5)


def assert_idle_geom(g, tag):
    assert g["state"] == "idle", f"{tag} composer 应为 idle: {g['state']}"
    assert g["cardsHidden"] is False and g["card"] is not None, f"{tag} 审批卡应可见: cardsHidden={g['cardsHidden']}"
    assert g["voiceCount"] == 1, f"{tag} [data-chact=voice] 数量应严格为 1: {g['voiceCount']}"
    assert g["voiceVisible"] is True and g["voiceOpacity"] >= 0.99 and g["voiceVisibility"] == "visible" and g["voiceDisplay"] != "none", f"{tag} 语音钮应可见可点: {g['voiceVisible']} opacity={g['voiceOpacity']}"
    v, i, c, a = g["voice"], g["input"], g["card"], g["action"]
    assert v["left"] >= i["left"] - 0.5 and v["right"] <= i["right"] + 1, f"{tag} 语音钮水平未完全落在 .ch-input 内: voice={v} input={i}"
    assert v["top"] >= i["top"] - 1 and v["bottom"] <= i["bottom"] + 1, f"{tag} 语音钮垂直未完全落在 .ch-input 内: voice={v} input={i}"
    assert v["top"] >= c["bottom"] - 1, f"{tag} 语音钮与审批卡重叠: voice={v} card={c}"
    assert g["cards"]["bottom"] <= i["top"] + 1.5, f"{tag} 审批卡应位于 .ch-input 上方: cards={g['cards']} input={i}"
    vc = _rect_center(v)[1]
    ic = _rect_center(i)[1]
    assert abs(vc - ic) <= 1.5, f"{tag} 语音钮未与 .ch-input 上下居中: voiceCenterY={vc} inputCenterY={ic}"
    gap = i["right"] - v["right"]
    assert 5.5 <= gap <= 10.5, f"{tag} 语音钮右边距应约 6–10px: gap={gap} voice={v} input={i}"
    assert a is not None and g["actionOpacity"] <= 0.05, f"{tag} 空闲态 .ch-action 应为透明热区: opacity={g['actionOpacity']}"
    acx, acy = _rect_center(a)
    vcx, vcy = _rect_center(v)
    assert abs(acx - vcx) <= 1.0 and abs(acy - vcy) <= 1.0, f"{tag} 透明 .ch-action 热区与语音钮未同心: action={a} voice={v}"


def assert_send_geom(g, tag):
    assert g["state"] == "send", f"{tag} 输入非空后 composer 应为 send: {g['state']}"
    assert g["voiceCount"] == 1 and g["voiceVisible"] is True, f"{tag} send 态语音小钮应保留且可见: count={g['voiceCount']} visible={g['voiceVisible']}"
    a, i, v, c = g["action"], g["input"], g["voice"], g["card"]
    assert a is not None and g["actionOpacity"] >= 0.9, f"{tag} send 态 .ch-action 应可见: opacity={g['actionOpacity']}"
    assert a["left"] >= i["left"] - 0.5 and a["right"] <= i["right"] + 1, f"{tag} send 态 .ch-action 水平未落在 .ch-input 内: action={a} input={i}"
    assert a["top"] >= i["top"] - 1 and a["bottom"] <= i["bottom"] + 1, f"{tag} send 态 .ch-action 垂直未落在 .ch-input 内: action={a} input={i}"
    gap = i["right"] - a["right"]
    assert 3.0 <= gap <= 14.0, f"{tag} send 态 .ch-action 应右对齐在 .ch-input 内右侧: gap={gap} action={a} input={i}"
    assert g["actionHasUp"] is True and g["actionHasStop"] is False, f"{tag} send 态 .ch-action 应显示 ↑ 图标: up={g['actionHasUp']} stop={g['actionHasStop']}"
    m = re.match(r"rgba?\((\d+),\s*(\d+),\s*(\d+)", g["actionBg"])
    assert m, f"{tag} send 态 .ch-action 背景色异常: {g['actionBg']}"
    rr, gg, bb = int(m.group(1)), int(m.group(2)), int(m.group(3))
    assert rr >= 150 and rr > gg + 60 and rr > bb + 60, f"{tag} send 态 .ch-action 应为品牌红底: {g['actionBg']}"
    assert not _rects_overlap(v, a), f"{tag} send 态语音钮与 .ch-action 重叠: voice={v} action={a}"
    assert v["top"] >= c["bottom"] - 1, f"{tag} send 态语音钮与审批卡重叠: voice={v} card={c}"


def scroll_body_bottom(page):
    page.evaluate("(function(){var b=document.querySelector('.ch:not([hidden]) .ch-body'); if (b) b.scrollTop = b.scrollHeight;})()")
    page.wait_for_timeout(100)


def ch_u_texts(page):
    """当前可见对话里所有用户气泡（.ch-msg.ch-u）的文本列表。"""
    return page.evaluate("""() => Array.prototype.slice.call(document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-msg.ch-u')).map(function (el) { var b = el.querySelector('.ch-bub'); return String((b || el).innerText || '').trim(); })""")


def errmsg_texts(page):
    """当前可见对话里所有错误气泡文本（.ch-errmsg）列表。"""
    return page.evaluate("""() => Array.prototype.slice.call(document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-errmsg')).map(function (el) { return String(el.innerText || '').trim(); })""")


def debug_info(page, sid):
    return page.evaluate("(sid) => ChatDshFusion._debugInfo(sid)", sid)


def send_task(page, text, prev_count):
    """在输入框真实输入并点击发送，等待 __dshPrompts 新增一条后返回本次 requestId。"""
    page.fill(".ch-input textarea", text)
    page.wait_for_function("(function(){var c=document.querySelector('.ch:not([hidden]) .ch-composer'); return c && c.getAttribute('data-state') === 'send';})()")
    page.click(".ch-action")
    page.wait_for_function("window.__dshPrompts.length === %d" % (prev_count + 1))
    return page.evaluate("window.__dshPrompts[window.__dshPrompts.length - 1].requestId")


def check_model_history(page):
    """重放真实 DSH 字段，切换下次调用的模型不能改写旧回复与费用。"""
    page.evaluate("""() => {
      const sid = Chat._internal.dshHost.cur().dshSessionId;
      const a = __asstMsg(6, 1, 1, '来源明确的历史回复');
      a.event.data.message.source = {kind:'model', provider:'llm-local', model:'minimax-m4'};
      a.event.data.usage = {inputTokens:10, cacheReadTokens:5, cacheWriteTokens:3, outputTokens:2};
      const b = __asstMsg(7, 1, 2, '工具调用后的第二步');
      b.event.data.usage = {inputTokens:4, outputTokens:3, totalTokens:7};
      const records = [
        __rec('turn/start',1,{turn:0}), __asstMsg(2,0,1,'缺少来源的旧回复'), __rec('turn/end',3,{turn:0}),
        __rec('model/selection',4,{provider:'llm-local',model:'k3'}),
        __rec('turn/start',5,{turn:1}), a, b, __rec('turn/end',8,{turn:1}),
        __rec('turn/start',9,{turn:2}), __asstMsg(10,2,1,'按当时的模型选择回退'), __rec('turn/end',11,{turn:2})
      ];
      __dshNativeEvent([{kind:'follow',sessionId:sid,data:{type:'snapshot',cursor:11,records,
        projections:{values:{running:false,modelSelection:{next:{provider:'llm-local',model:'minimax-m4'}}}}}}]);
    }""")
    page.wait_for_selector(".ch-body .ch-md >> text=按当时的模型选择回退")

    def messages():
        return page.evaluate("""() => Array.from(document.querySelectorAll('.ch-body .ch-a'), el => [
          el.querySelector('.ch-meta b').textContent, el.querySelector('.ch-usage').textContent
        ])""")

    before = messages()
    assert "未记录" in before[0][0] and "价格未知" in before[0][1], before
    assert before[1][0] == "minimax-m4" and "27 Token" in before[1][1], before
    assert "输入 22" in before[1][1] and "输出 5" in before[1][1], before
    assert before[2][0] == "k3", before
    assert "MiniMax M4" in page.inner_text(".ch-ttl small")
    page.evaluate("ChatDshFusion.pickModelValue('llm-local/k3')")
    page.wait_for_function("document.querySelector('.ch-ttl small').textContent.includes('Kimi K3')")
    assert messages() == before, (before, messages())
    page.evaluate("ChatDshFusion.pickModelValue('')")
    page.wait_for_function("document.querySelector('.ch-ttl small').textContent.includes('MiniMax M4')")
    assert messages() == before, (before, messages())
    print("PASS DSH historical source, per-step usage, selection and default restore")


def check_runtime_replay(page):
    """重连快照可能截断历史。重绘不能覆盖运行态或撤销成功的停止请求。"""
    states = page.evaluate("""async () => {
      const f = ChatDshFusion, s = Chat._internal.dshHost.cur(), sid = s.dshSessionId;
      const states = {};
      function record(name) {
        f.rebuildCurrent();
        states[name] = [f.isBusy(s), s.msgs.some(m => m.streaming)];
      }
      function snapshot(records, running) {
        __dshNativeEvent({kind:'follow', sessionId:sid,
          data:{type:'snapshot', records, projections:{values:{running}}}});
      }
      snapshot([__rec('turn/end', 20, {turn:3})], true);
      record('truncatedRunning');
      __dshNativeEvent(__chunk(sid, 'still-open', 0, {type:'text-delta', text:'已收到片段'}));
      __dshNativeEvent({kind:'emit', event:'api-session/status', args:[sid, false]});
      record('idleStatus');
      states.keptText = s.msgs.some(m => m.content === '已收到片段');
      snapshot([__rec('turn/start', 21, {turn:4})], false);
      record('idleSnapshot');
      __dshNativeEvent(__evWrap(sid, __rec('turn/start', 23, {turn:5})));
      record('started');
      __dshNativeEvent(__evWrap(sid, __rec('turn/end', 22, {turn:4})));
      record('lateEnd');
      f.stop(s);
      await new Promise(resolve => setTimeout(resolve, 0));
      record('cancelledBeforeEnd');
      f.submit(s, '新一轮');
      await new Promise(resolve => setTimeout(resolve, 0));
      const next = __dshPrompts[__dshPrompts.length - 1];
      states.nextMode = next.mode;
      snapshot([__usrMsg(24, next.requestId, '新一轮'), __rec('turn/start', 25, {turn:6})]);
      record('legacySnapshot');
      __dshNativeEvent(__evWrap(sid, __asstMsg(26, 6, 1, '新回复')));
      __dshNativeEvent(__evWrap(sid, __rec('turn/end', 27, {turn:6})));
      record('ended');
      states.received = s.msgs.some(m => m.content === '新回复');
      __dshNativeEvent(__evWrap(sid, __rec('turn/start', 28, {turn:7})));
      f.stop(s);
      __dshNativeEvent(__evWrap(sid, __rec('turn/end', 29, {turn:7})));
      __dshNativeEvent(__evWrap(sid, __rec('turn/start', 30, {turn:8})));
      __dshNativeEvent(__chunk(sid, 'next', 0, {type:'text-delta', text:'下一轮草稿'}));
      await new Promise(resolve => setTimeout(resolve, 0));
      record('lateCancel');
      states.keptDraft = s.msgs.some(m => m.content === '下一轮草稿');
      __dshNativeEvent(__evWrap(sid, __rec('turn/end', 31, {turn:8})));
      return states;
    }""")
    active, idle = [True, True], [False, False]
    assert states == {"truncatedRunning": active, "idleStatus": idle, "idleSnapshot": idle,
                      "keptText": True, "started": active, "lateEnd": active, "cancelledBeforeEnd": idle,
                      "nextMode": "queue", "legacySnapshot": active, "ended": idle, "received": True,
                      "lateCancel": active, "keptDraft": True}, states
    print("PASS DSH runtime after replay, status updates and cancel")


def run():
    out_dir = Path(__file__).resolve().parents[1].parent / ".tmp" / "fusion-ui-shots"
    out_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        launch_kw = {"headless": True}
        if Path(EDGE := tls.EDGE).is_file():
            launch_kw["executable_path"] = EDGE
        browser = p.chromium.launch(**launch_kw)
        page = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        page.set_default_timeout(6000)
        page.set_default_navigation_timeout(30000)
        errors = []
        page.on("pageerror", lambda e: errors.append(e.stack or str(e)))
        page.route("**/*", tls.local_only)
        page.add_init_script(tls.SHIM)
        page.goto("https://app.test/web/index.html", wait_until="networkidle")
        page.wait_for_function("window.Chat && window.ChatDshFusion && window.LayerStack && window.AppRouter")
        page.evaluate(MOCK_JS)

        # 1. 首页卡开启 DSH 引擎，融进当前对话，不产生分段或独立页
        page.click("[data-tab=chat]")
        page.wait_for_selector(".ch:not([hidden]) .ch-body [data-chact=openDsh]")
        page.click(".ch-body [data-chact=openDsh]")
        page.wait_for_function("Chat._internal.dshHost.cur().engine === 'dsh' && !!Chat._internal.dshHost.cur().dshSessionId")
        page.wait_for_selector(".ch-body .ch-md >> text=这是 DSH 历史回复")
        assert page.locator(".ch-segbar").count() == 0, "不应存在 DSH 分段条"
        assert page.locator(".ch-dsh").count() == 0, "不应存在内嵌 DSH 独立容器"
        assert page.locator(".dsh-overlay").count() == 0, "不应弹出独立 DSH 覆盖层"
        ttl = page.inner_text(".ch-ttl")
        assert "DSH" in ttl or "MiniMax" in ttl or "minimax" in ttl or "默认模型" in ttl, f"顶栏未体现 DSH 模型: {ttl!r}"
        print("1 OK 融合引擎开启且无独立 DSH 页面/分段，顶栏:", ttl)

        # 1b. 真机收口：DSH 占位文案为短句，idle 输入框右侧留出 52px 给麦克风圆钮（文字换行也不钻到圆钮下面）
        ph = page.evaluate("""() => {
          var ta = document.querySelector('.ch:not([hidden]) .ch-input textarea');
          var comp = ta ? ta.closest('.ch-composer') : null;
          var cs = ta ? getComputedStyle(ta) : null;
          return { ph: ta ? (ta.getAttribute('placeholder') || '') : '', padR: cs ? cs.paddingRight : '', state: comp ? comp.getAttribute('data-state') : '' };
        }""")
        assert ph["ph"] == "交给本机 DSH 一个任务…", f"DSH 占位文案应为短句: {ph}"
        assert ph["state"] == "idle" and abs(float(ph["padR"].replace("px", "")) - 52.0) <= 0.6, f"idle 输入框右侧内边距应为 52px 给麦克风让位: {ph}"
        page.screenshot(path=str(out_dir / "fusion-dsh-placeholder.png"))
        print("1b OK DSH 占位短句与 52px 右侧让位通过:", ph)

        # 2. 发送 → session/prompt 包装与乐观回显去重
        page.fill(".ch-input textarea", "帮我写一个 hello.py")
        page.click(".ch-action")
        page.wait_for_function("window.__dshPrompts.length === 1")
        req = page.evaluate("window.__dshPrompts[0]")
        assert req["mode"] == "queue" and isinstance(req["requestId"], str) and len(req["requestId"]) >= 8, req
        assert req["content"][0] == {"type": "text", "text": "帮我写一个 hello.py"}, req
        assert len(req["content"]) == 2 and req["content"][1]["type"] == "text"
        assert '安卓应用「灵搭」' in req["content"][1]["text"] and req["requestId"].startswith('lingda-host-v1-')
        s1 = cur_info(page)
        assert sum(1 for m in s1["msgs"] if m["role"] == "user" and m["content"] == "帮我写一个 hello.py") == 1, s1["msgs"]
        sid = s1["dshSessionId"]
        req_id = req["requestId"]
        # 乐观回显：submit 刚发出、DSH 还没回 user/message 时，末条是本地 pending 用户消息，isWaiting 必须为 true（等待首个回复气泡）
        opt = page.evaluate("""(function () {
          var s = Chat._internal.dshHost.cur();
          var last = s.msgs.length ? s.msgs[s.msgs.length - 1] : null;
          var loc = ChatDshFusion._internal.localByLingda[s.id] || { pending: [] };
          return { waiting: ChatDshFusion.isWaiting(s), busy: ChatDshFusion.isBusy(s), pending: loc.pending.length, lastRole: last ? last.role : '', lastOpt: !!(last && last.dshOptimistic), lastText: last ? String(last.content || '') : '' };
        })()""")
        assert opt["waiting"] is True and opt["busy"] is True, f"submit 后等首包期间 isWaiting/isBusy 应为 true: {opt}"
        assert opt["pending"] == 1 and opt["lastRole"] == "user" and opt["lastOpt"] is True and opt["lastText"] == "帮我写一个 hello.py", f"乐观回显应保留且仅 1 条: {opt}"

        # 流式 start + chunks + 工具流式参数
        page.evaluate("""([sid, reqId]) => {
          var e1 = window.__evWrap(sid, window.__usrMsg(4, reqId, '帮我写一个 hello.py'));
          var e2 = window.__evWrap(sid, window.__rec('turn/start', 5, { turn: 1 }));
          var e3 = window.__streamWrap(sid, { type: 'start', attemptId: 'att1', turn: 1, step: 1, startedAfterSeq: 5 });
          var c1 = window.__chunk(sid, 'att1', 0, { type: 'reasoning-delta', text: '先分析需求' });
          var c2 = window.__chunk(sid, 'att1', 1, { type: 'text-delta', text: '我来创建' });
          var c3 = window.__chunk(sid, 'att1', 2, { type: 'text-delta', text: ' hello.py 文件' });
          window.__dshNativeEvent([e1, e2, e3, c1, c2, c3]);
        }""", [sid, req_id])
        page.wait_for_selector(".ch-body >> text=我来创建 hello.py 文件")
        assert cur_info(page)["busy"] is True
        # 工具调用 durable + 结果回填
        page.evaluate("""(sid) => {
          var c1 = window.__evWrap(sid, window.__rec('tool/call', 6, { turn: 1, step: 1, callId: 'tc1', name: 'write', arguments: { file_path: 'hello.py', content: 'print(1)' } }));
          var c2 = window.__evWrap(sid, window.__rec('tool/result', 7, { turn: 1, step: 1, toolCallId: 'tc1', isError: false, content: [{ type: 'text', text: '已写入 hello.py (12 字节)' }] }));
          window.__dshNativeEvent([c1, c2]);
        }""", sid)
        page.wait_for_selector(".ch-body .ch-dtool[data-st=ok]")
        dtool_txt = page.inner_text(".ch-body .ch-dtool")
        assert "write" in dtool_txt and "hello.py" in dtool_txt and "已完成" in dtool_txt, dtool_txt

        # durable assistant/message 替换同 turn/step 流式草稿，turn/end 解除 busy
        page.evaluate("""(sid) => {
          var m1 = window.__evWrap(sid, window.__asstMsg(8, 1, 1, '我来创建 hello.py 文件，已写入完成。'));
          var t1 = window.__evWrap(sid, window.__rec('turn/end', 9, { turn: 1 }));
          window.__dshNativeEvent([m1, t1]);
        }""", sid)
        page.wait_for_function("!ChatDshFusion.isBusy(Chat._internal.dshHost.cur())")
        s2 = cur_info(page)
        u_cnt = sum(1 for m in s2["msgs"] if m["role"] == "user" and m["content"] == "帮我写一个 hello.py")
        assert u_cnt == 1, f"乐观回显重复: {u_cnt} -> {s2['msgs']}"
        a_cnt = sum(1 for m in s2["msgs"] if m["role"] == "assistant" and "我来创建 hello.py 文件" in m["content"])
        assert a_cnt == 1, f"流式草稿未去重: {a_cnt} -> {s2['msgs']}"
        assert any(m["role"] == "assistant" and any(t["status"] == "ok" and "12" in t["output"] for t in m["tools"]) for m in s2["msgs"]), s2["msgs"]
        # 工具执行完成、当前轮最后一条是 assistant 消息：不得再出现孤立的 typing 空壳/空 ch-bub，isWaiting 必须为 false
        tail_done = tail_state(page)
        assert_tail_not_orphan(tail_done, "工具完成+turn/end 后")
        assert "我来创建 hello.py 文件" in tail_done["lastContent"], tail_done
        # compact stream 帧兼容性（text-chunks）
        page.evaluate("""(sid) => {
          var t1 = window.__evWrap(sid, window.__rec('turn/start', 10, { turn: 2 }));
          var c1 = window.__chunk(sid, 'att2', 0, { type: 'text-chunks', texts: ['紧凑', '分片', 'OK'] });
          var t2 = window.__evWrap(sid, window.__rec('turn/end', 11, { turn: 2 }));
          window.__dshNativeEvent([t1, c1, t2]);
        }""", sid)
        page.wait_for_selector(".ch-body >> text=紧凑分片OK")
        page.wait_for_function("(function(){var s=Chat._internal.dshHost.cur();var m=s.msgs.length?s.msgs[s.msgs.length-1]:null;return !!(m&&m.role==='assistant'&&!m.streaming&&!ChatDshFusion.isWaiting(s));})()")
        page.wait_for_timeout(160)
        tail_compact = tail_state(page)
        assert_tail_not_orphan(tail_compact, "compact 分片 turn/end 后")
        assert "紧凑分片OK" in tail_compact["lastContent"], tail_compact
        print("2 OK 发送/流式/compact/工具卡/durable 去重、乐观回显与 busy 切换全部通过")

        # 3. 审批卡：allowOnce / reject / 未知 waterfall pass
        page.evaluate("document.documentElement.setAttribute('data-theme', 'dark')")
        page.wait_for_timeout(180)
        assert page.evaluate("document.documentElement.getAttribute('data-theme')") == "dark"
        push_events(page, [{"kind": "waterfall", "event": "approval/request", "eventId": "wf-ap1", "agentId": sid, "request": {"toolName": "bash", "displayReason": {"zh": "执行 shell 命令"}, "reason": "need shell", "command": "ls -la"}}])
        page.wait_for_selector("#chDshCards:not([hidden]) [data-dshf=apAllow][data-dsid=wf-ap1]")
        assert page.locator("#chDshCards").is_visible()
        card_txt = page.inner_text("#chDshCards")
        assert "执行 shell 命令" in card_txt and "ls -la" in card_txt, card_txt
        page.screenshot(path=str(out_dir / "fusion-dark-approval.png"))
        page.click('[data-dshf=apAllow][data-dsid="wf-ap1"]')
        page.wait_for_function("window.__wfResults.some(x => x.eventId === 'wf-ap1')")
        wf = page.evaluate("window.__wfResults.find(x => x.eventId === 'wf-ap1')")
        assert wf["outcome"] == {"kind": "result", "value": "allowed-once"}, wf
        page.wait_for_function("!document.querySelector('[data-dshf=apAllow][data-dsid=wf-ap1]')")

        push_events(page, [{"kind": "waterfall", "event": "approval/request", "eventId": "wf-ap2", "agentId": sid, "request": {"toolName": "write", "reason": "写文件"}}])
        page.wait_for_selector('[data-dshf=apDeny][data-dsid="wf-ap2"]')
        page.click('[data-dshf=apDeny][data-dsid="wf-ap2"]')
        page.wait_for_function("window.__wfResults.some(x => x.eventId === 'wf-ap2')")
        wf2 = page.evaluate("window.__wfResults.find(x => x.eventId === 'wf-ap2')")
        assert wf2["outcome"] == {"kind": "result", "value": "rejected"}, wf2

        push_events(page, [{"kind": "waterfall", "event": "unknown/wf", "eventId": "wf-unk", "agentId": sid, "request": {}}])
        page.wait_for_function("window.__wfResults.some(x => x.eventId === 'wf-unk')")
        assert page.evaluate("window.__wfResults.find(x => x.eventId === 'wf-unk').outcome") == {"kind": "next"}
        print("3 OK 审批 allowOnce/reject 与未知 waterfall pass 全部通过")

        # 4. 提问卡：选项作答 / custom 文本 / continued userQuestions/answer / timed 超时 ASK_TIMED_OUT
        push_events(page, [{"kind": "waterfall", "event": "user-questions/request", "eventId": "wf-q1", "agentId": sid, "request": {
            "questions": [{"id": "lang", "header": "语言", "question": "用哪种语言实现？", "options": [{"label": "Python"}, {"label": "JS"}]}],
            "wait": {"callId": "call-wq1", "timed": True}
        }}])
        page.wait_for_selector('[data-dshf=qOpt][data-dsid="wf-q1"][data-oid="lang"][data-ol="Python"]')
        page.click('[data-dshf=qOpt][data-dsid="wf-q1"][data-oid="lang"][data-ol="Python"]')
        page.click('[data-dshf=qSubmit][data-dsid="wf-q1"]')
        page.wait_for_function("window.__wfResults.some(x => x.eventId === 'wf-q1')")
        q1o = page.evaluate("window.__wfResults.find(x => x.eventId === 'wf-q1').outcome")
        assert q1o == {"kind": "result", "value": {"answers": [{"id": "lang", "selected": ["Python"]}]}}, q1o

        # continued 提问：request.wait.timed 为 false 但带 callId，或 request.continued -> 视实现走 dsh_answer_question 或 waterfall
        # timed 超时（question-wait remainingMs=0）
        push_events(page, [{"kind": "waterfall", "event": "user-questions/request", "eventId": "wf-qtimeout", "agentId": sid, "request": {
            "questions": [{"id": "c1", "question": "超时确认？", "options": [{"label": "好"}]}],
            "wait": {"callId": "call-timeout", "timed": True}
        }}])
        page.wait_for_selector('[data-dshf=qSubmit][data-dsid="wf-qtimeout"]')
        push_events(page, [{"kind": "question-wait", "sessionId": sid, "callId": "call-timeout", "data": {"remainingMs": 0}}])
        page.wait_for_function("window.__wfResults.some(x => x.eventId === 'wf-qtimeout')")
        qto = page.evaluate("window.__wfResults.find(x => x.eventId === 'wf-qtimeout').outcome")
        assert qto["kind"] == "rejected" and qto["error"]["code"] == "ASK_TIMED_OUT", qto
        page.wait_for_function("!document.querySelector('[data-dshf=qSubmit][data-dsid=wf-qtimeout]')")
        print("4 OK 提问选项作答与 timed ASK_TIMED_OUT 超时通过")

        # 4b. 真机收口：DSH 模式下模型子页只有一个 ✓（仅 DSH 项选中，云端/本机模型行 aria-pressed=false 无 ✓），全屏 picker 只有 DSH 项 .on
        page.evaluate('''() => {
          window.__dshOldLlmInstalled = (window.Llm && window.Llm.installed) ? window.Llm.installed : null;
          if (window.Llm) window.Llm.installed = function () { return [{ id: 'local-demo', name: '本地演示模型' }]; };
          var cfg = Chat._internal.cfg;
          window.__dshCfgBak = { model: cfg.model, models: (cfg.models || []).slice(), localId: cfg.localId, rememberedModels: (cfg.rememberedModels || []).slice() };
          cfg.model = 'minimax-m4'; cfg.models = ['minimax-m4', 'k3']; cfg.localId = ''; cfg.rememberedModels = [];
        }''')
        page.click('.ch-ttl[data-chact=model]')
        page.wait_for_selector('.ch-sub [data-chpick="dshModel"][data-chpv=""]', state='visible')
        page.wait_for_selector('.ch-sub [data-chpick="device"][data-chpv="local-demo"]', state='visible')
        page.wait_for_function('''(function(){var c=document.querySelector('.ch-sub [data-chpick=dshModel][data-chpv=""]');return !!c && c.classList.contains('selected');})()''')
        page.wait_for_timeout(250)
        sub_info = page.evaluate('''() => {
          var sub = document.querySelector('.ch-sub');
          function rows(sel) { return Array.prototype.slice.call(sub.querySelectorAll(sel)).map(function (b) { return { cls: b.className, pressed: b.getAttribute('aria-pressed'), checked: !!b.querySelector('.wk-checked'), text: b.textContent.trim() }; }); }
          var hintEl = sub.querySelector('.wk-hint');
          return {
            hint: hintEl ? hintEl.textContent : '',
            selected: rows('.wk-option.selected'),
            checkedCount: sub.querySelectorAll('.wk-checked').length,
            cloud: rows('[data-chpick=model]'),
            device: rows('[data-chpick=device]'),
            dshDefault: rows('[data-chpick=dshModel][data-chpv=""]')
          };
        }''')
        assert '运行位置 · 本机 DSH' in sub_info['hint'], f'DSH 模式运行位置应显示本机 DSH: {sub_info["hint"]}'
        assert len(sub_info['device']) >= 1, f'测试前置失败：本机模型行未渲染: {sub_info}'
        assert sub_info['checkedCount'] == 1 and len(sub_info['selected']) == 1, f'DSH 模式子页只能有一个 ✓: {sub_info}'
        assert 'selected' in sub_info['dshDefault'][0]['cls'] and sub_info['dshDefault'][0]['checked'] is True and sub_info['dshDefault'][0]['pressed'] in ('true', None), sub_info['dshDefault']
        for r in sub_info['cloud'] + sub_info['device']:
            assert 'selected' not in r['cls'] and r['checked'] is False and r['pressed'] == 'false', f'DSH 模式非 DSH 模型行不得选中: {r}'
        page.screenshot(path=str(out_dir / 'fusion-models-sub-dsh.png'))
        page.click('.ch-sub [data-chact="modelPicker"]')
        page.wait_for_selector('.lopt.on', state='visible')
        page.wait_for_timeout(150)
        mp_info = page.evaluate('''() => {
          var ons = Array.prototype.slice.call(document.querySelectorAll('.lopt.on'));
          var cloud = Array.prototype.slice.call(document.querySelectorAll('.lopt[data-chpick=model]'));
          var devs = Array.prototype.slice.call(document.querySelectorAll('.lopt[data-chpick=device]'));
          return {
            onCount: ons.length,
            onValue: ons.length ? ons[0].getAttribute('data-value') : '',
            cloudCount: cloud.length,
            bad: cloud.concat(devs).filter(function (b) { var bd = b.querySelector('.lopt-badge'); return b.classList.contains('on') || b.getAttribute('aria-selected') === 'true' || !!b.querySelector('.lopt-check.on') || !!(bd && bd.textContent.trim() === '当前'); }).map(function (b) { return b.textContent.trim(); }),
            ariaOn: document.querySelectorAll('.lopt[aria-selected=true]').length
          };
        }''')
        assert mp_info['onCount'] == 1 and mp_info['ariaOn'] == 1 and mp_info['onValue'] == '__dsh__default__', f'DSH 模式全屏 picker 只能选中 DSH 项: {mp_info}'
        assert mp_info['cloudCount'] >= 1 and mp_info['bad'] == [], f'DSH 模式全屏 picker 云端/本机行不得选中或标当前: {mp_info}'
        page.screenshot(path=str(out_dir / 'fusion-models-picker-dsh.png'))
        page.evaluate('window.__onBack()')
        page.wait_for_function('!document.querySelector(".lopt")')
        page.wait_for_timeout(200)
        page.evaluate('''() => {
          if (window.Llm && window.__dshOldLlmInstalled) window.Llm.installed = window.__dshOldLlmInstalled;
          delete window.__dshOldLlmInstalled;
          var cfg = Chat._internal.cfg, bak = window.__dshCfgBak;
          if (bak) { cfg.model = bak.model; cfg.models = bak.models; cfg.localId = bak.localId; cfg.rememberedModels = bak.rememberedModels; }
          delete window.__dshCfgBak;
        }''')
        print('4b OK DSH 模式模型子页/全屏 picker 仅 DSH 项被选中，运行位置显示本机 DSH')

        # 5. 切换普通模型 → 离开 DSH 引擎；模型选择器含 DSH 引擎分组且末尾追加不影响原分组
        page.evaluate("Chat.showModelPicker && Chat.showModelPicker()")
        page.wait_for_selector(".lopt")
        items_info = page.evaluate("""() => Array.from(document.querySelectorAll('.lopt')).map(function (b) { return b.innerText; }).join(' | ')""")
        assert "本机 DSH 默认模型" in items_info and "MiniMax M4" in items_info, items_info[:300]
        page.evaluate("window.__onBack()")
        page.wait_for_timeout(300)
        print("5 OK 模型选择器包含本机 DSH 分组且 Back 关闭正常")

        # 6. 工作区文件：目录浏览 → 文件预览 → @ 引用进输入框并关面板
        page.evaluate("ChatDshFusion.openFilesSheet()")
        page.wait_for_selector('[data-df-open="0"]')
        page.wait_for_selector('.ld-sheet .ch-drow[data-df-rel="README.md"]')
        page.click('.ld-sheet .ch-drow[data-df-rel="src"][data-df-dir="1"]')
        page.wait_for_selector('.ld-sheet .ch-drow[data-df-rel="src/main.py"]')
        page.click('.ld-sheet [data-df-crumb="."]')
        page.wait_for_selector('.ld-sheet .ch-drow[data-df-rel="README.md"]')
        page.click('.ld-sheet .ch-drow[data-df-rel="README.md"]')
        page.wait_for_selector('.ld-sheet .ch-dfile-pre >> text=print("hello DSH")')
        page.click('.ld-sheet [data-df-ref]')
        page.wait_for_timeout(400)
        comp_val = page.input_value(".ch-input textarea")
        assert "README.md" in comp_val, comp_val
        assert page.locator(".ld-sheet .ch-dfiles").count() == 0, "引用后文件 sheet 未关闭"
        page.evaluate("ChatDshFusion._internal.renderCards(true)")
        page.fill(".ch-input textarea", "")
        print("6 OK 工作区文件浏览/预览/@引用进输入框通过")

        # 7. 受控终端：打开 → 输入 → 输出回流 → Back 关闭并 dsh_term_close
        page.evaluate("ChatDshFusion.openTerminalSheet()")
        page.wait_for_selector('[data-dt-in]')
        page.wait_for_function("window.ChatDshFusion && document.querySelector('[data-dt-st]') && document.querySelector('[data-dt-st]').textContent.indexOf('已连接') !== -1")
        page.fill("[data-dt-in]", "pwd")
        page.press("[data-dt-in]", "Enter")
        page.wait_for_function("(function(){var o=document.querySelector('.ch-dterm-out');return !!o && o.textContent.indexOf('echo:pwd\\n') !== -1;})()", timeout=5000)
        assert page.evaluate("window.__termInputs.some(x => x.id === 'term-1' && x.data === 'pwd\\n')")
        page.evaluate("window.__onBack()")
        page.wait_for_function("window.__dshCalls.some(c => c.op === 'dsh_term_close' && c.args && c.args.id === 'term-1')")
        page.wait_for_timeout(300)
        print("7 OK 受控终端输入/输出回流/关闭释放通过")

        # 8. Mine #mineDsh 真实点击（禁止任何 Chat.open 兜底）统一进入当前对话的 DSH 引擎，不打开 LingdaDsh 独立覆盖层
        before = cur_info(page)
        assert before["engine"] == "dsh" and before["dshSessionId"] == sid, before
        page.evaluate("Chat.close()")
        page.wait_for_timeout(350)
        page.evaluate("AppRouter.closeAll()")
        page.click("[data-tab=mine]")
        page.wait_for_selector("#mineDsh", state="visible")
        page.wait_for_function("document.querySelector('#mineDshState') && document.querySelector('#mineDshState').textContent.indexOf('运行中') !== -1")
        assert page.evaluate("Chat.isOpen()") is False, "进入 Mine 页后对话层应已关闭"
        assert page.locator(".dsh-overlay").count() == 0
        page.click("#mineDsh")
        page.wait_for_function("Chat.isOpen() && Chat._internal.dshHost.cur().engine === 'dsh' && !!Chat._internal.dshHost.cur().dshSessionId")
        m1 = cur_info(page)
        assert m1["dshSessionId"] == sid, f"Mine 入口应复用当前对话的 DSH 会话: {m1['dshSessionId']} != {sid}"
        assert any(m["role"] == "assistant" and "我来创建 hello.py 文件" in m["content"] for m in m1["msgs"]), f"Mine 入口重开后消息丢失: {m1['msgs']}"
        assert any(m["role"] == "assistant" and any(t["status"] == "ok" and "12" in t["output"] for t in m["tools"]) for m in m1["msgs"]), m1["msgs"]
        assert page.locator(".dsh-overlay").count() == 0, "不应打开 LingdaDsh 全屏覆盖层"
        assert page.locator(".ch-segbar").count() == 0
        assert page.locator(".ch-dsh").count() == 0

        # 工具箱本机 DSH 卡按钮（在当前对话使用 / 文件 / 终端）
        page.click(".ch-top [data-chact=workspace]")
        page.wait_for_selector('.ch-page [data-chact=dshModels]')
        assert page.locator('.ch-page [data-chact=openDsh]').count() == 0
        assert page.locator('.ch-page [data-chact=openDshFiles]').count() == 1
        assert page.locator('.ch-page [data-chact=openDshTerm]').count() == 1

        # 8-pre. 真机收口：引擎已运行（dsh_state ready）时 DSH 卡只保留 3 个操作按钮排成一行，不再渲染孤儿「连接引擎」
        page.wait_for_function('''(function(){var p=document.querySelector('.ch:not([hidden]) .ch-page');var s=p&&p.querySelector('#wkDshSub');return !!(p&&s&&s.textContent.indexOf('运行中')!==-1&&!p.querySelector('[data-chact="dshInit"]'));})()''')
        wb_info = page.evaluate('''() => {
          var p = document.querySelector('.ch:not([hidden]) .ch-page');
          var acts = p.querySelector('.wk-dsh-actions');
          var btns = Array.prototype.slice.call(acts.querySelectorAll('button'));
          return {
            init: p.querySelectorAll('[data-chact=dshInit]').length,
            acts: btns.map(function (b) { return b.getAttribute('data-chact'); }),
            rows: btns.map(function (b) { return Math.round(b.getBoundingClientRect().top); }),
            sub: (p.querySelector('#wkDshSub') || {}).textContent || ''
          };
        }''')
        assert wb_info['init'] == 0, f'引擎运行中不应渲染连接引擎按钮: {wb_info}'
        assert wb_info['acts'] == ['dshModels', 'openDshFiles', 'openDshTerm'], f'引擎运行中 DSH 卡应只剩 3 个操作按钮: {wb_info}'
        assert max(wb_info['rows']) - min(wb_info['rows']) <= 2, f'引擎运行中 3 个按钮应排在同一行: {wb_info}'
        assert '运行中' in wb_info['sub'], wb_info
        print('8-pre OK 引擎运行中工具箱 DSH 卡仅 3 个按钮同行:', wb_info)

        # 8a. 工具箱「工作区文件」按钮真实点击 → 打开 LayerStack 文件 sheet → 关闭
        _base_layers = page.evaluate("LayerStack.count()")
        files_list_before = page.evaluate("window.__dshCalls.filter(c => c.op === 'dsh_rpc' && c.args && c.args.method === 'workspaceFiles/list').length")
        page.click('.ch-page [data-chact=openDshFiles]')
        page.wait_for_selector('.ld-sheet .ch-dfiles')
        page.wait_for_selector('.ld-sheet .ch-drow[data-df-rel="README.md"]')
        assert "工作区文件" in page.inner_text('.ld-sheet .ld-title'), page.inner_text('.ld-sheet .ld-title')
        _lc = page.evaluate("LayerStack.count()"); _ls = page.locator('.ld-sheet').count()
        _titles = page.evaluate("Array.prototype.map.call(document.querySelectorAll('.ld-sheet .ld-title'), function(x){return x.textContent;})")
        assert _lc == _base_layers + 1 and _ls == 1, f"工作区文件应新增 1 个 LayerStack sheet: count={_lc} base={_base_layers} domSheets={_ls} titles={_titles}"
        assert page.locator(".dsh-overlay").count() == 0, "工作区文件不应走独立 DSH 覆盖层"
        assert page.evaluate("window.__dshCalls.filter(c => c.op === 'dsh_rpc' && c.args && c.args.method === 'workspaceFiles/list').length") > files_list_before, "文件 sheet 打开后未请求 workspaceFiles/list"
        page.evaluate("window.__onBack()")
        page.wait_for_function("LayerStack.count() === %d && document.querySelectorAll('.ld-sheet').length === 0 && !document.querySelector('.ld-sheet .ch-dfiles')" % _base_layers)
        page.wait_for_timeout(250)

        # 8b. 工具箱「本机终端」按钮真实点击 → 打开受控终端 sheet → 关闭并 dsh_term_close
        term_open_before = page.evaluate("window.__dshCalls.filter(c => c.op === 'dsh_term_open').length")
        term_close_before = page.evaluate("window.__dshCalls.filter(c => c.op === 'dsh_term_close' && c.args && c.args.id === 'term-1').length")
        page.click('.ch-page [data-chact=openDshTerm]')
        page.wait_for_selector('.ld-sheet.ch-dterm-sheet [data-dt-in]')
        page.wait_for_function("document.querySelector('[data-dt-st]') && document.querySelector('[data-dt-st]').textContent.indexOf('已连接') !== -1")
        # 8b-focus. 真机收口：受控终端输入框聚焦不再出现 WebView 亮色 UA 外框
        page.focus('.ld-sheet.ch-dterm-sheet [data-dt-in]')
        term_focus = page.evaluate('''() => {
          var inp = document.querySelector('.ld-sheet.ch-dterm-sheet [data-dt-in]');
          var cs = getComputedStyle(inp);
          return { focused: document.activeElement === inp, outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth, borderColor: cs.borderTopColor };
        }''')
        assert term_focus['focused'] is True, term_focus
        assert term_focus['outlineStyle'] == 'none' or float(term_focus['outlineWidth'].replace('px', '')) == 0.0, f'终端输入框聚焦不应出现 UA 外框: {term_focus}'
        assert page.evaluate("window.__dshCalls.filter(c => c.op === 'dsh_term_open').length") == term_open_before + 1, "终端 sheet 未发送 dsh_term_open"
        assert page.evaluate("LayerStack.count()") == _base_layers + 1 and page.locator('.ld-sheet').count() == 1, "本机终端应新增 1 个 LayerStack sheet"
        page.evaluate("window.__onBack()")
        page.wait_for_function("LayerStack.count() === %d && document.querySelectorAll('.ld-sheet').length === 0 && window.__dshCalls.filter(c => c.op === 'dsh_term_close' && c.args && c.args.id === 'term-1').length === %d" % (_base_layers, term_close_before + 1))
        page.wait_for_timeout(250)

        # 8c. 已启用的会话可直接切换模型，完成后返回消息区，不再堆叠工具箱。
        page.click('.ch-page [data-chact=dshModels]')
        page.wait_for_selector('.ch-sub #chDshCat')
        page.wait_for_selector('.ch-page.show', state='hidden')
        page.click('.ch-sub [data-chact=close]')
        page.wait_for_selector('.ch-sub.show', state='hidden')
        page.wait_for_function("Chat._internal.dshHost.cur().engine === 'dsh'")
        page.wait_for_timeout(350)
        assert page.locator(".dsh-overlay").count() == 0, "切换模型不应打开独立覆盖层"
        assert page.locator(".ch-segbar").count() == 0
        page.wait_for_selector(".ch-body .ch-dtool")
        assert cur_info(page)["dshSessionId"] == sid
        print("8 OK Mine 真实点击/工具箱文件与终端按钮/切 tab 驻留保留 DSH 状态通过")

        # 8d. 真机收口：工具箱 → 工作区文件 → 预览 hello.py → 点「引用此文件到输入框 (@)」→ 文件 sheet 关闭、@hello.py 写入输入框、下层工具箱 .ch-page 一并关闭，直接回到可见输入区
        page.click('.ch-top [data-chact=workspace]')
        page.wait_for_selector('.ch-page [data-chact=openDshFiles]', state='visible')
        page.wait_for_function('''(function(){var p=document.querySelector('.ch:not([hidden]) .ch-page');return !!(p && !p.hidden && p.classList.contains('show'));})()''')
        focus_info = page.evaluate('''() => {
          var ae = document.activeElement;
          if (!ae || ae.tagName !== 'BUTTON') return { tag: ae ? ae.tagName : '', outlineStyle: '', outlineWidth: '0px' };
          var cs = getComputedStyle(ae);
          return { tag: ae.tagName, outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth };
        }''')
        assert focus_info['outlineStyle'] in ('none', '') or float(focus_info['outlineWidth'].replace('px', '')) == 0.0, f'点击按钮后不应残留 UA 焦点方框: {focus_info}'
        _layers_before_sheet = page.evaluate('LayerStack.count()')
        page.evaluate('ChatDshFusion.openFilesSheet(Chat._internal.dshHost.cur())')
        page.wait_for_selector('.ld-sheet .ch-drow[data-df-rel="hello.py"]')
        _layers_with_sheet = page.evaluate('LayerStack.count()')
        assert _layers_with_sheet == _layers_before_sheet + 1, f'文件 sheet 应只新增 1 层: before={_layers_before_sheet} with={_layers_with_sheet}'
        page.click('.ld-sheet .ch-drow[data-df-rel="hello.py"]')
        page.wait_for_selector('.ld-sheet .ch-dfile-pre >> text=print(1)')
        page.wait_for_selector('.ld-sheet [data-df-ref="hello.py"]')
        page.click('.ld-sheet [data-df-ref="hello.py"]')
        page.wait_for_timeout(350)
        page.wait_for_function('''(function(){var p=document.querySelector('.ch:not([hidden]) .ch-page');return !p || p.hidden || !p.classList.contains('show');})()''')
        ref_info = page.evaluate('''() => {
          var p = document.querySelector('.ch:not([hidden]) .ch-page');
          var ta = document.querySelector('.ch:not([hidden]) .ch-input textarea');
          var comp = document.querySelector('.ch:not([hidden]) .ch-composer');
          return {
            input: ta ? String(ta.value || '') : '',
            pageHidden: !p || p.hidden || !p.classList.contains('show') || p.offsetHeight === 0,
            pageVisible: !!(p && !p.hidden && p.classList.contains('show') && p.offsetHeight > 0),
            sheetCount: document.querySelectorAll('.ld-sheet').length,
            sheetFiles: document.querySelectorAll('.ld-sheet .ch-dfiles').length,
            layers: LayerStack.count(),
            composerVisible: !!(comp && comp.offsetHeight > 0),
            chatOpen: Chat.isOpen()
          };
        }''')
        assert 'hello.py' in ref_info['input'] and '@hello.py' in ref_info['input'], f'引用后输入框应包含 @hello.py: {ref_info}'
        # 工具箱 .ch-page 本身也占 1 层（before=1 即工具箱页），引用后文件 sheet 与工具箱页两层都应从 LayerStack 弹出，只留对话本身（layers=0）
        assert ref_info['sheetCount'] == 0 and ref_info['sheetFiles'] == 0 and ref_info['layers'] == _layers_with_sheet - 2, f'引用后文件 sheet 与工具箱页都应关闭: {ref_info} before={_layers_before_sheet} with={_layers_with_sheet}'
        assert ref_info['pageVisible'] is False and ref_info['pageHidden'] is True, f'引用后下层工具箱 .ch-page 应一并关闭: {ref_info}'
        assert ref_info['composerVisible'] is True and ref_info['chatOpen'] is True, f'引用后应直接回到对话输入区: {ref_info}'
        assert page.locator('.ld-sheet .ch-dfiles').count() == 0, '引用后文件 sheet 未关闭'
        assert page.locator('.ch:not([hidden]) .ch-page').is_visible() is False, '引用后工具箱页仍可见'
        page.screenshot(path=str(out_dir / 'fusion-ref-closes-toolbox.png'))
        page.fill('.ch-input textarea', '')
        page.wait_for_timeout(150)
        print('8d OK 工具箱文件预览引用 @hello.py 后文件 sheet 与工具箱页一并关闭，输入框可见且已填入引用')

        # 9. 视觉检查：深色/浅色审批卡 + 工具折叠卡展开截图；320/360/412 宽度无横向溢出
        def set_theme(theme):
            page.evaluate("(t) => document.documentElement.setAttribute('data-theme', t)", theme)
            page.wait_for_timeout(180)
            assert page.evaluate("document.documentElement.getAttribute('data-theme')") == theme

        def card_bg():
            return page.evaluate("(function(){var c=document.querySelector('#chDshCards .ch-dcard');return c ? getComputedStyle(c).backgroundColor : '';})()")

        def ensure_tool_open():
            if not page.evaluate("(function(){var t=document.querySelector('.ch-body .ch-dtool');return !!(t && t.open);})()"):
                page.click(".ch-body .ch-dtool summary")
            page.wait_for_function("(function(){var t=document.querySelector('.ch-body .ch-dtool');return !!(t && t.open && t.querySelector('.ch-dt-body') && t.querySelector('.ch-dt-body').offsetHeight > 0);})()")

        def metrics():
            return page.evaluate("""() => {
              var de = document.documentElement, iw = window.innerWidth;
              var ch = document.querySelector('.ch:not([hidden])');
              var box = document.getElementById('chDshCards');
              var rect = function (el) { var b = el.getBoundingClientRect(); return { left: b.left, right: b.right, width: b.width }; };
              var cs = box ? window.getComputedStyle(box) : null;
              var pad = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 0;
              return {
                iw: iw, docSW: de.scrollWidth,
                chSW: ch ? ch.scrollWidth : -1, chCW: ch ? ch.clientWidth : -1,
                boxHidden: box ? box.hidden : true, boxSW: box ? box.scrollWidth : -1, boxCW: box ? box.clientWidth : -1, boxContentW: box ? box.clientWidth - pad : -1,
                cards: box ? Array.prototype.slice.call(box.querySelectorAll('.ch-dcard')).map(function (c) { return { r: rect(c), sw: c.scrollWidth, cw: c.clientWidth }; }) : [],
                tools: Array.prototype.slice.call(document.querySelectorAll('.ch-body .ch-dtool')).map(function (t) { var p = t.parentNode; return { r: rect(t), pr: rect(p), open: !!t.open }; })
              };
            }""")

        def push_approval(eid, reason, command):
            page.evaluate("""([eid, reason, cmd]) => {
              var sid = Chat._internal.dshHost.cur().dshSessionId;
              window.__dshNativeEvent([{kind:'waterfall',event:'approval/request',eventId:eid,agentId:sid,request:{toolName:'bash',displayReason:{zh:reason},reason:reason,command:cmd}}]);
            }""", [eid, reason, command])

        def deny_and_wait(eid):
            page.click('[data-dshf=apDeny][data-dsid="%s"]' % eid)
            page.wait_for_function("window.__wfResults.some(function (x) { return x.eventId === '%s'; }) && !document.querySelector('[data-dshf=apDeny][data-dsid=\"%s\"]')" % (eid, eid))

        # 9a. 320/360/412 宽度：文档/对话层/卡片容器无横向溢出，审批卡与展开后的工具卡不撑破容器
        for vw in (320, 360, 412):
            page.set_viewport_size({"width": vw, "height": 760})
            page.wait_for_timeout(220)
            ensure_tool_open()
            eid = "shot-w%d" % vw
            push_approval(eid, "运行测试脚本", "pytest -q tests/very/long/path/for/wrap/check.py")
            page.wait_for_selector('[data-dshf=apAllow][data-dsid="%s"]' % eid)
            page.wait_for_timeout(120)
            m = metrics()
            assert m["iw"] == vw, m
            assert m["docSW"] <= m["iw"], f"{vw}px 文档横向溢出: scrollWidth={m['docSW']} > innerWidth={m['iw']}"
            assert m["chSW"] <= m["chCW"] + 1, f"{vw}px .ch 横向溢出: scrollWidth={m['chSW']} clientWidth={m['chCW']}"
            assert m["boxHidden"] is False and m["boxSW"] <= m["boxCW"] + 1, f"{vw}px #chDshCards 横向溢出: {m['boxSW']} vs {m['boxCW']}"
            assert len(m["cards"]) >= 1, f"{vw}px 未渲染审批卡"
            for c in m["cards"]:
                assert c["r"]["width"] <= m["boxContentW"] + 1, f"{vw}px 审批卡撑破容器: card={c['r']['width']} > content={m['boxContentW']}"
                assert c["r"]["left"] >= -1 and c["r"]["right"] <= m["iw"] + 1, f"{vw}px 审批卡超出屏幕: {c['r']}"
            assert len(m["tools"]) >= 1, f"{vw}px 未渲染工具卡"
            for t in m["tools"]:
                assert t["open"] is True, f"{vw}px 工具卡应处于展开状态以便测量"
                assert t["r"]["width"] <= t["pr"]["width"] + 1, f"{vw}px 工具卡撑破容器: tool={t['r']['width']} > parent={t['pr']['width']}"
                assert t["r"]["left"] >= -1 and t["r"]["right"] <= m["iw"] + 1, f"{vw}px 工具卡超出屏幕: {t['r']}"
            deny_and_wait(eid)
            print(f"9 OK {vw}px 无横向溢出: docSW={m['docSW']} ch={m['chSW']}/{m['chCW']} cards={len(m['cards'])} tools={len(m['tools'])}")
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(220)

        # 9b. 深色：审批卡截图 + 展开后的工具折叠卡截图（截图前滚到列表底部，便于目检末尾气泡）
        set_theme("dark")
        push_approval("shot-dark-ap", "执行 shell 命令", "ls -la")
        page.wait_for_selector('#chDshCards:not([hidden]) [data-dshf=apAllow][data-dsid="shot-dark-ap"]')
        page.wait_for_function("(function(){var c=document.querySelector('.ch:not([hidden]) .ch-composer'); return c && c.getAttribute('data-state') === 'idle';})()")
        page.wait_for_timeout(160)
        assert_idle_geom(composer_geom(page), "dark/390px 审批卡 idle")
        dark_bg = card_bg()
        assert dark_bg and dark_bg not in ("rgb(255, 255, 255)", "rgba(0, 0, 0, 0)"), f"深色审批卡背景异常: {dark_bg}"
        scroll_body_bottom(page)
        page.screenshot(path=str(out_dir / "fusion-dark-approval.png"))
        deny_and_wait("shot-dark-ap")
        ensure_tool_open()
        page.wait_for_timeout(120)
        scroll_body_bottom(page)
        page.screenshot(path=str(out_dir / "fusion-dark-tool-open.png"))

        # 9c. 浅色：审批卡截图 + 展开后的工具折叠卡截图
        set_theme("light")
        push_approval("shot-light-ap", "运行测试脚本", "pytest -q")
        page.wait_for_selector('#chDshCards:not([hidden]) [data-dshf=apAllow][data-dsid="shot-light-ap"]')
        page.wait_for_function("(function(){var c=document.querySelector('.ch:not([hidden]) .ch-composer'); return c && c.getAttribute('data-state') === 'idle';})()")
        page.wait_for_timeout(160)
        assert_idle_geom(composer_geom(page), "light/390px 审批卡 idle")
        light_bg = card_bg()
        assert light_bg and light_bg != dark_bg, f"深浅主题审批卡背景未区分: dark={dark_bg} light={light_bg}"
        scroll_body_bottom(page)
        page.screenshot(path=str(out_dir / "fusion-light-approval.png"))
        deny_and_wait("shot-light-ap")
        ensure_tool_open()
        page.wait_for_timeout(120)
        scroll_body_bottom(page)
        page.screenshot(path=str(out_dir / "fusion-light-tool-open.png"))
        # 工具展开、当前轮最后一条是 assistant：末尾不得有孤立 typing 空壳/空 ch-bub
        tail_shot = tail_state(page)
        assert_tail_not_orphan(tail_shot, "深浅主题截图时（工具展开后）")

        # 9d. 输入区三态定位客观几何：dark/light × 320/390/412，带审批卡时 idle 大圆麦克风必须完全落在 .ch-input 内部右侧，
        #     send 态 .ch-action 在 .ch-input 内部右侧可见且与语音小钮不重叠，清空后回到 idle；另出 send 态审批卡截图。
        for theme in ("dark", "light"):
            set_theme(theme)
            for vw in (320, 390, 412):
                page.set_viewport_size({"width": vw, "height": 760})
                page.wait_for_timeout(220)
                eid = "geom-%s-%d" % (theme, vw)
                push_approval(eid, "运行测试脚本", "pytest -q tests/very/long/path/for/wrap/check.py")
                page.wait_for_selector('#chDshCards:not([hidden]) [data-dshf=apAllow][data-dsid="%s"]' % eid)
                page.wait_for_function("(function(){var c=document.querySelector('.ch:not([hidden]) .ch-composer'); return c && c.getAttribute('data-state') === 'idle' && !document.getElementById('chDshCards').hidden;})()")
                page.wait_for_timeout(160)
                g_idle = composer_geom(page)
                assert_idle_geom(g_idle, "%s/%dpx idle+审批卡" % (theme, vw))
                page.fill(".ch-input textarea", "帮我看看这个审批再继续")
                page.wait_for_function("(function(){var c=document.querySelector('.ch:not([hidden]) .ch-composer'); return c && c.getAttribute('data-state') === 'send';})()")
                page.wait_for_timeout(160)
                g_send = composer_geom(page)
                assert_send_geom(g_send, "%s/%dpx send+审批卡" % (theme, vw))
                if theme == "light" and vw == 390:
                    scroll_body_bottom(page)
                    page.screenshot(path=str(out_dir / "fusion-send-with-approval.png"))
                page.fill(".ch-input textarea", "")
                page.wait_for_function("(function(){var c=document.querySelector('.ch:not([hidden]) .ch-composer'); return c && c.getAttribute('data-state') === 'idle';})()")
                page.wait_for_timeout(160)
                g_back = composer_geom(page)
                assert_idle_geom(g_back, "%s/%dpx 清空文字回到 idle" % (theme, vw))
                deny_and_wait(eid)
                page.wait_for_function("document.getElementById('chDshCards').hidden")
                print(f"9 OK {theme}/{vw}px idle 麦克风在 .ch-input 内右侧且不与审批卡相交，send 态 .ch-action 可见且不与语音钮重叠，清空回 idle")
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(220)
        for shot_name in ("fusion-dark-approval.png", "fusion-dark-tool-open.png", "fusion-light-approval.png", "fusion-light-tool-open.png", "fusion-send-with-approval.png"):
            sp = out_dir / shot_name
            assert sp.is_file() and sp.stat().st_size > 4000, f"截图缺失或过小: {sp}"
        print("9 OK 深浅主题审批卡/工具展开/send 态截图与 320/360/412 宽度、几何定位检查通过，shots ->", out_dir)

        # 关闭 Chat → 切榜单 tab → 切回 Chat，DSH 引擎与消息保留
        page.evaluate("window.__onBack()")
        page.click("[data-tab=rank]")
        page.wait_for_timeout(250)
        page.click("[data-tab=chat]")
        page.wait_for_timeout(350)
        assert page.evaluate("Chat.isOpen()") is True
        assert cur_info(page)["engine"] == "dsh"
        print("8 OK Mine/工具箱入口统一融入对话，切 tab 驻留保留 DSH 状态通过")

        # =====================================================================================
        # 10-16. 真机回归：内部上下文过滤 / 乐观回显去重 / turn/end error 错误上屏 / 流式半句保留 / completed+aborted 收尾 / 截图
        # =====================================================================================
        # 10. 内部注入上下文（runtime-context / working-directory / plugin / user-question-reply）不得渲染成用户气泡：
        #     同时覆盖 d.message.source 包裹 与 d.source 平铺两种形态；不消费乐观 pending、不重置 curTurn。
        ctx_cases = [
            {"seq": 100, "kind": "runtime-context", "text": "CTX-A-内部运行上下文", "wrapped": True},
            {"seq": 101, "kind": "working-directory", "text": "CTX-B-工作目录", "wrapped": False},
            {"seq": 102, "kind": "plugin", "text": "CTX-C-插件注入", "wrapped": True},
            {"seq": 103, "kind": "user-question-reply", "text": "CTX-D-提问回复", "wrapped": False},
        ]
        page.evaluate("""(cases) => {
          var sid = Chat._internal.dshHost.cur().dshSessionId;
          var out = [];
          for (var i = 0; i < cases.length; i++) {
            var c = cases[i];
            if (c.wrapped) out.push(window.__evWrap(sid, window.__rec('user/message', c.seq, { message: { role: 'user', source: { kind: c.kind }, content: [{ type: 'text', text: c.text }] } })));
            else out.push(window.__evWrap(sid, window.__rec('user/message', c.seq, { role: 'user', source: { kind: c.kind }, text: c.text })));
          }
          window.__dshNativeEvent(out);
        }""", ctx_cases)
        page.wait_for_function("(function(){ var d = ChatDshFusion._debugInfo(Chat._internal.dshHost.cur().dshSessionId); return d.maxSeq >= 103 && d.recent.some(function (r) { return r.seq === 103 && r.type === 'user/message' && r.sub === 'user-question-reply'; }); })()")
        page.wait_for_timeout(180)
        u_txts = ch_u_texts(page)
        for c in ctx_cases:
            assert not any(c["text"] in t for t in u_txts), f"内部上下文 {c['kind']} 被渲染成用户气泡: {u_txts}"
        cur_msgs = cur_info(page)["msgs"]
        for c in ctx_cases:
            assert not any(c["text"] in (m["content"] or "") for m in cur_msgs), f"内部上下文 {c['kind']} 进入了 s.msgs: {cur_msgs}"
        diag1 = debug_info(page, sid)
        subs1 = {(r["seq"], r["type"]): r["sub"] for r in diag1["recent"]}
        assert subs1.get((100, "user/message")) == "runtime-context", diag1["recent"]
        assert subs1.get((101, "user/message")) == "working-directory", diag1["recent"]
        assert subs1.get((102, "user/message")) == "plugin", diag1["recent"]
        assert subs1.get((103, "user/message")) == "user-question-reply", diag1["recent"]
        # 真正的用户输入仍然正常渲染且各恰好一条（Z1 = d.message 包裹 + rpcId；Z2 = 扁平 source.kind=user）
        page.evaluate("""(sid) => {
          window.__dshNativeEvent([
            window.__evWrap(sid, window.__rec('user/message', 104, { message: { role: 'user', source: { kind: 'user', rpcId: 'r-u1' }, content: [{ type: 'text', text: 'Z1-真实用户输入' }] } })),
            window.__evWrap(sid, window.__rec('user/message', 105, { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Z2-扁平真实用户输入' }] }))
          ]);
        }""", sid)
        page.wait_for_function("(function(){ var d = ChatDshFusion._debugInfo(Chat._internal.dshHost.cur().dshSessionId); return d.maxSeq >= 105; })()")
        page.wait_for_timeout(180)
        u_txts = ch_u_texts(page)
        assert sum(1 for t in u_txts if "Z1-真实用户输入" in t) == 1, f"Z1 应恰好渲染 1 条用户气泡: {u_txts}"
        assert sum(1 for t in u_txts if "Z2-扁平真实用户输入" in t) == 1, f"Z2 应恰好渲染 1 条用户气泡: {u_txts}"
        for c in ctx_cases:
            assert not any(c["text"] in t for t in u_txts), f"内部上下文 {c['kind']} 在后续重建后被渲染: {u_txts}"
        print("10 OK 内部上下文过滤：runtime-context/working-directory/plugin/user-question-reply 四种注入均未渲染为用户气泡，真实输入 Z1/Z2 各恰好 1 条")

        # 11. 乐观回显去重（d.source 平铺形态）：输入框真实发送 → __dshPrompts 记录 requestId → durable user/message 按 rpcId 匹配，气泡恰好 1 条
        n_before = page.evaluate("window.__dshPrompts.length")
        q_text = "乐观去重测试文本Q"
        req_q = send_task(page, q_text, n_before)
        assert isinstance(req_q, str) and len(req_q) >= 8, f"session/prompt 未记录 requestId: {req_q!r}"
        st_q = page.evaluate("""() => { var s = Chat._internal.dshHost.cur(); var loc = ChatDshFusion._internal.localByLingda[s.id] || { pending: [] }; var g = document.querySelector('.ch:not([hidden]) .ch-composer'); var a = document.querySelector('.ch:not([hidden]) .ch-action'); return { waiting: ChatDshFusion.isWaiting(s), busy: ChatDshFusion.isBusy(s), state: g ? g.getAttribute('data-state') : '', pending: loc.pending.length, stop: !!(a && a.querySelector('.ch-stop-sq')) }; }""")
        assert st_q["waiting"] is True and st_q["busy"] is True and st_q["state"] == "stop" and st_q["pending"] == 1 and st_q["stop"] is True, f"发送后应处于等待/停止态: {st_q}"
        page.evaluate("""([sid, reqId]) => {
          window.__dshNativeEvent([
            window.__evWrap(sid, window.__rec('user/message', 110, { message: { role: 'user', content: [{ type: 'text', text: '乐观去重测试文本Q' }] }, source: { kind: 'user', rpcId: reqId }, turn: 10 })),
            window.__evWrap(sid, window.__rec('turn/end', 111, { turn: 10, reason: { kind: 'completed' } }))
          ]);
        }""", [sid, req_q])
        page.wait_for_function("(function(){ var d = ChatDshFusion._debugInfo(Chat._internal.dshHost.cur().dshSessionId); return d.maxSeq >= 111 && d.running === false && d.isWaiting === false; })()")
        page.wait_for_timeout(200)
        u_txts = ch_u_texts(page)
        assert sum(1 for t in u_txts if q_text in t) == 1, f"乐观气泡 + durable 应合并为恰好 1 条 .ch-u: {u_txts}"
        pend_q = page.evaluate("(function(){ var s = Chat._internal.dshHost.cur(); var loc = ChatDshFusion._internal.localByLingda[s.id] || { pending: [] }; return loc.pending.length; })()")
        assert pend_q == 0, f"durable user/message 按 rpcId 匹配后 pending 应清零: {pend_q}"
        assert page.evaluate("ChatDshFusion.isBusy(Chat._internal.dshHost.cur())") is False, "turn/end completed 后 isBusy 应为 false"
        print("11 OK 乐观去重：输入框真实发送记录 requestId，d.source 平铺 user/message 按 rpcId 匹配，用户气泡恰好 1 条")

        # 12. 输入框发真实任务 → turn/start → turn/end reason error（无 assistant/message）：错误气泡可见、用户气泡保留、等待态解除、按钮恢复非停止态
        n_before = page.evaluate("window.__dshPrompts.length")
        e1_text = "请帮我总结今天的待办事项E1"
        req_e1 = send_task(page, e1_text, n_before)
        st_e1 = page.evaluate("""() => { var s = Chat._internal.dshHost.cur(); var loc = ChatDshFusion._internal.localByLingda[s.id] || { pending: [] }; var g = document.querySelector('.ch:not([hidden]) .ch-composer'); return { waiting: ChatDshFusion.isWaiting(s), busy: ChatDshFusion.isBusy(s), state: g ? g.getAttribute('data-state') : '', pending: loc.pending.length }; }""")
        assert st_e1["waiting"] is True and st_e1["busy"] is True and st_e1["state"] == "stop" and st_e1["pending"] == 1, f"真实任务发送后应处于等待态: {st_e1}"
        errs_before3 = len(errmsg_texts(page))
        page.evaluate("""(sid) => {
          window.__dshNativeEvent([
            window.__evWrap(sid, window.__rec('turn/start', 120, { turn: 11 })),
            window.__evWrap(sid, window.__rec('turn/end', 121, { turn: 11, reason: { kind: 'error', error: { message: '401 Invalid API key from provider', code: 'AUTH' } } }))
          ]);
        }""", sid)
        page.wait_for_function("(function(){ var d = ChatDshFusion._debugInfo(Chat._internal.dshHost.cur().dshSessionId); return d.maxSeq >= 121 && d.running === false && d.isWaiting === false; })()")
        page.wait_for_function("document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-errmsg').length === %d" % (errs_before3 + 1))
        page.wait_for_timeout(180)
        errs3 = errmsg_texts(page)
        assert len(errs3) == errs_before3 + 1, f"401 错误应产出恰好 1 条错误气泡: {errs3}"
        AUTH_FRIENDLY = '模型接口鉴权失败（401）：请检查 DSH 模型密钥是否正确或已过期。'
        assert errs3[-1] == AUTH_FRIENDLY, f"401 错误气泡应为友好短句: {errs3[-1]}"
        assert "Invalid API key" not in errs3[-1] and "AUTH" not in errs3[-1] and len(errs3[-1]) < 80, f"401 错误气泡不应暴露原始错误串: {errs3[-1]}"
        vis3 = page.evaluate("""() => { var es = document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-errmsg'); var el = es[es.length - 1]; var b = document.querySelector('.ch:not([hidden]) .ch-body'); if (!el || !b) return null; var r = el.getBoundingClientRect(), br = b.getBoundingClientRect(); return { visible: r.width > 0 && r.height > 0, text: String(el.innerText || '').trim(), inView: r.bottom > br.top && r.top < br.bottom }; }""")
        assert vis3 and vis3["visible"] is True and vis3["text"] == AUTH_FRIENDLY and vis3["inView"] is True, f"错误气泡不可见: {vis3}"
        det3 = page.evaluate("""() => { var ms = document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-msg.ch-err'); var msg = ms[ms.length - 1]; var d = msg ? msg.querySelector('details.ch-err-detail') : null; var p = d ? d.querySelector('p') : null; var r = p ? p.getBoundingClientRect() : null; return { hasDetails: !!d, open: d ? !!d.open : false, pVisible: !!(p && (typeof p.checkVisibility === 'function' ? p.checkVisibility() : (!!(d && d.open) && r && r.width > 0 && r.height > 0))), pText: p ? String(p.textContent || '') : '', summary: d && d.querySelector('summary') ? String(d.querySelector('summary').textContent || '') : '' }; }""")
        assert det3["hasDetails"] is True and det3["open"] is False and det3["pVisible"] is False and det3["summary"] == '查看详情', f"401 错误气泡应有默认收起的查看详情: {det3}"
        assert "401 Invalid API key from provider" in det3["pText"] and "AUTH" in det3["pText"], f"401 原文应保存在折叠详情内: {det3}"
        assert page.locator(".ch:not([hidden]) .ch-msg.ch-err details.ch-err-detail p").last.is_visible() is False, '401 详情默认收起时内部 p 不应可见'
        u_txts = ch_u_texts(page)
        assert sum(1 for t in u_txts if e1_text in t) == 1, f"错误轮次后用户气泡应保留且恰好 1 条 .ch-u: {u_txts}"
        st_e1b = page.evaluate("""() => { var s = Chat._internal.dshHost.cur(); var g = document.querySelector('.ch:not([hidden]) .ch-composer'); var a = document.querySelector('.ch:not([hidden]) .ch-action'); return { waiting: ChatDshFusion.isWaiting(s), busy: ChatDshFusion.isBusy(s), state: g ? g.getAttribute('data-state') : '', stop: !!(a && a.querySelector('.ch-stop-sq')), stopBtn: !!(a && a.classList.contains('busy')) }; }""")
        assert st_e1b["waiting"] is False and st_e1b["busy"] is False, f"turn/end error 后 isWaiting/isBusy 必须为 false: {st_e1b}"
        assert st_e1b["state"] == "idle" and st_e1b["stop"] is False and st_e1b["stopBtn"] is False, f"错误收尾后发送按钮应恢复非停止态: {st_e1b}"
        diag3 = debug_info(page, sid)
        assert diag3["running"] is False and diag3["isWaiting"] is False, diag3
        assert diag3["lastError"] == AUTH_FRIENDLY, f"_debugInfo.lastError 应为友好短句: {diag3}"
        assert "401 Invalid API key from provider" in diag3.get("lastErrorRaw", "") and "AUTH" in diag3["lastErrorRaw"], f"_debugInfo.lastErrorRaw 应保留原始错误串: {diag3}"
        assert {"seq": 121, "type": "turn/end", "sub": "error"} in diag3["recent"], f"recent 应记录 turn/end sub=error: {diag3['recent']}"
        errs_now = len(errmsg_texts(page))
        print("12 OK 真实任务 turn/end error(401) 上屏，用户气泡保留、isWaiting/isBusy=false、按钮非停止态、_debugInfo.lastError=" + diag3["lastError"])

        # 13. error.failure{message, code} 形态同样上屏并记录 lastError
        n_before = page.evaluate("window.__dshPrompts.length")
        e2_text = "请帮我整理一下本周的会议纪要E2"
        req_e2 = send_task(page, e2_text, n_before)
        page.evaluate("""(sid) => {
          window.__dshNativeEvent([
            window.__evWrap(sid, window.__rec('turn/start', 130, { turn: 12 })),
            window.__evWrap(sid, window.__rec('turn/end', 131, { turn: 12, reason: { kind: 'error', error: { failure: { message: 'upstream timeout 504', code: 'TIMEOUT' } } } }))
          ]);
        }""", sid)
        page.wait_for_function("(function(){ var d = ChatDshFusion._debugInfo(Chat._internal.dshHost.cur().dshSessionId); return d.maxSeq >= 131 && d.running === false && d.isWaiting === false; })()")
        page.wait_for_function("document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-errmsg').length === %d" % (errs_now + 1))
        page.wait_for_timeout(160)
        errs4 = errmsg_texts(page)
        assert len(errs4) == errs_now + 1, f"failure 形态错误应新增恰好 1 条错误气泡: {errs4}"
        TIMEOUT_FRIENDLY = '模型请求超时：网络较慢或接口未响应，请稍后点重发。'
        assert errs4[-1] == TIMEOUT_FRIENDLY, f"failure 形态 timeout 错误气泡应为友好短句: {errs4[-1]}"
        diag4 = debug_info(page, sid)
        assert diag4["lastError"] == TIMEOUT_FRIENDLY, diag4
        assert "upstream timeout 504" in diag4.get("lastErrorRaw", "") and "TIMEOUT" in diag4["lastErrorRaw"], diag4
        det4 = page.evaluate("""() => { var ms = document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-msg.ch-err'); var msg = ms[ms.length - 1]; var d = msg ? msg.querySelector('details.ch-err-detail') : null; var p = d ? d.querySelector('p') : null; return { hasDetails: !!d, open: d ? !!d.open : false, text: p ? String(p.textContent || '') : '' }; }""")
        assert det4["hasDetails"] is True and det4["open"] is False and "upstream timeout 504" in det4["text"] and "TIMEOUT" in det4["text"], f"timeout 原文应保存在折叠详情内: {det4}"
        assert sum(1 for t in ch_u_texts(page) if e2_text in t) == 1, f"E2 用户气泡应保留: {ch_u_texts(page)}"
        assert page.evaluate("ChatDshFusion.isWaiting(Chat._internal.dshHost.cur())") is False and page.evaluate("ChatDshFusion.isBusy(Chat._internal.dshHost.cur())") is False, "failure 形态 turn/end 后等待态应解除"
        print("13 OK error.failure 形态（upstream timeout 504 / TIMEOUT）上屏且 lastError 记录: " + diag4["lastError"])

        # 14. 已流出的部分助手文本不因 turn/end error 丢失：文本与错误气泡同时在 .ch-body 可见，助手气泡非 streaming，错误气泡紧跟其后
        n_before = page.evaluate("window.__dshPrompts.length")
        e3_text = "请帮我写一段说明文字E3"
        req_e3 = send_task(page, e3_text, n_before)
        page.evaluate("""(sid) => {
          window.__dshNativeEvent([
            window.__evWrap(sid, window.__rec('turn/start', 140, { turn: 13 })),
            window.__streamWrap(sid, { type: 'start', attemptId: 'att13', turn: 13, step: 1, startedAfterSeq: 140 }),
            window.__chunk(sid, 'att13', 0, { type: 'text-delta', text: '流式半句内容保留' })
          ]);
        }""", sid)
        page.wait_for_selector(".ch-body >> text=流式半句内容保留")
        mid5 = page.evaluate("""() => { var s = Chat._internal.dshHost.cur(); var ms = s.msgs; var a = null; for (var i = ms.length - 1; i >= 0; i--) if (ms[i].role === 'assistant' && String(ms[i].content || '').indexOf('流式半句内容保留') >= 0) { a = ms[i]; break; } return { streaming: !!(a && a.streaming), busy: ChatDshFusion.isBusy(s), waiting: ChatDshFusion.isWaiting(s) }; }""")
        assert mid5["streaming"] is True and mid5["busy"] is True, f"流式输出中助手气泡应为 streaming 且 busy: {mid5}"
        page.evaluate("""(sid) => {
          window.__dshNativeEvent([
            window.__evWrap(sid, window.__rec('turn/end', 141, { turn: 13, reason: { kind: 'error', error: { message: 'stream broken 502' } } }))
          ]);
        }""", sid)
        page.wait_for_function("(function(){ var d = ChatDshFusion._debugInfo(Chat._internal.dshHost.cur().dshSessionId); return d.maxSeq >= 141 && d.running === false && d.isWaiting === false; })()")
        page.wait_for_function("document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-errmsg').length === %d" % (errs_now + 2))
        page.wait_for_timeout(200)
        body5 = page.evaluate("""() => { var b = document.querySelector('.ch:not([hidden]) .ch-body'); return String(b.innerText || ''); }""")
        STREAM502_FRIENDLY = '模型服务暂时不可用（502）：请稍后重试或切换模型。'
        assert "流式半句内容保留" in body5, f"已流出的部分助手文本丢失: {body5[-400:]}"
        assert STREAM502_FRIENDLY in body5, f"502 友好错误文本未上屏: {body5[-400:]}"
        assert "stream broken 502" not in body5, f"默认收起时正文不应直接露出原始错误串: {body5[-400:]}"
        st5 = page.evaluate("""() => { var layer = document.querySelector('.ch:not([hidden])'); var body = layer.querySelector('.ch-body'); var s = Chat._internal.dshHost.cur(); var ms = s.msgs; var ai = -1, ei = -1; for (var i = 0; i < ms.length; i++) { var m = ms[i]; if (m.role === 'assistant' && !m.err && String(m.content || '').indexOf('流式半句内容保留') >= 0) ai = i; if (m.role === 'assistant' && m.err && String(m.err).indexOf('模型服务暂时不可用（502）') >= 0) ei = i; } var domMsgs = Array.prototype.slice.call(body.querySelectorAll('.ch-msg')); var domA = -1, domE = -1; for (var k = 0; k < domMsgs.length; k++) { var t = String(domMsgs[k].innerText || ''); if (domA < 0 && domMsgs[k].classList.contains('ch-a') && t.indexOf('流式半句内容保留') >= 0) domA = k; if (domE < 0 && t.indexOf('模型服务暂时不可用（502）') >= 0) domE = k; } var aMsg = ai >= 0 ? ms[ai] : null; return { ai: ai, ei: ei, domA: domA, domE: domE, streaming: !!(aMsg && aMsg.streaming), typing: body.querySelectorAll('.ch-typing').length, waiting: ChatDshFusion.isWaiting(s), busy: ChatDshFusion.isBusy(s) }; }""")
        assert st5["ai"] >= 0 and st5["ei"] >= 0 and st5["ai"] < st5["ei"], f"错误气泡应紧跟部分助手文本之后: {st5}"
        assert st5["domA"] >= 0 and st5["domE"] >= 0 and st5["domA"] < st5["domE"], f"DOM 顺序应为助手文本在前、错误气泡在后: {st5}"
        assert st5["streaming"] is False, f"已定稿的部分助手文本不应残留 streaming: {st5}"
        assert st5["typing"] == 0, f"错误收尾后不应残留 typing 空壳: {st5}"
        assert st5["waiting"] is False and st5["busy"] is False, f"错误收尾后等待态应解除: {st5}"
        assert sum(1 for t in ch_u_texts(page) if e3_text in t) == 1, f"E3 用户气泡应保留且恰好 1 条: {ch_u_texts(page)}"
        errs5 = errmsg_texts(page)
        assert len(errs5) == errs_now + 2, f"错误气泡计数应再 +1: {errs5}"
        assert errs5[-1] == STREAM502_FRIENDLY, f"502 错误气泡应为友好短句: {errs5[-1]}"
        det5 = page.evaluate("""() => { var ms = document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-msg.ch-err'); var msg = ms[ms.length - 1]; var d = msg ? msg.querySelector('details.ch-err-detail') : null; var p = d ? d.querySelector('p') : null; return { hasDetails: !!d, open: d ? !!d.open : false, text: p ? String(p.textContent || '') : '' }; }""")
        assert det5["hasDetails"] is True and det5["open"] is False and "stream broken 502" in det5["text"], f"502 原文应保存在折叠详情内: {det5}"
        assert "流式半句内容保留" in cur_info(page)["msgs"][st5["ai"]]["content"], "部分助手文本应定稿在 msgs 中"
        print("14 OK 流式半句保留：turn/end error 后部分助手文本与错误气泡同屏，前者非 streaming、后者紧跟其后，无 typing 残留")

        # 15. 正常文本流 + turn/end completed 不新增错误气泡；turn/end aborted 也不产生红色错误气泡；_debugInfo.recent 有界有序
        errs_n = len(errmsg_texts(page))
        n_before = page.evaluate("window.__dshPrompts.length")
        e4_text = "请帮我确认发布清单E4"
        req_e4 = send_task(page, e4_text, n_before)
        page.evaluate("""(sid) => {
          window.__dshNativeEvent([
            window.__evWrap(sid, window.__rec('turn/start', 150, { turn: 14 })),
            window.__streamWrap(sid, { type: 'start', attemptId: 'att14', turn: 14, step: 1, startedAfterSeq: 150 }),
            window.__chunk(sid, 'att14', 0, { type: 'text-delta', text: '正常完成回复' }),
            window.__chunk(sid, 'att14', 1, { type: 'text-delta', text: '：已全部处理。' }),
            window.__evWrap(sid, window.__rec('turn/end', 151, { turn: 14, reason: { kind: 'completed' } }))
          ]);
        }""", sid)
        page.wait_for_function("(function(){ var d = ChatDshFusion._debugInfo(Chat._internal.dshHost.cur().dshSessionId); return d.maxSeq >= 151 && d.running === false && d.isWaiting === false; })()")
        page.wait_for_function("(function(){ var b = document.querySelector('.ch:not([hidden]) .ch-body'); return !!b && b.innerText.indexOf('正常完成回复：已全部处理。') >= 0; })()")
        page.wait_for_timeout(200)
        s6 = page.evaluate("""() => { var s = Chat._internal.dshHost.cur(); var ms = s.msgs; var a = null; for (var i = ms.length - 1; i >= 0; i--) if (ms[i].role === 'assistant' && String(ms[i].content || '').indexOf('正常完成回复') >= 0) { a = ms[i]; break; } return { streaming: !!(a && a.streaming), waiting: ChatDshFusion.isWaiting(s), busy: ChatDshFusion.isBusy(s), typing: document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-typing').length }; }""")
        assert s6["streaming"] is False and s6["waiting"] is False and s6["busy"] is False and s6["typing"] == 0, f"completed 收尾异常: {s6}"
        assert len(errmsg_texts(page)) == errs_n, f"completed 不应新增错误气泡: {errmsg_texts(page)}"
        assert sum(1 for t in ch_u_texts(page) if e4_text in t) == 1, f"E4 用户气泡应保留: {ch_u_texts(page)}"
        n_before = page.evaluate("window.__dshPrompts.length")
        e5_text = "请帮我归档本周文档E5"
        req_e5 = send_task(page, e5_text, n_before)
        page.evaluate("""(sid) => {
          window.__dshNativeEvent([
            window.__evWrap(sid, window.__rec('turn/start', 160, { turn: 15 })),
            window.__evWrap(sid, window.__rec('turn/end', 161, { turn: 15, reason: { kind: 'aborted', reason: { kind: 'user-cancel' } } }))
          ]);
        }""", sid)
        page.wait_for_function("(function(){ var d = ChatDshFusion._debugInfo(Chat._internal.dshHost.cur().dshSessionId); return d.maxSeq >= 161 && d.running === false && d.isWaiting === false; })()")
        page.wait_for_timeout(200)
        assert len(errmsg_texts(page)) == errs_n, f"aborted 不应新增红色错误气泡: {errmsg_texts(page)}"
        assert sum(1 for t in ch_u_texts(page) if e5_text in t) == 1, f"E5 用户气泡应保留: {ch_u_texts(page)}"
        assert page.evaluate("ChatDshFusion.isWaiting(Chat._internal.dshHost.cur())") is False and page.evaluate("ChatDshFusion.isBusy(Chat._internal.dshHost.cur())") is False, "aborted 后等待态应解除"
        diag6 = debug_info(page, sid)
        assert 1 <= len(diag6["recent"]) <= 30, f"recent 应为有界环形（1..30）: {len(diag6['recent'])}"
        seqs6 = [r["seq"] for r in diag6["recent"]]
        assert seqs6 == sorted(seqs6) and len(seqs6) == len(set(seqs6)), f"recent 应按 seq 递增且无重复: {seqs6}"
        assert diag6["maxSeq"] >= 161 and isinstance(diag6["drafts"], int), f"maxSeq/drafts 异常: {diag6}"
        print("15 OK completed 正常收尾保正文且不新增错误气泡；aborted 不产红色错误气泡、保留用户气泡并解除等待态；_debugInfo recent=%d 条有界有序、maxSeq=%s" % (len(diag6["recent"]), diag6["maxSeq"]))

        # 16. 截图：真实用户气泡 + 助手部分文本 + .ch-errmsg 错误气泡同屏（E3 轮次）
        set_theme("light")
        page.wait_for_timeout(200)
        page.evaluate("""() => { var b = document.querySelector('.ch:not([hidden]) .ch-body'); var us = b.querySelectorAll('.ch-msg.ch-u'); var tgt = null; for (var i = 0; i < us.length; i++) if (String(us[i].innerText || '').indexOf('请帮我写一段说明文字E3') >= 0) tgt = us[i]; if (b && tgt) { var br = b.getBoundingClientRect(), tr = tgt.getBoundingClientRect(); b.scrollTop += (tr.top - br.top) - 12; } }""")
        page.wait_for_timeout(260)
        shot_err = out_dir / "fusion-turn-error-shown.png"
        page.screenshot(path=str(shot_err))
        assert shot_err.is_file() and shot_err.stat().st_size > 4000, f"错误同屏截图缺失或过小: {shot_err}"
        vis7 = page.evaluate("""() => { var layer = document.querySelector('.ch:not([hidden])'); var b = layer.querySelector('.ch-body'); var br = b.getBoundingClientRect(); var R = function (el) { var r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, h: r.height, w: r.width }; }; var u = null, a = null, e = null; var us = b.querySelectorAll('.ch-msg.ch-u'); for (var i = 0; i < us.length; i++) if (String(us[i].innerText || '').indexOf('请帮我写一段说明文字E3') >= 0) u = us[i]; var as = b.querySelectorAll('.ch-msg.ch-a'); for (var j = 0; j < as.length; j++) { var at = String(as[j].innerText || ''); if (at.indexOf('流式半句内容保留') >= 0 && at.indexOf('模型服务暂时不可用（502）') < 0) a = as[j]; } var es = b.querySelectorAll('.ch-errmsg'); for (var k = 0; k < es.length; k++) if (String(es[k].innerText || '').indexOf('模型服务暂时不可用（502）') >= 0) e = es[k]; var inView = function (el) { if (!el) return false; var r = el.getBoundingClientRect(); return r.height > 0 && r.top >= br.top - 1 && r.bottom <= br.bottom + 1; }; return { body: R(b), u: u ? R(u) : null, a: a ? R(a) : null, e: e ? R(e) : null, uIn: inView(u), aIn: inView(a), eIn: inView(e), theme: document.documentElement.getAttribute('data-theme') || '' }; }""")
        assert vis7["uIn"] is True and vis7["aIn"] is True and vis7["eIn"] is True, f"用户气泡/助手部分文本/错误气泡应同时在 .ch-body 可视区域内: {vis7}"
        assert vis7["u"]["top"] < vis7["a"]["top"] < vis7["e"]["top"], f"同屏顺序应为用户 → 助手部分文本 → 错误气泡: {vis7}"
        print("16 OK 错误同屏截图: %s（用户气泡 + 部分助手文本 + .ch-errmsg 均在 .ch-body 可视区内，theme=%s）" % (shot_err, vis7["theme"]))
        print("10-16 NEW-REGRESSION ALL PASSED: 内部上下文过滤 / 乐观去重 / 401 错误 / failure 形态 / 流式半句保留 / completed+aborted 收尾 / 同屏截图")

        # 17. 真实 402 insufficient_balance 长原始串 → 友好短句 + 「查看详情」折叠原始 JSON（默认收起、可展开、浅/深色截图）
        QUOTA_FRIENDLY = "当前接口的 API 钱包需要首次充值（402）。请先在服务商平台完成首充，或换用其他接口。"
        LOW_BALANCE = "当前接口的可用余额不足（402）。请核对服务商账户余额，或换用其他接口。"
        raw_402_obj = {
            "code": "insufficient_balance",
            "details": {"billingReason": "first_recharge_required", "workspaceId": "ws-7f3a9c2e42d1"},
            "message": "[code=insufficient_balance] This workspace needs its first API wallet recharge. (workspaceId=ws-7f3a9c2e42d1, billingReason=first_recharge_required)",
        }
        REAL_402_MSG = "402: " + json.dumps(raw_402_obj, ensure_ascii=False) + "（QUOTA）"
        assert len(REAL_402_MSG) > 260 and "billingReason" in REAL_402_MSG and "workspaceId" in REAL_402_MSG

        def scroll_last_err_into_view():
            page.evaluate("""() => { var b = document.querySelector('.ch:not([hidden]) .ch-body'); var ms = b.querySelectorAll('.ch-msg.ch-err'); var el = ms[ms.length - 1]; var br = b.getBoundingClientRect(), er = el.getBoundingClientRect(); b.scrollTop += (er.bottom - br.bottom) + 12; }""")
            page.wait_for_timeout(200)

        def read_last_err_dom():
            return page.evaluate("""() => { var b = document.querySelector('.ch:not([hidden]) .ch-body'); var br = b.getBoundingClientRect(); var ms = b.querySelectorAll('.ch-msg'); var el = ms[ms.length - 1]; var er = el.getBoundingClientRect(); var e = el.querySelector('.ch-errmsg'); var d = el.querySelector('details.ch-err-detail'); var sm = d ? d.querySelector('summary') : null; var p = d ? d.querySelector('p') : null; var pr = p ? p.getBoundingClientRect() : null; var sr = sm ? sm.getBoundingClientRect() : null; var eRect = e ? e.getBoundingClientRect() : null; return { cls: String(el.className || ''), inView: er.height > 0 && er.top >= br.top - 1 && er.bottom <= br.bottom + 1, errText: e ? String(e.innerText || '').trim() : '', errVisible: !!(eRect && eRect.width > 0 && eRect.height > 0), hasDetails: !!d, open: !!(d && d.open), pVisible: !!(p && (typeof p.checkVisibility === 'function' ? p.checkVisibility() : (!!(d && d.open) && pr && pr.width > 0 && pr.height > 0))), pText: p ? String(p.textContent || '') : '', pInBodyV: (d && d.open && pr) ? (pr.top >= br.top - 1 && pr.bottom <= br.bottom + 1) : false, summary: sm ? String(sm.textContent || '') : '', summaryH: sr ? sr.height : 0, pScrollW: p ? p.scrollWidth : -1, pClientW: p ? p.clientWidth : -1, pInBodyW: (d && d.open && pr) ? (pr.right <= br.right + 1 && pr.left >= br.left - 1) : false, msgW: er.width, bodyW: br.width, elH: er.height, bodyH: br.height }; }""")

        errs_16 = len(errmsg_texts(page))
        n_before = page.evaluate("window.__dshPrompts.length")
        e6_text = "请帮我核对本月账单E6"
        req_e6 = send_task(page, e6_text, n_before)
        page.evaluate("""(a) => {
          window.__dshNativeEvent([
            window.__evWrap(a.sid, window.__rec('turn/start', 300, { turn: 30 })),
            window.__evWrap(a.sid, window.__rec('turn/end', 301, { turn: 30, reason: { kind: 'error', error: { message: a.msg, code: 'QUOTA' } } }))
          ]);
        }""", {"sid": sid, "msg": REAL_402_MSG})
        page.wait_for_function("(function(){ var d = ChatDshFusion._debugInfo(Chat._internal.dshHost.cur().dshSessionId); return d.maxSeq >= 301 && d.running === false && d.isWaiting === false; })()")
        page.wait_for_function("(function(){ return document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-errmsg').length === %d; })()" % (errs_16 + 1))
        page.wait_for_timeout(200)
        errs17 = errmsg_texts(page)
        assert len(errs17) == errs_16 + 1, f"E6 402 应新增 1 条错误气泡: {len(errs17)} vs {errs_16}"
        e17 = errs17[-1]
        assert e17 == QUOTA_FRIENDLY, f"402 真机原始串应收敛为友好短句，实际: {e17!r}"
        assert "首次充值" in e17 and "402" in e17 and len(e17) < 80 and chr(10) not in e17, f"402 友好短句形态异常: {e17!r}"
        assert "检查网络" not in page.locator(".ch-body .ch-msg.ch-err").last.inner_text()
        for leak17 in ("billingReason", "workspaceId", "insufficient_balance", "This workspace", "QUOTA"):
            assert leak17 not in e17, f"气泡短句不应泄露原始片段 {leak17!r}: {e17!r}"
        diag17 = debug_info(page, sid)
        assert diag17["lastError"] == QUOTA_FRIENDLY, f"lastError 应为友好短句: {diag17.get('lastError')!r}"
        for fr17 in ("insufficient_balance", "billingReason", "first_recharge_required", "ws-7f3a9c2e42d1", "（QUOTA）"):
            assert fr17 in diag17["lastErrorRaw"], f"lastErrorRaw 应保留原始片段 {fr17!r}: {str(diag17.get('lastErrorRaw'))[:200]!r}"
        m17 = page.evaluate("""() => { var s = Chat._internal.dshHost.cur(); var m = s.msgs[s.msgs.length - 1]; return { role: m.role, err: m.err || '', raw: typeof m.dshErrRaw === 'string' ? m.dshErrRaw : null }; }""")
        assert m17["role"] == "assistant" and m17["err"] == QUOTA_FRIENDLY, f"msgs 末条应为友好错误助手消息: {m17}"
        assert m17["raw"] == REAL_402_MSG, f"msgs 末条 dshErrRaw 应保留完整原始串: {str(m17['raw'])[:120]!r}"

        scroll_last_err_into_view()
        dom17 = read_last_err_dom()
        assert "ch-a" in dom17["cls"].split() and "ch-err" in dom17["cls"].split(), f"末条应为助手错误气泡 ch-a ch-err: {dom17['cls']!r}"
        assert dom17["inView"] is True, f"402 错误气泡应完整滚入 .ch-body 可视区: elH={dom17['elH']} bodyH={dom17['bodyH']} inView={dom17['inView']}"
        assert dom17["errText"] == QUOTA_FRIENDLY and dom17["errVisible"] is True, f"402 错误气泡文本异常: {dom17}"
        assert dom17["hasDetails"] is True and dom17["open"] is False and dom17["pVisible"] is False, f"「查看详情」默认应收起: {dom17}"
        assert dom17["summary"] == "查看详情" and dom17["summaryH"] >= 27, f"「查看详情」summary 触控高度不足: {dom17['summaryH']}"
        assert dom17["pText"] == REAL_402_MSG, f"折叠详情应保留完整原始串: {dom17['pText'][:200]!r}"
        assert page.locator(".ch:not([hidden]) .ch-body .ch-msg.ch-err details.ch-err-detail p").last.is_visible() is False, "收起态下原始详情 p 不应可见"
        assert dom17["msgW"] <= dom17["bodyW"] + 1, f"错误气泡不应超出正文宽度: msgW={dom17['msgW']} bodyW={dom17['bodyW']}"
        set_theme("light")
        scroll_last_err_into_view()
        shot17a = out_dir / "fusion-error-friendly.png"
        page.screenshot(path=str(shot17a))
        assert shot17a.is_file() and shot17a.stat().st_size > 4000, f"402 友好错误（收起）截图缺失: {shot17a}"

        page.locator(".ch:not([hidden]) .ch-body .ch-msg.ch-err details.ch-err-detail summary").last.click()
        page.wait_for_function("(function(){ var ms = document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-msg.ch-err'); var d = ms[ms.length - 1] ? ms[ms.length - 1].querySelector('details.ch-err-detail') : null; return !!(d && d.open); })()")
        page.wait_for_timeout(220)
        scroll_last_err_into_view()
        dom17b = read_last_err_dom()
        assert dom17b["open"] is True and dom17b["pVisible"] is True, f"点击「查看详情」后原始串应展开可见: {dom17b}"
        assert page.locator(".ch:not([hidden]) .ch-body .ch-msg.ch-err details.ch-err-detail p").last.is_visible() is True, "展开后详情 p 应可见"
        assert dom17b["pText"] == REAL_402_MSG, "展开后详情原文应与收起时一致"
        assert dom17b["pScrollW"] <= dom17b["pClientW"] + 2, f"展开的长 JSON 应换行不横向溢出: scrollW={dom17b['pScrollW']} clientW={dom17b['pClientW']}"
        assert dom17b["pInBodyW"] is True and dom17b["pInBodyV"] is True, f"展开后的详情应完整在正文区域内: {dom17b}"
        shot17b = out_dir / "fusion-error-friendly-expanded.png"
        page.screenshot(path=str(shot17b))
        assert shot17b.is_file() and shot17b.stat().st_size > 4000, f"402 友好错误（展开）截图缺失: {shot17b}"

        set_theme("dark")
        scroll_last_err_into_view()
        dom17c = read_last_err_dom()
        assert dom17c["open"] is True and dom17c["pVisible"] is True and dom17c["pText"] == REAL_402_MSG, f"深色主题下详情应保持展开: {dom17c}"
        assert dom17c["pInBodyW"] is True and dom17c["pInBodyV"] is True, f"深色主题下详情应完整在正文区域内: {dom17c}"
        shot17c = out_dir / "fusion-error-friendly-dark.png"
        page.screenshot(path=str(shot17c))
        assert shot17c.is_file() and shot17c.stat().st_size > 4000, f"402 友好错误（深色）截图缺失: {shot17c}"
        set_theme("light")
        print("17 OK 真实 402 长原始串 → 友好短句 %r；默认收起，展开见完整原文；截图 %s / %s / %s" % (QUOTA_FRIENDLY, shot17a, shot17b, shot17c))

        # 18. 401 / 429 / 超时 同类友好气泡（同会话连续三轮）+ formatDshError 纯函数分类单测
        AUTH_FRIENDLY = "模型接口鉴权失败（401）：请检查 DSH 模型密钥是否正确或已过期。"
        RATE_FRIENDLY = "请求过于频繁（429）：触发模型接口限流，请稍后重试。"
        TIMEOUT_FRIENDLY = "模型请求超时：网络较慢或接口未响应，请稍后点重发。"
        CASES_18 = [
            ("401: " + json.dumps({"code": "authentication_error", "message": "Invalid authentication credentials (AUTH)"}, ensure_ascii=False), "AUTH", AUTH_FRIENDLY, ["鉴权失败", "401", "DSH 模型密钥"], ["authentication_error", "Invalid authentication credentials", "(AUTH)"]),
            ("429: " + json.dumps({"code": "rate_limit_exceeded", "message": "Too many requests, please retry later (RATE)"}, ensure_ascii=False), "RATE", RATE_FRIENDLY, ["频繁", "429", "限流"], ["rate_limit_exceeded", "Too many requests", "(RATE)"]),
            (json.dumps({"code": "TIMEOUT", "message": "request timed out after 30000ms (SLOW)"}, ensure_ascii=False), "TIMEOUT", TIMEOUT_FRIENDLY, ["超时", "稍后点重发"], ["request timed out", "30000ms", "(SLOW)"]),
        ]
        for ci, (raw18, code18, want18, kws18, frags18) in enumerate(CASES_18):
            turn18 = 31 + ci
            seq_a = 310 + ci * 10
            seq_b = seq_a + 1
            errs_prev = len(errmsg_texts(page))
            n_before = page.evaluate("window.__dshPrompts.length")
            text18 = "请帮我处理第E%d项" % (7 + ci)
            send_task(page, text18, n_before)
            page.evaluate("""(a) => {
              window.__dshNativeEvent([
                window.__evWrap(a.sid, window.__rec('turn/start', a.sa, { turn: a.turn })),
                window.__evWrap(a.sid, window.__rec('turn/end', a.sb, { turn: a.turn, reason: { kind: 'error', error: { message: a.raw, code: a.code } } }))
              ]);
            }""", {"sid": sid, "sa": seq_a, "sb": seq_b, "turn": turn18, "raw": raw18, "code": code18})
            page.wait_for_function("(function(){ var d = ChatDshFusion._debugInfo(Chat._internal.dshHost.cur().dshSessionId); return d.maxSeq >= %d && d.running === false && d.isWaiting === false; })()" % seq_b)
            page.wait_for_function("(function(){ return document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-errmsg').length === %d; })()" % (errs_prev + 1))
            page.wait_for_timeout(200)
            errs18 = errmsg_texts(page)
            assert len(errs18) == errs_prev + 1, f"E{7 + ci} 应新增 1 条错误气泡: {len(errs18)} vs {errs_prev}"
            got18 = errs18[-1]
            assert got18 == want18, f"E{7 + ci}({code18}) 应收敛为友好短句，实际: {got18!r}"
            for kw in kws18:
                assert kw in got18, f"E{7 + ci} 友好短句缺少关键字 {kw!r}: {got18!r}"
            assert chr(10) not in got18 and len(got18) < 80, f"E{7 + ci} 气泡应为单行短句: {got18!r}"
            for leak18 in (raw18, "Too many requests", "request timed out", "Invalid authentication", "rate_limit", "authentication_error", "30000ms", "（RATE）", "（AUTH）", "（SLOW）"):
                assert leak18 not in got18, f"E{7 + ci} 气泡短句不应包含原始片段 {leak18!r}: {got18!r}"
            diag18 = debug_info(page, sid)
            assert diag18["lastError"] == want18, f"E{7 + ci} lastError 应为友好短句: {diag18.get('lastError')!r}"
            for fr in frags18:
                assert fr in diag18["lastErrorRaw"], f"E{7 + ci} lastErrorRaw 应保留原始片段 {fr!r}: {str(diag18.get('lastErrorRaw'))[:200]!r}"
            scroll_last_err_into_view()
            dom18 = read_last_err_dom()
            assert "ch-err" in dom18["cls"].split() and "ch-a" in dom18["cls"].split(), f"E{7 + ci} 末条应为助手错误气泡: {dom18['cls']!r}"
            assert dom18["inView"] is True and dom18["errVisible"] is True, f"E{7 + ci} 错误气泡应可见: {dom18}"
            assert dom18["errText"] == want18, f"E{7 + ci} 气泡文本异常: {dom18['errText']!r}"
            assert dom18["hasDetails"] is True and dom18["open"] is False and dom18["pVisible"] is False and dom18["summary"] == "查看详情", f"E{7 + ci} 详情默认应收起: {dom18}"
            assert dom18["pText"] == raw18, f"E{7 + ci} 折叠详情应保留完整原始串: {dom18['pText'][:200]!r}"

        # 18b. formatDshError 纯函数分类单测（无 DOM / 无异常）
        unit18 = page.evaluate("""() => {
          var F = ChatDshFusion.formatDshError;
          var out = [];
          function T(name, input, hint) {
            try {
              var r = F(input, hint);
              out.push({ name: name, ok: !!(r && typeof r.err === 'string' && typeof r.rawFull === 'string'), err: r ? String(r.err) : '', rawLen: r ? r.rawFull.length : -1, rawTail: r ? r.rawFull.slice(-4) : '' });
            } catch (e) { out.push({ name: name, ok: false, err: 'THREW:' + (e && e.message), rawLen: -1, rawTail: '' }); }
          }
          var circ = {}; circ.self = circ;
          T('null', null); T('undef', undefined); T('empty', ''); T('spaces', '   ' + String.fromCharCode(10) + '  '); T('ws', '  hello  ');
          T('long', new Array(2001).join('x')); T('longJson', JSON.stringify({ message: new Array(130).join('z') }));
          T('num', 12345); T('arr', [1, 2, 3]); T('circular', circ);
          T('escaped', JSON.stringify({ message: 'bad "quoted" thing' }));
          T('jsonShort', JSON.stringify({ message: '模型暂时不可用' }));
          T('jsonCode', JSON.stringify({ code: 'E_TEMP', message: '服务繁忙' }));
          T('hintCode', 'gateway busy', 'E_HINT');
          T('unknownRaw', 'some short english failure');
          T('malformed', 'oops {"message":"regex fallback timeout",} broken');
          T('nested', JSON.stringify({ message: JSON.stringify({ message: '嵌套内层消息' }) }));
          T('obj402', { code: 'insufficient_balance', message: 'x' });
          T('maxTok', '回复已达到最大输出长度（max_tokens）');
          T('maxTok2', '已达最大输出长度，超时统计不适用');
          T('402pure', 'insufficient_balance'); T('402b', 'billingReason'); T('402c', 'first_recharge_required'); T('402http', 'HTTP 402 Payment Required');
          T('401a', 'invalid_api_key'); T('401b', 'invalid authentication'); T('401c', 'Unauthorized'); T('401d', 'authentication_error');
          T('403a', 'forbidden'); T('403b', 'permission_denied'); T('403c', 'Access Denied'); T('403http', '403');
          T('429a', 'rate_limit'); T('429b', 'Too Many Requests'); T('429c', '请求过于频繁'); T('429http', 'HTTP 429');
          T('to1', 'timeout'); T('to2', 'timed out'); T('to3', '请求超时');
          T('net1', 'network error'); T('net2', 'fetch failed'); T('net3', 'connection refused'); T('net4', 'read ECONNRESET'); T('net5', 'socket hang up'); T('net6', 'DNS lookup failed');
          T('500', 'HTTP 500 Internal Server Error'); T('503', 'HTTP 503 Service Unavailable'); T('502', '502 Bad Gateway'); T('504', '504');
          T('shortZh', '当前环境未接入本机 DSH 引擎');
          return out;
        }""")
        u18 = {r["name"]: r for r in unit18}
        assert len(u18) == len(unit18) == 50, f"单测用例数异常: {len(unit18)} / {len(u18)}"
        bad18 = [r for r in unit18 if not r["ok"]]
        assert not bad18, f"formatDshError 不应抛异常且应返回 err/rawFull 字符串: {bad18}"
        GENERIC = "本机 DSH 模型请求失败：请检查模型服务与 API Key 配置，或点「查看详情」排查。"
        NET_FRIENDLY = "网络连接异常：请检查网络连接或模型接口地址是否可达。"
        FORBIDDEN_FRIENDLY = "模型接口拒绝访问（403）：当前账号或模型未开通权限。"

        def svc18(code):
            return "模型服务暂时不可用（%s）：请稍后重试或切换模型。" % code

        EXPECT_ERR18 = {
            "null": GENERIC, "undef": GENERIC, "empty": GENERIC, "spaces": GENERIC, "ws": "hello",
            "long": GENERIC, "longJson": GENERIC, "num": "12345", "arr": "[1,2,3]", "circular": "[object Object]",
            "escaped": 'bad "quoted" thing', "jsonShort": "模型暂时不可用", "jsonCode": "服务繁忙（E_TEMP）", "hintCode": "gateway busy（E_HINT）",
            "unknownRaw": "some short english failure", "malformed": TIMEOUT_FRIENDLY, "nested": "嵌套内层消息", "obj402": LOW_BALANCE,
            "maxTok": "回复已达到最大输出长度（max_tokens）", "maxTok2": "已达最大输出长度，超时统计不适用",
            "402pure": LOW_BALANCE, "402b": LOW_BALANCE, "402c": QUOTA_FRIENDLY, "402http": LOW_BALANCE,
            "401a": AUTH_FRIENDLY, "401b": AUTH_FRIENDLY, "401c": AUTH_FRIENDLY, "401d": AUTH_FRIENDLY,
            "403a": FORBIDDEN_FRIENDLY, "403b": FORBIDDEN_FRIENDLY, "403c": FORBIDDEN_FRIENDLY, "403http": FORBIDDEN_FRIENDLY,
            "429a": RATE_FRIENDLY, "429b": RATE_FRIENDLY, "429c": RATE_FRIENDLY, "429http": RATE_FRIENDLY,
            "to1": TIMEOUT_FRIENDLY, "to2": TIMEOUT_FRIENDLY, "to3": TIMEOUT_FRIENDLY,
            "net1": NET_FRIENDLY, "net2": NET_FRIENDLY, "net3": NET_FRIENDLY, "net4": NET_FRIENDLY, "net5": NET_FRIENDLY, "net6": NET_FRIENDLY,
            "500": svc18("500"), "503": svc18("503"), "502": svc18("502"), "504": svc18("504"),
            "shortZh": "当前环境未接入本机 DSH 引擎",
        }
        assert set(EXPECT_ERR18.keys()) == set(u18.keys()), f"单测期望表与用例不一致: {sorted(set(EXPECT_ERR18.keys()) ^ set(u18.keys()))}"
        wrong18 = [(k, u18[k]["err"], v) for k, v in EXPECT_ERR18.items() if u18[k]["err"] != v]
        assert not wrong18, f"formatDshError 分类不符: {wrong18[:8]}"
        for k0 in ("null", "undef", "empty", "spaces"):
            assert u18[k0]["rawLen"] == 0, f"{k0} rawLen 应为 0: {u18[k0]}"
        assert u18["ws"]["rawLen"] == 5, f"ws rawLen 异常: {u18['ws']}"
        assert u18["long"]["rawLen"] == 1501 and u18["long"]["rawTail"].endswith("…"), f"超长原文应截断到 1500+…: {u18['long']}"
        assert u18["longJson"]["rawLen"] == 143, f"129 字符 message 的 JSON 原文应保留: {u18['longJson']}"
        assert 45 <= u18["malformed"]["rawLen"] <= 60, f"malformed 原文应保留: {u18['malformed']}"
        print("18 OK 401/429/超时 三轮同会话错误气泡均为友好短句且详情保留原文；formatDshError 纯函数 %d 例分类全部通过" % len(unit18))

        # 19. 干净上下文（空 localStorage）第 2 页：顶栏模型名在 catalog 到达后同步；pending 打字气泡显示 DSH 当前模型名而非灵搭 cfg.model
        CATALOG_P2 = {
            "groups": [{"id": "p1", "name": "本机模型服务", "models": [
                {"id": "m-x", "name": "DeepSeek V4.1 Flash"},
                {"id": "deepseek-v4.1-flash-1214", "name": "DeepSeek V4.1 Flash"},
            ]}],
            "default": {"provider": "p1", "model": "deepseek-v4.1-flash-1214"},
        }
        page2 = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        page2.set_default_timeout(6000)
        page2.set_default_navigation_timeout(30000)
        errors2 = []
        page2.on("pageerror", lambda e: errors2.append(e.stack or str(e)))
        page2.route("**/*", tls.local_only)
        page2.add_init_script(tls.SHIM)
        page2.goto("https://app.test/web/index.html", wait_until="networkidle")
        page2.wait_for_function("window.Chat && window.ChatDshFusion && window.LayerStack && window.AppRouter")
        page2.evaluate(MOCK_JS)
        page2.evaluate("""() => {
          window.__p2 = { catalogResolvers: [], catalogRequests: 0 };
          window.__p2Snap = { type: 'snapshot', cursor: 3, records: [
            window.__rec('turn/start', 1, { turn: 0 }),
            window.__asstMsg(2, 0, 1, '干净页面历史回复'),
            window.__rec('turn/end', 3, { turn: 0 })
          ], projections: { values: { title: '干净会话', running: false } } };
          var orig = window.workRequest;
          window.workRequest = function (op, args, timeoutMs) {
            if (op === 'dsh_rpc' && args && args.method === 'session/modelCatalog') {
              window.__dshCalls.push({ op: op, args: args, timeout: timeoutMs || 0 });
              window.__p2.catalogRequests += 1;
              return new Promise(function (resolve) { window.__p2.catalogResolvers.push(resolve); });
            }
            if (op === 'dsh_follow') {
              window.__dshCalls.push({ op: op, args: args, timeout: timeoutMs || 0 });
              var sidP2 = args.sessionId;
              setTimeout(function () { if (window.__p2Snap) window.__dshNativeEvent([{ kind: 'follow', sessionId: sidP2, data: window.__p2Snap }]); }, 15);
              return Promise.resolve({ sessionId: sidP2, following: true });
            }
            return orig(op, args, timeoutMs);
          };
        }""")
        page2.click("[data-tab=chat]")
        page2.wait_for_selector(".ch:not([hidden]) .ch-body [data-chact=openDsh]")
        page2.click(".ch-body [data-chact=openDsh]")
        page2.wait_for_function("Chat._internal.dshHost.cur().engine === 'dsh' && !!Chat._internal.dshHost.cur().dshSessionId")
        page2.wait_for_selector(".ch-body .ch-md >> text=干净页面历史回复")
        page2.wait_for_function("window.__p2.catalogResolvers.length >= 1")
        page2.wait_for_timeout(320)

        def hdr19():
            return page2.evaluate("""() => { var sm = document.querySelector('.ch:not([hidden]) .ch-top .ch-ttl small'); var s = Chat._internal.dshHost.cur(); return { text: sm ? String(sm.textContent || '') : null, modelLabel: ChatDshFusion.modelLabel(s), sid: s.dshSessionId || '', dshModel: s.dshModel || null, cfgModel: Chat._internal.cfg.model || '', catalogReq: window.__p2.catalogRequests }; }""")

        hdr19a = hdr19()
        assert hdr19a["catalogReq"] >= 1 and hdr19a["sid"], f"应已发起 catalog 请求且有 dshSessionId: {hdr19a}"
        assert hdr19a["text"] == "本机 DSH · 默认模型", f"干净页 catalog 未返回前顶栏应为「本机 DSH · 默认模型」: {hdr19a}"
        assert hdr19a["modelLabel"] == "默认模型" and hdr19a["dshModel"] is None, f"干净页不应有残留 dshModel: {hdr19a}"
        assert hdr19a["cfgModel"] != "DeepSeek V4.1 Flash", f"前提：灵搭 cfg.model 不应等于 DSH 模型名: {hdr19a['cfgModel']!r}"
        sid2 = hdr19a["sid"]
        # 仅释放 catalog（不推送任何 snapshot）：顶栏应经 loadCatalog.then → syncHeader 同步为 catalog default 模型（原始 id）
        page2.evaluate("(cat) => { window.__p2.catalogResolvers.splice(0).forEach(function (r) { r(cat); }); }", CATALOG_P2)
        page2.wait_for_function("(function(){ var sm = document.querySelector('.ch:not([hidden]) .ch-top .ch-ttl small'); return !!sm && String(sm.textContent || '') === '本机 DSH · deepseek-v4.1-flash-1214'; })()")
        hdr19b = hdr19()
        assert hdr19b["text"] == "本机 DSH · deepseek-v4.1-flash-1214" and hdr19b["modelLabel"] == "deepseek-v4.1-flash-1214", f"catalog 到达后顶栏应同步为默认模型: {hdr19b}"
        assert hdr19b["text"] == "本机 DSH · " + hdr19b["modelLabel"]
        # 推送带 modelSelection.lastUsed 的 snapshot：rt.modelSel 更新 → rebuild → syncHeader 显示友好模型名
        page2.evaluate("""(a) => {
          var snap = { type: 'snapshot', cursor: 3, records: [
            window.__rec('turn/start', 1, { turn: 0 }),
            window.__asstMsg(2, 0, 1, '干净页面历史回复'),
            window.__rec('turn/end', 3, { turn: 0 })
          ], projections: { values: { title: '干净会话', running: false, modelSelection: { lastUsed: { provider: 'p1', model: 'm-x' } } } } };
          window.__dshNativeEvent([{ kind: 'follow', sessionId: a, data: snap }]);
        }""", sid2)
        page2.wait_for_function("(function(){ var sm = document.querySelector('.ch:not([hidden]) .ch-top .ch-ttl small'); return !!sm && String(sm.textContent || '') === '本机 DSH · DeepSeek V4.1 Flash'; })()")
        hdr19c = hdr19()
        assert hdr19c["modelLabel"] == "DeepSeek V4.1 Flash", f"snapshot lastUsed 后 modelLabel 应为模型友好名: {hdr19c}"
        assert hdr19c["text"] == "本机 DSH · DeepSeek V4.1 Flash" and hdr19c["text"] == "本机 DSH · " + hdr19c["modelLabel"], f"顶栏应随 snapshot 同步: {hdr19c}"
        assert "默认模型" not in hdr19c["text"] and hdr19c["cfgModel"] != "DeepSeek V4.1 Flash"
        # 发送后尚未有流式正文：pending 打字气泡的 meta 应显示 DSH 当前模型名（而非灵搭 cfg.model / 占位「模型」）
        n2 = page2.evaluate("window.__dshPrompts.length")
        req2 = send_task(page2, "干净页面待回复任务P1", n2)
        page2.wait_for_selector(".ch:not([hidden]) .ch-body .ch-typing")
        page2.wait_for_timeout(180)
        pend19 = page2.evaluate("""() => { var b = document.querySelector('.ch:not([hidden]) .ch-body'); var msgs = b.querySelectorAll('.ch-msg'); var last = msgs[msgs.length - 1]; var meta = last ? last.querySelector('.ch-meta') : null; var bub = last ? last.querySelector('.ch-bub') : null; var s = Chat._internal.dshHost.cur(); return { lastCls: last ? String(last.className || '') : '', metaText: meta ? String(meta.textContent || '').trim() : '', metaName: meta && meta.querySelector('b') ? String(meta.querySelector('b').textContent || '') : '', hasTyping: !!(bub && bub.querySelector('.ch-typing')), hasMd: !!(bub && bub.querySelector('.ch-md')), waiting: ChatDshFusion.isWaiting(s), busy: ChatDshFusion.isBusy(s), cfgModel: Chat._internal.cfg.model || '', label: ChatDshFusion.modelLabel(s), typingCount: b.querySelectorAll('.ch-typing').length }; }""")
        assert pend19["hasTyping"] is True and pend19["hasMd"] is False and pend19["typingCount"] == 1, f"运行中且无流式正文时应显示 pending 打字气泡: {pend19}"
        assert "ch-a" in pend19["lastCls"].split(), f"pending 打字气泡应为助手侧: {pend19['lastCls']!r}"
        assert pend19["waiting"] is True and pend19["busy"] is True, f"发送后应处于等待/忙碌态: {pend19}"
        assert pend19["label"] == "DeepSeek V4.1 Flash", f"modelLabel 应为当前 DSH 模型: {pend19}"
        assert pend19["metaName"] == "DeepSeek V4.1 Flash", f"pending 打字气泡 meta 应显示 DSH 当前模型名，实际: {pend19['metaName']!r}（metaText={pend19['metaText']!r}）"
        assert "DeepSeek V4.1 Flash" in pend19["metaText"] and pend19["metaName"] not in ("", "模型"), f"pending meta 文本异常: {pend19}"
        cfgm = pend19["cfgModel"]
        assert cfgm != "DeepSeek V4.1 Flash"
        if cfgm:
            assert cfgm not in pend19["metaText"], f"pending 打字气泡 meta 不应显示灵搭 cfg.model({cfgm!r}): {pend19['metaText']!r}"
        page2.evaluate("""(a) => {
          window.__dshNativeEvent([
            window.__evWrap(a.sid, window.__rec('turn/start', 200, { turn: 1 })),
            window.__evWrap(a.sid, window.__usrMsg(201, a.reqId, '干净页面待回复任务P1')),
            window.__streamWrap(a.sid, { type: 'start', attemptId: 'att200', turn: 1, step: 1, startedAfterSeq: 201 }),
            window.__chunk(a.sid, 'att200', 0, { type: 'text-delta', text: '干净页面回复完成' }),
            window.__evWrap(a.sid, window.__rec('turn/end', 202, { turn: 1, reason: { kind: 'completed' } }))
          ]);
        }""", {"sid": sid2, "reqId": req2})
        page2.wait_for_function("(function(){ var d = ChatDshFusion._debugInfo(Chat._internal.dshHost.cur().dshSessionId); return d.maxSeq >= 202 && d.running === false && d.isWaiting === false; })()")
        page2.wait_for_function("(function(){ var b = document.querySelector('.ch:not([hidden]) .ch-body'); return !!b && b.innerText.indexOf('干净页面回复完成') >= 0; })()")
        page2.wait_for_timeout(220)
        pend19b = page2.evaluate("""() => { var s = Chat._internal.dshHost.cur(); var sm = document.querySelector('.ch:not([hidden]) .ch-top .ch-ttl small'); var b = document.querySelector('.ch:not([hidden]) .ch-body'); var us = b.querySelectorAll('.ch-msg.ch-u'); return { typing: b.querySelectorAll('.ch-typing').length, waiting: ChatDshFusion.isWaiting(s), hdr: sm ? String(sm.textContent || '') : '', u: Array.prototype.slice.call(us).map(function (el) { return String(el.innerText || '').trim(); }) }; }""")
        assert pend19b["typing"] == 0 and pend19b["waiting"] is False, f"完成回复后打字气泡应消失: {pend19b}"
        assert pend19b["hdr"] == "本机 DSH · DeepSeek V4.1 Flash", f"完成回复后顶栏应保持 DSH 当前模型名: {pend19b['hdr']!r}"
        assert sum(1 for t in pend19b["u"] if "干净页面待回复任务P1" in t) == 1, f"P1 用户气泡应恰 1 条: {pend19b['u']}"
        page2.wait_for_timeout(120)
        assert not errors2, "page2 pageerrors: " + chr(10).join(errors2[:5])
        shot19 = out_dir / "fusion-model-sync.png"
        page2.screenshot(path=str(shot19))
        assert shot19.is_file() and shot19.stat().st_size > 4000, f"模型同步截图缺失: {shot19}"
        print("19 OK 干净页：catalog 到达后顶栏默认模型同步；snapshot lastUsed 后顶栏=DeepSeek V4.1 Flash；pending 打字气泡 meta=%r；完成后 typing=0、用户气泡 1 条；截图 %s" % (pend19["metaName"], shot19))
        page2.close()
        print("17-19 FRIENDLY-ERROR / MODEL-SYNC ALL PASSED")

        # 20-22. 会话生命周期联动（删本地→清远端）+ 执行权限行/切换 + /permission 斜杠命令（独立干净页）
        page3 = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        page3.set_default_timeout(6000)
        page3.set_default_navigation_timeout(30000)
        errors3 = []
        page3.on("pageerror", lambda e: errors3.append(e.stack or str(e)))
        page3.route("**/*", tls.local_only)
        page3.add_init_script(tls.SHIM)
        page3.goto("https://app.test/web/index.html", wait_until="networkidle")
        page3.wait_for_function("window.Chat && window.ChatDshFusion && window.LayerStack && window.AppRouter")
        page3.evaluate(MOCK_JS)
        page3.evaluate(r"""() => {
          window.__toasts = [];
          window.__unhandled = [];
          window.addEventListener('unhandledrejection', function (e) { window.__unhandled.push(String((e.reason && e.reason.message) || e.reason)); });
          Native.toast = function (m) { window.__toasts.push(String(m)); };
          window.__permState = { 'dsh-s-1': 'workspace-write', 'dsh-s-perm': 'workspace-write' };
          window.__safeDeleteReject = false;
          var origP3 = window.workRequest;
          window.workRequest = function (op, args, timeoutMs) {
            var P = function (v) { return Promise.resolve(v); };
            if (op === 'dsh_safe_delete') {
              window.__dshCalls.push({ op: op, args: args, timeout: timeoutMs || 0 });
              if (window.__safeDeleteReject) return Promise.reject(new Error('safe delete failed (mock)'));
              return P({ ok: true, mode: 'delete' });
            }
            if (op === 'dsh_unfollow') {
              window.__dshCalls.push({ op: op, args: args, timeout: timeoutMs || 0 });
              return P({ sessionId: args && args.sessionId, following: false });
            }
            if (op === 'dsh_rpc') {
              window.__dshCalls.push({ op: op, args: args, timeout: timeoutMs || 0 });
              var m = args && args.method, a = (args && args.args) || {};
              if (m === 'session/list') {
                var items = Object.keys(window.__permState).map(function (sid) {
                  return { sessionId: sid, projections: { values: { permissions: { currentValue: window.__permState[sid] } } } };
                });
                return P({ items: items });
              }
              if (m === 'commands/execute') {
                var mm = /^\/permission\s+(\S+)$/.exec(String(a.line || ''));
                if (mm) {
                  window.__permState[String(a.agentId)] = mm[1];
                  return P({ commandId: 'cmd-' + Date.now(), result: { kind: 'success', text: 'preset ' + mm[1] } });
                }
                return P({ result: { text: '上下文已压缩' } });
              }
              if (m === 'workspace/archiveSession') return P({ ok: true, archived: true });
            }
            return origP3(op, args, timeoutMs);
          };
        }""")
        page3.click("[data-tab=chat]")
        page3.wait_for_selector(".ch:not([hidden]) .ch-body [data-chact=openDsh]")
        page3.click(".ch-body [data-chact=openDsh]")
        page3.wait_for_function("Chat._internal.dshHost.cur().engine === 'dsh' && !!Chat._internal.dshHost.cur().dshSessionId")
        page3.wait_for_selector(".ch-body .ch-md >> text=这是 DSH 历史回复")

        def delete_session_ui(pg, lid):
            pg.click(".ch-menu")
            pg.wait_for_selector('[data-chside=menu][data-chsv="%s"]' % lid, state="visible")
            pg.click('[data-chside=menu][data-chsv="%s"]' % lid)
            pg.wait_for_selector(".ch-sub [data-chpick=del]", state="visible")
            pg.click(".ch-sub [data-chpick=del]")
            pg.wait_for_selector("#chConfirmOk", state="visible")
            pg.click("#chConfirmOk")

        # 20. 删除会话联动：本地删除成功 → 清 runtime/timer + dsh_unfollow + dsh_safe_delete；safe_delete reject → 回退 workspace/archiveSession
        sid1 = page3.evaluate("""() => { var s = Chat._internal.dshHost.cur(); s.dshSessionId = 's-life-1'; return s.id; }""")
        page3.evaluate("ChatDshFusion.enableForCurrent(true)")
        page3.wait_for_function("(function(){ var rt = ChatDshFusion._internal.rts['s-life-1']; return !!rt && rt.following === true; })()")
        page3.evaluate("""() => { var rt = ChatDshFusion._internal.rts['s-life-1']; window.__staleTimerFired = false; window.__timerSetAt = Date.now(); rt.followTimer = setTimeout(function () { window.__staleTimerFired = true; }, 2000); }""")
        page3.evaluate("ChatDshFusion.onSessionsRemoved([null, undefined, {}, { dshSessionId: '' }])")
        delete_session_ui(page3, sid1)
        page3.wait_for_function("""(function(){ var c = window.__dshCalls, u = false, d = false; for (var i = 0; i < c.length; i++) { var x = c[i]; if (x.op === 'dsh_unfollow' && x.args && x.args.sessionId === 's-life-1') u = true; if (x.op === 'dsh_safe_delete' && x.args && x.args.sessionId === 's-life-1') d = true; } return u && d; })()""")
        # 等待超过定时器 2000ms 的观察窗：若删除时未 clearTimeout，__staleTimerFired 会翻为 true
        timer_left = page3.evaluate("Math.max(0, 2300 - (Date.now() - (window.__timerSetAt || 0)))")
        page3.wait_for_timeout(int(timer_left) + 100)
        life1 = page3.evaluate("""() => { var c = window.__dshCalls; var out = { unfollow: [], safe: [], localHas: false, rt: typeof ChatDshFusion._internal.rts['s-life-1'], staleFired: !!window.__staleTimerFired, permCacheHas: Object.prototype.hasOwnProperty.call(ChatDshFusion._internal.permCache, 's-life-1'), curDsh: Chat._internal.dshHost.cur().dshSessionId || '', curEngine: Chat._internal.dshHost.cur().engine || '' };
          for (var i = 0; i < c.length; i++) { var x = c[i]; if (x.op === 'dsh_unfollow') out.unfollow.push({ sid: x.args && x.args.sessionId, timeout: x.timeout }); if (x.op === 'dsh_safe_delete') out.safe.push({ sid: x.args && x.args.sessionId, timeout: x.timeout }); }
          var list = Chat._internal.dshHost.sessions(); for (var j = 0; j < list.length; j++) if (list[j].id === %s) out.localHas = true;
          return out; }""" % json.dumps(sid1))
        assert life1["localHas"] is False, f"本地会话应已移除: {life1}"
        assert life1["rt"] == "undefined", f"删除后 rts['s-life-1'] 应被清理: {life1}"
        assert life1["staleFired"] is False, f"删除后 followTimer 应被 clearTimeout: {life1}"
        assert {"sid": "s-life-1", "timeout": 15000} in life1["unfollow"], f"dsh_unfollow 应以 15000ms 超时调用且带 sessionId: {life1['unfollow']}"
        assert {"sid": "s-life-1", "timeout": 35000} in life1["safe"], f"dsh_safe_delete 应以 35000ms 超时调用且带 sessionId: {life1['safe']}"
        assert all(e["sid"] == "s-life-1" for e in life1["unfollow"] + life1["safe"]), f"只应清理被删会话的 dshSessionId: {life1}"
        assert life1["permCacheHas"] is False, f"删除后权限缓存应清理: {life1}"
        assert life1["curEngine"] != "dsh" and life1["curDsh"] != "s-life-1", f"删除后新 cur() 不应再绑定被删的 DSH 会话: {life1}"
        print("20a OK 删除当前 DSH 会话：本地移除、rt/followTimer/permCache 清理、dsh_unfollow(15000)+dsh_safe_delete(35000) 发出，新 cur() 未被误清理")

        # 第二个会话：dsh_safe_delete reject → 回退 workspace/archiveSession
        if page3.locator(".ch-body [data-chact=openDsh]").count():
            page3.click(".ch-body [data-chact=openDsh]")
            page3.wait_for_function("Chat._internal.dshHost.cur().engine === 'dsh' && !!Chat._internal.dshHost.cur().dshSessionId")
        else:
            page3.evaluate("(function(){ var h = Chat._internal.dshHost; var s = h.ensureCur(); s.engine = 'dsh'; h.save(); h.render(); })()")
        sid2 = page3.evaluate("""() => { var s = Chat._internal.dshHost.cur(); s.dshSessionId = 's-life-2'; window.__safeDeleteReject = true; return s.id; }""")
        page3.evaluate("ChatDshFusion.enableForCurrent(true)")
        page3.wait_for_function("(function(){ var rt = ChatDshFusion._internal.rts['s-life-2']; return !!rt && rt.following === true; })()")
        delete_session_ui(page3, sid2)
        page3.wait_for_function("""(function(){ var c = window.__dshCalls; for (var i = 0; i < c.length; i++) { var x = c[i]; if (x.op === 'dsh_rpc' && x.args && x.args.method === 'workspace/archiveSession' && x.args.args && x.args.args.request && x.args.args.request.sessionId === 's-life-2') return true; } return false; })()""")
        page3.wait_for_timeout(200)
        life2 = page3.evaluate("""() => { var c = window.__dshCalls; var out = { unfollow2: false, safe2: false, archive: [], rt: typeof ChatDshFusion._internal.rts['s-life-2'], unhandled: window.__unhandled.slice(), localHas: false };
          for (var i = 0; i < c.length; i++) { var x = c[i]; if (x.op === 'dsh_unfollow' && x.args && x.args.sessionId === 's-life-2') out.unfollow2 = true; if (x.op === 'dsh_safe_delete' && x.args && x.args.sessionId === 's-life-2') out.safe2 = true; if (x.op === 'dsh_rpc' && x.args && x.args.method === 'workspace/archiveSession') out.archive.push(x.args.args); }
          var list = Chat._internal.dshHost.sessions(); for (var j = 0; j < list.length; j++) if (list[j].id === %s) out.localHas = true;
          return out; }""" % json.dumps(sid2))
        assert life2["localHas"] is False and life2["rt"] == "undefined", f"第二个会话应已本地移除并清理 runtime: {life2}"
        assert life2["unfollow2"] is True and life2["safe2"] is True, f"第二个会话应发出 dsh_unfollow 与 dsh_safe_delete: {life2}"
        assert len(life2["archive"]) == 1, f"dsh_safe_delete reject 后应恰好回退一次 workspace/archiveSession: {life2['archive']}"
        assert life2["archive"][0] == {"request": {"sessionId": "s-life-2", "stopActivity": True}}, f"archiveSession 参数不符: {life2['archive'][0]}"
        assert life2["unhandled"] == [], f"删除回退链路不应有未处理 rejection: {life2['unhandled']}"
        assert not errors3, "page3 pageerrors(20): " + chr(10).join(errors3[:5])
        print("20b OK safe_delete reject → 回退 workspace/archiveSession(request.stopActivity=true)，零未处理 rejection")

        # 21. 模型子页权限行 + LayerStack picker 切换
        page3.evaluate("""() => { var h = Chat._internal.dshHost; var s = h.ensureCur(); s.engine = 'dsh'; s.dshSessionId = 'dsh-s-perm'; s.dshModel = null; s.msgs = []; h.save(); h.render(); }""")
        page3.wait_for_timeout(120)
        page3.click(".ch-ttl[data-chact=model]")
        page3.wait_for_selector("#chDshPermBox", state="visible")
        page3.wait_for_function("(function(){ var n = document.querySelector('#chDshPermBox'); return !!n && String(n.innerText || '').indexOf('工作区写入') >= 0; })()")
        page3.evaluate("ChatDshFusion.fillModelsSub(document.querySelector('.ch-sub')); ChatDshFusion.fillModelsSub(document.querySelector('.ch-sub'));")
        page3.wait_for_timeout(220)
        perm_row = page3.evaluate("""() => { var nodes = document.querySelectorAll('#chDshPermBox'); var n = nodes[0]; var sub = document.querySelector('.ch-sub'); var btn = n ? n.querySelector('[data-chf-perm="open"]') : null; var r = btn ? btn.getBoundingClientRect() : null; return { count: nodes.length, text: n ? String(n.innerText || '') : '', visible: !!(n && n.offsetWidth > 0 && n.offsetHeight > 0), btnCls: btn ? btn.className : '', btnPressed: btn ? btn.getAttribute('aria-pressed') : null, btnInSub: !!(btn && sub && sub.contains(btn)), ownSelected: n ? n.querySelectorAll('.wk-option.selected, .wk-checked').length : -1, overflowX: sub ? sub.scrollWidth - sub.clientWidth : 0, rect: r ? { w: r.width, h: r.height, left: r.left, right: r.right } : null, listCalls: window.__dshCalls.filter(function (x) { return x.op === 'dsh_rpc' && x.args && x.args.method === 'session/list'; }).map(function (x) { return x.args.args; }), cache: ChatDshFusion._internal.permCache['dsh-s-perm'] || '' }; }""")
        assert perm_row["count"] == 1, f"#chDshPermBox 应恰 1 个（重复调用 fillModelsSub 不叠加）: {perm_row['count']}"
        assert perm_row["visible"] is True and perm_row["btnInSub"] is True, f"权限行应在模型子页内可见: {perm_row}"
        assert "执行权限" in perm_row["text"] and "当前：工作区写入" in perm_row["text"] and "可修改工作区文件，部分命令需要确认" in perm_row["text"], f"权限行应显示当前预设与默认提示: {perm_row['text']!r}"
        assert "wk-option" in perm_row["btnCls"].split() and "selected" not in perm_row["btnCls"].split(), f"权限按钮应复用 wk-option 且不带 selected: {perm_row['btnCls']!r}"
        assert perm_row["btnPressed"] is None, f"权限按钮不应带 aria-pressed（不干扰模型单选断言）: {perm_row['btnPressed']}"
        assert perm_row["ownSelected"] == 0, f"权限按钮内不应出现 selected/wk-checked: {perm_row['ownSelected']}"
        assert perm_row["cache"] == "workspace-write", f"session/list 结果应写入 permCache: {perm_row['cache']!r}"
        assert len(perm_row["listCalls"]) >= 1 and perm_row["listCalls"][0] == {"_request": {}}, f"应以 {{_request:{{}}}} 调 session/list: {perm_row['listCalls']}"
        assert perm_row["rect"] and perm_row["rect"]["h"] >= 46 and perm_row["rect"]["left"] >= 0 and perm_row["rect"]["right"] <= 390, f"权限行尺寸异常: {perm_row['rect']}"
        assert perm_row["overflowX"] <= 1, f"权限行不应导致 .ch-sub 横向溢出: {perm_row['overflowX']}"
        shot_row = out_dir / "fusion-permission-row.png"
        page3.screenshot(path=str(shot_row))
        assert shot_row.is_file() and shot_row.stat().st_size > 4000, f"权限行截图缺失: {shot_row}"

        page3.click('#chDshPermBox [data-chf-perm="open"]')
        page3.wait_for_selector('.lopt[data-value="danger-full-access"]', state="visible")
        page3.wait_for_timeout(240)
        pick = page3.evaluate("""() => { var opts = Array.prototype.slice.call(document.querySelectorAll('.lopt')); var sheet = document.querySelector('.ld-sheet'); var t = document.querySelector('.ld-title'); return { n: opts.length, values: opts.map(function (o) { return o.getAttribute('data-value'); }), labels: opts.map(function (o) { return String((o.querySelector('.lopt-label') || o).innerText || '').trim(); }), title: t ? String(t.innerText || '').trim() : '', sheet: !!sheet }; }""")
        assert pick["n"] == 3 and pick["values"] == ["read-only", "workspace-write", "danger-full-access"], f"权限 picker 选项/顺序不符: {pick['values']}"
        assert pick["labels"] == ["只读", "工作区写入", "完整权限"], f"权限 picker 标签不符: {pick['labels']}"
        assert pick["title"] == "执行权限（本机 DSH）" and pick["sheet"] is True, f"权限 picker 标题/形态不符: {pick}"
        shot_pick = out_dir / "fusion-permission-picker.png"
        page3.screenshot(path=str(shot_pick))
        assert shot_pick.is_file() and shot_pick.stat().st_size > 4000, f"权限 picker 截图缺失: {shot_pick}"

        prompts_before_pick = page3.evaluate("window.__dshPrompts.length")
        page3.click('.lopt[data-value="danger-full-access"]')
        page3.wait_for_function("(function(){ var c = window.__dshCalls; for (var i = 0; i < c.length; i++) { var x = c[i]; if (x.op === 'dsh_rpc' && x.args && x.args.method === 'commands/execute' && x.args.args && x.args.args.agentId === 'dsh-s-perm' && x.args.args.line === '/permission danger-full-access') return true; } return false; })()")
        page3.wait_for_function("document.querySelectorAll('.lopt').length === 0")
        page3.wait_for_function("(function(){ var n = document.querySelector('#chDshPermBox'); return !!n && String(n.innerText || '').indexOf('当前：完整权限') >= 0 && !!n.querySelector('[data-chf-perm=open]:enabled'); })()")
        pick_after = page3.evaluate("""() => { var c = window.__dshCalls.filter(function (x) { return x.op === 'dsh_rpc' && x.args && x.args.method === 'commands/execute' && x.args.args && x.args.args.line === '/permission danger-full-access' && x.args.args.agentId === 'dsh-s-perm'; }); var n = document.querySelector('#chDshPermBox'); return { exec: c.map(function (x) { return x.args.args; }), permBoxes: document.querySelectorAll('#chDshPermBox').length, text: n ? String(n.innerText || '') : '', toasts: window.__toasts.slice(), prompts: window.__dshPrompts.length, cache: ChatDshFusion._internal.permCache['dsh-s-perm'] || '', lopt: document.querySelectorAll('.lopt').length }; }""")
        assert len(pick_after["exec"]) == 1, f"picker 选择应恰好发出 1 次 commands/execute: {pick_after['exec']}"
        assert pick_after["exec"][0] == {"agentId": "dsh-s-perm", "line": "/permission danger-full-access", "submittedAttachments": []}, f"commands/execute 参数不符: {pick_after['exec'][0]}"
        assert pick_after["lopt"] == 0, f"选择后 picker 应自动关闭: {pick_after['lopt']}"
        assert pick_after["permBoxes"] == 1 and "当前：完整权限" in pick_after["text"] and "本会话可直接运行命令、读写和删除文件" in pick_after["text"] and "手机操作仍需单独授权" in pick_after["text"], f"切换后权限行文案应更新为完整权限: {pick_after['text']!r}"
        assert pick_after["cache"] == "danger-full-access", f"切换成功后 permCache 应更新: {pick_after['cache']!r}"
        assert "已切换执行权限：完整权限" in pick_after["toasts"], f"切换成功应 toast 提示: {pick_after['toasts']}"
        assert pick_after["prompts"] == prompts_before_pick, f"权限切换不应调用 session/prompt: {prompts_before_pick} -> {pick_after['prompts']}"
        print("21 OK 模型子页权限行：session/list→工作区写入；picker 选择完整权限→commands/execute '/permission danger-full-access'、picker 自动关闭、权限行与 permCache 更新；截图", shot_row.name, shot_pick.name)

        page3.click('.ch-sub [data-chact="close"]')
        page3.wait_for_selector(".ch-sub", state="hidden")

        # 22. /permission 斜杠命令：合法预设切换、无参查询、非法参数只提示不发送
        prompts22 = page3.evaluate("window.__dshPrompts.length")

        def cmd_count():
            return page3.evaluate("window.__dshCalls.filter(function (x) { return x.op === 'dsh_rpc' && x.args && x.args.method === 'commands/execute'; }).length")

        def line_count(line):
            return page3.evaluate("(line) => window.__dshCalls.filter(function (x) { return x.op === 'dsh_rpc' && x.args && x.args.method === 'commands/execute' && x.args.args && x.args.args.line === line; }).length", line)

        cmd22 = cmd_count()
        line22 = line_count("/permission danger-full-access")
        page3.fill(".ch-input textarea", "/permission danger-full-access")
        page3.wait_for_function("(function(){var c=document.querySelector('.ch:not([hidden]) .ch-composer'); return c && c.getAttribute('data-state') === 'send';})()")
        page3.click(".ch-action")
        page3.wait_for_function("(n) => window.__dshCalls.filter(function (x) { return x.op === 'dsh_rpc' && x.args && x.args.method === 'commands/execute' && x.args.args && x.args.args.line === '/permission danger-full-access'; }).length > n", arg=line22)
        page3.wait_for_function("(function(){ return Array.prototype.slice.call(document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-dnotice')).some(function (el) { return String(el.innerText || '').indexOf('执行权限已切换为 完整权限') >= 0; }); })()")
        slash_set = page3.evaluate("""() => { var h = Chat._internal.dshHost; var s = h.cur(); var ta = document.querySelector('.ch:not([hidden]) .ch-input textarea'); return { value: ta ? ta.value : null, prompts: window.__dshPrompts.length, cache: ChatDshFusion._internal.permCache['dsh-s-perm'] || '', execs: window.__dshCalls.filter(function (x) { return x.op === 'dsh_rpc' && x.args && x.args.method === 'commands/execute' && x.args.args && x.args.args.line === '/permission danger-full-access'; }).map(function (x) { return x.args.args; }), userBubbles: Array.prototype.slice.call(document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-msg.ch-u')).map(function (el) { return String(el.innerText || ''); }), msgs: s.msgs.map(function (m) { return String(m.content || ''); }) }; }""")
        assert slash_set["value"] == "", f"/permission 后输入框应清空: {slash_set['value']!r}"
        assert slash_set["prompts"] == prompts22, f"/permission 不应调用 session/prompt: {prompts22} -> {slash_set['prompts']}"
        assert len(slash_set["execs"]) == line22 + 1 and slash_set["execs"][-1] == {"agentId": "dsh-s-perm", "line": "/permission danger-full-access", "submittedAttachments": []}, f"斜杠命令 commands/execute 参数不符: {slash_set['execs']}"
        assert cmd_count() == cmd22 + 1, f"/permission 应只发一次 commands/execute: {cmd22} -> {cmd_count()}"
        assert slash_set["cache"] == "danger-full-access", f"斜杠命令切换后 permCache 应更新: {slash_set['cache']!r}"
        assert all("/permission danger-full-access" not in b for b in slash_set["userBubbles"]), f"/permission 命令不应作为用户消息气泡发给模型: {slash_set['userBubbles']}"
        assert all("/permission danger-full-access" not in m for m in slash_set["msgs"]), f"/permission 命令不应进入模型消息列表: {slash_set['msgs']}"
        print("22a OK /permission danger-full-access → commands/execute、无 session/prompt、输入框清空、列表反馈「执行权限已切换为 完整权限」")

        page3.fill(".ch-input textarea", "/permission")
        page3.wait_for_function("(function(){var c=document.querySelector('.ch:not([hidden]) .ch-composer'); return c && c.getAttribute('data-state') === 'send';})()")
        page3.click(".ch-action")
        page3.wait_for_function("(function(){ return Array.prototype.slice.call(document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-dnotice')).some(function (el) { return String(el.innerText || '').indexOf('当前执行权限：完整权限') >= 0; }); })()")
        q22 = page3.evaluate("""() => { var ta = document.querySelector('.ch:not([hidden]) .ch-input textarea'); var es = document.querySelectorAll('.ch:not([hidden]) .ch-body .ch-dnotice'); return { value: ta ? ta.value : null, prompts: window.__dshPrompts.length, cmds: window.__dshCalls.filter(function (x) { return x.op === 'dsh_rpc' && x.args && x.args.method === 'commands/execute' && x.args.args && x.args.args.line === '/permission'; }).length, lastNotice: es.length ? String(es[es.length - 1].innerText || '') : '' }; }""")
        assert q22["value"] == "" and q22["prompts"] == prompts22 and q22["cmds"] == 0, f"/permission 无参应只查询并反馈，不调用 session/prompt 或 commands/execute: {q22}"
        assert page3.locator('.ch:not([hidden]) .ch-body .ch-errmsg').count() == 0
        assert "当前执行权限：完整权限" in q22["lastNotice"] and "调整" in q22["lastNotice"], f"/permission 无参反馈文案不符: {q22['lastNotice']!r}"
        print("22b OK /permission 无参 → 反馈「当前执行权限：完整权限（可直接调整）」，未调用 session/prompt / commands/execute")

        toasts_before = page3.evaluate("window.__toasts.length")
        cmd_before_bad = cmd_count()
        page3.fill(".ch-input textarea", "/permission bogus")
        page3.wait_for_function("(function(){var c=document.querySelector('.ch:not([hidden]) .ch-composer'); return c && c.getAttribute('data-state') === 'send';})()")
        page3.click(".ch-action")
        page3.wait_for_function("window.__toasts.slice(%d).some(function (m) { return m.indexOf('权限预设仅支持 read-only / workspace-write / danger-full-access') >= 0; })" % toasts_before)
        page3.wait_for_timeout(250)
        bad = page3.evaluate("""() => { var ta = document.querySelector('.ch:not([hidden]) .ch-input textarea'); var s = Chat._internal.dshHost.cur(); return { value: ta ? ta.value : null, prompts: window.__dshPrompts.length, cmds: window.__dshCalls.filter(function (x) { return x.op === 'dsh_rpc' && x.args && x.args.method === 'commands/execute'; }).length, toasts: window.__toasts.slice(), msgs: s.msgs.map(function (m) { return String(m.content || ''); }), pending: (ChatDshFusion._internal.localByLingda[s.id] && ChatDshFusion._internal.localByLingda[s.id].pending.length) || 0, unhandled: window.__unhandled.slice() }; }""")
        assert bad["value"] == "", f"/permission bogus 后输入框应清空: {bad['value']!r}"
        assert bad["prompts"] == prompts22, f"/permission bogus 不应发给模型: prompts {prompts22} -> {bad['prompts']}"
        assert bad["cmds"] == cmd_before_bad, f"/permission bogus 不应调用 commands/execute: {cmd_before_bad} -> {bad['cmds']}"
        assert bad["pending"] == 0 and all("/permission bogus" not in m for m in bad["msgs"]), f"/permission bogus 不应产生消息气泡/待发项: {bad}"
        assert any("权限预设仅支持 read-only / workspace-write / danger-full-access" in m for m in bad["toasts"]), f"应 toast 权限支持提示: {bad['toasts']}"
        assert bad["unhandled"] == [], f"权限链路不应有未处理 rejection: {bad['unhandled']}"
        assert not errors3, "page3 pageerrors(21-22): " + chr(10).join(errors3[:5])
        print("22c OK /permission bogus → toast 支持提示，未调用 session/prompt / commands/execute，未产生消息气泡")
        page3.close()
        print("20-22 LIFECYCLE / PERMISSION ALL PASSED")
        # ================= 23. DSH 模型子页：执行权限行置顶首屏可见 + 搜索过滤 + 选失败回滚 + 恢复默认通知引擎 =================
        page4 = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        page4.set_default_timeout(6000)
        page4.set_default_navigation_timeout(30000)
        errors4 = []
        page4.on("pageerror", lambda e: errors4.append(e.stack or str(e)))
        page4.route("**/*", tls.local_only)
        page4.add_init_script(tls.SHIM)
        page4.goto("https://app.test/web/index.html", wait_until="networkidle")
        page4.wait_for_function("window.Chat && window.ChatDshFusion && window.LayerStack && window.AppRouter")
        page4.evaluate(MOCK_JS)
        page4.evaluate(r"""() => {
          window.__toasts = [];
          window.__unhandled = [];
          window.addEventListener('unhandledrejection', function (e) { window.__unhandled.push(String((e.reason && e.reason.message) || e.reason)); });
          Native.toast = function (m) { window.__toasts.push(String(m)); };
        }""")
        page4.click("[data-tab=chat]")
        page4.wait_for_selector(".ch:not([hidden]) .ch-body [data-chact=openDsh]")
        page4.click(".ch-body [data-chact=openDsh]")
        page4.wait_for_function("Chat._internal.dshHost.cur().engine === 'dsh' && !!Chat._internal.dshHost.cur().dshSessionId")
        page4.wait_for_selector(".ch-body .ch-md >> text=这是 DSH 历史回复")

        # ---- 23a. DSH 模型子页布局与首屏可见 ----
        page4.click(".ch:not([hidden]) .ch-ttl[data-chact=model]")
        page4.wait_for_selector("#chDshPermBox", state="visible")
        page4.wait_for_function("document.querySelector('#chDshPermBox').innerText.includes('当前：未确认')")
        page4.wait_for_function("document.querySelectorAll('#chDshCat [data-chpick=\"dshModel\"]').length >= 2")
        lay = page4.evaluate(r"""() => {
          var sub = document.querySelector('.ch-sub');
          var perms = document.querySelectorAll('#chDshPermBox');
          var perm = perms[0] || null;
          var cat = document.querySelector('#chDshCat');
          var cloud = document.querySelector('#chCloud');
          var dev = document.querySelector('#chDevices');
          var rect = perm ? perm.getBoundingClientRect() : null;
          var btn = perm ? perm.querySelector('[data-chf-perm="open"]') : null;
          var brect = btn ? btn.getBoundingClientRect() : null;
          return {
            permCount: perms.length,
            permBeforeCat: !!(perm && cat && (perm.compareDocumentPosition(cat) & Node.DOCUMENT_POSITION_FOLLOWING)),
            catBeforeCloud: !!(cat && cloud && (cat.compareDocumentPosition(cloud) & Node.DOCUMENT_POSITION_FOLLOWING)),
            catBeforeDevices: !!(cat && dev && (cat.compareDocumentPosition(dev) & Node.DOCUMENT_POSITION_FOLLOWING)),
            rect: rect ? { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, height: rect.height } : null,
            btnRect: brect ? { top: brect.top, bottom: brect.bottom, height: brect.height } : null,
            permText: perm ? String(perm.innerText || '') : '',
            subText: sub ? String(sub.innerText || '') : '',
            vh: window.innerHeight, vw: window.innerWidth,
            subScrollTop: sub ? sub.scrollTop : -1,
            subOverflowX: sub ? (sub.scrollWidth - sub.clientWidth) : -1
          };
        }""")
        assert lay["permCount"] == 1, f"#chDshPermBox 应恰 1 个: {lay['permCount']}"
        assert lay["permBeforeCat"], "#chDshPermBox 应插在 #chDshCat 之前（使用本机 DSH 默认模型按钮之后、DSH 模型目录之前）"
        assert lay["catBeforeCloud"] and lay["catBeforeDevices"], f"DSH 块应整体排在灵搭本机/云端模型之前: {lay}"
        assert lay["rect"] is not None and lay["rect"]["top"] > 0 and lay["rect"]["bottom"] < 844, f"390x844 首屏应直接看到执行权限行（无需滑动）: {lay['rect']}"
        assert lay["btnRect"] is not None and lay["btnRect"]["height"] >= 46 and lay["btnRect"]["bottom"] < 844, f"执行权限按钮首屏可见且触控高度达标: {lay['btnRect']}"
        assert "执行权限" in lay["permText"] and "当前：未确认" in lay["permText"] and "工作区写入" not in lay["permText"], f"引擎未返回预设时不应猜测当前权限: {lay['permText']!r}"
        assert "执行权限" in lay["subText"] and "使用本机 DSH 默认模型" in lay["subText"], "模型子页应可见执行权限与本机 DSH 默认模型按钮"
        assert lay["subOverflowX"] <= 1, f"模型子页不应横向溢出: {lay['subOverflowX']}"
        shot_first = out_dir / "fusion-dsh-models-first-screen.png"
        page4.screenshot(path=str(shot_first))
        print("23a OK DSH 模型子页：执行权限行在 #chDshCat 之前且位于 390x844 首屏（rect.top=%.1f rect.bottom=%.1f），DSH 块整体在灵搭本机/云端模型之前" % (lay["rect"]["top"], lay["rect"]["bottom"]))

        # ---- 23b. 搜索框过滤 DSH 模型（不破坏原 input.oninput 对 #chDevices/#chCloud 的过滤） ----
        def dsh_filter_snapshot(pg):
            return pg.evaluate(r"""() => {
              var box = document.querySelector('#chDshCat');
              var btns = Array.prototype.slice.call(box.querySelectorAll('[data-chpick="dshModel"]'));
              var shown = function (b) { var r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
              return {
                bound: !!document.querySelector('#chModelSearch').__dshFilterBound,
                rows: btns.map(function (b) { return { pv: b.getAttribute('data-chpv') || '', text: String(b.textContent || ''), hidden: !!b.hidden, shown: shown(b), display: window.getComputedStyle(b).display }; }),
                cloudHtml: document.querySelector('#chCloud').innerHTML,
                devHtml: document.querySelector('#chDevices').innerHTML
              };
            }""")
        page4.fill("#chModelSearch", "kimi")
        page4.evaluate("document.querySelector('#chModelSearch').dispatchEvent(new Event('input', {bubbles:true}))")
        f1 = dsh_filter_snapshot(page4)
        assert f1["bound"] is True, "#chModelSearch 应打上 __dshFilterBound 标记"
        assert len(f1["rows"]) >= 2, f"DSH 模型目录应至少有 2 个按钮: {f1['rows']}"
        k3_rows = [r for r in f1["rows"] if "Kimi K3" in r["text"]]
        mm_rows = [r for r in f1["rows"] if "MiniMax M4" in r["text"]]
        assert k3_rows and mm_rows, f"mock 目录应同时含 Kimi K3 与 MiniMax M4: {f1['rows']}"
        assert all((r["hidden"] is False and r["shown"] is True) for r in k3_rows), f"匹配 kimi 的 Kimi K3 应可见: {k3_rows}"
        assert all((r["hidden"] is True and r["shown"] is False and r["display"] == "none") for r in mm_rows), f"不匹配 kimi 的 MiniMax M4 应隐藏且不占布局（含 CSS [hidden] 兜底）: {mm_rows}"
        assert len([r for r in f1["rows"] if r["shown"]]) == len(k3_rows), f"只应剩下匹配的 DSH 模型: {f1['rows']}"
        assert "在 API 设置里关联账号或添加接口" in f1["cloudHtml"] and "下载后可离线使用，无需 API Key" in f1["devHtml"], f"原 input.oninput 对 #chCloud/#chDevices 的过滤应继续生效: {f1['cloudHtml']!r} / {f1['devHtml']!r}"
        page4.fill("#chModelSearch", "")
        page4.evaluate("document.querySelector('#chModelSearch').dispatchEvent(new Event('input', {bubbles:true}))")
        f2 = dsh_filter_snapshot(page4)
        assert len(f2["rows"]) == len(f1["rows"]) and all((r["hidden"] is False and r["shown"] is True) for r in f2["rows"]), f"清空搜索后全部 DSH 模型应恢复可见: {f2['rows']}"
        assert "在 API 设置里关联账号或添加接口" in f2["cloudHtml"] and "下载后可离线使用，无需 API Key" in f2["devHtml"], "清空搜索后原本机/云端提示应保持"
        # 重复 fillModelsSub 幂等：权限节点不叠加、位置保持、input 标记保持
        page4.evaluate("ChatDshFusion.fillModelsSub(document.querySelector('.ch-sub')); ChatDshFusion.fillModelsSub(document.querySelector('.ch-sub'));")
        idem = page4.evaluate(r"""() => {
          var perm = document.querySelector('#chDshPermBox'), cat = document.querySelector('#chDshCat'), input = document.querySelector('#chModelSearch');
          return { permCount: document.querySelectorAll('#chDshPermBox').length, permBeforeCat: !!(perm && cat && (perm.compareDocumentPosition(cat) & Node.DOCUMENT_POSITION_FOLLOWING)), bound: input.__dshFilterBound === true };
        }""")
        assert idem["permCount"] == 1 and idem["permBeforeCat"] and idem["bound"], f"重复 fillModelsSub 应幂等: {idem}"
        print("23b OK 搜索过滤 DSH 模型：kimi → 仅 Kimi K3 可见（MiniMax M4 hidden 且 display:none），清空恢复；#chCloud/#chDevices 原过滤仍生效")

        # ---- 23c. 先切到合法模型 A（Kimi K3）成功 ----
        page4.evaluate("window.__mockSelectCalls.length = 0; window.__toasts.length = 0;")
        page4.evaluate("ChatDshFusion.pickModelValue('llm-local/k3')")
        page4.wait_for_function("window.__toasts.some(function (m) { return m === 'DSH 模型已切换为 Kimi K3'; })")
        page4.wait_for_function("(function(){ var s = Chat._internal.dshHost.cur(); return s.dshModel && s.dshModel.provider === 'llm-local' && s.dshModel.model === 'k3'; })()")
        if not page4.is_visible("#chDshCat"):
            page4.click(".ch:not([hidden]) .ch-ttl[data-chact=model]")
            page4.wait_for_selector("#chDshCat", state="visible")
        page4.evaluate("ChatDshFusion.fillModelsSub(document.querySelector('.ch-sub'));")
        okA = page4.evaluate(r"""() => {
          var s = Chat._internal.dshHost.cur();
          var b = document.querySelector('#chDshCat [data-chpick="dshModel"][data-chpv="llm-local/k3"]');
          var checked = document.querySelectorAll('#chDshCat .wk-checked');
          return {
            engine: s.engine, provider: s.dshModel && s.dshModel.provider, model: s.dshModel && s.dshModel.model,
            selected: !!(b && b.classList.contains('selected')), checkedOnB: !!(b && b.querySelector('.wk-checked')),
            checkedCount: checked.length, selectedCount: document.querySelectorAll('#chDshCat .wk-option.selected').length,
            header: String((document.querySelector('.ch:not([hidden]) .ch-ttl small') || {}).textContent || ''),
            lastModel: localStorage.getItem('lingda.dsh.lastModel'),
            calls: window.__mockSelectCalls.slice(), toasts: window.__toasts.slice(), sid: s.dshSessionId
          };
        }""")
        assert okA["engine"] == "dsh" and okA["provider"] == "llm-local" and okA["model"] == "k3", f"应先成功切到模型 A(k3): {okA}"
        assert okA["selected"] and okA["checkedOnB"] and okA["checkedCount"] == 1 and okA["selectedCount"] == 1, f"模型 A 应显示为唯一选中并带 ✓: {okA}"
        assert okA["header"] == "本机 DSH · Kimi K3", f"顶栏应显示 Kimi K3: {okA['header']!r}"
        assert json.loads(okA["lastModel"]) == {"provider": "llm-local", "model": "k3"}, f"lastModel 应记录模型 A: {okA['lastModel']!r}"
        assert okA["calls"] and okA["calls"][-1]["provider"] == "llm-local" and okA["calls"][-1]["model"] == "k3" and okA["calls"][-1]["sessionId"] == okA["sid"], f"应已通知引擎切到 A: {okA['calls']}"
        print("23c OK 切到模型 A：引擎收到 session/selectModel llm-local/k3，目录唯一选中 ✓，顶栏 本机 DSH · Kimi K3")

        # ---- 23d. 选失败模型 B（MiniMax M4）→ 回滚到 A，不写脏 lastModel / 顶栏 / ✓ ----
        page4.evaluate("window.__mockFailSelectModel = true; window.__mockSelectCalls.length = 0; window.__toasts.length = 0;")
        page4.evaluate("ChatDshFusion.pickModelValue('llm-local/minimax-m4')")
        page4.wait_for_function("window.__mockSelectCalls.some(function (c) { return c.model === 'minimax-m4'; })")
        page4.wait_for_timeout(800)
        rb = page4.evaluate(r"""() => {
          var s = Chat._internal.dshHost.cur();
          var rt = (ChatDshFusion._internal.rts || {})[s.dshSessionId] || null;
          var b = document.querySelector('#chDshCat [data-chpick="dshModel"][data-chpv="llm-local/minimax-m4"]');
          return {
            provider: s.dshModel && s.dshModel.provider, model: s.dshModel && s.dshModel.model,
            lastModel: localStorage.getItem('lingda.dsh.lastModel'),
            rtSel: rt ? rt.modelSel : null,
            header: String((document.querySelector('.ch:not([hidden]) .ch-ttl small') || {}).textContent || ''),
            ttl: String((document.querySelector('.ch:not([hidden]) .ch-ttl') || {}).textContent || ''),
            toasts: window.__toasts.slice(), unhandled: window.__unhandled.slice(),
            calls: window.__mockSelectCalls.slice(),
            bSelected: !!(b && (b.classList.contains('selected') || b.querySelector('.wk-checked')))
          };
        }""")
        page4.evaluate("window.__mockFailSelectModel = false;")
        assert rb["provider"] == "llm-local" and rb["model"] == "k3", f"选失败模型 B 后应回滚到模型 A(k3): {rb}"
        assert rb["lastModel"] and ("minimax-m4" not in rb["lastModel"]) and json.loads(rb["lastModel"]) == {"provider": "llm-local", "model": "k3"}, f"localStorage lastModel 应回滚到 A、不含 B: {rb['lastModel']!r}"
        assert rb["rtSel"] == {"provider": "llm-local", "model": "k3"}, f"rt.modelSel 应回滚到 A: {rb['rtSel']}"
        assert "MiniMax M4" not in rb["header"] and rb["header"] == "本机 DSH · Kimi K3", f"顶栏不应显示未生效的 B: {rb['header']!r}"
        assert "MiniMax M4" not in rb["ttl"], f"顶栏整体不应出现未生效的 B: {rb['ttl']!r}"
        assert any(t.startswith("切换 DSH 模型未完成") and "model not found: llm-local/minimax-m4" in t for t in rb["toasts"]), f"应 toast 切换失败原因: {rb['toasts']}"
        assert not any(t.startswith("DSH 模型已切换为") for t in rb["toasts"]), f"失败时不应 toast 切换成功: {rb['toasts']}"
        assert rb["calls"] and rb["calls"][-1]["model"] == "minimax-m4", f"确实向引擎发起了 B 的选择请求（由 mock 拒绝）: {rb['calls']}"
        assert rb["bSelected"] is False, "失败的 B 不应显示选中/✓"
        assert rb["unhandled"] == [], f"选择失败不应产生未处理 rejection: {rb['unhandled']}"
        print("23d OK 选失败模型 B 回滚：dshModel 仍为 k3，lastModel 不含 minimax-m4，顶栏仍 本机 DSH · Kimi K3，无 unhandledrejection")

        # ---- 23e. 恢复默认模型：真正通知引擎切到 catalog 默认（minimax-m4），顶栏与 modelLabel 一致 ----
        page4.evaluate("window.__mockSelectCalls.length = 0; window.__toasts.length = 0;")
        page4.evaluate("ChatDshFusion.pickModelValue('')")
        page4.wait_for_function("window.__toasts.some(function (m) { return m === '已恢复本机 DSH 默认模型'; })")
        page4.wait_for_timeout(1000)
        df = page4.evaluate(r"""() => {
          var s = Chat._internal.dshHost.cur();
          var rt = (ChatDshFusion._internal.rts || {})[s.dshSessionId] || null;
          var sm = document.querySelector('.ch:not([hidden]) .ch-ttl small');
          return {
            dshModelIsNull: s.dshModel === null, dshModel: s.dshModel,
            lastModel: localStorage.getItem('lingda.dsh.lastModel'),
            calls: window.__mockSelectCalls.slice(),
            rtSel: rt ? rt.modelSel : null,
            headerSmall: sm ? String(sm.textContent || '') : null,
            label: ChatDshFusion.modelLabel(s),
            toasts: window.__toasts.slice(), unhandled: window.__unhandled.slice(), sid: s.dshSessionId
          };
        }""")
        assert df["dshModelIsNull"] is True, f"恢复默认后 s.dshModel 应为 null: {df['dshModel']}"
        assert df["calls"] and df["calls"][-1] == {"provider": "llm-local", "model": "minimax-m4", "sessionId": df["sid"]}, f"恢复默认应通知引擎切到 catalog 默认 llm-local/minimax-m4（不是旧模型 k3）: {df['calls']}"
        assert all(c["model"] != "k3" for c in df["calls"]), f"恢复默认不应再向引擎下发旧模型 A: {df['calls']}"
        assert df["lastModel"] == "", f"恢复默认后 lastModel 应清空: {df['lastModel']!r}"
        assert df["rtSel"] == {"provider": "llm-local", "model": "minimax-m4"}, f"rt.modelSel 应记录 catalog 默认: {df['rtSel']}"
        assert df["headerSmall"] == "本机 DSH · " + df["label"], f"顶栏应与 modelLabel 一致: {df['headerSmall']!r} vs {df['label']!r}"
        assert df["headerSmall"] == "本机 DSH · MiniMax M4", f"顶栏应显示默认模型 MiniMax M4: {df['headerSmall']!r}"
        assert any("已恢复本机 DSH 默认模型" in t for t in df["toasts"]), f"应 toast 已恢复默认: {df['toasts']}"
        assert df["unhandled"] == [], f"恢复默认不应产生未处理 rejection: {df['unhandled']}"
        check_model_history(page4)
        check_runtime_replay(page4)
        assert not errors4, "page4 pageerrors(23): " + chr(10).join(errors4[:5])
        page4.close()
        print("23e OK 恢复默认：s.dshModel=null，引擎收到 session/selectModel llm-local/minimax-m4，lastModel 清空，顶栏 本机 DSH · MiniMax M4 与 modelLabel 一致")

        # ================= 24. 已选个人 API 的普通对话只保留一个云端模型区，切换不改变模式 =================
        page5 = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        page5.set_default_timeout(6000)
        page5.set_default_navigation_timeout(30000)
        errors5 = []
        page5.on("pageerror", lambda e: errors5.append(e.stack or str(e)))
        page5.route("**/*", tls.local_only)
        page5.add_init_script(tls.SHIM)
        page5.goto("https://app.test/web/index.html", wait_until="networkidle")
        page5.wait_for_function("window.Chat && window.ChatDshFusion && window.LayerStack && window.AppRouter")
        page5.evaluate(MOCK_JS)
        page5.evaluate(r"""() => {
          window.__toasts = [];
          window.__unhandled = [];
          window.addEventListener('unhandledrejection', function (e) { window.__unhandled.push(String((e.reason && e.reason.message) || e.reason)); });
          Native.toast = function (m) { window.__toasts.push(String(m)); };
          window.Native.hasSecret = function (id) { return id !== ''; };
          if (window.Llm) window.Llm.installed = function () { return [{ id: 'local-p2-1', name: 'P2本地模型A' }]; };
          var cfg = Chat._internal.cfg;
          cfg.activeAccountId = '';
          cfg.directId = '';
          cfg.provider = cfg.provider || 'custom';
          cfg.baseUrl = 'https://api.p2model.test/v1';
          cfg.apiServices = [{ id: 'chat_api', provider: cfg.provider || 'custom', label: 'P2模型', base: 'https://api.p2model.test/v1', address: 'https://api.p2model.test/v1', models: ['p2-alpha', 'p2-beta'], rememberedModels: [] }];
          cfg.model = 'p2-alpha';
          cfg.models = ['p2-alpha', 'p2-beta'];
          cfg.rememberedModels = [];
          cfg.localId = '';
          Chat._internal.save();
          if (!Chat.isOpen()) Chat.open();
          Chat.render();
        }""")
        page5.click("[data-tab=chat]")
        page5.wait_for_selector(".ch:not([hidden]) .ch-ttl[data-chact=model]")
        assert page5.evaluate("Chat._internal.dshHost.cur().engine !== 'dsh'"), "新会话应处于灵搭普通对话（engine !== 'dsh'）"
        page5.click(".ch:not([hidden]) .ch-ttl[data-chact=model]")
        page5.wait_for_selector(".ch-sub #chDevices", state="visible")
        page5.wait_for_selector('.ch-sub [data-chpick="model"][data-chpv="p2-beta"]', state="visible")
        ord5 = page5.evaluate(r"""() => {
          var sub = document.querySelector('.ch-sub');
          var dev = document.querySelector('#chDevices'), cloud = document.querySelector('#chCloud'), cat = document.querySelector('#chDshCat');
          var before = function (a, b) { return !!(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)); };
          var cbtn = sub.querySelector('[data-chpick="model"][data-chpv="p2-beta"]');
          var cr = cbtn ? cbtn.getBoundingClientRect() : null;
          var dshBtn = sub.querySelector('[data-chpick="dshModel"][data-chpv=""]');
          return {
            unified: !cat && before(cloud,dev) && !!sub.querySelector('#chSwitchApi'),
            modeSwitch: !!sub.querySelector('[data-chact=openDsh]'),
            permCount: document.querySelectorAll('#chDshPermBox').length,
            cloudBtns: Array.prototype.slice.call(sub.querySelectorAll('[data-chpick="model"]')).map(function (b) { return { pv: b.getAttribute('data-chpv') || '', selected: b.classList.contains('selected'), shown: (function () { var r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0; })() }; }),
            cbtnShown: !!(cr && cr.width > 0 && cr.height > 0), cbtnText: cbtn ? String(cbtn.textContent || '') : '',
            dshDefaultExists: !!dshBtn,
            dshDefaultSelected: !!(dshBtn && dshBtn.classList.contains('selected')),
            subText: String(sub.innerText || '')
          };
        }""")
        assert ord5["unified"] and ord5["modeSwitch"], f"个人 API 应提供单一云端列表、切换接口与独立模式按钮: {ord5}"
        assert ord5["permCount"] == 0, f"非 DSH 模式不应出现执行权限行: {ord5['permCount']}"
        assert ord5["cloudBtns"] and any(b["pv"] == "p2-beta" and b["shown"] for b in ord5["cloudBtns"]), f"应能看到云端模型按钮: {ord5['cloudBtns']}"
        assert any(b["pv"] == "p2-alpha" and b["selected"] for b in ord5["cloudBtns"]), f"当前云端模型 p2-alpha 应处于选中态: {ord5['cloudBtns']}"
        assert ord5["cbtnShown"] and "p2-beta" in ord5["cbtnText"], f"p2-beta 按钮应可见: {ord5['cbtnText']!r}"
        assert not ord5["dshDefaultExists"] and len(ord5["cloudBtns"]) == 2, "不重复展示引擎旧接口"
        page5.locator('.ch-sub [data-chpick="model"][data-chpv="p2-beta"]').first.click()
        page5.wait_for_function("Chat._internal.cfg.model === 'p2-beta'")
        page5.wait_for_timeout(200)
        assert page5.evaluate("Chat._internal.dshHost.cur().engine !== 'dsh'"), "点击云端模型后仍应为灵搭普通对话"
        shot_normal = out_dir / "fusion-models-sub-normal.png"
        page5.screenshot(path=str(shot_normal))
        assert not errors5, "page5 pageerrors(24): " + chr(10).join(errors5[:5])
        page5.close()
        print("24 OK 个人 API 共用一个云端列表，无执行权限行，普通对话点击 p2-beta 切换成功")


        assert not errors, "pageerrors: " + "\n".join(errors[:5])
        browser.close()
    print("ALL test-chat-dsh-fusion.py PASSED, shots ->", out_dir)


if __name__ == "__main__":
    run()
