/* duel-stage.js — 七圣召唤「模型对决」轻量级 Canvas 2D 游戏渲染引擎（无第三方依赖、ES2019、面向 Chrome 91 WebView）。
 *
 * 职责：把 duel.js 的纯状态（双方 3 角色、出战位、HP/护盾/能量/元素附着、元素反应与伤害结算）
 * 渲染成带木纹牌桌、元素结界光环、像素角色立绘、攻击弹道、命中爆裂粒子、飘字伤害与震屏的实时 60fps 战场画面。
 * 对外接口 window.DuelStage：
 *   mount(container, S)     挂载 / 同步状态并启动 rAF 循环
 *   sync(S, fxList)         同步最新状态，同时触发 fxList（攻击 / 反应 / 治疗 / 切人 / 结算）特效
 *   unmount()               销毁循环与画布（退出对局 / 切出对战层时调用，零常驻开销）
 */
(function (w) {
  'use strict';

  var EL_HEX = {
    pyro: '#ef4444', hydro: '#38bdf8', cryo: '#7dd3fc', electro: '#c084fc',
    anemo: '#34d399', dendro: '#a3e635', geo: '#f59e0b', omni: '#f8fafc', phys: '#cbd5e1'
  };
  var EL_GLOW = {
    pyro: 'rgba(239,68,68,', hydro: 'rgba(56,189,248,', cryo: 'rgba(125,211,252,', electro: 'rgba(192,132,252,',
    anemo: 'rgba(52,211,153,', dendro: 'rgba(163,230,53,', geo: 'rgba(245,158,11,', omni: 'rgba(248,250,252,', phys: 'rgba(203,213,225,'
  };
  var EL_GLYPH = { pyro: '火', hydro: '水', cryo: '冰', electro: '雷', anemo: '风', dendro: '草', geo: '岩', omni: '万', phys: '物' };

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

  // ==================== vcard 补图接入（与 game.js vcardOf 同口径） ====================
  // px-bg.js 的 PX_VCARD[模型 key] = 不带扩展名的文件名。对决卡槽里的立绘只有 ≤36px，
  // 所以走缩略图 assets/vcards/thumb/<file>.webp（144×192），不拉 540×720 主图。
  var warned = {};
  function warnOnce(key, msg) {
    if (warned[key]) return;
    warned[key] = 1;
    try { if (w.console && w.console.warn) w.console.warn(msg); } catch (e) {}
  }
  function vcardOf(c) {
    var k = c ? c.key : '';
    var v = (k != null && w.PX_VCARD && Object.prototype.hasOwnProperty.call(w.PX_VCARD, k)) ? w.PX_VCARD[k] : '';
    return (typeof v === 'string' && v) ? v : '';
  }
  function legacySprite(c) {
    var src = '';
    try {
      if (w.Game && typeof w.Game.pxCard === 'function') {
        var px = w.Game.pxCard(c);
        if (px && px.f) src = 'assets/px/' + px.f + '.png';
      }
      if (!src && w.LOGOS && w.LOGOS[c.creator]) src = 'assets/logos/' + w.LOGOS[c.creator];
    } catch (e) {}
    return src;
  }

  /** 为角色寻找补图 / 像素立绘 / 厂商 logo（带内存缓存，不重复加载）。
   *  返回 { img, ok, src }：有角色就一定有记录（不再因为「既没像素小人也没 logo」而永久空白）；
   *  img 要等 ok 为真才能 drawImage。补图文件缺失时自动回落原图并 warn 一次。 */
  function spriteOf(c) {
    if (!c) return null;
    var vc = '', src = '';
    try {
      vc = vcardOf(c);
      if (vc) src = 'assets/vcards/thumb/' + vc + '.webp';
      if (!src) src = legacySprite(c);
    } catch (e) {}
    if (!src) return { img: null, ok: false, src: '' };
    if (imgCache[src]) return imgCache[src];
    var rec = { img: new Image(), ok: false, src: src, usedFb: false, dead: false };
    imgCache[src] = rec;
    rec.img.onload = function () { rec.ok = true; };
    rec.img.onerror = function () {
      if (!vc || rec.usedFb) { rec.dead = true; return; }
      rec.usedFb = true;
      warnOnce(src, '[duel-stage] 补图缺失，回落原图：' + src);
      var alt = legacySprite(c);
      if (!alt) { rec.dead = true; return; }
      var im2 = new Image();
      im2.onload = function () { rec.img = im2; rec.ok = true; rec.src = alt; };
      im2.onerror = function () { rec.dead = true; };
      im2.src = alt;
    };
    rec.img.src = src;
    return rec;
  }

  /** 计算某个角色卡槽在画布上的中心坐标 */
  function slotPos(sideIdx, charIdx) {
    var colX = [cw * 0.21, cw * 0.5, cw * 0.79];
    var isAct = state && state.sides && state.sides[sideIdx] && state.sides[sideIdx].active === charIdx;
    var baseY = sideIdx === 1 ? ch * 0.27 : ch * 0.73;
    var y = baseY + (isAct ? (sideIdx === 1 ? 10 : -10) : 0);
    if (isAct && lunge[sideIdx] > 0) {
      var k = Math.sin(lunge[sideIdx] * Math.PI);
      y += (sideIdx === 1 ? 1 : -1) * k * 18;
    }
    return { x: colX[charIdx] || cw * 0.5, y: y, act: !!isAct };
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
      if (fx.dmg > 0) addFloater(toPos.x, toPos.y - 12, '-' + fx.dmg, fx.burst ? '#fde68a' : '#fff', fx.burst || fx.dmg >= 3);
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

  function roundRect(g, x, y, width, height, rad) {
    var r = Math.min(rad, width / 2, height / 2);
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + width, y, x + width, y + height, r);
    g.arcTo(x + width, y + height, x, y + height, r);
    g.arcTo(x, y + height, x, y, r);
    g.arcTo(x, y, x + width, y, r);
    g.closePath();
  }

  function drawTable(g, t) {
    // 七圣召唤深翠金边牌桌底
    var bg = g.createLinearGradient(0, 0, 0, ch);
    bg.addColorStop(0, '#131d2e');
    bg.addColorStop(0.5, '#192a3d');
    bg.addColorStop(1, '#121b2a');
    g.fillStyle = bg;
    g.fillRect(0, 0, cw, ch);

    // 牌桌中轴法阵 + 金色细框
    g.save();
    g.strokeStyle = 'rgba(226,179,78,0.22)';
    g.lineWidth = 1;
    roundRect(g, 6, 6, cw - 12, ch - 12, 10);
    g.stroke();

    // 中线
    g.beginPath();
    g.moveTo(16, ch / 2);
    g.lineTo(cw - 16, ch / 2);
    g.strokeStyle = 'rgba(226,179,78,0.18)';
    g.stroke();

    // 中心星轮（缓慢旋转）
    g.translate(cw / 2, ch / 2);
    g.rotate(reduced ? 0 : t * 0.00025);
    g.strokeStyle = 'rgba(226,179,78,0.16)';
    g.beginPath();
    g.arc(0, 0, Math.min(cw, ch) * 0.17, 0, Math.PI * 2);
    g.stroke();
    for (var i = 0; i < 8; i++) {
      var a = (i / 8) * Math.PI * 2;
      g.beginPath();
      g.moveTo(Math.cos(a) * 10, Math.sin(a) * 10);
      g.lineTo(Math.cos(a) * Math.min(cw, ch) * 0.17, Math.sin(a) * Math.min(cw, ch) * 0.17);
      g.stroke();
    }
    g.restore();
  }

  function drawCard(g, sideIdx, charIdx, t) {
    var side = state.sides[sideIdx], c = side.chars[charIdx];
    var p = slotPos(sideIdx, charIdx);
    var cardW = Math.min(82, cw * 0.24);
    var cardH = Math.min(72, ch * 0.39);
    var x = p.x - cardW / 2, y = p.y - cardH / 2;
    var elCol = EL_HEX[c.el] || '#94a3b8';

    g.save();
    if (c.dead) g.globalAlpha = 0.36;

    // 出战位底部呼吸光圈
    if (p.act && !c.dead) {
      var pulse = reduced ? 0.55 : (0.4 + 0.28 * Math.sin(t * 0.005));
      g.fillStyle = (EL_GLOW[c.el] || 'rgba(250,204,21,') + pulse.toFixed(2) + ')';
      g.beginPath();
      g.ellipse(p.x, y + cardH + 2, cardW * 0.54, 7, 0, 0, Math.PI * 2);
      g.fill();
    }

    // 卡体底与边框
    roundRect(g, x, y, cardW, cardH, 8);
    var cg = g.createLinearGradient(x, y, x, y + cardH);
    cg.addColorStop(0, p.act ? '#26354d' : '#1b2638');
    cg.addColorStop(1, '#101827');
    g.fillStyle = cg;
    g.fill();
    g.lineWidth = p.act ? 2 : 1;
    g.strokeStyle = p.act ? elCol : 'rgba(255,255,255,0.16)';
    g.stroke();

    // 补图 / 像素立绘 / 厂商 logo
    var sp = spriteOf(c);
    var sz = Math.min(36, cardH * 0.52);
    if (sp && sp.ok && sp.img) {
      // 像素小人与 logo 是方形；补图是 144×192 竖版，按原图宽高比收进 sz×sz 的框里
      var iw = sp.img.naturalWidth || sp.img.width || sz;
      var ih = sp.img.naturalHeight || sp.img.height || sz;
      var bw = sz, bh = sz;
      if (iw && ih && iw !== ih) {
        if (iw > ih) { bh = Math.round(sz * ih / iw); } else { bw = Math.round(sz * iw / ih); }
      }
      g.save();
      g.imageSmoothingEnabled = sp.src.indexOf('assets/vcards/') === 0;   // 只有补图走平滑，像素小人保持硬边
      g.drawImage(sp.img, p.x - bw / 2, y + 6 + (sz - bh) / 2, bw, bh);
      g.restore();
    } else {
      g.fillStyle = 'rgba(255,255,255,0.12)';
      g.beginPath();
      g.arc(p.x, y + 6 + sz / 2, sz * 0.42, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#e2e8f0';
      g.font = '700 12px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText((c.name || '?').slice(0, 2), p.x, y + 6 + sz / 2);
    }

    // 左上角元素徽记
    g.fillStyle = elCol;
    roundRect(g, x + 3, y + 3, 15, 15, 4);
    g.fill();
    g.fillStyle = '#0b1020';
    g.font = '700 9px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(EL_GLYPH[c.el] || '?', x + 10.5, y + 10.8);

    // 右上角附着元素 / 护盾
    if (c.aura) {
      g.fillStyle = EL_HEX[c.aura] || '#fff';
      g.beginPath();
      g.arc(x + cardW - 9, y + 10, 6.5, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#0b1020';
      g.font = '700 8px sans-serif';
      g.fillText(EL_GLYPH[c.aura] || '', x + cardW - 9, y + 10.5);
    }
    if (c.shield > 0) {
      g.fillStyle = '#f59e0b';
      roundRect(g, x + cardW - 18, y + 20, 15, 12, 4);
      g.fill();
      g.fillStyle = '#151a2c';
      g.font = '700 8px sans-serif';
      g.fillText('盾' + c.shield, x + cardW - 10.5, y + 26.5);
    }

    // 名字
    g.fillStyle = '#f1f5f9';
    g.font = '600 9px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    var nm = String(c.name || '').slice(0, 8);
    g.fillText(nm, p.x, y + cardH - 14);

    // HP 血条 + 能量点
    var barX = x + 5, barW = cardW - 10, barY = y + cardH - 9;
    g.fillStyle = 'rgba(255,255,255,0.14)';
    roundRect(g, barX, barY, barW, 4.5, 2);
    g.fill();
    var hpPct = Math.max(0, Math.min(1, c.hp / Math.max(1, c.maxHp)));
    g.fillStyle = hpPct > 0.35 ? '#34d399' : '#f43f5e';
    if (hpPct > 0) {
      roundRect(g, barX, barY, Math.max(3, barW * hpPct), 4.5, 2);
      g.fill();
    }
    // 能量 3 颗小钻
    for (var e = 0; e < 3; e++) {
      g.fillStyle = e < c.energy ? '#fbbf24' : 'rgba(255,255,255,0.22)';
      g.beginPath();
      g.arc(x + cardW - 18 + e * 5.5, y + cardH - 17, 2, 0, Math.PI * 2);
      g.fill();
    }

    // 受击白闪
    var hf = hitFlash[sideIdx][charIdx];
    if (hf > 0) {
      g.fillStyle = 'rgba(255,255,255,' + (hf * 0.65).toFixed(2) + ')';
      roundRect(g, x, y, cardW, cardH, 8);
      g.fill();
    }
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

    // 双方角色卡
    for (var i = 0; i < 3; i++) drawCard(g, 1, i, t);
    for (var j = 0; j < 3; j++) drawCard(g, 0, j, t);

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
    state = null;
    particles = []; floaters = []; beams = []; flashes = [];
    if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
  }

  w.DuelStage = { mount: mount, sync: sync, unmount: unmount };
})(typeof window !== 'undefined' ? window : globalThis);
