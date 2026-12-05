/* arena-live.js — arena 榜单线上快照拉取与合并。ES2019，面向 Chrome 91 WebView。
 * 流程：先走 core 里 arena 数据源自带的拉取通道（def.fetch）；拿不到再按 ARENA_SNAPSHOT_URLS 顺序拉线上快照。
 * 合并：以 name 为键做字段级覆盖，线上缺字段不会破坏本地数据；线上新增条目追加到末尾。
 * 只读 C.sources.arena / C.store / C.emit，不改任何既有文件。
 */
(function (w) {
  'use strict';
  var C = w.Core || {};

  /* 快照地址：主地址 + 镜像地址（占位常量，部署时替换成真实主机） */
  var ARENA_SNAPSHOT_URLS = [
    'https://[ARENA_SNAPSHOT_HOST]/api/arena/snapshot.json',
    'https://[ARENA_MIRROR_HOST]/arena/snapshot.json'
  ];

  /* 允许线上覆盖的字段：线上有值才覆盖，线上没值就保留本地原值 */
  var MERGE_FIELDS = ['idx', 'idxLo', 'idxHi', 'rank', 'sess', 'chat', 'code', 'work', 'task', 'net', 'praise', 'steer', 'bash', 'halluc', 'cost', 'tok'];

  var TIMEOUT_MS = 15000;
  var AUTO_DELAY_MS = 1500;
  var MAX_RETRY = 10;

  /* 运行时状态：at = 最近一次成功拉取（毫秒），state = idle | ok | fail */
  var W = { at: 0, state: 'idle', err: null, pulling: null };

  function src() {
    try { return C && C.sources && C.sources.arena ? C.sources.arena : null; } catch (e) { return null; }
  }
  function warn(msg) {
    try { if (w.console && w.console.warn) w.console.warn('[arena-live] ' + msg); } catch (e) {}
  }
  function errText(e) {
    if (e && (e.message || e.error)) return String(e.message || e.error);
    return String(e);
  }

  /** 线上字段算不算「有值」：null / undefined / 空串 / NaN 算没有，0 算有 */
  function ok(v) {
    if (v === undefined || v === null) return false;
    if (typeof v === 'number') return isFinite(v);
    if (typeof v === 'string') return v !== '';
    return true;
  }

  function keyOf(name) { return String(name == null ? '' : name).trim(); }

  /** 兼容三种快照形状：{data:{models:[...]}} / {models:[...]} / [...] */
  function pickModels(j) {
    if (!j) return null;
    if (Array.isArray(j)) return j;
    if (Array.isArray(j.models)) return j.models;
    if (j.data) {
      if (Array.isArray(j.data)) return j.data;
      if (Array.isArray(j.data.models)) return j.data.models;
    }
    return null;
  }

  function readJson(res) {
    try {
      if (res && typeof res.json === 'function') return Promise.resolve(res.json());
      if (res && typeof res.text === 'function') {
        return Promise.resolve(res.text()).then(function (t) { return JSON.parse(t); });
      }
      if (res && typeof res.body === 'string') return Promise.resolve(JSON.parse(res.body));
    } catch (e) { return Promise.reject(e); }
    return Promise.reject(new Error('快照响应不可读'));
  }

  /** 给请求加超时；无论哪条路先到都要清掉定时器，避免挂着不动 */
  function withTimeout(p, ms) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = setTimeout(function () {
        if (done) return; done = true; reject(new Error('快照请求超时'));
      }, ms);
      p.then(function (v) {
        if (done) return; done = true; clearTimeout(t); resolve(v);
      }, function (e) {
        if (done) return; done = true; clearTimeout(t); reject(e);
      });
    });
  }

  /** 既有拉取通道：数据源自带的 def.fetch。拿不到 models 就返回 null，交给线上快照兜底。 */
  function viaDef(s) {
    var f = s && s.def && typeof s.def.fetch === 'function' ? s.def.fetch : null;
    if (!f) return Promise.resolve(null);
    return Promise.resolve().then(function () { return f(s, false); })
      .then(function (out) { return pickModels(out) ? out : null; })
      .catch(function (e) {
        warn('既有拉取通道失败（' + errText(e) + '），改走线上快照');
        return null;
      });
  }

  /** 线上快照：按顺序试，第一个 res.ok 且能解析出 models 的用；全失败 reject。 */
  function viaHttp() {
    if (!w.fetch) return Promise.resolve(false);
    /* 还带着 [占位] 的地址直接跳过，不然每次启动都要白等一次 DNS 失败 */
    var urls = ARENA_SNAPSHOT_URLS.filter(function (u) { return u && u.indexOf('[') < 0; });
    if (!urls.length) return Promise.reject(new Error('没有配置可用的快照地址'));
    var lastErr = '没有可用的快照地址';
    function next() {
      if (!urls.length) return Promise.reject(new Error(lastErr));
      var u = urls.shift();
      return withTimeout(Promise.resolve().then(function () {
        return w.fetch(u, { method: 'GET', headers: { Accept: 'application/json' }, cache: 'no-store' });
      }), TIMEOUT_MS).then(function (res) {
        if (!res || !res.ok) {
          lastErr = '快照返回 ' + ((res && res.status) || '异常') + '：' + u;
          return next();
        }
        return readJson(res).then(function (j) {
          if (!pickModels(j)) { lastErr = '快照里没有 models：' + u; return next(); }
          return j;
        });
      }).catch(function (e) {
        lastErr = errText(e) + '：' + u;
        return next();
      });
    }
    return next();
  }

  /** 合并线上条目到本地 models。返回 {updated, added, total}。 */
  function merge(s, online) {
    var d = s.data || {};
    var local = Array.isArray(d.models) ? d.models : [];
    var byName = {};
    local.forEach(function (m) { if (m && m.name != null) byName[keyOf(m.name)] = m; });
    var out = local.slice();
    var st = { updated: 0, added: 0, total: 0 };
    online.forEach(function (o) {
      if (!o || typeof o !== 'object') return;
      var k = o.name == null ? '' : keyOf(o.name);
      var hit = k && byName[k] ? byName[k] : null;
      if (hit) {
        MERGE_FIELDS.forEach(function (f) { if (ok(o[f])) hit[f] = o[f]; });
        st.updated++;
        return;
      }
      var copy = {};
      Object.keys(o).forEach(function (f) { copy[f] = o[f]; });
      if (k) byName[k] = copy;
      out.push(copy);
      st.added++;
    });
    d.models = out;
    s.data = d;
    st.total = out.length;
    return st;
  }

  /** 合并结果落到内存 + 本地缓存 + 广播 data 事件。 */
  function commit(s, online, via) {
    var st = merge(s, online);
    var now = Date.now();
    s.meta = s.meta || {};
    s.meta.via = via;
    /* 内存里保持毫秒时间戳：core.sourceLabel / core.ago 要做算术 */
    s.fetchedAt = s.checkedAt = now;
    s.origin = 'live';
    s.error = null;
    s.version = (typeof s.version === 'number' ? s.version : 0) + 1;
    W.at = now; W.state = 'ok'; W.err = null;
    if (C.store && typeof C.store.set === 'function') {
      /* 缓存 fetchedAt 按约定写 ISO 串；checkedAt 留毫秒数，下次启动 core.defSource 读缓存时标签才不会算出 NaN */
      C.store.set('arena.json', { fetchedAt: new Date(now).toISOString(), checkedAt: now, meta: s.meta, data: s.data });
    }
    if (typeof C.emit === 'function') C.emit('data', 'arena', s);
    return st;
  }

  /** 拉一次线上快照并合并。永远 resolve（true 成功 / false 失败），不抛异常。 */
  function pull() {
    var s;
    try { s = src(); } catch (e) { s = null; }
    if (!s) {
      W.state = 'fail'; W.err = 'arena 数据源未就绪';
      warn(W.err);
      return Promise.resolve(false);
    }
    if (W.pulling) return W.pulling;
    var p = Promise.resolve()
      .then(function () { return viaDef(s); })
      .then(function (json) {
        if (json) return { json: json, via: '既有通道' };
        return viaHttp().then(function (j) { return { json: j, via: '线上快照' }; });
      })
      .then(function (r) {
        var models = pickModels(r.json);
        if (!models || !models.length) throw new Error('快照里没有可用条目');
        var st = commit(s, models, r.via);
        warn('已更新：覆盖 ' + st.updated + ' 条，新增 ' + st.added + ' 条，共 ' + st.total + ' 条（' + r.via + '）');
        return true;
      })
      .catch(function (e) {
        W.state = 'fail'; W.err = errText(e);
        warn('拉取失败：' + W.err + '（已保留本地数据）');
        return false;
      });
    W.pulling = p.then(function (good) {
      W.pulling = null; return good;
    }, function (e) {
      W.pulling = null; W.state = 'fail'; W.err = errText(e);
      warn('拉取失败：' + W.err + '（已保留本地数据）');
      return false;
    });
    return W.pulling;
  }

  /** 最近一次成功拉取的时间（毫秒数）；没有就 0。 */
  function lastAt() {
    var a = W.at || 0, b = 0;
    try {
      var s = src();
      var t = s && s.fetchedAt != null ? s.fetchedAt : 0;
      if (typeof t === 'string') { var p = Date.parse(t); t = isFinite(p) ? p : 0; }
      b = typeof t === 'number' && isFinite(t) ? t : 0;
    } catch (e) { b = 0; }
    return Math.max(a, b) || 0;
  }

  /** 'idle' | 'ok' | 'fail' */
  function status() { return W.state || 'idle'; }

  /* 距上次成功拉取不足这个间隔就不再自动拉，避免每次启动都打一次网络 */
  var AUTO_MIN_GAP_MS = 10 * 60 * 1000;

  /** 数据是不是还新鲜：core 有 isStale 就听它的，否则按 AUTO_MIN_GAP_MS 自己算 */
  function fresh(s) {
    try {
      if (typeof C.isStale === 'function') return !C.isStale(s);
    } catch (e) {}
    var t = s && s.fetchedAt != null ? s.fetchedAt : 0;
    if (typeof t === 'string') { var p = Date.parse(t); t = isFinite(p) ? p : 0; }
    if (typeof t !== 'number' || !isFinite(t) || t <= 0) return false;
    return (Date.now() - t) < AUTO_MIN_GAP_MS;
  }

  function auto(n) {
    try {
      var s = src();
      if (s) {
        if (fresh(s)) { W.state = 'ok'; return; }
        setTimeout(function () { pull(); }, AUTO_DELAY_MS);
        return;
      }
      if (n >= MAX_RETRY) { warn('未找到 arena 数据源，放弃自动拉取'); return; }
      setTimeout(function () { auto(n + 1); }, AUTO_DELAY_MS);
    } catch (e) { warn('自动拉取启动失败：' + errText(e)); }
  }

  try {
    w.ArenaLive = { pull: pull, lastAt: lastAt, status: status, ARENA_SNAPSHOT_URLS: ARENA_SNAPSHOT_URLS };
  } catch (e) { warn('挂载 ArenaLive 失败：' + errText(e)); }

  try { auto(0); } catch (e) { warn('自动拉取启动失败：' + errText(e)); }
})(window);
