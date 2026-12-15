/* 同一节点只有一条过渡。Chrome 91 WebView，无截图、替身节点或延迟入场。 */
(function (w, doc) {
  'use strict';
  var active = new Map();
  var reduce = w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)');
  var ease = 'cubic-bezier(.2,.78,.22,1)';
  function quiet() { return doc.hidden || !!(reduce && reduce.matches); }
  function stop(el) {
    var job = active.get(el);
    if (!job) return;
    active.delete(el);
    job.anim.onfinish = null;
    job.anim.cancel();
  }
  function finish(el, job) {
    if (active.get(el) !== job) return;
    stop(el);
    if (job.done) job.done();
  }
  function play(el, frames, ms, done, panelExit) {
    if (!el) return;
    stop(el);
    if (quiet() || !el.animate || !el.isConnected) { if (done) done(); return; }
    var timing = {duration:ms, easing:ease};
    if (panelExit != null) {
      // Keep the last frame until the hide callback runs, even on busy WebViews.
      timing.fill = 'both';
      if (panelExit) timing.easing = 'cubic-bezier(.34,0,.5,1)';
    }
    var job = {anim:el.animate(frames, timing), done:done};
    active.set(el, job);
    job.anim.onfinish = function () { finish(el, job); };
    return job;
  }
  function settle() {
    active.forEach(function (job, el) {
      if (quiet() || !el.isConnected) finish(el, job);
    });
  }
  doc.addEventListener('visibilitychange', settle);
  if (reduce) reduce.addListener(settle);

  function enter(el, direction, local) {
    if (!el) return;
    var dist = local ? 10 : 18;
    var x = direction ? direction * dist : 0, y = direction ? 0 : 6;
    var start = {transform:'translate3d(' + x + 'px,' + y + 'px,0)'};
    var end = {transform:'none'};
    if (local) { start.opacity = .74; end.opacity = 1; }
    play(el, [start,end], local ? 170 : 225);
  }
  // 抽屉和子面板在中途折返时沿当前轨迹倒放。关闭完成后才卸下内容。
  function panel(el, open, kind, after, immediate) {
    if (!el) return;
    var cls = kind === 'page' ? 'show' : 'on';
    var job = active.get(el);
    if (el.hidden && !open) { if (after) after(); return; }
    if (open && !el.hidden && el.classList.contains(cls) && !job) return;
    if (open) el.hidden = false;
    el.classList.toggle(cls, open);
    var done = function () {
      if (!open) el.hidden = true;
      if (after) after();
    };
    if (immediate || quiet()) { stop(el); done(); return; }
    if (job && job.kind === kind) {
      if (job.open !== open) job.anim.reverse();
      job.open = open;
      job.done = done;
      return;
    }
    var drawer = kind === 'drawer' || kind === 'shade';
    var off = kind === 'drawer' ? {transform:'translate3d(-100%,0,0)'} :
      kind === 'sheet' ? {transform:'translate3d(0,32px,0)',opacity:0} :
      kind === 'page' ? {transform:'translate3d(22px,0,0)',opacity:0} : {opacity:0};
    var on = off.transform ? {transform:'none',opacity:1} : {opacity:1};
    var duration = drawer ? (open ? 248 : 182) : (open ? 210 : 162);
    job = play(el, open ? [off,on] : [on,off], duration, done, !open);
    if (job) { job.kind = kind; job.open = open; }
  }
  w.PageMotion = {enter:enter, stop:stop, panel:panel, quiet:quiet,
    running:function(el){return active.has(el);},
    reveal:function (page) {
      if (!active.has(page)) play(page,[{transform:'scale(.986)'},{transform:'none'}],190);
    }};
})(window,document);
