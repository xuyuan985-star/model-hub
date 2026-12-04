/* arena.js — 榜单·智能体榜（Arena 的 Agent Arena Index）：综合指数、分项、使用信号、每任务成本。
 * 数据：web/seed/arena.json，由 tools/build-arena.py 从 Arena 官方数据集生成；详情页另挂一条中文综合。ES2019，面向 Chrome 91 WebView。
 */
(function (w) {
  'use strict';
  var C = w.Core, N = w.Norm, esc = C.esc;
  var D = null;   // 页面、状态与公共工具，由 app.js 通过 registerView 注入
  var A = {};

  // Arena 厂商代号 → 显示名（与 LOGOS、国产名单、主流厂商对齐）
  var ORG = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google', meta: 'Meta', xai: 'SpaceXAI', alibaba: 'Alibaba', tencent: 'Tencent', moonshot: 'Kimi', zai: 'Z AI', minimax: 'MiniMax', deepseek: 'DeepSeek', mistral: 'Mistral', nvidia: 'NVIDIA', amazon: 'Amazon', xiaomi: 'Xiaomi', stepfun: 'StepFun', upstage: 'Upstage', reflection: 'Reflection', thinky: 'Thinky' };
  function orgName(o) { return ORG[o] || (o ? o.charAt(0).toUpperCase() + o.slice(1) : '未知'); }

  // 榜单定义：f 为数据字段；pct 为小数位（字段是比例，展示成百分比）；low 为越低越好
  var BOARDS = [
    { k: 'idx', n: '综合指数', f: 'idx', grp: '综合', u: '指数' },
    { k: 'work', n: '工作', f: 'work', grp: '分项', u: '指数' },
    { k: 'code', n: '编程', f: 'code', grp: '分项', u: '指数' },
    { k: 'chat', n: '对话', f: 'chat', grp: '分项', u: '指数' },
    { k: 'task', n: '任务完成', f: 'task', grp: '分项', u: '指数' },
    { k: 'net', n: '净改进率', f: 'net', grp: '信号', pct: 1 },
    { k: 'praise', n: '好评率', f: 'praise', grp: '信号', pct: 1 },
    { k: 'steer', n: '可控性', f: 'steer', grp: '信号', pct: 1 },
    { k: 'bash', n: 'Bash 恢复率', f: 'bash', grp: '信号', pct: 1 },
    { k: 'halluc', n: '工具幻觉率', f: 'halluc', grp: '信号', pct: 2, low: true },
    { k: 'cost', n: '每任务成本', f: 'cost', grp: '成本', money: true, low: true, u: '每任务' },
    { k: 'tok', n: '每任务输出 token', f: 'tok', grp: '成本', tok: true, low: true, u: '每任务' }
  ];
  var GROUPS = ['综合', '分项', '信号', '成本'];
  var INLINE = ['idx', 'work', 'code', 'chat', 'task'];   // 榜单行直接露出；其余收进「更多榜单」

  function boardOf(k) { return BOARDS.filter(function (b) { return b.k === k; })[0] || BOARDS[0]; }
  /** 智能体榜用独立的榜单键（st.metric 归 Artificial Analysis 大语言榜用），互不串台 */
  function curBoard() { return boardOf(D.st.arenaMetric || 'idx'); }
  function pickBoard(k) { D.st.arenaMetric = k; D.st.rankLimit = 60; }
  function val(m, b) { return m[b.f]; }
  function isOpen(m) { return !!m.lic && m.lic !== 'Proprietary'; }
  function fmtVal(v, b) {
    if (b.money) return C.money(v);
    if (b.tok) return v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : Math.round(v / 1000) + 'K';
    if (b.pct) return (v * 100).toFixed(b.pct) + '%';
    return String(Math.round(v));
  }
  function fmtPct(v, nd) { return v == null ? '—' : (v * 100).toFixed(nd == null ? 1 : nd) + '%'; }
  function fmtNum(v, nd) { return v == null ? '—' : (+v).toFixed(nd == null ? 1 : nd); }
  function fmtInt(v) { return v == null ? '—' : String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function fmtTok(v) { return v == null ? '—' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : Math.round(v / 1000) + 'K'; }
  function fmtCtx(n) { return !n ? '—' : n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + 'M' : Math.round(n / 1000) + 'K'; }
  // 条形长度：最好的一格占满，最差的留 10%
  function barPct(v, lo, hi, low) { if (!(hi > lo)) return 100; var t = (v - lo) / (hi - lo); return 10 + 90 * (low ? 1 - t : t); }
  function seal(n) { return '<span class="seal' + (n <= 3 ? ' top' : '') + '">' + n + '</span>'; }
  function logo(name, cls) {
    var f = w.LOGOS && w.LOGOS[name];
    if (!f) return '<i class="lg ph' + (cls ? ' ' + cls : '') + '">' + esc((name || '?').slice(0, 1)) + '</i>';
    return '<i class="lg' + (cls ? ' ' + cls : '') + '"><img src="assets/logos/' + f + '" alt="" loading="lazy"></i>';
  }
  function flag(org) { var src = w.CreatorFlag ? w.CreatorFlag.src(org) : ''; return src ? ' <img class="flag" src="' + src + '" alt="" loading="lazy">' : ''; }
  function searchBox(id, v, ph) {
    return '<div class="sbox"><input class="search" id="' + id + '" placeholder="' + esc(ph) + '" value="' + esc(v || '') + '">' +
      (v ? '<button class="sclr" data-clr="' + id + '" aria-label="清空">×</button>' : '') + '</div>';
  }
  function scopeOk(m, sc) { return w.Filters.scopeOk({ creatorName: orgName(m.org) }, sc); }
  /** 同名的 Artificial Analysis 模型（带价格、速度、上下文等规格）；找不到就返回 null */
  function aaMatch(m) {
    var aa = C.sources.aa && C.sources.aa.data;
    if (!aa || !N) return null;
    var k = N.modelKey(m.name), best = null;
    aa.models.forEach(function (x) {
      if (N.modelKey(x.releaseName || x.name) !== k) return;
      if (!best || (x.intelligenceIndex || 0) > (best.intelligenceIndex || 0)) best = x;
    });
    return best;
  }

  // ---------- 榜单页 ----------
  A.view = function (topSeg) {
    var page = D.page, st = D.st, src = C.sources.arena, d = src && src.data;
    if (!d || !d.models || !d.models.length) {
      page.innerHTML = topSeg + '<div class="empty"><b>正在获取智能体榜</b><p>联网完成后会自动显示</p></div>';
      D.bindSeg('.seg', 'data-rm', 'rankMode');
      return;
    }
    var F = w.Filters, b = curBoard(), sc = st.scope || 'all';
    var cnt = {};
    d.models.forEach(function (m) { var o = orgName(m.org); cnt[o] = (cnt[o] || 0) + 1; });
    var tops = F.TIER1.filter(function (n) { return cnt[n]; });
    var rest = Object.keys(cnt).filter(function (n) { return tops.indexOf(n) < 0; })
      .sort(function (x, y) { return (cnt[y] - cnt[x]) || (x < y ? -1 : 1); });
    if (st.creator && !cnt[st.creator]) st.creator = '';

    var rows = d.models.filter(function (m) { return val(m, b) != null && scopeOk(m, sc); });
    if (st.creator) rows = rows.filter(function (m) { return orgName(m.org) === st.creator; });
    if (st.favOnly) rows = rows.filter(function (m) { return D.isFav(m.name); });
    if (st.q) { var q = st.q.toLowerCase(); rows = rows.filter(function (m) { return (m.name + ' ' + orgName(m.org)).toLowerCase().indexOf(q) >= 0; }); }
    rows.sort(function (x, y) { return b.low ? val(x, b) - val(y, b) : val(y, b) - val(x, b); });
    var lo = Infinity, hi = -Infinity;
    rows.forEach(function (m) { var v = val(m, b); if (v < lo) lo = v; if (v > hi) hi = v; });
    var shown = rows.slice(0, st.rankLimit || 60);

    // 厂商行：自选 + 全部 + 主流厂商（带 logo）+ 更多；当前选中的冷门厂商临时排到最前
    var vchips = '<button class="vchip txt star' + (st.favOnly ? ' on' : '') + '" id="fav">★ 自选</button>' +
      '<button class="vchip txt' + (!st.creator ? ' on' : '') + '" data-cr="">全部厂商</button>' +
      (st.creator && tops.indexOf(st.creator) < 0 ? '<button class="vchip on" data-cr="' + esc(st.creator) + '">' + logo(st.creator) + esc(st.creator) + '</button>' : '') +
      tops.map(function (c) { return '<button class="vchip' + (c === st.creator ? ' on' : '') + '" data-cr="' + esc(c) + '">' + logo(c) + esc(c) + '</button>'; }).join('') +
      (rest.length ? '<button class="vchip more" id="moreV">更多 ' + rest.length + ' 家 ›</button>' : '');
    // 榜单行：常用榜直接露出，其余收进「更多榜单」；当前选中的冷门榜临时排到最前
    var inl = INLINE.map(boardOf);
    if (inl.indexOf(b) < 0) inl.push(b);
    var bchips = inl.map(function (x) { return '<button class="chip' + (x.k === b.k ? ' on' : '') + '" data-m="' + x.k + '">' + esc(x.n) + '</button>'; }).join('') +
      '<button class="chip more" id="moreB">更多榜单 ›</button>';

    var html = topSeg +
      '<div class="tools">' + searchBox('q', st.q, '搜索模型或厂商') + F.scopeHtml(sc) + '</div>' +
      '<div class="vchips">' + vchips + '</div>' +
      '<div class="chips">' + bchips + '</div>';

    if (!shown.length) {
      html += '<div class="empty"><b>' + (st.favOnly ? '这里还没有自选模型' : '没有符合的模型') + '</b>' +
        (st.favOnly ? '<p>点开任意模型，选「加入自选」即可收藏。</p>' : '') +
        '<div class="btns"><button class="btn sm" id="clrFil">清除筛选</button></div></div>';
    } else {
      html += '<div class="list">' + shown.map(function (m, i) {
        var v = val(m, b), fav = D.isFav(m.name), org = orgName(m.org);
        return '<button class="row ar-row' + (i < 3 ? ' pod pod-' + (i + 1) : '') + (fav ? ' fav' : '') + '" data-i="' + i + '">' +
          (fav ? '<i class="gdot"></i>' : '') + seal(i + 1) +
          '<div class="mid"><div class="nm">' + logo(org) + '<span class="nt">' + esc(m.name) + '</span></div>' +
          '<div class="sub">' + esc(org) + flag(org) + (isOpen(m) ? ' · 开源' : '') + (m.sess != null ? ' · ' + fmtInt(m.sess) + ' 次会话' : '') + '</div>' +
          '<div class="bar-track"><div class="bar" style="width:' + barPct(v, lo, hi, b.low).toFixed(1) + '%"></div></div></div>' +
          '<div class="val">' + fmtVal(v, b) + (b.u ? '<small>' + b.u + '</small>' : '') + '</div></button>';
      }).join('') + '</div>';
    }
    if (rows.length > shown.length) html += '<div class="morewrap"><button class="btn sm" id="moreRank">再看 ' + Math.min(40, rows.length - shown.length) + ' 个</button></div>';
    html += '<p class="foot">共 ' + rows.length + ' 个模型 · 数据来自 Arena 智能体榜' + (d.meta && d.meta.updated ? ' · 更新于 ' + esc(d.meta.updated) : '') + '</p>';

    page.innerHTML = html;
    D.bindSeg('.seg', 'data-rm', 'rankMode');
    page.querySelector('.chips').addEventListener('click', function (e) {
      var x = e.target.closest('[data-m]'); if (!x) return;
      pickBoard(x.getAttribute('data-m')); D.render();
    });
    page.querySelector('#moreB').onclick = function () { boardDlg(); };
    var mv = page.querySelector('#moreV');
    if (mv) mv.onclick = function () { vendorDlg(tops, rest, cnt); };
    page.querySelector('#q').addEventListener('input', D.debounce(function (e) {
      st.q = e.target.value; var pos = e.target.selectionStart; D.render();
      var q2 = page.querySelector('#q'); if (q2) { q2.focus(); q2.setSelectionRange(pos, pos); }
    }, 250));
    var clr = page.querySelector('[data-clr="q"]');
    if (clr) clr.onclick = function () { st.q = ''; D.render(); };
    page.querySelector('.mseg').addEventListener('click', function (e) {
      var x = e.target.closest('[data-scp]'); if (x) { st.scope = x.getAttribute('data-scp'); st.rankLimit = 60; D.render(); }
    });
    page.querySelector('#fav').onclick = function () { st.favOnly = !st.favOnly; st.rankLimit = 60; D.render(); };
    page.querySelector('.vchips').addEventListener('click', function (e) {
      var x = e.target.closest('[data-cr]'); if (x) { st.creator = x.getAttribute('data-cr'); st.rankLimit = 60; D.render(); }
    });
    var cf = page.querySelector('#clrFil');
    if (cf) cf.onclick = function () { st.q = ''; st.creator = ''; st.favOnly = false; st.scope = 'all'; st.rankLimit = 60; D.render(); };
    var mr = page.querySelector('#moreRank');
    if (mr) mr.onclick = function () { st.rankLimit += 40; D.render(); };
    var lst = page.querySelector('.list');
    if (lst) lst.addEventListener('click', function (e) {
      var x = e.target.closest('[data-i]'); if (x) A.sheet(shown[+x.getAttribute('data-i')]);
    });
  };

  /** 更多榜单：按用途分组，点哪个切到哪个 */
  function boardDlg() {
    var cur = (D.st.arenaMetric || 'idx');
    var html = '<h3>全部榜单</h3><p class="dsub">按用途分组，点哪个切到哪个</p>';
    GROUPS.forEach(function (g) {
      var list = BOARDS.filter(function (x) { return x.grp === g; });
      html += '<p class="dgrp">' + esc(g) + '</p><div class="dgrid">' + list.map(function (x) {
        return '<button class="chip' + (x.k === cur ? ' on' : '') + '" data-m="' + x.k + '">' + esc(x.n) + '</button>';
      }).join('') + '</div>';
    });
    html += '<div class="dbtns"><button class="btn" id="bdCl">关闭</button></div>';
    D.openDlg(html, function (dl) {
      dl.onclick = function (e) {
        var x = e.target.closest('[data-m]');
        if (x) { pickBoard(x.getAttribute('data-m')); D.closeDlg(); D.render(); D.page.scrollTop = 0; return; }
        if (e.target.id === 'bdCl') D.closeDlg();
      };
    }, 'wide');
  }

  /** 选择厂商：主流厂商在上，其余按模型数量排在下 */
  function vendorDlg(tops, rest, cnt) {
    var cur = D.st.creator;
    function cell(c) { return '<button class="vcell' + (c === cur ? ' on' : '') + '" data-cr="' + esc(c) + '">' + logo(c) + '<b>' + esc(c) + '</b><em>' + cnt[c] + '</em></button>'; }
    D.openDlg('<h3>选择厂商</h3>' +
      (tops.length ? '<p class="dsub">主流厂商</p><div class="vgrid">' + tops.map(cell).join('') + '</div>' : '') +
      (rest.length ? '<p class="dsub" style="margin-top:12px">其他厂商（按模型数量）</p><div class="vgrid">' + rest.map(cell).join('') + '</div>' : '') +
      '<div class="dbtns"><button class="btn" id="vClr">不限厂商</button><button class="btn" id="vCl">关闭</button></div>', function (dl) {
      dl.onclick = function (e) {
        var x = e.target.closest('[data-cr]');
        if (x) { D.st.creator = x.getAttribute('data-cr'); D.st.rankLimit = 60; D.closeDlg(); D.render(); return; }
        if (e.target.id === 'vClr') { D.st.creator = ''; D.st.rankLimit = 60; D.closeDlg(); D.render(); }
        if (e.target.id === 'vCl') D.closeDlg();
      };
    });
  }

  // ---------- 模型详情（智能体榜的一条） ----------
  A.sheet = function (m) {
    if (!m) return;
    var aa = aaMatch(m), cn = w.CnBench && w.CnBench.lookup ? w.CnBench.lookup(m.name) : null;
    var half = (m.idxHi != null && m.idxLo != null) ? Math.round((m.idxHi - m.idxLo) / 2) : null;
    var org = orgName(m.org);
    function kv(k, v) { return '<div class="kv"><span>' + esc(k) + '</span><span>' + v + '</span></div>'; }
    function sec(t) { return '<div class="sec" style="padding-left:0">' + esc(t) + '</div>'; }
    var html = '<h2 class="h2lg">' + logo(org, 'lg2') + '<span>' + esc(m.name) + '</span></h2>' +
      '<p class="mut" style="margin:-4px 0 8px;font-size:12.5px">' + esc(org) + (m.lic ? ' · ' + esc(m.lic) : '') + '</p>' +
      sec('Agent 能力') +
      kv('综合指数', fmtVal(m.idx, BOARDS[0]) + ' <small>第 ' + (m.rank != null ? m.rank : '—') + ' 名' + (half != null ? ' · ±' + half : '') + '</small>') +
      kv('工作', fmtNum(m.work, 0)) + kv('编程', fmtNum(m.code, 0)) + kv('对话', fmtNum(m.chat, 0)) + kv('任务完成', fmtNum(m.task, 0)) +
      sec('使用信号') +
      kv('净改进率', fmtPct(m.net)) + kv('好评率', fmtPct(m.praise)) + kv('可控性', fmtPct(m.steer)) + kv('Bash 恢复率', fmtPct(m.bash)) + kv('工具幻觉率（越低越好）', fmtPct(m.halluc, 2)) +
      sec('每任务（中位数）') +
      kv('成本', m.cost != null ? C.money(m.cost) : '—') + kv('输出 token', fmtTok(m.tok)) + kv('会话数', fmtInt(m.sess));
    if (cn) html += sec('中文评测') + kv('中文综合（非线 ReLE）', fmtNum(cn.total));
    if (aa) {
      html += sec('规格') +
        kv('输出速度', aa.outputTokensPerSecond != null ? fmtNum(aa.outputTokensPerSecond, 0) + ' 字/秒' : '—') +
        kv('首字延迟', aa.timeToFirstTokenSeconds != null ? fmtNum(aa.timeToFirstTokenSeconds) + ' 秒' : '—') +
        kv('上下文窗口', fmtCtx(aa.contextWindowTokens));
    }
    var p = D.findPrice(aa || { releaseName: m.name, shortName: m.name });
    if (p.length) html += sec('各平台报价（每百万字）') + p.map(function (x) { return kv(x.pn, C.money(x.i) + ' / ' + C.money(x.o)); }).join('');
    html += '<div class="btns"><button class="btn main" id="fv">' + (D.isFav(m.name) ? '移出自选' : '加入自选') + '</button>' +
      '<button class="btn" id="op">官网榜单</button><button class="btn" id="cl">关闭</button></div>';
    D.openSheet(html, function (el) {
      el.querySelector('#fv').onclick = function () { D.toggleFav(m.name); D.closeSheet(); D.render(); D.toast(D.isFav(m.name) ? '已加入自选' : '已移出自选'); };
      el.querySelector('#op').onclick = function () { w.Native.openUrl('https://arena.ai/leaderboard/agent'); };
      el.querySelector('#cl').onclick = function () { D.closeSheet(); };
    });
  };

  A.registerView = function (opt) { D = opt; return A; };
  w.Arena = A;
})(window);
