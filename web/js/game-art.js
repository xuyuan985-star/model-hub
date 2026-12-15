/* game-art.js — 第 5 条：卡背 / 详情页的纯代码美术（SVG 家族徽记 + 稀有度分级纹样 + 编号年份）
 *
 * 不引库、不生图：
 *   · 家族徽记 = 7 条手写 SVG path（24×24，currentColor 描边）
 *   · 卡背纹样 = 按稀有度分四档的程序化 SVG（网点 → 放射光 → 拉丝 + 徽记环 → 虹彩环 + 星芒），
 *     稀有度越高层数越多；R 只有一层，UR 四层全开
 *   · 编号 / 年份从 catalog 顺序与 raw.releaseDate 取
 *   · 卡背底纹图（PX_BG_BACK）与卡面背景图（PX_BG）都只在 px-bg.js 登记过时才输出 <img>，
 *     没登记就纯代码兜底，不发请求、不刷 404
 * 稀有度色一律走 CSS 的 --rc（RARITY_COLOR 四色），卡背是深色实物卡纸、详情页装饰压在深色卡图区上，
 * 两套主题下都成立。
 *
 * 接线（已在 web/index.html:73 与 game.js 里接好，改动时注意别拆掉）：
 *   1) index.html：<script src="js/game-art.js"></script> 放在 px-pool.js / px-bg.js 之后、game.js 之前
 *   2) game.js 的 cardBack(m)：优先 return w.GameArt.cardBack(m)
 *   3) game.js 的 detailHtml(m)：.gp-d-top 末尾追加 w.GameArt.topDecor(m)
 *
 * 硬约束：ES2019（不用 ?? / 可选链 / class fields / replaceAll / Object.fromEntries / .at() /
 * Array.flat / String.matchAll）；模板一律字符串拼接 + esc()。
 */
