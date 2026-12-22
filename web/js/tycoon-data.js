/* tycoon-data.js — 星樱商业街物语（二次元模拟经营 × 模型抽卡深度联动数值表）
 * 硬约束：严格 ES2019（兼容 Android WebView / Chrome 91+ 与 file:///android_asset/）。
 */
(function (w) {
  'use strict';

  // ==================== 1. 七大二次元看板娘家族设定（对齐 px-pool.js） ====================
  var FAMILIES = {
    Doubao: {
      id: 'Doubao',
      name: '豆包',
      tag: '料理元气娘',
      specialty: 'food',
      specName: '美食料理业态',
      color: '#ff6b8b',
      defaultPx: 'ref-doubao',
      lines: [
        '“店长早上好呀！刚出炉的舒芙蕾松饼，第一口先喂给你——啊~♡”',
        '“哼哼，只要有本大厨在，整条街的香味都能飘过三个路口！”',
        '“账本算累了吗？我熬了蜜桃银耳羹，喝完再一起巡店吧♪”',
        '“最喜欢看店长数金币时亮晶晶的眼神啦，今天也要大卖特卖！”'
      ]
    },
    Claude: {
      id: 'Claude',
      name: '克劳德娘',
      tag: '文艺眼镜娘',
      specialty: 'culture',
      specName: '文创书咖业态',
      color: '#c084fc',
      defaultPx: 'ref-claude',
      lines: [
        '“午安，店长。手冲咖啡的水温刚刚好在92度，要边看财报边品尝吗？”',
        '“二楼同人新刊的陈列动线我已经优化过了，客单价提升了三成哦。”',
        '“别靠这么近看账单啦…眼镜都要起雾了…咳，下季度企划请过目。”',
        '“能和店长一起把这条冷清老街经营成文化圣地，是我最珍贵的篇章♡”'
      ]
    },
    DeepSeek: {
      id: 'DeepSeek',
      name: '鲸鱼娘',
      tag: '治愈女仆姬',
      specialty: 'maid',
      specName: '女仆茶饮业态',
      color: '#38bdf8',
      defaultPx: 'ref-deepseek',
      lines: [
        '“欢迎归来，主人大人♡ 深海特调海盐冰茶已经为您冰镇好啦~”',
        '“呼呼…摸头的话女仆发带会歪掉的…不过如果是店长的话，再摸一下也可以哦。”',
        '“夜班便利店和茶餐厅的库存我都盘点妥当了，请安心交给我吧。”',
        '“无论股市风浪多大，鲸语都会一直陪在店长身边护航的♪”'
      ]
    },
    Gemini: {
      id: 'Gemini',
      name: '双子娘',
      tag: '傲娇双子偶像',
      specialty: 'idol',
      specName: '潮玩演艺业态',
      color: '#fbbf24',
      defaultPx: 'ref-gemini',
      lines: [
        '“喵哼~才不是特意在事务所门口等你呢！只是顺便占卜一下今日客流罢了！”',
        '“星盘显示今天九宫格彩票有紫微星闪耀哦…赚到星钻记得给我换新衣服！”',
        '“全息剧场的应援荧光海超漂亮的，店长今晚必须坐第一排C位看我演出★”',
        '“喵呜？！突然送草莓大福干嘛…好啦好啦，本喵封你为终身专属制作人♡”'
      ]
    },
    ChatGPT: {
      id: 'ChatGPT',
      name: '白龙娘',
      tag: '全能会长姬',
      specialty: 'tech',
      specName: '科技旗舰业态',
      color: '#34d399',
      defaultPx: 'ref-gpt',
      lines: [
        '“商业街各街区现金流运转正常！店长，这是我为您整理的最优扩建路线。”',
        '“身为首席秘书，无论是电玩城赛事还是CBD并购谈判，我绝不会让您失望！”',
        '“龙角是很敏感的地方啦…在办公室里请保持店长的威严…下班后再说♡”',
        '“从街角早点摊到千亿级天穹双子塔，我们的商业神话才刚刚开始！”'
      ]
    },
    GPT: {
      id: 'GPT',
      name: '白龙娘',
      tag: '天才机关师',
      specialty: 'tech',
      specName: '科技旗舰业态',
      color: '#2dd4bf',
      defaultPx: 'ref-gpt',
      lines: [
        '“收银自动化与全息橱窗校准完毕，预计坪效提升百分之四十二点七。”',
        '“创投市场的K线波动我已经建模追踪了，抓住+8%止盈点就能稳拿星钻。”',
        '“店长的直觉总是能超越我的算法推演…这就是所谓的‘羁绊参数’吗？”',
        '“发条核心温度上升中…只要在店长身边，算力就会无限超频呢♡”'
      ]
    },
    Qwen: {
      id: 'Qwen',
      name: '千问大小姐',
      tag: '国风高定大小姐',
      specialty: 'fashion',
      specName: '音像高定业态',
      color: '#a78bfa',
      defaultPx: 'ref-qwen',
      lines: [
        '“流云织锦，霓裳羽衣。店长你看这季橱窗的新款汉服洋装可还入眼？”',
        '“买手店的贵宾沙龙已经满座了，大家都在打听幕后老板是谁呢~”',
        '“执子之手，共筑繁华…咳，这是新谱的商业街宣传曲词，不许笑我！”',
        '“千金散尽还复来，有我在为你掌管高定街区，尽管放手去开拓新版图吧♡”'
      ]
    }
  };

  // 新形象沿用同一业态的经营规则，保留独立家族用于羁绊计数。
  var specialties = {
    GPT:['Grok','Seed','Chip','Code','Lab'], Qwen:['Ink','Mistral','Forest'],
    DeepSeek:['Kimi','Llama','Aqua'], Claude:['GLM','Ernie','Perplexity','Library','Office','Paint'],
    Doubao:['Parcel','Summit'], Gemini:['MiniMax','Film','Director','Photo','Music','Solar']
  };
  Object.keys(specialties).forEach(function (base) {
    specialties[base].forEach(function (fam) {
      FAMILIES[fam] = Object.assign({}, FAMILIES[base], {
        id:fam, name:(w.PX_CHAR && w.PX_CHAR[fam]) || fam,
        defaultPx: (['Grok','Seed','Mistral','Kimi','Llama','GLM','Ernie','Perplexity','MiniMax'].indexOf(fam) >= 0 ? 'ref-' : 'orig-') + fam.toLowerCase()
      });
    });
  });
  // ==================== 2. 抽卡角色 → 驻店店员数值换算规则 ====================
  // 基础稀有度驻店加成 + 智能分(0~100)系数 + 专精契合加成 + 特训升星倍率
  // 数值设计原则（v1.1.6 平衡修订）：
  //  1) 所有加成（店员/招牌品/羁绊/奇物/秘书）在同一个【加成池】里【相加】，只与等级线性、里程碑翻倍相乘，杜绝多层连乘滚雪球；
  //  2) 单店店员加成总和走软上限曲线 softCap(sum, 4.0)：堆再多角色也最多约 +400%；
  //  3) 热力/祭典是限时临时加成，与加成池分开且上限固定。
  var CARD_BALANCE = {
    rarityBase: { R: 0.05, SR: 0.12, SSR: 0.24, UR: 0.44 },       // 单卡驻店基础加成
    scoreSlope: { R: 0.0006, SR: 0.0012, SSR: 0.0024, UR: 0.0040 }, // 每点模型智能分额外加成
    matchBonus: { R: 0.05, SR: 0.09, SSR: 0.15, UR: 0.25 },        // 家族业态对口额外加成
    starMultStep: 0.11,   // 特训每升1星（最高5★），该卡总加成 ×(1 + 0.11*(star-1))，5★ = ×1.44
    staffSoftCap: 4.0,    // 单店店员加成总和软上限（+400%，平滑递减绝不失控）
    saveDiscPerCard: 0.05, // 单卡「省钱」轴最高可减免升级费 5%
    saveDiscCap: 0.42,     // 升级费减免总上限（含奇物10级）
    starCosts: [0, 18, 42, 95, 210] // 1->2★: 18钻, 2->3★: 42钻, 3->4★: 95钻, 4->5★: 210钻
  };

  // 纯函数公式：游戏与离线测算脚本共用，避免两边数值不一致
  // ★ 全局平滑节奏标定（2026-12 全面重构）：彻底消除几十天纯挂机墙，同时杜绝跳街；1~4街 1.5~3.5 天通往终局秘境，7街银河幻梦回廊 1~2 周深度成长
  var LEVEL_SCALE_SLOPE = 0.50;
  var RELIC_MAX_LV = 10;
  var CALC = {
    cardBonus: function (rarity, score, stars, matched) {
      var cb = CARD_BALANCE, r = cb.rarityBase[rarity] != null ? rarity : 'R';
      var base = cb.rarityBase[r] + Math.max(0, Math.min(100, score || 0)) * cb.scoreSlope[r];
      if (matched) base += cb.matchBonus[r];
      return base * (1 + (Math.max(1, stars || 1) - 1) * cb.starMultStep);
    },
    softCap: function (x, cap) { return cap * (1 - Math.exp(-Math.max(0, x) / cap)); },
    levelScale: function (lv) { return 1 + (lv - 1) * LEVEL_SCALE_SLOPE; },
    // pool = 招牌品 + 软封顶后的店员 + 羁绊 + 奇物(全局/业态) + 秘书；temp = 热力/祭典临时加成
    shopGps: function (baseGps, lv, msMult, pool, temp) {
      return baseGps * CALC.levelScale(lv) * msMult * (1 + pool) * (1 + temp);
    }
  };

  // 星钻兑换 model-hub 原生抽卡包价格表（打通 game.js 的 S.packs！）
  var PACK_SHOP = [
    { id: 'basic_3', name: '基础补充包 ×3', desc: '快速扩充商业街打工看板娘阵容', costDia: 12, give: { basic: 3 }, badge: '热销', color: '#8a94a6', openKey: 'basic' },
    { id: 'v_google', name: 'Google 星语猫姬包 ×1', desc: '定向抽取双子偶像/潮玩专精看板娘', costDia: 32, give: { v: { Google: 1 } }, badge: '定向', color: '#fbbf24', openKey: 'v', vendor: 'Google' },
    { id: 'v_deepseek', name: 'DeepSeek 鲸语女仆包 ×1', desc: '定向抽取深海女仆/茶饮专精看板娘', costDia: 32, give: { v: { DeepSeek: 1 } }, badge: '定向', color: '#38bdf8', openKey: 'v', vendor: 'DeepSeek' },
    { id: 'v_openai', name: 'OpenAI 白金龙娘包 ×1', desc: '定向抽取科技旗舰专精看板娘', costDia: 32, give: { v: { OpenAI: 1 } }, badge: '定向', color: '#34d399', openKey: 'v', vendor: 'OpenAI' },
    { id: 'v_anthropic', name: 'Anthropic 赭墨书灵包 ×1', desc: '定向抽取文创书咖专精看板娘', costDia: 32, give: { v: { Anthropic: 1 } }, badge: '定向', color: '#c084fc', openKey: 'v', vendor: 'Anthropic' },
    { id: 'sr_1', name: 'SR 精英保底卡包 ×1', desc: '必出 SR 及以上高加成主力店长！', costDia: 68, give: { sr: 1 }, badge: '保底SR', color: '#3b82f6', openKey: 'sr' },
    { id: 'ssr_1', name: 'SSR 璀璨保底卡包 ×1', desc: '必出 SSR/UR 王牌主理人（单卡驻店 +30% 起）！', costDia: 188, give: { ssr: 1 }, badge: '王牌SSR', color: '#f59e0b', openKey: 'ssr' },
    { id: 'ur_1', name: 'UR 神谕传说卡包 ×1', desc: '稀有度最高的 UR 神卡直通！单卡驻店 +55% 起！', costDia: 460, give: { ur: 1 }, badge: '传说UR', color: '#ec4899', openKey: 'ur' }
  ];

  // 七大家族集结共鸣（抽卡收集满指定家族人数自动激活商业街永久光环！）
  var FAMILY_BONDS = [
    { id: 'fb_food', name: '🍰 蜜糖烟火料理盟', fams: ['Doubao', 'DeepSeek'], needEach: 1, bonusPct: 0.12, desc: '拥有至少1名番茄小厨与1名鲸语系角色：全街营收 +12%' },
    { id: 'fb_acg', name: '🎤 秋叶原偶像书咖组', fams: ['Gemini', 'Claude'], needEach: 1, bonusPct: 0.15, desc: '拥有至少1名星语猫姬与1名赭墨书灵系角色：全街营收 +15%' },
    { id: 'fb_cyber', name: '⚡ 翡翠白金双子塔', fams: ['ChatGPT', 'GPT', 'Qwen'], needEach: 1, bonusPct: 0.22, desc: '集齐白金龙娘、翡翠织思、紫云灵各1名：全街营收 +22%' },
    { id: 'fb_ssr3', name: '👑 璀璨看板娘天团', minSSRPlus: 3, bonusPct: 0.30, desc: '图鉴拥有至少 3 张 SSR/UR 角色：全街营收 +30%' },
    { id: 'fb_ur1', name: '🌈 神谕降临商业帝国', minUR: 1, bonusPct: 0.50, desc: '图鉴拥有至少 1 张 UR 传说角色：全街营收 +50%' }
  ];

  // ==================== 3. 五大商铺街区 × 35 家二次元商铺 + 每街一座「传世伟大建筑」 ====================
  var DISTRICTS = [
    { id: 'sakura', name: '樱花通学街', sub: '学园烟火与治愈日常', unlockCost: 0, reqPrev: 0, accent: '#ff5c8d', particle: 'sakura' },
    { id: 'akiba', name: '秋叶霓虹街', sub: '二次元圣地与偶像狂欢', unlockCost: 11520, reqPrev: 5, accent: '#38bdf8', particle: 'neon' },
    { id: 'harajuku', name: '原宿潮玩大道', sub: '洛丽塔甜点与街头时尚', unlockCost: 1474560, reqPrev: 5, accent: '#a855f7', particle: 'sakura' },
    { id: 'skyline', name: '星穹中央CBD', sub: '云端摩天旗舰与财阀核心', unlockCost: 188743680, reqPrev: 5, accent: '#f59e0b', particle: 'star' },
    { id: 'lantern', name: '星海灯会水街', sub: '免造店互动街区：祈愿放天灯 · 炼金配方图鉴 · 秘宝竞拍与夜巡入口', unlockCost: 0, reqPrev: 0, isLantern: true, accent: '#f59e0b', particle: 'lantern' },
    { id: 'citadel', name: '星钻秘境', sub: '星核星钻圣塔 · 周边晶脉共鸣', unlockCost: 0, reqPrev: 0, isCitadel: true, accent: '#38bdf8', particle: 'citadel' },
    { id: 'cosmos', name: '银河幻梦回廊', sub: '浮空极光星穹 · 终极神殿商业大道', unlockCost: 540000000000, reqPrev: 0, reqDistrict: 'citadel', accent: '#c084fc', particle: 'cosmos' }
  ];

  // 五大商铺街区专属「传世伟大建筑」（比普通店铺更宏伟华丽，仅加成所在街区的 7 家商铺，进入加算池杜绝膨胀）
  var WONDERS = {
    sakura: {
      id: 'w_sakura', district: 'sakura', icon: '🏯', name: '千年樱皇天守阁',
      sub: '三层朱金御殿 · 樱海灯火中枢',
      desc: '矗立于樱花通学街制高点的三层御殿天守，盛放千年神樱护佑整条通学街客流暴涨！',
      tile: 'sakura', img: 'assets/tycoon/wonder_sakura.png', accent: '#f43f5e', glow: 'rgba(251, 113, 133, 0.38)',
      reqShops: 3, costs: [4200, 15000, 55000, 200000, 710000], bonuses: [0.25, 0.55, 0.90, 1.35, 2.00]
    },
    akiba: {
      id: 'w_akiba', district: 'akiba', icon: '🗼', name: '赛博星穹电波塔',
      sub: '全息翼冠旗舰 · 霓虹声浪中枢',
      desc: '秋叶霓虹街核心的赛博电波圣塔，悬浮全息星翼向全城广播二次元潮流信号！',
      tile: 'akiba', img: 'assets/tycoon/wonder_akiba.png', accent: '#38bdf8', glow: 'rgba(56, 189, 248, 0.42)',
      reqShops: 3, costs: [540000, 1950000, 7000000, 25000000, 90000000], bonuses: [0.25, 0.55, 0.90, 1.35, 2.00]
    },
    harajuku: {
      id: 'w_harajuku', district: 'harajuku', icon: '🎠', name: '幻梦星光旋转宫殿',
      sub: '粉金水晶穹顶 · 游园童话地标',
      desc: '原宿潮玩大道花园正中的洛丽塔水晶旋转宫殿，每一圈流光都吸引全城潮人慕名打卡！',
      tile: 'harajuku', img: 'assets/tycoon/wonder_harajuku.png', accent: '#ec4899', glow: 'rgba(244, 114, 182, 0.40)',
      reqShops: 3, costs: [69000000, 250000000, 900000000, 3200000000, 11600000000], bonuses: [0.25, 0.55, 0.90, 1.35, 2.00]
    },
    skyline: {
      id: 'w_skyline', district: 'skyline', icon: '🏛️', name: '白金天穹星仪圣殿',
      sub: '云端黄金浑天仪 · 财阀帝国之冠',
      desc: '悬浮于星穹中央 CBD 云巅的黄金浑天仪圣殿，执掌跨次元商业帝国的终极荣光！',
      tile: 'skyline', img: 'assets/tycoon/wonder_skyline.png', accent: '#f59e0b', glow: 'rgba(251, 191, 36, 0.44)',
      reqShops: 3, costs: [8850000000, 32000000000, 115000000000, 415000000000, 1480000000000], bonuses: [0.25, 0.55, 0.90, 1.35, 2.00]
    },
    cosmos: {
      id: 'w_cosmos', district: 'cosmos', icon: '🌌', name: '银河星穹大圣堂',
      sub: '浮空极光星轨圣殿 · 幻梦回廊之冠',
      desc: '矗立于银河幻梦回廊浮空圣岛的星轨彩窗大圣堂，巨型黄金星仪流转极光，为整条七街倾注星海盛世客流！',
      tile: 'cosmos', img: 'assets/tycoon/wonder_cosmos.png', accent: '#c084fc', glow: 'rgba(192, 132, 252, 0.46)',
      reqShops: 3, costs: [98000000000000, 350000000000000, 1270000000000000, 4580000000000000, 16500000000000000], bonuses: [0.35, 0.75, 1.25, 1.90, 2.80]
    }
  };

  // ==================== 3.5 第六街区「星钻秘境」唯一星钻圣塔 + 6处周边配饰地形 + 星钻换金 ====================
  var CITADEL_CFG = {
    reqTowerLv: 50,          // 解锁条件①：第四街区最后一家店铺「白金龙冕商业双子塔」升至 Lv.50
    reqWonderLv: 5,          // 解锁条件②：前四大商铺街区全部 4 座伟大建筑均升至满级 Lv.5
    reqHardNightClear: true, // 解锁条件③：通关「🔥 困难难度 · 星樱幽巷夜巡」第 12 层首领！
    building: {
      id: 'citadel_spire',
      icon: '💎',
      name: '星核星钻圣塔',
      sub: '浮空星矿圣殿 · 精炼星钻',
      desc: '矗立于浮空星钻秘境中央的圣殿，分 5 阶段注资建成后持续精炼 💎 星钻。',
      img: 'assets/tycoon/citadel_tower.png',
      totalCost: 300000000000000, // 累计投入 300 万亿金币正式落成（约 12~14 小时稳态收益）
      stages: [
        { name: '星盘基座奠基', need: 15000000000000,  desc: '锚定浮空秘境晶核基座' },
        { name: '晶脉聚能柱架设', need: 50000000000000,  desc: '架设四象星钻导能柱' },
        { name: '棱镜星穹合拢', need: 110000000000000, desc: '拼合折射苍穹晶体穹顶' },
        { name: '星核能量灌注', need: 200000000000000, desc: '注入高能星海源流' },
        { name: '星核圣塔终极落成', need: 300000000000000, desc: '正式激活，源源不断精炼💎星钻！' }
      ],
      baseDiaPerHour: 8.0,    // 基础产钻速率：8 💎/小时
      baseVaultCap: 32,       // 基础储钻池上限：32 💎（4 小时满池）
      baseOfflineEff: 0.70    // 基础离线/后台产钻效率：70%
    },
    ornaments: [
      {
        id: 'o_spring', icon: '💧', name: '苍穹晶脉涌泉',
        img: 'assets/tycoon/orn_spring.png', slotIdx: 0, accent: '#38bdf8',
        effect: 'rate', vals: [0.18, 0.36, 0.60],
        costs: [60000000000000, 220000000000000, 780000000000000],
        desc: '晶脉涌泉滋养圣塔地基，圣塔产钻速率提升'
      },
      {
        id: 'o_prism', icon: '🔮', name: '星芒折射棱镜阵',
        img: 'assets/tycoon/orn_prism.png', slotIdx: 1, accent: '#a855f7',
        effect: 'rate', vals: [0.18, 0.36, 0.60],
        costs: [75000000000000, 280000000000000, 960000000000000],
        desc: '三棱星晶折射星光，圣塔产钻速率提升'
      },
      {
        id: 'o_vault', icon: '🏦', name: '晶穹储钻秘库',
        img: 'assets/tycoon/orn_vault.png', slotIdx: 2, accent: '#0ea5e9',
        effect: 'cap', vals: [16, 36, 68],
        costs: [50000000000000, 180000000000000, 620000000000000],
        desc: '扩展浮空晶库容积，大幅提高圣塔储钻池上限'
      },
      {
        id: 'o_halo', icon: '🌠', name: '陨星共振仪',
        img: 'assets/tycoon/orn_halo.png', slotIdx: 3, accent: '#ec4899',
        effect: 'crit', vals: [0.12, 0.24, 0.40],
        costs: [90000000000000, 340000000000000, 1200000000000000],
        desc: '每次精炼出星钻时有概率触发「双倍晶暴」额外 +1 💎'
      },
      {
        id: 'o_garden', icon: '🌺', name: '星露浮空花坛',
        img: 'assets/tycoon/orn_garden.png', slotIdx: 4, accent: '#f472b6',
        effect: 'offline', vals: [0.12, 0.22, 0.30],
        costs: [55000000000000, 200000000000000, 700000000000000],
        desc: '星露结界稳固时空，后台/离线产钻效率最高达 100%'
      },
      {
        id: 'o_obelisk', icon: '⚡', name: '天穹聚能方尖碑',
        img: 'assets/tycoon/orn_obelisk.png', slotIdx: 5, accent: '#fbbf24',
        effect: 'rate', vals: [0.24, 0.48, 0.78],
        costs: [140000000000000, 520000000000000, 1800000000000000],
        desc: '终极聚能方尖碑林，巨幅拔高圣塔精炼星钻速率'
      }
    ]
  };

  var DIA_GOLD_EXCHANGE = {
    dailyDiaCap: 600,
    tiers: [
      { id: 'dg_small',  icon: '💰', name: '应急流转金袋', dia: 10,  gpsSec: 900,   minGold: 15000,  badge: '15分钟产金', desc: '灵活换金周转，适合随时补齐升级差额' },
      { id: 'dg_medium', icon: '💼', name: '商业扩建基金', dia: 50,  gpsSec: 5100,  minGold: 85000,  badge: '85分钟(+13%)', desc: '性价比进阶，加速新铺与奇观扩建' },
      { id: 'dg_large',  icon: '👑', name: '财阀星钻注资', dia: 180, gpsSec: 19800, minGold: 320000, badge: '5.5小时(+22%)', desc: '大额财阀注资，冲刺高阶里程碑与秘境圣塔！' }
    ]
  };

  // 第五街区「星光炼金茶吧」原料与隐藏配方图鉴（10种秘制特调）
  var LANTERN_INGS = [
    { id: 'sakura', icon: '🌸', name: '樱瓣露' },
    { id: 'moon', icon: '🌙', name: '月光蜜' },
    { id: 'star', icon: '⭐', name: '星尘糖' },
    { id: 'matcha', icon: '🍵', name: '宇治茶' },
    { id: 'berry', icon: '🍓', name: '雪顶莓' },
    { id: 'crystal', icon: '🔮', name: '紫晶冰' }
  ];
  var LANTERN_RECIPES = [
    { key: 'berry+moon+sakura', icon: '🍧', name: '初恋樱月雪冰', tier: 2, desc: '永久全街 +2% · 首发现送金币大赏', reward: 'gold' },
    { key: 'matcha+moon+sakura', icon: '🍵', name: '京都夜樱玉露', tier: 2, desc: '永久全街 +2% · 首发现送秘书伴手礼', reward: 'gift' },
    { key: 'crystal+moon+star', icon: '🌌', name: '银河星海特调', tier: 3, desc: '传说秘饮！永久 +2% · 首发现送刮卡礼券', reward: 'voucher' },
    { key: 'berry+sakura+star', icon: '🧁', name: '星樱草莓芭菲', tier: 2, desc: '永久全街 +2% · 首发现送金币大赏', reward: 'gold' },
    { key: 'crystal+matcha+star', icon: '🧪', name: '翠星炼金灵露', tier: 3, desc: '传说秘饮！永久 +2% · 首发现送奇物盲盒', reward: 'box' },
    { key: 'berry+crystal+moon', icon: '🍷', name: '紫夜莓果月酿', tier: 2, desc: '永久全街 +2% · 首发现送尽调情报卡', reward: 'intel' },
    { key: 'matcha+sakura+star', icon: '🍡', name: '流萤抹茶团子饮', tier: 2, desc: '永久全街 +2% · 首发现送秘书伴手礼', reward: 'gift' },
    { key: 'crystal+sakura+star', icon: '✨', name: '幻樱星晶苏打', tier: 3, desc: '传说秘饮！永久 +2% · 首发现送刮卡礼券', reward: 'voucher' },
    { key: 'berry+matcha+moon', icon: '🍮', name: '月影宇治莓布丁', tier: 2, desc: '永久全街 +2% · 首发现送金币大赏', reward: 'gold' },
    { key: 'crystal+matcha+moon', icon: '🏮', name: '灯会夜岚长明茶', tier: 3, desc: '镇街绝品！永久 +2% · 首发现送奇物盲盒', reward: 'box' }
  ];

  // ★ 等级里程碑：每 25 级一档（Lv10~250），每档收益飞跃清晰可感，不再前期无感或后期卡死！
  var MILESTONES = [
    { lv: 10, mult: 1.5, label: '萌系扩建 ×1.5' },
    { lv: 25, mult: 2.1, label: '圣地巡礼打卡点 ×2.1' },
    { lv: 50, mult: 2.8, label: '都市传说旗舰 ×2.8' },
    { lv: 75, mult: 3.5, label: '次元商业奇迹 ×3.5' },
    { lv: 100, mult: 4.5, label: '星樱百年老铺 ×4.5' },
    { lv: 125, mult: 5.2, label: '秋叶原圣域 ×5.2' },
    { lv: 150, mult: 6.0, label: '原宿潮流地标 ×6.0' },
    { lv: 175, mult: 6.8, label: '云端旗舰中心 ×6.8' },
    { lv: 200, mult: 7.5, label: '星穹商业帝国 ×7.5' },
    { lv: 225, mult: 8.5, label: '银河幻梦共同体 ×8.5' },
    { lv: 250, mult: 12.0, label: '星渊万象之巅 ×12' }
  ];

  var SHOPS = [
    // 第一街区：樱花通学街（7家一店一形定制立绘）
    { id: 's_soy', district: 'sakura', arch: 's_soy', prop: '🥛', cat: 'food', catLabel: '美食料理', name: '朝露豆乳早点屋', sub: '樱花虾烧麦 · 现磨热豆乳', buyCost: 120, upgBase: 60, upgGrow: 1.132, slots: 2, roof: '#ff6b8b', wall: '#fff5f7', sign: '#be123c', showcasePx: 'ref-doubao',
      products: [{ id: 'p1', name: '冰镇樱花豆乳', lv: 5, cost: 390, mult: 0.35 }, { id: 'p2', name: '金丝流沙蟹黄包', lv: 15, cost: 2040, mult: 0.60 }] },
    { id: 's_mart', district: 'sakura', arch: 's_mart', prop: '24H', cat: 'maid', catLabel: '女仆茶饮', name: '星辉24H次元便利', sub: '痛包联动饭团 · 深夜关东煮', buyCost: 240, upgBase: 120, upgGrow: 1.132, slots: 2, roof: '#14b8a6', wall: '#f0fdfa', sign: '#0f766e', showcasePx: 'ref-deepseek',
      products: [{ id: 'p1', name: '限定吧唧盲袋食玩', lv: 5, cost: 780, mult: 0.36 }, { id: 'p2', name: '爆汁芝士炸鸡串', lv: 15, cost: 4080, mult: 0.62 }] },
    { id: 's_tako', district: 'sakura', arch: 's_tako', prop: '🐙', cat: 'food', catLabel: '美食料理', name: '梦境章鱼烧屋台', sub: '脆皮流心丸子 · 舞动木鱼花', buyCost: 480, upgBase: 230, upgGrow: 1.132, slots: 2, roof: '#fb923c', wall: '#fff7ed', sign: '#c2410c', showcasePx: 'ref-doubao',
      products: [{ id: 'p1', name: '明太子芝士章鱼烧', lv: 5, cost: 1500, mult: 0.38 }, { id: 'p2', name: '祭典特大铁板章鱼烧', lv: 15, cost: 7820, mult: 0.65 }] },
    { id: 's_cafe', district: 'sakura', arch: 's_cafe', prop: '🐱', cat: 'culture', catLabel: '文创书咖', name: '猫耳手冲洋果子店', sub: '3D立体猫爪拉花 · 舒芙蕾', buyCost: 960, upgBase: 460, upgGrow: 1.132, slots: 2, roof: '#a855f7', wall: '#faf5ff', sign: '#6b21a8', showcasePx: 'ref-claude',
      products: [{ id: 'p1', name: '肉垫棉花糖冰拿铁', lv: 5, cost: 2990, mult: 0.40 }, { id: 'p2', name: '宇治抹茶千层蛋糕', lv: 15, cost: 15600, mult: 0.68 }] },
    { id: 's_ramen', district: 'sakura', arch: 's_ramen', prop: '🍜', cat: 'food', catLabel: '美食料理', name: '红莲炙烧豚骨拉面', sub: '十二小时浓汤 · 特盛叉烧', buyCost: 1920, upgBase: 920, upgGrow: 1.132, slots: 3, roof: '#ea580c', wall: '#fff7ed', sign: '#9a3412', showcasePx: 'ref-doubao',
      products: [{ id: 'p1', name: '黑蒜油流心溏心蛋', lv: 5, cost: 5980, mult: 0.42 }, { id: 'p2', name: '大胃王挑战地狱拉面', lv: 15, cost: 31300, mult: 0.72 }] },
    { id: 's_crepe', district: 'sakura', arch: 's_crepe', prop: '🍓', cat: 'food', catLabel: '美食料理', name: '蜜糖魔法可丽饼车', sub: '北海道鲜奶油 · 草莓雪山', buyCost: 3840, upgBase: 1840, upgGrow: 1.132, slots: 3, roof: '#ec4899', wall: '#fdf2f8', sign: '#9d174d', showcasePx: 'ref-gemini',
      products: [{ id: 'p1', name: '焦糖布丁草莓可丽饼', lv: 5, cost: 12000, mult: 0.44 }, { id: 'p2', name: '闪耀金箔蜜桃芭菲', lv: 15, cost: 62600, mult: 0.75 }] },
    { id: 's_matcha', district: 'sakura', arch: 's_matcha', prop: '🍵', cat: 'maid', catLabel: '女仆茶饮', name: '和风抹茶枯山水茶寮', sub: '京都石磨抹茶 · 樱花和果子', buyCost: 7680, upgBase: 3690, upgGrow: 1.132, slots: 3, roof: '#10b981', wall: '#ecfdf5', sign: '#065f46', showcasePx: 'ref-qwen',
      products: [{ id: 'p1', name: '雪顶白玉抹茶拿铁', lv: 5, cost: 24000, mult: 0.46 }, { id: 'p2', name: '季节限定樱花羊羹盒', lv: 15, cost: 125000, mult: 0.78 }] },

    // 第二街区：秋叶霓虹街（7家一店一形定制赛博建筑）
    { id: 's_gashapon', district: 'akiba', arch: 's_gashapon', prop: '🔮', cat: 'idol', catLabel: '潮玩演艺', name: '幻梦一番赏扭蛋城', sub: '五百台发光扭蛋 · 隐藏手办', buyCost: 15400, upgBase: 7390, upgGrow: 1.132, slots: 3, roof: '#8b5cf6', wall: '#f5f3ff', sign: '#4c1d95', showcasePx: 'ref-gemini',
      products: [{ id: 'p1', name: 'Last赏等身景品池', lv: 5, cost: 48000, mult: 0.48 }, { id: 'p2', name: '原型师亲签GK雕像', lv: 15, cost: 251000, mult: 0.80 }] },
    { id: 's_vinyl', district: 'akiba', arch: 's_vinyl', prop: '💿', cat: 'fashion', catLabel: '音像高定', name: '霓裳ACG黑胶音像馆', sub: '绝版动画OST · 全息试听舱', buyCost: 30700, upgBase: 14700, upgGrow: 1.132, slots: 3, roof: '#6366f1', wall: '#eef2ff', sign: '#312e81', showcasePx: 'ref-qwen',
      products: [{ id: 'p1', name: '人气声优亲签特典盘', lv: 5, cost: 95600, mult: 0.50 }, { id: 'p2', name: '24K镀金纪念黑胶', lv: 15, cost: 500000, mult: 0.82 }] },
    { id: 's_ita', district: 'akiba', arch: 's_ita', prop: '🎀', cat: 'culture', catLabel: '文创书咖', name: '痛包吧唧手作工坊', sub: '定制闪底徽章 · 痛包扎板室', buyCost: 61400, upgBase: 29500, upgGrow: 1.132, slots: 3, roof: '#f472b6', wall: '#fdf2f8', sign: '#831843', showcasePx: 'ref-claude',
      products: [{ id: 'p1', name: '镭射双闪应援吧唧', lv: 5, cost: 192000, mult: 0.52 }, { id: 'p2', name: '透明丝带限定大痛包', lv: 15, cost: 1000000, mult: 0.85 }] },
    { id: 's_maid', district: 'akiba', arch: 's_maid', prop: '💖', cat: 'maid', catLabel: '女仆茶饮', name: '心跳魔法女仆茶餐厅', sub: '萌萌爱心蛋包饭 · 应援Live', buyCost: 123000, upgBase: 59000, upgGrow: 1.132, slots: 4, roof: '#f43f5e', wall: '#fff1f2', sign: '#881337', showcasePx: 'ref-deepseek',
      products: [{ id: 'p1', name: '番茄酱现场手绘魔法', lv: 5, cost: 384000, mult: 0.54 }, { id: 'p2', name: '周末限定女仆打Call舞台', lv: 15, cost: 2010000, mult: 0.88 }] },
    { id: 's_manga', district: 'akiba', arch: 's_manga', prop: '📚', cat: 'culture', catLabel: '文创书咖', name: '万象同人漫画圣殿', sub: '六层漫画书海 · 原画展廊', buyCost: 246000, upgBase: 118000, upgGrow: 1.132, slots: 4, roof: '#0ea5e9', wall: '#f0f9ff', sign: '#0c4a6e', showcasePx: 'ref-claude',
      products: [{ id: 'p1', name: '名家设定集豪华礼盒', lv: 5, cost: 767000, mult: 0.56 }, { id: 'p2', name: '夏Comi同人首发专柜', lv: 15, cost: 4010000, mult: 0.90 }] },
    { id: 's_voice', district: 'akiba', arch: 's_voice', prop: '🎙️', cat: 'idol', catLabel: '潮玩演艺', name: '次元声优录音咖啡厅', sub: '透明隔音直播间 · ASMR特调', buyCost: 492000, upgBase: 236000, upgGrow: 1.132, slots: 4, roof: '#c084fc', wall: '#faf5ff', sign: '#581c87', showcasePx: 'ref-gemini',
      products: [{ id: 'p1', name: '声优晚安语音纪念卡', lv: 5, cost: 1530000, mult: 0.58 }, { id: 'p2', name: '线下广播剧公开收录票', lv: 15, cost: 8020000, mult: 0.94 }] },
    { id: 's_arcade', district: 'akiba', arch: 's_arcade', prop: '🕹️', cat: 'tech', catLabel: '科技旗舰', name: '极光全息音游电玩城', sub: '次世代体感框体 · 抓娃娃海', buyCost: 983000, upgBase: 472000, upgGrow: 1.132, slots: 4, roof: '#06b6d4', wall: '#ecfeff', sign: '#164e63', showcasePx: 'ref-gpt',
      products: [{ id: 'p1', name: '八键全息音游联机舱', lv: 5, cost: 3070000, mult: 0.60 }, { id: 'p2', name: '全街区格斗赏金联赛', lv: 15, cost: 16000000, mult: 0.96 }] },

    // 第三街区：原宿潮玩大道（7家一店一形定制马卡龙童话建筑）
    { id: 's_lolita', district: 'harajuku', arch: 's_lolita', prop: '👗', cat: 'fashion', catLabel: '音像高定', name: '洛丽塔星纱洋装屋', sub: '蕾丝茶会裙 · 定制双马尾丝带', buyCost: 1970000, upgBase: 946000, upgGrow: 1.132, slots: 4, roof: '#ec4899', wall: '#fdf2f8', sign: '#831843', showcasePx: 'ref-qwen',
      products: [{ id: 'p1', name: '星夜银河柄OP茶会裙', lv: 5, cost: 6150000, mult: 0.62 }, { id: 'p2', name: '手作珍珠蕾丝阳伞', lv: 15, cost: 32200000, mult: 0.98 }] },
    { id: 's_souffle', district: 'harajuku', arch: 's_souffle', prop: '🥞', cat: 'food', catLabel: '美食料理', name: '棉花糖云朵舒芙蕾', sub: '现烤抖臀松饼 · 梦幻彩虹冰', buyCost: 3930000, upgBase: 1890000, upgGrow: 1.132, slots: 4, roof: '#fb7185', wall: '#fff1f2', sign: '#9f1239', showcasePx: 'ref-doubao',
      products: [{ id: 'p1', name: '白桃乌龙云朵舒芙蕾', lv: 5, cost: 12300000, mult: 0.64 }, { id: 'p2', name: '限定独角兽极光圣代', lv: 15, cost: 64300000, mult: 1.02 }] },
    { id: 's_photo', district: 'harajuku', arch: 's_photo', prop: '📸', cat: 'culture', catLabel: '文创书咖', name: '胶片拍立得照相馆', sub: '大头贴涂鸦亭 · 复古JK写真', buyCost: 7860000, upgBase: 3770000, upgGrow: 1.132, slots: 4, roof: '#38bdf8', wall: '#f0f9ff', sign: '#075985', showcasePx: 'ref-claude',
      products: [{ id: 'p1', name: '闪粉边框限定拍立得', lv: 5, cost: 24500000, mult: 0.66 }, { id: 'p2', name: '双人Coser摄影棚精修', lv: 15, cost: 128000000, mult: 1.05 }] },
    { id: 's_shiba', district: 'harajuku', arch: 's_shiba', prop: '🐕', cat: 'maid', catLabel: '女仆茶饮', name: '柴犬软萌宠物咖啡', sub: '豆柴迎宾天团 · 宠物拉花拿铁', buyCost: 15700000, upgBase: 7540000, upgGrow: 1.132, slots: 4, roof: '#f59e0b', wall: '#fffbeb', sign: '#92400e', showcasePx: 'ref-deepseek',
      products: [{ id: 'p1', name: '柴犬屁股造型奶油包', lv: 5, cost: 49000000, mult: 0.68 }, { id: 'p2', name: 'VIP撸狗包厢下午茶', lv: 15, cost: 256000000, mult: 1.08 }] },
    { id: 's_nail', district: 'harajuku', arch: 's_nail', prop: '💅', cat: 'fashion', catLabel: '音像高定', name: '霓虹星钻美甲沙龙', sub: '二次元手绘穿戴甲 · 蝴蝶结钻饰', buyCost: 31500000, upgBase: 15100000, upgGrow: 1.132, slots: 4, roof: '#d946ef', wall: '#fdf4ff', sign: '#701a75', showcasePx: 'ref-qwen',
      products: [{ id: 'p1', name: '极光猫眼手绘痛甲', lv: 5, cost: 98200000, mult: 0.70 }, { id: 'p2', name: '偶像舞台全套造型设计', lv: 15, cost: 513000000, mult: 1.12 }] },
    { id: 's_jazz', district: 'harajuku', arch: 's_jazz', prop: '🎷', cat: 'idol', catLabel: '潮玩演艺', name: '黑胶爵士微醺音乐吧', sub: '夜间Live驻唱 · 无酒精星空特调', buyCost: 62900000, upgBase: 30200000, upgGrow: 1.132, slots: 4, roof: '#6366f1', wall: '#eef2ff', sign: '#312e81', showcasePx: 'ref-gemini',
      products: [{ id: 'p1', name: '蓝月光气泡星空莫吉托', lv: 5, cost: 196000000, mult: 0.72 }, { id: 'p2', name: '黑胶DJ限定主题派对', lv: 15, cost: 1030000000, mult: 1.15 }] },
    { id: 's_aroma', district: 'harajuku', arch: 's_aroma', prop: '🕯️', cat: 'culture', catLabel: '文创书咖', name: '星空手作香薰博物馆', sub: '角色印象香水 · 永生花蜡烛', buyCost: 126000000, upgBase: 60500000, upgGrow: 1.132, slots: 4, roof: '#8b5cf6', wall: '#f5f3ff', sign: '#4c1d95', showcasePx: 'ref-claude',
      products: [{ id: 'p1', name: '本命角色印象调香瓶', lv: 5, cost: 393000000, mult: 0.74 }, { id: 'p2', name: '星空水晶永生花礼盒', lv: 15, cost: 2060000000, mult: 1.18 }] },

    // 第四街区：星穹中央CBD（7家一店一形定制白金摩天殿堂）
    { id: 's_couture', district: 'skyline', arch: 's_couture', prop: '👑', cat: 'fashion', catLabel: '音像高定', name: '紫阙流云高定买手馆', sub: '新国风高定 · 洛丽塔秀场', buyCost: 252000000, upgBase: 121000000, upgGrow: 1.132, slots: 4, roof: '#a855f7', wall: '#faf5ff', sign: '#3b0764', showcasePx: 'ref-qwen',
      products: [{ id: 'p1', name: '时装周联名华服胶囊', lv: 5, cost: 787000000, mult: 0.76 }, { id: 'p2', name: '财阀千金私享试衣沙龙', lv: 15, cost: 4110000000, mult: 1.20 }] },
    { id: 's_onsen', district: 'skyline', arch: 's_onsen', prop: '♨️', cat: 'maid', catLabel: '女仆茶饮', name: '云端温泉星空旅馆', sub: '高空无边汤池 · 怀石早茶', buyCost: 503000000, upgBase: 241000000, upgGrow: 1.132, slots: 4, roof: '#0ea5e9', wall: '#f0f9ff', sign: '#0c4a6e', showcasePx: 'ref-deepseek',
      products: [{ id: 'p1', name: '樱花露天私汤套房', lv: 5, cost: 1570000000, mult: 0.78 }, { id: 'p2', name: '顶层极光星空水疗SPA', lv: 15, cost: 8190000000, mult: 1.24 }] },
    { id: 's_vtuber', district: 'skyline', arch: 's_vtuber', prop: '🎤', cat: 'idol', catLabel: '潮玩演艺', name: '星耀虚拟歌姬巨蛋', sub: '裸眼全息舞台 · 万人星海', buyCost: 1010000000, upgBase: 485000000, upgGrow: 1.132, slots: 5, roof: '#ec4899', wall: '#fdf2f8', sign: '#500724', showcasePx: 'ref-gemini',
      products: [{ id: 'p1', name: '1对1全息握手会通道', lv: 5, cost: 3150000000, mult: 0.80 }, { id: 'p2', name: '跨年全球同步付费Live', lv: 15, cost: 16500000000, mult: 1.28 }] },
    { id: 's_vr', district: 'skyline', arch: 's_vr', prop: '🥽', cat: 'tech', catLabel: '科技旗舰', name: '星尘虚拟实境巨幕影院', sub: '全感官沉浸放映 · 零重力座椅', buyCost: 2010000000, upgBase: 965000000, upgGrow: 1.132, slots: 5, roof: '#14b8a6', wall: '#f0fdfa', sign: '#115e59', showcasePx: 'ref-gpt',
      products: [{ id: 'p1', name: '4D全息动画剧场首映厅', lv: 5, cost: 6270000000, mult: 0.82 }, { id: 'p2', name: '脑机潜行番剧体验舱', lv: 15, cost: 32800000000, mult: 1.32 }] },
    { id: 's_kaiseki', district: 'skyline', arch: 's_kaiseki', prop: '🍣', cat: 'food', catLabel: '美食料理', name: '赤霞云顶怀石料亭', sub: '百层夜景枯山水 · Omakase', buyCost: 4030000000, upgBase: 1930000000, upgGrow: 1.132, slots: 5, roof: '#ef4444', wall: '#fef2f2', sign: '#450a0a', showcasePx: 'ref-doubao',
      products: [{ id: 'p1', name: '蓝鳍大腹黑松露寿司', lv: 5, cost: 12500000000, mult: 0.84 }, { id: 'p2', name: '云端天守阁主厨私宴', lv: 15, cost: 65600000000, mult: 1.36 }] },
    { id: 's_arena', district: 'skyline', arch: 's_arena', prop: '🏆', cat: 'tech', catLabel: '科技旗舰', name: '翡翠天工全息电竞中心', sub: '世界赛总主场 · 悬浮巨幕', buyCost: 8050000000, upgBase: 3860000000, upgGrow: 1.132, slots: 5, roof: '#10b981', wall: '#ecfdf5', sign: '#022c22', showcasePx: 'ref-gpt',
      products: [{ id: 'p1', name: '冠军战队联名神经外设', lv: 5, cost: 25100000000, mult: 0.86 }, { id: 'p2', name: '全球总决赛独家转播席', lv: 15, cost: 131000000000, mult: 1.40 }] },
    { id: 's_tower', district: 'skyline', arch: 's_tower', prop: '✦', cat: 'tech', catLabel: '科技旗舰', name: '白金龙冕商业双子塔', sub: '跨次元商业帝国最高中枢', buyCost: 16100000000, upgBase: 7730000000, upgGrow: 1.132, slots: 5, roof: '#f59e0b', wall: '#fffbeb', sign: '#451a03', showcasePx: 'ref-gpt',
      products: [{ id: 'p1', name: '空中浮岛免税名品长廊', lv: 5, cost: 50200000000, mult: 0.90 }, { id: 'p2', name: '次元商业联合交易所总部', lv: 15, cost: 263000000000, mult: 1.48 }] },

    // 第七街区：银河幻梦回廊（开启第六街区「星钻秘境」后解锁 · 7家终极高收益浮空星穹神殿商铺！）
    { id: 's_star_tea', district: 'cosmos', arch: 's_star_tea', prop: '🌙', cat: 'maid', catLabel: '女仆茶饮', name: '月影星露茶会阁', sub: '月光结晶花茶 · 悬浮星尘玛德琳', buyCost: 1210000000000, upgBase: 581000000000, upgGrow: 1.132, slots: 5, roof: '#c084fc', wall: '#faf5ff', sign: '#4c1d95', showcasePx: 'ref-deepseek',
      products: [{ id: 'p1', name: '新月银露冰萃花茶', lv: 5, cost: 3780000000000, mult: 0.95 }, { id: 'p2', name: '银河浮空三层星尘下午茶', lv: 15, cost: 19800000000000, mult: 1.55 }] },
    { id: 's_aurora_bake', district: 'cosmos', arch: 's_aurora_bake', prop: '🥐', cat: 'food', catLabel: '美食料理', name: '极光云朵烘焙工坊', sub: '流星焦糖可颂 · 银河冰晶慕斯', buyCost: 2780000000000, upgBase: 1330000000000, upgGrow: 1.132, slots: 5, roof: '#f472b6', wall: '#fdf2f8', sign: '#831843', showcasePx: 'ref-doubao',
      products: [{ id: 'p1', name: '流金星陨酥皮可颂', lv: 5, cost: 8650000000000, mult: 1.00 }, { id: 'p2', name: '极光幻彩流心星空蛋糕', lv: 15, cost: 45200000000000, mult: 1.62 }] },
    { id: 's_astral_lib', district: 'cosmos', arch: 's_astral_lib', prop: '📖', cat: 'culture', catLabel: '文创书咖', name: '星海幻想魔导书馆', sub: '浮空光绘原画集 · 星轨占卜塔罗', buyCost: 6390000000000, upgBase: 3070000000000, upgGrow: 1.132, slots: 5, roof: '#6366f1', wall: '#eef2ff', sign: '#312e81', showcasePx: 'ref-claude',
      products: [{ id: 'p1', name: '全息金箔星海原画典藏', lv: 5, cost: 20000000000000, mult: 1.05 }, { id: 'p2', name: '十二星宫浮空魔导塔罗匣', lv: 15, cost: 104000000000000, mult: 1.70 }] },
    { id: 's_nebula_silk', district: 'cosmos', arch: 's_nebula_silk', prop: '🦋', cat: 'fashion', catLabel: '音像高定', name: '星云霓羽高定沙龙', sub: '极光星纱礼裙 · 水晶蝶翼头饰', buyCost: 14700000000000, upgBase: 7060000000000, upgGrow: 1.132, slots: 5, roof: '#e879f9', wall: '#fdf4ff', sign: '#701a75', showcasePx: 'ref-qwen',
      products: [{ id: 'p1', name: '星云流光幻彩星纱长裙', lv: 5, cost: 45900000000000, mult: 1.10 }, { id: 'p2', name: '银河女王高定星钻冠冕', lv: 15, cost: 240000000000000, mult: 1.78 }] },
    { id: 's_celest_opera', district: 'cosmos', arch: 's_celest_opera', prop: '🎼', cat: 'idol', catLabel: '潮玩演艺', name: '天穹星籁全息歌剧院', sub: '穹顶交响歌姬 · 万人星河应援', buyCost: 33800000000000, upgBase: 16200000000000, upgGrow: 1.132, slots: 5, roof: '#38bdf8', wall: '#f0f9ff', sign: '#0c4a6e', showcasePx: 'ref-gemini',
      products: [{ id: 'p1', name: '星穹交响全息独奏包厢', lv: 5, cost: 105000000000000, mult: 1.15 }, { id: 'p2', name: '跨星系歌姬巡回盛典季票', lv: 15, cost: 551000000000000, mult: 1.85 }] },
    { id: 's_chrono_lab', district: 'cosmos', arch: 's_chrono_lab', prop: '⏳', cat: 'tech', catLabel: '科技旗舰', name: '时空齿轮星象工坊', sub: '黄金星仪机芯 · 次元跃迁怀表', buyCost: 77700000000000, upgBase: 37300000000000, upgGrow: 1.132, slots: 5, roof: '#fbbf24', wall: '#fffbeb', sign: '#78350f', showcasePx: 'ref-gpt',
      products: [{ id: 'p1', name: '微型悬浮黄金浑天星仪', lv: 5, cost: 242000000000000, mult: 1.20 }, { id: 'p2', name: '时空折跃限量星辰怀表', lv: 15, cost: 1270000000000000, mult: 1.92 }] },
    { id: 's_dream_palace', district: 'cosmos', arch: 's_dream_palace', prop: '🌌', cat: 'tech', catLabel: '科技旗舰', name: '幻梦星渊万象穹顶', sub: '银河商业终极圣殿 · 群星冠冕中心', buyCost: 179000000000000, upgBase: 85900000000000, upgGrow: 1.132, slots: 5, roof: '#a855f7', wall: '#faf5ff', sign: '#3b0764', showcasePx: 'ref-gpt',
      products: [{ id: 'p1', name: '星渊浮岛云端免税星廊', lv: 5, cost: 558000000000000, mult: 1.28 }, { id: 'p2', name: '银河万象商业联盟最高议厅', lv: 15, cost: 2920000000000000, mult: 2.10 }] }
  ];

  // ★ 全局平滑回本节奏：由 PAYBACK_BASE_SEC、PAYBACK_GROW 与 PAYBACK_CAP_SEC 共同标定（杜绝后期几十天卡墙！）
  var PAYBACK_BASE_SEC = 160, PAYBACK_GROW = 1.21, PAYBACK_CAP_SEC = 42000;
  function priceShops() {
    SHOPS.forEach(function (s, i) {
      var pb = Math.min(PAYBACK_CAP_SEC, PAYBACK_BASE_SEC * Math.pow(PAYBACK_GROW, i));
      s.baseGps = Math.max(0.8, Math.round((s.buyCost / pb) * 100) / 100);
    });
  }
  priceShops();

  function useClassicPrices() {
    // 各行依次是开店价、升级基价、升级倍率、两种商品研发费。
    var classic = {
      s_soy: [120, 65, 1.21, 620, 4800],
      s_mart: [680, 340, 1.215, 3400, 26000],
      s_tako: [3400, 1650, 1.22, 16800, 128000],
      s_cafe: [15500, 7400, 1.225, 76000, 560000],
      s_ramen: [68000, 32000, 1.23, 330000, 2400000],
      s_crepe: [260000, 122000, 1.23, 1250000, 9200000],
      s_matcha: [920000, 430000, 1.235, 4400000, 32000000],
      s_gashapon: [2200000, 1050000, 1.24, 10800000, 78000000],
      s_vinyl: [8500000, 4000000, 1.24, 42000000, 310000000],
      s_ita: [32000000, 15000000, 1.245, 155000000, 1150000000],
      s_maid: [115000000, 54000000, 1.25, 560000000, 4100000000],
      s_manga: [410000000, 192000000, 1.25, 2000000000, 14500000000],
      s_voice: [1450000000, 680000000, 1.255, 7200000000, 52000000000],
      s_arcade: [5200000000, 2450000000, 1.26, 25500000000, 185000000000],
      s_lolita: [12000000000, 5600000000, 1.26, 58000000000, 420000000000],
      s_souffle: [42000000000, 19500000000, 1.265, 205000000000, 1500000000000],
      s_photo: [148000000000, 69000000000, 1.265, 720000000000, 5200000000000],
      s_shiba: [520000000000, 245000000000, 1.27, 2550000000000, 18500000000000],
      s_nail: [1850000000000, 860000000000, 1.27, 9000000000000, 65000000000000],
      s_jazz: [6500000000000, 3050000000000, 1.275, 31500000000000, 230000000000000],
      s_aroma: [23000000000000, 10800000000000, 1.275, 112000000000000, 820000000000000],
      s_couture: [58000000000000, 27000000000000, 1.28, 280000000000000, 2100000000000000],
      s_onsen: [210000000000000, 98000000000000, 1.28, 1020000000000000, 7500000000000000],
      s_vtuber: [750000000000000, 350000000000000, 1.285, 3650000000000000, 26500000000000000],
      s_vr: [2700000000000000, 1260000000000000, 1.285, 13200000000000000, 96000000000000000],
      s_kaiseki: [9800000000000000, 4600000000000000, 1.29, 48000000000000000, 350000000000000000],
      s_arena: [36000000000000000, 16800000000000000, 1.29, 175000000000000000, 1280000000000000000],
      s_tower: [135000000000000000, 63000000000000000, 1.3, 660000000000000000, 4800000000000000000]
    };
    SHOPS.forEach(function (shop) {
      var row = classic[shop.id];
      if (!row) return;
      shop.buyCost = row[0]; shop.upgBase = row[1]; shop.upgGrow = row[2];
      shop.products[0].cost = row[3]; shop.products[1].cost = row[4];
    });
    var fees = { akiba: 480000, harajuku: 240000000, skyline: 160000000000 };
    DISTRICTS.forEach(function (d) { if (fees[d.id]) d.unlockCost = fees[d.id]; });
    MILESTONES = [
      { lv: 10, mult: 1.45, label: '萌系扩建 ×1.45' },
      { lv: 25, mult: 1.65, label: '圣地巡礼打卡点 ×1.65' },
      { lv: 50, mult: 1.90, label: '都市传说旗舰 ×1.9' },
      { lv: 100, mult: 2.30, label: '次元商业奇迹 ×2.3' }
    ];
    LEVEL_SCALE_SLOPE = 0.28;
    PAYBACK_BASE_SEC = 58; PAYBACK_GROW = 1.29;
    priceShops();
    w.TycoonData.MILESTONES = MILESTONES;
    w.TycoonData.PAYBACK_BASE_SEC = PAYBACK_BASE_SEC;
    w.TycoonData.PAYBACK_GROW = PAYBACK_GROW;
    QUESTS.forEach(function (q) {
      if (q.id === 'q4') q.desc = '任意商铺达到 Lv.10（激活 ×1.45 里程碑）';
      if (q.id === 'q10') q.desc = '任意商铺达到 Lv.25（激活 ×1.65 里程碑）';
    });
  }

  // ==================== 4. 彩票系统（星钻来源①） ====================
  var SCRATCH_CFG = {
    maxStock: 5,
    baseRestockSec: 32,
    baseCost: 120,
    gpsCostMult: 10,
    extraPickFactor: 0.60
  };

  var LOTTO_EMBLEMS = [
    { id: 'sakura', icon: '🌸', name: '樱之印' },
    { id: 'neko', icon: '🐱', name: '星猫徽' },
    { id: 'whale', icon: '🐋', name: '鲸语纹' },
    { id: 'dragon', icon: '👑', name: '龙姬冠' },
    { id: 'book', icon: '📖', name: '书灵章' },
    { id: 'cloud', icon: '☁️', name: '紫云符' }
  ];

  var LOTTO_CFG = {
    intervalSec: 70,
    baseCost: 240,
    gpsCostMult: 16,
    tiers: {
      0: { goldMult: 0.40, dia: 2, label: '阳光参与奖 (保底2💎)' },
      1: { goldMult: 1.50, dia: 8, label: '三等奖 · 命中1枚!' },
      2: { goldMult: 3.50, dia: 24, label: '二等奖 · 命中2枚!!' },
      3: { goldMult: 10.0, dia: 85, label: '🏆 商业街特等头奖 · 三枚全中!!!' }
    }
  };

  // ==================== 5. 次元创投交易所 & 路演尽调（星钻来源②） ====================
  var STOCKS = [
    { id: 'st_food', code: 'TOMA·01', name: '番茄料理餐饮集团', sector: '餐饮消费', base: 100, vol: 0.068, color: '#ff6b8b' },
    { id: 'st_acg', code: 'NEKO·02', name: '星猫ACG演艺传媒', sector: '偶像文娱', base: 185, vol: 0.120, color: '#fbbf24' },
    { id: 'st_tech', code: 'DRGN·03', name: '白金全息智造重工', sector: '前沿科技', base: 330, vol: 0.175, color: '#34d399' },
    { id: 'st_reit', code: 'WHAL·04', name: '深海商业地产信托', sector: '高息地产', base: 240, vol: 0.052, color: '#38bdf8' }
  ];

  var STOCK_NEWS = [
    { stockId: 'st_food', bias: 0.09, text: '📰 快讯：学园祭美食街客流创纪录，【番茄料理餐饮集团】全线门店爆满！' },
    { stockId: 'st_food', bias: -0.07, text: '📰 快讯：北海道奶油原料短期提价，【番茄料理餐饮集团】毛利小幅承压。' },
    { stockId: 'st_acg', bias: 0.13, text: '📰 热搜：星语猫姬新单曲登顶榜首，【星猫ACG演艺传媒】周边预售秒罄！' },
    { stockId: 'st_acg', bias: -0.10, text: '📰 快讯：剧场版宣发档期微调，【星猫ACG演艺传媒】出现获利盘回吐。' },
    { stockId: 'st_tech', bias: 0.17, text: '📰 重磅：新一代全息框体芯片量产突破，【白金全息智造重工】获百亿订单！' },
    { stockId: 'st_tech', bias: -0.15, text: '📰 预警：算力模组运输延迟，【白金全息智造重工】短线剧烈震荡！' },
    { stockId: 'st_reit', bias: 0.07, text: '📰 快讯：核心商圈租金回报率上调，【深海商业地产信托】获机构长线增持。' },
    { stockId: 'st_reit', bias: -0.05, text: '📰 快讯：街区景观翻新预算计提，【深海商业地产信托】温和盘整。' }
  ];

  var PITCHES = [
    { title: '猫耳自动拉花咖啡机', founder: '机关学徒·小葵', sec: 42, good: '专利奶泡控制极稳，连锁咖啡店签约意向强烈', trap: '加热泵核心元件寿命虚标，量产必遭退货潮' },
    { title: '全息痛车夜间巡游巴士', founder: '应援团长·真昼', sec: 48, good: '三大虚拟歌姬事务所联合授权，预售票一票难求', trap: '夜间景观照明牌照未获批，随时面临停运罚款' },
    { title: '二次元谷子防伪鉴定柜', founder: '收藏家·凛太郎', sec: 38, good: '精准识别初版徽章与色纸，二手盲盒店刚需采购', trap: '图像训练库盗用争议，存在下架赔偿风险' },
    { title: '深夜女仆无人自助便利仓', founder: '极客少女·零音', sec: 45, good: '语音互动体验极佳，写字楼夜间坪效翻三倍', trap: '冷链温控模块功耗失控，电费吞噬全部利润' }
  ];

  // ==================== 6. 新增玩法：次元远征团（长线轻度挂机 · 5~30分钟高回报，助力 10 级奇物养成！） ====================
  var EXPEDITIONS = [
    { id: 'exp_market', name: '秋叶原复古旧货市集', sub: '搜寻绝版街机零件与奇物盲盒', sec: 300,  recFam: 'Gemini',   minScore: 60,  goldGpsMult: 240,  relicBoxes: 1, relicChance: 1.0,  bonusBoxChance: 0.30, giftChance: 0.85, voucherChance: 0.70, icon: '🏮' },
    { id: 'exp_ranch',  name: '北海道云端奶油牧场', sub: '采购特级乳源与甜点好感伴手礼', sec: 600,  recFam: 'Doubao',   minScore: 110, goldGpsMult: 540,  relicBoxes: 2, relicChance: 1.0,  bonusBoxChance: 0.40, giftChance: 1.0,  voucherChance: 0.85, icon: '🥛' },
    { id: 'exp_ruins',  name: '深海珊瑚数据档案馆', sub: '打捞上古商业秘卷与创投尽调情报', sec: 1200, recFam: 'DeepSeek', minScore: 170, goldGpsMult: 1200, relicBoxes: 2, relicChance: 1.0,  bonusBoxChance: 0.60, giftChance: 0.90, intelChance: 1.0, icon: '🫧' },
    { id: 'exp_runway', name: '星穹巴黎高定巡礼周', sub: '顶级买手考察，满载传说奇物而归', sec: 1800, recFam: 'Qwen',     minScore: 240, goldGpsMult: 2100, relicBoxes: 3, relicChance: 1.0,  bonusBoxChance: 0.65, giftChance: 1.0,  voucherChance: 1.0, intelChance: 0.80, icon: '✨' }
  ];

  // ==================== 7. 新增玩法：12件镇店奇物陈列馆（上限开放至 Lv.10 满阶！） ====================
  var RELICS = [
    { id: 'r_neko', icon: '🐱', name: '鎏金招财三花猫', effectType: 'global_gps', valPerLv: 0.12, desc: '每级使全商业街总营收 +12%（满10级 +120%）' },
    { id: 'r_crt', icon: '🕹️', name: '初代CRT音游街机', effectType: 'fever_dur', valPerLv: 3.5, desc: '每级使 FEVER 狂欢持续时间延长 +3.5 秒（满10级 +35秒）' },
    { id: 'r_tea', icon: '🍵', name: '紫砂流云茶海', effectType: 'upg_discount', valPerLv: 0.028, desc: '每级使所有商铺升级费用降低 -2.8%（满10级 -28%）' },
    { id: 'r_radar', icon: '📡', name: '星象水晶探宝仪', effectType: 'scratch_cd', valPerLv: 2, desc: '每级使九宫格刮刮乐补货时间缩短 -2 秒（满10级 -20秒）' },
    { id: 'r_ticker', icon: '📟', name: '翡翠高频行情机', effectType: 'stock_threshold', valPerLv: 0.0045, desc: '每级使股票止盈产钻门槛降低 -0.45%（满10级低至 3.5%）' },
    { id: 'r_watch', icon: '⏱️', name: '女仆长的银怀表', effectType: 'offline_cap', valPerLv: 0.12, desc: '每级使离线结算效率 +12%、上限 +6 小时（满10级 220% · 84小时）' },
    { id: 'r_pen', icon: '🖋️', name: '漫画家亲签金笔', effectType: 'tip_mult', valPerLv: 0.25, desc: '每级使点击巡店小费收益提升 +25%（满10级 +250%）' },
    { id: 'r_music', icon: '🎼', name: '全息歌姬八音盒', effectType: 'fest_mult', valPerLv: 0.22, desc: '每级使商业祭典期间的爆发倍率额外 +0.22x（满10级 +2.2x）' },
    { id: 'r_ladle', icon: '🍜', name: '百年豚骨秘传汤杓', effectType: 'cat_food', valPerLv: 0.18, desc: '每级使【美食料理】业态商铺营收 +18%（满10级 +180%）' },
    { id: 'r_ribbon', icon: '🎀', name: '心跳蕾丝女仆头饰', effectType: 'cat_maid', valPerLv: 0.18, desc: '每级使【女仆茶饮】业态商铺营收 +18%（满10级 +180%）' },
    { id: 'r_glow', icon: '🪄', name: '超新星荧光应援棒', effectType: 'cat_idol', valPerLv: 0.18, desc: '每级使【潮玩演艺】业态商铺营收 +18%（满10级 +180%）' },
    { id: 'r_core', icon: '💠', name: '白金龙脉算力棱镜', effectType: 'cat_tech', valPerLv: 0.18, desc: '每级使【科技旗舰】业态商铺营收 +18%（满10级 +180%）' }
  ];

  // ==================== 8. 五大商铺街区专属主题祭典 & 秘书好感礼物 ====================
  var FESTIVALS = [
    { id: 'f_sweet',    district: 'sakura',   icon: '🌸', name: '春日樱花甜品美食祭', targetCats: ['food', 'maid'],             mult: 2.3, durSec: 50, cdSec: 85,  costGpsSec: 22, rewardGoldSec: 90,  judge: '大胃王偶像·小春',   goalClicks: 8,  desc: '【樱花通学街专属】50秒内美食/女仆茶饮营收 +130%！接待满8次赢评委金奖（90秒金币 + 奇物盲盒×1 + 伴手礼×1）！' },
    { id: 'f_acg',      district: 'akiba',    icon: '⚡', name: '仲夏秋叶原同人狂欢展', targetCats: ['culture', 'idol'],         mult: 2.4, durSec: 50, cdSec: 90,  costGpsSec: 25, rewardGoldSec: 110, judge: '知名同人画师·月咏', goalClicks: 10, desc: '【秋叶霓虹街专属】50秒内文创/潮玩演艺营收 +140%！接待满10次赢评委金奖（110秒金币 + 奇物盲盒×2 + 礼券×1）！' },
    { id: 'f_harajuku', district: 'harajuku', icon: '🎀', name: '原宿洛丽塔游园嘉年华', targetCats: ['fashion', 'maid'],         mult: 2.5, durSec: 50, cdSec: 90,  costGpsSec: 28, rewardGoldSec: 130, judge: '甜心主理人·露娜',   goalClicks: 10, desc: '【原宿潮玩大道专属】50秒内音像高定/女仆茶饮营收 +150%！接待满10次赢评委金奖（130秒金币 + 奇物盲盒×2 + 礼券×1 + 伴手礼×1）！' },
    { id: 'f_cyber',    district: 'skyline',  icon: '👑', name: '星夜云端高定科技峰会', targetCats: ['tech', 'fashion'],         mult: 2.6, durSec: 50, cdSec: 95,  costGpsSec: 30, rewardGoldSec: 150, judge: '财阀大小姐·辉夜',   goalClicks: 12, desc: '【星穹中央CBD专属】50秒内科技/音像高定营收 +160%！接待满12次赢评委金奖（150秒金币 + 奇物盲盒×2 + 尽调情报卡×1）！' },
    { id: 'f_cosmos',   district: 'cosmos',   icon: '🌌', name: '银河极光星梦大典',   targetCats: ['tech', 'fashion', 'idol'], mult: 2.8, durSec: 50, cdSec: 95,  costGpsSec: 32, rewardGoldSec: 180, judge: '星渊女皇·塞勒涅',   goalClicks: 12, desc: '【银河幻梦回廊专属】50秒内科技/高定/演艺营收 +180%！接待满12次赢评委金奖（180秒金币 + 奇物盲盒×3 + 礼券×1 + 情报卡×1）！' }
  ];

  var GIFTS = [
    { id: 'g_daifuku', icon: '🍓', name: '草莓雪媚娘大福', exp: 25, desc: '甜滋滋的少女心茶点（好感 +25）' },
    { id: 'g_ribbon', icon: '🎀', name: '哥特丝绒发带', exp: 55, desc: '精致的手工定制饰品（好感 +55）' },
    { id: 'g_vinyl', icon: '💿', name: '初版烫金纪念黑胶', exp: 110, desc: '极具收藏价值的限定礼物（好感 +110）' }
  ];

  // ==================== 9. 商会委托（44条 · 全程对齐新版平滑收益曲线 + 覆盖七街与10级奇物） ====================
  var QUESTS = [
    { id: 'q1',  title: '星樱商店街开张！', desc: '盘下并开业第 1 家商铺', type: 'shops', need: 1, gold: 120, voucher: 1, relicBox: 1, fever: 35 },
    { id: 'q2',  title: '看板娘上岗执勤', desc: '指派至少 1 位抽卡角色入驻商铺打工', type: 'assigned', need: 1, gold: 240, goldSec: 60, voucher: 1, giftId: 'g_daifuku', fever: 40 },
    { id: 'q3',  title: '首款招牌爆品出炉', desc: '任意商铺升至 Lv.5 并研发招牌品', type: 'max_lv', need: 5, gold: 450, goldSec: 75, intel: 1, relicBox: 1, fever: 45 },
    { id: 'q4',  title: '萌系店面扩建突破', desc: '任意商铺达到 Lv.10（激活 ×1.5 里程碑）', type: 'max_lv', need: 10, gold: 1500, goldSec: 90, voucher: 2, giftId: 'g_ribbon', fever: 50 },
    { id: 'q5',  title: '首次次元远征归来', desc: '派遣闲置看板娘完成 1 次远征探索', type: 'exp_done', need: 1, gold: 800, goldSec: 120, relicBox: 2, voucher: 1, fever: 50 },
    { id: 'q6',  title: '樱花通学街制霸', desc: '累计开业满 4 家商铺，筹备进军秋叶霓虹街', type: 'shops', need: 4, gold: 680, goldSec: 90, voucher: 2, intel: 1, fever: 60 },
    { id: 'q7',  title: '祭典企划主理人', desc: '成功举办并拿下 1 次主题商业祭典评委金奖', type: 'fest_win', need: 1, gold: 2000, goldSec: 150, relicBox: 2, giftId: 'g_vinyl', fever: 75 },
    { id: 'q8',  title: '秘书心动羁绊', desc: '将首席秘书娘好感度提升至 Lv.3', type: 'sec_lv', need: 3, gold: 3200, goldSec: 180, voucher: 2, relicBox: 2, fever: 80 },
    { id: 'q9',  title: '秋叶原霓虹大亨', desc: '累计开业满 8 家二次元商铺', type: 'shops', need: 8, gold: 9500, goldSec: 120, voucher: 2, intel: 2, relicBox: 2, fever: 85 },
    { id: 'q10', title: '圣地巡礼网红名店', desc: '任意商铺达到 Lv.25（激活 ×2.1 里程碑）', type: 'max_lv', need: 25, gold: 18000, goldSec: 150, voucher: 3, relicBox: 2, giftId: 'g_vinyl', fever: 90 },
    { id: 'q11', title: '看板娘扩编令', desc: '累计指派 10 位抽卡角色入驻商铺打工', type: 'assigned', need: 10, gold: 12000, goldSec: 210, voucher: 2, relicBox: 2, fever: 90 },
    { id: 'q12', title: '樱花末店名匠', desc: '将一街末店【和风抹茶枯山水茶寮】升至 Lv.25', type: 'shop_lv', shopId: 's_matcha', need: 25, gold: 220000, goldSec: 180, voucher: 2, relicBox: 2, giftId: 'g_daifuku', fever: 95 },
    { id: 'q13', title: '秋叶原全街贯通', desc: '累计开业满 12 家二次元商铺', type: 'shops', need: 12, gold: 140000, goldSec: 180, voucher: 3, intel: 2, relicBox: 2, fever: 100 },
    { id: 'q14', title: '远征团常备化', desc: '累计完成 5 次次元远征探索', type: 'exp_done', need: 5, gold: 25000, goldSec: 270, voucher: 3, intel: 1, relicBox: 3, fever: 100 },
    { id: 'q15', title: '祭典常客主理人', desc: '累计拿下 3 次主题商业祭典评委金奖', type: 'fest_win', need: 3, gold: 45000, goldSec: 300, voucher: 3, intel: 2, relicBox: 3, giftId: 'g_ribbon', fever: 100 },
    { id: 'q16', title: '秘书默契升温', desc: '将首席秘书娘好感度提升至 Lv.5', type: 'sec_lv', need: 5, gold: 75000, goldSec: 330, voucher: 3, intel: 2, relicBox: 3, fever: 100 },
    { id: 'q17', title: '秋叶原旗舰传奇', desc: '将二街末店【极光全息音游电玩城】升至 Lv.25', type: 'shop_lv', shopId: 's_arcade', need: 25, gold: 26000000, goldSec: 240, voucher: 4, intel: 2, relicBox: 3, fever: 100 },
    { id: 'q18', title: '原宿潮玩大道制霸', desc: '累计开业满 16 家二次元商铺', type: 'shops', need: 16, gold: 2200000, goldSec: 240, voucher: 4, intel: 2, relicBox: 3, fever: 100 },
    { id: 'q19', title: '王牌店员满编', desc: '累计指派 30 位抽卡角色入驻商铺打工', type: 'assigned', need: 30, gold: 500000, goldSec: 420, voucher: 4, intel: 2, relicBox: 4, giftId: 'g_vinyl', fever: 100 },
    { id: 'q20', title: '原宿潮流地标', desc: '将三街末店【星空手作香薰博物馆】升至 Lv.25', type: 'shop_lv', shopId: 's_aroma', need: 25, gold: 3200000000, goldSec: 300, voucher: 4, intel: 3, relicBox: 4, fever: 100 },
    { id: 'q21', title: '远征老手', desc: '累计完成 15 次次元远征探索', type: 'exp_done', need: 15, gold: 1000000, goldSec: 540, voucher: 4, intel: 3, relicBox: 4, giftId: 'g_vinyl', fever: 100 },
    { id: 'q22', title: '星穹 CBD 半数入驻', desc: '累计开业满 20 家二次元商铺', type: 'shops', need: 20, gold: 35000000, goldSec: 300, voucher: 4, intel: 3, relicBox: 4, fever: 100 },
    { id: 'q23', title: '祭典金牌操盘手', desc: '累计拿下 10 次主题商业祭典评委金奖', type: 'fest_win', need: 10, gold: 2000000, goldSec: 600, voucher: 5, intel: 3, relicBox: 4, fever: 100 },
    { id: 'q24', title: '秘书知己羁绊', desc: '将首席秘书娘好感度提升至 Lv.8', type: 'sec_lv', need: 8, gold: 3500000, goldSec: 660, voucher: 5, intel: 3, relicBox: 4, giftId: 'g_vinyl', fever: 100 },
    { id: 'q25', title: '星穹双子初成', desc: '将四街末店【白金龙冕商业双子塔】升至 Lv.25', type: 'shop_lv', shopId: 's_tower', need: 25, gold: 400000000000, goldSec: 420, voucher: 5, intel: 4, relicBox: 5, fever: 100 },
    { id: 'q26', title: '百席阵容', desc: '累计指派 60 位抽卡角色入驻商铺打工', type: 'assigned', need: 60, gold: 8000000, goldSec: 780, voucher: 5, intel: 4, relicBox: 5, fever: 100 },
    { id: 'q27', title: '二十八店大满贯前夜', desc: '累计开业满 24 家二次元商铺', type: 'shops', need: 24, gold: 600000000, goldSec: 420, voucher: 5, intel: 4, relicBox: 5, giftId: 'g_vinyl', fever: 100 },
    { id: 'q28', title: '双子塔云巅扩建', desc: '将四街末店【白金龙冕商业双子塔】升至 Lv.50', type: 'shop_lv', shopId: 's_tower', need: 50, gold: 8500000000000, goldSec: 600, voucher: 6, intel: 5, relicBox: 6, fever: 100 },
    { id: 'q29', title: '远征传奇', desc: '累计完成 40 次次元远征探索', type: 'exp_done', need: 40, gold: 20000000, goldSec: 960, voucher: 6, intel: 5, relicBox: 6, fever: 100 },
    { id: 'q30', title: '半街精锐达标', desc: '全商业街至少 14 家商铺均达到 Lv.75', type: 'count_lv', targetLv: 75, need: 14, gold: 15000000000000, goldSec: 1800, voucher: 7, intel: 5, relicBox: 6, giftId: 'g_vinyl', fever: 100 },
    { id: 'q31', title: '秘书满级羁绊', desc: '将首席秘书娘好感度提升至 Lv.10（满级）', type: 'sec_lv', need: 10, gold: 50000000, goldSec: 1200, voucher: 7, intel: 5, relicBox: 6, fever: 100 },
    { id: 'q32', title: '二十八店全街开业', desc: '累计开业满 28 家二次元商铺（前四大街区全开）', type: 'shops', need: 28, gold: 6500000000, goldSec: 600, voucher: 7, intel: 5, relicBox: 6, giftId: 'g_vinyl', fever: 100 },
    { id: 'q33', title: '祭典传奇主理人', desc: '累计拿下 30 次主题商业祭典评委金奖', type: 'fest_win', need: 30, gold: 80000000, goldSec: 1200, voucher: 7, intel: 6, relicBox: 7, fever: 100 },
    { id: 'q34', title: '百席全员上岗', desc: '累计指派 103 位抽卡角色入驻商铺打工', type: 'assigned', need: 103, gold: 150000000, goldSec: 1500, voucher: 8, intel: 6, relicBox: 7, giftId: 'g_vinyl', fever: 100 },
    { id: 'q35', title: '星穹百年双子塔', desc: '将四街末店【白金龙冕商业双子塔】升至 Lv.100', type: 'shop_lv', shopId: 's_tower', need: 100, gold: 120000000000000, goldSec: 2400, voucher: 8, intel: 7, relicBox: 8, fever: 100 },
    { id: 'q36', title: '次元经济共同体', desc: '全商业街至少 28 家商铺均达到 Lv.100', type: 'count_lv', targetLv: 100, need: 28, gold: 240000000000000, goldSec: 3600, voucher: 9, intel: 8, relicBox: 9, giftId: 'g_vinyl', fever: 100 },
    { id: 'q37', title: '白金龙冕之巅', desc: '将四街末店【白金龙冕商业双子塔】升至 Lv.150', type: 'shop_lv', shopId: 's_tower', need: 150, gold: 800000000000000, goldSec: 4200, voucher: 10, intel: 8, relicBox: 9, giftId: 'g_vinyl', fever: 100 },
    { id: 'q38', title: '星钻圣塔落成', desc: '完成第六街区【星核星钻圣塔】全部 5 阶段建造', type: 'citadel_done', need: 1, gold: 60000000000000, goldSec: 1800, voucher: 8, intel: 6, relicBox: 8, giftId: 'g_vinyl', fever: 100 },
    { id: 'q39', title: '踏入银河幻梦回廊', desc: '解锁并开拓第七街区【银河幻梦回廊】', type: 'dist_ul', distId: 'cosmos', need: 1, gold: 400000000000, goldSec: 1200, voucher: 6, intel: 5, relicBox: 6, fever: 100 },
    { id: 'q40', title: '镇店奇物十级大圆满', desc: '将任意 3 件镇店奇物升至满级 Lv.10', type: 'relic_max', need: 3, gold: 500000000, goldSec: 1800, voucher: 8, intel: 6, relicBox: 6, giftId: 'g_vinyl', fever: 100 },
    { id: 'q41', title: '三十五店银河大满贯', desc: '累计开业满 35 家二次元商铺（含银河幻梦回廊全开）', type: 'shops', need: 35, gold: 80000000000000, goldSec: 2400, voucher: 10, intel: 8, relicBox: 10, giftId: 'g_vinyl', fever: 100 },
    { id: 'q42', title: '银河星穹大圣堂满阶', desc: '将第七街区伟大建筑【银河星穹大圣堂】升至 Lv.5', type: 'wonder_lv', distId: 'cosmos', need: 5, gold: 4500000000000000, goldSec: 3600, voucher: 10, intel: 8, relicBox: 10, giftId: 'g_vinyl', fever: 100 },
    { id: 'q43', title: '万象穹顶星渊初成', desc: '将七街末店【幻梦星渊万象穹顶】升至 Lv.50', type: 'shop_lv', shopId: 's_dream_palace', need: 50, gold: 25000000000000000, goldSec: 4500, voucher: 12, intel: 9, relicBox: 12, giftId: 'g_vinyl', fever: 100 },
    { id: 'q44', title: '星渊万象终极传奇', desc: '将七街末店【幻梦星渊万象穹顶】升至 Lv.100（银河之巅）', type: 'shop_lv', shopId: 's_dream_palace', need: 100, gold: 200000000000000000, goldSec: 6000, voucher: 15, intel: 10, relicBox: 15, giftId: 'g_vinyl', fever: 100 }
  ];

  var STREET_EVENTS = [
    { id: 'ev1', visual: 'ev1', cat: '演艺快闪', districts: ['akiba', 'harajuku', 'sakura'], icon: '📸', title: '学园Cosplay社团快闪借景', desc: '一群穿着华丽痛服的Coser想在你的店门口拍宣传PV，请求提供下午茶赞助！',
      a: { txt: '豪华茶歇全力赞助（耗12秒收益）', costSec: 12, gainSec: 48, fever: 60, voucher: 1, res: 'PV播放破百万！大批圣地巡礼粉丝涌入消费，并获赠1张刮刮乐礼券！' },
      b: { txt: '友好开放门前街区（零消耗）', costSec: 0, gainSec: 18, fever: 30, res: 'Coser们开心地留下了返图好评，路人客流小幅提升~' } },
    { id: 'ev2', visual: 'ev2', cat: '流量直播', districts: ['akiba', 'skyline', 'sakura', 'cosmos'], icon: '📱', title: '超人气Vup突击探店直播', desc: '拥有五十万舰长的虚拟主播突然举着自拍杆走进你的商业街开启户外直播！',
      a: { txt: '端出主厨限定隐藏特调（耗12秒收益）', costSec: 12, gainSec: 46, fever: 65, intel: 1, res: '直播间SC满屏飘红！主播私下透露了1张创投尽调情报卡！' },
      b: { txt: '标准元气看板娘接待（零消耗）', costSec: 0, gainSec: 19, fever: 30, res: '店员可爱的表现被剪成切片热传，收获一波路人粉！' } },
    { id: 'ev3', visual: 'ev3', cat: '萌宠奇遇', districts: ['sakura', 'harajuku'], icon: '🐈', title: '戴蝴蝶结的胖橘猫霸占收银台', desc: '一只圆滚滚的橘猫在收银机旁呼呼大睡，女高中生们围成一圈疯狂拍照。',
      a: { txt: '开高级三文鱼猫罐头留客（耗10秒收益）', costSec: 10, gainSec: 42, fever: 55, giftId: 'g_daifuku', res: '猫咪翻肚皮营业引爆整条街，熟客阿姨还回赠了1盒草莓大福！' },
      b: { txt: '温柔顺毛陪它晒太阳（零消耗）', costSec: 0, gainSec: 18, fever: 32, res: '治愈的一幕登上同城热榜，商业街温馨度上升♪' } },
    { id: 'ev4', visual: 'ev4', cat: '街头公演', districts: ['sakura', 'skyline', 'harajuku', 'cosmos'], icon: '🎆', title: '邻校吹奏部请求街头公演', desc: '女子高校吹奏乐部想在商业街广场演奏经典动画组曲。',
      a: { txt: '搭建霓虹灯光音响舞台（耗16秒收益）', costSec: 16, gainSec: 60, fever: 80, relicBox: 1, res: '燃爆全场的ACG交响夜！观众挤满所有店铺，还收到社团回赠的1个奇物盲盒！' },
      b: { txt: '腾出广场空地支持演出（零消耗）', costSec: 0, gainSec: 22, fever: 32, res: '悠扬的乐声留住了晚归行人的脚步，夜宵档营业额上涨！' } },
    { id: 'ev5', visual: 'ev1', cat: '动画取景', districts: ['sakura', 'akiba'], icon: '🎬', title: '新番动画取景组突击勘景', desc: '知名动画监督带队路过街区，看中了你家门头想作为下季日常番的主舞台！',
      a: { txt: '定制联名限定剧照杯套（耗14秒收益）', costSec: 14, gainSec: 52, fever: 65, voucher: 1, res: '番剧预告一发即爆，圣地巡礼客流暴涨并获赠1张刮卡礼券！' },
      b: { txt: '热情指引街区绝佳机位（零消耗）', costSec: 0, gainSec: 20, fever: 32, res: '制作组在片尾鸣谢名单写上了你的商业街！' } },
    { id: 'ev6', visual: 'ev1', cat: '时尚街拍', districts: ['harajuku', 'skyline', 'cosmos'], icon: '👗', title: '潮流杂志封面街拍外景队', desc: '当红少女时尚杂志的摄影师想借你的橱窗背景拍摄秋冬特辑封面。',
      a: { txt: '赞助全套主题甜品道具（耗14秒收益）', costSec: 14, gainSec: 54, fever: 60, giftId: 'g_ribbon', res: '杂志上架秒空！摄影师回赠了1条哥特丝绒发带！' },
      b: { txt: '开放二楼露台配合取景（零消耗）', costSec: 0, gainSec: 20, fever: 30, res: '成片自带街区路标，周末打卡潮明显增加~' } },
    { id: 'ev7', visual: 'ev4', cat: '偶像路演', districts: ['akiba', 'harajuku'], icon: '🎤', title: '地下偶像团突袭快闪打歌', desc: '五人元气女团拉着移动音箱来到广场，想借场举办出道百日免费路演！',
      a: { txt: '承包应援荧光棒与舞台灯（耗15秒收益）', costSec: 15, gainSec: 56, fever: 80, voucher: 1, res: '全街跟着齐声打Call！路演结束后粉丝涌入周边店铺扫货！' },
      b: { txt: '提供电源与冰镇饮品补给（零消耗）', costSec: 0, gainSec: 21, fever: 36, res: '偶像们在舞台上大力安利了你的招牌店！' } },
    { id: 'ev8', visual: 'ev2', cat: '名家暗访', districts: ['sakura', 'skyline', 'cosmos'], icon: '📰', title: '美食评论家匿名微服评星', desc: '戴着礼帽的知名食评主编正坐在角落仔细品鉴，似乎在决定年度榜单推荐。',
      a: { txt: '呈上主厨压箱底限定套餐（耗14秒收益）', costSec: 14, gainSec: 52, fever: 55, intel: 1, res: '荣获五星推荐专栏！主编还留下一份独家创投尽调情报！' },
      b: { txt: '保持一贯水准用心招待（零消耗）', costSec: 0, gainSec: 20, fever: 28, res: '真材实料赢得诚恳好评，街区口碑稳步攀升！' } },
    { id: 'ev9', visual: 'ev2', cat: '贵宾扫货', districts: ['skyline', 'harajuku', 'cosmos'], icon: '💎', title: '神秘大小姐微服包场扫货', desc: '乘加长礼车而来的财阀大小姐逛进了商业街，对限定周边爱不释手。',
      a: { txt: '安排首席秘书一对一导购（耗15秒收益）', costSec: 15, gainSec: 62, fever: 60, relicBox: 1, res: '大小姐豪爽签下大单，还随手回赠了1个珍稀奇物盲盒！' },
      b: { txt: '送上精装手提袋与问候卡（零消耗）', costSec: 0, gainSec: 24, fever: 28, res: '大小姐心情大好，留下丰厚小费并约定下周再来！' } },
    { id: 'ev10', visual: 'ev1', cat: '痛包集市', districts: ['akiba', 'harajuku'], icon: '🎒', title: '同好限定痛包交换集市', desc: '数十位二次元同好带着闪耀痛包自发聚集在街角交换限定谷子。',
      a: { txt: '摆出展示长桌与打卡背景板（耗12秒收益）', costSec: 12, gainSec: 46, fever: 68, voucher: 1, res: '集市人气炸裂！周边餐饮与谷子店连带爆单，还获赠1张刮卡券！' },
      b: { txt: '提供遮阳伞与免费茶水（零消耗）', costSec: 0, gainSec: 18, fever: 32, res: '同好们把这里封为“最友好交换圣地”！' } },
    { id: 'ev11', visual: 'ev3', cat: '柴犬寻主', districts: ['sakura', 'harajuku'], icon: '🐕', title: '网红柴犬店长溜达迷路了', desc: '邻街小有名气的围巾柴犬自己跑来商业街逛gai，正歪头盯着招牌点心。',
      a: { txt: '准备宠物特制鸡肉干安抚（耗10秒收益）', costSec: 10, gainSec: 44, fever: 55, giftId: 'g_daifuku', res: '柴犬主人赶来连声道谢，还拍了联动短视频并送上草莓大福礼盒！' },
      b: { txt: '广播寻主并陪它门口等主人（零消耗）', costSec: 0, gainSec: 18, fever: 30, res: '暖心寻宠记刷屏本地社区，路人好感满满♪' } },
    { id: 'ev12', visual: 'ev3', cat: '匠人试吃', districts: ['sakura', 'skyline'], icon: '🍡', title: '百年和果子匠人限定试吃车', desc: '云游各地的和果子老爷爷推着木质手推车停在广场，现场手工捏制樱花果子。',
      a: { txt: '采购一批樱花果子招待全街（耗12秒收益）', costSec: 12, gainSec: 48, fever: 62, giftId: 'g_daifuku', res: '香甜茶点吸引满街食客排起长龙，老匠人额外赠你1份秘制大福！' },
      b: { txt: '请教传统工艺并切磋心得（零消耗）', costSec: 0, gainSec: 19, fever: 28, res: '老匠人赞赏你的诚意，顺带带动了整条街的雅致氛围~' } },
    { id: 'ev13', visual: 'ev4', cat: '电音快闪', districts: ['akiba', 'skyline', 'cosmos'], icon: '🎻', title: '赛博电音小提琴双人快闪', desc: '两位身着发光披风的街头乐手奏响燃曲，霓虹琴弓划出绚丽光轨！',
      a: { txt: '联动街区大屏同步视觉特效（耗16秒收益）', costSec: 16, gainSec: 60, fever: 78, intel: 1, res: '震撼夜空的声光秀引来媒体争相报道，顺带收获1张创投尽调情报卡！' },
      b: { txt: '打节拍带头鼓掌助兴（零消耗）', costSec: 0, gainSec: 21, fever: 34, res: '围观人群越聚越多，商业街夜色瞬间沸腾起来！' } },
    { id: 'ev14', visual: 'ev4', cat: '街头魔术', districts: ['harajuku', 'sakura', 'skyline', 'cosmos'], icon: '🎩', title: '星夜礼帽魔术师气球奇迹秀', desc: '神秘魔术师在广场变出漫天发光樱花气球，孩子们和情侣们欢呼不停。',
      a: { txt: '赞助压轴星光彩纸大魔术（耗15秒收益）', costSec: 15, gainSec: 56, fever: 72, relicBox: 1, res: '压轴变出漫天星雨！魔术师谢幕时悄悄塞给你1个奇物盲盒！' },
      b: { txt: '客串魔术助手互动捧场（零消耗）', costSec: 0, gainSec: 20, fever: 32, res: '欢声笑语传遍商业街，过往游客纷纷停下进店消费！' } },
    { id: 'ev15', visual: 'ev4', cat: '星河观星', districts: ['cosmos', 'skyline'], icon: '🌠', title: '银河流星雨浮空观星茶会', desc: '极光流星雨正掠过回廊上空，大批星海旅人涌上浮空露台准备通宵观星！',
      a: { txt: '提供全套星尘热饮与观星望远镜（耗15秒收益）', costSec: 15, gainSec: 65, fever: 85, relicBox: 2, res: '流星雨夜创下营收神话！星海旅人临走赠你 2 个镇店奇物盲盒！' },
      b: { txt: '点亮沿街月牙星灯营造氛围（零消耗）', costSec: 0, gainSec: 24, fever: 38, res: '浪漫夜景刷屏全次元星网，各铺客流大幅攀升♪' } },
    { id: 'ev16', visual: 'ev2', cat: '星仪调律', districts: ['cosmos'], icon: '🔮', title: '黄金星仪调律大师巡访回廊', desc: '隐居云端的古老星仪工匠漫步至广场，主动提出为你的银河幻梦回廊校准星轨。',
      a: { txt: '奉上珍稀星露茶点礼遇大师（耗14秒收益）', costSec: 14, gainSec: 62, fever: 75, voucher: 2, res: '星轨共鸣全街闪耀！大师欣然回赠 2 张刮刮乐礼券！' },
      b: { txt: '陪同参观沿街浮空商铺（零消耗）', costSec: 0, gainSec: 24, fever: 35, res: '大师连连称赞商业街气象非凡，留下满满祝福~' } }
  ];

  var EXP_EVENTS = [
    { title: '旧货摊里的蒙尘八音盒', icon: '🎶', desc: '远征小队在街角旧货摊发现一只刻着星樱纹章的古董八音盒，摊主正愁没人识货。',
      a: { txt: '看板娘专业鉴宝盘下', relicBox: 1, goldMult: 0.25, res: '成功淘到真品珍藏！额外带回 1 个奇物盲盒！' },
      b: { txt: '帮摊主招揽路人换谢礼', voucher: 1, goldMult: 0.45, res: '摊位人气大涨，摊主豪爽赠予丰厚赏金与 1 张刮刮乐礼券！' } },
    { title: '迷路的双子偶像练习生', icon: '🎤', desc: '小队偶遇赶往公演却迷路的练习生少女，距离开场只剩最后十五分钟！',
      a: { txt: '骑小电驴抄近道护送', giftId: 'g_ribbon', goldMult: 0.30, res: '准时赶上舞台！事务所寄来哥特丝绒发带与感谢金！' },
      b: { txt: '顺路联合派发商业街传单', intel: 1, goldMult: 0.40, res: '公演现场顺带宣传了星樱商业街，还拿到了 1 张创投尽调情报卡！' } },
    { title: '深夜牧场的流星甜牛乳', icon: '🌠', desc: '返程夜空划过流星雨，牧场主人邀请远征小队品尝刚挤出的特浓热牛乳。',
      a: { txt: '打包特级乳源带回商业街', fever: 45, goldMult: 0.50, res: '全街甜品店香气四溢，商业街热力大幅飙升！' },
      b: { txt: '制作草莓大福犒劳秘书娘', giftId: 'g_daifuku', relicBox: 1, goldMult: 0.20, res: '手工伴手礼大成功！获得草莓雪媚娘大福与奇物盲盒！' } }
  ];

  w.TycoonData = {
    FAMILIES: FAMILIES,
    CARD_BALANCE: CARD_BALANCE,
    CALC: CALC,
    PACK_SHOP: PACK_SHOP,
    FAMILY_BONDS: FAMILY_BONDS,
    DISTRICTS: DISTRICTS,
    WONDERS: WONDERS,
    MILESTONES: MILESTONES,
    SHOPS: SHOPS,
    SCRATCH_CFG: SCRATCH_CFG,
    LOTTO_EMBLEMS: LOTTO_EMBLEMS,
    LOTTO_CFG: LOTTO_CFG,
    STOCKS: STOCKS,
    STOCK_NEWS: STOCK_NEWS,
    PITCHES: PITCHES,
    EXPEDITIONS: EXPEDITIONS,
    EXP_EVENTS: EXP_EVENTS,
    RELICS: RELICS,
    RELIC_MAX_LV: RELIC_MAX_LV,
    FESTIVALS: FESTIVALS,
    GIFTS: GIFTS,
    QUESTS: QUESTS,
    STREET_EVENTS: STREET_EVENTS,
    useClassicPrices: useClassicPrices,
    PAYBACK_BASE_SEC: PAYBACK_BASE_SEC,
    PAYBACK_GROW: PAYBACK_GROW,
    LANTERN_INGS: LANTERN_INGS,
    LANTERN_RECIPES: LANTERN_RECIPES,
    CITADEL_CFG: CITADEL_CFG,
    DIA_GOLD_EXCHANGE: DIA_GOLD_EXCHANGE
  };
})(window);
