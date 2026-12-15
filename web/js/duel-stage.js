/* 模型对决 · 月下擂台。战场和编队共用同一幅夜景。 */
(function (w) {
  'use strict';

  var EL_HEX = {
    pyro: '#ef4444', hydro: '#38bdf8', cryo: '#7dd3fc', electro: '#c084fc',
    anemo: '#34d399', dendro: '#a3e635', geo: '#f59e0b', omni: '#f8fafc', phys: '#cbd5e1'
  };
  var canvas = null, ctx = null, raf = 0, lastT = 0;
  var state = null, dpr = 1, cw = 320, ch = 176;
  var particles = [], floaters = [], beams = [], flashes = [];
  var shakeMs = 0, shakeAmp = 0;
  var lunge = [0, 0];          // 0=我方前冲动画进度, 1=敌方前冲
  var hitFlash = [[0, 0, 0], [0, 0, 0]];
  var imgCache = {};
  var reduced = false;

  function checkReduced() {
    try { reduced = !!(w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { reduced = false; }
  }

  function legacySprite(c) {
    var src = '';
    try {
      if (w.Game && typeof w.Game.pxCard === 'function') {
        var px = w.Game.pxCard(c);
        if (px && px.f) src = w.Game.pxUrl(px.f);
      }
      if (!src && w.LOGOS && w.LOGOS[c.creator]) src = 'assets/logos/' + w.LOGOS[c.creator];
    } catch (e) {}
    return src;
  }

  function spriteOf(c) {
    if (!c) return null;
    var src = legacySprite(c);
    if (!src) return { img: null, ok: false, src: '' };
    if (imgCache[src]) return imgCache[src];
    var rec = { img: new Image(), ok: false, src: src, usedFb: false, dead: false };
    imgCache[src] = rec;
    rec.img.onload = function () { rec.ok = true; };
    rec.img.onerror = function () { rec.dead = true; };
    rec.img.src = src;
    return rec;
  }

  function slotPos(sideIdx) {
    var step = reduced ? 0 : Math.sin(lunge[sideIdx] * Math.PI) * 22;
    return { x: sideIdx ? cw * .75 - step : cw * .25 + step, y: ch * .51 };
  }

  function addParticles(x, y, el, n, speed) {
    if (reduced) return;
    var col = EL_HEX[el] || '#fde68a';
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      var v = (0.35 + Math.random() * 0.85) * (speed || 75);
      particles.push({
        x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        r: 2 + Math.random() * 2.8, life: 0.45 + Math.random() * 0.35, max: 0.8, color: col
      });
    }
  }

  function addFloater(x, y, text, color, big) {
    floaters.push({ x: x, y: y, text: String(text), color: color || '#fff', big: !!big, life: 0.95, max: 0.95 });
  }

  function triggerFx(fx) {
    if (!fx || !state) return;
    var fromPos = slotPos(fx.fromSide, fx.fromIdx);
    var toPos = slotPos(fx.toSide, fx.toIdx);
    var el = fx.el || 'phys';
    if (fx.kind === 'attack') {
      lunge[fx.fromSide] = 1;
      if (!reduced) {
        beams.push({ x0: fromPos.x, y0: fromPos.y, x1: toPos.x, y1: toPos.y, el: el, life: 0.34, max: 0.34, big: !!fx.burst });
      }
      hitFlash[fx.toSide][fx.toIdx] = 1;
      addParticles(toPos.x, toPos.y, el, fx.burst ? 22 : 12, fx.burst ? 110 : 78);
      addFloater(toPos.x, toPos.y - 12, fx.dmg ? '-' + fx.dmg : '格挡', fx.burst ? '#fde68a' : '#fff', fx.burst || fx.dmg >= 3);
      if (fx.reaction) {
        addFloater(toPos.x, toPos.y - 28, fx.reaction + '!', EL_HEX[el] || '#fde68a', true);
        flashes.push({ x: toPos.x, y: toPos.y, el: el, life: 0.42, max: 0.42 });
      }
      shakeMs = fx.burst ? 260 : 140;
      shakeAmp = fx.burst ? 5.5 : 2.8;
    } else if (fx.kind === 'heal') {
      addParticles(toPos.x, toPos.y, 'anemo', 10, 55);
      addFloater(toPos.x, toPos.y - 12, '+' + (fx.val || 1), '#4ade80', false);
    } else if (fx.kind === 'shield') {
      addParticles(toPos.x, toPos.y, 'geo', 8, 50);
      addFloater(toPos.x, toPos.y - 12, '护盾+' + (fx.val || 1), '#fbbf24', false);
    } else if (fx.kind === 'switch') {
      addParticles(toPos.x, toPos.y, el, 8, 55);
    }
  }

  function resize() {
    if (!canvas || !canvas.parentNode) return;
    var r = canvas.parentNode.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = Math.min(2, w.devicePixelRatio || 1);
    cw = Math.max(240, Math.round(r.width));
    ch = Math.max(140, Math.round(r.height));
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
    }
  }

  function night(g, width, height) {
    var sky = g.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, '#121934'); sky.addColorStop(.64, '#655281'); sky.addColorStop(1, '#fcaa88');
    g.fillStyle = sky; g.fillRect(0, 0, width, height);
    var x = width / 2, y = height * .37, r = Math.min(height * .2, width * .12);
    var glow = g.createRadialGradient(x, y, r, x, y, r * 3);
    glow.addColorStop(0, '#ffc88773'); glow.addColorStop(1, '#ffbe8800');
    g.fillStyle = glow; g.fillRect(0, 0, width, height);
    for (var i = 0; i < 96; i++) {
      g.fillStyle = i % 5 ? '#ffeadbaa' : '#fff';
      g.fillRect(width * ((i * 37) % 97) / 97, height * ((i * i * 17) % 109) / 178, i % 5 ? 1 : 2, 1);
    }
    g.fillStyle = '#ffe4b0'; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#ffdda57a'; g.lineWidth = 1;
    g.beginPath(); g.arc(x, y, r * 1.19, 0, Math.PI * 2); g.stroke();
    for (var layer = 0; layer < 3; layer++) {
      g.fillStyle = ['#64486b','#362e53','#171c39'][layer];
      g.beginPath(); g.moveTo(0, height);
      for (var u = 0; u <= 80; u++) {
        var ridge = .62 + .107 * layer - Math.abs(u - 40) * .006 +
          Math.sin(.34 * u + layer * 6.9) * .065 + Math.sin(1.77 * u) * .019;
        g.lineTo(width * u / 80, height * ridge);
      }
      g.lineTo(width, height); g.fill();
    }
    g.fillStyle = '#11162b'; g.fillRect(0, height * .84, width, height * .16);
    g.fillStyle = '#d99873'; g.fillRect(0, height * .84, width, 1);
  }

  var sky;
  function drawTable(g) {
    if (!sky || sky.width !== canvas.width || sky.height !== canvas.height) {
      sky = w.document.createElement('canvas');
      sky.width = canvas.width; sky.height = canvas.height;
      var bg = sky.getContext('2d'); bg.scale(dpr, dpr);
      night(bg, cw, ch);
    }
    g.drawImage(sky, 0, 0, cw, ch);
  }

  function drawFighter(g, idx, t) {
    var side = state.sides[idx], c = side.chars[side.active], p = slotPos(idx);
    var size = Math.min(cw * .35, ch * .69), y = ch * .81;
    var ink = EL_HEX[c.el], sprite = spriteOf(c);
    g.save();
    g.translate(Math.round(p.x), Math.round(y));
    if (c.dead) g.globalAlpha = .35;
    g.fillStyle = '#0b1024'; g.strokeStyle = ink; g.lineWidth = 2;
    g.beginPath(); g.ellipse(0, 0, size * .55, size * .095, 0, 0, 7); g.fill(); g.stroke();
    g.fillStyle = ink + '45'; g.fill();
    if (c.shield || hitFlash[idx][side.active]) {
      g.strokeStyle = c.shield ? '#ffdb87' : '#ffffffb0';
      g.beginPath(); g.arc(0, -size * .48, size * .54, 0, 7); g.stroke();
    }
    if (sprite.ok) {
      var img = sprite.img, scale = size / Math.max(img.width, img.height);
      var h = Math.round(scale * img.height), width = Math.round(scale * img.width);
      var bob = reduced ? 0 : Math.round(Math.sin(t * .003 + idx * 3) * 2);
      g.imageSmoothingEnabled = false;
      g.drawImage(img, -Math.round(width / 2), -h + bob, width, h);
    }
    g.fillStyle = '#ffeed1'; g.textAlign = 'center'; g.font = 'bold 12px sans-serif';
    g.fillText(c.name, 0, ch * .14, cw * .44);
    g.restore();
  }

  function stepFrame(t) {
    if (!canvas || !ctx || !state) return;
    var dt = lastT ? Math.min(0.05, (t - lastT) / 1000) : 0.016;
    lastT = t;
    resize();

    // 衰减动画状态
    for (var s = 0; s < 2; s++) {
      if (lunge[s] > 0) lunge[s] = Math.max(0, lunge[s] - dt * 3.6);
      for (var c = 0; c < 3; c++) {
        if (hitFlash[s][c] > 0) hitFlash[s][c] = Math.max(0, hitFlash[s][c] - dt * 3.2);
      }
    }
    if (shakeMs > 0) shakeMs = Math.max(0, shakeMs - dt * 1000);

    var g = ctx;
    g.save();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (shakeMs > 0 && !reduced) {
      var k = shakeMs / 260;
      g.translate((Math.random() - 0.5) * shakeAmp * k * 2, (Math.random() - 0.5) * shakeAmp * k * 2);
    }

    drawTable(g, t);

    drawFighter(g, 0, t);
    drawFighter(g, 1, t);

    // 攻击弹道光束
    for (var bi = beams.length - 1; bi >= 0; bi--) {
      var bm = beams[bi];
      bm.life -= dt;
      if (bm.life <= 0) { beams.splice(bi, 1); continue; }
      var a = bm.life / bm.max;
      var prog = 1 - a;
      var cx = bm.x0 + (bm.x1 - bm.x0) * Math.min(1, prog * 1.45);
      var cy = bm.y0 + (bm.y1 - bm.y0) * Math.min(1, prog * 1.45);
      g.save();
      g.strokeStyle = EL_HEX[bm.el] || '#fde68a';
      g.lineWidth = bm.big ? 6 * a : 3.5 * a;
      g.lineCap = 'round';
      g.globalAlpha = a;
      g.beginPath();
      g.moveTo(bm.x0, bm.y0);
      g.lineTo(cx, cy);
      g.stroke();
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(cx, cy, bm.big ? 6 : 4, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }

    // 元素反应冲击圈
    for (var fi = flashes.length - 1; fi >= 0; fi--) {
      var fl = flashes[fi];
      fl.life -= dt;
      if (fl.life <= 0) { flashes.splice(fi, 1); continue; }
      var fa = fl.life / fl.max;
      g.save();
      g.strokeStyle = EL_HEX[fl.el] || '#fde68a';
      g.lineWidth = 3 * fa;
      g.globalAlpha = fa;
      g.beginPath();
      g.arc(fl.x, fl.y, 12 + (1 - fa) * 44, 0, Math.PI * 2);
      g.stroke();
      g.restore();
    }

    // 粒子
    for (var pi = particles.length - 1; pi >= 0; pi--) {
      var pt = particles[pi];
      pt.life -= dt;
      if (pt.life <= 0) { particles.splice(pi, 1); continue; }
      pt.x += pt.vx * dt; pt.y += pt.vy * dt;
      pt.vx *= 0.94; pt.vy *= 0.94;
      g.save();
      g.globalAlpha = Math.max(0, pt.life / pt.max);
      g.fillStyle = pt.color;
      g.beginPath();
      g.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }

    // 飘字伤害 / 反应名
    for (var li = floaters.length - 1; li >= 0; li--) {
      var f = floaters[li];
      f.life -= dt;
      if (f.life <= 0) { floaters.splice(li, 1); continue; }
      f.y -= 26 * dt;
      g.save();
      g.globalAlpha = Math.min(1, f.life / (f.max * 0.45));
      g.font = (f.big ? '800 15px' : '700 12px') + ' sans-serif';
      g.textAlign = 'center';
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(11,16,32,0.85)';
      g.strokeText(f.text, f.x, f.y);
      g.fillStyle = f.color;
      g.fillText(f.text, f.x, f.y);
      g.restore();
    }

    g.restore();
    raf = w.requestAnimationFrame(stepFrame);
  }

  function mount(host, S) {
    if (!host || !S) return;
    checkReduced();
    state = S;
    if (!canvas) {
      canvas = w.document.createElement('canvas');
      canvas.className = 'dl-canvas';
      ctx = canvas.getContext && canvas.getContext('2d');
    }
    if (canvas.parentNode !== host) {
      host.innerHTML = '';
      host.appendChild(canvas);
    }
    resize();
    if (!raf && ctx && w.requestAnimationFrame) {
      lastT = 0;
      raf = w.requestAnimationFrame(stepFrame);
    }
  }

  function sync(S, fxList) {
    state = S;
    if (Array.isArray(fxList)) {
      for (var i = 0; i < fxList.length; i++) triggerFx(fxList[i]);
    }
  }

  function unmount() {
    if (raf && w.cancelAnimationFrame) w.cancelAnimationFrame(raf);
    raf = 0;
    state = sky = null;
    lunge = [0, 0]; hitFlash = [[0,0,0],[0,0,0]]; shakeMs = 0;
    particles = []; floaters = []; beams = []; flashes = [];
    if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
  }

  w.DuelStage = { night: night, portrait: legacySprite, colors: EL_HEX, mount: mount, sync: sync, unmount: unmount };
})(typeof window !== 'undefined' ? window : globalThis);
