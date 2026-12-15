/* update.js — 支持中国境内镜像免梯检查与下载更新（内置 SHA-256 校验，防镜像篡改）。ES2019。 */
(function (w) {
  'use strict';
  var C = w.Core;
  var REPO = 'xuyuan985-star/model-hub';
  var API = 'https://api.github.com/repos/' + REPO + '/releases/latest';

  // 国内可直接访问的实时元数据镜像（优先实时代理 raw，避免 jsDelivr 缓存延迟，最后保底 GitHub API）
  var RAW_LATEST = 'https://raw.githubusercontent.com/' + REPO + '/main/latest.json';
  var META_URLS = [
    { name: '国内实时镜像 1', url: 'https://gh-proxy.org/' + RAW_LATEST },
    { name: '国内实时镜像 2', url: 'https://gh-proxy.com/' + RAW_LATEST },
    { name: 'jsDelivr 镜像', url: 'https://fastly.jsdelivr.net/gh/' + REPO + '@main/latest.json' },
    { name: 'CF 镜像', url: 'https://testingcf.jsdelivr.net/gh/' + REPO + '@main/latest.json' },
    { name: 'GitHub API', url: API, isApi: true }
  ];

  // 国内加速镜像列表（默认自动优先国内镜像，最后保底直连 GitHub；用户也可在设置里固定线路）
  var MIRROR_LIST = [
    { id: 'gh-proxy-org', name: '国内加速 1 (gh-proxy.org)', prefix: 'https://gh-proxy.org/' },
    { id: 'gh-proxy-com', name: '国内加速 2 (gh-proxy.com)', prefix: 'https://gh-proxy.com/' },
    { id: 'wget-la', name: '国内加速 3 (wget.la)', prefix: 'https://wget.la/' },
    { id: 'ghfast', name: '国内加速 4 (ghfast.top)', prefix: 'https://ghfast.top/' },
    { id: 'ghproxy-net', name: '国内加速 5 (ghproxy.net)', prefix: 'https://ghproxy.net/' },
    { id: 'direct', name: 'GitHub 直连', prefix: '' }
  ];

  var U = { REPO: REPO, MIRRORS: MIRROR_LIST, latest: null, checking: false, lastAt: 0, error: null };
  // 内测版仅私下分发，不能从 GitHub 公测源检查、复制或下载更新。
  U.privateOnly = (C.info || {}).packageName === 'app.modelhub.trial';
  try { if (w.Native && w.Native.trialBuild && w.Native.trialBuild()) U.privateOnly = true; } catch (e) {}
  var PRIVATE_NOTICE = '内测版请联系开发者获取更新包';
  function isPatchNewer(ver, code) {
    var installed = Number((C.info || {}).versionCode);
    return cmp(ver, U.current()) === 0 && installed > 0 && Number(code) > installed;
  }

  function parts(v) { return String(v || '0').replace(/^v/i, '').split(/[.+-]/).map(function (x) { return parseInt(x, 10) || 0; }); }
  function cmp(a, b) {
    var x = parts(a), y = parts(b);
    for (var i = 0; i < Math.max(x.length, y.length); i++) {
      var d = (x[i] || 0) - (y[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }
  U.cmp = cmp;
  // C.info 在浏览器/无原生桥时可能是 null（JSON.parse(null) === null），必须兜底，否则设置→更新整页抛错
  U.current = function () { var inf = C.info || {}; return String(inf.version || '0'); };

  function extractSha(text) {
    var m = String(text || '').match(/SHA256[:：\s]+([0-9a-fA-F]{64})/i);
    return m ? m[1].toLowerCase() : '';
  }

  /** 把 latest.json 或 GitHub Releases API 的返回统一成 {rawTag, tag, newer, apk, sha256, notes, page, at, via}。 */
  function normalizeMeta(j, isApi, via) {
    if (!j || typeof j !== 'object') return null;
    if (isApi) {
      var apk = (j.assets || []).filter(function (a) { return a.name === 'modelhub.apk'; })[0];
      if (!apk) return null;
      var rawTag = String(j.tag_name || '');
      if (!rawTag) return null;
      var sha = (apk && apk.digest && /^sha256:/i.test(apk.digest) ? apk.digest.slice(7).toLowerCase() : '') || extractSha(j.body);
      var code = String(j.body || '').match(/\bversionCode\s*[:= ]\s*(\d+)/i);
      var patchNewer = isPatchNewer(rawTag, code && code[1]);
      return {
        rawTag: rawTag,
        tag: rawTag.replace(/^v/i, ''),
        newer: cmp(rawTag, U.current()) > 0 || patchNewer,
        isPatch: patchNewer,
        apk: apk ? { name: apk.name, size: apk.size || 0, url: apk.browser_download_url } : null,
        sha256: sha,
        notes: String(j.body || ''),
        page: j.html_url || ('https://github.com/' + REPO + '/releases/tag/' + encodeURIComponent(rawTag)),
        at: j.published_at || '',
        via: via
      };
    }
    var ver = String(j.version || j.tag || '').replace(/^v/i, '');
    if (!ver) return null;
    var rtag = j.tag || ('v' + ver);
    var fname = j.apkName || 'modelhub.apk';
    if (fname !== 'modelhub.apk' || (j.packageName && j.packageName !== 'app.modelhub')) return null;
    var url = j.apkUrl || ('https://github.com/' + REPO + '/releases/download/' + encodeURIComponent(rtag) + '/' + encodeURIComponent(fname));
    var patchNewer2 = isPatchNewer(ver, j.versionCode);
    return {
      rawTag: rtag,
      tag: ver,
      newer: cmp(ver, U.current()) > 0 || patchNewer2,
      isPatch: patchNewer2,
      apk: { name: fname, size: +j.size || 0, url: url },
      sha256: String(j.sha256 || '').toLowerCase(),
      notes: String(j.notes || ''),
      page: j.page || ('https://github.com/' + REPO + '/releases/tag/' + encodeURIComponent(rtag)),
      at: j.publishedAt || '',
      via: via
    };
  }

  /** 按用户所选线路偏好决定检查顺序：选「直连」时优先 GitHub API，默认「国内镜像」先查免梯实时镜像。 */
  function metaOrder() {
    var pref = C.settings.updateMirror || 'auto';
    if (pref === 'direct') return [META_URLS[4], META_URLS[0], META_URLS[1], META_URLS[2], META_URLS[3]];
    return META_URLS;
  }

  /** 检查最新版本：依次尝试国内 CDN 与 GitHub API，任一成功即返回。 */
  U.check = function () {
    if (U.privateOnly) return Promise.resolve(null);
    if (U.checking) return U.promise;
    U.checking = true; U.error = null;
    var list = metaOrder(), idx = 0, lastErr = '检查更新失败';
    function step() {
      if (idx >= list.length) return Promise.reject(new Error(lastErr));
      var item = list[idx++];
      var hdr = item.isApi
        ? { Accept: 'application/vnd.github+json', 'User-Agent': 'ModelHub-Android' }
        : { Accept: 'application/json', 'User-Agent': 'ModelHub-Android' };
      // 加时间戳参数绕开代理缓存
      var u = item.isApi ? item.url : (item.url + '?t=' + Math.floor(Date.now() / 60000));
      return C.net(u, { headers: hdr, timeoutMs: 10000 }).then(function (r) {
        if (!r.status) { lastErr = r.error || '网络不通'; return step(); }
        if (r.status === 404) { lastErr = '尚未发布版本信息'; return step(); }
        if (r.status === 403 || r.status === 429) { lastErr = '请求过于频繁'; return step(); }
        if (r.status >= 400) { lastErr = '服务器返回 ' + r.status; return step(); }
        var j;
        try { j = JSON.parse(r.body); } catch (e) { lastErr = '版本信息格式异常'; return step(); }
        var info = normalizeMeta(j, item.isApi, item.name);
        if (!info) { lastErr = '版本信息不完整'; return step(); }
        return info;
      });
    }
    U.promise = step().then(function (info) {
      U.latest = info;
      U.lastAt = Date.now();
      U.error = null;
      C.emit('update', U.latest);
      return U.latest;
    }).catch(function (e) {
      U.error = { message: (e && e.message) || '检查更新失败', at: Date.now() };
      return null;
    }).then(function (v) { U.checking = false; return v; });
    return U.promise;
  };

  /** 生成候选下载地址：默认国内加速镜像优先，全部失败再回退 GitHub 直连；支持自定义镜像前缀。 */
  U.sources = function (asset) {
    if (U.privateOnly) return [];
    var base = (asset && (asset.url || asset.browser_download_url)) ||
      ('https://github.com/' + REPO + '/releases/download/' + encodeURIComponent(U.latest ? U.latest.rawTag : '') + '/' + encodeURIComponent((asset && asset.name) || 'modelhub.apk'));
    var pref = C.settings.updateMirror || 'auto';
    var custom = String(C.settings.customMirror || '').trim();
    var arr = [];
    // SEC-03：自定义镜像只认 https，明文线路拿不到安装包。
    if (custom && /^https:\/\//.test(custom)) {
      if (custom.charAt(custom.length - 1) !== '/') custom += '/';
      arr.push({ name: '自定义镜像', prefix: custom, url: custom + base });
    }
    var ordered = MIRROR_LIST.slice();
    if (pref !== 'auto') {
      var hit = ordered.filter(function (m) { return m.id === pref; })[0];
      if (hit) ordered = [hit].concat(ordered.filter(function (m) { return m.id !== pref; }));
    }
    ordered.forEach(function (m) { arr.push({ name: m.name, prefix: m.prefix, url: m.prefix + base }); });
    return arr;
  };

  /**
   * 依次尝试各镜像下载安装包，下载完核对 SHA-256，校验不过则自动换下一条镜像，
   * 确保无梯下载既快又安全。
   *
   * 校验值是「这条线路给的文件就是官方那一份」的唯一凭据，所以两种情况一律拒绝安装：
   *  1) 版本信息（latest.json / Releases API）里没有 sha256 —— 无从比对；
   *  2) 原生下载没回报 sha256 —— 算不出摘要。
   * （以前这两种情况都直接放行，等于只要镜像肯给一个 APK 就能装上。）
   */
  var NO_SHA = '更新包缺少校验值，已取消安装（为防镜像篡改，只安装带 SHA-256 的更新包）';
  var NO_DIGEST = '无法校验安装包（原生未返回校验值），已取消安装';

  /**
   * SEC-03：直调原生下载，把期望 SHA-256 一起交给原生比对。
   * core.js 的 fetchApk 只传两参（拿不到摘要期望值），所以这里自带一张 pending 表；
   * 回调是链式接在 core.js 之后，原来的 fetchApk 不受影响。
   */
  var apkOwn = {}, apkOwnSeq = 0;
  var prevDone = w.__apkDone, prevProgress = w.__apkProgress;
  w.__apkDone = function (id, json) {
    var p = apkOwn[id];
    if (p) { delete apkOwn[id]; clearTimeout(p.timer); p.resolve(json); return; }
    if (typeof prevDone === 'function') { try { prevDone(id, json); } catch (e) {} }
  };
  w.__apkProgress = function (id, got, total) {
    var p = apkOwn[id];
    if (p) { if (p.onBytes) { try { p.onBytes(got, total); } catch (e) {} } return; }
    if (typeof prevProgress === 'function') { try { prevProgress(id, got, total); } catch (e) {} }
  };
  function nativeApk(url, wantSha, onBytes) {
    return new Promise(function (resolve) {
      var id = 'u' + (++apkOwnSeq);
      // 持续传输的大包不应在五分钟后重启下载。
      function timeout() {
        if (apkOwn[id]) { delete apkOwn[id]; resolve({ ok: false, error: '下载超时' }); }
      }
      var timer = setTimeout(timeout, 300000);
      apkOwn[id] = {
        timer: timer, onBytes: function (got, total) {
          clearTimeout(timer);
          apkOwn[id].timer = timer = setTimeout(timeout, 300000);
          if (onBytes) onBytes(got, total);
        },
        resolve: function (json) {
          var r; try { r = JSON.parse(json); } catch (e) { r = { ok: false, error: '返回内容异常' }; }
          resolve(r);
        }
      };
      try { w.Native.downloadApk(id, url, wantSha); } catch (e) {
        clearTimeout(timer); delete apkOwn[id];
        resolve({ ok: false, error: String(e && e.message || e) });
      }
    });
  }
  U.download = function (asset, onProgress, onBytes) {
    if (U.privateOnly) return Promise.resolve({ ok: false, error: PRIVATE_NOTICE });
    var wantSha = (U.latest && U.latest.sha256) ? String(U.latest.sha256).toLowerCase() : '';
    if (!/^[0-9a-f]{64}$/.test(wantSha)) return Promise.resolve({ ok: false, error: NO_SHA });
    var list = U.sources(asset), i = 0;
    var lastErr = '';
    function next() {
      if (i >= list.length) {
        return Promise.resolve({ ok: false, error: lastErr || '所有镜像均下载失败，可复制链接到浏览器下载' });
      }
      var item = list[i++];
      if (onProgress) onProgress({ name: item.name, mirror: item.prefix, url: item.url, step: i, total: list.length });
      return nativeApk(item.url, wantSha, onBytes).then(function (r) {
        if (r && r.ok) {
          var got = String(r.sha256 || '').toLowerCase();
          if (!/^[0-9a-f]{64}$/.test(got)) return { ok: false, error: NO_DIGEST };
          if (got !== wantSha) {
            lastErr = '文件校验不一致，已自动换线路';
            return next();
          }
          return { ok: true, mirror: item.prefix, name: item.name, sha256: got };
        }
        lastErr = (r && r.error) || '下载失败';
        return next();
      });
    }
    return next();
  };

  /** 返回当前优先镜像下的 APK 下载链接，方便用户一键复制。 */
  U.copyUrl = function (asset) {
    var list = U.sources(asset);
    return list.length ? list[0].url : '';
  };

  /**
   * 一键更新：下载（自动换镜像 + 校验）并拉起安装。进度放在 U.dl，通过 'updl' 事件通知界面，
   * 弹窗和「更多」页的更新卡片共用这一份状态。
   */
  U.dl = null;
  U.start = function () {
    if (U.privateOnly || U.dl || !U.latest || !U.latest.newer || !U.latest.apk) return;
    var asset = U.latest.apk, last = 0;
    U.dl = { pct: 0, via: '', total: asset.size || 0 };
    C.emit('updl');
    U.download(asset, function (p) {
      if (!U.dl) return;
      U.dl.pct = 0; U.dl.via = p.name || ''; C.emit('updl');
    }, function (got, total) {
      var now = Date.now();
      if (!U.dl || (now - last < 250 && got < total)) return;
      last = now;
      U.dl.total = total || asset.size || 0;
      U.dl.pct = U.dl.total ? Math.min(100, Math.round(got / U.dl.total * 100)) : 0;
      C.emit('updl');
    }).then(function (r) {
      if (!r.ok) { U.dl = null; C.emit('updl', { done: true, ok: false, msg: r.error || '下载失败' }); return; }
      if (U.dl) { U.dl.pct = 100; C.emit('updl'); }
      var res;
      // SEC-03：安装前原生再算一次摘要比对，期望值必须一起传下去。
      try { res = JSON.parse(w.Native.installApk(r.sha256)); } catch (e) { res = { ok: false, error: String(e && e.message || e) }; }
      var msg = res.ok ? '校验通过，按提示完成安装'
        : res.need === 'permission' ? '请先允许安装，返回后再点一次更新'
        : (res.error || '未能拉起安装界面');
      setTimeout(function () { U.dl = null; C.emit('updl', { done: true, ok: !!res.ok, msg: msg }); }, 600);
    });
  };

  /** 「稍后再说」：同一个版本 24 小时内不再自动弹窗。 */
  var SNOOZE = 'update.snooze';
  U.snooze = function () {
    if (!U.latest) return;
    try { w.localStorage.setItem(SNOOZE, JSON.stringify({ tag: U.latest.tag, at: Date.now() })); } catch (e) {}
  };
  U.snoozed = function () {
    try {
      var s = JSON.parse(w.localStorage.getItem(SNOOZE) || 'null');
      return !!(s && U.latest && s.tag === U.latest.tag && Date.now() - s.at < 24 * 3600 * 1000);
    } catch (e) { return false; }
  };

  /** 每次打开应用都静默检查一次（30 分钟内不重复），查到新版由界面弹窗提醒。 */
  U.autoCheck = function (force) {
    if (U.privateOnly) return null;
    var KEY = 'update.checkedAt', last = 0;
    try { last = parseInt(w.localStorage.getItem(KEY) || '0', 10) || 0; } catch (e) { last = 0; }
    // force：打开应用 / 回前台 / 断网重连这三种时机必须真查一次，穿透 30 分钟节流
    if (!force && Date.now() - last < 30 * 60 * 1000 && U.latest) return null;
    return U.check().then(function (r) {
      if (r) { try { w.localStorage.setItem(KEY, String(Date.now())); } catch (e) {} }
      return r;
    });
  };

  w.Update = U;
})(window);
