/* game-packskin.js — 厂家专属卡包皮肤（需求 8）
 *
 * 只做三件事：给卡包节点挂 .vs-<slug> 类、写 --vs-brand / --vs-accent 两个 CSS 变量、
 * 把 .gp-art / .gp-sp-art 里的袋身图换成该厂家的专属包身（assets/pack/body|thumb/pack-v-<slug>.webp）。
 * 配色本体全在 web/css/game-packskin.css 里按 .vs-<slug> 写死，这里不拼样式、不改 DOM 结构
 * （#gpPack 的直接子元素一个都不加，PK_SLABS 的三层 slab 不受影响）。
 *
 * 厂商来源（#gpPack 上没有 data-vendor，只能推断；推断不出来就一个类都不挂）：
 *   1) 调用方显式传入；2) 节点自己的 data-vendor；3) 主卡包 .gp-face-pack b 的文案「<厂商> 卡包」；
 *   4) 圆章里 .gp-cv-logo 的文件名反查 window.LOGOS；5) 架子上当前选中的 .gp-sp.on[data-vendor]。
 * 任何一步失败 / 该厂商没有专属图 → 不挂类、不换图：袋口退回 game-tear.css 的 .gp-pack.t-v 通用配色，
 * 包身退回 pack-v.webp，绝不出现空皮肤，也不抛错。
 *
 * 硬约束：ES2019 —— 只用 var / function / 字符串拼接；不写箭头函数、块级声明、模板串、可选链、
 * 展开运算符、空值合并、类字段；只写 CSS 变量与 img 的 src，不动撕封条的任何时序。
 */
