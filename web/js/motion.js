/* motion.js — 整屏层进退场 + 底页 #page 的从属过渡。
 * 必须排在 index.html 的最后一个 <script>（tycoon.js 之后）：靠最后加载读到各层最终状态。
 * 严格 ES2019，面向 Chrome 91 WebView：只用 var / function（不写新语法糖）。
 * 纪律：只动 #page 的 inline transform / transition；opacity、filter、will-change、className 一个都不碰
 * （#page 的 opacity 必须恒为 1，压暗只由 .vw-mask 做）。 */
(function (w) {
  'use strict';
  var doc = w.document;
  if (!doc || !w.requestAnimationFrame) return;

  /* 六个整屏层。mout：退场必须由 motion.css 的 .m-out 动画接管
   * （商业街的 tyLayerIn 用了 both，会把 opacity:1 一直钉住、压过 .out 的退场声明）。 */
  var LAYERS = [
    { sel: '.ch', mout: false },
    { sel: '.vw', mout: false },
    { sel: '.duel', mout: false },
    { sel: '#tycoonLayer', mout: true },
    { sel: '.pa', mout: false },
    { sel: '.llm', mout: false }
  ];
  var N = LAYERS.length;
  var els = [], prevVis = [], prevOut = [];

  var T_PAGE = 'transform 180ms cubic-bezier(.2,.8,.2,1)';   /* 底页从属过渡：只动 transform */
  var BACK = 'scale(.98)';                                   /* 轻微后退，落在 D3b 的 [.96, .995] 里 */
  var ENTER_MAX = 1500;   /* 进场窗最长盯多久（商业街 open() 自身就要几百毫秒） */
  var LEAVE_HOLD = 120;   /* 退场时底页保持后退多久再放回 */
  var SETTLE = 240;       /* 放回之后再等一拍才摘掉 transition，避免打断反向过渡 */
  var PG_RE = /(^|\s)pg-(fade|in-l|in-r)(\s|$)/;

  var pg = null, mq = null, seq = 0, inited = false;
  var watchEl = null, watchT0 = 0, full = 0, armed = false;
  var tHold = 0, tSettle = 0, wasAny = false;

  try { mq = w.matchMedia ? w.matchMedia('(prefers-reduced-motion: reduce)') : null; } catch (e) { mq = null; }

  function now() { return (w.performance && w.performance.now) ? w.performance.now() : Date.now(); }
  function page() {
    if (!pg || !pg.isConnected) pg = doc.getElementById('page');
    return pg;
  }
  function reduced() { return !!(mq && mq.matches); }
  function kill() { clearTimeout(tHold); clearTimeout(tSettle); tHold = 0; tSettle = 0; }
  function hasPgAnim(p) { return PG_RE.test(p.className); }

  /** 底页后退。已在后退态时先落回 none 再重挂，保证一定产生一次 transitionrun（退场窗内必须有反向过渡） */
  function arm() {
    var p = page();
    if (!p) return false;
    if (p.style.transform === BACK) { p.style.transform = ''; void p.offsetWidth; }
    p.style.transition = T_PAGE;
    p.style.transform = BACK;
    return true;
  }
  function release() { var p = page(); if (p) p.style.transform = ''; }
  function settle() { var p = page(); if (p) { p.style.transform = ''; p.style.transition = ''; } }
  function dropTransition(my) {
    tSettle = setTimeout(function () {
      if (my !== seq) return;
      var p = page(); if (p) p.style.transition = '';
    }, SETTLE);
  }

  /** 层进场：底页先退到 .98，逐帧盯层的 opacity，等它真的到 1 再多留 3 帧才放回 none。
   *  底页正在播 pg-* 入场动画时先让路（CSS animation 的优先级高于 inline style，会把 scale 顶掉）。 */
  function startEnter(el) {
    seq++;
    var my = seq;
    kill();
    if (reduced()) { settle(); return; }
    watchEl = el; watchT0 = now(); full = 0; armed = false;
    (function loop() {
      if (my !== seq) return;
      var p = page();
      if (!p) { watchEl = null; return; }
      if (!watchEl || !watchEl.isConnected || watchEl.hidden || watchEl.classList.contains('out')) {
        watchEl = null;
        if (armed) release();
        dropTransition(my);   /* 层被同步收掉：底页放回，inline transition 也要按点摘掉 */
        return;
      }
      if (!armed) {
        if (hasPgAnim(p)) {
          if (now() - watchT0 > ENTER_MAX) { watchEl = null; settle(); return; }
          w.requestAnimationFrame(loop); return;
        }
        if (!arm()) { watchEl = null; dropTransition(my); return; }
        armed = true;
      }
      var op = 1;
      try { op = parseFloat(w.getComputedStyle(watchEl).opacity); } catch (e) { op = 1; }
      if (op >= 0.999) full++; else full = 0;
      if (full >= 3 || now() - watchT0 > ENTER_MAX) {
        watchEl = null; release(); dropTransition(my); return;
      }
      w.requestAnimationFrame(loop);
    })();
  }

  /** 层退场：底页先挂上过渡再退到 .98（产生 transitionrun），稍后放回 none（反向过渡） */
  function startLeave() {
    seq++;
    var my = seq;
    kill();
    watchEl = null;
    if (reduced()) { settle(); return; }
    if (!arm()) return;
    tHold = setTimeout(function () {
      if (my !== seq) return;
      release();
      dropTransition(my);
    }, LEAVE_HOLD);
  }

  // 六个整屏层都挂在 body 下。只在挂载、卸载和显隐变化后检查一帧，
  // 不监听层内的消息流、列表重绘或游戏动画。
  var pending = false;
  function schedule() {
    if (pending || doc.hidden) return;
    pending = true;
    w.requestAnimationFrame(tick);
  }
  var changes = new MutationObserver(schedule);
  function tick() {
    pending = false;
    if (!doc.hidden) {
      changes.disconnect();
      var i, el, vis, out, any = false;
      for (i = 0; i < N; i++) {
        el = els[i];
        if (!el || !el.isConnected) el = els[i] = doc.querySelector(LAYERS[i].sel);
        if (el) changes.observe(el, { attributes: true, attributeFilter: ['hidden', 'class'] });
        vis = !!el && !el.hidden;
        out = vis && el.classList.contains('out');
        if (vis) any = true;
        if (el && LAYERS[i].mout) {
          if (vis && out && prevVis[i] && !prevOut[i]) el.classList.add('m-out');
          else if (!out && el.classList.contains('m-out')) el.classList.remove('m-out');
        }
        if (inited) {
          if (vis && !out && (!prevVis[i] || prevOut[i])) startEnter(el);
          else if (vis && out && prevVis[i] && !prevOut[i]) startLeave();
        }
        prevVis[i] = vis; prevOut[i] = out;
      }
      inited = true;
      if (!any && wasAny && w.__flushData) {
        try { w.__flushData(); } catch (e) {}   /* 层开着期间记账的后台数据，层全收起后补画一次 */
      }
      wasAny = any;
    }
  }
  var mounts = new MutationObserver(schedule);
  mounts.observe(doc.body, { childList: true });
  doc.addEventListener('visibilitychange', schedule);
  tick();
})(window);
