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
  var INLINE = ['idx', 'work', 'code', 'chat', 'task'];   // 榜单页默认露出的几个；全部榜单在「筛选」面板里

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

  // ---------- 档位折叠（复用「更多 › 榜单档位」偏好：只留每个模型的最高档） ----------
  function baseName(n) { return String(n || '').replace(/\s*\(([^()]*)\)\s*$/, '').trim(); }
  /** 同名多档（Max / xHigh / High / Medium / Low）只留综合指数最高的一档，其余折叠 */
  function dedupeTiers(ms) {
    var best = {};
    ms.forEach(function (m) {
      var k = baseName(m.name), a = m.idx == null ? -Infinity : m.idx, b = best[k] ? (best[k].idx == null ? -Infinity : best[k].idx) : -Infinity;
      if (!best[k] || a > b) best[k] = m;
    });
    return ms.filter(function (m) { return best[baseName(m.name)] === m; });
  }
  function allTiersOn() { return !C.settings.aaDedupe; }
  var TIER_ZH = { max: '最高档', xhigh: '极高档', high: '高档', medium: '中档', low: '低档' };
  function tierOf(m) {
    var mm = String(m.name || '').match(/\(([^()]+)\)\s*$/);
    if (!mm) return '';
    var raw = mm[1].split(',')[0].trim();
    return TIER_ZH[raw.toLowerCase()] || raw;
  }
  /** 同名多档的全部模型（按综合指数从高到低），用于详情页切档 */
  function tiersOf(m) {
    var d = C.sources.arena && C.sources.arena.data; if (!d || !d.models) return [];
    var b = baseName(m.name);
    return d.models.filter(function (x) { return baseName(x.name) === b; })
      .sort(function (x, y) { return (y.idx == null ? -Infinity : y.idx) - (x.idx == null ? -Infinity : x.idx); });
  }

  // ---------- 线条图标（24 栅格、1.8 线宽、currentColor，与设计场景页同一套画法） ----------
  var ICON = {
    idx: '<path d="m12 3 2.6 5.6 6 .8-4.4 4.2 1.1 6-5.3-3-5.3 3 1.1-6L3.4 9.4l6-.8z"/>',
    work: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8.5 7V5.5A1.5 1.5 0 0 1 10 4h4a1.5 1.5 0 0 1 1.5 1.5V7M3 12.5h18"/>',
    code: '<path d="m8.5 7.5-4.5 4.5 4.5 4.5m7-9 4.5 4.5-4.5 4.5M13.5 5l-3 14"/>',
    chat: '<path d="M20.5 12.5a7.5 7.5 0 0 1-7.5 7.5H8l-4.5 3v-5.2A7.5 7.5 0 0 1 11 5h2a7.5 7.5 0 0 1 7.5 7.5z"/>',
    task: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="m8 12 3 3 5-6"/>',
    net: '<path d="M3.5 17.5 9 12l3.5 3.5L20.5 7"/><path d="M15 7h5.5v5.5"/>',
    praise: '<path d="M7 20.5v-9l3.8-6.3A1.8 1.8 0 0 1 13.8 5.3V9h4.4a2 2 0 0 1 2 2.4l-1.3 6.5a2 2 0 0 1-2 1.6H7z"/><path d="M7 11.5H4v9h3"/>',
    steer: '<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10" cy="17" r="2"/>',
    bash: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7.5 9.5 3 2.5-3 2.5M13 15h4"/>',
    halluc: '<path d="M12 4.5 3 19.5h18z"/><path d="M12 10v4.2m0 2.6v.4"/>',
    cost: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v10M9.8 9.6h3.6a1.7 1.7 0 0 1 0 3.4h-2.8a1.7 1.7 0 0 0 0 3.4h3.6"/>',
    tok: '<path d="M13 3 5.5 13.5H11L10 21l8-11h-5.5z"/>',
    sess: '<path d="M4 5h16v11H9.5L5 20v-4H4z"/>',
    spec: '<rect x="3.5" y="5" width="17" height="11" rx="1.5"/><path d="M8.5 20h7M12 16v4"/>'
  };
  function ico(k, px) {
    return '<svg width="' + px + '" height="' + px + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none">' + (ICON[k] || '') + '</svg>';
  }
  // 详情页指标行左侧图标（按行名取，没有的走通用图标）
  var SIGN_ICON = {
    '成本': 'cost', '输出 token': 'tok', '会话数': 'sess',
    '输出速度': 'tok', '首字延迟': 'steer', '上下文窗口': 'spec'
  };

  // ---------- 能力定位（百分位） ----------
  /** 数值在数组里的百分位（1~99）；lowBetter=true 表示越小越好 */
  function pctRank(arr, v, low) {
    if (v == null || !arr.length) return null;
    var beat = 0;
    for (var i = 0; i < arr.length; i++) if (low ? arr[i] >= v : arr[i] <= v) beat++;
    return Math.max(1, Math.min(99, Math.round(100 * beat / arr.length)));
  }
  /** 基准池：全榜只留最高档，和榜单「只留最高档」口径一致 */
  function pool() {
    var d = C.sources.arena && C.sources.arena.data;
    return d && d.models ? dedupeTiers(d.models) : [];
  }
  function poolArr(p, f) {
    var out = [];
    p.forEach(function (x) { if (x[f] != null) out.push(x[f]); });
    return out;
  }
  function toneOf(pr) { return pr == null ? 'mute' : pr >= 75 ? 'zhu' : pr >= 45 ? 'dian' : 'mute'; }
  function toneGood(pr) { return pr == null ? 'mute' : pr >= 70 ? 'good' : pr <= 30 ? 'bad' : 'dian'; }

  // 四个常用方面：工作 / 编程 / 对话 / 任务完成（综合指数单独放头部）
  var CAPS = [
    { k: 'work', n: '工作', f: 'work' },
    { k: 'code', n: '编程', f: 'code' },
    { k: 'chat', n: '对话', f: 'chat' },
    { k: 'task', n: '任务完成', f: 'task' }
  ];
  function capCards(m, p) {
    return '<div class="ar-caps">' + CAPS.map(function (c) {
      var pr = pctRank(poolArr(p, c.f), m[c.f], false);
      return '<div class="ar-cap"><div class="ar-cap-hd"><i class="ar-ic">' + ico(c.k, 16) + '</i><span>' + esc(c.n) + '</span><b>' + fmtNum(m[c.f], 0) + '</b></div>' +
        '<div class="radar-track"><i class="t-' + toneOf(pr) + '" style="width:' + (pr == null ? 0 : pr) + '%"></i></div>' +
        '<div class="ar-cap-ft">' + (pr == null ? '暂无数据' : '超过 ' + pr + '% 模型') + '</div></div>';
    }).join('') + '</div>';
  }

  // 五维雷达：综合 / 工作 / 编程 / 对话 / 任务完成，虚线五边形是全榜中位（百分位 50）
  var AXES = [['idx', '综合'], ['work', '工作'], ['code', '编程'], ['chat', '对话'], ['task', '任务完成']];
  function radarSvg(m, p) {
    var cx = 140, cy = 96, R = 52, n = AXES.length;
    function at(i, r) { var t = -Math.PI / 2 + i * 2 * Math.PI / n; return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; }
    function ps(i, r) { var q = at(i, r); return q[0].toFixed(1) + ',' + q[1].toFixed(1); }
    var rings = [0.25, 0.5, 0.75, 1].map(function (q) {
      var s = [];
      for (var j = 0; j < n; j++) s.push(ps(j, R * q));
      return '<polygon points="' + s.join(' ') + '"/>';
    }).join('');
    var spokes = '';
    for (var i = 0; i < n; i++) { var e = at(i, R); spokes += '<line x1="' + cx + '" y1="' + cy + '" x2="' + e[0].toFixed(1) + '" y2="' + e[1].toFixed(1) + '"/>'; }
    var mid = [];
    for (var k = 0; k < n; k++) mid.push(ps(k, R * 0.5));
    var val = [], dots = '', labs = '';
    AXES.forEach(function (ax, i) {
      var pr = pctRank(poolArr(p, ax[0]), m[ax[0]], false);
      var q = at(i, R * ((pr == null ? 0 : pr) / 100));
      val.push(q[0].toFixed(1) + ',' + q[1].toFixed(1));
      dots += '<circle class="ar-rd" cx="' + q[0].toFixed(1) + '" cy="' + q[1].toFixed(1) + '" r="2.3"/>';
      var l = at(i, R + 14), cos = Math.cos(-Math.PI / 2 + i * 2 * Math.PI / n);
      var anchor = Math.abs(cos) < 0.2 ? 'middle' : (cos > 0 ? 'start' : 'end');
      var dy = cos < -0.9 ? -2 : (cos > 0.9 ? 7 : 4);
      labs += '<text x="' + l[0].toFixed(1) + '" y="' + (l[1] + dy).toFixed(1) + '" text-anchor="' + anchor + '">' + esc(ax[1]) + ' <tspan class="v">' + fmtNum(m[ax[0]], 0) + '</tspan></text>';
    });
    return '<svg class="ar-radar" viewBox="0 0 280 180" role="img" aria-label="五维能力雷达图">' +
      '<g class="ar-rg">' + rings + '</g><g class="ar-ra">' + spokes + '</g>' +
      '<polygon class="ar-rm" points="' + mid.join(' ') + '"/>' +
      '<polygon class="ar-rv" points="' + val.join(' ') + '"/>' + dots +
      '<g class="ar-rl">' + labs + '</g></svg>';
  }

  // 使用信号：图标 + 名称 + 相对位置条 + 原始数值
  var SIGNS = [
    { k: 'net', n: '净改进率', f: 'net', low: false, tip: '改完比原来更好' },
    { k: 'praise', n: '好评率', f: 'praise', low: false, tip: '用户愿意推荐' },
    { k: 'steer', n: '可控性', f: 'steer', low: false, tip: '听得懂要求' },
    { k: 'bash', n: 'Bash 恢复率', f: 'bash', low: false, tip: '命令出错能自己救回' },
    { k: 'halluc', n: '工具幻觉率', f: 'halluc', low: true, tip: '越低越好' }
  ];
  function sigRows(m, p) {
    return SIGNS.map(function (s) {
      var pr = pctRank(poolArr(p, s.f), m[s.f], s.low);
      return '<div class="ar-sig"><i class="ar-ic">' + ico(s.k, 16) + '</i>' +
        '<span class="nm">' + esc(s.n) + '<small>' + esc(s.tip) + '</small></span>' +
        '<span class="radar-track"><i class="t-' + toneGood(pr) + '" style="width:' + (pr == null ? 0 : pr) + '%"></i></span>' +
        '<b class="val">' + fmtPct(m[s.f], s.f === 'halluc' ? 2 : 1) + '</b></div>';
    }).join('');
  }

  /** 中文评测（ReLE）：总分一行 + 八个分项压成两列迷你条，不再堆八行文字 */
  function cnBlock(cn) {
    var src = C.sources.cn_bench, dims = (src && src.data && src.data.dims) || [];
    var rows = dims.map(function (d) { return { n: d.name, v: cn[d.key] }; }).filter(function (x) { return x.v != null; });
    rows.sort(function (a, b) { return b.v - a.v; });
    var html = '<div class="kv"><span class="ar-k">' + ico('idx', 15) + '中文综合（非线 ReLE）</span><span>' + fmtNum(cn.total) + '</span></div>';
    if (rows.length) {
      html += '<div class="ar-dims">' + rows.map(function (x) {
        return '<div class="ar-dim"><span>' + esc(x.n) + '</span><b>' + fmtNum(x.v) + '</b>' +
          '<span class="radar-track"><i class="t-' + (x.v >= 85 ? 'zhu' : x.v >= 70 ? 'dian' : 'mute') + '" style="width:' + Math.max(0, Math.min(100, x.v)).toFixed(0) + '%"></i></span></div>';
      }).join('') + '</div>';
    }
    return html;
  }

  /** 厂商统计（与榜单同口径：只留最高档）：cnt 计数、tops 主流厂商、rest 其余按模型数排 */
  function vendorStats() {
    var d = C.sources.arena && C.sources.arena.data;
    var base = d && d.models ? (allTiersOn() ? d.models : dedupeTiers(d.models)) : [];
    var F = w.Filters, cnt = {};
    base.forEach(function (m) { var o = orgName(m.org); cnt[o] = (cnt[o] || 0) + 1; });
    var tops = F.TIER1.filter(function (n) { return cnt[n]; });
    var rest = Object.keys(cnt).filter(function (n) { return tops.indexOf(n) < 0; })
      .sort(function (x, y) { return (cnt[y] - cnt[x]) || (x < y ? -1 : 1); });
    return { cnt: cnt, tops: tops, rest: rest, all: tops.concat(rest) };
  }

  // ---------- 榜单页 ----------
  A.view = function (topSeg) {
    var page = D.page, st = D.st, src = C.sources.arena, d = src && src.data;
    if (!d || !d.models || !d.models.length) {
      // 加载态与其余榜单页同一套（.sp-load 三点脉冲在 subpage-mine.css 里是全局类）
      page.innerHTML = '<div class="rk-tabs">' + topSeg + '</div>' + '<div class="empty"><div class="sp-load"><i></i><i></i><i></i></div><b>正在获取智能体榜</b><p>首次打开会联网拉取，之后直接读本地快照。</p></div>';
      D.bindSeg('.seg', 'data-rm', 'rankMode');
      return;
    }
    var F = w.Filters, b = curBoard(), sc = st.scope || 'all';
    // 「只留最高档」：同名多档（Max / xHigh / High / Medium / Low）折叠成综合指数最高的一档
    var base = allTiersOn() ? d.models : dedupeTiers(d.models);
    var hidden = d.models.length - base.length;
    var VS = vendorStats();
    var cnt = VS.cnt;
    if (st.creator && !cnt[st.creator]) st.creator = '';

    var rows = base.filter(function (m) { return val(m, b) != null && scopeOk(m, sc); });
    if (st.creator) rows = rows.filter(function (m) { return orgName(m.org) === st.creator; });
    if (st.favOnly) rows = rows.filter(function (m) { return D.isFav(m.name); });
    if (st.q) { var q = st.q.toLowerCase(); rows = rows.filter(function (m) { return (m.name + ' ' + orgName(m.org)).toLowerCase().indexOf(q) >= 0; }); }
    rows.sort(function (x, y) { return b.low ? val(x, b) - val(y, b) : val(y, b) - val(x, b); });
    var lo = Infinity, hi = -Infinity;
    rows.forEach(function (m) { var v = val(m, b); if (v < lo) lo = v; if (v > hi) hi = v; });
    var shown = rows.slice(0, st.rankLimit || 60);

    // 筛选按钮：有生效条件时高亮并带小红点
    var sum = [];
    if (sc !== 'all') sum.push(1);
    if (st.creator) sum.push(1);
    if (st.favOnly) sum.push(1);
    if (b.k !== 'idx') sum.push(1);

    var html =
      '<div class="rk-search">' + searchBox('q', st.q, '搜索模型或厂商') +
      '<button class="rk-fbtn' + (sum.length ? ' on' : '') + '" id="fBtn">' + ico('steer', 15) +
      '筛选' + (sum.length ? '<i class="rk-fdot"></i>' : '') + '</button></div>' +
      '<div class="rk-tabs">' + topSeg + '</div>';

    if (!shown.length) {
      html += '<div class="empty"><b>' + (st.favOnly ? '这里还没有自选模型' : '没有符合的模型') + '</b>' +
        (st.favOnly ? '<p>点开任意模型，选「加入自选」即可收藏。</p>' : '') +
        '<div class="btns"><button class="btn sm" id="clrFil">清除筛选</button></div></div>';
    } else {
      html += '<div class="list">' + shown.map(function (m, i) {
        var v = val(m, b), fav = D.isFav(m.name), org = orgName(m.org);
        return '<button class="row ar-row' + (i < 3 ? ' pod pod-' + (i + 1) : '') + (fav ? ' fav' : '') + '" data-i="' + i + '">' +
          (fav ? '<i class="gdot"></i>' : '') + seal(i + 1) +
          '<div class="mid"><div class="nm">' + logo(org) + '<span class="nt">' + esc(baseName(m.name)) + '</span></div>' +
          '<div class="sub">' + esc(org) + flag(org) + (isOpen(m) ? ' · 开源' : '') + (m.sess != null ? ' · ' + fmtInt(m.sess) + ' 次会话' : '') + '</div>' +
          '<div class="bar-track"><div class="bar" style="width:' + barPct(v, lo, hi, b.low).toFixed(1) + '%"></div></div></div>' +
          '<div class="val">' + fmtVal(v, b) + (b.u ? '<small>' + b.u + '</small>' : '') + '</div></button>';
      }).join('') + '</div>';
    }
    if (rows.length > shown.length) html += '<div class="morewrap"><button class="btn sm" id="moreRank">再看 ' + Math.min(40, rows.length - shown.length) + ' 个</button></div>';
    html += '<p class="foot">共 ' + rows.length + ' 个模型 · 数据来自 Arena 智能体榜' + (d.meta && d.meta.updated ? ' · 更新于 ' + esc(d.meta.updated) : '') + '</p>';
    if (hidden > 0) html += '<p class="foot ar-foot">已折叠 ' + hidden + ' 个较低思考档位，<button class="linkbtn" id="tierOn">展开全部档位</button></p>';
    page.innerHTML = html;
    D.bindSeg('.seg', 'data-rm', 'rankMode');
    page.querySelector('#fBtn').onclick = function () { filterDlg(); };
    page.querySelector('#q').addEventListener('input', D.debounce(function (e) {
      st.q = e.target.value; var pos = e.target.selectionStart; D.render();
      var q2 = page.querySelector('#q'); if (q2) { q2.focus(); q2.setSelectionRange(pos, pos); }
    }, 250));
    var clr = page.querySelector('[data-clr="q"]');
    if (clr) clr.onclick = function () { st.q = ''; D.render(); };
    var cf = page.querySelector('#clrFil');
    if (cf) cf.onclick = function () { st.q = ''; st.creator = ''; st.favOnly = false; st.scope = 'all'; st.arenaMetric = 'idx'; st.rankLimit = 60; D.render(); };
    var mr = page.querySelector('#moreRank');
    if (mr) mr.onclick = function () { st.rankLimit += 40; D.render(); };
    var ton = page.querySelector('#tierOn');
    if (ton) ton.onclick = function () { C.saveSettings({ aaDedupe: false }); st.rankLimit = 60; D.render(); D.toast('已展开全部思考档位'); };
    var lst = page.querySelector('.list');
    if (lst) lst.addEventListener('click', function (e) {
      var x = e.target.closest('[data-i]'); if (x) A.sheet(shown[+x.getAttribute('data-i')]);
    });
  };

  /** 筛选面板：地区 / 厂商 / 榜单三排都收在这里；点一下立即生效并重渲染，面板不关，方便连选 */
  function filterDlg() {
    var st = D.st, F = w.Filters, VS = vendorStats();
    var b = curBoard(), sc = st.scope || 'all';
    function cell(c) {
      return '<button class="vcell' + (c === st.creator ? ' on' : '') + '" data-cr="' + esc(c) + '">' +
        logo(c) + '<b>' + esc(c) + '</b><em>' + VS.cnt[c] + '</em></button>';
    }
    var html = '<h3>筛选</h3>' +
      // 地区
      '<p class="dgrp">地区</p><div class="dgrid">' + F.SCOPES.map(function (s) {
        return '<button class="chip' + (s[0] === sc ? ' on' : '') + '" data-scp="' + s[0] + '">' + s[1] + '</button>';
      }).join('') + '</div>' +
      // 榜单（按用途分组）
      GROUPS.map(function (g) {
        return '<p class="dgrp">榜单 · ' + esc(g) + '</p><div class="dgrid">' + BOARDS.filter(function (x) { return x.grp === g; }).map(function (x) {
          return '<button class="chip' + (x.k === b.k ? ' on' : '') + '" data-m="' + x.k + '">' + esc(x.n) + '</button>';
        }).join('') + '</div>';
      }).join('') +
      // 厂商
      '<p class="dgrp">厂商</p><div class="dgrid">' +
      '<button class="chip' + (st.favOnly ? ' on' : '') + '" data-fav="1">★ 只看自选</button>' +
      '<button class="chip' + (!st.creator ? ' on' : '') + '" data-cr="">全部厂商</button></div>' +
      (VS.tops.length ? '<p class="dgrp">主流厂商</p><div class="vgrid">' + VS.tops.map(cell).join('') + '</div>' : '') +
      (VS.rest.length ? '<p class="dgrp">其他厂商（按模型数量）</p><div class="vgrid">' + VS.rest.map(cell).join('') + '</div>' : '') +
      // 档位：同名多档只留最高的一档
      '<p class="dgrp">思考档位</p><div class="dgrid">' +
      '<button class="chip' + (!allTiersOn() ? ' on' : '') + '" data-tier="top">只留最高档</button>' +
      '<button class="chip' + (allTiersOn() ? ' on' : '') + '" data-tier="all">展开全部档位</button></div>' +
      '<div class="dbtns"><button class="btn" id="fClr">清除筛选</button><button class="btn main" id="fCl">完成</button></div>';
    D.openDlg(html, function (dl) {
      // 每次点选后整块重画，勾选状态跟着变
      function repaint() { D.closeDlg(); filterDlg(); }
      dl.onclick = function (e) {
        var x;
        if ((x = e.target.closest('[data-scp]'))) { st.scope = x.getAttribute('data-scp'); st.rankLimit = 60; D.render(); repaint(); return; }
        if ((x = e.target.closest('[data-m]'))) { pickBoard(x.getAttribute('data-m')); D.render(); repaint(); return; }
        if ((x = e.target.closest('[data-cr]'))) { st.creator = x.getAttribute('data-cr'); st.rankLimit = 60; D.render(); repaint(); return; }
        if (e.target.closest('[data-fav]')) { st.favOnly = !st.favOnly; st.rankLimit = 60; D.render(); repaint(); return; }
        if ((x = e.target.closest('[data-tier]'))) {
          var top = x.getAttribute('data-tier') === 'top';
          if (!!C.settings.aaDedupe === top) return;
          C.saveSettings({ aaDedupe: top }); st.rankLimit = 60; D.render(); repaint();
          D.toast(top ? '只显示每个模型的最高档' : '已展开全部思考档位');
          return;
        }
        if (e.target.id === 'fClr') { st.q = ''; st.creator = ''; st.favOnly = false; st.scope = 'all'; st.arenaMetric = 'idx'; st.rankLimit = 60; D.render(); repaint(); return; }
        if (e.target.id === 'fCl') D.closeDlg();
      };
    }, 'wide');
  }

  // ---------- 模型详情（智能体榜的一条） ----------
  A.sheet = function (m, inPlace) {
    if (!m) return;
    var aa = aaMatch(m), cn = w.CnBench && w.CnBench.lookup ? w.CnBench.lookup(m.name) : null;
    var half = (m.idxHi != null && m.idxLo != null) ? Math.round((m.idxHi - m.idxLo) / 2) : null;
    var org = orgName(m.org);
    function kv(k, v) { return '<div class="kv"><span class="ar-k">' + ico(SIGN_ICON[k] || 'spec', 15) + esc(k) + '</span><span>' + v + '</span></div>'; }
    function sec(t, ic) { return '<div class="sec ar-sec" style="padding-left:0">' + (ic ? ico(ic, 15) : '') + esc(t) + '</div>'; }
    var P = pool();
    var pr = P.length ? pctRank(poolArr(P, 'idx'), m.idx, false) : null;
    var tier = tierOf(m);
    var html = '<h2 class="h2lg">' + logo(org, 'lg2') + '<span>' + esc(m.name) + '</span></h2>' +
      '<p class="mut" style="margin:-4px 0 10px;font-size:12.5px">' + esc(org) + (m.lic ? ' · ' + esc(m.lic) : '') +
      (tier ? ' · <span class="ar-tier">' + esc(tier) + '</span>' : '') + '</p>' +
      // 头部：综合指数大字 + 名次 + 置信区间 + 全榜百分位
      '<div class="ar-hero"><div class="ar-hero-l"><i class="ar-ic">' + ico('idx', 18) + '</i><b>' + fmtVal(m.idx, BOARDS[0]) + '</b><small>综合指数</small></div>' +
      '<div class="ar-hero-r"><span>第 ' + (m.rank != null ? m.rank : '—') + ' 名' + (half != null ? ' · ±' + half : '') + '</span>' +
      '<span>' + (pr == null ? '' : '超过全榜 ' + pr + '% 模型') + '</span>' +
      '<span>' + (m.sess != null ? fmtInt(m.sess) + ' 次会话' : '') + '</span></div></div>' +
      // 五维雷达：一眼看出强在哪
      '<div class="ar-chart">' + radarSvg(m, P) +
      '<p class="ar-legend"><i class="ar-lg ar-lg-v"></i>这个模型<i class="ar-lg ar-lg-m"></i>全榜中位</p></div>' +
      // 四个常用方面：图标 + 分数 + 位置条
      sec('主要能力', 'idx') + capCards(m, P) +
      // 使用信号：图标化，不堆文字
      sec('使用信号', 'steer') + '<div class="ar-sigs">' + sigRows(m, P) + '</div>' +
      sec('每任务（中位数）', 'cost') +
      kv('成本', m.cost != null ? C.money(m.cost) : '—') + kv('输出 token', fmtTok(m.tok)) + kv('会话数', fmtInt(m.sess));
    if (cn) html += sec('中文评测', 'praise') + cnBlock(cn);
    if (aa) {
      html += sec('规格', 'spec') +
        kv('输出速度', aa.outputTokensPerSecond != null ? fmtNum(aa.outputTokensPerSecond, 0) + ' 字/秒' : '—') +
        kv('首字延迟', aa.timeToFirstTokenSeconds != null ? fmtNum(aa.timeToFirstTokenSeconds) + ' 秒' : '—') +
        kv('上下文窗口', fmtCtx(aa.contextWindowTokens));
    }
    // 思考档位：点一下原地换档，整张数值跟着变
    var ts = tiersOf(m);
    if (ts.length > 1) {
      html += sec('思考档位', 'steer') + '<div class="tiers" id="atv">' + ts.map(function (x) {
        return '<button class="tier' + (x.name === m.name ? ' on' : '') + '" data-n="' + esc(x.name) + '">' +
          '<span class="tier-n">' + esc(tierOf(x) || '标准') + '</span>' +
          '<span class="tier-s">' + fmtVal(x.idx, BOARDS[0]) + ' 综合' +
          (x.rank != null ? ' · 第 ' + x.rank + ' 名' : '') + '</span></button>';
      }).join('') + '</div>';
    }
    var p = D.findPrice(aa || { releaseName: m.name, shortName: m.name });
    if (p.length) {
      html += sec('各平台报价 · 最划算的 ' + p.length + ' 家', 'cost') + '<div class="prcs">' + p.map(function (x) {
        return '<div class="kv prc' + (x.cheapest ? ' prc-best' : '') + '"><span class="prc-n ar-k">' + ico('cost', 15) +
          (x.cheapest ? '<i class="prc-tag">最低</i>' : '') + esc(x.pn) +
          '<small>' + (x.rd ? esc(String(x.rd).slice(0, 7)) : '未标注日期') + ' · 混合 ' + C.money(x.b) + '</small></span>' +
          '<span>' + C.money(x.i) + ' / ' + C.money(x.o) + '</span></div>';
      }).join('') + '</div>';
    }
    // 主操作是「实测效果」（应用内查看器）；Arena 榜单页只是通用入口，降为次级 ghost。
    // Viewer 没加载出来、或者这个模型在 Artificial Analysis 里匹配不到详情页时，退回只有一个「官网榜单」
    var hasViewer = !!(w.Viewer && w.Viewer.openDemo) && !!(aa && aa.url);
    html += '<div class="btns"><button class="btn main" id="fv">' + (D.isFav(m.name) ? '移出自选' : '加入自选') + '</button>' +
      (hasViewer ? '<button class="btn main" id="op">实测效果</button><button class="btn ghost" id="opExt">官网榜单</button>'
        : '<button class="btn" id="op">官网榜单</button>') +
      '<button class="btn" id="cl">关闭</button></div>';
    function mount(el) {
      if (w.Chat) w.Chat.offerModel(el,m.name,D.closeSheet);
      el.querySelector('#fv').onclick = function () { D.toggleFav(m.name); D.closeSheet(); D.render(); D.toast(D.isFav(m.name) ? '已加入自选' : '已移出自选'); };
      el.querySelector('#op').onclick = function () {
        if (w.Viewer && w.Viewer.openDemo && aa && aa.url) { w.Viewer.openDemo(aa); return; }
        w.Native.openUrl('https://arena.ai/leaderboard/agent');
      };
      var opExt = el.querySelector('#opExt');
      if (opExt) opExt.onclick = function () { w.Native.openUrl('https://arena.ai/leaderboard/agent'); };
      el.querySelector('#cl').onclick = function () { D.closeSheet(); };
      var tv = el.querySelector('#atv');
      if (tv) tv.onclick = function (e) {
        var b = e.target.closest('[data-n]'); if (!b) return;
        var nm = b.getAttribute('data-n');
        if (nm === m.name) return;
        var all = C.sources.arena.data.models, nx = null;
        for (var i = 0; i < all.length; i++) if (all[i].name === nm) { nx = all[i]; break; }
        if (nx) A.sheet(nx, true);
      };
    }
    if (inPlace) {
      var s = document.getElementById('sheet'), top = s.scrollTop;
      s.innerHTML = html;
      mount(s);
      s.scrollTop = top;
      s.classList.remove('tv-swap'); void s.offsetWidth; s.classList.add('tv-swap');
      return;
    }
    D.openSheet(html, mount);
  };

  A.registerView = function (opt) { D = opt; return A; };
  w.Arena = A;
})(window);
