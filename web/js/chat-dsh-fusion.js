(function (w, d) {
  'use strict';
  // DSH 深度融合层：把本机 DSH 引擎（工具/文件/终端/子代理）直接接进灵搭助手对话。
  // 不开独立 DSH 页面、不开独立 Web 控制台；会话就是灵搭会话，气泡/卡片/弹层全用灵搭原生组件。

  var PREF_KEY = 'lingda.dsh.enginePref';
  var LAST_MODEL_KEY = 'lingda.dsh.lastModel';
  var DEFAULT_MODEL_KEY = 'lingda.dsh.defaultModel';
  var conn = { wanted: false, connecting: null, lastError: '', progress: 0, phaseText: '', pollTimer: null };
  var rts = {};                    // dshSessionId -> runtime {eventsBySeq, cursor, drafts, draftOrder, running, following, modelSel, proj}
  var localByLingda = {};          // lingdaSession.id -> {pending:[{reqId,text,at,chain}], errs:[{text,at}]}
  var approvals = {};              // eventId -> card
  var answeredApprovals = new Set(); // 重连可能重放已应答的 waterfall UUID
  var questions = {};              // eventId -> card
  var questionTimers = {};
  var cardTimer = null, cardsDirty = false;
  var catalogCache = null, catalogAt = 0, catalogReq = null;
  var autoImportTried = false;
  var activeTerm = null;           // {id, outEl, statusEl, sheetHandle}
  var activeFiles = null;
  // 本机 DSH 执行权限预设（PRoot 无沙箱后端）：dshSessionId -> 'read-only' | 'workspace-write' | 'danger-full-access'
  var permCache = {};
  var permFailed = {};             // key -> 最近一次读取失败（避免子页反复重拉）
  var permFailedAt = {};          // key -> 最近一次读取失败时间戳（冷却 5s 后允许下次打开/刷新自动重试）
  var permFetching = {};           // dshSessionId -> 进行中的 session/list Promise（并发复用）
  var removedSids = {};            // 已本地删除的 DSH 会话墓碑：阻止在途 follow 事件/重连回调把 runtime 复活

  function H() {
    return (w.Chat && w.Chat._internal && w.Chat._internal.dshHost) || null;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function uuid() {
    try {
      if (w.crypto && w.crypto.getRandomValues) {
        var b = new Uint8Array(16);
        w.crypto.getRandomValues(b);
        b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
        var hex = [], i;
        for (i = 0; i < 16; i++) hex.push((b[i] < 16 ? '0' : '') + b[i].toString(16));
        return hex[0] + hex[1] + hex[2] + hex[3] + '-' + hex[4] + hex[5] + '-' + hex[6] + hex[7] + '-' + hex[8] + hex[9] + '-' + hex[10] + hex[11] + hex[12] + hex[13] + hex[14] + hex[15];
      }
    } catch (e) {}
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 3 | 8)).toString(16);
    });
  }
  function lsGet(k) { try { return w.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) w.localStorage.setItem(k, ''); else w.localStorage.setItem(k, String(v)); } catch (e) {} }
  function parseRouteModel(raw) {
    if (!raw) return null;
    try {
      var d = JSON.parse(raw);
      if (d && typeof d.provider === 'string' && d.provider && typeof d.model === 'string' && d.model) return { provider: d.provider, model: d.model };
    } catch (e) {}
    return null;
  }
  function importedBaseDefault() {
    var raw = lsGet('lingda.dsh.imported');
    if (!raw) return null;
    try {
      var m = JSON.parse(raw);
      if (!m || typeof m !== 'object') return null;
      var pick = (m.chat_api && m.chat_api.route && m.chat_api.defaultModel) ? m.chat_api : null;
      if (!pick) {
        var keys = Object.keys(m);
        for (var i = 0; i < keys.length; i++) {
          var ent = m[keys[i]];
          if (ent && ent.route && ent.defaultModel) { pick = ent; break; }
        }
      }
      if (pick) return { provider: String(pick.route), model: String(pick.defaultModel) };
    } catch (e) {}
    return null;
  }
  function captureBaseDefault(cat) {
    if (lsGet(DEFAULT_MODEL_KEY)) return;
    var base = importedBaseDefault() || (cat && cat.default && cat.default.provider && cat.default.model ? { provider: String(cat.default.provider), model: String(cat.default.model) } : null);
    if (base) lsSet(DEFAULT_MODEL_KEY, JSON.stringify(base));
  }
  function readBaseDefaultModel() {
    var saved = parseRouteModel(lsGet(DEFAULT_MODEL_KEY));
    if (saved) return saved;
    var imp = importedBaseDefault();
    if (imp) { lsSet(DEFAULT_MODEL_KEY, JSON.stringify(imp)); return imp; }
    return null;
  }
  function preferred() { return lsGet(PREF_KEY) === '1'; }
  function lastModel() { return parseRouteModel(lsGet(LAST_MODEL_KEY)); }
  function setPreferred(on) { lsSet(PREF_KEY, on ? '1' : '0'); }
  function timeoutFor(op) {
    if (op === 'dsh_connect') return 600000;
    if (op === 'dsh_import_service' || op === 'dsh_set_api_key' || op === 'dsh_safe_delete') return 120000;
    if (op === 'dsh_rpc') return 90000;
    if (op === 'dsh_state') return 8000;
    return 30000;
  }
  function req(op, args, ms) {
    if (typeof w.workRequest !== 'function') return Promise.reject(new Error('当前环境未接入本机 DSH 引擎'));
    return w.workRequest(op, args || {}, ms || timeoutFor(op));
  }
  function rpc(method, args) {
    var ms = method === 'commands/execute' ? 130000 : 90000;
    return req('dsh_rpc', { method: method, args: args || {} }, ms).then(function (v) {
      if (v && v.ok === false && (v.error || v.message)) {
        var m = (v.error && (v.error.message || v.error.code)) || v.message || '操作失败';
        throw new Error(String(m));
      }
      return v;
    });
  }
  function partsText(parts) {
    if (!Array.isArray(parts)) return '';
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (typeof p === 'string') out.push(p);
      else if (p && p.type === 'text' && typeof p.text === 'string') out.push(p.text);
    }
    return out.join('\n');
  }
  function reasonText(parts) {
    if (!Array.isArray(parts)) return '';
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] && parts[i].type === 'reasoning' && parts[i].text) out.push(parts[i].text);
    }
    return out.join('\n');
  }
  function getRt(dshId) {
    if (!rts[dshId]) {
      rts[dshId] = {
        dshId: dshId, eventsBySeq: {}, cursor: -1, drafts: {}, draftOrder: [],
        running: false, following: false, followTries: 0, modelSel: null, proj: null,
        followTimer: null, paintTimer: null, lastSeqSeen: -1,
        // 真机排查用：最近处理事件环形缓冲（最多 30 条）、最近一次 turn/end error 文本、本轮开始时刻
        recent: [], recentKeys: {}, lastError: '', lastErrorRaw: '', maxSeq: -1, turnStartAt: 0
      };
    }
    return rts[dshId];
  }
  function localOf(lid) {
    if (!localByLingda[lid]) localByLingda[lid] = { pending: [], errs: [] };
    return localByLingda[lid];
  }

  // ---------- 引擎连接与 Linux 初始化进度 ----------
  function startProgPoll() {
    stopProgPoll();
    conn.pollTimer = w.setInterval(function () {
      req('dsh_state', {}, 8000).then(function (st) {
        if (!st || !conn.connecting) return;
        if (st.progress != null && !isNaN(+st.progress)) {
          var p = +st.progress;
          conn.progress = p <= 1 ? Math.round(p * 100) : Math.round(p);
        }
        if (st.installPhase) conn.phaseText = String(st.installPhase);
        updateStatusLine();
      }, function () {});
    }, 1500);
  }
  function stopProgPoll() { if (conn.pollTimer) { w.clearInterval(conn.pollTimer); conn.pollTimer = null; } }
  function ensureConnected() {
    if (conn.connecting) return conn.connecting;
    conn.wanted = true;
    conn.lastError = '';
    conn.connecting = req('dsh_state', {}, 8000).then(function (st) {
      if (st && st.connected) return st;
      conn.phaseText = '正在启动本机 DSH 引擎';
      updateStatusLine();
      startProgPoll();
      return req('dsh_connect', {}, 600000);
    }).then(function (r) {
      conn.connecting = null;
      conn.phaseText = '';
      conn.progress = 0;
      conn.lastError = '';
      stopProgPoll();
      renderCards();
      maybeAutoImport();
      warmCatalog(true);
      return r;
    }, function (e) {
      conn.connecting = null;
      conn.phaseText = '';
      conn.lastError = (e && e.message) ? e.message : '本机 DSH 启动失败';
      stopProgPoll();
      renderCards();
      throw e;
    });
    return conn.connecting;
  }
  function connectEngine(notify) {
    ensureConnected().then(function () {
      if (notify) H() && H().toast('本机 DSH 引擎已就绪');
    }, function (e) {
      H() && H().toast('本机 DSH：' + ((e && e.message) || '启动未完成'));
    });
  }

  // ---------- 灵搭 API 服务自动导入（key 留在原生加密库） ----------
  function candidateServices() {
    var out = [], seen = {};
    var cfg = (w.Chat && w.Chat._internal && w.Chat._internal.cfg) || {};
    var list = Array.isArray(cfg.apiServices) ? cfg.apiServices : [];
    var hasSec = function (id) {
      try { return !!(w.Native && w.Native.hasSecret && w.Native.hasSecret(id)); } catch (e) { return false; }
    };
    var i;
    for (i = 0; i < list.length; i++) {
      var s = list[i];
      if (!s || !s.id || seen[s.id] || !s.base || !/^https?:\/\//.test(s.base)) continue;
      if (!hasSec(s.id)) continue;
      seen[s.id] = true;
      var label = String(s.label || s.provider || s.id);
      if (s.id !== 'chat_api' && label === s.base.split('/')[2]) label += ' · 接口 ' + (i + 1);
      out.push({ id: String(s.id), base: String(s.base), label: label });
    }
    var cb = cfg.baseUrl || '';
    if (hasSec('chat_api') && /^https?:\/\//.test(cb) && !seen.chat_api) {
      out.unshift({ id: 'chat_api', base: cb, label: String(cfg.providerLabel || '当前对话 API') });
      seen.chat_api = true;
    }
    return out;
  }
  function doImportService(svc) {
    var args = { serviceId: svc.id, base: svc.base };
    // 原生桥默认按域名首段派生路由和密钥引用。同站点的独立接口必须各用自己的稳定 ID。
    // 旧 chat_api 保留原路由，兼容已保存的会话。
    if (/^svc_[a-z0-9]+_[a-z0-9]+$/.test(svc.id)) {
      args.route = 'lingda-' + svc.id.replace(/_/g, '-');
      args.displayName = svc.label;
    }
    return req('dsh_import_service', args, 120000).then(function (r) {
      if (r && r.route) {
        var linked = {};
        try { linked = JSON.parse(lsGet('lingda.dsh.imported') || '{}') || {}; } catch (_) {}
        linked[svc.id] = { route: r.route, defaultModel: r.defaultModel, modelCount: r.modelCount, ts: Date.now() };
        lsSet('lingda.dsh.imported', JSON.stringify(linked));
      }
      // 打开弹层时可能已有一次目录拉取。等它结束后再取新目录，否则列表要关掉重开才更新。
      return Promise.resolve(catalogReq).catch(function () {}).then(function () {
        catalogCache = null;
        return loadCatalog(true);
      }).then(function () {
        var box = d.getElementById('chDshCat');
        if (box && box.parentNode) fillModelsSub(box.parentNode);
        return r;
      });
    });
  }
  function maybeAutoImport() {
    if (autoImportTried) return;
    autoImportTried = true;
    loadCatalog(true).then(function (cat) {
      if (cat && cat.routableProviders && cat.routableProviders.length) return;
      var cands = candidateServices();
      if (!cands.length) return;
      doImportService(cands[0]).then(function (r) {
        var n = r && r.modelCount ? r.modelCount : 0;
        H() && H().toast('已自动接入灵搭模型接口' + (n ? '（' + n + ' 个模型）' : ''));
      }).catch(function () {});
    }).catch(function () {});
  }
  function openImportSheet() {
    if (!w.LayerStack || !w.LayerStack.sheet) return;
    var cands = candidateServices();
    var bodyHtml = '<div class="ch-dimp"><p class="wk-hint">把灵搭里已配置好的模型接口导入本机 DSH，密钥由系统直接传递、不经过页面。</p>' +
      (cands.length ? '<div class="ch-dimp-list">' + cands.map(function (c, i) {
        return '<button type="button" class="ch-drow" data-dimp="' + i + '"><span class="ch-drow-t"><b>' + esc(c.label) + '</b><small>' + esc(c.base) + '</small></span><span class="ch-drow-go">导入 ›</span></button>';
      }).join('') + '</div>' : '<p class="wk-hint">还没有已保存密钥的模型接口，可先到「API 设置」添加。</p>') +
      '<p class="ch-dimp-msg" role="status"></p></div>';
    w.LayerStack.sheet({
      title: '导入灵搭模型接口',
      html: bodyHtml,
      onMount: function (shell) {
        shell.addEventListener('click', function (e) {
          var b = e.target && e.target.closest ? e.target.closest('[data-dimp]') : null;
          if (!b) return;
          var c = cands[+b.getAttribute('data-dimp')];
          if (!c || b.disabled) return;
          var msg = shell.querySelector('.ch-dimp-msg');
          var all = shell.querySelectorAll('[data-dimp]');
          for (var i = 0; i < all.length; i++) all[i].disabled = true;
          b.querySelector('.ch-drow-go').textContent = '导入中…';
          doImportService(c).then(function (r) {
            var n = r && r.modelCount ? r.modelCount : 0;
            b.querySelector('.ch-drow-go').textContent = '已导入';
            if (msg) msg.textContent = '已导入「' + c.label + '」，共 ' + n + ' 个可用模型。';
            H() && H().toast('已导入 ' + n + ' 个模型到本机 DSH');
          }, function (err) {
            b.querySelector('.ch-drow-go').textContent = '重试 ›';
            if (msg) msg.textContent = '导入失败：' + ((err && err.message) || '请检查接口地址与密钥');
          }).then(function () {
            for (var j = 0; j < all.length; j++) all[j].disabled = false;
          });
        });
      }
    });
  }

  // ---------- 模型目录与选择 ----------
  function loadCatalog(force) {
    if (catalogReq) return catalogReq;
    if (!force && catalogCache && Date.now() - catalogAt < 60000) return Promise.resolve(catalogCache);
    catalogReq = rpc('session/modelCatalog', {}).then(function (cat) {
      catalogReq = null;
      if (cat && typeof cat === 'object') {
        catalogCache = cat; catalogAt = Date.now();
        captureBaseDefault(cat);
        // 目录就绪后立即同步当前 DSH 会话顶栏模型名（例如从「默认模型」变为目录里的具体模型）
        try {
          var hc = H();
          if (hc && typeof hc.syncHeader === 'function' && typeof hc.cur === 'function') {
            var sc = hc.cur();
            if (sc && sc.engine === 'dsh') hc.syncHeader();
          }
        } catch (eCat) {}
      }
      return catalogCache || { groups: [] };
    }, function (e) {
      catalogReq = null;
      throw e;
    });
    return catalogReq;
  }
  function warmCatalog(force) { loadCatalog(force).catch(function () {}); }
  function findModelName(provider, model) {
    if (!catalogCache || !catalogCache.groups) return '';
    for (var i = 0; i < catalogCache.groups.length; i++) {
      var g = catalogCache.groups[i];
      if (!g.models) continue;
      for (var j = 0; j < g.models.length; j++) {
        var m = g.models[j];
        if (g.id === provider && m.id === model) return m.name || m.id;
      }
    }
    return '';
  }
  // Freeze the provider and model for a phone turn. Never use the human-readable picker label as a model ID.
  function phoneSelection(s) {
    var rt = s.dshSessionId && rts[s.dshSessionId];
    var pick = s.dshModel || (rt && rt.modelSel) || (catalogCache && catalogCache.default) || readBaseDefaultModel();
    return pick && pick.model && pick.provider ? { provider: pick.provider, model: pick.model } : {provider:'', model:''};
  }
  function phoneRoute(s, serviceFor) {
    var selected = phoneSelection(s), sid = s.dshSessionId || '', stopped = false, active = '', mode = '';
    var direct = selected.provider && serviceFor(selected.provider, selected.model);
    var id = JSON.stringify(['dsh', s.id, selected.provider, selected.model, direct && direct.id]);
    function current() {
      if (stopped || !H() || H().cur() !== s || s.engine !== 'dsh' || switching(s) || isBusy(s)) return false;
      if (sid && sid !== s.dshSessionId) return false;
      var value = phoneSelection(s);
      return (!selected.provider || (selected.provider === value.provider && selected.model === value.model)) &&
        (mode !== 'direct' || !!(direct && direct.current()));
    }
    function stop() {
      stopped = true;
      if (active) req('dsh_phone_cancel', { requestId: active }, 8000).catch(function () {});
      active = '';
    }
    function stale() { return {ok:false, error:'DSH 会话、模型或授权已变化，已停止手机操作。'}; }
    async function complete(messages, opt) {
      if (!current()) return stale();
      // The tool-only auxiliary transport never reads the DSH transcript or executes a tool.
      // An explicitly vision-enabled import uses its own bound endpoint for this entire turn.
      if (!mode && direct && direct.vision) mode = 'direct';
      if (mode !== 'direct') {
        try {
          sid = await ensureSessionDsh(s);
          if (!current()) return stale();
          if (!selected.provider) selected = phoneSelection(s);
          active = uuid();
          var result = await req('dsh_phone_complete', {requestId:active,sessionId:sid,
            provider:selected.provider, model:selected.model, messages:messages,tools:opt.tools||[],maxTokens:2048},120000);
          active = '';
          if (!current()) return stale();
          if (!result || result.unsupported !== true || mode || !direct) {
            mode = 'engine';
            return result || {ok:false,error:'DSH 没有返回操作方案。'};
          }
          // Only an explicit pre-dispatch capability miss may fall back. Never replay a submitted request.
          mode = 'direct';
        } catch (_) {
          if (active) stop();
          return {ok:false,error:'DSH 手机工具请求未完成，未自动重发。请检查本机引擎和模型线路。'};
        }
      }
      if (!direct || !direct.current() || !current()) return stale();
      var reply = await direct.completeMessages(messages,opt);
      return current() ? reply : stale();
    }
    return { dsh:true,id:id,model:selected.model || modelLabel(s),baseUrl:direct && direct.baseUrl,
      vision:!!(direct && direct.vision),current:current,recheck:function(){return Promise.resolve(current());},
      completeMessages:complete,stop:stop };
  }

  function modelLabel(s) {
    s = s || (H() && H().cur());
    if (s && s.dshModel && s.dshModel.model) return findModelName(s.dshModel.provider, s.dshModel.model) || s.dshModel.model;
    var rt = s && s.dshSessionId ? rts[s.dshSessionId] : null;
    if (rt && rt.modelSel && rt.modelSel.model) return findModelName(rt.modelSel.provider, rt.modelSel.model) || rt.modelSel.model;
    var bd = readBaseDefaultModel();
    if (bd && bd.model) return bd.model;
    if (catalogCache && catalogCache.default && catalogCache.default.model) return catalogCache.default.model;
    return '默认模型';
  }
  // ---------- 错误人性化格式化（ES5，稳健无异常） ----------
  // 把原始错误（可能是一整坨 JSON / 网关长串）归一为友好短句；rawFull 保留去首尾空白后的原文（最长 1500 字符）。
  function dshStripQuotes(s) {
    s = String(s == null ? '' : s).replace(/^\s+|\s+$/g, '');
    var n = s.length;
    if (n >= 2) {
      var a = s.charAt(0), b = s.charAt(n - 1);
      if ((a === '"' && b === '"') || (a === '\'' && b === '\'')) s = s.slice(1, n - 1);
    }
    return s;
  }
  function dshDecodeJsonStr(s) {
    try { return String(JSON.parse('"' + String(s) + '"')); } catch (e) {}
    return String(s == null ? '' : s).replace(/\\"/g, '"').replace(/\\\\/g, '\\').replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\r/g, '\r');
  }
  function dshExtractErrObj(text) {
    // 返回 {obj, sub}；obj 为可解析的 JSON 对象（可能为 null），sub 为第一个 { 到最后一个 } 的子串
    var a = text.indexOf('{'), b = text.lastIndexOf('}');
    if (a < 0 || b <= a) return { obj: null, sub: '' };
    var sub = text.slice(a, b + 1);
    var obj = null;
    try { var o = JSON.parse(sub); if (o && typeof o === 'object') obj = o; } catch (e) {}
    return { obj: obj, sub: sub };
  }
  function dshUnwrapMsg(msg, depth) {
    if (depth > 3) return msg;
    var t = dshStripQuotes(String(msg == null ? '' : msg).replace(/^\s+|\s+$/g, ''));
    if (t.length > 2 && t.charAt(0) === '{' && t.lastIndexOf('}') > 0) {
      var r = dshExtractErrObj(t);
      if (r.obj) {
        if (typeof r.obj.message === 'string') return dshUnwrapMsg(r.obj.message, depth + 1);
        if (r.obj.message && typeof r.obj.message === 'object' && typeof r.obj.message.text === 'string') return dshUnwrapMsg(r.obj.message.text, depth + 1);
      }
      if (r.sub) {
        var mm = /"message"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(r.sub);
        if (mm) return dshUnwrapMsg(dshDecodeJsonStr(mm[1]), depth + 1);
      }
    }
    return t;
  }
  function formatDshError(rawInput, codeHint) {
    var GENERIC = '本机 DSH 模型请求失败：请检查模型服务与 API Key 配置，或点「查看详情」排查。';
    var raw = '';
    try {
      if (rawInput == null) raw = '';
      else if (typeof rawInput === 'string') raw = rawInput;
      else if (typeof rawInput === 'object') { try { raw = JSON.stringify(rawInput); } catch (e0) { raw = String(rawInput); } }
      else raw = String(rawInput);
      raw = raw.replace(/^\s+|\s+$/g, '');
      var rawFull = raw.length > 1500 ? raw.slice(0, 1500) + '…' : raw;
      if (!raw) return { err: GENERIC, rawFull: '' };
      // 1) 提取内层 message 与 code
      var msg = '', jsonCode = '';
      var ex = dshExtractErrObj(raw);
      if (ex.obj) {
        if (typeof ex.obj.message === 'string') msg = ex.obj.message;
        else if (ex.obj.message && typeof ex.obj.message === 'object') {
          if (typeof ex.obj.message.text === 'string') msg = ex.obj.message.text;
          else if (typeof ex.obj.message.message === 'string') msg = ex.obj.message.message;
        }
        if (typeof ex.obj.code === 'string' || typeof ex.obj.code === 'number') jsonCode = String(ex.obj.code);
        if (!msg) {
          var mm = /"message"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(ex.sub);
          if (mm) msg = dshDecodeJsonStr(mm[1]);
        }
        if (!jsonCode) {
          var mc = /"code"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(ex.sub);
          if (mc) jsonCode = dshDecodeJsonStr(mc[1]);
        }
      } else if (ex.sub) {
        // JSON.parse 失败（如网关在 JSON 后又拼了尾巴/截断）：退回正则提取 message/code，并解码转义
        var mm2 = /"message"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(ex.sub);
        var mc2 = /"code"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(ex.sub);
        if (mm2) msg = dshDecodeJsonStr(mm2[1]); else msg = raw;
        if (mc2) jsonCode = dshDecodeJsonStr(mc2[1]);
      } else {
        // 不是 JSON 对象：原文本身就是可读消息（短中文提示直接保留）
        msg = raw;
      }
      msg = dshUnwrapMsg(msg, 0);
      var hint = '';
      if (codeHint != null && String(codeHint) !== '') hint = String(codeHint).replace(/^\s+|\s+$/g, '');
      var codeTxt = hint || jsonCode || '';
      // 2) HTTP 状态码：原文开头（兼容 HTTP 402 写法）
      var httpCode = '';
      var mh = /^\s*(?:HTTP\s+)?([1-5]\d\d)\b/i.exec(raw);
      if (mh) httpCode = mh[1];
      else if (/^[1-5]\d\d$/.test(codeTxt)) httpCode = codeTxt;
      // 3) 分类 haystack（大小写不敏感）
      var hay = (rawFull + ' ' + msg + ' ' + codeTxt + ' ' + jsonCode).toLowerCase();
      var err = '';
      if (httpCode === '402' || /insufficient_balance|billing_?reason|first_recharge_required|first api wallet recharge/.test(hay)) {
        err = H().billingError(hay);
      } else if (httpCode === '401' || hay.indexOf('invalid_api_key') >= 0 || hay.indexOf('invalid authentication') >= 0 || hay.indexOf('unauthorized') >= 0 || hay.indexOf('authentication_error') >= 0) {
        err = '模型接口鉴权失败（401）：请检查 DSH 模型密钥是否正确或已过期。';
      } else if (httpCode === '403' || hay.indexOf('forbidden') >= 0 || hay.indexOf('permission_denied') >= 0 || hay.indexOf('access denied') >= 0) {
        err = '模型接口拒绝访问（403）：当前账号或模型未开通权限。';
      } else if (httpCode === '429' || hay.indexOf('rate_limit') >= 0 || hay.indexOf('too many requests') >= 0 || hay.indexOf('频繁') >= 0) {
        err = '请求过于频繁（429）：触发模型接口限流，请稍后重试。';
      } else if ((hay.indexOf('timeout') >= 0 || hay.indexOf('timed out') >= 0 || hay.indexOf('超时') >= 0) && hay.indexOf('最大输出长度') < 0 && !/max[_\s-]?tokens?/.test(hay)) {
        err = '模型请求超时：网络较慢或接口未响应，请稍后点重发。';
      } else if (hay.indexOf('network') >= 0 || hay.indexOf('fetch failed') >= 0 || hay.indexOf('connection refused') >= 0 || hay.indexOf('econnreset') >= 0 || hay.indexOf('socket') >= 0 || hay.indexOf('dns') >= 0) {
        err = '网络连接异常：请检查网络连接或模型接口地址是否可达。';
      } else {
        // 5xx：优先原文开头的 HTTP 状态码；否则在原文中找独立的三位 5xx 状态码（如 stream broken 502）
        if (!httpCode) {
          var m5 = /(?:^|[^\d])(5[0-4]\d)(?:[^\d]|$)/.exec(raw);
          if (m5) httpCode = m5[1];
        }
        if (/^5\d\d$/.test(httpCode)) {
          err = '模型服务暂时不可用（' + httpCode + '）：请稍后重试或切换模型。';
        } else {
          var cleanMsg = dshStripQuotes(String(msg == null ? '' : msg).replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, ''));
          if (cleanMsg && cleanMsg.length <= 120 && cleanMsg.indexOf('{"') < 0 && cleanMsg.indexOf('":{"') < 0) {
            err = cleanMsg;
            if (codeTxt && cleanMsg.toLowerCase().indexOf(codeTxt.toLowerCase()) < 0) err += '（' + codeTxt + '）';
          } else {
            err = GENERIC;
          }
        }
      }
      return { err: err, rawFull: rawFull };
    } catch (e) {
      var safeRaw = '';
      try { safeRaw = raw.length > 1500 ? raw.slice(0, 1500) + '…' : raw; } catch (e1) {}
      return { err: GENERIC, rawFull: safeRaw };
    }
  }
  function dshPickerValue(s) {
    s = s || (H() && H().cur());
    if (!s || s.engine !== 'dsh') return '';
    if (s.dshModel && s.dshModel.provider && s.dshModel.model) {
      return '__dsh__' + encodeURIComponent(s.dshModel.provider) + '/' + encodeURIComponent(s.dshModel.model);
    }
    return '__dsh__default__';
  }
  function pickerItems() {
    var items = [{ value: '__dsh__default__', label: '本机 DSH 默认模型', sub: '本机 Agent · 使用引擎默认模型', group: '本机 DSH 引擎', badge: 'Agent' }];
    if (catalogCache && Array.isArray(catalogCache.groups)) {
      for (var i = 0; i < catalogCache.groups.length; i++) {
        var g = catalogCache.groups[i];
        if (!g || !Array.isArray(g.models)) continue;
        var gn = g.name || g.id || '模型';
        for (var j = 0; j < g.models.length; j++) {
          var m = g.models[j];
          if (!m || !m.id) continue;
          items.push({
            value: '__dsh__' + encodeURIComponent(String(g.id)) + '/' + encodeURIComponent(String(m.id)),
            label: m.name || m.id,
            sub: gn,
            group: '本机 DSH · ' + gn,
            badge: m.id === (catalogCache.default && catalogCache.default.model) && g.id === (catalogCache.default && catalogCache.default.provider) ? '默认' : ''
          });
        }
      }
    }
    return items;
  }
  // 切换和发送按当前会话的点击顺序执行。Promise 只放内存，不写入 chat.json。
  function enqueue(s, job) {
    var loc = localOf(s.id);
    var task = (loc.tail || Promise.resolve()).then(function () {
      if (loc.removed) throw new Error('会话已删除');
      return job();
    });
    loc.tail = task.catch(function () {});
    return task;
  }
  function applyModel(sid, target) {
    return rpc('session/selectModel', { request: { sessionId: sid, provider: target.provider, model: target.model } }).then(function (res) {
      var value = res && (res.value || res);
      var pick = value && value.selected;
      var accepted = pick && pick.provider && pick.model ? pick : target;
      var result = { provider: accepted.provider, model: accepted.model };
      if (removedSids[sid]) throw new Error('会话已删除');
      var rt = getRt(sid);
      if (rt.running) rt.queueNext = true;
      rt.modelSel = result;
      return result;
    });
  }
  function switching(s) {
    var loc = s && localByLingda[s.id];
    return !!(loc && loc.selection);
  }
  function selectDshModel(provider, model) {
    var h = H();
    if (!h) return;
    var s = h.ensureCur(), loc = localOf(s.id);
    var target = provider && model ? { provider: provider, model: model } : null;
    var ticket = { failed: false };
    loc.selection = ticket;
    if (s.engine !== 'dsh') loc.entering = true;
    s.engine = 'dsh';
    h.syncHeader();
    function done(msg) {
      if (loc.selection !== ticket || loc.removed) return;
      loc.selection = null;
      h.save();
      if (h.cur() === s) { h.render(); h.toast(msg); }
    }
    return enqueue(s, function () {
      return ensureSessionDsh(s, true).then(function (sid) {
        // 引擎会改写全局默认。用首次导入时记录的基准来恢复默认。
        return (catalogCache ? Promise.resolve() : loadCatalog(false).catch(function () {})).then(function () {
          var choice = target || readBaseDefaultModel() || (catalogCache && catalogCache.default);
          if (!choice || !choice.provider || !choice.model) throw new Error('未找到默认模型，请先导入模型服务');
          if (loc.removed || s.engine !== 'dsh') throw new Error('已离开本机 DSH');
          return applyModel(sid, choice);
        });
      }).then(function (accepted) {
        if (loc.removed || s.engine !== 'dsh') return;
        loc.entering = false;
        s.dshModel = target ? accepted : null;
        if (h.cur() === s) {
          setPreferred(true);
          lsSet(LAST_MODEL_KEY, target ? JSON.stringify(accepted) : '');
        }
        done(target ? 'DSH 模型已切换为 ' + (findModelName(accepted.provider, accepted.model) || accepted.model) : '已恢复本机 DSH 默认模型');
      });
    }).catch(function (e) {
      ticket.failed = true;
      if (loc.entering && loc.selection === ticket) { s.engine = ''; loc.entering = false; }
      done('切换 DSH 模型未完成：' + ((e && e.message) || ''));
    });
  }
  function pickModelValue(pv) {
    if (!pv) { selectDshModel('', ''); return; }
    var s = String(pv), idx = s.indexOf('/');
    if (idx < 0) { selectDshModel('', ''); return; }
    try { selectDshModel(decodeURIComponent(s.slice(0, idx)), decodeURIComponent(s.slice(idx + 1))); }
    catch (e) { selectDshModel('', ''); }
  }
  function leave(s) {
    if (s) s.engine = '';
    setPreferred(false);
    renderCards();
  }
  // ---------- 会话生命周期：本地会话删除 → 清理远端 DSH 会话（best-effort，绝不抛错/不阻塞本地删除） ----------
  function archiveDshSession(sid) {
    return rpc('workspace/archiveSession', { request: { sessionId: sid, stopActivity: true } });
  }
  function forgetDshSession(sid, lid) {
    removedSids[sid] = true;
    var rt = rts[sid];
    if (rt) {
      try { if (rt.followTimer) { w.clearTimeout(rt.followTimer); rt.followTimer = null; } } catch (e0) {}
      if (rt.paintTimer) { w.clearTimeout(rt.paintTimer); rt.paintTimer = null; }
      rt.following = false;
      rt.running = false;
      try { delete rts[sid]; } catch (e1) { rts[sid] = null; }
    }
    if (lid != null) { try { delete localByLingda[lid]; } catch (e2) { localByLingda[lid] = null; } }
    try { delete permCache[sid]; delete permFailed[sid]; delete permFailedAt[sid]; delete permFetching[sid]; } catch (e3) {}
    Object.keys(approvals).forEach(function (id) {
      if (approvals[id].sessionId === sid) delete approvals[id];
    });
    try {
      if (typeof w.workRequest !== 'function') return;
      // 1) 幂等取消 mux follow 流（未 follow 也安全）；尾部吞错
      try { req('dsh_unfollow', { sessionId: sid }, 15000).catch(function () {}); } catch (e4) {}
      // 2) 远端安全删除；reject 或未 ok 时回退归档；全链路吞错，保证零未处理 rejection
      try {
        req('dsh_safe_delete', { sessionId: sid }, 35000).then(function (res) {
          if (res && res.ok) return null;
          return archiveDshSession(sid);
        }, function () {
          return archiveDshSession(sid);
        }).catch(function () {});
      } catch (e5) {}
    } catch (e6) {}
  }
  // 由 chat.js removeSessions() 在本地保存成功后的统一清理点调用；只按 list 里被删元素的 dshSessionId 清理，不碰其它会话（含新 cur()）
  function onSessionsRemoved(list) {
    try {
      if (!list || typeof list.length !== 'number') return;
      for (var i = 0; i < list.length; i++) {
        var s = list[i];
        if (!s) continue;
        var loc = localByLingda[s.id];
        if (loc) { loc.removed = true; delete localByLingda[s.id]; }
        if (!s.dshSessionId) continue;
        try { forgetDshSession(String(s.dshSessionId), s.id); } catch (e) {}
      }
    } catch (e0) {}
  }

  // ---------- 执行权限预设（本机 DSH）：查询 / 切换 / 文案 ----------
  var PERM_PRESETS = { 'read-only': 1, 'workspace-write': 1, 'danger-full-access': 1 };
  function isPermPreset(pv) { return typeof pv === 'string' && hasOwn(PERM_PRESETS, pv); }
  function presetLabel(pv) {
    if (pv === 'read-only') return '只读';
    if (pv === 'workspace-write') return '工作区写入';
    if (pv === 'danger-full-access') return '完整权限';
    return pv ? String(pv) : '未确认';
  }
  function permHint(pv) {
    if (pv === 'danger-full-access') return 'Full · 本机终端直接执行，文件读写不再逐次询问。仅对本会话生效，点此可收回。';
    if (pv === 'read-only') return '本会话只读。写入或扩大权限时需要另行批准。';
    return '安卓无系统沙箱，终端可能每次都要申请提权。可为本会话选择完整权限（Full）。';
  }
  function permOfList(value, sid) {
    var items = (value && Array.isArray(value.items)) ? value.items : value;
    if (!Array.isArray(items)) return null;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || String(it.sessionId) !== String(sid)) continue;
      var vals = it.projections && it.projections.values;
      var pv = vals && vals.permissions && vals.permissions.currentValue;
      return isPermPreset(pv) ? pv : null;
    }
    return null;
  }
  function permFailKey(s, sid) { return sid || ('@' + String((s && s.id) || '')); }
  function recordPermission(sid, pv) {
    if (isPermPreset(pv)) {
      permCache[sid] = pv;
      delete permFailed[sid];
      delete permFailedAt[sid];
    } else {
      delete permCache[sid];
      permFailed[sid] = true;
      permFailedAt[sid] = Date.now();
    }
  }
  function readPermission(sid, verify) {
    if (!verify && permFetching[sid]) return permFetching[sid];
    function fromList() {
      return rpc('session/list', { _request: {} }).then(function (value) {
        return permOfList(value, sid);
      }, function () { return null; });
    }
    // 切换后优先直读该会话。较早的列表请求即使晚到，也不能覆盖新结果。
    var first = verify ? fetchPermFromProjections(sid) : fromList();
    var p = first.then(function (pv) {
      return pv || (verify ? fromList() : fetchPermFromProjections(sid));
    }).then(function (pv) {
      if (permFetching[sid] !== p) return permCache[sid] || null;
      delete permFetching[sid];
      if (removedSids[sid]) return null;
      recordPermission(sid, pv);
      return pv;
    });
    permFetching[sid] = p;
    return p;
  }
  // 读取会话当前权限预设：永远 resolve（合法预设字符串或 null），绝不 reject
  function fetchPermissionPreset(s) {
    if (!s) return Promise.resolve(null);
    var ensure;
    if (!s.dshSessionId) {
      ensure = ensureSessionDsh(s).then(function (id) { return id ? String(id) : ''; }, function () { return ''; });
    } else {
      ensure = Promise.resolve(String(s.dshSessionId));
    }
    return ensure.then(function (sid) {
      if (!sid) {
        var fk = permFailKey(s, '');
        if (!isPermPreset(permCache[fk])) { permFailed[fk] = true; permFailedAt[fk] = Date.now(); }
        return null;
      }
      if (removedSids[sid] || s.dshSessionId !== sid) return null;
      var loc = localByLingda[s.id];
      if (loc && loc.permission) return loc.permission.done.then(function () { return permCache[sid] || null; });
      return readPermission(sid, false);
    }).then(function (v) { return v || null; }, function () { return null; });
  }
  function fetchPermFromProjections(sid) {
    var timer = null;
    var timeout = new Promise(function (resolve) {
      timer = w.setTimeout(function () { resolve(null); }, 2500);
    });
    var query = rpc('session/projections', { request: { sessionId: String(sid) } }).then(function (v) {
      var box = v && (v.values || (v.projections && v.projections.values));
      var pv = box && box.permissions && box.permissions.currentValue;
      return isPermPreset(pv) ? pv : null;
    }, function () { return null; });
    return Promise.race([query, timeout]).then(function (pv) {
      if (timer) { w.clearTimeout(timer); timer = null; }
      return pv || null;
    }, function () {
      if (timer) { w.clearTimeout(timer); timer = null; }
      return null;
    });
  }
  // 与模型切换和发送共用会话队列。授权只属于点击时的会话。
  function setPermissionPreset(s, preset, stillPending) {
    var h = H();
    if (!isPermPreset(preset)) {
      if (h) h.toast('不支持的权限预设');
      return Promise.resolve(false);
    }
    if (!s || !h || s.engine !== 'dsh' || h.cur() !== s) {
      if (h) h.toast('当前对话已切换，请重新选择权限');
      return Promise.resolve(false);
    }
    var loc = localOf(s.id), ticket = { failed: false }, original = s.dshSessionId;
    loc.permission = ticket;
    ticket.done = enqueue(s, function () {
      return ensureSessionDsh(s).then(function (sid) {
        if (!sid || s.dshSessionId !== sid || (original && original !== sid) || loc.removed ||
            s.engine !== 'dsh' || h.cur() !== s || (stillPending && !stillPending())) {
          throw new Error('对话或审批请求已变更');
        }
        delete permFetching[sid];
        return rpc('commands/execute', { agentId: sid, line: '/permission ' + preset, submittedAttachments: [] }).then(function (r) {
          var res = r && (r.result || r);
          if (!res || res.kind !== 'success') throw new Error((res && res.text) || 'DSH 未确认切换');
          if (loc.removed || s.dshSessionId !== sid) throw new Error('会话已变更');
          return readPermission(sid, true);
        }).then(function (actual) {
          if (actual !== preset) throw new Error('引擎返回的当前权限为' + presetLabel(actual));
        });
      }).then(function () {
        if (loc.removed) return false;
        if (h.cur() === s) h.toast('已切换执行权限：' + presetLabel(preset));
        return true;
      }).catch(function (err) {
        ticket.failed = true;
        if (!loc.removed && h.cur() === s) h.toast('切换执行权限失败：' + (err.message || '请稍后重试'));
        return false;
      });
    }).catch(function () { ticket.failed = true; return false; }).then(function (ok) {
      if (loc.permission === ticket) delete loc.permission;
      refreshPermBox();
      return ok;
    });
    refreshPermBox();
    return ticket.done;
  }
  function refreshPermBox() {
    var nodes = d.querySelectorAll('#chDshPermBox, #wkDshPermBox');
    for (var i = 0; i < nodes.length; i++) { try { renderPermBox(nodes[i]); } catch (e) {} }
  }
  function renderPermBox(node) {
    if (!node || !node.isConnected) return;
    var h = H();
    var s = h ? h.cur() : null;
    if (!s || s.engine !== 'dsh') {
      if (node.parentNode) node.parentNode.removeChild(node);
      return;
    }
    var sid = s.dshSessionId ? String(s.dshSessionId) : '';
    var pv = (sid && isPermPreset(permCache[sid])) ? permCache[sid] : '';
    var fk = permFailKey(s, sid);
    if (permFailed[fk] && Date.now() - (permFailedAt[fk] || 0) >= 5000) delete permFailed[fk];
    var failed = !!permFailed[fk];
    var pending = localByLingda[s.id] && localByLingda[s.id].permission;
    var reading = !pending && !pv && !failed;
    var label = pending ? '正在切换…' : (reading ? '正在读取…' : presetLabel(pv));
    var hint = pending ? '正在与本机引擎核对权限' : pv ? permHint(pv) : (failed ? '暂时无法确认当前权限，点此可手动切换' : '正在读取当前会话的权限预设…');
    node.innerHTML = node.id==='wkDshPermBox'?
      '<button type="button" class="wk-option ch-dperm-btn" data-chf-perm="open"'+(pending?' disabled':'')+'><span>DSH 执行权限</span><b>当前：'+esc(label)+'</b>'+w.LingdaIcon('arrow')+'</button>':
      '<div class="ch-dperm-title">DSH 执行权限 · 本会话</div>' +
      '<button type="button" class="wk-option ch-dperm-btn" data-chf-perm="open"' + (pending ? ' disabled' : '') + '><span>当前：<b>' + esc(label) + '</b><small>' + esc(hint) + '</small></span><b class="ch-dperm-go" aria-hidden="true">›</b></button>';
    var btn = node.querySelector('[data-chf-perm="open"]');
    if (btn) btn.onclick = function (ev) {
      if (ev && ev.preventDefault) ev.preventDefault();
      if (ev && ev.stopPropagation) ev.stopPropagation();
      openPermPicker(s);
    };
    if (reading) {
      fetchPermissionPreset(s).then(function () { refreshPermBox(); }, function () { refreshPermBox(); });
    }
  }
  function openPermPicker(s) {
    if (!s) return;
    if (!w.LayerStack || typeof w.LayerStack.picker !== 'function') return;
    var sid = s.dshSessionId ? String(s.dshSessionId) : '';
    var curPv = (sid && isPermPreset(permCache[sid])) ? permCache[sid] : '';
    w.LayerStack.picker({
      title: '执行权限（本机 DSH）',
      value: curPv,
      items: [
        { value: 'workspace-write', label: '工作区写入', sub: '默认。超出工作区时询问，部分安卓设备的终端需逐次提权。' },
        { value: 'danger-full-access', label: '完整权限', sub: 'Full · 本会话关闭 DSH 沙箱。可直接运行命令、读写或删除可访问的文件，不再逐次询问。不含手机助手授权。' },
        { value: 'read-only', label: '只读', sub: '只读访问，写入需要另行批准。' }
      ],
      onPick: function (pv) {
        if (!pv) return;
        if (sid && s.dshSessionId !== sid) return;
        setPermissionPreset(s, pv);
      }
    });
  }

  function fillModelsSub(subEl) {
    if (!subEl) return;
    var box = subEl.querySelector('#chDshCat');
    if (!box) return;
    var searchInput = subEl.querySelector('#chModelSearch');
    // DSH 模型搜索过滤：与 chat.js 的 input.oninput（只重绘本机/云端）互不覆盖，按按钮可见文本大小写不敏感匹配
    function applyDshFilter() {
      var q = searchInput ? String(searchInput.value || '').trim().toLowerCase() : '';
      var btns = box.querySelectorAll('[data-chpick="dshModel"]');
      for (var i = 0; i < btns.length; i++) {
        var btn = btns[i];
        if (q && String(btn.textContent || '').toLowerCase().indexOf(q) < 0) btn.hidden = true;
        else btn.hidden = false;
      }
    }
    function paint() {
      var items = pickerItems().slice(1);
      var source = subEl.querySelector('#chDshSource');
      var curS = H().cur();
      if (source && curS && curS.dshModel) {
        var active = dshPickerValue(curS);
        var chosen = items.find(function (it) { return it.value === active; });
        source.textContent = '当前接口 · ' + (chosen ? chosen.sub : curS.dshModel.provider);
      }
      box.innerHTML = items.map(function (it) {
        var raw = it.value.slice(7), idx = raw.indexOf('/');
        var prov = '', mod = '';
        try { prov = decodeURIComponent(raw.slice(0, idx)); mod = decodeURIComponent(raw.slice(idx + 1)); } catch (e) {}
        var encVal = encodeURIComponent(prov) + '/' + encodeURIComponent(mod);
        var on = curS && curS.engine === 'dsh' && curS.dshModel && curS.dshModel.provider === prov && curS.dshModel.model === mod;
        return '<button class="wk-option' + (on ? ' selected' : '') + '" type="button" data-chpick="dshModel" data-chpv="' + esc(encVal) + '"><span>' + esc(it.label) + '<small>' + esc(it.sub) + '</small></span>' + (on ? '<b class="wk-checked">✓</b>' : '') + '</button>';
      }).join('');
      // 目录异步到达重绘后，沿用当前搜索词继续过滤
      applyDshFilter();
    }
    paint();
    // 首次目录拉取失败（常见于冷启动引擎刚启动）时延迟 1.5s 补拉一次；成功或已缓存时立即绘制
    var catP = loadCatalog(false).catch(function () {
      return new Promise(function (resolve) { w.setTimeout(resolve, 1500); }).then(function () { return loadCatalog(true); });
    }).catch(function () { return null; });
    catP.then(function () { if (box.isConnected) paint(); }, function () {});
    // 只挂 addEventListener 并在节点上打标记，同一 input 重复调用 fillModelsSub 不会叠加监听
    if (searchInput && !searchInput.__dshFilterBound) {
      searchInput.__dshFilterBound = true;
      searchInput.addEventListener('input', applyDshFilter);
    }
    // 执行权限行：插在「使用本机 DSH 默认模型」按钮之后、DSH 模型目录 #chDshCat 之前（仅本机 DSH 会话显示；幂等复用同一节点，不会被 box.innerHTML 覆盖；已存在但位置不对时也挪到 box 前面）
    var permNode = subEl.querySelector('#chDshPermBox');
    if (!permNode) {
      permNode = d.createElement('div');
      permNode.id = 'chDshPermBox';
      permNode.className = 'ch-dperm';
    }
    if (permNode.nextSibling !== box && box.parentNode) box.parentNode.insertBefore(permNode, box);
    renderPermBox(permNode);
    applyDshFilter();
  }

  // ---------- 启用 / 会话绑定 / 事件流 ----------
  function ensureSessionDsh(s, selecting) {
    if (!s) return Promise.reject(new Error('没有当前对话'));
    var loc = localOf(s.id);
    if (loc.binding) return loc.binding;
    var last = selecting ? null : (hasOwn(s, 'dshModel') ? s.dshModel : lastModel());
    loc.binding = ensureConnected().then(function () {
      if (loc.removed) throw new Error('会话已删除');
      if (s.dshSessionId) return s.dshSessionId;
      return rpc('session/create', { request: {} }).then(function (res) {
        var id = res && (res.sessionId || res.id);
        if (!id) throw new Error('创建本机会话失败');
        var sid = String(id);
        if (loc.removed) { archiveDshSession(sid).catch(function () {}); throw new Error('会话已删除'); }
        delete removedSids[sid];
        // 恢复上次的线路失败时，不能留下已绑定默认线路的空会话供下次直接发送。
        var ready = last ? applyModel(sid, last) : Promise.resolve(null);
        return ready.then(function (accepted) {
          if (loc.removed) throw new Error('会话已删除');
          if (accepted) s.dshModel = accepted;
          s.dshSessionId = sid;
          return sid;
        }).catch(function (err) {
          delete rts[sid];
          archiveDshSession(sid).catch(function () {});
          throw err;
        });
      });
    }).then(function (id) {
      followSession(id);
      H() && H().save();
      return id;
    });
    function clear() { loc.binding = null; }
    loc.binding.then(clear, clear);
    return loc.binding;
  }
  function followSession(dshId) {
    if (!dshId || hasOwn(removedSids, dshId)) return;
    var rt = getRt(dshId);
    if (rt.following || rt.followPending) return;
    rt.followPending = true;
    return req('dsh_follow', { sessionId: dshId, maxMessages: 80 }, 40000).then(function () {
      rt.followPending = false;
      rt.following = true;
      rt.followTries = 0;
    }, function () {
      rt.followPending = false;
      scheduleRefollow(dshId);
    });
  }
  function scheduleRefollow(dshId) {
    if (hasOwn(removedSids, dshId)) return;
    var rt = getRt(dshId);
    if (rt.followTimer) return;
    if (rt.followTries >= 5) return;
    rt.followTimer = w.setTimeout(function () {
      rt.followTimer = null;
      rt.followTries++;
      rt.following = false;
      ensureConnected().then(function () { return followSession(dshId); }, function () { scheduleRefollow(dshId); });
    }, 2000);
  }
  function enableForCurrent(silent) {
    var h = H();
    if (!h) return Promise.resolve();
    if (w.Chat._internal.isBusy()) {
      h.toast('请在模型列表选择本机 DSH，本轮结束后会自动切换');
      return Promise.resolve();
    }
    return enable(h.ensureCur(), silent).catch(function () { return null; });
  }
  function enable(s, silent) {
    var h = H();
    if (!h) return Promise.reject(new Error('对话未就绪'));
    if (typeof w.workRequest !== 'function') {
      if (!silent) h.toast('当前安装包未包含本机 DSH 引擎');
      return Promise.reject(new Error('未接入本机 DSH 引擎'));
    }
    var had = s.engine === 'dsh';
    s.engine = 'dsh';
    setPreferred(true);
    return ensureSessionDsh(s).then(function (id) {
      rebuild(s);
      h.save();
      h.render();
      if (!had && !silent) h.toast('已开启本机 DSH · 直接交代任务即可读写文件与执行命令');
      return id;
    }).catch(function (e) {
      if (!had) { s.engine = ''; setPreferred(false); }
      h.toast('本机 DSH：' + ((e && e.message) || '暂不可用'));
      h.save();
      h.render();
      throw e;
    });
  }

  // 本地乐观用户消息：只统计仍“在途”的项。轮次已结束（turn/end）但 durable user/message 尚未回显的乐观项
  // 会被标记 stalled：气泡继续保留（不丢用户输入），但不再让发送按钮停在停止态/继续显示等待动画。
  function activePending(loc) {
    if (!loc || !loc.pending.length) return false;
    for (var i = 0; i < loc.pending.length; i++) if (!loc.pending[i].stalled) return true;
    return false;
  }
  function isBusy(s) {
    if (!s || s.engine !== 'dsh') return false;
    var loc = localByLingda[s.id];
    if (activePending(loc)) return true;
    var rt = s.dshSessionId ? rts[s.dshSessionId] : null;
    return !!(rt && rt.running);
  }
  function isWaiting(s) {
    if (!s || s.engine !== 'dsh') return false;
    // 最新一条已经是 assistant 气泡（正文/工具卡/已定稿草稿）时，不再让 chat.js 追加孤立的 typing 空壳；
    // 只有最新一条是普通用户消息、正在等首个 DSH 回复气泡出现时才返回 true。
    var lastMsg = (s.msgs && s.msgs.length) ? s.msgs[s.msgs.length - 1] : null;
    if (lastMsg && lastMsg.role === 'assistant') return false;
    var loc = localByLingda[s.id];
    if (activePending(loc)) return true;
    return !!(s.dshSessionId && rts[s.dshSessionId] && rts[s.dshSessionId].running);
  }

  // ---------- 从 durable 事件 + 实时草稿重建灵搭消息列表 ----------
  // DSH 的 inputTokens 只含未缓存输入。工具调用前后可能有多个 step，灵搭按气泡合计。
  function addStepUsage(msg, usage) {
    if (!usage) return;
    function tokens(n) { return typeof n === 'number' && isFinite(n) && n > 0 ? n : 0; }
    var read = tokens(usage.cacheReadTokens), write = tokens(usage.cacheWriteTokens);
    var input = tokens(usage.inputTokens) + read + write, output = tokens(usage.outputTokens);
    var total = tokens(usage.totalTokens) || input + output;
    if (!total) return;
    if (!msg.use) msg.use = { inTok: 0, outTok: 0, cr: 0, cw: 0, total: 0 };
    msg.use.inTok += input;
    msg.use.outTok += output;
    msg.use.cr += read;
    msg.use.cw += write;
    msg.use.total += total;
  }
  function rebuild(s) {
    if (!s || s.engine !== 'dsh') return;
    delete s._dshReadyChain;
    var rt = s.dshSessionId ? rts[s.dshSessionId] : null;
    var events = [];
    if (rt) {
      for (var k in rt.eventsBySeq) if (hasOwn(rt.eventsBySeq, k)) events.push(rt.eventsBySeq[k]);
      events.sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
    }
    var loc = localOf(s.id);
    // 旧版本重启时可能只保存了乐观气泡。先保留原文，等引擎回放确认，绝不自动重发。
    if (!loc.recovered) {
      loc.recovered = true;
      (s.msgs || []).forEach(function (m) {
        if (m.role !== 'user' || (!m.dshOptimistic && !m.dshUnconfirmed)) return;
        loc.pending.push({ reqId: m.dshRequestId || '', text: m.content, at: m.at,
          seqAt: typeof m.dshSeq === 'number' ? m.dshSeq : -1, stalled: true });
      });
    }
    var toolCallSeen = {};
    var i, ev, d;
    for (i = 0; i < events.length; i++) {
      if (events[i].type === 'tool/call') {
        var dc0 = events[i].data || {};
        var cid = dc0.callId || (dc0.call && dc0.call.id) || dc0.id;
        if (cid) toolCallSeen[cid] = true;
      }
    }
    var out = [], toolMap = {}, curTurn = null, running = false, titleFromDsh = '';
    // 只按事件顺序推断历史模型，不能用当前顶栏所选的下一轮模型给旧消息计价。
    var selectedModel = '', turnModel = '';
    var turnHasText = false, turnHasTools = false;
    function ensureTurn(e) {
      if (!curTurn) {
        curTurn = {
          role: 'assistant', content: '', reason: '', at: (e && e.time) || Date.now(),
          model: turnModel, provider: '本机 DSH', providerId: 'dsh', dshMirror: true,
          streaming: false, dshTools: [], dshTurn: (e && e.data && e.data.turn != null) ? e.data.turn : null
        };
        if (e && typeof e.seq === 'number') curTurn.dshSeq = e.seq;
        out.push(curTurn);
      }
      return curTurn;
    }
    function draftToolsOf(dr) {
      var tools = [];
      for (var ti0 = 0; ti0 < dr.toolOrder.length; ti0++) {
        var did0 = dr.toolOrder[ti0], dto0 = dr.tools[did0];
        if (!dto0) continue;
        var tct0 = toolMap[did0] || { id: did0, name: dto0.name || 'tool', args: dto0.args || '', status: 'running', output: '' };
        toolMap[did0] = tct0;
        tools.push(tct0);
      }
      return tools;
    }
    function pushAsst(text, at, errText, seq) {
      var mm = { role: 'assistant', content: text || '', reason: '', at: at || Date.now(), model: turnModel, provider: '本机 DSH', providerId: 'dsh', dshMirror: true, streaming: false, dshTools: [] };
      if (errText) mm.err = errText;
      if (typeof seq === 'number') mm.dshSeq = seq;
      out.push(mm);
      return mm;
    }
    for (i = 0; i < events.length; i++) {
      ev = events[i]; d = ev.data || {};
      var ty = ev.type;
      // 真机排查：把每个被 rebuild 处理的事件记入 rt.recent（最多 30 条，同 seq+type 只记一次）
      var umR = null, srcR = null, recSub = '';
      if (ty === 'user/message') {
        umR = (d.message && typeof d.message === 'object') ? d.message : d;
        srcR = (umR && umR.source) || (d && d.source) || {};
        recSub = srcR.kind || '';
      } else if (ty === 'turn/end') {
        recSub = (d.reason && typeof d.reason === 'object') ? (d.reason.kind || '') : '';
      }
      if (rt) {
        if (typeof ev.seq === 'number' && ev.seq > rt.maxSeq) rt.maxSeq = ev.seq;
        if (!rt.recentKeys) rt.recentKeys = {};
        if (!rt.recent) rt.recent = [];
        var rkey = String(ev.seq) + '|' + String(ty);
        if (!hasOwn(rt.recentKeys, rkey)) {
          rt.recentKeys[rkey] = true;
          rt.recent.push({ seq: ev.seq, type: ty, sub: recSub });
          while (rt.recent.length > 30) rt.recent.shift();
        }
      }
      if (ty === 'turn/start') {
        turnModel = ev.lingdaModel || selectedModel;
        running = true; curTurn = null; turnHasText = false; turnHasTools = false;
      } else if (ty === 'turn/end') {
        var rsn = (d.reason && typeof d.reason === 'object') ? d.reason : {};
        var rkind = rsn.kind || '';
        running = false;
        if (rt) rt.running = false;
        if (curTurn) curTurn.streaming = false;
        var endedTurn = curTurn;
        curTurn = null;
        var endSeq = (typeof ev.seq === 'number') ? ev.seq : null;
        var endAt = ev.time || Date.now();
        // 1) 定稿该 turn 未完结的实时草稿：已流出的正文不因 turn/end 丢失（旧逻辑按 dr.turn===d.turn 直接删除草稿，
        //    在服务端没有补发 durable assistant/message 时整段流式文本会消失）。有正文/思考/工具的草稿物化为非流式气泡；
        //    空草稿（仅 start 帧）清理；同 turn/step 的 durable 若稍后到达，仍按原规则去重。
        if (rt) {
          var dropKeys = [];
          for (var dk2 in rt.drafts) if (hasOwn(rt.drafts, dk2)) {
            var dr2 = rt.drafts[dk2];
            if (!dr2) continue;
            // 已被本 turn/end 物化过的草稿：rebuild 是幂等的（同一批事件反复重建必须得到同一份 msgs），
            // 因此归属本次 turn/end（endedSeq===ev.seq）的已物化草稿在每次重建时都要重新产出同一条非流式气泡；
            // 属于更早轮次的已物化草稿保持静默；若后续 durable assistant/message 到达，上面的去重会删掉草稿，改由 durable 渲染。
            if (dr2.consumed && dr2.endedSeq !== ev.seq) continue;
            // 无 turn 标记的松散草稿（无 start 帧的紧凑分片）只能归属“草稿诞生之后”到达的 turn/end；重放更早的历史 turn/end 时不得误物化
            if (!dr2.consumed && typeof ev.seq === 'number' && typeof dr2.createdAtSeq === 'number' && ev.seq <= dr2.createdAtSeq) continue;
            var sameTurn2 = (d.turn != null && dr2.turn != null && dr2.turn === d.turn);
            var looseDr = (dr2.turn == null);
            if (!sameTurn2 && !looseDr) continue;
            var drHasTxt = !!((dr2.text && dr2.text.length) || (dr2.reasoning && dr2.reasoning.length));
            var drHasTools = !!(dr2.toolOrder && dr2.toolOrder.length);
            if (!dr2.consumed) {
              if (!drHasTxt && !drHasTools) { dropKeys.push(dk2); continue; }
              if (looseDr && endedTurn && endedTurn.content && dr2.text && endedTurn.content.indexOf(dr2.text) >= 0) { dropKeys.push(dk2); continue; }
              if (!dr2.final) { dr2.final = true; dr2.endedAt = Date.now(); }
              dr2.consumed = true;
              dr2.endedSeq = ev.seq;
            }
            // 工具调用后的最后一段正文可能先于正式消息到达。沿用本轮气泡和用量，
            // 避免冷启动先显示独立草稿，等快照返回后才合成一条回复。
            if (endedTurn && endedTurn.dshTools.length && !endedTurn.content && dr2.text && !drHasTools) {
              endedTurn.content = dr2.text;
              if (dr2.reasoning) endedTurn.reason += (endedTurn.reason ? '\n\n' : '') + dr2.reasoning;
              turnHasText = true;
              continue;
            }
            var dm2 = {
              role: 'assistant', content: dr2.text || '', reason: dr2.reasoning || '', at: dr2.endedAt,
              model: turnModel, provider: '本机 DSH', providerId: 'dsh', dshMirror: true,
              streaming: false, dshTools: draftToolsOf(dr2), dshTurn: (dr2.turn != null ? dr2.turn : null)
            };
            if (endSeq != null) dm2.dshSeq = endSeq;
            out.push(dm2);
            if (dr2.text || dr2.reasoning) turnHasText = true;
            if (dr2.toolOrder && dr2.toolOrder.length) turnHasTools = true;
          }
          for (var dki = 0; dki < dropKeys.length; dki++) {
            delete rt.drafts[dropKeys[dki]];
            var ix2 = rt.draftOrder.indexOf(dropKeys[dki]); if (ix2 >= 0) rt.draftOrder.splice(ix2, 1);
          }
        }
        // 2) 按 reason.kind 产出可见结果（错误单独一条 err 气泡，紧跟已保留的部分助手文本之后）
        if (rkind === 'error') {
          var eobj = (rsn.error && typeof rsn.error === 'object') ? rsn.error : {};
          var failObj = (eobj.failure && typeof eobj.failure === 'object') ? eobj.failure : null;
          var emsg = '';
          if (typeof rsn.error === 'string' && rsn.error) emsg = rsn.error;
          else emsg = (failObj && (failObj.message || failObj.code)) || (typeof eobj.failure === 'string' ? eobj.failure : '') || eobj.message || eobj.code || rsn.message || '';
          if (!emsg) emsg = '本机 DSH 模型请求失败，请检查模型服务与 API Key 配置';
          var codeTxt = (failObj && failObj.code) || eobj.code || '';
          if (codeTxt && emsg.indexOf(String(codeTxt)) < 0) emsg += '（' + codeTxt + '）';
          var errFmt = formatDshError(emsg, codeTxt);
          if (rt) { rt.lastError = errFmt.err; rt.lastErrorRaw = errFmt.rawFull; }
          var errMsgObj = pushAsst('', endAt, errFmt.err, endSeq);
          errMsgObj.dshErrRaw = errFmt.rawFull;
        } else if (rkind === 'blocked') {
          if (!turnHasText) pushAsst('本次请求被模型服务拦截（blocked）', endAt, '', endSeq);
        } else if (rkind === 'max-tokens') {
          if (!turnHasText && !turnHasTools) pushAsst('回复已达到最大输出长度上限。', endAt, '', endSeq);
        }
        // aborted / interrupted / completed / forked / 未识别 kind：仅收尾停流式，不产红色错误气泡
      } else if (ty === 'user/message') {
        var um = umR;
        var src = srcR;
        // 文本提取：兼容 d.message 包裹与扁平两种形态，content/text 均可为字符串或 parts 数组
        var rawC = (um && um.content != null) ? um.content : ((d && d.content != null) ? d.content : null);
        var utxt = '';
        if (typeof rawC === 'string') utxt = rawC;
        else if (Array.isArray(rawC)) utxt = partsText(rawC);
        if (!utxt) {
          if (um && typeof um.text === 'string' && um.text) utxt = um.text;
          else if (d && typeof d.text === 'string' && d.text) utxt = d.text;
        }
        // 只有真实用户输入 / 目标 / 带 rpcId 的消息才渲染为用户气泡；runtime-context、working-directory、plugin、
        // user-question-reply 等内部注入一律跳过：不 push out、不消费 loc.pending、不重置 curTurn。
        var renderable = !src.kind || src.kind === 'user' || src.kind === 'goal' || !!src.rpcId;
        if (!renderable) continue;
        var matchedIdx = -1, j;
        var rpcId = src.rpcId || (d && d.source && d.source.rpcId) || '';
        if (rpcId) {
          for (j = 0; j < loc.pending.length; j++) if (loc.pending[j].reqId === rpcId) { matchedIdx = j; break; }
        }
        if (matchedIdx < 0 && utxt) {
          for (j = 0; j < loc.pending.length; j++) {
            var candidate = loc.pending[j];
            if (candidate.text !== utxt || candidate.seqAt >= ev.seq) continue;
            if (rpcId && candidate.reqId && rpcId !== candidate.reqId) continue;
            matchedIdx = j;
            break;
          }
        }
        if (matchedIdx >= 0) loc.pending.splice(matchedIdx, 1);
        if (utxt) {
          if (src.kind === 'goal') utxt = '【目标】' + utxt;
          var umsg = { role: 'user', content: utxt, at: ev.time || Date.now(), dshMirror: true };
          if (typeof ev.seq === 'number') umsg.dshSeq = ev.seq;
          out.push(umsg);
        }
        curTurn = null;
      } else if (ty === 'assistant/message') {
        // 兼容 durable 两种形态：{ message:{ role, content, model?, usage? } } 包裹 与 扁平 { role, content, model?, usage? }
        var am = (d.message && typeof d.message === 'object') ? d.message : d;
        var parts = am.content;
        if (!Array.isArray(parts)) parts = (typeof am.content === 'string' && am.content) ? [{ type: 'text', text: am.content }] : [];
        var txt = partsText(parts), rea = reasonText(parts);
        var amTurn = (d.turn != null) ? d.turn : (am.turn != null ? am.turn : null);
        var amStep = (d.step != null) ? d.step : (am.step != null ? am.step : null);
        var extraTools = [];
        for (var p = 0; p < parts.length; p++) {
          var pt = parts[p];
          if (pt && pt.type === 'tool-call' && pt.id && !toolCallSeen[pt.id] && !toolMap[pt.id]) {
            var pa0 = pt.arguments != null ? pt.arguments : (pt.args != null ? pt.args : (pt.input != null ? pt.input : ''));
            if (typeof pa0 !== 'string') { try { pa0 = JSON.stringify(pa0); } catch (e0) { pa0 = String(pa0 || ''); } }
            var tc0 = { id: String(pt.id), name: pt.name || 'tool', args: pa0, status: 'done', output: '' };
            toolMap[pt.id] = tc0; extraTools.push(tc0);
          }
        }
        // durable 到达清除同 turn/step 且 startedAfterSeq < ev.seq 的实时草稿
        if (rt) {
          for (var dk in rt.drafts) if (hasOwn(rt.drafts, dk)) {
            var dr0 = rt.drafts[dk];
            if (dr0 && dr0.turn === amTurn && dr0.step === amStep && dr0.startedAfterSeq < ev.seq) {
              delete rt.drafts[dk];
              var idx0 = rt.draftOrder.indexOf(dk); if (idx0 >= 0) rt.draftOrder.splice(idx0, 1);
            }
          }
        }
        var m1 = ensureTurn(ev);
        if (m1.dshTurn == null) m1.dshTurn = amTurn;
        if (txt) { m1.content += (m1.content ? '\n\n' : '') + txt; turnHasText = true; }
        if (rea) m1.reason += (m1.reason ? '\n\n' : '') + rea;
        for (var et = 0; et < extraTools.length; et++) m1.dshTools.push(extraTools[et]);
        if (extraTools.length) turnHasTools = true;
        m1.streaming = false;
        var amModel = (am.source && am.source.model) || am.model || d.model || '';
        if (amModel && typeof amModel === 'object') amModel = amModel.id || amModel.name || '';
        if (amModel) turnModel = m1.model = String(amModel);
        addStepUsage(m1, d.usage || am.usage);
      } else if (ty === 'tool/call') {
        var callObj = (d.call && typeof d.call === 'object') ? d.call : {};
        var idc = String(d.callId || callObj.id || d.id || ('tc-' + i));
        var tname = d.name || d.toolName || callObj.name || 'tool';
        var araw = d.arguments != null ? d.arguments : (d.args != null ? d.args : (d.argumentsJson != null ? d.argumentsJson : (callObj.arguments != null ? callObj.arguments : '')));
        if (typeof araw !== 'string') { try { araw = JSON.stringify(araw, null, 2); } catch (ea) { araw = String(araw || ''); } }
        var tc1 = toolMap[idc] || { id: idc, name: tname, args: '', status: 'running', output: '' };
        tc1.name = tname || tc1.name;
        if (araw) tc1.args = String(araw);
        tc1.status = tc1.status === 'ok' || tc1.status === 'err' ? tc1.status : 'running';
        toolMap[idc] = tc1;
        var mt1 = ensureTurn(ev);
        var already = false;
        for (var a1 = 0; a1 < mt1.dshTools.length; a1++) if (mt1.dshTools[a1].id === idc) { mt1.dshTools[a1] = tc1; already = true; }
        if (!already) mt1.dshTools.push(tc1);
        turnHasTools = true;
      } else if (ty === 'tool/result') {
        var rm = d.message || {};
        var idr = String(d.toolCallId || d.callId || rm.toolCallId || (d.call && d.call.id) || ('tr-' + i));
        var tc2 = toolMap[idr];
        if (!tc2) { tc2 = { id: idr, name: '工具结果', args: '', status: 'ok', output: '' }; toolMap[idr] = tc2; }
        var rtext = partsText(rm.content || d.content);
        if (!rtext && typeof d.text === 'string') rtext = d.text;
        if (!rtext && typeof d.output === 'string') rtext = d.output;
        if (!rtext && d.error) rtext = d.error.reason || d.error.message || (typeof d.error === 'string' ? d.error : JSON.stringify(d.error));
        var isErr2 = !!(d.isError || rm.isError || d.error);
        if (Array.isArray(rm.content)) {
          for (var rc = 0; rc < rm.content.length; rc++) if (rm.content[rc] && rm.content[rc].isError) isErr2 = true;
        }
        tc2.output = rtext || (isErr2 ? '执行失败' : '');
        tc2.status = isErr2 ? 'err' : 'ok';
        if (!toolCallSeen[idr]) {
          var mt2 = ensureTurn(ev);
          var has2 = false;
          for (var a2 = 0; a2 < mt2.dshTools.length; a2++) if (mt2.dshTools[a2].id === idr) has2 = true;
          if (!has2) mt2.dshTools.push(tc2);
        }
        turnHasTools = true;
      } else if (ty === 'session/title') {
        if (d.title) titleFromDsh = String(d.title);
      } else if (ty === 'model/selection' && d.model) {
        selectedModel = d.model;
        if (!running) turnModel = selectedModel;
      }
    }
    if (titleFromDsh) { s.dshTitle = titleFromDsh; if (!s.manual) s.title = titleFromDsh; }
    if (rt) rt.running = running;
    // 模型选择/目录变化后同步顶栏模型名（仅当前显示的会话；syncHeader 幂等）
    var hSync = H();
    if (hSync && typeof hSync.syncHeader === 'function') {
      try { if (typeof hSync.cur === 'function' && hSync.cur() === s) hSync.syncHeader(); } catch (eSync) {}
    }

    // 本地乐观用户消息（发送即上屏，不等快照/回包）：按发送时记录的 seqAt 插到其后产生的第一条消息之前，
    // 保证用户气泡始终在回复/错误气泡上方；轮次已结束但 durable 未到达的乐观项（stalled）转为普通非流式用户气泡保留。
    for (var p2 = 0; p2 < loc.pending.length; p2++) {
      var pd = loc.pending[p2];
      var pm = { role: 'user', content: pd.text, at: pd.at, dshMirror: true,
        dshRequestId: pd.reqId, dshOptimistic: !pd.stalled, dshUnconfirmed: !!pd.stalled };
      var pSeq = (typeof pd.seqAt === 'number') ? pd.seqAt : -1;
      pm.dshSeq = pSeq;
      var insAt = out.length;
      for (var oi = 0; oi < out.length; oi++) {
        var oseq = out[oi].dshSeq;
        if (typeof oseq === 'number' && oseq > pSeq) { insAt = oi; break; }
      }
      out.splice(insAt, 0, pm);
    }

    // 实时打字机草稿合并进当前轮（仅剩仍在流式输出、尚未在 turn/end 物化定稿的草稿）
    if (rt && rt.draftOrder.length) {
      for (var di = 0; di < rt.draftOrder.length; di++) {
        var dr = rt.drafts[rt.draftOrder[di]];
        if (!dr || dr.consumed) continue;
        var hasLiveContent = dr.text || dr.reasoning || dr.toolOrder.length;
        if (!hasLiveContent && !running) continue;
        var mt3 = ensureTurn({ time: (dr.final && dr.endedAt) ? dr.endedAt : Date.now(), data: { turn: dr.turn } });
        if (dr.text) mt3.content += (mt3.content ? '\n' : '') + dr.text;
        if (dr.reasoning) mt3.reason += (mt3.reason ? '\n' : '') + dr.reasoning;
        var dtools = draftToolsOf(dr);
        for (var ti = 0; ti < dtools.length; ti++) {
          var dup = false;
          for (var c3 = 0; c3 < mt3.dshTools.length; c3++) if (mt3.dshTools[c3].id === dtools[ti].id) dup = true;
          if (!dup) mt3.dshTools.push(dtools[ti]);
        }
        if (!dr.final) mt3.streaming = true;
      }
    }
    // 思考/工具进行中但尚无正文草稿时，给当前轮补打字气泡
    if (running) {
      if (curTurn && !curTurn.model) curTurn.model = modelLabel(s);
      var last = out.length ? out[out.length - 1] : null;
      var anyStream = false;
      for (var q2 = out.length - 1; q2 >= 0 && out[q2].role === 'assistant'; q2--) {
        if (out[q2].streaming) { anyStream = true; break; }
      }
      if (!anyStream || (last && last.role === 'user')) {
        out.push({ role: 'assistant', content: '', at: Date.now(), model: turnModel || modelLabel(s), dshMirror: true, streaming: true, dshTools: [] });
      }
    }
    for (var e2 = 0; e2 < loc.errs.length; e2++) {
      var le2 = loc.errs[e2];
      var em2 = { role: 'assistant', content: '', err: le2.text, at: le2.at, model: '本机 DSH', dshMirror: true };
      if (typeof le2.raw === 'string' && le2.raw) em2.dshErrRaw = le2.raw;
      out.push(em2);
    }
    // DSH 快照只包含该引擎的消息。普通对话按前一条 DSH 消息的序号留在原处。
    // 冷启动尚未收到快照时保留已保存的历史，不用空快照覆盖。
    var merged = [], next = 0, after = -1;
    var firstSeq = events.length ? events[0].seq : Infinity;
    (s.msgs || []).forEach(function (msg) {
      if (msg.dshMirror) {
        if (typeof msg.dshSeq === 'number' && !msg.dshOptimistic && !msg.dshUnconfirmed) {
          after = msg.dshSeq;
          if (after < firstSeq && !msg.streaming) merged.push(msg);
        }
        return;
      }
      while (next < out.length && after >= 0 && out[next].dshSeq <= after && !out[next].dshOptimistic) {
        merged.push(out[next++]);
      }
      merged.push(msg);
    });
    s.msgs = merged.concat(out.slice(next));
  }

  function toolSummaryArgs(t) {
    var s = String(t.args || '');
    try {
      var o = JSON.parse(s);
      if (o && typeof o === 'object') {
        if (typeof o.command === 'string') return o.command;
        if (typeof o.path === 'string') return o.path;
        if (typeof o.file_path === 'string') return o.file_path;
        if (typeof o.query === 'string') return o.query;
        if (typeof o.url === 'string') return o.url;
      }
    } catch (e) {}
    return s.replace(/\s+/g, ' ').slice(0, 72);
  }
  function prettyArgs(s) {
    try { return JSON.stringify(JSON.parse(s), null, 2); } catch (e) { return String(s || ''); }
  }
  function toolsHtml(list) {
    if (!list || !list.length) return '';
    var h = '<div class="ch-dtools">';
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      var st = t.status === 'ok' ? 'ok' : (t.status === 'err' ? 'err' : 'run');
      var stText = st === 'ok' ? '已完成' : (st === 'err' ? '失败' : '执行中');
      h += '<details class="ch-dtool" data-st="' + st + '"><summary><i class="ch-dt-dot"></i><b>' + esc(t.name || 'tool') + '</b><span class="ch-dt-sum">' + esc(toolSummaryArgs(t)) + '</span><em class="ch-dt-st">' + stText + '</em></summary>';
      h += '<div class="ch-dt-body"><div class="ch-dt-lab">调用参数</div><pre>' + esc(prettyArgs(t.args)) + '</pre>';
      if (t.output) h += '<div class="ch-dt-lab">执行结果</div><pre>' + esc(String(t.output).slice(0, 8000)) + '</pre>';
      else if (st === 'run') h += '<div class="ch-dt-lab">正在本机执行，结果会自动回填…</div>';
      h += '</div></details>';
    }
    return h + '</div>';
  }

  // ---------- 发送 / 停止 ----------
  function submit(s, text) {
    var h = H();
    if (!h || !s) return;
    text = String(text || '').trim();
    if (!text) return;
    if (typeof w.workRequest !== 'function') { h.toast('当前安装包未包含本机 DSH 引擎'); return; }
    // 斜杠命令透传给 DSH 命令系统（仅白名单）
    if (/^\/(compact)(\s|$)/i.test(text) && s.dshSessionId && s.dshSessionId.length) {
      var cmdLine = text;
      h.setComposer('');
      rpc('commands/execute', { agentId: s.dshSessionId, line: cmdLine, submittedAttachments: [] }).then(function (r) {
        var txt = r && r.result && r.result.text ? r.result.text : '命令已执行';
        localOf(s.id).errs.push({ text: '命令反馈：' + txt, at: Date.now() });
        rebuild(s); h.renderList();
      }, function (e) { h.toast('命令执行失败：' + ((e && e.message) || '')); });
      return;
    }
    // 执行权限预设：/permission（查看当前）与 /permission <preset>（切换）；非法参数只提示，不发给模型
    var pm = /^\/permission(?:\s+([\s\S]*))?$/i.exec(text);
    if (pm) {
      var pArg = String(pm[1] == null ? '' : pm[1]).trim().toLowerCase();
      h.setComposer('');
      if (!pArg) {
        fetchPermissionPreset(s).then(function (pv) {
          localOf(s.id).errs.push({ text: '当前执行权限：' + presetLabel(pv || '') + '（可在 模型 → 执行权限 中切换）', at: Date.now() });
          rebuild(s); h.renderList();
        }).catch(function () {});
        return;
      }
      if (!isPermPreset(pArg)) {
        h.toast('权限预设仅支持 read-only / workspace-write / danger-full-access');
        return;
      }
      setPermissionPreset(s, pArg).then(function (ok) {
        if (!ok) return;
        localOf(s.id).errs.push({ text: '执行权限已切换为 ' + presetLabel(pArg), at: Date.now() });
        rebuild(s); h.renderList();
      }).catch(function () {});
      return;
    }
    var chipNow = null;
    var loc = localOf(s.id);
    var reqId = uuid();
    var sendText = text;
    // 若挂着插件 chip，直接读取 chat 渲染出的文本后缀不可见，改由 chat.js submit 前处理；此处兼容透传。
    // 记录发送时的会话游标 seqAt：rebuild 时据此把乐观气泡插在“发送之后才产生”的消息之前，回复/错误气泡永远在用户气泡下方
    var curRt0 = s.dshSessionId ? rts[s.dshSessionId] : null;
    loc.pending.push({ reqId: reqId, text: sendText, at: Date.now(), seqAt: curRt0 ? curRt0.cursor : -1 });
    h.setComposer('');
    rebuild(s);
    h.touch(s);
    h.save();
    h.renderList();
    h.syncAction();
    stickBottom();

    var selection = loc.selection, permission = loc.permission;
    enqueue(s, function () {
      if (selection && selection.failed) throw new Error('模型切换失败，消息未发送');
      if (permission && permission.failed) throw new Error('权限切换失败，消息未发送');
      if (s.engine !== 'dsh') throw new Error('已离开本机 DSH');
      return ensureSessionDsh(s).then(function (dshId) {
        if (!loc.pending.some(function (p) { return p.reqId === reqId; }) || loc.removed) return;
        var rt = getRt(dshId);
        // 换模型后的下一条不能注入仍使用旧模型的当前轮。
        var mode = rt.running && !rt.queueNext ? 'steer' : 'queue';
        return rpc('session/prompt', { request: { sessionId: dshId, mode: mode, requestId: reqId, content: [{ type: 'text', text: sendText }] } });
      });
    }).catch(function (e) {
      if (loc.removed) return;
      var l2 = localOf(s.id);
      for (var i = 0; i < l2.pending.length; i++) if (l2.pending[i].reqId === reqId) l2.pending.splice(i, 1);
      if ((selection && selection.failed) || (permission && permission.failed) || !s.dshSessionId) {
        if (s.engine !== 'dsh') s.msgs = s.msgs.filter(function (m) { return !m.dshOptimistic; });
        h.restoreUnsent(s, sendText);
        if (!s.dshSessionId && h.cur() === s) h.toast('本机 DSH 未就绪，消息已保留在草稿中');
        rebuild(s); h.save(); h.renderList(); h.syncAction();
        return;
      }
      var sendRaw = (e && e.message) ? String(e.message) : '本机 DSH 暂时不可用';
      var sendFmt = formatDshError(sendRaw, '');
      l2.errs.push({ text: '发送未完成：' + sendFmt.err, raw: sendFmt.rawFull, at: Date.now() });
      rebuild(s); h.save(); h.renderList(); h.syncAction();
    });
  }
  function stickBottom() {
    var layer = d.querySelector('.ch:not([hidden])');
    if (!layer) return;
    var body = layer.querySelector('.ch-body');
    if (body) body.scrollTop = body.scrollHeight;
  }
  function stop(s) {
    var h = H();
    if (!s || s.engine !== 'dsh') return;
    var loc = localOf(s.id);
    loc.pending = [];
    if (!s.dshSessionId) { rebuild(s); h.renderList(); h.syncAction(); return; }
    rpc('session/cancel', { request: { sessionId: s.dshSessionId } }).then(function () {
      var rt = rts[s.dshSessionId];
      if (rt) { rt.running = false; rt.drafts = {}; rt.draftOrder = []; }
      rebuild(s);
      var last = s.msgs.length ? s.msgs[s.msgs.length - 1] : null;
      if (last && last.role === 'assistant' && !last.content && !last.err) last.stopped = true;
      h.save(); h.renderList(); h.syncAction();
      h.toast('已停止本机 DSH 任务');
    }, function (e) {
      h.toast('停止请求失败：' + ((e && e.message) || ''));
    });
  }

  // ---------- assistant-stream 帧处理 ----------
  function applyChunk(dr, chunk) {
    if (!dr || !chunk || typeof chunk !== 'object' || !chunk.type) return;
    var t = chunk.type;
    // 紧凑分片：{type:'text-chunks',texts:[...]} / reasoning-chunks / tool-call-chunks（无 start 帧也可到达）
    if (t === 'text-chunks' && Array.isArray(chunk.texts)) {
      for (var tc0 = 0; tc0 < chunk.texts.length; tc0++) dr.text += String(chunk.texts[tc0] || '');
      return;
    }
    if (t === 'reasoning-chunks' && Array.isArray(chunk.texts)) {
      for (var rc0 = 0; rc0 < chunk.texts.length; rc0++) dr.reasoning += String(chunk.texts[rc0] || '');
      return;
    }
    if (t === 'tool-call-chunks' && Array.isArray(chunk.args)) {
      for (var ac0 = 0; ac0 < chunk.args.length; ac0++) applyChunk(dr, { type: 'tool-call-delta', id: chunk.id, name: chunk.name, argumentsDelta: chunk.args[ac0] });
      return;
    }
    if (t === 'text-delta') dr.text += (chunk.text != null ? String(chunk.text) : (chunk.delta != null ? String(chunk.delta) : ''));
    else if (t === 'reasoning-delta') dr.reasoning += (chunk.text != null ? String(chunk.text) : (chunk.delta != null ? String(chunk.delta) : ''));
    else if (t === 'tool-call-delta' || t === 'tool_call_delta') {
      var id = String(chunk.id || chunk.toolCallId || ('t' + dr.toolOrder.length));
      var td = dr.tools[id];
      if (!td) { td = dr.tools[id] = { id: id, name: chunk.name || '', args: '' }; dr.toolOrder.push(id); }
      if (chunk.name && !td.name) td.name = String(chunk.name);
      var delta = chunk.argumentsDelta != null ? chunk.argumentsDelta : (chunk.argsDelta != null ? chunk.argsDelta : '');
      td.args += String(delta || '');
    } else if (t === 'tool-call' || t === 'tool_call') {
      var id2 = String(chunk.id || chunk.toolCallId || ('t' + dr.toolOrder.length));
      var ar = chunk.arguments != null ? chunk.arguments : (chunk.args != null ? chunk.args : '');
      if (typeof ar !== 'string') { try { ar = JSON.stringify(ar); } catch (e) { ar = String(ar || ''); } }
      if (!dr.tools[id2]) { dr.tools[id2] = { id: id2, name: String(chunk.name || 'tool'), args: ar }; dr.toolOrder.push(id2); }
      else { dr.tools[id2].name = chunk.name || dr.tools[id2].name; dr.tools[id2].args = ar; }
    }
  }
  function expandCompact(dr, arr) {
    if (!Array.isArray(arr)) return;
    for (var i = 0; i < arr.length; i++) {
      var m = arr[i];
      if (m == null) continue;
      if (Array.isArray(m)) { if (m.length >= 2) applyChunk(dr, m[1]); continue; }
      if (typeof m !== 'object') continue;
      if (m.type === 'text-chunks' && Array.isArray(m.texts)) { for (var a = 0; a < m.texts.length; a++) dr.text += String(m.texts[a] || ''); }
      else if (m.type === 'reasoning-chunks' && Array.isArray(m.texts)) { for (var b = 0; b < m.texts.length; b++) dr.reasoning += String(m.texts[b] || ''); }
      else if (m.type === 'tool-call-chunks' && Array.isArray(m.args)) {
        for (var c = 0; c < m.args.length; c++) applyChunk(dr, { type: 'tool-call-delta', id: m.id, name: m.name, argumentsDelta: m.args[c] });
      } else if (m.type === 'chunk') { if (m.chunk) applyChunk(dr, m.chunk); }
      else if (m.chunk) { applyChunk(dr, m.chunk); }
      else applyChunk(dr, m);
    }
  }
  function handleStreamFrame(rt, f) {
    if (!f || !f.attemptId) return;
    if (f.type === 'start') {
      if (!rt.drafts[f.attemptId]) rt.draftOrder.push(f.attemptId);
      rt.drafts[f.attemptId] = { attemptId: f.attemptId, turn: f.turn, step: f.step, startedAfterSeq: f.startedAfterSeq || 0, createdAtSeq: rt.cursor, text: '', reasoning: '', tools: {}, toolOrder: [], nextIndex: 0, settling: false };
    } else if (f.type === 'chunk') {
      var dr = rt.drafts[f.attemptId];
      if (!dr) {
        dr = rt.drafts[f.attemptId] = { attemptId: f.attemptId, turn: null, step: null, startedAfterSeq: 0, createdAtSeq: rt.cursor, text: '', reasoning: '', tools: {}, toolOrder: [], nextIndex: 0, settling: false };
        rt.draftOrder.push(f.attemptId);
      }
      if (typeof f.index === 'number' && f.index < dr.nextIndex) return;
      applyChunk(dr, f.chunk);
      if (typeof f.index === 'number') dr.nextIndex = f.index + 1;
    } else if (f.type === 'end') {
      var kind = f.outcome && f.outcome.kind;
      if (kind !== 'committed' || f.outcome && f.outcome.eventType === 'cancel') {
        delete rt.drafts[f.attemptId];
        var ix = rt.draftOrder.indexOf(f.attemptId); if (ix >= 0) rt.draftOrder.splice(ix, 1);
      } else {
        if (rt.drafts[f.attemptId]) rt.drafts[f.attemptId].settling = true;
      }
    }
  }

  function schedulePaintFor(dshId) {
    var rt = rts[dshId];
    if (!rt || rt.paintTimer) return;
    var s = findLingdaByDsh(dshId);
    if (!s || s.engine !== 'dsh') return;
    // session/follow 可同时推送多个会话，后台快照不能占用或取消前台的刷新。
    rt.paintTimer = w.setTimeout(function () { paintNowFor(dshId); }, 50);
  }
  // 轮次边界（turn/start、turn/end）同步落屏：不依赖 50ms 防抖定时器，避免 rt.running 已翻转为 false 但消息列表仍是上一帧
  // （测试/真机都会在 isBusy 变 false 的瞬间读取 msgs 与 DOM，若还留着流式草稿会出现“已完成却仍 streaming / 多出打字空壳”的假象）。
  function paintNowFor(dshId) {
    var rt = rts[dshId];
    if (!rt) return;
    if (rt.paintTimer) { w.clearTimeout(rt.paintTimer); rt.paintTimer = null; }
    var s = findLingdaByDsh(dshId);
    if (!s || s.engine !== 'dsh') return;
    var h = H();
    if (!h) return;
    rebuild(s);
    // 完整快照或迟到的正式消息可能修正 turn/end 已保存的内容。只在空闲时合并落盘。
    if (rt.saveAfterPaint && !rt.running) {
      rt.saveAfterPaint = false;
      h.save();
    }
    if (h.cur() !== s || !w.Chat.isOpen()) return;
    h.renderList(true);
    h.syncAction();
    renderCards();
  }
  function findLingdaByDsh(dshId) {
    var h = H();
    if (!h) return null;
    var list = h.sessions() || [];
    for (var i = 0; i < list.length; i++) if (list[i].dshSessionId === dshId) return list[i];
    return null;
  }

  // ---------- 审批与提问卡（渲染在灵搭输入框上方 #chDshCards） ----------
  function sendWaterfall(eventId, outcome, attempt) {
    var n = attempt || 0;
    return req('dsh_waterfall_result', { eventId: String(eventId), outcome: outcome }, 30000).then(function (r) {
      var m = (r && r.ok === false && r.error) ? String((r.error && r.error.message) || r.error) : '';
      if (m && m.indexOf('identifies no active event stream') !== -1 && n < 2) {
        return new Promise(function (res) { w.setTimeout(function () { res(sendWaterfall(eventId, outcome, n + 1)); }, 300); });
      }
      if (m) return Promise.reject(new Error(m));
      return r;
    }, function (err) {
      var m2 = String((err && err.message) || err || '');
      if (n < 2 && m2.indexOf('identifies no active event stream') !== -1) {
        return new Promise(function (res) { w.setTimeout(function () { res(sendWaterfall(eventId, outcome, n + 1)); }, 300); });
      }
      throw err;
    });
  }
  function answerOutcome(answers) { return { kind: 'result', value: { answers: answers } }; }
  function rejectOutcome(msg, code) {
    var err = { name: 'UserQuestionError', message: msg || 'declined' };
    if (code) err.code = code;
    return { kind: 'rejected', error: err };
  }
  function cleanupQuestion(q) {
    if (!q) return;
    if (questionTimers[q.eventId]) { w.clearInterval(questionTimers[q.eventId]); delete questionTimers[q.eventId]; }
    if (q.attached && q.callId && q.sessionId) {
      req('dsh_detach_question', { sessionId: q.sessionId, callId: q.callId }).catch(function () {});
      q.attached = false;
    }
  }
  function answerQuestionSend(q, outcome) {
    if (q.submitting) return;
    q.submitting = true;
    renderCards(true);
    sendWaterfall(q.eventId, outcome).then(function () {
      cleanupQuestion(q);
      delete questions[q.eventId];
      renderCards(true);
    }, function (e) {
      q.submitting = false;
      renderCards(true);
      H() && H().toast('回答未送达：' + ((e && e.message) || '该提问可能已结束'));
    });
  }
  function startQuestionTimer(q) {
    if (questionTimers[q.eventId]) return;
    questionTimers[q.eventId] = w.setInterval(function () {
      if (!questions[q.eventId]) { w.clearInterval(questionTimers[q.eventId]); delete questionTimers[q.eventId]; return; }
      updateCountdownDom(q);
      if (q.deadline && Date.now() >= q.deadline && !q.submitting && !q.timedOutSent) {
        q.timedOutSent = true;
        answerQuestionSend(q, rejectOutcome('提问超时未回答', 'ASK_TIMED_OUT'));
      }
    }, 500);
  }
  function updateCountdownDom(q) {
    var el = d.querySelector('#chDshCards [data-dq-cd="' + q.eventId + '"]');
    if (!el) return;
    if (!q.deadline) { el.textContent = '限时提问'; return; }
    var left = Math.max(0, Math.ceil((q.deadline - Date.now()) / 1000));
    el.textContent = left > 0 ? ('剩余 ' + left + ' 秒') : '即将超时';
    el.classList.toggle('urgent', left <= 15);
  }

  function buildApprovalHtml(a) {
    var h = '<div class="ch-dcard ch-dcard-ap"><div class="ch-dcard-hd"><b>DSH 需要你的批准</b><span class="ch-dtool-pill">' + esc(a.toolName) + '</span></div>';
    if (a.reason) h += '<p class="ch-dcard-why">' + esc(a.reason) + '</p>';
    if (a.cmd) h += '<pre class="ch-dcard-cmd">' + esc(a.cmd) + '</pre>';
    var attrs = ' data-dsid="' + esc(a.eventId) + '"' + (a.submitting ? ' disabled' : '');
    h += '<div class="ch-dcard-btns"><button type="button" class="ch-db main" data-dshf="apAllow"' + attrs + '>' + (a.submitting ? '提交中…' : '允许一次') + '</button>';
    if (a.fullRequest && permCache[a.sessionId] !== 'danger-full-access') {
      h += '<button type="button" class="ch-db" data-dshf="apFull"' + attrs + '>本会话 Full</button>';
    }
    h += '<button type="button" class="ch-db" data-dshf="apDeny"' + attrs + '>拒绝</button></div></div>';
    return h;
  }
  function decideApproval(a, act) {
    var id = a.eventId, s = H() && H().cur();
    function current() {
      return approvals[id] === a && s && H().cur() === s && s.engine === 'dsh' &&
        s.dshSessionId === a.sessionId && !removedSids[a.sessionId];
    }
    if (a.submitting || !current()) return;
    function reply() {
      if (!current()) return;
      a.submitting = true;
      renderCards(true);
      sendWaterfall(id, { kind: 'result', value: act === 'apDeny' ? 'rejected' : 'allowed-once' }).then(function () {
        answeredApprovals.add(id);
        if (answeredApprovals.size > 128) answeredApprovals.delete(answeredApprovals.values().next().value);
        delete approvals[id];
        renderCards(true);
      }, function (err) {
        a.submitting = false;
        renderCards(true);
        H().toast('审批提交失败：' + ((err && err.message) || ''));
      });
    }
    if (act !== 'apFull') { reply(); return; }
    if (!a.fullRequest || !w.LayerStack || !w.LayerStack.confirm) return;
    // 原请求已在等待一次性答复。用户明确选择两项后，先切换并回读，再仅答复这一条。
    w.LayerStack.confirm({
      title: '为本会话开启 DSH Full？',
      text: '允许本次 ' + a.toolName + ' 操作，并关闭本会话的 DSH 沙箱。之后模型可直接运行命令、读写和删除可访问的文件，不再逐次询问。可在工作工具中收回。手机助手权限不变。',
      okText: '开启并允许本次', cancelText: '取消', danger: true
    }).then(function (ok) {
      if (!ok || !current() || a.submitting) return;
      a.submitting = true;
      renderCards(true);
      setPermissionPreset(s, 'danger-full-access', current).then(function (changed) {
        if (changed && current()) { reply(); return; }
        a.submitting = false;
        renderCards(true);
      });
    });
  }
  function buildQuestionHtml(q) {
    var h = '<div class="ch-dcard ch-dcard-q" data-qcard="' + esc(q.eventId) + '"><div class="ch-dcard-hd"><b>' + (q.planReview ? '方案确认 · DSH' : 'DSH 向你提问') + '</b><span class="ch-dq-cd" data-dq-cd="' + esc(q.eventId) + '"></span></div>';
    for (var i = 0; i < q.questions.length; i++) {
      var qu = q.questions[i];
      var qid = qu.id || ('q' + i);
      h += '<div class="ch-dq-item" data-qi-wrap="' + i + '">';
      if (qu.header) h += '<div class="ch-dq-hdr">' + esc(qu.header) + '</div>';
      h += '<p class="ch-dq-q">' + esc(qu.question || qu.header || '请选择') + (qu.multiSelect ? '<small>（可多选）</small>' : '') + '</p>';
      if (qu.detail) h += '<div class="ch-dq-detail ch-md">' + (H() ? H().mdHtml(String(qu.detail)) : esc(qu.detail)) + '</div>';
      var opts = Array.isArray(qu.options) ? qu.options : [];
      if (opts.length) {
        h += '<div class="ch-dq-opts">';
        for (var j = 0; j < opts.length; j++) {
          var op = opts[j];
          var lab = String(op.label || '');
          var sel = q.sel[qid] && q.sel[qid].indexOf(lab) >= 0;
          h += '<button type="button" class="ch-dq-opt' + (sel ? ' on' : '') + '" data-dshf="qOpt" data-dsid="' + esc(q.eventId) + '" data-oid="' + esc(qid) + '" data-qi="' + i + '" data-ol="' + esc(lab) + '"><span class="ch-dq-opt-t">' + esc(lab) + '</span>' + (op.description ? '<small>' + esc(op.description) + '</small>' : '') + '</button>';
        }
        h += '</div>';
      }
      h += '<input type="text" class="ch-dq-in" data-dshf-in="1" data-dsid="' + esc(q.eventId) + '" data-qi="' + i + '" placeholder="补充说明（可选）" value="' + esc(q.custom[qid] || '') + '"' + (q.submitting ? ' disabled' : '') + '>';
      h += '</div>';
    }
    var okText = q.submitting ? '提交中…' : (q.planReview && q.approveLabel ? '批准并继续' : '提交回答');
    h += '<div class="ch-dcard-btns"><button type="button" class="ch-db main" data-dshf="qSubmit" data-dsid="' + esc(q.eventId) + '"' + (q.submitting ? ' disabled' : '') + '>' + esc(okText) + '</button>' +
      '<button type="button" class="ch-db" data-dshf="qDecline" data-dsid="' + esc(q.eventId) + '"' + (q.submitting ? ' disabled' : '') + '>拒绝</button></div></div>';
    return h;
  }
  function updateStatusLine() {
    var el = d.getElementById('chDshStatusText');
    if (!el) { renderCards(); return; }
    var box = d.getElementById('chDshStatusBox');
    if (!box) return;
    el.textContent = conn.phaseText || '正在连接本机 DSH 引擎';
    if (conn.progress > 0) el.textContent += ' ' + conn.progress + '%';
  }
  function renderCards(force) {
    var box = d.getElementById('chDshCards');
    if (!box) return;
    var h = H();
    var s = h && h.cur();
    if (!s || s.engine !== 'dsh') {
      if (box.innerHTML) box.innerHTML = '';
      box._cardsHtml = '';
      box.hidden = true;
      return;
    }
    if (!force && box.contains(d.activeElement) && d.activeElement && d.activeElement.tagName === 'INPUT') {
      cardsDirty = true;
      return;
    }
    cardsDirty = false;
    var html = '';
    if (conn.connecting) {
      html += '<div class="ch-dsh-status" id="chDshStatusBox"><span class="ch-dsp-dot"></span><span id="chDshStatusText">' + esc(conn.phaseText || '正在连接本机 DSH 引擎') + (conn.progress ? ' ' + conn.progress + '%' : '') + '</span></div>';
    } else if (conn.lastError) {
      html += '<div class="ch-dsh-status err" id="chDshStatusBox"><span id="chDshStatusText">' + esc(conn.lastError) + '</span><button type="button" class="ch-ds-retry" data-dshf="reconnect">重试连接</button></div>';
    }
    var sid = s.dshSessionId, k;
    var apKeys = Object.keys(approvals);
    for (var i = 0; i < apKeys.length; i++) {
      var a = approvals[apKeys[i]];
      if (!sid || a.sessionId !== sid) continue;
      html += buildApprovalHtml(a);
    }
    var qKeys = Object.keys(questions);
    for (var j = 0; j < qKeys.length; j++) {
      var q = questions[qKeys[j]];
      if (q.sessionId && sid && q.sessionId !== sid) continue;
      if (!sid) continue;
      html += buildQuestionHtml(q);
      startQuestionTimer(q);
    }
    if (box._cardsHtml !== html) {
      box.innerHTML = html;
      box._cardsHtml = html;
      for (var qi = 0; qi < qKeys.length; qi++) updateCountdownDom(questions[qKeys[qi]]);
    }
    box.hidden = !html;
  }

  function bindCardsBox() {
    var box = d.getElementById('chDshCards');
    if (!box || box._dshBound) return;
    box._dshBound = true;
    box.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-dshf]') : null;
      if (!btn || btn.disabled) return;
      e.stopPropagation();
      e.preventDefault();
      var act = btn.getAttribute('data-dshf'), id = btn.getAttribute('data-dsid');
      if (act === 'reconnect') { conn.lastError = ''; connectEngine(true); renderCards(true); return; }
      if (act === 'apAllow' || act === 'apDeny' || act === 'apFull') {
        if (approvals[id]) decideApproval(approvals[id], act);
        return;
      }
      var q = questions[id];
      if (!q || q.submitting) return;
      if (act === 'qOpt') {
        var qi = +btn.getAttribute('data-qi'), lab = btn.getAttribute('data-ol');
        var qu = q.questions[qi];
        if (!qu) return;
        var qid = qu.id || ('q' + qi);
        var arr = q.sel[qid] || (q.sel[qid] = []);
        var ix = arr.indexOf(lab);
        if (qu.multiSelect) { if (ix >= 0) arr.splice(ix, 1); else arr.push(lab); }
        else { arr = q.sel[qid] = ix >= 0 ? [] : [lab]; }
        // 原地切换选中态，不重建卡片保住滚动与输入焦点
        var wrap = btn.parentElement;
        var sibs = wrap ? wrap.querySelectorAll('.ch-dq-opt') : [];
        for (var si = 0; si < sibs.length; si++) {
          var sl = sibs[si].getAttribute('data-ol');
          sibs[si].classList.toggle('on', arr.indexOf(sl) >= 0);
        }
        return;
      }
      if (act === 'qSubmit') {
        var answers = [];
        for (var qi2 = 0; qi2 < q.questions.length; qi2++) {
          var qq = q.questions[qi2], qid2 = qq.id || ('q' + qi2);
          var custom = String(q.custom[qid2] || '').trim();
          var selected = (q.sel[qid2] || []).slice();
          var ans = { id: qid2, selected: custom ? [] : selected };
          if (custom) ans.custom = custom;
          answers.push(ans);
        }
        var anyVal = false;
        for (var ai = 0; ai < answers.length; ai++) if (answers[ai].selected.length || answers[ai].custom) anyVal = true;
        if (!anyVal) { H() && H().toast('请至少选择一项或填写回答'); return; }
        answerQuestionSend(q, answerOutcome(answers));
        return;
      }
      if (act === 'qDecline') {
        answerQuestionSend(q, rejectOutcome('declined'));
        return;
      }
    });
    box.addEventListener('input', function (e) {
      var t = e.target;
      if (!t || !t.getAttribute || t.getAttribute('data-dshf-in') !== '1') return;
      var q = questions[t.getAttribute('data-dsid')];
      if (!q) return;
      var qi = +t.getAttribute('data-qi'), qu = q.questions[qi];
      if (!qu) return;
      q.custom[qu.id || ('q' + qi)] = String(t.value || '');
    });
    box.addEventListener('focusout', function () {
      w.setTimeout(function () {
        if (cardsDirty && box.contains(d.activeElement) === false) renderCards(true);
      }, 60);
    });
  }

  // turn/end 兜底收尾 pending：归属本轮（本轮开始时刻之前/同时发出）的乐观用户消息若没被 durable user/message 按 rpcId/文本匹配到，
  // 不再直接删除气泡（那样会吞掉用户输入），而是标记 stalled：气泡保留为非乐观的普通用户气泡，且不再驱动 isBusy/isWaiting；
  // 本轮进行中排队的新消息（at > 本轮开始时刻）保持 active 继续等待自己的轮次。
  function trackTurnPending(rt, ev) {
    if (!rt || !ev) return;
    if (ev.type === 'turn/start') { rt.turnStartAt = Date.now(); return; }
    if (ev.type !== 'turn/end' || !rt.turnStartAt) return;
    var cutoff = rt.turnStartAt;
    rt.turnStartAt = 0;
    var h = H();
    if (!h) return;
    var list = h.sessions() || [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (!s || s.dshSessionId !== rt.dshId) continue;
      var loc = localByLingda[s.id];
      if (!loc || !loc.pending.length) continue;
      for (var j = 0; j < loc.pending.length; j++) {
        if (loc.pending[j].at <= cutoff) loc.pending[j].stalled = true;
      }
    }
  }

  // ---------- 原生事件分发 ----------
  function handlePayload(payload) {
    var data = payload;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { return; } }
    var list = Array.isArray(data) ? data : (data ? [data] : []);
    for (var i = 0; i < list.length; i++) {
      try { handleOne(list[i]); } catch (e1) {}
    }
  }
  function handleOne(ev) {
    if (!ev || typeof ev !== 'object') return;
    var k = ev.kind;
    if (k === 'follow') {
      var sid = ev.sessionId, f = ev.data || {};
      if (sid && hasOwn(removedSids, sid)) return;
      var rt = getRt(sid);
      if (f.type === 'snapshot') {
        rt.eventsBySeq = {};
        var recs = Array.isArray(f.records) ? f.records : [], lastSelection = null;
        for (var i = 0; i < recs.length; i++) {
          var e0 = recs[i] && (recs[i].event || recs[i]);
          if (e0 && typeof e0.seq === 'number') rt.eventsBySeq[e0.seq] = e0;
          if (e0 && e0.type === 'model/selection' && e0.data && e0.data.model &&
              (!lastSelection || e0.seq > lastSelection.seq)) lastSelection = e0;
        }
        var maxSq = -1;
        for (var kk in rt.eventsBySeq) if (hasOwn(rt.eventsBySeq, kk)) { var nq = Number(kk); if (nq > maxSq) maxSq = nq; }
        rt.cursor = typeof f.cursor === 'number' ? f.cursor : maxSq;
        var valsS = f.projections && f.projections.values;
        if (valsS && valsS.permissions) {
          var owner = findLingdaByDsh(sid);
          if (owner && !(localByLingda[owner.id] && localByLingda[owner.id].permission)) {
            delete permFetching[sid];
            recordPermission(sid, valsS.permissions.currentValue);
            if (H().cur() === owner) refreshPermBox();
          }
        }
        if (valsS && valsS.running != null) rt.running = !!valsS.running;
        else {
          var lastT = null, seqList = [];
          for (var k2 in rt.eventsBySeq) if (hasOwn(rt.eventsBySeq, k2)) seqList.push(Number(k2));
          seqList.sort(function (a, b) { return a - b; });
          for (var s2 = 0; s2 < seqList.length; s2++) {
            var e2s = rt.eventsBySeq[seqList[s2]];
            if (e2s.type === 'turn/start') lastT = true;
            else if (e2s.type === 'turn/end') lastT = false;
          }
          rt.running = lastT === true;
        }
        rt.proj = f.projections || null;
        if (rt.running) rt.turnStartAt = Date.now();
        rt.drafts = {}; rt.draftOrder = [];
        if (f.assistantStream && f.assistantStream.activeAttempt) {
          var aa = f.assistantStream.activeAttempt;
          var dr = { attemptId: aa.attemptId, turn: aa.turn, step: aa.step, startedAfterSeq: aa.startedAfterSeq || 0, createdAtSeq: rt.cursor, text: '', reasoning: '', tools: {}, toolOrder: [], nextIndex: aa.nextIndex || 0 };
          expandCompact(dr, aa.stream);
          rt.drafts[aa.attemptId] = dr;
          rt.draftOrder.push(aa.attemptId);
        }
        var selection = valsS && valsS.modelSelection;
        rt.modelSel = (selection && selection.next) || (lastSelection && lastSelection.data) ||
          (selection && selection.lastUsed) || rt.modelSel;
        rt.following = true;
        if (!rt.running && recs.length) rt.saveAfterPaint = true;
      } else if (f.type === 'event' && f.event) {
        var e1 = f.event;
        // 兼容两种包装：{type:'event',event:{type,seq,...}} 与 event 字段再包一层 {event:{...}}
        if (e1 && e1.event && typeof e1.event.seq === 'number' && typeof e1.seq !== 'number') e1 = e1.event;
        if (e1 && typeof e1.seq === 'number') {
          var freshEv = !hasOwn(rt.eventsBySeq, e1.seq);
          rt.eventsBySeq[e1.seq] = e1;
          if (e1.seq > rt.cursor) rt.cursor = e1.seq;
          if (!rt.running && (e1.type === 'assistant/message' || e1.type === 'tool/result')) rt.saveAfterPaint = true;
          if (freshEv) {
            if (e1.type === 'model/selection' && e1.data && e1.data.model) rt.modelSel = e1.data;
            // 轮次边界即时同步运行态：turn/end 一到就停流式、清 busy（不依赖后续状态投影/回包），turn/start 置 running
            if (e1.type === 'turn/start') {
              rt.running = true;
              rt.queueNext = false;
              if (rt.modelSel) e1.lingdaModel = rt.modelSel.model;
            } else if (e1.type === 'turn/end') rt.running = false;
            trackTurnPending(rt, e1);
            if (e1.type === 'turn/start' || e1.type === 'turn/end') {
              if (e1.type === 'turn/end') rt.saveAfterPaint = true;
              paintNowFor(sid);
              return;
            }
          }
        }
      } else if (f.type === 'assistant-stream') {
        handleStreamFrame(rt, f.frame);
      }
      schedulePaintFor(sid);
      return;
    }
    if (k === 'follow-end') {
      var rt2 = rts[ev.sessionId];
      if (rt2) { rt2.following = false; scheduleRefollow(ev.sessionId); }
      return;
    }
    if (k === 'emit') {
      if (ev.event === 'api-session/status') {
        var a = ev.args, sid2 = null, run = false;
        if (Array.isArray(a)) { sid2 = a[0]; run = !!a[1]; }
        else if (a && typeof a === 'object') { sid2 = a.sessionId; run = !!a.running; }
        var rt3 = sid2 ? rts[sid2] : null;
        if (rt3 && rt3.running !== run) { rt3.running = run; schedulePaintFor(sid2); }
      } else if (ev.event === 'api-session/error') {
        var msg = ev.args;
        if (Array.isArray(msg)) msg = msg[0] && (msg[0].message || msg[0].error || msg[0]);
        if (msg && typeof msg === 'object') msg = msg.message;
        if (msg && H()) H().toast('本机 DSH：' + String(msg).slice(0, 120));
      }
      return;
    }
    if (k === 'waterfall') {
      var eventId = ev.eventId;
      if (!eventId) return;
      var r = ev.request || {};
      var rIn = (r.request && typeof r.request === 'object') ? r.request : null;
      if (ev.event === 'approval/request') {
        if (approvals[eventId] || answeredApprovals.has(eventId)) return;
        if (rIn && !r.toolName && !r.reason && (rIn.toolName || rIn.reason || rIn.displayReason)) { r = rIn; }
        var dr2 = r.displayReason || {};
        var reason = dr2.zh || dr2.en || r.reason || '请求执行操作';
        var cmd = r.command || (typeof r.args === 'string' ? r.args : '') || '';
        if (!cmd && r.input) cmd = typeof r.input === 'string' ? r.input : JSON.stringify(r.input, null, 2);
        if (!cmd && r.arguments) cmd = typeof r.arguments === 'string' ? r.arguments : JSON.stringify(r.arguments, null, 2);
        var targetSid = ev.agentId || ev.sessionId || r.sessionId || '';
        if (!targetSid || removedSids[targetSid]) { sendWaterfall(eventId, { kind: 'next' }).catch(function () {}); return; }
        approvals[eventId] = {
          eventId: eventId, sessionId: targetSid,
          fullRequest: /^escalate sandbox to danger-full-access: /.test(r.reason || ''),
          toolName: r.toolName || r.tool || 'tool', reason: String(reason),
          cmd: cmd ? String(cmd).slice(0, 1600) : '', submitting: false
        };
        renderCards();
      } else if (ev.event === 'user-questions/request') {
        if (rIn && !r.questions) r = rIn;
        var qs = Array.isArray(r.questions) ? r.questions : [];
        var wait = r.wait || {};
        var isPlan = false, approveLabel = '';
        for (var qi = 0; qi < qs.length; qi++) if (qs[qi].intent && qs[qi].intent.kind === 'plan-review') { isPlan = true; approveLabel = qs[qi].intent.approve || ''; }
        var qobj = {
          eventId: eventId, sessionId: ev.agentId || ev.sessionId || r.sessionId || '', questions: qs,
          wait: wait, sel: {}, custom: {}, deadline: null, submitting: false,
          planReview: isPlan, approveLabel: approveLabel, callId: wait.callId || '', attached: false
        };
        for (var qsi = 0; qsi < qs.length; qsi++) { var qk0 = qs[qsi].id || ('q' + qsi); qobj.sel[qk0] = []; qobj.custom[qk0] = ''; }
        delete approvals[eventId];
        questions[eventId] = qobj;
        var rem0 = (r.remainingMs != null && r.remainingMs !== '') ? Number(r.remainingMs) : (wait && typeof wait.remainingMs === 'number' ? wait.remainingMs : null);
        if (rem0 != null && isFinite(rem0)) qobj.deadline = Date.now() + rem0;
        if (wait.timed && wait.callId) {
          (function (qo) {
            req('dsh_attach_question', { sessionId: qo.sessionId, callId: wait.callId }).then(function (res) {
              if (questions[qo.eventId] !== qo || qo.timedOutSent) return;
              qo.attached = true;
              if (res && res.remainingMs != null && isFinite(Number(res.remainingMs))) qo.deadline = Date.now() + Number(res.remainingMs);
              updateCountdownDom(qo);
            }, function () {});
          })(qobj);
        }
        renderCards(true);
      } else {
        sendWaterfall(eventId, { kind: 'next' }).catch(function () {});
      }
      return;
    }
    if (k === 'waterfall-cancel') {
      var eid = ev.eventId;
      if (approvals[eid]) { delete approvals[eid]; renderCards(true); }
      if (questions[eid]) { cleanupQuestion(questions[eid]); delete questions[eid]; renderCards(true); }
      return;
    }
    if (k === 'question-wait') {
      var rem = ev.remainingMs;
      if (rem == null && ev.data && typeof ev.data === 'object') {
        if (ev.data.remainingMs != null) rem = ev.data.remainingMs;
        else if (ev.data.value && ev.data.value.remainingMs != null) rem = ev.data.value.remainingMs;
      }
      var qks = Object.keys(questions);
      for (var i = 0; i < qks.length; i++) {
        var q = questions[qks[i]];
        var callMatch = ev.callId && q.callId && String(q.callId) === String(ev.callId);
        if (!callMatch) continue;
        if (ev.sessionId && q.sessionId && String(ev.sessionId) !== String(q.sessionId)) continue;
        if (rem != null && rem !== '' && isFinite(Number(rem))) {
          var rn = Number(rem);
          q.deadline = Date.now() + Math.max(0, rn);
          if (rn <= 0 && !q.timedOutSent && !q.submitting) {
            q.timedOutSent = true;
            answerQuestionSend(q, rejectOutcome('提问超时未回答', 'ASK_TIMED_OUT'));
            continue;
          }
          updateCountdownDom(q);
        }
      }
      return;
    }
    if (k === 'question-wait-end') {
      var qks2 = Object.keys(questions);
      var changed = false;
      for (var j = 0; j < qks2.length; j++) {
        var q2 = questions[qks2[j]];
        if (ev.callId && q2.callId && String(q2.callId) === String(ev.callId)) {
          if (ev.sessionId && q2.sessionId && String(ev.sessionId) !== String(q2.sessionId)) continue;
          if (questionTimers[q2.eventId]) { w.clearInterval(questionTimers[q2.eventId]); delete questionTimers[q2.eventId]; }
          delete questions[q2.eventId];
          changed = true;
        }
      }
      if (changed) renderCards(true);
      return;
    }
    if (k === 'terminal') {
      handleTermEvent(ev);
      return;
    }
    if (k === 'mux-closed') {
      for (var rk in rts) if (hasOwn(rts, rk)) rts[rk].following = false;
      if (conn.wanted && H()) {
        conn.phaseText = '连接已断开，正在自动重连…';
        renderCards();
        ensureConnected().then(function () {
          var list = H().sessions() || [];
          for (var i = 0; i < list.length; i++) if (list[i].dshSessionId) followSession(list[i].dshSessionId);
          conn.phaseText = '';
          renderCards(true);
        }).catch(function () { conn.phaseText = ''; });
      }
      return;
    }
  }

  function installNativeHook() {
    var prev = w.__dshNativeEvent;
    function dispatch(payload) {
      try { handlePayload(payload); } catch (e) {}
      try {
        if (typeof prev === 'function' && w.LingdaDsh && w.LingdaDsh._internal && w.LingdaDsh._internal.controllers && w.LingdaDsh._internal.controllers.length > 0) {
          prev(payload);
        }
      } catch (e2) {}
    }
    w.__dshNativeEvent = dispatch;
    w.__dshEvent = dispatch;
  }

  // ---------- 工作区文件面板（灵搭 LayerStack.sheet） ----------
  function openFilesSheet(s) {
    var h = H();
    if (!w.LayerStack || !w.LayerStack.sheet) return;
    s = s || h.ensureCur();
    h.toast('正在准备工作区…');
    ensureSessionDsh(s).then(function (dshId) {
      var state = { path: '.', view: 'list', entries: [], filePath: '', fileText: '', offset: 1, eof: true, busy: false, err: '' };
      function parentOf(p) {
        if (!p || p === '.' || p === '') return '.';
        var parts = p.split('/').filter(function (x) { return x; });
        parts.pop();
        return parts.length ? parts.join('/') : '.';
      }
      function crumbHtml(p) {
        var items = [{ label: '工作区', path: '.' }];
        if (p && p !== '.') {
          var segs = p.split('/').filter(function (x) { return x; });
          var acc = '';
          for (var i = 0; i < segs.length; i++) { acc = acc ? acc + '/' + segs[i] : segs[i]; items.push({ label: segs[i], path: acc }); }
        }
        return items.map(function (it, idx) {
          return '<button type="button" class="ch-dcrumb' + (idx === items.length - 1 ? ' cur' : '') + '" data-df-crumb="' + esc(it.path) + '">' + esc(it.label) + '</button>';
        }).join('<span class="ch-dcrumb-sep">/</span>');
      }
      function draw(shell) {
        var body = shell.querySelector('.ld-body');
        if (!body) return;
        if (state.view === 'preview') {
          body.innerHTML = '<div class="ch-dfiles">' +
            '<div class="ch-dfiles-bar"><button type="button" class="ch-db sm" data-df-back="1">‹ 返回目录</button><b class="ch-dfile-name">' + esc(state.filePath) + '</b></div>' +
            (state.err ? '<p class="ch-dmsg err">' + esc(state.err) + '</p>' : '') +
            '<pre class="ch-dfile-pre">' + esc(state.fileText) + '</pre>' +
            (!state.eof ? '<button type="button" class="ch-db wide" data-df-more="1">加载后续内容</button>' : '') +
            '<div class="ch-dfiles-foot"><button type="button" class="ch-db main wide" data-df-ref="' + esc(state.filePath) + '">引用此文件到输入框 (@)</button></div></div>';
          return;
        }
        var rows = state.entries.map(function (en, idx) {
          var isDir = en.type === 'directory';
          var sz = (!isDir && typeof en.size === 'number') ? (en.size > 1048576 ? (en.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(en.size / 1024)) + ' KB') : '';
          var rel = (state.path === '.' || !state.path) ? en.name : (state.path + '/' + en.name);
          return '<button type="button" class="ch-drow" data-df-open="' + idx + '" data-df-dir="' + (isDir ? '1' : '0') + '" data-df-rel="' + esc(rel) + '"><span class="ch-drow-ic">' + (isDir ? '▸' : '·') + '</span><span class="ch-drow-t"><b>' + esc(en.name) + '</b></span><span class="ch-drow-go">' + (isDir ? '›' : sz) + '</span></button>';
        }).join('');
        body.innerHTML = '<div class="ch-dfiles">' +
          '<div class="ch-dcrumbs">' + crumbHtml(state.path) + '<button type="button" class="ch-db sm" data-df-refresh="1">刷新</button></div>' +
          (state.err ? '<p class="ch-dmsg err">' + esc(state.err) + '</p>' : '') +
          (state.busy ? '<p class="ch-dmsg">正在读取目录…</p>' : '') +
          '<div class="ch-dlist">' + (rows || (!state.busy ? '<p class="ch-dmsg">这个目录是空的</p>' : '')) + '</div>' +
          '<p class="wk-hint">提示：打开文件后点「引用到输入框」，灵搭会把 @路径 填进对话，DSH 能直接读到它。</p></div>';
      }
      function loadDir(shell) {
        state.busy = true; state.err = ''; draw(shell);
        rpc('workspaceFiles/list', { workspaceFileScopeId: dshId, path: state.path || '.' }).then(function (r) {
          state.busy = false;
          state.entries = (r && Array.isArray(r.entries)) ? r.entries : [];
          if (r && r.path != null) state.path = (r.path === '' ? '.' : r.path);
          draw(shell);
        }, function (e) {
          state.busy = false; state.err = (e && e.message) || '读取目录失败'; draw(shell);
        });
      }
      function loadFile(shell, rel, append) {
        state.busy = true; state.err = ''; state.view = 'preview'; state.filePath = rel;
        if (!append) { state.offset = 1; state.fileText = ''; }
        draw(shell);
        rpc('workspaceFiles/read', { workspaceFileScopeId: dshId, path: rel, range: { offset: state.offset, limit: 400 } }).then(function (r) {
          state.busy = false;
          var t = r && r.text != null ? String(r.text) : '';
          state.fileText = append ? (state.fileText + '\n' + t) : t;
          state.eof = !!(r && r.eof);
          state.offset = state.offset + ((r && r.lines) || 1);
          draw(shell);
        }, function (e) {
          state.busy = false; state.err = (e && e.message) || '无法预览该文件'; draw(shell);
        });
      }
      w.LayerStack.sheet({
        title: '工作区文件 · 本机 DSH',
        html: '<div class="ch-dfiles"><p class="ch-dmsg">正在读取目录…</p></div>',
        onMount: function (shell, handle) {
          activeFiles = { handle: handle };
          shell.addEventListener('click', function (e) {
            var b = e.target && e.target.closest ? e.target.closest('[data-df-crumb],[data-df-open],[data-df-back],[data-df-more],[data-df-ref],[data-df-refresh]') : null;
            if (!b) return;
            e.stopPropagation();
            if (b.hasAttribute('data-df-crumb')) { state.path = b.getAttribute('data-df-crumb') || '.'; state.view = 'list'; loadDir(shell); return; }
            if (b.hasAttribute('data-df-refresh')) { loadDir(shell); return; }
            if (b.hasAttribute('data-df-back')) { state.view = 'list'; draw(shell); return; }
            if (b.hasAttribute('data-df-more')) { loadFile(shell, state.filePath, true); return; }
            if (b.hasAttribute('data-df-ref')) {
              var ref = b.getAttribute('data-df-ref');
              var h2 = H();
              if (h2) h2.insertRef(ref);
              handle.close({ reason: 'ref' });
              if (h2 && typeof h2.closeToolbox === 'function') h2.closeToolbox();
              if (h2 && h2.toast) h2.toast('已把 @' + ref + ' 填入输入框');
              return;
            }
            if (b.hasAttribute('data-df-open')) {
              var isDir = b.getAttribute('data-df-dir') === '1', rel = b.getAttribute('data-df-rel');
              if (isDir) { state.path = rel; loadDir(shell); }
              else loadFile(shell, rel, false);
            }
          });
          loadDir(shell);
        },
        onClosed: function () { activeFiles = null; }
      });
    }).catch(function (e) {
      h.toast('无法打开工作区：' + ((e && e.message) || ''));
    });
  }

  // ---------- 受控终端面板（灵搭 LayerStack.sheet） ----------
  function stripAnsi(s) {
    return String(s || '').replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '').replace(/\r/g, '');
  }
  function handleTermEvent(ev) {
    if (!activeTerm || !ev.id || ev.id !== activeTerm.id) return;
    var out = activeTerm.outEl, stEl = activeTerm.statusEl, d0 = ev.data || {};
    if (!out) return;
    if (d0.type === 'snapshot') {
      out.textContent = stripAnsi(d0.screen || '');
    } else if (d0.type === 'output') {
      out.appendChild(d.createTextNode(stripAnsi(d0.data || '')));
      if (out.textContent.length > 160000) out.textContent = out.textContent.slice(-100000);
    } else if (d0.type === 'end') {
      out.appendChild(d.createTextNode('\n[终端会话已结束]\n'));
      if (stEl) stEl.textContent = '已结束';
      activeTerm.ended = true;
    }
    out.scrollTop = out.scrollHeight;
  }
  function openTerminalSheet(s) {
    var h = H();
    if (!w.LayerStack || !w.LayerStack.sheet) return;
    s = s || h.ensureCur();
    ensureSessionDsh(s).then(function (dshId) {
      w.LayerStack.sheet({
        title: '本机终端 · 受控会话',
        cls: 'ch-dterm-sheet',
        html: '<div class="ch-dterm"><div class="ch-dterm-bar"><span class="ch-dterm-st" data-dt-st>正在连接终端…</span><button type="button" class="ch-db sm" data-dt-key="\x03">Ctrl+C</button><button type="button" class="ch-db sm" data-dt-key="\t">Tab</button><button type="button" class="ch-db sm" data-dt-key="\x1b[A">↑</button></div>' +
          '<pre class="ch-dterm-out" data-dt-out></pre>' +
          '<div class="ch-dterm-inrow"><input type="text" data-dt-in placeholder="输入命令后回车，如 ls -la" autocomplete="off" autocapitalize="off"><button type="button" class="ch-db main" data-dt-send="1">发送</button></div>' +
          '<p class="wk-hint">关闭此面板会结束该终端进程；输入与输出都在本机沙箱内。</p></div>',
        onMount: function (shell, handle) {
          var out = shell.querySelector('[data-dt-out]'), inp = shell.querySelector('[data-dt-in]'), stEl = shell.querySelector('[data-dt-st]');
          var cur = { id: null, outEl: out, statusEl: stEl, ended: false };
          activeTerm = cur;
          function sendText(data) {
            if (!cur.id || cur.ended) return;
            req('dsh_term_input', { id: cur.id, data: data }).catch(function (e) {
              if (stEl) stEl.textContent = '输入失败：' + ((e && e.message) || '');
            });
          }
          function runCmd() {
            if (!inp) return;
            var v = inp.value;
            inp.value = '';
            if (!cur.id || cur.ended) { h.toast('终端尚未就绪'); return; }
            sendText(v + '\n');
          }
          shell.addEventListener('click', function (e) {
            var b = e.target && e.target.closest ? e.target.closest('[data-dt-key],[data-dt-send]') : null;
            if (!b) return;
            e.stopPropagation();
            if (b.hasAttribute('data-dt-key')) { sendText(b.getAttribute('data-dt-key')); if (inp) inp.focus(); }
            else if (b.hasAttribute('data-dt-send')) { runCmd(); if (inp) inp.focus(); }
          });
          if (inp) inp.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' || e.keyCode === 13) { e.preventDefault(); runCmd(); }
          });
          req('dsh_term_open', { sessionId: dshId, cols: 80, rows: 24 }, 40000).then(function (r) {
            var id = r && (r.id || r.termId);
            if (!id) throw new Error('终端未返回会话 ID');
            cur.id = String(id);
            if (stEl) stEl.textContent = '运行中 · 已连接';
            if (!shell.isConnected) { req('dsh_term_close', { id: cur.id }).catch(function () {}); }
          }, function (e) {
            if (stEl) stEl.textContent = '启动失败';
            out.textContent = '终端启动失败：' + ((e && e.message) || '请确认本机引擎已就绪');
          });
        },
        onClosed: function () {
          if (activeTerm && activeTerm.id) req('dsh_term_close', { id: activeTerm.id }).catch(function () {});
          activeTerm = null;
        }
      });
    }).catch(function (e) {
      h.toast('无法打开本机终端：' + ((e && e.message) || ''));
    });
  }

  // ---------- 输入区三态定位：空闲大圆麦克风 / 透明发送热区始终对齐 .ch-input 内部右侧 ----------
  // .ch-input 不是定位上下文，而 [data-chact=voice] 位于 .ch-composer-bar；这里量出 .ch-input 相对
  // .ch-composer 的几何并写入 CSS 变量（chat-dsh-fusion.css 的空闲规则消费），审批/提问卡出现时也不会漂到卡片上。
  var geomRaf = 0;
  function syncComposerGeom() {
    if (geomRaf) return;
    if (typeof w.requestAnimationFrame !== 'function') { applyComposerGeom(); return; }
    geomRaf = w.requestAnimationFrame(function () {
      geomRaf = 0;
      applyComposerGeom();
    });
  }
  function setGeomVar(st, name, px) {
    var v = (Math.round(px * 100) / 100) + 'px';
    if (st.getPropertyValue(name) !== v) st.setProperty(name, v);
  }
  function applyComposerGeom() {
    var layer = d.querySelector('.ch:not([hidden])');
    if (!layer) return;
    var composer = layer.querySelector('.ch-composer');
    var input = layer.querySelector('.ch-input');
    if (!composer || !input) return;
    var mic = composer.querySelector('.ch-composer-bar .ch-cbar-mic[data-chact="voice"]');
    var action = input.querySelector('.ch-action');
    if (!mic || !action) return;
    var pr = composer.getBoundingClientRect(), ir = input.getBoundingClientRect();
    if (!pr.width || !pr.height || !ir.width || !ir.height) return;
    var cs = w.getComputedStyle(composer);
    var bt = parseFloat(cs.borderTopWidth) || 0, br = parseFloat(cs.borderRightWidth) || 0;
    var micH = mic.offsetHeight || 36;
    var actH = action.offsetHeight || 34;
    // 目标：麦克风在 .ch-input 内右侧留 8px、与 .ch-input 上下居中；透明 .ch-action 与麦克风同心（点击热区重合）。
    var micRight = pr.right - br - ir.right + 8;
    var micTop = ir.top + ir.height / 2 - micH / 2 - (pr.top + bt);
    var actRight = pr.right - br - ir.right + 9;
    var actTop = ir.top + ir.height / 2 - actH / 2 - (pr.top + bt);
    var st = composer.style;
    setGeomVar(st, '--chf-idle-mic-top', micTop);
    setGeomVar(st, '--chf-idle-mic-right', micRight);
    setGeomVar(st, '--chf-idle-action-top', actTop);
    setGeomVar(st, '--chf-idle-action-right', actRight);
  }
  var geomBound = false;
  function installComposerGeom() {
    if (geomBound) return;
    geomBound = true;
    syncComposerGeom();
    w.addEventListener('resize', syncComposerGeom);
    w.addEventListener('orientationchange', syncComposerGeom);
    if (w.visualViewport && w.visualViewport.addEventListener) w.visualViewport.addEventListener('resize', syncComposerGeom);
    d.addEventListener('input', syncComposerGeom, true);
    d.addEventListener('focusin', syncComposerGeom, true);
    if (w.MutationObserver) {
      var mo = new w.MutationObserver(function () { syncComposerGeom(); });
      var root = d.querySelector('.ch') || d.body;
      mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class', 'style', 'data-state'] });
    }
  }

  // ---------- 导出 ----------
  function dshModelKeyFromVal(v) { return v; }
  // 真机排查诊断（不改变任何状态）：返回指定 DSH 会话的运行态、等待态、草稿数、最大事件序号、最近错误、最近处理事件
  function debugInfo(dshSessionId) {
    var rt = dshSessionId ? (rts[dshSessionId] || null) : null;
    var sFound = null;
    var h = H();
    if (h && dshSessionId) {
      var list = h.sessions() || [];
      for (var i = 0; i < list.length; i++) if (list[i] && list[i].dshSessionId === dshSessionId) { sFound = list[i]; break; }
    }
    var maxSeq = -1;
    if (rt) {
      if (typeof rt.maxSeq === 'number' && rt.maxSeq > maxSeq) maxSeq = rt.maxSeq;
      for (var k in rt.eventsBySeq) if (hasOwn(rt.eventsBySeq, k)) { var n = Number(k); if (n > maxSeq) maxSeq = n; }
    }
    return JSON.parse(JSON.stringify({
      running: !!(rt && rt.running),
      isWaiting: sFound ? isWaiting(sFound) : !!(rt && rt.running),
      drafts: rt ? Object.keys(rt.drafts || {}).length : 0,
      maxSeq: maxSeq,
      lastError: (rt && rt.lastError) || '',
      lastErrorRaw: (rt && rt.lastErrorRaw) || '',
      recent: (rt && rt.recent) || []
    }));
  }
  w.ChatDshFusion = {
    isDsh: function (s) { return !!(s && s.engine === 'dsh'); },
    enable: enable,
    resume: function (s) {
      if (!s || s.engine !== 'dsh' || !s.dshSessionId || switching(s)) return;
      var rt = getRt(s.dshSessionId);
      if (!rt.following && !rt.followPending) ensureSessionDsh(s).catch(function () {});
    },
    enableForCurrent: enableForCurrent,
    leave: leave,
    switching: switching,
    preferred: preferred,
    lastModel: lastModel,
    setPreferred: setPreferred,
    isBusy: isBusy,
    isWaiting: isWaiting,
    modelLabel: modelLabel,
    phoneRoute: phoneRoute,
    formatDshError: formatDshError,
    submit: submit,
    stop: stop,
    toolsHtml: toolsHtml,
    syncCards: function () { bindCardsBox(); renderCards(); },
    rebuildCurrent: function () { var h = H(); if (!h) return; var s = h.cur(); if (s && s.engine === 'dsh') rebuild(s); },
    pickModelValue: pickModelValue,
    dshPickerValue: dshPickerValue,
    pickerItems: pickerItems,
    warmCatalog: warmCatalog,
    cachedCatalog: function () { return catalogCache; },
    fillModelsSub: fillModelsSub,
    renderPermBox: renderPermBox,
    onSessionsRemoved: onSessionsRemoved,
    fetchPermissionPreset: fetchPermissionPreset,
    setPermissionPreset: setPermissionPreset,
    presetLabel: presetLabel,
    connectEngine: connectEngine,
    openFilesSheet: openFilesSheet,
    openTerminalSheet: openTerminalSheet,
    openImportSheet: openImportSheet,
    handlePayload: handlePayload,
    // 真机排查诊断：返回该 DSH 会话的实时运行态、草稿数、最大序号、最近错误与最近处理事件（环形，最多 30 条）
    _debugInfo: debugInfo,
    _internal: { conn: conn, rts: rts, localByLingda: localByLingda, approvals: approvals, questions: questions, getRt: getRt, rebuild: rebuild, renderCards: renderCards, syncComposerGeom: syncComposerGeom, applyComposerGeom: applyComposerGeom, permCache: permCache, permFailed: permFailed, permFetching: permFetching, removedSids: removedSids, onSessionsRemoved: onSessionsRemoved, fetchPermissionPreset: fetchPermissionPreset, setPermissionPreset: setPermissionPreset, presetLabel: presetLabel, refreshPermBox: refreshPermBox, forgetDshSession: forgetDshSession }
  };
  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', bindCardsBox);
  else bindCardsBox();
  installComposerGeom();
  installNativeHook();
})(window, document);
