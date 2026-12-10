/* tycoon-stage.js — 二次元商店街动态舞台 & 632张原生立绘映射 & K线折线渲染（严格 ES2019） */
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

  // 把任意 model-hub 模型卡稳定映射为一张 100% 存在的 assets/px/*.png 二次元看板娘立绘！
  function hashStr(s) {
    var h = 2166136261, i;
    var str = String(s || '');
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
      return {
        fam: fam,
        pxFile: px.f,
        skinName: px.n || m.name,
        famTitle: (w.PX_CHAR && w.PX_CHAR[fam]) || fam
      };
    }
    // 非七大厂模型（如 Meta/Mistral/Kimi 等）：按模型 key 哈希分配一个二次元立绘家族与对应稀有度造型，绝不露白板！
    var h = hashStr(m.key || m.name);
    var pickFam = fam || ALL_FAMS[h % ALL_FAMS.length];
    var pool = w.PX_POOL && w.PX_POOL[pickFam];
    var rar = m.rarity || 'R';
    var arr = (pool && (pool[rar] || pool.R)) || [{ f: 'gemini-R-01', n: '星图学徒' }];
    var chosen = arr[(h >>> 4) % arr.length];
    return {
      fam: pickFam,
      pxFile: chosen.f,
      skinName: chosen.n,
      famTitle: (w.PX_CHAR && w.PX_CHAR[pickFam]) || pickFam
    };
  }

  function pxUrl(pxFile) {
    return 'assets/px/' + pxFile + '.png';
  }

  // 绘制实时股票折线图（含持仓成本线与产钻止盈线）
  function drawStockChart(canvas, stockDef, st, profitThreshold) {
    if (!canvas || !stockDef || !st) return;
    var ctx = canvas.getContext('2d');
    var W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#11142b';
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = 'rgba(148, 163, 218, 0.12)';
    ctx.lineWidth = 1;
    var gy;
    for (gy = 24; gy < H; gy += 30) {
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
      ctx.strokeStyle = '#fbbf24';
      ctx.beginPath(); ctx.moveTo(8, cy); ctx.lineTo(W - 8, cy); ctx.stroke();
      ctx.fillStyle = '#fbbf24';
      ctx.font = '10px sans-serif';
      ctx.fillText('成本 ' + st.avgCost.toFixed(1), 12, Math.max(11, cy - 3));

      var ty = my(st.avgCost * (1 + th));
      ctx.strokeStyle = '#38bdf8';
      ctx.beginPath(); ctx.moveTo(8, ty); ctx.lineTo(W - 8, ty); ctx.stroke();
      ctx.fillStyle = '#38bdf8';
      ctx.fillText('💎+' + Math.round(th * 100) + '%产钻线', W - 92, Math.max(11, ty - 3));
      ctx.restore();
    }

    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, stockDef.color + '66');
    grad.addColorStop(1, stockDef.color + '05');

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
    ctx.lineWidth = 2.4;
    ctx.stroke();

    var lx = mx(hist.length - 1), ly = my(hist[hist.length - 1]);
    ctx.beginPath();
    ctx.arc(lx, ly, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
  }

  // ==================== 二次元商店街动态 Canvas 舞台 ====================
  var WALKER_SPRITES = [
    'gemini-R-01', 'deepseek-R-01', 'doubao-R-02', 'claude-R-03',
    'chatgpt-R-03', 'qwen-R-01', 'gpt-R-01', 'gemini-SR-03'
  ];
  var WALKER_CHATS = ['限定吧唧♡', '好香呀♪', '圣地巡礼!', '尊い!!', '再来一杯~', '冲鸭★'];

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

  function createStage() {
    var canvas = null, ctx = null, raf = 0, lastMs = 0;
    var W = 780, H = 192;
    var slots = [0, 1, 2, 3, 4].map(function (i) {
      return { idx: i, x: 18 + i * 150, y: 46, w: 136, h: 102 };
    });
    var walkers = [0, 1, 2, 3, 4, 5, 6].map(function (i) {
      var dir = i % 2 === 0 ? 1 : -1;
      return {
        x: i * 110 + 30,
        y: 150 + (i % 3) * 5,
        dir: dir,
        spd: 22 + (i * 5) % 18,
        px: WALKER_SPRITES[i % WALKER_SPRITES.length],
        isPet: i === 3,
        phase: i * 1.1,
        chat: i % 2 === 0 ? WALKER_CHATS[i % WALKER_CHATS.length] : ''
      };
    });
    var petals = [];
    for (var pi = 0; pi < 22; pi++) {
      petals.push({ x: Math.random() * W, y: Math.random() * H, vx: -14 - Math.random() * 14, vy: 14 + Math.random() * 16, sz: 2.5 + Math.random() * 3 });
    }
    var floaters = [];
    var getStateFn = null;
    var lastBubbleAt = 0;

    function spawnFloater(x, y, txt, col) {
      floaters.push({ x: x, y: y, txt: txt, col: col || '#fde047', life: 1.2 });
    }

    function hitShop(clientX, clientY, distId) {
      if (!canvas) return null;
      var rect = canvas.getBoundingClientRect();
      var cx = ((clientX - rect.left) / rect.width) * W;
      var cy = ((clientY - rect.top) / rect.height) * H;
      var D = w.TycoonData;
      var dShops = D.SHOPS.filter(function (s) { return s.district === distId; });
      for (var i = 0; i < slots.length; i++) {
        var r = slots[i];
        if (cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h && dShops[i]) {
          return { x: r.x, y: r.y, w: r.w, h: r.h, shop: dShops[i] };
        }
      }
      return null;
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
      var spdMult = (fever || fest) ? 1.8 : 1;

      var i;
      for (i = 0; i < walkers.length; i++) {
        var wk = walkers[i];
        wk.x += wk.dir * wk.spd * spdMult * dt;
        wk.phase += dt * 9 * spdMult;
        if (wk.dir > 0 && wk.x > W + 24) wk.x = -24;
        if (wk.dir < 0 && wk.x < -24) wk.x = W + 24;
      }
      for (i = 0; i < petals.length; i++) {
        var pt = petals[i];
        pt.x += pt.vx * spdMult * dt;
        pt.y += pt.vy * spdMult * dt;
        if (pt.y > H + 8 || pt.x < -8) { pt.x = Math.random() * (W + 60); pt.y = -6; }
      }
      for (i = floaters.length - 1; i >= 0; i--) {
        floaters[i].y -= 24 * dt;
        floaters[i].life -= dt;
        if (floaters[i].life <= 0) floaters.splice(i, 1);
      }

      var dShops = D.SHOPS.filter(function (s) { return s.district === S.currentDistrict; });
      if (nowSec - lastBubbleAt > ((fever || fest) ? 0.55 : 1.3)) {
        lastBubbleAt = nowSec;
        var ownedIdx = [];
        for (i = 0; i < dShops.length; i++) {
          if (S.shops[dShops[i].id] && S.shops[dShops[i].id].owned) ownedIdx.push(i);
        }
        if (ownedIdx.length) {
          var pick = slots[ownedIdx[Math.floor(Math.random() * ownedIdx.length)]];
          spawnFloater(pick.x + 30 + Math.random() * 76, pick.y + 30, fest ? '🎪祭典×3!' : fever ? '🔥FEVER!' : '+🪙', fest ? '#f9a8d4' : '#fde047');
        }
      }

      // 1. 背景天空图 + 街区滤镜
      var bgRec = getImg('assets/tycoon/anime_sky_bg.jpg');
      if (bgRec && bgRec.ok) {
        ctx.drawImage(bgRec.img, 0, 0, W, 152);
      } else {
        var gSky = ctx.createLinearGradient(0, 0, 0, 152);
        gSky.addColorStop(0, '#3b82f6');
        gSky.addColorStop(1, '#fbcfe8');
        ctx.fillStyle = gSky;
        ctx.fillRect(0, 0, W, 152);
      }

      var tint = ctx.createLinearGradient(0, 0, 0, 152);
      if (S.currentDistrict === 'sakura') {
        tint.addColorStop(0, 'rgba(59,130,246,0.10)');
        tint.addColorStop(1, 'rgba(255,192,220,0.34)');
      } else if (S.currentDistrict === 'akiba') {
        tint.addColorStop(0, 'rgba(26,14,66,0.68)');
        tint.addColorStop(1, 'rgba(236,72,153,0.40)');
      } else {
        tint.addColorStop(0, 'rgba(12,20,46,0.64)');
        tint.addColorStop(1, 'rgba(245,158,11,0.36)');
      }
      ctx.fillStyle = tint;
      ctx.fillRect(0, 0, W, 152);

      // 2. 日式商店街挂绳提灯装饰（浓厚二次元祭典氛围！）
      ctx.strokeStyle = 'rgba(35,25,66,0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (i = 0; i < 5; i++) {
        var lx0 = 18 + i * 150, lx1 = lx0 + 150;
        ctx.moveTo(lx0, 18);
        ctx.quadraticCurveTo((lx0 + lx1) / 2, 30, lx1, 18);
      }
      ctx.stroke();
      for (var li = 28; li < W - 20; li += 38) {
        var isRed = (li / 38) % 2 === 0;
        roundBox(ctx, li - 4, 20, 8, 11, 3, isRed ? '#ff4d8d' : '#fef08a', '#231942', 1.2);
      }

      // 3. 步行街石板路面
      ctx.fillStyle = S.currentDistrict === 'akiba' ? '#262346' : '#f1f5f9';
      ctx.fillRect(0, 146, W, 46);
      ctx.fillStyle = S.currentDistrict === 'akiba' ? '#38bdf8' : '#cbd5e1';
      ctx.fillRect(0, 146, W, 2);

      // 4. 绘制5家二次元店铺 + 真实 assets/px/*.png 驻店看板娘立绘！
      var catMap = {};
      if (w.Game && w.Game.catalog) {
        var cl = w.Game.catalog().list || [];
        for (i = 0; i < cl.length; i++) catMap[cl[i].key] = cl[i];
      }

      for (i = 0; i < dShops.length; i++) {
        var sh = dShops[i];
        var sst = S.shops[sh.id] || { owned: false, level: 0, staffIds: [] };
        var r = slots[i];

        if (!sst.owned) {
          roundBox(ctx, r.x + 4, r.y + 22, r.w - 8, r.h - 22, 10, 'rgba(30,35,68,0.84)', '#6366f1', 1.8);
          roundBox(ctx, r.x + 14, r.y + 42, r.w - 28, 36, 8, '#fde047', '#231942', 2);
          ctx.fillStyle = '#231942';
          ctx.font = 'bold 11px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(sh.name, r.x + r.w / 2, r.y + 58);
          ctx.font = '10px sans-serif';
          ctx.fillStyle = '#7c2d12';
          ctx.fillText('🌸 点击盘下旺铺', r.x + r.w / 2, r.y + 72);
          continue;
        }

        // 已开业二次元洋房/霓虹店面
        roundBox(ctx, r.x + 3, r.y + 18, r.w - 6, r.h - 18, 9, sh.wall, '#231942', 2.2);
        roundBox(ctx, r.x, r.y + 8, r.w, 16, 7, sh.roof, '#231942', 2.2);
        roundBox(ctx, r.x + 10, r.y + 27, r.w - 20, 20, 6, sh.sign, '#231942', 1.8);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 10.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(sh.name, r.x + r.w / 2, r.y + 41);

        // 条纹遮阳棚
        var sc = 6, sw = (r.w - 14) / sc, si;
        for (si = 0; si < sc; si++) {
          roundBox(ctx, r.x + 7 + si * sw, r.y + 50, sw + 0.5, 10, 3, si % 2 === 0 ? sh.roof : '#ffffff', '#231942', 1.2);
        }

        // 暖光橱窗
        roundBox(ctx, r.x + 10, r.y + 64, r.w - 20, 34, 6, '#fef3c7', '#231942', 1.6);

        // 驻店看板娘真实像素/二次元立绘站在店前！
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
            var bob = Math.sin(nowSec * 4 + di + i) * 2;
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(sRec.img, r.x + 22 + di * 44, r.y + 58 + bob, 42, 42);
            ctx.restore();
          }
        }

        // 等级角标
        roundBox(ctx, r.x + r.w - 42, r.y - 1, 40, 15, 7, sst.level >= 10 ? '#ec4899' : '#231942', '#fff', 1.4);
        ctx.fillStyle = '#fde047';
        ctx.font = 'bold 9.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Lv.' + sst.level, r.x + r.w - 22, r.y + 10);
      }

      // 5. 逛街的二次元角色与桌宠精灵！
      for (i = 0; i < walkers.length; i++) {
        var wlk = walkers[i];
        var hop = Math.abs(Math.sin(wlk.phase)) * 2.5;
        var imRec = getImg(wlk.isPet ? 'assets/pets/pet-walk.webp' : pxUrl(wlk.px));
        if (imRec && imRec.ok) {
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.translate(wlk.x, wlk.y - hop);
          if (wlk.dir < 0) ctx.scale(-1, 1);
          ctx.drawImage(imRec.img, -16, -16, 32, 32);
          ctx.restore();
        }
        if (wlk.chat) {
          roundBox(ctx, wlk.x - 22, wlk.y - 31 - hop, 44, 13, 5, 'rgba(255,255,255,0.92)', '#231942', 1);
          ctx.fillStyle = '#231942';
          ctx.font = '9px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(wlk.chat, wlk.x, wlk.y - 22 - hop);
        }
      }

      // 6. 樱花瓣 / 霓虹粒子 & 飘字
      for (i = 0; i < petals.length; i++) {
        var p = petals[i];
        ctx.fillStyle = (fever || fest) ? '#fde047' : (S.currentDistrict === 'akiba' ? '#38bdf8' : '#ff8fab');
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.sz * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
      for (i = 0; i < floaters.length; i++) {
        var fl = floaters[i];
        ctx.save();
        ctx.globalAlpha = Math.min(1, fl.life);
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeStyle = '#231942';
        ctx.lineWidth = 3;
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
