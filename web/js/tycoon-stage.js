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
      // 接地软投影
      roundBox(ctx, r.x + 2, r.y + r.h - 5, r.w - 4, 12, 6, isNight ? 'rgba(6,8,20,0.48)' : 'rgba(102,60,96,0.18)', null, 0);

      if (!sst.owned) {
        // 温暖木栅栏施工地块 + 招租木牌
        roundBox(ctx, r.x + 8, r.y + r.h - 40, r.w - 16, 36, 8, isNight ? 'rgba(30,36,68,0.85)' : '#f5e2cf', isNight ? '#6366f1' : '#c09572', 1.8);
        for (var fx = r.x + 20; fx < r.x + r.w - 16; fx += 20) {
          ctx.fillStyle = isNight ? '#4f5d9e' : '#d7ae89';
          ctx.fillRect(fx, r.y + r.h - 44, 5, 40);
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

      // 奶油和风建筑墙体
      roundBox(ctx, r.x + 6, r.y + 24, r.w - 12, r.h - 24, 10, '#fffaf5', '#3e2d56', 2);

      // 立体梯形斜坡瓦屋顶
      ctx.beginPath();
      ctx.moveTo(r.x + 12, r.y + 5);
      ctx.lineTo(r.x + r.w - 12, r.y + 5);
      ctx.lineTo(r.x + r.w + 3, r.y + 27);
      ctx.lineTo(r.x - 3, r.y + 27);
      ctx.closePath();
      ctx.fillStyle = sh.roof;
      ctx.fill();
      ctx.strokeStyle = '#3e2d56';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.40)';
      ctx.lineWidth = 1.3;
      for (var rx = r.x + 24; rx < r.x + r.w - 18; rx += 18) {
        ctx.beginPath(); ctx.moveTo(rx, r.y + 7); ctx.lineTo(rx - 3, r.y + 25); ctx.stroke();
      }

      // 立体店名招牌
      roundBox(ctx, r.x + 14, r.y + 31, r.w - 28, 22, 7, sh.sign, '#3e2d56', 1.6);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 11.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(sh.name, r.x + r.w / 2, r.y + 46);

      // 四片日式暖帘（Noren）
      var sc = 4, sw = (r.w - 26) / sc;
      for (var si = 0; si < sc; si++) {
        roundBox(ctx, r.x + 13 + si * sw, r.y + 56, sw - 2, 12, 3.5, si % 2 === 0 ? sh.roof : '#ffe4ef', '#3e2d56', 1.2);
      }

      // 暖光玻璃橱窗（带斜向高光）
      var winGrad = ctx.createLinearGradient(0, r.y + 70, 0, r.y + r.h - 8);
      winGrad.addColorStop(0, '#fffbeb');
      winGrad.addColorStop(1, '#fde68a');
      roundBox(ctx, r.x + 13, r.y + 70, r.w - 26, r.h - 78, 8, winGrad, '#3e2d56', 1.6);
      ctx.fillStyle = 'rgba(255,255,255,0.58)';
      ctx.beginPath();
      ctx.moveTo(r.x + 22, r.y + 72); ctx.lineTo(r.x + 34, r.y + 72);
      ctx.lineTo(r.x + 20, r.y + r.h - 10); ctx.lineTo(r.x + 15, r.y + r.h - 10);
      ctx.closePath(); ctx.fill();

      // 驻店看板娘立绘（最多显示 2 位）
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
          var bob = Math.sin(nowSec * 3.8 + di + r.idx) * 2.2;
          var pxX = drawPxs.length === 1 ? (r.x + r.w / 2 - 23) : (r.x + r.w / 2 - 46 + di * 48);
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(sRec.img, pxX, r.y + r.h - 52 + bob, 46, 46);
          ctx.restore();
        }
      }

      // 顶部悬浮等级牌 & 管理/揽客气泡
      roundBox(ctx, r.x + r.w - 48, r.y - 4, 46, 18, 9, sst.level >= 10 ? '#ec4899' : '#2b2342', '#fff', 1.6);
      ctx.fillStyle = '#fde047';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Lv.' + sst.level, r.x + r.w - 25, r.y + 8.5);

      var hawkCd = (getStateFn().hawkCd && getStateFn().hawkCd[sh.id]) ? Math.ceil((getStateFn().hawkCd[sh.id] - Date.now()) / 1000) : 0;
      if (hawkCd <= 0) {
        var hBob = Math.sin(nowSec * 5 + r.idx) * 1.8;
        roundBox(ctx, r.x + 2, r.y - 4 + hBob, 50, 18, 9, '#ff5c8d', '#fff', 1.5);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 9.5px sans-serif';
        ctx.fillText('📣可揽客', r.x + 27, r.y + 8.5 + hBob);
      } else {
        roundBox(ctx, r.x + 2, r.y - 4, 46, 18, 9, 'rgba(255,255,255,0.90)', '#cbd5e1', 1.3);
        ctx.fillStyle = '#64748b';
        ctx.font = 'bold 9.5px sans-serif';
        ctx.fillText('⚙️管理', r.x + 25, r.y + 8.5);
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

      // 1. 顶部晴空/暮色全景天空（y: 0 ~ 250）
      var bgFile = isNight ? 'assets/tycoon/akiba_neon_bg.jpg' : 'assets/tycoon/sakura_street_bg.jpg';
      var bgRec = getImg(bgFile);
      if (!bgRec || !bgRec.ok) bgRec = getImg('assets/tycoon/anime_sky_bg.jpg');
      if (bgRec && bgRec.ok) {
        var iw = bgRec.img.naturalWidth || bgRec.img.width || 1600;
        var ih = bgRec.img.naturalHeight || bgRec.img.height || 900;
        var srcH = Math.min(ih, iw * (260 / W));
        var srcY = Math.max(0, (ih - srcH) * 0.35);
        ctx.drawImage(bgRec.img, 0, srcY, iw, srcH, 0, 0, W, 260);
      } else {
        var gSky = ctx.createLinearGradient(0, 0, 0, 260);
        gSky.addColorStop(0, isNight ? '#1e1b4b' : '#7dd3fc');
        gSky.addColorStop(1, isNight ? '#be185d' : '#fce7f3');
        ctx.fillStyle = gSky;
        ctx.fillRect(0, 0, W, 260);
      }
      if (S.currentDistrict === 'harajuku') {
        ctx.fillStyle = 'rgba(216, 180, 254, 0.24)';
        ctx.fillRect(0, 0, W, 260);
      } else if (S.currentDistrict === 'skyline') {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
        ctx.fillRect(0, 0, W, 260);
      }

      // 2. 上层商业露台地面 + 栏杆 + 石阶（y: 255 ~ 415）
      var upperGrad = ctx.createLinearGradient(0, 255, 0, 390);
      upperGrad.addColorStop(0, isNight ? '#2a2448' : '#f8ece2');
      upperGrad.addColorStop(1, isNight ? '#1f1b38' : '#edd9cc');
      ctx.fillStyle = upperGrad;
      ctx.fillRect(0, 255, W, 136);
      // 露台石砖线
      ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.06)' : 'rgba(170,120,105,0.20)';
      ctx.lineWidth = 1;
      for (var tx1 = 0; tx1 < W; tx1 += 48) {
        ctx.beginPath(); ctx.moveTo(tx1, 285); ctx.lineTo(tx1 - 16, 390); ctx.stroke();
      }
      // 露台护栏与矮石墙（y: 386 ~ 416）
      ctx.fillStyle = isNight ? '#352f59' : '#e4cbbd';
      ctx.fillRect(0, 386, W, 30);
      ctx.fillStyle = isNight ? '#38bdf8' : '#fff7f2';
      ctx.fillRect(0, 386, W, 4);
      // 中央连接上下街区的宽石阶
      for (var stp = 0; stp < 5; stp++) {
        ctx.fillStyle = stp % 2 === 0 ? (isNight ? '#443c6b' : '#f7ebe2') : (isNight ? '#39325c' : '#e9d5c8');
        ctx.fillRect(W / 2 - 58, 384 + stp * 7, 116, 7);
      }

      // 3. 中央樱花喷泉广场 + 下层主步行街（y: 416 ~ 720）
      var lowerGrad = ctx.createLinearGradient(0, 416, 0, H);
      lowerGrad.addColorStop(0, isNight ? '#252042' : '#f9efe6');
      lowerGrad.addColorStop(0.55, isNight ? '#1c1836' : '#f2e0d4');
      lowerGrad.addColorStop(1, isNight ? '#141129' : '#e6cfbf');
      ctx.fillStyle = lowerGrad;
      ctx.fillRect(0, 416, W, H - 416);
      ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.06)' : 'rgba(170,120,105,0.18)';
      for (var tx2 = 0; tx2 < W; tx2 += 52) {
        ctx.beginPath(); ctx.moveTo(tx2, 540); ctx.lineTo(tx2 - 22, H); ctx.stroke();
      }
      // 广场绿化草坪带
      ctx.fillStyle = isNight ? '#1e3a4c' : '#bbf7d0';
      roundBox(ctx, 18, 418, 260, 26, 12, isNight ? '#1e3a4c' : '#bbf7d0', isNight ? '#38bdf8' : '#86efac', 1.5);
      roundBox(ctx, W - 278, 418, 260, 26, 12, isNight ? '#1e3a4c' : '#bbf7d0', isNight ? '#38bdf8' : '#86efac', 1.5);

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
