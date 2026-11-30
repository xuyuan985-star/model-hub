/* scenario-data.js — 设计场景榜的静态数据（来源：open-design 竞技场页面公开结果）。
 * 每个模型：overall = 总平均分 / 平均单份成本（美元）；scenes = 五个场景的平均分与单份成本；
 * eff = 实测效率：min 平均完成耗时（分钟），cache 缓存命中率 %，inK / outK 平均输入 / 输出 Token（千）。
 * 更新方式：页面更新后按同样结构整理即可。ES2019。 */
(function (w) {
  'use strict';
  w.SCENARIO_DATA = {
    scenes: {"web": [{"name": "MiMo 2.6 Flash", "score": 93.9}, {"name": "GPT-6.1 Sol", "score": 93.8}, {"name": "GPT-6 Sol", "score": 90.5}, {"name": "GPT-6.1 Terra", "score": 90.1}, {"name": "Hy4", "score": 88.8}, {"name": "Grok 4.7", "score": 88.1}, {"name": "Kimi K3.1 Pro", "score": 87.9}, {"name": "Claude Sonnet 5.5", "score": 86.4}, {"name": "GPT-5.6 Sol", "score": 83.1}, {"name": "Claude Fable 5.1", "score": 82.6}, {"name": "DeepSeek V4.1 Flash", "score": 82.4}, {"name": "MiniMax M3.1 Flash", "score": 80.6}, {"name": "Gemini 4 Argon", "score": 79.1}, {"name": "GPT-6 Luna", "score": 78.1}, {"name": "GLM-5.3 Flash-X", "score": 78.0}, {"name": "Claude Haiku 5.5", "score": 77.8}, {"name": "GPT-6 Astra", "score": 77.1}, {"name": "Muse Wonder", "score": 73.6}, {"name": "Gemini 3.8 Flash", "score": 68.4}, {"name": "Muse Spark 1.3", "score": 62.0}, {"name": "Hy4 Preview", "score": 60.5}, {"name": "Qwen 3.8-Max", "score": 57.0}, {"name": "Kimi K3", "score": 35.9}], "mobile": [{"name": "GPT-6.1 Terra", "score": 92.6}, {"name": "Hy4", "score": 91.4}, {"name": "Hy4 Preview", "score": 89.5}, {"name": "Kimi K3.1 Pro", "score": 89.1}, {"name": "GPT-6 Astra", "score": 87.4}, {"name": "GPT-6 Sol", "score": 87.1}, {"name": "GPT-5.6 Sol", "score": 86.6}, {"name": "Claude Sonnet 5.5", "score": 86.4}, {"name": "Grok 4.7", "score": 85.8}, {"name": "MiniMax M3.1 Flash", "score": 85.4}, {"name": "Gemini 4 Argon", "score": 84.9}, {"name": "GPT-6 Luna", "score": 83.1}, {"name": "DeepSeek V4.1 Flash", "score": 82.5}, {"name": "Claude Haiku 5.5", "score": 80.8}, {"name": "Kimi K3", "score": 80.6}, {"name": "Gemini 3.8 Flash", "score": 79.4}, {"name": "Claude Fable 5.1", "score": 79.0}, {"name": "GPT-6.1 Sol", "score": 78.4}, {"name": "MiMo 2.6 Flash", "score": 75.4}, {"name": "GLM-5.3 Flash-X", "score": 74.6}, {"name": "Muse Wonder", "score": 73.6}, {"name": "Muse Spark 1.3", "score": 63.3}, {"name": "Qwen 3.8-Max", "score": 56.7}], "desktop": [{"name": "Kimi K3.1 Pro", "score": 93.6}, {"name": "GPT-6.1 Sol", "score": 93.0}, {"name": "Hy4", "score": 92.6}, {"name": "Claude Sonnet 5.5", "score": 91.0}, {"name": "GPT-6 Sol", "score": 90.4}, {"name": "Claude Haiku 5.5", "score": 87.6}, {"name": "GPT-6 Astra", "score": 86.3}, {"name": "Gemini 4 Argon", "score": 85.8}, {"name": "GPT-6.1 Terra", "score": 84.8}, {"name": "DeepSeek V4.1 Flash", "score": 84.4}, {"name": "Kimi K3", "score": 84.4}, {"name": "MiMo 2.6 Flash", "score": 82.5}, {"name": "Muse Wonder", "score": 82.4}, {"name": "Qwen 3.8-Max", "score": 81.4}, {"name": "MiniMax M3.1 Flash", "score": 81.3}, {"name": "GLM-5.3 Flash-X", "score": 81.3}, {"name": "GPT-6 Luna", "score": 80.5}, {"name": "GPT-5.6 Sol", "score": 79.8}, {"name": "Grok 4.7", "score": 79.7}, {"name": "Muse Spark 1.3", "score": 76.4}, {"name": "Gemini 3.8 Flash", "score": 75.6}, {"name": "Hy4 Preview", "score": 74.7}, {"name": "Claude Fable 5.1", "score": 73.3}], "dashboard": [{"name": "GPT-6.1 Terra", "score": 96.1}, {"name": "GPT-6.1 Sol", "score": 95.6}, {"name": "Kimi K3.1 Pro", "score": 94.4}, {"name": "GPT-6 Sol", "score": 93.4}, {"name": "Hy4", "score": 89.8}, {"name": "Claude Haiku 5.5", "score": 89.7}, {"name": "GPT-6 Luna", "score": 87.2}, {"name": "Claude Sonnet 5.5", "score": 86.9}, {"name": "GPT-6 Astra", "score": 86.3}, {"name": "Claude Fable 5.1", "score": 85.4}, {"name": "Gemini 4 Argon", "score": 85.0}, {"name": "MiMo 2.6 Flash", "score": 84.4}, {"name": "MiniMax M3.1 Flash", "score": 82.9}, {"name": "GLM-5.3 Flash-X", "score": 82.5}, {"name": "Qwen 3.8-Max", "score": 82.4}, {"name": "Hy4 Preview", "score": 80.3}, {"name": "Grok 4.7", "score": 79.1}, {"name": "Muse Wonder", "score": 79.1}, {"name": "GPT-5.6 Sol", "score": 79.0}, {"name": "Muse Spark 1.3", "score": 76.8}, {"name": "DeepSeek V4.1 Flash", "score": 76.1}, {"name": "Gemini 3.8 Flash", "score": 74.7}, {"name": "Kimi K3", "score": 68.1}], "landing": [{"name": "Kimi K3.1 Pro", "score": 89.8}, {"name": "GPT-6.1 Sol", "score": 89.8}, {"name": "GPT-6 Sol", "score": 88.6}, {"name": "GPT-6.1 Terra", "score": 88.1}, {"name": "Hy4", "score": 87.2}, {"name": "GPT-6 Luna", "score": 86.5}, {"name": "GLM-5.3 Flash-X", "score": 83.7}, {"name": "MiMo 2.6 Flash", "score": 83.3}, {"name": "Claude Sonnet 5.5", "score": 82.9}, {"name": "Qwen 3.8-Max", "score": 82.8}, {"name": "Grok 4.7", "score": 81.6}, {"name": "Claude Fable 5.1", "score": 81.3}, {"name": "DeepSeek V4.1 Flash", "score": 79.3}, {"name": "MiniMax M3.1 Flash", "score": 78.3}, {"name": "GPT-6 Astra", "score": 76.6}, {"name": "Claude Haiku 5.5", "score": 75.0}, {"name": "Muse Wonder", "score": 72.1}, {"name": "Gemini 4 Argon", "score": 71.4}, {"name": "Hy4 Preview", "score": 67.9}, {"name": "Kimi K3", "score": 64.5}, {"name": "GPT-5.6 Sol", "score": 59.4}, {"name": "Muse Spark 1.3", "score": 53.4}, {"name": "Gemini 3.8 Flash", "score": 46.5}]},
    models: {
 "Kimi K3.1 Pro": {
  "overall": {
   "score": 91.0,
   "cost": 1.46
  },
  "scenes": {
   "web": {
    "score": 87.9,
    "cost": 2.11
   },
   "mobile": {
    "score": 89.1,
    "cost": 1.62
   },
   "desktop": {
    "score": 93.6,
    "cost": 1.05
   },
   "dashboard": {
    "score": 94.4,
    "cost": 1.07
   },
   "landing": {
    "score": 89.8,
    "cost": 1.46
   }
  },
  "eff": {
   "min": 14.0,
   "cache": 0.0,
   "inK": 567.4,
   "outK": 32.7
  }
 },
 "GPT-6.1 Terra": {
  "overall": {
   "score": 90.3,
   "cost": 0.119
  },
  "scenes": {
   "web": {
    "score": 90.1,
    "cost": 0.125
   },
   "mobile": {
    "score": 92.6,
    "cost": 0.132
   },
   "desktop": {
    "score": 84.8,
    "cost": 0.107
   },
   "dashboard": {
    "score": 96.1,
    "cost": 0.116
   },
   "landing": {
    "score": 88.1,
    "cost": 0.113
   }
  },
  "eff": {
   "min": 3.0,
   "cache": 82.8,
   "inK": 312.7,
   "outK": 11.4
  }
 },
 "GPT-6.1 Sol": {
  "overall": {
   "score": 90.1,
   "cost": 0.382
  },
  "scenes": {
   "web": {
    "score": 93.8,
    "cost": 0.49
   },
   "mobile": {
    "score": 78.4,
    "cost": 0.383
   },
   "desktop": {
    "score": 93.0,
    "cost": 0.34
   },
   "dashboard": {
    "score": 95.6,
    "cost": 0.365
   },
   "landing": {
    "score": 89.8,
    "cost": 0.349
   }
  },
  "eff": {
   "min": 6.0,
   "cache": 83.0,
   "inK": 389.1,
   "outK": 23.3
  }
 },
 "Hy4": {
  "overall": {
   "score": 90.0,
   "cost": 0.227
  },
  "scenes": {
   "web": {
    "score": 88.8,
    "cost": 0.293
   },
   "mobile": {
    "score": 91.4,
    "cost": 0.243
   },
   "desktop": {
    "score": 92.6,
    "cost": 0.214
   },
   "dashboard": {
    "score": 89.8,
    "cost": 0.202
   },
   "landing": {
    "score": 87.2,
    "cost": 0.181
   }
  },
  "eff": {
   "min": 15.0,
   "cache": 83.2,
   "inK": 1516.6,
   "outK": 101.4
  }
 },
 "GPT-6 Sol": {
  "overall": {
   "score": 89.9,
   "cost": 0.297
  },
  "scenes": {
   "web": {
    "score": 90.5,
    "cost": 0.304
   },
   "mobile": {
    "score": 87.1,
    "cost": 0.289
   },
   "desktop": {
    "score": 90.4,
    "cost": 0.252
   },
   "dashboard": {
    "score": 93.4,
    "cost": 0.281
   },
   "landing": {
    "score": 88.6,
    "cost": 0.358
   }
  },
  "eff": {
   "min": 5.0,
   "cache": 81.5,
   "inK": 344.4,
   "outK": 13.7
  }
 },
 "Claude Sonnet 5.5": {
  "overall": {
   "score": 86.8,
   "cost": 0.574
  },
  "scenes": {
   "web": {
    "score": 86.4,
    "cost": 0.673
   },
   "mobile": {
    "score": 86.4,
    "cost": 0.621
   },
   "desktop": {
    "score": 91.0,
    "cost": 0.634
   },
   "dashboard": {
    "score": 86.9,
    "cost": 0.484
   },
   "landing": {
    "score": 82.9,
    "cost": 0.457
   }
  },
  "eff": {
   "min": 4.0,
   "cache": 49.8,
   "inK": 288.4,
   "outK": 31.3
  }
 },
 "MiMo 2.6 Flash": {
  "overall": {
   "score": 83.5,
   "cost": 0.029
  },
  "scenes": {
   "web": {
    "score": 93.9,
    "cost": 0.043
   },
   "mobile": {
    "score": 75.4,
    "cost": 0.028
   },
   "desktop": {
    "score": 82.5,
    "cost": 0.019
   },
   "dashboard": {
    "score": 84.4,
    "cost": 0.018
   },
   "landing": {
    "score": 83.3,
    "cost": 0.036
   }
  },
  "eff": {
   "min": 16.0,
   "cache": 80.5,
   "inK": 1067.4,
   "outK": 47.7
  }
 },
 "GPT-6 Luna": {
  "overall": {
   "score": 83.1,
   "cost": 0.016
  },
  "scenes": {
   "web": {
    "score": 78.1,
    "cost": 0.017
   },
   "mobile": {
    "score": 83.1,
    "cost": 0.017
   },
   "desktop": {
    "score": 80.5,
    "cost": 0.014
   },
   "dashboard": {
    "score": 87.2,
    "cost": 0.014
   },
   "landing": {
    "score": 86.5,
    "cost": 0.017
   }
  },
  "eff": {
   "min": 4.0,
   "cache": 83.4,
   "inK": 317.0,
   "outK": 17.3
  }
 },
 "Grok 4.7": {
  "overall": {
   "score": 82.9,
   "cost": 0.662
  },
  "scenes": {
   "web": {
    "score": 88.1,
    "cost": 0.648
   },
   "mobile": {
    "score": 85.8,
    "cost": 0.602
   },
   "desktop": {
    "score": 79.7,
    "cost": 0.621
   },
   "dashboard": {
    "score": 79.1,
    "cost": 0.551
   },
   "landing": {
    "score": 81.6,
    "cost": 0.89
   }
  },
  "eff": {
   "min": 16.0,
   "cache": 68.6,
   "inK": 458.7,
   "outK": 44.3
  }
 },
 "GPT-6 Astra": {
  "overall": {
   "score": 82.7,
   "cost": 1.61
  },
  "scenes": {
   "web": {
    "score": 77.1,
    "cost": 1.87
   },
   "mobile": {
    "score": 87.4,
    "cost": 1.4
   },
   "desktop": {
    "score": 86.3,
    "cost": 1.51
   },
   "dashboard": {
    "score": 86.3,
    "cost": 1.65
   },
   "landing": {
    "score": 76.6,
    "cost": 1.63
   }
  },
  "eff": {
   "min": 11.0,
   "cache": 81.0,
   "inK": 318.7,
   "outK": 15.5
  }
 },
 "Claude Haiku 5.5": {
  "overall": {
   "score": 82.2,
   "cost": 0.018
  },
  "scenes": {
   "web": {
    "score": 77.8,
    "cost": 0.022
   },
   "mobile": {
    "score": 80.8,
    "cost": 0.018
   },
   "desktop": {
    "score": 87.6,
    "cost": 0.017
   },
   "dashboard": {
    "score": 89.7,
    "cost": 0.018
   },
   "landing": {
    "score": 75.0,
    "cost": 0.014
   }
  },
  "eff": {
   "min": 2.0,
   "cache": 80.0,
   "inK": 195.3,
   "outK": 24.8
  }
 },
 "MiniMax M3.1 Flash": {
  "overall": {
   "score": 81.7,
   "cost": 0.247
  },
  "scenes": {
   "web": {
    "score": 80.6,
    "cost": 0.42
   },
   "mobile": {
    "score": 85.4,
    "cost": 0.276
   },
   "desktop": {
    "score": 81.3,
    "cost": 0.124
   },
   "dashboard": {
    "score": 82.9,
    "cost": 0.149
   },
   "landing": {
    "score": 78.3,
    "cost": 0.265
   }
  },
  "eff": {
   "min": 18.0,
   "cache": 97.6,
   "inK": 9343.4,
   "outK": 126.6
  }
 },
 "DeepSeek V4.1 Flash": {
  "overall": {
   "score": 81.2,
   "cost": 0.023
  },
  "scenes": {
   "web": {
    "score": 82.4,
    "cost": 0.03
   },
   "mobile": {
    "score": 82.5,
    "cost": 0.026
   },
   "desktop": {
    "score": 84.4,
    "cost": 0.019
   },
   "dashboard": {
    "score": 76.1,
    "cost": 0.016
   },
   "landing": {
    "score": 79.3,
    "cost": 0.024
   }
  },
  "eff": {
   "min": 5.0,
   "cache": 89.0,
   "inK": 1462.8,
   "outK": 29.2
  }
 },
 "Gemini 4 Argon": {
  "overall": {
   "score": 81.2,
   "cost": 0.667
  },
  "scenes": {
   "web": {
    "score": 79.1,
    "cost": 0.658
   },
   "mobile": {
    "score": 84.9,
    "cost": 0.62
   },
   "desktop": {
    "score": 85.8,
    "cost": 0.66
   },
   "dashboard": {
    "score": 85.0,
    "cost": 0.589
   },
   "landing": {
    "score": 71.4,
    "cost": 0.808
   }
  },
  "eff": {
   "min": 6.0,
   "cache": 67.5,
   "inK": 372.9,
   "outK": 41.6
  }
 },
 "Claude Fable 5.1": {
  "overall": {
   "score": 80.3,
   "cost": 3.66
  },
  "scenes": {
   "web": {
    "score": 82.6,
    "cost": 5.55
   },
   "mobile": {
    "score": 79.0,
    "cost": 3.88
   },
   "desktop": {
    "score": 73.3,
    "cost": 3.72
   },
   "dashboard": {
    "score": 85.4,
    "cost": 2.87
   },
   "landing": {
    "score": 81.3,
    "cost": 2.29
   }
  },
  "eff": {
   "min": 13.0,
   "cache": 94.0,
   "inK": 715.7,
   "outK": 63.6
  }
 },
 "GLM-5.3 Flash-X": {
  "overall": {
   "score": 80.1,
   "cost": 0.098
  },
  "scenes": {
   "web": {
    "score": 78.0,
    "cost": 0.097
   },
   "mobile": {
    "score": 74.6,
    "cost": 0.105
   },
   "desktop": {
    "score": 81.3,
    "cost": 0.087
   },
   "dashboard": {
    "score": 82.5,
    "cost": 0.078
   },
   "landing": {
    "score": 83.7,
    "cost": 0.122
   }
  },
  "eff": {
   "min": 8.0,
   "cache": 66.6,
   "inK": 390.5,
   "outK": 32.9
  }
 },
 "GPT-5.6 Sol": {
  "overall": {
   "score": 77.6,
   "cost": 0.544
  },
  "scenes": {
   "web": {
    "score": 83.1,
    "cost": 0.537
   },
   "mobile": {
    "score": 86.6,
    "cost": 0.577
   },
   "desktop": {
    "score": 79.8,
    "cost": 0.527
   },
   "dashboard": {
    "score": 79.0,
    "cost": 0.545
   },
   "landing": {
    "score": 59.4,
    "cost": 0.535
   }
  },
  "eff": {
   "min": 3.0,
   "cache": 80.7,
   "inK": 236.6,
   "outK": 14.5
  }
 },
 "Muse Wonder": {
  "overall": {
   "score": 76.2,
   "cost": 1.25
  },
  "scenes": {
   "web": {
    "score": 73.6,
    "cost": 1.35
   },
   "mobile": {
    "score": 73.6,
    "cost": 1.28
   },
   "desktop": {
    "score": 82.4,
    "cost": 1.19
   },
   "dashboard": {
    "score": 79.1,
    "cost": 1.13
   },
   "landing": {
    "score": 72.1,
    "cost": 1.32
   }
  },
  "eff": {
   "min": 3.0,
   "cache": 33.3,
   "inK": 312.9,
   "outK": 21.2
  }
 },
 "Hy4 Preview": {
  "overall": {
   "score": 74.6,
   "cost": 0.418
  },
  "scenes": {
   "web": {
    "score": 60.5,
    "cost": 0.609
   },
   "mobile": {
    "score": 89.5,
    "cost": 0.404
   },
   "desktop": {
    "score": 74.7,
    "cost": 0.37
   },
   "dashboard": {
    "score": 80.3,
    "cost": 0.373
   },
   "landing": {
    "score": 67.9,
    "cost": 0.334
   }
  },
  "eff": {
   "min": 29.0,
   "cache": 90.9,
   "inK": 3085.9,
   "outK": 46.0
  }
 },
 "Qwen 3.8-Max": {
  "overall": {
   "score": 72.0,
   "cost": 0.595
  },
  "scenes": {
   "web": {
    "score": 57.0,
    "cost": 0.552
   },
   "mobile": {
    "score": 56.7,
    "cost": 0.919
   },
   "desktop": {
    "score": 81.4,
    "cost": 0.451
   },
   "dashboard": {
    "score": 82.4,
    "cost": 0.445
   },
   "landing": {
    "score": 82.8,
    "cost": 0.609
   }
  },
  "eff": {
   "min": 26.0,
   "cache": 79.0,
   "inK": 836.8,
   "outK": 28.6
  }
 },
 "Gemini 3.8 Flash": {
  "overall": {
   "score": 68.9,
   "cost": 0.21
  },
  "scenes": {
   "web": {
    "score": 68.4,
    "cost": 0.185
   },
   "mobile": {
    "score": 79.4,
    "cost": 0.217
   },
   "desktop": {
    "score": 75.6,
    "cost": 0.219
   },
   "dashboard": {
    "score": 74.7,
    "cost": 0.19
   },
   "landing": {
    "score": 46.5,
    "cost": 0.239
   }
  },
  "eff": {
   "min": 4.0,
   "cache": 70.9,
   "inK": 392.3,
   "outK": 27.9
  }
 },
 "Muse Spark 1.3": {
  "overall": {
   "score": 66.6,
   "cost": 0.267
  },
  "scenes": {
   "web": {
    "score": 62.0,
    "cost": 0.293
   },
   "mobile": {
    "score": 63.3,
    "cost": 0.274
   },
   "desktop": {
    "score": 76.4,
    "cost": 0.267
   },
   "dashboard": {
    "score": 76.8,
    "cost": 0.263
   },
   "landing": {
    "score": 53.4,
    "cost": 0.242
   }
  },
  "eff": {
   "min": 3.0,
   "cache": 31.5,
   "inK": 235.9,
   "outK": 13.4
  }
 },
 "Kimi K3": {
  "overall": {
   "score": 65.7,
   "cost": 0.614
  },
  "scenes": {
   "web": {
    "score": 35.9,
    "cost": 0.486
   },
   "mobile": {
    "score": 80.6,
    "cost": 1.05
   },
   "desktop": {
    "score": 84.4,
    "cost": 0.538
   },
   "dashboard": {
    "score": 68.1,
    "cost": 0.434
   },
   "landing": {
    "score": 64.5,
    "cost": 0.58
   }
  },
  "eff": {
   "min": 14.0,
   "cache": 71.7,
   "inK": 427.1,
   "outK": 16.1
  }
 }
}
  };
})(window);
