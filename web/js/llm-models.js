/* llm-models.js — 端侧模型内置候选表（llm.js 用）。ES2019，面向 Chrome 91 WebView。
 * 字段：id / name / sizeMb / quant / url / ctxSize / note。
 * id 只用 [A-Za-z0-9._-]，且不以 . 开头（原生层按这个口径防路径穿越）。
 * 下载地址优先走 hf-mirror.com（国内直连）；sizeMb 是实测字节数换算（1 MB = 1048576 B）。
 * 原生层 llmModels() 才是「是否已装」的权威来源；这里只补下载地址、上下文长度和备注。
 */
(function (w) {
  'use strict';
  var MIRROR = 'https://hf-mirror.com/';
  var list = [
    {
      id: 'qwen2.5-0.5b-instruct-q4_k_m',
      name: 'Qwen2.5 0.5B 指令版',
      sizeMb: 469,
      quant: 'Q4_K_M',
      ctxSize: 2048,
      url: MIRROR + 'Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf',
      note: '最轻的一档，2 GB 内存的机器也能跑；中文够用，速度最快。'
    },
    {
      id: 'qwen2.5-1.5b-instruct-q3_k_m',
      name: 'Qwen2.5 1.5B 指令版（省内存）',
      sizeMb: 882,
      quant: 'Q3_K_M',
      ctxSize: 2048,
      url: MIRROR + 'Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q3_k_m.gguf',
      note: '比 Q4 略糙一点，体积小四分之一；内存吃紧时选它。'
    },
    {
      id: 'qwen2.5-1.5b-instruct-q4_k_m',
      name: 'Qwen2.5 1.5B 指令版',
      sizeMb: 1066,
      quant: 'Q4_K_M',
      ctxSize: 4096,
      url: MIRROR + 'Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf',
      note: '推荐档：中文明显更好，4 GB 以上内存的机器跑得动。'
    },
    {
      id: 'qwen2.5-3b-instruct-q4_k_m',
      name: 'Qwen2.5 3B 指令版',
      sizeMb: 2007,
      quant: 'Q4_K_M',
      ctxSize: 4096,
      url: MIRROR + 'Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf',
      note: '最重的一档，6 GB 以上内存再考虑；手机上首字会慢。'
    }
  ];
  function byId(id) {
    for (var i = 0; i < list.length; i++) { if (list[i].id === id) return list[i]; }
    return null;
  }
  w.LlmModels = { list: list, mirror: MIRROR, byId: byId };
})(window);
