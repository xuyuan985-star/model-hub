/* scenario.js — 设计场景榜：按五类设计场景（Web 应用 / 移动端 / 桌面 / 看板 / 落地页）列出各模型的得分。
 * 数据来自 scenario-data.js（静态）。得分 = 需求完成度（30）+ 设计质量（70），满分 100；80 分以上视为可交付。
 * 评测方法文字与 open-design 竞技场页面一致，列在页面底部。ES2019，面向 Chrome 91 WebView。
 */
(function (w) {
  'use strict';
  var C = w.Core, esc = C.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };

  // 图标：与 open-design 页面一致的线条风格（24 栅格、1.8 线宽、currentColor）
  var ICON = {
    web: '<path d="m8 8-4 4 4 4m8-8 4 4-4 4m-3-11-2 14"></path>',
    mobile: '<rect x="7" y="2.5" width="10" height="19" rx="2"></rect><path d="M11 18.5h2"></path>',
    desktop: '<rect x="3" y="4" width="18" height="12" rx="1.5"></rect><path d="M8 20h8m-4-4v4"></path>',
    dashboard: '<path d="M4 20V10m6 10V4m6 16v-7m6 7V8"></path>',
    landing: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"></path>'
  };
  var SCENES = [
    { k: 'web', n: 'Web 应用', d: '多页面结构与操作流' },
    { k: 'mobile', n: '移动端', d: '触控体验与响应式布局' },
    { k: 'desktop', n: '桌面客户端', d: '桌面工作流与复杂交互' },
    { k: 'dashboard', n: '看板 / 后台', d: '信息密度与数据层级' },
    { k: 'landing', n: '官网 / 落地页', d: '品牌表达与转化路径' }
  ];
  // 每个场景一个主色，用于图标、进度条与选中态；与 app.css 的 --dian / --jin / --good 同族
  var TINT = { web: '#3B82F6', mobile: '#8B5CF6', desktop: '#0EA5E9', dashboard: '#F59E0B', landing: '#EC4899' };
  var DELIVER = 80;   // 可交付线

  var st = { scene: 'web' };

  function icon(k, px) {
    return '<svg width="' + px + '" height="' + px + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none">' + ICON[k] + '</svg>';
  }

  function rows(key) {
    var d = w.SCENARIO_DATA || {};
    return (d[key] || []).slice().sort(function (a, b) { return b.score - a.score; });
  }

  function registerView(A) {
    var page = A.page, toast = A.toast, render = A.render;

    function sceneChips() {
      return '<div class="chips">' + SCENES.map(function (s) {
        var on = st.scene === s.k;
        var sty = on ? ' style="background:' + TINT[s.k] + ';border-color:' + TINT[s.k] + ';color:#fff"' : '';
        return '<button class="chip' + (on ? ' on' : '') + '" data-sc="' + s.k + '"' + sty + '>' + icon(s.k, 14) + esc(s.n) + '</button>';
      }).join('') + '</div>';
    }

    function methodology() {
      return '<div class="card" style="margin-top:14px"><h3>评测方法</h3>' +
        '<p class="mut" style="font-size:13px;line-height:1.7">各模型围绕统一的设计任务评测，覆盖五类场景。单份产物满分 100 分：' +
        '<b>需求完成度 30 分</b>，逐项核对页面、内容、状态与交互；<b>设计质量 70 分</b>，从布局与可读性、信息层级、风格匹配、配色对比、图片适配五方面评分。' +
        '评分前先检查产物能否正常打开，无法渲染的按零分计。80 分以上为可交付。' +
        '这是原型质量标准，不等同于可直接上线。</p></div>';
    }

    function view() {
      var scene = SCENES.filter(function (s) { return s.k === st.scene; })[0] || SCENES[0];
      var list = rows(scene.k);
      var html = '<div class="pad">' + sceneChips() +
        '<div style="display:flex;align-items:center;gap:10px;margin:12px 0 10px;padding:10px 12px;border-radius:12px;background:var(--surface);border:1px solid ' + TINT[scene.k] + '66;color:' + TINT[scene.k] + '">' + icon(scene.k, 22) +
        '<div><b style="font-size:15px">' + esc(scene.n) + '</b><div style="font-size:12px;opacity:.85">' + esc(scene.d) + ' · 满分 100 · 80 分以上可交付</div></div></div>';
      if (!list.length) {
        html += '<div class="empty"><b>暂无这个场景的数据</b></div>';
      } else {
        var top = list[0].score;
        html += '<div class="list" style="background:var(--surface);border-radius:12px;padding:2px 12px;box-shadow:0 1px 2px rgba(0,0,0,.08)">' + list.map(function (r, i) {
          var ok = r.score >= DELIVER;
          var medal = i === 0 ? '#D4A017' : i === 1 ? '#9AA4B2' : i === 2 ? '#C77B3A' : '';
          var seal = medal
            ? '<span style="flex:none;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;font:700 13px/1 var(--num);color:#fff;background:' + medal + '">' + (i + 1) + '</span>'
            : '<span class="seal" style="color:' + TINT[scene.k] + ';border-color:' + TINT[scene.k] + '55">' + (i + 1) + '</span>';
          var pct = Math.max(4, Math.round(r.score / top * 100));
          var badge = ok
            ? '<span style="font-size:11px;font-weight:600;padding:1px 6px;border-radius:4px;background:' + TINT[scene.k] + '22;color:' + TINT[scene.k] + '">可交付</span>'
            : '<span style="font-size:11px;color:var(--ink3)">未达 80</span>';
          return '<div class="row" style="flex-wrap:wrap;row-gap:6px">' + seal +
            '<div class="mid" style="min-width:0"><div class="nm"><span class="nt">' + esc(r.name) + '</span></div>' +
            '<div style="display:flex;align-items:center;gap:8px;margin-top:4px">' + badge + '<span style="font-size:11px;color:var(--ink3)">' + (i === 0 ? '本场景领先' : '第 ' + (i + 1) + ' 名') + '</span></div></div>' +
            '<div class="val" style="color:' + (i === 0 ? TINT[scene.k] : 'var(--ink)') + '">' + r.score.toFixed(1) + '<small>/100</small></div>' +
            '<div style="width:100%;height:4px;border-radius:2px;background:var(--surface-2);overflow:hidden;margin-top:2px"><div style="height:100%;width:' + pct + '%;background:' + TINT[scene.k] + ';border-radius:2px"></div></div></div>';
        }).join('') + '</div>';
      }
      html += methodology() + '</div>';
      return html;
    }

    return {
      view: function (topSeg) {
        page.innerHTML = topSeg + view();
        page.onclick = function (e) {
          var b = e.target.closest('[data-sc]');
          if (b) { st.scene = b.getAttribute('data-sc'); render(); page.scrollTop = 0; }
        };
      }
    };
  }

  w.Scenario = { registerView: registerView, SCENES: SCENES };
})(window);
