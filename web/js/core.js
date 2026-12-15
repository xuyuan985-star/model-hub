/* core.js — 原生桥、本地存储、数据源（秒开：先读缓存/内置快照，再后台刷新）。ES2019，面向 Chrome 91 WebView。 */
(function (w) {
  'use strict';
  var N = w.Native;
  var core = {};
  var listeners = {};
  core.on = function (ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); };
  core.emit = function (ev, a, b) { (listeners[ev] || []).forEach(function (f) { try { f(a, b); } catch (e) { console.error(e); } }); };

  // ---------- 原生桥 ----------
  var pending = {}, seq = 0;
  w.__nativeDone = function (id, json) {
    var p = pending[id]; if (!p) return; delete pending[id];
    var r; try { r = JSON.parse(json); } catch (e) { r = { status: 0, error: '返回内容异常' }; }
    p(r);
  };
  core.info = (function () { try { return JSON.parse(N.info()); } catch (e) { return {}; } })();

  /** 联网。返回 {status, headers, body, bytes, ms, error}；status 0 表示没连上。 */
  core.net = function (url, opt) {
    opt = opt || {};
    return new Promise(function (resolve) {
      var id = 'n' + (++seq), tm = opt.timeoutMs || 20000;
      var t = setTimeout(function () { if (pending[id]) { delete pending[id]; resolve({ status: 0, error: '连接超时' }); } }, tm + 8000);
      pending[id] = function (r) { clearTimeout(t); resolve(r); };
      var body = opt.body == null ? null : (typeof opt.body === 'string' ? opt.body : JSON.stringify(opt.body));
      N.http(id, JSON.stringify({ reader: opt.reader || undefined, url: url, method: opt.method || 'GET', headers: opt.headers || {}, body: body, timeoutMs: tm }));
    });
  };

  /** 下载安装包到应用缓存。返回 {ok, bytes} 或 {ok:false, error}。onBytes(got, total) 报告进度。 */
  var apkPending = {}, apkSeq = 0;
  w.__apkDone = function (id, json) {
    var p = apkPending[id]; if (!p) return; delete apkPending[id];
    var r; try { r = JSON.parse(json); } catch (e) { r = { ok: false, error: '返回内容异常' }; }
    p(r);
  };
  w.__apkProgress = function (id, got, total) {
    var p = apkPending[id]; if (p && p.progress) { try { p.progress(got, total); } catch (e) {} }
  };
  core.fetchApk = function (url, onBytes) {
    return new Promise(function (resolve) {
      var id = 'a' + (++apkSeq);
      var t = setTimeout(function () { if (apkPending[id]) { delete apkPending[id]; resolve({ ok: false, error: '下载超时' }); } }, 300000);
      apkPending[id] = function (r) { clearTimeout(t); resolve(r); };
      apkPending[id].progress = onBytes;
      try { N.downloadApk(id, url); } catch (e) { clearTimeout(t); delete apkPending[id]; resolve({ ok: false, error: String(e && e.message || e) }); }
    });
  };

  // ---------- 本地存储 ----------
  core.store = {
    get: function (name, fb) {
      try { var s = N.readFile(name); return s ? JSON.parse(s) : fb; } catch (e) { return fb; }
    },
    set: function (name, obj) { try { return N.writeFile(name, JSON.stringify(obj)); } catch (e) { return false; } },
    del: function (name) { try { return N.deleteFile(name); } catch (e) { return false; } },
    asset: function (name) { try { var s = N.readAsset(name); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
  };

  // ---------- 设置 ----------
  var defaults = {
    theme: 'auto', currency: 'USD', blend: 3,
    pinned: ['opencode', 'opencode-go', 'commandcode'],
    favorites: [], catalogUrl: '', aaDedupe: true,
    est: { inM: 20, outM: 5 }, aaMode: 'scrape',
    updateMirror: 'auto', customMirror: '', dataRoute: 'auto', showNewsBar: true
  };
  core.settings = Object.assign({}, defaults, core.store.get('settings.json', {}));
  core.saveSettings = function (patch) {
    // Publish a preference patch only after the Android store accepts it.
    var next = patch ? Object.assign({}, core.settings, patch) : core.settings;
    if (!core.store.set('settings.json', next)) return false;
    if (patch) Object.assign(core.settings, patch);
    core.emit('settings');
    return true;
  };

  // ---------- 数据源 ----------
  var sources = {}, definitions = {};
  core.sources = sources;
  // 大快照等到首次访问才跨原生桥读取。保留同步 sources[id] 接口和枚举顺序。
  core.defSource = function (def) {
    definitions[def.id] = def;
    if (!def.lazy && !def.defer) return loadSource(def);
    Object.defineProperty(sources, def.id, {
      enumerable: true, configurable: true,
      get: function () { return loadSource(def); }
    });
  };
  function usable(def, data) {
    return data != null && (!def.valid || def.valid(data));
  }
  function loadSource(def) {
    var s = { def: def, data: null, meta: {}, fetchedAt: 0, checkedAt: 0, origin: 'none', error: null, refreshing: false, version: 0, ms: 0, bytes: 0 };
    Object.defineProperty(sources, def.id, { enumerable: true, configurable: true, writable: true, value: s });
    var c = core.store.get(def.id + '.json', null);
    var origin = 'cache';
    if (!c || !usable(def, c.data)) { c = core.store.asset('web/seed/' + def.id + '.json'); origin = 'seed'; }
    if (c && usable(def, c.data)) {
      s.data = c.data; s.meta = c.meta || {}; s.fetchedAt = c.fetchedAt || 0;
      s.checkedAt = origin === 'cache' ? (c.checkedAt || c.fetchedAt || 0) : 0; s.origin = origin; s.version = 1;
    }
    return s;
  }
  function ttl(s) { var t = s.def.ttlMin; return typeof t === 'function' ? t() : t; }
  function stale(s) { return !s.checkedAt || Date.now() - s.checkedAt > ttl(s) * 60000; }
  core.isStale = stale;
  // 按需榜单先展示本地数据；只有进入过的榜单才参加本次会话的定时刷新。
  var active = {};
  core.useSource = function (id) {
    var s = sources[id];
    active[id] = true;
    if (!s.refreshing && !s.error && stale(s)) core.refresh(id, false);
    return s;
  };
  core.refresh = function (id, force) {
    var s = sources[id];
    if (s.refreshing) return s.promise;
    s.refreshing = true; s.error = null;
    var t0 = Date.now();
    var changed = false;
    s.promise = Promise.resolve().then(function () { return s.def.fetch(s, !!force); }).then(function (out) {
      if (out && out.notModified && s.data != null) { s.checkedAt = Date.now(); if (out.meta) s.meta = out.meta; }
      else {
        if (!out || !usable(s.def, out.data)) throw new Error(s.def.title + '数据异常，已保留本地数据');
        var prev = s.data;
        s.data = out.data; s.meta = out.meta || {}; s.fetchedAt = s.checkedAt = Date.now(); s.origin = 'live'; s.version++;
        changed = true;
        if (s.def.onChange && prev) { try { s.def.onChange(prev, s.data); } catch (e) { console.error(e); } }
      }
      s.cacheFailed = !core.store.set(id + '.json', { fetchedAt: s.fetchedAt, checkedAt: s.checkedAt, meta: s.meta, data: s.data });
      return true;
    }).catch(function (e) {
      s.error = { message: (e && e.message) || String(e), at: Date.now() };
      return false;
    }).then(function (ok) {
      s.refreshing = false; s.ms = Date.now() - t0; core.emit('source', s); if (changed) core.emit('data', id, s);
      return ok;
    });
    core.emit('source', s);
    return s.promise;
  };
  core.refreshAll = function (force) {
    return Promise.all(Object.keys(sources).map(function (id) {
      if (!force && definitions[id].lazy && !active[id]) return true;
      var s = sources[id];
      return (force || stale(s)) ? core.refresh(id, force) : true;
    }));
  };
  core.refreshMessage = function (results) {
    if (!results.some(Boolean)) return '刷新失败，已保留本地数据';
    if (!results.every(Boolean)) return '部分数据未刷新成功';
    if (Object.keys(sources).some(function (id) { return sources[id].cacheFailed; })) return '已更新，部分数据未能保存到本机';
    return '已刷新';
  };
  core.sourceLabel = function (s) {
    if (s.refreshing) return '更新中…';
    if (s.error && !s.checkedAt) return '未更新';
    var t = s.checkedAt || s.fetchedAt;
    if (!t) return s.origin === 'seed' ? '内置数据' : '无数据';
    return core.ago(t);
  };

  // ---------- 小工具 ----------
  core.ago = function (t) {
    var d = Math.max(0, Date.now() - t) / 1000;
    if (d < 60) return '刚刚'; if (d < 3600) return Math.floor(d / 60) + ' 分钟前';
    if (d < 86400) return Math.floor(d / 3600) + ' 小时前'; return Math.floor(d / 86400) + ' 天前';
  };
  /** 精确时间：内置 dayjs 可用时用相对时间插件，否则回退到上面的手写版本。 */
  core.agoAt = function (t) {
    try {
      if (w.dayjs) {
        var d = w.dayjs(t), lib = w.dayjs;
        if (lib.extend && lib.relativeTime) { /* 插件未打包时跳过 */ }
        return d.fromNow ? d.fromNow() : core.ago(t);
      }
    } catch (e) {}
    return core.ago(t);
  };
  /** 格式化成「2026-11-27 09:30」 */
  core.fmtTime = function (t, fmt) {
    try { if (w.dayjs) return w.dayjs(t).format(fmt || 'YYYY-MM-DD HH:mm'); } catch (e) {}
    var d = new Date(t), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  };
  core.esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  core.uid = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); };

  w.Core = core;
})(window);
