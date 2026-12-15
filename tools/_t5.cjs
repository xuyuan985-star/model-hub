/* tools/_t5.cjs — t5 全量验收（第 1~9 条回归 + 触摸目标复测 + 截图）。
 * 用法：node tools/_t5.cjs
 * 截图落 E:/apk/model-hub/shots/verify-*.png */
process.env.TMPDIR = process.env.TEMP = process.env.TMP = 'E:\\apk\\.tmp';
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const pw = createRequire('C:/Users/xuyua/tools/pw-mcp/')('playwright');
const smoke = require('./_smoke.cjs');
const probe = require('./_probe.cjs');
const ROOT = 'E:/apk/model-hub';
const SHOTS = process.env.T5_SHOTS ? process.env.T5_SHOTS : path.join(ROOT, 'shots');   // 截图落点可用 T5_SHOTS 改到仓库外

function seedSave() {
  return JSON.stringify({
    level: 12, cells: 3,
    packs: { basic: 30, sr: 6, ssr: 3, ur: 3, v: { OpenAI: 2, Anthropic: 2, Google: 2, DeepSeek: 2 } },
    lvGift: 0, counts: { R: 0, SR: 0, SSR: 0, UR: 0 }, drawn: 0, opens: 0,
    collected: {}, skin: {}, ach: {}, got: {},
    timeAcc: 0, timePending: 0, notified: 0, notifiedAsk: 0, quietTold: 1,
    week: { k: '', n: 0 }, month: { k: '', n: 0 },
    starter: 1, firstAt: {}, days: [], opensByDay: {}, skinsUsed: {}, memSeen: {}
  });
}

async function boot(seed) {
  const srv = await probe.serve();
  const base = 'http://127.0.0.1:' + srv.address().port + '/web/index.html';
  const exe = probe.findChrome();
  const browser = await pw.chromium.launch({ headless: true, executablePath: exe });
  const ctx = await browser.newContext({
    viewport: { width: 360, height: 767 }, deviceScaleFactor: 3,
    isMobile: true, hasTouch: true, locale: 'zh-CN',
    userAgent: 'Mozilla/5.0 (Linux; Android 12; V1981A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.120 Mobile Safari/537.36'
  });
  if (seed) await ctx.addInitScript(function (s) { try { localStorage.setItem('mh:SEED', s); } catch (e) {} }, seed);
  await ctx.addInitScript(smoke.shim);
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', function (m) { if (m.type() === 'error' || m.type() === 'warning') logs.push('[' + m.type() + '] ' + m.text().slice(0, 300)); });
  page.on('pageerror', function (e) { var st = (e.stack || '').split(String.fromCharCode(10)); logs.push('[pageerror] ' + e.message + ' @ ' + (st[1] || '').trim().slice(0, 120)); });
  page.on('response', function (r) { if (r.status() >= 400) logs.push('[http ' + r.status() + '] ' + r.url()); });
  page.on('requestfailed', function (r) { logs.push('[reqfail] ' + r.url() + ' ' + (((r.failure() || {}).errorText) || '')); });
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForTimeout(700);
  return { page: page, browser: browser, srv: srv, base: base, logs: logs,
    close: async function () { try { await browser.close(); } catch (e) {} try { srv.close(); } catch (e) {} } };
}

