/* game-ach.js — 抽卡模块 v1.1.5「纪念成就」定义表（纯数据 + 纯函数，不改任何既有文件）
 *
 * 挂到 window.GAME_ACH：
 *   list   : [{ id, group, name, desc, icon, rar, give, progress(S, api) -> {have, need} }]
 *   groups : [{ id, name, icon }]      分组展示顺序
 *   icons  : { key: '<svg …>' }        24×24 viewBox，currentColor 描边，无 id / 无外部资源
 *
 * 约定：
 *   - id 一律以 'mem-' 开头，领取状态存在 S.ach[id]（与既有 draw- / open- / col- 前缀不撞）。
 *   - progress 是纯函数：只读 S 与 api，不写 S、不读 DOM、不依赖除 window 外的任何全局。
 *   - 目标值一律按当前图鉴规模封顶（Math.min），避免出现永远达不成的成就。
 *   - ES2019：不用空值合并运算符、不用可选链、不用类字段、不用顶层 await、
 *     不用 fromEntries 之类的后期 API、不用 replace-all 之类的后期字符串方法。
 */
(function (w) {
  'use strict';

  // ---------- 图标（24×24，stroke=currentColor，stroke-width 1.8，仅 path/circle/rect/polyline/polygon） ----------
  function ico(inner) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>';
  }

  var ICONS = {
    pack: ico('<rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M5 8.5h14"/>' +
      '<path d="M12 12.4l1.2 2.4 2.6.4-1.9 1.8.5 2.6-2.4-1.3-2.4 1.3.5-2.6-1.9-1.8 2.6-.4z"/>'),
    card: ico('<rect x="5" y="3" width="14" height="18" rx="2.5"/><circle cx="12" cy="10" r="3"/><path d="M8.5 17h7"/>'),
    star: ico('<path d="M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.8-5.3-2.8-5.3 2.8 1-5.8-4.2-4.1 5.9-.9z"/>'),
    crown: ico('<path d="M4 18.5h16"/><path d="M4.5 15.5L3 7l5 3.5L12 5l4 5.5L21 7l-1.5 8.5z"/>'),
    flame: ico('<path d="M12 2.5c.6 3.6 4.6 5.2 4.6 9.9a4.6 4.6 0 0 1-9.2 0c0-1.9.9-3.2 2-4.3.2 1.5 1 2.4 1.9 2.7C11 8 11.2 5 12 2.5z"/>' +
      '<path d="M12 21.5v-1.6"/>'),
    trophy: ico('<path d="M7.5 4h9v4.5a4.5 4.5 0 0 1-9 0z"/><path d="M7.5 5.5H5a2.5 2.5 0 0 0 2.5 4.5"/>' +
      '<path d="M16.5 5.5H19a2.5 2.5 0 0 1-2.5 4.5"/><path d="M12 13v3"/><path d="M9 20.5h6"/><path d="M10 16h4l1 4.5H9z"/>'),
    heart: ico('<path d="M12 20s-7-4.4-7-9.3A4.2 4.2 0 0 1 12 8a4.2 4.2 0 0 1 7 2.7C19 15.6 12 20 12 20z"/>'),
    bolt: ico('<polygon points="13 2.5 5 13.5 11 13.5 10 21.5 19 10 13 10"/>'),
    gem: ico('<polygon points="6.5 4 17.5 4 21 9.5 12 20.5 3 9.5"/><polyline points="3 9.5 21 9.5"/>' +
      '<polyline points="8.5 4 10 9.5 12 20.5 14 9.5 15.5 4"/>'),
    shield: ico('<path d="M12 3l7 2.5v6c0 4.3-3 7.6-7 9-4-1.4-7-4.7-7-9v-6z"/><polyline points="9 12 11.2 14.2 15.2 10"/>'),
    clock: ico('<circle cx="12" cy="12" r="8.5"/><polyline points="12 7 12 12 15.5 14"/>'),
    calendar: ico('<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16"/>' +
      '<path d="M8.5 3v4M15.5 3v4"/><circle cx="9" cy="14.5" r=".9"/><circle cx="15" cy="14.5" r=".9"/>'),
    palette: ico('<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 2-.9 2-1.9 0-1.6-1.3-1.9-1.3-3.1 0-.9.8-1.6 1.8-1.6h1.6' +
      'a4.4 4.4 0 0 0 4.4-4.4c0-3.3-3.7-6-8.5-6z"/><circle cx="8" cy="10" r="1"/><circle cx="11.5" cy="7.5" r="1"/>' +
      '<circle cx="15.5" cy="9" r="1"/><circle cx="7.5" cy="14.5" r="1"/>'),
    image: ico('<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/>' +
      '<polyline points="4.5 17.5 10 13 13.5 15.5 16 13.5 20 17"/>'),
    film: ico('<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M8 4.5v15M16 4.5v15"/>' +
      '<path d="M3.5 9.5h4.5M3.5 14.5h4.5M16 9.5h4.5M16 14.5h4.5"/><polyline points="11 9.8 13.8 12 11 14.2"/>'),
    scroll: ico('<rect x="5" y="4" width="14" height="13" rx="2"/><path d="M5 17v1.5A2.5 2.5 0 0 0 7.5 21H18"/>' +
      '<path d="M9 8.5h6M9 12h6"/>'),
    seed: ico('<path d="M12 21v-8"/><path d="M12 13c0-3.5 2.5-6 6.5-6 0 3.5-2.5 6-6.5 6z"/>' +
      '<path d="M12 15c0-2.8-2-4.8-5.5-4.8 0 2.8 2 4.8 5.5 4.8z"/>'),
    moon: ico('<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>'),
    sun: ico('<circle cx="12" cy="12" r="4"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6' +
      'M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/>'),
    rocket: ico('<path d="M12 3c3 2 4.5 5.2 4.5 8.5L14.5 16h-5L7.5 11.5C7.5 8.2 9 5 12 3z"/><circle cx="12" cy="10" r="1.6"/>' +
      '<path d="M9.5 16l-1.5 4 4-1.5 4 1.5-1.5-4"/>'),
    flag: ico('<path d="M6 21V4"/><path d="M6 5h11.5l-2 3.5 2 3.5H6"/>'),
    medal: ico('<circle cx="12" cy="15" r="5.2"/><path d="M8.6 10.4L6 3.5h12l-2.6 6.9"/><path d="M12 12.8v4.4M9.8 15h4.4"/>'),
    lock: ico('<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/><path d="M12 14.5v2"/>'),
    spark: ico('<path d="M12 3l1.8 6.2L20 11l-6.2 1.8L12 19l-1.8-6.2L4 11l6.2-1.8z"/><path d="M19 4v3M17.5 5.5h3"/>'),
    eye: ico('<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>'),
    book: ico('<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M9 4v16"/><path d="M12 9h4M12 12.5h4"/>'),
    globe: ico('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/>' +
      '<path d="M12 3.5c2.6 2.4 3.9 5.2 3.9 8.5s-1.3 6.1-3.9 8.5c-2.6-2.4-3.9-5.2-3.9-8.5s1.3-6.1 3.9-8.5z"/>'),
    hourglass: ico('<path d="M7 3.5h10M7 20.5h10"/><path d="M8 3.5v3.2c0 2 4 3.6 4 5.3s-4 3.3-4 5.3v3.2"/>' +
      '<path d="M16 3.5v3.2c0 2-4 3.6-4 5.3s4 3.3 4 5.3v3.2"/>'),
    hand: ico('<path d="M9 15V6.5a1.5 1.5 0 0 1 3 0V11"/><path d="M12 11V5.5a1.5 1.5 0 0 1 3 0V11"/>' +
      '<path d="M15 11V7.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-.5a5 5 0 0 1-3.9-1.9L5 14.5a1.5 1.5 0 0 1 2.4-1.8L9 15"/>'),
    building: ico('<path d="M4 20.5h16"/><rect x="6" y="8" width="12" height="12.5"/><path d="M9.5 12h5M9.5 15.5h5"/>' +
      '<path d="M10 8V4.5h4V8"/>'),
    users: ico('<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19.5a5.5 5.5 0 0 1 11 0"/>' +
      '<path d="M16 6a3 3 0 0 1 0 5.6"/><path d="M17.5 14.5a5.5 5.5 0 0 1 3 5"/>')
  };

  // ---------- 分组（展示顺序） ----------
  var GROUPS = [
    { id: 'first', name: '初体验', icon: 'rocket' },
    { id: 'collect', name: '收集家', icon: 'book' },
    { id: 'rarity', name: '欧皇与非酋', icon: 'crown' },
    { id: 'vendor', name: '厂商收集', icon: 'building' },
    { id: 'family', name: '家族', icon: 'users' },
    { id: 'media', name: '图像与视频', icon: 'film' },
    { id: 'legacy', name: '历史名录', icon: 'scroll' },
    { id: 'skin', name: '造型师', icon: 'palette' },
    { id: 'time', name: '时光', icon: 'clock' }
  ];

  // ---------- 纯函数工具 ----------
  function n(v) { return (typeof v === 'number' && isFinite(v)) ? v : 0; }

  function apiNum(api, name, arg) {
    try {
      if (!api || typeof api[name] !== 'function') return 0;
      return n(api[name](arg));
    } catch (e) { return 0; }
  }

  function countOf(o) { return (o && typeof o === 'object') ? Object.keys(o).length : 0; }

  function catList(api) {
    try {
      var c = (api && typeof api.catalog === 'function') ? api.catalog() : null;
      return (c && c.list) || [];
    } catch (e) { return []; }
  }

  // 目标值封顶：既不超过图鉴总量，也不出现 need = 0 的空成就
  function capped(target) {
    return function (S, api) {
      var size = catList(api).length;
      return Math.max(1, Math.min(target, size));
    };
  }

  function cappedPool(target, ids) {
    return function (S, api) {
      var list = catList(api), k = 0, i;
      for (i = 0; i < list.length; i++) if (ids.indexOf(list[i].pool) >= 0) k++;
      return Math.max(1, Math.min(target, k));
    };
  }

  function one() { return 1; }

  // ---------- have 取值 ----------
  function hOpens(S) { return n(S && S.opens); }
  function hDrawn(S) { return n(S && S.drawn); }
  function hRar(r) { return function (S) { return n(S && S.counts && S.counts[r]); }; }
  function hCollected(S) { return countOf(S && S.collected); }
  function hClaimed(S) { return Object.keys(S && S.ach || {}).filter(function(id){
    return !/^(tycoon|brawl|duel|fish)-/.test(id);
  }).length + countOf(S && S.got); }
  function hSkin(S, api) { return apiNum(api, 'skinCount'); }
  function hFlash(S, api) { return apiNum(api, 'flashCount'); }
  function hLevel(S, api) { var v = apiNum(api, 'level'); return v > 0 ? v : n(S && S.level); }
  function hStreak(S, api) { return apiNum(api, 'streakDays'); }
  function hMediaAny(S, api) { return apiNum(api, 'mediaCount', 't2i') + apiNum(api, 'mediaCount', 't2v'); }
  function hMedia(kind) { return function (S, api) { return apiNum(api, 'mediaCount', kind); }; }
  function hPool(ids) {
    return function (S, api) {
      var k = 0, i;
      for (i = 0; i < ids.length; i++) k += apiNum(api, 'poolCount', ids[i]);
      return k;
    };
  }
  function hFamily(fam) { return function (S, api) { return apiNum(api, 'familyCount', fam); }; }
  function hVendor(v) { return function (S, api) { return apiNum(api, 'vendorCount', v); }; }
  function hVendorsMin(vs) {
    return function (S, api) {
      var m = -1, i, c;
      for (i = 0; i < vs.length; i++) {
        c = apiNum(api, 'vendorCount', vs[i]);
        if (m < 0 || c < m) m = c;
      }
      return m < 0 ? 0 : m;
    };
  }
  // 非酋梗：一张高稀有度都没抽到时，用「已开包数」当进度；一旦抽到就永远归零
  function hUnlucky(rars, cap) {
    return function (S) {
      var i, c = S && S.counts;
      for (i = 0; i < rars.length; i++) if (n(c && c[rars[i]]) > 0) return 0;
      return Math.min(n(S && S.opens), cap);
    };
  }

  function prog(have, need) {
    return function (S, api) { return { have: n(have(S, api)), need: n(need(S, api)) }; };
  }
  function need(n0) { return function () { return n0; }; }

  // ---------- 成就定义 ----------
  var V4 = ['OpenAI', 'Anthropic', 'Google', 'DeepSeek'];
  var LEGACY_POOLS = ['legacy', 'roster'];

  function ach(id, group, name, desc, icon, rar, give, have, needFn) {
    return { id: id, group: group, name: name, desc: desc, icon: icon, rar: rar, give: give, progress: prog(have, needFn) };
  }

  var LIST = [];

  // —— first 初体验 ——
  LIST.push(ach('mem-first-open', 'first', '初次开包', '打开你的第一个卡包', 'pack', 'R', { basic: 2 }, hOpens, one));
  LIST.push(ach('mem-first-reveal', 'first', '第一张卡', '翻开卡背，揭晓第一张模型卡', 'eye', 'R', { basic: 2 }, hDrawn, one));
  LIST.push(ach('mem-first-sr', 'first', '蓝光乍现', '第一次抽到 SR 卡', 'bolt', 'R', { basic: 2 }, hRar('SR'), one));
  LIST.push(ach('mem-first-ssr', 'first', '金光一闪', '第一次抽到 SSR 卡', 'star', 'R', { basic: 2 }, hRar('SSR'), one));
  LIST.push(ach('mem-first-ur', 'first', '粉光奇迹', '第一次抽到 UR 卡', 'crown', 'R', { basic: 2 }, hRar('UR'), one));
  LIST.push(ach('mem-first-skin', 'first', '第一次换装', '给任意模型换一次皮肤', 'palette', 'R', { basic: 2 }, hSkin, one));
  LIST.push(ach('mem-first-claim', 'first', '第一份奖励', '领取任意一份抽卡奖励或补给', 'hand', 'R', { basic: 2 }, hClaimed, one));
  LIST.push(ach('mem-first-flash', 'first', '闪光初现', '抽到第一张 FLASH 特殊款', 'spark', 'R', { basic: 3 }, hFlash, one));
  LIST.push(ach('mem-first-level', 'first', '初次升级', '等级升到 Lv.2', 'rocket', 'R', { basic: 2 }, hLevel, need(2)));
  LIST.push(ach('mem-first-media', 'first', '第一张影像', '集齐第一张生图或生视频卡', 'image', 'R', { basic: 2 }, hMediaAny, one));

  // —— collect 收集家 ——
  LIST.push(ach('mem-col-1', 'collect', '第一张收藏', '图鉴里收录 1 个不同模型', 'card', 'R', { basic: 2 }, hCollected, capped(1)));
  LIST.push(ach('mem-col-10', 'collect', '小有积累', '图鉴里收录 10 个不同模型', 'seed', 'R', { basic: 3 }, hCollected, capped(10)));
  LIST.push(ach('mem-col-25', 'collect', '抽屉半满', '图鉴里收录 25 个不同模型', 'book', 'R', { basic: 3 }, hCollected, capped(25)));
  LIST.push(ach('mem-col-50', 'collect', '半个图鉴', '图鉴里收录 50 个不同模型', 'gem', 'SR', { sr: 1 }, hCollected, capped(50)));
  LIST.push(ach('mem-col-100', 'collect', '百卡达成', '图鉴里收录 100 个不同模型', 'trophy', 'SR', { sr: 1 }, hCollected, capped(100)));
  LIST.push(ach('mem-col-200', 'collect', '重度收集癖', '图鉴里收录 200 个不同模型', 'shield', 'SR', { sr: 1 }, hCollected, capped(200)));
  LIST.push(ach('mem-col-300', 'collect', '三百六十行', '图鉴里收录 300 个不同模型', 'globe', 'SSR', { ssr: 1 }, hCollected, capped(300)));
  LIST.push(ach('mem-col-all', 'collect', '全图鉴制霸', '集齐图鉴里的每一个模型', 'crown', 'UR', { ur: 1 }, hCollected, capped(99999)));

  // —— rarity 欧皇与非酋 ——
  LIST.push(ach('mem-rar-ur-3', 'rarity', '三度粉光', '累计抽到 3 张 UR', 'flame', 'SR', { sr: 1 }, hRar('UR'), need(3)));
  LIST.push(ach('mem-rar-ur-5', 'rarity', '粉光常客', '累计抽到 5 张 UR', 'flame', 'SR', { sr: 1 }, hRar('UR'), need(5)));
  LIST.push(ach('mem-rar-ur-10', 'rarity', 'UR 收藏家', '累计抽到 10 张 UR', 'crown', 'SSR', { ssr: 1 }, hRar('UR'), need(10)));
  LIST.push(ach('mem-rar-ssr-10', 'rarity', '十道金光', '累计抽到 10 张 SSR', 'star', 'R', { basic: 3 }, hRar('SSR'), need(10)));
  LIST.push(ach('mem-rar-ssr-50', 'rarity', '金光闪闪', '累计抽到 50 张 SSR', 'medal', 'SR', { sr: 1 }, hRar('SSR'), need(50)));
  LIST.push(ach('mem-rar-ssr-100', 'rarity', '百金不厌', '累计抽到 100 张 SSR', 'trophy', 'SSR', { ssr: 1 }, hRar('SSR'), need(100)));
  LIST.push(ach('mem-rar-sr-500', 'rarity', '蓝海无涯', '累计抽到 500 张 SR', 'bolt', 'SR', { sr: 1 }, hRar('SR'), need(500)));
  LIST.push(ach('mem-rar-r-1000', 'rarity', '千张灰卡', '累计抽到 1000 张 R', 'card', 'R', { basic: 3 }, hRar('R'), need(1000)));
  LIST.push(ach('mem-rar-no-ssr', 'rarity', '非酋本酋', '一张 SSR 都没抽到就开了 100 个包', 'moon', 'R', { basic: 3 },
    hUnlucky(['SSR', 'UR'], 100), need(100)));
  LIST.push(ach('mem-rar-no-sr', 'rarity', '一蓝难求', '一张 SR 都没抽到就开了 50 个包', 'lock', 'R', { basic: 3 },
    hUnlucky(['SR', 'SSR', 'UR'], 50), need(50)));

  // —— vendor 厂商收集 ——
  (function () {
    var TIER = [
      { k: 5, n: '入门', rar: 'R', g: function (v) { return { basic: 2, v: {} }; }, icon: 'flag' },
      { k: 15, n: '铁粉', rar: 'SR', g: function (v) { return { sr: 1, v: {} }; }, icon: 'shield' },
      { k: 30, n: '掌门', rar: 'SR', g: function (v) { return { sr: 1, v: {} }; }, icon: 'medal' }
    ];
    V4.forEach(function (v) {
      TIER.forEach(function (t) {
        var give = t.g(v);
        give.v[v] = 1;
        LIST.push(ach('mem-vendor-' + v.toLowerCase() + '-' + t.k, 'vendor', v + ' ' + t.n,
          '集齐 ' + t.k + ' 个 ' + v + ' 模型', t.icon, t.rar, give, hVendor(v), need(t.k)));
      });
    });
    LIST.push(ach('mem-vendor-all-10', 'vendor', '四巨头通吃', '四巨头各集齐 10 个模型', 'globe', 'SSR', { ssr: 1 },
      hVendorsMin(V4), need(10)));
  })();

  // —— family 家族 ——
  (function () {
    var FAM = [
      { f: 'GPT', icon: 'star' },
      { f: 'Claude', icon: 'heart' },
      { f: 'Gemini', icon: 'sun' },
      { f: 'Qwen', icon: 'seed' },
      { f: 'DeepSeek', icon: 'bolt' },
      { f: 'Doubao', icon: 'moon' }
    ];
    FAM.forEach(function (x) {
      LIST.push(ach('mem-fam-' + x.f.toLowerCase(), 'family', x.f + ' 家族',
        '集齐 10 个 ' + x.f + ' 家族模型', x.icon, 'R', { basic: 2 }, hFamily(x.f), need(10)));
    });
  })();

  // —— media 图像与视频 ——
  LIST.push(ach('mem-media-t2i-5', 'media', '画师入门', '集齐 5 张生图卡', 'image', 'R', { basic: 3 }, hMedia('t2i'), need(5)));
  LIST.push(ach('mem-media-t2i-20', 'media', '画廊主理人', '集齐 20 张生图卡', 'gem', 'SR', { sr: 1 }, hMedia('t2i'), need(20)));
  LIST.push(ach('mem-media-t2v-3', 'media', '导演初体验', '集齐 3 张生视频卡', 'film', 'R', { basic: 3 }, hMedia('t2v'), need(3)));
  LIST.push(ach('mem-media-t2v-10', 'media', '片场老手', '集齐 10 张生视频卡', 'rocket', 'SR', { sr: 1 }, hMedia('t2v'), need(10)));

  // —— legacy 历史名录 ——
  LIST.push(ach('mem-legacy-10', 'legacy', '旧时光', '集齐 10 个历史或名录模型', 'scroll', 'R', { basic: 3 },
    hPool(LEGACY_POOLS), cappedPool(10, LEGACY_POOLS)));
  LIST.push(ach('mem-legacy-30', 'legacy', '活化石', '集齐 30 个历史或名录模型', 'book', 'R', { basic: 3 },
    hPool(LEGACY_POOLS), cappedPool(30, LEGACY_POOLS)));
  LIST.push(ach('mem-legacy-60', 'legacy', '博物馆长', '集齐 60 个历史或名录模型', 'hourglass', 'SR', { sr: 1 },
    hPool(LEGACY_POOLS), cappedPool(60, LEGACY_POOLS)));
  LIST.push(ach('mem-legacy-all', 'legacy', '通史达成', '集齐全部历史与名录模型', 'crown', 'SSR', { ssr: 1 },
    hPool(LEGACY_POOLS), cappedPool(99999, LEGACY_POOLS)));

  // —— skin 造型师 ——
  LIST.push(ach('mem-skin-3', 'skin', '换装新手', '给 3 个模型换过皮肤', 'palette', 'R', { basic: 2 }, hSkin, need(3)));
  LIST.push(ach('mem-skin-10', 'skin', '造型助理', '给 10 个模型换过皮肤', 'spark', 'R', { basic: 3 }, hSkin, need(10)));
  LIST.push(ach('mem-skin-30', 'skin', '造型师', '给 30 个模型换过皮肤', 'gem', 'SR', { sr: 1 }, hSkin, need(30)));
  LIST.push(ach('mem-skin-60', 'skin', '首席造型师', '给 60 个模型换过皮肤', 'medal', 'SR', { sr: 1 }, hSkin, need(60)));

  // —— time 时光 ——
  LIST.push(ach('mem-time-streak-3', 'time', '三日之约', '连续登录 3 天', 'calendar', 'R', { basic: 2 }, hStreak, need(3)));
  LIST.push(ach('mem-time-streak-7', 'time', '一周不断', '连续登录 7 天', 'calendar', 'R', { basic: 3 }, hStreak, need(7)));
  LIST.push(ach('mem-time-streak-14', 'time', '半月坚持', '连续登录 14 天', 'sun', 'R', { basic: 2 }, hStreak, need(14)));
  LIST.push(ach('mem-time-streak-30', 'time', '满月常客', '连续登录 30 天', 'moon', 'SR', { sr: 1 }, hStreak, need(30)));
  LIST.push(ach('mem-time-lv-10', 'time', '十级新秀', '等级达到 Lv.10', 'rocket', 'R', { basic: 3 }, hLevel, need(10)));
  LIST.push(ach('mem-time-lv-50', 'time', '五十级老兵', '等级达到 Lv.50', 'flag', 'SR', { sr: 1 }, hLevel, need(50)));
  LIST.push(ach('mem-time-lv-100', 'time', '百级传说', '等级达到 Lv.100', 'trophy', 'SSR', { ssr: 1 }, hLevel, need(100)));

  w.GAME_ACH = { list: LIST, groups: GROUPS, icons: ICONS };
})(window);
