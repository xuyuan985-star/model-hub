(function (w, d) {
  'use strict';
  // DSH 深度融合层：把本机 DSH 引擎（工具/文件/终端/子代理）直接接进灵搭助手对话。
  // 不开独立 DSH 页面、不开独立 Web 控制台；会话就是灵搭会话，气泡/卡片/弹层全用灵搭原生组件。

  var PREF_KEY = 'lingda.dsh.enginePref';
  var LAST_MODEL_KEY = 'lingda.dsh.lastModel';
  var DEFAULT_MODEL_KEY = 'lingda.dsh.defaultModel';
  var conn = { wanted: false, connecting: null, lastError: '', progress: 0, phaseText: '', pollTimer: null };
  var rts = {};                    // dshSessionId -> runtime {eventsBySeq, cursor, drafts, draftOrder, running, following, modelSel, proj}
  var localByLingda = {};          // Per-chat in-flight requests and transient operation state
  var approvals = {};              // eventId -> card
  var answeredApprovals = new Set(); // 重连可能重放已应答的 waterfall UUID
  var questions = {};              // eventId -> card
  var questionTimers = {};
  var cardTimer = null, cardsDirty = false;
  var catalogCache = null, catalogAt = 0, catalogReq = null;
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
    // Imports are a catalogue, never permission to use the first credential.
    var api=sharedApi(), saved=api && importedServices()[api.id];
    return saved && saved.route===api.provider && api.available && api.model ?
      {provider:api.provider,model:api.model} : null;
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
  function lastModel() {
    var api=sharedApi();
    return api ? (api.available && api.model ? apiTarget(api) : null) : parseRouteModel(lsGet(LAST_MODEL_KEY));
  }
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
  // Keep only offsets into the existing visible reason and references to tool
  // cards. A draft may predate calls that were already replayed from the log.
  function activity(msg, item, seq) {
    var list = msg.activityOrder || (msg.activityOrder = []);
    item.seq = seq;
    if (item.tool) {
      var prior = list.findIndex(function (x) { return x.tool === item.tool; });
      if (prior >= 0) {
        if (list[prior].seq <= seq) return;
        list.splice(prior, 1);
      }
    }
    var at = list.length;
    while (at && list[at - 1].seq > seq) at--;
    list.splice(at, 0, item);
  }
  function appendReason(msg, value, separator, seq) {
    if (!value) return;
    if (msg.reason) msg.reason += separator;
    var from = msg.reason.length;
    msg.reason += value;
    activity(msg, {from:from, to:msg.reason.length}, seq);
  }
  function getRt(dshId) {
    if (!rts[dshId]) {
      rts[dshId] = {
        dshId: dshId, eventsBySeq: {}, cursor: -1, drafts: {}, draftOrder: [],
        running: false, runningSeq: -1, following: false, followTries: 0, modelSel: null, proj: null,
        followTimer: null, paintTimer: null, lastSeqSeen: -1,
        // 真机排查用：最近处理事件环形缓冲（最多 30 条）、最近一次 turn/end error 文本、本轮开始时刻
        recent: [], recentKeys: {}, lastError: '', lastErrorRaw: '', maxSeq: -1, turnStartAt: 0
      };
    }
    return rts[dshId];
  }
  function localOf(lid) {
    if (!localByLingda[lid]) localByLingda[lid] = { pending: [] };
    return localByLingda[lid];
  }

  // ---------- 引擎连接与 Linux 初始化进度 ----------
  function startProgPoll() {
    stopProgPoll();
    var owner = conn.connecting, pending = false;
    conn.started = Date.now();
    conn.pollTimer = w.setInterval(function () {
      if (pending || owner !== conn.connecting) return;
      pending = true;
      req('dsh_state', {}, 8000).then(function (st) {
        pending = false;
        if (!st || conn.connecting !== owner) return;
        if (st.value && typeof st.value === 'object') st = st.value;
        if (st.linuxReady) conn.progress = 0;
        else if (st.progress != null && !isNaN(+st.progress)) {
          var p = +st.progress;
          // Android reports whole percentages. 1 means 1%, not complete.
          conn.progress = Math.max(0, Math.min(100, Math.round(p > 0 && p < 1 ? p * 100 : p)));
        }
        conn.phaseText = st.installPhase && !st.linuxReady ? String(st.installPhase) : '正在启动本机 DSH 引擎';
        updateStatusLine();
      }, function () { pending = false; });
    }, 1500);
  }
  function stopProgPoll() {
    if (conn.pollTimer) w.clearInterval(conn.pollTimer);
    conn.pollTimer = null;
    conn.started = conn.progress = 0;
    updateStartupHints();
  }
  function updateStartupHints() {
    var slots = d.querySelectorAll('[data-dsh-startup]');
    var showing = !!(conn.started && conn.connecting);
    for (var i = 0; i < slots.length; i++) {
      var slot = slots[i];
      slot.hidden = !showing;
      if (showing) slot.textContent = startupLabel() + '，可先返回。';
    }
  }
  function startupLabel() {
    var label = conn.phaseText || '正在连接本机 DSH 引擎';
    return label + (conn.progress ? ' ' + conn.progress + '%' : '');
  }
  function refreshToolbox() {
    if (w.Workbench && w.Workbench.refreshDshState) w.Workbench.refreshDshState();
  }
  function ensureConnected() {
    if (conn.connecting) return conn.connecting;
    conn.wanted = true;
    conn.lastError = '';
    conn.connecting = req('dsh_state', {}, 8000).then(function (st) {
      // Transport open can precede the ready handshake. Legacy bridges
      // omitted ready, but an explicit false must block session RPCs.
      if (st && st.connected && st.ready !== false) return st;
      apiReady=null;
      conn.phaseText = '正在启动本机 DSH 引擎';
      startProgPoll();
      updateStatusLine();
      var starting = req('dsh_connect', {}, 600000);
      refreshToolbox();
      return starting;
    }).then(function (r) {
      conn.connecting = null;
      conn.phaseText = '';
      conn.progress = 0;
      conn.lastError = '';
      stopProgPoll();
      renderCards();

      warmCatalog(false);
      refreshToolbox();
      return r;
    }, function (e) {
      conn.connecting = null;
      conn.phaseText = '';
      conn.lastError = (e && e.message) ? e.message : '本机 DSH 启动失败';
      stopProgPoll();
      refreshToolbox();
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
    var h = H(), internal = w.Chat && w.Chat._internal;
    if (!h || !internal || !h.dshServiceRoot) return [];
    var cfg = internal.cfg || {}, list = Array.isArray(cfg.apiServices) ? cfg.apiServices : [];
    var selected = internal.activeSecretId && internal.activeSecretId();
    var out = [], seen = Object.create(null);
    function collect(s, ordinal) {
      if (!s || !s.id || seen[s.id] || !s.base || h.dshServiceRoot(s.base) !== s.base) return;
      try { if (!w.Native || !w.Native.hasSecret || !w.Native.hasSecret(s.id)) return; } catch (_) { return; }
      seen[s.id] = true;
      var host = new URL(s.base).host;
      var label = String(s.label || host);
      if (s.id !== 'chat_api' && label === host) label += ' · 接口 ' + ordinal;
      out.push({ id: String(s.id), base: String(s.base), label: label, active: selected === s.id });
    }
    list.forEach(function (svc, i) { collect(svc, i + 1); });
    // Legacy chat_api may only use its own configured address. Never pair
    // a stale legacy credential with the URL of another selected service.
    if (selected === 'chat_api' && !seen.chat_api) {
      collect({id:'chat_api', base:h.dshServiceRoot(cfg.baseUrl), label:cfg.providerLabel || '当前对话 API'});
    }
    return out;
  }
  function importedServices() {
    try {
      var data = JSON.parse(lsGet('lingda.dsh.imported') || '{}');
      if (data && typeof data === 'object' && !Array.isArray(data)) return data;
    } catch (_) {}
    return {};
  }
  function refreshImportedCatalog() {
    // An existing read may predate the native settings write.
    return Promise.resolve(catalogReq).catch(function () {}).then(function () {
      catalogAt = 0;
      return warmCatalog(true);
    }).then(function (ok) {
      var box = d.getElementById('chDshCat');
      if (ok && box && box.parentNode) fillModelsSub(box.parentNode);
      return ok;
    });
  }
  var importTasks = Object.create(null);
  function doImportService(svc) {
    var key = JSON.stringify([svc.id,svc.base]);
    if (importTasks[key]) return importTasks[key];
    var args = { serviceId: svc.id, base: svc.base };
    // Preserve the legacy chat_api route and disambiguate same-host accounts.
    if (/^svc_[a-z0-9]+_[a-z0-9]+$/.test(svc.id)) {
      args.route = 'lingda-' + svc.id.replace(/_/g, '-');
      args.displayName = svc.label;
    }
    var task = req('dsh_import_service', args, 120000).then(function (r) {
      if (!r || r.ok === false || !Number.isInteger(r.modelCount) || r.modelCount <= 0) {
        throw new Error('没有获取到可用模型，请检查接口设置');
      }
      if (r.route) {
        var linked = importedServices();
        linked[svc.id] = { route:r.route, defaultModel:r.defaultModel, modelCount:r.modelCount, ts:Date.now() };
        lsSet('lingda.dsh.imported', JSON.stringify(linked));
      }
      return refreshImportedCatalog().then(function (updated) {
        return {modelCount:r.modelCount, updated:updated};
      });
    });
    importTasks[key] = task;
    function clear() { delete importTasks[key]; }
    task.then(clear, clear);
    return task;
  }
  function openImportSheet() {
    if (!w.LayerStack || !w.LayerStack.sheet || !H()) return;
    var cands = candidateServices(), linked = importedServices(), owner = H().cur();
    var bodyHtml = '<div class="ch-dimp">' +
      (cands.length ? '<p class="wk-hint">选一个已保存的接口，就能在 DSH 使用它的模型。无需再填密钥。</p>' +
      '<div class="ch-dimp-list">' + cands.map(function (c, i) {
        var route = linked[c.id] && linked[c.id].route;
        var known = route && (!catalogCache || catalogCache.groups.some(function (g) { return g && g.id === route; }));
        return '<button type="button" class="ch-drow" data-dimp="' + i + '"><span class="ch-drow-t"><b data-no-i18n>' +
          esc(c.label) + '</b><small data-no-i18n>' + esc(c.base) + '</small></span><span class="ch-drow-go">' +
          (known ? '更新模型' : '导入 ›') + '</span></button>';
      }).join('') + '</div>' : '<p class="wk-hint">还没有可导入的接口。请先添加并保存一个模型接口。</p>') +
      '<p class="ch-dimp-msg" role="status"></p>' +
      '<button type="button" class="ch-db wide main" data-dimp-refresh hidden>刷新模型</button>' +
      '<button type="button" class="ch-db wide main" data-dimp-done hidden>返回模型列表</button>' +
      '<button type="button" class="ch-db wide" data-dimp-settings>' + (cands.length ? 'API 设置' : '去 API 设置添加接口') + '</button></div>';
    w.LayerStack.sheet({
      title: '导入灵搭模型接口',
      html: bodyHtml,
      onMount: function (shell, handle) {
        var msg = shell.querySelector('.ch-dimp-msg');
        var retry = shell.querySelector('[data-dimp-refresh]'), done = shell.querySelector('[data-dimp-done]');
        var settings = shell.querySelector('[data-dimp-settings]');
        var rows = shell.querySelectorAll('[data-dimp]');
        function live() { return handle.isOpen() && H() && H().cur() === owner; }
        function busy(flag) {
          settings.disabled = retry.disabled = flag;
          for (var j = 0; j < rows.length; j++) rows[j].disabled = flag || rows[j].dataset.saved === '1';
        }
        function result(updated, label) {
          if (!live()) return;
          busy(false);
          retry.hidden = updated;
          done.hidden = !updated;
          msg.textContent = updated ? label : '接口已导入，请刷新模型列表';
        }
        settings.onclick = function () {
          if (!live()) return;
          handle.close();
          H().showApiSettings();
        };
        done.onclick = function () { if (live()) handle.close(); };
        retry.onclick = function () {
          if (!live() || retry.disabled) return;
          busy(true);
          msg.textContent = '正在读取 DSH 模型…';
          refreshImportedCatalog().then(function (ok) { result(ok, '模型列表已刷新'); });
        };
        shell.addEventListener('click', function (e) {
          var b = e.target.closest && e.target.closest('[data-dimp]');
          if (!b || b.disabled || !live()) return;
          var c = cands[+b.getAttribute('data-dimp')];
          if (!c) return;
          busy(true);
          retry.hidden = done.hidden = true;
          msg.textContent = '';
          b.querySelector('.ch-drow-go').textContent = '导入中…';
          doImportService(c).then(function (r) {
            if (!live()) return;
            b.dataset.saved = '1';
            b.querySelector('.ch-drow-go').textContent = '已导入';
            result(r.updated, '已导入 ' + r.modelCount + ' 个模型到本机 DSH');
          }, function (err) {
            if (!live()) return;
            busy(false);
            b.querySelector('.ch-drow-go').textContent = '重试 ›';
            msg.textContent = '导入失败：' + ((err && err.message) || '请检查接口地址与密钥');
          });
        });
      }
    });
  }
  // ---------- 模型目录与选择 ----------
  function loadCatalog(force) {
    if (catalogReq) return catalogReq;
    if (!force && catalogCache && Date.now() - catalogAt < 60000) return Promise.resolve(catalogCache);
    // WorkHost uses models/catalog first and supports older engines too.
    catalogReq = rpc('session/modelCatalog', {}).then(function (cat) {
      catalogReq = null;
      if (!cat || !Array.isArray(cat.groups)) throw new Error('未能读取模型列表');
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
  function warmCatalog(force) { return loadCatalog(force).then(function () { return true; }, function () { return false; }); }
  function findModelName(provider, model) {
    if (!catalogCache || !catalogCache.groups) return '';
    for (var i = 0; i < catalogCache.groups.length; i++) {
      var g = catalogCache.groups[i];
      if (!g || !Array.isArray(g.models)) continue;
      for (var j = 0; j < g.models.length; j++) {
        var m = g.models[j];
        if (m && g.id === provider && m.id === model) return m.name || m.id;
      }
    }
    return '';
  }
  // Freeze the provider and model for a phone turn. Never use the human-readable picker label as a model ID.
  // A session's recorded model describes past work. Only the host's current
  // personal API may choose the next route when a shared API is configured.
  var apiReady=null, apiWrite=Promise.resolve();
  function sharedApi() { var h=H(); return h && h.sharedApi ? h.sharedApi() : null; }
  function sameApi(api) {
    var now=sharedApi();
    return api ? !!now && api.stamp===now.stamp : !now;
  }
  function apiTarget(api) {return {provider:api.provider,model:api.model};}
  function matchesApi(value,api) {return !!value && value.provider===api.provider && value.model===api.model;}
  function checkApi(s,sid,api) {
    if (s.engine!=='dsh' || s.dshSessionId!==sid || removedSids[sid] || localOf(s.id).removed ||
        !api.available || !api.model || !sameApi(api)) throw new Error('接口已变化');
  }
  function installApi(s,sid,api) {
    // One mutation at a time, including sends from other conversations.
    // Re-read mutable usage-account credentials in native code each time.
    var task=apiWrite.then(function(){
      checkApi(s,sid,api);
      if (apiReady===api.stamp && !api.account) return;
      apiReady=null;
      var args={shared:true,serviceId:api.id,base:api.base,model:api.model,
        route:api.provider,displayName:api.label,models:H().apiModels()};
      return req('dsh_import_service',args,120000).then(function(r){
        if(!r || r.ok===false || r.route!==api.provider || r.defaultModel!==api.model || !(r.modelCount>0))
          throw new Error('未能确认接口');
        checkApi(s,sid,api);
        apiReady=api.stamp;
        catalogAt=0;
      });
    });
    apiWrite=task.catch(function(){});
    return task;
  }
  function readApiSelection(sid) {
    return rpc('session/projections',{request:{sessionId:sid}}).then(function(res){
      var value=res && (res.value || res);
      var values=value && (value.values || value.projections && value.projections.values);
      var sel=values && values.modelSelection;
      return sel && sel.next;
    });
  }
  function bindApi(s,sid,api) {
    var rt=getRt(sid),loc=localOf(s.id);
    return installApi(s,sid,api).then(function(){
      checkApi(s,sid,api);
      // Don't queue a steer as a fresh turn when the current selection already matches.
      if (rt.apiStamp===api.stamp && matchesApi(rt.modelSel,api)) return readApiSelection(sid);
    }).then(function(current){
      checkApi(s,sid,api);
      if(matchesApi(current,api))return current;
      return applyModel(sid,apiTarget(api),true);
    }).then(function(accepted){
      checkApi(s,sid,api);
      if(!matchesApi(accepted,api))throw new Error('模型选择未生效');
      if (!matchesApi(s.dshModel,api)) loc.hostIntroduced=false;
      s.dshModel=apiTarget(api);
      rt.apiStamp=api.stamp;
      return sid;
    }).catch(function(err){
      if(apiReady===api.stamp)apiReady=null;
      throw err;
    });
  }
  function syncApi(s) {
    var h=H(),api=sharedApi();
    if(!api || !s || s.engine!=='dsh')return;
    var loc=localOf(s.id);
    loc.hostIntroduced=false;
    if (!api.available || !api.model || !s.dshSessionId) return;
    var ticket={failed:false};
    loc.selection=ticket;
    h.syncHeader();
    function finish(failed){
      if(loc.selection!==ticket || loc.removed)return;
      ticket.failed=failed;
      loc.selection=null;
      if(!sameApi(api))return;
      if(!failed)h.save();
      if(h.cur()===s){
        h.render();
        if(failed)h.toast((h.secretProblem && h.secretProblem()) || '本机 DSH 未确认新接口，发送前会重新检查');
        else h.toast('已切换到 '+api.model);
      }
    }
    return enqueue(s,function(){
      if(!sameApi(api))return;
      return ensureSessionDsh(s,true).then(function(sid){return bindApi(s,sid,api);});
    }).then(function(){finish(false);},function(){finish(true);});
  }
  function phoneSelection(s) {
    var api=sharedApi();
    if(api)return api.available && api.model ? apiTarget(api) : {provider:'', model:''};
    var rt = s.dshSessionId && rts[s.dshSessionId];
    var pick = s.dshModel || (rt && rt.modelSel) || (catalogCache && catalogCache.default) || readBaseDefaultModel();
    return pick && pick.model && pick.provider ? { provider: pick.provider, model: pick.model } : {provider:'', model:''};
  }
  function phoneRoute(s, serviceFor) {
    var api=sharedApi(),selected = phoneSelection(s), sid = s.dshSessionId || '', stopped = false, active = '', mode = '';
    var direct = selected.provider && serviceFor(selected.provider, selected.model);
    var id = JSON.stringify(['dsh', s.id, selected.provider, selected.model, direct && direct.id]);
    function current() {
      if (stopped || !H() || H().cur() !== s || s.engine !== 'dsh' || switching(s) || isBusy(s)) return false;
      if (sid && sid !== s.dshSessionId) return false;
      if (!sameApi(api) || api && (!api.available || !api.model)) return false;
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
          if (api) {
            await enqueue(s,function(){return bindApi(s,sid,api);});
            if (!current()) return stale();
          }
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
    var api=sharedApi();
    if(api)return api.available?(api.model||'请选择模型'):'请检查 API 设置';
    s = s || (H() && H().cur());
    if (s && s.dshModel && s.dshModel.model) return findModelName(s.dshModel.provider, s.dshModel.model) || s.dshModel.model;
    var rt = s && s.dshSessionId ? rts[s.dshSessionId] : null;
    if (rt && rt.modelSel && rt.modelSel.model) return findModelName(rt.modelSel.provider, rt.modelSel.model) || rt.modelSel.model;
    // The original reset target can differ from what the engine would
    // actually use for a new chat without a selection.
    var chosen = phoneSelection(s || {});
    return chosen.model || '默认模型';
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
        httpCode='402';
        err = H().billingError(hay);
      } else if (httpCode === '401' || hay.indexOf('invalid_api_key') >= 0 || hay.indexOf('invalid authentication') >= 0 || hay.indexOf('unauthorized') >= 0 || hay.indexOf('authentication_error') >= 0) {
        httpCode='401';
        err = sharedApi() ? '密钥未通过验证（401），请核对 API Key。' : '模型接口鉴权失败（401）：请检查 DSH 模型密钥是否正确或已过期。';
      } else if (httpCode === '403' || hay.indexOf('forbidden') >= 0 || hay.indexOf('permission_denied') >= 0 || hay.indexOf('access denied') >= 0) {
        httpCode='403';
        err = '模型接口拒绝访问（403）：当前账号或模型未开通权限。';
      } else if (httpCode === '404') {
        err = '未找到模型或对话接口（404），请核对模型 ID 和地址。';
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
      return { err: err, rawFull: rawFull, httpCode:Number(httpCode)||0 };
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
  function providerName(id, label) {
    if (label && !/^(lingda-svc-|svc_)/i.test(label)) return String(label);
    var links = importedServices();
    var cands=candidateServices();
    for(var i=0;i<cands.length;i++){
      var svc=cands[i], link=links && links[svc.id];
      if (link && link.route===id || id==='lingda-'+svc.id.replace(/_/g,'-')) {
        if (svc.label!==svc.id) return svc.label;
        try {return new URL(svc.base).host;} catch (_) {}
      }
    }
    return /^(lingda-svc-|svc_)/i.test(id) ? '已导入的接口' : id || '引擎默认线路';
  }
  function pickerItems(session) {
    // DSH can write the last selection into catalog.default. The reset
    // action uses the original default, so the badge must use it too.
    var base = readBaseDefaultModel() || (catalogCache && catalogCache.default);
    var items = [{ value: '__dsh__default__', label: '本机 DSH 默认模型', literalSub: !!(base && base.model), sub: base && base.model ? findModelName(base.provider, base.model) || base.model : '使用引擎默认线路', group: '本机 DSH' }];
    var preferred = [], selected = session && session.engine === 'dsh' && session.dshModel;
    var seen=Object.create(null);
    if (catalogCache && Array.isArray(catalogCache.groups)) {
      for (var i = 0; i < catalogCache.groups.length; i++) {
        var g = catalogCache.groups[i];
        if (!g || !g.id || !Array.isArray(g.models)) continue;
        var gn = providerName(g.id,g.name);
        for (var j = 0; j < g.models.length; j++) {
          var m = g.models[j];
          if (!m || !m.id) continue;
          var value='__dsh__' + encodeURIComponent(String(g.id)) + '/' + encodeURIComponent(String(m.id));
          if(seen[value])continue;
          seen[value]=true;
          var mine = selected && selected.provider === g.id;
          var item = {
            value:value, providerId:g.id, modelId:String(m.id), literalLabel:true,
            keywords:String(m.id) + ' ' + (w.I18n ? w.I18n.t(gn) : gn),
            label: m.name || m.id,
            sub: gn,
            group: 'DSH · ' + gn,
            badge: base && m.id === base.model && g.id === base.provider ? '默认' : ''
          };
          if (mine && selected.model === m.id) preferred.unshift(item);
          else if (mine) preferred.push(item);
          else items.push(item);
        }
      }
    }
    return [items[0]].concat(preferred, items.slice(1));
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
  function applyModel(sid, target, strict) {
    return rpc('session/selectModel', { request: { sessionId: sid, provider: target.provider, model: target.model } }).then(function (res) {
      var value = res && (res.value || res);
      var pick = value && value.selected;
      if (strict && (res && res.ok===false || value && value.error)) throw new Error('切换模型失败');
      if (strict && !pick) return readApiSelection(sid);
      return pick && pick.provider && pick.model ? pick : strict ? null : target;
    }).then(function(accepted){
      if (strict && !matchesApi(accepted,target))throw new Error('本机模型不一致');
      var result = {provider:accepted.provider,model:accepted.model};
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
    if(w.AccountRoutes&&w.AccountRoutes.active())return h.toast('请先切回个人设置，未切换工作模型。');
    var s = h.prepareDsh ? h.prepareDsh() : h.ensureCur(), loc = localOf(s.id);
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
        loc.hostIntroduced = false;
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
    if(sharedApi()){H().showModels();return;}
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
    // A local deletion is final even if the process stops before the Host
    // receives it. Keep only its ID until the Host confirms deletion.
    var deletionKey = 'lingda.dsh.deleting.' + sid;
    lsSet(deletionKey, '1');
    var rt = rts[sid];
    if (rt) {
      if (rt.errorNotice) w.clearTimeout(rt.errorNotice);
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
          if (res && res.ok) {
            try { w.localStorage.removeItem(deletionKey); } catch (_) {}
            return null;
          }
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
    if (pv === 'danger-full-access') return '本会话可直接运行命令、读写和删除文件。手机操作仍需单独授权。';
    if (pv === 'read-only') return '可查看和分析文件，修改前需要确认。';
    return '可修改工作区文件，部分命令需要确认。';
  }
  function permOfList(value, sid) {
    var items = (value && Array.isArray(value.items)) ? value.items : value;
    if (!Array.isArray(items)) return null;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || String(it.sessionId) !== String(sid)) continue;
      if (it.projections && it.projections.kind === 'cached') return null;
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
  function fetchPermissionPreset(s, refresh) {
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
      return readPermission(sid, !!refresh);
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
      renderCards();
      return ok;
    });
    refreshPermBox();
    renderCards();
    return ticket.done;
  }
  function refreshPermBox() {
    var nodes = d.querySelectorAll('#chDshPermBox, #wkDshPermBox');
    for (var i = 0; i < nodes.length; i++) { try { renderPermBox(nodes[i]); } catch (e) {} }
    var quick = d.querySelector('.ch-body [data-dsh-permission-label]');
    if (quick && H()) {
      var session = H().cur(), label = livePermission(session);
      if (label) quick.textContent = label;
      var btn = quick.parentNode.querySelector('[data-chact="dshPermission"]');
      if (btn) btn.disabled = !!(session && localByLingda[session.id] && localByLingda[session.id].permission);
    }
  }
  function livePermission(s) {
    if (!s || s.engine !== 'dsh') return '';
    var loc = localByLingda[s.id], last = s.msgs && s.msgs[s.msgs.length - 1];
    if (last ? !last.dshPermission : !loc || !loc.queriedPermission) return '';
    if (loc && loc.permission) return '正在切换执行权限…';
    var pv = permCache[s.dshSessionId], label = presetLabel(pv);
    var changed = last ? last.dshNotice === '执行权限已切换为 ' + label : loc.queriedPermission === 'set';
    return (changed && isPermPreset(pv) ? '执行权限已切换为 ' : '当前执行权限：') + label;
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
    // Merely opening the toolbox must not create a session or start Linux.
    var asleep = !pv && !pending && (!sid || (node.id === 'wkDshPermBox' && !node._engineReady));
    var reading = !pending && !pv && !failed && !asleep;
    var label = pending ? '正在切换…' : (reading ? '正在读取…' : presetLabel(pv));
    var hint = pending ? '正在与本机引擎核对权限' : pv ? permHint(pv) : (failed ? '暂时无法确认当前权限，点此可手动切换' : '正在读取当前会话的权限预设…');
    if (asleep) { label = '设置权限'; hint = '仅对本会话生效。'; }
    node.innerHTML = node.id==='wkDshPermBox'?
      '<button type="button" class="wk-option ch-dperm-btn" data-chf-perm="open"'+(pending?' disabled':'')+'><span>DSH 执行权限</span><b>'+(asleep?'':'当前：')+esc(label)+'</b>'+w.LingdaIcon('arrow')+'</button>':
      '<div class="ch-dperm-title">DSH 执行权限 · 本会话</div>' +
      '<button type="button" class="wk-option ch-dperm-btn" data-chf-perm="open"' + (pending ? ' disabled' : '') + '><span>'+(asleep?'':'当前：')+'<b>' + esc(label) + '</b><small>' + esc(hint) + '</small></span><b class="ch-dperm-go" aria-hidden="true">›</b></button>';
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
    if (!s || s.engine !== 'dsh' || !H() || H().cur() !== s) return;
    if (localByLingda[s.id] && localByLingda[s.id].permission) return;
    if (!w.LayerStack || typeof w.LayerStack.picker !== 'function') return;
    var sid = s.dshSessionId ? String(s.dshSessionId) : '';
    var curPv = (sid && isPermPreset(permCache[sid])) ? permCache[sid] : '';
    w.LayerStack.picker({
      title: '执行权限（本机 DSH）',
      cls: 'ch-permission-picker',
      value: curPv,
      items: [
        { value: 'read-only', label: '只读', icon: w.LingdaIcon('list'), sub: '适合查看和分析文件。修改前需要批准。' },
        { value: 'workspace-write', label: '工作区写入', icon: w.LingdaIcon('folder'), badge: '默认', sub: '可以修改工作区文件。访问其他位置或运行部分命令时会询问。' },
        { value: 'danger-full-access', label: '完整权限', icon: w.LingdaIcon('key'), sub: '本会话可直接执行命令、读写和删除可访问的文件。手机操作仍单独授权。' }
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
    var box=subEl.querySelector('#chDshCat'), h=H();
    if (!box || !h) return;
    var owner=h.cur(), search=subEl.querySelector('#chModelSearch');
    var reload=subEl.querySelector('[data-dsh-reload]'), source=subEl.querySelector('#chDshSource');
    var initial=subEl.querySelector('.ch-ddefault');
    var revision=box._revision=(box._revision||0)+1;
    var expanded=!!box._expanded, loading=false, failed=false;
    function current(){
      return box.isConnected && box._revision===revision && owner===h.cur();
    }
    function filter() {
      if (!current()) return;
      var q=search?search.value.trim().toLowerCase():'';
      var rows=box.querySelectorAll('[data-chpick="dshModel"]'), count=0, same=!!(source && box._provider);
      for(var i=0;i<rows.length;i++){
        var row=rows[i], matched=!q || row._match.indexOf(q)>=0;
        if(matched)count++;
        row.hidden=!matched || !q && !expanded && count>5;
        if(!row.hidden && row._provider!==box._provider)same=false;
      }
      // A single route is already named above. Restore every label on mixed results.
      box.classList.toggle('ch-one-route',same);
      var more=box.querySelector('[data-dsh-more]'), noMatches=box.querySelector('[data-dsh-empty]');
      if(more)more.hidden=!!q;
      if(noMatches)noMatches.hidden=!q || !!count;
      if(initial)initial.hidden=!!q && initial.textContent.toLowerCase().indexOf(q)<0;
    }
    function paint() {
      if(!current())return;
      var items=pickerItems(owner).slice(1), selected=dshPickerValue(owner);
      var index=items.findIndex(function(it){return it.value===selected;});
      if(source && owner) {
        var route = phoneSelection(owner);
        box._provider = route.provider;
        var group = catalogCache && catalogCache.groups.find(function(g){return g && g.id === route.provider;});
        source.textContent = route.provider ? '当前接口 · ' + providerName(route.provider,group && group.name) : '引擎默认线路';
      }
      var hint=failed?(items.length?'列表刷新失败，正在显示上次的结果':'模型列表暂时不可用，请点刷新'):
        loading&&!items.length?'正在读取 DSH 模型…':
        !items.length?'还没有可选模型。可导入已保存的接口。':
        owner.dshModel && index<0 && owner.engine==='dsh'?'列表中没有当前模型，可刷新或重新导入接口。':'';
      box.innerHTML=(hint?'<p class="ch-dcatalog-note" role="status">'+esc(hint)+'</p>':'')+
        items.map(function(it,i){
          var on=it.value===selected;
          return '<button class="wk-option ch-dmodel'+(on?' selected':'')+'" type="button" data-chpick="dshModel" data-chpv="'+
            esc(it.value.slice(7))+'" aria-pressed="'+on+'" aria-labelledby="chdm'+i+' chdp'+i+'"><span><span id="chdm'+i+'" data-no-i18n>'+esc(it.label)+'</span><small id="chdp'+i+'">'+esc(it.sub)+'</small></span>'+
            (on?'<b class="wk-checked">✓</b>':'')+'</button>';
        }).join('')+
        (items.length?'<p class="ch-dcatalog-note" data-dsh-empty hidden>本机 DSH 中没有匹配的模型</p>':'')+
        (items.length>5?'<button class="wk-link ch-dmore" type="button" data-dsh-more aria-expanded="'+expanded+'"></button>':'');
      var rows=box.querySelectorAll('[data-chpick="dshModel"]');
      items.forEach(function(it,i){
        rows[i]._match=(it.label+' '+it.keywords+' '+it.sub).toLowerCase();
        rows[i]._provider=it.providerId;
      });
      var more=box.querySelector('[data-dsh-more]');
      if(more){
        function label(){
          more.setAttribute('aria-expanded',String(expanded));
          more.textContent=expanded?'收起模型列表':'显示全部模型（'+items.length+'）';
        }
        label();
        more.onclick=function(){
          expanded=box._expanded=!expanded;
          label();filter();
          if(!expanded)box.scrollIntoView({block:'nearest'});
        };
      }
      filter();
    }
    function read(force){
      if(!current() || loading)return;
      loading=true;failed=false;
      if(reload){reload.disabled=true;reload.textContent='读取中…';}
      paint();
      function finish(error){
        if(!current())return;
        loading=false;failed=!!error;
        if(reload){reload.disabled=false;reload.textContent=failed?'重试':'刷新';}
        paint();
      }
      loadCatalog(force).then(function(){finish(false);},function(){finish(true);});
    }
    if(reload)reload.onclick=function(){read(true);};
    if(search){
      if(search._dshFilter)search.removeEventListener('input',search._dshFilter);
      search.__dshFilterBound=true;search._dshFilter=filter;
      search.addEventListener('input',filter);
    }
    var permNode=subEl.querySelector('#chDshPermBox');
    if(!permNode){
      permNode=d.createElement('div');permNode.id='chDshPermBox';permNode.className='ch-dperm';
    }
    if(permNode.nextSibling!==box && box.parentNode)box.parentNode.insertBefore(permNode,box);
    renderPermBox(permNode);
    if (owner.engine === 'dsh' || catalogReq || catalogCache) read(false);
    else if (reload) reload.textContent = '查看模型';
  }

  // ---------- 启用 / 会话绑定 / 事件流 ----------
  function ensureSessionDsh(s, selecting) {
    if (!s) return Promise.reject(new Error('没有当前对话'));
    var loc = localOf(s.id);
    if (loc.binding) return loc.binding;
    var last = (selecting || sharedApi()) ? null : (hasOwn(s, 'dshModel') ? s.dshModel : lastModel());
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
          if (H() && H().cur() === s) refreshPermBox();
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
    if (rt.followTimer) { w.clearTimeout(rt.followTimer); rt.followTimer = null; }
    var ticket = rt.followPending = {};
    return req('dsh_follow', { sessionId: dshId, maxMessages: 80 }, 40000).then(function () {
      if (rts[dshId] !== rt || rt.followPending !== ticket) return;
      rt.followPending = null;
      rt.following = true;
      rt.followTries = 0;
    }, function () {
      if (rts[dshId] !== rt || rt.followPending !== ticket) return;
      rt.followPending = null;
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
    var s = h.ensureCur();
    if (s.engine !== 'dsh' && h.hasPicture && h.hasPicture(s)) {
      h.toast('请先移除待发送的图片');
      return Promise.resolve(null);
    }
    if (w.AccountRoutes && w.AccountRoutes.active()) {
      h.toast('请先选择自己的 API 或离线模型，账号授权不会转给工作工具');
      return Promise.resolve(null);
    }
    return enable(s, silent).catch(function () { return null; });
  }
  function enable(s, silent) {
    if(w.AccountRoutes&&w.AccountRoutes.active())return Promise.reject(Error('工作模式需要个人授权'));
    var h = H();
    if (!h) return Promise.reject(new Error('对话未就绪'));
    if (typeof w.workRequest !== 'function') {
      if (!silent) h.toast('当前安装包未包含本机 DSH 引擎');
      return Promise.reject(new Error('未接入本机 DSH 引擎'));
    }
    // A local-only conversation may contain a draft or history. Explicit
    // entry into DSH must cross the same boundary as choosing a cloud model.
    if (s.engine !== 'dsh' && h.cur() === s && h.prepareDsh) s = h.prepareDsh();
    var had = s.engine === 'dsh';
    s.engine = 'dsh';
    setPreferred(true);
    if(!had && h.syncHeader && h.cur()===s)h.syncHeader();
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
  function rebuild(s, historyRt) {
    if (!s || s.engine !== 'dsh') return;
    delete s._dshReadyChain;
    var rt = historyRt || (s.dshSessionId ? rts[s.dshSessionId] : null);
    var events = [];
    if (rt) {
      for (var k in rt.eventsBySeq) if (hasOwn(rt.eventsBySeq, k)) events.push(rt.eventsBySeq[k]);
      events.sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
    }
    var loc = historyRt ? { pending:[], recovered:true } : localOf(s.id);
    // 旧版本重启时可能只保存了乐观气泡。先保留原文，等引擎回放确认，绝不自动重发。
    if (!loc.recovered) {
      loc.recovered = true;
      (s.msgs || []).forEach(function (m) {
        if (m.role !== 'user' || (!m.dshOptimistic && !m.dshUnconfirmed)) return;
        loc.pending.push({ reqId: m.dshRequestId || '', text: m.content, at: m.at,
          seqAt: typeof m.dshSeq === 'number' ? m.dshSeq : -1, stalled: true, withPhoto: !!m.withPhoto });
      });
    }
    var toolCallSeen = Object.create(null),apiRequestId='';
    var i, ev, d;
    for (i = 0; i < events.length; i++) {
      if (events[i].type === 'tool/call') {
        var dc0 = events[i].data || {};
        var cid = dc0.callId || (dc0.call && dc0.call.id) || dc0.id;
        if (cid) toolCallSeen[cid] = true;
      }
    }
    var out = [], toolMap = Object.create(null), curTurn = null, inTurn = false, titleFromDsh = '';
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
    function appendDraft(msg, dr, separator) {
      var seq = (dr.startedAfterSeq || dr.createdAtSeq || 0) + 0.5;
      var entries = dr.activity || [];
      for (var ai = 0; ai < entries.length; ai++) {
        var part = entries[ai];
        if (part.tool) activity(msg, {tool:part.tool}, seq);
        else {
          appendReason(msg, dr.reasoning.slice(part.from, part.to), separator, seq);
          separator = '';
        }
      }
      draftToolsOf(dr).forEach(function (t) {
        if (!msg.dshTools.some(function (prior) { return prior.id === t.id; })) msg.dshTools.push(t);
      });
    }
    function endProgress(msg) {
      if (msg) msg.dshTools.forEach(function (tool) {
        if (tool.status === 'running') tool.status = 'unknown';
      });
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
        inTurn = true; curTurn = null; turnHasText = false; turnHasTools = false;
      } else if (ty === 'turn/end') {
        var rsn = (d.reason && typeof d.reason === 'object') ? d.reason : {};
        var rkind = rsn.kind || '';
        inTurn = false;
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
            if (endedTurn && (endedTurn.dshTools.length || drHasTools) && (!endedTurn.content || !dr2.text)) {
              if (dr2.text) endedTurn.content = dr2.text;
              appendDraft(endedTurn, dr2, '\n\n');
              if (drHasTxt) turnHasText = true;
              if (drHasTools) turnHasTools = true;
              continue;
            }
            var dm2 = {
              role: 'assistant', content: dr2.text || '', reason: '', at: dr2.endedAt,
              model: turnModel, provider: '本机 DSH', providerId: 'dsh', dshMirror: true,
              streaming: false, dshTools: [], dshTurn: (dr2.turn != null ? dr2.turn : null)
            };
            appendDraft(dm2, dr2, '\n\n');
            endProgress(dm2);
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
        endProgress(endedTurn);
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
        // Only a locally dispatched request ID can update the last-call hint.
        // Replaying the same historical events must not reapply an old failure.
        if(apiRequestId && loc.apiCalls && loc.apiCalls.has(apiRequestId)){
          var selectedApi=loc.apiCalls.get(apiRequestId),host=H();
          loc.apiCalls.delete(apiRequestId);
          if(host && host.recordApi){
            if(rkind==='error' && errFmt && errFmt.httpCode)host.recordApi(selectedApi,errFmt.httpCode,errFmt.err);
            else if(rkind==='completed' && (turnHasText || turnHasTools))host.recordApi(selectedApi,200);
          }
        }
        apiRequestId='';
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
        apiRequestId=loc.apiCalls && loc.apiCalls.has(rpcId)?rpcId:'';
        if (String(rpcId).indexOf(HOST_REQUEST) === 0 && utxt.endsWith(HOST_NOTE))
          utxt = utxt.slice(0, -HOST_NOTE.length).trimEnd();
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
        var sent = matchedIdx >= 0 ? loc.pending.splice(matchedIdx, 1)[0] : null;
        var imagePart = Array.isArray(rawC) && rawC.find(function (part) { return part && part.type === 'image'; });
        if (utxt || imagePart) {
          if (src.kind === 'goal') utxt = '【目标】' + utxt;
          var umsg = { role: 'user', content: utxt, at: ev.time || Date.now(), dshMirror: true };
          if (imagePart) {
            umsg.withPhoto = true;
            umsg.dshRequestId = rpcId || (sent && sent.reqId) || '';
            umsg.dshOffloaded = imagePart.offloaded === true;
          }
          if (typeof ev.seq === 'number') umsg.dshSeq = ev.seq;
          out.push(umsg);
        }
        curTurn = null;
      } else if (ty === 'assistant/message') {
        // 兼容 durable 两种形态：{ message:{ role, content, model?, usage? } } 包裹 与 扁平 { role, content, model?, usage? }
        var am = (d.message && typeof d.message === 'object') ? d.message : d;
        var parts = am.content;
        if (!Array.isArray(parts)) parts = (typeof am.content === 'string' && am.content) ? [{ type: 'text', text: am.content }] : [];
        var txt = partsText(parts);
        var amTurn = (d.turn != null) ? d.turn : (am.turn != null ? am.turn : null);
        var amStep = (d.step != null) ? d.step : (am.step != null ? am.step : null);
        var extraTools = [], m1 = ensureTurn(ev), sawReason = false, partSeq = ev.seq;
        // Tool execution can be announced before its containing assistant message.
        // Preserve the explicit part order when replay replaces that placeholder.
        if (m1.activityOrder) parts.forEach(function (part) {
          if (!part || part.type !== 'tool-call' || !part.id) return;
          var prior = m1.activityOrder.find(function (entry) { return entry.tool === String(part.id); });
          if (prior && prior.seq < partSeq) partSeq = prior.seq - 0.25;
        });
        for (var p = 0; p < parts.length; p++) {
          var pt = parts[p];
          if (pt && pt.type === 'reasoning' && pt.text) {
            appendReason(m1, pt.text, sawReason ? '\n' : '\n\n', partSeq);
            sawReason = true;
          }
          if (pt && pt.type === 'tool-call' && pt.id) activity(m1, {tool:String(pt.id)}, partSeq);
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
        if (m1.dshTurn == null) m1.dshTurn = amTurn;
        if (txt) { m1.content += (m1.content ? '\n\n' : '') + txt; turnHasText = true; }
        for (var et = 0; et < extraTools.length; et++) m1.dshTools.push(extraTools[et]);
        if (extraTools.length) turnHasTools = true;
        m1.streaming = false;
        var amModel = (am.source && am.source.model) || am.model || d.model || '';
        var amProvider = am.source && am.source.provider;
        if (typeof amProvider === 'string' && /^[\w.-]{1,96}$/.test(amProvider)) m1.dshProvider = amProvider;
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
        activity(mt1, {tool:idc}, ev.seq);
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
          activity(mt2, {tool:idr}, ev.seq);
          var has2 = false;
          for (var a2 = 0; a2 < mt2.dshTools.length; a2++) if (mt2.dshTools[a2].id === idr) has2 = true;
          if (!has2) mt2.dshTools.push(tc2);
        }
        turnHasTools = true;
      } else if (ty === 'session/title') {
        if (d.title) titleFromDsh = String(d.title);
      } else if (ty === 'model/selection' && d.model) {
        selectedModel = d.model;
        if (!inTurn) turnModel = selectedModel;
      }
    }
    if (titleFromDsh) { s.dshTitle = titleFromDsh; if (!s.manual) s.title = titleFromDsh; }
    // 历史可能被截断或尚未收到 turn/end，重绘不能覆盖引擎状态和已确认的停止。
    var running = !!(rt && rt.running);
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
      if (pd.withPhoto) pm.withPhoto = true;
      var pSeq = (typeof pd.seqAt === 'number') ? pd.seqAt : -1;
      pm.dshSeq = pSeq;
      var insAt = out.length;
      for (var oi = 0; oi < out.length; oi++) {
        var oseq = out[oi].dshSeq;
        if (typeof oseq === 'number' && oseq > pSeq) { insAt = oi; break; }
      }
      out.splice(insAt, 0, pm);
      if (pd.failure) out.splice(insAt + 1, 0, { role: 'assistant', content: '', at: pd.at,
        model: '', dshMirror: true, err: '发送未完成：' + pd.failure.err, dshErrRaw: pd.failure.rawFull });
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
        appendDraft(mt3, dr, '\n');
        if (running && !dr.final) mt3.streaming = true;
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
    if (hSync && hSync.retainDshCosts) hSync.retainDshCosts(s.msgs || [], out);
    s.msgs = merged.concat(out.slice(next));
  }

  // Recovery is opt-in. A temporary render of the snapshot never joins the
  // live event stream or replays old requests, approvals or tool actions.
  function missingHistory(sid) {
    if (typeof sid !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(sid) ||
        hasOwn(Object.prototype, sid) || hasOwn(removedSids, sid) || findLingdaByDsh(sid)) return false;
    if (lsGet('lingda.dsh.deleting.' + sid)) return false;
    var archived;
    try { archived = JSON.parse(lsGet('lingda.dsh.archivedIds') || '[]'); } catch (_) { return false; }
    return !(Array.isArray(archived) ? archived.indexOf(sid) !== -1 : archived && archived[sid]);
  }
  function historyCandidates() {
    return ensureConnected().then(function () { return req('dsh_history', {}, 35000); }).then(function (r) {
      if (!r || !Array.isArray(r.items)) throw new Error('未能读取本机会话列表');
      var seen = Object.create(null);
      return r.items.filter(function (x) {
        if (!x || seen[x.sessionId] || !missingHistory(x.sessionId)) return false;
        seen[x.sessionId] = true;
        return true;
      }).map(function (x) {
        var at = Number(x.updatedAt) || 0;
        if (at && at < 1e12) at *= 1000;
        return { id:x.sessionId, title:String(x.title || '').trim().slice(0, 96), at:at };
      }).sort(function (a,b) { return b.at - a.at; });
    });
  }
  function historyPage(frame, before) {
    var page = { eventsBySeq:{}, drafts:{}, draftOrder:[], maxSeq:-1, running:false, first:before };
    frame.records.forEach(function (row) {
      var e = row && (row.event || row);
      if (!e || !Number.isSafeInteger(e.seq) || e.seq < 0 || e.seq >= before) return;
      page.eventsBySeq[e.seq] = e;
      page.first = Math.min(page.first, e.seq);
      if (e.type === 'model/selection' && e.data && e.data.model &&
          (!page.lastModelEvent || e.seq > page.lastModelEvent.seq)) page.lastModelEvent = e;
    });
    if (page.first === before && frame.hasMore) throw new Error('未能读取会话内容，请重试');
    return page;
  }
  function readHistory(s, item) {
    var sid = item.id;
    return req('dsh_history', { sessionId:sid }, 35000).then(function (r) {
      var f = r && r.snapshot;
      if (!r || r.sessionId !== sid || !missingHistory(sid) || !f || !Array.isArray(f.records))
        throw new Error('会话已变更或不可用，请重新查找');
      var rt = historyPage(f, Infinity);
      var choice = f.projections && f.projections.values && f.projections.values.modelSelection;
      var selected = (choice && choice.next) || (rt.lastModelEvent && rt.lastModelEvent.data) || (choice && choice.lastUsed);
      s.engine = 'dsh';
      s.dshSessionId = sid;
      s.dshModel = parseRouteModel(JSON.stringify(selected));
      s.title = item.title || '本机 DSH';
      s.at = item.at || Date.now();
      rebuild(s, rt);
      if (f.hasMore && rt.first > 0 && Number.isSafeInteger(f.cursor) && f.cursor >= rt.first)
        s.dshEarlier = { before:rt.first, through:f.cursor };
      if (!s.msgs.some(function (m) { return m.role === 'user' || m.content; }))
        throw new Error('这条会话没有可恢复的消息');
      return s;
    });
  }
  // Page against the snapshot's original cut. A newer follow cursor must not
  // change that range, and a boundary record returned twice is ignored.
  function earlierHistory(s, cut) {
    var sid = s.dshSessionId;
    function current() {
      return H() && H().cur() === s && s.engine === 'dsh' && !removedSids[sid] &&
        s.dshSessionId === sid && s.dshEarlier === cut;
    }
    return ensureConnected().then(function () {
      if (!current()) return null;
      return rpc('session/page', { request:{address:{kind:'session',sessionId:sid},
        maxMessages:80, throughSeq:cut.through, beforeSeq:cut.before} });
    }).then(function (f) {
      if (!current()) return null;
      if (!f || !Array.isArray(f.records)) throw new Error('未能读取会话内容，请重试');
      var page = historyPage(f, cut.before);
      var older = { engine:'dsh', dshSessionId:sid, msgs:[] };
      rebuild(older, page);
      return { msgs:older.msgs, next:f.hasMore && page.first > 0 ? { before:page.first, through:cut.through } : null };
    });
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
      var st = /^(ok|err|done|unknown)$/.test(t.status) ? t.status : 'run';
      var stText = {ok:'已完成',err:'失败',done:'已调用',unknown:'未确认',run:'执行中'}[st];
      h += '<details class="ch-dtool" data-tool-id="' + esc(String(t.id || '')) + '" data-st="' + st + '"><summary><i class="ch-dt-dot"></i><b data-no-i18n>' + esc(t.name || 'tool') + '</b><span class="ch-dt-sum" data-no-i18n>' + esc(toolSummaryArgs(t)) + '</span><em class="ch-dt-st">' + stText + '</em></summary>';
      h += '<div class="ch-dt-body"><div class="ch-dt-lab">调用参数</div><pre>' + esc(prettyArgs(t.args)) + '</pre>';
      if (t.output) h += '<div class="ch-dt-lab">执行结果</div><pre>' + esc(String(t.output).slice(0, 8000)) + '</pre>';
      else if (st === 'run') h += '<div class="ch-dt-lab">正在本机执行，结果会自动回填…</div>';
      else if (st === 'unknown') h += '<div class="ch-dt-lab">本轮已结束，未收到执行结果。</div>';
      h += '</div></details>';
    }
    return h + '</div>';
  }

  // ---------- 发送 / 停止 ----------
  // DSH v2.3.3 accepts text parts, not a system role, in session/prompt.
  // Keep this stable for replay. Only remove our own tagged context from echoes.
  var HOST_REQUEST = 'lingda-host-v1-';
  var HOST_NOTE = '【本轮应用环境】你在安卓应用「灵搭」的 AI 工作页通过本机 DSH 回复。宿主应用与模型提供方可能不同。仅按本轮可用工具和授权说明能力，未获工具回执时不要声称已读屏或操作设备。';
  function needsHostNote(text, source, loc) {
    if (source === 'plugin' || /^\//.test(text)) return false;
    // Establish the host for each conversation and model, in any language.
    // This memory-only flag is set after delivery, never for a rejected draft.
    if (!loc.hostIntroduced || loc.selection || loc.compacting || source === 'voice') return true;
    if (text.length > 200) return false;
    return /你(?:到底|现在|目前)?(?:是谁|是什么|在哪|处在|运行在|位于|有什么权限|(?:能|可以)做什么|(?:能不能|能|可以)(?:看到|读屏|控制|操作))|(?:介绍|说说)(?:一下|下)?你自己|(?:什么|哪个|所在)(?:安卓|手机)?(?:应用|软件|app|宿主|平台)/i.test(text) ||
      /\b(?:who are you|where are you|what (?:app|can you do)|can you (?:see my screen|control my phone))\b/i.test(text);
  }
  // Do not send pixels to a model inferred from the global cloud settings.
  // Check the Host's actual route immediately before dispatching the image.
  function verifyImageTarget(s, sid, target) {
    return rpc('session/projections', { request:{ sessionId:sid } }).then(function (res) {
      var values = res && (res.values || (res.projections && res.projections.values));
      if (!values) throw new Error('无法确认当前图片模型');
      var selection = values.modelSelection, chosen = selection && (selection.next || selection.lastUsed);
      if (chosen) return chosen;
      return loadCatalog(true).then(function (cat) { return cat && cat.default; });
    }).then(function (chosen) {
      var here = H() && H().dshImageRoute(s);
      if (s.dshSessionId !== sid || !here || here.key !== target.key || !chosen ||
          chosen.provider !== target.provider || chosen.model !== target.model) throw new Error('图片模型已变更');
    });
  }
  // Store a local, non-prompt line in place. Snapshot merging keeps it at
  // its original position. It has no model text or retry/copy actions.
  function commandNotice(s, loc, label, permission) {
    var h = H();
    if (!h || loc.removed) return;
    if (permission && !s.msgs.length) {
      // A local status query alone should not create chat history or hide the shortcuts.
      loc.queriedPermission = permission;
      if (h.cur() === s) h.renderList();
      return;
    }
    s.msgs.push({ role:'assistant', content:'', dshNotice:label, dshPermission:!!permission, at:Date.now() });
    h.save();
    if (h.cur() === s) { h.renderList(); stickBottom(); }
  }
  function compact(s, text, h) {
    var sid = s.dshSessionId, loc = localOf(s.id);
    if (!sid || !s.msgs.some(function (m) { return m.dshMirror && !m.dshUnconfirmed && !m.dshOptimistic; })) {
      h.toast('本会话还没有可压缩的历史'); return;
    }
    if (loc.compacting || isBusy(s) || switching(s)) { h.toast('请等当前任务完成后再压缩'); return; }
    loc.compacting = true;
    h.setComposer('');
    renderCards();
    enqueue(s, function () {
      if (s.engine !== 'dsh' || sid !== s.dshSessionId) throw new Error('会话已变更');
      return rpc('commands/execute', { agentId:sid, line:text, submittedAttachments:[] });
    }).then(function (r) {
      if (loc.removed || sid !== s.dshSessionId) return;
      var result = r && (r.result || r);
      if (!result || result.kind !== 'success') throw new Error(result && result.text || '引擎未确认完成');
      loc.hostIntroduced = false;
      commandNotice(s, loc, '会话历史已压缩' + (result.text ? ' · ' + result.text : ''));
    }).catch(function (err) {
      if (loc.removed || sid !== s.dshSessionId) return;
      h.restoreUnsent(s, text);
      if (h.cur() === s) h.toast('压缩未完成：' + (err.message || '请稍后重试'));
    }).then(function () { delete loc.compacting; renderCards(); });
  }
  function submit(s, text, source, picture) {
    var h = H();
    if (!h || !s) return;
    if(w.AccountRoutes&&w.AccountRoutes.active()){h.toast('工作模式需要个人授权，未发送。');return;}
    text = String(text || '').trim();
    if (!text) return;
    if (typeof w.workRequest !== 'function') { h.toast('当前安装包未包含本机 DSH 引擎'); return; }
    if (picture && (source === 'plugin' || /^\//.test(text) || switching(s) || isBusy(s))) {
      h.toast('请在当前任务完成后单独发送图片和问题'); return;
    }
    if (picture && (typeof picture.src !== 'string' || picture.src.length > 1800000 ||
        !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(picture.src))) {
      h.toast('图片格式不支持，请重新选择'); return;
    }
    // The Android DSH bridge accepts at most 2 MiB of JSON characters.
    if (JSON.stringify(text).length + (picture ? picture.src.length : 0) > 2090000) {
      h.toast('内容过长，请缩短后再发送'); return;
    }
    // /atp is never a model prompt. Show the approved read-only commands in the team sheet.
    if (/^\/atp(?:\s|$)/i.test(text)) {
      h.toast('请从「团队 → 规程」查看摘要和用法。未执行命令，也未转发给模型。');
      return;
    }
    // 斜杠命令透传给 DSH 命令系统（仅白名单）
    if (/^\/compact(\s|$)/i.test(text)) { compact(s, text, h); return; }
    // 执行权限预设：/permission（查看当前）与 /permission <preset>（切换）；非法参数只提示，不发给模型
    var pm = /^\/permission(?:\s+([\s\S]*))?$/i.exec(text);
    if (pm) {
      var commandLoc = localOf(s.id);
      var pArg = String(pm[1] == null ? '' : pm[1]).trim().toLowerCase();
      h.setComposer('');
      if (!pArg) {
        if (commandLoc.checkingPermission) return;
        commandLoc.checkingPermission = true;
        renderCards();
        fetchPermissionPreset(s, true).then(function (pv) {
          delete commandLoc.checkingPermission;
          renderCards();
          if (!pv) {
            if (h.cur() === s && !commandLoc.removed) h.toast('暂时无法确认当前权限，请在工具箱中重试');
            return;
          }
          commandNotice(s, commandLoc, '当前执行权限：' + presetLabel(pv), 'query');
        });
        return;
      }
      if (!isPermPreset(pArg)) {
        h.toast('权限预设仅支持 read-only / workspace-write / danger-full-access');
        return;
      }
      setPermissionPreset(s, pArg).then(function (ok) {
        if (!ok) return;
        commandNotice(s, commandLoc, '执行权限已切换为 ' + presetLabel(pArg), 'set');
      });
      return;
    }
    var api=sharedApi();
    if(api && (!api.available || !api.model)){
      h.toast(api.available?'请先选择模型，消息未发送':'请检查接口和密钥，消息未发送');
      if(api.available)h.showModels();else h.showApiSettings();
      return false;
    }
    if(api && h.checkWorkKey && !h.checkWorkKey())return false;
    var loc = localOf(s.id);
    if(api && !matchesApi(s.dshModel,api))loc.hostIntroduced=false;
    var withHost = needsHostNote(text, source, loc);
    var reqId = (withHost ? HOST_REQUEST : '') + uuid();
    var target = picture && h.takeDshPicture(s, reqId, picture);
    if (picture && !target) { h.toast('图片未发送。请确认模型后重新选择图片。'); return; }
    var sendText = text;
    // 若挂着插件 chip，直接读取 chat 渲染出的文本后缀不可见，改由 chat.js submit 前处理；此处兼容透传。
    // 记录发送时的会话游标 seqAt：rebuild 时据此把乐观气泡插在“发送之后才产生”的消息之前，回复/错误气泡永远在用户气泡下方
    var curRt0 = s.dshSessionId ? rts[s.dshSessionId] : null;
    var pending = { reqId: reqId, text: sendText, at: Date.now(), seqAt: curRt0 ? curRt0.cursor : -1 };
    if (picture) pending.withPhoto = true;
    var previousMessages = s.msgs;
    loc.pending.push(pending);
    rebuild(s);
    h.touch(s);
    // Persist the request id before clearing the draft. A retry of local storage
    // must never be confused with resending a prompt or executing a tool.
    if (h.save() === false) {
      loc.pending = loc.pending.filter(function (p) { return p !== pending; });
      s.msgs = previousMessages;
      if (picture) h.restoreDshPicture(s, reqId);
      h.toast('会话保存失败，消息未发送');
      h.syncAction();
      return false;
    }
    h.setComposer('');
    h.renderList();
    h.syncAction();
    stickBottom();

    var selection = loc.selection, permission = loc.permission;
    enqueue(s, function () {
      if (pending.cancelled || loc.removed) return;
      if (selection && selection.failed) throw new Error('模型切换失败，消息未发送');
      if (permission && permission.failed) throw new Error('权限切换失败，消息未发送');
      if (s.engine !== 'dsh') throw new Error('已离开本机 DSH');
      return ensureSessionDsh(s).then(function (dshId) {
        if (pending.cancelled || loc.pending.indexOf(pending) < 0 || loc.removed) return;
        if (h.unsaved && h.unsaved()) throw new Error('会话保存失败，消息未发送');
        function dispatch() {
          if (loc.removed || pending.cancelled || loc.pending.indexOf(pending) < 0) return;
          if(!sameApi(api))throw new Error('接口已变化');
          if(api)checkApi(s,dshId,api);
          var rt = getRt(dshId);
          // A picture or a changed model must never steer an older turn.
          var mode = !picture && rt.running && !rt.queueNext ? 'steer' : 'queue';
          var content = [{ type: 'text', text: sendText }];
          if (withHost) content.push({type:'text', text:'\n\n' + HOST_NOTE});
          if (picture) content.push({type:'image', mediaType:'image/jpeg', data:picture.src.slice(23)});
          if(api){
            if(!loc.apiCalls)loc.apiCalls=new Map();
            if(loc.apiCalls.size>=32)loc.apiCalls.delete(loc.apiCalls.keys().next().value);
            loc.apiCalls.set(reqId,api);
          }
          pending.dispatched = true;
          return rpc('session/prompt', { request: { sessionId: dshId, mode: mode, requestId: reqId, content: content } }).then(function (reply) {
            if (withHost && !loc.removed && s.dshSessionId === dshId) loc.hostIntroduced = true;
            return reply;
          });
        }
        if(!sameApi(api))throw new Error('接口已变化');
        function ready(){return picture ? verifyImageTarget(s,dshId,target).then(dispatch) : dispatch();}
        return api ? bindApi(s,dshId,api).then(ready) : ready();
      });
    }).catch(function (e) {
      var index = loc.pending.indexOf(pending);
      // A durable user/message may have arrived before a late HTTP error.
      if (loc.removed || pending.cancelled || index < 0) return;
      if (!pending.dispatched) {
        loc.pending.splice(index, 1);
        if (s.engine !== 'dsh') s.msgs = s.msgs.filter(function (m) { return !m.dshOptimistic; });
        h.restoreUnsent(s, sendText);
        if (picture) {
          h.restoreDshPicture(s, reqId);
          if (h.cur() === s) h.toast('未能确认识图模型，图片未发送');
        } else if (h.cur() === s) {
          if(!sameApi(api))h.toast('接口已切换，消息未发送，已保留草稿');
          else if(!s.dshSessionId)h.toast('本机 DSH 未就绪，消息已保留在草稿中');
          else if(api)h.toast((h.secretProblem && h.secretProblem()) || '未能确认接口和模型，消息已保留。请检查 API 设置');
        }
        rebuild(s); h.save(); h.renderList(); h.syncAction();
        return;
      }
      var sendRaw = (e && e.message) ? String(e.message) : '本机 DSH 暂时不可用';
      // Preserve the text and request id until replay confirms receipt.
      // There is no automatic resend on ambiguous transport errors.
      pending.stalled = true;
      pending.failure = formatDshError(sendRaw, '');
      rebuild(s); h.save(); h.renderList(); h.syncAction();
    });
    return true;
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
    var unsent = [];
    loc.pending = loc.pending.filter(function (p) {
      if (p.stalled) return true;
      p.cancelled = true;
      if (p.dispatched) { p.stalled = true; return true; }
      if (p.withPhoto) h.restoreDshPicture(s, p.reqId);
      unsent.push(p.text); return false;
    });
    if (unsent.length) h.restoreUnsent(s, unsent.join('\n'));
    rebuild(s); h.save(); h.renderList(); h.syncAction();
    if (!s.dshSessionId) return;
    var sid = s.dshSessionId, stopAfter = rts[sid] ? rts[sid].cursor : -1;
    rpc('session/cancel', { request: { sessionId: sid } }).then(function () {
      var rt = rts[sid];
      // 旧轮已结束且新轮已开始时，迟到的取消回包不能清空新轮及其草稿。
      if (s.dshSessionId !== sid || (rt && rt.running && rt.lastEndSeq > stopAfter)) return;
      if (rt) { rt.running = false; rt.runningSeq = rt.cursor; rt.drafts = {}; rt.draftOrder = []; }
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
  function draftReason(dr, text) {
    if (!text) return;
    var list = dr.activity || (dr.activity = []), part = list[list.length - 1];
    if (!part || part.tool || dr.reasonBreak) {
      part = {from:dr.reasoning.length};
      list.push(part);
    }
    dr.reasonBreak = false;
    dr.reasoning += text;
    part.to = dr.reasoning.length;
  }
  function draftTool(dr, id) {
    dr.toolOrder.push(id);
    (dr.activity || (dr.activity = [])).push({tool:id});
  }
  function applyChunk(dr, chunk) {
    if (!dr || !chunk || typeof chunk !== 'object' || !chunk.type) return;
    var t = chunk.type;
    // 紧凑分片：{type:'text-chunks',texts:[...]} / reasoning-chunks / tool-call-chunks（无 start 帧也可到达）
    if (t === 'text-chunks' && Array.isArray(chunk.texts)) {
      for (var tc0 = 0; tc0 < chunk.texts.length; tc0++) {
        if (chunk.texts[tc0]) dr.reasonBreak = true;
        dr.text += String(chunk.texts[tc0] || '');
      }
      return;
    }
    if (t === 'reasoning-chunks' && Array.isArray(chunk.texts)) {
      for (var rc0 = 0; rc0 < chunk.texts.length; rc0++) draftReason(dr, String(chunk.texts[rc0] || ''));
      return;
    }
    if (t === 'tool-call-chunks' && Array.isArray(chunk.args)) {
      for (var ac0 = 0; ac0 < chunk.args.length; ac0++) applyChunk(dr, { type: 'tool-call-delta', id: chunk.id, name: chunk.name, argumentsDelta: chunk.args[ac0] });
      return;
    }
    if (t === 'text-delta') {
      var text = chunk.text != null ? String(chunk.text) : (chunk.delta != null ? String(chunk.delta) : '');
      if (text) dr.reasonBreak = true;
      dr.text += text;
    }
    else if (t === 'reasoning-delta') draftReason(dr, chunk.text != null ? String(chunk.text) : (chunk.delta != null ? String(chunk.delta) : ''));
    else if (t === 'tool-call-delta' || t === 'tool_call_delta') {
      var id = String(chunk.id || chunk.toolCallId || ('t' + dr.toolOrder.length));
      var td = dr.tools[id];
      if (!td) { td = dr.tools[id] = { id: id, name: chunk.name || '', args: '' }; draftTool(dr, id); }
      if (chunk.name && !td.name) td.name = String(chunk.name);
      var delta = chunk.argumentsDelta != null ? chunk.argumentsDelta : (chunk.argsDelta != null ? chunk.argsDelta : '');
      td.args += String(delta || '');
    } else if (t === 'tool-call' || t === 'tool_call') {
      var id2 = String(chunk.id || chunk.toolCallId || ('t' + dr.toolOrder.length));
      var ar = chunk.arguments != null ? chunk.arguments : (chunk.args != null ? chunk.args : '');
      if (typeof ar !== 'string') { try { ar = JSON.stringify(ar); } catch (e) { ar = String(ar || ''); } }
      if (!dr.tools[id2]) { dr.tools[id2] = { id: id2, name: String(chunk.name || 'tool'), args: ar }; draftTool(dr, id2); }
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
      applyChunk(dr, m.chunk || m);
    }
  }
  function handleStreamFrame(rt, f) {
    if (!f || !f.attemptId) return;
    if (f.type === 'start') {
      if (!rt.drafts[f.attemptId]) rt.draftOrder.push(f.attemptId);
      rt.drafts[f.attemptId] = { attemptId: f.attemptId, turn: f.turn, step: f.step, startedAfterSeq: f.startedAfterSeq || 0, createdAtSeq: rt.cursor, text: '', reasoning: '', tools: Object.create(null), toolOrder: [], nextIndex: 0, settling: false };
    } else if (f.type === 'chunk') {
      var dr = rt.drafts[f.attemptId];
      if (!dr) {
        dr = rt.drafts[f.attemptId] = { attemptId: f.attemptId, turn: null, step: null, startedAfterSeq: 0, createdAtSeq: rt.cursor, text: '', reasoning: '', tools: Object.create(null), toolOrder: [], nextIndex: 0, settling: false };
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
    var h = '<div class="ch-dcard ch-dcard-ap"><div class="ch-dcard-hd"><b>DSH 需要你的批准</b><span class="ch-dtool-pill" data-no-i18n>' + esc(a.toolName) + '</span></div>';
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
    updateStartupHints();
    var el = d.getElementById('chDshStatusText');
    if (!el) { renderCards(); return; }
    var box = d.getElementById('chDshStatusBox');
    if (!box) return;
    el.textContent = startupLabel();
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
    var operation = localByLingda[s.id];
    if (conn.connecting) {
      html += '<div class="ch-dsh-status" id="chDshStatusBox" role="status"><span class="ch-dsp-dot"></span><span id="chDshStatusText">' + esc(startupLabel()) + '</span></div>';
    } else if (conn.lastError) {
      html += '<div class="ch-dsh-status err" id="chDshStatusBox"><span id="chDshStatusText">' + esc(conn.lastError) + '</span><button type="button" class="ch-ds-retry" data-dshf="reconnect">重试连接</button></div>';
    } else if (operation && (operation.compacting || operation.checkingPermission || operation.permission)) {
      html += '<div class="ch-dsh-status" role="status"><span class="ch-dsp-dot"></span><span>' +
        (operation.compacting ? '正在压缩会话历史…' : operation.permission ? '正在切换执行权限…' : '正在确认会话权限…') + '</span></div>';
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
        if (loc.pending[j].dispatched && loc.pending[j].at <= cutoff) loc.pending[j].stalled = true;
      }
    }
  }

  // The host emits [sessionId, error]. A following turn/end normally
  // renders the same failure inline. Only show a notice if that did not happen.
  function sessionError(args) {
    var h=H(),s=h && h.cur(),sid=s && s.dshSessionId;
    if(!sid || s.engine!=='dsh' || !w.Chat.isOpen())return;
    var data=args,owner='';
    if(Array.isArray(args)){
      if(args.length>1){owner=args[0];data=args[1];}
      else data=args[0];
    }
    if(data && typeof data==='object'){
      owner=owner || data.sessionId;
      data=data.error || data.message;
      if(data && typeof data==='object')data=data.message;
    }
    if((owner && owner!==sid) || typeof data!=='string' || !data || data===sid || /^session-[a-z0-9-]+$/i.test(data))return;
    var rt=getRt(sid),formatted=formatDshError(data);
    // Never toast a raw server body, a session identifier or credentials.
    var message=[401,402,403,404,429].includes(formatted.httpCode) ? formatted.err :
      '本机 DSH 请求未完成，请检查当前会话和接口。';
    if(rt.errorNotice)w.clearTimeout(rt.errorNotice);
    rt.errorNotice=w.setTimeout(function(){
      rt.errorNotice=null;
      if(rts[sid]!==rt || h.cur()!==s || s.engine!=='dsh' || s.dshSessionId!==sid || !w.Chat.isOpen())return;
      if(rt.inlineErrorAt && Date.now()-rt.inlineErrorAt<3000)return;
      h.toast(message);
    },550);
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
        if (valsS && valsS.running != null) {
          rt.running = !!valsS.running;
          rt.runningSeq = rt.cursor;
        } else {
          rt.running = false; rt.runningSeq = -1;
          for (var k2 in rt.eventsBySeq) if (hasOwn(rt.eventsBySeq, k2)) {
            var e2s = rt.eventsBySeq[k2];
            if (e2s.seq > rt.runningSeq && (e2s.type === 'turn/start' || e2s.type === 'turn/end')) {
              rt.runningSeq = e2s.seq;
              rt.running = e2s.type === 'turn/start';
            }
          }
        }
        rt.proj = f.projections || null;
        if (rt.running) rt.turnStartAt = Date.now();
        rt.drafts = {}; rt.draftOrder = [];
        if (f.assistantStream && f.assistantStream.activeAttempt) {
          var aa = f.assistantStream.activeAttempt;
          var dr = { attemptId: aa.attemptId, turn: aa.turn, step: aa.step, startedAfterSeq: aa.startedAfterSeq || 0, createdAtSeq: rt.cursor, text: '', reasoning: '', tools: Object.create(null), toolOrder: [], nextIndex: aa.nextIndex || 0 };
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
          // 迟到的旧轮次事件只补历史，不修改当前轮或队列。
          var boundary = e1.type === 'turn/start' || e1.type === 'turn/end';
          if (freshEv && (!boundary || e1.seq > rt.runningSeq)) {
            if (e1.type === 'model/selection' && e1.data && e1.data.model) rt.modelSel = e1.data;
            // 轮次边界即时同步运行态：turn/end 一到就停流式、清 busy（不依赖后续状态投影/回包），turn/start 置 running
            if (e1.type === 'turn/start') {
              rt.running = true;
              rt.queueNext = false;
              if (rt.modelSel) e1.lingdaModel = rt.modelSel.model;
            } else if (e1.type === 'turn/end') {
              rt.running = false;
              rt.lastEndSeq = e1.seq;
              if(e1.data && e1.data.reason && e1.data.reason.kind==='error')rt.inlineErrorAt=Date.now();
            }
            trackTurnPending(rt, e1);
            if (boundary) {
              rt.runningSeq = e1.seq;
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
      if (rt2) { rt2.following = false; rt2.followPending = null; scheduleRefollow(ev.sessionId); }
      return;
    }
    if (k === 'emit') {
      if (ev.event === 'api-session/status') {
        var a = ev.args, sid2 = null, run = false;
        if (Array.isArray(a)) { sid2 = a[0]; run = !!a[1]; }
        else if (a && typeof a === 'object') { sid2 = a.sessionId; run = !!a.running; }
        var rt3 = sid2 ? rts[sid2] : null;
        if (rt3 && rt3.running !== run) { rt3.running = run; rt3.runningSeq = rt3.cursor; schedulePaintFor(sid2); }
      } else if (ev.event === 'api-session/error') {
        sessionError(ev.args);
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
      // Pending subscriptions belong to the retired mux. Reattach to the
      // new one without waiting 40s for a stale reply or resending prompts.
      for (var rk in rts) if (hasOwn(rts, rk) && rts[rk]) {
        var old = rts[rk];
        old.following = false;
        old.followPending = null;
        if (old.followTimer) { w.clearTimeout(old.followTimer); old.followTimer = null; }
      }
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
    if (!h || !w.LayerStack || !w.LayerStack.sheet || (activeFiles && activeFiles.handle.isOpen())) return;
    s = s || h.ensureCur();
    if (!s || s !== h.cur()) return;
    var state = { path: '.', entries: [], truncated: false, hidden: false, file: null, busy: false, error: '', scroll: Object.create(null) };
    var scope = '', revision = 0, body, landing = '.';
    function live(token) {
      return activeFiles === state && state.handle.isOpen() && s === h.cur() &&
        (!scope || (s.dshSessionId === scope && !removedSids[scope])) && (token == null || token === revision);
    }
    function crumbs() {
      var parts = state.path === '.' ? [] : state.path.split('/');
      var html = '<button type="button" class="ch-dcrumb' + (!parts.length ? ' cur' : '') + '" data-df-crumb=".">起始目录</button>';
      parts.forEach(function (name, i) {
        html += '<span class="ch-dcrumb-sep">/</span><button type="button" data-no-i18n class="ch-dcrumb' +
          (i === parts.length - 1 ? ' cur' : '') + '" data-df-crumb="' + esc(parts.slice(0, i + 1).join('/')) + '">' + esc(name) + '</button>';
      });
      return '<div class="ch-dcrumbs">' + html + '<button type="button" class="ch-db sm" data-df-refresh' +
        (state.busy ? ' disabled' : '') + '>刷新</button></div>';
    }
    function row(en, idx) {
      var dir = en.type === 'directory', size = '';
      if (!dir && typeof en.size === 'number' && en.size >= 0) {
        size = en.size < 1024 ? en.size + ' B' : en.size < 1048576 ? Math.ceil(en.size / 1024) + ' KB' : (en.size / 1048576).toFixed(1) + ' MB';
      }
      var rel = state.path === '.' ? en.name : state.path + '/' + en.name;
      return '<button type="button" class="ch-drow" data-df-open="' + idx + '" data-df-dir="' + (dir ? '1' : '0') +
        '" data-df-rel="' + esc(rel) + '"><span class="ch-drow-ic" aria-hidden="true">' + w.LingdaIcon(dir ? 'folder' : 'list') +
        '</span><span class="ch-drow-t"><b data-no-i18n dir="auto">' + esc(en.name) + '</b></span><span class="ch-drow-go">' +
        (dir ? '›' : size) + '</span></button>';
    }
    function draw() {
      if (!live()) return;
      var file = state.file, error = state.error, busy = state.busy;
      var notice = error ? '<p class="ch-dmsg err" role="alert">' + esc(error) + '</p>' +
        '<button type="button" class="ch-db wide" data-df-retry>重试</button>' : '';
      var html = '';
      if (file) {
        var pre = body.querySelector('.ch-dfile-pre'), top = pre ? pre.scrollTop : 0;
        html = '<div class="ch-dfiles-bar"><button type="button" class="ch-db sm" data-df-back>‹ 返回目录</button>' +
          '<b class="ch-dfile-name" data-no-i18n dir="auto">' + esc(file.path) + '</b></div>';
        if (file.loaded) html += file.text ? '<pre class="ch-dfile-pre" data-no-i18n>' + esc(file.text) + '</pre>' : '<p class="ch-dmsg">空文件</p>';
        html += notice + (busy ? '<p class="ch-dmsg" role="status">正在读取文件…</p>' :
          (!error && !file.eof ? '<button type="button" class="ch-db wide" data-df-more>加载后续内容</button>' : ''));
        html += '<div class="ch-dfiles-foot"><button type="button" class="ch-db main wide" data-df-ref="' +
          esc(file.path) + '"' + (busy || error || !file.loaded ? ' disabled' : '') + '>' +
          (s.engine === 'dsh' ? '引用到输入框' : '切换到 DSH 并引用') + '</button></div>';
      } else {
        html = crumbs() + notice;
        if (busy) html += (scope ? '' : '<p class="ch-dmsg" data-dsh-startup role="status" hidden></p>') +
          '<p class="ch-dmsg" role="status">' + (scope ? '正在读取目录…' : '正在准备工作区…') + '</p>';
        else if (!error) {
          var hidden = 0, visible = state.entries.filter(function (en) {
            if (en.name.charAt(0) !== '.') return true;
            hidden++;
            return state.hidden;
          });
          html += '<div class="ch-dlist">' + (visible.length ? visible.map(row).join('') :
            '<p class="ch-dmsg">' + (hidden ? '此目录只有隐藏项' : '这个目录是空的') + '</p>') + '</div>';
          if (hidden) html += '<button type="button" class="ch-dhidden" data-df-hidden aria-expanded="' + state.hidden + '">' +
            (state.hidden ? '收起隐藏项' : '显示隐藏项（' + hidden + '）') + '</button>';
          if (state.truncated) html += '<p class="ch-dmsg">目录较大，只显示了部分内容。</p>';
          if (visible.length) html += '<p class="wk-hint">打开文本文件，可把路径填入对话。发送前可以编辑。</p>';
        }
      }
      body.innerHTML = '<div class="ch-dfiles">' + html + '</div>';
      if (busy && !scope) updateStartupHints();
      var scroller = body.querySelector(file ? '.ch-dfile-pre' : '.ch-dlist');
      if (scroller) scroller.scrollTop = file ? top : (state.scroll[state.path] || 0);
    }
    function rememberScroll() {
      var list = body.querySelector('.ch-dlist');
      if (list) state.scroll[state.path] = list.scrollTop;
    }
    function fail(token, err) {
      if (!live(token)) return;
      state.busy = false;
      var msg = String(err && err.message || '');
      if (!scope) state.error = '暂时无法连接本机 DSH';
      else if (/(?:permission denied|EACCES|forbidden)/i.test(msg)) state.error = '没有权限读取此项';
      else if (/(?:not found|ENOENT|no such file)/i.test(msg)) state.error = '找不到此项，请刷新目录';
      else state.error = state.file ? '预览失败，请确认文件是可读的文本文件。' : '目录读取失败，请重试';
      draw();
    }
    function loadDir(path, first) {
      rememberScroll();
      if (path === '.') landing = '.';
      var token = ++revision;
      state.path = path; state.busy = true; state.error = ''; state.entries = []; state.file = null;
      draw();
      var ready = scope ? Promise.resolve(scope) : ensureSessionDsh(s);
      ready.then(function (id) {
        if (!live(token) || s.dshSessionId !== id) return;
        scope = id;
        return rpc('workspaceFiles/list', { workspaceFileScopeId: id, path: path }).then(function (r) {
          if (!live(token)) return;
          if (!r || !Array.isArray(r.entries)) throw new Error('Invalid listing');
          // Use the requested relative path. Treat each entry as a basename.
          state.entries = r.entries.filter(function (en) {
            return en && typeof en.name === 'string' && en.name && en.name !== '.' && en.name !== '..' &&
              !/[\/\x00-\x1f\x7f]/.test(en.name) && (en.type === 'directory' || en.type === 'file');
          }).sort(function (a, b) { return (b.type === 'directory') - (a.type === 'directory'); });
          // LingdaRuntime creates ~/workspace. Skip the extra tap only when
          // it is the sole visible entry. A deliberate visit to "." stays there.
          if (first && path === '.' && !r.truncated) {
            var shown = r.entries.filter(function (en) { return en && typeof en.name === 'string' && en.name.charAt(0) !== '.'; });
            if (shown.length === 1 && shown[0].type === 'directory' && shown[0].name === 'workspace') {
              landing = 'workspace';
              loadDir(landing);
              return;
            }
          }
          state.truncated = !!r.truncated; state.busy = false; draw();
        });
      }).catch(function (e) { fail(token, e); });
    }
    function loadFile(path, more) {
      rememberScroll();
      var token = ++revision;
      if (!more) state.file = { path: path, text: '', offset: 1, version: '', loaded: false, eof: false };
      var file = state.file;
      state.busy = true; state.error = ''; draw();
      rpc('workspaceFiles/read', { workspaceFileScopeId: scope, path: path, range: { offset: file.offset, limit: 400 } }).then(function (r) {
        if (!live(token)) return;
        if (!r || typeof r.text !== 'string' || (r.offset != null && r.offset !== file.offset)) throw new Error('Invalid text page');
        if (more && file.version && r.version && file.version !== r.version) {
          file.loaded = false; file.text = ''; state.busy = false;
          state.error = '文件已修改，请重新读取。'; draw(); return;
        }
        var pre = more && body.querySelector('.ch-dfile-pre');
        var nextTop = pre && pre.scrollHeight - pre.clientHeight - pre.scrollTop < 36 ? pre.scrollHeight - 48 : null;
        var lines = Number.isInteger(r.lines) && r.lines >= 0 ? r.lines : (r.text ? r.text.split('\n').length : 0);
        if (lines) file.text += (more ? '\n' : '') + r.text;
        file.loaded = true; file.eof = !!r.eof || !lines; file.offset += lines;
        file.version = r.version || file.version;
        state.busy = false; draw();
        var loaded = body.querySelector('.ch-dfile-pre');
        if (nextTop != null && loaded) loaded.scrollTop = nextTop;
      }).catch(function (e) { fail(token, e); });
    }
    function goBack() {
      if (!live()) return true;
      if (state.file) {
        ++revision; state.file = null; state.busy = false; state.error = ''; draw(); return false;
      }
      if (state.path === '.' || state.path === landing && !state.error) return true;
      loadDir(state.path.split('/').slice(0, -1).join('/') || '.');
      return false;
    }
    function reference() {
      var file = state.file;
      if (!file || !file.loaded || state.busy || state.error || !h.canInsertRef(s)) return;
      var token = ++revision;
      function insert() {
        if (!live(token) || s.engine !== 'dsh') return;
        state.handle.close({ reason: 'ref' });
        h.closeToolbox();
        h.insertRef(file.path);
        h.toast('路径已填入输入框，尚未发送');
      }
      if (s.engine === 'dsh') { insert(); return; }
      state.busy = true; draw();
      enable(s, true).then(insert, function () {
        if (live(token)) { state.busy = false; draw(); }
      });
    }
    w.LayerStack.sheet({
      title: '工作区文件',
      html: '<div class="ch-dfiles"><p class="ch-dmsg">正在准备工作区…</p></div>',
      onMount: function (shell, handle) {
        activeFiles = state; state.handle = handle; body = handle.body;
        body.addEventListener('click', function (e) {
          var b = e.target.closest('button');
          if (!b || b.disabled || !live()) return;
          e.stopPropagation();
          if (b.hasAttribute('data-df-back')) { goBack(); return; }
          if (b.hasAttribute('data-df-crumb')) {
            var path = b.getAttribute('data-df-crumb');
            if (path !== state.path) loadDir(path);
            return;
          }
          if (state.busy) return;
          if (b.hasAttribute('data-df-refresh')) loadDir(state.path);
          else if (b.hasAttribute('data-df-retry')) {
            if (state.file) loadFile(state.file.path, state.file.loaded);
            else loadDir(state.path);
          } else if (b.hasAttribute('data-df-hidden')) {
            rememberScroll(); state.hidden = !state.hidden; draw();
          } else if (b.hasAttribute('data-df-more')) loadFile(state.file.path, true);
          else if (b.hasAttribute('data-df-ref')) reference();
          else if (b.hasAttribute('data-df-open')) {
            var rel = b.getAttribute('data-df-rel');
            if (b.getAttribute('data-df-dir') === '1') loadDir(rel);
            else loadFile(rel, false);
          }
        });
        loadDir('.', true);
      },
      onBack: goBack,
      onClosed: function () { ++revision; if (activeFiles === state) activeFiles = null; }
    });
  }

  // ---------- 受控终端面板（灵搭 LayerStack.sheet） ----------
  function stripAnsi(s) {
    return String(s || '').replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '').replace(/\r/g, '');
  }
  // Collapse only the startup diagnostics printed by GNU groups in Android's
  // Linux environment. Keep them readable and never filter command output.
  function appendTermOutput(term, text, snapshot) {
    var out = term.outEl, follow = snapshot || out.scrollHeight - out.scrollTop - out.clientHeight < 36;
    if (term.startup) {
      var buffer = (snapshot ? '' : term.prefix) + text;
      var first = buffer.match(/^(?:groups: cannot find name for group ID \d+\n)+/);
      if (first) {
        term.diagnostics.hidden = false;
        var log = term.diagnostics.querySelector('pre');
        log.textContent = (snapshot ? '' : log.textContent) + first[0];
        buffer = buffer.slice(first[0].length);
      }
      term.prefix = buffer;
      if (!buffer || 'groups: cannot find name for group ID '.indexOf(buffer) === 0 ||
          /^groups: cannot find name for group ID \d{1,12}$/.test(buffer)) {
        if (snapshot) out.textContent = '';
        return;
      }
      term.startup = false; term.prefix = ''; text = buffer;
    }
    if (snapshot) out.textContent = text;
    else out.appendChild(d.createTextNode(text));
    if (out.textContent.length > 160000) out.textContent = out.textContent.slice(-100000);
    if (follow) out.scrollTop = out.scrollHeight;
  }
  function handleTermEvent(ev) {
    var cur = activeTerm;
    if (!cur || cur.ended || !ev.id || ev.id !== cur.id || !cur.live()) return;
    var data = ev.data || {}, seq = data.sequence;
    if (data.type === 'ack') {
      if (!Number.isInteger(seq) || seq <= cur.acked) return;
      if (seq !== cur.acked + 1) { cur.finish('命令确认中断，请核对输出'); return; }
      cur.acked = seq;
      if (data.refusal) {
        cur.writable = false;
        cur.settle(false);
        cur.status.textContent = '输入被拒绝，命令已保留';
        cur.sync();
      } else if (cur.pending && cur.pending.last === seq) cur.settle(true);
      return;
    }
    if (data.type === 'snapshot' || data.type === 'state') {
      if (data.type === 'snapshot') {
        cur.snapshot = true;
        cur.lastOutput = seq;
        clearTimeout(cur.connectTimer);
        appendTermOutput(cur, stripAnsi(data.screen), true);
      }
      var info = data.info || {};
      if (info.state === 'exited' || info.state === 'failed') {
        cur.finish(info.state === 'failed' ? '启动失败' : '已结束', info.exitCode);
        return;
      }
      if (typeof data.writable === 'boolean') cur.writable = data.writable;
      if (!cur.writable && cur.pending) cur.settle(false);
      if (cur.snapshot && !cur.opening) cur.status.textContent = cur.writable ? '已连接' : '只读，无法输入';
      cur.sync();
    } else if (data.type === 'output') {
      if (Number.isInteger(seq)) {
        if (Number.isInteger(cur.lastOutput)) {
          if (seq <= cur.lastOutput) return;
          if (seq !== cur.lastOutput + 1) appendTermOutput(cur, '\n[' + termLabel('部分输出未收到') + ']\n', false);
        }
        cur.lastOutput = seq;
      }
      appendTermOutput(cur, stripAnsi(data.data), false);
    } else if (data.type === 'end') cur.finish(data.error ? '连接中断' : '已结束');
  }
  function termLabel(s) { return w.I18n ? w.I18n.t(s) : s; }
  function openTerminalSheet(s) {
    var h = H();
    if (!h || !w.LayerStack || !w.LayerStack.sheet || (activeTerm && activeTerm.handle.isOpen())) return;
    s = s || h.ensureCur();
    if (!s || s !== h.cur()) return;
    var cur = { id: '', sid: '', opening: false, pending: null, ended: false };
    function live() {
      return cur === activeTerm && cur.handle.isOpen() && s === h.cur() &&
        (!cur.sid || (cur.sid === s.dshSessionId && !removedSids[cur.sid]));
    }
    function release() {
      clearTimeout(cur.connectTimer);
      clearTimeout(cur.ackTimer);
      if (!cur.id || cur.opening) return;
      var id = cur.id;
      cur.id = '';
      req('dsh_term_close', { id: id, sessionId: cur.sid }).catch(function () {});
    }
    function finish(message, exitCode) {
      if (cur.ended) return;
      clearTimeout(cur.connectTimer);
      // No future ACK belongs to a live terminal. Unblock reconnect now
      // while retaining the command for the user to review, never replay it.
      var uncertain = cur.pending && cur.pending.command != null;
      clearTimeout(cur.ackTimer);
      cur.pending = null;
      cur.ended = true;
      cur.status.textContent = message;
      if (uncertain) appendTermOutput(cur, '\n[' + termLabel('未收到确认，请核对输出') + ']', false);
      appendTermOutput(cur, '\n[' + termLabel(message) + (Number.isInteger(exitCode) ? ' · ' + exitCode : '') + ']\n', false);
      cur.sync();
    }
    function connect() {
      if (!live() || cur.opening || cur.pending) return;
      release();
      cur.opening = true; cur.ended = false; cur.startup = true; cur.prefix = '';
      cur.snapshot = false; cur.acked = 0; cur.lastOutput = null; cur.writable = true;
      cur.diagnostics.hidden = true; cur.diagnostics.querySelector('pre').textContent = '';
      cur.status.textContent = '正在连接终端…';
      cur.outEl.textContent = ''; cur.sync();
      ensureSessionDsh(s).then(function (id) {
        if (!live() || s.dshSessionId !== id) { cur.opening = false; return; }
        cur.sid = id;
        // Reserve our own id so a snapshot delivered before the open reply
        // is accepted. The host may instead return its own id.
        cur.id = uuid();
        return req('dsh_term_open', { id: cur.id, sessionId: id, cols: 80, rows: 24 }, 40000).then(function (r) {
          var termId = r && (r.id || r.termId);
          if (!termId || r.attached === false) throw new Error('Terminal not attached');
          cur.id = String(termId);
          cur.opening = false;
          if (!live()) { release(); return; }
          if (!r.requireSnapshot) cur.snapshot = true; // older bridges
          if (!cur.ended && !cur.snapshot) {
            cur.connectTimer = setTimeout(function () {
              if (live() && !cur.snapshot) finish('连接超时');
            }, 12000);
          } else if (!cur.ended) cur.status.textContent = cur.writable ? '已连接' : '只读，无法输入';
          cur.sync();
        });
      }).catch(function () {
        cur.opening = false; release();
        if (!live()) return;
        cur.ended = true; cur.status.textContent = '连接失败';
        cur.outEl.textContent = termLabel('无法连接终端，请确认本机 DSH 已启动。');
        cur.sync();
      });
    }
    function settle(ok) {
      var pending = cur.pending;
      if (!pending) return;
      clearTimeout(cur.ackTimer);
      cur.pending = null;
      if (ok && pending.command != null && cur.input.value === pending.command) cur.input.value = '';
      if (!cur.ended) cur.status.textContent = ok ? (cur.writable ? '已连接' : '只读，无法输入') : '发送失败，请检查连接';
      cur.sync();
    }
    function sendText(data, command) {
      if (!live() || cur.opening || !cur.snapshot || !cur.writable || cur.ended || !cur.id || cur.pending) return;
      var pending = cur.pending = { command: command, last: 0 };
      cur.sync();
      if (cur.startup) {
        cur.startup = false;
        if (cur.prefix) appendTermOutput(cur, cur.prefix, false);
        cur.prefix = '';
      }
      // Transport success alone does not mean the shell accepted the input.
      // An ACK can arrive before or after the bridge reply, including for a
      // multi-frame write. Never retry a command on our own.
      cur.ackTimer = setTimeout(function () {
        if (!live() || cur.pending !== pending) return;
        settle(false);
        finish('未收到确认，请核对输出');
      }, 12000);
      req('dsh_term_input', { id: cur.id, data: data }).then(function (r) {
        if (!live() || cur.pending !== pending) return;
        if (!r || r.sent === false || r.ok === false) { settle(false); return; }
        pending.last = r.lastSequence || 0;
        if (pending.last <= cur.acked) settle(true);
      }, function () { if (live() && cur.pending === pending) settle(false); });
    }
    function runCmd() { sendText(cur.input.value + '\n', cur.input.value); }
    w.LayerStack.sheet({
      title: '本机终端',
      cls: 'ch-dterm-sheet',
      html: '<div class="ch-dterm"><div class="ch-dterm-bar"><span class="ch-dterm-st" role="status" data-dt-st>正在连接终端…</span>' +
        '<button type="button" class="ch-db sm" data-dt-retry hidden>重新连接</button>' +
        '<button type="button" class="ch-db sm" data-dt-key="\x03">Ctrl+C</button><button type="button" class="ch-db sm" data-dt-key="\t">Tab</button>' +
        '<button type="button" class="ch-db sm" data-dt-key="\x1b[A" aria-label="上一条命令">↑</button></div>' +
        '<details class="ch-dterm-log" hidden><summary>启动信息</summary><pre data-no-i18n></pre></details>' +
        '<p class="ch-dmsg" role="status" data-dsh-startup hidden></p>' +
        '<pre class="ch-dterm-out" data-dt-out data-no-i18n></pre>' +
        '<div class="ch-dterm-inrow"><input type="text" data-dt-in aria-label="终端命令" placeholder="输入命令后回车，如 ls -la" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="send">' +
        '<button type="button" class="ch-db main" data-dt-send="1">发送</button></div>' +
        '<p class="wk-hint">命令在本机 Linux 中运行。关闭面板将结束这个终端。</p></div>',
      onMount: function (shell, handle) {
        activeTerm = cur; cur.handle = handle; cur.live = live; cur.settle = settle; cur.finish = finish;
        cur.status = shell.querySelector('[data-dt-st]');
        cur.outEl = shell.querySelector('[data-dt-out]');
        cur.diagnostics = shell.querySelector('.ch-dterm-log');
        cur.input = shell.querySelector('[data-dt-in]');
        updateStartupHints();
        var controls = shell.querySelectorAll('[data-dt-key],[data-dt-send]');
        var retry = shell.querySelector('[data-dt-retry]');
        cur.sync = function () {
          var inactive = cur.opening || !cur.snapshot || !cur.writable || cur.ended || !cur.id;
          cur.input.disabled = inactive;
          retry.hidden = !cur.ended && (!cur.snapshot || cur.writable);
          retry.disabled = cur.opening || !!cur.pending;
          for (var i = 0; i < controls.length; i++) controls[i].disabled = inactive || !!cur.pending;
        };
        shell.addEventListener('click', function (e) {
          var b = e.target.closest('[data-dt-key],[data-dt-send],[data-dt-retry]');
          if (!b || b.disabled || !live()) return;
          e.stopPropagation();
          if (b === retry) { connect(); return; }
          if (b.hasAttribute('data-dt-key')) sendText(b.getAttribute('data-dt-key'));
          else runCmd();
          cur.input.focus();
        });
        cur.input.addEventListener('keydown', function (e) {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter' || e.keyCode === 13) {
            e.preventDefault();
            if (!e.repeat) runCmd();
          }
        });
        connect();
      },
      onClosed: function () {
        if (activeTerm === cur) activeTerm = null;
        release();
      }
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
      if (w.AccountRoutes&&w.AccountRoutes.active())return;
      if (!s || s.engine !== 'dsh' || !s.dshSessionId || switching(s)) return;
      var rt = getRt(s.dshSessionId);
      if (!rt.following && !rt.followPending) ensureSessionDsh(s).catch(function () {});
    },
    teamSession:function(s){
      if(!H() || H().cur()!==s || s.engine!=='dsh' || removedSids[s.dshSessionId])
        return Promise.reject(Error('请选择当前工作对话'));
      return ensureSessionDsh(s,true);
    },
    teamTarget:function(s){
      const h=H(),api=sharedApi();
      if(!h || h.cur()!==s || switching(s) || s.engine!=='dsh'|| (w.AccountRoutes&&w.AccountRoutes.active()))return null;
      if(api && (!api.available || !api.model || apiReady!==api.stamp || h.secretProblem()))return null;
      const pick=phoneSelection(s);
      if(!api && /^lingda-/.test(pick.provider))return null;
      return pick;
    },
    enableForCurrent: enableForCurrent,
    leave: leave,
    switching: switching,
    preferred: preferred,
    lastModel: lastModel,
    syncApi: syncApi,
    setPreferred: setPreferred,
    isBusy: isBusy,
    isWaiting: isWaiting,
    modelLabel: modelLabel,
    phoneRoute: phoneRoute,
    imageTarget: phoneSelection,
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
    livePermission: livePermission,
    historyCandidates: historyCandidates,
    readHistory: readHistory,
    earlierHistory: earlierHistory,
    openPermPicker: openPermPicker,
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
