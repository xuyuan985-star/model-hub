/* cnbench.js — 中文大模型评测榜（非线智能 ReLE），数据走内置快照 + 国内镜像。ES2019。 */
(function (w) {
  'use strict';
  var C = w.Core, esc = C.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var NB = {};

  // 中国厂商（ReLE 用中文机构名）
  var CN_ORG = /阿里|腾讯|百度|字节|智谱|月之暗面|商汤|小米|阶跃|MiniMax|DeepSeek|讯飞|零一|华为|昆仑|面壁|百川|书生|上海AI|OpenBMB|InternLM/i;

  C.defSource({
    id: 'cn_bench', title: '中文评测', ttlMin: 720,
    valid: function (d) { return Array.isArray(d.rows) && d.rows.length > 0; },
    fetch: function () {
      return C.fetchMirrorSeed('cn_bench').then(function (r) {
        if (!r || !r.data || !Array.isArray(r.data.rows) || r.data.rows.length < 20) throw new Error('中文评测数据异常');
        return r;
      });
    }
  });

  function orgLogo(org) {
    var map = { 'Anthropic': 'Anthropic', 'OpenAI': 'OpenAI', 'Google': 'Google', 'DeepSeek': 'DeepSeek', 'Meta': 'Meta', 'Mistral': 'Mistral', 'NVIDIA': 'NVIDIA', '微软': 'Microsoft' };
    var zh = { '阿里巴巴': 'Alibaba', '阿里': 'Alibaba', '月之暗面': 'Kimi', '智谱': 'Z AI', '智谱AI': 'Z AI', '腾讯': 'Tencent', '百度': 'Baidu', '字节': 'ByteDance Seed', '小米': 'Xiaomi', '商汤': 'SenseTime' };
    var key = map[org] || zh[org] || org;
    var f = w.LOGOS && w.LOGOS[key];
    if (!f) return '<i class="lg ph">' + esc(String(org || '?').slice(0, 1)) + '</i>';
    return '<i class="lg"><img src="assets/logos/' + f + '" alt="" loading="lazy"></i>';
  }

  // 排序维度：总分 + 八个分项（分项名取数据里的 dims，这里只定顺序）
  var SORTS = [['total', '总分'], ['reason', '推理'], ['coding', '编程'], ['edu', '教育'], ['medical', '医疗'], ['finance', '金融'], ['legal', '法律'], ['instruct', '指令'], ['agent', 'Agent']];
  // 分数档位色：越高越红
  function grade(v) {
    if (v == null) return '';
    return v >= 85 ? 'g5' : v >= 75 ? 'g4' : v >= 65 ? 'g3' : v >= 55 ? 'g2' : 'g1';
  }

  // 展示名：种子里的 name 是原始 key（claude-fable-5.2 / qwen3.7-max / gpt-oss-120b），
  // 列表与详情统一显示成可读名。r.name 本身不动（NB.lookup 靠它建索引，arena / aa 也靠它匹配）。
  var BRAND = [
    ['deepseek', 'DeepSeek'], ['minimax', 'MiniMax'], ['claude', 'Claude'], ['gemini', 'Gemini'], ['gemma', 'Gemma'],
    ['qwen', 'Qwen'], ['kimi', 'Kimi'], ['doubao', 'Doubao'], ['ernie', 'ERNIE'], ['grok', 'Grok'], ['mimo', 'MiMo'],
    ['glm', 'GLM'], ['step', 'Step'], ['gpt', 'GPT'], ['hy', 'Hy']
  ];
  var WORD = {
    max: 'Max', pro: 'Pro', flash: 'Flash', preview: 'Preview', thinking: 'Thinking', plus: 'Plus', turbo: 'Turbo',
    lite: 'Lite', code: 'Code', sol: 'Sol', astra: 'Astra', terra: 'Terra', luna: 'Luna', opus: 'Opus', sonnet: 'Sonnet',
    haiku: 'Haiku', fable: 'Fable', seed: 'Seed', evolving: 'Evolving', oss: 'OSS', it: 'IT',
    carbon: 'Carbon', neon: 'Neon', argon: 'Argon', hydrogen: 'Hydrogen'
  };
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  // 搜索框 / 筛选钮与主榜同一套画法（app.js 的 searchBox / icoSteer 在这里本地复刻一份）
  function searchBox(id, val, ph) {
    return '<div class="sbox"><input class="search" id="' + id + '" placeholder="' + esc(ph) + '" value="' + esc(val || '') + '">' +
      (val ? '<button class="sclr" data-clr="' + id + '" aria-label="清空">×</button>' : '') + '</div>';
  }
  function icoSteer() {
    return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none"><path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10" cy="17" r="2"/></svg>';
  }
  function token(t) {
    for (var i = 0; i < BRAND.length; i++) {
      var b = BRAND[i][0];
      if (t === b) return BRAND[i][1];
      // 品牌必须是「前缀」才允许切：否则任何够长的数字 token 都会被排在前面的品牌吞掉
      // （5.2 被 hy 吞成 Hy2、3.7 被 claude 吞成 Claude7、k3.1 被 glm 吞成 GLM1）
      if (t.length > b.length && t.slice(0, b.length) === b) {
        var rest = t.slice(b.length);
        if (/^[0-9]/.test(rest)) return BRAND[i][1] + rest;   // qwen3.7 → Qwen3.7 · hy4 → Hy4
      }
    }
    if (WORD[t]) return WORD[t];
    if (/\d/.test(t)) return t.toUpperCase();                       // k3.1 → K3.1 · 27b → 27B · a4b → A4B
    return cap(t);
  }
  function displayName(name) {
    var s = String(name || '');
    if (/[A-Z]/.test(s)) return s;                                   // 已经是可读名（Qwen3.5-122B-A10B / DeepSeek-V3.2-Think）
    var ts = s.split('-'), out = [];
    for (var i = 0; i < ts.length; i++) {
      var t = ts[i];
      if (!t) continue;
      if (i === ts.length - 1 && /^\d{4,6}$/.test(t) && out.length) { out.push('(' + t + ')'); continue; }   // 结尾日期
      // 版本号里的连字符还原成小数点：2-1 → 2.1（doubao-seed-2-1-pro）
      if (/^\d$/.test(t) && out.length && /\d$/.test(out[out.length - 1]) && /^\d$/.test(ts[i + 1] || '')) {
        out[out.length - 1] += '.' + t; continue;
      }
      out.push(token(t));
    }
    return out.join(' ');
  }

  NB.registerView = function (A) {
    var page = A.page, st = A.st, toast = A.toast, openSheet = A.openSheet, closeSheet = A.closeSheet;
    var render = A.render, debounce = A.debounce, openDlg = A.openDlg, closeDlg = A.closeDlg;

    function view(topSeg) {
      var s = C.sources.cn_bench;
      var d = s && s.data;
      if (!d) {
        if (!s.refreshing && !s.error) C.refresh('cn_bench', false);
        // 加载态与生图 / 视频 / 供应商榜同一套（.sp-load 三点脉冲在 subpage-mine.css 里是全局类）
        page.innerHTML = '<div class="rk-tabs">' + (topSeg || '') + '</div>' + '<div class="empty"><div class="sp-load"><i></i><i></i><i></i></div><b>正在获取中文评测榜</b><p>首次打开会从国内镜像拉取，之后直接读本地快照。</p></div>';
        if (A.bindSeg) A.bindSeg('.seg', 'data-rm', 'rankMode');
        return;
      }
      var key = st.cnSort || 'total';
      var q = String(st.cnQ || '').toLowerCase(), org = st.cnOrg || '', dom = !!st.cnDom;
      var all = d.rows.filter(function (r) { return r[key] != null; }).map(function (r) {
        if (!/^glm[- ]5[.]4(?:$|[ (])/i.test(r.name) || /^智谱(?:AI)?$/.test(r.org)) return r;
        return Object.assign({}, r, {org:'智谱AI'});
      });
      var rows = all.filter(function (r) {
        if (org && r.org !== org) return false;
        if (dom && !CN_ORG.test(r.org || '')) return false;
        if (q && (String(r.name) + ' ' + String(r.org) + ' ' + displayName(r.name)).toLowerCase().indexOf(q) < 0) return false;
        return true;
      });
      rows.sort(function (a, b) { return (b[key] || 0) - (a[key] || 0); });
      var maxV = rows.length ? rows[0][key] : 100;
      var minV = rows.length ? Math.min.apply(null, rows.map(function (r) { return r[key] || 0; })) : 0;
      var sum = (org ? 1 : 0) + (dom ? 1 : 0) + (q ? 1 : 0);
      var unit = (SORTS.filter(function (x) { return x[0] === key; })[0] || SORTS[0])[1];

      // 头部与主榜同构：搜索框 + 筛选钮 → 榜单分段（app.js 传入）→ 一排排序胶囊 → 通栏列表
      var html = '<div class="rk-search">' + searchBox('cnQ', st.cnQ || '', '搜索模型或厂商') +
        '<button class="rk-fbtn' + (sum ? ' on' : '') + '" id="fBtn">' + icoSteer() + '筛选' + (sum ? '<i class="rk-fdot"></i>' : '') + '</button></div>' +
        '<div class="rk-tabs">' + (topSeg || '') + '</div>' +
        '<div class="chips cn-sorts">' + SORTS.map(function (x) {
          return '<button class="chip' + (x[0] === key ? ' on' : '') + '" data-cn="' + x[0] + '">' + esc(x[1]) + '</button>';
        }).join('') + '</div>';

      if (!rows.length) {
        html += '<div class="empty"><b>' + (all.length ? '没有符合的模型' : '暂无数据') + '</b>' +
          (all.length ? '<p>换个关键词，或清除筛选条件。</p>' : '') +
          (all.length ? '<div class="btns"><button class="btn sm" id="clrFil">清除筛选</button></div>' : '') + '</div>';
      } else {
        html += '<div class="list">' + rows.map(function (r, i) {
          var v = r[key] == null ? 0 : r[key];
          var w = maxV > minV ? 10 + 90 * (v - minV) / (maxV - minV) : 100;
          return '<button class="row' + (i < 3 ? ' pod pod-' + (i + 1) : '') + '" data-ci="' + i + '">' +
            '<span class="seal' + (i < 3 ? ' top' : '') + '">' + (i + 1) + '</span>' +
            '<div class="mid"><div class="nm">' + orgLogo(r.org) + '<span class="nt">' + esc(displayName(r.name)) + '</span></div>' +
            '<div class="sub">' + esc(r.org) + (CN_ORG.test(r.org || '') ? ' · 国产' : '') + (r.tag === 'new' ? ' <span class="tag zhu">新</span>' : '') + '</div>' +
            '<div class="bar-track"><div class="bar" style="width:' + w.toFixed(1) + '%"></div></div></div>' +
            '<div class="val">' + v.toFixed(1) + '<small>' + esc(unit) + '</small></div></button>';
        }).join('') + '</div>';
      }
      html += '<p class="foot">共 ' + (rows.length === all.length ? rows.length : rows.length + ' / ' + all.length) + ' 个模型 · 数据来自非线智能 ReLE 中文评测' +
        (d.meta && d.meta.updatedAt ? ' · 更新于 ' + esc(String(d.meta.updatedAt).slice(0, 10)) : '') + '</p>';
      page.innerHTML = html;

      page.querySelector('.chips').addEventListener('click', function (e) {
        var b = e.target.closest('[data-cn]'); if (!b) return;
        st.cnSort = b.getAttribute('data-cn'); render();
      });
      var qEl = page.querySelector('#cnQ');
      if (qEl) qEl.addEventListener('input', debounce(function (e) {
        st.cnQ = e.target.value; var pos = e.target.selectionStart; render();
        var q2 = page.querySelector('#cnQ'); if (q2) { q2.focus(); q2.setSelectionRange(pos, pos); }
      }, 250));
      var clrQ = page.querySelector('[data-clr="cnQ"]');
      if (clrQ) clrQ.onclick = function () { st.cnQ = ''; render(); };
      var fb = page.querySelector('#fBtn');
      if (fb && openDlg) fb.onclick = function () { filterDlg(); };
      var cf = page.querySelector('#clrFil');
      if (cf) cf.onclick = function () { st.cnQ = ''; st.cnOrg = ''; st.cnDom = false; render(); };

      // 筛选面板：厂商（带 logo 的两列格子）+ 只看国产；点一下立即生效并重画，面板不关
      function filterDlg() {
        var cnt = {}, tops = [], rest = [];
        all.forEach(function (r) { cnt[r.org] = (cnt[r.org] || 0) + 1; });
        Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a] || a.localeCompare(b); }).forEach(function (k) {
          (cnt[k] >= 4 ? tops : rest).push(k);
        });
        function cell(c) {
          return '<button class="vcell' + (c === org ? ' on' : '') + '" data-org="' + esc(c) + '">' + orgLogo(c) + '<b>' + esc(c) + '</b><em>' + cnt[c] + '</em></button>';
        }
        var h = '<h3>筛选</h3>' +
          '<p class="dgrp">范围</p><div class="dgrid">' +
          '<button class="chip' + (dom ? ' on' : '') + '" data-dom="1">只看国产模型</button>' +
          '<button class="chip' + (!org ? ' on' : '') + '" data-org="">全部厂商</button></div>' +
          (tops.length ? '<p class="dgrp">主流厂商</p><div class="vgrid">' + tops.map(cell).join('') + '</div>' : '') +
          (rest.length ? '<p class="dgrp">其他厂商（按模型数量）</p><div class="vgrid">' + rest.map(cell).join('') + '</div>' : '') +
          '<div class="dbtns"><button class="btn" id="fClr">清除筛选</button><button class="btn main" id="fCl">完成</button></div>';
        openDlg(h, function (dl) {
          function repaint() { closeDlg(); filterDlg(); }
          dl.onclick = function (e) {
            var x = e.target.closest('[data-org]');
            if (x) { st.cnOrg = x.getAttribute('data-org'); render(); repaint(); return; }
            if (e.target.closest('[data-dom]')) { st.cnDom = !st.cnDom; render(); repaint(); return; }
            if (e.target.id === 'fClr') { st.cnQ = ''; st.cnOrg = ''; st.cnDom = false; render(); repaint(); return; }
            if (e.target.id === 'fCl') closeDlg();
          };
        }, 'wide');
      }

      var lst = page.querySelector('.list');
      if (lst) lst.addEventListener('click', function (e) {
        var b = e.target.closest('[data-ci]'); if (!b) return;
        var idx = +b.getAttribute('data-ci'), r = rows[idx];
        if (!r) return;
        var dims = (d.dims || []).slice().sort(function (x, y) { return (r[y.key] || 0) - (r[x.key] || 0); });
        var dimRows = '<div class="ar-dims">' + dims.map(function (dm) {
          var v = r[dm.key];
          var tone = v == null ? 'mute' : v >= 85 ? 'zhu' : v >= 70 ? 'dian' : 'mute';
          return '<div class="ar-dim"><span>' + esc(dm.name) + '</span><b class="' + grade(v) + '">' + (v == null ? '—' : v.toFixed(1)) + '</b>' +
            '<div class="radar-track"><i class="t-' + tone + '" style="width:' + (v == null ? 0 : Math.max(0, Math.min(100, v)).toFixed(0)) + '%"></i></div></div>';
        }).join('') + '</div>';
        var below = all.filter(function (x) { return (x[key] || 0) < (r[key] || 0); }).length;
        var pr = all.length > 1 ? Math.round(below / (all.length - 1) * 100) : 0;
        openSheet('<h2 class="h2lg">' + orgLogo(r.org) + '<span>' + esc(displayName(r.name)) + '</span></h2>' +
          '<p class="mut" style="margin:-4px 0 10px;font-size:12.5px">' + esc(r.org) + (CN_ORG.test(r.org || '') ? ' · 国产' : '') +
          (r.priceYuan != null ? ' · 输出价 ' + r.priceYuan + ' 元/百万字' : '') + '</p>' +
          '<div class="ar-hero"><div class="ar-hero-l"><i class="ar-ic">' + icoSteer() + '</i><b>' + r.total.toFixed(1) + '</b><small>ReLE 总分</small></div>' +
          '<div class="ar-hero-r"><span>' + esc(unit) + ' 第 ' + (idx + 1) + ' 名</span><span>超过全榜 ' + pr + '% 模型</span>' +
          '<span>' + dims.length + ' 个分项</span></div></div>' +
          '<div class="sec ar-sec" style="padding-left:0">分项能力（百分制）</div>' + dimRows +
          '<div class="btns"><button class="btn main" id="cl">关闭</button></div>',
        function (el) {
          if (el && w.Chat) w.Chat.offerModel(el,r.name,closeSheet);
          var c = (el || document).querySelector('#cl'); if (c) c.onclick = closeSheet;
        });
      });
    }
    return view;
  };

  // 按模型名找中文评测行（Norm.modelKey 会去掉档位括号、日期、大小写与分隔符）
  var index = { src: null, map: {} };
  NB.lookup = function (name) {
    var s = C.sources.cn_bench, d = s && s.data;
    if (!d || !Array.isArray(d.rows) || !w.Norm) return null;
    if (index.src !== d) {
      index.src = d; index.map = {};
      d.rows.forEach(function (r) { var k = w.Norm.modelKey(r.name); if (k && !index.map[k]) index.map[k] = r; });
    }
    var r = index.map[w.Norm.modelKey(name)];
    return r && r.total != null ? r : null;
  };

  w.CnBench = NB;
})(window);
