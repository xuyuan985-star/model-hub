/* px-bg.js — 卡面 / 卡背 / 详情页背景图登记表（由 tools/gen-bg.mjs 生成 / 刷新，手改会被覆盖）
 *
 * 表一 PX_BG（卡面 + 详情页卡图区共用）：key 规则与 game.js 的 bgImg(m) 完全一致
 *     key = pxFamily(m).toLowerCase() + '-' + m.rarity
 * 例：pxFamily → 'Gemini'、rarity → 'SSR'  =>  key = 'gemini-SSR'
 *     pxFamily → 'ChatGPT'、rarity → 'R'   =>  key = 'chatgpt-R'
 * 家族共 7 个（pxFamily 可能返回的全部取值）：
 *   ChatGPT / Claude / DeepSeek / Doubao / GPT / Gemini / Qwen
 * 稀有度 4 个：R / SR / SSR / UR  =>  完整清单 7 × 4 = 28 个 key
 *
 * 表二 PX_BG_BACK（卡背底纹）：key = 'back-' + rarity，共 4 个。
 * 卡背是深色实物卡纸，底纹只按稀有度分档（家族色由 game-art.js 的程序化纹样负责）。
 *
 * 值 = 该 key 的图片扩展名（'png' | 'jpg' | 'webp'），对应文件：
 *     web/assets/bg/<key>.<ext>
 * game.js / game-art.js 只在登记表里查得到时才输出 <img>，所以没登记的组合
 * 既不会发请求、也不会刷 404，卡面继续用 SVG 背景、卡背继续用程序化纹样。
 *
 * 表结构：正式表 + 计划表成对读
 *   PX_BG / PX_BG_BACK            正式表（gen-bg.mjs 跑完自动回填）
 *   PX_BG_PLAN / PX_BG_BACK_PLAN  计划表（全部 key 列出来，值为 null 表示还没生成）
 *   PX_BG_KEYS() / PX_BG_BACK_KEYS() 返回计划表里的全部 key（生成脚本 / 自测用）
 */
