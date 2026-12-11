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

  function hashStr(s) {
    var h = 2166136261, i, str = String(s || '');
    for (i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  var ALL_FAMS = ['ChatGPT', 'Claude', 'DeepSeek', 'Doubao', 'GPT', 'Gemini', 'Qwen'];

  function resolveCardWaifu(m) {
    if (!m) return { fam: 'Gemini', pxFile: 'gemini-SSR-01', skinName: '双星占卜师', famTitle: '星语猫姬' };
    var G = w.Game;
    var fam = (G && G.pxFamily) ? G.pxFamily(m) : '';
    var px = (G && G.pxCard) ? G.pxCard(m) : null;
    if (fam && px && px.f) {
      return { fam: fam, pxFile: px.f, skinName: px.n || m.name, famTitle: (w.PX_CHAR && w.PX_CHAR[fam]) || fam };
    }
    var h = hashStr(m.key || m.name);
    var pickFam = fam || ALL_FAMS[h % ALL_FAMS.length];
    var pool = w.PX_POOL && w.PX_POOL[pickFam];
    var rar = m.rarity || 'R';
    var arr = (pool && (pool[rar] || pool.R)) || [{ f: 'gemini-R-01', n: '星图学徒' }];
    var chosen = arr[(h >>> 4) % arr.length];
    return { fam: pickFam, pxFile: chosen.f, skinName: chosen.n, famTitle: (w.PX_CHAR && w.PX_CHAR[pickFam]) || pickFam };
  }

  function pxUrl(pxFile) { return 'assets/px/' + pxFile + '.png'; }

  // 浅色晴空风股票走势图
  function drawStockChart(canvas, stockDef, st, profitThreshold) {
    if (!canvas || !stockDef || !st) return;
    var ctx = canvas.getContext('2d');
    var W = canvas.width, H = canvas.height;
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
    'gemini-R-01', 'deepseek-R-01', 'doubao-R-02', 'claude-R-03',
    'chatgpt-R-03', 'qwen-R-01', 'gpt-R-01', 'gemini-SR-03',
    'doubao-SR-01', 'qwen-SR-01'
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
    // 7 个精品商铺位：上层景观露台 3 家旗舰大店 + 下层主步行街 4 家热闹临街铺
    var slots = [
      // 上层露台街（3家）
      { idx: 0, tier: 0, x: 54,  y: 170, w: 174, h: 122 },
      { idx: 1, tier: 0, x: 282, y: 170, w: 174, h: 122 },
      { idx: 2, tier: 0, x: 510, y: 170, w: 174, h: 122 },
      // 下层主步行街（4家）
      { idx: 3, tier: 1, x: 24,  y: 446, w: 162, h: 118 },
      { idx: 4, tier: 1, x: 202, y: 446, w: 162, h: 118 },
      { idx: 5, tier: 1, x: 380, y: 446, w: 162, h: 118 },
      { idx: 6, tier: 1, x: 558, y: 446, w: 162, h: 118 }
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
      // 2. 命中商铺建筑或空地招租牌（直接弹出经营/建设抽屉！）
      var D = w.TycoonData;
      var dShops = D.SHOPS.filter(function (s) { return s.district === distId; });
      for (i = 0; i < slots.length; i++) {
        var r = slots[i];
        if (cx >= r.x - 4 && cx <= r.x + r.w + 4 && cy >= r.y - 10 && cy <= r.y + r.h + 6 && dShops[i]) {
          return { type: 'shop', x: r.x, y: r.y, w: r.w, h: r.h, clientX: clientX, clientY: clientY, shop: dShops[i] };
        }
      }
      return null;
    }

    function hitShop(clientX, clientY, distId) {
      var h = hitInteractive(clientX, clientY, distId);
      return (h && h.type === 'shop') ? h : null;
    }

    function drawShopBuilding(sh, sst, r, catMap, nowSec, isNight, distUnlocked) {
      var ink = '#3c2a4d';
      // 柔和接地投影（带暖色环境阴影）
      ctx.fillStyle = isNight ? 'rgba(6,8,24,0.50)' : 'rgba(118,68,98,0.20)';
      ctx.beginPath();
      ctx.ellipse(r.x + r.w / 2, r.y + r.h + 1, r.w * 0.52, 9, 0, 0, Math.PI * 2);
      ctx.fill();

      if (!sst.owned) {
        roundBox(ctx, r.x + 8, r.y + r.h - 38, r.w - 16, 34, 8, isNight ? 'rgba(30,36,68,0.85)' : '#f5e2cf', isNight ? '#6366f1' : '#c09572', 1.8);
        for (var fx = r.x + 20; fx < r.x + r.w - 16; fx += 20) {
          ctx.fillStyle = isNight ? '#4f5d9e' : '#d7ae89';
          ctx.fillRect(fx, r.y + r.h - 42, 5, 38);
        }
        roundBox(ctx, r.x + 14, r.y + 34, r.w - 28, 46, 12, isNight ? '#1e2444' : '#fffdf9', isNight ? '#818cf8' : '#e5b394', 2);
        ctx.fillStyle = isNight ? '#f8fafc' : '#3b2b52';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(sh.name, r.x + r.w / 2, r.y + 54);
        ctx.font = 'bold 10.5px sans-serif';
        ctx.fillStyle = distUnlocked ? '#ec4899' : '#94a3b8';
        ctx.fillText(distUnlocked ? '🔨 点此盘下开业' : '🔒 解锁街区后可建', r.x + r.w / 2, r.y + 71);
        return;
      }

      var arch = sh.arch || 'machiya';
      var prop = sh.prop || '🌸';
      var cx = r.x + r.w / 2;

      // ========== 按 8 大特色建筑造型差异化绘制，彻底告别千篇一律板房！ ==========
      if (arch === 'machiya') {
        // 1) 京都和风町家/茶寮：深木框架 + 飞檐翘角瓦顶 + 暖光障子格窗 + 门前竹盆景
        roundBox(ctx, r.x + 8, r.y + 28, r.w - 16, r.h - 28, 6, '#fdf6ec', ink, 2);
        // 翘角飞檐屋顶
        ctx.beginPath();
        ctx.moveTo(r.x - 6, r.y + 30);
        ctx.quadraticCurveTo(r.x + 14, r.y + 18, r.x + 22, r.y + 4);
        ctx.lineTo(r.x + r.w - 22, r.y + 4);
        ctx.quadraticCurveTo(r.x + r.w - 14, r.y + 18, r.x + r.w + 6, r.y + 30);
        ctx.closePath();
        ctx.fillStyle = sh.roof;
        ctx.fill();
        ctx.strokeStyle = ink; ctx.lineWidth = 2; ctx.stroke();
        // 金色屋脊饰
        roundBox(ctx, cx - 26, r.y, 52, 7, 3, '#fde047', ink, 1.4);
        // 木格障子暖窗
        roundBox(ctx, r.x + 14, r.y + 58, r.w - 28, r.h - 62, 5, '#fef3c7', '#78350f', 1.6);
        ctx.strokeStyle = 'rgba(120,53,15,0.28)'; ctx.lineWidth = 1.2;
        for (var gx = r.x + 32; gx < r.x + r.w - 20; gx += 22) {
          ctx.beginPath(); ctx.moveTo(gx, r.y + 58); ctx.lineTo(gx, r.y + r.h - 4); ctx.stroke();
        }
        // 日式木牌竖匾 + 竹盆栽
        roundBox(ctx, r.x + 14, r.y + 33, r.w - 28, 21, 5, sh.sign, ink, 1.5);
        roundBox(ctx, r.x + 1, r.y + r.h - 24, 13, 20, 4, '#a16207', ink, 1.2);
        ctx.fillStyle = '#22c55e';
        ctx.beginPath(); ctx.arc(r.x + 7, r.y + r.h - 28, 9, 0, Math.PI * 2); ctx.fill();
      } else if (arch === 'konbini') {
        // 2) 现代日式24H便利店/潮店：平顶三色LED灯带 + 自动玻璃门 + 门侧自动贩卖机
        roundBox(ctx, r.x + 4, r.y + 18, r.w - 22, r.h - 18, 6, '#ffffff', ink, 2);
        // 三色经典便利店顶梁灯带
        ctx.fillStyle = sh.roof; ctx.fillRect(r.x + 5, r.y + 19, r.w - 24, 10);
        ctx.fillStyle = '#fbbf24'; ctx.fillRect(r.x + 5, r.y + 29, r.w - 24, 4);
        ctx.fillStyle = '#fb7185'; ctx.fillRect(r.x + 5, r.y + 33, r.w - 24, 4);
        // 落地大玻璃自动门
        var kg = ctx.createLinearGradient(0, r.y + 58, 0, r.y + r.h - 4);
        kg.addColorStop(0, '#e0f2fe'); kg.addColorStop(1, '#fef9c3');
        roundBox(ctx, r.x + 10, r.y + 58, r.w - 34, r.h - 62, 5, kg, '#0284c7', 1.6);
        // 自动门中缝
        ctx.strokeStyle = '#0284c7'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(r.x + (r.w - 14) / 2, r.y + 58); ctx.lineTo(r.x + (r.w - 14) / 2, r.y + r.h - 4); ctx.stroke();
        // 右侧亮灯自动贩卖机！
        roundBox(ctx, r.x + r.w - 17, r.y + r.h - 48, 17, 46, 4, '#38bdf8', ink, 1.5);
        ctx.fillStyle = '#fff'; ctx.fillRect(r.x + r.w - 14, r.y + r.h - 43, 11, 22);
        ctx.fillStyle = '#fb7185'; ctx.fillRect(r.x + r.w - 13, r.y + r.h - 40, 9, 4);
        ctx.fillStyle = '#4ade80'; ctx.fillRect(r.x + r.w - 13, r.y + r.h - 33, 9, 4);
        ctx.fillStyle = '#1e293b'; ctx.fillRect(r.x + r.w - 14, r.y + r.h - 14, 11, 8);
        roundBox(ctx, r.x + 10, r.y + 39, r.w - 34, 17, 4, sh.sign, ink, 1.3);
      } else if (arch === 'cart') {
        // 3) 萌系移动餐车/祭典屋台：圆弧车身 + 彩条波浪遮阳棚 + 车轮 + 巨型屋顶美食招牌！
        roundBox(ctx, r.x + 10, r.y + 42, r.w - 20, r.h - 50, 14, '#fff8f3', ink, 2);
        // 下半部马卡龙车裙
        roundBox(ctx, r.x + 11, r.y + r.h - 34, r.w - 22, 26, 8, sh.roof, ink, 1.6);
        // 可爱双车轮
        ctx.fillStyle = '#334155';
        ctx.beginPath(); ctx.arc(r.x + 34, r.y + r.h - 6, 11, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(r.x + r.w - 34, r.y + r.h - 6, 11, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fde047';
        ctx.beginPath(); ctx.arc(r.x + 34, r.y + r.h - 6, 4.5, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(r.x + r.w - 34, r.y + r.h - 6, 4.5, 0, Math.PI * 2); ctx.fill();
        // 波浪条纹遮阳棚
        var cs = 6, cw = (r.w - 12) / cs;
        for (var ci = 0; ci < cs; ci++) {
          roundBox(ctx, r.x + 6 + ci * cw, r.y + 26, cw + 1, 18, 6, ci % 2 === 0 ? sh.roof : '#ffffff', ink, 1.4);
        }
        // 餐车点单窗台
        roundBox(ctx, r.x + 18, r.y + 52, r.w - 36, 40, 8, '#fef3c7', ink, 1.5);
        roundBox(ctx, r.x + 16, r.y + 88, r.w - 32, 7, 3, '#f59e0b', ink, 1.3);
        roundBox(ctx, r.x + 16, r.y + 46, r.w - 32, 18, 6, sh.sign, ink, 1.4);
      } else if (arch === 'patisserie') {
        // 4) 欧风二次元洋果子/女仆咖啡屋：奶油花边穹顶 + 拱形落地橱窗 + 户外咖啡遮阳伞
        roundBox(ctx, r.x + 8, r.y + 26, r.w - 16, r.h - 26, 12, '#fff9fc', ink, 2);
        // 奶油圆弧穹顶
        ctx.beginPath();
        ctx.moveTo(r.x + 4, r.y + 30);
        ctx.quadraticCurveTo(cx, r.y - 6, r.x + r.w - 4, r.y + 30);
        ctx.closePath();
        ctx.fillStyle = sh.roof; ctx.fill();
        ctx.strokeStyle = ink; ctx.lineWidth = 2; ctx.stroke();
        // 白色奶油波浪边
        for (var bi = 0; bi < 7; bi++) {
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(r.x + 15 + bi * ((r.w - 30) / 6), r.y + 31, 6.5, 0, Math.PI * 2);
          ctx.fill();
        }
        // 拱形大玻璃橱窗
        ctx.beginPath();
        ctx.moveTo(r.x + 18, r.y + r.h - 5);
        ctx.lineTo(r.x + 18, r.y + 72);
        ctx.arc(cx, r.y + 72, r.w / 2 - 18, Math.PI, 0);
        ctx.lineTo(r.x + r.w - 18, r.y + r.h - 5);
        ctx.closePath();
        ctx.fillStyle = '#fef3c7'; ctx.fill();
        ctx.strokeStyle = sh.roof; ctx.lineWidth = 2; ctx.stroke();
        roundBox(ctx, r.x + 14, r.y + 36, r.w - 28, 19, 8, sh.sign, ink, 1.4);
      } else if (arch === 'izakaya') {
        // 5) 炙烧拉面馆/居酒屋：重檐人字木屋顶 + 双侧发光赤提灯 + 深色暖帘 + 袅袅热气！
        roundBox(ctx, r.x + 8, r.y + 30, r.w - 16, r.h - 30, 5, '#451a03', ink, 2);
        // 人字破风瓦顶
        ctx.beginPath();
        ctx.moveTo(r.x - 4, r.y + 32);
        ctx.lineTo(cx, r.y + 2);
        ctx.lineTo(r.x + r.w + 4, r.y + 32);
        ctx.closePath();
        ctx.fillStyle = sh.roof; ctx.fill();
        ctx.strokeStyle = ink; ctx.lineWidth = 2; ctx.stroke();
        // 暖光内部吧台
        roundBox(ctx, r.x + 16, r.y + 62, r.w - 32, r.h - 66, 6, '#fde68a', '#78350f', 1.6);
        // 双侧发光红灯笼（赤提灯）
        var lGlow1 = ctx.createRadialGradient(r.x + 8, r.y + 54, 2, r.x + 8, r.y + 54, 16);
        lGlow1.addColorStop(0, 'rgba(239,68,68,0.65)'); lGlow1.addColorStop(1, 'rgba(239,68,68,0)');
        ctx.fillStyle = lGlow1; ctx.beginPath(); ctx.arc(r.x + 8, r.y + 54, 16, 0, Math.PI * 2); ctx.fill();
        roundBox(ctx, r.x + 2, r.y + 44, 12, 18, 6, '#ef4444', ink, 1.3);
        roundBox(ctx, r.x + r.w - 14, r.y + 44, 12, 18, 6, '#ef4444', ink, 1.3);
        // 袅袅上升拉面热气
        ctx.strokeStyle = 'rgba(255,255,255,0.65)'; ctx.lineWidth = 1.6;
        for (var sm = 0; sm < 2; sm++) {
          var sy = r.y + 12 - ((nowSec * 14 + sm * 9) % 16);
          ctx.beginPath(); ctx.arc(cx - 18 + sm * 36, sy, 4, 0, Math.PI * 1.4); ctx.stroke();
        }
        roundBox(ctx, r.x + 14, r.y + 35, r.w - 28, 21, 6, sh.sign, '#fde047', 1.5);
      } else if (arch === 'cyber') {
        // 6) 秋叶原霓虹电玩/扭蛋/VR城：深蓝赛博玻璃幕墙 + 屋顶发光LED大屏 + 侧边霓虹竖灯条
        roundBox(ctx, r.x + 6, r.y + 24, r.w - 12, r.h - 24, 8, '#1e1b4b', '#38bdf8', 2);
        // 屋顶立体LED全息大屏
        roundBox(ctx, r.x + 14, r.y + 2, r.w - 28, 22, 6, sh.roof, '#fff', 1.6);
        // 侧边霓虹灯柱
        ctx.fillStyle = '#f472b6'; ctx.fillRect(r.x + 9, r.y + 28, 4, r.h - 32);
        ctx.fillStyle = '#38bdf8'; ctx.fillRect(r.x + r.w - 13, r.y + 28, 4, r.h - 32);
        // 赛博荧光橱窗
        var cg = ctx.createLinearGradient(0, r.y + 56, 0, r.y + r.h - 6);
        cg.addColorStop(0, '#312e81'); cg.addColorStop(1, sh.roof + '99');
        roundBox(ctx, r.x + 16, r.y + 56, r.w - 32, r.h - 62, 7, cg, '#7dd3fc', 1.5);
        roundBox(ctx, r.x + 16, r.y + 30, r.w - 32, 21, 6, sh.sign, '#38bdf8', 1.4);
      } else if (arch === 'atelier') {
        // 7) 时尚高定/漫画/黑胶买手馆：法式拱廊 + 镀金橱窗柱 + 屋顶皇冠花窗
        roundBox(ctx, r.x + 6, r.y + 20, r.w - 12, r.h - 20, 10, '#fffbfe', ink, 2);
        roundBox(ctx, r.x + 2, r.y + 12, r.w - 4, 14, 7, sh.roof, ink, 1.8);
        // 镀金立柱
        ctx.fillStyle = '#fde047';
        ctx.fillRect(r.x + 12, r.y + 54, 5, r.h - 58);
        ctx.fillRect(r.x + r.w - 17, r.y + 54, 5, r.h - 58);
        roundBox(ctx, r.x + 20, r.y + 56, r.w - 40, r.h - 62, 9, '#fef9c3', sh.roof, 1.8);
        roundBox(ctx, r.x + 14, r.y + 31, r.w - 28, 20, 7, sh.sign, '#fde047', 1.5);
      } else {
        // 8) tower（巨蛋/双子塔终极地标）：阶梯水晶玻璃塔 + 顶部发光皇冠双尖塔 + 旋转光环！
        roundBox(ctx, r.x + 6, r.y + 22, r.w - 12, r.h - 22, 10, '#fffdf5', '#d97706', 2.2);
        // 双尖塔冠
        ctx.beginPath();
        ctx.moveTo(r.x + 22, r.y + 22); ctx.lineTo(r.x + 38, r.y - 6); ctx.lineTo(r.x + 54, r.y + 22);
        ctx.moveTo(r.x + r.w - 54, r.y + 22); ctx.lineTo(r.x + r.w - 38, r.y - 6); ctx.lineTo(r.x + r.w - 22, r.y + 22);
        ctx.fillStyle = sh.roof; ctx.fill(); ctx.strokeStyle = ink; ctx.lineWidth = 1.8; ctx.stroke();
        // 金色玻璃幕墙
        var tg = ctx.createLinearGradient(0, r.y + 56, 0, r.y + r.h - 6);
        tg.addColorStop(0, '#fef08a'); tg.addColorStop(1, '#38bdf8');
        roundBox(ctx, r.x + 14, r.y + 56, r.w - 28, r.h - 62, 9, tg, '#f59e0b', 1.8);
        roundBox(ctx, r.x + 12, r.y + 30, r.w - 24, 21, 7, sh.sign, '#fde047', 1.6);
      }

      // 屋顶醒目专属主题徽章（一眼分辨每家店！）
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = sh.roof;
      ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(cx, r.y + 8, 13, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#2b2342';
      ctx.font = prop.length > 2 ? 'bold 8.5px sans-serif' : '13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(prop, cx, r.y + 12.5);
      ctx.restore();

      // 统一清晰店名文字
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      var signY = arch === 'cart' ? (r.y + 58) : arch === 'konbini' ? (r.y + 51) : (r.y + 45);
      ctx.fillText(sh.name, arch === 'konbini' ? (cx - 7) : cx, signY);

      // 驻店看板娘立绘
      var staffKeys = (sst.staffIds || []).filter(Boolean);
      var drawPxs = [];
      for (var ki = 0; ki < staffKeys.length && drawPxs.length < 2; ki++) {
        var cm = catMap[staffKeys[ki]];
        if (cm) drawPxs.push(resolveCardWaifu(cm).pxFile);
      }
      if (!drawPxs.length && sh.showcasePx) drawPxs.push(sh.showcasePx);
      for (var di = 0; di < drawPxs.length; di++) {
        var sRec = getImg(pxUrl(drawPxs[di]));
        if (sRec && sRec.ok) {
          var bob = Math.sin(nowSec * 3.8 + di + r.idx) * 2;
          var basePx = arch === 'konbini' ? (cx - 7) : cx;
          var pxX = drawPxs.length === 1 ? (basePx - 22) : (basePx - 42 + di * 44);
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(sRec.img, pxX, r.y + r.h - 50 + bob, 44, 44);
          ctx.restore();
        }
      }

      // 等级角标 + 揽客状态角标
      roundBox(ctx, r.x + r.w - 46, r.y - 6, 44, 17, 8.5, sst.level >= 10 ? '#ec4899' : '#2b2342', '#fff', 1.5);
      ctx.fillStyle = '#fde047';
      ctx.font = 'bold 9.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Lv.' + sst.level, r.x + r.w - 24, r.y + 6);

      var hawkCd = (getStateFn().hawkCd && getStateFn().hawkCd[sh.id]) ? Math.ceil((getStateFn().hawkCd[sh.id] - Date.now()) / 1000) : 0;
      if (hawkCd <= 0) {
        var hBob = Math.sin(nowSec * 5 + r.idx) * 1.6;
        roundBox(ctx, r.x + 2, r.y - 6 + hBob, 48, 17, 8.5, '#ff5c8d', '#fff', 1.4);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 9px sans-serif';
        ctx.fillText('📣可揽客', r.x + 26, r.y + 6 + hBob);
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
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.translate(wlk.x, wlk.y - hop);
          if (wlk.dir < 0) ctx.scale(-1, 1);
          ctx.drawImage(imRec.img, -18, -18, 36, 36);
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
      var isNight = S.currentDistrict === 'akiba' || S.currentDistrict === 'skyline';

      var i;
      var activeWishes = 0;
      for (i = 0; i < walkers.length; i++) {
        var wk = walkers[i];
        var wMult = wk.wish ? 0.16 : (wk.happyUntil > nowSec ? 1.55 : 1);
        wk.x += wk.dir * wk.spd * spdMult * wMult * dt;
        wk.phase += dt * 9 * spdMult * (wk.wish ? 0.6 : 1);
        if (wk.dir > 0 && wk.x > W + 26) wk.x = -26;
        if (wk.dir < 0 && wk.x < -26) wk.x = W + 26;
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
          var pick = slots[ownedIdx[Math.floor(Math.random() * ownedIdx.length)]];
          spawnFloater(pick.x + 40 + Math.random() * (pick.w - 80), pick.y + 34, fest ? '🎪祭典爆发!' : fever ? '🔥FEVER!' : '+🪙', fest ? '#ec4899' : '#f59e0b');
        }
      }

      // 1. 顶部晴空/暮色全景背景图（下延至 y=310，通过远景樱花林与霞光雾化自然衔接地面，彻底消除生硬拼接线！）
      var bgFile = isNight ? 'assets/tycoon/akiba_neon_bg.jpg' : 'assets/tycoon/sakura_street_bg.jpg';
      var bgRec = getImg(bgFile);
      if (!bgRec || !bgRec.ok) bgRec = getImg('assets/tycoon/anime_sky_bg.jpg');
      if (bgRec && bgRec.ok) {
        var iw = bgRec.img.naturalWidth || bgRec.img.width || 1600;
        var ih = bgRec.img.naturalHeight || bgRec.img.height || 900;
        var srcH = Math.min(ih, iw * (310 / W));
        var srcY = Math.max(0, (ih - srcH) * 0.36);
        ctx.drawImage(bgRec.img, 0, srcY, iw, srcH, 0, 0, W, 310);
      } else {
        var gSky = ctx.createLinearGradient(0, 0, 0, 310);
        gSky.addColorStop(0, isNight ? '#1e1b4b' : '#7dd3fc');
        gSky.addColorStop(1, isNight ? '#be185d' : '#fce7f3');
        ctx.fillStyle = gSky;
        ctx.fillRect(0, 0, W, 310);
      }
      if (S.currentDistrict === 'harajuku') {
        ctx.fillStyle = 'rgba(216, 180, 254, 0.22)';
        ctx.fillRect(0, 0, W, 310);
      } else if (S.currentDistrict === 'skyline') {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
        ctx.fillRect(0, 0, W, 310);
      }

      // 远景过渡带：柔和霞光雾气 + 连绵远景樱花树丛/绿篱（让天空插画与商业街无缝融为一体！）
      var mist = ctx.createLinearGradient(0, 215, 0, 296);
      mist.addColorStop(0, isNight ? 'rgba(30,24,62,0)' : 'rgba(255,232,226,0)');
      mist.addColorStop(0.65, isNight ? 'rgba(36,28,68,0.72)' : 'rgba(252,228,220,0.78)');
      mist.addColorStop(1, isNight ? '#2a224a' : '#f4dfd5');
      ctx.fillStyle = mist;
      ctx.fillRect(0, 215, W, 82);

      // 远景连绵樱花树篱轮廓
      ctx.fillStyle = isNight ? 'rgba(88, 56, 132, 0.55)' : 'rgba(255, 196, 214, 0.72)';
      for (var hx = -10; hx < W + 30; hx += 34) {
        ctx.beginPath();
        ctx.arc(hx, 268 + Math.sin(hx * 0.08) * 6, 22, 0, Math.PI * 2);
        ctx.fill();
      }
      // 柔和公园矮篱笆线
      ctx.fillStyle = isNight ? '#312b54' : '#a7f3d0';
      ctx.fillRect(0, 270, W, 12);
      ctx.fillStyle = isNight ? '#4c3f7a' : '#6ee7b7';
      ctx.fillRect(0, 270, W, 3);

      // 2. 上层商业露台暖阳石板街（色调呼应晚霞粉金，含透视石砖 + 砌石露台墙 + 路灯）
      var upperGrad = ctx.createLinearGradient(0, 280, 0, 390);
      upperGrad.addColorStop(0, isNight ? '#2c254c' : '#f6e4dc');
      upperGrad.addColorStop(1, isNight ? '#211c3c' : '#ebd3c9');
      ctx.fillStyle = upperGrad;
      ctx.fillRect(0, 280, W, 110);
      ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.06)' : 'rgba(176,118,112,0.22)';
      ctx.lineWidth = 1;
      for (var tx1 = 0; tx1 < W; tx1 += 46) {
        ctx.beginPath(); ctx.moveTo(tx1, 282); ctx.lineTo(tx1 - 18, 390); ctx.stroke();
      }
      // 砌石露台矮墙与铁艺护栏（y: 384 ~ 418）
      ctx.fillStyle = isNight ? '#342c5a' : '#dec0b4';
      ctx.fillRect(0, 384, W, 34);
      ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.10)' : 'rgba(140,88,82,0.22)';
      for (var bx = 0; bx < W; bx += 28) {
        ctx.strokeRect(bx, 392, 28, 12);
        ctx.strokeRect(bx - 14, 404, 28, 12);
      }
      ctx.fillStyle = isNight ? '#38bdf8' : '#fff5f0';
      ctx.fillRect(0, 384, W, 5);
      // 中央宽石阶
      for (var stp = 0; stp < 5; stp++) {
        ctx.fillStyle = stp % 2 === 0 ? (isNight ? '#493f74' : '#f8ece6') : (isNight ? '#3d3564' : '#e8d0c5');
        ctx.fillRect(W / 2 - 58, 384 + stp * 7, 116, 7);
      }

      // 3. 中央樱花喷泉广场 + 下层主步行街（含暖光路灯 + 花坛）
      var lowerGrad = ctx.createLinearGradient(0, 418, 0, H);
      lowerGrad.addColorStop(0, isNight ? '#262044' : '#f7e6de');
      lowerGrad.addColorStop(0.55, isNight ? '#1d1838' : '#efd9ce');
      lowerGrad.addColorStop(1, isNight ? '#15112c' : '#e2c5b8');
      ctx.fillStyle = lowerGrad;
      ctx.fillRect(0, 418, W, H - 418);
      ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.06)' : 'rgba(176,118,112,0.18)';
      for (var tx2 = 0; tx2 < W; tx2 += 52) {
        ctx.beginPath(); ctx.moveTo(tx2, 540); ctx.lineTo(tx2 - 22, H); ctx.stroke();
      }
      // 广场樱花花坛带
      roundBox(ctx, 18, 418, 256, 26, 12, isNight ? '#1e3a4c' : '#bbf7d0', isNight ? '#38bdf8' : '#6ee7b7', 1.6);
      roundBox(ctx, W - 274, 418, 256, 26, 12, isNight ? '#1e3a4c' : '#bbf7d0', isNight ? '#38bdf8' : '#6ee7b7', 1.6);
      // 复古暖光街灯（3盏）
      [146, 370, 594].forEach(function (lx) {
        ctx.fillStyle = '#4c3b6b';
        ctx.fillRect(lx - 2, 344, 4, 42);
        var lg = ctx.createRadialGradient(lx, 342, 2, lx, 342, 20);
        lg.addColorStop(0, 'rgba(254,240,138,0.85)'); lg.addColorStop(1, 'rgba(254,240,138,0)');
        ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(lx, 342, 20, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fffbeb'; ctx.beginPath(); ctx.arc(lx, 342, 5.5, 0, Math.PI * 2); ctx.fill();
      });

      // 挂绳提灯装饰（上层天空）
      ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.28)' : 'rgba(92,58,86,0.35)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      for (i = 0; i < 4; i++) {
        var lx0 = i * 185, lx1 = lx0 + 185;
        ctx.moveTo(lx0, 146);
        ctx.quadraticCurveTo((lx0 + lx1) / 2, 162, lx1, 146);
      }
      ctx.stroke();
      for (var li = 26; li < W - 20; li += 44) {
        var isR = ((li / 44) | 0) % 2 === 0;
        roundBox(ctx, li - 4, 152, 8, 11, 3.5, isR ? '#ff5c8d' : '#fef08a', '#3e2d56', 1.2);
      }

      // 4. 绘制作坊/商铺 + 樱花树 + 喷泉 + 双层行人（严格按纵深从上到下遮挡绘制！）
      var catMap = {};
      if (w.Game && w.Game.catalog) {
        var cl = w.Game.catalog().list || [];
        for (i = 0; i < cl.length; i++) catMap[cl[i].key] = cl[i];
      }
      var distUnlocked = !!S.unlockedDist[S.currentDistrict];

      // 上层樱花树装饰
      drawSakuraTree(ctx, 28, 286, 0.92, isNight, nowSec);
      drawSakuraTree(ctx, 254, 286, 0.85, isNight, nowSec);
      drawSakuraTree(ctx, 482, 286, 0.85, isNight, nowSec);
      drawSakuraTree(ctx, 712, 286, 0.92, isNight, nowSec);

      // 上层 3 家商铺
      for (i = 0; i < 3 && i < dShops.length; i++) {
        drawShopBuilding(dShops[i], S.shops[dShops[i].id] || { owned: false, level: 0, staffIds: [] }, slots[i], catMap, nowSec, isNight, distUnlocked);
      }
      // 上层行人
      drawWalkers(0, nowSec);

      // 中央广场喷泉
      drawFountain(ctx, W / 2, 428, nowSec, isNight);

      // 下层 4 家商铺
      for (i = 3; i < 7 && i < dShops.length; i++) {
        drawShopBuilding(dShops[i], S.shops[dShops[i].id] || { owned: false, level: 0, staffIds: [] }, slots[i], catMap, nowSec, isNight, distUnlocked);
      }
      // 下层街角樱花树
      drawSakuraTree(ctx, 18, 632, 0.78, isNight, nowSec);
      drawSakuraTree(ctx, W - 18, 632, 0.78, isNight, nowSec);
      // 下层行人
      drawWalkers(1, nowSec);

      // 5. 爆发粒子、旋转樱花瓣与飘字
      for (i = 0; i < bursts.length; i++) {
        var bp = bursts[i];
        ctx.save();
        ctx.globalAlpha = Math.max(0, bp.life / 0.68);
        ctx.fillStyle = bp.col;
        ctx.beginPath(); ctx.arc(bp.x, bp.y, 3.6, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      for (i = 0; i < petals.length; i++) {
        var p = petals[i];
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = (fever || fest) ? 'rgba(251,191,36,0.92)' : (isNight ? 'rgba(56,189,248,0.82)' : 'rgba(255,143,179,0.88)');
        ctx.beginPath(); ctx.ellipse(0, 0, p.sz * 1.1, p.sz * 0.55, 0, 0, Math.PI * 2); ctx.fill();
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
        getStateFn = getter;
        if (!raf && ctx) { lastMs = 0; raf = requestAnimationFrame(frame); }
      },
      unmount: function () {
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
        canvas = null; ctx = null;
      },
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