(function (w) {
  'use strict';

  var SKINS = {
    openai: {
      vendor: 'OpenAI',
      tag: 'OPENAI',
      brand: '#1f1f1f',
      accent: '#10a37f',
      body: 'assets/pack/body/pack-v-openai.webp',
      thumb: 'assets/pack/thumb/pack-v-openai.webp',
      pk: ['#e2e8f0', '#1e293b', '#0b1120'],
      ts: {
        c1: '#e2e8f0', c2: '#94a3b8', c3: '#1e293b',
        c4: '#475569', foil: '#0f172a', hi: 'rgba(248,250,252,.98)',
        hi2: 'rgba(226,232,240,.9)', hi3: 'rgba(226,232,240,.45)', lo: 'rgba(0,0,0,.62)',
        wra: 'rgba(226,232,240,.5)', wrb: 'rgba(0,0,0,.4)', dash: 'rgba(0,0,0,.6)',
        labbg: 'rgba(15,23,42,.92)', labink: '#f8fafc', chipbg: '#0f172a',
        chipink: '#f8fafc', arw: '#10a37f', dust: 'rgba(148,163,184,.95)',
        e1: 'rgba(2,6,23,.82)', e2: 'rgba(15,23,42,.66)', edge: 'rgba(148,163,184,.6)',
        tagbg: '#0f172a', tagink: '#f8fafc'
      }
    },
    anthropic: {
      vendor: 'Anthropic',
      tag: 'ANTHROPIC',
      brand: '#cc785c',
      accent: '#431407',
      body: 'assets/pack/body/pack-v-anthropic.webp',
      thumb: 'assets/pack/thumb/pack-v-anthropic.webp',
      pk: ['#fde8d7', '#cc785c', '#7c2d12'],
      ts: {
        c1: '#fde8d7', c2: '#f0b08a', c3: '#cc785c',
        c4: '#e8a583', foil: '#b4532f', hi: 'rgba(255,247,237,.98)',
        hi2: 'rgba(254,235,213,.9)', hi3: 'rgba(255,247,237,.5)', lo: 'rgba(124,45,18,.5)',
        wra: 'rgba(254,235,213,.55)', wrb: 'rgba(124,45,18,.3)', dash: 'rgba(124,45,18,.6)',
        labbg: 'rgba(124,45,18,.92)', labink: '#fff7ed', chipbg: '#7c2d12',
        chipink: '#fff7ed', arw: '#431407', dust: 'rgba(240,176,138,.95)',
        e1: 'rgba(124,45,18,.8)', e2: 'rgba(154,52,18,.62)', edge: 'rgba(240,176,138,.62)',
        tagbg: '#7c2d12', tagink: '#fff7ed'
      }
    },
    google: {
      vendor: 'Google',
      tag: 'GOOGLE',
      brand: '#34A853',
      accent: '#c5221f',
      body: 'assets/pack/body/pack-v-google.webp',
      thumb: 'assets/pack/thumb/pack-v-google.webp',
      pk: ['#ffffff', '#e8eaed', '#202124'],
      ts: {
        c1: '#ffffff', c2: '#f1f5f9', c3: '#dbeafe',
        c4: '#f8fafc', foil: '#e8eaed', hi: 'rgba(255,255,255,.98)',
        hi2: 'rgba(241,245,249,.9)', hi3: 'rgba(255,255,255,.6)', lo: 'rgba(32,33,36,.35)',
        wra: 'rgba(255,255,255,.6)', wrb: 'rgba(32,33,36,.22)', dash: 'rgba(32,33,36,.55)',
        labbg: 'rgba(32,33,36,.9)', labink: '#ffffff', chipbg: '#202124',
        chipink: '#ffffff', arw: '#c5221f', dust: 'rgba(232,234,237,.95)',
        e1: 'rgba(32,33,36,.74)', e2: 'rgba(60,64,67,.52)', edge: 'rgba(232,234,237,.7)',
        tagbg: '#1a73e8', tagink: '#ffffff'
      }
    },
    deepseek: {
      vendor: 'DeepSeek',
      tag: 'DEEPSEEK',
      brand: '#2243e6',
      accent: '#7dd3fc',
      body: 'assets/pack/body/pack-v-deepseek.webp',
      thumb: 'assets/pack/thumb/pack-v-deepseek.webp',
      pk: ['#60a5fa', '#1e3a8a', '#0b1f6b'],
      ts: {
        c1: '#60a5fa', c2: '#2563eb', c3: '#1e3a8a',
        c4: '#1d4ed8', foil: '#1e3a8a', hi: 'rgba(219,234,254,.98)',
        hi2: 'rgba(191,219,254,.9)', hi3: 'rgba(191,219,254,.5)', lo: 'rgba(8,20,60,.55)',
        wra: 'rgba(191,219,254,.5)', wrb: 'rgba(8,20,60,.35)', dash: 'rgba(8,20,60,.6)',
        labbg: 'rgba(10,24,80,.92)', labink: '#eff6ff', chipbg: '#0b1f6b',
        chipink: '#eff6ff', arw: '#7dd3fc', dust: 'rgba(96,165,250,.95)',
        e1: 'rgba(8,20,60,.82)', e2: 'rgba(10,30,90,.64)', edge: 'rgba(96,165,250,.6)',
        tagbg: '#0b1f6b', tagink: '#eff6ff'
      }
    },
    alibaba: {
      vendor: 'Alibaba',
      tag: 'ALIBABA',
      brand: '#ff7018',
      accent: '#431407',
      body: 'assets/pack/body/pack-v-alibaba.webp',
      thumb: 'assets/pack/thumb/pack-v-alibaba.webp',
      pk: ['#ffb066', '#ff7018', '#7c2d12'],
      ts: {
        c1: '#fff1e0', c2: '#ffb066', c3: '#ff7018',
        c4: '#ff9a4d', foil: '#c2410c', hi: 'rgba(255,247,237,.98)',
        hi2: 'rgba(255,237,213,.9)', hi3: 'rgba(255,237,213,.5)', lo: 'rgba(124,45,18,.5)',
        wra: 'rgba(255,237,213,.55)', wrb: 'rgba(124,45,18,.3)', dash: 'rgba(124,45,18,.6)',
        labbg: 'rgba(124,45,18,.92)', labink: '#fff7ed', chipbg: '#7c2d12',
        chipink: '#fff7ed', arw: '#431407', dust: 'rgba(255,154,77,.95)',
        e1: 'rgba(124,45,18,.8)', e2: 'rgba(154,52,18,.62)', edge: 'rgba(255,154,77,.62)',
        tagbg: '#7c2d12', tagink: '#fff7ed'
      }
    },
    bytedance: {
      vendor: 'ByteDance Seed',
      tag: 'BYTEDANCE',
      brand: '#3c8bff',
      accent: '#082f49',
      body: 'assets/pack/body/pack-v-bytedance.webp',
      thumb: 'assets/pack/thumb/pack-v-bytedance.webp',
      pk: ['#7dd3fc', '#0ea5e9', '#0c4a6e'],
      ts: {
        c1: '#e0f7fe', c2: '#7dd3fc', c3: '#0ea5e9',
        c4: '#38bdf8', foil: '#0284c7', hi: 'rgba(240,249,255,.98)',
        hi2: 'rgba(224,242,254,.9)', hi3: 'rgba(224,242,254,.5)', lo: 'rgba(12,74,110,.5)',
        wra: 'rgba(224,242,254,.55)', wrb: 'rgba(12,74,110,.3)', dash: 'rgba(12,74,110,.6)',
        labbg: 'rgba(8,47,73,.92)', labink: '#f0f9ff', chipbg: '#0c4a6e',
        chipink: '#f0f9ff', arw: '#082f49', dust: 'rgba(56,189,248,.95)',
        e1: 'rgba(8,47,73,.8)', e2: 'rgba(12,74,110,.62)', edge: 'rgba(125,211,252,.6)',
        tagbg: '#0c4a6e', tagink: '#f0f9ff'
      }
    },
    microsoft: {
      vendor: 'Microsoft',
      tag: 'MICROSOFT',
      brand: '#0078D5',
      accent: '#f0f8ff',
      body: 'assets/pack/body/pack-v-microsoft.webp',
      thumb: 'assets/pack/thumb/pack-v-microsoft.webp',
      pk: ['#7ab8f5', '#0078d5', '#00204a'],
      ts: {
        c1: '#e6f2ff', c2: '#7ab8f5', c3: '#0078d5',
        c4: '#3b9be8', foil: '#005a9e', hi: 'rgba(240,248,255,.98)',
        hi2: 'rgba(214,235,255,.9)', hi3: 'rgba(214,235,255,.5)', lo: 'rgba(0,40,85,.5)',
        wra: 'rgba(214,235,255,.55)', wrb: 'rgba(0,40,85,.3)', dash: 'rgba(0,40,85,.6)',
        labbg: 'rgba(0,32,74,.92)', labink: '#f0f8ff', chipbg: '#00204a',
        chipink: '#f0f8ff', arw: '#f0f8ff', dust: 'rgba(58,155,232,.95)',
        e1: 'rgba(0,32,74,.8)', e2: 'rgba(0,50,105,.62)', edge: 'rgba(122,184,245,.6)',
        tagbg: '#00204a', tagink: '#f0f8ff'
      }
    }
  };

  /* 厂商名归一化后的别名：同一个家族的不同写法（Bytedance / ByteDance Seed / Doubao …）落到同一套皮肤 */
  var ALIAS = {
    'openai': 'openai', 'open-ai': 'openai', 'chatgpt': 'openai',
    'anthropic': 'anthropic', 'claude': 'anthropic',
    'google': 'google', 'deepmind': 'google', 'gemini': 'google',
    'deepseek': 'deepseek',
    'alibaba': 'alibaba', 'alibaba-ath': 'alibaba', 'qwen': 'alibaba',
    'bytedance': 'bytedance', 'bytedance-seed': 'bytedance', 'doubao': 'bytedance',
    'microsoft': 'microsoft', 'microsoft-ai': 'microsoft', 'azure': 'microsoft'
  };

  var VARS = ['--vs-brand', '--vs-accent'];
  /* 通用袋身 / 缩略图：没有任何厂家皮肤时 game.js 自己给的也是这两张，回落时用它们把上一套厂家的图换掉 */
  var GENERIC_BODY = 'assets/pack/body/pack-v.webp';
  var GENERIC_THUMB = 'assets/pack/thumb/pack-v.webp';

  function norm(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  /** 厂商名 → 皮肤 slug；没有专属图就返回空串（调用方据此回落通用皮肤）。 */
  function slugOf(vendor) {
    var k = norm(vendor);
    if (!k) return '';
    if (SKINS[k]) return k;
    return ALIAS[k] || '';
  }

  /** 厂商调色板（与 game-packskin.css 的 .vs-<slug> 一一对应）；没有专属皮肤返回 null。 */
  function palette(vendor) {
    var s = slugOf(vendor);
    return s ? SKINS[s] : null;
  }

  /** 把节点上可能残留的上一套皮肤摘干净（只摘自己写的东西，别人的 inline 变量一个都不碰）。 */
  function clearPack(el) {
    if (!el) return;
    var i, k;
    if (el.style && el.style.removeProperty) {
      for (i = 0; i < VARS.length; i++) el.style.removeProperty(VARS[i]);
    }
    if (el.classList && el.classList.remove) {
      for (k in SKINS) { if (el.classList.contains('vs-' + k)) el.classList.remove('vs-' + k); }
    }
    if (el.removeAttribute && el.getAttribute('data-vs')) el.removeAttribute('data-vs');
  }

  /** 节点上的包型：.gp-pack 上的 t-basic / t-sr / t-ssr / t-ur / t-v。 */
  function typeOf(el) {
    if (!el || !el.className) return '';
    var m = /(^|\s)t-([a-z0-9]+)(\s|$)/.exec(String(el.className));
    return m ? m[2] : '';
  }

  /** #gpPack 上没有 data-vendor，只能从 DOM 推断当前厂商；推断不出来返回空串。 */
  function inferVendor(el) {
    var v = '';
    if (!el) return v;
    if (el.getAttribute) { v = el.getAttribute('data-vendor') || ''; if (v) return v; }
    var doc = el.ownerDocument || w.document;
    /* 主卡包底部大标题：<厂商> 卡包 */
    var fb = el.querySelector ? el.querySelector('.gp-face-pack b') : null;
    if (fb) {
      v = String(fb.textContent || '').replace(/\s*卡包\s*$/, '').replace(/^\s+|\s+$/g, '');
      if (v && v.length <= 40) return v;
    }
    /* 圆章里的 logo 文件名反查厂商 */
    var lg = el.querySelector ? el.querySelector('.gp-cv-logo') : null;
    if (lg && w.LOGOS) {
      var src = String(lg.getAttribute('src') || '').split('/').pop();
      for (var name in w.LOGOS) { if (w.LOGOS[name] === src) return name; }
    }
    /* 架子上当前选中的那一格 */
    if (doc && doc.querySelector) {
      var on = doc.querySelector('.gp-shelf .gp-sp.on[data-vendor]');
      if (on) return on.getAttribute('data-vendor') || '';
    }
    return '';
  }

  /* 预载登记表：SETTLED[src] = true/false 表示已经探明这张图能不能加载；WAIT[src] 是还在等结果的回调。
   * 在飞的 Image 对象必须留在 PENDING 里强引用住 —— Chrome 会把没有任何引用的 Image 连同它
   * 没跑完的请求一起回收掉（实测表现为 [reqfail] … net::ERR_ABORTED，onload/onerror 永远不触发），
   * 厂家袋身就会静默不出现。探明结果后立刻从 PENDING 摘掉，不长期钉住解码后的位图。 */
  var SETTLED = {};
  var WAIT = {};
  var PENDING = [];

  function settle(src, ok, im) {
    if (SETTLED[src] === true || SETTLED[src] === false) return;
    SETTLED[src] = ok;
    var q = WAIT[src];
    WAIT[src] = null;
    if (im) {
      for (var i = 0; i < PENDING.length; i++) { if (PENDING[i] === im) { PENDING.splice(i, 1); break; } }
    }
    if (!q) return;
    for (var j = 0; j < q.length; j++) { try { q[j](ok); } catch (e) {} }
  }

  /** 探明 src 能不能加载：已知结果立刻回调（同步），未知就挂进 WAIT 并起一个强引用的探测请求。 */
  function ensure(src, cb) {
    if (!src) { cb(false); return; }
    var st = SETTLED[src];
    if (st === true || st === false) { cb(st); return; }
    var q = WAIT[src];
    if (q) { q.push(cb); return; }
    WAIT[src] = [cb];
    var im;
    try { im = new w.Image(); } catch (e) { settle(src, false, null); return; }
    PENDING.push(im);
    im.onload = function () { settle(src, true, im); };
    im.onerror = function () { settle(src, false, im); };
    try { im.src = src; } catch (e2) { settle(src, false, im); }
  }

  /** 换袋身图：先探明能不能加载再写 src，不闪；厂家图 404 就退回通用袋身，绝不留一块破图。 */
  function swapPhoto(host, src, fallback) {
    if (!host || !src || !host.querySelector) return;
    var doc = host.ownerDocument || w.document;
    var img = host.querySelector('img.gp-art-photo');
    if (!img) {
      img = doc.createElement('img');
      img.className = 'gp-art-photo';
      img.setAttribute('alt', '');
      if (host.firstChild) host.insertBefore(img, host.firstChild); else host.appendChild(img);
    }
    if (img.getAttribute('data-vs-src') === src) return;
    img.setAttribute('data-vs-src', src);
    /* game.js 写在标签上的 onerror 会把图直接藏掉；厂家图加载失败时要能退回通用袋身，这里换成自己的 */
    img.onerror = function () {
      if (fallback && img.getAttribute('data-vs-src') === src) {
        img.setAttribute('data-vs-src', fallback);
        img.src = fallback;
      } else {
        img.style.display = 'none';
      }
    };
    ensure(src, function (ok) {
      if (img.getAttribute('data-vs-src') !== src) return;   /* 期间又换包了 */
      if (ok) {
        img.src = src;
        img.style.display = '';
      } else if (fallback) {
        img.setAttribute('data-vs-src', fallback);
        img.src = fallback;
      }
    });
  }

  /**
   * 回落通用袋身：只有当前挂着的确实是某套厂家图时才换（data-vs-src 是 skin 自己写的标记）。
   * 普通包（basic / sr / ssr / ur）的袋身是 game.js 给的，这里一张图都不碰。
   */
  function resetPhoto(host, generic) {
    if (!host || !host.querySelector) return;
    var im = host.querySelector('img.gp-art-photo');
    if (!im) return;
    var cur = String(im.getAttribute('data-vs-src') || '');
    if (!cur || cur === generic) return;
    swapPhoto(host, generic, null);
  }

  /**
   * 给一个卡包节点挂厂家皮肤：写 --vs-brand / --vs-accent 两个 CSS 变量 + .vs-<slug> 类 + 换袋身图。
   * type 不是 'v'（基础 / SR / SSR / UR 包）或者厂商推断不出来 / 没有专属图 → 什么都不挂，返回 null。
   */
  function apply(packEl, type, vendor) {
    if (!packEl || !packEl.classList) return null;
    var ty = type || typeOf(packEl);
    var v = (vendor == null || vendor === '') ? inferVendor(packEl) : vendor;
    var slug = (ty && ty !== 'v') ? '' : slugOf(v);
    if (!slug) {
      clearPack(packEl);
      /* v 档没推断出厂商 / 该厂商没有专属图：袋身也必须退回通用图，不能留着上一套厂家的袋身 */
      if (!ty || ty === 'v') resetPhoto(packEl.querySelector ? packEl.querySelector('.gp-art') : null, GENERIC_BODY);
      return null;
    }
    var sk = SKINS[slug];
    if (packEl.getAttribute('data-vs') !== slug) {
      clearPack(packEl);
      packEl.classList.add('vs-' + slug);
      packEl.setAttribute('data-vs', slug);
      if (packEl.style && packEl.style.setProperty) {
        packEl.style.setProperty('--vs-brand', sk.brand);
        packEl.style.setProperty('--vs-accent', sk.accent);
      }
    }
    swapPhoto(packEl.querySelector('.gp-art'), sk.body, GENERIC_BODY);
    return sk;
  }

  /** 架子上带 data-vendor 的小卡包（.gp-sp-pack）逐个挂皮肤。 */
  function applyShelf(root) {
    var doc = root || w.document;
    if (!doc || !doc.querySelectorAll) return;
    var list = doc.querySelectorAll('.gp-shelf .gp-sp[data-vendor]');
    for (var i = 0; i < list.length; i++) {
      var sp = list[i];
      var pk = sp.querySelector('.gp-sp-pack');
      if (!pk) continue;
      var slug = slugOf(sp.getAttribute('data-vendor') || '');
      if (!slug) { clearPack(pk); resetPhoto(pk.querySelector('.gp-sp-art'), GENERIC_THUMB); continue; }
      var sk = SKINS[slug];
      if (pk.getAttribute('data-vs') !== slug) {
        clearPack(pk);
        pk.classList.add('vs-' + slug);
        pk.setAttribute('data-vs', slug);
        if (pk.style && pk.style.setProperty) {
          pk.style.setProperty('--vs-brand', sk.brand);
          pk.style.setProperty('--vs-accent', sk.accent);
        }
      }
      swapPhoto(pk.querySelector('.gp-sp-art'), sk.thumb, GENERIC_THUMB);
    }
  }

  /** 整页扫一遍：主卡包 + 架子。任何异常都吞掉，皮肤层绝不能把抽卡页搞挂。 */
  function scan() {
    try {
      var doc = w.document;
      if (!doc) return;
      var pk = doc.getElementById ? doc.getElementById('gpPack') : null;
      if (pk) apply(pk, typeOf(pk), '');
      applyShelf(doc);
    } catch (e) {}
  }

  /** 架子缩略图七个加起来 50KB 上下，开机就暖进缓存，换包时不闪。 */
  function preload() {
    try {
      var noop = function () {};
      for (var k in SKINS) { ensure(SKINS[k].thumb, noop); }
    } catch (e) {}
  }

  var pending = false;
  function kick() {
    if (pending) return;
    pending = true;
    var run = function () { pending = false; scan(); };
    if (w.requestAnimationFrame) w.requestAnimationFrame(run); else w.setTimeout(run, 16);
  }

  function boot() {
    scan();
    preload();
    if (!w.MutationObserver || !w.document) return;
    var doc = w.document;
    var target = doc.getElementById ? doc.getElementById('page') : null;
    var sub = false;
    if (!target) { target = doc.body; sub = true; }
    if (!target) return;
    /* game.js 的 viewGame() 每次整页重建 #page 的 innerHTML（换包、后台数据到达），这里跟着重扫 */
    var obs = new w.MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        if (muts[i].type === 'childList') { kick(); return; }
      }
    });
    obs.observe(target, { childList: true, subtree: sub });
  }

  w.GamePackSkin = { apply: apply, palette: palette, slugOf: slugOf, scan: scan, SKINS: SKINS };

  if (w.document && w.document.readyState === 'loading' && w.document.addEventListener) {
    w.document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
