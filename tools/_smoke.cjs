/* tools/_smoke.cjs — 抽卡模块浏览器冒烟（无原生桥：localStorage + 同步 XHR 垫片）。
 * 用法：在 run_code 里 const m = await import('file:///E:/apk/model-hub/tools/_smoke.cjs'); await m.run({...})
 * 视口 360x767 / dsf 3 / isMobile+hasTouch，与真机 WebView 一致。 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const pw = createRequire('C:/Users/xuyua/tools/pw-mcp/')('playwright');

const ROOT = 'E:/apk/model-hub';
const SHOTS = path.join(ROOT, 'shots');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.mp4': 'video/mp4',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff'
};

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p;
      try { p = decodeURIComponent(req.url.split('?')[0]); } catch (e) { p = req.url.split('?')[0]; }
      if (p === '/') p = '/web/index.html';
const ROOTN = path.resolve(ROOT);
      const f = path.resolve(ROOTN, '.' + p);
      if (f !== ROOTN && f.indexOf(ROOTN + path.sep) !== 0) { res.writeHead(403); res.end('forbidden'); return; }
      fs.readFile(f, (err, buf) => {
        if (err) { res.writeHead(404); res.end('404 ' + p); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(buf);
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

/* 注入的原生桥垫片：readFile/writeFile/deleteFile 走 localStorage['mh:'+name]，
 * readAsset 走同步 XHR（种子 JSON 从本地 http 服务读），http 立刻回 status:0（离线），
 * 其余属性返回返回 null 的函数 —— info() 返回 null → JSON.parse(null)=null → app.js:14 复现
 * 「Cannot read properties of null (reading 'night')」这条已知无害 PAGEERROR。 */
function shim() {
  var ls = window.localStorage;
  var seed = ls.getItem('mh:SEED');
  if (seed) ls.setItem('mh:game.json', seed);
  var sset = ls.getItem('mh:SEED:settings.json');
  if (sset) ls.setItem('mh:settings.json', sset);
  var NULLFN = function () { return null; };
  window.Native = new Proxy({}, {
    get: function (t, k) {
      if (k === 'readFile') return function (n) { var v = ls.getItem('mh:' + n); return v == null ? null : v; };
      if (k === 'writeFile') return function (n, v) { ls.setItem('mh:' + n, typeof v === 'string' ? v : JSON.stringify(v)); return true; };
      if (k === 'deleteFile') return function (n) { ls.removeItem('mh:' + n); return true; };
      if (k === 'readAsset') return function (n) {
        try {
          var x = new XMLHttpRequest();
          x.open('GET', '/' + String(n).replace(/^\/+/, ''), false);
          x.send(null);
          if (x.status >= 200 && x.status < 300) return x.responseText;
        } catch (e) {}
        return null;
      };
      if (k === 'http') return function (id) {
        setTimeout(function () {
          try { window.__nativeDone(id, JSON.stringify({ status: 0, error: 'offline-shim' })); } catch (e) {}
        }, 0);
        return null;
      };
      return NULLFN;
    }
  });
}

/* 页面内审计：可见可点元素里 w<32 或 h<32 的（复现 shots/audit-report.txt 的「触摸目标过小」口径） */
function auditSmall() {
  var sel = 'a,button,input,select,textarea,summary,[role="button"],[role="tab"],[data-seg],[data-book],' +
    '[data-ach],[data-rw],[data-shelf],[data-mem],[data-achg],[data-poolmore],[data-lvgift],[data-odds],' +
    '[data-timeclaim],[data-dclose],[data-achback],[data-skin]';
  var out = [];
  Array.prototype.forEach.call(document.querySelectorAll(sel), function (el) {
    var r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    var cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) === 0) return;
    if (el.closest('[hidden]')) return;
    if (r.width < 32 || r.height < 32) {
      out.push({
        tag: el.tagName.toLowerCase(),
        id: el.id || '',
        cls: (el.className && el.className.toString ? el.className.toString() : '').slice(0, 70),
        w: Math.round(r.width * 10) / 10,
        h: Math.round(r.height * 10) / 10,
        txt: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 18)
      });
    }
  });
  return out;
}

