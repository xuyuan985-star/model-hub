/* game-video.js — 抽卡动效视频层（SSR 景色 / UR 爆发）
 * 排在 game.js / game-polish.js 之后加载，**不改它们任何一行**：
 *   - body 上挂一个 MutationObserver（只看直接子节点）盯 #gpOv 的出现 / 消失；
 *   - #gpOv 出现后，在它自己身上挂一个观察器（**只监听 ov 的直接子节点 + ov 自身的 class**，不开 subtree），
 *     按当前状态补视频：
 *       · .gp-scn-fx 在场（SSR 景色）→ 往里插 <video class="gp-vid-scn">（极光云海），
 *         就绪后先加 .ok 让视频 opacity 淡入（.4s），淡完才加 .has-vid 让 CSS 天空 / 太阳 / 山 / 云下屏、
 *         标题改「极光」；
 *       · #gpOv 拿到 ur-burst（UR 翻面）→ 就绪后追加 <video class="gp-vid-ur">（金色放射爆发，screen 混合）。
 *   - 任何一步失败（不支持 H.264 / 加载失败 / play() 被拒 / 1.2s 内没就绪 / prefers-reduced-motion）
 *     都静默回落成原来的纯 CSS 演出，并把对应开关永久关掉（本轮会话不再重试），不会反复插拔。
 *
 * 【本轮修的三条加载闪动】
 *   1) 插 <video> 之前必须等 loadeddata / readyState>=2：没就绪的 video 只有一个黑帧，
 *      插上去再 play() 就是「黑屏闪一下再出画面」。现在未就绪时元素 opacity:0（CSS），
 *      就绪后只动 opacity 淡入；UR 那条干脆就绪后才进树，没就绪时一个像素都不上屏。
 *   2) 每个 <video> 都带 poster（assets/fx/<key>.webp，同一段 mp4 的首帧，单张 <=40KB），
 *      解码慢的机器上 poster 先顶上，不出黑帧。
 *   3) canPlay() 改成多档探测：avc1.640028（High@L4.0）→ avc1.4d401f（Main@L3.1）→
 *      avc1.42E01E（Baseline@L3.0），任一可用就放。原来只探 High@L4.0，
 *      只支持 baseline / main 的真机 canPlayType 返回 ''，整层视频永远不出现。
 *   另：game-fxload.js 在首屏空闲时已经把 4 段 mp4 预取 + 预解码了一遍，
 *   这里优先用 GameFxLoad.take() 取已经 readyState>=2 的热节点，撕封条 / 开包 / 翻面时不再第一次解码。
 *
 * 【十连回收】视频节点用完先 give() 还回预热池（src / 解码器都不动），不直接销毁：
 *   原来 drop() 一律 removeAttribute('src') + load()，预热池的槽位又是一次性的（take() 置 used），
 *   于是十连里第 2 张 UR / SSR 只能回落成冷节点重跑第一次解码，UR 那条只有 1.2s 兜底，
 *   慢机上直接静默不插。现在 drop(v, key) 先 give、give 成功就只摘 DOM；give 失败（预热失败 /
 *   槽位被占 / 节点自己报错）才走原来的销毁路径。预热池 warm / ready / dead / used 四状态机形状不变。
 *   同时 urTried（这张结果页只插一次）改成「换卡即复位」：.gp-card 节点换了就作废上一张的标记与视频，
 *   并且只有当前这张卡真的是 UR 模式（.rv-ur）才插 —— ur-burst 是上一张残留时不给这张卡重播一遍。
 *
 * 【为什么不开 subtree】sync() 自己会改 ov.classList 和 .scn-cap.textContent；一旦观察器带 subtree + attributes，
 * 这些写入会再次触发回调，形成微任务自激循环，把渲染进程主线程锁死（页面 evaluate 全部超时）。
 * 现在的写法：观察范围只有 ov 的直接子节点与 ov 自身的 class，sync() 的写入落在被观察范围之外或幂等，不会回灌。
 * 另外 sync() 带可重入保护（busy），即便未来有人把写入改回被观察范围也不会死循环。
 *
 * 兼容 Chrome 91 WebView：ES2019，不用箭头函数 / const / let / 模板串 / 可选链 / 空值合并 / 展开运算符；
 * 动效只用 transform / opacity。
 */
