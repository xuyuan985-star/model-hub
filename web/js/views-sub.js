/* views-sub.js — 新增子视图：供应商速度/生图/视频榜、同模型比价、订阅套餐、预算选型向导。ES2019。 */
(function (w) {
  'use strict';
  var C = w.Core, K = w.Calc, P = w.Plans, esc = C.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };

  function fmtNum(v, d) { return v == null ? '—' : (+v).toFixed(d == null ? 1 : d); }
  function fmtCtx(n) { return !n ? '—' : n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + 'M' : Math.round(n / 1000) + 'K'; }
  function seal(n) { return '<span class="seal' + (n <= 3 ? ' top' : '') + '">' + n + '</span>'; }
  function logo(name, cls) {
    var f = w.LOGOS && w.LOGOS[name];
    if (!f) return '<i class="lg ph' + (cls ? ' ' + cls : '') + '">' + esc((name || '?').slice(0, 1)) + '</i>';
    return '<i class="lg' + (cls ? ' ' + cls : '') + '"><img src="assets/logos/' + f + '" alt="" loading="lazy"></i>';
  }
  function searchBox(id, val, ph) {
    return '<div class="sbox"><input class="search" id="' + id + '" placeholder="' + esc(ph) + '" value="' + esc(val || '') + '">' +
      (val ? '<button class="sclr" data-clr="' + id + '" aria-label="清空">×</button>' : '') + '</div>';
  }
  function bindClr(page, id, key, render, resetLimit) {
    var b = page.querySelector('[data-clr="' + id + '"]');
    if (b) b.onclick = function () { resetLimit(); key(); render(); };
  }
  function segHtml(items, cur, attr) {
    return '<div class="seg-wrap' + (items.length >= 5 ? ' five' : '') + '"><div class="seg">' + items.map(function (it) {
      return '<button class="' + (it[0] === cur ? 'on' : '') + '" ' + attr + '="' + it[0] + '">' + esc(it[1]) + '</button>';
    }).join('') + '</div></div>';
  }

  var cmpIndexCache = { ver: -1, blend: -1, list: [] };
  function getCmpIndex() {
    var s = C.sources.prices;
    if (!s || !s.data) return [];
    if (cmpIndexCache.ver !== s.version || cmpIndexCache.blend !== C.settings.blend) {
      cmpIndexCache.list = K.buildCompareIndex(s.data, C.settings.pinned);
      cmpIndexCache.ver = s.version;
      cmpIndexCache.blend = C.settings.blend;
    }
    return cmpIndexCache.list;
  }

  /** 弹层里的报价排序：按量付费的按混合价从低到高在前，0 元的套餐 / 免费档统一沉到最后（不混进比价）。 */
  function cmpOffers(g) {
    var paid = g.offers.filter(function (o) { return o.b > 0; });
    var free = g.offers.filter(function (o) { return !(o.b > 0); });
    return paid.concat(free);
  }

  w.registerSubViews = function (A) {
    var page = A.page, st = A.st, toast = A.toast, openSheet = A.openSheet, closeSheet = A.closeSheet;
    var confirmSheet = A.confirmSheet, render = A.render, debounce = A.debounce, modelSheet = A.modelSheet;
    var openDlg = A.openDlg, closeDlg = A.closeDlg;
    // ---------- 子页面衔接（t43）：换榜 / 加载态→数据态 才给列表项开 stagger ----------
    var lastSub = '', lastSubKind = '';
    function subNav(kind) {
      var key = (st.rankMode || '') + '|' + (st.priceMode || '');
      var nav = key !== lastSub || (kind === 'data' && lastSubKind === 'load');
      lastSub = key; lastSubKind = kind;
      return nav ? ' sp-nav' : '';
    }
    /** 局部重绘（算费用结果区）不再重播入场 */
    function disarmNav() { var r = page.querySelector('.sp'); if (r) r.classList.remove('sp-nav'); }

    /**
     * 子榜的筛选面板（t11 权重布局）：地区 / 排序从页面头部收进这一个 wide 弹窗。
     * 原来这两排胶囊直接摊在头部，占掉首屏约 104px；现在头部只留「搜索 + 筛选钮 + 主分段」。
     * 点一下立即生效并重画面板（面板不关，方便连选）。
     */
    function subFilterDlg(kind) {
      var F = w.Filters;
      var isProv = kind === 'prov';
      var sc = isProv ? (st.provScope || 'all') : (st.mediaScope || 'all');
      var pSort = st.provSort || 'speed';
      var html = '<h3>筛选</h3>' +
        '<p class="dgrp">地区</p><div class="dgrid">' + F.SCOPES.map(function (s) {
          return '<button class="chip' + (s[0] === sc ? ' on' : '') + '" data-scp="' + s[0] + '">' + s[1] + '</button>';
        }).join('') + '</div>' +
        (isProv ? '<p class="dgrp">排序</p><div class="dgrid">' + [['speed', '最快吐字'], ['ttft', '最低首字延迟'], ['price', '最省钱']].map(function (x) {
          return '<button class="chip' + (pSort === x[0] ? ' on' : '') + '" data-ps="' + x[0] + '">' + x[1] + '</button>';
        }).join('') + '</div>' : '') +
        '<div class="dbtns"><button class="btn" id="fClr">清除筛选</button><button class="btn main" id="fCl">完成</button></div>';
      openDlg(html, function (d) {
        function repaint() { closeDlg(); subFilterDlg(kind); }
        d.onclick = function (e) {
          var x;
          if ((x = e.target.closest('[data-scp]'))) {
            if (isProv) st.provScope = x.getAttribute('data-scp'); else st.mediaScope = x.getAttribute('data-scp');
            st.rankLimit = 60; render(); repaint(); return;
          }
          if ((x = e.target.closest('[data-ps]'))) { st.provSort = x.getAttribute('data-ps'); st.rankLimit = 60; render(); repaint(); return; }
          if (e.target.id === 'fClr') {
            if (isProv) { st.provScope = 'all'; st.provSort = 'speed'; st.provQ = ''; }
            else { st.mediaScope = 'all'; st.mediaQ = ''; }
            st.rankLimit = 60; render(); repaint(); return;
          }
          if (e.target.id === 'fCl') closeDlg();
        };
      }, 'wide sp');
    }
    /** 筛选按钮：有生效条件时高亮并带小红点（与大语言榜 / 智能体榜同一套交互） */
    function fBtn(kind) {
      var n = 0;
      if (kind === 'prov') {
        if ((st.provScope || 'all') !== 'all') n++;
        if ((st.provSort || 'speed') !== 'speed') n++;
      } else if ((st.mediaScope || 'all') !== 'all') n++;
      return '<button class="rk-fbtn' + (n ? ' on' : '') + '" id="fBtn">' +
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none"><path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10" cy="17" r="2"/></svg>' +
        '筛选' + (n ? '<i class="rk-fdot"></i>' : '') + '</button>';
    }

    function bindSeg(sel, attr, key, onPick) {
      var el = page.querySelector(sel);
      if (el) el.addEventListener('click', function (e) {
        var b = e.target.closest('[' + attr + ']'); if (!b) return;
        st[key] = b.getAttribute(attr);
        st.rankLimit = 60;
        if (onPick) onPick(st[key]);
        render();
      });
    }

    // ---------- 1) 榜单子视图：供应商速度榜 ----------
    function viewProviders(topSeg) {
      var s = C.sources.aa_providers;
      if (!s.data && !s.refreshing && !s.error) C.refresh('aa_providers', false);
      if (!s.data) {
        page.innerHTML = '<div class="sp' + subNav('load') + '"><div class="rk-tabs">' + topSeg + '</div>' + (s.error
          ? '<div class="empty"><i class="sp-ico">!</i><b>获取失败</b><p>' + esc(s.error.message) + '</p><div class="btns"><button class="btn main sm" id="retryP">重试</button></div></div>'
          : '<div class="empty"><div class="sp-load"><i></i><i></i><i></i></div><b>正在获取供应商速度榜…</b><p>拉取各家 API 托管商的实测吐字速度、首字延迟与报价。</p></div>') + '</div>';
        if ($('#retryP')) $('#retryP').onclick = function () { C.refresh('aa_providers', true); render(); };
        bindSeg('.seg', 'data-rm', 'rankMode');
        return;
      }
      var pSort = st.provSort || 'speed';
      var sc = st.provScope || 'all';
      var rows = s.data.rows.filter(function (r) { return w.Filters.scopeOk(r, sc); });
      if (pSort === 'speed') rows = rows.filter(function (r) { return r.speed > 0; }).sort(function (a, b) { return b.speed - a.speed; });
      else if (pSort === 'ttft') rows = rows.filter(function (r) { return r.ttft > 0; }).sort(function (a, b) { return a.ttft - b.ttft; });
      else rows = rows.filter(function (r) { return r.pBlend > 0; }).sort(function (a, b) { return a.pBlend - b.pBlend; });
      if (st.provQ) {
        var q = st.provQ.toLowerCase();
        rows = rows.filter(function (r) { return (r.model + ' ' + r.host + ' ' + r.creator).toLowerCase().indexOf(q) >= 0; });
      }
      var shown = rows.slice(0, st.rankLimit || 60);
      var maxV = shown.length ? Math.max.apply(null, shown.map(function (r) { return pSort === 'speed' ? r.speed : pSort === 'ttft' ? r.ttft : r.pBlend; })) : 1;
      var minV = shown.length ? Math.min.apply(null, shown.map(function (r) { return pSort === 'speed' ? r.speed : pSort === 'ttft' ? r.ttft : r.pBlend; })) : 1;

      var html = '<div class="sp' + subNav('data') + '">' +
        '<div class="rk-search">' + searchBox('provQ', st.provQ, '搜模型或托管商（如 DeepSeek、Groq）') + fBtn('prov') + '</div>' +
        '<div class="rk-tabs">' + topSeg + '</div>' +
        '<div class="hint"><span>' + rows.length + ' 个托管节点</span><span>按模型搜可比各家速度</span></div>';
      html += shown.length ? '<div class="list">' + shown.map(function (r, i) {
        var val = pSort === 'speed' ? fmtNum(r.speed, 0) : pSort === 'ttft' ? fmtNum(r.ttft, 2) : C.money(r.pBlend);
        var unit = pSort === 'speed' ? '字/秒' : pSort === 'ttft' ? '秒' : '混合价';
        var pct = pSort === 'speed' ? Math.max(5, 100 * r.speed / (maxV || 1)) : Math.max(6, 100 * (minV || 0.01) / Math.max(pSort === 'ttft' ? r.ttft : r.pBlend, 0.01));
        return '<button class="row" data-pi="' + i + '">' + seal(i + 1) +
          '<div class="mid"><div class="nm">' + logo(r.creator || r.host) + '<span class="nt">' + esc(r.model) + '</span></div>' +
          '<div class="sub">' + esc(r.host) + (r.pBlend != null ? ' · ' + C.money(r.pBlend) : '') + (r.ttft != null ? ' · 首字 ' + fmtNum(r.ttft, 1) + 's' : '') + '</div>' +
          '<div class="bar-track"><div class="bar" style="width:' + pct.toFixed(1) + '%"></div></div></div>' +
          '<div class="val">' + val + '<small>' + unit + '</small></div></button>';
      }).join('') + '</div>' : '<div class="empty"><i class="sp-ico">?</i><b>没有匹配的节点</b><p>换个地区或排序，或清掉搜索词。</p></div>';
      if (rows.length > shown.length) html += '<div class="morewrap"><button class="btn sm" id="moreP">再看 ' + Math.min(40, rows.length - shown.length) + ' 条</button></div>';
      html += '</div>';

      page.innerHTML = html;
      bindSeg('.seg', 'data-rm', 'rankMode');
      $('#fBtn').onclick = function () { subFilterDlg('prov'); };
      $('#provQ').addEventListener('input', debounce(function (e) { st.provQ = e.target.value; st.rankLimit = 60; var pos = e.target.selectionStart; render(); var q = $('#provQ'); if (q) { q.focus(); q.setSelectionRange(pos, pos); } }, 250));
      bindClr(page, 'provQ', function () { st.provQ = ''; }, render, function () { st.rankLimit = 60; });
      if ($('#moreP')) $('#moreP').onclick = function () { st.rankLimit += 40; render(); };
      var lst = page.querySelector('.list');
      if (lst) lst.addEventListener('click', function (e) {
        var b = e.target.closest('[data-pi]'); if (!b) return;
        var r = shown[+b.getAttribute('data-pi')];
        openSheet('<div class="sp sp-sheet"><h2>' + esc(r.model) + '</h2><p class="sp-sub">托管商：' + esc(r.host) + (r.creator ? ' · 原厂 ' + esc(r.creator) : '') + '</p>' +
          '<div class="kv"><span>吐字速度</span><span>' + (r.speed != null ? fmtNum(r.speed, 1) + ' 字/秒' : '—') + '</span></div>' +
          '<div class="kv"><span>首字延迟</span><span>' + (r.ttft != null ? fmtNum(r.ttft, 2) + ' 秒' : '—') + '</span></div>' +
          '<div class="kv"><span>输入 / 输出（每百万字）</span><span>' + C.money(r.pIn) + ' / ' + C.money(r.pOut) + '</span></div>' +
          '<div class="kv"><span>上下文窗口</span><span>' + fmtCtx(r.ctx) + '</span></div>' +
          (r.ii != null ? '<div class="kv"><span>原模型智能指数</span><span>' + fmtNum(r.ii, 1) + '</span></div>' : '') +
          '<div class="btns"><button class="btn main" id="sameM">同模型换别家比速</button><button class="btn" id="cl">关闭</button></div></div>', function () {
          $('#sameM').onclick = function () { st.provQ = r.model.replace(/\([^)]*\)/g, '').trim(); closeSheet(); render(); };
          $('#cl').onclick = closeSheet;
        });
      });
    }

    function curScope() { return st.mediaScope || 'all'; }

    // ---------- 2) 榜单子视图：生图 / 视频多模态榜 ----------
    function viewMedia(topSeg, kind) {
      var sid = 'aa_' + kind, s = C.sources[sid];
      if (!s.data && !s.refreshing && !s.error) C.refresh(sid, false);
      if (!s.data) {
        page.innerHTML = '<div class="sp' + subNav('load') + '"><div class="rk-tabs">' + topSeg + '</div>' + (s.error
          ? '<div class="empty"><i class="sp-ico">!</i><b>获取失败</b><p>' + esc(s.error.message) + '</p><div class="btns"><button class="btn main sm" id="retryM">重试</button></div></div>'
          : '<div class="empty"><div class="sp-load"><i></i><i></i><i></i></div><b>正在获取' + (kind === 't2i' ? '生图' : '视频') + '榜…</b></div>') + '</div>';
        if ($('#retryM')) $('#retryM').onclick = function () { C.refresh(sid, true); render(); };
        bindSeg('.seg', 'data-rm', 'rankMode');
        return;
      }
      var mediaSc = curScope();
      var rows = s.data.rows.filter(function (r) { return w.Filters.scopeOk(r, mediaSc); });
      if (st.mediaQ) {
        var q = st.mediaQ.toLowerCase();
        rows = rows.filter(function (r) { return (r.name + ' ' + r.creator).toLowerCase().indexOf(q) >= 0; });
      }
      var shown = rows.slice(0, st.rankLimit || 60);
      var maxE = rows.length ? rows[0].elo : 1300, minE = rows.length ? Math.max(800, rows[rows.length - 1].elo - 40) : 900;
      var html = '<div class="sp' + subNav('data') + '">' +
        '<div class="rk-search">' + searchBox('mediaQ', st.mediaQ, '搜索' + (kind === 't2i' ? '生图' : '视频') + '模型或厂商') + fBtn(kind) + '</div>' +
        '<div class="rk-tabs">' + topSeg + '</div>' +
        '<div class="hint"><span>Artificial Analysis ' + (kind === 't2i' ? '文生图 Elo' : '文生视频 Elo') + ' · ' + rows.length + ' 款</span><span>' + (s.data.source === 'api' ? '官方接口' : '公开榜') + '</span></div>';
      html += shown.length ? '<div class="list">' + shown.map(function (r, i) {
        var pct = Math.max(6, 100 * (r.elo - minE) / Math.max(1, maxE - minE));
        return '<button class="row" data-mi="' + i + '">' + seal(i + 1) +
          '<div class="mid"><div class="nm">' + logo(r.creator) + '<span class="nt">' + esc(r.name) + '</span></div>' +
          '<div class="sub">' + [r.creator, r.price != null ? C.money(r.price) + r.priceUnit : '', r.ow ? '开源' : '', r.rd || ''].filter(Boolean).map(esc).join(' · ') + '</div>' +
          '<div class="bar-track"><div class="bar" style="width:' + pct.toFixed(1) + '%"></div></div></div>' +
          '<div class="val">' + r.elo + '<small>Elo</small></div></button>';
      }).join('') + '</div>' : '<div class="empty"><i class="sp-ico">?</i><b>没有符合的模型</b><p>换个地区，或清掉搜索词。</p></div>';
      if (rows.length > shown.length) html += '<div class="morewrap"><button class="btn sm" id="moreM">再看 ' + Math.min(40, rows.length - shown.length) + ' 款</button></div>';
      html += '</div>';

      page.innerHTML = html;
      bindSeg('.seg', 'data-rm', 'rankMode');
      $('#fBtn').onclick = function () { subFilterDlg(kind); };
      $('#mediaQ').addEventListener('input', debounce(function (e) { st.mediaQ = e.target.value; st.rankLimit = 60; var pos = e.target.selectionStart; render(); var q = $('#mediaQ'); if (q) { q.focus(); q.setSelectionRange(pos, pos); } }, 250));
      bindClr(page, 'mediaQ', function () { st.mediaQ = ''; }, render, function () { st.rankLimit = 60; });
      if ($('#moreM')) $('#moreM').onclick = function () { st.rankLimit += 40; render(); };
      var lst = page.querySelector('.list');
      if (lst) lst.addEventListener('click', function (e) {
        var b = e.target.closest('[data-mi]'); if (!b) return;
        var r = shown[+b.getAttribute('data-mi')];
        openSheet('<div class="sp sp-sheet"><h2 class="h2lg">' + logo(r.creator, 'lg2') + '<span>' + esc(r.name) + '</span></h2>' +
          '<div class="kv"><span>Arena Elo</span><span>' + r.elo + '</span></div>' +
          '<div class="kv"><span>厂商</span><span>' + esc(r.creator || '—') + '</span></div>' +
          '<div class="kv"><span>参考价</span><span>' + (r.price != null ? C.money(r.price) + r.priceUnit : '—') + '</span></div>' +
          '<div class="kv"><span>发布日期</span><span>' + esc(r.rd || '—') + '</span></div>' +
          (r.appearances ? '<div class="kv"><span>盲测投票数</span><span>' + r.appearances + '</span></div>' : '') +
          '<div class="btns"><button class="btn" id="cl">关闭</button></div></div>', function () { $('#cl').onclick = closeSheet; });
      });
    }

    // ---------- 3) 价格子视图：按模型跨平台比价 ----------
    function icoSteer() {
      return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none"><path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10" cy="17" r="2"/></svg>';
    }

    function cmpFilterDlg() {
      var sort = st.cmpSort || 'hot', pinOnly = !!st.cmpPinOnly;
      var html = '<h3>比价筛选</h3>' +
        '<p class="dgrp">排序方式</p><div class="dgrid">' +
        [['hot', '热门平台优先'], ['cheap', '最低混合价'], ['save', '差价省钱比例']].map(function (x) {
          return '<button class="chip' + (sort === x[0] ? ' on' : '') + '" data-cs="' + x[0] + '">' + x[1] + '</button>';
        }).join('') + '</div>' +
        '<p class="dgrp">平台范围</p><div class="dgrid">' +
        '<button class="chip' + (!pinOnly ? ' on' : '') + '" data-cp="0">全部在售平台</button>' +
        '<button class="chip' + (pinOnly ? ' on' : '') + '" data-cp="1">仅看含常用置顶平台</button></div>' +
        '<div class="dbtns"><button class="btn" id="fClr">重置</button><button class="btn main" id="fCl">完成</button></div>';
      openDlg(html, function (d) {
        function repaint() { closeDlg(); cmpFilterDlg(); }
        d.onclick = function (e) {
          var x;
          if ((x = e.target.closest('[data-cs]'))) { st.cmpSort = x.getAttribute('data-cs'); st.rankLimit = 50; render(); repaint(); return; }
          if ((x = e.target.closest('[data-cp]'))) { st.cmpPinOnly = x.getAttribute('data-cp') === '1'; st.rankLimit = 50; render(); repaint(); return; }
          if (e.target.id === 'fClr') { st.cmpSort = 'hot'; st.cmpPinOnly = false; st.cmpQ = ''; st.rankLimit = 50; render(); repaint(); return; }
          if (e.target.id === 'fCl') closeDlg();
        };
      }, 'wide sp');
    }

    function viewPriceCompare(ctx) {
      var hdr = typeof ctx === 'string' ? function (s) { return ctx + '<div class="tools">' + s + '</div>'; } : ctx.header;
      var gv = ctx && ctx.guessVendor ? ctx.guessVendor : function (n) { return n; };
      var list = getCmpIndex();
      if (!list.length) { page.innerHTML = '<div class="sp' + subNav('load') + '">' + hdr(searchBox('cmpQ', st.cmpQ, '搜模型名比全网价')) + '<div class="empty"><div class="sp-load"><i></i><i></i><i></i></div><b>正在整理比价数据</b></div></div>'; bindSeg('.seg-wrap.pm .seg', 'data-pm', 'priceMode'); return; }
      var rows = list.slice();
      if (st.cmpPinOnly) rows = rows.filter(function (g) { return g.pinCount > 0; });
      if (st.cmpQ) {
        var q = st.cmpQ.toLowerCase();
        rows = rows.filter(function (g) { return g.name.toLowerCase().indexOf(q) >= 0 || g.key.indexOf(q.replace(/[^a-z0-9]/g, '')) >= 0; });
      }
      var sort = st.cmpSort || 'hot';
      if (sort === 'cheap') rows.sort(function (a, b) { return (a.minB || 1e9) - (b.minB || 1e9); });
      else if (sort === 'save') rows.sort(function (a, b) { return b.savePct - a.savePct || b.offers.length - a.offers.length; });
      var shown = rows.slice(0, st.rankLimit || 50);
      var fOn = sort !== 'hot' || !!st.cmpPinOnly;
      var maxSave = shown.reduce(function (m, g) { return Math.max(m, g.savePct || 0); }, 10);

      var html = '<div class="sp' + subNav('data') + '">' + hdr(
        searchBox('cmpQ', st.cmpQ, '搜索跨平台比价模型') + '<button class="rk-fbtn' + (fOn ? ' on' : '') + '" id="fBtn">' + icoSteer() + '筛选' + (fOn ? '<i class="rk-fdot"></i>' : '') + '</button>',
        '<div class="hint"><span>' + rows.length + ' 款跨平台比价 · 混合 ' + C.settings.blend + ':1</span><span>点击查看各平台价差</span></div>'
      );
      html += shown.length ? '<div class="list">' + shown.map(function (g, i) {
        var vnd = gv(g.name, g.best.pname);
        var pct = g.savePct >= 5 ? Math.max(8, 100 * g.savePct / maxSave) : 12;
        return '<button class="row" data-gi="' + i + '">' + seal(i + 1) +
          '<div class="mid"><div class="nm">' + logo(vnd) + '<span class="nt">' + esc(g.name) + '</span></div>' +
          '<div class="sub">' + g.offers.length + ' 家在售 · 最低 ' + esc(g.best.pname) + (g.savePct >= 5 ? ' · 省 ' + g.savePct + '%' : '') + '</div>' +
          '<div class="bar-track"><div class="bar" style="width:' + pct.toFixed(1) + '%"></div></div></div>' +
          '<div class="val">' + (g.minB > 0 ? C.money(g.minB) : '—') + '<small>最低混合</small></div></button>';
      }).join('') + '</div>' : '<div class="empty"><i class="sp-ico">?</i><b>没找到这个模型</b><p>换个关键词，或清掉筛选条件。</p></div>';
      if (rows.length > shown.length) html += '<div class="morewrap"><button class="btn sm" id="moreG">再看 ' + Math.min(40, rows.length - shown.length) + ' 款</button></div>';
      html += '<p class="foot">共 ' + rows.length + ' 款模型 · 同模型跨平台按混合价从低到高对比</p></div>';

      page.innerHTML = html;
      bindSeg('.seg-wrap.pm .seg', 'data-pm', 'priceMode');
      if ($('#fBtn')) $('#fBtn').onclick = cmpFilterDlg;
      $('#cmpQ').addEventListener('input', debounce(function (e) { st.cmpQ = e.target.value; st.rankLimit = 50; var pos = e.target.selectionStart; render(); var q = $('#cmpQ'); if (q) { q.focus(); q.setSelectionRange(pos, pos); } }, 250));
      bindClr(page, 'cmpQ', function () { st.cmpQ = ''; }, render, function () { st.rankLimit = 50; });
      if ($('#moreG')) $('#moreG').onclick = function () { st.rankLimit += 40; render(); };
      var lst = page.querySelector('.list');
      if (lst) lst.addEventListener('click', function (e) {
        var b = e.target.closest('[data-gi]'); if (!b) return;
        var g = shown[+b.getAttribute('data-gi')];
        openSheet('<div class="sp sp-sheet"><h2>' + esc(g.name) + '</h2><p class="sp-sub">共 ' + g.offers.length + ' 家平台在售，按混合价（' + C.settings.blend + ':1 输入输出）从低到高排</p>' +
          '<div class="list boxed sp-cmp">' + cmpOffers(g).slice(0, 30).map(function (o, idx) {
            return '<div class="row"><div class="mid"><div class="nm"><span class="nt">' + esc(o.pname) +
              (o.pin ? ' <span class="tag good">常用</span>' : '') + (idx === 0 && o.b > 0 ? ' <span class="tag zhu">最低</span>' : '') +
              (o.b > 0 ? '' : ' <span class="tag">套餐 / 免费</span>') + '</span></div>' +
              '<div class="sub">' + esc(o.id) + (o.cr != null ? ' · 缓存读 ' + C.money(o.cr) : '') + '</div></div>' +
              '<div class="pn big1">' + C.money(o.b) + '<small>混合</small></div>' +
              '<div class="pn">' + C.money(o.i) + '<small>输入</small></div><div class="pn">' + C.money(o.o) + '<small>输出</small></div></div>';
          }).join('') + '</div><div class="btns"><button class="btn" id="cl">关闭</button></div></div>', function () { $('#cl').onclick = closeSheet; });
      });
    }

    // ---------- 4) 价格子视图：od / cc / oc 及主流订阅套餐 ----------
    function addPlanSheet() {
      openSheet('<div class="sp sp-sheet"><h2>添加自定义套餐</h2>' +
        '<label class="fld"><span>平台名</span><input id="pg" placeholder="例如：某中转站包月"></label>' +
        '<label class="fld"><span>档位名</span><input id="pn" placeholder="例如：Pro 月卡"></label>' +
        '<label class="fld"><span>月费（美元 $）</span><input id="pu" type="number" step="0.1" placeholder="10"></label>' +
        '<label class="fld"><span>包含额度（美元 $，可选）</span><input id="pc" type="number" step="1" placeholder="100"></label>' +
        '<label class="fld"><span>包含模型说明</span><input id="pm" placeholder="例如：DeepSeek / Claude / GPT"></label>' +
        '<label class="fld"><span>支持 API 调用</span><select id="pa"><option value="1">支持 API</option><option value="0">仅客户端/网页</option></select></label>' +
        '<div class="btns"><button class="btn main" id="ps">保存套餐</button><button class="btn" id="cl">取消</button></div></div>', function () {
        $('#cl').onclick = closeSheet;
        $('#ps').onclick = function () {
          try {
            P.add({ grp: $('#pg').value, name: $('#pn').value, usd: $('#pu').value, credit: $('#pc').value, models: $('#pm').value, api: $('#pa').value === '1' });
            closeSheet(); toast('已添加套餐'); render();
          } catch (e) { toast(e.message); }
        };
      });
    }

    function planFilterDlg() {
      var grpList = ['全部', 'Open Design', 'Command Code', 'OpenCode', '其他'];
      var curG = st.planGrp || '全部';
      var apiMode = st.planApi || 'all';
      var html = '<h3>套餐筛选</h3>' +
        '<p class="dgrp">平台分组</p><div class="dgrid">' + grpList.map(function (g) {
          return '<button class="chip' + (g === curG ? ' on' : '') + '" data-pg="' + esc(g) + '">' + esc(g) + '</button>';
        }).join('') + '</div>' +
        '<p class="dgrp">调用方式</p><div class="dgrid">' +
        [['all', '全部'], ['api', '支持 API'], ['client', '仅客户端/网页']].map(function (x) {
          return '<button class="chip' + (apiMode === x[0] ? ' on' : '') + '" data-pa="' + x[0] + '">' + x[1] + '</button>';
        }).join('') + '</div>' +
        '<div class="dbtns"><button class="btn" id="addPlanDlg">＋ 添加套餐</button><button class="btn main" id="fCl">完成</button></div>';
      openDlg(html, function (d) {
        function repaint() { closeDlg(); planFilterDlg(); }
        d.onclick = function (e) {
          var x;
          if ((x = e.target.closest('[data-pg]'))) { st.planGrp = x.getAttribute('data-pg'); render(); repaint(); return; }
          if ((x = e.target.closest('[data-pa]'))) { st.planApi = x.getAttribute('data-pa'); render(); repaint(); return; }
          if (e.target.id === 'addPlanDlg') { closeDlg(); addPlanSheet(); return; }
          if (e.target.id === 'fCl') closeDlg();
        };
      }, 'wide sp');
    }

    function viewPlans(ctx) {
      var hdr = typeof ctx === 'string' ? function (s) { return ctx + '<div class="tools">' + s + '</div>'; } : ctx.header;
      var gv = ctx && ctx.guessVendor ? ctx.guessVendor : function (n, fb) { return fb || n; };
      var all = P.all();
      var curG = st.planGrp || '全部';
      var apiMode = st.planApi || 'all';
      var shown = all.filter(function (x) {
        if (curG === '其他') { if (x.grp === 'Open Design' || x.grp === 'Command Code' || x.grp === 'OpenCode') return false; }
        else if (curG !== '全部' && x.grp !== curG) return false;
        if (apiMode === 'api' && !x.api) return false;
        if (apiMode === 'client' && x.api) return false;
        if (st.planQ) {
          var q = st.planQ.toLowerCase();
          if ((x.grp + ' ' + x.name + ' ' + (x.models || '') + ' ' + (x.note || '')).toLowerCase().indexOf(q) < 0) return false;
        }
        return true;
      });
      var fOn = curG !== '全部' || apiMode !== 'all';
      var maxCredit = shown.reduce(function (m, x) { return Math.max(m, x.credit || 0); }, 100);

      var html = '<div class="sp' + subNav('data') + '">' + hdr(
        searchBox('planQ', st.planQ, '搜索套餐或包含模型') + '<button class="rk-fbtn' + (fOn ? ' on' : '') + '" id="fBtn">' + icoSteer() + '筛选' + (fOn ? '<i class="rk-fdot"></i>' : '') + '</button>',
        '<div class="hint"><span>' + shown.length + ' 个套餐 · ' + esc(curG) + '</span><span>点开看模型清单 · 可自定义</span></div>'
      );

      html += shown.length ? '<div class="list">' + shown.map(function (x, i) {
        var mt = /(\d+)\s*款/.exec(x.models || '');
        var vnd = gv(x.grp + ' ' + (x.models || ''), x.grp);
        var pct = x.credit ? Math.max(10, 100 * x.credit / maxCredit) : 24;
        return '<button class="row" data-pl="' + i + '">' + seal(i + 1) +
          '<div class="mid"><div class="nm">' + logo(vnd) + '<span class="nt">' + esc(x.grp + ' · ' + x.name) + '</span></div>' +
          '<div class="sub">' + (x.firstUsd ? '首月 ' + C.money(x.firstUsd, 0) + ' · ' : '') + (x.credit ? '含 ' + C.money(x.credit, 0) + ' 额度' : '额度未标注') + (mt ? ' · ' + mt[1] + ' 款模型' : '') + '</div>' +
          '<div class="bar-track"><div class="bar" style="width:' + pct.toFixed(1) + '%"></div></div></div>' +
          '<div class="val">' + C.money(x.usd, 0) + '<small>每月</small></div></button>';
      }).join('') + '</div>' : '<div class="empty"><i class="sp-ico">?</i><b>没有符合的套餐</b><p>换个平台分组或调用方式。</p></div>';
      html += '<p class="foot">支持本地新增中转站或订阅方案 · <button class="linkbtn" id="addPlan">＋ 添加自定义套餐</button></p></div>';

      page.innerHTML = html;
      bindSeg('.seg-wrap.pm .seg', 'data-pm', 'priceMode');
      if ($('#fBtn')) $('#fBtn').onclick = planFilterDlg;
      $('#planQ').addEventListener('input', debounce(function (e) { st.planQ = e.target.value; var pos = e.target.selectionStart; render(); var q = $('#planQ'); if (q) { q.focus(); q.setSelectionRange(pos, pos); } }, 250));
      bindClr(page, 'planQ', function () { st.planQ = ''; }, render, function () {});
      page.onclick = function (e) {
        if (e.target.id === 'addPlan') { addPlanSheet(); return; }
        var b = e.target.closest('[data-pl]'); if (!b) return;
        var x = shown[+b.getAttribute('data-pl')];
        if (!x) return;
        openSheet('<div class="sp sp-sheet"><h2>' + esc(x.grp + ' · ' + x.name) + '</h2>' +
          '<div class="kv"><span>月费</span><span>' + C.money(x.usd, 0) + '</span></div>' +
          '<div class="kv"><span>首月价</span><span>' + (x.firstUsd ? C.money(x.firstUsd, 0) : '同月费') + '</span></div>' +
          '<div class="kv"><span>包含额度</span><span>' + (x.credit ? C.money(x.credit, 0) : '未标注') + '</span></div>' +
          '<div class="kv"><span>API 调用</span><span>' + (x.api ? '支持' : '仅客户端 / 网页') + '</span></div>' +
          (x.models ? '<div class="sec">包含模型</div><p class="sp-p">' + esc(x.models) + '</p>' : '') +
          (x.note ? '<div class="sec">备注</div><p class="sp-p mut">' + esc(x.note) + '</p>' : '') +
          '<div class="btns">' + (x.url ? '<button class="btn" id="purl">官网定价</button>' : '') + (x.custom ? '<button class="btn" id="pdel">删除</button>' : '') + '<button class="btn main" id="cl">关闭</button></div></div>', function () {
          $('#cl').onclick = closeSheet;
          if ($('#purl')) $('#purl').onclick = function () { w.Native.openUrl(x.url); };
          if ($('#pdel')) $('#pdel').onclick = function () { confirmSheet('删除这条自定义套餐？', '删除', function () { P.remove(x.id); closeSheet(); render(); toast('已删除'); }); };
        });
      };
    }

    // ---------- 5) 算费用：同一本书的榜单式列表，参数收进弹层 ----------
    var calcMode = 'plan';
    var tokenView = null;

    function viewCalc(ctx) {
      if (calcMode === 'token' && tokenView) { tokenView(ctx); bindSeg('.seg-wrap.pm .seg', 'data-pm', 'priceMode'); return; }
      var hdr = typeof ctx === 'string' ? function (s) { return ctx + '<div class="tools">' + s + '</div>'; } : ctx.header;
      var aa = C.sources.aa.data, pd = C.sources.prices.data;
      var cs = st.calc || { scene: 'code', budgetUsd: 10, inM: 30, outM: 3, cache: 65, write: 0 };
      if (cs.write == null) cs.write = 0;
      st.calc = cs;
      var cny = C.settings.currency === 'CNY', fx = C.fxRate();
      var CACHE_CHIPS = [0, 25, 50, 75, 90];

      var html = '<div class="sp' + subNav('data') + '">' + hdr(
        searchBox('calcQ', st.calcQ, '搜索计价模型或厂商') + '<button class="rk-fbtn on" id="fBtn">' + icoSteer() + '参数<i class="rk-fdot"></i></button>',
        '<div class="chips" id="calcBar">' +
          [['plan', '按用量算'], ['token', '按文本算']].map(function (x) {
            return '<button class="chip' + (calcMode === x[0] ? ' on' : '') + '" data-cm="' + x[0] + '">' + x[1] + '</button>';
          }).join('') +
          '<button class="chip' + (cs.scene ? ' on' : '') + '" id="scBtn">' + esc((K.SCENES.filter(function (x) { return x.id === cs.scene; })[0] || { name: '选场景' }).name) + '</button>' +
          '<button class="chip on" id="ccBtn">缓存 ' + Math.round(cs.cache) + '%</button>' +
        '</div>' +
        '<div id="calcHint"></div>'
      ) + '<div id="calcRes"></div></div>';

      page.innerHTML = html;
      bindSeg('.seg-wrap.pm .seg', 'data-pm', 'priceMode');
      if ($('#calcBar')) $('#calcBar').addEventListener('click', function (e) {
        var cm = e.target.closest('[data-cm]');
        if (cm) { calcMode = cm.getAttribute('data-cm'); render(); return; }
        if (e.target.id === 'scBtn' || e.target.id === 'ccBtn') calcParamsDlg();
      });

      var resBox = $('#calcRes');
      var hintBox = $('#calcHint');
      var rows = [];
      var painted = false;
      function paint() {
        if (painted) disarmNav();
        painted = true;
        if (!aa) { resBox.innerHTML = '<div class="empty"><div class="sp-load"><i></i><i></i><i></i></div><b>正在加载榜单数据</b></div>'; return; }
        rows = K.costTable(aa, pd, { inM: cs.inM, outM: cs.outM, cache: cs.cache / 100, write: cs.write / 100, budgetUsd: cs.budgetUsd });
        if (st.calcQ) {
          var q = st.calcQ.toLowerCase();
          rows = rows.filter(function (r) { return ((r.m.releaseName || r.m.name) + ' ' + (r.m.creatorName || '')).toLowerCase().indexOf(q) >= 0; });
        }
        if (!rows.length) {
          if (hintBox) hintBox.innerHTML = '<div class="hint"><span>0 款可用</span><span>请调整搜索词或参数</span></div>';
          resBox.innerHTML = '<div class="empty"><i class="sp-ico">?</i><b>没有符合的模型</b><p>试试清掉搜索词，或点右上角「参数」切换。</p></div>';
          return;
        }
        var nIn = 0, noCacheN = 0, minCost = rows[0].c.total > 0 ? rows[0].c.total : 0.0001;
        var body = '';
        rows.forEach(function (r, i) {
          if (r.over > 0 && nIn === i) {
            body += '<div class="sec">以上在预算内（' + C.money(cs.budgetUsd, 0) + '）· 以下超出预算</div>';
          }
          if (r.over <= 0) nIn++;
          var c = r.c;
          if (c.noCachePrice) noCacheN++;
          var sub = '智能 ' + fmtNum(r.ii, 1) + ' · ' + (c.source === 'platform' ? esc(c.platform) : '官方标价');
          if (c.noCachePrice) sub += ' · 无缓存价，按未缓存计';
          else if (c.cacheSaved > 0.005) sub += ' · 缓存省 ' + K.money(c.cacheSaved);
          var pct = c.total > 0 ? Math.max(6, 100 * minCost / c.total) : 100;
          body += '<button class="row calc-row' + (r.over > 0 ? ' over' : '') + '" data-ci="' + i + '">' + seal(i + 1) +
            '<div class="mid"><div class="nm">' + logo(r.m.creatorName) + '<span class="nt">' + esc(r.m.releaseName || r.m.name) + '</span></div>' +
            '<div class="sub">' + sub + '</div>' +
            '<div class="bar-track"><div class="bar" style="width:' + pct.toFixed(1) + '%"></div></div></div>' +
            '<div class="val">' + K.money(c.total) + '<small>' + (r.over > 0 ? '超 ' + K.money(r.over) : '每月') + '</small></div></button>';
        });
        var cacheHint = Math.round(cs.cache) + '%';
        if (cs.cache > 0 && noCacheN > 0) {
          cacheHint += noCacheN === rows.length ? '（均无缓存价）' : '（' + noCacheN + ' 款无缓存价）';
        }
        if (hintBox) {
          hintBox.innerHTML = '<div class="hint"><span>' + rows.length + ' 款 · 入 ' + cs.inM + 'M · 出 ' + cs.outM + 'M · 缓存 ' + cacheHint + '</span><span>预算 ' + C.money(cs.budgetUsd, 0) + '</span></div>';
        }
        var ccBtn = $('#ccBtn'); if (ccBtn) ccBtn.textContent = '缓存 ' + Math.round(cs.cache) + '%';
        var scBtn = $('#scBtn');
        if (scBtn) {
          var scObj = K.SCENES.filter(function (x) { return x.id === cs.scene; })[0];
          scBtn.textContent = scObj ? scObj.name : '自定义用量';
          scBtn.classList.toggle('on', !!scObj);
        }
        resBox.innerHTML = '<div class="list">' + body + '</div>' +
          '<p class="foot">按月费用从低到高 · <button class="linkbtn" id="calcToTok">切到按文本估算 ›</button></p>';
        if ($('#calcToTok')) $('#calcToTok').onclick = function () { calcMode = 'token'; render(); };
      }
      paint();

      function calcParamsDlg() {
        var htmlDlg = '<h3>算费用参数</h3>' +
          '<p class="dgrp">估算模式</p><div class="dgrid">' +
          '<button class="chip on" data-cm="plan">按月用量算</button>' +
          '<button class="chip" data-cm="token">按文本算</button></div>' +
          '<div class="kv"><span>每月预算（' + (cny ? '元' : '美元') + '）</span><span><input id="cbud" type="number" step="1" class="inline-num" value="' + Math.round(cny ? cs.budgetUsd * fx : cs.budgetUsd) + '"></span></div>' +
          '<div class="kv"><span>月用量（百万 tokens）</span><span>入 <input id="cin" type="number" step="1" class="inline-num sm" value="' + cs.inM + '"> 出 <input id="cout" type="number" step="0.5" class="inline-num sm" value="' + cs.outM + '"></span></div>' +
          '<p class="dgrp">缓存命中率</p><div class="dgrid" id="cc">' + CACHE_CHIPS.map(function (v) {
            return '<button class="chip' + (Math.round(cs.cache) === v ? ' on' : '') + '" data-ch="' + v + '">' + v + '%</button>';
          }).join('') + '</div>' +
          '<p class="dgrp">典型场景</p><div class="dgrid" id="sc">' + K.SCENES.map(function (sc) {
            return '<button class="chip' + (cs.scene === sc.id ? ' on' : '') + '" data-sc="' + sc.id + '">' + esc(sc.name) + '</button>';
          }).join('') + '</div>' +
          '<div class="dbtns"><button class="btn main" id="fCl">完成</button></div>';
        openDlg(htmlDlg, function (d) {
          var markScene = function () {
            var b = d.querySelector('#sc');
            if (b) Array.prototype.forEach.call(b.querySelectorAll('.chip'), function (x) { x.classList.toggle('on', x.getAttribute('data-sc') === cs.scene); });
          };
          var markCache = function () {
            var b = d.querySelector('#cc');
            if (b) Array.prototype.forEach.call(b.querySelectorAll('.chip'), function (x) { x.classList.toggle('on', +x.getAttribute('data-ch') === Math.round(cs.cache)); });
          };
          d.onclick = function (e) {
            var cm = e.target.closest('[data-cm]');
            if (cm) { calcMode = cm.getAttribute('data-cm'); closeDlg(); render(); return; }
            var ch = e.target.closest('[data-ch]');
            if (ch) { cs.cache = +ch.getAttribute('data-ch'); cs.scene = ''; markCache(); markScene(); paint(); return; }
            var sb = e.target.closest('[data-sc]');
            if (sb) {
              var sc = K.SCENES.filter(function (x) { return x.id === sb.getAttribute('data-sc'); })[0];
              if (!sc) return;
              cs.scene = sc.id; cs.inM = sc.inM; cs.outM = sc.outM; cs.cache = sc.cache;
              if ($('#cin', d)) $('#cin', d).value = sc.inM;
              if ($('#cout', d)) $('#cout', d).value = sc.outM;
              markScene(); markCache(); paint(); return;
            }
            if (e.target.id === 'fCl') closeDlg();
          };
          var applyInp = debounce(function () {
            var bv = parseFloat(($('#cbud', d) || {}).value); if (isFinite(bv) && bv > 0) cs.budgetUsd = cny ? bv / fx : bv;
            var i1 = parseFloat(($('#cin', d) || {}).value); if (isFinite(i1) && i1 >= 0) cs.inM = i1;
            var o1 = parseFloat(($('#cout', d) || {}).value); if (isFinite(o1) && o1 >= 0) cs.outM = o1;
            cs.scene = ''; markScene(); paint();
          }, 220);
          if ($('#cbud', d)) $('#cbud', d).oninput = applyInp;
          if ($('#cin', d)) $('#cin', d).oninput = applyInp;
          if ($('#cout', d)) $('#cout', d).oninput = applyInp;
        }, 'wide sp');
      }

      if ($('#fBtn')) $('#fBtn').onclick = calcParamsDlg;
      $('#calcQ').addEventListener('input', debounce(function (e) { st.calcQ = e.target.value; paint(); }, 200));
      bindClr(page, 'calcQ', function () { st.calcQ = ''; }, paint, function () {});
      resBox.onclick = function (e) {
        var b = e.target.closest('[data-ci]'); if (!b) return;
        var r = rows[+b.getAttribute('data-ci')];
        if (r) modelSheet(r.m);
      };
    }

    return {
      segHtml: segHtml,
      bindSeg: bindSeg,
      viewProviders: viewProviders,
      viewMedia: viewMedia,
      viewPriceCompare: viewPriceCompare,
      viewPlans: viewPlans,
      viewCalc: viewCalc,
      setTokenView: function (fn) { tokenView = fn; },
      setCalcMode: function (m) { calcMode = m; }
    };
  };
})(window);
