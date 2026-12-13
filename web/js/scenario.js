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
  // 只有这两张图随场景变化；雷达 / 效率 / 热力 是跨场景的，不显示场景按钮
  var SCENE_VIEWS = ['list', 'scatter'];
  var DELIVER = 80;

  var st = { scene: 'web', chart: 'list', sel: [] };

  function data() { return w.SCENARIO_DATA || { scenes: {}, models: {} }; }
  function rows(key) { return (data().scenes[key] || []).slice().sort(function (a, b) { return b.score - a.score; }); }
  function modelsList() { var m = data().models; return Object.keys(m).map(function (k) { return { name: k, m: m[k] }; }); }
  function scenePt(name, key) { var m = data().models[name]; return m && m.scenes[key] ? m.scenes[key] : null; }
  function ink() { return getComputedStyle(document.documentElement).getPropertyValue('--ink2').trim() || '#666'; }
  function lineCol() { return getComputedStyle(document.documentElement).getPropertyValue('--line').trim() || '#ccc'; }
  /** 模型名 → 厂商 logo（设计场景榜的数据只有模型名，没有厂商字段，按名字前缀猜） */
  var VENDOR = [
    [/deepseek/i, 'DeepSeek'], [/claude|anthropic/i, 'Anthropic'], [/gpt|openai/i, 'OpenAI'], [/gemini|gemma/i, 'Google'],
    [/qwen/i, 'Alibaba'], [/kimi/i, 'Kimi'], [/glm/i, 'Z AI'], [/minimax/i, 'MiniMax'], [/grok/i, 'SpaceXAI'],
    [/mimo|xiaomi/i, 'Xiaomi'], [/hy\d|hunyuan/i, 'Tencent'], [/doubao|seed/i, 'ByteDance Seed'], [/step/i, 'StepFun'],
    [/ernie/i, 'Baidu']
  ];
  function vendorOf(name) {
    var s = String(name || '');
    for (var i = 0; i < VENDOR.length; i++) if (VENDOR[i][0].test(s)) return VENDOR[i][1];
    return '';
  }
  function logoOf(name) {
    var v = vendorOf(name), f = v && w.LOGOS && w.LOGOS[v];
    if (!f) return '<i class="lg ph">' + esc(String(name || '?').slice(0, 1)) + '</i>';
    return '<i class="lg"><img src="assets/logos/' + f + '" alt="" loading="lazy"></i>';
  }
  function icon(k, px) {
    return '<svg width="' + px + '" height="' + px + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none">' + ICON[k] + '</svg>';
  }

  // ---------- canvas ----------
  function setupCanvas(id, cssH) {
    var cv = document.getElementById(id); if (!cv) return null;
    var dpr = w.devicePixelRatio || 1;
    // 画布宽度 = 卡片内容宽（clientWidth 含左右 padding，用计算样式扣掉，避免画布比卡片宽出几像素）
    var pn = cv.parentNode, pcs = getComputedStyle(pn);
    var W = pn.clientWidth - (parseFloat(pcs.paddingLeft) || 0) - (parseFloat(pcs.paddingRight) || 0);
    if (!(W > 40)) W = pn.clientWidth - 24;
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
    return '<div class="sc-heat">' + head + list.map(function (x) {
      return '<div style="' + grid + '"><span class="sc-heat-nm" style="font-size:12px;line-height:1.25">' + esc(x.name) + '</span>' + SCENES.map(function (s) {
        var p = x.m.scenes[s.k], sc = p ? p.score : null;
        var a = sc == null ? 0 : Math.max(0.12, Math.min(1, (sc - 50) / 50));
        var bg = sc == null ? 'transparent' : TINT[s.k] + Math.round(a * 255).toString(16).padStart(2, '0');
        return '<span style="height:26px;line-height:26px;text-align:center;border-radius:5px;font:600 12px/26px var(--num);background:' + bg + ';color:' + (sc != null && a > 0.55 ? '#fff' : 'var(--ink)') + '">' + (sc == null ? '—' : sc.toFixed(0)) + '</span>';
      }).join('') + '</div>';
    }).join('') + '</div>';
  }

  function registerView(A) {
    var page = A.page, render = A.render, openSheet = A.openSheet, closeSheet = A.closeSheet;

    function sceneChips() {
      return '<div class="chips sc-chips">' + SCENES.map(function (s) {
        var on = st.scene === s.k;
        // 选中态用主榜的 .chip.on（不再整颗染成场景色），场景色只留在小图标上
        return '<button class="chip' + (on ? ' on' : '') + '" data-sc="' + s.k + '">' +
          '<span class="sc-ic" style="color:' + TINT[s.k] + '">' + icon(s.k, 14) + '</span>' + esc(s.n) + '</button>';
      }).join('') + '</div>';
    }
    function chartTabs() {
      return '<div class="seg-wrap five sc-tabs"><div class="seg">' + CHARTS.map(function (c) {
        return '<button class="' + (st.chart === c.k ? 'on' : '') + '" data-ch="' + c.k + '">' + esc(c.n) + '</button>';
      }).join('') + '</div></div>';
    }
    // 排行：与主榜完全同构的通栏列表（.seal / .mid / .nm / .sub / .bar-track / .val），整行可点开详情
    function listHtml(scene) {
      var list = rows(scene.k);
      if (!list.length) return '<div class="empty"><b>暂无这个场景的数据</b><p>这个场景的快照还没整理进来。</p></div>';
      var top = list[0].score, M = data().models || {};
      return '<div class="list">' + list.map(function (r, i) {
        var ok = r.score >= DELIVER;
        var p = M[r.name] && M[r.name].scenes ? M[r.name].scenes[scene.k] : null;
        var pct = Math.max(4, Math.round(r.score / top * 100));
        return '<button class="row' + (i < 3 ? ' pod pod-' + (i + 1) : '') + '" data-si="' + i + '">' +
          '<span class="seal' + (i < 3 ? ' top' : '') + '">' + (i + 1) + '</span>' +
          '<div class="mid"><div class="nm">' + logoOf(r.name) + '<span class="nt">' + esc(r.name) + '</span></div>' +
          '<div class="sub"><span class="tag' + (ok ? ' good' : '') + '">' + (ok ? '可交付' : '未达 80') + '</span> ' +
          (i === 0 ? '本场景领先' : '第 ' + (i + 1) + ' 名') + (p && p.cost != null ? ' · 单份 $' + p.cost.toFixed(3) : '') + '</div>' +
          '<div class="bar-track"><div class="bar" style="width:' + pct + '%"></div></div></div>' +
          '<div class="val">' + r.score.toFixed(1) + '<small>/100</small></div></button>';
      }).join('') + '</div>';
    }
    /** 场景榜一行的详情：头部大分数 + 名次 / 百分位 + 五场景条 + 成本与效率 */
    function rowSheet(scene, r, idx) {
      if (!openSheet) return;
      var list = rows(scene.k), M = data().models || {}, m = M[r.name] || {};
      var below = list.filter(function (x) { return x.score < r.score; }).length;
      var pr = list.length > 1 ? Math.round(below / (list.length - 1) * 100) : 0;
      var dims = '<div class="ar-dims">' + SCENES.map(function (s) {
        var q = m.scenes ? m.scenes[s.k] : null, v = q ? q.score : null;
        var tone = v == null ? 'mute' : v >= 85 ? 'zhu' : v >= DELIVER ? 'dian' : 'mute';
        return '<div class="ar-dim"><span>' + esc(s.n) + '</span><b>' + (v == null ? '—' : v.toFixed(1)) + '</b>' +
          '<div class="radar-track"><i class="t-' + tone + '" style="width:' + (v == null ? 0 : Math.max(0, Math.min(100, v)).toFixed(0)) + '%"></i></div></div>';
      }).join('') + '</div>';
      var ov = m.overall || {}, ef = m.eff || {}, p = m.scenes ? m.scenes[scene.k] : null;
      var h = '<h2 class="h2lg">' + logoOf(r.name) + '<span>' + esc(r.name) + '</span></h2>' +
        '<p class="mut" style="margin:-4px 0 10px;font-size:12.5px">' + esc(scene.n) + ' · ' + esc(scene.d) + '</p>' +
        '<div class="ar-hero"><div class="ar-hero-l"><i class="ar-ic">' + icon(scene.k, 18) + '</i><b>' + r.score.toFixed(1) + '</b><small>/ 100</small></div>' +
        '<div class="ar-hero-r"><span>第 ' + (idx + 1) + ' 名 · 共 ' + list.length + ' 个</span><span>超过本场景 ' + pr + '% 模型</span>' +
        '<span>' + (r.score >= DELIVER ? '达到可交付线（80）' : '未达可交付线（80）') + '</span></div></div>' +
        '<div class="sec ar-sec" style="padding-left:0">五个场景得分（百分制）</div>' + dims +
        '<div class="sec ar-sec" style="padding-left:0">成本与效率</div>' +
        '<div class="kv"><span>本场景单份成本</span><span>' + (p && p.cost != null ? '$' + p.cost.toFixed(3) : '—') + '</span></div>' +
        '<div class="kv"><span>全场景平均分</span><span>' + (ov.score != null ? ov.score.toFixed(1) : '—') + '</span></div>' +
        '<div class="kv"><span>平均单份成本</span><span>' + (ov.cost != null ? '$' + ov.cost.toFixed(3) : '—') + '</span></div>' +
        '<div class="kv"><span>平均完成耗时</span><span>' + (ef.min != null ? ef.min.toFixed(1) + ' 分钟' : '—') + '</span></div>' +
        '<div class="kv"><span>平均输入 / 输出</span><span>' + (ef.inK != null ? ef.inK.toFixed(0) + 'K / ' + (ef.outK != null ? ef.outK.toFixed(0) : '—') + 'K token' : '—') + '</span></div>' +
        '<div class="btns"><button class="btn main" id="cl">关闭</button></div>';
      openSheet(h, function (el) {
        var c = (el || document).querySelector('#cl');
        if (c) c.onclick = function () { if (closeSheet) closeSheet(); };
      });
    }
    function chartBox(title, sub, extra) {
      return '<div class="card sc-box"><div class="sc-box-hd"><b>' + esc(title) + '</b><span class="mut">' + esc(sub) + '</span></div>' +
        '<canvas id="scCv" style="display:block"></canvas><p id="scTip" class="mut sc-tip"></p>' + (extra || '') + '</div>';
    }
    function pickChips() {
      var all = modelsList().filter(function (x) { return x.m.overall; }).sort(function (a, b) { return b.m.overall.score - a.m.overall.score; }).slice(0, 8);
      if (!st.sel.length) st.sel = all.slice(0, 2).map(function (x) { return x.name; });
      return '<div class="chips sc-picks">' + all.map(function (x) {
        var on = st.sel.indexOf(x.name) >= 0;
        return '<button class="chip' + (on ? ' on' : '') + '" data-pick="' + esc(x.name) + '">' + esc(x.name) + '</button>';
      }).join('') + '</div>';
    }
    function chartHtml(scene) {
      if (st.chart === 'list') return listHtml(scene);
      if (st.chart === 'heat') return '<div class="card sc-box"><div class="sc-box-hd"><b>模型 × 场景热力</b></div><p class="mut sc-box-sub">颜色越深分数越高，按综合平均分排序</p>' + heatHtml() + '</div>';
      if (st.chart === 'scatter') return chartBox(scene.n + '：得分 × 单份成本', '越靠左上越划算');
      if (st.chart === 'radar') return chartBox('五场景能力雷达', st.sel.length ? '点下方模型切换对比' : '选择模型（最多 2 个）', pickChips());
      if (st.chart === 'bubble') return chartBox('效率：耗时 × 综合分', '气泡越大输入 Token 越多');
      return '';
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
        page.innerHTML = '<div class="rk-tabs">' + topSeg + '</div>' + (SCENE_VIEWS.indexOf(st.chart) >= 0 ? sceneChips() : '') +
          chartTabs() + '<div class="sc-body">' + chartHtml(scene) + '</div>';
        drawChart();
        // 只给本页自己的按钮绑定；不接管 page.onclick，顶部分段（大语言 / 设计场景 / 其他）仍由 app.js 处理
        [].forEach.call(page.querySelectorAll('[data-sc]'), function (b) {
          b.addEventListener('click', function () { st.scene = b.getAttribute('data-sc'); render(); page.scrollTop = 0; });
        });
        [].forEach.call(page.querySelectorAll('[data-ch]'), function (b) {
          b.addEventListener('click', function () { st.chart = b.getAttribute('data-ch'); render(); });
        });
        [].forEach.call(page.querySelectorAll('[data-si]'), function (b) {
          b.addEventListener('click', function () {
            var i = +b.getAttribute('data-si'), list = rows(scene.k);
            if (list[i]) rowSheet(scene, list[i], i);
          });
        });
        [].forEach.call(page.querySelectorAll('[data-pick]'), function (b) {
          b.addEventListener('click', function () {
            var name = b.getAttribute('data-pick'), i = st.sel.indexOf(name);
            if (i >= 0) st.sel.splice(i, 1); else { st.sel.push(name); if (st.sel.length > 2) st.sel.shift(); }
            render();
          });
        });
      }
    };
  }

  w.Scenario = { registerView: registerView, SCENES: SCENES };
})(window);
