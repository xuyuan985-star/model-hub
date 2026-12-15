/* game-fxload.js — 抽卡特效素材的空闲预热
 *
 * 目的：撕封条 / 开包 / 翻面的临界路径上不许再「第一次解码」。
 *   - 4 段 mp4 在首屏空闲时（requestIdleCallback，setTimeout 兜底）各自建一个离屏
 *     <video preload="auto">，挂进 window.GameFxLoad 的池子；game-video.js 真正要用时用
 *     take() 把已经 readyState>=2 的节点直接取走（解码器都是热的），拿不到才自己等 loadeddata。
 *   - 4 张首帧 poster（webp，单张 <=40KB）同步预取，保证未就绪时也有画面可显示，不出黑帧。
 *   - 预热失败（不支持 / 404 / 被策略拦）只把该 key 标记成 dead，绝不抛错、绝不改动既有 DOM，
 *     game-video.js 那边的静默回落（不插 video、保留纯 CSS 演出）照旧生效。
 *   - 节点用完由 game-video.js 的 drop(v, key) 调 give() 还回池子（src / 解码器都不动），
 *     十连里第 2、3 张 UR / SSR 拿到的还是热节点，不再回落成冷节点重跑第一次解码。
 *     池子不收（预热失败 / 槽位已被占 / 节点自己报错）时 give() 返回 false，调用方照老路销毁。
 *
 * 兼容 Chrome 91 WebView：ES2019，IIFE + 'use strict'，不用箭头函数 / const / let / 模板串 /
 * 可选链 / 展开运算符；除 window.GameFxLoad 外不新增任何全局。
 */
(function (w) {
  'use strict';
  var d = w.document;
  if (!d || typeof d.createElement !== 'function') return;

  var BASE = 'assets/fx/';
  var KEYS = ['ssr-scenery', 'ur-burst', 'pack-open', 'idle-shimmer'];
  var pool = {};
  var started = false;
  var reduced = false;
  try { reduced = !!(w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) {}

  function srcOf(k) { return BASE + k + '.mp4'; }
  function posterOf(k) { return BASE + k + '.webp'; }

  function mk(k) {
    var v = d.createElement('video');
    v.muted = true; v.defaultMuted = true; v.playsInline = true;
    v.preload = 'auto';
    v.tabIndex = -1;
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');
    v.setAttribute('aria-hidden', 'true');
    try { v.poster = posterOf(k); } catch (e) { /* 静默 */ }
    v.src = srcOf(k);
    return v;
  }

  function warm(k) {
    var slot = pool[k];
    if (!slot) slot = pool[k] = { v: null, ready: false, dead: false, used: false };
    if (slot.v || slot.dead || slot.used) return;
    var v;
    try { v = mk(k); } catch (e2) { slot.dead = true; return; }
    slot.v = v;
    v.addEventListener('loadeddata', function () { slot.ready = true; }, { once: true });
    v.addEventListener('error', function () {
      slot.dead = true; slot.v = null;
      try { v.removeAttribute('src'); v.load(); } catch (e3) { /* 静默 */ }
    }, { once: true });
  }

  function warmPoster(k) {
    try {
      var im = new Image();
      im.decoding = 'async';
      im.src = posterOf(k);
    } catch (e) { /* 静默 */ }
  }

  function run() {
    for (var i = 0; i < KEYS.length; i++) { warmPoster(KEYS[i]); warm(KEYS[i]); }
  }

  function start() {
    if (started) return;
    started = true;
    if (reduced) return;                       // 减弱动态效果：整层视频都不插，不必预热
    if (w.requestIdleCallback) {
      try { w.requestIdleCallback(run, { timeout: 2500 }); return; } catch (e) { /* 落到 setTimeout */ }
    }
    setTimeout(run, 1500);
  }

  // 取走一个已经就绪的离屏 <video>；拿不到返回 null，调用方自己等 loadeddata
  function take(k, cls, loop) {
    var slot = pool[k];
    if (!slot || !slot.v || !slot.ready || slot.used || slot.dead) return null;
    var v = slot.v;
    slot.used = true; slot.v = null;
    try { v.className = cls || ''; v.loop = !!loop; } catch (e) { /* 静默 */ }
    return v;
  }

  // 把用过的 <video> 还回池子：used 复位、节点原样留着（src / 解码器都不动），下一次 take() 直接再拿热节点。
  // 幂等：已经在池子里的同一个节点再 give 一次也返回 true —— 调用方据此只摘 DOM、绝不再 destroy 它。
  // 预热池的 warm / ready / dead / used 四状态机形状不变：还回后回到「已预热、未取走」的初始态。
  function give(k, v) {
    var slot = pool[k];
    if (!slot || !v || slot.dead) return false;
    if (slot.v === v) return true;                 // 幂等：已在池子里（重复 drop）
    if (!slot.used || slot.v) return false;        // 没人取走过 / 槽位已被别的节点占着：按老路销毁
    try { if (v.error || v.readyState < 2) return false; } catch (e) { return false; }   // 节点自己坏了：不还回池子
    slot.v = v; slot.used = false;
    return true;
  }

  function ready(k) {
    var s = pool[k];
    return !!(s && s.ready && s.v && !s.used && !s.dead);
  }

  function state() {
    var o = {}, i, s;
    for (i = 0; i < KEYS.length; i++) {
      s = pool[KEYS[i]];
      o[KEYS[i]] = s ? { warm: !!s.v, ready: !!s.ready, dead: !!s.dead, used: !!s.used } : { warm: false, ready: false, dead: false, used: false };
    }
    return o;
  }

  w.GameFxLoad = {
    start: start,
    take: take,
    give: give,
    ready: ready,
    src: srcOf,
    poster: posterOf,
    state: state,
    keys: KEYS
  };

  if (d.readyState === 'complete') setTimeout(start, 600);
  else if (w.addEventListener) w.addEventListener('load', function () { setTimeout(start, 600); });
  else setTimeout(start, 2000);
})(window);