async function pe(page, sel, type, x, y) {
  await page.evaluate((a) => {
    var el = document.querySelector(a.sel);
    if (!el) throw new Error('no element ' + a.sel);
    var init = {
      bubbles: true, cancelable: true, composed: true,
      clientX: a.x, clientY: a.y, screenX: a.x, screenY: a.y,
      pointerId: 11, pointerType: 'touch', isPrimary: true,
      button: 0, buttons: a.type === 'pointerup' ? 0 : 1
    };
    el.dispatchEvent(new PointerEvent(a.type, init));
  }, { sel: sel, type: type, x: x, y: y });
}

function findChrome() {
  if (process.env.PW_CHROME && fs.existsSync(process.env.PW_CHROME)) return process.env.PW_CHROME;
  const cache = path.join(process.env.LOCALAPPDATA || 'C:\\Users\\xuyua\\AppData\\Local', 'ms-playwright');
  const shells = [], full = [];
  try {
    for (const d of fs.readdirSync(cache)) {
      if (/^chromium_headless_shell-/.test(d)) shells.push(path.join(cache, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'));
      else if (/^chromium-/.test(d)) full.push(path.join(cache, d, 'chrome-win64', 'chrome.exe'));
    }
  } catch (e) {}
  for (const c of shells.concat(full)) if (fs.existsSync(c)) return c;
  return undefined;
}

function pickShotDir(want) {
  const cands = [want, path.join(ROOT, 'shots'), 'E:/apk/.tmp/shots'].filter(Boolean);
  for (const d of cands) {
    try {
      fs.mkdirSync(d, { recursive: true });
      const f = path.join(d, '.probe-' + process.pid);
      fs.writeFileSync(f, 'x'); fs.unlinkSync(f);
      return d;
    } catch (e) {}
  }
  return null;
}

async function run(opts) {
  opts = opts || {};
  const tag = opts.tag || 'smoke';
  const shotDir = pickShotDir(opts.shotDir);
  const srv = await serve();
  const port = srv.address().port;
  const base = 'http://127.0.0.1:' + port + '/web/index.html';
  const exe = findChrome();
  const browser = await pw.chromium.launch({ headless: true, executablePath: exe });
  const ctx = await browser.newContext({
    viewport: { width: 360, height: 767 }, deviceScaleFactor: 3,
    isMobile: true, hasTouch: true, locale: 'zh-CN',
    userAgent: 'Mozilla/5.0 (Linux; Android 12; V1981A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.120 Mobile Safari/537.36'
  });
  await ctx.addInitScript(shim);
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push('[' + m.type() + '] ' + m.text().slice(0, 300)); });
  page.on('pageerror', (e) => {
    const st = (e.stack || '').split('\n');
    logs.push('[pageerror] ' + e.message + ' @ ' + (st[1] || '').trim().slice(0, 120));
  });
  page.on('response', (r) => { if (r.status() >= 400) logs.push('[http ' + r.status() + '] ' + r.url()); });
  page.on('requestfailed', (r) => { logs.push('[reqfail] ' + r.url() + ' ' + (((r.failure() || {}).errorText) || '')); });
  const rep = { base: base, exe: exe || '(playwright default)', shotDir: shotDir, shots: [] };
  const shot = async (name) => {
    if (!shotDir) return null;
    const f = path.join(shotDir, tag + '-' + name + '.png');
    try { await page.screenshot({ path: f }); rep.shots.push(f); } catch (e) { rep.shots.push('FAIL ' + name + ' ' + e.message); }
    return f;
  };
  const ev = (fn, arg) => page.evaluate(fn, arg);

  try {
    // ---------- A. 冷启动（全新存档） ----------
    const t0 = Date.now();
    await page.goto(base, { waitUntil: 'load' });
    rep.loadMs = Date.now() - t0;
    await page.waitForTimeout(700);
    rep.boot = await ev(() => ({
      title: document.title,
      theme: document.documentElement.getAttribute('data-theme'),
      tabs: Array.prototype.map.call(document.querySelectorAll('#tabs button'), (b) => b.getAttribute('data-tab') + ':' + b.textContent.trim()),
      infoNull: window.Core.info === null,
      sources: Object.keys(window.Core.sources).map((id) => {
        const s = window.Core.sources[id];
        return { id: id, origin: s.origin, hasData: !!s.data, err: s.error ? s.error.message : null };
      }),
      catalogSize: window.Game.catalogSize(),
      hasGame: typeof window.Game === 'object'
    }));
    await page.locator('#tabs [data-tab="game"]').tap();
    await page.waitForSelector('#gpPack', { timeout: 8000 });
    await page.waitForTimeout(500);
    rep.pack = await ev(() => {
      const c = window.Game.catalog();
      const hist = {}, pools = {};
      c.list.forEach((m) => { hist[m.rarity] = (hist[m.rarity] || 0) + 1; pools[m.pool] = (pools[m.pool] || 0) + 1; });
      const pk = document.querySelector('#gpPack');
      const r = pk.getBoundingClientRect();
      const pad = document.querySelector('.pad');
      const strip = document.querySelector('#gpPack .gp-strip');
      const sr = strip ? strip.getBoundingClientRect() : null;
      return {
        title: (document.querySelector('#title') || { textContent: null }).textContent,
        theme: document.documentElement.getAttribute('data-theme'),
        segs: Array.prototype.map.call(document.querySelectorAll('[data-seg]'), (b) => b.getAttribute('data-seg') + ':' + b.textContent.trim() + ':' + (b.classList.contains('on') ? 'on' : 'off')),
        catalog: { size: c.list.length, rarity: hist, pools: pools, poolDefs: (c.pools || []).map((p) => ({ id: p.id, name: p.name, n: Array.isArray(p.list) ? p.list.length : null })) },
        pack: { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, x: Math.round(r.x), y: Math.round(r.y), cls: pk.className, done: pk.getAttribute('data-done') },
        strip: sr ? { x: Math.round(sr.x), y: Math.round(sr.y), w: Math.round(sr.width), h: Math.round(sr.height) } : null,
        padScroll: pad ? { scrollWidth: pad.scrollWidth, clientWidth: pad.clientWidth } : null,
        docScroll: { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth },
        hud: (document.querySelector('.gp-hud') || {}).textContent ? document.querySelector('.gp-hud').textContent.replace(/\s+/g, ' ').trim().slice(0, 160) : null,
        shelf: Array.prototype.map.call(document.querySelectorAll('[data-shelf]'), (b) => b.getAttribute('data-shelf') + '/' + (b.getAttribute('data-vendor') || '') + ':' + b.textContent.replace(/\s+/g, ' ').trim().slice(0, 12)),
        oddsBtn: !!document.querySelector('[data-odds]'),
        small: (function () { return null; })()
      };
    });
    rep.pack.small = await ev(auditSmall);
    await shot('a-pack-fresh');

    // ---------- B. 按住蓄满开包 → 演出 → 翻面 → 详情 ----------
    const pb = await page.locator('#gpPack').boundingBox();
    const cx = Math.round(pb.x + pb.width / 2), cy = Math.round(pb.y + pb.height * 0.62);
    rep.gesture = { cx: cx, cy: cy, packW: Math.round(pb.width), packH: Math.round(pb.height) };
    const g0 = Date.now();
    await pe(page, '#gpPack', 'pointerdown', cx, cy);
    await page.waitForTimeout(1300);
    rep.gesture.charging = await ev(() => {
      const p = document.querySelector('#gpPack');
      return { cls: p.className, charge: p.style.getPropertyValue('--charge'), transform: p.style.transform };
    });
    await pe(page, '#gpPack', 'pointerup', cx, cy);
    await page.waitForSelector('#gpOv', { timeout: 6000 });
    rep.gesture.ovAfterMs = Date.now() - g0;
    rep.ov = await ev(() => {
      const ov = document.querySelector('#gpOv');
      const cards = Array.prototype.map.call(ov.querySelectorAll('.gp-card'), (b) => ({ cls: b.className, label: b.getAttribute('aria-label') }));
      return {
        cls: ov.className, cards: cards,
        tip: (document.querySelector('#gpTip') || {}).textContent,
        h3: (ov.querySelector('h3') || {}).textContent,
        domNodes: ov.querySelectorAll('*').length
      };
    });
    await shot('b-ov-back');
    await page.waitForSelector('#gpOv.landed', { timeout: 5000 });
    await ev(() => document.querySelector('#gpOv .gp-card').click());
    await page.waitForTimeout(900);
    rep.ov.flipped = await ev(() => {
      const ov = document.querySelector('#gpOv');
      const b = ov.querySelector('.gp-card');
      return { cls: b.className, tip: document.querySelector('#gpTip').textContent, ovCls: ov.className, nodes: ov.querySelectorAll('*').length };
    });
    await shot('b-ov-face');
    await ev(() => document.querySelector('#gpOv .gp-card').click());
    await page.waitForSelector('#gpDetail', { timeout: 4000 });
    await page.waitForTimeout(400);
    rep.detail = await ev(() => {
      const d = document.querySelector('#gpDetail');
      const card = d.querySelector('.gp-d-card');
      const r = card.getBoundingClientRect();
      return {
        cls: d.className,
        name: (d.querySelector('.gp-d-nm') || {}).textContent,
        score: (d.querySelector('.gp-d-score') || {}).textContent,
        meta: (d.querySelector('.gp-d-meta') || {}).textContent,
        rar: (d.querySelector('.gp-rar') || {}).textContent,
        kv: Array.prototype.map.call(d.querySelectorAll('.gp-d-kv div'), (x) => x.textContent.replace(/\s+/g, ' ').trim()),
        radar: !!d.querySelector('svg.gp-radar'),
        skins: d.querySelectorAll('.gp-d-skin').length,
        cardBox: { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y) },
        small: (function () {
          var out = [];
          Array.prototype.forEach.call(d.querySelectorAll('button,a,[data-skin],[data-dclose]'), function (el) {
            var q = el.getBoundingClientRect();
            if (q.width && q.height && (q.width < 32 || q.height < 32)) out.push({ cls: el.className.toString().slice(0, 50), w: Math.round(q.width), h: Math.round(q.height), txt: (el.textContent || '').trim().slice(0, 12) });
          });
          return out;
        })()
      };
    });
    await shot('b-detail');
    await ev(() => document.querySelector('#gpDetail [data-dclose]').click());
    await page.waitForTimeout(250);
    rep.detailClosed = await ev(() => !!document.getElementById('gpDetail'));
    // 叠牌模式：点空白处 = 切下一张，最后一张翻完再点才是收下。循环点到 ov 消失。
    rep.stack = await ev(() => {
      var ov = document.getElementById('gpOv');
      return { cls: ov.className, sheets: ov.querySelectorAll('.gp-stack-sheet').length,
               stage: ov.querySelector('.gp-cards').className, tip: document.querySelector('#gpTip').textContent };
    });
    await ev(() => document.getElementById('gpOv').click());
    await page.waitForTimeout(500);
    rep.stack.afterBlank = await ev(() => {
      var ov = document.getElementById('gpOv');
      var b = ov ? ov.querySelector('.gp-card') : null;
      return { ov: !!ov, cls: b ? b.className : null, i: b ? b.getAttribute('data-i') : null,
               sheets: ov ? ov.querySelectorAll('.gp-stack-sheet').length : 0, tip: document.querySelector('#gpTip') ? document.querySelector('#gpTip').textContent : null };
    });
    // 真实左右划：把当前这张往右甩出去
    await ev(() => {
      var ov = document.getElementById('gpOv');
      var b = ov.querySelector('.gp-card');
      var r = b.getBoundingClientRect();
      var x0 = Math.round(r.left + r.width / 2), y0 = Math.round(r.top + r.height / 2);
      window.__sw = { swiping: false, x: null };
      var mk = function (t, x, y) { return new PointerEvent(t, { pointerId: 77, pointerType: 'touch', isPrimary: true, button: 0, buttons: t === 'pointerup' ? 0 : 1, clientX: x, clientY: y, bubbles: true, cancelable: true }); };
      ov.dispatchEvent(mk('pointerdown', x0, y0));
      window.dispatchEvent(mk('pointermove', x0 + 40, y0 + 4));
      window.dispatchEvent(mk('pointermove', x0 + 120, y0 + 6));
      window.__sw.swiping = b.classList.contains('swiping');
      window.__sw.x = b.style.getPropertyValue('--swipe-x');
      window.dispatchEvent(mk('pointerup', x0 + 120, y0 + 6));
    });
    await page.waitForTimeout(600);
    rep.stack.afterSwipe = await ev(() => {
      var ov = document.getElementById('gpOv');
      var b = ov ? ov.querySelector('.gp-card') : null;
      return { ov: !!ov, swiping: window.__sw.swiping, swipeX: window.__sw.x,
               cls: b ? b.className : null, i: b ? b.getAttribute('data-i') : null,
               sheets: ov ? ov.querySelectorAll('.gp-stack-sheet').length : 0, tip: document.querySelector('#gpTip') ? document.querySelector('#gpTip').textContent : null };
    });
    // 一路点到收下（最多 16 次）
    for (let k = 0; k < 16; k++) {
      var still = await ev(() => !!document.getElementById('gpOv'));
      if (!still) break;
      await ev(() => { var o = document.getElementById('gpOv'); if (o) o.click(); });
      await page.waitForTimeout(120);
    }
    await page.waitForTimeout(600);
    rep.afterOpen = await ev(() => ({
      ov: !!document.getElementById('gpOv'),
      detail: !!document.getElementById('gpDetail'),
      save: (function () { try { return JSON.parse(localStorage.getItem('mh:game.json')); } catch (e) { return null; } })(),
      lvup: !!document.getElementById('gpLvUp')
    }));
    rep.afterOpen.save = rep.afterOpen.save ? {
      level: rep.afterOpen.save.level, cells: rep.afterOpen.save.cells, packs: rep.afterOpen.save.packs,
      drawn: rep.afterOpen.save.drawn, opens: rep.afterOpen.save.opens, counts: rep.afterOpen.save.counts,
      collected: Object.keys(rep.afterOpen.save.collected || {})
    } : null;
    await shot('b-after-open');

    // ---------- B2. 撕封条开包（tear 模式：pointerdown 落在 .gp-strip 上） ----------
    const sb = await page.locator('#gpPack .gp-strip').boundingBox();
    const tx0 = Math.round(sb.x + sb.width * 0.2), ty = Math.round(sb.y + sb.height / 2);
    rep.tear = { stripBox: { x: Math.round(sb.x), y: Math.round(sb.y), w: Math.round(sb.width), h: Math.round(sb.height) }, startX: tx0 };
    await pe(page, '#gpPack .gp-strip', 'pointerdown', tx0, ty);
    const tStep = Math.max(8, Math.round(pb.width / 9));   // 需要累计 >= 10*step = packWidth 才能撕满
    for (let i = 1; i <= 12; i++) {
      await pe(page, '#gpPack', 'pointermove', tx0 + i * tStep, ty);
      await page.waitForTimeout(30);
    }
    rep.tear.progress = await ev(() => {
      const p = document.querySelector('#gpPack');
      return { pl: p.style.getPropertyValue('--pl'), pr: p.style.getPropertyValue('--pr'), done: p.getAttribute('data-done'), cls: p.className };
    });
    await pe(page, '#gpPack', 'pointerup', tx0 + 12 * tStep, ty);
    await page.waitForTimeout(300);
    rep.tear.afterRelease = await ev(() => {
      const p = document.querySelector('#gpPack');
      return { done: p.getAttribute('data-done'), cls: p.className, ov: !!document.getElementById('gpOv') };
    });
    await page.waitForSelector('#gpOv', { timeout: 6000 }).catch(() => {});
    rep.tear.ovOpened = await ev(() => !!document.getElementById('gpOv'));
    if (rep.tear.ovOpened) {
      await page.waitForSelector('#gpOv.landed', { timeout: 5000 }).catch(() => {});
      await ev(() => document.querySelector('#gpOv .gp-card').click());
      await page.waitForTimeout(900);
      await shot('b2-tear-face');
      for (let k = 0; k < 16; k++) {
        var still2 = await ev(() => !!document.getElementById('gpOv'));
        if (!still2) break;
        await ev(() => { var o = document.getElementById('gpOv'); if (o) o.click(); });
        await page.waitForTimeout(120);
      }
      await page.waitForTimeout(500);
    }
    rep.tear.final = await ev(() => {
      const p = document.querySelector('#gpPack');
      let s = null; try { s = JSON.parse(localStorage.getItem('mh:game.json')); } catch (e) {}
      return { ov: !!document.getElementById('gpOv'), packCls: p ? p.className : null, done: p ? p.getAttribute('data-done') : null, packs: s && s.packs, opens: s && s.opens, drawn: s && s.drawn };
    });

    // ---------- C. 成就 / 奖励 seg ----------
    rep.ach = {};
    await page.locator('[data-seg="ach"]').tap();
    await page.waitForTimeout(400);
    rep.ach.top = await ev(() => ({
      groups: Array.prototype.map.call(document.querySelectorAll('[data-achg]'), (b) => b.getAttribute('data-achg') + ':' + b.textContent.replace(/\s+/g, ' ').trim().slice(0, 24)),
      rows: document.querySelectorAll('.gp-ach-row, .gp-achc, [data-ach], [data-mem]').length,
      small: null
    }));
    rep.ach.top.small = await ev(auditSmall);
    await shot('c-ach-top');
    const g = await ev(() => { const b = document.querySelector('[data-achg]'); return b ? b.getAttribute('data-achg') : null; });
    if (g) {
      await page.locator('[data-achg="' + g + '"]').tap();
      await page.waitForTimeout(400);
      rep.ach.group = await ev(() => ({
        gid: (function () { const b = document.querySelector('[data-achback]'); return b ? 'has-back' : 'no-back'; })(),
        rows: Array.prototype.map.call(document.querySelectorAll('[data-ach],[data-mem]'), (b) => (b.getAttribute('data-ach') || b.getAttribute('data-mem')) + ':' + b.textContent.replace(/\s+/g, ' ').trim().slice(0, 20)),
        small: null
      }));
      rep.ach.group.small = await ev(auditSmall);
      await shot('c-ach-group');
      rep.ach.backHandled = await ev(() => window.Game.handleBack());
      await page.waitForTimeout(300);
      rep.ach.afterBack = await ev(() => !!document.querySelector('[data-achg]'));
    }
    await page.locator('[data-seg="reward"]').tap();
    await page.waitForTimeout(400);
    rep.reward = await ev(() => ({
      rows: Array.prototype.map.call(document.querySelectorAll('[data-rw],[data-timeclaim],[data-lvgift]'), (b) => (b.getAttribute('data-rw') || (b.hasAttribute('data-timeclaim') ? 'time' : 'lvgift')) + ':' + b.textContent.replace(/\s+/g, ' ').trim().slice(0, 24)),
      small: null
    }));
    rep.reward.small = await ev(auditSmall);
    await shot('c-reward');
    await page.locator('[data-seg="pack"]').tap();
    await page.waitForTimeout(300);

    // ---------- D. 独立图鉴页（我的 → 图鉴） ----------
    await page.locator('#tabs [data-tab="mine"]').tap();
    await page.waitForTimeout(500);
    rep.mine = await ev(() => ({ bookOpen: !!document.getElementById('bookOpen'), title: (document.querySelector('#title') || { textContent: null }).textContent }));
    await page.locator('#bookOpen').tap();
    await page.waitForTimeout(600);
    rep.book = await ev(() => ({
      title: (document.querySelector('#title') || { textContent: null }).textContent,
      segBar: !!document.querySelector('[data-seg]'),
      tiles: document.querySelectorAll('[data-book]').length,
      hd: (document.querySelector('.gp-book-hd') || {}).textContent ? document.querySelector('.gp-book-hd').textContent.replace(/\s+/g, ' ').trim() : null,
      legend: (document.querySelector('.gp-legend') || {}).textContent ? document.querySelector('.gp-legend').textContent.trim() : null,
      small: null
    }));
    rep.book.small = await ev(auditSmall);
    await shot('d-book-standalone');
    if (rep.book.tiles) {
      await page.locator('[data-book]').first().tap();
      await page.waitForSelector('#gpDetail', { timeout: 4000 });
      await page.waitForTimeout(350);
      rep.book.detailName = await ev(() => (document.querySelector('#gpDetail .gp-d-nm') || {}).textContent);
      await shot('d-book-detail');
      rep.book.backFromDetail = await ev(() => window.Game.handleBack());
      await page.waitForTimeout(250);
      rep.book.detailGone = await ev(() => !document.getElementById('gpDetail'));
      rep.book.backFromBook = await ev(() => window.Game.handleBack());
      await page.waitForTimeout(500);
      rep.book.afterBack = await ev(() => ({ tab: document.querySelector('#tabs button.on') ? document.querySelector('#tabs button.on').getAttribute('data-tab') : null, title: (document.querySelector('#title') || { textContent: null }).textContent }));
    }

    // ---------- E. 播种富存档 + 深色主题 ----------
    const seedInfo = await ev(() => {
      const c = window.Game.catalog();
      let s = null;
      try { s = JSON.parse(localStorage.getItem('mh:game.json')); } catch (e) { s = null; }
      if (!s) return { err: 'no save' };
      const now = Date.now();
      const byRar = { UR: [], SSR: [], SR: [], R: [] };
      c.list.forEach((m) => { if (byRar[m.rarity]) byRar[m.rarity].push(m); });
      const take = (a, n) => a.slice(0, n);
      const chosen = [].concat(take(byRar.UR, 2), take(byRar.SSR, 8), take(byRar.SR, 26), take(byRar.R, 44));
      const counts = { R: 0, SR: 0, SSR: 0, UR: 0 };
      s.collected = {}; s.firstAt = {};
      chosen.forEach((m, i) => { s.collected[m.key] = m.creator; s.firstAt[m.key] = now - (chosen.length - i) * 3600000; counts[m.rarity] += 1; });
      s.counts = counts; s.drawn = chosen.length + 40; s.opens = 62; s.level = 12; s.cells = 4;
      s.packs = { basic: 12, sr: 2, ssr: 1, ur: 1, v: { OpenAI: 1, Google: 1 } };
      s.lvGift = 1; s.timePending = 3; s.timeAcc = 120000; s.ach = {};
      s.starter = 1; s.days = []; s.opensByDay = {}; s.week = { k: '', n: 0 }; s.month = { k: '', n: 0 };
      s.skinsUsed = {}; s.memSeen = {};
      localStorage.setItem('mh:SEED', JSON.stringify(s));
      localStorage.setItem('mh:SEED:settings.json', JSON.stringify({ theme: 'dark' }));
      return { chosen: chosen.length, counts: counts, pools: chosen.reduce((a, m) => { a[m.pool] = (a[m.pool] || 0) + 1; return a; }, {}) };
    });
    rep.seed = seedInfo;
    await page.goto(base, { waitUntil: 'load' });
    await page.waitForTimeout(700);
    rep.dark = await ev(() => ({ theme: document.documentElement.getAttribute('data-theme') }));
    await page.locator('#tabs [data-tab="game"]').tap();
    await page.waitForSelector('#gpPack', { timeout: 8000 });
    await page.waitForTimeout(500);
    rep.dark.pack = await ev(() => ({
      hud: (document.querySelector('.gp-hud') || {}).textContent ? document.querySelector('.gp-hud').textContent.replace(/\s+/g, ' ').trim().slice(0, 200) : null,
      shelf: Array.prototype.map.call(document.querySelectorAll('[data-shelf]'), (b) => b.getAttribute('data-shelf') + '/' + (b.getAttribute('data-vendor') || '') + ':' + b.textContent.replace(/\s+/g, ' ').trim().slice(0, 14)),
      small: null
    }));
    rep.dark.pack.small = await ev(auditSmall);
    await shot('e-dark-pack');
    // 切到 UR 卡包看卡包版面
    const urShelf = await ev(() => { const b = document.querySelector('[data-shelf="ur"]'); return b ? b.getBoundingClientRect().width : 0; });
    if (urShelf) {
      await page.locator('[data-shelf="ur"]').tap();
      await page.waitForTimeout(400);
      rep.dark.urPack = await ev(() => ({ cls: document.querySelector('#gpPack').className, small: null }));
      rep.dark.urPack.small = await ev(auditSmall);
      await shot('e-dark-pack-ur');
    }
    await page.locator('[data-seg="ach"]').tap();
    await page.waitForTimeout(400);
    rep.dark.ach = await ev(() => ({
      groups: Array.prototype.map.call(document.querySelectorAll('[data-achg]'), (b) => b.getAttribute('data-achg') + ':' + b.textContent.replace(/\s+/g, ' ').trim().slice(0, 26)),
      claims: Array.prototype.map.call(document.querySelectorAll('[data-ach],[data-mem]'), (b) => (b.getAttribute('data-ach') || b.getAttribute('data-mem')) + ':' + b.textContent.replace(/\s+/g, ' ').trim().slice(0, 18)),
      small: null
    }));
    rep.dark.ach.small = await ev(auditSmall);
    await shot('e-dark-ach');
    const g2 = await ev(() => { const b = document.querySelector('[data-achg]'); return b ? b.getAttribute('data-achg') : null; });
    if (g2) {
      await page.locator('[data-achg="' + g2 + '"]').tap();
      await page.waitForTimeout(400);
      rep.dark.achGroup = await ev(() => ({
        rows: Array.prototype.map.call(document.querySelectorAll('[data-ach],[data-mem]'), (b) => (b.getAttribute('data-ach') || b.getAttribute('data-mem')) + ':' + b.textContent.replace(/\s+/g, ' ').trim().slice(0, 22)),
        small: null
      }));
      rep.dark.achGroup.small = await ev(auditSmall);
      await shot('e-dark-ach-group');
      await ev(() => window.Game.handleBack());
      await page.waitForTimeout(300);
    }
    await page.locator('[data-seg="reward"]').tap();
    await page.waitForTimeout(400);
    rep.dark.reward = await ev(() => ({
      rows: Array.prototype.map.call(document.querySelectorAll('[data-rw],[data-timeclaim],[data-lvgift]'), (b) => (b.getAttribute('data-rw') || (b.hasAttribute('data-timeclaim') ? 'time' : 'lvgift')) + ':' + b.textContent.replace(/\s+/g, ' ').trim().slice(0, 26)),
      small: null
    }));
    rep.dark.reward.small = await ev(auditSmall);
    await shot('e-dark-reward');
    await page.locator('#tabs [data-tab="mine"]').tap();
    await page.waitForTimeout(400);
    await page.locator('#bookOpen').tap();
    await page.waitForTimeout(700);
    rep.dark.book = await ev(() => ({
      title: (document.querySelector('#title') || { textContent: null }).textContent,
      tiles: document.querySelectorAll('[data-book]').length,
      pools: Array.prototype.map.call(document.querySelectorAll('.gp-book-pool'), (b) => b.textContent.replace(/\s+/g, ' ').trim()),
      more: Array.prototype.map.call(document.querySelectorAll('[data-poolmore]'), (b) => b.getAttribute('data-poolmore') + ':' + b.textContent.replace(/\s+/g, ' ').trim()),
      tags: document.querySelectorAll('.gp-sm').length,
      subs: document.querySelectorAll('.gp-btile-sub').length,
      small: null
    }));
    rep.dark.book.small = await ev(auditSmall);
    await shot('e-dark-book');
    const more = await ev(() => { const b = document.querySelector('[data-poolmore]'); return b ? b.getAttribute('data-poolmore') : null; });
    if (more) {
      await page.locator('[data-poolmore="' + more + '"]').tap();
      await page.waitForTimeout(500);
      rep.dark.bookExpanded = await ev(() => ({ tiles: document.querySelectorAll('[data-book]').length, more: Array.prototype.map.call(document.querySelectorAll('[data-poolmore]'), (b) => b.getAttribute('data-poolmore') + ':' + b.textContent.replace(/\s+/g, ' ').trim()) }));
      await shot('e-dark-book-expanded');
    }
    // UR 详情（深色）
    const urKey = await ev(() => {
      const c = window.Game.catalog();
      const m = c.list.filter((x) => x.rarity === 'UR')[0];
      return m ? m.key : null;
    });
    if (urKey) {
      await page.locator('[data-book="' + urKey.replace(/"/g, '\\"') + '"]').first().tap().catch(async () => {
        await ev((k) => { const b = document.querySelector('[data-book="' + k + '"]'); if (b) b.click(); }, urKey);
      });
      await page.waitForSelector('#gpDetail', { timeout: 4000 });
      await page.waitForTimeout(500);
      rep.dark.urDetail = await ev(() => {
        const d = document.querySelector('#gpDetail');
        const c = d.querySelector('.gp-d-card').getBoundingClientRect();
        return { cls: d.className, name: (d.querySelector('.gp-d-nm') || {}).textContent, card: { w: Math.round(c.width), h: Math.round(c.height) }, skins: d.querySelectorAll('.gp-d-skin').length, holo: !!d.querySelector('.gp-d-card.holo') };
      });
      await shot('e-dark-ur-detail');
      await ev(() => window.Game.handleBack());
      await page.waitForTimeout(300);
    }
  } catch (e) {
    rep.error = String((e && e.message) || e).slice(0, 400);
  } finally {
    rep.logs = logs;
    await browser.close();
    srv.close();
  }
  return rep;
}

module.exports = { run: run, auditSmall: auditSmall, shim: shim };
