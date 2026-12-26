/* select-upgrade.js — 原生 select 全文档升级：按钮 + LayerStack.picker（Chrome 91 兼容）
 * 原 <select> 保留非零尺寸 opacity:0 垫在按钮下（pointer-events:none），
 * 既让 Playwright select_option / is_visible 正常工作，又保证用户点击走统一选择器。
 */
(function (w, d) {
  'use strict';
  var CHEV = '<svg class="ld-sel-c" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.2L6 7.8l3.5-3.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var pending = false;

  function wrapSetter(s, prop) {
    try {
      var proto = s;
      var desc = null;
      while (proto && !desc) {
        desc = Object.getOwnPropertyDescriptor(proto, prop);
        proto = Object.getPrototypeOf(proto);
      }
      if (!desc || !desc.get || !desc.set || desc.configurable === false) return;
      Object.defineProperty(s, prop, {
        configurable: true,
        enumerable: desc.enumerable,
        get: function () { return desc.get.call(s); },
        set: function (v) { desc.set.call(s, v); if (s.__sync) s.__sync(); }
      });
    } catch (e) {}
  }

  function collectOptions(s) {
    var out = [];
    var kids = s.children;
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (k.tagName === 'OPTGROUP') {
        var gname = k.getAttribute('label') || '';
        var gdis = !!k.disabled;
        for (var j = 0; j < k.children.length; j++) {
          var og = k.children[j];
          if (og.tagName !== 'OPTION') continue;
          out.push({
            value: og.value,
            label: og.textContent || og.label || og.value,
            group: gname,
            disabled: !!og.disabled || gdis,
            disabledReason: og.getAttribute('data-disabled-reason') || ((og.disabled || gdis) ? (og.getAttribute('title') || '') : ''),
            badge: og.getAttribute('data-badge') || ''
          });
        }
      } else if (k.tagName === 'OPTION') {
        out.push({
          value: k.value,
          label: k.textContent || k.label || k.value,
          group: '',
          disabled: !!k.disabled,
          disabledReason: k.getAttribute('data-disabled-reason') || (k.disabled ? (k.getAttribute('title') || '') : ''),
          badge: k.getAttribute('data-badge') || ''
        });
      }
    }
    return out;
  }

  function upgradeOne(s) {
    if (s.__up || s.multiple || s.getAttribute('data-no-upgrade') === '1') return;
    if (!s.parentNode) return;
    s.__up = 1;
    var inFld = !!(s.closest && s.closest('.fld'));
    var fld = (s.closest && (s.closest('.fld') || s.closest('.kv'))) || null;

    var wrap = d.createElement('span');
    wrap.className = 'ld-sel-wrap' + (inFld ? ' full' : '');
    s.parentNode.insertBefore(wrap, s);
    wrap.appendChild(s);

    var b = d.createElement('button');
    b.type = 'button';
    b.className = 'sel ld-sel' + (inFld ? ' full' : '');
    b.innerHTML = '<span class="ld-sel-t"></span>' + CHEV;
    var labelEl = b.querySelector('.ld-sel-t');
    wrap.appendChild(b);

    s.style.position = 'absolute';
    s.style.left = '0';
    s.style.top = '0';
    s.style.width = '100%';
    s.style.height = '100%';
    s.style.opacity = '0';
    s.style.pointerEvents = 'none';
    s.style.margin = '0';
    s.tabIndex = -1;

    function titleText() {
      var lab = fld ? fld.querySelector('span') : null;
      return s.getAttribute('data-title') || (lab ? lab.textContent : '请选择');
    }
    function sync() {
      var o = s.options[s.selectedIndex];
      var txt = o ? (o.textContent || o.label || '') : '';
      if (labelEl.textContent !== txt) labelEl.textContent = txt;
      var tl = titleText();
      if (b.getAttribute('aria-label') !== tl) b.setAttribute('aria-label', tl);
    }
    s.__sync = sync;
    sync();
    wrapSetter(s, 'value');
    wrapSetter(s, 'selectedIndex');
    s.addEventListener('change', sync);
    s.addEventListener('input', sync);

    b.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (s.disabled) return;
      if (!w.LayerStack || !w.LayerStack.picker) return;
      var items = collectOptions(s);
      w.LayerStack.picker({
        title: titleText(),
        items: items,
        value: s.value,
        onPick: function (v) {
          for (var i = 0; i < s.options.length; i++) {
            if (String(s.options[i].value) === String(v)) {
              s.selectedIndex = i;
              s.value = s.options[i].value;
              break;
            }
          }
          sync();
          try { s.dispatchEvent(new Event('change', { bubbles: true })); }
          catch (err) { var ev = d.createEvent('Event'); ev.initEvent('change', true, false); s.dispatchEvent(ev); }
        }
      });
    });
  }

  function upgrade(root) {
    root = root || d;
    if (root.nodeType === 1 && root.tagName === 'SELECT') upgradeOne(root);
    if (!root.querySelectorAll) return;
    var list = root.querySelectorAll('select');
    for (var i = 0; i < list.length; i++) upgradeOne(list[i]);
  }

  function insideOwnWrap(node) {
    var el = node.nodeType === 1 ? node : node.parentNode;
    if (!el || !el.closest) return false;
    return !!el.closest('.ld-sel-wrap');
  }

  function startObserver() {
    if (!w.MutationObserver) return;
    var obs = new w.MutationObserver(function (muts) {
      if (pending) return;
      var relevant = false;
      for (var i = 0; i < muts.length; i++) {
        var m = muts[i];
        var tIn = insideOwnWrap(m.target);
        if (!tIn) { relevant = true; break; }
        var an = m.addedNodes;
        for (var j = 0; j < an.length; j++) {
          if (an[j].nodeType === 1 && !(an[j].classList && an[j].classList.contains('ld-sel-wrap'))) {
            relevant = true; break;
          }
        }
        if (relevant) break;
      }
      if (!relevant) return;
      pending = true;
      setTimeout(function () {
        pending = false;
        upgrade(d);
      }, 16);
    });
    obs.observe(d.documentElement, { childList: true, subtree: true });
  }

  w.SelectUpgrade = { upgrade: upgrade, syncAll: function () { upgrade(d); } };
  upgrade(d);
  startObserver();
})(window, document);
