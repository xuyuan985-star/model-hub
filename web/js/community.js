/* community.js — 社区工坊：社区插件清单 / AI 读说明给四段总结 / 事件推送。ES2019，面向 Chrome 91 WebView。
 *
 * 三个能力：
 *   1) 社区清单：从可配置的社区仓库（设置项 communityRepo，形如 owner/repo）拉 community/index.json，
 *      先读取同一仓库和分支的缓存。仅默认来源提供随包收录，换源后不能沿用旧来源的列表。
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

  // 随包收录不含社区下载量、评分等在线统计。
  var BUILTIN = [
    { id: 'cm-ink-night', name: '墨夜', version: '1.2.0', type: 'theme', category: 'ui', minApp: '1.0.0',
      description: '界面主色改为靛蓝，深色模式采用墨色背景。',
      light: { '--zhu': '#2B5B8A', '--zhu-soft': 'rgba(43,91,138,.08)' }, dark: { '--zhu': '#6FA3D8', '--zhu-soft': 'rgba(111,163,216,.16)' } },
    { id: 'cm-brass-rank', name: '铜榜', version: '0.9.0', type: 'effect', category: 'rank', style: 'bronze', maxApp: '2.0.0',
      description: '榜单前三名统一显示铜色徽章，可与主题一起使用。' },
    { id: 'cm-token-ruler', name: '令牌尺', version: '1.0.0', type: 'theme', category: 'tool',
      description: '给 AI 工作的用量趋势图加上水平刻度线。启用时会替换当前配色主题。',
      light: { '--ink3': '#7C8696' }, dark: { '--ink3': '#7A8496' } }
  ];

  // ---------- 小工具 ----------
  function num(v) { return typeof v === 'number' && isFinite(v) && v >= 0 ? Math.round(v) : null; }
  function clean(s, max) { return typeof s === 'string' ? s.trim().slice(0, max) : ''; }

  /** 把一条社区收录项规范化；字段没有就留空，界面上省略，不编造。 */
  function norm(p) {
    if (!w.Mods.validEntry(p) || Object.prototype.hasOwnProperty.call(w.Mods.bundled, p.id)) return null;
    var mod = null;
    if (p.manifest) {
      var checked = w.Mods.validate(p.manifest);
      if (!checked.ok || checked.mod.id !== p.id || checked.mod.version !== p.version) return null;
      mod = checked.mod;
    } else if (!w.Mods.validPath(p.path)) return null;
    return {
      source: rawBase(),
      id: p.id,
      name: clean(p.name, 30) || (mod && mod.name) || p.id,
      version: clean(p.version, 20),
      author: clean(p.author, 30),
      description: clean(p.description, 120),
      category: clean(p.category, 30),
      path: mod ? '' : p.path,
      readme: w.Mods.validPath(p.readme) ? p.readme : '',
      minApp: p.minApp || (mod && mod.minApp) || '',
      maxApp: p.maxApp || (mod && mod.maxApp) || '',
      downloads: num(p.downloads),
      stars: num(p.stars),
      updatedAt: clean(p.updatedAt, 20),
      demo: p.demo === true,
      manifest: mod,
      readmeText: typeof p.readmeText === 'string' ? p.readmeText.slice(0, 4000) : ''
    };
  }

  function repoName(v) {
    var r = String(v || '').trim();
    if (!r) return DEFAULT_REPO;
    r = r.replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
    return r.length <= 120 && /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(r) && w.Mods.validPath(r) ? r : '';
  }
  function branchName(v) {
    var b = String(v || '').trim() || DEFAULT_BRANCH;
    return b.length <= 80 && /^[A-Za-z0-9._/-]+$/.test(b) && w.Mods.validPath(b) ? b : '';
  }
  function repoOf() { return repoName(C.settings && C.settings.communityRepo) || DEFAULT_REPO; }
  function branchOf() { return branchName(C.settings && C.settings.communityBranch) || DEFAULT_BRANCH; }
  function isDefault() { return repoOf() === DEFAULT_REPO && branchOf() === DEFAULT_BRANCH; }
  function rawBase() { return 'https://raw.githubusercontent.com/' + repoOf() + '/' + branchOf() + '/'; }

  /** 依次尝试各镜像取内容。返回 {json} 或 {text}；全部失败抛错。 */
  function fetchMirrored(url, asText) {
    var i = 0;
    function next(lastErr) {
      if (i >= MIRRORS.length) return Promise.reject(new Error(lastErr || '所有地址都没连上'));
      var u = MIRRORS[i++] + url;
      return C.net(u, { headers: { 'User-Agent': 'ModelHub' }, timeoutMs: 6000 }).then(function (r) {
        if (!r || !(r.status >= 200 && r.status < 300)) return next((r && r.error) || ('HTTP ' + (r && r.status)));
        if (asText) return String(r.body == null ? '' : r.body);
        try { return JSON.parse(r.body); } catch (e) { return next('返回的不是 JSON'); }
      }, function(e) { return next(e && e.message); });
    }
    return next();
  }

  // ---------- 本地状态 ----------
  function store() {
    var s = C.store.get(STORE, null);
    // Old records had no branch or origin and could contain fallback examples from another source.
    return s && s.repo === repoOf() && s.branch === branchOf() ? s : {};
  }
  function saveStore() {
    var s = store();
    s.list = CM.list || []; s.at = CM.loadedAt || Date.now(); s.repo = repoOf();
    s.branch = branchOf();
    C.store.set(STORE, s);
  }
  function pushState() {
    var s = C.store.get(PUSH_STORE, null);
    if (!s || typeof s !== 'object' || (s.source ? s.source !== rawBase() : !isDefault())) s = {};
    s.source = rawBase();
    if (!s.pushed || typeof s.pushed !== 'object') s.pushed = {};
    if (!Array.isArray(s.events)) s.events = [];
    return s;
  }
  function savePush(s) { s.unread = s.events.filter(function (e) { return e && e.unread; }).length; C.store.set(PUSH_STORE, s); }
  function sumCache() { var s = C.store.get(SUM_STORE, null); return (s && typeof s === 'object') ? s : {}; }

  // ---------- 1) 社区清单 ----------
  function entries(rows) {
    var byId = Object.create(null);
    (Array.isArray(rows) ? rows : []).forEach(function (raw) {
      var p = norm(raw);
      if (!p) return;
      var prev = byId[p.id];
      if (!prev || w.Mods.cmpVersion(p.version, prev.version) > 0) byId[p.id] = p;
    });
    return Object.keys(byId).map(function (id) { return byId[id]; });
  }
  function fallback() {
    var saved = store(), list = entries(saved.list);
    CM.loadedAt = list.length ? saved.at || 0 : 0;
    CM.origin = list.length ? 'cache' : 'none';
    if (isDefault()) {
      if (!list.length) CM.origin = 'builtin';
      // A cached path is only a reference. It must not hide an installable bundled copy.
      BUILTIN.forEach(function (m) {
        var i = list.findIndex(function (p) { return p.id === m.id; });
        if (i >= 0 && list[i].manifest && w.Mods.cmpVersion(list[i].version, m.version) >= 0) return;
        var item = norm(Object.assign({}, m, {manifest:m}));
        if (item) list[i >= 0 ? i : list.length] = item;
      });
    }
    return list;
  }
  /** 读取本地缓存的社区清单（不联网）。 */
  CM.cached = function () {
    if (!CM.list) CM.list = fallback();
    return CM.list;
  };
  CM.repo = repoOf;
  CM.setRepo = function (v, branch) {
    var repo = repoName(v), ref = branchName(branch);
    if (!repo || !ref) return Promise.reject(new Error('请填写有效的 GitHub 仓库和分支'));
    if (C.saveSettings({ communityRepo: repo, communityBranch: ref }) === false)
      return Promise.reject(new Error('社区来源未能保存，请检查本机存储空间'));
    CM.list = null; CM.origin = 'none'; CM.loading = false; CM.loadedAt = 0;
    CM.cached();
    return CM.refresh();
  };

  /** 换源时旧请求可能仍在等待镜像。只有本次请求可以发布结果、写缓存或发送通知。 */
  CM.refresh = function () {
    if (CM.loading) return CM.promise;
    CM.loading = true; CM.error = null;
    var source = rawBase();
    var request = fetchMirrored(source + INDEX_PATH).then(function (idx) {
      if (CM.promise !== request || rawBase() !== source) return;
      var arr = idx && Array.isArray(idx.plugins) ? idx.plugins : (Array.isArray(idx) ? idx : null);
      if (!arr) throw new Error('社区清单格式不对');
      var list = entries(arr);
      if (!list.length) throw new Error('社区清单里没有可用的插件');
      CM.list = list; CM.loadedAt = Date.now(); CM.origin = 'live';
      try { saveStore(); } catch (e) {}
      try { scan(); } catch (e2) { /* 推送失败不影响列表 */ }
    }).catch(function (e) {
      if (CM.promise !== request || rawBase() !== source) return;
      CM.error = (e && e.message) || String(e);
      CM.list = fallback();
    }).then(function () {
      if (CM.promise !== request) return CM.cached();
      CM.loading = false;
      C.emit('community');
      return CM.cached();
    });
    CM.promise = request;
    return request;
  };

  /** 安装只取清单，用户主动要求 AI 解读时才额外请求 README。 */
  function loadDocs(entry, withReadme) {
    if (entry.manifest) return Promise.resolve({ manifest: entry.manifest, readme: entry.readmeText || '' });
    var source = rawBase();
    if (!w.Mods.validPath(entry.path)) return Promise.resolve({ manifest: null, readme: '' });
    return fetchMirrored(source + entry.path).then(function (m) {
      return { manifest: (m && typeof m === 'object') ? m : null, readme: '' };
    }, function () { return { manifest: null, readme: '' }; }).then(function (d) {
      if (!withReadme || source !== rawBase() || !w.Mods.validPath(entry.readme)) return d;
      return fetchMirrored(source + entry.readme, true).then(function (t) { d.readme = String(t || '').slice(0, 4000); return d; },
        function () { return d; });
    });
  }

  /** 下载并安装一个社区插件：拉 mod.json -> Mods.install 校验 -> 返回结果。 */
  CM.install = function (entry) {
    if (entry && entry.source && entry.source !== rawBase()) return Promise.resolve({ok:false,error:'社区来源已变更，请重新选择插件'});
    entry = norm(entry);
    if (!entry) return Promise.resolve({ ok: false, error: '社区插件来源或清单无效' });
    var blocked = w.Mods.compat(entry);
    if (blocked) return Promise.resolve({ok:false,error:blocked});
    return loadDocs(entry).then(function (d) {
      if (entry.source !== rawBase()) return {ok:false,error:'社区来源已变更，请重新选择插件'};
      if (!d.manifest) return { ok: false, error: '下载失败：没拿到清单' };
      return w.Mods.install(d.manifest,entry);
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
    if (d.type === 'background') return '背景类插件：给列表与卡片添加半透明底色，并铺上应用内置的背景图。';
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

    var risk = d && d.ok ? '清单只含允许的界面配置。' + d.note + '。插件不能调用原生桥或获取密钥。' : '尚未核实插件清单，安装时会检查格式与适配版本。';
    var compat = w.Mods && w.Mods.compat ? w.Mods.compat(entry) : null;
    if (compat) risk += ' 但它声明的适配范围和当前 App 版本对不上：' + compat + '。';
    else if (!entry.minApp && !entry.maxApp) risk += ' 它没有声明适配范围，装之前最好先看一眼版本。';
    if (entry.demo) risk += ' 它标了 DEMO，只供体验。';

    var worth = '';
    if (!d || !d.ok) worth = '仅凭列表信息无法判断，建议先核对来源和清单。';
    else if (compat) worth = '当前 App 版本不在它的适配范围内，请等待兼容版本。';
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

  var SYS = '你是灵搭 App 的插件审核助手。读一份插件清单（mod.json）和它的说明，用中文回答四段，' +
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
    var source = rawBase(), key = source + entry.id + '@' + (entry.version || '0');
    if (entry.source && source !== entry.source) return Promise.resolve({sections:[],source:'local',cached:false,at:Date.now(),key:key});
    if (opt.localOnly) return Promise.resolve({
      sections: localSections(entry), source:'local', cached:false, at:Date.now(), key:key
    });
    var cache = sumCache();
    var hit = cache[key];
    if (!opt.force && hit && Array.isArray(hit.sections) && hit.sections.length === SECTIONS.length) {
      return Promise.resolve({ sections: hit.sections, source: hit.source || 'local', cached: true, at: hit.at || 0, key: key, aiError: hit.aiError || '' });
    }
    // Resolve before awaiting the manifest. A late download cannot opt into
    // a different API, or turn an account-only request into a personal one.
    var Ch=w.Chat, active=w.AccountRoutes&&w.AccountRoutes.active();
    var route=Ch&&Ch.capturePersonal&&Ch.capturePersonal();
    function fallback(hint,docs){
      return {sections:localSections(entry,docs),source:'local',key:key,at:Date.now(),cached:false,routeHint:hint};
    }
    if(!route)return Promise.resolve(fallback(active?'当前账号未开通插件解读，可选择个人或本机模型。':'请选择个人或本机模型，再解读插件。'));
    function current(){return route.current() && (!opt.current || opt.current());}
    var changed='接口或模型已变化，请重新确认后解读。';
    return loadDocs(entry, true).then(function (docs) {
      if (rawBase() !== source) return {sections:[],source:'local',aiError:'社区来源已变更'};
      if(!current())return fallback(changed,docs);
      var p;
      try { p = Ch.complete({ system: SYS, user: userPrompt(entry, docs), maxTokens: 700 }); } catch (e) { p = Promise.reject(e); }
      return Promise.resolve(p).then(function (r) {
        if(!current())return fallback(changed,docs);
        var secs = (r && r.ok) ? parseSections(r.text) : null;
        if (!secs) return { sections: localSections(entry, docs), source: 'local', aiError: (r && r.error) || 'AI 没给出完整的四段' };
        return { sections: secs, source: 'ai', aiError: '' };
      }, function (e) {
        return { sections: localSections(entry, docs), source: 'local', aiError: (e && e.message) || String(e) };
      });
    }).then(function (res) {
      res.key = key; res.cached = false; res.at = Date.now();
      if (res.routeHint || source !== rawBase() || !res.sections.length) return res;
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
