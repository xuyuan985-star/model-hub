/* tycoon-play.js — 星樱幽巷 · 夜巡奇谭（12层多回合攻防 · 16条全家族羁绊 · 分类选人 · 5大动态天气 · 5提灯平衡经济）
 * 严格 ES2019，Chrome 91+ / file:// 可用；不用 ?. / ?? / .replaceAll( / .at(；不用 console.*。
 * 加载顺序：必须排在 tycoon.js 之后 —— 加载时同步包一层 w.Tycoon.open/close 与 w.__onBack。
 * 存档：走 tycoon.js 现有的 'tycoon.json'（S.play.dive 懒建，绝不改 freshState）。
 * 数值：全部集中在下面这一处 CFG；奖励只写 gold / vouchers / intelCards / relicBoxes / lanternTickets，绝不写 diamonds。
 */
(function (w) {
  'use strict';

  var doc = w.document;
  var STORE = 'tycoon.json';
  var PLAY_VER = 1;

  // ==================== 参数表（5 提灯上限 + 全局 900 天经济对齐） ====================
  var CFG = {
    floors: 12, nodesPerFloor: 3, upgradesPick: 3,
    // —— 提灯体力（上限提至 5 盏，恢复间隔 15 分钟/盏，配合单局产出平衡全局经济）——
    lanternMax: 5, lanternRegenMs: 900000,
    minFullFloor: 4, // 第 4 层起撤退才发放徽章与礼券
    // —— 开局属性（同伴卡转 攻/防/血/灵）——
    hpBase: 92, powerBase: 16, defBase: 5, luckBase: 8,
    cardPowerW: { R: 3, SR: 5, SSR: 8, UR: 12 },
    cardDefW:   { R: 1, SR: 2, SSR: 3, UR: 5 },
    cardHpW:    { R: 10, SR: 18, SSR: 28, UR: 44 },
    cardLuckW:  { R: 2, SR: 4, SSR: 7, UR: 11 },
    scorePowerW: 0.08, starStep: 0.12,
    // —— 敌方成长（真实多回合攻防：普怪 2~3 回合，精英 3~4 回合，双阶段首领 5~7 回合）——
    foeHpBase: 96, foeHpPerFl: 20, foeHpGrow: 1.075,
    foeAtkBase: 15, foeAtkPerFl: 2.8,
    foeDefBase: 4, foeDefPerFl: 1.05,
    eliteHpMul: 1.52, eliteAtkMul: 1.22, eliteDefMul: 1.28,
    bossHpMul: 1.72, bossAtkMul: 1.30, bossDefMul: 1.38,
    // —— 奖惩 ——
    winPowerGain: 2, winDefGain: 1, powerGrowCap: 50,
    healOnFloorMul: 0.15,
    treasureRenown: 6, renownPerFloorMul: 3, bossRewardMul: 2.5,
    comboRewardStep: 0.12, comboCap: 5,
    shopCost: 5, shopHealMul: 0.30,
    defeatKeep: 0.35, earlyQuitKeep: 0.20, midQuitKeep: 0.70,
    // —— 经济（配合 5 提灯容量同步收口单局倍数，杜绝膨胀；绝不产 diamonds）——
    yardstickMult: 1.0,
    goldSecPerRenown: 7.5, voucherPerRenown: 65, voucherMaxPerRun: 2,
    bossClearGoldSec: 95,
    // —— 局外成长（配合 5 提灯平滑拉长成长曲线）——
    badgeBaseFloor4: 2, badgePerClear: 8,
    perkCosts: [5, 11, 20, 32, 48], perkGain: { hp: 16, power: 3, def: 2, luck: 2, gold: 2.5, street: 2.5 },
    bossRelicBox: 1, intelOnFloor9: 1,
    // —— 双难度参数表（经 2700 局蒙特卡洛战斗仿真标定：普通=标准夜巡，困难=深渊绯月）——
    // 困难模式设计底线：满徽章台无脑狂点攻击胜率 0%；满徽章台 + 合理克制与配队胜率 77%~99%（必可通关，绝不卡死）！
    diff: {
      normal: {
        id: 'normal', label: '🌙 普通模式', sub: '标准夜巡',
        hpMul: 1.00, atkMul: 1.00, defMul: 1.00,
        renownMul: 1.00, badgeMul: 1.00, voucherMax: 2,
        bossBoxes: 1, bossIntel: 1, bossLanternTk: 1, bossClearGoldSec: 95,
        floorHeal: 0.15
      },
      hard: {
        id: 'hard', label: '🔥 困难模式', sub: '深渊绯月',
        hpMul: 2.15, atkMul: 2.15, defMul: 1.55,
        renownMul: 1.45, badgeMul: 1.85, voucherMax: 3,
        bossBoxes: 2, bossIntel: 2, bossLanternTk: 2, bossClearGoldSec: 150,
        floorHeal: 0.12,
        firstClearBadge: 30, firstClearBoxes: 2
      }
    },
    // —— 三选一强化池 ——
    upgrades: [
      { t: 'power', v: 5, n: '利刃特训 · 攻击 +5', icon: '⚔️' },
      { t: 'def', v: 3, n: '铁壁锻甲 · 防御 +3', icon: '🛡️' },
      { t: 'hp', v: 20, n: '厚实护心 · 生命上限 +20', icon: '❤️' },
      { t: 'luck', v: 4, n: '夜视直觉 · 灵巧 +4', icon: '🍀' },
      { t: 'combo', v: 2, n: '连击心法 · 连击 +2', icon: '🔥' },
      { t: 'heal', v: 0.30, n: '应急药包 · 回复 30% 生命', icon: '🧪' },
      { t: 'ult', v: 2, n: '星轨聚能 · 必杀能量 +2', icon: '⚡' }
    ],
    // —— 奇遇事件池 ——
    events: [
      { id: 'ev_spring', icon: '⛲', name: '街角清泉', desc: '月光下的清泉，映着谁的影子。', opts: [
        { label: '💧 饮一口 · 回复 18% 生命', cost: 0, effects: [{ t: 'heal', v: 0.18 }] },
        { label: '🏺 装瓶带走 · 名声 +5', cost: 0, effects: [{ t: 'renown', v: 5 }] }
      ] },
      { id: 'ev_merchant', icon: '🧳', name: '神秘行商', desc: '“幽巷深处硬仗连连，用名声换些趁手装备吧。”', opts: [
        { label: '⚔️ 花 5 名声 · 攻击 +6 且 防御 +2', cost: 5, effects: [{ t: 'power', v: 6 }, { t: 'def', v: 2 }] },
        { label: '🚶 转身离开', cost: 0, effects: [] }
      ] },
      { id: 'ev_clinic', icon: '🏥', name: '幽巷诊所', desc: '白大褂的老板娘递来一杯温热的药茶。', opts: [
        { label: '💊 花 4 名声 · 回复 35% 生命', cost: 4, effects: [{ t: 'heal', v: 0.35 }] },
        { label: '🛡️ 花 3 名声 · 防御 +3 & 灵巧 +3', cost: 3, effects: [{ t: 'def', v: 3 }, { t: 'luck', v: 3 }] }
      ] },
      { id: 'ev_fox', icon: '🦊', name: '狐火神社祈愿', desc: '石阶尽头的赤红鸟居亮起狐火，风铃轻响。', opts: [
        { label: '🔥 花 3 名声 · 连击 +2 且 必杀能量 +2', cost: 3, effects: [{ t: 'combo', v: 2 }, { t: 'ult', v: 2 }] },
        { label: '🎐 摇动御神签 · 免费名声 +7', cost: 0, effects: [{ t: 'renown', v: 7 }] }
      ] },
      { id: 'ev_books', icon: '📜', name: '深夜旧书摊', desc: '摊主从纸箱底翻出一本泛黄的夜巡手札。', opts: [
        { label: '⚔️ 花 3 名声 · 攻击 +5 & 灵巧 +3', cost: 3, effects: [{ t: 'power', v: 5 }, { t: 'luck', v: 3 }] },
        { label: '🛡️ 花 3 名声 · 生命上限 +24 & 防御 +2', cost: 3, effects: [{ t: 'hp', v: 24 }, { t: 'def', v: 2 }] }
      ] },
      { id: 'ev_fortune', icon: '🔮', name: '夜樱占卜屋', desc: '水晶球映出樱瓣轨迹，少女微笑着翻开塔罗牌。', opts: [
        { label: '✨ 花 4 名声 · 攻击 +5 & 回复 20% 生命', cost: 4, effects: [{ t: 'power', v: 5 }, { t: 'heal', v: 0.20 }] },
        { label: '🌙 听一句箴言 · 免费名声 +6', cost: 0, effects: [{ t: 'renown', v: 6 }] }
      ] }
    ]
  };

  var PERKS = [
    { k: 'street', icon: '🏮', name: '幽巷商道威望（主街永久）', desc: '整个商业街常驻营收 +' + CFG.perkGain.street + '% / 级（满级永久 +12.5%）' },
    { k: 'hp', icon: '❤️', name: '生命强化', desc: '开局生命上限 +' + CFG.perkGain.hp + ' / 级' },
    { k: 'power', icon: '⚔️', name: '攻击强化', desc: '开局攻击 +' + CFG.perkGain.power + ' / 级' },
    { k: 'def', icon: '🛡️', name: '防御强化', desc: '开局防御 +' + CFG.perkGain.def + ' / 级' },
    { k: 'luck', icon: '🍀', name: '灵巧强化', desc: '开局灵巧 +' + CFG.perkGain.luck + ' / 级' },
    { k: 'gold', icon: '🪙', name: '结算强化', desc: '每次第4层以上结算额外 +' + CFG.perkGain.gold + ' 秒稳态收益 / 级' }
  ];

  // 徽章常驻补给兑换表（满级强化后徽章永不浪费；严格遵循全局经济规范：星钻仍仅由彩票屋/创投所产出，此处可兑换礼券与情报卡助力赚星钻！）
  var BADGE_EXCHANGE = [
    { id: 'gold',          icon: '🪙', name: '商铺稳态补给金', cost: 8,  goldSec: 60, desc: '按已购商铺标尺秒产 ×60s 发放金币' },
    { id: 'voucher',       icon: '🎟️', name: '刮刮乐礼券 ×1',  cost: 12, desc: '去彩票屋刮卡赢取 💎 星钻与金币' },
    { id: 'intel',         icon: '🕵️', name: '创投情报卡 ×1',  cost: 14, desc: '去创投所尽调止盈赚取 💎 星钻' },
    { id: 'box',           icon: '🏺', name: '镇店奇物盲盒 ×1', cost: 26, desc: '开箱升星镇店奇物，永久增幅商业街' },
    { id: 'lanternTk',     icon: '🏮', name: '五街灯火券 ×1',  cost: 10, desc: '补充星海灯会祈愿/炼金券（上限4）' },
    { id: 'patrolLantern', icon: '🌙', name: '夜巡提灯 ×1',    cost: 16, desc: '立刻补充 1 盏夜巡提灯（上限5）' }
  ];

  // ==================== 全部 31 家族 → 5 大阵营分类（与 px-pool.js 100% 同步） ====================
  var CAMPS = [
    { id: 'frontier', icon: '🌌', name: '星穹先驱', desc: 'GPT/Claude/Gemini/Grok/Perplexity' },
    { id: 'orient',   icon: '🏮', name: '东方星河', desc: 'DeepSeek/Qwen/Kimi/GLM/Doubao/Seed/MiniMax/Ernie' },
    { id: 'open',     icon: '⚡', name: '开源极客', desc: 'Llama/Mistral/Code/Chip/Lab/Office/Parcel' },
    { id: 'art',      icon: '🎨', name: '幻想艺坊', desc: 'Paint/Photo/Director/Film/Music/Forest' },
    { id: 'realm',    icon: '🌿', name: '秘境星灵', desc: 'Aqua/Solar/Ink/Library/Summit' }
  ];
  var CAMP_OF = {
    GPT: 'frontier', ChatGPT: 'frontier', Claude: 'frontier', Gemini: 'frontier', Grok: 'frontier', Perplexity: 'frontier',
    DeepSeek: 'orient', Qwen: 'orient', Kimi: 'orient', GLM: 'orient', Doubao: 'orient', Seed: 'orient', MiniMax: 'orient', Ernie: 'orient',
    Llama: 'open', Mistral: 'open', Code: 'open', Chip: 'open', Lab: 'open', Office: 'open', Parcel: 'open',
    Paint: 'art', Photo: 'art', Director: 'art', Film: 'art', Music: 'art', Forest: 'art',
    Aqua: 'realm', Solar: 'realm', Ink: 'realm', Library: 'realm', Summit: 'realm'
  };
  var FAM_CN_FB = {
    GPT: '白龙娘', ChatGPT: '白龙娘', Claude: '克劳德娘', DeepSeek: '鲸鱼娘', Doubao: '豆包',
    Gemini: '双子娘', Qwen: '千问大小姐', Grok: 'Grok娘', Kimi: '月之暗面娘', GLM: '智谱娘',
    Seed: 'Seed娘', MiniMax: '海螺娘', Mistral: '米斯特拉尔', Llama: '羊驼娘',
    Perplexity: '困惑娘', Ernie: '文心娘', Office: '彩窗助理', Chip: '芯片工程师',
    Forest: '森绘魔女', Paint: '调色师', Director: '片场导演', Film: '光影放映师',
    Parcel: '云端信使', Lab: '实验室学者', Aqua: '水滴精灵', Summit: '登峰向导',
    Ink: '青墨书生', Solar: '日轮祭司', Library: '藏书家', Code: '猫耳程序员',
    Photo: '星空摄影师', Music: '弦乐家'
  };

  // 全家族专属合体必杀（31 个家族全部有专属台词与独立机制）
  var FAM_ULT = {
    Gemini:     { cry: '「星轨双影 · 天秤裁决！」', fx: 'renown', tag: '✨ 名声+25%' },
    Qwen:       { cry: '「流云霓裳 · 紫微剑阵！」', fx: 'renown', tag: '✨ 名声+25%' },
    Ernie:      { cry: '「锦绣华章 · 丹青破邪！」', fx: 'renown', tag: '✨ 名声+25%' },
    Perplexity: { cry: '「真理探针 · 溯源绝杀！」', fx: 'renown', tag: '✨ 名声+25%' },
    Ink:        { cry: '「青墨点睛 · 山河镇魂！」', fx: 'renown', tag: '✨ 名声+25%' },
    Library:    { cry: '「万卷星典 · 禁书解印！」', fx: 'renown', tag: '✨ 名声+25%' },
    DeepSeek:   { cry: '「深度推理 · 鲸落沧海！」', fx: 'energy', tag: '⚡ 返还1格必杀' },
    Kimi:       { cry: '「长夜星月 · 无限回响！」', fx: 'energy', tag: '⚡ 返还1格必杀' },
    GLM:        { cry: '「智谱星图 · 算力重构！」', fx: 'energy', tag: '⚡ 返还1格必杀' },
    Mistral:    { cry: '「疾风骤起 · 苍穹回旋！」', fx: 'energy', tag: '⚡ 返还1格必杀' },
    Code:       { cry: '「零秒编译 · 递归连斩！」', fx: 'energy', tag: '⚡ 返还1格必杀' },
    Film:       { cry: '「帧率超频 · 光影定格！」', fx: 'energy', tag: '⚡ 返还1格必杀' },
    Parcel:     { cry: '「极速星邮 · 破空投递！」', fx: 'energy', tag: '⚡ 返还1格必杀' },
    Claude:     { cry: '「温润星火 · 苍穹共鸣！」', fx: 'heal',   tag: '❤️ 全队回血22%' },
    Doubao:     { cry: '「萌力超频 · 甜心风暴！」', fx: 'heal',   tag: '❤️ 全队回血22%' },
    Seed:       { cry: '「萌芽新生 · 翡翠治愈！」', fx: 'heal',   tag: '❤️ 全队回血22%' },
    MiniMax:    { cry: '「海螺潮音 · 碧海安魂！」', fx: 'heal',   tag: '❤️ 全队回血22%' },
    Aqua:       { cry: '「清泉涌动 · 镜水净邪！」', fx: 'heal',   tag: '❤️ 全队回血22%' },
    Music:      { cry: '「月夜弦歌 · 治愈协奏！」', fx: 'heal',   tag: '❤️ 全队回血22%' },
    Forest:     { cry: '「森罗画境 · 秘林庇护！」', fx: 'heal',   tag: '❤️ 全队回血22%' },
    Office:     { cry: '「彩窗整备 · 效率拉满！」', fx: 'heal',   tag: '❤️ 全队回血22%' },
    GPT:        { cry: '「全知矩阵 · 创世光束！」', fx: 'power',  tag: '⚔️ 本局攻+3防+1' },
    ChatGPT:    { cry: '「白龙吐息 · 矩阵天罚！」', fx: 'power',  tag: '⚔️ 本局攻+3防+1' },
    Grok:       { cry: '「星舰跃迁 · 叛逆重炮！」', fx: 'power',  tag: '⚔️ 本局攻+3防+1' },
    Llama:      { cry: '「群峰奔袭 · 开源冲锋！」', fx: 'power',  tag: '⚔️ 本局攻+3防+1' },
    Chip:       { cry: '「算力超频 · 硅基爆裂！」', fx: 'power',  tag: '⚔️ 本局攻+3防+1' },
    Lab:        { cry: '「量子坍缩 · 实验清场！」', fx: 'power',  tag: '⚔️ 本局攻+3防+1' },
    Paint:      { cry: '「星彩绘卷 · 绚烂爆破！」', fx: 'power',  tag: '⚔️ 本局攻+3防+1' },
    Photo:      { cry: '「星穹快门 · 闪光封印！」', fx: 'power',  tag: '⚔️ 本局攻+3防+1' },
    Director:   { cry: '「全场开机 · 高燃大戏！」', fx: 'power',  tag: '⚔️ 本局攻+3防+1' },
    Solar:      { cry: '「日轮天照 · 炽焰净化！」', fx: 'power',  tag: '⚔️ 本局攻+3防+1' },
    Summit:     { cry: '「绝顶俯冲 · 破峰重击！」', fx: 'power',  tag: '⚔️ 本局攻+3防+1' }
  };
  function famOf(c) {
    var f = (c && c.waifu && c.waifu.fam) ? c.waifu.fam : 'GPT';
    return f === 'ChatGPT' ? 'GPT' : f;
  }
  function campOfFam(fam) {
    return CAMP_OF[fam] || 'frontier';
  }
  function campObjOf(cid) {
    for (var i = 0; i < CAMPS.length; i++) if (CAMPS[i].id === cid) return CAMPS[i];
    return CAMPS[0];
  }
  function famLabelOf(fam) {
    var cn = (w.PX_CHAR && w.PX_CHAR[fam]) || FAM_CN_FB[fam] || fam;
    return cn;
  }
  function ultSpecOf(c) {
    var fam = famOf(c);
    var sp = FAM_ULT[fam] || FAM_ULT.GPT;
    return { fam: fam, famLabel: famLabelOf(fam), cry: sp.cry, fx: sp.fx, tag: sp.tag };
  }
  function famBadgeHtml(c) {
    var fam = famOf(c);
    var camp = campOfFam(fam);
    return '<span class="p2-fam-tag camp-' + esc(camp) + '">' + esc(famLabelOf(fam)) + '</span>';
  }

  // ==================== 16 条全家族组合羁绊（覆盖 5 大阵营 + 经典双人/稀有度/星级搭配） ====================
  function evalPartyBonds(cards) {
    var famCnt = {}, campCnt = {}, fams = [], ssrPlus = 0, urCnt = 0, totStars = 0, maxSame = 0, i;
    for (i = 0; i < cards.length; i++) {
      var c = cards[i];
      var fm = famOf(c);
      var cp = campOfFam(fm);
      if (!famCnt[fm]) { famCnt[fm] = 0; fams.push(fm); }
      famCnt[fm] += 1;
      campCnt[cp] = (campCnt[cp] || 0) + 1;
      if (famCnt[fm] > maxSame) maxSame = famCnt[fm];
      if (c.rarity === 'SSR' || c.rarity === 'UR') ssrPlus++;
      if (c.rarity === 'UR') urCnt++;
      totStars += (c.stars || 1);
    }
    var hasAny = function (arr) {
      for (var k = 0; k < arr.length; k++) if (famCnt[arr[k]]) return true;
      return false;
    };
    var dualOn = !!((famCnt.Gemini && famCnt.DeepSeek) || (famCnt.GPT && famCnt.Claude));
    var idolOn = !!(hasAny(['Doubao', 'Seed']) && hasAny(['Qwen', 'Kimi', 'MiniMax']));
    var wildOn = !!(famCnt.Grok && hasAny(['GPT', 'Mistral', 'Llama']));
    var sageOn = !!(hasAny(['Perplexity', 'Ernie', 'GLM']) && hasAny(['Claude', 'Library', 'Ink']));
    var cineOn = !!(hasAny(['Director', 'Film', 'Photo']) && hasAny(['Music', 'Paint', 'Forest']));
    var coreOn = !!(hasAny(['Code', 'Chip']) && hasAny(['DeepSeek', 'GPT', 'Llama', 'Qwen']));

    var list = [
      // —— 5 大阵营羁绊（任意 2 位同阵营即激活，让所有 31 家族都有归属！）——
      { id: 'camp_frontier', on: (campCnt.frontier || 0) >= 2, name: '🌌 星穹议会', cond: '星穹先驱 ≥2 位 (GPT/Claude/Gemini/Grok/Perplexity)', prog: Math.min(2, campCnt.frontier || 0) + '/2', desc: '攻击+8 · 暴击率+10%' },
      { id: 'camp_orient',   on: (campCnt.orient || 0) >= 2,   name: '🏮 东方星河', cond: '东方星河 ≥2 位 (DeepSeek/Qwen/Kimi/GLM/豆包/Seed/海螺/文心)', prog: Math.min(2, campCnt.orient || 0) + '/2', desc: '防御+4 · 生命+24 · 护盾+18%' },
      { id: 'camp_open',     on: (campCnt.open || 0) >= 2,     name: '⚡ 开源极客团', cond: '开源极客 ≥2 位 (Llama/Mistral/Code/Chip/Lab/Office/Parcel)', prog: Math.min(2, campCnt.open || 0) + '/2', desc: '攻击+6 · 无视敌方 20% 防御' },
      { id: 'camp_art',      on: (campCnt.art || 0) >= 2,      name: '🎨 幻想艺坊', cond: '幻想艺坊 ≥2 位 (Paint/Photo/Director/Film/Music/Forest)', prog: Math.min(2, campCnt.art || 0) + '/2', desc: '灵巧+8 · 灵巧打断伤害+20%' },
      { id: 'camp_realm',    on: (campCnt.realm || 0) >= 2,    name: '🌿 秘境星灵', cond: '秘境星灵 ≥2 位 (Aqua/Solar/Ink/Library/Summit)', prog: Math.min(2, campCnt.realm || 0) + '/2', desc: '防御+3 · 每回合结束自动回血 4%' },
      // —— 6 大特色组合羁绊 ——
      { id: 'dual_mind',     on: dualOn, name: '✨ 智算双璧', cond: '双子娘+鲸鱼娘 或 白龙娘+克劳德娘', prog: dualOn ? '✓' : '待配', desc: '完美克制回复 7% 生命' },
      { id: 'idol_trio',     on: idolOn, name: '🎀 萌音女团', cond: '(豆包/Seed) + (千问/Kimi/海螺)', prog: idolOn ? '✓' : '待配', desc: '宝箱/奇遇名声+30% · 护盾+15%' },
      { id: 'wild_stars',    on: wildOn, name: '🚀 狂想双星', cond: 'Grok娘 + (白龙娘/米斯特拉尔/羊驼娘)', prog: wildOn ? '✓' : '待配', desc: '破阵突袭伤害+18% · 开局连击+1' },
      { id: 'sage_duo',      on: sageOn, name: '📚 博闻贤者', cond: '(困惑/文心/智谱) + (克劳德/藏书家/青墨)', prog: sageOn ? '✓' : '待配', desc: '防御+3 · 战后名声+20%' },
      { id: 'cinema_symphony', on: cineOn, name: '🎬 光影乐章', cond: '(导演/放映/摄影) + (弦乐/调色/森绘)', prog: cineOn ? '✓' : '待配', desc: '灵巧+5 · 合体必杀伤害+20%' },
      { id: 'compute_core',  on: coreOn, name: '💻 算力核心', cond: '(猫耳程序员/芯片师) + (鲸鱼/白龙/羊驼/千问)', prog: coreOn ? '✓' : '待配', desc: '攻击+7 · 护阵弹反伤害+18%' },
      // —— 5 大通用构筑羁绊 ——
      { id: 'same_fam',      on: maxSame >= 2, name: '🌸 同门齐心', cond: '任意同家族 ≥2 位', prog: Math.min(2, maxSame) + '/2', desc: '攻击+7 · 防御+2 · 连击伤+10%' },
      { id: 'tri_fam',       on: fams.length >= 3, name: '🌈 三色协奏', cond: '3 位互不相同家族角色', prog: Math.min(3, fams.length) + '/3', desc: '灵巧+6 · 克制伤害+12%' },
      { id: 'star_ace',      on: ssrPlus >= 1, name: '👑 星辉王牌', cond: '队伍含 SSR/UR ≥1 位', prog: Math.min(1, ssrPlus) + '/1', desc: '生命+28 · 开局2格必杀' },
      { id: 'double_ur',     on: urCnt >= 2, name: '💎 巅峰双皇', cond: '队伍含 UR ≥2 位', prog: Math.min(2, urCnt) + '/2', desc: '攻击+12 · 生命+36 · 必杀伤+15%' },
      { id: 'full_star',     on: totStars >= 6, name: '🔥 满星共鸣', cond: '3 位总星级 ≥6 星', prog: Math.min(6, totStars) + '/6', desc: '全队攻防血灵 ×1.12' }
    ];
    var map = {}, active = [];
    for (i = 0; i < list.length; i++) {
      if (list[i].on) { map[list[i].id] = 1; active.push(list[i]); }
    }
    return { list: list, map: map, active: active };
  }

  // ==================== 5 大动态随机环境（不锁固定层数，每 1~2 层随机轮换 + 精英/首领战中突发变天！） ====================
  var ENVS = {
    sakura_wind: {
      id: 'sakura_wind', icon: '🌸', name: '樱吹雪夜风',
      short: '灵巧打断+15% · 战后额外回血+4%',
      banner: '樱瓣随夜风卷过青石巷：灵巧打断伤害 +15%，胜后额外回血 +4%！'
    },
    crimson_fog: {
      id: 'crimson_fog', icon: '🌫️', name: '幽巷妖雾',
      short: '敌方攻+12% · 破阵突袭克制暴击+20%',
      banner: '紫色妖雾骤然弥漫：敌方攻击 +12%，用「⚡破阵突袭」克制时伤害暴涨 +20%！'
    },
    thunder_rain: {
      id: 'thunder_rain', icon: '⛈️', name: '紫电夜雨',
      short: '双方伤害+15% · 我方暴击率+12%',
      banner: '紫电雷雨倾盆而下：全场攻势激化（双方伤害 +15%），我方暴击率 +12%！'
    },
    blood_moon: {
      id: 'blood_moon', icon: '🌕', name: '绯月降临',
      short: '敌方攻防+15% · 名声+30% · 克制满能加速',
      banner: '绯红满月高悬屋檐：妖灵攻防 +15%，名声获取 +30%，克制必杀充能加速！'
    },
    starlight_mist: {
      id: 'starlight_mist', icon: '🌠', name: '星屑流光夜',
      short: '每回合必杀+1 · 双方暴击率+15%',
      banner: '金色流星划破幽巷夜空：每回合结束自动 +1 必杀能量，双方暴击率 +15%！'
    }
  };
  var ENV_IDS = ['sakura_wind', 'crimson_fog', 'thunder_rain', 'blood_moon', 'starlight_mist'];
  function envById(id) {
    return (id && ENVS[id]) ? ENVS[id] : ENVS.sakura_wind;
  }
  function rollNextEnv(prevId, rndFn) {
    var pool = [], i;
    for (i = 0; i < ENV_IDS.length; i++) if (ENV_IDS[i] !== prevId) pool.push(ENV_IDS[i]);
    var pick = pool[Math.floor(rndFn() * pool.length) % pool.length] || ENV_IDS[0];
    var dur = rndFn() < 0.55 ? 2 : 1; // 动态持续 1~2 层即变天
    return { id: pick, dur: dur };
  }
  function envOfRun(run) {
    return envById(run && run.envId);
  }

  // ==================== 7 大妖怪图鉴 ====================
  var MONSTERS = {
    mob_fox:    { id: 'mob_fox',    kind: 'fight', name: '提灯影妖',     img: 'assets/tycoon/foe_mob.png',    hpMul: 1.00, atkMul: 1.00, defMul: 0.90, armor: 2, intents: [1, 1, 0, 2], tag: '敏捷潜行 · 偏迷雾设伏' },
    mob_tanuki: { id: 'mob_tanuki', kind: 'fight', name: '铜锣狸侍',     img: 'assets/tycoon/foe_tanuki.png', hpMul: 1.22, atkMul: 0.96, defMul: 1.50, armor: 3, intents: [0, 0, 1, 0], tag: '重甲铁壁 · 偏蓄力猛击' },
    mob_kappa:  { id: 'mob_kappa',  kind: 'fight', name: '幽水河童术师', img: 'assets/tycoon/foe_kappa.png',  hpMul: 0.96, atkMul: 1.12, defMul: 0.95, armor: 2, intents: [2, 2, 0, 1], tag: '妖术法球 · 偏妖术咏唱' },
    mob_tengu:  { id: 'mob_tengu',  kind: 'fight', name: '绯羽鸦天狗',   img: 'assets/tycoon/foe_tengu.png',  hpMul: 0.90, atkMul: 1.24, defMul: 0.85, armor: 2, intents: [1, 0, 1, 2], tag: '双扇高速 · 高攻连击' },
    elite_blade:{ id: 'elite_blade',kind: 'elite', name: '赤瞳剑姬',     img: 'assets/tycoon/foe_elite.png',  hpMul: 1.52, atkMul: 1.22, defMul: 1.28, armor: 3, intents: [0, 1, 2, 0], tag: '中继精英 · 斩击大师' },
    elite_oni:  { id: 'elite_oni',  kind: 'elite', name: '雷鼓酒吞鬼将', img: 'assets/tycoon/foe_oni.png',    hpMul: 1.72, atkMul: 1.30, defMul: 1.52, armor: 4, intents: [0, 0, 2, 1], tag: '守关精英 · 雷霆重锤' },
    boss_fox:   { id: 'boss_fox',   kind: 'boss',  name: '绯月狐仙',     img: 'assets/tycoon/foe_boss.png',   hpMul: 1.72, atkMul: 1.30, defMul: 1.38, armor: 4, intents: [2, 0, 1, 2], tag: '双阶段首领 · 绯月真身' }
  };
  var NORMAL_MON_IDS = ['mob_fox', 'mob_tanuki', 'mob_kappa', 'mob_tengu'];

  function monOfNode(node) {
    if (node && node.monId && MONSTERS[node.monId]) return MONSTERS[node.monId];
    if (node && node.kind === 'boss') return MONSTERS.boss_fox;
    if (node && node.kind === 'elite') return MONSTERS.elite_blade;
    return MONSTERS.mob_fox;
  }

  var INTENTS = [
    { id: 'smash',  icon: '💢', name: '蓄力猛击', counter: 'guard', atkMul: 1.55, hint: '敌方蓄力重击（1.55×伤）！用「🛡️ 护阵反击」可减伤85%并弹反高额反伤！', hardHint: '敌方架起高额猛击姿态（未防御将被破甲 55%）。' },
    { id: 'ambush', icon: '🌫️', name: '迷雾设伏', counter: 'rush',  atkMul: 1.15, hint: '敌方隐入迷雾（闪避非突袭）！用「⚡ 破阵突袭」可破雾必暴击并破甲！', hardHint: '敌方遁入迷雾，非突袭类招式伤害大幅削减。' },
    { id: 'hex',    icon: '🔮', name: '妖术咏唱', counter: 'feint', atkMul: 1.28, hint: '敌方正在咏唱穿甲妖术！用「🍀 灵巧打断」可直接眩晕敌人使其本回合无法攻击！', hardHint: '敌方咏唱穿甲妖术（命中将吸取 1 格必杀能量并消减连击）。' },
    { id: 'charge', icon: '🔥', name: '妖力聚变', counter: 'rush',  atkMul: 0.0,  hint: '敌方正在蓄能聚变！', hardHint: '本回合不攻击并展开聚变护盾——击碎护盾可强行眩晕并触发 2 回合【破防虚弱】，否则下回合释放☠️灭世灾厄！' },
    { id: 'nuke',   icon: '☠️', name: '灭世灾厄', counter: 'guard', atkMul: 2.85, hint: '敌方释放灭世灾厄！', hardHint: '聚变完成！将释放 2.85× 贯穿灾厄（穿透普通防御 70%），需以超频护阵硬抗或必杀压制！' }
  ];

  var KIND = {
    fight: { icon: '🏮', name: '幽巷妖灵', desc: '多回合攻防交锋' },
    elite: { icon: '⚔️', name: '精英强敌', desc: '高额名声与祝福' },
    boss:  { icon: '👑', name: '绯月狐仙', desc: '双阶段幽巷之主 · 击败必得奇物盲盒 + 95s 金币 + 返还提灯！' },
    treasure: { icon: '🎁', name: '遗落宝箱', desc: '白得名声与必杀充能' },
    shop:  { icon: '🍜', name: '夜市热汤摊', desc: '用名声回复生命' },
    event: { icon: '🦊', name: '幽巷奇遇', desc: '随机事件，二选一' }
  };

  // ==================== 守卫与小工具 ====================
  function ts() { return w.TycoonStage || null; }
  function td() { return w.TycoonData || null; }
  function S0() { return (w.Tycoon && w.Tycoon.state) ? w.Tycoon.state() : null; }
  function sfx(kind, tier) {
    try { if (w.GameSound && w.GameSound.sfx) w.GameSound.sfx(kind, tier); } catch (e) { /* 静默 */ }
  }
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

  // ==================== 存档与 5 提灯体力自动回复 ====================
  function diffCfgOf(diff) {
    return (diff === 'hard') ? CFG.diff.hard : CFG.diff.normal;
  }
  function isHardUnlocked(d) {
    return !!(d && (Math.floor(num(d.clears, 0)) >= 1 || Math.floor(num(d.best, 0)) >= CFG.floors || Math.floor(num(d.hardClears, 0)) >= 1));
  }
  function freshDive() {
    return {
      best: 0, runs: 0, clears: 0, hardBest: 0, hardClears: 0, diff: 'normal', badge: 0,
      lanterns: CFG.lanternMax, nextLanternAt: Date.now() + CFG.lanternRegenMs, lanternCapVer: 2,
      perks: { street: 0, hp: 0, power: 0, def: 0, luck: 0, gold: 0 },
      bossBags: 0, run: null
    };
  }
  function syncLanterns(d) {
    var now = Date.now();
    var maxL = CFG.lanternMax;
    var cur = clampInt(num(d.lanterns, maxL), 0, maxL);
    var nextAt = num(d.nextLanternAt, 0);
    if (cur >= maxL) {
      d.lanterns = maxL;
      d.nextLanternAt = now + CFG.lanternRegenMs;
      return;
    }
    if (!(nextAt > 0)) {
      d.lanterns = cur;
      d.nextLanternAt = now + CFG.lanternRegenMs;
      return;
    }
    if (now >= nextAt) {
      var add = 1 + Math.floor((now - nextAt) / CFG.lanternRegenMs);
      cur = Math.min(maxL, cur + add);
      d.lanterns = cur;
      d.nextLanternAt = cur >= maxL ? (now + CFG.lanternRegenMs) : (nextAt + add * CFG.lanternRegenMs);
    } else {
      d.lanterns = cur;
    }
  }
  function lanternTimerStr(d) {
    syncLanterns(d);
    if (d.lanterns >= CFG.lanternMax) return '🌙 提灯 ' + d.lanterns + '/' + CFG.lanternMax + '（已满）';
    var left = Math.max(1, Math.ceil((d.nextLanternAt - Date.now()) / 1000));
    return '🌙 提灯 ' + d.lanterns + '/' + CFG.lanternMax + '（' + Math.floor(left / 60) + '分' + (left % 60) + '秒+1）';
  }
  function normDive(d) {
    if (!d || typeof d !== 'object') d = freshDive();
    d.best = Math.max(0, Math.floor(num(d.best, 0)));
    d.runs = Math.max(0, Math.floor(num(d.runs, 0)));
    d.clears = Math.max(0, Math.floor(num(d.clears, 0)));
    d.hardBest = Math.max(0, Math.floor(num(d.hardBest, 0)));
    d.hardClears = Math.max(0, Math.floor(num(d.hardClears, 0)));
    d.diff = (d.diff === 'hard' && isHardUnlocked(d)) ? 'hard' : 'normal';
    d.badge = Math.max(0, Math.floor(num(d.badge, 0)));
    d.bossBags = Math.max(0, Math.floor(num(d.bossBags, 0)));
    if (typeof d.lanterns !== 'number' || !isFinite(d.lanterns)) d.lanterns = CFG.lanternMax;
    // 老存档从 3 盏上限无缝升级至 5 盏时赠送 +2 盏差额体验
    if (!d.lanternCapVer || d.lanternCapVer < 2) {
      d.lanterns = Math.min(CFG.lanternMax, d.lanterns + 2);
      d.lanternCapVer = 2;
    }
    if (typeof d.nextLanternAt !== 'number' || !isFinite(d.nextLanternAt)) d.nextLanternAt = Date.now() + CFG.lanternRegenMs;
    syncLanterns(d);
    var pk = (d.perks && typeof d.perks === 'object') ? d.perks : {};
    var maxLv = CFG.perkCosts.length;
    d.perks = {
      street: clampInt(num(pk.street, 0), 0, maxLv),
      hp: clampInt(num(pk.hp, 0), 0, maxLv),
      power: clampInt(num(pk.power, 0), 0, maxLv),
      def: clampInt(num(pk.def, 0), 0, maxLv),
      luck: clampInt(num(pk.luck, 0), 0, maxLv),
      gold: clampInt(num(pk.gold, 0), 0, maxLv)
    };
    d.run = normRun(d.run);
    return d;
  }
  function calcFoeStats(floor, mon, envId, diff) {
    var env = envById(envId);
    var dc = diffCfgOf(diff);
    var baseHp = (CFG.foeHpBase + (floor - 1) * CFG.foeHpPerFl) * Math.pow(CFG.foeHpGrow, floor - 1);
    var baseAtk = CFG.foeAtkBase + (floor - 1) * CFG.foeAtkPerFl;
    var baseDef = CFG.foeDefBase + (floor - 1) * CFG.foeDefPerFl;
    var envAtkMul = env.id === 'crimson_fog' ? 1.12 : (env.id === 'blood_moon' ? 1.15 : 1.0);
    var envDefMul = env.id === 'blood_moon' ? 1.15 : 1.0;
    return {
      hpMax: Math.max(40, Math.round(baseHp * (mon.hpMul || 1) * dc.hpMul)),
      atk: Math.max(8, Math.round(baseAtk * (mon.atkMul || 1) * envAtkMul * dc.atkMul)),
      def: Math.max(2, Math.round(baseDef * (mon.defMul || 1) * envDefMul * dc.defMul))
    };
  }
  function normRun(r) {
    if (!r || typeof r !== 'object') return null;
    var floor = Math.floor(num(r.floor, 1));
    if (!(floor >= 1 && floor <= CFG.floors)) return null;
    var seed = (Math.floor(num(r.seed, 1)) || 1);
    var diff = r.diff === 'hard' ? 'hard' : 'normal';
    var envId = (r.envId && ENVS[r.envId]) ? r.envId : ENV_IDS[(seed + floor) % ENV_IDS.length];
    var envLeft = clampInt(num(r.envLeft, 1), 1, 3);
    var nodes = [], i;
    if (r.nodes && r.nodes.length) {
      for (i = 0; i < r.nodes.length; i++) {
        var n = r.nodes[i];
        if (!n || typeof n !== 'object') continue;
        var k = String(n.kind || 'fight');
        if (!KIND[k]) k = 'fight';
        var monId = (n.monId && MONSTERS[n.monId]) ? n.monId : (k === 'boss' ? 'boss_fox' : k === 'elite' ? (floor >= 9 ? 'elite_oni' : 'elite_blade') : NORMAL_MON_IDS[(floor + i) % NORMAL_MON_IDS.length]);
        var mon = MONSTERS[monId];
        var fs = calcFoeStats(floor, mon, envId, diff);
        var hpM = Math.max(20, Math.round(num(n.hpMax, fs.hpMax)));
        var hpC = clampInt(num(n.hp, hpM), 0, hpM);
        if (hpC <= 0 && !n.done) hpC = hpM;
        nodes.push({
          id: String(n.id || ('f' + floor + '_' + i)), kind: k, done: !!n.done,
          monId: monId,
          hp: hpC, hpMax: hpM,
          atk: Math.max(6, Math.round(num(n.atk, fs.atk))),
          def: Math.max(1, Math.round(num(n.def, fs.def))),
          renown: Math.max(0, Math.round(num(n.renown, floor * CFG.renownPerFloorMul * diffCfgOf(diff).renownMul))),
          ev: Math.max(0, Math.floor(num(n.ev, 0))),
          intent: clampInt(num(n.intent, (floor + i) % 3), 0, INTENTS.length - 1),
          turn: Math.max(1, Math.floor(num(n.turn, 1))),
          bossPhase: k === 'boss' ? clampInt(num(n.bossPhase, 1), 1, 2) : 1,
          bossTurn: Math.max(0, Math.floor(num(n.bossTurn, 0))),
          lastStun: !!n.lastStun,
          armorMax: Math.max(0, Math.floor(num(n.armorMax, diff === 'hard' ? (mon.armor || 2) : 0))),
          armor: Math.max(0, Math.floor(num(n.armor, diff === 'hard' ? (mon.armor || 2) : 0))),
          exposed: Math.max(0, Math.floor(num(n.exposed, 0))),
          chargeShield: Math.max(0, Math.round(num(n.chargeShield, 0))),
          sp: clampInt(num(n.sp, 2), 0, 4),
          lastMove: String(n.lastMove || ''),
          thorns: Math.max(0, Math.floor(num(n.thorns, 0))),
          lastLog: String(n.lastLog || '')
        });
      }
    }
    if (!nodes.length) nodes = genNodesFor(seed, floor, envId, diff);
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
      power: Math.max(4, Math.round(num(r.power, CFG.powerBase))),
      def: Math.max(1, Math.round(num(r.def, CFG.defBase))),
      luck: Math.max(1, Math.round(num(r.luck, CFG.luckBase))),
      shield: Math.max(0, Math.round(num(r.shield, 0))),
      renown: Math.max(0, Math.round(num(r.renown, 0))),
      combo: Math.max(0, Math.round(num(r.combo, 0))),
      party: party, nodes: nodes, pick: pick, log: log,
      startedAt: num(r.startedAt, Date.now()), phase: phase, cur: cur,
      winPwr: Math.max(0, num(r.winPwr, 0)),
      ult: clampInt(num(r.ult, 1), 0, 3),
      bonds: (r.bonds && typeof r.bonds === 'object') ? r.bonds : {},
      envId: envId, envLeft: envLeft, diff: diff
    };
  }
  function ensurePlay() {
    var s = S0();
    if (!s) return null;
    var p = s.play;
    if (!p || typeof p !== 'object' || p.ver !== PLAY_VER || !p.dive || typeof p.dive !== 'object') {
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

  // ==================== 标尺（已购商铺的无加成稳态秒产） ====================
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

  // ==================== 同伴卡读取 ====================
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

  // ==================== 编队与 16 条羁绊汇总 ====================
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
    var def = CFG.defBase + Math.max(0, num(perks.def, 0)) * PG.def;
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
      def += Math.round((CFG.cardDefW[r] || CFG.cardDefW.R) * sm);
      luck += Math.round((CFG.cardLuckW[r] || CFG.cardLuckW.R) * sm);
    }
    var bonds = evalPartyBonds(cards);
    var bm = bonds.map;
    if (bm.camp_frontier) power += 8;
    if (bm.camp_orient) { def += 4; hpMax += 24; }
    if (bm.camp_open) power += 6;
    if (bm.camp_art) luck += 8;
    if (bm.camp_realm) def += 3;
    if (bm.same_fam) { power += 7; def += 2; }
    if (bm.tri_fam) luck += 6;
    if (bm.sage_duo) def += 3;
    if (bm.cinema_symphony) luck += 5;
    if (bm.compute_core) power += 7;
    if (bm.star_ace) hpMax += 28;
    if (bm.double_ur) { power += 12; hpMax += 36; }
    if (bm.full_star) {
      hpMax = Math.round(hpMax * 1.12);
      power = Math.round(power * 1.12);
      def = Math.round(def * 1.12);
      luck = Math.round(luck * 1.12);
    }
    return { hpMax: Math.max(1, Math.round(hpMax)), power: Math.round(power), def: Math.round(def), luck: Math.round(luck), cards: cards, bonds: bonds };
  }

  // 计算将某角色放入 pickerSlot 后能「新增激活」的羁绊列表（用于选人页智能高亮！）
  function previewAddedBonds(slot, candKey) {
    var baseCards = [], nextCards = [], i;
    for (i = 0; i < 3; i++) {
      if (i === slot) continue;
      var bc = partySel[i] ? getCard(partySel[i]) : null;
      if (bc) { baseCards.push(bc); nextCards.push(bc); }
    }
    var cc = getCard(candKey);
    if (cc) nextCards.push(cc);
    var b0 = evalPartyBonds(baseCards).map;
    var b1 = evalPartyBonds(nextCards).active;
    var added = [];
    for (i = 0; i < b1.length; i++) if (!b0[b1[i].id]) added.push(b1[i]);
    return added;
  }

  // ==================== 楼层节点生成 ====================
  function pickMonsterIntent(mon, rnd) {
    var arr = (mon && mon.intents && mon.intents.length) ? mon.intents : [0, 1, 2];
    return arr[Math.floor(rnd() * arr.length) % arr.length];
  }
  function mkCombatNode(id, kind, floor, monId, renown, rnd, envId, diff) {
    var mon = MONSTERS[monId] || MONSTERS.mob_fox;
    var fs = calcFoeStats(floor, mon, envId, diff);
    var arm = diff === 'hard' ? (mon.armor || 2) : 0;
    return {
      id: id, kind: kind, done: false, monId: mon.id,
      hp: fs.hpMax, hpMax: fs.hpMax, atk: fs.atk, def: fs.def,
      renown: Math.max(2, Math.round(renown * diffCfgOf(diff).renownMul)),
      ev: 0, intent: pickMonsterIntent(mon, rnd), turn: 1,
      bossPhase: 1, bossTurn: 0, lastStun: false,
      armorMax: arm, armor: arm, exposed: 0, chargeShield: 0,
      sp: 2, lastMove: '', thorns: 0, lastLog: ''
    };
  }
  function genNodesFor(seed, floor, envId, diff) {
    var rnd = mkRand(((seed >>> 0) ^ Math.imul(floor, 2654435761)) >>> 0);
    var base = floor * CFG.renownPerFloorMul;
    var nodes = [], i;
    if (floor >= CFG.floors) {
      nodes.push(mkCombatNode('f' + floor + '_0', 'boss', floor, 'boss_fox', base * CFG.bossRewardMul, rnd, envId, diff));
      return nodes;
    }
    if (floor === 5 || floor === 11) {
      var eId = floor === 5 ? 'elite_blade' : 'elite_oni';
      nodes.push(mkCombatNode('f' + floor + '_0', 'elite', floor, eId, base * 1.65, rnd, envId, diff));
      nodes.push({ id: 'f' + floor + '_1', kind: 'shop', done: false, monId: 'mob_fox', hp: 1, hpMax: 1, atk: 0, def: 0, renown: 0, ev: 0, intent: 0, turn: 1, bossPhase: 1, bossTurn: 0, lastStun: false, lastLog: '' });
      nodes.push({ id: 'f' + floor + '_2', kind: 'event', done: false, monId: 'mob_fox', hp: 1, hpMax: 1, atk: 0, def: 0, renown: 0, ev: Math.floor(rnd() * CFG.events.length), intent: 0, turn: 1, bossPhase: 1, bossTurn: 0, lastStun: false, lastLog: '' });
      return nodes;
    }
    var m0 = NORMAL_MON_IDS[Math.floor(rnd() * NORMAL_MON_IDS.length) % NORMAL_MON_IDS.length];
    nodes.push(mkCombatNode('f' + floor + '_0', 'fight', floor, m0, base, rnd, envId, diff));
    var pool = ['fight', 'fight', 'fight', 'fight', 'fight', 'fight', 'fight',
      'elite', 'elite', 'treasure', 'treasure', 'shop', 'shop', 'shop', 'event', 'event', 'event'];
    for (i = 1; i < CFG.nodesPerFloor; i++) {
      var kind = pool[Math.floor(rnd() * pool.length)] || 'fight';
      if (kind === 'elite' && floor < 3) kind = 'fight';
      if (kind === 'fight') {
        var mId = NORMAL_MON_IDS[(NORMAL_MON_IDS.indexOf(m0) + i + Math.floor(rnd() * 3)) % NORMAL_MON_IDS.length];
        nodes.push(mkCombatNode('f' + floor + '_' + i, 'fight', floor, mId, base, rnd, envId, diff));
      } else if (kind === 'elite') {
        var elId = floor >= 8 ? 'elite_oni' : 'elite_blade';
        nodes.push(mkCombatNode('f' + floor + '_' + i, 'elite', floor, elId, base * 1.5, rnd, envId, diff));
      } else if (kind === 'treasure') {
        nodes.push({ id: 'f' + floor + '_' + i, kind: 'treasure', done: false, monId: 'mob_fox', hp: 1, hpMax: 1, atk: 0, def: 0, renown: Math.round(CFG.treasureRenown * diffCfgOf(diff).renownMul), ev: 0, intent: 0, turn: 1, bossPhase: 1, bossTurn: 0, lastStun: false, lastLog: '' });
      } else if (kind === 'shop') {
        nodes.push({ id: 'f' + floor + '_' + i, kind: 'shop', done: false, monId: 'mob_fox', hp: 1, hpMax: 1, atk: 0, def: 0, renown: 0, ev: 0, intent: 0, turn: 1, bossPhase: 1, bossTurn: 0, lastStun: false, lastLog: '' });
      } else {
        nodes.push({ id: 'f' + floor + '_' + i, kind: 'event', done: false, monId: 'mob_fox', hp: 1, hpMax: 1, atk: 0, def: 0, renown: 0, ev: Math.floor(rnd() * CFG.events.length), intent: 0, turn: 1, bossPhase: 1, bossTurn: 0, lastStun: false, lastLog: '' });
      }
    }
    return nodes;
  }

  // ==================== 强化 / 事件效果 ====================
  function applyEffect(run, e) {
    if (!e) return;
    var t = String(e.t || ''), v = num(e.v, 0);
    if (t === 'power') run.power = Math.max(1, Math.round(run.power + v));
    else if (t === 'def') run.def = Math.max(1, Math.round(run.def + v));
    else if (t === 'hp') { run.hpMax = Math.max(1, Math.round(run.hpMax + v)); run.hp = Math.min(run.hpMax, Math.round(run.hp + v)); }
    else if (t === 'luck') run.luck = Math.max(1, Math.round(run.luck + v));
    else if (t === 'combo') run.combo = Math.min(CFG.comboCap, Math.max(0, Math.round(run.combo + v)));
    else if (t === 'heal') run.hp = Math.min(run.hpMax, Math.round(run.hp + Math.round(run.hpMax * v)));
    else if (t === 'renown') run.renown = Math.max(0, Math.round(run.renown + v));
    else if (t === 'ult') run.ult = Math.min(3, Math.max(0, Math.round((run.ult || 0) + v)));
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

  // ==================== 环境切换提醒横幅 ====================
  function triggerEnvBanner(env, titlePrefix) {
    if (!opened || !layer || !env) return;
    var old = doc.getElementById('p2EnvBanner');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var el = doc.createElement('div');
    el.id = 'p2EnvBanner';
    el.className = 'p2-env-banner';
    el.innerHTML = '<b>' + esc(titlePrefix || '⚠️ 动态天气切换') + ' · ' + env.icon + ' ' + esc(env.name) + '</b><span>' + esc(env.banner) + '</span>';
    layer.appendChild(el);
    sfx('flip', 2);
    w.setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 2350);
  }

  // ==================== 局生命周期 ====================
  function startRun(party, seed, diffOverride) {
    var d = ensurePlay();
    if (!d) return null;
    syncLanterns(d);
    var runDiff = (diffOverride === 'hard' || (!diffOverride && d.diff === 'hard')) ? 'hard' : 'normal';
    if (runDiff === 'hard' && !isHardUnlocked(d)) {
      note('🔒 请先通关「普通模式」第 12 层首领以解锁困难模式！', 0);
      sfx('impact', 0);
      return null;
    }
    if (d.lanterns <= 0) {
      note('🌙 夜巡提灯已用尽！' + lanternTimerStr(d), 0);
      sfx('impact', 0);
      return null;
    }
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
    var wasFull = d.lanterns >= CFG.lanternMax;
    d.lanterns = Math.max(0, d.lanterns - 1);
    if (wasFull) d.nextLanternAt = Date.now() + CFG.lanternRegenMs;

    var st = partyStats(keys);
    var sd = Math.floor(num(seed, 0));
    if (!(sd > 0)) sd = ((Math.floor(Math.random() * 0x7fffffff) ^ (Date.now() & 0xffffffff)) >>> 0) || 1;
    var initRnd = mkRand((sd ^ 0x517cc1b7) >>> 0);
    var initEnvRoll = rollNextEnv('', initRnd);
    var env1 = envById(initEnvRoll.id);
    var bm = (st.bonds && st.bonds.map) ? st.bonds.map : {};
    var run = {
      seed: sd, rng: (sd ^ 0x9e3779b9) >>> 0, diff: runDiff,
      floor: 1, hp: st.hpMax, hpMax: st.hpMax,
      power: st.power, def: st.def, luck: st.luck, shield: 0,
      renown: 0, combo: bm.wild_stars ? 1 : 0, party: keys,
      nodes: genNodesFor(sd, 1, env1.id, runDiff), pick: null,
      log: [(runDiff === 'hard' ? '🔥 困难夜巡【深渊绯月】' : '🌙 普通夜巡') + '开始 · 第 1 层（天象：' + env1.name + '）。'], startedAt: Date.now(), phase: 'map', cur: null,
      winPwr: 0,
      ult: bm.star_ace ? 2 : 1,
      bonds: bm,
      envId: env1.id, envLeft: initEnvRoll.dur
    };
    d.run = run;
    d.runs = Math.floor(num(d.runs, 0)) + 1;
    savePlay();
    lastResult = null; titleMode = false; pickerSlot = null; bondCodexMode = false; seg = 'dive';
    if (opened) {
      render();
      triggerEnvBanner(env1, runDiff === 'hard' ? '🔥 深渊绯月启程天象' : '🌙 夜巡启程天象');
    }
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
    run.shield = 0;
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
    overclockOn = false;
    savePlay(); render();
    return true;
  }

  // ==================== 真实多回合攻防结算（整合 16 条羁绊 + 5 大动态环境 + 战中突发变天） ====================
  function act(kind, opts) {
    var deferRender = !!(opts && opts.deferRender);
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
        node.done = true; run.phase = 'map'; run.cur = null; run.shield = 0;
        run.log.push('第' + run.floor + '层 · 绕路避战（跳过本层强化）');
        if (run.log.length > 40) run.log.splice(0, run.log.length - 40);
        note('🚶 绕路离开，跳过本层强化', 0);
        sfx('nav', 0);
        advanceFloor(run);
        savePlay(); if (!deferRender) render();
        return { ok: true, act: 'skip', skipped: true, floor: run.floor };
      }

      if (k === 'hard') k = 'rush';
      if (k === 'smart') k = 'feint';
      if (k !== 'rush' && k !== 'guard' && k !== 'feint' && k !== 'ult') return null;
      if (k === 'ult' && (run.ult || 0) < 3) {
        note('合体必杀能量不足（需 3/3 格）', 0);
        return { ok: false, reason: 'no-ult' };
      }

      var env = envOfRun(run);
      var isHard = run.diff === 'hard';
      var mon = monOfNode(node);
      var intent = INTENTS[clampInt(num(node.intent, 0), 0, INTENTS.length - 1)] || INTENTS[0];
      var bonds = run.bonds || {};
      var turnNum = node.turn || 1;
      var envDmgMul = env.id === 'thunder_rain' ? 1.15 : 1.0;
      var openPierce = bonds.camp_open ? 0.80 : 1.0;
      var critRate = clamp(0.08, 0.78, 0.08 + run.luck * 0.008 +
        (env.id === 'thunder_rain' ? 0.12 : 0) +
        (env.id === 'starlight_mist' ? 0.15 : 0) +
        (bonds.camp_frontier ? 0.10 : 0) +
        (k === 'feint' ? 0.15 : 0));

      // 困难模式专属战术资源：💠 灵力超频(SP 0..4) + ⚠️ 连招疲态 + 🛡️ 坚韧妖甲/💥 破防虚弱 + 🔥 聚变护盾
      var useOc = isHard && k !== 'ult' && !!(opts && opts.overclock) && (node.sp || 0) >= 1;
      if (isHard) {
        if (useOc) node.sp = Math.max(0, (node.sp || 0) - 1);
        else if (k !== 'ult') node.sp = Math.min(4, (node.sp || 0) + 1);
      }
      var fatigued = isHard && k !== 'ult' && !useOc && (node.lastMove === k);
      var fatMul = fatigued ? 0.45 : 1.0;
      var isCounter = (k !== 'ult') && (intent.counter === k) && !fatigued;
      var armorDmgMul = isHard ? ((node.exposed || 0) > 0 ? 1.75 : ((node.armor || 0) > 0 ? 0.52 : 1.0)) : 1.0;

      var pDmg = 0, isCrit = false, enemyStunned = false, shieldAdd = 0, healAmt = 0, armorBreak = 0;
      var ultTags = [], moveLabel = '', counterNote = '';
      var guardMitigate = 0;

      if (k === 'ult') {
        run.ult = 0;
        moveLabel = '🌸 看板娘合体必杀';
        var uFxMap = {}, ui2, pList = run.party || [];
        for (ui2 = 0; ui2 < pList.length; ui2++) {
          var uc = getCard(pList[ui2]);
          if (!uc) continue;
          var sp = ultSpecOf(uc);
          if (!uFxMap[sp.fx]) { uFxMap[sp.fx] = 1; ultTags.push(sp.tag); }
        }
        var ultBondMul = 1 + (bonds.cinema_symphony ? 0.20 : 0) + (bonds.double_ur ? 0.15 : 0);
        pDmg = Math.max(24, Math.round((run.power * (isHard ? 2.95 : 2.75) + run.luck * (isHard ? 0.85 : 0.75)) * ultBondMul * (1 + run.combo * 0.06) * envDmgMul * armorDmgMul));
        armorBreak = isHard ? 2 : 0;
        isCrit = true;
        if (uFxMap.energy) run.ult = Math.min(3, run.ult + 1);
        if (uFxMap.heal) {
          healAmt = Math.round(run.hpMax * 0.22);
          run.hp = Math.min(run.hpMax, run.hp + healAmt);
        }
        if (uFxMap.power) { run.power += 3; run.def += 1; }
        if (uFxMap.renown) node._ultRenownBonus = 1;
        run.combo = Math.min(CFG.comboCap, run.combo + 1);
        if (isHard && node.kind === 'boss' && (node.bossPhase || 1) === 2 && node.lastStun) {
          guardMitigate = 0.55;
          counterNote = '首领霸体抗连晕（减伤55%）' + (ultTags.length ? (' · ' + ultTags.join(' ')) : '');
        } else {
          enemyStunned = true;
          counterNote = '压制破甲' + (ultTags.length ? (' · ' + ultTags.join(' ')) : '');
        }
      } else if (k === 'rush') {
        moveLabel = useOc ? '⚡ 破阵突袭·超频' : '⚡ 破阵突袭';
        var effDefR = (isCounter || useOc ? (node.def * 0.40) : (node.def * (isHard ? 0.80 : 0.72))) * openPierce;
        var multR = ((isCounter ? ((isHard ? 1.62 : 1.55) + (env.id === 'crimson_fog' ? 0.20 : 0) + (bonds.tri_fam ? 0.12 : 0)) : (isHard ? 1.18 : 1.24)) + (bonds.wild_stars ? 0.18 : 0)) * (useOc ? 1.50 : 1.0) * fatMul;
        var rawR = run.power * multR * (1 + run.combo * (0.05 + (bonds.same_fam ? 0.04 : 0))) - effDefR;
        isCrit = useOc || isCounter || (runRand(run) < critRate);
        if (isCrit) rawR *= (useOc ? 1.30 : (!isCounter ? 1.32 : (isHard ? 1.18 : 1.0)));
        var vsCharge = (isHard && (node.chargeShield || 0) > 0) ? (useOc ? 1.85 : 0.90) : armorDmgMul;
        pDmg = Math.max(6, Math.round(rawR * envDmgMul * vsCharge));
        armorBreak = isHard ? (useOc ? 2 : (isCounter ? 1 : 0)) : 0;
        run.combo = Math.min(CFG.comboCap, run.combo + 1);
        run.ult = Math.min(3, (run.ult || 0) + (fatigued ? 0 : (isHard ? (useOc ? 2 : 1) : (isCounter ? (env.id === 'blood_moon' ? 3 : 2) : 1))));
        if (fatigued) counterNote = '⚠️ 连招疲态(威力骤减)';
        else if (useOc) counterNote = '⚡超频破甲(-2妖甲)!';
        else if (isCounter) counterNote = '破雾暴击！';
      } else if (k === 'guard') {
        moveLabel = useOc ? '🛡️ 护阵反击·超频' : '🛡️ 护阵反击';
        var shMul = (1 + (bonds.camp_orient ? 0.18 : 0) + (bonds.idol_trio ? 0.15 : 0)) * (useOc ? 2.0 : 1.0) * fatMul;
        var shBase = Math.round((run.def * (isHard ? 1.55 : 1.45) + run.hpMax * 0.15) * shMul);
        shieldAdd = (isCounter || useOc) ? Math.round(shBase * 1.35) : shBase;
        run.shield = Math.max(run.shield || 0, shieldAdd);
        guardMitigate = useOc ? 0.90 : (isHard && intent.id === 'nuke' ? 0.30 : (isCounter ? (isHard ? 0.78 : 0.85) : (isHard ? 0.35 : 0.45)));
        if (useOc) {
          var ocHeal = Math.max(4, Math.round(run.hpMax * 0.12));
          run.hp = Math.min(run.hpMax, run.hp + ocHeal);
          healAmt += ocHeal;
          node.thorns = 2;
        }
        var multG = (isCounter ? ((isHard ? 1.40 : 1.35) + (bonds.tri_fam ? 0.12 : 0) + (bonds.compute_core ? 0.18 : 0)) : (isHard ? 0.72 : 0.78)) * (useOc ? 1.30 : 1.0) * fatMul;
        var rawG = (run.power * multG + run.def * 0.75) - node.def * 0.82 * openPierce;
        isCrit = runRand(run) < critRate;
        if (isCrit) rawG *= 1.28;
        pDmg = Math.max(5, Math.round(rawG * envDmgMul * armorDmgMul));
        armorBreak = isHard ? ((useOc || isCounter) ? 1 : 0) : 0;
        run.ult = Math.min(3, (run.ult || 0) + (fatigued ? 0 : (isHard ? (useOc ? 2 : 1) : (isCounter ? (env.id === 'blood_moon' ? 3 : 2) : 1))));
        if (fatigued) counterNote = '⚠️ 连招疲态(防御削弱)';
        else if (useOc) counterNote = '🛡️超频壁垒(减伤90%+回血+反伤)!';
        else if (isCounter) counterNote = '完美弹反！';
      } else if (k === 'feint') {
        moveLabel = useOc ? '🍀 灵巧打断·超频' : '🍀 灵巧打断';
        var envF = (env.id === 'sakura_wind' ? 1.15 : 1.0) + (bonds.camp_art ? 0.20 : 0);
        var multF = (isCounter ? ((isHard ? 1.40 : 1.34) + (bonds.tri_fam ? 0.12 : 0)) : (isHard ? 0.88 : 0.92)) * (useOc ? 1.40 : 1.0) * fatMul;
        var rawF = (run.power * 0.85 + run.luck * 0.68) * multF * envF - node.def * 0.70 * openPierce;
        isCrit = runRand(run) < critRate;
        if (isCrit) rawF *= 1.32;
        if (intent.id === 'ambush') rawF *= (isHard ? 0.42 : 0.62);
        pDmg = Math.max(5, Math.round(rawF * envDmgMul * armorDmgMul));
        armorBreak = isHard ? (useOc ? 2 : (isCounter ? 1 : 0)) : 0;
        run.ult = Math.min(3, (run.ult || 0) + (fatigued ? 0 : (isHard ? (useOc ? 2 : 1) : (isCounter ? (env.id === 'blood_moon' ? 3 : 2) : 1))));
        if (fatigued) {
          counterNote = '⚠️ 连招疲态(打断失效)';
        } else if (useOc) {
          enemyStunned = true;
          counterNote = '🍀超频强控 · 穿透眩晕(-2妖甲)!';
        } else if (isCounter) {
          if (isHard && (node.armor || 0) > 0 && (node.kind === 'elite' || node.kind === 'boss')) {
            guardMitigate = 0.50;
            counterNote = '敌方妖甲护体 · 干扰减伤50%（超频/破甲后可眩晕）';
          } else {
            enemyStunned = true;
            counterNote = '打断咏唱 · 敌方眩晕！';
          }
        }
      }
      if (isHard && k !== 'ult') node.lastMove = k;

      if (isCounter && bonds.dual_mind) {
        var dmHeal = Math.max(2, Math.round(run.hpMax * 0.07));
        run.hp = Math.min(run.hpMax, run.hp + dmHeal);
        healAmt += dmHeal;
      }

      if (k === 'guard' && intent.id === 'ambush') pDmg = Math.max(4, Math.round(pDmg * (isHard ? 0.45 : 0.7)));

      // 优先消耗敌方聚变护盾（击碎直接反晕+破防虚弱2回合！）
      var chargeBroken = false, armorBrokenNow = false;
      if (isHard && (node.chargeShield || 0) > 0) {
        var hitC = Math.min(node.chargeShield, pDmg);
        node.chargeShield = Math.max(0, node.chargeShield - hitC);
        var ovDmg = pDmg - hitC;
        node.hp = Math.max(0, node.hp - ovDmg);
        if (node.chargeShield <= 0) {
          chargeBroken = true;
          enemyStunned = true;
          node.armor = 0;
          node.exposed = 2;
          counterNote = '💥 击碎聚变护盾！打断灭世大招并陷入2回合【破防虚弱】！';
        }
      } else {
        node.hp = Math.max(0, node.hp - pDmg);
      }
      if (isHard && !chargeBroken && (node.armor || 0) > 0 && armorBreak > 0) {
        node.armor = Math.max(0, node.armor - armorBreak);
        if (node.armor === 0) {
          node.exposed = 2;
          armorBrokenNow = true;
          counterNote = (counterNote ? (counterNote + ' · ') : '') + '💥 妖甲击破！2回合易伤+75%！';
        }
      }
      var foeHpAfter = node.hp;
      var phase2Triggered = false;
      var enemyDefeated = false;
      var enemyDmg = 0, blockedDmg = 0;

      // 首领双阶段觉醒检测（困难模式二阶段立刻开启🔥妖力聚变护盾+4层妖甲！）
      if (node.hp <= 0 && node.kind === 'boss' && (node.bossPhase || 1) === 1) {
        node.bossPhase = 2;
        node.bossTurn = 0;
        node.lastStun = false;
        node.hpMax = Math.round(node.hpMax * (isHard ? 1.20 : 1.12));
        node.hp = node.hpMax;
        node.atk = Math.round(node.atk * (isHard ? 1.18 : 1.16));
        if (isHard) {
          node.armorMax = 4; node.armor = 4; node.exposed = 0;
          node.intent = 3; // 立刻进入「🔥 妖力聚变」展开聚变护盾！
          node.chargeShield = Math.round(node.hpMax * 0.19);
        } else {
          node.intent = (node.intent + 1) % 3;
        }
        node.turn = turnNum + 1;
        phase2Triggered = true;
        foeHpAfter = node.hp;
        var p2Env = rollNextEnv(run.envId, function () { return runRand(run); });
        run.envId = p2Env.id; run.envLeft = 2;
        var p2EnvObj = envById(p2Env.id);
        node.lastLog = '第' + turnNum + '回合：' + moveLabel + '造成 ' + pDmg + ' 伤！👑 绯月狐仙觉醒【' + (isHard ? '深渊真身·聚变护盾展开' : '绯月真身') + '】，天象突变为 ' + p2EnvObj.icon + p2EnvObj.name + '！';
        run.shield = 0;
        savePlay();
        if (!deferRender) {
          note(isHard ? '🔥 深渊真身觉醒！聚变护盾已展开，速破护盾或开超频护阵！' : '👑 击破一阶段！绯月狐仙觉醒【绯月真身】！', 3);
          triggerEnvBanner(p2EnvObj, '👑 首领引动天象骤变');
          sfx('burst', 2);
          render();
        }
        return {
          ok: true, act: k, round: turnNum, playerDmg: pDmg, isCrit: isCrit, isCounter: isCounter,
          healAmt: healAmt, shieldAdd: shieldAdd, enemyStunned: true, enemyDmg: 0, blockedDmg: 0,
          enemyAlive: true, phase2Triggered: true, shiftedEnv: p2EnvObj, enemyDefeated: false, playerDefeated: false,
          foeHpAfter: foeHpAfter, foeHpMax: node.hpMax, allyHpAfter: run.hp,
          note: '👑 击破一阶段！绯月狐仙进入【' + (isHard ? '深渊真身' : '绯月真身') + '】！', logLine: node.lastLog, ultTags: ultTags
        };
      }

      if (node.hp <= 0) {
        enemyDefeated = true;
        node.done = true;
        run.shield = 0;
        var envRenMul = env.id === 'blood_moon' ? 1.30 : 1.0;
        var bondRenMul = bonds.sage_duo ? 1.20 : 1.0;
        var ultRenMul = node._ultRenownBonus ? 1.25 : 1.0;
        var comboStep = CFG.comboRewardStep + (bonds.same_fam ? 0.10 : 0);
        var gainW = Math.max(2, Math.round(node.renown * envRenMul * bondRenMul * ultRenMul * (1 + run.combo * comboStep)));
        run.renown += gainW;
        if (run.winPwr < CFG.powerGrowCap) {
          var pg = Math.min(CFG.winPowerGain, CFG.powerGrowCap - run.winPwr);
          run.power += pg; run.winPwr += pg;
        }
        if (env.id === 'sakura_wind') {
          var swHeal = Math.max(2, Math.round(run.hpMax * 0.04));
          run.hp = Math.min(run.hpMax, run.hp + swHeal);
          healAmt += swHeal;
        }
        var winMsg = (counterNote ? (counterNote + ' ') : '') + '击败' + mon.name + '！名声 +' + gainW;
        run.log.push('第' + run.floor + '层（' + turnNum + '回合）· ' + winMsg);
        if (run.log.length > 40) run.log.splice(0, run.log.length - 40);

        var clearRes = null;
        if (node.kind === 'boss') {
          clearRes = settleRun('clear', deferRender, run);
        } else {
          offerPick(run);
          savePlay();
        }
        if (!deferRender && node.kind !== 'boss') { note('✅ ' + winMsg, 2); sfx('claim', 2); render(); }
        return {
          ok: true, act: k, round: turnNum, playerDmg: pDmg, isCrit: isCrit, isCounter: isCounter,
          healAmt: healAmt, shieldAdd: shieldAdd, enemyStunned: enemyStunned, enemyDmg: 0, blockedDmg: 0,
          enemyAlive: false, phase2Triggered: false, enemyDefeated: true, playerDefeated: false,
          cleared: node.kind === 'boss', result: clearRes, gain: gainW,
          foeHpAfter: 0, foeHpMax: node.hpMax, allyHpAfter: run.hp,
          note: winMsg, logLine: '第' + turnNum + '回合：' + moveLabel + '打出 ' + pDmg + ' 伤害斩杀 ' + mon.name + '！', ultTags: ultTags
        };
      }

      // 敌方存活：进入敌方反击回合！（困难模式：聚变回合不攻、灭世灾厄破防、反伤壁垒反击、破防虚弱倒计时）
      var foeActionTxt = '';
      node.lastStun = !!enemyStunned;
      if (enemyStunned) {
        foeActionTxt = chargeBroken ? '聚变护盾粉碎！敌方陷入眩晕与2回合破防虚弱！' : (k === 'ult' ? '合体必杀压制，敌方本回合无法出手！' : '敌方行动被打断陷入眩晕，本回合跳过攻击！');
      } else if (intent.id === 'charge') {
        foeActionTxt = mon.name + '仍在聚能蓄势（剩余聚变护盾 ' + (node.chargeShield || 0) + '），下回合将释放☠️灭世灾厄！';
      } else {
        if (isHard && node.kind === 'boss' && (node.bossPhase || 1) === 2) node.bossTurn = (node.bossTurn || 0) + 1;
        var enrageMul = (isHard && node.kind === 'boss' && (node.bossPhase || 1) === 2) ? (1 + (node.bossTurn || 0) * 0.09) : 1.0;
        var defPierce = intent.id === 'nuke' ? 0.25
          : (intent.id === 'hex' ? (isHard ? 0.42 : 0.5)
            : (intent.id === 'ambush' ? (isHard ? 0.65 : 0.7)
              : (isHard && intent.id === 'smash' && !isCounter ? 0.45 : (isHard ? 0.88 : 1.0))));
        var foeCritMul = (env.id === 'starlight_mist' && runRand(run) < (isHard ? 0.18 : 0.15)) ? (isHard ? 1.28 : 1.25) : 1.0;
        var rawFoe = node.atk * intent.atkMul * envDmgMul * foeCritMul * enrageMul - run.def * defPierce;
        var preMit = Math.max(isHard ? 7 : 4, Math.round(rawFoe));
        var afterGuard = guardMitigate > 0 ? Math.max(isHard ? 2 : 1, Math.round(preMit * (1 - guardMitigate))) : preMit;
        var shUse = Math.min(run.shield || 0, afterGuard);
        blockedDmg = (preMit - afterGuard) + shUse;
        enemyDmg = Math.max(0, afterGuard - shUse);
        run.shield = Math.max(0, (run.shield || 0) - shUse);
        run.hp = Math.max(0, run.hp - enemyDmg);
        var thornNote = '';
        if (isHard && (node.thorns || 0) > 0) {
          var thDmg = Math.round(run.def * 1.7 + run.power * 0.45);
          node.hp = Math.max(1, node.hp - thDmg);
          foeHpAfter = node.hp;
          node.thorns -= 1;
          thornNote = '（壁垒反伤 ' + thDmg + '!）';
        }
        var drainNote = '';
        if (intent.id === 'hex' && enemyDmg > 0) {
          run.combo = Math.max(0, run.combo - 1);
          if (isHard && (run.ult || 0) > 0) { run.ult = Math.max(0, run.ult - 1); drainNote = '（吸取1格必杀!）'; }
        }
        foeActionTxt = mon.name + '发动' + intent.icon + intent.name + (blockedDmg > 0 ? ('，格挡 ' + blockedDmg + '，') : '，') + '造成 ' + enemyDmg + ' 伤害！' + drainNote + thornNote;
      }

      // 回合末被动：秘境星灵回血 + 星屑流光夜自动充能 + 破防虚弱倒计时
      if (run.hp > 0 && bonds.camp_realm) {
        var rmHeal = Math.max(2, Math.round(run.hpMax * 0.04));
        run.hp = Math.min(run.hpMax, run.hp + rmHeal);
        healAmt += rmHeal;
      }
      if (run.hp > 0 && env.id === 'starlight_mist') {
        run.ult = Math.min(3, (run.ult || 0) + 1);
      }
      if (isHard && !chargeBroken && !armorBrokenNow && (node.exposed || 0) > 0) {
        node.exposed -= 1;
        if (node.exposed === 0) node.armor = node.armorMax || 2;
      }

      // 动态战中变天：精英/首领战第 3 回合起有 30% 概率突发天气异变！
      var shiftedEnv = null;
      if (run.hp > 0 && (node.kind === 'elite' || node.kind === 'boss') && turnNum >= 2 && runRand(run) < 0.30) {
        var midRoll = rollNextEnv(run.envId, function () { return runRand(run); });
        run.envId = midRoll.id; run.envLeft = midRoll.dur;
        shiftedEnv = envById(midRoll.id);
        foeActionTxt += ' ⚠️ 战局骤变：天象切换为' + shiftedEnv.icon + shiftedEnv.name + '！';
      }

      node.turn = turnNum + 1;
      if (isHard && intent.id === 'charge' && (node.chargeShield || 0) > 0) {
        node.chargeShield = 0;
        node.intent = 4; // 聚变完成 → 下回合释放 ☠️ 灭世灾厄！
      } else if (isHard && (node.kind === 'elite' || node.kind === 'boss') && turnNum % 3 === 0 && (node.exposed || 0) === 0) {
        node.intent = 3; // 精英/首领每 3 回合进入 🔥 妖力聚变！
        node.chargeShield = Math.round(node.hpMax * (node.kind === 'boss' ? 0.19 : 0.18));
      } else {
        node.intent = pickMonsterIntent(mon, function () { return runRand(run); });
      }
      node.lastLog = '第' + turnNum + '回合：' + moveLabel + (counterNote ? ('【' + counterNote + '】') : '') + '造成 ' + pDmg + ' 伤；' + foeActionTxt;

      var playerDefeated = run.hp <= 0;
      var defRes = null;
      if (playerDefeated) {
        defRes = settleRun('defeat', deferRender, run);
      } else {
        savePlay();
        if (!deferRender) {
          render();
          if (shiftedEnv) triggerEnvBanner(shiftedEnv, '⚠️ 战中突发变天');
        }
      }
      return {
        ok: !playerDefeated, act: k, round: turnNum, playerDmg: pDmg, isCrit: isCrit, isCounter: isCounter,
        healAmt: healAmt, shieldAdd: shieldAdd, enemyStunned: enemyStunned, enemyDmg: enemyDmg, blockedDmg: blockedDmg,
        enemyAlive: true, phase2Triggered: false, shiftedEnv: shiftedEnv, enemyDefeated: false, playerDefeated: playerDefeated,
        result: defRes, foeHpAfter: foeHpAfter, foeHpMax: node.hpMax, allyHpAfter: run.hp,
        note: node.lastLog, logLine: node.lastLog, ultTags: ultTags
      };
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
      if (k === 'leave') {
        res = { ok: true, act: 'leave', note: ev.name + '：转身离开' };
      } else {
        var mi = /^opt(\d+)$/.exec(k);
        if (!mi) return null;
        var oi = Math.floor(num(Number(mi[1]), -1));
        var opt = ev.opts && ev.opts[oi];
        if (!opt) return null;
        if (run.renown < num(opt.cost, 0)) { note('名声不足，选不了这一项', 0); return { ok: false, reason: 'poor' }; }
        run.renown -= Math.max(0, num(opt.cost, 0));
        for (var ei = 0; ei < (opt.effects || []).length; ei++) applyEffect(run, opt.effects[ei]);
        res = { ok: true, act: k, note: ev.name + '：' + opt.label };
      }
      node.done = true; run.phase = 'map'; run.cur = null;
      run.log.push('第' + run.floor + '层 · ' + res.note);
      if (run.log.length > 40) run.log.splice(0, run.log.length - 40);
      note('🦊 ' + res.note, 1);
      sfx('claim', 0);
      if (run.hp <= 0) { res.defeat = true; res.result = settleRun('defeat', false, run); return res; }
      offerPick(run); savePlay(); render();
      return res;
    }

    return null;
  }

  function advanceFloor(run) {
    if (run.floor < CFG.floors) run.floor = run.floor + 1;
    run.phase = 'map'; run.cur = null; run.shield = 0;
    run.pick = null;
    // 动态天气倒计时：每 1~2 层随机轮换新环境，不再锁死固定层数！
    run.envLeft = (run.envLeft || 1) - 1;
    var shifted = null;
    if (run.envLeft <= 0) {
      var roll = rollNextEnv(run.envId, function () { return runRand(run); });
      run.envId = roll.id;
      run.envLeft = roll.dur;
      shifted = envById(roll.id);
      run.log.push('⚠️ 动态变天：' + shifted.icon + shifted.name + '（预计持续 ' + roll.dur + ' 层）！');
    }
    run.nodes = genNodesFor(run.seed, run.floor, run.envId, run.diff);
    if (shifted) {
      w.setTimeout(function () { triggerEnvBanner(shifted, '⚠️ 动态天气变换'); }, 180);
    }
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
    var fHealMul = diffCfgOf(run.diff).floorHeal || CFG.healOnFloorMul;
    var heal = Math.max(0, Math.round(run.hpMax * fHealMul));
    run.hp = Math.min(run.hpMax, run.hp + heal);
    var prev = run.floor;
    advanceFloor(run);
    run.log.push('第' + prev + '层通过 · 强化：' + up.n);
    if (run.log.length > 40) run.log.splice(0, run.log.length - 40);
    note('✨ ' + up.n, 2);
    sfx('cell', 1);
    savePlay(); render();
    return true;
  }

  // ==================== 阶梯结算（5 提灯平衡 + 第 4 层防刷奖门槛） ====================
  function settleRun(mode, silentRender, runOverride) {
    var d = ensurePlay();
    if (!d) return null;
    var run = runOverride || d.run;
    if (!run) return lastResult || null;
    var cleared = mode === 'clear';
    var fl = Math.floor(num(run.floor, 1));
    var isHardRun = run.diff === 'hard';
    var dCfg = diffCfgOf(run.diff);
    var earlyQuit = (!cleared && fl < CFG.minFullFloor);
    var factor = cleared ? 1 : (mode === 'defeat' ? (fl < CFG.minFullFloor ? 0.15 : CFG.defeatKeep) : (earlyQuit ? CFG.earlyQuitKeep : (fl < 7 ? CFG.midQuitKeep : 1)));
    var rawRenown = Math.max(0, Math.floor(num(run.renown, 0)));
    var renownGain = Math.floor(rawRenown * factor);
    var yard = yardstick();
    var gold = 0, pgold = 0;
    if (yard > 0) {
      pgold = (!earlyQuit && fl >= CFG.minFullFloor) ? Math.floor(Math.max(0, num(d.perks.gold, 0)) * CFG.perkGain.gold * yard) : 0;
      gold = Math.floor(renownGain * yard * CFG.goldSecPerRenown) + pgold + (cleared ? Math.floor(yard * dCfg.bossClearGoldSec) : 0);
    }
    var vouchers = 0, relicBoxes = 0, intel = 0, lanternTk = 0, refundLantern = 0, firstHardClear = false;
    if (!earlyQuit) {
      var vByRenown = Math.floor(renownGain / CFG.voucherPerRenown);
      var vFloor = (fl >= 11 || cleared) ? (isHardRun ? 3 : 2) : (fl >= 6 ? 1 : 0);
      vouchers = Math.min(dCfg.voucherMax, Math.max(vFloor, vByRenown));
      if (fl >= 9 || cleared) intel = cleared ? dCfg.bossIntel : CFG.intelOnFloor9;
    }
    var badge = 0;
    if (cleared) {
      if (isHardRun) {
        d.hardClears = Math.floor(num(d.hardClears, 0)) + 1;
        if (d.hardClears === 1) firstHardClear = true;
      } else {
        d.clears = Math.floor(num(d.clears, 0)) + 1;
      }
      relicBoxes = dCfg.bossBoxes + (firstHardClear ? (dCfg.firstClearBoxes || 0) : 0);
      d.bossBags = Math.floor(num(d.bossBags, 0)) + relicBoxes;
      lanternTk = dCfg.bossLanternTk;
      badge = Math.round((CFG.badgeBaseFloor4 + 4 + CFG.badgePerClear) * dCfg.badgeMul) + (firstHardClear ? (dCfg.firstClearBadge || 0) : 0);
      if (d.lanterns < CFG.lanternMax) { d.lanterns += 1; refundLantern = 1; }
    } else if (fl >= CFG.minFullFloor) {
      badge = Math.round((CFG.badgeBaseFloor4 + Math.floor((fl - CFG.minFullFloor) * 0.65)) * (isHardRun ? 1.65 : 1.0));
      if (mode === 'defeat') badge = Math.max(1, Math.floor(badge * 0.7));
    } else {
      badge = mode === 'defeat' ? 1 : 0;
    }
    d.badge = Math.floor(num(d.badge, 0)) + badge;
    if (isHardRun) {
      if (fl > Math.floor(num(d.hardBest, 0))) d.hardBest = fl;
    } else {
      if (fl > Math.floor(num(d.best, 0))) d.best = fl;
    }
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
      mode: mode, diff: run.diff || 'normal', firstHardClear: firstHardClear, cleared: cleared, earlyQuit: earlyQuit, floor: fl, rawRenown: rawRenown, renown: renownGain, factor: factor,
      yardstick: yard, gold: gold, perkGold: pgold, vouchers: vouchers, intelCards: intel, relicBoxes: relicBoxes,
      lanternTk: lanternTk, refundLantern: refundLantern, badge: badge, best: isHardRun ? d.hardBest : d.best, party: (run.party || []).slice(0)
    };
    lastResult = res;
    savePlay();
    if (!silentRender) {
      if (cleared) {
        note('👑 夜巡通关！金币 +' + fmt(gold) + ' · 徽章 +' + badge + (refundLantern ? ' · 返还提灯×1' : ''), 3);
        sfx('burst', 2);
      } else if (mode === 'defeat') {
        note('💔 夜巡失利…名声保留 ' + Math.round(factor * 100) + '% · 徽章 +' + badge, 0);
        sfx('impact', 1);
      } else if (earlyQuit) {
        note('⚠️ 第 4 层前提前折返：无徽章/礼券，仅返 20% 金币', 0);
        sfx('nav', 0);
      } else {
        note('🧺 收摊结算：金币 +' + fmt(gold) + ' · 徽章 +' + badge, 2);
        sfx('claim', 1);
      }
      titleMode = false; pickerSlot = null; bondCodexMode = false;
      render();
    }
    return res;
  }
  function settle() {
    var d = ensurePlay();
    if (!d) return null;
    if (!d.run) return lastResult || null;
    return settleRun('voluntary');
  }
  function retryRun() {
    var party = null, i;
    if (lastResult && lastResult.party && lastResult.party.length) {
      ownedCards();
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

  // ==================== 徽章台（永久强化 + 常驻补给兑换） ====================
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

  function exchangeBadge(id) {
    var d = ensurePlay();
    var s = S0();
    if (!d || !s) return false;
    var item = null, i;
    for (i = 0; i < BADGE_EXCHANGE.length; i++) if (BADGE_EXCHANGE[i].id === id) item = BADGE_EXCHANGE[i];
    if (!item) return false;
    var badge = Math.floor(num(d.badge, 0));
    if (badge < item.cost) { note('徽章点不足（需要 ' + item.cost + ' 🎖）', 0); return false; }
    if (id === 'gold') {
      var yard = yardstick();
      var gAdd = yard > 0 ? Math.round(yard * item.goldSec) : 0;
      if (!(gAdd > 0)) { note('请先在商业街开一家商铺再兑换稳态补给金', 0); return false; }
      d.badge = badge - item.cost;
      s.gold = num(s.gold, 0) + gAdd;
      savePlay();
      note('🪙 兑换成功！获得 ' + fmt(gAdd) + ' 金币', 2);
      sfx('claim', 2);
      render();
      return true;
    }
    if (id === 'voucher') {
      d.badge = badge - item.cost;
      s.vouchers = Math.floor(num(s.vouchers, 0)) + 1;
      savePlay();
      note('🎟️ 兑换成功！获得刮刮乐礼券 ×1（可去彩票屋赚星钻）', 2);
      sfx('claim', 2);
      render();
      return true;
    }
    if (id === 'intel') {
      d.badge = badge - item.cost;
      s.intelCards = Math.floor(num(s.intelCards, 0)) + 1;
      savePlay();
      note('🕵️ 兑换成功！获得创投情报卡 ×1（可去创投所赚星钻）', 2);
      sfx('claim', 2);
      render();
      return true;
    }
    if (id === 'box') {
      d.badge = badge - item.cost;
      s.relicBoxes = Math.floor(num(s.relicBoxes, 0)) + 1;
      savePlay();
      note('🏺 兑换成功！获得镇店奇物盲盒 ×1', 3);
      sfx('burst', 1);
      render();
      return true;
    }
    if (id === 'lanternTk') {
      var curTk = Math.floor(num(s.lanternTickets, 0));
      if (curTk >= 4) { note('五街灯火券已满 (4/4)，先去祈愿或炼金吧', 0); return false; }
      d.badge = badge - item.cost;
      s.lanternTickets = Math.min(4, curTk + 1);
      savePlay();
      note('🏮 兑换成功！五街灯火券 +1（当前 ' + s.lanternTickets + '/4）', 2);
      sfx('claim', 1);
      render();
      return true;
    }
    if (id === 'patrolLantern') {
      syncLanterns(d);
      if (d.lanterns >= CFG.lanternMax) { note('夜巡提灯已满 (' + CFG.lanternMax + '/' + CFG.lanternMax + ')', 0); return false; }
      d.badge = badge - item.cost;
      d.lanterns = Math.min(CFG.lanternMax, d.lanterns + 1);
      savePlay();
      note('🌙 兑换成功！夜巡提灯 +1（当前 ' + d.lanterns + '/' + CFG.lanternMax + '）', 2);
      sfx('claim', 1);
      render();
      return true;
    }
    return false;
  }

  // ==================== 入口按钮（仅在第五街道「星海灯会」显示） ====================
  function updateDot() {
    var dot = doc.getElementById('p2Dot');
    var subEl = doc.getElementById('p2EntrySub');
    var rail = doc.getElementById('p2Rail');
    var s = null, d = null;
    try { s = S0(); d = (s && s.play && s.play.dive) || null; } catch (e) { d = null; }
    if (rail && s) {
      rail.hidden = (s.currentDistrict !== 'lantern');
    }
    if (d) syncLanterns(d);
    if (subEl) {
      if (d && d.run) subEl.textContent = '继续第 ' + d.run.floor + ' 层 ›';
      else subEl.textContent = '🌙 ' + (d ? d.lanterns : CFG.lanternMax) + '/' + CFG.lanternMax + ' 提灯 · 进入 ›';
    }
    if (!dot) return;
    var show = false;
    if (d) {
      if (d.run) show = true;
      else {
        var pk = d.perks || {}, badge = Math.floor(num(d.badge, 0)), k;
        for (k in pk) {
          var cur = Math.floor(num(pk[k], 0));
          if (cur < CFG.perkCosts.length && badge >= CFG.perkCosts[cur]) { show = true; break; }
        }
        if (!show && badge >= 8) show = true;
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
    rail.innerHTML =
      '<button type="button" id="p2Entry" class="p2-entry" data-p2="open" aria-label="星樱幽巷·夜巡奇谭">' +
        '<i class="p2-entry-ic">🌃</i>' +
        '<span class="p2-entry-tx"><b>夜巡奇谭</b><span id="p2EntrySub">🌙 5/5 提灯 · 进入 ›</span></span>' +
        '<em id="p2Dot" class="p2-dot" hidden></em>' +
      '</button>';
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

  // ==================== 全屏层、状态与双段回合演出 ====================
  var layer = null;
  var opened = false, seg = 'dive', titleMode = false, pickerSlot = null, lastResult = null;
  var bondCodexMode = false;
  var pickerCamp = 'all', pickerFam = 'all';
  var overclockOn = false;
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

  function spawnArenaPop(arena, side, text, extraCls) {
    if (!arena) return;
    var p = doc.createElement('div');
    p.className = 'p2-dmg-pop side-' + side + (extraCls ? (' ' + extraCls) : '');
    p.textContent = text;
    arena.appendChild(p);
    pushVfxTimer(function () { if (p.parentNode) p.parentNode.removeChild(p); }, 900);
  }

  function playTurnVfx(res, run, cb) {
    var arena = doc.getElementById('p2Arena');
    if (!arena || !res) { if (cb) cb(); return; }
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
    function updateFoeHpBar() {
      var fill = doc.getElementById('p2FoeHpFill');
      var tx = doc.getElementById('p2FoeHpNum');
      if (fill && res.foeHpMax > 0) {
        fill.style.width = Math.max(0, Math.min(100, (res.foeHpAfter / res.foeHpMax) * 100)).toFixed(1) + '%';
      }
      if (tx) tx.textContent = Math.max(0, Math.round(res.foeHpAfter)) + '/' + Math.round(res.foeHpMax);
    }
    function cleanupAndFinish() {
      arena.classList.remove('lunge');
      arena.classList.remove('hit');
      arena.classList.remove('foe-lunge');
      arena.classList.remove('ally-hit');
      for (var i = 0; i < spawned.length; i++) {
        if (spawned[i] && spawned[i].parentNode) spawned[i].parentNode.removeChild(spawned[i]);
      }
      removeCutIn();
      clashLock = false;
      if (res.cleared) {
        note('👑 夜巡通关！第 12 层绯月狐仙伏诛！', 3);
        sfx('burst', 2);
      } else if (res.playerDefeated) {
        note('💔 全队力竭，正在结算本局战果…', 0);
        sfx('impact', 1);
      } else if (res.phase2Triggered) {
        note('👑 击破一阶段！绯月狐仙觉醒【绯月真身】！', 3);
        sfx('burst', 2);
      } else if (res.enemyDefeated) {
        note('✅ ' + res.note, 2);
        sfx('claim', 2);
      }
      if (cb) cb();
      if (res.shiftedEnv) {
        w.setTimeout(function () { triggerEnvBanner(res.shiftedEnv, res.phase2Triggered ? '👑 首领引动天象骤变' : '⚠️ 战中突发变天'); }, 120);
      }
    }

    function runEnemyCounterPhase(startAt) {
      if (!res.enemyAlive || res.phase2Triggered) {
        pushVfxTimer(cleanupAndFinish, startAt + 120);
        return;
      }
      if (res.enemyStunned) {
        pushVfxTimer(function () {
          spawnArenaPop(arena, 'foe', '⚡ 眩晕跳过!', 'stun');
          sfx('cell', 1);
        }, startAt);
        pushVfxTimer(cleanupAndFinish, startAt + 420);
        return;
      }
      pushVfxTimer(function () {
        arena.classList.remove('lunge');
        arena.classList.remove('hit');
        arena.classList.add('foe-lunge');
        sfx('flip', 0);
      }, startAt);
      pushVfxTimer(function () {
        arena.classList.add('ally-hit');
        spawnFx('p2-fx-enemy-hit', '<i></i><i></i>');
        if (res.enemyDmg <= 0) {
          spawnArenaPop(arena, 'ally', '🛡️ 完全格挡!', 'block');
          sfx('cell', 2);
        } else {
          var dmgTxt = (res.blockedDmg > 0 ? '🛡️-' : '-') + res.enemyDmg;
          spawnArenaPop(arena, 'ally', dmgTxt, res.blockedDmg > 0 ? 'block' : '');
          sfx('impact', 1);
        }
      }, startAt + 200);
      pushVfxTimer(cleanupAndFinish, startAt + 640);
    }

    var actType = res.act;
    var foePopTxt = (res.isCrit ? '💥-' : '-') + res.playerDmg;
    var foePopCls = res.isCrit ? 'crit' : '';

    if (actType === 'rush') {
      arena.classList.add('lunge');
      spawnFx('p2-fx-rush', '<i></i><i></i><i></i>');
      sfx('burst', 1);
      pushVfxTimer(function () {
        arena.classList.add('hit');
        updateFoeHpBar();
        spawnArenaPop(arena, 'foe', foePopTxt, foePopCls);
        if (res.healAmt > 0) spawnArenaPop(arena, 'ally', '❤️+' + res.healAmt, 'heal');
        sfx('cell', 2);
      }, 220);
      pushVfxTimer(function () { sfx('impact', 1); }, 380);
      runEnemyCounterPhase(740);
      return;
    }

    if (actType === 'guard') {
      if (res.shieldAdd > 0) spawnArenaPop(arena, 'ally', '🛡️护盾+' + res.shieldAdd, 'block');
      arena.classList.add('foe-lunge');
      sfx('flip', 0);
      pushVfxTimer(function () {
        spawnFx('p2-fx-shield', '');
        sfx('cell', 1);
      }, 160);
      pushVfxTimer(function () {
        spawnFx('p2-fx-counterwave', '');
        arena.classList.add('hit');
        updateFoeHpBar();
        spawnArenaPop(arena, 'foe', (res.isCounter ? '🛡️弹反-' : '-') + res.playerDmg, res.isCounter ? 'crit' : '');
        if (res.healAmt > 0) spawnArenaPop(arena, 'ally', '❤️+' + res.healAmt, 'heal');
        sfx('impact', 2);
      }, 360);
      runEnemyCounterPhase(820);
      return;
    }

    if (actType === 'feint') {
      arena.classList.add('lunge');
      spawnFx('p2-fx-seal', '');
      sfx('flip', 2);
      pushVfxTimer(function () {
        arena.classList.add('hit');
        updateFoeHpBar();
        spawnArenaPop(arena, 'foe', foePopTxt, foePopCls);
        if (res.healAmt > 0) spawnArenaPop(arena, 'ally', '❤️+' + res.healAmt, 'heal');
        sfx('claim', 1);
      }, 340);
      runEnemyCounterPhase(780);
      return;
    }

    if (actType === 'ult') {
      removeCutIn();
      var cut = doc.createElement('div');
      cut.id = 'p2UltCutIn';
      cut.className = 'p2-ult-cutin';
      var pKeys = (run && run.party && run.party.length) ? run.party : [];
      var bandsHtml = '', bandCount = 0;
      for (var pi = 0; pi < pKeys.length && pi < 3; pi++) {
        var pc = getCard(pKeys[pi]);
        if (!pc) continue;
        var sp = ultSpecOf(pc);
        bandsHtml += '<div class="p2-cutin-band' + (bandCount % 2 === 1 ? ' rev' : '') + '" style="animation-delay:' + (bandCount * 150) + 'ms;">' +
          avatarHtml(pc) +
          '<div class="p2-cutin-tx"><b>' + esc(pc.name) + ' · ' + esc(sp.famLabel) + '</b><span>' + esc(sp.cry) + '</span><small>' + esc(sp.tag) + '</small></div>' +
        '</div>';
        bandCount++;
      }
      if (!bandsHtml) {
        bandsHtml = '<div class="p2-cutin-band"><span class="p2-ava p2-ava-ph">🌸</span><div class="p2-cutin-tx"><b>夜巡店长 · 孤胆突围</b><span>「星樱破晓 · 全力一击！」</span><small>⚔️ 真伤爆发</small></div></div>';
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
        updateFoeHpBar();
        spawnArenaPop(arena, 'foe', '🌸-' + res.playerDmg + '!', 'crit');
        if (res.healAmt > 0) spawnArenaPop(arena, 'ally', '❤️+' + res.healAmt, 'heal');
        sfx('burst', 3);
      }, 980);
      pushVfxTimer(cleanupAndFinish, 1460);
      return;
    }

    cleanupAndFinish();
  }

  // ==================== 5 大动态环境粒子渲染 ====================
  function envParticlesHtml(env) {
    var h = '<div class="p2-env-fx" aria-hidden="true">';
    var i;
    if (env.id === 'sakura_wind') {
      for (i = 0; i < 8; i++) {
        h += '<span class="p2-petal" style="left:' + (10 + i * 11) + '%;animation-delay:' + (i * 0.45).toFixed(2) + 's;animation-duration:' + (3.2 + (i % 3) * 0.6).toFixed(1) + 's;"></span>';
      }
    } else if (env.id === 'crimson_fog') {
      h += '<span class="p2-mist"></span><span class="p2-mist m2"></span>';
    } else if (env.id === 'thunder_rain') {
      h += '<span class="p2-lightning"></span>';
      for (i = 0; i < 10; i++) {
        h += '<span class="p2-rain" style="left:' + (6 + i * 9.5) + '%;animation-delay:' + (i * 0.11).toFixed(2) + 's;"></span>';
      }
    } else if (env.id === 'blood_moon') {
      h += '<span class="p2-moon-orb"></span>';
      for (i = 0; i < 7; i++) {
        h += '<span class="p2-ember" style="left:' + (10 + i * 13) + '%;animation-delay:' + (i * 0.42).toFixed(2) + 's;"></span>';
      }
    } else if (env.id === 'starlight_mist') {
      for (i = 0; i < 9; i++) {
        h += '<span class="p2-star-drop" style="left:' + (8 + i * 10) + '%;animation-delay:' + (i * 0.24).toFixed(2) + 's;"></span>';
      }
    }
    h += '</div>';
    return h;
  }

  function viewEnvBar(run) {
    var env = envOfRun(run);
    var left = Math.max(1, Math.floor(num(run && run.envLeft, 1)));
    return '<div class="p2-env-bar env-' + env.id + '"><b>' + env.icon + ' ' + env.name + ' <small style="opacity:0.8;font-weight:700;">(' + left + '层后变天)</small></b><span>' + env.short + '</span></div>';
  }

  function viewArena(run, node, foeLabel, intentObj) {
    var env = envOfRun(run);
    var allies = '';
    var pKeys = (run && run.party && run.party.length) ? run.party : [];
    for (var i = 0; i < pKeys.length && i < 3; i++) {
      var c = getCard(pKeys[i]);
      if (c) allies += '<div class="p2-arena-unit">' + avatarHtml(c) + '</div>';
    }
    if (!allies) allies = '<div class="p2-arena-unit"><span class="p2-ava p2-ava-ph">🌙</span></div>';
    var isBoss = node && node.kind === 'boss';
    var mon = node ? monOfNode(node) : (run.floor >= CFG.floors ? MONSTERS.boss_fox : MONSTERS.mob_fox);
    var intentPill = intentObj ? ('<span class="p2-intent-pill">' + intentObj.icon + ' ' + esc(intentObj.name) + '</span>') : '';
    var foeHpHtml = '';
    if (node && (node.kind === 'fight' || node.kind === 'elite' || node.kind === 'boss')) {
      var fp = node.hpMax > 0 ? Math.max(0, Math.min(100, (node.hp / node.hpMax) * 100)) : 0;
      foeHpHtml = '<div class="p2-foe-hp-wrap">' +
        '<div class="p2-foe-hp-bar"><div class="p2-foe-hp-fill" id="p2FoeHpFill" style="width:' + fp.toFixed(1) + '%"></div></div>' +
        '<div class="p2-foe-hp-tx"><span id="p2FoeHpNum">' + Math.round(node.hp) + '/' + Math.round(node.hpMax) + '</span><span>⚔️' + node.atk + ' 🛡️' + node.def + '</span></div>' +
      '</div>';
    }
    var shieldHtml = (run.shield > 0) ? ('<span class="p2-ally-shield">🛡️ 护盾 ' + run.shield + '</span>') : '';
    return viewEnvBar(run) +
      '<div class="p2-arena env-' + env.id + (isBoss ? ' boss-stage' : '') + '" id="p2Arena">' +
        envParticlesHtml(env) +
        '<div class="p2-ally-wrap"><div class="p2-arena-side ally">' + allies + '</div>' + shieldHtml + '</div>' +
        '<div class="p2-arena-vs"><b>VS</b><span>' + esc(foeLabel || ('第' + run.floor + '层')) + '</span></div>' +
        '<div class="p2-arena-foe">' + intentPill + '<img class="p2-foe-sprite" src="' + esc(mon.img) + '" alt="">' + foeHpHtml + '</div>' +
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
        '<div class="p2-top-chips"><div class="p2-chip lantern">🌙 <b id="p2Lantern">5/5</b></div><div class="p2-chip">🎖 <b id="p2Badge">0</b></div></div>' +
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
    w.setTimeout(function () { n.classList.add('out'); }, 2000);
    w.setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 2350);
  }

  function openGame(initDiff) {
    ensureLayer();
    invalidateCards();
    partyInited = false; initParty();
    var d0 = ensurePlay();
    if (d0 && initDiff === 'hard') {
      if (isHardUnlocked(d0)) { d0.diff = 'hard'; savePlay(); }
      else { w.setTimeout(function () { note('🔒 先通关「普通模式」第 12 层即可解锁🔥困难模式！', 0); }, 250); }
    }
    opened = true;
    layer.hidden = false;
    doc.body.classList.add('p2-open');
    seg = 'dive'; pickerSlot = null; bondCodexMode = false; titleMode = false; lastResult = null;
    render();
    w.setTimeout(function () { if (layer) layer.classList.remove('out'); }, 20);
    return true;
  }
  function closeGame() {
    stopTiming();
    if (!opened) return;
    opened = false;
    savePlay();
    pickerSlot = null; bondCodexMode = false; lastResult = null;
    if (layer) layer.classList.add('out');
    doc.body.classList.remove('p2-open');
    var toasts = doc.getElementById('p2Toasts');
    if (toasts) toasts.innerHTML = '';
    w.setTimeout(function () { if (layer && !opened) { layer.hidden = true; layer.classList.remove('out'); } }, 200);
  }
  function handleBack() {
    if (!opened) return false;
    if (pickerSlot != null) { pickerSlot = null; render(); return true; }
    if (bondCodexMode) { bondCodexMode = false; render(); return true; }
    if (seg === 'perks') { seg = 'dive'; render(); return true; }
    if (lastResult) { lastResult = null; titleMode = true; render(); return true; }
    var d = ensurePlay();
    if (d && d.run && !titleMode) { titleMode = true; render(); return true; }
    closeGame();
    return true;
  }

  // ==================== 视图渲染 ====================
  function viewHud(run) {
    var pctVal = run.hpMax > 0 ? Math.max(0, Math.min(100, run.hp / run.hpMax * 100)) : 0;
    var steps = '';
    for (var fi = 1; fi <= CFG.floors; fi++) {
      var scls = fi < run.floor ? 'done' : (fi === run.floor ? 'cur' : '');
      if (fi === CFG.floors) scls += ' boss';
      steps += '<span class="p2-step-pip ' + scls + '">' + (fi === CFG.floors ? '👑' : fi) + '</span>';
    }
    var partyMini = '', pCards = [];
    if (run.party && run.party.length) {
      for (var pi = 0; pi < run.party.length; pi++) {
        var pc = getCard(run.party[pi]);
        if (pc) {
          pCards.push(pc);
          partyMini += avatarHtml(pc).replace('class="p2-ava"', 'class="p2-ava p2-ava-sm"');
        }
      }
    }
    var activeBondsHtml = '';
    var bEval = evalPartyBonds(pCards);
    for (var bi1 = 0; bi1 < bEval.active.length; bi1++) {
      activeBondsHtml += '<span class="p2-bond-pill on">' + bEval.active[bi1].name + '</span>';
    }
    var diffBadge = run.diff === 'hard' ? '<span class="p2-diff-badge hard">🔥 困难</span>' : '<span class="p2-diff-badge">🌙 普通</span>';
    return '<div class="p2-hud ty-card' + (run.diff === 'hard' ? ' is-hard' : '') + '">' +
      '<div class="p2-hud-top">' +
        '<span class="p2-floor">' + diffBadge + ' 第 <b>' + run.floor + '</b>/' + CFG.floors + ' 层' + (partyMini ? '<span class="p2-hud-party">' + partyMini + '</span>' : '') + '</span>' +
        '<span class="p2-hud-stats"><span>⚔️<b>' + run.power + '</b></span><span>🛡️<b>' + (run.def || 5) + '</b></span><span>🍀<b>' + run.luck + '</b></span><span>✨<b>' + fmt(run.renown) + '</b></span><span>🔥<b>' + run.combo + '</b></span></span>' +
      '</div>' +
      '<div class="p2-hp"><span>❤️</span><div class="p2-bar-track"><div class="p2-bar-fill hp" style="width:' + pctVal.toFixed(1) + '%"></div></div><b>' + Math.max(0, Math.round(run.hp)) + '/' + Math.round(run.hpMax) + '</b></div>' +
      '<div class="p2-stepper">' + steps + '</div>' +
      (activeBondsHtml ? '<div class="p2-bonds">' + activeBondsHtml + '</div>' : '') +
    '</div>';
  }

  function viewMap(d, run) {
    var isBossFl = run.floor >= CFG.floors;
    var previewNode = run.nodes && run.nodes[0];
    var html = '<div class="p2-map">' + viewHud(run) + viewArena(run, isBossFl ? previewNode : null, isBossFl ? '绯月狐仙降临' : '幽巷巡逻中', null);
    html += '<div class="ty-sec-title">🌙 第 ' + run.floor + ' / ' + CFG.floors + ' 层 · 选择前方幽巷路线</div>';
    html += '<div class="p2-nodes' + (run.nodes.length === 1 ? ' single' : '') + '">';
    for (var i = 0; i < run.nodes.length; i++) {
      var node = run.nodes[i];
      var meta = KIND[node.kind] || KIND.fight;
      var mon = monOfNode(node);
      var isC = (node.kind === 'fight' || node.kind === 'elite' || node.kind === 'boss');
      var icHtml = isC ? ('<img class="p2-node-sprite" src="' + esc(mon.img) + '" alt="">') : meta.icon;
      var titleTx = isC ? mon.name : meta.name;
      var subTx = isC ? mon.tag.split('·')[0] : meta.desc.split('·')[0];
      var odds = '';
      if (isC) {
        var ino = INTENTS[clampInt(num(node.intent, 0), 0, INTENTS.length - 1)] || INTENTS[0];
        odds = '<span class="p2-node-odds">❤️' + node.hpMax + ' ⚔️' + node.atk + ' 🛡️' + node.def + '<br>' + ino.icon + ino.name + ' · +' + fmt(node.renown) + '✨</span>';
      } else if (node.kind === 'treasure') {
        odds = '<span class="p2-node-odds">白得 +' + fmt(node.renown) + '✨<br>必杀+1</span>';
      } else if (node.kind === 'shop') {
        odds = '<span class="p2-node-odds">-' + CFG.shopCost + '✨ 回' + Math.round(CFG.shopHealMul * 100) + '%❤️</span>';
      } else {
        odds = '<span class="p2-node-odds">二选一奇遇</span>';
      }
      html += '<button type="button" class="p2-node k-' + node.kind + '" style="animation-delay:' + (i * 65) + 'ms;" data-p2="node" data-i="' + i + '">' +
        '<span class="p2-node-ic">' + icHtml + '</span>' +
        '<span class="p2-node-main"><b>' + esc(titleTx) + '</b><span class="p2-node-sub">' + esc(subTx) + '</span>' + odds + '</span>' +
        '<span class="p2-node-go">踏入 ›</span>' +
      '</button>';
    }
    html += '</div>';
    if (run.floor >= CFG.floors) {
      html += run.diff === 'hard'
        ? '<div class="ty-subbox" style="background:rgba(127,29,29,0.55);border-color:#fb7185;color:#fecdd3;">🔥 第 12 层【深渊绯月真身】：二阶段每回合狂暴 +8% 且抗连续眩晕！请善用护盾、打断与合体必杀！击败必得 150s 金币 + 奇物盲盒×2 + 礼券×3 + 情报卡×2 + 徽章 +26🎖，并解锁第六街区前置条件③！</div>'
        : '<div class="ty-subbox amber">👑 第 12 层双阶段首领【绯月狐仙】：击破一阶段觉醒「绯月真身」并引动天象骤变！击败必得 95s 金币 + 奇物盲盒×1 + 礼券×2 + 情报卡×1 + 灯火券×1 + 返还提灯×1，并解锁🔥困难模式！</div>';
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
    var mon = monOfNode(node);
    var isCombat = node.kind === 'fight' || node.kind === 'elite' || node.kind === 'boss';
    var intent = isCombat ? (INTENTS[clampInt(num(node.intent, 0), 0, INTENTS.length - 1)] || INTENTS[0]) : null;
    var labelStr = isCombat ? (mon.name + (node.kind === 'boss' && node.bossPhase === 2 ? '·真身' : '')) : (KIND[node.kind] ? KIND[node.kind].name : '遭遇');
    var html = '<div class="p2-fight">' + viewHud(run) + viewArena(run, node, labelStr, intent);
    if (isCombat) {
      var ultVal = clampInt(num(run.ult, 0), 0, 3);
      var ultPips = '';
      for (var ui = 0; ui < 3; ui++) ultPips += '<i class="' + (ui < ultVal ? 'on' : '') + '"></i>';
      var ultTags = [], uSeen = {}, pArrV = run.party || [];
      for (var upi = 0; upi < pArrV.length; upi++) {
        var upc = getCard(pArrV[upi]);
        if (!upc) continue;
        var usp = ultSpecOf(upc);
        if (!uSeen[usp.fx]) { uSeen[usp.fx] = 1; ultTags.push(usp.tag); }
      }
      var isHardV = run.diff === 'hard';
      var spVal = clampInt(num(node.sp, 2), 0, 4);
      var ocActive = isHardV && overclockOn && spVal >= 1;
      if (isHardV && spVal < 1) overclockOn = false;

      var estUltDmg = Math.round((run.power * (isHardV ? 2.95 : 2.75) + run.luck * (isHardV ? 0.85 : 0.75)) * (isHardV ? ((node.exposed || 0) > 0 ? 1.75 : ((node.armor || 0) > 0 ? 0.52 : 1.0)) : 1.0));
      var ultSub = '预计约 ' + estUltDmg + ' 伤' + (isHardV ? ' · 削2妖甲' : '') + ' + 压制打断' + (ultTags.length ? (' · ' + ultTags.join(' · ')) : '');

      var armorStripHtml = '';
      if (isHardV) {
        var armStr = '';
        if ((node.exposed || 0) > 0) {
          armStr = '<span class="p2-tac-pill exposed">💥 破防虚弱 (+75%易伤 · 剩' + node.exposed + '回合)</span>';
        } else if ((node.armor || 0) > 0) {
          var pipsA = '';
          for (var ai2 = 0; ai2 < (node.armorMax || 2); ai2++) pipsA += (ai2 < node.armor ? '◆' : '◇');
          armStr = '<span class="p2-tac-pill armor">🛡️ 坚韧妖甲 ' + pipsA + ' (-48%伤)</span>';
        }
        var chStr = (node.chargeShield || 0) > 0 ? ('<span class="p2-tac-pill charge">🔥 聚变护盾 ' + node.chargeShield + ' (破盾反晕!)</span>') : '';
        var thStr = (node.thorns || 0) > 0 ? ('<span class="p2-tac-pill thorns">🌵 反伤壁垒 ' + node.thorns + '回合</span>') : '';
        armorStripHtml = '<div class="p2-tac-row">' + armStr + chStr + thStr + '</div>';
      }

      html += '<div class="ty-card p2-foe' + (node.kind === 'boss' ? ' boss-aura' : '') + (isHardV ? ' is-hard' : '') + '" id="p2FoeCard">' +
        '<div class="p2-foe-hd"><div class="p2-foe-tx"><b>' + esc(mon.name) + ' · 第 ' + (node.turn || 1) + ' 回合' +
          (node.kind === 'boss' ? (' <span class="p2-boss-hp">👑 阶段 ' + (node.bossPhase || 1) + '/2' + (isHardV && node.bossPhase === 2 && node.bossTurn > 0 ? (' · 🔥狂暴+' + (node.bossTurn * 9) + '%') : '') + '</span>') : '') +
        '</b><span class="ty-muted">' + esc(isHardV ? (intent.hardHint || intent.name) : intent.hint) + '</span></div></div>' +
        armorStripHtml +
        (node.lastLog ? '<div class="p2-turn-log"><b>📜 战报：</b>' + esc(node.lastLog) + '</div>' : '') +
        '<div class="p2-ult-bar"><span>🌸 看板娘合体必杀能量 (' + ultVal + '/3)</span><span class="p2-ult-pips">' + ultPips + '</span></div>' +
      '</div>';

      // 困难模式专属：💠 战术灵力 SP 面板 & 一键超频切换（不再高亮喂饭答案，真正靠 SP/破甲/防疲态决策！）
      if (isHardV) {
        var spPips = '';
        for (var spi = 0; spi < 4; spi++) spPips += '<i class="' + (spi < spVal ? 'on' : '') + '"></i>';
        html += '<div class="p2-sp-bar' + (ocActive ? ' oc-on' : '') + '">' +
          '<div class="p2-sp-left"><b>💠 战术灵力 (' + spVal + '/4)</b><span class="p2-sp-pips">' + spPips + '</span></div>' +
          '<button type="button" class="p2-oc-btn' + (ocActive ? ' on' : '') + '" data-p2="oc"' + (spVal < 1 ? ' disabled' : '') + '>' +
            (ocActive ? '⚡ 超频已开启 (-1💠 · 取消)' : (spVal >= 1 ? '⚡ 开启灵力超频 (-1💠)' : '💠 灵力不足 (平招+1)')) +
          '</button>' +
        '</div>';
      }

      html += '<div class="p2-acts" id="p2ActBtns">';
      if (ultVal >= 3) {
        html += actButton('ult', 'p2-btn-ult', '🌸 释放看板娘合体必杀！', ultSub);
      }
      if (isHardV) {
        // 困难模式：全部统一战术按钮样式，彻底取消“亮灯喂饭提示”！改显示疲态提示与平招/超频效果
        var fatR = !ocActive && node.lastMove === 'rush';
        var fatG = !ocActive && node.lastMove === 'guard';
        var fatF = !ocActive && node.lastMove === 'feint';
        var bCls = ocActive ? 'p2-act-oc' : 'tonal';
        html += actButton('rush', bCls + (fatR ? ' p2-fatigued' : ''),
          (ocActive ? '⚡ 破阵突袭 · 超频' : '⚡ 破阵突袭') + (fatR ? ' ⚠️疲态' : ''),
          ocActive ? '伤×1.50 · 削2妖甲 · 破聚变盾×1.85 · 必杀+2 (-1💠)' : (fatR ? '连用疲态(-55%威·0充能) · 换招或开超频 · +1💠' : '突袭破雾 · 连击+1 · 必杀+1 · 灵力+1💠'));
        html += actButton('guard', bCls + (fatG ? ' p2-fatigued' : ''),
          (ocActive ? '🛡️ 护阵反击 · 超频' : '🛡️ 护阵反击') + (fatG ? ' ⚠️疲态' : ''),
          ocActive ? '双倍护盾 · 减伤90%(抗灾厄) · 回血12%+反伤壁垒 (-1💠)' : (fatG ? '连用疲态(护盾/减伤骤降) · 换招或开超频 · +1💠' : '举盾反击 · 抵御重击 · 必杀+1 · 灵力+1💠'));
        html += actButton('feint', bCls + (fatF ? ' p2-fatigued' : ''),
          (ocActive ? '🍀 灵巧打断 · 超频' : '🍀 灵巧打断') + (fatF ? ' ⚠️疲态' : ''),
          ocActive ? '穿透妖甲必定眩晕 · 削2妖甲 · 必杀+2 (-1💠)' : (fatF ? '连用疲态(打断失效) · 换招或开超频 · +1💠' : '灵巧干扰 · 破妖甲/断咏唱 · 必杀+1 · 灵力+1💠'));
      } else {
        var estRush = Math.max(6, Math.round(run.power * (intent.counter === 'rush' ? 1.55 : 1.24) - node.def * (intent.counter === 'rush' ? 0.45 : 0.72)));
        var estGuardSh = Math.round((run.def * 1.45 + run.hpMax * 0.15) * (intent.counter === 'guard' ? 1.35 : 1.0));
        var estFeint = Math.max(5, Math.round((run.power * 0.82 + run.luck * 0.65) * (intent.counter === 'feint' ? 1.34 : 0.92) - node.def * 0.7));
        html += actButton('rush', intent.counter === 'rush' ? 'pink' : 'tonal', '⚡ 破阵突袭' + (intent.counter === 'rush' ? ' ★克制破雾' : ''), '预计伤 ~' + estRush + ' · 克制🌫️迷雾必暴击 · 连击+1');
        html += actButton('guard', intent.counter === 'guard' ? 'gold' : 'tonal', '🛡️ 护阵反击' + (intent.counter === 'guard' ? ' ★完美弹反' : ''), '护盾 +' + estGuardSh + ' · 克制💢猛击减伤85%并反伤');
        html += actButton('feint', intent.counter === 'feint' ? 'cyan' : 'tonal', '🍀 灵巧打断' + (intent.counter === 'feint' ? ' ★眩晕打断' : ''), '预计伤 ~' + estFeint + ' · 克制🔮妖术直接眩晕跳过敌攻');
      }
      if (node.kind !== 'boss' && (node.turn || 1) === 1) html += actButton('skip', 'tonal', '🚶 绕路避战', '未交手可绕行 · 跳过本层强化');
      html += '</div></div>';
      return html;
    }
    if (node.kind === 'shop') {
      var canBuy = run.renown >= CFG.shopCost && run.hp < run.hpMax;
      html += '<div class="ty-card p2-foe">' +
        '<div class="p2-foe-hd"><span class="p2-foe-ic">🍜</span><div class="p2-foe-tx"><b>夜市热汤摊</b><span class="ty-muted">花 ' + CFG.shopCost + ' 名声换一碗热汤，回复 ' + Math.round(CFG.shopHealMul * 100) + '% 生命</span></div></div>' +
      '</div>';
      html += '<div class="p2-acts">';
      html += actButton('buy', 'green', '🍜 换一碗热汤', '花 ' + CFG.shopCost + ' 名声 · 回复 ' + Math.round(CFG.shopHealMul * 100) + '% 生命', !canBuy);
      html += actButton('leave', 'tonal', '🚶 离开', '继续前进');
      html += '</div></div>';
      return html;
    }
    if (node.kind === 'event') {
      var evs = CFG.events;
      var ev = evs.length ? (evs[Math.floor(num(node.ev, 0)) % evs.length] || evs[0]) : null;
      if (!ev) return viewMap(d, run);
      html += '<div class="ty-card p2-foe">' +
        '<div class="p2-foe-hd"><span class="p2-foe-ic">' + esc(ev.icon || '🦊') + '</span><div class="p2-foe-tx"><b>' + esc(ev.name || '奇遇') + '</b><span class="ty-muted">' + esc(ev.desc || '') + '</span></div></div>' +
      '</div>';
      html += '<div class="p2-acts">';
      var hasFree = false;
      for (var j = 0; j < (ev.opts || []).length; j++) {
        var opt = ev.opts[j];
        var costJ = num(opt.cost, 0);
        if (costJ <= 0) hasFree = true;
        var can = run.renown >= costJ;
        html += actButton('opt' + j, j === 0 ? 'pink' : 'tonal', esc(opt.label || ('选项 ' + (j + 1))), (costJ > 0 ? '花费 ' + opt.cost + ' 名声' : '无消耗'), !can);
      }
      if (!hasFree) {
        html += actButton('leave', 'tonal', '🚶 转身离开', '无消耗 · 继续前进');
      }
      html += '</div></div>';
      return html;
    }
    return viewMap(d, run);
  }

  function viewPick(d, run) {
    var html = '<div class="p2-pick">' + viewHud(run);
    html += '<div class="ty-sec-title">✨ 第 ' + run.floor + ' 层突破 · 选择一项战术祝福</div>';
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
    html += '<div class="ty-muted">选完自动回复 ' + Math.round(CFG.healOnFloorMul * 100) + '% 生命进入下一层；动态天象每 1~2 层随机轮换！</div>';
    html += '</div>';
    return html;
  }

  function viewResult(d) {
    var r = lastResult;
    if (!r) return '';
    var ic = r.mode === 'clear' ? (r.diff === 'hard' ? '🔥' : '👑') : (r.mode === 'defeat' ? '💔' : (r.earlyQuit ? '⚠️' : '🧺'));
    var diffLbl = r.diff === 'hard' ? '🔥 困难·深渊绯月' : '🌙 普通夜巡';
    var title = r.mode === 'clear' ? (r.diff === 'hard' ? '困难夜巡大捷通关！！' : '夜巡大捷通关！') : (r.mode === 'defeat' ? '夜巡力竭撤退…' : (r.earlyQuit ? '中途折返（浅层折损）' : '收摊结算'));
    var sub = diffLbl + ' · 到达第 ' + r.floor + ' 层 · 名声 ' + fmt(r.rawRenown) + (r.factor < 1 ? ' × ' + Math.round(r.factor * 100) + '% = ' + fmt(r.renown) : '');
    var html = '<div class="p2-result">';
    html += '<div class="p2-res-hero">' + (r.mode !== 'defeat' && !r.earlyQuit ? '<div class="p2-res-rays"></div>' : '') + '<span class="p2-res-ic">' + ic + '</span><b>' + title + '</b><span class="ty-muted">' + sub + '</span></div>';
    if (r.firstHardClear) {
      html += '<div class="ty-subbox" style="background:rgba(8,47,73,0.75);border-color:#38bdf8;color:#e0f2fe;">💎 <b>首通困难第 12 层！</b>已额外颁发首通大赏（徽章 +30🎖 · 奇物盲盒 +2），并永久点亮<b>第六街区【星钻秘境】终局解锁条件③</b>！</div>';
    }
    if (r.earlyQuit) {
      html += '<div class="ty-subbox amber">⚠️ 第 4 层前提前退出不发放徽章点与礼券，且仅折算 20% 金币！深入第 4~12 层收益成倍提升！</div>';
    }
    html += '<div class="ty-card">';
    html += '<div class="p2-res-row"><span>🪙 金币</span><b>+' + fmt(r.gold) + '</b></div>';
    if (r.yardstick > 0) html += '<div class="p2-res-row p2-res-sub"><span>标尺秒产 × 名声换算</span><b>' + fmt(r.yardstick) + '/s · 每点名声 ' + CFG.goldSecPerRenown + ' 秒</b></div>';
    html += '<div class="p2-res-row"><span>🎟️ 礼券</span><b>+' + r.vouchers + '</b></div>';
    if (r.relicBoxes > 0) html += '<div class="p2-res-row"><span>🏺 奇物盲盒</span><b>+' + r.relicBoxes + '</b></div>';
    if (r.intelCards > 0) html += '<div class="p2-res-row"><span>🕵️ 情报卡</span><b>+' + r.intelCards + '</b></div>';
    if (r.lanternTk > 0) html += '<div class="p2-res-row"><span>🏮 灯火券</span><b>+' + r.lanternTk + '</b></div>';
    if (r.refundLantern > 0) html += '<div class="p2-res-row"><span>🌙 通关返还夜巡提灯</span><b>+' + r.refundLantern + '</b></div>';
    html += '<div class="p2-res-row"><span>🎖 徽章点</span><b>+' + r.badge + '</b></div>';
    html += '</div>';
    html += '<div class="p2-title-acts"><button type="button" class="ty-btn pink" data-p2="retry">🔁 再来一局（耗1提灯）</button><button type="button" class="ty-btn tonal" data-p2="back">返回标题</button></div>';
    html += '</div>';
    return html;
  }

  // ==================== 16 条完整羁绊图鉴页（按需展开，不占编队主页！） ====================
  function viewBondCodex() {
    var st = partyStats(partyKeys());
    var list = (st.bonds && st.bonds.list) ? st.bonds.list.slice(0) : [];
    // 已激活的排在最前面
    list.sort(function (a, b) { return (b.on ? 1 : 0) - (a.on ? 1 : 0); });
    var activeCnt = (st.bonds && st.bonds.active) ? st.bonds.active.length : 0;
    var html = '<div class="p2-picker">' +
      '<div class="p2-picker-head"><span class="ty-sec-title">📖 夜巡全羁绊图鉴 (' + activeCnt + '/' + list.length + ' 已激活)</span><button type="button" class="ty-btn sm tonal" data-p2="back">返回编队</button></div>' +
      '<div class="ty-muted">覆盖全部 31 家族与 5 大阵营（星穹先驱 / 东方星河 / 开源极客 / 幻想艺坊 / 秘境星灵），选人页可直接按阵营与「✨可凑羁绊」一键筛选！</div>' +
      '<div class="p2-bond-grid">';
    for (var i = 0; i < list.length; i++) {
      var bd = list[i];
      html += '<div class="p2-bond-card' + (bd.on ? ' on' : '') + '">' +
        '<div class="p2-bond-card-hd"><span>' + bd.name + '</span><span>' + (bd.on ? '✓已激活' : bd.prog) + '</span></div>' +
        '<div class="p2-bond-cond">条件：' + esc(bd.cond) + '</div>' +
        '<div class="p2-bond-eff">' + esc(bd.desc) + '</div>' +
      '</div>';
    }
    html += '</div></div>';
    return html;
  }

  function viewTitle(d, runMode) {
    var run = d && d.run;
    var owned = ownedCards();
    var badge = d ? Math.floor(num(d.badge, 0)) : 0;
    var best = d ? Math.floor(num(d.best, 0)) : 0;
    var hardBest = d ? Math.floor(num(d.hardBest, 0)) : 0;
    var runs = d ? Math.floor(num(d.runs, 0)) : 0;
    var clears = d ? Math.floor(num(d.clears, 0)) : 0;
    var hardClears = d ? Math.floor(num(d.hardClears, 0)) : 0;
    var hardUl = isHardUnlocked(d);
    var curDiff = (d && d.diff === 'hard' && hardUl) ? 'hard' : 'normal';
    var html = '<div class="p2-title">';
    html += '<div class="ty-card p2-hero">' +
      '<div class="p2-hero-t"><span>🌃</span><b>星樱幽巷 · 夜巡奇谭</b></div>' +
      '<div class="ty-muted">12 层双难度多回合攻防肉鸽（普通 / 🔥困难深渊绯月）：读懂意图格挡弹反/打断眩晕，攒满 3 格触发出战角色专属三联 Cut-In！</div>' +
      '<div class="p2-lantern-row"><span>' + esc(lanternTimerStr(d)) + '</span><b>上限5盏 · 每15分+1 · 通关返1</b></div>' +
      '<div class="p2-hero-stats"><span>🌙 普通 <b>' + clears + '</b>通(最深' + best + '层)</span><span>🔥 困难 <b>' + hardClears + '</b>通(最深' + hardBest + '层)</span><span>🎖 徽章 <b>' + badge + '</b></span></div>' +
    '</div>';
    if (!runMode || !run) {
      html += '<div class="p2-diff-grid">' +
        '<button type="button" class="p2-diff-card' + (curDiff === 'normal' ? ' on' : '') + '" data-p2="diff" data-v="normal">' +
          '<b>🌙 普通模式</b>' +
          '<span>标准攻防 · 通关 +14🎖 +1盲盒<br>适合开荒刷徽章与熟悉羁绊</span>' +
        '</button>' +
        '<button type="button" class="p2-diff-card hard' + (curDiff === 'hard' ? ' on' : '') + (hardUl ? '' : ' locked') + '" data-p2="diff" data-v="hard">' +
          '<b>' + (hardUl ? '🔥 困难 · 深渊绯月' : '🔒 困难 · 深渊绯月') + '</b>' +
          '<span>' + (hardUl ? '敌强+破招反噬+首领狂暴 · 通关 +26🎖 +2盲盒<br>💎 首次通关解锁第六街区终局前置！' : '需先通关「普通模式」第 12 层解锁<br>通关奖励翻倍 + 解锁第六街区必备！') + '</span>' +
        '</button>' +
      '</div>';
    }
    if (runMode && run) {
      var pctVal = run.hpMax > 0 ? Math.max(0, Math.min(100, run.hp / run.hpMax * 100)) : 0;
      html += '<div class="ty-card">' +
        '<div class="ty-sec-title">🌙 夜巡进行中 · 第 ' + run.floor + ' / ' + CFG.floors + ' 层</div>' +
        '<div class="p2-hp"><span>❤️</span><div class="p2-bar-track"><div class="p2-bar-fill hp" style="width:' + pctVal.toFixed(1) + '%"></div></div><b>' + Math.round(run.hp) + '/' + Math.round(run.hpMax) + '</b></div>' +
        '<div class="p2-hud-stats"><span>⚔️攻<b>' + run.power + '</b></span><span>🛡️防<b>' + (run.def || 5) + '</b></span><span>🍀灵<b>' + run.luck + '</b></span><span>✨名声<b>' + fmt(run.renown) + '</b></span></div>' +
        '<button type="button" class="ty-btn pink" data-p2="resume">🌙 继续夜巡</button>' +
      '</div>';
    } else {
      initParty();
      html += '<div class="ty-sec-title">👥 同伴三选 <span class="ty-tag">点击按阵营/羁绊筛选</span></div>';
      html += '<div class="p2-party">';
      for (var i = 0; i < 3; i++) {
        var key = partySel[i];
        var c = key ? getCard(key) : null;
        html += '<button type="button" class="p2-party-slot' + (c ? ' filled' : '') + '" data-p2="party" data-i="' + i + '">';
        if (c) {
          var csp = ultSpecOf(c);
          html += avatarHtml(c) +
            '<b class="p2-slot-name">' + esc(c.name) + '</b>' +
            famBadgeHtml(c) +
            '<span class="p2-slot-meta"><span class="ty-rar ' + esc(c.rarity) + '">' + esc(c.rarity) + '</span><span class="p2-slot-star">' + starStr(c.stars) + '</span></span>' +
            '<span style="font-size:9px;color:#fde68a;">' + esc(csp.tag) + '</span>';
        } else {
          html += '<span class="p2-slot-plus">＋</span><span class="ty-muted">选择同伴</span>';
        }
        html += '</button>';
      }
      html += '</div>';
      var st = partyStats(partyKeys());
      var actBonds = (st.bonds && st.bonds.active) ? st.bonds.active : [];
      var totBonds = (st.bonds && st.bonds.list) ? st.bonds.list.length : 16;
      // 队伍下方只展示「当前已激活」的羁绊，整洁不杂乱！附带「📖 羁绊图鉴」按钮按需查全表
      var actHtml = '';
      if (actBonds.length) {
        for (var bi = 0; bi < actBonds.length; bi++) {
          actHtml += '<span class="p2-bond-pill on" title="' + esc(actBonds[bi].desc) + '">' + actBonds[bi].name + ' · ' + esc(actBonds[bi].desc) + '</span>';
        }
      } else {
        actHtml = '<span class="ty-muted" style="font-size:11px;">当前未激活羁绊 · 点选角色时可用「✨可凑羁绊」一键筛选</span>';
      }
      html += '<div class="ty-subbox p2-preview">开局战备：❤️血<b>' + st.hpMax + '</b> · ⚔️攻<b>' + st.power + '</b> · 🛡️防<b>' + st.def + '</b> · 🍀灵<b>' + st.luck + '</b>' +
        '<div class="p2-active-bonds-bar">' +
          '<div class="p2-active-bonds-list">' + actHtml + '</div>' +
          '<button type="button" class="p2-codex-btn" data-p2="codex">📖 羁绊图鉴 (' + actBonds.length + '/' + totBonds + ')</button>' +
        '</div>' +
        (owned.length ? '' : '<br>还没有抽到看板娘：可先空手开始，或去抽卡页试试手气。') + '</div>';
      html += '<div class="p2-title-acts">' +
        '<button type="button" class="ty-btn ' + (curDiff === 'hard' ? 'gold' : 'pink') + '" data-p2="start"' + (d.lanterns > 0 ? '' : ' disabled') + '>' + (d.lanterns > 0 ? (curDiff === 'hard' ? '🔥 挑战困难夜巡（耗1提灯）' : '🌙 开始普通夜巡（耗1提灯）') : '🌙 提灯恢复中') + '</button>' +
        '<button type="button" class="ty-btn tonal" data-p2="reroll">🎲 随机编队</button>' +
      '</div>';
    }
    html += '<div class="ty-card p2-rules"><div class="ty-sec-title">📖 攻防机制与阶梯奖池</div><div class="ty-muted">' +
      '· <b>真实多回合攻防</b>：敌我均有血量与攻防，敌方存活会反击！🛡️护阵反击克💢猛击（高盾减伤+弹反）、⚡破阵突袭克🌫️迷雾（破甲暴击）、🍀灵巧打断克🔮妖术（眩晕跳过敌攻）<br>' +
      '· <b>5 大动态随机天象</b>：樱吹雪 / 幽巷妖雾 / 紫电夜雨 / 绯月降临 / 星屑流光夜每 1~2 层随机轮换，精英与首领战还会突发变天！<br>' +
      '· <b>5 提灯平衡节奏</b>：提灯上限 5 盏（每15分回1盏），<b>第 4 层前撤退无徽章与礼券</b>；破第5层精英得礼券、第9层得情报卡、第12层击败双阶段绯月狐仙得奇物盲盒 + 95s金币 + 返还1提灯！' +
      '</div></div>';
    html += '</div>';
    return html;
  }

  // ==================== 分类选人页（一级阵营/可凑羁绊 + 二级具体家族芯片！） ====================
  function viewPicker() {
    var owned = ownedCards();
    var slot = pickerSlot == null ? 0 : pickerSlot;
    var html = '<div class="p2-picker">';
    html += '<div class="p2-picker-head"><span class="ty-sec-title">选择第 ' + (slot + 1) + ' 位同伴</span><button type="button" class="ty-btn sm tonal" data-p2="back">取消</button></div>';
    if (!owned.length) {
      html += '<div class="ty-subbox">还没有抽到看板娘。先去抽卡页试试手气，或直接开始夜巡。</div></div>';
      return html;
    }
    // 统计各阵营数量、可凑羁绊数量与各家族数量
    var campCounts = {}, matchCnt = 0, addedMap = {}, i;
    for (i = 0; i < owned.length; i++) {
      var oc = owned[i];
      var cp = campOfFam(famOf(oc));
      campCounts[cp] = (campCounts[cp] || 0) + 1;
      var inTeam0 = partySel.indexOf(oc.key) >= 0 && partySel[slot] !== oc.key;
      var adds = inTeam0 ? [] : previewAddedBonds(slot, oc.key);
      addedMap[oc.key] = adds;
      if (adds.length > 0) matchCnt++;
    }
    // 一级分类栏：全部 / ✨可凑羁绊 / 5大阵营
    html += '<div class="p2-filter-row" id="p2CampFilters">' +
      '<button type="button" class="p2-fchip' + (pickerCamp === 'all' ? ' on' : '') + '" data-p2="fcamp" data-v="all">全部 (' + owned.length + ')</button>' +
      '<button type="button" class="p2-fchip match' + (pickerCamp === 'match' ? ' on' : '') + '" data-p2="fcamp" data-v="match">✨ 可凑羁绊 (' + matchCnt + ')</button>';
    for (i = 0; i < CAMPS.length; i++) {
      var cm = CAMPS[i];
      var cc = campCounts[cm.id] || 0;
      if (cc === 0 && pickerCamp !== cm.id) continue;
      html += '<button type="button" class="p2-fchip' + (pickerCamp === cm.id ? ' on' : '') + '" data-p2="fcamp" data-v="' + cm.id + '">' + cm.icon + ' ' + cm.name + ' (' + cc + ')</button>';
    }
    html += '</div>';

    // 先按一级条件过滤
    var step1 = [];
    var famCounts = {}, famOrder = [];
    for (i = 0; i < owned.length; i++) {
      var c1 = owned[i];
      var fm1 = famOf(c1);
      var cp1 = campOfFam(fm1);
      if (pickerCamp === 'match' && !(addedMap[c1.key] && addedMap[c1.key].length)) continue;
      if (pickerCamp !== 'all' && pickerCamp !== 'match' && cp1 !== pickerCamp) continue;
      step1.push(c1);
      if (!famCounts[fm1]) { famCounts[fm1] = 0; famOrder.push(fm1); }
      famCounts[fm1]++;
    }
    if (pickerFam !== 'all' && !famCounts[pickerFam]) pickerFam = 'all';

    // 二级具体家族芯片栏（超过 1 个家族时显示，一键直达具体家族！）
    if (famOrder.length > 1) {
      html += '<div class="p2-filter-row" id="p2FamFilters">' +
        '<button type="button" class="p2-fchip sub' + (pickerFam === 'all' ? ' on' : '') + '" data-p2="ffam" data-v="all">全部家族</button>';
      for (i = 0; i < famOrder.length; i++) {
        var fmKey = famOrder[i];
        html += '<button type="button" class="p2-fchip sub' + (pickerFam === fmKey ? ' on' : '') + '" data-p2="ffam" data-v="' + esc(fmKey) + '">' + esc(famLabelOf(fmKey)) + ' (' + famCounts[fmKey] + ')</button>';
      }
      html += '</div>';
    }

    // 最终角色列表（可凑羁绊模式自动按新增羁绊数降序排序）
    var shown = [];
    for (i = 0; i < step1.length; i++) {
      if (pickerFam !== 'all' && famOf(step1[i]) !== pickerFam) continue;
      shown.push(step1[i]);
    }
    if (pickerCamp === 'match') {
      shown.sort(function (a, b) {
        return ((addedMap[b.key] || []).length - (addedMap[a.key] || []).length);
      });
    }

    if (!shown.length) {
      html += '<div class="ty-subbox">当前分类下没有角色，换个阵营标签看看吧。</div></div>';
      return html;
    }

    html += '<div class="p2-cards">';
    for (i = 0; i < shown.length; i++) {
      var c = shown[i];
      var r = String(c.rarity || 'R');
      var sm = 1 + CFG.starStep * (c.stars - 1);
      var pw = Math.round((CFG.cardPowerW[r] || CFG.cardPowerW.R) * sm + c.score * CFG.scorePowerW);
      var df = Math.round((CFG.cardDefW[r] || CFG.cardDefW.R) * sm);
      var hpw = Math.round((CFG.cardHpW[r] || CFG.cardHpW.R) * sm);
      var lw = Math.round((CFG.cardLuckW[r] || CFG.cardLuckW.R) * sm);
      var sp = ultSpecOf(c);
      var inTeam = partySel.indexOf(c.key) >= 0 && partySel[slot] !== c.key;
      var addsC = addedMap[c.key] || [];
      var synHtml = '';
      if (addsC.length) {
        var nmArr = [];
        for (var ai = 0; ai < addsC.length && ai < 3; ai++) nmArr.push(addsC[ai].name);
        synHtml = '<span class="p2-card-synergy">✨ 上阵激活：' + esc(nmArr.join(' · ')) + (addsC.length > 3 ? (' 等' + addsC.length + '条') : '') + '</span>';
      }
      var campInfo = campObjOf(campOfFam(famOf(c)));
      html += '<button type="button" class="p2-cardrow' + (inTeam ? ' used' : '') + '" data-p2="card" data-key="' + esc(c.key) + '"' + (inTeam ? ' disabled' : '') + '>' +
        avatarHtml(c) +
        '<span class="p2-cardrow-main"><b>' + esc(c.name) + ' ' + famBadgeHtml(c) + '</b>' +
          '<span class="p2-cardrow-meta">' + campInfo.icon + campInfo.name + ' · <span class="ty-rar ' + esc(r) + '">' + esc(r) + '</span> ' + starStr(c.stars) + ' · 🌸' + esc(sp.tag) + '</span>' +
          '<span class="p2-cardrow-contrib">⚔️+' + pw + ' · 🛡️+' + df + ' · ❤️+' + hpw + ' · 🍀+' + lw + '</span>' +
          synHtml +
        '</span>' +
      '</button>';
    }
    html += '</div></div>';
    return html;
  }

  function viewPerks(d) {
    var badge = d ? Math.floor(num(d.badge, 0)) : 0;
    var maxLv = CFG.perkCosts.length;
    var s = S0();
    var yard = yardstick();
    var html = '<div class="p2-perks"><div class="ty-sec-title">🎖 徽章台 · 永久强化 <span class="ty-tag">徽章点 ' + badge + '</span></div>';
    html += '<div class="ty-muted">深入第 4 层及以上结算获徽章点（通关第 12 层单局 +14 🎖），先升永久强化，溢出徽章可直接在下方长期兑换主街资源！</div>';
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
    // 徽章常驻补给兑换区（永久保值：按标尺换金币 / 礼券 / 情报卡 / 盲盒 / 灯火券 / 提灯）
    html += '<div class="ty-sec-title" style="margin-top:6px;">🏪 徽章常驻补给兑换 <span class="ty-tag">长期保值</span></div>';
    html += '<div class="ty-subbox sky" style="font-size:11px;line-height:1.5;">💡 按全局经济规范，💎星钻仅由【彩票屋】与【创投所】产出；此处可用徽章比例兑换 <b>稳态金币 / 刮卡礼券 / 创投情报卡 / 奇物盲盒</b>，助你稳定变现星钻与金币！</div>';
    html += '<div class="p2-exch-grid">';
    for (var ei = 0; ei < BADGE_EXCHANGE.length; ei++) {
      var ex = BADGE_EXCHANGE[ei];
      var descTx = ex.desc;
      var disEx = badge < ex.cost;
      var btnTx = '兑换 · ' + ex.cost + '🎖';
      if (ex.id === 'gold') {
        var gPreview = yard > 0 ? Math.round(yard * ex.goldSec) : 0;
        descTx = gPreview > 0 ? ('当前可领 +' + fmt(gPreview) + ' 金币 (60s)') : '需先在商业街开1家店';
        if (!(gPreview > 0)) disEx = true;
      } else if (ex.id === 'lanternTk' && s && Math.floor(num(s.lanternTickets, 0)) >= 4) {
        disEx = true; btnTx = '已满 4/4';
      } else if (ex.id === 'patrolLantern' && d && d.lanterns >= CFG.lanternMax) {
        disEx = true; btnTx = '已满 ' + CFG.lanternMax + '/' + CFG.lanternMax;
      }
      html += '<div class="ty-card p2-exch-card">' +
        '<div class="p2-exch-hd"><span class="p2-exch-ic">' + ex.icon + '</span><div class="p2-exch-tx"><b>' + esc(ex.name) + '</b><small>' + esc(descTx) + '</small></div></div>' +
        '<button type="button" class="ty-btn sm pink" data-p2="exch" data-id="' + ex.id + '"' + (disEx ? ' disabled' : '') + '>' + btnTx + '</button>' +
      '</div>';
    }
    html += '</div></div>';
    return html;
  }

  function render() {
    stopTiming();
    if (!opened || !layer) { updateDot(); return; }
    var d = ensurePlay();
    var badgeEl = doc.getElementById('p2Badge');
    if (badgeEl) badgeEl.textContent = String(d ? Math.floor(num(d.badge, 0)) : 0);
    var lanEl = doc.getElementById('p2Lantern');
    if (lanEl && d) lanEl.textContent = d.lanterns + '/' + CFG.lanternMax;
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
    else if (bondCodexMode) html = viewBondCodex();
    else if (lastResult) html = viewResult(d);
    else if (!d || !d.run) html = viewTitle(d, false);
    else if (titleMode) html = viewTitle(d, true);
    else if (d.run.pick) html = viewPick(d, d.run);
    else if (d.run.phase === 'enc' && d.run.cur != null) html = viewEncounter(d, d.run);
    else html = viewMap(d, d.run);
    bodyEl.innerHTML = html;
    if (seg === 'dive' && d && d.run && !lastResult && pickerSlot == null && !bondCodexMode) {
      var isEarly = d.run.floor < CFG.minFullFloor;
      footEl.innerHTML = isEarly
        ? '<button type="button" class="ty-btn p2-settle p2-settle-warn" data-p2="settle">⚠️ 提前折返（第4层前无徽章 · 仅20%金币）</button>'
        : '<button type="button" class="ty-btn gold p2-settle" data-p2="settle">🧺 收摊结算（第' + d.run.floor + '层 · 名声 ' + fmt(d.run.renown) + ' · 含徽章）</button>';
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
      if (bondCodexMode) { bondCodexMode = false; render(); return; }
      handleBack();
      return;
    }
    if (k === 'seg') {
      var sg = el.getAttribute('data-seg') === 'perks' ? 'perks' : 'dive';
      seg = sg; pickerSlot = null; bondCodexMode = false;
      sfx('nav', 0);
      render();
      return;
    }
    if (k === 'codex') {
      bondCodexMode = true;
      sfx('nav', 0);
      render();
      return;
    }
    if (k === 'fcamp') {
      pickerCamp = el.getAttribute('data-v') || 'all';
      pickerFam = 'all';
      sfx('nav', 0);
      render();
      return;
    }
    if (k === 'ffam') {
      pickerFam = el.getAttribute('data-v') || 'all';
      sfx('nav', 0);
      render();
      return;
    }
    if (k === 'oc') {
      overclockOn = !overclockOn;
      sfx('cell', overclockOn ? 2 : 0);
      render();
      return;
    }
    if (k === 'node') { pickNode(Number(el.getAttribute('data-i'))); return; }
    if (k === 'act') {
      var actType = el.getAttribute('data-act');
      if ((actType === 'rush' || actType === 'guard' || actType === 'feint' || actType === 'ult') && !clashLock) {
        var dNow = ensurePlay();
        var rNow = dNow && dNow.run;
        var ocUse = overclockOn;
        overclockOn = false;
        var turnRes = act(actType, { deferRender: true, overclock: ocUse });
        if (!turnRes || turnRes.reason === 'no-ult') return;
        playTurnVfx(turnRes, rNow, function () { render(); });
        return;
      }
      act(actType);
      return;
    }
    if (k === 'up') { takeUpgrade(Number(el.getAttribute('data-i'))); return; }
    if (k === 'settle') { settle(); return; }
    if (k === 'retry') { retryRun(); return; }
    if (k === 'resume') { resumeRun(); return; }
    if (k === 'diff') {
      var dv = el.getAttribute('data-v') === 'hard' ? 'hard' : 'normal';
      var dDiff = ensurePlay();
      if (dDiff) {
        if (dv === 'hard' && !isHardUnlocked(dDiff)) {
          note('🔒 需先通关「普通模式」第 12 层首领方可解锁困难模式！', 0);
          sfx('impact', 0);
          return;
        }
        dDiff.diff = dv;
        savePlay();
        sfx('nav', dv === 'hard' ? 2 : 0);
        render();
      }
      return;
    }
    if (k === 'start') { startRun(); return; }
    if (k === 'perk') { buyPerk(el.getAttribute('data-k')); return; }
    if (k === 'exch') { exchangeBadge(el.getAttribute('data-id')); return; }
    if (k === 'party') {
      pickerSlot = Number(el.getAttribute('data-i'));
      if (!(pickerSlot >= 0 && pickerSlot <= 2)) pickerSlot = 0;
      pickerCamp = 'all';
      pickerFam = 'all';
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

  doc.addEventListener('visibilitychange', function () {
    try { if (doc.hidden && doc.getElementById('p2Layer')) savePlay(); } catch (e) { /* 静默 */ }
  });
  w.addEventListener('pagehide', function () {
    try { if (doc.getElementById('p2Layer')) savePlay(); } catch (e) { /* 静默 */ }
  });

  // ==================== 对外导出 ====================
  w.TycoonPlay = {
    version: 3,
    open: openGame,
    close: closeGame,
    isOpen: function () { return opened; },
    handleBack: handleBack,
    syncEntry: updateDot,
    exchangeBadge: exchangeBadge,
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
