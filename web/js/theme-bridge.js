/* theme-bridge.js — 主题变量计算与原生调色板同步（Chrome 91 兼容） */
(function (w, d) {
  'use strict';
  var lastKey = '';
  var lastPalette = null;
  var timer = null;
  var obs = null;

  function normHex(c) {
    if (!c) return '';
    c = String(c).replace(/^\s+|\s+$/g, '');
    if (c.charAt(0) !== '#') return c;
    if (c.length === 4) return ('#' + c[1] + c[1] + c[2] + c[2] + c[3] + c[3]).toUpperCase();
    return c.toUpperCase();
  }
  function parseRgb(c) {
    if (!c) return null;
    c = String(c).replace(/^\s+|\s+$/g, '');
    var m;
    if (c.charAt(0) === '#') {
      var h = c.slice(1);
      if (h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
      if (h.length !== 6) return null;
      var n = parseInt(h, 16);
      if (isNaN(n)) return null;
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(c);
    if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
    return null;
  }
  function toHex(rgb) {
    function p(v) { var s = Math.max(0, Math.min(255, Math.round(v))).toString(16); return s.length < 2 ? '0' + s : s; }
    return ('#' + p(rgb[0]) + p(rgb[1]) + p(rgb[2])).toUpperCase();
  }
  function parseRgba(c) {
    if (!c) return null;
    c = String(c).replace(/^\s+|\s+$/g, '');
    var m = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)(?:\s*(?:,|\/)\s*([\d.]+)%?)?/i.exec(c);
    if (m) {
      var a = m[4] === undefined ? 1 : parseFloat(m[4]);
      if (m[0].indexOf('%') >= 0 && m[4] !== undefined) a = a / 100;
      a = Math.max(0, Math.min(1, a));
      return [Number(m[1]), Number(m[2]), Number(m[3]), a];
    }
    var rgb = parseRgb(c);
    return rgb ? [rgb[0], rgb[1], rgb[2], 1] : null;
  }
  function mixOver(fg, alpha, bgRgb) {
    var b = bgRgb || [255, 255, 255];
    var a = alpha === undefined ? 1 : alpha;
    return [fg[0] * a + b[0] * (1 - a), fg[1] * a + b[1] * (1 - a), fg[2] * a + b[2] * (1 - a)];
  }
  function toOpaqueHex(c, baseHex) {
    var rgba = parseRgba(c);
    if (!rgba) {
      var b0 = parseRgb(baseHex);
      return b0 ? toHex(b0) : '#000000';
    }
    if (rgba[3] >= 0.999) return toHex(rgba);
    return toHex(mixOver(rgba, rgba[3], parseRgb(baseHex)));
  }
  function toNativePalette(pal) {
    var p = pal || compute();
    var bg = toOpaqueHex(p.bg || p.background || p.surface, p.dark ? '#1A1715' : '#F8F4EE');
    var surface = toOpaqueHex(p.surface || p.surface2 || p.bg, bg);
    var surface2 = toOpaqueHex(p.surface2 || p.surface, bg);
    var brand = toOpaqueHex(p.brand || p.brandSolid, surface);
    return {
      dark: !!p.dark,
      brand: brand,
      accent: toOpaqueHex(p.accent || p.brand, surface),
      brandSolid: toOpaqueHex(p.brandSolid || p.brand, surface),
      onBrand: toOpaqueHex(p.onBrand, '#FFFFFF'),
      brandSoft: toOpaqueHex(p.brandSoft || brand, surface),
      tint: toOpaqueHex(p.tint || brand, surface),
      ink: toOpaqueHex(p.ink || p.text, surface),
      text: toOpaqueHex(p.text || p.ink, surface),
      inkSecondary: toOpaqueHex(p.inkSecondary || p.text || p.ink, surface),
      bg: bg,
      background: toOpaqueHex(p.background || p.bg, bg),
      surface: surface,
      surface2: surface2,
      mask: toOpaqueHex(p.mask, bg)
    };
  }
  function relLum(rgb) {
    var a = [];
    for (var i = 0; i < 3; i++) {
      var v = rgb[i] / 255;
      a.push(v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    }
    return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
  }
  function contrastHex(a, b) {
    var ra = parseRgb(a), rb = parseRgb(b);
    if (!ra || !rb) return 0;
    var la = relLum(ra), lb = relLum(rb);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  function solidForWhite(brand) {
    var rgb = parseRgb(brand);
    if (!rgb) return { solid: '#C93B2B', on: '#FFFFFF' };
    if (contrastHex(brand, '#FFFFFF') >= 4.5) return { solid: toHex(rgb), on: '#FFFFFF' };
    if (contrastHex(brand, '#1F1B18') >= 4.5) return { solid: toHex(rgb), on: '#1F1B18' };
    for (var k = 0; k < 24; k++) {
      rgb = [rgb[0] * 0.92, rgb[1] * 0.92, rgb[2] * 0.92];
      if (contrastHex(toHex(rgb), '#FFFFFF') >= 4.5) return { solid: toHex(rgb), on: '#FFFFFF' };
    }
    return { solid: '#C93B2B', on: '#FFFFFF' };
  }
  function hexToRgba(c, a) {
    var rgb = parseRgb(c);
    if (!rgb) return 'rgba(201,59,43,' + a + ')';
    return 'rgba(' + Math.round(rgb[0]) + ',' + Math.round(rgb[1]) + ',' + Math.round(rgb[2]) + ',' + a + ')';
  }
  function varOf(cs, name, fallback) {
    var v = (cs.getPropertyValue(name) || '').replace(/^\s+|\s+$/g, '');
    return v || fallback;
  }
  function compute() {
    var cs = w.getComputedStyle(d.documentElement);
    var dark = d.documentElement.getAttribute('data-theme') === 'dark';
    var brand = normHex(varOf(cs, '--zhu', '#C93B2B'));
    if (brand.indexOf('rgb') === 0) { var p0 = parseRgb(brand); if (p0) brand = toHex(p0); }
    if (brand.charAt(0) !== '#' && brand.indexOf('rgb') !== 0) brand = '#C93B2B';
    var ink = varOf(cs, '--ink', '#1F1B18');
    var bg = varOf(cs, '--paper', '#F5F1E8');
    var surface = varOf(cs, '--surface', '#FFFFFF');
    var surface2 = varOf(cs, '--surface-2', '#F0EBE0');
    var ink2 = varOf(cs, '--ink2', '#5A5249');
    var solidTok = varOf(cs, '--c-brand-solid', '');
    var pair;
    if (/^#[0-9a-fA-F]{6}$/.test(solidTok)) {
      pair = { solid: solidTok.toUpperCase(), on: normHex(varOf(cs, '--c-on-brand', '#FFFFFF')) };
    } else {
      pair = solidForWhite(brand);
    }
    return {
      dark: dark,
      brand: brand,
      accent: brand,
      brandSolid: pair.solid,
      onBrand: pair.on,
      brandSoft: hexToRgba(brand, dark ? 0.16 : 0.10),
      tint: hexToRgba(brand, 0.18),
      ink: ink,
      text: ink,
      inkSecondary: ink2,
      bg: bg,
      background: bg,
      surface: surface,
      surface2: surface2,
      mask: varOf(cs, '--mask', 'rgba(24,20,17,.46)')
    };
  }
  function sync() {
    var pal = compute();
    var key = JSON.stringify(pal);
    lastPalette = pal;
    if (key !== lastKey) {
      lastKey = key;
      try {
        if (w.Native && typeof w.Native.setThemePalette === 'function') {
          w.Native.setThemePalette(JSON.stringify(toNativePalette(pal)));
        }
      } catch (e) {}
    }
    return pal;
  }
  function scheduleSync() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(function () { timer = null; sync(); }, 40);
  }
  function startObserver() {
    if (obs || !w.MutationObserver) return;
    obs = new w.MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        var m = muts[i];
        if (m.type === 'attributes') { scheduleSync(); return; }
        var t = m.target;
        if (t && (t.id === 'modStyle' || t.id === 'appTheme' || (t.parentNode && t.parentNode.id === 'modStyle'))) {
          scheduleSync();
          return;
        }
      }
    });
    obs.observe(d.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-app-theme', 'class', 'style'] });
    var ms = d.getElementById('modStyle');
    if (ms) obs.observe(ms, { childList: true, subtree: true, characterData: true });
  }
  w.ThemeBridge = {
    sync: sync,
    current: function () { return lastPalette || compute(); },
    hexToRgba: hexToRgba,
    contrast: contrastHex,
    toNativePalette: toNativePalette
  };
  startObserver();
  sync();
})(window, document);
