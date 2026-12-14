/* game.js — 模型抽卡（卡包 / 成就 / 奖励 三个板块）。玩法与「100 张卡」网页一致，抽的是 AI 模型。
 * 卡图四层：按模型 key 登记的补图（vcardOf，w.PX_VCARD）/ 像素小人（pxCard）/ Seedream 立绘（illOf）/ 厂家 logo 兜底（cardImg）；后三层按模型名归到 7 个家族。
 * 稀有度按综合智能指数排名：UR 前 3，SSR 前 15，SR 前 55，其余 R（无指数池 / 媒体池各有自己的阈值）。
 * 进度：抽到 R +1 格，SR +2，SSR +5，UR +8（CELLS）；满 10 格升一级，升级礼包手动领 2 个基础卡包（LV_GIFT_BASIC）。
 * 概率随等级平滑成长、渐近收敛：t = 1 - exp(-(level - 1) / 28)，UR 0.25→1.80、SSR 1.60→8.00、SR 10.50→27.00，R 取余
 * （Lv1 实测 R 87.65 / SR 10.50 / SSR 1.60 / UR 0.25）。保底：SR 10 包 / SSR 45 包 / UR 80 包内必出（PITY_LIMIT）。
 * 时间奖励只在应用前台时累计。ES2019，面向 Chrome 91 WebView。
 */
