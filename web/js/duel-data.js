/* 模型对决 · 数值表。角色、牌库和战术预设在 UI 与离线模拟间共用。 */
(function (w) {
  'use strict';

  /* ================= 元素 ================= */
  var ELEMENTS = ['pyro', 'hydro', 'cryo', 'electro', 'anemo', 'dendro', 'geo'];
  /* 颜色只用 app.css 的变量 + 四个稀有度 hex，不新增色值；骰面靠字形区分，不只靠颜色 */
  var EL = {
    pyro:    { key: 'pyro',    name: '火',   glyph: '火', css: 'var(--zhu)' },
    hydro:   { key: 'hydro',   name: '水',   glyph: '水', css: 'var(--dian)' },
    cryo:    { key: 'cryo',    name: '冰',   glyph: '冰', css: '#3b82f6' },
    electro: { key: 'electro', name: '雷',   glyph: '雷', css: '#ec4899' },
    anemo:   { key: 'anemo',   name: '风',   glyph: '风', css: 'var(--good)' },
    dendro:  { key: 'dendro',  name: '草',   glyph: '草', css: 'var(--jin)' },
    geo:     { key: 'geo',     name: '岩',   glyph: '岩', css: 'var(--ink2)' },
    omni:    { key: 'omni',    name: '万能', glyph: '万', css: 'var(--ink)' },
    phys:    { key: 'phys',    name: '物理', glyph: '物', css: 'var(--ink3)' }
  };
  var AURA_ELS = ['pyro', 'hydro', 'cryo', 'electro', 'dendro'];   // 风 / 岩不附着

  /* ================= 厂商 → 元素 ================= */
  /* 表里没有的厂商走 elOfVendor 的哈希兜底（测试会把走了兜底的厂商列出来） */
  var VENDOR_EL = {
    'OpenAI': 'pyro', 'Anthropic': 'cryo', 'Google': 'anemo', 'DeepSeek': 'hydro',
    'Qwen': 'dendro', 'Alibaba': 'dendro', 'Alibaba-ATH': 'dendro', 'Tongyi': 'dendro',
    'Mistral AI': 'electro', 'Mistral': 'electro', 'Meta': 'geo',
    'xAI': 'electro', 'xAI/SpaceXAI': 'electro', 'SpaceXAI': 'electro',
    'Microsoft': 'cryo', 'Microsoft AI': 'cryo', 'Cohere': 'hydro',
    'Z AI': 'electro', 'Zhipu': 'electro', 'Tencent': 'dendro',
    'ByteDance Seed': 'pyro', 'Bytedance': 'pyro', 'Doubao': 'pyro', 'Meituan': 'dendro',
    'Kimi': 'hydro', 'Moonshot': 'hydro', 'MiniMax': 'hydro',
    'StepFun': 'anemo', 'Baidu': 'dendro', 'Huawei': 'geo', '01.AI': 'anemo',
    'NVIDIA': 'geo', 'IBM': 'geo', 'Stability AI': 'cryo', 'Midjourney': 'pyro',
    'Runway': 'anemo', 'HuggingFace': 'dendro', 'Nous Research': 'electro', 'Nous': 'electro',
    'Allen Institute for AI': 'cryo', 'AI2': 'cryo', 'OpenBMB': 'dendro',
    'Institute of Foundation Models': 'hydro', 'InclusionAI': 'hydro',
    'Upstage': 'anemo', 'TII': 'pyro', 'TII UAE': 'pyro', 'Tsinghua': 'cryo',
    'Skywork': 'geo', 'Stanford': 'cryo', 'Databricks': 'hydro', 'AI21': 'geo',
    'BigCode': 'electro', 'BigScience': 'dendro', 'EleutherAI': 'anemo',
    'LMSYS': 'hydro', 'Mosaic': 'geo', 'OpenLLaMA': 'dendro', 'TheBloke': 'geo',
    'Cognitive': 'anemo', 'Bloomberg': 'hydro', 'Together': 'pyro', 'Baichuan': 'hydro',
    'Shanghai AI Lab': 'cryo', 'Apple': 'anemo', 'Amazon': 'hydro', 'Reka': 'electro',
    'Perplexity': 'anemo', 'Salesforce': 'electro', 'Adobe': 'pyro', 'Suno': 'anemo',
    'ElevenLabs': 'hydro', 'Black Forest Labs': 'cryo', 'Ideogram': 'dendro',
    'Luma': 'anemo', 'Pika': 'electro', 'Kling': 'pyro', 'Kuaishou': 'pyro',
    'Vidu': 'hydro', 'ShengShu': 'hydro', 'Hailuo': 'hydro', '社区': 'dendro'
  };
  function elOfVendor(v) {
    var k = String(v == null ? '' : v).trim();
    if (VENDOR_EL[k]) return VENDOR_EL[k];
    var h = 5381, i;
    for (i = 0; i < k.length; i++) h = ((h << 5) + h + k.charCodeAt(i)) | 0;
    return ELEMENTS[(h >>> 0) % ELEMENTS.length];
  }
  function elOf(m) { return elOfVendor(m && m.creator); }
  function vendorCovered(v) { return !!VENDOR_EL[String(v == null ? '' : v).trim()]; }

  /* ================= 反应表 ================= */
  function R(name, dmg, fx, arg) { return { name: name, dmg: dmg, fx: fx || '', arg: arg || 0 }; }
  /* REACTION[附着元素][攻击元素]；攻击元素是风 / 岩时只反应不附着 */
  var REACTION = {
    pyro:    { hydro: R('蒸发', 2), cryo: R('融化', 2), electro: R('超载', 1, 'knock'), dendro: R('燃烧', 1, 'burn', 2),
               anemo: R('扩散', 1, 'spread'), geo: R('结晶', 1, 'crystal') },
    hydro:   { pyro: R('蒸发', 2), cryo: R('冻结', 1, 'freeze'), electro: R('感电', 1, 'shock'), dendro: R('绽放', 1, 'seed'),
               anemo: R('扩散', 1, 'spread'), geo: R('结晶', 1, 'crystal') },
    cryo:    { pyro: R('融化', 2), hydro: R('冻结', 1, 'freeze'),
               anemo: R('扩散', 1, 'spread'), geo: R('结晶', 1, 'crystal') },
    electro: { pyro: R('超载', 1, 'knock'), hydro: R('感电', 1, 'shock'),
               anemo: R('扩散', 1, 'spread'), geo: R('结晶', 1, 'crystal') },
    dendro:  { pyro: R('燃烧', 1, 'burn', 2), hydro: R('绽放', 1, 'seed'),
               anemo: R('扩散', 1, 'spread'), geo: R('结晶', 1, 'crystal') }
  };
  function reactionOf(aura, atkEl) {
    if (!aura || !atkEl || atkEl === 'phys' || atkEl === 'omni') return null;
    var row = REACTION[aura];
    return (row && row[atkEl]) || null;
  }

  /* ================= 技能预算 ================= */
  var BUDGET = {
    HP: 10,
    DICE: 8,
    DECK: 20,
    HAND_MAX: 10,
    DRAW: 2,
    START_HAND: 5,
    ENERGY_MAX: 3,
    REROLLS: 1,
    SUPPORT_MAX: 2,         // 支援区上限
    EQUIP_MAX: 1,           // 每名角色最多 1 件装备
    ROUND_CAP: 40,          // 模拟器防死循环
    ATK:    { el: 1, any: 2, dmg: 1, energy: 1, attach: false },
    SKILL:  { el: 2, any: 2, dmg: 2, energy: 1, attach: true },
    BURST:  { el: 3, any: 2, dmg: 4, energy: 3, attach: true },
    SWITCH: { el: 0, any: 1 }
  };

  /* 元素爆发附带效果 */
  var BURST_FX = {
    pyro:    { fx: 'splash',  arg: 1, text: '追加 1 点伤害给对手另一名随机存活角色' },
    hydro:   { fx: 'heal',    arg: 2, text: '回复自身 2 点生命' },
    cryo:    { fx: 'freeze',  arg: 1, text: '目标冻结，使用行动牌或换人可解除' },
    electro: { fx: 'tax',     arg: 2, text: '对手本回合下次行动骰耗 +2' },
    anemo:   { fx: 'knock',   arg: 1, text: '击退：对手必须切换角色' },
    dendro:  { fx: 'burn',    arg: 2, text: '目标 2 回合内每回合开始受 1 点伤害' },
    geo:     { fx: 'shield',  arg: 2, text: '自身获得 2 点护盾' }
  };

  /* ================= 能力域 → 技能名 ================= */
  var DOMAINS = {
    text:   { name: '文本',     atk: '补全', skill: '续写', burst: '万字长卷' },
    reason: { name: '推理',     atk: '推演', skill: '思维链', burst: '顿悟' },
    code:   { name: '代码',     atk: '编译', skill: '重构', burst: '一次跑通' },
    image:  { name: '图像',     atk: '落笔', skill: '构图', burst: '渲染' },
    video:  { name: '视频',     atk: '定格', skill: '运镜', burst: '长镜头' },
    ctx:    { name: '长上下文', atk: '检索', skill: '精读', burst: '全库通读' }
  };
  function domainOf(m) {
    if (!m) return 'text';
    if (m.media === 't2i') return 'image';
    if (m.media === 't2v') return 'video';
    var n = String(m.name || '').toLowerCase(), raw = m.raw || {};
    if (raw.isReasoning) return 'reason';
    if (/reason|think|qwq|math/.test(n)) return 'reason';
    if (/(^|[^a-z0-9])o[134]([^a-z0-9]|$)/.test(n)) return 'reason';
    if (/code|coder|codex|starcoder/.test(n)) return 'code';
    if (typeof raw.contextWindowTokens === 'number' && raw.contextWindowTokens >= 200000) return 'ctx';
    var t = (m.tags || []).join(' ');
    if (/推理/.test(t)) return 'reason';
    if (/代码/.test(t)) return 'code';
    if (/长上下文|大上下文/.test(t)) return 'ctx';
    return 'text';
  }
  /* 三段技能：普攻 / 战技 / 爆发 */
  function skillsOf(m) {
    var d = DOMAINS[domainOf(m)] || DOMAINS.text, el = elOf(m);
    return [
      { t: 'atk',    name: d.atk,    el: 'phys', cost: { el: BUDGET.ATK.el, any: BUDGET.ATK.any },       dmg: BUDGET.ATK.dmg,   energy: BUDGET.ATK.energy,   attach: false },
      { t: 'skill',  name: d.skill,  el: el,     cost: { el: BUDGET.SKILL.el, any: BUDGET.SKILL.any },   dmg: BUDGET.SKILL.dmg, energy: BUDGET.SKILL.energy, attach: true },
      { t: 'burst',  name: d.burst,  el: el,     cost: { el: BUDGET.BURST.el, any: BUDGET.BURST.any },   dmg: BUDGET.BURST.dmg, energy: BUDGET.BURST.energy, attach: true }
    ];
  }

  /* ================= 卡牌效果表 ================= */
  /* kind: event（事件牌，一次性）/ support（支援牌，带耐久）/ equip（装备牌，挂在角色身上）
   * cost: 骰耗（任意骰）；hp: 支援耐久（事件 / 装备为 0）；atk: 伤害加成（展示用）
   * fx / n / arg: 引擎读的效果描述；规则文本在 game-skill.js 的 rule 字段里 */
  var CARDS = {
    /* ---- skill 卡 = 事件牌 ---- */
    'sk-websearch':    { kind: 'event',   cost: 1, hp: 0, atk: 0, fx: 'draw',        n: 2 },
    'sk-codeinterp':   { kind: 'event',   cost: 2, hp: 0, atk: 2, fx: 'atkBonus',    n: 2 },
    'sk-browser':      { kind: 'event',   cost: 1, hp: 0, atk: 0, fx: 'discardOpp',  n: 1 },
    'sk-computer':     { kind: 'event',   cost: 2, hp: 0, atk: 0, fx: 'taxOpp',      n: 2 },
    'sk-filesystem':   { kind: 'event',   cost: 0, hp: 0, atk: 0, fx: 'draw',        n: 1 },
    'sk-docparse':     { kind: 'event',   cost: 1, hp: 0, atk: 0, fx: 'drawHeal',    n: 1 },
    'sk-imagegen':     { kind: 'event',   cost: 2, hp: 0, atk: 1, fx: 'snipe',       n: 1 },
    'sk-deepresearch': { kind: 'event',   cost: 2, hp: 0, atk: 0, fx: 'draw',        n: 3 },
    'sk-dataanalysis': { kind: 'event',   cost: 1, hp: 0, atk: 0, fx: 'rerollAll',   n: 1 },
    'sk-sql':          { kind: 'event',   cost: 1, hp: 0, atk: 0, fx: 'breakSupport',n: 1 },
    'sk-git':          { kind: 'event',   cost: 1, hp: 0, atk: 0, fx: 'discount',    n: 1 },
    'sk-shell':        { kind: 'event',   cost: 3, hp: 0, atk: 2, fx: 'strike',      n: 2 },
    'sk-email':        { kind: 'event',   cost: 1, hp: 0, atk: 0, fx: 'drawTax',     n: 1 },
    'sk-calendar':     { kind: 'event',   cost: 1, hp: 0, atk: 0, fx: 'freeSwitch',  n: 1 },
    'sk-kb':           { kind: 'event',   cost: 1, hp: 0, atk: 0, fx: 'drawPerSup',  n: 1 },
    'sk-workflow':     { kind: 'event',   cost: 2, hp: 0, atk: 0, fx: 'drawDiscount',n: 2 },
    'sk-stt':          { kind: 'event',   cost: 0, hp: 0, atk: 0, fx: 'cycle',       n: 1 },
    'sk-tts':          { kind: 'event',   cost: 2, hp: 0, atk: 0, fx: 'heal',        n: 2 },
    /* ---- mcp 卡 = 装备牌 / 常驻支援牌 ---- */
    'mcp-filesystem':  { kind: 'support', cost: 2, hp: 4, atk: 0, fx: 'omniPerRound',n: 1 },
    'mcp-github':      { kind: 'support', cost: 2, hp: 4, atk: 0, fx: 'skillDiscount',n: 1 },
    'mcp-postgres':    { kind: 'support', cost: 2, hp: 4, atk: 0, fx: 'drawEnd',     n: 1 },
    'mcp-memory':      { kind: 'equip',   cost: 2, hp: 0, atk: 0, fx: 'energyOnAct', n: 1 },
    'mcp-fetch':       { kind: 'support', cost: 2, hp: 4, atk: 1, fx: 'atkUp',       n: 1 },
    'mcp-seqthink':    { kind: 'equip',   cost: 2, hp: 0, atk: 2, fx: 'burstUp',     n: 2 },
    'mcp-puppeteer':   { kind: 'support', cost: 2, hp: 4, atk: 0, fx: 'switchFree',  n: 1 },
    'mcp-playwright':  { kind: 'support', cost: 2, hp: 4, atk: 1, fx: 'skillPing',   n: 1 },
    'mcp-slack':       { kind: 'support', cost: 2, hp: 4, atk: 0, fx: 'extraReroll', n: 1 },
    'mcp-notion':      { kind: 'support', cost: 2, hp: 4, atk: 0, fx: 'drawLow',     n: 1 },
    'mcp-gdrive':      { kind: 'support', cost: 2, hp: 4, atk: 0, fx: 'recycle',     n: 1 },
    'mcp-sqlite':      { kind: 'equip',   cost: 2, hp: 0, atk: 0, fx: 'armor',       n: 1 },
    'mcp-brave':       { kind: 'support', cost: 2, hp: 4, atk: 0, fx: 'reactUp',     n: 1 },
    'mcp-everart':     { kind: 'equip',   cost: 2, hp: 0, atk: 1, fx: 'atkAttach',   n: 1 },
    'mcp-time':        { kind: 'support', cost: 2, hp: 4, atk: 0, fx: 'omniOne',     n: 1 },
    'mcp-everything':  { kind: 'support', cost: 3, hp: 5, atk: 0, fx: 'omniAv',      n: 1 }
  };
  var CARD_KEYS = Object.keys(CARDS);

  // 每组十种牌各两份。自组牌只允许从 CARDS 选取。
  var PRESETS = [
    { name:'星火快攻', text:'积攒能量，强化下一击',
      keys:['sk-codeinterp','sk-shell','sk-filesystem','sk-websearch','sk-docparse','sk-git','sk-imagegen','mcp-memory','mcp-playwright','mcp-seqthink'] },
    { name:'潮汐轮转', text:'低费换人，连续触发元素反应',
      keys:['sk-calendar','sk-workflow','sk-git','sk-dataanalysis','sk-websearch','sk-filesystem','mcp-puppeteer','mcp-everart','mcp-brave','mcp-github'] },
    { name:'磐石守阵', text:'护甲减伤，回复生命并拆除支援',
      keys:['sk-tts','sk-docparse','sk-sql','sk-computer','sk-websearch','sk-shell','mcp-sqlite','mcp-memory','mcp-filesystem','mcp-fetch'] }
  ];
  // 用短标题展示作用，详情保留原工具名。
  var TITLES={
    'sk-websearch':'检索补给','sk-codeinterp':'强力编译','sk-browser':'干扰',
    'sk-computer':'指令阻塞','sk-filesystem':'文件速取','sk-docparse':'整理恢复',
    'sk-imagegen':'定点绘制','sk-deepresearch':'深度研究','sk-dataanalysis':'重投骰子',
    'sk-sql':'拆解支援','sk-git':'版本回退','sk-shell':'终端冲击','sk-email':'邮件拦截',
    'sk-calendar':'换班','sk-kb':'知识检索','sk-workflow':'流程加速','sk-stt':'语音转写','sk-tts':'治愈之声',
    'mcp-filesystem':'资源调度','mcp-github':'协作开发','mcp-postgres':'定时备份',
    'mcp-memory':'能量记忆','mcp-fetch':'普攻强化','mcp-seqthink':'爆发增幅',
    'mcp-puppeteer':'快速轮换','mcp-playwright':'战技增幅','mcp-slack':'额外重掷',
    'mcp-notion':'紧急补给','mcp-gdrive':'云端轮替','mcp-sqlite':'数据护甲',
    'mcp-brave':'反应增幅','mcp-everart':'元素着色','mcp-time':'校准骰面','mcp-everything':'万能调度'
  };
  var ECHO = {
    pyro:'strike', electro:'strike', anemo:'strike', hydro:'heal', dendro:'heal', cryo:'shield', geo:'shield'
  };
  var ECHO_TEXT={strike:'对敌方出战者造成 1 点伤害',heal:'我方出战者回复 1 点生命',shield:'我方出战者获得 1 点护盾'};

  w.DuelData = {
    TITLES:TITLES, PRESETS:PRESETS, ECHO:ECHO, ECHO_TEXT:ECHO_TEXT,
    ELEMENTS: ELEMENTS, AURA_ELS: AURA_ELS, EL: EL, OMNI: 'omni', PHYS: 'phys',
    VENDOR_EL: VENDOR_EL, elOfVendor: elOfVendor, elOf: elOf, vendorCovered: vendorCovered,
    REACTION: REACTION, reactionOf: reactionOf,
    BUDGET: BUDGET, BURST_FX: BURST_FX,
    DOMAINS: DOMAINS, domainOf: domainOf, skillsOf: skillsOf,
    CARDS: CARDS, CARD_KEYS: CARD_KEYS
  };
})(typeof window !== 'undefined' ? window : globalThis);
