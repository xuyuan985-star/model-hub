(function (w) {
  'use strict';

  /* game-polish.js — 抽卡模块细节打磨：FX 叠加层 / 粒子画布 / 3D 倾斜 / 演出编排 / 结果页装配 / 通用对话框。
   *
   * 约束（与 game-sound.js / game-polish.css 对齐）：
   *   - ES2019，IIFE + 'use strict'，普通脚本（非 ESM），挂 window.GamePolish。
   *   - 不用 ?? / ?. / class fields / Object.fromEntries；不用 console.*（任何异常静默吞掉）。
   *   - #gpFx 全部子层 pointer-events:none，绝不拦截点击；演出可随时被点按跳过。
   *   - 不加载任何外部资源（零 404）；不依赖 matchMedia / ResizeObserver 一定存在。
   *   - prefers-reduced-motion: reduce 时所有 FX 直接 return，不创建节点。
   *
   * FX 类名与结构完全沿用 web/css/game-polish.css，本文件不发明新类名；
   * 对话框（#gpDlg）的样式由 game-polish2.css 负责，这里只生成 DOM。 */

  var doc = w.document || (typeof document !== 'undefined' ? document : null);
  var FX_ID = 'gpFx';

  /* ---------- 内部状态 ---------- */
  var fx = null;            // #gpFx 根节点（懒创建）
  var L = null;             // 子层表：dim/rays/beat/flash/cutin/splash/beam/feature/lv/skip/canvas
  var timers = [];          // 原子层定时器（reset 时全部 clearTimeout）
  var booted = false;       // boot 幂等
  var unlocked = false;     // 首个手势后摘掉解锁监听
  var gestureEvents = ['pointerdown', 'touchend', 'click', 'keydown'];
  var gestureHandler = null;
  var toast = null;         // opts.toast（当前模块内部不主动弹提示，留给上层用）

  var P = [];               // 粒子数组
  var rafId = 0;
  var rafIsTimer = false;
  var pCtx = null, pW = 0, pH = 0, pDpr = 1;

  var cer = null;           // 当前演出（同一时间只有一场）

  var dlgNode = null;       // 当前 #gpDlg
  var dlgStale = null;      // 正在淡出、尚未移除的旧节点
  var dlgCloseT = 0;        // 关闭动画定时器
  var dlgOnClose = null;    // 当前对话框的 onClose（Esc / 返回键用）
  var dlgKeyHandler = null; // Esc 监听
  var dlgOutHandler = null; // 面板外 pointerdown（capture）监听：遮罩不拦截点击
  var dlgAutoT = 0;         // autoCloseMs 自动关闭定时器
  var dlgSession = 0;       // 每次 openDialog 自增；旧节点的回调全部作废（防 onClose 被调两次）
  var dlgPrevBack = null;   // 被我们包起来的旧 __onBack
  var dlgMine = null;       // 我们装上去的 __onBack
  var dlgHasPrev = false;
  var dlgClickFns = [];     // onDialogClick 注册的回调

  var LAYER_KEYS = ['dim', 'rays', 'beat', 'flash', 'cutin', 'splash', 'beam', 'feature', 'lv', 'skip'];
  var LIT = ['R', 'SR', 'SSR', 'UR'];
  var LIT_RANK = { R: 0, SR: 1, SSR: 2, UR: 3 };
  var REVEAL_TIER = { R: 0, SR: 1, SSR: 2, 'SSR+': 3, UR: 4 };
  var RAR_COLOR = { R: '#8a94a6', SR: '#3b82f6', SSR: '#f59e0b', UR: '#ec4899' };
  var PALETTE = {
    petal: ['#ff8fc8', '#ffd36b', '#c3a1ff'],
    star: ['#fde68a', '#ffffff'],
    confetti: ['#8a94a6', '#3b82f6', '#f59e0b', '#ec4899']
  };
  var WISH = [
    '愿星辰回应你的召唤',
    '这一次，一定是 UR',
    '命运正在悄悄转向',
    '星穹为你亮起'
  ];

  /* ---------- 小工具 ---------- */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function clamp01(v) {
    var n = Number(v);
    if (!isFinite(n)) return 0;
    return n < 0 ? 0 : (n > 1 ? 1 : n);
  }
  function setT(fn, ms) {
    var id = setTimeout(function () {
      var i = timers.indexOf(id);
      if (i >= 0) timers.splice(i, 1);
      try { fn(); } catch (e) { /* 静默 */ }
    }, ms);
    timers.push(id);
    return id;
  }
  function clearTimers() {
    var i;
    for (i = 0; i < timers.length; i++) { try { clearTimeout(timers[i]); } catch (e) { /* 静默 */ } }
    timers.length = 0;
  }
  function raf(fn) {
    if (w.requestAnimationFrame) { rafIsTimer = false; return w.requestAnimationFrame(fn); }
    rafIsTimer = true;
    return setTimeout(fn, 16);
  }
  function cancelRaf(id) {
    if (!id) return;
    try {
      if (rafIsTimer) clearTimeout(id);
      else if (w.cancelAnimationFrame) w.cancelAnimationFrame(id);
    } catch (e) { /* 静默 */ }
  }
  function snd(kind, tier) {
    try {
      var g = w.GameSound;
      if (g && typeof g.sfx === 'function') g.sfx(kind, tier);
    } catch (e) { /* 静默 */ }
  }
  function sndHush() {
    try {
      var g = w.GameSound;
      if (g && typeof g.hush === 'function') g.hush();
    } catch (e) { /* 静默 */ }
  }
  function attr(node, k, v) {
    if (!node || typeof node.setAttribute !== 'function') return;
    try { node.setAttribute(k, v); } catch (e) { /* 静默 */ }
  }
  function removeNode(node) {
    if (!node) return;
    try {
      if (typeof node.remove === 'function') { node.remove(); return; }
      if (node.parentNode && typeof node.parentNode.removeChild === 'function') node.parentNode.removeChild(node);
    } catch (e) { /* 静默 */ }
  }
  function isMobile() {
    try {
      if (w.matchMedia) {
        var m = w.matchMedia('(pointer: coarse)');
        if (m && m.matches) return true;
      }
    } catch (e) { /* 静默 */ }
    var iw = +w.innerWidth || 0;
    return iw > 0 && iw <= 820;
  }
  function finePointer() {
    try {
      if (!w.matchMedia) return false;
      return !!w.matchMedia('(hover: hover) and (pointer: fine)').matches;
    } catch (e) { return false; }
  }

  function reduced() {
    try {
      if (!w.matchMedia) return false;
      return !!w.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) { return false; }
  }

  /* ---------- #gpFx 结构 ---------- */
  function buildLayers() {
    var o = {}, order = [];
    function add(key, tag, cls) {
      var n = doc.createElement(tag);
      if (cls) n.className = cls;
      o[key] = n; order.push(n);
      return n;
    }
    add('dim', 'div', 'gp-fx-dim');

    var rays = add('rays', 'div', 'gp-fx-rays');
    rays.appendChild(doc.createElement('i'));

    add('beat', 'div', 'gp-fx-beat');
    add('flash', 'div', 'gp-fx-flash');

    var cut = add('cutin', 'div', 'gp-fx-cutin');
    cut.appendChild(doc.createElement('i'));
    var cp = doc.createElement('p');
    cut.appendChild(cp);
    o.cutinP = cp;

    var sp = add('splash', 'div', 'gp-fx-splash');
    var sb = doc.createElement('b');
    sp.appendChild(sb);
    o.splashB = sb;
    sp.appendChild(doc.createElement('u'));

    var beam = add('beam', 'div', 'gp-fx-beam');
    beam.appendChild(doc.createElement('s'));
    var bi = doc.createElement('i');
    bi.appendChild(doc.createElement('u'));
    beam.appendChild(bi);
    beam.appendChild(doc.createElement('b'));

    add('feature', 'div', 'gp-fx-feature');
    add('lv', 'div', 'gp-fx-lv');

    var skip = add('skip', 'div', 'gp-fx-skip');
    var sn = doc.createElement('span');
    sn.textContent = '轻点跳过';
    skip.appendChild(sn);

    var cv = doc.createElement('canvas');
    try { cv.hidden = true; } catch (e) { /* 静默 */ }
    o.canvas = cv; order.push(cv);

    o.order = order;
    return o;
  }

  function ensure() {
    if (fx) return fx;
    if (!doc || !doc.body || typeof doc.createElement !== 'function') return null;
    var root = null;
    try { if (typeof doc.getElementById === 'function') root = doc.getElementById(FX_ID); } catch (e) { root = null; }
    var fresh = false;
    if (!root) { root = doc.createElement('div'); root.id = FX_ID; fresh = true; }
    try { root.hidden = true; } catch (e2) { /* 静默 */ }
    try {
      while (root.firstChild) {
        if (typeof root.removeChild === 'function') root.removeChild(root.firstChild);
        else break;
      }
    } catch (e3) { /* 静默 */ }
    L = buildLayers();
    for (var i = 0; i < L.order.length; i++) {
      try {
        L.order[i].style.setProperty('pointer-events', 'none');
        root.appendChild(L.order[i]);
      } catch (e4) { /* 静默 */ }
    }
    try { if (root.style && root.style.setProperty) root.style.setProperty('pointer-events', 'none'); } catch (e5) { /* 静默 */ }
    if (fresh) { try { doc.body.appendChild(root); } catch (e6) { /* 静默 */ } }
    fx = root;
    return fx;
  }

  function wake() {
    var root = ensure();
    if (!root) return false;
    try { root.hidden = false; } catch (e) { /* 静默 */ }
    return true;
  }

  function wipeFx() {
    if (!L) return;
    var i, k;
    for (i = 0; i < LAYER_KEYS.length; i++) {
      k = L[LAYER_KEYS[i]];
      if (!k || !k.classList) continue;
      try {
        k.classList.remove('go');
        k.classList.remove('out');
        k.classList.remove('hush');
      } catch (e) { /* 静默 */ }
    }
    try { if (L.feature) L.feature.innerHTML = ''; } catch (e2) { /* 静默 */ }
  }

  function reset() {
    clearTimers();
    endCeremony();          // 演出中途被 reset：按「跳过」收尾，onDone 只调一次，调用方状态机不会被卡住
    wipeFx();
    clearParticles();
    if (fx) { try { fx.hidden = true; } catch (e) { /* 静默 */ } }
  }

  /* ---------- FX 原子层 ---------- */
  function dim(on) {
    if (reduced()) return;
    if (!wake()) return;
    try { L.dim.classList.toggle('go', !!on); } catch (e) { /* 静默 */ }
  }

  function rays(on) {
    if (reduced()) return;
    if (!wake()) return;
    try { L.rays.classList.toggle('go', !!on); } catch (e) { /* 静默 */ }
  }

  function beat() {
    if (reduced()) return;
    if (!wake()) return;
    try {
      L.beat.classList.remove('go');
      void L.beat.offsetWidth;
      L.beat.classList.add('go');
    } catch (e) { /* 静默 */ }
    setT(function () { try { L.beat.classList.remove('go'); } catch (e) { /* 静默 */ } }, 520);
  }

  function flash() {
    if (reduced()) return;
    if (!wake()) return;
    try {
      L.flash.classList.remove('go');
      void L.flash.offsetWidth;
      L.flash.classList.add('go');
    } catch (e) { /* 静默 */ }
    setT(function () { try { L.flash.classList.remove('go'); } catch (e) { /* 静默 */ } }, 560);
  }

  function cutin(text, ms) {
    if (reduced()) return;
    if (!wake()) return;
    var t = ms > 0 ? ms : 2000;
    try {
      if (L.cutinP) L.cutinP.textContent = text == null ? '' : String(text);
      L.cutin.classList.remove('hush');
      L.cutin.classList.add('go');
    } catch (e) { /* 静默 */ }
    setT(function () { try { L.cutin.classList.add('hush'); } catch (e) { /* 静默 */ } }, t);
    setT(function () {
      try { L.cutin.classList.remove('go'); L.cutin.classList.remove('hush'); } catch (e) { /* 静默 */ }
    }, t + 240);
  }

  function splash(rar, ms) {
    if (reduced()) return;
    if (!wake()) return;
    var r = String(rar == null ? 'R' : rar).toUpperCase();
    var t = ms > 0 ? ms : 1300;
    try {
      L.splash.classList.remove('sr');
      L.splash.classList.remove('ur');
      if (r === 'UR') L.splash.classList.add('ur');
      else if (r === 'SSR') L.splash.classList.add('sr');
      if (L.splashB) L.splashB.textContent = r;
      L.splash.classList.remove('go');
      void L.splash.offsetWidth;
      L.splash.classList.add('go');
    } catch (e) { /* 静默 */ }
    setT(function () { try { L.splash.classList.remove('go'); } catch (e) { /* 静默 */ } }, t);
  }

  function beam(rar, ms) {
    if (reduced()) return;
    if (!wake()) return;
    var r = String(rar == null ? 'R' : rar).toUpperCase();
    var t = ms > 0 ? ms : 700;
    try {
      L.beam.classList.remove('sr');
      L.beam.classList.remove('ssr');
      L.beam.classList.remove('ur');
      L.beam.classList.remove('out');
      if (r === 'SR') L.beam.classList.add('sr');
      else if (r === 'SSR') L.beam.classList.add('ssr');
      else if (r === 'UR') L.beam.classList.add('ur');
      L.beam.classList.add('go');
    } catch (e) { /* 静默 */ }
    setT(function () {
      try { L.beam.classList.remove('go'); L.beam.classList.add('out'); } catch (e) { /* 静默 */ }
    }, t);
    setT(function () {
      try { L.beam.classList.remove('out'); } catch (e) { /* 静默 */ }
    }, t + 460);
  }

  function feature(o) {
    if (reduced()) return;
    if (!wake()) return;
    o = o || {};
    var ms = o.ms > 0 ? o.ms : 1600;
    var rar = String(o.rar == null ? 'UR' : o.rar).toUpperCase();
    if (RAR_COLOR[rar] === undefined) rar = 'UR';
    var node = L.feature;
    try {
      var i;
      for (i = 0; i < LIT.length; i++) node.classList.remove('rar-' + LIT[i]);
      node.classList.add('rar-' + rar);
      if (node.style && node.style.setProperty) node.style.setProperty('--rc', RAR_COLOR[rar]);
      node.innerHTML =
        '<div class="tf-backdrop"></div>' +
        '<div class="tf-rays"></div>' +
        '<div class="tf-card">' +
          '<div class="tf-art">' + (o.art == null ? '' : String(o.art)) + '</div>' +
          '<div class="tf-name"><span class="tf-rar">' + esc(rar) + '</span>' + esc(o.name) + '</div>' +
          '<div class="tf-work">' + esc(o.work) + '</div>' +
        '</div>';
      node.classList.remove('go');
      void node.offsetWidth;
      node.classList.add('go');
    } catch (e) { /* 静默 */ }
    setT(function () { try { node.classList.remove('go'); } catch (e) { /* 静默 */ } }, ms);
    setT(function () { try { node.innerHTML = ''; } catch (e) { /* 静默 */ } }, ms + 420);
  }

  function levelSplash(text) {
    if (reduced()) return;
    if (!wake()) return;
    try {
      L.lv.textContent = (text == null || text === '') ? 'LEVEL UP' : String(text);
      L.lv.classList.remove('go');
      void L.lv.offsetWidth;
      L.lv.classList.add('go');
    } catch (e) { /* 静默 */ }
    setT(function () { try { L.lv.classList.remove('go'); } catch (e) { /* 静默 */ } }, 1600);
  }

  function skipHint(on) {
    if (reduced()) return;
    if (!wake()) return;
    try { L.skip.classList.toggle('go', !!on); } catch (e) { /* 静默 */ }
  }

  /* ---------- 粒子画布 ---------- */
  function sizeCanvas() {
    if (!L || !L.canvas) return;
    var cw = +w.innerWidth || 0, ch = +w.innerHeight || 0;
    if (!(cw > 0)) cw = 360;
    if (!(ch > 0)) ch = 640;
    var dpr = Math.min(+w.devicePixelRatio || 1, 2);
    if (!(dpr > 0)) dpr = 1;
    pW = cw; pH = ch; pDpr = dpr;
    try {
      L.canvas.width = Math.round(cw * dpr);
      L.canvas.height = Math.round(ch * dpr);
    } catch (e) { /* 静默 */ }
    pCtx = null;
    try {
      if (typeof L.canvas.getContext === 'function') pCtx = L.canvas.getContext('2d') || null;
    } catch (e2) { pCtx = null; }
  }

  function spawn(kind) {
    var pal = PALETTE[kind] || PALETTE.petal;
    var p = {
      x: 0, y: 0, vx: 0, vy: 0, r: 4, rot: 0, vr: 0, a: 1, life: 100,
      color: pal[(Math.random() * pal.length) | 0], kind: kind
    };
    p.rot = Math.random() * 6.2832;
    if (kind === 'star') {
      p.x = pW * 0.5 + (Math.random() - 0.5) * pW * 0.72;
      p.y = pH * 0.45 + (Math.random() - 0.5) * pH * 0.5;
      p.vx = (Math.random() - 0.5) * 2.4;
      p.vy = (Math.random() - 0.5) * 2.4 - 0.5;
      p.r = 2 + Math.random() * 4;
      p.vr = (Math.random() - 0.5) * 0.2;
      p.life = 60 + Math.random() * 50;
    } else if (kind === 'confetti') {
      p.x = pW * 0.5 + (Math.random() - 0.5) * pW * 0.42;
      p.y = pH * 0.38 + (Math.random() - 0.5) * pH * 0.1;
      p.vx = (Math.random() - 0.5) * 9;
      p.vy = -4 - Math.random() * 6;
      p.r = 4 + Math.random() * 5;
      p.vr = (Math.random() - 0.5) * 0.3;
      p.life = 100 + Math.random() * 70;
    } else {
      p.x = Math.random() * pW;
      p.y = -20 - Math.random() * pH * 0.35;
      p.vx = (Math.random() - 0.5) * 0.9;
      p.vy = 0.9 + Math.random() * 1.7;
      p.r = 5 + Math.random() * 7;
      p.vr = (Math.random() - 0.5) * 0.12;
      p.life = 150 + Math.random() * 90;
    }
    return p;
  }

  function draw(p) {
    var c = pCtx, r = p.r;
    try {
      c.save();
      c.globalAlpha = p.a < 0 ? 0 : (p.a > 1 ? 1 : p.a);
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.fillStyle = p.color;
      if (p.kind === 'petal') {
        c.beginPath();
        if (c.ellipse) c.ellipse(0, 0, r, r * 0.58, 0, 0, 6.2832);
        else c.rect(-r / 2, -r * 0.29, r, r * 0.58);
        c.fill();
      } else if (p.kind === 'star') {
        var q = r * 0.28;
        c.beginPath();
        c.moveTo(0, -r); c.lineTo(q, -q); c.lineTo(r, 0); c.lineTo(q, q);
        c.lineTo(0, r); c.lineTo(-q, q); c.lineTo(-r, 0); c.lineTo(-q, -q);
        c.closePath();
        c.fill();
      } else {
        c.fillRect(-r / 2, -r * 0.35, r, r * 0.7);
      }
      c.restore();
    } catch (e) { /* 静默 */ }
  }

  // 空闲判定：没有粒子、没有待跑定时器、没有任何状态类 → #gpFx 回到 hidden
  function idleHide() {
    if (!fx || !L) return;
    if (P.length || rafId || timers.length) return;
    for (var i = 0; i < LAYER_KEYS.length; i++) {
      var k = L[LAYER_KEYS[i]];
      if (!k || !k.classList) continue;
      try {
        if (k.classList.contains('go') || k.classList.contains('out') || k.classList.contains('hush')) return;
      } catch (e) { /* 静默 */ }
    }
    try { fx.hidden = true; } catch (e2) { /* 静默 */ }
  }

  function stopParticles() {
    P.length = 0;
    if (rafId) { cancelRaf(rafId); rafId = 0; }
    if (L && L.canvas) { try { L.canvas.hidden = true; } catch (e) { /* 静默 */ } }
    if (pCtx) { try { pCtx.clearRect(0, 0, pW, pH); } catch (e2) { /* 静默 */ } }
    idleHide();
  }
  function clearParticles() { stopParticles(); }

  function tick() {
    rafId = 0;
    if (!P.length) { stopParticles(); return; }
    if (pCtx) {
      try {
        if (pCtx.setTransform) pCtx.setTransform(pDpr, 0, 0, pDpr, 0, 0);
        pCtx.clearRect(0, 0, pW, pH);
      } catch (e) { /* 静默 */ }
    }
    var next = [], i, p;
    for (i = 0; i < P.length; i++) {
      p = P[i];
      p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.life -= 1;
      if (p.kind === 'confetti') p.vy += 0.22;
      else if (p.kind === 'petal') p.vx += Math.sin(p.rot) * 0.05;
      if (p.life <= 0) continue;
      if (p.y > pH + 40 || p.y < -90 || p.x < -40 || p.x > pW + 40) continue;
      p.a = p.life < 28 ? p.life / 28 : 1;
      next.push(p);
      if (pCtx) draw(p);
    }
    P = next;
    if (!P.length) { stopParticles(); return; }
    rafId = raf(tick);
  }

  function particles(kind, n) {
    if (reduced()) return;
    if (!wake()) return;
    var k = (kind === 'star' || kind === 'confetti') ? kind : 'petal';
    var cap = isMobile() ? 240 : 600;
    var want = Math.round(+n || 0);
    if (!(want > 0)) return;
    if (want > cap) want = cap;
    if (P.length >= cap) return;
    if (P.length + want > cap) want = cap - P.length;
    if (want <= 0) return;
    sizeCanvas();
    for (var i = 0; i < want; i++) P.push(spawn(k));
    try { L.canvas.hidden = false; } catch (e) { /* 静默 */ }
    if (!rafId) rafId = raf(tick);
  }

  /* ---------- 3D 倾斜 ---------- */
  function untilt(el) {
    if (!el) return;
    var t = el.__gpTilt;
    if (t) {
      try { if (typeof el.removeEventListener === 'function') el.removeEventListener('pointermove', t.mv); } catch (e) { /* 静默 */ }
      try { if (typeof el.removeEventListener === 'function') el.removeEventListener('pointerleave', t.lv); } catch (e2) { /* 静默 */ }
      try { if (typeof el.removeEventListener === 'function') el.removeEventListener('pointerup', t.lv); } catch (e4) { /* 静默 */ }
      try { if (typeof el.removeEventListener === 'function') el.removeEventListener('pointercancel', t.lv); } catch (e5) { /* 静默 */ }
      el.__gpTilt = null;
    }
    if (el.__gpRest) { try { clearTimeout(el.__gpRest); } catch (e3) { /* 静默 */ } el.__gpRest = 0; }
    try {
      if (el.style && el.style.setProperty) {
        el.style.setProperty('--rx', '');
        el.style.setProperty('--ry', '');
      }
      if (el.classList) { el.classList.remove('tilting'); el.classList.remove('rest'); }
    } catch (e4) { /* 静默 */ }
  }

  function tilt(el) {
    if (!el) return;
    if (!finePointer()) return;                 // 触屏完全不挂事件
    if (typeof el.addEventListener !== 'function') return;
    untilt(el);                                 // 重复调用先解绑
    var mv = function (e) {
      try {
        // 照参考站 tiltCard 的前置：不在按压中（!event.buttons）、不在切卡动画里（!cardStage.classList.contains('advancing')）
        if (e && e.buttons) return;
        var host = el.closest ? el.closest('.gp-cards') : el.parentNode;
        if (host && host.classList && host.classList.contains('advancing')) return;
        var r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (!r || !r.width || !r.height) return;
        var x = clamp01((e.clientX - r.left) / r.width);
        var y = clamp01((e.clientY - r.top) / r.height);
        el.style.setProperty('--ry', ((x - 0.5) * 13).toFixed(2) + 'deg');
        el.style.setProperty('--rx', ((0.5 - y) * 8).toFixed(2) + 'deg');
        if (!el.classList.contains('tilting')) {
          el.classList.remove('rest');
          el.classList.add('tilting');
        }
      } catch (err) { /* 静默 */ }
    };
    var lv = function () {
      // 没在倾斜就别碰 class（照参考站 resetTilt 的守卫：!card.classList.contains('tilting') 就 return）
      var was = false;
      try { was = el.classList.contains('tilting'); } catch (err0) { /* 静默 */ }
      if (!was) return;
      try {
        el.classList.remove('tilting');
        el.classList.add('rest');
      } catch (err) { /* 静默 */ }
      if (el.__gpRest) { try { clearTimeout(el.__gpRest); } catch (e2) { /* 静默 */ } }
      el.__gpRest = setTimeout(function () {
        try { el.classList.remove('rest'); el.classList.remove('tilting'); } catch (e3) { /* 静默 */ }
      }, 460);
    };
    try {
      el.addEventListener('pointermove', mv);
      el.addEventListener('pointerleave', lv);
      el.addEventListener('pointerup', lv);        // 松手也要收尾（参考站 resetTilt 挂的三条之一）
      el.addEventListener('pointercancel', lv);
    } catch (e) { return; }
    el.__gpTilt = { mv: mv, lv: lv };
  }

  /* ---------- 演出编排 ---------- */
  function dropCeremony() {
    if (!cer) return;
    var st = cer, i;
    cer = null;
    st.done = true;
    for (i = 0; i < st.t.length; i++) { try { clearTimeout(st.t[i]); } catch (e) { /* 静默 */ } }
    st.t.length = 0;
    if (st.off) { try { st.off(); } catch (e2) { /* 静默 */ } st.off = null; }
  }

  // 结束在跑的演出：走 finish(true)（跳过语义），保证 onDone 一定被调用且只调一次
  function endCeremony() {
    if (!cer) return;
    var st = cer;
    if (typeof st.finish === 'function') {
      try { st.finish(true); } catch (e) { dropCeremony(); }
    } else {
      dropCeremony();
    }
  }

  function ceremony(tier, o) {
    var opts = o || {};
    var cb = typeof opts.onDone === 'function' ? opts.onDone : null;
    var t = Math.round(+tier || 0);
    if (reduced() || t < 2) { if (cb) { try { cb(); } catch (e) { /* 静默 */ } } return; }

    endCeremony();                            // 上一场还没播完：按跳过收尾，onDone 只调一次
    var st = { done: false, t: [], off: null, finish: null };
    cer = st;
    st.finish = finish;                       // reset() / 下一场 ceremony 借此按「跳过」收尾

    function at(ms, fn) {
      var id = setTimeout(function () {
        var i = st.t.indexOf(id);
        if (i >= 0) st.t.splice(i, 1);
        if (st.done) return;
        try { fn(); } catch (e) { /* 静默 */ }
      }, ms);
      st.t.push(id);
      return id;
    }

    function finish(skipped) {
      if (st.done) return;
      st.done = true;                           // 只调一次 onDone
      var i;
      for (i = 0; i < st.t.length; i++) { try { clearTimeout(st.t[i]); } catch (e) { /* 静默 */ } }
      st.t.length = 0;
      if (st.off) { try { st.off(); } catch (e2) { /* 静默 */ } st.off = null; }
      if (cer === st) cer = null;
      if (skipped) {                            // 跳过：直接跳到终点（收光 + 清场）
        try {
          sndHush();
          clearTimers();
          wipeFx();
          clearParticles();
          if (fx) fx.hidden = true;
        } catch (e3) { /* 静默 */ }
      }
      if (cb) { try { cb(); } catch (e4) { /* 静默 */ } }
    }

    function onSkip(e) {
      if (st.done) return;
      var type = e && e.type;
      if (type === 'keydown') {
        var k = (e.key || ''), code = (e.code || '');
        if (k !== ' ' && k !== 'Spacebar' && k !== 'Enter' && k !== 'Escape' && k !== 'Esc' &&
            code !== 'Space' && code !== 'Enter' && code !== 'Escape' &&
            e.keyCode !== 32 && e.keyCode !== 13 && e.keyCode !== 27) return;
      } else {
        var tg = e && e.target;
        if (tg && typeof tg.closest === 'function' && tg.closest('.gp-ov, #gpDetail, #gpDlg')) return; // 放行
      }
      finish(true);
    }

    if (doc && typeof doc.addEventListener === 'function') {
      try {
        doc.addEventListener('pointerdown', onSkip, true);
        doc.addEventListener('keydown', onSkip, true);
        st.off = function () {
          try { doc.removeEventListener('pointerdown', onSkip, true); } catch (e) { /* 静默 */ }
          try { doc.removeEventListener('keydown', onSkip, true); } catch (e2) { /* 静默 */ }
        };
      } catch (e3) { st.off = null; }
    }

    skipHint(true);

    if (t === 2) {                              // SSR
      dim(true);
      at(700, function () { beat(); });
      at(2000, function () { dim(false); skipHint(false); });
      at(2600, function () { finish(false); });
    } else if (t === 3) {                       // SSR+
      dim(true); rays(true); snd('urIntro');
      at(2600, function () { rays(false); dim(false); skipHint(false); });
      at(4100, function () { finish(false); });
    } else {                                    // UR
      var wish = WISH[(Math.random() * WISH.length) | 0];
      dim(true); rays(true);
      at(750, function () { cutin(wish, 1100); });
      at(1850, function () {
        try { L.cutin.classList.add('hush'); } catch (e) { /* 静默 */ }
        sndHush();
      });
      at(2000, function () { snd('urDrop'); splash('UR', 1400); });
      at(4000, function () {
        feature({ art: opts.art, name: opts.name, work: opts.work, rar: opts.rar || 'UR', ms: 1500 });
      });
      at(5100, function () { snd('urShimmer'); particles('petal', 44); });
      at(6400, function () { snd('urLand'); dim(false); rays(false); skipHint(false); });
      at(6500, function () { finish(false); });
    }
  }

  /* ---------- 结果页 / 详情页装配 ---------- */
  function litRankOf(ov) {
    var best = -1;
    try {
      for (var i = 0; i < LIT.length; i++) {
        if (ov.classList.contains('lit-' + LIT[i]) && LIT_RANK[LIT[i]] > best) best = LIT_RANK[LIT[i]];
      }
    } catch (e) { /* 静默 */ }
    return best;
  }
  function setLit(ov, rar) {
    if (!ov || !ov.classList) return;
    if (LIT_RANK[rar] === undefined) rar = 'R';
    try {
      ov.classList.add('lit');
      for (var i = 0; i < LIT.length; i++) ov.classList.remove('lit-' + LIT[i]);
      ov.classList.add('lit-' + rar);
    } catch (e) { /* 静默 */ }
  }
  function bumpLit(ov, rar) {
    if (!ov || !ov.classList) return;
    var r = LIT_RANK[rar];
    if (r === undefined) return;
    if (litRankOf(ov) >= r) return;             // 只升档不降级
    setLit(ov, rar);
  }

  function afterReveal(ov, o) {
    if (!ov) return;
    o = o || {};
    var cards = o.cards || [], fresh = o.fresh || [], sd = o.sd || [];
    var i, best = 'R';
    for (i = 0; i < cards.length; i++) {
      var r = cards[i] && cards[i].rarity;
      if (LIT_RANK[r] !== undefined && LIT_RANK[r] > LIT_RANK[best]) best = r;
    }
    setLit(ov, best);

    var nNew = 0, nSd = 0;
    for (i = 0; i < fresh.length; i++) if (fresh[i]) nNew++;
    for (i = 0; i < sd.length; i++) { var v = +sd[i]; if (isFinite(v) && v > 0) nSd += v; }

    if (nNew > 0 || nSd > 0) {
      try {
        var has = ov.querySelector ? ov.querySelector('.gp-ov-sum') : null;
        if (!has) {
          var sum = doc.createElement('div');
          sum.className = 'gp-ov-sum';
          if (nNew > 0) {
            var a = doc.createElement('span');
            a.className = 'gp-sum-new';
            a.textContent = '新卡 ' + nNew;
            sum.appendChild(a);
          }
          if (nSd > 0) {
            var b = doc.createElement('span');
            b.className = 'gp-sum-sd';
            b.textContent = '+' + nSd + ' 星辰';
            sum.appendChild(b);
          }
          var h3 = ov.querySelector ? ov.querySelector('h3') : null;
          if (h3 && h3.parentNode && typeof h3.parentNode.insertBefore === 'function') {
            h3.parentNode.insertBefore(sum, h3.nextSibling);
          } else if (typeof ov.appendChild === 'function') {
            ov.appendChild(sum);
          }
        }
      } catch (e) { /* 静默 */ }
    }

    try {
      var isTen = ov.classList && ov.classList.contains('ten');
      if (!isTen && typeof ov.querySelectorAll === 'function') {
        var list = ov.querySelectorAll('.gp-card');
        if (list && list.length) {
          for (i = 0; i < list.length; i++) tilt(list[i]);
        }
      }
    } catch (e2) { /* 静默 */ }
  }

  function onFlip(btn, m, i, o) {
    o = o || {};
    var rar = (m && m.rarity) ? String(m.rarity) : 'R';
    var tier = REVEAL_TIER[rar];
    if (tier === undefined) tier = 0;
    snd('reveal', tier);
    if (tier >= 4) { flash(); particles('petal', 24); }
    else if (tier >= 2) { beat(); particles('star', 14); }
    bumpLit(o.ov, rar);
  }

  function afterDetail(d, m) {
    if (!d || typeof d.querySelector !== 'function') return;
    var c = null;
    try { c = d.querySelector('.gp-d-card'); } catch (e) { c = null; }
    if (c) tilt(c);
  }

  /* ---------- 通用对话框 ---------- */
  function onDialogClick(fn) {
    if (typeof fn === 'function') dlgClickFns.push(fn);
  }

  function dialogOpen() { return !!dlgNode; }

  function unbindDialog() {
    dlgSession++;                                 // 让上一场绑在旧节点上的回调全部作废
    if (dlgKeyHandler && doc && typeof doc.removeEventListener === 'function') {
      try { doc.removeEventListener('keydown', dlgKeyHandler, true); } catch (e) { /* 静默 */ }
    }
    dlgKeyHandler = null;
    if (dlgOutHandler && doc && typeof doc.removeEventListener === 'function') {
      try { doc.removeEventListener('pointerdown', dlgOutHandler, true); } catch (e) { /* 静默 */ }
    }
    dlgOutHandler = null;
    if (dlgAutoT) { try { clearTimeout(dlgAutoT); } catch (e) { /* 静默 */ } dlgAutoT = 0; }
    if (dlgMine && w.__onBack === dlgMine) {     // 只还原自己装上去的那一层
      try {
        if (dlgHasPrev) w.__onBack = dlgPrevBack;
        else if (typeof w.__onBack !== 'undefined') delete w.__onBack;
      } catch (e2) { /* 静默 */ }
    }
    dlgMine = null; dlgPrevBack = null; dlgHasPrev = false;
    dlgOnClose = null;
  }

  function closeDialog() {                       // 立刻关闭（不带过渡、不触发回调）
    if (dlgCloseT) { try { clearTimeout(dlgCloseT); } catch (e) { /* 静默 */ } dlgCloseT = 0; }
    var node = dlgNode, stale = dlgStale;
    dlgNode = null; dlgStale = null;
    unbindDialog();
    if (node) {
      try { node.classList.remove('in'); } catch (e2) { /* 静默 */ }
      removeNode(node);
    }
    removeNode(stale);
  }

  function hideDialog(cb) {                      // 带过渡关闭，先跑回调
    var node = dlgNode;
    if (!node) { if (cb) { try { cb(); } catch (e) { /* 静默 */ } } return; }
    dlgNode = null;
    unbindDialog();
    try { node.classList.remove('in'); } catch (e) { /* 静默 */ }
    if (cb) { try { cb(); } catch (e2) { /* 静默 */ } }
    dlgStale = node;
    if (dlgCloseT) { try { clearTimeout(dlgCloseT); } catch (e3) { /* 静默 */ } }
    dlgCloseT = setTimeout(function () {
      dlgCloseT = 0;
      if (dlgStale === node) dlgStale = null;
      removeNode(node);                          // 只摘自己这一片，期间新开的对话框不受影响
    }, 220);
  }

  function openDialog(o) {
    o = o || {};
    if (!doc || !doc.body || typeof doc.createElement !== 'function') return;
    var title = o.title == null ? '' : String(o.title);
    var html = o.html == null ? '' : String(o.html);
    var okText = o.ok == null ? '太棒了！' : String(o.ok);
    var cancelText = o.cancel ? String(o.cancel) : null;
    var onOk = typeof o.onOk === 'function' ? o.onOk : null;
    var onClose = typeof o.onClose === 'function' ? o.onClose : null;
    var autoMs = (typeof o.autoCloseMs === 'number' && isFinite(o.autoCloseMs) && o.autoCloseMs > 0)
      ? Math.round(o.autoCloseMs) : 0;

    // 上一个对话框正在淡出：先把它收掉，避免同时出现两个 #gpDlg
    if (dlgCloseT) { try { clearTimeout(dlgCloseT); } catch (e) { /* 静默 */ } dlgCloseT = 0; }
    if (dlgStale) { removeNode(dlgStale); dlgStale = null; }
    if (dlgNode) unbindDialog();                 // 复用节点前先摘掉上一场的 Esc / __onBack

    var session = ++dlgSession;
    var live = function () { return session === dlgSession && dlgNode === node; };
    var node = dlgNode;
    if (!node) {
      node = doc.createElement('div');
      node.id = 'gpDlg';
      try { doc.body.appendChild(node); } catch (e2) { return; }
    }
    dlgNode = node;
    try { node.className = o.cls ? String(o.cls) : ''; } catch (e3) { /* 静默 */ }
    // 遮罩本身不拦截点击（背景压暗照常显示），底下页面照常可点；只有面板可点
    try {
      if (node.style && node.style.setProperty) node.style.setProperty('pointer-events', 'none');
    } catch (e3b) { /* 静默 */ }
    attr(node, 'role', 'dialog');
    attr(node, 'aria-modal', 'true');
    attr(node, 'aria-label', title);
    try {
      node.innerHTML =
        '<div class="gp-dlg-panel">' +
          '<div class="gp-dlg-rays"></div>' +
          '<button class="gp-dlg-x" aria-label="关闭">×</button>' +
          '<p class="gp-dlg-title">' + esc(title) + '</p>' +
          '<div class="gp-dlg-body">' + html + '</div>' +
          '<div class="gp-dlg-btns">' +
            (cancelText ? '<button class="gp-dlg-btn ghost" data-act="cancel">' + esc(cancelText) + '</button>' : '') +
            '<button class="gp-dlg-ok" data-act="ok">' + esc(okText) + '</button>' +
          '</div>' +
        '</div>';
    } catch (e4) { /* 静默 */ }
    try {
      var panelEl = node.querySelector ? node.querySelector('.gp-dlg-panel') : null;
      if (panelEl && panelEl.style && panelEl.style.setProperty) panelEl.style.setProperty('pointer-events', 'auto');
    } catch (e4b) { /* 静默 */ }

    dlgOnClose = onClose;

    node.onclick = function (e) {
      if (!live()) return;                     // 已关闭 / 已被新对话框顶掉：不再重复触发回调
      var t = e && e.target;
      if (!t) return;
      var closest = (typeof t.closest === 'function') ? t.closest : null;
      if (closest && closest.call(t, '.gp-dlg-x')) { hideDialog(onClose); return; }
      var btn = closest ? closest.call(t, '[data-act],[data-buy]') : null;
      if (btn) {
        var act = null;
        try {
          if (typeof btn.getAttribute === 'function') {
            act = btn.getAttribute('data-act') || btn.getAttribute('data-buy');
          }
        } catch (e5) { act = null; }
        for (var i = 0; i < dlgClickFns.length; i++) {   // 自定义回调优先
          var handled = false;
          try { handled = dlgClickFns[i](btn, act); } catch (e6) { handled = false; }
          if (handled === true) return;
        }
        if (act === 'ok') { hideDialog(onOk); return; }
        if (act === 'cancel') { hideDialog(onClose); return; }
        return;
      }
      var panel = null;
      try { panel = node.querySelector ? node.querySelector('.gp-dlg-panel') : null; } catch (e7) { panel = null; }
      if (panel && typeof panel.contains === 'function') {
        if (!panel.contains(t)) hideDialog(onClose);
      } else if (t === node) {
        hideDialog(onClose);
      }
    };

    // Esc 关闭
    dlgKeyHandler = function (e) {
      if (!live()) return;
      var k = (e && e.key) || '';
      if (k === 'Escape' || k === 'Esc' || (e && e.keyCode === 27)) hideDialog(onClose);
    };
    if (typeof doc.addEventListener === 'function') {
      try { doc.addEventListener('keydown', dlgKeyHandler, true); } catch (e8) { /* 静默 */ }
    }

    // 面板外的 pointerdown（capture）：点遮罩以外的任何地方都关掉（走 onClose）。
    // 不 preventDefault，点击照常落到下面的页面 —— 升级弹窗弹出时仍能直接撕卡包。
    dlgOutHandler = function (e) {
      if (!live()) return;
      var t = e && e.target;
      if (!t) return;
      var pn = null;
      try { pn = node.querySelector ? node.querySelector('.gp-dlg-panel') : null; } catch (err) { pn = null; }
      if (pn && typeof pn.contains === 'function' && pn.contains(t)) return;   // 面板内：交给按钮
      hideDialog(onClose);
    };
    if (typeof doc.addEventListener === 'function') {
      try { doc.addEventListener('pointerdown', dlgOutHandler, true); } catch (e8b) { dlgOutHandler = null; }
    }

    // autoCloseMs：到点自动关闭（走 onClose）
    if (autoMs > 0) {
      dlgAutoT = setTimeout(function () {
        dlgAutoT = 0;
        if (!live()) return;
        hideDialog(onClose);
      }, autoMs);
    }

    // 返回键：临时包一层，关闭时还原（只动自己装上去的那个）
    var prev = w.__onBack;
    dlgHasPrev = (typeof prev !== 'undefined' && prev !== null);
    dlgPrevBack = prev;
    dlgMine = function () { closeDialog(); return true; };
    try { w.__onBack = dlgMine; } catch (e9) { dlgMine = null; }

    // 下一帧加 .in（两次 rAF 保证过渡生效；没有 rAF 就直接加）
    var addIn = function () { try { node.classList.add('in'); } catch (e10) { /* 静默 */ } };
    if (w.requestAnimationFrame) {
      try {
        w.requestAnimationFrame(function () {
          try { w.requestAnimationFrame(addIn); } catch (e11) { addIn(); }
        });
      } catch (e12) { addIn(); }
    } else {
      addIn();
    }
  }

  /* ---------- 生命周期 ---------- */
  function boot(opts) {
    if (opts && typeof opts.toast === 'function') toast = opts.toast;
    if (booted) return;
    if (!doc || typeof doc.addEventListener !== 'function') return;
    booted = true;

    // 首个手势解锁音频（capture + passive，只装一次，触发后自摘）
    gestureHandler = function () {
      if (unlocked) return;
      unlocked = true;
      try {
        var g = w.GameSound;
        if (g && typeof g.unlock === 'function') g.unlock();
      } catch (e) { /* 静默 */ }
      for (var i = 0; i < gestureEvents.length; i++) {
        try {
          if (typeof doc.removeEventListener === 'function') {
            doc.removeEventListener(gestureEvents[i], gestureHandler, { capture: true });
          }
        } catch (e2) { /* 静默 */ }
      }
    };
    for (var j = 0; j < gestureEvents.length; j++) {
      try { doc.addEventListener(gestureEvents[j], gestureHandler, { capture: true, passive: true }); }
      catch (e3) { try { doc.addEventListener(gestureEvents[j], gestureHandler, true); } catch (e4) { /* 静默 */ } }
    }

    // 键盘态：Tab → body.kbd；pointerdown → 摘掉
    try {
      doc.addEventListener('keydown', function (e) {
        if (e && (e.key === 'Tab' || e.keyCode === 9)) {
          try { if (doc.body && doc.body.classList) doc.body.classList.add('kbd'); } catch (e5) { /* 静默 */ }
        }
      }, { capture: true, passive: true });
      doc.addEventListener('pointerdown', function () {
        try { if (doc.body && doc.body.classList) doc.body.classList.remove('kbd'); } catch (e6) { /* 静默 */ }
      }, { capture: true, passive: true });
    } catch (e7) { /* 静默 */ }
  }

  /* ---------- 导出 ---------- */
  w.GamePolish = {
    boot: boot,
    reduced: reduced,
    reset: reset,
    dim: dim,
    rays: rays,
    beat: beat,
    flash: flash,
    cutin: cutin,
    splash: splash,
    beam: beam,
    feature: feature,
    levelSplash: levelSplash,
    skipHint: skipHint,
    particles: particles,
    tilt: tilt,
    untilt: untilt,
    ceremony: ceremony,
    afterReveal: afterReveal,
    onFlip: onFlip,
    afterDetail: afterDetail,
    openDialog: openDialog,
    closeDialog: closeDialog,
    dialogOpen: dialogOpen,
    onDialogClick: onDialogClick
  };
})(window);
