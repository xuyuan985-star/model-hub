/* workshop.js — 插件工坊：优先使用随包收录，在线目录提供新增插件与更新。ES2019，面向 Chrome 91 WebView。
 *
 * 数据位置（仓库 main 分支，raw 地址）：
 *   plugins/index.json            收录列表（id / name / version / author / description / path）
 *   plugins/<id>/mod.json         插件清单，下载时拉取并交给 Mods.install 校验
 * 直连 raw.githubusercontent.com 失败时依次走镜像前缀（与应用更新相同的镜像策略）。
 */
(function (w) {
  'use strict';
  var C = w.Core;
  var REPO = 'xuyuan985-star/model-hub';
  var BRANCH = 'main'; // 插件仓库分支；合并前测试可在构建前临时改为 dev
  var RAW = 'https://raw.githubusercontent.com/' + REPO + '/' + BRANCH + '/';
  var MIRRORS = ['', 'https://ghproxy.net/', 'https://gh-proxy.com/', 'https://ghfast.top/'];

  var W = { list: null, error: null, loading: false, loadedAt: 0 };

  /** 依次尝试各镜像地址取 JSON。返回解析后的对象或抛错。 */
  function fetchJsonMirrored(url) {
    var i = 0;
    function next(lastErr) {
      if (i >= MIRRORS.length) return Promise.reject(new Error(lastErr || '所有地址都没连上'));
      var u = MIRRORS[i++] + url;
      return C.net(u, { headers: { 'User-Agent': 'ModelHub' }, timeoutMs: 6000 }).then(function (r) {
        if (!r || !(r.status >= 200 && r.status < 300)) return next(r && (r.error || ('HTTP ' + r.status)));
        try { return JSON.parse(r.body); } catch (e) { return next('返回的不是 JSON'); }
      }, function(e) { return next(e && e.message); });
    }
    return next();
  }

  // Ship the five App plugins alongside their assets. A stale mirror must
  // never replace the package with an older or incompatible release.
  var pack = w.Mods.bundled;
  function validRow(p) {
    return w.Mods.validEntry(p) && w.Mods.validPath(p.path) &&
      !['day-hall','night-hall','blue-fish'].includes(p.id);
  }
  function merge(entries, live) {
    var rows = Object.create(null);
    Object.keys(pack).forEach(function(id){
      rows[id] = Object.assign({}, pack[id], {path:'plugins/'+id+'/mod.json'});
    });
    (Array.isArray(entries) ? entries : []).forEach(function(p) {
      // A cached update has no manifest on disk. Keep the bundled version installable offline.
      if (!validRow(p) || (!live && Object.prototype.hasOwnProperty.call(pack, p.id))) return;
      if (rows[p.id] && (w.Mods.compat(p) || w.Mods.cmpVersion(p.version,rows[p.id].version) <= 0)) return;
      rows[p.id] = p;
    });
    return Object.keys(rows).map(function(id){return rows[id];});
  }
  W.local = function(entry) {
    var m = entry && pack[entry.id];
    return !!(m && m.version === entry.version && !w.Mods.compat(m));
  };

  /** 拉取收录列表。成功后缓存在内存，并写入本地以便离线查看。 */
  W.refresh = function () {
    if (W.loading) return W.promise;
    W.loading = true; W.error = null;
    W.promise = fetchJsonMirrored(RAW + 'plugins/index.json').then(function (idx) {
      var arr = idx && Array.isArray(idx.plugins) ? idx.plugins : null;
      if (!arr) throw new Error('收录列表格式不对');
      var remote = arr.filter(validRow).map(function (p) {
        return { id: p.id, name: String(p.name || p.id).slice(0, 30), version: String(p.version || ''), author: String(p.author || '').slice(0, 30), description: String(p.description || '').slice(0, 120), path: p.path,
          category: typeof p.category === 'string' ? p.category : '', minApp: p.minApp || '', maxApp: p.maxApp || '', demo: p.demo === true };
      });
      if (!remote.length) throw new Error('收录列表里没有可用的插件');
      W.list = merge(remote, true);
      W.loadedAt = Date.now();
      C.store.set('workshop.json', { list: remote, at: W.loadedAt });
      return W.list;
    }).catch(function (e) {
      W.error = e.message || String(e);
      W.list = null;
      W.cached();
      throw e;
    }).then(function (r) { W.loading = false; C.emit('workshop'); return r; }, function (e) { W.loading = false; C.emit('workshop'); throw e; });
    return W.promise;
  };

  /** 读取本地缓存的收录列表（启动时用，不联网）。 */
  W.cached = function () {
    if (!W.list) W.list = merge((C.store.get('workshop.json', null) || {}).list);
    return W.list || [];
  };

  /** 安装内置版本或下载更新，统一由 Mods.install 核对版本与清单。 */
  W.install = function (entry) {
    if (!w.Mods.validEntry(entry) || (!W.local(entry) && !validRow(entry)))
      return Promise.resolve({ok:false,error:'插件来源或版本无效'});
    var blocked = w.Mods.compat(entry);
    if (blocked) return Promise.resolve({ok:false,error:blocked});
    var source = W.local(entry) ? Promise.resolve(pack[entry.id]) : fetchJsonMirrored(RAW + entry.path);
    return source.then(function(raw) {
      return w.Mods.install(raw, entry);
    }, function (e) { return { ok: false, error: '下载失败：' + (e.message || e) }; });
  };

  w.Workshop = W;
})(window);
