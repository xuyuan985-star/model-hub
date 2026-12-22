/* tycoon-stage.js — 星樱商业街 4.0：全屏 2.5D 双层互动小镇地图引擎（4街区×7店=28店 + 喷泉广场 + 双层行人 + 浅色K线） */
(function (w) {
  'use strict';

  var imgCache = {};
  function getImg(src) {
    if (!src) return null;
    if (imgCache[src]) return imgCache[src];
    var im = new Image();
    var rec = { img: im, ok: false };
    im.onload = function () { rec.ok = true; };
    im.src = src;
    imgCache[src] = rec;
    return rec;
  }

  function resolveCardWaifu(m) {
    if (!m || !w.Game) return { fam:'Gemini', pxFile:'ref-gemini', skinName:'双子娘', famTitle:'双子娘' };
    var fam = w.Game.pxFamily(m), px = w.Game.pxCard(m);
    if (!px) {
      var famCfg = w.TycoonData.FAMILIES[fam] || w.TycoonData.FAMILIES.Gemini;
      px = { f: famCfg.defaultPx, n: famCfg.name };
    }
    return { fam:fam, pxFile:px.f, skinName:m.name || px.n, famTitle:px.n };
  }
  function pxUrl(pxFile) { return w.Game.pxUrl(pxFile); }

  var FONT_UI = '"PingFang SC","HarmonyOS Sans SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif';

  // 浅色晴空风高清股票走势图（支持手机 Retina 高分屏 DPR 缩放）
  function drawStockChart(canvas, stockDef, st, profitThreshold) {
    if (!canvas || !stockDef || !st) return;
    var dpr = Math.min(2.5, Math.max(1.5, w.devicePixelRatio || 2));
    var W = 460, H = 150;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#fffdf9';
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = 'rgba(139, 92, 156, 0.12)';
    ctx.lineWidth = 1;
    for (var gy = 24; gy < H; gy += 30) {
      ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke();
    }

    var hist = st.history || [];
    if (hist.length < 2) return;
    var minP = hist[0], maxP = hist[0], i;
    for (i = 1; i < hist.length; i++) {
      if (hist[i] < minP) minP = hist[i];
      if (hist[i] > maxP) maxP = hist[i];
    }
    var th = profitThreshold || 0.08;
    if (st.shares > 0 && st.avgCost > 0) {
      if (st.avgCost * 0.96 < minP) minP = st.avgCost * 0.96;
      if (st.avgCost * (1 + th + 0.03) > maxP) maxP = st.avgCost * (1 + th + 0.03);
    }
    var pad = Math.max(3, (maxP - minP) * 0.15);
    minP -= pad; maxP += pad;

    function mx(idx) { return 10 + (idx / (hist.length - 1)) * (W - 20); }
    function my(val) { return H - 14 - ((val - minP) / Math.max(1, maxP - minP)) * (H - 28); }

    if (st.shares > 0 && st.avgCost > 0) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      var cy = my(st.avgCost);
      ctx.strokeStyle = '#d97706';
      ctx.beginPath(); ctx.moveTo(8, cy); ctx.lineTo(W - 8, cy); ctx.stroke();
      ctx.fillStyle = '#b45309';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText('成本 ' + st.avgCost.toFixed(1), 12, Math.max(11, cy - 3));
      var ty = my(st.avgCost * (1 + th));
      ctx.strokeStyle = '#0284c7';
      ctx.beginPath(); ctx.moveTo(8, ty); ctx.lineTo(W - 8, ty); ctx.stroke();
      ctx.fillStyle = '#0369a1';
      ctx.fillText('💎+' + Math.round(th * 100) + '%产钻线', W - 96, Math.max(11, ty - 3));
      ctx.restore();
    }

    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, stockDef.color + '55');
    grad.addColorStop(1, stockDef.color + '06');
    ctx.beginPath();
    for (i = 0; i < hist.length; i++) {
      if (i === 0) ctx.moveTo(mx(i), my(hist[i]));
      else ctx.lineTo(mx(i), my(hist[i]));
    }
    ctx.lineTo(mx(hist.length - 1), H - 6);
    ctx.lineTo(mx(0), H - 6);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    for (i = 0; i < hist.length; i++) {
      if (i === 0) ctx.moveTo(mx(i), my(hist[i]));
      else ctx.lineTo(mx(i), my(hist[i]));
    }
    ctx.strokeStyle = stockDef.color;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    var lx = mx(hist.length - 1), ly = my(hist[hist.length - 1]);
    ctx.beginPath();
    ctx.arc(lx, ly, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.strokeStyle = stockDef.color;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // ==================== 全屏 2.5D 双层互动商业小镇引擎 ====================
  var WALKER_SPRITES = [
    'ref-gemini', 'ref-deepseek', 'ref-doubao', 'ref-claude', 'ref-gpt', 'ref-qwen',
    'ref-kimi', 'ref-glm', 'ref-minimax', 'ref-llama', 'ref-seed', 'ref-mistral'
  ];
  var WALKER_CHATS = ['限定吧唧♡', '好香呀♪', '圣地巡礼!', '尊い!!', '再来一杯~', '冲鸭★', '拍立得打卡!'];
  var WISH_POOL = [
    { kind: 'order', icon: '🍵', label: '点单!', mult: 1.0, fev: 4, col: '#f59e0b' },
    { kind: 'order', icon: '🍰', label: '甜品!', mult: 1.15, fev: 5, col: '#ec4899' },
    { kind: 'order', icon: '🍜', label: '加面!', mult: 1.2, fev: 5, col: '#f97316' },
    { kind: 'photo', icon: '📸', label: '打卡!', mult: 1.35, fev: 7, col: '#0ea5e9' },
    { kind: 'cat', icon: '🐾', label: '喵呜♡', mult: 1.5, fev: 8, col: '#f43f5e' },
    { kind: 'vip', icon: '👑', label: 'VIP品鉴', mult: 2.2, fev: 12, col: '#d97706' }
  ];

  function roundBox(ctx, x, y, w, h, r, fill, stroke, lw) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 2; ctx.stroke(); }
  }

  function drawSakuraTree(ctx, cx, cy, scale, isNight, nowSec) {
    var s = scale || 1;
    var sway = Math.sin(nowSec * 1.6 + cx * 0.03) * 1.8;
    // 树影
    ctx.fillStyle = isNight ? 'rgba(10,12,30,0.35)' : 'rgba(120,76,108,0.16)';
    ctx.beginPath(); ctx.ellipse(cx, cy + 4 * s, 22 * s, 7 * s, 0, 0, Math.PI * 2); ctx.fill();
    // 树干
    ctx.fillStyle = '#7c4f3d';
    ctx.fillRect(cx - 4 * s, cy - 26 * s, 8 * s, 30 * s);
    // 樱花树冠（三团云朵层次）
    var c1 = isNight ? '#c084fc' : '#ff9ebb';
    var c2 = isNight ? '#f472b6' : '#ffc2d4';
    var c3 = isNight ? '#fbcfe8' : '#ffe5ec';
    ctx.fillStyle = c1;
    ctx.beginPath(); ctx.arc(cx - 14 * s + sway, cy - 28 * s, 16 * s, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + 14 * s + sway, cy - 26 * s, 15 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = c2;
    ctx.beginPath(); ctx.arc(cx + sway, cy - 38 * s, 19 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = c3;
    ctx.beginPath(); ctx.arc(cx - 4 * s + sway, cy - 42 * s, 10 * s, 0, Math.PI * 2); ctx.fill();
  }

  function drawFountain(ctx, cx, cy, nowSec, isNight) {
    // 广场石台
    ctx.fillStyle = isNight ? 'rgba(56,189,248,0.16)' : 'rgba(255,255,255,0.65)';
    ctx.beginPath(); ctx.ellipse(cx, cy + 6, 72, 22, 0, 0, Math.PI * 2); ctx.fill();
    // 喷泉池边
    ctx.fillStyle = '#e7d9e4';
    ctx.strokeStyle = '#6d557d';
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.ellipse(cx, cy + 4, 46, 15, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // 池水
    ctx.fillStyle = isNight ? '#38bdf8' : '#7dd3fc';
    ctx.beginPath(); ctx.ellipse(cx, cy + 2, 38, 11, 0, 0, Math.PI * 2); ctx.fill();
    // 水波纹
    var rWave = 10 + ((nowSec * 18) % 24);
    ctx.strokeStyle = 'rgba(255,255,255,' + (1 - (rWave - 10) / 24).toFixed(2) + ')';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.ellipse(cx, cy + 2, rWave, rWave * 0.28, 0, 0, Math.PI * 2); ctx.stroke();
    // 喷泉柱与水花
    ctx.fillStyle = '#fff8fb';
    ctx.fillRect(cx - 6, cy - 16, 12, 18);
    ctx.beginPath(); ctx.ellipse(cx, cy - 16, 14, 5, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    for (var fi = -2; fi <= 2; fi++) {
      var arcH = 12 + Math.sin(nowSec * 8 + fi) * 3;
      ctx.strokeStyle = 'rgba(224,242,254,0.92)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 18);
      ctx.quadraticCurveTo(cx + fi * 9, cy - 18 - arcH, cx + fi * 15, cy + 1);
      ctx.stroke();
    }
  }

  function createStage() {
    var canvas = null, ctx = null, raf = 0, lastMs = 0;
    // 宽景双层 2.5D 小镇画布：支持近景横滑与全景 100% 满屏无上下留白动态相机！
    var W = 740, H = 720;
    var cam = { viewW: W, viewH: H, offX: 0, offY: 0 };
    function syncCamera() {
      if (!canvas || !ctx) return;
      var rect = canvas.getBoundingClientRect();
      var cw = Math.max(1, Math.round(rect.width));
      var ch = Math.max(1, Math.round(rect.height));
      if (cw < 20 || ch < 20) return;
      var dpr = Math.min(2.5, Math.max(1.75, w.devicePixelRatio || 2));
      var isFitAll = canvas.parentElement.classList.contains('fit-all');
      // Keep the painted background full-bleed. Fit the interactive street between
      // the actual HUD and rail, including safe-area insets and the landscape HUD.
      var layer = canvas.parentElement.parentElement;
      var hud = layer.querySelector('.ty-hud-top').getBoundingClientRect();
      var rail = layer.querySelector('#tySideRail').getBoundingClientRect();
      var dock = layer.querySelector('#tyNav').getBoundingClientRect();
      var hint = layer.querySelector('#tyWorldHint:not([hidden]), #tyFtueBar:not([hidden])');
      var landscape = hud.right < rail.left;
      var left = landscape ? hud.right + 4 : 0;
      var right = cw - (layer.getBoundingClientRect().right - rail.left);
      var top = landscape ? 0 : hud.bottom - rect.top;
      var bottom = (landscape || !hint ? dock.top : hint.getBoundingClientRect().top) - rect.top;
      // Near view scrolls horizontally. The extra margin lets the final shop clear the rail.
      var freeW = Math.max(1, right - left);
      var freeH = Math.max(1, bottom - top);
      var scale = Math.min(freeW / W, freeH / (isFitAll ? H : 570), ch / H);
      var viewW = cw / scale, viewH = ch / scale;
      var offX = (left + freeW / 2) / scale - W / 2;
      var offY = Math.max(0, Math.min(viewH - H, (top + freeH / 2) / scale - H / 2));
      var bw = Math.round(cw * dpr), bh = Math.round(ch * dpr);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
      cam.viewW = viewW; cam.viewH = viewH; cam.offX = offX; cam.offY = offY;
      ctx.setTransform(bw / viewW, 0, 0, bh / viewH, 0, 0);
    }
    var catalogList, catMap = {}, shopFx = {}, shockwaves = [];
    function triggerShopFx(id, kind) {
      var k = kind || 'tap';
      var isBig = (k === 'open' || k === 'milestone');
      var nowSec = performance.now() / 1000;
      shopFx[id] = { start: nowSec, kind: k, big: isBig };
      // Locate slot coordinates for shockwaves & stardust burst
      var S = getStateFn ? getStateFn() : null;
      if (S && w.TycoonData) {
        if (typeof id === 'string' && id.indexOf('wonder_') === 0) {
          var wdKey = id.slice(7);
          var wr = DISTRICT_WONDERS[wdKey];
          if (wr) {
            var wcx = wr.x + wr.w / 2, wcy = wr.y + wr.h * 0.56;
            var wPalette = wdKey === 'akiba'
              ? ['#22d3ee', '#f472b6', '#a855f7']
              : wdKey === 'harajuku'
                ? ['#f9a8d4', '#5eead4', '#c4b5fd']
                : wdKey === 'skyline'
                  ? ['#fde047', '#ffffff', '#7dd3fc']
                  : wdKey === 'cosmos'
                    ? ['#c084fc', '#fde047', '#38bdf8']
                    : ['#ff9ebb', '#fde047', '#fb7185'];
            var wCol = isBig ? wPalette[0] : wPalette[1];
            shockwaves.push({ x: wcx, y: wr.y + wr.h - 4, r0: wr.w * 0.22, r1: wr.w * (isBig ? 1.15 : 0.76), col: wCol, start: nowSec, dur: isBig ? 0.95 : 0.55, lw: isBig ? 6 : 3.5 });
            if (isBig) shockwaves.push({ x: wcx, y: wr.y + wr.h - 4, r0: wr.w * 0.14, r1: wr.w * 0.88, col: wPalette[2], start: nowSec + 0.14, dur: 0.82, lw: 4 });
            var wpCnt = isBig ? 28 : 10;
            for (var wpi = 0; wpi < wpCnt; wpi++) {
              var wang = (Math.PI * 2 * wpi) / wpCnt + Math.random() * 0.3;
              var wsp = (isBig ? 62 : 36) + Math.random() * (isBig ? 85 : 44);
              bursts.push({
                x: wcx + (Math.random() - 0.5) * 40,
                y: wcy + (Math.random() - 0.5) * 28,
                vx: Math.cos(wang) * wsp, vy: Math.sin(wang) * wsp - (isBig ? 54 : 28),
                col: wPalette[wpi % wPalette.length],
                star: wdKey !== 'harajuku' || (wpi % 2 === 0), sz: isBig ? (5 + Math.random() * 2.5) : 3.8, life: isBig ? 1.05 : 0.72, maxLife: isBig ? 1.05 : 0.72
              });
            }
            return;
          }
        }
        if (id === 'citadel_spire') {
          var ctr = CITADEL_TOWER_SLOT;
          var ccx = ctr.x + ctr.w / 2, ccy = ctr.y + ctr.h * 0.52;
          shockwaves.push({ x: ccx, y: ctr.y + ctr.h, r0: 28, r1: isBig ? 210 : 138, col: '#38bdf8', start: nowSec, dur: isBig ? 0.95 : 0.56, lw: isBig ? 6 : 3.5 });
          if (isBig) shockwaves.push({ x: ccx, y: ctr.y + ctr.h, r0: 18, r1: 168, col: '#fde047', start: nowSec + 0.14, dur: 0.82, lw: 4 });
          var cpCnt = isBig ? 28 : 12;
          for (var cpi = 0; cpi < cpCnt; cpi++) {
            var cang = (Math.PI * 2 * cpi) / cpCnt + Math.random() * 0.3;
            var csp = (isBig ? 60 : 38) + Math.random() * (isBig ? 85 : 44);
            bursts.push({
              x: ccx + (Math.random() - 0.5) * 34, y: ccy + (Math.random() - 0.5) * 28,
              vx: Math.cos(cang) * csp, vy: Math.sin(cang) * csp - (isBig ? 52 : 26),
              col: cpi % 3 === 0 ? '#38bdf8' : cpi % 3 === 1 ? '#e0f2fe' : '#fde047',
              star: true, sz: isBig ? 5.5 : 4, life: isBig ? 1.05 : 0.72, maxLife: isBig ? 1.05 : 0.72
            });
          }
          return;
        }
        if (typeof id === 'string' && id.indexOf('orn_') === 0 && w.TycoonData && w.TycoonData.CITADEL_CFG) {
          var ornId = id.slice(4);
          var orns = w.TycoonData.CITADEL_CFG.ornaments || [];
          for (var oi2 = 0; oi2 < orns.length; oi2++) {
            if (orns[oi2].id === ornId && CITADEL_ORN_SLOTS[orns[oi2].slotIdx]) {
              var os = CITADEL_ORN_SLOTS[orns[oi2].slotIdx];
              var ocx = os.x + os.w / 2, ocy = os.y + os.h * 0.56;
              shockwaves.push({ x: ocx, y: os.y + os.h, r0: 20, r1: 112, col: orns[oi2].accent || '#38bdf8', start: nowSec, dur: 0.65, lw: 4 });
              for (var opi = 0; opi < 16; opi++) {
                var oang = (Math.PI * 2 * opi) / 16 + Math.random() * 0.3;
                var osp = 40 + Math.random() * 55;
                bursts.push({
                  x: ocx, y: ocy, vx: Math.cos(oang) * osp, vy: Math.sin(oang) * osp - 34,
                  col: opi % 2 === 0 ? (orns[oi2].accent || '#38bdf8') : '#ffffff',
                  star: true, sz: 4.2, life: 0.8, maxLife: 0.8
                });
              }
              return;
            }
          }
        }
        var dShops = w.TycoonData.SHOPS.filter(function (s) { return s.district === S.currentDistrict; });
        var curSlots = getSlots(S.currentDistrict);
        for (var i = 0; i < dShops.length && i < curSlots.length; i++) {
          if (dShops[i].id === id) {
            var r = curSlots[i];
            var cx = r.x + r.w / 2, cy = r.y + r.h * 0.58;
            var col = isBig ? '#fbbf24' : k === 'hawk' ? '#f472b6' : k === 'upgrade' ? '#fcd34d' : '#fff7ed';
            shockwaves.push({ x: cx, y: r.y + r.h, r0: r.w * 0.25, r1: r.w * (isBig ? 0.95 : 0.68), col: col, start: nowSec, dur: isBig ? 0.85 : 0.52, lw: isBig ? 5 : 3 });
            if (isBig) {
              shockwaves.push({ x: cx, y: r.y + r.h, r0: r.w * 0.15, r1: r.w * 0.72, col: '#f472b6', start: nowSec + 0.12, dur: 0.72, lw: 3.5 });
            }
            var pCount = isBig ? 22 : k === 'upgrade' ? 12 : k === 'hawk' ? 14 : 6;
            for (var pi = 0; pi < pCount; pi++) {
              var ang = (Math.PI * 2 * pi) / pCount + Math.random() * 0.35;
              var sp = (isBig ? 55 : 34) + Math.random() * (isBig ? 75 : 42);
              var pCol = isBig ? (pi % 3 === 0 ? '#fef08a' : pi % 3 === 1 ? '#f472b6' : '#38bdf8') : col;
              bursts.push({
                x: cx + (Math.random() - 0.5) * 28,
                y: cy + (Math.random() - 0.5) * 20,
                vx: Math.cos(ang) * sp,
                vy: Math.sin(ang) * sp - (isBig ? 48 : 26),
                col: pCol,
                star: isBig || (pi % 2 === 0),
                sz: isBig ? (4.5 + Math.random() * 2.5) : 3.6,
                life: isBig ? 0.95 : 0.68,
                maxLife: isBig ? 0.95 : 0.68
              });
            }
            break;
          }
        }
      }
    }
    function celebrate(id, big) {
      triggerShopFx(id, big ? 'milestone' : 'upgrade');
    }
    // 四大商业街各具迥异城镇构图（告别雷同模板！樱花=顶中御殿古街 · 秋叶=右上电波塔斜交赛博大道 · 原宿=圆心环形游园 · 星穹=左上云巅跌水阶梯）
    var DISTRICT_WONDERS = {
      sakura:   { x: 265, y: 112, w: 210, h: 156, tier: 0 }, // ① 顶中轴对称御殿
      akiba:    { x: 462, y: 74,  w: 186, h: 134, tier: 0 }, // ② 精准居中右上发光八角赛博平台！
      harajuku: { x: 266, y: 276, w: 208, h: 154, tier: 1 }, // ③ 正圆心旋转宫殿（众星拱月！）
      skyline:  { x: 54,  y: 74,  w: 182, h: 134, tier: 0 }, // ④ 精准居中左上黄金星盘圆台！
      cosmos:   { x: 486, y: 82,  w: 202, h: 146, tier: 0 }  // ⑦ 精准居中右上浮空黄金星盘圣岛！
    };
    var DISTRICT_SLOTS = {
      // ① 樱花学园通：顶中轴对称古街御殿 + 两侧对称商铺 + 下层三连步行街（充足纵向间距防名牌遮挡）
      sakura: [
        { idx: 0, tier: 0, x: 26,  y: 154, w: 156, h: 108 },
        { idx: 1, tier: 0, x: 558, y: 154, w: 156, h: 108 },
        { idx: 2, tier: 1, x: 34,  y: 326, w: 156, h: 106 },
        { idx: 3, tier: 1, x: 550, y: 326, w: 156, h: 106 },
        { idx: 4, tier: 1, x: 30,  y: 486, w: 156, h: 106 },
        { idx: 5, tier: 1, x: 292, y: 486, w: 156, h: 106 },
        { idx: 6, tier: 1, x: 554, y: 486, w: 156, h: 106 }
      ],
      // ② 秋叶霓虹街：严格对齐底图 7 块发光霓虹地块（绝不踩斜向主干道与斑马线！）
      akiba: [
        { idx: 0, tier: 0, x: 34,  y: 81,  w: 140, h: 94 }, // 左上梯形地块
        { idx: 1, tier: 0, x: 213, y: 138, w: 144, h: 98 }, // 中上五边形地块
        { idx: 2, tier: 1, x: 13,  y: 347, w: 144, h: 98 }, // 左中大梯形地块
        { idx: 3, tier: 1, x: 224, y: 360, w: 144, h: 98 }, // 中央三角梯形地块
        { idx: 4, tier: 1, x: 536, y: 286, w: 144, h: 98 }, // 右中电波塔下方地块
        { idx: 5, tier: 1, x: 65,  y: 484, w: 144, h: 98 }, // 左下矩形地块
        { idx: 6, tier: 1, x: 515, y: 483, w: 144, h: 98 }  // 右下梯形地块
      ],
      // ③ 原宿潮玩大道：围绕正圆心旋转宫殿的环形众星拱月花园布局（顶3弧 + 侧2翼 + 底2弧）
      harajuku: [
        { idx: 0, tier: 0, x: 32,  y: 120, w: 154, h: 106 }, // 左上花廊弧位
        { idx: 1, tier: 0, x: 293, y: 110, w: 154, h: 106 }, // 顶中花门弧位（避开圆心宫殿标签）
        { idx: 2, tier: 0, x: 554, y: 120, w: 154, h: 106 }, // 右上花廊弧位
        { idx: 3, tier: 1, x: 18,  y: 312, w: 152, h: 106 }, // 宫殿左翼花坪
        { idx: 4, tier: 1, x: 570, y: 312, w: 152, h: 106 }, // 宫殿右翼花坪
        { idx: 5, tier: 1, x: 90,  y: 488, w: 154, h: 106 }, // 左下玫瑰弧位
        { idx: 6, tier: 1, x: 496, y: 488, w: 154, h: 106 }  // 右下玫瑰弧位
      ],
      // ④ 星穹中央CBD：7 座云端建筑像素级严丝合缝落位在 7 块金边白玉方台正中央（绝不悬空压瀑布！）
      skyline: [
        { idx: 0, tier: 0, x: 288, y: 141, w: 148, h: 100 }, // 上排中白玉方台
        { idx: 1, tier: 0, x: 490, y: 141, w: 148, h: 100 }, // 上排右白玉方台
        { idx: 2, tier: 1, x: 55,  y: 308, w: 148, h: 100 }, // 中排左白玉方台
        { idx: 3, tier: 1, x: 287, y: 308, w: 148, h: 100 }, // 中排中白玉方台
        { idx: 4, tier: 1, x: 521, y: 308, w: 148, h: 100 }, // 中排右白玉方台
        { idx: 5, tier: 1, x: 123, y: 458, w: 148, h: 98  }, // 下排左白玉方台
        { idx: 6, tier: 1, x: 452, y: 458, w: 148, h: 98  }  // 下排右白玉方台
      ],
      // ⑦ 银河幻梦回廊：7 座极光浮空神殿商铺严丝合缝落位在 7 块金边大理石星台正中（避开右上圣岛与新月喷泉！）
      cosmos: [
        { idx: 0, tier: 0, x: 88,  y: 170, w: 146, h: 98 }, // 上排左星台
        { idx: 1, tier: 0, x: 238, y: 152, w: 146, h: 98 }, // 上排中星台
        { idx: 2, tier: 1, x: 63,  y: 312, w: 146, h: 98 }, // 中排左星台
        { idx: 3, tier: 1, x: 290, y: 304, w: 146, h: 98 }, // 中排中星台
        { idx: 4, tier: 1, x: 91,  y: 460, w: 146, h: 98 }, // 下排左星台
        { idx: 5, tier: 1, x: 273, y: 460, w: 146, h: 98 }, // 下排中星台
        { idx: 6, tier: 1, x: 514, y: 460, w: 146, h: 98 }  // 下排右星台
      ]
    };
    function getSlots(distId) {
      return DISTRICT_SLOTS[distId] || DISTRICT_SLOTS.sakura;
    }
    // 第五街区「星海灯会水街」三大手绘二次元地标建筑（严格贴合实图三处暖光石板广场空地，绝不压河道与台阶）
    var LANTERN_LANDMARKS = [
      { id: 'shrine', arch: 'shrine', name: '⛩️ 星樱祈愿社', tag: '天灯灵签', x: 296, y: 168, w: 174, h: 120, roof: '#f43f5e', glow: 'rgba(251, 191, 36, 0.30)' },
      { id: 'alchemy', arch: 'alchemy', name: '🧪 星光炼金茶吧', tag: '推理炼金', x: 40, y: 384, w: 170, h: 118, roof: '#38bdf8', glow: 'rgba(56, 189, 248, 0.28)' },
      { id: 'pavilion', arch: 'pavilion', name: '🏛️ 秘宝拍卖阁', tag: '竞拍 & 夜巡', x: 492, y: 404, w: 174, h: 120, roof: '#a855f7', glow: 'rgba(251, 191, 36, 0.28)' }
    ];
    // 第六街区「星钻秘境」唯一中央星钻圣塔 + 周边 6 处加成配饰地形（像素级严丝合缝居中对应 7 块白玉晶台！）
    var CITADEL_TOWER_SLOT = { x: 256, y: 230, w: 214, h: 174 };
    var CITADEL_ORN_SLOTS = [
      { idx: 0, tier: 0, x: 109, y: 125, w: 128, h: 92 }, // 左上晶台 · 苍穹晶脉涌泉
      { idx: 1, tier: 0, x: 490, y: 125, w: 128, h: 92 }, // 右上晶台 · 星芒折射棱镜阵
      { idx: 2, tier: 1, x: 18,  y: 282, w: 128, h: 92 }, // 左中晶台 · 晶穹储钻秘库
      { idx: 3, tier: 1, x: 576, y: 282, w: 128, h: 92 }, // 右中晶台 · 陨星共振仪
      { idx: 4, tier: 1, x: 98,  y: 449, w: 128, h: 92 }, // 左下晶台 · 星露浮空花坛
      { idx: 5, tier: 1, x: 497, y: 449, w: 128, h: 92 }  // 右下晶台 · 天穹聚能方尖碑
    ];

    // 双层热闹行人（上层 5 人 + 下层 7 人）
    var walkers = [];
    for (var wi = 0; wi < 12; wi++) {
      var tier = wi < 5 ? 0 : 1;
      var baseY = tier === 0 ? (316 + (wi % 3) * 10) : (590 + (wi % 3) * 12);
      walkers.push({
        idx: wi,
        tier: tier,
        x: (wi * 97 + 45) % W,
        y: baseY,
        dir: wi % 2 === 0 ? 1 : -1,
        spd: 22 + (wi * 7) % 18,
        px: WALKER_SPRITES[wi % WALKER_SPRITES.length],
        isPet: wi === 3 || wi === 9,
        phase: wi * 1.1,
        chat: wi % 3 === 0 ? WALKER_CHATS[wi % WALKER_CHATS.length] : '',
        wish: null,
        happyUntil: 0
      });
    }

    var petals = [];
    for (var pi = 0; pi < 42; pi++) {
      petals.push({
        x: Math.random() * W, y: Math.random() * H,
        vx: -10 - Math.random() * 14, vy: 14 + Math.random() * 18,
        sz: 2.8 + Math.random() * 3.8,
        rot: Math.random() * Math.PI * 2, vrot: (Math.random() - 0.5) * 3.2,
        phase: Math.random() * Math.PI * 2,
        amp: 14 + Math.random() * 22,
        spd: 0.7 + Math.random() * 0.9,
        cool: Math.random() * 4.5
      });
    }
    var floaters = [];
    var bursts = [];
    var getStateFn = null;
    var lastBubbleAt = 0;
    var nextWishAt = 1.0;

    function spawnFloater(x, y, txt, col) {
      floaters.push({ x: x, y: y, txt: txt, col: col || '#f59e0b', life: 1.3 });
    }

    function spawnBurst(x, y, col) {
      for (var bi = 0; bi < 9; bi++) {
        var ang = (Math.PI * 2 * bi) / 9 + Math.random() * 0.3;
        var sp = 30 + Math.random() * 42;
        bursts.push({ x: x, y: y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 20, col: col || '#fbbf24', life: 0.68 });
      }
    }

    function summonCustomers(count) {
      var n = count || 3, spawned = 0;
      for (var i = 0; i < walkers.length && spawned < n; i++) {
        var wk = walkers[(i + Math.floor(Math.random() * walkers.length)) % walkers.length];
        if (!wk.wish) {
          var tpl = wk.isPet ? WISH_POOL[4] : WISH_POOL[Math.floor(Math.random() * WISH_POOL.length)];
          wk.wish = { kind: tpl.kind, icon: tpl.icon, label: tpl.label, mult: tpl.mult, fev: tpl.fev, col: tpl.col, ttl: 10, maxTtl: 10 };
          if (wk.x < 40 || wk.x > W - 40) wk.x = 80 + Math.random() * (W - 160);
          spawned++;
        }
      }
      return spawned;
    }

    // Keep a clear tap target in the middle of each building. Use exactly the
    // same resting position for drawing and hit testing moving customer bubbles.
    function wishTipY(walker, district) {
      var y = walker.y - 40;
      var extra = district === 'citadel' ? CITADEL_TOWER_SLOT : DISTRICT_WONDERS[district];
      var slots = district === 'lantern' ? LANTERN_LANDMARKS :
        (district === 'citadel' ? CITADEL_ORN_SLOTS : getSlots(district));
      for (var i = -1; i < slots.length; i++) {
        var r = i < 0 ? extra : slots[i];
        if (!r || Math.abs(walker.x - r.x - r.w / 2) > 64) continue;
        var cy = r.y + r.h / 2;
        if (Math.abs(y - cy) < 49) return cy + (y < cy ? -49 : 49);
      }
      return y;
    }

    // 每个街区的真实开阔广场/步行街中心坐标（绝不悬空压屋顶或挡商铺！）
    function getStreetEventPos(distId) {
      if (distId === 'akiba') return { x: 438, y: 416 };
      if (distId === 'harajuku') return { x: 370, y: 512 };
      if (distId === 'skyline') return { x: 362, y: 526 };
      if (distId === 'lantern') return { x: 365, y: 468 };
      if (distId === 'citadel') return { x: 370, y: 558 };
      if (distId === 'cosmos') return { x: 590, y: 442 };
      return { x: 370, y: 398 };
    }
    // 五大主街专属祭典互动舞台/屋台/花亭/礼台/星梦圣坛落位（精算开阔广场空地，与商铺、奇观、突发事件零重叠！）
    function getFestPropPos(distId) {
      if (distId === 'akiba') return { x: 362, y: 584 };
      if (distId === 'harajuku') return { x: 370, y: 632 };
      if (distId === 'skyline') return { x: 362, y: 634 };
      if (distId === 'cosmos') return { x: 468, y: 556 };
      return { x: 256, y: 432 };
    }

    var hawkTargets = [];
    function hitInteractive(clientX, clientY, distId) {
      if (!canvas) return null;
      syncCamera();
      var rect = canvas.getBoundingClientRect();
      var cx = ((clientX - rect.left) / rect.width) * cam.viewW - cam.offX;
      var cy = ((clientY - rect.top) / rect.height) * cam.viewH - cam.offY;
      var i;
      var SNow = getStateFn ? getStateFn() : null;
      // 1. 优先命中顾客心愿气泡
      for (i = walkers.length - 1; i >= 0; i--) {
        var wk = walkers[i];
        if (!wk.wish) continue;
        var bx = wk.x, by = wishTipY(wk, distId);
        if (Math.abs(cx - bx) <= 42 && Math.abs(cy - by) <= 24) {
          var wsh = wk.wish;
          wk.wish = null;
          wk.happyUntil = performance.now() / 1000 + 1.5;
          spawnBurst(bx, by, wsh.col);
          return { type: 'wish', x: bx, y: by, clientX: clientX, clientY: clientY, wish: wsh, isPet: wk.isPet };
        }
      }
      for (i = hawkTargets.length - 1; i >= 0; i--) {
        var target = hawkTargets[i];
        if (target.shop.district === distId && Math.abs(cx - target.x) <= 29 && Math.abs(cy - target.y) <= 13) return target;
      }
      // 1.2 仅当身处事件所属街区时，命中广场突发事件现场！
      if (SNow && SNow.streetEvent && (SNow.streetEvent.district || 'sakura') === distId) {
        var evP = getStreetEventPos(distId);
        if (Math.abs(cx - evP.x) <= 74 && cy >= evP.y - 115 && cy <= evP.y + 34) {
          spawnBurst(evP.x, evP.y - 36, '#f59e0b');
          return { type: 'street_event', event: SNow.streetEvent, x: evP.x, y: evP.y, clientX: clientX, clientY: clientY };
        }
      }
      // 1.3 仅当身处祭典所属街区时，命中广场互动祭典舞台/屋台 或 顶部手绘祭典牌匾！
      if (SNow && SNow.activeFestival && SNow.activeFestival.endAt > Date.now()) {
        var D0 = w.TycoonData;
        var fd0 = D0 && D0.FESTIVALS ? D0.FESTIVALS.filter(function (x) { return x.id === SNow.activeFestival.id; })[0] : null;
        var fDist0 = SNow.activeFestival.district || (fd0 && fd0.district) || 'sakura';
        if (fDist0 === distId) {
          var fp0 = getFestPropPos(distId);
          if (Math.abs(cx - fp0.x) <= 78 && cy >= fp0.y - 118 && cy <= fp0.y + 30) {
            triggerShopFx('fest_prop', 'tap');
            spawnBurst(fp0.x, fp0.y - 44, '#f59e0b');
            spawnBurst(fp0.x, fp0.y - 54, '#ec4899');
            return { type: 'fest_prop', x: fp0.x, y: fp0.y, clientX: clientX, clientY: clientY };
          }
          var bHitX = fDist0 === 'cosmos' ? 275 : (W / 2);
          var bHitY = fDist0 === 'cosmos' ? 76 : 162;
          if (Math.abs(cx - bHitX) <= 175 && Math.abs(cy - bHitY) <= 52) {
            spawnBurst(cx, cy, '#ec4899');
            return { type: 'festival', x: cx, y: cy, clientX: clientX, clientY: clientY };
          }
        }
      }
      // 2. 第五街区「星海灯会水街」：命中手绘三大互动地标建筑！
      if (distId === 'lantern') {
        for (i = LANTERN_LANDMARKS.length - 1; i >= 0; i--) {
          var lm = LANTERN_LANDMARKS[i];
          if (cx >= lm.x - 10 && cx <= lm.x + lm.w + 10 && cy >= lm.y - 20 && cy <= lm.y + lm.h + 14) {
            triggerShopFx('lm_' + lm.id, 'tap');
            spawnBurst(lm.x + lm.w / 2, lm.y + lm.h * 0.55, lm.roof);
            return { type: 'landmark', landmark: lm, x: lm.x + lm.w / 2, y: lm.y + lm.h / 2, clientX: clientX, clientY: clientY };
          }
        }
        return null;
      }
      // 2.2 第六街区「星钻秘境」：命中中央星钻圣塔 或 周边 6 处加成配饰地形
      if (distId === 'citadel') {
        var cD = w.TycoonData && w.TycoonData.CITADEL_CFG;
        var tSlot = CITADEL_TOWER_SLOT;
        if (cx >= tSlot.x - 12 && cx <= tSlot.x + tSlot.w + 12 && cy >= tSlot.y - 36 && cy <= tSlot.y + tSlot.h + 18) {
          triggerShopFx('citadel_spire', 'tap');
          return { type: 'citadel_tower', x: tSlot.x + tSlot.w / 2, y: tSlot.y + tSlot.h / 2, clientX: clientX, clientY: clientY };
        }
        if (cD && cD.ornaments) {
          for (i = 0; i < cD.ornaments.length; i++) {
            var ornH = cD.ornaments[i];
            var oSl = CITADEL_ORN_SLOTS[ornH.slotIdx];
            if (oSl && cx >= oSl.x - 8 && cx <= oSl.x + oSl.w + 8 && cy >= oSl.y - 16 && cy <= oSl.y + oSl.h + 14) {
              triggerShopFx('orn_' + ornH.id, 'tap');
              return { type: 'citadel_orn', orn: ornH, x: oSl.x + oSl.w / 2, y: oSl.y + oSl.h / 2, clientX: clientX, clientY: clientY };
            }
          }
        }
        return null;
      }
      // 2.5 四大商业街专属「传世伟大建筑」点击命中判定
      var wSlot = DISTRICT_WONDERS[distId];
      var D = w.TycoonData;
      if (wSlot && D && D.WONDERS && D.WONDERS[distId]) {
        if (cx >= wSlot.x - 10 && cx <= wSlot.x + wSlot.w + 10 && cy >= wSlot.y - 24 && cy <= wSlot.y + wSlot.h + 14) {
          triggerShopFx('wonder_' + distId, 'tap');
          return { type: 'wonder', distId: distId, wonder: D.WONDERS[distId], x: wSlot.x + wSlot.w / 2, y: wSlot.y + wSlot.h / 2, clientX: clientX, clientY: clientY };
        }
      }
      // 3. 命中商铺建筑或空地招租牌（按当前街区独立坐标判定！）
      var dShops = D.SHOPS.filter(function (s) { return s.district === distId; });
      var curSlots = getSlots(distId);
      for (i = curSlots.length - 1; i >= 0; i--) {
        var r = curSlots[i];
        if (cx >= r.x - 4 && cx <= r.x + r.w + 4 && cy >= r.y - 14 && cy <= r.y + r.h + 10 && dShops[i]) {
          return { type: 'shop', x: r.x, y: r.y, w: r.w, h: r.h, clientX: clientX, clientY: clientY, shop: dShops[i] };
        }
      }
      return null;
    }

    function hitShop(clientX, clientY, distId) {
      var h = hitInteractive(clientX, clientY, distId);
      return (h && h.type === 'shop') ? h : null;
    }

    var tintCache = {};
    function getTintedShop(arch, distId, img) {
      var key = arch + '@' + distId;
      if (tintCache[key]) return tintCache[key];
      var iw = Math.min(520, img.naturalWidth || img.width || 420);
      var ih = Math.min(520, img.naturalHeight || img.height || 360);
      var oc = w.document.createElement('canvas');
      oc.width = iw; oc.height = ih;
      var octx = oc.getContext('2d');
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'high';
      octx.drawImage(img, 0, 0, iw, ih);
      // 按街区环境光照进行统一色温融图：秋叶夜色深蓝压暗+底缘霓虹反光、星穹金色落日暖光融合，彻底消除贴纸感！
      octx.globalCompositeOperation = 'source-atop';
      if (distId === 'akiba') {
        var akTop = octx.createLinearGradient(0, 0, 0, ih);
        akTop.addColorStop(0, 'rgba(18, 28, 78, 0.28)');
        akTop.addColorStop(0.62, 'rgba(22, 24, 72, 0.22)');
        akTop.addColorStop(1, 'rgba(56, 189, 248, 0.28)');
        octx.fillStyle = akTop;
        octx.fillRect(0, 0, iw, ih);
      } else if (distId === 'skyline') {
        var skTop = octx.createLinearGradient(0, 0, 0, ih);
        skTop.addColorStop(0, 'rgba(255, 226, 162, 0.16)');
        skTop.addColorStop(0.55, 'rgba(255, 238, 200, 0.08)');
        skTop.addColorStop(1, 'rgba(218, 198, 162, 0.14)');
        octx.fillStyle = skTop;
        octx.fillRect(0, 0, iw, ih);
      } else if (distId === 'cosmos') {
        var csTop = octx.createLinearGradient(0, 0, 0, ih);
        csTop.addColorStop(0, 'rgba(42, 24, 92, 0.18)');
        csTop.addColorStop(0.55, 'rgba(139, 92, 246, 0.10)');
        csTop.addColorStop(1, 'rgba(253, 224, 71, 0.16)');
        octx.fillStyle = csTop;
        octx.fillRect(0, 0, iw, ih);
      } else {
        var glaze = distId === 'lantern'
          ? 'rgba(255, 206, 162, 0.14)'
          : distId === 'harajuku'
            ? 'rgba(248, 214, 255, 0.06)'
            : 'rgba(255, 216, 206, 0.05)';
        octx.fillStyle = glaze;
        octx.fillRect(0, 0, iw, ih);
      }
      octx.globalCompositeOperation = 'source-over';
      tintCache[key] = oc;
      return oc;
    }

    function drawShopBuilding(sh, sst, r, catMap, nowSec, isNight, distUnlocked) {
      var cx = r.x + r.w / 2;
      // 柔和接地投影 + 街区环境光地面反光晕染（让建筑自然扎根在霓虹湿地 / 金边白玉台 / 花园草坪上）
      var distId = (getStateFn() && getStateFn().currentDistrict) || 'sakura';
      if (distId === 'akiba' && sst.owned) {
        var neonG = ctx.createRadialGradient(cx, r.y + r.h + 2, 10, cx, r.y + r.h + 2, r.w * 0.64);
        neonG.addColorStop(0, r.idx % 2 === 0 ? 'rgba(34,211,238,0.42)' : 'rgba(232,121,249,0.40)');
        neonG.addColorStop(0.55, 'rgba(30,58,138,0.22)');
        neonG.addColorStop(1, 'rgba(15,23,42,0)');
        ctx.fillStyle = neonG;
        ctx.beginPath(); ctx.ellipse(cx, r.y + r.h + 2, r.w * 0.64, 20, 0, 0, Math.PI * 2); ctx.fill();
      } else if (distId === 'skyline' && sst.owned) {
        var goldG = ctx.createRadialGradient(cx, r.y + r.h + 1, 8, cx, r.y + r.h + 1, r.w * 0.56);
        goldG.addColorStop(0, 'rgba(245,196,102,0.24)');
        goldG.addColorStop(1, 'rgba(245,196,102,0)');
        ctx.fillStyle = goldG;
        ctx.beginPath(); ctx.ellipse(cx, r.y + r.h + 1, r.w * 0.56, 14, 0, 0, Math.PI * 2); ctx.fill();
      } else if (distId === 'cosmos' && sst.owned) {
        var cosG = ctx.createRadialGradient(cx, r.y + r.h + 2, 10, cx, r.y + r.h + 2, r.w * 0.62);
        cosG.addColorStop(0, r.idx % 2 === 0 ? 'rgba(192,132,252,0.38)' : 'rgba(253,224,71,0.32)');
        cosG.addColorStop(0.6, 'rgba(56,189,248,0.16)');
        cosG.addColorStop(1, 'rgba(20,14,52,0)');
        ctx.fillStyle = cosG;
        ctx.beginPath(); ctx.ellipse(cx, r.y + r.h + 2, r.w * 0.62, 18, 0, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = distId === 'akiba'
        ? 'rgba(4,8,24,0.62)'
        : distId === 'cosmos'
          ? 'rgba(14,10,42,0.52)'
          : distId === 'skyline'
            ? 'rgba(120,96,68,0.24)'
            : isNight ? 'rgba(8,10,28,0.48)' : 'rgba(92,54,84,0.22)';
      ctx.beginPath();
      ctx.ellipse(cx, r.y + r.h + 2, r.w * 0.48, 10, 0, 0, Math.PI * 2);
      ctx.fill();

      if (!sst.owned) {
        var rec = getImg('assets/tycoon/shop_' + sh.arch + '.png');
        var ready = distUnlocked && getStateFn().gold >= sh.buyCost;
        if (rec.ok) {
          ctx.save();
          ctx.globalAlpha = ready ? .92 : distUnlocked ? .56 : .31;
          ctx.drawImage(getTintedShop(sh.arch, distId, rec.img), r.x + 5, r.y + r.h - r.w * .78, r.w - 10, r.w * .78);
          ctx.restore();
        }
        // 通透二次元待建空地蓝图（自然融入石板路面，不遮挡插画美感）
        roundBox(ctx, r.x + 10, r.y + r.h - 48, r.w - 20, 44, 14, isNight ? '#181936' : '#fffbf5', isNight ? 'rgba(129,140,248,0.88)' : 'rgba(236,72,153,0.60)', 2);
        ctx.fillStyle = isNight ? '#f8fafc' : '#2b2342';
        ctx.font = '700 14px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.fillText(sh.name, cx, r.y + r.h - 28, r.w - 28);
        ctx.font = '700 12.5px ' + FONT_UI;
        ctx.fillStyle = ready ? (isNight ? '#60ffcf' : '#007759') : isNight ? '#ffbfdb' : '#913452';
        var price = sh.buyCost >= 1e16 ? +(sh.buyCost / 1e16).toFixed(2) + '京' :
          sh.buyCost >= 1e12 ? +(sh.buyCost / 1e12).toFixed(2) + '万亿' :
          sh.buyCost >= 1e8 ? +(sh.buyCost / 1e8).toFixed(2) + '亿' :
          sh.buyCost >= 1e4 ? +(sh.buyCost / 1e4).toFixed(2) + '万' : sh.buyCost;
        ctx.fillText(distUnlocked ? (ready ? '可开业 · ' : '开业 ') + price + ' 金' : '街区待解锁', cx, r.y + r.h - 11);
        return;
      }

      // 绘制真正手绘二次元透明底店铺建筑立绘（assets/tycoon/shop_<arch>.png）！
      var arch = sh.arch || sh.id;
      var spRec = getImg('assets/tycoon/shop_' + arch + '.png');
      var drawW = r.w + 18;
      var drawH = Math.round(drawW * (360 / 420));
      var drawX = cx - drawW / 2;
      var drawY = r.y + r.h - drawH + 6;

      var fx = shopFx[sh.id], sx = 1, sy = 1, liftY = 0;
      if (fx) {
        var durFx = fx.big ? 0.88 : (fx.kind === 'tap' ? 0.38 : 0.56);
        var progress = Math.max(0, (nowSec - fx.start) / durFx);
        if (progress >= 1) delete shopFx[sh.id];
        else {
          var amp = fx.big ? 0.22 : (fx.kind === 'tap' ? 0.11 : 0.15);
          // Q弹挤压形变：先压扁蓄力再弹性拉高回弹（squish & stretch）
          var wave = Math.sin(progress * Math.PI * 2.5) * Math.pow(1 - progress, 1.45) * amp;
          sx = 1 - wave * 0.68;
          sy = 1 + wave * 1.05;
          liftY = Math.max(0, wave) * (fx.big ? 28 : 16);
          if (fx.big && progress < 0.65) {
            ctx.save();
            var beamA = (1 - progress / 0.65) * 0.42;
            var bg = ctx.createLinearGradient(cx, drawY - 60, cx, r.y + r.h);
            bg.addColorStop(0, 'rgba(254, 240, 138, 0)');
            bg.addColorStop(0.5, 'rgba(254, 240, 138, ' + beamA.toFixed(3) + ')');
            bg.addColorStop(1, 'rgba(244, 114, 182, ' + (beamA * 0.8).toFixed(3) + ')');
            ctx.fillStyle = bg;
            ctx.fillRect(cx - r.w * 0.36, drawY - 50, r.w * 0.72, drawH + 55);
            ctx.restore();
          }
        }
      }
      if (spRec && spRec.ok) {
        var graded = getTintedShop(arch, distId, spRec.img);
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        if (fx) {
          ctx.translate(cx, drawY + drawH - liftY);
          ctx.scale(sx, sy);
          ctx.translate(-cx, -drawY - drawH);
        }
        ctx.drawImage(graded, drawX, drawY, drawW, drawH);
        ctx.restore();
      } else {
        roundBox(ctx, r.x + 10, r.y + 20, r.w - 20, r.h - 20, 14, sh.wall, sh.roof, 2.5);
      }

      // 店铺专属屋顶主题徽章（一眼分辨每家店的招牌特色：🥛/24H/🐙/🐱/🍜/🔮/💿/👗/📸/🐕/♨️/🎤/🏆 等）
      if (sh.prop) {
        roundBox(ctx, r.x + r.w - 30, drawY + 4, 28, 22, 9, isNight ? 'rgba(20,16,46,0.92)' : 'rgba(255,252,248,0.95)', sh.roof, 1.8);
        ctx.fillStyle = isNight ? '#fde047' : '#2b2342';
        ctx.font = '900 12px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.fillText(sh.prop, r.x + r.w - 16, drawY + 19);
      }
      // 驻店看板娘立绘站在店门口迎宾！
      var staffKeys = (sst.staffIds || []).filter(Boolean);
      var drawWfs = [];
      for (var ki = 0; ki < staffKeys.length && drawWfs.length < 2; ki++) {
        var cm = catMap[staffKeys[ki]];
        if (cm) drawWfs.push(resolveCardWaifu(cm));
      }
      if (!drawWfs.length && sh.showcasePx) drawWfs.push({ pxFile: sh.showcasePx, isVcard: false });
      for (var di = 0; di < drawWfs.length; di++) {
        var wf = drawWfs[di];
        var sRec = getImg(pxUrl(wf.pxFile));
        if (sRec && sRec.ok) {
          var bob = Math.sin(nowSec * 3.8 + di + r.idx) * 2;
          var pxX = drawWfs.length === 1 ? (cx - 20) : (cx - 38 + di * 38);
          // 像素小人是 64×64 方形，补图是 540×720 竖版：按原图宽高比收进 40×40 的框里，底边对齐
          var iw = sRec.img.naturalWidth || sRec.img.width || 64;
          var ih = sRec.img.naturalHeight || sRec.img.height || 64;
          var boxH = 40, boxW = Math.round(boxH * iw / ih);
          if (boxW > 40) { boxW = 40; boxH = Math.round(boxW * ih / iw); }
          ctx.save();
          ctx.imageSmoothingEnabled = (iw > 96 || ih > 96);
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(sRec.img, pxX + (40 - boxW) / 2, r.y + r.h - boxH + bob, boxW, boxH);
          ctx.restore();
        }
      }

      // 精致悬浮店名小牌（按街区材质融色：秋叶=赛博暗夜玻璃霓虹牌，星穹=白玉金边牌，樱花/原宿=暖白奶油牌）
      var nameW = Math.min(r.w + 14, Math.max(98, sh.name.length * 12.5 + 22));
      var pillBg = distId === 'akiba'
        ? 'rgba(13, 18, 44, 0.90)'
        : distId === 'cosmos'
          ? 'rgba(22, 16, 54, 0.92)'
          : distId === 'skyline'
            ? 'rgba(255, 252, 244, 0.95)'
            : 'rgba(255,255,255,0.96)';
      var pillBorder = distId === 'akiba'
        ? (r.idx % 2 === 0 ? '#38bdf8' : '#f472b6')
        : distId === 'cosmos'
          ? (r.idx % 2 === 0 ? '#c084fc' : '#fde047')
          : distId === 'skyline'
            ? '#d9a441'
            : sh.roof;
      var pillText = (distId === 'akiba' || distId === 'cosmos') ? '#f8fafc' : '#2b2342';
      roundBox(ctx, cx - nameW / 2, r.y + r.h - 7, nameW, 21, 10.5, pillBg, pillBorder, 1.8);
      ctx.fillStyle = pillText;
      ctx.font = '700 13px ' + FONT_UI;
      ctx.textAlign = 'center';
      ctx.fillText(sh.name, cx, r.y + r.h + 7.5, nameW - 9);

      // 屋顶角标：等级徽章 + 揽客气泡
      roundBox(ctx, r.x + r.w - 46, drawY + 5, 46, 19, 9.5, sst.level >= 10 ? '#ec4899' : '#2b2342', '#fff', 1.6);
      ctx.fillStyle = '#fde047';
      ctx.font = '700 10.5px ' + FONT_UI;
      ctx.textAlign = 'center';
      ctx.fillText('Lv.' + sst.level, r.x + r.w - 23, drawY + 18.5);

      var hawkCd = (getStateFn().hawkCd && getStateFn().hawkCd[sh.id]) ? Math.ceil((getStateFn().hawkCd[sh.id] - Date.now()) / 1000) : 0;
      if (distUnlocked && hawkCd <= 0) {
        var hBob = Math.sin(nowSec * 5 + r.idx) * 1.8;
        hawkTargets.push({type:'hawk', shop:sh, x:r.x + 28, y:drawY + 14.5 + hBob});
        roundBox(ctx, r.x + 2, drawY + 5 + hBob, 52, 19, 9.5, '#ff5c8d', '#fff', 1.5);
        ctx.fillStyle = '#fff';
        ctx.font = '700 10px ' + FONT_UI;
        ctx.fillText('📣可揽客', r.x + 28, drawY + 18.5 + hBob);
      }
    }

    function drawWalkers(tier, nowSec, festOn, distId) {
      var festChatMap = {
        sakura: ['甜品绝赞!', '祭典屋台♡', '樱花好美♪'],
        akiba: ['打Call应援!', 'Live超燃!', '限定本抢到啦'],
        harajuku: ['洛丽塔好美!', '花亭打卡♡', '气球太可爱'],
        skyline: ['星穹盛典!', '云端礼花★', '年度高定!'],
        cosmos: ['极光星梦★', '星河好美!', '大圣堂打卡♡']
      };
      var fChats = festChatMap[distId] || festChatMap.sakura;
      for (var i = 0; i < walkers.length; i++) {
        var wlk = walkers[i];
        if (wlk.tier !== tier) continue;
        var happy = wlk.happyUntil > nowSec;
        var hop = happy ? Math.abs(Math.sin(nowSec * 18)) * 7 : Math.abs(Math.sin(wlk.phase)) * (festOn ? 3.8 : 2.8);
        // 脚底小影子（祭典期间附带暖金庆典光环！）
        if (festOn && i % 2 === 0) {
          ctx.fillStyle = 'rgba(253, 224, 71, 0.34)';
          ctx.beginPath(); ctx.ellipse(wlk.x, wlk.y + 15, 16, 6, 0, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = 'rgba(62,45,86,0.22)';
        ctx.beginPath(); ctx.ellipse(wlk.x, wlk.y + 15, 11, 4, 0, 0, Math.PI * 2); ctx.fill();
        var imRec = getImg(wlk.isPet ? 'assets/pets/pet-walk.webp' : pxUrl(wlk.px));
        if (imRec && imRec.ok) {
          var wiw = imRec.img.naturalWidth || imRec.img.width || 64;
          var wih = imRec.img.naturalHeight || imRec.img.height || 64;
          var wh = 38, ww = Math.round(wh * wiw / wih);
          if (ww > 38) { ww = 38; wh = Math.round(ww * wih / wiw); }
          ctx.save();
          ctx.imageSmoothingEnabled = (wiw > 96 || wih > 96);
          ctx.imageSmoothingQuality = 'high';
          ctx.translate(wlk.x, wlk.y - hop);
          if (wlk.dir < 0) ctx.scale(-1, 1);
          ctx.drawImage(imRec.img, -ww / 2, 18 - wh, ww, wh);
          ctx.restore();
        }
        if (wlk.wish) {
          var wb = wlk.wish;
          var pulse = 1 + Math.sin(nowSec * 8 + i) * 0.06;
          var by = wishTipY(wlk, getStateFn().currentDistrict) - hop;
          ctx.save();
          ctx.translate(wlk.x, by);
          ctx.scale(pulse, pulse);
          roundBox(ctx, -34, -14, 68, 25, 12.5, wb.kind === 'vip' ? '#fef3c7' : '#ffffff', wb.col, 2.4);
          var ratio = Math.max(0, Math.min(1, wb.ttl / wb.maxTtl));
          ctx.fillStyle = wb.col;
          ctx.fillRect(-24, 7, 48 * ratio, 2.5);
          ctx.fillStyle = '#2b2342';
          ctx.font = 'bold 11px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(wb.icon + wb.label, 0, 3);
          ctx.restore();
        } else if (happy) {
          roundBox(ctx, wlk.x - 24, wlk.y - 38 - hop, 48, 16, 8, '#fdf2f8', '#ec4899', 1.5);
          ctx.fillStyle = '#be185d';
          ctx.font = 'bold 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('大满足♡', wlk.x, wlk.y - 26 - hop);
        } else if (festOn && i % 3 === 0) {
          var fTxt = fChats[i % fChats.length];
          roundBox(ctx, wlk.x - 30, wlk.y - 35 - hop, 60, 16, 7, 'rgba(255, 251, 235, 0.94)', '#d97706', 1.2);
          ctx.fillStyle = '#7c2d12';
          ctx.font = 'bold 9.5px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(fTxt, wlk.x, wlk.y - 24 - hop);
        } else if (wlk.chat) {
          roundBox(ctx, wlk.x - 26, wlk.y - 34 - hop, 52, 15, 6, 'rgba(255,255,255,0.92)', '#6d557d', 1);
          ctx.fillStyle = '#3b2b52';
          ctx.font = '9.5px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(wlk.chat, wlk.x, wlk.y - 23 - hop);
        }
      }
    }

    // 街道实景突发事件演出：严格仅在事件所属街区呈现，不串图！
    function drawStreetEventScene(S, nowSec) {
      if (!S || !S.streetEvent) return;
      var ev = S.streetEvent;
      if ((ev.district || 'sakura') !== S.currentDistrict) return;
      var p = getStreetEventPos(S.currentDistrict);
      var x = p.x, y = p.y;
      var pulse = 0.5 + 0.5 * Math.sin(nowSec * 5.0);
      var visKey = ev.visual || ev.id || 'ev1';
      var evMeta = visKey === 'ev1'
        ? { img: 'assets/tycoon/event_ev1.png', cat: (ev.icon || '🎬') + ' ' + (ev.cat || '演艺快闪'), col1: '#c15068', col2: '#fde047' }
        : visKey === 'ev2'
          ? { img: 'assets/tycoon/event_ev2.png', cat: (ev.icon || '📡') + ' ' + (ev.cat || '流量直播'), col1: '#0284c7', col2: '#f472b6' }
          : visKey === 'ev3'
            ? { img: 'assets/tycoon/event_ev3.png', cat: (ev.icon || '🐾') + ' ' + (ev.cat || '萌宠奇遇'), col1: '#d97706', col2: '#fef08a' }
            : { img: 'assets/tycoon/event_ev4.png', cat: (ev.icon || '🎵') + ' ' + (ev.cat || '街头公演'), col1: '#7c3aed', col2: '#fde047' };

      // 1) 地面按事件类型定制的柔光舞台圈 + 扩散信号环（紧贴街道广场地面）
      ctx.save();
      var g = ctx.createRadialGradient(x, y + 4, 8, x, y + 4, 72);
      g.addColorStop(0, evMeta.col2 + 'aa');
      g.addColorStop(0.55, evMeta.col1 + '44');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(x, y + 4, 72, 26, 0, 0, Math.PI * 2); ctx.fill();
      var ringP = (nowSec * 0.85) % 1;
      ctx.globalAlpha = 1 - ringP;
      ctx.strokeStyle = evMeta.col2;
      ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.ellipse(x, y + 4, 34 + ringP * 44, 12 + ringP * 16, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();

      // 2) 手绘高清二次元事件场景立绘（呼吸弹性浮动 + 柔影落地）
      var spRec = getImg(evMeta.img);
      var bobImg = Math.sin(nowSec * 3.4) * 2.5;
      var spW = 128, spH = 112;
      if (spRec && spRec.ok) {
        var siw = spRec.img.naturalWidth || 340, sih = spRec.img.naturalHeight || 300;
        spW = 128; spH = Math.round(spW * sih / siw);
        if (spH > 124) { spH = 124; spW = Math.round(spH * siw / sih); }
        ctx.save();
        ctx.fillStyle = 'rgba(30, 18, 48, 0.28)';
        ctx.beginPath(); ctx.ellipse(x, y + 6, spW * 0.42, 13, 0, 0, Math.PI * 2); ctx.fill();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(spRec.img, x - spW / 2, y + 10 - spH + bobImg, spW, spH);
        ctx.restore();
      }

      // 3) 事件专属分类动态特效（一眼看出属于哪一类事件！）
      ctx.save();
      if (visKey === 'ev1') {
        // 演艺快闪：周期性相机闪光星芒 + 粉樱星点
        var flash = Math.pow(Math.max(0, Math.sin(nowSec * 3.4)), 10);
        if (flash > 0.06) {
          ctx.globalAlpha = flash;
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.arc(x - 28, y - spH * 0.55, 22 * flash + 6, 0, Math.PI * 2); ctx.fill();
        }
      } else if (visKey === 'ev2') {
        // 流量直播/名流探店：闪烁红点 LIVE 标 + 飘动彩色弹幕
        if (Math.sin(nowSec * 6.5) > -0.3) {
          roundBox(ctx, x - 52, y - spH + 2, 42, 16, 4, '#ef4444', '#ffffff', 1.4);
          ctx.fillStyle = '#fff'; ctx.font = '900 9px ' + FONT_UI; ctx.textAlign = 'center';
          ctx.fillText('●LIVE', x - 31, y - spH + 13);
        }
        var danmus = ['太棒啦!', '五星好评', '圣地打卡!'];
        for (var di = 0; di < danmus.length; di++) {
          var dph = (nowSec * 0.38 + di * 0.33) % 1;
          ctx.globalAlpha = Math.sin(dph * Math.PI);
          ctx.fillStyle = di === 0 ? '#fde047' : di === 1 ? '#38bdf8' : '#f472b6';
          ctx.font = '900 10.5px ' + FONT_UI; ctx.textAlign = 'center';
          ctx.fillText(danmus[di], x + 46 - dph * 92, y - spH * 0.72 - di * 13);
        }
      } else if (visKey === 'ev3') {
        // 萌宠奇遇：漂浮 💤 / 💗 / 🐾
        var pets = ['💗', '🐾', '💤'];
        for (var pi = 0; pi < 3; pi++) {
          var pph = (nowSec * 0.45 + pi * 0.33) % 1;
          ctx.globalAlpha = Math.sin(pph * Math.PI);
          ctx.font = '14px sans-serif'; ctx.textAlign = 'center';
          ctx.fillText(pets[pi], x - 30 + pi * 30, y - spH * 0.65 - pph * 26);
        }
      } else {
        // 街头公演：彩色旋转灯光束 + 飘飞音符
        var notes = ['🎵', '🎶', '🎺'];
        for (var ni = 0; ni < 3; ni++) {
          var nph = (nowSec * 0.5 + ni * 0.33) % 1;
          ctx.globalAlpha = Math.sin(nph * Math.PI);
          ctx.font = '14px sans-serif'; ctx.textAlign = 'center';
          ctx.fillText(notes[ni], x - 34 + ni * 34 + Math.sin(nowSec * 4 + ni) * 7, y - spH * 0.72 - nph * 28);
        }
      }
      ctx.restore();

      // 4) 清爽通透的二次元珍珠玻璃胶囊标牌（干净柔和，绝不突兀！）
      var tagBob = Math.sin(nowSec * 3.0) * 1.8;
      var by = y - spH - 22 + tagBob;
      ctx.save();
      var rw = 132, rh = 24;
      ctx.shadowColor = 'rgba(43, 35, 66, 0.22)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
      roundBox(ctx, x - rw / 2, by, rw, rh, 12, 'rgba(255, 252, 255, 0.94)', evMeta.col1, 1.5);
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#3b2b52';
      ctx.font = '800 10.5px ' + FONT_UI;
      ctx.textAlign = 'center';
      ctx.fillText(evMeta.cat + ' · 点我', x, by + 15.5);
      ctx.restore();
    }

    // 街道实景主题祭典：严格仅在所属街区呈现！不叠加重复建筑、不用违和花车，用纯正本街氛围装扮 + 手绘专属画风牌匾！
    function drawFestivalScene(S, nowSec) {
      if (!S || !S.activeFestival || S.activeFestival.endAt <= Date.now()) return;
      var af = S.activeFestival;
      var D = w.TycoonData;
      var fd = D && D.FESTIVALS ? D.FESTIVALS.filter(function (x) { return x.id === af.id; })[0] : null;
      var fId = af.id || 'f_sweet';
      var festDist = af.district || (fd && fd.district) || 'sakura';
      // 严禁串街：切到别的街道绝不显示不属于该街道的祭典！
      if (S.currentDistrict !== festDist) return;
      var leftSec = Math.max(0, Math.ceil((af.endAt - Date.now()) / 1000));

      ctx.save();
      // 1) 四大街区各自完全不同的原生庆典氛围特效（不压建筑、不重复建模！）
      if (festDist === 'akiba') {
        // ⚡ 秋叶霓虹街 · 同人狂欢展：电音赛博夜场氛围 + 4道霓虹扫射舞台光柱 + 沿街荧光应援棒波浪
        var ag = ctx.createRadialGradient(W / 2, H * 0.45, 80, W / 2, H * 0.45, W * 0.78);
        ag.addColorStop(0, 'rgba(56, 189, 248, 0.06)');
        ag.addColorStop(1, 'rgba(88, 28, 135, 0.28)');
        ctx.fillStyle = ag; ctx.fillRect(-cam.offX, -cam.offY, cam.viewW, cam.viewH);
        for (var li = 0; li < 4; li++) {
          var sx = li === 0 ? 70 : li === 1 ? 240 : li === 2 ? 500 : 670;
          var sAng = (li < 2 ? 0.34 : -0.34) + Math.sin(nowSec * 2.1 + li * 1.6) * 0.26;
          ctx.save();
          ctx.translate(sx, H - 80); ctx.rotate(sAng);
          var sg = ctx.createLinearGradient(0, 0, 0, -520);
          sg.addColorStop(0, li % 2 === 0 ? 'rgba(34, 211, 238, 0.26)' : 'rgba(236, 72, 153, 0.26)');
          sg.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = sg;
          ctx.beginPath(); ctx.moveTo(-12, 0); ctx.lineTo(-68, -520); ctx.lineTo(68, -520); ctx.lineTo(12, 0); ctx.closePath(); ctx.fill();
          ctx.restore();
        }
        for (var gw = 0; gw < 14; gw++) {
          var gwx = 38 + gw * 51;
          var gwy = 588 + Math.sin(nowSec * 6 + gw * 0.7) * 5;
          ctx.fillStyle = gw % 3 === 0 ? '#22d3ee' : gw % 3 === 1 ? '#f472b6' : '#fde047';
          ctx.globalAlpha = 0.8;
          ctx.fillRect(gwx - 2.5, gwy - 12, 5, 16);
        }
        ctx.globalAlpha = 1;
      } else if (festDist === 'harajuku') {
        // 🎀 原宿潮玩大道 · 洛丽塔游园嘉年华：梦幻马卡龙粉紫柔光 + 升空彩色气球簇 + 游园彩旗串
        var hg = ctx.createRadialGradient(W / 2, H * 0.45, 70, W / 2, H * 0.45, W * 0.78);
        hg.addColorStop(0, 'rgba(251, 207, 232, 0.14)');
        hg.addColorStop(1, 'rgba(192, 132, 252, 0.22)');
        ctx.fillStyle = hg; ctx.fillRect(-cam.offX, -cam.offY, cam.viewW, cam.viewH);
        // 升空马卡龙气球
        var bCols = ['#f472b6', '#c084fc', '#5eead4', '#fde047', '#7dd3fc'];
        for (var bi = 0; bi < 10; bi++) {
          var bph = (nowSec * 0.16 + bi * 0.11) % 1;
          var bx = 55 + bi * 70 + Math.sin(nowSec * 1.8 + bi) * 18;
          var by = 600 - bph * 460;
          ctx.save();
          ctx.globalAlpha = Math.sin(bph * Math.PI) * 0.88;
          ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(bx, by + 11); ctx.lineTo(bx + Math.sin(nowSec * 3 + bi) * 3, by + 26); ctx.stroke();
          ctx.fillStyle = bCols[bi % bCols.length];
          ctx.beginPath(); ctx.ellipse(bx, by, 9, 11.5, 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.65)';
          ctx.beginPath(); ctx.arc(bx - 3, by - 4, 2.5, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        }
      } else if (festDist === 'skyline') {
        // 👑 星穹中央CBD · 云端高定科技峰会：星夜紫金极光 + 浮空星尘光斑 + 多层星光高空礼花（绝无生硬横红条！）
        var cg = ctx.createLinearGradient(0, -cam.offY, 0, cam.viewH - cam.offY);
        cg.addColorStop(0, 'rgba(46, 16, 101, 0.22)');
        cg.addColorStop(0.5, 'rgba(251, 191, 36, 0.05)');
        cg.addColorStop(1, 'rgba(30, 27, 75, 0.20)');
        ctx.fillStyle = cg; ctx.fillRect(-cam.offX, -cam.offY, cam.viewW, cam.viewH);
        for (var bk = 0; bk < 12; bk++) {
          var bkx = (bk * 67 + Math.sin(nowSec * 0.9 + bk) * 18) % W;
          var bky = 220 + ((bk * 47 + nowSec * 14) % 340);
          ctx.save();
          ctx.globalAlpha = 0.28 + 0.22 * Math.sin(nowSec * 2.2 + bk);
          ctx.fillStyle = bk % 2 === 0 ? '#fde68a' : '#c4b5fd';
          ctx.beginPath(); ctx.arc(bkx, bky, 3.5 + (bk % 3) * 1.5, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        }
        for (var fw = 0; fw < 3; fw++) {
          var fph = (nowSec * 0.46 + fw * 0.33) % 1;
          var fx = fw === 0 ? 155 : fw === 1 ? 370 : 585;
          var fy = fw === 1 ? 188 : 214;
          ctx.save();
          ctx.globalAlpha = Math.sin(fph * Math.PI) * 0.92;
          for (var sp = 0; sp < 12; sp++) {
            var a = (sp / 12) * Math.PI * 2 + nowSec * 0.35;
            var r = 8 + fph * 54;
            ctx.fillStyle = sp % 3 === 0 ? '#fef08a' : sp % 3 === 1 ? '#c084fc' : '#38bdf8';
            ctx.beginPath(); ctx.arc(fx + Math.cos(a) * r, fy + Math.sin(a) * r, 2.8 * (1 - fph * 0.45), 0, Math.PI * 2); ctx.fill();
          }
          ctx.restore();
        }
      } else if (festDist === 'cosmos') {
        // 🌌 银河幻梦回廊 · 银河极光星梦大典：流动极光天幕 + 星渊流星雨 + 鎏金新月星尘
        var cmg = ctx.createLinearGradient(0, -cam.offY, W, cam.viewH - cam.offY);
        cmg.addColorStop(0, 'rgba(88, 28, 135, 0.24)');
        cmg.addColorStop(0.45, 'rgba(56, 189, 248, 0.14)');
        cmg.addColorStop(1, 'rgba(192, 132, 252, 0.20)');
        ctx.fillStyle = cmg; ctx.fillRect(-cam.offX, -cam.offY, cam.viewW, cam.viewH);
        for (var ai = 0; ai < 3; ai++) {
          ctx.save();
          ctx.globalAlpha = 0.22 + 0.10 * Math.sin(nowSec * 1.4 + ai * 2.1);
          var ag2 = ctx.createLinearGradient(0, 120 + ai * 42, W, 200 + ai * 42);
          ag2.addColorStop(0, 'rgba(56, 189, 248, 0)');
          ag2.addColorStop(0.35, ai === 1 ? 'rgba(192, 132, 252, 0.72)' : 'rgba(56, 189, 248, 0.68)');
          ag2.addColorStop(0.68, 'rgba(253, 224, 71, 0.56)');
          ag2.addColorStop(1, 'rgba(192, 132, 252, 0)');
          ctx.strokeStyle = ag2;
          ctx.lineWidth = 22 - ai * 4;
          ctx.beginPath();
          ctx.moveTo(-20, 145 + ai * 36);
          ctx.bezierCurveTo(W * 0.3, 98 + Math.sin(nowSec * 1.1 + ai) * 28, W * 0.7, 215 + Math.cos(nowSec * 0.9 + ai) * 26, W + 20, 138 + ai * 34);
          ctx.stroke();
          ctx.restore();
        }
        for (var cfw = 0; cfw < 4; cfw++) {
          var cfph = (nowSec * 0.42 + cfw * 0.25) % 1;
          var cfx = 120 + cfw * 165, cfy = 175 + (cfw % 2) * 34;
          ctx.save();
          ctx.globalAlpha = Math.sin(cfph * Math.PI) * 0.92;
          for (var csp = 0; csp < 10; csp++) {
            var ca = (csp / 10) * Math.PI * 2 + nowSec * 0.4;
            var cr = 6 + cfph * 48;
            ctx.fillStyle = csp % 3 === 0 ? '#e879f9' : csp % 3 === 1 ? '#fde047' : '#38bdf8';
            ctx.beginPath(); ctx.arc(cfx + Math.cos(ca) * cr, cfy + Math.sin(ca) * cr, 2.6 * (1 - cfph * 0.4), 0, Math.PI * 2); ctx.fill();
          }
          ctx.restore();
        }
      } else {
        // 🌸 樱花通学街 · 春日樱花甜品美食祭：暖金樱霞滤镜 + 两侧摇曳朱红和风祭典提灯串 + 五彩纸屑雨
        var sg2 = ctx.createRadialGradient(W / 2, H * 0.38, 60, W / 2, H * 0.38, W * 0.78);
        sg2.addColorStop(0, 'rgba(254, 240, 138, 0.14)');
        sg2.addColorStop(1, 'rgba(244, 114, 182, 0.22)');
        ctx.fillStyle = sg2; ctx.fillRect(-cam.offX, -cam.offY, cam.viewW, cam.viewH);
        // 左右两侧弧形和风提灯串（巧妙避开中间建筑，装点屋檐上空）
        for (var side = 0; side < 2; side++) {
          var xA = side === 0 ? 12 : W - 230, xB = side === 0 ? 230 : W - 12;
          ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)'; ctx.lineWidth = 1.8;
          ctx.beginPath(); ctx.moveTo(xA, 152); ctx.quadraticCurveTo((xA + xB) / 2, 182, xB, 152); ctx.stroke();
          for (var lj = 1; lj <= 4; lj++) {
            var lt = lj / 5;
            var lx = xA + (xB - xA) * lt;
            var ly = 152 + 4 * lt * (1 - lt) * 30;
            var lsw = Math.sin(nowSec * 3.4 + lj + side * 2) * 2.5;
            ctx.fillStyle = lj % 2 === 0 ? '#fde047' : '#ff6b9d';
            ctx.strokeStyle = '#9f1239'; ctx.lineWidth = 1.2;
            ctx.beginPath(); ctx.ellipse(lx + lsw, ly + 10, 7, 9.5, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          }
        }
        var confCols = ['#ff6b9d', '#fde047', '#34d399', '#38bdf8', '#c084fc'];
        for (var ci = 0; ci < 20; ci++) {
          var cph = (nowSec * 0.28 + ci * 0.17) % 1;
          var cx0 = (ci * 43 + Math.sin(nowSec * 2 + ci) * 24 + W) % W;
          var cy0 = 135 + cph * 485;
          ctx.save();
          ctx.translate(cx0, cy0); ctx.rotate(nowSec * 3.5 + ci);
          ctx.fillStyle = confCols[ci % confCols.length]; ctx.globalAlpha = 0.85;
          ctx.fillRect(-3.5, -2, 7, 4);
          ctx.restore();
        }
      }

      // 1.5) 街道实景专属手绘祭典互动中心（樱花祭典屋台 / 秋叶露天Live小舞台 / 原宿洛丽塔气球花亭 / 星穹星光颁奖礼台）
      var fp = getFestPropPos(festDist);
      var fpRec = getImg('assets/tycoon/fest_prop_' + festDist + '.png');
      var fpMeta = festDist === 'akiba'
        ? { tag: '🎤 露天Live · 点我打Call', col: '#0284c7', ring: '#22d3ee' }
        : festDist === 'harajuku'
          ? { tag: '🎀 游园花亭 · 点我打卡', col: '#c15068', ring: '#f472b6' }
          : festDist === 'skyline'
            ? { tag: '🏆 星光礼台 · 点我喝彩', col: '#b45309', ring: '#fde047' }
            : festDist === 'cosmos'
              ? { tag: '🌌 星梦圣坛 · 点我许愿', col: '#9333ea', ring: '#c084fc' }
              : { tag: '🍡 祭典屋台 · 点我应援', col: '#c15068', ring: '#fbbf24' };
      // 柔和地面舞台光环
      ctx.save();
      var fpg = ctx.createRadialGradient(fp.x, fp.y + 4, 10, fp.x, fp.y + 4, 76);
      fpg.addColorStop(0, fpMeta.ring + '88');
      fpg.addColorStop(0.6, fpMeta.ring + '22');
      fpg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = fpg;
      ctx.beginPath(); ctx.ellipse(fp.x, fp.y + 4, 76, 26, 0, 0, Math.PI * 2); ctx.fill();
      var fScaleX = 1, fScaleY = 1;
      var fFx = shopFx['fest_prop'];
      if (fFx) {
        var fe = nowSec - fFx.start;
        if (fe < 0.45) {
          var fWave = Math.sin(fe * Math.PI * 5) * Math.exp(-fe * 5) * 0.14;
          fScaleX = 1 + fWave;
          fScaleY = 1 - fWave;
        }
      }
      var fpW = 136, fpH = 132;
      if (fpRec && fpRec.ok) {
        var fiw = fpRec.img.naturalWidth || 340, fih = fpRec.img.naturalHeight || 330;
        fpW = 138; fpH = Math.round(fpW * fih / fiw);
        if (fpH > 136) { fpH = 136; fpW = Math.round(fpH * fiw / fih); }
        ctx.fillStyle = 'rgba(30, 18, 48, 0.28)';
        ctx.beginPath(); ctx.ellipse(fp.x, fp.y + 7, fpW * 0.44, 14, 0, 0, Math.PI * 2); ctx.fill();
        ctx.translate(fp.x, fp.y + 8);
        ctx.scale(fScaleX, fScaleY);
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(fpRec.img, -fpW / 2, -fpH, fpW, fpH);
      }
      ctx.restore();
      // 互动指引珍珠小胶囊
      var fTagY = fp.y - fpH - 18 + Math.sin(nowSec * 3.2) * 1.8;
      ctx.save();
      ctx.shadowColor = 'rgba(43, 35, 66, 0.20)';
      ctx.shadowBlur = 7; ctx.shadowOffsetY = 2;
      roundBox(ctx, fp.x - 74, fTagY, 148, 22, 11, 'rgba(255, 252, 248, 0.95)', fpMeta.col, 1.4);
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#3b294c';
      ctx.font = '800 10px ' + FONT_UI; ctx.textAlign = 'center';
      ctx.fillText(fpMeta.tag, fp.x, fTagY + 14.5);
      ctx.restore();

      // 2) 专属手绘二次元祭典横匾贴图（banner_sakura/akiba/harajuku/skyline.png，绝非简陋程序方框！）
      var bannerPath = 'assets/tycoon/banner_' + festDist + '.png';
      var bRec = getImg(bannerPath);
      var fTitle = (fd ? fd.name : '主题祭典') + ' · ' + leftSec + 's';
      var goalTxt = fd ? (af.goalDone ? '🏆 评委金奖已达成!' : ('⭐ 接待心愿顾客/揽客 ' + (af.clicks || 0) + '/' + fd.goalClicks)) : '';
      var bx0 = festDist === 'cosmos' ? 275 : (W / 2);
      var by0 = festDist === 'cosmos' ? 76 : 162;
      if (bRec && bRec.ok) {
        var bw0 = 330, bh0 = Math.round(bw0 * (bRec.img.naturalHeight || 166) / (bRec.img.naturalWidth || 450));
        if (bh0 > 128) { bh0 = 128; bw0 = Math.round(bh0 * (bRec.img.naturalWidth || 450) / (bRec.img.naturalHeight || 166)); }
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bRec.img, bx0 - bw0 / 2, by0 - bh0 / 2, bw0, bh0);
      }
      ctx.font = '800 12px ' + FONT_UI; ctx.textAlign = 'center';
      ctx.lineJoin = 'round'; ctx.miterLimit = 2;
      ctx.strokeStyle = 'rgba(28, 16, 46, 0.78)'; ctx.lineWidth = 2.4;
      ctx.strokeText(fTitle, bx0, by0 - 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(fTitle, bx0, by0 - 2);
      ctx.font = '700 10.5px ' + FONT_UI;
      ctx.strokeText(goalTxt, bx0, by0 + 15);
      ctx.fillStyle = '#fef08a';
      ctx.fillText(goalTxt, bx0, by0 + 15);
      ctx.restore();
    }

    function frame(nowMs) {
      if (!canvas || !ctx || !getStateFn) return;
      var dt = lastMs ? Math.min(0.1, (nowMs - lastMs) / 1000) : 0.016;
      lastMs = nowMs;
      var nowSec = nowMs / 1000;
      var S = getStateFn();
      if (!S) { raf = requestAnimationFrame(frame); return; }

      var D = w.TycoonData;
      var fever = S.feverUntil > Date.now();
      var afDist = S.activeFestival ? (S.activeFestival.district || ((D.FESTIVALS || []).filter(function (f) { return f.id === S.activeFestival.id; })[0] || {}).district || 'sakura') : '';
      var fest = !!(S.activeFestival && S.activeFestival.endAt > Date.now() && S.currentDistrict === afDist);
      var spdMult = (fever || fest) ? 1.7 : 1;
      var isNight = S.currentDistrict === 'akiba' || S.currentDistrict === 'lantern' || S.currentDistrict === 'citadel' || S.currentDistrict === 'cosmos';

      var i;
      var activeWishes = 0;
      for (i = 0; i < walkers.length; i++) {
        var wk = walkers[i];
        var wMult = wk.wish ? 0.16 : (wk.happyUntil > nowSec ? 1.55 : 1);
        wk.x += wk.dir * wk.spd * spdMult * wMult * dt;
        wk.phase += dt * 9 * spdMult * (wk.wish ? 0.6 : 1);
        if (wk.dir > 0 && wk.x > W + 26) wk.x = -26;
        if (wk.dir < 0 && wk.x < -26) wk.x = W + 26;
        // 按五大街区地形自动贴合不同步行路径！（樱花双层直道 / 秋叶十字路口 / 原宿S形曲径 / 星穹天桥 / 灯会水街石板广场+朱红拱桥）
        if (S.currentDistrict === 'lantern') {
          if (wk.tier === 0) {
            // 上层暖光石板广场沿斜向石道往返漫步（绝不穿墙/落水）
            if (wk.x < 175) { wk.x = 175; wk.dir = 1; }
            else if (wk.x > 545) { wk.x = 545; wk.dir = -1; }
            var uT = (wk.x - 175) / 370;
            wk.y = 338 - uT * 92 + (wk.idx % 2 === 0 ? -8 : 10);
          } else {
            // 下层沿左岸广场 → 顺朱红拱桥拱顶过河 → 右岸广场往返漫步！
            if (wk.x < 75) { wk.x = 75; wk.dir = 1; }
            else if (wk.x > 645) { wk.x = 645; wk.dir = -1; }
            if (wk.x < 265) {
              var lT = (wk.x - 75) / 190;
              wk.y = 440 - lT * 74 + (wk.idx % 3 - 1) * 8;
            } else if (wk.x <= 485) {
              var bT = (wk.x - 265) / 220;
              // 沿拱桥弧线跨过运河
              wk.y = 366 + bT * 36 - Math.sin(bT * Math.PI) * 34;
            } else {
              var rT = (wk.x - 485) / 160;
              wk.y = 402 + rT * 84 + (wk.idx % 3 - 1) * 8;
            }
          }
        } else if (S.currentDistrict === 'akiba') {
          // 秋叶斜交十字：上层行人精准沿斜向发光霓虹主干道漫步，下层沿前景玻璃霓虹长廊穿行
          wk.y = wk.tier === 0
            ? (198 + (wk.x / W) * 272 + (wk.idx % 2) * 8)
            : (636 + (wk.idx % 3) * 7);
        } else if (S.currentDistrict === 'harajuku') {
          // 原宿环形花园：上层行人沿顶部弧形花廊穿行，下层行人沿前景玫瑰大道漫步
          wk.y = wk.tier === 0
            ? (246 + Math.sin((wk.x / W) * Math.PI) * 14 + (wk.idx % 2) * 6)
            : (606 + (wk.idx % 3) * 7);
        } else if (S.currentDistrict === 'skyline') {
          // 星穹云巅阶梯：上层行人严格沿黄金白玉横桥穿行，下层沿前景云端长廊漫步
          wk.y = wk.tier === 0 ? (282 + (wk.idx % 3) * 6) : (612 + (wk.idx % 3) * 7);
        } else if (S.currentDistrict === 'citadel') {
          // 星钻秘境：上层沿中轴晶桥与中央八角坛漫步（绝不飘进云海），下层沿前景白玉观星露台漫步
          if (wk.tier === 0) {
            if (wk.x < 175) { wk.x = 175; wk.dir = 1; }
            else if (wk.x > 555) { wk.x = 555; wk.dir = -1; }
            wk.y = 354 + (wk.idx % 2) * 8;
          } else {
            wk.y = 668 + (wk.idx % 3) * 7;
          }
        } else if (S.currentDistrict === 'cosmos') {
          // 银河幻梦回廊：上层沿大理石星光上廊漫步，下层沿前景新月喷泉宽景大道穿行
          if (wk.tier === 0) {
            if (wk.x < 110) { wk.x = 110; wk.dir = 1; }
            else if (wk.x > 520) { wk.x = 520; wk.dir = -1; }
            wk.y = 288 + (wk.idx % 2) * 7;
          } else {
            wk.y = 596 + (wk.idx % 3) * 7;
          }
        } else {
          // 樱花古街：行人严格沿上下两条水平步行大道自然漫步，绝不穿墙踩店！
          wk.y = wk.tier === 0 ? (312 + (wk.idx % 3) * 7) : (602 + (wk.idx % 3) * 8);
        }
        if (wk.wish) {
          wk.wish.ttl -= dt;
          if (wk.wish.ttl <= 0) wk.wish = null;
          else activeWishes++;
        }
      }
      // 五大街区各自拥有完全独立的环境物理运动：落樱摇曳 / 秋叶垂直光雨+逆升数据 / 原宿反重力泡泡 / 星穹漂浮星尘+流星 / 灯会升空天灯+萤火虫
      var curD = S.currentDistrict || 'sakura';
      for (i = 0; i < petals.length; i++) {
        var pt = petals[i];
        pt.rot += pt.vrot * dt;
        if (curD === 'akiba') {
          if (i % 2 === 0) {
            // 赛博霓虹细雨/数据光条垂直倾泻
            pt.y += (120 + pt.spd * 85) * spdMult * dt;
            if (pt.y > H + 30) { pt.y = -24 - Math.random() * 40; pt.x = Math.random() * W; }
          } else {
            // 全息像素微粒从霓虹街道逆重力缓缓升腾
            pt.y -= (24 + pt.spd * 22) * spdMult * dt;
            pt.x += Math.sin(nowSec * 2 + pt.phase) * 8 * dt;
            if (pt.y < -18) { pt.y = H + 12 + Math.random() * 30; pt.x = Math.random() * W; }
          }
        } else if (curD === 'harajuku') {
          // 梦幻彩虹肥皂泡 & 糖果爱心：反重力轻盈上浮 + 左右柔和摇摆
          pt.y -= (18 + pt.spd * 20) * spdMult * dt;
          pt.x += Math.sin(nowSec * 1.9 + pt.phase) * pt.amp * 0.85 * dt;
          if (pt.y < -22) { pt.y = H + 16 + Math.random() * 30; pt.x = 20 + Math.random() * (W - 40); }
        } else if (curD === 'skyline') {
          if (i >= 36) {
            // 高空鎏金流星：间歇斜掠云端天际
            pt.cool -= dt;
            if (pt.cool <= 0) {
              pt.x += (260 + pt.spd * 90) * dt;
              pt.y += (95 + pt.spd * 40) * dt;
              if (pt.x > W + 90 || pt.y > H * 0.62) {
                pt.x = -40 + Math.random() * (W * 0.55);
                pt.y = -15 + Math.random() * (H * 0.22);
                pt.cool = 1.6 + Math.random() * 3.8;
              }
            }
          } else {
            // 失重白金星尘：顺高空云风极缓飘移 + 轻盈上下呼吸
            pt.x += (7 + pt.spd * 8) * spdMult * dt;
            pt.y += Math.sin(nowSec * 1.1 + pt.phase) * 7 * dt;
            if (pt.x > W + 16) { pt.x = -12; pt.y = Math.random() * H; }
          }
        } else if (curD === 'lantern') {
          if (i < 14) {
            // 迷你祈愿天灯：带着暖芯微光向夜空冉冉升腾
            pt.y -= (14 + pt.spd * 12) * spdMult * dt;
            pt.x += Math.sin(nowSec * 0.9 + pt.phase) * 10 * dt;
            if (pt.y < -24) { pt.y = H + 20 + Math.random() * 40; pt.x = 30 + Math.random() * (W - 60); }
          } else {
            // 运河畔金色萤火虫：自由弧线游弋
            pt.x += Math.cos(nowSec * (0.8 + pt.spd * 0.4) + pt.phase) * 24 * dt;
            pt.y += Math.sin(nowSec * (1.1 + pt.spd * 0.5) + pt.phase) * 16 * dt;
            if (pt.x < 10) pt.x = W - 12; else if (pt.x > W - 10) pt.x = 12;
            if (pt.y < 140) pt.y = H - 25; else if (pt.y > H - 15) pt.y = 160;
          }
        } else if (curD === 'citadel') {
          // 星钻秘境：晶莹星钻棱片自星海缓升旋转 + 极光星尘轻舞
          pt.y -= (14 + pt.spd * 16) * spdMult * dt;
          pt.x += Math.sin(nowSec * 1.4 + pt.phase) * 12 * dt;
          if (pt.y < -20) { pt.y = H + 14 + Math.random() * 30; pt.x = Math.random() * W; }
        } else if (curD === 'cosmos') {
          // 银河幻梦回廊：高空青紫极光流星 + 失重浮升星月粒子与流光轻纱
          if (i >= 35) {
            pt.cool -= dt;
            if (pt.cool <= 0) {
              pt.x += (240 + pt.spd * 85) * dt;
              pt.y += (82 + pt.spd * 36) * dt;
              if (pt.x > W + 90 || pt.y > H * 0.56) {
                pt.x = -40 + Math.random() * (W * 0.55);
                pt.y = -15 + Math.random() * (H * 0.22);
                pt.cool = 1.4 + Math.random() * 3.2;
              }
            }
          } else {
            pt.y -= (12 + pt.spd * 14) * spdMult * dt;
            pt.x += (Math.sin(nowSec * 1.3 + pt.phase) * 14 + 5) * dt;
            if (pt.y < -20) { pt.y = H + 16 + Math.random() * 30; pt.x = Math.random() * W; }
            if (pt.x > W + 20) pt.x = -12;
          }
        } else {
          // 樱花学园通：春风回旋摇曳飘落（风摆 + 3D 翻滚）
          var breeze = Math.sin(nowSec * 1.5 + pt.phase) * pt.amp;
          pt.x += (pt.vx + breeze) * spdMult * dt;
          pt.y += (pt.vy + Math.cos(nowSec * 1.9 + pt.phase) * 5) * spdMult * dt;
          if (pt.y > H + 12 || pt.x < -16) { pt.x = Math.random() * (W + 100); pt.y = -10; }
        }
      }
      for (i = floaters.length - 1; i >= 0; i--) {
        floaters[i].y -= 26 * dt;
        floaters[i].life -= dt;
        if (floaters[i].life <= 0) floaters.splice(i, 1);
      }
      for (i = bursts.length - 1; i >= 0; i--) {
        bursts[i].x += bursts[i].vx * dt;
        bursts[i].y += bursts[i].vy * dt;
        bursts[i].vy += 95 * dt;
        bursts[i].life -= dt;
        if (bursts[i].life <= 0) bursts.splice(i, 1);
      }

      var dShops = D.SHOPS.filter(function (s) { return s.district === S.currentDistrict; });
      var ownedCount = 0;
      for (i = 0; i < dShops.length; i++) if (S.shops[dShops[i].id] && S.shops[dShops[i].id].owned) ownedCount++;

      if (ownedCount > 0 && activeWishes < (fever || fest ? 5 : 4) && nowSec >= nextWishAt) {
        nextWishAt = nowSec + ((fever || fest) ? 1.6 : 2.8) + Math.random() * 1.6;
        var cands = walkers.filter(function (w1) { return !w1.wish && w1.x > 55 && w1.x < W - 55; });
        if (cands.length) {
          var pickW = cands[Math.floor(Math.random() * cands.length)];
          var tpl2 = pickW.isPet ? WISH_POOL[4] : WISH_POOL[Math.floor(Math.random() * WISH_POOL.length)];
          pickW.wish = { kind: tpl2.kind, icon: tpl2.icon, label: tpl2.label, mult: tpl2.mult, fev: tpl2.fev, col: tpl2.col, ttl: 9.5, maxTtl: 9.5 };
        }
      }
      if (nowSec - lastBubbleAt > ((fever || fest) ? 0.6 : 1.4)) {
        lastBubbleAt = nowSec;
        var ownedIdx = [];
        for (i = 0; i < dShops.length; i++) if (S.shops[dShops[i].id] && S.shops[dShops[i].id].owned) ownedIdx.push(i);
        if (ownedIdx.length) {
          var curS = getSlots(S.currentDistrict);
          var pick = curS[ownedIdx[Math.floor(Math.random() * ownedIdx.length)]] || curS[0];
          spawnFloater(pick.x + 40 + Math.random() * (pick.w - 80), pick.y + 34, fest ? '🎪祭典爆发!' : fever ? '🔥FEVER!' : '+🪙', fest ? '#ec4899' : '#f59e0b');
        }
      }

      // 1. 六大街区各自拥有完全独立手绘的 2.5D 商业街底图 + 全屏无缝天空/广场延展（全景/近景均 100% 满屏零空白！）
      syncCamera();
      var bleedPal = {
        sakura:   { top: 'rgba(255, 220, 232, 0.72)', bot: 'rgba(245, 214, 206, 0.68)', base1: '#ffd9e8', base2: '#f4d3c9' },
        akiba:    { top: 'rgba(14, 20, 54, 0.78)',    bot: 'rgba(11, 16, 44, 0.76)',    base1: '#12183a', base2: '#0d132e' },
        harajuku: { top: 'rgba(244, 216, 250, 0.72)', bot: 'rgba(246, 214, 232, 0.68)', base1: '#f3d9fa', base2: '#f6d8e8' },
        skyline:  { top: 'rgba(30, 22, 64, 0.76)',    bot: 'rgba(36, 28, 70, 0.74)',    base1: '#211844', base2: '#29214a' },
        lantern:  { top: 'rgba(24, 16, 54, 0.78)',    bot: 'rgba(18, 14, 46, 0.76)',    base1: '#1a1238', base2: '#141030' },
        citadel:  { top: 'rgba(16, 26, 68, 0.78)',    bot: 'rgba(12, 20, 56, 0.76)',    base1: '#121d48', base2: '#0e1738' },
        cosmos:   { top: 'rgba(22, 14, 58, 0.78)',    bot: 'rgba(16, 12, 46, 0.76)',    base1: '#181040', base2: '#120d36' }
      };
      var bPal = bleedPal[S.currentDistrict] || bleedPal.sakura;
      var bgBase = ctx.createLinearGradient(0, 0, 0, cam.viewH);
      bgBase.addColorStop(0, bPal.base1);
      bgBase.addColorStop(1, bPal.base2);
      ctx.fillStyle = bgBase;
      ctx.fillRect(0, 0, cam.viewW, cam.viewH);

      var mapFiles = {
        sakura: 'assets/tycoon/town_sakura_map.jpg',
        akiba: 'assets/tycoon/town_akiba_map.jpg',
        harajuku: 'assets/tycoon/town_harajuku_map.jpg',
        skyline: 'assets/tycoon/town_skyline_map.jpg',
        lantern: 'assets/tycoon/town_lantern_map.jpg',
        citadel: 'assets/tycoon/town_citadel_map.jpg',
        cosmos: 'assets/tycoon/town_cosmos_map.jpg'
      };
      var mapRec = getImg(mapFiles[S.currentDistrict] || mapFiles.sakura);
      if (mapRec && mapRec.ok) {
        var mw = mapRec.img.naturalWidth || mapRec.img.width || 1024;
        var mh = mapRec.img.naturalHeight || mapRec.img.height || 1024;
        var scaleM = Math.max(W / mw, H / mh);
        var swM = W / scaleM, shM = H / scaleM;
        var sxM = (mw - swM) / 2, syM = (mh - shM) / 2;

        // 上方无缝镜像天空/林荫延展（填充全景顶部与 HUD 下方，零黑边零白条！）
        if (cam.offY > 0) {
          var topExtH = cam.offY + 2;
          var topSrcH = Math.min(shM * 0.55, Math.max(shM * 0.28, topExtH / scaleM));
          ctx.save();
          ctx.translate(cam.offX, cam.offY);
          ctx.scale(1, -1);
          ctx.drawImage(mapRec.img, sxM, syM, swM, topSrcH, 0, 0, W, topExtH);
          ctx.restore();
          var tFade = ctx.createLinearGradient(0, 0, 0, cam.offY + 28);
          tFade.addColorStop(0, bPal.top);
          tFade.addColorStop(0.75, bPal.top.replace(/0\.7[0-9]\)/, '0.24)'));
          tFade.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = tFade;
          ctx.fillRect(0, 0, cam.viewW, cam.offY + 28);
        }
        // 下方无缝镜像广场/步行道延展（填充全景底部与浮岛下方，零黑边零白条！）
        var botStart = cam.offY + H;
        if (botStart < cam.viewH) {
          var botExtH = cam.viewH - botStart + 2;
          var botSrcH = Math.min(shM * 0.55, Math.max(shM * 0.28, botExtH / scaleM));
          ctx.save();
          ctx.translate(cam.offX, botStart + botExtH);
          ctx.scale(1, -1);
          ctx.drawImage(mapRec.img, sxM, syM + shM - botSrcH, swM, botSrcH, 0, 0, W, botExtH);
          ctx.restore();
          var bFade = ctx.createLinearGradient(0, botStart - 28, 0, cam.viewH);
          bFade.addColorStop(0, 'rgba(0,0,0,0)');
          bFade.addColorStop(0.28, bPal.bot.replace(/0\.[67][0-9]\)/, '0.22)'));
          bFade.addColorStop(1, bPal.bot);
          ctx.fillStyle = bFade;
          ctx.fillRect(0, botStart - 28, cam.viewW, botExtH + 28);
        }
        // Mirror each edge independently. The HUD can leave different margins
        // on either side, especially on a landscape handset.
        for (var side = 0; side < 2; side++) {
          var edge = side ? cam.offX + W : cam.offX;
          var margin = side ? cam.viewW - edge : edge;
          if (margin < 0.01) continue;
          var sideW = margin + 2;
          var sideSrcW = Math.min(swM * 0.45, Math.max(swM * 0.2, sideW / scaleM));
          ctx.save();
          ctx.translate(side ? edge + sideW : edge, cam.offY);
          ctx.scale(-1, 1);
          var sideSrcX = side ? sxM + swM - sideSrcW : sxM;
          ctx.drawImage(mapRec.img, sideSrcX, syM, sideSrcW, shM, 0, 0, sideW, H);
          if (cam.offY > 0) {
            ctx.save();
            ctx.scale(1, -1);
            ctx.drawImage(mapRec.img, sideSrcX, syM, sideSrcW, topSrcH, 0, 0, sideW, topExtH);
            ctx.restore();
          }
          if (botStart < cam.viewH) {
            ctx.translate(0, H + botExtH);
            ctx.scale(1, -1);
            ctx.drawImage(mapRec.img, sideSrcX, syM + shM - botSrcH, sideSrcW, botSrcH, 0, 0, sideW, botExtH);
          }
          ctx.restore();
          var fade = ctx.createLinearGradient(edge, 0, side ? cam.viewW : 0, 0);
          fade.addColorStop(0, 'rgba(0,0,0,0)');
          fade.addColorStop(1, bPal.top);
          ctx.fillStyle = fade;
          ctx.fillRect(side ? edge : 0, 0, sideW, cam.viewH);
        }

        // 进入标准 740x720 商业街世界坐标（保证全部 28 店铺、奇观、行人、祭典道具像素级严丝合缝！）
        ctx.save();
        ctx.translate(cam.offX, cam.offY);
        ctx.drawImage(mapRec.img, sxM, syM, swM, shM, 0, 0, W, H);
        // 顶部/底部柔光接缝过渡（完全消除镜像交界痕迹）
        if (cam.offY > 0) {
          var seamT = ctx.createLinearGradient(0, -18, 0, 24);
          seamT.addColorStop(0, 'rgba(0,0,0,0)');
          seamT.addColorStop(0.45, bPal.top.replace(/0\.7[0-9]\)/, '0.18)'));
          seamT.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = seamT; ctx.fillRect(0, -18, W, 42);
        }
        if (botStart < cam.viewH) {
          var seamB = ctx.createLinearGradient(0, H - 24, 0, H + 18);
          seamB.addColorStop(0, 'rgba(0,0,0,0)');
          seamB.addColorStop(0.55, bPal.bot.replace(/0\.[67][0-9]\)/, '0.18)'));
          seamB.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = seamB; ctx.fillRect(0, H - 24, W, 42);
        }
        // 秋叶街区增加一层轻柔深蓝暮色大气柔焦，让强霓虹底图退后一层、突出前景 7 家店铺与奇观的层次感
        if (S.currentDistrict === 'akiba') {
          var akHaze = ctx.createLinearGradient(0, -cam.offY, 0, cam.viewH - cam.offY);
          akHaze.addColorStop(0, 'rgba(12, 18, 48, 0.10)');
          akHaze.addColorStop(0.55, 'rgba(14, 20, 54, 0.18)');
          akHaze.addColorStop(1, 'rgba(10, 14, 38, 0.14)');
          ctx.fillStyle = akHaze;
          ctx.fillRect(-cam.offX, -cam.offY, cam.viewW, cam.viewH);
        }
      } else {
        ctx.save();
        ctx.translate(cam.offX, cam.offY);
        var gFallback = ctx.createLinearGradient(0, -cam.offY, 0, cam.viewH - cam.offY);
        gFallback.addColorStop(0, isNight ? '#1e1b4b' : '#93c5fd');
        gFallback.addColorStop(0.45, isNight ? '#581c87' : '#fde2f3');
        gFallback.addColorStop(1, isNight ? '#0f172a' : '#f3dfd4');
        ctx.fillStyle = gFallback;
        ctx.fillRect(-cam.offX, -cam.offY, cam.viewW, cam.viewH);
      }

      // 2. 按当前街区专属坐标与纵深 Y 排序绘制全部 7 家手绘立绘店铺 + 穿插双层行人！
      // 仅在卡池刷新时重建索引，减少滚动和开业动效期间的逐帧分配。
      var cl=w.Game && w.Game.catalog && w.Game.catalog().list;
      if(cl && catalogList!==cl){
        catMap={};catalogList=cl;
        for (i = 0; i < cl.length; i++) catMap[cl[i].key] = cl[i];
      }
      // 绘制当前商业街专属「传世伟大建筑」（超豪华立绘 + 旋转圣光底座 + 星尘环绕 + 本街加成徽章）
      function drawDistrictWonder(distId, wLv, wSlot, nowSec, distUnlocked) {
        var D = w.TycoonData;
        var wd = D && D.WONDERS && D.WONDERS[distId];
        if (!wd || !wSlot) return;
        var wcx = wSlot.x + wSlot.w / 2;
        var baseY = wSlot.y + wSlot.h + 4;
        var isBuilt = wLv > 0;
        var bonusPct = isBuilt ? Math.round((wd.bonuses[Math.min(wLv, wd.bonuses.length) - 1] || 0) * 100) : 0;

        // ① 四大街区伟大建筑「专属地域风格特效底座」（告别千篇一律的统一虚线金圈！）
        ctx.save();
        var auraR = wSlot.w * (isBuilt ? (0.64 + wLv * 0.045) : 0.56);
        var grd = ctx.createRadialGradient(wcx, baseY, 12, wcx, baseY, auraR);
        grd.addColorStop(0, isBuilt ? wd.glow : 'rgba(253, 224, 71, 0.22)');
        grd.addColorStop(0.65, isBuilt ? (distId === 'akiba' ? 'rgba(56, 189, 248, 0.18)' : distId === 'harajuku' ? 'rgba(244, 114, 182, 0.18)' : distId === 'cosmos' ? 'rgba(192, 132, 252, 0.24)' : 'rgba(253, 224, 71, 0.16)') : 'rgba(253, 224, 71, 0.08)');
        grd.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grd;
        ctx.beginPath();
        ctx.ellipse(wcx, baseY, auraR, auraR * 0.28, 0, 0, Math.PI * 2);
        ctx.fill();

        if (distId === 'akiba') {
          // 秋叶 · 赛博星穹电波塔：双层青/粉分段旋转全息雷达环 + 六角能量脉冲
          var rxA = wSlot.w * 0.54, ryA = 19;
          for (var seg = 0; seg < 3; seg++) {
            var a0 = nowSec * (isBuilt ? 1.5 : 0.7) + seg * (Math.PI * 2 / 3);
            ctx.strokeStyle = seg % 2 === 0 ? 'rgba(34, 211, 238, 0.88)' : 'rgba(244, 114, 182, 0.85)';
            ctx.lineWidth = isBuilt ? 2.6 : 1.6;
            ctx.beginPath();
            ctx.ellipse(wcx, baseY, rxA, ryA, 0, a0, a0 + 1.25);
            ctx.stroke();
          }
          ctx.strokeStyle = 'rgba(168, 85, 247, 0.62)';
          ctx.lineWidth = 1.4;
          ctx.setLineDash([5, 5]);
          ctx.lineDashOffset = nowSec * 18;
          ctx.beginPath();
          ctx.ellipse(wcx, baseY, rxA * 0.76, ryA * 0.76, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (distId === 'harajuku') {
          // 原宿 · 幻梦星光旋转宫殿：七彩马卡龙霓虹旋转彩环 + 旋转木马彩灯珠
          var rxH = wSlot.w * 0.52, ryH = 18;
          var hCols = ['#f472b6', '#c084fc', '#34d399', '#fde047'];
          for (var hsi = 0; hsi < 4; hsi++) {
            var ha0 = nowSec * (isBuilt ? 1.2 : 0.6) + hsi * (Math.PI / 2);
            ctx.strokeStyle = hCols[hsi];
            ctx.lineWidth = isBuilt ? 2.8 : 1.6;
            ctx.beginPath();
            ctx.ellipse(wcx, baseY, rxH, ryH, 0, ha0, ha0 + 1.18);
            ctx.stroke();
          }
          if (isBuilt) {
            for (var hbi = 0; hbi < 8; hbi++) {
              var hba = nowSec * 1.4 + hbi * (Math.PI / 4);
              var hbx = wcx + Math.cos(hba) * (rxH * 1.05);
              var hby = baseY + Math.sin(hba) * (ryH * 1.05);
              ctx.fillStyle = hCols[hbi % 4];
              ctx.beginPath(); ctx.arc(hbx, hby, 2.6, 0, Math.PI * 2); ctx.fill();
            }
          }
        } else if (distId === 'skyline') {
          // 星穹 · 白金天穹星仪圣殿：精密黄金十二宫刻度星盘 + 圣光光柱
          var rxS = wSlot.w * 0.54, ryS = 18;
          ctx.strokeStyle = isBuilt ? 'rgba(245, 180, 56, 0.88)' : 'rgba(245, 180, 56, 0.45)';
          ctx.lineWidth = isBuilt ? 2.2 : 1.4;
          ctx.beginPath(); ctx.ellipse(wcx, baseY, rxS, ryS, 0, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = 'rgba(255, 250, 224, 0.72)';
          ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.ellipse(wcx, baseY, rxS * 0.80, ryS * 0.80, 0, 0, Math.PI * 2); ctx.stroke();
          for (var ti = 0; ti < 12; ti++) {
            var ta = nowSec * 0.35 + ti * (Math.PI / 6);
            ctx.beginPath();
            ctx.moveTo(wcx + Math.cos(ta) * rxS * 0.80, baseY + Math.sin(ta) * ryS * 0.80);
            ctx.lineTo(wcx + Math.cos(ta) * rxS, baseY + Math.sin(ta) * ryS);
            ctx.stroke();
          }
          if (isBuilt) {
            var skBeam = ctx.createLinearGradient(wcx, baseY - 210, wcx, baseY);
            skBeam.addColorStop(0, 'rgba(255, 248, 210, 0)');
            skBeam.addColorStop(0.55, 'rgba(254, 240, 138, 0.15)');
            skBeam.addColorStop(1, 'rgba(255, 255, 255, 0.24)');
            ctx.fillStyle = skBeam;
            ctx.beginPath();
            ctx.moveTo(wcx - 26, baseY - 205); ctx.lineTo(wcx + 26, baseY - 205);
            ctx.lineTo(wcx + 66, baseY); ctx.lineTo(wcx - 66, baseY);
            ctx.closePath(); ctx.fill();
          }
        } else if (distId === 'cosmos') {
          // 银河 · 银河星穹大圣堂：紫金双逆旋银河星轨盘 + 竖向极光幕帘
          var rxC = wSlot.w * 0.56, ryC = 19;
          ctx.strokeStyle = isBuilt ? 'rgba(192, 132, 252, 0.90)' : 'rgba(192, 132, 252, 0.45)';
          ctx.lineWidth = isBuilt ? 2.4 : 1.5;
          ctx.setLineDash([10, 6]);
          ctx.lineDashOffset = -nowSec * (isBuilt ? 24 : 10);
          ctx.beginPath(); ctx.ellipse(wcx, baseY, rxC, ryC, 0, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = isBuilt ? 'rgba(253, 224, 71, 0.85)' : 'rgba(253, 224, 71, 0.42)';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([5, 7]);
          ctx.lineDashOffset = nowSec * (isBuilt ? 18 : 8);
          ctx.beginPath(); ctx.ellipse(wcx, baseY, rxC * 0.78, ryC * 0.78, 0, 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
          if (isBuilt) {
            var csBeam = ctx.createLinearGradient(wcx, baseY - 215, wcx, baseY);
            csBeam.addColorStop(0, 'rgba(56, 189, 248, 0)');
            csBeam.addColorStop(0.45, 'rgba(192, 132, 252, 0.18)');
            csBeam.addColorStop(1, 'rgba(253, 224, 71, 0.24)');
            ctx.fillStyle = csBeam;
            ctx.beginPath();
            ctx.moveTo(wcx - 32, baseY - 210); ctx.lineTo(wcx + 32, baseY - 210);
            ctx.lineTo(wcx + 72, baseY); ctx.lineTo(wcx - 72, baseY);
            ctx.closePath(); ctx.fill();
          }
        } else {
          // 樱花 · 千年樱皇天守阁：和风朱红×鎏金双重神纹御殿结界 + 暖金瑞光
          var rxK = wSlot.w * 0.52, ryK = 18;
          ctx.strokeStyle = isBuilt ? 'rgba(251, 113, 133, 0.80)' : 'rgba(251, 113, 133, 0.42)';
          ctx.lineWidth = isBuilt ? 2.4 : 1.5;
          ctx.setLineDash([12, 6]);
          ctx.lineDashOffset = -nowSec * (isBuilt ? 20 : 10);
          ctx.beginPath(); ctx.ellipse(wcx, baseY, rxK, ryK, 0, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = isBuilt ? 'rgba(253, 224, 71, 0.78)' : 'rgba(253, 224, 71, 0.40)';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([6, 8]);
          ctx.lineDashOffset = nowSec * (isBuilt ? 16 : 8);
          ctx.beginPath(); ctx.ellipse(wcx, baseY, rxK * 0.78, ryK * 0.76, 0, 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
          if (isBuilt) {
            var skAura = ctx.createRadialGradient(wcx, baseY - 88, 10, wcx, baseY - 88, 92);
            skAura.addColorStop(0, 'rgba(255, 212, 228, 0.24)');
            skAura.addColorStop(0.6, 'rgba(253, 224, 71, 0.10)');
            skAura.addColorStop(1, 'rgba(255, 212, 228, 0)');
            ctx.fillStyle = skAura;
            ctx.beginPath(); ctx.arc(wcx, baseY - 88, 92, 0, Math.PI * 2); ctx.fill();
          }
        }
        ctx.restore();

        ctx.fillStyle = distId === 'skyline'
          ? 'rgba(120, 96, 68, 0.26)'
          : distId === 'akiba'
            ? 'rgba(4, 8, 24, 0.62)'
            : 'rgba(20, 12, 42, 0.34)';
        ctx.beginPath();
        ctx.ellipse(wcx, baseY - 1, wSlot.w * 0.46, 12, 0, 0, Math.PI * 2);
        ctx.fill();

        var wfx = shopFx['wonder_' + distId], wsx = 1, wsy = 1, wlift = 0;
        if (wfx) {
          var wp = Math.max(0, (nowSec - wfx.start) / (wfx.big ? 0.72 : 0.42));
          if (wp >= 1) delete shopFx['wonder_' + distId];
          else {
            var wamp = wfx.big ? 0.17 : 0.10;
            var wwv = Math.sin(wp * Math.PI * 2.5) * Math.pow(1 - wp, 1.35) * wamp;
            wsx = 1 - wwv * 0.55; wsy = 1 + wwv; wlift = Math.max(0, wwv) * (wfx.big ? 24 : 14);
          }
        }

        // 高清 520×520 豪华伟大建筑立绘（比普通店铺高大宏伟，同时留足左右呼吸间距！）
        var spW = getImg(wd.img);
        var drawW = wSlot.w + 22;
        var drawH = Math.round(drawW * 0.94);
        var drawX = wcx - drawW / 2;
        var drawY = baseY - drawH + 10;
        if (spW && spW.ok) {
          var gradedW = getTintedShop('wonder_' + distId, distId, spW.img);
          ctx.save();
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          if (!isBuilt) ctx.globalAlpha = distUnlocked ? 0.46 : 0.28;
          if (wfx) {
            ctx.translate(wcx, baseY - wlift);
            ctx.scale(wsx, wsy);
            ctx.translate(-wcx, -baseY);
          }
          ctx.drawImage(gradedW, drawX, drawY, drawW, drawH);
          ctx.restore();
        }

        if (isBuilt) {
          var spCnt = 4 + wLv;
          if (distId === 'akiba') {
            // 秋叶电波塔专属：塔尖周期性向外扩散的青粉全息声波雷达圈 + 两侧跃动频谱光柱
            var tipY = drawY + 26;
            for (var rwi = 0; rwi < 2; rwi++) {
              var rp = (nowSec * 0.58 + rwi * 0.5) % 1;
              var rr = 10 + rp * (wSlot.w * 0.48);
              ctx.save();
              ctx.globalAlpha = (1 - rp) * 0.85;
              ctx.strokeStyle = rwi === 0 ? '#22d3ee' : '#f472b6';
              ctx.lineWidth = 2.4 * (1 - rp * 0.5);
              ctx.beginPath();
              ctx.ellipse(wcx, tipY, rr, rr * 0.44, 0, 0, Math.PI * 2);
              ctx.stroke();
              ctx.restore();
            }
            for (var bi = 0; bi < spCnt; bi++) {
              var bph = (nowSec * 0.85 + bi / spCnt) % 1;
              var side = bi % 2 === 0 ? -1 : 1;
              var bx = wcx + side * (wSlot.w * (0.28 + (bi % 3) * 0.08));
              var by = baseY - 14 - bph * (drawH * 0.74);
              ctx.save();
              ctx.globalAlpha = Math.sin(bph * Math.PI) * 0.92;
              ctx.fillStyle = bi % 2 === 0 ? '#22d3ee' : '#f472b6';
              ctx.fillRect(bx - 1.5, by, 3, 10 + (wLv * 1.4));
              ctx.restore();
            }
          } else if (distId === 'harajuku') {
            // 原宿旋转宫殿专属：袅袅升腾的半透明七彩梦幻泡泡 + 旋舞小爱心/星糖
            var hpCols = ['#f9a8d4', '#5eead4', '#c4b5fd', '#fde047'];
            for (var hi = 0; hi < spCnt + 1; hi++) {
              var hph = (nowSec * 0.48 + hi / (spCnt + 1)) % 1;
              var hx = wcx + Math.sin(nowSec * 2.1 + hi * 1.9) * (wSlot.w * 0.42);
              var hy = baseY - 18 - hph * (drawH * 0.84);
              var hal = Math.sin(hph * Math.PI) * 0.9;
              ctx.save();
              ctx.globalAlpha = hal;
              if (hi % 2 === 0) {
                var br = 3.8 + (hi % 3) * 1.7;
                ctx.fillStyle = 'rgba(255,255,255,0.22)';
                ctx.strokeStyle = hpCols[hi % 4];
                ctx.lineWidth = 1.4;
                ctx.beginPath(); ctx.arc(hx, hy, br, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
                ctx.fillStyle = 'rgba(255,255,255,0.92)';
                ctx.beginPath(); ctx.arc(hx - br * 0.34, hy - br * 0.34, br * 0.28, 0, Math.PI * 2); ctx.fill();
              } else {
                // 粉色小爱心
                ctx.translate(hx, hy);
                ctx.fillStyle = hpCols[hi % 4];
                ctx.beginPath();
                ctx.moveTo(0, 3);
                ctx.bezierCurveTo(-5, -1.5, -5, -6, 0, -2.5);
                ctx.bezierCurveTo(5, -6, 5, -1.5, 0, 3);
                ctx.fill();
              }
              ctx.restore();
            }
          } else if (distId === 'skyline') {
            // 星穹星仪圣殿专属：双交叉倾斜立体黄金浑天星轨环 + 绕行发光行星光珠 + 四芒圣星
            var orbCy = baseY - drawH * 0.50;
            for (var oi = 0; oi < 2; oi++) {
              var tilt = oi === 0 ? 0.34 : -0.34;
              var orx = wSlot.w * 0.50, ory = 20;
              ctx.save();
              ctx.translate(wcx, orbCy);
              ctx.rotate(tilt);
              ctx.strokeStyle = oi === 0 ? 'rgba(253, 224, 71, 0.72)' : 'rgba(186, 230, 253, 0.74)';
              ctx.lineWidth = isBuilt ? 1.8 : 1.2;
              ctx.beginPath(); ctx.ellipse(0, 0, orx, ory, 0, 0, Math.PI * 2); ctx.stroke();
              var pAng = nowSec * (oi === 0 ? 1.35 : -1.1) + oi * 2.2;
              var ox = Math.cos(pAng) * orx, oy = Math.sin(pAng) * ory;
              ctx.fillStyle = oi === 0 ? '#fef08a' : '#7dd3fc';
              ctx.shadowColor = oi === 0 ? '#fbbf24' : '#38bdf8';
              ctx.shadowBlur = 8;
              ctx.beginPath(); ctx.arc(ox, oy, 3.6 + (wLv >= 4 ? 0.8 : 0), 0, Math.PI * 2); ctx.fill();
              ctx.restore();
            }
            for (var ski = 0; ski < 3 + Math.min(wLv, 3); ski++) {
              var stw = 0.35 + 0.65 * Math.abs(Math.sin(nowSec * 3.2 + ski * 1.7));
              var sx2 = wcx + Math.cos(ski * 2.1 + nowSec * 0.4) * (wSlot.w * 0.40);
              var sy2 = drawY + 26 + ((ski * 31) % Math.max(40, Math.round(drawH * 0.62)));
              ctx.save();
              ctx.translate(sx2, sy2);
              ctx.globalAlpha = stw;
              ctx.fillStyle = ski % 2 === 0 ? '#ffffff' : '#fde047';
              var ss = 4.2;
              ctx.beginPath();
              ctx.moveTo(0, -ss * 1.4); ctx.lineTo(ss * 0.32, -ss * 0.32);
              ctx.lineTo(ss * 1.4, 0); ctx.lineTo(ss * 0.32, ss * 0.32);
              ctx.lineTo(0, ss * 1.4); ctx.lineTo(-ss * 0.32, ss * 0.32);
              ctx.lineTo(-ss * 1.4, 0); ctx.lineTo(-ss * 0.32, -ss * 0.32);
              ctx.closePath(); ctx.fill();
              ctx.restore();
            }
          } else if (distId === 'cosmos') {
            // 银河星穹大圣堂专属：极光紫金三轨星环 + 环绕新月星珠 + 闪烁四芒银河星辉
            var cOrbCy = baseY - drawH * 0.52;
            for (var coi = 0; coi < 2; coi++) {
              var ctilt = coi === 0 ? 0.28 : -0.32;
              var corx = wSlot.w * 0.54, cory = 19;
              ctx.save();
              ctx.translate(wcx, cOrbCy);
              ctx.rotate(ctilt);
              ctx.strokeStyle = coi === 0 ? 'rgba(192, 132, 252, 0.80)' : 'rgba(56, 189, 248, 0.78)';
              ctx.lineWidth = 1.9;
              ctx.beginPath(); ctx.ellipse(0, 0, corx, cory, 0, 0, Math.PI * 2); ctx.stroke();
              var cpAng = nowSec * (coi === 0 ? 1.45 : -1.25) + coi * 2.6;
              var cox = Math.cos(cpAng) * corx, coy = Math.sin(cpAng) * cory;
              ctx.fillStyle = coi === 0 ? '#fde047' : '#e879f9';
              ctx.shadowColor = coi === 0 ? '#fbbf24' : '#c084fc';
              ctx.shadowBlur = 9;
              ctx.beginPath(); ctx.arc(cox, coy, 3.8 + (wLv >= 4 ? 0.8 : 0), 0, Math.PI * 2); ctx.fill();
              ctx.restore();
            }
            for (var cwi = 0; cwi < 4 + Math.min(wLv, 3); cwi++) {
              var cph2 = (nowSec * 0.48 + cwi / (4 + Math.min(wLv, 3))) % 1;
              var cwx = wcx + Math.cos(nowSec * 1.6 + cwi * 1.4) * (wSlot.w * 0.44);
              var cwy = baseY - 22 - cph2 * (drawH * 0.84);
              ctx.save();
              ctx.translate(cwx, cwy);
              ctx.globalAlpha = Math.sin(cph2 * Math.PI) * 0.95;
              ctx.fillStyle = cwi % 3 === 0 ? '#fde047' : cwi % 3 === 1 ? '#e879f9' : '#7dd3fc';
              var css = 4.4;
              ctx.beginPath();
              ctx.moveTo(0, -css * 1.4); ctx.lineTo(css * 0.34, -css * 0.34);
              ctx.lineTo(css * 1.4, 0); ctx.lineTo(css * 0.34, css * 0.34);
              ctx.lineTo(0, css * 1.4); ctx.lineTo(-css * 0.34, css * 0.34);
              ctx.lineTo(-css * 1.4, 0); ctx.lineTo(-css * 0.34, -css * 0.34);
              ctx.closePath(); ctx.fill();
              ctx.restore();
            }
          } else {
            // 樱花天守阁专属：3D 螺旋翻舞的粉白御樱花瓣旋风 + 暖金灯火灵气
            for (var si = 0; si < spCnt + 2; si++) {
              var ph = (nowSec * 0.55 + si / (spCnt + 2)) % 1;
              var ang = nowSec * 1.85 + si * ((Math.PI * 2) / (spCnt + 2));
              var radS = wSlot.w * (0.44 - ph * 0.14);
              var px = wcx + Math.cos(ang) * radS;
              var py = baseY - 18 - ph * (drawH * 0.82);
              var al = Math.sin(ph * Math.PI) * 0.94;
              ctx.save();
              ctx.translate(px, py);
              ctx.globalAlpha = al;
              if (si % 3 === 0) {
                // 暖金御殿灵火
                ctx.fillStyle = '#fef08a';
                ctx.beginPath(); ctx.arc(0, 0, 2.5, 0, Math.PI * 2); ctx.fill();
              } else {
                // 旋舞翻飞樱花瓣
                ctx.rotate(ang + nowSec * 2.2);
                ctx.scale(Math.cos(nowSec * 3.5 + si), 1);
                ctx.fillStyle = si % 2 === 0 ? '#ff9ebb' : '#ffe4ef';
                ctx.beginPath();
                ctx.moveTo(0, -4.5);
                ctx.bezierCurveTo(4.2, -3.2, 4.2, 3.2, 0, 4.5);
                ctx.bezierCurveTo(-4.2, 3.2, -4.2, -3.2, 0, -4.5);
                ctx.fill();
              }
              ctx.restore();
            }
          }
        }

        var bob = Math.sin(nowSec * 3.4) * 2.5;
        var topTxt = !distUnlocked ? '🔒 待开拓街区奇观' : (isBuilt ? ('👑 Lv.' + wLv + ' · 本街 +' + bonusPct + '%') : '✨ 兴建伟大建筑');
        var tw = Math.max(114, topTxt.length * 10 + 18);
        var badgeY = Math.max(92, drawY + 12) + bob;
        roundBox(ctx, wcx - tw / 2, badgeY, tw, 22, 11, isBuilt ? 'rgba(34, 14, 68, 0.94)' : 'rgba(120, 53, 15, 0.92)', '#fde047', 1.8);
        ctx.fillStyle = '#fde047';
        ctx.font = '900 10.5px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.fillText(topTxt, wcx, badgeY + 14.5);

        var nameTxt = wd.icon + ' ' + wd.name;
        var nw = Math.max(138, nameTxt.length * 13 + 22);
        var wPillBg = (distId === 'akiba' || distId === 'cosmos')
          ? 'rgba(18, 14, 52, 0.94)'
          : (isBuilt ? 'rgba(255, 250, 235, 0.98)' : 'rgba(255, 248, 240, 0.90)');
        var wPillStroke = distId === 'akiba' ? '#38bdf8' : distId === 'cosmos' ? '#c084fc' : (isBuilt ? '#f59e0b' : wd.accent);
        roundBox(ctx, wcx - nw / 2, baseY - 8, nw, 24, 12, wPillBg, wPillStroke, 2.2);
        ctx.fillStyle = (distId === 'akiba' || distId === 'cosmos') ? '#fef08a' : '#3b1d5a';
        ctx.font = '900 12.5px ' + FONT_UI;
        ctx.fillText(nameTxt, wcx, baseY + 8);
      }

      if (S.currentDistrict === 'lantern') {
        // 第五街区「星海灯会水街」：绘制 3 座手绘透明底二次元互动地标建筑 + 穿插行人
        drawWalkers(0, nowSec);
        for (i = 0; i < LANTERN_LANDMARKS.length; i++) {
          var lm = LANTERN_LANDMARKS[i];
          var lcx = lm.x + lm.w / 2;
          // 柔和灯笼地面暖光晕染 + 投影
          var lg = ctx.createRadialGradient(lcx, lm.y + lm.h + 4, 14, lcx, lm.y + lm.h + 4, lm.w * 0.65);
          lg.addColorStop(0, lm.glow);
          lg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = lg;
          ctx.beginPath(); ctx.ellipse(lcx, lm.y + lm.h + 4, lm.w * 0.65, 20, 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = 'rgba(10,8,28,0.45)';
          ctx.beginPath(); ctx.ellipse(lcx, lm.y + lm.h + 2, lm.w * 0.48, 11, 0, 0, Math.PI * 2); ctx.fill();

          var spL = getImg('assets/tycoon/shop_' + lm.arch + '.png');
          var dW = lm.w + 18, dH = Math.round(dW * (360 / 420));
          var dX = lcx - dW / 2, dY = lm.y + lm.h - dH + 6;
          var lfx = shopFx['lm_' + lm.id], lsx = 1, lsy = 1, llift = 0;
          if (lfx) {
            var lp = Math.max(0, (nowSec - lfx.start) / 0.45);
            if (lp >= 1) delete shopFx['lm_' + lm.id];
            else {
              var lwv = Math.sin(lp * Math.PI * 2.5) * Math.pow(1 - lp, 1.4) * 0.14;
              lsx = 1 - lwv * 0.6; lsy = 1 + lwv; llift = Math.max(0, lwv) * 18;
            }
          }
          if (spL && spL.ok) {
            var gradedL = getTintedShop(lm.arch, 'lantern', spL.img);
            ctx.save();
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            if (lfx) {
              ctx.translate(lcx, dY + dH - llift); ctx.scale(lsx, lsy); ctx.translate(-lcx, -dY - dH);
            }
            ctx.drawImage(gradedL, dX, dY, dW, dH);
            ctx.restore();
          }
          // 顶部浮动互动标签气泡
          var tbob = Math.sin(nowSec * 4 + i * 1.5) * 2.5;
          roundBox(ctx, lcx - 50, dY + 2 + tbob, 100, 21, 10.5, 'rgba(30, 16, 58, 0.92)', '#fde047', 1.6);
          ctx.fillStyle = '#fde047';
          ctx.font = '800 10.5px ' + FONT_UI;
          ctx.textAlign = 'center';
          ctx.fillText('✨ ' + lm.tag, lcx, dY + 16 + tbob);
          // 底部精致牌匾
          var nwL = Math.max(122, lm.name.length * 13 + 22);
          roundBox(ctx, lcx - nwL / 2, lm.y + lm.h - 6, nwL, 23, 11.5, 'rgba(255,250,245,0.96)', lm.roof, 2);
          ctx.fillStyle = '#2b2342';
          ctx.font = '800 13px ' + FONT_UI;
          ctx.fillText(lm.name, lcx, lm.y + lm.h + 9.5);
        }
        drawWalkers(1, nowSec);
      } else if (S.currentDistrict === 'citadel') {
        // 第六街区「星钻秘境」：唯一中央星核星钻圣塔（5阶段累进建造进化） + 6处周边加成配饰地形 + 晶脉能量连线
        var cCfg = D.CITADEL_CFG;
        var cState = S.citadel || { invested: 0, vault: 0, ornaments: {} };
        var cUnlocked = !!S.unlockedDist.citadel;
        var cTotal = (cCfg && cCfg.building && cCfg.building.totalCost) || 500000000000;
        var cPct = Math.max(0, Math.min(1, (cState.invested || 0) / cTotal));
        var cDone = cUnlocked && cPct >= 1;
        var tSl = CITADEL_TOWER_SLOT;
        var tcx = tSl.x + tSl.w / 2, tBaseY = tSl.y + tSl.h + 4, tCoreY = tSl.y + tSl.h * 0.46;
        var ornsList = (cCfg && cCfg.ornaments) || [];

        // 1. 激活配饰 → 中央圣塔的星钻能量导流光束（直观呈现周边地形给中央圣塔持续供能！）
        for (i = 0; i < ornsList.length; i++) {
          var oItem = ornsList[i];
          var oLv = (cState.ornaments && cState.ornaments[oItem.id]) || 0;
          var oSl = CITADEL_ORN_SLOTS[oItem.slotIdx];
          if (oLv > 0 && oSl) {
            var ox = oSl.x + oSl.w / 2, oy = oSl.y + oSl.h * 0.62;
            ctx.save();
            var beamG = ctx.createLinearGradient(ox, oy, tcx, tCoreY);
            beamG.addColorStop(0, oItem.accent || '#38bdf8');
            beamG.addColorStop(1, cDone ? '#e0f2fe' : '#fde047');
            ctx.strokeStyle = beamG;
            ctx.globalAlpha = 0.42 + oLv * 0.14;
            ctx.lineWidth = 1.6 + oLv * 0.7;
            ctx.setLineDash([8, 6]);
            ctx.lineDashOffset = -nowSec * (26 + oLv * 10);
            ctx.beginPath();
            ctx.moveTo(ox, oy);
            ctx.quadraticCurveTo((ox + tcx) / 2, (oy + tCoreY) / 2 - 26, tcx, tCoreY);
            ctx.stroke();
            ctx.setLineDash([]);
            var orbT = (nowSec * (0.45 + oLv * 0.12) + i * 0.19) % 1;
            var invT = 1 - orbT;
            var midX = (ox + tcx) / 2, midY = (oy + tCoreY) / 2 - 26;
            var bx2 = invT * invT * ox + 2 * invT * orbT * midX + orbT * orbT * tcx;
            var by2 = invT * invT * oy + 2 * invT * orbT * midY + orbT * orbT * tCoreY;
            ctx.globalAlpha = 0.95;
            ctx.fillStyle = '#ffffff';
            ctx.shadowColor = oItem.accent || '#38bdf8';
            ctx.shadowBlur = 10;
            ctx.beginPath(); ctx.arc(bx2, by2, 3.2 + oLv * 0.4, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
          }
        }

        function drawCitadelOrn(oDef, slot) {
          var lv = (cState.ornaments && cState.ornaments[oDef.id]) || 0;
          var cxO = slot.x + slot.w / 2, byO = slot.y + slot.h;
          ctx.save();
          if (lv > 0) {
            var og = ctx.createRadialGradient(cxO, byO + 2, 8, cxO, byO + 2, slot.w * 0.58);
            og.addColorStop(0, oDef.accent + '66');
            og.addColorStop(1, 'rgba(56,189,248,0)');
            ctx.fillStyle = og;
            ctx.beginPath(); ctx.ellipse(cxO, byO + 2, slot.w * 0.58, 16, 0, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = oDef.accent;
            ctx.globalAlpha = 0.55 + Math.sin(nowSec * 3 + slot.idx) * 0.2;
            ctx.lineWidth = 1.6;
            ctx.beginPath(); ctx.ellipse(cxO, byO + 2, slot.w * 0.44, 12, 0, 0, Math.PI * 2); ctx.stroke();
          } else {
            ctx.strokeStyle = cUnlocked ? 'rgba(125, 211, 252, 0.52)' : 'rgba(148, 163, 184, 0.30)';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([6, 5]);
            ctx.lineDashOffset = -nowSec * 12;
            ctx.beginPath(); ctx.ellipse(cxO, byO, slot.w * 0.42, 12, 0, 0, Math.PI * 2); ctx.stroke();
            ctx.setLineDash([]);
          }
          ctx.restore();

          var oSp = getImg(oDef.img);
          var odW = slot.w + 8, odH = Math.round(odW * (280 / 320));
          var odX = cxO - odW / 2, odY = byO - odH + 6;
          var ofx = shopFx['orn_' + oDef.id], osx = 1, osy = 1, olift = 0;
          if (ofx) {
            var op = Math.max(0, (nowSec - ofx.start) / 0.48);
            if (op >= 1) delete shopFx['orn_' + oDef.id];
            else {
              var owv = Math.sin(op * Math.PI * 2.5) * Math.pow(1 - op, 1.4) * 0.14;
              osx = 1 - owv * 0.55; osy = 1 + owv; olift = Math.max(0, owv) * 16;
            }
          }
          if (oSp && oSp.ok) {
            ctx.save();
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            if (lv <= 0) ctx.globalAlpha = cUnlocked ? 0.34 : 0.18;
            if (ofx) { ctx.translate(cxO, byO - olift); ctx.scale(osx, osy); ctx.translate(-cxO, -byO); }
            ctx.drawImage(oSp.img, odX, odY, odW, odH);
            ctx.restore();
          } else if (lv > 0) {
            ctx.save();
            ctx.fillStyle = oDef.accent;
            ctx.globalAlpha = 0.85;
            ctx.beginPath();
            ctx.moveTo(cxO, byO - 64); ctx.lineTo(cxO + 24, byO - 22); ctx.lineTo(cxO, byO - 4); ctx.lineTo(cxO - 24, byO - 22);
            ctx.closePath(); ctx.fill();
            ctx.restore();
          }
          if (lv > 0) {
            roundBox(ctx, cxO + slot.w * 0.18, odY + 6, 44, 18, 9, 'rgba(12, 20, 52, 0.92)', oDef.accent, 1.5);
            ctx.fillStyle = '#fde047';
            ctx.font = '800 10px ' + FONT_UI;
            ctx.textAlign = 'center';
            ctx.fillText('Lv.' + lv + '/3', cxO + slot.w * 0.18 + 22, odY + 18.5);
          } else {
            roundBox(ctx, cxO - 38, byO - 42, 76, 20, 10, 'rgba(14, 22, 54, 0.86)', cUnlocked ? '#7dd3fc' : '#64748b', 1.4);
            ctx.fillStyle = cUnlocked ? '#bae6fd' : '#94a3b8';
            ctx.font = '800 10px ' + FONT_UI;
            ctx.textAlign = 'center';
            ctx.fillText(cUnlocked ? '+ 置办配饰' : '🔒 未解锁', cxO, byO - 28.5);
          }
          var oName = oDef.icon + ' ' + oDef.name;
          var onW = Math.min(slot.w + 18, Math.max(106, oName.length * 12 + 18));
          roundBox(ctx, cxO - onW / 2, byO - 6, onW, 20, 10, 'rgba(12, 19, 48, 0.90)', lv > 0 ? oDef.accent : 'rgba(148,163,184,0.55)', 1.6);
          ctx.fillStyle = lv > 0 ? '#f8fafc' : '#cbd5e1';
          ctx.font = '700 11.5px ' + FONT_UI;
          ctx.textAlign = 'center';
          ctx.fillText(oName, cxO, byO + 7.5, onW - 8);
        }

        for (i = 0; i < 2 && i < ornsList.length; i++) drawCitadelOrn(ornsList[i], CITADEL_ORN_SLOTS[ornsList[i].slotIdx]);
        drawWalkers(0, nowSec);

        // 3. 中央唯一核心建筑「💎 星核星钻圣塔」
        ctx.save();
        var tAuraR = tSl.w * (cDone ? 0.72 : 0.56);
        var tGrd = ctx.createRadialGradient(tcx, tBaseY, 14, tcx, tBaseY, tAuraR);
        tGrd.addColorStop(0, cDone ? 'rgba(56, 189, 248, 0.52)' : 'rgba(253, 224, 71, 0.28)');
        tGrd.addColorStop(0.6, cDone ? 'rgba(168, 85, 247, 0.22)' : 'rgba(56, 189, 248, 0.14)');
        tGrd.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = tGrd;
        ctx.beginPath(); ctx.ellipse(tcx, tBaseY, tAuraR, tAuraR * 0.28, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = cDone ? 'rgba(125, 211, 252, 0.88)' : 'rgba(253, 224, 71, 0.72)';
        ctx.lineWidth = cDone ? 2.6 : 1.8;
        ctx.setLineDash([12, 6]);
        ctx.lineDashOffset = -nowSec * (cDone ? 28 : 14);
        ctx.beginPath(); ctx.ellipse(tcx, tBaseY, tSl.w * 0.52, 20, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = cDone ? 'rgba(253, 224, 71, 0.78)' : 'rgba(56, 189, 248, 0.55)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([6, 8]);
        ctx.lineDashOffset = nowSec * 18;
        ctx.beginPath(); ctx.ellipse(tcx, tBaseY, tSl.w * 0.38, 14, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        var cSp = getImg((cCfg && cCfg.building && cCfg.building.img) || 'assets/tycoon/citadel_tower.png');
        var tdW = tSl.w + 30, tdH = Math.round(tdW * 0.96);
        var tdX = tcx - tdW / 2, tdY = tBaseY - tdH + 12;
        var cfx = shopFx.citadel_spire, csx = 1, csy = 1, clift = 0;
        if (cfx) {
          var cp = Math.max(0, (nowSec - cfx.start) / (cfx.big ? 0.78 : 0.45));
          if (cp >= 1) delete shopFx.citadel_spire;
          else {
            var cwv = Math.sin(cp * Math.PI * 2.5) * Math.pow(1 - cp, 1.35) * (cfx.big ? 0.18 : 0.11);
            csx = 1 - cwv * 0.55; csy = 1 + cwv; clift = Math.max(0, cwv) * 22;
          }
        }
        if (cSp && cSp.ok) {
          ctx.save();
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          if (cfx) { ctx.translate(tcx, tBaseY - clift); ctx.scale(csx, csy); ctx.translate(-tcx, -tBaseY); }
          if (!cDone) {
            ctx.globalAlpha = cUnlocked ? 0.24 : 0.18;
            ctx.drawImage(cSp.img, tdX, tdY, tdW, tdH);
          }
          if (cUnlocked && (cDone || cPct > 0.01)) {
            var revealRatio = cDone ? 1 : (0.18 + cPct * 0.82);
            var clipH = Math.round(tdH * revealRatio);
            var clipY = tdY + tdH - clipH;
            ctx.save();
            ctx.beginPath();
            ctx.rect(tdX - 10, clipY, tdW + 20, clipH + 10);
            ctx.clip();
            ctx.globalAlpha = 1;
            ctx.drawImage(cSp.img, tdX, tdY, tdW, tdH);
            ctx.restore();
            if (!cDone) {
              ctx.save();
              ctx.strokeStyle = '#fde047';
              ctx.shadowColor = '#f59e0b';
              ctx.shadowBlur = 12;
              ctx.lineWidth = 2.5;
              ctx.beginPath();
              ctx.moveTo(tdX + 26, clipY);
              ctx.lineTo(tdX + tdW - 26, clipY);
              ctx.stroke();
              ctx.restore();
            }
          }
          ctx.restore();
        } else {
          ctx.save();
          ctx.fillStyle = cDone ? 'rgba(56,189,248,0.88)' : 'rgba(56,189,248,0.35)';
          ctx.beginPath();
          ctx.moveTo(tcx, tdY + 24); ctx.lineTo(tcx + 56, tBaseY - 12); ctx.lineTo(tcx, tBaseY + 6); ctx.lineTo(tcx - 56, tBaseY - 12);
          ctx.closePath(); ctx.fill();
          ctx.restore();
        }

        if (cDone) {
          for (var csi = 0; csi < 8; csi++) {
            var sph = (nowSec * 0.52 + csi / 8) % 1;
            var sang = nowSec * 1.5 + csi * (Math.PI / 4);
            var spx = tcx + Math.cos(sang) * (tSl.w * 0.44);
            var spy = tBaseY - 24 - sph * (tdH * 0.82);
            ctx.save();
            ctx.translate(spx, spy);
            ctx.globalAlpha = Math.sin(sph * Math.PI) * 0.95;
            ctx.fillStyle = csi % 2 === 0 ? '#7dd3fc' : '#fef08a';
            ctx.beginPath();
            ctx.moveTo(0, -5); ctx.lineTo(3.5, 0); ctx.lineTo(0, 5); ctx.lineTo(-3.5, 0);
            ctx.closePath(); ctx.fill();
            ctx.restore();
          }
        }

        var cBob = Math.sin(nowSec * 3.6) * 2.5;
        var cBadgeY = Math.max(82, tdY + 8) + cBob;
        if (!cUnlocked) {
          roundBox(ctx, tcx - 88, cBadgeY, 176, 24, 12, 'rgba(15, 23, 42, 0.92)', '#94a3b8', 1.6);
          ctx.fillStyle = '#e2e8f0';
          ctx.font = '800 10.5px ' + FONT_UI;
          ctx.textAlign = 'center';
          ctx.fillText('🔒 终局秘境 · 查看解锁条件', tcx, cBadgeY + 15.5);
        } else if (!cDone) {
          var pctStr = (cPct * 100).toFixed(1) + '%';
          roundBox(ctx, tcx - 82, cBadgeY, 164, 28, 14, 'rgba(30, 20, 62, 0.94)', '#fde047', 1.8);
          ctx.fillStyle = 'rgba(255,255,255,0.16)';
          ctx.fillRect(tcx - 66, cBadgeY + 18, 132, 4.5);
          ctx.fillStyle = '#fde047';
          ctx.fillRect(tcx - 66, cBadgeY + 18, Math.round(132 * cPct), 4.5);
          ctx.fillStyle = '#fef08a';
          ctx.font = '900 10.5px ' + FONT_UI;
          ctx.textAlign = 'center';
          ctx.fillText('🔨 累进建造中 · ' + pctStr, tcx, cBadgeY + 13);
        } else {
          var vWhole = Math.floor(cState.vault || 0);
          var vCap = cCfg.building.baseVaultCap;
          for (i = 0; i < ornsList.length; i++) {
            if (ornsList[i].effect === 'cap') {
              var clv = (cState.ornaments && cState.ornaments[ornsList[i].id]) || 0;
              if (clv > 0) vCap += ornsList[i].vals[Math.min(clv, 3) - 1] || 0;
            }
          }
          var vReady = vWhole >= 1;
          var vTxt = vReady ? ('💎 可收获 ' + vWhole + ' / ' + vCap + ' 星钻!') : ('💎 精炼中 ' + Math.floor(((cState.vault || 0) % 1) * 100) + '% · 上限' + vCap);
          var vw = Math.max(146, vTxt.length * 10 + 18);
          roundBox(ctx, tcx - vw / 2, cBadgeY, vw, 24, 12, vReady ? 'rgba(8, 47, 73, 0.96)' : 'rgba(15, 23, 56, 0.92)', vReady ? '#38bdf8' : '#7dd3fc', 2);
          ctx.fillStyle = vReady ? '#7dd3fc' : '#e0f2fe';
          ctx.font = '900 11px ' + FONT_UI;
          ctx.textAlign = 'center';
          ctx.fillText(vTxt, tcx, cBadgeY + 15.5);
        }
        roundBox(ctx, tcx - 82, tBaseY - 8, 164, 24, 12, 'rgba(10, 20, 54, 0.95)', cDone ? '#38bdf8' : '#fbbf24', 2.2);
        ctx.fillStyle = cDone ? '#e0f2fe' : '#fef08a';
        ctx.font = '900 12.5px ' + FONT_UI;
        ctx.textAlign = 'center';
        ctx.fillText('💎 星核星钻圣塔', tcx, tBaseY + 8);

        for (i = 2; i < ornsList.length; i++) drawCitadelOrn(ornsList[i], CITADEL_ORN_SLOTS[ornsList[i].slotIdx]);
        drawWalkers(1, nowSec);
      } else {
        var distUnlocked = !!S.unlockedDist[S.currentDistrict];
        var curSlots = getSlots(S.currentDistrict);
        hawkTargets.length = 0;
        var drawList = [];
        for (i = 0; i < curSlots.length && i < dShops.length; i++) {
          drawList.push({ type: 'shop', sh: dShops[i], slot: curSlots[i], y: curSlots[i].y + curSlots[i].h });
        }
        var curWSlot = DISTRICT_WONDERS[S.currentDistrict];
        if (curWSlot) {
          var wLvCur = (S.wonders && S.wonders[S.currentDistrict]) || 0;
          drawList.push({ type: 'wonder', distId: S.currentDistrict, wLv: wLvCur, slot: curWSlot, y: curWSlot.y + curWSlot.h + 4 });
        }
        drawList.sort(function (a, b) { return a.y - b.y; });

        var drewT0 = false;
        for (i = 0; i < drawList.length; i++) {
          if (!drewT0 && drawList[i].slot.tier === 1) {
            drawWalkers(0, nowSec, fest, S.currentDistrict);
            drewT0 = true;
          }
          if (drawList[i].type === 'wonder') {
            drawDistrictWonder(drawList[i].distId, drawList[i].wLv, drawList[i].slot, nowSec, distUnlocked);
          } else {
            drawShopBuilding(drawList[i].sh, S.shops[drawList[i].sh.id] || { owned: false, level: 0, staffIds: [] }, drawList[i].slot, catMap, nowSec, isNight, distUnlocked);
          }
        }
        if (!drewT0) drawWalkers(0, nowSec, fest, S.currentDistrict);
        drawWalkers(1, nowSec, fest, S.currentDistrict);
      }

      // 4.8 街道实景：祭典装饰/巡街评委 + 突发事件现场（真正呈现在商业街画布上！）
      drawFestivalScene(S, nowSec);
      drawStreetEventScene(S, nowSec);

      // 5. 地面金色冲击波、爆发星尘粒子、旋转樱花瓣与飘字
      for (i = shockwaves.length - 1; i >= 0; i--) {
        var sw = shockwaves[i];
        var swp = (nowSec - sw.start) / sw.dur;
        if (swp < 0) continue;
        if (swp >= 1) { shockwaves.splice(i, 1); continue; }
        var ease = 1 - Math.pow(1 - swp, 2.2);
        var rad = sw.r0 + (sw.r1 - sw.r0) * ease;
        ctx.save();
        ctx.globalAlpha = Math.pow(1 - swp, 1.6);
        ctx.strokeStyle = sw.col;
        ctx.lineWidth = sw.lw * (1 - swp * 0.5);
        ctx.beginPath();
        ctx.ellipse(sw.x, sw.y, rad, rad * 0.30, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      for (i = 0; i < bursts.length; i++) {
        var bp = bursts[i];
        var ml = bp.maxLife || 0.68;
        var bsz = bp.sz || 3.6;
        ctx.save();
        ctx.globalAlpha = Math.max(0, bp.life / ml);
        ctx.fillStyle = bp.col;
        if (bp.star) {
          ctx.translate(bp.x, bp.y);
          ctx.beginPath();
          ctx.moveTo(0, -bsz * 1.35); ctx.lineTo(bsz * 0.38, -bsz * 0.38);
          ctx.lineTo(bsz * 1.35, 0); ctx.lineTo(bsz * 0.38, bsz * 0.38);
          ctx.lineTo(0, bsz * 1.35); ctx.lineTo(-bsz * 0.38, bsz * 0.38);
          ctx.lineTo(-bsz * 1.35, 0); ctx.lineTo(-bsz * 0.38, -bsz * 0.38);
          ctx.closePath(); ctx.fill();
        } else {
          ctx.beginPath(); ctx.arc(bp.x, bp.y, bsz, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }
      // Fever 模式画布柔光氛围叠加（覆盖整块满屏视口）
      if (fever) {
        var fPulse = 0.08 + Math.sin(nowSec * 6) * 0.04;
        var fg = ctx.createRadialGradient(W / 2, H / 2, W * 0.28, W / 2, H / 2, W * 0.85);
        fg.addColorStop(0, 'rgba(255,220,100,0)');
        fg.addColorStop(1, 'rgba(255,105,180,' + fPulse.toFixed(3) + ')');
        ctx.fillStyle = fg;
        ctx.fillRect(-cam.offX, -cam.offY, cam.viewW, cam.viewH);
      }
      // 五大街区专属动态环境特效：落樱花瓣雨 / 秋叶霓虹光雨+逆升数据流 / 原宿反重力彩虹泡泡+爱心 / 星穹鎏金流星+呼吸星尘 / 灯会升空祈愿天灯+运河萤火虫
      for (i = 0; i < petals.length; i++) {
        var p = petals[i];
        ctx.save();
        if (cam.viewH > H) ctx.translate(0, (-cam.offY + (p.y / H) * cam.viewH) - p.y);
        if (S.currentDistrict === 'akiba') {
          if (i % 2 === 0) {
            // 垂直赛博霓虹细雨/数据光条（带顶部渐隐拖尾）
            var rainCol = (i % 6 === 0) ? '#22d3ee' : (i % 6 === 2) ? '#f472b6' : '#a855f7';
            var rLen = 14 + p.sz * 3.8;
            var rg = ctx.createLinearGradient(p.x, p.y - rLen, p.x, p.y);
            rg.addColorStop(0, 'rgba(34,211,238,0)');
            rg.addColorStop(1, rainCol);
            ctx.strokeStyle = rg;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y - rLen);
            ctx.lineTo(p.x, p.y);
            ctx.stroke();
          } else {
            // 地面逆升的发光全息像素方块
            var pixCol = (i % 3 === 0) ? '#38bdf8' : (i % 3 === 1) ? '#f472b6' : '#c084fc';
            ctx.translate(p.x, p.y);
            ctx.globalAlpha = 0.55 + Math.sin(nowSec * 5 + p.phase) * 0.35;
            ctx.strokeStyle = pixCol;
            ctx.fillStyle = pixCol;
            ctx.lineWidth = 1.2;
            var ps = p.sz * 1.1;
            if (i % 4 === 1) ctx.strokeRect(-ps / 2, -ps / 2, ps, ps);
            else ctx.fillRect(-ps * 0.45, -ps * 0.45, ps * 0.9, ps * 0.9);
          }
        } else if (S.currentDistrict === 'harajuku') {
          ctx.translate(p.x, p.y);
          var popCols = ['#f472b6', '#c084fc', '#34d399', '#fbbf24', '#38bdf8'];
          var pc = popCols[i % popCols.length];
          if (i % 3 !== 0) {
            // 反重力七彩透明肥皂泡（带高光月牙）
            var radB = 3.5 + p.sz * 1.45;
            ctx.globalAlpha = 0.72;
            ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
            ctx.strokeStyle = pc;
            ctx.lineWidth = 1.35;
            ctx.beginPath(); ctx.arc(0, 0, radB, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
            ctx.beginPath(); ctx.arc(-radB * 0.35, -radB * 0.35, radB * 0.25, 0, Math.PI * 2); ctx.fill();
          } else {
            // 漂浮甜心小爱心
            ctx.rotate(Math.sin(nowSec * 2.5 + p.phase) * 0.35);
            ctx.globalAlpha = 0.85;
            ctx.fillStyle = pc;
            var hs = 0.85 + p.sz * 0.12;
            ctx.scale(hs, hs);
            ctx.beginPath();
            ctx.moveTo(0, 3.5);
            ctx.bezierCurveTo(-5.5, -1.2, -5.5, -6.5, 0, -2.5);
            ctx.bezierCurveTo(5.5, -6.5, 5.5, -1.2, 0, 3.5);
            ctx.fill();
          }
        } else if (S.currentDistrict === 'lantern') {
          ctx.translate(p.x, p.y);
          if (i < 14) {
            // 冉冉升空的迷你暖橙祈愿孔明灯
            var glowL = 0.78 + Math.sin(nowSec * 3.8 + p.phase) * 0.2;
            ctx.globalAlpha = glowL;
            var lw2 = 4.6 + p.sz * 0.55, lh2 = lw2 * 1.35;
            var lg2 = ctx.createRadialGradient(0, 0, 1, 0, 0, lh2 * 1.4);
            lg2.addColorStop(0, 'rgba(254, 240, 138, 0.65)');
            lg2.addColorStop(1, 'rgba(245, 158, 11, 0)');
            ctx.fillStyle = lg2;
            ctx.beginPath(); ctx.arc(0, 0, lh2 * 1.4, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = '#fb923c';
            ctx.beginPath();
            ctx.moveTo(-lw2 * 0.75, -lh2 * 0.65);
            ctx.quadraticCurveTo(0, -lh2 * 0.95, lw2 * 0.75, -lh2 * 0.65);
            ctx.lineTo(lw2 * 0.52, lh2 * 0.55);
            ctx.lineTo(-lw2 * 0.52, lh2 * 0.55);
            ctx.closePath(); ctx.fill();
            ctx.fillStyle = '#fef9c3';
            ctx.beginPath(); ctx.arc(0, lh2 * 0.35, lw2 * 0.32, 0, Math.PI * 2); ctx.fill();
          } else {
            // 运河畔呼吸游弋的金色萤火虫
            var twF = 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(nowSec * 4.2 + p.phase), 2);
            ctx.globalAlpha = twF;
            var fg2 = ctx.createRadialGradient(0, 0, 0.5, 0, 0, p.sz * 2.2);
            fg2.addColorStop(0, '#fef08a');
            fg2.addColorStop(0.45, 'rgba(163, 230, 53, 0.55)');
            fg2.addColorStop(1, 'rgba(250, 204, 21, 0)');
            ctx.fillStyle = fg2;
            ctx.beginPath(); ctx.arc(0, 0, p.sz * 2.2, 0, Math.PI * 2); ctx.fill();
          }
        } else if (S.currentDistrict === 'skyline') {
          if (i >= 36) {
            // 斜掠云海天际的鎏金细尾流星
            if (p.cool <= 0) {
              var tailX = p.x - 46, tailY = p.y - 18;
              var mg = ctx.createLinearGradient(tailX, tailY, p.x, p.y);
              mg.addColorStop(0, 'rgba(254, 240, 138, 0)');
              mg.addColorStop(0.7, 'rgba(254, 240, 138, 0.65)');
              mg.addColorStop(1, '#ffffff');
              ctx.strokeStyle = mg;
              ctx.lineWidth = 2.2;
              ctx.beginPath(); ctx.moveTo(tailX, tailY); ctx.lineTo(p.x, p.y); ctx.stroke();
              ctx.fillStyle = '#ffffff';
              ctx.beginPath(); ctx.arc(p.x, p.y, 2.3, 0, Math.PI * 2); ctx.fill();
            }
          } else {
            // 失重悬浮呼吸闪烁的白金四芒星尘
            ctx.translate(p.x, p.y);
            var tw = 0.25 + 0.75 * Math.abs(Math.sin(nowSec * 2.8 + p.phase));
            ctx.globalAlpha = tw;
            ctx.fillStyle = (i % 3 === 0) ? '#ffffff' : '#fef08a';
            var rS = p.sz * 1.15;
            ctx.beginPath();
            ctx.moveTo(0, -rS * 1.45); ctx.lineTo(rS * 0.34, -rS * 0.34);
            ctx.lineTo(rS * 1.45, 0); ctx.lineTo(rS * 0.34, rS * 0.34);
            ctx.lineTo(0, rS * 1.45); ctx.lineTo(-rS * 0.34, rS * 0.34);
            ctx.lineTo(-rS * 1.45, 0); ctx.lineTo(-rS * 0.34, -rS * 0.34);
            ctx.closePath(); ctx.fill();
          }
        } else if (S.currentDistrict === 'citadel') {
          // 星钻秘境专属：自星海缓升旋转的多面体星钻棱晶 + 极光星尘
          ctx.translate(p.x, p.y);
          var ctw = 0.45 + 0.55 * Math.sin(nowSec * 3.4 + p.phase);
          ctx.globalAlpha = ctw;
          if (i % 2 === 0) {
            ctx.rotate(Math.sin(nowSec * 1.6 + p.phase) * 0.4);
            var ds = p.sz * 1.25;
            ctx.fillStyle = (i % 4 === 0) ? '#7dd3fc' : '#e0f2fe';
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, -ds * 1.4); ctx.lineTo(ds * 0.85, 0); ctx.lineTo(0, ds * 1.4); ctx.lineTo(-ds * 0.85, 0);
            ctx.closePath(); ctx.fill(); ctx.stroke();
          } else {
            ctx.fillStyle = (i % 3 === 0) ? '#c084fc' : '#fef08a';
            ctx.beginPath(); ctx.arc(0, 0, p.sz * 0.65, 0, Math.PI * 2); ctx.fill();
          }
        } else if (S.currentDistrict === 'cosmos') {
          // 银河幻梦回廊专属：极光青紫流星 + 悬浮新月星符与星云光雾
          if (i >= 35) {
            if (p.cool <= 0) {
              var cTailX = p.x - 48, cTailY = p.y - 16;
              var cmg2 = ctx.createLinearGradient(cTailX, cTailY, p.x, p.y);
              cmg2.addColorStop(0, 'rgba(192, 132, 252, 0)');
              cmg2.addColorStop(0.65, 'rgba(125, 211, 252, 0.72)');
              cmg2.addColorStop(1, '#fef08a');
              ctx.strokeStyle = cmg2;
              ctx.lineWidth = 2.2;
              ctx.beginPath(); ctx.moveTo(cTailX, cTailY); ctx.lineTo(p.x, p.y); ctx.stroke();
              ctx.fillStyle = '#ffffff';
              ctx.beginPath(); ctx.arc(p.x, p.y, 2.3, 0, Math.PI * 2); ctx.fill();
            }
          } else {
            ctx.translate(p.x, p.y);
            var cmTw = 0.35 + 0.65 * Math.abs(Math.sin(nowSec * 2.9 + p.phase));
            ctx.globalAlpha = cmTw;
            if (i % 4 === 0) {
              // 极光柔光星云团
              var nebG = ctx.createRadialGradient(0, 0, 0.5, 0, 0, p.sz * 2.6);
              nebG.addColorStop(0, i % 8 === 0 ? 'rgba(232, 121, 249, 0.65)' : 'rgba(56, 189, 248, 0.60)');
              nebG.addColorStop(1, 'rgba(192, 132, 252, 0)');
              ctx.fillStyle = nebG;
              ctx.beginPath(); ctx.arc(0, 0, p.sz * 2.6, 0, Math.PI * 2); ctx.fill();
            } else {
              // 四芒银河星辉
              ctx.fillStyle = (i % 3 === 0) ? '#fde047' : (i % 3 === 1) ? '#e879f9' : '#7dd3fc';
              var rC = p.sz * 1.1;
              ctx.beginPath();
              ctx.moveTo(0, -rC * 1.4); ctx.lineTo(rC * 0.32, -rC * 0.32);
              ctx.lineTo(rC * 1.4, 0); ctx.lineTo(rC * 0.32, rC * 0.32);
              ctx.lineTo(0, rC * 1.4); ctx.lineTo(-rC * 0.32, rC * 0.32);
              ctx.lineTo(-rC * 1.4, 0); ctx.lineTo(-rC * 0.32, -rC * 0.32);
              ctx.closePath(); ctx.fill();
            }
          }
        } else {
          // 樱花学园通：带标志缺口的 3D 翻飞樱花瓣（双色层次）
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.scale(0.35 + 0.65 * Math.abs(Math.cos(nowSec * 2.6 + p.phase)), 1);
          var spz = p.sz * 1.18;
          ctx.fillStyle = (fever || fest)
            ? 'rgba(251, 191, 36, 0.92)'
            : (i % 3 === 0 ? 'rgba(255, 224, 236, 0.94)' : 'rgba(255, 148, 184, 0.92)');
          ctx.beginPath();
          ctx.moveTo(0, -spz * 0.75);
          ctx.bezierCurveTo(spz * 0.95, -spz * 1.15, spz * 1.15, spz * 0.55, 0, spz * 1.05);
          ctx.bezierCurveTo(-spz * 1.15, spz * 0.55, -spz * 0.95, -spz * 1.15, 0, -spz * 0.75);
          ctx.fill();
        }
        ctx.restore();
      }
      for (i = 0; i < floaters.length; i++) {
        var fl = floaters[i];
        ctx.save();
        ctx.globalAlpha = Math.min(1, fl.life);
        ctx.font = 'bold 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.6;
        ctx.strokeText(fl.txt, fl.x, fl.y);
        ctx.fillStyle = fl.col;
        ctx.fillText(fl.txt, fl.x, fl.y);
        ctx.restore();
      }
      ctx.restore();

      raf = requestAnimationFrame(frame);
    }

    return {
      mount: function (cvs, getter) {
        canvas = cvs;
        ctx = cvs ? cvs.getContext('2d') : null;
        // Decode the visible area's buildings on demand. Preloading all districts
        // would retain dozens of full-size images while the map is hidden.
        var visible = getter().currentDistrict;
        getImg('assets/tycoon/town_' + visible + '_map.jpg');
        getStateFn = getter;
        syncCamera();
        if (!raf && ctx) { lastMs = 0; raf = requestAnimationFrame(frame); }
      },
      resume: function () {
        if (canvas && ctx && !raf) raf = requestAnimationFrame(frame);
      },
      unmount: function () {
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
        canvas = null; ctx = null; shopFx = {}; shockwaves = [];
      },
      centerOf: function (district, index) {
        var r = getSlots(district)[index];
        return (r.x + r.w / 2 + cam.offX) / Math.max(1, cam.viewW);
      },
      eventCenterOf: function (district) {
        var ep = getStreetEventPos(district);
        return (ep.x + cam.offX) / Math.max(1, cam.viewW);
      },
      triggerShopFx: triggerShopFx,
      celebrate: celebrate,
      hitShop: hitShop,
      hitInteractive: hitInteractive,
      summonCustomers: summonCustomers,
      spawnBurst: spawnBurst,
      spawnFloater: spawnFloater
    };
  }

  w.TycoonStage = {
    resolveCardWaifu: resolveCardWaifu,
    pxUrl: pxUrl,
    drawStockChart: drawStockChart,
    createStage: createStage
  };
})(window);
