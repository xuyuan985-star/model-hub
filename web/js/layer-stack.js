/* layer-stack.js — BackDispatcher + 统一弹层栈 LayerStack（Chrome 91 兼容，纯 ES5） */
(function (w, d) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function isFn(f) { return typeof f === 'function'; }

  // ---------------- BackDispatcher ----------------
  var handlers = [];
  var hSeq = 0;
  var dispatcher = {
    register: function (name, fn, priority) {
      if (!isFn(fn)) throw new Error('BackDispatcher.register needs function');
      var h = { id: ++hSeq, name: String(name || 'h' + hSeq), fn: fn, pr: typeof priority === 'number' ? priority : 100, active: true };
      handlers.push(h);
      return function () {
        if (!h.active) return;
        h.active = false;
        var i = handlers.indexOf(h);
        if (i >= 0) handlers.splice(i, 1);
      };
    },
    back: function () {
      var list = handlers.slice();
      list.sort(function (a, b) { return b.pr - a.pr || b.id - a.id; });
      for (var i = 0; i < list.length; i++) {
        var h = list[i];
        if (!h.active || handlers.indexOf(h) < 0) continue;
        var r = false;
        try { r = h.fn(); } catch (e) { r = false; }
        if (r) return true;
      }
      return false;
    },
    list: function () {
      return handlers.slice().sort(function (a, b) { return b.pr - a.pr || b.id - a.id; })
        .map(function (h) { return { name: h.name, priority: h.pr }; });
    }
  };
  w.BackDispatcher = dispatcher;
  w.__onBack = function () { return dispatcher.back(); };

  // ---------------- LayerStack ----------------
  var BASE_Z = 34;       // 屏幕层 20–33 与浮动层 34 之上
  var MASK_MIN = 36;
  var entries = [];
  var closingEntries = [];
  var listeners = [];
  var idSeq = 0;
  var host = null;
  var ariaSaved = [];
  var screenSels = [];
  var screenSeq = 0;
  var screenTimer = null;
  var lastFocusEl = null;

  function ensureHost() {
    if (host && host.parentNode) return host;
    host = d.getElementById('layerHost');
    if (!host) {
      host = d.createElement('div');
      host.id = 'layerHost';
      d.body.appendChild(host);
    }
    return host;
  }
  function promote(el) {
    if (!el) return;
    el.style.willChange = 'transform,opacity';
    clearTimeout(el._ldWcT);
    el._ldWcT = setTimeout(function () { el.style.willChange = ''; }, 400);
  }
  function focusables(root) {
    if (!root) return [];
    var list = root.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])');
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el.getClientRects && el.getClientRects().length > 0) out.push(el);
    }
    return out;
  }
  function focusInto(entry) {
    if (!entry || entry.external || !entry.shell) return;
    try {
      var f = focusables(entry.shell);
      var target = null;
      var pref = entry.shell.querySelectorAll('.lopt.on, .ld-ok, [autofocus]');
      for (var i = 0; i < pref.length; i++) {
        if (pref[i].getClientRects().length > 0 && !pref[i].disabled) { target = pref[i]; break; }
      }
      if (!target) target = f[0] || entry.shell;
      if (target === entry.shell && !entry.shell.hasAttribute('tabindex')) entry.shell.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    } catch (e) {}
  }
  function topTrapEntry() {
    for (var i = entries.length - 1; i >= 0; i--) {
      if (!entries[i].closing) return entries[i].external ? null : entries[i];
    }
    return null;
  }
  function topActive() {
    for (var i = entries.length - 1; i >= 0; i--) {
      if (!entries[i].closing) return entries[i];
    }
    return null;
  }

  function applyIsolation() {
    var i, el;
    for (i = 0; i < ariaSaved.length; i++) {
      el = ariaSaved[i].el;
      if (!el || !el.parentNode) continue;
      if (ariaSaved[i].prev == null) el.removeAttribute('aria-hidden');
      else el.setAttribute('aria-hidden', ariaSaved[i].prev);
    }
    ariaSaved = [];
    var trap = topTrapEntry();
    document.body.classList.toggle('ld-open', !!trap);
    if (!trap) return;
    trap.shell.removeAttribute('aria-hidden');
    var kids = d.body.children;
    for (i = 0; i < kids.length; i++) {
      el = kids[i];
      if (el === host || el === trap.shell || el === trap.mask || (trap.shell && el.contains && el.contains(trap.shell))) continue;
      var tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK') continue;
      if (el.id === 'toast' || el.id === 'modStyle') continue;
      if (el.hidden) continue;
      ariaSaved.push({ el: el, prev: el.getAttribute('aria-hidden') });
      el.setAttribute('aria-hidden', 'true');
    }
  }

  function relayout() {
    var baseZ = 19;
    var vwEl = d.querySelector('.vw');
    if (vwEl && !vwEl.hidden && vwEl.style.zIndex) {
      var vz = parseInt(vwEl.style.zIndex, 10);
      if (!isNaN(vz)) baseZ = Math.max(baseZ, vz + 1);
    }
    var topZ = baseZ;
    var topConfirm = null;
    var i, e;
    for (i = 0; i < entries.length; i++) {
      e = entries[i];
      if (e.closing) continue;
      var pref = e.external ? 49 : (e.kind === 'modal' ? 49 : 39);
      var m = Math.max(pref, topZ + 1);
      var s = m + 1;
      if (e.mask) e.mask.style.zIndex = String(m);
      e.shell.style.zIndex = String(s);
      e.mz = m;
      e.sz = s;
      topZ = s;
      if (e.opts && e.opts.okId) topConfirm = e;
    }
    for (i = 0; i < entries.length; i++) {
      e = entries[i];
      if (e.closing || !e.opts || !e.opts.okId) continue;
      var okB = e.shell.querySelector('.ld-ok');
      var noB = e.shell.querySelector('.ld-cancel');
      if (okB) okB.id = (e === topConfirm) ? e.opts.okId : '';
      if (noB && e.opts.cancelId) noB.id = (e === topConfirm) ? e.opts.cancelId : '';
    }
    applyIsolation();
  }

  function getState() {
    var active = [];
    for (var i = 0; i < entries.length; i++) if (!entries[i].closing) active.push(entries[i]);
    var top = topActive();
    return {
      depth: active.length,
      top: top ? { id: top.id, kind: top.kind, external: !!top.external } : null,
      canBack: active.length > 0
    };
  }
  function emitChange() {
    relayout();
    var st = getState();
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](st); } catch (e) {}
    }
  }

  function finishClose(entry) {
    if (entry._finished) return;
    entry._finished = true;
    if (entry._timer) { clearTimeout(entry._timer); entry._timer = null; }
    if (entry._animEnd && entry.shell) { entry.shell.removeEventListener('animationend', entry._animEnd); entry._animEnd = null; }
    var ci = closingEntries.indexOf(entry);
    if (ci >= 0) closingEntries.splice(ci, 1);
    if (!entry.external) {
      if (entry.legacy) {
        entry.shell.hidden = true;
        entry.shell.classList.remove('out');
        entry.shell.style.animation = '';
        entry.shell.style.pointerEvents = '';
        entry.shell.onclick = null;
        entry.shell.innerHTML = '';
        if (entry.mask) {
          entry.mask.onclick = null;
          entry.mask.hidden = true;
          entry.mask.classList.remove('out');
          entry.mask.style.pointerEvents = '';
        }
      } else {
        if (entry.shell.parentNode) entry.shell.parentNode.removeChild(entry.shell);
        if (entry.mask && entry.mask.parentNode) entry.mask.parentNode.removeChild(entry.mask);
      }
    }
    if (isFn(entry.opts.onClosed)) {
      try { entry.opts.onClosed(entry._reason || 'api'); } catch (e) {}
    }
    if (isFn(entry.opts.onClose)) {
      try { entry.opts.onClose(entry._reason || 'api'); } catch (e) {}
    }
    if (isFn(entry.opts.onDestroy)) {
      try { entry.opts.onDestroy(entry._reason || 'api'); } catch (e) {}
    }
    var nextTrap = topTrapEntry();
    if (nextTrap) focusInto(nextTrap);
    else if (entry.prevFocus && entry.prevFocus !== entry.shell && d.contains(entry.prevFocus)) {
      try { entry.prevFocus.focus({ preventScroll: true }); } catch (e) {}
    }
    emitChange();
  }

  function closeEntry(entry, opts) {
    if (!entry) return false;
    if (entry.__ldEntry) entry = entry.__ldEntry;
    if (entry.handle && entry.handle.__ldEntry) entry = entry.handle.__ldEntry;
    opts = opts || {};
    if (entry.external) return detachExternal(entry.extKey || entry.id);
    var liveIdx = entries.indexOf(entry);
    if (liveIdx < 0 || entry.closing) return false;
    entries.splice(liveIdx, 1);
    entry.closing = true;
    entry._reason = opts.reason || 'api';
    closingEntries.push(entry);

    entry.shell.classList.add('out');
    if (entry.mask) entry.mask.classList.add('out');

    var r = entry._reason;
    var fireCancel = !opts.silent && isFn(entry.opts.onCancel) &&
      (r === 'mask' || r === 'back' || r === 'esc' || r === 'cancel');
    if (fireCancel) {
      try { entry.opts.onCancel(r); } catch (e) {}
    }

    // 恢复下层被记住的滚动位置与焦点
    var under = topTrapEntry();
    if (under) {
      if (under._savedScroll != null) {
        var target = under.body || under.shell;
        under.shell.scrollTop = under._savedScroll;
        target.scrollTop = under._savedScroll;
      }
    }

    emitChange();

    var dur = opts.immediate ? 0 : (entry.kind === 'modal' ? 160 : 180);
    if (dur <= 0) { finishClose(entry); return true; }
    if (!opts.immediate) {
      entry._animEnd = function (ev) {
        if (ev && ev.target !== entry.shell) return;
        finishClose(entry);
      };
      entry.shell.addEventListener('animationend', entry._animEnd);
    }
    entry._timer = setTimeout(function () { finishClose(entry); }, dur);
    return true;
  }

  function findEntry(arg) {
    if (!arg) return null;
    if (arg.__ldEntry) return arg.__ldEntry;
    for (var i = 0; i < entries.length; i++) {
      if (entries[i] === arg || entries[i].id === arg || entries[i].handle === arg) return entries[i];
    }
    return null;
  }

  function pushEntry(entry) {
    var top = topActive();
    if (top && !top.external && !entry.external) {
      top._savedScroll = top.shell.scrollTop;
      if (top.body) top._savedScroll = Math.max(top._savedScroll, top.body.scrollTop);
    }
    entry.id = entry.id || ('ld' + (++idSeq));
    if (!entry.external) entry.prevFocus = d.activeElement || lastFocusEl;
    entries.push(entry);
    ensureHost();
    emitChange();
    if (!entry.external) focusInto(entry);
  }

  function makeCommonEntry(kind, opts, legacy) {
    return {
      kind: kind,
      opts: opts || {},
      legacy: !!legacy,
      external: false,
      closing: false,
      shell: null,
      mask: null,
      body: null,
      prevFocus: null
    };
  }

  function buildLegacy(entry, html, cls, onMount) {
    var sId = entry.kind === 'sheet' ? 'sheet' : 'dlg';
    var mId = entry.kind === 'sheet' ? 'sheetMask' : 'dlgMask';
    var s = d.getElementById(sId), m = d.getElementById(mId);
    var pend = closingEntries.slice();
    for (var pi = 0; pi < pend.length; pi++) if (pend[pi].shell === s) finishClose(pend[pi]);
    var live = entries.slice();
    for (var li = 0; li < live.length; li++) if (live[li].legacy && live[li].shell === s) closeEntry(live[li], { immediate: true, silent: true });
    s.onclick = null;
    s.className = cls || '';
    s.innerHTML = html || '';
    s.classList.remove('out');
    m.classList.remove('out');
    s.style.pointerEvents = '';
    m.style.pointerEvents = '';
    s.hidden = false;
    m.hidden = false;
    s.scrollTop = 0;
    promote(s);
    entry.shell = s;
    entry.mask = m;
    entry.body = s;
    m.onclick = function () { requestDismiss(entry, 'mask'); };
    pushEntry(entry);
    if (onMount) onMount(s, entry.handle);
    if (w.SelectUpgrade) w.SelectUpgrade.upgrade(s);
  }

  function buildDynamic(entry, html, node, cls, onMount) {
    var opts = entry.opts;
    var m = d.createElement('div');
    m.className = 'ld-mask';
    var s = d.createElement('div');
    s.className = (entry.kind === 'sheet' ? 'ld-sheet' : 'ld-modal') +
      (entry.kind === 'sheet' && (opts.detent === 'full' || opts.full) ? ' ld-sheet--full' : '') +
      (cls ? ' ' + cls : '');
    s.setAttribute('role', 'dialog');
    s.setAttribute('aria-modal', 'true');
    s.setAttribute('tabindex', '-1');

    var headHtml = '';
    if (entry.kind === 'sheet') headHtml += '<div class="ld-grip" aria-hidden="true"></div>';
    if (opts.title || opts.closable === true) {
      headHtml += '<div class="ld-head"><div class="ld-title">' + esc(opts.title || '') + '</div>' +
        (opts.closable !== false ? '<button type="button" class="ld-close" aria-label="关闭">×</button>' : '') + '</div>';
    }
    s.innerHTML = headHtml + '<div class="ld-body"></div>';
    var bodyEl = s.querySelector('.ld-body');
    if (html != null) bodyEl.innerHTML = html;
    else if (node) bodyEl.appendChild(node);
    if (opts.footer != null) {
      var foot = d.createElement('div');
      foot.className = 'ld-foot';
      if (typeof opts.footer === 'string') foot.innerHTML = opts.footer;
      else foot.appendChild(opts.footer);
      s.appendChild(foot);
    }
    ensureHost();
    host.appendChild(m);
    host.appendChild(s);
    entry.shell = s;
    entry.mask = m;
    entry.body = bodyEl;
    var cBtn = s.querySelector('.ld-close');
    if (cBtn) cBtn.addEventListener('click', function () { requestDismiss(entry, 'cancel'); });
    if (opts.maskClosable !== false) {
      m.addEventListener('click', function () { requestDismiss(entry, 'mask'); });
    }
    pushEntry(entry);
    if (onMount) onMount(s, entry.handle);
    if (w.SelectUpgrade) w.SelectUpgrade.upgrade(s);
  }

  function requestDismiss(entry, reason) {
    if (!entry || entry.closing) return false;
    if (!entry.external && (reason === 'back' || reason === 'esc') && isFn(entry.opts.onBack)) {
      try {
        if (entry.opts.onBack() === false) return true;
      } catch (e) {}
    }
    if (entry.external) {
      if (isFn(entry.externalOpts && entry.externalOpts.onBack)) {
        return entry.externalOpts.onBack() !== false;
      }
      layerStack.detachExternal(entry.id);
      return true;
    }
    return closeEntry(entry, { reason: reason });
  }

  function makeHandle(entry) {
    var h = {
      id: entry.id,
      close: function (o) {
        o = o || {};
        if (o.reason == null) o.reason = 'api';
        return closeEntry(entry, o);
      },
      isOpen: function () { return !entry.closing; }
    };
    h.__ldEntry = entry;
    try {
      Object.defineProperty(h, 'el', { configurable: true, get: function () { return entry.shell; } });
      Object.defineProperty(h, 'body', { configurable: true, get: function () { return entry.body; } });
    } catch (e) { h.el = entry.shell; h.body = entry.body; }
    entry.handle = h;
    entry.id = h.id;
    return h;
  }

  function sheet(opts) {
    opts = opts || {};
    var entry = makeCommonEntry('sheet', opts, !!opts.legacy);
    entry.id = 'ld' + (++idSeq);
    var handle = makeHandle(entry);
    if (opts.legacy) buildLegacy(entry, opts.html, opts.cls, opts.onMount);
    else buildDynamic(entry, opts.html != null ? opts.html : '', opts.node || null, opts.cls, opts.onMount);
    return handle;
  }

  function modal(opts) {
    opts = opts || {};
    var entry = makeCommonEntry('modal', opts, !!opts.legacy);
    entry.id = 'ld' + (++idSeq);
    var handle = makeHandle(entry);
    if (opts.legacy) buildLegacy(entry, opts.html, opts.cls, opts.onMount);
    else buildDynamic(entry, opts.html != null ? opts.html : '', opts.node || null, opts.cls, opts.onMount);
    return handle;
  }

  function confirm(opts) {
    opts = opts || {};
    var title = opts.title || '';
    var text = opts.text != null ? opts.text : (opts.detail != null ? opts.detail : '');
    var okText = opts.okText || opts.action || '确定';
    var cancelText = opts.cancelText || '取消';
    var okId = opts.okId || 'ldOk';
    var cancelId = opts.cancelId || 'ldCancel';
    var needCheck = !!opts.requireCheck;
    var checkLabel = opts.checkLabel || '我已确认';
    var dangerCls = (opts.tone === 'danger' || opts.danger) ? ' ld-ok-danger' : '';
    var html = (title ? '<h3>' + esc(title) + '</h3>' : '') +
      (text ? '<p class="dsub">' + esc(text) + '</p>' : '') +
      (needCheck ? '<label class="ld-check"><input type="checkbox" class="ld-check-input"><span>' + esc(checkLabel) + '</span></label>' : '') +
      '<div class="dbtns"><button type="button" class="btn ld-cancel" id="' + esc(cancelId) + '">' + esc(cancelText) + '</button>' +
      '<button type="button" class="btn main ld-ok' + dangerCls + '"' + (needCheck ? ' disabled' : '') + ' id="' + esc(okId) + '">' + esc(okText) + '</button></div>';
    var resolvePromise = null;
    var promise = new Promise(function (res) { resolvePromise = res; });
    var settled = false;
    function settle(ok) {
      if (settled) return;
      settled = true;
      resolvePromise(ok);
    }
    var userOpts = {
      legacy: !!opts.legacy,
      cls: opts.cls || '',
      okId: okId,
      cancelId: cancelId,
      onCancel: function (reason) {
        if (isFn(opts.onCancel)) { try { opts.onCancel(reason); } catch (e) {} }
        settle(false);
      },
      onClosed: function (reason) {
        if (reason !== 'ok') settle(false);
        if (isFn(opts.onClosed)) { try { opts.onClosed(reason); } catch (e) {} }
      },
      onMount: function (shell, handle) {
        var entry = handle.__ldEntry;
        var okB = shell.querySelector('.ld-ok');
        var noB = shell.querySelector('.ld-cancel');
        var cb = shell.querySelector('.ld-check-input');
        if (cb && okB) cb.addEventListener('change', function () { okB.disabled = !cb.checked; });
        if (noB) noB.addEventListener('click', function () { closeEntry(entry, { reason: 'cancel' }); });
        if (okB) okB.addEventListener('click', function () {
          if (okB.disabled) return;
          okB.disabled = true;
          closeEntry(entry, { reason: 'ok' });
          // 同步立即执行调用方回调与 Promise 落定，不等退场动画
          settle(true);
          if (isFn(opts.onOk)) { try { opts.onOk(); } catch (e) {} }
        });
        if (isFn(opts.onMount)) opts.onMount(shell, handle);
      }
    };
    var h;
    if (opts.legacy === 'sheet') h = sheet(Object.assign({}, userOpts, { html: html, legacy: true }));
    else if (opts.legacy) h = modal(Object.assign({}, userOpts, { html: html, legacy: true }));
    else h = modal(Object.assign({}, userOpts, { html: html }));
    h.promise = promise;
    promise.close = h.close;
    promise.el = h.el;
    promise.body = h.body;
    return promise;
  }

  function normalizeItems(raw) {
    var list = Array.isArray(raw) ? raw : [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (it == null) continue;
      if (typeof it === 'string' || typeof it === 'number') out.push({ value: String(it), label: String(it) });
      else if (Array.isArray(it)) out.push({ value: it[0], label: it[1] != null ? String(it[1]) : String(it[0]), sub: it[2] || '', icon: it[3] || '', group: '' });
      else if (typeof it === 'object') {
        if (it.type === 'group' || (it.label != null && it.value == null && it.groupHeader)) {
          out.push({ header: String(it.label || it.title || '') });
        } else {
          out.push({
            value: it.value != null ? it.value : it.label,
            label: it.label != null ? String(it.label) : String(it.value),
            sub: it.sub || it.desc || it.description || '',
            keywords: it.keywords || '',
            literalLabel: !!it.literalLabel,
            literalSub: !!it.literalSub,
            icon: it.icon || '',
            badge: it.badge || '',
            group: it.group || '',
            disabled: !!it.disabled,
            disabledReason: it.disabledReason || ''
          });
        }
      }
    }
    return out;
  }

  var CHECK_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.4l3.1 3.1L13 4.8" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function picker(opts) {
    opts = opts || {};
    var items = normalizeItems(opts.items);
    var multi = !!opts.multi;
    var selected = [];
    if (multi) {
      var cur = Array.isArray(opts.value) ? opts.value : (opts.value != null ? [opts.value] : []);
      selected = cur.map(String);
    }
    var curStr = opts.value != null ? String(opts.value) : '';
    var showSearch = opts.search !== undefined ? !!opts.search : items.length >= 8;
    var groups = [];
    var simpleCount = 0, plain = true;
    for (var gi = 0; gi < items.length; gi++) {
      var git = items[gi];
      if (git.header) { plain = false; continue; }
      simpleCount++;
      if (git.group) { if (groups.indexOf(git.group) < 0) groups.push(git.group); plain = false; }
      if (git.sub || git.badge) plain = false;
    }
    var showGChips = groups.length >= 2 && opts.groupFilter !== false;
    var curGroup = '';

    function sealHtml(it) {
      var inner;
      if (it.icon && it.icon.charAt(0) === '<' && it.icon.indexOf('<img') !== 0) inner = it.icon;
      else if (it.icon && (it.icon.indexOf('assets/') === 0 || /^data:image\//.test(it.icon))) inner = '<img src="' + esc(it.icon) + '" alt="">';
      else inner = esc(it.icon || (it.label || String(it.value || '?')).trim().charAt(0) || '?');
      return '<span class="lopt-seal" aria-hidden="true">' + inner + '</span>';
    }
    function itemHtml(it, idx) {
      var vs = String(it.value);
      var on = multi ? selected.indexOf(vs) >= 0 : (vs === curStr);
      var subTxt = it.sub || '';
      if (it.disabled && it.disabledReason) subTxt = subTxt ? (subTxt + ' · ' + it.disabledReason) : it.disabledReason;
      var badge = it.badge ? '<em class="lopt-badge">' + esc(it.badge) + '</em>' : '';
      var extraAttrs = ' data-value="' + esc(vs) + '"';
      if (typeof opts.itemAttrs === 'function') {
        var am = opts.itemAttrs(it, idx);
        if (am) {
          for (var ak in am) {
            if (Object.prototype.hasOwnProperty.call(am, ak) && /^data-[a-z0-9-]+$/.test(ak) && am[ak] != null) {
              extraAttrs += ' ' + ak + '="' + esc(String(am[ak])) + '"';
            }
          }
        }
      }
      return '<button type="button" role="option" aria-selected="' + (on ? 'true' : 'false') + '" class="lopt' + (on ? ' on' : '') + '" data-idx="' + idx + '"' + extraAttrs + (it.disabled ? ' disabled aria-disabled="true"' : '') + '>' +
        sealHtml(it) +
        '<span class="lopt-main"><span class="lopt-label"' + (it.literalLabel ? ' data-no-i18n' : '') + '>' + esc(it.label) + '</span>' +
        (subTxt ? '<small class="lopt-sub"' + (it.literalSub ? ' data-no-i18n' : '') + '>' + esc(subTxt) + '</small>' : '') + '</span>' +
        badge +
        '<span class="lopt-check' + (on ? ' on' : '') + '" aria-hidden="true">' + (on ? CHECK_SVG : '') + '</span></button>';
    }
    function listHtml(filter, gFilter) {
      var q = (filter || '').toLowerCase();
      var html = '', lastGroup = null, hasLast = false, shown = 0;
      var singleGroup = !!gFilter;
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (it.header) {
          if (!q && !singleGroup) { html += '<p class="ld-group">' + esc(it.header) + '</p>'; hasLast = true; lastGroup = '\u0000h'; }
          continue;
        }
        if (singleGroup && (it.group || '') !== gFilter) continue;
        if (q) {
          var hay = (String(it.label) + ' ' + String(it.sub) + ' ' + String(it.value) + ' ' + String(it.group) + ' ' + (it.keywords || '')).toLowerCase();
          if (hay.indexOf(q) < 0) continue;
        }
        var g = it.group || '';
        if (!singleGroup) {
          if (!hasLast || g !== lastGroup) {
            if (g) html += '<p class="ld-group">' + esc(g) + '</p>';
            lastGroup = g;
            hasLast = true;
          }
        }
        html += itemHtml(it, i);
        shown++;
      }
      if (shown === 0) return '<div class="ld-empty">' + esc(opts.emptyText || '没有匹配的选项') + '</div>';
      return html;
    }
    function gchipsHtml(activeG) {
      if (!showGChips) return '';
      var out = '<div class="ld-gchips" role="group" aria-label="分组筛选"><button type="button" class="ld-gchip' + (!activeG ? ' on' : '') + '" data-g="">全部</button>';
      for (var i = 0; i < groups.length; i++) {
        out += '<button type="button" class="ld-gchip' + (activeG === groups[i] ? ' on' : '') + '" data-g="' + esc(groups[i]) + '">' + esc(groups[i]) + '</button>';
      }
      return out + '</div>';
    }
    var multiBtns = multi ? '<div class="dbtns ld-pick-btns"><button type="button" class="btn ld-cancel">' + esc(opts.cancelText || '取消') + '</button>' +
      '<button type="button" class="btn main ld-pick-ok">' + esc(opts.okText || '确定') + ' (<span class="ld-sel-count">' + selected.length + '</span>)</button></div>' : '';
    var customFoot = opts.footer != null ? opts.footer : (opts.footHTML || '');
    var fixedFooter = (typeof customFoot === 'string') ? customFoot : '';
    var footCombined = (fixedFooter || multiBtns) ? (fixedFooter + multiBtns) : undefined;
    var fullHtml = (showSearch ? '<input type="search" class="ld-search" placeholder="' + esc(opts.searchPlaceholder || '搜索') + '" autocomplete="off" aria-label="' + esc(opts.searchPlaceholder || '搜索选项') + '">' : '') +
      (showGChips || opts.dynamicItems ? '<div class="ld-gchips-slot">' + gchipsHtml('') + '</div>' : '') +
      '<div class="ld-list-wrap"><div class="ld-list" role="listbox">' + listHtml('', '') + '</div></div>';

    var simpleItems = simpleCount <= 5 && plain;
    var useSheet = opts.sheet === true || opts.detent === 'full' || (!opts.modal && opts.sheet !== false && !simpleItems);
    var lastPicked, pickedFlag = false;
    var resolveP = null;
    var p = new w.Promise(function (res) { resolveP = res; });

    function finishPick(entry, value) {
      lastPicked = value; pickedFlag = true;
      closeEntry(entry, { reason: 'pick' });
      if (isFn(opts.onPick) && !opts.deferOnPick) {
        try { opts.onPick(value); } catch (e) {}
      }
    }

    var baseOpts = {
      legacy: !!opts.legacy,
      title: opts.title || '',
      cls: opts.cls || '',
      detent: opts.detent,
      closable: opts.title ? opts.closable !== false : opts.closable === true,
      html: fullHtml,
      footer: footCombined,
      maskClosable: opts.maskClosable,
      onCancel: opts.onCancel,
      onClosed: function (reason) {
        if (pickedFlag && opts.deferOnPick && isFn(opts.onPick)) {
          try { opts.onPick(lastPicked); } catch (e) {}
        }
        resolveP(reason === 'pick' ? lastPicked : undefined);
        if (isFn(opts.onClosed)) { try { opts.onClosed(reason); } catch (e) {} }
      },
      onMount: function (shell, h) {
        var entry = h.__ldEntry;
        var listWrap = shell.querySelector('.ld-list');
        var searchEl = shell.querySelector('.ld-search');
        var gSlot = shell.querySelector('.ld-gchips-slot');
        var hlIdx = -1;
        function visibleBtns() {
          return Array.prototype.filter.call(listWrap.querySelectorAll('.lopt'), function (b) {
            return b.style.display !== 'none' && !b.disabled;
          });
        }
        function setHl(next) {
          var bs = listWrap.querySelectorAll('.lopt.hl');
          for (var i = 0; i < bs.length; i++) bs[i].classList.remove('hl');
          var vis = visibleBtns();
          if (!vis.length) { hlIdx = -1; return; }
          if (next < 0) next = vis.length - 1;
          if (next >= vis.length) next = 0;
          hlIdx = next;
          vis[hlIdx].classList.add('hl');
          if (vis[hlIdx].scrollIntoView) vis[hlIdx].scrollIntoView({ block: 'nearest' });
        }
        function refresh() {
          listWrap.innerHTML = listHtml(searchEl ? searchEl.value : '', curGroup);
          hlIdx = -1;
        }
        // A catalog may finish loading after the picker opens. Refresh only
        // the choices, retaining the query, filter, focus and the same sheet.
        if (opts.dynamicItems && !multi) h.setItems = function (next, value) {
          if (!h.isOpen() || !shell.isConnected) return;
          var keep = listWrap.closest('.ld-list-wrap');
          var top = keep ? keep.scrollTop : 0;
          var left = gSlot && gSlot.firstElementChild ? gSlot.firstElementChild.scrollLeft : 0;
          items = normalizeItems(next);
          groups = [];
          items.forEach(function (it) {
            if (it.group && groups.indexOf(it.group) < 0) groups.push(it.group);
          });
          showGChips = groups.length >= 2 && opts.groupFilter !== false;
          if (value != null) curStr = String(value);
          if (groups.indexOf(curGroup) < 0) curGroup = '';
          if (gSlot) {
            gSlot.innerHTML = gchipsHtml(curGroup);
            if (gSlot.firstElementChild) gSlot.firstElementChild.scrollLeft = left;
          }
          refresh();
          if (keep) keep.scrollTop = top;
        };
        if (searchEl) {
          searchEl.addEventListener('input', refresh);
          searchEl.addEventListener('keydown', function (e) {
            if (e.keyCode === 40 || e.key === 'ArrowDown') { e.preventDefault(); setHl(hlIdx + 1); }
            else if (e.keyCode === 38 || e.key === 'ArrowUp') { e.preventDefault(); setHl(hlIdx - 1); }
            else if (e.keyCode === 13 || e.key === 'Enter') {
              e.preventDefault();
              var vis = visibleBtns();
              var pickEl = hlIdx >= 0 && vis[hlIdx] ? vis[hlIdx] : vis[0];
              if (pickEl) pickEl.click();
            }
          });
        }
        if (gSlot) gSlot.addEventListener('click', function (e) {
          var gb = e.target.closest ? e.target.closest('.ld-gchip') : null;
          if (!gb) return;
          curGroup = gb.getAttribute('data-g') || '';
          var left = gb.parentElement.scrollLeft;
          gSlot.innerHTML = gchipsHtml(curGroup);
          if (gSlot.firstElementChild) gSlot.firstElementChild.scrollLeft = left;
          refresh();
        });
        shell.addEventListener('keydown', function (e) {
          if (e.target === searchEl || e.keyCode === 27) return;
          if (e.keyCode === 40 || e.key === 'ArrowDown') { e.preventDefault(); setHl(hlIdx + 1); }
          else if (e.keyCode === 38 || e.key === 'ArrowUp') { e.preventDefault(); setHl(hlIdx - 1); }
          else if (e.keyCode === 13 || e.key === 'Enter') {
            var vis = visibleBtns();
            if (hlIdx >= 0 && vis[hlIdx]) { e.preventDefault(); vis[hlIdx].click(); }
          }
        });
        listWrap.addEventListener('click', function (e) {
          var b = e.target.closest ? e.target.closest('.lopt') : null;
          if (!b || b.disabled) return;
          var idx = Number(b.getAttribute('data-idx'));
          var it = items[idx];
          if (!it) return;
          var vs = String(it.value);
          if (multi) {
            var p0 = selected.indexOf(vs);
            if (p0 >= 0) selected.splice(p0, 1); else selected.push(vs);
            b.classList.toggle('on', p0 < 0);
            b.setAttribute('aria-selected', p0 < 0 ? 'true' : 'false');
            var ck = b.querySelector('.lopt-check');
            if (ck) { ck.classList.toggle('on', p0 < 0); ck.innerHTML = p0 < 0 ? CHECK_SVG : ''; }
            var cnt = shell.querySelector('.ld-sel-count');
            if (cnt) cnt.textContent = String(selected.length);
          } else {
            curStr = vs;
            finishPick(entry, it.value);
          }
        });
        var cancelB = shell.querySelector('.ld-cancel');
        if (cancelB) cancelB.addEventListener('click', function () { closeEntry(entry, { reason: 'cancel' }); });
        var okB = shell.querySelector('.ld-pick-ok');
        if (okB) okB.addEventListener('click', function () {
          var vals = selected.map(function (sv) {
            for (var k = 0; k < items.length; k++) if (!items[k].header && String(items[k].value) === sv) return items[k].value;
            return sv;
          });
          finishPick(entry, vals);
        });
        if (isFn(opts.onMount)) opts.onMount(shell, h);
      }
    };
    var handle;
    if (opts.legacy) {
      baseOpts.html = fullHtml + fixedFooter + multiBtns;
      baseOpts.footer = undefined;
      handle = modal(baseOpts);
    } else if (useSheet) {
      handle = sheet(baseOpts);
    } else {
      handle = modal(baseOpts);
    }
    handle.promise = p;
    return handle;
  }

  function back() {
    var top = topActive();
    if (!top) return false;
    return requestDismiss(top, 'back');
  }

  function closeAll(opts) {
    opts = opts || {};
    var copy = entries.slice();
    for (var i = 0; i < copy.length; i++) {
      if (opts.keepScreen && copy[i].kind === 'screen') continue;
      closeEntry(copy[i], { reason: opts.reason || 'api', immediate: !!opts.immediate, silent: !!opts.silent });
    }
    var pend = closingEntries.slice();
    for (var j = 0; j < pend.length; j++) finishClose(pend[j]);
    emitChange();
  }

  function closeLegacy(which) {
    var found = null;
    for (var i = entries.length - 1; i >= 0; i--) {
      var e = entries[i];
      if (e.legacy && !e.closing && ((which === 'sheet' && e.shell === d.getElementById('sheet')) || (which === 'modal' && e.shell === d.getElementById('dlg')))) {
        found = e; break;
      }
    }
    if (found) { closeEntry(found, { reason: 'api', silent: true }); return true; }
    // 兜底：节点不在 LayerStack 记录中（如外部直接写 DOM 后调用 closeSheet）也保证收干净
    var s = d.getElementById(which === 'sheet' ? 'sheet' : 'dlg');
    var m = d.getElementById(which === 'sheet' ? 'sheetMask' : 'dlgMask');
    if (s && !s.hidden) {
      s.classList.add('out');
      setTimeout(function () { if (s.classList.contains('out')) { s.hidden = true; s.classList.remove('out'); } }, 180);
      if (m) { m.classList.add('out'); setTimeout(function () { if (m.classList.contains('out')) { m.hidden = true; m.classList.remove('out'); } }, 180); }
      return true;
    }
    if (m && !m.hidden) m.hidden = true;
    return false;
  }

  // ---------------- attachExternal / detachExternal ----------------
  function attachExternal(id, el, opts) {
    if (!id || !el) return null;
    detachExternal(id);
    var entry = {
      id: 'ext-' + id,
      extKey: String(id),
      kind: (opts && opts.kind) || 'modal',
      external: true,
      selfMask: !!(opts && opts.selfMask),
      externalOpts: opts || {},
      opts: {},
      legacy: false,
      closing: false,
      shell: el,
      mask: null,
      body: null
    };
    el.classList.remove('out');
    entries.push(entry);
    emitChange();
    return entry.id;
  }
  function detachExternal(id) {
    for (var i = entries.length - 1; i >= 0; i--) {
      var e = entries[i];
      if (e.external && (e.extKey === String(id) || e.id === id || e.id === 'ext-' + id)) {
        entries.splice(i, 1);
        emitChange();
        return true;
      }
    }
    return false;
  }

  // ---------------- trackScreen ----------------
  var DEFAULT_SCREENS = ['.ch', '.vw', '.vw-mask', '.duel', '#tycoonLayer', '.pa', '.llm', '#accessGuide', '.registration-page', '#cardBackup', '#bfArena'];
  function isScreenVisible(el) {
    if (!el || !el.parentNode || el.hidden) return false;
    if (el.style && el.style.display === 'none') return false;
    if (el.getClientRects && el.getClientRects().length === 0) return false;
    return true;
  }
  function scanScreens() {
    var found = [];
    for (var s = 0; s < screenSels.length; s++) {
      var nodes = d.querySelectorAll(screenSels[s]);
      for (var i = 0; i < nodes.length; i++) {
        if (found.indexOf(nodes[i]) < 0) found.push(nodes[i]);
      }
    }
    var open = [];
    var menuEl = d.querySelector('.vw-menu');
    for (var j = 0; j < found.length; j++) {
      var el = found[j];
      if (isScreenVisible(el)) {
        if (!el._ldScreenOpen) {
          el._ldScreenOpen = true;
          el._ldOpenSeq = ++screenSeq;
          el._ldJustOpened = true;
        }
        open.push(el);
      } else {
        el._ldScreenOpen = false;
        el._ldJustOpened = false;
        if (el.style.zIndex) el.style.zIndex = '';
      }
    }
    open.sort(function (a, b) { return (a._ldOpenSeq || 0) - (b._ldOpenSeq || 0); });
    var screenK = 0, vwZ = 0;
    for (var k = 0; k < open.length; k++) {
      var node = open[k];
      if (node.id === 'layerHost' || node.classList.contains('vw') || node.classList.contains('vw-mask')) continue;
      var z = String(20 + (screenK++));
      if (node.style.zIndex !== z) node.style.zIndex = z;
    }
    for (var q = 0; q < open.length; q++) {
      var nd = open[q];
      if (nd.classList.contains('vw-mask')) {
        if (nd._ldJustOpened || !nd.style.zIndex || !vwZ) {
          var mz = Math.max(40, maxLayerZ() + 1);
          nd.style.zIndex = String(mz);
          nd._ldJustOpened = false;
        }
      } else if (nd.classList.contains('vw')) {
        var maskNode = d.querySelector('.vw-mask');
        var baseV = maskNode && maskNode.style.zIndex ? parseInt(maskNode.style.zIndex, 10) : 40;
        if (nd._ldJustOpened || !nd.style.zIndex) {
          baseV = Math.max(baseV, maxLayerZ() + 1);
          if (maskNode) maskNode.style.zIndex = String(baseV);
          nd.style.zIndex = String(baseV + 1);
          nd._ldJustOpened = false;
        }
        vwZ = parseInt(nd.style.zIndex, 10) || 41;
      }
    }
    if (menuEl) {
      if (vwZ && isScreenVisible(menuEl)) menuEl.style.zIndex = String(vwZ + 1);
      else if (menuEl.style.zIndex) menuEl.style.zIndex = '';
    }
  }
  function maxLayerZ() {
    var m = 34;
    for (var i = 0; i < entries.length; i++) {
      if (!entries[i].closing && !entries[i].external && entries[i].sz && entries[i].sz > m) m = entries[i].sz;
    }
    return m;
  }
  function scheduleScreens() {
    if (screenTimer) return;
    screenTimer = setTimeout(function () { screenTimer = null; scanScreens(); }, 20);
  }
  function trackScreen(target) {
    var sels = Array.isArray(target) ? target : [target];
    for (var i = 0; i < sels.length; i++) {
      if (typeof sels[i] === 'string' && screenSels.indexOf(sels[i]) < 0) screenSels.push(sels[i]);
    }
    scanScreens();
  }
  var screenObs = null;
  function startScreenObserver() {
    trackScreen(DEFAULT_SCREENS);
    if (!w.MutationObserver || screenObs) return;
    screenObs = new w.MutationObserver(function () { scheduleScreens(); });
    screenObs.observe(d.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class', 'style'] });
    w.addEventListener('resize', scheduleScreens);
  }

  // ---------------- 全局键盘 / 焦点守卫 ----------------
  d.addEventListener('keydown', function (e) {
    var trap = topTrapEntry();
    if (e.key === 'Escape' || e.keyCode === 27) {
      var top = topActive();
      if (top) {
        if (back()) { e.preventDefault(); e.stopPropagation(); }
      }
      return;
    }
    if (!trap || (e.key !== 'Tab' && e.keyCode !== 9)) return;
    var f = focusables(trap.shell);
    if (!f.length) { e.preventDefault(); focusInto(trap); return; }
    var cur = d.activeElement;
    var idx = f.indexOf(cur);
    if (e.shiftKey) {
      if (idx <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
    } else if (idx < 0 || idx === f.length - 1) {
      e.preventDefault(); f[0].focus();
    }
  }, true);

  d.addEventListener('focusin', function (e) {
    if (!d.hasFocus || !d.hasFocus()) return;
    var trap = topTrapEntry();
    if (!trap || !trap.shell) return;
    if (trap.shell.contains(e.target)) { lastFocusEl = e.target; return; }
    // 外部点击页面上原生 input 时由遮罩拦截；若脚本主动 focus 到底层元素，拉回栈顶弹层
    focusInto(trap);
  }, true);

  var layerStack = {
    sheet: sheet,
    modal: modal,
    confirm: confirm,
    picker: picker,
    close: function (arg, opts) {
      var e = findEntry(arg);
      return e ? closeEntry(e, opts) : false;
    },
    closeLegacy: closeLegacy,
    back: back,
    closeAll: closeAll,
    trackScreen: trackScreen,
    topZAbove: function (z) {
      for (var i = 0; i < entries.length; i++) {
        if (!entries[i].closing && !entries[i].external && (entries[i].sz || 0) > z) return true;
      }
      return false;
    },
    attachExternal: attachExternal,
    detachExternal: detachExternal,
    count: function () {
      var n = 0;
      for (var i = 0; i < entries.length; i++) if (!entries[i].closing) n++;
      return n;
    },
    hasLegacy: function (which) {
      var id = which === 'sheet' ? 'sheet' : 'dlg';
      for (var i = 0; i < entries.length; i++) {
        var e = entries[i];
        if (e.legacy && !e.closing && e.shell && e.shell.id === id) return true;
      }
      return false;
    },
    hasExternal: function (id) {
      for (var i = 0; i < entries.length; i++) {
        var e = entries[i];
        if (e.external && !e.closing && (e.extKey === String(id) || e.id === id || e.id === 'ext-' + id)) return true;
      }
      return false;
    },
    getState: getState,
    onChange: function (fn) {
      listeners.push(fn);
      return function () { var i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
    }
  };
  w.LayerStack = layerStack;
  // LayerStack 内所有弹层都在屏幕层之上：返回键先交给 LayerStack 处理，再按模块优先级下落
  dispatcher.register('layer-stack', function () { return layerStack.back(); }, 10000);

  startScreenObserver();
})(window, document);
