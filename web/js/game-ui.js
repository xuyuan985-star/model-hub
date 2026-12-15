/* game-ui.js — 抽卡模块 v1.1.5 的 UI 渲染纯函数库。
 * 全部函数：输入数据 -> 输出 HTML 字符串。不读 DOM、不改全局状态、无副作用、无异步。
 * 目标环境：Android WebView / Chrome 91，语法只到 ES2019。
 */
(function (w) {
  'use strict';

  // ---------- 基础工具 ----------
  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  /** 转义 & < > " ' 五个字符；非字符串先转成字符串，null / undefined 变空串。 */
  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[&<>"']/g, function (c) { return ESC_MAP[c]; });
  }

  /** 把任意输入夹到 [lo, hi]；NaN 落到 lo。 */
  function clamp(v, lo, hi) {
    var n = Number(v);
    if (n !== n) return lo;
    if (n < lo) return lo;
    if (n > hi) return hi;
    return n;
  }

  /** 安全数字：非有限值落到 def。 */
  function num(v, def) {
    var n = Number(v);
    if (n !== n || n === Infinity || n === -Infinity) return def === undefined ? 0 : def;
    return n;
  }

  /** 千分位：1204 -> "1,204"。 */
  function fmt(v) {
    var n = Math.round(num(v, 0));
    var neg = n < 0;
    var s = String(Math.abs(n));
    var out = '';
    while (s.length > 3) {
      out = ',' + s.slice(s.length - 3) + out;
      s = s.slice(0, s.length - 3);
    }
    return (neg ? '-' : '') + s + out;
  }

  /** 转义并把文本里的数字段（3 / 10、×2、Lv.3、1,204）包进 <span class="gp-num">，让数字走 --num 等宽数字字体。
   *  先按数字切段再逐段转义，避免 &#39; 这类实体里的数字被误包。 */
  function numify(v) {
    var s = v === null || v === undefined ? '' : String(v);
    var out = '', last = 0, m;
    var re = /[0-9][0-9,.\/]*/g;
    while ((m = re.exec(s)) !== null) {
      out += esc(s.slice(last, m.index)) + '<span class="gp-num">' + esc(m[0]) + '</span>';
      last = m.index + m[0].length;
    }
    return out + esc(s.slice(last));
  }

  /** markFirstClaim(html) -> 给整页 HTML 里第一个可领取按钮加 class="first-claim"，它所在的行 / 卡片加 class="first-done"。
   *  纯字符串处理，不读 DOM。CSS 只让这一处跑呼吸 / 图标脉动，保证「每屏最多一个主循环动效」。
   *  没有任何可领按钮时原样返回。 */
  function markFirstClaim(html) {
    var s = html === null || html === undefined ? '' : String(html);
    var BTN = 'class="btn sm main gp-claim';
    var i = s.indexOf(BTN);
    if (i < 0) return s;
    var cut = i + BTN.length;
    s = s.slice(0, cut) + ' first-claim' + s.slice(cut);
    var head = s.slice(0, i), re = /class="gp-(row|achc)(?=[ "])/g, m, at = -1;
    while ((m = re.exec(head)) !== null) at = m.index + m[0].length;
    if (at >= 0) s = s.slice(0, at) + ' first-done' + s.slice(at);
    return s;
  }

  // ---------- 图标 ----------
  /* 24x24 viewBox，currentColor 着色。只用 path/circle/rect/polyline/polygon/line，不带 id。 */
  var ICONS = {
    pack: '<path d="M4 7l8-4 8 4v10l-8 4-8-4z"/><path d="M4 7l8 4 8-4"/><path d="M12 11v10"/>',
    card: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M12 7.6l1.6 3.3 3.6.5-2.6 2.5.6 3.6L12 15.9 8.8 17.5l.6-3.6-2.6-2.5 3.6-.5z"/>',
    star: '<polygon points="12,3 14.9,8.9 21.3,9.9 16.6,14.4 17.7,20.8 12,17.8 6.3,20.8 7.4,14.4 2.7,9.9 9.1,8.9"/>',
    crown: '<path d="M3 19h18"/><path d="M4.5 15.5L3.5 6l5 4 3.5-6.5L15.5 10l5-4-1 9.5z"/>',
    flame: '<path d="M12 2c.5 3.5 5 5.5 5 11a5 5 0 0 1-10 0c0-2.2 1-3.6 2-4.8.3 1.6 1 2.4 1.8 2.8C10.4 8.6 11 5 12 2z"/><path d="M12 20.4a2.3 2.3 0 0 1-2.3-2.3c0-1.5 1.1-2.3 2.3-3.5 1.2 1.2 2.3 2 2.3 3.5a2.3 2.3 0 0 1-2.3 2.3z"/>',
    trophy: '<path d="M8 3h8v6a4 4 0 0 1-8 0z"/><path d="M8 5H5v1a3 3 0 0 0 3 3"/><path d="M16 5h3v1a3 3 0 0 1-3 3"/><path d="M12 13v4"/><path d="M9 17h6"/><path d="M7.5 21h9"/>',
    heart: '<path d="M12 20.5s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 7.6a4.2 4.2 0 0 1 7.5 2.9c0 5.4-7.5 10-7.5 10z"/>',
    bolt: '<polygon points="13,2 5,14 11,14 10,22 19,10 13,10"/>',
    gem: '<polygon points="6,3 18,3 22,9 12,21 2,9"/><path d="M2 9h20"/><path d="M12 21L8 9l4-6 4 6-4 12"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.4 8-8 9-4.6-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M8 3v4"/><path d="M16 3v4"/>',
    palette: '<path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-1 2-2 0-1.6-1.4-2-1.4-3.4 0-1.2 1-2.1 2.4-2.1H17a4 4 0 0 0 4-4c0-3.9-4-6.5-9-6.5z"/><circle cx="8" cy="11" r="1"/><circle cx="12" cy="8" r="1"/><circle cx="7.5" cy="15.5" r="1"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-8 8"/>',
    film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16"/><path d="M17 4v16"/><path d="M3 9h4"/><path d="M3 15h4"/><path d="M17 9h4"/><path d="M17 15h4"/>',
    scroll: '<path d="M7 3h10a2 2 0 0 1 2 2v11a3 3 0 0 0 3 3H9a3 3 0 0 1-3-3V5a2 2 0 0 1 1-2z"/><path d="M9 8h7"/><path d="M9 11h7"/><path d="M9 14h4"/>',
    seed: '<path d="M12 21v-8"/><path d="M12 13c0-3-2-5-5-5 0 3 2 5 5 5z"/><path d="M12 11c0-3 2-5 5-5 0 3-2 5-5 5z"/><path d="M8 21h8"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="M4.9 4.9l1.4 1.4"/><path d="M17.7 17.7l1.4 1.4"/><path d="M4.9 19.1l1.4-1.4"/><path d="M17.7 6.3l1.4-1.4"/>',
    rocket: '<path d="M12 2c3 2.5 4.5 6 4.5 9.5L12 16l-4.5-4.5C7.5 8 9 4.5 12 2z"/><circle cx="12" cy="9" r="1.5"/><path d="M8 14l-2 4 3-1"/><path d="M16 14l2 4-3-1"/><path d="M12 16v4"/>',
    flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5z"/>',
    medal: '<path d="M8 3l3 6"/><path d="M16 3l-3 6"/><circle cx="12" cy="15" r="6"/><path d="M12 12l1.2 2.4 2.6.4-1.9 1.8.5 2.6-2.4-1.3-2.4 1.3.5-2.6-1.9-1.8 2.6-.4z"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/><path d="M12 15v2"/>',
    spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>',
    check: '<path d="M4 12.5l5 5L20 6.5"/>',
    gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8"/><path d="M12 8v13"/><path d="M12 8c-1.5-3-5-3.5-5-1s3.5 1 5 1z"/><path d="M12 8c1.5-3 5-3.5 5-1s-3.5 1-5 1z"/>',
    hourglass: '<path d="M7 3h10"/><path d="M7 21h10"/><path d="M8 3v3c0 2 4 3.5 4 6s-4 4-4 6v3"/><path d="M16 3v3c0 2-4 3.5-4 6s4 4 4 6v3"/>',
    infinity: '<path d="M12 12c-1.8-2.4-3.4-3.6-5.2-3.6a3.6 3.6 0 0 0 0 7.2c1.8 0 3.4-1.2 5.2-3.6z"/><path d="M12 12c1.8-2.4 3.4-3.6 5.2-3.6a3.6 3.6 0 0 1 0 7.2c-1.8 0-3.4-1.2-5.2-3.6z"/>',
    /* 以下六个与 game-ach.js 的同名图标保持一致（纪念成就分组标题 / 成就行要用，缺了会退化成占位圆点） */
    eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
    book: '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M9 4v16"/><path d="M12 9h4M12 12.5h4"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><path d="M12 3.5c2.6 2.4 3.9 5.2 3.9 8.5s-1.3 6.1-3.9 8.5c-2.6-2.4-3.9-5.2-3.9-8.5s1.3-6.1 3.9-8.5z"/>',
    hand: '<path d="M9 15V6.5a1.5 1.5 0 0 1 3 0V11"/><path d="M12 11V5.5a1.5 1.5 0 0 1 3 0V11"/><path d="M15 11V7.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-.5a5 5 0 0 1-3.9-1.9L5 14.5a1.5 1.5 0 0 1 2.4-1.8L9 15"/>',
    building: '<path d="M4 20.5h16"/><rect x="6" y="8" width="12" height="12.5"/><path d="M9.5 12h5M9.5 15.5h5"/><path d="M10 8V4.5h4V8"/>',
    users: '<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19.5a5.5 5.5 0 0 1 11 0"/><path d="M16 6a3 3 0 0 1 0 5.6"/><path d="M17.5 14.5a5.5 5.5 0 0 1 3 5"/>',
    /* 未知 name 的占位：一个圆点 */
    dot: '<circle cx="12" cy="12" r="3"/>'
  };

  /** icon(name, size) -> '<svg …>…</svg>'。未知 name 给占位圆点，不抛错。
   *  表里已包含 game-ach.js 用到的全部图标 key（eye / book / globe / hand / building / users），不需要跨文件查表。 */
  function icon(name, size) {
    var s = num(size, 20);
    if (s <= 0) s = 20;
    var body = Object.prototype.hasOwnProperty.call(ICONS, name) ? ICONS[name] : ICONS.dot;
    return '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s +
      '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"' +
      ' aria-hidden="true">' + body + '</svg>';
  }

  // ---------- 稀有度配色 ----------
  var RAR_COLOR = { R: '#8a94a6', SR: '#3b82f6', SSR: '#f59e0b', UR: '#ec4899' };
  var RAR_ORDER = ['R', 'SR', 'SSR', 'UR'];

  // ---------- 收集进度环 ----------
  var RING_C = 113.1; // 2πr，r = 18

  /** ringStat(have, total, label) -> 进度环 + 数字。 */
  function ringStat(have, total, label) {
    var t = num(total, 0);
    var ratio = t > 0 ? clamp(num(have, 0) / t, 0, 1) : 0;
    var off = t > 0 ? (1 - ratio) * RING_C : RING_C;
    return '<div class="gp-stat">' +
      '<svg class="gp-ring" viewBox="0 0 44 44" aria-hidden="true">' +
      '<circle class="gp-ring-bg" cx="22" cy="22" r="18"/>' +
      '<circle class="gp-ring-fg" cx="22" cy="22" r="18" stroke-dasharray="' + RING_C + '" stroke-dashoffset="' + off.toFixed(1) + '"/>' +
      '</svg>' +
      '<div class="gp-stat-t"><b>' + fmt(have) + '</b><small>' + esc(label) + '</small></div>' +
      '</div>';
  }

  // ---------- 稀有度分布条 ----------
  /** distBar(counts, total) -> 四段分布条 + 图例。四段永远都输出，DOM 稳定。 */
  function distBar(counts, total) {
    var c = counts || {};
    var t = num(total, 0);
    var bars = '';
    var legend = '';
    for (var i = 0; i < RAR_ORDER.length; i++) {
      var k = RAR_ORDER[i];
      var n = num(c[k], 0);
      if (n < 0) n = 0;
      var w = '0%';
      var txt = '—';
      if (t > 0) {
        var p = n / t * 100;
        if (p >= 0.05) {
          w = p.toFixed(1) + '%';
          txt = p.toFixed(1) + '%';
        } else {
          w = '0%';
          txt = '&lt;0.1%';
        }
      }
      bars += '<i style="--w:' + w + ';--rc:' + RAR_COLOR[k] + '"></i>';
      legend += '<span style="--rc:' + RAR_COLOR[k] + '">' + k + ' ' + txt + '</span>';
    }
    return '<div class="gp-dist">' + bars + '</div><div class="gp-dist-lg">' + legend + '</div>';
  }

  // ---------- 收集概览条 ----------
  /** statsBar({collected,total,drawn,counts}) -> .gp-stats。 */
  function statsBar(data) {
    var d = data || {};
    return '<div class="gp-stats">' +
      ringStat(d.collected, d.total, '已集齐') +
      '<div class="gp-stat gp-stat-wide">' +
      '<div class="gp-stat-t"><b>' + fmt(d.drawn) + '</b><small>总抽卡</small></div>' +
      distBar(d.counts, d.drawn) +
      '</div></div>';
  }

  // ---------- 成就行 ----------
  /** achRow(a, {giveText}) -> .gp-row-ach。
   *  三态：a.claimed 已领取（is-claimed，右侧「已领取」）> a.done 可领（is-done，右侧按钮）> 未完成（is-locked）。 */
  function achRow(a, opts) {
    var x = a || {};
    var o = opts || {};
    var giveText = typeof o.giveText === 'function' ? o.giveText : null;
    var have = num(x.have, 0);
    var need = num(x.need, 0);
    var p = need <= 0 ? 100 : Math.round(clamp(have / need, 0, 1) * 100);
    var rc = Object.prototype.hasOwnProperty.call(RAR_COLOR, x.rar) ? RAR_COLOR[x.rar] : RAR_COLOR.R;
    var give = giveText ? String(giveText(x.give)) : '';
    var claimed = !!x.claimed;
    var done = !!x.done;
    var cls = claimed ? 'is-claimed' : (done ? 'is-done' : 'is-locked');
    var tail;
    if (claimed) tail = '<span class="gp-done">已领取</span>';
    else if (done) tail = '<button class="btn sm main gp-claim" data-ach="' + esc(x.id) + '">领取</button>';
    else tail = '<span class="gp-lock">' + Math.min(have, need) + ' / ' + need + '</span>';
    return '<div class="gp-row gp-row-ach ' + cls + '">' +
      '<span class="gp-ico gp-ico-ach" style="--rc:' + rc + '">' + icon(x.icon, 20) + '</span>' +
      '<div class="gp-row-mid"><b>' + numify(x.name) + '</b><small>' + numify(x.desc) + '</small>' +
      '<div class="gp-bar-s"><i style="width:' + p + '%"></i></div>' +
      '<small class="gp-row-give">奖励 ' + numify(give) + '</small></div>' +
      tail + '</div>';
  }

  /** achTypeCard(t) -> .gp-achtype，成就类型列表里的一格。
   *  t: { id, name, icon, total, claimed, claimable, pct, sub }。
   *  sub 为空时小字走「已领 X / Y」；claimable > 0 时右上角挂红点数字，否则挂箭头。整格是 button，data-achg 触发下钻。 */
  function achTypeCard(t) {
    var x = t || {};
    var total = num(x.total, 0);
    var claimed = num(x.claimed, 0);
    var pct = Math.round(clamp(num(x.pct, 0), 0, 100));
    var claimable = num(x.claimable, 0);
    var allDone = total > 0 && claimed >= total;
    var sub = x.sub ? esc(x.sub) : '已领 ' + claimed + ' / ' + total;
    var cls = 'gp-achtype' + (allDone ? ' is-all' : '') + (claimable > 0 ? ' has-claim' : '');
    return '<button class="' + cls + '" data-achg="' + esc(x.id) + '"' +
      (claimable > 0 ? ' aria-label="' + esc(x.name) + '，' + claimable + ' 个可领取"' : '') + '>' +
      '<span class="gp-ico gp-ico-ach" style="--rc:' + (allDone ? '#f59e0b' : '#8a94a6') + '">' + icon(x.icon, 20) + '</span>' +
      '<span class="gp-achtype-mid"><b>' + esc(x.name) + '</b>' +
      '<small>' + sub + '</small>' +
      '<span class="gp-bar-s"><i style="width:' + pct + '%"></i></span></span>' +
      (claimable > 0 ? '<span class="gp-achtype-dot">' + claimable + '</span>' : '<span class="gp-achtype-arw"></span>') +
      '</button>';
  }

  /** sortAch(list) -> 按「未领且已达成 → 未领按进度降序 → 已领取」重排。
   *  进度用 have/need 的比值；need <= 0 视为满进度。稳定排序（同档保持原顺序）。 */
  function sortAch(list) {
    var a = Array.isArray(list) ? list : [];
    var rank = function (x) { return x.claimed ? 2 : (x.done ? 0 : 1); };
    var ratio = function (x) {
      var n = num(x.need, 0);
      return n <= 0 ? 1 : clamp(num(x.have, 0) / n, 0, 1);
    };
    return a.map(function (x, i) { return { x: x, i: i }; }).sort(function (p, q) {
      var rp = rank(p.x), rq = rank(q.x);
      if (rp !== rq) return rp - rq;
      if (rp === 1) {
        var dp = ratio(p.x), dq = ratio(q.x);
        if (dp !== dq) return dq - dp;
      }
      return p.i - q.i;
    }).map(function (o) { return o.x; });
  }

  /** giveBrief(g) -> 把奖励压成最多两段短文本（卡包里品牌名太长会撑破 104px 的卡片）。
   *  基础卡包 / SR 卡包 / SSR 卡包 / UR 卡包 -> 「基础×2」，厂商包 -> 「OpenAI×1」。 */
  function giveBrief(g) {
    var x = g || {};
    var parts = [];
    var MAP = { basic: '基础', sr: 'SR', ssr: 'SSR', ur: 'UR' };
    ['basic', 'sr', 'ssr', 'ur'].forEach(function (k) { if (x[k]) parts.push(MAP[k] + '×' + x[k]); });
    if (x.v) Object.keys(x.v).forEach(function (v) { parts.push(v + '×' + x.v[v]); });
    return parts.join(' ');
  }

  /** achCard(a, {giveText}) -> .gp-achc。
   *  一次性成就用的紧凑卡（成就页三列排布，一排 3 个）；可叠加的里程碑仍用 achRow（一排 1 个）。
   *  卡片高度由 CSS 固定，desc 两行截断，give 最多两行截断，保证同一排三张等高。 */
  function achCard(a, opts) {
    var x = a || {};
    var o = opts || {};
    var have = num(x.have, 0);
    var need = num(x.need, 0);
    var p = need <= 0 ? 100 : Math.round(clamp(have / need, 0, 1) * 100);
    var rc = Object.prototype.hasOwnProperty.call(RAR_COLOR, x.rar) ? RAR_COLOR[x.rar] : RAR_COLOR.R;
    var give = giveBrief(x.give);
    var done = !!x.done;
    var tail = done
      ? '<button class="btn sm main gp-claim gp-achc-b" data-ach="' + esc(x.id) + '">领取</button>'
      : '<span class="gp-achc-w">' + Math.min(have, need) + ' / ' + need + '</span>';
    return '<div class="gp-achc ' + (done ? 'is-done' : 'is-locked') + '">' +
      '<span class="gp-ico gp-ico-ach" style="--rc:' + rc + '">' + icon(x.icon, 17) + '</span>' +
      '<b class="gp-achc-n">' + numify(x.name) + '</b>' +
      '<small class="gp-achc-d">' + numify(x.desc) + '</small>' +
      '<div class="gp-bar-s"><i style="width:' + p + '%"></i></div>' +
      '<small class="gp-achc-g">' + numify(give) + '</small>' +
      tail + '</div>';
  }

  // ---------- 奖励行 ----------
  var GROUP_ICON = { '等级': 'star', '日': 'sun', '周': 'calendar', '月': 'moon', '固定成就': 'trophy', '厂商收集': 'building' };
  var GROUP_COLOR = { '等级': '#f59e0b', '日': '#f59e0b', '周': '#3b82f6', '月': '#ec4899', '固定成就': '#f59e0b', '厂商收集': '#3b82f6' };

  /** rewardRow(r, {giveText}) -> .gp-row-rw。claimed / ok 决定右侧状态。 */
  function rewardRow(r, opts) {
    var x = r || {};
    var o = opts || {};
    var giveText = typeof o.giveText === 'function' ? o.giveText : null;
    var g = x.group;
    var ico = Object.prototype.hasOwnProperty.call(GROUP_ICON, g) ? GROUP_ICON[g] : 'gift';
    var rc = Object.prototype.hasOwnProperty.call(GROUP_COLOR, g) ? GROUP_COLOR[g] : '#8a94a6';
    var give = giveText ? String(giveText(x.give)) : '';
    var claimed = !!x.claimed;
    var ok = !!x.ok;
    var cls = claimed ? 'is-claimed' : (ok ? 'is-done' : 'is-locked');
    var tail;
    if (claimed) tail = '<span class="gp-done">已领取</span>';
    else if (ok) tail = '<button class="btn sm main gp-claim" data-rw="' + esc(x.id) + '">领取</button>';
    else tail = '<span class="gp-lock">未达成</span>';
    return '<div class="gp-row gp-row-rw ' + cls + '">' +
      '<span class="gp-ico" style="--rc:' + rc + '">' + icon(ico, 20) + '</span>' +
      '<div class="gp-row-mid"><b>' + numify(x.name) + '</b><small>' + numify(x.sub) + ' · 奖励 ' + numify(give) + '</small></div>' +
      tail + '</div>';
  }

  /** rewardCard(r) -> .gp-achc（奖励页「厂商收集」组用的紧凑卡：每集齐 10 个某厂商模型一张）。
   *  已领取 / 可领 / 未达成三态；与 achCard 共用同一套 .gp-achc 样式，保证三列等高。 */
  function rewardCard(r) {
    var x = r || {};
    var g = x.group;
    var ico = Object.prototype.hasOwnProperty.call(GROUP_ICON, g) ? GROUP_ICON[g] : 'gift';
    var rc = Object.prototype.hasOwnProperty.call(GROUP_COLOR, g) ? GROUP_COLOR[g] : '#8a94a6';
    var give = giveBrief(x.give);
    var claimed = !!x.claimed;
    var ok = !!x.ok;
    // 已领取压暗放最后；可领的排前面，方便一眼看到能点的东西
    var cls = claimed ? 'is-claimed' : (ok ? 'is-done' : 'is-locked');
    var tail;
    if (claimed) tail = '<span class="gp-achc-w">已领取</span>';
    else if (ok) tail = '<button class="btn sm main gp-claim gp-achc-b" data-rw="' + esc(x.id) + '">领取</button>';
    else tail = '<span class="gp-achc-w">未达成</span>';
    return '<div class="gp-achc ' + cls + '">' +
      '<span class="gp-ico" style="--rc:' + rc + '">' + icon(ico, 17) + '</span>' +
      '<b class="gp-achc-n">' + numify(x.name) + '</b>' +
      '<small class="gp-achc-d">' + numify(x.sub) + '</small>' +
      '<div class="gp-bar-s gp-achc-sp"><i style="width:' + (claimed ? 100 : (ok ? 100 : 0)) + '%"></i></div>' +
      '<small class="gp-achc-g">' + numify(give) + '</small>' +
      tail + '</div>';
  }

  /** sortCards(list, keyFn) -> 把「已领取」排到最后，其余保持原顺序。 */
  function sortCards(list, keyFn) {
    var a = [], b = [];
    for (var i = 0; i < list.length; i++) (keyFn(list[i]) ? b : a).push(list[i]);
    return a.concat(b);
  }

  // ---------- 页面顶部说明小字 ----------
  /** pageNote(text) -> .gp-note。奖励页 / 成就页顶各一句 12px --ink3 小字，说明这页装的是什么。 */
  function pageNote(text) {
    return '<p class="gp-note">' + esc(text) + '</p>';
  }

  // ---------- 分区标题 ----------
  /** secHd(title, iconName, pillText) -> .gp-sec-hd，pillText 为空则不输出胶囊。 */
  function secHd(title, iconName, pillText) {
    var pill = pillText === null || pillText === undefined ? '' : String(pillText);
    return '<div class="gp-sec gp-sec-ico gp-sec-hd"><span>' + icon(iconName, 18) + ' ' + esc(title) + '</span>' +
      (pill ? '<span class="gp-count-pill">' + esc(pill) + '</span>' : '') +
      '</div>';
  }

  // ---------- 小型柱状图 ----------
  var SPARK_MAX = 14;

  /** sparkBars(values, labels) -> .gp-spark，最多 14 列，取最后 14 个。 */
  function sparkBars(values, labels) {
    var vs = Array.isArray(values) ? values : [];
    var ls = Array.isArray(labels) ? labels : [];
    var n = vs.length;
    var start = n > SPARK_MAX ? n - SPARK_MAX : 0;
    var nums = [];
    var max = 0;
    for (var i = start; i < n; i++) {
      var v = num(vs[i], 0);
      if (v < 0) v = 0;
      nums.push(v);
      if (v > max) max = v;
    }
    var denom = max > 1 ? max : 1;
    var out = '<div class="gp-spark">';
    for (var j = 0; j < nums.length; j++) {
      var val = nums[j];
      var p = Math.round(val / denom * 100);
      var cls = 'gp-spark-col' + (max > 0 && val === max ? ' is-max' : '') + (val === 0 ? ' is-zero' : '');
      var lab = start + j < ls.length ? ls[start + j] : '';
      out += '<span class="' + cls + '"><i style="--h:' + p + '%"></i><em>' + esc(lab) + '</em></span>';
    }
    return out + '</div>';
  }

  // ---------- 等级里程碑刻度条 ----------
  var TRACK_CAP = 200;

  /** lvTrack(cells, max) -> .gp-lvtrack，max 个 <i>，前 cells 个带 class="on"。 */
  function lvTrack(cells, max) {
    var m = Math.floor(num(max, 0));
    if (m < 0) m = 0;
    if (m > TRACK_CAP) m = TRACK_CAP;
    var c = Math.floor(num(cells, 0));
    if (c < 0) c = 0;
    if (c > m) c = m;
    var out = '<div class="gp-lvtrack">';
    for (var i = 0; i < m; i++) out += i < c ? '<i class="on"></i>' : '<i></i>';
    return out + '</div>';
  }

  w.GAME_UI = {
    icon: icon,
    ringStat: ringStat,
    distBar: distBar,
    statsBar: statsBar,
    achRow: achRow,
    achCard: achCard,
    achTypeCard: achTypeCard,
    sortAch: sortAch,
    giveBrief: giveBrief,
    sortCards: sortCards,
    rewardRow: rewardRow,
    rewardCard: rewardCard,
    secHd: secHd,
    pageNote: pageNote,
    markFirstClaim: markFirstClaim,
    numify: numify,
    sparkBars: sparkBars,
    lvTrack: lvTrack,
    /* 内部工具也挂出来，方便调用方复用（纯函数） */
    esc: esc,
    fmt: fmt
  };
})(window);
