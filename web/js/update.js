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
        versionCode: Number(code && code[1]) || 0,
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
      versionCode: Number(j.versionCode)||0,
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
    restore();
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
        if (!info || !/^\d+(\.\d+){1,3}$/.test(info.tag) || !info.apk ||
            !/^[a-f0-9]{64}$/.test(info.sha256) || info.apk.url!=='https://github.com/'+REPO+'/releases/download/'+info.rawTag+'/modelhub.apk') {
          lastErr = '版本信息不完整'; return step();
        }
        if (cmp(info.tag,U.current())<0 && idx < list.length) return step();
        return info;
      });
    }
    U.promise = step().then(function (info) {
      U.lastAt = Date.now();
      U.error = null;
      if(U.latest&&U.latest.newer&&(cmp(U.latest.tag,info.tag)>0||
          (U.latest.tag===info.tag&&U.latest.versionCode>info.versionCode)))return U.latest;
      if(U.dl && U.latest && info.sha256!==U.latest.sha256)return U.latest;
      if(U.latest && info.sha256!==U.latest.sha256)reset();
      U.latest = info;
      C.emit('update', info);
      if(info.newer)consider();
      return info;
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

  // Android 持有唯一的下载任务。WebView 恢复时只接回状态，不重启同一传输。
  var timer=0,waiting=0,restored=false,sources=[],CACHE='pending-update.json',PAUSE='update.pause';
  U.dl=null;U.ready=false;U.installing=false;U.problem='';U.waitWifi=false;
  U.wifi=function(){try{return !!w.Native.updateWifi();}catch(e){return false;}};
  U.copyUrl=function(a){var lines=U.sources(a);return lines.length?lines[0].url:'';};
  function nativeState(){try{return JSON.parse(w.Native.updateState())||{};}catch(e){return {};}}
  function reset(){
    clearTimeout(timer);clearTimeout(waiting);
    U.dl=null;U.ready=U.waitWifi=false;U.problem='';
  }
  function paused(){try{return w.localStorage.getItem(PAUSE)===U.latest.sha256;}catch(e){return false;}}
  function hold(on){try{if(on)w.localStorage.setItem(PAUSE,U.latest.sha256);else w.localStorage.removeItem(PAUSE);}catch(e){}}
  function notify(){C.emit('updl');if(!U.snoozed())C.emit('updatePrompt',U.latest);}
  function waitForWifi(){
    clearTimeout(waiting);U.waitWifi=true;
    if(C.settings.wifiUpdate!==false&&!paused())waiting=setTimeout(function(){
      if(docVisible()&&U.wifi())consider();else waitForWifi();
    },12000);
  }
  function docVisible(){return !w.document.hidden;}
  function consider(){
    var l=U.latest;if(!l||!l.newer||U.privateOnly||U.installing||U.dl)return;
    if(U.ready){
      if(nativeState().state==='ready'){notify();return;}
      U.ready=false;
    }
    if(paused()){C.emit('updl');return;}
    if(C.settings.wifiUpdate!==false&&U.wifi()){begin(true,false);return;}
    if(!U.wifi())waitForWifi();
    notify();
  }
  function restore(){
    if(restored||U.privateOnly)return;restored=true;
    var l=C.store.get(CACHE,null);
    if(!l||!l.apk||l.apk.name!=='modelhub.apk'||l.apk.url!=='https://github.com/'+REPO+'/releases/download/'+l.rawTag+'/modelhub.apk'||
      !/^[a-f0-9]{64}$/.test(l.sha256)||!(cmp(l.tag,U.current())>0||isPatchNewer(l.tag,l.versionCode))){
      if(l)C.store.del(CACHE);return;
    }
    U.latest=l;C.emit('update',l);begin(true,true);
  }
  function begin(auto,cacheOnly,lockWifi){
    var l=U.latest;
    if(U.privateOnly||!l||!l.newer||!l.apk||U.dl||U.installing)return;
    clearTimeout(waiting);clearTimeout(timer);
    sources=U.sources(l.apk);
    var req={auto:auto,wifiOnly:auto||!!lockWifi,cacheOnly:cacheOnly,sha:l.sha256,tag:l.tag,size:l.apk.size||0,
      urls:sources.map(function(line){return line.url;})};
    U.waitWifi=U.ready=false;U.problem='';
    if(!cacheOnly){hold(false);C.store.set(CACHE,l);}
    try{
      if(!w.Native.updateRequest(JSON.stringify(req)))throw Error();
      U.dl={auto:auto,pct:0,total:req.size,via:'',phase:cacheOnly?'verifying':'pending'};
      C.emit('updl');
      function poll(){
        var d=U.dl,s=nativeState();
        if(!d||U.latest.sha256!==req.sha)return;
        if(s.sha!==req.sha){fail('下载任务已结束，请重新检查',auto);return;}
        if(['pending','downloading','verifying'].indexOf(s.state)>=0){
          d.phase=s.state;d.auto=!!s.auto;d.total=s.total||req.size;
          d.pct=d.total?Math.max(0,Math.min(100,Math.floor(s.got*100/d.total))):0;
          d.via=(sources[s.line]||{}).name||'';
          C.emit('updl');timer=setTimeout(poll,600);return;
        }
        U.dl=null;
        if(s.state==='ready'){U.ready=true;U.problem='';notify();return;}
        if(s.state==='missing'){consider();return;}
        if(s.state==='wifi'){
          waitForWifi();U.problem=s.message;notify();return;
        }
        if(s.state==='paused'){hold(true);U.problem='已暂停，手动继续时保留进度';C.emit('updl');return;}
        fail(s.message||'下载未完成，请稍后再试',auto);
      }
      timer=setTimeout(poll,60);
    }catch(e){fail('暂时无法启动下载，请稍后重试',auto);}
  }
  function fail(text,silent){
    U.dl=null;U.problem=text;U.ready=false;
    C.emit('updl',silent?null:{done:true,ok:false,msg:text});
  }
  U.setWifi=function(enabled){
    if(U.privateOnly||!C.saveSettings({wifiUpdate:enabled}))return false;
    if(!enabled){clearTimeout(waiting);if(U.dl&&U.dl.auto)U.pause();}
    else if(U.latest&&U.latest.newer){hold(false);consider();}
    return true;
  };
  U.pause=function(){if(!U.dl||U.privateOnly)return;hold(true);w.Native.updatePause();};
  U.start=function(){
    if(U.privateOnly||!U.latest||!U.latest.newer||U.dl||U.installing)return;
    if(U.ready){
      U.installing=true;C.emit('updl');
      try{if(w.Native.installReady(U.latest.sha256))return;}catch(e){}
      w.__installResult('failed','安装包已失效，请重新下载');return;
    }
    var wifi=U.wifi();
    if(!wifi&&!w.confirm('当前没有连接 Wi-Fi，继续下载可能消耗移动流量。仍要下载吗？'))return;
    begin(false,false,wifi);
  };
  w.__installResult=function(state,text){
    U.installing=false;
    if(state==='failed'){U.ready=false;U.problem=text;}
    if(state==='opened')U.snooze();
    C.emit('updl',{done:true,ok:state==='opened',msg:text});
  };
  w.document.addEventListener('visibilitychange',function(){
    if(!docVisible()||U.privateOnly)return;
    if(U.waitWifi||U.ready)consider();
  });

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
    restore();
    if(U.waitWifi||U.ready)consider();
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
