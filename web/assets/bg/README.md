# web/assets/bg —— 卡面背景图（Seedream 生成）

key 规则与 `web/js/px-bg.js` / `web/js/game.js` 的 `bgImg(m)` 完全一致：

    key = pxFamily(m).toLowerCase() + '-' + m.rarity

家族 7 个（ChatGPT / Claude / DeepSeek / Doubao / GPT / Gemini / Qwen）× 稀有度 4 个（R / SR / SSR / UR）= 28 张。
文件扩展名必须是 png / jpg / webp 之一（`PX_BG[key]` 存的就是扩展名，game.js 拼 `assets/bg/<key>.<ext>`）。

生成：`node tools/gen-bg.mjs`（清单在 `tools/bg-manifest.json`，已存在且 >2000B 的跳过，可反复跑）。
生成完自动回填 `web/js/px-bg.js` 里 `PX_BG:BEGIN/END` 之间的登记表。
没登记的组合不会请求图片，卡图继续用 SVG 背景，所以这里空着也不会有 404。
