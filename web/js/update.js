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

  // Multiple signed builds can share a versionCode. Native also matches the installed file's SHA.
  function patchesOf(j) {
    var here = C.info || {};
    if (j.packageName!==here.packageName || !/^[a-f0-9]{64}$/.test(here.updateSigner||'') ||
        String(j.signerSha256||'').toLowerCase()!==here.updateSigner ||
        !Array.isArray(j.patches) || j.patches.length > 12 || j.benchmarkOnly ||
        typeof j.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(j.sha256) ||
        !Number.isInteger(j.versionCode) || !(j.versionCode > Number(here.versionCode)) ||
        !Number.isInteger(j.size) || !(j.size > 0 && j.size <= 900 * 1048576)) return [];
    return j.patches.filter(function (p) {
      return p && p.format === 'ld-apk-v1' && p.fromVersion === U.current() &&
        p.fromVersionCode === Number(here.versionCode) && Number.isInteger(p.fromSize) && p.fromSize > 0 &&
        typeof p.fromSha256 === 'string' && typeof p.sha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(p.fromSha256) && /^[a-f0-9]{64}$/.test(p.sha256) &&
        Number.isInteger(p.size) && p.size >= 96 && p.size < j.size &&
        p.name === 'delta-' + p.fromVersionCode + '-' + p.fromSha256.slice(0,16) + '-' + j.sha256.slice(0,16) + '.ldp';
    }).map(function (p) {
      return {format:p.format,fromVersion:p.fromVersion,fromVersionCode:p.fromVersionCode,fromSize:p.fromSize,
        fromSha256:p.fromSha256,sha256:p.sha256,name:p.name,size:p.size};
    });
  }
  U.hasDelta = function () { return !!(U.latest && U.latest.patches && U.latest.patches.length); };
  U.formatBytes = function (n) {
    if(!n)return '0 B';
    return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MiB' : n < 1024 ? n + ' B' : Math.round(n / 1024) + ' KiB';
  };
  U.bytes = function () {
    var record = U.dl || U.record;
    if (record && record.total > 0 && (!record.delta || record.matchedSize)) return record.total;
    return U.hasDelta() ? Math.max.apply(null,U.latest.patches.map(function (p) { return p.size; })) :
      (U.latest && U.latest.apk && U.latest.apk.size || 0);
  };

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
    if (j.benchmarkOnly || fname !== 'modelhub.apk' || (j.packageName && j.packageName !== 'app.modelhub')) return null;
    var url = j.apkUrl || ('https://github.com/' + REPO + '/releases/download/' + encodeURIComponent(rtag) + '/' + encodeURIComponent(fname));
    var patchNewer2 = isPatchNewer(ver, j.versionCode);
    return {
      rawTag: rtag,
      tag: ver,
      newer: cmp(ver, U.current()) > 0 || patchNewer2,
      versionCode: Number(j.versionCode)||0,
      packageName:j.packageName,signerSha256:j.signerSha256,
      patches: typeof j.sha256 === 'string' ? patchesOf(j) : [],
      isPatch: patchNewer2,
      apk: { name: fname, size: +j.size || 0, url: url },
      sha256: String(j.sha256 || '').toLowerCase(),
      notes: String(j.notes || ''),
      page: j.page || ('https://github.com/' + REPO + '/releases/tag/' + encodeURIComponent(rtag)),
      at: j.publishedAt || '',
      via: via
    };
  }

  // Queue both origins in the first batch, even when the native HTTP pool is busy.
  // A mirror returning the installed build cannot establish that no upgrade exists.
  function metaOrder() {
    var raw = {name:'GitHub 版本清单', url:RAW_LATEST};
    return C.settings.updateMirror === 'direct'
      ? [raw, META_URLS[4]].concat(META_URLS.slice(0,4))
      : [META_URLS[0], raw, META_URLS[4]].concat(META_URLS.slice(1,4));
  }

  function readMeta(item) {
    var url = item.isApi ? item.url : item.url + '?t=' + Math.floor(Date.now() / 60000);
    var headers = {Accept:item.isApi ? 'application/vnd.github+json' : 'application/json', 'User-Agent':'ModelHub-Android'};
    var official = !!item.isApi || item.url===RAW_LATEST;
    // Only idempotent, public metadata reads get a second chance. Keep the first
    // response eligible if its native callback is just late. Never retry a 4xx
    // denial, a parse failure, or a rejected manifest.
    var retryTimer, finished=false;
    var task = new Promise(function (resolve) {
      var retried=false, failures=0;
      function retry() {
        if (finished || retried) return;
        retried=true;
        send(url+(item.isApi?'?':'&')+'retry=1&t2='+Date.now());
      }
      function unavailable() {
        if (finished) return;
        if (!official || ++failures===2) resolve(null);
        else retry();
      }
      function send(target) {
        Promise.resolve().then(function () {
          return C.net(target, {headers:headers, timeoutMs:target===url?7000:3800});
        }).then(function (r) {
          if (!r || !r.status || r.status===408 || r.status>=500) unavailable();
          else resolve(r);
        },unavailable);
      }
      if (official) retryTimer=setTimeout(retry,4000);
      send(url);
    }).then(function (r) {
      if (!r || r.status !== 200) return null;
      var j = JSON.parse(r.body);
      if (!j || j.draft || j.prerelease || j.benchmarkOnly) return null;
      var info = normalizeMeta(j, item.isApi, item.name);
      if (!info || !/^\d{1,9}(\.\d{1,9}){1,3}$/.test(info.tag) ||
          (info.rawTag !== info.tag && info.rawTag !== 'v'+info.tag) ||
          !Number.isSafeInteger(info.versionCode) || info.versionCode < 1 || info.versionCode > 2147483647 ||
          !info.apk || info.apk.url !== 'https://github.com/'+REPO+'/releases/download/'+info.rawTag+'/modelhub.apk' ||
          !/^[a-f0-9]{64}$/.test(info.sha256)) return null;
      if ((!item.isApi || info.apk.size != null) && (!Number.isSafeInteger(info.apk.size) ||
          info.apk.size <= 0 || info.apk.size > 900*1048576)) return null;
      var here = C.info || {}, order = cmp(info.tag,U.current());
      if (order < 0 || (here.versionCode && info.versionCode < Number(here.versionCode)) ||
          (order > 0 && info.versionCode === Number(here.versionCode))) return null;
      if (info.signerSha256 && here.updateSigner && String(info.signerSha256).toLowerCase() !== here.updateSigner) return null;
      return {info:info, official:official, release:!!item.isApi};
    }).catch(function () { return null; });
    // Bound the whole check even if a queued native callback never arrives.
    var timer;
    var deadline = new Promise(function (resolve) { timer=setTimeout(function(){resolve(null);},8500); });
    return Promise.race([task,deadline]).then(function (v) { finished=true; clearTimeout(timer); clearTimeout(retryTimer); return v; });
  }

  function chooseMeta(results) {
    var valid = results.filter(Boolean);
    if (!valid.length) throw Error('未能获取有效的更新信息，请稍后重试');
    valid.sort(function(a,b){
      return cmp(b.info.tag,a.info.tag) || b.info.versionCode-a.info.versionCode ||
        Number(b.official)-Number(a.official) || Number(b.release)-Number(a.release);
    });
    var best=valid[0];
    if (!best.info.newer && !best.official) throw Error('仅收到镜像缓存，暂时无法确认最新版');
    // For identical releases prefer a matching manifest with a patch. Never
    // graft mirror data onto a different build or digest from an origin.
    var same=valid.find(function(row){
      var x=row.info, y=best.info;
      return x.rawTag===y.rawTag && x.versionCode===y.versionCode && x.sha256===y.sha256 &&
        (!y.apk.size || x.apk.size===y.apk.size) && x.patches && x.patches.length;
    });
    if (same && best.release && best.info.at) same.info.at=best.info.at;
    return (same || best).info;
  }

  function checkSources() {
    var order=metaOrder(), tasks=order.map(readMeta);
    // The two origins can corroborate the exact signed artifact without waiting
    // for an unreachable mirror. Disagreement still takes the full ranking path.
    return Promise.all(tasks.filter(function (_,i) {
      return order[i].isApi || order[i].url===RAW_LATEST;
    })).then(function (rows) {
      var a=rows[0] && rows[0].info, b=rows[1] && rows[1].info;
      if (a && b && a.rawTag===b.rawTag && a.versionCode===b.versionCode &&
          a.sha256===b.sha256 && a.apk.size===b.apk.size && (!a.newer || (a.patches && a.patches.length))) return rows;
      return Promise.all(tasks);
    }).then(chooseMeta);
  }

  U.check = function () {
    if (U.privateOnly) return Promise.resolve(null);
    if (U.checking) return U.promise;
    U.checking = true; U.error = null;
    restore();
    U.promise = checkSources().then(function (info) {
      U.lastAt = Date.now();
      U.error = null;
      if(U.latest&&U.latest.newer&&(cmp(U.latest.tag,info.tag)>0||
          (U.latest.tag===info.tag&&U.latest.versionCode>info.versionCode)))return U.latest;
      if(U.latest && (U.ready || U.installing || U.dl || U.record && U.record.downloaded>0 && !U.ready))return U.latest;
      if(U.latest && info.sha256!==U.latest.sha256)reset();
      U.latest = info;
      C.emit('update', info);
      if(info.newer)consider();
      return info;
    }).catch(function (e) {
      U.error = { message: (e && e.message) || '检查更新失败', at: Date.now() };
      return null;
    }).then(function (v) { U.checking = false; C.emit('updl'); return v; });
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

  // Manual, private channel. Never store an invitation URL or send it to a public mirror.
  var trialRequest = 0, trialTimeout = 0;
  U.checkPrivate = function (source, then) {
    if (!U.privateOnly || U.checking || U.dl || U.installing || U.ready) return;
    source = String(source || '').trim();
    if (source !== 'usb' && !/^https:\/\/[^?#]+\/trial-update\.json(?:\?[^#]*)?$/.test(source)) {
      U.problem = '请粘贴开发者提供的 HTTPS 内测清单链接'; C.emit('updl'); return;
    }
    var previous = U.record && U.latest, found = false;
    if(!previous){reset(); U.latest = null;}
    U.checking = true;
    var id = ++trialRequest, usb = source === 'usb';
    w.__trialUpdate = function (requestId, raw) {
      if (requestId !== id || !U.checking) return;
      clearTimeout(trialTimeout); U.checking = false;
      try {
        var j = JSON.parse(raw), tag = String(j.version || '');
        if (j.error) U.problem = String(j.error);
        else if (j.packageName !== 'app.modelhub.trial' || j.benchmarkOnly || !/^[a-f0-9]{64}$/.test(j.sha256) ||
                 !/^\d+(\.\d+){1,3}$/.test(tag) || !Number.isInteger(j.versionCode) ||
                 j.versionCode <= Number((C.info || {}).versionCode) || !Number.isInteger(j.size)) {
          U.problem = '内测版本、包名或校验信息不匹配';
        } else {
          var patches = patchesOf(j);
          if (!patches.length) U.problem = '没有适用于当前版本的增量包，请联系开发者。未下载完整包。';
          else if(previous && (previous.sha256!==j.sha256 || previous.versionCode!==j.versionCode ||
              previous.tag!==tag || previous.apk.size!==j.size || previous.usb!==usb ||
              (!U.record.delta && !j.usbTestFull))) U.problem='这份清单与原任务不同。进度已保留，请使用原清单或取消下载。';
          else {
            U.latest = {trial:true,usb:usb,tag:tag,packageName:j.packageName,signerSha256:j.signerSha256,versionCode:j.versionCode,newer:true,sha256:j.sha256,
              apk:{size:j.size},patches:patches,via:usb?'USB':'内测专线',testFull:usb && j.usbTestFull===true};
            found=true;U.problem='';
            if (U.record) U.record.needSource=false;
          }
        }
      } catch (e) { U.problem = '内测清单无法读取，请重新检查'; }
      C.emit('updl');
      if(found && typeof then==='function')then();
      else if(found)consider();
    };
    C.emit('updl');
    trialTimeout = setTimeout(function () {
      w.__trialUpdate(id, '{"error":"检查超时，请检查连接后重试"}');
    },30000);
    try { if (w.Native.checkTrialUpdate(source,id)) return; } catch (e) {}
    w.__trialUpdate(id,'{"error":"请重新点击检查内测更新"}');
  };

  // The download belongs to Android. Reconnecting a view never creates a second writer.
  var timer=0,waiting=0,restored=false,sources=[],CACHE='pending-update.json',PAUSE='update.pause';
  var REMINDER='update.displayed.v2',lastAlert='',retryCount=0;
  U.dl=U.record=null;U.ready=false;U.installing=false;U.problem='';U.installPhase='';
  U.wifi=function(){try{return !!w.Native.updateWifi();}catch(e){return false;}};
  U.copyUrl=function(a){var lines=U.sources(a);return lines.length?lines[0].url:'';};
  function nativeState(){try{return JSON.parse(w.Native.updateState())||{};}catch(e){return {};}}
  function reset(){
    clearTimeout(timer);clearTimeout(waiting);waiting=0;
    U.dl=U.record=null;U.ready=false;U.problem=U.installPhase='';retryCount=0;
  }
  function paused(){try{return w.localStorage.getItem(PAUSE)===U.latest.sha256;}catch(e){return false;}}
  function hold(on){try{if(on)w.localStorage.setItem(PAUSE,U.latest.sha256);else w.localStorage.removeItem(PAUSE);}catch(e){}}
  function docVisible(){return !w.document.hidden;}
  function confirmation(){return ['permission','confirm','manual','opened'].indexOf(U.installPhase)!==-1;}
  U.submitted=function(){return ['preparing','submitted'].indexOf(U.installPhase)!==-1;};
  U.canDefer=function(){
    return !!(U.ready && U.record && U.record.delta && !U.installing && !U.installPhase &&
      typeof w.Native.setExitUpdate==='function');
  };
  U.installDetail=function(){
    if (U.installPhase==='exit')return '已安排退出后更新。回到首页连按两次返回时提交，切屏和锁屏不会触发。';
    if (U.submitted())return '正在交给系统安装，请留意系统提示。';
    if (U.installPhase==='permission')return '系统需要安装授权，允许后可继续安装。';
    if (U.installPhase==='manual'){
      var hints={
        storage:'系统报告存储空间不足。', conflict:'系统报告安装冲突。', blocked:'系统当前阻止安装。',
        invalid:'系统拒绝这个安装包，但灵搭的完整性和签名校验已通过。',
        aborted:'系统安装已中止。', incompatible:'系统报告此安装包不兼容。'
      };
      var kind=nativeState().installFailure;
      if (Object.prototype.hasOwnProperty.call(hints,kind))
        return hints[kind]+'已保留校验通过的安装包。';
    }
    if (confirmation())return '安装尚未完成，已保留校验通过的安装包。';
    return U.canDefer()?'现在保存进度并更新，还是退出后更新？系统可能需要你确认安装。':'安装包和签名已核验，请按系统提示完成安装。';
  };
  U.setExit=function(value){
    if (!U.ready||U.installing||(!U.canDefer()&&!(U.installPhase==='exit'&&!value)))return false;
    try{
      if(!w.Native.setExitUpdate(U.latest.sha256,value))throw Error();
      U.installPhase=value?'exit':'';
      U.problem='';C.emit('updl');
      return true;
    }catch(e){U.problem='未能保存更新安排，安装包已保留。';C.emit('updl');return false;}
  };
  function alertKey(){
    if(!U.ready||!U.latest||U.installing||U.installPhase==='exit'||U.submitted())return '';
    return [U.latest.sha256,U.latest.versionCode,confirmation()?'confirm':'ready'].join(':');
  }
  U.needsPrompt=function(){
    var key=alertKey();
    if(!key||lastAlert===key||!docVisible())return false;
    try{return w.localStorage.getItem(REMINDER)!==key;}catch(e){return true;}
  };
  U.markShown=function(){
    var key=alertKey();if(!key)return;
    lastAlert=key;
    try{w.localStorage.setItem(REMINDER,key);}catch(e){}
  };
  function notify(){C.emit('updl');if(U.needsPrompt())C.emit('updatePrompt',U.latest);}
  function syncReady(s){
    if(!s||s.state!=='ready'||s.sha!==U.latest.sha256)return false;
    U.ready=true;U.problem='';U.installPhase=String(s.install||'');
    notify();return true;
  }
  function consider(){
    var l=U.latest;
    if(!l||!l.newer||U.installing||U.dl||waiting||!docVisible())return;
    if(U.ready){
      if(syncReady(nativeState()))return;
      U.ready=false;U.installPhase='';
      U.problem='安装缓存已失效，请检查更新';C.emit('updl');return;
    }
    if(paused()||!U.hasDelta()||U.record&&(!U.record.delta||!U.record.recoverable||U.record.needSource)){
      C.emit('updl');return;
    }
    begin(true,false,false,false);
  }
  function reconnectLater(d){
    U.record=d;
    if (retryCount>=3) {
      hold(true);
      d.recoverable=false;
      U.problem='自动重试已停止，进度已保留。检查网络后点继续增量更新。';
      C.emit('updl');return;
    }
    U.problem='网络中断，已保留增量进度。';
    if(docVisible()&&!d.needSource&&!paused()){
      clearTimeout(waiting);
      waiting=setTimeout(function(){
        waiting=0;
        if(U.record===d && U.latest && U.latest.sha256===d.sha)consider();
      },[2500,12000,45000][retryCount++]);
      U.problem='进度已保留，稍后自动重试。也可立即继续。';
    }
    C.emit('updl');
  }
  U.retryPending=function(){return !!(waiting && U.record && !U.dl && !U.ready);};
  U.pauseRetry=function(){
    if(!U.retryPending())return;
    clearTimeout(waiting);waiting=0;
    hold(true);
    U.record.recoverable=false;
    U.record.phase='paused';
    U.problem='自动重试已暂停，进度已保留。';
    C.emit('updl');
  };
  function restore(){
    if(restored||U.privateOnly)return;restored=true;
    var l=C.store.get(CACHE,null);
    if(!l||l.trial||!l.apk||l.apk.name!=='modelhub.apk'||l.apk.url!=='https://github.com/'+REPO+'/releases/download/'+l.rawTag+'/modelhub.apk'||
      !/^[a-f0-9]{64}$/.test(l.sha256)||!Number.isSafeInteger(l.versionCode)||
      l.versionCode<=Number((C.info||{}).versionCode||0)||cmp(l.tag,U.current())<0){
      if(l)C.store.del(CACHE);return;
    }
    if(l.patches && (l.packageName!=='app.modelhub'||String(l.signerSha256||'').toLowerCase()!==(C.info||{}).updateSigner)){
      // An old cache can be rechecked. It is never an authorization to fetch anything.
      l.patches=[];
    }
    U.latest=l;C.emit('update',l);begin(true,true,false,!!l.full);
  }
  U.restorePrivate=function(){
    if(!U.privateOnly||restored||U.latest||U.checking)return;
    restored=true;
    var l=C.store.get(CACHE,null);
    if(!l||!l.trial||!l.apk||!l.newer||l.versionCode<=Number((C.info||{}).versionCode)||
        !/^[a-f0-9]{64}$/.test(l.sha256)){if(l)C.store.del(CACHE);return;}
    U.latest=l;begin(false,true,false,!!l.full);
  };
  U.restorePending=function(){if(U.privateOnly)U.restorePrivate();else restore();};
  function begin(auto,cacheOnly,lockWifi,full){
    var l=U.latest;
    if(!l||!l.newer||!l.apk||U.dl||U.installing||U.privateOnly!==!!l.trial)return;
    var delta=!full&&U.hasDelta();
    if(!cacheOnly&&!delta&&(auto||!full||U.privateOnly&&!l.testFull))return;
    clearTimeout(waiting);waiting=0;clearTimeout(timer);
    sources=U.privateOnly?[{name:l.via}]:U.sources(l.apk);
    var req={auto:auto,wifiOnly:!delta&&!!lockWifi,cacheOnly:cacheOnly,sha:l.sha256,tag:l.tag,
      packageName:l.packageName,signerSha256:l.signerSha256,
      versionCode:l.versionCode||0,size:l.apk.size||0,mode:delta?'delta':'full'};
    if(!cacheOnly&&!delta)req.confirmedFull=!!full;
    if(!cacheOnly&&!U.privateOnly){
      if(delta)req.patches=l.patches.map(function(p){
        var asset={url:l.apk.url.replace(/modelhub\.apk$/,p.name)};
        return Object.assign({},p,{urls:U.sources(asset).map(function(line){return line.url;})});
      });
      else req.urls=sources.map(function(line){return line.url;});
    }
    U.ready=false;U.problem=U.installPhase='';
    if(!cacheOnly){hold(false);C.store.set(CACHE,Object.assign({},l,{full:!delta}));}
    try{
      if(!w.Native.updateRequest(JSON.stringify(req)))throw Error();
      U.dl=Object.assign({pct:0,total:delta?U.bytes():req.size,downloaded:0},U.record,
        {auto:auto,delta:delta,sha:req.sha,cacheOnly:cacheOnly,stopping:false,phase:'pending'});
      poll();
    }catch(e){fail('暂时无法启动下载，请返回版本更新重试',auto);}
  }
  // Never turn base hashing or the 600 MiB rebuild into the downloaded-byte counter.
  function poll(){
    clearTimeout(timer);
    var d=U.dl, l=U.latest;
    if(!d||!l||l.sha256!==d.sha)return;
    var s=nativeState();
    if(s.sha!==d.sha){fail('下载任务已结束，请重新检查',d.auto);return;}
    if(s.state==='discarded'){
      reset();hold(true);C.store.del(CACHE);if(U.privateOnly&&d.needSource)U.latest=null;
      C.emit('updl',{done:true,ok:true,msg:'已取消并移除临时文件'});return;
    }
    d.phase=s.state;d.auto=!!s.auto;d.stopping=!!s.stopping;
    d.via=(sources[s.line]||{}).name||l.via||'';
    d.recoverable=s.recoverable===true;d.needSource=!!s.needSource;d.canRetry=s.canRetry!==false;d.notifications=s.notifications!==false;
    if(typeof s.delta==='boolean')d.delta=s.delta;
    if(s.downloadSize>0){
      d.total=s.downloadSize;
      if(d.delta && s.downloadSize<l.apk.size)d.matchedSize=s.downloadSize;
    }else if(s.state==='downloading'&&s.total>0)d.total=s.total;
    if(typeof s.downloaded==='number')d.downloaded=s.downloaded;
    else if(s.state==='downloading')d.downloaded=s.got||0;
    d.pct=d.total?Math.max(0,Math.min(100,Math.floor(d.downloaded*100/d.total))):0;
    d.stepPct=s.total?Math.max(0,Math.min(100,Math.floor(s.got*100/s.total))):0;
    if(['pending','checkingBase','downloading','restoring','verifying','discarding'].indexOf(s.state)>=0){
      C.emit('updl');timer=setTimeout(poll,d.stopping||s.state==='discarding'?180:500);return;
    }
    U.dl=null;
    if(s.state==='missing'){
      U.record=null;
      if(U.privateOnly){U.latest=null;C.store.del(CACHE);fail('上次更新未完成，重新检查内测清单后可继续',true);}
      else consider();
      return;
    }
    U.record=d;
    if(s.state==='ready'){retryCount=0;syncReady(s);return;}
    if(d.delta && d.recoverable && d.canRetry && !paused()){reconnectLater(d);return;}
    if(s.state==='wifi'){U.problem=s.message||'请检查完整包下载网络';C.emit('updl');return;}
    if(s.state==='paused'){hold(true);U.problem=s.message||'已暂停，继续时保留进度';C.emit('updl');return;}
    fail(s.message||'下载未完成，请稍后再试',d.auto||d.cacheOnly);
  }
  U.resume=function(){
    if(!docVisible())return;
    if(U.dl){poll();return;}
    if(U.latest)consider();
  };
  U.progress=function(){
    var d=U.dl||U.record;
    if(!d||U.ready)return null;
    var stage={pending:'准备更新',checkingBase:'核对当前安装包',restoring:'在本机还原安装包',
      verifying:'校验安装包和签名',discarding:'正在取消',paused:'已暂停',failed:'下载中断',wifi:'等待 Wi-Fi'}[d.phase];
    if(U.dl&&d.cacheOnly&&d.phase==='pending')return {label:'读取本机进度…',bytes:'',pct:null};
    var label=d.stopping?'正在保存进度':stage||(d.delta?'下载增量包':'下载完整包');
    if(['checkingBase','restoring'].indexOf(d.phase)>=0)label+=' · '+d.stepPct+'%';
    if(d.phase==='downloading' && d.via)label+=' · '+d.via;
    return {label:label,bytes:'已下载 '+U.formatBytes(d.downloaded)+(d.total?' / '+U.formatBytes(d.total):''),pct:d.total?d.pct:null};
  };
  U.action=function(){
    var d=U.dl||U.record;
    if(U.installing)return '正在校验…';
    if(U.submitted())return '正在安装…';
    if(U.ready)return confirmation()?'继续安装':'现在更新';
    if(U.checking)return '正在核对…';
    if(U.dl)return d.phase==='discarding'?'正在取消…':d.stopping?'正在暂停…':d.cacheOnly?'读取中…':'暂停';
    if(d&&!d.canRetry)return '请取消旧下载';
    if(d&&d.needSource&&!U.latest.usb)return '重新填写清单链接';
    if(d)return d.delta?'继续增量更新':'继续下载完整包';
    return U.hasDelta()?'下载增量包':'下载完整包';
  };
  U.locked=function(){
    return !!(U.installing||U.submitted()||U.checking||U.dl&&(U.dl.cacheOnly||U.dl.stopping||U.dl.phase==='discarding')||
      !U.dl&&!U.ready&&U.record&&!U.record.canRetry);
  };
  function fail(text,silent){
    U.dl=null;U.problem=text;U.ready=false;
    if(U.latest)hold(true);
    C.emit('updl',silent?null:{done:true,ok:false,msg:text});
  }
  U.pause=function(){
    if(!U.dl||U.locked())return;
    hold(true);w.Native.updatePause();poll();
  };
  U.discard=function(){
    if(!U.latest||U.installing||U.submitted()||U.checking||!U.record&&!U.dl)return;
    var sha=U.latest.sha256;
    w.askDownload('将删除这次更新的临时文件和已下载内容。当前版本、聊天和存档不受影响。','确认取消',function(){
      if(!U.latest||U.latest.sha256!==sha||U.installing)return;
      try{
        if(!w.Native.updateDiscard(sha))throw Error();
        hold(true);U.ready=false;
        U.dl=U.dl||U.record;poll();
      }catch(e){U.problem='暂时无法移除下载，请稍后再试';C.emit('updl');}
    },'取消本次下载？');
  };
  U.start=function(full){
    if(!U.latest||!U.latest.newer||U.dl||U.installing||U.submitted()||U.checking)return;
    if(U.privateOnly&&(!U.latest.trial||full&&!U.latest.testFull))return;
    if(U.ready){
      if(!w.__prepareUpdate||!w.__prepareUpdate())return;
      U.installing=true;C.emit('updl');
      try{if(w.Native.installReady(U.latest.sha256))return;}catch(e){}
      w.__installResult('failed','安装包已失效，请重新下载');return;
    }
    if(U.record&&!U.record.canRetry)return;
    if(U.record&&U.record.needSource){
      if(U.latest.usb)U.checkPrivate('usb',function(){U.start(full);});
      else{
        U.problem='内测清单链接不会保存在设备上。请重新填写原链接并检查，再继续下载。';C.emit('updl');
        var input=document.getElementById('trialLink');if(input)input.focus();
      }
      return;
    }
    if(U.record&&!U.record.delta)full=true;
    var wifi=U.wifi(),usb=U.privateOnly&&U.latest.usb;
    var intended=U.latest.sha256;
    function agree(isFull){
      if(!U.latest||U.latest.sha256!==intended||U.dl||U.ready||U.installing||U.checking)return;
      retryCount=0;hold(false);begin(false,false,!usb&&wifi,!!isFull);
    }
    if(full||!U.hasDelta()){
      if(U.privateOnly&&!U.latest.testFull)return;
      if(U.record&&U.record.delta&&U.record.downloaded){U.problem='请先取消已保存的增量包，再选择完整包';C.emit('updl');return;}
      if(U.record&&!U.record.delta&&(usb||wifi)){agree(true);return;}
      var mb=U.latest.apk.size?'约 '+(U.latest.apk.size/1048576).toFixed(1)+' MiB 的':'';
      w.askDownload((usb?'仅通过 USB 测试通道。':wifi?'':'当前未连接 Wi-Fi，可能消耗移动流量。')+'确定下载'+mb+'完整安装包吗？',
        '下载完整包',function(){agree(true);});return;
    }
    retryCount=0;hold(false);begin(false,false,false,false);
  };
  w.__installResult=function(state,text){
    U.installing=false;
    if(state==='failed'){U.ready=false;U.problem=text;}
    else if(U.ready){
      U.installPhase=nativeState().install|| (state==='permission'?'permission':state==='opened'?'opened':'manual');
      U.markShown();
    }
    C.emit('updl',{done:true,installation:true,ok:state==='opened',msg:text});
  };
  w.document.addEventListener('visibilitychange',U.resume);

  /** 每次打开应用都静默检查一次（30 分钟内不重复），仅在安装包校验完成后提示。 */
  U.autoCheck = function (force) {
    // A foreground/network change may spend the already scheduled attempt
    // immediately. A view refresh alone must not generate another transfer.
    if (force && waiting) { clearTimeout(waiting);waiting=0; }
    U.resume();
    if (U.privateOnly) { U.restorePrivate(); return null; }
    restore();
    if(U.installing||U.submitted()||U.dl||U.ready||U.record&&U.record.downloaded>0&&!U.ready)return null;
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
