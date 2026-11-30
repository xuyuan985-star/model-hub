/* scenario.js — 设计场景榜：五类场景的分数列表，加四张图（成本散点、场景雷达、效率气泡、场景热力）。
 * 数据来自 scenario-data.js（静态快照）。得分 = 需求完成度（30）+ 设计质量（70），满分 100；80 分以上可交付。
 * 图表用 canvas 手绘，不依赖外部库。ES2019，面向 Chrome 91 WebView。
 */
(function (w) {
  'use strict';
  var C = w.Core, esc = C.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };

  // 线条图标（24 栅格、1.8 线宽、currentColor）
  var ICON = {
    web: '<path d="m8 8-4 4 4 4m8-8 4 4-4 4m-3-11-2 14"></path>',
    mobile: '<rect x="7" y="2.5" width="10" height="19" rx="2"></rect><path d="M11 18.5h2"></path>',
    desktop: '<rect x="3" y="4" width="18" height="12" rx="1.5"></rect><path d="M8 20h8m-4-4v4"></path>',
    dashboard: '<path d="M4 20V10m6 10V4m6 16v-7m6 7V8"></path>',
    landing: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"></path>'
  };
  var TINT = { web: '#3B82F6', mobile: '#8B5CF6', desktop: '#0EA5E9', dashboard: '#F59E0B', landing: '#EC4899' };
  var SCENES = [
    { k: 'web', n: 'Web 应用', d: '多页面结构与操作流' },
    { k: 'mobile', n: '移动端', d: '触控体验与响应式布局' },
    { k: 'desktop', n: '桌面客户端', d: '桌面工作流与复杂交互' },
    { k: 'dashboard', n: '看板 / 后台', d: '信息密度与数据层级' },
    { k: 'landing', n: '官网 / 落地页', d: '品牌表达与转化路径' }
  ];
  var CHARTS = [
    { k: 'list', n: '排行' },
    { k: 'scatter', n: '成本' },
    { k: 'radar', n: '雷达' },
    { k: 'bubble', n: '效率' },
    { k: 'heat', n: '热力' }
  ];
  var DELIVER = 80;

  var st = { scene: 'web', chart: 'list', sel: [] };

  function data() { return w.SCENARIO_DATA || { scenes: {}, models: {} }; }
  function rows(key) { return (data().scenes[key] || []).slice().sort(function (a, b) { return b.score - a.score; }); }
  function modelsList() { var m = data().models; return Object.keys(m).map(function (k) { return { name: k, m: m[k] }; }); }
  function scenePt(name, key) { var m = data().models[name]; return m && m.scenes[key] ? m.scenes[key] : null; }
  function ink() { return getComputedStyle(document.documentElement).getPropertyValue('--ink2').trim() || '#666'; }
  function lineCol() { return getComputedStyle(document.documentElement).getPropertyValue('--line').trim() || '#ccc'; }
  function icon(k, px) {
    return '<svg width="' + px + '" height="' + px + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none">' + ICON[k] + '</svg>';
  }

  // ---------- canvas ----------
  function setupCanvas(id, cssH) {
    var cv = document.getElementById(id); if (!cv) return null;
    var dpr = w.devicePixelRatio || 1;
    var W = cv.parentNode.clientWidth - 24;
    cv.style.width = W + 'px'; cv.style.height = cssH + 'px';
    cv.width = Math.round(W * dpr); cv.height = Math.round(cssH * dpr);
    var g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { g: g, W: W, H: cssH, cv: cv };
  }
  function axes(c, o) {
    var g = c.g, L = 40, R = c.W - 10, T = 26, B = c.H - 30;
    g.strokeStyle = lineCol(); g.lineWidth = 1; g.fillStyle = ink(); g.font = '11px sans-serif';
    var ticks = o.yTicks || [o.yMin, o.yMax];
    ticks.forEach(function (v) {
      var y = B - (v - o.yMin) / (o.yMax - o.yMin) * (B - T);
      g.beginPath(); g.moveTo(L, y); g.lineTo(R, y); g.stroke();
      g.fillText(String(v), 2, y + 4);
    });
    g.fillText(o.xTitle, R - g.measureText(o.xTitle).width, c.H - 8);
    g.fillText(o.yTitle, 4, 14);
    return { L: L, R: R, T: T, B: B };
  }

  function drawScatter(c, sc) {
    var pts = [];
    modelsList().forEach(function (x) { var p = scenePt(x.name, sc); if (p && p.cost > 0) pts.push({ name: x.name, s: p.score, c: p.cost }); });
    var A = axes(c, { yMin: 40, yMax: 100, yTicks: [40, 60, 80, 100], xTitle: '单份成本（美元，对数）', yTitle: '场景得分' });
    var lo = Math.log10(0.01), hi = Math.log10(3);
    var X = function (v) { return A.L + (Math.log10(v) - lo) / (hi - lo) * (A.R - A.L); };
    var Y = function (s) { return A.B - (s - 40) / 60 * (A.B - A.T); };
    var g = c.g;
    g.fillStyle = TINT[sc] + '18'; g.fillRect(A.L, A.T, X(0.2) - A.L, Y(DELIVER) - A.T);
    g.setLineDash([4, 4]); g.strokeStyle = TINT[sc]; g.beginPath(); g.moveTo(A.L, Y(DELIVER)); g.lineTo(A.R, Y(DELIVER)); g.stroke(); g.setLineDash([]);
    g.fillStyle = ink(); g.font = '10px sans-serif'; g.fillText('便宜又好', A.L + 4, A.T + 12);
    pts.forEach(function (p) {
      g.beginPath(); g.arc(X(p.c), Y(p.s), 4, 0, Math.PI * 2);
      g.fillStyle = p.s >= DELIVER ? TINT[sc] : lineCol(); g.fill();
    });
    pts.slice().sort(function (a, b) { return b.s - a.s; }).slice(0, 3).forEach(function (p) {
      g.fillStyle = ink(); g.font = '10px sans-serif'; g.fillText(p.name, X(p.c) + 6, Y(p.s) - 6);
    });
    c.hit = pts.map(function (p) { return { name: p.name, x: X(p.c), y: Y(p.s), label: '$' + p.c.toFixed(3) + ' · ' + p.s.toFixed(1) + ' 分' }; });
  }

  function drawRadar(c) {
    var g = c.g, cx = c.W / 2, cy = c.H / 2 + 4, R = Math.min(c.W / 2 - 58, c.H / 2 - 34);
    var n = SCENES.length;
    var ang = function (i) { return -Math.PI / 2 + i * 2 * Math.PI / n; };
    g.strokeStyle = lineCol(); g.fillStyle = ink(); g.font = '11px sans-serif';
    for (var r = 1; r <= 4; r++) {
      g.beginPath();
      SCENES.forEach(function (s, i) { var x = cx + Math.cos(ang(i)) * R * r / 4, y = cy + Math.sin(ang(i)) * R * r / 4; i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.closePath(); g.stroke();
    }
    SCENES.forEach(function (s, i) {
      g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(ang(i)) * R, cy + Math.sin(ang(i)) * R); g.stroke();
      var lx = cx + Math.cos(ang(i)) * (R + 16), ly = cy + Math.sin(ang(i)) * (R + 16);
      g.fillText(s.n, lx - g.measureText(s.n).width / 2, ly + 4);
    });
    var colors = ['#3B82F6', '#F59E0B'];
    st.sel.slice(0, 2).forEach(function (name, si) {
      g.beginPath();
      SCENES.forEach(function (s, i) {
        var p = scenePt(name, s.k), v = p ? Math.max(0, (p.score - 40) / 60) : 0;
        var x = cx + Math.cos(ang(i)) * R * v, y = cy + Math.sin(ang(i)) * R * v;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      });
      g.closePath(); g.fillStyle = colors[si] + '33'; g.fill(); g.strokeStyle = colors[si]; g.lineWidth = 2; g.stroke(); g.lineWidth = 1;
    });
  }

  function drawBubble(c) {
    var pts = [];
    modelsList().forEach(function (x) { var o = x.m.overall, e = x.m.eff; if (o && e) pts.push({ name: x.name, s: o.score, t: e.min, k: e.inK }); });
    var A = axes(c, { yMin: 60, yMax: 100, yTicks: [60, 70, 80, 90, 100], xTitle: '耗时（分钟，对数）', yTitle: '综合分' });
    var maxK = Math.max.apply(null, pts.map(function (p) { return p.k; })) || 1;
    // 对数轴：1 分钟到 240 分钟；耗时越短越靠左
    var X = function (t) { return A.L + (Math.log10(Math.max(1, t))) / Math.log10(240) * (A.R - A.L); };
    var Y = function (s) { return A.B - (Math.max(60, s) - 60) / 40 * (A.B - A.T); };
    var g = c.g;
    g.fillStyle = '#137A5918'; g.fillRect(A.L, A.T, X(10) - A.L, Y(85) - A.T);
    g.fillStyle = ink(); g.font = '10px sans-serif'; g.fillText('高分 · 高效率', A.L + 4, A.T + 12);
    pts.forEach(function (p) {
      var good = p.s >= 85 && p.t <= 10;
      g.beginPath(); g.arc(X(p.t), Y(p.s), 4 + 12 * Math.sqrt(p.k / maxK), 0, Math.PI * 2);
      g.fillStyle = good ? '#137A59CC' : '#3B82F666'; g.fill();
    });
    // 只标前 3 名，且与已标过的标签保持距离，避免重叠
    var placed = [];
    pts.slice().sort(function (a, b) { return b.s - a.s; }).forEach(function (p) {
      if (placed.length >= 3) return;
      var lx = X(p.t) + 9, ly = Y(p.s) + 4;
      if (placed.some(function (q) { return Math.abs(q.x - lx) < 90 && Math.abs(q.y - ly) < 14; })) return;
      placed.push({ x: lx, y: ly });
      g.fillStyle = ink(); g.font = '10px sans-serif'; g.fillText(p.name, lx, ly);
    });
    c.hit = pts.map(function (p) { return { name: p.name, x: X(p.t), y: Y(p.s), label: p.t.toFixed(1) + ' 分钟 · ' + p.s.toFixed(1) + ' 分' }; });
  }

  function heatHtml() {
    var list = modelsList().filter(function (x) { return x.m.overall; }).sort(function (a, b) { return b.m.overall.score - a.m.overall.score; });
    // 固定列宽：左侧模型名 1fr，五个场景列各 40px，保证每行数字对齐
    var grid = 'display:grid;grid-template-columns:136px repeat(5,minmax(0,1fr));align-items:center;gap:4px;';
    var head = '<div style="' + grid + 'margin-bottom:4px"><span></span>' + SCENES.map(function (s) {
      return '<span title="' + esc(s.n) + '" style="display:flex;justify-content:center;color:' + TINT[s.k] + '">' + icon(s.k, 14) + '</span>';
    }).join('') + '</div>';
    return head + list.map(function (x) {
      return '<div style="' + grid + '"><span style="font-size:12px;line-height:1.25">' + esc(x.name) + '</span>' + SCENES.map(function (s) {
        var p = x.m.scenes[s.k], sc = p ? p.score : null;
        var a = sc == null ? 0 : Math.max(0.12, Math.min(1, (sc - 50) / 50));
        var bg = sc == null ? 'transparent' : TINT[s.k] + Math.round(a * 255).toString(16).padStart(2, '0');
        return '<span style="height:26px;line-height:26px;text-align:center;border-radius:5px;font:600 12px/26px var(--num);background:' + bg + ';color:' + (sc != null && a > 0.55 ? '#fff' : 'var(--ink)') + '">' + (sc == null ? '—' : sc.toFixed(0)) + '</span>';
      }).join('') + '</div>';
    }).join('');
  }

  function registerView(A) {
    var page = A.page, render = A.render;

    function sceneChips() {
      return '<div class="chips">' + SCENES.map(function (s) {
        var on = st.scene === s.k;
        var sty = on ? ' style="background:' + TINT[s.k] + ';border-color:' + TINT[s.k] + ';color:#fff"' : '';
        return '<button class="chip' + (on ? ' on' : '') + '" data-sc="' + s.k + '"' + sty + '>' + icon(s.k, 14) + esc(s.n) + '</button>';
      }).join('') + '</div>';
    }
    function chartTabs() {
      return '<div class="seg-wrap five"><div class="seg">' + CHARTS.map(function (c) {
        return '<button class="' + (st.chart === c.k ? 'on' : '') + '" data-ch="' + c.k + '">' + esc(c.n) + '</button>';
      }).join('') + '</div></div>';
    }
    function listHtml(scene) {
      var list = rows(scene.k);
      if (!list.length) return '<div class="empty"><b>暂无这个场景的数据</b></div>';
      var top = list[0].score;
      return '<div class="list" style="background:var(--surface);border-radius:12px;padding:2px 12px;box-shadow:0 1px 2px rgba(0,0,0,.08)">' + list.map(function (r, i) {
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
          '<div style="display:flex;align-items:center;gap:8px;margin-top:4px">' + badge + '<span style="font-size:11px;color:var(--ink2)">' + (i === 0 ? '本场景领先' : '第 ' + (i + 1) + ' 名') + '</span></div></div>' +
          '<div class="val" style="color:' + (i === 0 ? TINT[scene.k] : 'var(--ink)') + '">' + r.score.toFixed(1) + '<small>/100</small></div>' +
          '<div style="width:100%;height:4px;border-radius:2px;background:var(--surface-2);overflow:hidden;margin-top:2px"><div style="height:100%;width:' + pct + '%;background:' + TINT[scene.k] + ';border-radius:2px"></div></div></div>';
      }).join('') + '</div>';
    }
    function chartBox(title, sub, extra) {
      return '<div class="card" style="padding:12px;background:var(--surface)"><div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px"><b style="font-size:14px">' + esc(title) + '</b><span class="mut" style="font-size:11px">' + esc(sub) + '</span></div>' +
        '<canvas id="scCv" style="display:block"></canvas><p id="scTip" class="mut" style="font-size:12px;min-height:18px;margin:6px 0 0"></p>' + (extra || '') + '</div>';
    }
    function pickChips() {
      var all = modelsList().filter(function (x) { return x.m.overall; }).sort(function (a, b) { return b.m.overall.score - a.m.overall.score; }).slice(0, 8);
      if (!st.sel.length) st.sel = all.slice(0, 2).map(function (x) { return x.name; });
      return '<div class="chips" style="margin-top:8px;flex-wrap:wrap">' + all.map(function (x) {
        var on = st.sel.indexOf(x.name) >= 0;
        return '<button class="chip' + (on ? ' on' : '') + '" data-pick="' + esc(x.name) + '">' + esc(x.name) + '</button>';
      }).join('') + '</div>';
    }
    function chartHtml(scene) {
      if (st.chart === 'list') return listHtml(scene);
      if (st.chart === 'heat') return '<div class="card" style="padding:12px;background:var(--surface)"><b style="font-size:14px">模型 × 场景热力</b><p class="mut" style="font-size:11px;margin:2px 0 8px">颜色越深分数越高，按综合平均分排序</p>' + heatHtml() + '</div>';
      if (st.chart === 'scatter') return chartBox(scene.n + '：得分 × 单份成本', '越靠左上越划算');
      if (st.chart === 'radar') return chartBox('五场景能力雷达', st.sel.length ? '点下方模型切换对比' : '选择模型（最多 2 个）', pickChips());
      if (st.chart === 'bubble') return chartBox('效率：耗时 × 综合分', '气泡越大输入 Token 越多');
      return '';
    }
    function methodology() {
      return '<details class="card" style="margin-top:14px;padding:10px 12px"><summary style="font-size:13px;font-weight:600;cursor:pointer">评测方法</summary>' +
        '<p class="mut" style="font-size:13px;line-height:1.7">各模型围绕统一的设计任务评测，覆盖五类场景。单份产物满分 100 分：' +
        '<b>需求完成度 30 分</b>，逐项核对页面、内容、状态与交互；<b>设计质量 70 分</b>，从布局与可读性、信息层级、风格匹配、配色对比、图片适配五方面评分。' +
        '评分前先检查产物能否正常打开，无法渲染的按零分计。80 分以上为可交付。' +
        '这是原型质量标准，不等同于可直接上线。耗时与成本按实测均值与官方标价估算，不计入评分。</p></details>';
    }
    function drawChart() {
      var scene = SCENES.filter(function (s) { return s.k === st.scene; })[0] || SCENES[0];
      var c = null;
      if (st.chart === 'scatter') { c = setupCanvas('scCv', 300); if (c) drawScatter(c, scene.k); }
      if (st.chart === 'radar') { c = setupCanvas('scCv', 300); if (c) drawRadar(c); }
      if (st.chart === 'bubble') { c = setupCanvas('scCv', 300); if (c) drawBubble(c); }
      if (c && c.hit) {
        c.cv.onclick = function (e) {
          var r = c.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
          var best = null, bd = 1e9;
          c.hit.forEach(function (p) { var d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = p; } });
          var tip = $('#scTip');
          if (best && bd < 22 && tip) tip.textContent = best.name + ' · ' + best.label;
        };
      }
    }

    return {
      view: function (topSeg) {
        var scene = SCENES.filter(function (s) { return s.k === st.scene; })[0] || SCENES[0];
        page.innerHTML = topSeg + '<div class="pad">' + sceneChips() +
          '<div style="display:flex;align-items:center;gap:10px;margin:12px 0 10px;padding:10px 12px;border-radius:12px;background:var(--surface);border:1px solid ' + TINT[scene.k] + '66;color:' + TINT[scene.k] + '">' + icon(scene.k, 22) +
          '<div><b style="font-size:15px">' + esc(scene.n) + '</b><div style="font-size:12px;opacity:.85">' + esc(scene.d) + ' · 满分 100 · 80 分以上可交付</div></div></div>' +
          chartTabs() + '<div style="margin-top:12px">' + chartHtml(scene) + '</div>' + methodology() + '</div>';
        drawChart();
        page.onclick = function (e) {
          var sc = e.target.closest('[data-sc]'); if (sc) { st.scene = sc.getAttribute('data-sc'); render(); page.scrollTop = 0; return; }
          var ch = e.target.closest('[data-ch]'); if (ch) { st.chart = ch.getAttribute('data-ch'); render(); return; }
          var pk = e.target.closest('[data-pick]');
          if (pk) {
            var name = pk.getAttribute('data-pick'), i = st.sel.indexOf(name);
            if (i >= 0) st.sel.splice(i, 1); else { st.sel.push(name); if (st.sel.length > 2) st.sel.shift(); }
            render();
          }
        };
      }
    };
  }

  w.Scenario = { registerView: registerView, SCENES: SCENES };
})(window);
