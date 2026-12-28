/* mods.js — App 插件运行时。纯 JSON 清单，不执行任何脚本，只能覆盖白名单内的颜色变量。ES2019，面向 Chrome 91 WebView。
 *
 * 清单格式（mod.json）：
 * {
 *   "id": "ocean-blue",            // 必填，小写字母/数字/连字符，1-40 位，全局唯一
 *   "name": "海蓝纸",               // 必填，显示名，<= 30 字
 *   "version": "1.0.0",            // 必填，语义版本
 *   "author": "someone",           // 可选，<= 30 字
 *   "description": "……",           // 可选，<= 120 字
 *   "type": "theme",               // 必填，theme / effect / pet / background
 *   "light": { "--zhu": "#0E7490" }, // 可选，浅色模式覆盖
 *   "dark":  { "--zhu": "#22D3EE" }  // 可选，深色模式覆盖
 * }
 *
 * 安全边界：变量名必须在 ALLOWED 白名单内，值必须是 #RGB/#RRGGBB/#RRGGBBAA 或 rgb()/rgba() 颜色，
 * 其余字段一律忽略。不允许 url()、expression、选择器或脚本，插件拿不到 Native 桥、网络或密钥。
 */
(function (w) {
  'use strict';
  var C = w.Core;
  var STORE = 'mods.json';
  var ALLOWED = ['--paper', '--surface', '--surface-2', '--ink', '--ink2', '--ink3', '--line', '--line2',
    '--zhu', '--zhu-soft', '--dian', '--dian-soft', '--jin', '--jin-soft', '--good', '--bad', '--mask',
    '--ld-glass', '--ld-bar', '--ld-muted'];
  /** 插件分类（工坊里按此筛选）。清单写了未知分类或不写，统一归到 ui。 */
  var CATEGORIES = { ui: '界面', rank: '榜单', tool: '工具' };
  var ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
  var SEMVER_RE = /^\d+\.\d+\.\d+$/;
  var COLOR_RE = /^(#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\(\s*[\d.%\s,]+\))$/;

  /** 内置效果样式表：清单只能引用名字，具体样式在这里写死。 */
  var EFFECTS = {
    gold:   { cls: 'pod-gold',   label: '金' },
    silver: { cls: 'pod-silver', label: '银' },
    bronze: { cls: 'pod-bronze', label: '铜' }
  };

  /** 内置宠物形象：清单只能引用名字，图由 web/assets/pets/ 提供，不接受外部地址。 */
  var PETS = { 'whale-girl': { label: '鲸鱼娘' } };
  /** 内置背景：清单只能选名字，图由 web/assets/backgrounds/<name>.webp 提供。 */
  var BACKGROUNDS = { 'palace': { label: '宫殿' } };

  function str(v, max) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }
  function validVersion(v) { return typeof v === 'string' && v.length <= 20 && SEMVER_RE.test(v); }
  function validRange(raw) {
    return [raw.minApp, raw.maxApp].every(function (v) { return v == null || v === '' || validVersion(v); }) &&
      (!raw.minApp || !raw.maxApp || cmp(raw.minApp, raw.maxApp) <= 0);
  }
  // Index paths must stay inside the selected repository and branch.
  function validPath(path) {
    return typeof path === 'string' && path.length <= 200 && !/[\\?#:%\x00-\x1F]/.test(path) &&
      path.split('/').every(function (s) { return s && s.trim() === s && s !== '.' && s !== '..'; });
  }
  function validEntry(entry) {
    return !!(entry && typeof entry.id === 'string' && ID_RE.test(entry.id) &&
      validVersion(entry.version) && validRange(entry));
  }

  /** 当前 App 版本（来自原生 info，取不到时视为 0.0.0，即只能安装不限版本的插件）。 */
  function appVersion() {
    var v = w.Core && w.Core.info && w.Core.info.version;
    return typeof v === 'string' && SEMVER_RE.test(v) ? v : '0.0.0';
  }
  /** 插件声明的适配范围：minApp / maxApp（可选，x.y.z）。不在范围内返回错误文字，否则返回 null。 */
  function compat(raw) {
    var app = appVersion();
    var min = typeof raw.minApp === 'string' ? raw.minApp : '';
    var max = typeof raw.maxApp === 'string' ? raw.maxApp : '';
    if (min && !SEMVER_RE.test(min)) return '适配版本 minApp 格式不对';
    if (max && !SEMVER_RE.test(max)) return '适配版本 maxApp 格式不对';
    if (min && cmp(app, min) < 0) return '需要 App ' + min + ' 或更高版本（当前 ' + app + '）';
    if (max && cmp(app, max) > 0) return '此插件仅适配到 App ' + max + '（当前 ' + app + '）';
    return null;
  }
  function cmp(a, b) {
    var x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
    for (var i = 0; i < 3; i++) { var d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0 ? 1 : -1; }
    return 0;
  }

  /** 校验并规范化清单。返回 {ok, mod} 或 {ok:false, error}。 */
  function validate(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: '清单不是 JSON 对象' };
    var id = str(raw.id, 41);
    if (!ID_RE.test(id)) return { ok: false, error: 'id 只能用小写字母、数字和连字符，1-40 位' };
    var name = str(raw.name, 30);
    if (!name) return { ok: false, error: '缺少 name' };
    var version = raw.version;
    if (!validVersion(version)) return { ok: false, error: 'version 需为 x.y.z 格式' };
    if (!validRange(raw)) return {ok:false,error:'插件的适配版本范围无效'};
    var cat = typeof raw.category === 'string' && Object.prototype.hasOwnProperty.call(CATEGORIES,raw.category) ? raw.category : 'ui';
    var base = { id: id, name: name, version: version, author: str(raw.author, 30), description: str(raw.description, 120), category: cat,
      minApp: str(raw.minApp, 20), maxApp: str(raw.maxApp, 20), demo: raw.demo === true };
    if (raw.type === 'background') {
      if (typeof raw.background !== 'string' || !Object.prototype.hasOwnProperty.call(BACKGROUNDS,raw.background)) return { ok: false, error: '背景只能是 ' + Object.keys(BACKGROUNDS).join(' / ') };
      base.type = 'background'; base.background = raw.background;
      return { ok: true, mod: base };
    }
    if (raw.type === 'pet') {
      if (typeof raw.sprite !== 'string' || !Object.prototype.hasOwnProperty.call(PETS,raw.sprite)) return { ok: false, error: '宠物形象只能是 ' + Object.keys(PETS).join(' / ') };
      base.type = 'pet'; base.sprite = raw.sprite;
      return { ok: true, mod: base };
    }
    if (raw.type === 'effect') {
      // 效果插件只能从内置样式表里选，不接受任何自定义 CSS
      if (typeof raw.style !== 'string' || !Object.prototype.hasOwnProperty.call(EFFECTS,raw.style)) return { ok: false, error: '效果样式只能是 ' + Object.keys(EFFECTS).join(' / ') };
      base.type = 'effect'; base.style = raw.style;
      return { ok: true, mod: base };
    }
    if (raw.type !== 'theme') return { ok: false, error: '暂只支持 type 为 theme / effect / pet / background 的插件' };
    base.type = 'theme';
    base.light = pickVars(raw.light); base.dark = pickVars(raw.dark);
    if (!Object.keys(base.light).length && !Object.keys(base.dark).length) return { ok: false, error: '插件没有任何有效的颜色变量' };
    return { ok: true, mod: base };
  }

  function pickVars(obj) {
    var out = {};
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
    ALLOWED.forEach(function (k) {
      var v = obj[k];
      if (typeof v === 'string' && v.length <= 80 && COLOR_RE.test(v.trim()) &&
          (!w.CSS || !w.CSS.supports || w.CSS.supports('color', v.trim()))) out[k] = v.trim();
    });
    return out;
  }

  // ---------- 已安装插件的存储 ----------
  var state = C.store.get(STORE, { enabled: null, effect: null, pet: null, background: null, list: [] });
  if (!state || !Array.isArray(state.list)) state = { enabled: null, effect: null, pet: null, background: null, list: [] };
  if (state.background === undefined) state.background = null;
  if (state.effect === undefined) state.effect = null;
  if (state.pet === undefined) state.pet = null;
  var mods = Object.create(null), unavailable = [];
  var bundled = C.store.asset('web/seed/app-plugins.json') || {};
  var previous = null;
  // Match published defaults, including their palette. An imported theme may
  // reuse an official id while carrying the user's own colors.
  function upgrade(m) {
    if (!m || m.author !== 'model-hub' || m.maxApp || !Object.prototype.hasOwnProperty.call(m,'id')) return m;
    var alias = {'blue-fish':'desktop-pet','day-hall':'palace','night-hall':'palace'};
    var next = bundled[alias[m.id] || m.id];
    if (!next || compat(next) || (next.id === m.id && cmp(next.version,m.version) <= 0)) return m;
    if (!previous) previous = C.store.asset('web/seed/app-plugin-legacy.json') || [];
    var original = previous.some(function(old) {
      if (old.id !== m.id || old.version !== m.version || old.type !== m.type ||
          (m.category && m.category !== old.category && !(old.id==='hall-podium' && m.category==='ui')) ||
          old.name !== m.name || old.description !== m.description ||
          (m.minApp && m.minApp !== old.minApp)) return false;
      if (m.type === 'theme') return ['light','dark'].every(function(k) {
        return JSON.stringify(pickVars(old[k])) === JSON.stringify(pickVars(m[k]));
      });
      return old.style === m.style && old.background === m.background && old.sprite === m.sprite;
    });
    return original ? next : m;
  }
  var slots = {enabled:'theme', effect:'effect', pet:'pet', background:'background'};
  var changed = false;
  state.list.forEach(function(raw) {
    var next = upgrade(raw), r = validate(next);
    if (!r.ok) { unavailable.push(raw); return; }
    var m = r.mod;
    if (next !== raw) {
      changed = true;
      Object.keys(slots).forEach(function(k) {
        if (state[k] === raw.id && slots[k] === m.type) state[k] = m.id;
      });
    }
    // Prefer an explicitly installed current id over a retired alias.
    if (raw.id === m.id || !mods[m.id]) mods[m.id] = m;
  });
  function checkSlots() {
    Object.keys(slots).forEach(function(k) {
      var m = mods[state[k]];
      if (!m || m.type !== slots[k] || compat(m)) state[k] = null;
    });
  }
  checkSlots();
  if (changed) save();

  function save() {
    if (C.store.set(STORE, {enabled:state.enabled, effect:state.effect, pet:state.pet, background:state.background,
      list:Object.keys(mods).map(function(k){return mods[k];}).concat(unavailable)}) === false) return false;
    C.emit('mods');
    return true;
  }
  function activate(slot, id) {
    if (id && (!mods[id] || compat(mods[id]) || mods[id].type !== slots[slot])) return false;
    var previousId = state[slot];
    state[slot] = id || null;
    if (!save()) { state[slot] = previousId; return false; }
    apply();
    if (slot === 'background' || slot === 'pet') C.emit(slot);
    return true;
  }

  /** 把当前启用的主题覆盖写入页面（<style id="modStyle">，在 app.css 之后生效） */
  function apply() {
    var el = document.getElementById('modStyle');
    if (!el) { el = document.createElement('style'); el.id = 'modStyle'; document.head.appendChild(el); }
    var m = state.enabled && mods[state.enabled];
    function block(sel, vars) {
      vars = vars || {};
      var out = {};
      Object.keys(vars).forEach(function (k) { out[k] = vars[k]; });
      var alias = { '--zhu': '--c-brand', '--paper': '--c-bg', '--surface': '--c-surface', '--surface-2': '--c-surface-2', '--surface-3': '--c-surface-3', '--ink': '--c-ink-1', '--ink2': '--c-ink-2', '--line': '--c-line', '--mask': '--c-mask', '--good': '--c-ok', '--bad': '--c-danger' };
      Object.keys(alias).forEach(function (k) { if (vars[k] != null && out[alias[k]] == null) out[alias[k]] = vars[k]; });
      if (vars['--surface'] != null && out['--c-elevated'] == null) out['--c-elevated'] = vars['--surface'];
      if (vars['--zhu-soft'] != null && out['--c-brand-soft'] == null) out['--c-brand-soft'] = vars['--zhu-soft'];
      if (vars['--ink3'] != null) out['--c-ink-3'] = vars['--ink3'];
      if (vars['--zhu']) {
        var hex = String(vars['--zhu']).replace('#', '');
        if (hex.length === 3) hex = hex.charAt(0) + hex.charAt(0) + hex.charAt(1) + hex.charAt(1) + hex.charAt(2) + hex.charAt(2);
        if (/^[0-9a-fA-F]{6}$/.test(hex)) {
          var toRgb = function (h) { return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; };
          var lum = function (rgb) {
            var f = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
            return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
          };
          var cr = function (a, b) { var la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
          var rgb = toRgb(hex), white = [255, 255, 255], dark = [31, 27, 24];
          if (cr(rgb, white) >= 4.5) { out['--c-brand-solid'] = '#' + hex.toUpperCase(); out['--c-on-brand'] = '#FFFFFF'; }
          else if (cr(rgb, dark) >= 4.5) { out['--c-brand-solid'] = '#' + hex.toUpperCase(); out['--c-on-brand'] = '#1F1B18'; }
          else {
            var c = rgb.slice(), n = 0;
            while (cr(c, white) < 4.5 && n < 30) { c = c.map(function (v) { return Math.round(v * 0.9); }); n++; }
            var hx = function (v) { var s = Math.max(0, Math.min(255, v)).toString(16); return s.length < 2 ? '0' + s : s; };
            out['--c-brand-solid'] = '#' + (hx(c[0]) + hx(c[1]) + hx(c[2])).toUpperCase();
            out['--c-on-brand'] = '#FFFFFF';
          }
        }
      }
      var keys = Object.keys(out);
      return keys.length ? sel + '{' + keys.map(function (k) { return k + ':' + out[k] + ';'; }).join('') + '}' : '';
    }
    // 只有主题类插件写入颜色变量；深色块选择器特异性更高（0,2,0），无需在 JS 里判断主题
    el.textContent = (m && m.type === 'theme') ? block(':root', m.light) + block(':root[data-theme=dark]', m.dark) : '';
    if (m) document.documentElement.dataset.appTheme = m.id;
    else delete document.documentElement.dataset.appTheme;
    applyEffect();
    if (w.ThemeBridge) { try { w.ThemeBridge.sync(); } catch (e) {} }
  }

  /** 效果：给 <body> 加上内置样式类，并打标记让榜单前三名套用。与主题互不影响。 */
  function applyEffect() {
    var body = document.body; if (!body) return;
    Object.keys(EFFECTS).forEach(function (k) { body.classList.remove(EFFECTS[k].cls); });
    var e = state.effect && mods[state.effect];
    // The original gold preset is a full podium. Single-metal community
    // presets share the row layout, but keep their original medal finish.
    if (e && e.type === 'effect' && EFFECTS[e.style]) {
      body.dataset.podium = e.style;
      Object.keys(EFFECTS).forEach(function(k){body.classList.add(EFFECTS[k].cls);});
    } else delete body.dataset.podium;
  }

  var mods_api = {
    validate: validate,
    validEntry: validEntry,
    validPath: validPath,
    bundled: bundled,
    list: function () { return Object.keys(mods).map(function (k) { return mods[k]; }); },
    get: function (id) { return mods[id] || null; },
    /** 语义版本比较：a 新于 b 返回 1，相等 0，旧于 -1。 */
    cmpVersion: cmp,
    /** 检查一条收录项（或清单）能否在当前 App 版本上安装；兼容返回 null，否则返回原因。 */
    compat: function (entry) { return compat(entry || {}); },
    /**
     * 只读解读一份清单：给「AI 总结」的本地降级用，不安装、不改任何状态。
     * 返回 {ok, error, type, typeLabel, changes:[中文短句], vars:[变量名], note}。读不懂时 ok 为 false，其余字段尽力给。
     */
    describe: function (raw) {
      var out = { ok: false, error: '', type: '', typeLabel: '', changes: [], vars: [], note: '' };
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { out.error = '清单不是 JSON 对象'; return out; }
      var v = validate(raw);
      out.ok = !!v.ok; out.error = v.ok ? '' : v.error;
      var m = v.ok ? v.mod : raw;
      var type = typeof m.type === 'string' ? m.type : '';
      var TYPES = { theme: '主题', effect: '效果', pet: '桌宠', background: '背景' };
      out.type = TYPES[type] ? type : '';
      out.typeLabel = TYPES[type] || '未知类型';
      var light = pickVars(m.light), dark = pickVars(m.dark);
      var names = [], seen = {};
      [light, dark].forEach(function (o) { Object.keys(o).forEach(function (k) { if (!seen[k]) { seen[k] = 1; names.push(k); } }); });
      out.vars = names;
      if (type === 'theme') {
        out.changes.push('浅色模式改 ' + Object.keys(light).length + ' 个颜色变量');
        out.changes.push('深色模式改 ' + Object.keys(dark).length + ' 个颜色变量');
        out.note = '只能覆盖白名单里的 ' + ALLOWED.length + ' 个颜色变量';
      } else if (type === 'effect') {
        out.changes.push('给榜单前三名套用内置「' + ((EFFECTS[m.style] || {}).label || m.style || '未知') + '」样式');
        out.note = '只能从内置样式表里选，不能带自定义 CSS';
      } else if (type === 'pet') {
        out.changes.push('在屏幕底部放一只内置形象的桌宠「' + ((PETS[m.sprite] || {}).label || m.sprite || '未知') + '」');
        out.note = '只能引用内置形象，图片来自应用自带资源';
      } else if (type === 'background') {
        out.changes.push('为列表与卡片添加半透明底，铺上内置背景「' + ((BACKGROUNDS[m.background] || {}).label || m.background || '未知') + '」');
        out.note = '只能引用内置背景图，不接受外部地址';
      } else {
        out.note = '类型不在支持范围内';
      }
      return out;
    },
    appVersion: appVersion,
    CATEGORIES: CATEGORIES,
    get enabledId() { return state.enabled; },
    get effectId() { return state.effect; },
    get petId() { return state.pet; },
    get backgroundId() { return state.background; },
    BACKGROUNDS: BACKGROUNDS,
    /** 启用/停用背景（与主题、效果、宠物独立）。传 null 关闭。 */
    enableBackground: function (id) { return activate('background', id); },
    PETS: PETS,
    /** 启用/停用宠物（与主题、效果独立）。传 null 关闭。 */
    enablePet: function (id) { return activate('pet', id); },
    /** 启用/停用效果插件（与主题独立）。传 null 关闭效果。 */
    enableEffect: function (id) { return activate('effect', id); },
    /** 导入一份清单（对象或 JSON 字符串）。同 id 覆盖。 */
    install: function (src, entry) {
      var raw;
      try { raw = typeof src === 'string' ? JSON.parse(src) : src; } catch (e) { return { ok: false, error: 'JSON 解析失败' }; }
      if (entry && !validEntry(entry)) return {ok:false,error:'插件列表中的版本或标识无效'};
      var r = validate(entry ? raw : upgrade(raw));
      if (!r.ok) return r;
      if (entry && entry.id !== r.mod.id) return {ok:false,error:'清单 id 与插件列表不一致'};
      if (entry && entry.version !== r.mod.version)
        return {ok:false,error:'清单版本与插件列表不一致，请刷新后再试'};
      if (entry && mods[entry.id] && cmp(r.mod.version,mods[entry.id].version) < 0)
        return {ok:false,error:'已安装更新版本'};
      // Incompatible installed plugins stay listed, but cannot be activated.
      var blocked = (entry && compat(entry)) || compat(r.mod);
      if (blocked) return { ok: false, error: blocked };
      var before = mods[r.mod.id];
      if (before && before.type !== r.mod.type) return {ok:false,error:'同名插件类型不同，请先确认要保留的插件'};
      mods[r.mod.id] = r.mod;
      if (!save()) {
        if (before) mods[r.mod.id] = before;
        else delete mods[r.mod.id];
        return {ok:false,error:'插件未能保存，请检查本机存储空间'};
      }
      apply();
      return { ok: true, mod: r.mod };
    },
    remove: function (id) {
      if (!mods[id]) return false;
      var before = mods[id], prev = Object.assign({}, state);
      delete mods[id];
      if (state.enabled === id) state.enabled = null;
      if (state.effect === id) state.effect = null;
      if (state.pet === id) state.pet = null;
      if (state.background === id) state.background = null;
      if (!save()) { mods[id] = before; state = prev; return false; }
      apply();
      return true;
    },
    /** 启用某个插件；传 null 恢复默认配色 */
    enable: function (id) { return activate('enabled', id); },
    apply: apply
  };
  w.Mods = mods_api;

  apply();
})(window);
