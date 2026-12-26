/* llm.js — 端侧大模型网页层：模型管理页 + 对话页。ES2019，面向 Chrome 91 WebView。
 *
 * 桥：window.NativeLlm（独立 JS 接口对象，不是 Native）。桥是同步的，出入参一律 JSON 字符串；
 * 生成与下载都是异步任务：先拿 jobId，再自己轮询。任何方法缺失都只提示「本版本不支持」，绝不抛错。
 *
 * 约束：不用 ?. ?? ??= ?.=，不用 let/const/class/箭头函数/async/await，不用 Object.fromEntries、
 * String.replaceAll、Array.at、structuredClone；所有进 DOM 的文本一律 esc() 转义。
 * 图层 .llm = z-index 37（与 .pa 同级），确认浮层 .llm-cf-wrap = 45；返回键包在 phone-agent.js 之外。
 */
(function (w) {
  'use strict';

  var C = w.Core || {};
  var esc = typeof C.esc === 'function' ? C.esc : function (s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;';
    });
  };
  var doc = w.document;
  var $ = function (s, r) { return (r || doc).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || doc).querySelectorAll(s)); };
  var store = C.store && typeof C.store.get === 'function' ? C.store : null;

  var FILE = 'llm-state.json';
  var GEN_POLL_MS = 250;      // 生成轮询间隔（规格要求 250ms）
  var DL_POLL_MS = 400;       // 下载轮询间隔
  var INIT_POLL_MS = 400;     // 载入轮询间隔（llmInit 返回 pending:true 之后）
  var INIT_WAIT_MS = 5 * 60 * 1000; // 载入轮询超时兜底：5 分钟，绝不写死循环
  var INIT_MAX_POLLS = 750;   // 轮询次数硬顶（5 分钟 / 400ms），系统时钟往回跳时也兜得住
  var NOBR = '本版本不支持';
  var PREFILL_HINT_MS = 1500;  // 预填中间态的出场延迟：短 prompt 根本不该闪一下「正在处理输入」
  var EMPTY_ERR = '模型没有产生任何输出，请重试';
  var ICON_REFRESH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/></svg>';

  var layer = null, bodyEl = null, statEl = null, subEl = null, footEl = null, cfWrap = null;
  var closeT = 0, genT = 0, dlT = 0, toastT = 0, initT = 0, initCallT = 0;
  var initJob = null;         // 载入轮询：{ id, jobId, t0 }；null = 没在轮询
  var footKey = '';           // 输入区结构键：'' = 还没建；'chat' = 结构已在（之后只更新值，不再重建节点）
  var ptrDown = false, ptrDownAt = 0, ptrT = 0, flushT = 0;
  var PTR_GUARD_MS = 2000;    // 指针按下的最长保护期：up 事件丢了也不能把界面冻住
  // ---- 页内衔接动效的记账（只记「播过一次没有」，不改任何渲染结构、不新增任何节点）----
  var lastTab = '';           // 上一次真正画出来的分页：只有它变了才播列表↔对话的衔接动效
  var staggerArmed = false;   // 模型卡片 stagger 只在「进场那一次」播；下载轮询 / 刷新这类重画一律不重播
  var loadSeenId = '';        // 载入提示行已经播过进场的 id
  var dlSeen = {};            // 当前页面上已经播过进场的下载块 id（离开页面即作废）
  var msgSeen = 0;            // 已经画过的消息条数：只有新追加的那几条播进场
  var STAGGER_STEP_MS = 16;   // 卡片 stagger 单步延迟（口径 ≤20ms）；llm.css 的 :nth-child 延迟表按这个值写
  var STAGGER_MAX_MS = 120;   // 卡片 stagger 总延迟封顶（口径 ≤120ms）；llm.css 用 :nth-child(n+9) 封顶
  var STAGGER_CLEAR_MS = STAGGER_MAX_MS + 180;  // 触发类到点摘除：单项 160ms + 最晚 120ms 延迟跑完就摘
  var staggerT = 0;           // 触发类摘除定时器；不摘的话下载轮询每次重画换出来的卡片都会重播一遍进场

  var st = {
    opened: false,
    tab: 'models',
    info: null,            // llmInfo 的 dataJson
    infoNote: '',          // llmInfo 的 text（不是 JSON 时直接显示）
    infoErr: '',
    infoMissing: false,
    models: [],            // 合并原生 llmModels() 与内置候选表之后的列表
    modelsErr: '',
    modelsMissing: false,
    loadingId: '',         // 正在载入的模型 id
    dl: {},                // id -> { jobId, bytes, total, running, done, paused, error }
    msgs: [],              // 对话记录：{ role:'u'|'a', text, wait, ms, tokens, err, stopped }
    gen: null,             // { jobId, modelId, text, chars, t0, hint, hintT }
    draft: '',
    maxTokens: 512,
    temperature: 0.7,
    threads: 0,            // 0 = 交给原生层自动决定
    scrollBottom: false,
    cf: null               // 确认卡 { title, text, yes, no, onYes }
  };

  /* ---------------- 小工具 ---------------- */
  function num(v, fb) {
    var n = typeof v === 'number' ? v : parseFloat(v);
    return isFinite(n) ? n : fb;
  }
  function clamp(v, lo, hi, fb) {
    var n = num(v, fb);
    if (n < lo) return lo;
    if (n > hi) return hi;
    return n;
  }
  function jparse(s, fb) {
    if (s === null || s === undefined || s === '') return fb;
    if (typeof s === 'object') return s;
    try {
      var v = JSON.parse(s);
      return (v === null || typeof v !== 'object') ? fb : v;
    } catch (e) { return fb; }
  }
  function safeId(id) { return String(id).replace(/[^A-Za-z0-9]/g, '_'); }
  function fmtDur(ms) {
    var n = num(ms, -1);
    if (n < 0) return '';
    if (n < 1000) return Math.round(n) + ' ms';
    return (n / 1000).toFixed(n < 10000 ? 2 : 1) + ' s';
  }
  function fmtBytes(b) {
    var n = num(b, 0);
    if (n <= 0) return '0 MB';
    var mb = n / 1048576;
    if (mb < 1024) return (mb < 10 ? mb.toFixed(1) : Math.round(mb)) + ' MB';
    return (mb / 1024).toFixed(2) + ' GB';
  }
  function fmtSizeMb(mb) {
    var n = num(mb, 0);
    if (n <= 0) return '体积未知';
    if (n < 1024) return Math.round(n) + ' MB';
    return (n / 1024).toFixed(2) + ' GB';
  }
  function toast(t) {
    var el = $('#toast');
    if (!el) { try { console.warn('[llm] ' + t); } catch (e) {} return; }
    el.textContent = t;
    el.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(function () { el.hidden = true; }, 2200);
  }
  function own(obj, k) { return Object.prototype.hasOwnProperty.call(obj, k); }

  /* ---------------- 桥封装 ---------------- */
  function has(name) {
    var B = w.NativeLlm;
    return !!(B && typeof B[name] === 'function');
  }
  function out(raw) {
    var o = jparse(raw, null);
    if (!o) {
      return { ok: false, error: typeof raw === 'string' && raw ? raw : '桥返回值解析失败' };
    }
    return o;
  }
  // 按声明的形参个数精确调用，避免给无参桥方法多传参数
  function bridge(name, args) {
    if (!has(name)) return { ok: false, missing: true, error: '' };
    var B = w.NativeLlm, r;
    args = args || [];
    try {
      if (args.length === 0) r = B[name]();
      else if (args.length === 1) r = B[name](args[0]);
      else if (args.length === 2) r = B[name](args[0], args[1]);
      else r = B[name](args[0], args[1], args[2]);
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
    var o = out(r);
    if (o.ok === undefined) o.ok = !o.error;
    return o;
  }
  function bridgeReady() {
    var names = ['llmInfo', 'llmModels', 'llmInit', 'llmGenerate', 'llmPoll', 'llmCancel', 'llmShutdown', 'llmDownload', 'llmDownloadPoll'];
    var m = {};
    for (var i = 0; i < names.length; i++) m[names[i]] = has(names[i]);
    return m;
  }

  /* ---------------- 读状态 ---------------- */
  function refreshInfo() {
    st.info = null; st.infoNote = ''; st.infoErr = ''; st.infoMissing = false;
    var o = bridge('llmInfo');
    if (o.missing) { st.infoMissing = true; return; }
    if (o.ok === false) { st.infoErr = o.error || '读取状态失败'; return; }
    var d = jparse(o.dataJson, null) || jparse(o.text, null);
    if (d) st.info = d;
    else if (o.text) st.infoNote = String(o.text);
    else st.info = {};
  }
  function normModels(raw) {
    var arr = raw;
    if (typeof arr === 'string') arr = jparse(arr, null);
    if (!arr) return null;
    if (!Array.isArray(arr)) {
      if (arr && Array.isArray(arr.models)) arr = arr.models;
      else return null;
    }
    var res = [];
    for (var i = 0; i < arr.length; i++) {
      var m = arr[i];
      if (!m || typeof m !== 'object') continue;
      var id = m.id === undefined || m.id === null ? '' : String(m.id);
      if (!id) continue;
      res.push({
        id: id,
        name: m.name ? String(m.name) : id,
        sizeMb: num(m.sizeMb, 0),
        quant: m.quant ? String(m.quant) : '',
        installed: !!m.installed,
        path: m.path ? String(m.path) : '',
        url: m.url ? String(m.url) : (m.downloadUrl ? String(m.downloadUrl) : ''),
        ctxSize: num(m.ctxSize, 0),
        // 随包预置 / 完整性相关：原生层 LlmModels.toJson() 已经 put（LlmModels.java:482/:488/:492 等），
        // 白名单漏掉就是白丢。原生没给这些键时取默认值，行为与补之前完全一致（纯加法）。
        bundled: !!m.bundled,
        bytes: num(m.bytes, 0),
        sha256: m.sha256 ? String(m.sha256) : '',
        fallbackUrl: m.fallbackUrl ? String(m.fallbackUrl) : '',
        license: m.license ? String(m.license) : '',
        partial: !!m.partial,
        partialBytes: num(m.partialBytes, 0)
      });
    }
    return res;
  }
  function mergeModels(native) {
    var list = [], seen = {};
    var M = w.LlmModels || null;
    var bl = (M && Array.isArray(M.list)) ? M.list : [];
    var i, m, b;
    for (i = 0; i < bl.length; i++) seen[bl[i].id] = bl[i];
    if (native) {
      for (i = 0; i < native.length; i++) {
        m = native[i];
        b = seen[m.id] || null;
        list.push({
          id: m.id,
          name: m.name || (b && b.name) || m.id,
          sizeMb: m.sizeMb || (b && b.sizeMb) || 0,
          quant: m.quant || (b && b.quant) || '',
          installed: m.installed,
          path: m.path,
          url: m.url || (b && b.url) || '',
          ctxSize: m.ctxSize || (b && b.ctxSize) || 0,
          note: (b && b.note) || '',
          builtin: !!b,
          // 原生是这几个键的权威来源：normModels 已经归一化过，这里原样带上
          bundled: !!m.bundled,
          bytes: num(m.bytes, 0),
          sha256: m.sha256 ? String(m.sha256) : '',
          fallbackUrl: m.fallbackUrl ? String(m.fallbackUrl) : '',
          license: m.license ? String(m.license) : '',
          partial: !!m.partial,
          partialBytes: num(m.partialBytes, 0)
        });
      }
    }
    for (i = 0; i < bl.length; i++) {
      b = bl[i];
      var dup = false;
      for (var j = 0; j < list.length; j++) { if (list[j].id === b.id) { dup = true; break; } }
      if (dup) continue;
      list.push({
        id: b.id, name: b.name, sizeMb: b.sizeMb, quant: b.quant,
        installed: false, path: '', url: b.url || '', ctxSize: b.ctxSize || 0,
        note: b.note || '', builtin: true,
        // 网页内置候选表不是原生已装：installed 保持 false，这几个键一律给默认值
        bundled: false, bytes: 0, sha256: '', fallbackUrl: '', license: '', partial: false, partialBytes: 0
      });
    }
    return list;
  }
  function refreshModels() {
    st.modelsErr = ''; st.modelsMissing = false;
    var o = bridge('llmModels');
    if (o.missing) { st.modelsMissing = true; st.models = mergeModels(null); return; }
    if (o.ok === false) { st.modelsErr = o.error || '读取模型列表失败'; st.models = mergeModels(null); return; }
    var arr = normModels(o.models);
    if (arr === null) arr = normModels(o.text);
    st.models = mergeModels(arr || []);
  }
  function refreshAll() {
    refreshInfo();
    refreshModels();
  }
  function modelById(id) {
    for (var i = 0; i < st.models.length; i++) { if (st.models[i].id === id) return st.models[i]; }
    return null;
  }
  function currentModelId() {
    var d = st.info;
    if (d && d.modelId) return String(d.modelId);
    return '';
  }
  function isLoaded(id) { return !!id && currentModelId() === String(id); }

  /* ---------------- 持久化设置 ---------------- */
  function loadSettings() {
    if (!store) return;
    var s = store.get(FILE, null);
    if (!s || typeof s !== 'object') return;
    st.maxTokens = clamp(s.maxTokens, 16, 4096, st.maxTokens);
    st.temperature = clamp(s.temperature, 0, 2, st.temperature);
    st.threads = clamp(s.threads, 0, 16, st.threads);
  }
  function saveSettings() {
    if (!store) return;
    try { store.set(FILE, { maxTokens: st.maxTokens, temperature: st.temperature, threads: st.threads }); } catch (e) {}
  }

  /* ---------------- 图层 ---------------- */
  function ensure() {
    if (layer) return;
    layer = doc.createElement('section');
    layer.className = 'llm';
    layer.hidden = true;
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-modal', 'true');
    layer.setAttribute('aria-label', '端侧模型');
    layer.innerHTML =
      '<header class="llm-top">' +
        '<button type="button" class="llm-back" data-llm="back" aria-label="返回">‹</button>' +
        '<div class="llm-ttl"><i class="llm-seal">模</i><span><b>本地模型</b><small id="llmSub"></small></span></div>' +
        '<button type="button" class="llm-act" data-llm="refresh" aria-label="刷新状态">' + ICON_REFRESH + '</button>' +
      '</header>' +
      '<div class="llm-statbar"><div class="llm-stat" id="llmStat"></div></div>' +
      '<div class="llm-body" tabindex="-1"></div>' +
      '<div class="llm-foot" hidden></div>' +
      '<div class="llm-cf-wrap" hidden></div>';
    doc.body.appendChild(layer);
    bodyEl = $('.llm-body', layer);
    statEl = $('#llmStat', layer);
    subEl = $('#llmSub', layer);
    footEl = $('.llm-foot', layer);
    cfWrap = $('.llm-cf-wrap', layer);
    layer.addEventListener('click', onClick);
    layer.addEventListener('input', onInput);
    layer.addEventListener('change', onChange);
    // 指针保护：按下期间后台重绘一律排队，等抬手（click 派发完）再画，别把正被按着的按钮换掉
    layer.addEventListener('pointerdown', onPtrDown);
    doc.addEventListener('pointerup', onPtrUp, true);
    doc.addEventListener('pointercancel', onPtrUp, true);
  }

  function chip(label, val, cls) {
    return '<span class="llm-chip' + (cls ? ' ' + cls : '') + '"><small>' + esc(label) + '</small><b>' + esc(val) + '</b></span>';
  }
  function tag(text, cls) {
    return '<span class="llm-tag' + (cls ? ' ' + cls : '') + '">' + esc(text) + '</span>';
  }
  function note(title, text, bad) {
    return '<div class="llm-note' + (bad ? ' bad' : '') + '"><b>' + esc(title) + '</b><p>' + esc(text) + '</p></div>';
  }

  function renderStat() {
    var h = '', d = st.info, bad = false;
    if (st.infoMissing) { bad = true; h = '<i>' + esc(NOBR + '端侧模型（原生层还没接入）') + '</i>'; }
    else if (st.infoErr) { bad = true; h = '<i>' + esc(st.infoErr) + '</i>'; }
    else if (!d) { h = '<i>正在读取状态…</i>'; }
    else {
      var lib = !!d.libLoaded;
      h += chip('引擎', lib ? '已加载' : '未加载', lib ? 'good' : 'off');
      h += chip('ABI', d.abi ? String(d.abi) : '—', '');
      h += chip('线程', (d.threads === undefined || d.threads === null || d.threads === '') ? '—' : String(d.threads), '');
      h += chip('上下文', d.ctxSize ? String(d.ctxSize) : '—', '');
      h += chip('状态', d.busy ? '忙' : '空闲', d.busy ? 'busy' : '');
      if (d.modelId) h += chip('模型', String(d.modelId), 'on');
      if (st.infoNote) h += '<i>' + esc(st.infoNote) + '</i>';
    }
    statEl.className = 'llm-stat' + (bad ? ' bad' : '');
    statEl.innerHTML = h;
    if (subEl) {
      var sub = currentModelId();
      subEl.textContent = sub ? ('已载入 ' + sub) : (st.infoMissing ? NOBR : '还没载入模型');
    }
  }

  function dlPct(m, d) {
    var total = d.total || (m && m.sizeMb ? m.sizeMb * 1048576 : 0);
    if (!total) return 0;
    var p = d.bytes / total;
    if (p < 0) return 0;
    if (p > 1) return 1;
    return p;
  }
  function dlLabel(m, d) {
    if (d.error) return '下载出错：' + d.error;
    if (d.done) return '下载完成';
    var pct = Math.round(dlPct(m, d) * 100);
    if (d.running) return '下载中 ' + fmtBytes(d.bytes) + ' / ' + fmtBytes(d.total || (m.sizeMb * 1048576)) + '（' + pct + '%）';
    if (d.paused) return '已暂停（' + pct + '%），点「继续下载」会接着下';
    return '准备中…';
  }

  function renderModelsBody() {
    var h = '', i, m, d;
    if (st.modelsMissing) {
      h += note(NOBR + '模型列表（原生层还没接入）', '下面只有网页层内置的候选表：名字、体积、下载地址都在，下载和载入要等原生层补齐。', true);
    } else if (st.modelsErr) {
      h += note('读模型列表失败', st.modelsErr, true);
    }
    if (!st.models.length) {
      h += '<div class="llm-empty"><b>没有可选的模型</b><p>原生层没报任何模型，内置候选表也是空的。</p></div>';
      bodyEl.innerHTML = h;
      staggerArmed = false; loadSeenId = st.loadingId; dlSeen = {};
      if (bodyEl) bodyEl.classList.remove('llm-stagger');   // 这一遍没有卡片，触发类立刻摘掉
      return;
    }
    var stg = staggerArmed;                      // 这一遍是进场：卡片按 min(i*16, 120) 错峰滑入
    var seenNow = {};                            // 本遍实际画出来的下载块，重画完整体替换 dlSeen
    for (i = 0; i < st.models.length; i++) {
      m = st.models[i];
      d = st.dl[m.id] || null;
      var loaded = isLoaded(m.id);
      var ldFresh = !!st.loadingId && loadSeenId !== st.loadingId;   // 载入态第一次出现：播一次进场，轮询重画不再重播
      // 卡片 markup 一个字节都不改：stagger 由 .llm-body 上的触发类 + CSS :nth-child 延迟驱动
      h += '<div class="llm-card">';
      h += '<div class="llm-mhd"><b>' + esc(m.name) + '</b></div>';
      h += '<div class="llm-tags">';
      h += tag(m.quant || '量化未知');
      h += tag(fmtSizeMb(m.sizeMb));
      if (m.ctxSize) h += tag('上下文 ' + m.ctxSize);
      h += m.installed ? tag('已装', 'good') : tag('未装', 'off');
      // 随包预置档（原生 bundled=true 且已就绪）：只多一个静态标记，不新增任何可点元素；
      // bundled=false 时这里一个字节都不输出，页面与补之前完全一致。
      if (m.bundled && m.installed) h += tag('随包预置');
      h += '</div>';
      if (m.bundled && m.installed) {
        h += '<p class="llm-hint">随安装包一起提供，不用下载；本机还没落盘时，首次载入会自动从安装包里解出来。</p>';
      }
      if (m.note) h += '<p class="llm-hint">' + esc(m.note) + '</p>';
      h += '<div class="llm-row-act">';
      if (st.loadingId === m.id) {
        h += '<button type="button" class="btn sm' + (ldFresh ? ' llm-pop' : '') + '" disabled>载入中…</button>';
      } else if (m.installed) {
        h += '<button type="button" class="btn sm main" data-llm="use:' + esc(m.id) + '">在 AI 工作中使用</button>';
        if (loaded) h += '<button type="button" class="btn sm" data-llm="unload">释放内存</button>';
      } else if (d && d.running) {
        h += '<button type="button" class="btn sm" data-llm="dlcancel:' + esc(m.id) + '">取消</button>';
      } else if (d && d.paused) {
        h += '<button type="button" class="btn sm main" data-llm="dlresume:' + esc(m.id) + '">继续下载</button>';
      } else {
        if (m.url) h += '<button type="button" class="btn sm main" data-llm="dl:' + esc(m.id) + '">下载</button>';
        else h += '<span class="llm-hint">这个模型没有下载地址</span>';
      }
      h += '</div>';
      if (st.loadingId === m.id) {
        h += '<p class="llm-hint' + (ldFresh ? ' llm-pop' : '') + '" id="llmLoad_' + safeId(m.id) + '">' + esc(loadLabel()) + '</p>';
      }
      if (d) {
        var sid = safeId(m.id);
        var dlFresh = !own(dlSeen, m.id);          // 这块进度条第一次出现：播一次进场，之后只靠 scaleX 过渡走
        seenNow[m.id] = 1;
        h += '<div class="llm-dl' + (dlFresh ? ' llm-pop' : '') + '"><div class="llm-bar"><i id="llmBar_' + sid + '" style="transform: scaleX(' + dlPct(m, d).toFixed(4) + ')"></i></div>';
        h += '<p class="llm-hint' + (d.error ? ' bad' : '') + '" id="llmDlTxt_' + sid + '">' + esc(dlLabel(m, d)) + '</p></div>';
      }
      h += '</div>';
    }
    bodyEl.innerHTML = h;
    staggerArmed = false;                        // 进场只播一次
    loadSeenId = st.loadingId;
    dlSeen = seenNow;                            // 不在本遍里的下载块自动作废，下次再出现照播
    if (stg) armStagger();                       // 触发类挂在 .llm-body 上，卡片 markup 一个字节都不改
  }

  function paintDl(m) {
    var d = st.dl[m.id];
    if (!d) return;
    var sid = safeId(m.id);
    var bar = $('#llmBar_' + sid, bodyEl);
    if (bar) bar.style.transform = 'scaleX(' + dlPct(m, d).toFixed(4) + ')';
    var txt = $('#llmDlTxt_' + sid, bodyEl);
    if (txt) {
      txt.textContent = dlLabel(m, d);
      txt.className = 'llm-hint' + (d.error ? ' bad' : '');
    }
  }

  // 流式气泡在还没出字时显示什么：预填阶段（原生在把 prompt 喂进上下文）只说「正在处理输入…」，
  // 而且要等满 PREFILL_HINT_MS 才显示 —— 短 prompt 几百毫秒就出字了，不该闪这一下。
  function genPlaceholder() {
    var g = st.gen;
    if (!g || g.text) return '思考中…';
    if (!g.hint) return '思考中…';
    return '正在处理输入…（' + g.chars + ' 字）';
  }

  function renderChatBody() {
    var h = '', i, m;
    if (!currentModelId()) {
      h += note('还没载入模型', '先到「模型」页下载并载入一个模型，再回来聊。', false);
      h += '<div class="llm-row-act"><button type="button" class="btn sm" data-llm="tab:models">去模型页</button></div>';
    }
    if (!st.msgs.length) {
      h += '<div class="llm-empty"><b>全程在本机跑</b><p>生成不联网，问答不会上传到任何服务器。</p></div>';
    }
    var freshFrom = Math.min(msgSeen, st.msgs.length);   // 只有新追加的那几条播进场；清空后重发也播得起来
    msgSeen = st.msgs.length;
    for (i = 0; i < st.msgs.length; i++) {
      m = st.msgs[i];
      var streaming = (i === st.msgs.length - 1) && m.role === 'a' && !!st.gen;
      // 生成中的文本只存在 st.gen.text 里（finishGen 才落到 m.text），切回对话页重画时必须用它，
      // 否则中途切页会看到空气泡，等下一次 tick 才补上
      var txt = streaming && st.gen && st.gen.text ? st.gen.text : m.text;
      // 出错的气泡要一眼看得出是错误：原生层 done + 空文本（超上下文被静默截断）以前会永远停在
      // 「思考中…」，meta 还写着「47.3 s · 0 token」。m.err 有值就画成错误气泡，绝不留「思考中…」。
      var bad = !streaming && m.role === 'a' && !!m.err;
      var ph = streaming ? genPlaceholder() : '';
      h += '<div class="llm-msg ' + (m.role === 'u' ? 'llm-u' : 'llm-a') + (i >= freshFrom ? ' llm-pop' : '') + '">';
      h += '<div class="llm-bub' + (bad ? ' llm-err' : (txt ? '' : ' llm-wait')) + '"' + (streaming ? ' id="llmStream"' : '') + '>' +
           esc(bad ? m.err : (txt || ph || (m.wait ? '思考中…' : ''))) + '</div>';
      if (m.role === 'a') {
        var meta = '';
        if (streaming) meta = '生成中…';
        else if (m.err) meta = m.err;
        else {
          if (m.stopped) meta = '已停止';
          var dur = fmtDur(m.ms), tk = (m.tokens === undefined || m.tokens === null) ? '' : String(m.tokens) + ' token';
          if (dur) meta += (meta ? ' · ' : '') + dur;
          if (tk) meta += (meta ? ' · ' : '') + tk;
        }
        if (meta) {
          h += '<div class="llm-meta' + (bad ? ' llm-err' : '') + '"' + (streaming ? ' id="llmStreamMeta"' : '') + '>' + esc(meta) + '</div>';
        }
      }
      h += '</div>';
    }
    bodyEl.innerHTML = h;
  }

  /* ---------------- 焦点 / 光标保护 ---------------- */
  function selOf(el) {
    if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA')) return null;
    try { return { s: el.selectionStart, e: el.selectionEnd }; } catch (e) { return null; }
  }
  // 记下 root 里正被聚焦的控件（靠 id 找回来），重建之后原样还回去
  function captureFocus(root) {
    var a = doc.activeElement;
    if (!a || !root || !root.contains(a) || !a.id) return null;
    return {
      id: a.id,
      sel: selOf(a),
      value: (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') ? a.value : null
    };
  }
  function restoreFocus(root, snap) {
    if (!snap || !root) return;
    var el = doc.getElementById(snap.id);
    if (!el || !root.contains(el)) return;
    if (snap.value !== null && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && el.value !== snap.value) el.value = snap.value;
    // 节点没换（输入区只同步值）时焦点本来就还在，别再 focus 一次：会打断输入法候选窗
    if (doc.activeElement !== el) { try { el.focus(); } catch (e2) {} }
    if (snap.sel && snap.sel.s !== null && snap.sel.s !== undefined && doc.activeElement === el) {
      try { el.setSelectionRange(snap.sel.s, snap.sel.e); } catch (e3) {}
    }
  }

  function footHtml() {
    return (
      '<div class="llm-set">' +
        '<label class="llm-fld"><span>最多生成 token</span>' +
          '<input class="llm-in" id="llmMaxTok" type="number" inputmode="numeric" min="16" max="4096" step="16" value="' + esc(st.maxTokens) + '"></label>' +
        '<label class="llm-fld"><span>温度</span>' +
          '<input class="llm-in" id="llmTemp" type="number" inputmode="decimal" min="0" max="2" step="0.1" value="' + esc(st.temperature) + '"></label>' +
        '<label class="llm-fld"><span>线程（0=自动）</span>' +
          '<input class="llm-in" id="llmThreads" type="number" inputmode="numeric" min="0" max="16" step="1" value="' + esc(st.threads) + '"></label>' +
      '</div>' +
      '<textarea class="llm-ta" id="llmPrompt" rows="3" placeholder="问点什么…">' + esc(st.draft) + '</textarea>' +
      '<div class="llm-row-act">' +
        '<button type="button" class="btn main" data-llm="send">发送</button>' +
        '<button type="button" class="btn ghost" data-llm="stop">停止</button>' +
        '<button type="button" class="btn ghost" data-llm="clear">清空</button>' +
      '</div>');
  }
  function setFootVal(id, v) {
    var el = $('#' + id, footEl);
    if (!el || el === doc.activeElement) return;   // 正在敲的那个框不碰，免得把半截输入抹掉
    var s = String(v);
    if (el.value !== s) el.value = s;
  }
  function syncFoot() {
    var busy = !!st.gen, i, btn;
    setFootVal('llmMaxTok', st.maxTokens);
    setFootVal('llmTemp', st.temperature);
    setFootVal('llmThreads', st.threads);
    var ta = $('#llmPrompt', footEl);
    if (ta && ta.value !== String(st.draft || '')) ta.value = String(st.draft || '');
    var map = [['send', busy], ['stop', !busy], ['clear', busy]];
    for (i = 0; i < map.length; i++) {
      btn = $('[data-llm="' + map[i][0] + '"]', footEl);
      if (btn && btn.disabled !== map[i][1]) btn.disabled = map[i][1];
    }
  }
  // 输入区拆成「结构」与「值」两步：结构只在第一次进对话页（或节点被别处清掉）时建一次，
  // 之后每次 render() 只同步值与按钮禁用态 —— textarea / input 节点本身不再换，焦点、光标、输入法都不被打断。
  function renderFoot() {
    if (!footEl) return;
    // 离开对话页只把输入区藏起来，节点留着：下次回来还是同一批 textarea / input，
    // 草稿、焦点、输入法状态都不会因为切页被打断
    if (st.tab !== 'chat') {
      if (!footEl.hidden) { footEl.hidden = true; footEl.classList.remove('llm-pop'); }   // 收起时摘掉类，下次回来才播得起来
      return;
    }
    var wasHidden = footEl.hidden;
    footEl.hidden = false;
    if (wasHidden) footEl.classList.add('llm-pop');      // 只加类名：输入区结构一个节点都不拆
    if (footKey !== 'chat' || !$('#llmPrompt', footEl)) {
      var snap = captureFocus(footEl);             // 真要重建：先把 value / 焦点 / 光标记下来
      footEl.innerHTML = footHtml();
      footKey = 'chat';
      restoreFocus(footEl, snap);
    }
    syncFoot();
  }

  var llmExtSync = false;
  function detachLlmExt(key, el) {
    if (!w.LayerStack) return;
    var prevL = llmExtSync; llmExtSync = true;
    try { w.LayerStack.detachExternal(key); } catch (e) {} finally { llmExtSync = prevL; }
    if (el && el.style) el.style.zIndex = '';
  }
  function syncLlmExt() {
    if (!w.LayerStack) return;
    var prevS = llmExtSync; llmExtSync = true;
    try {
      if (layer && !layer.hidden && st.opened) {
        if (!(w.LayerStack.hasExternal && w.LayerStack.hasExternal('llm-layer'))) {
          w.LayerStack.attachExternal('llm-layer', layer, { kind: 'modal', selfMask: true, onBack: function () { handleBack(); return true; }, onClosed: function () {} });
        }
      } else {
        detachLlmExt('llm-layer', layer);
      }
      if (cfWrap && !cfWrap.hidden && st.cf) {
        if (!(w.LayerStack.hasExternal && w.LayerStack.hasExternal('llm-cf'))) {
          w.LayerStack.attachExternal('llm-cf', cfWrap, { kind: 'modal', selfMask: true, onBack: function () { if (st.cf) { st.cf = null; renderCf(); } else { syncLlmExt(); } return true; }, onClosed: function () {} });
        }
      } else {
        detachLlmExt('llm-cf', cfWrap);
      }
    } catch (e) {} finally { llmExtSync = prevS; }
  }
  if (w.LayerStack && typeof w.LayerStack.onChange === 'function' && typeof w.LayerStack.hasExternal === 'function') {
    w.LayerStack.onChange(function () {
      if (llmExtSync) return;
      var pL = llmExtSync; llmExtSync = true;
      try {
        if (st.opened && layer && !layer.hidden && !w.LayerStack.hasExternal('llm-layer')) { close(); return; }
        if (st.cf && cfWrap && !cfWrap.hidden && !w.LayerStack.hasExternal('llm-cf')) { st.cf = null; renderCf(); }
      } catch (eLC) {} finally { llmExtSync = pL; }
    });
  }
  function renderCf() {
    if (!cfWrap) return;
    if (!st.cf) { cfWrap.hidden = true; cfWrap.innerHTML = ''; syncLlmExt(); return; }
    cfWrap.hidden = false;
    cfWrap.innerHTML =
      '<div class="llm-cf-mask" data-llm="cfno"></div>' +
      '<div class="llm-cf" role="alertdialog" aria-modal="true">' +
        '<b>' + esc(st.cf.title) + '</b><p>' + esc(st.cf.text) + '</p>' +
        '<div class="llm-cf-btns">' +
          '<button type="button" class="btn ghost" data-llm="cfno">' + esc(st.cf.no || '取消') + '</button>' +
          '<button type="button" class="btn main" data-llm="cfyes">' + esc(st.cf.yes || '确定') + '</button>' +
        '</div>' +
      '</div>';
    syncLlmExt();
  }

  // 模型卡片 stagger：触发类只挂 .llm-body，卡片靠 CSS :nth-child 错峰；
  // 动画一播完就把类摘掉 —— 否则下载轮询每次 innerHTML 重画，新换出来的卡片都会再播一遍。
  function armStagger() {
    if (!bodyEl) return;
    bodyEl.classList.add('llm-stagger');
    if (staggerT) clearTimeout(staggerT);
    staggerT = setTimeout(function () {
      staggerT = 0;
      if (bodyEl) bodyEl.classList.remove('llm-stagger');
    }, STAGGER_CLEAR_MS);
  }

  // 列表 ↔ 对话 的衔接：只给主体容器挂一次方向类，内容节点一个不拆、一个不换；
  // 动画 fill 只用 backwards，播完交回底层声明值，之后任何重画都不会被钉住。
  function playSwap(dir) {
    if (!bodyEl) return;
    bodyEl.classList.remove('llm-sw-fwd');
    bodyEl.classList.remove('llm-sw-back');
    if (!dir) return;
    void bodyEl.offsetWidth;                        // 强制重排，同名动画才播得起来
    bodyEl.classList.add(dir === 'back' ? 'llm-sw-back' : 'llm-sw-fwd');
  }

  function render() {
    if (!layer) return;
    // 用户正按着某个按钮（pointerdown 还没 pointerup）：整页重画会把那个节点换掉，click 就丢了。
    // 所以先把这次重画排队，抬手后立刻补画（见 flushRender）。
    if (ptrDown && (Date.now() - ptrDownAt) < PTR_GUARD_MS) { queueRender(); return; }
    if (flushT) { clearTimeout(flushT); flushT = 0; }   // 这次直接画了，排队的那次作废
    var tabChanged = lastTab !== '' && lastTab !== st.tab;
    if (tabChanged && st.tab === 'models') {
      staggerArmed = true;      // 切回列表页 = 一次进场：卡片 stagger、下载块、载入行都重新播一次
      dlSeen = {};
      loadSeenId = '';
    }
    $$('[role="tab"]', layer).forEach(function (b) {
      var on = b.getAttribute('data-llm') === 'tab:' + st.tab;
      if (on) b.classList.add('on'); else b.classList.remove('on');
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    renderStat();
    var top = bodyEl.scrollTop;
    var snap = captureFocus(layer);                 // 重建前记下焦点与光标，重建后还回去
    if (st.tab === 'chat') renderChatBody(); else renderModelsBody();
    if (st.scrollBottom) {
      bodyEl.scrollTop = bodyEl.scrollHeight || 999999;
      st.scrollBottom = false;
    } else {
      bodyEl.scrollTop = top;
    }
    renderFoot();
    renderCf();
    restoreFocus(layer, snap);
    // 动效一律排在滚动位置与焦点都还回去之后：transform / opacity 不参与布局，scrollTop 与焦点都不受影响
    if (tabChanged) playSwap(st.tab === 'chat' ? 'fwd' : 'back');
    lastTab = st.tab;
  }
  function queueRender() {
    if (flushT) return;
    flushT = setTimeout(function () {
      flushT = 0;
      if (ptrDown && (Date.now() - ptrDownAt) < PTR_GUARD_MS) { queueRender(); return; }
      render();
    }, 60);
  }
  function onPtrDown() {
    ptrDown = true;
    ptrDownAt = Date.now();
    if (ptrT) { clearTimeout(ptrT); ptrT = 0; }
  }
  function onPtrUp() {
    if (!ptrDown) return;
    ptrDown = false;
    // pointerup 之后再等一小拍：click 在 pointerup 之后派发，此刻重画仍会把目标节点换掉
    if (ptrT) clearTimeout(ptrT);
    ptrT = setTimeout(function () { ptrT = 0; if (!ptrDown && flushT) render(); }, 30);
  }

  /* ---------------- 载入 / 卸载 ---------------- */
  // 载入是异步的：原生桥线程最多等 LlmEngine.BRIDGE_WAIT_MS（100ms），2.5 GB 的模型必然等不完，
  // 这时 llmInit 带 {ok:true, pending:true, jobId} 返回，网页层必须自己拿 llmPoll(jobId) 轮询到 done。
  // 不看 pending 就 toast「已载入」是误报：模型还在后台载入，用户接着去聊天会直接失败。
  function loadLabel() {
    var j = initJob;
    if (!j) return '正在载入…';
    var s = Math.floor((Date.now() - j.t0) / 1000);
    return '正在载入…（已等 ' + s + ' 秒，模型越大越慢）';
  }
  function paintLoad() {
    var j = initJob;
    if (!j) return;
    var el = $('#llmLoad_' + safeId(j.id), bodyEl);
    if (el) el.textContent = loadLabel();
  }
  function startInitLoop() {
    if (initT) return;
    initT = setInterval(tickInit, INIT_POLL_MS);
  }
  // 收层时把本层所有定时器一并停掉（任务单口径）：载入轮询 / 载入回调、生成轮询、下载轮询、
  // 以及指针保护留下的重绘排队。下载与生成本身不取消（原生侧继续跑），open() 时由 resumeLoops() 接着轮询。
  function stopLoops() {
    if (initCallT) { clearTimeout(initCallT); initCallT = 0; }
    if (initT) { clearInterval(initT); initT = 0; }
    initJob = null;
    clearPrefillHint();
    if (genT) { clearInterval(genT); genT = 0; }
    if (dlT) { clearInterval(dlT); dlT = 0; }
    if (flushT) { clearTimeout(flushT); flushT = 0; }
    if (ptrT) { clearTimeout(ptrT); ptrT = 0; }
    ptrDown = false;
  }
  function resumeLoops() {
    if (st.gen) startGenLoop();
    for (var id in st.dl) {
      if (own(st.dl, id) && st.dl[id].running) { startDlLoop(); break; }
    }
  }
  function stopInitLoop() {
    if (initT) { clearInterval(initT); initT = 0; }
    initJob = null;
  }
  function finishInit(ok, err, o) {
    stopInitLoop();
    st.loadingId = '';
    if (ok) {
      var dur = fmtDur(o && o.ms);
      toast('已载入' + (dur ? '（' + dur + '）' : ''));
    } else {
      toast(err || '载入失败');
    }
    refreshAll();
    render();
  }
  function tickInit() {
    var j = initJob;
    if (!j || st.loadingId !== j.id) { stopInitLoop(); return; }
    if (!st.opened) return;                        // 层关了：轮询继续跟原生对齐进度，但不再去动 DOM
    j.polls++;
    if (Date.now() - j.t0 > INIT_WAIT_MS || j.polls > INIT_MAX_POLLS) {
      // 超时只停等待，不去撞 llmCancel：原生取消走的是 nativeCancelGenerate，对载入中的任务没意义
      finishInit(false, '载入超过 ' + Math.round(INIT_WAIT_MS / 60000) + ' 分钟还没结束，已停止等待');
      return;
    }
    var o = bridge('llmPoll', [j.jobId]);
    if (o.missing) { finishInit(false, NOBR); return; }
    if (o.ok === false) { finishInit(false, o.error || '载入失败'); return; }
    if (o.done) { finishInit(true, '', o); return; }
    paintLoad();
  }
  function actInit(id) {
    if (st.loadingId) return;
    if (!has('llmInit')) { toast(NOBR); return; }
    st.loadingId = id;
    render();
    if (initCallT) { clearTimeout(initCallT); initCallT = 0; }
    initCallT = setTimeout(function () {
      initCallT = 0;
      if (st.loadingId !== id) return;            // 等桥的这 30ms 里 loadingId 被别处清了，就别再往下走
      var o = bridge('llmInit', [id]);
      if (o.missing) { finishInit(false, NOBR); return; }
      if (o.ok === false) { finishInit(false, o.error || '载入失败'); return; }
      if (o.pending) {
        if (!o.jobId) { finishInit(false, '载入任务没有返回 jobId，没法跟踪进度'); return; }
        initJob = { id: id, jobId: String(o.jobId), t0: Date.now(), polls: 0 };
        toast('正在载入，模型大可能要等一会儿');
        startInitLoop();
        return;                                   // loadingId 一直保持到 tickInit 收尾
      }
      finishInit(true, '', o);
    }, 30);
  }
  function askUnload() {
    st.cf = {
      title: '卸载模型',
      text: '会把这台手机上已载入的模型从内存里卸掉，聊天记录不受影响。',
      yes: '卸载',
      no: '再想想',
      onYes: function () {
        var o = bridge('llmShutdown');
        if (o.missing) { toast(NOBR); return; }
        if (o.ok === false) { toast(o.error || '卸载失败'); }
        else { toast('模型已卸载'); }
        refreshAll();
        render();
      }
    };
    renderCf();
  }

  /* ---------------- 下载 ---------------- */
  function askDownload(id) {
    var m = modelById(id);
    if (!m) return;
    if (!m.url) { toast('这个模型没有下载地址'); return; }
    st.cf = {
      title: '下载 ' + m.name,
      text: '大约 ' + fmtSizeMb(m.sizeMb) + '，建议连 Wi-Fi。下载可以随时取消或暂停，下次会接着下。',
      yes: '开始下载',
      no: '取消',
      onYes: function () { startDownload(id); }
    };
    renderCf();
  }
  function startDownload(id) {
    var m = modelById(id);
    if (!m) return;
    if (!has('llmDownload')) { toast(NOBR); return; }
    var o = bridge('llmDownload', [id, m.url, num(m.sizeMb, 0)]);
    if (o.missing) { toast(NOBR); return; }
    if (o.ok === false || !o.jobId) { toast(o.error || '下载任务没起来'); return; }
    var old = st.dl[id];
    st.dl[id] = {
      jobId: String(o.jobId),
      bytes: old ? old.bytes : 0,
      total: (old && old.total) || (m.sizeMb ? m.sizeMb * 1048576 : 0),
      running: true, done: false, paused: false, error: ''
    };
    render();
    startDlLoop();
  }
  function cancelDownload(id) {
    var d = st.dl[id];
    if (!d || !d.running) return;
    d.running = false;
    d.paused = true;
    // 取消下载没有专用桥方法：拿同一个 jobId 去撞 llmCancel，失败就当只是停止轮询
    if (has('llmCancel')) { try { bridge('llmCancel', [d.jobId]); } catch (e) {} }
    stopDlLoopIfIdle();
    render();
    toast('已暂停，点「继续下载」会接着下');
  }
  function startDlLoop() {
    if (dlT) return;
    dlT = setInterval(tickDl, DL_POLL_MS);
  }
  function stopDlLoopIfIdle() {
    var any = false;
    for (var id in st.dl) { if (own(st.dl, id) && st.dl[id].running) { any = true; break; } }
    if (!any && dlT) { clearInterval(dlT); dlT = 0; }
  }
  function tickDl() {
    var changed = false, finished = false;
    for (var id in st.dl) {
      if (!own(st.dl, id)) continue;
      var d = st.dl[id];
      if (!d.running) continue;
      var m = modelById(id);
      var o = bridge('llmDownloadPoll', [d.jobId]);
      if (o.missing) {
        d.running = false; d.error = NOBR; changed = true;
        toast(NOBR);
        continue;
      }
      if (o.ok === false) {
        d.running = false; d.error = o.error || '下载失败'; changed = true;
        continue;
      }
      if (o.total) d.total = num(o.total, d.total);
      if (o.bytes !== undefined && o.bytes !== null) d.bytes = num(o.bytes, d.bytes);
      if (o.done) {
        d.running = false; d.done = true; changed = true; finished = true;
        if (d.total) d.bytes = d.total;
      } else if (m) {
        paintDl(m);
      }
    }
    if (finished) { refreshModels(); toast('下载完成，可以载入了'); }
    if (changed) { stopDlLoopIfIdle(); render(); }
  }

  /* ---------------- 生成 ---------------- */
  function actSend() {
    if (st.gen) { toast('正在生成，先点停止'); return; }
    var prompt = String(st.draft || '').replace(/^\s+|\s+$/g, '');
    if (!prompt) { toast('先写点东西'); return; }
    var modelId = currentModelId();
    if (!modelId) {
      toast('先在「模型」页载入一个模型');
      st.tab = 'models';
      render();
      return;
    }
    if (!has('llmGenerate')) { toast(NOBR); return; }
    var payload = {
      prompt: prompt,
      maxTokens: st.maxTokens,
      temperature: st.temperature,
      threads: st.threads,
      stop: []
    };
    var o = bridge('llmGenerate', [modelId, JSON.stringify(payload)]);
    if (o.missing) { toast(NOBR); return; }
    if (o.ok === false || !o.jobId) { toast(o.error || '生成任务没起来'); return; }
    st.draft = '';
    st.msgs.push({ role: 'u', text: prompt });
    st.msgs.push({ role: 'a', text: '', wait: true });
    st.gen = { jobId: String(o.jobId), modelId: modelId, text: '', chars: prompt.length, t0: Date.now(), hint: false, hintT: 0 };
    armPrefillHint();
    st.scrollBottom = true;
    render();
    startGenLoop();
  }
  // 预填中间态：满 PREFILL_HINT_MS 还没出字，就把气泡换成「正在处理输入…（N 字）」。
  // 预填约 10 ms/字（实测 3915 字要 46 秒），没有这一行用户会以为界面卡死了。
  function armPrefillHint() {
    clearPrefillHint();
    var g = st.gen;
    if (!g) return;
    g.hintT = setTimeout(function () {
      var cur = st.gen;
      if (!cur || cur !== g || cur.text) { g.hintT = 0; return; }   // 已经出字 / 任务已换：这条提示作废
      cur.hint = true;
      cur.hintT = 0;
      paintStream();
    }, PREFILL_HINT_MS);
  }
  function clearPrefillHint() {
    var g = st.gen;
    if (g && g.hintT) { clearTimeout(g.hintT); g.hintT = 0; }
  }
  function startGenLoop() {
    if (genT) return;
    genT = setInterval(tickGen, GEN_POLL_MS);
  }
  function stopGenLoop() {
    if (genT) { clearInterval(genT); genT = 0; }
  }
  function lastMsg() {
    return st.msgs.length ? st.msgs[st.msgs.length - 1] : null;
  }
  function finishGen(ok, err, o) {
    stopGenLoop();
    clearPrefillHint();
    var g = st.gen, m = lastMsg();
    st.gen = null;
    if (m && m.role === 'a') {
      m.wait = false;
      m.text = g ? g.text : m.text;
      if (!ok) m.err = err || '生成失败';
      if (o) { m.ms = o.ms; m.tokens = o.tokens; }
    }
    st.scrollBottom = true;
    render();
    refreshInfo();
    renderStat();
  }
  function paintStream() {
    var g = st.gen;
    if (!g) return;
    var el = $('#llmStream', bodyEl);
    if (!el) {
      // 兜底：流式气泡不在页面上（人在模型页 / 消息区被别处重画过）。只重绘消息容器，
      // 绝不整页 render() —— 整页重建会把用户正按着的按钮换掉，点击直接丢（rev-layer 第 4 条）。
      if (st.tab === 'chat') {
        if (ptrDown && (Date.now() - ptrDownAt) < PTR_GUARD_MS) return;   // 按着的时候先不画，抬手后下一次 tick 再补
        var top = bodyEl.scrollTop;
        var snap = captureFocus(layer);
        renderChatBody();
        restoreFocus(layer, snap);
        if (st.scrollBottom) { bodyEl.scrollTop = bodyEl.scrollHeight || 999999; st.scrollBottom = false; }
        else bodyEl.scrollTop = top;
      }
      return;
    }
    el.textContent = g.text || genPlaceholder();
    el.className = 'llm-bub' + (g.text ? '' : ' llm-wait');
    var meta = $('#llmStreamMeta', bodyEl);
    if (meta) meta.textContent = g.text ? '生成中…' : (g.hint ? '预填中…' : '生成中…');
    bodyEl.scrollTop = bodyEl.scrollHeight || 999999;
  }
  function tickGen() {
    var g = st.gen;
    if (!g) { stopGenLoop(); return; }
    var o = bridge('llmPoll', [g.jobId]);
    if (o.missing) { finishGen(false, NOBR); return; }
    if (o.ok === false) { finishGen(false, o.error || '生成失败'); return; }
    var text = (o.text === null || o.text === undefined) ? '' : String(o.text);
    if (text) {
      if (!g.text) g.text = text;
      else if (text.indexOf(g.text) === 0) g.text = text;            // 累积式：原生返回全文
      else if (text !== g.text) g.text = g.text + text;              // 增量式：原生只返回新片段
    }
    if (o.done) {
      // 原生侧超 n_ctx 时把 prompt 静默截断，onDelta / onError 都不触发，pollJson 照样回 done。
      // done + 空文本 + 0 token = 静默空答：必须当错误渲染，否则气泡永远停在「思考中…」。
      var noTok = (o.tokens === undefined || o.tokens === null) ? true : (Number(o.tokens) === 0);
      if (!g.text && noTok && !o.cancelled && !o.stopHit) {
        finishGen(false, o.error || EMPTY_ERR, o);
        return;
      }
      finishGen(true, '', o);
      return;
    }
    paintStream();
  }
  function actStop() {
    var g = st.gen;
    if (!g) return;
    stopGenLoop();
    clearPrefillHint();
    var o = bridge('llmCancel', [g.jobId]);
    st.gen = null;
    var m = lastMsg();
    if (m && m.role === 'a') { m.wait = false; m.text = g.text; m.stopped = true; }
    st.scrollBottom = true;
    render();
    if (o.missing) toast(NOBR); else toast('已停止');
    refreshInfo();
    renderStat();
  }
  function clearChat() {
    if (st.gen) return;
    st.msgs = [];
    st.scrollBottom = true;
    render();
  }

  /* ---------------- 事件 ---------------- */
  function onClick(e) {
    var el = (e && e.target && e.target.closest) ? e.target.closest('[data-llm]') : null;
    if (!el || el.disabled) return;
    var spec = el.getAttribute('data-llm') || '';
    var i = spec.indexOf(':');
    var kind = i < 0 ? spec : spec.slice(0, i);
    var arg = i < 0 ? '' : spec.slice(i + 1);
    switch (kind) {
      case 'back': handleBack(); break;
      case 'refresh': refreshAll(); render(); toast('已刷新'); break;
      case 'use': if (w.Chat && w.Chat.useLocal(arg)) close(); break;
      case 'tab': st.tab = arg === 'chat' ? 'chat' : 'models'; render(); break;
      case 'init': actInit(arg); break;
      case 'unload': askUnload(); break;
      case 'dl': askDownload(arg); break;
      case 'dlcancel': cancelDownload(arg); break;
      case 'dlresume': startDownload(arg); break;
      case 'send': actSend(); break;
      case 'stop': actStop(); break;
      case 'clear': clearChat(); break;
      case 'cfyes':
        var f = st.cf;
        st.cf = null;
        renderCf();
        if (f && typeof f.onYes === 'function') f.onYes();
        break;
      case 'cfno': st.cf = null; renderCf(); break;
      default: break;
    }
  }
  function onInput(e) {
    var t = e && e.target;
    if (!t || t.id !== 'llmPrompt') return;
    st.draft = t.value || '';
  }
  function onChange(e) {
    var t = e && e.target;
    if (!t) return;
    var v;
    if (t.id === 'llmMaxTok') { v = Math.round(clamp(t.value, 16, 4096, st.maxTokens)); st.maxTokens = v; }
    else if (t.id === 'llmTemp') { v = clamp(t.value, 0, 2, st.temperature); st.temperature = v; }
    else if (t.id === 'llmThreads') { v = Math.round(clamp(t.value, 0, 16, st.threads)); st.threads = v; }
    else return;
    if (String(v) !== String(t.value)) t.value = String(v);   // change 已提交，夹紧后的值直接回写，不丢焦点
    saveSettings();
    syncFoot();                                     // 夹紧后的值回写到输入框（正在敲的那个框不碰）
  }

  /* ---------------- 对外 ---------------- */
  function open(opts) {
    ensure();
    clearTimeout(closeT);
    layer.classList.remove('out');
    layer.hidden = false;
    if (doc.body && doc.body.classList) doc.body.classList.add('llm-open');
    st.opened = true;
    st.tab = 'models';
    lastTab = st.tab;                               // 进层不算切页：整屏层自己已有进场，不再叠一层横向滑入
    staggerArmed = true;                            // 模型卡片按 stagger 进一次场
    refreshAll();
    render();
    syncLlmExt();
    resumeLoops();                                  // 关层时停掉的生成 / 下载轮询，接着跟
    return Llm;
  }
  function close() {
    if (!layer || !st.opened) return false;
    st.opened = false;
    // 收层必须把本层的定时器一并停掉：载入轮询（initT / initCallT）继续跑会让 loadingId 永久卡在
    // 「载入中…」，重开层时模型页只剩一个 disabled 按钮（rev-layer 第 3 条）。下载与生成按设计继续。
    stopLoops();
    st.loadingId = '';
    // 动效记账一并清掉：下次 open() 进场要重新播，不能拿上一轮「已经播过」把动画吞掉
    lastTab = ''; staggerArmed = true; loadSeenId = ''; dlSeen = {}; msgSeen = 0;
    if (staggerT) { clearTimeout(staggerT); staggerT = 0; }
    if (bodyEl) {
      bodyEl.classList.remove('llm-sw-fwd');
      bodyEl.classList.remove('llm-sw-back');
      bodyEl.classList.remove('llm-stagger');
    }
    // 确认卡跟着层一起收：层关了卡看不见也点不到，留在 st.cf 里会白白吃掉一次返回键（第 13 条）
    st.cf = null;
    // 确认卡 DOM 立刻摘掉：退场的 200ms 里它还盖在层上，抬手的点击会落到卡上
    if (cfWrap) { cfWrap.hidden = true; cfWrap.innerHTML = ''; }
    detachLlmExt('llm-cf', cfWrap);
    detachLlmExt('llm-layer', layer);
    layer.classList.add('out');
    if (doc.body && doc.body.classList) doc.body.classList.remove('llm-open');
    closeT = setTimeout(function () {
      layer.hidden = true;
      layer.classList.remove('out');
    }, 200);
    return true;
  }
  // 以 DOM 为准：退场动画的 200ms 里层还盖在页面上，仍算开着（app.js 的 anyLayerOpen 语义才对，第 22 条）
  function isOpen() { return !!(layer && !layer.hidden); }
  function handleBack() {
    if (!st.opened) return false;
    if (st.cf) { st.cf = null; renderCf(); return true; }
    if (st.tab === 'chat' && !st.gen) { st.tab = 'models'; render(); return true; }
    close();
    return true;
  }
  function state() {
    var dls = [];
    for (var id in st.dl) {
      if (!own(st.dl, id)) continue;
      var d = st.dl[id];
      dls.push({ id: id, jobId: d.jobId, running: d.running, done: d.done, paused: d.paused, bytes: d.bytes, total: d.total, error: d.error });
    }
    return {
      opened: st.opened,
      tab: st.tab,
      info: st.info ? JSON.parse(JSON.stringify(st.info)) : null,
      infoMissing: st.infoMissing,
      modelsMissing: st.modelsMissing,
      models: st.models.length,
      loadedId: currentModelId(),
      loadingId: st.loadingId,
      generating: !!st.gen,
      jobId: st.gen ? st.gen.jobId : '',
      messages: st.msgs.length,
      downloads: dls,
      confirming: !!st.cf,
      bridge: bridgeReady()
    };
  }
  function boot() {
    loadSettings();
  }
  function onResume() {
    if (!st.opened) return;
    refreshAll();
    render();
  }

  // AI 工作与下载页共享原生引擎。生成任务独立于下载页的开关和重绘。
  var workJob = null;
  function installed() {
    refreshModels();
    return st.models.filter(function (m) { return m.installed; });
  }
  function complete(id, messages, opt, onDelta) {
    opt = opt || {};
    if (workJob || st.gen) return Promise.resolve({ ok: false, error: '本地模型正在生成，请稍后再试' });
    var start = Date.now(), prompt = messages[messages.length - 1].content;
    var system = messages[0].role === 'system' ? messages[0].content + '\n\n' : '';
    var history = '';
    for (var i = messages.length - 2; i >= 0 && messages[i].role !== 'system'; i--) {
      var line = (messages[i].role === 'assistant' ? '助手' : '用户') + '：' + messages[i].content + '\n';
      if (history.length + line.length + system.length + prompt.length > 1500) break;
      history = line + history;
    }
    prompt = system + (history ? history + '用户：' : '') + prompt;
    var job = bridge('llmGenerate', [id, JSON.stringify({prompt: prompt, maxTokens: opt.maxTokens || st.maxTokens,
      temperature: opt.temperature == null ? st.temperature : opt.temperature, threads: st.threads, stop: []})]);
    if (job.ok === false || !job.jobId) return Promise.resolve({ok: false, error: job.error || NOBR});
    return new Promise(function (resolve) {
      var text = '', first = 0, timer;
      function finish(result) {
        clearTimeout(timer);
        workJob = null;
        resolve(result);
      }
      function cancel(error) {
        bridge('llmCancel', [String(job.jobId)]);
        finish({ok: false, error: error || '已停止生成'});
      }
      function poll() {
        var o = bridge('llmPoll', [String(job.jobId)]);
        if (o.missing || o.ok === false || o.cancelled || o.error) return finish({ok:false, error:o.error || '本地生成已中止'});
        if (o.text && o.text !== text) {
          if (!first) first = Date.now() - start;
          if (onDelta) onDelta(o.text.slice(text.length));
          text = o.text;
        }
        if (o.done) return finish({ok: !!text, text:text, ms:Date.now()-start, ttftMs:first, error:text ? '' : EMPTY_ERR,
          prompt:prompt, tokens:o.tokens});
        if (Date.now() - start > (opt.timeoutMs || 300000)) return cancel('本地生成超时，请缩短输入后重试');
        timer = setTimeout(poll, 110);
      }
      workJob = {cancel:cancel};
      poll();
    });
  }

  var Llm = {
    installed: installed,
    complete: complete,
    cancelWork: function () { if (workJob) workJob.cancel(); },
    boot: boot,
    open: open,
    close: close,
    isOpen: isOpen,
    handleBack: handleBack,
    state: state,
    refresh: function () { refreshAll(); render(); return Llm; },
    send: actSend,
    stop: actStop,
    load: actInit,
    unload: askUnload,
    download: startDownload,
    cancelDownload: cancelDownload,
    clear: clearChat,
    _st: st,
    _bridge: bridge,
    _has: has
  };
  w.Llm = Llm;

  // 返回键：BackDispatcher 按优先级调度（llm=700），层没开返回 false 继续下落
  if (w.BackDispatcher) w.BackDispatcher.register('llm', function () {
    return !!(st.opened && handleBack());
  }, 700);
  var prevResume = w.__onResume;
  w.__onResume = function () {
    if (prevResume) { try { prevResume.apply(w, arguments); } catch (e) {} }
    try { onResume(); } catch (e2) {}
  };

  boot();
})(window);
