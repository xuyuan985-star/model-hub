/* dsh-agent.js — 本机 DSH 前端（ES5，Chrome 91 兼容，零全局污染） */
(function (w, d) {
  'use strict';

  var localSeq = 0;
  var ovSeq = 0;
  var fbSeq = 0;
  var localPending = {};
  var controllers = [];
  var activeCtrl = null;
  var overlayState = null;
  var fbStack = [];
  var toastTimer = null;
  var toastEl = null;
  var moduleClientId = '';

  var approvals = {};
  var questions = {};
  var moduleTermMap = {};

  var wantConnectedGlobal = true;
  var reconn = { timer: null, attempt: 0, busy: false };
  var importedCache = null;
  var archivedCache = null;
  var sharedSessions = [];
  var catalogCache = null;

  function isFn(f) { return typeof f === 'function'; }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function escAttr(s) { return esc(s); }

  function errMsg(e) {
    if (e == null) return '未知错误';
    if (typeof e === 'string') return e;
    if (e.message) return String(e.message);
    try { return JSON.stringify(e); } catch (x) { return String(e); }
  }

  function hasLayer() {
    return !!(w.LayerStack && typeof w.LayerStack === 'object');
  }

  function hasBridge() {
    return !!(w.Native && typeof w.Native.workOp === 'function');
  }

  function uuid4() {
    var s = [];
    var hex = '0123456789abcdef';
    for (var i = 0; i < 32; i++) s.push(hex.charAt(Math.floor(Math.random() * 16)));
    s[12] = '4';
    s[16] = hex.charAt((parseInt(s[16], 16) & 3) | 8);
    return [s.slice(0, 8).join(''), s.slice(8, 12).join(''), s.slice(12, 16).join(''), s.slice(16, 20).join(''), s.slice(20, 32).join('')].join('-');
  }

  function stripAnsi(s) {
    if (s == null) return '';
    return String(s)
      .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '')
      .replace(/\u001b\[[0-?]*[ -\/]*[@-~]/g, '')
      .replace(/\u001b[@-Z\\-_]/g, '')
      .replace(/\r/g, '')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  }

  function hostOf(url) {
    var s = String(url || '');
    var m = s.match(/^https?:\/\/([^\/?#]+)/i);
    if (m) return m[1];
    return s.split('/')[0] || s;
  }

  function lastSeg(p) {
    var s = String(p || '').replace(/[\\/]+$/, '');
    var parts = s.split(/[\\/]/);
    return parts[parts.length - 1] || s;
  }

  function relTime(v) {
    var ms = 0;
    if (typeof v === 'number' && isFinite(v) && v > 0) {
      ms = v < 1e12 ? v * 1000 : v;
    } else if (typeof v === 'string' && v) {
      var n = Number(v);
      if (isFinite(n) && n > 0) ms = n < 1e12 ? n * 1000 : n;
      else { var t = Date.parse(v); if (!isNaN(t)) ms = t; }
    }
    if (!ms) return '';
    var diff = Date.now() - ms;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
    if (diff < 604800000) return Math.floor(diff / 86400000) + ' 天前';
    var dt = new Date(ms);
    return (dt.getMonth() + 1) + '-' + dt.getDate();
  }

  function lsGet(key, fallback) {
    try {
      var raw = w.localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (e) { return fallback; }
  }

  function lsSet(key, val) {
    try { w.localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }

  function getImportedMap() {
    if (!importedCache) {
      var m = lsGet('lingda.dsh.imported', {});
      if (!m || typeof m !== 'object' || Array.isArray(m)) m = {};
      importedCache = m;
    }
    return importedCache;
  }

  function getArchivedIds() {
    if (!archivedCache) {
      var raw = lsGet('lingda.dsh.archivedIds', []);
      var map = {};
      var i;
      if (Array.isArray(raw)) {
        for (i = 0; i < raw.length; i++) map[String(raw[i])] = true;
      } else if (raw && typeof raw === 'object') {
        for (var k in raw) {
          if (Object.prototype.hasOwnProperty.call(raw, k) && raw[k]) map[k] = true;
        }
      }
      archivedCache = map;
    }
    return archivedCache;
  }

  function setArchivedIds(map) {
    archivedCache = map || {};
    var arr = [];
    for (var k in archivedCache) {
      if (Object.prototype.hasOwnProperty.call(archivedCache, k) && archivedCache[k]) arr.push(k);
    }
    lsSet('lingda.dsh.archivedIds', arr);
  }

  function defaultToast(msg) {
    var s = String(msg == null ? '' : msg);
    w.__dshLastToast = s;
    try {
      if (w.Native && typeof w.Native.toast === 'function') {
        w.Native.toast(s);
        return;
      }
    } catch (e) {}
    try {
      var el = d.getElementById('toast');
      if (el) {
        el.textContent = s;
        el.hidden = false;
        el.classList.add('show');
        el.style.display = 'block';
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
          el.classList.remove('show');
          el.style.display = 'none';
        }, 2500);
        return;
      }
    } catch (e2) {}
    try {
      if (!toastEl || !toastEl.parentNode) {
        toastEl = d.createElement('div');
        toastEl.className = 'dsh-root dsh-toast-tip';
        d.body.appendChild(toastEl);
      }
      toastEl.textContent = s;
      toastEl.hidden = false;
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(function () {
        if (toastEl) toastEl.hidden = true;
      }, 2500);
    } catch (e3) {}
  }

  function toast(ctrl, msg) {
    var s = String(msg == null ? '' : msg);
    w.__dshLastToast = s;
    if (ctrl && ctrl.opts && isFn(ctrl.opts.toast)) {
      try { ctrl.opts.toast(s); return; } catch (e) {}
    }
    defaultToast(s);
  }

  function timeoutFor(op) {
    if (op === 'dsh_connect') return 600000;
    if (op === 'dsh_import_service' || op === 'dsh_set_api_key' || op === 'dsh_safe_delete') return 120000;
    if (op === 'dsh_rpc') return 90000;
    if (op === 'dsh_state') return 8000;
    return 30000;
  }

  function ensureWorkResultHook() {
    if (w.__dshWorkResultChained) return;
    var prev = w.__workResult;
    w.__workResult = function (id, res) {
      var key = String(id == null ? '' : id);
      if (localPending[key]) {
        var p = localPending[key];
        clearTimeout(p.timer);
        delete localPending[key];
        if (res && res.error) p.reject(new Error(String(res.error)));
        else p.resolve(res ? res.value : undefined);
      } else if (typeof prev === 'function') {
        try { prev.apply(this, arguments); } catch (e) {}
      }
    };
    w.__dshWorkResultChained = true;
  }

  function rawRequest(op, args) {
    if (typeof w.workRequest === 'function') {
      try { return Promise.resolve(w.workRequest(op, args || {})); } catch (e) { return Promise.reject(e); }
    }
    if (!hasBridge()) return Promise.reject(new Error('本机 DSH 桥不可用'));
    ensureWorkResultHook();
    return new Promise(function (resolve, reject) {
      var id = 'wd' + (++localSeq);
      var timer = setTimeout(function () {
        if (localPending[id]) {
          delete localPending[id];
          reject(new Error('操作超时，请重试'));
        }
      }, timeoutFor(op));
      localPending[id] = { resolve: resolve, reject: reject, timer: timer, op: op };
      try {
        w.Native.workOp(id, op, JSON.stringify(args || {}));
      } catch (e) {
        clearTimeout(timer);
        delete localPending[id];
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  function request(op, args) {
    var ms = timeoutFor(op);
    var p = rawRequest(op, args);
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error('操作超时，请重试'));
      }, ms);
      p.then(function (v) {
        if (done) return;
        done = true;
        clearTimeout(t);
        resolve(v);
      }, function (e) {
        if (done) return;
        done = true;
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(errMsg(e)));
      });
    });
  }

  function rpc(method, args) {
    return request('dsh_rpc', { method: method, args: args || {} }).then(function (v) {
      if (v && typeof v === 'object') {
        if (v.ok === false) {
          var em = (v.error && (v.error.message || v.error)) || v.message || '请求失败';
          throw new Error(typeof em === 'string' ? em : JSON.stringify(em));
        }
      }
      return v;
    });
  }

  function sendWaterfallResult(eventId, outcome, attempt) {
    var n = attempt || 0;
    return request('dsh_waterfall_result', { eventId: String(eventId), outcome: outcome }).then(function (r) {
      if (r && r.ok === false && r.error) {
        var m0 = errMsg(r.error);
        if (n < 2 && m0.indexOf('identifies no active event stream') !== -1) {
          return new Promise(function (res) {
            setTimeout(function () { res(sendWaterfallResult(eventId, outcome, n + 1)); }, 300);
          });
        }
        return Promise.reject(new Error(m0));
      }
      return r;
    }, function (err) {
      var m = errMsg(err);
      if (n < 2 && m.indexOf('identifies no active event stream') !== -1) {
        return new Promise(function (res) {
          setTimeout(function () { res(sendWaterfallResult(eventId, outcome, n + 1)); }, 300);
        });
      }
      return Promise.reject(err);
    });
  }

  function mdHtml(src) {
    var s = src == null ? '' : String(src);
    if (w.Chat && w.Chat._internal && typeof w.Chat._internal.mdHtml === 'function') {
      try {
        var out = w.Chat._internal.mdHtml(s);
        if (typeof out === 'string') {
          if (w.DOMPurify && typeof w.DOMPurify.sanitize === 'function') {
            try { out = w.DOMPurify.sanitize(out); } catch (x) {}
          }
          return out;
        }
      } catch (e) {}
    }
    var escaped = esc(s);
    var blocks = [];
    escaped = escaped.replace(/\x60\x60\x60([a-zA-Z0-9_-]*)\n([\s\S]*?)\x60\x60\x60/g, function (m, lang, code) {
      var idx = blocks.length;
      blocks.push('<pre><code>' + code.replace(/\n$/, '') + '</code></pre>');
      return '\n@@DSHCB' + idx + '@@\n';
    });
    var lines = escaped.split('\n');
    var html = [];
    var inUl = false;
    var para = [];
    function flushPara() {
      if (para.length) {
        html.push('<p>' + para.join('<br>') + '</p>');
        para = [];
      }
    }
    function closeUl() {
      if (inUl) { html.push('</ul>'); inUl = false; }
    }
    function inline(t) {
      t = t.replace(/\x60([^\x60]+)\x60/g, '<code>$1</code>');
      t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      return t;
    }
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      var cbm = ln.match(/^@@DSHCB(\d+)@@$/);
      if (cbm) {
        flushPara(); closeUl();
        html.push(blocks[Number(cbm[1])] || '');
        continue;
      }
      var ulm = ln.match(/^\s*[-*]\s+(.*)$/);
      if (ulm) {
        flushPara();
        if (!inUl) { html.push('<ul>'); inUl = true; }
        html.push('<li>' + inline(ulm[1]) + '</li>');
        continue;
      }
      if (!ln.replace(/\s/g, '')) {
        flushPara(); closeUl();
        continue;
      }
      closeUl();
      para.push(inline(ln));
    }
    flushPara();
    closeUl();
    return html.join('');
  }

  function decorateIfPossible(el) {
    try {
      if (w.Chat && w.Chat._internal && typeof w.Chat._internal.decorate === 'function') {
        w.Chat._internal.decorate(el);
      }
    } catch (e) {}
  }

  function copyText(t) {
    try {
      if (navigator.clipboard && isFn(navigator.clipboard.writeText)) {
        navigator.clipboard.writeText(t);
      }
    } catch (e) {}
  }

  // ---------------- 浮层（LayerStack 优先，缺失时 DOM 兜底） ----------------
  function closeFallbackTop() {
    if (!fbStack.length) return false;
    var top = fbStack.pop();
    try { top.close(); } catch (e) {}
    return true;
  }

  function closeAllFallbacks() {
    while (fbStack.length) closeFallbackTop();
  }

  function fbOpen(innerHtml, title, isCenter, ctrl, onMount) {
    var wrap = d.createElement('div');
    wrap.className = 'dsh-fb-wrap' + (isCenter ? ' dsh-fb-center' : '');
    wrap.setAttribute('data-fb-id', 'fb' + (++fbSeq));
    var hd = title ? '<div class="dsh-fb-title">' + esc(title) + '</div>' : '';
    wrap.innerHTML = '<div class="dsh-root dsh-fb-shell" role="dialog" aria-modal="true">' + hd + '<button type="button" class="dsh-fb-close" data-fb-close="1" aria-label="关闭">×</button><div class="dsh-fb-body">' + innerHtml + '</div></div>';
    d.body.appendChild(wrap);
    var entry = { wrap: wrap, closed: false, close: null, onClose: null };
    entry.close = function (reason) {
      if (entry.closed) return;
      entry.closed = true;
      var idx = fbStack.indexOf(entry);
      if (idx >= 0) fbStack.splice(idx, 1);
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      if (typeof entry.onClose === 'function') {
        try { entry.onClose(reason || 'close'); } catch (e) {}
      }
    };
    fbStack.push(entry);
    wrap.addEventListener('click', function (ev) {
      var t = ev.target;
      while (t && t !== wrap) {
        if (t.getAttribute && t.getAttribute('data-fb-close') === '1') {
          entry.close('cancel');
          return;
        }
        t = t.parentNode;
      }
      if (ev.target === wrap) entry.close('mask');
    });
    if (isFn(onMount)) {
      try { onMount(wrap, entry); } catch (e2) {}
    }
    return entry;
  }

  function trackHandle(ctrl, h) {
    if (!ctrl || !h) return h;
    if (!ctrl.popups) ctrl.popups = [];
    ctrl.popups.push(h);
    var origClosed = null;
    var origClose = h.close;
    if (isFn(origClose)) {
      h.close = function (reason) {
        return origClose.apply(h, arguments);
      };
    }
    var iv = setInterval(function () {
      if (!h || !isFn(h.isOpen) || !h.isOpen()) {
        clearInterval(iv);
        var i = ctrl.popups.indexOf(h);
        if (i >= 0) ctrl.popups.splice(i, 1);
      }
    }, 500);
    if (ctrl.timers) ctrl.timers.push(iv);
    return h;
  }

  function lsSheet(opts, ctrl) {
    if (hasLayer() && isFn(w.LayerStack.sheet)) {
      var o = {};
      for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) o[k] = opts[k];
      o.html = '<div class="dsh-root dsh-pop-inner">' + (opts.html || '') + '</div>';
      var h = w.LayerStack.sheet(o);
      return trackHandle(ctrl, h);
    }
    var entry = fbOpen(opts.html || '', opts.title || '', false, ctrl, opts.onMount);
    if (opts.onClosed) entry.onClose = opts.onClosed;
    return { close: function () { entry.close('program'); }, isOpen: function () { return !entry.closed; }, el: entry.wrap };
  }

  function lsModal(opts, ctrl) {
    if (hasLayer() && isFn(w.LayerStack.modal)) {
      var o = {};
      for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) o[k] = opts[k];
      o.html = '<div class="dsh-root dsh-pop-inner">' + (opts.html || '') + '</div>';
      var h = w.LayerStack.modal(o);
      return trackHandle(ctrl, h);
    }
    var entry = fbOpen(opts.html || '', opts.title || '', true, ctrl, opts.onMount);
    if (opts.onClosed) entry.onClose = opts.onClosed;
    return { close: function () { entry.close('program'); }, isOpen: function () { return !entry.closed; }, el: entry.wrap };
  }

  function lsConfirm(opts, ctrl) {
    if (hasLayer() && isFn(w.LayerStack.confirm)) {
      var p = w.LayerStack.confirm(opts);
      if (p && p.then) return p.then(function (v) { return !!v; });
      return Promise.resolve(!!p);
    }
    return new Promise(function (resolve) {
      var html = '<div class="dsh-pop-form">' +
        '<div class="dsh-fb-text">' + esc(opts.text || '') + '</div>' +
        (opts.requireCheck ? '<label><input type="checkbox" class="ld-check-input" data-fb-check="1"> ' + esc(opts.checkLabel || '确认') + '</label>' : '') +
        '<div class="dsh-pop-btns">' +
        (opts.cancelText ? '<button type="button" id="' + escAttr(opts.cancelId || 'dshFbCancel') + '" data-fb-no="1">' + esc(opts.cancelText) + '</button>' : '') +
        '<button type="button" class="' + (opts.tone === 'danger' ? 'dsh-danger' : 'dsh-btn-primary') + '" id="' + escAttr(opts.okId || 'dshFbOk') + '" data-fb-yes="1"' + (opts.requireCheck ? ' disabled' : '') + '>' + esc(opts.okText || '确定') + '</button>' +
        '</div></div>';
      var entry = fbOpen(html, opts.title || '确认', true, ctrl, function (wrap) {
        var chk = wrap.querySelector('[data-fb-check]');
        var okBtn = wrap.querySelector('[data-fb-yes]');
        if (chk && okBtn) {
          chk.addEventListener('change', function () { okBtn.disabled = !chk.checked; });
        }
        wrap.addEventListener('click', function (ev) {
          var t = ev.target;
          while (t && t !== wrap) {
            if (t.getAttribute && t.getAttribute('data-fb-yes') === '1') {
              if (t.disabled) return;
              entry.close('ok');
              if (isFn(opts.onOk)) { try { opts.onOk(); } catch (e) {} }
              resolve(true);
              return;
            }
            if (t.getAttribute && t.getAttribute('data-fb-no') === '1') {
              entry.close('cancel');
              if (isFn(opts.onCancel)) { try { opts.onCancel(); } catch (e) {} }
              resolve(false);
              return;
            }
            t = t.parentNode;
          }
        });
      });
      entry.onClose = function (reason) {
        if (reason !== 'ok') {
          if (isFn(opts.onCancel) && reason === 'cancel') { try { opts.onCancel(); } catch (e) {} }
          resolve(false);
        }
      };
    });
  }

  function lsPicker(opts, ctrl) {
    var items = opts.items || [];
    if (hasLayer() && isFn(w.LayerStack.picker)) {
      return w.LayerStack.picker({
        title: opts.title || '请选择',
        items: items,
        value: opts.value,
        multi: false,
        search: !!opts.search,
        cls: opts.cls || '',
        onPick: opts.onPick,
        onCancel: opts.onCancel
      });
    }
    var h = '';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      h += '<button type="button" class="lopt" data-value="' + escAttr(it.value) + '" data-idx="' + i + '"' + (it.disabled ? ' disabled' : '') + '>' +
        '<span>' + esc(it.label || it.value) + '</span>' +
        (it.sub ? '<small>' + esc(it.sub) + '</small>' : '') + '</button>';
    }
    var entry = fbOpen(h || '<div class="dsh-fb-text">暂无可选项</div>', opts.title || '请选择', false, ctrl, function (wrap) {
      wrap.addEventListener('click', function (ev) {
        var t = ev.target;
        while (t && t !== wrap) {
          if (t.classList && t.classList.contains('lopt')) {
            if (t.disabled) return;
            var val = t.getAttribute('data-value');
            entry.close('pick');
            if (isFn(opts.onPick)) { try { opts.onPick(val); } catch (e) {} }
            return;
          }
          t = t.parentNode;
        }
      });
    });
    return entry;
  }

  function promptText(opts, ctrl) {
    var html = '<div class="dsh-pop-form">' +
      (opts.hint ? '<div class="dsh-guide-desc">' + esc(opts.hint) + '</div>' : '') +
      '<input type="text" name="dshTextPrompt" value="' + escAttr(opts.value || '') + '" placeholder="' + escAttr(opts.placeholder || '') + '" autocomplete="off">' +
      '<div class="dsh-pop-btns">' +
      '<button type="button" id="dshTextPromptCancel" data-pt="cancel">' + esc(opts.cancelText || '取消') + '</button>' +
      '<button type="button" id="dshTextPromptOk" class="dsh-btn-primary" data-pt="ok">' + esc(opts.okText || '确定') + '</button>' +
      '</div></div>';
    lsModal({
      title: opts.title || '',
      cls: opts.cls || 'dsh-text-prompt-modal',
      html: html,
      onMount: function (shell, handle) {
        var inp = shell.querySelector('[name="dshTextPrompt"]');
        if (inp) setTimeout(function () { try { inp.focus(); } catch (e) {} }, 30);
        shell.addEventListener('click', function (ev) {
          var t = ev.target;
          while (t && t !== shell) {
            var a = t.getAttribute && t.getAttribute('data-pt');
            if (a === 'cancel') { handle.close(); return; }
            if (a === 'ok') {
              var val = inp ? inp.value : '';
              if (opts.requireNonEmpty && !String(val || '').replace(/\s/g, '')) {
                toast(ctrl, opts.emptyMsg || '内容不能为空');
                return;
              }
              handle.close();
              if (isFn(opts.onOk)) { try { opts.onOk(val); } catch (e) {} }
              return;
            }
            t = t.parentNode;
          }
        });
      }
    }, ctrl);
  }


  // ---------------- 推荐服务与手填 API ----------------
  function nativeObj() { return w.Native || {}; }

  function safeHasSecret(id) {
    var N = nativeObj();
    if (typeof N.hasSecret !== 'function') return true;
    try { return !!N.hasSecret(id); } catch (e) { return false; }
  }

  function normSvc(s) {
    if (!s || typeof s !== 'object') return null;
    var id = String(s.serviceId || s.id || '');
    if (!id) return null;
    if (s.hasKey === false) return null;
    var base = String(s.base || s.baseUrl || '');
    return {
      id: id,
      serviceId: id,
      base: base,
      label: s.label || s.provider || '',
      provider: s.provider || '',
      model: s.model || '',
      api: s.api || s.apiType || '',
      hasKey: s.hasKey !== false
    };
  }

  function readServices(ctrl) {
    var opts = ctrl ? ctrl.opts : {};
    var out = [];
    var seen = {};
    var i, s, n;
    if (opts && Array.isArray(opts.apiServices)) {
      for (i = 0; i < opts.apiServices.length; i++) {
        n = normSvc(opts.apiServices[i]);
        if (n && !seen[n.id]) { seen[n.id] = true; out.push(n); }
      }
      return out;
    }
    var cfg = null;
    try {
      cfg = (w.Chat && w.Chat._internal && w.Chat._internal.cfg) ? w.Chat._internal.cfg : null;
    } catch (e) { cfg = null; }
    if (!cfg) return out;
    var list = Array.isArray(cfg.apiServices) ? cfg.apiServices : [];
    for (i = 0; i < list.length; i++) {
      s = list[i];
      if (!s || !s.id || !/^(?:chat_api|svc_[A-Za-z0-9_-]{5,56})$/.test(s.id)) continue;
      if (!s.base && !s.baseUrl) continue;
      if (s.hasKey === false) continue;
      if (!safeHasSecret(s.id)) continue;
      n = normSvc(s);
      if (n && !seen[n.id]) { seen[n.id] = true; out.push(n); }
    }
    var activeAcc = typeof cfg.activeAccountId === 'string' ? cfg.activeAccountId : '';
    if (cfg.baseUrl && !activeAcc && !seen.chat_api && safeHasSecret('chat_api')) {
      out.push({
        id: 'chat_api',
        serviceId: 'chat_api',
        base: String(cfg.baseUrl),
        label: '灵搭主接口',
        provider: '',
        model: cfg.model || '',
        api: cfg.api || '',
        hasKey: true
      });
      seen.chat_api = true;
    }
    return out;
  }

  function renderSvcCards(ctrl) {
    if (!ctrl || ctrl._destroyed) return;
    var host = ctrl.refs.svcRecs;
    if (!host) return;
    var list = readServices(ctrl);
    var imp = getImportedMap();
    var st = ctrl.state;
    var h = '<div class="dsh-sec-hd"><span>本机模型服务 · 一键导入</span></div>';
    if (!list.length) {
      h += '<div class="dsh-svc-empty">未检测到已配置的模型服务，可在下方手填 API 导入。</div>';
    } else {
      h += '<div class="dsh-svc-list">';
      for (var i = 0; i < list.length; i++) {
        var s = list[i];
        var rec = imp[s.id];
        var baseTxt = '';
        try { baseTxt = new URL(s.base).host; } catch (e) { baseTxt = String(s.base || '').slice(0, 40); }
        var busy = !!st.svcBusy[s.id];
        var btnTxt = busy ? '导入中…' : (rec ? '重新导入' : '一键导入');
        h += '<div class="dsh-svc-card" data-sid="' + escAttr(s.id) + '">' +
          '<div class="dsh-svc-top">' +
            '<div>' +
              '<div class="dsh-svc-title">' + esc(s.label || s.provider || baseTxt || s.id) +
                (rec ? '<span class="dsh-svc-badge">已导入' + (rec.modelCount != null ? ' · ' + esc(rec.modelCount) + ' 个模型' : '') + '</span>' : '') +
              '</div>' +
              '<div class="dsh-svc-base">' + esc(baseTxt) + (s.model ? ' · ' + esc(s.model) : '') + '</div>' +
            '</div>' +
            '<button type="button" data-dsh-import="' + escAttr(s.id) + '"' + (busy ? ' disabled' : '') + '>' + esc(btnTxt) + '</button>' +
          '</div>' +
          (st.svcErr[s.id] ? '<div class="dsh-svc-err">' + esc(st.svcErr[s.id]) + '</div>' : '') +
        '</div>';
      }
      h += '</div>';
    }
    host.innerHTML = h;
  }

  function importService(ctrl, sid) {
    var list = readServices(ctrl);
    var s = null;
    for (var i = 0; i < list.length; i++) if (list[i].id === sid) s = list[i];
    if (!s || ctrl.state.svcBusy[sid]) return;
    var args = { serviceId: s.id, base: s.base };
    if (s.api) args.api = s.api;
    if (s.model) args.model = s.model;
    ctrl.state.svcBusy[sid] = true;
    delete ctrl.state.svcErr[sid];
    renderSvcCards(ctrl);
    request('dsh_import_service', args).then(function (res) {
      ctrl.state.svcBusy[sid] = false;
      res = res || {};
      toast(ctrl, '已导入 ' + res.modelCount + ' 个模型' + (res.defaultModel ? '，默认 ' + res.defaultModel : ''));
      var imp = getImportedMap();
      imp[s.id] = { route: res.route || '', modelCount: res.modelCount, defaultModel: res.defaultModel || '', ts: Date.now() };
      importedCache = imp;
      lsSet('lingda.dsh.imported', imp);
      renderSvcCards(ctrl);
    }, function (err) {
      ctrl.state.svcBusy[sid] = false;
      var msg = errMsg(err);
      ctrl.state.svcErr[sid] = msg;
      renderSvcCards(ctrl);
      toast(ctrl, '导入失败：' + msg);
    });
  }

  function submitManualKey(ctrl) {
    var st = ctrl.state;
    if (st.manualBusy) return;
    var form = ctrl.refs.manualForm;
    if (!form) return;
    var baseInp = form.querySelector('[name="dshBase"]');
    var apiSel = form.querySelector('[name="dshApi"]');
    var keyInp = form.querySelector('[name="dshKey"]');
    var modelInp = form.querySelector('[name="dshModel"]');
    var errBox = ctrl.refs.manualErr;
    var base = baseInp ? String(baseInp.value || '').replace(/^\s+|\s+$/g, '') : '';
    var api = apiSel ? apiSel.value : 'openai-completions';
    if (api !== 'openai-completions' && api !== 'openai-responses') api = 'openai-completions';
    var key = keyInp ? String(keyInp.value || '') : '';
    var model = modelInp ? String(modelInp.value || '').replace(/^\s+|\s+$/g, '') : '';

    if (!base || (base.indexOf('http://') !== 0 && base.indexOf('https://') !== 0)) {
      if (errBox) errBox.textContent = '请填写有效的接口地址（http/https）';
      return;
    }
    if (!/^[\x21-\x7e]{1,4096}$/.test(key) || key.indexOf('{{secret:') !== -1) {
      if (errBox) errBox.textContent = '请填写有效密钥（1–4096 位可见 ASCII 字符，不含空格与换行）';
      return;
    }
    var args = { base: base, api: api, key: key };
    if (model) args.model = model;
    st.manualBusy = true;
    if (errBox) errBox.textContent = '';
    var btn = form.querySelector('[data-dsh="manual-submit"]');
    if (btn) btn.disabled = true;
    var p = request('dsh_set_api_key', args);
    if (keyInp) keyInp.value = '';
    p.then(function (res) {
      st.manualBusy = false;
      if (btn) btn.disabled = false;
      res = res || {};
      var imp = getImportedMap();
      var sid = res.serviceId || res.id || ('base:' + base);
      imp[sid] = { route: res.route || '', modelCount: res.modelCount, defaultModel: res.defaultModel || '', ts: Date.now() };
      importedCache = imp;
      lsSet('lingda.dsh.imported', imp);
      toast(ctrl, '已导入 ' + res.modelCount + ' 个模型' + (res.defaultModel ? '，默认 ' + res.defaultModel : ''));
      renderSvcCards(ctrl);
      if (errBox) errBox.textContent = '';
    }, function (err) {
      st.manualBusy = false;
      if (btn) btn.disabled = false;
      var msg = errMsg(err);
      if (key) msg = msg.split(key).join('***');
      if (errBox) errBox.textContent = msg;
      toast(ctrl, '导入失败：' + msg);
    });
  }

  // ---------------- 会话列表与操作 ----------------
  function sessionTitle(s) {
    if (!s) return '';
    if (s.projections && s.projections.values && s.projections.values.title) return s.projections.values.title;
    if (s.title) return s.title;
    var sid = String(s.sessionId || s.id || '');
    if (s.blank) return '新会话';
    var seg = lastSeg(s.cwd || '');
    if (seg) return seg;
    return sid.slice(0, 8);
  }

  function sessionIdOf(s) {
    return String((s && (s.sessionId || s.id)) || '');
  }

  function updateTimeMs(s) {
    var v = s.updatedAt != null ? s.updatedAt : (s.lastActiveAt != null ? s.lastActiveAt : s.createdAt);
    if (typeof v === 'number' && isFinite(v) && v > 0) return v < 1e12 ? v * 1000 : v;
    if (typeof v === 'string' && v) {
      var n = Number(v);
      if (isFinite(n) && n > 0) return n < 1e12 ? n * 1000 : n;
      var t = Date.parse(v);
      if (!isNaN(t)) return t;
    }
    return 0;
  }

  function filteredSessions(ctrl) {
    var st = ctrl.state;
    var amap = getArchivedIds();
    var q = String(st.search || '').toLowerCase();
    var out = [];
    for (var i = 0; i < st.sessions.length; i++) {
      var s = st.sessions[i];
      if (!s) continue;
      if (s.parentSessionId || s.origin === 'subagent') continue;
      var sid = sessionIdOf(s);
      var arch = !!(amap[sid] || s.archived);
      if (arch && !st.showArchived) continue;
      if (q) {
        var hay = (String(s.title || '') + ' ' + String((s.projections && s.projections.values && s.projections.values.title) || '') + ' ' + String(s.cwd || '') + ' ' + sid).toLowerCase();
        if (hay.indexOf(q) === -1) continue;
      }
      out.push({ s: s, sid: sid, archived: arch, ts: updateTimeMs(s) });
    }
    out.sort(function (a, b) { return b.ts - a.ts; });
    return out;
  }

  function renderSessions(ctrl) {
    if (!ctrl || ctrl._destroyed) return;
    var st = ctrl.state;
    var box = ctrl.refs.sessionsBox;
    var cnt = ctrl.refs.sCount;
    var tog = ctrl.refs.archToggle;
    if (cnt) cnt.textContent = '(' + st.sessions.length + ')';
    if (tog) {
      tog.classList.toggle('on', !!st.showArchived);
      tog.textContent = st.showArchived ? '隐藏归档' : '显示归档';
    }
    if (!box) return;
    var list = filteredSessions(ctrl);
    var h = '';
    if (st.sessionsErr && !list.length) {
      h = '<div class="dsh-s-err">' + esc(st.sessionsErr) + '<div><button type="button" data-dsh="reload-sessions">重试</button></div></div>';
      box.innerHTML = h;
      return;
    }
    if (!list.length) {
      box.innerHTML = '<div class="dsh-s-empty">还没有会话，点上方「新建会话」开始</div>';
      return;
    }
    var amap = getArchivedIds();
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var s = item.s;
      var sid = item.sid;
      var title = sessionTitle(s);
      var seg = lastSeg(s.cwd || '');
      var rt = relTime(s.updatedAt != null ? s.updatedAt : s.createdAt);
      var sub = (seg || '默认目录') + (rt ? ' · ' + rt : '');
      h += '<div class="dsh-s-item" data-sid="' + escAttr(sid) + '">' +
        '<button type="button" class="dsh-s-open" data-s-open="' + escAttr(sid) + '">' +
          '<span class="dsh-s-title">' + esc(title) + (item.archived ? '<span class="dsh-s-arch">已归档</span>' : '') + '</span>' +
          '<span class="dsh-s-sub">' + esc(sub) + '</span>' +
        '</button>' +
        '<span class="dsh-s-run"' + (s.running ? '' : ' hidden') + '>运行中</span>' +
        '<button type="button" class="dsh-s-menu" data-dsh-menu="' + escAttr(sid) + '" aria-label="会话操作">⋯</button>' +
      '</div>';
    }
    box.innerHTML = h;
  }

  function loadSessions(ctrl) {
    if (!ctrl || ctrl._destroyed) return Promise.resolve();
    return rpc('session/list', { _request: {} }).then(function (res) {
      if (ctrl._destroyed) return;
      var items = Array.isArray(res) ? res : (res && Array.isArray(res.items) ? res.items : []);
      ctrl.state.sessions = items;
      ctrl.state.sessionsErr = '';
      sharedSessions = items;
      renderSessions(ctrl);
      renderHeaderBits(ctrl);
    }, function (err) {
      if (ctrl._destroyed) return;
      ctrl.state.sessionsErr = '加载会话失败：' + errMsg(err);
      renderSessions(ctrl);
    });
  }

  function findSessionTitle(ctrl, sid) {
    for (var i = 0; i < ctrl.state.sessions.length; i++) {
      var s = ctrl.state.sessions[i];
      if (sessionIdOf(s) === sid) return sessionTitle(s);
    }
    return '';
  }

  function openRenameModal(ctrl, sid) {
    var sObj = null;
    for (var i = 0; i < ctrl.state.sessions.length; i++) {
      if (sessionIdOf(ctrl.state.sessions[i]) === sid) sObj = ctrl.state.sessions[i];
    }
    var curTitle = sObj ? sessionTitle(sObj) : '';
    var html = '<div class="dsh-pop-form">' +
      '<input type="text" name="dshRenameVal" value="' + escAttr(curTitle) + '" placeholder="输入新会话名称" autocomplete="off">' +
      '<div class="dsh-pop-btns">' +
        '<button type="button" id="dshRenameCancel">取消</button>' +
        '<button type="button" id="dshRenameOk" class="dsh-btn-primary">保存</button>' +
      '</div></div>';
    lsModal({
      title: '重命名会话',
      cls: 'dsh-rename-modal',
      html: html,
      onMount: function (shell, handle) {
        shell.addEventListener('click', function (ev) {
          var t = ev.target;
          while (t && t !== shell) {
            var id = t.id;
            if (id === 'dshRenameCancel') { handle.close(); return; }
            if (id === 'dshRenameOk') {
              if (t.disabled) return;
              var inp = shell.querySelector('[name="dshRenameVal"]');
              var val = inp ? String(inp.value || '').replace(/^\s+|\s+$/g, '') : '';
              if (!val) { toast(ctrl, '名称不能为空'); return; }
              t.disabled = true;
              rpc('session/rename', { request: { sessionId: sid, title: val } }).then(function (res) {
                handle.close();
                if (res && res.title) val = res.title;
                for (var k = 0; k < ctrl.state.sessions.length; k++) {
                  if (sessionIdOf(ctrl.state.sessions[k]) === sid) {
                    ctrl.state.sessions[k].title = val;
                    if (ctrl.state.sessions[k].projections && ctrl.state.sessions[k].projections.values) {
                      ctrl.state.sessions[k].projections.values.title = val;
                    }
                  }
                }
                if (ctrl.state.curId === sid) ctrl.state.curTitle = val;
                renderSessions(ctrl);
                renderHeaderBits(ctrl);
                loadSessions(ctrl);
                toast(ctrl, '已重命名');
              }, function (err) {
                t.disabled = false;
                toast(ctrl, '重命名失败：' + errMsg(err));
              });
              return;
            }
            t = t.parentNode;
          }
        });
      }
    }, ctrl);
  }

  function runSafeDelete(ctrl, sid) {
    request('dsh_safe_delete', { sessionId: sid }).then(function (res) {
      var mode = res && res.mode;
      var amap = getArchivedIds();
      if (mode === 'archive') {
        toast(ctrl, '当前引擎未开放永久删除，已改为安全归档');
        amap[sid] = true;
        if (res.archivedSessionIds && Array.isArray(res.archivedSessionIds)) {
          var m2 = {};
          for (var i = 0; i < res.archivedSessionIds.length; i++) m2[String(res.archivedSessionIds[i])] = true;
          m2[sid] = true;
          amap = m2;
        }
        setArchivedIds(amap);
      } else {
        toast(ctrl, '已永久删除会话');
        delete amap[sid];
        setArchivedIds(amap);
      }
      if (ctrl.state.curId === sid && ctrl.state.view === 'chat') {
        closeChat(ctrl);
      }
      loadSessions(ctrl);
    }, function (err) {
      toast(ctrl, '操作未完成，未删除会话：' + errMsg(err));
      loadSessions(ctrl);
    });
  }

  function doForkSession(ctrl, sid) {
    rpc('session/fork', { request: { sessionId: sid } }).then(function (res) {
      toast(ctrl, '已分叉会话');
      loadSessions(ctrl);
      if (res && res.sessionId) openSession(ctrl, res.sessionId);
    }, function (err) {
      toast(ctrl, '分叉失败：' + errMsg(err));
    });
  }

  function doArchiveSession(ctrl, sid, isArchived) {
    var call = isArchived
      ? rpc('workspace/unarchiveSession', { request: { sessionId: sid } })
      : rpc('workspace/archiveSession', { request: { sessionId: sid, stopActivity: true } });
    call.then(function (res) {
      var amap = getArchivedIds();
      if (res && Array.isArray(res.archivedSessionIds)) {
        var m2 = {};
        for (var i = 0; i < res.archivedSessionIds.length; i++) m2[String(res.archivedSessionIds[i])] = true;
        amap = m2;
      } else {
        if (isArchived) delete amap[sid];
        else amap[sid] = true;
      }
      setArchivedIds(amap);
      loadSessions(ctrl);
      toast(ctrl, isArchived ? '已取消归档' : '已归档');
    }, function (err) {
      toast(ctrl, (isArchived ? '取消归档失败：' : '归档失败：') + errMsg(err));
    });
  }

  function openSessionMenu(ctrl, sid) {
    var amap = getArchivedIds();
    var isArch = !!amap[sid];
    var html = '<div class="dsh-menu-list">' +
      '<button type="button" class="dsh-m-rename">重命名</button>' +
      '<button type="button" class="dsh-m-fork">分叉会话</button>' +
      '<button type="button" class="dsh-m-arch">' + (isArch ? '取消归档' : '归档会话') + '</button>' +
      '<button type="button" class="dsh-m-del dsh-danger">永久删除…</button>' +
      '</div>';
    lsSheet({
      title: '会话操作',
      cls: 'dsh-sess-menu',
      html: html,
      onMount: function (shell, handle) {
        shell.addEventListener('click', function (ev) {
          var t = ev.target;
          while (t && t !== shell) {
            if (t.classList && t.classList.contains('dsh-m-rename')) {
              handle.close();
              setTimeout(function () { openRenameModal(ctrl, sid); }, 30);
              return;
            }
            if (t.classList && t.classList.contains('dsh-m-fork')) {
              handle.close();
              doForkSession(ctrl, sid);
              return;
            }
            if (t.classList && t.classList.contains('dsh-m-arch')) {
              handle.close();
              doArchiveSession(ctrl, sid, !!getArchivedIds()[sid]);
              return;
            }
            if (t.classList && t.classList.contains('dsh-m-del')) {
              handle.close();
              lsConfirm({
                title: '永久删除此会话？',
                text: '将先检测本机引擎是否支持永久删除。支持时会永久删除且不可恢复；不支持时会改为安全归档，绝不假删。',
                okText: '继续删除',
                cancelText: '取消',
                okId: 'dshDelGo',
                cancelId: 'dshDelCancel',
                tone: 'danger',
                onOk: function () { runSafeDelete(ctrl, sid); }
              }, ctrl);
              return;
            }
            t = t.parentNode;
          }
        });
      }
    }, ctrl);
  }

  function renderNewDirs(box, shell, dirState) {
    var cur = shell.querySelector('.dsh-cwd-cur');
    var list = shell.querySelector('.dsh-cwd-dirs');
    if (cur) cur.textContent = dirState.path || '默认目录';
    if (!list) return;
    var h = '';
    var crumbs = dirState.crumbs || [];
    for (var i = 0; i < crumbs.length; i++) {
      var c = crumbs[i];
      var cn = c.name || c.label || c.path || '';
      h += '<button type="button" data-cwd-crumb="' + i + '">‹ 上级 ' + esc(cn) + '</button>';
    }
    var entries = dirState.entries || [];
    for (var j = 0; j < entries.length; j++) {
      var e = entries[j];
      h += '<button type="button" data-cwd-dir="' + j + '">📁 ' + esc(e.name || e.label || e.path || '') + '</button>';
    }
    if (!entries.length) h += '<div class="dsh-svc-empty">此目录下没有子目录</div>';
    list.innerHTML = h;
  }

  function openNewSessionSheet(ctrl) {
    var cat = ctrl.state.modelCatalog || null;
    var modelMap = {};
    var optsHtml = '<option value="">默认模型</option>';
    var mIdx = 0;
    if (cat && Array.isArray(cat.groups)) {
      for (var i = 0; i < cat.groups.length; i++) {
        var g = cat.groups[i];
        if (!g || !Array.isArray(g.models) || !g.models.length) continue;
        optsHtml += '<optgroup label="' + escAttr(g.name || g.id || '') + '">';
        for (var j = 0; j < g.models.length; j++) {
          var m = g.models[j];
          if (!m) continue;
          var key = 'm' + (mIdx++);
          modelMap[key] = { provider: g.id, model: m.id };
          optsHtml += '<option value="' + key + '">' + esc(m.name || m.id) + '</option>';
        }
        optsHtml += '</optgroup>';
      }
    }
    var html = '<div class="dsh-pop-form dsh-new-form">' +
      '<div class="dsh-fld"><label>工作目录（可选）</label>' +
        '<div class="dsh-key-row">' +
          '<input type="text" name="dshNewCwd" placeholder="留空使用默认目录" autocomplete="off">' +
          '<button type="button" data-dsh="browse-cwd">浏览…</button>' +
        '</div>' +
      '</div>' +
      '<div class="dsh-cwd-browser" hidden>' +
        '<div class="dsh-cwd-cur"></div>' +
        '<div class="dsh-cwd-dirs"></div>' +
        '<div><button type="button" data-dsh="use-cwd">使用当前目录</button></div>' +
      '</div>' +
      '<div class="dsh-fld"><label>初始模型（可选）</label>' +
        '<select name="dshNewModel">' + optsHtml + '</select>' +
      '</div>' +
      '<div class="dsh-pop-btns">' +
        '<button type="button" id="dshCreateCancel">取消</button>' +
        '<button type="button" id="dshCreateOk" class="dsh-btn-primary">创建并打开</button>' +
      '</div>' +
    '</div>';

    var dirState = { path: '', crumbs: [], entries: [] };
    var loadingDir = false;
    function loadDirs(absPath) {
      if (loadingDir) return;
      loadingDir = true;
      var args = absPath ? { path: absPath } : {};
      rpc('directoryPicker/list', args).then(function (res) {
        loadingDir = false;
        res = res || {};
        dirState.path = res.path || absPath || '';
        dirState.crumbs = Array.isArray(res.crumbs) ? res.crumbs : [];
        var rawEntries = Array.isArray(res.entries) ? res.entries : [];
        dirState.entries = [];
        for (var i = 0; i < rawEntries.length; i++) {
          var e = rawEntries[i];
          if (e && !e.hidden) dirState.entries.push(e);
        }
        var sh = findOpenShellByClass('dsh-new-sheet');
        if (sh) renderNewDirs(null, sh, dirState);
      }, function (err) {
        loadingDir = false;
        toast(ctrl, '读取目录失败：' + errMsg(err));
      });
    }

    function findOpenShellByClass(cls) {
      var all = d.querySelectorAll('.ld-sheet, .ld-modal, .dsh-fb-wrap');
      for (var i = all.length - 1; i >= 0; i--) {
        if (all[i].classList.contains(cls) || (all[i].querySelector && all[i].querySelector('.' + cls))) return all[i];
      }
      return null;
    }

    var doLoadCatalog = cat ? Promise.resolve(cat) : rpc('session/modelCatalog', {}).catch(function () { return null; });
    doLoadCatalog.then(function (catalogRes) {
      var catObj = catalogRes || ctrl.state.modelCatalog || null;
      if (catalogRes && !ctrl.state.modelCatalog) {
        ctrl.state.modelCatalog = catObj;
        if (catalogRes.groups && Array.isArray(catalogRes.groups)) {
          var extraOpts = '';
          var mi = 0;
          for (var i = 0; i < catObj.groups.length; i++) {
            var g = catObj.groups[i];
            if (!g || !Array.isArray(g.models) || !g.models.length) continue;
            extraOpts += '<optgroup label="' + escAttr(g.name || g.id || '') + '">';
            for (var j = 0; j < g.models.length; j++) {
              var m = g.models[j];
              if (!m) continue;
              var key = 'm' + (mi++);
              modelMap[key] = { provider: g.id, model: m.id };
              extraOpts += '<option value="' + key + '">' + esc(m.name || m.id) + '</option>';
            }
            extraOpts += '</optgroup>';
          }
          if (extraOpts) {
            var om = optsHtml;
            optsHtml = '<option value="">默认模型</option>' + extraOpts;
          }
        }
      }
      lsSheet({
        title: '新建本机 DSH 会话',
        cls: 'dsh-new-sheet',
        html: '<div class="dsh-pop-form dsh-new-form">' +
            '<div class="dsh-fld"><label>工作目录（可选）</label>' +
              '<div class="dsh-key-row">' +
                '<input type="text" name="dshNewCwd" placeholder="留空使用默认目录" autocomplete="off">' +
                '<button type="button" data-dsh="browse-cwd">浏览…</button>' +
              '</div>' +
            '</div>' +
            '<div class="dsh-cwd-browser" hidden>' +
              '<div class="dsh-cwd-cur"></div>' +
              '<div class="dsh-cwd-dirs"></div>' +
              '<div><button type="button" data-dsh="use-cwd">使用当前目录</button></div>' +
            '</div>' +
            '<div class="dsh-fld"><label>初始模型（可选）</label>' +
              '<select name="dshNewModel">' + optsHtml + '</select>' +
            '</div>' +
            '<div class="dsh-pop-btns">' +
              '<button type="button" id="dshCreateCancel">取消</button>' +
              '<button type="button" id="dshCreateOk" class="dsh-btn-primary">创建并打开</button>' +
            '</div>' +
          '</div>',
        onMount: function (shell, handle) {
          shell.addEventListener('click', function (ev) {
            var t = ev.target;
            while (t && t !== shell) {
              var dsh = t.getAttribute && t.getAttribute('data-dsh');
              var crumbIdx = t.getAttribute && t.getAttribute('data-cwd-crumb');
              var dirIdx = t.getAttribute && t.getAttribute('data-cwd-dir');
              if (crumbIdx !== null && crumbIdx !== undefined) {
                var ci = Number(crumbIdx);
                var cr = dirState.crumbs[ci];
                if (cr) loadDirs(cr.path || '');
                return;
              }
              if (dirIdx !== null && dirIdx !== undefined) {
                var di = Number(dirIdx);
                var de = dirState.entries[di];
                if (de) loadDirs(de.path || '');
                return;
              }
              if (dsh === 'browse-cwd') {
                var br = shell.querySelector('.dsh-cwd-browser');
                if (br) {
                  br.hidden = !br.hidden;
                  if (!br.hidden) loadDirs(dirState.path || '');
                }
                return;
              }
              if (dsh === 'use-cwd') {
                var ciInp = shell.querySelector('[name="dshNewCwd"]');
                if (ciInp && dirState.path) ciInp.value = dirState.path;
                var br2 = shell.querySelector('.dsh-cwd-browser');
                if (br2) br2.hidden = true;
                return;
              }
              if (t.id === 'dshCreateCancel') { handle.close(); return; }
              if (t.id === 'dshCreateOk') {
                if (t.disabled) return;
                var cwdInp = shell.querySelector('[name="dshNewCwd"]');
                var mdlSel = shell.querySelector('[name="dshNewModel"]');
                var cwd = cwdInp ? String(cwdInp.value || '').replace(/^\s+|\s+$/g, '') : '';
                var reqArgs = { request: {} };
                if (cwd) reqArgs.request.cwd = cwd;
                t.disabled = true;
                rpc('session/create', reqArgs).then(function (res) {
                  var newId = res && res.sessionId;
                  if (!newId) throw new Error('未返回会话 ID');
                  var mk = mdlSel ? mdlSel.value : '';
                  var info = mk ? modelMap[mk] : null;
                  var chain = Promise.resolve();
                  if (info) {
                    chain = rpc('session/selectModel', { request: { sessionId: newId, provider: info.provider, model: info.model } }).catch(function () {
                      toast(ctrl, '会话已建，模型设置未生效');
                    });
                  }
                  return chain.then(function () { return newId; });
                }).then(function (newId) {
                  handle.close();
                  loadSessions(ctrl);
                  openSession(ctrl, newId);
                }, function (err) {
                  t.disabled = false;
                  toast(ctrl, '创建会话失败：' + errMsg(err));
                });
                return;
              }
              t = t.parentNode;
            }
          });
        }
      }, ctrl);
    });
  }
  // ---------------- 控制器状态与视图骨架 ----------------
  function freshTerm() {
    return { id: '', shellPath: '', shells: [], status: 'idle', writable: true, screenText: '', error: '', seq: 0 };
  }
  function freshFiles() {
    return { path: '', entries: [], loading: false, error: '', truncated: false, preview: null, pvSeq: 0, crumbTargets: [] };
  }
  function setTimer(ctrl, id) { if (ctrl && ctrl.timers) ctrl.timers.push(id); return id; }
  function clearNamedTimer(ctrl, name) {
    var id = ctrl && ctrl._timers ? ctrl._timers[name] : null;
    if (id) { clearTimeout(id); clearInterval(id); delete ctrl._timers[name]; }
  }
  function after(ctrl, ms, fn) {
    var id = setTimeout(function () {
      if (ctrl && ctrl._timers) {
        for (var k in ctrl._timers) if (ctrl._timers[k] === id) delete ctrl._timers[k];
      }
      if (ctrl && ctrl._destroyed) return;
      fn();
    }, ms);
    setTimer(ctrl, id);
    return id;
  }
  function permText(v) {
    var m = { 'read-only': '只读', 'workspace-write': '工作区写入', 'auto': '自动审批', 'danger-full-access': '完全访问', 'custom': '自定义' };
    return m[v] || (v ? String(v) : '权限');
  }
  function goalPhaseText(p) {
    var m = { active: '进行中', paused: '已暂停', blocked: '受阻', complete: '已完成' };
    return m[p] || String(p || '进行中');
  }
  function normalizeGoal(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var g = (raw.goal && typeof raw.goal === 'object') ? raw.goal : raw;
    if (!g || typeof g !== 'object') return null;
    if (g.id == null && (g.objective == null || g.objective === '')) return null;
    var rounds = raw.roundsStarted != null ? raw.roundsStarted : (g.roundsStarted != null ? g.roundsStarted : 0);
    var n = Number(rounds);
    if (!isFinite(n)) n = 0;
    return {
      id: g.id,
      revision: typeof g.revision === 'number' ? g.revision : (Number(g.revision) || 0),
      objective: g.objective != null ? String(g.objective) : '',
      phase: g.phase || 'active',
      roundsStarted: n,
      maxGoalRounds: g.maxGoalRounds,
      activation: g.activation
    };
  }
  function detectGuideMode(ws) {
    if (!hasBridge()) return 'no-bridge';
    if (ws && typeof ws === 'object' && ws.bundled === false) return 'no-rootfs';
    return 'init';
  }
  function buildSkeleton(ctrl) {
    var root = ctrl.el;
    root.innerHTML =
      '<div data-dsh-view="boot" class="dsh-boot"><div class="dsh-loading">正在检测本机运行环境…</div></div>' +
      '<div data-dsh-view="guide" hidden><div class="dsh-guide-scroll"><div class="dsh-guide-card" data-dsh-guide-box></div></div></div>' +
      '<div data-dsh-view="home" class="dsh-home" hidden>' +
        '<div class="dsh-topbar">' +
          '<button type="button" data-dsh="exit">‹ 返回</button>' +
          '<div class="dsh-bar-title">本机 DSH</div>' +
          '<div style="display:flex;gap:6px;flex-shrink:0">' +
            '<button type="button" data-dsh="open-web">控制台</button>' +
            '<button type="button" data-dsh="refresh">刷新</button>' +
          '</div>' +
        '</div>' +
        '<div class="dsh-home-scroll">' +
          '<div class="dsh-status" data-dsh-home-status></div>' +
          '<div class="dsh-home-alerts" data-dsh-home-alerts hidden></div>' +
          '<div class="dsh-svc-sec"><div class="dsh-svc-recs" data-dsh-svc-recs></div></div>' +
          '<div class="dsh-manual">' +
            '<button type="button" data-dsh="toggle-manual" aria-expanded="false">手填 API / 自定义模型服务</button>' +
            '<div class="dsh-manual-form" id="dshManualForm" hidden>' +
              '<div class="dsh-fld"><label>接口地址 Base URL</label><input type="url" name="dshBase" placeholder="https://api.example.com/v1" autocomplete="off"></div>' +
              '<div class="dsh-fld"><label>接口协议</label><select name="dshApi"><option value="openai-completions">openai-completions</option><option value="openai-responses">openai-responses</option></select></div>' +
              '<div class="dsh-fld"><label>API 密钥</label><div class="dsh-key-row"><input type="password" name="dshKey" placeholder="sk-..." autocomplete="off"><button type="button" data-dsh="toggle-key">显示</button></div></div>' +
              '<div class="dsh-fld"><label>模型名（可选）</label><input type="text" name="dshModel" placeholder="默认自动拉取模型列表" autocomplete="off"></div>' +
              '<button type="button" class="dsh-btn-primary" data-dsh="manual-submit" style="width:100%">验证并导入</button>' +
              '<div class="dsh-manual-err" data-dsh-manual-err></div>' +
            '</div>' +
          '</div>' +
          '<div class="dsh-sess-sec">' +
            '<div class="dsh-sess-head">' +
              '<span class="dsh-sess-t">会话</span><span class="dsh-s-count" data-dsh-s-count></span>' +
              '<input type="search" class="dsh-sess-search" data-dsh-search placeholder="搜索会话标题或目录" autocomplete="off">' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                '<button type="button" data-dsh="new-session">新建会话</button>' +
                '<button type="button" data-dsh="toggle-archived">显示归档</button>' +
              '</div>' +
            '</div>' +
            '<div class="dsh-sessions" data-dsh-sessions></div>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div data-dsh-view="chat" class="dsh-chat" hidden>' +
        '<div class="dsh-chat-hd">' +
          '<button type="button" data-dsh="chat-back" aria-label="返回">‹</button>' +
          '<div class="dsh-chat-titles"><div class="dsh-chat-title" data-dsh-chat-title>会话</div><div class="dsh-chat-sub" data-dsh-chat-sub></div></div>' +
          '<div style="display:flex;gap:4px;flex-shrink:0">' +
            '<button type="button" data-dsh="open-files">文件</button>' +
            '<button type="button" data-dsh="open-term">终端</button>' +
            '<button type="button" data-dsh="open-web">控制台</button>' +
          '</div>' +
        '</div>' +
        '<div class="dsh-chips">' +
          '<button type="button" data-dsh="pick-model"><span class="dsh-model-label" data-dsh-model-label>选择模型</span></button>' +
          '<button type="button" data-dsh="pick-permission"><span class="dsh-perm-label" data-dsh-perm-label>权限</span></button>' +
          '<button type="button" data-dsh="new-goal">目标</button>' +
          '<button type="button" data-dsh="open-cmd">命令</button>' +
          '<span class="dsh-running" data-dsh-running hidden>运行中…</span>' +
        '</div>' +
        '<div class="dsh-goal" data-dsh-goal hidden></div>' +
        '<div class="dsh-conn-banner" data-dsh-conn-banner hidden></div>' +
        '<div class="dsh-chat-main">' +
          '<div class="dsh-chat-conv" data-dsh-conv>' +
            '<div class="dsh-msgs" data-dsh-msgs><button type="button" data-dsh="load-older" hidden style="display:block;margin:4px auto">加载更早</button><div class="dsh-msgs-inner" data-dsh-msgs-inner></div></div>' +
            '<div class="dsh-dock"><div class="dsh-approvals" data-dsh-approvals></div><div class="dsh-qs" data-dsh-qs></div></div>' +
            '<div class="dsh-composer">' +
              '<div class="dsh-modes">' +
                '<button type="button" class="dsh-mode on" data-mode="queue">排队</button>' +
                '<button type="button" class="dsh-mode" data-mode="steer">插话</button>' +
                '<span class="dsh-inbox-count" data-dsh-inbox-count hidden></span>' +
              '</div>' +
              '<div class="dsh-input-row">' +
                '<textarea class="dsh-input" id="dshInput" rows="2" placeholder="输入消息…" autocomplete="off"></textarea>' +
                '<button type="button" data-dsh="at-file" title="引用文件">@</button>' +
                '<button type="button" class="dsh-btn-primary" data-dsh="send">发送</button>' +
                '<button type="button" data-dsh="stop">停止</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div data-dsh-sub="files" hidden>' +
            '<div class="dsh-sub-bar" style="padding:8px 12px 0"><button type="button" data-dsh="close-sub">返回对话</button><button type="button" data-dsh="files-root">根目录</button><button type="button" data-dsh="files-up">上一级</button></div>' +
            '<div class="dsh-crumbs" data-dsh-crumbs style="padding:0 12px"></div>' +
            '<div class="dsh-f-status" data-dsh-f-status style="padding:0 12px"></div>' +
            '<div class="dsh-files-wrap" style="padding:0 12px 12px"><div class="dsh-files" data-dsh-files></div>' +
              '<div class="dsh-preview" data-dsh-preview hidden>' +
                '<div class="dsh-pv-hd"><span class="dsh-pv-path" data-dsh-pv-path></span><button type="button" data-dsh="pv-at">@引用</button><button type="button" data-dsh="pv-more">加载后续</button><button type="button" data-dsh="pv-close">关闭</button></div>' +
                '<div class="dsh-pv-status" data-dsh-pv-status></div><pre class="dsh-pv-body" data-dsh-pv-body></pre>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div data-dsh-sub="term" hidden style="padding:8px 12px">' +
            '<div class="dsh-term-bar">' +
              '<select data-term-shell aria-label="选择 Shell"></select>' +
              '<button type="button" data-dsh="term-start">连接终端</button>' +
              '<button type="button" data-dsh="term-stop">关闭终端</button>' +
              '<button type="button" data-dsh="close-sub">返回对话</button>' +
            '</div>' +
            '<div class="dsh-term-status" data-dsh-term-status>未连接</div>' +
            '<pre class="dsh-term-out" data-dsh-term-out></pre>' +
            '<div class="dsh-term-keys">' +
              '<button type="button" data-tkey="esc">Esc</button>' +
              '<button type="button" data-tkey="tab">Tab</button>' +
              '<button type="button" data-tkey="up">↑</button>' +
              '<button type="button" data-tkey="down">↓</button>' +
              '<button type="button" data-tkey="left">←</button>' +
              '<button type="button" data-tkey="right">→</button>' +
              '<button type="button" data-tkey="ctrl-c">Ctrl-C</button>' +
              '<button type="button" data-tkey="ctrl-d">Ctrl-D</button>' +
              '<button type="button" data-tkey="ctrl-z">Ctrl-Z</button>' +
              '<button type="button" data-tkey="ctrl-l">Ctrl-L</button>' +
              '<button type="button" data-tkey="enter">Enter</button>' +
            '</div>' +
            '<div class="dsh-term-inrow"><input type="text" class="dsh-term-in" placeholder="输入命令（回车发送）" autocomplete="off"><button type="button" class="dsh-btn-primary" data-dsh="term-send">发送</button></div>' +
          '</div>' +
        '</div>' +
      '</div>';
    var q = function (sel) { return root.querySelector(sel); };
    ctrl.refs = {
      views: {
        boot: q('[data-dsh-view="boot"]'),
        guide: q('[data-dsh-view="guide"]'),
        home: q('[data-dsh-view="home"]'),
        chat: q('[data-dsh-view="chat"]')
      },
      guideBox: q('[data-dsh-guide-box]'),
      homeStatus: q('[data-dsh-home-status]'),
      homeAlerts: q('[data-dsh-home-alerts]'),
      svcRecs: q('[data-dsh-svc-recs]'),
      manualForm: q('#dshManualForm'),
      manualErr: q('[data-dsh-manual-err]'),
      manualToggleBtn: q('[data-dsh="toggle-manual"]'),
      sCount: q('[data-dsh-s-count]'),
      archToggle: q('[data-dsh="toggle-archived"]'),
      sessionsBox: q('[data-dsh-sessions]'),
      chatTitle: q('[data-dsh-chat-title]'),
      chatSub: q('[data-dsh-chat-sub]'),
      modelLabel: q('[data-dsh-model-label]'),
      permLabel: q('[data-dsh-perm-label]'),
      running: q('[data-dsh-running]'),
      goal: q('[data-dsh-goal]'),
      connBanner: q('[data-dsh-conn-banner]'),
      conv: q('[data-dsh-conv]'),
      msgs: q('[data-dsh-msgs]'),
      msgsInner: q('[data-dsh-msgs-inner]'),
      loadOlder: q('[data-dsh="load-older"]'),
      approvalsBox: q('[data-dsh-approvals]'),
      qsBox: q('[data-dsh-qs]'),
      modeQueue: q('[data-mode="queue"]'),
      modeSteer: q('[data-mode="steer"]'),
      input: q('#dshInput'),
      inboxCount: q('[data-dsh-inbox-count]'),
      filesBox: q('[data-dsh-files]'),
      crumbs: q('[data-dsh-crumbs]'),
      fStatus: q('[data-dsh-f-status]'),
      preview: q('[data-dsh-preview]'),
      pvPath: q('[data-dsh-pv-path]'),
      pvStatus: q('[data-dsh-pv-status]'),
      pvBody: q('[data-dsh-pv-body]'),
      pvMore: q('[data-dsh="pv-more"]'),
      termShell: q('[data-term-shell]'),
      termStatus: q('[data-dsh-term-status]'),
      termOut: q('[data-dsh-term-out]'),
      termStart: q('[data-dsh="term-start"]'),
      termIn: q('.dsh-term-in'),
      subs: {
        files: q('[data-dsh-sub="files"]'),
        term: q('[data-dsh-sub="term"]')
      }
    };
  }
  function renderViews(ctrl) {
    var st = ctrl.state;
    var keys = ['boot', 'guide', 'home', 'chat'];
    for (var i = 0; i < keys.length; i++) {
      var v = ctrl.refs.views[keys[i]];
      if (v) v.hidden = st.view !== keys[i];
    }
    if (st.view === 'guide') renderGuide(ctrl);
    if (st.view === 'home') { renderHomeStatus(ctrl); renderHomeAlerts(ctrl); renderSvcCards(ctrl); renderSessions(ctrl); }
    if (st.view === 'chat') { renderHeaderBits(ctrl); renderGoal(ctrl); renderSubview(ctrl); renderMessages(ctrl); renderApprovals(ctrl); renderQuestions(ctrl); }
  }
  function renderAll(ctrl) {
    if (!ctrl || ctrl._destroyed) return;
    renderViews(ctrl);
  }
  function renderGuide(ctrl) {
    var st = ctrl.state;
    var box = ctrl.refs.guideBox;
    if (!box) return;
    var mode = st.guideMode || 'init';
    var h = '<div class="dsh-guide-title">本机 DSH</div>';
    if (mode === 'no-bridge') {
      h += '<div class="dsh-guide-desc">当前环境未检测到本机原生桥接（Native.workOp 不可用），暂时无法直接连接手机本机引擎。你可以前往「电脑任务」连接电脑上的 DSH。</div>' +
        '<div class="dsh-guide-btns">' +
          '<button type="button" class="dsh-btn-primary" data-dsh="go-remote">去电脑任务（Remote）</button>' +
          '<button type="button" data-dsh="guide-retry">重新检测</button>' +
        '</div>';
    } else if (mode === 'no-rootfs') {
      h += '<div class="dsh-guide-desc">当前安装包为精简包，未内置 Linux 运行环境（rootfs 约需 1.6 GB 存储空间）。建议安装完整版或前往「电脑任务」连接电脑端 DSH；若引擎已在设备上就绪，也可强制尝试连接。</div>' +
        '<div class="dsh-guide-btns">' +
          '<button type="button" class="dsh-btn-primary" data-dsh="go-remote">去电脑任务（Remote）</button>' +
          '<button type="button" data-dsh="force-connect">仍尝试连接本机</button>' +
          '<button type="button" data-dsh="guide-retry">重新检测</button>' +
        '</div>';
    } else {
      var pctTxt = st.guidePct != null ? (String(st.guidePct) + '%') : '';
      var indet = st.guidePct == null ? ' is-indeterminate' : '';
      var width = st.guidePct != null ? (' style="width:' + Math.max(0, Math.min(100, st.guidePct)) + '%"') : '';
      var statusTxt;
      if (st.connecting) {
        var phaseTxt = (st.conn && st.conn.installPhase) ? String(st.conn.installPhase) : '';
        if (!phaseTxt) phaseTxt = '正在启动本机 DSH 引擎';
        statusTxt = pctTxt ? (phaseTxt + ' ' + pctTxt) : (phaseTxt + '…');
      } else {
        statusTxt = (st.conn && st.conn.ready) ? '引擎就绪' : '等待连接';
      }
      var descTxt = (st.conn && st.conn.linuxReady)
        ? 'Linux 运行环境已就绪，点击下方按钮即可启动本机 DSH 引擎。连接后可进行本机会话对话、审批、文件与终端操作。'
        : '首次初始化 Linux 运行环境需预留约 1.6 GB 存储空间，建议在 Wi-Fi 下保持前台完成。连接本机引擎后可进行本机会话对话、审批、文件与终端操作。';
      h += '<div class="dsh-guide-desc">' + descTxt + '</div>' +
        '<div class="dsh-progress"><div class="dsh-progress-track"><div class="dsh-progress-fill' + indet + '"' + width + '></div></div><div class="dsh-progress-text">' + esc(statusTxt) + '</div></div>' +
        '<div class="dsh-guide-btns">' +
          '<button type="button" class="dsh-btn-primary" data-dsh="connect"' + (st.connecting ? ' disabled' : '') + '>' + (st.connecting ? '正在启动…' : (st.guideErr ? '重试连接' : '启动并连接本机 DSH')) + '</button>' +
          '<button type="button" data-dsh="go-remote">去电脑任务（Remote）</button>' +
          '<button type="button" data-dsh="guide-retry">刷新状态</button>' +
        '</div>' +
        '<div class="dsh-guide-err"' + (st.guideErr ? '' : ' hidden') + '>' + esc(st.guideErr || '') + '</div>';
    }
    box.innerHTML = h;
  }
  function renderHomeStatus(ctrl) {
    var st = ctrl.state;
    var box = ctrl.refs.homeStatus;
    if (!box) return;
    var connected = !!(st.conn && st.conn.ready && st.conn.connected !== false);
    var dotCls = connected ? 'is-ok' : ((st.wantConnected && (st.connecting || reconn.timer || st.reconnecting)) ? 'is-warn' : 'is-err');
    var txt = '';
    if (connected) {
      txt = '本机引擎已连接';
      if (st.conn.port) txt += ' · 端口 ' + st.conn.port;
      else if (st.conn.origin) txt += ' · ' + st.conn.origin;
    } else if (st.wantConnected && (reconn.timer || st.connecting || st.reconnecting)) {
      txt = '连接已断开，正在重连（第 ' + Math.max(1, reconn.attempt + 1) + ' 次）…';
    } else {
      txt = st.wantConnected === false ? '已断开连接' : ('未连接' + (st.lastConnError ? '：' + st.lastConnError : ''));
    }
    var btn = connected ? '<button type="button" data-dsh="disconnect">断开</button>' : '<button type="button" data-dsh="reconnect">立即重连</button>';
    box.innerHTML = '<span class="dsh-status-dot ' + dotCls + '"></span><span class="dsh-status-text" style="flex:1;min-width:0">' + esc(txt) + '</span>' + btn;
  }
  function sessionIdsPending() {
    var sids = {};
    var k;
    for (k in approvals) {
      if (Object.prototype.hasOwnProperty.call(approvals, k) && approvals[k]) {
        var sid = String(approvals[k].sessionId || '');
        if (sid) sids[sid] = true;
      }
    }
    for (k in questions) {
      if (Object.prototype.hasOwnProperty.call(questions, k) && questions[k]) {
        var sid2 = String(questions[k].sessionId || '');
        if (sid2) sids[sid2] = true;
      }
    }
    var out = [];
    for (k in sids) if (Object.prototype.hasOwnProperty.call(sids, k) && sids[k]) out.push(k);
    return out;
  }
  function renderHomeAlerts(ctrl) {
    var box = ctrl && ctrl.refs && ctrl.refs.homeAlerts;
    if (!box) return;
    var n = Object.keys(approvals).length + Object.keys(questions).length;
    if (!n) { box.hidden = true; box.innerHTML = ''; return; }
    var sids = sessionIdsPending();
    var btns = '';
    for (var i = 0; i < sids.length && i < 6; i++) {
      btns += '<button type="button" data-ap-go="' + escAttr(sids[i]) + '">处理会话 ' + esc(sids[i].slice(0, 8)) + '</button>';
    }
    box.hidden = false;
    box.innerHTML = '<div>有 ' + n + ' 项待处理的审批或提问</div>' + (btns ? '<div class="dsh-alert-btns">' + btns + '</div>' : '');
  }
  function renderHeaderBits(ctrl) {
    if (!ctrl || ctrl._destroyed || !ctrl.refs || !ctrl.refs.chatTitle) return;
    var st = ctrl.state;
    var title = st.curTitle;
    if (!title) {
      for (var i = 0; i < st.sessions.length; i++) {
        if (sessionIdOf(st.sessions[i]) === st.curId) { title = sessionTitle(st.sessions[i]); break; }
      }
    }
    ctrl.refs.chatTitle.textContent = title || (st.curId ? String(st.curId).slice(0, 8) : '会话');
    ctrl.refs.chatSub.textContent = st.cwd ? String(st.cwd) : '';
    ctrl.refs.modelLabel.textContent = st.modelLabel || '选择模型';
    ctrl.refs.permLabel.textContent = st.permLabel || permText(st.permValue);
    ctrl.refs.running.hidden = !st.running;
    var mq = ctrl.refs.modeQueue, ms = ctrl.refs.modeSteer;
    if (mq) mq.classList.toggle('on', st.promptMode !== 'steer');
    if (ms) ms.classList.toggle('on', st.promptMode === 'steer');
    if (ctrl.refs.connBanner) {
      var down = !(st.conn && st.conn.ready && st.conn.connected !== false);
      ctrl.refs.connBanner.hidden = !down;
      if (down) ctrl.refs.connBanner.textContent = st.wantConnected === false ? '连接已断开（已手动断开）' : '连接已断开，正在尝试重连…';
    }
    if (ctrl.refs.inboxCount) {
      var ic = st.pendingPrompts.length;
      ctrl.refs.inboxCount.hidden = !ic;
      ctrl.refs.inboxCount.textContent = ic ? (ic + ' 条待确认') : '';
    }
  }
  function renderGoal(ctrl) {
    var box = ctrl && ctrl.refs && ctrl.refs.goal;
    if (!box) return;
    var g = ctrl.state.goal;
    if (!g) { box.hidden = true; box.innerHTML = ''; return; }
    var acts = '';
    if (g.phase === 'active') acts += '<button type="button" data-dsh="goal-pause">暂停</button>';
    else if (g.phase === 'paused' || g.phase === 'blocked') acts += '<button type="button" data-dsh="goal-resume">恢复</button>';
    acts += '<button type="button" data-dsh="goal-edit">编辑</button><button type="button" data-dsh="goal-clear">清除</button>';
    box.hidden = false;
    box.innerHTML = '<div class="dsh-goal-top"><span class="dsh-goal-phase">' + esc(goalPhaseText(g.phase)) + ' · 第 ' + esc(g.roundsStarted || 0) + ' 轮' + (g.maxGoalRounds ? '/' + esc(g.maxGoalRounds) + ' 轮' : '') + '</span></div>' +
      '<div class="dsh-goal-obj">' + esc(g.objective || '') + '</div>' +
      '<div class="dsh-goal-acts">' + acts + '</div>';
  }
  function workStateSync() {
    try {
      if (w.Native && isFn(w.Native.workState)) {
        var r = w.Native.workState();
        if (typeof r === 'string' && r) { try { return JSON.parse(r); } catch (e) { return null; } }
        if (r && typeof r === 'object') return r;
      }
    } catch (e2) {}
    return null;
  }
  function stopProgressPoll(ctrl) {
    clearNamedTimer(ctrl, 'progPoll');
    ctrl._pollInFlight = null;
    if (ctrl && ctrl._progIv) { clearInterval(ctrl._progIv); ctrl._progIv = null; }
  }
  function startProgressPoll(ctrl) {
    stopProgressPoll(ctrl);
    function tick() {
      if (ctrl._destroyed || !ctrl.state.connecting) { stopProgressPoll(ctrl); return; }
      if (ctrl._pollInFlight) return;
      var ticket = ctrl._pollInFlight = {};
      var ws = workStateSync();
      var pr2 = hasBridge() ? request('dsh_state', {}).catch(function () { return null; }) : Promise.resolve(null);
      Promise.all([Promise.resolve(ws), pr2]).then(function (arr) {
        // A final state read can arrive after connect succeeded or a new run began.
        if (ctrl._pollInFlight !== ticket || ctrl._destroyed || !ctrl.state.connecting) return;
        ctrl._pollInFlight = null;
        var s2 = arr[1];
        if (s2 && typeof s2 === 'object') {
          for (var k in s2) if (Object.prototype.hasOwnProperty.call(s2, k) && s2[k] !== undefined) ctrl.state.conn[k] = s2[k];
        }
        if (s2 && s2.progress != null) {
          var pg = Number(s2.progress);
          // Android reports whole percentages. Only legacy fractional
          // progress strictly between zero and one needs conversion.
          if (isFinite(pg)) ctrl.state.guidePct = Math.max(0, Math.min(100, Math.round(pg > 0 && pg < 1 ? pg * 100 : pg)));
        } else if (s2 && typeof s2 === 'object') {
          ctrl.state.guidePct = null;
        }
        if (ctrl.state.view === 'guide') renderGuide(ctrl);
        if (!ctrl.state.connecting) stopProgressPoll(ctrl);
      }, function () { if (ctrl._pollInFlight === ticket) ctrl._pollInFlight = null; });
    }
    tick();
    ctrl._progIv = setInterval(tick, 1500);
    setTimer(ctrl, ctrl._progIv);
  }
  function initDetect(ctrl) {
    var st = ctrl.state;
    if (st.connecting) return Promise.resolve();
    var ticket = ctrl._engineRequest = {};
    if (!hasBridge()) {
      st.guideMode = 'no-bridge';
      st.connecting = false;
      stopProgressPoll(ctrl);
      if (st.view === 'boot' || st.view === 'guide') st.view = 'guide';
      renderViews(ctrl);
      return Promise.resolve();
    }
    return request('dsh_state', {}).then(function (s) {
      if (ctrl._destroyed || ctrl._engineRequest !== ticket) return;
      if (s && typeof s === 'object') {
        for (var k in s) if (Object.prototype.hasOwnProperty.call(s, k) && s[k] !== undefined) st.conn[k] = s[k];
        if (s.clientId) moduleClientId = String(s.clientId);
      }
    }, function () { return null; }).then(function () {
      if (ctrl._destroyed || ctrl._engineRequest !== ticket) return;
      var ws = workStateSync();
      st.guideMode = detectGuideMode(ws);
      var connected = !!(st.conn && st.conn.ready && st.conn.connected !== false);
      if (st.view === 'boot' || st.view === 'guide') {
        if (connected && st.wantConnected !== false) {
          st.connecting = false;
          stopProgressPoll(ctrl);
          st.view = 'home';
          loadSessions(ctrl);
        } else {
          st.connecting = false;
          stopProgressPoll(ctrl);
          st.view = 'guide';
        }
      }
      renderViews(ctrl);
      if (ctrl.opts && ctrl.opts.autoConnect === true && st.wantConnected !== false && !connected && st.guideMode === 'init' && !st.connecting) connectEngine(ctrl);
    });
  }
  function connectEngine(ctrl) {
    var st = ctrl.state;
    if (st.connecting) return Promise.resolve(null);
    var ticket = ctrl._engineRequest = {};
    st.connecting = true;
    st.wantConnected = true;
    wantConnectedGlobal = true;
    st.conn.lastError = '';
    st.guideErr = '';
    st.guidePct = null;
    if (st.view !== 'chat') {
      st.guideMode = 'init';
      st.view = 'guide';
      renderViews(ctrl);
      startProgressPoll(ctrl);
    }
    return request('dsh_connect', {}).then(function (res) {
      if (ctrl._destroyed || ctrl._engineRequest !== ticket || !st.wantConnected) return null;
      st.connecting = false;
      stopProgressPoll(ctrl);
      st.guidePct = null;
      res = res || {};
      for (var k in res) if (Object.prototype.hasOwnProperty.call(res, k) && res[k] !== undefined) st.conn[k] = res[k];
      st.conn.ready = true;
      st.conn.connected = true;
      if (res.clientId) { st.clientId = String(res.clientId); moduleClientId = st.clientId; }
      st.lastConnError = '';
      clearReconnectAll();
      reconn.attempt = 0;
      if (st.view !== 'chat') {
        st.view = 'home';
        renderViews(ctrl);
        loadSessions(ctrl);
      } else {
        renderHeaderBits(ctrl);
        if (st.curId) sendFollow(ctrl, st.curId);
        loadProjections(ctrl);
      }
      return res;
    }, function (err) {
      if (ctrl._destroyed || ctrl._engineRequest !== ticket || !st.wantConnected) return null;
      st.connecting = false;
      stopProgressPoll(ctrl);
      st.guidePct = null;
      var msg = errMsg(err);
      st.conn.ready = false;
      st.conn.connected = false;
      st.conn.lastError = msg;
      st.lastConnError = msg;
      if (st.view !== 'chat') {
        st.view = 'guide';
        st.guideMode = 'init';
        st.guideErr = msg;
        renderViews(ctrl);
      } else {
        renderHeaderBits(ctrl);
        toast(ctrl, '连接失败：' + msg);
      }
      return null;
    });
  }
  function manualDisconnect(ctrl) {
    var st = ctrl.state;
    ctrl._engineRequest = null;
    st.wantConnected = false;
    wantConnectedGlobal = false;
    clearReconnectAll();
    st.connecting = false;
    stopProgressPoll(ctrl);
    var oldId = st.curId;
    if (oldId) {
      request('dsh_unfollow', { sessionId: oldId }).catch(function () {});
      st.curId = null;
    }
    st.following = false;
    st.conn.ready = false;
    st.conn.connected = false;
    st.guideMode = 'init';
    st.view = 'guide';
    renderViews(ctrl);
    request('dsh_disconnect', {}).then(function () {
      if (!ctrl._destroyed && st.wantConnected === false) { st.conn.ready = false; st.conn.connected = false; }
    }, function (err) {
      if (!ctrl._destroyed) toast(ctrl, '本机断开失败（已本地断开）：' + errMsg(err));
    });
  }
  function clearReconnectAll() {
    if (reconn.timer) { clearTimeout(reconn.timer); reconn.timer = null; }
    reconn.busy = false;
    reconn.owner = null;
  }
  function scheduleReconnect(ctrl) {
    var st = ctrl.state;
    if (ctrl._destroyed || st.wantConnected === false || wantConnectedGlobal === false) return;
    if (st.connecting || reconn.timer || reconn.busy) return;
    reconn.owner = ctrl;
    var delay = Math.min(30000, Math.pow(2, Math.min(5, reconn.attempt)) * 1000);
    if (reconn.attempt === 0 && delay > 1200) delay = 1000;
    reconn.timer = setTimeout(function () {
      reconn.timer = null;
      if (ctrl._destroyed || st.wantConnected === false) return;
      // A foreground connect, disconnect or teardown supersedes this callback.
      var ticket = reconn.busy = {};
      request('dsh_connect', {}).then(function (res) {
        if (reconn.busy !== ticket) return;
        reconn.busy = false;
        reconn.owner = null;
        reconn.attempt = 0;
        if (ctrl._destroyed) return;
        res = res || {};
        for (var k in res) if (Object.prototype.hasOwnProperty.call(res, k) && res[k] !== undefined) st.conn[k] = res[k];
        st.conn.ready = true;
        st.conn.connected = true;
        if (res.clientId) { st.clientId = String(res.clientId); moduleClientId = st.clientId; }
        st.lastConnError = '';
        renderHeaderBits(ctrl);
        renderHomeStatus(ctrl);
        if (st.view === 'chat' && st.curId) {
          sendFollow(ctrl, st.curId);
          loadProjections(ctrl);
        }
        if (st.view === 'home') loadSessions(ctrl);
      }, function (err) {
        if (reconn.busy !== ticket) return;
        reconn.busy = false;
        reconn.owner = null;
        reconn.attempt = (reconn.attempt || 0) + 1;
        if (ctrl._destroyed) return;
        st.lastConnError = errMsg(err);
        renderHeaderBits(ctrl);
        renderHomeStatus(ctrl);
        scheduleReconnect(ctrl);
      });
    }, delay);
    setTimer(ctrl, reconn.timer);
  }
  function onEngineDisconnected(ctrl, msg) {
    var st = ctrl.state;
    st.conn.ready = false;
    st.conn.connected = false;
    if (msg) st.lastConnError = String(msg);
    if (st.view === 'chat') renderHeaderBits(ctrl);
    if (st.view === 'home') renderHomeStatus(ctrl);
    if (st.wantConnected !== false && wantConnectedGlobal !== false) scheduleReconnect(ctrl);
  }
  function closeTermState(ctrl) {
    var t = ctrl.state.term;
    if (t && t.id) {
      var tid = t.id;
      delete moduleTermMap[tid];
      request('dsh_term_close', { id: tid }).catch(function () {});
    }
    ctrl.state.term = freshTerm();
    if (ctrl.refs && ctrl.refs.termOut) ctrl.refs.termOut.textContent = '';
  }
  function sendFollow(ctrl, sid) {
    var st = ctrl.state;
    st.following = true;
    return request('dsh_follow', { sessionId: sid, maxMessages: 80 }).then(function () {
      if (!ctrl._destroyed && st.curId === sid) { st.following = true; st.followErr = ''; renderMessages(ctrl); }
    }, function (err) {
      if (!ctrl._destroyed && st.curId === sid) {
        st.following = false;
        st.followErr = errMsg(err);
        renderMessages(ctrl);
      }
    });
  }
  function openSession(ctrl, sid) {
    if (!ctrl || ctrl._destroyed) return;
    sid = String(sid || '');
    if (!sid) return;
    var st = ctrl.state;
    if (st.curId && st.curId !== sid) {
      var oldId = st.curId;
      request('dsh_unfollow', { sessionId: oldId }).catch(function () {});
      closeTermState(ctrl);
    } else if (st.curId && st.curId === sid && st.term.id) {
      closeTermState(ctrl);
    }
    clearNamedTimer(ctrl, 'followRetry');
    st.curId = sid;
    st.lastSessionId = sid;
    st.view = 'chat';
    st.subview = '';
    st.eventsBySeq = {};
    st.drafts = {};
    st.draftOrder = [];
    st.pendingPrompts = [];
    st.cursor = -1;
    st.hasMore = false;
    st.hasSnapshot = false;
    st.projections = { values: {} };
    st.goal = null;
    st.running = false;
    st.cwd = '';
    st.curTitle = '';
    st.modelLabel = '选择模型';
    st.permValue = '';
    st.permLabel = '权限';
    st.followErr = '';
    st.followRetries = 0;
    st.loadingOlder = false;
    st.files = freshFiles();
    st.term = freshTerm();
    st.shells = [];
    for (var i = 0; i < st.sessions.length; i++) {
      if (sessionIdOf(st.sessions[i]) === sid) {
        st.curTitle = sessionTitle(st.sessions[i]);
        st.cwd = st.sessions[i].cwd || '';
        var ms = st.sessions[i].modelSelection;
        if (ms && ms.model) st.modelLabel = ms.model;
        break;
      }
    }
    renderViews(ctrl);
    sendFollow(ctrl, sid);
    loadProjections(ctrl);
    loadShells(ctrl);
    rpc('goals/get', { agentId: sid }).then(function (g) {
      if (ctrl._destroyed || st.curId !== sid) return;
      var ng = normalizeGoal(g);
      if (ng) { st.goal = ng; renderGoal(ctrl); }
    }, function () {});
    rpc('permissionPresets/catalog', {}).then(function (res) {
      if (ctrl._destroyed || st.curId !== sid) return;
      if (res && Array.isArray(res.items)) st.permItems = res.items;
      else if (Array.isArray(res)) st.permItems = res;
    }, function () {});
  }
  function closeSubview(ctrl) {
    if (!ctrl || ctrl._destroyed) return;
    if (!ctrl.state.subview) return;
    ctrl.state.subview = '';
    renderSubview(ctrl);
  }
  function closeChat(ctrl) {
    if (!ctrl || ctrl._destroyed) return;
    var st = ctrl.state;
    var sid = st.curId;
    if (sid) request('dsh_unfollow', { sessionId: sid }).catch(function () {});
    closeTermState(ctrl);
    clearNamedTimer(ctrl, 'msgThrottle');
    clearNamedTimer(ctrl, 'projDebounce');
    clearNamedTimer(ctrl, 'termOutThrottle');
    clearNamedTimer(ctrl, 'followRetry');
    st.curId = null;
    st.subview = '';
    st.following = false;
    st.drafts = {};
    st.draftOrder = [];
    st.pendingPrompts = [];
    st.view = 'home';
    renderViews(ctrl);
    if (st.conn && st.conn.ready) loadSessions(ctrl);
  }

  // ---------------- 投影、消息、流与工具渲染 ----------------
  function applyProjectionsValues(ctrl, values) {
    var st = ctrl.state;
    if (!values || typeof values !== 'object') return;
    var cur = st.projections && st.projections.values ? st.projections.values : {};
    for (var k in values) if (Object.prototype.hasOwnProperty.call(values, k)) cur[k] = values[k];
    st.projections = { values: cur };
    if (cur.title) st.curTitle = String(cur.title);
    if (cur.goal !== undefined) {
      st.goal = normalizeGoal(cur.goal);
    }
    var perm = cur.permissions || cur.permission;
    if (typeof perm === 'string' && perm) { st.permValue = perm; st.permLabel = permText(perm); }
    else if (perm && perm.currentValue) { st.permValue = String(perm.currentValue); st.permLabel = permText(st.permValue); }
    if (cur.modelSelection) {
      var ms0 = cur.modelSelection;
      var mSel = ms0.model ? ms0 : (ms0.next || ms0.lastUsed);
      if (mSel && mSel.model) st.modelLabel = String(mSel.model);
    }
  }

  function loadProjections(ctrl) {
    if (!ctrl || ctrl._destroyed || !ctrl.state.curId) return Promise.resolve(null);
    var sid = ctrl.state.curId;
    return rpc('session/projections', { request: { sessionId: sid } }).then(function (res) {
      if (ctrl._destroyed || ctrl.state.curId !== sid) return null;
      if (res && res.values) applyProjectionsValues(ctrl, res.values);
      renderHeaderBits(ctrl);
      renderGoal(ctrl);
      return res;
    }, function () { return null; });
  }

  function scheduleProjectionsRefresh(ctrl) {
    if (!ctrl || ctrl._destroyed || !ctrl.state.curId) return;
    clearNamedTimer(ctrl, 'projDebounce');
    var id = setTimeout(function () {
      delete ctrl._timers.projDebounce;
      if (ctrl._destroyed || !ctrl.state.curId || ctrl._projInFlight) return;
      ctrl._projInFlight = true;
      var sid = ctrl.state.curId;
      loadProjections(ctrl).then(function () {
        ctrl._projInFlight = false;
        if (!ctrl._destroyed && ctrl.state.curId === sid && ctrl._projAgain) {
          ctrl._projAgain = false;
          scheduleProjectionsRefresh(ctrl);
        }
      }, function () { ctrl._projInFlight = false; });
    }, 350);
    ctrl._timers.projDebounce = id;
    setTimer(ctrl, id);
  }

  function partText(arr) {
    if (!Array.isArray(arr)) return '';
    var out = [];
    function walk(a) {
      for (var i = 0; i < a.length; i++) {
        var p = a[i];
        if (p == null) continue;
        if (typeof p === 'string') { out.push(p); continue; }
        if (typeof p.text === 'string') out.push(p.text);
        else if (Array.isArray(p.content)) walk(p.content);
        else if (typeof p.text === 'object' && p.text !== null && typeof p.text.value === 'string') out.push(p.text.value);
      }
    }
    walk(arr);
    return out.join('\n');
  }

  function dataMessage(d) { return (d && d.message && typeof d.message === 'object') ? d.message : (d || {}); }

  function toolInfoOf(d) {
    d = d || {};
    var c = d.call && typeof d.call === 'object' ? d.call : {};
    var id = d.callId || c.id || d.id || '';
    var name = d.name || d.toolName || c.name || 'tool';
    var args = d.arguments != null ? d.arguments : (d.args != null ? d.args : (d.argumentsJson != null ? d.argumentsJson : (c.arguments != null ? c.arguments : '')));
    if (typeof args !== 'string') { try { args = JSON.stringify(args, null, 2); } catch (e) { args = String(args); } }
    return { id: String(id || ''), name: String(name || 'tool'), args: String(args || '') };
  }

  function toolResultOf(ev) {
    var d = ev && ev.data ? ev.data : {};
    var m = dataMessage(d);
    var id = d.toolCallId || d.callId || m.toolCallId || '';
    var text = partText(m.content || d.content);
    if (!text && typeof d.text === 'string') text = d.text;
    if (!text && typeof d.output === 'string') text = d.output;
    if (!text && d.error) text = errMsg(d.error);
    var isErr = !!(d.isError || m.isError || d.error);
    if (Array.isArray(m.content)) {
      for (var i = 0; i < m.content.length; i++) {
        var p = m.content[i];
        if (p && typeof p === 'object' && p.isError) isErr = true;
      }
    }
    return { id: String(id || ''), text: text || (isErr ? '执行失败' : ''), isErr: isErr };
  }

  function toolCardHtml(id, name, args, stateCls, statusTxt, outText, showOut) {
    return '<details class="dsh-tool ' + stateCls + '" data-call-id="' + escAttr(id) + '">' +
      '<summary><span class="dsh-t-name">' + esc(name) + '</span><span class="dsh-t-status ' + (stateCls === 'is-run' ? 'is-run' : (stateCls === 'is-err' ? 'is-err' : 'is-ok')) + '">' + esc(statusTxt) + '</span></summary>' +
      '<div class="dsh-t-body"><div class="dsh-t-args">' + esc(args) + '</div>' + (showOut ? '<div class="dsh-t-out">' + esc(outText || '') + '</div>' : '') + '</div></details>';
  }

  function renderMessages(ctrl) {
    if (!ctrl || ctrl._destroyed || !ctrl.refs || !ctrl.refs.msgsInner) return;
    var st = ctrl.state;
    var box = ctrl.refs.msgs;
    var inner = ctrl.refs.msgsInner;
    var nearBottom = true;
    if (box && box.scrollHeight > box.clientHeight) nearBottom = (box.scrollHeight - box.scrollTop - box.clientHeight) < 90;
    var h = '';
    if (!st.hasSnapshot && !Object.keys(st.eventsBySeq).length && !st.followErr) {
      h += '<div class="dsh-loading">正在加载会话…</div>';
    }
    if (st.followErr) {
      h += '<div class="dsh-follow-err">加载失败：' + esc(st.followErr) + ' <button type="button" data-dsh="retry-follow">重试</button></div>';
    }
    var byCall = {}, toolCallIds = {};
    var seqs = Object.keys(st.eventsBySeq).map(function (x) { return Number(x); }).sort(function (a, b) { return a - b; });
    var i, seq, ev, d, ti, tr;
    for (i = 0; i < seqs.length; i++) {
      ev = st.eventsBySeq[seqs[i]];
      if (!ev) continue;
      if (ev.type === 'tool/call') { ti = toolInfoOf(ev.data); if (ti.id) toolCallIds[ti.id] = true; }
      else if (ev.type === 'tool/result') { tr = toolResultOf(ev); if (tr.id) byCall[tr.id] = tr; }
    }
    var drawnTools = {};
    function drawTool(id, name, args) {
      if (id && drawnTools[id]) return '';
      if (id) drawnTools[id] = true;
      var r = id && byCall[id] ? byCall[id] : null;
      if (r) return toolCardHtml(id, name, args, r.isErr ? 'is-err' : 'is-ok', r.isErr ? '失败' : '完成', r.text, true);
      return toolCardHtml(id, name, args, 'is-run', '执行中', '', false);
    }
    function thinkHtml(reason) {
      if (!reason) return '';
      return '<details class="dsh-think"><summary>思考过程</summary><div class="dsh-think-body">' + esc(reason) + '</div></details>';
    }
    function safeMd(text) {
      var out = mdHtml(text);
      try { if (w.DOMPurify && isFn(w.DOMPurify.sanitize)) out = w.DOMPurify.sanitize(out); } catch (e) {}
      return out;
    }
    var lastTurnErr = '';
    for (i = 0; i < seqs.length; i++) {
      seq = seqs[i];
      ev = st.eventsBySeq[seq];
      if (!ev) continue;
      d = ev.data || {};
      if (ev.type === 'turn/start') {
        lastTurnErr = '';
      } else if (ev.type === 'turn/end') {
        var rsn = d.reason || {};
        lastTurnErr = '';
        if (rsn.kind === 'error') {
          var re = rsn.error || {};
          var fm = re.failure && (re.failure.message || re.failure.code) ? (re.failure.message || re.failure.code) : '';
          lastTurnErr = String(fm || re.message || re.code || '模型请求失败，请检查模型服务与 API Key 配置');
        }
      } else if (ev.type === 'user/message') {
        var m1 = dataMessage(d);
        var txt = partText(m1.content || d.content);
        if (txt) h += '<div class="dsh-msg dsh-msg-user"><div class="dsh-m-body">' + esc(txt) + '</div></div>';
      } else if (ev.type === 'assistant/message') {
        var m2 = dataMessage(d);
        var content = m2.content || d.content || [];
        var texts = [], reasons = [], calls = [];
        if (typeof content === 'string') texts.push(content);
        else if (Array.isArray(content)) {
          for (var j = 0; j < content.length; j++) {
            var p = content[j];
            if (!p) continue;
            if (p.type === 'text') texts.push(p.text || '');
            else if (p.type === 'reasoning') reasons.push(p.text || p.reasoning || '');
            else if (p.type === 'tool-call' || p.type === 'tool_call') calls.push(toolInfoOf(p));
          }
        }
        var btxt = texts.join('\n');
        var rtxt = reasons.join('\n');
        if (btxt || rtxt) h += '<div class="dsh-msg dsh-msg-assistant">' + thinkHtml(rtxt) + (btxt ? '<div class="dsh-m-md">' + safeMd(btxt) + '</div>' : '') + '</div>';
        for (var k = 0; k < calls.length; k++) {
          var c = calls[k];
          if (c.id && toolCallIds[c.id]) continue;
          h += drawTool(c.id, c.name, c.args);
        }
      } else if (ev.type === 'tool/call') {
        ti = toolInfoOf(d);
        h += drawTool(ti.id, ti.name, ti.args);
      }
    }
    var seenD = {};
    for (var di = 0; di < st.draftOrder.length; di++) {
      var dk = st.draftOrder[di];
      if (seenD[dk]) continue;
      seenD[dk] = true;
      var dr = st.drafts[dk];
      if (!dr) continue;
      h += '<div class="dsh-msg dsh-msg-assistant">' + thinkHtml(dr.reasoning || '');
      if (dr.text) h += '<div class="dsh-m-md">' + safeMd(dr.text) + '</div>';
      h += '</div>';
      for (var tj = 0; tj < dr.toolOrder.length; tj++) {
        var tid = dr.toolOrder[tj];
        var tt = dr.tools[tid];
        if (!tt) continue;
        h += toolCardHtml(tid, tt.name || 'tool', tt.args || '', 'is-run', '执行中', '', false);
      }
    }
    for (var pi = 0; pi < st.pendingPrompts.length; pi++) {
      h += '<div class="dsh-msg dsh-msg-user dsh-pending"><div class="dsh-m-body">' + esc(st.pendingPrompts[pi].text) + '</div></div>';
    }
    if (lastTurnErr) {
      h += '<div class="dsh-turn-err">' + esc(lastTurnErr) + '</div>';
    }
    inner.innerHTML = h;
    if (ctrl.refs.loadOlder) ctrl.refs.loadOlder.hidden = !st.hasMore;
    decorateIfPossible(inner);
    if (box && nearBottom) box.scrollTop = box.scrollHeight;
  }

  function scheduleStreamRender(ctrl) {
    if (!ctrl || ctrl._destroyed || ctrl._msgScheduled) return;
    ctrl._msgScheduled = true;
    var id = setTimeout(function () {
      ctrl._msgScheduled = false;
      delete ctrl._timers.msgThrottle;
      if (!ctrl._destroyed) renderMessages(ctrl);
    }, 50);
    ctrl._timers.msgThrottle = id;
    setTimer(ctrl, id);
  }

  function feedChunk(draft, c) {
    if (!draft || !c || typeof c !== 'object') return;
    var t = c.type;
    if (t === 'text-delta') { draft.text += (c.text != null ? String(c.text) : (c.delta != null ? String(c.delta) : '')); }
    else if (t === 'reasoning-delta') { draft.reasoning += (c.text != null ? String(c.text) : (c.delta != null ? String(c.delta) : '')); }
    else if (t === 'tool-call-delta' || t === 'tool_call_delta') {
      var id = String(c.id || c.toolCallId || ('t' + draft.toolOrder.length));
      if (!draft.tools[id]) { draft.tools[id] = { id: id, name: '', args: '' }; draft.toolOrder.push(id); }
      if (c.name) draft.tools[id].name = String(c.name);
      var delta = c.argumentsDelta != null ? c.argumentsDelta : (c.argsDelta != null ? c.argsDelta : '');
      draft.tools[id].args += String(delta || '');
    } else if (t === 'tool-call' || t === 'tool_call') {
      var id2 = String(c.id || c.toolCallId || ('t' + draft.toolOrder.length));
      var args = c.arguments != null ? c.arguments : (c.args || '');
      if (typeof args !== 'string') { try { args = JSON.stringify(args); } catch (e) { args = ''; } }
      if (!draft.tools[id2]) { draft.tools[id2] = { id: id2, name: String(c.name || 'tool'), args: args }; draft.toolOrder.push(id2); }
      else { draft.tools[id2].name = c.name || draft.tools[id2].name; draft.tools[id2].args = args; }
    }
  }

  function expandStreamItem(draft, item) {
    if (!draft || item == null) return;
    if (Array.isArray(item)) { if (item.length >= 2) feedChunk(draft, item[1]); return; }
    if (typeof item !== 'object') return;
    if (item.type === 'text-chunks' && Array.isArray(item.texts)) {
      for (var i = 0; i < item.texts.length; i++) draft.text += String(item.texts[i] || '');
      return;
    }
    if (item.type === 'reasoning-chunks' && Array.isArray(item.texts)) {
      for (var j = 0; j < item.texts.length; j++) draft.reasoning += String(item.texts[j] || '');
      return;
    }
    if (item.type === 'tool-call-chunks' && Array.isArray(item.args)) {
      var id = String(item.id || ('t' + draft.toolOrder.length));
      if (!draft.tools[id]) { draft.tools[id] = { id: id, name: item.name || '', args: '' }; draft.toolOrder.push(id); }
      if (item.name) draft.tools[id].name = String(item.name);
      for (var k = 0; k < item.args.length; k++) draft.tools[id].args += String(item.args[k] || '');
      return;
    }
    if (item.type === 'chunk' || item.chunk) { feedChunk(draft, item.chunk || item); return; }
    feedChunk(draft, item);
  }

  function makeDraft(f) {
    f = f || {};
    return {
      attemptId: String(f.attemptId || ('a' + Date.now())),
      turn: Number(f.turn) || 0,
      step: Number(f.step) || 0,
      startedAfterSeq: Number(f.startedAfterSeq) || 0,
      text: '',
      reasoning: '',
      tools: {},
      toolOrder: [],
      nextIndex: typeof f.nextIndex === 'number' ? f.nextIndex : 0
    };
  }

  function putDraft(ctrl, draft) {
    var st = ctrl.state;
    if (!st.drafts[draft.attemptId]) st.draftOrder.push(draft.attemptId);
    st.drafts[draft.attemptId] = draft;
  }

  function removeDraftAt(ctrl, key) {
    var st = ctrl.state;
    delete st.drafts[key];
    var idx = st.draftOrder.indexOf(key);
    if (idx !== -1) st.draftOrder.splice(idx, 1);
  }

  function handleFollowData(ctrl, data) {
    if (!ctrl || ctrl._destroyed || !data) return;
    var st = ctrl.state;
    if (data.type === 'snapshot') {
      st.eventsBySeq = {};
      var recs = Array.isArray(data.records) ? data.records : [];
      var maxSeq = -1;
      for (var i = 0; i < recs.length; i++) {
        var ev = recs[i] && (recs[i].event || recs[i]);
        if (ev && ev.seq != null && Number(ev.seq) >= 0) {
          var s = Number(ev.seq);
          st.eventsBySeq[s] = ev;
          if (s > maxSeq) maxSeq = s;
        }
      }
      st.cursor = typeof data.cursor === 'number' ? data.cursor : maxSeq;
      st.hasMore = !!data.hasMore;
      st.hasSnapshot = true;
      st.followErr = '';
      if (data.header && data.header.cwd) st.cwd = data.header.cwd;
      if (data.projections && data.projections.values) {
        st.projections = { values: data.projections.values };
        applyProjectionsValues(ctrl, data.projections.values);
      }
      st.drafts = {}; st.draftOrder = []; st.pendingPrompts = [];
      var stream = data.assistantStream;
      var att = stream && stream.activeAttempt;
      if (att && typeof att === 'object') {
        var draft = makeDraft(att);
        var items = Array.isArray(att.stream) ? att.stream : (Array.isArray(att.chunks) ? att.chunks : []);
        for (var j = 0; j < items.length; j++) expandStreamItem(draft, items[j]);
        if (typeof att.nextIndex === 'number') draft.nextIndex = att.nextIndex;
        putDraft(ctrl, draft);
      }
      var vals = st.projections && st.projections.values ? st.projections.values : {};
      if (vals.goal !== undefined) {
        st.goal = normalizeGoal(vals.goal);
      }
      if (vals.running != null) st.running = !!vals.running;
      else {
        var lastT = null;
        for (var k = 0; k < seqsOf(st).length; k++) {
          var e2 = st.eventsBySeq[seqsOf(st)[k]];
          if (e2.type === 'turn/start') lastT = true;
          else if (e2.type === 'turn/end') lastT = false;
        }
        if (lastT != null) st.running = lastT;
      }
      syncListFromState(ctrl);
      renderHeaderBits(ctrl);
      renderGoal(ctrl);
      renderMessages(ctrl);
      return;
    }
    if (data.type === 'event') {
      var ev2 = data.event;
      if (!ev2 || ev2.seq == null) return;
      var seq = Number(ev2.seq);
      st.eventsBySeq[seq] = ev2;
      if (seq > st.cursor) st.cursor = seq;
      st.hasSnapshot = true;
      var d = ev2.data || {};
      var projDirty = false;
      if (ev2.type === 'user/message') {
        var rpcId = (d.source && d.source.rpcId) || (d.message && d.message.source && d.message.source.rpcId) || '';
        var before = st.pendingPrompts.length;
        st.pendingPrompts = st.pendingPrompts.filter(function (p) { return !(rpcId && p.requestId === rpcId); });
        if (st.pendingPrompts.length !== before) projDirty = false;
        renderHeaderBits(ctrl);
        scheduleProjectionsRefresh(ctrl);
      } else if (ev2.type === 'assistant/message' || ev2.type === 'assistant/attempt') {
        var m = dataMessage(d);
        var turn = d.turn != null ? d.turn : m.turn;
        var step = d.step != null ? d.step : m.step;
        var keys = st.draftOrder.slice();
        for (var i2 = 0; i2 < keys.length; i2++) {
          var dr2 = st.drafts[keys[i2]];
          if (!dr2) continue;
          if (turn != null && dr2.turn === Number(turn) && (step == null || dr2.step === Number(step)) && dr2.startedAfterSeq <= seq) removeDraftAt(ctrl, keys[i2]);
        }
        scheduleProjectionsRefresh(ctrl);
      } else if (ev2.type === 'session/title') {
        st.curTitle = String(d.title || d.text || (d.value || ''));
        updateListItemTitle(ctrl, st.curId, st.curTitle);
        renderHeaderBits(ctrl);
        scheduleProjectionsRefresh(ctrl);
      } else if (ev2.type === 'model/selection') {
        var nm = d.model || (d.next && d.next.model) || (d.modelSelection && d.modelSelection.model);
        if (nm) st.modelLabel = String(nm);
        renderHeaderBits(ctrl);
        scheduleProjectionsRefresh(ctrl);
      } else if (ev2.type === 'turn/start') {
        st.running = true;
        updateListRunning(ctrl, st.curId, true);
        renderHeaderBits(ctrl);
      } else if (ev2.type === 'turn/end') {
        st.running = false;
        st.drafts = {}; st.draftOrder = [];
        updateListRunning(ctrl, st.curId, false);
        renderHeaderBits(ctrl);
        scheduleProjectionsRefresh(ctrl);
      } else if (ev2.type === 'goal/change') {
        if (d.operation === 'clear') st.goal = null;
        else st.goal = normalizeGoal(d.goal != null ? d : null);
        renderGoal(ctrl);
      }
      renderMessages(ctrl);
      return;
    }
    if (data.type === 'assistant-stream') {
      var f = data.frame || data;
      var attId = String(f.attemptId || 'att0');
      if (f.type === 'start') {
        var nd = makeDraft(f);
        putDraft(ctrl, nd);
      } else if (f.type === 'chunk') {
        var dr = st.drafts[attId];
        if (!dr) { dr = makeDraft(f); putDraft(ctrl, dr); }
        var idx = typeof f.index === 'number' ? f.index : dr.nextIndex;
        if (idx < dr.nextIndex) return;
        feedChunk(dr, f.chunk);
        dr.nextIndex = idx + 1;
      } else if (f.type === 'end') {
        var kind = f.outcome && f.outcome.kind;
        if (kind && kind !== 'committed') removeDraftAt(ctrl, attId);
        else if (st.drafts[attId]) st.drafts[attId].settling = true;
      }
      scheduleStreamRender(ctrl);
    }
  }

  function seqsOf(st) {
    return Object.keys(st.eventsBySeq).map(function (x) { return Number(x); }).sort(function (a, b) { return a - b; });
  }
  function updateListItemTitle(ctrl, sid, title) {
    for (var i = 0; i < ctrl.state.sessions.length; i++) {
      if (sessionIdOf(ctrl.state.sessions[i]) === sid) {
        var s = ctrl.state.sessions[i];
        s.title = title;
        if (!s.projections) s.projections = { values: { title: title } };
        else { if (!s.projections.values) s.projections.values = {}; s.projections.values.title = title; }
      }
    }
  }
  function updateListRunning(ctrl, sid, running) {
    for (var i = 0; i < ctrl.state.sessions.length; i++) {
      if (sessionIdOf(ctrl.state.sessions[i]) === sid) ctrl.state.sessions[i].running = running;
    }
  }
  function syncListFromState(ctrl) {
    var st = ctrl.state;
    if (st.curTitle) updateListItemTitle(ctrl, st.curId, st.curTitle);
    if (st.running != null && st.curId) updateListRunning(ctrl, st.curId, st.running);
  }

  function loadOlder(ctrl) {
    var st = ctrl.state;
    if (st.loadingOlder || !st.hasMore || !st.curId) return;
    st.loadingOlder = true;
    var seqs = seqsOf(st);
    var minSeq = seqs.length ? seqs[0] : 0;
    var reqObj = {
      address: { kind: 'session', sessionId: st.curId },
      throughSeq: st.cursor > 0 ? st.cursor : 0,
      maxMessages: 50
    };
    if (minSeq > 1) reqObj.beforeSeq = minSeq - 1;
    var oldTop = ctrl.refs.msgs ? ctrl.refs.msgs.scrollTop : 0;
    var oldH = ctrl.refs.msgs ? ctrl.refs.msgs.scrollHeight : 0;
    rpc('session/page', { request: reqObj }).then(function (res) {
      st.loadingOlder = false;
      if (ctrl._destroyed) return;
      res = res || {};
      var recs = Array.isArray(res.records) ? res.records : [];
      for (var i = 0; i < recs.length; i++) {
        var ev = recs[i] && (recs[i].event || recs[i]);
        if (ev && ev.seq != null) {
          var s = Number(ev.seq);
          if (!Object.prototype.hasOwnProperty.call(st.eventsBySeq, s)) st.eventsBySeq[s] = ev;
        }
      }
      st.hasMore = !!res.hasMore;
      renderMessages(ctrl);
      if (ctrl.refs.msgs) ctrl.refs.msgs.scrollTop = oldTop + (ctrl.refs.msgs.scrollHeight - oldH);
    }, function (err) {
      st.loadingOlder = false;
      if (!ctrl._destroyed) toast(ctrl, '加载更早失败：' + errMsg(err));
    });
  }

  function sendPrompt(ctrl) {
    var st = ctrl.state;
    var ta = ctrl.refs.input;
    if (!ta || !st.curId) return;
    var text = String(ta.value || '');
    if (!text.replace(/\s/g, '')) { toast(ctrl, '请输入内容'); return; }
    var requestId = uuid4();
    var mode = st.promptMode === 'steer' ? 'steer' : 'queue';
    ta.value = '';
    st.lastCaret = 0;
    ctrl.lastCaret = 0;
    st.pendingPrompts.push({ requestId: requestId, text: text, ts: Date.now() });
    renderMessages(ctrl);
    renderHeaderBits(ctrl);
    var rejectSend = function (why) {
      for (var i = st.pendingPrompts.length - 1; i >= 0; i--) {
        if (st.pendingPrompts[i].requestId === requestId) st.pendingPrompts.splice(i, 1);
      }
      if (ta && !ta.value) ta.value = text;
      toast(ctrl, '发送失败：' + why);
      renderMessages(ctrl);
      renderHeaderBits(ctrl);
    };
    // The engine may answer ok with accepted:false (busy/duplicate/validation); without this check the bubble waits for a projection that never comes.
    rpc('session/prompt', { request: { sessionId: st.curId, mode: mode, requestId: requestId, content: [{ type: 'text', text: text }] } }).then(function (receipt) {
      if (receipt && receipt.accepted === true) return;
      rejectSend(receipt && receipt.reason ? String(receipt.reason) : '引擎未受理该消息');
    }, function (err) {
      rejectSend(errMsg(err));
    });
  }

  // ---------------- 模型 / 权限 / 命令 / 目标 ----------------
  function permItemsList(ctrl) {
    var base = [
      { value: 'read-only', label: '只读' },
      { value: 'workspace-write', label: '工作区写入' },
      { value: 'auto', label: '自动审批' },
      { value: 'danger-full-access', label: '完全访问（危险）' }
    ];
    var items = [];
    for (var i = 0; i < base.length; i++) {
      items.push({ value: base[i].value, label: base[i].label, group: '权限模式' });
    }
    if (ctrl.state.permValue && ctrl.state.permValue === 'custom') {
      items.push({ value: 'custom', label: '自定义（当前）', group: '权限模式', disabled: true });
    }
    return items;
  }

  function openModelPicker(ctrl) {
    var st = ctrl.state;
    if (!st.curId) return;
    var doOpen = function (cat) {
      var items = [], map = {}, idx = 0;
      if (cat && Array.isArray(cat.groups)) {
        for (var i = 0; i < cat.groups.length; i++) {
          var g = cat.groups[i];
          if (!g || !Array.isArray(g.models)) continue;
          for (var j = 0; j < g.models.length; j++) {
            var m = g.models[j];
            if (!m) continue;
            var key = 'm' + (idx++);
            map[key] = { provider: g.id, model: m.id };
            items.push({ value: key, label: m.name || m.id, sub: m.id, group: g.name || g.id, badge: (st.modelLabel === m.id || st.modelLabel === m.name) ? '当前' : '' });
          }
        }
      }
      if (!items.length) { toast(ctrl, '未获取到模型目录'); return; }
      lsPicker({
        title: '选择模型',
        value: '',
        items: items,
        search: items.length > 8,
        cls: 'dsh-model-picker',
        onPick: function (val) {
          var info = map[val];
          if (!info || !st.curId) return;
          rpc('session/selectModel', { request: { sessionId: st.curId, provider: info.provider, model: info.model } }).then(function () {
            if (ctrl._destroyed) return;
            st.modelLabel = info.model;
            renderHeaderBits(ctrl);
            loadProjections(ctrl);
            toast(ctrl, '已切换模型：' + info.model);
          }, function (err) { toast(ctrl, '切换模型失败：' + errMsg(err)); });
        }
      }, ctrl);
    };
    rpc('session/modelCatalog', {}).then(function (cat) {
      catalogCache = cat; st.modelCatalog = cat;
      doOpen(cat);
    }, function () {
      if (catalogCache || st.modelCatalog) doOpen(catalogCache || st.modelCatalog);
      else toast(ctrl, '未获取到模型目录');
    });
  }

  function doSwitchPermission(ctrl, p) {
    var st = ctrl.state;
    if (!st.curId) return;
    rpc('commands/execute', { agentId: st.curId, line: '/permission ' + p, submittedAttachments: [] }).then(function (res) {
      if (ctrl._destroyed) return;
      if (res && res.result && res.result.kind === 'error') {
        toast(ctrl, '权限切换失败：' + (res.result.text || res.result.message || '权限切换失败')); return;
      }
      st.permValue = p;
      st.permLabel = permText(p);
      if (!st.projections) st.projections = { values: {} };
      if (!st.projections.values) st.projections.values = {};
      if (st.projections.values.permissions && typeof st.projections.values.permissions === 'object') st.projections.values.permissions.currentValue = p;
      else st.projections.values.permissions = p;
      renderHeaderBits(ctrl);
      loadProjections(ctrl);
      toast(ctrl, '权限已切换为 ' + permText(p));
    }, function (err) {
      toast(ctrl, '权限切换失败：' + errMsg(err));
    });
  }

  function switchPermission(ctrl, p) {
    if (p === 'danger-full-access') {
      lsConfirm({
        title: '开启完全访问权限？',
        text: '完全访问将允许模型在本机执行任意文件写入、命令与网络操作，绕过常规沙箱确认。请确认你了解并承担相应风险。',
        okText: '确认开启',
        cancelText: '取消',
        okId: 'dshPermOk',
        cancelId: 'dshPermCancel',
        requireCheck: true,
        checkLabel: '我已了解完全访问的风险，仍要开启',
        tone: 'danger',
        onOk: function () { doSwitchPermission(ctrl, 'danger-full-access'); }
      }, ctrl);
    } else {
      doSwitchPermission(ctrl, p);
    }
  }

  function openPermissionPicker(ctrl) {
    lsPicker({
      title: '权限模式',
      value: ctrl.state.permValue || '',
      items: permItemsList(ctrl),
      search: false,
      cls: 'dsh-perm-picker',
      onPick: function (val) {
        if (val && val !== 'custom') switchPermission(ctrl, val);
      }
    }, ctrl);
  }

  function openCmdSheet(ctrl) {
    lsSheet({
      title: '快捷命令',
      cls: 'dsh-cmd-sheet',
      html: '<div class="dsh-menu-list">' +
        '<button type="button" data-dsh-cmd="compact">/compact 压缩上下文</button>' +
        '<button type="button" data-dsh-cmd-perm="read-only">权限：只读（read-only）</button>' +
        '<button type="button" data-dsh-cmd-perm="workspace-write">权限：工作区写入（workspace-write）</button>' +
        '<button type="button" data-dsh-cmd-perm="auto">权限：自动审批（auto）</button>' +
      '</div>',
      onMount: function (shell, handle) {
        shell.addEventListener('click', function (ev) {
          var t = ev.target;
          while (t && t !== shell) {
            var cmd = t.getAttribute && t.getAttribute('data-dsh-cmd');
            var cp = t.getAttribute && t.getAttribute('data-dsh-cmd-perm');
            if (cmd === 'compact') {
              handle.close();
              if (ctrl.state.curId) {
                rpc('commands/execute', { agentId: ctrl.state.curId, line: '/compact', submittedAttachments: [] }).then(function () {
                  toast(ctrl, '已提交压缩命令');
                }, function (err) { toast(ctrl, '命令执行失败：' + errMsg(err)); });
              }
              return;
            }
            if (cp) {
              handle.close();
              switchPermission(ctrl, cp);
              return;
            }
            t = t.parentNode;
          }
        });
      }
    }, ctrl);
  }

  function openGoalEditor(ctrl) {
    var g = ctrl.state.goal;
    promptText({
      title: g ? '编辑当前目标' : '新建目标',
      value: g ? g.objective : '',
      placeholder: '输入目标描述（如：完成某项改造并跑通测试）',
      okText: g ? '保存目标' : '创建目标',
      requireNonEmpty: true,
      emptyMsg: '目标描述不能为空',
      onOk: function (text) {
        var sid = ctrl.state.curId;
        if (!sid) return;
        var st = ctrl.state;
        if (g) {
          rpc('goals/edit', { agentId: sid, ref: { id: g.id, revision: g.revision }, request: { objective: text } }).then(function (res) {
            if (ctrl._destroyed || st.curId !== sid) return;
            st.goal = normalizeGoal(res) || { id: g.id, revision: g.revision + 1, objective: text, phase: g.phase, roundsStarted: g.roundsStarted };
            renderGoal(ctrl);
            loadProjections(ctrl);
            toast(ctrl, '目标已更新');
          }, function (err) { toast(ctrl, '目标更新失败：' + errMsg(err)); });
        } else {
          rpc('goals/create', { agentId: sid, request: { objective: text } }).then(function (res) {
            if (ctrl._destroyed || st.curId !== sid) return;
            st.goal = normalizeGoal(res) || { id: (res && res.ref && res.ref.id) || '', revision: (res && res.ref && res.ref.revision) || 1, objective: text, phase: 'active', roundsStarted: 0 };
            renderGoal(ctrl);
            rpc('goals/get', { agentId: sid }).then(function (gv) {
              if (ctrl._destroyed || st.curId !== sid) return;
              var ng = normalizeGoal(gv);
              if (ng) { st.goal = ng; renderGoal(ctrl); }
            }, function () {});
            loadProjections(ctrl);
            toast(ctrl, '目标已创建');
          }, function (err) { toast(ctrl, '目标创建失败：' + errMsg(err)); });
        }
      }
    }, ctrl);
  }

  function goalAction(ctrl, kind) {
    var st = ctrl.state;
    var g = st.goal;
    var sid = st.curId;
    if (!g || !sid) return;
    var ref = { id: g.id, revision: g.revision };
    if (kind === 'clear') {
      lsConfirm({
        title: '清除当前目标？',
        text: '清除后不再自动推进目标轮次，已有对话记录会保留。',
        okText: '清除目标',
        cancelText: '取消',
        okId: 'dshGoalClearOk',
        cancelId: 'dshGoalClearCancel',
        onOk: function () {
          rpc('goals/clear', { agentId: sid, ref: ref }).then(function () {
            if (ctrl._destroyed || st.curId !== sid) return;
            st.goal = null;
            renderGoal(ctrl);
            loadProjections(ctrl);
            toast(ctrl, '目标已清除');
          }, function (err) { toast(ctrl, '清除失败：' + errMsg(err)); });
        }
      }, ctrl);
      return;
    }
    var op = kind === 'pause' ? 'goals/pause' : 'goals/resume';
    var prev = g;
    g.phase = kind === 'pause' ? 'paused' : 'active';
    renderGoal(ctrl);
    rpc(op, { agentId: sid, ref: ref }).then(function (res) {
      if (ctrl._destroyed || st.curId !== sid) return;
      st.goal = normalizeGoal(res) || prev;
      renderGoal(ctrl);
      loadProjections(ctrl);
    }, function (err) {
      if (!ctrl._destroyed) {
        st.goal = prev;
        renderGoal(ctrl);
        toast(ctrl, (kind === 'pause' ? '暂停' : '恢复') + '目标失败：' + errMsg(err));
      }
    });
  }
