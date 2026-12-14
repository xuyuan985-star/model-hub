/* viewer.js — 应用内查看器：文章阅读器（Viewer.openArticle）+ 模型成果/实测展示器（Viewer.openDemo）。
 * 目标 Chrome 91 WebView，ES2019。全屏图层 z-index 40/41，高于 #sheet(11) 与 #dlg(31)。
 * 铁律：绝不靠导航或 iframe 打开外链（WebView 会 shouldOverrideUrlLoading 跳出 App），
 * 一律 Core.net 取文本 → DOMParser 解析 → DOMPurify 白名单清洗 → 自己渲染。
 * 视频走 <video> 自己的网络栈（二进制不经 Core.net）。 */
(function (w) {
  'use strict';
  var C = w.Core;
  var esc = function (s) { return C.esc(s); };
  var doc = w.document;

  var UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

  /** 演示素材注入表：key = 模型 slug。登记后 openDemo 直接用表里的素材，不走自动抓取。
   *  形状：{ mp4:'直链', poster:'封面图', images:['图1','图2'], title:'标题', note:'一句话',
   *          blocks:[{type:'p',text:'…'}] , page:'演示页 URL' } */
  var DEMO = {};
  /** 扩展入口：Viewer.registerDemo(slug, entry) / Viewer.DEMO[slug] = entry */
  function registerDemo(slug, entry) { if (slug) DEMO[String(slug)] = entry || {}; return DEMO; }

  // ---------- 小工具 ----------
  function el(tag, cls, html) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  }
  function absUrl(href, base) {
    if (!href) return '';
    var s = String(href).trim();
    if (/^(javascript:|data:|vbscript:|#)/i.test(s)) return '';
    try { return new URL(s, base).href; } catch (e) { return ''; }
  }
  function isHttp(u) { return /^https?:\/\//i.test(String(u || '')); }
  function nowText() { return C.fmtTime(Date.now(), 'YYYY-MM-DD HH:mm'); }
  function toast(msg) { try { if (w.Native && w.Native.toast) w.Native.toast(msg); } catch (e) {} }
  function openExt(url) {
    if (!isHttp(url)) { toast('没有可用的外部链接'); return; }
    try { w.Native.openUrl(url); } catch (e) { toast('打开失败'); }
  }
  function copyUrl(url) {
    try { w.Native.copy(url); toast('已复制链接'); } catch (e) { toast('复制失败'); }
  }
  /** 分享：优先原生系统分享（Native.share），其次 Web Share，最后退回复制链接 + toast。 */
  function shareUrl(title, url) {
    if (!isHttp(url)) { toast('没有可分享的链接'); return; }
    var t = String(title || '').replace(/\s+/g, ' ').trim();
    var text = (t ? t + ' ' : '') + url;
    try {
      if (w.Native && typeof w.Native.share === 'function') { w.Native.share(text); return; }
    } catch (e) {}
    try {
      if (w.navigator && typeof w.navigator.share === 'function') {
        var p = w.navigator.share({ title: t || '灵搭', text: t, url: url });
        if (p && typeof p.catch === 'function') p.catch(function () {});
        return;
      }
    } catch (e2) {}
    copyUrl(url);
    toast('系统分享不可用，已复制链接');
  }

  // ---------- 图层 ----------
  var mask = null, layer = null, body = null, ttlEl = null, prog = null, open = false;
  var stack = [];            // 文章跳转栈：{title,url,src,at,summary,opts}
  var curKind = '';          // 'article' | 'demo'
  var onCloseCb = null;
  var prevOverflow = '';
  var scrollLocked = false;  // lockScroll 已经加锁：退场期间又被 show() 打开时，别把 'hidden' 当成原始值记下来
  var closeTimer = 0;
  var lastFocus = null;     // 打开前持有焦点的元素：层真正收起后还回去
  var menuEl = null, moreBtn = null, menuOpen = false, menuTimer = 0;
  // ---------- 内容态切换衔接（只动 transform / opacity） ----------
  var curStage = null;      // 当前在屏的内容节点（.vw-stage）；body 里同一时刻只有一个
  var swapTimer = 0;        // 退场定时器：旧内容淡完（140ms）才把新内容挂上去
  var swapNodes = [];       // 正在淡出的旧内容节点，退场结束 / 被打断时一把清掉
  var freshOpen = false;    // 刚从关闭态打开：首屏内容直接上屏，交给层自身的进场过渡
  var stageAt = 0;          // 当前内容节点挂进 DOM 的时刻：同一拍里连着换时不做淡出

  /** 掐掉退场定时器并摘掉所有正在淡出的旧节点（两个态绝不同屏）。 */
  function clearSwap() {
    if (swapTimer) { try { w.clearTimeout(swapTimer); } catch (e) { /* 句柄已失效 */ } swapTimer = 0; }
    for (var i = 0; i < swapNodes.length; i++) {
      var n = swapNodes[i];
      if (n && n.parentNode) n.parentNode.removeChild(n);
    }
    swapNodes.length = 0;
  }

  function ensure() {
    if (layer) return;
    mask = el('div', 'vw-mask');
    mask.hidden = true;
    layer = el('section', 'vw');
    layer.hidden = true;
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-modal', 'true');
    layer.innerHTML =
      '<header class="vw-top">' +
        '<button class="vw-back" type="button" aria-label="返回">‹</button>' +
        '<div class="vw-ttl"><b></b><small></small></div>' +
        '<div class="vw-acts">' +
          '<button class="vw-act vw-more" type="button" data-act="more" aria-label="更多操作" aria-haspopup="true" aria-expanded="false">⋯</button>' +
          '<button class="vw-act vw-x" type="button" data-act="close" aria-label="关闭">×</button>' +
        '</div>' +
      '</header>' +
      '<div class="vw-prog"><i></i></div>' +
      '<div class="vw-body"></div>';
    doc.body.appendChild(mask);
    doc.body.appendChild(layer);
    body = layer.querySelector('.vw-body');
    ttlEl = layer.querySelector('.vw-ttl');
    prog = layer.querySelector('.vw-prog');
    moreBtn = layer.querySelector('.vw-more');

    // 右上角「⋯」浓缩键的下拉菜单：独立元素、z-index 高于查看器层（41）
    menuEl = el('div', 'vw-menu');
    menuEl.hidden = true;
    menuEl.setAttribute('role', 'menu');
    menuEl.innerHTML =
      '<button class="vw-mi" type="button" role="menuitem" data-act="share">分享</button>' +
      '<button class="vw-mi" type="button" role="menuitem" data-act="ext">在其他 app 打开</button>' +
      '<button class="vw-mi" type="button" role="menuitem" data-act="copy">复制链接</button>';
    doc.body.appendChild(menuEl);

    layer.querySelector('.vw-back').addEventListener('click', function () { back(); });
    layer.querySelector('.vw-acts').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!b) return;
      var act = b.getAttribute('data-act');
      if (act === 'close') close();
      else if (act === 'more') toggleMenu();
    });
    menuEl.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!b) return;
      var act = b.getAttribute('data-act');
      closeMenu();
      if (act === 'share') shareUrl(curTitle(), curUrl());
      else if (act === 'ext') openExt(curUrl());
      else if (act === 'copy') copyUrl(curUrl());
    });
    // 点菜单外面自动收起。顶栏按钮（‹ / ⋯ / ×）不走这里：它们自己在 back()/close() 里按「菜单优先」判断
    doc.addEventListener('click', function (e) {
      if (!menuOpen) return;
      var t = e.target;
      if (!t || !t.closest) { closeMenu(); return; }
      if (menuEl.contains(t)) return;
      if (t.closest('[data-act="more"]')) return;
      if (t.closest('.vw-back') || t.closest('.vw-acts')) return;
      closeMenu();
    }, true);
    mask.addEventListener('click', function () { close(); });

    // 正文里的 <a> 一律拦截：继续在同一个查看器里打开，不跳出 App
    body.addEventListener('click', function (e) {
      var a = e.target.closest ? e.target.closest('a[href]') : null;
      if (!a) return;
      e.preventDefault(); e.stopPropagation();
      var href = a.getAttribute('data-vw-href') || a.getAttribute('href');
      if (!isHttp(href)) { toast('这个链接没法在应用内打开'); return; }
      openArticle({ title: a.textContent.replace(/\s+/g, ' ').trim().slice(0, 80) || hostOf(href), url: href, src: hostOf(href) }, { push: true });
    });
    // 拦掉正文里任何 form 提交 / 媒体自动跳转
    body.addEventListener('submit', function (e) { e.preventDefault(); });
    // P3-28：viewer:close 现在有真实监听者 —— 事件在「层真正收起」那一刻发，由它解锁滚动 + 归还焦点
    w.addEventListener('viewer:close', function () { onLayerClosed(); });
  }

  function curUrl() {
    var top = stack[stack.length - 1];
    if (top && top.url) return top.url;
    return layer && layer.getAttribute('data-url') || '';
  }
  function curTitle() {
    var top = stack[stack.length - 1];
    if (top && top.title) return top.title;
    try { return ttlEl ? ttlEl.querySelector('b').textContent : ''; } catch (e) { return ''; }
  }

  // ---------- 右上角「⋯」下拉菜单 ----------
  function placeMenu() {
    if (!menuEl || !moreBtn) return;
    var r = moreBtn.getBoundingClientRect();
    var vw = w.innerWidth || doc.documentElement.clientWidth || 360;
    var mw = menuEl.offsetWidth || 176;
    var right = Math.round(vw - r.right);
    if (right < 8) right = 8;
    if (vw - right - mw < 8) { menuEl.style.right = 'auto'; menuEl.style.left = '8px'; }
    else { menuEl.style.left = 'auto'; menuEl.style.right = right + 'px'; }
    menuEl.style.top = Math.round(r.bottom + 8) + 'px';
  }
  function openMenu() {
    if (!menuEl || menuOpen) return false;
    menuOpen = true;
    clearTimeout(menuTimer);
    menuEl.hidden = false;
    placeMenu();
    void menuEl.offsetWidth;
    menuEl.classList.add('on');
    if (moreBtn) moreBtn.setAttribute('aria-expanded', 'true');
    return true;
  }
  function closeMenu() {
    if (!menuEl || !menuOpen) return false;
    menuOpen = false;
    menuEl.classList.remove('on');
    if (moreBtn) moreBtn.setAttribute('aria-expanded', 'false');
    clearTimeout(menuTimer);
    menuTimer = setTimeout(function () { if (!menuOpen && menuEl) menuEl.hidden = true; }, 180);
    return true;
  }
  function toggleMenu() { return menuOpen ? closeMenu() : openMenu(); }
  function isMenuOpen() { return !!menuOpen; }
  function setTop(title, sub, url) {
    ttlEl.querySelector('b').textContent = title || '查看器';
    ttlEl.querySelector('small').textContent = sub || '';
    if (url) layer.setAttribute('data-url', url);
  }
  /** 用户把系统动效关掉了（prefers-reduced-motion）：内容切换直接换，不淡出也不淡入。 */
  function reduced() {
    try { return !!(w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  }

  /** 退场/打断时把挂起的那次切换立刻落地：新内容马上上屏，旧内容立刻摘掉（不让半截内容跟着层一起退场）。 */
  function flushSwap() {
    if (swapTimer) { try { w.clearTimeout(swapTimer); } catch (e) { /* 句柄已失效 */ } swapTimer = 0; }
    for (var i = 0; i < swapNodes.length; i++) {
      var n = swapNodes[i];
      if (n && n.parentNode) n.parentNode.removeChild(n);
    }
    swapNodes.length = 0;
    var st = curStage;
    if (!body || !st) return;
    while (body.firstChild) body.removeChild(body.firstChild);
    st.classList.remove('pre'); st.classList.remove('in'); st.classList.remove('on'); st.classList.remove('out');
    body.appendChild(st);
    stageAt = nowMs();
    body.scrollTop = 0;
  }

  function nowMs() { return Date.now ? Date.now() : (+new Date()); }

  /** 换正文内容：旧内容原地淡出（140ms）→ 摘掉 → 新内容淡入（160ms + 8px 上浮）。任何时刻只有一个态可见。
   *  新内容先以 .pre（display:none）挂在旧内容前面 —— 调用方立刻就能在里面找到按钮挂事件，
   *  查询也先命中新内容，但旧内容淡完之前它不占位、不上屏（两个态绝不同屏）。
   *  连续两次 setBody（退场没走完 / 同一拍里连着换）时直接顶掉，只给最终内容做淡入。返回新内容节点。 */
  function setBody(html, cls) {
    if (!body) return null;
    var next = el('div', 'vw-stage', html);
    body.className = 'vw-body' + (cls ? ' ' + cls : '');
    var first = freshOpen || !curStage;   // 首屏：层自己在进场，内容直接上屏，不叠第二层动效
    var pending = !!swapTimer;            // 上一轮退场还没走完
    freshOpen = false;
    if (pending) clearSwap();             // 掐掉退场定时器 + 摘掉正在淡出的旧节点
    var old = curStage;
    curStage = next;
    var oldGone = !old || old.parentNode !== body || old.classList.contains('pre') || old.classList.contains('out');
    var notShown = !oldGone && (nowMs() - stageAt) < 48;   // 同一拍里连着换：旧内容还没上屏，直接换，不做淡出
    if (first || reduced()) {             // 不做衔接：首屏 / 用户关掉了动效
      while (body.firstChild) body.removeChild(body.firstChild);
      body.appendChild(next);
      stageAt = nowMs();
      body.scrollTop = 0;
      return next;
    }
    if (pending || oldGone || notShown) { // 旧内容不在屏上：只给新内容做淡入
      while (body.firstChild) body.removeChild(body.firstChild);
      next.classList.add('in');
      body.appendChild(next);
      stageAt = nowMs();
      body.scrollTop = 0;
      void next.offsetWidth;
      next.classList.add('on');
      return next;
    }
    try {
      var vs = old.querySelectorAll('video');
      for (var i = 0; i < vs.length; i++) { try { vs[i].pause(); } catch (e) { /* 旧内容里的视频先停 */ } }
    } catch (e2) { /* 没有 video 也无妨 */ }
    old.classList.remove('in'); old.classList.remove('on');   // 摘掉淡入态，让 .out 的 140ms 淡出生效
    old.classList.add('out');
    swapNodes.push(old);
    next.classList.add('pre');
    body.insertBefore(next, old);         // 新内容排前面：查询先命中它（但 display:none，不可见）
    var kids = body.children;
    for (var j = kids.length - 1; j >= 0; j--) {
      var k = kids[j];
      if (k !== next && k !== old && k.parentNode) k.parentNode.removeChild(k);   // 清掉任何残留，绝不同屏
    }
    swapTimer = w.setTimeout(function () {
      swapTimer = 0;
      for (var i = 0; i < swapNodes.length; i++) {
        var n = swapNodes[i];
        if (n && n.parentNode) n.parentNode.removeChild(n);
      }
      swapNodes.length = 0;
      if (!body || !curStage) return;
      var st = curStage;
      st.classList.remove('pre');
      st.classList.add('in');
      stageAt = nowMs();
      body.scrollTop = 0;
      void st.offsetWidth;
      st.classList.add('on');
    }, 150);
    return next;
  }
  function busy(on) {
    if (!prog) return;
    prog.classList.toggle('on', !!on);
  }
  function lockScroll(on) {
    var de = doc.documentElement, pg = doc.getElementById('page');
    if (on) {
      if (scrollLocked) return;          // 重复加锁：prevOverflow 必须是加锁之前的值，否则解锁时会把 'hidden' 还回去
      scrollLocked = true;
      prevOverflow = de.style.overflow || '';
      de.style.overflow = 'hidden';
      doc.body.classList.add('vw-open');
      if (pg) pg.style.overflow = 'hidden';
    } else {
      if (!scrollLocked) return;         // 已经解锁过：别把别人后来设的 overflow 抹掉
      scrollLocked = false;
      de.style.overflow = prevOverflow;
      doc.body.classList.remove('vw-open');
      if (pg) pg.style.overflow = '';
    }
  }

  function show(kind) {
    if(kind!=='article')loadToken++;
    ensure();
    clearTimeout(closeTimer); closeTimer = 0;
    closeMenu();
    curKind = kind || curKind;
    if (!open) {
      try { lastFocus = doc.activeElement || null; } catch (e) { lastFocus = null; }
      open = true;
      freshOpen = true;              // 进场过渡（220ms）期间内容直接上屏，不再叠内容淡入
      mask.hidden = false; layer.hidden = false;
      layer.classList.remove('out');
      mask.classList.remove('out');
      lockScroll(true);
    }
  }

  /** 关闭查看器（返回键 / × / 遮罩都走这里）。返回 true 表示确实关了一层。 */
  function close(opts) {
    if (!open) return false;
    opts = opts || {};
    // 返回键 / × / 遮罩：菜单开着时先只收菜单（优先级 菜单 > 查看器 > sheet > 页面）
    if (menuOpen && !opts.all && !opts.silent) { closeMenu(); return true; }
    if (!opts.silent && stack.length > 1 && !opts.all) { back(); return true; }
    loadToken++;
    open = false;
    stack.length = 0;
    closeMenu();
    var kind = curKind;
    curKind = '';
    layer.classList.add('out');
    mask.classList.add('out');
    flushSwap();               // 退场前把挂起的内容切换落地：新内容先上屏，再整体退场
    try {
      var vs = body.querySelectorAll('video');
      for (var i = 0; i < vs.length; i++) { try { vs[i].pause(); vs[i].removeAttribute('src'); vs[i].load(); } catch (e2) { /* 已经停了 */ } }
    } catch (e) { /* 没有 video 也无妨 */ }
    clearTimeout(closeTimer);
    // P3-25：退场过渡（.vw / .vw-mask 各 220ms）走完才解锁滚动，底页不许在遮罩还压着的时候先滚起来。
    // P3-28：viewer:close 事件 + onClose 回调改到「层真正收起」这一刻发一次，不再是没人听的空派发。
    closeTimer = setTimeout(function () {
      closeTimer = 0;
      if (open) return;                 // 退场期间又被 show() 打开：定时器已被 show() 掐掉，这里只是兜底
      layer.hidden = true; mask.hidden = true;
      layer.classList.remove('out'); mask.classList.remove('out');
      body.innerHTML = ''; busy(false);
      curStage = null; clearSwap();
      try {
        w.dispatchEvent(new w.CustomEvent('viewer:close', { detail: { kind: kind } }));
      } catch (e) { onLayerClosed(); }
      if (typeof onCloseCb === 'function') { try { onCloseCb(kind); } catch (e) {} }
    }, 230);
    return true;
  }

  /** 返回上一层（文章跳转栈），栈里只有一条时等价于关闭。 */
  function back() {
    if (!open) return false;
    if (menuOpen) { closeMenu(); return true; }
    if (stack.length > 1) {
      stack.pop();
      var prev = stack[stack.length - 1];
      loadArticle(prev, prev.opts);
      return true;
    }
    return close({ all: true });
  }

  /** 层真正收起后的收尾：解锁滚动 + 把焦点还给打开它的元素。由 viewer:close 监听者调用。 */
  function onLayerClosed() {
    lockScroll(false);
    var f = lastFocus;
    lastFocus = null;
    if (!f || f === doc.body || !doc.body || !doc.body.contains(f)) return;
    try { f.focus({ preventScroll: true }); } catch (e) { try { f.focus(); } catch (e2) {} }
  }

  /** P2-22：按 DOM 可见性判断，不看布尔标记 —— 退场过渡里层还盖在底页上、还在拦点击，这时必须算开着。 */
  function isOpen() {
    if (!layer || layer.hidden) return false;
    var cs = null;
    try { cs = w.getComputedStyle ? w.getComputedStyle(layer) : null; } catch (e) { cs = null; }
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
    // 进场首帧 opacity 还是 0，但 display 已经回来、层已经在拦点击 → 算开着；退场（.out）只看 opacity 有没有真的归 0。
    if (layer.classList.contains('out')) return cs ? parseFloat(cs.opacity) > 0 : true;
    return true;
  }
  function onClose(fn) { onCloseCb = fn; }

  // 先从专用正文区读取，通用网页再用 Readability。所有路径最后走同一套白名单。
  var ALLOW_TAGS = ['p','br','hr','b','strong','em','i','sub','sup','code','pre','ul','ol','li','a','blockquote',
    'h1','h2','h3','h4','h5','h6','img','table','caption','thead','tbody','tr','th','td','figure','figcaption','div','section'];
  var ALLOW_ATTR = ['href','src','alt','title','colspan','rowspan','start'];
  function visibleText(node) {return (node.textContent||'').replace(/\s+/g,' ').trim();}
  function stripNoise(root) {
    var kill='script,style,noscript,iframe,form,nav,aside,footer,header,dialog,button,svg,video,audio,canvas,template,'+
      '[hidden],[aria-hidden=true],.nav,.navbar,.menu,.sidebar,.footer,.header,.breadcrumb,.share,.social,.comment,.comments,'+
      '.ad,.ads,.ad-unit,.advert,.promo,.related,.recommend,.newsletter,.subscribe,.cookie,.popup,.modal,.entryFooter,'+
      '.article_info,.tougao-user,.wp-block-tc23-ad-slot,[role=banner],[role=navigation],[role=complementary],.toc,.table-of-contents';
    root.querySelectorAll(kill).forEach(function(x){x.remove();});
    root.querySelectorAll('[style]').forEach(function(x){
      if(/(?:^|;)\s*(display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(x.getAttribute('style')))x.remove();
    });
    root.querySelectorAll('img').forEach(function(img){
      var raw=img.getAttribute('data-original')||img.getAttribute('data-src')||img.getAttribute('data-lazy-src')||img.getAttribute('src')||'';
      if(!raw||/^data:/i.test(raw))raw=(img.getAttribute('srcset')||'').split(',')[0].trim().split(/\s+/)[0];
      if(!raw||img.getAttribute('width')==='1'||img.getAttribute('height')==='1')img.remove();
      else img.setAttribute('src',raw);
    });
    root.querySelectorAll('p').forEach(function(p){
      if(/^(广告声明[：:]文内含有|本文为转载|责任编辑[：:]|扫码关注|点击下方关注)/.test(visibleText(p)))p.remove();
    });
  }
  function safeRef(value,url) {
    try{
      var resolved=new URL(absUrl(value,url));
      if(resolved.username||resolved.password||!/^https?:$/.test(resolved.protocol))return '';
      if(resolved.protocol==='http:')resolved.protocol='https:';
      return resolved.href;
    }catch(e){return '';}
  }
  function sanitizeNode(node,baseUrl,title) {
    if(!w.DOMPurify) return '<p>'+esc(visibleText(node))+'</p>';
    var html=w.DOMPurify.sanitize(node.innerHTML,{ALLOWED_TAGS:ALLOW_TAGS,ALLOWED_ATTR:ALLOW_ATTR,
      ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false});
    var tpl=doc.createElement('template');tpl.innerHTML=html;
    var box=tpl.content;
    box.querySelectorAll('a[href]').forEach(function(a){
      var url=safeRef(a.getAttribute('href'),baseUrl);
      if(!url){a.removeAttribute('href');return;}
      a.href=url;a.dataset.vwHref=url;a.rel='noopener noreferrer';
    });
    box.querySelectorAll('img').forEach(function(img){
      var src=safeRef(img.getAttribute('src'),baseUrl);
      if(!src){img.remove();return;}
      img.src=src;img.setAttribute('loading','lazy');img.setAttribute('decoding','async');
      img.setAttribute('referrerpolicy','no-referrer');
    });
    // 保留块边界。空容器和导航壳不能把前后两段拼成一行。
    Array.from(box.querySelectorAll('div,section,p,figure,blockquote,li,h1,h2,h3,h4,h5,h6')).reverse().forEach(function(n){
      if(!visibleText(n)&&!n.querySelector('img,hr')){n.remove();return;}
      if(!n.matches('div,section'))return;
      if(!n.querySelector('p,div,section,ul,ol,table,h1,h2,h3,h4,h5,h6,blockquote,pre,figure,hr')){
        var p=doc.createElement('p');while(n.firstChild)p.appendChild(n.firstChild);n.replaceWith(p);
      }else if(!Array.from(n.childNodes).some(function(x){return x.nodeType===3 && x.textContent.trim();})){
        n.replaceWith.apply(n,Array.from(n.childNodes));
      }
    });
    var first=box.querySelector('h1,h2,h3,p,blockquote,ul,ol');
    if(first&&first.matches('h1,h2,h3,p')){
      var heading=visibleText(first);
      if(first.tagName==='H1'||(heading&&title&&heading.length>4&&(heading===title||title.startsWith(heading+' '))))first.remove();
    }
    box.querySelectorAll('h1').forEach(function(n){var h=doc.createElement('h2');h.append.apply(h,Array.from(n.childNodes));n.replaceWith(h);});
    box.querySelectorAll('p,li,blockquote').forEach(function(n){
      if(n.querySelector('pre,img'))return;
      var last=n.lastElementChild;
      if(last&&last.tagName==='BR'&&last===n.lastChild)last.remove();
    });
    var prev='';
    Array.from(box.children).forEach(function(n){
      var t=visibleText(n);
      if(t&&t.length>12&&t===prev&&n.matches('p,h2,h3'))n.remove();
      prev=t;
    });
    return tpl.innerHTML;
  }
  function extractArticle(html,baseUrl) {
    var out={html:'',text:0,title:'',ok:false},d;
    try{
      // An inert template keeps third-party resources out of the app during extraction.
      d=doc.implementation.createHTMLDocument('');
      var source=d.createElement('template');source.innerHTML=String(html);
      d.body.appendChild(source.content);
      var base=d.createElement('base');base.href=baseUrl;d.head.appendChild(base);
    }catch(e){return out;}
    var og=d.querySelector('meta[property="og:title"]'), heading=d.querySelector('h1')||d.querySelector('title');
    out.title=((og&&og.getAttribute('content')||'').trim()||heading&&visibleText(heading)||'').trim();
    d.body.querySelectorAll('base,meta,title,link').forEach(function(n){n.remove();});
    stripNoise(d.body);
    var selectors=['#issue-body-viewer .markdown-body','.release-body .markdown-body','#paragraph.post_content',
      '.entryPage','.rich_media_content','[itemprop="articleBody"]','.article-content','.post-content','.entry-content',
      '.article-body','.post_content','.main .content > .article'];
    var node=null;
    for(var i=0;i<selectors.length&&!node;i++){
      var hit=d.querySelector(selectors[i]);
      if(hit&&visibleText(hit).length>=45)node=hit;
    }
    if(!node&&d.querySelectorAll('article').length===1){
      var art=d.querySelector('article');
      if(art.querySelectorAll('p').length>=2&&visibleText(art).length>=80)node=art;
    }
    if(!node&&w.Readability){
      try{
        var parsed=new w.Readability(d.cloneNode(true),{charThreshold:100,maxElemsToParse:24000,
          serializer:function(n){return n;}}).parse();
        if(parsed&&parsed.content&&visibleText(parsed.content).length>=45){
          node=parsed.content;if(!out.title)out.title=parsed.title;
        }
      }catch(e){}
    }
    if(!node){
      var score=0;
      d.querySelectorAll('article,main,[role=main],.content,#content,section,.post,.article').forEach(function(n){
        var chars=visibleText(n).length,links=0;
        n.querySelectorAll('a').forEach(function(a){links+=visibleText(a).length;});
        var weight=(chars-links)*Math.min(1,(1+n.querySelectorAll('p').length)/3);
        if(weight>score){node=n;score=weight;}
      });
    }
    if(!node)return out;
    out.html=sanitizeNode(node,baseUrl,out.title);
    var safe=doc.createElement('template');safe.innerHTML=out.html;
    out.text=visibleText(safe.content).length;
    out.ok=out.text>=45 && !!safe.content.querySelector('p,blockquote,li,pre,td');
    return out;
  }

  function mdHtml(s) {
    if (!s) return '';
    try { if (w.News && w.News.mdToHtml) return w.News.mdToHtml(s); } catch (e) {}
    if (w.markdownit && w.DOMPurify) {
      try {
        return w.DOMPurify.sanitize(w.markdownit({ html: false, linkify: true, breaks: true }).render(String(s)),
          { ALLOWED_TAGS: ALLOW_TAGS, ALLOWED_ATTR: ALLOW_ATTR });
      } catch (e) {}
    }
    return '<p>' + esc(String(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()) + '</p>';
  }

  // ---------- 文章阅读器 ----------
  function renderLoad(title, sub, url) {
    setTop(title, sub, url);
    setBody('<div class="vw-load"><i class="vw-spin"></i><span>正在应用内加载正文…</span></div>');
    busy(true);
  }
  var loadToken=0, recent=new Map();
  function reading(item,ex,url,sub,token,notice) {
    busy(false);
    var title=item.title||ex.title||hostOf(url)||'快讯';
    setTop(item.src==='AI 工作引用'?'AI 工作引用':'AI 快讯',sub,url);
    var stage=setBody('<article class="nw-story"><h1 class="vw-h1">'+esc(title)+'</h1>'+
      '<div class="nw-meta">'+esc([item.src||hostOf(url),item.at?C.ago(item.at):'',ex.text?'约 '+ex.text+' 字':''].filter(Boolean).join(' · '))+'</div>'+
      '<div class="nt-bar"></div>'+
      (notice?'<div class="nw-status"><b>'+esc(notice.label)+'</b><p>'+esc(notice.reason)+'</p><button type="button" data-vw="retry">重新加载</button></div>':'')+
      '<div class="vw-art">'+ex.html+'</div>'+
      (isHttp(url)?'<div class="vw-btns"><button class="btn" data-vw="ext">在浏览器打开原文</button></div>':'')+'</article>');
    var ext=stage.querySelector('[data-vw=ext]'),retry=stage.querySelector('[data-vw=retry]');
    if(ext)ext.onclick=function(){openExt(url);};
    if(retry)retry.onclick=function(){loadArticle(item,{});};
    stage.querySelectorAll('.vw-art img').forEach(function(img){
      function failed(){img.hidden=true;}
      img.addEventListener('error',failed,{once:true});
      if(img.complete&&!img.naturalWidth)failed();
    });
    if(w.NewsTranslate)w.NewsTranslate.mount(stage.querySelector('.nt-bar'),[stage.querySelector('.vw-h1'),stage.querySelector('.vw-art')],
      {active:function(){return token===loadToken;},post:!!notice&&!ex.text});
  }
  function loadArticle(item,opts){
    opts=opts||{};item=item||{};
    var token=++loadToken,url=safeRef(item.url,item.url),title=item.title||hostOf(url)||'文章';
    var sub=[item.src,hostOf(url)].filter(Boolean).join(' · ');
    show('article');
    function fallback(msg){
      if(token!==loadToken)return;
      var cached=recent.get(url),hasSum=!!item.summary;
      reading(item,cached||{html:hasSum?mdHtml(item.summary):'',text:0},url,sub,token,
        {label:cached?'正在显示上次读取的正文':hasSum?'暂时只显示快讯摘要':'暂时无法读取原文',reason:msg});
    }
    function consume(html,finalUrl){
      if(token!==loadToken)return;
      var ex=extractArticle(html,finalUrl||'https://fixture.local/');
      if(!ex.ok)return fallback('原站没有提供可直接阅读的正文，可能需要登录或在浏览器中打开。');
      if(!opts.html&&ex.html.length<450000){
        while(recent.size>=8)recent.delete(recent.keys().next().value);
        recent.set(url,ex);
      }
      reading(item,ex,finalUrl,sub,token);
    }
    if(opts.html){consume(opts.html,url);return;}
    if(!url){fallback('没有可用的原文链接');return;}
    renderLoad(title,sub,url);
    C.net(url,{reader:true,timeoutMs:24000}).then(function(r){
      if(token!==loadToken)return;
      if(!r||r.status<200||r.status>=300||!r.body){
        fallback(r&&r.error||(r&&r.status?'原站暂时无法提供内容（HTTP '+r.status+'）':'网络不可用，请检查连接'));
        return;
      }
      consume(r.body,safeRef(r.url,url)||url);
    }).catch(function(){fallback('读取未完成，请稍后再试。');});
  }

  /** 打开一篇文章。item = {title,url,src,at,summary}；opts.html 直接渲染（本地验证用）。 */
  function openArticle(item, opts) {
    opts = opts || {};
    item = item || {};
    if (!opts.push) stack.length = 0;
    stack.push({ title: item.title, url: item.url, src: item.src, at: item.at, summary: item.summary, opts: opts });
    if (stack.length > 12) stack.shift();
    loadArticle(item, opts);
  }

  // ---------- 模型成果展示器 ----------
  function parseDemoPage(html, baseUrl) {
    var out = { mp4: '', poster: '', embeds: [], images: [], blocks: [], title: '' };
    var d;
    try { d = new w.DOMParser().parseFromString(html, 'text/html'); } catch (e) { return out; }
    if (!d || !d.body) return out;
    function meta(sel) { var m = d.querySelector(sel); return m ? (m.getAttribute('content') || '').trim() : ''; }
    out.title = meta('meta[property="og:title"]') || (d.title || '').replace(/\s+/g, ' ').trim();
    // 1) og:video / twitter:player:stream
    var cands = [meta('meta[property="og:video:secure_url"]'), meta('meta[property="og:video"]'),
      meta('meta[name="twitter:player:stream"]'), meta('meta[property="twitter:player:stream"]')];
    // 2) <video> / <source>
    var vs = d.querySelectorAll('video');
    for (var i = 0; i < vs.length; i++) {
      var v = vs[i];
      if (v.getAttribute('src')) cands.push(v.getAttribute('src'));
      var ss = v.querySelectorAll('source');
      for (var s = 0; s < ss.length; s++) if (ss[s].getAttribute('src')) cands.push(ss[s].getAttribute('src'));
      if (!out.poster && v.getAttribute('poster')) out.poster = v.getAttribute('poster');
    }
    var srcs = d.querySelectorAll('source[src]');
    for (var s2 = 0; s2 < srcs.length; s2++) cands.push(srcs[s2].getAttribute('src'));
    // 3) 正文里裸写的 mp4 / webm 直链
    var raw = html.match(/https?:\/\/[^"'\s<>)]+\.(?:mp4|webm|m4v)(?:\?[^"'\s<>)]*)?/gi) || [];
    for (var r = 0; r < raw.length; r++) cands.push(raw[r]);
    for (var c = 0; c < cands.length; c++) {
      var u = absUrl(cands[c], baseUrl);
      if (u && /\.(mp4|webm|m4v)(\?|$)/i.test(u)) { out.mp4 = u; break; }
    }
    out.poster = absUrl(out.poster || meta('meta[property="og:image"]'), baseUrl);
    // 4) YouTube / Bilibili / Vimeo embed
    var ifr = d.querySelectorAll('iframe[src]');
    var EM = [/youtube\.com\/embed\/([\w-]+)/i, /youtube\.com\/watch\?v=([\w-]+)/i, /youtu\.be\/([\w-]+)/i,
      /player\.bilibili\.com\/player\.html\?[^"']*bvid=([\w-]+)/i, /bilibili\.com\/video\/(BV[\w]+)/i,
      /player\.vimeo\.com\/video\/(\d+)/i, /vimeo\.com\/(\d+)/i];
    function addEmbed(u) {
      for (var e = 0; e < EM.length; e++) {
        var m = u.match(EM[e]);
        if (m) { out.embeds.push({ kind: e < 3 ? 'youtube' : (e < 5 ? 'bilibili' : 'vimeo'), id: m[1], url: u }); return; }
      }
    }
    for (var f = 0; f < ifr.length; f++) addEmbed(absUrl(ifr[f].getAttribute('src'), baseUrl));
    var rawEm = html.match(/https?:\/\/[^"'\s<>]*(?:youtube\.com|youtu\.be|player\.bilibili\.com|bilibili\.com\/video|player\.vimeo\.com|vimeo\.com)[^"'\s<>]*/gi) || [];
    for (var g = 0; g < rawEm.length; g++) addEmbed(rawEm[g].replace(/&amp;/g, '&'));
    // 去重
    var seen = {}, em2 = [];
    for (var h = 0; h < out.embeds.length; h++) {
      var k = out.embeds[h].kind + ':' + out.embeds[h].id;
      if (!seen[k]) { seen[k] = 1; em2.push(out.embeds[h]); }
    }
    out.embeds = em2;
    // 5) 演示图 / 动图
    var imgs = d.querySelectorAll('img');
    for (var im = 0; im < imgs.length && out.images.length < 8; im++) {
      var src = absUrl(imgs[im].getAttribute('src') || imgs[im].getAttribute('data-src'), baseUrl);
      if (src && /\.(png|jpe?g|gif|webp|avif)(\?|$)/i.test(src) && out.images.indexOf(src) < 0) out.images.push(src);
    }
    // 6) 段落（实测图文卡的文字）
    var node = pickBest(d.body);
    var scope = node || d.body;
    var ps = scope.querySelectorAll('p,h2,h3,li');
    for (var p = 0; p < ps.length && out.blocks.length < 14; p++) {
      var t = (ps[p].textContent || '').replace(/\s+/g, ' ').trim();
      if (t.length < 24 || t.length > 600) continue;
      if (out.blocks.some(function (x) { return x.text === t; })) continue;
      out.blocks.push({ type: ps[p].tagName.toLowerCase(), text: t });
    }
    return out;
  }

  function embedUrl(e) {
    if (e.kind === 'youtube') return 'https://www.youtube.com/embed/' + e.id;
    if (e.kind === 'bilibili') return 'https://player.bilibili.com/player.html?bvid=' + e.id + '&high_quality=1&danmaku=0&autoplay=0';
    return 'https://player.vimeo.com/video/' + e.id;
  }

  /** 「来源」行：域名 + 博主 · 平台（DEMO_SOURCES 条目带 author/platform）+ 抓取时间。 */
  function creditOf(demo) {
    var a = demo && demo.author ? String(demo.author) : '';
    var p = demo && demo.platform ? String(demo.platform) : '';
    return a && p ? a + ' · ' + p : (a || p);
  }
  function srcLine(src, fetchedAt, credit) {
    var h = '来源：' + esc(hostOf(src) || src || '—');
    if (credit) h += ' · ' + esc(credit);
    if (fetchedAt) h += ' · 抓取于 ' + esc(fetchedAt);
    return h;
  }
  /** 拿不到直链时的搜索兜底：把用户送到 B 站 / 抖音的搜索结果页。 */
  function searchUrls(name) {
    var q = encodeURIComponent(String(name || '模型') + ' 实测');
    return {
      bili: 'https://search.bilibili.com/all?keyword=' + q,
      douyin: 'https://www.douyin.com/search/' + q
    };
  }

  function demoVideoHtml(demo, src, fetchedAt) {
    // 无论有没有封面都包一层 figure：note（演示说明）不该因为缺 poster 就丢掉
    var h = '<figure class="vw-fig">'+w.LingdaPlayer.html(demo.mp4,demo.poster)+
      (demo.note ? '<figcaption class="vw-cap">' + esc(demo.note) + '</figcaption>' : '') + '</figure>';
    h += '<div class="vw-btns"><button class="btn" data-vw="pic">切换为图文</button>' +
      '<button class="btn" data-vw="ext">用系统浏览器打开</button></div>';
    h += '<p class="vw-src">' + srcLine(src, fetchedAt, creditOf(demo)) + '</p>';
    return h;
  }

  function demoTextHtml(demo, src, fetchedAt) {
    var h = '<p class="vw-src vw-src-top">' + srcLine(src, fetchedAt || nowText(), creditOf(demo)) + '</p>';
    if (demo.note) h += '<p class="vw-note">' + esc(demo.note) + '</p>';
    for (var i = 0; i < demo.images.length; i++) {
      h += '<figure class="vw-fig"><img loading="lazy" referrerpolicy="no-referrer" src="' + esc(demo.images[i]) + '" alt="实测图 ' + (i + 1) + '">' +
        '<figcaption class="vw-cap">实测图 ' + (i + 1) + '</figcaption></figure>';
    }
    if (demo.blocks && demo.blocks.length) {
      h += '<div class="vw-art">';
      for (var b = 0; b < demo.blocks.length; b++) {
        var t = demo.blocks[b].text;
        h += (demo.blocks[b].type === 'h2' || demo.blocks[b].type === 'h3') ? '<h3>' + esc(t) + '</h3>' : '<p>' + esc(t) + '</p>';
      }
      h += '</div>';
    }
    if (!demo.images.length && !(demo.blocks && demo.blocks.length)) {
      h += '<p class="vw-empty">这个页面里没有可内嵌的演示素材。</p>';
    }
    h += '<div class="vw-btns"><button class="btn" data-vw="ext">用系统浏览器打开原页</button>' +
      '<button class="btn" data-vw="retry">重新抓取</button></div>';
    return h;
  }

  /** DEMO_SOURCES 命中：知名博主的模型实测条目。mp4 有 → 视频态；没有 → 图文态 + 去系统浏览器看原视频。 */
  function demoSourceHtml(entry, model) {
    var name = (model && (model.releaseName || model.name)) || '模型';
    var credit = creditOf(entry);
    var h = '<p class="vw-src vw-src-top">' + srcLine(entry.page || '', entry.at, credit) + '</p>';
    h += '<div class="vw-ds"><p class="vw-ds-k"><span class="vw-ds-pl">' + esc(entry.platform || '视频平台') + '</span>' +
      esc(entry.author || '博主') + '</p>' +
      '<p class="vw-ds-t">' + esc(entry.title || (name + ' 实测')) + '</p>' +
      (entry.note ? '<p class="vw-note">' + esc(entry.note) + '</p>' : '') + '</div>';
    if (entry.mp4) {
      h += '<figure class="vw-fig">'+w.LingdaPlayer.html(entry.mp4,entry.poster)+'</figure>';
    } else {
      // WebView 的 shouldOverrideUrlLoading 会把所有 http(s) 导航交给 openExternal，
      // 所以播放页绝不能 iframe / location.href 内嵌 —— 只能给按钮跳系统浏览器。
      h += '<p class="vw-empty">这个平台的视频拿不到应用内直链（播放页嵌不进 App），点下面按钮去系统浏览器看原视频。</p>';
    }
    h += '<div class="vw-btns"><button class="btn main" data-vw="ext">在系统浏览器看原视频</button>' +
      '<button class="btn" data-vw="bili">去 B 站搜同款实测</button>' +
      '<button class="btn" data-vw="dy">去抖音搜同款实测</button></div>';
    return h;
  }
  function renderDemoSource(model, entry) {
    var name = (model.releaseName || model.name || '模型');
    var src = entry.page || model.url || '';
    setTop(name + ' · 实测', creditOf(entry), src);
    busy(false);
    var st = setBody(demoSourceHtml(entry, model), 'vw-b-demo');
    var su = searchUrls(name);
    var b1 = st.querySelector('[data-vw=ext]'); if (b1) b1.onclick = function () { openExt(src); };
    var b2 = st.querySelector('[data-vw=bili]'); if (b2) b2.onclick = function () { openExt(su.bili); };
    var b3 = st.querySelector('[data-vw=dy]'); if (b3) b3.onclick = function () { openExt(su.douyin); };
  }

  function renderDemo(model, demo, mode, src, fetchedAt) {
    var title = (model.releaseName || model.name || '模型') + ' · 实测';
    var sub = (model.creatorName ? model.creatorName + ' · ' : '') + (creditOf(demo) ? creditOf(demo) + ' · ' : '') + (hostOf(src) || '应用内演示');
    setTop(title, sub, src);
    busy(false);
    var st = mode === 'video' ? setBody(demoVideoHtml(demo, src, fetchedAt), 'vw-b-demo') : setBody(demoTextHtml(demo, src, fetchedAt), 'vw-b-demo');
    var pic = st.querySelector('[data-vw=pic]');
    if (pic) pic.onclick = function () { renderDemo(model, demo, 'text', src, fetchedAt); };
    var ext = st.querySelector('[data-vw=ext]');
    if (ext) ext.onclick = function () { openExt(src); };
    var rt = st.querySelector('[data-vw=retry]');
    if (rt) rt.onclick = function () { openDemo(model, { force: true }); };
  }

  function demoErr(model, src, msg) {
    var title = (model.releaseName || model.name || '模型') + ' · 实测';
    setTop(title, model.creatorName || '', src);
    busy(false);
    var st = setBody('<div class="vw-err"><b>没能把实测效果拉到应用内</b><p>' + esc(msg || '网络不通或对方站点拦了抓取') + '</p>' +
      '<div class="vw-btns"><button class="btn main" data-vw="ext">用系统浏览器打开</button>' +
      '<button class="btn" data-vw="retry">重试</button></div></div>' +
      '<p class="vw-src">来源：' + esc(hostOf(src) || src || '—') + '</p>', 'vw-b-err');
    var b1 = st.querySelector('[data-vw=ext]'); if (b1) b1.onclick = function () { openExt(src); };
    var b2 = st.querySelector('[data-vw=retry]'); if (b2) b2.onclick = function () { openDemo(model, { force: true }); };
  }

  /** 打开模型成果展示器。model 是 aa.json 的模型对象。opts.html 直接给页面 HTML（本地验证用）。 */
  function openDemo(model, opts) {
    model = model || {};
    opts = opts || {};
    var slug = model.slug || '';
    var src = opts.url || model.url || '';
    stack.length = 0;
    show('demo');
    var title = (model.releaseName || model.name || '模型') + ' · 实测';
    setTop(title, model.creatorName || '', src);
    setBody('<div class="vw-load"><i class="vw-spin"></i><span>正在抓取这个模型的实测页面…</span></div>');
    busy(true);

    var injected = !opts.force && slug && DEMO[slug];
    if (injected) {
      var e = DEMO[slug];
      var demo = {
        mp4: e.mp4 || '', poster: e.poster || '', note: e.note || '',
        images: (e.images || []).slice(), blocks: (e.blocks || []).slice(),
        title: e.title || ''
      };
      renderDemo(model, demo, demo.mp4 ? 'video' : 'text', e.page || src, e.at || '');
      return;
    }
    if (opts.html) {
      var d0 = parseDemoPage(opts.html, src || 'https://fixture.local/');
      renderDemo(model, d0, d0.mp4 ? 'video' : 'text', src, nowText());
      return;
    }
    // 精选博主实测（web/js/demo-sources.js）：命中就走它，不再自动抓官网页面
    if (!opts.force && w.DEMO_SOURCES && typeof w.DEMO_SOURCES.resolve === 'function') {
      var ds = null;
      try { ds = w.DEMO_SOURCES.resolve(model); } catch (e) { ds = null; }
      if (ds) { renderDemoSource(model, ds); return; }
    }
    if (!isHttp(src)) { demoErr(model, src, '这个模型没有可抓的官网页面'); return; }

    var token = ++demoToken;
    C.net(src, { timeoutMs: 20000, headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml' } }).then(function (r) {
      if (token !== demoToken) return;
      if (!r || !r.status || r.status >= 400 || !r.body) {
        demoErr(model, src, r && r.error ? r.error : 'HTTP ' + ((r && r.status) || 0) + '，没拿到页面');
        return;
      }
      var d = parseDemoPage(r.body, src);
      if (!d.mp4 && !d.images.length && !d.blocks.length) {
        demoErr(model, src, '抓到了页面，但里面没有可内嵌的视频 / 图片 / 文字');
        return;
      }
      renderDemo(model, d, d.mp4 ? 'video' : 'text', src, nowText());
    }).catch(function (e2) {
      if (token !== demoToken) return;
      demoErr(model, src, (e2 && e2.message) || '网络异常');
    });
  }
  var demoToken = 0;

  // ---------- 导出 ----------
  w.Viewer = {
    openArticle: openArticle,
    openDemo: openDemo,
    isOpen: isOpen,
    isMenuOpen: isMenuOpen,
    openMenu: openMenu,
    closeMenu: closeMenu,
    close: close,
    back: back,
    onClose: onClose,
    DEMO: DEMO,
    registerDemo: registerDemo,
    // 供自测 / 调试用
    _extract: extractArticle,
    _parseDemo: parseDemoPage,
    _abs: absUrl
  };
})(window);