(function (w) {
  'use strict';

  // 家族徽记：24×24 viewBox，currentColor 描边，14px 尺寸下仍能认出轮廓
  var EMBLEM = {
    ChatGPT: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><circle cx="12" cy="12" r="2.4"/>',
    Claude: '<path d="M4 5.5c2.6-1 5-1 8 .6 3-1.6 5.4-1.6 8-.6v12c-2.6-1-5-1-8 .6-3-1.6-5.4-1.6-8-.6z"/><path d="M12 6.1v12"/>',
    DeepSeek: '<path d="M3 15.5c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><path d="M12 12V6.2c0-1.6 1.5-2.6 3.2-2.6M12 6.2c0-1.6-1.5-2.6-3.2-2.6"/><path d="M7 20c1.6-1.2 3.2-1.2 5 0s3.4 1.2 5 0"/>',
    Doubao: '<circle cx="12" cy="13.6" r="6.4"/><path d="M12 7.2V4.2M12 7.2c0-1.6-.9-2.6-2.4-3M12 7.2c0-1.6.9-2.6 2.4-3"/>',
    Gemini: '<path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/>',
    GPT: '<path d="M12 3l9 9-9 9-9-9z"/><path d="M12 8.2l3.8 3.8-3.8 3.8-3.8-3.8z"/>',
    Qwen: '<path d="M6.5 16.2a3.8 3.8 0 010-7.6 5.4 5.4 0 0110.4-1.2 4 4 0 011.6 8.8z"/><path d="M4 20h16"/>'
  };
  // 家族称号（px-pool.js 的 PX_CHAR 没加载时的兜底）
  var TITLE = {
    ChatGPT: '白金龙娘', Claude: '赭墨书灵', DeepSeek: '鲸语',
    Doubao: '番茄小厨', Gemini: '星语猫姬', GPT: '翡翠织思', Qwen: '紫云灵'
  };
  // 稀有度分档：层数递增（1 → 4）
  var TIER = { R: 1, SR: 2, SSR: 3, UR: 4 };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad3(n) { return (n < 10 ? '00' : n < 100 ? '0' : '') + n; }
  function f1(n) { return (Math.round(n * 10) / 10).toString(); }

  function famOf(m) {
    try { return (w.Game && typeof w.Game.pxFamily === 'function') ? (w.Game.pxFamily(m) || '') : ''; }
    catch (e) { return ''; }
  }
  function titleOf(fam) {
    return (w.PX_CHAR && w.PX_CHAR[fam]) || TITLE[fam] || '';
  }
  function serialNo(m) {
    try {
      var c = w.Game && typeof w.Game.catalog === 'function' ? w.Game.catalog() : null;
      if (c && c.list) { var i = c.list.indexOf(m); if (i >= 0) return i + 1; }
    } catch (e) {}
    return 0;
  }
  function yearOf(m) {
    var d = m && m.raw && m.raw.releaseDate;
    var s = String(d || '').slice(0, 4);
    return /^[0-9]{4}$/.test(s) ? s : '';
  }
  function emblemSvg(fam) {
    var p = EMBLEM[fam];
    if (!p) return '';
    return '<svg viewBox="0 0 24 24" aria-hidden="true">' + p + '</svg>';
  }
  function logoOf(m) { return (w.LOGOS && m && w.LOGOS[m.creator]) || ''; }
  function tierOf(m) { return TIER[m && m.rarity] || 1; }

  /* 放射光：从 (cx,cy) 向外的 n 条扇形（与 game.js 的 raysSvg 同算法，独立一份不依赖它） */
  function rays(cx, cy, r, n, wd, fill) {
    var s = '', i, a0, a1;
    for (i = 0; i < n; i++) {
      a0 = (i / n) * Math.PI * 2;
      a1 = a0 + (wd / 360) * Math.PI * 2;
      s += '<path d="M' + cx + ' ' + cy + 'L' + f1(cx + Math.cos(a0) * r) + ' ' + f1(cy + Math.sin(a0) * r) +
        'L' + f1(cx + Math.cos(a1) * r) + ' ' + f1(cy + Math.sin(a1) * r) + 'Z"/>';
    }
    return '<g fill="' + fill + '">' + s + '</g>';
  }
  /* 八角星轮廓（徽记环里的几何母题） */
  function star8(cx, cy, r1, r2) {
    var s = '', i, a, r;
    for (i = 0; i < 16; i++) {
      a = (i / 16) * Math.PI * 2 - Math.PI / 2;
      r = (i % 2) ? r2 : r1;
      s += (i ? 'L' : 'M') + f1(cx + Math.cos(a) * r) + ' ' + f1(cy + Math.sin(a) * r);
    }
    return s + 'Z';
  }

  /* 卡背纹样：viewBox 与卡背同比例（216×284），四档图层按稀有度递增叠加。
   * 全部只画不闪（卡背是静态实物，动效留给卡面），颜色走 currentColor = var(--rc)。 */
  function backPattern(m) {
    var t = tierOf(m), id = 'bk' + (++seq), g = '';
    g += '<defs>' +
      '<pattern id="' + id + 'd" width="12" height="12" patternUnits="userSpaceOnUse">' +
        '<circle cx="3" cy="3" r="1.25" fill="#fff" fill-opacity=".26"/></pattern>' +
      '<pattern id="' + id + 'b" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(38)">' +
        '<rect width="6" height="1.1" fill="#fff" fill-opacity=".10"/>' +
        '<rect y="3.2" width="6" height=".7" fill="#0b1020" fill-opacity=".12"/></pattern>' +
      '</defs>';
    // 第 1 层（R 起）：网点 —— 卡纸的压纹颗粒
    g += '<rect width="216" height="284" fill="url(#' + id + 'd)"/>';
    if (t >= 2) {
      // 第 2 层（SR 起）：从圆章中心向外的放射光
      g += rays(108, 131, 250, 14, 8, 'rgba(255,255,255,.10)');
    }
    if (t >= 3) {
      // 第 3 层（SSR 起）：斜向拉丝 + 徽记环（虚线刻度环 + 八角星）
      g += '<rect width="216" height="284" fill="url(#' + id + 'b)"/>' +
        '<circle cx="108" cy="131" r="98" fill="none" stroke="#fff" stroke-opacity=".34" stroke-width="1.4" stroke-dasharray="6 8"/>' +
        '<path d="' + star8(108, 131, 92, 74) + '" fill="none" stroke="#fff" stroke-opacity=".20" stroke-width="1.2"/>';
    }
    if (t >= 4) {
      // 第 4 层（UR 起）：三色虹彩环 + 四角星芒（颜色只用稀有度四 hex 与卡包印刷色）
      g += '<circle cx="108" cy="131" r="106" fill="none" stroke="#ec4899" stroke-opacity=".55" stroke-width="2"/>' +
        '<circle cx="108" cy="131" r="110" fill="none" stroke="#f59e0b" stroke-opacity=".5" stroke-width="1.4" stroke-dasharray="18 10"/>' +
        '<circle cx="108" cy="131" r="114" fill="none" stroke="#3b82f6" stroke-opacity=".5" stroke-width="1.4" stroke-dasharray="4 9"/>' +
        '<g fill="#ffe600" fill-opacity=".9">' +
          '<path d="M26 30l3 9 9 3-9 3-3 9-3-9-9-3 9-3z"/>' +
          '<path d="M190 44l2.4 7 7 2.4-7 2.4-2.4 7-2.4-7-7-2.4 7-2.4z"/>' +
          '<path d="M186 236l2.4 7 7 2.4-7 2.4-2.4 7-2.4-7-7-2.4 7-2.4z"/>' +
          '<path d="M30 244l2.4 7 7 2.4-7 2.4-2.4 7-2.4-7-7-2.4 7-2.4z"/>' +
        '</g>';
    }
    return '<span class="gp-bk-pat t-' + esc((m && m.rarity) || 'R') + '">' +
      '<svg viewBox="0 0 216 284" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' + g + '</svg></span>';
  }
  var seq = 0;

  /* 卡背底纹图（px-bg.js 的 PX_BG_BACK 登记过才有；key = back-<稀有度>） */
  function backTex(m) {
    var k = 'back-' + ((m && m.rarity) || ''), ext = w.PX_BG_BACK && w.PX_BG_BACK[k];
    if (!ext) return '';
    return '<img class="gp-bk-tex" src="assets/bg/' + esc(k) + '.' + esc(ext) + '" alt="" loading="lazy">';
  }

  /* 卡背：底纹图 / 稀有度纹样 / 边框色带 / 稀有度标签 / 家族徽记 / 厂家 logo / 称号 / 编号年份 */
  function cardBack(m) {
    var fam = famOf(m), f = logoOf(m);
    var head = esc((m && m.creator || '?').slice(0, 1));
    var no = serialNo(m), yr = yearOf(m);
    var serial = (no ? 'No.' + pad3(no) : '') + (no && yr ? ' · ' : '') + yr;
    var h = '<span class="gp-face-b">';
    h += backTex(m);
    h += backPattern(m);
    h += '<b class="gp-bk-rar">' + esc(m && m.rarity || '') + '</b>';
    if (fam) h += '<span class="gp-bk-crest">' + emblemSvg(fam) + '</span>';
    h += (f ? '<img class="gp-bk-logo" src="assets/logos/' + esc(f) + '" alt="">'
           : '<i class="gp-bk-ph">' + head + '</i>');
    if (fam) h += '<em class="gp-bk-fam">' + esc(titleOf(fam)) + '</em>';
    if (serial) h += '<i class="gp-bk-no">' + esc(serial) + '</i>';
    h += '<small>模型典藏</small></span>';
    return h;
  }

  /* 详情页卡图区：稀有度光晕 + 左下家族徽记/称号 + 右下编号年份 */
  function topDecor(m) {
    var fam = famOf(m);
    var no = serialNo(m), yr = yearOf(m);
    var h = '<i class="gp-d-halo"></i>';
    if (fam) {
      h += '<span class="gp-d-crest">' + emblemSvg(fam) + '<b>' + esc(titleOf(fam)) + '</b></span>';
    }
    var serial = (no ? 'No.' + pad3(no) : '') + (no && yr ? ' · ' : '') + yr;
    if (serial) h += '<span class="gp-d-serial">' + esc(serial) + '</span>';
    return h;
  }

  w.GameArt = {
    cardBack: cardBack,
    topDecor: topDecor,
    backPattern: backPattern,
    backTex: backTex,
    famOf: famOf,
    titleOf: titleOf,
    serialNo: serialNo,
    yearOf: yearOf,
    tierOf: tierOf,
    emblemSvg: emblemSvg,
    FAMS: ['ChatGPT', 'Claude', 'DeepSeek', 'Doubao', 'GPT', 'Gemini', 'Qwen']
  };
})(window);