async function run() {
  const rep = { asserts: [], fail: [], shots: [], logs: [] };
  function A(name, cond, data) { rep.asserts.push({ name: name, ok: !!cond, data: data === undefined ? '' : data }); if (!cond) rep.fail.push(name); }
  try { fs.mkdirSync(SHOTS, { recursive: true }); } catch (e) {}

  // ================= A. 无种子 boot：viewer / 价格 / 顶栏 / 回归 / 触摸目标 =================
  const b = await boot(null);
  const page = b.page;
  const ev = function (fn, arg) { return page.evaluate(fn, arg); };
  const shot = async function (name) { const f = path.join(SHOTS, name); try { await page.screenshot({ path: f }); rep.shots.push(name); } catch (e) { rep.shots.push('FAIL ' + name + ' ' + e.message); } return f; };
  const clickSel = function (sel) { return page.evaluate(function (q) { var el = document.querySelector(q); if (!el) throw new Error('no ' + q); el.click(); }, sel); };
  const TABS = ['rank', 'game', 'news', 'mine'];   // 底栏第 2 颗已换成「对话」图层；价格页并入榜单作次级页
  try {
    await page.waitForFunction(function () { return document.querySelectorAll('#page .list [data-i]').length > 0; }, null, { timeout: 15000 });

    // ---- 第 7 条：顶栏已删 ----
    rep.top = {};
    // 价格页现在是榜单页的次级页：先点底栏「榜单」，再点榜单顶部分段里的「价格」
    const goPrice = async function () { await clickSel('#tabs [data-tab=rank]'); await page.waitForTimeout(400); await clickSel('#page .rk-tabs .seg [data-rm=price]'); };
    const NAVS = TABS.map(function (t) { return [t, async function () { await clickSel('#tabs [data-tab=' + t + ']'); }]; });
    NAVS.push(['price', goPrice]);
    const NAV_KEYS = NAVS.map(function (n) { return n[0]; });
    for (const nv of NAVS) {
      await nv[1]();
      await page.waitForTimeout(420);
      rep.top[nv[0]] = await ev(function () {
        var pg = document.getElementById('page');
        var fc = pg.firstElementChild;
        var heads = Array.prototype.filter.call(pg.querySelectorAll('h1,h2,h3,#title,.title,.page-title'), function (el) {
          var r = el.getBoundingClientRect(); return r.height > 0 && r.top < 60;
        }).map(function (el) { return el.tagName + '.' + (el.className || '') + '@' + Math.round(el.getBoundingClientRect().top); });
        return {
          hasTop: !!document.getElementById('top'), hasTitle: !!document.getElementById('title'),
          firstTag: fc ? fc.tagName + '.' + (fc.className || '') : null,
          firstTop: fc ? Math.round(fc.getBoundingClientRect().top * 10) / 10 : null,
          headsIn60: heads, pageScrollTop: pg.scrollTop
        };
      });
      await shot('verify-tab-' + nv[0] + '.png');
    }
    A('第7条 #top / #title 在 5 个页面里都不存在（4 个底栏页 + 价格次级页）', NAV_KEYS.every(function (t) { return !rep.top[t].hasTop && !rep.top[t].hasTitle; }), JSON.stringify(rep.top));
    A('第7条 5 个页面的 #page 顶部 60px 内没有标题元素', NAV_KEYS.every(function (t) { return rep.top[t].headsIn60.length === 0; }), JSON.stringify(NAV_KEYS.map(function (t) { return t + ':' + rep.top[t].headsIn60.length; })));

    // ---- 第 5/6 条：价格页四个 seg ----
    await goPrice();
    await page.waitForTimeout(500);
    rep.price = { segs: [] };
    for (const m of ['prov', 'cmp', 'plans', 'calc']) {
      await clickSel('#page .seg-wrap.pm .seg [data-pm=' + m + ']');
      await page.waitForTimeout(600);
      const info = await ev(function () {
        var pg = document.getElementById('page');
        var on = pg.querySelector('.seg-wrap.pm .seg button.on');
        return { cls: pg.className, on: on ? on.textContent : '', rows: pg.querySelectorAll('.list .row').length, len: pg.innerHTML.length };
      });
      rep.price.segs.push(Object.assign({ mode: m }, info));
      await shot('verify-price-' + m + '.png');
    }
    A('第5条 价格页四个 seg 都能切到且有内容', rep.price.segs.every(function (s) { return s.len > 500; }), JSON.stringify(rep.price.segs));
    // ---- 第 6 条：算费用手算校验 + 缓存命中率控件 ----
    await clickSel('#page .seg-wrap.pm .seg [data-pm=calc]');
    await page.waitForTimeout(600);
    const before = await ev(function () {
      var r0 = document.querySelector('#calcRes .list .row');
      var ch = document.querySelector('#ccBtn');
      var hint = document.querySelector('#calcHint .hint');
      return {
        cacheOn: ch ? ch.textContent : '',
        hint: hint ? hint.textContent : '',
        firstName: r0 && r0.querySelector('.nt') ? r0.querySelector('.nt').textContent : '',
        firstVal: r0 && r0.querySelector('.val') ? r0.querySelector('.val').textContent : '',
        rows: document.querySelectorAll('#calcRes .list .row').length
      };
    });
    rep.calc = { before: before };
    await clickSel('#fBtn');
    await page.waitForTimeout(300);
    await clickSel('#cc [data-ch="75"]');
    await page.waitForTimeout(300);
    const after = await ev(function () {
      var r0 = document.querySelector('#calcRes .list .row');
      var ch = document.querySelector('#cc .chip.on');
      var hint = document.querySelector('#calcHint .hint');
      return {
        cacheOn: ch ? ch.getAttribute('data-ch') : null,
        hint: hint ? hint.textContent : '',
        firstName: r0 && r0.querySelector('.nt') ? r0.querySelector('.nt').textContent : '',
        firstVal: r0 && r0.querySelector('.val') ? r0.querySelector('.val').textContent : '',
        rows: document.querySelectorAll('#calcRes .list .row').length
      };
    });
    rep.calc.after = after;
    A('第6条 点 75% 后缓存 chip 选中态跟着变', after.cacheOn === '75', 'before=' + before.cacheOn + ' after=' + after.cacheOn);
    A('第6条 结果区提示行同步显示 缓存 75%', after.hint.indexOf('缓存 75%') >= 0, after.hint);
    const hand = await ev(function () {
      var C = window.Core, K = window.Calc;
      var inM = parseFloat(document.getElementById('cin').value) || 0;
      var outM = parseFloat(document.getElementById('cout').value) || 0;
      var ch = document.querySelector('#cc .chip.on');
      var cache = ch ? (+ch.getAttribute('data-ch') || 0) : 0;
      var rows = K.costTable(C.sources.aa.data, C.sources.prices.data, { inM: inM, outM: outM, cache: cache / 100, write: 0, budgetUsd: 10 });
      if (!rows.length) return null;
      var r = rows[0], c = r.c;
      var miss = c.missM, hit = c.hitM, wr = c.writeM;
      var hasR = typeof c.cr === 'number', hasW = typeof c.cw === 'number';
      var manual = miss * c.i + (hasR ? hit * c.cr : 0) + (hasW ? wr * c.cw : 0) + outM * c.o;
      var valEl = document.querySelector('#calcRes .list .row .val');
      return {
        name: r.m.releaseName || r.m.name, inM: inM, outM: outM, cache: cache,
        i: c.i, o: c.o, cr: c.cr, cw: c.cw, crUsed: c.crUsed, wrUsed: c.wrUsed,
        missM: miss, hitM: hit, writeM: wr, source: c.source, platform: c.platform,
        noCachePrice: c.noCachePrice, manual: manual, total: c.total, diff: Math.abs(manual - c.total),
        money: K.money(c.total), domVal: valEl ? valEl.textContent.replace(/\s+/g, ' ').trim() : '',
        expand: miss.toFixed(4) + '×' + c.i + ' + ' + (hasR ? hit.toFixed(4) + '×' + c.cr : '0') + ' + ' + (hasW ? wr.toFixed(4) + '×' + c.cw : '0') + ' + ' + outM + '×' + c.o + ' = ' + manual.toFixed(6)
      };
    });
    await clickSel('#dlg #fCl');
    await page.waitForTimeout(300);
    rep.calc.hand = hand;
    A('第6条 手算展开式与 Calc.monthlyCost 的 total 一致', !!(hand && hand.diff < 1e-9), hand ? hand.expand + ' | total=' + hand.total + ' | diff=' + hand.diff : 'no rows');
    A('第6条 列表首行金额 = K.money(total)', !!(hand && hand.domVal.indexOf(hand.money) >= 0), hand ? hand.money + ' vs DOM ' + hand.domVal : '');
    await shot('verify-price-calc-cache75.png');

    // ---- 第 1/2 条：viewer 四态 + 深浅主题 ----
    await clickSel('#tabs [data-tab=rank]');
    await page.waitForTimeout(400);
    await clickSel('#page [data-rm=other]');
    await page.waitForTimeout(450);
    await clickSel('#page [data-oth=aa]');
    await page.waitForTimeout(900);
    await ev(function () { var r = document.querySelector('#page .list [data-i]'); r.scrollIntoView(); r.click(); });
    await page.waitForTimeout(450);
    await clickSel('#sheet #op');
    await page.waitForTimeout(1400);
    const vfail = await ev(function () {
      var v = document.querySelector('.vw');
      var e = v.querySelector('.vw-err');
      return { open: window.Viewer.isOpen(), zLayer: getComputedStyle(v).zIndex, zMask: getComputedStyle(document.querySelector('.vw-mask')).zIndex,
        err: e ? e.textContent.replace(/\s+/g, ' ').slice(0, 80) : '',
        iframe: !!v.querySelector('iframe'), video: !!v.querySelector('video'), frames: window.frames.length, href: location.href,
        demo: !!(v.querySelector('.vw-body.vw-b-demo')), bodyCls: (v.querySelector('.vw-body') || {}).className || '' };
    });
    rep.viewer = { fail: vfail };
    // demo-sources.js 接线后：命中来源表的模型走「图文/抖音来源态」（.vw-b-demo），抓不到来源的才落到中文失败态。
    // 两种态都算过：核心是不白屏、不跳浏览器、不塞 iframe。
    A('第1条 无外网时 viewer 落到中文失败态或来源态（不白屏、不跳浏览器、不塞 iframe）',
      vfail.open === true && vfail.iframe === false && vfail.frames === 0 && (vfail.err.length > 0 || vfail.demo === true), JSON.stringify(vfail));
    A('第1条 viewer 层级 z41 / 遮罩 z40', vfail.zLayer === '41' && vfail.zMask === '40', vfail.zLayer + '/' + vfail.zMask);
    await shot('verify-viewer-fail.png');
    await ev(function () {
      window.Viewer.registerDemo('__t5', { mp4: 'https://fixture.local/demo.mp4', poster: '', note: 'fixture 视频态',
        images: ['https://fixture.local/a.png'],
        blocks: [{ type: 'h2', text: '实测图文标题' }, { type: 'p', text: '本地 fixture 的图文段落。' }],
        page: 'https://fixture.local/demo', at: '刚刚' });
      window.Viewer.openDemo({ name: 'fixture 模型', slug: '__t5', url: 'https://fixture.local/x' });
    });
    await page.waitForTimeout(500);
    const vvid = await ev(function () { var v = document.querySelector('.vw'); var vd = v.querySelector('video'); return { open: window.Viewer.isOpen(), video: !!vd, src: vd ? vd.getAttribute('src') : '', iframe: !!v.querySelector('iframe') }; });
    rep.viewer.video = vvid;
    A('第1条 视频态渲染出 video 元素，无 iframe', vvid.open && vvid.video && !vvid.iframe, JSON.stringify(vvid));
    await shot('verify-viewer-video.png');
    await clickSel('.vw [data-vw=pic]');
    await page.waitForTimeout(350);
    const vtxt = await ev(function () { var v = document.querySelector('.vw'); var h = v.querySelector('.vw-body h3'); return { video: !!v.querySelector('video'), imgs: v.querySelectorAll('.vw-body img').length, h3: h ? h.textContent : '' }; });
    rep.viewer.text = vtxt;
    A('第1条 切到图文态：无 video、有图、有标题', !vtxt.video && vtxt.imgs >= 1 && vtxt.h3.indexOf('实测图文标题') >= 0, JSON.stringify(vtxt));
    await shot('verify-viewer-text.png');
    await ev(function () { document.documentElement.setAttribute('data-theme', 'dark'); try { window.Core.settings.theme = 'dark'; window.Core.saveSettings(); } catch (e) {} });
    await page.waitForTimeout(300);
    await shot('verify-viewer-text-dark.png');
    await ev(function () { document.documentElement.setAttribute('data-theme', 'light'); try { window.Core.settings.theme = 'light'; window.Core.saveSettings(); } catch (e) {} });
    await page.waitForTimeout(200);
    const bk1 = await ev(function () { return window.__onBack(); });
    await page.waitForTimeout(400);
    const bk1s = await ev(function () { return { open: window.Viewer.isOpen(), sheet: !document.getElementById('sheet').hidden }; });
    A('第1条 返回键先关 viewer，底下 sheet 原样保留', bk1 === true && bk1s.open === false && bk1s.sheet === true, JSON.stringify(bk1s));
    await ev(function () { window.__onBack(); });
    await page.waitForTimeout(350);

    const LONG = '这是一段用于本地验证的正文内容，'.repeat(12);
    const art = await ev(function (L) {
      window.Viewer.openArticle({ title: 'fixture 文章', url: 'https://fixture.local/a', src: 'fixture', at: Date.now(), summary: '摘要' },
        { html: '<html><body><article><h1>fixture 标题</h1><p>' + L + '</p><p>' + L + '</p></article></body></html>' });
      var v = document.querySelector('.vw');
      var h1 = v.querySelector('.vw-body h1');
      return { open: window.Viewer.isOpen(), h1: h1 ? h1.textContent : '', paras: v.querySelectorAll('.vw-body p').length, err: !!v.querySelector('.vw-err'), iframe: !!v.querySelector('iframe'), frames: window.frames.length };
    }, LONG);
    rep.viewer.article = art;
    A('第2条 文章阅读态渲染出正文（h1 + 段落），无 iframe', art.open && !art.err && art.h1.indexOf('fixture') >= 0 && art.paras >= 2 && art.iframe === false && art.frames === 0, JSON.stringify(art));
    await page.waitForTimeout(300);
    await shot('verify-viewer-article.png');
    await ev(function () { document.documentElement.setAttribute('data-theme', 'dark'); });
    await page.waitForTimeout(250);
    await shot('verify-viewer-article-dark.png');
    await ev(function () { document.documentElement.setAttribute('data-theme', 'light'); });
    await page.waitForTimeout(200);
    const bk2 = await ev(function () { return window.__onBack(); });
    await page.waitForTimeout(350);
    const bk2s = await ev(function () { return window.Viewer.isOpen(); });
    A('第2条 返回键关掉文章阅读器', bk2 === true && bk2s === false, 'back=' + bk2 + ' open=' + bk2s);
    // ---- 回归：返回键链路 / 弹层泄漏 / 横向溢出 / tab 切换 ----
    rep.regress = { back: {}, overflow: {}, leak: {} };
    for (const nv of NAVS) {
      await nv[1]();
      await page.waitForTimeout(450);
      const r = await ev(function () {
        var seq = [];
        for (var i = 0; i < 6; i++) seq.push(window.__onBack() ? 1 : 0);
        var onb = document.querySelector('#tabs button.on');
        var pad = document.querySelector('.pad');
        return { seq: seq, tab: onb ? onb.getAttribute('data-tab') : '', sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, padSW: pad ? pad.scrollWidth : null };
      });
      rep.regress.back[nv[0]] = r;
      A('回归 ' + nv[0] + '：连按 6 次返回键最终落到榜单', r.tab === 'rank', JSON.stringify(r.seq));
      A('回归 ' + nv[0] + '：根元素无横向溢出', r.sw <= r.cw, 'sw=' + r.sw + ' cw=' + r.cw + ' padSW=' + r.padSW);
    }
    await clickSel('#tabs [data-tab=rank]');
    await page.waitForTimeout(400);
    const leak1 = await ev(function () {
      var row = document.querySelector('#page .list [data-i]'); if (row) row.click();
      var s = document.getElementById('sheet');
      var was = !s.hidden;
      document.querySelector('#tabs [data-tab=news]').click();
      return { was: was };
    });
    await page.waitForTimeout(450);
    const leak1b = await ev(function () {
      var onb = document.querySelector('#tabs button.on');
      return { s: document.getElementById('sheet').hidden, m: document.getElementById('sheetMask').hidden, d: document.getElementById('dlg').hidden, dm: document.getElementById('dlgMask').hidden, tab: onb ? onb.getAttribute('data-tab') : '' };
    });
    rep.regress.leak.sheetOnTab = leak1b;
    A('回归：开着 sheet 切 tab，sheet 与遮罩都被同步收掉', leak1.was === true && leak1b.s === true && leak1b.m === true && leak1b.d === true && leak1b.dm === true, JSON.stringify(leak1b));
    await clickSel('#tabs [data-tab=rank]');
    await page.waitForTimeout(400);
    await ev(function () {
      var s = document.getElementById('sheet'), m = document.getElementById('sheetMask');
      var row = document.querySelector('#page .list [data-i]');
      for (var i = 0; i < 20; i++) { if (row) row.click(); m.click(); }
    });
    await page.waitForTimeout(400);
    const race2 = await ev(function () { return { s: document.getElementById('sheet').hidden, m: document.getElementById('sheetMask').hidden, out: document.getElementById('sheet').classList.contains('out') }; });
    rep.regress.leak.race = race2;
    A('回归：20 次快速开关 sheet 后末态干净（hidden 且无 .out 残留）', race2.s === true && race2.m === true && race2.out === false, JSON.stringify(race2));

    // ---- 新模块（t6 chat / t7 community）：层级与返回键链路 ----
    rep.mods = {};
    const mods0 = await ev(function () {
      return { chat: typeof window.Chat, comm: typeof window.Community, viewer: typeof window.Viewer,
        chatZ: (function () { try { var l = document.querySelector('.ch-layer') || document.querySelector('#chLayer') || document.querySelector('.ch'); return l ? getComputedStyle(l).zIndex : null; } catch (e) { return null; } })() };
    });
    rep.mods.presence = mods0;
    A('新模块：window.Chat / window.Community / window.Viewer 都是 object', mods0.chat === 'object' && mods0.comm === 'object' && mods0.viewer === 'object', JSON.stringify(mods0));
    await clickSel('#tabs [data-tab=mine]');
    await page.waitForTimeout(500);
    const chatBtn = await ev(function () { var b = document.getElementById('chatOpen'); return b ? b.textContent : null; });
    rep.mods.chatBtn = chatBtn;
    A('新模块：「我的」页有 #chatOpen 入口', !!chatBtn, String(chatBtn));
    if (chatBtn) {
      await clickSel('#chatOpen');
      await page.waitForTimeout(600);
      const c1 = await ev(function () {
        var open = window.Chat.isOpen ? window.Chat.isOpen() : null;
        var layers = Array.prototype.map.call(document.querySelectorAll('body > *'), function (el) {
          var cs = getComputedStyle(el); if (cs.position !== 'fixed' || cs.display === 'none' || el.hidden) return null;
          return el.id || el.className;
        }).filter(Boolean);
        return { open: open, bodyCls: document.body.className, layers: layers };
      });
      rep.mods.chatOpen = c1;
      A('新模块：点 #chatOpen 打开对话层（isOpen=true）', c1.open === true, JSON.stringify(c1));
      await shot('verify-chat-open.png');
      // 没配密钥：第 1 次返回只收设置子层，第 2 次收对话层
      const b1 = await ev(function () { return window.__onBack(); });
      await page.waitForTimeout(500);
      const c2 = await ev(function () { return { open: window.Chat.isOpen(), bodyCls: document.body.className }; });
      const b2m = await ev(function () { return window.__onBack(); });
      await page.waitForTimeout(500);
      const c3 = await ev(function () { return { open: window.Chat.isOpen(), bodyCls: document.body.className }; });
      rep.mods.chatBack = { first: b1, afterFirst: c2, second: b2m, afterSecond: c3 };
      A('新模块：对话层返回键链路（子层 → 对话层 → 干净）', b1 === true && b2m === true && c3.open === false && c3.bodyCls.indexOf('ch-open') < 0, JSON.stringify(rep.mods.chatBack));
    }
    // 工坊「社区」分段
    await ev(function () { document.querySelector('#tabs [data-tab=mine]').click(); });
    await page.waitForTimeout(500);
    await clickSel('#wsOpen');
    await page.waitForTimeout(700);
    const wsSeg = await ev(function () {
      var btns = Array.prototype.map.call(document.querySelectorAll('#page .seg [data-seg]'), function (b) { return b.textContent; });
      return { segs: btns };
    });
    rep.mods.wsSeg = wsSeg;
    A('新模块：工坊分段里有「社区」', wsSeg.segs.indexOf('社区') >= 0, JSON.stringify(wsSeg.segs));
    await clickSel('#page .seg [data-seg=community]');
    await page.waitForTimeout(900);
    const comm = await ev(function () {
      var rows = document.querySelectorAll('#page .list .row, #page [data-mod], #page .cm-row').length;
      return { rows: rows, len: document.getElementById('page').innerHTML.length, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
    });
    rep.mods.community = comm;
    A('新模块：社区分段有内容且无横向溢出', comm.len > 300 && comm.sw <= comm.cw, JSON.stringify(comm));
    await shot('verify-workshop-community.png');
    await ev(function () { window.__onBack(); });
    await page.waitForTimeout(450);
    // ---- 触摸目标复测（t10 之后的口径） ----
    rep.small = {};
    const paths = [
      ['rank', function () { document.querySelector('#tabs [data-tab=rank]').click(); }],
      ['rank-other', function () { var t = document.querySelector('#page [data-rm=other]'); if (t) t.click(); }],
      ['rank-other-cn', function () { var t = document.querySelector('#page [data-oth=cn]'); if (t) t.click(); }],
      ['price', function () { document.querySelector('#tabs [data-tab=rank]').click(); var t = document.querySelector('#page .rk-tabs .seg [data-rm=price]'); if (t) t.click(); }],
      ['game-pack', function () { document.querySelector('#tabs [data-tab=game]').click(); }],
      ['news', function () { document.querySelector('#tabs [data-tab=news]').click(); }],
      ['mine', function () { document.querySelector('#tabs [data-tab=mine]').click(); }]
    ];
    for (const p of paths) {
      await ev(p[1]);
      await page.waitForTimeout(800);
      rep.small[p[0]] = await ev(smoke.auditSmall);
    }
    rep.smallTotal = Object.keys(rep.small).reduce(function (n, k) { return n + rep.small[k].length; }, 0);
    A('触摸目标复测：7 条路径的过小可点元素总数（t10 之后）', true, 'total=' + rep.smallTotal + ' ' + JSON.stringify(Object.keys(rep.small).map(function (k) { return k + ':' + rep.small[k].length; })));
    rep.logsA = b.logs.slice();
  } catch (e) { rep.errorA = String((e && e.stack) || e); }
  await b.close();
  // ================= B. 带种子 boot：第 3/4/9 条 + verify-ur-*.png =================
  const b2 = await boot(seedSave());
  const p2g = b2.page;
  const ev2 = function (fn, arg) { return p2g.evaluate(fn, arg); };
  const shot2 = async function (name) { const f = path.join(SHOTS, name); try { await p2g.screenshot({ path: f }); rep.shots.push(name); } catch (e) { rep.shots.push('FAIL ' + name + ' ' + e.message); } return f; };
  const pe2 = async function (sel, type, x, y) {
    await p2g.evaluate(function (a) {
      var el = document.querySelector(a.sel); if (!el) throw new Error('no element ' + a.sel);
      el.dispatchEvent(new PointerEvent(a.type, { bubbles: true, cancelable: true, composed: true, clientX: a.x, clientY: a.y, screenX: a.x, screenY: a.y, pointerId: 11, pointerType: 'touch', isPrimary: true, button: 0, buttons: a.type === 'pointerup' ? 0 : 1 }));
    }, { sel: sel, type: type, x: x, y: y });
  };
  const click2 = function (sel) { return p2g.evaluate(function (q) { var el = document.querySelector(q); if (!el) throw new Error('no ' + q); el.click(); }, sel); };
  const geom2 = function () { return ev2(function () { var p = document.querySelector('#gpPack'); var r = p.getBoundingClientRect(); var sb = document.querySelector('#gpPack .gp-strip').getBoundingClientRect(); return { packL: r.left, packW: r.width, stripTop: sb.top, stripH: sb.height }; }); };
  async function drag2(target) {
    const g = await geom2();
    const sx = Math.round(g.packL + g.packW * 0.2), sy = Math.round(g.stripTop + g.stripH / 2);
    await pe2('#gpPack .gp-strip', 'pointerdown', sx, sy);
    let x = sx, pl = 0;
    for (let i = 0; i < 400; i++) {
      x += 4;
      await pe2('#gpPack', 'pointermove', x, sy);
      pl = await ev2(function () { return parseFloat(document.querySelector('#gpPack').style.getPropertyValue('--pl')) || 0; });
      if (pl >= target || pl >= 100) break;
    }
    return { sx: sx, sy: sy, endX: x, pl: pl };
  }
  async function tap2() {
    const before = await ev2(function () { return parseFloat(document.querySelector('#gpPack').style.getPropertyValue('--pl')) || 0; });
    const g = await geom2();
    const sx = Math.round(g.packL + g.packW * 0.2), sy = Math.round(g.stripTop + g.stripH / 2);
    for (let k = 0; k < 4; k++) {
      await pe2('#gpPack .gp-strip', 'pointerdown', sx, sy);
      await p2g.waitForTimeout(25);
      await pe2('#gpPack', 'pointerup', sx, sy);
      await p2g.waitForTimeout(60);
      const now = await ev2(function () { return parseFloat(document.querySelector('#gpPack').style.getPropertyValue('--pl')) || 0; });
      const fin = await ev2(function () { return document.querySelector('#gpPack').classList.contains('finishing') || !!document.querySelector('#gpPack').getAttribute('data-done'); });
      if (now !== before || fin) return;
    }
  }
  // 等回弹彻底跑完（reeling 摘掉且 --pl 归零）
  async function settle2() {
    for (let i = 0; i < 60; i++) {
      const s = await st2();
      if (!/reeling/.test(s.cls) && s.pl === '0') return true;
      await p2g.waitForTimeout(60);
    }
    return false;
  }
  const st2 = function () { return ev2(function () { var p = document.querySelector('#gpPack'); return { pl: p.style.getPropertyValue('--pl'), done: p.getAttribute('data-done'), cls: p.className, finishing: p.classList.contains('finishing'), torn: p.classList.contains('torn') }; }); };
  try {
    await p2g.locator('#tabs [data-tab=game]').tap();
    await p2g.waitForSelector('#gpPack', { timeout: 10000 });
    await p2g.waitForTimeout(600);

    // 第 3 条：卡架滚动保留
    await ev2(function () { var s = document.querySelector('.gp-shelf'); s.scrollLeft = s.scrollWidth; });
    await p2g.waitForTimeout(250);
    const sb = await ev2(function () { var s = document.querySelector('.gp-shelf'); return { scrollLeft: s.scrollLeft, scrollWidth: s.scrollWidth, clientWidth: s.clientWidth, pageCls: document.getElementById('page').className }; });
    await click2('.gp-shelf [data-vendor=DeepSeek]');
    await p2g.waitForTimeout(900);
    const sa = await ev2(function () {
      var s = document.querySelector('.gp-shelf'); var pc = document.getElementById('page').className;
      var on = document.querySelector('.gp-shelf .gp-sp.on');
      return { scrollLeft: s.scrollLeft, on: on ? on.getAttribute('data-vendor') : null, pageCls: pc, hasPg: /pg-(fade|in-l|in-r)/.test(pc), packCls: document.querySelector('#gpPack').className };
    });
    await ev2(function () { var s = document.querySelector('.gp-shelf'); s.scrollLeft = 120; });
    await p2g.waitForTimeout(200);
    await click2('.gp-shelf [data-shelf=ur]');
    await p2g.waitForTimeout(1200);
    const sc = await ev2(function () { var s = document.querySelector('.gp-shelf'); var pc = document.getElementById('page').className; return { scrollLeft: s.scrollLeft, pageCls: pc, hasPg: /pg-(fade|in-l|in-r)/.test(pc) }; });
    rep.shelf = { before: sb, afterDeepSeek: sa, afterUR: sc };
    A('第3条 换卡包后卡架 scrollLeft 不被重置', sb.scrollLeft > 0 && sa.scrollLeft === sb.scrollLeft, 'before=' + sb.scrollLeft + ' after=' + sa.scrollLeft);
    A('第3条 再切靠前的包：scrollLeft 不被重置到 0（记录值）', sc.scrollLeft > 0, 'set=120 after=' + sc.scrollLeft);
    A('第3条 换包后 #page 无 pg-fade/pg-in-l/pg-in-r 残留', sa.hasPg === false && sc.hasPg === false, sa.pageCls + ' | ' + sc.pageCls);

    // 第 9 条：撕封条四组
    // t36：撕封条过程探针 —— rAF 逐帧 querySelector('#gpPack')（不缓存节点，整页重建也成立），
    // 把每次 finishing 出现 / 消失的 performance.now() 与对应 --pl 推到 window.__finLog；
    // 同时用捕获监听把每个合成 pointerup 的时间戳记到 window.__finUps（用来定位「第 9 次 tap 的 pointerup」）。
    await ev2(function () {
      window.__finLog = [];
      window.__finUps = [];
      window.__finOn = false;
      window.__finProbe = true;
      window.addEventListener('pointerup', function () {
        if (window.__finProbe) window.__finUps.push(+performance.now().toFixed(1));
      }, true);
      (function loop() {
        if (!window.__finProbe) return;
        var pk = document.querySelector('#gpPack');
        if (pk) {
          var on = pk.classList.contains('finishing');
          if (on !== window.__finOn) {
            window.__finOn = on;
            window.__finLog.push({ t: +performance.now().toFixed(1), on: on, pl: pk.style.getPropertyValue('--pl'), cls: pk.className });
          }
        }
        requestAnimationFrame(loop);
      })();
    });
    const d1 = await drag2(80);
    const t1a = await st2();
    await pe2('#gpPack', 'pointerup', d1.endX, d1.sy);
    await p2g.waitForTimeout(500);
    const t1b = await st2();
    await settle2();
    for (let i = 0; i < 5; i++) await tap2();
    const t4a = await st2();
    await p2g.waitForTimeout(1400);
    const t4b = await st2();
    await settle2();
    const per = [];
    for (let i = 1; i <= 9; i++) {
      await tap2();
      const upIdx = await ev2(function () { return (window.__finUps || []).length; });
      // t36 采样口径修正：finishing 是 110ms 的瞬态 class（实测 rAF 量化后 117~134ms），
      // 抢在窗口里读 --pl 会拿到 99.xx 的中间值（首跑就拿到 99.55）。判据仍要求 per[8].pl === '100.00'，
      // 所以这里改成等 finishing 窗口收口再采样；前 8 次 tap 不会进 finishing，poll 立刻返回，
      // 每 tap 只多 ≤16ms，远小于 REEL_HOLD_MS=900ms 的延迟回弹，不会改变连点行为。
      try {
        await p2g.waitForFunction(function () {
          var pk = document.querySelector('#gpPack');
          return !pk || !pk.classList.contains('finishing');
        }, null, { timeout: 600, polling: 16 });
      } catch (e) {}
      const s = await st2();
      per.push({ n: i, pl: s.pl, done: s.done, finishing: s.finishing, upIdx: upIdx });
      if (s.done) break;
    }
    await p2g.waitForTimeout(250);
    const t3 = await st2();
    rep.tear = { t1: { drag: d1, atDrag: t1a, afterRelease: t1b }, t4: { after5taps: t4a, afterHold: t4b }, t3: { perTap: per, after9: t3 } };
    A('第9条 ① 拖到 80% 松手 → 回弹到 0', t1a.pl === '80.00' && t1b.pl === '0', t1a.pl + ' -> ' + t1b.pl);
    A('第9条 ④ 连点 5 次停手 → 900ms 后回弹到 0', t4a.pl === '50.00' && t4b.pl === '0', t4a.pl + ' -> ' + t4b.pl);
    // t36：判据改为四项全成立 —— 连点 9 次 + __finLog 里存在一条起点晚于第 9 次 tap 的 pointerup 的 finishing 记录
    // + per[8].pl 到 '100.00' + t3.done === '1'。原 per[8].finishing === true 是 110ms 瞬态 class 的快照采样点，
    // 不再作判据，但保留在 data 里并附 finWindow 起止毫秒。
    const fin = await ev2(function () { return { log: window.__finLog || [], ups: window.__finUps || [] }; });
    const up9 = (per.length === 9 && per[8].upIdx > 0 && fin.ups[per[8].upIdx - 1] !== undefined) ? fin.ups[per[8].upIdx - 1] : null;
    const finStart = (up9 === null ? null : (fin.log.filter(function (e) { return e.on === true && e.t > up9; })[0] || null));
    const finEnd = (finStart === null ? null : (fin.log.filter(function (e) { return e.on === false && e.t >= finStart.t; })[0] || null));
    rep.tearFin = { up9: up9, finStart: finStart, finEnd: finEnd, log: fin.log, ups: fin.ups };
    A('第9条 ③ 连点 9 次 → 第 9 次即开袋（done=1）',
      per.length === 9 && !!finStart && per[8].pl === '100.00' && t3.done === '1',
      JSON.stringify(per.map(function (x) { return x.n + ':' + x.pl; })) + ' done=' + t3.done +
      ' finishing@9=' + (per.length === 9 ? per[8].finishing : 'n/a') +
      ' finWindow=' + (finStart ? finStart.t : 'none') + '~' + (finEnd ? finEnd.t : 'none') + 'ms' +
      ' up9=' + up9 + ' finLog=' + JSON.stringify(fin.log));
    // 摘探针：B 段其余部分（② 拖 90% 自带的 __t 探针）与 C / D 段都不受它影响
    await ev2(function () { window.__finProbe = false; window.__finOn = false; });
    await p2g.waitForSelector('#gpOv', { timeout: 8000 }).catch(function () {});
    await p2g.waitForSelector('#gpOv.landed', { timeout: 8000 }).catch(function () {});
    await ev2(function () { var c = document.querySelector('#gpOv .gp-card'); if (c) c.click(); });
    await p2g.waitForTimeout(1000);
    await ev2(function () { var o = document.getElementById('gpOv'); if (o) o.click(); });
    await p2g.waitForTimeout(800);

    // ② 拖到 90% 不松手 → 自动撕完（rAF 计时）
    await ev2(function () {
      window.__t = { a: 0, fin: 0, b: 0, pl: [] };
      (function loop() {
        var p = document.querySelector('#gpPack');
        if (p) {
          var v = parseFloat(p.style.getPropertyValue('--pl')) || 0;
          if (!window.__t.a && v >= 90) window.__t.a = performance.now();
          if (!window.__t.fin && p.classList.contains('finishing')) window.__t.fin = performance.now();
          if (!window.__t.b && p.getAttribute('data-done')) window.__t.b = performance.now();
          if (window.__t.pl.length < 600) window.__t.pl.push(+v.toFixed(1));
        }
        if (!window.__t.b) requestAnimationFrame(loop);
      })();
    });
    const d2 = await drag2(90);
    const t2a = await st2();
    await p2g.waitForTimeout(600);
    const t2b = await st2();
    const tm = await ev2(function () {
      return { t90: +window.__t.a.toFixed(1), tFin: +window.__t.fin.toFixed(1), tDone: +window.__t.b.toFixed(1),
        ms90toDone: window.__t.b && window.__t.a ? +(window.__t.b - window.__t.a).toFixed(1) : null,
        plTrace: window.__t.pl.filter(function (v, i, a) { return i === 0 || v !== a[i - 1]; }).slice(0, 30) };
    });
    rep.tear.t2 = { drag: d2, atDrag: t2a, after: t2b, timing: tm };
    A('第9条 ② 拖到 90% 不松手 → 自动撕完（done=1）', parseFloat(t2a.pl) >= 90 && (t2a.finishing === true || parseFloat(t2a.pl) >= 90) && t2b.done === '1', t2a.pl + ' finishing=' + t2a.finishing + ' -> ' + t2b.pl + ' done=' + t2b.done);
    A('第9条 ② 90% → 撕完耗时在 100~260ms 区间', tm.ms90toDone > 100 && tm.ms90toDone < 260, 'ms90toDone=' + tm.ms90toDone + ' trace=' + JSON.stringify(tm.plTrace));
    await p2g.waitForSelector('#gpOv', { timeout: 8000 }).catch(function () {});
    await p2g.waitForSelector('#gpOv.landed', { timeout: 8000 }).catch(function () {});
    await ev2(function () { var c = document.querySelector('#gpOv .gp-card'); if (c) c.click(); });
    await p2g.waitForTimeout(1000);
    await ev2(function () { var o = document.getElementById('gpOv'); if (o) o.click(); });
    await p2g.waitForTimeout(800);
    // 第 4 条：UR 光柱（verify-ur-*.png）
    await click2('.gp-shelf [data-shelf=ur]');
    await p2g.waitForTimeout(700);
    await drag2(90);
    await p2g.waitForSelector('#gpOv', { timeout: 8000 }).catch(function () {});
    await p2g.waitForTimeout(120);
    await shot2('verify-ur-rays.png');
    const rays = await ev2(function () {
      var ov = document.getElementById('gpOv');
      var r = ov ? ov.querySelector('.gp-ov-rays') : null;
      var cs = r ? getComputedStyle(r) : null;
      return { ov: !!ov, ovNodes: ov ? ov.querySelectorAll('*').length : 0,
        bg: cs ? cs.backgroundImage.slice(0, 200) : '', mask: cs ? (cs.webkitMaskImage || cs.maskImage || '').slice(0, 160) : '',
        anim: cs ? cs.animationName : '', w: cs ? cs.width : '', doc: { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth } };
    });
    rep.fx = { rays: rays };
    A('第4条 光柱用 repeating-conic-gradient 软边（色带两端 alpha 归零）', rays.bg.indexOf('repeating-conic-gradient') >= 0 && rays.bg.indexOf('0deg') >= 0, rays.bg);
    A('第4条 光柱带 radial 软化遮罩（无棱角色块）', rays.mask.indexOf('radial-gradient') >= 0, rays.mask);
    A('第4条 光柱不撑出横向溢出', rays.doc.sw <= rays.doc.cw, JSON.stringify(rays.doc));
    await p2g.waitForSelector('#gpOv.landed', { timeout: 8000 }).catch(function () {});
    await ev2(function () { var c = document.querySelector('#gpOv .gp-card'); if (c) c.click(); });
    await p2g.waitForTimeout(700);
    await shot2('verify-ur-burst.png');
    const burst = await ev2(function () {
      var ov = document.getElementById('gpOv');
      var cs = ov ? getComputedStyle(ov, '::before') : null;
      return { ovCls: ov ? ov.className : '', ovNodes: ov ? ov.querySelectorAll('*').length : 0,
        burstBg: cs ? cs.backgroundImage.slice(0, 200) : '', burstMask: cs ? (cs.webkitMaskImage || cs.maskImage || '').slice(0, 160) : '',
        burstAnim: cs ? cs.animationName : '', doc: { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth } };
    });
    rep.fx.burst = burst;
    A('第4条 开卡爆发光柱同样软边 + 无横向溢出', burst.burstBg.indexOf('repeating-conic-gradient') >= 0 && burst.burstMask.indexOf('radial-gradient') >= 0 && burst.doc.sw <= burst.doc.cw, JSON.stringify(burst));
    await ev2(function () { var c = document.querySelector('#gpOv .gp-card'); if (c) c.click(); });
    await p2g.waitForTimeout(900);
    await shot2('verify-ur-detail.png');
    const det = await ev2(function () {
      var d = document.getElementById('gpDetail');
      var cs = d ? getComputedStyle(d, '::before') : null;
      return { cls: d ? d.className : '', burstMask: cs ? (cs.webkitMaskImage || cs.maskImage || '').slice(0, 160) : '', doc: { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth } };
    });
    rep.fx.detail = det;
    A('第4条 详情页背景光晕也是软边 + 无横向溢出', det.cls.indexOf('ur-burst') >= 0 && det.burstMask.indexOf('radial-gradient') >= 0 && det.doc.sw <= det.doc.cw, JSON.stringify(det));
    // ================= C. t27：抽卡新功能回归断言（rev-game G-12 的 13 条） =================
    // 口径：只读 web/*，A/B 段一条不改；任何一条失败先看 data 字段定位是代码 bug 还是断言写错。
    try {
      const LIM2 = { SR: 10, SSR: 45, UR: 80 };
      const closeDlgs2 = async function () {
        for (let k = 0; k < 10; k++) {
          const has = await ev2(function () { return !!document.getElementById('gpDlg'); });
          if (!has) return k;
          await ev2(function () { var ok = document.querySelector('#gpDlg .gp-dlg-ok'); if (ok) ok.click(); });
          await p2g.waitForTimeout(350);
        }
        return -1;
      };
      // 收场：关详情 → 关演出层（走 handleBack，等价于点「收下」）→ 关升级弹窗
      const reopen2 = async function () {
        await ev2(function () { var x = document.querySelector('#gpDetail [data-dclose]'); if (x) x.click(); });
        await p2g.waitForTimeout(250);
        await ev2(function () { if (window.Game && window.Game.handleBack) window.Game.handleBack(); });
        await p2g.waitForTimeout(1000);
        await closeDlgs2();
        await p2g.waitForTimeout(400);
      };
      const geomIn2 = function () { return ev2(function () {
        var e = document.getElementById('gpPackIn'), er = e.getBoundingClientRect();
        var st = document.querySelector('#gpPack .gp-strip');
        return { inL: er.left, inW: er.width, inT: er.top, inH: er.height, stripHasIn: st.contains(e) };
      }); };
      // 长按蓄满（HOLD_MS=1100）→ openBurst；起点在 #gpPackIn（不在 .gp-strip 上）
      const holdOpen2 = async function () {
        const g = await geomIn2();
        const x = Math.round(g.inL + g.inW * 0.5), y = Math.round(g.inT + g.inH * 0.6);
        await pe2('#gpPackIn', 'pointerdown', x, y);
        await p2g.waitForTimeout(1300);
        await pe2('#gpPack', 'pointerup', x, y);
        await p2g.waitForSelector('#gpOv', { timeout: 10000 });
        return await ev2(function () {
          var ov = document.getElementById('gpOv');
          var c = ov.querySelector('.gp-card');
          return { cls: ov.className, h3: ov.querySelector('h3') ? ov.querySelector('h3').textContent : null,
            n: ov._res ? ov._res.cards.length : -1,
            rars: ov._res ? ov._res.cards.map(function (m) { return m.rarity; }) : null,
            withStack: !!ov.querySelector('.gp-cards.with-stack'), burst: !!ov.querySelector('.gp-ov-burst'),
            domCards: ov.querySelectorAll('.gp-card').length, sheets: ov.querySelectorAll('.gp-stack-sheet').length,
            dataI: c ? c.getAttribute('data-i') : null,
            packs: window.Game.packCounts(), pity: JSON.parse(localStorage.getItem('mh:game.json')).pity };
        });
      };
      // 按 game.js advancePity 的规则，从起始 pity 复算整段稀有度序列应得的 since / best
      const replayPity = function (before, rars) {
        const RAR = ['R', 'SR', 'SSR', 'UR'];
        const since = { SR: before.since.SR, SSR: before.since.SSR, UR: before.since.UR };
        const best = { SR: before.best.SR, SSR: before.best.SSR, UR: before.best.UR };
        const peak = { SR: since.SR, SSR: since.SSR, UR: since.UR };
        const beforeSR = [], cappedR = [];
        rars.forEach(function (r, idx) {
          const i = RAR.indexOf(r);
          beforeSR.push(since.SR);
          if (since.SR >= LIM2.SR - 1 && i < 1) cappedR.push(idx);
          [['SR', 1], ['SSR', 2], ['UR', 3]].forEach(function (it) {
            const k = it[0];
            if (i >= it[1]) { if (since[k] > best[k]) best[k] = since[k]; since[k] = 0; }
            else since[k] = Math.min(since[k] + 1, LIM2[k] - 1);
            if (since[k] > peak[k]) peak[k] = since[k];
          });
        });
        return { since: since, best: best, peak: peak, beforeSR: beforeSR, cappedR: cappedR };
      };
      const cur2 = function () { return ev2(function () {
        var ov = document.getElementById('gpOv'); if (!ov) return null;
        var c = ov.querySelector('.gp-card');
        return { i: c ? +c.getAttribute('data-i') : null, settled: c ? c.classList.contains('settled') : false,
          sheets: ov.querySelectorAll('.gp-stack-sheet').length };
      }); };
      const settleCard2 = async function () {
        for (let k = 0; k < 12; k++) {
          const s = await cur2();
          if (!s || s.settled) return s;
          await ev2(function () { var c = document.querySelector('#gpOv .gp-card'); if (c) c.click(); });
          await p2g.waitForTimeout(760);
        }
        return await cur2();
      };
      // 左右划：pointerdown 派在 #gpOv 上，pointermove / pointerup 派在 window 上（game.js:1586-1589）
      const swipe2 = function (dx) { return ev2(function (d) {
        var ov = document.getElementById('gpOv'); if (!ov) return;
        var r = ov.getBoundingClientRect(), cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height * 0.55);
        function mk(type, xx) { return new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: xx, clientY: cy, screenX: xx, screenY: cy, pointerId: 23, pointerType: 'touch', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }); }
        ov.dispatchEvent(mk('pointerdown', cx));
        window.dispatchEvent(mk('pointermove', cx + d * 0.5));
        window.dispatchEvent(mk('pointermove', cx + d));
        window.dispatchEvent(mk('pointerup', cx + d));
      }, dx); };

      // ---- C0 收场：B 段结束时 #gpDetail / #gpOv 还开着 ----
      await reopen2();
      await click2('.gp-shelf [data-shelf=basic]');
      await p2g.waitForTimeout(900);

      // ---- ③ 卡包 3D 浮动与 PK_SLABS = 3 ----
      const slab = await ev2(function () {
        var pk = document.querySelector('#gpPack'), ns = pk.querySelectorAll('.gp-pk-slab'), arr = [], direct = 0;
        for (var i = 0; i < ns.length; i++) {
          var el = ns[i], cs = getComputedStyle(el), tr = cs.transform || '', z = null;
          if (tr.indexOf('matrix3d(') === 0) { var ps = tr.slice(9, -1).split(','); if (ps.length === 16) z = +ps[14]; }
          if (el.parentNode === pk) direct++;
          arr.push({ d: el.style.getPropertyValue('--d'), cls: el.className, z: z, an: cs.animationName });
        }
        return { n: ns.length, direct: direct, arr: arr, inPackIn: pk.querySelectorAll('.gp-pack-in .gp-pk-slab').length };
      });
      const slabDs = slab.arr.map(function (x) { return x.d; }).sort().join(',');
      const slabZmax = Math.max.apply(null, slab.arr.map(function (x) { return Math.abs(x.z || 0); }));
      A('G-12③ 卡包 3D 浮动：PK_SLABS = 3（#gpPack 下 3 层 slab，--d = 1/2/3，总厚 13.5px）',
        slab.n === 3 && slab.direct === 3 && slabDs === '1,2,3' && Math.abs(slabZmax - 13.5) < 0.01,
        'n=' + slab.n + ' direct=' + slab.direct + ' d=' + slabDs + ' zmax=' + slabZmax + ' inPackIn=' + slab.inPackIn + ' ' + JSON.stringify(slab.arr));

      // ---- ⑬ 几率面板与 rates() 一致 ----
      await click2('[data-odds]');
      await p2g.waitForTimeout(400);
      const odds = await ev2(function () {
        var ob = document.getElementById('gpOdds');
        var chips = Array.prototype.map.call(ob.querySelectorAll('.gp-ochip'), function (c) { return c.textContent; });
        var st = window.Game.status(), lv = st.level, k = Math.max(0, lv - 1), t = 1 - Math.exp(-k / 28);
        var ur = +(0.25 + 1.55 * t).toFixed(3), ssr = +(1.60 + 6.40 * t).toFixed(3), sr = +(10.50 + 16.50 * t).toFixed(2);
        var exp = { R: +(100 - sr - ssr - ur).toFixed(3), SR: sr, SSR: ssr, UR: ur };
        var pct = function (v) {
          if (v >= 99.9) return '≈100%';
          if (v >= 10) return v.toFixed(1) + '%';
          if (v >= 1) return (v % 1 ? v.toFixed(1) : v) + '%';
          return v.toFixed(v < 0.1 ? 3 : 2) + '%';
        };
        var want = ['R', 'SR', 'SSR', 'UR'].map(function (r) { return r + pct(exp[r]); });
        return { hidden: ob.hidden, chips: chips, level: lv, api: st.rates, exp: exp, want: want,
          same: JSON.stringify(st.rates) === JSON.stringify(exp) };
      });
      A('G-12⑬ 几率面板与 rates(level) 数值一致（面板文字 === pct(rates)，rates() === 公式）',
        odds.hidden === false && odds.chips.join('|') === odds.want.join('|') && odds.same === true,
        'level=' + odds.level + ' chips=' + JSON.stringify(odds.chips) + ' want=' + JSON.stringify(odds.want) + ' api=' + JSON.stringify(odds.api));

      // ---- ⑫ 音效开关 ----
      const snd2 = function () { return ev2(function () {
        var s = document.querySelector('.gp-snd');
        return { pressed: s ? s.getAttribute('aria-pressed') : null, en: window.GameSound ? window.GameSound.isEnabled() : null,
          ls: localStorage.getItem('mh:game-sound.json') };
      }); };
      const sn0 = await snd2();
      await click2('.gp-snd');
      await p2g.waitForTimeout(200);
      const sn1 = await snd2();
      await click2('.gp-snd');
      await p2g.waitForTimeout(200);
      const sn2 = await snd2();
      A('G-12⑫ 音效开关：aria-pressed 翻转 + GameSound.isEnabled() 同步 + game-sound.json {on:…} 落盘',
        sn0.pressed === 'true' && sn0.en === true && sn1.pressed === 'false' && sn1.en === false && sn1.ls === '{"on":false}' && sn2.pressed === 'true' && sn2.en === true && sn2.ls === '{"on":true}',
        JSON.stringify([sn0, sn1, sn2]));
      await click2('[data-odds]');
      await p2g.waitForTimeout(300);

      // ---- ⑥ 任意起点划开袋口 ----
      const gi = await geomIn2();
      const ax = Math.round(gi.inL + gi.inW * 0.5), ay = Math.round(gi.inT + gi.inH * 0.6);
      await pe2('#gpPackIn', 'pointerdown', ax, ay);
      const downCls = await ev2(function () { return document.querySelector('#gpPack').className; });
      let pl6 = 0, mv6 = 0, x6 = ax;
      for (let i = 0; i < 300; i++) {
        x6 += 4; mv6++;
        await pe2('#gpPack', 'pointermove', x6, ay);
        pl6 = await ev2(function () { return parseFloat(document.querySelector('#gpPack').style.getPropertyValue('--pl')) || 0; });
        if (pl6 >= 60) break;
      }
      const midCls = await ev2(function () { return document.querySelector('#gpPack').className; });
      await pe2('#gpPack', 'pointerup', x6, ay);
      await p2g.waitForTimeout(900);
      const after6 = await st2();
      await settle2();
      A('G-12⑥ 任意起点划开袋口：pointerdown 不在 .gp-strip 上（卡包中部）也能撕，--pl 照样推进',
        gi.stripHasIn === false && downCls.indexOf('holding') >= 0 && pl6 >= 50 && midCls.indexOf('holding') < 0 && after6.done === null,
        'start=(' + ax + ',' + ay + ') stripContainsPackIn=' + gi.stripHasIn + ' downCls=' + downCls + ' pl=' + pl6 + ' moves=' + mv6 + ' midCls=' + midCls + ' after=' + JSON.stringify(after6));

      // ---- ⑦ 长按蓄满开多包 + ④ stack 张数与 i 序号 + ⑧ 保底推进 ----
      const packsBefore = await ev2(function () { return window.Game.packCounts(); });
      const pityBefore = await ev2(function () { return JSON.parse(localStorage.getItem('mh:game.json')).pity; });
      const ov7 = await holdOpen2();
      const wantN = Math.min(10, packsBefore.basic);
      A('G-12⑦ 长按蓄满开多包：openBurst 张数 === min(10, 持有包数)（基础包 30 → 一次 10 张）',
        ov7.n === wantN && ov7.packs.basic === packsBefore.basic - wantN && ov7.cls.indexOf('stack') >= 0 && (ov7.h3 || '').indexOf('× ' + wantN) >= 0,
        'before=' + packsBefore.basic + ' n=' + ov7.n + ' after=' + ov7.packs.basic + ' h3=' + ov7.h3 + ' cls=' + ov7.cls);
      await p2g.waitForSelector('#gpOv.landed', { timeout: 10000 });
      // ---- ⑤ 左右划双向：第 1 张右划不越界，左划 i+1，右划 i-1 ----
      const s5a = await settleCard2();
      await swipe2(120);
      await p2g.waitForTimeout(650);
      const s5b = await ev2(function () {
        var ov = document.getElementById('gpOv'), c = ov ? ov.querySelector('.gp-card') : null;
        return { i: c ? +c.getAttribute('data-i') : null, reset: c ? c.classList.contains('swipe-reset') : false,
          swiping: c ? c.classList.contains('swiping') : null, sheets: ov ? ov.querySelectorAll('.gp-stack-sheet').length : -1 };
      });
      await swipe2(-120);
      await p2g.waitForTimeout(650);
      const s5c = await settleCard2();
      await swipe2(120);
      await p2g.waitForTimeout(650);
      const s5d = await settleCard2();
      A('G-12⑤ 左右划双向：第 1 张右划不越界（i 不变、卡片弹回原位），左划 i+1，右划 i-1',
        !!s5a && s5a.i === 0 && s5b.i === 0 && s5b.reset === true && s5b.swiping === false && s5b.sheets === s5a.sheets &&
        !!s5c && s5c.i === 1 && s5c.sheets === s5a.sheets - 1 && !!s5d && s5d.i === 0 && s5d.sheets === s5a.sheets,
        'i0=' + JSON.stringify(s5a) + ' rightSwipe=' + JSON.stringify(s5b) + ' leftSwipe=' + JSON.stringify(s5c) + ' rightBack=' + JSON.stringify(s5d));
      const seq4 = [], sheetSeq = [];
      for (let k = 0; k < ov7.n; k++) {
        const s = await settleCard2();
        if (!s) { seq4.push('GONE'); break; }
        seq4.push(s.i); sheetSeq.push(s.sheets);
        if (s.i >= ov7.n - 1) break;
        await swipe2(-120);
        await p2g.waitForTimeout(650);
      }
      const wantSeq = [];
      for (let i = 0; i < ov7.n; i++) wantSeq.push(i);
      const sheetsOk = sheetSeq.every(function (v, i) { return v === ov7.n - 1 - i; });
      A('G-12④ 多张折叠 stack：.gp-ov.stack .gp-cards.with-stack 存在，卡牌张数 === 包数，.gp-card 的 i 序号连续 0..n-1',
        ov7.withStack === true && ov7.burst === true && ov7.domCards === 1 && seq4.join(',') === wantSeq.join(',') && sheetsOk,
        'n=' + ov7.n + ' domCards=' + ov7.domCards + ' seq=' + JSON.stringify(seq4) + ' sheets=' + JSON.stringify(sheetSeq) + ' withStack=' + ov7.withStack + ' burst=' + ov7.burst);
      const rp1 = replayPity(pityBefore, ov7.rars);
      A('G-12⑧ 保底计数推进：since / best 与「按实际抽到的稀有度序列复算」完全一致（落盘 mh:game.json）',
        JSON.stringify(rp1.since) === JSON.stringify(ov7.pity.since) && JSON.stringify(rp1.best) === JSON.stringify(ov7.pity.best),
        'rars=' + JSON.stringify(ov7.rars) + ' before=' + JSON.stringify(pityBefore) + ' want=' + JSON.stringify({ since: rp1.since, best: rp1.best }) + ' got=' + JSON.stringify(ov7.pity));
      const pl1 = await ev2(function () { return window.Game.status().pityLeft; });
      const leftOk = ['SR', 'SSR', 'UR'].every(function (k) { return pl1[k] === Math.max(1, LIM2[k] - ov7.pity.since[k]); });
      const capOk = ['SR', 'SSR', 'UR'].every(function (k) { return ov7.pity.since[k] >= 0 && ov7.pity.since[k] <= LIM2[k] - 1; });
      A('G-12⑧ pityLeft(k) === max(1, PITY_LIMIT[k] - since[k])，且 since 永不超过 PITY_LIMIT[k]-1',
        leftOk && capOk, 'pityLeft=' + JSON.stringify(pl1) + ' since=' + JSON.stringify(ov7.pity.since) + ' limit=' + JSON.stringify(LIM2));
      await reopen2();

      // ---- ⑧ 全 R 桩：since.SR 封顶 PITY_LIMIT.SR-1，封顶后下一包被保底抬档 ----
      const packsB2 = await ev2(function () { return window.Game.packCounts(); });
      const pityB2 = await ev2(function () { return JSON.parse(localStorage.getItem('mh:game.json')).pity; });
      await ev2(function () { window.__r0 = Math.random; Math.random = function () { return 0.1; }; });
      const ov8 = await holdOpen2();
      await ev2(function () { if (window.__r0) { Math.random = window.__r0; window.__r0 = null; } });
      const rp2 = replayPity(pityB2, ov8.rars);
      A('G-12⑧ 多包连开（count=10）全 R 桩：since 逐张 +1 并封顶在 PITY_LIMIT[k]-1（与按稀有度序列复算一致）',
        ov8.n === Math.min(10, packsB2.basic) && JSON.stringify(rp2.since) === JSON.stringify(ov8.pity.since) && JSON.stringify(rp2.best) === JSON.stringify(ov8.pity.best) && rp2.peak.SR === LIM2.SR - 1,
        'rars=' + JSON.stringify(ov8.rars) + ' before=' + JSON.stringify(pityB2.since) + ' want=' + JSON.stringify(rp2.since) + ' got=' + JSON.stringify(ov8.pity.since) + ' peakSR=' + rp2.peak.SR);
      A('G-12⑧ 多包连开（count=10）保底到期那一包必须被 pityFloor 抬到该档及以上（cappedR 为空）',
        rp2.cappedR.length === 0,
        'cappedR=' + JSON.stringify(rp2.cappedR) + ' before=' + JSON.stringify(pityB2.since) + ' rars=' + JSON.stringify(ov8.rars) + ' gotSince=' + JSON.stringify(ov8.pity.since));
      await reopen2();

      // ---- ⑧ 单包逐张开（count=1）：保底到期那一包必须抬档（与多包连开同一语义的两条路径） ----
      await ev2(function () { window.Game.grantPacks({ basic: 20 }); });
      await p2g.waitForTimeout(400);
      await ev2(function () { window.__r0 = Math.random; Math.random = function () { return 0.1; }; });
      const singleRows = [];
      for (let k = 0; k < 14; k++) {
        const row = await ev2(function () {
          var g0 = JSON.parse(localStorage.getItem('mh:game.json'));
          var before = g0.pity && g0.pity.since ? g0.pity.since.SR : 0;
          var res = window.Game.quickOpenPack('basic', null, 1);
          var g1 = JSON.parse(localStorage.getItem('mh:game.json'));
          var after = g1.pity && g1.pity.since ? g1.pity.since.SR : -1;
          return { before: before, rar: res && res.cards[0] ? res.cards[0].rarity : null, after: after };
        });
        singleRows.push(row);
        if (row.before >= LIM2.SR - 1) break;
      }
      await ev2(function () { if (window.__r0) { Math.random = window.__r0; window.__r0 = null; } });
      const due = singleRows[singleRows.length - 1];
      A('G-12⑧ 单包逐张开（count=1）：since.SR 封顶 PITY_LIMIT.SR-1 = 9 后，下一包被 pityFloor 抬到 SR 及以上且 since 归零',
        !!due && due.before === LIM2.SR - 1 && ['SR', 'SSR', 'UR'].indexOf(due.rar) >= 0 && due.after === 0,
        JSON.stringify(singleRows));
      await reopen2();

      // ---- ⑦ 张数 === 持有包数（厂家包 2 张，未触 10 张上限） ----
      await click2('.gp-shelf [data-vendor=DeepSeek]');
      await p2g.waitForTimeout(900);
      const vendBefore = await ev2(function () { return window.Game.packCounts(); });
      const ov7b = await holdOpen2();
      A('G-12⑦ 张数 === 持有包数：厂家包（DeepSeek ×2）长按一次开完 2 张',
        ov7b.n === vendBefore.v.DeepSeek && ov7b.packs.v.DeepSeek === 0 && (ov7b.h3 || '').indexOf('DeepSeek') >= 0,
        'before=' + vendBefore.v.DeepSeek + ' n=' + ov7b.n + ' after=' + ov7b.packs.v.DeepSeek + ' h3=' + ov7b.h3);
      await reopen2();

      // ---- ② UR 光柱 / 爆发不产生横向溢出（全 UR 桩，stack 才有 .gp-ov-burst） ----
      await click2('.gp-shelf [data-shelf=basic]');
      await p2g.waitForTimeout(900);
      await ev2(function () { window.__r0 = Math.random; Math.random = function () { return 0.999; }; });
      const ov9 = await holdOpen2();
      await ev2(function () { if (window.__r0) { Math.random = window.__r0; window.__r0 = null; } });
      await p2g.waitForSelector('#gpOv.landed', { timeout: 10000 });
      await ev2(function () { var c = document.querySelector('#gpOv .gp-card'); if (c) c.click(); });
      await p2g.waitForTimeout(800);
      await ev2(function () { var c = document.querySelector('#gpOv .gp-card'); if (c) c.click(); });
      await p2g.waitForTimeout(1000);
      const ur2 = await ev2(function () {
        var ov = document.getElementById('gpOv'), d = document.getElementById('gpDetail'), fx = document.getElementById('gpFx');
        return { fx: !!fx, fxHidden: fx ? fx.hidden : null,
          ovCls: ov ? ov.className : null, ovBurst: ov ? !!ov.querySelector('.gp-ov-burst') : null,
          ovBefore: ov ? getComputedStyle(ov, '::before').backgroundImage.slice(0, 60) : null,
          det: !!d, detCls: d ? d.className : null,
          detBefore: d ? getComputedStyle(d, '::before').backgroundImage.slice(0, 60) : null,
          doc: { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth },
          rars: ov && ov._res ? ov._res.cards.map(function (m) { return m.rarity; }) : null,
          stardust: window.Game.status().stardust };
      });
      A('G-12② UR 光柱 / 爆发不产生横向溢出（#gpFx + .gp-ov.ur-burst::before + .gp-detail.ur-burst::before + .gp-ov-burst 同时在场）',
        ur2.fx === true && ur2.fxHidden === false && (ur2.ovCls || '').indexOf('ur-burst') >= 0 && ur2.ovBurst === true && (ur2.detCls || '').indexOf('ur-burst') >= 0 && ur2.doc.sw <= ur2.doc.cw,
        JSON.stringify(ur2));
      await reopen2();

      // ---- ① SSR 景色第二批延后插入 / stars 摘除 / endScn 收场 ----
      await click2('.gp-shelf [data-shelf=ssr]');
      await p2g.waitForTimeout(900);
      const lvS = await ev2(function () { return window.Game.status().level; });
      await ev2(function (lv) {
        var rt = window.Game.rates(lv), tot = rt.R + rt.SR + rt.SSR + rt.UR;
        window.__r0 = Math.random;
        Math.random = function () { return (rt.R + rt.SR + rt.SSR / 2) / tot; };
      }, lvS);
      const dS = await drag2(90);
      await p2g.waitForSelector('#gpOv', { timeout: 10000 });
      const ssr0 = await ev2(function () {
        if (window.__r0) { Math.random = window.__r0; window.__r0 = null; }
        var ov = document.getElementById('gpOv'), c = ov.querySelector('.gp-card'), scn = ov.querySelector('.gp-scn-fx');
        return { rar: ov._res.cards[0].rarity, key: ov._res.cards[0].key, cardCls: c ? c.className : null, scn: !!scn };
      });
      await p2g.waitForTimeout(500);
      const ssr1 = await ev2(function () {
        var ov = document.getElementById('gpOv'), scn = ov.querySelector('.gp-scn-fx');
        var kids = scn ? Array.prototype.map.call(scn.children, function (e) { return e.className; }) : [];
        var idx = function (name) { for (var k = 0; k < kids.length; k++) if (kids[k] === name) return k; return -1; };
        var iStars = idx('scn-stars'), iRays = idx('scn-rays'), iSun = idx('scn-sun'), iC1 = idx('scn-cloud c1'), iC3 = idx('scn-cloud c3'), iMtn = idx('scn-mtn b'), iMotes = idx('scn-motes'), iCap = idx('scn-cap');
        return { kids: kids, order: iStars >= 0 && iStars < iSun && iRays >= 0 && iRays < iSun && iC1 >= 0 && iC1 < iMtn && iC3 >= 0 && iC3 < iMtn && iMotes >= 0 && iMotes < iCap };
      });
      await p2g.waitForTimeout(3200);
      const ssr2 = await ev2(function () {
        var ov = document.getElementById('gpOv'), scn = ov.querySelector('.gp-scn-fx');
        return { scn: !!scn, stars: !!ov.querySelector('.scn-stars'), rays: !!ov.querySelector('.scn-rays'), motes: !!ov.querySelector('.scn-motes'), cloud: !!ov.querySelector('.scn-cloud'),
          kids: scn ? Array.prototype.map.call(scn.children, function (e) { return e.className; }) : null };
      });
      A('G-12① SSR 景色第二批延后插入：stars / rays 插在 sun 之前、云插在远山之前、浮尘插在标题之前（绘制顺序）',
        ssr0.rar === 'SSR' && ssr0.scn === true && ssr1.order === true,
        'drag=' + JSON.stringify(dS) + ' rar=' + ssr0.rar + ' key=' + ssr0.key + ' kids=' + JSON.stringify(ssr1.kids) + ' order=' + ssr1.order);
      A('G-12① 播完 3.5s 后 .scn-stars 已摘除（不残留），.gp-scn-fx 外壳还在；rays / motes / cloud 按设计常驻到 endScn',
        ssr2.scn === true && ssr2.stars === false && ssr2.rays === true && ssr2.motes === true && ssr2.cloud === true,
        JSON.stringify(ssr2));
      await ev2(function () { var c = document.querySelector('#gpOv .gp-card'); if (c) c.click(); });
      await p2g.waitForTimeout(950);
      const ssr3 = await ev2(function () { var ov = document.getElementById('gpOv'); return { scn: !!ov.querySelector('.gp-scn-fx'), settled: ov.querySelector('.gp-card').classList.contains('settled') }; });
      A('G-12① 点开 SSR 卡 → endScn 收场：.gp-scn-fx 整体摘除（含 rays / motes / cloud）',
        ssr3.scn === false && ssr3.settled === true, JSON.stringify(ssr3));
      await reopen2();

      // ---- ⑩ 收藏落盘 + 刷新后仍在 ----
      await click2('[data-seg=pack]');
      await p2g.waitForTimeout(600);
      await click2('.gp-bookbtn');
      await p2g.waitForTimeout(800);
      for (let k = 0; k < 8; k++) {
        const more = await ev2(function () { var m = document.querySelector('[data-poolmore]'); if (m) { m.click(); return true; } return false; });
        if (!more) break;
        await p2g.waitForTimeout(400);
      }
      const favKey = await ev2(function () { var t = document.querySelector('[data-book]'); return t ? t.getAttribute('data-book') : null; });
      const det0 = await ev2(function (k) {
        var btns = document.querySelectorAll('[data-book]'), hit = null;
        for (var i = 0; i < btns.length; i++) if (btns[i].getAttribute('data-book') === k) { hit = btns[i]; break; }
        if (hit) hit.click();
        var d = document.getElementById('gpDetail'), f = d ? d.querySelector('.gp-d-fav') : null;
        return { tiles: btns.length, found: !!hit, det: !!d, pressed: f ? f.getAttribute('aria-pressed') : null };
      }, favKey);
      await p2g.waitForTimeout(300);
      await click2('#gpDetail .gp-d-fav');
      await p2g.waitForTimeout(300);
      const det1 = await ev2(function (k) {
        var f = document.querySelector('#gpDetail .gp-d-fav');
        var g = JSON.parse(localStorage.getItem('mh:game.json'));
        return { pressed: f ? f.getAttribute('aria-pressed') : null, favs: g.favorites, has: !!(g.favorites && g.favorites[k]) };
      }, favKey);
      A('G-12⑩ 收藏落盘：详情页 .gp-d-fav 点击后 aria-pressed 翻转，localStorage[mh:game.json].favorites 含该卡 id',
        favKey !== null && det0.found === true && det0.pressed === 'false' && det1.pressed === 'true' && det1.has === true,
        'key=' + favKey + ' before=' + JSON.stringify(det0) + ' after=' + JSON.stringify(det1));
      await ev2(function () { var x = document.querySelector('#gpDetail [data-dclose]'); if (x) x.click(); });
      await p2g.waitForTimeout(400);
      // 刷新后仍在：另起一个浏览器上下文，把当前落盘存档当种子重新加载（不改 boot，不往 b2.logs 里加东西）
      const savedJson = await ev2(function () { return localStorage.getItem('mh:game.json'); });
      const ctx3 = await b2.browser.newContext({ viewport: { width: 360, height: 767 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: 'zh-CN',
        userAgent: 'Mozilla/5.0 (Linux; Android 12; V1981A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.120 Mobile Safari/537.36' });
      await ctx3.addInitScript(function (s) { try { localStorage.setItem('mh:SEED', s); } catch (e) {} }, savedJson);
      await ctx3.addInitScript(smoke.shim);
      const p3 = await ctx3.newPage();
      let fav2 = null;
      try {
        await p3.goto(b2.base, { waitUntil: 'load' });
        await p3.waitForTimeout(1200);
        await p3.locator('#tabs [data-tab=game]').tap();
        await p3.waitForSelector('#gpPack', { timeout: 10000 });
        await p3.waitForTimeout(600);
        await p3.evaluate(function () { var b = document.querySelector('.gp-bookbtn'); if (b) b.click(); });
        await p3.waitForTimeout(800);
        for (let k = 0; k < 8; k++) {
          const more = await p3.evaluate(function () { var m = document.querySelector('[data-poolmore]'); if (m) { m.click(); return true; } return false; });
          if (!more) break;
          await p3.waitForTimeout(400);
        }
        fav2 = await p3.evaluate(function (k) {
          var btns = document.querySelectorAll('[data-book]'), hit = null;
          for (var i = 0; i < btns.length; i++) if (btns[i].getAttribute('data-book') === k) { hit = btns[i]; break; }
          if (!hit) return { n: btns.length, found: false };
          hit.click();
          var f = document.querySelector('#gpDetail .gp-d-fav');
          return { n: btns.length, found: true, pressed: f ? f.getAttribute('aria-pressed') : null };
        }, favKey);
      } catch (e) { fav2 = { err: String((e && e.message) || e) }; }
      try { await ctx3.close(); } catch (e) {}
      A('G-12⑩ 刷新后仍在：新上下文按落盘存档重新加载，图鉴里该卡详情页 aria-pressed 仍为 true',
        fav2 !== null && fav2.found === true && fav2.pressed === 'true', JSON.stringify(fav2));

      // ---- ⑨ 星辰商店 ----
      await click2('[data-seg=reward]');
      await p2g.waitForTimeout(700);
      await click2('[data-shop]');
      await p2g.waitForTimeout(500);
      const shop0 = await ev2(function () {
        var d = document.getElementById('gpDlg'), bal = d ? d.querySelector('.gp-shop-bal b') : null;
        var items = d ? Array.prototype.map.call(d.querySelectorAll('[data-buy]'), function (b) { return { id: b.getAttribute('data-buy'), dis: b.hasAttribute('disabled'), price: (b.querySelector('i') || {}).textContent }; }) : null;
        return { dlg: !!d, title: d ? (d.querySelector('.gp-dlg-title') || {}).textContent : null, bal: bal ? bal.textContent : null,
          items: items, st: window.Game.status().stardust, packs: window.Game.packCounts() };
      });
      const WANT_PRICE = { basic: 10, sr: 30, ssr: 120, ur: 600, ten: 90, vend: 20 };
      const priceOk = !!shop0.items && shop0.items.length === 6 && shop0.items.every(function (it) { return it.price === WANT_PRICE[it.id] + ' 星辰' && it.dis === (shop0.st < WANT_PRICE[it.id]); });
      A('G-12⑨ 星辰商店价目：basic 10 / sr 30 / ssr 120 / ur 600 / ten 90 / vend 20，余额不足的按钮带 [disabled]',
        shop0.dlg === true && shop0.title === '星辰商店' && priceOk && String(shop0.st) === shop0.bal, JSON.stringify(shop0));
      await click2('#gpDlg [data-buy=basic]');
      await p2g.waitForTimeout(400);
      const shop1 = await ev2(function () {
        var d = document.getElementById('gpDlg'), bal = d ? d.querySelector('.gp-shop-bal b') : null;
        return { bal: bal ? bal.textContent : null, st: window.Game.status().stardust, packs: window.Game.packCounts(),
          items: d ? Array.prototype.map.call(d.querySelectorAll('[data-buy]'), function (b) { return b.getAttribute('data-buy') + ':' + (b.hasAttribute('disabled') ? 'D' : 'E'); }) : null };
      });
      A('G-12⑨ 购买 basic：stardust 扣 10、基础卡包 +1，商店面板余额同步刷新',
        shop1.st === shop0.st - 10 && shop1.packs.basic === shop0.packs.basic + 1 && String(shop1.st) === shop1.bal,
        JSON.stringify(shop1));
      const buyUr = await ev2(function () { var r = window.Game.buyStardust('ur'); return { r: r, st: window.Game.status().stardust, packs: window.Game.packCounts() }; });
      await click2('#gpDlg [data-buy=ur]');
      await p2g.waitForTimeout(300);
      const shop2 = await ev2(function () { return { st: window.Game.status().stardust, packs: window.Game.packCounts() }; });
      A('G-12⑨ 余额不足：ur 按钮 [disabled] 点不动，buyShop / buyStardust 都买不成（余额与卡包不变）',
        buyUr.r && buyUr.r.ok === false && shop2.st === shop1.st && shop2.packs.basic === shop1.packs.basic && shop2.packs.ur === shop1.packs.ur,
        JSON.stringify({ buyUr: buyUr, after: shop2 }));
      await closeDlgs2();
      await p2g.waitForTimeout(500);

      // ---- ⑪ 存档导出 / 复制 / 坏存档被拒 / 重置 ----
      await click2('[data-saveexp]');
      await p2g.waitForTimeout(500);
      const exp0 = await ev2(function () {
        var ta = document.getElementById('gpSaveTa'), v = ta ? ta.value : '', dec = null;
        try { dec = JSON.parse(decodeURIComponent(escape(atob(v)))); } catch (e) { dec = { err: String((e && e.message) || e) }; }
        var d = document.getElementById('gpDlg');
        return { dlg: !!d, title: d ? (d.querySelector('.gp-dlg-title') || {}).textContent : null, len: v.length, ro: ta ? ta.getAttribute('readonly') : null,
          dec: dec, st: window.Game.status(), packs: window.Game.packCounts() };
      });
      const expOk = exp0.dlg === true && exp0.title === '导出存档' && exp0.len > 100 && exp0.ro !== null && !!exp0.dec && !exp0.dec.err &&
        exp0.dec.level === exp0.st.level && !!exp0.dec.packs && exp0.dec.packs.basic === exp0.packs.basic && !!exp0.dec.pity && !!exp0.dec.favorites;
      A('G-12⑪ 导出存档：textarea 同步有值（btoa(JSON.stringify(S)) 能解回当前存档）且 readonly',
        expOk, 'len=' + exp0.len + ' title=' + exp0.title + ' level=' + (exp0.dec && exp0.dec.level) + ' basic=' + (exp0.dec && exp0.dec.packs && exp0.dec.packs.basic));
      await click2('#gpDlg .gp-dlg-ok');
      await p2g.waitForTimeout(350);
      const toast1 = await ev2(function () { var t = document.getElementById('toast'); return t ? { hidden: t.hidden, text: t.textContent } : null; });
      const dlgGone = await ev2(function () { return !document.getElementById('gpDlg'); });
      A('G-12⑪ 复制按钮：Native.copy 档位命中 → toast「存档文本已复制到剪贴板」+ 对话框关闭',
        !!toast1 && toast1.hidden === false && toast1.text === '存档文本已复制到剪贴板' && dlgGone === true,
        JSON.stringify({ toast: toast1, dlgGone: dlgGone }));
      await p2g.waitForTimeout(500);
      const structSnap = function () { return ev2(function () {
        var g = JSON.parse(localStorage.getItem('mh:game.json'));
        return JSON.stringify({ level: g.level, cells: g.cells, packs: g.packs, counts: g.counts, collected: g.collected,
          favorites: g.favorites, pity: g.pity, stardust: g.stardust, drawn: g.drawn, opens: g.opens });
      }); };
      const snap0 = await structSnap();
      const BADS = [
        JSON.stringify({ packs: { basic: 1, sr: 0, ssr: 0, ur: 0, v: {} }, level: 0, cells: 0, counts: { R: 0, SR: 0, SSR: 0, UR: 0 } }),
        JSON.stringify({ level: 3, cells: 0, counts: { R: 0, SR: 0, SSR: 0, UR: 0 } }),
        JSON.stringify({ packs: { basic: 1, sr: 0, ssr: 0, ur: 0, v: [] }, level: 3, cells: 0, counts: { R: 0, SR: 0, SSR: 0, UR: 0 } }),
        JSON.stringify({ packs: { basic: -1, sr: 0, ssr: 0, ur: 0, v: {} }, level: 3, cells: 0, counts: { R: 0, SR: 0, SSR: 0, UR: 0 } }),
        JSON.stringify({ packs: { basic: 1, sr: 0, ssr: 0, ur: 0, v: {} }, level: 3, cells: 0, counts: { R: 0, SR: 0 } }),
        JSON.stringify({ packs: { basic: 1, sr: 0, ssr: 0, ur: 0, v: {} }, level: 3, cells: 0, counts: { R: 0, SR: 0, SSR: 0, UR: 0 }, favorites: [] }),
        JSON.stringify({ packs: { basic: 1, sr: 0, ssr: 0, ur: 0, v: {} }, level: 3, cells: 0, counts: { R: 0, SR: 0, SSR: 0, UR: 0 }, days: {} })
      ];
      const REJECT = '存档内容不完整或已损坏，已拒绝导入，当前存档没有改动';
      const badRes = [];
      for (let i = 0; i < BADS.length; i++) {
        const hasDlg = await ev2(function () { return !!document.getElementById('gpDlg'); });
        if (!hasDlg) { await click2('[data-saveimp]'); await p2g.waitForTimeout(450); }
        await ev2(function (raw) { var ta = document.getElementById('gpSaveTa'); if (ta) ta.value = raw; }, BADS[i]);
        await click2('#gpDlg .gp-dlg-ok');
        await p2g.waitForTimeout(150);
        const mid = await ev2(function () { var m = document.getElementById('gpSaveMsg'), t = document.getElementById('toast'); return { cls: m ? m.className : null, text: m ? m.textContent : null, toast: t ? t.textContent : null }; });
        await p2g.waitForTimeout(500);
        const re = await ev2(function () { var d = document.getElementById('gpDlg'), ta = document.getElementById('gpSaveTa'), m = document.getElementById('gpSaveMsg'); return { dlg: !!d, title: d ? (d.querySelector('.gp-dlg-title') || {}).textContent : null, taLen: ta ? ta.value.length : -1, msg: m ? m.textContent : null }; });
        badRes.push({ i: i, mid: mid, re: re });
      }
      const snap1 = await structSnap();
      const rejN = badRes.filter(function (x) { return x.mid.cls === 'gp-save-msg is-err' && x.mid.text === REJECT && x.mid.toast === REJECT && x.re.dlg === true && x.re.title === '导入存档' && x.re.msg === REJECT; }).length;
      A('G-12⑪ 坏存档 7/7 被 saveLooksOk() 拒绝（面板 + toast 报错、对话框原样重开），game.json 结构字段未被改写',
        rejN === 7 && snap0 === snap1,
        'rejected=' + rejN + '/7 unchanged=' + (snap0 === snap1) + ' ' + JSON.stringify(badRes.map(function (x) { return x.mid.text; })));
      await ev2(function () { var c = document.querySelector('#gpDlg [data-act=cancel]'); if (c) c.click(); });
      await p2g.waitForTimeout(500);
      const soundBefore = await ev2(function () { return localStorage.getItem('mh:game-sound.json'); });
      await click2('[data-savereset]');
      await p2g.waitForTimeout(500);
      const rs0 = await ev2(function () { var d = document.getElementById('gpDlg'); return { dlg: !!d, title: d ? (d.querySelector('.gp-dlg-title') || {}).textContent : null, ok: d ? (d.querySelector('.gp-dlg-ok') || {}).textContent : null }; });
      // 点「确认重置」和读盘放在同一次 evaluate 里：onOk 是同步跑的，避开 15 tick 一次的定时 save 抢写
      const rs1 = await ev2(function () {
        var ok = document.querySelector('#gpDlg .gp-dlg-ok'); if (ok) ok.click();
        return { game: localStorage.getItem('mh:game.json'), sound: localStorage.getItem('mh:game-sound.json'),
          seed: localStorage.getItem('mh:SEED') !== null, st: window.Game.status(), packs: window.Game.packCounts(),
          toast: (document.getElementById('toast') || {}).textContent };
      });
      A('G-12⑪ resetSave() 只删 game.json：game-sound.json / SEED 一个字都不碰，内存状态回到 fresh()',
        rs0.dlg === true && rs0.title === '重置存档' && rs0.ok === '确认重置' && rs1.game === null && rs1.sound === soundBefore && rs1.sound !== null && rs1.seed === true &&
        rs1.st.level === 1 && rs1.st.stardust === 0 && rs1.packs.basic === 10 && rs1.packs.sr === 0 && rs1.packs.ssr === 0 && rs1.packs.ur === 0 && Object.keys(rs1.packs.v).length === 0 && rs1.toast === '抽卡存档已重置',
        JSON.stringify({ dlg: rs0, after: rs1 }));
      await p2g.waitForTimeout(500);
      rep.cDone = Date.now();
    } catch (e) {
      rep.errorC = String((e && e.stack) || e);
      A('C 段执行完成（无异常）', false, String((e && e.message) || e));
    }
    rep.logsB = b2.logs.slice();
  } catch (e) { rep.errorB = String((e && e.stack) || e); }
  await b2.close();

  // ================= D. t36：动效与层状态断言（11 组） =================
  // D 段独立 boot：只往 rep.asserts / rep.fail 追加，不动 A/B/C 段任何一条；logs 口径保持 logsA + logsB。
  try {
    const d = await runD({ only: process.env.T5_D_ONLY ? process.env.T5_D_ONLY.split(',') : null, sabotage: process.env.T5_D_SABOTAGE || '', sim: process.env.T5_D_MOTION_SIM === '1' });
    rep.d = { groups: d.groups, errorD: d.errorD };
    d.asserts.forEach(function (a) { rep.asserts.push(a); });
    rep.fail = rep.fail.concat(d.fail);
    rep.logsD = d.logsD;
  } catch (e) {
    rep.errorD = String((e && e.stack) || e);
    A('D 段执行完成（无异常）', false, String((e && e.message) || e));
  }
  rep.logs = (rep.logsA || []).concat(rep.logsB || []);
  return rep;
}


  // ================= D 段（t36）：动效与层状态断言（11 组） =================
  // 独立 boot，与 A/B/C 段互不干扰；每组自洽（自己收层 / 切 tab / 补包），可单独跑（opts.only）。
  // opts.sabotage = 组号（或 'all'）：往页面里注入一段违规 CSS/JS（page.evaluate，不碰产品文件），
  // 用来验证该组断言真的会失败；不传则应全绿。
  async function runD(opts) {
    opts = opts || {};
    const rep = { asserts: [], fail: [], groups: {}, logsD: [], errorD: null };
    function A(name, cond, data) { rep.asserts.push({ name: name, ok: !!cond, data: data === undefined ? '' : data }); if (!cond) rep.fail.push(name); }
    const only = opts.only && opts.only.length ? opts.only : null;
    const want = function (g) { return !only || only.indexOf(g) >= 0; };
    const sabOn = function (g) { return opts.sabotage === g || opts.sabotage === 'all'; };
    const b3 = await boot(opts.seed === undefined ? seedSave() : opts.seed);
    const p3 = b3.page;
    const ev = function (fn, arg) { return p3.evaluate(fn, arg); };
    const uninj = function (key) { return ev(function (k) {
      if (window.__sab && window.__sab[k]) { try { window.__sab[k](); } catch (e) {} delete window.__sab[k]; }
    }, key); };
    const clickSel = function (sel) { return ev(function (q) { var el = document.querySelector(q); if (!el) throw new Error('no ' + q); el.click(); }, sel); };
    const pe = async function (sel, type, x, y) {
      await ev(function (a) {
        var el = document.querySelector(a.sel); if (!el) throw new Error('no element ' + a.sel);
        el.dispatchEvent(new PointerEvent(a.type, { bubbles: true, cancelable: true, composed: true, clientX: a.x, clientY: a.y, screenX: a.x, screenY: a.y, pointerId: 11, pointerType: 'touch', isPrimary: true, button: 0, buttons: a.type === 'pointerup' ? 0 : 1 }));
      }, { sel: sel, type: type, x: x, y: y });
    };
    const geom = function () { return ev(function () {
      var pk = document.querySelector('#gpPack'); if (!pk) throw new Error('no #gpPack');
      var r = pk.getBoundingClientRect(), sb = pk.querySelector('.gp-strip').getBoundingClientRect();
      return { packL: r.left, packW: r.width, stripTop: sb.top, stripH: sb.height };
    }); };
    const st = function () { return ev(function () {
      var pk = document.querySelector('#gpPack');
      if (!pk) return { pl: null, done: null, cls: '', finishing: false, reeling: false, gripped: false, torn: false };
      return { pl: pk.style.getPropertyValue('--pl'), done: pk.getAttribute('data-done'), cls: pk.className,
        finishing: pk.classList.contains('finishing'), reeling: pk.classList.contains('reeling'),
        gripped: pk.classList.contains('gripped'), torn: pk.classList.contains('torn') };
    }); };
    const mouth = function () { return ev(function () {
      var m = document.querySelector('#gpPack .gp-mouth');
      return m ? getComputedStyle(m).opacity : null;
    }); };
    const goTab = async function (t) { await clickSel('#tabs [data-tab=' + t + ']'); await p3.waitForTimeout(450); };
    const topUp = function () { return ev(function () {
      if (window.Game && window.Game.grantPacks) { try { window.Game.grantPacks({ basic: 30, sr: 6, ssr: 3, ur: 3 }); } catch (e) {} }
      return window.Game && window.Game.packCounts ? window.Game.packCounts() : null;
    }); };
    async function prep() {
      for (let k = 0; k < 12; k++) {
        const open = await ev(function () {
          return !!document.getElementById('gpOv') || !!document.getElementById('gpDetail') || !!document.getElementById('gpDlg') ||
            !!(window.Chat && window.Chat.isOpen && window.Chat.isOpen());
        });
        if (!open) return k;
        await ev(function () {
          var x = document.querySelector('#gpDetail [data-dclose]'); if (x) x.click();
          if (window.Game && window.Game.handleBack) window.Game.handleBack();
          if (window.Chat && window.Chat.isOpen && window.Chat.isOpen()) window.Chat.close();
          var ok = document.querySelector('#gpDlg .gp-dlg-ok'); if (ok) ok.click();
        });
        await p3.waitForTimeout(400);
      }
      return -1;
    }
    async function drag(target) {
      const g = await geom();
      const sx = Math.round(g.packL + g.packW * 0.2), sy = Math.round(g.stripTop + g.stripH / 2);
      await pe('#gpPack .gp-strip', 'pointerdown', sx, sy);
      let x = sx, pl = 0;
      for (let i = 0; i < 400; i++) {
        x += 4;
        await pe('#gpPack', 'pointermove', x, sy);
        pl = await ev(function () { return parseFloat(document.querySelector('#gpPack').style.getPropertyValue('--pl')) || 0; });
        if (pl >= target || pl >= 100) break;
      }
      return { sx: sx, sy: sy, endX: x, pl: pl };
    }
    async function settle() {
      for (let i = 0; i < 80; i++) {
        const s = await st();
        if (!s.reeling && !s.finishing && s.pl === '0') return true;
        await p3.waitForTimeout(60);
      }
      return false;
    }
    const pgRe = /(^|\s)pg-(fade|in-l|in-r)(\s|$)/;

    try {
      // ---------- D1 页面切换后 pg-* 在 400ms 内摘掉 + transform 回 none ----------
      if (want('d1')) {
        const sab = sabOn('d1');
        if (sab) await ev(function () {
          // 破坏方式：把 #page 的 will-change 钉死（模拟复位定时器没跑 / 合成层残留），D1 的「无残留」判据必须报错。
          var s = document.createElement('style'); s.id = '__sab_d1';
          s.textContent = '#page{will-change:transform!important}';
          document.head.appendChild(s);
          window.__sab = window.__sab || {};
          window.__sab.d1 = function () { var e = document.getElementById('__sab_d1'); if (e && e.parentNode) e.parentNode.removeChild(e); };
        });
        await prep();
        await goTab('rank');
        await p3.waitForTimeout(500);
        const t0 = await ev(function () { return performance.now(); });
        await clickSel('#tabs [data-tab=news]');
        // 动画真正起点：pg-* class 出现的时刻（render() 重建完页面之后才加 class，click→class 之间是渲染耗时，不算动画）
        let tOn = null;
        try {
          await p3.waitForFunction(function () {
            var pg = document.getElementById('page');
            return !!pg && /(^|\s)pg-(fade|in-l|in-r)(\s|$)/.test(pg.className);
          }, null, { timeout: 1500, polling: 16 });
          tOn = await ev(function () { return performance.now(); });
        } catch (e) {}
        const during = await ev(function () { var pg = document.getElementById('page'); return { cls: pg.className, tr: getComputedStyle(pg).transform }; });
        // 规格口径「400ms 后全部摘掉」= 400ms 这个时刻之后必须已经摘干净；用 poll 等到位（带 1500ms 合理超时），
        // 不把毫秒数钉成判据（护栏：新增断言不许依赖具体毫秒数的脆弱窗口）。
        let gone = false, err = '';
        try {
          await p3.waitForFunction(function () {
            var pg = document.getElementById('page');
            return pg && !/(^|\s)pg-(fade|in-l|in-r)(\s|$)/.test(pg.className);
          }, null, { timeout: 1500, polling: 16 });
          gone = true;
        } catch (e) { err = String((e && e.message) || e); }
        const t1 = await ev(function () { return performance.now(); });
        const ms = +(t1 - t0).toFixed(1);
        const msFromOn = tOn === null ? null : +(t1 - tOn).toFixed(1);
        const after = await ev(function () {
          var pg = document.getElementById('page'), cs = getComputedStyle(pg);
          return { cls: pg.className, tr: cs.transform, an: cs.animationName, wc: cs.willChange, op: cs.opacity };
        });
        A('D1 页面切换后 #page 的 pg-fade / pg-in-l / pg-in-r 全部摘掉（poll 到位），且 computed transform / animationName 为 none、will-change 回 auto（无残留）',
          gone === true && after.tr === 'none' && after.an === 'none' && after.wc === 'auto' && parseFloat(after.op) === 1,
          'during=' + JSON.stringify(during) + ' gone=' + gone + ' msClickToGone=' + ms + ' msClassOnToGone=' + msFromOn +
          ' after=' + JSON.stringify(after) + (err ? ' err=' + err : ''));
        rep.groups.d1 = { during: during, after: after, ms: ms, msFromOn: msFromOn, gone: gone };
        if (sab) await uninj('d1');
      }

      // ---------- D2 底栏 :active 先于页面滑动（真实输入） ----------
      if (want('d2')) {
        const sab = sabOn('d2');
        if (sab) await ev(function () {
          var s = document.createElement('style'); s.id = '__sab_d2';
          s.textContent = '#tabs button:active{transform:none!important}';
          document.head.appendChild(s);
          window.__sab = window.__sab || {};
          window.__sab.d2 = function () { var e = document.getElementById('__sab_d2'); if (e && e.parentNode) e.parentNode.removeChild(e); };
        });
        await prep();
        await goTab('rank');
        await p3.waitForTimeout(500);
        const cdp = await p3.context().newCDPSession(p3);
        const box = await ev(function () {
          var b = document.querySelector('#tabs [data-tab=news]'), r = b.getBoundingClientRect();
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: r.width, h: r.height };
        });
        const readBtn = function () { return ev(function () {
          var b = document.querySelector('#tabs [data-tab=news]'), cs = getComputedStyle(b), pg = document.getElementById('page');
          return { active: b.matches(':active'), tr: cs.transform, trs: cs.transition, pgCls: pg.className, pgHas: /pg-/.test(pg.className) };
        }); };
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none', buttons: 0 });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 });
        const press0 = await readBtn();
        let settled = false, err = '';
        try {
          await p3.waitForFunction(function () {
            var b = document.querySelector('#tabs [data-tab=news]'); if (!b) return false;
            var m = /^matrix\(([^)]+)\)$/.exec(getComputedStyle(b).transform);
            if (!m) return false;
            return Math.abs(parseFloat(m[1].split(',')[0]) - 0.97) < 0.005;
          }, null, { timeout: 800, polling: 16 });
          settled = true;
        } catch (e) { err = String((e && e.message) || e); }
        const press1 = await readBtn();
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1 });
        await p3.waitForTimeout(120);
        const afterRel = await readBtn();
        const activeOk = press1.active === true;
        let scan = null;
        if (!activeOk) {
          scan = await ev(function () {
            var has = false, ss = document.styleSheets;
            for (var i = 0; i < ss.length; i++) {
              var rs; try { rs = ss[i].cssRules; } catch (e) { continue; }
              for (var j = 0; j < rs.length; j++) {
                var t = rs[j].selectorText || '';
                if (t.indexOf('#tabs button:active') >= 0) has = true;
              }
            }
            var b = document.querySelector('#tabs [data-tab=news]');
            return { has: has, trs: getComputedStyle(b).transition };
          });
        }
        const cond = activeOk
          ? (settled === true && press1.pgHas === false && afterRel.pgHas === true)
          : (scan.has === true && /transform/.test(scan.trs));
        A('D2 底栏切 tab：按住期间按钮 :active 态已建立（scale .97），此时 #page 还没开始滑（无 pg-*）；松手后才开始滑'
          + (activeOk ? '' : '【无头环境未能建立 :active，降级为「transition 声明含 transform 且 :active 规则存在」】'),
          cond,
          'box=' + JSON.stringify(box) + ' press0=' + JSON.stringify(press0) + ' press1=' + JSON.stringify(press1) +
          ' settled=' + settled + ' afterRelease=' + JSON.stringify(afterRel) + (scan ? ' fallback=' + JSON.stringify(scan) : '') + (err ? ' err=' + err : ''));
        rep.groups.d2 = { press0: press0, press1: press1, afterRel: afterRel, settled: settled, activeOk: activeOk, scan: scan };
        if (sab) await uninj('d2');
      }

      // ---------- D3 整屏层与底页 #page 的关系（D3a / D3b / D3c / D3d） ----------
      if (want('d3')) {
        const sim = !!opts.sim || process.env.T5_D_MOTION_SIM === '1';
        const D3_LAYERS = [
          { key: 'chat', sel: '.ch', mask: null,
            open: function () { window.Chat.open(); },
            close: function () { window.Chat.close(); } },
          { key: 'viewer', sel: '.vw', mask: '.vw-mask',
            open: function () { window.Viewer.openArticle({ title: 'qa', url: 'https://example.com/qa' }, { html: '<p>qa</p>' }); },
            close: function () { window.Viewer.close({ all: true, silent: true }); } },
          { key: 'duel', sel: '.duel', mask: null,
            open: function () { window.Duel.open(); },
            close: function () { window.Duel.close(); } },
          { key: 'tycoon', sel: '#tycoonLayer', mask: null,
            open: function () { window.Tycoon.open(); },
            close: function () { window.Tycoon.close(); } },
          { key: 'pa', sel: '.pa', mask: null,
            open: function () { window.PhoneAgent.open(); },
            close: function () { window.PhoneAgent.close(); } },
          { key: 'llm', sel: '.llm', mask: null,
            open: function () { window.Llm.open(); },
            close: function () { window.Llm.close(); } }
        ];
        // 破坏性自检：每条断言各有一个能把它打红的注入（只注入运行时样式，不碰产品文件）
        const sabCss = {};
        if (sabOn('d3')) sabCss.d3 = '#page{will-change:transform,opacity!important}';
        if (sabOn('d3b')) sabCss.d3b = '#page{transform:scale(.9)!important}';
        if (sabOn('d3c')) sabCss.d3c = '#page{transform:scale(.99)!important}';
        if (sabOn('d3d')) sabCss.d3d = '#page{opacity:.8!important}';
        const sabKeys = Object.keys(sabCss);
        if (sabKeys.length) await ev(function (css) {
          window.__sab = window.__sab || {};
          Object.keys(css).forEach(function (k) {
            var s = document.createElement('style'); s.id = '__sab_' + k;
            s.textContent = css[k];
            document.head.appendChild(s);
            window.__sab[k] = function () { var e = document.getElementById('__sab_' + k); if (e && e.parentNode) e.parentNode.removeChild(e); };
          });
        }, sabCss);
        // 正向对照（T5_D_MOTION_SIM=1）：模拟 motion 落地后的样子 —— 层有 0→1 进场窗 + 底页挂轻微后退 + 退场时反向过渡。
        // 用来证明 D3b / D3c② 这两条「等 motion」的断言是可满足的，不是永远红。
        const installSim = function (sel) { return ev(function (a) {
          var old = document.getElementById('__qa_sim'); if (old && old.parentNode) old.parentNode.removeChild(old);
          var s = document.createElement('style'); s.id = '__qa_sim';
          s.textContent = a.sel + '{animation:__qaIn 220ms ease backwards !important}' +
            '@keyframes __qaIn{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}' +
            '#page{transition:transform 200ms ease, opacity 200ms ease !important}';
          document.head.appendChild(s);
          window.__qaSimEnter = function (sel) {
            var pg = document.getElementById('page');
            clearTimeout(window.__qaSimT1); clearTimeout(window.__qaSimT2);
            window.__qaSimStop = (window.__qaSimStop || 0) + 1;
            var my = window.__qaSimStop;
            pg.style.transform = 'scale(.98)';
            // 进场窗长度随层而定（tycoon 的 open() 自身就要几百毫秒），所以不用固定定时器，
            // 而是逐帧盯层的 opacity：等它到 1 再多留 3 帧才把底页放回 none。
            var seen = 0, t0 = performance.now();
            (function loop() {
              if (my !== window.__qaSimStop) return;
              var lay = document.querySelector(sel);
              var full = !!lay && !lay.hidden && parseFloat(getComputedStyle(lay).opacity) >= 0.999;
              if (full) seen++; else seen = 0;
              if (seen >= 3 || performance.now() - t0 > 1500) { pg.style.transform = ''; return; }
              requestAnimationFrame(loop);
            })();
          };
          window.__qaSimLeave = function () {
            var pg = document.getElementById('page');
            clearTimeout(window.__qaSimT1); clearTimeout(window.__qaSimT2);
            pg.style.transform = 'scale(.98)';
            window.__qaSimT2 = setTimeout(function () { pg.style.transform = ''; }, 120);
          };
          window.__qaSimOff = function () {
            var e = document.getElementById('__qa_sim'); if (e && e.parentNode) e.parentNode.removeChild(e);
            var pg = document.getElementById('page'); pg.style.transform = ''; pg.style.transition = '';
            clearTimeout(window.__qaSimT1); clearTimeout(window.__qaSimT2);
          };
        }, { sel: sel }); };
        // 逐帧探针：层 opacity / 底页 transform / opacity / will-change + #page 上的 transition 事件
        const installProbe = function (L) { return ev(function (a) {
          window.__d3 = { on: true, f: [], ev: [] };
          ['transitionrun', 'transitionstart', 'transitionend', 'transitioncancel'].forEach(function (t) {
            document.addEventListener(t, function (e) {
              if (!e.target || e.target.id !== 'page') return;
              window.__d3.ev.push({ type: t, prop: e.propertyName, t: +performance.now().toFixed(1) });
            }, true);
          });
          (function loop() {
            if (!window.__d3.on) return;
            var lay = document.querySelector(a.sel), mk = a.mask ? document.querySelector(a.mask) : null;
            var pg = document.getElementById('page'), pcs = pg ? getComputedStyle(pg) : null;
            window.__d3.f.push({
              t: +performance.now().toFixed(1),
              lOp: lay ? +getComputedStyle(lay).opacity : null,
              lHid: lay ? !!lay.hidden : null,
              mOp: mk ? +getComputedStyle(mk).opacity : null,
              pTr: pcs ? pcs.transform : null,
              pOp: pcs ? +pcs.opacity : null,
              pWc: pcs ? pcs.willChange : null
            });
            requestAnimationFrame(loop);
          })();
        }, { sel: L.sel, mask: L.mask }); };
        const scaleOf = function (tr) {
          if (!tr || tr === 'none') return null;
          var m3 = /^matrix3d\(([^)]+)\)$/.exec(tr);
          if (m3) return parseFloat(m3[1].split(',')[0]);
          var m = /^matrix\(([^)]+)\)$/.exec(tr);
          if (m) return parseFloat(m[1].split(',')[0]);
          return null;
        };
        const per = {};
        for (let li = 0; li < D3_LAYERS.length; li++) {
          const L = D3_LAYERS[li];
          const rec = { key: L.key };
          try {
            await prep();
            await goTab('rank');
            await p3.waitForTimeout(500);
            if (sim) await installSim(L.sel);
            await installProbe(L);
            const tOpen = await ev(function () { return performance.now(); });
            if (sim) await ev(function (sel) { if (window.__qaSimEnter) window.__qaSimEnter(sel); }, L.sel);
            await ev(L.open);
            let stable = false, err1 = '';
            try {
              await p3.waitForFunction(function (sel) {
                var el = document.querySelector(sel);
                return !!el && !el.hidden && getComputedStyle(el).opacity === '1';
              }, L.sel, { timeout: 1500, polling: 16 });
              stable = true;
            } catch (e) { err1 = String((e && e.message) || e); }
            const tStable = await ev(function () { return performance.now(); });
            await p3.waitForTimeout(500);
            const opened = await ev(function (a) {
              var pg = document.getElementById('page'), cs = getComputedStyle(pg);
              var lay = document.querySelector(a.sel), mk = a.mask ? document.querySelector(a.mask) : null;
              return { tr: cs.transform, filter: cs.filter, op: cs.opacity, wc: cs.willChange, cls: pg.className,
                lOp: lay ? getComputedStyle(lay).opacity : null, lHid: lay ? !!lay.hidden : null,
                mOp: mk ? +getComputedStyle(mk).opacity : null };
            }, { sel: L.sel, mask: L.mask });
            const tClose = await ev(function () { return performance.now(); });
            if (sim) await ev(function () { if (window.__qaSimLeave) window.__qaSimLeave(); });
            await ev(L.close);
            let back = false, err2 = '';
            try {
              await p3.waitForFunction(function () {
                var pg = document.getElementById('page'); if (!pg) return false;
                var cs = getComputedStyle(pg);
                return cs.transform === 'none' && cs.filter === 'none' && cs.opacity === '1' && cs.willChange === 'auto';
              }, null, { timeout: 500, polling: 16 });
              back = true;
            } catch (e) { err2 = String((e && e.message) || e); }
            const tBack = await ev(function () { return performance.now(); });
            await p3.waitForTimeout(220);
            const log = await ev(function () { window.__d3.on = false; return window.__d3; });
            const fr = log.f, evs = log.ev;
            const ent = fr.filter(function (f) { return f.t >= tOpen && f.t <= tStable && f.lOp !== null && f.lHid === false && f.lOp < 1; });
            const ext = fr.filter(function (f) { return f.t >= tClose && f.lOp !== null && f.lHid === false && f.lOp < 1; });
            const entOk = ent.filter(function (f) { var s = scaleOf(f.pTr); return s !== null && s >= 0.96 && s <= 0.995 && f.pOp >= 0.5; });
            const entScales = ent.map(function (f) { return scaleOf(f.pTr); }).filter(function (s) { return s !== null; });
            const extTr = ext.map(function (f) { return f.pTr; }).filter(function (s) { return !!s && s !== 'none'; });
            const extDistinct = extTr.filter(function (s, i) { return extTr.indexOf(s) === i; });
            const pgEv = evs.filter(function (e) { return e.t >= tClose && e.t <= tBack + 220; });
            rec.stable = stable; rec.err1 = err1;
            rec.opened = opened;
            rec.back = back; rec.err2 = err2;
            rec.msCloseToBack = +(tBack - tClose).toFixed(1);
            rec.entFrames = ent.length;
            rec.entOk = entOk.length;
            rec.entScaleMin = entScales.length ? Math.min.apply(null, entScales) : null;
            rec.entScaleMax = entScales.length ? Math.max.apply(null, entScales) : null;
            rec.entMinPageOp = ent.length ? Math.min.apply(null, ent.map(function (f) { return f.pOp; })) : null;
            rec.entPageTr = ent.map(function (f) { return f.pTr; }).slice(0, 6);
            rec.extFrames = ext.length;
            rec.extDistinct = extDistinct.length;
            rec.extPageEvents = pgEv.length;
            rec.extEventTypes = pgEv.map(function (e) { return e.type + ':' + e.prop; }).slice(0, 6);
            rec.extPageTr = extTr.slice(0, 6);
            if (L.key === 'viewer') {
              rec.vwBadFrames = fr.filter(function (f) { return f.mOp === 1 && f.pOp !== null && f.pOp < 1; }).length;
              rec.vwFramesMask1 = fr.filter(function (f) { return f.mOp === 1; }).length;
            }
          } catch (e) { rec.error = String((e && e.message) || e); }
          per[L.key] = rec;
          if (sim) await ev(function () { if (window.__qaSimOff) window.__qaSimOff(); });
          await p3.waitForTimeout(250);
        }
        const keys = D3_LAYERS.map(function (L) { return L.key; });
        const okRec = function (k) { return per[k] && !per[k].error; };
        const d3aOk = keys.every(function (k) {
          const r = per[k];
          return okRec(k) && r.stable === true && r.opened && r.opened.tr === 'none' && r.opened.filter === 'none' &&
            parseFloat(r.opened.op) === 1 && r.opened.wc === 'auto';
        });
        A('D3a 整屏层打开稳定后（层 computed opacity 到 1 再等 500ms）底页 #page 的 transform / filter 为 none、opacity 为 1、will-change 为 auto（不许长期挂从属状态）',
          d3aOk, 'sim=' + sim + ' sab=' + JSON.stringify(sabKeys) + ' per=' + JSON.stringify(per));
        const d3bOk = keys.every(function (k) { const r = per[k]; return okRec(k) && r.entFrames >= 2 && r.entOk >= 2; });
        A('D3b 层进场过渡窗内（层 computed opacity < 1 期间）至少采 2 帧，底页 #page 的 transform 非 none、矩阵缩放落在 [.96, .995]、opacity 不低于 .5（轻微后退，不是第二套满速动画）',
          d3bOk, 'sim=' + sim + ' per=' + JSON.stringify(per));
        const d3c1Ok = keys.every(function (k) { const r = per[k]; return okRec(k) && r.back === true; });
        A('D3c① 层关闭后 500ms 内 #page 回到 transform / filter = none、opacity = 1、will-change = auto',
          d3c1Ok, 'sim=' + sim + ' per=' + JSON.stringify(per));
        const d3c2Ok = keys.every(function (k) {
          const r = per[k];
          return okRec(k) && r.extFrames >= 2 && (r.extPageEvents >= 1 || r.extDistinct >= 2);
        });
        A('D3c② 层退场过渡期间 #page 必须在反向过渡（#page 上有 transition 事件，或退场窗内采到 ≥2 个不同的非 none transform），不是硬切',
          d3c2Ok, 'sim=' + sim + ' per=' + JSON.stringify(per));
        const vw = per.viewer;
        const d3dOk = !!vw && !vw.error && vw.vwBadFrames === 0 && !!vw.opened && vw.opened.mOp === 1 && parseFloat(vw.opened.op) === 1;
        A('D3d viewer 专项：打开时压暗只由 .vw-mask 做，#page 的 opacity 恒为 1（任何采样帧都不许出现「mask opacity 1 + page opacity < 1」同时成立）',
          d3dOk, 'sim=' + sim + ' viewer=' + JSON.stringify(vw));
        rep.groups.d3 = { per: per, sim: sim, sab: sabKeys };
        for (let i = 0; i < sabKeys.length; i++) await uninj(sabKeys[i]);
      }

      // ---------- D4 换包后 #page 无 pg-* 残留 + .gp-sp animationName 为 none ----------
      if (want('d4')) {
        const sab = sabOn('d4');
        if (sab) await ev(function () {
          var s = document.createElement('style'); s.id = '__sab_d4';
          s.textContent = '.gp.gp-entered .gp-sp{animation:gpTrayPackIn .6s linear infinite!important}';
          document.head.appendChild(s);
          window.__sab = window.__sab || {};
          window.__sab.d4 = function () { var e = document.getElementById('__sab_d4'); if (e && e.parentNode) e.parentNode.removeChild(e); };
        });
        await prep();
        await goTab('game');
        await p3.waitForSelector('#gpPack', { timeout: 10000 });
        await p3.waitForTimeout(700);
        const before = await ev(function () {
          var sp = document.querySelector('.gp-sp'), g = document.querySelector('.gp');
          return { an: sp ? getComputedStyle(sp).animationName : null, entered: g ? g.className : null, pg: document.getElementById('page').className };
        });
        await clickSel('.gp-shelf [data-shelf=sr]');
        let clean = false, err = '';
        try {
          await p3.waitForFunction(function () {
            var pg = document.getElementById('page'), g = document.querySelector('.gp');
            return !!pg && !/(^|\s)pg-(fade|in-l|in-r)(\s|$)/.test(pg.className) && !!g && /gp-entered/.test(g.className);
          }, null, { timeout: 1500, polling: 16 });
          clean = true;
        } catch (e) { err = String((e && e.message) || e); }
        const after = await ev(function () {
          var sp = document.querySelector('.gp-sp'), g = document.querySelector('.gp'), pg = document.getElementById('page');
          var arr = Array.prototype.map.call(document.querySelectorAll('.gp-sp'), function (e) { return getComputedStyle(e).animationName; });
          return { an: sp ? getComputedStyle(sp).animationName : null, all: arr, entered: g ? g.className : null,
            pg: pg.className, pgTr: getComputedStyle(pg).transform };
        });
        A('D4 抽卡页换包（switchPack）后 #page 无 pg-* 残留，且 .gp-sp 的 animationName 在 gp-entered 后为 none',
          clean === true && after.an === 'none' && after.all.length > 0 && after.all.every(function (v) { return v === 'none'; }) && after.pgTr === 'none',
          'before=' + JSON.stringify(before) + ' after=' + JSON.stringify(after) + (err ? ' err=' + err : ''));
        rep.groups.d4 = { before: before, after: after, clean: clean };
        if (sab) await uninj('d4');
      }

      // ---------- D5 撕封条拖动中 gripped + mouth opacity > 0；回弹后归零 ----------
      if (want('d5')) {
        const sab = sabOn('d5');
        if (sab) await ev(function () {
          var s = document.createElement('style'); s.id = '__sab_d5';
          s.textContent = '.gp-mouth{opacity:0!important}';
          document.head.appendChild(s);
          window.__sab = window.__sab || {};
          window.__sab.d5 = function () { var e = document.getElementById('__sab_d5'); if (e && e.parentNode) e.parentNode.removeChild(e); };
        });
        await prep();
        await goTab('game');
        await p3.waitForSelector('#gpPack', { timeout: 10000 });
        await p3.waitForTimeout(600);
        await topUp();
        const d = await drag(50);
        const mid = await st();
        const midMouth = await mouth();
        await pe('#gpPack', 'pointerup', d.endX, d.sy);
        const settledOk = await settle();
        const end = await st();
        const endMouth = await mouth();
        A('D5 撕封条拖动中 .gp-pack 带 gripped 且 .gp-mouth 的 opacity > 0；松手回弹后 gripped 摘掉、mouth opacity 回到 0',
          mid.gripped === true && parseFloat(midMouth) > 0 && end.gripped === false && parseFloat(endMouth) === 0 && end.pl === '0',
          'pl=' + d.pl + ' mid=' + JSON.stringify(mid) + ' midMouth=' + midMouth + ' settled=' + settledOk + ' end=' + JSON.stringify(end) + ' endMouth=' + endMouth);
        rep.groups.d5 = { mid: mid, midMouth: midMouth, end: end, endMouth: endMouth };
        if (sab) await uninj('d5');
      }

      // ---------- D6 十连结果页 #gpProg '1 / N' → 左划 '2 / N'；单张带 hidden ----------
      if (want('d6')) {
        const sab = sabOn('d6');
        if (sab) await ev(function () {
          var id = setInterval(function () { var p = document.getElementById('gpProg'); if (p && p.textContent !== '9 / 9') p.textContent = '9 / 9'; }, 20);
          window.__sab = window.__sab || {};
          window.__sab.d6 = function () { clearInterval(id); };
        });
        await prep();
        await goTab('game');
        await p3.waitForSelector('#gpPack', { timeout: 10000 });
        await p3.waitForTimeout(600);
        await topUp();
        const readProg = function () { return ev(function () {
          var p = document.getElementById('gpProg'), ov = document.getElementById('gpOv');
          return { text: p ? p.textContent : null, hidden: p ? p.hasAttribute('hidden') : null, n: ov && ov._res ? ov._res.cards.length : -1 };
        }); };
        const gi = await ev(function () {
          var e = document.getElementById('gpPackIn'), r = e.getBoundingClientRect();
          return { x: Math.round(r.left + r.width * 0.5), y: Math.round(r.top + r.height * 0.6) };
        });
        await pe('#gpPackIn', 'pointerdown', gi.x, gi.y);
        await p3.waitForTimeout(1300);
        await pe('#gpPack', 'pointerup', gi.x, gi.y);
        await p3.waitForSelector('#gpOv', { timeout: 10000 });
        await p3.waitForSelector('#gpOv.landed', { timeout: 10000 }).catch(function () {});
        for (let k = 0; k < 12; k++) {
          const s = await ev(function () { var c = document.querySelector('#gpOv .gp-card'); return c ? c.classList.contains('settled') : true; });
          if (s) break;
          await ev(function () { var c = document.querySelector('#gpOv .gp-card'); if (c) c.click(); });
          await p3.waitForTimeout(700);
        }
        const pg1 = await readProg();
        await ev(function () {
          var ov = document.getElementById('gpOv'); if (!ov) return;
          var r = ov.getBoundingClientRect(), cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height * 0.55);
          function mk(type, xx) { return new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: xx, clientY: cy, screenX: xx, screenY: cy, pointerId: 23, pointerType: 'touch', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }); }
          ov.dispatchEvent(mk('pointerdown', cx));
          window.dispatchEvent(mk('pointermove', cx - 60));
          window.dispatchEvent(mk('pointermove', cx - 120));
          window.dispatchEvent(mk('pointerup', cx - 120));
        });
        let err = '';
        try {
          await p3.waitForFunction(function (n) { var p = document.getElementById('gpProg'); return !!p && p.textContent === '2 / ' + n; }, pg1.n, { timeout: 3000, polling: 16 });
        } catch (e) { err = String((e && e.message) || e); }
        const pg2 = await readProg();
        await prep();
        await p3.waitForTimeout(400);
        await topUp();
        await clickSel('.gp-shelf [data-shelf=basic]');
        await p3.waitForTimeout(900);
        const d6 = await drag(90);
        await p3.waitForSelector('#gpOv', { timeout: 10000 });
        const single = await readProg();
        A('D6 十连结果页 #gpProg 文本为 "1 / N"，左划一次后为 "2 / N"；单张开包时 #gpProg 带 hidden',
          pg1.hidden === false && pg1.n > 1 && pg1.text === '1 / ' + pg1.n && pg2.text === '2 / ' + pg1.n && single.n === 1 && single.hidden === true,
          'first=' + JSON.stringify(pg1) + ' afterSwipe=' + JSON.stringify(pg2) + ' single=' + JSON.stringify(single) + ' dragPl=' + d6.pl + (err ? ' err=' + err : ''));
        rep.groups.d6 = { pg1: pg1, pg2: pg2, single: single };
        if (sab) await uninj('d6');
      }

      // ---------- D7 reduced-motion：#page 无 pg-*、.gp-sp animationName none、mouth opacity 0 ----------
      if (want('d7')) {
        const sab = sabOn('d7');
        if (sab) await ev(function () {
          var s = document.createElement('style'); s.id = '__sab_d7';
          s.textContent = '@media (prefers-reduced-motion: reduce){.gp-sp{animation:gpTrayPackIn .6s linear infinite!important}.gp-mouth{opacity:.5!important}}';
          document.head.appendChild(s);
          window.__sab = window.__sab || {};
          window.__sab.d7 = function () { var e = document.getElementById('__sab_d7'); if (e && e.parentNode) e.parentNode.removeChild(e); };
        });
        await prep();
        await goTab('game');
        await p3.waitForSelector('#gpPack', { timeout: 10000 });
        await p3.waitForTimeout(600);
        const read = function () { return ev(function () {
          var sp = document.querySelector('.gp-sp'), m = document.querySelector('#gpPack .gp-mouth');
          var pgEl = document.getElementById('page');
          return { an: sp ? getComputedStyle(sp).animationName : null, mouth: m ? getComputedStyle(m).opacity : null,
            pg: pgEl.className, pgAn: getComputedStyle(pgEl).animationName,
            mm: !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) };
        }); };
        const normal = await read();
        await p3.emulateMedia({ reducedMotion: 'reduce' });
        await p3.waitForTimeout(150);
        const red0 = await read();
        await topUp();
        const d7 = await drag(50);
        const redMid = await read();
        await pe('#gpPack', 'pointerup', d7.endX, d7.sy);
        await settle();
        await ev(function () { var b = document.querySelector('#tabs [data-tab=news]'); if (b) b.click(); });
        // 窗口内立刻读：reduced-motion 下 pg-* class 仍会被 app.js:461-476 贴上（那里没有 matchMedia 门禁），
        // 真正该钉住的是「动画被真的掐掉」—— #page 的 computed animationName 必须是 none。
        const redDuring = await read();
        let redGone = false, err7 = '';
        try {
          await p3.waitForFunction(function () {
            var pg = document.getElementById('page');
            return !!pg && !/(^|\s)pg-(fade|in-l|in-r)(\s|$)/.test(pg.className);
          }, null, { timeout: 1500, polling: 16 });
          redGone = true;
        } catch (e) { err7 = String((e && e.message) || e); }
        const redSwitch = await read();
        await p3.emulateMedia({ reducedMotion: null });
        await p3.waitForTimeout(150);
        const afterReset = await read();
        A('D7 reduced-motion 模拟下：.gp-sp 的 animationName 为 none、.gp-mouth 的 opacity 为 0（即使撕到 50%）、切 tab 瞬间 #page 的 animationName 为 none，且 pg-* class poll 到位后无残留',
          red0.mm === true && redDuring.mm === true && redSwitch.mm === true && red0.an === 'none' &&
          parseFloat(redMid.mouth) === 0 && redDuring.pgAn === 'none' && redGone === true && !pgRe.test(redSwitch.pg) &&
          redSwitch.pgAn === 'none',
          'normal=' + JSON.stringify(normal) + ' red0=' + JSON.stringify(red0) + ' redMid(pl=' + d7.pl + ')=' + JSON.stringify(redMid) +
          ' redDuring=' + JSON.stringify(redDuring) + ' redSwitch=' + JSON.stringify(redSwitch) + ' redGone=' + redGone +
          ' afterReset=' + JSON.stringify(afterReset) + (err7 ? ' err=' + err7 : ''));
        rep.groups.d7 = { normal: normal, red0: red0, redMid: redMid, redDuring: redDuring, redSwitch: redSwitch, redGone: redGone, afterReset: afterReset };
        if (sab) await uninj('d7');
      }

      // ---------- D8 连续快速切 tab 5 次（间隔 80ms）：无残留、定时器不叠加 ----------
      if (want('d8')) {
        const sab = sabOn('d8');
        if (sab) await ev(function () {
          window.__sab = window.__sab || {};
          var id = setInterval(function () {
            var pg = document.getElementById('page');
            if (pg && !/(^|\s)pg-(fade|in-l|in-r)(\s|$)/.test(pg.className)) pg.className = (pg.className ? pg.className + ' ' : '') + 'pg-in-l';
          }, 30);
          window.__sab.d8 = function () {
            clearInterval(id);
            var pg = document.getElementById('page');
            if (pg) pg.className = pg.className.replace(/(^|\s)pg-(?:fade|in-l|in-r)(?=\s|$)/g, ' ').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
          };
        });
        await prep();
        await goTab('rank');
        await p3.waitForTimeout(500);
        await ev(function () {
          var d = window.__d8 = { seq: [], maxPg: 0, rises: 0, created: 0, fired: 0, cancelled: 0, pending: {}, prev: 0 };
          var pg = document.getElementById('page');
          // 一次回调里可能带多条 record（className=base 与 className=base+' '+cls 在同一个任务里），
          // 只读当前 className 会把「摘掉再贴上」吞掉，rises 只能数到 1。用 oldValue 还原完整序列。
          var mo = new MutationObserver(function (muts) {
            var vals = [];
            for (var i = 0; i < muts.length; i++) vals.push(muts[i].oldValue || '');
            vals.push(pg.className);
            for (var j = 1; j < vals.length; j++) {
              var n = (vals[j].match(/pg-(fade|in-l|in-r)/g) || []).length;
              d.seq.push(vals[j]);
              if (n > d.maxPg) d.maxPg = n;
              if (n > 0 && d.prev === 0) d.rises++;
              d.prev = n;
            }
          });
          mo.observe(pg, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
          var st0 = window.setTimeout, ct0 = window.clearTimeout;
          window.setTimeout = function (fn, ms) {
            if (ms !== 320) return st0.apply(this, arguments);
            d.created++;
            var wrapped = function () { d.fired++; delete d.pending[id]; return fn.apply(this, arguments); };
            var id = st0(wrapped, ms);
            d.pending[id] = 1;
            return id;
          };
          window.clearTimeout = function (id) { if (d.pending[id]) { d.cancelled++; delete d.pending[id]; } return ct0.apply(this, arguments); };
          d.restore = function () { window.setTimeout = st0; window.clearTimeout = ct0; mo.disconnect(); };
        });
        const TABS8 = ['game', 'news', 'mine', 'rank', 'game'];
        for (let i = 0; i < TABS8.length; i++) {
          await clickSel('#tabs [data-tab=' + TABS8[i] + ']');
          await p3.waitForTimeout(80);
        }
        await p3.waitForTimeout(600);
        const fin = await ev(function () {
          var pg = document.getElementById('page'), cs = getComputedStyle(pg), d = window.__d8;
          var out = { cls: pg.className, tr: cs.transform, an: cs.animationName, maxPg: d.maxPg, rises: d.rises,
            created: d.created, fired: d.fired, cancelled: d.cancelled, pending: Object.keys(d.pending).length, seqN: d.seq.length };
          d.restore();
          return out;
        });
        A('D8 连续快速切 tab 5 次（间隔 80ms）后：#page 只剩基类、无残留动画、320ms 复位定时器不叠加（再等 600ms 后 transform 为 none）',
          !pgRe.test(fin.cls) && fin.tr === 'none' && fin.an === 'none' && fin.maxPg <= 1 && fin.rises === 5 && fin.pending === 0 && (fin.fired + fin.cancelled) === fin.created,
          JSON.stringify(fin));
        rep.groups.d8 = fin;
        if (sab) await uninj('d8');
      }

      // ---------- D9 长列表（榜单）切过去后 .row 的 stagger 在 500ms 内全部结束 ----------
      if (want('d9')) {
        const sab = sabOn('d9');
        if (sab) await ev(function () {
          var s = document.createElement('style'); s.id = '__sab_d9';
          s.textContent = '#page .row{animation:staggerIn 2s linear infinite!important}';
          document.head.appendChild(s);
          window.__sab = window.__sab || {};
          window.__sab.d9 = function () { var e = document.getElementById('__sab_d9'); if (e && e.parentNode) e.parentNode.removeChild(e); };
        });
        await prep();
        await goTab('news');
        await p3.waitForTimeout(500);
        const t0 = await ev(function () { return performance.now(); });
        await clickSel('#tabs [data-tab=rank]');
        let done = false, err = '';
        try {
          await p3.waitForFunction(function () {
            var rows = document.querySelectorAll('#page .row');
            if (!rows.length) return false;
            for (var i = 0; i < rows.length; i++) {
              var cs = getComputedStyle(rows[i]);
              if (!(cs.animationName === 'none' || cs.animationPlayState === 'finished')) return false;
            }
            return true;
          }, null, { timeout: 500, polling: 16 });
          done = true;
        } catch (e) { err = String((e && e.message) || e); }
        const t1 = await ev(function () { return performance.now(); });
        const info = await ev(function () {
          var rows = document.querySelectorAll('#page .row'), arr = [];
          for (var i = 0; i < Math.min(rows.length, 6); i++) { var cs = getComputedStyle(rows[i]); arr.push(cs.animationName + '/' + cs.animationPlayState); }
          return { n: rows.length, sample: arr, pg: document.getElementById('page').className };
        });
        A('D9 长列表页（榜单）切过去后 .row 的 stagger 入场动画在 500ms 内全部结束（animationName 回 none 或 animationPlayState 为 finished）',
          done === true && info.n > 0,
          'rows=' + info.n + ' ms=' + (t1 - t0).toFixed(1) + ' sample=' + JSON.stringify(info.sample) + ' pg=' + info.pg + (err ? ' err=' + err : ''));
        rep.groups.d9 = { info: info, done: done, ms: +(t1 - t0).toFixed(1) };
        if (sab) await uninj('d9');
      }

      // ---------- D10 每个 tab 切过去后无横向溢出 ----------
      if (want('d10')) {
        const sab = sabOn('d10');
        if (sab) await ev(function () {
          var d = document.createElement('div'); d.id = '__sab_d10';
          d.style.cssText = 'position:absolute;left:0;top:0;width:3000px;height:1px';
          document.body.appendChild(d);
          window.__sab = window.__sab || {};
          window.__sab.d10 = function () { var e = document.getElementById('__sab_d10'); if (e && e.parentNode) e.parentNode.removeChild(e); };
        });
        await prep();
        const keys = ['rank', 'game', 'news', 'mine'];
        const out = [];
        for (let i = 0; i < keys.length; i++) {
          await goTab(keys[i]);
          await p3.waitForTimeout(350);
          out.push(await ev(function (k) {
            var de = document.documentElement;
            return { tab: k, sw: de.scrollWidth, cw: de.clientWidth, ok: de.scrollWidth <= de.clientWidth };
          }, keys[i]));
        }
        A('D10 无横向溢出：每个 tab 切过去后 documentElement.scrollWidth <= clientWidth',
          out.every(function (x) { return x.ok === true; }), JSON.stringify(out));
        rep.groups.d10 = out;
        if (sab) await uninj('d10');
      }

      // ---------- D11 撕封条连点过程观测（rAF 探针） ----------
      if (want('d11')) {
        const sab = sabOn('d11');
        await prep();
        await goTab('game');
        await p3.waitForSelector('#gpPack', { timeout: 10000 });
        await p3.waitForTimeout(600);
        await topUp();
        await clickSel('.gp-shelf [data-shelf=sr]');
        await p3.waitForTimeout(900);
        if (sab) await ev(function () {
          window.addEventListener('pointerup', function () {
            var pk = document.querySelector('#gpPack'); if (pk) pk.classList.add('reeling');
          }, true);
        });
        await ev(function () {
          window.__d11 = { ev: [], ups: [], last: '', on: true };
          window.addEventListener('pointerup', function () { if (window.__d11.on) window.__d11.ups.push(+performance.now().toFixed(1)); }, true);
          (function loop() {
            if (!window.__d11.on) return;
            var pk = document.querySelector('#gpPack');
            if (pk) {
              var s = pk.className + ' | done=' + (pk.getAttribute('data-done') || '') + ' | pl=' + pk.style.getPropertyValue('--pl');
              if (s !== window.__d11.last) { window.__d11.ev.push({ t: +performance.now().toFixed(1), s: s }); window.__d11.last = s; }
            }
            requestAnimationFrame(loop);
          })();
        });
        const taps = [];
        for (let i = 1; i <= 9; i++) {
          const before = await ev(function () { return parseFloat(document.querySelector('#gpPack').style.getPropertyValue('--pl')) || 0; });
          const g = await geom();
          const sx = Math.round(g.packL + g.packW * 0.2), sy = Math.round(g.stripTop + g.stripH / 2);
          let adv = false;
          for (let k = 0; k < 4 && !adv; k++) {
            await pe('#gpPack .gp-strip', 'pointerdown', sx, sy);
            await p3.waitForTimeout(25);
            await pe('#gpPack', 'pointerup', sx, sy);
            await p3.waitForTimeout(60);
            const now = await ev(function () { return parseFloat(document.querySelector('#gpPack').style.getPropertyValue('--pl')) || 0; });
            const fin = await ev(function () { var pk = document.querySelector('#gpPack'); return pk.classList.contains('finishing') || !!pk.getAttribute('data-done'); });
            adv = (now !== before) || fin;
          }
          const s = await st();
          taps.push({ n: i, pl: s.pl, done: s.done, finishing: s.finishing });
          if (s.done) break;
        }
        let fin1 = false, err = '';
        try {
          await p3.waitForFunction(function () { var pk = document.querySelector('#gpPack'); return !!pk && pk.getAttribute('data-done') === '1'; }, null, { timeout: 3000, polling: 16 });
          fin1 = true;
        } catch (e) { err = String((e && e.message) || e); }
        const end = await st();
        // 停探针前先同步补采一帧：data-done 置位发生在 game.js 自己的 rAF 回调里，
        // 紧接着的 evaluate 可能抢在本探针的下一帧之前把 on 关掉，漏掉终态（实测就漏了 pl=100.00 / torn / done=1）。
        const log = await ev(function () {
          var d11 = window.__d11, pk = document.querySelector('#gpPack');
          if (pk && d11) {
            var s = pk.className + ' | done=' + (pk.getAttribute('data-done') || '') + ' | pl=' + pk.style.getPropertyValue('--pl');
            if (s !== d11.last) { d11.ev.push({ t: +performance.now().toFixed(1), s: s, sync: true }); d11.last = s; }
          }
          if (d11) d11.on = false;
          return d11;
        });
        const evs = log.ev || [], ups = log.ups || [];
        const clsOf = function (s) { return s.split(' | ')[0]; };
        const plOf = function (s) { var m = /pl=([-\d.]*)/.exec(s); return m ? parseFloat(m[1]) : NaN; };
        const finFlags = evs.map(function (e) { return /(^|\s)finishing(\s|$)/.test(clsOf(e.s)); });
        let finCount = 0, finStartT = null;
        for (let i = 0; i < finFlags.length; i++) {
          if (finFlags[i] && (i === 0 || !finFlags[i - 1])) { finCount++; if (finStartT === null) finStartT = evs[i].t; }
        }
        const reelBefore = evs.some(function (e) { return /(^|\s)reeling(\s|$)/.test(clsOf(e.s)) && finStartT !== null && e.t < finStartT; });
        let up9 = null;
        for (let i = 0; i < ups.length; i++) if (finStartT !== null && ups[i] <= finStartT) up9 = ups[i];
        const tail = evs.filter(function (e) { return up9 !== null && e.t >= up9; });
        let mono = tail.length > 0;
        for (let i = 1; i < tail.length; i++) if (plOf(tail[i].s) < plOf(tail[i - 1].s)) mono = false;
        const lastPl = tail.length ? plOf(tail[tail.length - 1].s) : null;
        A('D11 撕封条连点过程观测：finishing 恰好出现 1 次、reeling 在 finishing 之前不出现、第 9 次 tap 的 pointerup 之后 --pl 单调递增到 100.00、窗口结束后 className 不含 finishing / reeling 且 data-done = 1 且 torn 在',
          finCount === 1 && reelBefore === false && mono === true && lastPl === 100 && fin1 === true &&
          end.finishing === false && end.reeling === false && end.done === '1' && end.torn === true,
          'finCount=' + finCount + ' finStart=' + finStartT + ' up9=' + up9 + ' reelBefore=' + reelBefore + ' mono=' + mono + ' lastPl=' + lastPl +
          ' end=' + JSON.stringify(end) + ' taps=' + JSON.stringify(taps) + ' trace=' + JSON.stringify(tail.slice(0, 24)) + (err ? ' err=' + err : ''));
        rep.groups.d11 = { finCount: finCount, finStartT: finStartT, up9: up9, reelBefore: reelBefore, mono: mono, lastPl: lastPl, end: end, taps: taps };
      }
    } catch (e) {
      rep.errorD = String((e && e.stack) || e);
      A('D 段执行完成（无异常）', false, String((e && e.message) || e));
    }
    rep.logsD = b3.logs.slice();
    try { await b3.close(); } catch (e) {}
    return rep;
  }

module.exports = { run: run, boot: boot, runD: runD };

if (require.main === module) {
  run().then(function (r) { console.log('===T5_REP_BEGIN==='); console.log(JSON.stringify(r, null, 1)); console.log('===T5_REP_END==='); },
    function (e) { console.log('===T5_FATAL==='); console.log(String((e && e.stack) || e)); process.exit(1); });
}
