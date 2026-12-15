/* game-unrated.js — 在榜但官方榜还没给智能指数的模型，补充一个推算指数。
 *
 * 依据（按优先级）：
 *   1. app 内已有榜单的折算值：aa_providers.json 的 ii（与官方榜同量纲）、cn_bench.json 的 total、arena.json 的 idx。
 *      折算出来的条目在 GAME_UNRATED_SRC 里标 'x'（卡面词条显示「榜单折算」）。
 *   2. 同门类/同参数量的相对位置估算（标 'e'，卡面词条显示「能力估算」）。
 *
 * 量纲对齐官方榜：官方榜 67 个模型的智能指数区间 1.71 ~ 61.76（第 15 名 30.87、第 55 名 6.31）。
 * 这里给的都是「相对位置」，只用来在无指数池内部分档，不参与官方榜的 UR / SSR / SR 名额。
 *
 * ES2019，面向 Chrome 91 WebView。key 与 aa.json 的 releaseName || name 完全一致。
 */
(function (w) {
  'use strict';

  // key -> 推算智能指数
  w.GAME_UNRATED_INDEX = {
    // —— AI21 Labs ——
    'Jamba 1.7 Large': 15.5,
    'Jamba 1.7 Mini': 10.2,
    'Jamba Reasoning 3B': 6.4,
    // —— AI9Stars ——
    'G9v3-39A5B': 12.8,
    'G9v3-3B': 5.2,
    // —— Alibaba ——
    'Qwen3 Coder Next': 20.5,
    'Qwen3 Next 80B A3B (Reasoning)': 21.0,
    'Qwen3 Next 80B A3B Instruct': 17.5,
    'Qwen3 Omni 30B A3B (Reasoning)': 15.5,
    'Qwen3 Omni 30B A3B Instruct': 12.5,
    'Qwen3.5 0.8B': 2.4,
    'Qwen3.5 122B A10B': 22.5,
    'Qwen3.5 2B': 4.2,
    'Qwen3.5 397B A17B': 31.0,
    'Qwen3.5 4B': 6.8,
    'Qwen3.5 9B': 9.5,
    'Qwen3.5 Omni Flash': 22.0,
    'Qwen3.5 Omni Plus': 26.0,
    'Qwen3.6 35B A3B': 18.0,
    'Qwen3.7 Plus': 36.0,
    'Qwen3.8 2.4T A95B': 41.0,
    // —— Allen Institute for AI ——
    'Molmo 7B-D': 6.8,
    'Molmo2-8B': 9.5,
    'Olmo 3 7B Instruct': 7.0,
    'Olmo 3 7B Think': 9.2,
    'Olmo 3.1 32B Instruct': 12.5,
    'Olmo 3.1 32B Think': 15.0,
    // —— Amazon ——
    'Nova 2.0 Lite': 22.0,
    'Nova 2.0 Omni': 28.5,
    'Nova 2.0 Pro Preview': 30.5,
    'Nova Micro': 12.5,
    'Nova Premier': 27.0,
    // —— Arcee AI ——
    'Trinity Large Thinking': 25.0,
    // —— Baidu ——
    'ERNIE 4.5 300B A47B': 24.0,
    'ERNIE 5.0 Thinking Preview': 34.0,
    // —— ByteDance Seed ——
    'Doubao Seed Code': 30.0,
    // —— Celeris ——
    'Celeris-1': 18.0,
    // —— China Mobile ——
    'JT-35B-Flash': 15.0,
    'JT-MINI': 8.5,
    // —— Cohere ——
    'Tiny Aya Global': 3.2,
    // —— Deep Cogito ——
    'Cogito v2.1': 25.5,
    // —— DeepSeek ——
    'DeepSeek V4 Flash Vision': 24.5,
    // —— Google ——
    'DiffusionGemma 26B A4B': 4.4,
    'Gemini 3 Deep Think': 43.0,
    'Gemini 3.1 Pro Preview': 36.5,
    'Gemma 3 270M': 1.9,
    'Gemma 4 12B': 4.2,
    'Gemma 4 26B A4B': 4.6,
    'Gemma 4 E2B': 3.4,
    // —— IBM ——
    'Granite 4.0 350M': 2.3,
    'Granite 4.0 H 1B': 3.6,
    'Granite 4.0 H 350M': 2.2,
    'Granite 4.0 H Small': 7.4,
    'Granite 4.0 Micro': 4.6,
    'Granite 4.2 30B': 13.5,
    'Granite 4.2 3B': 5.8,
    'Granite 4.2 8B': 8.6,
    // —— Inception ——
    'Mercury 2.5': 28.0,
    // —— InclusionAI ——
    'Ling 3.0 Tiny': 12.0,
    'Ling-3.0-flash-Fin': 22.5,
    'Ling-3.0-flash-VL': 23.5,
    'LingSante-3.1-flash': 27.5,
    'Ring-2.6-1T': 33.0,
    'Ring-flash-2.0': 20.5,
    // —— Kimi ——
    'Kimi K2.7 Code': 33.5,
    'Kimi Linear 48B A3B Instruct': 18.0,
    // —— Korea Telecom ——
    'Mi:dm K 2.5 Pro': 12.5,
    // —— KwaiKAT ——
    'KAT Coder Pro V2': 22.5,
    // —— LG AI Research ——
    'Exaone 4.0 1.2B': 4.2,
    'EXAONE 4.5 33B': 14.0,
    // —— Liquid AI ——
    'LFM2 24B A2B': 6.2,
    'LFM2.5-1.2B-Instruct': 2.6,
    'LFM2.5-1.2B-Thinking': 3.0,
    'LFM2.5-2.6B': 3.6,
    'LFM2.5-8B-A1B': 6.8,
    'LFM2.5-VL-1.6B': 2.4,
    // —— LongCat ——
    'LongCat 2.0': 26.5,
    'LongCat Flash Lite': 18.0,
    // —— Meta ——
    'Llama 3.1 Instruct 405B': 19.5,
    'Llama 3.2 Instruct 11B (Vision)': 8.5,
    'Llama 3.2 Instruct 90B (Vision)': 13.5,
    'Llama 3.3 Instruct 70B': 16.5,
    'Llama 4 Maverick': 26.5,
    'Llama 4 Scout': 22.0,
    // —— Microsoft ——
    'Phi-4': 14.5,
    'Phi-4 Mini Instruct': 8.8,
    'Phi-4 Multimodal Instruct': 12.0,
    // —— Mistral ——
    'Magistral Medium 1.2': 18.5,
    'Magistral Small 1.2': 12.5,
    'Ministral 3 14B': 10.5,
    'Ministral 3 3B': 5.4,
    'Ministral 3 8B': 8.2,
    // —— Motif Technologies ——
    'Motif 3': 27.0,
    'Motif-2-12.7B-Reasoning': 13.0,
    // —— Multiverse Computing ——
    'HyperNova 60B 2605': 19.0,
    'Quasar 438B': 28.0,
    // —— Nanbeige ——
    'Nanbeige4.1-3B': 6.0,
    // —— Naver ——
    'HyperCLOVA X SEED Think (32B)': 14.5,
    // —— Nex AGI ——
    'Nex-N2-Pro': 26.0,
    // —— Nous Research ——
    'DeepHermes 3 - Llama-3.1 8B Preview': 8.5,
    'DeepHermes 3 - Mistral 24B Preview': 12.5,
    'Hermes 4 - Llama-3.1 405B': 20.5,
    'Hermes 4 - Llama-3.1 70B': 17.0,
    // —— NVIDIA ——
    'Llama 3.1 Nemotron Ultra 253B v1': 22.5,
    'Nemotron 3 Nano Omni 30B A3B Reasoning': 14.5,
    'Nemotron 3.5 Bolt 74B-A9B': 20.0,
    'Nemotron 3.5 Bolt E4B 4GB': 7.5,
    'Nemotron Cascade 2 30B A3B': 15.0,
    'NVIDIA Nemotron 3 Nano 30B A3B': 11.5,
    'NVIDIA Nemotron Nano 12B v2 VL': 7.2,
    'NVIDIA Nemotron Nano 9B V2': 6.4,
    // —— OpenAI ——
    'Astra for Law 6.2': 51.0,
    'GPT-5.3 Codex': 45.0,
    'GPT-5.5 Instant (June 2026)': 41.0,
    'GPT-5.5 Pro': 53.5,
    'GPT-6 Sol': 47.5,
    'gpt-oss-20b': 2.6,
    'o3': 37.5,
    // —— OpenBMB ——
    'MiniCPM-V 4.6 1.3B': 4.4,
    'MiniCPM5-1B': 4.0,
    'MiniCPM5-2B': 5.5,
    // —— Perplexity ——
    'R1 1776': 22.0,
    // —— Prime Intellect ——
    'INTELLECT-3': 21.5,
    // —— Reka AI ——
    'Reka Flash 3': 12.0,
    // —— Sapiens AI ——
    'Agnes 2.5 Pro Beta': 23.5,
    // —— Sarvam ——
    'Sarvam 105B': 19.0,
    'Sarvam 30B': 12.5,
    // —— ServiceNow ——
    'Apriel-v1.6-15B-Thinker': 13.5,
    // —— StepFun ——
    'Step3 VL 10B': 11.5,
    // —— Swiss AI Initiative ——
    'Apertus 70B Instruct': 15.5,
    'Apertus 8B Instruct': 7.8,
    // —— TII UAE ——
    'Falcon-H1R-7B': 9.5,
    // —— Trillion Labs ——
    'Tri-21B-Think': 13.0,
    // —— Upstage ——
    'Solar Mini 4': 14.16,
    'Solar Open 100B': 19.5,
    'Solar Open2 250B': 26.0
  };

  // key -> 指数来源：'x' = app 内其他榜单折算；'e' = 同门类相对位置估算；缺省 = 参数推算
  w.GAME_UNRATED_SRC = {
    'Solar Mini 4': 'x',
    'Qwen3.5 122B A10B': 'x',
    'Qwen3.6 35B A3B': 'x',
    'Kimi K2.7 Code': 'x',
    'GPT-6 Sol': 'x',
    'ERNIE 5.0 Thinking Preview': 'x',
    'Qwen3.7 Plus': 'x',
    'Gemini 3.1 Pro Preview': 'x',
    'GPT-5.5 Pro': 'x',
    'gpt-oss-20b': 'x'
  };
})(window);
