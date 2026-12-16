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

  // 画布和抽屉共用 4 × 2 的建筑图集。只缓存已绘制的建筑。
  var buildingAtlas = 'assets/tycoon/lantern-buildings.png';
  var tileIndex = { sakura: 0, akiba: 1, harajuku: 2, skyline: 3, shrine: 4, alchemy: 5, pavilion: 6, gate: 7 };
  var buildingTiles = Object.create(null);
  function getLandmark(id) {
    if (buildingTiles[id]) return buildingTiles[id];
    var source = getImg(buildingAtlas), i = tileIndex[id];
    if (!source.ok || typeof i !== 'number') return null;
    var sheet = source.img;
    var w = sheet.naturalWidth / 4, h = sheet.naturalHeight / 2;
    var tile = document.createElement('canvas');
    tile.width = tile.height = 288;
    tile.getContext('2d').drawImage(sheet, (i % 4) * w, Math.floor(i / 4) * h, w, h, 0, 0, tile.width, tile.height);
    buildingTiles[id] = { img: tile, ok: true };
    return buildingTiles[id];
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
    // 宽景双层 2.5D 小镇画布：手机横滑探索 7 家店铺，纵深覆盖整个手机屏！
    var W = 740, H = 720;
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
            var wCol = isBig ? '#fde047' : '#f472b6';
            shockwaves.push({ x: wcx, y: wr.y + wr.h - 4, r0: wr.w * 0.22, r1: wr.w * (isBig ? 1.15 : 0.76), col: wCol, start: nowSec, dur: isBig ? 0.95 : 0.55, lw: isBig ? 6 : 3.5 });
            if (isBig) shockwaves.push({ x: wcx, y: wr.y + wr.h - 4, r0: wr.w * 0.14, r1: wr.w * 0.88, col: '#f472b6', start: nowSec + 0.14, dur: 0.82, lw: 4 });
            var wpCnt = isBig ? 28 : 10;
            for (var wpi = 0; wpi < wpCnt; wpi++) {
              var wang = (Math.PI * 2 * wpi) / wpCnt + Math.random() * 0.3;
              var wsp = (isBig ? 62 : 36) + Math.random() * (isBig ? 85 : 44);
              bursts.push({
                x: wcx + (Math.random() - 0.5) * 40,
                y: wcy + (Math.random() - 0.5) * 28,
                vx: Math.cos(wang) * wsp, vy: Math.sin(wang) * wsp - (isBig ? 54 : 28),
                col: wpi % 3 === 0 ? '#fde047' : wpi % 3 === 1 ? '#f472b6' : '#38bdf8',
                star: true, sz: isBig ? (5 + Math.random() * 2.5) : 3.8, life: isBig ? 1.05 : 0.72, maxLife: isBig ? 1.05 : 0.72
              });
            }
            return;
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
    // 四大街区围绕「传世伟大建筑」重新设计的专属豪华空间排布（中轴主殿 + 错落星阵商铺，零重叠且避开顶部HUD栏！）
    var DISTRICT_WONDERS = {
      sakura:   { x: 266, y: 128, w: 208, h: 156, tier: 0 }, // 樱花御殿制高点正中（完整避开顶部悬浮栏）
      akiba:    { x: 268, y: 126, w: 204, h: 160, tier: 0 }, // 霓虹高架桥星穹塔中枢
      harajuku: { x: 264, y: 200, w: 212, h: 158, tier: 0 }, // 游园花坛圆心旋转宫殿
      skyline:  { x: 264, y: 124, w: 212, h: 160, tier: 0 }  // 云端大理石天穹圣殿
    };
    var DISTRICT_SLOTS = {
      // ① 樱花通学街：中轴千年樱皇天守阁坐镇上层，两翼双旗舰 + 中庭对望 + 下层三连烟火商铺
      sakura: [
        { idx: 0, tier: 0, x: 30,  y: 168, w: 168, h: 118 }, // 左翼上层御前茶点
        { idx: 1, tier: 0, x: 542, y: 168, w: 168, h: 118 }, // 右翼上层御前便利
        { idx: 2, tier: 0, x: 104, y: 312, w: 164, h: 114 }, // 中庭樱阶左铺
        { idx: 3, tier: 0, x: 472, y: 312, w: 164, h: 114 }, // 中庭樱阶右铺
        { idx: 4, tier: 1, x: 34,  y: 472, w: 164, h: 116 }, // 下层通学街左铺
        { idx: 5, tier: 1, x: 288, y: 476, w: 164, h: 116 }, // 下层通学街中轴铺
        { idx: 6, tier: 1, x: 542, y: 472, w: 164, h: 116 }  // 下层通学街右铺
      ],
      // ② 秋叶霓虹街：顶中赛博电波塔领衔，左右双霓虹纵列夹道 + 下层星光三联广场（中央大道畅通）
      akiba: [
        { idx: 0, tier: 0, x: 18,  y: 196, w: 164, h: 114 }, // 左霓虹大道·上
        { idx: 1, tier: 0, x: 558, y: 196, w: 164, h: 114 }, // 右霓虹大道·上
        { idx: 2, tier: 0, x: 16,  y: 344, w: 164, h: 114 }, // 左霓虹大道·中
        { idx: 3, tier: 0, x: 560, y: 344, w: 164, h: 114 }, // 右霓虹大道·中
        { idx: 4, tier: 1, x: 42,  y: 502, w: 162, h: 114 }, // 左下霓虹星块
        { idx: 5, tier: 1, x: 289, y: 506, w: 162, h: 114 }, // 中下潮流旗舰块
        { idx: 6, tier: 1, x: 536, y: 502, w: 162, h: 114 }  // 右下霓虹星块
      ],
      // ③ 原宿潮玩大道：中心幻梦旋转宫殿坐落游园圆心，7 家马卡龙洋房呈王冠环状众星拱月！
      harajuku: [
        { idx: 0, tier: 0, x: 52,  y: 112, w: 164, h: 114 }, // 左上花园入口
        { idx: 1, tier: 0, x: 524, y: 112, w: 164, h: 114 }, // 右上花园入口
        { idx: 2, tier: 0, x: 20,  y: 282, w: 162, h: 114 }, // 宫殿左翼花廊
        { idx: 3, tier: 0, x: 558, y: 282, w: 162, h: 114 }, // 宫殿右翼花廊
        { idx: 4, tier: 1, x: 46,  y: 468, w: 164, h: 114 }, // 左下甜品草坪
        { idx: 5, tier: 1, x: 288, y: 496, w: 164, h: 114 }, // 正前游园主道
        { idx: 6, tier: 1, x: 530, y: 468, w: 164, h: 114 }  // 右下香薰花坛
      ],
      // ④ 星穹中央CBD：云巅白金星仪圣殿加冕中轴，双翼阶梯财阀摩天楼 + 下层星港三联露台
      skyline: [
        { idx: 0, tier: 0, x: 30,  y: 184, w: 166, h: 116 }, // 左翼云端高定塔
        { idx: 1, tier: 0, x: 544, y: 184, w: 166, h: 116 }, // 右翼云端温泉塔
        { idx: 2, tier: 0, x: 18,  y: 340, w: 164, h: 114 }, // 左翼星轨巨蛋
        { idx: 3, tier: 0, x: 558, y: 340, w: 164, h: 114 }, // 右翼星尘影院
        { idx: 4, tier: 1, x: 40,  y: 498, w: 164, h: 114 }, // 左下星港料亭
        { idx: 5, tier: 1, x: 288, y: 508, w: 164, h: 114 }, // 正中白金双子港
        { idx: 6, tier: 1, x: 536, y: 498, w: 164, h: 114 }  // 右下电竞主场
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
    for (var pi = 0; pi < 36; pi++) {
      petals.push({
        x: Math.random() * W, y: Math.random() * H,
        vx: -10 - Math.random() * 14, vy: 12 + Math.random() * 16,
        sz: 2.6 + Math.random() * 3.2,
        rot: Math.random() * Math.PI * 2, vrot: (Math.random() - 0.5) * 3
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

    function hitInteractive(clientX, clientY, distId) {
      if (!canvas) return null;
      var rect = canvas.getBoundingClientRect();
      var cx = ((clientX - rect.left) / rect.width) * W;
      var cy = ((clientY - rect.top) / rect.height) * H;
      var i;
      // 1. 优先命中顾客心愿气泡
      for (i = walkers.length - 1; i >= 0; i--) {
        var wk = walkers[i];
        if (!wk.wish) continue;
        var bx = wk.x, by = wk.y - 40;
        if (Math.abs(cx - bx) <= 42 && cy >= by - 26 && cy <= wk.y + 18) {
          var wsh = wk.wish;
          wk.wish = null;
          wk.happyUntil = performance.now() / 1000 + 1.5;
          spawnBurst(bx, by, wsh.col);
          return { type: 'wish', x: bx, y: by, clientX: clientX, clientY: clientY, wish: wsh, isPet: wk.isPet };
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
      var oc = w.document.createElement('canvas');
      oc.width = 420; oc.height = 360;
      var octx = oc.getContext('2d');
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'high';
      octx.drawImage(img, 0, 0, 420, 360);
      // 真实手游离屏环境光统一着色（Ambient Color Grading Pass），让建筑贴图完美吃进当前街区天色！
      var glaze = distId === 'akiba'
        ? 'rgba(42, 34, 118, 0.30)'
        : distId === 'lantern'
          ? 'rgba(255, 206, 162, 0.14)'
          : distId === 'skyline'
            ? 'rgba(255, 224, 148, 0.20)'
            : distId === 'harajuku'
              ? 'rgba(248, 214, 255, 0.14)'
              : 'rgba(255, 206, 198, 0.11)';
      octx.globalCompositeOperation = 'source-atop';
      octx.fillStyle = glaze;
      octx.fillRect(0, 0, 420, 360);
      octx.globalCompositeOperation = 'source-over';
      tintCache[key] = oc;
      return oc;
    }

    function drawShopBuilding(sh, sst, r, catMap, nowSec, isNight, distUnlocked) {
      var cx = r.x + r.w / 2;
      // 柔和接地投影 + 街区环境光地面反光晕染（让建筑真正融入夜晚霓虹湿地 / 金色大理石 / 阳光花园！）
      var distId = (getStateFn() && getStateFn().currentDistrict) || 'sakura';
      if (distId === 'akiba' && sst.owned) {
        var neonG = ctx.createRadialGradient(cx, r.y + r.h + 4, 12, cx, r.y + r.h + 4, r.w * 0.62);
        neonG.addColorStop(0, r.idx % 2 === 0 ? 'rgba(56,189,248,0.34)' : 'rgba(244,114,182,0.34)');
        neonG.addColorStop(1, 'rgba(56,189,248,0)');
        ctx.fillStyle = neonG;
        ctx.beginPath(); ctx.ellipse(cx, r.y + r.h + 4, r.w * 0.62, 18, 0, 0, Math.PI * 2); ctx.fill();
      } else if (distId === 'skyline' && sst.owned) {
        var goldG = ctx.createRadialGradient(cx, r.y + r.h + 2, 10, cx, r.y + r.h + 2, r.w * 0.56);
        goldG.addColorStop(0, 'rgba(251,191,36,0.28)');
        goldG.addColorStop(1, 'rgba(251,191,36,0)');
        ctx.fillStyle = goldG;
        ctx.beginPath(); ctx.ellipse(cx, r.y + r.h + 2, r.w * 0.56, 15, 0, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = isNight ? 'rgba(8,10,28,0.48)' : 'rgba(92,54,84,0.24)';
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
        var price = sh.buyCost >= 1e8 ? +(sh.buyCost/1e8).toFixed(2)+'亿' :
          sh.buyCost >= 1e4 ? +(sh.buyCost/1e4).toFixed(2)+'万' : sh.buyCost;
        ctx.fillText(distUnlocked ? (ready ? '可开业 · ' : '开业 ') + price + ' 金' : '街区待解锁', cx, r.y + r.h - 11);
        return;
      }

      // 绘制真正手绘二次元透明底店铺建筑立绘（assets/tycoon/shop_<arch>.png）！
      var arch = sh.arch || 'machiya';
      var spRec = getImg('assets/tycoon/shop_' + arch + '.png');
      var drawW = r.w + 26;
      var drawH = Math.round(drawW * (240 / 280));
      var drawX = cx - drawW / 2;
      var drawY = r.y + r.h - drawH + 8;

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

      // 精致悬浮店名小牌（高清无锯齿锐利字体）
      var nameW = Math.min(r.w + 14, Math.max(98, sh.name.length * 12.5 + 22));
      roundBox(ctx, cx - nameW / 2, r.y + r.h - 7, nameW, 21, 10.5, 'rgba(255,255,255,0.96)', sh.roof, 1.8);
      ctx.fillStyle = '#2b2342';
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
      if (hawkCd <= 0) {
        var hBob = Math.sin(nowSec * 5 + r.idx) * 1.8;
        roundBox(ctx, r.x + 2, drawY + 5 + hBob, 52, 19, 9.5, '#ff5c8d', '#fff', 1.5);
        ctx.fillStyle = '#fff';
        ctx.font = '700 10px ' + FONT_UI;
        ctx.fillText('📣可揽客', r.x + 28, drawY + 18.5 + hBob);
      }
    }

    function drawWalkers(tier, nowSec) {
      for (var i = 0; i < walkers.length; i++) {
        var wlk = walkers[i];
        if (wlk.tier !== tier) continue;
        var happy = wlk.happyUntil > nowSec;
        var hop = happy ? Math.abs(Math.sin(nowSec * 18)) * 7 : Math.abs(Math.sin(wlk.phase)) * 2.8;
        // 脚底小影子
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
          var by = wlk.y - 40 - hop;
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
        } else if (wlk.chat) {
          roundBox(ctx, wlk.x - 26, wlk.y - 34 - hop, 52, 15, 6, 'rgba(255,255,255,0.92)', '#6d557d', 1);
          ctx.fillStyle = '#3b2b52';
          ctx.font = '9.5px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(wlk.chat, wlk.x, wlk.y - 23 - hop);
        }
      }
    }

    function frame(nowMs) {
      if (w.TycoonPlay && w.TycoonPlay.isOpen()) {
        lastMs = raf = 0;
        return;
      }
      if (!canvas || !ctx || !getStateFn) return;
      var dt = lastMs ? Math.min(0.1, (nowMs - lastMs) / 1000) : 0.016;
      lastMs = nowMs;
      var nowSec = nowMs / 1000;
      var S = getStateFn();
      if (!S) { raf = requestAnimationFrame(frame); return; }

      var D = w.TycoonData;
      var fever = S.feverUntil > Date.now();
      var fest = S.activeFestival && S.activeFestival.endAt > Date.now();
      var spdMult = (fever || fest) ? 1.7 : 1;
      var isNight = S.currentDistrict === 'akiba' || S.currentDistrict === 'skyline' || S.currentDistrict === 'lantern';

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
            if (wk.x < 130) { wk.x = 130; wk.dir = 1; }
            else if (wk.x > 534) { wk.x = 534; wk.dir = -1; }
            wk.y = 265 + Math.sin((wk.x - 130) / 404 * Math.PI) * 36 + (wk.idx % 2 ? -5 : 4);
          } else {
            if (wk.x < 85) { wk.x = 85; wk.dir = 1; }
            else if (wk.x > 628) { wk.x = 628; wk.dir = -1; }
            var drift = (wk.idx % 3 - 1) * 4;
            if (wk.x < 249) {
              wk.y = 342 + (249 - wk.x) * 0.11 + drift;
            } else if (wk.x <= 467) {
              wk.y = 342 - Math.sin((wk.x - 249) / 218 * Math.PI) * 24 + drift;
            } else {
              wk.y = 342 + (wk.x - 467) * 0.17 + drift;
            }
          }
        } else if (S.currentDistrict === 'akiba') {
          wk.y = (wk.tier === 0 ? 355 : 445) + Math.sin(wk.x * 0.0085 + wk.idx) * 34;
        } else if (S.currentDistrict === 'harajuku') {
          wk.y = (wk.tier === 0 ? 375 : 595) + Math.sin(wk.x * 0.011) * 42;
        } else if (S.currentDistrict === 'skyline') {
          wk.y = (wk.tier === 0 ? 350 : 480) + Math.cos(wk.x * 0.009) * 28;
        } else {
          wk.y = wk.tier === 0 ? (316 + (wk.idx % 3) * 10) : (590 + (wk.idx % 3) * 12);
        }
        if (wk.wish) {
          wk.wish.ttl -= dt;
          if (wk.wish.ttl <= 0) wk.wish = null;
          else activeWishes++;
        }
      }
      for (i = 0; i < petals.length; i++) {
        var pt = petals[i];
        pt.x += pt.vx * spdMult * dt;
        pt.y += pt.vy * spdMult * dt;
        pt.rot += pt.vrot * dt;
        if (pt.y > H + 10 || pt.x < -10) { pt.x = Math.random() * (W + 80); pt.y = -8; }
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

      // 1. 五大街区各自拥有完全独立手绘的 2.5D 商业街底图（已预加载，零串图闪烁）
      var mapFiles = {
        sakura: 'assets/tycoon/town_sakura_map.jpg',
        akiba: 'assets/tycoon/town_akiba_map.jpg',
        harajuku: 'assets/tycoon/town_harajuku_map.jpg',
        skyline: 'assets/tycoon/town_skyline_map.jpg',
        lantern: 'assets/tycoon/water-street.png'
      };
      var mapRec = getImg(mapFiles[S.currentDistrict] || mapFiles.sakura);
      if (mapRec && mapRec.ok) {
        var mw = mapRec.img.naturalWidth || mapRec.img.width || 1024;
        var mh = mapRec.img.naturalHeight || mapRec.img.height || 1024;
        var scaleM = Math.max(W / mw, H / mh);
        var swM = W / scaleM, shM = H / scaleM;
        var sxM = (mw - swM) / 2, syM = (mh - shM) / 2;
        ctx.drawImage(mapRec.img, sxM, syM, swM, shM, 0, 0, W, H);
      } else {
        var gFallback = ctx.createLinearGradient(0, 0, 0, H);
        gFallback.addColorStop(0, isNight ? '#1e1b4b' : '#93c5fd');
        gFallback.addColorStop(0.45, isNight ? '#581c87' : '#fde2f3');
        gFallback.addColorStop(1, isNight ? '#0f172a' : '#f3dfd4');
        ctx.fillStyle = gFallback;
        ctx.fillRect(0, 0, W, H);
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

        // 地面旋转金色光环与华丽底座晕染
        ctx.save();
        var auraR = wSlot.w * (isBuilt ? (0.64 + wLv * 0.045) : 0.56);
        var grd = ctx.createRadialGradient(wcx, baseY, 12, wcx, baseY, auraR);
        grd.addColorStop(0, isBuilt ? wd.glow : 'rgba(253, 224, 71, 0.22)');
        grd.addColorStop(0.65, isBuilt ? 'rgba(253, 224, 71, 0.16)' : 'rgba(253, 224, 71, 0.08)');
        grd.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grd;
        ctx.beginPath();
        ctx.ellipse(wcx, baseY, auraR, auraR * 0.28, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = isBuilt ? 'rgba(253, 224, 71, 0.72)' : 'rgba(253, 224, 71, 0.45)';
        ctx.lineWidth = isBuilt ? 2.2 : 1.5;
        ctx.setLineDash(isBuilt ? [10, 6] : [6, 6]);
        ctx.lineDashOffset = -nowSec * (isBuilt ? 22 : 12);
        ctx.beginPath();
        ctx.ellipse(wcx, baseY, wSlot.w * 0.50, 17, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        ctx.fillStyle = 'rgba(20, 12, 42, 0.34)';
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

        // 高清 520×520 豪华伟大建筑立绘（比普通店铺高大 1.4×，视觉统御整条街道！）
        var spW = getLandmark(wd.tile);
        var drawW = wSlot.w + 30;
        var drawH = Math.round(drawW * 0.96);
        var drawX = wcx - drawW / 2;
        var drawY = baseY - drawH + 10;
        if (spW && spW.ok) {
          ctx.save();
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          if (!isBuilt) ctx.globalAlpha = distUnlocked ? 0.46 : 0.28;
          if (wfx) {
            ctx.translate(wcx, baseY - wlift);
            ctx.scale(wsx, wsy);
            ctx.translate(-wcx, -baseY);
          }
          ctx.drawImage(spW.img, drawX, drawY, drawW, drawH);
          ctx.restore();
        }

        if (isBuilt) {
          var spCnt = 3 + wLv;
          for (var si = 0; si < spCnt; si++) {
            var ph = (nowSec * 0.65 + si / spCnt) % 1;
            var ang = nowSec * 1.4 + si * ((Math.PI * 2) / spCnt);
            var px = wcx + Math.cos(ang) * (wSlot.w * 0.38);
            var py = baseY - 22 - ph * (drawH * 0.78);
            var al = Math.sin(ph * Math.PI) * 0.92;
            ctx.save();
            ctx.globalAlpha = al;
            ctx.fillStyle = si % 2 === 0 ? '#fef08a' : '#ffffff';
            ctx.beginPath();
            ctx.arc(px, py, 2.2 + (wLv >= 4 ? 1.0 : 0), 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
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
        roundBox(ctx, wcx - nw / 2, baseY - 8, nw, 24, 12, isBuilt ? 'rgba(255, 250, 235, 0.98)' : 'rgba(255, 248, 240, 0.90)', isBuilt ? '#f59e0b' : wd.accent, 2.2);
        ctx.fillStyle = '#3b1d5a';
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

          var spL = getLandmark(lm.arch);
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
      } else {
        var distUnlocked = !!S.unlockedDist[S.currentDistrict];
        var curSlots = getSlots(S.currentDistrict);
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
            drawWalkers(0, nowSec);
            drewT0 = true;
          }
          if (drawList[i].type === 'wonder') {
            drawDistrictWonder(drawList[i].distId, drawList[i].wLv, drawList[i].slot, nowSec, distUnlocked);
          } else {
            drawShopBuilding(drawList[i].sh, S.shops[drawList[i].sh.id] || { owned: false, level: 0, staffIds: [] }, drawList[i].slot, catMap, nowSec, isNight, distUnlocked);
          }
        }
        if (!drewT0) drawWalkers(0, nowSec);
        drawWalkers(1, nowSec);
      }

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
      // Fever 模式画布柔光氛围叠加
      if (fever) {
        var fPulse = 0.08 + Math.sin(nowSec * 6) * 0.04;
        var fg = ctx.createRadialGradient(W / 2, H / 2, W * 0.28, W / 2, H / 2, W * 0.68);
        fg.addColorStop(0, 'rgba(255,220,100,0)');
        fg.addColorStop(1, 'rgba(255,105,180,' + fPulse.toFixed(3) + ')');
        ctx.fillStyle = fg;
        ctx.fillRect(0, 0, W, H);
      }
      // 四大街区专属环境粒子：樱花瓣 / 秋叶原霓虹像素光点 / 原宿马卡龙彩带纸屑 / 星穹金色星芒！
      for (i = 0; i < petals.length; i++) {
        var p = petals[i];
        ctx.save();
        ctx.translate(p.x, p.y);
        if (S.currentDistrict === 'akiba') {
          var neonCol = (i % 3 === 0) ? '#38bdf8' : (i % 3 === 1) ? '#f472b6' : '#a855f7';
          ctx.fillStyle = neonCol;
          ctx.shadowColor = neonCol;
          ctx.shadowBlur = 8;
          ctx.fillRect(-p.sz * 0.65, -p.sz * 0.65, p.sz * 1.3, p.sz * 1.3);
        } else if (S.currentDistrict === 'harajuku') {
          ctx.rotate(p.rot);
          var popCols = ['#f472b6', '#c084fc', '#34d399', '#fbbf24'];
          ctx.fillStyle = popCols[i % popCols.length];
          ctx.fillRect(-p.sz * 1.2, -p.sz * 0.45, p.sz * 2.4, p.sz * 0.9);
        } else if (S.currentDistrict === 'lantern') {
          var twL = 0.65 + Math.sin(nowSec * 3.5 + i) * 0.35;
          ctx.globalAlpha = twL;
          ctx.fillStyle = (i % 3 === 0) ? '#f9a8d4' : '#fde047';
          ctx.shadowColor = '#f59e0b';
          ctx.shadowBlur = 10;
          ctx.beginPath(); ctx.ellipse(0, 0, p.sz * 0.9, p.sz * 1.25, 0, 0, Math.PI * 2); ctx.fill();
        } else if (S.currentDistrict === 'skyline') {
          var tw = 0.55 + Math.sin(nowSec * 5 + i) * 0.45;
          ctx.globalAlpha = tw;
          ctx.fillStyle = '#fef08a';
          ctx.beginPath();
          ctx.moveTo(0, -p.sz * 1.4); ctx.lineTo(p.sz * 0.4, -p.sz * 0.4);
          ctx.lineTo(p.sz * 1.4, 0); ctx.lineTo(p.sz * 0.4, p.sz * 0.4);
          ctx.lineTo(0, p.sz * 1.4); ctx.lineTo(-p.sz * 0.4, p.sz * 0.4);
          ctx.lineTo(-p.sz * 1.4, 0); ctx.lineTo(-p.sz * 0.4, -p.sz * 0.4);
          ctx.closePath(); ctx.fill();
        } else {
          ctx.rotate(p.rot);
          ctx.fillStyle = (fever || fest) ? 'rgba(251,191,36,0.92)' : 'rgba(255,143,179,0.90)';
          ctx.beginPath(); ctx.ellipse(0, 0, p.sz * 1.1, p.sz * 0.55, 0, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }
      for (i = 0; i < floaters.length; i++) {
        var fl = floaters[i];
        ctx.save();
        ctx.globalAlpha = Math.min(1, fl.life);
        ctx.font = 'bold 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3.5;
        ctx.strokeText(fl.txt, fl.x, fl.y);
        ctx.fillStyle = fl.col;
        ctx.fillText(fl.txt, fl.x, fl.y);
        ctx.restore();
      }

      raf = requestAnimationFrame(frame);
    }

    return {
      mount: function (cvs, getter) {
        canvas = cvs;
        ctx = cvs ? cvs.getContext('2d') : null;
        if (canvas && ctx) {
          // 强制启用 2×~2.5× 视网膜高清渲染缓冲，彻底解决手机端画布字体发虚发糊问题！
          var dpr = Math.min(2.5, Math.max(2, w.devicePixelRatio || 2));
          canvas.width = Math.round(W * dpr);
          canvas.height = Math.round(H * dpr);
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
        // 只预取当前街区，夜巡全屏时暂停背后的画布。
        if (getter().currentDistrict === 'lantern') getImg(buildingAtlas);
        getStateFn = getter;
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
        return (r.x + r.w / 2) / W;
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
