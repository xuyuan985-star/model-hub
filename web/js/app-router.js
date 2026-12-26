/* app-router.js — 统一二级页路由：screen 容器、统一返回页头、真实来处回退、无来源兜底 mine。ES5，Chrome 91。 */
(function (w) {
  'use strict';
  var doc = w.document;
  var registry = {};
  var stack = [];
  var workshopOrigin = null;
  var originExplicit = false;
  var seq = 0;
  var ctx = { go: null, getTab: null, openChat: null, isChatOpen: null };

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  var BACK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';

  function baseTabFromDom() {
    var on = doc.querySelector('#tabs button.on') || doc.querySelector('#tabs button[aria-current="page"]');
    var t = on ? on.getAttribute('data-tab') : 'rank';
    if (!t || t === 'chat' || t === 'workshop' || t === 'storage' || t === 'update' || t === 'aasrc' || t === 'thanks') return 'mine';
    return t;
  }
  function chatOpen() {
    if (ctx.isChatOpen) { try { return !!ctx.isChatOpen(); } catch (e) {} }
    return !!(doc.body && doc.body.classList.contains('ch-open'));
  }
  function currentPlace() {
    var t = ctx.getTab ? ctx.getTab() : baseTabFromDom();
    if (!t || t === 'workshop' || t === 'storage' || t === 'update' || t === 'aasrc' || t === 'thanks') {
      t = baseTabFromDom();
    }
    if (t === 'chat') t = 'mine';
    return { tab: t || 'rank', chat: chatOpen() };
  }
  function goBase(tab) {
    if (ctx.go) ctx.go(tab);
  }
  function openChatOverlay() {
    if (ctx.openChat) { ctx.openChat(); return; }
    if (w.Chat && w.Chat.open) w.Chat.open();
  }
  function routeToPlace(place) {
    if (!place) place = { tab: 'mine', chat: false };
    var cur = ctx.getTab ? ctx.getTab() : baseTabFromDom();
    if (place.chat) {
      if (chatOpen()) return;
      var wantTab = place.tab || 'mine';
      if (wantTab === 'workshop' || wantTab === 'chat') wantTab = 'rank';
      if (cur !== wantTab) goBase(wantTab);
      openChatOverlay();
      return;
    }
    var tab = place.tab || 'mine';
    if (tab === 'workshop' || tab === 'chat') tab = 'mine';
    if (cur !== tab || cur === 'workshop') goBase(tab);
  }

  function bind(c) {
    for (var k in c) {
      if (Object.prototype.hasOwnProperty.call(c, k) && c[k]) ctx[k] = c[k];
    }
  }

  function register(name, def) {
    if (!name || !def || typeof def.render !== 'function') throw new Error('AppRouter.register 需要名称与 render');
    registry[name] = def;
  }

  function top() { return stack.length ? stack[stack.length - 1] : null; }
  function current() { return top(); }
  function isOpen(name) {
    if (!name) return stack.length > 0;
    for (var i = 0; i < stack.length; i++) if (stack[i].name === name) return true;
    return false;
  }

  function makeApi(entry) {
    return {
      close: function (reason) { return closeEntry(entry, reason || 'api'); },
      back: function () { return back(); },
      open: function (name, params) { return open(name, params); },
      closeAll: function () { return closeAll(); },
      setTitle: function (t) {
        entry.title = t;
        var h = entry.el.querySelector('.ld-screen-title');
        if (h) h.textContent = t;
      },
      setSide: function (html) {
        var s = entry.el.querySelector('.ld-screen-side');
        if (s) s.innerHTML = html || '';
      },
      body: entry.body,
      el: entry.el,
      confirm: function (opts) { return w.LayerStack.confirm(opts); },
      sheet: function (opts) { return w.LayerStack.sheet(opts); },
      modal: function (opts) { return w.LayerStack.modal(opts); }
    };
  }

  function open(name, params) {
    var def = registry[name];
    if (!def) return null;
    var opts = params || {};
    if (stack.length && top().name === name && !opts.force) {
      var cur = top();
      cur.params = opts;
      try { def.render(cur.body, opts, cur.api); } catch (e0) {}
      return cur;
    }
    var origin = stack.length ? stack[0].origin : currentPlace();
    var title = typeof def.title === 'function' ? def.title(opts) : (def.title || '');
    var el = doc.createElement('section');
    el.className = 'ld-router-screen' + (opts.sub || stack.length ? ' ld-screen-sub' : '');
    el.setAttribute('data-router-name', name);
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', title || name);
    el.innerHTML = '<header class="ld-screen-hd">' +
      '<button type="button" class="ld-screen-back" data-router-back aria-label="返回">' + BACK_SVG + '</button>' +
      '<h2 class="ld-screen-title">' + esc(title) + '</h2>' +
      '<div class="ld-screen-side"></div></header>' +
      '<div class="ld-screen-bd"></div>';
    doc.body.appendChild(el);
    var body = el.querySelector('.ld-screen-bd');
    var entry = {
      id: ++seq, name: name, def: def, el: el, body: body,
      title: title, params: opts, origin: origin, closed: false, api: null
    };
    entry.api = makeApi(entry);
    el.querySelector('[data-router-back]').onclick = function () { back(); };
    stack.push(entry);
    if (w.LayerStack && w.LayerStack.trackScreen) w.LayerStack.trackScreen('.ld-router-screen');
    try {
      def.render(body, opts, entry.api);
    } catch (err) {
      if (w.console && console.error) console.error('AppRouter render error', name, err);
      body.innerHTML = '<div class="ld-router-err">页面加载失败，请返回重试。</div>';
    }
    return entry;
  }

  function closeEntry(entry, reason) {
    var idx = stack.indexOf(entry);
    if (idx < 0) return false;
    while (stack.length > idx) {
      var e0 = stack.pop();
      e0.closed = true;
      if (e0.def && typeof e0.def.onClose === 'function') {
        try { e0.def.onClose(reason || 'close', e0); } catch (e1) {}
      }
      if (e0.el && e0.el.parentNode) e0.el.parentNode.removeChild(e0.el);
    }
    return true;
  }

  function back() {
    if (!stack.length) return false;
    var entry = top();
    if (entry.def && typeof entry.def.onBack === 'function') {
      try { if (entry.def.onBack(entry) === true) return true; } catch (e0) {}
    }
    var origin = entry.origin;
    closeEntry(entry, 'back');
    if (!stack.length) routeToPlace(origin);
    return true;
  }

  function closeAll() {
    if (!stack.length) return false;
    while (stack.length) {
      var e0 = stack.pop();
      e0.closed = true;
      if (e0.def && typeof e0.def.onClose === 'function') {
        try { e0.def.onClose('closeAll', e0); } catch (e1) {}
      }
      if (e0.el && e0.el.parentNode) e0.el.parentNode.removeChild(e0.el);
    }
    return true;
  }

  function isTopScreen() {
    var t = top();
    if (!t || !t.el || t.el.hidden) return false;
    var myZ = parseInt(t.el.style.zIndex || '20', 10) || 20;
    var sels = ['.ch', '.pa', '.llm', '.duel', '#tycoonLayer', '#accessGuide', '.registration-page', '#cardBackup', '.vw', '.ch-side', '.ch-page', '.ch-sub', '.ch-pop'];
    for (var i = 0; i < sels.length; i++) {
      var nodes = doc.querySelectorAll(sels[i]);
      for (var j = 0; j < nodes.length; j++) {
        var n = nodes[j];
        if (n.hidden || (n.style && n.style.display === 'none')) continue;
        if (!n.getClientRects || !n.getClientRects().length) continue;
        if (t.el.contains(n)) continue;
        var z = parseInt(n.style.zIndex || '', 10);
        if (isNaN(z)) z = parseInt(w.getComputedStyle(n).zIndex || '0', 10) || 0;
        if (z > myZ) return false;
      }
    }
    return true;
  }

  function setWorkshopOrigin(place) {
    if (!place) { workshopOrigin = { tab: 'mine', chat: false }; return; }
    if (typeof place === 'string') { workshopOrigin = { tab: place, chat: false }; return; }
    workshopOrigin = { tab: place.tab || 'mine', chat: !!place.chat };
    if (workshopOrigin.tab === 'workshop' || workshopOrigin.tab === 'chat') workshopOrigin.tab = 'mine';
  }

  function openWorkshop(place) {
    if (place) setWorkshopOrigin(place);
    else setWorkshopOrigin(currentPlace());
    originExplicit = true;
    try { goBase('workshop'); } finally { originExplicit = false; }
  }

  function noteGo(tab, prevPlace) {
    if (tab === 'workshop' && !originExplicit) setWorkshopOrigin(prevPlace || currentPlace());
  }

  function backFromWorkshop() {
    var origin = workshopOrigin || { tab: 'mine', chat: false };
    workshopOrigin = null;
    routeToPlace(origin);
    return true;
  }

  if (w.BackDispatcher) {
    w.BackDispatcher.register('app-router', function () {
      if (!stack.length || !isTopScreen()) return false;
      return back();
    }, 1200);
  }
  doc.addEventListener('keydown', function (e) {
    if (e.defaultPrevented || (e.key !== 'Escape' && e.keyCode !== 27)) return;
    if (w.LayerStack && w.LayerStack.count && w.LayerStack.count() > 0) return;
    if (!stack.length || !isTopScreen()) return;
    if (back()) { e.preventDefault(); e.stopPropagation(); }
  });

  w.AppRouter = {
    bind: bind,
    register: register,
    open: open,
    back: back,
    closeAll: closeAll,
    closeTop: function () { return back(); },
    current: current,
    isOpen: isOpen,
    stackLength: function () { return stack.length; },
    currentPlace: currentPlace,
    noteGo: noteGo,
    setWorkshopOrigin: setWorkshopOrigin,
    getWorkshopOrigin: function () { return workshopOrigin; },
    openWorkshop: openWorkshop,
    backFromWorkshop: backFromWorkshop,
    backIcon: BACK_SVG
  };
})(window);
