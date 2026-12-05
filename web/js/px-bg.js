/* 卡面背景图登记表：由 tools/gen-bg.mjs 生成/刷新。
   key = <家族小写>-<稀有度>，对应文件 web/assets/bg/<key>.png|jpg|webp。
   没有登记的组合不会去请求图片，卡图继续用 SVG 生成的背景。 */
(function (w) {
  'use strict';
  w.PX_BG = {};
})(window);