(function (w) {
  'use strict';
  var d = document;
  if (!w.MutationObserver || !d.body) return;

  var KEY = { scn: 'ssr-scenery', ur: 'ur-burst' };
  var BASE = 'assets/fx/';
  var CAP = { css: '破晓', vid: '极光' };
  // 多档探测：High@L4.0 → Main@L3.1（本轮重编码后的实际规格）→ Baseline@L3.0
  var CODECS = [
    'video/mp4; codecs="avc1.640028"',
    'video/mp4; codecs="avc1.4d401f"',
    'video/mp4; codecs="avc1.42E01E"'
  ];
  var reduced = false;
  try { reduced = !!(w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) {}

  var off = { scn: reduced, ur: reduced };
  var probed = null;
  function canPlay() {
    if (probed === null) {
      probed = false;
      try {
        var v = d.createElement('video');
        for (var i = 0; i < CODECS.length; i++) {
          if (v.canPlayType && v.canPlayType(CODECS[i])) { probed = true; break; }   // 'maybe' / 'probably' 都算
        }
      } catch (e) { probed = false; }
    }
    return probed;
  }

  function srcOf(k) {
    try { if (w.GameFxLoad && typeof w.GameFxLoad.src === 'function') return w.GameFxLoad.src(k); } catch (e) {}
    return BASE + k + '.mp4';
  }
  function posterOf(k) {
    try { if (w.GameFxLoad && typeof w.GameFxLoad.poster === 'function') return w.GameFxLoad.poster(k); } catch (e2) {}
    return BASE + k + '.webp';
  }

  function mk(key, cls, loop) {
    var v = d.createElement('video');
    v.className = cls;
    v.muted = true; v.defaultMuted = true; v.loop = !!loop; v.playsInline = true;
    v.preload = 'auto';
    v.tabIndex = -1;
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');
    v.setAttribute('aria-hidden', 'true');
    try { v.poster = posterOf(key); } catch (e3) { /* 静默：没有 poster 也不影响就绪门禁 */ }
    v.src = srcOf(key);
    return v;
  }

  // 优先拿预热池里已经 readyState>=2 的热节点；拿不到（没预热 / 预热失败 / 已被取走）才自己建
  function obtain(key, cls, loop) {
    var v = null;
    try {
      if (w.GameFxLoad && typeof w.GameFxLoad.take === 'function') v = w.GameFxLoad.take(key, cls, loop);
    } catch (e) { v = null; }
    return v || mk(key, cls, loop);
  }

  // key 给了就先把节点还回预热池：give() 成功 = 节点仍可用且池子收下了，
  // 这时只 pause + 摘 DOM，绝不 removeAttribute('src') / load()（那会把解码器连同缓冲一起扔掉）。
  function drop(v, key) {
    if (!v) return;
    var off = v.__vidOff;
    v.__vidOff = null;
    if (off) { try { off(); } catch (e) { /* 静默 */ } }
    var kept = false;
    if (key) {
      try {
        if (w.GameFxLoad && typeof w.GameFxLoad.give === 'function') kept = !!w.GameFxLoad.give(key, v);
      } catch (e0) { kept = false; }
    }
    try { v.pause(); } catch (e) {}
    if (!kept) { try { v.removeAttribute('src'); v.load(); } catch (e2) {} }
    if (v.parentNode) v.parentNode.removeChild(v);
  }

  // 就绪门禁：readyState>=2 立刻放行，否则等 loadeddata；ms 内没就绪 / error 走 fail。返回取消函数。
  function whenReady(v, ms, ok, fail) {
    var done = false, t = 0;
    function fin(fn) {
      if (done) return;
      done = true;
      if (t) { clearTimeout(t); t = 0; }
      try { v.removeEventListener('loadeddata', onL); v.removeEventListener('error', onE); } catch (e) {}
      fn();
    }
    function onL() { fin(ok); }
    function onE() { fin(fail); }
    if (v.readyState >= 2) { setTimeout(function () { fin(ok); }, 0); return function () { fin(function () {}); }; }
    v.addEventListener('loadeddata', onL, { once: true });
    v.addEventListener('error', onE, { once: true });
    t = setTimeout(function () { fin(fail); }, ms);
    return function () { fin(function () {}); };
  }

  // SSR 景色：极光云海。就绪才加 .ok（CSS 淡入 .4s），淡完才加 .has-vid + 换标题；失败整层静默回落。
  function attachScn(fx) {
    var v = obtain(KEY.scn, 'gp-vid-scn', true);
    var loaded = false, dead = false, capT = 0, cancel = null;
    function fail() {
      if (dead) return; dead = true;
      if (capT) { clearTimeout(capT); capT = 0; }
      if (cancel) { try { cancel(); } catch (e) {} cancel = null; }
      off.scn = true;
      fx.classList.remove('has-vid', 'ok');
      var cap = fx.querySelector('.scn-cap');
      if (cap) cap.textContent = CAP.css;
      drop(v, KEY.scn);
    }
    function ready() {
      if (dead || loaded) return;
      loaded = true;
      cancel = null;
      if (!fx.parentNode) { fail(); return; }
      fx.classList.add('ok');                     // 只动 opacity：视频在 CSS 天空之上淡入，不黑屏
      try { var p = v.play(); if (p && p.catch) p.catch(fail); } catch (e) { fail(); }
      capT = setTimeout(function () {             // .4s 淡入结束后才整批下屏 + 换标题：标题不跳、画面不断
        capT = 0;
        if (dead || !fx.parentNode || !v.parentNode) return;
        fx.classList.add('has-vid');
        var cap = fx.querySelector('.scn-cap');
        if (cap) cap.textContent = CAP.vid;
      }, 420);
    }
    v.addEventListener('error', fail, { once: true });
    // 景色收场时 game.js 给 .gp-scn-fx 加 .out（跑 gpScnOut 动画），播完就把视频停掉，别让它在淡出期间白耗解码器
    // 【只认收场】.gp-scn-fx 入场时跑 gpScnIn（.5s），animationend 在 .5s 就会到 —— 必须先判 .out，
    // 否则入场一结束就把视频停了（实测 paused=true t=0.12 就是这个 bug）。
    var onAnimEnd = function () {
      if (!fx.classList.contains('out')) return;
      try { v.pause(); } catch (e2) {}
    };
    fx.addEventListener('animationend', onAnimEnd);
    // 节点还回预热池后会被下一张卡再取走：上一场挂的监听器必须先摘干净，
    // 否则同一个节点日后 error 时会触发上一场的 fail()（把正在用的节点 drop 掉 + 永久关掉 scn）。
    v.__vidOff = function () {
      try { v.removeEventListener('error', fail); } catch (e) {}
      try { fx.removeEventListener('animationend', onAnimEnd); } catch (e2) {}
    };
    fx.insertBefore(v, fx.firstChild);
    cancel = whenReady(v, 4000, ready, fail);
    return v;
  }

  // UR 爆发：金色放射光，播一遍就摘（视频本身没有「由小到大」的过程，放大淡入交给 CSS 关键帧）。
  // 【本轮修】就绪后才进树：原来 appendChild 完立刻 play()，没就绪时先闪一帧黑。
  function attachUr(ov, st) {
    var v = obtain(KEY.ur, 'gp-vid-ur', false);
    var dead = false, t = 0, onEnded = null;
    st.ur = v; st.urPending = true;
    function kill() {
      if (dead) return; dead = true;
      if (t) { clearTimeout(t); t = 0; }
      if (onEnded) { try { v.removeEventListener('ended', onEnded); } catch (e) {} onEnded = null; }
      st.urPending = false; st.urCancel = null; st.urKill = null;
      drop(v, KEY.ur);
    }
    st.urKill = kill;
    function go() {
      if (dead) return;
      st.urPending = false; st.urCancel = null;
      if (!ov.parentNode || !ov.classList.contains('ur-burst')) { kill(); return; }
      ov.appendChild(v);                          // 就绪后才上屏
      t = setTimeout(kill, 3400);
      onEnded = function () { kill(); };
      v.addEventListener('ended', onEnded);
      try { var p = v.play(); if (p && p.catch) p.catch(function () { off.ur = true; kill(); }); } catch (e) { off.ur = true; kill(); }
    }
    // 1.2s 内没就绪：静默不插 video，保留原来的纯 CSS 爆发（不产生半透明黑屏）
    st.urCancel = whenReady(v, 1200, go, kill);
  }

  var busy = false;
  function sync(ov) {
    if (busy || !ov || !ov.parentNode) return;
    busy = true;
    try {
      var st = ov.__vid || (ov.__vid = { scn: null, host: null, ur: null, urTried: false, urPending: false, urCancel: null, urKill: null, card: null });

      // ---- SSR 景色 ----
      var fx = ov.querySelector('.gp-scn-fx');
      if (st.host && st.host !== fx) { drop(st.scn, KEY.scn); st.scn = null; st.host = null; }
      if (st.scn && !st.scn.parentNode) { drop(st.scn, KEY.scn); st.scn = null; st.host = null; }   // 宿主被摘：连解码器一起放掉
      if (fx && !st.scn && !off.scn && canPlay()) {
        st.scn = attachScn(fx);
        st.host = st.scn ? fx : null;
      }

      // 卡背上的迷你景色要跟着换极光配色（.gp-ov.vid-scn）。幂等写：只在值不同的时候动 class，
      // 否则会一直触发自己的观察器。
      var wantScn = !!(fx && st.scn);
      if (wantScn !== ov.classList.contains('vid-scn')) ov.classList.toggle('vid-scn', wantScn);

      // ---- UR 爆发 ----
      // 换卡（.gp-card 节点换了）：上一张的 UR 视频与「本页只插一次」标记一起作废，
      // 否则十连里第 2 张 UR 拿不到视频（urTried 一页只置一次）。
      var curCard = ov.querySelector ? ov.querySelector('.gp-card') : null;
      if (st.card && st.card !== curCard) {
        if (st.urKill) { try { st.urKill(); } catch (e) {} st.urKill = null; }
        st.ur = null; st.urPending = false; st.urCancel = null; st.urTried = false;
      }
      st.card = curCard;
      if (st.ur && !st.ur.parentNode && !st.urPending) { drop(st.ur, KEY.ur); st.ur = null; }
      // 只有「当前这张卡真的是 UR 模式（.rv-ur）」才插：ur-burst 可能是上一张留下的残留
      // （mode 0 的卡走 settleOne 落位即卡面，不翻面 → onFlip 摘不到），不能拿上一张的爆发态给这张卡重播一遍。
      var cardUr = !!(curCard && curCard.classList && curCard.classList.contains('rv-ur'));
      // urTried：同一张卡只插一次。播完（ended）或失败都靠它挡住重插，否则会无限重播。
      if (ov.classList.contains('ur-burst') && cardUr) {
        if (!st.urTried && !off.ur && canPlay()) { st.urTried = true; attachUr(ov, st); }
      } else if (st.ur || st.urPending) {
        if (st.urKill) { try { st.urKill(); } catch (e) {} st.urKill = null; }
        else { if (st.urCancel) { try { st.urCancel(); } catch (e) {} } drop(st.ur, KEY.ur); }
        st.ur = null; st.urPending = false; st.urCancel = null;
      }
    } catch (e) {
      /* 视频层只是锦上添花，出任何岔子都退回纯 CSS 演出 */
    } finally {
      busy = false;
    }
  }

  function cleanup(ov) {
    var st = ov && ov.__vid;
    if (!st) return;
    if (st.urCancel) { try { st.urCancel(); } catch (e) {} }
    if (st.urKill) { try { st.urKill(); } catch (e) {} st.urKill = null; }
    drop(st.scn, KEY.scn); drop(st.ur, KEY.ur);
    st.scn = null; st.ur = null; st.host = null; st.urTried = false; st.urPending = false; st.urCancel = null; st.card = null;
    try { ov.classList.remove('vid-scn'); } catch (e2) {}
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
    try { ovObs.observe(ov, { childList: true, attributes: true, attributeFilter: ['class'] }); } catch (e2) { ovObs = null; }
  }

  var bodyObs = new MutationObserver(onBody);
  try { bodyObs.observe(d.body, { childList: true }); } catch (e3) {}
  onBody();

  // 首屏空闲预热（game-fxload.js 自己也会起；这里是兜底，start 幂等）
  try { if (w.GameFxLoad && typeof w.GameFxLoad.start === 'function') w.GameFxLoad.start(); } catch (e4) {}

  // 调试 / 自检用：看当前有没有插上视频、开关有没有被关掉
  w.GameVideo = {
    off: off,
    canPlay: canPlay,
    state: function () {
      var ov = d.getElementById('gpOv'), st = ov && ov.__vid;
      var sv = st && st.scn, uv = st && st.ur;
      return {
        ov: !!ov,
        scn: !!(sv && sv.parentNode),
        ur: !!(uv && uv.parentNode),
        off: { scn: off.scn, ur: off.ur },
        hasVid: !!(ov && ov.querySelector('.gp-scn-fx.has-vid')),
        ok: !!(ov && ov.querySelector('.gp-scn-fx.ok')),
        poster: !!(sv && sv.poster),
        scnReady: sv ? sv.readyState : -1,
        urReady: uv ? uv.readyState : -1,
        urPending: !!(st && st.urPending),
        codec: probed
      };
    }
  };
})(window);
