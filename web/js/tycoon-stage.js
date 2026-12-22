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
    var cam = { viewW: W, viewH: H, offX: 0, offY: 0, scale: 1, bannerX: W / 2, bannerY: 120, bannerW: 310 };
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
      var vpRect = canvas.parentElement.getBoundingClientRect();
      var visLeft = landscape ? (hud.right + 6) : (vpRect.left + 8);
      var visRight = Math.max(visLeft + 150, rail.left - 8);
      var visW = visRight - visLeft;
      var bannerWScr = Math.min(276, visW - 10);
      var bannerHScr = bannerWScr * (166 / 450);
      cam.viewW = viewW; cam.viewH = viewH; cam.offX = offX; cam.offY = offY; cam.scale = scale;
      cam.bannerW = bannerWScr / scale;
      cam.bannerX = ((visLeft + visW / 2) - rect.left) / scale - offX;
      cam.bannerY = (top + bannerHScr * 0.5 + 4) / scale - offY;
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
    var festOrbs = [];
    var festFireworks = [];
    var festArcs = [];
    var festChainPops = [];
    var festConstellation = [];
    var festShutterUntil = 0;
    var festShopWaveAt = -99;
    var festShopWaveOrigin = { x: W / 2, y: H / 2 };
    var festCrowdJumpUntil = 0;
    var festFlashUntil = 0;
    var festBannerPulseUntil = 0;
    var festNextOrbAt = 0;
    var festNextAutoFwAt = 0;
    var festCheerCombo = 0;
    var festComboUntil = 0;
    var getStateFn = null;
    var lastBubbleAt = 0;
    var nextWishAt = 1.0;

    function getFestTheme(distId) {
      if (distId === 'akiba') {
        return {
          cols: ['#22d3ee', '#f472b6', '#a855f7', '#fde047'],
          cheers: ['PERFECT!!', '打Call全开!', 'Live超燃★', '尊い!!', '音浪起飞!'],
          walkerCheers: ['⚡打Call不停!', '🎤Live超燃!', '🎵节拍满分!', '💖应援全开!'],
          stageAction: '⚡ 音浪冲刺',
          bannerHint: '抓准收缩应援圈 PERFECT 打Call',
          stickCol: '#22d3ee', stickCol2: '#f472b6'
        };
      }
      if (distId === 'harajuku') {
        return {
          cols: ['#f472b6', '#c084fc', '#5eead4', '#fde047'],
          cheers: ['气球连爆♡', '太梦幻啦!', '童话嘉年华', '少女心爆棚', '糖果雨♪'],
          walkerCheers: ['🎈气球好美!', '🎀花亭打卡♡', '🍬糖果雨来啦', '✨好梦幻呀!'],
          stageAction: '🎈 放飞气球束',
          bannerHint: '戳爆马卡龙气球花束触发3连爆',
          stickCol: '#f472b6', stickCol2: '#5eead4'
        };
      }
      if (distId === 'skyline') {
        return {
          cols: ['#fde047', '#38bdf8', '#f59e0b', '#e0f2fe'],
          cheers: ['头版头条!', '干杯🥂', '云端盛典★', '绝美抓拍!', '高定之夜!'],
          walkerCheers: ['📸上头条啦!', '🥂香槟干杯!', '👑星光璀璨★', '💎太华丽了!'],
          stageAction: '🥂 香槟金泉',
          bannerHint: '抓拍移动VIP星光镜头登头条',
          stickCol: '#fde047', stickCol2: '#38bdf8'
        };
      }
      if (distId === 'cosmos') {
        return {
          cols: ['#e879f9', '#38bdf8', '#fde047', '#c084fc'],
          cheers: ['流星许愿★', '星座连线!', '极光好美!', '星梦奇遇♡', '星河共振!'],
          walkerCheers: ['🌠许愿成真♡', '🌌星座亮啦!', '🌙月光好美!', '✨极光盛典★'],
          stageAction: '🌌 召唤流星阵',
          bannerHint: '捕获划空流星连亮三星星座',
          stickCol: '#e879f9', stickCol2: '#fde047'
        };
      }
      return {
        cols: ['#ff6b9d', '#fde047', '#fb7185', '#ffd1dc'],
        cheers: ['大福真香!', '樱灯祈愿♡', '樱花好美♪', '热闹非凡★', '再来一份!'],
        walkerCheers: ['🍡大福真香♡', '🏮放樱灯啦!', '🌸樱花漫天♪', '🍓甜品绝赞!'],
        stageAction: '🍡 撒福大福雨',
        bannerHint: '点升空祈愿樱灯 & 屋台撒大福',
        stickCol: '#ff6b9d', stickCol2: '#fde047'
      };
    }

    function exciteWalkers(ox, oy, radius, distId, allJump) {
      var nowSec = performance.now() / 1000;
      var th = getFestTheme(distId);
      for (var wi = 0; wi < walkers.length; wi++) {
        var wk = walkers[wi];
        if (allJump || Math.hypot(wk.x - ox, wk.y - oy) <= radius) {
          wk.festJumpUntil = nowSec + (allJump ? 1.7 : 1.15);
          wk.festCheerTxt = th.walkerCheers[(wi + Math.floor(nowSec * 3)) % th.walkerCheers.length];
        }
      }
    }

    function triggerShopWave(ox, oy) {
      festShopWaveAt = performance.now() / 1000;
      festShopWaveOrigin = { x: ox, y: oy };
    }

    function spawnFestArc(x0, y0, x1, y1, icon, col, dur) {
      festArcs.push({
        x0: x0, y0: y0, x1: x1, y1: y1,
        icon: icon, col: col,
        start: performance.now() / 1000,
        dur: dur || 0.65,
        h: 48 + Math.random() * 44
      });
      if (festArcs.length > 24) festArcs.shift();
    }

    function drawStar4(c, x, y, r) {
      c.beginPath();
      c.moveTo(x, y - r * 1.45);
      c.lineTo(x + r * 0.30, y - r * 0.30);
      c.lineTo(x + r * 1.45, y);
      c.lineTo(x + r * 0.30, y + r * 0.30);
      c.lineTo(x, y + r * 1.45);
      c.lineTo(x - r * 0.30, y + r * 0.30);
      c.lineTo(x - r * 1.45, y);
      c.lineTo(x - r * 0.30, y - r * 0.30);
      c.closePath();
      c.fill();
    }

    function drawCrescent(c, x, y, r, rot) {
      c.save();
      c.translate(x, y);
      c.rotate(rot || 0);
      c.beginPath();
      c.arc(0, 0, r, 0.35, Math.PI * 2 - 0.35, false);
      c.arc(r * 0.36, 0, r * 0.78, Math.PI * 2 - 0.55, 0.55, true);
      c.closePath();
      c.fill();
      c.restore();
    }

    function spawnFirework(x, y, distId, big) {
      var th = getFestTheme(distId);
      var nowSec = performance.now() / 1000;
      festFireworks.push({
        x: x, y: y,
        cols: th.cols,
        start: nowSec,
        dur: big ? 1.45 : 1.12,
        count: big ? 20 : 14,
        maxR: big ? 82 : 56,
        seed: Math.random() * 10
      });
      if (festFireworks.length > 18) festFireworks.shift();
    }

    // 五大街区独属祭典互动生成（绝非换皮！樱花升空樱灯 / 秋叶OSU节奏应援圈 / 原宿3连爆气球束 / 星穹VIP镜头抓拍 / 银河划空流星星座）
    function spawnFestOrb(distId, nearStage) {
      if (festOrbs.length >= 4) return;
      var fp = getFestPropPos(distId);
      var slots = getSlots(distId);
      if (distId === 'akiba') {
        // ⚡ 秋叶：音游式收缩节奏应援环！外圈向中心黄金甜区收缩
        var ax = nearStage ? Math.max(105, Math.min(W - 105, fp.x + (Math.random() - 0.5) * 260)) : (115 + Math.random() * (W - 230));
        var ay = nearStage ? Math.max(195, Math.min(500, fp.y - 105 - Math.random() * 140)) : (205 + Math.random() * 270);
        festOrbs.push({
          kind: 'rhythm', dist: 'akiba', x: ax, y: ay,
          icon: Math.random() < 0.5 ? '🎵' : '⚡', label: '节奏打Call',
          col1: '#22d3ee', col2: '#f472b6',
          age: 0, maxTtl: 2.8, ttl: 2.8, r: 26, phase: Math.random() * 6
        });
      } else if (distId === 'harajuku') {
        // 🎀 原宿：3连结同色系马卡龙气球花束，戳破触发连环 pop-pop-pop 爆裂！
        var hCols = [['#f472b6', '#fbcfe8'], ['#c084fc', '#e9d5ff'], ['#34d399', '#a7f3d0'], ['#fbbf24', '#fef08a']];
        var hc = hCols[Math.floor(Math.random() * hCols.length)];
        var hx = nearStage ? Math.max(105, Math.min(W - 105, fp.x + (Math.random() - 0.5) * 240)) : (110 + Math.random() * (W - 220));
        festOrbs.push({
          kind: 'balloon_cluster', dist: 'harajuku',
          x: hx, y: 545 + Math.random() * 45, baseX: hx,
          vy: -(34 + Math.random() * 14),
          icon: '🎈', label: '马卡龙气球束',
          col1: hc[0], col2: hc[1],
          ttl: 8.0, maxTtl: 8.0, r: 30, phase: Math.random() * 6
        });
      } else if (distId === 'skyline') {
        // 👑 星穹：移动追踪店铺/行人的 VIP 星光取景镜头框，抓拍上头条！
        var targetSlot = slots[Math.floor(Math.random() * slots.length)];
        var sx2 = targetSlot ? (targetSlot.x + targetSlot.w / 2) : (150 + Math.random() * 440);
        var sy2 = targetSlot ? (targetSlot.y + targetSlot.h * 0.45) : (230 + Math.random() * 240);
        festOrbs.push({
          kind: 'spotlight', dist: 'skyline',
          x: sx2, y: sy2, tx: sx2, ty: sy2,
          icon: '📸', label: 'VIP星光抓拍',
          col1: '#fde047', col2: '#38bdf8',
          ttl: 6.5, maxTtl: 6.5, r: 32, phase: Math.random() * 6
        });
      } else if (distId === 'cosmos') {
        // 🌌 银河：沿极光弧线划过天际的祈愿流星，捕获即锚定星点并连亮黄金星座！
        var fromLeft = Math.random() < 0.5;
        var cx0 = fromLeft ? 72 : (W - 72);
        var cy0 = 185 + Math.random() * 145;
        festOrbs.push({
          kind: 'comet', dist: 'cosmos',
          x: cx0, y: cy0,
          vx: (fromLeft ? 1 : -1) * (58 + Math.random() * 22),
          vy: 14 + Math.random() * 12,
          trail: [],
          icon: '🌠', label: '祈愿流星',
          col1: '#fde047', col2: '#e879f9',
          ttl: 8.2, maxTtl: 8.2, r: 28, phase: Math.random() * 6
        });
      } else {
        // 🌸 樱花：自商铺与石道缓缓升空的和风祈愿樱花纸灯，点击引爆樱花旋风并抛洒大福投喂路人！
        var shPick = slots[Math.floor(Math.random() * slots.length)];
        var lx = nearStage ? Math.max(95, Math.min(W - 95, fp.x + (Math.random() - 0.5) * 220)) : (shPick ? shPick.x + shPick.w / 2 : (110 + Math.random() * 520));
        var ly = shPick ? (shPick.y + shPick.h * 0.65) : (480 + Math.random() * 80);
        festOrbs.push({
          kind: 'lantern', dist: 'sakura',
          x: lx, y: Math.min(585, Math.max(320, ly)), baseX: lx,
          vy: -(32 + Math.random() * 12),
          icon: '🏮', label: '祈愿樱灯',
          col1: '#ff5c8d', col2: '#fde047',
          ttl: 8.5, maxTtl: 8.5, r: 26, phase: Math.random() * 6
        });
      }
    }

    function triggerFestStart(distId) {
      var nowSec = performance.now() / 1000;
      festOrbs.length = 0;
      festFireworks.length = 0;
      festArcs.length = 0;
      festChainPops.length = 0;
      festConstellation.length = 0;
      festCrowdJumpUntil = nowSec + 1.8;
      festFlashUntil = nowSec + 0.55;
      festBannerPulseUntil = nowSec + 0.7;
      festCheerCombo = 0;
      triggerShopWave(W / 2, H / 2);
      exciteWalkers(W / 2, H / 2, 999, distId, true);
      spawnFirework(165, 165, distId, true);
      spawnFirework(370, 125, distId, true);
      spawnFirework(575, 175, distId, true);
      spawnFestOrb(distId, true);
      spawnFestOrb(distId, false);
      spawnFestOrb(distId, false);
    }

    // 每条街的舞台互动拥有截然不同的专属机制与带动全街连锁演出！
    function triggerFestCheer(distId, isEncore, combo) {
      var nowSec = performance.now() / 1000;
      var fp = getFestPropPos(distId);
      var th = getFestTheme(distId);
      var slots = getSlots(distId);
      festCrowdJumpUntil = nowSec + (isEncore ? 1.65 : 0.95);
      festBannerPulseUntil = nowSec + 0.45;
      if (combo) { festCheerCombo = combo; festComboUntil = nowSec + 4.8; }
      triggerShopFx('fest_prop', isEncore ? 'milestone' : 'tap');
      triggerShopWave(fp.x, fp.y);
      exciteWalkers(fp.x, fp.y, isEncore ? 999 : 260, distId, isEncore);

      shockwaves.push({
        x: fp.x, y: fp.y + 4, r0: 28, r1: isEncore ? 220 : 120,
        col: th.cols[0], start: nowSec, dur: isEncore ? 0.9 : 0.52, lw: isEncore ? 5 : 3
      });

      if (distId === 'sakura') {
        // 🌸 樱花屋台：向沿街店铺与逛街行人抛洒热乎乎的发光大福与团子雨！
        var tossCnt = isEncore ? 7 : 4;
        for (var ti = 0; ti < tossCnt; ti++) {
          var dst = (ti < walkers.length && ti % 2 === 0)
            ? walkers[(ti * 3 + Math.floor(nowSec)) % walkers.length]
            : slots[ti % slots.length];
          var tx = dst ? (dst.w ? dst.x + dst.w / 2 : dst.x) : (120 + ti * 90);
          var ty = dst ? (dst.h ? dst.y + dst.h * 0.5 : dst.y) : 340;
          spawnFestArc(fp.x, fp.y - 46, tx, ty, ti % 2 === 0 ? '🍡' : '🍓', ti % 2 === 0 ? '#ff6b9d' : '#fde047', 0.68 + ti * 0.05);
        }
        spawnFestOrb('sakura', true);
        if (isEncore) {
          spawnFestOrb('sakura', false);
          for (var sf = 0; sf < 4; sf++) spawnFirework(130 + sf * 160, 145 + (sf % 2) * 45, 'sakura', true);
        }
      } else if (distId === 'akiba') {
        // ⚡ 秋叶Live舞台：释放全街扩散电音声波圈，震动全部 7 家店铺屋顶频谱并召唤新节奏打Call圈！
        shockwaves.push({
          x: fp.x, y: fp.y - 20, r0: 36, r1: isEncore ? 420 : 280,
          col: '#22d3ee', start: nowSec, dur: 0.72, lw: 4.5
        });
        shockwaves.push({
          x: fp.x, y: fp.y - 20, r0: 24, r1: isEncore ? 360 : 220,
          col: '#f472b6', start: nowSec + 0.12, dur: 0.68, lw: 3.5
        });
        spawnFestOrb('akiba', true);
        if (isEncore) {
          spawnFestOrb('akiba', false);
          for (var af2 = 0; af2 < 5; af2++) spawnFirework(105 + af2 * 130, 130 + (af2 % 2) * 55, 'akiba', true);
        }
      } else if (distId === 'harajuku') {
        // 🎀 原宿花亭：放飞成串马卡龙气球花束 + 抛洒甜心糖果爱心弧线！
        for (var hi = 0; hi < (isEncore ? 6 : 3); hi++) {
          var hSl = slots[(hi + Math.floor(nowSec)) % slots.length];
          if (hSl) spawnFestArc(fp.x, fp.y - 52, hSl.x + hSl.w / 2, hSl.y + hSl.h * 0.4, hi % 2 === 0 ? '🎀' : '🍬', th.cols[hi % th.cols.length], 0.72);
        }
        spawnFestOrb('harajuku', true);
        if (isEncore) {
          spawnFestOrb('harajuku', false);
          for (var hf = 0; hf < 4; hf++) spawnFirework(130 + hf * 160, 140 + (hf % 2) * 50, 'harajuku', true);
        }
      } else if (distId === 'skyline') {
        // 👑 星穹星光礼台：喷射左右双道鎏金香槟喷泉 + 刷新 VIP 头条抓拍镜头！
        for (var si3 = 0; si3 < (isEncore ? 8 : 5); si3++) {
          var sDir = si3 % 2 === 0 ? -1 : 1;
          spawnFestArc(fp.x, fp.y - 56, fp.x + sDir * (75 + si3 * 28), fp.y - 10 + (Math.random() - 0.5) * 40, si3 % 2 === 0 ? '🥂' : '✨', '#fde047', 0.64);
        }
        spawnFestOrb('skyline', false);
        if (isEncore) {
          for (var kf = 0; kf < 5; kf++) spawnFirework(100 + kf * 135, 118 + (kf % 2) * 52, 'skyline', true);
        }
      } else {
        // 🌌 银河星梦圣坛：释放极光新月星波 + 召唤划空祈愿流星掠过天幕！
        shockwaves.push({
          x: fp.x, y: fp.y - 24, r0: 26, r1: isEncore ? 360 : 210,
          col: '#c084fc', start: nowSec, dur: 0.75, lw: 4
        });
        spawnFestOrb('cosmos', false);
        if (isEncore) {
          spawnFestOrb('cosmos', false);
          for (var cf = 0; cf < 5; cf++) spawnFirework(105 + cf * 132, 122 + (cf % 2) * 52, 'cosmos', true);
        }
      }

      if (isEncore) festFlashUntil = nowSec + 0.52;
      var pCnt = isEncore ? 24 : 12;
      for (var pi = 0; pi < pCnt; pi++) {
        var ang = (Math.PI * 2 * pi) / pCnt + Math.random() * 0.3;
        var sp = (isEncore ? 68 : 42) + Math.random() * (isEncore ? 82 : 45);
        bursts.push({
          x: fp.x + (Math.random() - 0.5) * 34, y: fp.y - 42 + (Math.random() - 0.5) * 24,
          vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - (isEncore ? 64 : 36),
          col: th.cols[pi % th.cols.length], star: true,
          sz: isEncore ? (5 + Math.random() * 2.5) : 3.8, life: isEncore ? 1.05 : 0.72, maxLife: isEncore ? 1.05 : 0.72
        });
      }
    }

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
      return { x: 248, y: 452 };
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
      // 1.3 仅当身处祭典所属街区时，优先命中飘浮互动祭典彩球 → 广场热舞应援舞台 → 顶部手绘祭典牌匾！
      if (SNow && SNow.activeFestival && SNow.activeFestival.endAt > Date.now()) {
        var D0 = w.TycoonData;
        var fd0 = D0 && D0.FESTIVALS ? D0.FESTIVALS.filter(function (x) { return x.id === SNow.activeFestival.id; })[0] : null;
        var fDist0 = SNow.activeFestival.district || (fd0 && fd0.district) || 'sakura';
        if (fDist0 === distId) {
          var hitScale = Math.max(0.35, cam.scale || (rect.width / Math.max(1, cam.viewW)));
          var orbHitR = Math.max(44, 34 / hitScale);
          var nowHSec = performance.now() / 1000;
          for (i = festOrbs.length - 1; i >= 0; i--) {
            var obH = festOrbs[i];
            if (Math.hypot(cx - obH.x, cy - obH.y) <= orbHitR) {
              festOrbs.splice(i, 1);
              var resHit = { type: 'fest_orb', kind: obH.kind, orb: obH, x: obH.x, y: obH.y, clientX: clientX, clientY: clientY };
              triggerShopWave(obH.x, obH.y);
              if (obH.kind === 'rhythm') {
                // 判定 OSU 收缩环时机（黄金甜区：ringRatio 0.78~1.34）
                var rProg = Math.min(1, (obH.age || 0) / 2.2);
                var ringScale = 2.2 - rProg * 1.45;
                var isPerf = ringScale >= 0.78 && ringScale <= 1.38;
                resHit.grade = isPerf ? 'perfect' : 'good';
                shockwaves.push({ x: obH.x, y: obH.y, r0: 18, r1: isPerf ? 190 : 110, col: isPerf ? '#fde047' : '#22d3ee', start: nowHSec, dur: 0.58, lw: isPerf ? 5 : 3 });
                if (isPerf) spawnFirework(obH.x, Math.max(100, obH.y - 25), 'akiba', true);
                else spawnBurst(obH.x, obH.y, '#22d3ee');
                exciteWalkers(obH.x, obH.y, isPerf ? 420 : 220, 'akiba', isPerf);
              } else if (obH.kind === 'balloon_cluster') {
                // 3 气球连环爆裂队列！
                resHit.chainCount = 3;
                spawnBurst(obH.x, obH.y - 10, obH.col1);
                festChainPops.push({ x: obH.x - 18, y: obH.y - 4, col: '#fde047', at: nowHSec + 0.09, dist: 'harajuku' });
                festChainPops.push({ x: obH.x + 18, y: obH.y - 8, col: '#5eead4', at: nowHSec + 0.19, dist: 'harajuku' });
                exciteWalkers(obH.x, obH.y, 320, 'harajuku', false);
              } else if (obH.kind === 'spotlight') {
                // VIP 头条快门闪光抓拍！
                festShutterUntil = nowHSec + 0.34;
                spawnBurst(obH.x, obH.y, '#fde047');
                spawnFestArc(obH.x, obH.y, obH.x - 56, obH.y + 24, '🥂', '#fde047', 0.62);
                spawnFestArc(obH.x, obH.y, obH.x + 56, obH.y + 24, '✨', '#38bdf8', 0.62);
                spawnFirework(obH.x, Math.max(95, obH.y - 42), 'skyline', false);
                exciteWalkers(obH.x, obH.y, 340, 'skyline', false);
              } else if (obH.kind === 'comet') {
                // 捕获流星 → 锚定黄金星座星点，满 3 星触发星座大共振！
                festConstellation.push({ x: obH.x, y: obH.y, at: nowHSec });
                spawnBurst(obH.x, obH.y, '#fde047');
                spawnBurst(obH.x, obH.y, '#e879f9');
                if (festConstellation.length >= 3) {
                  resHit.constellationDone = true;
                  festFlashUntil = nowHSec + 0.55;
                  var cSlots = getSlots('cosmos');
                  for (var cs = 0; cs < cSlots.length; cs++) {
                    spawnFestArc(obH.x, obH.y, cSlots[cs].x + cSlots[cs].w / 2, cSlots[cs].y + cSlots[cs].h * 0.4, '✨', cs % 2 === 0 ? '#fde047' : '#e879f9', 0.78);
                  }
                  for (var cf2 = 0; cf2 < 4; cf2++) spawnFirework(130 + cf2 * 165, 130 + (cf2 % 2) * 45, 'cosmos', true);
                  exciteWalkers(W / 2, H / 2, 999, 'cosmos', true);
                  setTimeout(function () { if (festConstellation.length >= 3) festConstellation.length = 0; }, 1400);
                } else {
                  resHit.starIdx = festConstellation.length;
                  exciteWalkers(obH.x, obH.y, 300, 'cosmos', false);
                }
              } else {
                // 樱花祈愿樱灯：爆开樱花旋风 + 投喂最近 2 位路人发光大福！
                spawnBurst(obH.x, obH.y, '#ff6b9d');
                spawnBurst(obH.x, obH.y, '#fde047');
                var nearW = walkers.slice().sort(function (a, b) { return Math.hypot(a.x - obH.x, a.y - obH.y) - Math.hypot(b.x - obH.x, b.y - obH.y); });
                for (var nw2 = 0; nw2 < 2 && nw2 < nearW.length; nw2++) {
                  spawnFestArc(obH.x, obH.y, nearW[nw2].x, nearW[nw2].y - 10, nw2 === 0 ? '🍡' : '🌸', '#ff6b9d', 0.58);
                }
                exciteWalkers(obH.x, obH.y, 280, 'sakura', false);
              }
              return resHit;
            }
          }
          var fp0 = getFestPropPos(distId);
          var stagePad = hitScale < 0.7 ? 20 : 0;
          if (Math.abs(cx - fp0.x) <= (98 + stagePad) && cy >= (fp0.y - 148 - stagePad) && cy <= (fp0.y + 52 + stagePad)) {
            return { type: 'fest_prop', x: fp0.x, y: fp0.y, clientX: clientX, clientY: clientY };
          }
          var bHitX = cam.bannerX || (W / 2);
          var bHitY = cam.bannerY || 120;
          var bHitHW = (cam.bannerW || 310) * 0.5;
          var bHitHH = bHitHW * (166 / 450);
          if (Math.abs(cx - bHitX) <= bHitHW && Math.abs(cy - bHitY) <= bHitHH) {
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

    function drawShopBuilding(sh, sst, r, catMap, nowSec, isNight, distUnlocked, festOn) {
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
      } else if (festOn && sst.owned) {
        // 祭典带动每家商铺随节拍微弹呼吸 + 应援爆发时全街店铺产生由近及远波浪齐跳！
        var wDelay = Math.hypot(cx - festShopWaveOrigin.x, (r.y + r.h * 0.5) - festShopWaveOrigin.y) * 0.00085;
        var wElapsed = nowSec - festShopWaveAt - wDelay;
        if (wElapsed > 0 && wElapsed < 0.55) {
          var ww = Math.sin((wElapsed / 0.55) * Math.PI * 2) * Math.pow(1 - wElapsed / 0.55, 1.2) * 0.11;
          sx = 1 - ww * 0.55; sy = 1 + ww * 0.9; liftY = Math.max(0, ww) * 14;
        } else {
          var fBeat = Math.sin(nowSec * (distId === 'akiba' ? 7.2 : 4.2) + r.idx * 0.9) * 0.018;
          sx = 1 - fBeat * 0.5; sy = 1 + fBeat;
        }
      }
      if (spRec && spRec.ok) {
        var graded = getTintedShop(arch, distId, spRec.img);
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        if (fx || (festOn && sst.owned)) {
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
          var fJumpW = (festOn && festCrowdJumpUntil > nowSec) ? Math.abs(Math.sin(nowSec * 18 + di + r.idx)) * 9 : 0;
          var bob = fJumpW ? -fJumpW : (Math.sin(nowSec * (festOn ? 7.5 : 3.8) + di + r.idx) * (festOn ? 3.5 : 2));
          var pxX = drawWfs.length === 1 ? (cx - 20) : (cx - 38 + di * 38);
          var iw = sRec.img.naturalWidth || sRec.img.width || 64;
          var ih = sRec.img.naturalHeight || sRec.img.height || 64;
          var boxH = 40, boxW = Math.round(boxH * iw / ih);
          if (boxW > 40) { boxW = 40; boxH = Math.round(boxW * ih / iw); }
          ctx.save();
          ctx.imageSmoothingEnabled = (iw > 96 || ih > 96);
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(sRec.img, pxX + (40 - boxW) / 2, r.y + r.h - boxH + bob, boxW, boxH);
          // 祭典期间：每家店的门口看板娘也一起举起本街应援道具起舞欢呼！
          if (festOn) {
            var thW = getFestTheme(distId);
            var hX = pxX + 34, hY = r.y + r.h - boxH * 0.45 + bob;
            ctx.translate(hX, hY);
            ctx.rotate(Math.sin(nowSec * 12 + di + r.idx) * 0.5 - 0.25);
            ctx.strokeStyle = di === 0 ? thW.stickCol : thW.stickCol2;
            ctx.lineWidth = 2.8; ctx.lineCap = 'round';
            ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(0, -10); ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.beginPath(); ctx.arc(0, -10, 2.2, 0, Math.PI * 2); ctx.fill();
          }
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

      // 祭典期间：五条街每家商铺拥有截然不同的专属屋檐祭典装扮！（樱花挂灯笼 / 秋叶跳动频谱 / 原宿彩旗气球 / 星穹迎宾探照灯 / 银河悬浮星环）
      if (festOn && sst.owned) {
        ctx.save();
        if (distId === 'sakura') {
          // 左右屋檐悬挂摇曳朱红和风灯笼
          for (var sln = 0; sln < 2; sln++) {
            var slx = sln === 0 ? (r.x + 16) : (r.x + r.w - 16);
            var sly = drawY + 34;
            var ssw = Math.sin(nowSec * 4 + r.idx + sln * 2) * 2.4;
            ctx.fillStyle = '#ff5c8d'; ctx.strokeStyle = '#fde047'; ctx.lineWidth = 1.2;
            ctx.beginPath(); ctx.ellipse(slx + ssw, sly, 5.5, 7.5, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          }
        } else if (distId === 'akiba') {
          // 屋顶跳动青粉电音均衡器光柱
          ctx.globalCompositeOperation = 'lighter';
          for (var aeq = 0; aeq < 5; aeq++) {
            var aex = cx - 22 + aeq * 11;
            var aeh = 5 + (0.5 + 0.5 * Math.sin(nowSec * 9.5 + aeq * 1.2 + r.idx)) * 12;
            ctx.fillStyle = aeq % 2 === 0 ? '#22d3ee' : '#f472b6';
            ctx.fillRect(aex - 2.2, drawY + 26 - aeh, 4.4, aeh);
          }
        } else if (distId === 'harajuku') {
          // 商铺门檐系着摇摆马卡龙气球 + 彩色小旗
          var hbx2 = r.x + 16 + Math.sin(nowSec * 3.5 + r.idx) * 3;
          var hby2 = drawY + 14 + Math.cos(nowSec * 3.2 + r.idx) * 2;
          ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1.1;
          ctx.beginPath(); ctx.moveTo(r.x + 16, drawY + 32); ctx.lineTo(hbx2, hby2 + 6); ctx.stroke();
          ctx.fillStyle = r.idx % 2 === 0 ? '#f472b6' : '#5eead4';
          ctx.beginPath(); ctx.ellipse(hbx2, hby2, 6, 7.5, 0, 0, Math.PI * 2); ctx.fill();
        } else if (distId === 'skyline') {
          // 摩天楼两侧向上投射暖金庆典微光柱
          ctx.globalCompositeOperation = 'lighter';
          var sks = ctx.createLinearGradient(cx, r.y + r.h, cx, drawY - 12);
          sks.addColorStop(0, 'rgba(253, 224, 71, 0.28)');
          sks.addColorStop(1, 'rgba(253, 224, 71, 0)');
          ctx.fillStyle = sks;
          ctx.beginPath(); ctx.moveTo(cx - 28, r.y + r.h); ctx.lineTo(cx - 52, drawY - 12); ctx.lineTo(cx + 52, drawY - 12); ctx.lineTo(cx + 28, r.y + r.h); ctx.closePath(); ctx.fill();
        } else if (distId === 'cosmos') {
          // 浮空商铺上方环绕紫金新月星光细环
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = 'rgba(232, 121, 249, 0.65)'; ctx.lineWidth = 1.4;
          ctx.beginPath(); ctx.ellipse(cx, drawY + 18, 30, 7, 0, 0, Math.PI * 2); ctx.stroke();
          var csa = nowSec * 2.5 + r.idx;
          ctx.fillStyle = '#fde047';
          drawStar4(ctx, cx + Math.cos(csa) * 30, drawY + 18 + Math.sin(csa) * 7, 3.0);
        }
        ctx.restore();
      }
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
      var thWlk = getFestTheme(distId);
      var fChats = thWlk.walkerCheers;
      for (var i = 0; i < walkers.length; i++) {
        var wlk = walkers[i];
        if (wlk.tier !== tier) continue;
        var happy = wlk.happyUntil > nowSec;
        var fJumping = festOn && wlk.festJumpUntil && wlk.festJumpUntil > nowSec;
        var hop = fJumping
          ? Math.abs(Math.sin(nowSec * 19 + i)) * 11.5
          : happy
            ? Math.abs(Math.sin(nowSec * 18)) * 7
            : Math.abs(Math.sin(wlk.phase)) * (festOn ? 4.5 : 2.8);
        // 脚底小影子（祭典期间附带本街主题色庆典脚底光环！）
        if (festOn) {
          ctx.fillStyle = fJumping ? (thWlk.cols[0] + '66') : (thWlk.cols[1] + '38');
          ctx.beginPath(); ctx.ellipse(wlk.x, wlk.y + 15, fJumping ? 18 : 14, 5.5, 0, 0, Math.PI * 2); ctx.fill();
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
          // 祭典期间：街道上所有原本走路的像素角色都手持本街专属道具一起狂欢！
          if (festOn && !wlk.isPet) {
            if (distId === 'akiba') {
              // 双手挥舞青/粉荧光打Call棒
              var sRot = Math.sin(nowSec * (fJumping ? 20 : 10) + i) * 0.55;
              ctx.save();
              ctx.translate(ww * 0.38, 18 - wh * 0.45);
              ctx.rotate(sRot - 0.3);
              ctx.strokeStyle = i % 2 === 0 ? '#22d3ee' : '#f472b6'; ctx.lineWidth = 3; ctx.lineCap = 'round';
              ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(0, -11); ctx.stroke();
              ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, -11, 2, 0, Math.PI * 2); ctx.fill();
              ctx.restore();
            } else if (distId === 'harajuku') {
              // 手牵飘浮马卡龙彩色气球
              var bSway = Math.sin(nowSec * 3.5 + i) * 4;
              ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1.1;
              ctx.beginPath(); ctx.moveTo(ww * 0.34, 18 - wh * 0.42); ctx.lineTo(ww * 0.34 + bSway, -wh * 0.55); ctx.stroke();
              ctx.fillStyle = thWlk.cols[i % thWlk.cols.length];
              ctx.beginPath(); ctx.ellipse(ww * 0.34 + bSway, -wh * 0.65, 6.2, 7.8, 0, 0, Math.PI * 2); ctx.fill();
              ctx.fillStyle = 'rgba(255,255,255,0.75)';
              ctx.beginPath(); ctx.arc(ww * 0.34 + bSway - 2, -wh * 0.65 - 2.5, 1.8, 0, Math.PI * 2); ctx.fill();
            } else if (distId === 'skyline') {
              // 手持鎏金 VIP 星光权杖
              ctx.save();
              ctx.translate(ww * 0.36, 18 - wh * 0.45);
              ctx.rotate(Math.sin(nowSec * 8 + i) * 0.35 - 0.25);
              ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2;
              ctx.beginPath(); ctx.moveTo(0, 3); ctx.lineTo(0, -9); ctx.stroke();
              ctx.fillStyle = '#fef08a'; drawStar4(ctx, 0, -11, 3.6);
              ctx.restore();
            } else if (distId === 'cosmos') {
              // 身侧环绕发光极光星灵球
              var cOrbA = nowSec * 3.5 + i;
              ctx.fillStyle = i % 2 === 0 ? '#fde047' : '#e879f9';
              drawStar4(ctx, ww * 0.45 + Math.cos(cOrbA) * 5, 18 - wh * 0.65 + Math.sin(cOrbA) * 4, 3.8);
            } else {
              // 樱花街：手提暖金朱红小花灯
              var lSway = Math.sin(nowSec * 5 + i) * 2.5;
              ctx.strokeStyle = '#78350f'; ctx.lineWidth = 1.4;
              ctx.beginPath(); ctx.moveTo(ww * 0.32, 18 - wh * 0.48); ctx.lineTo(ww * 0.48, 18 - wh * 0.62); ctx.stroke();
              ctx.fillStyle = i % 2 === 0 ? '#ff5c8d' : '#fde047';
              ctx.beginPath(); ctx.ellipse(ww * 0.48 + lSway * 0.3, 18 - wh * 0.48, 4.5, 5.8, 0, 0, Math.PI * 2); ctx.fill();
            }
          }
          ctx.restore();
        }
        if (wlk.wish) {
          var wb = wlk.wish;
          var pulse = 1 + Math.sin(nowSec * 8 + i) * 0.06;
          var by = wishTipY(wlk, getStateFn().currentDistrict) - hop;
          ctx.save();
          ctx.translate(wlk.x, by);
          ctx.scale(pulse, pulse);
          roundBox(ctx, -34, -14, 68, 25, 12.5, (festOn || wb.kind === 'vip') ? '#fef3c7' : '#ffffff', festOn ? '#f59e0b' : wb.col, festOn ? 2.6 : 2.4);
          var ratio = Math.max(0, Math.min(1, wb.ttl / wb.maxTtl));
          ctx.fillStyle = wb.col;
          ctx.fillRect(-24, 7, 48 * ratio, 2.5);
          ctx.fillStyle = '#2b2342';
          ctx.font = 'bold 11px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(wb.icon + wb.label, 0, 3);
          ctx.restore();
        } else if (fJumping && wlk.festCheerTxt) {
          var fcW = Math.max(56, wlk.festCheerTxt.length * 10 + 14);
          roundBox(ctx, wlk.x - fcW / 2, wlk.y - 38 - hop, fcW, 17, 8.5, 'rgba(255, 252, 240, 0.96)', thWlk.cols[0], 1.5);
          ctx.fillStyle = '#4c1d95';
          ctx.font = '900 9.5px ' + FONT_UI;
          ctx.textAlign = 'center';
          ctx.fillText(wlk.festCheerTxt, wlk.x, wlk.y - 26.5 - hop);
        } else if (happy) {
          roundBox(ctx, wlk.x - 24, wlk.y - 38 - hop, 48, 16, 8, '#fdf2f8', '#ec4899', 1.5);
          ctx.fillStyle = '#be185d';
          ctx.font = 'bold 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('大满足♡', wlk.x, wlk.y - 26 - hop);
        } else if (festOn && i % 3 === 0) {
          var fTxt = fChats[i % fChats.length];
          roundBox(ctx, wlk.x - 32, wlk.y - 35 - hop, 64, 16, 7, 'rgba(255, 251, 235, 0.94)', '#d97706', 1.2);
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

    // 街道实景主题祭典：全街沉浸氛围 + 围观打Call像素粉丝团 + 进度光环舞台 + 互动飘浮彩球 + 满场烟花 ENCORE！
    function drawFestivalScene(S, nowSec) {
      if (!S || !S.activeFestival || S.activeFestival.endAt <= Date.now()) return;
      var af = S.activeFestival;
      var D = w.TycoonData;
      var fd = D && D.FESTIVALS ? D.FESTIVALS.filter(function (x) { return x.id === af.id; })[0] : null;
      var festDist = af.district || (fd && fd.district) || 'sakura';
      // 严禁串街：切到别的街道绝不显示不属于该街道的祭典！
      if (S.currentDistrict !== festDist) return;
      var leftSec = Math.max(0, Math.ceil((af.endAt - Date.now()) / 1000));
      var goalNeed = (fd && fd.goalClicks) || 10;
      var hype = Math.max(0, Math.min(1, (af.clicks || 0) / goalNeed));
      var isEncore = !!af.goalDone || hype >= 1;
      var th = getFestTheme(festDist);
      var beat = 0.5 + 0.5 * Math.sin(nowSec * 7.2);

      ctx.save();
      // 1) 五大街区各自独立的全街沉浸庆典天幕与实景装扮（融合 lighter 叠光，告别单调！）
      if (festDist === 'akiba') {
        // ⚡ 秋叶霓虹街 · 同人狂欢展：电音Live场馆氛围 + 4道叠光舞台激光柱 + 前景22支齐舞荧光棒海洋！
        var ag = ctx.createRadialGradient(W / 2, H * 0.45, 70, W / 2, H * 0.45, W * 0.82);
        ag.addColorStop(0, 'rgba(34, 211, 238, 0.08)');
        ag.addColorStop(1, 'rgba(88, 28, 135, 0.30)');
        ctx.fillStyle = ag; ctx.fillRect(-cam.offX, -cam.offY, cam.viewW, cam.viewH);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (var li = 0; li < 4; li++) {
          var sx = li === 0 ? 55 : li === 1 ? 230 : li === 2 ? 510 : 685;
          var sAng = (li < 2 ? 0.36 : -0.36) + Math.sin(nowSec * (2.0 + hype * 0.8) + li * 1.5) * 0.30;
          ctx.save();
          ctx.translate(sx, H - 35); ctx.rotate(sAng);
          var sg = ctx.createLinearGradient(0, 0, 0, -580);
          sg.addColorStop(0, li % 2 === 0 ? 'rgba(34, 211, 238, 0.34)' : 'rgba(236, 72, 153, 0.34)');
          sg.addColorStop(0.65, li % 2 === 0 ? 'rgba(56, 189, 248, 0.10)' : 'rgba(168, 85, 247, 0.10)');
          sg.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = sg;
          ctx.beginPath(); ctx.moveTo(-10, 0); ctx.lineTo(-74, -580); ctx.lineTo(74, -580); ctx.lineTo(10, 0); ctx.closePath(); ctx.fill();
          ctx.restore();
        }
        // 前景荧光应援棒海洋（随节拍左右整齐挥舞！）
        for (var gw = 0; gw < 22; gw++) {
          var gwx = 22 + gw * 33;
          var gwy = H - 24 + Math.sin(nowSec * 7 + gw * 0.6) * 5;
          var gRot = Math.sin(nowSec * 7.2 + (gw % 2) * 0.4) * 0.35;
          var gCol = gw % 3 === 0 ? '#22d3ee' : gw % 3 === 1 ? '#f472b6' : '#fde047';
          ctx.save();
          ctx.translate(gwx, gwy); ctx.rotate(gRot);
          var gGlow = ctx.createRadialGradient(0, -14, 1, 0, -14, 14);
          gGlow.addColorStop(0, gCol); gGlow.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = gGlow; ctx.globalAlpha = 0.55 + beat * 0.25;
          ctx.beginPath(); ctx.arc(0, -14, 14, 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = 0.95; ctx.fillStyle = '#ffffff';
          ctx.fillRect(-2, -22, 4, 16);
          ctx.restore();
        }
        ctx.restore();
      } else if (festDist === 'harajuku') {
        // 🎀 原宿潮玩大道 · 洛丽塔游园嘉年华：梦幻粉紫糖果光 + 双层马卡龙三角彩旗串 + 升空彩色气球簇
        var hg = ctx.createRadialGradient(W / 2, H * 0.45, 70, W / 2, H * 0.45, W * 0.80);
        hg.addColorStop(0, 'rgba(251, 207, 232, 0.16)');
        hg.addColorStop(1, 'rgba(192, 132, 252, 0.24)');
        ctx.fillStyle = hg; ctx.fillRect(-cam.offX, -cam.offY, cam.viewW, cam.viewH);
        // 左右屋檐弧形马卡龙彩旗串
        var flagCols = ['#f472b6', '#fde047', '#5eead4', '#c084fc', '#7dd3fc'];
        for (var hs = 0; hs < 2; hs++) {
          var hxA = hs === 0 ? -10 : W - 260, hxB = hs === 0 ? 260 : W + 10;
          ctx.strokeStyle = 'rgba(255,255,255,0.88)'; ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.moveTo(hxA, 128); ctx.quadraticCurveTo((hxA + hxB) / 2, 172, hxB, 128); ctx.stroke();
          for (var fj = 1; fj <= 8; fj++) {
            var ft = fj / 9;
            var flx = hxA + (hxB - hxA) * ft;
            var fly = 128 + 4 * ft * (1 - ft) * 44;
            var fsw = Math.sin(nowSec * 3.8 + fj + hs) * 2;
            ctx.fillStyle = flagCols[(fj + hs) % flagCols.length];
            ctx.beginPath();
            ctx.moveTo(flx - 7, fly); ctx.lineTo(flx + 7, fly); ctx.lineTo(flx + fsw, fly + 15);
            ctx.closePath(); ctx.fill();
          }
        }
        var bCols = ['#f472b6', '#c084fc', '#5eead4', '#fde047', '#7dd3fc'];
        for (var bi = 0; bi < 12; bi++) {
          var bph = (nowSec * 0.16 + bi * 0.09) % 1;
          var bx = 42 + bi * 60 + Math.sin(nowSec * 1.8 + bi) * 18;
          var by = 620 - bph * 490;
          ctx.save();
          ctx.globalAlpha = Math.sin(bph * Math.PI) * 0.88;
          ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(bx, by + 11); ctx.quadraticCurveTo(bx + Math.sin(nowSec * 3 + bi) * 5, by + 20, bx, by + 29); ctx.stroke();
          ctx.fillStyle = bCols[bi % bCols.length];
          ctx.beginPath(); ctx.ellipse(bx, by, 9.5, 12, 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.72)';
          ctx.beginPath(); ctx.ellipse(bx - 3, by - 4.5, 2.5, 3.6, -0.4, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        }
      } else if (festDist === 'skyline') {
        // 👑 星穹中央CBD · 云端高定科技峰会：鎏金庆典探照光束 + 浮空香槟金光斑 + 皇家高空礼花
        var cg = ctx.createLinearGradient(0, -cam.offY, 0, cam.viewH - cam.offY);
        cg.addColorStop(0, 'rgba(30, 18, 72, 0.24)');
        cg.addColorStop(0.5, 'rgba(251, 191, 36, 0.06)');
        cg.addColorStop(1, 'rgba(24, 22, 62, 0.22)');
        ctx.fillStyle = cg; ctx.fillRect(-cam.offX, -cam.offY, cam.viewW, cam.viewH);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (var sl = 0; sl < 4; sl++) {
          var slx = sl === 0 ? 85 : sl === 1 ? 260 : sl === 2 ? 480 : 655;
          var slAng = (sl < 2 ? 0.30 : -0.30) + Math.sin(nowSec * 1.3 + sl * 1.7) * 0.22;
          ctx.save();
          ctx.translate(slx, H - 110); ctx.rotate(slAng);
          var slg = ctx.createLinearGradient(0, 0, 0, -560);
          slg.addColorStop(0, sl % 2 === 0 ? 'rgba(253, 224, 71, 0.24)' : 'rgba(125, 211, 252, 0.22)');
          slg.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = slg;
          ctx.beginPath(); ctx.moveTo(-8, 0); ctx.lineTo(-56, -560); ctx.lineTo(56, -560); ctx.lineTo(8, 0); ctx.closePath(); ctx.fill();
          ctx.restore();
        }
        for (var bk = 0; bk < 16; bk++) {
          var bkx = (bk * 53 + Math.sin(nowSec * 0.9 + bk) * 20) % W;
          var bky = 180 + ((bk * 47 + nowSec * 16) % 410);
          var bkr = 4 + (bk % 3) * 2.4;
          var bkg = ctx.createRadialGradient(bkx, bky, 0.5, bkx, bky, bkr * 2.2);
          bkg.addColorStop(0, bk % 2 === 0 ? 'rgba(254, 240, 138, 0.52)' : 'rgba(125, 211, 252, 0.48)');
          bkg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = bkg;
          ctx.beginPath(); ctx.arc(bkx, bky, bkr * 2.2, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      } else if (festDist === 'cosmos') {
        // 🌌 银河幻梦回廊 · 银河极光星梦大典：三层叠光流动丝绸极光幕 + 祈愿升空星灯 + 流星雨
        var cmg = ctx.createLinearGradient(0, -cam.offY, W, cam.viewH - cam.offY);
        cmg.addColorStop(0, 'rgba(68, 22, 118, 0.22)');
        cmg.addColorStop(0.45, 'rgba(34, 211, 238, 0.12)');
        cmg.addColorStop(1, 'rgba(147, 51, 234, 0.18)');
        ctx.fillStyle = cmg; ctx.fillRect(-cam.offX, -cam.offY, cam.viewW, cam.viewH);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (var ai = 0; ai < 3; ai++) {
          ctx.globalAlpha = 0.24 + 0.12 * Math.sin(nowSec * 1.4 + ai * 2.1);
          var ag2 = ctx.createLinearGradient(0, 90 + ai * 44, W, 195 + ai * 44);
          ag2.addColorStop(0, 'rgba(56, 189, 248, 0)');
          ag2.addColorStop(0.32, ai === 1 ? 'rgba(232, 121, 249, 0.72)' : 'rgba(56, 189, 248, 0.70)');
          ag2.addColorStop(0.68, 'rgba(253, 224, 71, 0.58)');
          ag2.addColorStop(1, 'rgba(192, 132, 252, 0)');
          ctx.strokeStyle = ag2;
          ctx.lineWidth = 28 - ai * 5;
          ctx.beginPath();
          ctx.moveTo(-20, 125 + ai * 38);
          ctx.bezierCurveTo(W * 0.3, 72 + Math.sin(nowSec * 1.1 + ai) * 32, W * 0.7, 205 + Math.cos(nowSec * 0.9 + ai) * 30, W + 20, 118 + ai * 36);
          ctx.stroke();
        }
        ctx.restore();
      } else {
        // 🌸 樱花通学街 · 春日樱花甜品美食祭：暖金樱霞滤镜 + 双层发光朱金和风提灯串 + 升空花灯与彩纸雨
        var sg2 = ctx.createRadialGradient(W / 2, H * 0.38, 60, W / 2, H * 0.38, W * 0.80);
        sg2.addColorStop(0, 'rgba(254, 240, 138, 0.15)');
        sg2.addColorStop(1, 'rgba(244, 114, 182, 0.22)');
        ctx.fillStyle = sg2; ctx.fillRect(-cam.offX, -cam.offY, cam.viewW, cam.viewH);
        for (var side = 0; side < 2; side++) {
          var xA = side === 0 ? -6 : W - 255, xB = side === 0 ? 255 : W + 6;
          ctx.strokeStyle = 'rgba(253, 224, 71, 0.90)'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(xA, 136); ctx.quadraticCurveTo((xA + xB) / 2, 176, xB, 136); ctx.stroke();
          for (var lj = 1; lj <= 5; lj++) {
            var lt = lj / 6;
            var lx = xA + (xB - xA) * lt;
            var ly = 136 + 4 * lt * (1 - lt) * 40;
            var lsw = Math.sin(nowSec * 3.4 + lj + side * 2) * 2.8;
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            var lhg = ctx.createRadialGradient(lx + lsw, ly + 11, 2, lx + lsw, ly + 11, 18);
            lhg.addColorStop(0, lj % 2 === 0 ? 'rgba(254, 240, 138, 0.55)' : 'rgba(255, 107, 157, 0.50)');
            lhg.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = lhg;
            ctx.beginPath(); ctx.arc(lx + lsw, ly + 11, 18, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
            ctx.fillStyle = lj % 2 === 0 ? '#fde047' : '#ff5c8d';
            ctx.strokeStyle = '#9f1239'; ctx.lineWidth = 1.2;
            ctx.beginPath(); ctx.ellipse(lx + lsw, ly + 11, 7.5, 10, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            ctx.fillStyle = '#fef9c3';
            ctx.fillRect(lx + lsw - 4, ly + 1, 8, 2.2);
          }
        }
        var confCols = ['#ff6b9d', '#fde047', '#34d399', '#38bdf8', '#c084fc'];
        for (var ci = 0; ci < 24; ci++) {
          var cph = (nowSec * 0.28 + ci * 0.15) % 1;
          var cx0 = (ci * 39 + Math.sin(nowSec * 2 + ci) * 26 + W) % W;
          var cy0 = 125 + cph * 510;
          ctx.save();
          ctx.translate(cx0, cy0); ctx.rotate(nowSec * 3.8 + ci);
          ctx.fillStyle = confCols[ci % confCols.length]; ctx.globalAlpha = 0.86;
          ctx.fillRect(-3.8, -2, 7.6, 4);
          ctx.restore();
        }
      }

      // 2) 热闹广场祭典互动中心：热力光环底座 + 舞台追光灯 + 围观打Call像素粉丝团 + 手绘台子 + 动态连击胶囊！
      var fp = getFestPropPos(festDist);
      var fpRec = getImg('assets/tycoon/fest_prop_' + festDist + '.png');
      var fpMeta = festDist === 'akiba'
        ? { tag: '🎤 露天Live', col: '#0284c7', ring: '#22d3ee', ring2: '#f472b6' }
        : festDist === 'harajuku'
          ? { tag: '🎀 游园花亭', col: '#c15068', ring: '#f472b6', ring2: '#c084fc' }
          : festDist === 'skyline'
            ? { tag: '🏆 星光礼台', col: '#b45309', ring: '#fde047', ring2: '#38bdf8' }
            : festDist === 'cosmos'
              ? { tag: '🌌 星梦圣坛', col: '#9333ea', ring: '#c084fc', ring2: '#38bdf8' }
              : { tag: '🍡 祭典屋台', col: '#c15068', ring: '#fbbf24', ring2: '#ff6b9d' };

      // 2.1 舞台背后双交叉追光灯（随热度与 ENCORE 愈加璀璨！）
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      var beamIntensity = 0.16 + hype * 0.16 + (isEncore ? 0.12 : 0) + (festCrowdJumpUntil > nowSec ? 0.14 : 0);
      for (var sbi = 0; sbi < 2; sbi++) {
        var sbAng = (sbi === 0 ? -0.34 : 0.34) + Math.sin(nowSec * 2.8 + sbi * 2.2) * 0.16;
        ctx.save();
        ctx.translate(fp.x + (sbi === 0 ? -42 : 42), fp.y + 4);
        ctx.rotate(sbAng);
        var sbg = ctx.createLinearGradient(0, 0, 0, -195);
        sbg.addColorStop(0, (sbi === 0 ? fpMeta.ring : fpMeta.ring2));
        sbg.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.globalAlpha = beamIntensity;
        ctx.fillStyle = sbg;
        ctx.beginPath(); ctx.moveTo(-8, 0); ctx.lineTo(-42, -195); ctx.lineTo(42, -195); ctx.lineTo(8, 0); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
      // 柔和地面叠光舞台圈
      var fpg = ctx.createRadialGradient(fp.x, fp.y + 4, 8, fp.x, fp.y + 4, 86 + hype * 18);
      fpg.addColorStop(0, fpMeta.ring + 'aa');
      fpg.addColorStop(0.55, fpMeta.ring2 + '38');
      fpg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalAlpha = 0.85 + beat * 0.15;
      ctx.fillStyle = fpg;
      ctx.beginPath(); ctx.ellipse(fp.x, fp.y + 4, 86 + hype * 18, 29 + hype * 6, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();

      // 地面实时热度进度光环（0% → 100% 沿台底平滑点亮，满场变幻金光！）
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(fp.x, fp.y + 6, 72, 24, 0, 0, Math.PI * 2); ctx.stroke();
      if (hype > 0 || isEncore) {
        var arcEnd = -Math.PI / 2 + Math.PI * 2 * (isEncore ? 1 : hype);
        ctx.strokeStyle = isEncore ? '#fde047' : fpMeta.ring;
        ctx.lineWidth = isEncore ? 4.2 : 3.4;
        ctx.shadowColor = isEncore ? '#f59e0b' : fpMeta.ring;
        ctx.shadowBlur = 10;
        ctx.beginPath(); ctx.ellipse(fp.x, fp.y + 6, 72, 24, 0, -Math.PI / 2, arcEnd); ctx.stroke();
      }
      ctx.restore();

      // 围观打Call粉丝团（后排 2 名 + 前侧半圆 3 名，随鼓点齐跳挥舞应援棒！）
      var crowdJumping = festCrowdJumpUntil > nowSec;
      var crowdCfg = [
        { dx: -68, dy: -8,  dir: 1,  spIdx: 0, back: true },
        { dx: 68,  dy: -8,  dir: -1, spIdx: 1, back: true },
        { dx: -76, dy: 20,  dir: 1,  spIdx: 2, back: false },
        { dx: 0,   dy: 28,  dir: 1,  spIdx: 3, back: false },
        { dx: 76,  dy: 20,  dir: -1, spIdx: 4, back: false }
      ];
      function drawCrowdMember(cm, idxC) {
        var cxC = fp.x + cm.dx, cyC = fp.y + cm.dy;
        var jumpH = crowdJumping
          ? Math.abs(Math.sin(nowSec * 20 + idxC * 0.9)) * 13
          : Math.abs(Math.sin(nowSec * 6.5 + idxC * 1.4)) * (3.5 + hype * 3);
        ctx.fillStyle = 'rgba(30, 18, 48, 0.26)';
        ctx.beginPath(); ctx.ellipse(cxC, cyC + 10, 11, 4, 0, 0, Math.PI * 2); ctx.fill();
        var spName = WALKER_SPRITES[(idxC * 2 + (festDist.charCodeAt(0) % 5)) % WALKER_SPRITES.length];
        var cRec = getImg(pxUrl(spName));
        if (cRec && cRec.ok) {
          var ciw = cRec.img.naturalWidth || 64, cih = cRec.img.naturalHeight || 64;
          var ch2 = 34, cw2 = Math.round(ch2 * ciw / cih);
          if (cw2 > 34) { cw2 = 34; ch2 = Math.round(cw2 * cih / ciw); }
          ctx.save();
          ctx.imageSmoothingEnabled = (ciw > 96 || cih > 96);
          ctx.translate(cxC, cyC - jumpH);
          if (cm.dir < 0) ctx.scale(-1, 1);
          ctx.drawImage(cRec.img, -cw2 / 2, 12 - ch2, cw2, ch2);
          // 挥舞的主题发光应援棒
          var wAng = Math.sin(nowSec * (crowdJumping ? 22 : 9) + idxC) * 0.55 - 0.35;
          ctx.translate(cw2 * 0.38, 12 - ch2 * 0.45);
          ctx.rotate(wAng);
          ctx.strokeStyle = idxC % 2 === 0 ? th.stickCol : th.stickCol2;
          ctx.lineWidth = 3;
          ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(0, -11); ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.arc(0, -11, 2.2, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        }
        // 点击舞台瞬间粉丝头顶齐声应援小气泡！
        if (crowdJumping && idxC % 2 === 0) {
          var chTxt = th.cheers[(idxC + Math.floor(nowSec * 2)) % th.cheers.length];
          roundBox(ctx, cxC - 26, cyC - 34 - jumpH, 52, 15, 7, 'rgba(255,252,245,0.95)', th.cols[idxC % th.cols.length], 1.2);
          ctx.fillStyle = '#3b1d5a';
          ctx.font = '800 9px ' + FONT_UI; ctx.textAlign = 'center';
          ctx.fillText(chTxt, cxC, cyC - 23.5 - jumpH);
        }
      }
      for (var cbi = 0; cbi < crowdCfg.length; cbi++) if (crowdCfg[cbi].back) drawCrowdMember(crowdCfg[cbi], cbi);

      // 2.2 祭典主题手绘互动台子本体
      ctx.save();
      var fScaleX = 1, fScaleY = 1;
      var fFx = shopFx['fest_prop'];
      if (fFx) {
        var fe = nowSec - fFx.start;
        if (fe < 0.48) {
          var fWave = Math.sin(fe * Math.PI * 5) * Math.exp(-fe * 4.6) * (fFx.big ? 0.20 : 0.14);
          fScaleX = 1 + fWave;
          fScaleY = 1 - fWave;
        }
      }
      var fpW = 136, fpH = 132;
      if (fpRec && fpRec.ok) {
        var fiw = fpRec.img.naturalWidth || 340, fih = fpRec.img.naturalHeight || 330;
        fpW = 138; fpH = Math.round(fpW * fih / fiw);
        if (fpH > 136) { fpH = 136; fpW = Math.round(fpH * fiw / fih); }
        ctx.fillStyle = 'rgba(30, 18, 48, 0.30)';
        ctx.beginPath(); ctx.ellipse(fp.x, fp.y + 7, fpW * 0.44, 14, 0, 0, Math.PI * 2); ctx.fill();
        ctx.translate(fp.x, fp.y + 8);
        ctx.scale(fScaleX, fScaleY);
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(fpRec.img, -fpW / 2, -fpH, fpW, fpH);
      }
      ctx.restore();

      // 前排应援粉丝
      for (var cfi = 0; cfi < crowdCfg.length; cfi++) if (!crowdCfg[cfi].back) drawCrowdMember(crowdCfg[cfi], cfi);

      // 热度达 50%+ 或 ENCORE 时，舞台周围持续旋转上升主题光粒/音符
      if (hype >= 0.45 || isEncore) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        var stOrbCnt = isEncore ? 8 : 5;
        for (var soi = 0; soi < stOrbCnt; soi++) {
          var sph = (nowSec * 0.65 + soi / stOrbCnt) % 1;
          var sang = nowSec * 2.2 + soi * ((Math.PI * 2) / stOrbCnt);
          var sxo = fp.x + Math.cos(sang) * (54 + sph * 16);
          var syo = fp.y - 10 - sph * (fpH + 22);
          ctx.globalAlpha = Math.sin(sph * Math.PI) * 0.92;
          ctx.fillStyle = th.cols[soi % th.cols.length];
          drawStar4(ctx, sxo, syo, isEncore ? 4.4 : 3.2);
        }
        ctx.restore();
      }

      // 动态互动热力胶囊（显示本街独属舞台互动名称 + 进度/连击！）
      var fTagY = fp.y - fpH - 22 + Math.sin(nowSec * 3.8) * 2.2;
      var activeCombo = (festComboUntil > nowSec && festCheerCombo > 1) ? festCheerCombo : 0;
      var fTagTxt = isEncore
        ? ('🌟 ENCORE · ' + th.stageAction + (activeCombo ? (' ×' + activeCombo) : '!'))
        : activeCombo
          ? ('🔥 ' + th.stageAction + ' · 连击×' + activeCombo)
          : (th.stageAction + ' · ' + (af.clicks || 0) + '/' + goalNeed);
      var fTagW = Math.max(152, fTagTxt.length * 10.5 + 18);
      ctx.save();
      ctx.shadowColor = isEncore ? 'rgba(245, 158, 11, 0.45)' : 'rgba(43, 35, 66, 0.24)';
      ctx.shadowBlur = 9; ctx.shadowOffsetY = 2;
      roundBox(ctx, fp.x - fTagW / 2, fTagY, fTagW, 24, 12,
        isEncore ? 'rgba(46, 16, 101, 0.94)' : 'rgba(255, 252, 248, 0.96)',
        isEncore ? '#fde047' : fpMeta.col, isEncore ? 1.8 : 1.5);
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = isEncore ? '#fef08a' : '#3b294c';
      ctx.font = '900 10.5px ' + FONT_UI; ctx.textAlign = 'center';
      ctx.fillText(fTagTxt, fp.x, fTagY + 15.5);
      ctx.restore();

      // 2.8) 银河回廊专属：已捕获流星锚定的黄金星座连线！
      if (festDist === 'cosmos' && festConstellation.length > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        if (festConstellation.length >= 2) {
          ctx.strokeStyle = 'rgba(253, 224, 71, 0.90)';
          ctx.lineWidth = 2.6;
          ctx.shadowColor = '#c084fc'; ctx.shadowBlur = 10;
          ctx.beginPath();
          for (var cni = 0; cni < festConstellation.length; cni++) {
            if (cni === 0) ctx.moveTo(festConstellation[cni].x, festConstellation[cni].y);
            else ctx.lineTo(festConstellation[cni].x, festConstellation[cni].y);
          }
          if (festConstellation.length >= 3) ctx.closePath();
          ctx.stroke();
        }
        for (var cnj = 0; cnj < festConstellation.length; cnj++) {
          var cn = festConstellation[cnj];
          var cnG = ctx.createRadialGradient(cn.x, cn.y, 1, cn.x, cn.y, 18);
          cnG.addColorStop(0, '#ffffff'); cnG.addColorStop(0.4, '#fde047'); cnG.addColorStop(1, 'rgba(192,132,252,0)');
          ctx.fillStyle = cnG;
          ctx.beginPath(); ctx.arc(cn.x, cn.y, 18, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#ffffff';
          drawStar4(ctx, cn.x, cn.y, 7.5 + Math.sin(nowSec * 6 + cnj) * 1.4);
        }
        ctx.restore();
      }

      // 3) 五大街区完全独立的专属互动实景元素渲染（告别换皮彩球！）
      var orbViewMult = Math.min(1.42, Math.max(1.0, 0.72 / Math.max(0.38, cam.scale || 1)));
      for (var oi = 0; oi < festOrbs.length; oi++) {
        var ob = festOrbs[oi];
        var fadeO = Math.min(1, ob.ttl / 0.8) * Math.min(1, (ob.maxTtl - ob.ttl) / 0.25);
        ctx.save();
        ctx.globalAlpha = fadeO;

        if (ob.kind === 'rhythm') {
          // ⚡ 秋叶独属：音游式收缩节奏打Call环！（外圈收缩进中心黄金甜区时点按触发 PERFECT！）
          var rProgD = Math.min(1, (ob.age || 0) / 2.2);
          var ringR = (2.2 - rProgD * 1.45) * 24 * orbViewMult;
          var coreR = 22 * orbViewMult;
          var inSweet = ringR >= coreR * 0.78 && ringR <= coreR * 1.38;
          ctx.translate(ob.x, ob.y);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          var rg0 = ctx.createRadialGradient(0, 0, 4, 0, 0, coreR * 1.6);
          rg0.addColorStop(0, inSweet ? 'rgba(253,224,71,0.85)' : 'rgba(34,211,238,0.55)');
          rg0.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = rg0; ctx.beginPath(); ctx.arc(0, 0, coreR * 1.6, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
          // 收缩判定外圈
          ctx.strokeStyle = inSweet ? '#fde047' : '#f472b6';
          ctx.lineWidth = inSweet ? 4.2 : 2.8;
          ctx.beginPath(); ctx.arc(0, 0, Math.max(coreR * 0.65, ringR), 0, Math.PI * 2); ctx.stroke();
          // 中心音游目标圈
          ctx.fillStyle = inSweet ? 'rgba(254, 240, 138, 0.94)' : 'rgba(15, 23, 56, 0.90)';
          ctx.strokeStyle = inSweet ? '#f59e0b' : '#22d3ee';
          ctx.lineWidth = 2.8;
          ctx.beginPath(); ctx.arc(0, 0, coreR, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.font = Math.round(17 * orbViewMult) + 'px sans-serif';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(ob.icon, 0, 1);
          ctx.textBaseline = 'alphabetic';
          roundBox(ctx, -28 * orbViewMult, coreR * 0.75, 56 * orbViewMult, 14 * orbViewMult, 7 * orbViewMult, inSweet ? '#f59e0b' : '#0284c7', '#ffffff', 1.2);
          ctx.fillStyle = '#ffffff'; ctx.font = '900 ' + (8.5 * orbViewMult).toFixed(1) + 'px ' + FONT_UI;
          ctx.fillText(inSweet ? '★PERFECT!' : '节奏拍点', 0, coreR * 0.75 + 10.5 * orbViewMult);
        } else if (ob.kind === 'balloon_cluster') {
          // 🎀 原宿独属：3 颗系着丝带的马卡龙气球花束（一点触发 3 连爆！）
          ctx.translate(ob.x, ob.y);
          ctx.scale(orbViewMult, orbViewMult);
          var bOffs = [{ dx: -13, dy: 2, c: ob.col1 }, { dx: 13, dy: 4, c: '#5eead4' }, { dx: 0, dy: -11, c: '#fde047' }];
          ctx.strokeStyle = 'rgba(255,255,255,0.88)'; ctx.lineWidth = 1.3;
          for (var bsi = 0; bsi < 3; bsi++) {
            ctx.beginPath(); ctx.moveTo(bOffs[bsi].dx, bOffs[bsi].dy + 11); ctx.quadraticCurveTo(bOffs[bsi].dx * 0.4, 20, 0, 28); ctx.stroke();
          }
          for (var bbi = 0; bbi < 3; bbi++) {
            var bb = bOffs[bbi];
            ctx.fillStyle = bb.c; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.6;
            ctx.beginPath(); ctx.ellipse(bb.dx, bb.dy, 11, 13.5, (bbi - 1) * 0.14, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            ctx.fillStyle = 'rgba(255,255,255,0.75)';
            ctx.beginPath(); ctx.ellipse(bb.dx - 3.5, bb.dy - 4.5, 2.5, 3.8, -0.35, 0, Math.PI * 2); ctx.fill();
          }
          roundBox(ctx, -26, 15, 52, 14, 7, '#ec4899', '#ffffff', 1.2);
          ctx.fillStyle = '#ffffff'; ctx.font = '900 8.5px ' + FONT_UI; ctx.textAlign = 'center';
          ctx.fillText('🎈3连爆!', 0, 25);
        } else if (ob.kind === 'spotlight') {
          // 👑 星穹独属：黄金 VIP 星光杂志取景框镜头（[ 📸 ] 四角呼吸锁定！）
          ctx.translate(ob.x, ob.y);
          ctx.scale(orbViewMult, orbViewMult);
          var spBox = 24 + Math.sin(nowSec * 8 + ob.phase) * 2.5;
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          var spg = ctx.createRadialGradient(0, 0, 4, 0, 0, spBox * 1.45);
          spg.addColorStop(0, 'rgba(254, 240, 138, 0.55)'); spg.addColorStop(1, 'rgba(56, 189, 248, 0)');
          ctx.fillStyle = spg; ctx.beginPath(); ctx.arc(0, 0, spBox * 1.45, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
          ctx.strokeStyle = '#fde047'; ctx.lineWidth = 3; ctx.lineCap = 'round';
          var brk = 9;
          var corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
          for (var cci = 0; cci < 4; cci++) {
            var sxC = corners[cci][0] * spBox, syC = corners[cci][1] * spBox;
            ctx.beginPath();
            ctx.moveTo(sxC - corners[cci][0] * brk, syC); ctx.lineTo(sxC, syC); ctx.lineTo(sxC, syC - corners[cci][1] * brk);
            ctx.stroke();
          }
          ctx.font = '18px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('📸', 0, 0);
          ctx.textBaseline = 'alphabetic';
          roundBox(ctx, -28, spBox + 2, 56, 14, 7, '#b45309', '#fde047', 1.2);
          ctx.fillStyle = '#fef08a'; ctx.font = '900 8.5px ' + FONT_UI;
          ctx.fillText('VIP抓拍!', 0, spBox + 12);
        } else if (ob.kind === 'comet') {
          // 🌌 银河独属：拖着绚丽极光彗尾划空飞行的祈愿流星！
          if (ob.trail && ob.trail.length > 1) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            for (var ti2 = 1; ti2 < ob.trail.length; ti2++) {
              var trP = ti2 / ob.trail.length;
              ctx.strokeStyle = ti2 % 2 === 0 ? 'rgba(253, 224, 71, ' + (trP * 0.85).toFixed(2) + ')' : 'rgba(232, 121, 249, ' + (trP * 0.80).toFixed(2) + ')';
              ctx.lineWidth = (2 + trP * 6) * orbViewMult;
              ctx.lineCap = 'round';
              ctx.beginPath(); ctx.moveTo(ob.trail[ti2 - 1].x, ob.trail[ti2 - 1].y); ctx.lineTo(ob.trail[ti2].x, ob.trail[ti2].y); ctx.stroke();
            }
            ctx.restore();
          }
          ctx.translate(ob.x, ob.y);
          ctx.scale(orbViewMult, orbViewMult);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          var cmG = ctx.createRadialGradient(0, 0, 2, 0, 0, 28);
          cmG.addColorStop(0, '#ffffff'); cmG.addColorStop(0.4, '#fde047'); cmG.addColorStop(1, 'rgba(192,132,252,0)');
          ctx.fillStyle = cmG; ctx.beginPath(); ctx.arc(0, 0, 28, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#ffffff'; drawStar4(ctx, 0, 0, 12);
          ctx.restore();
          roundBox(ctx, -28, 16, 56, 14, 7, '#7e22ce', '#fde047', 1.2);
          ctx.fillStyle = '#fef08a'; ctx.font = '900 8.5px ' + FONT_UI; ctx.textAlign = 'center';
          ctx.fillText('🌠许愿 (' + festConstellation.length + '/3)', 0, 26);
        } else {
          // 🌸 樱花独属：缓缓升空的暖光和风祈愿纸灯（带飘荡金箔许愿笺！）
          ctx.translate(ob.x, ob.y);
          ctx.scale(orbViewMult, orbViewMult);
          var lSwing = Math.sin(nowSec * 3.5 + ob.phase) * 0.10;
          ctx.rotate(lSwing);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          var lg0 = ctx.createRadialGradient(0, 0, 4, 0, 0, 32);
          lg0.addColorStop(0, 'rgba(254, 240, 138, 0.85)'); lg0.addColorStop(0.55, 'rgba(255, 92, 141, 0.45)'); lg0.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = lg0; ctx.beginPath(); ctx.arc(0, 0, 32, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
          // 纸灯主体
          var lGrad = ctx.createLinearGradient(0, -18, 0, 14);
          lGrad.addColorStop(0, '#ff5c8d'); lGrad.addColorStop(0.65, '#fb923c'); lGrad.addColorStop(1, '#fef08a');
          ctx.fillStyle = lGrad; ctx.strokeStyle = '#9f1239'; ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(-13, -15); ctx.quadraticCurveTo(0, -22, 13, -15);
          ctx.lineTo(10, 11); ctx.quadraticCurveTo(0, 15, -10, 11);
          ctx.closePath(); ctx.fill(); ctx.stroke();
          // 底部垂挂金笺
          ctx.fillStyle = '#fef08a'; ctx.fillRect(-3.5, 13, 7, 11);
          ctx.font = '13px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('🌸', 0, -2);
          ctx.textBaseline = 'alphabetic';
          roundBox(ctx, -26, 22, 52, 14, 7, '#e11d48', '#fef08a', 1.2);
          ctx.fillStyle = '#ffffff'; ctx.font = '900 8.5px ' + FONT_UI;
          ctx.fillText('🏮放樱灯!', 0, 32);
        }
        ctx.restore();
      }

      // 3.5) 主题飞行弧线道具（樱花抛大福 / 原宿糖果 / 星穹香槟喷泉 / 银河星座光雨）
      for (var ari = festArcs.length - 1; ari >= 0; ari--) {
        var ar = festArcs[ari];
        var ap = (nowSec - ar.start) / ar.dur;
        if (ap >= 1) {
          spawnBurst(ar.x1, ar.y1, ar.col);
          festArcs.splice(ari, 1);
          continue;
        }
        if (ap < 0) continue;
        var ax2 = ar.x0 + (ar.x1 - ar.x0) * ap;
        var ay2 = ar.y0 + (ar.y1 - ar.y0) * ap - Math.sin(ap * Math.PI) * ar.h;
        ctx.save();
        ctx.font = '16px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(ar.icon, ax2, ay2);
        ctx.restore();
      }

      // 星穹快门瞬间闪光白边
      if (festShutterUntil > nowSec) {
        var shA = ((festShutterUntil - nowSec) / 0.34) * 0.42;
        ctx.save();
        ctx.fillStyle = 'rgba(255, 255, 255, ' + shA.toFixed(3) + ')';
        ctx.fillRect(-cam.offX, -cam.offY, cam.viewW, cam.viewH);
        ctx.restore();
      }

      // 4) 实时多层绽放天际烟花秀（lighter 真实发光粒子！）
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (var fi = festFireworks.length - 1; fi >= 0; fi--) {
        var fw = festFireworks[fi];
        var fp2 = (nowSec - fw.start) / fw.dur;
        if (fp2 >= 1) { festFireworks.splice(fi, 1); continue; }
        var easeF = 1 - Math.pow(1 - fp2, 2.4);
        var fadeF = fp2 < 0.7 ? 1 : (1 - (fp2 - 0.7) / 0.3);
        var radOut = easeF * fw.maxR;
        var grav = fp2 * fp2 * 26;
        // 中心闪光核
        if (fp2 < 0.28) {
          var cgF = ctx.createRadialGradient(fw.x, fw.y, 1, fw.x, fw.y, 32 * (1 - fp2 * 2.5));
          cgF.addColorStop(0, 'rgba(255,255,255,0.95)');
          cgF.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = cgF;
          ctx.beginPath(); ctx.arc(fw.x, fw.y, Math.max(2, 32 * (1 - fp2 * 2.5)), 0, Math.PI * 2); ctx.fill();
        }
        // 外环拖尾光束 + 内环星辉
        for (var si2 = 0; si2 < fw.count; si2++) {
          var aF = (si2 / fw.count) * Math.PI * 2 + fw.seed;
          var x1 = fw.x + Math.cos(aF) * radOut;
          var y1 = fw.y + Math.sin(aF) * radOut + grav;
          var x0 = fw.x + Math.cos(aF) * Math.max(0, radOut - 18 * (1 - fp2 * 0.6));
          var y0 = fw.y + Math.sin(aF) * Math.max(0, radOut - 18 * (1 - fp2 * 0.6)) + grav * 0.72;
          var fCol = fw.cols[si2 % fw.cols.length];
          ctx.globalAlpha = fadeF * 0.92;
          ctx.strokeStyle = fCol;
          ctx.lineWidth = 2.4 * (1 - fp2 * 0.45);
          ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.arc(x1, y1, 2.2 * (1 - fp2 * 0.4), 0, Math.PI * 2); ctx.fill();
          // 内环双色星点
          if (si2 % 2 === 0) {
            var rIn = radOut * 0.56;
            var ix = fw.x + Math.cos(aF + 0.16) * rIn;
            var iy = fw.y + Math.sin(aF + 0.16) * rIn + grav * 0.85;
            ctx.fillStyle = fw.cols[(si2 + 1) % fw.cols.length];
            drawStar4(ctx, ix, iy, 2.6 * fadeF);
          }
        }
      }
      // ENCORE 瞬间暖金全屏呼吸光闪
      if (festFlashUntil > nowSec) {
        var flAlpha = ((festFlashUntil - nowSec) / 0.55) * 0.24;
        ctx.fillStyle = 'rgba(254, 240, 138, ' + flAlpha.toFixed(3) + ')';
        ctx.fillRect(-cam.offX, -cam.offY, cam.viewW, cam.viewH);
      }
      ctx.restore();

      // 5) 专属手绘二次元祭典横匾贴图（自动贴合可视天空安全区，全景不压建筑、近景不被右侧按钮栏遮挡！）
      var bannerPath = 'assets/tycoon/banner_' + festDist + '.png';
      var bRec = getImg(bannerPath);
      var fTitle = (fd ? fd.name : '主题祭典') + ' · ' + leftSec + 's';
      var goalTxt = fd ? (af.goalDone ? '🏆 评委金奖达成 · ENCORE 狂欢!' : (th.bannerHint + ' (' + (af.clicks || 0) + '/' + fd.goalClicks + ')')) : '';
      var bx0 = cam.bannerX || (W / 2);
      var by0 = cam.bannerY || 120;
      var bw0 = cam.bannerW || 310;
      var bFScale = bw0 / 330;
      var bScale = festBannerPulseUntil > nowSec ? (1 + Math.sin(((festBannerPulseUntil - nowSec) / 0.45) * Math.PI) * 0.06) : 1;
      ctx.save();
      ctx.translate(bx0, by0);
      ctx.scale(bScale, bScale);
      if (bRec && bRec.ok) {
        var bh0 = Math.round(bw0 * (bRec.img.naturalHeight || 166) / (bRec.img.naturalWidth || 450));
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bRec.img, -bw0 / 2, -bh0 / 2, bw0, bh0);
      }
      ctx.font = '800 ' + (12 * bFScale).toFixed(1) + 'px ' + FONT_UI; ctx.textAlign = 'center';
      ctx.lineJoin = 'round'; ctx.miterLimit = 2;
      ctx.strokeStyle = 'rgba(28, 16, 46, 0.80)'; ctx.lineWidth = Math.max(2, 2.4 * bFScale);
      ctx.strokeText(fTitle, 0, -5 * bFScale);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(fTitle, 0, -5 * bFScale);
      ctx.font = '700 ' + (10 * bFScale).toFixed(1) + 'px ' + FONT_UI;
      ctx.strokeText(goalTxt, 0, 11 * bFScale);
      ctx.fillStyle = '#fef08a';
      ctx.fillText(goalTxt, 0, 11 * bFScale);
      // 牌匾内置精致热度进度条
      var barW = 148 * bFScale, barH = Math.max(4, 4.5 * bFScale);
      roundBox(ctx, -barW / 2, 17 * bFScale, barW, barH, barH / 2, 'rgba(15, 10, 32, 0.55)', null, 0);
      if (hype > 0 || isEncore) {
        var barG = ctx.createLinearGradient(-barW / 2, 0, barW / 2, 0);
        barG.addColorStop(0, th.cols[0]); barG.addColorStop(1, '#fde047');
        roundBox(ctx, -barW / 2, 17 * bFScale, Math.max(6 * bFScale, barW * (isEncore ? 1 : hype)), barH, barH / 2, barG, null, 0);
      }
      ctx.restore();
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
      // 祭典期间：驱动五街专属互动实体物理（升空樱灯 / 收缩打Call环 / 升空气球束 / 移动VIP镜头 / 划空流星）+ 连锁爆裂队列 + 天际烟花！
      if (fest) {
        for (i = festChainPops.length - 1; i >= 0; i--) {
          if (nowSec >= festChainPops[i].at) {
            var cp = festChainPops[i];
            festChainPops.splice(i, 1);
            spawnBurst(cp.x, cp.y, cp.col);
            spawnFirework(cp.x, Math.max(100, cp.y - 30), cp.dist || 'harajuku', false);
          }
        }
        for (i = festOrbs.length - 1; i >= 0; i--) {
          var obU = festOrbs[i];
          obU.ttl -= dt;
          if (obU.kind === 'rhythm') {
            obU.age = (obU.age || 0) + dt;
          } else if (obU.kind === 'lantern' || obU.kind === 'balloon_cluster') {
            obU.y += (obU.vy || -34) * dt;
            obU.x = (obU.baseX || obU.x) + Math.sin(nowSec * 2.2 + obU.phase) * 20;
            if (obU.y < 145) obU.ttl = 0;
          } else if (obU.kind === 'spotlight') {
            obU.x = obU.tx + Math.sin(nowSec * 1.5 + obU.phase) * 44;
            obU.y = obU.ty + Math.cos(nowSec * 1.1 + obU.phase) * 22;
          } else if (obU.kind === 'comet') {
            obU.x += obU.vx * dt;
            obU.y += obU.vy * dt + Math.sin(nowSec * 2.2 + obU.phase) * 14 * dt;
            if (!obU.trail) obU.trail = [];
            obU.trail.push({ x: obU.x, y: obU.y });
            if (obU.trail.length > 14) obU.trail.shift();
            if (obU.x < 35 || obU.x > W - 35 || obU.y > 560) obU.ttl = 0;
          }
          if (obU.ttl <= 0) festOrbs.splice(i, 1);
        }
        if (nowSec >= festNextOrbAt) {
          festNextOrbAt = nowSec + (S.currentDistrict === 'akiba' ? 1.55 : 2.0) + Math.random() * 0.85;
          spawnFestOrb(S.currentDistrict, false);
        }
        if (nowSec >= festNextAutoFwAt) {
          var isEncNow = !!(S.activeFestival && S.activeFestival.goalDone);
          festNextAutoFwAt = nowSec + (isEncNow ? 1.2 : 2.5) + Math.random() * 0.9;
          spawnFirework(115 + Math.random() * (W - 230), 110 + Math.random() * 135, S.currentDistrict, isEncNow);
        }
      } else if (festOrbs.length || festConstellation.length) {
        festOrbs.length = 0;
        festConstellation.length = 0;
        festArcs.length = 0;
        festChainPops.length = 0;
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
      // 绘制五大商业街专属「传世伟大建筑」（前后双景叠光层次 + 告别机械虚线圆 + 地域史诗级动态神效！）
      function drawDistrictWonder(distId, wLv, wSlot, nowSec, distUnlocked) {
        var D = w.TycoonData;
        var wd = D && D.WONDERS && D.WONDERS[distId];
        if (!wd || !wSlot) return;
        var wcx = wSlot.x + wSlot.w / 2;
        var baseY = wSlot.y + wSlot.h + 4;
        var isBuilt = wLv > 0;
        var bonusPct = isBuilt ? Math.round((wd.bonuses[Math.min(wLv, wd.bonuses.length) - 1] || 0) * 100) : 0;
        var lvPower = isBuilt ? (0.65 + Math.min(5, wLv) * 0.12) : 0.35;

        var drawW = wSlot.w + 22;
        var drawH = Math.round(drawW * 0.94);
        var drawX = wcx - drawW / 2;
        var drawY = baseY - drawH + 10;
        var midY = baseY - drawH * 0.50;

        // ==================== [景深后层] 建筑背后神圣叠光 / 光翼 / 极光 / 后半3D星轨 ====================
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        // 柔软底座氛围漫反射
        var auraR = wSlot.w * (isBuilt ? (0.68 + wLv * 0.04) : 0.54);
        var grd = ctx.createRadialGradient(wcx, baseY, 8, wcx, baseY, auraR);
        grd.addColorStop(0, isBuilt ? wd.glow : 'rgba(253, 224, 71, 0.20)');
        grd.addColorStop(0.55, isBuilt ? (distId === 'akiba' ? 'rgba(34, 211, 238, 0.20)' : distId === 'harajuku' ? 'rgba(244, 114, 182, 0.22)' : distId === 'cosmos' ? 'rgba(192, 132, 252, 0.26)' : 'rgba(253, 224, 71, 0.18)') : 'rgba(253, 224, 71, 0.06)');
        grd.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grd;
        ctx.beginPath(); ctx.ellipse(wcx, baseY, auraR, auraR * 0.28, 0, 0, Math.PI * 2); ctx.fill();

        if (isBuilt) {
          if (distId === 'sakura') {
            // 🌸 樱花天守阁后层：暖绯日轮神霞 + 8道柔光扇形瑞光
            var sunR = drawW * 0.56;
            var sunG = ctx.createRadialGradient(wcx, midY + 6, 8, wcx, midY + 6, sunR);
            sunG.addColorStop(0, 'rgba(255, 235, 200, ' + (0.34 * lvPower).toFixed(2) + ')');
            sunG.addColorStop(0.48, 'rgba(255, 148, 184, ' + (0.20 * lvPower).toFixed(2) + ')');
            sunG.addColorStop(1, 'rgba(255, 148, 184, 0)');
            ctx.fillStyle = sunG;
            ctx.beginPath(); ctx.arc(wcx, midY + 6, sunR, 0, Math.PI * 2); ctx.fill();
            ctx.save();
            ctx.translate(wcx, midY + 4);
            ctx.rotate(nowSec * 0.14);
            for (var ryi = 0; ryi < 8; ryi++) {
              ctx.rotate(Math.PI / 4);
              var ryg = ctx.createLinearGradient(0, 0, 0, -sunR * 1.15);
              ryg.addColorStop(0, 'rgba(254, 240, 138, ' + (0.18 * lvPower).toFixed(2) + ')');
              ryg.addColorStop(1, 'rgba(255, 180, 210, 0)');
              ctx.fillStyle = ryg;
              ctx.beginPath(); ctx.moveTo(-4, 0); ctx.lineTo(-18, -sunR * 1.15); ctx.lineTo(18, -sunR * 1.15); ctx.lineTo(4, 0); ctx.closePath(); ctx.fill();
            }
            ctx.restore();
          } else if (distId === 'akiba') {
            // ⚡ 秋叶电波塔后层：双层展开的青粉全息星翼 + 冲天霓虹能量束
            var wingBeat = 1 + Math.sin(nowSec * 3.6) * 0.06;
            for (var wSide = -1; wSide <= 1; wSide += 2) {
              for (var wf = 0; wf < 3; wf++) {
                ctx.save();
                ctx.translate(wcx + wSide * 14, midY + 8 - wf * 14);
                ctx.scale(wSide * wingBeat, wingBeat);
                var wg = ctx.createLinearGradient(0, 0, 92 - wf * 14, -46);
                wg.addColorStop(0, wf % 2 === 0 ? 'rgba(34, 211, 238, 0.42)' : 'rgba(244, 114, 182, 0.38)');
                wg.addColorStop(0.65, 'rgba(168, 85, 247, 0.18)');
                wg.addColorStop(1, 'rgba(34, 211, 238, 0)');
                ctx.fillStyle = wg;
                ctx.beginPath();
                ctx.moveTo(0, 0);
                ctx.quadraticCurveTo(42 - wf * 6, -42 - wf * 8, 96 - wf * 14, -22 - wf * 12);
                ctx.quadraticCurveTo(54 - wf * 8, -4, 0, 10);
                ctx.closePath(); ctx.fill();
                ctx.restore();
              }
            }
            var akBeam = ctx.createLinearGradient(wcx, drawY - 75, wcx, baseY);
            akBeam.addColorStop(0, 'rgba(34, 211, 238, 0)');
            akBeam.addColorStop(0.55, 'rgba(56, 189, 248, ' + (0.20 * lvPower).toFixed(2) + ')');
            akBeam.addColorStop(1, 'rgba(244, 114, 182, 0.16)');
            ctx.fillStyle = akBeam;
            ctx.fillRect(wcx - 16, drawY - 75, 32, drawH + 75);
          } else if (distId === 'harajuku') {
            // 🎀 原宿旋转宫殿后层：七彩马卡龙虹光童话背光 + 旋转水晶棱镜光扇
            var hrR = drawW * 0.58;
            var hrg = ctx.createRadialGradient(wcx, midY + 4, 10, wcx, midY + 4, hrR);
            hrg.addColorStop(0, 'rgba(255, 245, 250, ' + (0.36 * lvPower).toFixed(2) + ')');
            hrg.addColorStop(0.38, 'rgba(249, 168, 212, ' + (0.24 * lvPower).toFixed(2) + ')');
            hrg.addColorStop(0.72, 'rgba(167, 139, 250, ' + (0.16 * lvPower).toFixed(2) + ')');
            hrg.addColorStop(1, 'rgba(94, 234, 212, 0)');
            ctx.fillStyle = hrg;
            ctx.beginPath(); ctx.arc(wcx, midY + 4, hrR, 0, Math.PI * 2); ctx.fill();
            ctx.save();
            ctx.translate(wcx, midY + 2);
            ctx.rotate(-nowSec * 0.22);
            var prCols = ['rgba(244,114,182,0.16)', 'rgba(192,132,252,0.15)', 'rgba(94,234,212,0.15)', 'rgba(253,224,71,0.16)'];
            for (var pri = 0; pri < 8; pri++) {
              ctx.rotate(Math.PI / 4);
              ctx.fillStyle = prCols[pri % 4];
              ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-14, -hrR * 1.05); ctx.lineTo(14, -hrR * 1.05); ctx.closePath(); ctx.fill();
            }
            ctx.restore();
          } else if (distId === 'skyline') {
            // 👑 星穹圣殿后层：神圣白金圣殿日轮 + 后半段 3D 浑天星轨（真实穿插建筑背后！）
            var skR = drawW * 0.62;
            var skg = ctx.createRadialGradient(wcx, midY - 6, 8, wcx, midY - 6, skR);
            skg.addColorStop(0, 'rgba(255, 252, 230, ' + (0.40 * lvPower).toFixed(2) + ')');
            skg.addColorStop(0.45, 'rgba(253, 224, 71, ' + (0.22 * lvPower).toFixed(2) + ')');
            skg.addColorStop(1, 'rgba(125, 211, 252, 0)');
            ctx.fillStyle = skg;
            ctx.beginPath(); ctx.arc(wcx, midY - 6, skR, 0, Math.PI * 2); ctx.fill();
            ctx.save();
            ctx.translate(wcx, midY - 4);
            ctx.rotate(nowSec * 0.12);
            for (var sri = 0; sri < 12; sri++) {
              ctx.rotate(Math.PI / 6);
              var srg = ctx.createLinearGradient(0, 0, 0, -skR * 1.15);
              srg.addColorStop(0, sri % 2 === 0 ? 'rgba(254, 240, 138, 0.22)' : 'rgba(186, 230, 253, 0.16)');
              srg.addColorStop(1, 'rgba(255,255,255,0)');
              ctx.fillStyle = srg;
              ctx.beginPath(); ctx.moveTo(-3, 0); ctx.lineTo(-10, -skR * 1.15); ctx.lineTo(10, -skR * 1.15); ctx.lineTo(3, 0); ctx.closePath(); ctx.fill();
            }
            ctx.restore();
            // 后半浑天星轨环（Math.PI .. 2*Math.PI 位于建筑背面！）
            for (var boi = 0; boi < 2; boi++) {
              ctx.save();
              ctx.translate(wcx, midY + 2);
              ctx.rotate(boi === 0 ? 0.30 : -0.30);
              ctx.strokeStyle = boi === 0 ? 'rgba(253, 224, 71, 0.45)' : 'rgba(125, 211, 252, 0.42)';
              ctx.lineWidth = 2.0;
              ctx.beginPath(); ctx.ellipse(0, 0, wSlot.w * 0.56, 22, 0, Math.PI, Math.PI * 2); ctx.stroke();
              ctx.restore();
            }
          } else if (distId === 'cosmos') {
            // 🌌 银河大圣堂后层：流动青紫金极光丝绸幕帘 + 巨大发光新月圣轮 + 后半3D星轨！
            for (var cau = 0; cau < 3; cau++) {
              var cAg = ctx.createLinearGradient(wcx - 90, midY - 80 + cau * 18, wcx + 90, midY + 10 + cau * 18);
              cAg.addColorStop(0, 'rgba(56, 189, 248, 0)');
              cAg.addColorStop(0.35, cau === 1 ? 'rgba(232, 121, 249, 0.36)' : 'rgba(56, 189, 248, 0.34)');
              cAg.addColorStop(0.7, 'rgba(253, 224, 71, 0.28)');
              cAg.addColorStop(1, 'rgba(192, 132, 252, 0)');
              ctx.strokeStyle = cAg;
              ctx.lineWidth = 18 - cau * 3;
              ctx.beginPath();
              ctx.moveTo(wcx - 95, midY - 12 + cau * 14);
              ctx.bezierCurveTo(wcx - 32, midY - 88 + Math.sin(nowSec * 1.5 + cau) * 18, wcx + 36, midY - 26 + Math.cos(nowSec * 1.3 + cau) * 16, wcx + 95, midY - 58 + cau * 12);
              ctx.stroke();
            }
            // 圣堂背后巨大温柔发光新月圣轮
            ctx.fillStyle = 'rgba(254, 240, 138, ' + (0.28 * lvPower).toFixed(2) + ')';
            drawCrescent(ctx, wcx - 4, midY - 12, drawW * 0.44, -0.45 + Math.sin(nowSec * 0.6) * 0.06);
            // 后半星轨
            for (var cbo = 0; cbo < 2; cbo++) {
              ctx.save();
              ctx.translate(wcx, midY + 4);
              ctx.rotate(cbo === 0 ? 0.26 : -0.32);
              ctx.strokeStyle = cbo === 0 ? 'rgba(232, 121, 249, 0.46)' : 'rgba(56, 189, 248, 0.42)';
              ctx.lineWidth = 2.0;
              ctx.beginPath(); ctx.ellipse(0, 0, wSlot.w * 0.58, 22, 0, Math.PI, Math.PI * 2); ctx.stroke();
              ctx.restore();
            }
          }
        }

        // 精致地面底座结界（全部采用平滑渐变实环/流光弧/星池，彻底告别廉价虚线圆！）
        var rxB = wSlot.w * 0.54, ryB = 18;
        if (distId === 'akiba') {
          // 透视六边形全息底座 + 流畅渐隐霓虹雷达扫光弧
          ctx.strokeStyle = isBuilt ? 'rgba(34, 211, 238, 0.65)' : 'rgba(34, 211, 238, 0.28)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          for (var hxi = 0; hxi < 6; hxi++) {
            var hxa = nowSec * 0.35 + hxi * (Math.PI / 3);
            var hxx = wcx + Math.cos(hxa) * rxB, hxy = baseY + Math.sin(hxa) * ryB;
            if (hxi === 0) ctx.moveTo(hxx, hxy); else ctx.lineTo(hxx, hxy);
          }
          ctx.closePath(); ctx.stroke();
          for (var seg = 0; seg < 2; seg++) {
            var a0 = nowSec * (isBuilt ? 1.8 : 0.7) + seg * Math.PI;
            ctx.strokeStyle = seg === 0 ? 'rgba(34, 211, 238, 0.92)' : 'rgba(244, 114, 182, 0.88)';
            ctx.lineWidth = isBuilt ? 2.8 : 1.6;
            ctx.lineCap = 'round';
            ctx.beginPath(); ctx.ellipse(wcx, baseY, rxB * 1.04, ryB * 1.04, 0, a0, a0 + 1.1); ctx.stroke();
          }
        } else if (distId === 'harajuku') {
          // 梦幻珍珠柔光圈 + 10 颗呼吸发光童话彩灯珠
          ctx.strokeStyle = isBuilt ? 'rgba(249, 168, 212, 0.65)' : 'rgba(249, 168, 212, 0.30)';
          ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.ellipse(wcx, baseY, rxB, ryB, 0, 0, Math.PI * 2); ctx.stroke();
          var hbCols = ['#f472b6', '#fde047', '#5eead4', '#c084fc'];
          for (var hbi = 0; hbi < 10; hbi++) {
            var hba = nowSec * (isBuilt ? 0.65 : 0.25) + hbi * (Math.PI / 5);
            var hbx = wcx + Math.cos(hba) * rxB, hby = baseY + Math.sin(hba) * ryB;
            var hGlow = 0.55 + 0.45 * Math.sin(nowSec * 4.5 + hbi);
            ctx.fillStyle = hbCols[hbi % 4];
            ctx.globalAlpha = hGlow * (isBuilt ? 0.95 : 0.45);
            ctx.beginPath(); ctx.arc(hbx, hby, isBuilt ? 3.2 : 2.0, 0, Math.PI * 2); ctx.fill();
          }
          ctx.globalAlpha = 1;
        } else if (distId === 'skyline') {
          // 精细黄金星盘双实环 + 四方位钻石星标
          ctx.strokeStyle = isBuilt ? 'rgba(253, 224, 71, 0.82)' : 'rgba(253, 224, 71, 0.36)';
          ctx.lineWidth = isBuilt ? 2.0 : 1.3;
          ctx.beginPath(); ctx.ellipse(wcx, baseY, rxB, ryB, 0, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = 'rgba(255, 250, 224, 0.55)';
          ctx.lineWidth = 1.0;
          ctx.beginPath(); ctx.ellipse(wcx, baseY, rxB * 0.82, ryB * 0.82, 0, 0, Math.PI * 2); ctx.stroke();
          for (var sdi = 0; sdi < 4; sdi++) {
            var sda = nowSec * 0.4 + sdi * (Math.PI / 2);
            ctx.fillStyle = sdi % 2 === 0 ? '#fef08a' : '#7dd3fc';
            drawStar4(ctx, wcx + Math.cos(sda) * rxB, baseY + Math.sin(sda) * ryB, isBuilt ? 3.8 : 2.4);
          }
        } else if (distId === 'cosmos') {
          // 深邃星海倒影池 + 轻盈星丝光环与漂浮星点
          var poolG = ctx.createRadialGradient(wcx, baseY, 4, wcx, baseY, rxB * 1.05);
          poolG.addColorStop(0, 'rgba(192, 132, 252, ' + (isBuilt ? '0.42' : '0.18') + ')');
          poolG.addColorStop(0.55, 'rgba(56, 189, 248, ' + (isBuilt ? '0.24' : '0.10') + ')');
          poolG.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = poolG;
          ctx.beginPath(); ctx.ellipse(wcx, baseY, rxB * 1.05, ryB * 1.1, 0, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = isBuilt ? 'rgba(232, 121, 249, 0.72)' : 'rgba(232, 121, 249, 0.32)';
          ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.ellipse(wcx, baseY, rxB, ryB, 0, 0, Math.PI * 2); ctx.stroke();
          for (var cmi = 0; cmi < 6; cmi++) {
            var cma = -nowSec * 0.55 + cmi * (Math.PI / 3);
            ctx.fillStyle = cmi % 2 === 0 ? '#fde047' : '#7dd3fc';
            drawStar4(ctx, wcx + Math.cos(cma) * rxB, baseY + Math.sin(cma) * ryB, isBuilt ? 3.4 : 2.0);
          }
        } else {
          // 樱花御殿：朱金柔和双实环 + 6 颗缓转暖金结界光珠
          ctx.strokeStyle = isBuilt ? 'rgba(255, 148, 184, 0.76)' : 'rgba(255, 148, 184, 0.34)';
          ctx.lineWidth = isBuilt ? 2.2 : 1.4;
          ctx.beginPath(); ctx.ellipse(wcx, baseY, rxB, ryB, 0, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = isBuilt ? 'rgba(254, 240, 138, 0.62)' : 'rgba(254, 240, 138, 0.28)';
          ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.ellipse(wcx, baseY, rxB * 0.80, ryB * 0.78, 0, 0, Math.PI * 2); ctx.stroke();
          for (var kbi = 0; kbi < 6; kbi++) {
            var kba = nowSec * 0.55 + kbi * (Math.PI / 3);
            ctx.fillStyle = kbi % 2 === 0 ? '#fef08a' : '#ff9ebb';
            ctx.beginPath(); ctx.arc(wcx + Math.cos(kba) * rxB, baseY + Math.sin(kba) * ryB, isBuilt ? 3.0 : 1.8, 0, Math.PI * 2); ctx.fill();
          }
        }
        ctx.restore();

        // 柔和接地投影
        ctx.fillStyle = distId === 'skyline'
          ? 'rgba(120, 96, 68, 0.24)'
          : distId === 'akiba'
            ? 'rgba(4, 8, 24, 0.58)'
            : 'rgba(20, 12, 42, 0.32)';
        ctx.beginPath();
        ctx.ellipse(wcx, baseY - 1, wSlot.w * 0.45, 11, 0, 0, Math.PI * 2);
        ctx.fill();

        // ==================== [中层] 豪华伟大建筑高清立绘本体 ====================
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
        var spW = getImg(wd.img);
        if (spW && spW.ok) {
          var gradedW = getTintedShop('wonder_' + distId, distId, spW.img);
          ctx.save();
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          if (!isBuilt) ctx.globalAlpha = distUnlocked ? 0.48 : 0.30;
          if (wfx) {
            ctx.translate(wcx, baseY - wlift);
            ctx.scale(wsx, wsy);
            ctx.translate(-wcx, -baseY);
          }
          ctx.drawImage(gradedW, drawX, drawY, drawW, drawH);
          ctx.restore();
        }

        // ==================== [景深前层] 建筑前方璀璨特效（真实立体穿插！） ====================
        if (isBuilt) {
          var spCnt = 5 + wLv;
          if (distId === 'akiba') {
            // 秋叶电波塔前层：塔尖柔和全息声波圈 + 立体弧形跳动均衡器光柱 + 升腾青粉微晶
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            var tipY = drawY + 26;
            for (var rwi = 0; rwi < 2; rwi++) {
              var rp = (nowSec * 0.52 + rwi * 0.5) % 1;
              var rr = 12 + rp * (wSlot.w * 0.46);
              ctx.globalAlpha = Math.sin(rp * Math.PI) * 0.85;
              ctx.strokeStyle = rwi === 0 ? '#22d3ee' : '#f472b6';
              ctx.lineWidth = 2.2 * (1 - rp * 0.45);
              ctx.beginPath(); ctx.ellipse(wcx, tipY, rr, rr * 0.36, 0, 0, Math.PI * 2); ctx.stroke();
            }
            for (var eqi = -3; eqi <= 3; eqi++) {
              var eqA = (eqi / 4) * 1.15;
              var eqX = wcx + Math.sin(eqA) * (wSlot.w * 0.40);
              var eqY = midY + 26 + Math.cos(eqA) * 10;
              var eqH = 7 + (0.5 + 0.5 * Math.sin(nowSec * 7.5 + eqi * 1.1)) * (11 + wLv * 1.8);
              ctx.globalAlpha = 0.82;
              ctx.fillStyle = eqi % 2 === 0 ? '#22d3ee' : '#f472b6';
              roundBox(ctx, eqX - 2, eqY - eqH, 4, eqH, 2, ctx.fillStyle, null, 0);
            }
            for (var adi = 0; adi < spCnt; adi++) {
              var aph = (nowSec * 0.55 + adi / spCnt) % 1;
              var adx = wcx + Math.sin(nowSec * 1.4 + adi * 2.1) * (wSlot.w * 0.42);
              var ady = baseY - 16 - aph * (drawH * 0.82);
              ctx.globalAlpha = Math.sin(aph * Math.PI) * 0.90;
              ctx.fillStyle = adi % 3 === 0 ? '#22d3ee' : adi % 3 === 1 ? '#f472b6' : '#fef08a';
              drawStar4(ctx, adx, ady, 3.0);
            }
            ctx.restore();
          } else if (distId === 'harajuku') {
            // 原宿旋转宫殿前层：真实玻璃虹彩肥皂泡 + 漂浮糖果星闪与丝带光粒
            var hpCols = ['#f9a8d4', '#5eead4', '#c4b5fd', '#fde047'];
            for (var hi = 0; hi < spCnt + 2; hi++) {
              var hph = (nowSec * 0.42 + hi / (spCnt + 2)) % 1;
              var hx = wcx + Math.sin(nowSec * 1.8 + hi * 1.9) * (wSlot.w * 0.44);
              var hy = baseY - 16 - hph * (drawH * 0.86);
              var hal = Math.sin(hph * Math.PI) * 0.92;
              ctx.save();
              ctx.globalAlpha = hal;
              if (hi % 2 === 0) {
                var br = 4.2 + (hi % 3) * 2.0;
                var bubG = ctx.createRadialGradient(hx - br * 0.3, hy - br * 0.3, 0.5, hx, hy, br);
                bubG.addColorStop(0, 'rgba(255,255,255,0.68)');
                bubG.addColorStop(0.65, 'rgba(249,168,212,0.16)');
                bubG.addColorStop(1, hpCols[hi % 4]);
                ctx.fillStyle = bubG;
                ctx.strokeStyle = 'rgba(255,255,255,0.78)';
                ctx.lineWidth = 1.1;
                ctx.beginPath(); ctx.arc(hx, hy, br, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
                ctx.fillStyle = '#ffffff';
                ctx.beginPath(); ctx.arc(hx - br * 0.36, hy - br * 0.36, br * 0.24, 0, Math.PI * 2); ctx.fill();
              } else {
                ctx.globalCompositeOperation = 'lighter';
                ctx.fillStyle = hpCols[hi % 4];
                drawStar4(ctx, hx, hy, 3.6);
              }
              ctx.restore();
            }
          } else if (distId === 'skyline') {
            // 星穹星仪圣殿前层：前半 3D 浑天星轨（从建筑正前方掠过！）+ 彗尾行星光珠 + 闪烁白金四芒星
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            for (var oi = 0; oi < 2; oi++) {
              var tilt = oi === 0 ? 0.30 : -0.30;
              var orx = wSlot.w * 0.56, ory = 22;
              ctx.save();
              ctx.translate(wcx, midY + 2);
              ctx.rotate(tilt);
              ctx.strokeStyle = oi === 0 ? 'rgba(254, 240, 138, 0.90)' : 'rgba(125, 211, 252, 0.86)';
              ctx.lineWidth = 2.2;
              ctx.beginPath(); ctx.ellipse(0, 0, orx, ory, 0, 0, Math.PI); ctx.stroke();
              var pAng = nowSec * (oi === 0 ? 1.35 : -1.12) + oi * 2.4;
              // 彗星流光拖尾
              for (var tr = 1; tr <= 5; tr++) {
                var ta2 = pAng - (oi === 0 ? 1 : -1) * tr * 0.12;
                ctx.globalAlpha = (1 - tr / 6) * 0.65;
                ctx.fillStyle = oi === 0 ? '#fde047' : '#7dd3fc';
                ctx.beginPath(); ctx.arc(Math.cos(ta2) * orx, Math.sin(ta2) * ory, 3.2 * (1 - tr * 0.14), 0, Math.PI * 2); ctx.fill();
              }
              ctx.globalAlpha = 1;
              var ox = Math.cos(pAng) * orx, oy = Math.sin(pAng) * ory;
              var ogS = ctx.createRadialGradient(ox, oy, 1, ox, oy, 11);
              ogS.addColorStop(0, '#ffffff');
              ogS.addColorStop(0.45, oi === 0 ? '#fde047' : '#38bdf8');
              ogS.addColorStop(1, 'rgba(0,0,0,0)');
              ctx.fillStyle = ogS;
              ctx.beginPath(); ctx.arc(ox, oy, 11, 0, Math.PI * 2); ctx.fill();
              ctx.restore();
            }
            for (var ski = 0; ski < 4 + Math.min(wLv, 3); ski++) {
              var stw = 0.35 + 0.65 * Math.abs(Math.sin(nowSec * 3.0 + ski * 1.7));
              var sx2 = wcx + Math.cos(ski * 2.1 + nowSec * 0.35) * (wSlot.w * 0.42);
              var sy2 = drawY + 24 + ((ski * 31) % Math.max(40, Math.round(drawH * 0.64)));
              ctx.globalAlpha = stw;
              ctx.fillStyle = ski % 2 === 0 ? '#ffffff' : '#fde047';
              drawStar4(ctx, sx2, sy2, 4.2);
            }
            ctx.restore();
          } else if (distId === 'cosmos') {
            // 银河大圣堂前层：前半3D极光星轨 + 环绕新月彗星光珠 + 浮升极光星灵
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            for (var coi = 0; coi < 2; coi++) {
              var ctilt = coi === 0 ? 0.26 : -0.32;
              var corx = wSlot.w * 0.58, cory = 22;
              ctx.save();
              ctx.translate(wcx, midY + 4);
              ctx.rotate(ctilt);
              ctx.strokeStyle = coi === 0 ? 'rgba(232, 121, 249, 0.90)' : 'rgba(56, 189, 248, 0.88)';
              ctx.lineWidth = 2.2;
              ctx.beginPath(); ctx.ellipse(0, 0, corx, cory, 0, 0, Math.PI); ctx.stroke();
              var cpAng = nowSec * (coi === 0 ? 1.42 : -1.20) + coi * 2.7;
              for (var ctr = 1; ctr <= 5; ctr++) {
                var cta = cpAng - (coi === 0 ? 1 : -1) * ctr * 0.12;
                ctx.globalAlpha = (1 - ctr / 6) * 0.7;
                ctx.fillStyle = coi === 0 ? '#fde047' : '#e879f9';
                ctx.beginPath(); ctx.arc(Math.cos(cta) * corx, Math.sin(cta) * cory, 3.2 * (1 - ctr * 0.14), 0, Math.PI * 2); ctx.fill();
              }
              ctx.globalAlpha = 1;
              var cox = Math.cos(cpAng) * corx, coy = Math.sin(cpAng) * cory;
              ctx.fillStyle = coi === 0 ? '#fef08a' : '#e879f9';
              if (coi === 0) drawCrescent(ctx, cox, coy, 6.2, cpAng);
              else drawStar4(ctx, cox, coy, 5.2);
              ctx.restore();
            }
            for (var cwi = 0; cwi < 5 + Math.min(wLv, 3); cwi++) {
              var cph2 = (nowSec * 0.45 + cwi / (5 + Math.min(wLv, 3))) % 1;
              var cwx = wcx + Math.cos(nowSec * 1.5 + cwi * 1.4) * (wSlot.w * 0.45);
              var cwy = baseY - 18 - cph2 * (drawH * 0.86);
              ctx.globalAlpha = Math.sin(cph2 * Math.PI) * 0.95;
              ctx.fillStyle = cwi % 3 === 0 ? '#fde047' : cwi % 3 === 1 ? '#e879f9' : '#7dd3fc';
              drawStar4(ctx, cwx, cwy, 4.2);
            }
            ctx.restore();
          } else {
            // 樱花天守阁前层：柔美双层 3D 翻飞樱瓣旋风 + 暖金叠光灯火灵气 + 屋檐星芒
            for (var si = 0; si < spCnt + 3; si++) {
              var ph = (nowSec * 0.50 + si / (spCnt + 3)) % 1;
              var ang = nowSec * 1.65 + si * ((Math.PI * 2) / (spCnt + 3));
              var radS = wSlot.w * (0.48 - ph * 0.15);
              var px = wcx + Math.cos(ang) * radS;
              var py = baseY - 16 - ph * (drawH * 0.84);
              var al = Math.sin(ph * Math.PI) * 0.94;
              ctx.save();
              ctx.translate(px, py);
              ctx.globalAlpha = al;
              if (si % 3 === 0) {
                ctx.globalCompositeOperation = 'lighter';
                var kg = ctx.createRadialGradient(0, 0, 0.5, 0, 0, 8);
                kg.addColorStop(0, '#fffbeb'); kg.addColorStop(0.5, '#fde047'); kg.addColorStop(1, 'rgba(253,224,71,0)');
                ctx.fillStyle = kg;
                ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill();
              } else {
                ctx.rotate(ang + nowSec * 2.0);
                ctx.scale(0.35 + 0.65 * Math.abs(Math.cos(nowSec * 3.2 + si)), 1);
                ctx.fillStyle = si % 2 === 0 ? '#ff9ebb' : '#ffe4ef';
                ctx.beginPath();
                ctx.moveTo(0, -4.8);
                ctx.bezierCurveTo(4.6, -3.5, 4.6, 3.5, 0, 4.8);
                ctx.bezierCurveTo(-4.6, 3.5, -4.6, -3.5, 0, -4.8);
                ctx.fill();
              }
              ctx.restore();
            }
          }
        }

        var bob = Math.sin(nowSec * 3.4) * 2.5;
        var topTxt = !distUnlocked ? '🔒 待开拓街区奇观' : (isBuilt ? ('👑 Lv.' + wLv + ' · 本街 +' + bonusPct + '%') : '✨ 兴建伟大建筑');
        var tw = Math.max(114, topTxt.length * 10 + 18);
        var badgeY = (distId === 'harajuku' ? (drawY + 2) : (drawY - 12)) + bob;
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
            drawShopBuilding(drawList[i].sh, S.shops[drawList[i].sh.id] || { owned: false, level: 0, staffIds: [] }, drawList[i].slot, catMap, nowSec, isNight, distUnlocked, fest);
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
        canvas = null; ctx = null; shopFx = {}; shockwaves = []; festOrbs = []; festFireworks = []; festArcs = []; festChainPops = []; festConstellation = [];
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
      triggerFestStart: triggerFestStart,
      triggerFestCheer: triggerFestCheer,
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
