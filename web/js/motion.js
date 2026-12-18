/* 整屏层只观察挂载及显隐。切换同级标签和嵌套弹层时，底页保持不动。 */
(function (w, doc) {
  'use strict';
  var selectors = ['.ch','.vw','.duel','#tycoonLayer','.pa','.llm','#fishGame'];
  var layers = [], pending = false, covered = false, wasAny = false;
  var changes = new MutationObserver(schedule);
  function schedule() {
    if (pending || doc.hidden) return;
    pending = true;
    w.requestAnimationFrame(tick);
  }
  function tick() {
    pending = false;
    if (doc.hidden) return;
    changes.disconnect();
    var any = false, above = false, leaving = false;
    selectors.forEach(function (sel, i) {
      var el = layers[i];
      if (!el || !el.isConnected) el = layers[i] = doc.querySelector(sel);
      if (!el) return;
      changes.observe(el,{attributes:true,attributeFilter:['hidden','class']});
      var out = !el.hidden && el.classList.contains('out');
      if (sel === '#tycoonLayer') el.classList.toggle('m-out', out);
      if (el.hidden) return;
      any = true;
      if (sel === '.ch') return;
      if (out) leaving = true;
      else above = true;
    });
    if (covered && !above && leaving && !doc.body.classList.contains('ch-open')) {
      w.PageMotion.reveal(doc.getElementById('page'));
    }
    covered = above;
    if (wasAny && !any && w.__flushData) w.__flushData();
    wasAny = any;
  }
  new MutationObserver(schedule).observe(doc.body,{childList:true});
  doc.addEventListener('visibilitychange',schedule);
  tick();
})(window,document);
