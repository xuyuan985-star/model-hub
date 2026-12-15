/* tycoon-play.js — 星樱幽巷 · 夜巡奇谭（独立新玩法模块，替换旧提案 2+3 模块）
 * 严格 ES2019，Chrome 91+ / file:// 可用；不用 ?. / ?? / .replaceAll( / .at(；不用 console.*。
 * 加载顺序：必须排在 tycoon.js 之后 —— 加载时同步包一层 w.Tycoon.open/close 与 w.__onBack。
 * 存档：走 tycoon.js 现有的 'tycoon.json'（S.play.dive 懒建，绝不改 freshState）。
 * 数值：全部集中在下面这一处 CFG；奖励只写 gold / vouchers / intelCards / relicBoxes，不写 diamonds。
 * 不导出 shopPool / cardBonus / lockedDupes —— tycoon.js 的 shopPool 守卫留空，pool 与现状逐位相同。
 */
(function (w) {
  'use strict';

  var doc = w.document;
  var STORE = 'tycoon.json';   // 与 tycoon.js:8 同名的现有存档 key
  var PLAY_VER = 1;

  // ==================== 参数表（全部集中在这里，改数值只改这一处） ====================
  var CFG = {
    // —— 局结构（12 层长线肉鸽：第5层中继精英 · 第12层双阶段绯月狐仙首领）——
    floors: 12, nodesPerFloor: 3, upgradesPick: 3,
    // —— 开局属性（同伴卡转属性）——
    hpBase: 66, powerBase: 12, luckBase: 8,
    cardPowerW: { R: 2, SR: 4, SSR: 7, UR: 11 },
    cardHpW: { R: 6, SR: 12, SSR: 22, UR: 36 },
    cardLuckW: { R: 2, SR: 4, SSR: 7, UR: 11 },
    scorePowerW: 0.08, starStep: 0.12,
    // —— 难度曲线（12 层阶梯压迫，靠羁绊 + 意图克制 + 必杀规划通关）——
    diffBase: 11, diffGrow: 1.23, diffJitter: 0.14,
    eliteMul: 1.48, bossDiffMul: 1.92,
    winChance: function (power, diff) { return clamp(0.14, 0.94, power / (power + diff)); },
    smartChance: function (luck, diff) { return clamp(0.18, 0.90, luck / (luck + diff)); },
    // —— 奖惩 ——
    hardReward: 1.0, smartReward: 0.65, winPowerGain: 2, powerGrowCap: 60,
    loseHpMul: 0.20, smartFailHpMul: 0.08, healOnFloorMul: 0.10,
    treasureRenown: 5, renownPerFloorMul: 2, bossRewardMul: 2.5,
    comboRewardStep: 0.14, comboCap: 5,
    shopCost: 4, shopHealMul: 0.25,
    defeatKeep: 0.35,
    // —— 经济（与全局 900 天经济曲线严格对齐，杜绝膨胀；绝不产 diamonds）——
    yardstickMult: 1.0,
    goldSecPerRenown: 10, voucherPerRenown: 45, voucherMaxPerRun: 2,
    bossClearGoldSec: 90,
    // —— 局外成长 ——
    badgePerRun: 4, badgePerClear: 10,
    perkCosts: [4, 9, 16, 26, 40], perkGain: { hp: 12, power: 3, luck: 2, gold: 3, street: 2.5 },
    bossRelicBox: 1, bossBagMax: 999, intelOnBossClear: 1,
    // —— 三选一强化池 ——
    upgrades: [
      { t: 'power', v: 4, n: '利刃特训 · 战力 +4', icon: '⚔️' },
      { t: 'hp', v: 12, n: '厚实护甲 · 生命上限 +12', icon: '🛡️' },
      { t: 'luck', v: 3, n: '夜视直觉 · 寻宝 +3', icon: '🍀' },
      { t: 'combo', v: 2, n: '连击心法 · 连击 +2', icon: '🔥' },
      { t: 'heal', v: 0.25, n: '应急药包 · 回复 25% 生命', icon: '🧪' },
      { t: 'scout', v: 1, n: '街巷情报 · 看清下一层', icon: '🔭' }
    ],
    // —— 奇遇事件池（每项 2 个选项，cost 以名声支付）——
    events: [
      { id: 'ev_spring', icon: '⛲', name: '街角清泉', desc: '月光下的清泉，映着谁的影子。', opts: [
        { label: '💧 饮一口 · 回复 12% 生命', cost: 0, effects: [{ t: 'heal', v: 0.12 }] },
        { label: '🏺 装瓶带走 · 名声 +4', cost: 0, effects: [{ t: 'renown', v: 4 }] }
      ] },
      { id: 'ev_merchant', icon: '🧳', name: '神秘行商', desc: '“想变强吗？用名声来换。”', opts: [
        { label: '⚔️ 花 4 名声 · 战力 +5', cost: 4, effects: [{ t: 'power', v: 5 }] },
        { label: '🚶 转身离开', cost: 0, effects: [] }
      ] },
      { id: 'ev_clinic', icon: '🏥', name: '幽巷诊所', desc: '白大褂的老板娘递来一杯温热的药茶。', opts: [
        { label: '💊 花 3 名声 · 回复 30% 生命', cost: 3, effects: [{ t: 'heal', v: 0.30 }] },
        { label: '🍀 花 2 名声 · 寻宝 +4', cost: 2, effects: [{ t: 'luck', v: 4 }] }
      ] },
      { id: 'ev_fox', icon: '🦊', name: '狐火神社祈愿', desc: '石阶尽头的赤红鸟居亮起狐火，风铃轻响。', opts: [
        { label: '🔥 虔诚参拜 · 连击 +2 且 战力 +3', cost: 2, effects: [{ t: 'combo', v: 2 }, { t: 'power', v: 3 }] },
        { label: '🎐 摇动御神签 · 名声 +6', cost: 0, effects: [{ t: 'renown', v: 6 }] }
      ] },
      { id: 'ev_books', icon: '📜', name: '深夜旧书摊', desc: '摊主从纸箱底翻出一本泛黄的夜巡手札。', opts: [
        { label: '🔭 研读手札 · 洞察下层 + 寻宝 +3', cost: 2, effects: [{ t: 'scout', v: 1 }, { t: 'luck', v: 3 }] },
        { label: '🛡️ 换取护身符 · 生命上限 +15', cost: 3, effects: [{ t: 'hp', v: 15 }] }
      ] },
      { id: 'ev_fortune', icon: '🔮', name: '夜樱占卜屋', desc: '水晶球映出樱瓣轨迹，少女微笑着翻开塔罗牌。', opts: [
        { label: '✨ 抽取星辰牌 · 战力 +4 & 回复 15% 生命', cost: 3, effects: [{ t: 'power', v: 4 }, { t: 'heal', v: 0.15 }] },
        { label: '🌙 听一句箴言 · 免费名声 +5', cost: 0, effects: [{ t: 'renown', v: 5 }] }
      ] }
    ]
  };

  var PERKS = [
    { k: 'street', icon: '🏮', name: '幽巷商道威望（主街永久）', desc: '整个商业街常驻营收 +' + CFG.perkGain.street + '% / 级（满级永久 +12.5%）' },
    { k: 'hp', icon: '❤️', name: '生命强化', desc: '开局生命上限 +' + CFG.perkGain.hp + ' / 级' },
    { k: 'power', icon: '⚔️', name: '战力强化', desc: '开局战力 +' + CFG.perkGain.power + ' / 级' },
    { k: 'luck', icon: '🍀', name: '寻宝强化', desc: '开局寻宝 +' + CFG.perkGain.luck + ' / 级' },
    { k: 'gold', icon: '🪙', name: '结算强化', desc: '每次夜巡结算额外 +' + CFG.perkGain.gold + ' 秒稳态收益 / 级' }
  ];

  // 同伴家族专属合体必杀台词与独立机制效果
  var FAM_ULT = {
    Gemini:   { cry: '「星轨双影 · 天秤裁决！」', fx: 'renown', tag: '✨ 名声+25%' },
    Qwen:     { cry: '「流云霓裳 · 紫微剑阵！」', fx: 'renown', tag: '✨ 名声+25%' },
    DeepSeek: { cry: '「深度推理 · 鲸落沧海！」', fx: 'energy', tag: '⚡ 返还1格必杀' },
    Kimi:     { cry: '「长夜星月 · 无限回响！」', fx: 'energy', tag: '⚡ 返还1格必杀' },
    Claude:   { cry: '「温润星火 · 苍穹共鸣！」', fx: 'heal',   tag: '❤️ 全队回血22%' },
    Doubao:   { cry: '「萌力超频 · 甜心风暴！」', fx: 'heal',   tag: '❤️ 全队回血22%' },
    GPT:      { cry: '「全知矩阵 · 创世光束！」', fx: 'power',  tag: '⚔️ 本局战力+3' }
  };
  function ultSpecOf(c) {
    var fam = (c && c.waifu && c.waifu.fam) ? c.waifu.fam : 'GPT';
    return FAM_ULT[fam] || FAM_ULT.GPT;
  }

  // 6 大夜巡同伴组合羁绊（真实生效于开局属性、克制胜率、回血、名声）
  function evalPartyBonds(cards) {
    var famCnt = {}, fams = [], ssrPlus = 0, totStars = 0, i;
    for (i = 0; i < cards.length; i++) {
      var c = cards[i];
      var fm = (c.waifu && c.waifu.fam) ? c.waifu.fam : 'Other';
      if (!famCnt[fm]) { famCnt[fm] = 0; fams.push(fm); }
      famCnt[fm] += 1;
      if (c.rarity === 'SSR' || c.rarity === 'UR') ssrPlus++;
      totStars += (c.stars || 1);
    }
    var hasPair = false;
    for (var k in famCnt) if (famCnt[k] >= 2) hasPair = true;
    var list = [
      { id: 'same_fam', on: hasPair, name: '🌸 同门齐心', desc: '战力+6 · 连击+10%' },
      { id: 'tri_fam', on: fams.length >= 3, name: '🌈 三色协奏', desc: '寻宝+5 · 克制胜率+5%' },
      { id: 'star_ace', on: ssrPlus >= 1, name: '👑 星辉王牌', desc: '生命+24 · 开局2格必杀' },
      { id: 'dual_mind', on: (famCnt.Gemini && famCnt.DeepSeek) || (famCnt.GPT && famCnt.Claude), name: '✨ 智算双璧', desc: '完美克制回复6%生命' },
      { id: 'idol_trio', on: (famCnt.Doubao && famCnt.Qwen) || (famCnt.Doubao && famCnt.Kimi), name: '🎀 萌音女团', desc: '宝箱/奇遇名声+30%' },
      { id: 'full_star', on: totStars >= 6, name: '🔥 满星共鸣', desc: '全队基础属性×1.12' }
    ];
    var map = {};
    for (i = 0; i < list.length; i++) if (list[i].on) map[list[i].id] = 1;
    return { list: list, map: map };
  }

  // 敌方意图与战术克制系统（完全区别于火候条！读意图选克制指令 + 3格同伴合体必杀）
  var INTENTS = [
    { id: 'smash', icon: '💢', name: '蓄力猛击', counter: 'guard', hint: '敌方蓄力重击，宜用「🛡️ 护阵反击」克制！' },
    { id: 'ambush', icon: '🌫️', name: '迷雾设伏', counter: 'rush', hint: '敌方藏身迷雾，宜用「⚡ 破阵突袭」克制！' },
    { id: 'hex', icon: '🔮', name: '妖术咏唱', counter: 'feint', hint: '敌方正在咏唱，宜用「🍀 灵巧打断」克制！' }
  ];
  var FOE_ART = {
    fight: 'assets/tycoon/foe_mob.png',
    elite: 'assets/tycoon/foe_elite.png',
    boss: 'assets/tycoon/foe_boss.png'
  };

  var KIND = {
    fight: { icon: '🏮', name: '提灯影妖', desc: '幽巷影狐怪客 · 观察意图克制破敌' },
    elite: { icon: '⚔️', name: '赤瞳剑姬', desc: '精英夜叉 · 丰厚名声与强力祝福' },
    boss: { icon: '👑', name: '绯月狐仙', desc: '双阶段幽巷之主 · 击败必得奇物盲盒 + 90s 金币 + 礼券！' },
    treasure: { icon: '🎁', name: '遗落宝箱', desc: '白得名声与能量' },
    shop: { icon: '🍜', name: '夜市热汤摊', desc: '用名声回复生命' },
    event: { icon: '🦊', name: '幽巷奇遇', desc: '随机事件，二选一' }
  };

  // ==================== 每次现取的守卫（禁止缓存成顶层变量） ====================
  function fx() { return w.TycoonFx || null; }
  function ts() { return w.TycoonStage || null; }
  function td() { return w.TycoonData || null; }
  function S0() { return (w.Tycoon && w.Tycoon.state) ? w.Tycoon.state() : null; }
  function sfx(kind, tier) {
    try { if (w.GameSound && w.GameSound.sfx) w.GameSound.sfx(kind, tier); } catch (e) { /* 静默 */ }
  }

  // ==================== 小工具 ====================
  function num(x, fb) { return (typeof x === 'number' && isFinite(x)) ? x : fb; }
  function clamp(lo, hi, v) { v = num(v, lo); return v < lo ? lo : (v > hi ? hi : v); }
  function clampInt(v, lo, hi) { v = Math.floor(num(v, lo)); return v < lo ? lo : (v > hi ? hi : v); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(n) {
    var v = Number(n) || 0, abs = Math.abs(v), sg = v < 0 ? '-' : '';
    if (abs >= 1e12) return sg + (abs / 1e12).toFixed(2) + '万亿';
    if (abs >= 1e8) return sg + (abs / 1e8).toFixed(2) + '亿';
    if (abs >= 1e4) return sg + (abs / 1e4).toFixed(2) + '万';
    if (abs >= 100) return sg + Math.floor(abs).toLocaleString('zh-CN');
    return Number.isInteger(abs) ? sg + abs : sg + abs.toFixed(1);
  }
  function pct(x) { return Math.round(clamp(0, 1, x) * 100) + '%'; }
  function starStr(n) {
    var s = '', c = clampInt(n, 1, 5);
    for (var i = 0; i < c; i++) s += '★';
    return s;
  }
  function mkRand(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function runRand(run) {
    var s = ((Math.floor(num(run.rng, 1)) >>> 0) + 0x6D2B79F5) >>> 0;
    run.rng = s;
    var t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  // ==================== 存档：S.play.dive 懒建（绝不改 freshState） ====================
  function freshDive() {
    return { best: 0, runs: 0, clears: 0, badge: 0, perks: { street: 0, hp: 0, power: 0, luck: 0, gold: 0 }, bossBags: 0, run: null };
  }
  function normDive(d) {
    if (!d || typeof d !== 'object') d = freshDive();
    d.best = Math.max(0, Math.floor(num(d.best, 0)));
    d.runs = Math.max(0, Math.floor(num(d.runs, 0)));
    d.clears = Math.max(0, Math.floor(num(d.clears, 0)));
    d.badge = Math.max(0, Math.floor(num(d.badge, 0)));
    d.bossBags = Math.max(0, Math.floor(num(d.bossBags, 0)));
    var pk = (d.perks && typeof d.perks === 'object') ? d.perks : {};
    var maxLv = CFG.perkCosts.length;
    d.perks = {
      street: clampInt(num(pk.street, 0), 0, maxLv),
      hp: clampInt(num(pk.hp, 0), 0, maxLv),
      power: clampInt(num(pk.power, 0), 0, maxLv),
      luck: clampInt(num(pk.luck, 0), 0, maxLv),
      gold: clampInt(num(pk.gold, 0), 0, maxLv)
    };
    d.run = normRun(d.run);
    return d;
  }
  function normRun(r) {
    if (!r || typeof r !== 'object') return null;
    var floor = Math.floor(num(r.floor, 1));
    if (!(floor >= 1 && floor <= CFG.floors)) return null;
    var seed = (Math.floor(num(r.seed, 1)) || 1);
    var nodes = [], i;
    if (r.nodes && r.nodes.length) {
      for (i = 0; i < r.nodes.length; i++) {
        var n = r.nodes[i];
        if (!n || typeof n !== 'object') continue;
        var k = String(n.kind || 'fight');
        if (!KIND[k]) k = 'fight';
        nodes.push({
          id: String(n.id || ('f' + floor + '_' + i)), kind: k, done: !!n.done,
          diff: Math.max(1, Math.round(num(n.diff, 1))),
          renown: Math.max(0, Math.round(num(n.renown, 0))),
          ev: Math.max(0, Math.floor(num(n.ev, 0))),
          intent: clampInt(num(n.intent, (floor + i) % 3), 0, 2),
          bossHp: k === 'boss' ? clampInt(num(n.bossHp, 2), 1, 2) : 1
        });
      }
    }
    if (!nodes.length) nodes = genNodesFor(seed, floor);
    var hpMax = Math.max(1, Math.round(num(r.hpMax, CFG.hpBase)));
    var hp = Math.max(0, Math.min(hpMax, Math.round(num(r.hp, hpMax))));
    if (!(hp > 0)) return null;
    var party = [];
    if (r.party && r.party.length) {
      for (i = 0; i < r.party.length; i++) if (typeof r.party[i] === 'string' && r.party[i]) party.push(r.party[i]);
    }
    var pick = null;
    if (r.pick && r.pick.length) {
      pick = [];
      for (i = 0; i < r.pick.length; i++) {
        var u = r.pick[i];
        if (!u || typeof u !== 'object') continue;
        pick.push({ id: String(u.id || ('u' + i)), t: String(u.t || 'power'), v: num(u.v, 0), n: String(u.n || ''), icon: String(u.icon || '✨') });
      }
      if (!pick.length) pick = null;
    }
    var log = [];
    if (r.log && r.log.length) {
      for (i = Math.max(0, r.log.length - 12); i < r.log.length; i++) log.push(String(r.log[i]));
    }
    var phase = r.phase === 'enc' ? 'enc' : 'map';
    var cur = Math.floor(num(r.cur, -1));
    if (phase === 'enc' && (!(cur >= 0 && cur < nodes.length) || nodes[cur].done)) { phase = 'map'; cur = -1; }
    return {
      seed: seed, rng: (Math.floor(num(r.rng, 1)) >>> 0) || 1, floor: floor,
      hp: hp, hpMax: hpMax,
      power: Math.max(0, Math.round(num(r.power, CFG.powerBase))),
      luck: Math.max(0, Math.round(num(r.luck, CFG.luckBase))),
      renown: Math.max(0, Math.round(num(r.renown, 0))),
      combo: Math.max(0, Math.round(num(r.combo, 0))),
      party: party, nodes: nodes, pick: pick, log: log,
      startedAt: num(r.startedAt, Date.now()), phase: phase, cur: cur,
      winPwr: Math.max(0, num(r.winPwr, 0)), scoutFloor: Math.max(0, Math.floor(num(r.scoutFloor, 0))),
      ult: clampInt(num(r.ult, 1), 0, 3),
      bonds: (r.bonds && typeof r.bonds === 'object') ? r.bonds : {}
    };
  }
  function ensurePlay() {
    var s = S0();
    if (!s) return null;
    var p = s.play;
    if (!p || typeof p !== 'object' || p.ver !== PLAY_VER || !p.dive || typeof p.dive !== 'object') {
      // 旧版本不可信（含旧提案 2+3 的 auction/showcase）→ 只丢本玩法自己的子对象，不碰 S 其他字段
      p = { ver: PLAY_VER, dive: freshDive() };
      s.play = p;
    }
    p.dive = normDive(p.dive);
    return p.dive;
  }
  function savePlay() {
    var s = S0();
    if (!s) return false;
    try { return !!(w.Core && w.Core.store && w.Core.store.set(STORE, s)); } catch (e) { return false; }
  }

  // ==================== 标尺（已购商铺的无加成稳态秒产；pool=0 / msMult=1 / temp=0） ====================
  function yardstick() {
    var s = S0();
    if (!s) return 0;
    var TD = td();
    if (!TD || !TD.SHOPS || !TD.CALC || !TD.CALC.shopGps) return 0;
    var sum = 0, i;
    for (i = 0; i < TD.SHOPS.length; i++) {
      var def = TD.SHOPS[i];
      var st = s.shops && s.shops[def.id];
      if (!st || !st.owned) continue;
      var bg = num(def.baseGps, 0);
      if (!(bg > 0)) continue;
      var lv = Math.max(1, Math.floor(num(st.level, 1)));
      var g = 0;
      try { g = TD.CALC.shopGps(bg, lv, 1, 0, 0); } catch (e) { g = 0; }
      if (isFinite(g) && g > 0) sum += g;
    }
    return sum * CFG.yardstickMult;
  }

  // ==================== 同伴卡（只读公开 API；带降级分支） ====================
  var cardCache = null, cardMap = null;
  function invalidateCards() { cardCache = null; cardMap = null; }
  function buildCardMap() {
    var G = w.Game || {}, TS = ts(), s = S0();
    var out = [], k;
    var col = {}, dupes = {}, cat = {}, list = [];
    try { if (G.collectedMap) col = G.collectedMap() || {}; } catch (e) { col = {}; }
    try { if (G.dupeMap) dupes = G.dupeMap() || {}; } catch (e2) { dupes = {}; }
    try {
      if (G.catalog) {
        var c = G.catalog();
        list = (c && c.list) || [];
        for (var i = 0; i < list.length; i++) cat[list[i].key] = list[i];
      }
    } catch (e3) { list = []; cat = {}; }
    var stars = (s && s.cardStars) || {};
    var rarRank = { UR: 4, SSR: 3, SR: 2, R: 1 };
    for (k in col) {
      var m = cat[k];
      if (!m) m = { key: k, name: k, creator: col[k] || 'OpenAI', rarity: 'R', score: 30, axes: [40, 50, 50, 50, 40, 50] };
      var wf = null;
      if (TS && TS.resolveCardWaifu) { try { wf = TS.resolveCardWaifu(m); } catch (e4) { wf = null; } }
      var dup = Math.floor(num(dupes[k], 0));
      var trained = Math.max(1, Math.floor(num(stars[k], 1)));
      var eff = Math.min(5, trained + Math.min(2, Math.floor(dup / 2)));
      out.push({
        key: k, name: m.name || k, creator: m.creator || 'OpenAI', rarity: m.rarity || 'R',
        score: num(m.score, 30), waifu: wf, stars: eff
      });
    }
    out.sort(function (a, b) {
      return (rarRank[b.rarity] - rarRank[a.rarity]) || (b.stars - a.stars) || (b.score - a.score);
    });
    return out;
  }
  function ownedCards() {
    if (cardCache) return cardCache;
    var arr = null;
    var T = w.Tycoon;
    if (T && T.getOwnedCards) {
      try { var a = T.getOwnedCards(); if (a && typeof a.length === 'number') arr = a; } catch (e) { arr = null; }
    }
    if (!arr) arr = buildCardMap();
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var c = arr[i];
      if (!c || !c.key) continue;
      out.push({
        key: String(c.key), name: String(c.name || c.key), creator: String(c.creator || ''),
        rarity: String(c.rarity || 'R'), score: num(c.score, 30),
        stars: Math.max(1, Math.min(5, Math.floor(num(c.stars, 1)))),
        waifu: c.waifu || null
      });
    }
    cardCache = out; cardMap = {};
    for (var j = 0; j < out.length; j++) cardMap[out[j].key] = out[j];
    return out;
  }
  function getCard(key) {
    if (!cardMap) ownedCards();
    return (key && cardMap && cardMap[key]) || null;
  }
  function avatarHtml(c) {
    var wf = c && c.waifu;
    if (wf && wf.pxFile) {
      var TS = ts();
      var url = (TS && TS.pxUrl) ? TS.pxUrl(wf.pxFile) : ('assets/px/' + wf.pxFile + '.png');
      return '<img class="p2-ava" alt="" src="' + esc(url) + '" onerror="this.style.display=\'none\'">';
    }
    return '<span class="p2-ava p2-ava-ph">' + esc((c && c.name) ? c.name.charAt(0) : '？') + '</span>';
  }

  // ==================== 队伍与开局属性 ====================
  var partySel = [null, null, null], partyInited = false;
  function partyKeys() {
    var out = [];
    for (var i = 0; i < partySel.length; i++) if (partySel[i]) out.push(partySel[i]);
    return out;
  }
  function initParty() {
    if (partyInited) return;
    partyInited = true;
    partySel = [null, null, null];
    var owned = ownedCards();
    for (var i = 0; i < 3 && i < owned.length; i++) partySel[i] = owned[i].key;
  }
  function rerollParty() {
    var owned = ownedCards();
    if (!owned.length) { note('还没有看板娘，先去抽卡页试试手气', 0); return; }
    var pool = owned.slice(0);
    partySel = [null, null, null];
    for (var i = 0; i < 3 && pool.length; i++) {
      var k = Math.floor(Math.random() * pool.length);
      if (k >= pool.length) k = pool.length - 1;
      partySel[i] = pool.splice(k, 1)[0].key;
    }
    partyInited = true; pickerSlot = null;
    sfx('flip', 1);
    render();
  }
  function partyStats(keys) {
    var d = ensurePlay();
    var perks = (d && d.perks) || {};
    var PG = CFG.perkGain;
    var hpMax = CFG.hpBase + Math.max(0, num(perks.hp, 0)) * PG.hp;
    var power = CFG.powerBase + Math.max(0, num(perks.power, 0)) * PG.power;
    var luck = CFG.luckBase + Math.max(0, num(perks.luck, 0)) * PG.luck;
    var cards = [];
    for (var i = 0; i < keys.length; i++) {
      var c = getCard(keys[i]);
      if (!c) continue;
      cards.push(c);
      var r = String(c.rarity || 'R');
      var sm = 1 + CFG.starStep * (c.stars - 1);
      hpMax += Math.round((CFG.cardHpW[r] || CFG.cardHpW.R) * sm);
      power += Math.round((CFG.cardPowerW[r] || CFG.cardPowerW.R) * sm + Math.max(0, num(c.score, 0)) * CFG.scorePowerW);
      luck += Math.round((CFG.cardLuckW[r] || CFG.cardLuckW.R) * sm);
    }
    var bonds = evalPartyBonds(cards);
    if (bonds.map.same_fam) power += 6;
    if (bonds.map.tri_fam) luck += 5;
    if (bonds.map.star_ace) hpMax += 24;
    if (bonds.map.full_star) {
      hpMax = Math.round(hpMax * 1.12);
      power = Math.round(power * 1.12);
      luck = Math.round(luck * 1.12);
    }
    return { hpMax: Math.max(1, Math.round(hpMax)), power: Math.round(power), luck: Math.round(luck), cards: cards, bonds: bonds };
  }

  // ==================== 楼层节点生成（确定性；与局内 rng 分流） ====================
  function genNodesFor(seed, floor) {
    var rnd = mkRand(((seed >>> 0) ^ Math.imul(floor, 2654435761)) >>> 0);
    var base = floor * CFG.renownPerFloorMul;
    function jitter() { return 1 - CFG.diffJitter + rnd() * (2 * CFG.diffJitter); }
    function diffOf(mul) { return Math.max(1, Math.round(CFG.diffBase * Math.pow(CFG.diffGrow, floor - 1) * mul * jitter())); }
    var nodes = [], i;
    if (floor >= CFG.floors) {
      nodes.push({ id: 'f' + floor + '_0', kind: 'boss', done: false, diff: diffOf(CFG.bossDiffMul), renown: Math.max(1, Math.round(base * CFG.bossRewardMul)), ev: 0, intent: Math.floor(rnd() * 3), bossHp: 2 });
      return nodes;
    }
    // 第 5 层与第 11 层设为必经精英守关战，拉长策略张力
    if (floor === 5 || floor === 11) {
      nodes.push({ id: 'f' + floor + '_0', kind: 'elite', done: false, diff: diffOf(CFG.eliteMul), renown: Math.max(1, Math.round(base * CFG.eliteMul * 1.15)), ev: 0, intent: Math.floor(rnd() * 3), bossHp: 1 });
      nodes.push({ id: 'f' + floor + '_1', kind: 'shop', done: false, diff: 0, renown: 0, ev: 0, intent: 0, bossHp: 1 });
      nodes.push({ id: 'f' + floor + '_2', kind: 'event', done: false, diff: 0, renown: 0, ev: Math.floor(rnd() * CFG.events.length), intent: 0, bossHp: 1 });
      return nodes;
    }
    nodes.push({ id: 'f' + floor + '_0', kind: 'fight', done: false, diff: diffOf(1), renown: Math.max(1, Math.round(base * CFG.hardReward)), ev: 0, intent: Math.floor(rnd() * 3), bossHp: 1 });
    var pool = ['fight', 'fight', 'fight', 'fight', 'fight', 'fight', 'fight', 'fight',
      'elite', 'elite', 'elite', 'treasure', 'treasure', 'shop', 'shop', 'shop', 'event', 'event', 'event'];
    for (i = 1; i < CFG.nodesPerFloor; i++) {
      var kind = pool[Math.floor(rnd() * pool.length)] || 'fight';
      if (kind === 'elite' && floor < 3) kind = 'fight';
      var nd = { id: 'f' + floor + '_' + i, kind: kind, done: false, diff: 0, renown: 0, ev: 0, intent: Math.floor(rnd() * 3), bossHp: 1 };
      if (kind === 'fight') { nd.diff = diffOf(1); nd.renown = Math.max(1, Math.round(base * CFG.hardReward)); }
      else if (kind === 'elite') { nd.diff = diffOf(CFG.eliteMul); nd.renown = Math.max(1, Math.round(base * CFG.eliteMul)); }
      else if (kind === 'treasure') { nd.renown = CFG.treasureRenown; }
      else if (kind === 'event') { nd.ev = Math.floor(rnd() * CFG.events.length); }
      nodes.push(nd);
    }
    return nodes;
  }

  // ==================== 强化 / 事件效果 ====================
  function applyEffect(run, e) {
    if (!e) return;
    var t = String(e.t || ''), v = num(e.v, 0);
    if (t === 'power') run.power = Math.max(0, Math.round(run.power + v));
    else if (t === 'hp') { run.hpMax = Math.max(1, Math.round(run.hpMax + v)); run.hp = Math.min(run.hpMax, Math.round(run.hp + v)); }
    else if (t === 'luck') run.luck = Math.max(0, Math.round(run.luck + v));
    else if (t === 'combo') run.combo = Math.min(CFG.comboCap, Math.max(0, Math.round(run.combo + v)));
    else if (t === 'heal') run.hp = Math.min(run.hpMax, Math.round(run.hp + Math.round(run.hpMax * v)));
    else if (t === 'renown') run.renown = Math.max(0, Math.round(run.renown + v));
    else if (t === 'scout') run.scoutFloor = Math.max(run.scoutFloor, run.floor + 1);
  }
  function offerPick(run) {
    var pool = CFG.upgrades.slice(0), out = [];
    while (out.length < CFG.upgradesPick && pool.length) {
      var k = Math.floor(runRand(run) * pool.length);
      if (k >= pool.length) k = pool.length - 1;
      var u = pool.splice(k, 1)[0];
      out.push({ id: 'u_' + run.floor + '_' + out.length, t: u.t, v: u.v, n: u.n, icon: u.icon });
    }
    run.pick = out;
  }

  // ==================== 局生命周期 ====================
  function startRun(party, seed) {
    var d = ensurePlay();
    if (!d) return null;
    var keys = [], i;
    if (Object.prototype.toString.call(party) === '[object Array]') {
      for (i = 0; i < party.length; i++) if (typeof party[i] === 'string' && party[i]) keys.push(party[i]);
    } else {
      keys = partyKeys();
      if (!keys.length) {
        var owned = ownedCards();
        for (i = 0; i < 3 && i < owned.length; i++) keys.push(owned[i].key);
      }
    }
    var st = partyStats(keys);
    var sd = Math.floor(num(seed, 0));
    if (!(sd > 0)) sd = ((Math.floor(Math.random() * 0x7fffffff) ^ (Date.now() & 0xffffffff)) >>> 0) || 1;
    var run = {
      seed: sd, rng: (sd ^ 0x9e3779b9) >>> 0,
      floor: 1, hp: st.hpMax, hpMax: st.hpMax, power: st.power, luck: st.luck,
      renown: 0, combo: 0, party: keys, nodes: genNodesFor(sd, 1), pick: null,
      log: ['夜巡开始 · 第 1 层。'], startedAt: Date.now(), phase: 'map', cur: null,
      winPwr: 0, scoutFloor: 0,
      ult: (st.bonds && st.bonds.map && st.bonds.map.star_ace) ? 2 : 1,
      bonds: (st.bonds && st.bonds.map) ? st.bonds.map : {}
    };
    d.run = run;
    d.runs = Math.floor(num(d.runs, 0)) + 1;
    savePlay();
    lastResult = null; titleMode = false; pickerSlot = null; seg = 'dive';
    if (opened) render();
    return run;
  }

  function pickNode(i) {
    var d = ensurePlay();
    if (!d) return false;
    var run = d.run;
    if (!run || run.pick || run.phase !== 'map') return false;
    var idx = Math.floor(num(i, -1));
    if (!(idx >= 0 && idx < run.nodes.length)) return false;
    var node = run.nodes[idx];
    if (!node || node.done) return false;
    if (node.kind === 'treasure') {
      node.done = true;
      var rawT = Math.max(0, Math.round(num(node.renown, CFG.treasureRenown)));
      var gain = (run.bonds && run.bonds.idol_trio) ? Math.round(rawT * 1.3) : rawT;
      run.renown += gain;
      run.ult = Math.min(3, (run.ult || 0) + 1);
      run.log.push('第' + run.floor + '层 · 遗落宝箱：名声 +' + gain);
      if (run.log.length > 40) run.log.splice(0, run.log.length - 40);
      note('🎁 遗落宝箱：名声 +' + gain + ' · 合体能量 +1', 1);
      sfx('claim', 1);
      offerPick(run);
      savePlay(); render();
      return true;
    }
    run.cur = idx; run.phase = 'enc';
    savePlay(); render();
    return true;
  }

  function act(kind) {
    var d = ensurePlay();
    if (!d) return null;
    var run = d.run;
    if (!run || run.phase !== 'enc' || run.cur == null || run.pick) return null;
    var node = run.nodes[run.cur];
    if (!node || node.done) return null;
    var k = String(kind == null ? '' : kind);
    var res = null;

    if (node.kind === 'fight' || node.kind === 'elite' || node.kind === 'boss') {
      if (k === 'skip') {
        if (node.kind === 'boss') { note('首领战不可绕路', 0); return { ok: false, reason: 'no-skip' }; }
        node.done = true; run.phase = 'map'; run.cur = null;
        run.log.push('第' + run.floor + '层 · 绕路：白花一层（无强化机会）');
        if (run.log.length > 40) run.log.splice(0, run.log.length - 40);
        note('🚶 绕路离开，这一层什么都没发生', 0);
        sfx('nav', 0);
        if (run.floor < CFG.floors) run.floor = run.floor + 1;
        run.nodes = genNodesFor(run.seed, run.floor);
        run.pick = null;
        savePlay(); render();
        return { ok: true, act: 'skip', skipped: true, floor: run.floor };
      }
      var intent = INTENTS[clampInt(num(node.intent, 0), 0, INTENTS.length - 1)] || INTENTS[0];
      // 兼容旧指令名 hard/smart，并支持新战术指令 rush / guard / feint / ult
      if (k === 'hard') k = 'rush';
      if (k === 'smart') k = 'feint';
      if (k !== 'rush' && k !== 'guard' && k !== 'feint' && k !== 'ult') return null;

      if (k === 'ult') {
        if ((run.ult || 0) < 3) { note('合体必杀能量不足（需 3/3 格）', 0); return { ok: false, reason: 'no-ult' }; }
        run.ult = 0;
        var comboStepU = CFG.comboRewardStep + ((run.bonds && run.bonds.same_fam) ? 0.10 : 0);
        // 按出战的 3 位角色家族触发各自专属合体技效果！
        var uFxMap = {}, uTags = [], ui2;
        var pList = run.party || [];
        for (ui2 = 0; ui2 < pList.length; ui2++) {
          var uc = getCard(pList[ui2]);
          if (!uc) continue;
          var sp = ultSpecOf(uc);
          if (!uFxMap[sp.fx]) { uFxMap[sp.fx] = 1; uTags.push(sp.tag); }
        }
        var uMult = uFxMap.renown ? 1.85 : 1.5;
        var gainU = Math.round(node.renown * uMult * (1 + run.combo * comboStepU));
        run.renown += gainU;
        run.combo = Math.min(CFG.comboCap, run.combo + 1);
        if (uFxMap.energy) run.ult = Math.min(3, run.ult + 1);
        if (uFxMap.heal) run.hp = Math.min(run.hpMax, run.hp + Math.round(run.hpMax * 0.22));
        if (uFxMap.power) run.power += 3;
        if (run.winPwr < CFG.powerGrowCap) {
          var pgu = Math.min(CFG.winPowerGain, CFG.powerGrowCap - run.winPwr);
          run.power += pgu; run.winPwr += pgu;
        }
        // 合体必杀可直接双破 Boss 护盾！
        node.bossHp = 0;
        res = { ok: true, act: 'ult', win: true, gain: gainU, note: '🌸 合体必杀破敌！名声 +' + gainU + (uTags.length ? (' · ' + uTags.join(' ')) : '') };
      } else {
        var isCounter = (intent.counter === k);
        var triAdd = (run.bonds && run.bonds.tri_fam && isCounter) ? 0.05 : 0;
        var baseOdds = (k === 'feint') ? CFG.smartChance(run.luck, node.diff) : CFG.winChance(run.power, node.diff);
        var finalOdds = clamp(0.16, 0.96, baseOdds + (isCounter ? 0.22 : 0) + triAdd);
        var comboStep = CFG.comboRewardStep + ((run.bonds && run.bonds.same_fam) ? 0.10 : 0);
        if (runRand(run) < finalOdds) {
          // 第 12 层 Boss 双阶段护盾机制：非必杀击破第一层护盾后 Boss 换招进入第二阶段！
          if (node.kind === 'boss' && (node.bossHp || 1) > 1) {
            node.bossHp = 1;
            node.intent = (node.intent + 1 + Math.floor(runRand(run) * 2)) % INTENTS.length;
            run.ult = Math.min(3, (run.ult || 0) + (isCounter ? 2 : 1));
            var p1Gain = Math.round(node.renown * 0.45);
            run.renown += p1Gain;
            if (isCounter && run.bonds && run.bonds.dual_mind) {
              run.hp = Math.min(run.hpMax, run.hp + Math.round(run.hpMax * 0.06));
            }
            note('👑 击破绯月狐仙第 1 层护盾！名声 +' + p1Gain + ' · 她切换了新意图！', 2);
            sfx('burst', 2);
            savePlay(); render();
            return { ok: true, act: k, phaseBreak: true, bossHp: 1 };
          }
          var mult = k === 'feint' ? (isCounter ? 1.15 : 0.72) : (k === 'guard' ? (isCounter ? 1.1 : 0.85) : 1.0);
          var gainW = Math.round(node.renown * mult * (1 + run.combo * comboStep));
          run.renown += gainW;
          if (k === 'rush' || isCounter) run.combo = Math.min(CFG.comboCap, run.combo + 1);
          run.ult = Math.min(3, (run.ult || 0) + (isCounter ? 2 : 1));
          if (isCounter && run.bonds && run.bonds.dual_mind) {
            run.hp = Math.min(run.hpMax, run.hp + Math.round(run.hpMax * 0.06));
          }
          if (run.winPwr < CFG.powerGrowCap) {
            var pg = Math.min(CFG.winPowerGain, CFG.powerGrowCap - run.winPwr);
            run.power += pg; run.winPwr += pg;
          }
          var tag = isCounter ? '✨ 完美克制！' : '';
          res = { ok: true, act: k, win: true, gain: gainW, note: tag + '破敌成功！名声 +' + gainW + (isCounter ? ' · 必杀+2' : ' · 必杀+1') };
        } else {
          var rawMul = k === 'guard' ? (isCounter ? 0.08 : 0.12) : k === 'feint' ? 0.09 : CFG.loseHpMul;
          var dmg = Math.max(1, Math.round(run.hpMax * rawMul));
          run.hp = Math.max(0, run.hp - dmg);
          if (k === 'rush') run.combo = 0;
          run.ult = Math.min(3, (run.ult || 0) + 1);
          res = { ok: false, act: k, win: false, damage: dmg, note: (isCounter ? '勉强格挡…' : '招式受挫…') + '生命 -' + dmg + '（必杀+1）' };
        }
      }
      node.done = true;
      run.log.push('第' + run.floor + '层 · ' + res.note);
      if (run.log.length > 40) run.log.splice(0, run.log.length - 40);
      res.node = node.kind;
      res.floor = run.floor;
      note((res.ok ? '✅ ' : '❌ ') + res.note, res.ok ? 2 : 0);
      sfx(res.ok ? 'claim' : 'impact', res.ok ? 1 : 0);
      if (node.kind === 'boss') {
        if (res.ok) { res.cleared = true; res.result = settleRun('clear'); }
        else { res.defeat = true; res.result = settleRun('defeat'); }
        return res;
      }
      if (run.hp <= 0) {
        res.defeat = true; res.result = settleRun('defeat');
        return res;
      }
      offerPick(run);
      savePlay(); render();
      return res;
    }

    if (node.kind === 'shop') {
      if (k === 'buy') {
        if (run.renown < CFG.shopCost) { note('名声不足，买不起热汤', 0); return { ok: false, reason: 'poor' }; }
        if (run.hp >= run.hpMax) { note('生命已满，不需要热汤', 0); return { ok: false, reason: 'full' }; }
        run.renown -= CFG.shopCost;
        var heal = Math.max(1, Math.round(run.hpMax * CFG.shopHealMul));
        run.hp = Math.min(run.hpMax, run.hp + heal);
        res = { ok: true, act: 'buy', healed: heal, note: '热汤下肚，生命 +' + heal };
      } else if (k === 'leave') {
        res = { ok: true, act: 'leave', note: '离开了夜市摊' };
      } else return null;
      node.done = true; run.phase = 'map'; run.cur = null;
      run.log.push('第' + run.floor + '层 · ' + res.note);
      if (run.log.length > 40) run.log.splice(0, run.log.length - 40);
      note('🏮 ' + res.note, 1);
      sfx('claim', 0);
      offerPick(run); savePlay(); render();
      return res;
    }

    if (node.kind === 'event') {
      var evs = CFG.events;
      var ev = evs.length ? (evs[Math.floor(num(node.ev, 0)) % evs.length] || evs[0]) : null;
      if (!ev) return null;
      var mi = /^opt(\d+)$/.exec(k);
      if (!mi) return null;
      var oi = Math.floor(num(Number(mi[1]), -1));
      var opt = ev.opts && ev.opts[oi];
      if (!opt) return null;
      if (run.renown < num(opt.cost, 0)) { note('名声不足，选不了这一项', 0); return { ok: false, reason: 'poor' }; }
      run.renown -= Math.max(0, num(opt.cost, 0));
      for (var ei = 0; ei < (opt.effects || []).length; ei++) applyEffect(run, opt.effects[ei]);
      res = { ok: true, act: k, note: ev.name + '：' + opt.label };
      node.done = true; run.phase = 'map'; run.cur = null;
      run.log.push('第' + run.floor + '层 · ' + res.note);
      if (run.log.length > 40) run.log.splice(0, run.log.length - 40);
      note('❓ ' + res.note, 1);
      sfx('claim', 0);
      if (run.hp <= 0) { res.defeat = true; res.result = settleRun('defeat'); return res; }
      offerPick(run); savePlay(); render();
      return res;
    }

    return null;
  }

  function takeUpgrade(i) {
    var d = ensurePlay();
    if (!d) return false;
    var run = d.run;
    if (!run || !run.pick) return false;
    var idx = Math.floor(num(i, -1));
    var up = run.pick[idx];
    if (!up) return false;
    applyEffect(run, { t: up.t, v: up.v });
    run.pick = null;
    var heal = Math.max(0, Math.round(run.hpMax * CFG.healOnFloorMul));
    run.hp = Math.min(run.hpMax, run.hp + heal);
    var prev = run.floor;
    if (run.floor < CFG.floors) run.floor = run.floor + 1;
    run.phase = 'map'; run.cur = null;
    run.nodes = genNodesFor(run.seed, run.floor);
    run.log.push('第' + prev + '层通过 · 强化：' + up.n);
    if (run.log.length > 40) run.log.splice(0, run.log.length - 40);
    note('✨ ' + up.n, 2);
    sfx('cell', 1);
    savePlay(); render();
    return true;
  }

  // mode: 'voluntary' | 'defeat' | 'clear'
  function settleRun(mode) {
    var d = ensurePlay();
    if (!d) return null;
    var run = d.run;
    if (!run) return lastResult || null;
    var factor = mode === 'defeat' ? CFG.defeatKeep : 1;
    var rawRenown = Math.max(0, Math.floor(num(run.renown, 0)));
    var renownGain = Math.floor(rawRenown * factor);
    var yard = yardstick();
    var gold = 0, pgold = 0;
    var cleared = mode === 'clear';
    var fl = Math.floor(num(run.floor, 1));
    if (yard > 0) {
      pgold = Math.floor(Math.max(0, num(d.perks.gold, 0)) * CFG.perkGain.gold * yard);
      gold = Math.floor(renownGain * yard * CFG.goldSecPerRenown) + pgold + (cleared ? Math.floor(yard * (CFG.bossClearGoldSec || 90)) : 0);
    }
    // 12 层阶梯里程碑奖池：第5层破精英必得礼券 · 第9层必得情报卡 · 第12层通关必得奇物盲盒+灯火券
    var vouchers = Math.min(CFG.voucherMaxPerRun, Math.floor(renownGain / CFG.voucherPerRenown) + (fl >= 6 || cleared ? 1 : 0));
    var relicBoxes = 0, intel = (fl >= 9 || cleared) ? 1 : 0, lanternTk = 0;
    if (cleared) {
      d.clears = Math.floor(num(d.clears, 0)) + 1;
      relicBoxes = CFG.bossRelicBox;
      d.bossBags = Math.floor(num(d.bossBags, 0)) + relicBoxes;
      lanternTk = 1;
    }
    var badge = CFG.badgePerRun + (fl >= 6 ? 2 : 0) + (cleared ? CFG.badgePerClear : 0);
    d.badge = Math.floor(num(d.badge, 0)) + badge;
    if (fl > Math.floor(num(d.best, 0))) d.best = fl;
    var s = S0();
    if (s) {
      if (gold > 0) s.gold = num(s.gold, 0) + gold;
      if (vouchers > 0) s.vouchers = Math.floor(num(s.vouchers, 0)) + vouchers;
      if (intel > 0) s.intelCards = Math.floor(num(s.intelCards, 0)) + intel;
      if (relicBoxes > 0) s.relicBoxes = Math.floor(num(s.relicBoxes, 0)) + relicBoxes;
      if (lanternTk > 0) s.lanternTickets = Math.min(4, Math.floor(num(s.lanternTickets, 0)) + lanternTk);
    }
    d.run = null;
    var res = {
      mode: mode, cleared: cleared, floor: fl, rawRenown: rawRenown, renown: renownGain, factor: factor,
      yardstick: yard, gold: gold, perkGold: pgold, vouchers: vouchers, intelCards: intel, relicBoxes: relicBoxes,
      lanternTk: lanternTk, badge: badge, best: d.best, party: (run.party || []).slice(0)
    };
    lastResult = res;
    savePlay();
    if (lastResult.mode === 'clear') {
      if (yard > 0) note('👑 夜巡通关！金币 +' + fmt(gold) + ' · 徽章 +' + badge, 3);
      else note('👑 夜巡通关！徽章 +' + badge + '（暂无已购商铺，金币为 0）', 2);
      sfx('burst', 2);
    } else if (lastResult.mode === 'defeat') {
      note('💔 夜巡失败…名声保留 ' + Math.round(factor * 100) + '% · 徽章 +' + badge, 0);
      sfx('impact', 1);
    } else {
      if (yard > 0) note('🧺 收摊结算：金币 +' + fmt(gold) + ' · 徽章 +' + badge, 2);
      else note('🧺 收摊结算：徽章 +' + badge + '（暂无已购商铺，金币为 0）', 1);
      sfx('claim', 1);
    }
    titleMode = false; pickerSlot = null;
    render();
    return res;
  }
  function settle() {
    var d = ensurePlay();
    if (!d) return null;
    if (!d.run) return lastResult || null;
    return settleRun('voluntary');
  }
  function retryRun() {
    var d = ensurePlay();
    if (!d) return null;
    var party = null, i;
    if (lastResult && lastResult.party && lastResult.party.length) {
      ownedCards(); // 确保卡片缓存就绪
      var ok = [];
      for (i = 0; i < lastResult.party.length; i++) if (getCard(lastResult.party[i])) ok.push(lastResult.party[i]);
      if (ok.length) party = ok;
    }
    if (party) {
      partySel = [null, null, null];
      for (i = 0; i < 3 && i < party.length; i++) partySel[i] = party[i];
      partyInited = true;
    } else {
      partyInited = false; initParty();
      party = partyKeys();
      if (!party.length) party = null;
    }
    return startRun(party);
  }

  // ==================== 徽章台 ====================
  function buyPerk(k) {
    var d = ensurePlay();
    if (!d) return false;
    var def = null, i;
    for (i = 0; i < PERKS.length; i++) if (PERKS[i].k === k) def = PERKS[i];
    if (!def) return false;
    var maxLv = CFG.perkCosts.length;
    var lv = clampInt(num(d.perks[k], 0), 0, maxLv);
    if (lv >= maxLv) { note('已经满级了', 0); return false; }
    var cost = CFG.perkCosts[lv];
    if (Math.floor(num(d.badge, 0)) < cost) { note('徽章点不足（需要 ' + cost + '）', 0); return false; }
    d.badge = Math.floor(num(d.badge, 0)) - cost;
    d.perks[k] = lv + 1;
    savePlay();
    note('🎖 ' + def.name + ' 升到 Lv' + (lv + 1), 2);
    sfx('claim', 1);
    render();
    return true;
  }

  // ==================== 入口按钮（挂在 #tycoonLayer 下、与 #tySideRail 同级） ====================
  function updateDot() {
    var dot = doc.getElementById('p2Dot');
    if (!dot) return;
    var d = null;
    try { var s = S0(); d = (s && s.play && s.play.dive) || null; } catch (e) { d = null; }
    var show = false;
    if (d) {
      if (d.run) show = true;
      else {
        var pk = d.perks || {}, badge = Math.floor(num(d.badge, 0)), k;
        for (k in pk) {
          var cur = Math.floor(num(pk[k], 0));
          if (cur < CFG.perkCosts.length && badge >= CFG.perkCosts[cur]) { show = true; break; }
        }
      }
    }
    dot.hidden = !show;
  }
  function mountEntry() {
    var tl = doc.getElementById('tycoonLayer');
    if (!tl) return;
    if (doc.getElementById('p2Rail')) { updateDot(); return; }
    var rail = doc.createElement('div');
    rail.id = 'p2Rail';
    rail.className = 'p2-rail';
    rail.innerHTML = '<button type="button" id="p2Entry" class="p2-entry" data-p2="open" aria-label="星樱幽巷·夜巡奇谭"><i>🌃</i><span>夜巡</span><em id="p2Dot" class="p2-dot" hidden></em></button>';
    tl.appendChild(rail);
    var btn = doc.getElementById('p2Entry');
    if (btn) {
      btn.addEventListener('click', function (e) {
        if (e && e.preventDefault) e.preventDefault();
        if (e && e.stopPropagation) e.stopPropagation();
        openGame();
      });
    }
    updateDot();
  }

  // ==================== 全屏层 ====================
  var layer = null;
  var opened = false, seg = 'dive', titleMode = false, pickerSlot = null, lastResult = null;
  var clashLock = false;
  var vfxTimers = [];

  function clearVfxTimers() {
    for (var i = 0; i < vfxTimers.length; i++) w.clearTimeout(vfxTimers[i]);
    vfxTimers = [];
  }
  function pushVfxTimer(fn, ms) {
    var id = w.setTimeout(fn, ms);
    vfxTimers.push(id);
    return id;
  }
  function removeCutIn() {
    var ci = doc.getElementById('p2UltCutIn');
    if (ci && ci.parentNode) ci.parentNode.removeChild(ci);
  }
  function stopTiming() {
    clearVfxTimers();
    removeCutIn();
    clashLock = false;
  }

  function playCombatVfx(actType, run, cb) {
    if (clashLock) return;
    if (actType === 'ult' && (!run || (run.ult || 0) < 3)) {
      if (cb) cb();
      return;
    }
    var arena = doc.getElementById('p2Arena');
    if (!arena) { if (cb) cb(); return; }
    clashLock = true;
    clearVfxTimers();
    var spawned = [];
    function spawnFx(cls, html) {
      var el = doc.createElement('div');
      el.className = cls;
      if (html) el.innerHTML = html;
      arena.appendChild(el);
      spawned.push(el);
      return el;
    }
    function cleanupAndGo() {
      arena.classList.remove('lunge');
      arena.classList.remove('hit');
      arena.classList.remove('foe-lunge');
      for (var i = 0; i < spawned.length; i++) {
        if (spawned[i] && spawned[i].parentNode) spawned[i].parentNode.removeChild(spawned[i]);
      }
      removeCutIn();
      clashLock = false;
      if (cb) cb();
    }

    if (actType === 'rush') {
      // ① 破阵突袭：冲刺 + 三连疾影交叉光斩（780ms）
      arena.classList.add('lunge');
      spawnFx('p2-fx-rush', '<i></i><i></i><i></i>');
      sfx('burst', 1);
      pushVfxTimer(function () { arena.classList.add('hit'); sfx('cell', 2); }, 180);
      pushVfxTimer(function () { sfx('impact', 1); }, 360);
      pushVfxTimer(cleanupAndGo, 780);
      return;
    }

    if (actType === 'guard') {
      // ② 护阵反击：敌方先扑击 → 金光六角结界弹反 → 反震冲击波反杀（860ms）
      arena.classList.add('foe-lunge');
      sfx('flip', 0);
      pushVfxTimer(function () {
        spawnFx('p2-fx-shield', '');
        sfx('cell', 1);
      }, 140);
      pushVfxTimer(function () {
        spawnFx('p2-fx-counterwave', '');
        arena.classList.add('hit');
        sfx('impact', 2);
      }, 340);
      pushVfxTimer(cleanupAndGo, 860);
      return;
    }

    if (actType === 'feint') {
      // ③ 灵巧打断：迅捷突进 + 青樱封印法阵旋转锁敌碎裂（820ms）
      arena.classList.add('lunge');
      spawnFx('p2-fx-seal', '');
      sfx('flip', 2);
      pushVfxTimer(function () {
        arena.classList.add('hit');
        sfx('claim', 1);
      }, 340);
      pushVfxTimer(cleanupAndGo, 820);
      return;
    }

    if (actType === 'ult') {
      // ④ 看板娘合体必杀：三联二次元角色 Cut-In 演出 + 全屏光斩（1420ms）
      removeCutIn();
      var cut = doc.createElement('div');
      cut.id = 'p2UltCutIn';
      cut.className = 'p2-ult-cutin';
      var pKeys = (run && run.party && run.party.length) ? run.party : [];
      var bandsHtml = '';
      var bandCount = 0;
      for (var pi = 0; pi < pKeys.length && pi < 3; pi++) {
        var pc = getCard(pKeys[pi]);
        if (!pc) continue;
        var sp = ultSpecOf(pc);
        bandsHtml += '<div class="p2-cutin-band' + (bandCount % 2 === 1 ? ' rev' : '') + '" style="animation-delay:' + (bandCount * 150) + 'ms;">' +
          avatarHtml(pc) +
          '<div class="p2-cutin-tx"><b>' + esc(pc.name) + ' · ' + esc(pc.rarity) + '</b><span>' + esc(sp.cry) + '</span><small>' + esc(sp.tag) + '</small></div>' +
        '</div>';
        bandCount++;
      }
      if (!bandsHtml) {
        bandsHtml = '<div class="p2-cutin-band"><span class="p2-ava p2-ava-ph">🌸</span><div class="p2-cutin-tx"><b>夜巡店长 · 孤胆突围</b><span>「星樱破晓 · 全力一击！」</span><small>⚔️ 100% 必胜破盾</small></div></div>';
      }
      cut.innerHTML = bandsHtml;
      if (layer) layer.appendChild(cut);
      sfx('urIntro', 2);
      pushVfxTimer(function () { sfx('urDrop', 2); }, 480);
      pushVfxTimer(function () {
        removeCutIn();
        arena.classList.add('lunge');
        arena.classList.add('hit');
        spawnFx('p2-slash-beam', '');
        spawnFx('p2-fx-rush', '<i></i><i></i><i></i>');
        sfx('burst', 3);
      }, 980);
      pushVfxTimer(cleanupAndGo, 1420);
      return;
    }

    clashLock = false;
    if (cb) cb();
  }

  function foeVisualHtml(kind, iconFallback) {
    var img = FOE_ART[kind];
    if (img) return '<img class="p2-foe-sprite" src="' + img + '" alt="">';
    return '<span style="font-size:44px;line-height:1;">' + (iconFallback || '🏮') + '</span>';
  }

  function viewArena(run, foeKind, foeIcon, foeLabel, intentObj) {
    var allies = '';
    var pKeys = (run && run.party && run.party.length) ? run.party : [];
    for (var i = 0; i < pKeys.length && i < 3; i++) {
      var c = getCard(pKeys[i]);
      if (c) allies += '<div class="p2-arena-unit">' + avatarHtml(c) + '</div>';
    }
    if (!allies) allies = '<div class="p2-arena-unit"><span class="p2-ava p2-ava-ph">🌙</span></div>';
    var isBoss = foeKind === 'boss';
    var intentPill = intentObj ? ('<span class="p2-intent-pill">' + intentObj.icon + ' ' + esc(intentObj.name) + '</span>') : '';
    return '<div class="p2-arena' + (isBoss ? ' boss-stage' : '') + '" id="p2Arena">' +
      '<div class="p2-arena-side ally">' + allies + '</div>' +
      '<div class="p2-arena-vs"><b>VS</b><span>' + esc(foeLabel || ('第' + run.floor + '层')) + '</span></div>' +
      '<div class="p2-arena-foe">' + intentPill + foeVisualHtml(foeKind, foeIcon) + '</div>' +
    '</div>';
  }

  function ensureLayer() {
    if (layer) return layer;
    layer = doc.createElement('section');
    layer.id = 'p2Layer';
    layer.className = 'p2-layer';
    layer.hidden = true;
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-modal', 'true');
    layer.setAttribute('aria-label', '星樱幽巷·夜巡奇谭');
    layer.innerHTML =
      '<div class="p2-ambient" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div>' +
      '<header class="p2-top">' +
        '<button type="button" class="p2-back" data-p2="back" aria-label="返回">←</button>' +
        '<div class="p2-top-t">🌃 星樱幽巷 · 夜巡奇谭</div>' +
        '<div class="p2-chip">🎖 <b id="p2Badge">0</b></div>' +
      '</header>' +
      '<nav class="p2-segs" id="p2Segs">' +
        '<button type="button" class="p2-seg on" data-p2="seg" data-seg="dive">🌃 夜巡</button>' +
        '<button type="button" class="p2-seg" data-p2="seg" data-seg="perks">🎖 徽章台</button>' +
      '</nav>' +
      '<div class="p2-body" id="p2Body"></div>' +
      '<footer class="p2-foot" id="p2Foot" hidden></footer>' +
      '<div class="p2-toasts" id="p2Toasts" aria-live="polite"></div>';
    layer.addEventListener('click', onClick);
    doc.body.appendChild(layer);
    return layer;
  }

  function note(msg, tier) {
    if (!opened || !layer) return;
    var box = doc.getElementById('p2Toasts');
    if (!box) return;
    var n = doc.createElement('div');
    n.className = 'p2-toast t' + clampInt(tier, 0, 3);
    n.textContent = String(msg == null ? '' : msg);
    box.appendChild(n);
    while (box.children.length > 3) box.removeChild(box.firstChild);
    w.setTimeout(function () { n.classList.add('out'); }, 1900);
    w.setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 2250);
  }

  function openGame() {
    ensureLayer();
    invalidateCards();
    partyInited = false; initParty();
    opened = true;
    layer.hidden = false;
    doc.body.classList.add('p2-open');
    seg = 'dive'; pickerSlot = null; titleMode = false; lastResult = null;
    render();
    w.setTimeout(function () { if (layer) layer.classList.remove('out'); }, 20);
    return true;
  }
  function closeGame() {
    stopTiming();
    if (!opened) return;
    opened = false;
    savePlay();
    pickerSlot = null; lastResult = null;
    if (layer) layer.classList.add('out');
    doc.body.classList.remove('p2-open');
    var toasts = doc.getElementById('p2Toasts');
    if (toasts) toasts.innerHTML = '';
    w.setTimeout(function () { if (layer && !opened) { layer.hidden = true; layer.classList.remove('out'); } }, 200);
  }
  function handleBack() {
    if (!opened) return false;
    if (pickerSlot != null) { pickerSlot = null; render(); return true; }
    if (seg === 'perks') { seg = 'dive'; render(); return true; }
    if (lastResult) { lastResult = null; titleMode = true; render(); return true; }
    var d = ensurePlay();
    if (d && d.run && !titleMode) { titleMode = true; render(); return true; }
    closeGame();
    return true;
  }

  // ==================== 渲染 ====================
  function viewHud(run) {
    var pctVal = run.hpMax > 0 ? Math.max(0, Math.min(100, run.hp / run.hpMax * 100)) : 0;
    var steps = '';
    for (var fi = 1; fi <= CFG.floors; fi++) {
      var scls = fi < run.floor ? 'done' : (fi === run.floor ? 'cur' : '');
      if (fi === CFG.floors) scls += ' boss';
      steps += '<span class="p2-step-pip ' + scls + '">' + (fi === CFG.floors ? '👑' : fi) + '</span>';
    }
    var partyMini = '';
    if (run.party && run.party.length) {
      for (var pi = 0; pi < run.party.length; pi++) {
        var pc = getCard(run.party[pi]);
        if (pc) partyMini += avatarHtml(pc).replace('class="p2-ava"', 'class="p2-ava p2-ava-sm"');
      }
    }
    var activeBondsHtml = '';
    if (run.party && run.party.length) {
      var pCards = [];
      for (var bi0 = 0; bi0 < run.party.length; bi0++) {
        var bc0 = getCard(run.party[bi0]);
        if (bc0) pCards.push(bc0);
      }
      var bEval = evalPartyBonds(pCards);
      for (var bi1 = 0; bi1 < bEval.list.length; bi1++) {
        if (bEval.list[bi1].on) {
          activeBondsHtml += '<span class="p2-bond-pill on">' + bEval.list[bi1].name + '</span>';
        }
      }
    }
    return '<div class="p2-hud ty-card">' +
      '<div class="p2-hud-top">' +
        '<span class="p2-floor">第 <b>' + run.floor + '</b>/' + CFG.floors + ' 层' + (partyMini ? '<span class="p2-hud-party">' + partyMini + '</span>' : '') + '</span>' +
        '<span class="p2-hud-stats"><span>⚔️ <b>' + run.power + '</b></span><span>🍀 <b>' + run.luck + '</b></span><span>✨ <b>' + fmt(run.renown) + '</b></span><span>🔥 <b>' + run.combo + '</b></span></span>' +
      '</div>' +
      '<div class="p2-hp"><span>❤️</span><div class="p2-bar-track"><div class="p2-bar-fill hp" style="width:' + pctVal.toFixed(1) + '%"></div></div><b>' + Math.max(0, Math.round(run.hp)) + '/' + Math.round(run.hpMax) + '</b></div>' +
      '<div class="p2-stepper">' + steps + '</div>' +
      (activeBondsHtml ? '<div class="p2-bonds">' + activeBondsHtml + '</div>' : '') +
    '</div>';
  }

  function viewMap(d, run) {
    var isBossFl = run.floor >= CFG.floors;
    var html = '<div class="p2-map">' + viewHud(run) + viewArena(run, isBossFl ? 'boss' : 'fight', isBossFl ? '👑' : '🏮', isBossFl ? '绯月狐仙降临' : '幽巷巡逻中', null);
    html += '<div class="ty-sec-title">🌙 第 ' + run.floor + ' / ' + CFG.floors + ' 层 · 选择前方幽巷路线</div>';
    if (run.scoutFloor >= run.floor) html += '<div class="ty-subbox sky">🔭 街巷情报生效：已洞察本层敌方意图与胜率</div>';
    html += '<div class="p2-nodes' + (run.nodes.length === 1 ? ' single' : '') + '">';
    for (var i = 0; i < run.nodes.length; i++) {
      var node = run.nodes[i];
      var meta = KIND[node.kind] || KIND.fight;
      var odds = '';
      var icHtml = FOE_ART[node.kind] ? ('<img class="p2-node-sprite" src="' + FOE_ART[node.kind] + '" alt="">') : meta.icon;
      if (node.kind === 'fight' || node.kind === 'elite' || node.kind === 'boss') {
        var ino = INTENTS[clampInt(num(node.intent, 0), 0, INTENTS.length - 1)] || INTENTS[0];
        odds = '<span class="p2-node-odds">难度 ' + node.diff + ' · +' + fmt(node.renown) + '✨<br>' + ino.icon + ino.name + '</span>';
      } else if (node.kind === 'treasure') {
        odds = '<span class="p2-node-odds">白得 +' + fmt(node.renown) + '✨<br>必杀+1</span>';
      } else if (node.kind === 'shop') {
        odds = '<span class="p2-node-odds">-' + CFG.shopCost + '✨ 回' + Math.round(CFG.shopHealMul * 100) + '%❤️</span>';
      } else {
        odds = '<span class="p2-node-odds">二选一奇遇</span>';
      }
      html += '<button type="button" class="p2-node k-' + node.kind + '" style="animation-delay:' + (i * 65) + 'ms;" data-p2="node" data-i="' + i + '">' +
        '<span class="p2-node-ic">' + icHtml + '</span>' +
        '<span class="p2-node-main"><b>' + meta.name + '</b><span class="p2-node-sub">' + meta.desc.split('·')[0] + '</span>' + odds + '</span>' +
        '<span class="p2-node-go">踏入 ›</span>' +
      '</button>';
    }
    html += '</div>';
    if (run.floor >= CFG.floors) {
      html += '<div class="ty-subbox amber">👑 第 ' + CFG.floors + ' 层双阶段首领【绯月狐仙】：击破双层护盾（或合体必杀一击破双盾）必得 90s 金币 + 奇物盲盒×1 + 礼券 + 情报卡 + 灯火券！</div>';
    }
    html += '</div>';
    return html;
  }

  function actButton(actName, cls, title, sub, disabled) {
    return '<button type="button" class="ty-btn ' + cls + ' p2-act" data-p2="act" data-act="' + esc(actName) + '"' + (disabled ? ' disabled' : '') + '><b>' + title + '</b><small>' + sub + '</small></button>';
  }

  function viewEncounter(d, run) {
    var node = run.nodes[run.cur];
    if (!node) return viewMap(d, run);
    var meta = KIND[node.kind] || KIND.fight;
    var isCombat = node.kind === 'fight' || node.kind === 'elite' || node.kind === 'boss';
    var intent = isCombat ? (INTENTS[clampInt(num(node.intent, 0), 0, INTENTS.length - 1)] || INTENTS[0]) : null;
    var html = '<div class="p2-fight">' + viewHud(run) + viewArena(run, node.kind, meta.icon, meta.name, intent);
    if (isCombat) {
      var pBase = CFG.winChance(run.power, node.diff);
      var lBase = CFG.smartChance(run.luck, node.diff);
      var triAddV = (run.bonds && run.bonds.tri_fam) ? 0.05 : 0;
      var rushOdds = clamp(0.16, 0.96, pBase + (intent.counter === 'rush' ? 0.22 + triAddV : 0));
      var guardOdds = clamp(0.16, 0.96, pBase + (intent.counter === 'guard' ? 0.22 + triAddV : 0));
      var feintOdds = clamp(0.16, 0.96, lBase + (intent.counter === 'feint' ? 0.22 + triAddV : 0));
      var ultVal = clampInt(num(run.ult, 0), 0, 3);
      var ultPips = '';
      for (var ui = 0; ui < 3; ui++) ultPips += '<i class="' + (ui < ultVal ? 'on' : '') + '"></i>';
      var ultTags = [], uSeen = {};
      var pArrV = run.party || [];
      for (var upi = 0; upi < pArrV.length; upi++) {
        var upc = getCard(pArrV[upi]);
        if (!upc) continue;
        var usp = ultSpecOf(upc);
        if (!uSeen[usp.fx]) { uSeen[usp.fx] = 1; ultTags.push(usp.tag); }
      }
      var ultSub = '100%必胜破双盾' + (ultTags.length ? (' · ' + ultTags.join(' · ')) : ' · 1.5×名声爆发');

      html += '<div class="ty-card p2-foe' + (node.kind === 'boss' ? ' boss-aura' : '') + '" id="p2FoeCard">' +
        '<div class="p2-foe-hd"><div class="p2-foe-tx"><b>' + meta.name + ' · 难度 ' + node.diff +
          (node.kind === 'boss' ? (' <span class="p2-boss-hp">🛡️ 护盾 ' + (node.bossHp || 1) + '/2</span>') : '') +
        '</b><span class="ty-muted">' + esc(intent.hint) + '</span></div></div>' +
        '<div class="p2-ult-bar"><span>🌸 看板娘合体必杀能量 (' + ultVal + '/3)</span><span class="p2-ult-pips">' + ultPips + '</span></div>' +
      '</div>';
      html += '<div class="p2-acts" id="p2ActBtns">';
      if (ultVal >= 3) {
        html += actButton('ult', 'p2-btn-ult', '🌸 释放看板娘合体必杀！', ultSub);
      }
      html += actButton('rush', intent.counter === 'rush' ? 'pink' : 'tonal', '⚡ 破阵突袭' + (intent.counter === 'rush' ? ' ★克制' : ''), '胜率 ' + pct(rushOdds) + ' · 克制🌫️迷雾 · 连击+1');
      html += actButton('guard', intent.counter === 'guard' ? 'gold' : 'tonal', '🛡️ 护阵反击' + (intent.counter === 'guard' ? ' ★克制' : ''), '胜率 ' + pct(guardOdds) + ' · 克制💢猛击 · 失手减伤60%');
      html += actButton('feint', intent.counter === 'feint' ? 'cyan' : 'tonal', '🍀 灵巧打断' + (intent.counter === 'feint' ? ' ★克制' : ''), '胜率 ' + pct(feintOdds) + ' · 克制🔮妖术 · 名声+15%');
      if (node.kind !== 'boss') html += actButton('skip', 'tonal', '🚶 绕路避战', '无风险 · 跳过本层强化');
      html += '</div>';
      if (node.kind === 'boss') html += '<div class="ty-muted">首领战不可绕路；失败将按 ' + Math.round(CFG.defeatKeep * 100) + '% 名声结算。</div>';
      html += '</div>';
      return html;
    }
    if (node.kind === 'shop') {
      var canBuy = run.renown >= CFG.shopCost && run.hp < run.hpMax;
      html += '<div class="ty-card p2-foe">' +
        '<div class="p2-foe-hd"><span class="p2-foe-ic">🏮</span><div class="p2-foe-tx"><b>夜市摊</b><span class="ty-muted">花 ' + CFG.shopCost + ' 名声换一碗热汤，回复 ' + Math.round(CFG.shopHealMul * 100) + '% 生命</span></div></div>' +
      '</div>';
      html += '<div class="p2-acts">';
      html += actButton('buy', 'green', '🍜 换一碗热汤', '花 ' + CFG.shopCost + ' 名声 · 回复 ' + Math.round(CFG.shopHealMul * 100) + '% 生命', !canBuy);
      html += actButton('leave', 'tonal', '🚶 离开', '什么都不做，继续前进');
      html += '</div>';
      html += '</div>';
      return html;
    }
    if (node.kind === 'event') {
      var evs = CFG.events;
      var ev = evs.length ? (evs[Math.floor(num(node.ev, 0)) % evs.length] || evs[0]) : null;
      if (!ev) return viewMap(d, run);
      html += '<div class="ty-card p2-foe">' +
        '<div class="p2-foe-hd"><span class="p2-foe-ic">' + esc(ev.icon || '❓') + '</span><div class="p2-foe-tx"><b>' + esc(ev.name || '奇遇') + '</b><span class="ty-muted">' + esc(ev.desc || '') + '</span></div></div>' +
      '</div>';
      html += '<div class="p2-acts">';
      for (var j = 0; j < (ev.opts || []).length; j++) {
        var opt = ev.opts[j];
        var can = run.renown >= num(opt.cost, 0);
        html += actButton('opt' + j, j === 0 ? 'pink' : 'tonal', esc(opt.label || ('选项 ' + (j + 1))), (num(opt.cost, 0) > 0 ? '花费 ' + opt.cost + ' 名声' : '无消耗'), !can);
      }
      html += '</div>';
      html += '</div>';
      return html;
    }
    return viewMap(d, run);
  }

  function viewPick(d, run) {
    var html = '<div class="p2-pick">' + viewHud(run);
    html += '<div class="ty-sec-title">✨ 第 ' + run.floor + ' 层通过 · 选择一项强化</div>';
    html += '<div class="p2-ups">';
    for (var i = 0; i < run.pick.length; i++) {
      var u = run.pick[i];
      html += '<button type="button" class="p2-up ty-card" style="animation-delay:' + (i * 85) + 'ms;" data-p2="up" data-i="' + i + '">' +
        '<span class="p2-up-ic">' + esc(u.icon || '✨') + '</span>' +
        '<span class="p2-up-tx"><b>' + esc(u.n || '') + '</b></span>' +
        '<span class="p2-up-go">选取祝福</span>' +
      '</button>';
    }
    html += '</div>';
    html += '<div class="ty-muted">选完后自动恢复 ' + Math.round(CFG.healOnFloorMul * 100) + '% 生命并进入下一层；也可以先点底部「收摊结算」落袋为安。</div>';
    html += '</div>';
    return html;
  }

  function viewResult(d) {
    var r = lastResult;
    if (!r) return '';
    var ic = r.mode === 'clear' ? '👑' : (r.mode === 'defeat' ? '💔' : '🧺');
    var title = r.mode === 'clear' ? '夜巡通关！' : (r.mode === 'defeat' ? '夜巡失败…' : '收摊结算');
    var sub = '到达第 ' + r.floor + ' 层 · 名声 ' + fmt(r.rawRenown) + (r.factor < 1 ? ' × ' + r.factor + ' = ' + fmt(r.renown) : '');
    var html = '<div class="p2-result">';
    html += '<div class="p2-res-hero">' + (r.mode !== 'defeat' ? '<div class="p2-res-rays"></div>' : '') + '<span class="p2-res-ic">' + ic + '</span><b>' + title + '</b><span class="ty-muted">' + sub + '</span></div>';
    html += '<div class="ty-card">';
    html += '<div class="p2-res-row"><span>🪙 金币</span><b>+' + fmt(r.gold) + '</b></div>';
    if (r.yardstick > 0) html += '<div class="p2-res-row p2-res-sub"><span>标尺秒产 × 名声换算</span><b>' + fmt(r.yardstick) + '/s · 每点名声 ' + CFG.goldSecPerRenown + ' 秒</b></div>';
    html += '<div class="p2-res-row"><span>🎟️ 礼券</span><b>+' + r.vouchers + '</b></div>';
    if (r.relicBoxes > 0) html += '<div class="p2-res-row"><span>🏺 奇物盲盒</span><b>+' + r.relicBoxes + '</b></div>';
    if (r.intelCards > 0) html += '<div class="p2-res-row"><span>🕵️ 情报卡</span><b>+' + r.intelCards + '</b></div>';
    if (r.lanternTk > 0) html += '<div class="p2-res-row"><span>🏮 灯火券</span><b>+' + r.lanternTk + '</b></div>';
    html += '<div class="p2-res-row"><span>🎖 徽章点</span><b>+' + r.badge + '</b></div>';
    if (r.yardstick <= 0) html += '<div class="ty-muted">当前没有已购商铺：金币结算为 0。先去商业街开一家店，再来夜巡把名声换成金币吧。</div>';
    html += '</div>';
    html += '<div class="p2-title-acts"><button type="button" class="ty-btn pink" data-p2="retry">🔁 再来一局</button><button type="button" class="ty-btn tonal" data-p2="back">返回标题</button></div>';
    html += '</div>';
    return html;
  }

  function viewTitle(d, runMode) {
    var run = d && d.run;
    var owned = ownedCards();
    var badge = d ? Math.floor(num(d.badge, 0)) : 0;
    var best = d ? Math.floor(num(d.best, 0)) : 0;
    var runs = d ? Math.floor(num(d.runs, 0)) : 0;
    var clears = d ? Math.floor(num(d.clears, 0)) : 0;
    var html = '<div class="p2-title">';
    html += '<div class="ty-card p2-hero">' +
      '<div class="p2-hero-t"><span>🌃</span><b>星樱幽巷 · 夜巡奇谭</b></div>' +
      '<div class="ty-muted">编组 3 位看板娘激活 6 大组合羁绊，深入 ' + CFG.floors + ' 层幽巷（第 5/11 层中继精英 · 第 12 层双阶段首领）：洞察敌方意图克制破敌，攒满 3 格能量释放出战角色专属合体必杀！</div>' +
      '<div class="p2-hero-stats"><span>🏆 最佳 <b>' + best + '</b> 层</span><span>🌙 夜巡 <b>' + runs + '</b> 次</span><span>👑 通关 <b>' + clears + '</b> 次</span><span>🎖 徽章 <b>' + badge + '</b></span></div>' +
      '<div class="ty-muted">标尺秒产：<b>' + fmt(yardstick()) + '</b>/s（已购商铺的无加成稳态秒产；每点名声 ≈ ' + CFG.goldSecPerRenown + ' 秒收益）</div>' +
    '</div>';
    if (runMode && run) {
      var pctVal = run.hpMax > 0 ? Math.max(0, Math.min(100, run.hp / run.hpMax * 100)) : 0;
      html += '<div class="ty-card">' +
        '<div class="ty-sec-title">🌙 夜巡进行中 · 第 ' + run.floor + ' / ' + CFG.floors + ' 层</div>' +
        '<div class="p2-hp"><span>❤️</span><div class="p2-bar-track"><div class="p2-bar-fill hp" style="width:' + pctVal.toFixed(1) + '%"></div></div><b>' + Math.round(run.hp) + '/' + Math.round(run.hpMax) + '</b></div>' +
        '<div class="p2-hud-stats"><span>⚔️ 战力 <b>' + run.power + '</b></span><span>🍀 寻宝 <b>' + run.luck + '</b></span><span>✨ 名声 <b>' + fmt(run.renown) + '</b></span><span>🔥 连击 <b>' + run.combo + '</b></span></div>' +
        '<button type="button" class="ty-btn pink" data-p2="resume">🌙 继续夜巡</button>' +
        '<div class="ty-muted">也可以点底部「收摊结算」把当前名声换成金币与礼券。</div>' +
      '</div>';
    } else {
      initParty();
      html += '<div class="ty-sec-title">👥 同伴三选 <span class="ty-tag">点击更换</span></div>';
      html += '<div class="p2-party">';
      for (var i = 0; i < 3; i++) {
        var key = partySel[i];
        var c = key ? getCard(key) : null;
        html += '<button type="button" class="p2-party-slot' + (c ? ' filled' : '') + '" data-p2="party" data-i="' + i + '">';
        if (c) {
          html += avatarHtml(c) + '<b class="p2-slot-name">' + esc(c.name) + '</b><span class="p2-slot-meta"><span class="ty-rar ' + esc(c.rarity) + '">' + esc(c.rarity) + '</span><span class="p2-slot-star">' + starStr(c.stars) + '</span></span>';
        } else {
          html += '<span class="p2-slot-plus">＋</span><span class="ty-muted">选择同伴</span>';
        }
        html += '</button>';
      }
      html += '</div>';
      var st = partyStats(partyKeys());
      var bPills = '';
      if (st.bonds && st.bonds.list) {
        for (var bi = 0; bi < st.bonds.list.length; bi++) {
          var bd = st.bonds.list[bi];
          bPills += '<span class="p2-bond-pill' + (bd.on ? ' on' : '') + '">' + bd.name + (bd.on ? (' · ' + bd.desc) : '') + '</span>';
        }
      }
      html += '<div class="ty-subbox p2-preview">开局属性：❤️ 生命 <b>' + st.hpMax + '</b> · ⚔️ 战力 <b>' + st.power + '</b> · 🍀 寻宝 <b>' + st.luck + '</b>' +
        '<div class="p2-bonds" style="margin-top:6px;">' + bPills + '</div>' +
        (owned.length ? '' : '<br>还没有抽到看板娘：可先空手开始，或去抽卡页试试手气。') + '</div>';
      html += '<div class="p2-title-acts"><button type="button" class="ty-btn pink" data-p2="start">🌙 开始夜巡</button><button type="button" class="ty-btn tonal" data-p2="reroll">🎲 随机同伴</button></div>';
    }
    html += '<div class="ty-card p2-rules"><div class="ty-sec-title">📖 玩法速览（12 层长线战术肉鸽）</div><div class="ty-muted">' +
      '· 意图克制：⚡破阵突袭克🌫️迷雾 · 🛡️护阵反击克💢猛击（失手减伤） · 🍀灵巧打断克🔮妖术，完美克制胜率 +22% 且必杀能量 +2<br>' +
      '· 角色专属合体必杀：攒满 3 格释放三联 Cut-In，按出战家族附带名声+25% / 返还必杀 / 回血22% / 战力+3，可直接双破首领护盾<br>' +
      '· 阶梯奖池：突破第 5 层精英必得礼券 · 到达第 9 层必得情报卡 · 第 12 层击败双阶段绯月狐仙必得奇物盲盒 + 灯火券 + 90s 金币<br>' +
      '· 每局获徽章点（+' + CFG.badgePerRun + '，破 6 层额外 +2，通关 +' + CFG.badgePerClear + '），在「徽章台」兑换最高 +12.5% 主街永久商道威望' +
      '</div></div>';
    html += '</div>';
    return html;
  }

  function viewPicker() {
    var owned = ownedCards();
    var slot = pickerSlot == null ? 0 : pickerSlot;
    var html = '<div class="p2-picker">';
    html += '<div class="p2-picker-head"><span class="ty-sec-title">选择第 ' + (slot + 1) + ' 位同伴</span><button type="button" class="ty-btn sm tonal" data-p2="back">取消</button></div>';
    if (!owned.length) {
      html += '<div class="ty-subbox">还没有抽到看板娘。先去抽卡页试试手气，或直接开始夜巡（只有基础属性）。</div>';
      html += '</div>';
      return html;
    }
    html += '<div class="p2-cards">';
    for (var i = 0; i < owned.length; i++) {
      var c = owned[i];
      var r = String(c.rarity || 'R');
      var sm = 1 + CFG.starStep * (c.stars - 1);
      var pw = Math.round((CFG.cardPowerW[r] || CFG.cardPowerW.R) * sm + c.score * CFG.scorePowerW);
      var hpw = Math.round((CFG.cardHpW[r] || CFG.cardHpW.R) * sm);
      var lw = Math.round((CFG.cardLuckW[r] || CFG.cardLuckW.R) * sm);
      var inTeam = partySel.indexOf(c.key) >= 0 && partySel[slot] !== c.key;
      html += '<button type="button" class="p2-cardrow' + (inTeam ? ' used' : '') + '" data-p2="card" data-key="' + esc(c.key) + '"' + (inTeam ? ' disabled' : '') + '>' +
        avatarHtml(c) +
        '<span class="p2-cardrow-main"><b>' + esc(c.name) + '</b>' +
          '<span class="p2-cardrow-meta"><span class="ty-rar ' + esc(r) + '">' + esc(r) + '</span> ' + starStr(c.stars) + ' · 智能分 ' + Math.round(c.score) + '</span>' +
          '<span class="p2-cardrow-contrib">⚔️ +' + pw + ' · ❤️ +' + hpw + ' · 🍀 +' + lw + '</span>' +
        '</span>' +
      '</button>';
    }
    html += '</div></div>';
    return html;
  }

  function viewPerks(d) {
    var badge = d ? Math.floor(num(d.badge, 0)) : 0;
    var maxLv = CFG.perkCosts.length;
    var html = '<div class="p2-perks"><div class="ty-sec-title">🎖 徽章台 <span class="ty-tag">徽章点 ' + badge + '</span></div>';
    html += '<div class="ty-muted">每局结束获得徽章点（每局 +' + CFG.badgePerRun + '，通关另 +' + CFG.badgePerClear + '），可在这里兑换永久强化，跨局保留。</div>';
    for (var i = 0; i < PERKS.length; i++) {
      var p = PERKS[i];
      var lv = clampInt(num(d && d.perks ? d.perks[p.k] : 0, 0), 0, maxLv);
      var cost = lv < maxLv ? CFG.perkCosts[lv] : 0;
      var can = lv < maxLv && badge >= cost;
      var pips = '';
      for (var j = 0; j < maxLv; j++) pips += '<i class="' + (j < lv ? 'on' : '') + '"></i>';
      html += '<div class="p2-perk ty-card">' +
        '<span class="p2-perk-ic">' + p.icon + '</span>' +
        '<div class="p2-perk-main"><b>' + p.name + '</b><div class="ty-muted">' + p.desc + '</div><div class="p2-pips">' + pips + '</div></div>' +
        '<button type="button" class="ty-btn sm gold" data-p2="perk" data-k="' + p.k + '"' + (can ? '' : ' disabled') + '>' + (lv >= maxLv ? '已满级' : ('升级 · ' + cost + '🎖')) + '</button>' +
      '</div>';
    }
    html += '</div>';
    return html;
  }

  function render() {
    stopTiming();
    if (!opened || !layer) { updateDot(); return; }
    var d = ensurePlay();
    var badgeEl = doc.getElementById('p2Badge');
    if (badgeEl) badgeEl.textContent = String(d ? Math.floor(num(d.badge, 0)) : 0);
    var segs = layer.querySelectorAll('.p2-seg');
    for (var si = 0; si < segs.length; si++) {
      var on = segs[si].getAttribute('data-seg') === seg;
      if (on) segs[si].classList.add('on'); else segs[si].classList.remove('on');
    }
    var bodyEl = doc.getElementById('p2Body');
    var footEl = doc.getElementById('p2Foot');
    if (!bodyEl || !footEl) return;
    var html = '';
    if (seg === 'perks') html = viewPerks(d);
    else if (pickerSlot != null) html = viewPicker();
    else if (lastResult) html = viewResult(d);
    else if (!d || !d.run) html = viewTitle(d, false);
    else if (titleMode) html = viewTitle(d, true);
    else if (d.run.pick) html = viewPick(d, d.run);
    else if (d.run.phase === 'enc' && d.run.cur != null) html = viewEncounter(d, d.run);
    else html = viewMap(d, d.run);
    bodyEl.innerHTML = html;
    if (seg === 'dive' && d && d.run && !lastResult && pickerSlot == null) {
      footEl.innerHTML = '<button type="button" class="ty-btn gold p2-settle" data-p2="settle">🧺 收摊结算（名声 ' + fmt(d.run.renown) + '）</button>';
      footEl.hidden = false;
    } else {
      footEl.innerHTML = '';
      footEl.hidden = true;
    }
    bodyEl.scrollTop = 0;
    updateDot();
  }

  // ==================== 交互 ====================
  function chooseCard(key) {
    if (pickerSlot == null || pickerSlot < 0 || pickerSlot > 2) return;
    if (!key) return;
    for (var i = 0; i < partySel.length; i++) {
      if (i !== pickerSlot && partySel[i] === key) { note('这位同伴已经在队伍里了', 0); return; }
    }
    partySel[pickerSlot] = key;
    partyInited = true;
    pickerSlot = null;
    sfx('cell', 0);
    render();
  }
  function resumeRun() {
    titleMode = false;
    render();
  }
  function onClick(e) {
    var t = e && e.target;
    var el = t && t.closest ? t.closest('[data-p2]') : null;
    if (!el || !layer || !layer.contains(el)) return;
    if (el.disabled) return;
    var k = el.getAttribute('data-p2');
    if (k === 'back') {
      if (pickerSlot != null) { pickerSlot = null; render(); return; }
      handleBack();
      return;
    }
    if (k === 'seg') {
      var sg = el.getAttribute('data-seg') === 'perks' ? 'perks' : 'dive';
      seg = sg; pickerSlot = null;
      sfx('nav', 0);
      render();
      return;
    }
    if (k === 'node') { pickNode(Number(el.getAttribute('data-i'))); return; }
    if (k === 'act') {
      var actType = el.getAttribute('data-act');
      if ((actType === 'rush' || actType === 'guard' || actType === 'feint' || actType === 'ult') && !clashLock) {
        var dNow = ensurePlay();
        var rNow = dNow && dNow.run;
        playCombatVfx(actType, rNow, function () { act(actType); });
        return;
      }
      act(actType);
      return;
    }
    if (k === 'up') { takeUpgrade(Number(el.getAttribute('data-i'))); return; }
    if (k === 'settle') { settle(); return; }
    if (k === 'retry') { retryRun(); return; }
    if (k === 'resume') { resumeRun(); return; }
    if (k === 'start') { startRun(); return; }
    if (k === 'perk') { buyPerk(el.getAttribute('data-k')); return; }
    if (k === 'party') {
      pickerSlot = Number(el.getAttribute('data-i'));
      if (!(pickerSlot >= 0 && pickerSlot <= 2)) pickerSlot = 0;
      sfx('nav', 0);
      render();
      return;
    }
    if (k === 'card') { chooseCard(el.getAttribute('data-key')); return; }
    if (k === 'reroll') { rerollParty(); return; }
    if (k === 'open') { openGame(); return; }
  }

  // ==================== 自集成：包 w.Tycoon.open/close 与 w.__onBack ====================
  function hookTycoon() {
    var T = w.Tycoon;
    if (!T || T.__p2Hooked) return;
    T.__p2Hooked = true;
    var open0 = T.open, close0 = T.close;
    T.open = function () {
      var r = open0.apply(T, arguments);
      try { mountEntry(); } catch (e) { /* 静默 */ }
      return r;
    };
    T.close = function () {
      try { if (opened) closeGame(); } catch (e2) { /* 静默 */ }
      return close0.apply(T, arguments);
    };
  }
  hookTycoon();
  if (!w.Tycoon) doc.addEventListener('DOMContentLoaded', hookTycoon);

  var prevBack = w.__onBack;
  w.__onBack = function () {
    if (opened && handleBack()) return true;
    return prevBack ? prevBack.apply(w, arguments) : false;
  };

  // 存档时机（不每 tick 写）：切后台 / 关页
  doc.addEventListener('visibilitychange', function () {
    try { if (doc.hidden && doc.getElementById('p2Layer')) savePlay(); } catch (e) { /* 静默 */ }
  });
  w.addEventListener('pagehide', function () {
    try { if (doc.getElementById('p2Layer')) savePlay(); } catch (e) { /* 静默 */ }
  });

  // ==================== 对外导出（不导出 shopPool / cardBonus / lockedDupes） ====================
  w.TycoonPlay = {
    version: 1,
    open: openGame,
    close: closeGame,
    isOpen: function () { return opened; },
    handleBack: handleBack,
    state: function () { var s = S0(); return (s && s.play && s.play.dive) || null; },
    startRun: startRun,
    pickNode: pickNode,
    act: act,
    takeUpgrade: takeUpgrade,
    settle: settle,
    yardstick: yardstick,
    debugCfg: function () {
      var out = {};
      for (var k in CFG) {
        if (typeof CFG[k] === 'function') out[k] = String(CFG[k]);
        else if (Object.prototype.toString.call(CFG[k]) === '[object Array]') out[k] = CFG[k].slice(0);
        else if (CFG[k] && typeof CFG[k] === 'object') { out[k] = {}; for (var kk in CFG[k]) out[k][kk] = CFG[k][kk]; }
        else out[k] = CFG[k];
      }
      return out;
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
