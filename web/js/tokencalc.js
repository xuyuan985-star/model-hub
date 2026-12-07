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
    var render = A.render, debounce = A.debounce, setCalcMode = A.setCalcMode;
    var CACHE_CHIPS = [0, 25, 50, 75, 90];

    /**
     * 所有「有价格可算」的模型：自选排最前，其余按厂商分组。
     * 价格优先取平台真实报价（K.priceOf），没有再退回官方标价。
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
          fav: !!favSet[String(nm).toLowerCase()], price: r.price,
          b: b ? (b.i * bl + b.o) / (bl + 1) : 0
        };
      });
      out.sort(function (x, y) {
        return (y.fav - x.fav) || (x.b - y.b) || String(x.creator).localeCompare(String(y.creator));
      });
      listCache.aaVer = av; listCache.prVer = pv; listCache.blend = bl; listCache.list = out;
      return out;
    }

    function pickSheet(opts, cur, onPick) {
      openSheet('<h2>按哪个模型计价</h2>' +
        '<div class="tools"><div class="sbox"><input class="search" id="tcQ" placeholder="搜模型或厂商"></div></div>' +
        '<div class="hint"><span id="tcCnt"></span><span>自选模型排最前</span></div>' +
        '<div class="list boxed" id="tcList" style="margin:0;max-height:52vh;overflow:auto"></div>' +
        '<div class="btns"><button class="btn" id="cl">关闭</button></div>', function () {
        $('#cl').onclick = closeSheet;
        var box = $('#tcList'), q = $('#tcQ');
        function paint() {
          var kw = (q.value || '').toLowerCase(), rows = opts.filter(function (o) {
            return !kw || (o.name + ' ' + o.creator).toLowerCase().indexOf(kw) >= 0;
          });
          $('#tcCnt').textContent = rows.length + ' 款有报价';
          box.innerHTML = rows.length ? rows.map(function (o, i) {
            return '<button class="row' + (o.id === cur ? ' on' : '') + '" data-mid="' + i + '"><div class="mid">' +
              '<div class="nm"><span class="nt">' + esc(o.name) + (o.fav ? ' <span class="tag zhu">自选</span>' : '') + '</span></div>' +
              '<div class="sub">' + esc(o.creator) + ' · ' + (o.price.source === 'platform' ? esc(o.price.platform) : '官方标价') + '</div></div>' +
              '<div class="pn">' + C.money(o.price.i) + '<small>输入</small></div>' +
              '<div class="pn">' + C.money(o.price.o) + '<small>输出</small></div></button>';
          }).join('') : '<div class="empty"><b>没找到这个模型</b></div>';
          box.onclick = function (e) {
            var b = e.target.closest('[data-mid]'); if (!b) return;
            var o = rows[+b.getAttribute('data-mid')];
            if (o) { closeSheet(); onPick(o); }
          };
        }
        q.addEventListener('input', paint);
        paint();
      });
    }

    function view(topSeg) {
      if (!st.tc) st.tc = { text: '', inM: 1, outM: 0.3, reqs: 1000, modelId: '', cache: 0 };
      var tc = st.tc;
      if (tc.cache == null) tc.cache = 0;
      var opts = priceList();
      if (opts.length && !opts.some(function (o) { return o.id === tc.modelId; })) tc.modelId = opts[0].id;
      var pick = opts.filter(function (o) { return o.id === tc.modelId; })[0] || null;

      var html = (topSeg || '') +
        '<div class="chips">' + [['plan', '按用量算'], ['token', '按文本算']].map(function (x) {
          return '<button class="chip' + (x[0] === 'token' ? ' on' : '') + '" data-cm="' + x[0] + '">' + x[1] + '</button>';
        }).join('') + '</div>' +
        '<div class="calc-lead">粘一段文本，先估 token 数，再按真实报价算 1 次和 N 次调用要花多少钱。</div>' +
        '<div class="card">' +
        '<div class="chips" style="padding:0 0 8px">' + T.SAMPLES.map(function (s) {
          return '<button class="chip" data-tc="' + s[0] + '">' + esc(s[1]) + '</button>';
        }).join('') + '</div>' +
        '<textarea class="tc-box" id="tcText" placeholder="把要发给模型的文本粘进来…（不会上传，只在本机计算）">' + esc(tc.text) + '</textarea>' +
        '<div id="tcEst"></div>' +
        '</div>' +
        '<div class="card">' +
        '<div class="kv"><span>计价模型</span><button class="sel" id="tcPick">' + (pick ? esc(pick.name) : '暂无可用报价') + '</button></div>' +
        '<div class="kv"><span>输入 : 输出 比例</span><span><input id="tcIn" type="number" step="0.1" class="inline-num sm" value="' + tc.inM + '"> : <input id="tcOut" type="number" step="0.1" class="inline-num sm" value="' + tc.outM + '"></span></div>' +
        '<div class="kv"><span>预计调用次数（次/月）</span><input id="tcReqs" type="number" step="100" class="inline-num" value="' + tc.reqs + '"></div>' +
        '<div class="kv"><span>缓存命中率</span><span class="cache-chips" id="tcCc">' + CACHE_CHIPS.map(function (v) {
          return '<button class="chip' + (Math.round(tc.cache) === v ? ' on' : '') + '" data-ch="' + v + '">' + v + '%</button>';
        }).join('') + '</span></div>' +
        '</div>' +
        '<div id="tcRes"></div>';
      page.innerHTML = html;

      var estBox = $('#tcEst'), resBox = $('#tcRes');

      // 下面两块只重绘自己：改输入时文本框不跳、光标不丢
      function paintEst() {
        var est = T.estimate(tc.text);
        estBox.innerHTML =
          '<div class="kv"><span>估算 token 数</span><span class="big" style="font-size:20px">' + (est.tokens ? est.tokens.toLocaleString() : '—') + '</span></div>' +
          '<div class="kv"><span>其中中文字符</span><span>' + est.cjk + ' 字 · 英文数字约 ' + est.latin + ' token</span></div>' +
          '<p class="tc-warn">估算值，与真实分词器有 ±10~15% 偏差。金额按这个估值推算，只适合比较量级，不适合对账。</p>';
      }

      function paintRes() {
        if (!pick) { resBox.innerHTML = '<div class="empty"><b>没有可用报价</b><p>榜单数据里还没有带价格的模型。</p></div>'; return; }
        var est = T.estimate(tc.text);
        var inTok = est.tokens, ratio = tc.outM / Math.max(0.01, tc.inM);
        var outTok = Math.round(inTok * ratio);
        var pr = pick.price;
        var one = K.monthlyCost(pr, inTok / 1e6, outTok / 1e6, tc.cache / 100, 0);
        var n = Math.max(0, tc.reqs || 0);
        var month = one ? one.total * n : 0;
        var src = pr.source === 'platform' ? esc(pr.platform) + ' 报价' : '官方标价';
        var rows = '';
        if (one) {
          rows += '<div class="kv"><span>输入（未命中缓存）</span><span>' + K.money(one.inputCost) + ' × ' + Math.round(one.missM * 1e6).toLocaleString() + ' token</span></div>';
          rows += '<div class="kv"><span>缓存读取</span><span>' + (one.noCachePrice ? '无缓存读价，按未缓存计' : Math.round(one.hitM * 1e6) > 0 ? K.money(one.cacheReadCost) + ' × ' + Math.round(one.hitM * 1e6).toLocaleString() + ' token' : '未启用缓存') + '</span></div>';
          rows += '<div class="kv"><span>输出</span><span>' + K.money(one.outputCost) + ' × ' + outTok.toLocaleString() + ' token</span></div>';
          if (one.cacheSaved > 0) rows += '<div class="kv"><span>缓存省下</span><span>' + K.money(one.cacheSaved) + ' / 次</span></div>';
        }
        resBox.innerHTML = '<div class="card"><div class="sec" style="padding:0 0 6px">费用（' + src + '）</div>' +
          '<div class="kv"><span>1 次调用</span><span class="big" style="font-size:22px;color:var(--zhu)">' + (one && one.total ? K.money(one.total) : '—') + '</span></div>' +
          '<div class="kv"><span>' + n.toLocaleString() + ' 次调用</span><span class="big" style="font-size:22px">' + (month ? K.money(month) : '—') + '</span></div>' +
          rows +
          '<p class="foot" style="margin:8px 0 0">输入 ' + inTok.toLocaleString() + ' token（估）· 输出按输入的 ' + ratio.toFixed(1) + ' 倍推算（约 ' + outTok.toLocaleString() + ' token）。金额 = 输入 × 输入价 + 输出 × 输出价，' + (tc.cache > 0 ? '命中缓存的部分按缓存读价计。' : '未计缓存。') + '实际以各家计费为准。</p></div>';
      }
      paintEst(); paintRes();

      var tabRow = page.querySelector('.chips');
      if (tabRow) tabRow.addEventListener('click', function (e) {
        var cm = e.target.closest('[data-cm]');
        if (cm && cm.getAttribute('data-cm') === 'plan') { st.rankMode = 'price'; st.priceMode = 'calc'; if (setCalcMode) setCalcMode('plan'); render(); return; }
        var b = e.target.closest('[data-tc]'); if (!b) return;
        var s = T.SAMPLES.filter(function (x) { return x[0] === b.getAttribute('data-tc'); })[0];
        if (s) { tc.text = s[2]; var ta = $('#tcText'); if (ta) ta.value = tc.text; paintEst(); paintRes(); }
      });
      $('#tcText').addEventListener('input', debounce(function (e) {
        tc.text = e.target.value; paintEst(); paintRes();
      }, 300));
      $('#tcPick').onclick = function () {
        if (!opts.length) return;
        pickSheet(opts, tc.modelId, function (o) {
          tc.modelId = o.id; pick = o;
          var b = $('#tcPick'); if (b) b.textContent = o.name;
          paintRes();
        });
      };
      var cc = $('#tcCc');
      if (cc) cc.addEventListener('click', function (e) {
        var b = e.target.closest('[data-ch]'); if (!b) return;
        tc.cache = +b.getAttribute('data-ch');
        Array.prototype.forEach.call(cc.querySelectorAll('.chip'), function (x) { x.classList.toggle('on', +x.getAttribute('data-ch') === Math.round(tc.cache)); });
        paintRes();
      });
      ['tcIn', 'tcOut', 'tcReqs'].forEach(function (id) {
        var el = $('#' + id); if (!el) return;
        el.oninput = debounce(function () {
          var a = parseFloat($('#tcIn').value), b = parseFloat($('#tcOut').value), c = parseFloat($('#tcReqs').value);
          if (isFinite(a) && a > 0) tc.inM = a;
          if (isFinite(b) && b >= 0) tc.outM = b;
          if (isFinite(c) && c >= 0) tc.reqs = c;
          paintRes();
        }, 300);
      });
    }
    return view;
  };

  w.TokenCalc = T;
})(window);
