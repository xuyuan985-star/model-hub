/* app.js — 骨架、榜单页、价格页、性价比页与模型详情。ES2019，面向 Chrome 91 WebView。 */
(function (w) {
  'use strict';
  var C = w.Core, N = w.Norm, X = w.Extra, esc = C.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var page = $('#page'), TABS = { rank: '榜单', price: '价格', news: 'AI 快讯', mine: '我的', misc: '设置', setting: '偏好设置', update: '版本更新', aasrc: '数据源', storage: '存储与备份', thanks: '赞赏', workshop: '插件工坊', game: '游戏' };
  var st = { tab: 'rank', rankMode: 'llm', priceMode: 'prov', metric: 'ii', q: '', favOnly: false, scope: 'all', creator: '', provider: null, sort: 'in', pq: '', vq: '', showFree: false, rankLimit: 60 };
  var sheetOpen = false;
  /** sheet 开着时收到了新数据：先记账，等 sheet 关掉再补一次 render()（见 C.on('data') / flushData） */
  var dataDirty = false;
  var RANK_OTHER_MODES = ['scen', 'cn', 'aa', 'prov', 't2i', 't2v'];
  var RANK_SOURCES = { llm: 'arena', price: 'prices', cn: 'cn_bench', aa: 'aa', prov: 'aa_providers', t2i: 'aa_t2i', t2v: 'aa_t2v' };

  // ---------- 主题 ----------
  /** 系统是否夜间。
   *  C.info 可能是 null：原生桥没实现 info() 时 core.js:17 的 JSON.parse(null) 不抛错、直接得到 null，
   *  那个 catch 只兜得住「解析失败」，兜不住 null。也可能整个缺 night 字段。
   *  这两种情况一律按「不夜间」算（与 C.info={} 时 C.info.night === undefined 的既有路径完全一致），
   *  绝不让 applyTheme 抛错 —— 它在启动段最末尾，一抛就把后面的 go('rank') / refreshAll 一起打断（见 :453 注释）。
   *  C.info 有值时仍然只读它的 night（口径一个字节不变）；只有 C.info 为空时才退到 sysNight。
   *  不改 C.info 本身：update.js:52 / views-more.js:415 / mods.js:46 都按 null 处理过，保持原样。 */
  var sysNight = false;
  function isNight() { return C.info ? !!C.info.night : sysNight; }
  function applyTheme() {
    // 只在 settings 整个缺失 / theme 字段为 null 或 undefined 时回落默认 'auto'；
    // 其它取值（含空串）一律原样参与判断，深浅口径不变。
    var t = C.settings ? C.settings.theme : 'auto';
    if (t == null) t = 'auto';
    var dark = t === 'dark' || (t === 'auto' && isNight());
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    // 主题属性写好之后再通知：依赖深浅的模块（宫殿背景）要在这之后读取
    C.emit('theme');
    try { w.Native.setTheme(dark); } catch (e) {}
  }
  // C.info 为空时系统主题落在 sysNight；C.info 可写就同步进去（其它模块读的仍是 C.info.night）
  w.__onSystemTheme = function (night) {
    sysNight = !!night;
    try { if (C.info) C.info.night = sysNight; } catch (e) {}
    applyTheme(); if (st.rankMode === 'price' && st.priceMode === 'value') render();
  };
  // 回到前台也静默查一次更新（原生桥在 onResume 时调这个）
  w.__onResume = function () { if(w.Companion)w.Companion.resume(); C.refreshAll(false); if (w.Update && w.Update.autoCheck) w.Update.autoCheck(true); };

  // ---------- 通用小工具 ----------
  function toast(t) { var el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { el.hidden = true; }, 2200); }
  function seal(n) { return '<span class="seal' + (n <= 3 ? ' top' : '') + '">' + n + '</span>'; }
  function isFav(key) { return C.settings.favorites.indexOf(key) >= 0; }
  function toggleFav(key) { var f = C.settings.favorites, i = f.indexOf(key); if (i >= 0) f.splice(i, 1); else f.push(key); C.saveSettings(); }
  function empty(t, d) { return '<div class="empty"><b>' + esc(t) + '</b>' + (d ? '<p>' + esc(d) + '</p>' : '') + '</div>'; }
  function fmtNum(v, d) { return v == null ? '—' : (+v).toFixed(d == null ? 1 : d); }
  function fmtCtx(n) { return !n ? '—' : n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + 'M' : Math.round(n / 1000) + 'K'; }
  function debounce(f, ms) {
    var t;
    return function (a) {
      var self = this;
      clearTimeout(t);
      t = setTimeout(function () {
        // 快速切页后，旧搜索框的延时回调不能重绘新页面或抢走键盘焦点。
        if (a && a.target && !a.target.isConnected) return;
        f.call(self, a);
      }, ms);
    };
  }

  /** 厂商国旗小图（厂商名后面）；未收录国家的厂商不显示 */
  function flagImg(creator) {
    var src = w.CreatorFlag ? w.CreatorFlag.src(creator) : '';
    return src ? '<img class="flag" src="' + src + '" alt="" loading="lazy">' : '';
  }
  function logo(name, cls) {
    var f = w.LOGOS && w.LOGOS[name];
    if (!f) return '<i class="lg ph' + (cls ? ' ' + cls : '') + '">' + esc((name || '?').slice(0, 1)) + '</i>';
    return '<i class="lg' + (cls ? ' ' + cls : '') + '"><img src="assets/logos/' + f + '" alt="" loading="lazy"></i>';
  }
  /** 筛选按钮的线条图标（24 栅格 / 1.8 线宽 / currentColor，与 arena.js 的 steer 同一套画法） */
  function icoSteer() {
    return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none"><path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10" cy="17" r="2"/></svg>';
  }

  // ---------- 底部弹层 ----------
  function cancelHide(el) {
    clearTimeout(el._hideT);
    if (el._hideFin) { el.removeEventListener('animationend', el._hideFin); el._hideFin = null; }
    el.classList.remove('out');
  }
  /** 合成层提示只在进 / 退场动画期间挂，播完立刻摘掉（rev-layer 第 23 条：#sheet / #dlg 不留常驻 will-change） */
  function promote(el) {
    if (!el) return;
    el.style.willChange = 'transform,opacity';
    clearTimeout(el._wcT);
    if (el._wcFin) el.removeEventListener('animationend', el._wcFin);
    var done = function (e) {
      if (e && e.target !== el) return;   // 子元素冒泡上来的 animationend 不算
      clearTimeout(el._wcT); el.removeEventListener('animationend', done); el._wcFin = null;
      el.style.willChange = '';
    };
    el._wcFin = done;
    el.addEventListener('animationend', done);
    el._wcT = setTimeout(function () { done(null); }, 400);   // 动画被系统关闭时的兜底
  }
  function openSheet(html, onMount) {
    var s = $('#sheet'), m = $('#sheetMask');
    cancelHide(s); cancelHide(m);
    s.onclick = null; s.innerHTML = html;
    s.hidden = false; m.hidden = false; s.scrollTop = 0;
    promote(s);
    sheetOpen = true; if (onMount) onMount(s);
    upgradeSelects(s);
  }
  /** 退场：先播 .out 动画，播完再隐藏；标记位立刻清掉，返回键语义不变 */
  function hideAfter(el, done) {
    cancelHide(el);
    var fin = function (e) {
      if (e && e.target !== el) return;   // 子元素冒泡上来的 animationend 不算
      clearTimeout(el._hideT); el.removeEventListener('animationend', fin); el._hideFin = null;
      el.classList.remove('out'); done();
    };
    el._hideFin = fin;
    el.classList.add('out');
    promote(el);
    el.addEventListener('animationend', fin);
    el._hideT = setTimeout(function () { fin(null); }, 220);   // 动画被系统关闭时的兜底
  }
  /** sheet 开着时来的新数据记在 dataDirty：sheet 一关就补一次 render()，不让旧页面一直留在底下 */
  function flushData() {
    if (!dataDirty || anyLayerOpen()) return;
    var el = document.activeElement;
    if (page.contains(el) && el.matches('input,textarea,[contenteditable]')) return;
    render();
  }
  // 整屏层正常退场（不是切 tab 强制收）时由 motion.js 在全部层收起后调用，补画被记账的那一次。
  // sheet / 居中对话框还开着时继续记账：它们收起时由 closeSheet / forceCloseLayers 自己 flush
  w.__flushData = function () {
    if (sheetOpen || dlgOpen || !$('#sheet').hidden || !$('#dlg').hidden) return;
    flushData();
  };
  function closeSheet() {
    var s = $('#sheet'), m = $('#sheetMask');
    sheetOpen = false;
    if (s.hidden) { m.hidden = true; flushData(); return; }
    hideAfter(s, function () { s.hidden = true; flushData(); });
    hideAfter(m, function () { m.hidden = true; });
  }
  function confirmSheet(title, okText, onOk) {
    openSheet('<h2>' + esc(title) + '</h2><div class="btns"><button class="btn main" id="okDo">' + esc(okText) + '</button><button class="btn" id="okNo">取消</button></div>', function () {
      $('#okDo').onclick = function () { closeSheet(); onOk(); };
      $('#okNo').onclick = closeSheet;
    });
  }
  $('#sheetMask').addEventListener('click', closeSheet);

  // ---------- 居中对话框（更新提醒、选项选择器共用） ----------
  var dlgOpen = false;
  function openDlg(html, onMount, cls) {
    var d = $('#dlg'), m = $('#dlgMask');
    cancelHide(d); cancelHide(m);
    d.onclick = null; d.className = cls || ''; d.innerHTML = html;
    d.hidden = false; m.hidden = false; d.scrollTop = 0;
    promote(d);
    dlgOpen = true; if (onMount) onMount(d);
    upgradeSelects(d);
  }
  function closeDlg() {
    var d = $('#dlg'), m = $('#dlgMask');
    dlgOpen = false;
    if (d.hidden) { m.hidden = true; flushData(); return; }
    hideAfter(d, function () { d.hidden = true; flushData(); });
    hideAfter(m, function () { m.hidden = true; });
  }
  w.askCompanion=function(title,detail,action,yes){
    if(dlgOpen)return;
    openDlg('<h3>'+esc(title)+'</h3><p class="dsub">'+esc(detail)+'</p>'+
      '<div class="dbtns"><button class="btn" id="bdNo">取消</button><button class="btn main" id="bdYes">'+esc(action)+'</button></div>',function(){
        $('#bdNo').onclick=closeDlg;
        $('#bdYes').onclick=function(){this.disabled=true;closeDlg();yes();};
      });
  };
  $('#dlgMask').addEventListener('click', closeDlg);
  /** 切 tab 时同步关掉弹层：不能等退场动画（220ms），否则遮罩会挡住新页面和底栏，底栏点不到 */
  /** keepChat：底栏再点一次「对话」时只收别的层，对话层自己留着（它本来就不走 go()） */
  function forceCloseLayers(keepChat) {
    sheetOpen = false; dlgOpen = false;
    // 查看器（文章 / 实测）层级最高，切页时一并收掉，不留遮罩挡住新页面
    if (w.Viewer && w.Viewer.isOpen && w.Viewer.isOpen()) w.Viewer.close({ all: true, silent: true });
    if (w.Duel && w.Duel.isOpen && w.Duel.isOpen()) w.Duel.close();
    if (w.Tycoon && w.Tycoon.isOpen && w.Tycoon.isOpen()) w.Tycoon.close();
    if (w.FishGame && w.FishGame.isOpen()) w.FishGame.close();
    // 手机 agent / 端侧模型同样是盖满整屏的图层：切页时一并收掉，否则 body.pa-open / body.llm-open 的
    // overflow:hidden 会一直锁住底页滚动。两者的 close() 都只是收起图层，不中断进行中的任务
    // （手机层有任务岛、端侧模型不取消下载），所以这里直接关是安全的（rev-phone D-17）。
    if (w.PhoneAgent && w.PhoneAgent.isOpen && w.PhoneAgent.isOpen()) w.PhoneAgent.close();
    if (w.Llm && w.Llm.isOpen && w.Llm.isOpen()) w.Llm.close();
    // 对话层（z38）同样是盖满整屏的图层：go() / 返回键回榜单 / 底栏点别的 tab 都会走到这里，
    // 不收的话 body.ch-open 的 overflow:hidden 会一直锁住新页面（rev-layer 第 10 条）
    if (!keepChat && w.Chat && w.Chat.isOpen && w.Chat.isOpen()) w.Chat.close(true);
    // 六个整屏层的 close() 都只是挂 200ms / 180ms 的退场定时器：切 tab 时必须立刻收干净，
    // 否则退场中的层会继续挡住新页面、继续 intercept 点击，和底页的入场动画叠成双重运动（rev-layer 第 7 条）
    ['.ch', '.vw', '.vw-mask', '.duel', '#tycoonLayer', '.pa', '.llm'].forEach(function (sel) {
      if (keepChat && sel === '.ch') return;
      var lay = $(sel);
      if (!lay) return;
      lay.classList.remove('out');
      lay.classList.remove('m-out');
      lay.hidden = true;
    });
    // 商业街的 body 类是在退场定时器里摘的：这里同步摘掉，别让 #page 被多锁 180ms
    ['ch-open', 'vw-open', 'duel-open', 'tycoon-open', 'ty-open', 'pa-open', 'llm-open'].forEach(function (c) {
      if (keepChat && c === 'ch-open') return;
      document.body.classList.remove(c);
    });
    [[$('#sheet'), $('#sheetMask')], [$('#dlg'), $('#dlgMask')]].forEach(function (pair) {
      pair.forEach(function (el) {
        if (!el) return;
        cancelHide(el);
        el.hidden = true;
        el.onclick = null;
      });
      if (pair[0]) pair[0].innerHTML = '';   // 连内容一起清掉，别让上一个页面的选中态留在里面
    });
    flushData();   // 弹层被强制收掉时，底下那份被记账的数据也要补画
  }
  /** 小型居中选择器：items 为 [[value, label, sub?]]，用来替换原生下拉的大抽屉 */
  function pickDlg(title, items, cur, onPick, cls) {
    openDlg('<h3>' + esc(title) + '</h3>' + items.map(function (it) {
      return '<button class="opt' + (String(it[0]) === String(cur) ? ' on' : '') + '" data-pv="' + esc(it[0]) + '"><span>' + esc(it[1]) + (it[2] ? '<small>' + esc(it[2]) + '</small>' : '') + '</span></button>';
    }).join(''), function (d) {
      d.onclick = function (e) {
        var b = e.target.closest('[data-pv]'); if (!b) return;
        var value = b.getAttribute('data-pv');
        d.onclick = null;
        closeDlg(); onPick(value);
      };
    }, cls);
  }
  /**
   * 大语言榜的筛选面板（t11 权重布局）：地区 / 厂商 / 思考档位 / 榜单四组全部收进这一个 wide 弹窗。
   * 原来这三排胶囊直接摊在页面头部，占掉首屏约 156px；现在头部只留「搜索 + 筛选钮 + 主分段」。
   * 点一下立即生效并重画面板（面板不关，方便连选）；数据每次都重新算，切了地区厂商格子也跟着变。
   */
  function aaFilterDlg() {
    var aa = C.sources.aa.data;
    if (!aa) return;
    var F = w.Filters, sc = st.scope || 'all';
    var all = boardList(aa);
    var met = all.filter(function (m) { return m.k === st.metric; })[0] || all[0];
    var VL = F.vendorLists(aa.models.filter(function (m) { return F.scopeOk(m, sc); }));
    var by = {}, used = {};
    all.forEach(function (m) { by[m.k] = m; });
    function chip(m) { used[m.k] = 1; return '<button class="chip' + (m.k === met.k ? ' on' : '') + '" data-m="' + esc(m.k) + '">' + esc(m.n) + '</button>'; }
    function cell(c) { return '<button class="vcell' + (c === st.creator ? ' on' : '') + '" data-cr="' + esc(c) + '">' + logo(c) + '<b>' + esc(c) + '</b><em>' + VL.counts[c] + '</em></button>'; }
    var allTiers = !C.settings.aaDedupe;
    var html = '<h3>筛选</h3>' +
      '<p class="dgrp">地区</p><div class="dgrid">' + F.SCOPES.map(function (s) {
        return '<button class="chip' + (s[0] === sc ? ' on' : '') + '" data-scp="' + s[0] + '">' + s[1] + '</button>';
      }).join('') + '</div>' +
      '<p class="dgrp">厂商</p><div class="dgrid">' +
      '<button class="chip' + (st.favOnly ? ' on' : '') + '" data-fav="1">★ 只看自选</button>' +
      '<button class="chip' + (!st.creator ? ' on' : '') + '" data-cr="">全部厂商</button></div>' +
      (VL.top.length ? '<p class="dgrp">主流厂商</p><div class="vgrid">' + VL.top.map(cell).join('') + '</div>' : '') +
      (VL.rest.length ? '<p class="dgrp">其他厂商（按模型数量）</p><div class="vgrid">' + VL.rest.map(cell).join('') + '</div>' : '') +
      '<p class="dgrp">思考档位</p><div class="dgrid">' +
      '<button class="chip' + (!allTiers ? ' on' : '') + '" data-tier="top">只留最高档</button>' +
      '<button class="chip' + (allTiers ? ' on' : '') + '" data-tier="all">展开全部档位</button></div>' +
      '<p class="dgrp">榜单</p>';
    F.BOARD_GROUPS.forEach(function (g) {
      var ms = g[1].map(function (k) { return by[k]; }).filter(Boolean);
      if (ms.length) html += '<p class="dgrp">· ' + esc(g[0]) + '</p><div class="dgrid">' + ms.map(chip).join('') + '</div>';
    });
    var rest = all.filter(function (m) { return !used[m.k]; });
    if (rest.length) html += '<p class="dgrp">· 其他评测</p><div class="dgrid">' + rest.map(chip).join('') + '</div>';
    html += '<div class="dbtns"><button class="btn" id="fClr">清除筛选</button><button class="btn main" id="fCl">完成</button></div>';
    openDlg(html, function (d) {
      function repaint() { closeDlg(); aaFilterDlg(); }
      d.onclick = function (e) {
        var x;
        if ((x = e.target.closest('[data-scp]'))) { st.scope = x.getAttribute('data-scp'); st.rankLimit = 60; render(); repaint(); return; }
        if ((x = e.target.closest('[data-m]'))) { st.metric = x.getAttribute('data-m'); st.rankLimit = 60; render(); repaint(); return; }
        if ((x = e.target.closest('[data-cr]'))) { st.creator = x.getAttribute('data-cr'); st.rankLimit = 60; render(); repaint(); return; }
        if (e.target.closest('[data-fav]')) { st.favOnly = !st.favOnly; st.rankLimit = 60; render(); repaint(); return; }
        if ((x = e.target.closest('[data-tier]'))) {
          var top = x.getAttribute('data-tier') === 'top';
          if (!!C.settings.aaDedupe === top) return;
          C.saveSettings({ aaDedupe: top }); st.rankLimit = 60; render(); repaint();
          toast(top ? '只显示每个模型的最高档' : '已展开全部思考档位');
          return;
        }
        if (e.target.id === 'fClr') { st.q = ''; st.creator = ''; st.favOnly = false; st.scope = 'all'; st.rankLimit = 60; render(); repaint(); return; }
        if (e.target.id === 'fCl') closeDlg();
      };
    }, 'wide');
  }
  w.__onBack = function () {
    if (w.RegistrationPage && w.RegistrationPage.back()) return true;
    if (w.CardBackup && w.CardBackup.close()) return true;
    if (w.Duel && w.Duel.isOpen && w.Duel.isOpen()) { w.Duel.close(); return true; }
    // 商业街：tycoon.js 在本文件之后加载并外包一层 __onBack（先 handleBack 再落到这里），
    // 正常情况下走不到这条；显式补一条做双保险 —— 万一脚本顺序变了 / 外层包装没挂上，
    // 返回键也不会把底下的页面先退掉。
    if (w.Tycoon && w.Tycoon.isOpen && w.Tycoon.isOpen()) {
      if (w.Tycoon.handleBack) { if (w.Tycoon.handleBack()) return true; }
      else { w.Tycoon.close(); return true; }
    }
    // 查看器在最顶层：先关它，再轮到 dlg / sheet（否则返回键会把底下的弹层先关掉）
    if (w.Viewer && w.Viewer.isOpen && w.Viewer.isOpen()) { w.Viewer.close(); return true; }
    if (dlgOpen) { closeDlg(); return true; }
    if (sheetOpen) { closeSheet(); return true; }
    // 抽卡页的遮罩 / 详情 / 图鉴独立入口只在抽卡页里有效，别的 tab 不让它们拦截返回键
    if (st.tab === 'game' && w.Game && w.Game.handleBack && w.Game.handleBack()) return true;
    // 工坊详情页：先退回工坊列表，而不是直接跳回「我的」
    if (st.tab === 'workshop' && page.querySelector('#back')) { page.querySelector('#back').click(); return true; }
    if (st.tab === 'setting' || st.tab === 'update' || st.tab === 'aasrc' || st.tab === 'storage') { go('misc'); return true; }
    if (st.tab === 'thanks' || st.tab === 'workshop' || st.tab === 'misc') { go('mine'); return true; }
    // 榜单页回退：五个子榜与智能体 / 价格平级，返回键一律直接回智能体榜（不再经过「全部榜单」中转）
    if (st.tab === 'rank') {
      if (st.rankMode === 'other') { st.rankMode = 'llm'; render(); page.scrollTop = 0; return true; }
      // 价格是榜单页的次级页：先退价格自己的子页（比价 / 套餐 / 算费用 → 按平台），再退到智能体榜
      if (st.rankMode === 'price' && st.priceMode !== 'prov') { st.priceMode = 'prov'; render(); page.scrollTop = 0; return true; }
      if (st.rankMode !== 'llm') { st.rankMode = 'llm'; render(); page.scrollTop = 0; return true; }
    }
    // 从别的 tab 退回来一律落到榜单根页（智能体榜），不要停在上次留下的子榜 / 「其他榜单」列表
    if (st.tab !== 'rank') { st.rankMode = 'llm'; go('rank'); return true; }
    return false;
  };

  // ---------- 模型对比（最多 4 个） ----------
  var cmpKeys = [], CMP_MAX = 4;
  function cmpModels() {
    var aa = C.sources.aa.data; if (!aa) return [];
    var by = {}; aa.models.forEach(function (m) { var k = m.releaseName || m.name; if (!by[k] || (m.intelligenceIndex || 0) > (by[k].intelligenceIndex || 0)) by[k] = m; });
    return cmpKeys.map(function (k) { return by[k]; }).filter(Boolean);
  }
  function cmpHas(key) { return cmpKeys.indexOf(key) >= 0; }
  function cmpToggle(key) {
    var i = cmpKeys.indexOf(key);
    if (i >= 0) { cmpKeys.splice(i, 1); renderCmpBar(); return 'removed'; }
    if (cmpKeys.length >= CMP_MAX) { toast('最多同时对比 ' + CMP_MAX + ' 个，先移出一个'); return 'full'; }
    cmpKeys.push(key); renderCmpBar(); return 'added';
  }
  function cmpClear() { cmpKeys = []; renderCmpBar(); }
  function cmpListSheet() {
    var ms = cmpModels(); if (!ms.length) return;
    openSheet('<h2>已选 ' + ms.length + ' 个对比模型</h2>' + ms.map(function (m) {
      return '<div class="kv"><span>' + esc(m.releaseName || m.shortName || m.name) + '</span><button class="btn sm" data-x="' + esc(m.releaseName || m.name) + '">移除</button></div>';
    }).join('') + '<div class="btns"><button class="btn main" id="cGo">开始对比</button><button class="btn" id="cAll">清空</button><button class="btn" id="cl">关闭</button></div>', function () {
      $('#sheet').onclick = function (e) {
        var x = e.target.getAttribute('data-x'); if (!x) return;
        cmpToggle(x); closeSheet(); if (cmpKeys.length) cmpListSheet();
      };
      $('#cGo').onclick = function () { closeSheet(); cmpSheet(); };
      $('#cAll').onclick = function () { cmpClear(); closeSheet(); toast('已清空'); };
      $('#cl').onclick = closeSheet;
    });
  }
  function cmpSheet() {
    var ms = cmpModels(); if (!ms.length) { toast('长按榜单或性价比里的模型即可加入对比'); return; }
    openSheet('<h2>模型对比</h2>' + X.cmpTableHtml(ms) +
      '<div class="btns"><button class="btn main" id="cImg">存为分享图</button><button class="btn" id="clr">清空重选</button><button class="btn" id="cl">关闭</button></div>', function () {
      $('#cImg').onclick = function () {
        var ok = w.Share && w.Share.saveCmpCard(ms);
        toast(ok ? '已存到相册（Pictures/模型行情）' : '生成失败，可直接截屏');
      };
      $('#cl').onclick = closeSheet;
      $('#clr').onclick = function () { cmpClear(); closeSheet(); toast('已清空'); };
      [].forEach.call($('#sheet').querySelectorAll('[data-rm]'), function (b) {
        b.onclick = function () { cmpToggle(b.getAttribute('data-rm')); closeSheet(); if (cmpKeys.length) cmpSheet(); };
      });
    });
  }
  function renderCmpBar() {
    var bar = $('#cmpBar'); if (!bar) return;
    if (!cmpKeys.length || st.tab === 'mine' || st.tab === 'misc' || st.tab === 'setting' || st.tab === 'update' || st.tab === 'aasrc' || st.tab === 'storage' || st.tab === 'game' || st.tab === 'thanks' || st.tab === 'news' || st.tab === 'workshop') { bar.hidden = true; bar.innerHTML = ''; return; }
    bar.hidden = false;
    bar.innerHTML = '<button class="cmpdots" id="cmpList" aria-label="已选的模型">' +
      [0, 1, 2, 3].map(function (i) { return '<i' + (i < cmpKeys.length ? '' : ' class="off"') + '></i>'; }).join('') +
      '<em>已选 ' + cmpKeys.length + ' / ' + CMP_MAX + '</em></button>' +
      '<button class="btn sm main" id="cmpGo">对比</button>';
    $('#cmpList').onclick = cmpListSheet;
    $('#cmpGo').onclick = cmpSheet;
  }
  function bindLongPress(container, resolve) {
    if (!container) return;
    var timer = null, moved = false, row = null, fired = false;
    function cancel() { if (timer) { clearTimeout(timer); timer = null; } }
    container.addEventListener('touchstart', function (e) {
      var el = e.target.closest && e.target.closest('[data-i]'); if (!el) return;
      row = el; moved = false; fired = false;
      timer = setTimeout(function () {
        timer = null; if (moved || !row) return;
        fired = true;
        var m = resolve(+row.getAttribute('data-i')); if (!m) return;
        var k = m.releaseName || m.name;
        var res = cmpToggle(k);
        if (res === 'added') toast('已加入对比：' + (m.releaseName || m.name));
        else if (res === 'removed') toast('已移出对比');
        if (navigator.vibrate) { try { navigator.vibrate(18); } catch (x) {} }
      }, 450);
    }, { passive: true });
    container.addEventListener('touchmove', function () { moved = true; cancel(); }, { passive: true });
    container.addEventListener('touchend', function () { cancel(); row = null; }, { passive: true });
    container.addEventListener('touchcancel', function () { cancel(); row = null; }, { passive: true });
    container.addEventListener('click', function (e) { if (fired) { fired = false; e.stopPropagation(); e.preventDefault(); } }, true);
  }

  // ---------- 导航与状态条 ----------
  var VIEWS = {}, moreMod = null, subMod = null, wsMod = null;
  // 「我的」标签的红点有两个来源：额度提醒（Tools.alerts）与「有新版本」（Update.latest.newer）。
  // 两个来源各写自己那一位，再由 syncMineBadge() 统一重算同一个 class。
  // 以前两个入口各自 classList.toggle 同一个 class 互相打架：后台静默刷新 / 回前台 / 下拉刷新
  // 都会走 render() → updateUsageBadge()，把刚由 C.on('update') 点亮的更新红点打回去。
  var mineBadge = { usage: false, update: false };
  function syncMineBadge() {
    var b = document.querySelector('#tabs button[data-tab=mine]');
    if (b) b.classList.toggle('hasupd', mineBadge.usage || mineBadge.update);
  }
  function updateUsageBadge() {
    mineBadge.usage = !!(w.Tools && w.Tools.alerts().length > 0);
    syncMineBadge();
  }
  function searchBox(id, val, ph) {
    return '<div class="sbox"><input class="search" id="' + id + '" placeholder="' + esc(ph) + '" value="' + esc(val || '') + '">' +
      (val ? '<button class="sclr" data-clr="' + id + '" aria-label="清空">×</button>' : '') + '</div>';
  }

  // ---------- 下拉刷新（页面顶部下拉松手即刷新，不占用标题栏） ----------
  (function () {
    var START = 0, dist = 0, active = false, busy = false, bar = null, barOn = false, lastY = 0, gen = 0;
    var THRESH = 64;   // 下拉超过 64px 松手才刷新
    function ensureBar() {
      if (bar) return bar;
      bar = document.createElement('div');
      bar.id = 'pullBar';
      bar.style.cssText = 'position:fixed;left:50%;top:0;transform:translate(-50%,-100%);padding:6px 14px;border-radius:0 0 12px 12px;background:var(--surface);border:1px solid var(--line);border-top:0;color:var(--ink2);font-size:12px;z-index:60;transition:transform .2s;pointer-events:none';
      document.body.appendChild(bar);
      return bar;
    }
    function show(text, y) {
      var b = ensureBar();
      b.textContent = text;
      barOn = y !== undefined;   // 收起时置 false：后面的结果文案只在这个条还露着时才播
      b.style.transform = 'translate(-50%,' + (y === undefined ? '-100%' : y + 'px') + ')';
    }
    function hideBar() { if (barOn) show('', undefined); }
    // 能不能下拉刷新：#page 必须真的能滚且已经在顶部。
    // 锁滚页（抽卡页 #page.noscroll：overflow:hidden，scrollTop 恒 0）一律不触发——
    // 那种页面上的上下拖动是游戏手势（撕包 / 逛街），不是「页面在顶部下拉」，
    // 误触发会强制 refreshAll(true) 拉全源（价格 1.6MB + aa 818KB）。
    function canPull() { return !page.classList.contains('noscroll') && page.scrollTop <= 0; }
    page.addEventListener('touchstart', function (e) {
      lastY = e.touches[0].clientY;
      // A diagonal swipe on the game covers belongs to the carousel, even
      // when the page is at the top and the finger drifts down.
      if (busy || !canPull() || e.target.closest('.lib-track')) { active = false; return; }
      START = lastY; dist = 0; active = true;
    }, { passive: true });
    page.addEventListener('touchmove', function (e) {
      var cy = e.touches[0].clientY;
      // 刷新还没完，用户已经往上滑去看内容了：这条 bar 属于「下拉手势」而不是「页面状态」，
      // 手势一结束就该让位，否则它一直浮在顶上，从属关系不清
      if (busy) { if (page.scrollTop > 0 || cy < lastY) hideBar(); lastY = cy; return; }
      lastY = cy;
      if (!active) return;
      dist = cy - START;
      if (dist <= 0 || !canPull()) { show('', undefined); return; }
      var y = Math.min(dist * 0.5, 56) - 40;
      show(dist > THRESH ? '松开刷新' : '下拉刷新', y);
    }, { passive: true });
    // 页面真滚起来了也收（滚动事件比 touchmove 可靠：惯性滚动期间不再有 touch 事件）
    page.addEventListener('scroll', function () { if (busy && page.scrollTop > 0) hideBar(); }, { passive: true });
    function end() {
      if (!active) return;
      active = false;
      if (busy || dist <= THRESH) { show('', undefined); return; }
      busy = true; var my = ++gen; show('正在刷新…', 8);
      C.refreshAll(true).then(function (results) {
        if (my !== gen || !barOn) return;   // 用户已经上滑收掉了：不再把条弹回来
        show(C.refreshMessage(results), 8);
        setTimeout(function () { if (my === gen && barOn) show('', undefined); }, 900);
      }, function () {
        if (my !== gen || !barOn) return;
        show('刷新失败', 8);
        setTimeout(function () { if (my === gen && barOn) show('', undefined); }, 1500);
      }).then(function () { if (my === gen) busy = false; });
    }
    page.addEventListener('touchend', end, { passive: true });
    page.addEventListener('touchcancel', end, { passive: true });
  })();

  // ---------- 静默刷新：页面可见时按各源 TTL 后台更新，有变化才重绘，失败保留旧数据 ----------
  var SILENT_MS = 10 * 60 * 1000;
  setInterval(function () {
    if (document.hidden) return;
    C.refreshAll(false).catch(function () {});
  }, SILENT_MS);
  // 断网重连后再静默查一次更新：online 事件只在网络恢复那一刻发一次，正好当触发器
  // 全程不弹 UI，查到新版由 C.on('update') 决定要不要提示（同一版本 24 小时内不重复弹）
  w.addEventListener('online', function () {
    C.refreshAll(false);
    if (w.Update && w.Update.autoCheck) w.Update.autoCheck(true);
  });
  // 每次打开应用都真查一次更新（force 穿透 30 分钟节流）。
  // 必须挂在 IIFE 靠前的位置：文件尾部的启动段只要被 applyTheme() 的异常打断就整段不执行，
  // 静默查更新会跟着一起丢（断网重连 / 回前台走的是上面各自的监听，不受影响）。
  if (w.Update && w.Update.autoCheck) setTimeout(function () { w.Update.autoCheck(true); }, 1500);

  // ---------- 回到顶部浮钮（顶栏已移除，原「顶部吸顶边线」逻辑一并删掉） ----------
  var toTopEl = $('#toTop');
  page.addEventListener('scroll', function () {
    var y = page.scrollTop;
    if (toTopEl) toTopEl.hidden = y < 480;
  }, { passive: true });
  if (toTopEl) toTopEl.onclick = function () { page.scrollTo({top:0,behavior:motion.quiet() ? 'auto' : 'smooth'}); };

  // ---------- 底部「快讯」标签：有没看过的置顶速报时亮红点 ----------
  function updateNewsBadge() {
    var b = document.querySelector('#tabs button[data-tab=news]');
    if (b && w.News) b.classList.toggle('hasupd', st.tab !== 'news' && w.News.hasUnseenPin());
  }
  C.on('data', function (id) { if (id === 'news') updateNewsBadge(); });

  /** 把页面里的原生下拉换成按钮 + 居中选择器（原生下拉在手机上会弹出很大的系统抽屉） */
  function upgradeSelects(root) {
    [].forEach.call(root.querySelectorAll('select'), function (s) {
      if (s.__up) return; s.__up = 1;
      var fld = s.closest('.fld') || s.closest('.kv');
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'sel' + (s.closest('.fld') ? ' full' : '');
      function sync() { var o = s.options[s.selectedIndex]; b.textContent = o ? o.textContent : ''; }
      s.__sync = sync; sync();
      s.style.display = 'none';
      s.parentNode.insertBefore(b, s.nextSibling);
      b.onclick = function (e) {
        e.preventDefault(); e.stopPropagation();
        var lab = fld ? fld.querySelector('span') : null;
        var title = s.getAttribute('data-title') || (lab ? lab.textContent : '请选择');
        pickDlg(title, [].map.call(s.options, function (o) { return [o.value, o.textContent]; }), s.value, function (v) {
          s.value = v; sync(); s.dispatchEvent(new Event('change', { bubbles: true }));
        });
      };
    });
  }

  // ---------- 页面切换动画（只用 transform / opacity） ----------
  var tabs = $('#tabs');
  var buttons = Array.prototype.slice.call(tabs.querySelectorAll('button[data-tab]'));
  var motion = w.PageMotion;
  var selectedTab = '', navDirection = 0;
  function selectTab(tab) {
    var index = buttons.findIndex(function (b) { return b.dataset.tab === tab; });
    if (index < 0 || selectedTab === tab) return 0;
    var previous = buttons.findIndex(function (b) { return b.dataset.tab === selectedTab; });
    selectedTab = tab;
    buttons.forEach(function (b, i) {
      b.classList.toggle('on', i === index);
      if (i === index) b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    });
    tabs.style.setProperty('--slot', String(index));
    return previous < 0 ? 0 : index > previous ? 1 : -1;
  }
  // 输入和后台数据刷新均不重新进场。
  function viewSig() {
    return [st.tab, st.rankMode, st.priceMode, st.metric, st.arenaMetric, st.scope, st.creator, st.favOnly,
      st.showFree, st.provSort, st.provScope, st.mediaScope, st.cnSort, st.scene, st.chart, st.provider, st.sort, st.newsCat].join('|');
  }
  function playPageAnim(changed) {
    var dir = navDirection;
    navDirection = 0;
    page.classList.toggle('rk', st.tab === 'rank');
    page.classList.toggle('pm', st.tab === 'rank' && st.rankMode === 'price');
    if (w.__noPageAnim) { motion.stop(page); return; }
    if (dir) {
      var nested = page.querySelector('.sp-nav');
      if (nested) nested.classList.remove('sp-push-in','sp-push-back','sp-fade');
      motion.enter(page, dir);
    } else if (changed && !motion.running(page) && (st.tab === 'rank' || st.tab === 'news')) {
      // 保持标题、搜索框与标签条静止。只移动结果区一次，不复制旧列表。
      motion.enter(page.querySelector('.list,.empty'), 0, true);
    }
  }

  /** 有没有盖在页面上的弹层 / 整屏图层开着（切 tab 前要同步收掉，否则遮罩或整屏层会压住新页面和底栏） */
  function anyLayerOpen() {
    return !!(sheetOpen || dlgOpen || !$('#sheet').hidden || !$('#dlg').hidden ||
      (w.Viewer && w.Viewer.isOpen && w.Viewer.isOpen()) ||
      (w.Duel && w.Duel.isOpen && w.Duel.isOpen()) ||
      (w.Tycoon && w.Tycoon.isOpen && w.Tycoon.isOpen()) ||
      (w.FishGame && w.FishGame.isOpen()) ||
      (w.PhoneAgent && w.PhoneAgent.isOpen && w.PhoneAgent.isOpen()) ||
      (w.Llm && w.Llm.isOpen && w.Llm.isOpen()) ||
      (w.Chat && w.Chat.isOpen && w.Chat.isOpen()));
  }
  function go(tab, sub) {
    // 切 tab 前先同步关掉弹层：遮罩 z-index 高于底栏，等退场动画会挡住新页面
    // 查看器（z40/z41）盖在最上面，只开它时也得收掉，否则遮罩会一直压在新页面上
    if (anyLayerOpen()) forceCloseLayers();
    // 离开工坊后重置工坊内部状态：再点「插件工坊」必须回到列表，而不是卡在上次的详情页
    if (st.tab === 'workshop' && tab !== 'workshop' && wsMod && wsMod.reset) wsMod.reset();
    // 抽卡页的图鉴独立入口只在抽卡页有效，离开就复位，免得残留状态去劫持别的 tab 的返回键
    if (st.tab === 'game' && tab !== 'game' && w.Game && w.Game.leave) w.Game.leave();
    if (st.tab !== tab) st.rankLimit = 60;
    if (tab === 'game' && w.Game) {
      if (sub === 'library' && st.tab === 'game') w.Game.leave();
      w.Game.enter(sub === 'library' ? 'library' : sub === 'book' ? 'book' : 'pack', sub === 'book');
    }
    // 从底栏点「榜单」回到榜单页时，子榜层级一并归位到智能体榜；返回键退回来的路径在 __onBack 里已先置 llm
    if (tab === 'rank' && sub !== 'other') st.rankMode = 'llm';
    st.tab = tab;
    var hi = (tab === 'game' && sub === 'book' || tab === 'workshop' || tab === 'setting' || tab === 'update' || tab === 'aasrc' || tab === 'storage' || tab === 'misc' || tab === 'thanks') ? 'mine' : tab;
    navDirection = selectTab(hi);
    render(); page.scrollTop = 0;
    if (toTopEl) toTopEl.hidden = true;
  }
  var lastSig = '';
  /** 抽卡页锁上下滑动：game.js 的 w.Game.noScroll() 返回 true 时给 #page 加 .noscroll */
  function syncScrollLock() {
    var lockScroll = st.tab === 'game' && w.Game && typeof w.Game.noScroll === 'function' && w.Game.noScroll();
    page.classList.toggle('noscroll', !!lockScroll);
    // Also cover WebViews without CSS :has(). Reset on every view change,
    // including library → pack, where the active bottom tab stays the same.
    page.classList.toggle('game-library', st.tab === 'game' && !!page.querySelector('.lib-hall'));
    page.classList.toggle('game-cards', st.tab === 'game' && !!page.querySelector('.gp'));
  }
  function render() {
    dataDirty = false;
    page.onclick = null;
    var sig = viewSig();
    var changed = !!lastSig && sig !== lastSig;
    lastSig = sig;
    try { VIEWS[st.tab](); } catch (e) { console.error(e); page.innerHTML = empty('这个页面出错了', String(e && e.message || e)); }
    if(st.tab==='rank'&&w.AccessGuide)w.AccessGuide.offer(page);
    syncScrollLock();
    upgradeSelects(page);
    renderCmpBar(); updateUsageBadge(); updateNewsBadge();
    playPageAnim(changed);
  }
  function measureNav() { document.documentElement.style.setProperty('--app-nav-height', tabs.offsetHeight + 'px'); }
  measureNav();
  if (w.ResizeObserver) new ResizeObserver(measureNav).observe(tabs);
  var beforeWork = '';
  C.on('workVisible', function (visible) {
    if (visible) {
      if (w.Brawl) w.Brawl.close();
      if (w.FishGame && w.FishGame.isOpen()) w.FishGame.close();
      if (selectedTab !== 'chat') beforeWork = selectedTab;
      motion.stop(page);
      motion.enter($('.ch'), selectTab('chat'));
    } else if (beforeWork) {
      motion.stop($('.ch'));
      motion.enter(page, selectTab(beforeWork));
      beforeWork = '';
    }
  });
  $('#tabs').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var t = b.getAttribute('data-tab');
    // 底栏第 2 颗是「对话」：它是盖在页面上的整层，不走 go()，否则会先把底下的页重画一遍
    if (t === 'chat') {
      if (w.Chat && w.Chat.isOpen() && document.body.classList.contains('ch-open')) return;
      if (anyLayerOpen()) forceCloseLayers(true);
      if (w.Chat && w.Chat.open) w.Chat.open(); else toast('AI 工作还没加载好');
      return;
    }
    if (t === selectedTab && t === st.tab && !anyLayerOpen() &&
        (t === 'news' || t === 'mine' || t === 'rank' && st.rankMode === 'llm')) {
      page.scrollTo({top:0,behavior:motion.quiet() ? 'auto' : 'smooth'});
      return;
    }
    go(t, t === 'game' ? 'library' : undefined);
  });

  // 只更新正在展示的数据。同一帧合并多次通知，编辑中或弹层打开时等到退出再画。
  function usesSource(id) {
    if (st.tab === 'rank') {
      if (id === RANK_SOURCES[st.rankMode]) return true;
      if (id === 'fx') return (st.rankMode === 'llm' && st.arenaMetric === 'cost') ||
        ['aa', 'price', 'prov', 't2i', 't2v'].indexOf(st.rankMode) >= 0;
      return st.rankMode === 'price' && id === 'aa' && st.priceMode === 'calc';
    }
    if (st.tab === 'news') return ['news', 'aa', 'prices', 'fx'].indexOf(id) >= 0;
    if (st.tab === 'game') return ['aa', 'aa_t2i', 'aa_t2v'].indexOf(id) >= 0;
    if (st.tab === 'aasrc') return id === 'aa';
    if (st.tab === 'misc') return id === 'prices' || id === 'aa' || id === 'fx';
    return st.tab === 'storage';
  }
  function queueData(id) {
    if (dataDirty || !usesSource(id)) return;
    dataDirty = true;
    requestAnimationFrame(flushData);
  }
  page.addEventListener('focusout', function () { if (dataDirty) requestAnimationFrame(flushData); });
  C.on('data', queueData);
  C.on('source', function (s) {
    if (!s.data && s.error) queueData(s.def.id);
  });
  C.on('settings', function () { applyTheme(); });
  C.on('update', function (l) {
    mineBadge.update = !!(l && l.newer);
    syncMineBadge();
    if (st.tab === 'update' && moreMod) moreMod.upCard();
    if (st.tab === 'mine') render();
  });
  // Native calls this again on an explicit double-Back exit. A temporary background
  // transition neither submits an install nor changes the user's scheduling choice.
  w.__prepareUpdate=function(){
    try{
      var agent=w.PhoneAgent&&w.PhoneAgent.state&&w.PhoneAgent.state();
      if((agent&&(agent.busy||agent.running||agent.stopping))||document.querySelector('.registration-page,#accessGuide,#cardBackup')){
        toast('请先完成当前操作再更新');return false;
      }
      if(w.Chat && w.Chat.prepareUpdate && !w.Chat.prepareUpdate())return false;
      if((w.Game && w.Game.flushForUpdate && !w.Game.flushForUpdate()) ||
         (w.Tycoon && w.Tycoon.isOpen() && !w.Tycoon.persist()))throw Error();
      return true;
    }catch(e){toast('进度未能保存，已暂缓更新');return false;}
  };
  var pendingUpdate=0;
  function showUpdateWhenFree(){
    clearTimeout(pendingUpdate);
    var u=w.Update,l=u.latest;
    if(!l||!l.newer||!u.needsPrompt())return;
    if(anyLayerOpen()||document.querySelector('.registration-page,#accessGuide,#cardBackup,dialog[open],video:fullscreen')||
       ['INPUT','TEXTAREA'].indexOf(document.activeElement.tagName)>=0){
      pendingUpdate=setTimeout(showUpdateWhenFree,1800);
      return;
    }
    updateDlg();
  }
  C.on('updatePrompt',showUpdateWhenFree);
  // A notification only opens the progress view. Installation requires a new tap.
  w.__updateOpen=function(){
    if(w.Native && w.Native.takeUpdateOpen && w.Native.takeUpdateOpen()){
      if(w.Update && w.Update.restorePending)w.Update.restorePending();
      go('update');
    }
  };
  w.askDownload=function(detail,action,yes,title){
    if(dlgOpen && !$('#udGo'))return;
    var reopen=dlgOpen;
    openDlg('<h3>'+esc(title||'确认下载')+'</h3><p class="dsub">'+esc(detail)+'</p>'+
      '<div class="dbtns"><button class="btn" id="downloadNo">'+(title?'保留下载':'取消')+'</button><button class="btn main" id="downloadYes">'+esc(action)+'</button></div>',function(){
        $('#downloadNo').onclick=function(){closeDlg();if(reopen)updateDlg();};
        $('#downloadYes').onclick=function(){this.disabled=true;closeDlg();yes();if(reopen)updateDlg();};
      });
  };
  C.on('updl',function(ev){
    if(st.tab==='update'&&moreMod)moreMod.upCard();
    if(dlgOpen&&$('#udGo'))syncUpdateDlg();
    if(ev&&ev.done){
      if(dlgOpen&&$('#udGo')&&(ev.ok||ev.installation||!w.Update.record))closeDlg();
      if(ev.msg)toast(ev.msg);
    }
  });
  function syncUpdateDlg(){
    var Up=w.Update,l=Up.latest;
    if(!l||!l.newer){closeDlg();return;}
    var d=Up.dl||Up.record, progress=Up.progress();
    var detail=Up.ready?Up.installDetail():
      Up.dl?(d.notifications?'可切换应用，点通知返回。后台受限时进度会保留。':'通知未开启。可从「我的 → 设置 → 版本更新」查看进度。'):
      Up.problem||
      (Up.hasDelta()?'仅下载变动内容，在本机还原完整安装包。':'没有匹配的增量包。下载完整包需要你确认。');
    function label(sel,text){var node=$(sel);if(node.textContent!==text)node.textContent=text;}
    label('#udTitle',Up.ready?(Up.installPhase?'更新待确认':'更新已下载，是否重启？'):progress?progress.label:Up.problem?'更新未完成':'有新版本');
    label('#udVersion','灵搭 '+l.tag+(l.trial?' · 内测 '+l.versionCode:'')+
      (Up.bytes()?' · '+((d?d.delta:Up.hasDelta())?'增量包 ':'完整包 ')+Up.formatBytes(Up.bytes()):''));
    label('#udDetail',detail);
    $('#udNotes').hidden=!!(d||!l.notes);
    $('#udProgress').hidden=!progress||progress.pct===null;
    if(progress&&progress.pct!==null){
      $('#udBar').style.transform='scaleX('+(progress.pct/100)+')';
      $('#udTrack').setAttribute('aria-valuenow',progress.pct);
      label('#udBytes',progress.bytes+' · '+progress.pct+'%');
    }
    label('#udLater',Up.canDefer()?'退出后更新':Up.dl?'后台下载':d&&!Up.ready?'收起':'稍后再说');
    $('#udLater').disabled=Up.installing||Up.submitted();
    var review=!Up.privateOnly&&Up.problem&&(!d||d.phase==='failed')&&!Up.ready;
    label('#udGo',review?'查看更新':Up.action());
    $('#udGo').disabled=Up.locked()&&!review;
    $('#udCancel').hidden=!d||Up.ready||Up.installing||Up.checking||d.phase==='discarding';
    if(Up.ready)Up.markShown();
  }
  function updateDlg(){
    var Up=w.Update,l=Up.latest;
    if(!l||!l.newer||dlgOpen)return;
    openDlg('<h3 id="udTitle"></h3><p id="udVersion" class="dsub"></p>'+
      '<div id="udProgress" hidden><div class="ptrack" role="progressbar" aria-label="安装包下载进度" id="udTrack"><i class="pfill" id="udBar"></i></div>'+
      '<p class="dlmsg" id="udBytes"></p></div><p class="dsub" id="udDetail"></p>'+
      '<div class="dnotes" id="udNotes">'+(l.notes?X.notesHtml(l.notes):'')+'</div>'+
      '<div class="dbtns"><button class="btn" id="udLater"></button><button class="btn main" id="udGo"></button></div>'+
      '<button class="ud-cancel" id="udCancel" hidden>取消下载</button>',function(){
        $('#udLater').onclick=function(){
          if(Up.canDefer()){
            if(!Up.setExit(true)){toast(Up.problem);return;}
            toast('已安排退出后更新，切屏和锁屏不触发');
          }
          closeDlg();
        };
        $('#udGo').onclick=function(){
          if(Up.dl){Up.pause();return;}
          if(Up.problem&&!Up.ready&&(!Up.record||Up.record.phase==='failed'&&!Up.privateOnly||
             Up.record.needSource&&!l.usb)){closeDlg();go('update');return;}
          Up.start();
        };
        $('#udCancel').onclick=Up.discard;
        syncUpdateDlg();
      });
  }
  // ================= 榜单 =================
  var METRICS = [
    { k: 'ii', n: '综合智能', f: 'intelligenceIndex', d: 1 },
    { k: 'cost', n: '省钱', blend: true, low: true, money: true },
    { k: 'speed', n: '速度', f: 'outputTokensPerSecond', d: 0, u: '字/秒' },
    { k: 'ttft', n: '首字延迟', f: 'timeToFirstTokenSeconds', low: true, d: 1, u: '秒' },
    { k: 'ttfa', n: '出答案', f: 'timeToFirstAnswerTokenSeconds', low: true, d: 1, u: '秒' },
    { k: 'omni', n: '知识可靠', f: 'omniscienceIndex', d: 1 },
    { k: 'ctx', n: '上下文', f: 'contextWindowTokens', ctx: true }
  ];
  var CAPS = [['capabilityFinanceAndAccountingIndex', '财会'], ['capabilityStrategyAndOpsIndex', '战略运营'], ['capabilityLegalIndex', '法律'], ['capabilityHealthcareAndMedicalIndex', '医疗'], ['capabilityEngineeringIndex', '工程'], ['capabilityEconomicsIndex', '经济']];
  var boardCache = { ver: -1, list: [] };
  /** 当前数据里真正有成绩的全部榜单（少于 15 个模型有分的冷门评测不列出） */
  function boardList(aa) {
    var ver = C.sources.aa.version;
    if (boardCache.ver === ver) return boardCache.list;
    function cover(f) { var n = 0; for (var i = 0; i < aa.models.length; i++) if (aa.models[i][f] != null) n++; return n; }
    var list = METRICS.filter(function (m) { return m.blend || cover(m.f) > 0; });
    CAPS.forEach(function (c) { if (cover(c[0]) >= 5) list.push({ k: c[0], n: c[1], f: c[0], d: 1 }); });
    (aa.evals || []).forEach(function (e) {
      var n = e.count != null ? e.count : cover(e.key);
      if (n >= 15) list.push({ k: e.key, n: w.Filters.evalName(e.key, e.name), f: e.key, d: e.scale === 'elo' ? 0 : 1, pct: e.scale !== 'elo', elo: e.scale === 'elo' });
    });
    boardCache = { ver: ver, list: list };
    return list;
  }
  function blendPrice(m) { return N.blended(m.priceInputPer1M, m.priceOutputPer1M, C.settings.blend); }
  function metricVal(m, met) { return met.blend ? blendPrice(m) : m[met.f]; }
  function dedupeVariants(ms) {
    var best = {};
    ms.forEach(function (m) { var k = m.releaseName || m.name; if (!best[k] || (m.intelligenceIndex || 0) > (best[k].intelligenceIndex || 0)) best[k] = m; });
    return Object.keys(best).map(function (k) { return best[k]; });
  }
  function rawVariant(m) {
    if (m.variant) return String(m.variant);
    var mm = String(m.name || '').match(/\(([^()]+)\)\s*$/);
    if (mm && /\b(non-reasoning|reasoning|xhigh|max|high|medium|low|minimal|adaptive)\b/i.test(mm[1])) return mm[1];
    return '';
  }
  function effortName(m) {
    var raw = rawVariant(m), v = raw.toLowerCase();
    if (!v) return '默认';
    var nonR = v.indexOf('non-reasoning') >= 0;
    var lvl = v.indexOf('xhigh') >= 0 ? '极高'
      : /\bmax\b/.test(v) ? '最高'
      : /\bhigh\b/.test(v) ? '高'
      : /\bmedium\b/.test(v) ? '中'
      : /\bminimal\b/.test(v) ? '极低'
      : /\blow\b/.test(v) ? '低'
      : /\badaptive\b/.test(v) ? '自适应' : '';
    var out = nonR ? (lvl ? '不思考 · ' + lvl : '不思考')
      : lvl ? lvl
      : v.indexOf('reasoning') >= 0 ? '思考'
      : raw.split(',')[0].trim();
    // 保留除 Default Fallback / Based on / 档位词之外的附加标签（如 Daybreak Blue）
    var extras = raw.split(',').map(function (s) { return s.trim(); }).filter(function (s) {
      return s && !/^(default fallback|non-reasoning|reasoning|xhigh|max|high|medium|low|minimal|adaptive)$/i.test(s) && !/^based on\b/i.test(s);
    });
    if (extras.length && out !== extras[0]) out += ' · ' + extras[0];
    return out;
  }
  function variantsOf(m) {
    var aa = C.sources.aa.data; if (!aa) return [m];
    var k = m.releaseName || m.name;
    return aa.models.filter(function (x) { return (x.releaseName || x.name) === k; })
      .sort(function (a, b) { return (b.intelligenceIndex || 0) - (a.intelligenceIndex || 0); });
  }
  function byId(id) {
    var aa = C.sources.aa.data; if (!aa) return null;
    return aa.models.filter(function (m) { return m.id === id; })[0] || null;
  }
  /**
   * 各平台报价：只留「最新 + 最有性价比」的前 5 条。
   * - 每个平台只取一条（同一平台内取该模型最新的一个版本）
   * - 排序：置顶平台优先 → 混合价从低到高 → 同价取发布日期新的
   * - 过滤：发布日期早于 cutoff（近 18 个月）的旧条目剔除
   * - cheapest：混合价 b 真正最小的那一条打 cheapest: true。b === 0 的是订阅套餐 / 免费额度
   *   （Token Plan、Coding Plan 之类，不按 token 计费），不参与评选；b 为空也不参与；
   *   这 5 条里一条按量价都没有时，才退而标第一条免费的。置顶平台仍排第一，下标 0 不等于最低价
   * 返回 [{ pid, pn, i, o, b, rd, cheapest? }]
   */
  var PRICE_KEEP = 5, PRICE_MAX_AGE_DAYS = 540;
  function findPrice(m) {
    var d = C.sources.prices && C.sources.prices.data; if (!d || !d.providers) return [];
    var ks = N.aaKeys(m), out = [], pinned = C.settings.pinned || [], blend = C.settings.blend || 3;
    if (!ks.length) return out;
    var now = Date.now(), cutoff = now - PRICE_MAX_AGE_DAYS * 86400000;
    Object.keys(d.providers).forEach(function (pid) {
      var p = d.providers[pid], best = null;
      (p.models || []).forEach(function (pm) {
        if (ks.indexOf(N.modelKey(pm.id)) < 0 && ks.indexOf(N.modelKey(pm.n)) < 0) return;
        // 同一平台多个匹配时，取发布最新的那条
        if (!best || String(pm.rd || '') > String(best.rd || '')) best = pm;
      });
      if (!best) return;
      var b = N.blended(best.i, best.o, blend);
      var ts = best.rd ? Date.parse(best.rd) : NaN;
      if (!isNaN(ts) && ts < cutoff) return;
      out.push({ pid: pid, pn: p.name, i: best.i, o: best.o, b: b, rd: best.rd || '' });
    });
    out.sort(function (a, c) {
      var pa = pinned.indexOf(a.pid) >= 0, pc = pinned.indexOf(c.pid) >= 0;
      if (pa !== pc) return pc ? 1 : -1;
      var ba = a.b == null ? Infinity : a.b, bc = c.b == null ? Infinity : c.b;
      if (ba !== bc) return ba - bc;
      return String(c.rd).localeCompare(String(a.rd));
    });
    var kept = out.slice(0, PRICE_KEEP);
    // 这 5 条里一条按量价都没有、但外面有的话，把最便宜的那条按量价换进来，
    // 不然某些模型（OpenCode、Kilo Gateway 之类免费套餐多的）会整屏都是「免费」，看不到真实报价
    if (!kept.some(function (x) { return x.b > 0; })) {
      for (var q = 0; q < out.length; q++) {
        if (out[q].b > 0) { kept[kept.length - 1] = out[q]; break; }
      }
    }
    // 「最低」标记：按混合价 b 真正最小的那一条算，不看下标（置顶平台会排到最前）。
    // b === 0 的是订阅套餐 / 免费额度（Token Plan、Coding Plan 之类），不按 token 计费，
    // 拿它当「最划算」会把真正按量最便宜的那家盖掉，所以不参与评选；
    // 只有当这 5 条里一条按量价都没有时，才退而标第一条免费的。
    var minB = null;
    kept.forEach(function (x) { if (x.b > 0 && (minB === null || x.b < minB)) minB = x.b; });
    for (var k = 0; k < kept.length; k++) {
      if (minB !== null ? (kept[k].b > 0 && kept[k].b === minB) : kept[k].b === 0) { kept[k].cheapest = true; break; }
    }
    return kept;
  }

  function modelSheet(m, inPlace) {
    var key = m.releaseName || m.name, aa = C.sources.aa.data, ev = [];
    (aa.evals || []).forEach(function (e) { if (m[e.key] != null) ev.push({ n: e.name || e.key, v: m[e.key], elo: e.scale === 'elo' }); });
    ev.sort(function (a, b) { return a.n < b.n ? -1 : 1; });
    var p = findPrice(m), vs = variantsOf(m);
    var html = '<h2 class="h2lg">' + logo(m.creatorName, 'lg2') + '<span>' + esc(m.releaseName || m.name) + '</span></h2>' +
      '<p class="mut" style="margin:-4px 0 8px;font-size:12.5px">' + esc(m.creatorName || '') + (m.releaseDate ? ' · ' + esc(m.releaseDate) + ' 发布' : '') + (rawVariant(m) ? ' · ' + esc(effortName(m)) + '档' : '') + (m.isOpenWeights ? ' · 开源' : '') + '</p>' +
      (w.Insights ? w.Insights.radarHtml(m, aa) : '') +
      '<div class="kv"><span>综合智能指数</span><span>' + fmtNum(m.intelligenceIndex) + (m.intelligenceRank ? '（第 ' + m.intelligenceRank + ' 名）' : '') + '</span></div>' +
      (function () { var cn = w.CnBench && w.CnBench.lookup ? w.CnBench.lookup(m.releaseName || m.name) : null; return cn ? '<div class="kv"><span>中文综合（非线 ReLE）</span><span>' + fmtNum(cn.total) + '</span></div>' : ''; })() +
      '<div class="kv"><span>输入 / 输出（每百万字）</span><span>' + C.money(m.priceInputPer1M) + ' / ' + C.money(m.priceOutputPer1M) + '</span></div>' +
      '<div class="kv"><span>混合价（' + C.settings.blend + ':1）</span><span>' + C.money(blendPrice(m)) + '</span></div>' +
      '<div class="kv"><span>输出速度</span><span>' + (m.outputTokensPerSecond != null ? fmtNum(m.outputTokensPerSecond, 0) + ' 字/秒' : '—') + '</span></div>' +
      '<div class="kv"><span>首字延迟</span><span>' + (m.timeToFirstTokenSeconds != null ? fmtNum(m.timeToFirstTokenSeconds) + ' 秒' : '—') + '</span></div>' +
      (m.timeToFirstAnswerTokenSeconds != null && m.timeToFirstAnswerTokenSeconds !== m.timeToFirstTokenSeconds
        ? '<div class="kv"><span>出答案延迟</span><span>' + fmtNum(m.timeToFirstAnswerTokenSeconds) + ' 秒</span></div>' : '') +
      '<div class="kv"><span>上下文窗口</span><span>' + fmtCtx(m.contextWindowTokens) + '</span></div>' +
      (w.Insights ? w.Insights.costSimHtml(m.priceInputPer1M, m.priceOutputPer1M, 'code') : '');
    if (vs.length > 1) {
      // 思考档位：点一下原地换档，上面的数值跟着变，不整页重开
      html += '<div class="sec" style="padding-left:0">思考档位</div><div class="tiers" id="tv">' + vs.map(function (x) {
        var cur = x.id === m.id;
        return '<button class="tier' + (cur ? ' on' : '') + '" data-v="' + esc(x.id) + '">' +
          '<span class="tier-n">' + esc(effortName(x)) + '</span>' +
          '<span class="tier-s">' + (x.intelligenceIndex != null ? fmtNum(x.intelligenceIndex) + ' 智能' : '暂无评分') +
          (x.priceInputPer1M != null ? ' · ' + C.money(blendPrice(x)) : '') + '</span></button>';
      }).join('') + '</div>';
    }
    if (p.length) {
      html += '<div class="sec" style="padding-left:0">各平台报价 · 最划算的 ' + p.length + ' 家</div><div class="prcs">' + p.map(function (x) {
        return '<div class="kv prc' + (x.cheapest ? ' prc-best' : '') + '"><span class="prc-n">' + (x.cheapest ? '<i class="prc-tag">最低</i>' : '') +
          esc(x.pn) + '<small>' + (x.rd ? esc(String(x.rd).slice(0, 7)) : '未标注日期') + ' · 混合 ' + C.money(x.b) + '</small></span>' +
          '<span>' + C.money(x.i) + ' / ' + C.money(x.o) + '</span></div>';
      }).join('') + '</div>';
    }
    if (ev.length) html += '<div class="sec" style="padding-left:0">单项成绩</div>' + ev.map(function (e) { return '<div class="kv"><span>' + esc(e.n.replace(/ Benchmark.*$/, '')) + '</span><span>' + (e.elo ? Math.round(e.v) : (e.v * 100).toFixed(1) + '%') + '</span></div>'; }).join('');
    // 主操作是「实测效果」（应用内查看器），官网降为次级 ghost；Viewer 没加载出来时退回只有一个「官网」
    var hasViewer = !!(w.Viewer && w.Viewer.openDemo);
    html += '<div class="btns"><button class="btn" id="fv">' + (isFav(key) ? '移出自选' : '加入自选') + '</button>' +
      '<button class="btn" id="cmp">' + (cmpHas(key) ? '移出对比' : '加入对比') + '</button>' +
      (hasViewer ? '<button class="btn main" id="op">实测效果</button><button class="btn ghost" id="opExt">官网</button>'
        : '<button class="btn" id="op">官网</button>') +
      '<button class="btn" id="cl">关闭</button></div>';
    function mount(sheetEl) {
      if (w.Chat) w.Chat.offerModel(sheetEl,m.name,closeSheet);
      if (w.Insights) w.Insights.bindCostSim(sheetEl, m.priceInputPer1M, m.priceOutputPer1M);
      sheetEl.querySelector('#fv').onclick = function () { toggleFav(key); closeSheet(); render(); toast(isFav(key) ? '已加入自选' : '已移出自选'); };
      sheetEl.querySelector('#cmp').onclick = function () {
        if (cmpHas(key)) { cmpToggle(key); closeSheet(); toast('已移出对比'); return; }
        if (cmpToggle(key) === 'full') return;
        closeSheet(); toast('已加入对比'); render();
      };
      sheetEl.querySelector('#op').onclick = function () {
        if (w.Viewer && w.Viewer.openDemo) { w.Viewer.openDemo(m); return; }
        if (m.url) w.Native.openUrl(m.url); else toast('这个模型没有官网链接');
      };
      var opExt = sheetEl.querySelector('#opExt');
      if (opExt) opExt.onclick = function () { if (m.url) w.Native.openUrl(m.url); else toast('这个模型没有官网链接'); };
      sheetEl.querySelector('#cl').onclick = closeSheet;
      var tv = sheetEl.querySelector('#tv');
      if (tv) tv.onclick = function (e) {
        var b = e.target.closest('[data-v]'); if (!b) return;
        var x = byId(b.getAttribute('data-v'));
        if (!x || x.id === m.id) return;
        modelSheet(x, true);
      };
    }
    if (inPlace) {
      // 原地换档：保留滚动位置，只换内容并让数值过渡一下
      var s = $('#sheet'), top = s.scrollTop;
      s.innerHTML = html;
      upgradeSelects(s);
      mount(s);
      s.scrollTop = top;
      s.classList.remove('tv-swap'); void s.offsetWidth; s.classList.add('tv-swap');
      return;
    }
    openSheet(html, mount);
  }

  /**
   * 「全部榜单」入口页：包含只从目录进入的供应商速度榜。
   * 行结构与主榜完全一致（.seal + .mid/.nm/.sub + 右侧箭头），通栏 .list，不再用内联卡片样式。
   */
  function otherSheetHtml() {
    var items = [
      ['cn', '中文评测', '非线智能 ReLE 中文能力', '中'],
      ['aa', '大语言榜', 'Artificial Analysis 综合智能指数', '大'],
      ['prov', '供应商速度', '比较托管商的吐字速度、首字延迟与报价', '速'],
      ['t2i', '生图', '文生图排名', '图'],
      ['t2v', '视频', '文生视频排名', '视'],
      ['scen', '设计场景', '各设计场景的模型得分（数据更新较慢）', '场']
    ];
    return '<div class="list oth-list">' + items.map(function (it) {
      return '<button class="row oth-row" data-oth="' + it[0] + '">' +
        '<span class="seal oth-ic">' + it[3] + '</span>' +
        '<div class="mid"><div class="nm"><span class="nt">' + it[1] + '</span></div><div class="sub">' + it[2] + '</div></div>' +
        '<span class="oth-go" aria-hidden="true">›</span></button>';
    }).join('') + '</div>';
  }
  function bindOther() {
    page.onclick = function (e) {
      var b = e.target.closest('[data-oth]');
      if (b) {
        var m = b.getAttribute('data-oth');
        if (RANK_OTHER_MODES.indexOf(m) < 0) return;
        st.rankMode = m; render(); page.scrollTop = 0; return;
      }
      var seg = e.target.closest('[data-rm]');
      if (seg) { st.rankMode = seg.getAttribute('data-rm'); render(); }
    };
  }

  /** 顶部分段：智能体 / 价格 / 五个子榜全部平级；最后一段「全部榜单」是总览目录（t5 依赖 [data-rm=other] / [data-oth]） */
  var RANK_TABS = [['llm', '智能体'], ['price', '价格'], ['cn', '中文'], ['aa', '大语言'], ['t2i', '生图'], ['t2v', '视频'], ['scen', '场景'], ['other', '全部榜单']];
  /** 分段在 360px 下放不下八段：整条横滚（样式在 subpage-rank.css），渲染完把当前段滚到中间 */
  function centerRankSeg() {
    var seg = page.querySelector('.rk-tabs .seg'), on = seg && seg.querySelector('button.on');
    if (!seg || !on) return;
    var left = on.offsetLeft - (seg.clientWidth - on.offsetWidth) / 2;
    seg.scrollLeft = left > 0 ? Math.round(left) : 0;
  }

  VIEWS.rank = function () {
    var topSeg = subMod.segHtml(RANK_TABS, st.rankMode === 'prov' ? 'other' : st.rankMode, 'data-rm');
    var id = RANK_SOURCES[st.rankMode], src = id && C.sources[id];
    if (src && !src.data && src.error && !src.def.lazy && !(st.rankMode === 'price' && st.priceMode !== 'prov')) {
      page.innerHTML = '<div class="rk-tabs">' + topSeg + '</div>' +
        '<div class="empty" role="status"><b>' + esc(src.def.title) + '加载失败</b><p>请检查网络连接后重试。</p>' +
        '<div class="btns"><button class="btn main sm" id="retryRank">重试</button></div></div>';
      $('#retryRank').onclick = function () { C.refresh(id, true); render(); };
      subMod.bindSeg('.seg', 'data-rm', 'rankMode');
      centerRankSeg();
      return;
    }
    if (st.rankMode === 'other') { page.innerHTML = '<div class="rk-tabs">' + topSeg + '</div>' + otherSheetHtml(); bindOther(); centerRankSeg(); return; }
    // 价格页降为榜单页的次级页：与智能体榜保持完全一致的头部节奏（搜索框+操作钮 → 榜单切换 → 轻量价格切换 → 通栏列表）
    if (st.rankMode === 'price') {
      st.rankSeg = '<div class="rk-tabs">' + topSeg + '</div>';
      VIEWS.price();
      subMod.bindSeg('.rk-tabs .seg', 'data-rm', 'rankMode');
      centerRankSeg();
      return;
    }
    // 默认：Agent Arena 智能体榜（综合指数 + 分项 + 使用信号 + 每任务成本）
    if (st.rankMode === 'llm' && w.Arena) { w.Arena.view(topSeg); centerRankSeg(); return; }
    if (st.rankMode === 'scen' && VIEWS.scen) { VIEWS.scen(topSeg); subMod.bindSeg('.seg', 'data-rm', 'rankMode'); centerRankSeg(); return; }
    if (st.rankMode === 'cn' && VIEWS.cn) { VIEWS.cn(topSeg); subMod.bindSeg('.seg', 'data-rm', 'rankMode'); centerRankSeg(); return; }
    if (st.rankMode === 'value') { st.rankMode = 'aa'; }   // 性价比已并入其它榜单，旧的保存状态回到大语言榜
    if (st.rankMode === 'prov') { subMod.viewProviders(topSeg); centerRankSeg(); return; }
    if (st.rankMode === 't2i' || st.rankMode === 't2v') { subMod.viewMedia(topSeg, st.rankMode); centerRankSeg(); return; }
    var aa = C.sources.aa.data;
    if (!aa) { page.innerHTML = '<div class="rk-tabs">' + topSeg + '</div>' + empty('正在获取榜单', '联网完成后会自动显示'); subMod.bindSeg('.seg', 'data-rm', 'rankMode'); centerRankSeg(); return; }
    var ms = aa.models;
    var F = w.Filters, sc = st.scope || 'all';
    var all = boardList(aa);
    var met = all.filter(function (m) { return m.k === st.metric; })[0] || all[0];
    var pool = ms.filter(function (m) { return F.scopeOk(m, sc); });
    var VL = F.vendorLists(pool);
    if (st.creator && !VL.counts[st.creator]) st.creator = '';
    var allTiers = !C.settings.aaDedupe;
    var rows = pool.filter(function (m) { return metricVal(m, met) != null; });
    if (!allTiers) rows = dedupeVariants(rows);
    if (st.creator) rows = rows.filter(function (m) { return m.creatorName === st.creator; });
    if (st.favOnly) rows = rows.filter(function (m) { return isFav(m.releaseName || m.name); });
    if (st.q) { var q = st.q.toLowerCase(); rows = rows.filter(function (m) { return (m.name + ' ' + m.creatorName).toLowerCase().indexOf(q) >= 0; }); }
    rows.sort(function (a, b) { return met.low ? metricVal(a, met) - metricVal(b, met) : metricVal(b, met) - metricVal(a, met); });
    var max = 0, min = Infinity; rows.forEach(function (m) { var v = metricVal(m, met); if (v > max) max = v; if (v < min) min = v; });
    var shown = rows.slice(0, st.rankLimit || 60);

    // 筛选按钮：有生效条件时高亮并带小红点（与智能体榜同一套交互）
    var fsum = [];
    if (sc !== 'all') fsum.push(1);
    if (st.creator) fsum.push(1);
    if (st.favOnly) fsum.push(1);
    if (met.k !== 'ii') fsum.push(1);
    // 「只留最高档」是默认视图（aaDedupe:true），不算生效条件；只有手动展开全部档位才亮红点
    if (C.settings.aaDedupe === false) fsum.push(1);

    var html =
      '<div class="rk-search">' + searchBox('q', st.q, '搜索模型或厂商') +
      '<button class="rk-fbtn' + (fsum.length ? ' on' : '') + '" id="fBtn">' + icoSteer() + '筛选' + (fsum.length ? '<i class="rk-fdot"></i>' : '') + '</button></div>' +
      '<div class="rk-tabs">' + topSeg + '</div>' +
      (st.favOnly && rows.length >= 2 ? '<div class="slim"><button class="fmore" id="cmpFav">一键对比这些自选 ›</button></div>' : '');

    if (!shown.length) {
      html += '<div class="empty"><b>' + (st.favOnly ? '这里还没有自选模型' : '没有符合的模型') + '</b>' +
        (st.favOnly ? '<p>点开任意模型，选「加入自选」即可收藏。</p>' : '') +
        '<div class="btns"><button class="btn sm" id="clrFil">清除筛选</button></div></div>';
    } else {
      html += '<div class="list">' + shown.map(function (m, i) {
        var v = metricVal(m, met), key = m.releaseName || m.name;
        var w1 = met.low ? Math.max(6, 100 * (min || 0.0001) / Math.max(v, 0.0001))
          : met.elo ? Math.max(6, 100 * (v - min + 40) / Math.max(1, max - min + 40))
          : Math.max(4, 100 * v / (max || 1));
        var vs = met.money ? C.money(v) : met.ctx ? fmtCtx(v) : fmtNum(met.pct ? v * 100 : v, met.d);
        var unit = met.money ? '每百万字' : met.pct ? '%' : met.elo ? '对战分' : (met.u || '');
        var title = m.releaseName || m.shortName || m.name;
        var tier = allTiers ? effortName(m) : '';
        // 前三名加 pod-N 标记，由「殿堂感」效果插件（若启用）决定外观；未启用时无任何变化
        var pod = (i < 3) ? ' pod pod-' + (i + 1) : '';
        return '<button class="row' + pod + (isFav(key) ? ' fav' : '') + '" data-i="' + i + '">' + (isFav(key) ? '<i class="gdot"></i>' : '') + seal(i + 1) +
          '<div class="mid"><div class="nm">' + logo(m.creatorName) + '<span class="nt">' + esc(title) + '</span></div>' +
          '<div class="sub">' + esc(m.creatorName || '') + (flagImg(m.creatorName) ? ' ' + flagImg(m.creatorName) : '') + (tier ? ' · ' + esc(tier) : '') + (F.isOpen(m) ? ' · 开源' : '') + '</div>' +
          '<div class="bar-track"><div class="bar" style="width:' + w1.toFixed(1) + '%"></div></div></div>' +
          '<div class="val">' + vs + (unit ? '<small>' + unit + '</small>' : '') + '</div></button>';
      }).join('') + '</div>';
    }
    if (rows.length > shown.length) html += '<div class="morewrap"><button class="btn sm" id="moreRank">再看 ' + Math.min(40, rows.length - shown.length) + ' 个</button></div>';
    html += '<p class="foot">共 ' + rows.length + ' 个模型 · 长按可加入对比 · 数据来自 <a href="#" id="aal">Artificial Analysis</a></p>';
    page.innerHTML = html;
    subMod.bindSeg('.seg', 'data-rm', 'rankMode');
    centerRankSeg();

    $('#fBtn').onclick = function () { aaFilterDlg(); };
    $('#q').addEventListener('input', debounce(function (e) { st.q = e.target.value; var pos = e.target.selectionStart; render(); var q = $('#q'); if (q) { q.focus(); q.setSelectionRange(pos, pos); } }, 250));
    var clrQ = page.querySelector('[data-clr="q"]'); if (clrQ) clrQ.onclick = function () { st.q = ''; render(); };
    if ($('#cmpFav')) $('#cmpFav').onclick = function () {
      cmpKeys = [];
      rows.slice(0, CMP_MAX).forEach(function (m) { var k = m.releaseName || m.name; if (cmpKeys.indexOf(k) < 0) cmpKeys.push(k); });
      renderCmpBar(); cmpSheet();
    };
    $('#aal').onclick = function (e) { e.preventDefault(); w.Native.openUrl('https://artificialanalysis.ai/'); };
    if ($('#moreRank')) $('#moreRank').onclick = function () { st.rankLimit += 40; render(); };
    if ($('#clrFil')) $('#clrFil').onclick = function () { st.q = ''; st.creator = ''; st.favOnly = false; st.scope = 'all'; st.rankLimit = 60; render(); };
    var lst = page.querySelector('.list');
    if (lst) {
      lst.addEventListener('click', function (e) { var b = e.target.closest('[data-i]'); if (b) modelSheet(shown[+b.getAttribute('data-i')]); });
      bindLongPress(lst, function (i) { return shown[i]; });
    }
  };

  // ================= 价格 =================
  var PROV_NAMES = { opencode: 'OpenCode Zen', 'opencode-go': 'OpenCode Go', commandcode: 'Command Code' };
  function provName(p) { return PROV_NAMES[p.id] || p.name; }
  /**
   * 单个平台报价详情：主信息（混合价 + 输入 / 输出）置顶，
   * 缓存价、超长上下文分档、上下文窗口、月费参考收进「更多规格」，最后才是单次任务换算。
   */
  function priceSheet(p, m) {
    var ratio = C.settings.blend, e = C.settings.est;
    var b = N.blended(m.i, m.o, ratio);
    var cost = e.inM * m.i + e.outM * (m.o || 0);
    var more = [];
    if (m.cr != null) more.push('<div class="kv"><span>缓存读取</span><span>' + C.money(m.cr) + '</span></div>');
    if (m.cw != null) more.push('<div class="kv"><span>缓存写入</span><span>' + C.money(m.cw) + '</span></div>');
    if (m.hi) more.push('<div class="kv"><span>超 ' + fmtCtx(m.hi.at) + ' 上下文</span><span>' + C.money(m.hi.i) + ' / ' + C.money(m.hi.o) + '</span></div>');
    more.push('<div class="kv"><span>上下文 / 最大输出</span><span>' + fmtCtx(m.ctx) + ' / ' + fmtCtx(m.mo) + '</span></div>');
    more.push('<div class="kv"><span>发布日期</span><span>' + esc(m.rd || '未标注') + '</span></div>');
    more.push('<div class="kv"><span>能力</span><span>' + [m.rs ? '推理' : '', m.tc ? '工具调用' : '', m.ow ? '开源权重' : '', m.im ? '可读图' : ''].filter(Boolean).join(' · ') + '</span></div>');
    more.push('<div class="kv"><span>月费参考（' + e.inM + 'M 入 + ' + e.outM + 'M 出）</span><span>' + C.money(cost) + '</span></div>');
    openSheet('<h2>' + esc(m.n) + '</h2><p class="mut" style="margin:-4px 0 10px;font-size:12.5px">' + esc(provName(p)) + ' · ' + esc(m.id) + '</p>' +
      '<div class="prc-main"><b>' + C.money(b) + '</b><small>混合价（' + ratio + ':1 输入输出）</small></div>' +
      '<div class="kv"><span>输入价</span><span>' + C.money(m.i) + ' / 百万 tokens</span></div>' +
      '<div class="kv"><span>输出价</span><span>' + C.money(m.o) + ' / 百万 tokens</span></div>' +
      (more.length ? '<button class="more-tog" id="specTog" aria-expanded="false">更多规格<span class="arr">›</span></button><div id="specBox" hidden>' + more.join('') + '</div>' : '') +
      (w.Insights ? w.Insights.costSimHtml(m.i, m.o, 'code') : '') +
      '<div class="btns"><button class="btn main" id="goCmp">跨平台比价</button><button class="btn" id="cl">关闭</button></div>', function (sheetEl) {
      if (w.Chat) w.Chat.offerModel(sheetEl,m.n,closeSheet);
      if (w.Insights) w.Insights.bindCostSim(sheetEl, m.i, m.o);
      var tg = sheetEl.querySelector('#specTog'), bx = sheetEl.querySelector('#specBox');
      if (tg && bx) tg.onclick = function () { var open = bx.hidden; bx.hidden = !open; tg.classList.toggle('on', open); tg.setAttribute('aria-expanded', open ? 'true' : 'false'); };
      $('#goCmp').onclick = function () { st.rankMode = 'price'; st.priceMode = 'cmp'; st.cmpQ = m.n; st.rankLimit = 50; closeSheet(); render(); };
      $('#cl').onclick = closeSheet;
    });
  }
  function providerPicker() {
    var d = C.sources.prices.data, ids = Object.keys(d.providers).sort(function (a, b) { return d.providers[b].models.length - d.providers[a].models.length; });
    openSheet('<h2>选择平台</h2><input class="search" id="pp" placeholder="搜索平台" style="width:100%;margin-bottom:8px"><div id="pl"></div><div class="btns"><button class="btn" id="cl">完成</button></div>', function () {
      function draw() {
        var q = $('#pp').value.toLowerCase();
        $('#pl').innerHTML = ids.filter(function (id) { return !q || (d.providers[id].name + id).toLowerCase().indexOf(q) >= 0; }).slice(0, 60).map(function (id) {
          var on = C.settings.pinned.indexOf(id) >= 0;
          return '<div class="kv"><button data-v="' + id + '" style="text-align:left;flex:1">' + esc(provName(d.providers[id])) + ' <span class="mut" style="font-size:12px">' + d.providers[id].models.length + ' 个</span></button>' +
            '<button class="btn sm" data-t="' + id + '">' + (on ? '取消置顶' : '置顶') + '</button></div>';
        }).join('');
      }
      draw(); $('#pp').oninput = draw;
      $('#pl').onclick = function (e) {
        var t = e.target.getAttribute('data-t'), v = e.target.getAttribute('data-v');
        if (t) { var i = C.settings.pinned.indexOf(t); if (i >= 0) C.settings.pinned.splice(i, 1); else C.settings.pinned.push(t); C.saveSettings(); draw(); }
        if (v) { st.provider = v; st.pq = ''; st.rankLimit = 60; closeSheet(); render(); }
      };
      $('#cl').onclick = function () { closeSheet(); render(); };
    });
  }

  function guessVendor(name, fallback) {
    var s = String(name || fallback || '').toLowerCase();
    if (/deepseek/.test(s)) return 'DeepSeek';
    if (/claude|anthropic/.test(s)) return 'Anthropic';
    if (/gpt|openai|\bo[134]-|\bo3\b/.test(s)) return 'OpenAI';
    if (/gemini|gemma|google/.test(s)) return 'Google';
    if (/qwen|alibaba|tongyi|dashscope/.test(s)) return 'Alibaba';
    if (/kimi|moonshot/.test(s)) return 'Kimi';
    if (/glm|zhipu|\bz\.ai\b|zai/.test(s)) return 'Z AI';
    if (/minimax/.test(s)) return 'MiniMax';
    if (/doubao|seed|bytedance|volces|ark/.test(s)) return 'ByteDance Seed';
    if (/hunyuan|tencent/.test(s)) return 'Tencent';
    if (/ernie|baidu/.test(s)) return 'Baidu';
    if (/mistral|mixtral|codestral/.test(s)) return 'Mistral';
    if (/llama|meta/.test(s)) return 'Meta';
    if (/grok|xai|spacexai/.test(s)) return 'SpaceXAI';
    if (/step/.test(s)) return 'StepFun';
    if (/xiaomi|mimo/.test(s)) return 'Xiaomi';
    if (/nova|aws|amazon|bedrock/.test(s)) return 'Amazon';
    if (/azure|microsoft|phi/.test(s)) return 'Microsoft';
    if (/nvidia|nemotron/.test(s)) return 'NVIDIA';
    if (/cohere|command/.test(s)) return 'Cohere';
    if (/perplexity|sonar/.test(s)) return 'Perplexity';
    return fallback || name || '';
  }

  VIEWS.price = function () {
    var pmSeg = subMod.segHtml([['prov', '按平台'], ['cmp', '比价'], ['plans', '套餐'], ['calc', '算费用']], st.priceMode, 'data-pm').replace('class="seg-wrap', 'class="seg-wrap pm');
    var rkTabs = st.rankSeg || '';
    var headerHtml = function (searchHtml, extraHtml) {
      return '<div class="rk-search">' + searchHtml + '</div>' + rkTabs + pmSeg + (extraHtml || '');
    };
    if (st.priceMode === 'cmp') return subMod.viewPriceCompare({ rkTabs: rkTabs, pmSeg: pmSeg, header: headerHtml, guessVendor: guessVendor });
    if (st.priceMode === 'plans') return subMod.viewPlans({ rkTabs: rkTabs, pmSeg: pmSeg, header: headerHtml, guessVendor: guessVendor });
    if (st.priceMode === 'value') { st.priceMode = 'prov'; }
    if (st.priceMode === 'calc') return subMod.viewCalc({ rkTabs: rkTabs, pmSeg: pmSeg, header: headerHtml, guessVendor: guessVendor });
    var d = C.sources.prices.data;
    if (!d) { page.innerHTML = headerHtml(searchBox('pq', st.pq, '搜索模型') + '<button class="rk-fbtn" id="morep">' + icoSteer() + '平台</button>') + empty('正在获取价格', ''); subMod.bindSeg('.seg-wrap.pm .seg', 'data-pm', 'priceMode'); return; }
    var pins = C.settings.pinned.filter(function (id) { return d.providers[id]; });
    if (!st.provider || !d.providers[st.provider]) st.provider = pins[0] || Object.keys(d.providers)[0];
    var p = d.providers[st.provider];
    var ratio = C.settings.blend;
    var nFree = 0;
    var rows = p.models.filter(function (m) {
      if (m.i || m.o) return true;
      nFree++; return false;
    });
    if (st.pq) { var q = st.pq.toLowerCase(); rows = rows.filter(function (m) { return (m.n + ' ' + m.id).toLowerCase().indexOf(q) >= 0; }); }
    rows.sort(function (a, b) {
      var ba = N.blended(a.i, a.o, ratio), bb = N.blended(b.i, b.o, ratio);
      return (ba == null ? 1e9 : ba) - (bb == null ? 1e9 : bb) || String(b.rd || '').localeCompare(String(a.rd || ''));
    });
    var pShown = rows.slice(0, st.rankLimit || 60);
    var maxB = 0, minB = Infinity;
    pShown.forEach(function (m) {
      var b = N.blended(m.i, m.o, ratio);
      if (b > 0) { if (b > maxB) maxB = b; if (b < minB) minB = b; }
    });

    var html = headerHtml(
      searchBox('pq', st.pq, '搜索 ' + provName(p)) + '<button class="rk-fbtn' + (pins.indexOf(st.provider) < 0 ? ' on' : '') + '" id="morep">' + icoSteer() + '平台' + (pins.indexOf(st.provider) < 0 ? '<i class="rk-fdot"></i>' : '') + '</button>',
      '<div class="hint"><span>' + esc(provName(p)) + ' · ' + rows.length + ' 款 · 每百万 tokens</span>' +
      '<span>' + (nFree ? '另 ' + nFree + ' 款免费/套餐' : (C.settings.currency === 'CNY' ? 'CNY · 汇率 ' + C.fxRate().toFixed(2) : 'USD · 混合 ' + ratio + ':1')) + '</span></div>'
    );

    html += pShown.length ? '<div class="list">' + pShown.map(function (m, i) {
      var b = N.blended(m.i, m.o, ratio);
      var pct = b > 0 && minB < Infinity ? Math.max(8, 100 * minB / b) : 100;
      var vnd = guessVendor(m.n + ' ' + m.id, provName(p));
      return '<button class="row" data-i="' + i + '">' + seal(i + 1) +
        '<div class="mid"><div class="nm">' + logo(vnd) + '<span class="nt">' + esc(m.n) + '</span></div>' +
        '<div class="sub">入 ' + C.money(m.i) + ' · 出 ' + C.money(m.o) + ' · ' + fmtCtx(m.ctx) + '</div>' +
        '<div class="bar-track"><div class="bar" style="width:' + pct.toFixed(1) + '%"></div></div></div>' +
        '<div class="val">' + C.money(b) + '<small>混合价</small></div></button>';
    }).join('') + '</div>' : '<div class="empty"><b>没有符合的模型</b>' + (nFree ? '<p>这个平台有 ' + nFree + ' 款免费 / 订阅套餐款，不按 token 计费，所以没列出来。</p>' : '') + '<div class="btns"><button class="btn sm" id="clrFp">清除搜索</button></div></div>';
    if (rows.length > pShown.length) html += '<div class="morewrap"><button class="btn sm" id="morePrice">再看 ' + Math.min(40, rows.length - pShown.length) + ' 款</button></div>';
    html += '<p class="foot">当前平台：' + esc(provName(p)) + ' · <button class="linkbtn" id="pickProvFoot">切换平台</button></p>';
    page.innerHTML = html;
    subMod.bindSeg('.seg-wrap.pm .seg', 'data-pm', 'priceMode');

    $('#morep').onclick = providerPicker;
    if ($('#pickProvFoot')) $('#pickProvFoot').onclick = providerPicker;
    $('#pq').addEventListener('input', debounce(function (e) { st.pq = e.target.value; st.rankLimit = 60; var pos = e.target.selectionStart; render(); var q = $('#pq'); if (q) { q.focus(); q.setSelectionRange(pos, pos); } }, 250));
    var clrPq = page.querySelector('[data-clr="pq"]'); if (clrPq) clrPq.onclick = function () { st.pq = ''; st.rankLimit = 60; render(); };
    if ($('#morePrice')) $('#morePrice').onclick = function () { st.rankLimit += 40; render(); };
    if ($('#clrFp')) $('#clrFp').onclick = function () { st.pq = ''; st.rankLimit = 60; render(); };
    var lst = page.querySelector('.list'); if (lst) lst.addEventListener('click', function (e) { var b = e.target.closest('[data-i]'); if (b) priceSheet(p, pShown[+b.getAttribute('data-i')]); });
  };

  // ================= 性价比（并入价格页的「性价比」子页） =================
  // ---------- 注册子视图与额度/更多/赞赏页并启动 ----------
  subMod = w.registerSubViews({ page: page, st: st, toast: toast, openSheet: openSheet, closeSheet: closeSheet, confirmSheet: confirmSheet, render: render, debounce: debounce, modelSheet: modelSheet, openDlg: openDlg, closeDlg: closeDlg });
  moreMod = w.registerMoreViews({ page: page, toast: toast, openSheet: openSheet, closeSheet: closeSheet, confirmSheet: confirmSheet, render: render, go: go, openDlg: openDlg, closeDlg: closeDlg, pickDlg: pickDlg });
  VIEWS.mine = moreMod.mine; VIEWS.misc = moreMod.misc;
  // ---------- 「手机」入口（网页层手机 agent） ----------
  // 不改 views-more.js：在这里给「我的」页的「常用」列表追加一行，模块没加载也只提示。
   VIEWS.setting = moreMod.setting; VIEWS.update = moreMod.update; VIEWS.aasrc = moreMod.aasrc; VIEWS.storage = moreMod.storage; VIEWS.thanks = moreMod.thanks;
  if (w.registerWorkshopView) {
    var workshopUI={toast:toast,openSheet:openSheet,closeSheet:closeSheet,confirmSheet:confirmSheet,go:go};
    wsMod=w.registerWorkshopView(Object.assign({page:page,render:render},workshopUI));
    VIEWS.workshop=wsMod.view;
    w.Workshop.inChat=function(host,insert) {
      var view=w.registerWorkshopView(Object.assign({page:host,insert:insert,render:function(){
        if(host.isConnected)view.view();
      }},workshopUI));
      view.view();
    };
  }
  if (w.Game) VIEWS.game = w.Game.registerView({ page: page, toast: toast, render: render, go: go }).view;
  if (w.News) VIEWS.news = w.News.registerView({ page: page, st: st, toast: toast, openSheet: openSheet, closeSheet: closeSheet, confirmSheet: confirmSheet, render: render, debounce: debounce, go: go });
  if (w.CnBench && w.CnBench.registerView) VIEWS.cn = w.CnBench.registerView({ page: page, st: st, toast: toast, render: render, debounce: debounce, openSheet: openSheet, closeSheet: closeSheet, openDlg: openDlg, closeDlg: closeDlg, bindSeg: subMod.bindSeg });
  if (w.Arena) w.Arena.registerView({ page: page, st: st, render: render, debounce: debounce, bindSeg: subMod.bindSeg, isFav: isFav, toggleFav: toggleFav, findPrice: findPrice, toast: toast, openSheet: openSheet, closeSheet: closeSheet, openDlg: openDlg, closeDlg: closeDlg });
  if (w.Scenario) VIEWS.scen = w.Scenario.registerView({ page: page, toast: toast, render: render, openSheet: openSheet, closeSheet: closeSheet }).view;
  if (w.TokenCalc) {
    VIEWS.token = w.TokenCalc.registerView({ page: page, st: st, toast: toast, openSheet: openSheet, closeSheet: closeSheet, render: render, debounce: debounce, pickDlg: pickDlg, setCalcMode: subMod.setCalcMode });
    subMod.setTokenView(VIEWS.token);
  }

  applyTheme();
  go('rank');
  w.__updateOpen();
  setTimeout(function () { C.refreshAll(false); }, 400);
})(window);
