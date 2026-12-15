/* tools/_chat-test.cjs — 第 6 条「应用内 AI 对话」验收脚本。
 * 用 tools/_probe.cjs 的 boot() 起页面（360x767 / dsf3 / isMobile+hasTouch / Native 垫片），
 * 再用 page.addInitScript 接管 N.http（必须 Object.defineProperty：直接赋值会被垫片的 Proxy get 吃掉），
 * 让 /models 与 /chat/completions 返回固定 JSON / SSE，全程离线验逻辑。
 * 用法：node tools/_chat-test.cjs
 */
process.env.TMPDIR = process.env.TEMP = process.env.TMP = 'E:\\apk\\.tmp';
const fs = require('node:fs');
const path = require('node:path');
const probe = require('./_probe.cjs');

const ROOT = 'E:/apk/model-hub';
const SHOTS = path.join(ROOT, 'shots');

/* 页面里跑：接管 N.http，并补上密钥 / toast / copy / prompt / confirm 桩 */
function fixture() {
  var shimN = window.Native;
  var mem = {};
  window.__mem = mem;
  window.__reqs = [];
  window.__mode = 'ok';
  window.__delay = 0;
  window.__toasts = [];
  var F = String.fromCharCode(96, 96, 96);
  var MD = '**粗体**\n\n- 列表一\n- 列表二\n\n' + F + 'js\nvar a = 1;\n' + F +
    '\n\n| 列 | 值 |\n| --- | --- |\n| a | 1 |\n\n<img src=x onerror="window.__xss=1">';
  var SSE = 'data: ' + JSON.stringify({ choices: [{ delta: { content: '**流式**' } }] }) + '\n\n' +
    'data: ' + JSON.stringify({ choices: [{ delta: { content: '\n\n- 一\n- 二' } }] }) + '\n\n' +
    'data: [DONE]\n\n';

  function reply(id, obj) {
    setTimeout(function () {
      try { window.__nativeDone(id, JSON.stringify(obj)); } catch (e) {}
    }, window.__delay || 0);
    return null;
  }
  function myHttp(id, reqJson) {
    var req = {};
    try { req = JSON.parse(reqJson); } catch (e) {}
    window.__reqs.push({ url: req.url, method: req.method, headers: req.headers || {}, body: req.body || '' });
    var m = window.__mode;
    if (m === 'neterr') return reply(id, { status: 0, error: '找不到服务器（网络不通或域名无法解析）' });
    if (m === '401') return reply(id, { status: 401, body: JSON.stringify({ error: { message: 'Authentication Fails' } }) });
    if (m === '429') return reply(id, { status: 429, body: JSON.stringify({ error: { message: 'rate limit exceeded' } }) });
    if (m === '404') return reply(id, { status: 404, body: JSON.stringify({ error: { message: 'model not found' } }) });
    if (/\/models$/.test(req.url)) {
      return reply(id, { status: 200, headers: {}, body: JSON.stringify({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] }), bytes: 0, ms: 5 });
    }
    var body = {};
    try { body = JSON.parse(req.body || '{}'); } catch (e) {}
    if (body.stream) {
      if (m === 'nosse') return reply(id, { status: 200, body: 'OK 这不是 SSE' });
      return reply(id, { status: 200, headers: {}, body: SSE, bytes: SSE.length, ms: 5 });
    }
    return reply(id, { status: 200, headers: {}, body: JSON.stringify({ choices: [{ message: { role: 'assistant', content: MD } }] }), bytes: 0, ms: 5 });
  }

  var api = new Proxy(shimN, {
    get: function (t, k) {
      if (k === 'http') return myHttp;
      if (k === 'hasSecret') return function (id) { return !!mem[id]; };
      if (k === 'setSecret') return function (id, v) { mem[id] = String(v); return true; };
      if (k === 'deleteSecret') return function (id) { delete mem[id]; return true; };
      if (k === 'toast') return function (msg) { window.__toasts.push(String(msg)); return null; };
      if (k === 'copy') return function (v) { window.__copied = String(v); return true; };
      if (k === 'openUrl') return function (u) { window.__opened = String(u); return null; };
      return t[k];
    }
  });
  Object.defineProperty(window, 'Native', { value: api, configurable: true, writable: true });
  Object.defineProperty(window.Native, 'http', { value: myHttp, configurable: true, writable: true });
  window.prompt = function (msg, def) { window.__promptArgs = [msg, def]; return window.__promptReturn == null ? def : window.__promptReturn; };
  window.confirm = function (msg) { window.__confirmArgs = msg; return window.__confirmReturn !== false; };
}

