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
    // —— 局结构 ——
    floors: 8, nodesPerFloor: 3, upgradesPick: 3,
    // —— 开局属性（同伴卡转属性）——
    hpBase: 60, powerBase: 12, luckBase: 8,
    cardPowerW: { R: 2, SR: 4, SSR: 7, UR: 11 },
    cardHpW: { R: 6, SR: 12, SSR: 22, UR: 36 },
    cardLuckW: { R: 2, SR: 4, SSR: 7, UR: 11 },
    scorePowerW: 0.08, starStep: 0.12,
    // —— 难度曲线（本玩法内部，与 econ 无关）——
    diffBase: 10, diffGrow: 1.38, diffJitter: 0.15,
    eliteMul: 1.6, bossDiffMul: 2.4,
    winChance: function (power, diff) { return clamp(0.15, 0.95, power / (power + diff)); },
    smartChance: function (luck, diff) { return clamp(0.20, 0.92, luck / (luck + diff)); },
    // —— 奖惩 ——
    hardReward: 1.0, smartReward: 0.6, winPowerGain: 2, powerGrowCap: 45,
    loseHpMul: 0.18, smartFailHpMul: 0.06, healOnFloorMul: 0.12,
    treasureRenown: 5, renownPerFloorMul: 2, bossRewardMul: 2.4,
    comboRewardStep: 0.15, comboCap: 5,
    shopCost: 3, shopHealMul: 0.25,
    defeatKeep: 0.35,
    // —— 经济（依赖 econ：改这几个旋钮即可；yardstickMult 保守保持 1.0，不叠任何常驻倍率）——
    yardstickMult: 1.0,
    goldSecPerRenown: 20, voucherPerRenown: 40, voucherMaxPerRun: 2,
    // —— 局外成长 ——
    badgePerRun: 3, badgePerClear: 5,
    perkCosts: [4, 8, 14, 22, 34], perkGain: { hp: 10, power: 3, luck: 2, gold: 1 },
    bossRelicBox: 1, bossBagMax: 1, intelOnBossClear: 1,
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
    { k: 'hp', icon: '❤️', name: '生命强化', desc: '开局生命上限 +' + CFG.perkGain.hp + ' / 级' },
    { k: 'power', icon: '⚔️', name: '战力强化', desc: '开局战力 +' + CFG.perkGain.power + ' / 级' },
    { k: 'luck', icon: '🍀', name: '寻宝强化', desc: '开局寻宝 +' + CFG.perkGain.luck + ' / 级' },
    { k: 'gold', icon: '🪙', name: '结算强化', desc: '每次结算额外 +' + CFG.perkGain.gold + ' 秒挂机收益 / 级' }
  ];

  var KIND = {
    fight: { icon: '👤', name: '夜巡遭遇', desc: '街头怪客拦路 · 硬闯 / 智取 / 绕路' },
    elite: { icon: '💀', name: '精英对手', desc: '更强，掉落也更丰厚' },
    boss: { icon: '👑', name: '幽巷之主', desc: '本局首领 · 击败即通关' },
    treasure: { icon: '🎁', name: '遗落宝箱', desc: '白得名声' },
    shop: { icon: '🏮', name: '夜市摊', desc: '用名声换生命' },
    event: { icon: '❓', name: '奇遇', desc: '随机事件，二选一' }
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
    return { best: 0, runs: 0, clears: 0, badge: 0, perks: { hp: 0, power: 0, luck: 0, gold: 0 }, bossBags: 0, run: null };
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
          ev: Math.max(0, Math.floor(num(n.ev, 0)))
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
      winPwr: Math.max(0, num(r.winPwr, 0)), scoutFloor: Math.max(0, Math.floor(num(r.scoutFloor, 0)))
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
    return { hpMax: Math.max(1, Math.round(hpMax)), power: Math.round(power), luck: Math.round(luck), cards: cards };
  }

  // ==================== 楼层节点生成（确定性；与局内 rng 分流） ====================
  function genNodesFor(seed, floor) {
    var rnd = mkRand(((seed >>> 0) ^ Math.imul(floor, 2654435761)) >>> 0);
    var base = floor * CFG.renownPerFloorMul;
    function jitter() { return 1 - CFG.diffJitter + rnd() * (2 * CFG.diffJitter); }
    function diffOf(mul) { return Math.max(1, Math.round(CFG.diffBase * Math.pow(CFG.diffGrow, floor - 1) * mul * jitter())); }
    var nodes = [], i;
    if (floor >= CFG.floors) {
      nodes.push({ id: 'f' + floor + '_0', kind: 'boss', done: false, diff: diffOf(CFG.bossDiffMul), renown: Math.max(1, Math.round(base * CFG.bossRewardMul)), ev: 0 });
      return nodes;
    }
    nodes.push({ id: 'f' + floor + '_0', kind: 'fight', done: false, diff: diffOf(1), renown: Math.max(1, Math.round(base * CFG.hardReward)), ev: 0 });
    var pool = ['fight', 'fight', 'fight', 'fight', 'fight', 'fight', 'fight', 'fight', 'fight',
      'elite', 'elite', 'treasure', 'treasure', 'treasure', 'shop', 'shop', 'shop', 'event', 'event', 'event'];
    for (i = 1; i < CFG.nodesPerFloor; i++) {
      var kind = pool[Math.floor(rnd() * pool.length)] || 'fight';
      if (kind === 'elite' && floor < 2) kind = 'fight';
      var nd = { id: 'f' + floor + '_' + i, kind: kind, done: false, diff: 0, renown: 0, ev: 0 };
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
      winPwr: 0, scoutFloor: 0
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
      var gain = Math.max(0, Math.round(num(node.renown, CFG.treasureRenown)));
      run.renown += gain;
      run.log.push('第' + run.floor + '层 · 遗落宝箱：名声 +' + gain);
      if (run.log.length > 40) run.log.splice(0, run.log.length - 40);
      note('🎁 遗落宝箱：名声 +' + gain, 1);
      sfx('claim', 1);
      offerPick(run);
      savePlay(); render();
      return true;
    }
    run.cur = idx; run.phase = 'enc';
    savePlay(); render();
    return true;
  }

  function act(kind, timingBonus) {
    var d = ensurePlay();
    if (!d) return null;
    var run = d.run;
    if (!run || run.phase !== 'enc' || run.cur == null || run.pick) return null;
    var node = run.nodes[run.cur];
    if (!node || node.done) return null;
    var k = String(kind == null ? '' : kind);
    var res = null;
    var tb = timingBonus || { oddsAdd: 0, mult: 1, tag: '' };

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
      if (k !== 'hard' && k !== 'smart') return null;
      if (k === 'hard') {
        var hc = clamp(0.15, 0.98, CFG.winChance(run.power, node.diff) + (tb.oddsAdd || 0));
        if (runRand(run) < hc) {
          var gainH = Math.round(node.renown * CFG.hardReward * (1 + run.combo * CFG.comboRewardStep) * (tb.mult || 1));
          run.renown += gainH;
          run.combo = Math.min(CFG.comboCap, run.combo + 1);
          if (run.winPwr < CFG.powerGrowCap) {
            var pg = Math.min(CFG.winPowerGain, CFG.powerGrowCap - run.winPwr);
            run.power += pg; run.winPwr += pg;
          }
          res = { ok: true, act: 'hard', win: true, gain: gainH, note: (tb.tag ? tb.tag + ' ' : '') + '硬闯成功！名声 +' + gainH };
        } else {
          var dmgH = Math.max(1, Math.round(run.hpMax * CFG.loseHpMul));
          run.hp = Math.max(0, run.hp - dmgH);
          run.combo = 0;
          res = { ok: false, act: 'hard', win: false, damage: dmgH, note: '硬闯失败…生命 -' + dmgH };
        }
      } else {
        var sc = clamp(0.20, 0.98, CFG.smartChance(run.luck, node.diff) + (tb.oddsAdd || 0));
        if (runRand(run) < sc) {
          var gainS = Math.round(node.renown * CFG.smartReward * (tb.mult || 1));
          run.renown += gainS;
          res = { ok: true, act: 'smart', win: true, gain: gainS, note: (tb.tag ? tb.tag + ' ' : '') + '智取成功，名声 +' + gainS };
        } else {
          var dmgS = Math.max(1, Math.round(run.hpMax * CFG.smartFailHpMul));
          run.hp = Math.max(0, run.hp - dmgS);
          res = { ok: false, act: 'smart', win: false, damage: dmgS, note: '智取失败…生命 -' + dmgS };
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
    if (yard > 0) {
      pgold = Math.floor(Math.max(0, num(d.perks.gold, 0)) * CFG.perkGain.gold * yard);
      gold = Math.floor(renownGain * yard * CFG.goldSecPerRenown) + pgold;
    }
    var vouchers = Math.min(CFG.voucherMaxPerRun, Math.floor(renownGain / CFG.voucherPerRenown));
    var relicBoxes = 0, intel = 0, cleared = mode === 'clear';
    if (cleared) {
      d.clears = Math.floor(num(d.clears, 0)) + 1;
      if (Math.floor(num(d.bossBags, 0)) < CFG.bossBagMax) {
        relicBoxes = CFG.bossRelicBox;
        d.bossBags = Math.floor(num(d.bossBags, 0)) + relicBoxes;
      }
      intel = CFG.intelOnBossClear;
    }
    var badge = CFG.badgePerRun + (cleared ? CFG.badgePerClear : 0);
    d.badge = Math.floor(num(d.badge, 0)) + badge;
    var fl = Math.floor(num(run.floor, 1));
    if (fl > Math.floor(num(d.best, 0))) d.best = fl;
    var s = S0();
    if (s) {
      if (gold > 0) s.gold = num(s.gold, 0) + gold;
      if (vouchers > 0) s.vouchers = Math.floor(num(s.vouchers, 0)) + vouchers;
      if (intel > 0) s.intelCards = Math.floor(num(s.intelCards, 0)) + intel;
      if (relicBoxes > 0) s.relicBoxes = Math.floor(num(s.relicBoxes, 0)) + relicBoxes;
    }
    d.run = null;
    var res = {
      mode: mode, cleared: cleared, floor: fl, rawRenown: rawRenown, renown: renownGain, factor: factor,
      yardstick: yard, gold: gold, perkGold: pgold, vouchers: vouchers, intelCards: intel, relicBoxes: relicBoxes,
      badge: badge, best: d.best, party: (run.party || []).slice(0)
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
  var timingState = null;

  function stopTiming() {
    if (timingState && timingState.raf) { cancelAnimationFrame(timingState.raf); timingState.raf = 0; }
    if (timingState && timingState.autoT) { clearTimeout(timingState.autoT); timingState.autoT = 0; }
    timingState = null;
  }

  function startTimingClash(actType) {
    stopTiming();
    var slot = doc.getElementById('p2TimingSlot');
    var acts = doc.getElementById('p2ActBtns');
    if (!slot) { act(actType); return; }
    if (acts) acts.style.display = 'none';
    slot.innerHTML =
      '<div class="p2-timing-box">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:900;color:#fde047;">' +
          '<span>' + (actType === 'hard' ? '⚔️ 连携强攻判定' : '🍀 奇谋破局判定') + '</span>' +
          '<span>命中金区 +18%胜率 · 1.35×名声!</span>' +
        '</div>' +
        '<div class="p2-timing-track" id="p2TimingTrack">' +
          '<div class="p2-timing-great"></div>' +
          '<div class="p2-timing-perf">★CRIT★</div>' +
          '<i class="p2-timing-pin" id="p2TimingPin"></i>' +
        '</div>' +
        '<button type="button" class="ty-btn ' + (actType === 'hard' ? 'pink' : 'cyan') + '" style="min-height:48px;font-size:15px;" data-p2="timing-strike">⚡ 瞬间定格出招！</button>' +
      '</div>';
    sfx('charge', 2);
    timingState = { actType: actType, pos: 6, dir: 1, spd: 132, lastTs: 0, raf: 0, autoT: 0, done: false };
    function stepT(ts) {
      if (!timingState || timingState.done) return;
      var dt = timingState.lastTs ? Math.min(0.05, (ts - timingState.lastTs) / 1000) : 0.016;
      timingState.lastTs = ts;
      timingState.pos += timingState.dir * timingState.spd * dt;
      if (timingState.pos >= 95) { timingState.pos = 95; timingState.dir = -1; }
      else if (timingState.pos <= 5) { timingState.pos = 5; timingState.dir = 1; }
      var pin = doc.getElementById('p2TimingPin');
      var trk = doc.getElementById('p2TimingTrack');
      if (pin && trk) {
        var tw = trk.clientWidth || 300;
        pin.style.transform = 'translate3d(' + (tw * timingState.pos / 100).toFixed(1) + 'px,0,0)';
      }
      timingState.raf = requestAnimationFrame(stepT);
    }
    timingState.raf = requestAnimationFrame(stepT);
    timingState.autoT = setTimeout(function () {
      if (timingState && !timingState.done) finishTimingStrike();
    }, 2800);
  }

  function finishTimingStrike() {
    if (!timingState || timingState.done) return;
    var st = timingState;
    st.done = true;
    if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
    if (st.autoT) { clearTimeout(st.autoT); st.autoT = 0; }
    var p = st.pos;
    var bonus = (p >= 41 && p <= 59)
      ? { oddsAdd: 0.18, mult: 1.35, tag: '🌟完美连携!' }
      : (p >= 26 && p <= 74)
        ? { oddsAdd: 0.08, mult: 1.15, tag: '✨绝赞时机!' }
        : { oddsAdd: 0, mult: 1.0, tag: '' };
    var arena = doc.getElementById('p2Arena');
    if (arena) {
      arena.classList.add('lunge');
      var beam = doc.createElement('div');
      beam.className = 'p2-slash-beam' + (st.actType === 'smart' ? ' smart' : '');
      arena.appendChild(beam);
    }
    var foeCard = doc.getElementById('p2FoeCard');
    if (foeCard) {
      var fxOv = doc.createElement('div');
      fxOv.className = 'p2-clash-fx' + (st.actType === 'smart' ? ' smart' : '');
      fxOv.innerHTML = '<b>' + (bonus.tag || (st.actType === 'hard' ? '⚔️ 强攻出击！' : '🍀 奇谋发动！')) + '</b>';
      foeCard.appendChild(fxOv);
    }
    sfx(bonus.oddsAdd >= 0.18 ? 'burst' : 'claim', bonus.oddsAdd >= 0.18 ? 3 : 2);
    w.setTimeout(function () {
      timingState = null;
      act(st.actType, bonus);
    }, 360);
  }

  function viewArena(run, foeIcon, foeLabel, isBoss) {
    var allies = '';
    var pKeys = (run && run.party && run.party.length) ? run.party : [];
    for (var i = 0; i < pKeys.length && i < 3; i++) {
      var c = getCard(pKeys[i]);
      if (c) allies += '<div class="p2-arena-unit">' + avatarHtml(c) + '</div>';
    }
    if (!allies) allies = '<div class="p2-arena-unit"><span class="p2-ava p2-ava-ph">🌙</span></div>';
    return '<div class="p2-arena' + (isBoss ? ' boss-stage' : '') + '" id="p2Arena">' +
      '<div class="p2-arena-side ally">' + allies + '</div>' +
      '<div class="p2-arena-vs"><b>VS</b><span>' + esc(foeLabel || ('第' + run.floor + '层')) + '</span></div>' +
      '<div class="p2-arena-foe">' + (foeIcon || '🏮') + '</div>' +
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
    return '<div class="p2-hud ty-card">' +
      '<div class="p2-hud-top">' +
        '<span class="p2-floor">第 <b>' + run.floor + '</b>/' + CFG.floors + ' 层' + (partyMini ? '<span class="p2-hud-party">' + partyMini + '</span>' : '') + '</span>' +
        '<span class="p2-hud-stats"><span>⚔️ <b>' + run.power + '</b></span><span>🍀 <b>' + run.luck + '</b></span><span>✨ <b>' + fmt(run.renown) + '</b></span><span>🔥 <b>' + run.combo + '</b></span></span>' +
      '</div>' +
      '<div class="p2-hp"><span>❤️</span><div class="p2-bar-track"><div class="p2-bar-fill hp" style="width:' + pctVal.toFixed(1) + '%"></div></div><b>' + Math.max(0, Math.round(run.hp)) + '/' + Math.round(run.hpMax) + '</b></div>' +
      '<div class="p2-stepper">' + steps + '</div>' +
    '</div>';
  }

  function viewMap(d, run) {
    var html = '<div class="p2-map">' + viewHud(run) + viewArena(run, run.floor >= CFG.floors ? '👑' : '🏮', run.floor >= CFG.floors ? '最终首领' : '前方岔路', run.floor >= CFG.floors);
    html += '<div class="ty-sec-title">🌙 第 ' + run.floor + ' / ' + CFG.floors + ' 层 · 选择前方幽巷路线</div>';
    if (run.scoutFloor >= run.floor) html += '<div class="ty-subbox sky">🔭 街巷情报生效：已洞察本层胜率</div>';
    html += '<div class="p2-nodes' + (run.nodes.length === 1 ? ' single' : '') + '">';
    for (var i = 0; i < run.nodes.length; i++) {
      var node = run.nodes[i];
      var meta = KIND[node.kind] || KIND.fight;
      var odds = '';
      if (node.kind === 'fight' || node.kind === 'elite' || node.kind === 'boss') {
        var sc = run.scoutFloor >= run.floor;
        odds = '<span class="p2-node-odds">难度 ' + node.diff + ' · +' + fmt(node.renown) + '✨' + (sc ? '<br>⚔️' + pct(CFG.winChance(run.power, node.diff)) + ' / 🍀' + pct(CFG.smartChance(run.luck, node.diff)) : '') + '</span>';
      } else if (node.kind === 'treasure') {
        odds = '<span class="p2-node-odds">白得 +' + fmt(node.renown) + ' ✨</span>';
      } else if (node.kind === 'shop') {
        odds = '<span class="p2-node-odds">-' + CFG.shopCost + '✨ 回' + Math.round(CFG.shopHealMul * 100) + '%❤️</span>';
      } else {
        odds = '<span class="p2-node-odds">二选一奇遇</span>';
      }
      html += '<button type="button" class="p2-node k-' + node.kind + '" style="animation-delay:' + (i * 65) + 'ms;" data-p2="node" data-i="' + i + '">' +
        '<span class="p2-node-ic">' + meta.icon + '</span>' +
        '<span class="p2-node-main"><b>' + meta.name + '</b><span class="p2-node-sub">' + meta.desc.split('·')[0] + '</span>' + odds + '</span>' +
        '<span class="p2-node-go">踏入 ›</span>' +
      '</button>';
    }
    html += '</div>';
    if (run.floor >= CFG.floors) {
      html += '<div class="ty-subbox amber">👑 第 ' + CFG.floors + ' 层是幽巷之主：击败即通关（奇物盲盒 + 额外徽章点），失败按 ' + Math.round(CFG.defeatKeep * 100) + '% 名声结算。</div>';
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
    var html = '<div class="p2-fight">' + viewHud(run) + viewArena(run, meta.icon, meta.name, node.kind === 'boss');
    if (node.kind === 'fight' || node.kind === 'elite' || node.kind === 'boss') {
      var hc = CFG.winChance(run.power, node.diff);
      var sc = CFG.smartChance(run.luck, node.diff);
      var comboMul = 1 + run.combo * CFG.comboRewardStep;
      var hardGain = Math.round(node.renown * CFG.hardReward * comboMul);
      var smartGain = Math.round(node.renown * CFG.smartReward);
      html += '<div class="ty-card p2-foe' + (node.kind === 'boss' ? ' boss-aura' : '') + '" id="p2FoeCard">' +
        '<div class="p2-foe-hd"><span class="p2-foe-ic">' + meta.icon + '</span><div class="p2-foe-tx"><b>' + meta.name + '</b><span class="ty-muted">' + meta.desc + '</span></div><span class="p2-diff">难度 ' + node.diff + '</span></div>' +
        '<div class="p2-odds">' +
          '<div class="p2-odds-row"><span>⚔️ 硬闯基础胜率</span><b>' + pct(hc) + '（完美连携 +18%）</b></div>' +
          '<div class="p2-bar-track"><div class="p2-bar-fill hard" style="width:' + (hc * 100).toFixed(1) + '%"></div></div>' +
          '<div class="p2-odds-row"><span>🍀 智取基础胜率</span><b>' + pct(sc) + '（完美连携 +18%）</b></div>' +
          '<div class="p2-bar-track"><div class="p2-bar-fill smart" style="width:' + (sc * 100).toFixed(1) + '%"></div></div>' +
        '</div>' +
      '</div>';
      html += '<div id="p2TimingSlot"></div>';
      html += '<div class="p2-acts" id="p2ActBtns">';
      html += actButton('hard', 'pink', '⚔️ 硬闯 · 连携强攻', '基础 ' + pct(hc) + ' · 名声 +' + fmt(hardGain) + ' · 败 −' + Math.round(CFG.loseHpMul * 100) + '%❤️');
      html += actButton('smart', 'cyan', '🍀 智取 · 奇谋破局', '基础 ' + pct(sc) + ' · 名声 +' + fmt(smartGain) + ' · 败 −' + Math.round(CFG.smartFailHpMul * 100) + '%❤️');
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
      '<div class="ty-muted">选 3 位看板娘作同伴，深入 ' + CFG.floors + ' 层幽巷：每层选路线，遇敌选处置（硬闯 / 智取 / 绕路），过关三选一强化；随时可以收摊结算落袋为安，第 ' + CFG.floors + ' 层击败幽巷之主即通关。</div>' +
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
      html += '<div class="ty-subbox p2-preview">开局属性：❤️ 生命 <b>' + st.hpMax + '</b> · ⚔️ 战力 <b>' + st.power + '</b> · 🍀 寻宝 <b>' + st.luck + '</b>' +
        (owned.length ? '' : '<br>还没有抽到看板娘：可先空手开始，或去抽卡页试试手气。') + '</div>';
      html += '<div class="p2-title-acts"><button type="button" class="ty-btn pink" data-p2="start">🌙 开始夜巡</button><button type="button" class="ty-btn tonal" data-p2="reroll">🎲 随机同伴</button></div>';
    }
    html += '<div class="ty-card p2-rules"><div class="ty-sec-title">📖 玩法速览</div><div class="ty-muted">' +
      '· 每层 ' + CFG.nodesPerFloor + ' 个节点任选其一；遭遇有 3 种处置（绕路会消耗本层强化机会）<br>' +
      '· 硬闯：胜率看战力、名声 100%，失败掉 ' + Math.round(CFG.loseHpMul * 100) + '% 生命并清空连击<br>' +
      '· 智取：胜率看寻宝、名声 ' + Math.round(CFG.smartReward * 100) + '%，失败只掉 ' + Math.round(CFG.smartFailHpMul * 100) + '% 生命<br>' +
      '· 每过一层三选一强化；第 ' + CFG.floors + ' 层首领战失败即结算；失败时名声只保留 ' + Math.round(CFG.defeatKeep * 100) + '%<br>' +
      '· 每局结束得徽章点（每局 +' + CFG.badgePerRun + '，通关另 +' + CFG.badgePerClear + '），去「徽章台」换永久强化' +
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
    if (k === 'timing-strike' && timingState && !timingState.done) {
      finishTimingStrike();
      return;
    }
    if (k === 'act') {
      var actType = el.getAttribute('data-act');
      if ((actType === 'hard' || actType === 'smart') && doc.getElementById('p2TimingSlot') && !timingState) {
        startTimingClash(actType);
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
