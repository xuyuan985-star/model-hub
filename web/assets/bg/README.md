# web/assets/bg —— 卡面背景图（Seedream 生成）

key 规则与 `web/js/px-bg.js` / `web/js/game.js` 的 `bgImg(m)` 完全一致：

    key = pxFamily(m).toLowerCase() + '-' + m.rarity

家族 7 个（ChatGPT / Claude / DeepSeek / Doubao / GPT / Gemini / Qwen）× 稀有度 4 个（R / SR / SSR / UR）= 28 张。
文件扩展名必须是 png / jpg / webp 之一（`PX_BG[key]` 存的就是扩展名，game.js 拼 `assets/bg/<key>.<ext>`）。

生成：`node tools/gen-bg.mjs`（清单内置在脚本里：28 张卡面 + 4 张卡背 = 32 条；目标文件已存在且 >2000B 的自动跳过，可反复跑 / 断点续跑）。
生成完自动回填 `web/js/px-bg.js` 里 `PX_BG:BEGIN/END` 与 `PX_BG_BACK:BEGIN/END` 之间的登记表。
没登记的组合不会请求图片，卡图继续用 SVG 背景，所以这里空着也不会有 404。

成品规格：1080×1440（3:4）、webp、单张 ≤500KB（清晰度优先，quality 从 0.88 起按体积自动降档）。
生成通道：open-design 网关 `POST /v1/images/generations`，模型 `seedream-5.5`（实测 1080x1440 可用，约 28s/张）。
候选原图（每张 2~3MB 的 png）默认落在仓库外 `E:/apk/.tmp/art-bg/raw/`，避免把上百 MB 原始图打进仓库 / APK；
要把候选图留在仓库里就加 `--raw web/assets/bg/raw`。
