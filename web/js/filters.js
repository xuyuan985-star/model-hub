/* filters.js — 榜单范围、档位和分榜筛选。ES2019。 */
(function (w) {
  'use strict';
  var F = {};

  // 主流厂商：榜单页高权重展示区，按知名度排序
  F.TIER1 = ['OpenAI', 'Anthropic', 'Google', 'SpaceXAI', 'Meta', 'DeepSeek', 'Alibaba', 'Kimi', 'Z AI', 'MiniMax', 'ByteDance Seed', 'Tencent', 'Xiaomi', 'Baidu', 'Mistral'];

  // 国产厂商名单（数据源里没有国家字段，这里手工维护，只收确定的）
  F.CN = {};
  ['Alibaba', 'Alibaba-ATH', 'DeepSeek', 'Kimi', 'Z AI', 'MiniMax', 'ByteDance Seed', 'Bytedance', 'ByteDance',
    'Tencent', 'Xiaomi', 'Baidu', 'StepFun', 'InclusionAI', 'LongCat', 'KwaiKAT', 'KlingAI', 'OpenBMB', 'Nanbeige',
    'China Mobile', 'AI9Stars', 'Joy Future Academy', 'Meituan', 'Vidu', 'HiDream', 'PixVerse', 'Skywork AI', 'Sand.ai',
    'VectorSpaceLab', 'Moonshot AI', 'Zhipu AI', 'SenseTime', 'iFlytek', '01.AI', 'Kuaishou', 'Shengshu'
  ].forEach(function (n) { F.CN[n] = 1; });
  // 不同榜单使用的厂商别名。只在筛选时统一，模型详情仍显示数据源原名。
  var aliases = { 'Z.ai': 'Z AI', 'Z.AI': 'Z AI', xAI: 'SpaceXAI', 'Moonshot AI': 'Kimi',
    '阿里巴巴': 'Alibaba', '深度求索': 'DeepSeek', '智谱AI': 'Z AI', '月之暗面': 'Kimi',
    '腾讯': 'Tencent', '小米': 'Xiaomi', '百度': 'Baidu', '豆包': 'ByteDance Seed', 'ByteDance': 'ByteDance Seed' };
  F.brand = function (name) { return Object.prototype.hasOwnProperty.call(aliases, name) ? aliases[name] : name; };
  F.isCN = function (name) { return !!F.CN[F.brand(name)]; };

  // 官方接口模式下数据不带「是否开源」，用内置快照按模型名补上
  var owMap = null;
  function norm(s) { return String(s || '').toLowerCase().replace(/\([^)]*\)/g, '').replace(/[^a-z0-9]/g, ''); }
  function owLookup() {
    if (owMap) return owMap;
    owMap = {};
    try {
      var seed = w.Core.store.asset('web/seed/aa.json');
      ((seed && seed.data && seed.data.models) || []).forEach(function (m) {
        if (m.isOpenWeights) owMap[norm(m.releaseName || m.name)] = 1;
      });
    } catch (e) {}
    return owMap;
  }
  F.isOpen = function (m) {
    if (m.ow != null) return !!m.ow;
    if (m.isOpenWeights != null) return !!m.isOpenWeights;
    return !!owLookup()[norm(m.releaseName || m.name)];
  };

  // 范围筛选：全部 / 中国模型 / 海外（美国等）模型
  F.SCOPES = [['all', '全部'], ['cn', '中国'], ['intl', '海外']];
  F.scopeOk = function (m, scope) {
    var name = m.creatorName || m.creator;
    if (scope === 'cn') return F.isCN(name);
    if (scope === 'intl') return !F.isCN(name);
    return true;
  };
  /** 范围切换小分段的 HTML；only 可限定只出现哪几项（如供应商榜没有开源信息） */
  F.scopeHtml = function (cur, only) {
    return '<div class="mseg">' + F.SCOPES.filter(function (s) { return !only || only.indexOf(s[0]) >= 0; }).map(function (s) {
      return '<button class="' + (s[0] === cur ? 'on' : '') + '" data-scp="' + s[0] + '">' + s[1] + '</button>';
    }).join('') + '</div>';
  };

  // 只保存显式选择。搜索词留在各自页面，数据刷新不会修改用户的选择。
  var modelDefaults = { scope: 'all', creator: '', favOnly: false, tier: 'top' };
  var defaults = {
    llm: modelDefaults, aa: modelDefaults, cn: { creator: '', domestic: false },
    t2i: { scope: 'all' }, t2v: { scope: 'all' }, prov: { scope: 'all', sort: 'speed' }
  };
  F.read = function (kind) {
    var settings = w.Core.settings, saved = (settings.rankFilters || {})[kind] || {};
    var out = Object.assign({}, defaults[kind]);
    if (out.tier && settings.aaDedupe === false) out.tier = 'all';
    Object.keys(out).forEach(function (k) {
      if (typeof saved[k] === typeof out[k]) out[k] = saved[k];
    });
    if (out.scope && !F.SCOPES.some(function (s) { return s[0] === out.scope; })) out.scope = 'all';
    if (out.tier && ['top', 'low', 'all'].indexOf(out.tier) < 0) out.tier = 'top';
    if (out.creator && F.TIER1.indexOf(F.brand(out.creator)) < 0) out.creator = '';
    if (kind === 'prov' && ['speed', 'ttft', 'price'].indexOf(out.sort) < 0) out.sort = 'speed';
    return out;
  };
  F.apply = function (api, kind, choice) {
    var all = Object.assign({}, w.Core.settings.rankFilters);
    all[kind] = choice || defaults[kind];
    if (!w.Core.saveSettings({ rankFilters: all })) {
      api.toast('筛选未能保存，请检查存储空间');
      return false;
    }
    if (!choice) api.st[{ llm: 'arenaQ', aa: 'q', cn: 'cnQ', prov: 'provQ', t2i: 't2iQ', t2v: 't2vQ' }[kind]] = '';
    api.st.rankLimit = 60;
    api.render();
    return true;
  };

  // 思考强度取自档位名称，不根据评测分数推断。单档模型保持可见。
  var effort = { 'non-reasoning': 0, none: 0, minimal: 1, low: 2, medium: 3, reasoning: 4,
    high: 5, xhigh: 6, max: 7 };
  function level(m) {
    var suffix = String(m.name || '').match(/\(([^()]+)\)\s*$/);
    var label = String(m.variant || (suffix && suffix[1]) || '').toLowerCase();
    var match = label.match(/\b(non-reasoning|none|minimal|low|medium|high|xhigh|max)\b/);
    return match ? effort[match[1]] : /\breasoning\b/.test(label) ? effort.reasoning : null;
  }
  F.byTier = function (models, tier, getName) {
    if (tier === 'all') return models;
    var picks = new Map();
    models.forEach(function (m) {
      var key = (m.org || m.creatorName || '') + '\n' + getName(m);
      var prev = picks.get(key), rank = level(m);
      if (!prev || (rank != null && (prev.rank == null || (tier === 'low' ? rank < prev.rank : rank > prev.rank)))) {
        picks.set(key, { rank: rank, model: m });
      }
    });
    return Array.from(picks.values(), function (x) { return x.model; });
  };

  // 同一个弹窗内连选，保留滚动位置，不关闭再打开，也不沿用旧榜单的闭包状态。
  F.panel = function (api, kind, content, change) {
    function html() {
      return '<h3>筛选</h3>' + content(F.read(kind)) +
        '<div class="dbtns"><button class="btn" id="fClr">清除筛选</button><button class="btn main" id="fCl">完成</button></div>';
    }
    api.openDlg(html(), function (d) {
      d.onclick = function (e) {
        var b = e.target.closest('button');
        if (!b) return;
        if (b.id === 'fCl') return api.closeDlg();
        var next = F.read(kind);
        if (b.id === 'fClr') next = null;
        else if (b.hasAttribute('data-scp')) {
          next.scope = b.dataset.scp;
          if (next.creator && !F.scopeOk({ creatorName: next.creator }, next.scope)) next.creator = '';
        } else if (!change(next, b)) return;
        var top = d.scrollTop, focused = document.activeElement === b;
        if (!F.apply(api, kind, next)) return;
        d.innerHTML = html();
        d.scrollTop = top;
        if (focused) {
          var target = Array.prototype.find.call(d.querySelectorAll('button'), function (x) {
            return x.id === b.id && JSON.stringify(x.dataset) === JSON.stringify(b.dataset);
          });
          if (target) target.focus({ preventScroll: true });
        }
      };
    }, 'wide rk-filter');
  };
  F.regions = function (scope) {
    return '<p class="dgrp">地区</p><div class="dgrid">' + F.SCOPES.map(function (s) {
      return '<button class="chip' + (scope === s[0] ? ' on' : '') + '" data-scp="' + s[0] + '">' + s[1] + '</button>';
    }).join('') + '</div>';
  };
  F.modelPanel = function (api, kind, models, creator, logo) {
    var esc = w.Core.esc;
    F.panel(api, kind, function (f) {
      var counts = Object.create(null);
      models(f.tier).forEach(function (m) {
        var name = F.brand(creator(m));
        if (F.scopeOk({ creatorName: name }, f.scope)) counts[name] = (counts[name] || 0) + 1;
      });
      var main = F.TIER1.filter(function (x) { return counts[x] || x === f.creator; });
      return F.regions(f.scope) +
        '<p class="dgrp">思考档位</p><div class="dgrid rk-tiers">' +
        [['top', '最高档'], ['low', '最低档'], ['all', '全部档位']].map(function (s) {
          return '<button class="chip' + (f.tier === s[0] ? ' on' : '') + '" data-tier="' + s[0] + '">' + s[1] + '</button>';
        }).join('') + '</div>' +
        '<p class="dgrp">厂商与自选</p><div class="dgrid">' +
        '<button class="chip' + (!f.creator ? ' on' : '') + '" data-cr="">全部厂商</button>' +
        '<button class="chip' + (f.favOnly ? ' on' : '') + '" data-fav="1">★ 只看自选</button></div>' +
        (main.length ? '<p class="dgrp">主流厂商</p><div class="vgrid">' + main.map(function (name) {
          return '<button class="vcell' + (name === f.creator ? ' on' : '') + '" data-cr="' + esc(name) + '">' +
            logo(name) + '<b>' + esc(name) + '</b><em>' + (counts[name] || 0) + '</em></button>';
        }).join('') + '</div>' : '');
    }, function (f, b) {
      if (b.hasAttribute('data-cr')) f.creator = b.dataset.cr;
      else if (b.hasAttribute('data-fav')) f.favOnly = !f.favOnly;
      else if (b.hasAttribute('data-tier')) f.tier = b.dataset.tier;
      else return false;
      return true;
    });
  };

  w.Filters = F;
})(window);
