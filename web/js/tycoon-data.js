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
  //  2) 单店店员加成总和走软上限曲线 softCap(sum, 3.0)：堆再多角色也最多约 +300%；
  //  3) 热力/祭典是限时临时加成，与加成池分开且上限固定。
  var CARD_BALANCE = {
    rarityBase: { R: 0.05, SR: 0.12, SSR: 0.24, UR: 0.44 },       // 单卡驻店基础加成
    scoreSlope: { R: 0.0006, SR: 0.0012, SSR: 0.0024, UR: 0.0040 }, // 每点模型智能分额外加成
    matchBonus: { R: 0.05, SR: 0.09, SSR: 0.15, UR: 0.25 },        // 家族业态对口额外加成
    starMultStep: 0.11,   // 特训每升1星（最高5★），该卡总加成 ×(1 + 0.11*(star-1))，5★ = ×1.44
    staffSoftCap: 2.4,    // 单店店员加成总和软上限（+240%，平滑递减绝不失控）
    saveDiscPerCard: 0.05, // 单卡「省钱」轴最高可减免升级费 5%
    saveDiscCap: 0.32,     // 升级费减免总上限（含奇物）
    starCosts: [0, 18, 42, 95, 210] // 1->2★: 18钻, 2->3★: 42钻, 3->4★: 95钻, 4->5★: 210钻
  };

  // 纯函数公式：游戏与离线测算脚本共用，避免两边数值不一致
  var CALC = {
    cardBonus: function (rarity, score, stars, matched) {
      var cb = CARD_BALANCE, r = cb.rarityBase[rarity] != null ? rarity : 'R';
      var base = cb.rarityBase[r] + Math.max(0, Math.min(100, score || 0)) * cb.scoreSlope[r];
      if (matched) base += cb.matchBonus[r];
      return base * (1 + (Math.max(1, stars || 1) - 1) * cb.starMultStep);
    },
    softCap: function (x, cap) { return cap * (1 - Math.exp(-Math.max(0, x) / cap)); },
    levelScale: function (lv) { return 1 + (lv - 1) * 0.28; },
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
    { id: 'fb_food', name: '🍰 蜜糖烟火料理盟', fams: ['Doubao', 'DeepSeek'], needEach: 1, bonusPct: 0.10, desc: '拥有至少1名番茄小厨与1名鲸语系角色：全街营收 +10%' },
    { id: 'fb_acg', name: '🎤 秋叶原偶像书咖组', fams: ['Gemini', 'Claude'], needEach: 1, bonusPct: 0.12, desc: '拥有至少1名星语猫姬与1名赭墨书灵系角色：全街营收 +12%' },
    { id: 'fb_cyber', name: '⚡ 翡翠白金双子塔', fams: ['ChatGPT', 'GPT', 'Qwen'], needEach: 1, bonusPct: 0.18, desc: '集齐白金龙娘、翡翠织思、紫云灵各1名：全街营收 +18%' },
    { id: 'fb_ssr3', name: '👑 璀璨看板娘天团', minSSRPlus: 3, bonusPct: 0.25, desc: '图鉴拥有至少 3 张 SSR/UR 角色：全街营收 +25%' },
    { id: 'fb_ur1', name: '🌈 神谕降临商业帝国', minUR: 1, bonusPct: 0.40, desc: '图鉴拥有至少 1 张 UR 传说角色：全街营收 +40%' }
  ];

  // ==================== 3. 四大街区 × 28 家二次元商铺 ====================
  var DISTRICTS = [
    { id: 'sakura', name: '樱花通学街', sub: '学园烟火与治愈日常', unlockCost: 0, reqPrev: 0, accent: '#ff5c8d', particle: 'sakura' },
    { id: 'akiba', name: '秋叶霓虹街', sub: '二次元圣地与偶像狂欢', unlockCost: 480000, reqPrev: 5, accent: '#38bdf8', particle: 'neon' },
    { id: 'harajuku', name: '原宿潮玩大道', sub: '洛丽塔甜点与街头时尚', unlockCost: 240000000, reqPrev: 5, accent: '#a855f7', particle: 'sakura' },
    { id: 'skyline', name: '星穹中央CBD', sub: '云端摩天旗舰与财阀核心', unlockCost: 160000000000, reqPrev: 5, accent: '#f59e0b', particle: 'star' }
  ];

  var MILESTONES = [
    { lv: 10, mult: 1.45, label: '萌系扩建 ×1.45' },
    { lv: 25, mult: 1.65, label: '圣地巡礼打卡点 ×1.65' },
    { lv: 50, mult: 1.90, label: '都市传说旗舰 ×1.9' },
    { lv: 100, mult: 2.30, label: '次元商业奇迹 ×2.3' }
  ];

  var SHOPS = [
    // 第一街区：樱花通学街（7家：每家不同建筑造型与屋顶招牌）
    { id: 's_soy', district: 'sakura', arch: 'machiya', prop: '🥛', cat: 'food', catLabel: '美食料理', name: '朝露豆乳早点屋', sub: '樱花虾烧麦 · 现磨热豆乳', buyCost: 120, upgBase: 65, upgGrow: 1.21, slots: 2, roof: '#ff6b8b', wall: '#fff5f7', sign: '#be123c', showcasePx: 'ref-doubao',
      products: [{ id: 'p1', name: '冰镇樱花豆乳', lv: 5, cost: 620, mult: 0.30 }, { id: 'p2', name: '金丝流沙蟹黄包', lv: 15, cost: 4800, mult: 0.52 }] },
    { id: 's_mart', district: 'sakura', arch: 'konbini', prop: '24H', cat: 'maid', catLabel: '女仆茶饮', name: '星辉24H次元便利', sub: '痛包联动饭团 · 深夜关东煮', buyCost: 680, upgBase: 340, upgGrow: 1.215, slots: 2, roof: '#14b8a6', wall: '#f0fdfa', sign: '#0f766e', showcasePx: 'ref-deepseek',
      products: [{ id: 'p1', name: '限定吧唧盲袋食玩', lv: 5, cost: 3400, mult: 0.32 }, { id: 'p2', name: '爆汁芝士炸鸡串', lv: 15, cost: 26000, mult: 0.55 }] },
    { id: 's_tako', district: 'sakura', arch: 'cart', prop: '🐙', cat: 'food', catLabel: '美食料理', name: '梦境章鱼烧屋台', sub: '脆皮流心丸子 · 舞动木鱼花', buyCost: 3400, upgBase: 1650, upgGrow: 1.22, slots: 2, roof: '#fb923c', wall: '#fff7ed', sign: '#c2410c', showcasePx: 'ref-doubao',
      products: [{ id: 'p1', name: '明太子芝士章鱼烧', lv: 5, cost: 16800, mult: 0.34 }, { id: 'p2', name: '祭典特大铁板章鱼烧', lv: 15, cost: 128000, mult: 0.58 }] },
    { id: 's_cafe', district: 'sakura', arch: 'patisserie', prop: '🐱', cat: 'culture', catLabel: '文创书咖', name: '猫耳手冲洋果子店', sub: '3D立体猫爪拉花 · 舒芙蕾', buyCost: 15500, upgBase: 7400, upgGrow: 1.225, slots: 2, roof: '#a855f7', wall: '#faf5ff', sign: '#6b21a8', showcasePx: 'ref-claude',
      products: [{ id: 'p1', name: '肉垫棉花糖冰拿铁', lv: 5, cost: 76000, mult: 0.36 }, { id: 'p2', name: '宇治抹茶千层蛋糕', lv: 15, cost: 560000, mult: 0.60 }] },
    { id: 's_ramen', district: 'sakura', arch: 'izakaya', prop: '🍜', cat: 'food', catLabel: '美食料理', name: '红莲炙烧豚骨拉面', sub: '十二小时浓汤 · 特盛叉烧', buyCost: 68000, upgBase: 32000, upgGrow: 1.23, slots: 3, roof: '#ea580c', wall: '#fff7ed', sign: '#9a3412', showcasePx: 'ref-doubao',
      products: [{ id: 'p1', name: '黑蒜油流心溏心蛋', lv: 5, cost: 330000, mult: 0.38 }, { id: 'p2', name: '大胃王挑战地狱拉面', lv: 15, cost: 2400000, mult: 0.64 }] },
    { id: 's_crepe', district: 'sakura', arch: 'cart', prop: '🍓', cat: 'food', catLabel: '美食料理', name: '蜜糖魔法可丽饼车', sub: '北海道鲜奶油 · 草莓雪山', buyCost: 260000, upgBase: 122000, upgGrow: 1.23, slots: 3, roof: '#ec4899', wall: '#fdf2f8', sign: '#9d174d', showcasePx: 'ref-gemini',
      products: [{ id: 'p1', name: '焦糖布丁草莓可丽饼', lv: 5, cost: 1250000, mult: 0.40 }, { id: 'p2', name: '闪耀金箔蜜桃芭菲', lv: 15, cost: 9200000, mult: 0.68 }] },
    { id: 's_matcha', district: 'sakura', arch: 'machiya', prop: '🍵', cat: 'maid', catLabel: '女仆茶饮', name: '和风抹茶枯山水茶寮', sub: '京都石磨抹茶 · 樱花和果子', buyCost: 920000, upgBase: 430000, upgGrow: 1.235, slots: 3, roof: '#10b981', wall: '#ecfdf5', sign: '#065f46', showcasePx: 'ref-qwen',
      products: [{ id: 'p1', name: '雪顶白玉抹茶拿铁', lv: 5, cost: 4400000, mult: 0.42 }, { id: 'p2', name: '季节限定樱花羊羹盒', lv: 15, cost: 32000000, mult: 0.70 }] },

    // 第二街区：秋叶霓虹街（7家：统一适配赛博电玩/深夜24H/霓虹居酒屋/ACG精品夜景风）
    { id: 's_gashapon', district: 'akiba', arch: 'cyber', prop: '🔮', cat: 'idol', catLabel: '潮玩演艺', name: '幻梦一番赏扭蛋城', sub: '五百台发光扭蛋 · 隐藏手办', buyCost: 2200000, upgBase: 1050000, upgGrow: 1.24, slots: 3, roof: '#8b5cf6', wall: '#f5f3ff', sign: '#4c1d95', showcasePx: 'ref-gemini',
      products: [{ id: 'p1', name: 'Last赏等身景品池', lv: 5, cost: 10800000, mult: 0.44 }, { id: 'p2', name: '原型师亲签GK雕像', lv: 15, cost: 78000000, mult: 0.72 }] },
    { id: 's_vinyl', district: 'akiba', arch: 'cyber', prop: '💿', cat: 'fashion', catLabel: '音像高定', name: '霓裳ACG黑胶音像馆', sub: '绝版动画OST · 全息试听舱', buyCost: 8500000, upgBase: 4000000, upgGrow: 1.24, slots: 3, roof: '#6366f1', wall: '#eef2ff', sign: '#312e81', showcasePx: 'ref-qwen',
      products: [{ id: 'p1', name: '人气声优亲签特典盘', lv: 5, cost: 42000000, mult: 0.46 }, { id: 'p2', name: '24K镀金纪念黑胶', lv: 15, cost: 310000000, mult: 0.75 }] },
    { id: 's_ita', district: 'akiba', arch: 'konbini', prop: '🎀', cat: 'culture', catLabel: '文创书咖', name: '痛包吧唧手作工坊', sub: '定制闪底徽章 · 痛包扎板室', buyCost: 32000000, upgBase: 15000000, upgGrow: 1.245, slots: 3, roof: '#f472b6', wall: '#fdf2f8', sign: '#831843', showcasePx: 'ref-claude',
      products: [{ id: 'p1', name: '镭射双闪应援吧唧', lv: 5, cost: 155000000, mult: 0.48 }, { id: 'p2', name: '透明丝带限定大痛包', lv: 15, cost: 1150000000, mult: 0.78 }] },
    { id: 's_maid', district: 'akiba', arch: 'izakaya', prop: '💖', cat: 'maid', catLabel: '女仆茶饮', name: '心跳魔法女仆茶餐厅', sub: '萌萌爱心蛋包饭 · 应援Live', buyCost: 115000000, upgBase: 54000000, upgGrow: 1.25, slots: 4, roof: '#f43f5e', wall: '#fff1f2', sign: '#881337', showcasePx: 'ref-deepseek',
      products: [{ id: 'p1', name: '番茄酱现场手绘魔法', lv: 5, cost: 560000000, mult: 0.50 }, { id: 'p2', name: '周末限定女仆打Call舞台', lv: 15, cost: 4100000000, mult: 0.80 }] },
    { id: 's_manga', district: 'akiba', arch: 'konbini', prop: '📚', cat: 'culture', catLabel: '文创书咖', name: '万象同人漫画圣殿', sub: '六层漫画书海 · 原画展廊', buyCost: 410000000, upgBase: 192000000, upgGrow: 1.25, slots: 4, roof: '#0ea5e9', wall: '#f0f9ff', sign: '#0c4a6e', showcasePx: 'ref-claude',
      products: [{ id: 'p1', name: '名家设定集豪华礼盒', lv: 5, cost: 2000000000, mult: 0.52 }, { id: 'p2', name: '夏Comi同人首发专柜', lv: 15, cost: 14500000000, mult: 0.84 }] },
    { id: 's_voice', district: 'akiba', arch: 'cyber', prop: '🎙️', cat: 'idol', catLabel: '潮玩演艺', name: '次元声优录音咖啡厅', sub: '透明隔音直播间 · ASMR特调', buyCost: 1450000000, upgBase: 680000000, upgGrow: 1.255, slots: 4, roof: '#c084fc', wall: '#faf5ff', sign: '#581c87', showcasePx: 'ref-gemini',
      products: [{ id: 'p1', name: '声优晚安语音纪念卡', lv: 5, cost: 7200000000, mult: 0.54 }, { id: 'p2', name: '线下广播剧公开收录票', lv: 15, cost: 52000000000, mult: 0.88 }] },
    { id: 's_arcade', district: 'akiba', arch: 'cyber', prop: '🕹️', cat: 'tech', catLabel: '科技旗舰', name: '极光全息音游电玩城', sub: '次世代体感框体 · 抓娃娃海', buyCost: 5200000000, upgBase: 2450000000, upgGrow: 1.26, slots: 4, roof: '#06b6d4', wall: '#ecfeff', sign: '#164e63', showcasePx: 'ref-gpt',
      products: [{ id: 'p1', name: '八键全息音游联机舱', lv: 5, cost: 25500000000, mult: 0.56 }, { id: 'p2', name: '全街区格斗赏金联赛', lv: 15, cost: 185000000000, mult: 0.90 }] },

    // 第三街区：原宿潮玩大道（7家：统一适配晴空马卡龙花园洋房/甜品餐车/法式买手馆，无暗黑违和建筑）
    { id: 's_lolita', district: 'harajuku', arch: 'atelier', prop: '👗', cat: 'fashion', catLabel: '音像高定', name: '洛丽塔星纱洋装屋', sub: '蕾丝茶会裙 · 定制双马尾丝带', buyCost: 12000000000, upgBase: 5600000000, upgGrow: 1.26, slots: 4, roof: '#ec4899', wall: '#fdf2f8', sign: '#831843', showcasePx: 'ref-qwen',
      products: [{ id: 'p1', name: '星夜银河柄OP茶会裙', lv: 5, cost: 58000000000, mult: 0.58 }, { id: 'p2', name: '手作珍珠蕾丝阳伞', lv: 15, cost: 420000000000, mult: 0.92 }] },
    { id: 's_souffle', district: 'harajuku', arch: 'patisserie', prop: '🥞', cat: 'food', catLabel: '美食料理', name: '棉花糖云朵舒芙蕾', sub: '现烤抖臀松饼 · 梦幻彩虹冰', buyCost: 42000000000, upgBase: 19500000000, upgGrow: 1.265, slots: 4, roof: '#fb7185', wall: '#fff1f2', sign: '#9f1239', showcasePx: 'ref-doubao',
      products: [{ id: 'p1', name: '白桃乌龙云朵舒芙蕾', lv: 5, cost: 205000000000, mult: 0.60 }, { id: 'p2', name: '限定独角兽极光圣代', lv: 15, cost: 1500000000000, mult: 0.95 }] },
    { id: 's_photo', district: 'harajuku', arch: 'cart', prop: '📸', cat: 'culture', catLabel: '文创书咖', name: '胶片拍立得照相馆', sub: '大头贴涂鸦亭 · 复古JK写真', buyCost: 148000000000, upgBase: 69000000000, upgGrow: 1.265, slots: 4, roof: '#38bdf8', wall: '#f0f9ff', sign: '#075985', showcasePx: 'ref-claude',
      products: [{ id: 'p1', name: '闪粉边框限定拍立得', lv: 5, cost: 720000000000, mult: 0.62 }, { id: 'p2', name: '双人Coser摄影棚精修', lv: 15, cost: 5200000000000, mult: 0.98 }] },
    { id: 's_shiba', district: 'harajuku', arch: 'patisserie', prop: '🐕', cat: 'maid', catLabel: '女仆茶饮', name: '柴犬软萌宠物咖啡', sub: '豆柴迎宾天团 · 宠物拉花拿铁', buyCost: 520000000000, upgBase: 245000000000, upgGrow: 1.27, slots: 4, roof: '#f59e0b', wall: '#fffbeb', sign: '#92400e', showcasePx: 'ref-deepseek',
      products: [{ id: 'p1', name: '柴犬屁股造型奶油包', lv: 5, cost: 2550000000000, mult: 0.64 }, { id: 'p2', name: 'VIP撸狗包厢下午茶', lv: 15, cost: 18500000000000, mult: 1.02 }] },
    { id: 's_nail', district: 'harajuku', arch: 'atelier', prop: '💅', cat: 'fashion', catLabel: '音像高定', name: '霓虹星钻美甲沙龙', sub: '二次元手绘穿戴甲 · 蝴蝶结钻饰', buyCost: 1850000000000, upgBase: 860000000000, upgGrow: 1.27, slots: 4, roof: '#d946ef', wall: '#fdf4ff', sign: '#701a75', showcasePx: 'ref-qwen',
      products: [{ id: 'p1', name: '极光猫眼手绘痛甲', lv: 5, cost: 9000000000000, mult: 0.66 }, { id: 'p2', name: '偶像舞台全套造型设计', lv: 15, cost: 65000000000000, mult: 1.05 }] },
    { id: 's_jazz', district: 'harajuku', arch: 'cart', prop: '🎷', cat: 'idol', catLabel: '潮玩演艺', name: '黑胶爵士微醺音乐吧', sub: '夜间Live驻唱 · 无酒精星空特调', buyCost: 6500000000000, upgBase: 3050000000000, upgGrow: 1.275, slots: 4, roof: '#6366f1', wall: '#eef2ff', sign: '#312e81', showcasePx: 'ref-gemini',
      products: [{ id: 'p1', name: '蓝月光气泡星空莫吉托', lv: 5, cost: 31500000000000, mult: 0.68 }, { id: 'p2', name: '黑胶DJ限定主题派对', lv: 15, cost: 230000000000000, mult: 1.08 }] },
    { id: 's_aroma', district: 'harajuku', arch: 'atelier', prop: '🕯️', cat: 'culture', catLabel: '文创书咖', name: '星空手作香薰博物馆', sub: '角色印象香水 · 永生花蜡烛', buyCost: 23000000000000, upgBase: 10800000000000, upgGrow: 1.275, slots: 4, roof: '#8b5cf6', wall: '#f5f3ff', sign: '#4c1d95', showcasePx: 'ref-claude',
      products: [{ id: 'p1', name: '本命角色印象调香瓶', lv: 5, cost: 112000000000000, mult: 0.70 }, { id: 'p2', name: '星空水晶永生花礼盒', lv: 15, cost: 820000000000000, mult: 1.12 }] },

    // 第四街区：星穹中央CBD（7家：统一适配白金大理石殿堂/水晶尖塔/奢华高定旗舰风）
    { id: 's_couture', district: 'skyline', arch: 'atelier', prop: '👑', cat: 'fashion', catLabel: '音像高定', name: '紫阙流云高定买手馆', sub: '新国风高定 · 洛丽塔秀场', buyCost: 58000000000000, upgBase: 27000000000000, upgGrow: 1.28, slots: 4, roof: '#a855f7', wall: '#faf5ff', sign: '#3b0764', showcasePx: 'ref-qwen',
      products: [{ id: 'p1', name: '时装周联名华服胶囊', lv: 5, cost: 280000000000000, mult: 0.72 }, { id: 'p2', name: '财阀千金私享试衣沙龙', lv: 15, cost: 2100000000000000, mult: 1.15 }] },
    { id: 's_onsen', district: 'skyline', arch: 'tower', prop: '♨️', cat: 'maid', catLabel: '女仆茶饮', name: '云端温泉星空旅馆', sub: '高空无边汤池 · 怀石早茶', buyCost: 210000000000000, upgBase: 98000000000000, upgGrow: 1.28, slots: 4, roof: '#0ea5e9', wall: '#f0f9ff', sign: '#0c4a6e', showcasePx: 'ref-deepseek',
      products: [{ id: 'p1', name: '樱花露天私汤套房', lv: 5, cost: 1020000000000000, mult: 0.74 }, { id: 'p2', name: '顶层极光星空水疗SPA', lv: 15, cost: 7500000000000000, mult: 1.18 }] },
    { id: 's_vtuber', district: 'skyline', arch: 'tower', prop: '🎤', cat: 'idol', catLabel: '潮玩演艺', name: '星耀虚拟歌姬巨蛋', sub: '裸眼全息舞台 · 万人星海', buyCost: 750000000000000, upgBase: 350000000000000, upgGrow: 1.285, slots: 5, roof: '#ec4899', wall: '#fdf2f8', sign: '#500724', showcasePx: 'ref-gemini',
      products: [{ id: 'p1', name: '1对1全息握手会通道', lv: 5, cost: 3650000000000000, mult: 0.76 }, { id: 'p2', name: '跨年全球同步付费Live', lv: 15, cost: 26500000000000000, mult: 1.22 }] },
    { id: 's_vr', district: 'skyline', arch: 'atelier', prop: '🥽', cat: 'tech', catLabel: '科技旗舰', name: '星尘虚拟实境巨幕影院', sub: '全感官沉浸放映 · 零重力座椅', buyCost: 2700000000000000, upgBase: 1260000000000000, upgGrow: 1.285, slots: 5, roof: '#14b8a6', wall: '#f0fdfa', sign: '#115e59', showcasePx: 'ref-gpt',
      products: [{ id: 'p1', name: '4D全息动画剧场首映厅', lv: 5, cost: 13200000000000000, mult: 0.78 }, { id: 'p2', name: '脑机潜行番剧体验舱', lv: 15, cost: 96000000000000000, mult: 1.25 }] },
    { id: 's_kaiseki', district: 'skyline', arch: 'atelier', prop: '🍣', cat: 'food', catLabel: '美食料理', name: '赤霞云顶怀石料亭', sub: '百层夜景枯山水 · Omakase', buyCost: 9800000000000000, upgBase: 4600000000000000, upgGrow: 1.29, slots: 5, roof: '#ef4444', wall: '#fef2f2', sign: '#450a0a', showcasePx: 'ref-doubao',
      products: [{ id: 'p1', name: '蓝鳍大腹黑松露寿司', lv: 5, cost: 48000000000000000, mult: 0.80 }, { id: 'p2', name: '云端天守阁主厨私宴', lv: 15, cost: 350000000000000000, mult: 1.28 }] },
    { id: 's_arena', district: 'skyline', arch: 'tower', prop: '🏆', cat: 'tech', catLabel: '科技旗舰', name: '翡翠天工全息电竞中心', sub: '世界赛总主场 · 悬浮巨幕', buyCost: 36000000000000000, upgBase: 16800000000000000, upgGrow: 1.29, slots: 5, roof: '#10b981', wall: '#ecfdf5', sign: '#022c22', showcasePx: 'ref-gpt',
      products: [{ id: 'p1', name: '冠军战队联名神经外设', lv: 5, cost: 175000000000000000, mult: 0.82 }, { id: 'p2', name: '全球总决赛独家转播席', lv: 15, cost: 1280000000000000000, mult: 1.32 }] },
    { id: 's_tower', district: 'skyline', arch: 'tower', prop: '✦', cat: 'tech', catLabel: '科技旗舰', name: '白金龙冕商业双子塔', sub: '跨次元商业帝国最高中枢', buyCost: 135000000000000000, upgBase: 63000000000000000, upgGrow: 1.30, slots: 5, roof: '#f59e0b', wall: '#fffbeb', sign: '#451a03', showcasePx: 'ref-gpt',
      products: [{ id: 'p1', name: '空中浮岛免税名品长廊', lv: 5, cost: 660000000000000000, mult: 0.86 }, { id: 'p2', name: '次元商业联合交易所总部', lv: 15, cost: 4800000000000000000, mult: 1.40 }] }
  ];

  // ★ 资产回本节奏：28 店平滑拉长曲线，统一由 PAYBACK_BASE_SEC 与 PAYBACK_GROW 控制
  var PAYBACK_BASE_SEC = 58, PAYBACK_GROW = 1.29;
  SHOPS.forEach(function (s, i) {
    s.baseGps = Math.max(0.5, Math.round(s.buyCost / (PAYBACK_BASE_SEC * Math.pow(PAYBACK_GROW, i)) * 100) / 100);
  });

  // ==================== 4. 彩票系统（星钻来源①） ====================
  var SCRATCH_CFG = {
    maxStock: 5,
    baseRestockSec: 32,
    baseCost: 150,
    gpsCostMult: 13,
    extraPickFactor: 0.65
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
    baseCost: 280,
    gpsCostMult: 20,
    tiers: {
      0: { goldMult: 0.25, dia: 1, label: '阳光参与奖 (保底1💎)' },
      1: { goldMult: 1.15, dia: 6, label: '三等奖 · 命中1枚!' },
      2: { goldMult: 2.6, dia: 20, label: '二等奖 · 命中2枚!!' },
      3: { goldMult: 8.5, dia: 72, label: '🏆 商业街特等头奖 · 三枚全中!!!' }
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

  // ==================== 6. 新增玩法：次元远征团（派遣闲置抽卡角色探险！） ====================
  var EXPEDITIONS = [
    { id: 'exp_market', name: '秋叶原复古旧货市集', sub: '搜寻绝版街机零件与奇物盲盒', sec: 35, recFam: 'Gemini', minScore: 60, goldGpsMult: 26, relicChance: 0.65, giftChance: 0.55, voucherChance: 0.35, icon: '🏮' },
    { id: 'exp_ranch', name: '北海道云端奶油牧场', sub: '采购特级乳源与甜点好感伴手礼', sec: 50, recFam: 'Doubao', minScore: 110, goldGpsMult: 42, relicChance: 0.72, giftChance: 0.85, voucherChance: 0.40, icon: '🥛' },
    { id: 'exp_ruins', name: '深海珊瑚数据档案馆', sub: '打捞上古商业秘卷与创投尽调情报', sec: 65, recFam: 'DeepSeek', minScore: 170, goldGpsMult: 60, relicChance: 0.82, giftChance: 0.65, intelChance: 0.65, icon: '🫧' },
    { id: 'exp_runway', name: '星穹巴黎高定巡礼周', sub: '顶级买手考察，满载传说奇物而归', sec: 85, recFam: 'Qwen', minScore: 240, goldGpsMult: 90, relicChance: 0.95, giftChance: 0.90, voucherChance: 0.60, icon: '✨' }
  ];

  // ==================== 7. 新增玩法：12件镇店奇物陈列馆（收集与升星改变全局机制！） ====================
  var RELICS = [
    { id: 'r_neko', icon: '🐱', name: '鎏金招财三花猫', effectType: 'global_gps', valPerLv: 0.15, desc: '每星使全商业街总营收 +15%' },
    { id: 'r_crt', icon: '🕹️', name: '初代CRT音游街机', effectType: 'fever_dur', valPerLv: 5, desc: '每星使 FEVER 狂欢持续时间延长 +5 秒' },
    { id: 'r_tea', icon: '🍵', name: '紫砂流云茶海', effectType: 'upg_discount', valPerLv: 0.04, desc: '每星使所有商铺升级费用降低 -4%（最高-20%）' },
    { id: 'r_radar', icon: '📡', name: '星象水晶探宝仪', effectType: 'scratch_cd', valPerLv: 3, desc: '每星使九宫格刮刮乐补货时间缩短 -3 秒' },
    { id: 'r_ticker', icon: '📟', name: '翡翠高频行情机', effectType: 'stock_threshold', valPerLv: 0.008, desc: '每星使股票止盈产钻门槛降低 -0.8%（更容易拿星钻！）' },
    { id: 'r_watch', icon: '⏱️', name: '女仆长的银怀表', effectType: 'offline_cap', valPerLv: 0.20, desc: '每星使离线挂机收益结算效率提升 +20%' },
    { id: 'r_pen', icon: '🖋️', name: '漫画家亲签金笔', effectType: 'tip_mult', valPerLv: 0.35, desc: '每星使点击巡店小费收益提升 +35%' },
    { id: 'r_music', icon: '🎼', name: '全息歌姬八音盒', effectType: 'fest_mult', valPerLv: 0.30, desc: '每星使商业祭典期间的爆发倍率额外 +0.3x' },
    { id: 'r_ladle', icon: '🍜', name: '百年豚骨秘传汤杓', effectType: 'cat_food', valPerLv: 0.22, desc: '每星使【美食料理】业态商铺营收 +22%' },
    { id: 'r_ribbon', icon: '🎀', name: '心跳蕾丝女仆头饰', effectType: 'cat_maid', valPerLv: 0.22, desc: '每星使【女仆茶饮】业态商铺营收 +22%' },
    { id: 'r_glow', icon: '🪄', name: '超新星荧光应援棒', effectType: 'cat_idol', valPerLv: 0.22, desc: '每星使【潮玩演艺】业态商铺营收 +22%' },
    { id: 'r_core', icon: '💠', name: '白金龙脉算力棱镜', effectType: 'cat_tech', valPerLv: 0.22, desc: '每星使【科技旗舰】业态商铺营收 +22%' }
  ];

  // ==================== 8. 新增玩法：主题商业祭典 & 秘书好感礼物 ====================
  var FESTIVALS = [
    { id: 'f_sweet', icon: '🌸', name: '春日樱花甜品美食祭', targetCats: ['food', 'maid'], mult: 2.2, durSec: 45, cdSec: 90, costGpsSec: 25, judge: '大胃王偶像·小春', goalClicks: 8, desc: '45秒内【美食/女仆茶饮】营收 +120%！期间接待心愿顾客或店前揽客满8次获评委金奖（奇物盲盒×1 + 好感礼物×1）！' },
    { id: 'f_acg', icon: '⚡', name: '仲夏秋叶原同人狂欢展', targetCats: ['culture', 'idol'], mult: 2.3, durSec: 45, cdSec: 95, costGpsSec: 30, judge: '知名同人画师·月咏', goalClicks: 10, desc: '45秒内【文创/潮玩演艺】营收 +130%！期间接待心愿顾客或店前揽客满10次赢评委金奖（奇物盲盒×1 + 刮刮乐礼券×1）！' },
    { id: 'f_cyber', icon: '👑', name: '星夜云端高定科技峰会', targetCats: ['tech', 'fashion'], mult: 2.5, durSec: 45, cdSec: 100, costGpsSec: 35, judge: '财阀大小姐·辉夜', goalClicks: 12, desc: '45秒内【科技/音像高定】营收 +150%！期间接待心愿顾客或店前揽客满12次赢评委金奖（奇物盲盒×2 + 尽调情报卡×1）！' }
  ];

  var GIFTS = [
    { id: 'g_daifuku', icon: '🍓', name: '草莓雪媚娘大福', exp: 25, desc: '甜滋滋的少女心茶点（好感 +25）' },
    { id: 'g_ribbon', icon: '🎀', name: '哥特丝绒发带', exp: 55, desc: '精致的手工定制饰品（好感 +55）' },
    { id: 'g_vinyl', icon: '💿', name: '初版烫金纪念黑胶', exp: 110, desc: '极具收藏价值的限定礼物（好感 +110）' }
  ];

  // ==================== 9. 商会委托与街区随机二选一剧情 ====================
  var QUESTS = [
    { id: 'q1', title: '星樱商店街开张！', desc: '盘下并开业第 1 家商铺', type: 'shops', need: 1, gold: 240, voucher: 1, relicBox: 1, fever: 30 },
    { id: 'q2', title: '看板娘上岗执勤', desc: '指派至少 1 位抽卡角色入驻商铺打工', type: 'assigned', need: 1, gold: 1500, voucher: 1, giftId: 'g_daifuku', fever: 35 },
    { id: 'q3', title: '首款招牌爆品出炉', desc: '任意商铺升至 Lv.5 并研发招牌品', type: 'max_lv', need: 5, gold: 4800, intel: 1, relicBox: 1, fever: 40 },
    { id: 'q4', title: '萌系店面扩建突破', desc: '任意商铺达到 Lv.10（激活×1.8里程碑）', type: 'max_lv', need: 10, gold: 22000, voucher: 2, giftId: 'g_ribbon', fever: 60 },
    { id: 'q5', title: '首次次元远征归来', desc: '派遣闲置看板娘完成 1 次远征探索', type: 'exp_done', need: 1, gold: 45000, relicBox: 2, voucher: 1, fever: 50 },
    { id: 'q6', title: '樱花通学街制霸', desc: '累计开业满 4 家商铺，筹备进军秋叶霓虹街', type: 'shops', need: 4, gold: 120000, voucher: 2, intel: 2, fever: 100 },
    { id: 'q7', title: '祭典企划主理人', desc: '成功举办并拿下 1 次主题商业祭典评委金奖', type: 'fest_win', need: 1, gold: 380000, relicBox: 2, giftId: 'g_vinyl', fever: 100 },
    { id: 'q8', title: '秘书心动羁绊', desc: '将首席秘书娘好感度提升至 Lv.3', type: 'sec_lv', need: 3, gold: 1200000, voucher: 3, relicBox: 2, fever: 100 },
    { id: 'q9', title: '秋叶原霓虹大亨', desc: '累计开业满 8 家二次元商铺', type: 'shops', need: 8, gold: 15000000, voucher: 3, intel: 3, relicBox: 3, fever: 100 },
    { id: 'q10', title: '圣地巡礼网红名店', desc: '任意商铺达到 Lv.25（激活×2.3里程碑）', type: 'max_lv', need: 25, gold: 85000000, voucher: 4, relicBox: 3, giftId: 'g_vinyl', fever: 100 }
  ];

  var STREET_EVENTS = [
    { id: 'ev1', icon: '📸', title: '学园Cosplay社团快闪借景', desc: '一群穿着华丽痛服的Coser想在你的店门口拍宣传PV，请求提供下午茶赞助！',
      a: { txt: '豪华茶歇全力赞助（耗14秒收益）', costSec: 14, gainSec: 34, fever: 55, voucher: 1, res: 'PV播放破百万！大批圣地巡礼粉丝涌入消费，并获赠1张刮刮乐礼券！' },
      b: { txt: '友好开放门前街区（零消耗）', costSec: 0, gainSec: 11, fever: 25, res: 'Coser们开心地留下了返图好评，路人客流小幅提升~' } },
    { id: 'ev2', icon: '📱', title: '超人气Vup突击探店直播', desc: '拥有五十万舰长的虚拟主播突然举着自拍杆走进你的商业街开启户外直播！',
      a: { txt: '端出主厨限定隐藏特调（耗12秒收益）', costSec: 12, gainSec: 32, fever: 60, intel: 1, res: '直播间SC满屏飘红！主播私下透露了1张创投尽调情报卡！' },
      b: { txt: '标准元气看板娘接待（零消耗）', costSec: 0, gainSec: 12, fever: 25, res: '店员可爱的表现被剪成切片热传，收获一波路人粉！' } },
    { id: 'ev3', icon: '🐈', title: '戴蝴蝶结的胖橘猫霸占收银台', desc: '一只圆滚滚的橘猫在收银机旁呼呼大睡，女高中生们围成一圈疯狂拍照。',
      a: { txt: '开高级三文鱼猫罐头留客（耗10秒收益）', costSec: 10, gainSec: 26, fever: 50, giftId: 'g_daifuku', res: '猫咪翻肚皮营业引爆整条街，熟客阿姨还回赠了1盒草莓大福！' },
      b: { txt: '温柔顺毛陪它晒太阳（零消耗）', costSec: 0, gainSec: 10, fever: 30, res: '治愈的一幕登上同城热榜，商业街温馨度上升♪' } },
    { id: 'ev4', icon: '🎆', title: '邻校吹奏部请求街头公演', desc: '女子高校吹奏乐部想在商业街广场演奏经典动画组曲。',
      a: { txt: '搭建霓虹灯光音响舞台（耗18秒收益）', costSec: 18, gainSec: 44, fever: 75, relicBox: 1, res: '燃爆全场的ACG交响夜！观众挤满所有店铺，还收到社团回赠的1个奇物盲盒！' },
      b: { txt: '腾出广场空地支持演出（零消耗）', costSec: 0, gainSec: 14, fever: 28, res: '悠扬的乐声留住了晚归行人的脚步，夜宵档营业额上涨！' } }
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
    FESTIVALS: FESTIVALS,
    GIFTS: GIFTS,
    QUESTS: QUESTS,
    STREET_EVENTS: STREET_EVENTS
  };
})(window);
