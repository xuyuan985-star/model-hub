/* game-video.js — 抽卡动效视频层（SSR 景色 / UR 爆发）
 * 排在 game.js / game-polish.js 之后加载，**不改它们任何一行**：
 *   - body 上挂一个 MutationObserver（只看直接子节点）盯 #gpOv 的出现 / 消失；
 *   - #gpOv 出现后，在它自己身上挂一个观察器（**只监听 ov 的直接子节点 + ov 自身的 class**，不开 subtree），
 *     按当前状态补视频：
 *       · .gp-scn-fx 在场（SSR 景色）→ 往里插 <video class="gp-vid-scn">（极光云海），
 *         同时给 .gp-scn-fx 加 .has-vid 让 CSS 天空 / 太阳 / 山 / 云让位，标题改「极光」；
 *       · #gpOv 拿到 ur-burst（UR 翻面）→ 追加 <video class="gp-vid-ur">（金色放射爆发，screen 混合）。
 *   - 任何一步失败（不支持 H.264 / 加载失败 / play() 被拒 / prefers-reduced-motion）都静默回落成原来的纯 CSS 演出，
 *     并把对应开关永久关掉（本轮会话不再重试），不会反复插拔。
 *
 * 【为什么不开 subtree】sync() 自己会改 ov.classList 和 .scn-cap.textContent；一旦观察器带 subtree + attributes，
 * 这些写入会再次触发回调，形成微任务自激循环，把渲染进程主线程锁死（页面 evaluate 全部超时）。
 * 现在的写法：观察范围只有 ov 的直接子节点与 ov 自身的 class，sync() 的写入落在被观察范围之外或幂等，不会回灌。
 * 另外 sync() 带可重入保护（busy），即便未来有人把写入改回被观察范围也不会死循环。
 *
 * 兼容 Chrome 91 WebView：ES2019，不用可选链 / 空值合并 / 私有字段；动效只用 transform / opacity。
 */
