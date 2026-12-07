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
  w.PX_BG = {};
  /* PX_BG:END */

  /* PX_BG_BACK:BEGIN —— 由 tools/gen-bg.mjs 回填，手改会被覆盖 */
  w.PX_BG_BACK = {};
  /* PX_BG_BACK:END */

  w.PX_BG_PLAN = plan;
  w.PX_BG_BACK_PLAN = backPlan;
  w.PX_BG_KEY = bgKey;
  w.PX_BG_BACK_KEY = backKey;
  w.PX_BG_FAMS = FAMS;
  w.PX_BG_RARS = RARS;
  w.PX_BG_KEYS = function () { return Object.keys(plan); };
  w.PX_BG_BACK_KEYS = function () { return Object.keys(backPlan); };
})(window);