(function (w) {
  'use strict';
  var C = w.Core, esc = C.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var STORE = 'game.json';
  var RARITY = ['R', 'SR', 'SSR', 'UR'];
  var RARITY_COLOR = { R: '#8a94a6', SR: '#3b82f6', SSR: '#f59e0b', UR: '#ec4899' };
  var CELLS = { R: 1, SR: 2, SSR: 5, UR: 8 };
  var CUT = { UR: 3, SSR: 15, SR: 55 };
  var PACK_NAME = { basic: '基础卡包', sr: 'SR 卡包', ssr: 'SSR 卡包', ur: 'UR 卡包' };
  var GUARANTEE = { basic: null, sr: 'SR', ssr: 'SSR', ur: 'UR' };
  var CARDS_PER_PACK = 1;
  var PERIOD = 5 * 60 * 1000, TICK = 1000, PEND_CAP = 6;
  var HOLD_MS = 1100, TAP_MS = 260;
  // 封条分 10 节：从左或从右单向撕一整条，每节约占封条宽度的 1/10
  var TEAR_STEPS = 10;
  // 撕到 90% 就自动把剩下那一成「唰」一下带走（手感上不给「还差一点点」的顿挫）；跟随 TEAR_STEPS 算，别写死
  var AUTO_FINISH_STEPS = Math.round(TEAR_STEPS * 0.9);
  var LV_MAX = 9999, LV_GIFT_BASIC = 2;
  // 重复性里程碑：页面上每类只显示下一个未领的，领完自动换下一档
  var DRAW_MILESTONES = [10, 50, 100, 300, 1000, 3000, 10000, 30000];
  var OPEN_MILESTONES = [10, 50, 100, 300, 1000, 3000];
  var COLLECT_MILESTONES = [10, 25, 50, 100, 150, 300];
  var PACK_COLOR = { basic: '#8a94a6', sr: '#3b82f6', ssr: '#f59e0b', ur: '#ec4899', v: '#14b8a6' };
  var GIFT_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3" y="9" width="18" height="12" rx="2" fill="currentColor" opacity=".85"/><rect x="2" y="6" width="20" height="4.5" rx="1.5" fill="currentColor"/><rect x="10.8" y="6" width="2.4" height="15" fill="#000" opacity=".22"/><path d="M12 6C10 2.6 6.2 3 6.8 5.6 7.2 7 9.8 6.6 12 6zM12 6c2-3.4 5.8-3 5.2-.4-.4 1.4-3 1-5.2.4z" fill="currentColor"/></svg>';
  var VENDORS = ['OpenAI', 'Anthropic', 'Google', 'DeepSeek'];
  // 历史模型名录（全档，含开源 / 蒸馏 / 微调 / 社区衍生）：太老，稀有度封顶 SR
  // [key, 名称, 厂家, 智能分, 稀有度, 发布, 特点词(用/隔开)]
  var LEGACY = [
    // —— 大参数旗舰（降 SR）——
    ['gemini-1.5-pro', 'Gemini 1.5 Pro', 'Google', 46, 'SR', '2024-02', '长上下文/多模态'],
    ['deepseek-v2', 'DeepSeek-V2 67B', 'DeepSeek', 45, 'SR', '2024-05', '开源/MoE/MLA'],
    ['gpt-4', 'GPT-4', 'OpenAI', 44, 'SR', '2023-03', '闭源/旗舰'],
    ['palm-2', 'PaLM 2', 'Google', 43, 'SR', '2023-05', '多模态/旗舰'],
    ['gpt-4o', 'GPT-4o', 'OpenAI', 42, 'SR', '2024-05', '闭源/多模态'],
    ['gpt-4-turbo', 'GPT-4 Turbo', 'OpenAI', 42, 'SR', '2023-11', '闭源/指令增强'],
    ['claude-2', 'Claude 2', 'Anthropic', 41, 'SR', '2023-07', '闭源/长文'],
    ['mistral-large', 'Mistral Large', 'Mistral AI', 41, 'SR', '2024-06', '闭源/MoE'],
    ['llama-2-70b', 'Llama 2 70B', 'Meta', 39, 'SR', '2023-07', '开源/旗舰'],
    ['mixtral-8x22b', 'Mixtral 8x22B', 'Mistral AI', 40, 'SR', '2023-12', '开源/MoE'],
    ['qwen-72b', 'Qwen 72B', 'Qwen', 38, 'SR', '2024-06', '开源/多语言'],
    ['llama-3-70b', 'Llama 3 70B', 'Meta', 38, 'SR', '2024-04', '开源/对话'],
    ['command', 'Cohere Command', 'Cohere', 36, 'SR', '2023-05', '企业级/闭源'],
    ['internlm-20b', 'InternLM 20B', 'Shanghai AI Lab', 35, 'SR', '2023-10', '开源/中英'],
    ['blue-lm-50b', 'BlueLM 50B', 'Microsoft', 34, 'SR', '2023-08', '开源/多语言'],
    ['palm', 'PaLM 540B', 'Google', 34, 'SR', '2022-04', '闭源/上古旗舰'],
    ['yi-34b', 'Yi 34B', '01.AI', 33, 'SR', '2023-11', '开源/中文'],
    ['gpt-3.5', 'GPT-3.5 Turbo', 'OpenAI', 33, 'SR', '2023-03', '闭源/指令'],
    ['claude-3-haiku', 'Claude 3 Haiku', 'Anthropic', 32, 'SR', '2024-02', '闭源/极速'],
    ['gemini-1.5-flash', 'Gemini 1.5 Flash', 'Google', 30, 'SR', '2024-02', '轻量/极速'],
    ['vicuna-33b', 'Vicuna 33B', 'LMSYS', 29, 'SR', '2023-03', '开源/对话'],
    ['mixtral-8x7b', 'Mixtral 8x7B', 'Mistral AI', 28, 'SR', '2023-12', '开源/MoE'],
    ['mpt-30b', 'MPT-30B', 'Mosaic', 27, 'SR', '2023-07', '开源'],
    ['claude-1', 'Claude 1', 'Anthropic', 26, 'SR', '2023-03', '闭源'],
    ['orca-2', 'Orca-2 13B', 'Microsoft', 26, 'SR', '2023-12', '蒸馏/指令'],
    ['code-llama-34b', 'Code Llama 34B', 'Meta', 25, 'SR', '2023-06', '开源/代码'],
    ['mistral-7b', 'Mistral 7B', 'Mistral AI', 25, 'SR', '2023-10', '开源'],
    ['llama-2-13b', 'Llama 2 13B', 'Meta', 24, 'SR', '2023-07', '开源/对话'],
    ['starcoder2', 'StarCoder2 15B', 'BigCode', 21, 'SR', '2023-09', '开源/代码'],
    ['gpt-3', 'GPT-3 175B', 'OpenAI', 22, 'SR', '2020-06', '闭源/补全'],
    ['falcon-180b', 'Falcon 180B', 'TII', 31, 'SR', '2023-05', '开源/多语言'],
    // —— 小参数 / 开源（R）——
    ['deepseek-67b', 'DeepSeek 67B', 'DeepSeek', 27, 'R', '2023-11', '开源/中文'],
    ['qwen-14b', 'Qwen 14B', 'Qwen', 19, 'R', '2023-08', '开源/多语言'],
    ['gemma-7b', 'Gemma 7B', 'Google', 17, 'R', '2024-02', '开源/多语言'],
    ['qwen-1.5-7b', 'Qwen 1.5 7B', 'Qwen', 17, 'R', '2024-02', '开源/中文'],
    ['baichuan-13b-chat', 'Baichuan 13B Chat', 'Baichuan', 16, 'R', '2023-06', '开源/中文/对话'],
    ['qwen-7b', 'Qwen 7B', 'Qwen', 16, 'R', '2023-08', '开源/中文'],
    ['codex', 'Codex', 'OpenAI', 16, 'R', '2021-07', '闭源/代码'],
    ['baichuan-7b', 'Baichuan 7B', 'Baichuan', 13, 'R', '2023-03', '开源/中文'],
    ['chatglm-6b', 'ChatGLM 6B', 'Tsinghua', 15, 'R', '2023-03', '开源/中英'],
    ['skywork-13b', 'Skywork 13B', 'Skywork', 15, 'R', '2024-01', '开源'],
    ['dolphin-13b', 'Dolphin 13B', 'Cognitive', 14, 'R', '2024-01', '微调/对齐'],
    ['wizardlm-13b', 'WizardLM 13B', 'Microsoft', 14, 'R', '2023-08', '微调/指令'],
    ['falcon-7b', 'Falcon 7B', 'TII', 14, 'R', '2023-05', '开源'],
    ['zephyr-7b', 'Zephyr 7B', 'HuggingFace', 14, 'R', '2023-10', '开源/对齐'],
    ['nous-hermes-13b', 'Nous-Hermes 13B', 'Nous', 15, 'R', '2023-11', '微调/角色'],
    ['open-llama', 'OpenLLaMA 13B', 'OpenLLaMA', 13, 'R', '2023-07', '开源'],
    ['vicuna-7b', 'Vicuna 7B', 'LMSYS', 13, 'R', '2023-03', '开源/对话'],
    ['guanaco-13b', 'Guanaco 13B', 'TheBloke', 13, 'R', '2023-03', '微调/对话'],
    ['code-llama-13b', 'Code Llama 13B', 'Meta', 15, 'R', '2023-06', '开源/代码'],
    ['code-llama-7b', 'Code Llama 7B', 'Meta', 12, 'R', '2023-06', '开源/代码'],
    ['mpt-7b', 'MPT-7B', 'Mosaic', 11, 'R', '2023-07', '开源'],
    ['starcoder', 'StarCoder 3B', 'BigCode', 12, 'R', '2023-05', '开源/代码'],
    ['redpajama-13b', 'RedPajama 13B', 'Together', 12, 'R', '2023-07', '开源'],
    ['olmo-7b', 'OLMo 7B', 'AI2', 11, 'R', '2024-01', '全开源'],
    ['falcon-11b', 'Falcon 11B', 'TII', 14, 'R', '2023-05', '开源'],
    ['llama-3-8b', 'Llama 3 8B', 'Meta', 24, 'R', '2024-04', '开源/对话'],
    ['llama-2-7b', 'Llama 2 7B', 'Meta', 15, 'R', '2023-07', '开源'],
    ['llama-1-13b', 'Llama 1 13B', 'Meta', 12, 'R', '2023-02', '开源'],
    ['llama-1-7b', 'Llama 1 7B', 'Meta', 9, 'R', '2023-02', '开源'],
    ['gpt-neox', 'GPT-NeoX 20B', 'EleutherAI', 13, 'R', '2022-02', '开源'],
    ['gpt-j', 'GPT-J 6B', 'EleutherAI', 9, 'R', '2021-11', '开源'],
    ['opt-13b', 'OPT 13B', 'Meta', 11, 'R', '2022-05', '开源'],
    ['opt-1.3b', 'OPT 1.3B', 'Meta', 8, 'R', '2022-05', '开源/小参数'],
    ['bloom-56b', 'BLOOM 56B', 'BigScience', 18, 'R', '2022-10', '开源/多语言'],
    ['bloom-7b', 'BLOOM 7B', 'BigScience', 10, 'R', '2022-10', '开源/多语言'],
    // —— 蒸馏版（R）——
    ['phi-2', 'Phi-2 2.7B', 'Microsoft', 18, 'R', '2023-12', '蒸馏/小模型'],
    ['phi-1', 'Phi-1 1.3B', 'Microsoft', 12, 'R', '2023-04', '蒸馏/小模型'],
    ['orca-1', 'Orca 1 13B', 'Microsoft', 16, 'R', '2023-09', '蒸馏'],
    ['gemma-2b', 'Gemma 2B', 'Google', 13, 'R', '2024-02', '端侧/蒸馏'],
    // —— 微调版（R）——
    ['alpaca-13b', 'Alpaca 13B', 'Stanford', 10, 'R', '2023-03', '微调/对话'],
    ['self-instruct', 'Self-Instruct', 'Allen Institute', 8, 'R', '2022-12', '微调/指令'],
    ['dolly-12b', 'Dolly 12B', 'Databricks', 10, 'R', '2023-03', '微调/开源数据'],
    ['samantha-13b', 'Samantha 13B', 'Cohere', 11, 'R', '2023-07', '微调/对话'],
    ['kokoro-13b', 'Kokoro 13B', 'Bloomberg', 12, 'R', '2023-03', '微调'],
    ['thebloke-codevicuna', 'CodeVicuna 13B', 'TheBloke', 13, 'R', '2023-04', '微调/代码'],
    // —— 社区衍生 / 蒸馏魔改版（R）——
    ['qwen-ds-distill', 'Qwen 蒸馏 DeepSeek 版', '社区', 15, 'R', '2024-06', '社区/蒸馏衍生'],
    ['qwen-phi-distill', 'Qwen 蒸馏 Phi 版', '社区', 10, 'R', '2024-08', '社区/蒸馏/小模型'],
    ['ds-math-7b', 'DeepSeek 数学 7B', 'DeepSeek', 10, 'R', '2023-12', '开源/数学'],
    // —— 上古（R）——
    ['t5-11b', 'T5 11B', 'Google', 12, 'R', '2020-07', '多任务/指令型'],
    ['gpt-2', 'GPT-2 1.5B', 'OpenAI', 6, 'R', '2019-02', '闭源/上古'],
    ['jurassic-2b', 'Jurassic 2B', 'AI21', 8, 'R', '2022-07', '开源/上古']
  ];
  var LEGACY_RAR = {};
  LEGACY.forEach(function (l) { LEGACY_RAR[l[0]] = l[4]; });
  // 等级奖励：前 50 级保留原策划，之后每 5 级一档直到 Lv.9999；页面每类只显示下一档
  var CURATED_LV = { 5: { basic: 3 }, 10: { sr: 1 }, 15: { v: { Google: 1 } }, 20: { ssr: 1 }, 30: { ssr: 2 }, 50: { ur: 1 } };
  function levelGive(n) {
    if (CURATED_LV[n]) return CURATED_LV[n];
    if (n >= LV_MAX) return { ur: 3 };
    var give = { basic: 2 + Math.floor(n / 500) };
    if (n % 100 === 0) give.sr = 1;
    if (n % 250 === 0) give.sr = 2;
    if (n % 500 === 0) give.ssr = 1;
    if (n % 1000 === 0) give.ur = 1;
    return give;
  }
  function nextLevelReward() {
    for (var n = 5; n <= 9995; n += 5) {
      if (!S.got['lv' + n]) return { n: n, give: levelGive(n) };
    }
    if (!S.got.lv9999) return { n: 9999, give: levelGive(9999) };
    return null;
  }
  function milestoneGive(i) {
    if (i === 0) return { basic: 1 };
    if (i === 1) return { basic: 2 };
    if (i === 2) return { basic: 3 };
    if (i === 3) return { sr: 1 };
    if (i === 4) return { sr: 2 };
    if (i === 5) return { ssr: 1 };
    return { basic: 3, ssr: 1 };
  }

  // ---------- 状态 ----------
  // 开局基础卡包数：10 个（v1.1.5 起）。老存档用 STARTER_PACKS 补齐，只补一次
  var STARTER_PACKS = 10;
  function fresh() {
    return {
      level: 1, cells: 0,
      packs: { basic: STARTER_PACKS, sr: 0, ssr: 0, ur: 0, v: {} },   // 开局送 10 个基础卡包
      lvGift: 0,                                       // 升级礼包待领取数（手动领取）
      counts: { R: 0, SR: 0, SSR: 0, UR: 0 },
      drawn: 0, opens: 0,
      collected: {},   // 模型 key -> 厂家名
      skin: {},        // 模型 key -> 当前选中的像素皮肤下标
      illOff: {},      // 【旧字段·只留兼容】模型 key -> 1 = 用户在详情里明确选了像素小人；新默认就是像素优先，读档不再据此决策
      artIll: {},      // 模型 key -> 1 = 用户在详情里明确选了立绘（默认像素优先，只有这里记了才展示立绘）
      bookArt: 'auto', // 图鉴格子展示哪一层：'auto' 跟随每张卡自己的选择（默认像素优先）/ 'px' 强制像素小人 / 'ill' 强制立绘
      ach: {}, got: {},
      timeAcc: 0, timePending: 0,
      notified: 0,       // 已停用：保留字段只为存档兼容（不再推任何通知）
      notifiedAsk: 0,   // 已停用：保留字段只为存档兼容（不再申请通知权限）
      quietTold: 0,     // 是否已经给过「冷却奖励静默累计、不再弹通知」的一次性说明
      week: { k: '', n: 0 }, month: { k: '', n: 0 },
      // —— v1.1.5 新增：纪念成就体系要用的状态 ——
      starter: 0,      // 1 = 已经按 STARTER_PACKS 补过开局卡包
      firstAt: {},     // 模型 key -> 首次抽到的毫秒时间戳
      days: [],        // 最近 30 个登录日（YYYY-MM-DD），用于连续登录与近 7 天柱状图
      opensByDay: {},  // YYYY-MM-DD -> 当天开包数
      skinsUsed: {},   // 换过皮肤的模型 key -> 1
      memSeen: {},     // 纪念成就里已经看过「已达成」动画的 id
      // —— 抽卡细节打磨：星辰（重复卡回收）/ 收藏 / 保底计数 / 十连偏好 ——
      stardust: 0,     // 星辰：重复卡自动折算，可换卡包
      dupe: {},        // 模型 key -> 累计重复次数
      favorites: {},   // 模型 key -> 1
      pity: { since: { SR: 0, SSR: 0, UR: 0 }, best: { SR: 0, SSR: 0, UR: 0 } },   // since：距上次出该稀有度又开了几包；best：历史最长间隔
      tenMode: 0       // 1 = 长按蓄满默认连开 10 包
    };
  }
  var S = (function () {
    var s = C.store.get(STORE, null);
    if (!s || typeof s !== 'object') return fresh();
    var f = fresh();
    Object.keys(f).forEach(function (k) { if (s[k] === undefined) s[k] = f[k]; });
    s.packs = Object.assign({}, f.packs, s.packs || {}); s.packs.v = s.packs.v || {};
    s.counts = Object.assign({}, f.counts, s.counts || {});
    // 图鉴形象选择：新增字段的形状与取值兜底（旧存档没有这两个字段，上面已经按 fresh() 补成默认值）
    if (!s.artIll || typeof s.artIll !== 'object' || Array.isArray(s.artIll)) s.artIll = {};
    if (!s.illOff || typeof s.illOff !== 'object' || Array.isArray(s.illOff)) s.illOff = {};
    if (s.bookArt !== 'px' && s.bookArt !== 'ill') s.bookArt = 'auto';
    // 老存档一次性补齐：只加到 STARTER_PACKS 为止，不叠加，标记后不再补
    if (!s.starter) {
      if (s.packs.basic < STARTER_PACKS) s.packs.basic = STARTER_PACKS;
      s.starter = 1;
    }
    return s;
  })();
  function save() { C.store.set(STORE, S); dropMemApi(); }

  // ---------- 细节打磨：音效 / 演出桥 / 星辰 / 保底 / 收藏 ----------
  // game-sound.js、game-polish.js 都在 game.js 之后加载，所以一律在运行时取，调用全部 try/catch 包住：
  // 演出或音效出任何岔子都不能影响开包主流程，也绝不能往控制台抛错。
  function sfx(kind, tier) {
    try { var G = w.GameSound; if (G && G.sfx) G.sfx(kind, tier); } catch (e) { /* 静默 */ }
  }
  function tearSnd(fn, arg) {
    try { var G = w.GameSound; if (G && G[fn]) G[fn](arg); } catch (e) { /* 静默 */ }
  }
  function pol(name, a, b, c, d) {
    try { var P = w.GamePolish; if (P && P[name]) P[name](a, b, c, d); } catch (e) { /* 静默 */ }
  }
  function soundOn() {
    try { return !w.GameSound || !w.GameSound.isEnabled || w.GameSound.isEnabled(); } catch (e) { return true; }
  }
  // 重复卡折算星辰：按稀有度给，越稀有回得越多
  var STARDUST = { R: 1, SR: 2, SSR: 5, UR: 20 };
  // 保底：这么多包内必出该档或更高档（计数器停在「差一包」的位置，下一包必定触发）
  var PITY_LIMIT = { SR: 10, SSR: 45, UR: 80 };
  // 星辰商店价目（give 走 grant()；vend 随机挑一家）
  var SHOP = [
    { id: 'basic', name: '基础卡包', sub: '随机 1 张', price: 10, give: { basic: 1 } },
    { id: 'sr', name: 'SR 卡包', sub: '保底 SR 以上', price: 30, give: { sr: 1 } },
    { id: 'ssr', name: 'SSR 卡包', sub: '保底 SSR 以上', price: 120, give: { ssr: 1 } },
    { id: 'ur', name: 'UR 卡包', sub: '必出 UR', price: 600, give: { ur: 1 } },
    { id: 'ten', name: '基础十连', sub: '一次给 10 包', price: 90, give: { basic: 10 } },
    { id: 'vend', name: '厂家卡包', sub: '随机一家', price: 20, give: { v: 1 } }
  ];
  var HEART_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.6s-7.6-4.7-7.6-10.2A4.3 4.3 0 0 1 12 7.4a4.3 4.3 0 0 1 7.6 3c0 5.5-7.6 10.2-7.6 10.2z"/></svg>';
  var HEART_SVG_S = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 14.2s-5.2-3.3-5.2-7.2A2.9 2.9 0 0 1 8 5a2.9 2.9 0 0 1 5.2 2c0 3.9-5.2 7.2-5.2 7.2z"/></svg>';
  function isFav(key) { return !!(S.favorites && S.favorites[key]); }
  function toggleFav(key) {
    S.favorites = S.favorites || {};
    if (S.favorites[key]) delete S.favorites[key]; else S.favorites[key] = 1;
    save();
    return !!S.favorites[key];
  }
  function pityState() {
    var p = S.pity;
    // 形状不对就整体重建成默认值，绝不抛：since / best 不是对象时（存档里写成 5 / 'x'），
    // 原来那版会在 'use strict' 下对基元赋属性抛 TypeError（Cannot create property 'SR' on number '5'），
    // 抽卡页整页砖掉，而且页内没有任何自救入口。
    if (!p || typeof p !== 'object' || Array.isArray(p)) p = S.pity = {};
    if (!p.since || typeof p.since !== 'object' || Array.isArray(p.since)) p.since = {};
    if (!p.best || typeof p.best !== 'object' || Array.isArray(p.best)) p.best = {};
    ['SR', 'SSR', 'UR'].forEach(function (k) {
      var s = +p.since[k], b = +p.best[k];
      // 计数必须是非负整数且停在「差一包」：否则 pityLeft() 会给负数、pityFloor() 会永不到期
      p.since[k] = (isFinite(s) && s >= 0) ? Math.min(Math.floor(s), PITY_LIMIT[k] - 1) : 0;
      p.best[k] = (isFinite(b) && b >= 0) ? Math.floor(b) : 0;
    });
    return p;
  }
  // 记一张卡进保底计数：出到该档或更高档就清零（best 留下历史最长间隔），否则 +1 并停在「差一包」
  function advancePity(rar) {
    var p = pityState(), i = RARITY.indexOf(rar);
    [['SR', 1], ['SSR', 2], ['UR', 3]].forEach(function (it) {
      var k = it[0];
      if (i >= it[1]) { if (p.since[k] > p.best[k]) p.best[k] = p.since[k]; p.since[k] = 0; }
      else p.since[k] = Math.min(p.since[k] + 1, PITY_LIMIT[k] - 1);
    });
  }
  // 下一包必须出的最低档位下标（-1 = 没有保底到期）
  function pityFloor() {
    var p = pityState();
    for (var i = RARITY.length - 1; i >= 1; i--) {
      var k = RARITY[i];
      if (p.since[k] + 1 >= PITY_LIMIT[k]) return i;
    }
    return -1;
  }
  function pityLeft(k) { return Math.max(1, PITY_LIMIT[k] - pityState().since[k]); }
  // 卡包档位 → 撕封条音效的 tier（0..4）
  function packTier(type, vendor) {
    if (vendor) return 2;
    return type === 'ur' ? 4 : type === 'ssr' ? 3 : type === 'sr' ? 2 : 1;
  }
  // 揭晓演出的档位：R 0 / SR 1 / SSR 2 / 闪 SSR 3 / UR 4
  function revealTier(m) {
    if (!m) return 0;
    if (m.rarity === 'UR') return 4;
    if (m.rarity === 'SSR') return isFlash(m) ? 3 : 2;
    if (m.rarity === 'SR') return 1;
    return 0;
  }

  // ---------- 日期键 ----------
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dayKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function monthKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1); }
  function weekKey(d) { var m = new Date(d.getTime()); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return dayKey(m); }

  // ---------- 概率（随等级平滑成长：前期升级明显提升体感，中后期渐近收敛防失控） ----------
  function rates(level) {
    var k = Math.max(0, (level || 1) - 1);
    var t = 1 - Math.exp(-k / 28);
    var ur = +(0.25 + 1.55 * t).toFixed(3);
    var ssr = +(1.60 + 6.40 * t).toFixed(3);
    var sr = +(10.50 + 16.50 * t).toFixed(2);
    return { R: +(100 - sr - ssr - ur).toFixed(3), SR: sr, SSR: ssr, UR: ur };
  }
  function pct(v) {
    if (v >= 99.9) return '≈100%';
    if (v >= 10) return v.toFixed(1) + '%';
    if (v >= 1) return (v % 1 ? v.toFixed(1) : v) + '%';
    return v.toFixed(v < 0.1 ? 3 : 2) + '%';
  }
  function oddsText(level) {
    var r = rates(level);
    return 'R ' + pct(r.R) + ' · SR ' + pct(r.SR) + ' · SSR ' + pct(r.SSR) + ' · UR ' + pct(r.UR);
  }

  // ---------- 模型卡池（四个池子：官方榜 / 无指数模型 / 生图榜 / 视频榜 + 两份历史名录） ----------
  var AXES = [
    { f: 'intelligenceIndex', n: '智能' },
    { f: 'outputTokensPerSecond', n: '速度' },
    { f: 'timeToFirstTokenSeconds', n: '响应', low: true },
    { f: 'priceBlended3to1Per1M', n: '省钱', low: true },
    { f: 'omniscienceIndex', n: '知识' },
    { f: 'contextWindowTokens', n: '上下文' }
  ];
  // 生图 / 生视频榜用 Elo：把 Elo 映射到 0~100 的「综合分」，让卡面、雷达、页脚都能复用同一套版式
  // 媒体池内部按 Elo 定档（不占官方榜的 UR / SSR / SR 名额）。比例对齐官方榜的 4.5% / 18% / 60% / 18%，
  // 让生图 118 张里 UR 3 / SSR 21 / SR 70 / R 24，生视频 39 张里 UR 3 / SSR 7 / SR 23 / R 6 —— 不把好东西全丢进 R。
  var MEDIA = {
    t2i: { label: '生图', src: 'aa_t2i', cut: { UR: 3, SSR: 24, SR: 94 } },
    t2v: { label: '生视频', src: 'aa_t2v', cut: { UR: 3, SSR: 10, SR: 33 } }
  };
  // 媒体模型的六维：Elo / 热度 / 省钱 / 新近 / 开源 / 稳定（由 rows 里现成的字段派生，不引入外部数据）
  var MEDIA_AXES = ['Elo', '热度', '省钱', '新近', '开源', '稳定'];
  var MEDIA_POOL_MIN = 40;   // 媒体 Elo 的下限（Elo 低于它就当 40 分算）
  var MEDIA_POOL_MAX = 1400; // 媒体 Elo 的上限（只用于进度条 / 雷达的满格）
  function mediaScore(elo) {
    if (typeof elo !== 'number' || !isFinite(elo)) return 50;
    var v = (elo - MEDIA_POOL_MIN) / (MEDIA_POOL_MAX - MEDIA_POOL_MIN) * 100;
    return Math.max(1, Math.min(100, v));
  }
  // 无智能指数的模型：优先用 game-unrated.js 的推算指数（app 内其他榜单折算 / 同门类相对位置估算），
  // 没有就按参数量级 + 是否推理 + 是否开源给一个兜底分。池内按分数定档，不占官方榜名额。
  var SIZE_SCORE = { tiny: 8, small: 12, medium: 17, large: 22 };
  var UNRATED_CUT = { UR: 3, SSR: 15, SR: 72 };
  var UNRATED_INDEX = w.GAME_UNRATED_INDEX || {};
  var UNRATED_SRC = w.GAME_UNRATED_SRC || {};
  function unratedScore(m, key) {
    var v = UNRATED_INDEX[key];
    if (typeof v === 'number' && isFinite(v)) return v;
    var s = SIZE_SCORE[m.sizeClass];
    if (typeof s !== 'number') s = 14;
    if (m.isReasoning) s += 4;
    if (m.isOpenWeights) s += 2;
    return s;
  }
  function unratedTags(m, key) {
    var t = [];
    var size = { tiny: '端侧', small: '小参数', medium: '中参数', large: '大参数' }[m.sizeClass];
    if (size) t.push(size);
    if (m.isReasoning) t.push('推理');
    if (m.isOpenWeights) t.push('开源');
    if (!t.length) t.push('在榜');
    var src = UNRATED_SRC[key];
    t.push(src === 'x' ? '榜单折算' : (typeof UNRATED_INDEX[key] === 'number' ? '能力估算' : '参数推算'));
    return t;
  }
  var cat = { ver: null, list: [], by: {}, vendor: {}, pools: [] };
  var ROSTER_RAR = {};   // game-roster.js 名录自带的稀有度（封顶 SR）
  function catalog() {
    var sAA = C.sources.aa, sT2I = C.sources.aa_t2i, sT2V = C.sources.aa_t2v;
    var roster = w.GAME_ROSTER || [];
    // 缓存键要覆盖所有来源：任何一份数据变了都重新建池，否则拉完不刷新
    var ver = [sAA ? sAA.version : -1, sT2I ? sT2I.version : -1, sT2V ? sT2V.version : -1, roster.length, Object.keys(UNRATED_INDEX).length].join('|');
    if (cat.list.length && cat.ver === ver) return cat;
    var ms = (sAA && sAA.data && sAA.data.models) || [];
    // —— 池 1：官方榜里有智能指数的模型，按同名取最高档 ——
    var best = {}, haveKeys = {};
    ms.forEach(function (m) {
      if (m.intelligenceIndex == null) return;
      var key = m.releaseName || m.name;
      // 无名行直接不进池：key === undefined 会以 "undefined" 落键并照常定档，抽到时 cardArtSvg 读 m.name.length 直接抛
      if (!key) return;
      if (!best[key] || m.intelligenceIndex > best[key].score) {
        best[key] = { key: key, name: String(key), creator: m.creatorName || '未知厂家', score: m.intelligenceIndex, raw: m, pool: 'main' };
      }
    });
    var list = Object.keys(best).map(function (k) { return best[k]; }).sort(function (a, b) { return b.score - a.score; });
    list.forEach(function (x) { haveKeys[x.key] = 1; });
    // —— 池 2：官方榜里没有智能指数的模型（用 game-unrated.js 的推算指数在池内定档）——
    var unrated = {};
    ms.forEach(function (m) {
      if (m.intelligenceIndex != null) return;
      var key = m.releaseName || m.name;
      if (!key) return;   // 无名行不进池（同池 1）
      if (haveKeys[key] || unrated[key]) return;
      unrated[key] = { key: key, name: String(key), creator: m.creatorName || '未知厂家', score: unratedScore(m, key), raw: m, pool: 'unrated', tags: unratedTags(m, key) };
    });
    var unratedList = Object.keys(unrated).map(function (k) { return unrated[k]; }).sort(function (a, b) { return b.score - a.score; });
    unratedList.forEach(function (x, i) {
      x.rarity = i < UNRATED_CUT.UR ? 'UR' : i < UNRATED_CUT.SSR ? 'SSR' : i < UNRATED_CUT.SR ? 'SR' : 'R';
      haveKeys[x.key] = 1;
    });
    // —— 池 3 / 4：生图榜 / 生视频榜，按 Elo 在各自池内定档 ——
    var mediaList = [];
    Object.keys(MEDIA).forEach(function (kind) {
      var def = MEDIA[kind], src = C.sources[def.src];
      var rows = (src && src.data && src.data.rows) || [];
      var arr = rows.filter(function (r) { return r && r.name; }).map(function (r) {
        return {
          key: kind + ':' + r.id, name: r.name, creator: r.creator || '未知厂家',
          score: mediaScore(r.elo), elo: r.elo, media: kind, pool: kind,
          raw: { releaseDate: r.rd, elo: r.elo, appearances: r.appearances, price: r.price, priceUnit: r.priceUnit, ow: r.ow }
        };
      }).sort(function (a, b) { return (b.elo || 0) - (a.elo || 0); });
      arr.forEach(function (x, i) {
        x.rarity = i < def.cut.UR ? 'UR' : i < def.cut.SSR ? 'SSR' : i < def.cut.SR ? 'SR' : 'R';
        mediaList.push(x);
      });
    });
    // —— 名录：game.js 内置 LEGACY + game-roster.js 的古今中外 / HuggingFace 名录 ——
    var legacyList = [];
    ROSTER_RAR = {};
    LEGACY.forEach(function (l) {
      if (haveKeys[l[0]]) return;
      haveKeys[l[0]] = 1;
      legacyList.push({ key: l[0], name: l[1], creator: l[2], score: l[3], raw: { releaseDate: l[5], ctx: '历史收录' }, legacy: true, pool: 'legacy', tags: (l[6] || '').split('/') });
    });
    roster.forEach(function (l) {
      if (!l || !l[0] || haveKeys[l[0]]) return;
      haveKeys[l[0]] = 1;
      // 名录自带稀有度（第 5 个字段），封顶 SR
      ROSTER_RAR[l[0]] = (l[4] === 'SSR' || l[4] === 'UR') ? 'SR' : (l[4] === 'SR' ? 'SR' : 'R');
      legacyList.push({ key: l[0], name: l[1], creator: l[2], score: l[3], raw: { releaseDate: l[5], ctx: '名录收录' }, legacy: true, pool: 'roster', tags: (l[6] || '').split('/') });
    });
    // —— 汇总：官方榜按分数排（保持 UR 前 3 / SSR 前 15 / SR 前 55 的既有语义），其余池子接在后面 ——
    var all = list.concat(mediaList, unratedList, legacyList);
    // 雷达六维：各自在全体模型里取分位数（0~100），响应与价格越低越好；媒体模型走自己的六维
    AXES.forEach(function (a, ai) {
      var vals = list.map(function (x) { return x.raw && x.raw[a.f]; }).filter(function (v) { return typeof v === 'number' && isFinite(v); });
      all.forEach(function (x) {
        if (x.media) return;
        var v = x.raw && x.raw[a.f];
        x.axes = x.axes || [];
        if (typeof v !== 'number' || !isFinite(v) || vals.length < 2) { x.axes[ai] = 0; return; }
        var less = 0, more = 0;
        vals.forEach(function (u) { if (u < v) less++; else if (u > v) more++; });
        x.axes[ai] = Math.round((a.low ? more : less) / (vals.length - 1) * 100);
      });
    });
    // 无指数模型：官方榜只给了上下文 / 尺寸档 / 价位档 / 是否推理 / 是否开源，
    // 速度、响应、价格、知识这四维没有原始数据。这里用可得字段做代理，实在没有的取中位 50，
    // 免得雷达图塌成一个点。
    (function () {
      var scores = list.map(function (x) { return x.score; }).filter(function (v) { return typeof v === 'number'; });
      var ctxs = all.map(function (x) { return x.raw && x.raw.contextWindowTokens; }).filter(function (v) { return typeof v === 'number' && isFinite(v); });
      var PRICE_AXIS = { low: 80, medium: 50, high: 25 };
      unratedList.forEach(function (x) {
        var raw = x.raw || {};
        x.axes = [
          pctOf(scores, x.score),                                    // 智能：推算分在官方榜里的分位
          50,                                                         // 速度：榜上没给，取中位
          50,                                                         // 响应：榜上没给，取中位
          raw.priceClass ? (PRICE_AXIS[raw.priceClass] || 50) : 50,   // 省钱：按价位档
          raw.isReasoning ? 75 : 40,                                  // 知识：推理模型知识面更广
          pctOf(ctxs, raw.contextWindowTokens)                       // 上下文
        ];
      });
    })();
    // 媒体模型六维：Elo / 热度 / 省钱 / 新近 / 开源 / 稳定，各自池内取分位
    Object.keys(MEDIA).forEach(function (kind) {
      var arr = mediaList.filter(function (x) { return x.media === kind; });
      if (!arr.length) return;
      var elo = arr.map(function (x) { return x.elo; }).filter(function (v) { return typeof v === 'number'; });
      var hot = arr.map(function (x) { return x.raw.appearances; }).filter(function (v) { return typeof v === 'number'; });
      var prc = arr.map(function (x) { return x.raw.price; }).filter(function (v) { return typeof v === 'number'; });
      var day = function (d) { return d ? Math.round(Date.parse(d) / 86400000) : 0; };
      var days = arr.map(function (x) { return day(x.raw.releaseDate); }).filter(function (v) { return v > 0; });
      arr.forEach(function (x) {
        var d = day(x.raw.releaseDate);
        x.axes = [
          pctOf(elo, x.elo, false),
          pctOf(hot, x.raw.appearances, false),
          pctOf(prc, x.raw.price, true),
          pctOf(days, d, false),
          x.raw.ow ? 100 : 20,
          50   // 榜上没给稳定性，固定中位
        ];
      });
    });
    var by = { R: [], SR: [], SSR: [], UR: [] }, vendor = {};
    all.forEach(function (x, i) {
      if (x.media) { /* 池内已定档 */ }
      else if (x.legacy) x.rarity = (x.pool === 'roster' ? ROSTER_RAR[x.key] : LEGACY_RAR[x.key]) || 'R';
      else if (x.pool === 'unrated') { /* 池内已定档 */ }
      else x.rarity = i < CUT.UR ? 'UR' : i < CUT.SSR ? 'SSR' : i < CUT.SR ? 'SR' : 'R';
      by[x.rarity].push(x);
      (vendor[x.creator] = vendor[x.creator] || []).push(x);
    });
    cat.ver = ver; cat.list = all; cat.by = by; cat.vendor = vendor;
    cat.pools = [
      { id: 'main', name: '综合智能榜' },
      { id: 't2i', name: '生图榜' },
      { id: 't2v', name: '生视频榜' },
      { id: 'unrated', name: '在榜无指数' },
      { id: 'legacy', name: '历史名录' },
      { id: 'roster', name: '古今中外 · Hugging Face' }
    ];
    return cat;
  }
  // 在 vals 里取 v 的分位（0~100）；low 为真时越小越好
  function pctOf(vals, v, low) {
    if (typeof v !== 'number' || !isFinite(v) || vals.length < 2) return 0;
    var less = 0, more = 0;
    vals.forEach(function (u) { if (u < v) less++; else if (u > v) more++; });
    return Math.round((low ? more : less) / (vals.length - 1) * 100);
  }

  // ---------- 抽取 ----------
  function wpick(weights) {
    var tot = 0, k;
    for (k in weights) tot += weights[k];
    var r = Math.random() * tot;
    for (k in weights) { r -= weights[k]; if (r < 0) return k; }
    return Object.keys(weights).pop();
  }
  function fromPool(rarity, vendor) {
    var c = catalog();
    var pool = vendor ? (c.vendor[vendor] || []).filter(function (x) { return x.rarity === rarity; }) : c.by[rarity];
    if (!pool || !pool.length) return null;
    return pool[Math.floor(Math.random() * pool.length)];
  }
  // 目标档位没有可选模型时，向相邻档位回落；厂家一个模型都没有时回落到全体模型
  function pickCard(rarity, vendor) {
    var i = RARITY.indexOf(rarity), order = [i];
    for (var d = 1; d < RARITY.length; d++) {
      if (i - d >= 0) order.push(i - d);
      if (i + d < RARITY.length) order.push(i + d);
    }
    for (var j = 0; j < order.length; j++) {
      var m = fromPool(RARITY[order[j]], vendor);
      if (m) return m;
    }
    return vendor ? pickCard(rarity, null) : null;
  }
  function drawPack(type, vendor) {
    var rt = rates(S.level), out = [], g = GUARANTEE[type];
    for (var i = 0; i < CARDS_PER_PACK; i++) {
      var rar = wpick(rt);
      // 保底：最后一张若低于保底档位，就在保底档位及以上按同样概率重抽。
      // 另外叠加「星辰保底」计数（pityFloor）：某一档太久没出时，下一包必定不低于该档。
      var floor = -1;
      if (g && i === CARDS_PER_PACK - 1) floor = RARITY.indexOf(g);
      var pf = pityFloor();
      if (pf > floor) floor = pf;
      if (floor > 0 && RARITY.indexOf(rar) < floor) {
        var cond = {};
        RARITY.slice(floor).forEach(function (k) { cond[k] = rt[k]; });
        rar = wpick(cond);
      }
      var m = pickCard(rar, vendor);
      if (m) out.push(m);
    }
    return out;
  }

  // ---------- 卡包库存 ----------
  function packCount(type, vendor) { return vendor ? (S.packs.v[vendor] || 0) : (S.packs[type] || 0); }
  function take(type, vendor) {
    if (packCount(type, vendor) <= 0) return false;
    if (vendor) S.packs.v[vendor] -= 1; else S.packs[type] -= 1;
    return true;
  }
  function grant(give) {
    if (!give) return;
    ['basic', 'sr', 'ssr', 'ur'].forEach(function (k) { if (give[k]) S.packs[k] += give[k]; });
    if (give.v) Object.keys(give.v).forEach(function (v) { S.packs.v[v] = (S.packs.v[v] || 0) + give.v[v]; });
  }
  function giveText(g) {
    var parts = [];
    ['basic', 'sr', 'ssr', 'ur'].forEach(function (k) { if (g[k]) parts.push(PACK_NAME[k] + '×' + g[k]); });
    if (g.v) Object.keys(g.v).forEach(function (v) { parts.push(v + ' 卡包×' + g.v[v]); });
    return parts.join('、');
  }

  // ---------- 开包（抽卡 + 进度 + 升级 + 统计；count>1 时一次连开多包） ----------
  function openPack(type, vendor, count) {
    var avail = packCount(type, vendor);
    var n = Math.min(Math.max(1, count || 1), avail);
    if (n <= 0) return null;
    var cards = [], opened = 0;
    for (var p = 0; p < n; p++) {
      var got = drawPack(vendor ? 'basic' : type, vendor || null);
      if (!got.length) {
        if (!cards.length) { toastFn('模型数据还没加载好，稍后再试'); return null; }
        break;
      }
      take(type, vendor);
      opened += 1;
      // 保底计数必须跟着抽包逐张推进：drawPack() 里的 pityFloor() 读的是「此刻」的 since，
      // 整批抽完再统一推进的话，批次内第 2..n 包看到的永远是批次开始时的值，连开时星辰保底整批失效。
      for (var c = 0; c < got.length; c++) { cards.push(got[c]); advancePity(got[c].rarity); }
    }
    var now = new Date(), wk = weekKey(now), mk = monthKey(now), dk = dayKey(now);
    if (S.week.k !== wk) S.week = { k: wk, n: 0 };
    if (S.month.k !== mk) S.month = { k: mk, n: 0 };
    S.week.n += opened; S.month.n += opened; S.opens += opened;
    touchDay(dk);
    S.opensByDay[dk] = (S.opensByDay[dk] || 0) + opened;
    var ups = [], gained = 0, fresh = [], sd = [], sdTotal = 0;
    cards.forEach(function (m) {
      // 先判新卡 / 重复，再落账：重复卡折成星辰（不额外给经验），新卡记首次获得时间
      var owned = !!S.collected[m.key];
      if (owned) {
        var gain = STARDUST[m.rarity] || 1;
        sd.push(gain); sdTotal += gain;
        S.stardust = (S.stardust || 0) + gain;
        S.dupe = S.dupe || {}; S.dupe[m.key] = (S.dupe[m.key] || 0) + 1;
        fresh.push(0);
      } else {
        sd.push(0);
        fresh.push(1);
      }
      S.drawn += 1; S.counts[m.rarity] += 1; S.collected[m.key] = m.creator;
      if (!S.firstAt[m.key]) S.firstAt[m.key] = now.getTime();
      var g = CELLS[m.rarity];
      gained += g; S.cells += g;
      while (S.cells >= 10 && S.level < LV_MAX) {
        S.cells -= 10; S.level += 1;
        S.lvGift = (S.lvGift || 0) + 1;   // 升级礼包不自动到账，等玩家点礼包图标领取
        ups.push(S.level);
      }
      if (S.level >= LV_MAX) S.cells = Math.min(S.cells, 9);
    });
    save();
    return { cards: cards, ups: ups, gained: gained, fresh: fresh, sd: sd, sdTotal: sdTotal };
  }
  // 登录日登记：只在真正开包或进页面时调用，保留最近 30 天
  function touchDay(dk) {
    if (!S.days) S.days = [];
    var i = S.days.indexOf(dk);
    if (i >= 0) S.days.splice(i, 1);
    S.days.push(dk);
    if (S.days.length > 30) S.days = S.days.slice(S.days.length - 30);
  }

  // ---------- 成就 ----------
  function vendorCollected(v) {
    return Object.keys(S.collected).filter(function (k) { return S.collected[k] === v; }).length;
  }
  function nextMilestone(prefix, arr) {
    for (var i = 0; i < arr.length; i++) if (!S.ach[prefix + arr[i]]) return { i: i, need: arr[i], id: prefix + arr[i] };
    return null;
  }
  // 重复性里程碑按「叠加替换」显示：每类只出下一个未领的，领完自动换下一档
  function achievements() {
    var list = [];
    RARITY.forEach(function (r) {
      var nx = nextMilestone('draw-' + r + '-', DRAW_MILESTONES);
      if (nx) list.push({ id: nx.id, group: '抽卡', name: '抽到 ' + nx.need + ' 张 ' + r, have: S.counts[r], need: nx.need, give: milestoneGive(nx.i) });
    });
    var no = nextMilestone('open-', OPEN_MILESTONES);
    if (no) list.push({ id: no.id, group: '开包', name: '开启 ' + no.need + ' 个卡包', have: S.opens, need: no.need, give: milestoneGive(no.i) });
    // 收集档位不能超过当前图鉴总量，避免卡在永远达不成的目标
    var size = catalog().list.length;
    var cols = COLLECT_MILESTONES.filter(function (m) { return m <= Math.max(size, 10); });
    var nc = nextMilestone('col-', cols);
    if (nc) list.push({ id: nc.id, group: '收集', name: '收集 ' + nc.need + ' 个不同模型', have: Object.keys(S.collected).length, need: nc.need, give: { basic: Math.min(4, nc.i + 1) } });
    return list;
  }
  // 本次会话里刚领掉的里程碑档位：里程碑是「叠加替换」的，领完那一档就从 achievements() 里消失、
  // 直接换成下一档，奖励页上会看不出「我刚领到了」。这里留一份快照，奖励页把它补成一行「已领取」。
  var msRecent = [];
  function claimAch(id) {
    if (id && id.indexOf('mem-') === 0) { claimMem(id); return; }
    var a = achievements().filter(function (x) { return x.id === id; })[0];
    if (!a || S.ach[id] || a.have < a.need) return;
    S.ach[id] = 1;
    msRecent = msRecent.filter(function (x) { return x.id !== id; });
    msRecent.unshift({ id: a.id, group: a.group, name: a.name, need: a.need, give: a.give });
    if (msRecent.length > 6) msRecent = msRecent.slice(0, 6);
    grant(a.give); save();
    toastFn('领取成就奖励：' + giveText(a.give));
    rerender();
  }

  // ---------- 纪念成就（v1.1.5：定义表在 game-ach.js，状态存在 S.ach / S.skinsUsed / S.days） ----------
  var MEM = w.GAME_ACH || null;
  var memApi = null;
  /** 纪念成就的计数是 buildMemApi() 那一刻的快照（keys 在闭包里冻住）：
   *  任何一次落盘 / 换档 / 导入之后都必须作废，否则成就进度永远停在第一次渲染时的值。 */
  function dropMemApi() { memApi = null; }
  function buildMemApi() {
    var c = catalog();
    var byKey = {};
    c.list.forEach(function (x) { byKey[x.key] = x; });
    var keys = Object.keys(S.collected);
    function colFilter(fn) { return keys.filter(function (k) { return byKey[k] && fn(byKey[k]); }).length; }
    return {
      catalog: function () { return catalog(); },
      flashCount: function () { return keys.filter(function (k) { return byKey[k] && isFlash(byKey[k]); }).length; },
      familyCount: function (fam) { return colFilter(function (m) { var f = pxFamily(m); return (PX_FAM_ALIAS[f] || f) === (PX_FAM_ALIAS[fam] || fam); }); },
      poolCount: function (pid) { return colFilter(function (m) { return m.pool === pid; }); },
      vendorCount: function (v) { return colFilter(function (m) { return m.creator === v; }); },
      mediaCount: function (kind) { return colFilter(function (m) { return m.media === kind; }); },
      skinCount: function () { return Object.keys(S.skinsUsed || {}).length; },
      streakDays: function () { return streak(); },
      firstAt: function (key) { return (S.firstAt && S.firstAt[key]) || 0; },
      drawnKeys: function () { return keys.slice(); },
      packsAll: function () {
        var n = S.packs.basic + S.packs.sr + S.packs.ssr + S.packs.ur;
        Object.keys(S.packs.v).forEach(function (v) { n += S.packs.v[v]; });
        return n;
      },
      level: function () { return S.level; },
      cells: function () { return S.cells; }
    };
  }
  function streak() {
    var days = S.days || [];
    if (!days.length) return 0;
    var set = {}, i;
    for (i = 0; i < days.length; i++) set[days[i]] = 1;
    var d = new Date(), n = 0;
    for (i = 0; i < 400; i++) {
      var k = dayKey(d);
      if (set[k]) { n += 1; d.setDate(d.getDate() - 1); }
      else if (i === 0) { d.setDate(d.getDate() - 1); }   // 今天还没开包时，从昨天接着数
      else break;
    }
    return n;
  }
  // 近 N 天的开包数（从旧到新），给柱状图用
  function recentOpens(n) {
    var vals = [], labs = [], d = new Date();
    var wd = ['日', '一', '二', '三', '四', '五', '六'];
    for (var i = n - 1; i >= 0; i--) {
      var dd = new Date(d.getTime()); dd.setDate(d.getDate() - i);
      var k = dayKey(dd);
      vals.push((S.opensByDay && S.opensByDay[k]) || 0);
      labs.push(i === 0 ? '今' : wd[dd.getDay()]);
    }
    return { vals: vals, labs: labs };
  }
  // 纪念成就列表：含已领取的（claimed:true），给成就类型下钻页做排序用；
  // 达成页只要未领的，用 memList(false) 拿。
  function memList(withClaimed) {
    if (!MEM) return [];
    if (!memApi) memApi = buildMemApi();
    var out = [];
    MEM.list.forEach(function (a) {
      var claimed = !!S.ach[a.id];
      if (claimed && !withClaimed) return;
      var p = a.progress(S, memApi);
      var need = Math.max(1, p.need);
      out.push({ id: a.id, group: a.group, name: a.name, desc: a.desc, icon: a.icon, rar: a.rar, give: a.give,
        have: Math.min(p.have, need), need: need, done: p.have >= p.need, claimed: claimed });
    });
    return out;
  }
  function memClaimable() { return memList(false).filter(function (a) { return a.done; }).length; }
  function claimMem(id) {
    var a = memList(false).filter(function (x) { return x.id === id; })[0];
    if (!a || !a.done) return;
    S.ach[id] = 1; grant(a.give); save();
    toastFn('成就「' + a.name + '」达成：' + giveText(a.give));
    rerender();
  }
  // 换皮肤时登记（openDetail 里的 data-skin 分支调用）
  function noteSkin(key) { if (!S.skinsUsed) S.skinsUsed = {}; S.skinsUsed[key] = 1; }

  // ---------- 奖励 ----------
  function fixedRewards() {
    var list = [
      { id: 'first-open', name: '第一次开包', ok: S.opens >= 1, give: { basic: 2 } },
      { id: 'first-sr', name: '第一次抽到 SR', ok: S.counts.SR >= 1, give: { basic: 2 } },
      { id: 'first-ssr', name: '第一次抽到 SSR', ok: S.counts.SSR >= 1, give: { sr: 2 } },
      { id: 'first-ur', name: '第一次抽到 UR', ok: S.counts.UR >= 1, give: { ssr: 1 } }
    ];
    VENDORS.forEach(function (v) {
      var n = vendorCollected(v);
      list.push({ id: 'vendor-' + v + '-10', name: '收集 ' + v, sub: '已收集 ' + Math.min(n, 10) + ' / 10', ok: n >= 10, give: { basic: 2 } });
    });
    return list;
  }
  function rewardRows() {
    var now = new Date(), wk = weekKey(now), mk = monthKey(now), dk = dayKey(now);
    var rows = [];
    // 等级奖励同样叠加替换：只显示下一个未领的档位
    var nl = nextLevelReward();
    if (nl) rows.push({ id: 'lv' + nl.n, group: '等级', name: '等级 ' + nl.n, sub: '当前 Lv.' + S.level, ok: S.level >= nl.n, give: nl.give });
    rows.push({ id: 'day-' + dk, group: '日', name: '每日登录', sub: '今天可领', ok: true, give: { basic: 2 } });
    var wn = S.week.k === wk ? S.week.n : 0, mn = S.month.k === mk ? S.month.n : 0;
    rows.push({ id: 'week-' + wk, group: '周', name: '本周开包 10 次', sub: '本周 ' + Math.min(wn, 10) + ' / 10', ok: wn >= 10, give: { sr: 1 } });
    rows.push({ id: 'month-' + mk, group: '月', name: '本月开包 30 次', sub: '本月 ' + Math.min(mn, 30) + ' / 30', ok: mn >= 30, give: { ssr: 1 } });
    fixedRewards().forEach(function (f) {
      rows.push({ id: f.id, group: '固定成就', name: f.name, sub: f.sub || (f.ok ? '已达成' : '未达成'), ok: f.ok, give: f.give });
    });
    return rows;
  }
  function claimReward(id) {
    var r = rewardRows().filter(function (x) { return x.id === id; })[0];
    if (!r || !r.ok || S.got[id]) return;
    S.got[id] = 1; grant(r.give); save();
    toastFn('领取：' + giveText(r.give));
    rerender();
  }
  function claimTime() {
    if (S.timePending <= 0) return;
    var n = S.timePending;
    S.timePending = 0; S.notified = 0; S.packs.basic += n; save();
    toastFn('领取 ' + n + ' 个基础卡包');
    rerender();
  }
  function claimLvGift() {
    var n = S.lvGift || 0;
    if (n <= 0) { toastFn('升级后会获得礼包，记得来领'); return; }
    var got = n * LV_GIFT_BASIC;
    S.lvGift = 0; S.packs.basic += got; save();
    toastFn('领取升级礼包：基础卡包×' + got);
    rerender();
  }

  // ---------- 冷却通知：已停用（v1.1.5 起不再弹通知 / toast，也不再申请系统通知权限） ----------
  // 函数名保留为空实现，避免别处调用报错；S.notified / S.notifiedAsk 字段保留不动（存档兼容）。
  function pushNote() { /* 停用：不推系统通知，不弹应用内 toast */ }
  function noteReady() { /* 停用：冷却好了不再提醒 */ }

  // 启动 / 回到前台时的补提醒：同样停用
  function noteCatchUp() { /* 停用：回到前台不再补提醒 */ }

  /** 改成静默累计后的唯一一次说明：只在第一次进抽卡页时给一次，之后永远不再打扰 */
  function quietTip() {
    // 需求 13：去掉多余的小字提示，这条一次性说明气泡不再弹。函数保留为空实现，调用点不用改
    if (S.quietTold) return;
    S.quietTold = 1; save();
  }

  // ---------- 时间累计（按真实时间累计，满 5 分钟攒 1 个，最多攒 6 个；倒计时实时刷新） ----------
  var saveTicks = 0, lastTickAt = Date.now();
  function accrue(ms) {
    if (S.timePending >= PEND_CAP) { S.timeAcc = 0; return; }
    var before = S.timePending;
    S.timeAcc += ms;
    while (S.timeAcc >= PERIOD) {
      S.timeAcc -= PERIOD;
      S.timePending += 1;
      if (S.timePending >= PEND_CAP) { S.timeAcc = 0; break; }
    }
    noteReady(before);
  }
  setInterval(function () {
    var now = Date.now(), dt = now - lastTickAt;
    lastTickAt = now;
    if (dt > 6 * 3600 * 1000) dt = TICK;   // 进程被杀后重启，不补那么久
    accrue(dt);
    saveTicks += 1;
    if (saveTicks % 15 === 0) save();
    tickUi();
  }, TICK);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') { save(); return; }
    noteCatchUp();
  });
  function fmt(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000)), m = Math.floor(s / 60);
    return pad(m) + ':' + pad(s % 60);
  }
  function tickUi() {
    var cd = document.getElementById('gpTimeCd');
    if (cd) cd.textContent = S.timePending >= PEND_CAP ? '已攒满' : '下一份 ' + fmt(PERIOD - S.timeAcc);
    var pe = document.getElementById('gpPend');
    if (pe) pe.textContent = String(S.timePending);
  }

  // ---------- 卡图（占位：厂家 logo；替换时放 web/assets/cards/<slug>.webp） ----------
  function slugOf(key) {
    var s = String(key).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (s) return s;
    var h = 5381; for (var i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) | 0;
    return 'k' + (h >>> 0).toString(16);
  }
  // 像素人物卡池：按模型名/厂家归到 7 个家族（ChatGPT / GPT / Claude / DeepSeek / Gemini / Qwen / Doubao）。
  // 同一个模型可以有多个人物造型（皮肤）：同一家族同一稀有度的模型按 key 排序后轮流领用，保证素材平均分掉、不重样。
  var PX_BY_CREATOR = {
    'OpenAI': 'GPT', 'Anthropic': 'Claude', 'DeepSeek': 'DeepSeek',
    'Google': 'Gemini', 'Alibaba': 'Qwen', 'ByteDance Seed': 'Doubao',
    'Alibaba-ATH': 'Qwen', 'Microsoft': 'GPT', 'Microsoft AI': 'GPT', 'Meta': 'GPT',
    'Baidu': 'Qwen', 'Tencent': 'Qwen', 'Bytedance': 'Doubao', 'Meituan': 'Doubao',
    'NVIDIA': 'Gemini', 'Apple': 'Gemini', 'Amazon': 'GPT'
  };
  function pxFamily(m) {
    var n = String(m.name || ''), c = String(m.creator || '');
    if (/chatgpt/i.test(n)) return 'ChatGPT';
    if (/gpt/i.test(n)) return 'GPT';
    if (/claude/i.test(n)) return 'Claude';
    if (/gemini/i.test(n)) return 'Gemini';
    if (/qwen/i.test(n)) return 'Qwen';
    if (/deepseek/i.test(n)) return 'DeepSeek';
    if (/doubao/i.test(n)) return 'Doubao';
    return PX_BY_CREATOR[c] || '';
  }
  // 皮肤卡：把 632 张像素人物平均分给模型，一个模型可以有多个人物造型。
  // 分配规则：
  //   1) 家族内把四个稀有度的素材合成一个池（ChatGPT 家族没有任何模型命中，并进 GPT），保证 632 张全部用上；
  //   2) 第一轮：每个模型先领一张「同稀有度」的造型（按顺序取，不重复），保证每个模型至少有一张；
  //   3) 第二轮：剩下的造型按模型顺序轮流发，发完为止 —— 模型少的家族每个模型能拿到多张。
  var PX_FAM_ALIAS = { ChatGPT: 'GPT' };
  var pxMap = null, pxMapVer = null;
  function pxSkins(m) {
    var fam = pxFamily(m), all = w.PX_POOL;
    if (!fam || !all || !all[fam]) return [];
    var c = catalog();
    if (!pxMap || pxMapVer !== c.ver) {
      pxMap = {}; pxMapVer = c.ver;
      // 归并后的家族 -> 全部造型（带稀有度）
      var famPool = {};
      Object.keys(all).forEach(function (f) {
        var dst = famPool[PX_FAM_ALIAS[f] || f] = famPool[PX_FAM_ALIAS[f] || f] || [];
        Object.keys(all[f]).forEach(function (r) {
          (all[f][r] || []).forEach(function (s) { dst.push({ s: s, r: r }); });
        });
      });
      var byKey = {};
      c.list.forEach(function (x) { byKey[x.key] = x; });
      Object.keys(famPool).forEach(function (f) {
        var arr = famPool[f];
        var keys = c.list.filter(function (x) { return (PX_FAM_ALIAS[pxFamily(x)] || pxFamily(x)) === f; })
          .map(function (x) { return x.key; }).sort();
        if (!keys.length || !arr.length) return;
        keys.forEach(function (k) { pxMap[k] = []; });
        // 第一轮：同稀有度优先，每个模型一张
        var used = {};
        keys.forEach(function (k) {
          var want = byKey[k].rarity, pick = -1, i;
          for (i = 0; i < arr.length; i++) if (arr[i].r === want && !used[i]) { pick = i; break; }
          if (pick < 0) for (i = 0; i < arr.length; i++) if (!used[i]) { pick = i; break; }
          if (pick < 0) return;
          used[pick] = 1;
          pxMap[k].push(arr[pick].s);
        });
        // 第二轮：剩下的轮流发
        var rest = [];
        for (var j = 0; j < arr.length; j++) if (!used[j]) rest.push(arr[j].s);
        var idx = 0;
        while (idx < rest.length) {
          keys.forEach(function (k) {
            if (idx < rest.length) { pxMap[k].push(rest[idx]); idx++; }
          });
        }
      });
    }
    return pxMap[m.key] || [];
  }
  function pxCard(m) {
    var skins = pxSkins(m);
    if (!skins.length) return null;
    var i = (S.skin && typeof S.skin[m.key] === 'number') ? S.skin[m.key] : 0;
    return skins[((i % skins.length) + skins.length) % skins.length];
  }
  // Seedream 生成的卡面背景：只有 px-bg.js 里登记过的 <家族>-<稀有度> 才去请求，避免 404 刷屏
  function bgImg(m) {
    var fam = pxFamily(m);
    if (!fam) return '';
    var key = fam.toLowerCase() + '-' + m.rarity, bg = w.PX_BG && w.PX_BG[key];
    if (!bg) return '';
    return '<img class="gp-c-bg" src="assets/bg/' + esc(key) + '.' + esc(bg) + '" alt="" loading="lazy">';
  }
  // 详情页卡图区背景：与卡面共用 px-bg.js 的登记表（同一个 <家族>-<稀有度> key）。
  // 没登记就返回空串，.gp-d-top 退回原来的程序化渐变，不发请求、不刷 404。
  function detailBg(m) {
    var fam = pxFamily(m);
    if (!fam) return '';
    var key = fam.toLowerCase() + '-' + m.rarity, bg = w.PX_BG && w.PX_BG[key];
    if (!bg) return '';
    return '<img class="gp-d-bg" src="assets/bg/' + esc(key) + '.' + esc(bg) + '" alt="" loading="lazy">';
  }
  // Seedream 立绘（web/assets/cards/<家族>-<稀有度>.webp，1080×1440 透明底）：只有 px-bg.js 的 PX_CARD 登记过才请求，
  // 没登记就退回像素小人 / 厂家 logo，不发请求、不刷 404。S.illOff[key] = 1 是用户在详情里手动切回了像素小人。
  function illOf(m) {
    var fam = pxFamily(m);
    if (!fam) return '';
    var key = fam.toLowerCase() + '-' + m.rarity, ext = w.PX_CARD && w.PX_CARD[key];
    return ext ? key + '.' + ext : '';
  }
  // 按模型 key 登记的补图（web/assets/vcards/<file>.webp，540×720）：px-bg.js 的 PX_VCARD[模型 key] = 不带扩展名的文件名。
  // 登记过的模型直接压在家族立绘前面（「形象对不上」与「完全没有形象」两类）；没登记的模型走原来的三层，一个字节都不变。
  function vcardOf(m) {
    var k = m ? m.key : '', v = (k != null && w.PX_VCARD && Object.prototype.hasOwnProperty.call(w.PX_VCARD, k)) ? w.PX_VCARD[k] : '';
    return (typeof v === 'string' && v) ? v : '';
  }
  // 最终展示哪一层形象：'px' = 像素小人，'ill' = 立绘 / 补图，'' = 两层都没有（退回厂家 logo）。
  // 默认像素优先：两层都有时，只有用户在详情里明确选了立绘（S.artIll[key] = 1）才展示立绘。
  // forBook = true（图鉴格子）时先看全局开关 S.bookArt：'px' / 'ill' 强制那一层，'auto' 跟随每张卡自己的选择。
  // 没有像素小人的模型（pxFamily 认不出的那批）永远走立绘，不会因为新默认退化成厂家 logo。
  function artLayer(m, forBook) {
    var px = pxCard(m), art = vcardOf(m) || illOf(m);
    if (!px && !art) return '';
    if (!art) return 'px';
    if (!px) return 'ill';
    var wantIll = !!(S.artIll && S.artIll[m.key]);
    if (forBook) {
      if (S.bookArt === 'ill') wantIll = true;
      else if (S.bookArt === 'px') wantIll = false;
    }
    return wantIll ? 'ill' : 'px';
  }
  // 卡面 / 详情现在展示的是不是立绘（不吃图鉴全局开关）
  function illOn(m) { return artLayer(m) === 'ill'; }
  function cardImg(m) {
    var lay = artLayer(m), vc, ill, px;
    if (lay === 'ill') {
      vc = vcardOf(m);
      if (vc) return '<span class="gp-img gp-ill"><img src="assets/vcards/' + esc(vc) + '.webp" alt="" loading="lazy" onerror="this.onerror=null;this.parentNode.style.display=\'none\'"></span>';
      ill = illOf(m);
      if (ill) return '<span class="gp-img gp-ill"><img src="assets/cards/' + esc(ill) + '" alt="" loading="lazy" onerror="this.onerror=null;this.parentNode.style.display=\'none\'"></span>';
    }
    if (lay === 'px') {
      px = pxCard(m);
      if (px) return '<span class="gp-img gp-img-px"><img src="assets/px/' + esc(px.f) + '.png" alt="" loading="lazy"></span>';
    }
    // 两层形象都没有时直接用厂家 logo
    var f = w.LOGOS && w.LOGOS[m.creator];
    var head = esc((m.creator || '?').slice(0, 1));
    if (f) return '<span class="gp-img"><i class="gp-ph">' + head + '</i><img src="assets/logos/' + esc(f) + '" alt="" loading="lazy" onerror="this.onerror=null;this.style.visibility=\'hidden\'"></span>';
    return '<span class="gp-img"><i class="gp-ph">' + head + '</i></span>';
  }
  // 卡包封面：中心大卡包与架子共用同一个组件，保证两边完全一致
  function coverHtml(key, vendor) {
    if (key === 'v' && vendor) {
      var f = w.LOGOS && w.LOGOS[vendor];
      if (f) return '<img class="gp-cv-logo" src="assets/logos/' + esc(f) + '" alt="">';
      return '<i class="gp-cv-txt" style="--rc:' + PACK_COLOR.v + '">' + esc(vendor.slice(0, 1)) + '</i>';
    }
    var word = { basic: 'R', sr: 'SR', ssr: 'SSR', ur: 'UR' }[key] || 'R';
    return '<i class="gp-cv-txt" style="--rc:' + PACK_COLOR[key] + '">' + word + '</i>';
  }
  // 图鉴格子用缩略立绘（web/assets/cards/thumb/，144×192）：几百个格子同时铺开时，不至于解几百张 1080×1440。
  // 取哪一层走 artLayer(m, true)：默认像素小人（有 64×64 的像素小人时，格子直接铺满，比缩到 34px 的立绘缩略图更合适），
  // 用户在详情里选了立绘、或全局「图鉴展示」设成「立绘」时才用缩略立绘。
  function cardThumb(m) {
    var lay = artLayer(m, true), vc, ill, px;
    if (lay === 'ill') {
      vc = vcardOf(m);
      if (vc) return '<span class="gp-img gp-ill"><img src="assets/vcards/thumb/' + esc(vc) + '.webp" alt="" loading="lazy" onerror="this.onerror=null;this.parentNode.style.display=\'none\'"></span>';
      ill = illOf(m);
      if (ill) return '<span class="gp-img gp-ill"><img src="assets/cards/thumb/' + esc(ill) + '" alt="" loading="lazy" onerror="this.onerror=null;this.parentNode.style.display=\'none\'"></span>';
    }
    if (lay === 'px') {
      px = pxCard(m);
      if (px) return '<span class="gp-img gp-img-px"><img src="assets/px/' + esc(px.f) + '.png" alt="" loading="lazy"></span>';
    }
    return cardImg(m);
  }
  // 连开轻量卡背：只保留圆章底 + 厂家 logo / 首字，控制 10 连开 DOM 节点数
  function cardBackLite(m) {
    var f = w.LOGOS && w.LOGOS[m.creator];
    return '<span class="gp-face-b">' +
      (f ? '<img class="gp-bk-logo" src="assets/logos/' + esc(f) + '" alt="">'
         : '<i class="gp-bk-ph">' + esc((m.creator || '?').slice(0, 1)) + '</i>') +
      '</span>';
  }
  // 连开轻量卡面：用 bgImg + cardImg，不画 cardArtSvg 的几十个圆与连线，保证 10 张流畅演出
  function cardFaceLite(m) {
    return '<span class="gp-c-in">' +
      '<span class="gp-c-hd"><i class="gp-c-badge">' + m.rarity + '</i><b class="gp-nm">' + esc(m.name || '未命名模型') + '</b></span>' +
      '<span class="gp-c-art">' + bgImg(m) + cardImg(m) + '<i class="gp-c-holo"></i></span>' +
      '</span>';
  }
  // 卡背：中间是该卡面模型的厂家 logo
  function cardBack(m) {
    // 第 5 条美术：卡背 v2（稀有度色带 / 家族徽记 / 称号 / 编号年份）由 game-art.js 出；
    // game-art.js 没加载时退回原来那版（只有厂家 logo）。
    if (w.GameArt && w.GameArt.cardBack) {
      try { var h = w.GameArt.cardBack(m); if (h) return h; } catch (e) { /* 掉回旧版 */ }
    }
    var f = w.LOGOS && w.LOGOS[m.creator];
    return '<span class="gp-face-b">' +
      (f ? '<img class="gp-bk-logo" src="assets/logos/' + esc(f) + '" alt="">'
         : '<i class="gp-bk-ph">' + esc((m.creator || '?').slice(0, 1)) + '</i>') +
      '<small>模型典藏</small></span>';
  }
  function pad3(n) { return (n < 10 ? '00' : n < 100 ? '0' : '') + n; }
  function f1(n) { return (Math.round(n * 10) / 10).toString(); }
  // 放射光：从 (cx,cy) 向外的 n 条扇形
  function raysSvg(cx, cy, r, n, w, fill) {
    var s = '', i, a0, a1;
    for (i = 0; i < n; i++) {
      a0 = (i / n) * Math.PI * 2;
      a1 = a0 + (w / 360) * Math.PI * 2;
      s += '<path d="M' + cx + ' ' + cy + 'L' + f1(cx + Math.cos(a0) * r) + ' ' + f1(cy + Math.sin(a0) * r) +
        'L' + f1(cx + Math.cos(a1) * r) + ' ' + f1(cy + Math.sin(a1) * r) + 'Z"/>';
    }
    return '<g fill="' + fill + '">' + s + '</g>';
  }
  var svgSeq = 0;
  // 卡包满版印花：天空渐变 + 放射光 + 光晕 + 网点 + 电路走线 + 碎片 + 星芒 + 徽章环（纯 SVG，不吃外部资源）
  var PACK_ART = {
    basic: { a: '#c9d6ea', b: '#7f8db3', c: '#262e4a' },
    sr: { a: '#93c8ff', b: '#3b82f6', c: '#16224f' },
    ssr: { a: '#ffe28f', b: '#f59e0b', c: '#572707' },
    ur: { a: '#ffa6d5', b: '#ec4899', c: '#480c4c' },
    v: { a: '#86f2e2', b: '#14b8a6', c: '#063238' }
  };
  // 卡包实拍封面（web/assets/pack/body/pack-<key>.webp，900px 宽，袋身本体已裁掉影棚背景）：
  // 只有 px-bg.js 的 PX_PACK 登记过才请求，否则退回程序化 SVG 印花，不发请求、不刷 404。
  function packArt(key) {
    var ext = w.PX_PACK && w.PX_PACK[key];
    if (!ext) return packArtSvg(key);
    return '<img class="gp-art-photo" src="assets/pack/body/pack-' + esc(key) + '.' + esc(ext) + '" alt="" onerror="this.onerror=null;this.style.display=\'none\'">';
  }
  // 架子上 36×47 的小卡包用缩略图（web/assets/pack/thumb/，180px 宽），不解 900px 大图
  function packArtThumb(key) {
    var ext = w.PX_PACK && w.PX_PACK[key];
    if (!ext) return packArtSvg(key);
    return '<img class="gp-art-photo" src="assets/pack/thumb/pack-' + esc(key) + '.' + esc(ext) + '" alt="" onerror="this.onerror=null;this.style.display=\'none\'">';
  }
  function packArtSvg(key) {
    var p = PACK_ART[key] || PACK_ART.basic, id = 'pa' + (++svgSeq);
    return '<svg class="gp-art-svg" viewBox="0 0 216 284" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
      '<defs>' +
        '<linearGradient id="' + id + 's" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + p.a + '"/><stop offset=".5" stop-color="' + p.b + '"/><stop offset="1" stop-color="' + p.c + '"/></linearGradient>' +
        '<radialGradient id="' + id + 'g" cx=".5" cy=".4" r=".62"><stop offset="0" stop-color="#fff" stop-opacity=".92"/><stop offset=".48" stop-color="#fff" stop-opacity=".18"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>' +
        '<pattern id="' + id + 'd" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="2.4" cy="2.4" r="1.5" fill="#fff" fill-opacity=".22"/></pattern>' +
        // 拉丝铝箔底纹：真实补充包的袋身是镀铝膜，斜向有极细的拉丝
        '<pattern id="' + id + 'b" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(32)"><rect width="5" height="1.1" fill="#fff" fill-opacity=".09"/><rect y="2.6" width="5" height=".7" fill="#0b1020" fill-opacity=".07"/></pattern>' +
        // 斜向宽光带：让袋身有金属受光感
        '<linearGradient id="' + id + 'w" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".34" stop-color="#fff" stop-opacity=".16"/><stop offset=".46" stop-color="#fff" stop-opacity="0"/><stop offset=".72" stop-color="#fff" stop-opacity=".10"/><stop offset=".84" stop-color="#fff" stop-opacity="0"/></linearGradient>' +
      '</defs>' +
      '<rect width="216" height="284" fill="url(#' + id + 's)"/>' +
      '<rect width="216" height="284" fill="url(#' + id + 'b)"/>' +
      raysSvg(108, 112, 260, 14, 9, 'rgba(255,255,255,.24)') +
      '<circle cx="108" cy="112" r="118" fill="url(#' + id + 'g)"/>' +
      '<rect width="216" height="284" fill="url(#' + id + 'd)"/>' +
      '<g fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="2.4">' +
        '<path d="M-4 214H34L52 232H96"/><path d="M220 196H176L158 214H118"/><path d="M-4 176H22L36 162H66"/><path d="M220 152H186L172 138H150"/>' +
      '</g>' +
      '<g fill="#fff" fill-opacity=".9"><circle cx="34" cy="214" r="3.6"/><circle cx="96" cy="232" r="3.6"/><circle cx="176" cy="196" r="3.6"/><circle cx="118" cy="214" r="3.6"/><circle cx="66" cy="162" r="3.6"/><circle cx="150" cy="138" r="3.6"/></g>' +
      '<g fill="#fff" fill-opacity=".28"><path d="M12 62L58 40L46 86Z"/><path d="M198 84L154 62L168 108Z"/><path d="M182 250L140 232L152 270Z"/><path d="M26 252L66 236L52 272Z"/></g>' +
      // 中心徽记座：三层同心环 + 环形刻度，像一枚压印在铝箔上的金属章
      '<circle cx="108" cy="112" r="80" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="3"/>' +
      '<circle cx="108" cy="112" r="95" fill="none" stroke="#fff" stroke-opacity=".36" stroke-width="9" stroke-dasharray="7 11"/>' +
      '<circle cx="108" cy="112" r="66" fill="#0b1020" fill-opacity=".10" stroke="#fff" stroke-opacity=".42" stroke-width="1.2"/>' +
      '<circle cx="108" cy="112" r="58" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="4" stroke-dasharray="2 6"/>' +
      '<rect width="216" height="284" fill="url(#' + id + 'w)"/>' +
      '<g fill="#fff"><path d="M38 30l4 11 11 4-11 4-4 11-4-11-11-4 11-4z"/><path d="M178 42l3 8 8 3-8 3-3 8-3-8-8-3 8-3z"/><path d="M186 150l3 8 8 3-8 3-3 8-3-8-8-3 8-3z"/></g>' +
      '</svg>';
  }
  // 卡面满版卡图：稀有度色天空 + 六边形网格 + 节点连线网络 + 光核 + 底部压暗（logo 徽章压在正中）
  function cardArtSvg(m) {
    var rc = RARITY_COLOR[m.rarity] || '#8a94a6', id = 'ca' + (++svgSeq);
    var seed = 7, i, j, nm = String(m.name || '');   // name 缺失 / 非字符串都不能让这里抛
    for (i = 0; i < nm.length; i++) seed = (seed * 31 + nm.charCodeAt(i)) % 9973;
    var rnd = function (n) { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed / 2147483648) * n; };
    var pts = [], links = '', nodes = '';
    for (i = 0; i < 18; i++) pts.push([10 + rnd(180), 10 + rnd(140)]);
    for (i = 0; i < pts.length; i++) {
      for (j = i + 1; j < pts.length; j++) {
        var dx = pts[i][0] - pts[j][0], dy = pts[i][1] - pts[j][1];
        if (dx * dx + dy * dy < 5200) links += '<path d="M' + f1(pts[i][0]) + ' ' + f1(pts[i][1]) + 'L' + f1(pts[j][0]) + ' ' + f1(pts[j][1]) + '"/>';
      }
    }
    for (i = 0; i < pts.length; i++) nodes += '<circle cx="' + f1(pts[i][0]) + '" cy="' + f1(pts[i][1]) + '" r="' + f1(2 + rnd(2.6)) + '"/>';
    return '<svg class="gp-c-svg" viewBox="0 0 200 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
      '<defs>' +
        '<linearGradient id="' + id + 's" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + rc + '"/><stop offset="1" stop-color="#0b1020"/></linearGradient>' +
        '<radialGradient id="' + id + 'g" cx=".5" cy=".5" r=".6"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".45" stop-color="#fff" stop-opacity=".24"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>' +
        '<linearGradient id="' + id + 'f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1020" stop-opacity="0"/><stop offset="1" stop-color="#0b1020" stop-opacity=".62"/></linearGradient>' +
        '<pattern id="' + id + 'h" width="20" height="17.32" patternUnits="userSpaceOnUse"><path d="M10 0L20 5.77V11.55L10 17.32L0 11.55V5.77Z" fill="none" stroke="#fff" stroke-opacity=".2" stroke-width="1"/></pattern>' +
      '</defs>' +
      '<rect width="200" height="160" fill="url(#' + id + 's)"/>' +
      '<rect width="200" height="160" fill="url(#' + id + 'h)"/>' +
      raysSvg(100, 78, 230, 16, 7, 'rgba(255,255,255,.18)') +
      '<circle cx="100" cy="78" r="92" fill="url(#' + id + 'g)"/>' +
      '<g fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="1.4">' + links + '</g>' +
      '<g fill="#fff" fill-opacity=".92">' + nodes + '</g>' +
      '<circle cx="100" cy="78" r="50" fill="none" stroke="#fff" stroke-opacity=".62" stroke-width="2.4"/>' +
      '<circle cx="100" cy="78" r="62" fill="none" stroke="#fff" stroke-opacity=".36" stroke-width="6" stroke-dasharray="5 9"/>' +
      '<rect y="96" width="200" height="64" fill="url(#' + id + 'f)"/>' +
      '</svg>';
  }
  // 卡面：宝可梦卡式版式 —— 顶栏（稀有度徽章 + 名字 + 彩色分数 + 星）/ 金色副标 / 满版卡图 /
  // 攻击行 / 金色横幅 / 特性行 / 底部信息条 / 页脚
  function cardFace(m) {
    var raw = m.raw || {};
    var tags = (m.tags || []).filter(function (t) { return !!t; });
    var list = catalog().list, no = list.indexOf(m) + 1;
    if (no < 1) no = 1;
    var isMedia = !!m.media, axisNames = isMedia ? MEDIA_AXES : null;
    // 攻击 / 特性：六维里除「智能」外分位最高的两项（历史模型没有六维，只有特点词条）
    var axes = [];
    if (!m.legacy && m.axes) {
      for (var i = 1; i < AXES.length; i++) if (m.axes[i] > 0) axes.push(i);
      axes.sort(function (a, b) { return m.axes[b] - m.axes[a]; });
    }
    var atk = axes.length ? axes[0] : -1, abil = axes.length > 1 ? axes[1] : -1;
    var axisName = function (i) { return axisNames ? axisNames[i] : AXES[i].n; };
    var cells;
    if (isMedia) {
      cells = [['Elo', typeof raw.elo === 'number' ? String(Math.round(raw.elo)) : '—'],
        ['对战', typeof raw.appearances === 'number' ? (raw.appearances >= 10000 ? (raw.appearances / 10000).toFixed(1) + '万' : String(raw.appearances)) : '—'],
        ['价格', typeof raw.price === 'number' ? '$' + raw.price + (raw.priceUnit || '') : '—']];
    } else if (m.legacy) {
      cells = [['收录', raw.releaseDate || '—'],
        ['上下文', fmtCtx(raw.contextWindowTokens)]];
    } else if (m.pool === 'unrated') {
      cells = [['推算', m.score.toFixed(1)],
        ['收录', raw.releaseDate || '—'],
        ['上下文', fmtCtx(raw.contextWindowTokens)]];
    } else {
      cells = [['上下文', fmtCtx(raw.contextWindowTokens)],
        ['价格', typeof raw.priceBlended3to1Per1M === 'number' ? '$' + raw.priceBlended3to1Per1M.toFixed(2) : '—'],
        ['速度', typeof raw.outputTokensPerSecond === 'number' ? Math.round(raw.outputTokensPerSecond) + '/秒' : '—']];
    }
    var f = w.LOGOS && w.LOGOS[m.creator];
    var px = pxCard(m), pxChar = px ? ((w.PX_CHAR && w.PX_CHAR[pxFamily(m)]) || '') : '';
    var scoreTxt = isMedia ? (typeof raw.elo === 'number' ? String(Math.round(raw.elo)) : '—') : m.score.toFixed(1);
    var scoreLab = isMedia ? 'Elo' : (m.pool === 'unrated' ? '推算' : '智能');
    return '<span class="gp-c-in">' +
      '<span class="gp-c-hd"><i class="gp-c-badge">' + m.rarity + '</i><b class="gp-nm">' + esc(m.name || '未命名模型') + '</b>' +
        '<span class="gp-card-score"><small>' + scoreLab + '</small><b>' + scoreTxt + '</b><i>★</i></span></span>' +
      '<span class="gp-c-sub">' + esc(m.creator) + (raw.releaseDate ? ' · ' + esc(raw.releaseDate) : '') + '</span>' +
      '<span class="gp-c-art">' + bgImg(m) + cardArtSvg(m) + cardImg(m) + '<i class="gp-c-holo"></i>' +
        (isMedia ? '<span class="gp-c-media">' + MEDIA[m.media].label + '</span>' : '') +
        (artLayer(m) === 'px' ? '<span class="gp-c-chname">' + esc(pxChar ? pxChar + ' · ' + px.n : px.n) + '</span>' : '') +
        '<span class="gp-c-vendor">' + (f ? '<img class="gp-c-vlogo" src="assets/logos/' + esc(f) + '" alt="">' : '') + '<small>' + esc(m.creator) + '</small></span></span>' +
      (atk >= 0 ? '<span class="gp-c-atk"><i class="gp-c-orb"></i><i class="gp-c-orb"></i><b>' + axisName(atk) + '</b><em>' + m.axes[atk] + '</em></span>' : '') +
      (tags.length ? '<span class="gp-tags">' + tags.map(function (t) { return '<i class="gp-sm">' + esc(t) + '</i>'; }).join('') + '</span>' : '') +
      '<span class="gp-c-ribbon">' + (isMedia ? MEDIA[m.media].label + '典藏' : '模型典藏') + '</span>' +
      (abil >= 0 ? '<span class="gp-c-abil"><i>特性</i><b>' + axisName(abil) + '</b><em>' + m.axes[abil] + '</em></span>' : '') +
      '<span class="gp-c-info">' + cells.map(function (c) { return '<span><i>' + c[0] + '</i><b>' + esc(c[1]) + '</b></span>'; }).join('') + '</span>' +
      '<span class="gp-c-ft"><b>MODEL HUB</b><span>No.' + pad3(no) + ' · ' + m.rarity + '</span></span>' +
      '</span>';
  }
  // FLASH 特殊款：按 key 定死（同一个模型永远是同一款，不会这次闪下次不闪），约 8% 的卡是特殊款
  var FLASH_RATE = 8;
  function isFlash(m) {
    if (!m || !m.key) return false;
    var h = 5381, s = String(m.key);
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return ((h >>> 0) % 100) < FLASH_RATE;
  }

  // ---------- 特效工具 ----------
  function vib(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }
  function spawn(parent, cls, n, make) {
    if (!parent) return;
    for (var i = 0; i < n; i++) {
      var el = document.createElement('span');
      el.className = cls;
      make(el, i);
      parent.appendChild(el);
      (function (node) {
        node.addEventListener('animationend', function () { node.remove(); }, { once: true });
        setTimeout(function () { if (node.parentNode) node.remove(); }, 2600);
      })(el);
    }
  }
  // 袋口周围的闪光：点击撕开时爆出，待机时随机冒出
  function burstAround(parent, n, tone) {
    spawn(parent, 'gp-spark' + (tone === 'pur' ? ' pur' : tone ? ' gold' : ''), n, function (el) {
      var a = Math.random() * Math.PI * 2, d = 60 + Math.random() * 80;
      el.style.left = '50%'; el.style.top = '40%';
      el.style.setProperty('--dx', (Math.cos(a) * d).toFixed(1) + 'px');
      el.style.setProperty('--dy', (Math.sin(a) * d).toFixed(1) + 'px');
      el.style.animationDuration = (0.55 + Math.random() * 0.4).toFixed(2) + 's';
    });
  }
  function ambientSpark() {
    var box = document.getElementById('gpPackIn');
    if (!box || busy || !inGame || document.hidden) return;
    if (box.querySelectorAll('.gp-spark').length > 7) return;
    spawn(box, 'gp-spark amb', 1, function (el) {
      el.style.left = (10 + Math.random() * 80).toFixed(0) + '%';
      el.style.top = (8 + Math.random() * 84).toFixed(0) + '%';
      el.style.animationDuration = (1.1 + Math.random() * 0.8).toFixed(2) + 's';
    });
  }
  setInterval(ambientSpark, 520);

  // ---------- 经验气泡栈（参考站 .exp-tag / expBubble）----------
  // 每个气泡 fixed 到 body，不进 #gpOv，也不参与任何布局；--slot 决定它往上叠第几层。
  var expStack = [];
  function expReslot() {
    for (var i = 0; i < expStack.length; i++) expStack[i].style.setProperty('--slot', i);
  }
  function expBubbleGone(el) {
    if (!el || el._gone) return;
    el._gone = true;
    if (el._t) { clearTimeout(el._t); el._t = 0; }
    var i = expStack.indexOf(el);
    if (i >= 0) { expStack.splice(i, 1); expReslot(); }
    el.classList.remove('in');
    el.classList.add('out');
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 460);
  }
  function expClear() {
    expStack.forEach(function (el) { if (el._t) clearTimeout(el._t); if (el.parentNode) el.parentNode.removeChild(el); });
    expStack = [];
  }
  /** tier 0..3 = R/SR/SSR/UR；(x, y) 是气泡锚点（卡牌顶边中点） */
  function expBubble(tier, name, gain, x, y) {
    if (!(gain > 0)) return;
    var vw = window.innerWidth || 360;
    var el = document.createElement('div');
    el.className = 'gp-exp-tag t' + (Math.max(0, Math.min(3, tier)) + 1);
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<i></i><span>' + esc(name) + '</span><b>+' + gain + '</b>';
    // 左右各留 90px：气泡是 translate(-50%) 居中的，名字太长也不能把文档撑出横向溢出
    el.style.left = Math.max(90, Math.min(vw - 90, x)).toFixed(0) + 'px';
    el.style.top = Math.max(60, y).toFixed(0) + 'px';
    document.body.appendChild(el);
    expStack.unshift(el);
    while (expStack.length > 4) {
      var old = expStack.pop();
      if (old._t) clearTimeout(old._t);
      if (old.parentNode) old.parentNode.removeChild(old);
    }
    expReslot();
    void el.offsetWidth;   // 强制回流，让 .in 的过渡真的跑起来
    el.classList.add('in');
    el._t = setTimeout(function () { expBubbleGone(el); }, 1500);
  }
  function expAt(btn, m) {
    try {
      var r = btn.getBoundingClientRect();
      if (!r.width) return;
      expBubble(RARITY.indexOf(m.rarity), m.name || '未命名模型', CELLS[m.rarity], r.left + r.width / 2, r.top - 8);
    } catch (e) { /* 静默：气泡只是点缀，绝不能影响开包 */ }
  }

  // ---------- 开包演出 ----------
  var busy = false;
  // 开包链上的三个延迟句柄（doOpen 760ms / openBurst 380ms / tearDone 160ms）必须存模块级：
  // 切 tab（leave）、换包（switchPack）、关演出层（closeOverlay）时才能掐掉，否则定时器到点会在
  // 别的页面凭空 append 一个 #gpOv，或把演出打在已经被换掉的 detached 节点上。
  var openT = 0, burstT = 0, tearOpenT = 0;

  // ---------- 舞台态 + 铝箔溶解（参考站 .stage.opening / foil-wipe）----------
  /** 蓄力中：地面投影跟着袋身一起停，别自己缩放 */
  function stageHold(on) {
    var st = document.querySelector('.gp-stage');
    if (st) st.classList.toggle('hold', !!on);
  }
  /** 开包退场：袋身下沉淡出 + 铝箔自上而下溶解；burst = 连开走更短的版本 */
  function setOpening(on, burst) {
    var st = document.querySelector('.gp-stage');
    if (!st) return;
    st.classList.toggle('opening', !!on);
    st.classList.toggle('burst', !!on && !!burst);
    if (on) foilWipe(burst ? 300 : 460); else foilReset();
  }
  // Chrome 91 没有 @property，mask 的百分比不能交给 CSS 过渡 —— 改成 rAF 分档写 inline mask。
  var foilRaf = 0;
  function foilWipe(ms) {
    var el = document.querySelector('#gpPack .gp-foil');
    if (foilRaf) { cancelAnimationFrame(foilRaf); foilRaf = 0; }
    if (!el) return;
    var red = false;
    try { red = !!(w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { /* 静默 */ }
    if (red) { el.classList.add('wiped'); return; }
    el.classList.remove('wiped');
    el.classList.add('dissolve');
    var t0 = Date.now(), dur = ms || 460;
    (function step() {
      foilRaf = 0;
      if (!el.parentNode) return;
      var k = Math.min(1, (Date.now() - t0) / dur), p = -6 + k * 112;
      var m = 'linear-gradient(180deg, transparent ' + Math.max(0, p - 6).toFixed(1) + '%, #000 ' + Math.min(100, p + 6).toFixed(1) + '%)';
      el.style.setProperty('-webkit-mask-image', m);
      el.style.setProperty('mask-image', m);
      if (k < 1) { foilRaf = requestAnimationFrame(step); return; }
      el.classList.add('wiped');
    })();
  }
  function foilReset() {
    if (foilRaf) { cancelAnimationFrame(foilRaf); foilRaf = 0; }
    var el = document.querySelector('#gpPack .gp-foil');
    if (!el) return;
    el.classList.remove('dissolve', 'wiped');
    el.style.removeProperty('-webkit-mask-image');
    el.style.removeProperty('mask-image');
  }

  function clearOpenTimers() {
    var hadOpen = false;
    if (openT) { clearTimeout(openT); openT = 0; hadOpen = true; }
    if (burstT) { clearTimeout(burstT); burstT = 0; hadOpen = true; }
    if (tearOpenT) { clearTimeout(tearOpenT); tearOpenT = 0; }
    // 开包延迟被掐掉 = 这次开包作废：busy 必须跟着放掉。
    // 否则 leave() / switchPack() 掐掉定时器后 busy 永远停在 true，回到抽卡页再也开不了包。
    if (hadOpen) busy = false;
    setOpening(false);   // 退场动画被掐掉 = 这次开包作废，舞台不能停在「袋身已淡出」的状态
  }
  /** 蓄力光环常亮 + 3D 浮动永久冻住都是 .holding 造成的（game-polish3.css）：
   *  任何一条「没开成」的分支都必须把它摘掉。 */
  function dropHolding(pack) {
    stageHold(false);
    if (!pack || !pack.classList) return;
    pack.classList.remove('holding');
    clearShake(pack);
    pack.style.setProperty('--charge', '0');
  }
  var deps = { render: function () {}, toast: function () {} };
  var toastFn = function (t) { deps.toast(t); };
  function rerender() { deps.render(); }

  // 分级揭晓：0 = 落位即卡面（R / SR）；1 = 先播景色动画、点击才出卡面（SSR）；2 = 点击翻面 + 专属特效（UR）
  function revealMode(m) {
    var r = m && m.rarity;
    return r === 'UR' ? 2 : r === 'SSR' ? 1 : 0;
  }
  // SSR 景色动画「破晓」的整层 DOM：压在结果页之上、卡牌之下，不拦点击。
  // 【v1.1.7 合成层预算】原来一次性把 10 个子元素全建出来（sky/stars/rays/sun/3×cloud/2×mtn/motes/cap），
  // 真机上整层就是 10+ 张全屏合成层，把光栅预算打爆 —— 结果是 .gp-scn-fx / .scn-sky 的深色背景整块不上屏，
  // 页面浅底从顶部透出来（「天空发白」）。现在只建外壳，子元素分批插拔：
  //   首批只放 sky（决定整层底色）+ sun + 远山 + 标题（天亮得最快、也是最关键的 4 个）；
  //   其余（stars / rays / motes / 云）在下一拍再插，且 stars 播完就摘。
  function scnFxHtml() {
    return '<div class="gp-scn-fx" aria-hidden="true">' +
      '<i class="scn-sky"></i><i class="scn-sun"></i>' +
      '<b class="scn-mtn b"></b><b class="scn-mtn f"></b>' +
      '<b class="scn-cap">破晓</b></div>';
  }
  // 第二批：星光 + 放射光 + 浮尘 + 两朵云（星光的 2.4s 动画播完自动摘掉；c2 已砍）
  function scnFxLate() {
    return '<i class="scn-stars"></i><i class="scn-rays"></i><i class="scn-motes"></i>' +
      '<i class="scn-cloud c1"></i><i class="scn-cloud c3"></i>';
  }
  // UR 专属特效：棱镜光柱 + 彩虹冲击环 + 虹彩碎片（压在结果页上，一次性，animationend 自动摘掉）
  function urBurst(ov, btn) {
    if (!ov) return;
    spawn(ov, 'gp-ur-pillar', 1, function () {});
    spawn(ov, 'gp-ur-ring', 1, function () {});
    spawn(ov, 'gp-ur-shard', 6, function (el, i) {
      var a = -Math.PI / 2 + (i / 5) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
      var d = 90 + Math.random() * 120;
      el.style.left = '50%'; el.style.top = '46%';
      el.style.background = ['#f472b6', '#fbbf24', '#34d399', '#60a5fa', '#a78bfa'][i % 5];
      el.style.setProperty('--dx', (Math.cos(a) * d).toFixed(1) + 'px');
      el.style.setProperty('--dy', (Math.sin(a) * d).toFixed(1) + 'px');
      el.style.setProperty('--r', ((Math.random() - 0.5) * 720).toFixed(0) + 'deg');
      el.style.animationDelay = (i * 0.02).toFixed(2) + 's';
    });
    if (btn) { btn.classList.remove('ur-pop'); void btn.offsetWidth; btn.classList.add('ur-pop'); }
  }

  function reveal(name, res, burst) {
    setOpening(false);
    closeOverlay(); closeDetail(); purgeOut();
    var cards = res.cards, n = cards.length;
    // 多张卡：折叠成一叠，只有当前这张是真卡，其余是后面压着的牌背；左右划切下一张
    var isStack = n > 1;
    // 分级揭晓：R / SR 落位即卡面；SSR 先播景色、点一下才出卡面；UR 点了才翻，翻面那一刻放专属特效
    var modes = cards.map(revealMode);
    var top = cards[0], topTier = 0;
    cards.forEach(function (m) { var t = revealTier(m); if (t > topTier) { topTier = t; top = m; } });
    var ov = document.createElement('div');
    ov.id = 'gpOv'; ov.className = 'gp-ov' + (isStack ? ' stack' : '');
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', name + '开包结果');
    // 演出舞台：放射光 + 卡牌本身。连开时加整屏爆破光
    ov.innerHTML = (isStack ? '<div class="gp-ov-burst"></div>' : '') + '<div class="gp-ov-rays"></div>' +
      '<div class="gp-ov-box"><h3>' + esc(name) + '</h3>' +
      '<div class="gp-cards' + (isStack ? ' with-stack' : '') + '"></div>' +
      '<p class="gp-ov-tip" id="gpTip" aria-live="polite">卡牌落位中…</p>' +
      '<span class="gp-progress" id="gpProg"' + (isStack ? '' : ' hidden') + '></span></div>';
    document.body.appendChild(ov);
    ov._res = res;   // 返回键收下时要靠它补跑 afterOpen
    // 焦点移进对话框：读屏软件才能落到「开包结果」上（容器自己接焦点，别让 UA 默认焦点框把整屏描一圈）
    ov.setAttribute('tabindex', '-1');
    ov.style.outline = 'none';
    try { ov.focus({ preventScroll: true }); } catch (e) { try { ov.focus(); } catch (e2) { /* 静默 */ } }
    var box = ov.querySelector('.gp-ov-box');
    var stage = ov.querySelector('.gp-cards');
    var tip = ov.querySelector('#gpTip');
    var done = false, advancing = false, cur = 0, settled = 0;

    // 单张卡的 DOM（只有当前这张存在，翻到下一张时整张换掉）
    function cardHtml(i) {
      var m = cards[i], mode = modes[i];
      var cls = 'gp-card out big' + (isFlash(m) ? ' flash' : '') +
        (mode === 0 ? ' rv-auto' : mode === 1 ? ' rv-ssr' : ' rv-ur') +
        (m.rarity === 'SR' ? ' rv-sr fx-SR' : '');
      var tag = '';
      if (res.sd && res.sd[i] > 0) tag = '<i class="gp-c-dupe">+' + res.sd[i] + ' 星辰</i>';
      else if (res.fresh && res.fresh[i]) tag = '<i class="gp-c-fresh">NEW</i>';
      // 迷你景色放在 .gp-card-in 末尾：静止时压在卡背之上，翻面后被 backface-visibility 收掉
      var mini = mode === 1 ? '<span class="gp-scn-mini"></span>' : '';
      var lab = mode === 0 ? (m.rarity + ' ' + (m.name || '未命名模型')) : ('翻开第 ' + (i + 1) + ' 张卡牌');
      return '<button class="' + cls + '" style="--i:0;--rc:' + RARITY_COLOR[m.rarity] + '" data-i="' + i + '" aria-label="' + esc(lab) + '"><span class="gp-card-in">' +
        cardBack(m) + '<span class="gp-face-f">' + cardFace(m) + tag + '</span>' + mini + '</span></button>';
    }
    function curBtn() { return stage.querySelector('.gp-card'); }

    // 后面压着的牌背（照参考站 renderCardStack：--stack-step-x / -y / --stack-overhang + --stack-depth）
    var stackEl = null;
    function renderStack(behind) {
      if (!isStack) return;
      if (!stackEl) { stackEl = document.createElement('div'); stackEl.className = 'gp-stack'; }
      var stepX = Math.min(8, 28 / (n - 1)), stepY = Math.min(12, 40 / (n - 1));
      stage.style.setProperty('--stack-step-x', stepX.toFixed(2) + 'px');
      stage.style.setProperty('--stack-step-y', stepY.toFixed(2) + 'px');
      stage.style.setProperty('--stack-overhang', (behind * stepY).toFixed(2) + 'px');
      var html = '';
      for (var k = 0; k < behind; k++) html += '<i class="gp-stack-sheet" style="--stack-depth:' + (behind - k) + '"></i>';
      stackEl.innerHTML = html;
      if (!stackEl.parentNode) stage.insertBefore(stackEl, stage.firstChild);
    }

    // SSR 景色动画：只在当前这张是 SSR 时铺开，点开 / 翻走时收场
    var scn = null;
    function endScn() {
      if (!scn || scn._out) return;
      scn._out = true;
      var node = scn;
      scn = null;
      if (node._lateT) { clearTimeout(node._lateT); node._lateT = 0; }
      // reduced-motion：全局禁动画，.gp-scn-fx.out 不会淡出，再等 700ms 就是白占一层全屏合成层 —— 直接摘
      var reduced = false;
      try { reduced = !!(w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) {}
      if (reduced) { if (node.parentNode) node.parentNode.removeChild(node); return; }
      node.classList.add('out');
      ov._scnT = setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 700);
    }
    function ensureScn(on) {
      if (!on) { endScn(); return; }
      if (scn && scn.parentNode) return;
      var holder = document.createElement('div');
      holder.innerHTML = scnFxHtml();
      scn = holder.firstChild;
      ov.insertBefore(scn, box);
      // 第二批延后 120ms 再插：让 sky / sun / 山 先各自上屏，别和它们抢同一帧的光栅预算
      var node = scn;
      node._lateT = setTimeout(function () {
        node._lateT = 0;
        if (!node.parentNode || node._out) return;
        var late = document.createElement('div');
        late.innerHTML = scnFxLate();
        // 【绘制顺序】这批子元素全是 absolute 且没有 z-index，DOM 顺序就是绘制顺序。
        // 原来整批 insertBefore(firstChild) 会把星光 / 放射光 / 云全插到 sky 之前，
        // 结果 sky 的深色渐变把它们整层盖掉（云变黑、光柱消失）。这里按原顺序逐个插到锚点前：
        //   stars / rays → sun 之前（紧跟 sky）；云 → 远山之前；浮尘 → 标题之前。
        var sun = node.querySelector('.scn-sun'), mtnB = node.querySelector('.scn-mtn.b'), cap = node.querySelector('.scn-cap');
        var put = function (sel, anchor) {
          var el = late.querySelector(sel);
          if (!el) return;
          if (anchor && anchor.parentNode === node) node.insertBefore(el, anchor);
          else node.appendChild(el);
        };
        put('.scn-stars', sun);
        put('.scn-rays', sun);
        put('.scn-cloud.c1', mtnB);
        put('.scn-cloud.c3', mtnB);
        put('.scn-motes', cap);
        // 星光只播 2.4s（.2s 延迟），播完立刻摘掉，别让它带着 opacity:0 常驻一层
        var stars = node.querySelector('.scn-stars');
        if (stars) {
          var drop = function () { if (stars.parentNode) stars.parentNode.removeChild(stars); };
          stars.addEventListener('animationend', drop, { once: true });
          setTimeout(drop, 3200);
        }
      }, 120);
    }

    // 结果页进度胶囊（参考站 .result-progress）：只有多张卡才有意义，显示「第几张 / 共几张」。
    // 挂在 .gp-ov-box 下沿之外（绝对定位），不挤卡牌；#gpTip 的文案一个字不改。
    function syncProg() {
      var pg = ov.querySelector('#gpProg');
      if (!pg || !isStack) return;
      pg.textContent = (cur + 1) + ' / ' + n;
    }

    function updateTip() {
      syncProg();
      if (!ov.classList.contains('landed')) { tip.textContent = '卡牌落位中…'; return; }
      var b = curBtn(), left = n - 1 - cur;
      var t;
      if (b && !b.classList.contains('flip')) t = modes[cur] === 1 ? '轻点卡牌揭晓' : '轻点卡背揭晓';
      else if (left > 0) t = '左右划切换卡片 · 还剩 ' + left + ' 张';   // advance() 已双向（到头不越界），文案别再写「切下一张」
      else t = '点卡面看详情 · 点空白处收下';
      tip.textContent = t;
    }

    // R / SR：落位即卡面 —— 落位那一刻直接算已揭晓（不用点），SR 再补一圈紫色火花
    function settleOne(btn, i) {
      if (!btn || btn.classList.contains('settled')) return;
      var m = cards[i];
      btn.classList.add('flip', 'settled', 'fx-' + m.rarity);
      btn.setAttribute('aria-label', m.rarity + ' ' + (m.name || '未命名模型') + '，查看详情');
      settled += 1;
      if (m.rarity === 'SR') burstAround(btn, 6, 'pur');
      sfx('reveal', revealTier(m));
      if (m.rarity !== 'R') vib(15);
      expAt(btn, m);
    }

    function showCard(i) {
      cur = i;
      syncProg();
      var old = curBtn();
      if (old && old.parentNode) old.parentNode.removeChild(old);
      var holder = document.createElement('div');
      holder.innerHTML = cardHtml(i);
      var btn = holder.firstChild;
      stage.appendChild(btn);
      // 卡面文字按卡宽缩放（参考站用 cqi，Chrome 91 没有容器查询，改成按实测宽度写变量）
      // 必须用 offsetWidth：此刻 .gp-card.out 的 cardOut 关键帧还停在 0%（scale(.4) + both 填充），
      // getBoundingClientRect() 量到的是被缩放后的宽度，永远打到 0.8 地板，大卡文字会整体小两成。
      var cw = btn.offsetWidth;
      if (cw > 0) btn.style.setProperty('--card-font-scale', Math.max(0.8, Math.min(1.12, cw / 250)).toFixed(3));
      renderStack(n - 1 - i);
      var mode = modes[i];
      ensureScn(mode === 1);
      pol('tilt', btn);
      if (mode === 2) {
        pol('ceremony', revealTier(cards[i]), {
          art: detailBg(cards[i]) + cardImg(cards[i]).replace('gp-img', 'gp-img big'),
          name: cards[i].name || '未命名模型', work: cards[i].creator, rar: cards[i].rarity, onDone: function () {}
        });
      } else if (mode === 1) { sfx('rise'); }
      if (ov.classList.contains('landed')) {
        if (mode === 0) settleOne(btn, i);
        updateTip();
      }
    }

    // 卡牌落位后才允许翻开 / 切下一张
    ov._landT = setTimeout(function () {
      ov.classList.add('landed');
      var b = curBtn();
      if (b && modes[cur] === 0) settleOne(b, cur);
      updateTip();
    }, isStack ? 620 : (420 + n * 120 + 620));

    function finish() {
      if (done) return;
      done = true;
      clearTimeout(ov._scnT);
      offSwipe();
      pol('reset');
      closeDetail(); closeOverlay(); afterOpen(res);
    }
    function flipOne(btn) {
      if (!btn || btn.classList.contains('flip')) return;
      btn.classList.add('flip');
      var idx = +btn.getAttribute('data-i'), m = cards[idx], rar = m.rarity;
      // SSR：点开的这一刻景色动画收场，卡面随后翻出来
      if (modes[idx] === 1) endScn();
      tip.textContent = '正在揭晓…';
      pol('onFlip', btn, m, idx, { ov: ov });
      // 特效等卡背转过去再出现，避免在翻面前半程泄露稀有度。
      setTimeout(function () {
        if (ov._closing || !document.body.contains(ov)) return;
        btn.classList.add('fx-' + rar);
        if (rar === 'SR') burstAround(btn, 5, 'pur');
        if (rar === 'SSR') { burstAround(btn, 8, true); vib(25); }
        if (rar === 'UR') {
          ov.classList.add('ur-burst');
          spawn(box, 'gp-flash', 1, function () {});
          confetti(box, 8);
          burstAround(btn, 6, true);
          urBurst(ov, btn);   // UR 专属特效：棱镜光柱 + 彩虹冲击环 + 虹彩碎片
          vib(45);
        }
      }, 260);
      setTimeout(function () {
        if (ov._closing || !document.body.contains(ov)) return;
        btn.classList.add('settled'); settled += 1;
        btn.setAttribute('aria-label', m.rarity + ' ' + (m.name || '未命名模型') + '，查看详情');
        expAt(btn, m);
        updateTip();
      }, 620);
    }

    // ---------- 左右划切下一张（照参考站 resetCardSwipe / advanceResult） ----------
    function resetSwipe(settle) {
      var b = curBtn();
      if (!b) return;
      b.classList.toggle('swipe-reset', !!settle);
      b.classList.remove('swiping');
      b.style.removeProperty('--swipe-x');
      b.style.removeProperty('--swipe-y');
      b.style.removeProperty('--swipe-angle');
    }
    function advance(dir) {
      if (done || advancing || !ov.classList.contains('landed')) return;
      var b = curBtn();
      if (!b || !b.classList.contains('settled')) return;
      // dir：+1 = 下一张（向左划），-1 = 上一张（向右划）；到头不越界
      var step = dir < 0 ? -1 : 1, next = cur + step;
      if (step < 0 && next < 0) { resetSwipe(true); return; }   // 第一张往回划：没得退了，卡片弹回原位
      if (next > n - 1) { finish(); return; }                   // 最后一张：划走就是收下
      advancing = true;
      stage.classList.add('advancing');
      sfx('flip');
      var ran = false;
      var run = function () {
        if (ran) return; ran = true;
        resetSwipe();
        stage.classList.remove('advancing');
        advancing = false;
        if (done || ov._closing || !document.body.contains(ov)) return;
        showCard(next);
      };
      var reduced = false;
      try { reduced = !!(w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) {}
      if (!reduced && b.animate) {
        var start = '';
        try { start = getComputedStyle(b).transform; } catch (e) {}
        // 卡片顺着手指的方向飞出去：下一张（dir=+1）往左飞，上一张（dir=-1）往右飞
        var exit = -step * ((window.innerWidth || 360) + b.offsetWidth) / 2;
        var anim = b.animate([
          { transform: start, opacity: 1 },
          { transform: 'translate3d(' + exit.toFixed(0) + 'px,16px,0) rotate(' + (-step * 13) + 'deg)', opacity: 0 }
        ], { duration: 220, easing: 'cubic-bezier(.18,.65,.37,1)', fill: 'forwards' });
        var fin = function () { try { anim.cancel(); } catch (e) {} run(); };
        anim.onfinish = fin; anim.oncancel = fin;
        setTimeout(fin, 420);   // 兜底：动画事件没来也要切过去
      } else { setTimeout(run, 0); }
    }
    var swipe = null, blockUntil = 0;
    function onDown(e) {
      if (!e.isPrimary || e.button !== 0) return;
      if (document.getElementById('gpDetail')) return;
      blockUntil = 0;
      resetSwipe();
      swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, horizontal: false };
    }
    function onMove(e) {
      if (!swipe || swipe.id !== e.pointerId) return;
      var dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
      if (!swipe.horizontal) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 9) return;
        if (Math.abs(dx) <= Math.abs(dy) * 1.25) { swipe = null; return; }
        swipe.horizontal = true;
      }
      var b = curBtn();
      if (!b) return;
      b.classList.add('swiping');
      b.style.setProperty('--swipe-x', dx.toFixed(1) + 'px');
      b.style.setProperty('--swipe-y', (dy * 0.25).toFixed(1) + 'px');
      b.style.setProperty('--swipe-angle', Math.max(-12, Math.min(12, dx * 0.075)).toFixed(2) + 'deg');
    }
    function onEnd(e) {
      if (!swipe || swipe.id !== e.pointerId) return;
      var g = swipe, dx = e.clientX - g.x, dy = e.clientY - g.y;
      swipe = null;
      var hrel = e.type === 'pointerup' && Math.abs(dx) > Math.abs(dy) * 1.5;
      if (g.horizontal || (hrel && Math.abs(dx) > 50)) blockUntil = Date.now() + 400;
      // 向左划 = 下一张，向右划 = 上一张
      if (hrel && Math.abs(dx) > 50) advance(dx > 0 ? -1 : 1);
      else resetSwipe(g.horizontal);
    }
    function offSwipe() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      ov.removeEventListener('pointerdown', onDown);
      swipe = null;
    }
    ov.addEventListener('pointerdown', onDown, { passive: true });
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onEnd, { passive: true });
    window.addEventListener('pointercancel', onEnd, { passive: true });
    ov._swipeOff = offSwipe;
    // 划走之后紧跟的那一下 click 要吃掉，别把「切下一张」当成「点卡牌」
    ov.addEventListener('click', function (e) {
      if (e.detail && Date.now() < blockUntil) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);

    // 结果页装配：稀有度光晕 / 涟漪 / 顶部统计条（全是 CSS 钩子，不动 DOM 骨架）
    pol('afterReveal', ov, { cards: cards, fresh: res.fresh || [], sd: res.sd || [] });
    showCard(0);

    ov.onclick = function (e) {
      if (Date.now() < blockUntil) return;
      var b = e.target.closest('.gp-card');
      if (b) {
        // 没翻 → 翻开；翻完 → 才允许看详情（不自动弹）
        if (b.classList.contains('settled')) openDetail(cards[+b.getAttribute('data-i')]);
        else if (ov.classList.contains('landed')) flipOne(b);
        return;
      }
      if (!ov.classList.contains('landed')) return;
      var c = curBtn();
      if (c && !c.classList.contains('flip')) { flipOne(c); return; }
      advance(1);
    };
  }
  function confetti(box, n) {
    var colors = [RARITY_COLOR.UR, RARITY_COLOR.SSR, RARITY_COLOR.SR, RARITY_COLOR.R, RARITY_COLOR.UR];
    spawn(box, 'gp-confetti', n, function (el, i) {
      el.style.left = (8 + Math.random() * 84).toFixed(0) + '%';
      el.style.background = colors[i % colors.length];
      el.style.setProperty('--x', ((Math.random() - 0.5) * 120).toFixed(0) + 'px');
      el.style.setProperty('--r', ((Math.random() - 0.5) * 720).toFixed(0) + 'deg');
      el.style.animationDuration = (1.6 + Math.random() * 0.9).toFixed(2) + 's';
      el.style.animationDelay = (Math.random() * 0.25).toFixed(2) + 's';
    });
  }
  function isReduced() {
    try { return !!(w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  }
  /** 退场替身一律立刻摘掉：新一层进场前不留任何还在淡出的旧层（否则两层叠在一起 / 同 id 抢 getElementById） */
  function purgeOut() {
    var list = document.querySelectorAll('.gp-ov.out, .gp-detail.out');
    for (var i = 0; i < list.length; i++) { var n = list[i]; if (n.parentNode) n.parentNode.removeChild(n); }
  }
  var OUT_MS = 180;   // 两层退场窗：与 game.css 的 .gp-ov.out / .gp-detail.out 时长一致
  function closeOverlay() {
    var ov = document.getElementById('gpOv');
    if (!ov) return;
    clearOpenTimers();   // 开包链上还没到点的延迟一并掐掉
    clearTimeout(ov._landT); clearTimeout(ov._scnT);
    if (ov._swipeOff) { try { ov._swipeOff(); } catch (e) {} ov._swipeOff = null; }
    // 退场开始就置标志 + 摘 id + 断点击：退场窗里 reveal 内那几个裸 setTimeout 回调全部作废，
    // getElementById('gpOv') 立刻为空（返回键 / 测试不会再命中一个「已经关了」的层）。
    ov._closing = true;
    ov.onclick = null;
    ov.removeAttribute('id');
    expClear();     // 经验气泡挂在 body 上，演出层关了就得一起收
    pol('reset');   // 收掉可能还在跑的演出层，别让它悬在下一个结果页上
    if (isReduced()) { if (ov.parentNode) ov.parentNode.removeChild(ov); return; }
    ov.classList.add('out');
    setTimeout(function () { if (ov.parentNode) ov.parentNode.removeChild(ov); }, OUT_MS);
  }

  // ---------- 卡牌详情（大图、雷达、关键数据） ----------
  var AX_LABEL = ['智能', '速度', '响应', '省钱', '知识', '上下文'];
  function radarSvg(axes, color, labels) {
    var n = 6, cx = 120, cy = 120, R = 86, lab = labels || AX_LABEL;
    function P(i, r) { var a = -Math.PI / 2 + i * Math.PI * 2 / n; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; }
    var grid = '';
    [0.25, 0.5, 0.75, 1].forEach(function (f) {
      var d = []; for (var i = 0; i < n; i++) { var p = P(i, R * f); d.push(p[0].toFixed(1) + ',' + p[1].toFixed(1)); }
      grid += '<polygon points="' + d.join(' ') + '"/>';
    });
    var spokes = '';
    for (var k = 0; k < n; k++) { var e = P(k, R); spokes += '<line x1="' + cx + '" y1="' + cy + '" x2="' + e[0].toFixed(1) + '" y2="' + e[1].toFixed(1) + '"/>'; }
    var data = [], dots = '', texts = '';
    for (var j = 0; j < n; j++) {
      var q = P(j, R * Math.max(0.06, (axes[j] || 0) / 100));
      data.push(q[0].toFixed(1) + ',' + q[1].toFixed(1));
      dots += '<circle class="gp-radar-dot" cx="' + q[0].toFixed(1) + '" cy="' + q[1].toFixed(1) + '" r="3.2" style="--rc:' + color + '"/>';
      var l = P(j, R + 22);
      texts += '<text x="' + l[0].toFixed(1) + '" y="' + (l[1] + 4).toFixed(1) + '" text-anchor="middle">' + lab[j] + '</text>';
    }
    return '<svg class="gp-radar" viewBox="0 0 240 240" aria-hidden="true"><g class="gp-radar-grid">' + grid + spokes + '</g>' +
      '<polygon class="gp-radar-data" points="' + data.join(' ') + '" style="--rc:' + color + '"/>' + dots + texts + '</svg>';
  }
  function fmtCtx(n) {
    if (typeof n !== 'number' || !(n > 0)) return '—';
    return n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + 'M' : Math.round(n / 1000) + 'K';
  }
  function fmtCount(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    return n >= 10000 ? (n / 10000).toFixed(1) + ' 万' : String(n);
  }
  // 详情里的形象选择条：这个模型能用的每一层都列出来（立绘 / 补图 + 分到的全部像素小人），点一下就换。
  // 选择结果同时决定卡面、详情和图鉴格子展示哪一层（默认像素优先，只有选了立绘才 S.artIll[key] = 1）。
  function skinsHtml(m) {
    var skins = pxSkins(m), ill = illOf(m), vc = vcardOf(m), art = vc || ill;
    if (!art && skins.length < 2) return '';
    var cur = (S.skin && typeof S.skin[m.key] === 'number') ? S.skin[m.key] : 0;
    cur = skins.length ? ((cur % skins.length) + skins.length) % skins.length : 0;
    var now = illOn(m), total = skins.length + (art ? 1 : 0);
    var pos = (art && now) ? 1 : (art ? Math.min(cur + 2, total) : cur + 1);   // 没有像素皮肤时 cur+2 会超过 total，夹住
    return '<div class="gp-d-skins"><div class="gp-d-skins-hd"><span>形象</span><small>' + pos + ' / ' + total + '</small></div>' +
      '<div class="gp-d-skins-row">' + (art ? '<button class="gp-d-skin gp-d-skin-ill' + (now ? ' on' : '') + '" data-ill="1" data-key="' + esc(m.key) + '">' +
        '<img src="' + (vc ? 'assets/vcards/thumb/' + esc(vc) + '.webp' : 'assets/cards/thumb/' + esc(ill)) + '" alt="" loading="lazy"><i class="gp-d-skin-nm">立绘</i></button>' : '') +
        skins.map(function (s, i) {
          return '<button class="gp-d-skin' + (!now && i === cur ? ' on' : '') + '" data-skin="' + i + '" data-key="' + esc(m.key) + '">' +
            '<img src="assets/px/' + esc(s.f) + '.png" alt="" loading="lazy"><i class="gp-d-skin-nm">' + esc(s.n) + '</i></button>';
        }).join('') + '</div></div>';
  }
  function detailHtml(m) {
    var raw = m.raw || {};
    var rows, scoreTxt = typeof m.score === 'number' ? m.score.toFixed(1) : '—';
    if (m.media) {
      rows = [
        ['Elo', typeof raw.elo === 'number' ? String(Math.round(raw.elo)) : '—'],
        ['对战次数', fmtCount(raw.appearances)],
        ['价格', typeof raw.price === 'number' ? '$' + raw.price + (raw.priceUnit || '') : '—'],
        ['开源权重', raw.ow ? '开放权重' : '闭源'],
        ['类型', MEDIA[m.media].label + '模型'],
        ['发布日期', raw.releaseDate || '—']
      ];
      if (typeof raw.elo === 'number') scoreTxt = String(Math.round(raw.elo));
    } else if (m.pool === 'unrated') {
      rows = [['推算指数', scoreTxt]];
      if ((m.tags || []).length) rows.push(['推算依据', m.tags.join(' / ')]);
      if (raw.contextWindowTokens) rows.push(['上下文', fmtCtx(raw.contextWindowTokens)]);
      if (raw.releaseDate) rows.push(['发布日期', raw.releaseDate]);
    } else if (m.legacy) {
      rows = [['智能指数', scoreTxt]];
      if ((m.tags || []).length) rows.push(['特点', m.tags.join(' / ')]);
      if (raw.contextWindowTokens) rows.push(['上下文', fmtCtx(raw.contextWindowTokens)]);
      if (raw.releaseDate) rows.push(['发布日期', raw.releaseDate]);
    } else {
      rows = [
        ['智能指数', scoreTxt],
        ['输出速度', typeof raw.outputTokensPerSecond === 'number' ? Math.round(raw.outputTokensPerSecond) + ' 字/秒' : '—'],
        ['首字延迟', typeof raw.timeToFirstTokenSeconds === 'number' ? raw.timeToFirstTokenSeconds.toFixed(1) + ' 秒' : '—'],
        ['混合价格', typeof raw.priceBlended3to1Per1M === 'number' ? '$' + raw.priceBlended3to1Per1M.toFixed(2) + ' / 百万字' : '—'],
        ['上下文', fmtCtx(raw.contextWindowTokens)],
        ['发布日期', raw.releaseDate || '—']
      ];
    }
    var col = RARITY_COLOR[m.rarity];
    var flash = isFlash(m);
    // 拥有信息条：抽到几张 / 重复折了多少星辰 / 首次获得日 / 图鉴编号
    var own = '', dup = (S.dupe && S.dupe[m.key]) || 0, fa = S.firstAt[m.key];
    var no = catalog().list.indexOf(m) + 1;
    own += '<span>拥有 <b>' + (dup + 1) + '</b> 张</span>';
    if (dup) own += '<span>重复折算 <b>' + (dup * (STARDUST[m.rarity] || 1)) + '</b> 星辰</span>';
    if (fa) own += '<span>首次获得 <b>' + esc(dayKey(new Date(fa))) + '</b></span>';
    if (no > 0) own += '<span>No.<b>' + pad3(no) + '</b></span>';
    return '<button class="gp-d-x" data-dclose="1" aria-label="关闭">×</button>' +
      '<button class="gp-d-fav" type="button" data-fav="1" aria-pressed="' + (isFav(m.key) ? 'true' : 'false') + '" aria-label="收藏">' + HEART_SVG + '</button>' +
      '<div class="gp-d-card' + (m.rarity === 'UR' ? ' holo' : '') + (flash ? ' flash' : '') + '" style="--rc:' + col + '">' +
        '<div class="gp-d-top">' + detailBg(m) + cardImg(m).replace('gp-img', 'gp-img big') + '<span class="gp-rar">' + m.rarity + '</span>' +
          (flash ? '<span class="gp-d-flash">FLASH</span>' : '') + topDecorHtml(m) + '</div>' +
        '<div class="gp-d-hd"><b class="gp-d-nm">' + esc(m.name || '未命名模型') + '</b><span class="gp-d-score">' + scoreTxt + '</span></div>' +
        '<small class="gp-d-meta">' + esc(m.creator) + (raw.releaseDate ? ' · ' + esc(raw.releaseDate) + ' 发布' : '') + '</small>' +
        '<div class="gp-d-own">' + own + '</div>' +
        radarSvg(m.axes || [], col, m.media ? MEDIA_AXES : null) +
        '<dl class="gp-d-kv">' + rows.map(function (r) { return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') + '</dl>' +
        skinsHtml(m) +
      '</div>';
  }
  // 详情页卡图区左下角的家族徽记 + 右下角的编号年份（game-art.js 提供，没加载就什么都不加）
  function topDecorHtml(m) {
    if (!w.GameArt || !w.GameArt.topDecor) return '';
    try { return w.GameArt.topDecor(m) || ''; } catch (e) { return ''; }
  }
  function openDetail(m, onClose) {
    if (!m) return;
    closeDetail(); purgeOut();
    var d = document.createElement('div');
    d.id = 'gpDetail';
    // rar-* 给 game-detail.css 做分级光效；flash 给特殊款流光边框
    d.className = 'gp-detail rar-' + m.rarity + (m.rarity === 'UR' ? ' ur-burst' : '') + (isFlash(m) ? ' flash' : '');
    d.innerHTML = detailHtml(m);
    // 点卡面以外的空白处（或 ×）关闭详情；点皮肤切换造型；点爱心收藏
    d.onclick = function (e) {
      var fv = e.target.closest('[data-fav]');
      if (fv) {
        var nowFav = toggleFav(m.key);
        fv.setAttribute('aria-pressed', nowFav ? 'true' : 'false');
        fv.classList.remove('pop'); void fv.offsetWidth; fv.classList.add('pop');
        sfx(nowFav ? 'fav' : 'unfav');
        return;
      }
      var il = e.target.closest('[data-ill]');
      if (il) {
        // 明确选了立绘：artIll 记 1；illOff 是旧字段（1 = 选像素），同步清掉，保证导出的存档两边口径一致
        var ikey = il.getAttribute('data-key');
        S.artIll = S.artIll || {};
        S.artIll[ikey] = 1;
        if (S.illOff) delete S.illOff[ikey];
        save();
        d.innerHTML = detailHtml(m);
        return;
      }
      var sk = e.target.closest('[data-skin]');
      if (sk) {
        // 明确选了某个像素小人：artIll 记 0（删键即默认像素），illOff 同步写 1
        var key = sk.getAttribute('data-key'), idx = +sk.getAttribute('data-skin');
        S.skin = S.skin || {};
        S.skin[key] = idx;
        if (S.artIll) delete S.artIll[key];
        S.illOff = S.illOff || {};
        S.illOff[key] = 1;
        noteSkin(key);
        save();
        d.innerHTML = detailHtml(m);
        return;
      }
      if (e.target.closest('[data-dclose]')) { closeDetail(); return; }
      if (!e.target.closest('.gp-d-card')) closeDetail();
    };
    d._onClose = onClose || null;
    // 对话框语义 + 焦点移入：详情页原来连 role 都没有，读屏软件当它是一段普通内容
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-modal', 'true');
    d.setAttribute('aria-label', (m.name || '卡牌') + ' 详情');
    d.setAttribute('tabindex', '-1');
    d.style.outline = 'none';
    document.body.appendChild(d);
    try { d.focus({ preventScroll: true }); } catch (e) { try { d.focus(); } catch (e2) { /* 静默 */ } }
    pol('afterDetail', d, m);
    sfx('sheet');
  }
  function closeDetail() {
    var d = document.getElementById('gpDetail');
    if (!d) return;
    var cb = d._onClose;
    d._onClose = null;
    // 已经在退场（closeDetail 被连着叫了两次：返回键 + leave）：立刻摘，别再排一个退场窗
    if (d._closing) { if (d.parentNode) d.parentNode.removeChild(d); if (cb) cb(); return; }
    // 退场期间 id 必须留着：game-detail.css / game-fx.css / game-ill.css / game.css 有一整片 #gpDetail 规则，
    // 摘掉 id 会让卡面退回 game.css 的 cardIn（整张翻着飞上来）并凭空冒出 .gp-d-next 按钮。
    // 所以这里只挂 .out + 断点击，节点由定时器摘；新一层进场时 openDetail 里的 closeDetail() 会立刻摘掉它。
    d._closing = true;
    d.onclick = null;
    if (isReduced()) { if (d.parentNode) d.parentNode.removeChild(d); if (cb) cb(); return; }
    d.classList.add('out');
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, OUT_MS);
    if (cb) cb();
  }
  // skill / mcp 卡详情：复用 #gpDetail 这一层（返回键、遮罩、关闭按钮都白拿），
  // 只把里面的卡换成 game-skill.js 的卡面。详情页的 .gp-d-card 带 clip-path 会裁掉外发光，
  // 所以这里用 .gsk-wrap 自己排版，不套 .gp-d-card。
  function openSkillDetail(card) {
    if (!card || !w.GAME_SKILL || !w.GAME_SKILL.skillHtml) return;
    closeDetail(); purgeOut();
    var d = document.createElement('div');
    d.id = 'gpDetail';
    d.className = 'gp-detail gsk-detail rar-' + card.rarity;
    d.innerHTML = '<button class="gp-d-x" data-dclose="1" aria-label="关闭">×</button>' +
      '<div class="gsk-wrap">' + w.GAME_SKILL.skillHtml(card) + '</div>';
    d.onclick = function (e) {
      if (e.target.closest('[data-dclose]')) { closeDetail(); return; }
      if (!e.target.closest('.gsk-card')) closeDetail();
    };
    d._onClose = null;
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-modal', 'true');
    d.setAttribute('aria-label', (card.name || card.title || '技能卡') + ' 详情');
    d.setAttribute('tabindex', '-1');
    d.style.outline = 'none';
    document.body.appendChild(d);
    try { d.focus({ preventScroll: true }); } catch (e) { try { d.focus(); } catch (e2) { /* 静默 */ } }
  }

  // 开包结束：重绘页面，进度条跳动，升级横幅
  var pendingFx = null;
  var luTok = 0, luTimer = 0;   // 升级弹窗的延迟 token：切走 / 再升级都会作废它
  // 开包收尾（升级横幅 / 经验条逐格点亮 / 升级弹窗）挂的全是「没到点也可能糊在别的 tab 上」的延迟：
  // 全部登记在模块级，leave() / 重置存档时一处清光，不再靠各自的回调自己判断。
  var fxTimers = [], lvupT = 0;
  function fxLater(fn, ms) {
    var id = setTimeout(function () {
      var i = fxTimers.indexOf(id);
      if (i >= 0) fxTimers.splice(i, 1);
      fn();
    }, ms);
    fxTimers.push(id);
    return id;
  }
  function clearFxTimers() {
    for (var i = 0; i < fxTimers.length; i++) clearTimeout(fxTimers[i]);
    fxTimers.length = 0;
    if (lvupT) { clearTimeout(lvupT); lvupT = 0; }
  }
  function clearFxDom() {
    clearFxTimers();
    var lv = document.getElementById('gpLvUp');
    if (lv && lv.parentNode) lv.parentNode.removeChild(lv);
  }
  var inGame = false;            // 当前是否停在抽卡页（leave 置 false，enter 置 true）
  function afterOpen(res) {
    busy = false;
    pendingFx = { gained: res.gained, ups: res.ups, sd: res.sdTotal || 0, cards: res.cards || [] };
    rerender();
  }
  function showLevelUp(lv) {
    var old = document.getElementById('gpLvUp'); if (old) old.remove();
    var r0 = rates(lv - 1), r1 = rates(lv);
    var el = document.createElement('div');
    el.id = 'gpLvUp'; el.className = 'gp-lvup';
    el.innerHTML = '<b>LEVEL UP</b><span>Lv.' + lv + '</span><small>UR ' + pct(r0.UR) + ' → ' + pct(r1.UR) + ' · SSR ' + pct(r0.SSR) + ' → ' + pct(r1.SSR) + '</small>';
    document.body.appendChild(el);
    if (lvupT) clearTimeout(lvupT);
    lvupT = setTimeout(function () { lvupT = 0; if (el.parentNode) el.parentNode.removeChild(el); }, 2300);
    vib(60);
    sfx('levelUp');
    pol('levelSplash', 'Lv.' + lv);
    // 升级详情弹窗：逐行对比概率变化（参考站的升级仪式感）；已开着对话框就不叠
    var P = w.GamePolish;
    if (P && P.openDialog && !P.dialogOpen()) {
      var rows = ['UR', 'SSR', 'SR', 'R'].map(function (k, i) {
        var up = r1[k] > r0[k];
        return '<div class="lu-row' + (up ? ' up' : '') + '" style="--i:' + i + '"><span>' + k + '</span><span class="lu-a">' + pct(r0[k]) + '</span>' +
          '<span class="lu-arrow"><svg viewBox="0 0 36 14" aria-hidden="true"><path d="M2 7h30M26 2l6 5-6 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' +
          '<span class="lu-b">' + pct(r1[k]) + '</span></div>';
      }).join('');
      // 升级弹窗是延迟弹的：玩家要是这 900ms 里已经切走（切 tab / 退出抽卡页），
      // 就不能再糊在别的页面上——用 token 作废，setSeg / leave / 下次升级都会把它顶掉。
      luTok++;
      var tok = luTok;
      clearTimeout(luTimer);
      luTimer = setTimeout(function () {
        if (tok !== luTok || P.dialogOpen() || !inGame || seg !== 'pack') return;
        try {
          P.openDialog({
            cls: 'lu', title: 'LEVEL UP',
            html: '<div class="lu-levels"><span class="lu-old">Lv.' + (lv - 1) + '</span>' +
              '<svg viewBox="0 0 36 14" aria-hidden="true"><path d="M2 7h30M26 2l6 5-6 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
              '<span class="lu-new">Lv.' + lv + '</span></div>' +
              '<div class="lu-rows">' + rows + '</div><small>升级礼包 +1，去点右上角的礼盒领取</small>',
            ok: '继续'
          });
          sfx('levelParty');
        } catch (e) { /* 静默 */ }
      }, 900);
    }
  }

  function doOpen(type, vendor, pack) {
    if (busy) { dropHolding(pack); return; }
    var res = openPack(type, vendor);
    if (!res) {
      // 没开成（卡池还没加载等）：封条复原，允许重撕
      if (pack) { pack.removeAttribute('data-done'); pack.classList.remove('torn'); resetTear(); applyTear(pack); }
      dropHolding(pack);
      return;
    }
    busy = true;
    resetTear();
    setOpening(true, false);
    // 火花预算：单开 / 连开都收成 8 张（原来 14 张一次性合成层，真机上把光栅预算吃掉一半）
    if (pack) { clearShake(pack); pack.classList.remove('holding'); pack.classList.add('tear'); burstAround(pack, 8, true); }
    vib(15);
    tearSnd('tearStop');
    sfx('burst', packTier(type, vendor));
    var name = vendor ? vendor + ' 卡包' : PACK_NAME[type];
    clearTimeout(openT);
    openT = setTimeout(function () { openT = 0; reveal(name, res); }, pack ? 760 : 60);
  }
  function openBurst(pack, n) {
    if (busy) { dropHolding(pack); return; }
    var res = openPack(cur.type, cur.vendor, n);
    if (!res) {
      // 没开成（卡包用完 / 卡池还没加载）：必须把 .holding 摘掉，否则蓄力光环常亮、3D 浮动永久冻住
      dropHolding(pack);
      return;
    }
    busy = true;
    resetTear();
    setOpening(true, true);
    if (pack) {
      clearShake(pack);
      pack.classList.remove('holding');
      pack.classList.add('gp-pack-shake');
      // 播完就摘 class：留着的 animation 会让 .gp-pack 常驻一张合成层（三维姿态 + 抖动一直是两层）。
      // 子元素（袋身 breathe / 侧壁浮动 / 箔面扫光）的 animationend 会冒泡上来，必须按 animationName 过滤，
      // 否则摇摆在第一帧就被误摘；600ms 兜底保证节点被换掉 / 事件没来时也一定摘掉。
      var offShake = function (ev) {
        if (ev && ev.animationName && ev.animationName !== 'gpPackShake') return;
        pack.classList.remove('gp-pack-shake');
        pack.removeEventListener('animationend', offShake, false);
      };
      pack.addEventListener('animationend', offShake, false);
      fxLater(offShake, 600);
      spawn(pack, 'gp-shockwave', 1, function () {});
      spawn(pack, 'gp-mouth-burst', 1, function () {});
      burstAround(pack, 8, true);
      spawn(pack, 'gp-shard', 8, function (el, i) {
        var ang = -Math.PI * 0.9 + (i / 7) * Math.PI * 0.8 + (Math.random() - 0.5) * 0.22;
        var dist = 75 + Math.random() * 125;
        el.style.setProperty('--dx', (Math.cos(ang) * dist).toFixed(1) + 'px');
        el.style.setProperty('--dy', (Math.sin(ang) * dist).toFixed(1) + 'px');
        el.style.setProperty('--r', ((Math.random() - 0.5) * 620).toFixed(0) + 'deg');
      });
    }
    vib(24);
    tearSnd('tearStop');
    sfx('impact', packTier(cur.type, cur.vendor));
    var name = (cur.vendor ? cur.vendor + ' 卡包' : PACK_NAME[cur.type]) + ' × ' + res.cards.length;
    clearTimeout(burstT);
    burstT = setTimeout(function () { burstT = 0; reveal(name, res, true); }, pack ? 380 : 60);
  }

  // ---------- 图鉴 ----------
  // 图鉴：只展示已经抽到的卡（未抽到的不占位、不显示 ???），按池子分组、池内按稀有度排。
  // 数字只说「集齐了多少张」，不告诉用户还差多少；大池子默认只露前 18 张，点「展开」看全。
  var POOL_FOLD = { unrated: 18, legacy: 18, roster: 18, t2i: 18, t2v: 18 };
  var poolOpen = {};
  // skill / mcp 卡（game-skill.js）的图鉴折叠状态；和 poolOpen 一样只记「展开了没」
  var gskOpen = {};
  // 图鉴里的 skill / mcp 卡段：默认每类只露 12 张，点「展开其余」看全
  function gskBookHtml() {
    if (!w.GAME_SKILL || !w.GAME_SKILL.tilesHtml) return '';
    var out = '';
    ['skill', 'mcp'].forEach(function (k) {
      var h = w.GAME_SKILL.tilesHtml({ kind: k, fold: gskOpen[k] ? 0 : 12 });
      if (!h) return;
      out += h;
      // tilesHtml 只有「展开其余」；展开态补一个「收起」，和模型卡池子的行为对齐
      var all = (w.GAME_SKILL.groups && w.GAME_SKILL.groups[k]) ? w.GAME_SKILL.groups[k].length : 0;
      if (gskOpen[k] && all > 12) out += '<button class="gp-book-more gsk-more" type="button" data-gskmore="' + k + '">收起</button>';
    });
    return out;
  }
  function tileHtml(m, idx) {
    var tags = (m.tags && m.tags.length) ? '<i class="gp-sm">' + esc(m.tags[0]) + '</i>' : '';
    var fav = isFav(m.key) ? '<i class="gp-btile-fav">' + HEART_SVG_S + '</i>' : '';
    // rar-* 是给 CSS 用的稀有度钩子（UR 格的人物虹光靠它选），--rc 继续走内联变量
    // --i：错峰进场序号（封顶 12，再往后全是同一档延迟，免得最后几格等上一秒多）
    var ti = Math.max(0, Math.min(12, idx || 0));
    return '<button class="gp-btile rar-' + esc(m.rarity) + (m.media ? ' media' : '') + (isFlash(m) ? ' flash' : '') + '" data-book="' + esc(m.key) + '" style="--rc:' + RARITY_COLOR[m.rarity] + ';--i:' + ti + '">' +
      cardThumb(m) + fav + '<b>' + esc(m.name || '未命名模型') + '</b><span class="gp-btile-sub"><small>' + esc(m.creator) + '</small>' + tags + '</span></button>';
  }
  // 图鉴筛选条：全部 / 四档稀有度 / 仅收藏（只筛模型卡池段，技能书照常显示）
  var bookFilter = 'ALL';
  var BOOK_FILTERS = [['ALL', '全部', ''], ['UR', 'UR', 'UR'], ['SSR', 'SSR', 'SSR'], ['SR', 'SR', 'SR'], ['R', 'R', 'R'], ['FAV', '收藏', '']];
  // 图鉴展示的三档：auto = 跟随每张卡自己的选择（默认像素优先）；px / ill = 整本图鉴强制那一层
  var BOOK_ART = [['auto', '跟随每张卡'], ['px', '像素小人'], ['ill', '立绘']];
  function bookFilterHtml() {
    return '<div class="gp-book-tools" role="group" aria-label="筛选">' + BOOK_FILTERS.map(function (f) {
      var on = bookFilter === f[0];
      var cls = 'gp-chip' + (f[0] === 'FAV' ? ' gp-chip-fav' : '');
      var st = (f[2] && on) ? ' style="--rc:' + RARITY_COLOR[f[2]] + '"' : '';
      return '<button class="' + cls + '" type="button" data-bf="' + f[0] + '" aria-pressed="' + (on ? 'true' : 'false') + '"' + st + '>' + f[1] + '</button>';
    }).join('') + '</div>';
  }
  function bookPage() {
    var c = catalog(), col = S.collected;
    if (!c.list.length) return '<p class="gp-legend" style="padding:24px 0">模型数据还没加载完，打开一次榜单后再来</p>';
    var n = c.list.filter(function (m) { return col[m.key]; }).length;
    var html = '<div class="gp-book-hd"><b>' + n + '</b><span>已集齐</span></div>' + bookFilterHtml();
    if (!n) return html + '<p class="gp-legend" style="padding:24px 0">还没有抽到卡，去撕一个卡包吧</p>';
    var bf = bookFilter, shownAny = false;
    c.pools.forEach(function (p) {
      var all = c.list.filter(function (m) {
        if (m.pool !== p.id || !col[m.key]) return false;
        if (bf === 'FAV') return isFav(m.key);
        if (bf !== 'ALL') return m.rarity === bf;
        return true;
      });
      if (!all.length) return;
      shownAny = true;
      html += '<div class="gp-book-pool"><span>' + esc(p.name) + '</span><small>' + all.length + ' 张</small></div>';
      var limit = POOL_FOLD[p.id] || 0, shown = 0, hidden = 0;
      RARITY.slice().reverse().forEach(function (r) {
        var list = all.filter(function (m) { return m.rarity === r; });
        if (!list.length) return;
        var tiles = '';
        list.forEach(function (m) {
          if (limit && !poolOpen[p.id] && shown >= limit) { hidden++; return; }
          shown++; tiles += tileHtml(m, shown);
        });
        if (!tiles) return;
        html += '<div class="gp-book-rar" style="--rc:' + RARITY_COLOR[r] + '"><span class="gp-rar-badge">' + r + '</span><small>' + list.length + ' 张</small></div>';
        html += '<div class="gp-book">' + tiles + '</div>';
      });
      if (hidden) html += '<button class="gp-book-more" data-poolmore="' + p.id + '">展开其余 <b>' + hidden + '</b> 张</button>';
      else if (limit && poolOpen[p.id] && all.length > limit) html += '<button class="gp-book-more" data-poolmore="' + p.id + '">收起</button>';
    });
    if (!shownAny) html += '<p class="gp-legend" style="padding:24px 0">' + (bf === 'FAV' ? '还没有收藏的卡，去详情页点右上角爱心' : '这一档还没有抽到卡') + '</p>';
    return html + gskBookHtml();
  }

  // ---------- 页面 ----------
  var seg = 'pack';
  var standalone = false; // 从「我的」直达图鉴页：无 seg 栏，返回回「我的」
  var page = null;
  function segHtml() {
    var achN = memClaimable();
    var rwN = (S.timePending > 0 ? 1 : 0) + (S.lvGift > 0 ? 1 : 0) +
      rewardRows().filter(function (r) { return r.ok && !S.got[r.id]; }).length +
      msRows().filter(function (x) { return x.done && !x.claimed; }).length;
    var items = [['pack', '卡包', 0], ['ach', '成就', achN], ['reward', '奖励', rwN]];
    return '<div class="seg-wrap" style="display:flex;align-items:center;gap:8px;"><div class="seg" style="flex:1">' + items.map(function (it) {
      var dot = it[2] > 0 ? '<i class="gp-seg-dot">' + (it[2] > 9 ? '9+' : it[2]) + '</i>' : '';
      return '<button class="' + (seg === it[0] ? 'on' : '') + '" data-seg="' + it[0] + '" style="position:relative">' + it[1] + dot + '</button>';
    }).join('') + '</div>' +
    '<button class="gp-tycoon-entry" type="button" data-tycoon="1" aria-label="进入星樱商业街">🌸商业街</button></div>';
  }

  // 当前选中的卡包（切特殊卡包只换主卡包，不直接开）
  var cur = { type: 'basic', vendor: null };
  // 下一次 viewGame() 重建是否由「换包」引起：给主卡包加入场过渡、并把选中的卡包平滑滚进可视区
  var packSwap = false;
  // 封条撕开进度：起撕的那一侧撕完整条，松手不复原；中途不能换头
  var tear = { side: '', n: 0, pl: 0 };
  // 概率面板展开态：写模块级，rerender（后台数据到达 / 领奖 / 买包 / grantPacks）之后 packPage() 按它渲染，不再被重绘收回
  var oddsOpen = false;

  function packPage() {
    var c = catalog(), ready = c.list.length > 0;
    // 选中的卡包用完后回落基础卡包
    if (packCount(cur.type, cur.vendor) <= 0) cur = { type: 'basic', vendor: null };
    var cnt = packCount(cur.type, cur.vendor);
    var cells = '';
    for (var i = 0; i < 10; i++) cells += '<i' + (i < S.cells ? ' class="on"' : '') + '></i>';
    var gift = S.lvGift || 0;
    var pt = cur.vendor ? 'v' : cur.type;
    var mainName = cur.vendor ? cur.vendor + ' 卡包' : PACK_NAME[cur.type];
    // 经验条上方的小字：还差几格升级 + 当前 x/10。满级（LV_MAX）时不再显示差值
    var need = 10 - S.cells;
    var xpTxt = S.level >= LV_MAX ? '已满级' : '还差 <b>' + need + '</b> 格升级';
    // 需求 13：去掉教人拆包的小字提示。保留 .gp-howto 空节点占位，尺寸靠 CSS visibility:hidden 保住，首屏布局一个字不动
    var howto = '';
    return '<div class="gp-hud">' +
        '<button class="gp-lv" data-odds="1" aria-expanded="' + (oddsOpen ? 'true' : 'false') + '" aria-label="等级 ' + S.level + '，点击展开概率"><i>Lv</i><b>' + S.level + '</b></button>' +
        '<div class="gp-bar-wrap">' +
          '<div class="gp-xp"><span>' + xpTxt + '</span><small>' + S.cells + ' / 10</small></div>' +
          '<div class="gp-bar' + (pendingFx ? ' pulse' : '') + '" id="gpBar" style="--fill:' + (S.cells * 10) + '%">' + cells + '</div>' +
          (pendingFx && pendingFx.gained ? '<span class="gp-float">+' + pendingFx.gained + '</span>' : '') + '</div>' +
        '<button class="gp-gift' + (gift ? ' has' : '') + '" data-lvgift="1" aria-label="升级礼包，待领 ' + gift + ' 份">' + GIFT_SVG +
          '<span class="gp-gift-t">' + (gift ? '领取' : '礼包') + '</span>' +
          (gift ? '<i class="gp-gift-n">' + (gift > 9 ? '9+' : gift) + '</i>' : '') + '</button>' +
      '</div>' +
      statsHtml() +
      '<div class="gp-odds" id="gpOdds"' + (oddsOpen ? '' : ' hidden') + '>' + ['R', 'SR', 'SSR', 'UR'].map(function (r) {
        return '<span class="gp-ochip" style="--rc:' + RARITY_COLOR[r] + '"><b>' + r + '</b>' + pct(rates(S.level)[r]) + '</span>';
      }).join('') +
        // 保底进度：再开几包必出该档（计数器停在「差一包」处，下一包必定触发）
        '<div class="gp-pity" style="flex-basis:100%">' + ['UR', 'SSR', 'SR'].map(function (k) {
          var left = pityLeft(k), hit = left <= 1;
          return '<div class="gp-pity-row' + (hit ? ' is-hit' : '') + '" style="--rc:' + RARITY_COLOR[k] + '"><b>' + k + ' 保底</b>' +
            '<em>' + (hit ? '下一包必出' : '再 ' + left + ' 包必出') + '</em></div>';
        }).join('') +
        '<p class="gp-pity-note">星辰 <b>' + (S.stardust || 0) + '</b> · 重复卡按稀有度折算 · 奖励页可换卡包</p></div>' +
        '<div class="gp-odds-tools" style="flex-basis:100%">' +
          '<button class="gp-snd" type="button" data-snd="1" aria-pressed="' + (soundOn() ? 'true' : 'false') + '" aria-label="音效开关">' +
            '<svg class="on" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' +
            '<svg class="off" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M17 9.5l5 5M22 9.5l-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' +
            '<span>音效</span></button></div>' +
      '</div>' +
      '<div class="gp-stage"><div class="gp-pack t-' + pt + (cnt > 0 && ready ? '' : ' off') + '" id="gpPack">' +
        '<i class="gp-curl c-l"></i><i class="gp-curl c-r"></i>' +
        '<i class="gp-strip-arw l"></i><i class="gp-strip-arw r"></i>' +
        '<div class="gp-strip" id="gpStrip"><i class="gp-crimp t"></i><i class="gp-notch l"></i><i class="gp-notch r"></i><span class="gp-strip-lab">撕 开</span></div>' +
        '<i class="gp-tear-edge"></i>' +
        '<div class="gp-pack-in" id="gpPackIn">' +
          '<div class="gp-art">' + packArt(pt) + '</div><i class="gp-foil"></i>' +
          '<span class="gp-badge-red">MODEL HUB</span><span class="gp-badge-blk">补充包</span>' +
          '<span class="gp-seal gp-cv">' + coverHtml(pt, cur.vendor) + '</span><div class="gp-sheen"></div>' +
          '<span class="gp-band"><b>SERIES 01</b><i>内含 1 张 · 全稀有度</i></span>' +
          '<span class="gp-side">MODEL HUB · BOOSTER PACK</span>' +
          '<div class="gp-face-pack"><b>' + esc(mainName) + '</b><span>× ' + cnt + '</span></div>' +
          '<div class="gp-foot"><i></i><span>基础 · SR · SSR · UR 全收集</span><i></i></div>' +
          '<i class="gp-crimp b"></i>' +
        '</div></div></div>' +
      '<p class="gp-howto" aria-hidden="true">' + howto + '</p>' +
      shelfHtml();
  }

  // 收集概览条：环形收集进度 + 稀有度分布条。GAME_UI 没加载时返回空串（不影响开包）
  function statsHtml() {
    var U = w.GAME_UI;
    if (!U || !U.statsBar) return '';
    var c = catalog();
    return U.statsBar({ collected: Object.keys(S.collected).length, total: c.list.length, drawn: S.drawn, counts: S.counts });
  }

  // 卡包架子：拥有的卡包都在这里（基础包也在，方便切回），点一下切换主卡包，用完即从架子上消失；右侧是图鉴入口
  function shelfHtml() {
    var items = [];
    if (S.packs.basic > 0) items.push({ key: 'basic', vendor: null, n: S.packs.basic });
    ['sr', 'ssr', 'ur'].forEach(function (t) { if (S.packs[t] > 0) items.push({ key: t, vendor: null, n: S.packs[t] }); });
    Object.keys(S.packs.v).forEach(function (v) { if (S.packs.v[v] > 0) items.push({ key: 'v', vendor: v, n: S.packs.v[v] }); });
    var inner = !items.length ? '<div class="gp-shelf-empty"><i></i><i></i><i></i></div>'
      : items.map(function (it, idx) {
        var on = it.vendor ? cur.vendor === it.vendor : (!cur.vendor && cur.type === it.key);
        return '<button class="gp-sp' + (on ? ' on' : '') + '" data-shelf="' + it.key + '"' + (it.vendor ? ' data-vendor="' + esc(it.vendor) + '"' : '') +
          ' style="--rc:' + PACK_COLOR[it.key] + ';--i:' + idx + '"><span class="gp-sp-pack r-' + it.key + '"><i class="gp-sp-art">' + packArtThumb(it.key) + '</i>' +
          '<i class="gp-crimp t"></i><span class="gp-seal gp-cv">' + coverHtml(it.key, it.vendor) + '</span><i class="gp-crimp b"></i></span><b>' +
          esc(it.vendor || PACK_NAME[it.key]) + '</b><small>×' + it.n + '</small></button>';
      }).join('');
    var have = Object.keys(S.collected).length;
    return '<div class="gp-shelf-row"><div class="gp-shelf">' + inner + '</div>' +
      '<button class="gp-bookbtn" data-seg="book"><span>图鉴</span><small>' + have + ' 张</small></button></div>';
  }

  /** 卡架两侧渐隐（参考站 .tray 的 more-left / more-right）：只有真的还有内容可滚的那一侧才开。 */
  function shelfEdges() {
    var sh = page ? page.querySelector('.gp-shelf') : null;
    if (!sh) return;
    sh.classList.toggle('more-l', sh.scrollLeft > 2);
    sh.classList.toggle('more-r', sh.scrollLeft + sh.clientWidth < sh.scrollWidth - 2);
  }

  // 动效收敛：每屏只让「第一个可领取」的按钮带呼吸 / 流光，其余可领取项保持静态强调色，
  // 避免整页几十个循环动画同屏一起抖。渲染完调一次。
  function markFirstClaim() {
    var btns = page.querySelectorAll('.gp-claim');
    for (var i = 0; i < btns.length; i++) btns[i].classList.remove('first-claim');
    var first = page.querySelector('.gp-claim');
    if (first) first.classList.add('first-claim');
  }

  // ---------- 成就：三层结构（成就 → 成就类型 → 具体成就） ----------
  // achGroup 为 null 时是「成就类型」列表；非 null 时是某个类型下的具体成就。
  var achGroup = null;
  var MS_ICON = { '抽卡': 'card', '开包': 'pack', '收集': 'book' };
  // 可叠加里程碑补齐 achRow 需要的字段（icon / desc / rar / done / claimed）。
  // achievements() 按「叠加替换」每类只出下一个未领的档位，正常情况下不会出已领取行；
  // claimed 仍然读 S.ach[id]，奖励页和成就页共用这一份判定，别再写死 false。
  function msRows() {
    return achievements().map(function (a) {
      var need = Math.max(1, a.need);
      var claimed = !!S.ach[a.id];
      return { id: a.id, group: a.group, name: a.name, desc: '', icon: MS_ICON[a.group] || 'flag', rar: 'R',
        give: a.give, have: Math.min(a.have, need), need: need, done: a.have >= need, claimed: claimed };
    });
  }
  // 成就类型列表：只剩 9 个一次性分组（可叠加的里程碑整段搬去奖励页，这里不再出 ms 卡）
  function achTypes() {
    var out = [];
    var groups = (MEM && MEM.groups) || [];
    var all = memList(true);
    groups.forEach(function (g) {
      var rows = all.filter(function (a) { return a.group === g.id; });
      if (!rows.length) return;
      var claimed = rows.filter(function (a) { return a.claimed; }).length;
      var claimable = rows.filter(function (a) { return a.done && !a.claimed; }).length;
      out.push({ id: g.id, name: g.name, icon: g.icon, kind: 'mem', total: rows.length, claimed: claimed,
        claimable: claimable, pct: Math.round(claimed / rows.length * 100) });
    });
    return out;
  }
  // 具体成就页：可领的在上，快完成的次之，已领取的沉底
  function achGroupPage(gid) {
    var U = w.GAME_UI, html = '';
    var t = achTypes().filter(function (x) { return x.id === gid; })[0];
    if (!t) { achGroup = null; return achPage(); }
    // achTypes() 只出 kind:'mem' 的一次性分组（里程碑整段搬去奖励页了），这里不再有 ms 分支
    var rows = memList(true).filter(function (a) { return a.group === gid; });
    rows = (U && U.sortAch) ? U.sortAch(rows) : rows;
    html += '<div class="gp-subhd"><button class="gp-back" data-achback="1" aria-label="返回成就类型"><i></i></button>' +
      '<b>' + esc(t.name) + '</b>' +
      '<small>已领 ' + t.claimed + ' / ' + t.total +
      (t.claimable ? ' · <em>' + t.claimable + ' 可领</em>' : '') + '</small></div>';
    html += '<p class="gp-hint gp-hint-sub">可领取的排最上，快完成的次之，已领取沉底。</p>';
    if (!rows.length) return html + '<div class="gp-empty">这个类型下还没有成就</div>';
    for (var i = 0; i < rows.length; i++) {
      html += (U && U.achRow) ? U.achRow(rows[i], { giveText: giveText }) : plainAchRow(rows[i]);
    }
    return html;
  }
  function achPage() {
    if (achGroup) return achGroupPage(achGroup);
    var U = w.GAME_UI, html = '';
    var types = achTypes();
    var claimable = types.reduce(function (n, x) { return n + x.claimable; }, 0);
    // 近 7 天开包柱状图
    if (U && U.sparkBars) {
      var ro = recentOpens(7);
      html += '<div class="gp-panel"><div class="gp-panel-hd"><b>近 7 天开包</b><small>共 ' +
        ro.vals.reduce(function (a, b) { return a + b; }, 0) + ' 次</small></div>' + U.sparkBars(ro.vals, ro.labs) + '</div>';
    }
    html += secHdHtml('成就类型', 'trophy', claimable ? String(claimable) : '');
    html += '<p class="gp-hint gp-hint-sub">点进类型看具体成就；可领取的排最上，已领取沉底。</p>';
    if (!types.length) return html + '<div class="gp-empty">还没有成就</div>';
    var list = '';
    types.forEach(function (t) {
      list += (U && U.achTypeCard) ? U.achTypeCard(t) : plainTypeRow(t);
    });
    return html + '<div class="gp-achtypes">' + list + '</div>';
  }
  // GAME_UI 没加载时的纯文字兜底
  function plainTypeRow(t) {
    return '<button class="gp-row" data-achg="' + esc(t.id) + '"><div class="gp-row-mid"><b>' + esc(t.name) +
      '</b><small>' + (t.sub ? esc(t.sub) : '已领 ' + t.claimed + ' / ' + t.total) + '</small></div>' +
      (t.claimable ? '<span class="gp-count-pill">' + t.claimable + '</span>' : '<span class="gp-lock">进入</span>') + '</button>';
  }
  function plainAchRow(a) {
    var claimed = !!a.claimed, done = !!a.done;
    var p = Math.min(100, Math.round(Math.min(a.have, a.need) / Math.max(1, a.need) * 100));
    var tail = claimed ? '<span class="gp-done">已领取</span>'
      : (done ? '<button class="btn sm main gp-claim" data-ach="' + a.id + '">领取</button>'
        : '<span class="gp-lock">' + Math.min(a.have, a.need) + ' / ' + a.need + '</span>');
    return '<div class="gp-row' + (claimed ? ' is-claimed' : (done ? ' is-done' : ' is-locked')) +
      '"><div class="gp-row-mid"><b>' + esc(a.name) + '</b>' +
      '<div class="gp-bar-s"><i style="width:' + p + '%"></i></div>' +
      '<small>' + Math.min(a.have, a.need) + ' / ' + a.need + ' · 奖励 ' + esc(giveText(a.give)) + '</small></div>' + tail + '</div>';
  }
  function secHdHtml(title, iconName, pill) {
    var U = w.GAME_UI;
    if (U && U.secHd) return U.secHd(title, iconName, pill);
    return '<div class="gp-sec gp-sec-ico gp-sec-hd"><span>' + esc(title) + '</span>' +
      (pill ? '<span class="gp-count-pill">' + esc(pill) + '</span>' : '') + '</div>';
  }

  function rewardPage() {
    var U = w.GAME_UI, rows = rewardRows(), html = '', last = '';
    var claimable = rows.filter(function (r) { return r.ok && !S.got[r.id]; }).length;
    var pend = S.timePending;
    html += '<p class="gp-hint">这里只放<b>周期性与可叠加</b>的奖励：每 5 分钟一份的冷却包、每日 / 每周 / 每月开包、升级礼包。'
      + (pend > 0 ? '现在有 <b>' + pend + '</b> 个冷却包可以领。' : '冷却包每 5 分钟攒一份，最多攒 ' + PEND_CAP + ' 个。') + '</p>';
    html += '<div class="gp-row ' + (S.timePending > 0 ? 'is-done' : 'is-locked') + '"><div class="gp-row-mid"><b>5 分钟奖励</b><small>待领取 <b id="gpPend">' + S.timePending + '</b> 个（最多 ' + PEND_CAP + ' 个）· <span id="gpTimeCd">' +
      (S.timePending >= PEND_CAP ? '已攒满' : '下一份 ' + fmt(PERIOD - S.timeAcc)) + '</span></small></div>' +
      (S.timePending > 0 ? '<button class="btn sm main gp-claim" data-timeclaim="1">领取</button>' : '<span class="gp-lock">等待中</span>') + '</div>';
    // 「固定成就」是一次性的，三列排布；已领取的排到最后，别占着首屏。
    // GAME_UI.rewardCard 不在时退回普通行（fixedIds 留空，走下面 else 分支）
    var fixed = rows.filter(function (r) { return r.group === '固定成就'; });
    var fixedIds = {};
    var fixedHtml = '';
    if (U && U.rewardCard) {
      fixed.forEach(function (r) { fixedIds[r.id] = 1; });
      fixed = (U.sortCards ? U.sortCards(fixed, function (r) { return !!S.got[r.id]; }) : fixed);
      fixed.forEach(function (r) {
        fixedHtml += U.rewardCard({ id: r.id, group: r.group, name: r.name, sub: r.sub || '', ok: r.ok, give: r.give, claimed: !!S.got[r.id] });
      });
    }
    rows.forEach(function (r) {
      if (fixedIds[r.id]) {
        if (r.group !== last) {
          last = r.group;
          // 一次性成就奖励：语义上和「成就」页是一类，放在本页最底下并明确标注，不和周期性奖励混排
          html += secHdHtml('一次性成就奖励', 'trophy', '');
          html += '<p class="gp-hint gp-hint-sub">这些是成就页里「固定成就」的奖励，达成后在成就页也能看到同一条。</p>';
          html += '<div class="gp-achgrid">' + fixedHtml + '</div>';
        }
        return;
      }
      if (r.group !== last) {
        last = r.group;
        // 胶囊只数「本组」里还能领的条数 —— 原来用全页 claimable，等级/日/周/月四个分组会显示同一个数字
        var gClaim = rows.filter(function (x) { return x.group === r.group && x.ok && !S.got[x.id]; }).length;
        html += secHdHtml(r.group, r.group === '等级' ? 'star' : r.group === '日' ? 'sun' : r.group === '周' ? 'calendar' : r.group === '月' ? 'moon' : 'trophy', gClaim ? String(gClaim) : '');
      }
      var claimed = !!S.got[r.id];
      // 等级 / 日 / 周 / 月是可叠加或周期性的，保持一排一个
      if (U && U.rewardRow) {
        html += U.rewardRow({ id: r.id, group: r.group, name: r.name, sub: r.sub || '', ok: r.ok, give: r.give, claimed: claimed }, { giveText: giveText });
      } else {
        html += '<div class="gp-row"><div class="gp-row-mid"><b>' + esc(r.name) + '</b><small>' + esc(r.sub || '') + ' · 奖励 ' + esc(giveText(r.give)) + '</small></div>' +
          (claimed ? '<span class="gp-done">已领取</span>' : r.ok ? '<button class="btn sm main gp-claim" data-rw="' + esc(r.id) + '">领取</button>' : '<span class="gp-lock">未达成</span>') + '</div>';
      }
    });
    // 里程碑：整段从成就页搬过来。可叠加 —— 每类只出下一个未领的档位，领完自动换下一档；
    // 本次会话刚领掉的那一档（achievements() 里已经没有它了）补一行「已领取」，点完能看见结果。
    var ms = msRows();
    var msLive = {};
    ms.forEach(function (x) { msLive[x.id] = 1; });
    var msAll = ms.concat(msRecent.filter(function (x) { return S.ach[x.id] && !msLive[x.id]; }).map(function (x) {
      return { id: x.id, group: x.group, name: x.name, desc: '', icon: MS_ICON[x.group] || 'flag', rar: 'R',
        give: x.give, have: x.need, need: x.need, done: true, claimed: true };
    }));
    if (msAll.length) {
      var msClaim = ms.filter(function (x) { return x.done && !x.claimed; }).length;
      html += secHdHtml('里程碑', 'flag', msClaim ? String(msClaim) : '');
      html += '<p class="gp-hint gp-hint-sub">可叠加的里程碑：每类只显示下一个未领的档位，领完自动换下一档。</p>';
      msAll = (U && U.sortAch) ? U.sortAch(msAll) : msAll;
      for (var mi = 0; mi < msAll.length; mi++) {
        html += (U && U.achRow) ? U.achRow(msAll[mi], { giveText: giveText }) : plainAchRow(msAll[mi]);
      }
    }
    // 星辰商店入口：重复卡折成的星辰在这里换卡包
    html += secHdHtml('星辰商店', 'star', String(S.stardust || 0));
    html += '<div class="gp-row is-done"><div class="gp-row-mid"><b>用星辰换卡包</b><small>重复卡按稀有度折成星辰（' +
      ['R', 'SR', 'SSR', 'UR'].map(function (k) { return k + ' +' + STARDUST[k]; }).join(' · ') + '）</small></div>' +
      '<button class="btn sm main" type="button" data-shop="1">进入</button></div>';
    // 图鉴展示：全局默认（跟随每张卡自己的选择 / 强制像素小人 / 强制立绘）
    html += secHdHtml('图鉴展示', 'image', '');
    html += '<p class="gp-hint gp-hint-sub">图鉴格子里展示哪一层形象。默认<b>跟随每张卡</b>：有像素小人就用像素小人，' +
      '在详情里手动选了立绘的那张卡才用立绘。也可以在这里强制整本图鉴都用像素小人或立绘。</p>';
    html += '<div class="gp-save-btns gp-artmode-btns" role="group" aria-label="图鉴展示">' + BOOK_ART.map(function (a) {
      return '<button class="btn sm' + (S.bookArt === a[0] ? ' main' : '') + '" type="button" data-bookart="' + a[0] + '" aria-pressed="' +
        (S.bookArt === a[0] ? 'true' : 'false') + '">' + esc(a[1]) + '</button>';
    }).join('') + '</div>';
    // 存档导出 / 导入
    html += secHdHtml('存档', 'save', '');
    html += '<div class="gp-save-btns"><button class="btn sm" type="button" data-saveexp="1">导出存档</button>' +
      '<button class="btn sm" type="button" data-saveimp="1">导入存档</button>' +
      '<button class="btn sm" type="button" data-savereset="1">重置存档</button></div>';
    return html;
  }

  // ---------- 星辰商店 / 存档（对话框） ----------
  function shopHtml() {
    var bal = S.stardust || 0;
    return '<div class="gp-shop-bal"><span>当前星辰</span><b>' + bal + '</b></div>' +
      '<div class="gp-shop-grid">' + SHOP.map(function (it) {
        return '<button class="gp-shop-item" type="button" data-buy="' + it.id + '"' + (bal < it.price ? ' disabled' : '') + '>' +
          '<b>' + esc(it.name) + '</b><small>' + esc(it.sub) + '</small><i>' + it.price + ' 星辰</i></button>';
      }).join('') + '</div>' +
      '<p class="gp-shop-note">星辰来自重复卡：R +1 · SR +2 · SSR +5 · UR +20。买来的卡包和抽到的一样计入保底与成就。</p>';
  }
  function buyShop(id) {
    var it = SHOP.filter(function (x) { return x.id === id; })[0];
    var P = w.GamePolish;
    if (!it || !P) return;
    var bal = S.stardust || 0;
    if (bal < it.price) { sfx('tick'); toastFn('星辰不够，再抽几张重复卡'); return; }
    S.stardust = bal - it.price;
    if (it.give.v) {
      var v = VENDORS[(Math.random() * VENDORS.length) | 0];
      S.packs.v[v] = (S.packs.v[v] || 0) + it.give.v;
      toastFn('换到 ' + v + ' 卡包 ×' + it.give.v);
    } else {
      var k = Object.keys(it.give)[0];
      S.packs[k] = (S.packs[k] || 0) + it.give[k];
      toastFn('换到 ' + it.name + ' ×' + it.give[k]);
    }
    save();
    sfx('claim');
    var body = P.dialogOpen() ? document.querySelector('#gpDlg .gp-dlg-body') : null;
    if (body) body.innerHTML = shopHtml();
    rerender();
  }
  /** 复制存档文本：原生桥 → clipboard API → execCommand（必须先 select()）三档依次退。
   *  WebView 里 file:///android_asset 不是 secure context，clipboard API 常常直接抛错；
   *  原生桥 Native.copy 是 void，只能按「没抛错即成功」处理（冒烟垫片下它是个返回 null 的函数）。 */
  function copySaveText() {
    var ta = document.getElementById('gpSaveTa'), msg = document.getElementById('gpSaveMsg');
    if (!ta) return;
    var text = ta.value || '';
    // 点「复制」后对话框会被 game-polish 的 hideDialog 关掉，面板里的提示看不见，所以成功 / 失败都补一条 toast
    var done = function () {
      if (msg) { msg.className = 'gp-save-msg is-ok'; msg.textContent = '已复制到剪贴板'; }
      toastFn('存档文本已复制到剪贴板');
    };
    var fail = function () {
      try { ta.removeAttribute('readonly'); ta.focus(); ta.select(); ta.setSelectionRange(0, ta.value.length); } catch (e) { /* 静默 */ }
      if (msg) { msg.className = 'gp-save-msg is-err'; msg.textContent = '复制失败，请手动全选复制'; }
      toastFn('复制失败，请手动全选复制');
    };
    var exec = function () {
      try {
        ta.removeAttribute('readonly');
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, ta.value.length);
        if (document.execCommand('copy')) { done(); return; }
      } catch (e3) { /* 静默 */ }
      fail();
    };
    try {
      if (w.Native && typeof w.Native.copy === 'function') { w.Native.copy(text); done(); return; }
    } catch (e1) { /* 落到下一档 */ }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, exec);
        return;
      }
    } catch (e2) { /* 落到下一档 */ }
    exec();
  }
  function exportSave() {
    var P = w.GamePolish;
    if (!P || !P.openDialog) return;
    var txt = '';
    try { txt = JSON.stringify(S); } catch (e) { txt = ''; }
    var box = '';
    try { box = btoa(unescape(encodeURIComponent(txt))); } catch (e2) { box = ''; }
    P.openDialog({
      cls: 'save', title: '导出存档',
      html: '<p class="gp-hint gp-hint-sub">复制下面这段文本保存好，换设备时用「导入存档」恢复。含卡包、图鉴、成就、星辰与保底进度。</p>' +
        '<textarea class="gp-save-ta" id="gpSaveTa" readonly spellcheck="false" aria-label="存档文本">' + esc(box) + '</textarea>' +
        '<p class="gp-save-msg" id="gpSaveMsg"></p>',
      ok: '复制', cancel: '关闭',
      onOk: function () { copySaveText(); }
    });
    // openDialog 是同步建 DOM 的（节点返回时已在文档里），文本已经写在 html 里，这里再兜一次
    var ta0 = document.getElementById('gpSaveTa');
    if (ta0 && ta0.value !== box) ta0.value = box;
  }
  /**
   * 存档结构校验：任何一个字段的类型不对都拒绝导入，绝不写盘。
   * 坏存档一旦落盘，render 里的 Object.keys(S.collected) / S.packs.v[vendor] 之类会直接抛错，
   * 整个抽卡页变成「这个页面出错了」，而且抽卡页里没有任何自救入口。
   */
  function saveLooksOk(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
    var i, k;
    var isObj = function (v) { return !!v && typeof v === 'object' && !Array.isArray(v); };
    var isCount = function (v) { return typeof v === 'number' && isFinite(v) && v >= 0 && Math.floor(v) === v; };
    var isNum = function (v) { return typeof v === 'number' && isFinite(v); };
    // packs：必须是对象；basic/sr/ssr/ur 必须是非负整数；v 必须是对象且每个值都是非负整数
    if (!isObj(o.packs)) return false;
    if (!isObj(o.packs.v)) return false;
    var pk = ['basic', 'sr', 'ssr', 'ur'];
    for (i = 0; i < pk.length; i++) { if (!isCount(o.packs[pk[i]])) return false; }
    for (k in o.packs.v) {
      if (!Object.prototype.hasOwnProperty.call(o.packs.v, k)) continue;
      if (!isCount(o.packs.v[k])) return false;
    }
    // 等级 / 经验格：必须是非负整数（level 至少 1），否则 rates() 全变 NaN
    if (!isCount(o.level) || o.level < 1) return false;
    if (!isCount(o.cells)) return false;
    // counts：四档必须齐全且是非负整数（缺键会让 openPack 里的 += 变 NaN）
    if (!isObj(o.counts)) return false;
    for (i = 0; i < RARITY.length; i++) { if (!isCount(o.counts[RARITY[i]])) return false; }
    // 映射型字段：存在就必须是对象（null / 数组 / 字符串都会让 Object.keys 抛错或算错）
    var maps = ['collected', 'skin', 'illOff', 'artIll', 'ach', 'got', 'firstAt', 'opensByDay', 'skinsUsed',
      'memSeen', 'dupe', 'favorites', 'week', 'month', 'pity'];
    for (i = 0; i < maps.length; i++) { if (o[maps[i]] !== undefined && !isObj(o[maps[i]])) return false; }
    // 图鉴展示开关：只有三个合法取值，别的字符串会让 cardThumb 取不到图（artLayer 把它当 'auto' 也行，但不能是数字 / 数组）
    if (o.bookArt !== undefined && o.bookArt !== 'auto' && o.bookArt !== 'px' && o.bookArt !== 'ill') return false;
    // artIll：值必须是 1（0 / null / 'x' 之类会让「用户选了立绘」判断失真）
    if (o.artIll !== undefined) {
      for (k in o.artIll) {
        if (!Object.prototype.hasOwnProperty.call(o.artIll, k)) continue;
        if (o.artIll[k] !== 1) return false;
      }
    }
    // pity 只过 isObj 不够：since / best 不是对象时 pityState() 会对基元赋属性抛 TypeError，整页砖掉
    if (o.pity !== undefined) {
      if (o.pity.since !== undefined && !isObj(o.pity.since)) return false;
      if (o.pity.best !== undefined && !isObj(o.pity.best)) return false;
    }
    // week / month：k 必须是字符串、n 必须是非负整数，否则 rewardRows() 出 NaN、周奖励永久不可领
    if (o.week !== undefined && (typeof o.week.k !== 'string' || !isCount(o.week.n))) return false;
    if (o.month !== undefined && (typeof o.month.k !== 'string' || !isCount(o.month.n))) return false;
    // firstAt：值必须是非负整数毫秒时间戳且能落到合法日期上，否则详情页显示「NaN-NaN-NaN」
    if (o.firstAt !== undefined) {
      for (k in o.firstAt) {
        if (!Object.prototype.hasOwnProperty.call(o.firstAt, k)) continue;
        if (!isCount(o.firstAt[k]) || isNaN(new Date(o.firstAt[k]).getTime())) return false;
      }
    }
    // dupe：值必须是非负整数（否则详情页 dup + 1 变成字符串拼接）
    if (o.dupe !== undefined) {
      for (k in o.dupe) {
        if (!Object.prototype.hasOwnProperty.call(o.dupe, k)) continue;
        if (!isCount(o.dupe[k])) return false;
      }
    }
    // opensByDay：键必须是 YYYY-MM-DD，值必须是非负整数
    if (o.opensByDay !== undefined) {
      for (k in o.opensByDay) {
        if (!Object.prototype.hasOwnProperty.call(o.opensByDay, k)) continue;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !isCount(o.opensByDay[k])) return false;
      }
    }
    // 数组型字段
    if (o.days !== undefined && !Array.isArray(o.days)) return false;
    if (o.days !== undefined) {
      for (i = 0; i < o.days.length; i++) { if (typeof o.days[i] !== 'string') return false; }
    }
    // 数值型字段：存在就必须是有限数字
    var nums = ['drawn', 'opens', 'lvGift', 'timeAcc', 'timePending', 'notified', 'notifiedAsk',
      'quietTold', 'starter', 'stardust', 'tenMode'];
    for (i = 0; i < nums.length; i++) { if (o[nums[i]] !== undefined && !isNum(o[nums[i]])) return false; }
    return true;
  }
  /** 导入被拒：onOk 里拦不住 game-polish 的 hideDialog（点「导入」对话框一定会关），
   *  所以错误提示同时走 toast，另外隔一拍把对话框原样重开，文本留着、错误挂在面板里。 */
  function importRejected(raw, text) {
    var msg = document.getElementById('gpSaveMsg');
    if (msg) { msg.className = 'gp-save-msg is-err'; msg.textContent = text; }
    toastFn(text);
    setTimeout(function () { importSave(raw, text); }, 240);
  }
  function importSave(seedRaw, seedErr) {
    var P = w.GamePolish;
    if (!P || !P.openDialog) return;
    P.openDialog({
      cls: 'save', title: '导入存档',
      html: '<p class="gp-hint gp-hint-sub">粘贴导出时得到的文本。会覆盖当前存档，导入后立即生效。</p>' +
        '<textarea class="gp-save-ta" id="gpSaveTa" spellcheck="false" aria-label="粘贴存档文本"></textarea>' +
        '<p class="gp-save-msg' + (seedErr ? ' is-err' : '') + '" id="gpSaveMsg">' + (seedErr ? esc(seedErr) : '') + '</p>',
      ok: '导入', cancel: '取消',
      onOk: function () {
        var ta = document.getElementById('gpSaveTa');
        var raw = ta ? ta.value.trim() : '', obj = null;
        if (!raw) { importRejected(raw, '先粘贴存档文本'); return; }
        try { obj = JSON.parse(raw); } catch (e) {
          try { obj = JSON.parse(decodeURIComponent(escape(atob(raw)))); } catch (e2) { obj = null; }
        }
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
          importRejected(raw, '存档文本看不懂，检查一下是否复制完整');
          return;
        }
        if (!saveLooksOk(obj)) {
          importRejected(raw, '存档内容不完整或已损坏，已拒绝导入，当前存档没有改动');
          return;
        }
        var f = fresh();
        Object.keys(f).forEach(function (k) { if (obj[k] === undefined) obj[k] = f[k]; });
        obj.packs = Object.assign({}, f.packs, obj.packs || {});
        obj.packs.v = obj.packs.v || {};
        obj.counts = Object.assign({}, f.counts, obj.counts || {});
        C.store.set(STORE, obj);
        // 重新载入内存里的存档（S 是模块级引用，逐字段覆盖而不是重新赋值）
        var cur2 = C.store.get(STORE, null) || obj;
        Object.keys(S).forEach(function (k) { delete S[k]; });
        Object.keys(cur2).forEach(function (k) { S[k] = cur2[k]; });
        dropMemApi();
        pol('reset');
        rerender();
        sfx('levelParty');
        toastFn('存档已导入');
      }
    });
    if (seedRaw) { var ta0 = document.getElementById('gpSaveTa'); if (ta0) ta0.value = seedRaw; }
  }
  /** 重置抽卡存档：只删 game.json 这一份，settings.json 和密钥一个字都不碰 */
  function resetSave() {
    var P = w.GamePolish;
    if (!P || !P.openDialog) return;
    P.openDialog({
      cls: 'save', title: '重置存档',
      html: '<p class="gp-hint gp-hint-sub">卡包、图鉴、成就、星辰、保底进度会全部清空，回到刚安装时的状态。' +
        '<b>设置和密钥不受影响</b>，只删掉 game.json 这一份抽卡存档。</p>' +
        '<p class="gp-save-msg" id="gpSaveMsg"></p>',
      ok: '确认重置', cancel: '取消',
      onOk: function () {
        try { C.store.del(STORE); } catch (e) { /* 静默 */ }
        // 内存里的状态一起换掉：逐字段覆盖（外部拿到的 S 引用不会失效）
        var f = fresh();
        Object.keys(S).forEach(function (k) { delete S[k]; });
        Object.keys(f).forEach(function (k) { S[k] = f[k]; });
        dropMemApi();
        clearOpenTimers();
        clearFxDom();   // 升级横幅 / 经验条定时器 / 升级弹窗延迟：重置存档一并清光
        closeDetail();
        closeOverlay();
        stopGest(); stopReel(null); resetTear();
        busy = false; pendingFx = null; achGroup = null; standalone = false;
        cur = { type: 'basic', vendor: null };
        pol('reset');
        rerender();
        toastFn('抽卡存档已重置');
      }
    });
  }
  function openShop() {
    var P = w.GamePolish;
    if (!P || !P.openDialog) return;
    P.openDialog({ cls: 'shop', title: '星辰商店', html: shopHtml(), ok: '完成' });
  }

  // 封条逐节撕开：起撕的一侧撕完整条，进度按节累加，松手不复原（撕到哪停到哪，下次接着撕）
  function applyTear(pack) {
    if (!pack) return;
    var pct = (tear.n / TEAR_STEPS * 100).toFixed(2);
    // 撕开条与卷角是 .gp-pack 的直接子元素，进度变量必须挂在 .gp-pack 上才能被继承
    pack.style.setProperty('--pl', tear.side === 'l' ? pct : '0');
    pack.style.setProperty('--pr', tear.side === 'r' ? pct : '0');
    var cl = pack.querySelector('.gp-curl.c-l'), cr = pack.querySelector('.gp-curl.c-r');
    if (cl) cl.classList.toggle('on', tear.side === 'l' && tear.n > 0 && tear.n < TEAR_STEPS);
    if (cr) cr.classList.toggle('on', tear.side === 'r' && tear.n > 0 && tear.n < TEAR_STEPS);
  }
  function resetTear() { tear = { side: '', n: 0, pl: 0 }; }
  function tearFull() { return tear.n >= TEAR_STEPS; }
  // 拖过 px 像素：攒够一节（step）才真正撕掉一节，余数留到下次拖动；起撕后只能朝同一头撕
  function advanceTear(side, px, step) {
    if (!tear.side) tear.side = side;
    if (side !== tear.side) return;
    tear.pl += px;
    while (tear.pl >= step && tear.n < TEAR_STEPS) { tear.n += 1; tear.pl -= step; }
    if (tear.n >= TEAR_STEPS) tear.pl = 0;
  }

  // ---------- 没撕到位就回弹：松手后封条平滑卷回初始状态，不留半拉口子卡手 ----------
  var REEL_MS = 260, REEL_HOLD_MS = 900, reeling = false, reelT = 0, reelRaf = 0;
  // 自动撕完：110ms 走完剩下那一成（实测 rAF 量化后落在 125~145ms，手感上「唰」一下就走完）；
  // finishing 期间任何 pointer 事件都不许再动进度
  var AUTO_FINISH_MS = 110, finishing = false, finRaf = 0;
  var EDGE_GUARD = 28;   // 屏幕左右边缘这段宽度留给系统侧滑返回手势，不响应撕纸
  function setTearPct(pack, pct, side) {
    pack.style.setProperty('--pl', side === 'l' ? pct.toFixed(2) : '0');
    pack.style.setProperty('--pr', side === 'r' ? pct.toFixed(2) : '0');
  }
  /** 立刻掐掉回弹（待触发的定时器 + 正在跑的逐帧动画），不留尾巴去覆盖之后新撕的进度 */
  function stopReel(pack) {
    clearTimeout(reelT); reelT = 0;
    if (reelRaf) { cancelAnimationFrame(reelRaf); reelRaf = 0; }
    if (finRaf) { cancelAnimationFrame(finRaf); finRaf = 0; }
    reeling = false; finishing = false;
    if (pack) { pack.classList.remove('reeling'); pack.classList.remove('finishing'); }
    tearSnd('tearStop');
  }
  function reelTear(pack) {
    stopReel(pack);
    if (!pack || tear.n <= 0 || tearFull()) return;
    var side = tear.side, from = tear.n / TEAR_STEPS * 100, t0 = Date.now();
    reeling = true;
    pack.classList.add('reeling');
    (function step() {
      var k = Math.min(1, (Date.now() - t0) / REEL_MS);
      var e = 1 - Math.pow(1 - k, 3);            // easeOutCubic
      setTearPct(pack, from * (1 - e), side);
      if (k < 1) { reelRaf = requestAnimationFrame(step); return; }
      reelRaf = 0;
      resetTear();
      applyTear(pack);
      pack.classList.remove('reeling');
      reeling = false;
    })();
  }
  /** 延迟回弹（轻点撕一节后给一点连点的窗口；拖到一半松手则几乎立刻回弹） */
  function scheduleReel(pack, delay) {
    clearTimeout(reelT);
    if (tear.n <= 0 || tearFull()) return;
    reelT = setTimeout(function () { reelT = 0; reelTear(pack); }, delay);
  }
  /** 撕到 90% 后自动撕完剩下那一成：只写 --pl/--pr，不调 applyTear()，卷角和纸屑特效一路响到最后 */
  function finishTear(pack) {
    if (!pack || finishing || tearFull()) return;
    stopReel(pack);            // 先掐掉待触发的延迟回弹和正在跑的逐帧动画，别让它们盖掉收尾
    finishing = true;
    pack.classList.add('finishing');
    var side = tear.side || 'l', from = tear.n / TEAR_STEPS * 100, t0 = Date.now();
    (function step() {
      var k = Math.min(1, (Date.now() - t0) / AUTO_FINISH_MS);
      var e = 1 - Math.pow(1 - k, 3);            // easeOutCubic
      setTearPct(pack, from + (100 - from) * e, side);
      if (k < 1) { finRaf = requestAnimationFrame(step); return; }
      finRaf = 0;
      finishing = false;
      pack.classList.remove('finishing');
      tear.n = TEAR_STEPS; tear.pl = 0;
      applyTear(pack);
      tearDone(pack);
    })();
  }
  function tearDone(pack) {
    if (!pack || pack.getAttribute('data-done')) return;
    stopReel(pack);
    tearSnd('tearSet', 1);
    tearSnd('tearStop');
    // 自动撕完那 110ms：持续音已被 finishTear 首行的 stopReel 掐掉，上面的 tearSet / tearStop 又都是 no-op，
    // 补一声一次性撕纸声收尾（走现有 sfx 通道，不新增音频资源；不改任何时序）
    sfx('tear', packTier(cur.type, cur.vendor));
    pack.setAttribute('data-done', '1');
    pack.classList.add('torn');
    // 160ms 收尾延迟：句柄存模块级（换包 / 离开 / 关演出层时掐掉）；到点还要再确认一次
    // 节点还在文档里、且当前卡包没被换掉，否则演出会落在 detached 节点上。
    var key = cur.type + '|' + (cur.vendor || '');
    clearTimeout(tearOpenT);
    tearOpenT = setTimeout(function () {
      tearOpenT = 0;
      if (!pack || !document.body.contains(pack)) return;
      if (pack !== $('#gpPack')) return;
      if ((cur.type + '|' + (cur.vendor || '')) !== key) return;
      if (pack.getAttribute('data-done') !== '1') return;
      openCurrent(pack);
    }, 160);
  }
  function openCurrent(pack) {
    if (busy) return;
    doOpen(cur.type, cur.vendor, pack);
  }
  // 架子点击只切换主卡包，不开包；换包时封条复原
  function switchPack(key, vendor) {
    var nx = key === 'v' ? { type: 'basic', vendor: vendor || null } : { type: key, vendor: null };
    if (nx.type === cur.type && nx.vendor === cur.vendor) return;
    cur = nx;
    stopGest();
    stopReel(null);
    clearOpenTimers();   // 换包：还没到点的开包延迟全部作废，别让旧包的开包演出打到新节点上
    finishing = false;
    resetTear();
    // 架子是横向滚动的：重建 DOM 会把 scrollLeft 打回 0，划到后面点一下就被甩回最前面。
    // 先记住当前滚动位置，重建完（fitPack / watchStage 已在 viewGame 里跑完）同一帧内写回。
    var shelf0 = page.querySelector('.gp-shelf');
    var keepLeft = shelf0 ? shelf0.scrollLeft : 0;
    packSwap = true;            // 这次重建是「换包」：不重播整页入场动画，主卡包走切换过渡
    var prevNoAnim = !!w.__noPageAnim;
    w.__noPageAnim = true;
    try { rerender(); } finally { w.__noPageAnim = prevNoAnim; }
    var shelf1 = page.querySelector('.gp-shelf');
    if (shelf1 && keepLeft > 0) shelf1.scrollLeft = keepLeft;
    // 选中的那一格平滑滚进可视区（inline:nearest 只在真的被裁掉时才滚，绝不会把架子重置到最前）
    var onSp = page.querySelector('.gp-shelf .gp-sp.on');
    if (onSp && onSp.scrollIntoView) {
      try { onSp.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' }); } catch (err) {}
    }
    suppressPageAnim();
  }
  /** 换包不该重播整页入场动画。app.js 的 playPageAnim() 认 window.__noPageAnim 时会直接跳过；
   *  它还没接上时这里兜底：把 #page 上残留的 pg-fade / pg-in-l / pg-in-r 摘掉，并掐掉 app.js 那个 320ms 复位定时器 */
  function suppressPageAnim() {
    if (!page || !page.className) return;
    if (!/(^|\s)pg-(fade|in-l|in-r)(\s|$)/.test(page.className)) return;
    clearTimeout(page._animT); page._animUntil = 0;
    page.className = page.className.replace(/(^|\s)pg-(?:fade|in-l|in-r)(?=\s|$)/g, ' ').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
  }
  // 手势状态放模块级：后台数据到达会整页重建 #page，#gpPack 节点会被换掉。
  // 状态留在模块里，新节点 bindPack 后能接着同一次拖动继续撕，进度不丢、手感不断。
  var gest = { down: false, mode: '', sx: 0, sy: 0, lx: 0, moved: 0, t0: 0, raf: 0, step: 20, id: -1 };
  var GEST_STALE_MS = 20000;   // 超过这么久还没松手的手势视为陈旧，丢弃，别让一次误触卡住后续拖动
  function livePack(fallback) { return $('#gpPack') || fallback; }
  function stopGest() {
    gest.down = false;
    gest.id = -1;
    if (gest.raf) { cancelAnimationFrame(gest.raf); gest.raf = 0; }
    // 抓握期间冻结浮动（game-polish5.css §2）：所有收尾路径都走 stopGest，一处覆盖全部。
    var gp = $('#gpPack');
    if (gp) gp.classList.remove('gripped');
  }
  // 卡包立体建模：袋身后面叠几层真实厚度的侧壁（translateZ），配合整体的 rotateX / rotateY 就是一件立着的实物。
  // 节点在 bindPack 里补，packPage() 的首屏骨架一个字都不动。
  // 【v1.1.7 合成层预算】8 -> 3：每层 slab 在 .gp-pack 的 preserve-3d 里都是一张独立合成层，
  // 8 层在真机上直接把光栅预算吃掉。层数降到 3 后由 game-polish3.css 把每层的 -Z 步长
  // 从 1.7px 放大到 4.5px，总厚度（13.5px）不变，侧壁外观一致。
  var PK_SLABS = 3;
  function addPackSlabs(pack) {
    if (!pack || pack.querySelector('.gp-pk-slab')) return;
    var frag = document.createDocumentFragment();
    for (var i = PK_SLABS; i >= 1; i--) {
      var el = document.createElement('i');
      el.className = 'gp-pk-slab' + (i === PK_SLABS ? ' last' : (i % 2 ? ' a' : ' b'));
      el.style.setProperty('--d', i);
      frag.appendChild(el);
    }
    pack.insertBefore(frag, pack.firstChild);
  }
  /** 封条上的拖拽引导圆点（尾巴走空闲的 .gp-strip::before，行程由 --pk-w 决定） */
  function addHintDot(pack) {
    var st = pack.querySelector('.gp-strip');
    if (!st || st.querySelector('.gp-hint-dot')) return;
    var d = document.createElement('i');
    d.className = 'gp-hint-dot';
    d.setAttribute('aria-hidden', 'true');
    st.appendChild(d);
  }
  /** 袋口光带（参考站 .mouth）：撕封条时跟着 --pl / --pr 亮起来，撕满 / 开包退场收掉。
   *  纯装饰节点，position:absolute，不参与 .gp-stage 的高度计算。 */
  function addMouth(pack) {
    if (!pack || pack.querySelector('.gp-mouth')) return;
    var m = document.createElement('i');
    m.className = 'gp-mouth';
    m.setAttribute('aria-hidden', 'true');
    pack.appendChild(m);
  }
  // 抖动一律写 CSS 变量（--pk-hx / --pk-hr），由袋身 / 封条两层各自 translate + rotate。
  // 外层 .gp-pack 的浮动 + 三维姿态动画必须一直挂着（手势期间只 animation-play-state:paused），
  // 直接写 inline transform 会被动画盖掉，手势一结束又会跳回原版平面 —— 那就是「单点抽搐」的根因。
  function clearShake(pk) {
    if (!pk) return;
    pk.style.removeProperty('--pk-hx');
    pk.style.removeProperty('--pk-hr');
  }
  var nudgeRaf = 0;
  /** 轻点袋身：原地晃一下做提示（走 CSS 变量，不换动画，不会跳回平面姿态） */
  function nudgeShake() {
    if (nudgeRaf) { cancelAnimationFrame(nudgeRaf); nudgeRaf = 0; }
    var t0 = Date.now(), DUR = 340;
    (function step() {
      nudgeRaf = 0;
      var pk = $('#gpPack');
      if (!pk) return;
      var k = Math.min(1, (Date.now() - t0) / DUR);
      var a = (1 - k) * 2.4;
      pk.style.setProperty('--pk-hr', (Math.sin(k * Math.PI * 3) * a).toFixed(2) + 'deg');
      if (k < 1) { nudgeRaf = requestAnimationFrame(step); return; }
      pk.style.removeProperty('--pk-hr');
    })();
  }
  /** 长按蓄力：每帧抖动 + 写 --charge，蓄满直接开袋 */
  function holdFrame() {
    gest.raf = 0;
    if (!gest.down || gest.mode !== 'hold') return;
    var pk = $('#gpPack');
    if (!pk) { gest.down = false; return; }
    var now = Date.now(), held = now - gest.t0, amp = Math.min(1, held / HOLD_MS);
    var rot = Math.sin(now / 42) * amp * 5, tx = Math.sin(now / 66) * amp * 4;
    pk.style.setProperty('--pk-hx', tx.toFixed(2) + 'px');
    pk.style.setProperty('--pk-hr', rot.toFixed(2) + 'deg');
    pk.style.setProperty('--charge', amp.toFixed(3));
    if (held >= HOLD_MS) {
      stopGest();
      clearShake(pk); pk.style.setProperty('--charge', '0');
      var left = packCount(cur.type, cur.vendor);
      if (left >= 2) openBurst(pk, Math.min(10, left));
      else openCurrent(pk);
      return;
    }
    gest.raf = requestAnimationFrame(holdFrame);
  }
  function bindPack() {
    var pack = $('#gpPack');
    if (!pack || pack.classList.contains('off')) return;
    addPackSlabs(pack);
    addHintDot(pack);
    addMouth(pack);
    applyTear(pack);
    pack.addEventListener('pointerdown', function (e) {
      // 只认主指针的左键 / 触摸：第二根手指、右键、触控笔侧键一律不响应
      // （原来不校验，多指同时按会把 gest.sx / lx 来回改写，撕到一半直接跳到另一头）
      if (!e.isPrimary || e.button !== 0) return;
      if (busy || reeling || finishing || pack.getAttribute('data-done')) return;
      // 全面屏侧滑返回手势保护：贴屏幕左右边缘 28px 的按下交给系统，不当成撕纸
      var vw = window.innerWidth || 360;
      if (e.clientX < EDGE_GUARD || e.clientX > vw - EDGE_GUARD) return;
      if (packCount(cur.type, cur.vendor) <= 0) { toastFn('这个卡包用完了，先切换卡包'); return; }
      // 起手前只掐掉「待触发的延迟回弹」定时器：进度必须留着，连点才能一节一节接着撕满。
      // （回弹动画真正在跑时上面 reeling 门禁已经挡住了，走不到这里。）
      stopReel(pack);
      stopGest();
      var pkNow = livePack(pack);
      if (pkNow) pkNow.classList.add('has-interacted');   // 引导只出现一次，交互过就永久收起
      if (pkNow) pkNow.classList.add('gripped');          // 手指按在包上就别再漂了（stopGest 统一摘）
      gest.down = true; gest.id = e.pointerId; gest.sx = gest.lx = e.clientX; gest.sy = e.clientY; gest.moved = 0; gest.t0 = Date.now();
      gest.step = Math.max(8, pack.getBoundingClientRect().width / TEAR_STEPS);
      gest.mode = e.target.closest && e.target.closest('.gp-strip') ? 'tear' : 'hold';
      if (pack.setPointerCapture) { try { pack.setPointerCapture(e.pointerId); } catch (err) {} }
      if (gest.mode === 'hold') { stageHold(true); pack.classList.add('holding'); gest.raf = requestAnimationFrame(holdFrame); vib(8); sfx('charge', packTier(cur.type, cur.vendor)); }
      else { tearSnd('tearStart', packTier(cur.type, cur.vendor)); tearSnd('tearSet', tear.n / TEAR_STEPS); }
    });
    pack.addEventListener('pointermove', function (e) {
      if (!gest.down || e.pointerId !== gest.id) return;
      if (Date.now() - gest.t0 > GEST_STALE_MS) { stopGest(); tearSnd('tearStop'); return; }
      var adx = Math.abs(e.clientX - gest.sx), ady = Math.abs(e.clientY - gest.sy);
      gest.moved = Math.max(gest.moved, adx);
      // 任何起点落在卡包身上的左右划都算「划开袋口」：长按蓄力中一旦出现横向位移就切成撕封条
      if (gest.mode === 'hold') {
        if (adx < 9) return;
        if (adx <= ady * 1.25) return;                 // 纵向为主 → 仍然是长按蓄力
        if (gest.raf) { cancelAnimationFrame(gest.raf); gest.raf = 0; }
        gest.mode = 'tear';
        var pk0 = livePack(pack);
        pk0.classList.remove('holding');
        stageHold(false);
        clearShake(pk0);
        gest.lx = e.clientX;
        tearSnd('tearStart', packTier(cur.type, cur.vendor));
        tearSnd('tearSet', tear.n / TEAR_STEPS);
        return;
      }
      var dx = e.clientX - gest.lx;
      gest.lx = e.clientX;
      if (!dx) return;
      var pk = livePack(pack);
      advanceTear(dx > 0 ? 'l' : 'r', Math.abs(dx), gest.step);
      applyTear(pk);
      tearSnd('tearSet', tear.n / TEAR_STEPS);
      if (tearFull()) { stopGest(); tearDone(pk); return; }
      // 撕到 90%：不用等松手，直接把剩下那一成带走
      if (!finishing && tear.n >= AUTO_FINISH_STEPS) { stopGest(); finishTear(pk); return; }
    });
    function release(e) {
      if (!gest.down) return;
      if (e && e.pointerId !== undefined && e.pointerId !== gest.id) return;   // 别的指针松手不算这次手势结束
      var pk = livePack(pack), mode = gest.mode, sx = gest.sx, step = gest.step, moved = gest.moved;
      var held = Date.now() - gest.t0;
      stopGest();
      stageHold(false);
      pk.classList.remove('holding');
      clearShake(pk); pk.style.setProperty('--charge', '0');
      if (mode === 'tear') {
        // 轻点封条：点哪一侧就撕掉一节，不直接开袋；连点能连着撕
        if (moved < 8 && held < TAP_MS) {
          var rect = pk.getBoundingClientRect();
          advanceTear(sx < rect.left + rect.width / 2 ? 'l' : 'r', step, step);
          applyTear(pk);
          tearSnd('tearSet', tear.n / TEAR_STEPS);
          if (tearFull()) { tearDone(pk); return; }
          if (!finishing && tear.n >= AUTO_FINISH_STEPS) { finishTear(pk); return; }   // 第 9 节命中自动撕完，不再等第 10 次
          scheduleReel(pk, REEL_HOLD_MS);   // 留一段连点窗口，超时没撕满就卷回去
          return;
        }
        // 拖到一半松手：没撕满就回弹，不留半拉口子卡手；已经过 90% 的直接撕完
        if (!finishing && tear.n >= AUTO_FINISH_STEPS) { finishTear(pk); return; }
        if (!tearFull()) reelTear(pk);
        return;
      }
      // 轻点袋身只晃一下做提示，开袋要撕满或按住蓄满
      if (moved < 8 && held < TAP_MS) { nudgeShake(); sfx('tick'); }
      tearSnd('tearStop');
    }
    pack.addEventListener('pointerup', release);
    pack.addEventListener('pointercancel', release);
    // 手指滑出屏幕 / 被系统手势抢走时没有 pointerup：同样按「松手没撕满」处理，进度卷回去。
    // 但节点若已被整页重建换掉，就不能卷：进度留在模块状态里，交给新节点接着撕。
    pack.addEventListener('lostpointercapture', function () {
      if (!document.body.contains(pack)) return;
      if (!finishing && gest.down && gest.mode === 'tear' && !tearFull()) { stopGest(); tearSnd('tearStop'); clearShake(livePack(pack)); reelTear(livePack(pack)); }
    });
  }

  // 卡包按可用高度自适应宽度（卡包比例 216:284），且不超过视口宽度的 8 成
  // 抽卡页（.gp-packview）里舞台是 flex:1，高度由 HUD / 概览条 / 提示条 / 架子挤出来，
  // 所以卡包要在舞台里上下各留一点呼吸（PACK_GAP），袋底到「撕开顶部封条」提示条之间才稳定在 8~14px。
  var fitBound = false, fitRO = null, PACK_GAP = 16;
  function fitPack() {
    var stage = page.querySelector('.gp-stage'), pack = page.querySelector('.gp-pack');
    if (!stage || !pack) return;
    var pv = page.querySelector('.gp-packview');
    var h = stage.clientHeight - (pv ? PACK_GAP : 0);
    var w = Math.min(330, window.innerWidth * 0.8, h * 216 / 284);
    if (w < 120) w = 120;
    // 引导圆点的行程跟着卡包宽度走：必须写在下面的早退之前，宽度没变时也要更新
    pack.style.setProperty('--pk-w', w.toFixed(1) + 'px');
    // 宽度不变就不重写 inline style：独立页里舞台高度跟着卡包走，反复写会来回抖
    var cur = parseFloat(pack.style.width) || 0;
    if (Math.abs(cur - w) < 0.5) return;
    pack.style.width = w.toFixed(1) + 'px';
  }
  /** 舞台高度一变（HUD 高度变化 / 概率条展开收起 / 字号变化 / 转屏）就重算卡包宽度 */
  function watchStage() {
    if (typeof ResizeObserver !== 'function') return;
    if (!fitRO) fitRO = new ResizeObserver(function () { fitPack(); });
    fitRO.disconnect();
    var stage = page.querySelector('.gp-packview .gp-stage');
    if (stage) fitRO.observe(stage);
  }

  var enteredSeg = {};
  function viewGame() {
    // 不只是换包会走到这里：app.js 的 C.on('data') 一收到后台数据（arena-live 合并完成、
    // aa / aa_t2i / aa_t2v 刷新）就整页 render()，而 page.innerHTML 一换，
    // 页面纵向滚动和卡架的横向滚动都会被浏览器打回 0 —— 划到后面的卡包会被甩回最前面。
    // 所以在重建前把两个滚动位置记住，重建完立刻写回；换段/下钻的调用方随后会自己置 0。
    var keepTop = page.scrollTop || 0;
    var shelf0 = page.querySelector('.gp-shelf');
    var keepLeft = shelf0 ? shelf0.scrollLeft : 0;
    var body = seg === 'pack' ? packPage() : seg === 'book' ? bookPage() : seg === 'ach' ? achPage() : rewardPage();
    var packView = seg === 'pack' && !standalone;
    // 进场动画（view-in / tile-in）每个 seg 只播一次：viewGame 会被后台数据到达反复触发，
    // 每次重建都重播的话图鉴格子会一直闪。参考站用 .home-entered 同样的办法防重播。
    var seen = !!enteredSeg[seg];
    page.innerHTML = '<div class="pad gp' + (packView ? ' gp-packview' : '') + (seen ? ' gp-entered' : '') + '">' + (standalone ? '' : segHtml()) + body + '</div>';
    enteredSeg[seg] = true;
    page.onclick = onClick;
    if (keepTop > 0) page.scrollTop = keepTop;
    var shelf1 = page.querySelector('.gp-shelf');
    if (shelf1 && keepLeft > 0) shelf1.scrollLeft = keepLeft;
    // 渐隐跟着实际可滚状态走：节点每次重建都换新，监听不会重复挂
    if (shelf1) shelf1.addEventListener('scroll', shelfEdges, { passive: true });
    shelfEdges();
    markFirstClaim();
    if (seg === 'pack') {
      bindPack();
      fitPack();
      watchStage();
      if (!fitBound) { fitBound = true; window.addEventListener('resize', fitPack); }
      // 换包：主卡包走一条 200ms 的入场过渡（只动 transform / opacity），不再整页淡入
      if (packSwap) {
        packSwap = false;
        var sp = $('#gpPack');
        if (sp) sp.classList.add('gp-pack-swap');
      }
      quietTip();
      if (pendingFx) {
        var fx = pendingFx; pendingFx = null;
        fxLater(function () {
          var g = document.querySelector('.gp-float'); if (g) g.remove();
          var b = document.getElementById('gpBar'); if (b) b.classList.remove('pulse', 'up');
        }, 1400);
        // 经验条闪光 + 逐格点亮（纯 CSS 动画钩子）
        var bar = document.getElementById('gpBar');
        if (bar) {
          bar.classList.add('up');
          var cells = bar.querySelectorAll('i');
          for (var ci = 0; ci < cells.length; ci++) {
            (function (el, idx) { fxLater(function () { el.classList.add('on'); }, 60 + idx * 45); })(cells[ci], ci);
          }
          if (fx.sd) { sfx('cell'); toastFn('重复卡折算 +' + fx.sd + ' 星辰'); }
        }
        if (fx.ups && fx.ups.length) fxLater(function () { showLevelUp(fx.ups[fx.ups.length - 1]); }, 120);
      }
    }
    tickUi();
  }
  function onClick(e) {
    var t = e.target;
    if (t.closest('[data-tycoon]')) { sfx('nav'); if (w.Tycoon && w.Tycoon.open) w.Tycoon.open(); return; }
    var sg = t.closest('[data-seg]'); if (sg) { sfx('nav'); setSeg(sg.getAttribute('data-seg')); rerender(); page.scrollTop = 0; return; }
    // 图鉴筛选：只重绘本段，保留滚动位置
    var bf = t.closest('[data-bf]');
    if (bf) {
      var nf = bf.getAttribute('data-bf');
      if (nf !== bookFilter) { bookFilter = nf; sfx('nav'); }
      var keepB = page.scrollTop;
      rerender();
      page.scrollTop = keepB;
      return;
    }
    // 音效开关
    var sd = t.closest('[data-snd]');
    if (sd) {
      var on = !soundOn();
      try { if (w.GameSound && w.GameSound.setEnabled) w.GameSound.setEnabled(on); } catch (e2) { /* 静默 */ }
      sd.setAttribute('aria-pressed', on ? 'true' : 'false');
      sfx('nav');
      return;
    }
    // 星辰商店 / 存档
    if (t.closest('[data-shop]')) { sfx('sheet'); openShop(); return; }
    // 图鉴展示全局开关：只改 S.bookArt 一格，图鉴页下次重建就生效
    var ba = t.closest('[data-bookart]');
    if (ba) {
      var bam = ba.getAttribute('data-bookart');
      if (bam === 'auto' || bam === 'px' || bam === 'ill') { S.bookArt = bam; save(); sfx('nav'); }
      rerender();
      return;
    }
    if (t.closest('[data-saveexp]')) { sfx('sheet'); exportSave(); return; }
    if (t.closest('[data-saveimp]')) { sfx('sheet'); importSave(); return; }
    if (t.closest('[data-savereset]')) { sfx('sheet'); resetSave(); return; }
    var pm = t.closest('[data-poolmore]');
    if (pm) {
      var pid = pm.getAttribute('data-poolmore');
      poolOpen[pid] = !poolOpen[pid];
      var keep = page.scrollTop;
      rerender();
      page.scrollTop = keep;
      return;
    }
    var gm = t.closest('[data-gskmore]');
    if (gm) {
      var gk = gm.getAttribute('data-gskmore');
      gskOpen[gk] = !gskOpen[gk];
      var keepG = page.scrollTop;
      rerender();
      page.scrollTop = keepG;
      return;
    }
    var gt = t.closest('[data-gsk]');
    if (gt) {
      var gc = w.GAME_SKILL && w.GAME_SKILL.get ? w.GAME_SKILL.get(gt.getAttribute('data-gsk')) : null;
      if (gc) openSkillDetail(gc);
      return;
    }
    var bk = t.closest('[data-book]');
    if (bk) {
      var m = catalog().list.filter(function (x) { return x.key === bk.getAttribute('data-book'); })[0];
      if (m) openDetail(m);
      return;
    }
    var sh = t.closest('[data-shelf]');
    if (sh) { sfx('nav'); switchPack(sh.getAttribute('data-shelf'), sh.getAttribute('data-vendor')); return; }
    var od = t.closest('[data-odds]');
    if (od) {
      var ob = document.getElementById('gpOdds');
      if (ob) {
        oddsOpen = !!ob.hidden;  // 以 DOM 为准翻转（当前收起 → 点一下展开），再写回模块级：rerender 之后 packPage() 按它渲染
        ob.hidden = !oddsOpen;
        od.setAttribute('aria-expanded', oddsOpen ? 'true' : 'false');
      }
      sfx('nav');
      fitPack();   // 概率条展开/收起会改变舞台高度，卡包要跟着重算
      return;
    }
    if (t.closest('[data-lvgift]')) { sfx('claim'); claimLvGift(); return; }
    var ag = t.closest('[data-achg]');
    if (ag) { achGroup = ag.getAttribute('data-achg'); rerender(); page.scrollTop = 0; return; }
    if (t.closest('[data-achback]')) { achGroup = null; rerender(); page.scrollTop = 0; return; }
    var ac = t.closest('[data-ach]'); if (ac) { sfx('claim'); claimAch(ac.getAttribute('data-ach')); return; }
    var mc = t.closest('[data-mem]'); if (mc) { sfx('claim'); claimMem(mc.getAttribute('data-mem')); return; }
    var rw = t.closest('[data-rw]'); if (rw) { sfx('claim'); claimReward(rw.getAttribute('data-rw')); return; }
    if (t.closest('[data-timeclaim]')) { sfx('claim'); claimTime(); return; }
  }

  // Esc：详情层 / 开包演出层逐层关（#gpDlg 自己的 Esc 由 game-polish.js 管，这里不抢）
  function onEscKey(e) {
    var k = (e && e.key) || '';
    if (k !== 'Escape' && k !== 'Esc' && !(e && e.keyCode === 27)) return;
    try { if (w.GamePolish && w.GamePolish.dialogOpen && w.GamePolish.dialogOpen()) return; } catch (err) { /* 静默 */ }
    if (document.getElementById('gpDetail')) { closeDetail(); return; }
    var ov = document.getElementById('gpOv');
    if (!ov) return;
    var res = ov._res || null;
    closeOverlay(); busy = false;
    if (res) afterOpen(res); else rerender();
  }
  try { document.addEventListener('keydown', onEscKey); } catch (e4) { /* 静默 */ }

  // 后退键：先关开包演出；成就下钻先退回类型列表；图鉴独立入口（从「我的」进）返回回「我的」
  function handleBack() {
    if (document.getElementById('gpDetail')) { closeDetail(); return true; }
    var ovBack = document.getElementById('gpOv');
    if (ovBack) {
      // 返回键收下：存档在 openPack 里早就落盘了，但演出（升级弹窗 / 经验条逐格点亮 / 星辰 toast）
      // 挂在 afterOpen 上，不走一遍就全丢 —— 这里补上，和点「收下」走同一条路。
      var resBack = ovBack._res || null;
      closeOverlay(); busy = false;
      if (resBack) afterOpen(resBack); else rerender();
      return true;
    }
    if (achGroup) { achGroup = null; rerender(); page.scrollTop = 0; return true; }
    if (standalone) { standalone = false; deps.go && deps.go('mine'); return true; }
    return false;
  }
  /** 离开抽卡页时复位：standalone 不复位会一直劫持别的 tab 的返回键 */
  function leave() {
    standalone = false;
    achGroup = null;
    inGame = false;
    luTok++; clearTimeout(luTimer);   // 退出抽卡页：待弹的升级弹窗作废
    clearOpenTimers();                // 退出抽卡页：没到点的开包延迟一并作废，别在别的 tab 凭空弹出 #gpOv
    // 按住蓄力 / 封条回弹也是「还没到点的开包」：rAF 在别的页面会继续跑，蓄满那一刻照样把卡包开掉、
    // 演出糊在别的 tab 上；reeling / finishing 标志留在 true 还会挡住回来之后的第一次按下。
    stopGest();
    var pkL = $('#gpPack');
    if (pkL) dropHolding(pkL);
    stopReel(null);
    resetTear();                    // 离页把封条进度清零：模块级 tear.n 留在内存里，回抽卡页 bindPack() 会把旧进度画到新建的 #gpPack 上
    applyTear($('#gpPack'));        // 节点可能已被重建或摘掉，applyTear 自己判空
    clearFxDom();                   // 升级横幅 / 经验条逐格点亮 / 升级弹窗延迟：切 tab 立刻收掉
    if (document.getElementById('gpDetail')) closeDetail();
    if (document.getElementById('gpOv')) { closeOverlay(); busy = false; }
    purgeOut();                      // 退场窗里的旧层一并立刻摘掉，别让它们淡到别的 tab 上
    // 切 tab 也要关 #gpDlg：键盘 Enter 切 tab 只产生 click（没有 pointerdown，绕过 game-polish 的 dlgOutHandler），
    // 对话框会留在新 tab 上，别的 tab 仍可点 [data-buy] 购买
    if (w.GamePolish && w.GamePolish.dialogOpen && w.GamePolish.dialogOpen()) w.GamePolish.closeDialog();
  }

  // 冷却通知要系统授权（Android 13+）：已停用，不再申请通知权限
  function ensureNotifyPerm() { /* 停用：不问系统通知权限 */ }

  // 生图 / 生视频榜是 lazy 源：进抽卡页时各拉一次，数据到了就重绘
  var mediaAsked = false, mediaBound = false;
  function ensureMedia() {
    if (mediaBound) return;
    mediaBound = true;
    C.on('data', function (id) {
      if (id !== 'aa_t2i' && id !== 'aa_t2v') return;
      if (seg === 'book') rerender();
      else tickUi();
    });
    if (mediaAsked) return;
    mediaAsked = true;
    ['aa_t2i', 'aa_t2v'].forEach(function (id) {
      try { var p = C.refresh(id); if (p && p.catch) p.catch(function () {}); } catch (e) { /* 没这个源就算了 */ }
    });
  }

  function enter(s, stand) {
    inGame = true;
    enteredSeg = {};   // 重新进抽卡页：进场动画再播一次
    if (['pack', 'book', 'ach', 'reward'].indexOf(s) >= 0) seg = s;
    standalone = !!stand;
    achGroup = null;   // 每次进抽卡页都回到「成就类型」首屏
    ensureNotifyPerm();
    ensureMedia();
  }
  function setSeg(s) {
    if (['pack', 'book', 'ach', 'reward'].indexOf(s) < 0) return;
    if (s !== seg) { achGroup = null; luTok++; clearTimeout(luTimer); }   // 切 tab：收起成就下钻 + 作废待弹的升级弹窗
    seg = s;
  }

  function registerView(A) {
    page = A.page;
    deps = { render: A.render || function () {}, toast: A.toast || function () {}, go: A.go || null };
    // 演出层 / 音效解锁 / 键盘焦点环：只装一次，toast 用最新注入的那个
    pol('boot', { toast: function (t) { deps.toast(t); } });
    if (w.GamePolish && w.GamePolish.onDialogClick && !w.GamePolish.__shopBound) {
      w.GamePolish.__shopBound = true;
      w.GamePolish.onDialogClick(function (btn, act) {
        var id = btn.getAttribute('data-buy');
        if (id) { buyShop(id); return true; }
        return false;
      });
    }
    return { view: viewGame };
  }

  // ---------- 星樱商业街全量联动接口（无需退出商业街即可查看等级概率、保底、星辰商店并一键领完所有成就/冷却/升级奖励） ----------
  function rewardSummary() {
    var list = [];
    if ((S.lvGift || 0) > 0) {
      list.push({ kind: 'lvGift', id: '__lvGift', name: '抽卡升级礼包 ×' + S.lvGift, giveText: '基础卡包×' + (S.lvGift * LV_GIFT_BASIC) });
    }
    if ((S.timePending || 0) > 0) {
      list.push({ kind: 'time', id: '__time', name: '5分钟冷却补给 ×' + S.timePending, giveText: '基础卡包×' + S.timePending });
    }
    rewardRows().forEach(function (r) {
      if (r.ok && !S.got[r.id]) list.push({ kind: 'rw', id: r.id, name: r.name, giveText: giveText(r.give) });
    });
    achievements().forEach(function (a) {
      if (!S.ach[a.id] && a.have >= a.need) list.push({ kind: 'ach', id: a.id, name: a.name, giveText: giveText(a.give) });
    });
    memList(false).forEach(function (m) {
      if (m.done) list.push({ kind: 'mem', id: m.id, name: '成就·' + m.name, giveText: giveText(m.give) });
    });
    return {
      totalCount: list.length,
      items: list,
      lvGift: S.lvGift || 0,
      timePending: S.timePending || 0,
      timeNextSec: S.timePending >= PEND_CAP ? 0 : Math.max(0, Math.ceil((PERIOD - S.timeAcc) / 1000))
    };
  }

  function claimAllRewards() {
    var gained = { basic: 0, sr: 0, ssr: 0, ur: 0, v: {} };
    var count = 0;
    function addGive(g) {
      if (!g) return;
      ['basic', 'sr', 'ssr', 'ur'].forEach(function (k) { if (g[k]) gained[k] += g[k]; });
      if (g.v) Object.keys(g.v).forEach(function (v) { gained.v[v] = (gained.v[v] || 0) + g.v[v]; });
    }
    if ((S.lvGift || 0) > 0) {
      var lg = S.lvGift * LV_GIFT_BASIC;
      S.lvGift = 0; S.packs.basic += lg;
      addGive({ basic: lg }); count++;
    }
    if ((S.timePending || 0) > 0) {
      var tp = S.timePending;
      S.timePending = 0; S.notified = 0; S.packs.basic += tp;
      addGive({ basic: tp }); count++;
    }
    // 循环领取，自动把连续叠加解锁的下一档里程碑/等级奖励一并领完
    var guard = 0, progressed = true;
    while (progressed && guard < 40) {
      progressed = false; guard++;
      rewardRows().forEach(function (r) {
        if (r.ok && !S.got[r.id]) {
          S.got[r.id] = 1; grant(r.give); addGive(r.give); count++; progressed = true;
        }
      });
      achievements().forEach(function (a) {
        if (!S.ach[a.id] && a.have >= a.need) {
          S.ach[a.id] = 1; grant(a.give); addGive(a.give); count++; progressed = true;
        }
      });
    }
    memList(false).forEach(function (m) {
      if (m.done && !S.ach[m.id]) {
        S.ach[m.id] = 1; grant(m.give); addGive(m.give); count++;
      }
    });
    if (count > 0) {
      save();
      sfx('claim');
      if (inGame) rerender();
    }
    return { count: count, gained: gained, text: giveText(gained) || '暂无新卡包' };
  }

  function buyStardustFromTycoon(shopId) {
    var it = SHOP.filter(function (x) { return x.id === shopId; })[0];
    if (!it) return { ok: false, error: '商品不存在' };
    var bal = S.stardust || 0;
    if (bal < it.price) return { ok: false, error: '星辰不足' };
    S.stardust = bal - it.price;
    var gotName = '';
    if (it.give.v) {
      var v = VENDORS[(Math.random() * VENDORS.length) | 0];
      S.packs.v[v] = (S.packs.v[v] || 0) + it.give.v;
      gotName = v + ' 卡包 ×' + it.give.v;
    } else {
      var k = Object.keys(it.give)[0];
      S.packs[k] = (S.packs[k] || 0) + it.give[k];
      gotName = it.name + ' ×' + it.give[k];
    }
    save();
    sfx('claim');
    if (inGame) rerender();
    return { ok: true, text: gotName, stardust: S.stardust };
  }

  function gameStatus() {
    return {
      level: S.level,
      cells: S.cells,
      stardust: S.stardust || 0,
      rates: rates(S.level),
      pityLeft: { SR: pityLeft('SR'), SSR: pityLeft('SSR'), UR: pityLeft('UR') },
      pityLimit: { SR: PITY_LIMIT.SR, SSR: PITY_LIMIT.SSR, UR: PITY_LIMIT.UR },   // 浅拷贝：别把模块级常量暴露给外部改写
      shop: SHOP.slice(),
      drawn: S.drawn,
      opens: S.opens,
      collectedCount: Object.keys(S.collected).length
    };
  }

  w.Game = { registerView: registerView, handleBack: handleBack, leave: leave, setSeg: setSeg, enter: enter, catalogSize: function () { return catalog().list.length; }, rates: rates,
    catalog: catalog, pxFamily: pxFamily, pxCard: pxCard, pxSkins: pxSkins,
    noScroll: function () { return seg === 'pack' && !standalone; },
    collectedMap: function () { return Object.assign({}, S.collected); },
    dupeMap: function () { return Object.assign({}, S.dupe || {}); },
    packCounts: function () { return { basic: S.packs.basic || 0, sr: S.packs.sr || 0, ssr: S.packs.ssr || 0, ur: S.packs.ur || 0, v: Object.assign({}, S.packs.v || {}) }; },
    grantPacks: function (give) { grant(give); save(); if (inGame) rerender(); },
    quickOpenPack: function (type, vendor, count) { var r = openPack(type, vendor, count); if (r && inGame) rerender(); return r; },
    status: gameStatus,
    rewardSummary: rewardSummary,
    claimAllRewards: claimAllRewards,
    buyStardust: buyStardustFromTycoon };
})(window);
