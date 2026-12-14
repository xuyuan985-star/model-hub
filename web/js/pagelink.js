/* pagelink.js — 全站子页面衔接动效层（t41）
 * 只做一件纯 DOM 的事：榜单分段（[data-rm] / [data-oth]）被 app.js 用 innerHTML 整块换掉时，
 * 给旧内容补一个 120ms 的退场替身（.pl-ghost），让「新内容淡入 / 旧内容上移淡出」成为一次交叉过渡。
 * 进场全部交给 pagelink.css；这里不碰任何业务模块的内部变量、不改业务 DOM、不抛错、不阻塞业务。
 * 挂载：排在 motion.js 之前（lead 统一代挂）。
 * 语法：只用 var 与 function 写法，不引入新语法糖（目标 Chrome 91 WebView）。
 * 定时器：一律不用 320ms（t5 的 D8 只统计 320ms 的定时器，多一个就会串口径）。 */
(function (w) {
  'use strict';
  var doc = w.document;
  if (!doc || !doc.body) return;
  if (w.__pagelink) return;                 // 幂等：同一页面只装一次
  var api = w.__pagelink = { ready: false, ghosts: 0, skipped: 0, errors: 0 };
  var reduce = false;
  try { reduce = !!(w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { reduce = false; }
  var GHOST_MS = 200;                       // 替身兜底摘除（动画 120ms）
  var MAX_NODES = 900;                      // 克隆体积上限：超了静默跳过
  var MAX_KIDS = 15;                        // 每个容器最多带走 15 个可见子节点
  var pending = null;
  var alive = [];

  function countNodes(n) {
    var c = 1, ch = n.childNodes;
    for (var i = 0; i < ch.length; i++) {
      if (ch[i].nodeType === 1) c += countNodes(ch[i]);
      if (c > MAX_NODES) return c;
    }
    return c;
  }

  /* 只克隆落在 #page 可视矩形里的子节点；被跳过的前置节点用一个等高占位补回位置，
   * 这样滚动到一半切分段时，替身里露出来的仍是原来那一屏。 */
  function cloneVisible(el, pr, maxKids) {
    var c = el.cloneNode(false);
    var kids = el.children, n = 0, lead = 0, started = false;
    for (var i = 0; i < kids.length; i++) {
      var r = kids[i].getBoundingClientRect();
      var vis = !(r.bottom < pr.top || r.top > pr.bottom);
      if (!vis) { if (!started) lead += r.height; continue; }
      started = true;
      if (n >= maxKids) break;
      c.appendChild(kids[i].cloneNode(true));
      n++;
    }
    if (lead > 0) {
      var sp = doc.createElement('div');
      sp.style.height = Math.round(lead) + 'px';
      c.insertBefore(sp, c.firstChild);
    }
    return c;
  }

  /* 替身必须对业务与审计完全隐形：摘 id / href / data-* / on* / aria-* / role / tabindex，
   * 去掉 video / canvas / iframe，把可点元素换成同 class 的 div（尺寸不变，但不再是可点元素）。 */
  function scrub(root) {
    var all = root.querySelectorAll('*');
    for (var i = all.length - 1; i >= 0; i--) {
      var el = all[i], tag = el.tagName;
      if (tag === 'VIDEO' || tag === 'CANVAS' || tag === 'IFRAME' || tag === 'OBJECT' || tag === 'EMBED' || tag === 'AUDIO') {
        if (el.parentNode) el.parentNode.removeChild(el);
        continue;
      }
      if (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'SUMMARY') {
        var d = doc.createElement('div');
        d.className = el.className || '';
        while (el.firstChild) d.appendChild(el.firstChild);
        if (el.parentNode) el.parentNode.replaceChild(d, el);
        el = d;
      }
      var at = el.attributes;
      for (var k = at.length - 1; k >= 0; k--) {
        var name = at[k].name.toLowerCase();
        if (name === 'class' || name === 'style') continue;
        if (tag === 'IMG' && (name === 'src' || name === 'srcset')) continue;
        if (name === 'id' || name === 'href' || name === 'src' || name === 'srcset' || name === 'for' ||
            name === 'name' || name === 'tabindex' || name === 'role' || name === 'type' ||
            name === 'value' || name === 'checked' || name === 'disabled' || name === 'open' ||
            name.indexOf('data-') === 0 || name.indexOf('on') === 0 || name.indexOf('aria-') === 0) {
          el.removeAttribute(at[k].name);
        }
      }
    }
  }

  function mountGhost(box, rect) {
    if (!box || !rect || !doc.body) return null;
    if (!(rect.width > 2 && rect.height > 2)) return null;
    box.className = (box.className ? box.className + ' ' : '') + 'pl-ghost';
    box.setAttribute('aria-hidden', 'true');
    box.style.top = Math.round(rect.top) + 'px';
    box.style.left = Math.round(rect.left) + 'px';
    box.style.width = Math.round(rect.width) + 'px';
    box.style.height = Math.round(rect.height) + 'px';
    box.style.zIndex = '1';
    box.style.pointerEvents = 'none';
    box.style.overflow = 'hidden';
    var done = false;
    var kill = function () {
      if (done) return;
      done = true;
      try { if (box.parentNode) box.parentNode.removeChild(box); } catch (e) { /* 静默 */ }
      var k = alive.indexOf(box);
      if (k >= 0) alive.splice(k, 1);
    };
    box.addEventListener('animationend', function (ev) { if (ev && ev.target === box) kill(); });
    doc.body.appendChild(box);
    alive.push(box);
    w.setTimeout(kill, GHOST_MS);
    api.ghosts++;
    return box;
  }

  /* 榜单分段：.rk-tabs 之后的同级内容块（.list / .morewrap / .foot / .empty …）整块带走，
   * 外框裁到 #page 的可视矩形里，绝不压到底栏。 */
  function snapRank(page) {
    var tabs = page.querySelector('.rk-tabs');
    if (!tabs) return null;
    var pr = page.getBoundingClientRect();
    var sib = tabs.nextElementSibling, list = [];
    var top = Infinity, left = Infinity, right = -Infinity, bottom = -Infinity;
    while (sib) {
      if (sib.classList && !sib.classList.contains('seg-wrap')) {
        var r = sib.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          list.push(sib);
          if (r.top < top) top = r.top;
          if (r.left < left) left = r.left;
          if (r.right > right) right = r.right;
          if (r.bottom > bottom) bottom = r.bottom;
        }
      }
      sib = sib.nextElementSibling;
    }
    if (!list.length) return null;
    var vt = Math.max(top, pr.top), vb = Math.min(bottom, pr.bottom);
    if (!(vb - vt > 2)) return null;
    var box = doc.createElement('div');
    var inner = doc.createElement('div');
    for (var i = 0; i < list.length; i++) inner.appendChild(cloneVisible(list[i], pr, MAX_KIDS));
    inner.style.marginTop = Math.round(top - vt) + 'px';
    box.appendChild(inner);
    return { box: box, orig: list[0],
      rect: { top: vt, left: left, width: right - left, height: vb - vt } };
  }

  function flush() {
    var snap = pending;
    pending = null;
    if (!snap || reduce) return;
    try {
      var page = doc.getElementById('page');
      if (page && snap.orig && page.contains(snap.orig)) { api.skipped++; return; }   // 业务没换页：不补退场
      if (countNodes(snap.box) > MAX_NODES) { api.skipped++; return; }
      scrub(snap.box);
      mountGhost(snap.box, snap.rect);
    } catch (err) { api.errors++; }
  }

  /* 捕获阶段：先于业务 handler 拍下旧内容，业务把 innerHTML 换掉之后（下一帧）再挂替身 */
  function onClick(e) {
    if (reduce || pending) return;
    try {
      var t = e && e.target;
      if (!t || !t.closest) return;
      var page = doc.getElementById('page');
      if (!page || !page.contains(t)) return;
      var hit = t.closest('[data-rm],[data-oth]');
      if (!hit || !page.contains(hit)) return;
      var snap = snapRank(page);
      if (!snap) { api.skipped++; return; }
      pending = snap;
      if (w.requestAnimationFrame) w.requestAnimationFrame(flush); else w.setTimeout(flush, 0);
    } catch (err) { api.errors++; pending = null; }
  }

  try {
    doc.addEventListener('click', onClick, true);
    api.ready = true;
  } catch (e) { api.errors++; }
})(window);