// ---------------- 审批卡、提问卡、文件、终端与原生事件分发 ----------------
  var dshQTimer = null;
  var TERM_KEYS = {
    'esc': '\u001b',
    'tab': '\t',
    'up': '\u001b[A',
    'down': '\u001b[B',
    'left': '\u001b[D',
    'right': '\u001b[C',
    'ctrl-c': '\u0003',
    'ctrl-d': '\u0004',
    'ctrl-z': '\u001a',
    'ctrl-l': '\u000c',
    'enter': '\r'
  };

  function forEachCtrl(fn) {
    for (var i = 0; i < controllers.length; i++) {
      var c = controllers[i];
      if (c && !c._destroyed) {
        try { fn(c); } catch (e) {}
      }
    }
  }

  function stopDomEvent(ev) {
    if (!ev) return;
    try { ev.preventDefault(); } catch (e) {}
    try { ev.stopPropagation(); } catch (e2) {}
  }

  function cardByEid(selector, eid) {
    var list = d.querySelectorAll(selector);
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].getAttribute('data-eid') || '') === String(eid)) return list[i];
    }
    return null;
  }

  function setCardButtonsDisabled(selector, eid, dis) {
    var list = d.querySelectorAll(selector);
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].getAttribute('data-eid') || '') !== String(eid)) continue;
      var btns = list[i].querySelectorAll('button');
      for (var j = 0; j < btns.length; j++) btns[j].disabled = !!dis;
    }
  }

  function apReasonText(ap) {
    var dr = ap.displayReason;
    if (typeof dr === 'string' && dr) return dr;
    if (dr && typeof dr === 'object') {
      if (dr.zh != null && dr.zh !== '') return String(dr.zh);
      if (dr.en != null && dr.en !== '') return String(dr.en);
    }
    return ap.reason || '';
  }

  function upsertApproval(raw) {
    if (!raw || raw.eventId == null || String(raw.eventId) === '') return null;
    var eid = String(raw.eventId);
    if (approvals[eid]) return approvals[eid];
    var req = raw.request && typeof raw.request === 'object' ? raw.request : null;
    var toolName = raw.toolName || (req && (req.toolName || req.tool)) || 'tool';
    var ap = {
      sessionId: String(raw.sessionId || raw.agentId || (req && req.sessionId) || ''),
      eventId: eid,
      toolName: String(toolName),
      callId: String(raw.callId || (req && req.callId) || ''),
      reason: raw.reason != null ? String(raw.reason) : String((req && req.reason) || ''),
      displayReason: raw.displayReason != null ? raw.displayReason : (req ? req.displayReason : null),
      clientId: raw.clientId || '',
      busy: false,
      err: '',
      ts: Date.now()
    };
    approvals[eid] = ap;
    if (raw.clientId) moduleClientId = String(raw.clientId);
    refreshAllCards();
    return ap;
  }

  function closeQuestionModal(qobj) {
    if (qobj && qobj._modalHandle) {
      try { qobj._modalHandle.close(); } catch (e) {}
      qobj._modalHandle = null;
    }
  }

  function detachQuestionObj(qobj) {
    if (qobj && qobj.wait && qobj.wait.timed && qobj.wait.callId) {
      try {
        request('dsh_detach_question', { sessionId: qobj.sessionId, callId: String(qobj.wait.callId) }).catch(function () {});
      } catch (e) {}
    }
  }

  function removeCardsForEventId(eid) {
    eid = String(eid || '');
    if (!eid) return;
    if (questions[eid]) {
      detachQuestionObj(questions[eid]);
      closeQuestionModal(questions[eid]);
      delete questions[eid];
    }
    if (approvals[eid]) delete approvals[eid];
    refreshAllCards();
  }

  function goToSession(sid) {
    sid = String(sid || '');
    var target = activeCtrl && !activeCtrl._destroyed ? activeCtrl : (controllers[0] || null);
    if (!target) return;
    if (target.mode === 'overlay' && overlayState && overlayState.ctrl === target) {
      if (target.el) target.el.hidden = false;
    } else if (target.el) {
      target.el.hidden = false;
    }
    if (sid && target.state.curId !== sid) openSession(target, sid);
  }

  function bindApCardDom(container) {
    if (!container) return;
    var btns = container.querySelectorAll('button[data-ap], button[data-ap-go]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].onclick = function (ev) {
        stopDomEvent(ev);
        var go = this.getAttribute('data-ap-go');
        if (go !== null && go !== '') { goToSession(go); return; }
        var eid = this.getAttribute('data-eid');
        var act = this.getAttribute('data-ap');
        answerApproval(eid, act);
      };
    }
  }

  function renderApprovals(ctrl) {
    var box = ctrl && ctrl.refs && ctrl.refs.approvalsBox;
    if (!box) return;
    var keys = Object.keys(approvals).sort(function (a, b) {
      return (approvals[a].ts || 0) - (approvals[b].ts || 0);
    });
    var html = [];
    for (var i = 0; i < keys.length; i++) {
      var ap = approvals[keys[i]];
      if (!ap) continue;
      var cross = !!(ap.sessionId && ap.sessionId !== ctrl.state.curId);
      var fromHtml = cross
        ? '<span class="dsh-ap-from">来自会话 ' + esc(ap.sessionId.slice(0, 8)) + '</span><button type="button" class="dsh-ap-go" data-ap-go="' + escAttr(ap.sessionId) + '">前往</button>'
        : '<span class="dsh-ap-from">当前会话</span>';
      var dis = ap.busy ? ' disabled' : '';
      html.push(
        '<div class="dsh-ap" data-eid="' + escAttr(ap.eventId) + '">' +
          '<div class="dsh-ap-hd"><span class="dsh-ap-tool">' + esc(ap.toolName) + '</span>' + fromHtml + '</div>' +
          '<div class="dsh-ap-reason">' + esc(apReasonText(ap)) + '</div>' +
          '<div class="dsh-ap-err">' + esc(ap.err || '') + '</div>' +
          '<div class="dsh-ap-acts">' +
            '<button type="button" class="dsh-btn-primary" data-ap="allowOnce" data-eid="' + escAttr(ap.eventId) + '"' + dis + '>允许一次</button>' +
            '<button type="button" data-ap="reject" data-eid="' + escAttr(ap.eventId) + '"' + dis + '>拒绝</button>' +
            '<button type="button" data-ap="pass" data-eid="' + escAttr(ap.eventId) + '"' + dis + '>交给默认</button>' +
          '</div>' +
        '</div>'
      );
    }
    box.innerHTML = html.join('');
    bindApCardDom(box);
  }

  function answerApproval(eid, act) {
    var ap = approvals[String(eid || '')];
    if (!ap || ap.busy) return;
    ap.busy = true;
    ap.err = '';
    setCardButtonsDisabled('.dsh-ap', ap.eventId, true);
    var outcome = { kind: 'next' };
    if (act === 'allowOnce') outcome = { kind: 'result', value: 'allowed-once' };
    else if (act === 'reject') outcome = { kind: 'result', value: 'rejected' };
    sendWaterfallResult(ap.eventId, outcome).then(function () {
      if (approvals[ap.eventId]) delete approvals[ap.eventId];
      refreshAllCards();
    }, function (err) {
      ap.busy = false;
      ap.err = errMsg(err);
      refreshAllCards();
    });
  }


  function optLabelOf(o) {
    if (o == null) return '';
    if (typeof o === 'string' || typeof o === 'number') return String(o);
    if (o.label != null) return String(o.label);
    if (o.value != null) return String(o.value);
    return String(o.id != null ? o.id : '');
  }

  function optDescOf(o) {
    if (!o || typeof o !== 'object') return '';
    return o.description != null ? String(o.description) : (o.desc != null ? String(o.desc) : '');
  }

  function isPlanReview(q) {
    return !!(q && q.intent && q.intent.kind === 'plan-review');
  }

  function planApproveLabel(q) {
    if (q && q.intent && q.intent.approve != null && q.intent.approve !== '') return String(q.intent.approve);
    var opts = q && Array.isArray(q.options) ? q.options : [];
    for (var i = 0; i < opts.length; i++) {
      var lb = optLabelOf(opts[i]);
      if (lb.indexOf('批准') !== -1 || lb.toLowerCase().indexOf('approve') !== -1) return lb;
    }
    return opts.length ? optLabelOf(opts[0]) : '批准并继续';
  }

  function makeQuestionObj(raw, continuedInfo) {
    var req = raw.request && typeof raw.request === 'object' ? raw.request : {};
    if (req.request && typeof req.request === 'object' && !req.questions) req = req.request;
    var qsArr = raw.questions || req.questions || [];
    if (!Array.isArray(qsArr)) qsArr = [];
    var wait = raw.wait || req.wait || null;
    var sel = {};
    var custom = {};
    for (var i = 0; i < qsArr.length; i++) {
      sel[i] = [];
      custom[i] = '';
    }
    var rem = null;
    if (raw.remainingMs != null && raw.remainingMs !== '') rem = Number(raw.remainingMs);
    else if (wait && wait.remainingMs != null) rem = Number(wait.remainingMs);
    if (continuedInfo) rem = null;
    return {
      sessionId: String(raw.sessionId || raw.agentId || ''),
      eventId: String(raw.eventId),
      request: req,
      questions: qsArr,
      wait: continuedInfo ? null : wait,
      sel: sel,
      custom: custom,
      busy: false,
      err: '',
      timedOut: false,
      continued: continuedInfo || null,
      remainingMs: (rem != null && isFinite(rem) ? rem : null),
      ts: Date.now(),
      _modalHandle: null,
      _useModal: false
    };
  }

  function upsertQuestion(raw) {
    if (!raw || raw.eventId == null || String(raw.eventId) === '') return null;
    var eid = String(raw.eventId);
    if (questions[eid]) return questions[eid];
    var qobj = makeQuestionObj(raw, null);
    questions[eid] = qobj;
    if (raw.clientId) moduleClientId = String(raw.clientId);
    if (qobj.wait && qobj.wait.timed && qobj.wait.callId) {
      request('dsh_attach_question', { sessionId: qobj.sessionId, callId: String(qobj.wait.callId) }).then(function (res) {
        if (!questions[eid] || questions[eid].timedOut) return;
        if (res && typeof res === 'object' && res.remainingMs != null && isFinite(Number(res.remainingMs))) {
          qobj.remainingMs = Number(res.remainingMs);
          updateQuestionTimerDom(qobj);
          syncQuestionTimer();
        }
      }, function () {});
    }
    refreshAllCards();
    return qobj;
  }

  function openContinuedQuestion(obj) {
    obj = obj || {};
    var callId = String(obj.callId || '');
    var eid = obj.eventId != null && obj.eventId !== '' ? String(obj.eventId) : ('cont-' + (callId || uuid4()));
    if (questions[eid]) return questions[eid];
    var merged = {
      sessionId: obj.sessionId || obj.agentId || '',
      eventId: eid,
      request: obj.request || {},
      questions: obj.questions || (obj.request && obj.request.questions) || []
    };
    var qobj = makeQuestionObj(merged, { agentId: String(obj.sessionId || obj.agentId || ''), callId: callId });
    questions[eid] = qobj;
    refreshAllCards();
    var visibleEl = visibleCardElement(eid, '.dsh-qcard');
    if (!visibleEl) {
      var tc = activeCtrl && !activeCtrl._destroyed ? activeCtrl : (controllers[0] || null);
      if (tc) {
        qobj._useModal = true;
        var handle = lsModal({
          title: '继续回答提问',
          html: '<div class="dsh-cont-slot" data-cont-eid="' + escAttr(eid) + '"></div>',
          cls: 'dsh-cont-modal'
        }, tc);
        qobj._modalHandle = handle || null;
        renderContinuedSlots();
      }
    }
    refreshAllCards();
    return qobj;
  }

  function visibleCardElement(eid, selector) {
    var list = d.querySelectorAll(selector);
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (String(el.getAttribute('data-eid') || '') !== String(eid)) continue;
      var cur = el;
      var hidden = false;
      while (cur && cur !== d.body && cur.nodeType === 1) {
        if (cur.hidden || (cur.style && cur.style.display === 'none')) { hidden = true; break; }
        cur = cur.parentNode;
      }
      if (!hidden) return el;
    }
    return null;
  }

  function renderContinuedSlots() {
    var slots = d.querySelectorAll('.dsh-cont-slot[data-cont-eid]');
    for (var i = 0; i < slots.length; i++) {
      var eid = String(slots[i].getAttribute('data-cont-eid') || '');
      var qobj = questions[eid];
      if (!qobj) { slots[i].innerHTML = ''; continue; }
      slots[i].innerHTML = questionCardHtml(qobj, null);
      bindQuestionCardDom(slots[i]);
    }
  }

  function refreshAllCards() {
    forEachCtrl(function (c) {
      if (c.refs && c.refs.approvalsBox) renderApprovals(c);
      if (c.refs && c.refs.qsBox) renderQuestions(c);
      if (c.refs && c.refs.homeAlerts) renderHomeAlerts(c);
    });
    renderContinuedSlots();
    syncQuestionTimer();
  }

  function questionTimerText(ms) {
    var sec = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    return '剩余 ' + sec + 's';
  }

  function questionCardHtml(qobj, curId) {
    var cross = !!(qobj.sessionId && qobj.sessionId !== curId);
    var eidA = escAttr(qobj.eventId);
    var dis = qobj.busy ? ' disabled' : '';
    var hd = '<div class="dsh-q-hd"><span class="dsh-q-title">模型向你提问</span>';
    if ((qobj.remainingMs != null || (qobj.wait && qobj.wait.timed)) && !qobj.timedOut) {
      hd += '<span class="dsh-q-timer">' + esc(qobj.remainingMs != null ? questionTimerText(qobj.remainingMs) : '计时中…') + '</span>';
    }
    if (cross) {
      hd += '<span class="dsh-q-from">来自会话 ' + esc(qobj.sessionId.slice(0, 8)) + '</span><button type="button" data-ap-go="' + escAttr(qobj.sessionId) + '">前往</button>';
    } else {
      hd += '<span class="dsh-q-from">' + (qobj.continued ? '补充提问' : '当前会话') + '</span>';
    }
    hd += '</div><div class="dsh-q-err">' + esc(qobj.err || '') + '</div>';
    var body = [];
    for (var qi = 0; qi < qobj.questions.length; qi++) {
      var q = qobj.questions[qi] || {};
      var sel = qobj.sel[qi] || [];
      var text = q.question != null ? q.question : (q.text != null ? q.text : (q.title || ''));
      var item = '<div class="dsh-q-item" data-qi="' + qi + '"><div class="dsh-q-text">' + esc(text) + '</div>';
      if (q.detail != null && q.detail !== '') {
        item += '<div class="dsh-q-detail">' + mdHtml(String(q.detail)) + '</div>';
      }
      var opts = Array.isArray(q.options) ? q.options : [];
      item += '<div class="dsh-q-opts">';
      for (var oi = 0; oi < opts.length; oi++) {
        var lb = optLabelOf(opts[oi]);
        var ds = optDescOf(opts[oi]);
        var on = sel.indexOf(lb) !== -1;
        item += '<button type="button" class="dsh-q-opt' + (on ? ' on' : '') + '" data-eid="' + eidA + '" data-qi="' + qi + '" data-opt="' + oi + '" aria-pressed="' + (on ? 'true' : 'false') + '"' + dis + '>' +
          '<span class="dsh-q-opt-label">' + esc(lb) + '</span>' +
          (ds ? '<span class="dsh-q-opt-desc">' + esc(ds) + '</span>' : '') +
          '</button>';
      }
      item += '</div>';
      item += '<input type="text" class="dsh-q-custom" data-eid="' + eidA + '" data-qi="' + qi + '" placeholder="自定义回答（可选）" value="' + escAttr(qobj.custom[qi] || '') + '"' + (qobj.busy ? ' disabled' : '') + '>';
      if (isPlanReview(q)) {
        item += '<button type="button" class="dsh-q-approve dsh-btn-primary" data-eid="' + eidA + '" data-qi="' + qi + '"' + dis + '>批准并继续</button>';
      }
      item += '</div>';
      body.push(item);
    }
    var foot = '<div class="dsh-q-foot">' +
      '<button type="button" class="dsh-q-submit dsh-btn-primary" data-eid="' + eidA + '"' + dis + '>提交回答</button>' +
      '<button type="button" class="dsh-q-reject" data-eid="' + eidA + '"' + dis + '>拒绝回答</button>' +
      '</div>';
    return '<div class="dsh-qcard" data-eid="' + eidA + '">' + hd + body.join('') + foot + '</div>';
  }

  function collectCustomInputsFrom(container) {
    if (!container) return;
    var inps = container.querySelectorAll('.dsh-q-custom');
    for (var i = 0; i < inps.length; i++) {
      var eid = inps[i].getAttribute('data-eid');
      if (!eid) {
        var p = inps[i].parentNode;
        while (p && !(p.classList && p.classList.contains('dsh-qcard'))) p = p.parentNode;
        if (p) eid = p.getAttribute('data-eid');
      }
      var qobj = eid ? questions[eid] : null;
      if (qobj && !qobj.busy) {
        qobj.custom[Number(inps[i].getAttribute('data-qi'))] = inps[i].value;
      }
    }
  }

  function renderQuestions(ctrl) {
    var box = ctrl && ctrl.refs && ctrl.refs.qsBox;
    if (!box) return;
    collectCustomInputsFrom(box);
    var keys = Object.keys(questions).sort(function (a, b) {
      return (questions[a].ts || 0) - (questions[b].ts || 0);
    });
    var html = [];
    for (var i = 0; i < keys.length; i++) {
      var qobj = questions[keys[i]];
      if (!qobj || qobj._useModal) continue;
      html.push(questionCardHtml(qobj, ctrl.state.curId));
    }
    box.innerHTML = html.join('');
    bindQuestionCardDom(box);
    syncQuestionTimer();
  }

  function bindQuestionCardDom(container) {
    if (!container) return;
    var btns = container.querySelectorAll('button.dsh-q-opt, button.dsh-q-approve, button.dsh-q-submit, button.dsh-q-reject, button[data-ap-go]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].onclick = function (ev) {
        stopDomEvent(ev);
        var go = this.getAttribute('data-ap-go');
        if (go !== null && go !== '') { goToSession(go); return; }
        if (this.classList.contains('dsh-q-opt')) { handleQuestionOptClick(this); return; }
        if (this.classList.contains('dsh-q-approve')) { handleQuestionApproveClick(this); return; }
        if (this.classList.contains('dsh-q-submit')) { submitQuestion(this.getAttribute('data-eid'), {}); return; }
        if (this.classList.contains('dsh-q-reject')) { rejectQuestion(this.getAttribute('data-eid')); return; }
      };
    }
    var inps = container.querySelectorAll('.dsh-q-custom');
    for (var j = 0; j < inps.length; j++) {
      inps[j].oninput = function () {
        var qobj = questions[this.getAttribute('data-eid') || ''];
        if (qobj && !qobj.busy) qobj.custom[Number(this.getAttribute('data-qi'))] = this.value;
      };
    }
  }

  function updateOptionGroupDom(cardEl, qi, sel) {
    if (!cardEl) return;
    var opts = cardEl.querySelectorAll('button.dsh-q-opt');
    for (var i = 0; i < opts.length; i++) {
      if (Number(opts[i].getAttribute('data-qi')) !== qi) continue;
      var lbEl = opts[i].querySelector('.dsh-q-opt-label');
      var label = lbEl ? lbEl.textContent : '';
      var on = sel.indexOf(label) !== -1;
      if (on) opts[i].classList.add('on'); else opts[i].classList.remove('on');
      opts[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function handleQuestionOptClick(btn) {
    var eid = btn.getAttribute('data-eid') || '';
    if (!eid) {
      var p = btn.parentNode;
      while (p && !(p.classList && p.classList.contains('dsh-qcard'))) p = p.parentNode;
      eid = p ? (p.getAttribute('data-eid') || '') : '';
    }
    var qobj = questions[eid];
    if (!qobj || qobj.busy) return;
    var qi = Number(btn.getAttribute('data-qi'));
    var oi = Number(btn.getAttribute('data-opt'));
    var q = qobj.questions[qi];
    if (!q) return;
    var opts = Array.isArray(q.options) ? q.options : [];
    var label = optLabelOf(opts[oi]);
    var cardEl = cardByEid('.dsh-qcard', eid);
    collectCustomInputsFrom(cardEl);
    if (isPlanReview(q)) {
      qobj.sel[qi] = [label];
      updateOptionGroupDom(cardEl, qi, qobj.sel[qi]);
      return;
    }
    if (q.multiSelect || q.multiple) {
      var arr = qobj.sel[qi] || [];
      var at = arr.indexOf(label);
      if (at >= 0) arr.splice(at, 1); else arr.push(label);
      qobj.sel[qi] = arr;
      updateOptionGroupDom(cardEl, qi, arr);
      return;
    }
    qobj.sel[qi] = [label];
    updateOptionGroupDom(cardEl, qi, qobj.sel[qi]);
    if (qobj.questions.length === 1) {
      submitQuestion(eid, { auto: true, qi: qi });
    }
  }

  function handleQuestionApproveClick(btn) {
    var eid = btn.getAttribute('data-eid') || '';
    var qobj = questions[eid];
    if (!qobj || qobj.busy) return;
    var qi = Number(btn.getAttribute('data-qi') || 0);
    var q = qobj.questions[qi] || {};
    var lbl = planApproveLabel(q);
    qobj.sel[qi] = [lbl];
    submitQuestion(eid, { approveQi: qi, approveLabel: lbl });
  }

  function customValueFor(qobj, qi, cardEl) {
    if (cardEl) {
      var inps = cardEl.querySelectorAll('.dsh-q-custom');
      for (var i = 0; i < inps.length; i++) {
        if (Number(inps[i].getAttribute('data-qi')) === qi) return String(inps[i].value || '');
      }
    }
    return qobj.custom[qi] != null ? String(qobj.custom[qi]) : '';
  }

  function buildQuestionAnswers(qobj, opts, cardEl) {
    var answers = [];
    var missing = false;
    for (var qi = 0; qi < qobj.questions.length; qi++) {
      var q = qobj.questions[qi] || {};
      var qid = q.id != null ? String(q.id) : String(qi);
      var sel = (qobj.sel[qi] || []).slice();
      if (opts && opts.approveQi === qi) sel = [opts.approveLabel];
      var valRaw = customValueFor(qobj, qi, cardEl);
      var ans;
      if (opts && opts.approveQi != null && opts.approveQi === qi) {
        ans = { id: qid, selected: [opts.approveLabel] };
      } else if (valRaw && valRaw.trim() !== '') {
        ans = { id: qid, selected: [], custom: valRaw };
      } else {
        if (!sel.length && opts && opts.approveQi != null) {
          if (isPlanReview(q)) sel = [planApproveLabel(q)];
          else if (Array.isArray(q.options) && q.options.length) sel = [optLabelOf(q.options[0])];
        }
        ans = { id: qid, selected: sel };
      }
      if (!ans.selected.length && !ans.custom) missing = true;
      answers.push(ans);
    }
    return { answers: answers, missing: missing };
  }

  function submitQuestion(eid, opts) {
    opts = opts || {};
    var qobj = questions[String(eid || '')];
    if (!qobj || qobj.busy) return;
    var cardEl = visibleCardElement(qobj.eventId, '.dsh-qcard');
    collectCustomInputsFrom(cardEl);
    var built = buildQuestionAnswers(qobj, opts, cardEl);
    if (built.missing && opts.approveQi == null) {
      qobj.err = '请回答所有问题或填写自定义回答';
      var cards = d.querySelectorAll('.dsh-qcard');
      for (var i = 0; i < cards.length; i++) {
        if (String(cards[i].getAttribute('data-eid')) !== String(qobj.eventId)) continue;
        var errs = cards[i].querySelectorAll('.dsh-q-err');
        for (var j = 0; j < errs.length; j++) errs[j].textContent = qobj.err;
      }
      return;
    }
    qobj.busy = true;
    qobj.err = '';
    setCardButtonsDisabled('.dsh-qcard', qobj.eventId, true);
    var answers = built.answers;
    var promise;
    if (qobj.continued) {
      promise = rpc('userQuestions/answer', {
        agentId: qobj.sessionId,
        callId: qobj.continued.callId,
        answer: { answers: answers }
      });
    } else {
      promise = sendWaterfallResult(qobj.eventId, { kind: 'result', value: { answers: answers } });
    }
    Promise.resolve(promise).then(function () {
      finishQuestion(qobj);
    }, function (err) {
      if (!questions[qobj.eventId]) return;
      qobj.busy = false;
      qobj.err = errMsg(err);
      refreshAllCards();
    });
  }

  function rejectQuestion(eid, timeoutFlag) {
    var qobj = questions[String(eid || '')];
    if (!qobj || (qobj.busy && !timeoutFlag)) return;
    if (qobj.continued) {
      finishQuestion(qobj);
      return;
    }
    var outcome = timeoutFlag
      ? { kind: 'rejected', error: { name: 'UserQuestionError', message: '提问超时未回答', code: 'ASK_TIMED_OUT' } }
      : { kind: 'rejected', error: { name: 'UserQuestionError', message: 'declined' } };
    qobj.busy = true;
    qobj.timedOut = timeoutFlag ? true : qobj.timedOut;
    setCardButtonsDisabled('.dsh-qcard', qobj.eventId, true);
    detachQuestionObj(qobj);
    sendWaterfallResult(qobj.eventId, outcome).then(function () {
      finishQuestion(qobj);
    }, function (err) {
      if (timeoutFlag) { finishQuestion(qobj); return; }
      if (!questions[qobj.eventId]) return;
      qobj.busy = false;
      qobj.err = errMsg(err);
      refreshAllCards();
    });
  }

  function finishQuestion(qobj) {
    if (!qobj) return;
    detachQuestionObj(qobj);
    closeQuestionModal(qobj);
    delete questions[qobj.eventId];
    refreshAllCards();
  }

  function updateQuestionTimerDom(qobj) {
    if (!qobj) return;
    var txt = questionTimerText(qobj.remainingMs);
    var cards = d.querySelectorAll('.dsh-qcard');
    for (var i = 0; i < cards.length; i++) {
      if (String(cards[i].getAttribute('data-eid')) !== String(qobj.eventId)) continue;
      var ts = cards[i].querySelectorAll('.dsh-q-timer');
      if (!ts.length) {
        var hdEl = cards[i].querySelector('.dsh-q-hd');
        if (hdEl) {
          var sp = d.createElement('span');
          sp.className = 'dsh-q-timer';
          hdEl.appendChild(sp);
          ts = [sp];
        }
      }
      for (var j = 0; j < ts.length; j++) ts[j].textContent = txt;
    }
  }

  function hasLiveTimedQuestions() {
    for (var k in questions) {
      if (Object.prototype.hasOwnProperty.call(questions, k) && questions[k]) {
        var q = questions[k];
        if (!q.timedOut && typeof q.remainingMs === 'number' && isFinite(q.remainingMs)) return true;
      }
    }
    return false;
  }

  function syncQuestionTimer() {
    if (hasLiveTimedQuestions()) {
      if (!dshQTimer) dshQTimer = setInterval(tickQuestionTimers, 1000);
    } else if (dshQTimer) {
      clearInterval(dshQTimer);
      dshQTimer = null;
    }
  }

  function tickQuestionTimers() {
    try {
      var keys = Object.keys(questions);
      for (var i = 0; i < keys.length; i++) {
        var q = questions[keys[i]];
        if (!q || q.timedOut || typeof q.remainingMs !== 'number') continue;
        q.remainingMs = Math.max(0, q.remainingMs - 1000);
        updateQuestionTimerDom(q);
        if (q.remainingMs <= 0) {
          q.timedOut = true;
          rejectQuestion(q.eventId, true);
        }
      }
      syncQuestionTimer();
    } catch (e) {}
  }

  function handleQuestionWait(ev) {
    var callId = ev.callId != null ? String(ev.callId) : '';
    var sid = ev.sessionId != null ? String(ev.sessionId) : '';
    var rem = ev.remainingMs;
    if (rem == null && ev.data && typeof ev.data === 'object') {
      if (ev.data.remainingMs != null) rem = ev.data.remainingMs;
      else if (ev.data.value && ev.data.value.remainingMs != null) rem = ev.data.value.remainingMs;
    }
    for (var k in questions) {
      if (!Object.prototype.hasOwnProperty.call(questions, k) || !questions[k]) continue;
      var q = questions[k];
      var qCall = q.wait && q.wait.callId != null ? String(q.wait.callId) : '';
      if (!qCall || qCall !== callId) continue;
      if (sid && q.sessionId && q.sessionId !== sid) continue;
      if (rem != null && rem !== '' && isFinite(Number(rem))) {
        q.remainingMs = Number(rem);
        updateQuestionTimerDom(q);
        if (q.remainingMs <= 0 && !q.timedOut) {
          q.timedOut = true;
          rejectQuestion(q.eventId, true);
        }
      }
    }
    syncQuestionTimer();
  }

  function handleQuestionWaitEnd(ev) {
    var callId = ev.callId != null ? String(ev.callId) : '';
    var sid = ev.sessionId != null ? String(ev.sessionId) : '';
    var keys = Object.keys(questions);
    for (var i = 0; i < keys.length; i++) {
      var q = questions[keys[i]];
      if (!q) continue;
      var qCall = q.wait && q.wait.callId != null ? String(q.wait.callId) : '';
      if (!qCall || qCall !== callId) continue;
      if (sid && q.sessionId && q.sessionId !== sid) continue;
      detachQuestionObj(q);
      closeQuestionModal(q);
      delete questions[keys[i]];
    }
    refreshAllCards();
  }

  // ---------------- 文件面板 ----------------
  function joinRelPath(basePath, name) {
    var b = String(basePath || '').replace(/\/+$/, '');
    var n = String(name || '').replace(/^\/+/, '');
    return b ? (b + '/' + n) : n;
  }

  function renderSubview(ctrl) {
    if (!ctrl || ctrl._destroyed || !ctrl.refs) return;
    var refs = ctrl.refs;
    var sub = ctrl.state.subview || '';
    if (refs.conv) refs.conv.hidden = sub !== '';
    if (refs.subs) {
      if (refs.subs.files) refs.subs.files.hidden = sub !== 'files';
      if (refs.subs.term) refs.subs.term.hidden = sub !== 'term';
    }
    if (sub === 'files') renderFiles(ctrl);
    if (sub === 'term') renderTermPanel(ctrl);
  }

  function openFilesPanel(ctrl) {
    var st = ctrl.state;
    if (st.subview === 'files') {
      closeSubview(ctrl);
      return;
    }
    st.subview = 'files';
    renderSubview(ctrl);
    if (!st.files._inited) loadFiles(ctrl, st.files.path || '');
  }

  function openTermPanel(ctrl) {
    var st = ctrl.state;
    if (st.subview === 'term') {
      closeSubview(ctrl);
      return;
    }
    st.subview = 'term';
    renderSubview(ctrl);
    if (!st.term.shellsLoaded) loadShells(ctrl);
  }

  function renderFiles(ctrl) {
    if (!ctrl || ctrl._destroyed || !ctrl.refs || !ctrl.refs.filesBox) return;
    var refs = ctrl.refs;
    var f = ctrl.state.files || freshFiles();
    ctrl.state.files = f;
    var segs = f.path ? f.path.split('/').filter(function (s) { return !!s; }) : [];
    f.crumbTargets = [];
    var crumbHtml = [];
    for (var i = 0; i <= segs.length; i++) {
      var target = i === 0 ? '' : segs.slice(0, i).join('/');
      var label = i === 0 ? '根目录' : segs[i - 1];
      f.crumbTargets.push(target);
      if (i > 0) crumbHtml.push('<span style="margin:0 4px">/</span>');
      crumbHtml.push('<button type="button" data-crumb="' + i + '">' + esc(label) + '</button>');
    }
    refs.crumbs.innerHTML = crumbHtml.join('');
    var statusText = '';
    if (f.loading) statusText = '加载中…';
    else if (f.error) statusText = f.error;
    else if (f.truncated) statusText = '目录项较多，已截断';
    else statusText = f.entries.length + ' 项';
    refs.fStatus.textContent = statusText;
    var rows = [];
    for (var j = 0; j < f.entries.length; j++) {
      var e = f.entries[j] || {};
      var name = String(e.name != null ? e.name : '');
      var isDir = e.type === 'directory';
      var full = joinRelPath(f.path, name);
      rows.push(
        '<div class="dsh-f-row" data-f-idx="' + j + '">' +
          '<button type="button" class="dsh-f-open" data-f-open="' + j + '" title="' + escAttr(full) + '">' +
            '<span>' + (isDir ? '📁 ' : '📄 ') + esc(name) + (isDir ? '/' : '') + '</span>' +
          '</button>' +
          (!isDir ? '<button type="button" class="dsh-f-at" data-f-at="' + j + '">引用</button>' : '') +
        '</div>'
      );
    }
    refs.filesBox.innerHTML = rows.join('');
    renderPreview(ctrl);
  }

  function renderPreview(ctrl) {
    if (!ctrl || !ctrl.refs || !ctrl.refs.preview) return;
    var refs = ctrl.refs;
    var pv = ctrl.state.files ? ctrl.state.files.preview : null;
    refs.preview.hidden = !pv;
    if (!pv) return;
    refs.pvPath.textContent = pv.path || '';
    refs.pvBody.textContent = pv.text || '';
    refs.pvStatus.textContent = pv.loading ? '读取中…' : (pv.error ? pv.error : (pv.eof ? '已加载全部内容' : '已加载部分，可点「加载后续」'));
    if (refs.pvMore) {
      refs.pvMore.hidden = !!pv.eof;
      refs.pvMore.disabled = !!pv.loading;
    }
  }

  function loadFiles(ctrl, relPath) {
    var st = ctrl.state;
    if (!st.curId) return;
    relPath = relPath || '';
    st.files.loading = true;
    st.files.error = '';
    renderFiles(ctrl);
    var sid = st.curId;
    rpc('workspaceFiles/list', { workspaceFileScopeId: sid, path: relPath === '' ? '.' : relPath }).then(function (res) {
      if (ctrl._destroyed || st.curId !== sid) return;
      var prevPath = st.files.path;
      var list = res && Array.isArray(res.entries) ? res.entries.slice() : [];
      list = list.filter(function (e) { return e && e.name && e.hidden !== true; });
      list.sort(function (a, b) {
        var da = a && a.type === 'directory' ? 0 : 1;
        var db = b && b.type === 'directory' ? 0 : 1;
        return da - db;
      });
      st.files.path = relPath;
      st.files.entries = list;
      st.files.truncated = !!(res && res.truncated);
      st.files.loading = false;
      st.files.error = '';
      st.files._inited = true;
      if (prevPath !== relPath) st.files.preview = null;
      renderFiles(ctrl);
    }, function (err) {
      if (ctrl._destroyed || st.curId !== sid) return;
      st.files.loading = false;
      st.files.error = errMsg(err);
      st.files._inited = true;
      renderFiles(ctrl);
    });
  }

  function doPreviewRead(ctrl, relFilePath, offsetLine, append) {
    var st = ctrl.state;
    if (!st.curId) return;
    var pv = st.files.preview;
    if (!pv) return;
    if (!append) {
      var seq0 = ++st.files.pvSeq;
      pv.seq = seq0;
    } else {
      pv.seq = st.files.pvSeq;
    }
    var seq = st.files.pvSeq;
    var sid = st.curId;
    pv.loading = true;
    pv.error = '';
    renderPreview(ctrl);
    rpc('workspaceFiles/read', {
      workspaceFileScopeId: sid,
      path: relFilePath,
      range: { offset: offsetLine, limit: 500 }
    }).then(function (res) {
      if (ctrl._destroyed || st.curId !== sid || seq !== st.files.pvSeq || !st.files.preview) return;
      var p = st.files.preview;
      var txt = res && res.text != null ? String(res.text) : (res && res.content != null ? String(res.content) : '');
      p.text = append ? (p.text + txt) : txt;
      p.lines = res && typeof res.lines === 'number' ? res.lines : 0;
      p.offset = res && typeof res.offset === 'number' ? res.offset : offsetLine;
      p.nextStart = p.offset + (p.lines > 0 ? p.lines : 1);
      p.eof = !!(res && res.eof);
      p.loading = false;
      p.error = '';
      renderPreview(ctrl);
    }, function (err) {
      if (ctrl._destroyed || st.curId !== sid || seq !== st.files.pvSeq || !st.files.preview) return;
      var p = st.files.preview;
      p.loading = false;
      p.error = errMsg(err);
      renderPreview(ctrl);
    });
  }

  function openFilePreview(ctrl, relFilePath) {
    if (!ctrl || !ctrl.state.curId || !relFilePath) return;
    ctrl.state.files.preview = { path: relFilePath, text: '', loading: true, error: '', eof: false, offset: 1, nextStart: 1 };
    doPreviewRead(ctrl, relFilePath, 1, false);
  }

  function loadMorePreview(ctrl) {
    var pv = ctrl && ctrl.state.files ? ctrl.state.files.preview : null;
    if (!pv || pv.loading || pv.eof) return;
    doPreviewRead(ctrl, pv.path, pv.nextStart || pv.offset || 1, true);
  }

  function insertFileRef(ctrl, relFilePath) {
    if (!ctrl || !relFilePath) return;
    var st = ctrl.state;
    var ref = '@' + relFilePath + ' ';
    st.subview = '';
    renderSubview(ctrl);
    var ta = ctrl.refs && ctrl.refs.input ? ctrl.refs.input : ctrl.el.querySelector('textarea.dsh-input');
    if (!ta) return;
    var caret = typeof ctrl.lastCaret === 'number' ? ctrl.lastCaret : (typeof st.lastCaret === 'number' ? st.lastCaret : -1);
    var pos = (caret >= 0 && caret <= ta.value.length) ? caret : ta.value.length;
    ta.value = ta.value.slice(0, pos) + ref + ta.value.slice(pos);
    var np = pos + ref.length;
    try { ta.focus(); ta.setSelectionRange(np, np); } catch (e) {}
    ctrl.lastCaret = np;
    st.lastCaret = np;
    toast(ctrl, '已引用到输入框');
  }

  // ---------------- 受控终端 ----------------
  function normalizeShells(res) {
    var arr = [];
    if (Array.isArray(res)) arr = res;
    else if (res && Array.isArray(res.shells)) arr = res.shells;
    else if (res && Array.isArray(res.items)) arr = res.items;
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var s = arr[i];
      if (typeof s === 'string' && s) out.push({ label: s, path: s });
      else if (s && typeof s === 'object') {
        var p = s.path || s.shellPath || '';
        var lb = s.label || s.name || p || 'Shell';
        out.push({ label: String(lb), path: String(p || '') });
      }
    }
    return out;
  }

  function defaultShells() {
    return [{ label: '默认 Shell', path: '' }, { label: '/bin/sh', path: '/bin/sh' }, { label: '/bin/bash', path: '/bin/bash' }];
  }

  function renderTermShellOptions(ctrl) {
    var selEl = ctrl && ctrl.refs ? ctrl.refs.termShell : null;
    if (!selEl) return;
    var t = ctrl.state.term;
    var cur = t.shellPath != null ? t.shellPath : selEl.value;
    var list = Array.isArray(t.shells) && t.shells.length ? t.shells : defaultShells();
    var html = [];
    for (var i = 0; i < list.length; i++) {
      var sh = list[i];
      var s = sh && typeof sh === 'object' ? String(sh.path != null ? sh.path : (sh.shellPath || '')) : String(sh || '');
      var lb = sh && typeof sh === 'object' ? String(sh.label || sh.name || s || 'Shell') : String(sh || '');
      html.push('<option value="' + escAttr(s) + '"' + (s === cur ? ' selected' : '') + '>' + esc(lb) + '</option>');
    }
    selEl.innerHTML = html.join('');
    selEl.value = cur || '';
  }

  function loadShells(ctrl) {
    if (!ctrl || !ctrl.state.curId) return Promise.resolve();
    var sid = ctrl.state.curId;
    return rpc('terminal/shells', { agentId: sid }).then(function (res) {
      if (ctrl._destroyed) return;
      var list = normalizeShells(res);
      ctrl.state.term.shells = list.length ? list : defaultShells();
      ctrl.state.term.shellsLoaded = true;
      ctrl.state.shells = ctrl.state.term.shells;
      renderTermShellOptions(ctrl);
    }, function () {
      if (ctrl._destroyed) return;
      ctrl.state.term.shells = defaultShells();
      ctrl.state.term.shellsLoaded = true;
      ctrl.state.shells = ctrl.state.term.shells;
      renderTermShellOptions(ctrl);
    });
  }

  function loadTermShells(ctrl) { return loadShells(ctrl); }

  function updateTermStatusDom(ctrl) {
    if (!ctrl || ctrl._destroyed || !ctrl.refs || !ctrl.refs.termStatus) return;
    var t = ctrl.state.term;
    var label = '';
    if (t.statusLabel) label = t.statusLabel;
    else if (t.status === 'opening') label = '正在连接终端…';
    else if (t.status === 'ready') label = '终端已连接' + (t.writable === false ? '（当前终端只读）' : '');
    else if (t.status === 'closed') label = '终端已结束' + (t.error ? '：' + t.error : '');
    else if (t.status === 'error') label = '终端错误：' + (t.error || '');
    else label = t.writable === false ? '未连接（只读）' : '未连接';
    if (t.status === 'ready' && t.error) label = '终端已连接';
    ctrl.refs.termStatus.textContent = label;
    if (ctrl.refs.termStart) ctrl.refs.termStart.disabled = (t.status === 'opening');
  }

  function renderTermPanel(ctrl) {
    renderTermShellOptions(ctrl);
    updateTermStatusDom(ctrl);
    if (ctrl.refs && ctrl.refs.termOut) {
      ctrl.refs.termOut.textContent = stripAnsi(ctrl.state.term.screenText || '');
    }
  }

  function startTerm(ctrl) {
    var st = ctrl.state;
    var t = st.term;
    if (t.status === 'opening') return;
    if (!st.curId) { toast(ctrl, '请先打开会话'); return; }
    t.status = 'opening';
    t.statusLabel = '';
    t.error = '';
    updateTermStatusDom(ctrl);
    var args = { sessionId: st.curId, cols: 80, rows: 24 };
    var sp = ctrl.refs.termShell ? ctrl.refs.termShell.value : t.shellPath;
    if (sp) { args.shellPath = sp; t.shellPath = sp; }
    request('dsh_term_open', args).then(function (res) {
      if (ctrl._destroyed) return;
      var tid = res && res.id != null ? String(res.id) : (res && res.termId != null ? String(res.termId) : '');
      if (!tid) {
        t.status = 'error';
        t.error = '原生未返回终端标识';
        updateTermStatusDom(ctrl);
        return;
      }
      t.id = tid;
      t.status = 'ready';
      t.statusLabel = '';
      t.writable = res && res.writable !== undefined ? !!res.writable : true;
      t.screenText = '';
      if (res && res.info) t.info = res.info;
      moduleTermMap[tid] = ctrl;
      if (ctrl.refs.termOut) ctrl.refs.termOut.textContent = '';
      updateTermStatusDom(ctrl);
    }, function (err) {
      if (ctrl._destroyed) return;
      t.status = 'error';
      t.statusLabel = '';
      t.error = errMsg(err);
      updateTermStatusDom(ctrl);
    });
  }

  function stopTerm(ctrl) {
    var t = ctrl.state.term;
    var tid = t.id;
    if (tid) {
      delete moduleTermMap[tid];
      try { request('dsh_term_close', { id: tid }).catch(function () {}); } catch (e) {}
    }
    t.id = '';
    t.status = 'closed';
    t.error = '';
    t.statusLabel = '终端已关闭';
    clearNamedTimer(ctrl, 'termOutThrottle');
    updateTermStatusDom(ctrl);
  }

  function sendTermData(ctrl, data) {
    var t = ctrl.state.term;
    if (!data) return;
    if (!t.id) { toast(ctrl, '请先连接终端'); return; }
    request('dsh_term_input', { id: String(t.id), data: String(data) }).then(function () {}, function (err) {
      if (ctrl._destroyed) return;
      t.error = errMsg(err);
      updateTermStatusDom(ctrl);
    });
  }

  function sendTermLine(ctrl) {
    var inp = ctrl.refs && ctrl.refs.termIn;
    if (!inp) return;
    var text = inp.value || '';
    inp.value = '';
    if (text !== '') sendTermData(ctrl, text + '\r');
  }

  function flushTermOut(ctrl) {
    if (!ctrl || ctrl._destroyed || !ctrl.refs || !ctrl.refs.termOut) return;
    var t = ctrl.state.term;
    var plain = stripAnsi(t.screenText || '');
    ctrl.refs.termOut.textContent = plain;
    try { ctrl.refs.termOut.scrollTop = ctrl.refs.termOut.scrollHeight; } catch (e) {}
  }

  function handleTerminalEvent(ev) {
    var tid = ev.id != null ? String(ev.id) : (ev.termId != null ? String(ev.termId) : '');
    if (!tid) return;
    var ctrl = moduleTermMap[tid] || null;
    if (!ctrl || ctrl._destroyed || !ctrl.state.term || ctrl.state.term.id !== tid) {
      ctrl = null;
      for (var i = 0; i < controllers.length; i++) {
        var c = controllers[i];
        if (c && !c._destroyed && c.state.term && c.state.term.id === tid) { ctrl = c; break; }
      }
    }
    if (!ctrl) return;
    var t = ctrl.state.term;
    var data = ev.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (e) { data = { type: 'output', data: data }; }
    }
    if (!data || typeof data !== 'object') data = { type: 'output', data: data == null ? '' : String(data) };
    var type = String(data.type || '');
    if (type === 'snapshot' || type === 'screen') {
      var scr = data.screen != null ? data.screen : (data.screenText != null ? data.screenText : '');
      t.screenText = String(scr == null ? '' : scr);
      if (data.writable !== undefined) t.writable = !!data.writable;
      if (t.status === 'idle' || t.status === 'opening') { t.status = 'ready'; t.statusLabel = ''; }
      clearNamedTimer(ctrl, 'termOutThrottle');
      flushTermOut(ctrl);
      updateTermStatusDom(ctrl);
    } else if (type === 'output') {
      var add = data.data != null ? String(data.data) : (data.text != null ? String(data.text) : '');
      t.screenText = (t.screenText || '') + add;
      if (t.screenText.length > 200000) t.screenText = t.screenText.slice(t.screenText.length - 200000);
      if (data.sequence != null) t.seq = data.sequence;
      if (!ctrl._timers.termOutThrottle) {
        ctrl._timers.termOutThrottle = setTimeout(function () {
          delete ctrl._timers.termOutThrottle;
          flushTermOut(ctrl);
        }, 30);
      }
    } else if (type === 'state') {
      if (data.writable !== undefined) t.writable = !!data.writable;
      var info = data.info || data;
      if (info && info.state === 'exited') {
        t.status = 'closed';
        t.statusLabel = '';
      }
      updateTermStatusDom(ctrl);
    } else if (type === 'end' || type === 'error') {
      clearNamedTimer(ctrl, 'termOutThrottle');
      flushTermOut(ctrl);
      t.status = 'closed';
      t.statusLabel = '';
      t.error = data.error ? String(data.error) : '';
      delete moduleTermMap[tid];
      updateTermStatusDom(ctrl);
    }
  }

  // ---------------- 原生事件入口 ----------------
  function handleFollowEnd(ctrl, ev) {
    if (!ctrl || ctrl._destroyed) return;
    if (ctrl.state.curId && ev.sessionId != null && String(ev.sessionId) !== String(ctrl.state.curId)) return;
    ctrl.state.following = false;
    if (ev.error != null && ev.error !== '' && String(ev.error) !== '[object Object]') {
      ctrl.state.followErr = errMsg(ev.error);
    } else if (ev.error && typeof ev.error === 'object') {
      ctrl.state.followErr = errMsg(ev.error);
    }
    if (ctrl.state.view === 'chat') renderMessages(ctrl);
  }

  function dispatchNativeItem(ev) {
    if (!ev || typeof ev !== 'object') return;
    var kind = ev.kind != null ? String(ev.kind) : '';
    if (!kind && ev.type) {
      var t = String(ev.type);
      if (t === 'approval' || t === 'question' || t === 'waterfall' || t === 'follow') kind = t;
    }
    if (ev.clientId) moduleClientId = String(ev.clientId);

    if (kind === 'ready' || kind === 'mux-ready') {
      if (ev.clientId) moduleClientId = String(ev.clientId);
      forEachCtrl(function (c) {
        if (!c.state.conn) c.state.conn = {};
        if (ev.clientId) c.state.conn.clientId = ev.clientId;
        if (ev.generation != null) c.state.conn.generation = ev.generation;
        if (c.state.wantConnected !== false) {
          c.state.conn.ready = true;
          c.state.conn.connected = true;
        }
        if (c.state.view === 'chat') renderHeaderBits(c);
        else if (c.state.view === 'home') renderHomeStatus(c);
      });
      return;
    }
    if (kind === 'emit') {
      var ename = typeof ev.event === 'string' ? ev.event : '';
      var ea = ev.args;
      if (ename === 'api-session/removed') {
        var remId = Array.isArray(ea) ? ea[0] : (ea && typeof ea === 'object' ? (ea.sessionId || ea.id) : ea);
        if (remId != null) {
          forEachCtrl(function (c) {
            c.state.sessions = (c.state.sessions || []).filter(function (s) { return sessionIdOf(s) !== String(remId); });
            if (c.state.view === 'home') renderSessions(c);
          });
        }
        return;
      }
      if (ename === 'api-session/status') {
        var sidSt = Array.isArray(ea) ? ea[0] : (ea && typeof ea === 'object' ? ea.sessionId : '');
        var runSt = Array.isArray(ea) ? ea[1] : (ea && typeof ea === 'object' ? ea.running : false);
        if (sidSt != null) {
          forEachCtrl(function (c) {
            updateListRunning(c, String(sidSt), !!runSt);
            if (c.state.view === 'home') renderSessions(c);
          });
        }
        return;
      }
      if (ename === 'api-session/error') {
        var em = ea && typeof ea === 'object' ? (ea.message || ea.error || '') : String(ea || '');
        if (em) {
          forEachCtrl(function (c) {
            if (c.state.view === 'chat' && c.state.curId) toast(c, String(em).slice(0, 200));
          });
        }
        return;
      }
      if (ename === 'goal/activation-changed') {
        var gi = Array.isArray(ea) ? ea[0] : ea;
        if (gi && gi.sessionId && gi.goal) {
          forEachCtrl(function (c) {
            if (c.state.curId && String(gi.sessionId) === String(c.state.curId)) {
              var ng = normalizeGoal(gi.goal);
              if (ng) {
                c.state.goal = ng;
                renderGoal(c);
              }
            }
          });
        }
        return;
      }
      if (ename.indexOf('session') !== -1 || ename.indexOf('workspace') !== -1 || ename.indexOf('api-session') !== -1) {
        forEachCtrl(function (c) {
          if (c.state.view === 'home' && (c.state.conn && c.state.conn.ready)) {
            if (!c._timers.emitReload) {
              c._timers.emitReload = setTimeout(function () {
                delete c._timers.emitReload;
                loadSessions(c);
              }, 200);
            }
          }
        });
      }
      return;
    }
    if (kind === 'waterfall') {
      var evName = String(ev.event || '');
      if (evName === 'approval/request') {
        upsertApproval({
          sessionId: ev.sessionId || ev.agentId || '',
          eventId: ev.eventId,
          request: ev.request || {},
          toolName: ev.toolName || (ev.request && ev.request.toolName) || (ev.request && ev.request.tool),
          callId: ev.callId || (ev.request && ev.request.callId),
          reason: ev.reason != null ? ev.reason : (ev.request && ev.request.reason),
          displayReason: ev.displayReason != null ? ev.displayReason : (ev.request && ev.request.displayReason),
          clientId: ev.clientId || ''
        });
      } else if (evName === 'user-questions/request') {
        upsertQuestion({
          sessionId: ev.sessionId || ev.agentId || '',
          eventId: ev.eventId,
          request: ev.request || {},
          clientId: ev.clientId || ''
        });
      } else if (ev.eventId != null && ev.eventId !== '') {
        sendWaterfallResult(ev.eventId, { kind: 'next' }).catch(function () {});
      }
      return;
    }
    if (kind === 'approval') {
      upsertApproval(ev);
      return;
    }
    if (kind === 'question') {
      upsertQuestion(ev);
      return;
    }
    if (kind === 'waterfall-cancel' || kind === 'approval-gone' || kind === 'approval-resolved' || kind === 'approval-cancel') {
      removeCardsForEventId(ev.eventId);
      return;
    }
    if (kind === 'question-wait') {
      handleQuestionWait(ev);
      return;
    }
    if (kind === 'question-wait-end') {
      handleQuestionWaitEnd(ev);
      return;
    }
    if (kind === 'follow') {
      forEachCtrl(function (c) {
        if (!c.state.curId || String(ev.sessionId) !== String(c.state.curId)) return;
        c.state.following = false;
        c.state.followErr = '';
        handleFollowData(c, ev.data);
      });
      return;
    }
    if (kind === 'follow-end') {
      forEachCtrl(function (c) { handleFollowEnd(c, ev); });
      return;
    }
    if (kind === 'mux-closed' || kind === 'dsh-disconnected' || kind === 'engine-stopped' || kind === 'disconnected') {
      var reason = ev.reason || ev.error || '事件流已断开';
      forEachCtrl(function (c) { onEngineDisconnected(c, String(reason)); });
      return;
    }
    if (kind === 'mux-open' || kind === 'connected' || kind === 'dsh-connected') {
      forEachCtrl(function (c) {
        if (c.state.wantConnected !== false) {
          c.state.conn.ready = true;
          c.state.conn.connected = true;
          if (c.state.view === 'chat') renderHeaderBits(c);
          else if (c.state.view === 'home') renderHomeStatus(c);
        }
      });
      return;
    }
    if (kind === 'terminal' || kind === 'terminal-data') {
      handleTerminalEvent(ev);
      return;
    }
  }

  function handleNativeEvent(payload) {
    try {
      var list = payload;
      if (typeof list === 'string') {
        try { list = JSON.parse(list); } catch (e) { return; }
      }
      if (Array.isArray(list)) {
        for (var i = 0; i < list.length; i++) {
          try { dispatchNativeItem(list[i]); } catch (e2) {}
        }
        return;
      }
      dispatchNativeItem(list);
    } catch (e3) {}
  }

  function freshControllerState(opts) {
    var wantConn = !(opts && opts.wantConnected === false);
    return {
      view: 'boot',
      guideMode: '',
      guideErr: '',
      guidePct: null,
      connecting: false,
      reconnecting: false,
      conn: { ready: false, connected: false, generation: 0, clientId: '', lastError: '' },
      wantConnected: wantConn,
      svcBusy: {},
      svcErr: {},
      manualBusy: false,
      manualOpen: false,
      sessions: [],
      sessionsErr: '',
      search: '',
      showArchived: false,
      modelCatalog: null,
      curId: null,
      curTitle: '',
      cwd: '',
      modelLabel: '',
      permValue: '',
      permLabel: '',
      permItems: [],
      eventsBySeq: {},
      cursor: -1,
      hasMore: false,
      hasSnapshot: false,
      loadingOlder: false,
      loadingMore: false,
      drafts: {},
      draftOrder: [],
      pendingPrompts: [],
      running: false,
      followErr: '',
      following: false,
      followRetries: 0,
      projections: { values: {} },
      goal: null,
      promptMode: 'queue',
      subview: '',
      files: freshFiles(),
      term: freshTerm(),
      shells: []
    };
  }

  function climbAttr(t, root, attr) {
    var cur = t;
    while (cur && cur !== root) {
      if (cur.nodeType === 1 && cur.getAttribute && cur.getAttribute(attr) !== null) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  function hasClassUp(t, root, cls) {
    var cur = t;
    while (cur && cur !== root) {
      if (cur.nodeType === 1 && cur.classList && cur.classList.contains(cls)) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  function setManualFormOpen(ctrl, openFlag) {
    var f = ctrl.refs.manualForm;
    if (!f) return;
    f.hidden = !openFlag;
    ctrl.state.manualOpen = !!openFlag;
    if (ctrl.refs.manualToggleBtn) {
      ctrl.refs.manualToggleBtn.setAttribute('aria-expanded', openFlag ? 'true' : 'false');
    }
  }

  function refreshCurrentView(ctrl) {
    try {
      renderViews(ctrl);
    } catch (e) {}
  }

  function handleDshAction(ctrl, act, btn, ev) {
    var st = ctrl.state;
    var refs = ctrl.refs;
    switch (act) {
      case 'exit':
        if (ctrl.mode === 'overlay') closeOverlayInstance(true);
        else if (isFn(ctrl.opts.onClose)) {
          try { ctrl.opts.onClose(); } catch (e0) {}
        }
        return true;
      case 'open-web':
        request('dsh_open_web', {}).then(function () {}, function (err) {
          toast(ctrl, '打开失败：' + errMsg(err));
        });
        return true;
      case 'refresh':
      case 'guide-retry':
        if (act === 'refresh' && st.view === 'home' && st.conn && st.conn.ready && st.conn.connected !== false) {
          loadSessions(ctrl);
          loadTermShellsQuiet(ctrl);
        } else {
          initDetect(ctrl).catch(function () {});
        }
        return true;
      case 'go-remote':
        if (isFn(ctrl.opts.onOpenRemote)) {
          try { ctrl.opts.onOpenRemote(); } catch (e1) {}
        } else {
          toast(ctrl, '请前往「电脑任务」页面连接远程 DSH');
        }
        return true;
      case 'connect':
        clearReconnectAll();
        reconn.attempt = 0;
        connectEngine(ctrl).catch(function () {});
        return true;
      case 'force-connect':
        clearReconnectAll();
        reconn.attempt = 0;
        connectEngine(ctrl).catch(function () {});
        return true;
      case 'reconnect':
        clearReconnectAll();
        reconn.attempt = 0;
        st.wantConnected = true;
        wantConnectedGlobal = true;
        // connectEngine already follows the session on success.
        connectEngine(ctrl).catch(function () {});
        return true;
      case 'disconnect':
        manualDisconnect(ctrl);
        return true;
      case 'toggle-manual':
        setManualFormOpen(ctrl, refs.manualForm && refs.manualForm.hidden);
        return true;
      case 'toggle-key':
        if (refs.manualForm) {
          var kin = refs.manualForm.querySelector('[name=dshKey]');
          if (kin) {
            var isPw = kin.getAttribute('type') === 'password';
            kin.setAttribute('type', isPw ? 'text' : 'password');
            if (btn) btn.textContent = isPw ? '隐藏' : '显示';
          }
        }
        return true;
      case 'manual-submit':
        submitManualKey(ctrl);
        return true;
      case 'new-session':
        openNewSessionSheet(ctrl);
        return true;
      case 'toggle-archived':
        st.showArchived = !st.showArchived;
        renderSessions(ctrl);
        return true;
      case 'reload-sessions':
        loadSessions(ctrl);
        return true;
      case 'chat-back':
        closeChat(ctrl);
        return true;
      case 'open-files':
        openFilesPanel(ctrl);
        return true;
      case 'open-term':
        openTermPanel(ctrl);
        return true;
      case 'pick-model':
        openModelPicker(ctrl);
        return true;
      case 'pick-permission':
        openPermissionPicker(ctrl);
        return true;
      case 'new-goal':
      case 'goal-edit':
        openGoalEditor(ctrl);
        return true;
      case 'open-cmd':
        openCmdSheet(ctrl);
        return true;
      case 'goal-pause':
        goalAction(ctrl, 'pause');
        return true;
      case 'goal-resume':
        goalAction(ctrl, 'resume');
        return true;
      case 'goal-clear':
        goalAction(ctrl, 'clear');
        return true;
      case 'load-older':
        loadOlder(ctrl);
        return true;
      case 'retry-follow':
        if (st.curId) sendFollow(ctrl, st.curId);
        return true;
      case 'at-file':
        if (refs.input) ctrl.lastCaret = typeof refs.input.selectionStart === 'number' ? refs.input.selectionStart : (refs.input.value || '').length;
        if (st.subview === 'files') closeSubview(ctrl);
        else openFilesPanel(ctrl);
        return true;
      case 'send':
        sendPrompt(ctrl);
        return true;
      case 'stop':
        if (st.curId) {
          rpc('session/cancel', { request: { sessionId: st.curId } }).then(function () {
            toast(ctrl, '已发送停止请求');
          }, function (err) {
            toast(ctrl, '停止失败：' + errMsg(err));
          });
        }
        return true;
      case 'close-sub':
        closeSubview(ctrl);
        return true;
      case 'files-root':
        loadFiles(ctrl, '');
        return true;
      case 'files-up':
        var curP = String(st.files.path || '');
        var parts = curP ? curP.split('/') : [];
        parts.pop();
        loadFiles(ctrl, parts.join('/'));
        return true;
      case 'pv-at':
        if (st.files.preview && st.files.preview.path) insertFileRef(ctrl, st.files.preview.path);
        return true;
      case 'pv-more':
        loadMorePreview(ctrl);
        return true;
      case 'pv-close':
        st.files.preview = null;
        st.files.pvSeq = (st.files.pvSeq || 0) + 1;
        renderPreview(ctrl);
        return true;
      case 'term-start':
        startTerm(ctrl);
        return true;
      case 'term-stop':
        stopTerm(ctrl);
        return true;
      case 'term-send':
        sendTermLine(ctrl);
        return true;
      default:
        return false;
    }
  }

  function loadTermShellsQuiet(ctrl) {
    try { loadShells(ctrl); } catch (e) {}
  }

  function bindRootEvents(ctrl) {
    var root = ctrl.el;

    root.addEventListener('click', function (ev) {
      if (ctrl._destroyed) return;
      activeCtrl = ctrl;
      var t = ev.target;
      if (!t) return;
      var st = ctrl.state;
      var el;
      var val;

      el = climbAttr(t, root, 'data-tkey');
      if (el) {
        stopDomEvent(ev);
        var tk = el.getAttribute('data-tkey');
        if (Object.prototype.hasOwnProperty.call(TERM_KEYS, tk)) sendTermData(ctrl, TERM_KEYS[tk]);
        return;
      }

      el = climbAttr(t, root, 'data-crumb');
      if (el) {
        stopDomEvent(ev);
        var ci = Number(el.getAttribute('data-crumb'));
        var targets = st.files.crumbTargets || [];
        loadFiles(ctrl, typeof targets[ci] === 'string' ? targets[ci] : '');
        return;
      }

      el = climbAttr(t, root, 'data-f-at');
      if (el) {
        stopDomEvent(ev);
        var ai = Number(el.getAttribute('data-f-at'));
        var ae = (st.files.entries || [])[ai];
        if (ae && ae.name) insertFileRef(ctrl, joinRelPath(st.files.path, ae.name));
        return;
      }

      el = climbAttr(t, root, 'data-f-open');
      if (el) {
        stopDomEvent(ev);
        var fi = Number(el.getAttribute('data-f-open'));
        var fe = (st.files.entries || [])[fi];
        if (fe && fe.name) {
          var fullP = joinRelPath(st.files.path, fe.name);
          if (fe.type === 'directory') loadFiles(ctrl, fullP);
          else openFilePreview(ctrl, fullP);
        }
        return;
      }

      el = climbAttr(t, root, 'data-ap-go');
      if (el && !hasClassUp(el, root, 'dsh-ap') && !hasClassUp(el, root, 'dsh-qcard')) {
        stopDomEvent(ev);
        val = el.getAttribute('data-ap-go');
        if (val) {
          if (st.view !== 'chat' || st.curId !== val) openSession(ctrl, val);
        }
        return;
      }

      el = climbAttr(t, root, 'data-dsh-menu');
      if (el) {
        stopDomEvent(ev);
        val = el.getAttribute('data-dsh-menu');
        if (val) openSessionMenu(ctrl, val);
        return;
      }

      el = climbAttr(t, root, 'data-dsh-import');
      if (el) {
        stopDomEvent(ev);
        val = el.getAttribute('data-dsh-import');
        if (val) importService(ctrl, val);
        return;
      }

      el = climbAttr(t, root, 'data-s-open');
      if (el) {
        stopDomEvent(ev);
        val = el.getAttribute('data-s-open');
        if (val) openSession(ctrl, val);
        return;
      }

      el = climbAttr(t, root, 'data-chcopy');
      if (el) {
        stopDomEvent(ev);
        var box = el.parentNode;
        var pre = box && box.querySelector ? box.querySelector('pre') : null;
        if (!pre) {
          var par = box && box.parentNode;
          pre = par && par.querySelector ? par.querySelector('pre') : null;
        }
        var txt = pre ? (pre.textContent || '') : '';
        try { copyText(txt); } catch (e0) {}
        toast(ctrl, '已复制');
        return;
      }

      el = climbAttr(t, root, 'data-mode');
      if (el && el.classList && el.classList.contains('dsh-mode')) {
        stopDomEvent(ev);
        var m = el.getAttribute('data-mode');
        st.promptMode = m === 'steer' ? 'steer' : 'queue';
        renderHeaderBits(ctrl);
        return;
      }

      el = climbAttr(t, root, 'data-dsh');
      if (el) {
        if (el.disabled) return;
        var act = el.getAttribute('data-dsh');
        if (handleDshAction(ctrl, act, el, ev)) {
          stopDomEvent(ev);
          return;
        }
      }
    }, false);

    root.addEventListener('input', function (ev) {
      if (ctrl._destroyed) return;
      var t = ev.target;
      if (!t || !t.getAttribute) return;
      var st = ctrl.state;
      if (t.getAttribute('data-dsh-search') !== null) {
        st.search = t.value || '';
        renderSessions(ctrl);
        return;
      }
      if (t.id === 'dshInput' || (t.classList && t.classList.contains('dsh-term-in'))) {
        if (t.id === 'dshInput' && typeof t.selectionStart === 'number') ctrl.lastCaret = t.selectionStart;
      }
    }, false);

    root.addEventListener('change', function (ev) {
      if (ctrl._destroyed) return;
      var t = ev.target;
      if (!t || !t.getAttribute) return;
      if (t.getAttribute('data-term-shell') !== null) {
        ctrl.state.term.shellPath = t.value || '';
        return;
      }
      if (t.getAttribute('data-dsh-search') !== null) {
        ctrl.state.search = t.value || '';
        renderSessions(ctrl);
        return;
      }
    }, false);

    root.addEventListener('keyup', function (ev) {
      if (ctrl._destroyed) return;
      var t = ev.target;
      if (t && t.id === 'dshInput' && typeof t.selectionStart === 'number') ctrl.lastCaret = t.selectionStart;
    }, false);

    root.addEventListener('keydown', function (ev) {
      if (ctrl._destroyed) return;
      var t = ev.target;
      if (!t) return;
      if (t.id === 'dshInput') {
        if (ev.key === 'Enter' || ev.keyCode === 13) {
          if (!ev.shiftKey && !ev.isComposing) {
            ev.preventDefault();
            sendPrompt(ctrl);
          }
        }
      } else if (t.classList && t.classList.contains('dsh-term-in')) {
        if (ev.key === 'Enter' || ev.keyCode === 13) {
          ev.preventDefault();
          sendTermLine(ctrl);
        }
      }
    }, false);
  }

  function setupBackForCtrl(ctrl) {
    if (ctrl.mode !== 'overlay') return;
    ctrl.backFn = function () {
      if (ctrl._destroyed || ctrl._closed) return false;
      if (!ctrl.overlayEl || !d.body.contains(ctrl.overlayEl)) return false;
      if (ctrl.overlayEl.hidden) return false;
      if (fbStack.length) {
        closeFallbackTop();
        return true;
      }
      var st = ctrl.state;
      if (st.view === 'chat' && st.subview) {
        closeSubview(ctrl);
        return true;
      }
      if (st.view === 'chat') {
        closeChat(ctrl);
        return true;
      }
      closeOverlayInstance(true);
      return true;
    };
    if (w.BackDispatcher && isFn(w.BackDispatcher.register)) {
      ctrl.offBack = w.BackDispatcher.register('dsh-overlay-' + (++ovSeq), ctrl.backFn, 650);
    } else {
      ctrl.backKeyFn = function (ev) {
        if (ev && (ev.key === 'Escape' || ev.keyCode === 27)) {
          if (ctrl.backFn() && ev.preventDefault) ev.preventDefault();
        }
      };
      d.addEventListener('keydown', ctrl.backKeyFn, false);
    }
  }

  function destroyCtrl(ctrl, userInitiated) {
    if (!ctrl || ctrl._destroyed) return;
    ctrl._destroyed = true;
    ctrl._closed = true;
    var st = ctrl.state || {};
    var sid = st.curId;
    var tid = st.term && st.term.id;
    var opts = ctrl.opts || {};

    stopProgressPoll(ctrl);
    if (reconn.owner === ctrl) {
      try { clearReconnectAll(); } catch (eRc) {}
    }

    if (ctrl.offBack) {
      try { ctrl.offBack(); } catch (e0) {}
      ctrl.offBack = null;
    }
    if (ctrl.backKeyFn) {
      try { d.removeEventListener('keydown', ctrl.backKeyFn, false); } catch (e1) {}
      ctrl.backKeyFn = null;
    }

    var k;
    if (ctrl._timers) {
      for (k in ctrl._timers) {
        if (Object.prototype.hasOwnProperty.call(ctrl._timers, k) && ctrl._timers[k]) {
          try {
            clearTimeout(ctrl._timers[k]);
            clearInterval(ctrl._timers[k]);
          } catch (e2) {}
          delete ctrl._timers[k];
        }
      }
    }
    if (ctrl.timers && ctrl.timers.length) {
      for (var i = 0; i < ctrl.timers.length; i++) {
        try {
          clearTimeout(ctrl.timers[i]);
          clearInterval(ctrl.timers[i]);
        } catch (e3) {}
      }
      ctrl.timers = [];
    }

    if (ctrl.popups && ctrl.popups.length) {
      var list = ctrl.popups.slice();
      ctrl.popups = [];
      for (var j = 0; j < list.length; j++) {
        if (list[j] && isFn(list[j].close)) {
          try { list[j].close(); } catch (e4) {}
        }
      }
    }

    try { closeSubview(ctrl); } catch (e5) {}

    if (hasBridge()) {
      try {
        if (sid) request('dsh_unfollow', { sessionId: sid }).catch(function () {});
      } catch (e6) {}
      try {
        if (tid) request('dsh_term_close', { id: tid }).catch(function () {});
      } catch (e7) {}
    }
    if (tid && moduleTermMap[tid] === ctrl) {
      try { delete moduleTermMap[tid]; } catch (e8) {}
    }

    var ci = controllers.indexOf(ctrl);
    if (ci >= 0) controllers.splice(ci, 1);

    if (ctrl.overlayEl) {
      try { ctrl.overlayEl.__dshCtrl = null; } catch (e9) {}
      if (ctrl.overlayEl.parentNode) {
        try { ctrl.overlayEl.parentNode.removeChild(ctrl.overlayEl); } catch (e10) {}
      }
    }
    if (ctrl.el) {
      try { ctrl.el.__dshCtrl = null; } catch (e11) {}
      if (ctrl.mode === 'embedded' && ctrl.el.parentNode && opts.keepDom !== true) {
        try { ctrl.el.parentNode.removeChild(ctrl.el); } catch (e12) {}
      }
    }

    if (overlayState && overlayState.ctrl === ctrl) overlayState = null;
    if (activeCtrl === ctrl) {
      activeCtrl = null;
      for (var m = controllers.length - 1; m >= 0; m--) {
        if (!controllers[m]._destroyed) { activeCtrl = controllers[m]; break; }
      }
    }

    if (!ctrl._closeFired && (userInitiated || opts.fireClose === true) && isFn(opts.onClose)) {
      ctrl._closeFired = true;
      try { opts.onClose(); } catch (eCb) {}
    }
  }

  function createController(rootEl, opts, mode, overlayEl) {
    opts = opts || {};
    if (rootEl.__dshCtrl && !rootEl.__dshCtrl._destroyed) {
      destroyCtrl(rootEl.__dshCtrl, false);
    }
    var ctrl = {
      opts: opts,
      mode: mode || opts.mode || 'embedded',
      overlayEl: overlayEl || null,
      el: rootEl,
      popups: [],
      timers: [],
      _timers: {},
      _destroyed: false,
      _closed: false,
      _closeFired: false,
      offBack: null,
      backKeyFn: null,
      backFn: null,
      lastCaret: 0,
      refs: {},
      state: freshControllerState(opts)
    };
    rootEl.__dshCtrl = ctrl;
    controllers.push(ctrl);
    activeCtrl = ctrl;
    buildSkeleton(ctrl);
    bindRootEvents(ctrl);
    setupBackForCtrl(ctrl);
    renderAll(ctrl);
    initDetect(ctrl).catch(function () {});
    return ctrl;
  }

  function mountDsh(container, opts) {
    var host = container;
    if (typeof host === 'string') host = d.querySelector(host);
    if (!host || host.nodeType !== 1) throw new Error('LingdaDsh.mount: 需要有效的容器元素');
    opts = opts || {};
    var mode = opts.mode || 'embedded';
    var rootEl = null;
    var ch = host.children || [];
    for (var i = 0; i < ch.length; i++) {
      if (ch[i].classList && ch[i].classList.contains('dsh-root')) { rootEl = ch[i]; break; }
    }
    if (!rootEl) {
      rootEl = d.createElement('div');
      rootEl.className = 'dsh-root';
      host.appendChild(rootEl);
    }
    var ctrlOpts = {};
    for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) ctrlOpts[k] = opts[k];
    ctrlOpts.mode = mode;
    var ctrl = createController(rootEl, ctrlOpts, mode, null);
    var handle = {
      id: 'ctrl' + controllers.length + '_' + Date.now(),
      el: ctrl.el,
      ctrl: ctrl,
      show: function () {
        if (ctrl._destroyed) return;
        ctrl.el.hidden = false;
        if (ctrl.overlayEl) ctrl.overlayEl.hidden = false;
        activeCtrl = ctrl;
        renderAll(ctrl);
      },
      hide: function () {
        if (ctrl._destroyed) return;
        ctrl.el.hidden = true;
      },
      destroy: function () {
        destroyCtrl(ctrl, false);
      },
      unmount: function () {
        destroyCtrl(ctrl, false);
      },
      refresh: function () {
        if (ctrl._destroyed) return Promise.resolve();
        if (!hasBridge()) return initDetect(ctrl);
        if (ctrl.state.view === 'home') return loadSessions(ctrl);
        if (ctrl.state.view === 'chat' && ctrl.state.curId) {
          sendFollow(ctrl, ctrl.state.curId);
          return Promise.resolve();
        }
        return initDetect(ctrl);
      },
      openSession: function (sid) {
        if (!ctrl._destroyed && sid) openSession(ctrl, String(sid));
      },
      close: function () {
        destroyCtrl(ctrl, false);
      }
    };
    ctrl.handle = handle;
    return handle;
  }

  function closeOverlayInstance(userInitiated) {
    if (!overlayState) return;
    var os = overlayState;
    overlayState = null;
    destroyCtrl(os.ctrl, userInitiated);
  }

  function openOverlay(opts) {
    opts = opts || {};
    if (overlayState && overlayState.ctrl && !overlayState.ctrl._destroyed && overlayState.overlayEl && overlayState.overlayEl.parentNode) {
      var os = overlayState;
      if (opts) {
        for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) os.ctrl.opts[k] = opts[k];
      }
      os.overlayEl.hidden = false;
      os.ctrl.el.hidden = false;
      activeCtrl = os.ctrl;
      return os.handle;
    }
    var ov = d.createElement('div');
    ov.className = 'dsh-overlay';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-label', '本机 DSH');
    var root = d.createElement('div');
    root.className = 'dsh-root';
    ov.appendChild(root);
    d.body.appendChild(ov);
    var ctrlOpts = {};
    for (var k2 in opts) if (Object.prototype.hasOwnProperty.call(opts, k2)) ctrlOpts[k2] = opts[k2];
    ctrlOpts.mode = 'overlay';
    var ctrl = createController(root, ctrlOpts, 'overlay', ov);
    var handle = {
      el: root,
      overlayEl: ov,
      ctrl: ctrl,
      show: function () {
        ov.hidden = false;
        root.hidden = false;
        activeCtrl = ctrl;
        renderAll(ctrl);
      },
      hide: function () {
        ov.hidden = true;
      },
      close: function (fireClose) {
        if (fireClose === true) opts.fireClose = true;
        closeOverlayInstance(false);
      },
      destroy: function () {
        closeOverlayInstance(false);
      },
      refresh: function () {
        if (ctrl._destroyed) return Promise.resolve();
        if (!hasBridge()) return initDetect(ctrl);
        if (ctrl.state.view === 'home') return loadSessions(ctrl);
        if (ctrl.state.view === 'chat' && ctrl.state.curId) {
          sendFollow(ctrl, ctrl.state.curId);
          if (typeof loadProjections === 'function') loadProjections(ctrl);
          return Promise.resolve();
        }
        return initDetect(ctrl);
      },
      openSession: function (sid) {
        if (!ctrl._destroyed && sid) openSession(ctrl, String(sid));
      }
    };
    ctrl.handle = handle;
    overlayState = { overlayEl: ov, ctrl: ctrl, handle: handle };
    return handle;
  }

  var LingdaDsh = {
    version: '1.0.0',
    mount: mountDsh,
    open: openOverlay,
    close: function () {
      if (!overlayState) return false;
      closeOverlayInstance(false);
      return true;
    },
    _internal: {
      controllers: controllers,
      active: null,
      request: request,
      rpc: rpc,
      handleNativeEvent: handleNativeEvent,
      mdHtml: mdHtml,
      normalizeGoal: normalizeGoal,
      uuid4: uuid4,
      stripAnsi: stripAnsi,
      readServices: readServices,
      openContinuedQuestion: openContinuedQuestion,
      approvals: approvals,
      questions: questions,
      openSession: function (sid) {
        if (activeCtrl && sid) openSession(activeCtrl, sid);
      },
      connect: function () {
        if (activeCtrl) connectEngine(activeCtrl);
      }
    }
  };
  try {
    Object.defineProperty(LingdaDsh._internal, 'active', {
      configurable: true,
      enumerable: true,
      get: function () { return activeCtrl; }
    });
  } catch (eProp) {
    LingdaDsh._internal.active = activeCtrl;
  }

  w.LingdaDsh = LingdaDsh;

  if (!w.__dshAgentHookInstalled || typeof w.__dshNativeEvent !== 'function') {
    w.__dshAgentHookInstalled = true;
    w.__dshNativeEvent = function (payload) {
      try {
        if (w.LingdaDsh && w.LingdaDsh._internal) return w.LingdaDsh._internal.handleNativeEvent(payload);
      } catch (eH) {}
      return undefined;
    };
    w.__dshEvent = w.__dshNativeEvent;
  } else {
    w.__dshEvent = w.__dshNativeEvent;
  }

})(window, document);
