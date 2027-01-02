/* tycoon.js — 星樱商业街物语（二次元挂机模拟经营 × 模型抽卡深度联动主模块）
 * 严格 ES2019，兼容 Android WebView (Chrome 91+) 与 file:///android_asset/。
 */
(function (w) {
  'use strict';

  var C = w.Core, D = w.TycoonData, TS = w.TycoonStage;
  var STORE = 'tycoon.json';
  var doc = w.document;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function randInt(a, b) { return Math.floor(Math.random() * (b - a + 1)) + a; }
  function fmt(n) {
    var v = Number(n) || 0, abs = Math.abs(v), sg = v < 0 ? '-' : '';
    if (abs >= 1e20) return sg + (abs / 1e20).toFixed(2) + '垓';
    if (abs >= 1e16) return sg + (abs / 1e16).toFixed(2) + '京';
    if (abs >= 1e12) return sg + (abs / 1e12).toFixed(2) + '万亿';
    if (abs >= 1e8) return sg + (abs / 1e8).toFixed(2) + '亿';
    if (abs >= 1e4) return sg + (abs / 1e4).toFixed(2) + '万';
    if (abs >= 100) return sg + Math.floor(abs).toLocaleString('zh-CN');
    return Number.isInteger(abs) ? sg + abs : sg + abs.toFixed(1);
  }

  var toastLive = [], toastQueue = [];
  function vibrate(pat) {
    try { if (w.navigator && w.navigator.vibrate) w.navigator.vibrate(pat); } catch (e) {}
  }

  function playSfx(kind, tier) {
    if(!opened)return;
    try { if (w.GameSound && w.GameSound.sfx) w.GameSound.sfx(kind, tier); } catch (e) {}
  }

  // 多层级和弦音效（复用 GameSound.sfx 叠加节奏层次）
  function playChord(tier) {
    var t = tier || 1;
    if (t <= 1) {
      playSfx('claim', 1);
    } else if (t === 2) {
      playSfx('claim', 2);
      setTimeout(function () { playSfx('fav', 2); }, 110);
    } else if (t === 3) {
      playSfx('burst', 3);
      setTimeout(function () { playSfx('levelUp', 3); }, 90);
      setTimeout(function () { playSfx('bloop', 3); }, 260);
    } else {
      playSfx('urIntro', 4);
      setTimeout(function () { playSfx('levelParty', 4); }, 180);
      setTimeout(function () { playSfx('urLand', 4); }, 420);
    }
  }

  function shakeScreen(big) {
    if (!layer || reducedMotion()) return;
    // 只震动内层容器，绝不动 #tycoonLayer 本身，防止动画类名切换触发外层进场重播闪出底页
    var target = doc.querySelector('#tyBurstMask .ty-burst-card') ||
      (modalOpen ? doc.getElementById('tyModalBox') : null) ||
      doc.getElementById('tyWorldViewport');
    if (!target) return;
    var cls = big ? 'ty-shake-lg' : 'ty-shake-sm';
    target.classList.remove('ty-shake-sm', 'ty-shake-lg');
    void target.offsetWidth;
    target.classList.add(cls);
    clearTimeout(shakeScreen._t);
    shakeScreen._target = target;
    shakeScreen._t = setTimeout(function () {
      if (shakeScreen._target) shakeScreen._target.classList.remove('ty-shake-sm', 'ty-shake-lg');
    }, big ? 480 : 340);
  }

  function spawnRipple(e) {
    if (reducedMotion() || !e || !e.target || !e.target.closest) return;
    var btn = e.target.closest('.ty-btn, .ty-dock-btn, .ty-rail-btn, .ty-rcell, .ty-dist-chip');
    if (!btn || btn.disabled) return;
    var r = btn.getBoundingClientRect();
    if (!r.width || !r.height) return;
    var sz = Math.max(r.width, r.height) * 0.9;
    var rip = doc.createElement('span');
    rip.className = 'ty-ripple';
    rip.style.width = sz + 'px';
    rip.style.height = sz + 'px';
    rip.style.left = ((e.clientX || (r.left + r.width * 0.5)) - r.left - sz * 0.5) + 'px';
    rip.style.top = ((e.clientY || (r.top + r.height * 0.5)) - r.top - sz * 0.5) + 'px';
    btn.appendChild(rip);
    setTimeout(function () { if (rip.parentNode) rip.parentNode.removeChild(rip); }, 480);
  }

  function spawnFloatText(x, y, text, kind) {
    if (!layer || reducedMotion()) return;
    var fx = x || (w.innerWidth * 0.5);
    var fy = y || (w.innerHeight * 0.45);
    var el = doc.createElement('div');
    el.className = 'ty-float-txt ' + (kind || 'gold');
    el.textContent = String(text || '');
    el.style.left = fx + 'px';
    el.style.top = fy + 'px';
    layer.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 1080);
  }

  function spawnHearts(x, y, count) {
    if (!layer || reducedMotion()) return;
    var n = count || 5;
    var icons = ['💗', '💖', '💕', '✨'];
    for (var i = 0; i < n; i++) {
      (function (idx) {
        var el = doc.createElement('span');
        el.className = 'ty-heart-float';
        el.textContent = icons[idx % icons.length];
        el.style.left = (x + (Math.random() - 0.5) * 44) + 'px';
        el.style.top = (y + (Math.random() - 0.5) * 18) + 'px';
        el.style.setProperty('--hx', ((Math.random() - 0.5) * 28).toFixed(1) + 'px');
        el.style.setProperty('--hx2', ((Math.random() - 0.5) * 56).toFixed(1) + 'px');
        el.style.animationDelay = (idx * 75) + 'ms';
        layer.appendChild(el);
        setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 1050 + idx * 75);
      })(i);
    }
  }

  function btnCenter(el) {
    if (el && el.getBoundingClientRect) {
      var r = el.getBoundingClientRect();
      if (r.width || r.height) return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
    }
    return { x: w.innerWidth * 0.5, y: w.innerHeight * 0.5 };
  }

  // HUD 数值平滑滚动（滚动期间不被 patchTop 300ms 刷新打断）
  function rollHudNum(el, to, fmtFn, ms) {
    if (!el) return;
    var dur = ms || 520;
    var from = typeof el.__tyVal === 'number' ? el.__tyVal : to;
    el.__tyVal = to;
    if (reducedMotion() || from === to || !w.requestAnimationFrame) {
      el.textContent = fmtFn ? fmtFn(to) : String(Math.round(to));
      return;
    }
    var t0 = Date.now();
    el.__tyRollUntil = t0 + dur;
    if (el.__tyRaf) cancelAnimationFrame(el.__tyRaf);
    function step() {
      var k = Math.min(1, (Date.now() - t0) / dur);
      var e = 1 - Math.pow(1 - k, 3);
      var cur = from + (to - from) * e;
      el.textContent = fmtFn ? fmtFn(cur) : String(Math.round(cur));
      if (k < 1) { el.__tyRaf = requestAnimationFrame(step); return; }
      el.__tyRaf = 0;
      el.__tyRollUntil = 0;
      el.textContent = fmtFn ? fmtFn(el.__tyVal) : String(Math.round(el.__tyVal));
    }
    el.__tyRaf = requestAnimationFrame(step);
  }
  function setHudNum(el, val, fmtFn) {
    if (!el) return;
    el.__tyVal = val;
    if (el.__tyRollUntil && Date.now() < el.__tyRollUntil) return;
    el.textContent = fmtFn ? fmtFn(val) : String(Math.round(val));
  }

  function toast(msg, tier) {
    var text = String(msg == null ? '' : msg);
    var stack = doc.getElementById('tyToastStack');
    if (!opened || !stack) {
      var el = doc.getElementById('toast');
      if (!el) return;
      el.textContent = text;
      el.hidden = false;
      clearTimeout(toast._t);
      toast._t = setTimeout(function () { el.hidden = true; }, 2400);
      return;
    }
    var i;
    for (i = 0; i < toastLive.length; i++) {
      if (toastLive[i].msg === text) { toastLive[i].renew(); return; }
    }
    for (i = 0; i < toastQueue.length; i++) {
      if (toastQueue[i].msg === text) return;
    }
    toastQueue.push({ msg: text, tier: tier || 0 });
    pumpToast();
  }
  function pumpToast() {
    var stack = doc.getElementById('tyToastStack');
    if (!stack) return;
    while (toastLive.length < 3 && toastQueue.length) {
      (function (it) {
        var n = doc.createElement('div');
        n.className = 'ty-toast-item t' + (it.tier || 0);
        n.textContent = it.msg;
        stack.appendChild(n);
        var rec = { msg: it.msg, node: n, dead: false, tid: 0 };
        function kill() {
          if (rec.dead) return;
          rec.dead = true;
          var ix = toastLive.indexOf(rec);
          if (ix >= 0) toastLive.splice(ix, 1);
          n.classList.add('out');
          setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); pumpToast(); }, 250);
        }
        rec.renew = function () { clearTimeout(rec.tid); rec.tid = setTimeout(kill, 2400); };
        rec.renew();
        toastLive.push(rec);
      })(toastQueue.shift());
    }
  }

  function showBanner(title, sub, theme) {
    var box = doc.getElementById('tyRibbonBox');
    if (!box) return;
    var n = doc.createElement('div');
    n.className = 'ty-ribbon ' + (theme || '');
    n.innerHTML = '<b>' + esc(title) + '</b>' + (sub ? '<span>' + esc(sub) + '</span>' : '');
    box.appendChild(n);
    while (box.children.length > 2) box.removeChild(box.firstChild);
    setTimeout(function () { n.classList.add('out'); }, 2100);
    setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 2450);
  }

  // 升级版贝塞尔飞资源动效：支持 gold / dia / fever / heart 飞入对应 HUD 胶囊 + 胶囊回弹 + 数值滚动
  var FLY_META = {
    gold:  { icon: '🪙', targetId: 'tyGold',   pillSel: '.ty-pill' },
    dia:   { icon: '💎', targetId: 'tyDia',    pillSel: '.ty-pill' },
    fever: { icon: '🔥', targetId: 'tyFevTxt', pillSel: '.ty-fev-pill' },
    heart: { icon: '💗', targetId: 'tyHudSec', pillSel: '.ty-hud-ava' }
  };
  function flyResource(kind, fromX, fromY, count, onArrive) {
    var meta = FLY_META[kind] || FLY_META.gold;
    var target = doc.getElementById(meta.targetId);
    if (!layer || reducedMotion() || !target || !target.getBoundingClientRect) {
      if (typeof onArrive === 'function') onArrive();
      return;
    }
    var tr = target.getBoundingClientRect();
    var tx = tr.left + tr.width * 0.5, ty = tr.top + tr.height * 0.5;
    var sx0 = fromX || (w.innerWidth * 0.5), sy0 = fromY || (w.innerHeight * 0.55);
    var n = Math.min(8, Math.max(2, count || 4));
    for (var i = 0; i < n; i++) {
      (function (idx) {
        var el = doc.createElement('i');
        el.className = 'ty-fly-res ' + kind;
        el.textContent = meta.icon;
        var sx = sx0 + (Math.random() - 0.5) * 34;
        var sy = sy0 + (Math.random() - 0.5) * 24;
        var dx = tx - sx, dy = ty - sy;
        var dur = 520, delay = idx * 42;
        layer.appendChild(el);
        if (el.animate) {
          var arc = 36 + idx * 8, bend = (idx % 2 ? 1 : -1) * (28 + idx * 7), frames = [];
          for (var k = 0; k <= 8; k++) {
            var t = k / 8, p = t * t, offset = 4 * t * (1 - t);
            var x = sx + dx * p + bend * offset;
            var y = sy + dy * p - arc * offset;
            frames.push({
              opacity: k === 8 ? 0.15 : 1,
              transform: 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) scale(' + (0.72 + offset * 0.42).toFixed(2) + ')'
            });
          }
          el.animate(frames, { duration: dur, delay: delay, easing: 'linear', fill: 'both' });
        }
        setTimeout(function () {
          if (el.parentNode) el.parentNode.removeChild(el);
          if (idx === n - 1) {
            var pill = (meta.pillSel && target.closest) ? target.closest(meta.pillSel) : null;
            if (!pill && target.querySelector) pill = target.querySelector(meta.pillSel);
            if (pill) {
              pill.classList.remove('ty-pop');
              void pill.offsetWidth;
              pill.classList.add('ty-pop');
            }
            if (kind === 'gold') rollHudNum(doc.getElementById('tyGold'), Math.floor(S.gold), fmt, 460);
            else if (kind === 'dia') rollHudNum(doc.getElementById('tyDia'), S.diamonds, fmt, 460);
            if (typeof onArrive === 'function') onArrive();
          }
        }, dur + delay);
      })(i);
    }
  }
  function flyCoins(fromX, fromY, count) {
    flyResource('gold', fromX, fromY, count);
  }

  function spawnConfetti(cx, cy, count) {
    if (!layer || reducedMotion()) return;
    var cols = ['#fbbf24', '#f472b6', '#38bdf8', '#34d399', '#a78bfa', '#fb7185'];
    var n = count || 24;
    for (var i = 0; i < n; i++) {
      (function (idx) {
        var el = doc.createElement('i');
        el.className = 'ty-burst-confetti';
        var ang = (Math.PI * 2 * idx) / n + (Math.random() - 0.5) * 0.4;
        var dist = 70 + Math.random() * 145;
        el.style.left = cx + 'px';
        el.style.top = cy + 'px';
        el.style.background = cols[idx % cols.length];
        el.style.setProperty('--dx', (Math.cos(ang) * dist).toFixed(1) + 'px');
        el.style.setProperty('--dy', (Math.sin(ang) * dist + 40).toFixed(1) + 'px');
        el.style.setProperty('--rot', (Math.round((Math.random() - 0.5) * 720)) + 'deg');
        el.style.animationDelay = (idx * 14) + 'ms';
        layer.appendChild(el);
        setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 1120 + idx * 14);
      })(i);
    }
  }

  // 统一华丽奖励结算弹窗 showRewardBurst
  function showRewardBurst(opts) {
    opts = opts || {};
    if (!layer) return;
    var prev = doc.getElementById('tyBurstMask');
    if (prev && prev.parentNode) prev.parentNode.removeChild(prev);

    var tier = opts.tier || 2;
    var items = opts.items || [];
    var mask = doc.createElement('div');
    mask.id = 'tyBurstMask';
    mask.className = 'ty-burst-mask t' + tier;

    var cardsHtml = items.map(function (it, idx) {
      var kCls = it.kind === 'gold' ? 'k-gold' : it.kind === 'dia' ? 'k-dia' : it.kind === 'fever' ? 'k-fever' : 'k-item';
      var valAttr = (typeof it.num === 'number' && it.num > 0) ? (' data-roll="' + it.num + '" data-fmt="' + (it.fmt || '') + '" data-pfx="' + esc(it.pfx || '+') + '"') : '';
      return '<div class="ty-burst-item ' + kCls + '" style="animation-delay:' + (120 + idx * 95) + 'ms;">' +
        '<i>' + (it.icon || '🎁') + '</i>' +
        '<b' + valAttr + '>' + esc(it.val || '') + '</b>' +
        '<span>' + esc(it.label || '') + '</span></div>';
    }).join('');

    mask.innerHTML =
      '<div class="ty-burst-rays"></div>' +
      '<div class="ty-burst-card">' +
        '<div class="ty-burst-badge">' + (opts.badge || '🎉') + '</div>' +
        '<div class="ty-burst-title">' + esc(opts.title || '恭喜获得丰厚奖励！') + '</div>' +
        (opts.sub ? '<div class="ty-burst-sub">' + esc(opts.sub) + '</div>' : '') +
        (items.length ? '<div class="ty-burst-items">' + cardsHtml + '</div>' : '') +
        '<button class="ty-btn ' + (tier >= 3 ? 'pink' : 'gold') + '" style="width:100%;min-height:44px;font-size:14px;" data-burst-ok="1">' + esc(opts.btnText || '✨ 开心收下！') + '</button>' +
      '</div>';

    layer.appendChild(mask);
    playChord(tier);
    spawnConfetti(w.innerWidth * 0.5, w.innerHeight * 0.42, tier >= 3 ? 32 : 20);

    // 卡片内数字滚动增长
    var rollEls = mask.querySelectorAll('[data-roll]');
    for (var ri = 0; ri < rollEls.length; ri++) {
      (function (el) {
        var target = Number(el.getAttribute('data-roll')) || 0;
        var fType = el.getAttribute('data-fmt');
        var pfx = el.getAttribute('data-pfx') || '+';
        el.__tyVal = 0;
        rollHudNum(el, target, function (v) {
          return pfx + (fType === 'gold' ? fmt(Math.round(v)) : Math.round(v));
        }, 640);
      })(rollEls[ri]);
    }

    function dismiss() {
      if (!mask.parentNode) return;
      var cx = w.innerWidth * 0.5, cy = w.innerHeight * 0.48;
      var flew = {};
      for (var fi = 0; fi < items.length; fi++) {
        var k = items[fi].kind;
        if ((k === 'gold' || k === 'dia' || k === 'fever' || k === 'heart') && !flew[k]) {
          flew[k] = 1;
          flyResource(k, cx, cy, k === 'dia' ? 6 : 5);
        }
      }
      mask.parentNode.removeChild(mask);
      if (typeof opts.onClose === 'function') opts.onClose();
    }
    mask.addEventListener('click', function (ev) {
      if (ev.target === mask || (ev.target.closest && ev.target.closest('[data-burst-ok]'))) {
        ev.stopPropagation();
        dismiss();
      }
    });
  }

  // 🎰 徽章摇奖 3 格滚轮逐个停转开奖仪式
  function playSlotReelCeremony(drawn, hits, tier, gWin, dWin, round, pickedIds) {
    if (!layer) return;
    var prev = doc.getElementById('tyBurstMask');
    if (prev && prev.parentNode) prev.parentNode.removeChild(prev);
    var pool = D.LOTTO_EMBLEMS;
    var mask = doc.createElement('div');
    mask.id = 'tyBurstMask';
    mask.className = 'ty-burst-mask t2';
    mask.innerHTML =
      '<div class="ty-burst-card" style="max-width:340px;">' +
        '<div class="ty-burst-title">🎰 第 #' + round + ' 期徽章摇奖开奖！</div>' +
        '<div class="ty-reel-box">' +
          '<div class="ty-reel-slot spinning" id="tyReel0">' + pool[0].icon + '</div>' +
          '<div class="ty-reel-slot spinning" id="tyReel1">' + pool[1].icon + '</div>' +
          '<div class="ty-reel-slot spinning" id="tyReel2">' + pool[2].icon + '</div>' +
        '</div>' +
        '<div class="ty-burst-sub" id="tyReelSub">滚轮高速旋转中…</div>' +
      '</div>';
    layer.appendChild(mask);
    playSfx('roll', 2);

    var stopped = [false, false, false];
    var spinTimer = setInterval(function () {
      for (var k = 0; k < 3; k++) {
        if (!stopped[k]) {
          var sl = doc.getElementById('tyReel' + k);
          if (sl) sl.textContent = pool[Math.floor(Math.random() * pool.length)].icon;
        }
      }
    }, 65);

    for (var s = 0; s < 3; s++) {
      (function (idx) {
        setTimeout(function () {
          stopped[idx] = true;
          var sl = doc.getElementById('tyReel' + idx);
          if (sl) {
            sl.textContent = drawn[idx].icon;
            sl.classList.remove('spinning');
            sl.classList.add('landed');
            if (pickedIds && pickedIds.indexOf(drawn[idx].id) >= 0) sl.classList.add('hit');
          }
          playSfx(pickedIds && pickedIds.indexOf(drawn[idx].id) >= 0 ? 'fav' : 'cell', idx + 1);
          if (idx === 2) {
            clearInterval(spinTimer);
            var sub = doc.getElementById('tyReelSub');
            if (sub) sub.textContent = '开奖结果：' + drawn.map(function (x) { return x.icon + x.name; }).join(' · ');
            setTimeout(function () {
              if (!opened || !mask.parentNode) return;
              mask.remove();
              var rItems = [];
              if (dWin > 0) rItems.push({ kind: 'dia', icon: '💎', val: '+' + dWin, num: dWin, label: '星钻大奖' });
              if (gWin > 0) rItems.push({ kind: 'gold', icon: '🪙', val: '+' + fmt(gWin), num: gWin, fmt: 'gold', label: '金币返奖' });
              showRewardBurst({
                badge: hits >= 3 ? '👑' : hits >= 2 ? '🎉' : '🎰',
                title: '第 #' + round + ' 期 · ' + tier.label,
                sub: '命中 ' + hits + ' 枚徽章 [' + drawn.map(function (x) { return x.icon; }).join('') + ']',
                tier: hits >= 2 ? 3 : 2,
                items: rItems
              });
            }, 680);
          }
        }, 560 + idx * 380);
      })(s);
    }
  }

  // 🏺 镇店奇物盲盒 3 步开箱仪式：宝箱抖动 → 破光闪白 → 奇物卡翻转升星展示
  function openRelicCeremony(pickR, oldLv, newLv) {
    if (!layer) return;
    var prev = doc.getElementById('tyBurstMask');
    if (prev && prev.parentNode) prev.parentNode.removeChild(prev);
    var mask = doc.createElement('div');
    mask.id = 'tyBurstMask';
    mask.className = 'ty-burst-mask t3';
    mask.innerHTML =
      '<div class="ty-burst-rays"></div>' +
      '<div style="position:relative;z-index:2;display:flex;flex-direction:column;align-items:center;gap:14px;">' +
        '<div class="ty-relic-chest">🏺</div>' +
        '<div style="color:#fef08a;font-size:15px;font-weight:900;text-shadow:0 2px 10px rgba(0,0,0,0.6);">✨ 正在鉴定镇店奇物…</div>' +
      '</div>';
    layer.appendChild(mask);
    playSfx('charge', 3);

    setTimeout(function () {
      if (!mask.parentNode) return;
      // Step 2: 破光闪白
      var fl = doc.createElement('div');
      fl.className = 'ty-flash-white';
      layer.appendChild(fl);
      setTimeout(function () { if (fl.parentNode) fl.parentNode.removeChild(fl); }, 450);
      playChord(3);
      vibrate(25);
      shakeScreen(false);
      spawnConfetti(w.innerWidth * 0.5, w.innerHeight * 0.45, 30);

      // Step 3: 奇物卡翻转升星展示（支持 Lv.1~10 满阶突破）
      var maxRLv = relicMaxLv();
      var lvColor = newLv >= maxRLv ? '#9333ea' : newLv > 5 ? '#7c3aed' : '#d97706';
      var starsStr = '★'.repeat(Math.min(5, newLv)) + (newLv > 5 ? (' ' + '✦'.repeat(newLv - 5)) : '');
      mask.innerHTML =
        '<div class="ty-burst-rays"></div>' +
        '<div class="ty-burst-card ty-relic-flip">' +
          '<div class="ty-burst-badge">' + pickR.icon + '</div>' +
          '<div class="ty-burst-title">' + (oldLv === 0 ? '🆕 新奇物解锁！' : newLv >= maxRLv ? '👑 镇店奇物满级大圆满！' : '🌟 镇店奇物升级！') + '</div>' +
          '<div style="font-size:16px;font-weight:900;color:#b45309;">【' + esc(pickR.name) + '】</div>' +
          '<div style="font-size:15px;font-weight:900;color:' + lvColor + ';">' +
            (oldLv > 0 ? ('Lv.' + oldLv + ' → ') : '') + 'Lv.' + newLv + ' / ' + maxRLv +
          '</div>' +
          '<div style="font-size:16px;font-weight:900;color:' + lvColor + ';letter-spacing:1.5px;">' + starsStr + '</div>' +
          '<div class="ty-subbox amber" style="width:100%;font-weight:700;">' + esc(pickR.desc) + '</div>' +
          '<button class="ty-btn gold" style="width:100%;min-height:44px;font-size:14px;" data-burst-ok="1">🏺 收入陈列馆！</button>' +
        '</div>';
    }, 760);

    mask.addEventListener('click', function (ev) {
      if (ev.target.closest && ev.target.closest('[data-burst-ok]')) {
        ev.stopPropagation();
        if (mask.parentNode) mask.parentNode.removeChild(mask);
      }
    });
  }

  // 📈 创投路演尽调扫描揭晓动画
  function playDueDiligenceScan(pitch) {
    if (!layer || !pitch) return;
    var box = doc.getElementById('tyPitchCard');
    if (box && !reducedMotion()) {
      box.classList.add('ty-dd-scan-wrap');
      var bar = doc.createElement('div');
      bar.className = 'ty-dd-scan-bar';
      box.appendChild(bar);
      playSfx('charge', 2);
      setTimeout(function () {
        pitch.inspected = true;
        save(); renderBody();
        if (pitch.legit) {
          playChord(2);
          spawnConfetti(w.innerWidth * 0.5, w.innerHeight * 0.5, 16);
          toast('✅ 尽调优质项目！放心签投赢取 10~18💎！', 1);
        } else {
          playSfx('impact', 2);
          shakeScreen(true);
          vibrate([30, 30, 40]);
          toast('⚠️ 尽调爆雷预警！识破伪劣项目，快点「换人」！', 2);
        }
      }, 640);
    } else {
      pitch.inspected = true;
      save(); renderBody();
      toast(pitch.legit ? '✅ 尽调优质项目！' : '⚠️ 尽调爆雷预警！', pitch.legit ? 1 : 2);
    }
  }

  // 🌟 店员特训升星光爆仪式
  function playStarUpCeremony(cardObj, newStars) {
    if (!layer || !cardObj) return;
    showRewardBurst({
      badge: '🌟',
      title: '看板娘特训晋升！',
      sub: cardObj.waifu.skinName + ' 突破至 ' + '★'.repeat(newStars) + ' (' + newStars + '★)',
      tier: 3,
      items: [
        { kind: 'item', icon: '✨', val: '★'.repeat(newStars), label: '永久驻店营收提升' }
      ],
      btnText: '💖 太棒了！'
    });
  }

  // ==================== 状态初始化与存档 ====================
  function mkPitch(gps) {
    var tpl = D.PITCHES[Math.floor(Math.random() * D.PITCHES.length)];
    var legit = Math.random() < 0.62;
    var cost = Math.max(300, Math.round(Math.max(10, gps) * 26));
    return {
      title: tpl.title, founder: tpl.founder, sec: tpl.sec,
      legit: legit, inspected: false,
      good: tpl.good, trap: tpl.trap,
      cost: cost, ddCost: Math.max(55, Math.round(cost * 0.16))
    };
  }

  function mkStocks() {
    var out = {}, i, j;
    for (i = 0; i < D.STOCKS.length; i++) {
      var sd = D.STOCKS[i], p = sd.base, h = [];
      for (j = 0; j < 24; j++) {
        p = Math.max(sd.base * 0.45, Math.min(sd.base * 2.2, p + (Math.random() - 0.5) * sd.vol * sd.base * 0.6));
        h.push(Number(p.toFixed(1)));
      }
      out[sd.id] = { price: h[h.length - 1], history: h, shares: 0, avgCost: 0, boughtAt: 0, divTicks: 0 };
    }
    return out;
  }

  function freshState() {
    var shops = {}, i;
    for (i = 0; i < D.SHOPS.length; i++) {
      var sh = D.SHOPS[i];
      shops[sh.id] = { owned: false, level: 0, staffIds: new Array(sh.slots).fill(null), prods: [] };
    }
    var now = Date.now();
    return {
      ver: 3,
      balance: 'festival-v1',
      gold: 160,
      diamonds: 0, // 严格仅由彩票与创投产出！
      vouchers: 1, // 开局赠 1 张刮刮乐体验礼券
      intelCards: 1,
      relicBoxes: 0,
      gifts: { g_daifuku: 1, g_ribbon: 0, g_vinyl: 0 },
      prosperity: 0,
      fever: 0,
      feverUntil: 0,

      currentDistrict: 'sakura',
      unlockedDist: { sakura: true, akiba: false, harajuku: false, skyline: false, citadel: false, cosmos: false },
      wonders: { sakura: 0, akiba: 0, harajuku: 0, skyline: 0, cosmos: 0 },
      citadel: { invested: 0, vault: 0, totalHarvested: 0, ornaments: {} },
      diaGoldEx: { day: '', used: 0 },
      lanternTickets: 3,
      nextLanternTicketAt: now + 360000,
      lanternBuffUntil: 0,
      lanternBuffVal: 0,
      shrineDiscLeft: 0,
      shrineCdUntil: 0,
      auctionCdUntil: 0,
      alchemyCodex: {},
      alchLog: [],
      upgMode: 1,
      shops: shops,
      cardStars: {}, // modelKey -> 特训星级 (1~5)
      prodStars: {}, // shopId:prodId -> 火候品级 (1~3)
      hawkCd: {},    // shopId -> 店前揽客冷却截止时间戳
      chefCd: {},    // shopId -> 主厨特调冷却截止时间戳
      combo: 0,
      comboUntil: 0,

      // 首席秘书娘互动与好感（摸头好感充能机制：每 15 分钟回 1 次，上限 5 次，杜绝无限连点刷好感）
      secKey: '',
      secExp: 0,
      secLv: 1,
      secPatCharges: 5,
      nextSecPatAt: now + 900000,
      lastSecPatAt: 0,
      secLineIdx: 0,
      lastAutoTipAt: now,

      // 彩票：九宫格雷达 & 70秒徽章摇奖
      scratchStock: 3,
      nextScratchAt: now + D.SCRATCH_CFG.baseRestockSec * 1000,
      scratch: null,
      lottoRound: 1,
      lottoDrawAt: now + D.LOTTO_CFG.intervalSec * 1000,
      lottoDraft: ['sakura', 'neko', 'whale'],
      lottoPicked: [],
      lottoBet: 0,
      lottoLog: [],

      // 创投：股票 & 路演
      stocks: mkStocks(),
      selStock: 'st_food',
      news: D.STOCK_NEWS[0],
      nextStockAt: now + 2500,
      nextNewsAt: now + 18000,
      pitch: mkPitch(10),
      activePitch: null,
      investLog: [],

      // 远征、奇物与祭典
      activeExps: {}, // expId -> { teamKeys, startAt, endAt }
      expDoneCount: 0,
      relics: {},     // relicId -> starLv (1~10)
      activeFestival: null, // { id, endAt, clicks, goalDone }
      festCdUntil: {},
      festWinCount: 0,

      // 委托与突发事件
      claimedQuests: {},
      claimedQuestGold: {},  // Older saves only know the claim flag. Never infer past payouts from today's rate.
      streetEvent: null,
      nextEventAt: now + 30000,
      ftueDone: false,
      lastTickAt: now
    };
  }

  var saveBlocked = false, saveFailed = false;
  var S = (function () {
    var f = freshState(), raw;
    // Preserve malformed or future balances instead of concatenating strings,
    // silently resetting an investment, or saving over the original.
    function validProgress(value, keys) {
      if (value == null) return true;
      if (typeof value !== 'object' || Array.isArray(value)) return false;
      return keys.every(function (key) {
        var n = value[key];
        return n === undefined || (typeof n === 'number' && isFinite(n) && n >= 0);
      });
    }
    function validMap(value) {
      return value === undefined || (!!value && typeof value === 'object' && !Array.isArray(value));
    }
    function validAccess(access) {
      if (!access) return true;
      function flag(value) { return value === true || value === 1; }
      function known(value) { return value == null || value === 0 || value === false || flag(value); }
      return known(access.citadel) && known(access.cosmos) && (!flag(access.cosmos) || flag(access.citadel));
    }
    try {
      var text = w.Native.readFile(STORE);
      if (text == null || text === '') return f;
      raw = JSON.parse(text);
    } catch (err) { saveBlocked = true; return f; }
    if (!raw || raw.ver !== 3 || typeof raw.gold !== 'number' || !isFinite(raw.gold) ||
        !raw.shops || typeof raw.shops !== 'object' || Array.isArray(raw.shops) ||
        ![raw.claimedQuests, raw.claimedQuestGold, raw.relics, raw.unlockedDist, raw.wonders, raw.gifts].every(validMap) ||
        !validAccess(raw.unlockedDist) ||
        (raw.relics && !D.RELICS.every(function (r) {
          var lv = raw.relics[r.id];
          return lv === undefined || (Number.isInteger(lv) && lv >= 0 && lv <= relicMaxLv());
        })) ||
        !validProgress(raw.citadel, ['invested', 'vault', 'totalHarvested']) ||
        !validProgress(raw.diaGoldEx, ['used']) ||
        (raw.citadel && !validProgress(raw.citadel.ornaments, D.CITADEL_CFG.ornaments.map(function (o) { return o.id; }))) ||
        (raw.balance != null && ['classic', 'festival-v1'].indexOf(raw.balance) < 0)) {
      saveBlocked = true;
      return f;
    }
    if (!raw.balance) raw.balance = raw.wonders && raw.lanternTickets != null ? 'festival-v1' : 'classic';
    if (raw.balance === 'classic') D.useClassicPrices();
    var k;
    var missingGuide = typeof raw.ftueDone !== 'boolean';
    for (k in f) if (raw[k] === undefined) raw[k] = f[k];
    raw.shops = Object.assign({}, f.shops, raw.shops || {});
    raw.unlockedDist = Object.assign({}, f.unlockedDist, raw.unlockedDist || {});
    // 已有团队测试档可能有这个免费街区的临时标记。它不计入「四方领主」。
    delete raw.unlockedDist.lantern;
    raw.wonders = Object.assign({}, f.wonders, raw.wonders || {});
    raw.citadel = Object.assign({ invested: 0, vault: 0, totalHarvested: 0, ornaments: {} }, raw.citadel || {});
    raw.citadel.ornaments = Object.assign({}, raw.citadel.ornaments || {});
    raw.diaGoldEx = Object.assign({ day: '', used: 0 }, raw.diaGoldEx || {});
    if (typeof raw.secPatCharges !== 'number' || !isFinite(raw.secPatCharges)) raw.secPatCharges = 5;
    if (typeof raw.nextSecPatAt !== 'number' || !isFinite(raw.nextSecPatAt)) raw.nextSecPatAt = Date.now() + 900000;
    if (typeof raw.lastSecPatAt !== 'number' || !isFinite(raw.lastSecPatAt)) raw.lastSecPatAt = 0;
    if (!D.DISTRICTS.some(function (d) { return d.id === raw.currentDistrict; })) raw.currentDistrict = 'sakura';
    // A locked preview saved by an earlier build must not become the active map.
    if (raw.currentDistrict === 'cosmos' && !raw.unlockedDist.cosmos) {
      raw.currentDistrict = raw.unlockedDist.citadel ? 'citadel' : raw.unlockedDist.skyline ? 'skyline' : 'sakura';
    }
    for (var i = 0; i < D.SHOPS.length; i++) {
      var sh = D.SHOPS[i], st = raw.shops[sh.id];
      if (!st || !Array.isArray(st.staffIds) || st.staffIds.length !== sh.slots) {
        raw.shops[sh.id] = {
          owned: !!(st && st.owned),
          level: (st && st.level) || 0,
          staffIds: new Array(sh.slots).fill(null).map(function (_, idx) { return (st && st.staffIds && st.staffIds[idx]) || null; }),
          prods: (st && Array.isArray(st.prods)) ? st.prods : []
        };
      }
    }
    // 老存档自动跳过新手引导，新用户才展示 4 步上手指引
    if (missingGuide) {
      var ownedC0 = 0, staffC0 = 0;
      for (var fi0 = 0; fi0 < D.SHOPS.length; fi0++) {
        var st0 = raw.shops[D.SHOPS[fi0].id];
        if (st0 && st0.owned) {
          ownedC0++;
          for (var sj0 = 0; sj0 < (st0.staffIds || []).length; sj0++) if (st0.staffIds[sj0]) staffC0++;
        }
      }
      raw.ftueDone = (ownedC0 >= 2 && staffC0 >= 1);
    }
    return raw;
  })();

  function save() {
    if (saveBlocked) return false;
    var ok = C.store.set(STORE, S);
    if (!ok && !saveFailed) toast('商业街存档未写入，请检查设备剩余空间。');
    saveFailed = !ok;
    if (ok && w.RewardCenter) w.RewardCenter.sync('tycoon');
    return !!ok;
  }

  // Do not show a success animation or leave a half-unlocked district on a failed write.
  function unlockDistrict(id, cost) {
    var previous = { currentDistrict: S.currentDistrict, gold: S.gold, unlockedDist: S.unlockedDist };
    S.unlockedDist = Object.assign({}, S.unlockedDist);
    S.unlockedDist[id] = true;
    S.gold -= cost;
    S.currentDistrict = id;
    if (save()) return true;
    Object.assign(S, previous);
    return false;
  }

  // ==================== 与 model-hub 抽卡系统 (Game) 数据桥接 ====================
  function getCatalogMap() {
    var map = {}, list = [];
    if (w.Game && w.Game.catalog) {
      var c = w.Game.catalog();
      list = (c && c.list) || [];
      for (var i = 0; i < list.length; i++) map[list[i].key] = list[i];
    }
    return { map: map, list: list };
  }

  function getOwnedCards() {
    var col = (w.Game && w.Game.collectedMap) ? w.Game.collectedMap() : {};
    var dupes = (w.Game && w.Game.dupeMap) ? w.Game.dupeMap() : {};
    var cat = getCatalogMap().map;
    var out = [], k;
    var rarRank = { UR: 4, SSR: 3, SR: 2, R: 1 };
    for (k in col) {
      var m = cat[k];
      if (!m) {
        m = { key: k, name: k, creator: col[k] || 'OpenAI', rarity: 'R', score: 30, axes: [40, 50, 50, 50, 40, 50] };
      }
      var wf = TS.resolveCardWaifu(m);
      var dupCnt = dupes[m.key] || 0;
      var trained = S.cardStars[m.key] || 1;
      // 抽卡重复卡联动：每抽到 2 张同款重复卡自动解锁 +1★ 潜能突破（最多直升 +2★），与星钻特训叠加封顶 5★
      var freeBonus = Math.min(2, Math.floor(dupCnt / 2));
      var effStars = Math.min(5, trained + freeBonus);
      out.push({
        key: m.key,
        name: m.name,
        creator: m.creator,
        rarity: m.rarity || 'R',
        score: typeof m.score === 'number' ? m.score : 35,
        axes: m.axes || [50, 50, 50, 50, 50, 50],
        waifu: wf,
        dupes: dupCnt,
        trainedStars: trained,
        stars: effStars
      });
    }
    out.sort(function (a, b) {
      return (rarRank[b.rarity] - rarRank[a.rarity]) || (b.stars - a.stars) || (b.score - a.score);
    });
    return out;
  }

  function findCardAssignment(cardKey) {
    var i, sh, idx;
    for (i = 0; i < D.SHOPS.length; i++) {
      sh = D.SHOPS[i];
      idx = S.shops[sh.id].staffIds.indexOf(cardKey);
      if (idx >= 0) return { kind: 'shop', shopId: sh.id, slot: idx, label: sh.name };
    }
    for (var eid in S.activeExps) {
      var ex = S.activeExps[eid];
      if (ex && ex.teamKeys && ex.teamKeys.indexOf(cardKey) >= 0) {
        return { kind: 'exp', expId: eid, label: '远征中' };
      }
    }
    return null;
  }

  // ==================== 镇店奇物与羁绊全局被动汇总 ====================
  function relicBonus(effectType) {
    var tot = 0, i, r, lv;
    for (i = 0; i < D.RELICS.length; i++) {
      r = D.RELICS[i];
      lv = S.relics[r.id] || 0;
      if (lv > 0 && r.effectType === effectType) {
        // Preserve the exact Lv.1–5 contribution and apply the new cap only above it.
        var oldMax = 5 * r.valPerLv;
        tot += lv <= 5 ? lv * r.valPerLv : oldMax + (r.maxBonus - oldMax) * (lv - 5) / (relicMaxLv() - 5);
      }
    }
    return tot;
  }

  function activeFamilyBondBonus(ownedCards) {
    var famCounts = {}, ssrPlus = 0, urCnt = 0, i, c;
    for (i = 0; i < ownedCards.length; i++) {
      c = ownedCards[i];
      famCounts[c.waifu.fam] = (famCounts[c.waifu.fam] || 0) + 1;
      if (c.rarity === 'SSR' || c.rarity === 'UR') ssrPlus++;
      if (c.rarity === 'UR') urCnt++;
    }
    var bonus = 0, activeIds = {};
    for (i = 0; i < D.FAMILY_BONDS.length; i++) {
      var b = D.FAMILY_BONDS[i], ok = true;
      if (b.fams) {
        for (var j = 0; j < b.fams.length; j++) {
          if ((famCounts[b.fams[j]] || 0) < (b.needEach || 1)) { ok = false; break; }
        }
      }
      if (b.minSSRPlus && ssrPlus < b.minSSRPlus) ok = false;
      if (b.minUR && urCnt < b.minUR) ok = false;
      if (ok) { bonus += b.bonusPct; activeIds[b.id] = 1; }
    }
    return { bonus: bonus, activeIds: activeIds };
  }

  // 计算单张模型卡对指定商铺的营收加成与省钱折扣（严格走 D.CALC 线性加法池，杜绝指数膨胀）
  function calcCardShopEffect(card, shopDef) {
    if (!card) return { bonus: 0, matched: false, saveDisc: 0 };
    var cb = D.CARD_BALANCE;
    var rar = card.rarity || 'R';
    var famCfg = D.FAMILIES[card.waifu.fam];
    var matched = !!(famCfg && shopDef && famCfg.specialty === shopDef.cat);
    var bonus = D.CALC.cardBonus(rar, card.score || 30, card.stars || 1, matched);
    var saveAxis = (card.axes && typeof card.axes[3] === 'number') ? card.axes[3] : 50;
    var saveDisc = Math.min(cb.saveDiscPerCard, (saveAxis / 100) * cb.saveDiscPerCard);
    return { bonus: bonus, matched: matched, saveDisc: saveDisc };
  }

  function shopMilestoneMult(lv) {
    var m = 1, i;
    for (i = 0; i < D.MILESTONES.length; i++) {
      if (lv >= D.MILESTONES[i].lv) m *= D.MILESTONES[i].mult;
    }
    return m;
  }

  function prodQualityMult(shopId, prodId) {
    var st = (S.prodStars && S.prodStars[shopId + ':' + prodId]) || 1;
    return st >= 3 ? 1.25 : st === 2 ? 1.12 : 1.0;
  }

  function getShopBreakdown(shopDef, ownedMap, bondBonus, now, previewLevel) {
    var st = S.shops[shopDef.id];
    if (!previewLevel && (!st || !st.owned)) return { gps: 0, baseGpsNow: 0, staffRate: 0, rawStaffRate: 0, saveDisc: 0, msMult: 1 };
    var level = previewLevel || st.level, msMult = shopMilestoneMult(level);
    var prodMult = 0, i;
    for (i = 0; i < shopDef.products.length; i++) {
      var pd = shopDef.products[i];
      if (st.prods.indexOf(pd.id) >= 0) prodMult += pd.mult * prodQualityMult(shopDef.id, pd.id);
    }
    var rawStaffRate = 0, saveDisc = relicBonus('upg_discount');
    for (i = 0; i < st.staffIds.length; i++) {
      var ck = st.staffIds[i];
      if (ck && ownedMap[ck]) {
        var ef = calcCardShopEffect(ownedMap[ck], shopDef);
        rawStaffRate += ef.bonus;
        saveDisc += ef.saveDisc;
      }
    }
    // 店员总加成走软上限曲线（最高逼近 +300%），所有常驻加成进入同一加法池
    var staffRate = D.CALC.softCap(rawStaffRate, D.CARD_BALANCE.staffSoftCap);
    saveDisc = Math.min(D.CARD_BALANCE.saveDiscCap || 0.35, saveDisc);

    var catRelic = relicBonus('cat_' + shopDef.cat);
    var globalRelic = relicBonus('global_gps');
    var secBonus = (S.secLv - 1) * 0.06;
    // 第五街区「炼金秘饮图鉴」永久全街被动（每款 +1.2%，全齐 +12%）+ 夜巡「幽巷商道威望」永久全街被动（每级 +2.5%，满级 +12.5%），与全局 900 天经济曲线对齐
    var alchPerm = Object.keys(S.alchemyCodex || {}).length * 0.012;
    var divePerks = S.play && w.TycoonPlay && w.TycoonPlay.supported() && S.play.dive.perks;
    var patrolPerm = (divePerks && typeof divePerks.street === 'number') ? (Math.max(0, Math.min(5, divePerks.street)) * 0.025) : 0;
    // 当前商业街专属「传世伟大建筑」加成（仅作用于本街 7 家商铺，进入加算池，Lv1~5: +15% ~ +90%）
    var wDef = D.WONDERS && D.WONDERS[shopDef.district];
    var wLv = (S.wonders && S.wonders[shopDef.district]) || 0;
    var wonderBonus = (wDef && wLv > 0) ? (wDef.bonuses[Math.min(wLv, wDef.bonuses.length) - 1] || 0) : 0;
    var pool = prodMult + staffRate + bondBonus + globalRelic + catRelic + secBonus + alchPerm + patrolPerm + wonderBonus;

    var temp = 0;
    if (S.feverUntil > now) temp += 0.85;
    if (S.lanternBuffUntil && S.lanternBuffUntil > now) temp += (S.lanternBuffVal || 0.15);
    if (S.activeFestival && S.activeFestival.endAt > now) {
      var fd = D.FESTIVALS.filter(function (f) { return f.id === S.activeFestival.id; })[0];
      if (fd && fd.district === shopDef.district && fd.targetCats.indexOf(shopDef.cat) >= 0) {
        temp += Math.max(0.5, (fd.mult - 1) + relicBonus('fest_mult'));
      }
    }

    var baseGpsNow = D.CALC.shopGps(shopDef.baseGps, level, msMult, pool, 0);
    var gps = D.CALC.shopGps(shopDef.baseGps, level, msMult, pool, temp);
    return { gps: gps, baseGpsNow: baseGpsNow, staffRate: staffRate, rawStaffRate: rawStaffRate, saveDisc: saveDisc, msMult: msMult };
  }

  function getTotalGps(now) {
    now = now || Date.now();
    var cards = getOwnedCards(), cmap = {}, i;
    for (i = 0; i < cards.length; i++) cmap[cards[i].key] = cards[i];
    var bb = activeFamilyBondBonus(cards).bonus;
    var sum = 0;
    for (i = 0; i < D.SHOPS.length; i++) {
      sum += getShopBreakdown(D.SHOPS[i], cmap, bb, now).gps;
    }
    return sum;
  }

  // 无临时爆发倍率（排除 FEVER / 祭典）的稳态基准秒产：所有事件/远征/彩票/互动收益一律以此为基准，彻底斩断倍率套娃！
  function getBaseGps() {
    var cards = getOwnedCards(), cmap = {}, i;
    for (i = 0; i < cards.length; i++) cmap[cards[i].key] = cards[i];
    var bb = activeFamilyBondBonus(cards).bonus;
    var sum = 0;
    for (i = 0; i < D.SHOPS.length; i++) {
      sum += getShopBreakdown(D.SHOPS[i], cmap, bb, 0).baseGpsNow;
    }
    return sum;
  }

  function getUpgradePlan(shopDef, ownedMap) {
    var st = S.shops[shopDef.id];
    if (!st || !st.owned) return { count: 0, cost: 0 };
    var disc = getShopBreakdown(shopDef, ownedMap, 0, Date.now()).saveDisc;
    if (S.shrineDiscLeft && S.shrineDiscLeft > 0) disc = Math.min(0.38, disc + 0.10);
    var mode = S.upgMode;
    var maxSteps = mode === 1 ? 1 : mode === 10 ? 10 : 80;
    var lv = st.level, tot = 0, cnt = 0, i;
    for (i = 0; i < maxSteps; i++) {
      var stepCost = Math.max(10, Math.round(shopDef.upgBase * Math.pow(shopDef.upgGrow, Math.max(0, lv - 1)) * (1 - disc)));
      if (mode === 'max' && cnt > 0 && tot + stepCost > S.gold) break;
      tot += stepCost; lv++; cnt++;
      if (mode === 'max' && tot > S.gold) return { count: 1, cost: stepCost };
    }
    return { count: cnt, cost: tot };
  }

  function addFever(val) {
    var now = Date.now();
    if (S.feverUntil > now) return false;
    S.fever = Math.min(100, S.fever + val);
    if (S.fever >= 100) {
      S.fever = 0;
      var dur = 25 + relicBonus('fever_dur');
      S.feverUntil = now + dur * 1000;
      return true;
    }
    return false;
  }

  // ==================== 经济与后台 Tick ====================
  function scratchRestockSec() {
    return Math.max(12, D.SCRATCH_CFG.baseRestockSec - relicBonus('scratch_cd'));
  }
  function stockProfitThreshold() {
    return Math.max(0.035, 0.08 - relicBonus('stock_threshold'));
  }

  function fmtAway(sec) {
    if (sec < 60) return sec + ' 秒';
    var m = Math.floor(sec / 60), s = sec % 60;
    if (m < 60) return m + ' 分 ' + (s ? s + ' 秒' : '');
    var h = Math.floor(m / 60), rm = m % 60;
    return h + ' 小时 ' + rm + ' 分';
  }

  // 统一后台/切屏/锁屏/离线满速结算（支持最长 24 小时，奇物【女仆长的银怀表】前五级每级增加12小时，之后继续提升效率！）
  function settleBackgroundTime(now, showReport) {
    now = now || Date.now();
    var rawSec = Math.floor((now - (S.lastTickAt || now)) / 1000);
    if (rawSec < 2) {
      S.lastTickAt = now;
      return null;
    }
    var watchLv = (S.relics && S.relics.r_watch) || 0;
    var maxHours = 24 + Math.min(5, watchLv) * 12;
    var awaySec = Math.min(maxHours * 3600, rawSec);

    var gps = getBaseGps();
    var eff = 1.0 + relicBonus('offline_cap'); // 基础即 100% 满速无折损！
    var offGold = Math.round(gps * awaySec * eff);
    if (S.secLv >= 3 && gps > 0) {
      offGold += Math.round(Math.floor(awaySec / 14) * gps * 1.1);
    }
    if (offGold > 0) S.gold += offGold;

    // 刮刮乐库存与灯火券离线自动补货
    var rSec = scratchRestockSec();
    var refilled = 0;
    if (S.scratchStock < D.SCRATCH_CFG.maxStock) {
      var canAdd = Math.floor(awaySec / rSec);
      if (canAdd > 0) {
        refilled = Math.min(D.SCRATCH_CFG.maxStock - S.scratchStock, canAdd);
        S.scratchStock += refilled;
        S.nextScratchAt = now + rSec * 1000;
      }
    }
    if ((S.lanternTickets || 0) < 4) {
      var addLt = Math.floor(awaySec / 360);
      if (addLt > 0) {
        S.lanternTickets = Math.min(4, (S.lanternTickets || 0) + addLt);
        S.nextLanternTicketAt = now + 360000;
      }
    }
    if ((S.secPatCharges || 0) < 5) {
      var addPat = Math.floor(awaySec / 900);
      if (addPat > 0) {
        S.secPatCharges = Math.min(5, (S.secPatCharges || 0) + addPat);
        S.nextSecPatAt = now + 900000;
      }
    }

    // 离线盈利股票股东分红（严格来自投资收益，单次离线封顶 20 💎）
    var offDia = 0;
    if (awaySec >= 120) {
      var th = stockProfitThreshold(), si;
      for (si = 0; si < D.STOCKS.length; si++) {
        var sd = D.STOCKS[si], mst = S.stocks[sd.id];
        if (mst && mst.shares > 0 && mst.price >= mst.avgCost * (1 + th * 0.5)) {
          if (mst.shares * mst.avgCost >= Math.max(80, gps * 3)) {
            offDia += Math.min(10, Math.floor(awaySec / 180));
          }
        }
      }
      if (offDia > 20) offDia = 20;
      if (offDia > 0) {
        S.diamonds += offDia;
        S.investLog.unshift('🌙 离线盈利持仓股东分红：+' + offDia + ' 💎');
        if (S.investLog.length > 10) S.investLog.pop();
      }
    }

    // 第六街区「星核星钻圣塔」离线/后台产钻入池（受储钻池上限与离线效率约束，防无限通胀）
    var offCitadel = stepCitadelVault(awaySec, true);

    // 检查已完成的远征与路演孵化
    var doneExps = 0, eid;
    for (eid in S.activeExps) {
      if (S.activeExps[eid] && now >= S.activeExps[eid].endAt) doneExps++;
    }
    var pitchDone = !!(S.activePitch && now >= S.activePitch.endAt);

    S.lastTickAt = now;
    save();

    var report = { awaySec: awaySec, offGold: offGold, offDia: offDia, offCitadelDia: offCitadel.gainedWhole, refilled: refilled, doneExps: doneExps, pitchDone: pitchDone, effPct: Math.round(eff * 100), maxHours: maxHours };
    if (showReport && awaySec >= 15 && (offGold > 0 || offDia > 0 || offCitadel.gainedWhole > 0 || refilled > 0 || doneExps > 0 || pitchDone)) {
      var extras = [];
      if (offDia > 0) extras.push('💎 盈利持股股东分红 +' + offDia + ' 星钻');
      if (offCitadel.gainedWhole > 0) extras.push('💎 星核星钻圣塔已精炼 +' + offCitadel.gainedWhole + ' 星钻（可前往星钻秘境收获）');
      if (refilled > 0) extras.push('🎫 刮刮乐自动补货 +' + refilled + ' 张');
      if (doneExps > 0) extras.push('🛵 ' + doneExps + ' 支远征小队已满载归来！');
      if (pitchDone) extras.push('🚀 创投路演项目已孵化完毕可结算！');
      showModal(
        '<div class="ty-sec-title"><span>🌙 秘书娘的后台/离线收益账本</span><button class="ty-btn sm" data-ty="m-close">✕</button></div>' +
        '<p style="margin:0;font-size:13px;line-height:1.5;">“店长欢迎回来♡ 后台挂机的 <b>' + esc(fmtAway(awaySec)) + '</b> 里，商业街按 <b>' + report.effPct + '% 满速</b>运转（最长支持离线 ' + maxHours + ' 小时）！”</p>' +
        (offGold > 0 ? '<div style="font-size:22px;font-weight:900;color:#d97706;text-align:center;padding:6px 0;">🪙 后台进账 +' + fmt(offGold) + ' 金币</div>' : '') +
        (extras.length ? '<div class="ty-subbox amber" style="line-height:1.65;">' + extras.map(esc).join('<br>') + '</div>' : '') +
        '<button class="ty-btn pink" data-ty="m-close">开心收下全部收益！</button>',
        'ledger'
      );
    }
    return report;
  }

  function tick() {
    // 关键：未打开商业街或 App 在后台/息屏时绝不覆盖 S.lastTickAt，确保 100% 离线/后台时间完整累计！
    if (!opened || doc.hidden) return;
    var now = Date.now();
    if (now - (S.lastTickAt || now) >= 15000) {
      settleBackgroundTime(now, true);
      renderHeader();
      renderBody();
      return;
    }
    var dt = Math.max(0, (now - S.lastTickAt) / 1000);
    S.lastTickAt = now;

    var gps = getTotalGps(now), baseGps = getBaseGps();
    if (gps > 0 && dt > 0) S.gold += gps * dt;
    if (dt > 0) stepCitadelVault(dt, false);

    // 首席秘书 Lv.3+ 特权：每 14 秒自动接待一次街区顾客！
    if (S.secLv >= 3 && baseGps > 0 && now - (S.lastAutoTipAt || 0) >= 14000) {
      S.lastAutoTipAt = now;
      S.gold += baseGps * 1.1;
    }

    // 刮刮乐补货 + 灯火券自动恢复（每 6 分钟 +1，上限 4）
    var rSec = scratchRestockSec();
    if (S.scratchStock < D.SCRATCH_CFG.maxStock && now >= S.nextScratchAt) {
      S.scratchStock += 1;
      S.nextScratchAt = now + rSec * 1000;
    } else if (S.scratchStock >= D.SCRATCH_CFG.maxStock) {
      S.nextScratchAt = now + rSec * 1000;
    }
    if ((S.lanternTickets || 0) < 4 && now >= (S.nextLanternTicketAt || 0)) {
      S.lanternTickets = (S.lanternTickets || 0) + 1;
      S.nextLanternTicketAt = now + 360000;
    } else if ((S.lanternTickets || 0) >= 4) {
      S.nextLanternTicketAt = now + 360000;
    }
    if ((S.secPatCharges || 0) < 5 && now >= (S.nextSecPatAt || 0)) {
      S.secPatCharges = (S.secPatCharges || 0) + 1;
      S.nextSecPatAt = now + 900000;
    } else if ((S.secPatCharges || 0) >= 5) {
      S.nextSecPatAt = now + 900000;
    }

    // 70秒徽章摇奖机开奖
    if (now >= S.lottoDrawAt) {
      var pool = D.LOTTO_EMBLEMS.slice(), drawn = [], di;
      for (di = 0; di < 3; di++) {
        var rIdx = Math.floor(Math.random() * pool.length);
        drawn.push(pool.splice(rIdx, 1)[0]);
      }
      if (S.lottoPicked && S.lottoPicked.length === 3) {
        var pickedCopy = S.lottoPicked.slice();
        var drawRound = S.lottoRound;
        var hits = pickedCopy.filter(function (id) {
          return drawn.some(function (x) { return x.id === id; });
        }).length;
        var tier = D.LOTTO_CFG.tiers[hits];
        var gWin = Math.round(S.lottoBet * tier.goldMult);
        var dWin = tier.dia;
        S.gold += gWin; S.diamonds += dWin;
        var msg = '🎰 第#' + drawRound + '期开奖 [' + drawn.map(function (x) { return x.icon; }).join('') + ']：' + tier.label + ' (+' + dWin + '💎)';
        S.lottoLog.unshift(msg);
        if (S.lottoLog.length > 10) S.lottoLog.pop();
        S.lottoPicked = []; S.lottoBet = 0;
        if (opened) {
          renderBody();
          playSlotReelCeremony(drawn, hits, tier, gWin, dWin, drawRound, pickedCopy);
        }
      }
      S.lottoRound += 1;
      S.lottoDrawAt = now + D.LOTTO_CFG.intervalSec * 1000;
    }

    // 股票波动 & 股东钻石分红
    if (now >= S.nextStockAt) {
      S.nextStockAt = now + 2500;
      var th = stockProfitThreshold();
      for (var si = 0; si < D.STOCKS.length; si++) {
        var sd = D.STOCKS[si], mst = S.stocks[sd.id];
        var bias = (S.news && S.news.stockId === sd.id) ? S.news.bias : 0;
        var rev = ((sd.base - mst.price) / sd.base) * 0.08;
        var shock = (Math.random() - 0.5) * 2 * sd.vol + bias * 0.34 + rev;
        mst.price = Number(Math.max(sd.base * 0.35, Math.min(sd.base * 2.8, mst.price * (1 + shock))).toFixed(1));
        mst.history.push(mst.price);
        // One pending order per fictional listing. No funds are locked.
        var order=mst.order;
        if (order && (order.sell ? mst.price>=order.limit : mst.price<=order.limit)) {
          delete mst.order;
          var qty=order.qty, amount=qty*mst.price;
          var ok=Number.isSafeInteger(qty) && qty>0 && (order.sell ? mst.shares>=qty : S.gold>=amount);
          if (ok && order.sell) {
            mst.shares-=qty; S.gold+=amount;
            if (!mst.shares) {mst.avgCost=0; mst.divTicks=0;}
          } else if (ok) {
            if (!mst.shares) mst.boughtAt=now;
            mst.avgCost=(mst.avgCost*mst.shares+amount)/(mst.shares+qty);
            mst.shares+=qty; S.gold-=amount;
          }
          mst.receipt=ok ? (order.sell?'卖出':'买入')+qty+' 股 · 成交价 '+mst.price : '余额或持仓不足，委托已撤销';
          save();
        }
        if (mst.history.length > 26) mst.history.shift();

        if (mst.shares > 0 && mst.price >= mst.avgCost * (1 + th * 0.7)) {
          mst.divTicks = (mst.divTicks || 0) + 1;
          if (mst.divTicks >= 16) {
            mst.divTicks = 0;
            if (mst.shares * mst.avgCost >= Math.max(100, gps * 4)) {
              var dd = randInt(2, 4);
              S.diamonds += dd;
              var dmsg = '💼 【' + sd.name + '】盈利持仓股东红利：+' + dd + ' 💎';
              S.investLog.unshift(dmsg);
              if (S.investLog.length > 10) S.investLog.pop();
              if (opened) toast(dmsg);
            }
          }
        }
      }
      if (opened && activeDrawer === 'invest') renderBody();
    }

    if (now >= S.nextNewsAt) {
      S.nextNewsAt = now + randInt(17, 25) * 1000;
      S.news = D.STOCK_NEWS[Math.floor(Math.random() * D.STOCK_NEWS.length)];
      if (opened && activeDrawer === 'invest') renderBody();
    }

    // 随机街区事件：16类丰富事件 + 防连重洗牌记忆 + 跨街区真随机，每次只发生在1条已解锁主街！
    var anyShop = D.SHOPS.some(function (x) { return S.shops[x.id] && S.shops[x.id].owned; });
    if (anyShop && !S.streetEvent && now >= S.nextEventAt) {
      var mainDists = ['sakura', 'akiba', 'harajuku', 'skyline', 'cosmos'].filter(function (did) { return !!S.unlockedDist[did]; });
      var distPool = mainDists.length > 1 ? mainDists.filter(function (did) { return did !== S.lastEventDist; }) : mainDists;
      var evDist = distPool.length ? distPool[Math.floor(Math.random() * distPool.length)] : 'sakura';
      var recent = Array.isArray(S.recentEvents) ? S.recentEvents : [];
      var candEvs = D.STREET_EVENTS.filter(function (e) {
        return (!e.districts || e.districts.indexOf(evDist) >= 0) && recent.indexOf(e.id) < 0;
      });
      if (!candEvs.length) {
        // A district with a short list can repeat its oldest eligible event.
        candEvs = D.STREET_EVENTS.filter(function (e) {
          return (!e.districts || e.districts.indexOf(evDist) >= 0) && e.id !== recent[recent.length - 1];
        });
      }
      if (!candEvs.length) candEvs = D.STREET_EVENTS.slice();
      var rawEv = candEvs[Math.floor(Math.random() * candEvs.length)];
      S.lastEventDist = evDist;
      S.recentEvents = recent.concat([rawEv.id]).slice(-6);
      S.streetEvent = Object.assign({}, rawEv, { district: evDist });
      var evDObj = D.DISTRICTS.filter(function (d) { return d.id === evDist; })[0];
      if (opened) {
        toast(S.streetEvent.icon + ' 【' + (evDObj ? evDObj.name : '商业街') + '】突发：' + S.streetEvent.title, 2);
        renderHeader();
        if (!modalOpen && S.currentDistrict === evDist) focusEvent(true);
      }
    }

    if (opened) {
      patchTop();
      if (!subStack.length && activeDrawer && (activeDrawer === 'shops' || activeDrawer.startsWith('shop:'))) patchShops(now, gps);
    }
  }

  // 第 23 条：两个全局 setInterval 收口到 open()/close()，页面加载不再空转
  var tickT = 0, saveT = 0, openT = 0, closeT = 0, enterT = 0;
  function startTimers() {
    stopTimers();
    tickT = setInterval(tick, 300);
    saveT = setInterval(function () { if (opened) save(); }, 7000);
  }
  function stopTimers() {
    if (tickT) { clearInterval(tickT); tickT = 0; }
    if (saveT) { clearInterval(saveT); saveT = 0; }
  }

  // ==================== UI 图层与全屏小镇渲染 ====================
  var opened = false, layer = null, modalOpen = false, curTab = 'shops', activeDrawer = null, fitAllMode = false, didDragPan = false;
  var nearScrollRatio = 0;
  var drawerSub = { exp: 'auto', lottery: 'scratch', invest: 'stock', agency: 'gacha' };
  var stage = TS.createStage();
  var expDraftTeam = []; // 远征选人暂存

  // 新手 4 步轻引导（不弹窗阻断，只给出当前唯一最清晰的下一步）
  function countOwnedShops() {
    var n = 0;
    for (var i = 0; i < D.SHOPS.length; i++) if (S.shops[D.SHOPS[i].id] && S.shops[D.SHOPS[i].id].owned) n++;
    return n;
  }
  function countAssignedStaff() {
    var n = 0;
    for (var i = 0; i < D.SHOPS.length; i++) {
      var st = S.shops[D.SHOPS[i].id];
      if (st && st.staffIds) for (var j = 0; j < st.staffIds.length; j++) if (st.staffIds[j]) n++;
    }
    return n;
  }
  function getFtueStep() {
    if (S.ftueDone) return null;
    var ownedN = countOwnedShops();
    if (ownedN < 1) {
      return {
        id: 'open_shop', idx: 1, title: '开第一家店',
        desc: D.SHOPS[0].buyCost + ' 金开店，自动赚金', cta: '开店'
      };
    }
    if (!S.claimedQuests.q1) {
      return {
        id: 'claim_q1', idx: 2, title: '领首单奖励',
        desc: '领取金币、礼券和盲盒', cta: '领奖'
      };
    }
    if (countAssignedStaff() < 1) {
      var cards0 = getOwnedCards();
      if (!cards0.length) {
        return {
          id: 'get_card', idx: 3, title: '招募第一位店员',
        desc: '去事务所领卡包、拆卡', cta: '拆包'
        };
      }
      return {
        id: 'assign_staff', idx: 3, title: '安排店员',
        desc: '让看板娘进店帮忙', cta: '指派'
      };
    }
    var hasRelic = Object.keys(S.relics || {}).length > 0;
    var hasScratch = !!S.scratch;
    if (!hasRelic && !hasScratch) {
      if ((S.relicBoxes || 0) > 0) {
        return {
          id: 'open_relic', idx: 4, title: '开奇物盲盒',
        desc: '收集奇物，提升街区收益', cta: '开箱'
        };
      }
      return {
        id: 'try_lottery', idx: 4, title: '体验刮刮卡',
        desc: '用礼券刮出星钻', cta: '刮卡'
      };
    }
    S.ftueDone = true;
    S.vouchers = (S.vouchers || 0) + 1;
    save();
    setTimeout(function () {
      if (opened) {
        playChord(2);
        showBanner('新手引导完成', '获得 1 张礼券', 'pink');
      }
    }, 450);
    return null;
  }

  function getSecretaryCard(ownedCards) {
    var i;
    if (S.secKey) {
      for (i = 0; i < ownedCards.length; i++) if (ownedCards[i].key === S.secKey) return ownedCards[i];
    }
    if (ownedCards.length) {
      S.secKey = ownedCards[0].key;
      return ownedCards[0];
    }
    return {
      key: '__guest',
      name: '见习秘书 · 双子娘',
      rarity: 'SSR',
      waifu: { fam: 'Gemini', pxFile: 'ref-gemini', skinName: '双星占卜师', famTitle: '双子娘' }
    };
  }

  function ensureLayer() {
    if (layer) return;
    layer = doc.createElement('div');
    layer.id = 'tycoonLayer';
    layer.hidden = true;
    layer.innerHTML =
      '<div class="ty-world-viewport" id="tyWorldViewport">' +
        '<canvas id="tyStreetCanvas" width="740" height="720"></canvas>' +
      '</div>' +
      '<div class="ty-hud-top">' +
        '<div class="ty-hud-row1">' +
          '<div class="ty-hud-sec" id="tyHudSec"></div>' +
          '<div class="ty-hud-res">' +
            '<div class="ty-hud-res-top">' +
              '<div class="ty-pill gold"><span class="ty-pill-ic">🪙</span><div class="ty-pill-col"><b class="ty-pill-val" id="tyGold">0</b><span class="ty-pill-sub" id="tyGps">+0/s</span></div></div>' +
              '<div class="ty-pill dia" data-ty="open-dia-gold" style="cursor:pointer;" title="点击进入星钻换金所"><span class="ty-pill-ic">💎</span><div class="ty-pill-col"><b class="ty-pill-val" id="tyDia">0</b><span class="ty-pill-sub" style="color:#0284c7;">换金›</span></div></div>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="ty-hud-row2">' +
          '<div class="ty-dist-bar" id="tyDistBar"></div>' +
          '<div class="ty-fev-pill"><span id="tyFevTxt">🔥 0%</span><div class="ty-fev-bar"><div id="tyFevBar" class="ty-fev-fill"></div></div></div>' +
        '</div>' +
      '</div>' +
      '<div class="ty-side-rail" id="tySideRail"></div>' +
      '<button type="button" class="ty-ev-pointer" id="tyEvPointer" data-ty="focus-event" hidden></button>' +
      '<div class="ty-ftue-bar" id="tyFtueBar" hidden></div>' +
      '<button class="ty-world-hint" id="tyWorldHint" data-ty="goal"><span></span><b></b><i></i></button>' +
      '<nav class="ty-dock" id="tyNav">' +
        '<button class="ty-dock-btn primary" data-ty-drawer="shops"><span class="ty-dock-ic"><svg viewBox="0 0 24 24"><path d="M3 9l2-5h14l2 5"/><path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M5 12v8h14v-8"/><path d="M9 20v-5h6v5"/></svg></span><span>商铺</span></button>' +
        '<button class="ty-dock-btn" data-ty-drawer="lottery"><span class="ty-dock-ic"><svg viewBox="0 0 24 24"><path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3a2 2 0 0 0 0 4v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3a2 2 0 0 0 0-4V7z"/><path d="M12 5v14" stroke-dasharray="2 2"/></svg></span><span>彩票</span></button>' +
        '<button class="ty-dock-btn" data-ty-drawer="invest"><span class="ty-dock-ic"><svg viewBox="0 0 24 24"><path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/></svg></span><span>创投</span></button>' +
        '<button class="ty-dock-btn" data-ty-drawer="exp"><span class="ty-dock-ic"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><polygon points="16 8 14 14 8 16 10 10 16 8"/></svg></span><span>奇物</span><em class="ty-dot" id="tyDotExp" hidden></em></button>' +
        '<button class="ty-dock-btn" data-ty-drawer="agency"><span class="ty-dock-ic"><svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.4L20.5 9l-4.3 4.1 1 5.9L12 16.2 6.8 19l1-5.9L3.5 9l5.9-.6L12 3z"/></svg></span><span>事务所</span><em class="ty-dot" id="tyDotAg" hidden></em></button>' +
      '</nav>' +
      '<div class="ty-modal-mask" id="tyModalMask" hidden><div class="ty-modal" id="tyModalBox"></div></div>' +
      '<div class="ty-ribbon-box" id="tyRibbonBox"></div>' +
      '<div class="ty-toast-stack" id="tyToastStack"></div>';
    doc.body.appendChild(layer);
    layer.addEventListener('click', onLayerClick);
    layer.addEventListener('pointerdown', spawnRipple);
    // 需求 ⑩：滚动位置跟随页面栈（子页返回时原样恢复）
    var mbox = doc.getElementById('tyModalBox');
    if (mbox) mbox.addEventListener('scroll', onBoxScroll, { passive: true });
    // 支持手机竖屏与鼠标丝滑拖拽全图，并自动防误触（拖动超过 8px 不触发点店铺）
    var vp = doc.getElementById('tyWorldViewport');
    if (vp) {
      var dragOn = false, sx = 0, sy = 0, sl = 0, st0 = 0;
      vp.addEventListener('pointerdown', function (ev) {
        if (ev.button && ev.button !== 0) return;
        dragOn = true; didDragPan = false;
        sx = ev.clientX; sy = ev.clientY;
        sl = vp.scrollLeft; st0 = vp.scrollTop;
      });
      vp.addEventListener('pointermove', function (ev) {
        if (!dragOn) return;
        var dx = ev.clientX - sx, dy = ev.clientY - sy;
        if (!didDragPan && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
          didDragPan = true;
          vp.classList.add('dragging');
        }
        if (didDragPan) {
          vp.scrollLeft = sl - dx;
          vp.scrollTop = st0 - dy;
        }
      });
      function endDrag() {
        dragOn = false;
        vp.classList.remove('dragging');
        setTimeout(function () { didDragPan = false; }, 40);
      }
      vp.addEventListener('pointerup', endDrag);
      vp.addEventListener('pointercancel', endDrag);
    }
  }

  function districtProgress(dist) {
    var i = D.DISTRICTS.indexOf(dist), prev = D.DISTRICTS[i - 1];
    if (!prev) return 0;
    return D.SHOPS.filter(function (sh) { return sh.district === prev.id && S.shops[sh.id].owned; }).length;
  }
  function districtUnlockCheck(dist) {
    if (!dist || dist.isCitadel || dist.isLantern) return { met: false, text: '', shortText: '', prog: 0 };
    if (dist.reqDistrict) {
      var reqD = D.DISTRICTS.filter(function (x) { return x.id === dist.reqDistrict; })[0];
      var ok = !!reqD && !!S.unlockedDist[dist.reqDistrict];
      var rName = reqD ? reqD.name : dist.reqDistrict;
      return {
        met: ok,
        text: ok ? ('已满足前置【' + rName + '】') : ('需先开启第六街区【' + rName + '】'),
        shortText: ok ? '已满足前置' : ('需先开启【' + rName + '】'),
        prog: ok ? 1 : 0
      };
    }
    var have = districtProgress(dist);
    var dIdx = D.DISTRICTS.indexOf(dist), prevD = D.DISTRICTS[dIdx - 1];
    return {
      met: have >= dist.reqPrev,
      text: '需在【' + (prevD ? prevD.name : '上一街区') + '】开业满 ' + dist.reqPrev + ' 家（当前 ' + have + ' 家）',
      shortText: '上一街区开店 ' + have + '/' + dist.reqPrev,
      prog: dist.reqPrev > 0 ? Math.min(1, have / dist.reqPrev) : 1
    };
  }

  function patchGoal(now, gps) {
    var hint = doc.getElementById('tyWorldHint');
    var ftue = getFtueStep();
    var fBar = doc.getElementById('tyFtueBar');
    if (fBar) {
      if (ftue && S.currentDistrict === 'sakura') {
        fBar.hidden = false;
        if (hint) hint.hidden = true;
        if (fBar.dataset.step === ftue.id) return;
        fBar.dataset.step = ftue.id;
        fBar.innerHTML =
          '<div class="ty-ftue-badge" aria-label="第 ' + ftue.idx + ' 步，共 4 步">' + ftue.idx + '/4</div>' +
          '<div class="ty-ftue-tx"><b>' + esc(ftue.title) + '</b><span>' + esc(ftue.desc) + '</span></div>' +
          '<button type="button" class="ty-ftue-go" data-ty="ftue-go" data-step="' + ftue.id + '">' + esc(ftue.cta) + '</button>' +
          '<button type="button" class="ty-ftue-skip" data-ty="ftue-skip">跳过</button>';
        return;
      } else {
        fBar.hidden = true;
        if (hint) hint.hidden = false;
      }
    }
    if (!hint) return;
    var dist = D.DISTRICTS.find(function (d) { return d.id === S.currentDistrict; }) || D.DISTRICTS[0];
    var shops = D.SHOPS.filter(function (sh) { return sh.district === dist.id; });
    var next = shops.find(function (sh) { return !S.shops[sh.id].owned; });
    var title, detail, progress = 1, cost = 0, target = 'shops';
    if (dist && dist.isLantern) {
      var lLeft = S.lanternBuffUntil && S.lanternBuffUntil > now ? Math.ceil((S.lanternBuffUntil - now) / 1000) : 0;
      var foundCnt = Object.keys(S.alchemyCodex || {}).length;
      var lt = S.lanternTickets || 0;
      var alchPctG = (foundCnt * 1.2).toFixed(1).replace(/\.0$/, '');
      title = lLeft > 0 ? ('🏮 祈愿护佑 +' + Math.round((S.lanternBuffVal || 0.15) * 100) + '%（剩' + Math.ceil(lLeft / 60) + '分）') : ('🏮 灯火券 ' + lt + '/4 · 炼金永久 +' + alchPctG + '%');
      detail = '灯会 · 图鉴 ' + foundCnt + '/10 ›';
      progress = Math.max(lt / 4, foundCnt / 10);
      target = 'shops';
    } else if (dist && dist.isCitadel) {
      var cUl = citadelUnlockStatus();
      var cSt = getCitadelStats();
      if (!S.unlockedDist.citadel) {
        title = '💎 解锁终局秘境 · 星钻秘境';
        detail = cUl.ready ? '三项条件已达标 · 点击开启 ›' : ('双子塔' + cUl.towerLv + '/' + cUl.reqTowerLv + ' · 奇观' + cUl.maxWonders + '/4 · 困难夜巡' + (cUl.hardCleared ? '✓' : '0/1'));
        progress = (Math.min(1, cUl.towerLv / cUl.reqTowerLv) + cUl.maxWonders / 4 + (cUl.hardCleared ? 1 : 0)) / 3;
      } else if (!cSt.done) {
        title = '🔨 建造星核星钻圣塔 · 阶段 ' + cSt.stageIdx + '/5';
        detail = '已投 ' + (cSt.pct * 100).toFixed(1) + '% ›';
        progress = cSt.pct;
      } else {
        title = '💎 星核圣塔 · ' + cSt.diaPerHour.toFixed(1) + '💎/时';
        detail = cSt.vaultWhole >= 1 ? ('可收获 ' + cSt.vaultWhole + '/' + cSt.vaultCap + ' 💎 ›') : ('精炼中 · 置办配饰 ›');
        progress = Math.min(1, cSt.vault / Math.max(1, cSt.vaultCap));
      }
      target = 'shops';
    } else if (!S.unlockedDist[dist.id]) {
      var chkD = districtUnlockCheck(dist);
      title = '开拓' + dist.name;
      if (!chkD.met) {
        detail = chkD.shortText;
        progress = chkD.prog;
      } else cost = dist.unlockCost;
    } else if (S.combo > 1 && S.comboUntil > now) {
      title = '接待连击 ×' + S.combo;
      detail = '点顾客气泡续接';
      progress = (S.comboUntil - now) / 5500;
      target = '';
    } else if (S.activeFestival && S.activeFestival.endAt > now && (S.activeFestival.district || ((D.FESTIVALS || []).filter(function (f) { return f.id === S.activeFestival.id; })[0] || {}).district || 'sakura') === S.currentDistrict) {
      var afDef = (D.FESTIVALS || []).filter(function (f) { return f.id === S.activeFestival.id; })[0];
      var afGoal = (afDef && afDef.goalClicks) || 12;
      title = '🎪 祭典接待 ' + S.activeFestival.clicks + '/' + afGoal;
      detail = S.activeFestival.goalDone ? '评委金奖已达标 ›' : '点击顾客气泡 ›';
      progress = Math.min(1, (S.activeFestival.clicks || 0) / afGoal);
      target = 'fest';
    } else if (next) {
      title = (shops[0] === next ? '首店开业' : '扩张') + ' · ' + next.name;
      cost = next.buyCost;
      target = 'shop:' + next.id;
    } else {
      title = dist.name + ' · 全部开业';
      detail = '查看商会委托'; target = 'quests';
    }
    if (cost) {
      var gap = Math.max(0, cost - S.gold);
      progress = 1 - gap / cost;
      detail = gap ? '差 ' + fmt(Math.ceil(gap)) + ' 金' + (gps ? ' · 约' + fmtAway(Math.ceil(gap/gps)) : '') : fmt(cost) + ' 金 ›';
    }
    hint.dataset.target = target;
    hint.disabled = !target;
    hint.firstElementChild.textContent = title;
    hint.querySelector('b').textContent = detail;
    hint.lastElementChild.style.transform = 'scaleX(' + progress + ')';
    var isCombo = S.combo > 1 && S.comboUntil > now;
    hint.classList.toggle('combo-hot', isCombo && S.combo < 6);
    hint.classList.toggle('combo-max', isCombo && S.combo >= 6);
  }

  // 保留上一次进度条的可见长度，连点时也从当前画面接着走。
  function refreshShop(button, shop, opening, milestone) {
    var motion = !reducedMotion() && !!(button && button.animate);
    var old = motion && button.closest('.shop-card');
    var fill = old && old.querySelector('.ty-ms-fill');
    var before = fill ? getComputedStyle(fill).transform : 'scaleX(0)';
    save(); renderHeader(); renderBody();
    if (stage.triggerShopFx) stage.triggerShopFx(shop.id, opening ? 'open' : milestone ? 'milestone' : 'upgrade');
    else stage.celebrate(shop.id, opening || milestone);
    if (!motion) return;
    var next=doc.querySelector('#tyModalBox [data-ty="upg-shop"][data-sh="'+shop.id+'"]');
    var card=next && next.closest('.shop-card');
    if(!card)return;
    var badge=card.querySelector('.ty-shop-lv'),portrait=card.querySelector('.ty-shop-ava img');
    if(portrait)portrait.animate([{transform:'none'},{transform:'translateY(-6px)'},{transform:'none'}],
      {duration:350,easing:'ease-out'});
    if(badge)badge.animate([{transform:'scale(.7)'},{transform:'scale(1.12)'},{transform:'none'}],
      {duration:320,easing:'ease-out'});
    var bar=card.querySelector('.ty-ms-fill');
    if(bar){
      var frames=[{transform:before}];
      if(milestone)frames.push({transform:'scaleX(1)',offset:.46},{transform:'scaleX(0)',offset:.47});
      frames.push({transform:bar.style.transform});
      bar.animate(frames,{duration:milestone?620:340,easing:'ease-out'});
    }
  }
  function focusBridge() {
    var vp = doc.getElementById('tyWorldViewport');
    if (!vp || fitAllMode || S.currentDistrict !== 'lantern') return;
    var width = vp.scrollWidth - vp.clientWidth;
    vp.scrollLeft = Math.max(0, width / 2);
    nearScrollRatio = 0.5;
  }
  function focusShop(id) {
    var vp = doc.getElementById('tyWorldViewport');
    var shops = D.SHOPS.filter(function (sh) { return sh.district === S.currentDistrict; });
    var i = shops.findIndex(function (sh) { return sh.id === id; });
    if (i >= 0 && !fitAllMode) {
      var streetWidth = doc.getElementById('tyStreetCanvas').clientWidth;
      var visibleWidth = vp.clientWidth;
      vp.scrollLeft = stage.centerOf(S.currentDistrict, i) * streetWidth - visibleWidth / 2;
    }
  }

  function focusEvent(smooth) {
    var vp = doc.getElementById('tyWorldViewport');
    if (!vp || fitAllMode) return;
    var ratio = (stage && stage.eventCenterOf) ? stage.eventCenterOf(S.currentDistrict) : 0.5;
    var dst = Math.max(0, ratio * vp.scrollWidth - vp.clientWidth / 2);
    if (smooth && vp.scrollTo) {
      try { vp.scrollTo({ left: dst, behavior: 'smooth' }); return; } catch (e) {}
    }
    vp.scrollLeft = dst;
  }
  function updateEventPointer() {
    var ptr = doc.getElementById('tyEvPointer');
    if (!ptr) return;
    if (!S.streetEvent || modalOpen || fitAllMode || (S.streetEvent.district || 'sakura') !== S.currentDistrict) { ptr.hidden = true; return; }
    var vp = doc.getElementById('tyWorldViewport');
    if (!vp || vp.scrollWidth <= vp.clientWidth + 16) { ptr.hidden = true; return; }
    var ratio = (stage && stage.eventCenterOf) ? stage.eventCenterOf(S.currentDistrict) : 0.5;
    var evX = ratio * vp.scrollWidth;
    var viewL = vp.scrollLeft + 44, viewR = vp.scrollLeft + vp.clientWidth - 44;
    var evTag = S.streetEvent.cat || (S.streetEvent.id === 'ev1' ? '演艺快闪' : S.streetEvent.id === 'ev2' ? '流量直播' : S.streetEvent.id === 'ev3' ? '萌宠奇遇' : '街头公演');
    if (evX < viewL) {
      ptr.hidden = false;
      ptr.className = 'ty-ev-pointer left';
      ptr.textContent = '‹ ' + S.streetEvent.icon + ' ' + evTag;
    } else if (evX > viewR) {
      ptr.hidden = false;
      ptr.className = 'ty-ev-pointer right';
      ptr.textContent = S.streetEvent.icon + ' ' + evTag + ' ›';
    } else {
      ptr.hidden = true;
    }
  }

  // 只刷新受余额和时间影响的控件，保留滚动位置和触摸中的按钮。
  function patchShops(now, gps) {
    var box = doc.getElementById('tyModalBox'), map = {}, refresh = false;
    getOwnedCards().forEach(function (c) { map[c.key] = c; });
    box.querySelectorAll('[data-ty][data-sh]').forEach(function (b) {
      var sh = D.SHOPS.find(function (x) { return x.id === b.dataset.sh; });
      var st = S.shops[sh.id], name = b.dataset.ty;
      if (name === 'buy-shop') b.disabled = !S.unlockedDist[sh.district] || S.gold < sh.buyCost;
      if (name === 'upg-shop') {
        var plan = getUpgradePlan(sh, map);
        b.disabled = S.gold < plan.cost;
        if (S.upgMode === 'max' && +b.dataset.count !== plan.count) {
          refresh = true;
        }
      }
      if (name === 'buy-prod') {
        var product = sh.products.find(function (p) { return p.id === b.dataset.p; });
        b.disabled = st.level < product.lv || S.gold < product.cost;
      }
      if ((name === 'recook-prod' || name === 'chef-rush') && b.disabled) {
        var seconds = Math.ceil((S.chefCd[sh.id] - now) / 1000);
        if (seconds <= 0) refresh = true;
        else b.textContent = b.textContent.replace(/\d+s/, seconds + 's');
      }
    });
    if (refresh) { renderBody(); return; }
    var unlock = box.querySelector('[data-ty="unlock-dist"]');
    if (unlock) {
      var dist = D.DISTRICTS.find(function (d) { return d.id === unlock.dataset.id; });
      unlock.disabled = !districtUnlockCheck(dist).met || S.gold < dist.unlockCost;
    }
    var cash = box.querySelector('.ty-budget');
    if (cash) cash.textContent = '余额 ' + fmt(Math.floor(S.gold)) + ' 金　全街 +' + fmt(gps) + '/秒';
  }

  function patchTop() {
    var gEl = doc.getElementById('tyGold');
    if (!gEl) return;
    var now = Date.now(), gps = getTotalGps(now);
    patchGoal(now, gps);
    setHudNum(gEl, Math.floor(S.gold), fmt);
    doc.getElementById('tyGps').textContent = '+' + fmt(gps) + '/s';
    setHudNum(doc.getElementById('tyDia'), S.diamonds, fmt);
    if (layer) layer.classList.toggle('ty-fever-on', S.feverUntil > now);

    var fTxt = doc.getElementById('tyFevTxt'), fBar = doc.getElementById('tyFevBar');
    if (S.feverUntil > now) {
      fTxt.textContent = '热力 ' + Math.ceil((S.feverUntil - now) / 1000) + 's';
      fBar.style.transform = 'scaleX(1)';
    } else {
      fTxt.textContent = '热力 ' + Math.floor(S.fever) + '%';
      fBar.style.transform = 'scaleX(' + (Math.min(100, S.fever) / 100).toFixed(3) + ')';
    }

    // 小红点提示
    var expReady = 0, eid;
    for (eid in S.activeExps) if (now >= S.activeExps[eid].endAt) expReady++;
    var dExp = doc.getElementById('tyDotExp');
    if (dExp) { dExp.hidden = !(expReady > 0 || S.relicBoxes > 0); dExp.textContent = expReady + S.relicBoxes; }

    var pks = (w.Game && w.Game.packCounts) ? w.Game.packCounts() : { basic: 0, v: {} };
    var vPacks = 0;
    if (pks.v) Object.keys(pks.v).forEach(function (vk) { vPacks += pks.v[vk] || 0; });
    var rwSum = (w.Game && w.Game.rewardSummary) ? w.Game.rewardSummary().totalCount : 0;
    var totAgBadge = (pks.basic || 0) + (pks.sr || 0) + (pks.ssr || 0) + (pks.ur || 0) + vPacks + rwSum;
    var dAg = doc.getElementById('tyDotAg');
    if (dAg) { dAg.hidden = !(totAgBadge > 0); dAg.textContent = totAgBadge > 99 ? '99+' : totAgBadge; }

    var qReady = D.QUESTS.filter(function (q) { return !S.claimedQuests[q.id] && questProg(q) >= q.need; }).length;
    var dQu = doc.getElementById('tyDotQu');
    if (dQu) { dQu.hidden = !qReady; dQu.textContent = qReady; }
    updateEventPointer();
  }

  function renderHeader() {
    var secBox = doc.getElementById('tyHudSec');
    var distBox = doc.getElementById('tyDistBar');
    var railBox = doc.getElementById('tySideRail');

    if (!secBox || !distBox || !railBox) return;

    var cards = getOwnedCards();
    var sec = getSecretaryCard(cards);
    var fam = D.FAMILIES[sec.waifu.fam] || D.FAMILIES.Gemini;
    var line = fam.lines[(S.secLineIdx || 0) % fam.lines.length];
    var now = Date.now();
    var fest = (S.activeFestival && S.activeFestival.endAt > now) ? S.activeFestival : null;

    secBox.innerHTML =
      '<div class="ty-hud-ava" data-ty="sec-modal" title="点击与秘书娘互动">' +
        '<img src="' + esc(TS.pxUrl(sec.waifu.pxFile)) + '" alt="">' +
        '<span class="ty-hud-lv">♥' + S.secLv + '</span>' +
      '</div>' +
      '<div class="ty-hud-speech" data-ty="touch-sec">' + esc(line) + '</div>';

    if (layer) layer.setAttribute('data-dist', S.currentDistrict || 'sakura');
    var ownedN = countOwnedShops();
    var shortNames = { sakura: '樱花', akiba: '秋叶', harajuku: '原宿', skyline: '星穹', lantern: '灯会', citadel: '秘境', cosmos: '银河' };
    // Keep the original five shortcuts for newcomers. Show the next gate with the citadel.
    var visibleDistricts = D.DISTRICTS.filter(function (d) {
      return (!d.isCitadel && !d.reqDistrict) || S.unlockedDist.skyline || S.unlockedDist.citadel ||
        S.currentDistrict === 'citadel' || S.currentDistrict === 'cosmos';
    });
    distBox.classList.toggle('has-cosmos', visibleDistricts.length === 7);
    var labels = visibleDistricts.map(function (d) {
      var locked = !d.isLantern && !S.unlockedDist[d.id];
      var selected = S.currentDistrict === d.id;
      return '<button class="ty-dist-chip' + (selected ? ' on' : '') + '" data-ty="sel-dist" data-id="' + d.id +
        '" aria-pressed="' + selected + '" aria-label="' + esc(d.name) + (locked ? '，待解锁' : '') + '">' +
        (locked ? '<small aria-hidden="true">🔒</small>' : '') + esc(shortNames[d.id]) + '</button>';
    }).join('');
    if (distBox._labels !== labels) {
      distBox.innerHTML = labels;
      distBox._labels = labels;
    }

    var qReady = D.QUESTS.filter(function (q) { return !S.claimedQuests[q.id] && questProg(q) >= q.need; }).length;
    var railHtml = '<button class="ty-rail-btn" data-ty="close" aria-label="返回游戏"><i>‹</i><span>返回</span></button>';
    if (S.currentDistrict === 'lantern') {
      railHtml += '<button type="button" class="ty-rail-btn" data-ty="lm-enter-play" id="p2Entry" aria-label="夜巡奇谭">' +
        '<i aria-hidden="true" class="night-sprite night-7"></i><span>夜巡</span><em id="p2Dot" class="p2-dot" hidden></em></button>';
    }
    if (S.streetEvent) {
      var evDId = S.streetEvent.district || 'sakura';
      var evShort = evDId === S.currentDistrict ? '突发' : (evDId === 'akiba' ? '秋叶突发' : evDId === 'harajuku' ? '原宿突发' : evDId === 'skyline' ? '星穹突发' : evDId === 'cosmos' ? '银河突发' : '樱花突发');
      railHtml += '<button class="ty-rail-btn event-chip" data-ty="event-modal"><i>' + esc(S.streetEvent.icon) + '</i><span>' + evShort + '</span><em class="ty-ev-dot"></em></button>';
    }
    railHtml += '<button class="ty-rail-btn" data-ty="toggle-zoom"><i>' + (fitAllMode ? '🔍' : '🗺️') + '</i><span>' + (fitAllMode ? '近景' : '全景') + '</span></button>';
    if (ownedN >= 2 || fest) {
      railHtml += '<button class="ty-rail-btn' + (fest ? ' fest-live' : '') + '" data-ty="fest-modal"><i>🎪</i><span>' + (fest ? Math.ceil((fest.endAt - now) / 1000) + 's' : '祭典') + '</span></button>';
    }
    railHtml += '<button class="ty-rail-btn" data-ty-drawer="quests"><i>📋</i><span>委托</span>' + (qReady ? '<em class="ty-dot" id="tyDotQu">' + qReady + '</em>' : '<em class="ty-dot" id="tyDotQu" hidden></em>') + '</button>';
    railHtml += '<button class="ty-rail-btn" data-ty="goto-gacha"><i>🎴</i><span>抽卡台</span></button>';
    railHtml += '<button class="ty-rail-btn" data-ty="rewards" aria-label="卡包奖励"><i>🎁</i><span>奖励</span></button>';
    var districtChanged = railBox.dataset.district !== S.currentDistrict;
    if (districtChanged || railBox._layout !== railHtml) {
      railBox.innerHTML = railHtml;
      railBox._layout = railHtml;
      railBox.dataset.district = S.currentDistrict;
      if (districtChanged) railBox.scrollTop = 0;
    }

    var selected = distBox.querySelector('.on');
    if (selected) distBox.scrollLeft = selected.offsetLeft - distBox.offsetLeft - (distBox.clientWidth - selected.offsetWidth) / 2;
    patchTop();
    if (w.TycoonPlay && w.TycoonPlay.syncEntry) w.TycoonPlay.syncEntry();
  }

  function bumpFestProgress(now) {
    if (S.activeFestival && S.activeFestival.endAt > now && !S.activeFestival.goalDone) {
      var fd = D.FESTIVALS.filter(function (x) { return x.id === S.activeFestival.id; })[0];
      if (!fd || (S.activeFestival.district || fd.district || 'sakura') !== S.currentDistrict) return;
      S.activeFestival.clicks += 1;
      if (fd && S.activeFestival.clicks >= fd.goalClicks) {
        var prior = { gold: S.gold, relicBoxes: S.relicBoxes, vouchers: S.vouchers, intelCards: S.intelCards,
          gifts: S.gifts, festWinCount: S.festWinCount };
        S.gifts = Object.assign({}, S.gifts);
        S.activeFestival.goalDone = true;
        S.festWinCount = (S.festWinCount || 0) + 1;
        var boxCnt = fd.id === 'f_cosmos' ? 3 : fd.id === 'f_cyber' ? 2 : 1;
        S.relicBoxes += boxCnt;
        S.gifts.g_daifuku = (S.gifts.g_daifuku || 0) + 1;
        var fItems = [
          { kind: 'item', icon: '🏺', val: '×' + boxCnt, label: '奇物盲盒' },
          { kind: 'item', icon: '🍡', val: '×1', label: '秘书伴手礼' }
        ];
        if (fd.rewardGoldSec > 0) {
          var fGold = Math.max(500, Math.round(Math.max(10, getBaseGps()) * fd.rewardGoldSec));
          S.gold += fGold;
          fItems.unshift({ kind: 'gold', icon: '🪙', val: '+' + fmt(fGold), num: fGold, fmt: 'gold', label: '祭典评委金赏' });
        }
        if (fd.id === 'f_acg' || fd.id === 'f_harajuku' || fd.id === 'f_cosmos') { S.vouchers += 1; fItems.push({ kind: 'item', icon: '🎟️', val: '×1', label: '免费刮卡券' }); }
        if (fd.id === 'f_harajuku') { S.gifts.g_ribbon = (S.gifts.g_ribbon || 0) + 1; fItems.push({ kind: 'item', icon: '🎀', val: '×1', label: '哥特丝绒发带' }); }
        if (fd.id === 'f_cyber' || fd.id === 'f_cosmos') { S.intelCards += 1; fItems.push({ kind: 'item', icon: '🕵️', val: '×1', label: '尽调情报卡' }); }
        if (!save()) {
          Object.assign(S, prior);
          S.activeFestival.goalDone = false;
          S.activeFestival.clicks--;
          renderHeader();
          return;
        }
        showBanner('🏆 祭典评委考核达成！', '荣获【' + fd.judge + '】最高嘉奖', 'prismatic');
        showRewardBurst({
          badge: '🎪',
          title: '祭典大奖结算！',
          sub: '评委【' + fd.judge + '】给予满分评价',
          tier: 3,
          items: fItems
        });
      }
      renderHeader();
    }
  }

  function hawkShop(hId, hPos) {
    if (!S.shops[hId] || !S.shops[hId].owned) return;
    var hNow = Date.now();
    S.hawkCd = S.hawkCd || {};
    var hLeft = Math.ceil(((S.hawkCd[hId] || 0) - hNow) / 1000);
    if (hLeft > 0) { toast('📣 揽客准备中，还剩 ' + hLeft + ' 秒'); return; }
    S.hawkCd[hId] = hNow + 12000;
    var summoned = stage.summonCustomers ? stage.summonCustomers(3) : 0;
    var tipRelic = 1 + relicBonus('tip_mult');
    var hGain = Math.max(3, Math.round(Math.max(2, getBaseGps()) * 1.25 * tipRelic));
    S.gold += hGain;
    var fevOnH = addFever(7);
    if (stage.triggerShopFx) stage.triggerShopFx(hId, 'hawk');
    playSfx('claim', 2);
    flyResource('gold', hPos.x, hPos.y, 4);
    flyResource('fever', hPos.x, hPos.y, 2);
    spawnFloatText(hPos.x, hPos.y - 16, '+' + fmt(hGain) + '🪙', 'gold');
    bumpFestProgress(hNow);
    toast('📣 元气揽客成功！+' + fmt(hGain) + '🪙' + (summoned ? ' · 街上迎来 ' + summoned + ' 位心愿顾客！' : ''), 1);
    if (fevOnH) { playChord(3); showBanner('🔥 FEVER 狂欢时刻开启！', '全街营收 +85% · 顾客涌入街区！', 'pink'); }
    save(); renderHeader(); renderBody();
  }

  function onCanvasTap(e) {
    if (didDragPan) return;
    var now = Date.now();
    var hit = stage.hitInteractive ? stage.hitInteractive(e.clientX, e.clientY, S.currentDistrict) : stage.hitShop(e.clientX, e.clientY, S.currentDistrict);
    if (!hit) return;
    if (hit.type === 'hawk') {
      hawkShop(hit.shop.id, {x:e.clientX, y:e.clientY});
      return;
    }
    var baseGps = Math.max(2, getBaseGps());
    var tipRelic = 1 + relicBonus('tip_mult');

    // 1) 命中逛街顾客的点单心愿气泡（有节奏连击与声效，告别无脑狂点建筑）
    if (hit.type === 'wish') {
      var wsh = hit.wish;
      S.combo = (S.comboUntil > now) ? Math.min(10, (S.combo || 0) + 1) : 1;
      S.comboUntil = now + 5500;
      var comboMult = 1 + (S.combo - 1) * 0.06; // 最高 1.54x，绝不指数失控
      var gain = Math.max(3, Math.round(baseGps * 1.45 * wsh.mult * comboMult * tipRelic));
      S.gold += gain;
      var fevOn = addFever(wsh.fev || 5);
      playSfx(wsh.kind === 'vip' ? 'fav' : 'cell', S.combo);
      flyResource('gold', e.clientX, e.clientY, wsh.kind === 'vip' ? 6 : 3);
      flyResource('fever', e.clientX, e.clientY, 2);
      stage.spawnFloater(hit.x, hit.y, (S.combo > 1 ? S.combo + '连击! ' : '') + wsh.icon + ' +' + fmt(gain) + '🪙', wsh.col);
      bumpFestProgress(now);
      if (fevOn) {
        playChord(3);
        showBanner('🔥 FEVER 狂欢时刻开启！', '全街营收 +85% · 顾客涌入街区！', 'pink');
      }
      patchTop();
      return;
    }

    // 1.2) 命中街道实景突发事件现场：直接弹出事件处理窗！
    if (hit.type === 'street_event' && S.streetEvent) {
      playSfx('claim', 2);
      showModal(htmlStreetEv(), 'ev');
      return;
    }

    // 1.3) 五大街区独属祭典交互 + 舞台应援（樱花樱灯撒大福 / 秋叶PERFECT音游环 / 原宿3连爆气球 / 星穹VIP头条抓拍 / 银河三星星座共振！）
    if ((hit.type === 'fest_prop' || hit.type === 'fest_orb') && S.activeFestival && S.activeFestival.endAt > now) {
      var afC = S.activeFestival;
      afC.combo = (afC.comboUntil && afC.comboUntil > now) ? Math.min(12, (afC.combo || 0) + 1) : 1;
      afC.comboUntil = now + 4800;
      afC.stageTaps = (afC.stageTaps || 0) + 1;
      var isEncBurst = (afC.stageTaps % 5 === 0) || !!hit.constellationDone;
      var fComboMult = 1 + (afC.combo - 1) * 0.08;
      var mechMult = 1.0;
      if (hit.type === 'fest_orb') {
        if (hit.kind === 'rhythm') mechMult = hit.grade === 'perfect' ? 2.2 : 1.25;
        else if (hit.kind === 'balloon_cluster') mechMult = 1.85;
        else if (hit.kind === 'spotlight') mechMult = 1.95;
        else if (hit.kind === 'comet') mechMult = hit.constellationDone ? 2.8 : 1.55;
        else mechMult = 1.55; // sakura lantern
      }
      var encMult = (afC.stageTaps % 5 === 0 && !hit.constellationDone) ? 2.5 : 1.0;
      var fBonus = Math.max(12, Math.round(baseGps * 4.5 * mechMult * fComboMult * encMult * tipRelic));
      S.gold += fBonus;
      var fevF = addFever(isEncBurst ? 12 : (hit.grade === 'perfect' ? 10 : (hit.type === 'fest_orb' ? 8 : 6)));
      if (isEncBurst || hit.grade === 'perfect') {
        playChord(3);
        spawnConfetti(e.clientX, e.clientY, isEncBurst ? 26 : 16);
      } else if (hit.kind === 'balloon_cluster') {
        playSfx('claim', 2);
        setTimeout(function () { playSfx('fav', 4); }, 90);
        setTimeout(function () { playSfx('fav', 6); }, 180);
      } else {
        playSfx(hit.type === 'fest_orb' ? 'claim' : 'fav', Math.min(8, afC.combo));
      }
      if (hit.type === 'fest_prop' && stage.triggerFestCheer) {
        stage.triggerFestCheer(S.currentDistrict, isEncBurst, afC.combo);
      }
      flyResource('gold', e.clientX, e.clientY, isEncBurst ? 9 : 5);
      flyResource('fever', e.clientX, e.clientY, isEncBurst ? 4 : 2);
      var fStageMsgs = { sakura: '🍡 屋台撒大福!', akiba: '⚡ 电音浪潮!', harajuku: '🎈 放飞气球束!', skyline: '🥂 香槟金泉!', cosmos: '🌌 召唤流星阵!' };
      var flMsg;
      var flCol = '#ec4899';
      if (hit.constellationDone) {
        flMsg = '✨ 三星星座大共振! +' + fmt(fBonus) + '🪙'; flCol = '#fde047';
      } else if (afC.stageTaps % 5 === 0) {
        flMsg = '🎆 ENCORE 全街狂欢! +' + fmt(fBonus) + '🪙'; flCol = '#f59e0b';
      } else if (hit.type === 'fest_orb') {
        if (hit.kind === 'rhythm') {
          flMsg = (hit.grade === 'perfect' ? '★ PERFECT 打Call! ' : '♪ GOOD 应援! ') + '+' + fmt(fBonus) + '🪙';
          flCol = hit.grade === 'perfect' ? '#f59e0b' : '#22d3ee';
        } else if (hit.kind === 'balloon_cluster') {
          flMsg = '🎈 3连爆气球派对! +' + fmt(fBonus) + '🪙'; flCol = '#ec4899';
        } else if (hit.kind === 'spotlight') {
          flMsg = '📸 咔嚓·头版头条! +' + fmt(fBonus) + '🪙'; flCol = '#d97706';
        } else if (hit.kind === 'comet') {
          flMsg = '🌠 捕获星愿(' + (hit.starIdx || 1) + '/3)! +' + fmt(fBonus) + '🪙'; flCol = '#c084fc';
        } else {
          flMsg = '🏮 放飞樱灯投喂! +' + fmt(fBonus) + '🪙'; flCol = '#ff5c8d';
        }
      } else {
        flMsg = (afC.combo > 1 ? ('🔥' + afC.combo + '连击 ') : '') + (fStageMsgs[S.currentDistrict] || '🎪 祭典喝彩!') + ' +' + fmt(fBonus) + '🪙';
      }
      stage.spawnFloater(hit.x, hit.y - 36, flMsg, flCol);
      bumpFestProgress(now);
      if (fevF) {
        playChord(3);
        showBanner('🔥 FEVER 狂欢时刻开启！', '全街营收 +85% · 顾客涌入街区！', 'pink');
      }
      patchTop();
      return;
    }
    if (hit.type === 'festival') {
      playSfx('tick', 1);
      openFestModal();
      return;
    }

    // 1.5) 第五街区「星海灯会水街」：点击三大手绘二次元地标建筑！
    if (hit.type === 'landmark' && hit.landmark) {
      playSfx('claim', 1);
      if (hit.landmark.id === 'shrine') openLanternShrine();
      else if (hit.landmark.id === 'alchemy') openLanternAlchemy();
      else if (hit.landmark.id === 'pavilion') openLanternPavilion();
      return;
    }

    // 1.6) 四大商业街「传世伟大建筑」点击交互！
    if (hit.type === 'wonder' && hit.distId) {
      playSfx('claim', 1);
      openWonderModal(hit.distId);
      return;
    }

    // 1.7) 第六街区「星钻秘境」中央星钻圣塔 & 周边 6 处加成配饰地形点击交互！
    if (hit.type === 'citadel_tower') {
      playSfx('claim', 1);
      openDrawer('shops');
      return;
    }
    if (hit.type === 'citadel_orn' && hit.orn) {
      playSfx('tick', 1);
      openCitadelOrnModal(hit.orn.id);
      return;
    }

    // 2) 直接点击地图上的商铺或空地：弹出单店经营/建设抽屉！（真正手游点建筑交互！）
    var sh = hit.shop;
    if (stage.triggerShopFx && S.shops[sh.id] && S.shops[sh.id].owned) stage.triggerShopFx(sh.id, 'tap');
    playSfx('tick');
    openDrawer('shop:' + sh.id);
  }

  // The locked street is a read-only offer, never the selected or persisted map.
  var previewDistrict = null;
  function openDrawer(name, preview) {
    previewDistrict = preview || null;
    stopCookRaf();
    cookGame = null;
    subStack.length = 0;
    pageAnimKey = '';
    pagePrevDepth = 0;   // 从主街新开一个根抽屉：按原来的底部滑出进场，不走「退回上一层」的推出衔接
    restoreRoot = false;
    activeDrawer = name;
    renderBody();
  }

  function renderSingleShopHtml(shopId) {
    var sh = D.SHOPS.filter(function (s) { return s.id === shopId; })[0];
    if (!sh) return '';
    var st = S.shops[sh.id];
    var cards = getOwnedCards(), cmap = {}, i;
    for (i = 0; i < cards.length; i++) cmap[cards[i].key] = cards[i];
    var bb = activeFamilyBondBonus(cards).bonus;
    var now = Date.now();
    var bd = getShopBreakdown(sh, cmap, bb, now);
    var plan = getUpgradePlan(sh, cmap);
    var ul = S.unlockedDist[sh.district];
    var nextMs = D.MILESTONES.filter(function (ms) { return st.level < ms.lv; })[0];
    var chefLeft = Math.max(0, Math.ceil((((S.chefCd && S.chefCd[sh.id]) || 0) - now) / 1000));

    var h = '<div class="ty-sec-title ty-shop-title"><span>🏪 ' + esc(sh.name) + '</span>' +
      '<div style="display:flex;gap:4px;align-items:center;">' +
        (st.owned ? [1, 10, 'max'].map(function (m) {
          return '<button class="ty-btn sm' + (S.upgMode === m ? ' gold' : ' tonal') + '" data-ty="upg-mode" data-m="' + m + '">' + (m === 'max' ? 'MAX' : '×' + m) + '</button>';
        }).join('') : '') +
        '<button class="ty-btn sm tonal" data-ty="m-close">✕</button>' +
      '</div></div>';

    h += '<div class="ty-card shop-card" style="--shop-accent:' + sh.roof + ';">' +
      '<div class="ty-shop-hd">' +
        '<div class="ty-shop-ava" style="background:linear-gradient(145deg,' + sh.roof + '28,#fff8fb);">' +
          '<img src="' + esc(TS.pxUrl(sh.showcasePx)) + '" alt="">' +
          (st.owned ? '<span class="ty-shop-lv">Lv.' + st.level + '</span>' : '') +
        '</div>' +
        '<div style="flex:1;min-width:0;">' +
          '<div style="display:flex;align-items:center;gap:6px;"><b style="font-size:15px;">' + esc(sh.name) + '</b><span class="ty-tag">' + esc(sh.catLabel) + '</span></div>' +
          '<div class="ty-muted" style="margin:2px 0;">' + esc(sh.sub) + '</div>' +
          '<div style="font-size:13.5px;font-weight:900;font-family:var(--num);">' +
            (st.owned
              ? '<span class="ty-good">+' + fmt(bd.gps) + '/秒</span>' + (bd.saveDisc > 0.01 ? ' <small class="ty-sky">(-' + Math.round(bd.saveDisc * 100) + '%价)</small>' : '')
              : '<span class="ty-muted">基础 +' + fmt(sh.baseGps) + '/秒 · ' + sh.slots + '个看板娘席位</span>') +
          '</div>' +
        '</div>' +
      '</div>';

    if (ul) {
      var level = st.owned ? st.level + plan.count : 1;
      var projected = getShopBreakdown(sh, cmap, bb, now, level).baseGpsNow;
      var increase = projected - bd.baseGpsNow;
      var payback = Math.ceil((st.owned ? plan.cost : sh.buyCost) / increase);
      h += '<div class="ty-forecast"><b>Lv.' + level + ' 常驻 +' + fmt(increase) + '/秒</b><span>约 ' + fmtAway(payback) + ' 回本</span></div>';
    }
    if (st.owned) {
      if (nextMs) {
        var prevMsLv = 0;
        for (var mi = 0; mi < D.MILESTONES.length; mi++) if (D.MILESTONES[mi].lv < nextMs.lv) prevMsLv = D.MILESTONES[mi].lv;
        var pctMs = Math.max(4, Math.min(100, Math.round(((st.level - prevMsLv) / Math.max(1, nextMs.lv - prevMsLv)) * 100)));
        h += '<div class="ty-ms-wrap">' +
          '<div class="ty-ms-row"><span>🎯 Lv.' + nextMs.lv + ' ' + esc(nextMs.label) + '</span><b>' + st.level + ' / ' + nextMs.lv + '</b></div>' +
          '<div class="ty-ms-track"><div class="ty-ms-fill" style="transform:scaleX(' + (pctMs / 100).toFixed(3) + ');"></div></div>' +
        '</div>';
      }
      h += '<div style="display:flex;gap:7px;">' +
        '<button class="ty-btn gold" style="flex:1.4;" data-ty="upg-shop" data-count="' + plan.count + '" data-sh="' + sh.id + '"' + (S.gold >= plan.cost ? '' : ' disabled') + '>⬆️ 升级 +' + plan.count + ' (' + fmt(plan.cost) + '金)</button>' +
      '</div>';
      h += '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">' + sh.products.map(function (p) {
        var done = st.prods.indexOf(p.id) >= 0;
        var pStar = (S.prodStars && S.prodStars[sh.id + ':' + p.id]) || 1;
        var canP = !done && st.level >= p.lv && S.gold >= p.cost;
        if (done) {
          return '<button class="ty-btn sm ' + (pStar >= 3 ? 'gold' : 'tonal') + '" style="' + (pStar < 3 ? 'border-color:#6ee7b7;color:#047857;background:#ecfdf5;' : '') + '" data-ty="recook-prod" data-sh="' + sh.id + '" data-p="' + p.id + '"' + (chefLeft > 0 ? ' disabled' : '') + '>' +
            '🍳 ' + esc(p.name) + ' ' + '★'.repeat(pStar) + (pStar < 3 ? (chefLeft > 0 ? ' (' + chefLeft + 's)' : ' · 提品') : ' 极品') + '</button>';
        }
        return '<button class="ty-btn sm tonal" style="' + (canP ? 'border-color:#7dd3fc;color:#0369a1;background:#eff8ff;' : '') + '" data-ty="buy-prod" data-sh="' + sh.id + '" data-p="' + p.id + '"' + (!canP ? ' disabled' : '') + '>' +
          '🍳 研制 ' + esc(p.name) + ' (Lv.' + p.lv + '·' + fmt(p.cost) + '金)</button>';
      }).join('') +
      (st.prods.length ? '<button class="ty-btn sm tonal" style="border-color:#fbcfe8;color:#be185d;background:#fff1f6;" data-ty="chef-rush" data-sh="' + sh.id + '"' + (chefLeft > 0 ? ' disabled' : '') + '>' + (chefLeft > 0 ? ('🔥冷却 ' + chefLeft + 's') : '🔥主厨特调') + '</button>' : '') +
      '</div>';

      var ftueS = getFtueStep();
      var pulseAssign = ftueS && ftueS.id === 'assign_staff';
      var pulsedSlot = false;
      h += '<button class="ty-btn sm cyan" data-ty="fill-staff" data-sh="' + sh.id + '">一键派遣</button>';
      h += '<div class="ty-slots">' + st.staffIds.map(function (ck, sIdx) {
        var cObj = ck ? cmap[ck] : null;
        if (!cObj) {
          var pCls = (pulseAssign && !pulsedSlot) ? ' ty-guide-pulse' : '';
          if (pCls) pulsedSlot = true;
          return '<button class="ty-slot' + pCls + '" data-ty="assign-modal" data-sh="' + sh.id + '" data-sl="' + sIdx + '"><span>＋ 派遣看板娘</span></button>';
        }
        var ef = calcCardShopEffect(cObj, sh);
        return '<button class="ty-slot filled' + (ef.matched ? ' match' : '') + '" data-ty="assign-modal" data-sh="' + sh.id + '" data-sl="' + sIdx + '">' +
          '<img src="' + esc(TS.pxUrl(cObj.waifu.pxFile)) + '" alt="">' +
          '<div style="min-width:0;"><div style="font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"><span class="ty-rar ' + cObj.rarity + '">' + cObj.rarity + '</span> ' + esc(cObj.waifu.skinName) + '</div>' +
          '<div class="ty-good" style="font-size:10.5px;">+' + Math.round(ef.bonus * 100) + '%' + (ef.matched ? ' ♥专精' : '') + ' · ' + cObj.stars + '★</div></div></button>';
      }).join('') + '</div>';
    } else if (!ul) {
      h += '<div class="ty-subbox amber">请点街区名称查看开拓条件，解锁后即可开店。</div>';
    } else {
      var ftueBuy = getFtueStep();
      var buyPulse = (ftueBuy && ftueBuy.id === 'open_shop' && sh.id === 's_soy') ? ' ty-guide-pulse' : '';
      h += '<button class="ty-btn green' + buyPulse + '" data-ty="buy-shop" data-sh="' + sh.id + '"' + (S.gold >= sh.buyCost ? '' : ' disabled') + '>🔑 盘下店铺盛大开业 (' + fmt(sh.buyCost) + ' 金币)</button>';
    }
    h += '</div>';
    return h;
  }

  function secPatStr(now) {
    var ch = Math.max(0, Math.min(5, Math.floor(S.secPatCharges || 0)));
    if (ch >= 5) return '5/5';
    var left = Math.max(1, Math.ceil(((S.nextSecPatAt || now) - now) / 1000));
    var m = Math.floor(left / 60), s = left % 60;
    return ch + '/5 · ' + m + '分' + s + '秒+1';
  }

  function renderSecDrawerHtml() {
    var cards = getOwnedCards();
    var sec = getSecretaryCard(cards);
    var fam = D.FAMILIES[sec.waifu.fam] || D.FAMILIES.Gemini;
    var line = fam.lines[(S.secLineIdx || 0) % fam.lines.length];
    var pks = (w.Game && w.Game.packCounts) ? w.Game.packCounts() : { basic: 0 };
    var needExp = S.secLv * 60;
    var affPct = Math.min(1, (S.secExp || 0) / Math.max(1, needExp));
    var now = Date.now();
    var ch = Math.max(0, Math.min(5, Math.floor(S.secPatCharges || 0)));
    return '<div class="ty-sec-title"><span>💗 首席秘书看板娘</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' +
      '<div class="ty-card" style="flex-direction:row;align-items:center;gap:12px;">' +
        '<img id="tySecPortrait" src="' + esc(TS.pxUrl(sec.waifu.pxFile)) + '" style="width:68px;height:68px;image-rendering:pixelated;border-radius:16px;background:#fff0f6;border:2px solid #ff85a2;" alt="">' +
        '<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:5px;">' +
          '<b>[' + esc(sec.waifu.famTitle) + '] ' + esc(sec.waifu.skinName) + ' · ♥Lv.' + S.secLv + '</b>' +
          '<div class="ty-subbox">' + esc(line) + '</div>' +
          '<div class="ty-aff-bar"><div class="ty-aff-fill" style="transform:scaleX(' + affPct.toFixed(3) + ');"></div></div>' +
          '<div class="ty-muted">好感 <b>' + (S.secExp || 0) + '/' + needExp + '</b> · 全街营收光环 <b class="ty-good">+' + ((S.secLv - 1) * 6) + '%</b></div>' +
          '<div class="ty-muted" style="font-size:11px;">摸头好感充能：<b>' + esc(secPatStr(now)) + '</b>（每次 +15 好感，满 15 分钟回 1 次；赠礼不限次）</div>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;gap:7px;flex-wrap:wrap;">' +
        '<button class="ty-btn pink" style="flex:1;" data-ty="touch-sec">💗 摸头互动 (' + ch + '/5)</button>' +
        '<button class="ty-btn gold" style="flex:1;" data-ty="gift-modal">🎁 赠送礼物</button>' +
        (cards.length > 1 ? '<button class="ty-btn tonal" data-ty="pick-sec">🔄 更换秘书</button>' : '') +
        (!cards.length && (pks.basic || 0) > 0 ? '<button class="ty-btn cyan" data-ty="quick-open3">✨ 拆3包免费卡</button>' : '') +
      '</div>';
  }

  // ==================== 滑出式游戏抽屉渲染 ====================
  function renderBody() {
    patchTop();
    // 需求 ⑩：子页打开时 renderBody() 重画的是栈顶子页本身（不覆盖子页、不退回主页面）
    if (subStack.length) { renderSubPage(); return; }
    if (!activeDrawer) return;
    var h = '';
    if (activeDrawer.indexOf('shop:') === 0) {
      h = renderSingleShopHtml(activeDrawer.slice(5));
    } else if (activeDrawer === 'sec') {
      h = renderSecDrawerHtml();
    } else if (activeDrawer === 'shops') {
      h = '<div class="ty-sec-title"><span>🏗️ 商铺总览</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' + htmlShops();
    } else if (activeDrawer === 'lottery') {
      h = '<div class="ty-sec-title"><span>🎟️ 幸运彩票屋 <span class="ty-tag" style="color:#0284c7;">💎 产星钻</span></span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' + htmlLottery();
    } else if (activeDrawer === 'invest') {
      h = '<div class="ty-sec-title"><span>📈 次元创投所 <span class="ty-tag" style="color:#0284c7;">💎 产星钻</span></span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' + htmlInvest();
    } else if (activeDrawer === 'exp') {
      h = '<div class="ty-sec-title"><span>🏺 远征与奇物</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' + htmlExpRelics();
    } else if (activeDrawer === 'agency') {
      h = '<div class="ty-sec-title"><span>✨ 看板娘事务所</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' + htmlAgency();
    } else if (activeDrawer === 'quests') {
      h = '<div class="ty-sec-title"><span>📋 商会委托</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' + htmlQuests();
    }
    if (h) {
      if (activeDrawer === 'shops' || activeDrawer.startsWith('shop:')) {
        h = '<div class="ty-budget">余额 ' + fmt(Math.floor(S.gold)) + ' 金　全街 +' + fmt(getTotalGps()) + '/秒</div>' + h;
      }
      showModal(h);
      if (activeDrawer === 'invest' && drawerSub.invest !== 'pitch') {
        var scvs = doc.getElementById('tyStockCanvas');
        if (scvs) {
          var sdef = D.STOCKS.filter(function (x) { return x.id === S.selStock; })[0] || D.STOCKS[0];
          TS.drawStockChart(scvs, sdef, S.stocks[sdef.id], stockProfitThreshold());
        }
      }
    }
  }

  // 1) 商业街商铺（祭典企划收纳入弹窗，店铺列表首屏直出 + 右侧内联立体升级按钮）
  function htmlShops() {
    var cards = getOwnedCards(), cmap = {}, i;
    for (i = 0; i < cards.length; i++) cmap[cards[i].key] = cards[i];
    var bb = activeFamilyBondBonus(cards).bonus;
    var dist = previewDistrict || D.DISTRICTS.filter(function (d) { return d.id === S.currentDistrict; })[0] || D.DISTRICTS[0];
    if (dist.isLantern) return htmlLanternHub();
    if (dist.isCitadel) return htmlCitadelHub();
    var ul = S.unlockedDist[dist.id];
    var now = Date.now();
    var festOn = S.activeFestival && S.activeFestival.endAt > now;

    var h = '<div class="ty-sec-title ty-shop-title">' +
      '<span>🏪 ' + esc(dist.name) + '</span>' +
      '<div style="display:flex;gap:5px;align-items:center;">' +
        '<button class="ty-btn sm ' + (festOn ? 'pink' : 'tonal') + '" data-ty="fest-modal">🎪 ' + (festOn ? '祭典中' : '祭典企划') + '</button>' +
        [1, 10, 'max'].map(function (m) {
          return '<button class="ty-btn sm' + (S.upgMode === m ? ' gold' : ' tonal') + '" data-ty="upg-mode" data-m="' + m + '">' + (m === 'max' ? 'MAX' : '×' + m) + '</button>';
        }).join('') +
      '</div></div>';

    if (!ul) {
      var chkUl = districtUnlockCheck(dist);
      var canUl = chkUl.met && S.gold >= dist.unlockCost;
      h += '<div class="ty-card" style="text-align:center;border-color:#ff85a2;padding:18px 14px;">' +
        '<b style="font-size:15px;">🔒 ' + esc(dist.name) + ' 尚未解锁</b>' +
        '<div class="ty-muted">' + esc(chkUl.text) + '，并投入 ' + fmt(dist.unlockCost) + ' 金币开发许可费</div>' +
        '<button class="ty-btn pink" data-ty="unlock-dist" data-id="' + dist.id + '"' + (canUl ? '' : ' disabled') + '>🎊 开拓新街区 · ' + fmt(dist.unlockCost) + '金</button></div>';
    }

    var dShops = D.SHOPS.filter(function (s) { return s.district === dist.id; });
    var ownedHere = dShops.filter(function (s) { return S.shops[s.id] && S.shops[s.id].owned; }).length;
    var wdHere = D.WONDERS && D.WONDERS[dist.id];
    if (ul && wdHere && (ownedHere >= 2 || ((S.wonders && S.wonders[dist.id]) || 0) > 0)) {
      var wLvH = (S.wonders && S.wonders[dist.id]) || 0;
      var wPctH = wLvH > 0 ? Math.round((wdHere.bonuses[Math.min(wLvH, wdHere.bonuses.length) - 1] || 0) * 100) : 0;
      var wMaxPctH = Math.round((wdHere.bonuses[wdHere.bonuses.length - 1] || 0) * 100);
      h += '<div class="ty-card" style="flex-direction:row;align-items:center;gap:10px;background:linear-gradient(135deg,#fffbeb,#fdf2f8);border:2px solid #f59e0b;">' +
        '<span aria-hidden="true" class="ty-landmark ty-landmark-' + wdHere.tile + '"></span>' +
        '<div style="flex:1;min-width:0;">' +
          '<b style="font-size:13.5px;color:#78350f;">👑 ' + esc(wdHere.name) + (wLvH > 0 ? (' · Lv.' + wLvH + '/5') : '') + '</b>' +
          '<div class="ty-muted" style="font-size:11px;">' + (wLvH > 0 ? ('本街营收 <b style="color:#d97706;">+' + wPctH + '%</b>') : ('本街奇观 · 最高 +' + wMaxPctH + '% 营收')) + '</div>' +
        '</div>' +
        '<button class="ty-btn sm gold" data-ty="open-wonder" data-id="' + dist.id + '">' + (wLvH >= 5 ? '满阶' : (wLvH > 0 ? '扩建 ›' : '兴建 ›')) + '</button>' +
      '</div>';
    }
    var ftueSh = getFtueStep();
    function shopListCardHtml(sh) {
      var st = S.shops[sh.id];
      var bd = getShopBreakdown(sh, cmap, bb, now);
      var plan = getUpgradePlan(sh, cmap);
      var nextMs = D.MILESTONES.filter(function (ms) { return st.level < ms.lv; })[0];
      var pulseBuy = (!st.owned && ftueSh && ftueSh.id === 'open_shop' && sh.id === 's_soy') ? ' ty-guide-pulse' : '';
      var ch = '<div class="ty-card shop-card" style="--shop-accent:' + sh.roof + ';">' +
        '<div class="ty-shop-hd">' +
          '<div class="ty-shop-ava" style="background:linear-gradient(145deg, ' + sh.roof + '28, #fff8fb);">' +
            '<img src="' + esc(TS.pxUrl(sh.showcasePx)) + '" alt="">' +
            (st.owned ? '<span class="ty-shop-lv">Lv.' + st.level + '</span>' : '') +
          '</div>' +
          '<div style="flex:1;min-width:0;">' +
            '<div style="display:flex;align-items:center;gap:5px;">' +
              '<b style="font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(sh.name) + '</b>' +
            '</div>' +
            '<div style="font-size:13px;font-weight:900;font-family:var(--num);margin-top:3px;">' +
              (st.owned
                ? '<span class="ty-good">+' + fmt(bd.gps) + '/秒</span>' + (bd.saveDisc > 0.01 ? ' <small class="ty-sky">(-' + Math.round(bd.saveDisc * 100) + '%价)</small>' : '')
                : '<span class="ty-muted">基础 +' + fmt(sh.baseGps) + '/秒 · ' + sh.slots + '席位</span>') +
            '</div>' +
          '</div>' +
          (st.owned
            ? '<button class="ty-btn gold ty-shop-upg-inline" data-ty="upg-shop" data-count="' + plan.count + '" data-sh="' + sh.id + '"' + (S.gold >= plan.cost ? '' : ' disabled') + '>' +
                '<span>升级+' + plan.count + '</span><small>' + fmt(plan.cost) + '金</small></button>'
            : '<button class="ty-btn green ty-shop-upg-inline' + pulseBuy + '" data-ty="buy-shop" data-sh="' + sh.id + '"' + (ul && S.gold >= sh.buyCost ? '' : ' disabled') + '>' +
                '<span>🔑 开业</span><small>' + fmt(sh.buyCost) + '金</small></button>') +
        '</div>';

      if (st.owned) {
        if (nextMs) {
          var prevMsLv = 0;
          for (var mi = 0; mi < D.MILESTONES.length; mi++) {
            if (D.MILESTONES[mi].lv < nextMs.lv) prevMsLv = D.MILESTONES[mi].lv;
          }
          var pctMs = Math.max(4, Math.min(100, Math.round(((st.level - prevMsLv) / Math.max(1, nextMs.lv - prevMsLv)) * 100)));
          ch += '<div class="ty-ms-wrap">' +
            '<div class="ty-ms-row"><span>🎯 Lv.' + nextMs.lv + ' ' + esc(nextMs.label) + '</span><b>' + st.level + ' / ' + nextMs.lv + '</b></div>' +
            '<div class="ty-ms-track"><div class="ty-ms-fill" style="transform:scaleX(' + (pctMs / 100).toFixed(3) + ');"></div></div>' +
          '</div>';
        }
        var staffCnt = st.staffIds.filter(Boolean).length;
        var hasEmptySlot = staffCnt < sh.slots;
        var canNewProd = sh.products.some(function (p) { return st.prods.indexOf(p.id) < 0 && st.level >= p.lv && S.gold >= p.cost; });
        var pulseMgr = (ftueSh && ftueSh.id === 'assign_staff' && hasEmptySlot) ? ' ty-guide-pulse' : '';
        ch += '<div class="ty-shop-foot">' +
          '<div class="ty-shop-chips">' +
            '<span class="ty-shop-chip' + (hasEmptySlot && cards.length > countAssignedStaff() ? ' warn' : '') + '">👥 店员 ' + staffCnt + '/' + sh.slots + '</span>' +
            '<span class="ty-shop-chip' + (canNewProd ? ' warn' : '') + '">🍳 招牌 ' + st.prods.length + '/' + sh.products.length + (canNewProd ? ' · 可研制' : '') + '</span>' +
          '</div>' +
          '<button class="ty-btn sm tonal' + pulseMgr + '" data-ty="open-shop" data-sh="' + sh.id + '">管理 ›</button>' +
        '</div>';
      }
      ch += '</div>';
      return ch;
    }

    var unownedShown = 0, hiddenUnowned = [];
    for (i = 0; i < dShops.length; i++) {
      var shI = dShops[i];
      if (S.shops[shI.id].owned) {
        h += shopListCardHtml(shI);
      } else if (unownedShown < 2) {
        unownedShown++;
        h += shopListCardHtml(shI);
      } else {
        hiddenUnowned.push(shI);
      }
    }
    if (hiddenUnowned.length) {
      h += '<details class="ty-shop-more"><summary><span>🔒 还有 ' + hiddenUnowned.length + ' 家待开发商铺</span><span>展开查看 ›</span></summary><div class="ty-shop-more-list">' +
        hiddenUnowned.map(shopListCardHtml).join('') +
      '</div></details>';
    }
    return h;
  }

  function htmlFest() {
    var now = Date.now(), baseG = Math.max(5, getBaseGps()), i;
    var h = '<div class="ty-sec-title"><span>🎪 五大商铺街区专属祭典</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' +
      '<div class="ty-muted">每个街区拥有各自专属的主题祭典，开办后将前往该街区点亮专属庆典氛围！</div>';
    for (i = 0; i < D.FESTIVALS.length; i++) {
      var f = D.FESTIVALS[i];
      var dObj = D.DISTRICTS.filter(function (d) { return d.id === f.district; })[0];
      var dUl = !f.district || !!S.unlockedDist[f.district];
      var cdLeft = Math.max(0, Math.ceil(((S.festCdUntil[f.id] || 0) - now) / 1000));
      var fCost = Math.max(180, Math.round(baseG * f.costGpsSec));
      var running = S.activeFestival && S.activeFestival.endAt > now;
      var disF = !dUl || running || cdLeft > 0 || S.gold < fCost;
      h += '<div class="ty-card" style="padding:11px;' + (dUl ? '' : 'opacity:0.62;') + '">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
          '<b style="font-size:13.5px;">' + f.icon + ' ' + esc(f.name) + '</b>' +
          '<span class="ty-tag">' + (dUl ? '' : '🔒 ') + esc(dObj ? dObj.name : '') + '</span>' +
        '</div>' +
        '<div class="ty-muted">' + esc(f.desc) + '</div>' +
        '<button class="ty-btn sm ' + (disF ? 'tonal' : 'pink') + '" data-ty="start-fest" data-id="' + f.id + '"' + (disF ? ' disabled' : '') + '>' +
          (!dUl ? ('🔒 需先解锁' + esc(dObj ? dObj.name : '')) : running ? '祭典进行中' : cdLeft > 0 ? ('筹备冷却 ' + cdLeft + 's') : ('🎉 前往举办 · ' + fmt(fCost) + '金')) +
        '</button></div>';
    }
    return h;
  }
  // 需求 ⑩：从侧栏 / 商铺抽屉点祭典，只在当前页面上压一层子页，不再清空父抽屉切回主街
  function openFestModal() {
    showModal(htmlFest(), 'fest');
  }

  // 2) 幸运彩票屋（分段子页签：九宫探宝 / 徽章摇奖）
  function htmlLottery() {
    var now = Date.now();
    var rawGps = Math.max(4, getBaseGps());
    var tCost = Math.max(D.SCRATCH_CFG.baseCost, Math.round(rawGps * D.SCRATCH_CFG.gpsCostMult));
    var rLeft = Math.max(0, Math.ceil((S.nextScratchAt - now) / 1000));
    var sc = S.scratch;
    var lCost = Math.max(D.LOTTO_CFG.baseCost, Math.round(rawGps * D.LOTTO_CFG.gpsCostMult));
    var lLeft = Math.max(0, Math.ceil((S.lottoDrawAt - now) / 1000));
    var subL = drawerSub.lottery === 'lotto' ? 'lotto' : 'scratch';
    var ftueL = getFtueStep();
    var pulseSc = (ftueL && ftueL.id === 'try_lottery') ? ' ty-guide-pulse' : '';

    var h = '<div class="ty-subtabs">' +
      '<button class="ty-subtab' + (subL === 'scratch' ? ' on' : '') + '" data-ty="subtab" data-d="lottery" data-v="scratch">📡 九宫探宝' + (S.vouchers > 0 ? '<em class="ty-subtab-dot">' + S.vouchers + '</em>' : '') + '</button>' +
      '<button class="ty-subtab' + (subL === 'lotto' ? ' on' : '') + '" data-ty="subtab" data-d="lottery" data-v="lotto">🎰 徽章摇奖 (' + lLeft + 's)</button>' +
    '</div>';

    if (subL === 'scratch') {
      h += '<div class="ty-card ticket-card">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;"><b>📡 金箔九宫格探宝</b><span class="ty-tag">库存 ' + S.scratchStock + '/' + D.SCRATCH_CFG.maxStock + (S.scratchStock < D.SCRATCH_CFG.maxStock ? ' (' + rLeft + 's)' : '') + ' · 礼券 ' + S.vouchers + '</span></div>' +
        '<div class="ty-muted">任选 3 格刮开找 💎星钻 与 ⚡×2翻倍，每格显示相邻宝藏数。</div>';

      if (!sc || sc.settled) {
        h += '<div style="display:flex;gap:6px;">' +
          '<button class="ty-btn cyan' + (S.vouchers > 0 ? '' : pulseSc) + '" style="flex:1;" data-ty="new-scratch" data-v="0"' + (S.scratchStock > 0 && S.gold >= tCost ? '' : ' disabled') + '>🎫 买探宝卡 (' + fmt(tCost) + '金)</button>' +
          (S.vouchers > 0 ? '<button class="ty-btn pink' + pulseSc + '" data-ty="new-scratch" data-v="1">🎟️ 礼券免费刮 (' + S.vouchers + ')</button>' : '') +
        '</div>';
      }
      if (sc) {
        h += '<div class="ty-subbox amber" style="display:flex;justify-content:space-between;font-size:12px;">' +
          '<span>累计：<b class="ty-sky">' + (sc.dia * sc.mult) + ' 💎</b> · <b class="ty-amber">' + fmt(sc.gold * sc.mult) + ' 金</b>' + (sc.mult > 1 ? ' <em style="color:#db2777;">(×2!)</em>' : '') + '</span>' +
          '<span>剩余：<b>' + (sc.max - sc.used) + ' 步</b></span></div>';
        h += '<div class="ty-radar-grid">' + sc.cells.map(function (c, idx) {
          if (!c.rev && !sc.settled) {
            return '<button class="ty-rcell" data-ty="pick-cell" data-i="' + idx + '"' + (sc.used < sc.max ? '' : ' disabled') + '><span>✦</span><small style="font-size:10px;opacity:0.75;">#' + (idx + 1) + '</small></button>';
          }
          var cls = (c.t === 'dia') ? 'dia' : (c.t === 'mult') ? 'mult' : (c.t === 'gold') ? 'gold' : 'bomb';
          var txt = (c.t === 'dia') ? ('💎+' + c.d) : (c.t === 'mult') ? '⚡×2翻倍' : (c.t === 'gold') ? ('🪙+' + fmt(c.g)) : '💣陷阱';
          var justCls = (sc._lastIdx === idx) ? ' just-rev' : '';
          return '<div class="ty-rcell rev ' + cls + justCls + '" style="' + (!c.rev && sc.settled ? 'opacity:0.42;' : '') + '">' +
            '<span>' + txt + '</span><span class="ty-clue">📡邻' + c.radar + '个💎/⚡</span></div>';
        }).join('') + '</div>';

        if (!sc.settled && sc.used === 3 && !sc.risk) {
          h += '<div style="display:flex;gap:6px;">' +
            '<button class="ty-btn green" style="flex:1;" data-ty="settle-sc">💰 见好就收</button>' +
            '<button class="ty-btn pink" style="flex:1;" data-ty="risk-sc"' + (S.gold >= sc.exCost ? '' : ' disabled') + '>🔥 搏第4刮(' + fmt(sc.exCost) + '金)</button></div>';
        }
      }
      h += '</div>';
      return h;
    }

    // 70秒徽章摇奖机
    var locked = S.lottoPicked && S.lottoPicked.length === 3;
    var actArr = locked ? S.lottoPicked : S.lottoDraft;
    h += '<div class="ty-card ticket-card">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;"><b>🎰 第 #' + S.lottoRound + ' 期徽章摇奖</b><span class="ty-tag">' + lLeft + 's 后开奖</span></div>' +
      '<div class="ty-muted">任选 3 枚徽章锁注：中 1/2/3 枚得 <b>6 / 20 / 72 💎</b>（保底 1💎）。</div>' +
      '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;">' +
        D.LOTTO_EMBLEMS.map(function (em) {
          var on = actArr.indexOf(em.id) >= 0;
          return '<button class="ty-btn sm' + (on ? ' pink' : ' tonal') + '" data-ty="tog-em" data-id="' + em.id + '"' + (locked ? ' disabled' : '') + '>' + em.icon + ' ' + esc(em.name) + '</button>';
        }).join('') +
      '</div>' +
      (locked
        ? '<div class="ty-subbox mint" style="text-align:center;font-weight:800;">✅ 本期注单已锁定，等待开奖！</div>'
        : '<button class="ty-btn gold" data-ty="bet-lotto"' + (S.lottoDraft.length === 3 && S.gold >= lCost ? '' : ' disabled') + '>🎰 锁定注单 · ' + fmt(lCost) + ' 金</button>') +
      (S.lottoLog.length ? '<div class="ty-muted" style="border-top:1.5px dashed #ebd8e6;padding-top:6px;">' + S.lottoLog.slice(0, 3).map(esc).join('<br>') + '</div>' : '') +
    '</div>';
    return h;
  }

  // 3) 次元创投交易所（分段子页签：次元股市 / 路演尽调）
  function htmlInvest() {
    var sdef = D.STOCKS.filter(function (x) { return x.id === S.selStock; })[0] || D.STOCKS[0];
    var mst = S.stocks[sdef.id];
    var costB = mst.shares * mst.avgCost, mVal = mst.shares * mst.price;
    var pnl = mVal - costB, pct = costB > 0 ? (pnl / costB) * 100 : 0;
    var thPct = Math.round(stockProfitThreshold() * 1000) / 10;
    var p = S.pitch, act = S.activePitch, now = Date.now();
    var pitchRdy = !!(act && now >= act.endAt);
    var subI = drawerSub.invest === 'pitch' ? 'pitch' : 'stock';

    var h = '<div class="ty-subtabs">' +
      '<button class="ty-subtab' + (subI === 'stock' ? ' on' : '') + '" data-ty="subtab" data-d="invest" data-v="stock">📈 次元股市</button>' +
      '<button class="ty-subtab' + (subI === 'pitch' ? ' on' : '') + '" data-ty="subtab" data-d="invest" data-v="pitch">🕵️ 路演尽调' + (pitchRdy ? '<em class="ty-subtab-dot">!</em>' : '') + '</button>' +
    '</div>';

    if (subI === 'stock') {
      h += '<div class="ty-card">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;"><b>📈 股票波段交易</b><span class="ty-tag">+' + thPct + '%止盈产钻</span></div>' +
        '<div class="ty-subbox sky">' + esc(S.news && S.news.text) + '</div>' +
        '<div class="ty-grid2">' + D.STOCKS.map(function (st) {
          var ms = S.stocks[st.id], prev = ms.history[ms.history.length - 2] || st.base;
          var up = ms.price >= prev;
          return '<button class="ty-btn sm ' + (st.id === sdef.id ? 'cyan' : 'tonal') + '" style="justify-content:space-between;" data-ty="sel-stk" data-id="' + st.id + '">' +
            '<span>' + esc(st.name.slice(0, 6)) + '</span><span style="color:' + (st.id === sdef.id ? '#fff' : (up ? '#059669' : '#e11d48')) + '">' + ms.price.toFixed(1) + (up ? '▲' : '▼') + '</span></button>';
        }).join('') + '</div>' +
        '<canvas id="tyStockCanvas" width="460" height="150"></canvas>' +
        '<div class="ty-subbox sky">虚构标的 · 游戏金币　浮盈亏 '+(pnl>0?'+':'')+pnl.toFixed(1)+'<br>'+
        (mst.order ? (mst.order.sell?'限价卖出 ≥ ':'限价买入 ≤ ')+mst.order.limit+' × '+mst.order.qty+' 股　<button class="ty-btn sm tonal" data-ty="order-stk" data-side="cancel">撤单</button>' :
          (mst.receipt?esc(mst.receipt)+'<br>':'')+
          '<button class="ty-btn sm tonal" data-ty="order-stk" data-side="buy">跌 3% 买三成</button> '+
          '<button class="ty-btn sm tonal" data-ty="order-stk" data-side="sell"'+(mst.shares?'':' disabled')+'>涨 3% 卖一半</button>')+
        '<br>委托不冻结资金，在线到价按行情成交，余额或持仓不足自动撤单。</div>' +
        '<div style="display:flex;justify-content:space-between;font-size:11.5px;">' +
          '<span>持仓：<b>' + fmt(mst.shares) + '股</b>' + (mst.shares > 0 ? ' (均价' + mst.avgCost.toFixed(1) + ')' : '') + '</span>' +
          '<span class="' + (pnl >= 0 ? 'ty-good' : 'ty-bad') + '">' +
            (mst.shares > 0 ? (pnl >= 0 ? '+' : '') + pct.toFixed(1) + '%' + (pct >= thPct ? ' 💎达产钻线!' : '') : '盈利≥+' + thPct + '%平仓得星钻') + '</span>' +
        '</div>' +
        '<div style="display:flex;gap:6px;">' +
          '<button class="ty-btn cyan" style="flex:1;" data-ty="buy-stk" data-r="0.3">买30%</button>' +
          '<button class="ty-btn cyan" style="flex:1;" data-ty="buy-stk" data-r="0.6">买60%</button>' +
          '<button class="ty-btn ' + (pct >= thPct ? 'green' : 'tonal') + '" style="flex:1.15;" data-ty="sell-stk"' + (mst.shares > 0 ? '' : ' disabled') + '>' + (pct >= thPct ? '💎止盈领钻!' : '平仓卖出') + '</button>' +
        '</div></div>';
      return h;
    }

    h += '<div class="ty-card" id="tyPitchCard">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;"><b>🕵️ 天使轮路演尽调</b><span class="ty-tag">情报卡 ' + S.intelCards + '张</span></div>';
    if (act) {
      var left = Math.max(0, Math.ceil((act.endAt - now) / 1000));
      var rdy = now >= act.endAt;
      h += '<b>🚀 孵化中：《' + esc(act.pitch.title) + '》</b>' +
        '<div class="ty-muted">创始人：' + esc(act.pitch.founder) + ' · 本金 ' + fmt(act.pitch.cost) + ' 金币</div>' +
        '<button class="ty-btn ' + (rdy ? 'green' : 'tonal') + '" data-ty="claim-pitch"' + (rdy ? '' : ' disabled') + '>' +
          (rdy ? '🎁 结算回报 & 股权星钻!' : '⏳ 孵化倒计时 ' + left + 's') + '</button>';
    } else if (p) {
      h += '<div style="display:flex;justify-content:space-between;align-items:center;"><b>📑 《' + esc(p.title) + '》</b><span class="ty-tag">' + esc(p.founder) + '</span></div>' +
        '<div class="ty-muted">融资额：<b>' + fmt(p.cost) + ' 金</b> (' + p.sec + 's) · 优质产 <b class="ty-sky">10~18 💎</b></div>' +
        '<div class="ty-subbox ' + (!p.inspected ? 'amber' : p.legit ? 'mint' : '') + '">' +
          (!p.inspected
            ? '<span>❓ 尚未尽调，盲投伪劣项目会亏本</span>'
            : p.legit
              ? '<span class="ty-good">✅ 优质：' + esc(p.good) + '</span>'
              : '<span class="ty-bad">⚠️ 爆雷：' + esc(p.trap) + '</span>') +
        '</div>' +
        '<div style="display:flex;gap:6px;">' +
          (!p.inspected ? '<button class="ty-btn gold" style="flex:1;" data-ty="dd-pitch">🔍 尽调(' + (S.intelCards > 0 ? '情报卡' : fmt(p.ddCost) + '金') + ')</button>' : '') +
          '<button class="ty-btn cyan" style="flex:1;" data-ty="go-pitch"' + (S.gold >= p.cost ? '' : ' disabled') + '>🤝 签投</button>' +
          '<button class="ty-btn sm tonal" data-ty="next-pitch">换人</button></div>';
    }
    if (S.investLog.length) {
      h += '<div class="ty-muted" style="border-top:1.5px dashed #ebd8e6;padding-top:6px;">' + S.investLog.slice(0, 3).map(esc).join('<br>') + '</div>';
    }
    h += '</div>';
    return h;
  }

  // 4) 次元远征团 & 镇店奇物（分段子页签：远征团 / 镇店奇物）
  function fmtExpDur(sec) {
    var s = Math.max(0, Math.ceil(sec || 0));
    if (s >= 60) {
      var m = Math.floor(s / 60), r = s % 60;
      return r > 0 ? (m + '分' + r + '秒') : (m + '分钟');
    }
    return s + '秒';
  }

  function relicMaxLv() {
    return (D && D.RELIC_MAX_LV) || 10;
  }

  function allRelicsMaxed() {
    var maxL = relicMaxLv();
    for (var ri = 0; ri < D.RELICS.length; ri++) {
      if ((S.relics[D.RELICS[ri].id] || 0) < maxL) return false;
    }
    return D.RELICS.length > 0;
  }

  // 智能奇物开箱：优先从未满 Lv.10 奇物中抽取；全部 12 件满 Lv.10 后自动转化为 🎟️礼券 + 🪙150秒金币（+45%概率情报卡）
  function rollOneRelicBox() {
    var maxL = relicMaxLv();
    var pool = D.RELICS.filter(function (r) { return (S.relics[r.id] || 0) < maxL; });
    if (pool.length > 0) {
      var pick = pool[Math.floor(Math.random() * pool.length)];
      var oldLv = S.relics[pick.id] || 0;
      S.relics[pick.id] = Math.min(maxL, oldLv + 1);
      return { overflow: false, relic: pick, oldLv: oldLv, newLv: S.relics[pick.id] };
    }
    // 全部满 Lv.10 溢级转化
    var goldAdd = Math.max(1200, Math.round(Math.max(10, getBaseGps()) * 150));
    var intelAdd = Math.random() < 0.45 ? 1 : 0;
    S.vouchers = (S.vouchers || 0) + 1;
    S.gold += goldAdd;
    if (intelAdd) S.intelCards = (S.intelCards || 0) + intelAdd;
    return { overflow: true, voucher: 1, gold: goldAdd, intel: intelAdd };
  }

  function htmlExpRelics() {
    var cards = getOwnedCards(), cmap = {}, i;
    for (i = 0; i < cards.length; i++) cmap[cards[i].key] = cards[i];
    var idleCards = cards.filter(function (c) { return !findCardAssignment(c.key); });
    var now = Date.now();
    var expReady = 0, expIdleSlots = 0, eid0;
    for (i = 0; i < D.EXPEDITIONS.length; i++) {
      var exR = S.activeExps[D.EXPEDITIONS[i].id];
      if (!exR) expIdleSlots++;
      else if (now >= exR.endAt) expReady++;
    }
    if (drawerSub.exp === 'auto') {
      drawerSub.exp = (S.relicBoxes > 0 && expReady === 0) ? 'relics' : 'expeditions';
    }
    var subE = drawerSub.exp === 'relics' ? 'relics' : 'expeditions';
    var ftueE = getFtueStep();
    var pulseRelic = (ftueE && ftueE.id === 'open_relic') ? ' ty-guide-pulse' : '';

    var h = '<div class="ty-subtabs">' +
      '<button class="ty-subtab' + (subE === 'expeditions' ? ' on' : '') + '" data-ty="subtab" data-d="exp" data-v="expeditions">🛵 远征团' + (expReady > 0 ? '<em class="ty-subtab-dot">' + expReady + '</em>' : '') + '</button>' +
      '<button class="ty-subtab' + (subE === 'relics' ? ' on' : '') + '" data-ty="subtab" data-d="exp" data-v="relics">🏺 镇店奇物' + (S.relicBoxes > 0 ? '<em class="ty-subtab-dot">' + S.relicBoxes + '</em>' : '') + '</button>' +
    '</div>';

    if (subE === 'expeditions') {
      h += '<div class="ty-sec-title"><span>🛵 派遣闲置看板娘</span><span class="ty-tag">闲置 ' + idleCards.length + ' 人</span></div>';
      if (expReady > 0 || (expIdleSlots > 0 && idleCards.length > 0)) {
        h += '<div style="display:flex;gap:7px;">' +
          (expReady > 0 ? '<button class="ty-btn green" style="flex:1;" data-ty="claim-exp-all">🎁 一键全领 (' + expReady + '队)</button>' : '') +
          (expIdleSlots > 0 && idleCards.length > 0 ? '<button class="ty-btn purple" style="flex:1;" data-ty="auto-exp-all">⚡ 一键全派 (' + expIdleSlots + '线)</button>' : '') +
        '</div>';
      }
      for (i = 0; i < D.EXPEDITIONS.length; i++) {
        var ex = D.EXPEDITIONS[i], run = S.activeExps[ex.id];
        var recFam = D.FAMILIES[ex.recFam];
        h += '<div class="ty-card">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;">' +
            '<b>' + ex.icon + ' ' + esc(ex.name) + '</b>' +
            '<span class="ty-tag">' + esc(recFam ? recFam.name : ex.recFam) + ' · ' + fmtExpDur(ex.sec) + '</span>' +
          '</div>' +
          '<div class="ty-muted">' + esc(ex.sub) + '（必得奇物盲盒×' + (ex.relicBoxes || 1) + (ex.bonusBoxChance ? '~' + ((ex.relicBoxes || 1) + 1) : '') + '）</div>';
        if (run) {
          var rdy = now >= run.endAt;
          var left = Math.max(0, Math.ceil((run.endAt - now) / 1000));
          h += '<div style="display:flex;gap:6px;align-items:center;">' +
            run.teamKeys.map(function (k) {
              var c = cmap[k];
              return c ? '<img src="' + esc(TS.pxUrl(c.waifu.pxFile)) + '" style="width:34px;height:34px;image-rendering:pixelated;border-radius:8px;border:1.5px solid #e5d2e1;background:#fdf7fb;" alt="">' : '';
            }).join('') +
            '<button class="ty-btn ' + (rdy ? 'green' : 'tonal') + '" style="flex:1;" data-ty="claim-exp" data-id="' + ex.id + '"' + (rdy ? '' : ' disabled') + '>' +
              (rdy ? '🎁 领取战利品!' : '🛵 探索中 (' + fmtExpDur(left) + ')') + '</button></div>';
        } else {
          h += '<button class="ty-btn cyan" data-ty="auto-exp" data-id="' + ex.id + '"' + (idleCards.length > 0 ? '' : ' disabled') + '>' +
            (idleCards.length > 0 ? '⚡ 派遣出发 (' + fmtExpDur(ex.sec) + ')' : '暂无闲置看板娘') + '</button>';
        }
        h += '</div>';
      }
      return h;
    }

    var maxRL = relicMaxLv();
    var allMax = allRelicsMaxed();
    var ownedRelicCnt = Object.keys(S.relics).length;
    var maxedRelicCnt = D.RELICS.filter(function (r) { return (S.relics[r.id] || 0) >= maxRL; }).length;
    h += '<div class="ty-sec-title"><span>🏺 镇店奇物 (' + ownedRelicCnt + '/12 · 满级 ' + maxedRelicCnt + ' · 上限Lv.' + maxRL + ')</span><span class="ty-tag">盲盒 ×' + S.relicBoxes + '</span></div>';
    h += '<div style="display:flex;gap:7px;">' +
      '<button class="ty-btn pink' + pulseRelic + '" style="flex:1;" data-ty="open-relic"' + (S.relicBoxes > 0 ? '' : ' disabled') + '>🎁 开 1 个盲盒</button>' +
      (S.relicBoxes >= 2 ? '<button class="ty-btn purple" style="flex:1.25;" data-ty="open-relic-all">⚡ 一键全开 (×' + Math.min(50, S.relicBoxes) + ')</button>' : '') +
    '</div>';
    h += '<div class="ty-subbox ' + (allMax ? 'mint' : 'amber') + '" style="font-size:11px;">' +
      (allMax
        ? '👑 全部 12 件奇物已满 Lv.' + maxRL + '！现在开盲盒自动转化为 <b>🎟️刮卡礼券×1 + 🪙150秒金币</b>（45% 额外送 🕵️情报卡）！'
        : '✨ 奇物上限已开放至 Lv.' + maxRL + '！智能防重复优先升级未满级奇物；全部满级后自动转化为 🎟️礼券 与 🪙金币。') +
    '</div>';
    h += '<div class="ty-relic-grid">';
    for (i = 0; i < D.RELICS.length; i++) {
      var rl = D.RELICS[i], lv = S.relics[rl.id] || 0;
      var rCardStyle = lv >= maxRL
        ? 'border-color:#a855f7;background:linear-gradient(180deg,#faf5ff,#fef3c7);'
        : lv > 5
          ? 'border-color:#c084fc;background:linear-gradient(180deg,#fff,#f5f3ff);'
          : lv > 0
            ? 'border-color:#fbbf24;background:linear-gradient(180deg,#fff,#fffbeb);'
            : 'opacity:0.65;';
      var rBadgeStyle = lv >= maxRL ? 'color:#9333ea;font-weight:900;' : lv > 5 ? 'color:#7c3aed;font-weight:900;' : '';
      h += '<div class="ty-card" style="padding:10px;' + rCardStyle + '">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;">' +
          '<b style="font-size:12.5px;">' + rl.icon + ' ' + esc(rl.name) + '</b>' +
          '<span class="ty-amber" style="font-size:11px;' + rBadgeStyle + '">' + (lv >= maxRL ? ('Lv.' + maxRL + '满') : lv > 0 ? ('Lv.' + lv + '/' + maxRL) : '未鉴定') + '</span>' +
        '</div>' +
        '<div class="ty-muted" style="font-size:10.5px;">' + esc(rl.desc) + '</div></div>';
    }
    h += '</div>';
    return h;
  }

  // 5) 看板娘事务所（3 分段子页签：抽卡拆包 / 星钻商店 / 看板娘名册）
  function fmtPct(v) {
    var n = Number(v) || 0;
    return n >= 10 ? n.toFixed(1) + '%' : n.toFixed(2) + '%';
  }

  function htmlAgency() {
    var cards = getOwnedCards();
    var pks = (w.Game && w.Game.packCounts) ? w.Game.packCounts() : { basic: 0, sr: 0, ssr: 0, ur: 0, v: {} };
    var gst = (w.Game && w.Game.status) ? w.Game.status() : { level: 1, cells: 0, stardust: 0, rates: { R: 87.65, SR: 10.5, SSR: 1.6, UR: 0.25 }, pityLeft: { SR: 10, SSR: 45, UR: 80 }, shop: [] };
    var rws = (w.Game && w.Game.rewardSummary) ? w.Game.rewardSummary() : { totalCount: 0, items: [], timeNextSec: 0 };
    var fb = activeFamilyBondBonus(cards);
    var vKeys = Object.keys(pks.v || {}).filter(function (vk) { return (pks.v[vk] || 0) > 0; });
    var totPackCnt = (pks.basic || 0) + (pks.sr || 0) + (pks.ssr || 0) + (pks.ur || 0);
    for (var vi0 = 0; vi0 < vKeys.length; vi0++) totPackCnt += (pks.v[vKeys[vi0]] || 0);
    var gachaDot = totPackCnt + (rws.totalCount || 0);
    var subA = (drawerSub.agency === 'shop' || drawerSub.agency === 'roster') ? drawerSub.agency : 'gacha';
    var ftueA = getFtueStep();
    var pulseCard = (ftueA && ftueA.id === 'get_card') ? ' ty-guide-pulse' : '';

    var h = '<div class="ty-subtabs">' +
      '<button class="ty-subtab' + (subA === 'gacha' ? ' on' : '') + '" data-ty="subtab" data-d="agency" data-v="gacha">🎴 抽卡拆包' + (gachaDot > 0 ? '<em class="ty-subtab-dot">' + (gachaDot > 99 ? '99+' : gachaDot) + '</em>' : '') + '</button>' +
      '<button class="ty-subtab' + (subA === 'shop' ? ' on' : '') + '" data-ty="subtab" data-d="agency" data-v="shop">💎 星钻商店</button>' +
      '<button class="ty-subtab' + (subA === 'roster' ? ' on' : '') + '" data-ty="subtab" data-d="agency" data-v="roster">👥 名册 (' + cards.length + ')</button>' +
    '</div>';

    if (subA === 'gacha') {
      h += '<div class="ty-card agency-hero">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">' +
          '<b style="font-size:14.5px;">✨ 抽卡总控台</b>' +
          '<span class="ty-tag" style="background:#ffe4ef;border-color:#f9a8d4;color:#be185d;">Lv.' + gst.level + ' · ✨星辰 ' + gst.stardust + '</span>' +
        '</div>';

      if (rws.totalCount > 0) {
        h += '<div class="ty-subbox mint" style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;">' +
          '<div style="min-width:0;flex:1;"><b style="font-size:12.5px;">🎁 有 ' + rws.totalCount + ' 份免费卡包补给可领</b></div>' +
          '<button class="ty-btn sm green' + pulseCard + '" data-ty="claim-gacha-all">一键全领</button></div>';
      }

      h += (totPackCnt >= 2 ? '<button class="ty-btn pink' + (rws.totalCount > 0 ? '' : pulseCard) + '" style="width:100%;min-height:42px;font-size:13.5px;" data-ty="quick-open-all">连拆预览 · ' + Math.min(10, totPackCnt) + ' 包（待拆 ' + totPackCnt + ' 包）</button>' : '') +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
          ((pks.basic || 0) > 0 ? '<button class="ty-btn cyan' + (totPackCnt < 2 && !rws.totalCount ? pulseCard : '') + '" style="flex:1;" data-ty="quick-open" data-t="basic" data-n="1">⚡ 拆基础包 (×' + pks.basic + ')</button>' : '') +
          ((pks.sr || 0) > 0 ? '<button class="ty-btn cyan" style="flex:1;" data-ty="quick-open" data-t="sr" data-n="1">⚡ 拆SR包 (×' + pks.sr + ')</button>' : '') +
          ((pks.ssr || 0) > 0 ? '<button class="ty-btn gold" style="flex:1;" data-ty="quick-open" data-t="ssr" data-n="1">⚡ 拆SSR包 (×' + pks.ssr + ')</button>' : '') +
          ((pks.ur || 0) > 0 ? '<button class="ty-btn pink" style="flex:1;" data-ty="quick-open" data-t="ur" data-n="1">🌈 拆UR包 (×' + pks.ur + ')</button>' : '') +
          vKeys.map(function (vk) {
            return '<button class="ty-btn sm cyan" data-ty="quick-open-v" data-v="' + esc(vk) + '">🎯 拆' + esc(vk) + '包(×' + pks.v[vk] + ')</button>';
          }).join('') +
          '<button class="ty-btn sm tonal" data-ty="goto-gacha">🎴 进抽卡台 ›</button>' +
        '</div>' +
        '<div class="ty-subbox" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:4px;font-size:11px;color:#6d6285;">' +
          '<span>保底：SR <b>' + gst.pityLeft.SR + '</b> · SSR <b>' + gst.pityLeft.SSR + '</b> · UR <b>' + gst.pityLeft.UR + '</b></span>' +
          '<span>下份免费包：' + (rws.timePending > 0 ? '<b class="ty-good">可领!</b>' : (Math.floor((rws.timeNextSec || 0) / 60) + '分' + ((rws.timeNextSec || 0) % 60) + '秒')) + '</span>' +
        '</div></div>';

      if (gst.shop && gst.shop.length) {
        h += '<div class="ty-sec-title"><span>✨ 星辰兑换</span><span class="ty-tag">' + gst.stardust + ' 星辰</span></div>';
        h += '<div class="ty-card"><div style="display:flex;gap:6px;overflow-x:auto;">' + gst.shop.map(function (sit) {
          return '<button class="ty-btn sm' + (gst.stardust >= sit.price ? ' pink' : ' tonal') + '" style="flex:none;" data-ty="buy-stardust" data-id="' + esc(sit.id) + '"' + (gst.stardust >= sit.price ? '' : ' disabled') + '>' +
            esc(sit.name) + ' (' + sit.price + '✨)</button>';
        }).join('') + '</div></div>';
      }
      return h;
    }

    if (subA === 'shop') {
      h += '<div class="ty-card" style="flex-direction:row;align-items:center;gap:10px;background:linear-gradient(135deg,#ecfeff,#fefce8);border:1.5px solid #38bdf8;">' +
        '<div style="font-size:26px;">💎⇄🪙</div>' +
        '<div style="flex:1;min-width:0;">' +
          '<b style="font-size:13.5px;color:#0369a1;">星钻兑换金币</b>' +
          '<div class="ty-muted" style="font-size:11px;">今日剩余额度 ' + getDiaGoldQuota().left + ' 💎</div>' +
        '</div>' +
        '<button class="ty-btn sm cyan" data-ty="open-dia-gold">去换金 ›</button>' +
      '</div>';
      h += '<div class="ty-sec-title"><span>💎 星钻购卡包</span><span class="ty-tag">持有 ' + S.diamonds + ' 💎</span></div>';
      h += '<div class="ty-relic-grid">' + D.PACK_SHOP.map(function (it) {
        return '<div class="ty-card" style="padding:10px;border-color:' + it.color + '88;">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;">' +
            '<b style="font-size:12.5px;">' + esc(it.name) + '</b>' +
            '<span class="ty-tag" style="color:' + it.color + '">' + esc(it.badge) + '</span>' +
          '</div>' +
          '<div class="ty-muted" style="font-size:10.5px;">' + esc(it.desc) + '</div>' +
          '<button class="ty-btn sm cyan" data-ty="buy-pack" data-id="' + it.id + '"' + (S.diamonds >= it.costDia ? '' : ' disabled') + '>💎 ' + it.costDia + ' 兑换</button></div>';
      }).join('') + '</div>';
      return h;
    }

    // subA === 'roster'
    h += '<div class="ty-sec-title"><span>👥 已签约看板娘 (' + cards.length + '人)</span><span class="ty-tag">家族共鸣 +' + Math.round(fb.bonus * 100) + '%</span></div>';
    if (!cards.length) {
      h += '<div class="ty-card ty-muted" style="text-align:center;padding:22px;">还没有看板娘，先去「抽卡拆包」召唤吧！</div>';
    } else {
      var shown = Math.min(ROSTER_PREVIEW, cards.length);
      h += '<div class="ty-relic-grid">' + cards.slice(0, shown).map(rosterCardHtml).join('') + '</div>';
      if (cards.length > shown) {
        h += '<button class="ty-btn pink" style="width:100%;min-height:44px;" data-ty="roster-open">📖 查看全部 ' + cards.length + ' 人名册 ›</button>';
      }
    }
    h += '<details class="ty-shop-more"><summary><span>💞 家族共鸣光环详情（当前 +' + Math.round(fb.bonus * 100) + '%）</span><span>展开 ›</span></summary><div class="ty-shop-more-list">' +
      D.FAMILY_BONDS.map(function (b) {
        var on = !!fb.activeIds[b.id];
        return '<div class="ty-subbox ' + (on ? 'mint' : '') + '" style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px;padding:5px 8px;">' +
          '<span><b>' + esc(b.name) + '</b> — ' + esc(b.desc) + '</span>' +
          '<span class="' + (on ? 'ty-good' : 'ty-muted') + '" style="white-space:nowrap;margin-left:6px;">' + (on ? '✔生效' : '未达成') + '</span></div>';
      }).join('') +
    '</div></details>';
    return h;
  }

  // 名册卡片（事务所收起态 / 名册次级页面共用）
  function rosterCardHtml(c) {
    var famCfg = D.FAMILIES[c.waifu.fam] || D.FAMILIES.Gemini;
    var ef = calcCardShopEffect(c, null);
    var matchAdd = Math.round(((D.CARD_BALANCE.matchBonus && D.CARD_BALANCE.matchBonus[c.rarity]) || 0.1) * (1 + (c.stars - 1) * D.CARD_BALANCE.starMultStep) * 100);
    var asg = findCardAssignment(c.key);
    var rawCost = c.stars < 5 ? D.CARD_BALANCE.starCosts[c.trainedStars] : 0;
    var oddDupeDisc = (c.dupes % 2 === 1) ? 0.75 : 1;
    var nextStarCost = Math.max(8, Math.round(rawCost * oddDupeDisc));
    return '<div class="ty-card" style="padding:10px;border-top:4px solid ' + famCfg.color + ';">' +
      '<div style="display:flex;gap:8px;align-items:center;">' +
        '<img src="' + esc(TS.pxUrl(c.waifu.pxFile)) + '" style="width:46px;height:46px;image-rendering:pixelated;border-radius:11px;background:#fdf5f9;border:1.5px solid ' + famCfg.color + ';" alt="">' +
        '<div style="flex:1;min-width:0;">' +
          '<div style="font-weight:900;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"><span class="ty-rar ' + c.rarity + '">' + c.rarity + '</span> ' + esc(c.waifu.skinName) + '</div>' +
          '<div class="ty-muted" style="font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">原型:' + esc(c.name) + (c.dupes > 0 ? (' · 重复×' + c.dupes) : '') + '</div>' +
          '<div class="ty-amber" style="font-size:10.5px;">' + '★'.repeat(c.stars) + ' · ' + esc(famCfg.specName) + '</div>' +
        '</div>' +
      '</div>' +
      '<div style="font-size:11px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:2px 6px;">' +
        '<span class="ty-good" style="white-space:nowrap;">驻店 +' + Math.round(ef.bonus * 100) + '% (对口+' + matchAdd + '%)</span>' +
        '<span class="ty-muted" style="white-space:nowrap;">' + (asg ? esc(asg.label) : '空闲') + '</span>' +
      '</div>' +
      (c.stars < 5
        ? '<button class="ty-btn sm gold" data-ty="train-star" data-k="' + esc(c.key) + '"' + (S.diamonds >= nextStarCost ? '' : ' disabled') + '>★ 特训升' + (c.stars + 1) + '星 (' + nextStarCost + '💎' + (oddDupeDisc < 1 ? '·折' : '') + ')</button>'
        : '<span class="ty-tag" style="text-align:center;color:#d97706;">🌟 最高 5★ 王牌主理人</span>') +
    '</div>';
  }

  // 名册次级页面（独立子页：返回只回到事务所抽屉，不切回主页面）
  function htmlRosterPage() {
    var cards = getOwnedCards();
    var h = '<div class="ty-sec-title"><span>📖 已签约看板娘名册 (' + cards.length + '人)</span>' +
      '<button class="ty-btn sm tonal" data-ty="m-close">‹ 返回事务所</button></div>' +
      '<div class="ty-muted">全名册按稀有度排序；重复卡自动突破，特训升星永久提升驻店营收。</div>';
    if (!cards.length) {
      h += '<div class="ty-card ty-muted" style="text-align:center;padding:22px;">还没有已收集的角色卡</div>';
    } else {
      h += '<div class="ty-relic-grid">' + cards.map(rosterCardHtml).join('') + '</div>';
    }
    h += '<button class="ty-btn tonal" style="width:100%;min-height:44px;" data-ty="m-close">‹ 返回事务所</button>';
    return h;
  }

  // 6) 商会委托室（支持 shop_lv 指定旗舰店 & count_lv 全街达标家数 & goldSec 动态平衡赏金，杜绝跳关刷钱！）
  function questProg(q) {
    if (q.type === 'shops') return D.SHOPS.filter(function (s) { return S.shops[s.id].owned; }).length;
    if (q.type === 'assigned') {
      var cnt = 0;
      D.SHOPS.forEach(function (s) { cnt += S.shops[s.id].staffIds.filter(Boolean).length; });
      return cnt;
    }
    if (q.type === 'max_lv') {
      var ml = 0;
      D.SHOPS.forEach(function (s) { if (S.shops[s.id].owned && S.shops[s.id].level > ml) ml = S.shops[s.id].level; });
      return ml;
    }
    if (q.type === 'shop_lv') {
      var stS = q.shopId && S.shops[q.shopId];
      return (stS && stS.owned) ? (stS.level || 0) : 0;
    }
    if (q.type === 'count_lv') {
      var tl = q.targetLv || 1, hitC = 0;
      D.SHOPS.forEach(function (s) { if (S.shops[s.id].owned && S.shops[s.id].level >= tl) hitC++; });
      return hitC;
    }
    if (q.type === 'exp_done') return S.expDoneCount || 0;
    if (q.type === 'fest_win') return S.festWinCount || 0;
    if (q.type === 'sec_lv') return S.secLv || 1;
    if (q.type === 'citadel_done') return getCitadelStats().done ? 1 : 0;
    if (q.type === 'dist_ul') return (q.distId && S.unlockedDist && S.unlockedDist[q.distId]) ? 1 : 0;
    if (q.type === 'wonder_lv') return (q.distId && S.wonders) ? (S.wonders[q.distId] || 0) : 0;
    if (q.type === 'relic_max') return D.RELICS.filter(function (r) { return (S.relics[r.id] || 0) >= relicMaxLv(); }).length;
    return 0;
  }
  function questGold(q, baseGps) {
    if (!q) return 0;
    var base = q.gold || 0;
    if (q.goldSec > 0) {
      var dyn = Math.round(Math.max(10, baseGps == null ? getBaseGps() : baseGps) * q.goldSec);
      return Math.max(base, dyn);
    }
    return base;
  }

  function creditQuest(q, gold) {
    var before = {
      gold: S.gold, vouchers: S.vouchers, intelCards: S.intelCards, relicBoxes: S.relicBoxes,
      fever: S.fever, feverUntil: S.feverUntil, gifts: S.gifts,
      claimedQuests: S.claimedQuests, claimedQuestGold: S.claimedQuestGold
    };
    S.claimedQuests = Object.assign({}, S.claimedQuests);
    S.claimedQuestGold = Object.assign({}, S.claimedQuestGold);
    S.claimedQuests[q.id] = 1;
    S.claimedQuestGold[q.id] = gold;
    S.gold += gold;
    S.vouchers += q.voucher || 0;
    S.intelCards += q.intel || 0;
    S.relicBoxes += q.relicBox || 0;
    if (q.giftId) {
      S.gifts = Object.assign({}, S.gifts);
      S.gifts[q.giftId] = (S.gifts[q.giftId] || 0) + 1;
    }
    addFever(q.fever || 25);
    if (save()) return true;
    Object.assign(S, before);
    return false;
  }

  function htmlQuests() {
    // One consistent snapshot for all displayed offers instead of recomputing every shop per quest.
    var baseGps = getBaseGps();
    var h = '<div class="ty-sec-title"><span>📋 星樱商会经营委托</span><span class="ty-tag">送金币/礼券/奇物盒</span></div>';
    for (var i = 0; i < D.QUESTS.length; i++) {
      var q = D.QUESTS[i], cl = !!S.claimedQuests[q.id];
      var pg = questProg(q), rdy = !cl && pg >= q.need;
      var qg = cl ? S.claimedQuestGold[q.id] : questGold(q, baseGps);
      var rewardText = cl
        ? (typeof qg === 'number' ? '已入账 +' + fmt(qg) + '金' : '奖励已入账')
        : '奖励：+' + fmt(qg) + '金' +
          (q.voucher ? ' · 🎟️礼券×' + q.voucher : '') +
          (q.intel ? ' · 🕵️尽调卡×' + q.intel : '') +
          (q.relicBox ? ' · 🏺奇物盲盒×' + q.relicBox : '') +
          (q.giftId ? ' · 🎁伴手礼×1' : '');
      h += '<div class="ty-card" style="' + (rdy ? 'border-color:#34d399;background:linear-gradient(180deg,#fff,#ecfdf5);' : cl ? 'opacity:0.6;' : '') + '">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;"><b>' + (cl ? '✅ ' : '📌 ') + esc(q.title) + '</b><span class="ty-tag">' + Math.min(pg, q.need) + '/' + q.need + '</span></div>' +
        '<div class="ty-muted">' + esc(q.desc) + '</div>' +
        '<div class="ty-amber" style="font-size:11.5px;">' + rewardText + '</div>' +
        '<button class="ty-btn sm ' + (rdy ? 'green' : 'tonal') + (rdy && q.id === 'q1' && !S.ftueDone ? ' ty-guide-pulse' : '') + '" data-ty="claim-q" data-id="' + q.id + '"' + (rdy ? '' : ' disabled') + '>' +
          (cl ? '已领取' : rdy ? '🎁 领取商会赏金' : '进行中') + '</button></div>';
    }
    return h;
  }

  // ==================== 模态框（指派店员 / 赠礼 / 换秘书 / 突发事件 / 开卡展示） ====================
  // 页面栈（需求 ⑩）：根 = 父抽屉 activeDrawer（shops/lottery/invest/exp/agency/quests/shop:ID/sec）
  //                  子页 = subStack（fest/assign/gift/reveal/cook/picksec/expev/ev/roster/gacha/ledger）
  // 点任何选项都只在次级页面内继续操作：子页返回只退一层并回到上一层页面，
  // 保留上下文与滚动位置；只有把栈退空（父抽屉自己的 ✕ / 点遮罩 / 返回键）才回商业街主页面。
  var subStack = [], rootScroll = 0, restoreRoot = false, pageAnimKey = '';
  var pagePrevDepth = 0;            // 上一次画页时的栈深（决定这次是进页 / 出页 / 淡入淡出）
  var ghostEl = null, ghostT = 0;   // 出页残影：只动 transform / opacity，播完自行摘掉
  var subCtx = {};
  var ROSTER_PREVIEW = 6;

  function reducedMotion() {
    try { return !!(w.matchMedia && w.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  }
  function killGhost() {
    if (ghostT) { clearTimeout(ghostT); ghostT = 0; }
    if (ghostEl && ghostEl.parentNode) ghostEl.parentNode.removeChild(ghostEl);
    ghostEl = null;
  }
  // 出页残影：把旧页内容原样克隆到 #tycoonLayer 末尾（z-index 高于抽屉遮罩、pointer-events: none），
  // 旧页向右推出 / 淡出的同时新页已经在位 —— 不靠延迟换内容，状态与 DOM 始终同步。
  function spawnGhost(box, cls) {
    killGhost();
    if (!layer || !box || reducedMotion()) return;
    var r = box.getBoundingClientRect();
    if (!r || !r.width || !r.height) return;
    var g = doc.createElement('div');
    g.className = 'ty-modal ty-page-ghost ' + cls;
    g.setAttribute('aria-hidden', 'true');
    g.style.left = r.left + 'px';
    g.style.top = r.top + 'px';
    g.style.width = r.width + 'px';
    g.style.height = r.height + 'px';
    g.innerHTML = box.innerHTML;
    // 克隆体里的 id 一律摘掉：残影只活 180–200ms，不能让 getElementById 命中到残影上
    var dup = g.querySelectorAll('[id]');
    for (var d = 0; d < dup.length; d++) dup[d].removeAttribute('id');
    // canvas 位图不走 innerHTML 序列化，补画一次，避免残影里 K 线画布闪白
    try {
      var src = box.querySelectorAll('canvas'), dst = g.querySelectorAll('canvas');
      for (var i = 0; i < src.length && i < dst.length; i++) {
        var c2 = dst[i].getContext('2d');
        if (c2) c2.drawImage(src[i], 0, 0);
      }
    } catch (e) {}
    layer.appendChild(g);
    g.scrollTop = box.scrollTop || 0;   // 必须先入树再设滚动位置（离树元素 scrollHeight 为 0）
    ghostEl = g;
    ghostT = setTimeout(killGhost, 260);
  }

  function curKind() { return subStack.length ? subStack[subStack.length - 1].kind : null; }

  // 只负责把 html 画进 #tyModalBox（不压栈），并按层级变化重放衔接动效（只动 transform / opacity）
  var tyExtSync = false;
  function detachTycoonModal() {
    var mask = doc.getElementById('tyModalMask');
    var prev = tyExtSync; tyExtSync = true;
    try { if (w.LayerStack) w.LayerStack.detachExternal('tycoon-modal'); } catch (eDt) {} finally { tyExtSync = prev; }
    if (mask) { try { mask.style.zIndex = ''; } catch (eZm) {} }
  }
  // 返回键在弹层内的统一顺序：抽卡演出 → 爆光遮罩 → 弹层栈。
  // LayerStack 的外部条目 onBack 与 BackDispatcher 的 handleBack 必须共用这一顺序；
  // 否则 LayerStack（优先级 10000）会直接 hideModal()，跳过正在播放的抽卡演出，
  // 把演出结束后本应展示的揭晓页随抽卡台一起关掉，返回键层级整体错位一层。
  function backModalLayer() {
    var ceremony = doc.getElementById('tyGachaStage');
    if (ceremony) { ceremony.click(); return true; }
    var bMask = doc.getElementById('tyBurstMask');
    if (bMask && bMask.parentNode) { bMask.parentNode.removeChild(bMask); return true; }
    if (modalOpen) { hideModal(); return true; }
    return false;
  }
  function syncTycoonModalExt() {
    var mask = doc.getElementById('tyModalMask');
    if (!w.LayerStack || !mask) return;
    if (!opened || !modalOpen || mask.hidden) { detachTycoonModal(); return; }
    if (w.LayerStack.hasExternal && w.LayerStack.hasExternal('tycoon-modal')) return;
    var prev = tyExtSync; tyExtSync = true;
    try {
      w.LayerStack.attachExternal('tycoon-modal', mask, {
        kind: 'modal', selfMask: false,
        onBack: function () {
          if (!modalOpen || !mask || mask.hidden) { detachTycoonModal(); return true; }
          backModalLayer();
          return true;
        },
        onClosed: function () {}
      });
    } catch (eAt) {} finally { tyExtSync = prev; }
  }
  function detachTycoonBatch(el) {
    var prev = tyExtSync; tyExtSync = true;
    try { if (w.LayerStack) w.LayerStack.detachExternal('tycoon-batch'); } catch (eDb) {} finally { tyExtSync = prev; }
    if (el) { try { el.style.zIndex = ''; } catch (eZb) {} }
  }
  function syncTycoonBatchExt(el) {
    if (!w.LayerStack || !el || !doc.getElementById('tyBatchMask')) { detachTycoonBatch(el); return; }
    if (w.LayerStack.hasExternal && w.LayerStack.hasExternal('tycoon-batch')) return;
    try { el.style.zIndex = ''; } catch (eZ0) {}
    var prev = tyExtSync; tyExtSync = true;
    try {
      w.LayerStack.attachExternal('tycoon-batch', el, {
        kind: 'modal', selfMask: false,
        onBack: function () { cancelBatch(); return true; },
        onClosed: function () {}
      });
    } catch (eAb) {} finally { tyExtSync = prev; }
  }
  if (w.LayerStack && typeof w.LayerStack.onChange === 'function' && typeof w.LayerStack.hasExternal === 'function') {
    w.LayerStack.onChange(function () {
      if (tyExtSync) return;
      var prev = tyExtSync; tyExtSync = true;
      try {
        var mask = doc.getElementById('tyModalMask');
        if (mask && modalOpen && !mask.hidden && !w.LayerStack.hasExternal('tycoon-modal')) closeAllPages();
        var bm = doc.getElementById('tyBatchMask');
        if (bm && !w.LayerStack.hasExternal('tycoon-batch')) cancelBatch();
      } catch (eSy) {} finally { tyExtSync = prev; }
    });
  }
  function paintPage(html, kind, top) {
    var mask = doc.getElementById('tyModalMask'), box = doc.getElementById('tyModalBox');
    if (!mask || !box) return;
    var wasHidden = !!mask.hidden;
    var depth = subStack.length;
    var key = (kind || '') + '@' + (activeDrawer || '') + '#' + depth;
    if (wasHidden) {
      // 主街 → 子页（侧栏的祭典 / 突发 / 抽卡台、离线账本）：新页从右侧推入；
      // 主街 → 根抽屉：保持底部滑出（tyModalPop）。
      killGhost();
      box.className = kind ? ('ty-modal ' + (kind === 'gacha' ? 'ty-page-in-gacha' : 'ty-page-in-r')) : 'ty-modal';
      pageAnimKey = key;
    } else if (key !== pageAnimKey) {
      // 方向感（180–220ms，只动 transform / opacity）：
      //   根 → 子页    新页从右侧推入
      //   子页 → 根    旧页残影向右推出，新页原地不动（ty-page-still，不重播弹出）
      //   子页 ↔ 子页  旧页残影淡出 + 新页淡入
      //   父抽屉重画   保持原来的上移 10px
      var cls = 'ty-page-root';
      if (depth > 0 && pagePrevDepth > 0) { cls = 'ty-page-in-fade'; spawnGhost(box, 'ty-out-fade'); }
      else if (depth > 0) { cls = (kind === 'gacha' ? 'ty-page-in-gacha' : 'ty-page-in-r'); killGhost(); }
      else if (pagePrevDepth > 0) { cls = 'ty-page-still'; spawnGhost(box, 'ty-out-r'); }
      else killGhost();
      box.className = 'ty-modal';
      void box.offsetWidth;
      box.className = 'ty-modal ' + cls;
      pageAnimKey = key;
    }
    pagePrevDepth = depth;
    box.innerHTML = html;
    mask.hidden = false;
    modalOpen = true;
    syncTycoonModalExt();
    box.scrollTop = top;
    if (w.requestAnimationFrame) {
      w.requestAnimationFrame(function () {
        var b2 = doc.getElementById('tyModalBox');
        if (b2) b2.scrollTop = top;
      });
    }
  }

  // 打开一层：kind 为空 = 重画根抽屉；kind 为真 = 压一层子页（同一子页重复打开只重画，不叠页）
  function showModal(html, kind, keepScroll) {
    var box = doc.getElementById('tyModalBox');
    if (!box) return;
    var cur = box.scrollTop || 0;
    if (kind) {
      if (curKind() === kind) { paintPage(html, kind, cur); return; }
      if (!subStack.length) rootScroll = cur;   // 根抽屉 → 子页：记住根抽屉滚动位置
      subStack.push({ kind: kind, scroll: keepScroll ? cur : 0 });
      paintPage(html, kind, subStack[subStack.length - 1].scroll);
      return;
    }
    paintPage(html, null, restoreRoot ? rootScroll : cur);
    restoreRoot = false;
  }
  var cookGame = null;
  var alchDraft = [];
  var shrineState = null;
  var auctionState = null;

  // ==================== 四大商业街「传世伟大建筑」兴建与升阶弹窗 ====================
  function openWonderModal(distId) {
    var wd = D.WONDERS && D.WONDERS[distId];
    var dist = D.DISTRICTS.filter(function (d) { return d.id === distId; })[0];
    if (!wd || !dist) return;
    var ul = !!S.unlockedDist[distId];
    var lv = (S.wonders && S.wonders[distId]) || 0;
    var maxLv = wd.costs.length;
    var ownedInDist = D.SHOPS.filter(function (sh) { return sh.district === distId && S.shops[sh.id] && S.shops[sh.id].owned; }).length;
    var curPct = lv > 0 ? Math.round((wd.bonuses[Math.min(lv, maxLv) - 1] || 0) * 100) : 0;
    var nextCost = lv < maxLv ? wd.costs[lv] : 0;
    var nextPct = lv < maxLv ? Math.round((wd.bonuses[lv] || 0) * 100) : curPct;
    var meetShops = ownedInDist >= wd.reqShops;
    var canBuild = ul && lv < maxLv && meetShops && S.gold >= nextCost;

    var tiersHtml = '';
    for (var ti = 0; ti < maxLv; ti++) {
      var done = lv >= (ti + 1);
      var pctT = Math.round(wd.bonuses[ti] * 100);
      tiersHtml += '<div style="flex:1;padding:6px 4px;border-radius:10px;text-align:center;border:1.5px solid ' + (done ? '#f59e0b' : '#e5e7eb') + ';background:' + (done ? '#fef3c7' : '#f9fafb') + ';">' +
        '<div style="font-size:10px;font-weight:900;color:' + (done ? '#b45309' : '#6b7280') + ';">Lv.' + (ti + 1) + '</div>' +
        '<div style="font-size:11.5px;font-weight:900;color:' + (done ? '#d97706' : '#374151') + ';">+' + pctT + '%</div>' +
      '</div>';
    }

    var h = '<div class="ty-sec-title"><span>👑 ' + esc(dist.name) + ' · 传世伟大建筑</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' +
      '<div class="ty-lm-hero" style="background:linear-gradient(135deg,#2e1065,#831843,#78350f);border-color:#fde047;flex-direction:column;text-align:center;padding:14px 12px;">' +
        '<span aria-hidden="true" class="ty-landmark large ty-landmark-' + wd.tile + '"></span>' +
        '<b style="font-size:17px;color:#fef08a;margin-top:4px;">' + wd.icon + ' ' + esc(wd.name) + (lv > 0 ? (' · Lv.' + lv + '/' + maxLv) : '（待兴建）') + '</b>' +
        '<div style="font-size:11.5px;color:#fde68a;line-height:1.5;margin-top:3px;">' + esc(wd.desc) + '</div>' +
      '</div>' +
      '<div class="ty-subbox amber" style="text-align:center;font-weight:800;">' +
        (lv > 0
          ? ('✨ 当前生效：【' + esc(dist.name) + '】全部 7 家商铺营收永久 <b style="color:#d97706;font-size:15px;">+' + curPct + '%</b>')
          : ('🏗️ 兴建后立刻为【' + esc(dist.name) + '】全部 7 家商铺提供 <b style="color:#d97706;">+' + Math.round((wd.bonuses[0] || 0) * 100) + '%</b> 营收加成，满阶高达 <b>+' + Math.round((wd.bonuses[maxLv - 1] || 0) * 100) + '%</b>！')) +
      '</div>' +
      '<div style="display:flex;gap:5px;">' + tiersHtml + '</div>' +
      (!ul
        ? '<button class="ty-btn tonal" disabled>🔒 请先解锁【' + esc(dist.name) + '】</button>'
        : !meetShops
          ? '<button class="ty-btn tonal" disabled>🏪 需在本街开业满 ' + wd.reqShops + ' 家商铺（当前 ' + ownedInDist + '/' + wd.reqShops + '）</button>'
          : lv >= maxLv
            ? '<button class="ty-btn gold" disabled>👑 已达传世巅峰满阶（本街 +' + curPct + '%）</button>'
            : '<button class="ty-btn pink" style="min-height:46px;font-size:14px;" data-ty="build-wonder" data-id="' + distId + '"' + (canBuild ? '' : ' disabled') + '>' +
                (lv === 0 ? '🏗️ 兴建传世奇观' : ('✨ 扩建升阶 Lv.' + lv + ' → Lv.' + (lv + 1) + ' (+' + nextPct + '%)')) +
                ' · ' + fmt(nextCost) + ' 金</button>');
    showModal(h, 'wonder_' + distId);
  }

  // ==================== 第六街区「星钻秘境」唯一星钻圣塔 + 周边 6 处加成配饰 + 星钻换金 ====================
  function todayKeyLocal() {
    var dt = new Date();
    return dt.getFullYear() + '-' + (dt.getMonth() + 1) + '-' + dt.getDate();
  }
  function getDiaGoldQuota() {
    var cfg = D.DIA_GOLD_EXCHANGE || { dailyDiaCap: 600, tiers: [] };
    var dk = todayKeyLocal();
    if (!S.diaGoldEx || S.diaGoldEx.day !== dk) S.diaGoldEx = { day: dk, used: 0 };
    var left = Math.max(0, cfg.dailyDiaCap - (S.diaGoldEx.used || 0));
    return { cap: cfg.dailyDiaCap, used: S.diaGoldEx.used || 0, left: left };
  }
  function calcDiaGoldPayout(tier) {
    var baseG = Math.max(10, getBaseGps());
    return Math.max(tier.minGold || 10000, Math.round(baseG * (tier.gpsSec || 720)));
  }
  function citadelUnlockStatus() {
    var cfg = D.CITADEL_CFG || { reqTowerLv: 50, reqWonderLv: 5, reqHardNightClear: true };
    var tSt = S.shops && S.shops.s_tower;
    var towerLv = (tSt && tSt.owned) ? (tSt.level || 0) : 0;
    var wIds = ['sakura', 'akiba', 'harajuku', 'skyline'];
    var maxWonders = 0, wDetail = [];
    for (var i = 0; i < wIds.length; i++) {
      var id = wIds[i];
      var lv = (S.wonders && S.wonders[id]) || 0;
      if (lv >= cfg.reqWonderLv) maxWonders++;
      wDetail.push({ id: id, name: (D.WONDERS && D.WONDERS[id] ? D.WONDERS[id].name : id), lv: lv, max: cfg.reqWonderLv });
    }
    var hardClears = (S.play && S.play.dive && S.play.dive.hardClears) ? Math.floor(S.play.dive.hardClears) : 0;
    var hardCleared = hardClears >= 1;
    return {
      towerLv: towerLv,
      reqTowerLv: cfg.reqTowerLv,
      maxWonders: maxWonders,
      reqWonderLv: cfg.reqWonderLv,
      wDetail: wDetail,
      hardCleared: hardCleared,
      hardClears: hardClears,
      ready: towerLv >= cfg.reqTowerLv && maxWonders >= 4 && (!cfg.reqHardNightClear || hardCleared)
    };
  }
  function getCitadelStats() {
    var cfg = D.CITADEL_CFG;
    var b = cfg.building;
    var cs = S.citadel || { invested: 0, vault: 0, totalHarvested: 0, ornaments: {} };
    var invested = Math.max(0, Math.min(b.totalCost, cs.invested || 0));
    var pct = invested / b.totalCost;
    var done = !!S.unlockedDist.citadel && invested >= b.totalCost;
    var stageIdx = 0;
    for (var si = 0; si < b.stages.length; si++) {
      if (invested >= b.stages[si].need) stageIdx = si + 1;
    }
    var nextStage = b.stages[Math.min(stageIdx, b.stages.length - 1)];
    var rateBonus = 0, capBonus = 0, critChance = 0, offBonus = 0, ornLvSum = 0;
    for (var oi = 0; oi < cfg.ornaments.length; oi++) {
      var o = cfg.ornaments[oi];
      var lv = (cs.ornaments && cs.ornaments[o.id]) || 0;
      ornLvSum += lv;
      if (lv > 0) {
        var val = o.vals[Math.min(lv, o.vals.length) - 1] || 0;
        if (o.effect === 'rate') rateBonus += val;
        else if (o.effect === 'cap') capBonus += val;
        else if (o.effect === 'crit') critChance += val;
        else if (o.effect === 'offline') offBonus += val;
      }
    }
    var diaPerHour = b.baseDiaPerHour * (1 + rateBonus);
    var vaultCap = b.baseVaultCap + capBonus;
    var offlineEff = Math.min(1, b.baseOfflineEff + offBonus);
    var vault = Math.max(0, Math.min(vaultCap, cs.vault || 0));
    return {
      invested: invested, totalCost: b.totalCost, remain: Math.max(0, b.totalCost - invested),
      pct: pct, done: done, stageIdx: stageIdx, nextStage: nextStage,
      rateBonus: rateBonus, diaPerHour: diaPerHour, vaultCap: vaultCap,
      critChance: critChance, offlineEff: offlineEff,
      vault: vault, vaultWhole: Math.floor(vault), vaultFrac: vault - Math.floor(vault),
      ornLvSum: ornLvSum, totalHarvested: cs.totalHarvested || 0
    };
  }
  function stepCitadelVault(dtSec, isOffline) {
    if (!S.unlockedDist || !S.unlockedDist.citadel || dtSec <= 0) return { gainedWhole: 0, critCount: 0 };
    var st = getCitadelStats();
    if (!st.done || S.citadel.vault >= st.vaultCap) return { gainedWhole: 0, critCount: 0 };
    var prevWhole = Math.floor(S.citadel.vault || 0);
    var eff = isOffline ? st.offlineEff : 1;
    var add = (st.diaPerHour / 3600) * dtSec * eff;
    var nextV = Math.min(st.vaultCap, (S.citadel.vault || 0) + add);
    var newWhole = Math.floor(nextV);
    var procCnt = Math.max(0, newWhole - prevWhole);
    var critBonus = 0;
    if (procCnt > 0 && st.critChance > 0) {
      for (var ci = 0; ci < procCnt; ci++) {
        if (Math.random() < st.critChance) critBonus++;
      }
      if (critBonus > 0) nextV = Math.min(st.vaultCap, nextV + critBonus);
    }
    S.citadel.vault = nextV;
    return { gainedWhole: Math.max(0, Math.floor(nextV) - prevWhole), critCount: critBonus };
  }
  function ornEffectLabel(o, lv) {
    if (lv <= 0) return '未置办';
    var v = o.vals[Math.min(lv, o.vals.length) - 1] || 0;
    if (o.effect === 'rate') return '产钻速率 +' + Math.round(v * 100) + '%';
    if (o.effect === 'cap') return '储钻池上限 +' + v + ' 💎';
    if (o.effect === 'crit') return '双倍晶暴概率 +' + Math.round(v * 100) + '%';
    if (o.effect === 'offline') return '离线产钻效率 +' + Math.round(v * 100) + '%';
    return '';
  }
  function htmlCitadelHub() {
    var cfg = D.CITADEL_CFG, b = cfg.building;
    var ul = !!S.unlockedDist.citadel;
    var req = citadelUnlockStatus();
    var st = getCitadelStats();
    var h = '<div class="ty-sec-title"><span>💎 星钻秘境</span>' +
      '<button class="ty-btn sm cyan" data-ty="open-dia-gold">🪙 星钻换金 ›</button></div>';

    if (!ul) {
      h += '<div class="ty-card" style="background:linear-gradient(145deg,#0f172a,#1e1b4b);color:#e2e8f0;border:2px solid #38bdf8;gap:10px;">' +
        '<div style="display:flex;align-items:center;gap:12px;">' +
          '<img src="' + esc(b.img) + '" style="width:74px;height:74px;object-fit:contain;filter:drop-shadow(0 0 14px rgba(56,189,248,0.55));" alt="">' +
          '<div style="flex:1;min-width:0;">' +
            '<b style="font-size:15.5px;color:#7dd3fc;">🔒 第六街区 · 星钻秘境尚未开启</b>' +
            '<div style="font-size:11.5px;color:#cbd5e1;margin-top:3px;line-height:1.45;">建造中央「星核星钻圣塔」精炼 💎 星钻，并可置办周边 6 处晶脉配饰提升产率。</div>' +
          '</div>' +
        '</div>' +
        '<div class="ty-subbox" style="background:rgba(15,23,42,0.72);border-color:rgba(125,211,252,0.35);color:#e2e8f0;font-size:12px;line-height:1.75;">' +
          '<div>' + (req.towerLv >= req.reqTowerLv ? '✅' : '⏳') + ' 条件①：第四街区末店【白金龙冕商业双子塔】升至 <b>Lv.' + req.reqTowerLv + '</b>（当前 <b style="color:' + (req.towerLv >= req.reqTowerLv ? '#4ade80' : '#fbbf24') + ';">Lv.' + req.towerLv + '/' + req.reqTowerLv + '</b>）</div>' +
          '<div>' + (req.maxWonders >= 4 ? '✅' : '⏳') + ' 条件②：四大商业街全部 4 座伟大建筑均升至满级 <b>Lv.5</b>（当前 <b style="color:' + (req.maxWonders >= 4 ? '#4ade80' : '#fbbf24') + ';">' + req.maxWonders + '/4</b>）</div>' +
          '<div style="display:flex;gap:5px;flex-wrap:wrap;margin:4px 0 6px;">' + req.wDetail.map(function (wd) {
            return '<span class="ty-tag" style="background:' + (wd.lv >= wd.max ? 'rgba(34,197,94,0.22);color:#86efac;border-color:#22c55e;' : 'rgba(148,163,184,0.16);color:#cbd5e1;border-color:#475569;') + '">' +
              esc(wd.name.slice(0, 4)) + ' Lv.' + wd.lv + '/5</span>';
          }).join('') + '</div>' +
          '<div>' + (req.hardCleared ? '✅' : '⏳') + ' 条件③：通关【<b>🔥 困难难度 · 星樱幽巷夜巡</b>】第 12 层首领（当前 <b style="color:' + (req.hardCleared ? '#4ade80' : '#fb7185') + ';">' + (req.hardCleared ? ('已通关 ' + req.hardClears + ' 次') : '未通关') + '</b>）</div>' +
        '</div>' +
        (!req.hardCleared ? '<button class="ty-btn sm pink" style="width:100%;" data-ty="goto-hard-night">🌃 前往五街挑战「🔥 困难夜巡」›</button>' : '') +
        '<button class="ty-btn ' + (req.ready ? 'cyan' : 'tonal') + '" style="width:100%;min-height:44px;" data-ty="unlock-citadel"' + (req.ready ? '' : ' disabled') + '>' +
          (req.ready ? '💎 开启星钻秘境' : '🔒 达成上述条件后开启') +
        '</button>' +
      '</div>';
      return h;
    }

    // 已解锁：核心唯一建筑卡片（5 阶段累进投资建造 → 落成后纯产星钻）
    if (!st.done) {
      var stageGap = Math.max(0, st.nextStage.need - st.invested);
      var inv10 = Math.min(st.remain, Math.max(1000000, Math.floor(S.gold * 0.10)));
      var inv50 = Math.min(st.remain, Math.max(1000000, Math.floor(S.gold * 0.50)));
      var invStage = Math.min(st.remain, stageGap > 0 ? stageGap : st.remain);
      h += '<div class="ty-card" style="background:linear-gradient(145deg,#0f172a,#1e1b4b);color:#f8fafc;border:2px solid #fbbf24;gap:10px;">' +
        '<div style="display:flex;align-items:center;gap:12px;">' +
          '<img src="' + esc(b.img) + '" style="width:82px;height:82px;object-fit:contain;filter:drop-shadow(0 0 14px rgba(251,191,36,0.45));" alt="">' +
          '<div style="flex:1;min-width:0;">' +
            '<b style="font-size:15.5px;color:#fde047;">🔨 ' + esc(b.name) + ' · 累进建造中</b>' +
            '<div style="font-size:11.5px;color:#cbd5e1;margin-top:2px;">第 ' + Math.min(5, st.stageIdx + 1) + '/5 阶段：' + esc(st.nextStage.name) + ' — ' + esc(st.nextStage.desc) + '</div>' +
            '<div style="font-size:12px;color:#7dd3fc;margin-top:4px;font-weight:800;">已累计投入 ' + fmt(st.invested) + ' / ' + fmt(st.totalCost) + ' 金（' + (st.pct * 100).toFixed(1) + '%）</div>' +
          '</div>' +
        '</div>' +
        '<div class="ty-ms-track" style="height:10px;background:rgba(255,255,255,0.14);"><div class="ty-ms-fill" style="transform:scaleX(' + Math.max(0.02, st.pct).toFixed(4) + ');background:linear-gradient(90deg,#fbbf24,#38bdf8);"></div></div>' +
        '<div style="display:grid;grid-template-columns:repeat(5,1fr);gap:4px;">' + b.stages.map(function (sg, idx) {
          var sDone = st.invested >= sg.need;
          var sCur = idx === st.stageIdx;
          return '<div style="text-align:center;padding:4px 2px;border-radius:8px;font-size:10px;background:' + (sDone ? 'rgba(56,189,248,0.24);color:#7dd3fc;border:1px solid #38bdf8;' : sCur ? 'rgba(251,191,36,0.2);color:#fde047;border:1px solid #fbbf24;' : 'rgba(148,163,184,0.12);color:#94a3b8;border:1px solid #334155;') + '">' +
            '<b>' + (sDone ? '✔' : (idx + 1)) + '</b><br>' + fmt(sg.need) + '</div>';
        }).join('') + '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;">' +
          '<button class="ty-btn sm gold" data-ty="citadel-invest" data-mode="10"' + (S.gold >= inv10 && inv10 > 0 ? '' : ' disabled') + '>投入10%<br><small>' + fmt(inv10) + '金</small></button>' +
          '<button class="ty-btn sm pink" data-ty="citadel-invest" data-mode="50"' + (S.gold >= inv50 && inv50 > 0 ? '' : ' disabled') + '>投入50%<br><small>' + fmt(inv50) + '金</small></button>' +
          '<button class="ty-btn sm cyan" data-ty="citadel-invest" data-mode="stage"' + (S.gold >= invStage && invStage > 0 ? '' : ' disabled') + '>补齐本阶<br><small>' + fmt(invStage) + '金</small></button>' +
        '</div>' +
        '<div style="font-size:11px;color:#94a3b8;text-align:center;">落成后产出 💎 星钻 · 基础 ' + b.baseDiaPerHour + ' 💎/小时</div>' +
      '</div>';
    } else {
      var nextMin = st.diaPerHour > 0 ? Math.max(1, Math.ceil(((1 - st.vaultFrac) / st.diaPerHour) * 60)) : 10;
      h += '<div class="ty-card" style="background:linear-gradient(145deg,#082f49,#1e1b4b);color:#f8fafc;border:2px solid #38bdf8;gap:10px;">' +
        '<div style="display:flex;align-items:center;gap:12px;">' +
          '<img src="' + esc(b.img) + '" style="width:84px;height:84px;object-fit:contain;filter:drop-shadow(0 0 18px rgba(56,189,248,0.7));" alt="">' +
          '<div style="flex:1;min-width:0;">' +
            '<b style="font-size:16px;color:#7dd3fc;">💎 ' + esc(b.name) + ' · 运行中</b>' +
            '<div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:5px;">' +
              '<span class="ty-tag" style="background:rgba(56,189,248,0.22);color:#bae6fd;border-color:#38bdf8;">⚡ ' + st.diaPerHour.toFixed(1) + ' 💎/小时</span>' +
              '<span class="ty-tag" style="background:rgba(244,114,182,0.22);color:#fbcfe8;border-color:#f472b6;">🌠 双倍暴击 ' + Math.round(st.critChance * 100) + '%</span>' +
              '<span class="ty-tag" style="background:rgba(251,191,36,0.20);color:#fde68a;border-color:#fbbf24;">🌙 离线 ' + Math.round(st.offlineEff * 100) + '%</span>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="ty-subbox" style="background:rgba(15,23,42,0.72);border-color:rgba(56,189,248,0.45);color:#e0f2fe;">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;margin-bottom:5px;">' +
            '<span>💎 圣塔储钻池（累计已采 ' + st.totalHarvested + ' 💎）</span>' +
            '<b style="color:#7dd3fc;font-size:14px;">' + st.vaultWhole + ' / ' + st.vaultCap + ' 💎</b>' +
          '</div>' +
          '<div class="ty-ms-track" style="height:8px;background:rgba(255,255,255,0.14);"><div class="ty-ms-fill" style="transform:scaleX(' + Math.max(0.02, Math.min(1, st.vault / st.vaultCap)).toFixed(4) + ');background:linear-gradient(90deg,#38bdf8,#a855f7);"></div></div>' +
          '<div style="font-size:11px;color:#94a3b8;margin-top:4px;">' + (st.vaultWhole >= st.vaultCap ? '✨ 储钻池已满，请及时收获以继续精炼！' : ('下一颗星钻精炼进度 ' + Math.floor(st.vaultFrac * 100) + '% · 约 ' + nextMin + ' 分钟后凝结')) + '</div>' +
        '</div>' +
        '<button class="ty-btn cyan" style="width:100%;min-height:44px;font-size:14.5px;" data-ty="citadel-harvest"' + (st.vaultWhole >= 1 ? '' : ' disabled') + '>' +
          (st.vaultWhole >= 1 ? ('💎 一键收获星钻 (+' + st.vaultWhole + ' 💎)') : '⏳ 星钻凝结中（满 1 💎 可收获）') +
        '</button>' +
      '</div>';
    }

    // 周边 6 处加成配饰地形列表
    h += '<div class="ty-sec-title"><span>🏔️ 秘境周边加成配饰地形（6 处）</span><span class="ty-tag">总阶数 ' + st.ornLvSum + '/18</span></div>';
    h += '<div class="ty-relic-grid">' + cfg.ornaments.map(function (o) {
      var lv = (S.citadel && S.citadel.ornaments && S.citadel.ornaments[o.id]) || 0;
      var maxed = lv >= o.costs.length;
      var cost = maxed ? 0 : o.costs[lv];
      var canBuy = !maxed && S.gold >= cost;
      return '<div class="ty-card" style="padding:10px;border-color:' + o.accent + '88;gap:6px;">' +
        '<div style="display:flex;align-items:center;gap:8px;">' +
          '<img src="' + esc(o.img) + '" style="width:46px;height:46px;object-fit:contain;border-radius:10px;background:rgba(15,23,42,0.08);" alt="">' +
          '<div style="flex:1;min-width:0;">' +
            '<b style="font-size:12.5px;">' + o.icon + ' ' + esc(o.name) + '</b>' +
            '<div class="ty-muted" style="font-size:10.5px;">Lv.' + lv + '/3 · ' + esc(ornEffectLabel(o, lv)) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="ty-muted" style="font-size:10.5px;line-height:1.4;">' + esc(o.desc) + (maxed ? '（已达最高阶）' : (' → 下阶：<b>' + esc(ornEffectLabel(o, lv + 1)) + '</b>')) + '</div>' +
        (maxed
          ? '<button class="ty-btn sm tonal" disabled>👑 已满级 Lv.3</button>'
          : '<button class="ty-btn sm ' + (canBuy ? 'gold' : 'tonal') + '" data-ty="buy-orn" data-id="' + o.id + '"' + (canBuy ? '' : ' disabled') + '>' + (lv === 0 ? '置办' : '升级 Lv.' + (lv + 1)) + ' · ' + fmt(cost) + '金</button>') +
      '</div>';
    }).join('') + '</div>';
    return h;
  }
  function openCitadelOrnModal(ornId) {
    var cfg = D.CITADEL_CFG;
    var o = cfg && cfg.ornaments ? cfg.ornaments.filter(function (x) { return x.id === ornId; })[0] : null;
    if (!o) return;
    if (!S.unlockedDist.citadel) { openDrawer('shops'); return; }
    var lv = (S.citadel && S.citadel.ornaments && S.citadel.ornaments[o.id]) || 0;
    var maxed = lv >= o.costs.length;
    var cost = maxed ? 0 : o.costs[lv];
    var canBuy = !maxed && S.gold >= cost;
    showModal(
      '<div class="ty-sec-title"><span>' + o.icon + ' ' + esc(o.name) + '</span><button class="ty-btn sm" data-ty="m-close">✕</button></div>' +
      '<div style="text-align:center;padding:8px 0;">' +
        '<img src="' + esc(o.img) + '" style="width:128px;height:112px;object-fit:contain;filter:drop-shadow(0 6px 14px ' + o.accent + '66);" alt="">' +
        '<div style="font-size:13px;font-weight:800;margin-top:4px;color:' + o.accent + ';">当前等阶：Lv.' + lv + ' / 3 · ' + esc(ornEffectLabel(o, lv)) + '</div>' +
      '</div>' +
      '<p style="margin:0;font-size:12.5px;line-height:1.55;">' + esc(o.desc) + '。</p>' +
      '<div class="ty-subbox mint" style="font-size:12px;line-height:1.6;">' +
        o.vals.map(function (_, idx) {
          var mark = lv >= idx + 1 ? '✅ ' : (lv === idx ? '👉 ' : '○ ');
          return '<div>' + mark + 'Lv.' + (idx + 1) + '：<b>' + esc(ornEffectLabel(o, idx + 1)) + '</b>（耗 ' + fmt(o.costs[idx]) + ' 金）</div>';
        }).join('') +
      '</div>' +
      (maxed
        ? '<button class="ty-btn gold" disabled>👑 该配饰地形已满阶 Lv.3</button>'
        : '<button class="ty-btn ' + (canBuy ? 'cyan' : 'tonal') + '" data-ty="buy-orn" data-id="' + o.id + '" data-modal="1"' + (canBuy ? '' : ' disabled') + '>' + (lv === 0 ? '✨ 置办配饰' : '⬆️ 升至 Lv.' + (lv + 1)) + ' · ' + fmt(cost) + ' 金</button>'),
      'citadel-orn:' + ornId
    );
  }
  function openDiaGoldModal() {
    var cfg = D.DIA_GOLD_EXCHANGE || { dailyDiaCap: 600, tiers: [] };
    var q = getDiaGoldQuota();
    var baseG = Math.max(10, getBaseGps());
    showModal(
      '<div class="ty-sec-title"><span>💎 星钻兑换金币交易所</span><button class="ty-btn sm" data-ty="m-close">✕</button></div>' +
      '<div class="ty-subbox amber" style="font-size:12px;line-height:1.6;">' +
        '<div>持有星钻：<b style="color:#0284c7;font-size:14px;">' + fmt(S.diamonds) + ' 💎</b>　当前全街基准产速：<b>+' + fmt(baseG) + '/秒</b></div>' +
        '<div>今日剩余额度：<b style="color:#d97706;">' + q.left + ' / ' + q.cap + ' 💎</b>（每日重置）</div>' +
      '</div>' +
      '<div style="display:flex;flex-direction:column;gap:8px;">' + cfg.tiers.map(function (t) {
        var payout = calcDiaGoldPayout(t);
        var ok = S.diamonds >= t.dia && q.left >= t.dia;
        return '<div class="ty-card" style="flex-direction:row;align-items:center;gap:10px;padding:10px 12px;border-color:' + (ok ? '#38bdf8' : '#e2e8f0') + ';">' +
          '<div style="font-size:28px;">' + t.icon + '</div>' +
          '<div style="flex:1;min-width:0;">' +
            '<div style="display:flex;align-items:center;gap:6px;"><b style="font-size:13.5px;">' + esc(t.name) + '</b><span class="ty-tag" style="color:#0284c7;">' + esc(t.badge) + '</span></div>' +
            '<div style="font-size:14px;font-weight:900;color:#d97706;margin:2px 0;">🪙 +' + fmt(payout) + ' 金币</div>' +
            '<div class="ty-muted" style="font-size:10.5px;">' + esc(t.desc) + '</div>' +
          '</div>' +
          '<button class="ty-btn sm ' + (ok ? 'cyan' : 'tonal') + '" data-ty="ex-dia-gold" data-id="' + t.id + '"' + (ok ? '' : ' disabled') + '>💎 ' + t.dia + ' 兑换</button>' +
        '</div>';
      }).join('') + '</div>',
      'dia-gold'
    );
  }

  // ==================== 第五街区「星海灯会水街」三大手绘地标交互系统（灯火券节奏 + 推理炼金永久被动 + 10分钟长效护佑） ====================
  function ltRestockStr(now) {
    var lt = S.lanternTickets || 0;
    if (lt >= 4) return '🏮 灯火券 4/4 (已满)';
    var left = Math.max(0, Math.ceil(((S.nextLanternTicketAt || now) - now) / 1000));
    return '🏮 灯火券 ' + lt + '/4 (' + Math.floor(left / 60) + '分' + (left % 60) + '秒+1)';
  }
  function htmlLanternHub() {
    var now = Date.now();
    var lLeft = S.lanternBuffUntil && S.lanternBuffUntil > now ? Math.ceil((S.lanternBuffUntil - now) / 1000) : 0;
    var found = Object.keys(S.alchemyCodex || {}).length;
    var foundPct = (found * 1.2).toFixed(1).replace(/\.0$/, '');
    return '<div class="ty-lm-hero">' +
      '<span aria-hidden="true" class="ty-landmark ty-landmark-shrine"></span>' +
      '<div style="flex:1;min-width:0;">' +
        '<b style="font-size:15px;">🏮 星海灯会水街 · 互动风情街区</b>' +
        '<div style="font-size:11px;color:#fde68a;margin-top:3px;">消耗「灯火券」（每6分钟回1张，上限4）参与祈愿、炼金与珍宝竞拍</div>' +
        '<div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:5px;">' +
          '<span class="ty-tag" style="background:#fef08a;color:#78350f;border-color:#f59e0b;">' + esc(ltRestockStr(now)) + '</span>' +
          (lLeft > 0 ? '<span class="ty-tag" style="background:#fdf2f8;color:#9d174d;border-color:#f472b6;">✨ 10分护佑 +' + Math.round((S.lanternBuffVal || 0.15) * 100) + '% (' + Math.ceil(lLeft / 60) + 'm)</span>' : '') +
          (S.shrineDiscLeft > 0 ? '<span class="ty-tag" style="background:#ecfdf5;color:#065f46;border-color:#34d399;">🏷️ 升级9折×' + S.shrineDiscLeft + '次</span>' : '') +
        '</div>' +
      '</div></div>' +
      '<div class="ty-card" style="flex-direction:row;align-items:center;gap:10px;border-color:#f59e0b;">' +
        '<span aria-hidden="true" class="ty-landmark ty-landmark-shrine"></span>' +
        '<div style="flex:1;min-width:0;"><b>⛩️ 星樱祈愿社 · 10分钟长效灵签</b><div class="ty-muted">消耗 1 灯火券抽三选一灵签：10分钟星运护佑(+12~18%) / 下3次升级9折 / 奇物盲盒！</div></div>' +
        '<button class="ty-btn sm gold" data-ty="lm-open" data-lm="shrine">祈愿 ›</button>' +
      '</div>' +
      '<div class="ty-card" style="flex-direction:row;align-items:center;gap:10px;border-color:#38bdf8;">' +
        '<span aria-hidden="true" class="ty-landmark ty-landmark-alchemy"></span>' +
        '<div style="flex:1;min-width:0;"><b>🧪 星光炼金茶吧 · 推理图鉴 (' + found + '/10 · 永久+' + foundPct + '%)</b><div class="ty-muted">消耗 1 灯火券+材料费投料推理，失败返回原料吻合数线索，解锁永久全街加成！</div></div>' +
        '<button class="ty-btn sm cyan" data-ty="lm-open" data-lm="alchemy">炼制 ›</button>' +
      '</div>' +
      '<div class="ty-card" style="flex-direction:row;align-items:center;gap:10px;border-color:#a855f7;">' +
        '<span aria-hidden="true" class="ty-landmark ty-landmark-pavilion"></span>' +
        '<div style="flex:1;min-width:0;"><b>🏛️ 秘宝拍卖阁 · 竞拍 & 幽巷夜巡</b><div class="ty-muted">限时珍宝与二次元买手博弈竞拍，或直达「🌃 星樱幽巷·夜巡奇谭」赢永久威望光环！</div></div>' +
        '<button class="ty-btn sm pink" data-ty="lm-open" data-lm="pavilion">进阁 ›</button>' +
      '</div>';
  }

  function openLanternShrine() {
    var now = Date.now();
    var cdLeft = Math.max(0, Math.ceil(((S.shrineCdUntil || 0) - now) / 1000));
    var lt = S.lanternTickets || 0;
    if (!shrineState || shrineState.done) {
      var pool = [
        { grade: '🌟 大吉 · 十分星运', icon: '🏮', desc: '全街 10 分钟 +18% 营收 + 刮卡礼券×1', buff: 0.18, sec: 600, voucher: 1, goldMult: 14 },
        { grade: '🏷️ 巧吉 · 匠心折券', icon: '🏷️', desc: '下 3 次商铺升级费用 -10% + 10分钟 +14% 营收', buff: 0.14, sec: 600, discCount: 3, goldMult: 12 },
        { grade: '🏺 秘吉 · 神龛赐福', icon: '🏺', desc: '镇店奇物盲盒×1 + 秘书伴手礼×1 + 10分钟 +12%', buff: 0.12, sec: 600, box: 1, gift: 1, goldMult: 10 }
      ];
      for (var i = pool.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1)), tp = pool[i]; pool[i] = pool[j]; pool[j] = tp;
      }
      shrineState = { cards: pool, picked: -1, done: false };
    }
    var h = '<div class="ty-sec-title"><span>⛩️ 星樱祈愿社 · 10分钟长效灵签</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' +
      '<div class="ty-lm-hero"><span aria-hidden="true" class="ty-landmark ty-landmark-shrine"></span>' +
        '<div><b>' + esc(ltRestockStr(now)) + '</b><div style="font-size:11px;color:#fde68a;margin-top:2px;">' +
        (cdLeft > 0 ? ('社务整理中（剩 ' + cdLeft + ' 秒）') : '消耗 1 张灯火券点亮天灯，抽取灵签护佑') +
      '</div></div></div>' +
      '<div class="ty-shrine-cards">' + shrineState.cards.map(function (c, idx) {
        if (shrineState.picked === idx) {
          return '<div class="ty-omikuji flipped"><i>' + c.icon + '</i><b>' + esc(c.grade) + '</b><span style="font-size:10px;font-weight:700;">' + esc(c.desc) + '</span></div>';
        }
        var dis = cdLeft > 0 || lt <= 0 || shrineState.done;
        return '<button class="ty-omikuji" data-ty="lm-shrine-pick" data-i="' + idx + '"' + (dis ? ' disabled' : '') + '><i>🏮</i><b>祈愿灵签 #' + (idx + 1) + '</b><span style="font-size:10px;opacity:0.8;">' + (cdLeft > 0 ? (cdLeft + 's') : lt > 0 ? '消耗 1 券' : '灯火券不足') + '</span></button>';
      }).join('') + '</div>';
    showModal(h, 'lmshrine');
  }

  function openLanternAlchemy() {
    var now = Date.now();
    var ings = D.LANTERN_INGS || [];
    var recs = D.LANTERN_RECIPES || [];
    var codex = S.alchemyCodex || {};
    var found = Object.keys(codex).length;
    var foundPctA = (found * 1.2).toFixed(1).replace(/\.0$/, '');
    var lt = S.lanternTickets || 0;
    var brewCost = Math.max(80, Math.round(Math.max(8, getBaseGps()) * 12));
    var canBrew = alchDraft.length === 3 && lt > 0 && S.gold >= brewCost;
    var logArr = S.alchLog || [];
    var h = '<div class="ty-sec-title"><span>🧪 星光炼金茶吧 (' + found + '/' + recs.length + ')</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' +
      '<div class="ty-lm-hero"><span aria-hidden="true" class="ty-landmark ty-landmark-alchemy"></span>' +
        '<div><b>' + esc(ltRestockStr(now)) + ' · 永久全街 +' + foundPctA + '%</b>' +
        '<div style="font-size:11px;color:#bae6fd;margin-top:2px;">每次消耗 1 灯火券 + ' + fmt(brewCost) + ' 金币，投料破译 10 款隐藏配方</div></div></div>' +
      '<div class="ty-alch-pot">' + [0, 1, 2].map(function (si) {
        var id = alchDraft[si];
        var obj = id ? ings.filter(function (x) { return x.id === id; })[0] : null;
        return '<button class="ty-alch-slot' + (obj ? ' filled' : '') + '" data-ty="lm-alch-rm" data-i="' + si + '">' +
          (obj ? ('<span>' + obj.icon + '</span><small style="font-size:9px;">' + obj.name + '</small>') : '＋') + '</button>';
      }).join('') + '</div>' +
      '<div class="ty-alch-ings">' + ings.map(function (ig) {
        var chosen = alchDraft.indexOf(ig.id) >= 0;
        return '<button class="ty-btn sm ' + (chosen ? 'cyan' : 'tonal') + '" data-ty="lm-alch-add" data-id="' + ig.id + '"' + (chosen ? ' disabled' : '') + '>' + ig.icon + ' ' + ig.name + '</button>';
      }).join('') + '</div>' +
      '<button class="ty-btn pink" style="min-height:44px;font-size:13.5px;" data-ty="lm-alch-brew"' + (canBrew ? '' : ' disabled') + '>✨ 炼制推理（1灯火券 · ' + fmt(brewCost) + '金 · ' + alchDraft.length + '/3）</button>' +
      (logArr.length ? '<div class="ty-subbox sky" style="font-size:11px;line-height:1.55;"><b>📝 炼金推理手札（近期线索）：</b><br>' + logArr.slice(0, 4).map(esc).join('<br>') + '</div>' : '') +
      '<div class="ty-sec-title" style="font-size:13px;"><span>📖 炼金秘饮永久图鉴（每款永久+1.2%全街，上限+12%）</span><span class="ty-tag">' + found + ' / ' + recs.length + '</span></div>' +
      '<div class="ty-alch-codex">' + recs.map(function (r) {
        var ok = !!codex[r.key];
        return '<div class="ty-codex-item' + (ok ? ' done' : '') + '"><span style="font-size:18px;">' + (ok ? r.icon : '❓') + '</span><div style="min-width:0;"><b style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + (ok ? esc(r.name) : '未破译秘饮') + '</b><span class="ty-muted" style="font-size:9.5px;">' + (ok ? esc(r.desc) : '3种不同原料组合') + '</span></div></div>';
      }).join('') + '</div>';
    showModal(h, 'lmalch');
  }

  function mkAuctionLot() {
    var baseG = Math.max(12, getBaseGps());
    var lots = [
      { kind: 'box', icon: '🏺', name: '灯会典藏·镇店奇物盲盒 ×1', start: Math.max(600, Math.round(baseG * 75)), rivalMax: Math.max(1100, Math.round(baseG * 135)) },
      { kind: 'voucher', icon: '🎟️', name: '金箔刮刮乐豪华礼券 ×2', start: Math.max(520, Math.round(baseG * 65)), rivalMax: Math.max(960, Math.round(baseG * 115)) },
      { kind: 'intel', icon: '🕵️', name: '创投绝密尽调情报卡 ×2', start: Math.max(460, Math.round(baseG * 55)), rivalMax: Math.max(840, Math.round(baseG * 100)) },
      { kind: 'gift', icon: '🎀', name: '祭典限定秘藏伴手礼 ×2', start: Math.max(380, Math.round(baseG * 45)), rivalMax: Math.max(700, Math.round(baseG * 85)) }
    ];
    var pick = lots[Math.floor(Math.random() * lots.length)];
    var rivals = ['🐱 秋叶原土豪喵', '🎀 原宿甜心大小姐'];
    return {
      lot: pick, bid: pick.start, step: Math.max(30, Math.round(pick.start * 0.16)),
      rival: rivals[Math.floor(Math.random() * rivals.length)],
      line: '“本场拍品起拍价 ' + fmt(pick.start) + ' 金！哪位店长率先举牌？”',
      won: false, lost: false
    };
  }
  function openLanternPavilion() {
    if (!auctionState) auctionState = mkAuctionLot();
    var au = auctionState, now = Date.now();
    var aucCd = Math.max(0, Math.ceil(((S.auctionCdUntil || 0) - now) / 1000));
    var buyout = Math.round(au.lot.rivalMax * 1.15);
    var h = '<div class="ty-sec-title"><span>🏛️ 秘宝拍卖阁 · 竞拍与夜巡</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' +
      '<div class="ty-lm-hero" style="background:linear-gradient(135deg,#1e1b4b,#701a4e);border-color:#f472b6;">' +
        '<img src="assets/tycoon/night_alley_bg.jpg" style="width:62px;height:62px;border-radius:14px;object-fit:cover;border:1.5px solid #fde047;" alt="">' +
        '<div style="flex:1;min-width:0;"><b>🌃 星樱幽巷 · 夜巡奇谭</b><div style="font-size:11px;color:#fbcfe8;margin-top:2px;">12 层幽巷探险，赢取徽章、奇物盲盒与商道威望</div></div>' +
        '<button class="ty-btn sm gold" data-ty="lm-enter-play">出发 ›</button>' +
      '</div>' +
      '<div class="ty-card" style="border-color:#a855f7;text-align:center;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;"><b>🔨 现场珍宝竞拍</b><span class="ty-tag">对手：' + esc(au.rival) + '</span></div>' +
        '<div style="font-size:38px;line-height:1.1;">' + au.lot.icon + '</div>' +
        '<b style="font-size:15px;">' + esc(au.lot.name) + '</b>' +
        '<div style="font-family:var(--num);font-size:22px;font-weight:900;color:#b45309;">当前叫价：' + fmt(au.bid) + ' 金</div>' +
        '<div class="ty-subbox amber">' + esc(au.line) + '</div>' +
        (!au.won && !au.lost
          ? '<div style="display:flex;gap:7px;">' +
              '<button class="ty-btn pink" style="flex:1;" data-ty="lm-auc-bid" data-m="raise"' + (S.gold >= au.bid + au.step ? '' : ' disabled') + '>🔨 加价叫牌 (' + fmt(au.bid + au.step) + '金)</button>' +
              '<button class="ty-btn gold" style="flex:1;" data-ty="lm-auc-bid" data-m="buyout"' + (S.gold >= buyout ? '' : ' disabled') + '>⚡ 一口价直拍 (' + fmt(buyout) + '金)</button>' +
            '</div>'
          : (aucCd > 0
              ? '<div style="display:flex;gap:7px;"><button class="ty-btn tonal" style="flex:1;" disabled>⏳ 新拍品筹备 ' + aucCd + 's</button><button class="ty-btn gold" style="flex:1;" data-ty="lm-auc-next" data-fast="1"' + ((S.lanternTickets || 0) > 0 ? '' : ' disabled') + '>🏮 1券立刻换拍</button></div>'
              : '<button class="ty-btn cyan" data-ty="lm-auc-next">🔄 开启下一件珍宝拍品</button>')) +
      '</div>';
    showModal(h, 'lmpav');
  }
  function stopCookRaf() {
    if (cookGame && cookGame.raf) { cancelAnimationFrame(cookGame.raf); cookGame.raf = 0; }
  }
  // 关闭当前页：退一层（有父页就重画父页并恢复它的滚动位置），栈空才真正关掉抽屉回主街
  function hideModal() {
    stopCookRaf();
    cookGame = null;
    if (subStack.length) {
      subStack.pop();
      if (subStack.length) {
        renderSubPage(true);          // 退到上一层子页：恢复它自己记录的滚动位置
      } else {
        restoreRoot = true;
        if (activeDrawer) renderBody();
        else { spawnGhost(doc.getElementById('tyModalBox'), 'ty-out-r'); closeAllPages(); }   // 子页 → 主街：残影向右推出
      }
      return;
    } else {
      spawnGhost(doc.getElementById('tyModalBox'), 'ty-out-r');   // 根抽屉 → 主街：残影向右推出
    }
    closeAllPages();
  }
  // 滚动位置跟随栈：任何时候都记在「当前这一层」上，返回时才能原样恢复
  function onBoxScroll() {
    var box = doc.getElementById('tyModalBox');
    if (!box) return;
    var t = box.scrollTop || 0;
    if (subStack.length) subStack[subStack.length - 1].scroll = t;
    else rootScroll = t;
  }
  function closeAllPages() {
    stopCookRaf();
    cookGame = null;
    subStack.length = 0;
    activeDrawer = null;
    previewDistrict = null;
    rootScroll = 0;
    restoreRoot = false;
    pageAnimKey = '';
    pagePrevDepth = 0;
    var mask = doc.getElementById('tyModalMask'), box = doc.getElementById('tyModalBox');
    if (box) box.className = 'ty-modal';
    if (mask) mask.hidden = true;
    modalOpen = false;
    detachTycoonModal();
  }
  // 子页打开时 renderBody() 重画的是栈顶子页本身（不覆盖子页、不退回主页面）
  function renderSubPage(useRecorded) {
    var k = curKind();
    var h = '';
    if (k === 'roster') h = htmlRosterPage();
    else if (k === 'gacha') h = htmlGachaPage();
    else if (k === 'fest') h = htmlFest();
    else if (k === 'gift') h = htmlGift();
    else if (k === 'picksec') h = htmlPickSec();
    else if (k === 'assign') h = htmlAssign(subCtx.shopId, subCtx.slotIdx);
    else if (k === 'expev') h = htmlExpEv();
    else if (k === 'ev') h = htmlStreetEv();
    if (!h) return false;   // cook / reveal / ledger 由自身 rAF 或一次性内容驱动，保持原 DOM 不动
    var box = doc.getElementById('tyModalBox');
    var top = 0;
    if (subStack.length) {
      top = useRecorded ? subStack[subStack.length - 1].scroll : (box ? (box.scrollTop || 0) : 0);
    }
    paintPage(h, k, top);
    return true;
  }

  // 火候小游戏：压在店铺抽屉之上的一层子页（返回只回到店铺抽屉，不再切回主街）
  function openCookMiniGame(shopDef, prodDef, mode) {
    stopCookRaf();
    cookGame = { shop: shopDef, prod: prodDef, mode: mode, pos: 12, dir: 1, spd: 118, raf: 0, last: 0, locked: false };
    var title = mode === 'buy' ? ('🍳 招牌新品研制 · ' + prodDef.name) : mode === 'recook' ? ('🍳 火候提品挑战 · ' + prodDef.name) : ('🔥 主厨特调表演 · ' + shopDef.name);
    var html =
      '<div class="ty-sec-title"><span>' + esc(title) + '</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' +
      '<p class="ty-muted" style="margin:0;">看准游标滑入中央 <b class="ty-amber">🌟黄金绝味区 (PERFECT)</b> 的瞬间按下定格！品级越高，该招牌菜永久加成越高，并当场吸引街区心愿顾客！</p>' +
      '<div class="ty-cook-stage" id="tyCookStage">' +
        '<div class="ty-cook-pot-row">' +
          '<div class="ty-cook-steam"><i></i><i></i><i></i></div>' +
          '<div class="ty-cook-pot">🍳</div>' +
          '<div class="ty-cook-flames"><i></i><i></i><i></i></div>' +
        '</div>' +
        '<div class="ty-cook-gauge">' +
          '<div class="ty-cook-zone great"></div>' +
          '<div class="ty-cook-zone perf"><span>★PERFECT★</span></div>' +
          '<i class="ty-cook-pin" id="tyCookPin" style="transform:translate3d(12%,0,0)"></i>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;justify-content:space-between;font-size:11px;" class="ty-muted">' +
        '<span>标准 ★ (×1.0)</span><span style="color:#db2777;font-weight:700;">绝赞 ★★ (×1.12)</span><span class="ty-amber">神品 ★★★ (×1.25)</span>' +
      '</div>' +
      '<button class="ty-btn pink" id="tyCookHitBtn" style="min-height:46px;font-size:14px;" data-ty="cook-hit">🔥 把握火候 · 定格出锅！</button>';
    showModal(html, 'cook');
    // 游标逐帧改 transform：只在火候小游戏开着这几百毫秒里提升合成层（元素随页面替换一起销毁，不常驻）
    var pin0 = doc.getElementById('tyCookPin');
    if (pin0) {
      pin0.style.willChange = 'transform';
      var gw0 = (pin0.parentNode && pin0.parentNode.clientWidth) ? pin0.parentNode.clientWidth : 300;
      pin0.style.transform = 'translate3d(' + (gw0 * cookGame.pos / 100).toFixed(1) + 'px,0,0)';
    }
    function step(ts) {
      if (!cookGame || !modalOpen) return;
      var dt = cookGame.last ? Math.min(0.05, (ts - cookGame.last) / 1000) : 0.016;
      cookGame.last = ts;
      cookGame.pos += cookGame.dir * cookGame.spd * dt;
      if (cookGame.pos >= 96) { cookGame.pos = 96; cookGame.dir = -1; }
      else if (cookGame.pos <= 4) { cookGame.pos = 4; cookGame.dir = 1; }
      var pin = doc.getElementById('tyCookPin');
      if (pin) {
        var gw = (pin.parentNode && pin.parentNode.clientWidth) ? pin.parentNode.clientWidth : 300;
        pin.style.transform = 'translate3d(' + (gw * cookGame.pos / 100).toFixed(1) + 'px,0,0)';
      }
      cookGame.raf = requestAnimationFrame(step);
    }
    cookGame.raf = requestAnimationFrame(step);
  }

  function byShopBonus(sh) {
    return function (a, b) {
      return calcCardShopEffect(b, sh).bonus - calcCardShopEffect(a, sh).bonus;
    };
  }

  function fillStaff(shopId) {
    var sh = D.SHOPS.find(function (item) { return item.id === shopId; });
    var shop = S.shops[shopId];
    if (!sh || !shop || !shop.owned) return;
    if (shop.staffIds.every(Boolean)) { toast('本店岗位已满'); return; }
    var idle = getOwnedCards().filter(function (card) { return !findCardAssignment(card.key); });
    if (!idle.length) { toast('暂无空闲看板娘'); return; }
    idle.sort(byShopBonus(sh));
    var added = 0;
    shop.staffIds.forEach(function (key, slot) {
      if (!key && added < idle.length) shop.staffIds[slot] = idle[added++].key;
    });
    playSfx('claim', 1);
    if (stage.triggerShopFx) stage.triggerShopFx(shopId, 'upgrade');
    save(); renderHeader(); renderBody();
    toast('已派遣 ' + added + ' 位看板娘到本店', 1);
  }

  function htmlAssign(shopId, slotIdx) {
    var sh = D.SHOPS.filter(function (s) { return s.id === shopId; })[0];
    var cards = getOwnedCards();
    var curKey = S.shops[shopId].staffIds[slotIdx];

    cards.sort(byShopBonus(sh));

    var h = '<div class="ty-sec-title"><span>👤 派遣看板娘 · ' + esc(sh.name) + '</span><button class="ty-btn sm" data-ty="m-close">✕</button></div>';
    if (curKey) {
      h += '<button class="ty-btn sm pink" data-ty="do-assign" data-sh="' + shopId + '" data-sl="' + slotIdx + '" data-k="">卸下当前岗位看板娘</button>';
    }
    if (!cards.length) {
      h += '<div style="padding:18px;text-align:center;color:#94a3b8;">还没有角色卡！点底部【✨事务所】拆开免费新手卡包即可派遣！</div>';
    } else {
      h += '<div style="display:flex;flex-direction:column;gap:7px;">' + cards.slice(0, 30).map(function (c) {
        var ef = calcCardShopEffect(c, sh);
        var asg = findCardAssignment(c.key);
        var inExp = asg && asg.kind === 'exp';
        return '<div class="ty-card" style="padding:8px;flex-direction:row;align-items:center;justify-content:space-between;">' +
          '<div style="display:flex;gap:8px;align-items:center;min-width:0;">' +
            '<img src="' + esc(TS.pxUrl(c.waifu.pxFile)) + '" style="width:40px;height:40px;image-rendering:pixelated;" alt="">' +
            '<div style="min-width:0;">' +
              '<div style="font-weight:700;font-size:12.5px;"><span class="ty-rar ' + c.rarity + '">' + c.rarity + '</span> ' + esc(c.waifu.skinName) + ' (' + c.stars + '★)</div>' +
              '<div style="font-size:11px;font-weight:800;color:' + (ef.matched ? '#059669' : '#0284c7') + ';">本店营收 +' + Math.round(ef.bonus * 100) + '%' + (ef.matched ? ' ♥业态对口!' : '') + '</div>' +
            '</div>' +
          '</div>' +
          '<button class="ty-btn sm ' + (ef.matched ? 'green' : 'cyan') + '" data-ty="do-assign" data-sh="' + shopId + '" data-sl="' + slotIdx + '" data-k="' + esc(c.key) + '"' + (inExp ? ' disabled' : '') + '>' +
            (inExp ? '远征中' : asg ? '调派来此' : '上岗') + '</button></div>';
      }).join('') + '</div>';
    }
    return h;
  }
  // 需求 ⑩：派遣 / 赠礼都是压在父抽屉之上的一层子页，返回只回到父抽屉（不切回主街）
  function openAssignModal(shopId, slotIdx) {
    subCtx.shopId = shopId;
    subCtx.slotIdx = slotIdx;
    showModal(htmlAssign(shopId, slotIdx), 'assign');
  }

  function htmlGift() {
    var needExp = S.secLv * 60;
    var affPct = Math.min(1, (S.secExp || 0) / Math.max(1, needExp));
    var h = '<div class="ty-sec-title"><span>🎁 秘书看板娘好感赠礼 (Lv.' + S.secLv + ')</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' +
      '<div class="ty-aff-bar"><div class="ty-aff-fill" style="transform:scaleX(' + affPct.toFixed(3) + ');"></div></div>' +
      '<div class="ty-muted">当前好感进度：<b>' + S.secExp + ' / ' + needExp + '</b>（每升1级全街营收永久+6%，Lv.3解锁自动接待街区顾客！）</div>' +
      '<div style="display:flex;flex-direction:column;gap:8px;">' + D.GIFTS.map(function (g) {
        var cnt = (S.gifts && S.gifts[g.id]) || 0;
        return '<div class="ty-card" style="flex-direction:row;align-items:center;justify-content:space-between;padding:10px;">' +
          '<div><b>' + g.icon + ' ' + esc(g.name) + ' (持有 ' + cnt + ')</b><div class="ty-muted">' + esc(g.desc) + '</div></div>' +
          '<button class="ty-btn sm pink" data-ty="give-gift" data-id="' + g.id + '"' + (cnt > 0 ? '' : ' disabled') + '>赠送</button></div>';
      }).join('') + '</div>';
    return h;
  }
  function openGiftModal() {
    showModal(htmlGift(), 'gift');
  }

  function showPackRevealModal(res) {
    if (!res || !res.cards || !res.cards.length) return;
    var bestTier = 0;
    res.cards.forEach(function (m) {
      var t = m.rarity === 'UR' ? 4 : m.rarity === 'SSR' ? 2 : m.rarity === 'SR' ? 1 : 0;
      if (t > bestTier) bestTier = t;
    });

    function paintRevealCards() {
      if (bestTier >= 4) { playChord(4); spawnConfetti(w.innerWidth * 0.5, w.innerHeight * 0.38, 36); }
      else if (bestTier >= 2) { playChord(3); spawnConfetti(w.innerWidth * 0.5, w.innerHeight * 0.38, 24); }
      else { playSfx('reveal', bestTier); if (bestTier >= 1) spawnConfetti(w.innerWidth * 0.5, w.innerHeight * 0.4, 12); }
      if (bestTier >= 2 && !reducedMotion() && w.GamePolish && w.GamePolish.particles) {
        try { w.GamePolish.particles(bestTier >= 4 ? 'petal' : 'star', bestTier >= 4 ? 32 : 16); } catch (e) {}
      }
      var sumBadges = '';
      if (res.ups && res.ups.length) sumBadges += '<span class="ty-tag" style="color:#059669;background:#ecfdf5;border-color:#a7f3d0;">🎉 抽卡升至 Lv.' + res.ups[res.ups.length - 1] + ' (概率UP!)</span> ';
      if (res.sdTotal > 0) sumBadges += '<span class="ty-tag" style="color:#7c3aed;background:#f5f3ff;border-color:#ddd6fe;">✨ 重复折算 +' + res.sdTotal + ' 星辰 & 潜能累计</span>';
      var pksNow = (w.Game && w.Game.packCounts) ? w.Game.packCounts() : { basic: 0, sr: 0, ssr: 0, ur: 0, v: {} };
      var leftPacks = (pksNow.basic || 0) + (pksNow.sr || 0) + (pksNow.ssr || 0) + (pksNow.ur || 0);
      Object.keys(pksNow.v || {}).forEach(function (vk) { leftPacks += (pksNow.v[vk] || 0); });
      var h = '<div class="ty-sec-title"><span>🎉 看板娘签约报到 (×' + res.cards.length + ')</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' +
        (sumBadges ? '<div style="display:flex;gap:6px;flex-wrap:wrap;">' + sumBadges + '</div>' : '') +
        '<div class="ty-relic-grid">' + res.cards.map(function (m, idx) {
          var wf = TS.resolveCardWaifu(m);
          var isNew = res.fresh && res.fresh[idx];
          return '<div class="ty-card ty-gcard r-' + esc(m.rarity) + '" style="animation-delay:' + (idx * 85) + 'ms;">' +
            '<div style="display:flex;gap:4px;align-items:center;"><span class="ty-rar ' + m.rarity + '">' + m.rarity + '</span>' +
            (isNew ? '<span class="ty-tag" style="color:#059669;background:#ecfdf5;">NEW</span>' : '<span class="ty-tag" style="color:#7c3aed;">潜能+</span>') + '</div>' +
            '<img src="' + esc(TS.pxUrl(wf.pxFile)) + '" alt="">' +
            '<b style="font-size:13px;">' + esc(wf.skinName) + '</b>' +
            '<div class="ty-muted" style="font-size:10px;">[' + esc(wf.famTitle) + '] ' + esc(m.name) + '</div></div>';
        }).join('') + '</div>' +
        '<div style="display:flex;gap:8px;">' +
          (leftPacks > 0 ? '<button class="ty-btn gold" style="flex:1;" data-ty="quick-open-all">⚡ 连拆预览 (剩' + leftPacks + '包)</button>' : '') +
          '<button class="ty-btn pink" style="flex:1;" data-ty="m-close">太棒了！安排入驻</button>' +
        '</div>';
      showModal(h, 'reveal');
    }

    if (!layer || reducedMotion()) { paintRevealCards(); return; }
    var oldSt = doc.getElementById('tyGachaStage');
    if (oldSt && oldSt.parentNode) oldSt.parentNode.removeChild(oldSt);
    var stEl = doc.createElement('div');
    stEl.id = 'tyGachaStage';
    stEl.className = 'ty-gacha-stage tier-' + bestTier;
    var hintLabel = bestTier >= 4 ? '🌈 传说 UR 降临预兆！' : bestTier >= 2 ? '🌟 璀璨 SSR 金光爆发！' : bestTier >= 1 ? '💎 稀有 SR 蓝光充能！' : '✨ 正在开启星樱卡包…';
    stEl.innerHTML =
      '<div class="ty-gacha-ring"></div>' +
      '<div class="ty-gacha-pack"><i>🎴</i><b>×' + res.cards.length + ' 张卡</b></div>' +
      '<div style="position:relative;z-index:2;color:#fef08a;font-size:15px;font-weight:900;text-shadow:0 2px 12px rgba(0,0,0,0.65);">' + hintLabel + '</div>' +
      '<div style="position:relative;z-index:2;color:rgba(255,255,255,0.65);font-size:11px;">点击任意处跳过动画</div>';
    layer.appendChild(stEl);
    playSfx(bestTier >= 4 ? 'urIntro' : 'charge', bestTier);

    var done = false;
    function finishCeremony() {
      if (done || !opened || !stEl.parentNode) return;
      done = true;
      if (stEl.parentNode) stEl.parentNode.removeChild(stEl);
      var beam = doc.createElement('div');
      beam.className = 'ty-gacha-beam';
      layer.appendChild(beam);
      setTimeout(function () { if (beam.parentNode) beam.parentNode.removeChild(beam); }, 500);
      paintRevealCards();
    }
    var timer = setTimeout(finishCeremony, bestTier >= 2 ? 680 : 520);
    stEl.addEventListener('click', function (ev) {
      ev.stopPropagation();
      clearTimeout(timer);
      finishCeremony();
    });
  }

  // 换秘书子页（返回回到秘书抽屉）
  function htmlPickSec() {
    var cs = getOwnedCards();
    return '<div class="ty-sec-title"><span>💗 选择商业街首席秘书娘</span><button class="ty-btn sm tonal" data-ty="m-close">‹ 返回</button></div>' +
      '<div class="ty-muted">点选一位看板娘担任首席秘书，全街营收光环立即生效。</div>' +
      '<div class="ty-relic-grid">' + cs.slice(0, 24).map(function (c) {
        return '<button class="ty-card" style="align-items:center;text-align:center;" data-ty="set-sec" data-k="' + esc(c.key) + '">' +
          '<img src="' + esc(TS.pxUrl(c.waifu.pxFile)) + '" style="width:52px;height:52px;image-rendering:pixelated;" alt="">' +
          '<b style="font-size:12px;"><span class="ty-rar ' + c.rarity + '">' + c.rarity + '</span> ' + esc(c.waifu.skinName) + '</b></button>';
      }).join('') + '</div>';
  }

  // 远征奇遇子页
  function htmlExpEv() {
    var p = S._pendingExpEv;
    if (!p) return '';
    var eev = p.ev;
    return '<div class="ty-sec-title"><span>' + esc(eev.icon) + ' 远征奇遇：' + esc(eev.title) + '</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' +
      (p.drops && p.drops.length ? '<div class="ty-subbox mint" style="font-size:11.5px;">🎒 基础战利品已入账：' + esc(p.drops.join(' · ')) + '</div>' : '') +
      '<p style="margin:0;font-size:12.5px;line-height:1.5;">' + esc(eev.desc) + '</p>' +
      '<button class="ty-btn pink" data-ty="do-exp-ev" data-c="a">🌟 ' + esc(eev.a.txt) + '</button>' +
      '<button class="ty-btn cyan" data-ty="do-exp-ev" data-c="b">🍀 ' + esc(eev.b.txt) + '</button>';
  }

  // 街区突发互动子页
  function htmlStreetEv() {
    var ev = S.streetEvent;
    if (!ev) return '';
    var rgps = Math.max(5, getBaseGps());
    var ca = Math.round(rgps * ev.a.costSec);
    return '<div class="ty-sec-title"><span>' + ev.icon + ' ' + esc(ev.title) + '</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' +
      '<p style="margin:0;font-size:13px;line-height:1.5;">' + esc(ev.desc) + '</p>' +
      '<button class="ty-btn pink" data-ty="do-ev" data-c="a"' + (S.gold >= ca ? '' : ' disabled') + '>🌟 ' + esc(ev.a.txt) + (ca ? ' (' + fmt(ca) + '金)' : '') + '</button>' +
      '<button class="ty-btn" data-ty="do-ev" data-c="b">🍀 ' + esc(ev.b.txt) + '</button>';
  }

  // 需求 ⑩：抽卡台改成层内子页（带一键全领 + 一键抽卡 + 连拆10包 + 华丽特效演出）
  function htmlGachaPage() {
    var pks = (w.Game && w.Game.packCounts) ? w.Game.packCounts() : { basic: 0, sr: 0, ssr: 0, ur: 0, v: {} };
    var gst = (w.Game && w.Game.status) ? w.Game.status() : { level: 1, cells: 0, stardust: 0, rates: { R: 87.65, SR: 10.5, SSR: 1.6, UR: 0.25 }, pityLeft: { SR: 10, SSR: 45, UR: 80 }, shop: [] };
    var rws = (w.Game && w.Game.rewardSummary) ? w.Game.rewardSummary() : { totalCount: 0, items: [], timeNextSec: 0 };
    var vKeys = Object.keys(pks.v || {}).filter(function (vk) { return (pks.v[vk] || 0) > 0; });
    var totPacks = (pks.basic || 0) + (pks.sr || 0) + (pks.ssr || 0) + (pks.ur || 0);
    for (var vi = 0; vi < vKeys.length; vi++) totPacks += (pks.v[vKeys[vi]] || 0);
    var h = '<div class="ty-sec-title"><span>🎴 抽卡台</span><button class="ty-btn sm tonal" data-ty="m-close">‹ 返回</button></div>' +
      '<div class="ty-card agency-hero"><div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">' +
      '<b style="font-size:14.5px;">🎴 商业街内置抽卡台</b>' +
      '<span class="ty-tag">Lv.' + gst.level + ' (' + gst.cells + '/10格) · ✨' + gst.stardust + '</span></div>' +
      '<div class="ty-subbox" style="display:flex;flex-direction:column;gap:4px;">' +
      '<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:4px;"><span>📈 当前出率：</span>' +
      '<span>R <b>' + fmtPct(gst.rates.R) + '</b> · <span class="ty-sky">SR ' + fmtPct(gst.rates.SR) + '</span> · <span class="ty-amber">SSR ' + fmtPct(gst.rates.SSR) + '</span> · <span style="color:#db2777;font-weight:800;">UR ' + fmtPct(gst.rates.UR) + '</span></span></div>' +
      '<div style="font-size:11px;color:#6d6285;">🛡️ 保底：SR <b>' + gst.pityLeft.SR + '</b>包 · SSR <b>' + gst.pityLeft.SSR + '</b>包 · UR <b>' + gst.pityLeft.UR + '</b>包内必出</div>' +
      '</div>';
    if (rws.totalCount > 0) {
      h += '<div class="ty-subbox mint" style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;">' +
        '<div style="min-width:0;flex:1;"><b style="font-size:12.5px;">🎁 待领抽卡奖励与免费补给 (' + rws.totalCount + '项)</b></div>' +
        '<button class="ty-btn sm green" data-ty="claim-gacha-all">一键全领</button></div>';
    }
    if (totPacks > 0) {
      h += '<button class="ty-btn pink" style="width:100%;min-height:44px;font-size:14px;" data-ty="quick-open-all">⚡ 连拆预览 · ' + Math.min(10, totPacks) + ' 包！（库存 ' + totPacks + ' 包）</button>';
    }
    h += '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
      ((pks.basic || 0) > 0 ? '<button class="ty-btn cyan" style="flex:1;" data-ty="quick-open" data-t="basic" data-n="1">⚡ 拆基础包 (×' + pks.basic + ')</button>' : '') +
      ((pks.basic || 0) >= 2 ? '<button class="ty-btn gold" style="flex:1;" data-ty="quick-open" data-t="basic" data-n="' + Math.min(10, pks.basic) + '">🔥 连拆' + Math.min(10, pks.basic) + '包!</button>' : '') +
      ((pks.sr || 0) > 0 ? '<button class="ty-btn cyan" style="flex:1;" data-ty="quick-open" data-t="sr" data-n="1">⚡ 拆SR包 (×' + pks.sr + ')</button>' : '') +
      ((pks.ssr || 0) > 0 ? '<button class="ty-btn gold" style="flex:1;" data-ty="quick-open" data-t="ssr" data-n="1">⚡ 拆SSR包 (×' + pks.ssr + ')</button>' : '') +
      ((pks.ur || 0) > 0 ? '<button class="ty-btn pink" style="flex:1;" data-ty="quick-open" data-t="ur" data-n="1">🌈 拆UR传说包! (×' + pks.ur + ')</button>' : '') +
      vKeys.map(function (vk) {
        return '<button class="ty-btn sm cyan" data-ty="quick-open-v" data-v="' + esc(vk) + '">🎯 拆' + esc(vk) + '包(×' + pks.v[vk] + ')</button>';
      }).join('') +
      '</div></div>';
    if (!(pks.basic || pks.sr || pks.ssr || pks.ur || vKeys.length)) {
      h += '<div class="ty-card ty-muted" style="text-align:center;padding:18px;">当前没有待拆的卡包 —— 回事务所用星钻兑换，或去抽卡页领取补给。</div>';
    }
    if (gst.shop && gst.shop.length) {
      h += '<div class="ty-sec-title"><span>✨ 星辰直兑站</span><span class="ty-tag">持有 ' + gst.stardust + ' 星辰</span></div>' +
        '<div class="ty-card"><div style="display:flex;gap:6px;overflow-x:auto;">' + gst.shop.map(function (sit) {
          return '<button class="ty-btn sm' + (gst.stardust >= sit.price ? ' pink' : ' tonal') + '" style="flex:none;" data-ty="buy-stardust" data-id="' + esc(sit.id) + '"' + (gst.stardust >= sit.price ? '' : ' disabled') + '>' +
            esc(sit.name) + ' (' + sit.price + '✨)</button>';
        }).join('') + '</div></div>';
    }
    h += '<button class="ty-btn tonal" style="width:100%;min-height:44px;" data-ty="m-close">‹ 返回上一层</button>';
    return h;
  }

  // 预览不调用抽卡引擎。确认时核对同一批库存，逐包保底、掉率和落账仍由 Game 处理。
  var pendingBatch = null;
  function planBatch() {
    var counts = w.Game.packCounts(), left = 10, plan = [];
    function add(type, vendor, available, name) {
      var take = Math.min(left, Math.max(0, Math.floor(available || 0)));
      if (!take) return;
      plan.push({ type: type, vendor: vendor, count: take, name: name });
      left -= take;
    }
    ['ur', 'ssr', 'sr'].forEach(function (k) { add(k, null, counts[k], k.toUpperCase()); });
    Object.keys(counts.v || {}).forEach(function (v) { add('basic', v, counts.v[v], v + ' 专属'); });
    add('basic', null, counts.basic, '普通');
    return plan;
  }
  function cancelBatch() {
    var mask = doc.getElementById('tyBatchMask');
    if (!mask) { detachTycoonBatch(null); return false; }
    detachTycoonBatch(mask);
    mask.remove();
    pendingBatch = null;
    return true;
  }
  function previewBatch() {
    var plan = planBatch();
    if (!plan.length) { toast('当前没有待拆的卡包'); return; }
    cancelBatch();
    var mask = doc.createElement('div'), count = 0;
    var list = plan.map(function (it) { count += it.count; return esc(it.name) + ' × ' + it.count; });
    mask.id = 'tyBatchMask';
    mask.className = 'ty-modal-mask';
    mask.style.zIndex = '94';
    mask.innerHTML = '<section class="ty-modal" role="dialog" aria-modal="true" aria-label="确认连拆">' +
      '<div class="ty-pack-ask"><b>使用 ' + count + ' 个卡包？</b><p>' + list.join('　') +
      '</p><footer><button type="button" class="ty-btn tonal" data-ty="cancel-batch">取消</button>' +
      '<button type="button" class="ty-btn pink" data-ty="open-batch">确认连拆</button></footer></div></section>';
    pendingBatch = plan;
    layer.appendChild(mask);
    syncTycoonBatchExt(mask);
    mask.querySelector('button').focus({ preventScroll: true });
  }
  function openBatch() {
    var plan = pendingBatch;
    if (!cancelBatch() || !plan) return;
    if (JSON.stringify(plan) !== JSON.stringify(planBatch())) {
      toast('库存已变化，请重新确认。');
      previewBatch();
      return;
    }
    var merged = { cards: [], fresh: [], ups: [], sdTotal: 0 };
    for (var i = 0; i < plan.length; i++) {
      var it = plan[i];
      var result = w.Game.quickOpenPack(it.type, it.vendor, it.count);
      if (!result || !result.cards || !result.cards.length) {
        toast('这次连拆提前停止，请检查模型数据或剩余卡包。');
        break;
      }
      result.cards.forEach(function (c, j) {
        merged.cards.push(c); merged.fresh.push(!!(result.fresh && result.fresh[j]));
      });
      merged.ups = merged.ups.concat(result.ups || []);
      merged.sdTotal += result.sdTotal || 0;
    }
    if (merged.cards.length) {
      renderHeader(); renderBody();
      showPackRevealModal(merged);
    }
  }

  // ==================== 交互事件总控 ====================
  function onLayerClick(e) {
    if (!opened) return;
    if (pendingBatch) {
      if (e.target.id === 'tyBatchMask' || e.target.closest('[data-ty="cancel-batch"]')) cancelBatch();
      else if (e.target.closest('[data-ty="open-batch"]')) openBatch();
      return;
    }
    var drawerBtn = e.target.closest('[data-ty-drawer]');
    if (drawerBtn) {
      var drw = drawerBtn.getAttribute('data-ty-drawer');
      if (drw === 'exp') drawerSub.exp = 'auto';
      openDrawer(drw);
      return;
    }
    if (e.target.id === 'tyModalMask') { hideModal(); return; }

    var b = e.target.closest('[data-ty]');
    if (!b) return;
    var act = b.getAttribute('data-ty');

    if (act === 'subtab') {
      var sd = b.getAttribute('data-d'), sv = b.getAttribute('data-v');
      if (sd && sv) {
        drawerSub[sd] = sv;
        playSfx('nav', 0);
        renderBody();
      }
      return;
    }
    if (act === 'open-shop') {
      var osh = b.getAttribute('data-sh');
      if (osh) {
        focusShop(osh);
        openDrawer('shop:' + osh);
      }
      return;
    }
    if (act === 'ftue-skip') {
      S.ftueDone = true;
      save();
      patchTop();
      toast('已跳过新手引导，随时可自由探索商业街');
      return;
    }
    if (act === 'ftue-go') {
      var stp = b.getAttribute('data-step');
      if (stp === 'open_shop') {
        S.currentDistrict = 'sakura';
        focusShop('s_soy');
        openDrawer('shop:s_soy');
      } else if (stp === 'claim_q1') {
        openDrawer('quests');
      } else if (stp === 'get_card') {
        drawerSub.agency = 'gacha';
        openDrawer('agency');
      } else if (stp === 'assign_staff') {
        var firstOwn = D.SHOPS.filter(function (s) { return S.shops[s.id] && S.shops[s.id].owned; })[0];
        if (firstOwn) { focusShop(firstOwn.id); openDrawer('shop:' + firstOwn.id); }
        else openDrawer('shops');
      } else if (stp === 'open_relic') {
        drawerSub.exp = 'relics';
        openDrawer('exp');
      } else if (stp === 'try_lottery') {
        drawerSub.lottery = 'scratch';
        openDrawer('lottery');
      }
      return;
    }

    if (act === 'goal') {
      var target = b.dataset.target;
      if (target === 'fest') { openFestModal(); return; }
      if (target.startsWith('shop:')) focusShop(target.slice(5));
      openDrawer(target); return;
    }
    if (act === 'rewards') { w.RewardCenter.openGame('tycoon'); return; }
    if (act === 'focus-event' && S.streetEvent) {
      focusEvent(true);
      playSfx('tick', 1);
      return;
    }
    if (act === 'close') { close(); return; }
    if (act === 'm-close') { hideModal(); return; }
    if (act === 'toggle-zoom') {
      var vpz = doc.getElementById('tyWorldViewport');
      if (!fitAllMode) {
        var range = vpz.scrollWidth - vpz.clientWidth;
        nearScrollRatio = range > 0 ? vpz.scrollLeft / range : 0;
      }
      fitAllMode = !fitAllMode;
      vpz.classList.toggle('fit-all', fitAllMode);
      if (!fitAllMode) vpz.scrollLeft = nearScrollRatio * (vpz.scrollWidth - vpz.clientWidth);
      renderHeader();
      return;
    }
    // 需求 ⑩：祭典改成压在当前页面之上的一层子页（原来是 activeDrawer=null 直接切回主街）
    if (act === 'fest-modal') { openFestModal(); return; }
    if (act === 'sec-modal') { openDrawer('sec'); return; }
    // 需求 ⑩：抽卡台改成层内子页（原来是 close() 关掉整层再跳 tab，上下文全丢）
    if (act === 'goto-gacha') { showModal(htmlGachaPage(), 'gacha'); return; }

    if (act === 'open-wonder') {
      openWonderModal(b.getAttribute('data-id') || S.currentDistrict);
      return;
    }
    if (act === 'open-dia-gold') {
      playSfx('tick', 1);
      openDiaGoldModal();
      return;
    }
    if (act === 'ex-dia-gold') {
      var tid = b.getAttribute('data-id');
      var cfgEx = D.DIA_GOLD_EXCHANGE || { dailyDiaCap: 600, tiers: [] };
      var tObj = cfgEx.tiers.filter(function (x) { return x.id === tid; })[0];
      var qEx = getDiaGoldQuota();
      if (!tObj) return;
      if (S.diamonds < tObj.dia) { toast('星钻不足！'); return; }
      if (qEx.left < tObj.dia) { toast('今日换金星钻额度已用尽（每日上限 ' + qEx.cap + '💎），明日刷新！'); return; }
      var gPay = calcDiaGoldPayout(tObj);
      S.diamonds -= tObj.dia;
      S.diaGoldEx.used = (S.diaGoldEx.used || 0) + tObj.dia;
      S.gold += gPay;
      var exPos = btnCenter(b);
      playChord(2);
      flyResource('gold', exPos.x, exPos.y, 10);
      spawnFloatText(exPos.x, exPos.y - 18, '+' + fmt(gPay) + '🪙', 'gold');
      save(); renderHeader(); openDiaGoldModal();
      showRewardBurst({
        badge: tObj.icon,
        title: '💎 星钻换金到账！',
        sub: '消耗 ' + tObj.dia + ' 💎，按全街产速兑得 ' + tObj.badge + ' 等额金流！',
        tier: tObj.dia >= 180 ? 3 : 2,
        items: [{ kind: 'gold', icon: '🪙', val: '+' + fmt(gPay), num: gPay, fmt: 'gold', label: tObj.name }]
      });
      return;
    }
    if (act === 'goto-hard-night') {
      S.currentDistrict = 'lantern';
      closeAllPages();
      renderHeader();
      if (w.TycoonPlay && w.TycoonPlay.open) w.TycoonPlay.open('hard');
      return;
    }
    if (act === 'unlock-citadel') {
      var reqC = citadelUnlockStatus();
      if (S.unlockedDist.citadel) return;
      if (!reqC.ready) { toast('需先将双子塔升至 Lv.' + reqC.reqTowerLv + '、4 座伟大建筑全部满级并通关困难夜巡第 12 层！'); return; }
      if (!unlockDistrict('citadel', 0)) return;
      playChord(3);
      if (stage && stage.triggerShopFx) stage.triggerShopFx('citadel_spire', 'milestone');
      renderHeader(); renderBody();
      showBanner('💎 【星钻秘境】正式开启！', '现可建造「星核星钻圣塔」并前往开拓第七街区【银河幻梦回廊】！', 'prismatic');
      showRewardBurst({
        badge: '💎',
        title: '开启【星钻秘境】！',
        sub: '星核星钻圣塔与周边 6 处配饰已开放，第七街区【银河幻梦回廊】前置已解锁！',
        tier: 3,
        items: [
          { kind: 'dia', icon: '💎', val: '星核圣塔', label: '5阶段累进建造' },
          { kind: 'item', icon: '🏔️', val: '6 处配饰', label: '周边加成地形' },
          { kind: 'item', icon: '🌌', val: '银河回廊', label: '第七街区开放开拓' }
        ]
      });
      return;
    }
    if (act === 'citadel-invest') {
      if (!S.unlockedDist.citadel) return;
      var stI = getCitadelStats();
      if (stI.done) return;
      var modeI = b.getAttribute('data-mode');
      var stageGapI = Math.max(0, stI.nextStage.need - stI.invested);
      var amt = 0;
      if (modeI === '10') amt = Math.min(stI.remain, Math.max(1000000, Math.floor(S.gold * 0.10)));
      else if (modeI === '50') amt = Math.min(stI.remain, Math.max(1000000, Math.floor(S.gold * 0.50)));
      else amt = Math.min(stI.remain, stageGapI > 0 ? stageGapI : stI.remain);
      if (amt <= 0 || S.gold < amt) { toast('金币不足，先去多赚些金币再注资吧！'); return; }
      var prevStage = stI.stageIdx;
      S.gold -= amt;
      S.citadel.invested = Math.min(stI.totalCost, (S.citadel.invested || 0) + amt);
      var afterI = getCitadelStats();
      var invPos = btnCenter(b);
      spawnFloatText(invPos.x, invPos.y - 16, '-' + fmt(amt) + '🪙', 'cost');
      var stageUp = afterI.stageIdx > prevStage;
      if (stage && stage.triggerShopFx) stage.triggerShopFx('citadel_spire', (afterI.done || stageUp) ? 'milestone' : 'upgrade');
      save(); renderHeader(); renderBody();
      if (afterI.done) {
        playChord(3);
        showBanner('💎 星核星钻圣塔落成！', '已开始精炼星钻 · ' + afterI.diaPerHour.toFixed(1) + ' 💎/小时', 'prismatic');
        showRewardBurst({
          badge: '💎',
          title: '🏆 星核星钻圣塔竣工落成！',
          sub: '累计投入 ' + fmt(afterI.totalCost) + ' 金币，圣塔开始精炼 💎 星钻',
          tier: 3,
          items: [
            { kind: 'dia', icon: '⚡', val: afterI.diaPerHour.toFixed(1) + ' 💎/时', label: '纯星钻精炼速率' },
            { kind: 'item', icon: '🏦', val: afterI.vaultCap + ' 💎', label: '储钻池上限' }
          ]
        });
      } else if (stageUp) {
        playChord(2);
        showBanner('🔨 工程突破：阶段 ' + afterI.stageIdx + '/5 达成！', '总建造进度 ' + (afterI.pct * 100).toFixed(1) + '%', 'gold');
        toast('✨ 完成第 ' + afterI.stageIdx + ' 阶段注资！圣塔正在肉眼可见地升起！', 1);
      } else {
        playSfx('claim', 1);
        toast('🔨 成功注资 ' + fmt(amt) + ' 金（总进度 ' + (afterI.pct * 100).toFixed(1) + '%）', 1);
      }
      return;
    }
    if (act === 'citadel-harvest') {
      if (!S.unlockedDist.citadel) return;
      var stH = getCitadelStats();
      if (!stH.done || stH.vaultWhole < 1) { toast('储钻池尚未凝结满 1 💎，请稍候片刻！'); return; }
      var take = stH.vaultWhole;
      S.citadel.vault = Math.max(0, (S.citadel.vault || 0) - take);
      S.citadel.totalHarvested = (S.citadel.totalHarvested || 0) + take;
      S.diamonds += take;
      var hPos2 = btnCenter(b);
      playChord(3);
      flyResource('dia', hPos2.x, hPos2.y, Math.min(12, take + 2));
      if (stage && stage.triggerShopFx) stage.triggerShopFx('citadel_spire', 'open');
      save(); renderHeader(); renderBody();
      showRewardBurst({
        badge: '💎',
        title: '星核星钻圣塔丰收！',
        sub: '秘境星核精炼产出纯净星钻（累计已收获 ' + S.citadel.totalHarvested + ' 💎）',
        tier: take >= 10 ? 3 : 2,
        items: [{ kind: 'dia', icon: '💎', val: '+' + take + ' 💎', num: take, fmt: 'dia', label: '纯净星钻' }]
      });
      return;
    }
    if (act === 'buy-orn') {
      if (!S.unlockedDist.citadel) { toast('请先开启第六街区星钻秘境！'); return; }
      var oid = b.getAttribute('data-id');
      var oDefB = D.CITADEL_CFG.ornaments.filter(function (x) { return x.id === oid; })[0];
      if (!oDefB) return;
      S.citadel.ornaments = S.citadel.ornaments || {};
      var curOLv = S.citadel.ornaments[oid] || 0;
      if (curOLv >= oDefB.costs.length) return;
      var oCost = oDefB.costs[curOLv];
      if (S.gold < oCost) { toast('金币不足！'); return; }
      S.gold -= oCost;
      S.citadel.ornaments[oid] = curOLv + 1;
      if (stage && stage.triggerShopFx) stage.triggerShopFx('orn_' + oid, 'upgrade');
      playChord(2);
      save(); renderHeader();
      if (b.getAttribute('data-modal') === '1') openCitadelOrnModal(oid);
      else renderBody();
      showBanner(oDefB.icon + ' 秘境配饰' + (curOLv === 0 ? '落成！' : ('升至 Lv.' + (curOLv + 1) + '！')), oDefB.name + ' · ' + ornEffectLabel(oDefB, curOLv + 1), 'cyan');
      showRewardBurst({
        badge: oDefB.icon,
        title: (curOLv === 0 ? '✨ 置办配饰地形：' : '⬆️ 强化配饰地形：') + oDefB.name,
        sub: '晶脉能量光束已接通中央「星核星钻圣塔」！',
        tier: 2,
        items: [
          { kind: 'dia', icon: '✨', val: 'Lv.' + (curOLv + 1) + '/3', label: '配饰等阶' },
          { kind: 'fever', icon: '⚡', val: ornEffectLabel(oDefB, curOLv + 1), label: '圣塔专属增益' }
        ]
      });
      return;
    }
    if (act === 'build-wonder') {
      var wDid = b.getAttribute('data-id');
      var wDefB = D.WONDERS && D.WONDERS[wDid];
      if (!wDefB || !S.unlockedDist[wDid]) return;
      S.wonders = S.wonders || { sakura: 0, akiba: 0, harajuku: 0, skyline: 0, cosmos: 0 };
      var curWLv = S.wonders[wDid] || 0;
      if (curWLv >= wDefB.costs.length) return;
      var ownedW = D.SHOPS.filter(function (sh) { return sh.district === wDid && S.shops[sh.id] && S.shops[sh.id].owned; }).length;
      if (ownedW < wDefB.reqShops) { toast('需先在本街开业满 ' + wDefB.reqShops + ' 家商铺！'); return; }
      var wCost = wDefB.costs[curWLv];
      if (S.gold < wCost) { toast('金币不足！'); return; }
      var priorGold = S.gold;
      S.gold -= wCost;
      S.wonders[wDid] = curWLv + 1;
      if (!save()) { S.gold = priorGold; S.wonders[wDid] = curWLv; return; }
      var newWPct = Math.round(wDefB.bonuses[curWLv] * 100);
      var distObjW = D.DISTRICTS.filter(function (d) { return d.id === wDid; })[0];
      if (stage && stage.triggerShopFx) stage.triggerShopFx('wonder_' + wDid, 'milestone');
      playChord(3);
      renderHeader(); openWonderModal(wDid);
      showBanner('👑 传世伟大建筑' + (curWLv === 0 ? '盛大落成！' : ('升阶 Lv.' + (curWLv + 1) + '！')), wDefB.name + ' · 本街营收 +' + newWPct + '%', 'prismatic');
      showRewardBurst({
        badge: wDefB.icon,
        title: (curWLv === 0 ? '👑 奇观落成：' : '✨ 奇观扩建：') + wDefB.name,
        sub: '【' + (distObjW ? distObjW.name : '') + '】全部 7 家商铺营收永久提升至 +' + newWPct + '%！',
        tier: 3,
        items: [
          { kind: 'fever', icon: '👑', val: 'Lv.' + (curWLv + 1) + '/5', label: '传世伟大建筑等阶' },
          { kind: 'gold', icon: '📈', val: '+' + newWPct + '%', label: '本街专属永久加成' }
        ]
      });
      return;
    }

    if (act === 'touch-sec') {
      var nowP = Date.now();
      S.secLineIdx = ((S.secLineIdx || 0) + 1) % 4;
      var secImg = doc.getElementById('tySecPortrait') || doc.querySelector('.ty-hud-ava');
      var sPos = btnCenter(secImg || b);
      // 先同步离线/时间充能
      if ((S.secPatCharges || 0) < 5 && nowP >= (S.nextSecPatAt || 0)) {
        var addP = 1 + Math.floor((nowP - (S.nextSecPatAt || nowP)) / 900000);
        S.secPatCharges = Math.min(5, (S.secPatCharges || 0) + addP);
        S.nextSecPatAt = S.secPatCharges >= 5 ? (nowP + 900000) : ((S.nextSecPatAt || nowP) + addP * 900000);
      }
      if (S.secLv >= 10) {
        spawnHearts(sPos.x, sPos.y - 10, 4);
        spawnFloatText(sPos.x, sPos.y - 24, '💗 好感满级♡', 'heart');
        playSfx('fav', 1);
        save(); renderHeader();
        if (activeDrawer === 'sec') renderBody();
        return;
      }
      var cdGap = Math.ceil(((S.lastSecPatAt || 0) + 6000 - nowP) / 1000);
      if (cdGap > 0) {
        spawnHearts(sPos.x, sPos.y - 10, 2);
        playSfx('tick', 0);
        toast('💗 慢一点啦店长~ ' + cdGap + '秒后再摸头才能继续加好感哦', 0);
        save(); renderHeader();
        if (activeDrawer === 'sec') renderBody();
        return;
      }
      if ((S.secPatCharges || 0) <= 0) {
        spawnHearts(sPos.x, sPos.y - 10, 3);
        playSfx('fav', 0);
        toast('💗 今日摸头已心满意足（' + secPatStr(nowP) + '），赠送礼物可继续涨好感！', 0);
        save(); renderHeader();
        if (activeDrawer === 'sec') renderBody();
        return;
      }
      var wasFullP = (S.secPatCharges || 0) >= 5;
      S.secPatCharges = Math.max(0, (S.secPatCharges || 0) - 1);
      if (wasFullP) S.nextSecPatAt = nowP + 900000;
      S.lastSecPatAt = nowP;
      S.secExp = (S.secExp || 0) + 15;
      var need = S.secLv * 60;
      var leveled = false;
      if (S.secExp >= need && S.secLv < 10) {
        S.secExp -= need; S.secLv += 1;
        leveled = true;
      }
      spawnHearts(sPos.x, sPos.y - 10, leveled ? 10 : 6);
      flyResource('heart', sPos.x, sPos.y, 3);
      spawnFloatText(sPos.x, sPos.y - 24, '💗 +15 好感 (' + S.secPatCharges + '/5)', 'heart');
      playSfx('fav', leveled ? 3 : 1);
      save(); renderHeader();
      if (activeDrawer === 'sec') renderBody();
      if (leveled) {
        showRewardBurst({
          badge: '💗',
          title: '秘书好感升级！',
          sub: '羁绊提升至 ♥Lv.' + S.secLv + ' · 全街营收光环 +' + ((S.secLv - 1) * 6) + '%',
          tier: 3,
          items: [{ kind: 'heart', icon: '💗', val: 'Lv.' + S.secLv, label: '全街光环永久提升' }]
        });
      }
      return;
    }
    if (act === 'gift-modal') { openGiftModal(); return; }
    if (act === 'give-gift') {
      var gid = b.getAttribute('data-id');
      var gd = D.GIFTS.filter(function (x) { return x.id === gid; })[0];
      if (gd && S.gifts[gid] > 0) {
        S.gifts[gid] -= 1;
        var oldSecLv = S.secLv;
        S.secExp += gd.exp;
        while (S.secExp >= S.secLv * 60 && S.secLv < 10) {
          S.secExp -= S.secLv * 60; S.secLv += 1;
        }
        var gPos = btnCenter(b);
        spawnHearts(gPos.x, gPos.y - 10, 7);
        flyResource('heart', gPos.x, gPos.y, 4);
        spawnFloatText(gPos.x, gPos.y - 22, '💗 +' + gd.exp + ' 好感', 'heart');
        playSfx('fav', 2);
        save(); renderHeader(); openGiftModal();
        if (S.secLv > oldSecLv) {
          showRewardBurst({
            badge: '💖',
            title: '秘书好感突破 Lv.' + S.secLv + '！',
            sub: '全街营收光环永久提升至 +' + ((S.secLv - 1) * 6) + '%',
            tier: 3,
            items: [{ kind: 'heart', icon: '💗', val: 'Lv.' + S.secLv, label: '全街光环提升' }]
          });
        } else {
          toast('💗 秘书超开心！好感 +' + gd.exp + ' (Lv.' + S.secLv + ')', 1);
        }
      }
      return;
    }
    // 需求 ⑩：换秘书改成子页（原来直接覆盖 #tyModalBox，关闭后回主街）
    if (act === 'pick-sec') { showModal(htmlPickSec(), 'picksec'); return; }
    if (act === 'set-sec') {
      S.secKey = b.getAttribute('data-k');
      S.secLineIdx = 0;
      hideModal(); save(); renderHeader();   // 退一层回到秘书抽屉，不再回主街
      toast('🌸 已更换商业街首席秘书娘！');
      return;
    }

    if (act === 'quick-open-all') {
      if (w.Game && w.Game.quickOpenPack && w.Game.packCounts) previewBatch();
      return;
    }
    if (act === 'quick-open3' || act === 'quick-open' || act === 'quick-open-v') {
      var isV = act === 'quick-open-v';
      var pType = act === 'quick-open3' ? 'basic' : isV ? 'basic' : b.getAttribute('data-t');
      var pVend = isV ? b.getAttribute('data-v') : null;
      var cnt = act === 'quick-open3' ? 3 : Math.max(1, Number(b.getAttribute('data-n')) || 1);
      if (w.Game && w.Game.quickOpenPack) {
        var r = w.Game.quickOpenPack(pType, pVend, cnt);
        if (r) {
          save(); renderHeader(); renderBody();
          showPackRevealModal(r);
        }
      }
      return;
    }
    if (act === 'claim-gacha-all') {
      if (w.Game && w.Game.claimAllRewards) {
        var cr = w.Game.claimAllRewards();
        save(); renderHeader(); renderBody();
        if (cr && cr.count > 0) {
          showRewardBurst({
            badge: '🎁',
            title: '抽卡奖励一键全领！',
            sub: '已同步领取 ' + cr.count + ' 项成就与补给',
            tier: 3,
            items: [{ kind: 'item', icon: '🎴', val: cr.text || ('×' + cr.count), label: '已存入抽卡背包' }]
          });
        } else {
          playSfx('tick', 0);
          toast('当前暂无待领的抽卡奖励');
        }
      }
      return;
    }
    if (act === 'buy-stardust') {
      if (w.Game && w.Game.buyStardust) {
        var sr = w.Game.buyStardust(b.getAttribute('data-id'));
        if (sr && sr.ok) {
          save(); renderHeader(); renderBody();
          playChord(2);
          toast('✨ 星辰兑换成功：获得 ' + sr.text + '！', 1);
        } else if (sr) {
          toast(sr.error || '兑换失败');
        }
      }
      return;
    }

    if (act === 'sel-dist') {
      var dObj = D.DISTRICTS.filter(function (x) { return x.id === b.dataset.id; })[0];
      if (!dObj) return;
      if (dObj.reqDistrict && !S.unlockedDist[dObj.id]) {
        openDrawer('shops', dObj);
        return;
      }
      S.currentDistrict = dObj.id;
      var isUl = (dObj && dObj.isLantern) || S.unlockedDist[S.currentDistrict];
      playSfx('tick', isUl ? 1 : 0);
      renderHeader(); renderBody(); focusBridge(); save();
      if (!isUl) {
        openDrawer('shops');
        if (dObj) toast('🔒 【' + dObj.name + '】待开拓，满足条件即可解锁', 0);
      }
      return;
    }
    if (act === 'lm-open') {
      var lmid = b.getAttribute('data-lm');
      if (lmid === 'shrine') openLanternShrine();
      else if (lmid === 'alchemy') openLanternAlchemy();
      else if (lmid === 'pavilion') openLanternPavilion();
      return;
    }
    if (act === 'lm-enter-play') {
      if (!w.TycoonPlay || !w.TycoonPlay.supported()) {
        toast('这份夜巡进度暂不能读取，已原样保留。其他街区仍可使用。');
        return;
      }
      closeAllPages();
      w.TycoonPlay.open();
      return;
    }
    if (act === 'lm-shrine-pick' && shrineState && !shrineState.done) {
      var si = Number(b.getAttribute('data-i'));
      var scard = shrineState.cards[si];
      if (!scard || (S.lanternTickets || 0) <= 0 || Date.now() < (S.shrineCdUntil || 0)) return;
      S.lanternTickets -= 1;
      S.shrineCdUntil = Date.now() + 300000; // 5 分钟社务间隔 + 10 分钟长效护佑
      shrineState.picked = si;
      shrineState.done = true;
      S.lanternBuffUntil = Date.now() + scard.sec * 1000;
      S.lanternBuffVal = scard.buff;
      var sg = Math.round(Math.max(10, getBaseGps()) * scard.goldMult);
      S.gold += sg;
      if (scard.discCount) S.shrineDiscLeft = (S.shrineDiscLeft || 0) + scard.discCount;
      var shItems = [
        { kind: 'fever', icon: '🏮', val: '+' + Math.round(scard.buff * 100) + '% 10分', label: '全街长效护佑' },
        { kind: 'gold', icon: '🪙', val: '+' + fmt(sg), num: sg, fmt: 'gold', label: '灵签福金' }
      ];
      if (scard.discCount) shItems.push({ kind: 'item', icon: '🏷️', val: '×' + scard.discCount, label: '升级9折券' });
      if (scard.voucher) { S.vouchers += scard.voucher; shItems.push({ kind: 'item', icon: '🎟️', val: '×' + scard.voucher, label: '刮卡礼券' }); }
      if (scard.box) { S.relicBoxes += scard.box; shItems.push({ kind: 'item', icon: '🏺', val: '×' + scard.box, label: '奇物盲盒' }); }
      if (scard.gift) { S.gifts.g_daifuku = (S.gifts.g_daifuku || 0) + 1; shItems.push({ kind: 'item', icon: '🍡', val: '×1', label: '秘书伴手礼' }); }
      save(); renderHeader(); openLanternShrine();
      showRewardBurst({ badge: scard.icon, title: scard.grade, sub: scard.desc, tier: 3, items: shItems });
      return;
    }
    if (act === 'lm-alch-add') {
      var addId = b.getAttribute('data-id');
      if (alchDraft.length < 3 && alchDraft.indexOf(addId) < 0) {
        alchDraft.push(addId);
        playSfx('cell', alchDraft.length);
        openLanternAlchemy();
      }
      return;
    }
    if (act === 'lm-alch-rm') {
      var rmi = Number(b.getAttribute('data-i'));
      if (alchDraft[rmi]) { alchDraft.splice(rmi, 1); playSfx('tick', 0); openLanternAlchemy(); }
      return;
    }
    if (act === 'lm-alch-brew' && alchDraft.length === 3) {
      var brewCost2 = Math.max(80, Math.round(Math.max(8, getBaseGps()) * 12));
      if ((S.lanternTickets || 0) <= 0 || S.gold < brewCost2) { toast('灯火券或材料金币不足！'); return; }
      S.lanternTickets -= 1;
      S.gold -= brewCost2;
      var pickedIds = alchDraft.slice();
      var keyA = pickedIds.slice().sort().join('+');
      alchDraft = [];
      var recsAll = D.LANTERN_RECIPES || [];
      var matchR = recsAll.filter(function (r) { return r.key === keyA; })[0];
      S.alchemyCodex = S.alchemyCodex || {};
      S.alchLog = S.alchLog || [];
      var ingMap = {};
      (D.LANTERN_INGS || []).forEach(function (ig) { ingMap[ig.id] = ig.icon + ig.name; });
      var labelStr = pickedIds.map(function (id) { return ingMap[id] || id; }).join('+');
      var baseGA = Math.max(10, getBaseGps());
      if (matchR) {
        var isFirst = !S.alchemyCodex[matchR.key];
        S.alchemyCodex[matchR.key] = 1;
        var gA = Math.round(baseGA * (isFirst ? 18 : 6));
        S.gold += gA;
        S.alchLog.unshift('✅ [' + labelStr + '] → ' + matchR.icon + matchR.name + (isFirst ? '（新图鉴！永久+1.2%）' : '（已收录）'));
        if (S.alchLog.length > 8) S.alchLog.pop();
        var aItems = [
          { kind: 'gold', icon: '🪙', val: '+' + fmt(gA), num: gA, fmt: 'gold', label: isFirst ? '首破译大赏' : '佳酿售卖' }
        ];
        if (isFirst) {
          aItems.unshift({ kind: 'fever', icon: matchR.icon, val: '永久 +1.2%', label: '全街炼金图鉴光环' });
          if (matchR.reward === 'voucher') { S.vouchers += 1; aItems.push({ kind: 'item', icon: '🎟️', val: '×1', label: '图鉴首开礼券' }); }
          else if (matchR.reward === 'box') { S.relicBoxes += 1; aItems.push({ kind: 'item', icon: '🏺', val: '×1', label: '图鉴首开奇物盒' }); }
          else if (matchR.reward === 'intel') { S.intelCards += 1; aItems.push({ kind: 'item', icon: '🕵️', val: '×1', label: '图鉴首开情报卡' }); }
          else if (matchR.reward === 'gift') { S.gifts.g_ribbon = (S.gifts.g_ribbon || 0) + 1; aItems.push({ kind: 'item', icon: '🎀', val: '×1', label: '图鉴首开伴手礼' }); }
        }
        save(); renderHeader(); openLanternAlchemy();
        showRewardBurst({
          badge: matchR.icon,
          title: (isFirst ? '🆕 破译隐藏秘饮：' : '✨ 炼制成功：') + matchR.name,
          sub: isFirst ? '永久点亮图鉴！全街常驻营收永久 +1.2%！' : '该配方已收录，试试推理未解锁的秘饮吧！',
          tier: isFirst || matchR.tier >= 3 ? 3 : 2,
          items: aItems
        });
      } else {
        // 推理线索：计算当前组合与所有「未解锁秘饮」的最大原料重合数！
        var bestOverlap = 0;
        for (var ri = 0; ri < recsAll.length; ri++) {
          if (S.alchemyCodex[recsAll[ri].key]) continue;
          var parts = recsAll[ri].key.split('+');
          var ov = 0;
          for (var pi = 0; pi < pickedIds.length; pi++) if (parts.indexOf(pickedIds[pi]) >= 0) ov++;
          if (ov > bestOverlap) bestOverlap = ov;
        }
        var clueTxt = bestOverlap >= 2 ? ('🔥 非常接近！其中 2 味原料与某款未解锁秘饮吻合！') : bestOverlap === 1 ? ('💡 略微吻合：其中 1 味原料属于未解锁秘饮') : ('❄️ 全部偏离，换一批原料试试');
        S.alchLog.unshift('🧪 [' + labelStr + '] → ' + clueTxt);
        if (S.alchLog.length > 8) S.alchLog.pop();
        var gB = Math.round(baseGA * 3);
        S.gold += gB;
        playSfx('flip', 1);
        save(); renderHeader(); openLanternAlchemy();
        toast(clueTxt + '（已记入手札）', 1);
      }
      return;
    }
    if (act === 'lm-auc-next') {
      var fast = b.getAttribute('data-fast') === '1';
      if (fast) {
        if ((S.lanternTickets || 0) <= 0) return;
        S.lanternTickets -= 1;
        S.auctionCdUntil = 0;
      } else if (Date.now() < (S.auctionCdUntil || 0)) {
        return;
      }
      auctionState = mkAuctionLot();
      playSfx('tick', 1);
      save(); openLanternPavilion();
      return;
    }
    if (act === 'lm-auc-bid' && auctionState && !auctionState.won && !auctionState.lost) {
      var au2 = auctionState, modeA = b.getAttribute('data-m');
      var offer = modeA === 'buyout' ? Math.round(au2.lot.rivalMax * 1.15) : (au2.bid + au2.step);
      if (S.gold < offer) { toast('金币不足出价！'); return; }
      if (modeA === 'buyout' || offer >= au2.lot.rivalMax || Math.random() < 0.38) {
        S.gold -= offer;
        au2.bid = offer;
        au2.won = true;
        S.auctionCdUntil = Date.now() + 180000;
        au2.line = '“🔨 成交！' + au2.rival + ' 甘拜下风，珍宝归店长所有！”';
        var pItems = [];
        if (au2.lot.kind === 'box') { S.relicBoxes += 1; pItems.push({ kind: 'item', icon: '🏺', val: '×1', label: '镇店奇物盲盒' }); }
        else if (au2.lot.kind === 'voucher') { S.vouchers += 2; pItems.push({ kind: 'item', icon: '🎟️', val: '×2', label: '刮刮乐豪华礼券' }); }
        else if (au2.lot.kind === 'intel') { S.intelCards += 2; pItems.push({ kind: 'item', icon: '🕵️', val: '×2', label: '尽调情报卡' }); }
        else { S.gifts.g_ribbon = (S.gifts.g_ribbon || 0) + 2; pItems.push({ kind: 'item', icon: '🎀', val: '×2', label: '秘藏伴手礼' }); }
        save(); renderHeader(); openLanternPavilion();
        showRewardBurst({ badge: au2.lot.icon, title: '🔨 秘宝竞拍一锤定音！', sub: '以 ' + fmt(offer) + ' 金拍下 ' + au2.lot.name, tier: 3, items: pItems });
      } else {
        au2.bid = offer + Math.max(20, Math.round(au2.step * 0.75));
        playSfx('flip', 2);
        au2.line = '“😏 ' + au2.rival + ' 微笑举牌：我加到 ' + fmt(au2.bid) + ' 金，店长还敢跟吗？”';
        openLanternPavilion();
      }
      return;
    }
    if (act === 'unlock-dist') {
      var did = b.getAttribute('data-id');
      var dd = D.DISTRICTS.filter(function (x) { return x.id === did; })[0];
      if (dd && !S.unlockedDist[did] && districtUnlockCheck(dd).met && S.gold >= dd.unlockCost) {
        if (!unlockDistrict(did, dd.unlockCost)) return;
        previewDistrict = null;
        renderHeader(); renderBody();
        showBanner('🎊 新街区版图开拓成功！', '欢迎来到【' + dd.name + '】', 'prismatic');
        showRewardBurst({
          badge: did === 'cosmos' ? '🌌' : '🏙️',
          title: '成功开拓【' + dd.name + '】！',
          sub: did === 'cosmos' ? '银河浮空 7 大终极神殿商铺与大圣堂现已开放招商！' : '全新 7 家特色二次元商铺现已开放招商！',
          tier: 3,
          items: [{ kind: 'item', icon: '🗝️', val: '7 间新铺', label: '街区版图解锁' }]
        });
      }
      return;
    }
    if (act === 'upg-mode') {
      var mv = b.getAttribute('data-m');
      S.upgMode = mv === 'max' ? 'max' : Number(mv);
      playSfx('tick', 1);
      renderBody();
      toast('⬆️ 升级步进已切换：' + (S.upgMode === 'max' ? 'MAX' : ('×' + S.upgMode)), 0);
      return;
    }
    if (act === 'buy-shop') {
      var sh1 = D.SHOPS.filter(function (x) { return x.id === b.getAttribute('data-sh'); })[0];
      if (sh1 && S.unlockedDist[sh1.district] && !S.shops[sh1.id].owned && S.gold >= sh1.buyCost) {
        var bPos1 = btnCenter(b);
        S.gold -= sh1.buyCost; S.shops[sh1.id].owned = true; S.shops[sh1.id].level = 1;
        focusShop(sh1.id); playChord(3); addFever(16);
        spawnFloatText(bPos1.x, bPos1.y - 16, '-' + fmt(sh1.buyCost) + '🪙', 'cost');
        spawnConfetti(w.innerWidth * 0.5, w.innerHeight * 0.35, 22);
        refreshShop(b, sh1, true, false);
        showBanner('🎉 盛大开业！', '【' + sh1.name + '】正式剪彩营业！', 'pink');
        toast('🎉 【' + sh1.name + '】盛大开业！', 2);
      }
      return;
    }
    if (act === 'upg-shop') {
      var sh2 = D.SHOPS.filter(function (x) { return x.id === b.getAttribute('data-sh'); })[0];
      var cs2 = getOwnedCards(), cm2 = {};
      cs2.forEach(function (c) { cm2[c.key] = c; });
      var pl = getUpgradePlan(sh2, cm2);
      if (pl.count > 0 && S.gold >= pl.cost) {
        var uPos = btnCenter(b);
        var oldL = S.shops[sh2.id].level;
        S.gold -= pl.cost; S.shops[sh2.id].level += pl.count;
        if (S.shrineDiscLeft && S.shrineDiscLeft > 0) S.shrineDiscLeft -= 1;
        var hitMs = D.MILESTONES.filter(function (ms) { return oldL < ms.lv && S.shops[sh2.id].level >= ms.lv; })[0];
        addFever(hitMs ? 35 : 5);
        spawnFloatText(uPos.x, uPos.y - 16, '-' + fmt(pl.cost) + '🪙', 'cost');
        spawnFloatText(uPos.x, uPos.y - 38, 'Lv.' + oldL + ' → Lv.' + S.shops[sh2.id].level, 'gold');
        refreshShop(b, sh2, false, !!hitMs);
        if (hitMs) {
          playChord(3);
          spawnConfetti(w.innerWidth * 0.5, w.innerHeight * 0.36, 26);
          showBanner('🌟 里程碑突破！', '【' + sh2.name + '】激活 ' + hitMs.label + '！', '');
          toast('🌟 里程碑突破！【' + sh2.name + '】激活 ' + hitMs.label + '！', 2);
        } else {
          playSfx('cell', 1);
        }
      }
      return;
    }
    if (act === 'buy-prod') {
      var sh3 = D.SHOPS.filter(function (x) { return x.id === b.getAttribute('data-sh'); })[0];
      var pid = b.getAttribute('data-p');
      var pr = sh3 && sh3.products.filter(function (x) { return x.id === pid; })[0];
      if (pr && S.gold >= pr.cost && S.shops[sh3.id].level >= pr.lv && S.shops[sh3.id].prods.indexOf(pid) < 0) {
        S.gold -= pr.cost; S.shops[sh3.id].prods.push(pid);
        S.prodStars = S.prodStars || {};
        S.prodStars[sh3.id + ':' + pid] = 1;
        save(); renderBody();
        openCookMiniGame(sh3, pr, 'buy');
      }
      return;
    }
    if (act === 'recook-prod' || act === 'chef-rush') {
      var shC = D.SHOPS.filter(function (x) { return x.id === b.getAttribute('data-sh'); })[0];
      if (!shC) return;
      S.chefCd = S.chefCd || {};
      if ((S.chefCd[shC.id] || 0) > Date.now()) return;
      var pidC = b.getAttribute('data-p') || S.shops[shC.id].prods[0];
      var prC = shC.products.filter(function (x) { return x.id === pidC; })[0] || shC.products[0];
      openCookMiniGame(shC, prC, act === 'recook-prod' ? 'recook' : 'rush');
      return;
    }
    if (act === 'cook-hit' && cookGame && !cookGame.locked) {
      var cg = cookGame;
      cg.locked = true;
      stopCookRaf();
      var pos = cg.pos;
      var grade = (pos >= 43 && pos <= 57) ? 3 : (pos >= 28 && pos <= 72) ? 2 : 1;
      var keyP = cg.shop.id + ':' + cg.prod.id;
      S.prodStars = S.prodStars || {};
      var prevStar = S.prodStars[keyP] || 1;
      if (grade > prevStar) S.prodStars[keyP] = grade;
      if (cg.mode !== 'buy') {
        S.chefCd = S.chefCd || {};
        S.chefCd[cg.shop.id] = Date.now() + 38000;
      }
      var baseG2 = Math.max(4, getBaseGps());
      var rushBonus = Math.round(baseG2 * (grade === 3 ? 6.5 : grade === 2 ? 3.8 : 2.0));
      S.gold += rushBonus;
      var fevHit = addFever(grade === 3 ? 34 : grade === 2 ? 22 : 14);
      if (stage.summonCustomers) stage.summonCustomers(grade);
      if (stage.triggerShopFx) stage.triggerShopFx(cg.shop.id, grade === 3 ? 'milestone' : 'upgrade');
      var hitBtn = doc.getElementById('tyCookHitBtn');
      if (hitBtn) hitBtn.disabled = true;
      var cPos = btnCenter(doc.getElementById('tyCookStage') || b);
      // 命中顿帧 + 盖章砸下动效 + 飞金币
      var cStage = doc.getElementById('tyCookStage');
      if (cStage) {
        var stamp = doc.createElement('div');
        stamp.className = 'ty-cook-stamp g' + grade;
        var stTxt = grade === 3 ? '★★★ 神品 PERFECT!' : grade === 2 ? '★★ 绝赞 GREAT!' : '★ 标准 GOOD!';
        stamp.innerHTML = '<b>' + stTxt + '</b>';
        cStage.appendChild(stamp);
      }
      if (grade === 3) { playChord(3); shakeScreen(false); vibrate(24); spawnConfetti(cPos.x, cPos.y, 26); }
      else if (grade === 2) { playChord(2); spawnConfetti(cPos.x, cPos.y, 14); }
      else { playSfx('cell', 1); }
      flyResource('gold', cPos.x, cPos.y, grade === 3 ? 7 : 4);
      flyResource('fever', cPos.x, cPos.y, 3);
      spawnFloatText(cPos.x, cPos.y - 28, '+' + fmt(rushBonus) + '🪙', 'gold');
      save(); renderHeader();
      var gTxt = grade === 3 ? '🌟 PERFECT 神级火候 (★★★)！' : grade === 2 ? '✨ GREAT 绝赞火候 (★★)！' : '🍽️ GOOD 标准出锅 (★)！';
      setTimeout(function () {
        cookGame = null;
        if (curKind() === 'cook') hideModal();
        toast(gTxt + ' 特调营收 +' + fmt(rushBonus) + '金，吸引 ' + grade + ' 位心愿顾客！', grade === 3 ? 2 : 1);
        if (fevHit) showBanner('🔥 FEVER 狂欢时刻开启！', '全街营收 +85% · 顾客涌入街区！', 'pink');
      }, 740);
      return;
    }
    if (act === 'fill-staff') { fillStaff(b.getAttribute('data-sh')); return; }
    if (act === 'assign-modal') { openAssignModal(b.getAttribute('data-sh'), Number(b.getAttribute('data-sl'))); return; }
    if (act === 'do-assign') {
      var ash = b.getAttribute('data-sh'), asl = Number(b.getAttribute('data-sl')), ak = b.getAttribute('data-k');
      if (ak) {
        var prev = findCardAssignment(ak);
        if (prev && prev.kind === 'shop') S.shops[prev.shopId].staffIds[prev.slot] = null;
      }
      S.shops[ash].staffIds[asl] = ak || null;
      playSfx(ak ? 'claim' : 'tick', 1);
      if (ak && stage.triggerShopFx) stage.triggerShopFx(ash, 'upgrade');
      hideModal(); save(); renderHeader();   // 需求 ⑩：退一层回到店铺抽屉，不再回主街
      toast(ak ? '💖 看板娘已入驻上岗！' : '🧺 已调离休息', ak ? 1 : 0);
      return;
    }

    // 商业祭典（严格绑定所属街区，开幕后自动切换至该街区呈现本街专属庆典氛围！）
    if (act === 'start-fest') {
      var fd = D.FESTIVALS.filter(function (x) { return x.id === b.getAttribute('data-id'); })[0];
      if (!fd) return;
      var now = Date.now(), fCost = Math.max(180, Math.round(Math.max(5, getBaseGps()) * fd.costGpsSec));
      var fdDist = fd.district || 'sakura';
      if (S.unlockedDist[fdDist] && S.gold >= fCost && !(S.festCdUntil[fd.id] > now) &&
          !(S.activeFestival && S.activeFestival.endAt > now)) {
        var priorFest = { gold: S.gold, currentDistrict: S.currentDistrict,
          activeFestival: S.activeFestival, festCdUntil: S.festCdUntil };
        S.festCdUntil = Object.assign({}, S.festCdUntil);
        S.gold -= fCost;
        S.currentDistrict = fdDist;
        S.activeFestival = { id: fd.id, district: fdDist, endAt: now + fd.durSec * 1000, clicks: 0, stageTaps: 0, combo: 0, comboUntil: 0, goalDone: false };
        S.festCdUntil[fd.id] = now + (fd.durSec + fd.cdSec) * 1000;
        if (!save()) { Object.assign(S, priorFest); return; }
        if (stage.summonCustomers) stage.summonCustomers(4);
        if (stage.triggerFestStart) stage.triggerFestStart(fdDist);
        playChord(3);
        closeAllPages();
        focusEvent(true);
        var fStartSubs = {
          sakura: '点升空祈愿樱灯 & 屋台撒大福，全街店铺与行人齐欢庆！',
          akiba: '抓准收缩应援圈 PERFECT 打Call，音浪震爆全街霓虹！',
          harajuku: '戳爆马卡龙气球花束触发 3 连爆，全街放飞童话气球雨！',
          skyline: '抓拍移动 VIP 星光镜头登头条，共赏香槟金泉与高空礼花！',
          cosmos: '捕获划空祈愿流星连亮三星星座，触发全街极光大共振！'
        };
        showBanner('🎪 ' + fd.name + ' 开幕！', fStartSubs[fdDist] || '体验本街专属庆典互动，赢取评委金奖！', 'pink');
        renderHeader();
        toast(fd.icon + ' 【' + fd.name + '】开幕！', 2);
      }
      return;
    }

    // 九宫格彩票与徽章摇奖
    if (act === 'new-scratch') {
      var useV = b.getAttribute('data-v') === '1';
      var rawG = Math.max(4, getBaseGps());
      var tc = Math.max(D.SCRATCH_CFG.baseCost, Math.round(rawG * D.SCRATCH_CFG.gpsCostMult));
      if (useV) { if (S.vouchers <= 0) return; S.vouchers -= 1; }
      else { if (S.scratchStock <= 0 || S.gold < tc) return; S.gold -= tc; S.scratchStock -= 1; }

      var deck = [
        { t: 'dia', d: randInt(5, 8), g: 0 }, { t: 'dia', d: randInt(2, 3), g: 0 }, { t: 'dia', d: randInt(2, 3), g: 0 },
        { t: 'mult', d: 0, g: 0 }, { t: 'gold', d: 0, g: Math.round(tc * 0.55) }, { t: 'gold', d: 0, g: Math.round(tc * 0.4) },
        { t: 'bomb', d: 0, g: 0 }, { t: 'bomb', d: 0, g: 0 }, { t: 'bomb', d: 0, g: 0 }
      ];
      for (var i = deck.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), tp = deck[i]; deck[i] = deck[j]; deck[j] = tp; }
      var cells = deck.map(function (it, idx) {
        var r = Math.floor(idx / 3), c = idx % 3, nb = [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]], rd = 0;
        nb.forEach(function (p) {
          if (p[0] >= 0 && p[0] < 3 && p[1] >= 0 && p[1] < 3) {
            var nt = deck[p[0] * 3 + p[1]].t;
            if (nt === 'dia' || nt === 'mult') rd++;
          }
        });
        return { t: it.t, d: it.d, g: it.g, rev: false, radar: rd };
      });
      S.scratch = { cells: cells, used: 0, max: 3, dia: 0, gold: 0, mult: 1, risk: false, bombed: false, settled: false, exCost: Math.round(tc * 0.65) };
      save(); renderBody(); return;
    }
    if (act === 'pick-cell') {
      var sc = S.scratch, ci = Number(b.getAttribute('data-i'));
      if (!sc || sc.settled || sc.used >= sc.max || sc.cells[ci].rev) return;
      var cl = sc.cells[ci]; cl.rev = true; sc.used += 1; sc._lastIdx = ci;
      var cellPos = btnCenter(b);
      if (cl.t === 'dia') {
        sc.dia += cl.d;
        playSfx('fav', 2);
        spawnFloatText(cellPos.x, cellPos.y - 14, '💎+' + cl.d, 'dia');
      } else if (cl.t === 'gold') {
        sc.gold += cl.g;
        playSfx('cell', 1);
        spawnFloatText(cellPos.x, cellPos.y - 14, '🪙+' + fmt(cl.g), 'gold');
      } else if (cl.t === 'mult') {
        sc.mult *= 2;
        playChord(2);
        spawnFloatText(cellPos.x, cellPos.y - 14, '⚡×2 翻倍!', 'fever');
      } else if (cl.t === 'bomb') {
        if (sc.risk && sc.used === 4) sc.bombed = true;
        playSfx('impact', 2); shakeScreen(false); vibrate(30);
        spawnFloatText(cellPos.x, cellPos.y - 14, '💣 陷阱!', 'cost');
      }
      if (sc.used >= 4) finishScratch();
      save(); renderBody(); return;
    }
    if (act === 'risk-sc') {
      if (S.scratch && S.gold >= S.scratch.exCost) {
        S.gold -= S.scratch.exCost; S.scratch.risk = true; S.scratch.max = 4; S.scratch._lastIdx = -1;
        playSfx('charge', 2);
        toast('🔥 勇搏第 4 刮！避开陷阱即可翻盘！', 2);
        renderBody();
      }
      return;
    }
    if (act === 'settle-sc') { if (S.scratch) S.scratch._lastIdx = -1; finishScratch(); save(); renderBody(); return; }
    if (act === 'tog-em') {
      var eid = b.getAttribute('data-id'), dr = S.lottoDraft.slice();
      var ix = dr.indexOf(eid);
      if (ix >= 0) dr.splice(ix, 1); else { if (dr.length >= 3) dr.shift(); dr.push(eid); }
      S.lottoDraft = dr;
      playSfx('flip', 1);
      renderBody(); return;
    }
    if (act === 'bet-lotto') {
      var lc = Math.max(D.LOTTO_CFG.baseCost, Math.round(Math.max(4, getBaseGps()) * D.LOTTO_CFG.gpsCostMult));
      if (S.lottoDraft.length === 3 && S.gold >= lc) {
        S.gold -= lc; S.lottoPicked = S.lottoDraft.slice(); S.lottoBet = lc;
        playSfx('claim', 2);
        save(); renderBody(); toast('🎰 已锁定本期徽章注单！静待滚轮开奖！', 1);
      }
      return;
    }

    // 股票与创投路演
    if (act === 'sel-stk') { S.selStock = b.getAttribute('data-id'); playSfx('tick', 1); renderBody(); return; }
    if (act === 'order-stk') {
      var book=S.stocks[S.selStock], side=b.dataset.side;
      if (side==='cancel') { delete book.order; book.receipt='已撤单'; }
      else {
        if (book.order) return;
        var sell=side==='sell', limit=Number((book.price*(sell?1.03:.97)).toFixed(1));
        var qty=sell ? Math.ceil(book.shares/2) : Math.floor(S.gold*.3/limit);
        if (!(limit>0 && qty>0)) {toast(sell?'暂无持仓':'委托金额不足');return;}
        book.order={sell:sell,limit:limit,qty:qty};
        book.receipt='';
      }
      save(); renderBody(); return;
    }
    if (act === 'buy-stk') {
      var ratio = Number(b.getAttribute('data-r')), ms = S.stocks[S.selStock];
      var spend = Math.floor(S.gold * ratio), buyN = Math.floor(spend / ms.price);
      if (buyN <= 0) { toast('金币不足买入至少1股'); return; }
      var costNow = buyN * ms.price;
      ms.avgCost = Number(((ms.shares * ms.avgCost + costNow) / (ms.shares + buyN)).toFixed(2));
      if (ms.shares === 0) ms.boughtAt = Date.now();
      ms.shares += buyN; S.gold = Math.max(0, S.gold - costNow);
      var bStkPos = btnCenter(b);
      playSfx('cell', 1);
      spawnFloatText(bStkPos.x, bStkPos.y - 16, '-' + fmt(costNow) + '🪙', 'cost');
      save(); renderBody(); return;
    }
    if (act === 'sell-stk') {
      var ms2 = S.stocks[S.selStock];
      if (!ms2 || ms2.shares <= 0) return;
      var rev = Math.round(ms2.shares * ms2.price), cb = Math.round(ms2.shares * ms2.avgCost);
      var pf = rev - cb, pp = cb > 0 ? pf / cb : 0;
      var th = stockProfitThreshold();
      var dGain = 0;
      if (pp >= th && cb >= Math.max(80, getBaseGps() * 2.5)) {
        dGain = pp >= 0.25 ? randInt(12, 19) : pp >= 0.14 ? randInt(6, 11) : randInt(3, 6);
      }
      S.gold += rev; S.diamonds += dGain;
      if(ms2.order && ms2.order.sell){delete ms2.order;ms2.receipt='已平仓，卖单已撤销';}
      ms2.shares = 0; ms2.avgCost = 0; ms2.divTicks = 0;
      var ltxt = '平仓 ' + (pp >= 0 ? '+' : '') + (pp * 100).toFixed(1) + '%' + (dGain > 0 ? ' → 斩获 +' + dGain + ' 💎!' : ' (未达止盈钻线)');
      S.investLog.unshift(ltxt);
      save(); renderBody();
      if (dGain > 0) {
        showRewardBurst({
          badge: '💎',
          title: '漂亮波段止盈产钻！',
          sub: '收益率 +' + (pp * 100).toFixed(1) + '% · 达成创投产钻线',
          tier: 3,
          items: [
            { kind: 'dia', icon: '💎', val: '+' + dGain, num: dGain, label: '波段星钻分红' },
            { kind: 'gold', icon: '🪙', val: '+' + fmt(rev), num: rev, fmt: 'gold', label: '平仓回款' }
          ]
        });
      } else {
        var sStkPos = btnCenter(b);
        playSfx('claim', 1);
        flyResource('gold', sStkPos.x, sStkPos.y, 4);
        toast('📊 ' + ltxt, 0);
      }
      return;
    }
    if (act === 'dd-pitch') {
      if (!S.pitch || S.pitch.inspected) return;
      if (S.intelCards > 0) S.intelCards -= 1;
      else if (S.gold >= S.pitch.ddCost) S.gold -= S.pitch.ddCost;
      else { toast('金币不足支付尽调费'); return; }
      playDueDiligenceScan(S.pitch);
      return;
    }
    if (act === 'next-pitch') { S.pitch = mkPitch(getBaseGps()); playSfx('tick', 1); renderBody(); toast('🕵️ 已切换新路演项目：《' + S.pitch.title + '》', 0); return; }
    if (act === 'go-pitch') {
      if (!S.activePitch && S.pitch && S.gold >= S.pitch.cost) {
        S.gold -= S.pitch.cost;
        S.activePitch = { pitch: S.pitch, startAt: Date.now(), endAt: Date.now() + S.pitch.sec * 1000 };
        S.pitch = mkPitch(getBaseGps());
        playSfx('claim', 1);
        save(); renderBody(); toast('🤝 已签署路演投资，进入商业孵化期！', 1);
      }
      return;
    }
    if (act === 'claim-pitch') {
      if (!S.activePitch || Date.now() < S.activePitch.endAt) return;
      var pt = S.activePitch.pitch; S.activePitch = null;
      if (pt.legit) {
        var gb = Math.round(pt.cost * 1.6), db = randInt(10, 18);
        S.gold += gb; S.diamonds += db;
        var okMsg = '🎉 《' + pt.title + '》孵化大成功！回款 ' + fmt(gb) + '金 + ' + db + ' 💎！';
        S.investLog.unshift(okMsg);
        save(); renderBody();
        showRewardBurst({
          badge: '🚀',
          title: '创投路演孵化大成功！',
          sub: '《' + pt.title + '》顺利上市分红！',
          tier: 3,
          items: [
            { kind: 'dia', icon: '💎', val: '+' + db, num: db, label: '股权星钻分红' },
            { kind: 'gold', icon: '🪙', val: '+' + fmt(gb), num: gb, fmt: 'gold', label: '孵化回款' }
          ]
        });
      } else {
        var sv = Math.round(pt.cost * 0.35); S.gold += sv;
        var failMsg = '💥 《' + pt.title + '》爆雷亏损！仅收回残值 ' + fmt(sv) + '金，0💎';
        S.investLog.unshift(failMsg);
        playSfx('impact', 2); shakeScreen(true); vibrate(50);
        save(); renderBody(); toast(failMsg, 2);
      }
      return;
    }

    // 远征与奇物盲盒
    if (act === 'auto-exp-all') {
      var sentCnt = 0;
      for (var ai0 = 0; ai0 < D.EXPEDITIONS.length; ai0++) {
        var exAll = D.EXPEDITIONS[ai0];
        if (S.activeExps[exAll.id]) continue;
        var idleA = getOwnedCards().filter(function (c) { return !findCardAssignment(c.key); });
        if (!idleA.length) break;
        idleA.sort(function (a, b2) {
          var am = a.waifu.fam === exAll.recFam ? 100 : 0, bm = b2.waifu.fam === exAll.recFam ? 100 : 0;
          return (bm + b2.score) - (am + a.score);
        });
        var tmA = idleA.slice(0, 3).map(function (c) { return c.key; });
        S.activeExps[exAll.id] = { teamKeys: tmA, startAt: Date.now(), endAt: Date.now() + exAll.sec * 1000 };
        sentCnt++;
      }
      if (sentCnt > 0) {
        playSfx('claim', 2);
        save(); renderHeader(); renderBody();
        toast('⚡ 已一键派出 ' + sentCnt + ' 支远征小队！', 1);
      }
      return;
    }
    if (act === 'claim-exp-all') {
      var nowCA = Date.now(), claimedN = 0;
      var totG = 0, totBox = 0, totV = 0, totI = 0, totGift = 0;
      for (var ci0 = 0; ci0 < D.EXPEDITIONS.length; ci0++) {
        var exdA = D.EXPEDITIONS[ci0], runA = S.activeExps[exdA.id];
        if (!runA || nowCA < runA.endAt) continue;
        delete S.activeExps[exdA.id];
        S.expDoneCount = (S.expDoneCount || 0) + 1;
        claimedN++;
        var gA = Math.max(240, Math.round(Math.max(6, getBaseGps()) * exdA.goldGpsMult));
        S.gold += gA; totG += gA;
        var bCnt = exdA.relicBoxes || (Math.random() < (exdA.relicChance || 1) ? 1 : 0);
        if (exdA.bonusBoxChance && Math.random() < exdA.bonusBoxChance) bCnt += 1;
        if (bCnt > 0) { S.relicBoxes += bCnt; totBox += bCnt; }
        if (Math.random() < (exdA.giftChance || 0)) {
          var rgA = D.GIFTS[Math.floor(Math.random() * D.GIFTS.length)];
          S.gifts[rgA.id] = (S.gifts[rgA.id] || 0) + 1; totGift += 1;
        }
        if (Math.random() < (exdA.voucherChance || 0)) { S.vouchers += 1; totV += 1; }
        if (Math.random() < (exdA.intelChance || 0)) { S.intelCards += 1; totI += 1; }
      }
      if (claimedN > 0) {
        var allItems = [{ kind: 'gold', icon: '🪙', val: '+' + fmt(totG), num: totG, fmt: 'gold', label: '远征总赏金' }];
        if (totBox) allItems.push({ kind: 'item', icon: '🏺', val: '×' + totBox, label: '奇物盲盒' });
        if (totV) allItems.push({ kind: 'item', icon: '🎟️', val: '×' + totV, label: '刮卡礼券' });
        if (totI) allItems.push({ kind: 'item', icon: '🕵️', val: '×' + totI, label: '尽调情报卡' });
        if (totGift) allItems.push({ kind: 'item', icon: '🎁', val: '×' + totGift, label: '秘书伴手礼' });
        save(); renderHeader(); renderBody();
        showRewardBurst({
          badge: '🛵',
          title: '一键收获 ' + claimedN + ' 支远征队！',
          sub: '全部战利品已存入仓库',
          tier: 3,
          items: allItems
        });
      }
      return;
    }
    if (act === 'auto-exp') {
      var exId = b.getAttribute('data-id');
      var exDef = D.EXPEDITIONS.filter(function (x) { return x.id === exId; })[0];
      var idle = getOwnedCards().filter(function (c) { return !findCardAssignment(c.key); });
      if (!exDef || !idle.length) return;
      idle.sort(function (a, b2) {
        var am = a.waifu.fam === exDef.recFam ? 100 : 0, bm = b2.waifu.fam === exDef.recFam ? 100 : 0;
        return (bm + b2.score) - (am + a.score);
      });
      var team = idle.slice(0, 3).map(function (c) { return c.key; });
      S.activeExps[exId] = { teamKeys: team, startAt: Date.now(), endAt: Date.now() + exDef.sec * 1000 };
      playSfx('claim', 1);
      save(); renderBody(); toast('🛵 看板娘远征小队已出发（' + fmtExpDur(exDef.sec) + '后归来）！', 1);
      return;
    }
    if (act === 'claim-exp') {
      var eid2 = b.getAttribute('data-id'), run2 = S.activeExps[eid2];
      var exd2 = D.EXPEDITIONS.filter(function (x) { return x.id === eid2; })[0];
      if (!run2 || Date.now() < run2.endAt) return;
      delete S.activeExps[eid2];
      S.expDoneCount = (S.expDoneCount || 0) + 1;
      var gGain = Math.max(240, Math.round(Math.max(6, getBaseGps()) * exd2.goldGpsMult));
      S.gold += gGain;
      var drops = ['+' + fmt(gGain) + '金'];
      var eItems = [{ kind: 'gold', icon: '🪙', val: '+' + fmt(gGain), num: gGain, fmt: 'gold', label: '远征战利金' }];
      var bCnt2 = exd2.relicBoxes || (Math.random() < (exd2.relicChance || 1) ? 1 : 0);
      if (exd2.bonusBoxChance && Math.random() < exd2.bonusBoxChance) bCnt2 += 1;
      if (bCnt2 > 0) { S.relicBoxes += bCnt2; drops.push('🏺奇物盲盒×' + bCnt2); eItems.push({ kind: 'item', icon: '🏺', val: '×' + bCnt2, label: '奇物盲盒' }); }
      if (Math.random() < (exd2.giftChance || 0)) {
        var rg = D.GIFTS[Math.floor(Math.random() * D.GIFTS.length)];
        S.gifts[rg.id] = (S.gifts[rg.id] || 0) + 1;
        drops.push(rg.icon + rg.name + '×1');
        eItems.push({ kind: 'item', icon: rg.icon, val: '×1', label: rg.name });
      }
      if (Math.random() < (exd2.voucherChance || 0)) { S.vouchers += 1; drops.push('🎟️礼券×1'); eItems.push({ kind: 'item', icon: '🎟️', val: '×1', label: '刮卡礼券' }); }
      if (Math.random() < (exd2.intelChance || 0)) { S.intelCards += 1; drops.push('🕵️尽调卡×1'); eItems.push({ kind: 'item', icon: '🕵️', val: '×1', label: '尽调情报卡' }); }
      save(); renderHeader(); renderBody();
      if (D.EXP_EVENTS && D.EXP_EVENTS.length && Math.random() < 0.65) {
        playSfx('claim', 2);
        var ep = btnCenter(b);
        flyResource('gold', ep.x, ep.y, 4);
        var eev = D.EXP_EVENTS[Math.floor(Math.random() * D.EXP_EVENTS.length)];
        S._pendingExpEv = { ev: eev, baseGold: gGain, drops: drops };
        // 需求 ⑩：奇遇卡压在远征抽屉之上，返回只回到远征抽屉
        showModal(htmlExpEv(), 'expev');
      } else {
        showRewardBurst({
          badge: '🛵',
          title: '远征小队满载归来！',
          sub: exd2.name + ' 探索圆满收官',
          tier: eItems.length >= 3 ? 3 : 2,
          items: eItems
        });
      }
      return;
    }
    if (act === 'do-exp-ev' && S._pendingExpEv) {
      var pev = S._pendingExpEv.ev, optE = b.getAttribute('data-c') === 'a' ? pev.a : pev.b;
      var exG = Math.round(S._pendingExpEv.baseGold * (optE.goldMult || 0.25));
      S.gold += exG;
      var evItems = [];
      if (exG > 0) evItems.push({ kind: 'gold', icon: '🪙', val: '+' + fmt(exG), num: exG, fmt: 'gold', label: '奇遇赏金' });
      if (optE.relicBox) { S.relicBoxes += optE.relicBox; evItems.push({ kind: 'item', icon: '🏺', val: '×' + optE.relicBox, label: '奇物盲盒' }); }
      if (optE.voucher) { S.vouchers += optE.voucher; evItems.push({ kind: 'item', icon: '🎟️', val: '×' + optE.voucher, label: '刮卡礼券' }); }
      if (optE.intel) { S.intelCards += optE.intel; evItems.push({ kind: 'item', icon: '🕵️', val: '×' + optE.intel, label: '尽调卡' }); }
      if (optE.giftId) { S.gifts[optE.giftId] = (S.gifts[optE.giftId] || 0) + 1; evItems.push({ kind: 'item', icon: '🎁', val: '×1', label: '秘书伴手礼' }); }
      if (optE.fever) { addFever(optE.fever); evItems.push({ kind: 'fever', icon: '🔥', val: '+' + optE.fever + '%', label: '街区热力' }); }
      S._pendingExpEv = null;
      hideModal(); save(); renderHeader();   // 需求 ⑩：退一层回到远征抽屉，不再回主街
      showRewardBurst({
        badge: pev.icon || '🌟',
        title: '远征奇遇收获！',
        sub: optE.res,
        tier: 2,
        items: evItems
      });
      return;
    }
    if (act === 'open-relic') {
      if (S.relicBoxes <= 0) return;
      S.relicBoxes -= 1;
      var rOne = rollOneRelicBox();
      save(); renderHeader(); renderBody();
      if (rOne.overflow) {
        var ovItems = [
          { kind: 'item', icon: '🎟️', val: '×' + rOne.voucher, label: '满星转化礼券' },
          { kind: 'gold', icon: '🪙', val: '+' + fmt(rOne.gold), num: rOne.gold, fmt: 'gold', label: '满星折算金币' }
        ];
        if (rOne.intel) ovItems.push({ kind: 'item', icon: '🕵️', val: '×' + rOne.intel, label: '额外尽调卡' });
        showRewardBurst({
          badge: '👑',
          title: '全奇物满级 · 自动溢级转化！',
          sub: '全部 12 件奇物均已 Lv.' + relicMaxLv() + '，盲盒自动转化为高价值补给',
          tier: 3,
          items: ovItems
        });
      } else {
        openRelicCeremony(rOne.relic, rOne.oldLv, rOne.newLv);
      }
      return;
    }
    if (act === 'open-relic-all') {
      if (S.relicBoxes <= 0) return;
      var cntBatch = Math.min(50, S.relicBoxes);
      S.relicBoxes -= cntBatch;
      var upMap = {}, ovV = 0, ovG = 0, ovI = 0, newUnlockCnt = 0, starUpCnt = 0;
      for (var bi0 = 0; bi0 < cntBatch; bi0++) {
        var rb = rollOneRelicBox();
        if (rb.overflow) {
          ovV += rb.voucher; ovG += rb.gold; ovI += rb.intel;
        } else {
          if (rb.oldLv === 0) newUnlockCnt++;
          starUpCnt++;
          if (!upMap[rb.relic.id]) upMap[rb.relic.id] = { r: rb.relic, add: 0, lv: rb.newLv };
          upMap[rb.relic.id].add += 1;
          upMap[rb.relic.id].lv = rb.newLv;
        }
      }
      var bItems = [];
      var uKeys = Object.keys(upMap);
      var maxRL2 = relicMaxLv();
      for (var ui0 = 0; ui0 < uKeys.length && bItems.length < 4; ui0++) {
        var uo = upMap[uKeys[ui0]];
        bItems.push({ kind: 'item', icon: uo.r.icon, val: 'Lv.' + uo.lv + '/' + maxRL2 + ' (+' + uo.add + ')', label: uo.r.name });
      }
      if (uKeys.length > 4) {
        bItems.push({ kind: 'item', icon: '🏺', val: '共 +' + starUpCnt + ' 级', label: '其余 ' + (uKeys.length - 4) + ' 件奇物升级' });
      }
      if (ovV > 0) bItems.push({ kind: 'item', icon: '🎟️', val: '×' + ovV, label: '满级转化礼券' });
      if (ovI > 0) bItems.push({ kind: 'item', icon: '🕵️', val: '×' + ovI, label: '满级转化情报卡' });
      if (ovG > 0) bItems.push({ kind: 'gold', icon: '🪙', val: '+' + fmt(ovG), num: ovG, fmt: 'gold', label: '满级折算金币' });
      save(); renderHeader(); renderBody();
      showRewardBurst({
        badge: '🏺',
        title: '一键开启 ' + cntBatch + ' 个奇物盲盒！',
        sub: (newUnlockCnt ? ('新解锁 ' + newUnlockCnt + ' 件 · ') : '') + (starUpCnt ? ('奇物共升 ' + starUpCnt + ' 级') : '') + (ovV ? ((starUpCnt ? ' · ' : '') + '满级转化 ' + ovV + ' 份') : ''),
        tier: 3,
        items: bItems
      });
      return;
    }

    // 事务所兑换原生抽卡包 & 特训升星
    if (act === 'buy-pack') {
      var pit = D.PACK_SHOP.filter(function (x) { return x.id === b.getAttribute('data-id'); })[0];
      if (!pit || S.diamonds < pit.costDia || !w.Game) return;
      S.diamonds -= pit.costDia;
      w.Game.grantPacks(pit.give);
      var openCnt = pit.id === 'basic_3' ? 3 : 1;
      var openedRes = w.Game.quickOpenPack(pit.vendor ? 'basic' : pit.openKey, pit.vendor || null, openCnt);
      save(); renderHeader(); renderBody();
      if (openedRes) showPackRevealModal(openedRes);
      else toast('🎴 卡包已存入你的抽卡背包！');
      return;
    }
    // 需求 ⑫：名册展开成独立次级页面（压在事务所抽屉之上，返回只回到事务所，不切回主页面）
    if (act === 'roster-open') { showModal(htmlRosterPage(), 'roster'); return; }
    if (act === 'train-star') {
      var tk = b.getAttribute('data-k');
      var cardObj = getOwnedCards().filter(function (x) { return x.key === tk; })[0];
      var curTrained = S.cardStars[tk] || 1;
      var effS = cardObj ? cardObj.stars : curTrained;
      var rawSCost = D.CARD_BALANCE.starCosts[curTrained] || 210;
      var discMult = (cardObj && (cardObj.dupes % 2 === 1)) ? 0.75 : 1;
      var sCost = Math.max(8, Math.round(rawSCost * discMult));
      if (effS < 5 && S.diamonds >= sCost) {
        S.diamonds -= sCost; S.cardStars[tk] = curTrained + 1;
        save(); renderBody();
        playStarUpCeremony(cardObj, effS + 1);
      }
      return;
    }

    // 委托与街区突发事件
    if (act === 'claim-q') {
      var q = D.QUESTS.filter(function (x) { return x.id === b.getAttribute('data-id'); })[0];
      if (q && !S.claimedQuests[q.id] && questProg(q) >= q.need) {
        var qgVal = questGold(q);
        if (!creditQuest(q, qgVal)) return;
        var qItems = [];
        if (qgVal) qItems.push({ kind: 'gold', icon: '🪙', val: '+' + fmt(qgVal), num: qgVal, fmt: 'gold', label: '商会赏金' });
        if (q.voucher) qItems.push({ kind: 'item', icon: '🎟️', val: '×' + q.voucher, label: '刮卡礼券' });
        if (q.intel) qItems.push({ kind: 'item', icon: '🕵️', val: '×' + q.intel, label: '尽调情报卡' });
        if (q.relicBox) qItems.push({ kind: 'item', icon: '🏺', val: '×' + q.relicBox, label: '奇物盲盒' });
        if (q.giftId) qItems.push({ kind: 'item', icon: '🎁', val: '×1', label: '秘书伴手礼' });
        qItems.push({ kind: 'fever', icon: '🔥', val: '+' + (q.fever || 25) + '%', label: '街区热力' });
        renderHeader(); renderBody();
        showRewardBurst({
          badge: '📋',
          title: '商会委托完成！',
          sub: q.title,
          tier: q.relicBox ? 3 : 2,
          items: qItems
        });
      }
      return;
    }
    // 需求 ⑩：街区突发互动改成子页（原来直接覆盖当前抽屉内容）
    if (act === 'event-modal' && S.streetEvent) {
      var evJumpD = S.streetEvent.district || 'sakura';
      if (evJumpD === 'cosmos' && !S.unlockedDist.cosmos) return;
      if (S.currentDistrict !== evJumpD) {
        S.currentDistrict = evJumpD;
        renderHeader();
      }
      focusEvent(true);
      showModal(htmlStreetEv(), 'ev');
      return;
    }
    if (act === 'do-ev' && S.streetEvent) {
      var ev2 = S.streetEvent, ch = b.getAttribute('data-c') === 'a' ? ev2.a : ev2.b;
      var rg2 = Math.max(5, getBaseGps()), cost2 = Math.round(rg2 * (ch.costSec || 0));
      if (S.gold < cost2) return;
      var gain2 = Math.round(rg2 * ch.gainSec);
      S.gold = S.gold - cost2 + gain2;
      S.vouchers += ch.voucher || 0;
      S.intelCards += ch.intel || 0;
      S.relicBoxes += ch.relicBox || 0;
      if (ch.giftId) S.gifts[ch.giftId] = (S.gifts[ch.giftId] || 0) + 1;
      S.streetEvent = null; S.nextEventAt = Date.now() + randInt(28, 65) * 1000;
      addFever(ch.fever || 25);
      var seItems = [];
      if (gain2 > 0) seItems.push({ kind: 'gold', icon: '🪙', val: '+' + fmt(gain2), num: gain2, fmt: 'gold', label: '事件收益' });
      if (ch.voucher) seItems.push({ kind: 'item', icon: '🎟️', val: '×' + ch.voucher, label: '刮卡礼券' });
      if (ch.intel) seItems.push({ kind: 'item', icon: '🕵️', val: '×' + ch.intel, label: '尽调卡' });
      if (ch.relicBox) seItems.push({ kind: 'item', icon: '🏺', val: '×' + ch.relicBox, label: '奇物盲盒' });
      if (ch.giftId) seItems.push({ kind: 'item', icon: '🎁', val: '×1', label: '秘书伴手礼' });
      seItems.push({ kind: 'fever', icon: '🔥', val: '+' + (ch.fever || 25) + '%', label: '街区热力' });
      hideModal(); save(); renderHeader();   // 需求 ⑩：退一层回到上一层页面，不再回主街
      showRewardBurst({
        badge: ev2.icon || '📸',
        title: ev2.title,
        sub: ch.res,
        tier: 2,
        items: seItems
      });
    }
  }

  function finishScratch() {
    var sc = S.scratch;
    if (!sc || sc.settled) return;
    sc.settled = true;
    var fd = sc.dia * sc.mult, fg = sc.gold * sc.mult;
    if (sc.bombed) { fd = Math.floor(fd * 0.5); fg = Math.floor(fg * 0.5); }
    S.diamonds += fd; S.gold += fg;
    var msg = '📡 九宫探宝结算：+' + fd + ' 💎 · +' + fmt(fg) + '金' + (sc.bombed ? ' (第4刮踩雷减半!)' : '');
    S.lottoLog.unshift(msg);
    var scItems = [];
    if (fd > 0) scItems.push({ kind: 'dia', icon: '💎', val: '+' + fd, num: fd, label: '星钻收获' });
    if (fg > 0) scItems.push({ kind: 'gold', icon: '🪙', val: '+' + fmt(fg), num: fg, fmt: 'gold', label: '金币收获' });
    if (scItems.length) {
      showRewardBurst({
        badge: sc.bombed ? '💥' : (fd >= 10 ? '💎' : '📡'),
        title: sc.bombed ? '踩雷减半结算！' : '九宫雷达探宝结算！',
        sub: sc.bombed ? '第 4 刮触发陷阱，收益折半落袋' : (sc.mult > 1 ? '⚡ 触发 ×2 增幅翻倍大奖！' : '战利品已全部收入囊中'),
        tier: fd >= 10 ? 3 : 2,
        items: scItems
      });
    } else {
      toast(msg, 0);
    }
  }

  // ==================== 打开 / 关闭 / 离线收益 / 安卓返回键 ====================
  function open() {
    if (saveBlocked) {
      if(w.GameSound)w.GameSound.sfx('mistake');
      toast('商业街存档格式无法识别。已保留原文件，请检查版本后再试。');
      return;
    }
    ensureLayer();
    if (opened) return;
    var now = Date.now();
    opened = true;
    playSfx('enter');
    clearTimeout(openT); openT = 0;
    clearTimeout(closeT); closeT = 0;
    clearTimeout(enterT); enterT = 0;
    startTimers();
    layer.hidden = false;
    layer.classList.add('ty-entering');
    enterT = setTimeout(function () { enterT = 0; if (layer) layer.classList.remove('ty-entering'); }, 310);
    doc.body.classList.add('tycoon-open');
    doc.body.classList.add('ty-open');
    var rep = settleBackgroundTime(now, false);
    var cvs = doc.getElementById('tyStreetCanvas');
    if (cvs) {
      stage.mount(cvs, function () { return S; });
      cvs.onclick = onCanvasTap;
    }
    var vp = doc.getElementById('tyWorldViewport');
    if (vp) {
      var upcoming = D.SHOPS.find(function (sh) { return sh.district === S.currentDistrict && !S.shops[sh.id].owned; });
      if (upcoming) focusShop(upcoming.id);
      else focusBridge();
    }
    renderHeader();
    renderBody();
    openT = setTimeout(function () { openT = 0; if (layer && opened) layer.classList.remove('out'); }, 16);
    if (rep && rep.awaySec >= 15 && (rep.offGold > 0 || rep.offDia > 0 || rep.refilled > 0 || rep.doneExps > 0 || rep.pitchDone)) {
      var extras = [];
      if (rep.offDia > 0) extras.push('💎 盈利持股股东分红 +' + rep.offDia + ' 星钻');
      if (rep.refilled > 0) extras.push('🎫 刮刮乐自动补货 +' + rep.refilled + ' 张');
      if (rep.doneExps > 0) extras.push('🛵 ' + rep.doneExps + ' 支远征小队已满载归来！');
      if (rep.pitchDone) extras.push('🚀 创投路演项目已孵化完毕可结算！');
      S.lastTickAt = now;
      showModal(
        '<div class="ty-sec-title"><span>🌙 秘书娘的后台/离线收益账本</span><button class="ty-btn sm tonal" data-ty="m-close">✕</button></div>' +
        '<p style="margin:0;font-size:13px;line-height:1.5;">“店长欢迎回来♡ 后台挂机的 <b>' + esc(fmtAway(rep.awaySec)) + '</b> 里，商业街按 <b>' + rep.effPct + '% 满速</b>运转（最长支持离线 ' + rep.maxHours + ' 小时）！”</p>' +
        (rep.offGold > 0 ? '<div style="font-size:22px;font-weight:900;color:#d97706;text-align:center;padding:6px 0;">🪙 后台进账 +' + fmt(rep.offGold) + ' 金币</div>' : '') +
        (extras.length ? '<div class="ty-subbox amber" style="line-height:1.65;">' + extras.map(esc).join('<br>') + '</div>' : '') +
        '<button class="ty-btn pink" data-ty="m-close">开心收下全部收益！</button>',
        'ledger'
      );
    }
  }

  // 监听手机切后台/锁屏/切回前台，立刻存档并按真实流逝时间 100% 补发收益
  doc.addEventListener('visibilitychange', function () {
    if (doc.hidden) {
      if (opened) save();
    } else if (opened) {
      settleBackgroundTime(Date.now(), true);
      renderHeader();
      renderBody();
    }
  });
  function saveOnExit() { if (opened) save(); }
  w.addEventListener('pagehide', saveOnExit);
  w.addEventListener('beforeunload', saveOnExit);

  var prevResume = w.__onResume;
  w.__onResume = function () {
    if (prevResume) try { prevResume.apply(w, arguments); } catch (e) {}
    if (opened) {
      settleBackgroundTime(Date.now(), true);
      renderHeader();
      renderBody();
    }
  };

  function close() {
    cancelBatch();
    closeAllPages();
    if (!opened) return;
    if (w.TycoonPlay) w.TycoonPlay.close();
    cancelBatch();
    opened = false;
    if(w.GameSound)w.GameSound.hush();
    // 第 6 条：open() 里 16ms 的定时器必须在这里取消，否则会把刚加上的 'out' 抹掉
    clearTimeout(openT); openT = 0;
    clearTimeout(enterT); enterT = 0;
    if (layer) layer.classList.remove('ty-entering');
    stopTimers();
    closeAllPages();
    killGhost();
    var bMask = doc.getElementById('tyBurstMask');
    if (bMask && bMask.parentNode) bMask.parentNode.removeChild(bMask);
    var gSt = doc.getElementById('tyGachaStage');
    if (gSt && gSt.parentNode) gSt.parentNode.removeChild(gSt);
    stage.unmount();
    save();
    layer.classList.add('out');
    clearTimeout(closeT);
    closeT = setTimeout(function () {
      closeT = 0;
      if (layer && !opened) {
        layer.hidden = true;
        layer.classList.remove('out');
        doc.body.classList.remove('tycoon-open');
        doc.body.classList.remove('ty-open');
      }
    }, 180);
  }

  function handleBack() {
    if (!opened) return false;
    if (w.TycoonPlay && w.TycoonPlay.handleBack()) return true;
    if (cancelBatch()) return true;
    if (backModalLayer()) return true;
    close();
    return true;
  }

  if (w.BackDispatcher) w.BackDispatcher.register('tycoon', function () {
    return !!(opened && handleBack());
  }, 800);

  w.Tycoon = {
    open: open,
    close: close,
    isOpen: function () { return !!(layer && !layer.hidden); },   // P2-22：改 DOM 判据，退场 180ms 窗内 anyLayerOpen() 不再漏判
    handleBack: handleBack,
    persist: save,
    getOwnedCards: getOwnedCards,
    resumeStreet: function () { if (opened) { stage.resume(); patchTop(); } },
    state: function () { return S; }
  };
})(window);
