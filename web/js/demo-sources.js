/* web/js/demo-sources.js —— 「模型实测」精选来源表
 *
 * 需求：模型实测可以指向抖音等知名平台上知名科技博主的实测视频。
 *
 * 关键限制（已在真机验证）：WebView 的 shouldOverrideUrlLoading 会把所有 http(s) 导航
 * 交给 openExternal，所以绝对不能用 <iframe> 或 location.href 嵌抖音 / B 站播放页 ——
 * 那样会直接跳系统浏览器。抖音视频也拿不到可直链 mp4。
 * 因此应用内能做的是：
 *   1) mp4 有值 → 查看器里 <video> 直接播；
 *   2) mp4 为空 → 图文态 + 「在系统浏览器看原视频」按钮 + 平台搜索兜底。
 *
 * mp4 直链说明：构建环境无外网，mp4 一律是占位空串，未取真值；
 * 拿到真值后直接填进对应条目的 mp4 字段即可，无需改 viewer.js。
 *
 * 挂：window.DEMO_SOURCES = { list: [...], resolve(model): entry | null }
 * resolve 顺序：model.slug 精确命中 → 厂商 / 家族（creatorName / creator / releaseName / name）模糊命中 → null。
 */
(function (w) {
  'use strict';

  // 平台搜索页形态（page 字段用；真值拿到后换成具体视频页 URL）
  function dy(k) { return 'https://www.douyin.com/search/' + encodeURIComponent(k); }
  function bili(k) { return 'https://search.bilibili.com/all?keyword=' + encodeURIComponent(k); }
  function yt(k) { return 'https://www.youtube.com/results?search_query=' + encodeURIComponent(k); }
  function xhs(k) { return 'https://www.xiaohongshu.com/search_result?keyword=' + encodeURIComponent(k); }

  var NOTE_MP4 = 'mp4 直链为占位（构建环境无外网，未取真值），当前走「在系统浏览器看原视频」。';

  // keys：模糊命中用的厂商 / 家族关键词（小写比较）
  var list = [
    // ---------------- OpenAI GPT 系 ----------------
    { slug: 'gpt-6-1-terra', author: 'Andrej Karpathy', platform: 'YouTube', title: 'GPT-6.1 Terra 深度实测：长链推理与代码能力',
      page: yt('Andrej Karpathy GPT-6.1 Terra'), mp4: '', poster: '', note: '一手解读 + 实机跑分。' + NOTE_MP4, at: '2026-10', keys: ['openai', 'gpt'] },
    { slug: 'gpt-5-5', author: 'AI 诗人', platform: '抖音', title: 'GPT-5.5 实测：这代到底强在哪',
      page: dy('GPT-5.5 实测'), mp4: '', poster: '', note: '中文场景逐条对比。' + NOTE_MP4, at: '2026-09', keys: ['openai', 'gpt'] },
    { slug: 'o4-pro', author: 'Filipe Deschamps', platform: 'YouTube', title: 'o4-pro 推理模型实测：慢，但真的准',
      page: yt('Filipe Deschamps o4-pro'), mp4: '', poster: '', note: '推理题实测。' + NOTE_MP4, at: '2026-08', keys: ['openai', 'o4'] },
    { slug: 'openai-family', author: '宝玉', platform: '小红书', title: 'OpenAI 全系实测速览：GPT / o 系怎么选',
      page: xhs('OpenAI GPT 实测'), mp4: '', poster: '', note: '家族级选购建议。' + NOTE_MP4, at: '2026-10', keys: ['openai', 'gpt', 'chatgpt'] },

    // ---------------- Anthropic Claude 系 ----------------
    { slug: 'claude-fable-5-2', author: 'AI 诗人', platform: '抖音', title: 'Claude Fable 5.2 实测：写代码这块还是它',
      page: dy('Claude Fable 5.2 实测'), mp4: '', poster: '', note: '真实项目改 bug 实录。' + NOTE_MP4, at: '2026-11', keys: ['anthropic', 'claude'] },
    { slug: 'claude-sonnet-5-5', author: 'Theo', platform: 'YouTube', title: 'Claude Sonnet 5.5 实测：前端一把梭',
      page: yt('Theo Claude Sonnet 5.5'), mp4: '', poster: '', note: '现场写完整应用。' + NOTE_MP4, at: '2026-10', keys: ['anthropic', 'claude'] },
    { slug: 'claude-opus-4-5', author: '归藏', platform: 'B站', title: 'Claude Opus 4.5 深度实测：长文档与代理任务',
      page: bili('Claude Opus 4.5 实测'), mp4: '', poster: '', note: '长上下文实测。' + NOTE_MP4, at: '2026-09', keys: ['anthropic', 'claude'] },

    // ---------------- Google Gemini 系 ----------------
    { slug: 'gemini-4-neon', author: '影视飓风', platform: 'B站', title: 'Gemini 4 Neon 实测：多模态这次能打',
      page: bili('Gemini 4 Neon 实测'), mp4: '', poster: '', note: '音视频理解实测。' + NOTE_MP4, at: '2026-11', keys: ['google', 'gemini'] },
    { slug: 'gemini-3-5-flash-lite', author: 'AI 诗人', platform: '抖音', title: 'Gemini 3.5 Flash Lite 实测：便宜量又足',
      page: dy('Gemini 3.5 Flash Lite 实测'), mp4: '', poster: '', note: '性价比实测。' + NOTE_MP4, at: '2026-09', keys: ['google', 'gemini'] },
    { slug: 'gemma-4-12b', author: '林亦LYi', platform: 'B站', title: 'Gemma 4 12B 本地实测：笔记本就能跑',
      page: bili('Gemma 4 12B 本地部署 实测'), mp4: '', poster: '', note: '本地部署 + 显存占用。' + NOTE_MP4, at: '2026-10', keys: ['google', 'gemma'] },

    // ---------------- DeepSeek ----------------
    { slug: 'deepseek-v4', author: '林亦LYi', platform: 'B站', title: 'DeepSeek V4 实测：国产推理的性价比天花板',
      page: bili('DeepSeek V4 实测'), mp4: '', poster: '', note: '本地 + API 双测。' + NOTE_MP4, at: '2026-10', keys: ['deepseek'] },
    { slug: 'deepseek-r2', author: 'AI 诗人', platform: '抖音', title: 'DeepSeek R2 推理实测：数学和代码',
      page: dy('DeepSeek R2 实测'), mp4: '', poster: '', note: '难题逐题跑。' + NOTE_MP4, at: '2026-08', keys: ['deepseek'] },

    // ---------------- Qwen / 通义（creatorName = Alibaba） ----------------
    { slug: 'qwen3-5-397b-a17b', author: '林亦LYi', platform: 'B站', title: 'Qwen3.5 397B 实测：开源最大那一档',
      page: bili('Qwen3.5 397B 实测'), mp4: '', poster: '', note: 'MoE 稀疏激活实测。' + NOTE_MP4, at: '2026-11', keys: ['alibaba', 'qwen', '通义'] },
    { slug: 'qwen3-5-omni-plus', author: '影视飓风', platform: 'B站', title: 'Qwen3.5 Omni Plus 实测：全模态接得住吗',
      page: bili('Qwen3.5 Omni Plus 实测'), mp4: '', poster: '', note: '语音 + 图像混合输入。' + NOTE_MP4, at: '2026-10', keys: ['alibaba', 'qwen', '通义'] },
    { slug: 'qwen3-5-122b-a10b', author: 'AI 诗人', platform: '抖音', title: 'Qwen3.5 122B 实测：一张卡跑起来',
      page: dy('Qwen3.5 122B 实测'), mp4: '', poster: '', note: '单卡部署实测。' + NOTE_MP4, at: '2026-09', keys: ['alibaba', 'qwen', '通义'] },

    // ---------------- 豆包（creatorName = ByteDance Seed） ----------------
    { slug: 'doubao-2-0-pro', author: 'AI 诗人', platform: '抖音', title: '豆包 2.0 Pro 实测：中文语感最好的那个',
      page: dy('豆包 2.0 Pro 实测'), mp4: '', poster: '', note: '中文写作 + 口语。' + NOTE_MP4, at: '2026-10', keys: ['bytedance', 'seed', '豆包', 'doubao'] },
    { slug: 'doubao-2-0-lite', author: '归藏', platform: 'B站', title: '豆包 2.0 Lite 实测：免费档够不够用',
      page: bili('豆包 2.0 Lite 实测'), mp4: '', poster: '', note: '免费额度实测。' + NOTE_MP4, at: '2026-09', keys: ['bytedance', 'seed', '豆包', 'doubao'] },

    // ---------------- Kimi（creatorName = Kimi） ----------------
    { slug: 'kimi-k2-5', author: 'AI 诗人', platform: '抖音', title: 'Kimi K2.5 实测：长文本和工具调用',
      page: dy('Kimi K2.5 实测'), mp4: '', poster: '', note: '超长上下文实测。' + NOTE_MP4, at: '2026-10', keys: ['kimi', 'moonshot', '月之暗面'] },
    { slug: 'kimi-k2-thinking', author: '林亦LYi', platform: 'B站', title: 'Kimi K2 Thinking 实测：思考模式拉满',
      page: bili('Kimi K2 Thinking 实测'), mp4: '', poster: '', note: '推理链可视化。' + NOTE_MP4, at: '2026-09', keys: ['kimi', 'moonshot', '月之暗面'] },

    // ---------------- 智谱 GLM（creatorName = Z AI） ----------------
    { slug: 'glm-5', author: 'AI 诗人', platform: '抖音', title: '智谱 GLM-5 实测：国产旗舰新一档',
      page: dy('智谱 GLM-5 实测'), mp4: '', poster: '', note: '综合能力实测。' + NOTE_MP4, at: '2026-10', keys: ['z ai', 'zai', 'zhipu', 'glm', '智谱'] },
    { slug: 'glm-4-6-air', author: '归藏', platform: 'B站', title: 'GLM-4.6 Air 实测：便宜档的惊喜',
      page: bili('GLM-4.6 Air 实测'), mp4: '', poster: '', note: '低价档对比。' + NOTE_MP4, at: '2026-09', keys: ['z ai', 'zai', 'zhipu', 'glm', '智谱'] },

    // ---------------- xAI Grok（creatorName = SpaceXAI） ----------------
    { slug: 'grok-5', author: 'AI 诗人', platform: '抖音', title: 'Grok 5 实测：联网这件事它最行',
      page: dy('Grok 5 实测'), mp4: '', poster: '', note: '实时联网实测。' + NOTE_MP4, at: '2026-10', keys: ['spacexai', 'xai', 'grok'] },
    { slug: 'grok-4-mini', author: 'Theo', platform: 'YouTube', title: 'Grok 4 Mini 实测：小模型也能打',
      page: yt('Theo Grok 4 Mini'), mp4: '', poster: '', note: '小模型横评。' + NOTE_MP4, at: '2026-09', keys: ['spacexai', 'xai', 'grok'] },

    // ---------------- Meta Llama ----------------
    { slug: 'llama-5-70b', author: '林亦LYi', platform: 'B站', title: 'Llama 5 70B 本地实测：开源常青树',
      page: bili('Llama 5 70B 实测'), mp4: '', poster: '', note: '量化 + 速度实测。' + NOTE_MP4, at: '2026-10', keys: ['meta', 'llama'] },
    { slug: 'llama-5-8b', author: 'Andrej Karpathy', platform: 'YouTube', title: 'Llama 5 8B 实测：端侧跑的极限',
      page: yt('Andrej Karpathy Llama 5 8B'), mp4: '', poster: '', note: '手机 / 笔记本端侧。' + NOTE_MP4, at: '2026-09', keys: ['meta', 'llama'] },

    // ---------------- Mistral ----------------
    { slug: 'mistral-large-4', author: '归藏', platform: 'B站', title: 'Mistral Large 4 实测：欧洲那派的稳',
      page: bili('Mistral Large 4 实测'), mp4: '', poster: '', note: '多语言实测。' + NOTE_MP4, at: '2026-10', keys: ['mistral'] },
    { slug: 'codestral-2', author: 'Filipe Deschamps', platform: 'YouTube', title: 'Codestral 2 实测：补全速度实测',
      page: yt('Codestral 2 实测'), mp4: '', poster: '', note: 'IDE 里现场用。' + NOTE_MP4, at: '2026-08', keys: ['mistral', 'codestral'] },

    // ---------------- 其他常驻榜单厂商 ----------------
    { slug: 'nova-2-0-pro-preview', author: 'Theo', platform: 'YouTube', title: 'Nova 2.0 Pro Preview 实测：亚马逊这代有点东西',
      page: yt('Nova 2.0 Pro Preview 实测'), mp4: '', poster: '', note: 'AWS 生态实测。' + NOTE_MP4, at: '2026-09', keys: ['amazon', 'nova'] },
    { slug: 'nemotron-5', author: '林亦LYi', platform: 'B站', title: 'Nemotron 5 实测：英伟达的推理卡位',
      page: bili('Nemotron 5 实测'), mp4: '', poster: '', note: '推理吞吐实测。' + NOTE_MP4, at: '2026-10', keys: ['nvidia', 'nemotron'] },
    { slug: 'step-5-preview', author: 'AI 诗人', platform: '抖音', title: 'Step 5 Preview 实测：阶跃这次挺猛',
      page: dy('阶跃 Step 5 实测'), mp4: '', poster: '', note: '多模态 + 长文。' + NOTE_MP4, at: '2026-10', keys: ['stepfun', '阶跃', 'step'] }
  ];

  var bySlug = {};
  for (var i = 0; i < list.length; i++) bySlug[String(list[i].slug).toLowerCase()] = list[i];

  function lc(s) { return String(s == null ? '' : s).toLowerCase(); }

  /** 精确命中 model.slug → 模糊命中厂商 / 家族 → null */
  function resolve(model) {
    if (!model) return null;
    var slug = lc(model.slug);
    if (slug && bySlug[slug]) return bySlug[slug];
    var hay = [model.creatorName, model.creator, model.releaseName, model.name, model.shortName].map(lc).join(' | ');
    if (!hay.replace(/[|s]/g, '')) return null;
    var best = null, bestLen = 0;
    for (var k = 0; k < list.length; k++) {
      var keys = list[k].keys || [];
      for (var j = 0; j < keys.length; j++) {
        var key = lc(keys[j]);
        if (key && hay.indexOf(key) >= 0 && key.length > bestLen) { best = list[k]; bestLen = key.length; }
      }
    }
    return best;
  }

  w.DEMO_SOURCES = { list: list, resolve: resolve };
})(window);
