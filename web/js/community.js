/* community.js — 社区工坊：社区插件清单 / AI 读说明给四段总结 / 事件推送。ES2019，面向 Chrome 91 WebView。
 *
 * 三个能力：
 *   1) 社区清单：从可配置的社区仓库（设置项 communityRepo，形如 owner/repo）拉 community/index.json，
 *      直连 raw.githubusercontent.com 失败时依次换镜像前缀；全部失败退回本地缓存，再没有就用内置 fixture，
 *      页面永远有列表可看，不会报错。
 *   2) AI 总结：把 mod.json + README（源里带的话）交给 window.Chat，产出「它是什么 / 能改什么 / 有没有风险 /
 *      值不值得装」四段中文；Chat 不存在或没密钥时降级成本地启发式（同样四段）。结果按 id@version 缓存。
 *   3) 推送：刷新时发现「有更新」「新插件」「兼容范围不匹配」三类事件，Native.canNotify() 为真走系统通知，
 *      否则退回页面内 toast；同一事件键只推一次（lastPushed 记在 community-push.json）。
 *
 * 本模块不使用任何密钥；AI 调用全部走别人实现的 window.Chat，按防御式调用。
 */
(function (w) {
  'use strict';
  var C = w.Core;
  var DEFAULT_REPO = 'xuyuan985-star/model-hub-community';
  var DEFAULT_BRANCH = 'main';
  var INDEX_PATH = 'community/index.json';
  var MIRRORS = ['', 'https://ghproxy.net/', 'https://gh-proxy.com/', 'https://ghfast.top/'];
  var STORE = 'community.json';          // { list, at, known:{id:version}, repo }
  var PUSH_STORE = 'community-push.json'; // { pushed:{key:ts}, events:[], unread:n }
  var SUM_STORE = 'community-sum.json';   // { 'id@ver': { sections, source, at, aiError } }

  var SECTIONS = [
    { k: 'what', label: '它是什么' },
    { k: 'can', label: '能改什么' },
    { k: 'risk', label: '有没有风险' },
    { k: 'worth', label: '值不值得装' }
  ];

  var CM = { list: null, error: null, loading: false, loadedAt: 0, origin: 'none', lastDeliver: null };

  // ---------- 内置 fixture（全部镜像都不通时的兜底，保证离线也能看到社区列表） ----------
  var BUILTIN = [
    { id: 'cm-ink-night', name: '墨夜', version: '1.2.0', author: 'inkcat', category: 'ui', minApp: '1.0.0', updatedAt: '2026-12-01', downloads: 1280, stars: 42,
      description: '深色纸底配靛蓝朱印，夜里看不刺眼。',
      manifest: { id: 'cm-ink-night', name: '墨夜', version: '1.2.0', author: 'inkcat', type: 'theme', category: 'ui', minApp: '1.0.0',
        light: { '--zhu': '#2B5B8A', '--zhu-soft': 'rgba(43,91,138,.08)' }, dark: { '--zhu': '#6FA3D8', '--zhu-soft': 'rgba(111,163,216,.16)' } },
      readmeText: '墨夜：把朱印换成靛蓝，深色模式下纸底更暗。纯颜色变量，不含脚本。' },
    { id: 'cm-brass-rank', name: '铜榜', version: '0.9.0', author: 'brass', category: 'rank', maxApp: '2.0.0', updatedAt: '2026-11-20',
      description: '榜单名次印章换成黄铜质感。',
      manifest: { id: 'cm-brass-rank', name: '铜榜', version: '0.9.0', author: 'brass', type: 'effect', category: 'rank', style: 'bronze', maxApp: '2.0.0' } },
    { id: 'cm-token-ruler', name: '令牌尺', version: '1.0.0', author: 'ruler', category: 'tool', stars: 7,
      description: '给工具类页面加一把刻度尺底纹。',
      manifest: { id: 'cm-token-ruler', name: '令牌尺', version: '1.0.0', author: 'ruler', type: 'theme', category: 'tool',
        light: { '--ink3': '#7C8696' }, dark: { '--ink3': '#7A8496' } } }
  ];

  // ---------- 小工具 ----------
  function num(v) { return typeof v === 'number' && isFinite(v) && v >= 0 ? Math.round(v) : null; }
  function clean(s, max) { return typeof s === 'string' ? s.trim().slice(0, max) : ''; }

  /** 把一条社区收录项规范化；字段没有就留空，界面上省略，不编造。 */
  function norm(p) {
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id) return null;
    return {
      id: p.id,
      name: clean(p.name, 30) || p.id,
      version: clean(p.version, 20),
      author: clean(p.author, 30),
      description: clean(p.description, 120),
      category: p.category,
      path: clean(p.path, 200),
      readme: clean(p.readme, 200),
      minApp: clean(p.minApp, 20),
      maxApp: clean(p.maxApp, 20),
      downloads: num(p.downloads),
      stars: num(p.stars),
      updatedAt: clean(p.updatedAt, 20),
      demo: p.demo === true,
      manifest: (p.manifest && typeof p.manifest === 'object' && !Array.isArray(p.manifest)) ? p.manifest : null,
      readmeText: typeof p.readmeText === 'string' ? p.readmeText.slice(0, 4000) : ''
    };
  }

  /** 社区仓库：设置里可改；接受 owner/repo 或完整的 github 仓库网址，其它一律回落到默认。 */
  function repoOf() {
    var r = clean((C.settings && C.settings.communityRepo) || '', 120);
    r = r.replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
    if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(r)) r = DEFAULT_REPO;
    return r;
  }
  function branchOf() {
    var b = clean((C.settings && C.settings.communityBranch) || '', 40);
    return /^[A-Za-z0-9._-]+$/.test(b) ? b : DEFAULT_BRANCH;
  }
  function rawBase() { return 'https://raw.githubusercontent.com/' + repoOf() + '/' + branchOf() + '/'; }

  /** 依次尝试各镜像取内容。返回 {json} 或 {text}；全部失败抛错。 */
  function fetchMirrored(url, asText) {
    var i = 0;
    function next(lastErr) {
      if (i >= MIRRORS.length) return Promise.reject(new Error(lastErr || '所有地址都没连上'));
      var u = MIRRORS[i++] + url;
      return C.net(u, { headers: { 'User-Agent': 'ModelHub' }, timeoutMs: 15000 }).then(function (r) {
        if (!r || !r.status || r.status >= 400) return next((r && r.error) || ('HTTP ' + (r && r.status)));
        if (asText) return String(r.body == null ? '' : r.body);
        try { return JSON.parse(r.body); } catch (e) { return next('返回的不是 JSON'); }
      });
    }
    return next();
  }

  // ---------- 本地状态 ----------
  function store() { var s = C.store.get(STORE, null); return (s && typeof s === 'object') ? s : {}; }
  function saveStore() {
    var s = store();
    s.list = CM.list || []; s.at = CM.loadedAt || Date.now(); s.repo = repoOf();
    C.store.set(STORE, s);
  }
  function pushState() {
    var s = C.store.get(PUSH_STORE, null);
    if (!s || typeof s !== 'object') s = {};
    if (!s.pushed || typeof s.pushed !== 'object') s.pushed = {};
    if (!Array.isArray(s.events)) s.events = [];
    return s;
  }
  function savePush(s) { s.unread = s.events.filter(function (e) { return e && e.unread; }).length; C.store.set(PUSH_STORE, s); }
  function sumCache() { var s = C.store.get(SUM_STORE, null); return (s && typeof s === 'object') ? s : {}; }

  // ---------- 1) 社区清单 ----------
  /** 读取本地缓存的社区清单（不联网）。 */
  CM.cached = function () {
    if (!CM.list) {
      var c = store();
      if (Array.isArray(c.list) && c.list.length) { CM.list = c.list; if (CM.origin === 'none') CM.origin = 'cache'; }
    }
    return CM.list || [];
  };
  CM.repo = repoOf;
  CM.setRepo = function (v, branch) {
    C.saveSettings({ communityRepo: clean(v, 120), communityBranch: clean(branch, 40) });
    CM.list = null; CM.origin = 'none';
    return CM.refresh();
  };

  /** 拉社区清单。失败不抛错：退回缓存，再退回内置 fixture。返回当前可用的列表。 */
  CM.refresh = function () {
    if (CM.loading) return CM.promise;
    CM.loading = true; CM.error = null;
    CM.promise = fetchMirrored(rawBase() + INDEX_PATH).then(function (idx) {
      var arr = idx && Array.isArray(idx.plugins) ? idx.plugins : (Array.isArray(idx) ? idx : null);
      if (!arr) throw new Error('社区清单格式不对');
      var list = arr.map(norm).filter(function (x) { return !!x; });
      if (!list.length) throw new Error('社区清单是空的');
      CM.list = list; CM.loadedAt = Date.now(); CM.origin = 'live';
      return list;
    }).catch(function (e) {
      CM.error = (e && e.message) || String(e);
      var c = store();
      if (Array.isArray(c.list) && c.list.length) { CM.list = c.list; CM.origin = 'cache'; }
      else { CM.list = BUILTIN.map(norm); CM.origin = 'builtin'; }
      if (!CM.loadedAt) CM.loadedAt = Date.now();
      return CM.list;
    }).then(function (list) {
      CM.loading = false;
      try { saveStore(); } catch (e) {}
      try { scan(); } catch (e2) { /* 推送失败不影响列表 */ }
      C.emit('community');
      return list;
    });
    return CM.promise;
  };

  /** 取一份社区插件的 mod.json 与 README（源里带的话）。内置 fixture 直接给。 */
  function loadDocs(entry) {
    if (entry.manifest) return Promise.resolve({ manifest: entry.manifest, readme: entry.readmeText || '' });
    if (!entry.path) return Promise.resolve({ manifest: null, readme: '' });
    return fetchMirrored(rawBase() + entry.path).then(function (m) {
      return { manifest: (m && typeof m === 'object') ? m : null, readme: '' };
    }, function () { return { manifest: null, readme: '' }; }).then(function (d) {
      if (!entry.readme) return d;
      return fetchMirrored(rawBase() + entry.readme, true).then(function (t) { d.readme = String(t || '').slice(0, 4000); return d; },
        function () { return d; });
    });
  }

  /** 下载并安装一个社区插件：拉 mod.json -> Mods.install 校验 -> 返回结果。 */
  CM.install = function (entry) {
    if (!entry) return Promise.resolve({ ok: false, error: '没有这个插件' });
    return loadDocs(entry).then(function (d) {
      if (!d.manifest) return { ok: false, error: '下载失败：没拿到清单' };
      var r = w.Mods.install(d.manifest);
      if (!r.ok) return { ok: false, error: r.error };
      if (r.mod.id !== entry.id) return { ok: false, error: '清单 id 与社区列表不一致' };
      return { ok: true, mod: r.mod };
    }, function (e) { return { ok: false, error: '下载失败：' + ((e && e.message) || e) }; });
  };

  // ---------- 2) AI 总结 ----------
  function sectionRegex(label) {
    return new RegExp('(?:【\\s*' + label + '\\s*】|\\*\\*' + label + '\\*\\*|' + label + '\\s*[:：])', 'g');
  }
  /** 从 AI 回的文本里切出四段；切不出四段就返回 null（调用方降级到本地启发式）。 */
  function parseSections(text) {
    if (!text || typeof text !== 'string') return null;
    var t = text.replace(/\r/g, '');
    var marks = [];
    for (var i = 0; i < SECTIONS.length; i++) {
      var re = sectionRegex(SECTIONS[i].label), m = re.exec(t);
      if (!m) return null;
      marks.push({ k: SECTIONS[i].k, label: SECTIONS[i].label, head: m.index, body: m.index + m[0].length });
    }
    for (var j = 1; j < marks.length; j++) if (marks[j].head <= marks[j - 1].head) return null;
    var out = [];
    for (var n = 0; n < marks.length; n++) {
      var end = n + 1 < marks.length ? marks[n + 1].head : t.length;
      var body = t.slice(marks[n].body, end).replace(/^\s*[】:：\-*]+\s*/, '').replace(/\s*\n\s*/g, ' ').replace(/\*\*/g, '').trim();
      if (!body) return null;
      out.push({ k: marks[n].k, label: marks[n].label, text: body.slice(0, 260) });
    }
    return out;
  }

  function typeText(man) {
    var d = w.Mods && w.Mods.describe ? w.Mods.describe(man) : null;
    if (!d) return '这是一份插件清单，类型未知，安装时会被沙箱拒绝。';
    if (d.type === 'effect') return '效果类插件：只给榜单前三名套用应用内置的殿堂样式，清单里只能写样式名。';
    if (d.type === 'pet') return '桌宠类插件：在屏幕底部放一只应用内置形象的桌宠，清单里只能写形象名。';
    if (d.type === 'background') return '背景类插件：把列表与卡片改成透明底并铺上应用内置的背景图。';
    return '主题类插件：只覆盖界面颜色变量，不含任何脚本。';
  }

  /** 本地启发式四段总结：完全从 mod.json 字段与沙箱规则拼出来。 */
  function localSections(entry, docs) {
    var man = (docs && docs.manifest) || entry.manifest || null;
    var d = (man && w.Mods && w.Mods.describe) ? w.Mods.describe(man) : null;
    var head = '「' + entry.name + '」' + (entry.version ? ' v' + entry.version : '') + (entry.author ? '，作者 ' + entry.author : '') + '。';
    var what = head + (man ? typeText(man) : '没能拿到清单正文，只能按列表信息判断。') +
      (entry.description ? ' 作者自述：' + entry.description : '');

    var can = '它能改的地方：';
    if (d && d.changes && d.changes.length) can += d.changes.join('；') + '。';
    else can += '没有可识别的改动项。';
    if (d && d.vars && d.vars.length) can += '涉及的变量：' + d.vars.join('、') + '。';
    can += '改不到数据、排行结果和你的存档。';

    var risk = '清单是纯 JSON，' + (d && d.note ? d.note : '只能改白名单里的颜色变量') + '，插件拿不到原生桥、网络或密钥，所以风险很低。';
    var compat = w.Mods && w.Mods.compat ? w.Mods.compat(entry) : null;
    if (compat) risk += ' 但它声明的适配范围和当前 App 版本对不上：' + compat + '。';
    else if (!entry.minApp && !entry.maxApp) risk += ' 它没有声明适配范围，装之前最好先看一眼版本。';
    if (entry.demo) risk += ' 它标了 DEMO，只供体验。';

    var worth = '';
    if (compat) worth = '先别装：当前 App 版本不在它的适配范围内，等它更新或等 App 升级。';
    else if (entry.demo) worth = '想尝鲜可以装，它只是 DEMO，随时能在「已安装」里删掉。';
    else if (d && d.type === 'theme') worth = '只动颜色，装了不喜欢可以一键恢复默认配色，代价很小，值得试。';
    else worth = '改动只限界面外观，不影响数据，装了随时能关掉或删除。';
    if (entry.downloads != null) worth += ' 已有 ' + entry.downloads + ' 次下载。';
    if (entry.stars != null) worth += ' 社区给了 ' + entry.stars + ' 个星标。';

    return [
      { k: 'what', label: SECTIONS[0].label, text: what.slice(0, 260) },
      { k: 'can', label: SECTIONS[1].label, text: can.slice(0, 260) },
      { k: 'risk', label: SECTIONS[2].label, text: risk.slice(0, 260) },
      { k: 'worth', label: SECTIONS[3].label, text: worth.slice(0, 260) }
    ];
  }

  var SYS = '你是模型行情 App 的插件审核助手。读一份插件清单（mod.json）和它的说明，用中文回答四段，' +
    '每段一行，以【它是什么】【能改什么】【有没有风险】【值不值得装】开头，每段不超过 60 个字，不要用 Markdown，不要寒暄。';

  function userPrompt(entry, docs) {
    var man = docs && docs.manifest ? JSON.stringify(docs.manifest) : '（没拿到清单正文）';
    var s = '插件：' + entry.name + '（id ' + entry.id + '，版本 ' + (entry.version || '未知') + '，作者 ' + (entry.author || '未知') + '）\n' +
      '分类：' + (entry.category || '未填') + '；适配 App：' + (entry.minApp || '不限') + ' 至 ' + (entry.maxApp || '不限') + '\n' +
      '作者自述：' + (entry.description || '无') + '\n' +
      'mod.json：' + man.slice(0, 1800);
    if (docs && docs.readme) s += '\nREADME：' + String(docs.readme).slice(0, 1600);
    return s;
  }

  /**
   * 取一份社区插件的四段总结。命中缓存直接返回；否则先试 AI（window.Chat），没密钥 / 失败 / 切不出四段都降级到本地启发式。
   * 返回 {sections:[{k,label,text}], source:'ai'|'local', cached:boolean, at, key, aiError}
   */
  CM.summary = function (entry, opt) {
    opt = opt || {};
    if (!entry) return Promise.resolve({ sections: [], source: 'local', cached: false, at: Date.now(), key: '' });
    var key = entry.id + '@' + (entry.version || '0');
    var cache = sumCache();
    var hit = cache[key];
    if (!opt.force && hit && Array.isArray(hit.sections) && hit.sections.length === SECTIONS.length) {
      return Promise.resolve({ sections: hit.sections, source: hit.source || 'local', cached: true, at: hit.at || 0, key: key, aiError: hit.aiError || '' });
    }
    return loadDocs(entry).then(function (docs) {
      var Ch = w.Chat, useAi = !!(Ch && typeof Ch.hasKey === 'function' && typeof Ch.complete === 'function');
      var hasKey = false;
      if (useAi) { try { hasKey = !!Ch.hasKey(); } catch (e) { hasKey = false; } }
      if (!useAi || !hasKey) return { sections: localSections(entry, docs), source: 'local', aiError: useAi ? '没配置 AI 密钥' : 'AI 模块不可用' };
      var p;
      try { p = Ch.complete({ system: SYS, user: userPrompt(entry, docs), maxTokens: 700 }); } catch (e) { p = Promise.reject(e); }
      return Promise.resolve(p).then(function (r) {
        var secs = (r && r.ok) ? parseSections(r.text) : null;
        if (!secs) return { sections: localSections(entry, docs), source: 'local', aiError: (r && r.error) || 'AI 没给出完整的四段' };
        return { sections: secs, source: 'ai', aiError: '' };
      }, function (e) {
        return { sections: localSections(entry, docs), source: 'local', aiError: (e && e.message) || String(e) };
      });
    }).then(function (res) {
      res.key = key; res.cached = false; res.at = Date.now();
      var c2 = sumCache();
      c2[key] = { sections: res.sections, source: res.source, at: res.at, aiError: res.aiError || '' };
      try { C.store.set(SUM_STORE, c2); } catch (e3) {}
      return res;
    });
  };
  CM.SECTIONS = SECTIONS;

  // ---------- 3) 事件与推送 ----------
  function toastLocal(msg) {
    if (typeof CM.onToast === 'function') { try { CM.onToast(msg); return; } catch (e) {} }
    var el = document.getElementById('toast');
    if (el) {
      el.textContent = msg; el.hidden = false;
      clearTimeout(CM._tt);
      CM._tt = setTimeout(function () { el.hidden = true; }, 2600);
      return;
    }
    try { if (w.Native && typeof w.Native.toast === 'function') w.Native.toast(msg); } catch (e2) {}
  }

  /** 推一条事件：能发系统通知就发，否则退回页面内 toast。返回 'native' | 'toast'。 */
  function deliver(ev) {
    var N = w.Native, can = false;
    try { can = !!(N && typeof N.canNotify === 'function' && N.canNotify()); } catch (e) { can = false; }
    if (can) {
      try { N.notify(ev.title, ev.body); CM.lastDeliver = { via: 'native', key: ev.key }; return 'native'; } catch (e2) { /* 落到 toast */ }
    }
    toastLocal(ev.title + '：' + ev.body);
    CM.lastDeliver = { via: 'toast', key: ev.key };
    return 'toast';
  }

  /** 对比已装插件与上一次已知清单，算出三类事件。 */
  function collect() {
    var list = CM.list || [], prev = store().known || null, evs = [];
    var M = w.Mods;
    if (!M) return evs;
    var appV = typeof M.appVersion === 'function' ? M.appVersion() : '0.0.0';
    list.forEach(function (e) {
      var m = M.get(e.id);
      if (m && e.version && M.cmpVersion(e.version, m.version) > 0) {
        evs.push({ kind: 'update', id: e.id, name: e.name, key: 'update:' + e.id + ':' + e.version,
          title: '插件有更新', body: e.name + ' ' + m.version + ' → ' + e.version });
      }
      if (prev && !prev[e.id]) {
        evs.push({ kind: 'new', id: e.id, name: e.name, key: 'new:' + e.id + ':' + (e.version || '0'),
          title: '社区有新插件', body: e.name + (e.author ? ' · ' + e.author : '') + (e.version ? ' v' + e.version : '') });
      }
      var why = m ? M.compat(e) : null;
      if (m && why) {
        evs.push({ kind: 'incompat', id: e.id, name: e.name, key: 'incompat:' + e.id + ':' + appV,
          title: '插件与当前版本不匹配', body: e.name + '：' + why });
      }
    });
    return evs;
  }

  /** 记下已知清单并推送新事件；同一事件键只推一次。返回本次真正推出去的事件数组。 */
  function scan() {
    var s = store(), known = {};
    (CM.list || []).forEach(function (e) { known[e.id] = e.version || '0'; });
    var evs = collect();
    s.known = known;
    C.store.set(STORE, s);

    var ps = pushState(), fresh = [];
    evs.forEach(function (ev) {
      if (ps.pushed[ev.key]) return;
      ps.pushed[ev.key] = Date.now();
      ev.at = Date.now(); ev.unread = true;
      ps.events.unshift(ev);
      fresh.push(ev);
    });
    if (ps.events.length > 50) ps.events.length = 50;
    savePush(ps);
    fresh.forEach(function (ev) { ev.via = deliver(ev); });
    if (fresh.length) { try { C.emit('community-push', fresh); } catch (e) {} }
    return fresh;
  }

  /** 手动重扫（测试与「检查更新」按钮用）：不重新联网，只重算事件。 */
  CM.scan = function () { try { return scan(); } catch (e) { return []; } };
  CM.events = function () { return pushState().events; };
  CM.unreadCount = function () { var s = pushState(); return s.events.filter(function (e) { return e && e.unread; }).length; };
  CM.markRead = function () { var s = pushState(); s.events.forEach(function (e) { e.unread = false; }); savePush(s); C.emit('community'); };
  CM.clearEvents = function () { var s = pushState(); s.events = []; savePush(s); C.emit('community'); };
  CM.pushedKeys = function () { return Object.keys(pushState().pushed); };
  CM.resetPushed = function () { var s = pushState(); s.pushed = {}; savePush(s); };

  /** 后台刷新：静默拉一次清单并推事件。 */
  CM.backgroundRefresh = function () {
    if (CM.loading) return CM.promise;
    return CM.refresh().then(function (l) { return l; }, function () { return CM.cached(); });
  };

  // ---------- 启动 ----------
  CM.auto = function () {
    if (w.__COMM_NO_AUTO) return;
    if (CM._autoT) return;
    CM._autoT = setTimeout(function () { CM.backgroundRefresh(); }, 5000);
    // App 回到前台时也刷一次（不覆盖别人已经挂好的 __onResume）
    var prev = w.__onResume;
    w.__onResume = function () {
      if (typeof prev === 'function') { try { prev(); } catch (e) {} }
      CM.backgroundRefresh();
    };
  };

  w.Community = CM;
  CM.auto();
})(window);