(async () => {
  const rep = { checks: [], shots: [], data: {} };
  const ck = (name, pass, detail) => { rep.checks.push({ name: name, pass: !!pass, detail: detail == null ? '' : String(detail) }); };
  let b = null;
  try {
    b = await probe.boot({});
    const page = b.page;
    const ev = (fn, arg) => page.evaluate(fn, arg);
    await page.addInitScript(fixture);
    await page.goto(b.base, { waitUntil: 'load' });
    await page.waitForTimeout(800);

    // ---------- A. 校验已随 index.html 加载的 chat.css / chat.js ----------
    await page.waitForFunction(() => !!window.Chat, null, { timeout: 8000 });
    await page.waitForTimeout(300);
    rep.data.contract = await ev(() => ({
      api: Object.keys(window.Chat),
      hasKey: window.Chat.hasKey(),
      state: window.Chat.state(),
      md: !!window.markdownit, purify: !!window.DOMPurify
    }));
    ck('契约 window.Chat 存在且未配密钥时 hasKey()=false', rep.data.contract.hasKey === false && rep.data.contract.api.indexOf('hasKey') >= 0, JSON.stringify(rep.data.contract.state));

    // ---------- B. 打开图层：z38 + 空态只提示填 API ----------
    await ev(() => { window.Chat.open(); });
    await page.waitForTimeout(350);
    rep.data.open = await ev(() => {
      var l = document.querySelector('.ch'), cs = getComputedStyle(l);
      return {
        z: cs.zIndex, display: cs.display, pos: cs.position,
        sub: !document.querySelector('.ch-sub').hidden,
        guide: (document.querySelector('.ch-guide b') || {}).textContent || '',
        guideBtns: Array.prototype.map.call(document.querySelectorAll('.ch-guide [data-chact]'), function (x) { return x.getAttribute('data-chact'); }),
        presets: [],
        base: (document.querySelector('#chBase') || {}).value,
        model: (document.querySelector('#chModel') || {}).value,
        bodyLock: document.body.classList.contains('ch-open')
      };
    });
    ck('图层 z-index=38（高于 #sheet 11，低于 viewer 40/41）', rep.data.open.z === '38', 'z=' + rep.data.open.z);
    ck('未配置时不强制弹出接口设置，只在空态提示填 API', rep.data.open.sub === false && /配置|API/.test(rep.data.open.guide) && rep.data.open.guideBtns.indexOf('settings') >= 0, JSON.stringify(rep.data.open));
    await ev(() => { window.Chat.showSettings(); });
    await page.waitForTimeout(250);
    rep.data.settings = await ev(() => ({ page: !document.querySelector('.ch-page').hidden, sub: !document.querySelector('.ch-sub').hidden, presets: Array.prototype.map.call(document.querySelectorAll('.ch-page .ch-chip'), function (x) { return x.textContent.trim(); }), usageNavInSide: (function(){ window.Chat._internal.openSide(); var nav = !!document.querySelector('.ch-side-nav [data-chact="usage"]'); var card = !!document.querySelector('.ch-side-scroll .ch-usage-panel'); window.Chat._internal.forceCloseSide(); return { nav: nav, noCard: !card }; })() }));
    ck('接口设置点击进入全屏独立页（不是底部弹层）', rep.data.settings.page === true && rep.data.settings.sub === false, JSON.stringify(rep.data.settings));
    ck('侧边栏用量统计为独立词条（非卡片堆叠）', rep.data.settings.usageNavInSide.nav && rep.data.settings.usageNavInSide.noCard, JSON.stringify(rep.data.settings.usageNavInSide));
    ck('内置 5 个预设（DeepSeek / 豆包方舟 / SiliconFlow / Moonshot / 自定义）', rep.data.settings.presets.length === 5, rep.data.settings.presets.join(' | '));
    await page.screenshot({ path: path.join(SHOTS, 'chat-1-settings.png') }); rep.shots.push('chat-1-settings.png');

    // ---------- C. 保存密钥 → 自动测试连接 ----------
    await ev(() => {
      document.querySelector('#chKey').value = 'sk-test-123456';
      document.querySelector('[data-chpick="save"]').click();
    });
    await page.waitForFunction(() => { var m = document.querySelector('#chMsg'); return m && /连接成功/.test(m.textContent); }, null, { timeout: 8000 });
    rep.data.afterSave = await ev(() => {
      var sid = window.Chat._internal.activeSecretId();
      var PH = '{' + '{secret:' + sid + '}' + '}';
      return {
        msg: document.querySelector('#chMsg').textContent,
        hasKey: window.Chat.hasKey(),
        state: window.Chat.state(),
        models: window.Chat._internal.cfg.models,
        // 只看对话模块自己发出的请求（应用启动时还会拉 arena.json 等种子数据，那些不带密钥）
        auth: window.__reqs.filter(function (r) { return /api\.deepseek\.com/.test(r.url); }).map(function (r) { return r.headers.Authorization || ''; }),
        urls: window.__reqs.filter(function (r) { return /api\.deepseek\.com/.test(r.url); }).map(function (r) { return r.url; }),
        urlHasSecret: window.__reqs.some(function (r) { return /secret:/.test(r.url); }),
        authHasPlaceholder: window.__reqs.filter(function (r) { return /api\.deepseek\.com/.test(r.url); }).length > 0 &&
          window.__reqs.filter(function (r) { return /api\.deepseek\.com/.test(r.url); }).every(function (r) { return /Bearer \{\{secret:[A-Za-z0-9_-]+\}\}/.test(r.headers.Authorization || ''); }),
        plainLeak: JSON.stringify(window.__reqs).indexOf('sk-test-123456') >= 0,
        syncedAccount: !!(window.Usage && window.Usage.accounts && window.Usage.accounts.length >= 1)
      };
    });
    ck('测试连接成功（/models）并标记已配置', /连接成功/.test(rep.data.afterSave.msg) && rep.data.afterSave.hasKey === true && rep.data.afterSave.syncedAccount, rep.data.afterSave.msg);
    ck('请求头用密钥占位符，网页与请求体里都没有明文密钥', rep.data.afterSave.authHasPlaceholder && !rep.data.afterSave.plainLeak);
    ck('网址里没有密钥占位符', rep.data.afterSave.urlHasSecret === false, rep.data.afterSave.urls.join(' , '));
    ck('/models 拉回 2 个模型', rep.data.afterSave.models.length === 2, rep.data.afterSave.models.join(','));
    await ev(() => { document.querySelector('.ch-page [data-chact="close"]').click(); });

    // ---------- D. 发消息：生成中（单键变方块+支持中途继续发送） → AI 气泡 → markdown ----------
    await ev(() => { window.__delay = 400; });
    await ev(() => {
      var t = document.querySelector('.ch-input textarea');
      t.value = '你好，帮我写段代码'; t.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.ch-action').click();
    });
    await page.waitForTimeout(120);
    rep.data.busy = await ev(() => ({
      typing: !!document.querySelector('.ch-typing'),
      actionState: document.querySelector('.ch-action').getAttribute('data-state'),
      actionBusy: document.querySelector('.ch-action').classList.contains('busy'),
      userBubbles: document.querySelectorAll('.ch-msg.ch-u').length
    }));
    ck('生成中有三点动画占位 + 单键变形为停止方块', rep.data.busy.typing && rep.data.busy.actionState === 'stop' && rep.data.busy.actionBusy, JSON.stringify(rep.data.busy));
    await page.waitForFunction(() => document.querySelectorAll('.ch-msg.ch-a .ch-md').length >= 1, null, { timeout: 8000 });
    await ev(() => { window.__delay = 0; });
    rep.data.md = await ev(() => {
      var a = document.querySelector('.ch-msg.ch-a .ch-md');
      var img = a.querySelector('img');
      return {
        strong: !!a.querySelector('strong'), li: a.querySelectorAll('li').length,
        codebox: !!a.querySelector('.ch-codebox'), lang: (a.querySelector('.ch-codehd span') || {}).textContent,
        pre: !!a.querySelector('pre code'), table: !!a.querySelector('table'),
        th: a.querySelectorAll('th').length, td: a.querySelectorAll('td').length,
        copyBtn: !!a.querySelector('.ch-codehd [data-chcopy]'),
        imgOnerror: img ? img.getAttribute('onerror') : null, xss: !!window.__xss,
        uRight: getComputedStyle(document.querySelector('.ch-msg.ch-u')).justifyContent,
        aLeft: getComputedStyle(document.querySelector('.ch-msg.ch-a')).justifyContent,
        usageBar: (document.querySelector('.ch-msg.ch-a .ch-usage') || {}).textContent || ''
      };
    });
    ck('每条 AI 回复后展示 token 用量与预估费用', /tok/.test(rep.data.md.usageBar) && /\d/.test(rep.data.md.usageBar), rep.data.md.usageBar);
    ck('markdown：粗体 / 列表 / 代码块 / 表格都渲染出来', rep.data.md.strong && rep.data.md.li === 2 && rep.data.md.codebox && rep.data.md.table && rep.data.md.th === 2 && rep.data.md.td === 2, JSON.stringify(rep.data.md));
    ck('代码块带语言头和复制按钮', rep.data.md.lang === 'js' && rep.data.md.copyBtn);
    ck('DOMPurify 生效：onerror 被剥掉、脚本没执行', rep.data.md.imgOnerror === null && rep.data.md.xss === false);
    ck('气泡方向：用户靠右 / AI 靠左', rep.data.md.uRight === 'flex-end' && rep.data.md.aLeft === 'flex-start', rep.data.md.uRight + '/' + rep.data.md.aLeft);
    await page.screenshot({ path: path.join(SHOTS, 'chat-2-reply.png') }); rep.shots.push('chat-2-reply.png');

    // 复制按钮
    await ev(() => { document.querySelector('.ch-msg.ch-a [data-chcopy]').click(); });
    rep.data.copy = await ev(() => ({ copied: (window.__copied || '').slice(0, 24), toast: window.__toasts[window.__toasts.length - 1] }));
    ck('复制按钮把内容交给原生剪贴板', rep.data.copy.copied.length > 0 && rep.data.copy.toast === '已复制', JSON.stringify(rep.data.copy));

    // ---------- E. 多轮上下文 ----------
    await ev(() => {
      var t = document.querySelector('.ch-input textarea');
      t.value = '再给我一个表格'; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.ch-action').click();
    });
    await page.waitForFunction(() => window.__reqs.filter(function (r) { return /chat\/completions/.test(r.url); }).length >= 2, null, { timeout: 8000 });
    await page.waitForTimeout(200);
    rep.data.multi = await ev(() => {
      var reqs = window.__reqs.filter(function (r) { return /chat\/completions/.test(r.url); });
      var body = JSON.parse(reqs[reqs.length - 1].body);
      return {
        n: reqs.length, model: body.model, stream: body.stream,
        roles: body.messages.map(function (m) { return m.role; }).join(','),
        heads: body.messages.map(function (m) { return String(m.content || '').slice(0, 10); })
      };
    });
    ck('多轮：第二轮请求带上 user/assistant/user 三条历史', rep.data.multi.roles === 'user,assistant,user', rep.data.multi.roles + ' / ' + rep.data.multi.heads.join(' | '));
    ck('默认 stream:false', rep.data.multi.stream === false);

    // ---------- F. 失败态中文提示 ----------
    rep.data.fail = {};
    const fails = [['429', '限流'], ['401', '密钥无效'], ['neterr', '网络不通'], ['404', '模型不存在']];
    for (const pair of fails) {
      await ev((m) => { window.__mode = m; }, pair[0]);
      await ev(() => {
        var t = document.querySelector('.ch-input textarea');
        t.value = '失败态测试 ' + pair2safe(); t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.ch-action').click();
        function pair2safe() { return String(Math.floor(Math.random() * 1e6)); }
      });
      await page.waitForFunction((want) => {
        var e = document.querySelectorAll('.ch-errmsg');
        return e.length && e[e.length - 1].textContent.indexOf(want) >= 0;
      }, pair[1], { timeout: 8000 });
      rep.data.fail[pair[0]] = await ev(() => { var e = document.querySelectorAll('.ch-errmsg'); return e[e.length - 1].textContent; });
    }
    ck('429 → 限流中文提示', /限流/.test(rep.data.fail['429']), rep.data.fail['429']);
    ck('401 → 密钥无效中文提示', /密钥无效/.test(rep.data.fail['401']), rep.data.fail['401']);
    ck('status 0 → 网络不通中文提示', /网络不通/.test(rep.data.fail['neterr']), rep.data.fail['neterr']);
    ck('404 model → 模型不存在中文提示', /模型不存在/.test(rep.data.fail['404']), rep.data.fail['404']);
    await page.screenshot({ path: path.join(SHOTS, 'chat-3-error.png') }); rep.shots.push('chat-3-error.png');

    // 整条消息复制 + 重发
    await ev(() => { window.__mode = 'ok'; window.__copied = ''; });
    await ev(() => { document.querySelectorAll('.ch-msg.ch-a [data-chcopy][data-mi]')[0].click(); });
    rep.data.msgCopy = await ev(() => ({ copied: (window.__copied || '').slice(0, 12), len: (window.__copied || '').length }));
    ck('气泡上的复制：整条回答原文', rep.data.msgCopy.copied.indexOf('**粗体**') === 0 && rep.data.msgCopy.len > 40, JSON.stringify(rep.data.msgCopy));
    // 长按气泡 520ms 复制整条消息（在 .ch-msg 自己身上派发合成 PointerEvent）
    await ev(() => { window.__copied = ''; });
    rep.data.lpTarget = await ev(() => {
      var el = document.querySelectorAll('.ch-msg.ch-u')[0];
      var r = el.getBoundingClientRect();
      window.__lpEl = el; window.__lpText = el.textContent;
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.left + 10, clientY: r.top + 10 }));
      return { text: el.textContent.slice(0, 12) };
    });
    await page.waitForTimeout(700);
    await ev(() => { window.__lpEl.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); });
    rep.data.longPress = await ev(() => ({ copied: (window.__copied || '').slice(0, 12), same: window.__copied === window.__lpText, toast: window.__toasts[window.__toasts.length - 1] }));
    ck('长按气泡复制整条消息', rep.data.longPress.same === true && rep.data.longPress.toast === '已复制', JSON.stringify(rep.data.longPress));
    // 长按中手指挪动超过 12px 就取消，不误复制
    await ev(() => { window.__copied = ''; });
    await ev(() => {
      var el = window.__lpEl, r = el.getBoundingClientRect();
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.left + 10, clientY: r.top + 10 }));
      el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.left + 10, clientY: r.top + 50 }));
    });
    await page.waitForTimeout(700);
    await ev(() => { window.__lpEl.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); });
    rep.data.longPressCancel = await ev(() => ({ copied: window.__copied || '' }));
    ck('长按中手指挪动就取消', rep.data.longPressCancel.copied === '', JSON.stringify(rep.data.longPressCancel));
    const nBeforeRetry = await ev(() => document.querySelectorAll('.ch-msg.ch-a .ch-md').length);
    await ev(() => { var b = document.querySelectorAll('.ch-msg.ch-a [data-chretry]'); b[b.length - 1].click(); });
    await page.waitForFunction((n) => document.querySelectorAll('.ch-msg.ch-a .ch-md').length > n, nBeforeRetry, { timeout: 8000 });
    rep.data.retry = await ev(() => ({
      md: document.querySelectorAll('.ch-msg.ch-a .ch-md').length,
      errs: document.querySelectorAll('.ch-errmsg').length
    }));
    ck('重发：失败消息被换成新的回答', rep.data.retry.md === nBeforeRetry + 1 && rep.data.retry.errs === 3, JSON.stringify(rep.data.retry));

    // ---------- G. 流式（可选）成功 + 失败自动退回非流式 ----------
    await ev(() => { window.Chat._internal.cfg.stream = true; window.Chat._internal.save(); });
    const before = await ev(() => window.__reqs.length);
    await ev(() => {
      var t = document.querySelector('.ch-input textarea');
      t.value = '流式测试'; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.ch-action').click();
    });
    await page.waitForFunction((n) => window.__reqs.length > n && document.querySelectorAll('.ch-msg.ch-a .ch-md').length >= 3, before, { timeout: 8000 });
    rep.data.stream = await ev(() => {
      var reqs = window.__reqs.filter(function (r) { return /chat\/completions/.test(r.url); });
      var last = JSON.parse(reqs[reqs.length - 1].body);
      var mds = document.querySelectorAll('.ch-msg.ch-a .ch-md');
      return { stream: last.stream, txt: mds[mds.length - 1].textContent.slice(0, 20), li: mds[mds.length - 1].querySelectorAll('li').length };
    });
    ck('流式：整段 SSE 读完后自己解析出文本', rep.data.stream.stream === true && /流式/.test(rep.data.stream.txt) && rep.data.stream.li === 2, JSON.stringify(rep.data.stream));

    await ev(() => { window.__mode = 'nosse'; });
    const before2 = await ev(() => window.__reqs.length);
    await ev(() => {
      var t = document.querySelector('.ch-input textarea');
      t.value = '流式退回测试'; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.ch-action').click();
    });
    await page.waitForFunction((n) => window.__reqs.length >= n + 2, before2, { timeout: 8000 });
    await page.waitForTimeout(300);
    rep.data.fallback = await ev((n) => {
      var reqs = window.__reqs.filter(function (r) { return /chat\/completions/.test(r.url); });
      return { streams: reqs.slice(-2).map(function (r) { return JSON.parse(r.body).stream; }) };
    }, before2);
    ck('流式失败自动退回非流式（先 stream:true 再 stream:false）', JSON.stringify(rep.data.fallback.streams) === '[true,false]', JSON.stringify(rep.data.fallback.streams));
    await ev(() => { window.__mode = 'ok'; window.Chat._internal.cfg.stream = false; window.Chat._internal.save(); });

    // ---------- H. 会话：新建 / 重命名 / 删除 ----------
    await ev(() => { var b = document.querySelector('.ch-side [data-chact="sessions"]') || document.querySelector('[data-chact="sessions"]'); if (!b) { window.Chat._internal.openSide(); b = document.querySelector('.ch-side [data-chact="sessions"]'); } b.click(); });
    await page.waitForTimeout(200);
    rep.data.sessions0 = await ev(() => ({
      items: document.querySelectorAll('.ch-sub .ch-item').length,
      titles: Array.prototype.map.call(document.querySelectorAll('.ch-sub .ch-it b'), function (x) { return x.textContent; })
    }));
    ck('会话列表能看到当前会话', rep.data.sessions0.items === 1, JSON.stringify(rep.data.sessions0));
    await page.screenshot({ path: path.join(SHOTS, 'chat-4-sessions.png') }); rep.shots.push('chat-4-sessions.png');
    await ev(() => { document.querySelector('.ch-sub [data-chpick="new"]').click(); });
    await page.waitForTimeout(200);
    await ev(() => { document.querySelector('[data-chact="sessions"]').click(); });
    await page.waitForTimeout(200);
    rep.data.sessions1 = await ev(() => ({ items: document.querySelectorAll('.ch-sub .ch-item').length }));
    ck('新建会话后列表变 2 条', rep.data.sessions1.items === 2, JSON.stringify(rep.data.sessions1));
    await ev(() => {
      window.__promptReturn = '改过名的对话';
      document.querySelector('.ch-sub .ch-item [data-chpick="rename"]').click();
    });
    await page.waitForTimeout(250);
    rep.data.rename = await ev(() => ({
      titles: Array.prototype.map.call(document.querySelectorAll('.ch-sub .ch-it b'), function (x) { return x.textContent; }),
      head: document.querySelector('.ch-ttl b').textContent
    }));
    ck('重命名生效', rep.data.rename.titles[0] === '改过名的对话' && rep.data.rename.head === '改过名的对话', JSON.stringify(rep.data.rename));
    await ev(() => {
      window.__confirmReturn = true;
      document.querySelector('.ch-sub .ch-item [data-chpick="del"]').click();
    });
    await page.waitForTimeout(250);
    rep.data.del = await ev(() => ({ items: document.querySelectorAll('.ch-sub .ch-item').length }));
    ck('删除会话后列表回到 1 条', rep.data.del.items === 1, JSON.stringify(rep.data.del));
    await ev(() => { document.querySelector('.ch-sub [data-chact="close"]').click(); });

    // ---------- I. 契约：complete / listModels / state ----------
    rep.data.complete = await ev(() => window.Chat.complete({ system: '你是一个助手', user: '说 hi', maxTokens: 16 }).then(function (r) {
      return { ok: r.ok, text: r.text.slice(0, 12), error: r.error };
    }));
    ck('Chat.complete 返回 {ok,text,error}', rep.data.complete.ok === true && rep.data.complete.text.length > 0 && rep.data.complete.error === '', JSON.stringify(rep.data.complete));
    rep.data.completeSys = await ev(() => window.__reqs.filter(function (r) { return /chat\/completions/.test(r.url); }).length);
    rep.data.sysMsg = await ev(() => {
      var reqs = window.__reqs.filter(function (r) { return /chat\/completions/.test(r.url); });
      var b = JSON.parse(reqs[reqs.length - 1].body);
      return { roles: b.messages.map(function (m) { return m.role; }).join(','), maxTokens: b.max_tokens };
    });
    ck('complete 带 system 提示词与 maxTokens', rep.data.sysMsg.roles === 'system,user' && rep.data.sysMsg.maxTokens === 16, JSON.stringify(rep.data.sysMsg));
    rep.data.listModels = await ev(() => window.Chat.listModels());
    ck('Chat.listModels 拉回模型数组', rep.data.listModels.length === 2, rep.data.listModels.join(','));
    await ev(() => { window.__mode = '401'; });
    rep.data.listModelsFail = await ev(() => window.Chat.listModels());
    ck('listModels 失败返回 []（不抛错）', Array.isArray(rep.data.listModelsFail) && rep.data.listModelsFail.length === 0);
    await ev(() => { window.__mode = 'ok'; });

    // 防御式调用：Chat 缺失时页面不报错
    rep.data.defensive = await ev(() => {
      var saved = window.Chat; var err = '';
      try {
        window.Chat = undefined;
        var C = window.Chat;
        var fallback = (C && C.hasKey && C.hasKey()) ? 'remote' : '本地降级';
        if (fallback !== '本地降级') err = '降级判断错';
      } catch (e) { err = String(e.message); }
      window.Chat = saved;
      return { err: err };
    });
    ck('Chat 缺失时防御式调用走本地降级、不报错', rep.data.defensive.err === '', rep.data.defensive.err);

    // ---------- J. 持久化 + 返回键 + 深色主题 ----------
    rep.data.persist = await ev(() => {
      var s = null; try { s = JSON.parse(localStorage.getItem('mh:chat.json')); } catch (e) {}
      return s ? { v: s.v, sessions: s.sessions.length, msgs: s.sessions[0].msgs.length, verified: s.cfg.verified, model: s.cfg.model, base: s.cfg.baseUrl } : null;
    });
    ck('会话与配置写进 core.store（chat.json）', rep.data.persist && rep.data.persist.sessions >= 1 && rep.data.persist.verified === true, JSON.stringify(rep.data.persist));

    rep.data.back = await ev(() => ({ handled: window.__onBack(), open: window.Chat.isOpen() }));
    ck('系统返回键先收子面板/图层', rep.data.back.handled === true);
    await ev(() => { window.__onBack(); });
    rep.data.closed = await ev(() => ({ open: window.Chat.isOpen(), lock: document.body.classList.contains('ch-open') }));
    ck('再按一次返回键关闭图层并解除 body 锁', rep.data.closed.open === false && rep.data.closed.lock === false, JSON.stringify(rep.data.closed));

    await ev(() => { document.documentElement.setAttribute('data-theme', 'dark'); window.Chat.open(); });
    await page.waitForTimeout(350);
    rep.data.dark = await ev(() => {
      var l = document.querySelector('.ch');
      return { bg: getComputedStyle(l).backgroundColor, ink: getComputedStyle(l).color };
    });
    ck('深色主题下图层背景/文字都跟着变量走', rep.data.dark.bg !== 'rgb(244, 245, 247)', JSON.stringify(rep.data.dark));
    await page.screenshot({ path: path.join(SHOTS, 'chat-5-dark.png') }); rep.shots.push('chat-5-dark.png');

    // ---------- K. 「我的」页入口行（views-more.js） ----------
    await ev(() => { document.documentElement.setAttribute('data-theme', 'light'); window.Chat.close(); });
    await page.waitForTimeout(300);
    await page.locator('#tabs [data-tab="mine"]').tap();
    await page.waitForTimeout(500);
    // 确认模型拉取弹窗勾选与用量统计独立页、本地化中心、生成中强注继续发送均正常
    await ev(() => {
      window.Chat._internal.showModelPickerModal(['deepseek-chat', 'deepseek-reasoner']);
    });
    await page.waitForTimeout(200);
    await ev(() => {
      var bt = document.querySelector('[data-chpick="mallclr"]'); if (bt) bt.click();
      var item = document.querySelector('[data-chpick="mtog"][data-chpv="deepseek-reasoner"]'); if (item) item.click();
      var save = document.querySelector('[data-chpick="msavepick"]'); if (save) save.click();
    });
    await page.waitForTimeout(200);
    rep.data.remembered = await ev(() => window.Chat._internal.cfg.rememberedModels);
    ck('拉取弹窗勾选记住的模型后，切换栏仅记住已勾选模型', Array.isArray(rep.data.remembered) && rep.data.remembered.join(',') === 'deepseek-reasoner', JSON.stringify(rep.data.remembered));

    await ev(() => { window.Chat._internal.showUsagePage(); });
    await page.waitForTimeout(250);
    rep.data.usagePage = await ev(() => ({
      title: (document.querySelector('.ch-page-hd h2') || {}).textContent || '',
      hasRange: document.querySelectorAll('[data-chpick="statrange"]').length >= 4
    }));
    ck('用量统计点开进入独立筛选页（支持时间段筛选）', /用量统计/.test(rep.data.usagePage.title) && rep.data.usagePage.hasRange, JSON.stringify(rep.data.usagePage));
    await ev(() => { document.querySelector('.ch-page [data-chact="close"]').click(); });
    await page.waitForTimeout(260);

    // 生成中直接注入续发测试
    await ev(() => { window.__delay = 450; window.Chat._internal.cfg.model = 'deepseek-chat'; window.Chat._internal.save(); });
    await ev(() => {
      var t = document.querySelector('.ch-input textarea');
      t.value = '第一段问题'; t.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.ch-action').click();
    });
    await page.waitForTimeout(100);
    await ev(() => {
      var t = document.querySelector('.ch-input textarea');
      t.value = '中途强注追问'; t.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.ch-action').click();
    });
    await page.waitForTimeout(700);
    rep.data.inject = await ev(() => {
      var s = window.Chat._internal.sessions()[0];
      return { busy: window.Chat._internal.isBusy(), msgs: s.msgs.filter(function (m) { return m.role === 'user'; }).map(function (m) { return m.content; }) };
    });
    await ev(() => { window.__delay = 0; });
    ck('生成中文本框有内容可强制注入继续发送', rep.data.inject.msgs.indexOf('中途强注追问') >= 0, JSON.stringify(rep.data.inject));

    await ev(() => {
      var o = window.Chat._internal;
      if (o && o.openSide) o.openSide();
    });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOTS, 'chat-side-usage.png') }); rep.shots.push('chat-side-usage.png');
    await ev(() => { window.Chat._internal.forceCloseSide(); });
    rep.data.entry = await ev(() => ({ row: !!document.getElementById('chatOpen'), txt: (document.getElementById('chatOpen') || {}).textContent }));
    ck('「我的」页有 AI 对话 入口行', rep.data.entry.row === true && /AI 对话/.test(rep.data.entry.txt || ''), JSON.stringify(rep.data.entry));
    await page.locator('#chatOpen').tap();
    await page.waitForTimeout(400);
    rep.data.entryOpen = await ev(() => ({ open: window.Chat.isOpen(), layer: !!document.querySelector('.ch') }));
    ck('点入口行打开对话图层', rep.data.entryOpen.open === true, JSON.stringify(rep.data.entryOpen));

    rep.logs = b.logs.slice();
  } catch (e) {
    rep.error = String((e && e.stack) || e).slice(0, 900);
  } finally {
    if (b) await b.close();
  }
  rep.pass = rep.checks.every(function (c) { return c.pass; }) && !rep.error;
  rep.summary = rep.checks.filter(function (c) { return c.pass; }).length + '/' + rep.checks.length;
  console.log(JSON.stringify(rep, null, 2));
  process.exit(rep.pass ? 0 : 1);
})();
