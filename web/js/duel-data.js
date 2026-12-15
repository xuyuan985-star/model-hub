/* duel-data.js — 「模型对决」数值表 / 元素表 / 反应表（纯数据：无 DOM、无网络、无依赖）
 *
 * 第 12 条：仿原神「七圣召唤」的对战数值全部从这里来，duel.js 的引擎和界面只读不改。
 * 加载顺序（index.html 由队长接）：duel-data.js → game-skill.js → duel.js
 * 本文件不引用任何其它脚本，可直接在 Node 里 eval 跑模拟器（tools/_duel.cjs 就是这么做的）。
 *
 * ───────────────────────────── 数值预算表 ─────────────────────────────
 * 一、硬规则（照抄七圣召唤）
 *   · 双方各 3 名角色卡，每名 10 点生命；3 名全倒判负。
 *   · 每回合掷 8 颗元素骰（火/水/冰/雷/风/草/岩 + 万能），可重掷 1 次；
 *     先手方第 1 回合只有 5 颗骰（这是本局唯一给先手方的补偿，见「平衡依据」）。
 *   · 行动阶段：双方同时选行动 → 按先手权顺序揭示执行 → 双方都「结束回合」后进入结束阶段。
 *   · 手牌上限 10 张，每回合摸 2 张，起手 5 张。
 *   · 行动消耗骰子；本回合累计消耗 = 行动值，行动值小的一方拿下一回合先手权（相等则本回合后手方拿）。
 *   · 切换角色消耗 1 颗任意骰。
 *
 * 二、技能预算（每颗骰子的伤害价值是整套数值的锚）
 *   ┌──────────┬──────┬───────────┬────────┬────────┬──────────┐
 *   │ 行动     │ 骰耗 │ 构成      │ 伤害   │ 能量   │ 伤害/骰  │
 *   ├──────────┼──────┼───────────┼────────┼────────┼──────────┤
 *   │ 普通攻击 │  3   │ 1 元素+2 任│ 1 物理 │ +1     │ 0.33     │
 *   │ 元素战技 │  4   │ 2 元素+2 任│ 2 元素 │ +1     │ 0.50     │
 *   │ 元素爆发 │  5   │ 3 元素+2 任│ 4 元素 │ 需 3   │ 0.80     │
 *   │ 切换角色 │  1   │ 1 任意    │ —      │ —      │ —        │
 *   └──────────┴──────┴───────────┴────────┴────────┴──────────┘
 *   能量上限 3；爆发打空能量。战技 / 爆发会附着自身元素，物理普攻不附着。
 *
 * 三、反应倍率（照抄七圣召唤，+N 是「本次伤害追加」）
 *   蒸发 +2   融化 +2   超载 +1（击退：对手必须换人）   感电 +1（目标下次行动骰耗 +1）
 *   冻结 +1（目标下次行动被跳过）   扩散 +1（把被扩散的元素洒给对手其余存活角色）
 *   燃烧 +1（目标 2 回合内每回合开始受 1 点伤害）   绽放 +1（草原核：对手另一名随机存活角色受 1 点伤害）
 *   结晶 +1（攻击方当前角色 +1 护盾）   物理：不反应、不清附着   同元素：无反应、附着保留
 *   风 / 岩自身不附着，只能与已有附着反应。
 *
 * 四、卡牌价值表（1 颗骰 ≈ 0.5 价值，事件牌略高因为一次性且占手牌）
 *   1 点伤害（当前目标）0.5   1 点伤害（任意目标）0.6   1 点治疗 0.45   1 点护盾 0.45
 *   摸 1 张牌 0.35            本次攻击 +1 伤害 0.5      骰耗 -1（单次）0.5
 *   对手下次骰耗 +1 0.45      弃对手 1 张手牌 0.5       弃对手 1 张支援/装备 0.8
 *   额外重掷 1 次 0.3         免费切换 1 次 0.5
 *   支援牌耐久：2 费 4 点、3 费 5 点，每回合结束 -1，归零离场（给「SQL Query」这类拆牌留口子）。
 *
 * 五、平衡依据（为什么是这套数）
 *   1) 8 颗骰最多排 2 个战技（4+4）或 战技+普攻（4+3），所以「标准回合」= 2 次行动。
 *   2) 标准回合期望伤害 = 战技 2 + 战技 2 = 4 点；算上反应（期望 +0.5）与卡牌（期望 +0.3），
 *      实际净伤害约 3.5~4 点 / 回合；护盾、治疗、切换会再扣掉一部分。
 *   3) 3 名角色共 30 点生命 → 30 / 3.7 ≈ 8 回合，加上溢出浪费与首回合 5 骰的空转，
 *      落在 8~14 回合区间（实测见 tools/_duel.cjs 的 200 局统计）。
 *   4) 先手方的优势是「同一步里先结算」：先手方打空对手当前角色时，后手方这一步的行动落空。
 *      补偿有两处：首回合只有 5 颗骰（打不出 2 个战技），以及行动值规则（多花骰子就丢下回合先手）。
 *      200 局实测先手胜率目标 45%~55%。
 *   5) 骰面只出「自己队伍里 3 名角色的元素 + 万能」：七圣召唤原规则是 7 种全随机，
 *      但这里 3 名角色就是全部元素来源，全随机会让战技几乎永远凑不齐同色，重掷沦为摆设；
 *      队伍元素互不相同（开战时强制去重）才能凑出反应，这是照抄玩法后的唯一规则改动。
 */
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
    FIRST_DICE: 5,          // 先手方第 1 回合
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

  /* 元素爆发附带效果（照抄七圣召唤的元素特性，数值按 0.5/骰 折算） */
  var BURST_FX = {
    pyro:    { fx: 'splash',  arg: 1, text: '追加 1 点伤害给对手另一名随机存活角色' },
    hydro:   { fx: 'heal',    arg: 2, text: '回复自身 2 点生命' },
    cryo:    { fx: 'freeze',  arg: 1, text: '目标下次行动被跳过' },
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

  w.DuelData = {
    ELEMENTS: ELEMENTS, AURA_ELS: AURA_ELS, EL: EL, OMNI: 'omni', PHYS: 'phys',
    VENDOR_EL: VENDOR_EL, elOfVendor: elOfVendor, elOf: elOf, vendorCovered: vendorCovered,
    REACTION: REACTION, reactionOf: reactionOf,
    BUDGET: BUDGET, BURST_FX: BURST_FX,
    DOMAINS: DOMAINS, domainOf: domainOf, skillsOf: skillsOf,
    CARDS: CARDS, CARD_KEYS: CARD_KEYS
  };
})(typeof window !== 'undefined' ? window : globalThis);
