/* game.js — 模型抽卡（卡包 / 成就 / 奖励 三个板块）。玩法与「100 张卡」网页一致，抽的是 AI 模型。
 * 卡图：暂用厂商 logo 占位。替换时把图放进 web/assets/cards/<slug>.webp，slug 规则见 slugOf()。
 * 稀有度按综合智能指数排名：UR 前 3，SSR 前 15，SR 前 55，其余 R。
 * 进度：抽到 R +1 格，SR +2，SSR +4，UR +7；满 10 格升一级并送 1 个基础卡包。
 * 概率刻意压得极低：基础 R ≈99.5 / SR 0.5 / SSR 0.005 / UR 0.001，每升一级 UR 加 0.001、SSR 加 0.005（UR 封顶 0.05，SSR 封顶 0.5），
 * 提升幅度极小，整体游玩周期按月计。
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
  var PERIOD = 5 * 60 * 1000, TICK = 15 * 1000, PEND_CAP = 6;
  var HOLD_MS = 1100, TAP_MS = 260, SWIPE_PX = 100;
  var DRAW_MILESTONES = [10, 50, 100, 300];
  var TIER_GIVE = [{ basic: 1 }, { basic: 2 }, { basic: 3 }, { sr: 1 }];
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
  var LEVEL_REWARDS = [
    { id: 'lv5', lv: 5, give: { basic: 3 } },
    { id: 'lv10', lv: 10, give: { sr: 1 } },
    { id: 'lv15', lv: 15, give: { v: { Google: 1 } } },
    { id: 'lv20', lv: 20, give: { ssr: 1 } },
    { id: 'lv30', lv: 30, give: { ssr: 2 } },
    { id: 'lv50', lv: 50, give: { ur: 1 } }
  ];

  // ---------- 状态 ----------
  function fresh() {
    return {
      level: 1, cells: 0,
      packs: { basic: 1, sr: 0, ssr: 0, ur: 0, v: {} },   // 开局送 1 个基础卡包
      counts: { R: 0, SR: 0, SSR: 0, UR: 0 },
      drawn: 0, opens: 0,
      collected: {},   // 模型 key -> 厂家名
      ach: {}, got: {},
      timeAcc: 0, timePending: 0,
      week: { k: '', n: 0 }, month: { k: '', n: 0 }
    };
  }
  var S = (function () {
    var s = C.store.get(STORE, null);
    if (!s || typeof s !== 'object') return fresh();
    var f = fresh();
    Object.keys(f).forEach(function (k) { if (s[k] === undefined) s[k] = f[k]; });
    s.packs = Object.assign({}, f.packs, s.packs || {}); s.packs.v = s.packs.v || {};
    s.counts = Object.assign({}, f.counts, s.counts || {});
    return s;
  })();
  function save() { C.store.set(STORE, S); }

  // ---------- 日期键 ----------
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dayKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function monthKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1); }
  function weekKey(d) { var m = new Date(d.getTime()); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return dayKey(m); }

  // ---------- 概率（随等级变化，刻意压得极低：SSR 从 0.005% 起） ----------
  function rates(level) {
    var k = Math.max(0, level - 1);
    var ur = Math.min(0.05, 0.001 + 0.001 * k);
    var ssr = Math.min(0.5, 0.005 + 0.005 * k);
    var sr = 0.5;
    return { R: +(100 - sr - ssr - ur).toFixed(4), SR: sr, SSR: ssr, UR: ur };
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

  // ---------- 模型卡池（只收有综合智能指数的模型，按同名取最高档） ----------
  var AXES = [
    { f: 'intelligenceIndex', n: '智能' },
    { f: 'outputTokensPerSecond', n: '速度' },
    { f: 'timeToFirstTokenSeconds', n: '响应', low: true },
    { f: 'priceBlended3to1Per1M', n: '省钱', low: true },
    { f: 'omniscienceIndex', n: '知识' },
    { f: 'contextWindowTokens', n: '上下文' }
  ];
  var cat = { ver: null, list: [], by: {}, vendor: {} };
  function catalog() {
    var src = C.sources.aa;
    var ver = src ? src.version : null;
    if (cat.list.length && cat.ver === ver) return cat;
    var ms = (src && src.data && src.data.models) || [];
    var best = {};
    ms.forEach(function (m) {
      if (m.intelligenceIndex == null) return;
      var key = m.releaseName || m.name;
      if (!best[key] || m.intelligenceIndex > best[key].score) {
        best[key] = { key: key, name: key, creator: m.creatorName || '未知厂家', score: m.intelligenceIndex, raw: m };
      }
    });
    var list = Object.keys(best).map(function (k) { return best[k]; }).sort(function (a, b) { return b.score - a.score; });
    // 历史模型名录合入图鉴与卡池（大参数旗舰 / 小参数 / 蒸馏 / 微调）
    var haveKeys = {};
    list.forEach(function (x) { haveKeys[x.key] = 1; });
    LEGACY.forEach(function (l) {
      if (haveKeys[l[0]]) return;
      list.push({ key: l[0], name: l[1], creator: l[2], score: l[3], raw: { releaseDate: l[5], ctx: '历史收录' }, legacy: true, tags: (l[6] || '').split('/') });
    });
    list.sort(function (a, b) { return b.score - a.score; });
    // 雷达六维：各自在全体模型里取分位数（0~100），响应与价格越低越好
    AXES.forEach(function (a, ai) {
      var vals = list.map(function (x) { return x.raw && x.raw[a.f]; }).filter(function (v) { return typeof v === 'number' && isFinite(v); });
      list.forEach(function (x) {
        var v = x.raw && x.raw[a.f];
        x.axes = x.axes || [];
        if (typeof v !== 'number' || !isFinite(v) || vals.length < 2) { x.axes[ai] = 0; return; }
        var less = 0, more = 0;
        vals.forEach(function (u) { if (u < v) less++; else if (u > v) more++; });
        x.axes[ai] = Math.round((a.low ? more : less) / (vals.length - 1) * 100);
      });
    });
    var by = { R: [], SR: [], SSR: [], UR: [] }, vendor = {};
    list.forEach(function (x, i) {
      x.rarity = x.legacy ? (LEGACY_RAR[x.key] || 'R') : i < CUT.UR ? 'UR' : i < CUT.SSR ? 'SSR' : i < CUT.SR ? 'SR' : 'R';
      by[x.rarity].push(x);
      (vendor[x.creator] = vendor[x.creator] || []).push(x);
    });
    cat.ver = ver; cat.list = list; cat.by = by; cat.vendor = vendor;
    return cat;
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
      // 保底：最后一张若低于保底档位，就在保底档位及以上按同样概率重抽
      if (g && i === CARDS_PER_PACK - 1 && RARITY.indexOf(rar) < RARITY.indexOf(g)) {
        var cond = {};
        RARITY.slice(RARITY.indexOf(g)).forEach(function (k) { cond[k] = rt[k]; });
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

  // ---------- 开包（抽卡 + 进度 + 升级 + 统计） ----------
  function openPack(type, vendor) {
    if (packCount(type, vendor) <= 0) return null;
    var cards = drawPack(vendor ? 'basic' : type, vendor || null);
    if (!cards.length) { toastFn('模型数据还没加载好，稍后再试'); return null; }
    take(type, vendor);
    var now = new Date(), wk = weekKey(now), mk = monthKey(now);
    if (S.week.k !== wk) S.week = { k: wk, n: 0 };
    if (S.month.k !== mk) S.month = { k: mk, n: 0 };
    S.week.n += 1; S.month.n += 1; S.opens += 1;
    var ups = [], gained = 0;
    cards.forEach(function (m) {
      S.drawn += 1; S.counts[m.rarity] += 1; S.collected[m.key] = m.creator;
      var g = CELLS[m.rarity];
      gained += g; S.cells += g;
      while (S.cells >= 10) {
        S.cells -= 10; S.level += 1; S.packs.basic += 1; ups.push(S.level);
      }
    });
    save();
    return { cards: cards, ups: ups, gained: gained };
  }

  // ---------- 成就 ----------
  function vendorCollected(v) {
    return Object.keys(S.collected).filter(function (k) { return S.collected[k] === v; }).length;
  }
  function achievements() {
    var list = [];
    RARITY.forEach(function (r) {
      DRAW_MILESTONES.forEach(function (m, i) {
        list.push({ id: 'draw-' + r + '-' + m, group: '抽卡', name: '抽到 ' + m + ' 张 ' + r, have: S.counts[r], need: m, give: TIER_GIVE[i] });
      });
    });
    DRAW_MILESTONES.forEach(function (m, i) {
      list.push({ id: 'open-' + m, group: '开包', name: '开启 ' + m + ' 个卡包', have: S.opens, need: m, give: TIER_GIVE[i] });
    });
    [10, 25, 50, 100].forEach(function (m, i) {
      list.push({ id: 'col-' + m, group: '收集', name: '收集 ' + m + ' 个不同模型', have: Object.keys(S.collected).length, need: m, give: { basic: i + 1 } });
    });
    return list;
  }
  function claimAch(id) {
    var a = achievements().filter(function (x) { return x.id === id; })[0];
    if (!a || S.ach[id] || a.have < a.need) return;
    S.ach[id] = 1; grant(a.give); save();
    toastFn('领取成就奖励：' + giveText(a.give));
    rerender();
  }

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
      list.push({ id: 'vendor-' + v + '-10', name: '收集 ' + v + ' 模型 10 个', sub: '已收集 ' + Math.min(n, 10) + ' / 10', ok: n >= 10, give: { basic: 2 } });
    });
    return list;
  }
  function rewardRows() {
    var now = new Date(), wk = weekKey(now), mk = monthKey(now), dk = dayKey(now);
    var rows = [];
    LEVEL_REWARDS.forEach(function (r) {
      rows.push({ id: r.id, group: '等级', name: '等级 ' + r.lv, sub: '当前 Lv.' + S.level, ok: S.level >= r.lv, give: r.give });
    });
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
    S.timePending = 0; S.packs.basic += n; save();
    toastFn('领取 ' + n + ' 个基础卡包');
    rerender();
  }

  // ---------- 时间累计（前台每 15 秒计一次，满 5 分钟攒 1 个，最多攒 6 个） ----------
  var saveTicks = 0;
  setInterval(function () {
    if (document.visibilityState !== 'visible') return;
    var before = S.timePending;
    S.timeAcc += TICK;
    while (S.timeAcc >= PERIOD) {
      S.timeAcc -= PERIOD;
      if (S.timePending < PEND_CAP) S.timePending += 1;
    }
    saveTicks += 1;
    if (S.timePending !== before || saveTicks % 4 === 0) save();
    tickUi();
  }, TICK);
  function fmt(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000)), m = Math.floor(s / 60);
    return pad(m) + ':' + pad(s % 60);
  }
  function tickUi() {
    var cd = $('#gpCd'); if (cd) cd.textContent = fmt(PERIOD - S.timeAcc);
    var pe = $('#gpPend'); if (pe) pe.textContent = String(S.timePending);
  }

  // ---------- 卡图（占位：厂家 logo；替换时放 web/assets/cards/<slug>.webp） ----------
  function slugOf(key) {
    var s = String(key).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (s) return s;
    var h = 5381; for (var i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) | 0;
    return 'k' + (h >>> 0).toString(16);
  }
  function cardImg(m) {
    var f = w.LOGOS && w.LOGOS[m.creator];
    var own = 'assets/cards/' + slugOf(m.key) + '.webp';
    var fallback = f ? "this.onerror=null;this.src='assets/logos/" + f + "'" : "this.onerror=null;this.style.visibility='hidden'";
    return '<span class="gp-img"><i class="gp-ph">' + esc((m.creator || '?').slice(0, 1)) + '</i><img src="' + own + '" alt="" loading="lazy" onerror="' + fallback + '"></span>';
  }
  function cardFace(m) {
    var tags = (m.tags && m.tags.length) ? m.tags.map(function (t) { return '<i class="gp-sm">' + esc(t) + '</i>'; }).join('') : '';
    return cardImg(m) + '<b class="gp-nm">' + esc(m.name) + '</b><small>' + esc(m.creator) + ' · ' + m.score.toFixed(1) + '</small>' + (tags ? '<span class="gp-tags">' + tags + '</span>' : '');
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
  function burstAround(parent, n, gold) {
    spawn(parent, 'gp-spark' + (gold ? ' gold' : ''), n, function (el) {
      var a = Math.random() * Math.PI * 2, d = 60 + Math.random() * 80;
      el.style.left = '50%'; el.style.top = '40%';
      el.style.setProperty('--dx', (Math.cos(a) * d).toFixed(1) + 'px');
      el.style.setProperty('--dy', (Math.sin(a) * d).toFixed(1) + 'px');
      el.style.animationDuration = (0.55 + Math.random() * 0.4).toFixed(2) + 's';
    });
  }
  function ambientSpark() {
    var box = document.getElementById('gpPackIn');
    if (!box || busy || box.querySelectorAll('.gp-spark').length > 7) return;
    spawn(box, 'gp-spark amb', 1, function (el) {
      el.style.left = (10 + Math.random() * 80).toFixed(0) + '%';
      el.style.top = (8 + Math.random() * 84).toFixed(0) + '%';
      el.style.animationDuration = (1.1 + Math.random() * 0.8).toFixed(2) + 's';
    });
  }
  setInterval(ambientSpark, 520);

  // ---------- 开包演出 ----------
  var busy = false;
  var deps = { render: function () {}, toast: function () {} };
  var toastFn = function (t) { deps.toast(t); };
  function rerender() { deps.render(); }

  function reveal(name, res) {
    closeOverlay();
    var cards = res.cards, solo = cards.length === 1;
    var ov = document.createElement('div');
    ov.id = 'gpOv'; ov.className = 'gp-ov';
    ov.innerHTML = '<div class="gp-ov-box' + (solo ? ' solo' : '') + '"><h3>' + esc(name) + '</h3><p class="gp-ov-tip" id="gpTip">' + (solo ? '点击卡牌翻开' : '点击卡牌翻开（' + cards.length + ' 张）') + '</p>' +
      '<div class="gp-cards">' + cards.map(function (m, i) {
        return '<button class="gp-card in' + (solo ? ' big' : '') + '" style="--i:' + i + '" data-i="' + i + '"><span class="gp-card-in"><span class="gp-face-b"></span>' +
          '<span class="gp-face-f" style="--rc:' + RARITY_COLOR[m.rarity] + '"><span class="gp-rar">' + m.rarity + '</span>' + cardFace(m) + '</span></span></button>';
      }).join('') + '</div><button class="btn main gp-next" id="gpNext">翻开</button></div>';
    document.body.appendChild(ov);
    var box = ov.querySelector('.gp-ov-box');
    var flipped = 0;
    function flipOne(btn) {
      if (!btn || btn.classList.contains('flip')) return;
      btn.classList.add('flip'); flipped += 1;
      var rar = cards[+btn.getAttribute('data-i')].rarity;
      btn.classList.add('fx-' + rar);
      if (rar === 'SR') burstAround(btn, 6, false);
      if (rar === 'SSR') { burstAround(btn, 12, true); vib(25); }
      if (rar === 'UR') {
        ov.classList.add('ur-burst');
        spawn(box, 'gp-flash', 1, function () {});
        confetti(box, 36);
        burstAround(btn, 16, true);
        vib(45);
        box.classList.add('shake');
      }
      if (flipped >= cards.length) {
        $('#gpNext').textContent = '继续';
        $('#gpTip').textContent = solo ? '本次抽到 1 张' : '本次抽到 ' + cards.length + ' 张';
      }
    }
    ov.onclick = function (e) {
      var b = e.target.closest('.gp-card');
      if (b) {
        if (b.classList.contains('flip')) openDetail(cards[+b.getAttribute('data-i')]); else flipOne(b);
        return;
      }
      if (e.target.closest('#gpNext')) {
        if (flipped < cards.length) {
          [].forEach.call(ov.querySelectorAll('.gp-card'), flipOne);
        } else {
          closeOverlay();
          afterOpen(res);
        }
      }
    };
  }
  function confetti(box, n) {
    var colors = ['#f472b6', '#a78bfa', '#60a5fa', '#34d399', '#fbbf24'];
    spawn(box, 'gp-confetti', n, function (el, i) {
      el.style.left = (8 + Math.random() * 84).toFixed(0) + '%';
      el.style.background = colors[i % colors.length];
      el.style.setProperty('--x', ((Math.random() - 0.5) * 120).toFixed(0) + 'px');
      el.style.setProperty('--r', ((Math.random() - 0.5) * 720).toFixed(0) + 'deg');
      el.style.animationDuration = (1.6 + Math.random() * 0.9).toFixed(2) + 's';
      el.style.animationDelay = (Math.random() * 0.25).toFixed(2) + 's';
    });
  }
  function closeOverlay() { var ov = document.getElementById('gpOv'); if (ov) ov.remove(); }

  // ---------- 卡牌详情（大图、雷达、关键数据） ----------
  var AX_LABEL = ['智能', '速度', '响应', '省钱', '知识', '上下文'];
  function radarSvg(axes, color) {
    var n = 6, cx = 120, cy = 120, R = 86;
    function P(i, r) { var a = -Math.PI / 2 + i * Math.PI * 2 / n; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; }
    var grid = '';
    [0.25, 0.5, 0.75, 1].forEach(function (f) {
      var d = []; for (var i = 0; i < n; i++) { var p = P(i, R * f); d.push(p[0].toFixed(1) + ',' + p[1].toFixed(1)); }
      grid += '<polygon points="' + d.join(' ') + '"/>';
    });
    var spokes = '';
    for (var k = 0; k < n; k++) { var e = P(k, R); spokes += '<line x1="' + cx + '" y1="' + cy + '" x2="' + e[0].toFixed(1) + '" y2="' + e[1].toFixed(1) + '"/>'; }
    var data = [], dots = '', labels = '';
    for (var j = 0; j < n; j++) {
      var q = P(j, R * Math.max(0.06, (axes[j] || 0) / 100));
      data.push(q[0].toFixed(1) + ',' + q[1].toFixed(1));
      dots += '<circle class="gp-radar-dot" cx="' + q[0].toFixed(1) + '" cy="' + q[1].toFixed(1) + '" r="3.2" style="--rc:' + color + '"/>';
      var l = P(j, R + 22);
      labels += '<text x="' + l[0].toFixed(1) + '" y="' + (l[1] + 4).toFixed(1) + '" text-anchor="middle">' + AX_LABEL[j] + '</text>';
    }
    return '<svg class="gp-radar" viewBox="0 0 240 240" aria-hidden="true"><g class="gp-radar-grid">' + grid + spokes + '</g>' +
      '<polygon class="gp-radar-data" points="' + data.join(' ') + '" style="--rc:' + color + '"/>' + dots + labels + '</svg>';
  }
  function fmtCtx(n) {
    if (typeof n !== 'number' || !(n > 0)) return '—';
    return n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + 'M' : Math.round(n / 1000) + 'K';
  }
  function detailHtml(m) {
    var raw = m.raw || {};
    var rows;
    if (m.legacy) {
      rows = [['智能指数', m.score.toFixed(1)]];
      if ((m.tags || []).length) rows.push(['特点', m.tags.join(' / ')]);
      if (raw.releaseDate) rows.push(['发布日期', raw.releaseDate]);
    } else {
      rows = [
        ['智能指数', typeof m.score === 'number' ? m.score.toFixed(1) : '—'],
        ['输出速度', typeof raw.outputTokensPerSecond === 'number' ? Math.round(raw.outputTokensPerSecond) + ' 字/秒' : '—'],
        ['首字延迟', typeof raw.timeToFirstTokenSeconds === 'number' ? raw.timeToFirstTokenSeconds.toFixed(1) + ' 秒' : '—'],
        ['混合价格', typeof raw.priceBlended3to1Per1M === 'number' ? '$' + raw.priceBlended3to1Per1M.toFixed(2) + ' / 百万字' : '—'],
        ['上下文', fmtCtx(raw.contextWindowTokens)],
        ['发布日期', raw.releaseDate || '—']
      ];
    }
    var col = RARITY_COLOR[m.rarity];
    return '<button class="gp-d-x" data-dclose="1" aria-label="关闭">×</button>' +
      '<div class="gp-d-card' + (m.rarity === 'UR' ? ' holo' : '') + '" style="--rc:' + col + '">' +
        '<div class="gp-d-top">' + cardImg(m).replace('class="gp-img"', 'class="gp-img big"') + '<span class="gp-rar">' + m.rarity + '</span></div>' +
        '<div class="gp-d-hd"><b class="gp-d-nm">' + esc(m.name) + '</b><span class="gp-d-score">' + m.score.toFixed(1) + '</span></div>' +
        '<small class="gp-d-meta">' + esc(m.creator) + (raw.releaseDate ? ' · ' + esc(raw.releaseDate) + ' 发布' : '') + '</small>' +
        radarSvg(m.axes || [], col) +
        '<dl class="gp-d-kv">' + rows.map(function (r) { return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') + '</dl>' +
      '</div>' +
      '<button class="btn main gp-next gp-d-next" data-dclose="1">继续</button>';
  }
  function openDetail(m) {
    if (!m) return;
    closeDetail();
    var d = document.createElement('div');
    d.id = 'gpDetail';
    d.className = 'gp-detail' + (m.rarity === 'UR' ? ' ur-burst' : '');
    d.innerHTML = detailHtml(m);
    d.onclick = function (e) { if (e.target.closest('[data-dclose]')) closeDetail(); };
    document.body.appendChild(d);
  }
  function closeDetail() { var d = document.getElementById('gpDetail'); if (d) d.remove(); }

  // 开包结束：重绘页面，进度条跳动，升级横幅
  var pendingFx = null;
  function afterOpen(res) {
    busy = false;
    pendingFx = { gained: res.gained, ups: res.ups };
    rerender();
  }
  function showLevelUp(lv) {
    var old = document.getElementById('gpLvUp'); if (old) old.remove();
    var r0 = rates(lv - 1), r1 = rates(lv);
    var el = document.createElement('div');
    el.id = 'gpLvUp'; el.className = 'gp-lvup';
    el.innerHTML = '<b>LEVEL UP</b><span>Lv.' + lv + '</span><small>UR ' + pct(r0.UR) + ' → ' + pct(r1.UR) + ' · SSR ' + pct(r0.SSR) + ' → ' + pct(r1.SSR) + '</small>';
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 2300);
    vib(60);
  }

  function doOpen(type, vendor, pack) {
    if (busy) return;
    var res = openPack(type, vendor);
    if (!res) return;
    busy = true;
    if (pack) { pack.style.transform = ''; pack.classList.remove('holding'); pack.classList.add('tear'); burstAround(pack, 18, true); }
    vib(15);
    var name = vendor ? vendor + ' 卡包' : PACK_NAME[type];
    setTimeout(function () { reveal(name, res); }, pack ? 520 : 60);
  }

  // ---------- 图鉴 ----------
  function bookPage() {
    var c = catalog(), col = S.collected;
    var n = Object.keys(col).length;
    if (!c.list.length) return '<p class="gp-legend" style="padding:24px 0">模型数据还没加载完，打开一次榜单后再来</p>';
    var html = '<div class="gp-book-hd"><b>' + n + ' / ' + c.list.length + '</b><span>已收录模型</span></div>';
    RARITY.slice().reverse().forEach(function (r) {
      var list = c.by[r]; if (!list.length) return;
      var got = list.filter(function (m) { return col[m.key]; }).length;
      html += '<div class="gp-book-rar" style="--rc:' + RARITY_COLOR[r] + '"><span class="gp-rar-badge">' + r + '</span><small>' + got + ' / ' + list.length + '</small></div>';
      html += '<div class="gp-book">' + list.map(function (m) {
        var has = !!col[m.key];
        var tags = (m.tags && m.tags.length) ? '<i class="gp-sm">' + esc(m.tags[0]) + '</i>' : '';
        return '<button class="gp-btile' + (has ? '' : ' dim') + '" data-book="' + esc(m.key) + '" style="--rc:' + RARITY_COLOR[m.rarity] + '">' +
          (has ? cardImg(m) : '<span class="gp-img dim"><i class="gp-ph">?</i></span>') +
          '<b>' + (has ? esc(m.name) : '???') + '</b><span class="gp-btile-sub"><small>' + (has ? m.creator : r) + '</small>' + tags + '</span></button>';
      }).join('') + '</div>';
    });
    return html;
  }

  // ---------- 页面 ----------
  var seg = 'pack';
  var standalone = false; // 从「我的」直达图鉴页：无 seg 栏，返回回「我的」
  var page = null;
  function segHtml() {
    var items = [['pack', '卡包'], ['book', '图鉴'], ['ach', '成就'], ['reward', '奖励']];
    return '<div class="seg-wrap"><div class="seg">' + items.map(function (it) {
      return '<button class="' + (seg === it[0] ? 'on' : '') + '" data-seg="' + it[0] + '">' + it[1] + '</button>';
    }).join('') + '</div></div>';
  }

  function packPage() {
    var c = catalog(), ready = c.list.length > 0;
    var cells = ''; for (var i = 0; i < 10; i++) cells += '<i' + (i < S.cells ? ' class="on"' : '') + '></i>';
    var n = S.packs.basic;
    var chips = ['sr', 'ssr', 'ur'].filter(function (t) { return S.packs[t] > 0; }).map(function (t) {
      return '<button class="gp-chip" data-open="' + t + '">' + PACK_NAME[t] + ' ×' + S.packs[t] + '</button>';
    });
    Object.keys(S.packs.v).forEach(function (v) {
      if (S.packs.v[v] > 0) chips.push('<button class="gp-chip" data-open="v" data-vendor="' + esc(v) + '">' + esc(v) + ' 卡包 ×' + S.packs.v[v] + '</button>');
    });
    var tip = !ready ? '模型数据还没加载完，打开一次榜单后再来'
      : n > 0 ? '按住袋身晃动蓄力，滑动袋口撕开'
      : '没有基础卡包了，去「奖励」领取';
    return '<div class="gp-top"><b>Lv.' + S.level + '</b><span>满 10 格升级，升级送 1 个基础卡包</span></div>' +
      '<div class="gp-bar-wrap"><div class="gp-bar' + (pendingFx ? ' pulse' : '') + '" id="gpBar">' + cells + '</div>' +
      (pendingFx && pendingFx.gained ? '<span class="gp-float">+' + pendingFx.gained + '</span>' : '') +
      '<span class="gp-bar-sub">' + S.cells + ' / 10</span></div>' +
      '<div class="gp-stage"><div class="gp-pack' + (n > 0 && ready ? '' : ' off') + '" id="gpPack">' +
        '<div class="gp-pack-in" id="gpPackIn"><i class="gp-seal">?</i><div class="gp-sheen"></div>' +
        '<div class="gp-strip" id="gpStrip">撕 开</div>' +
        '<div class="gp-face-pack"><b>基础卡包</b><span>× ' + n + '</span></div></div></div></div>' +
      '<p class="gp-tip">' + tip + '</p>' +
      '<div class="gp-odds-chips">' + ['R', 'SR', 'SSR', 'UR'].map(function (r) {
        return '<span class="gp-ochip" style="--rc:' + RARITY_COLOR[r] + '"><b>' + r + '</b>' + pct(rates(S.level)[r]) + '</span>';
      }).join('') + '</div>' +
      (chips.length ? '<div class="gp-inv">' + chips.join('') + '</div>' : '') +
      '<div class="gp-time"><span>5 分钟奖励</span><b id="gpCd">' + fmt(PERIOD - S.timeAcc) + '</b><span>待领取 <b id="gpPend">' + S.timePending + '</b> 个</span></div>';
  }
  function achPage() {
    var list = achievements(), html = '', last = '';
    list.forEach(function (a) {
      if (a.group !== last) { html += '<div class="gp-sec">' + a.group + '</div>'; last = a.group; }
      var done = a.have >= a.need, claimed = !!S.ach[a.id];
      var p = Math.min(100, Math.round(Math.min(a.have, a.need) / a.need * 100));
      html += '<div class="gp-row"><div class="gp-row-mid"><b>' + esc(a.name) + '</b>' +
        '<div class="gp-bar-s"><i style="width:' + p + '%"></i></div>' +
        '<small>' + Math.min(a.have, a.need) + ' / ' + a.need + ' · 奖励 ' + esc(giveText(a.give)) + '</small></div>' +
        (claimed ? '<span class="gp-done">已领取</span>' : done ? '<button class="btn sm main" data-ach="' + a.id + '">领取</button>' : '<span class="gp-lock">未完成</span>') + '</div>';
    });
    return html;
  }
  function rewardPage() {
    var rows = rewardRows(), html = '', last = '';
    html += '<div class="gp-row"><div class="gp-row-mid"><b>5 分钟奖励</b><small>待领取 ' + S.timePending + ' 个（最多攒 ' + PEND_CAP + ' 个）· 每个 基础卡包×1</small></div>' +
      (S.timePending > 0 ? '<button class="btn sm main" data-timeclaim="1">领取</button>' : '<span class="gp-lock">等待中</span>') + '</div>';
    rows.forEach(function (r) {
      if (r.group !== last) { html += '<div class="gp-sec">' + esc(r.group) + '</div>'; last = r.group; }
      var claimed = !!S.got[r.id];
      html += '<div class="gp-row"><div class="gp-row-mid"><b>' + esc(r.name) + '</b><small>' + esc(r.sub || '') + ' · 奖励 ' + esc(giveText(r.give)) + '</small></div>' +
        (claimed ? '<span class="gp-done">已领取</span>' : r.ok ? '<button class="btn sm main" data-rw="' + esc(r.id) + '">领取</button>' : '<span class="gp-lock">未达成</span>') + '</div>';
    });
    return html;
  }

  // 按住晃动、滑袋口撕开、蓄满自动撕开、轻点打开
  function bindPack() {
    var pack = $('#gpPack');
    if (!pack || pack.classList.contains('off')) return;
    var strip = $('#gpStrip', pack);
    var down = false, mode = '', sx = 0, dx = 0, t0 = 0, raf = 0;
    function frame() {
      if (!down || mode !== 'hold') return;
      var held = Date.now() - t0, amp = Math.min(1, held / HOLD_MS), now = Date.now();
      var rot = Math.sin(now / 42) * amp * 5, tx = Math.sin(now / 66) * amp * 4;
      pack.style.transform = 'translate(' + tx.toFixed(2) + 'px,0) rotate(' + rot.toFixed(2) + 'deg)';
      pack.style.setProperty('--charge', amp.toFixed(3));
      if (held >= HOLD_MS) {
        down = false; cancelAnimationFrame(raf);
        pack.style.setProperty('--charge', '0');
        doOpen('basic', null, pack);
        return;
      }
      raf = requestAnimationFrame(frame);
    }
    pack.addEventListener('pointerdown', function (e) {
      if (busy) return;
      if (packCount('basic') <= 0) { toastFn('没有基础卡包了，去「奖励」领取'); return; }
      down = true; sx = e.clientX; dx = 0; t0 = Date.now();
      mode = strip.contains(e.target) ? 'tear' : 'hold';
      if (pack.setPointerCapture) pack.setPointerCapture(e.pointerId);
      if (mode === 'hold') { pack.classList.add('holding'); raf = requestAnimationFrame(frame); vib(8); }
    });
    pack.addEventListener('pointermove', function (e) {
      if (!down) return;
      dx = e.clientX - sx;
      if (mode === 'tear') {
        var c = Math.max(-150, Math.min(150, dx));
        strip.style.transform = 'translateX(' + c + 'px) rotate(' + (c / 14).toFixed(1) + 'deg)';
      }
    });
    function release() {
      if (!down) return;
      down = false; cancelAnimationFrame(raf);
      pack.classList.remove('holding');
      pack.style.transform = ''; pack.style.setProperty('--charge', '0');
      var moved = Math.abs(dx), held = Date.now() - t0;
      if (mode === 'tear') {
        strip.style.transform = '';
        if (moved > SWIPE_PX || moved < 8) doOpen('basic', null, pack);   // 撕开，或轻点袋口
        return;
      }
      if (held < TAP_MS && moved < 8) doOpen('basic', null, pack);   // 轻点袋身也打开；按住松手只是回弹
    }
    pack.addEventListener('pointerup', release);
    pack.addEventListener('pointercancel', release);
  }

  function viewGame() {
    var body = seg === 'pack' ? packPage() : seg === 'book' ? bookPage() : seg === 'ach' ? achPage() : rewardPage();
    page.innerHTML = '<div class="pad gp">' + (standalone ? '' : segHtml()) + body + '</div>';
    page.onclick = onClick;
    if (seg === 'pack') {
      bindPack();
      if (pendingFx) {
        var fx = pendingFx; pendingFx = null;
        setTimeout(function () {
          var g = document.querySelector('.gp-float'); if (g) g.remove();
          var b = document.getElementById('gpBar'); if (b) b.classList.remove('pulse');
        }, 1400);
        (fx.ups || []).forEach(function (lv, i) { setTimeout(function () { showLevelUp(lv); }, i * 2400); });
      }
    }
    tickUi();
  }
  function onClick(e) {
    var t = e.target;
    var sg = t.closest('[data-seg]'); if (sg) { setSeg(sg.getAttribute('data-seg')); rerender(); page.scrollTop = 0; return; }
    var bk = t.closest('[data-book]');
    if (bk) {
      var m = catalog().list.filter(function (x) { return x.key === bk.getAttribute('data-book'); })[0];
      if (m) openDetail(m);
      return;
    }
    var op = t.closest('[data-open]');
    if (op) {
      var ty = op.getAttribute('data-open');
      doOpen(ty === 'v' ? 'basic' : ty, ty === 'v' ? op.getAttribute('data-vendor') : null, null);
      return;
    }
    var ac = t.closest('[data-ach]'); if (ac) { claimAch(ac.getAttribute('data-ach')); return; }
    var rw = t.closest('[data-rw]'); if (rw) { claimReward(rw.getAttribute('data-rw')); return; }
    if (t.closest('[data-timeclaim]')) { claimTime(); return; }
  }

  // 后退键：先关开包演出；图鉴独立入口（从「我的」进）返回回「我的」
  function handleBack() {
    if (document.getElementById('gpDetail')) { closeDetail(); return true; }
    if (document.getElementById('gpOv')) { closeOverlay(); busy = false; rerender(); return true; }
    if (standalone) { deps.go && deps.go('mine'); return true; }
    return false;
  }

  function enter(s, stand) {
    if (['pack', 'book', 'ach', 'reward'].indexOf(s) >= 0) seg = s;
    standalone = !!stand;
  }
  function setSeg(s) { if (['pack', 'book', 'ach', 'reward'].indexOf(s) >= 0) seg = s; }

  function registerView(A) {
    page = A.page;
    deps = { render: A.render || function () {}, toast: A.toast || function () {}, go: A.go || null };
    return { view: viewGame };
  }

  w.Game = { registerView: registerView, handleBack: handleBack, setSeg: setSeg, enter: enter, catalogSize: function () { return catalog().list.length; }, rates: rates };
})(window);