(function (w) {
  'use strict';
  var FAMS = ['ChatGPT', 'Claude', 'DeepSeek', 'Doubao', 'GPT', 'Gemini', 'Qwen'];
  var RARS = ['R', 'SR', 'SSR', 'UR'];

  // 按 bgImg() 的规则拼 key：家族小写 + '-' + 稀有度（原样大小写）
  function bgKey(fam, rarity) {
    return String(fam || '').toLowerCase() + '-' + String(rarity || '');
  }
  // 卡背底纹的 key：back-<稀有度>
  function backKey(rarity) { return 'back-' + String(rarity || ''); }

  var plan = {}, backPlan = {};
  FAMS.forEach(function (f) {
    RARS.forEach(function (r) { plan[bgKey(f, r)] = null; });
  });
  RARS.forEach(function (r) { backPlan[backKey(r)] = null; });

  /* PX_BG:BEGIN —— 由 tools/gen-bg.mjs 回填，手改会被覆盖 */
  w.PX_BG = {
    'chatgpt-R': 'webp',
    'chatgpt-SR': 'webp',
    'chatgpt-SSR': 'webp',
    'chatgpt-UR': 'webp',
    'claude-R': 'webp',
    'claude-SR': 'webp',
    'claude-SSR': 'webp',
    'claude-UR': 'webp',
    'deepseek-R': 'webp',
    'deepseek-SR': 'webp',
    'deepseek-SSR': 'webp',
    'deepseek-UR': 'webp',
    'doubao-R': 'webp',
    'doubao-SR': 'webp',
    'doubao-SSR': 'webp',
    'doubao-UR': 'webp',
    'gpt-R': 'webp',
    'gpt-SR': 'webp',
    'gpt-SSR': 'webp',
    'gpt-UR': 'webp',
    'gemini-R': 'webp',
    'gemini-SR': 'webp',
    'gemini-SSR': 'webp',
    'gemini-UR': 'webp',
    'qwen-R': 'webp',
    'qwen-SR': 'webp',
    'qwen-SSR': 'webp',
    'qwen-UR': 'webp'
  };
  /* PX_BG:END */

  /* PX_BG_BACK:BEGIN —— 由 tools/gen-bg.mjs 回填，手改会被覆盖 */
  w.PX_BG_BACK = {
    'back-R': 'webp',
    'back-SR': 'webp',
    'back-SSR': 'webp',
    'back-UR': 'webp'
  };
  /* PX_BG_BACK:END */

  /* PX_CARD —— 卡面 / 详情 / 图鉴共用的 Seedream 立绘登记表（web/assets/cards/<key>.<ext>）。
   * key 规则与 bgImg()/cardImg() 完全一致：pxFamily(m).toLowerCase() + '-' + m.rarity。
   * 登记表放在 PX_BG:BEGIN/END 标记段之外，tools/gen-bg.mjs 的回填不会动它。
   * game.js 只在登记命中时才输出 <img>，没登记的组合既不发请求也不刷 404。 */
  /* PX_CARD:BEGIN —— 由 tools/gen-card.mjs（art-card）回填，手改会被覆盖 */
  w.PX_CARD = {};
  /* PX_CARD:END */

  /* PX_PACK —— 卡包实拍封面登记表（web/assets/pack/body/pack-<key>.<ext>，已裁掉影棚背景的袋身本体）。
   * key 就是卡包类型：basic / sr / ssr / ur / v。架子上的小卡包走 web/assets/pack/thumb/ 同名文件。
   * 登记表放在 PX_BG:BEGIN/END 标记段之外，tools/gen-bg.mjs 的回填不会动它。
   * game.js 的 packArt() / packArtThumb() 只在登记命中时才输出 <img>，否则退回程序化 SVG 印花，不刷 404。 */
  /* PX_PACK:BEGIN —— 由 tools/gen-pack.mjs（art-pack）回填，手改会被覆盖 */
  w.PX_PACK = {
    'basic': 'webp', 'sr': 'webp', 'ssr': 'webp', 'ur': 'webp', 'v': 'webp'
  };
  /* PX_PACK:END */
  w.PX_PACK_PLAN = { basic: null, sr: null, ssr: null, ur: null, v: null };
  w.PX_PACK_KEYS = function () { return Object.keys(w.PX_PACK_PLAN); };
  w.PX_CARD_PLAN = {};
  FAMS.forEach(function (f) { RARS.forEach(function (r) { w.PX_CARD_PLAN[bgKey(f, r)] = null; }); });
  w.PX_CARD_KEYS = function () { return Object.keys(w.PX_CARD_PLAN); };
  w.PX_BG_PLAN = plan;
  w.PX_BG_BACK_PLAN = backPlan;
  w.PX_BG_KEY = bgKey;
  w.PX_BG_BACK_KEY = backKey;
  w.PX_BG_FAMS = FAMS;
  w.PX_BG_RARS = RARS;
  w.PX_BG_KEYS = function () { return Object.keys(plan); };
  w.PX_BG_BACK_KEYS = function () { return Object.keys(backPlan); };

/* PX_VCARD:BEGIN —— 按模型 key 索引的补图登记（只补「形象对不上」与「完全没有形象」两类；
   像素小人 web/assets/px/** 与家族立绘 web/assets/cards/** 一律不受影响） */
w.PX_VCARD = {
 "Muse Wonder Full": "muse-wonder-full",
 "Muse Wonder": "muse-wonder",
 "Muse Ember 1.1": "muse-ember-1-1",
 "Amazon Ergo": "amazon-ergo",
 "Tencent Hy4": "tencent-hy4",
 "Muse Spark Open": "muse-spark-open",
 "Tencent Hy4 Flash": "tencent-hy4-flash",
 "Nemotron 3.5 Super VL": "nemotron-3-5-super-vl",
 "Nemotron 3 Ultra 550B A55B": "nemotron-3-ultra-550b-a55b",
 "Muse Glimmer": "muse-glimmer",
 "Nemotron 3.5 Lightning": "nemotron-3-5-lightning",
 "NVIDIA Nemotron 3 Nano 4B": "nvidia-nemotron-3-nano-4b",
 "t2i:19495b13-2819-4280-a705-97b7700687d5": "t2i-19495b13-2819-4280-a705-97b7700687d5",
 "t2i:5d931c2e-797e-406e-8eb9-83ce18b5710c": "t2i-5d931c2e-797e-406e-8eb9-83ce18b5710c",
 "t2i:03e11c81-0db5-4eb2-934e-0a91d6138276": "t2i-03e11c81-0db5-4eb2-934e-0a91d6138276",
 "t2i:0a7b7bb4-caa5-4334-aff3-57ad2bdead0d": "t2i-0a7b7bb4-caa5-4334-aff3-57ad2bdead0d",
 "t2i:daa01918-0450-4825-992a-eade1f981683": "t2i-daa01918-0450-4825-992a-eade1f981683",
 "t2i:3f8a2d6b-9c4e-4f1a-b7d2-8e5a0c3d71f9": "t2i-3f8a2d6b-9c4e-4f1a-b7d2-8e5a0c3d71f9",
 "t2i:503fdcd1-5895-4145-8484-1ab301320f6d": "t2i-503fdcd1-5895-4145-8484-1ab301320f6d",
 "t2i:e23a6328-1441-4633-b53c-bb2c40c5a647": "t2i-e23a6328-1441-4633-b53c-bb2c40c5a647",
 "t2i:3ab1625b-0838-4314-a684-3d34328dfe65": "t2i-3ab1625b-0838-4314-a684-3d34328dfe65",
 "t2i:498395f7-5cde-4443-9f05-1dfc164caa6f": "t2i-498395f7-5cde-4443-9f05-1dfc164caa6f",
 "t2i:a972f679-3043-42fd-a8d2-a866b5acb516": "t2i-a972f679-3043-42fd-a8d2-a866b5acb516",
 "t2i:ac3abb25-ef1d-43be-967e-9cd48d9d786a": "t2i-ac3abb25-ef1d-43be-967e-9cd48d9d786a",
 "t2i:f703abde-dd2d-4d74-8c2e-32f15528eda6": "t2i-f703abde-dd2d-4d74-8c2e-32f15528eda6",
 "Nova 2.0 Pro Preview": "nova-2-0-pro-preview",
 "Nova 2.0 Omni": "nova-2-0-omni",
 "Nova Premier": "nova-premier",
 "Nova 2.0 Lite": "nova-2-0-lite",
 "Nemotron 3.5 Bolt E4B (Q4_K_M)": "nemotron-3-5-bolt-e4b-q4-k-m",
 "Nemotron 3.5 Bolt 74B-A9B": "nemotron-3-5-bolt-74b-a9b",
 "MAI Code 2": "mai-code-2",
 "MAI Code 2.1": "mai-code-2-1",
 "Nemotron Cascade 2 30B A3B": "nemotron-cascade-2-30b-a3b",
 "Nemotron 3 Nano Omni 30B A3B Reasoning": "nemotron-3-nano-omni-30b-a3b-reasoning",
 "Phi-4": "phi-4",
 "Nova Micro": "nova-micro",
 "Phi-4 Multimodal Instruct": "phi-4-multimodal-instruct",
 "NVIDIA Nemotron 3 Nano 30B A3B": "nvidia-nemotron-3-nano-30b-a3b",
 "Phi-4 Mini Instruct": "phi-4-mini-instruct",
 "Nemotron 3.5 Bolt E4B 4GB": "nemotron-3-5-bolt-e4b-4gb",
 "NVIDIA Nemotron Nano 12B v2 VL": "nvidia-nemotron-nano-12b-v2-vl",
 "NVIDIA Nemotron Nano 9B V2": "nvidia-nemotron-nano-9b-v2",
 "blue-lm-50b": "blue-lm-50b",
 "orca-2": "orca-2",
 "wizardlm-13b": "wizardlm-13b",
 "opt-13b": "opt-13b",
 "opt-1.3b": "opt-1-3b",
 "phi-2": "phi-2",
 "phi-1": "phi-1",
 "orca-1": "orca-1",
 "openchat-3-5": "openchat-3-5",
 "starling-7b-alpha": "starling-7b-alpha",
 "orca-mini-7b": "orca-mini-7b",
 "phi-3-5-mini": "phi-3-5-mini",
 "hunyuan-large": "hunyuan-large",
 "roberta-large": "roberta-large",
 "deberta-v3": "deberta-v3",
 "nemotron-4-340b": "nemotron-4-340b",
 "phi-4-14b": "phi-4-14b",
 "musicgen-large": "musicgen-large",
 "hunyuanvideo": "hunyuanvideo",
 "t2i:9d1bf57a-e701-4583-963a-81d0146e0a99": "t2i-9d1bf57a-e701-4583-963a-81d0146e0a99",
 "t2i:b0751958-4d0b-4fda-a056-efeb47fa076d": "t2i-b0751958-4d0b-4fda-a056-efeb47fa076d",
 "t2i:c1c59bcb-5836-4bd0-aac8-09fdee960eec": "t2i-c1c59bcb-5836-4bd0-aac8-09fdee960eec",
 "t2i:5724146e-3b38-4387-9814-6c45a22aff75": "t2i-5724146e-3b38-4387-9814-6c45a22aff75",
 "t2i:952cb4e8-6155-45f4-a653-f426669cf80a": "t2i-952cb4e8-6155-45f4-a653-f426669cf80a",
 "t2i:2fcb2223-b343-48c5-b6ed-31bdc0e0678c": "t2i-2fcb2223-b343-48c5-b6ed-31bdc0e0678c",
 "t2i:5aa06cdc-2d14-44d2-ae75-cd1230bca9f7": "t2i-5aa06cdc-2d14-44d2-ae75-cd1230bca9f7",
 "t2i:4f4bff18-e48f-4f7f-aa6b-94e9a9a11b68": "t2i-4f4bff18-e48f-4f7f-aa6b-94e9a9a11b68",
 "t2i:e633cd0c-68a3-4c73-a020-98e2d75a03a6": "t2i-e633cd0c-68a3-4c73-a020-98e2d75a03a6",
 "t2i:a71a9c1d-a20f-4237-8e36-8a58558e2edc": "t2i-a71a9c1d-a20f-4237-8e36-8a58558e2edc",
 "t2i:e2201d15-3e29-48c6-89ba-e63ccf3dde15": "t2i-e2201d15-3e29-48c6-89ba-e63ccf3dde15",
 "t2i:f625feda-2695-40cc-ba87-a5e65b914021": "t2i-f625feda-2695-40cc-ba87-a5e65b914021",
 "t2i:1308be83-54a3-4284-880e-bd31996a9225": "t2i-1308be83-54a3-4284-880e-bd31996a9225",
 "t2i:4ead8ffd-aa90-4fab-93f3-d3f4495657f8": "t2i-4ead8ffd-aa90-4fab-93f3-d3f4495657f8",
 "t2i:6a398b55-7f36-4039-bbbf-2045ef8ab525": "t2i-6a398b55-7f36-4039-bbbf-2045ef8ab525",
 "t2i:b461c47d-a141-4f70-8ed1-c42f808ee44c": "t2i-b461c47d-a141-4f70-8ed1-c42f808ee44c",
 "t2i:8358ca21-5c7b-48f2-9b26-a1a1fa770f46": "t2i-8358ca21-5c7b-48f2-9b26-a1a1fa770f46",
 "t2i:01ec8e55-dad9-4e6f-9036-e1da2a5226b6": "t2i-01ec8e55-dad9-4e6f-9036-e1da2a5226b6",
 "t2i:18874791-11a3-4cb7-bc0e-6ca10138eec7": "t2i-18874791-11a3-4cb7-bc0e-6ca10138eec7",
 "t2i:ffb60b61-95c2-414d-a4d1-7070e2daad59": "t2i-ffb60b61-95c2-414d-a4d1-7070e2daad59",
 "t2i:df44f7b5-8035-4a99-a0bb-ff22149d0464": "t2i-df44f7b5-8035-4a99-a0bb-ff22149d0464",
 "t2i:6cd594e7-1871-45e2-a33d-dc73fd4aac11": "t2i-6cd594e7-1871-45e2-a33d-dc73fd4aac11",
 "t2i:db7a9087-0b50-41f8-ac41-fb48db3aa459": "t2i-db7a9087-0b50-41f8-ac41-fb48db3aa459",
 "t2i:fe1a6e08-b922-4996-b029-4601b8248806": "t2i-fe1a6e08-b922-4996-b029-4601b8248806",
 "t2i:9a73193a-8830-4fa8-98f4-0230cd749914": "t2i-9a73193a-8830-4fa8-98f4-0230cd749914",
 "t2i:16ecb9ee-9d8d-4151-a9f6-e6ef2aa12d26": "t2i-16ecb9ee-9d8d-4151-a9f6-e6ef2aa12d26",
 "t2i:740929c5-09b6-4a81-b98e-00e903e27d84": "t2i-740929c5-09b6-4a81-b98e-00e903e27d84",
 "t2i:c1843eeb-10df-475b-b966-b3d2f203903f": "t2i-c1843eeb-10df-475b-b966-b3d2f203903f",
 "t2i:0413f436-9aa3-4f92-aa34-9432841c1830": "t2i-0413f436-9aa3-4f92-aa34-9432841c1830",
 "t2i:5eb8a48a-334c-4770-b722-3bf5a1842c12": "t2i-5eb8a48a-334c-4770-b722-3bf5a1842c12",
 "t2i:d74e176c-b2ca-4132-b641-fc4932c2314d": "t2i-d74e176c-b2ca-4132-b641-fc4932c2314d",
 "t2i:a7537dba-f8c0-4e26-9693-c593a69a3db8": "t2i-a7537dba-f8c0-4e26-9693-c593a69a3db8",
 "t2i:d5a99ffc-7fb6-48c3-8543-75c4c07706f0": "t2i-d5a99ffc-7fb6-48c3-8543-75c4c07706f0",
 "t2i:2106ec2e-158c-4978-82e0-9049e3d8d90f": "t2i-2106ec2e-158c-4978-82e0-9049e3d8d90f",
 "t2i:3a03722d-32c0-44f3-adde-188c51b639f1": "t2i-3a03722d-32c0-44f3-adde-188c51b639f1",
 "t2i:e2fa2f78-4a0c-4e2f-b3cf-53d213a18872": "t2i-e2fa2f78-4a0c-4e2f-b3cf-53d213a18872",
 "t2i:6443510e-aedc-423b-9a16-478534b16269": "t2i-6443510e-aedc-423b-9a16-478534b16269",
 "t2i:42f6daca-7146-4620-8977-d190d7fac51a": "t2i-42f6daca-7146-4620-8977-d190d7fac51a",
 "t2i:d77cfc0a-2fa1-4f8e-9f7f-a666b348b1e9": "t2i-d77cfc0a-2fa1-4f8e-9f7f-a666b348b1e9",
 "t2v:7d09c27a-0875-438a-bd01-0e6b515f45da": "t2v-7d09c27a-0875-438a-bd01-0e6b515f45da",
 "t2v:48635dd3-c2f3-400e-b739-49a29c61c0ad": "t2v-48635dd3-c2f3-400e-b739-49a29c61c0ad",
 "t2v:d7018295-eeba-4a37-9be0-63d5a60b6070": "t2v-d7018295-eeba-4a37-9be0-63d5a60b6070",
 "t2v:d55f3c1f-f2c8-4093-aeab-7d8816f6aae7": "t2v-d55f3c1f-f2c8-4093-aeab-7d8816f6aae7",
 "t2v:a7f0b4bb-703a-4563-a318-c6644415cae9": "t2v-a7f0b4bb-703a-4563-a318-c6644415cae9",
 "t2v:af7808f7-e0bf-4832-9e2e-65c036899b95": "t2v-af7808f7-e0bf-4832-9e2e-65c036899b95",
 "t2v:3fcc695a-8e84-463e-8bae-5344f6806853": "t2v-3fcc695a-8e84-463e-8bae-5344f6806853",
 "t2v:19004fef-bfc0-43c4-b9bb-a7a101e322a7": "t2v-19004fef-bfc0-43c4-b9bb-a7a101e322a7",
 "t2v:b0e23926-7240-4277-8480-b3f12c12251b": "t2v-b0e23926-7240-4277-8480-b3f12c12251b",
 "t2v:58ced33a-e967-4ed9-8d78-2f1eb30f4972": "t2v-58ced33a-e967-4ed9-8d78-2f1eb30f4972",
 "t2v:b473ac8b-88db-480f-b12e-2a67f37ee216": "t2v-b473ac8b-88db-480f-b12e-2a67f37ee216",
 "t2v:eded0137-413c-4980-9a0f-b3d14607949b": "t2v-eded0137-413c-4980-9a0f-b3d14607949b",
 "t2v:9c5d1fd6-5bf2-4fee-9af5-22c9e09febf3": "t2v-9c5d1fd6-5bf2-4fee-9af5-22c9e09febf3",
 "t2v:0c062f7b-ef60-484b-b9a6-8f5b6abeee49": "t2v-0c062f7b-ef60-484b-b9a6-8f5b6abeee49",
 "t2v:d9945614-fbf2-479a-bcc3-ce067030fcbd": "t2v-d9945614-fbf2-479a-bcc3-ce067030fcbd",
 "t2v:553f28a1-95de-4991-9084-d9275d862f68": "t2v-553f28a1-95de-4991-9084-d9275d862f68",
 "t2v:d149ad95-b3b2-4d23-8611-07a84c1a0e7f": "t2v-d149ad95-b3b2-4d23-8611-07a84c1a0e7f",
 "t2v:9b3e12f0-45fb-41af-9562-8d914a8d6a61": "t2v-9b3e12f0-45fb-41af-9562-8d914a8d6a61",
 "t2v:b5343afd-4bff-4e97-99fc-1e2edf2e8eb1": "t2v-b5343afd-4bff-4e97-99fc-1e2edf2e8eb1",
 "t2v:791ff10c-594f-418b-9c1a-39313784d759": "t2v-791ff10c-594f-418b-9c1a-39313784d759",
 "t2v:d7c0367f-1adf-40ec-8195-5c5d1906efa8": "t2v-d7c0367f-1adf-40ec-8195-5c5d1906efa8",
 "t2v:043f0cb2-3565-45ad-bf78-7e2de8288e94": "t2v-043f0cb2-3565-45ad-bf78-7e2de8288e94",
 "t2v:c783d9aa-c387-4f44-b371-563fd9bab06d": "t2v-c783d9aa-c387-4f44-b371-563fd9bab06d",
 "t2v:40f64093-99b7-4e9b-9705-651fc5b436c4": "t2v-40f64093-99b7-4e9b-9705-651fc5b436c4",
 "t2v:5d1c9eec-f7e5-46cd-b538-653c3f389803": "t2v-5d1c9eec-f7e5-46cd-b538-653c3f389803",
 "Step 5": "step-5",
 "Ling 3.2 Flash": "ling-3-2-flash",
 "Beam 2.0 (Pre-RL Checkpoint)": "beam-2-0-pre-rl-checkpoint",
 "Inkling 2 Small": "inkling-2-small",
 "MiMo-V2.6-Pro": "mimo-v2-6-pro",
 "MiMo-V2.6-Flash": "mimo-v2-6-flash",
 "Solar Mini 4.5": "solar-mini-4-5",
 "Agnes 2.5 Pro Theta": "agnes-2-5-pro-theta",
 "Ling-3.2-air": "ling-3-2-air",
 "Quasar 1.2 358B": "quasar-1-2-358b",
 "Nanbeige4.3-33B": "nanbeige4-3-33b",
 "Inkling 2 Mini": "inkling-2-mini",
 "JT-4.1 Flash 236B A21B": "jt-4-1-flash-236b-a21b",
 "K2 Horizon 375B A23B": "k2-horizon-375b-a23b",
 "Beam 1.0": "beam-1-0",
 "Nanbeige4.3-3B": "nanbeige4-3-3b",
 "Solar Pro 4": "solar-pro-4",
 "K2 Horizon 32B": "k2-horizon-32b",
 "K2 Horizon MoVA 36B A4B": "k2-horizon-mova-36b-a4b",
 "Apodex 1.1": "apodex-1-1",
 "MiniCPM5-15B-A2.5B": "minicpm5-15b-a2-5b",
 "K2 Horizon 7B": "k2-horizon-7b",
 "K2 Horizon 3.7B": "k2-horizon-3-7b",
 "K-EXAONE 2.0": "k-exaone-2-0",
 "Command A+": "command-a",
 "LFM3-1.7B": "lfm3-1-7b",
 "North Mini Code": "north-mini-code",
 "K2 Horizon 0.9B": "k2-horizon-0-9b",
 "LFM3-VL-2B": "lfm3-vl-2b",
 "t2i:735df01c-b832-43c4-a267-5633dc2d7f91": "t2i-735df01c-b832-43c4-a267-5633dc2d7f91",
 "t2i:a035e463-270c-4ad4-aa7e-d31509b300f7": "t2i-a035e463-270c-4ad4-aa7e-d31509b300f7",
 "t2v:5518540d-d1bc-48cc-9ad3-8f20769c021e": "t2v-5518540d-d1bc-48cc-9ad3-8f20769c021e",
 "Quasar 438B": "quasar-438b",
 "LingSante-3.1-flash": "lingsante-3-1-flash",
 "LongCat 2.0": "longcat-2-0",
 "Solar Open2 250B": "solar-open2-250b",
 "Trinity Large Thinking": "trinity-large-thinking",
 "Ling-3.0-flash-VL": "ling-3-0-flash-vl",
 "Ling-3.0-flash-Fin": "ling-3-0-flash-fin",
 "Ring-flash-2.0": "ring-flash-2-0",
 "Solar Open 100B": "solar-open-100b",
 "HyperNova 60B 2605": "hypernova-60b-2605",
 "LongCat Flash Lite": "longcat-flash-lite",
 "Jamba 1.7 Large": "jamba-1-7-large",
 "JT-35B-Flash": "jt-35b-flash",
 "Olmo 3.1 32B Think": "olmo-3-1-32b-think",
 "G9v3-39A5B": "g9v3-39a5b",
 "Olmo 3.1 32B Instruct": "olmo-3-1-32b-instruct",
 "Jamba 1.7 Mini": "jamba-1-7-mini",
 "Molmo2-8B": "molmo2-8b",
 "Falcon-H1R-7B": "falcon-h1r-7b",
 "Olmo 3 7B Think": "olmo-3-7b-think",
 "Granite 4.2 8B": "granite-4-2-8b",
 "Granite 4.0 H Small": "granite-4-0-h-small",
 "Olmo 3 7B Instruct": "olmo-3-7b-instruct",
 "Molmo 7B-D": "molmo-7b-d",
 "LFM2.5-8B-A1B": "lfm2-5-8b-a1b",
 "Jamba Reasoning 3B": "jamba-reasoning-3b",
 "LFM2 24B A2B": "lfm2-24b-a2b",
 "Granite 4.2 3B": "granite-4-2-3b",
 "MiniCPM5-2B": "minicpm5-2b",
 "G9v3-3B": "g9v3-3b",
 "Granite 4.0 Micro": "granite-4-0-micro",
 "MiniCPM-V 4.6 1.3B": "minicpm-v-4-6-1-3b",
 "Exaone 4.0 1.2B": "exaone-4-0-1-2b",
 "MiniCPM5-1B": "minicpm5-1b",
 "Granite 4.0 H 1B": "granite-4-0-h-1b",
 "LFM2.5-2.6B": "lfm2-5-2-6b",
 "Tiny Aya Global": "tiny-aya-global",
 "LFM2.5-1.2B-Thinking": "lfm2-5-1-2b-thinking",
 "LFM2.5-1.2B-Instruct": "lfm2-5-1-2b-instruct",
 "LFM2.5-VL-1.6B": "lfm2-5-vl-1-6b",
 "Granite 4.0 350M": "granite-4-0-350m",
 "Granite 4.0 H 350M": "granite-4-0-h-350m",
 "yi-34b": "yi-34b",
 "baichuan-13b-chat": "baichuan-13b-chat",
 "baichuan-7b": "baichuan-7b",
 "falcon-7b": "falcon-7b",
 "zephyr-7b": "zephyr-7b",
 "guanaco-13b": "guanaco-13b",
 "starcoder": "starcoder",
 "olmo-7b": "olmo-7b",
 "falcon-11b": "falcon-11b",
 "bloom-56b": "bloom-56b",
 "bloom-7b": "bloom-7b",
 "self-instruct": "self-instruct",
 "samantha-13b": "samantha-13b",
 "thebloke-codevicuna": "thebloke-codevicuna",
 "jurassic-2b": "jurassic-2b",
 "zephyr-7b-beta": "zephyr-7b-beta",
 "solar-10-7b-instruct": "solar-10-7b-instruct",
 "yi-34b-chat": "yi-34b-chat",
 "falcon-rw-1b": "falcon-rw-1b",
 "nous-capybara-34b": "nous-capybara-34b",
 "granite-3-1-8b": "granite-3-1-8b",
 "smollm2-1-7b": "smollm2-1-7b",
 "minicpm-2b": "minicpm-2b",
 "olmo-2-7b": "olmo-2-7b",
 "tulu-3-8b": "tulu-3-8b",
 "llava-1-6-34b": "llava-1-6-34b",
 "internvl2-8b": "internvl2-8b",
 "internlm-7b": "internlm-7b",
 "internlm2-20b": "internlm2-20b",
 "step-1": "step-1",
 "step-2": "step-2",
 "ling-1t": "ling-1t",
 "minicpm-4b": "minicpm-4b",
 "yi-lightning": "yi-lightning",
 "elmo": "elmo",
 "stable-diffusion-1-5": "stable-diffusion-1-5",
 "stable-diffusion-xl": "stable-diffusion-xl",
 "stable-diffusion-3-5": "stable-diffusion-3-5",
 "flux-1-dev": "flux-1-dev",
 "Nex N3-Flash-Preview": "nex-n3-flash-preview",
 "JoyAI-VL-Preview": "joyai-vl-preview",
 "Inkling": "inkling",
 "Mi:dm K 3.0 Pro": "mi-dm-k-3-0-pro",
 "A.X-K2": "a-x-k2",
 "Ring-2.6-1T": "ring-2-6-1t",
 "Mercury 2.5": "mercury-2-5",
 "Motif 3": "motif-3",
 "Nex-N2-Pro": "nex-n2-pro",
 "Cogito v2.1": "cogito-v2-1",
 "KAT Coder Pro V2": "kat-coder-pro-v2",
 "INTELLECT-3": "intellect-3",
 "Sarvam 105B": "sarvam-105b",
 "Celeris-1": "celeris-1",
 "Apertus 70B Instruct": "apertus-70b-instruct",
 "EXAONE 4.5 33B": "exaone-4-5-33b",
 "Granite 4.2 30B": "granite-4-2-30b",
 "Apriel-v1.6-15B-Thinker": "apriel-v1-6-15b-thinker",
 "Tri-21B-Think": "tri-21b-think",
 "Motif-2-12.7B-Reasoning": "motif-2-12-7b-reasoning",
 "Sarvam 30B": "sarvam-30b",
 "Ling 3.0 Tiny": "ling-3-0-tiny",
 "Reka Flash 3": "reka-flash-3",
 "Step3 VL 10B": "step3-vl-10b",
 "JT-MINI": "jt-mini",
 "Apertus 8B Instruct": "apertus-8b-instruct",
 "command": "command",
 "internlm-20b": "internlm-20b",
 "vicuna-33b": "vicuna-33b",
 "mpt-30b": "mpt-30b",
 "starcoder2": "starcoder2",
 "falcon-180b": "falcon-180b",
 "skywork-13b": "skywork-13b",
 "dolphin-13b": "dolphin-13b",
 "nous-hermes-13b": "nous-hermes-13b",
 "vicuna-7b": "vicuna-7b",
 "mpt-7b": "mpt-7b",
 "redpajama-13b": "redpajama-13b",
 "alpaca-13b": "alpaca-13b",
 "dolly-12b": "dolly-12b",
 "kokoro-13b": "kokoro-13b",
 "stablelm-3b": "stablelm-3b",
 "pangu-5": "pangu-5",
 "midjourney-v6": "midjourney-v6",
 "runway-gen-3-alpha": "runway-gen-3-alpha"
};
/* PX_VCARD:END */
})(window);