(function (w) {
  'use strict';
  var d = document;
  if (!w.MutationObserver || !d.body) return;

  var SRC = { scn: 'assets/fx/ssr-scenery.mp4', ur: 'assets/fx/ur-burst.mp4' };
  var CAP = { css: '破晓', vid: '极光' };
  var reduced = false;
  try { reduced = !!(w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) {}

  var off = { scn: reduced, ur: reduced };
  var probed = null;
  function canPlay() {
    if (probed === null) {
      probed = false;
      try {
        var v = d.createElement('video');
        probed = !!(v.canPlayType && v.canPlayType('video/mp4; codecs="avc1.640028"'));
      } catch (e) { probed = false; }
    }
    return probed;
  }

  function mk(cls, src, loop) {
    var v = d.createElement('video');
    v.className = cls;
    v.muted = true; v.defaultMuted = true; v.loop = !!loop; v.playsInline = true;
    v.preload = 'auto';
    v.tabIndex = -1;
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');
    v.setAttribute('aria-hidden', 'true');
    v.src = src;
    return v;
  }

  function drop(v) {
    if (!v) return;
    try { v.pause(); } catch (e) {}
    try { v.removeAttribute('src'); v.load(); } catch (e2) {}
    if (v.parentNode) v.parentNode.removeChild(v);
  }

  // SSR 景色：极光云海。加载成功才加 .ok（CSS 淡入），失败就把 .has-vid 摘掉、标题改回「破晓」。
  function attachScn(fx) {
    var v = mk('gp-vid-scn', SRC.scn, true);
    var loaded = false, dead = false, t = 0;
    function fail() {
      if (dead) return; dead = true;
      if (t) { clearTimeout(t); t = 0; }
      off.scn = true;
      fx.classList.remove('has-vid', 'ok');
      var cap = fx.querySelector('.scn-cap');
      if (cap) cap.textContent = CAP.css;
      drop(v);
    }
    v.addEventListener('loadeddata', function () {
      if (dead || loaded) return;
      loaded = true;
      if (t) { clearTimeout(t); t = 0; }
      fx.classList.add('ok');
      try { var p = v.play(); if (p && p.catch) p.catch(fail); } catch (e) { fail(); }
    }, { once: true });
    v.addEventListener('error', fail, { once: true });
    // 景色收场时 game.js 给 .gp-scn-fx 加 .out（跑 gpScnOut 动画），播完就把视频停掉，别让它在淡出期间白耗解码器
    // 【只认收场】.gp-scn-fx 入场时跑 gpScnIn（.5s），animationend 在 .5s 就会到 —— 必须先判 .out，
    // 否则入场一结束就把视频停了（实测 paused=true t=0.12 就是这个 bug）。
    fx.addEventListener('animationend', function () {
      if (!fx.classList.contains('out')) return;
      try { v.pause(); } catch (e) {}
    });
    t = setTimeout(function () { if (!loaded) fail(); }, 4000);
    fx.insertBefore(v, fx.firstChild);
    fx.classList.add('has-vid');
    var cap2 = fx.querySelector('.scn-cap');
    if (cap2) cap2.textContent = CAP.vid;
    return v;
  }

  // UR 爆发：金色放射光，播一遍就摘（视频本身没有「由小到大」的过程，放大淡入交给 CSS 关键帧）。
  function attachUr(ov) {
    var v = mk('gp-vid-ur', SRC.ur, false);
    var dead = false, t = 0;
    function kill() {
      if (dead) return; dead = true;
      if (t) { clearTimeout(t); t = 0; }
      drop(v);
    }
    v.addEventListener('ended', kill, { once: true });
    v.addEventListener('error', function () { off.ur = true; kill(); }, { once: true });
    t = setTimeout(kill, 3400);
    ov.appendChild(v);
    try { var p = v.play(); if (p && p.catch) p.catch(function () { off.ur = true; kill(); }); } catch (e) { off.ur = true; kill(); }
    return v;
  }

  var busy = false;
  function sync(ov) {
    if (busy || !ov || !ov.parentNode) return;
    busy = true;
    try {
      var st = ov.__vid || (ov.__vid = { scn: null, host: null, ur: null, urTried: false });

      // ---- SSR 景色 ----
      var fx = ov.querySelector('.gp-scn-fx');
      if (st.host && st.host !== fx) { drop(st.scn); st.scn = null; st.host = null; }
      if (st.scn && !st.scn.parentNode) { drop(st.scn); st.scn = null; st.host = null; }   // 宿主被摘：连解码器一起放掉
      if (fx && !st.scn && !off.scn && canPlay()) {
        st.scn = attachScn(fx);
        st.host = st.scn ? fx : null;
      }

      // 卡背上的迷你景色要跟着换极光配色（.gp-ov.vid-scn）。幂等写：只在值不同的时候动 class，
      // 否则会一直触发自己的观察器。
      var wantScn = !!(fx && st.scn);
      if (wantScn !== ov.classList.contains('vid-scn')) ov.classList.toggle('vid-scn', wantScn);

      // ---- UR 爆发 ----
      if (st.ur && !st.ur.parentNode) { drop(st.ur); st.ur = null; }
      // urTried：这张结果页里只插一次。播完（ended）或失败都靠它挡住重插，否则会无限重播。
      if (ov.classList.contains('ur-burst')) {
        if (!st.urTried && !off.ur && canPlay()) { st.urTried = true; st.ur = attachUr(ov); }
      } else if (st.ur) { drop(st.ur); st.ur = null; }
    } catch (e) {
      /* 视频层只是锦上添花，出任何岔子都退回纯 CSS 演出 */
    } finally {
      busy = false;
    }
  }

  function cleanup(ov) {
    var st = ov && ov.__vid;
    if (!st) return;
    drop(st.scn); drop(st.ur);
    st.scn = null; st.ur = null; st.host = null; st.urTried = false;
    try { ov.classList.remove('vid-scn'); } catch (e) {}
  }

  var cur = null, ovObs = null;
  function onBody() {
    var ov = d.getElementById('gpOv');
    if (ov === cur) return;
    if (ovObs) { try { ovObs.disconnect(); } catch (e) {} ovObs = null; }
    if (cur) cleanup(cur);
    cur = ov;
    if (!ov) return;
    sync(ov);
    ovObs = new MutationObserver(function () { sync(ov); });
    // 只看 ov 的直接子节点（.gp-scn-fx 的插拔、UR 视频的追加）和 ov 自身的 class（ur-burst）。
    // 不开 subtree：sync() 往 .gp-scn-fx 里写的 has-vid / ok / .scn-cap 文本都落在观察范围之外，不会回灌。
    try { ovObs.observe(ov, { childList: true, attributes: true, attributeFilter: ['class'] }); } catch (e) { ovObs = null; }
  }

  var bodyObs = new MutationObserver(onBody);
  try { bodyObs.observe(d.body, { childList: true }); } catch (e) {}
  onBody();

  // 调试 / 自检用：看当前有没有插上视频、开关有没有被关掉
  w.GameVideo = {
    off: off,
    canPlay: canPlay,
    state: function () {
      var ov = d.getElementById('gpOv'), st = ov && ov.__vid;
      return {
        ov: !!ov,
        scn: !!(st && st.scn && st.scn.parentNode),
        ur: !!(st && st.ur && st.ur.parentNode),
        off: { scn: off.scn, ur: off.ur },
        hasVid: !!(ov && ov.querySelector('.gp-scn-fx.has-vid'))
      };
    }
  };
})(window);
