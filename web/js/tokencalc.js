/* tokencalc.js — Token 与费用计算器：本地估算 token 数，按真实报价算单次 / N 次成本。ES2019。 */
(function (w) {
  'use strict';
  var C = w.Core, K = w.Calc, esc = C.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var T = {};

  /**
   * 本地 token 估算。没有内置分词表（体积过大），按字符类型加权：
   * 中日韩文字约 1 字 1 token 偏高估 15%，英文约 4 字符 1 token，数字/符号单独计。
   * 这是工程近似值，界面上必须标明「估算 ±10~15%」，不能声称精确。
   */
  T.estimate = function (text) {
    if (!text) return { tokens: 0, cjk: 0, latin: 0 };
    var cjk = (text.match(/[㐀-鿿぀-ヿ가-힯]/g) || []).length;
    var rest = text.replace(/[㐀-鿿぀-ヿ가-힯]/g, '');
    var words = (rest.match(/[A-Za-z]+/g) || []).reduce(function (n, s) { return n + Math.ceil(s.length / 4); }, 0);
    var digits = (rest.match(/\d+/g) || []).reduce(function (n, s) { return n + Math.ceil(s.length / 2); }, 0);
    var punct = (rest.match(/[^\sA-Za-z0-9]/g) || []).length;
    var tokens = Math.round(cjk * 1.15 + words + digits + punct * 0.5);
    return { tokens: tokens, cjk: cjk, latin: words + digits };
  };

  T.SAMPLES = [
    ['short', '一句话提问', '帮我用 Python 写一个读取 Excel 并画柱状图的脚本，要求处理空值和日期列。'],
    ['code', '读一段代码', 'function debounce(fn, ms) {\n  var t = null;\n  return function () {\n    var self = this, args = arguments;\n    clearTimeout(t);\n    t = setTimeout(function () { fn.apply(self, args); }, ms);\n  };\n}\n\n// 用法：输入框防抖\nvar onInput = debounce(function (e) { console.log(e.target.value); }, 300);'],
    ['doc', '一篇长文', '这是一段用于测试的长文本。'.repeat(60)],
    ['article', '一篇中文文章（约 1000 字）', ('人工智能正在改变我们处理信息的方式。大模型的上下文窗口越来越长，价格却在持续下降。' +
      '对于普通用户来说，最关心的问题往往是：同样的任务，用哪个模型最省钱，效果又够用。').repeat(12)]
  ];

  T.registerView = function (A) {
    var page = A.page, st = A.st, toast = A.toast, openSheet = A.openSheet, closeSheet = A.closeSheet;
    var render = A.render, debounce = A.debounce, setCalcMode = A.setCalcMode, openDlg = A.openDlg, closeDlg = A.closeDlg;
    var CACHE_CHIPS = [0, 25, 50, 75, 90];

    function logo(name) {
      var f = w.LOGOS && w.LOGOS[name];
      if (!f) return '<i class="lg ph">' + esc((name || '?').slice(0, 1)) + '</i>';
      return '<i class="lg"><img src="assets/logos/' + f + '" alt="" loading="lazy"></i>';
    }
    function seal(n) { return '<span class="seal' + (n <= 3 ? ' top' : '') + '">' + n + '</span>'; }
    function icoSteer() {
      return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none"><path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10" cy="17" r="2"/></svg>';
    }
    function searchBox(id, val, ph) {
      return '<div class="sbox"><input class="search" id="' + id + '" placeholder="' + esc(ph) + '" value="' + esc(val || '') + '">' +
        (val ? '<button class="sclr" data-clr="' + id + '" aria-label="清空">×</button>' : '') + '</div>';
    }

    /**
     * 所有「有价格可算」的模型：自选排最前，其余按单价从低到高。
     */
    var listCache = { aaVer: -1, prVer: -1, blend: -1, list: [] };
    function priceList() {
      var sa = C.sources.aa, sp = C.sources.prices;
      if (!sa || !sa.data || !sa.data.models) return [];
      var av = sa.version, pv = sp ? sp.version : -1, bl = C.settings.blend;
      if (listCache.aaVer === av && listCache.prVer === pv && listCache.blend === bl) return listCache.list;
      var favs = (C.settings && C.settings.favorites) || [];
      var favSet = {};
      favs.forEach(function (f) { favSet[String(f).toLowerCase()] = 1; });
      var best = {}, order = [];
      sa.data.models.forEach(function (m) {
        var price = K.priceOf(m, sp ? sp.data : null);
        if (!price) return;
        var k = m.releaseName || m.name;
        if (!best[k]) { best[k] = { m: m, price: price }; order.push(k); }
        else if ((m.intelligenceIndex || 0) > (best[k].m.intelligenceIndex || 0)) best[k] = { m: m, price: price };
      });
      var out = order.map(function (k) {
        var r = best[k], nm = r.m.releaseName || r.m.name;
        var b = K.monthlyCost(r.price, 1, 0, 0, 0);
        return {
          id: 'aa|' + k, name: nm, creator: r.m.creatorName || '其他',
          fav: !!favSet[String(nm).toLowerCase()], price: r.price, m: r.m,
          b: b ? (b.i * bl + b.o) / (bl + 1) : 0
        };
      });
      out.sort(function (x, y) {
        return (y.fav - x.fav) || (x.b - y.b) || String(x.creator).localeCompare(String(y.creator));
      });
      listCache.aaVer = av; listCache.prVer = pv; listCache.blend = bl; listCache.list = out;
      return out;
    }

    function view(ctx) {
      if (!st.tc) st.tc = { text: '', inM: 1, outM: 0.3, reqs: 1000, modelId: '', cache: 0, q: '' };
      var tc = st.tc;
      if (tc.cache == null) tc.cache = 0;
      var hdr = typeof ctx === 'string' ? function (s, ex) { return ctx + '<div class="tools">' + s + '</div>' + (ex || ''); } : ctx.header;
      var opts = priceList();

      var html = hdr(
        searchBox('tcFilterQ', tc.q || '', '搜索计价模型或厂商') + '<button class="rk-fbtn on" id="fBtn">' + icoSteer() + '参数<i class="rk-fdot"></i></button>',
        '<div class="chips" id="tcBar">' +
          '<button class="chip" data-cm="plan">按用量算</button>' +
          '<button class="chip on" data-cm="token">按文本算</button>' +
          '<button class="chip on" id="tcParamChip">' + tc.reqs.toLocaleString() + ' 次 · 缓存 ' + Math.round(tc.cache) + '%</button>' +
        '</div>' +
        '<div id="tcHint"></div>'
      ) +
        '<div class="tc-strip">' +
          '<textarea class="tc-box" id="tcText" rows="3" placeholder="把要发给模型的文本粘进来…（仅本机估算，不上传）">' + esc(tc.text) + '</textarea>' +
          '<div class="tc-samples">' + T.SAMPLES.map(function (s) {
            return '<button class="chip" data-tc="' + s[0] + '">' + esc(s[1]) + '</button>';
          }).join('') + '</div>' +
        '</div>' +
        '<div id="tcRes"></div>';
      page.innerHTML = html;
      if ($('#tcBar')) $('#tcBar').addEventListener('click', function (e) {
        var cm = e.target.closest('[data-cm]');
        if (cm && cm.getAttribute('data-cm') === 'plan') { st.rankMode = 'price'; st.priceMode = 'calc'; if (setCalcMode) setCalcMode('plan'); render(); return; }
        if (e.target.id === 'tcParamChip') tcParamsDlg();
      });

      var hintBox = $('#tcHint'), resBox = $('#tcRes');

      function paintRes() {
        var est = T.estimate(tc.text);
        var inTok = est.tokens || 0, ratio = tc.outM / Math.max(0.01, tc.inM);
        var outTok = Math.round(inTok * ratio);
        var n = Math.max(0, tc.reqs || 0);
        if (hintBox) {
          hintBox.innerHTML = '<div class="hint"><span>' + (inTok ? '估 ' + inTok.toLocaleString() + ' token（±10~15% · 中 ' + est.cjk + ' 字）' : '粘文本后实时按全部模型计价') +
            '</span><span>' + n.toLocaleString() + ' 次 · 缓存 ' + Math.round(tc.cache) + '%</span></div>';
        }
        var kw = String(tc.q || '').toLowerCase();
        var filtered = opts.filter(function (o) {
          return !kw || (o.name + ' ' + o.creator).toLowerCase().indexOf(kw) >= 0;
        });
        if (!filtered.length) {
          resBox.innerHTML = '<div class="empty"><b>没有可用报价</b><p>试试清除搜索关键词。</p></div>';
          return;
        }
        var rows = filtered.map(function (o) {
          var one = K.monthlyCost(o.price, inTok / 1e6, outTok / 1e6, tc.cache / 100, 0);
          var totalN = one ? one.total * n : 0;
          return { o: o, one: one, totalN: totalN };
        }).sort(function (a, b) {
          if (inTok > 0) return a.totalN - b.totalN;
          return (a.o.b - b.o.b);
        });
        var shown = rows.slice(0, 60);
        var minT = shown[0] && shown[0].totalN > 0 ? shown[0].totalN : (shown[0] ? shown[0].o.b : 1);
        resBox.innerHTML = '<div class="list">' + shown.map(function (r, i) {
          var o = r.o, pr = o.price;
          var pct = inTok > 0
            ? (r.totalN > 0 ? Math.max(6, 100 * minT / r.totalN) : 100)
            : (o.b > 0 ? Math.max(6, 100 * minT / o.b) : 100);
          var sub = (pr.source === 'platform' ? esc(pr.platform) : '官方标价') +
            (inTok > 0 && r.one ? ' · 单次 ' + K.money(r.one.total) + (r.one.noCachePrice ? ' · 无缓存价' : '') : ' · 入 ' + C.money(pr.i) + ' / 出 ' + C.money(pr.o));
          return '<button class="row calc-row' + (i < 3 ? ' pod pod-' + (i + 1) : '') + '" data-tci="' + i + '">' + seal(i + 1) +
            '<div class="mid"><div class="nm">' + logo(o.creator) + '<span class="nt">' + esc(o.name) + (o.fav ? ' ★' : '') + '</span></div>' +
            '<div class="sub">' + sub + '</div>' +
            '<div class="bar-track"><div class="bar" style="width:' + pct.toFixed(1) + '%"></div></div></div>' +
            '<div class="val">' + (inTok > 0 ? K.money(r.totalN) : C.money(o.b)) + '<small>' + (inTok > 0 ? n.toLocaleString() + ' 次' : '混合价') + '</small></div></button>';
        }).join('') + '</div>' +
          '<p class="foot">估算 ±10~15% 仅作量级参考 · <button class="linkbtn" id="tcToPlan">切到按月用量算 ›</button></p>';
        if ($('#tcToPlan')) $('#tcToPlan').onclick = function () { st.rankMode = 'price'; st.priceMode = 'calc'; if (setCalcMode) setCalcMode('plan'); render(); };
        resBox.onclick = function (e) {
          var b = e.target.closest('[data-tci]'); if (!b) return;
          var idx = +b.getAttribute('data-tci'), item = shown[idx];
          if (!item) return;
          var o = item.o, one = item.one;
          // 名次 / 比最贵便宜多少：与中文榜、设计场景榜的详情页同一套「左大数字 + 右三行」头部
          var pr = shown.length > 1 ? Math.round(shown.filter(function (x) { return (x.totalN || x.o.b) > (item.totalN || o.b); }).length / (shown.length - 1) * 100) : 0;
          var src = o.price.source === 'platform' ? esc(o.price.platform) + ' 报价' : '官方标价';
          openSheet('<h2 class="h2lg">' + logo(o.creator) + '<span>' + esc(o.name) + '</span></h2>' +
            '<p class="mut" style="margin:-4px 0 10px;font-size:12.5px">' + esc(o.creator) + ' · ' + src + '</p>' +
            '<div class="ar-hero"><div class="ar-hero-l"><b>' + (inTok > 0 ? K.money(item.totalN) : C.money(o.b)) + '</b><small>' + (inTok > 0 ? n.toLocaleString() + ' 次' : '混合价') + '</small></div>' +
            '<div class="ar-hero-r"><span>第 ' + (idx + 1) + ' 名 · 共 ' + shown.length + ' 个</span><span>比最贵便宜 ' + pr + '%</span>' +
            '<span>' + (inTok > 0 ? '1 次 ' + (one ? K.money(one.total) : '—') : '入 ' + C.money(o.price.i) + ' / 出 ' + C.money(o.price.o)) + '</span></div></div>' +
            '<div class="sec ar-sec" style="padding-left:0">计价明细</div>' +
            '<div class="kv"><span>文本估算输入</span><span>' + inTok.toLocaleString() + ' token</span></div>' +
            '<div class="kv"><span>推算输出（' + ratio.toFixed(1) + 'x）</span><span>' + outTok.toLocaleString() + ' token</span></div>' +
            '<div class="kv"><span>1 次调用</span><span>' + (one ? K.money(one.total) : '—') + '</span></div>' +
            '<div class="kv"><span>' + n.toLocaleString() + ' 次调用</span><span>' + (one ? K.money(item.totalN) : '—') + '</span></div>' +
            (one && one.cacheSaved > 0 ? '<div class="kv"><span>缓存省下</span><span>' + K.money(one.cacheSaved) + ' / 次</span></div>' : '') +
            '<div class="btns"><button class="btn main" id="cl">关闭</button></div>',
          function (el) { var c = (el || document).querySelector('#cl'); if (c) c.onclick = closeSheet; });
        };
      }
      paintRes();

      function tcParamsDlg() {
        // app.js 注册本视图时只传了 openSheet / closeSheet，没传 openDlg / closeDlg：
        // 以前这里直接 return，「参数」按钮点了没反应。优先用居中对话框，没传就退回底部 sheet。
        var opener = openDlg || openSheet, closer = openDlg ? closeDlg : closeSheet;
        if (!opener) return;
        var htmlDlg = '<div class="tc-params">' + (openDlg ? '<h3>' : '<h2>') + '文本算费用参数' + (openDlg ? '</h3>' : '</h2>') +
          '<p class="dsub">按粘贴的文本估算 token，再乘真实报价；估算误差 ±10~15%，仅作量级参考。</p>' +
          '<p class="dgrp">估算模式</p><div class="dgrid">' +
          '<button class="chip" data-cm="plan">按月用量算</button>' +
          '<button class="chip on" data-cm="token">按文本算</button></div>' +
          '<div class="kv"><span>输入 : 输出 比例</span><span><input id="tcIn" type="number" step="0.1" class="inline-num sm" value="' + tc.inM + '"> : <input id="tcOut" type="number" step="0.1" class="inline-num sm" value="' + tc.outM + '"></span></div>' +
          '<div class="kv"><span>预计调用次数（次/月）</span><span><input id="tcReqs" type="number" step="100" class="inline-num" value="' + tc.reqs + '"></span></div>' +
          '<p class="dgrp">缓存命中率</p><div class="dgrid" id="tcCc">' + CACHE_CHIPS.map(function (v) {
            return '<button class="chip' + (Math.round(tc.cache) === v ? ' on' : '') + '" data-ch="' + v + '">' + v + '%</button>';
          }).join('') + '</div>' +
          '<div class="dbtns"><button class="btn main" id="fCl">完成</button></div></div>';
        opener(htmlDlg, function (d) {
          if (!d) d = document;
          d.onclick = function (e) {
            var cm = e.target.closest('[data-cm]');
            if (cm && cm.getAttribute('data-cm') === 'plan') {
              closer(); st.rankMode = 'price'; st.priceMode = 'calc'; if (setCalcMode) setCalcMode('plan'); render(); return;
            }
            var ch = e.target.closest('[data-ch]');
            if (ch) {
              tc.cache = +ch.getAttribute('data-ch');
              Array.prototype.forEach.call(d.querySelectorAll('#tcCc .chip'), function (x) { x.classList.toggle('on', +x.getAttribute('data-ch') === Math.round(tc.cache)); });
              paintRes(); return;
            }
            if (e.target.id === 'fCl') closer();
          };
          ['tcIn', 'tcOut', 'tcReqs'].forEach(function (id) {
            var el = $('#' + id, d); if (!el) return;
            el.oninput = debounce(function () {
              var a = parseFloat(($('#tcIn', d) || {}).value), b = parseFloat(($('#tcOut', d) || {}).value), c = parseFloat(($('#tcReqs', d) || {}).value);
              if (isFinite(a) && a > 0) tc.inM = a;
              if (isFinite(b) && b >= 0) tc.outM = b;
              if (isFinite(c) && c >= 0) tc.reqs = c;
              paintRes();
            }, 220);
          });
        }, 'wide');
      }

      if ($('#fBtn')) $('#fBtn').onclick = tcParamsDlg;
      if ($('#tcFilterQ')) $('#tcFilterQ').addEventListener('input', debounce(function (e) { tc.q = e.target.value; paintRes(); }, 200));
      var clrTcQ = page.querySelector('[data-clr="tcFilterQ"]');
      if (clrTcQ) clrTcQ.onclick = function () { tc.q = ''; render(); };
      var smp = page.querySelector('.tc-samples');
      if (smp) smp.addEventListener('click', function (e) {
        var b = e.target.closest('[data-tc]'); if (!b) return;
        var s = T.SAMPLES.filter(function (x) { return x[0] === b.getAttribute('data-tc'); })[0];
        if (s) { tc.text = s[2]; var ta = $('#tcText'); if (ta) ta.value = tc.text; paintRes(); }
      });
      $('#tcText').addEventListener('input', debounce(function (e) {
        tc.text = e.target.value; paintRes();
      }, 260));
    }
    return view;
  };

  w.TokenCalc = T;
})(window);
