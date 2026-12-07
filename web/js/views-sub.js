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
      }, 'wide');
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
        page.innerHTML = '<div class="rk-tabs">' + topSeg + '</div>' + (s.error
          ? '<div class="empty"><b>获取失败</b><p>' + esc(s.error.message) + '</p><div class="btns"><button class="btn main sm" id="retryP">重试</button></div></div>'
          : '<div class="empty"><b>正在获取供应商速度榜…</b><p>拉取各家 API 托管商的实测吐字速度、首字延迟与报价。</p></div>');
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

      var html =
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
      }).join('') + '</div>' : '<div class="empty"><b>没有匹配的节点</b></div>';
      if (rows.length > shown.length) html += '<div class="morewrap"><button class="btn sm" id="moreP">再看 ' + Math.min(40, rows.length - shown.length) + ' 条</button></div>';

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
        openSheet('<h2>' + esc(r.model) + '</h2><p class="mut" style="margin:-4px 0 10px">托管商：' + esc(r.host) + (r.creator ? ' · 原厂 ' + esc(r.creator) : '') + '</p>' +
          '<div class="kv"><span>吐字速度</span><span>' + (r.speed != null ? fmtNum(r.speed, 1) + ' 字/秒' : '—') + '</span></div>' +
          '<div class="kv"><span>首字延迟</span><span>' + (r.ttft != null ? fmtNum(r.ttft, 2) + ' 秒' : '—') + '</span></div>' +
          '<div class="kv"><span>输入 / 输出（每百万字）</span><span>' + C.money(r.pIn) + ' / ' + C.money(r.pOut) + '</span></div>' +
          '<div class="kv"><span>上下文窗口</span><span>' + fmtCtx(r.ctx) + '</span></div>' +
          (r.ii != null ? '<div class="kv"><span>原模型智能指数</span><span>' + fmtNum(r.ii, 1) + '</span></div>' : '') +
          '<div class="btns"><button class="btn main" id="sameM">同模型换别家比速</button><button class="btn" id="cl">关闭</button></div>', function () {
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
        page.innerHTML = '<div class="rk-tabs">' + topSeg + '</div>' + (s.error
          ? '<div class="empty"><b>获取失败</b><p>' + esc(s.error.message) + '</p><div class="btns"><button class="btn main sm" id="retryM">重试</button></div></div>'
          : '<div class="empty"><b>正在获取' + (kind === 't2i' ? '生图' : '视频') + '榜…</b></div>');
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
      var html =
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
      }).join('') + '</div>' : '<div class="empty"><b>没有符合的模型</b></div>';
      if (rows.length > shown.length) html += '<div class="morewrap"><button class="btn sm" id="moreM">再看 ' + Math.min(40, rows.length - shown.length) + ' 款</button></div>';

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
        openSheet('<h2 class="h2lg">' + logo(r.creator, 'lg2') + '<span>' + esc(r.name) + '</span></h2>' +
          '<div class="kv"><span>Arena Elo</span><span>' + r.elo + '</span></div>' +
          '<div class="kv"><span>厂商</span><span>' + esc(r.creator || '—') + '</span></div>' +
          '<div class="kv"><span>参考价</span><span>' + (r.price != null ? C.money(r.price) + r.priceUnit : '—') + '</span></div>' +
          '<div class="kv"><span>发布日期</span><span>' + esc(r.rd || '—') + '</span></div>' +
          (r.appearances ? '<div class="kv"><span>盲测投票数</span><span>' + r.appearances + '</span></div>' : '') +
          '<div class="btns"><button class="btn" id="cl">关闭</button></div>', function () { $('#cl').onclick = closeSheet; });
      });
    }

    // ---------- 3) 价格子视图：按模型跨平台比价 ----------
    function viewPriceCompare(topSeg) {
      var list = getCmpIndex();
      if (!list.length) { page.innerHTML = topSeg + '<div class="empty"><b>正在整理比价数据</b></div>'; bindSeg('.seg-wrap.pm .seg', 'data-pm', 'priceMode'); return; }
      var rows = list;
      if (st.cmpQ) {
        var q = st.cmpQ.toLowerCase();
        rows = rows.filter(function (g) { return g.name.toLowerCase().indexOf(q) >= 0 || g.key.indexOf(q.replace(/[^a-z0-9]/g, '')) >= 0; });
      }
      var shown = rows.slice(0, st.rankLimit || 50);
      // 降噪：一行只回答三件事 —— 最低混合价是多少、谁家最低、比最贵能省多少
      var html = topSeg +
        '<div class="tools">' + searchBox('cmpQ', st.cmpQ, '搜模型名比全网价（如 Claude、DeepSeek、GLM）') + '</div>' +
        '<div class="hint"><span>' + rows.length + ' 款可跨平台比价 · 价 = 每百万 tokens</span><span>混合价按 ' + C.settings.blend + ':1 输入输出</span></div>';
      html += shown.length ? '<div class="list">' + shown.map(function (g, i) {
        var save = g.savePct >= 5 ? '省 ' + g.savePct + '%' : '—';
        return '<button class="row" data-gi="' + i + '"><div class="mid"><div class="nm"><span class="nt">' + esc(g.name) + '</span></div>' +
          '<div class="sub">' + g.offers.length + ' 家在售 · 最低 ' + esc(g.best.pname) + '</div></div>' +
          '<div class="pn big1">' + (g.minB > 0 ? C.money(g.minB) : '—') + '<small>最低混合</small></div>' +
          '<div class="pn">' + save + '<small>比最贵</small></div></button>';
      }).join('') + '</div>' : '<div class="empty"><b>没找到这个模型</b></div>';
      if (rows.length > shown.length) html += '<div class="morewrap"><button class="btn sm" id="moreG">再看 ' + Math.min(40, rows.length - shown.length) + ' 款</button></div>';

      page.innerHTML = html;
      bindSeg('.seg-wrap.pm .seg', 'data-pm', 'priceMode');
      $('#cmpQ').addEventListener('input', debounce(function (e) { st.cmpQ = e.target.value; st.rankLimit = 50; var pos = e.target.selectionStart; render(); var q = $('#cmpQ'); if (q) { q.focus(); q.setSelectionRange(pos, pos); } }, 250));
      bindClr(page, 'cmpQ', function () { st.cmpQ = ''; }, render, function () { st.rankLimit = 50; });
      if ($('#moreG')) $('#moreG').onclick = function () { st.rankLimit += 40; render(); };
      var lst = page.querySelector('.list');
      if (lst) lst.addEventListener('click', function (e) {
        var b = e.target.closest('[data-gi]'); if (!b) return;
        var g = shown[+b.getAttribute('data-gi')];
        openSheet('<h2>' + esc(g.name) + '</h2><p class="mut" style="margin:-4px 0 10px">共 ' + g.offers.length + ' 家平台在售，按混合价（' + C.settings.blend + ':1 输入输出）从低到高排</p>' +
          '<div class="list boxed" style="margin:0">' + cmpOffers(g).slice(0, 30).map(function (o, idx) {
            return '<div class="row" style="min-height:50px;padding:9px 12px"><div class="mid"><div class="nm"><span class="nt">' + esc(o.pname) +
              (o.pin ? ' <span class="tag good">常用</span>' : '') + (idx === 0 && o.b > 0 ? ' <span class="tag zhu">最低</span>' : '') +
              (o.b > 0 ? '' : ' <span class="tag">套餐 / 免费</span>') + '</span></div>' +
              '<div class="sub">' + esc(o.id) + (o.cr != null ? ' · 缓存读 ' + C.money(o.cr) : '') + '</div></div>' +
              '<div class="pn big1">' + C.money(o.b) + '<small>混合</small></div>' +
              '<div class="pn">' + C.money(o.i) + '<small>输入</small></div><div class="pn">' + C.money(o.o) + '<small>输出</small></div></div>';
          }).join('') + '</div><div class="btns"><button class="btn" id="cl">关闭</button></div>', function () { $('#cl').onclick = closeSheet; });
      });
    }

    // ---------- 4) 价格子视图：od / cc / oc 及主流订阅套餐 ----------
    function addPlanSheet() {
      openSheet('<h2>添加自定义套餐</h2>' +
        '<label class="fld"><span>平台名</span><input id="pg" placeholder="例如：某中转站包月"></label>' +
        '<label class="fld"><span>档位名</span><input id="pn" placeholder="例如：Pro 月卡"></label>' +
        '<label class="fld"><span>月费（美元 $）</span><input id="pu" type="number" step="0.1" placeholder="10"></label>' +
        '<label class="fld"><span>包含额度（美元 $，可选）</span><input id="pc" type="number" step="1" placeholder="100"></label>' +
        '<label class="fld"><span>包含模型说明</span><input id="pm" placeholder="例如：DeepSeek / Claude / GPT"></label>' +
        '<label class="fld"><span>支持 API 调用</span><select id="pa"><option value="1">支持 API</option><option value="0">仅客户端/网页</option></select></label>' +
        '<div class="btns"><button class="btn main" id="ps">保存套餐</button><button class="btn" id="cl">取消</button></div>', function () {
        $('#cl').onclick = closeSheet;
        $('#ps').onclick = function () {
          try {
            P.add({ grp: $('#pg').value, name: $('#pn').value, usd: $('#pu').value, credit: $('#pc').value, models: $('#pm').value, api: $('#pa').value === '1' });
            closeSheet(); toast('已添加套餐'); render();
          } catch (e) { toast(e.message); }
        };
      });
    }

    function viewPlans(topSeg) {
      var all = P.all();
      var grpList = ['全部', 'Open Design', 'Command Code', 'OpenCode', '其他'];
      var curG = st.planGrp || '全部';
      var shown = all.filter(function (x) {
        if (curG === '全部') return true;
        if (curG === '其他') return x.grp !== 'Open Design' && x.grp !== 'Command Code' && x.grp !== 'OpenCode';
        return x.grp === curG;
      });
      // 降噪：卡片只留 月费 / 首月价 / 额度 / 模型数，其余（模型清单、备注、API 支持、官网）进详情
      var html = topSeg +
        '<div class="chips">' + grpList.map(function (g) {
          return '<button class="chip' + (g === curG ? ' on' : '') + '" data-pg="' + esc(g) + '">' + esc(g) + '</button>';
        }).join('') + '</div>' +
        '<div class="hint"><span>' + shown.length + ' 个套餐 · 金额随币种换算</span><span>点开看模型清单</span></div>';

      html += '<div class="list">' + shown.map(function (x, i) {
        var mt = /(\d+)\s*款/.exec(x.models || '');
        return '<button class="row" data-pl="' + i + '"><div class="mid"><div class="nm"><span class="nt">' + esc(x.grp + ' · ' + x.name) + '</span></div>' +
          '<div class="sub">' + (x.firstUsd ? '首月 ' + C.money(x.firstUsd, 0) + ' · ' : '') + (x.credit ? '含 ' + C.money(x.credit, 0) + ' 额度' : '额度未标注') + '</div></div>' +
          '<div class="pn big1">' + C.money(x.usd, 0) + '<small>月费</small></div>' +
          '<div class="pn">' + (mt ? mt[1] : '—') + '<small>模型数</small></div></button>';
      }).join('') + '</div>';
      html += '<div class="pad"><button class="btn main" id="addPlan">＋ 添加自定义套餐</button></div>';

      page.innerHTML = html;
      bindSeg('.seg-wrap.pm .seg', 'data-pm', 'priceMode');
      page.querySelector('.chips').addEventListener('click', function (e) { var b = e.target.closest('[data-pg]'); if (b) { st.planGrp = b.getAttribute('data-pg'); render(); } });
      page.onclick = function (e) {
        if (e.target.id === 'addPlan') { addPlanSheet(); return; }
        var b = e.target.closest('[data-pl]'); if (!b) return;
        var x = shown[+b.getAttribute('data-pl')];
        if (!x) return;
        openSheet('<h2>' + esc(x.grp + ' · ' + x.name) + '</h2>' +
          '<div class="kv"><span>月费</span><span>' + C.money(x.usd, 0) + '</span></div>' +
          '<div class="kv"><span>首月价</span><span>' + (x.firstUsd ? C.money(x.firstUsd, 0) : '同月费') + '</span></div>' +
          '<div class="kv"><span>包含额度</span><span>' + (x.credit ? C.money(x.credit, 0) : '未标注') + '</span></div>' +
          '<div class="kv"><span>API 调用</span><span>' + (x.api ? '支持' : '仅客户端 / 网页') + '</span></div>' +
          (x.models ? '<div class="sec">包含模型</div><p style="margin:0;color:var(--ink)">' + esc(x.models) + '</p>' : '') +
          (x.note ? '<div class="sec">备注</div><p class="mut" style="margin:0">' + esc(x.note) + '</p>' : '') +
          '<div class="btns">' + (x.url ? '<button class="btn" id="purl">官网定价</button>' : '') + (x.custom ? '<button class="btn" id="pdel">删除</button>' : '') + '<button class="btn main" id="cl">关闭</button></div>', function () {
          $('#cl').onclick = closeSheet;
          if ($('#purl')) $('#purl').onclick = function () { w.Native.openUrl(x.url); };
          if ($('#pdel')) $('#pdel').onclick = function () { confirmSheet('删除这条自定义套餐？', '删除', function () { P.remove(x.id); closeSheet(); render(); toast('已删除'); }); };
        });
      };
    }

    // ---------- 5) 算费用：两页签，一页按量算账、一页按文本估 token ----------
    var calcMode = 'plan';
    var tokenView = null;

    function viewCalc(topSeg) {
      if (calcMode === 'token' && tokenView) { tokenView(topSeg); bindSeg('.seg-wrap.pm .seg', 'data-pm', 'priceMode'); return; }
      var aa = C.sources.aa.data, pd = C.sources.prices.data;
      var cs = st.calc || { scene: 'code', budgetUsd: 10, inM: 30, outM: 3, cache: 65, write: 0 };
      if (cs.write == null) cs.write = 0;
      st.calc = cs;
      var cny = C.settings.currency === 'CNY', fx = C.fxRate();
      var CACHE_CHIPS = [0, 25, 50, 75, 90];

      // 顶部：一句话说清这页在干嘛（原来没有任何说明）
      var html = topSeg +
        '<div class="chips">' + [['plan', '按用量算'], ['token', '按文本算']].map(function (x) {
          return '<button class="chip' + (calcMode === x[0] ? ' on' : '') + '" data-cm="' + x[0] + '">' + x[1] + '</button>';
        }).join('') + '</div>' +
        '<div class="calc-lead">填好每月用多少 token，下表按月费用从低到高列出每个模型要花多少钱。</div>' +
        '<div class="card">' +
        '<div class="kv"><span>每月预算</span><span><input id="cbud" type="number" step="1" class="inline-num" value="' + Math.round(cny ? cs.budgetUsd * fx : cs.budgetUsd) + '"> <span class="mut" style="font-family:var(--sans);font-size:12px">' + (cny ? '元' : '美元') + '</span></span></div>' +
        '<div class="kv"><span>月用量（百万 tokens）</span><span>入 <input id="cin" type="number" step="1" class="inline-num sm" value="' + cs.inM + '"> 出 <input id="cout" type="number" step="0.5" class="inline-num sm" value="' + cs.outM + '"></span></div>' +
        '<div class="kv kv-col"><span>缓存命中率</span><span class="cache-chips" id="cc">' + CACHE_CHIPS.map(function (v) {
          return '<button class="chip' + (Math.round(cs.cache) === v ? ' on' : '') + '" data-ch="' + v + '">' + v + '%</button>';
        }).join('') + '</span></div>' +
        '<div class="kv kv-col"><span>典型场景</span><span class="cache-chips scene-chips" id="sc">' + K.SCENES.map(function (sc) {
          return '<button class="chip' + (cs.scene === sc.id ? ' on' : '') + '" data-sc="' + sc.id + '">' + esc(sc.name) + '</button>';
        }).join('') + '</span></div>' +
        '</div>' +
        '<div id="calcRes"></div>';

      page.innerHTML = html;
      bindSeg('.seg-wrap.pm .seg', 'data-pm', 'priceMode');
      page.querySelectorAll('.chips')[0].addEventListener('click', function (e) {
        var b = e.target.closest('[data-cm]'); if (!b) return;
        calcMode = b.getAttribute('data-cm'); render();
      });

      // 结果区：只重绘这一块，改输入时表单不跳、光标不丢
      var resBox = $('#calcRes');
      var rows = [];
      function paint() {
        if (!aa) { resBox.innerHTML = '<div class="empty"><b>正在加载榜单数据</b></div>'; return; }
        rows = K.costTable(aa, pd, { inM: cs.inM, outM: cs.outM, cache: cs.cache / 100, write: cs.write / 100, budgetUsd: cs.budgetUsd });
        if (!rows.length) { resBox.innerHTML = '<div class="empty"><b>没有可用报价</b><p>榜单数据里还没有带价格的模型。</p></div>'; return; }
        var nIn = 0, noCacheN = 0;
        var body = '';
        rows.forEach(function (r, i) {
          if (r.over > 0 && nIn === i) {
            body += '<div class="sec">以上在预算内（' + C.money(cs.budgetUsd, 0) + '）· 以下超出预算</div>';
          }
          if (r.over <= 0) nIn++;
          var c = r.c;
          if (c.noCachePrice) noCacheN++;
          var sub = '智能 ' + fmtNum(r.ii, 1);
          if (c.noCachePrice) sub += ' · 无缓存价，按未缓存计';
          else if (c.cacheSaved > 0.005) sub += ' · 缓存省 ' + K.money(c.cacheSaved);
          body += '<button class="row calc-row' + (r.over > 0 ? ' over' : '') + '" data-ci="' + i + '">' + seal(i + 1) +
            '<div class="mid"><div class="nm">' + logo(r.m.creatorName) + '<span class="nt">' + esc(r.m.releaseName || r.m.name) + '</span></div>' +
            '<div class="sub">' + sub + '</div></div>' +
            '<div class="pn">' + (c.source === 'platform' ? esc(c.platform) : '官方标价') + '<small>报价来源</small></div>' +
            '<div class="val">' + K.money(c.total) + '<small>' + (r.over > 0 ? '超 ' + K.money(r.over) : '每月') + '</small></div></button>';
        });
        var cacheHint = Math.round(cs.cache) + '%';
        if (cs.cache > 0 && noCacheN > 0) {
          cacheHint += noCacheN === rows.length ? '（均无缓存价）' : '（' + noCacheN + ' 款无缓存价）';
        }
        resBox.innerHTML = '<div class="hint"><span>' + rows.length + ' 款 · 按月费用从低到高</span><span>入 ' + cs.inM + 'M · 出 ' + cs.outM + 'M · 缓存 ' + cacheHint + '</span></div>' +
          '<div class="list">' + body + '</div>' +
          '<p class="foot">月费用 = 输入×(1−命中率)×输入价 + 输入×命中率×缓存读价 + 缓存写入×缓存写价 + 输出×输出价。缓存价以厂商公布为准，没公布就按未缓存算，不做估算。</p>';
      }
      paint();

      var markScene = function () {
        var b = page.querySelector('#sc');
        if (b) Array.prototype.forEach.call(b.querySelectorAll('.chip'), function (x) { x.classList.toggle('on', x.getAttribute('data-sc') === cs.scene); });
      };
      var markCache = function () {
        var b = page.querySelector('#cc');
        if (b) Array.prototype.forEach.call(b.querySelectorAll('.chip'), function (x) { x.classList.toggle('on', +x.getAttribute('data-ch') === Math.round(cs.cache)); });
      };
      var cc = $('#cc');
      if (cc) cc.addEventListener('click', function (e) {
        var b = e.target.closest('[data-ch]'); if (!b) return;
        cs.cache = +b.getAttribute('data-ch'); cs.scene = ''; markCache(); markScene(); paint();
      });
      var sc1 = $('#sc');
      if (sc1) sc1.addEventListener('click', function (e) {
        var b = e.target.closest('[data-sc]'); if (!b) return;
        var sc = K.SCENES.filter(function (x) { return x.id === b.getAttribute('data-sc'); })[0];
        if (!sc) return;
        cs.scene = sc.id; cs.inM = sc.inM; cs.outM = sc.outM; cs.cache = sc.cache;
        $('#cin').value = sc.inM; $('#cout').value = sc.outM;
        markScene(); markCache(); paint();
      });
      var applyInp = debounce(function () {
        var b = parseFloat($('#cbud').value); if (isFinite(b) && b > 0) cs.budgetUsd = cny ? b / fx : b;
        var i1 = parseFloat($('#cin').value); if (isFinite(i1) && i1 >= 0) cs.inM = i1;
        var o1 = parseFloat($('#cout').value); if (isFinite(o1) && o1 >= 0) cs.outM = o1;
        cs.scene = ''; markScene(); paint();
      }, 300);
      $('#cbud').oninput = applyInp; $('#cin').oninput = applyInp; $('#cout').oninput = applyInp;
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
