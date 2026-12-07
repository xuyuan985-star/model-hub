/* calc.js — 同模型跨平台比价 & 按用量算月费用（纯本地计算，零网络开销）。ES2019。 */
(function (w) {
  'use strict';
  var C = w.Core, N = w.Norm;
  var K = {};

  function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }

  /**
   * 跨平台同模型比价：把 models.dev 里 300+ 平台的同款模型聚合到一起。
   * 口径统一为「混合价」blended = (i*ratio + o) / (ratio + 1)，不再拿输入价当排序/省钱依据。
   * 返回 [{ key, name, offers:[{pid,pname,i,o,cr,cw,ctx,id,rd,ow,b,pin}], best, minB, maxB, savePct, pinCount }]
   *   best     混合价最低的那家（只算按量付费的；全免费时退而取第一家）
   *   minB/maxB  混合价的最小 / 最大值（只算按量付费的）
   *   savePct  相对最贵一家能省掉的百分比（混合价口径）
   */
  K.buildCompareIndex = function (pricesData, pinned) {
    if (!pricesData || !pricesData.providers) return [];
    var groups = {}, pinSet = {}, ratio = C.settings.blend || 3;
    (pinned || []).forEach(function (id) { pinSet[id] = 1; });
    Object.keys(pricesData.providers).forEach(function (pid) {
      var p = pricesData.providers[pid];
      (p.models || []).forEach(function (m) {
        if (typeof m.i !== 'number') return;
        var k = N.modelKey(m.id) || N.modelKey(m.n);
        if (!k || k.length < 3) return;
        var g = groups[k];
        if (!g) { g = groups[k] = { key: k, name: m.n || m.id, offers: [], seenPid: {} }; }
        if (g.seenPid[pid]) return; // 同一平台只取第一条
        g.seenPid[pid] = 1;
        if (m.n && m.n.length < g.name.length && m.n.length >= 4) g.name = m.n;
        g.offers.push({
          pid: pid, pname: p.name || pid, pin: !!pinSet[pid],
          id: m.id, i: m.i, o: m.o, cr: m.cr, cw: m.cw, ctx: m.ctx, rd: m.rd, ow: m.ow,
          b: N.blended(m.i, typeof m.o === 'number' ? m.o : 0, ratio)
        });
      });
    });
    var list = [];
    Object.keys(groups).forEach(function (k) {
      var g = groups[k];
      if (g.offers.length < 2) return; // 至少 2 家平台有卖才值得比价
      g.offers.sort(function (a, b) {
        var ba = a.b == null ? Infinity : a.b, bb = b.b == null ? Infinity : b.b;
        return ba - bb || (b.pin - a.pin);
      });
      // 只在「按量付费」的报价里评选：i=0 且 o=0 的是订阅套餐 / 免费额度，不按 token 计费
      var paid = g.offers.filter(function (x) { return x.b > 0; });
      var pool = paid.length ? paid : g.offers;
      g.best = pool[0];
      g.minB = paid.length ? paid[0].b : 0;
      g.maxB = paid.length ? paid[paid.length - 1].b : 0;
      g.pinCount = g.offers.filter(function (x) { return x.pin; }).length;
      g.savePct = (paid.length > 1 && g.maxB > 0 && g.minB < g.maxB) ? Math.round((1 - g.minB / g.maxB) * 100) : 0;
      delete g.seenPid;
      list.push(g);
    });
    list.sort(function (a, b) { return (b.pinCount - a.pinCount) || (b.offers.length - a.offers.length); });
    return list;
  };

  /**
   * 平台真实报价索引：modelKey -> 该模型在所有平台里混合价最低的一条报价。
   * 只收「输入价 + 输出价都有数字」的条目（缺一就没法算账）。
   */
  var piCache = { ver: -1, idx: null };
  K.platformIndex = function (pricesData) {
    if (!pricesData || !pricesData.providers) return {};
    var s = C.sources.prices, ver = s ? s.version : -1;
    if (piCache.ver === ver && piCache.idx) return piCache.idx;
    var idx = {}, ratio = C.settings.blend || 3;
    Object.keys(pricesData.providers).forEach(function (pid) {
      var pv = pricesData.providers[pid];
      (pv.models || []).forEach(function (m) {
        if (typeof m.i !== 'number' || typeof m.o !== 'number') return;
        if (!(m.i > 0) && !(m.o > 0)) return; // 0 元的是订阅套餐 / 免费额度，不按 token 计费，不能拿来算账
        var k = N.modelKey(m.id) || N.modelKey(m.n);
        if (!k || k.length < 3) return;
        var b = N.blended(m.i, m.o, ratio);
        var cur = idx[k];
        if (!cur || b < cur.b || (b === cur.b && typeof m.cr === 'number' && typeof cur.cr !== 'number')) {
          idx[k] = {
            b: b, pid: pid, pname: pv.name || pid, id: m.id,
            i: m.i, o: m.o, cr: num(m.cr), cw: num(m.cw), ctx: m.ctx, rd: m.rd
          };
        }
      });
    });
    piCache.ver = ver; piCache.idx = idx;
    return idx;
  };

  /**
   * 取一个 AA 模型的计价口径：优先平台真实报价（标注平台名），没有再退回 AA 的官方标价。
   * 返回 { i, o, cr, cw, source:'platform'|'list', platform, pid } 或 null（两种都没有价格）。
   */
  K.priceOf = function (m, pricesData) {
    if (!m) return null;
    var idx = K.platformIndex(pricesData), ks = N.aaKeys(m), hit = null;
    for (var j = 0; j < ks.length; j++) {
      var c = idx[ks[j]];
      if (c && (!hit || c.b < hit.b)) hit = c;
    }
    if (hit) return { i: hit.i, o: hit.o, cr: hit.cr, cw: hit.cw, source: 'platform', platform: hit.pname, pid: hit.pid };
    if (typeof m.priceInputPer1M === 'number' && typeof m.priceOutputPer1M === 'number' && (m.priceInputPer1M > 0 || m.priceOutputPer1M > 0)) {
      return {
        i: m.priceInputPer1M, o: m.priceOutputPer1M,
        cr: num(m.priceCacheReadPer1M), cw: num(m.priceCacheWritePer1M),
        source: 'list', platform: null, pid: null
      };
    }
    return null;
  };

  /**
   * 场景预设：不同用途下每月典型输入/输出百万 tokens 和缓存命中率。
   */
  K.SCENES = [
    { id: 'code', name: '写代码 / Agent', inM: 30, outM: 3, cache: 65, desc: '上下文长、重复读代码多，缓存省钱明显' },
    { id: 'chat', name: '日常问答聊天', inM: 5, outM: 3, cache: 10, desc: '单轮较短，输入和输出比例接近' },
    { id: 'doc', name: '长文总结 / 研报', inM: 25, outM: 1.5, cache: 25, desc: '单次喂大量文档，输出少' },
    { id: 'batch', name: '批量翻译 / 清洗', inM: 60, outM: 20, cache: 5, desc: '海量吞吐，追求极致低价' }
  ];

  /**
   * 按用量算月费用（美元）。p 为 K.priceOf() 的结果；inM / outM 为每月输入 / 输出百万 tokens。
   * 输入分三段计价：命中缓存读 → cr；写入缓存 → cw；未命中 → i。输出按 o。
   *   月费用 = inM*(1-cr-wr)*i + inM*cr*cr价 + inM*wr*cw价 + outM*o
   * 厂商没公布缓存读价时**不猜**（旧版会凭空造 输入价×0.25），强制按未缓存计价并在结果里写明。
   * wr（缓存写入占比）默认 0：各家对「写入加价」规则不一，不填就不计，不编造。
   * 返回 { inputCost, cacheReadCost, cacheWriteCost, outputCost, total, noCacheTotal, cacheSaved,
   *        source, platform, noCachePrice, noWritePrice, crUsed, wrUsed, missM, hitM, writeM, inM, outM }
   */
  K.monthlyCost = function (p, inM, outM, cacheRate, writeShare) {
    if (!p || typeof p.i !== 'number' || typeof p.o !== 'number') return null;
    inM = Math.max(0, +inM || 0); outM = Math.max(0, +outM || 0);
    var cr = Math.max(0, Math.min(0.95, +cacheRate || 0));
    var wr = Math.max(0, Math.min(1, +writeShare || 0));
    var hasRead = typeof p.cr === 'number', hasWrite = typeof p.cw === 'number';
    var noCachePrice = cr > 0 && !hasRead, noWritePrice = wr > 0 && !hasWrite;
    if (noCachePrice) { cr = 0; wr = 0; }        // 没有缓存读价就不猜，整段按未缓存计
    else if (noWritePrice) { wr = 0; }           // 没有缓存写价同理
    if (cr + wr > 1) wr = Math.max(0, 1 - cr);
    var hitM = inM * cr, writeM = inM * wr, missM = inM - hitM - writeM;
    var inputCost = missM * p.i;
    var cacheReadCost = hasRead ? hitM * p.cr : 0;
    var cacheWriteCost = hasWrite ? writeM * p.cw : 0;
    var outputCost = outM * p.o;
    var total = inputCost + cacheReadCost + cacheWriteCost + outputCost;
    var noCacheTotal = inM * p.i + outM * p.o;
    return {
      inputCost: inputCost, cacheReadCost: cacheReadCost, cacheWriteCost: cacheWriteCost, outputCost: outputCost,
      total: total, noCacheTotal: noCacheTotal, cacheSaved: noCacheTotal - total,
      source: p.source || 'list', platform: p.platform || null,
      noCachePrice: noCachePrice, noWritePrice: noWritePrice,
      crUsed: cr, wrUsed: wr, missM: missM, hitM: hitM, writeM: writeM, inM: inM, outM: outM,
      i: p.i, o: p.o, cr: p.cr, cw: p.cw
    };
  };

  /**
   * 按用量列出每个模型一个月要花多少钱，按月费用从低到高排。
   * opts: { inM, outM, cache(0~1), write(0~1), budgetUsd }
   * 返回 [{ m, price, c, ii, over }]，over 为超出预算的美元数（<=0 表示在预算内）。
   */
  K.costTable = function (aaData, pricesData, opts) {
    if (!aaData || !aaData.models) return [];
    opts = opts || {};
    var inM = Math.max(0, +opts.inM || 0), outM = Math.max(0, +opts.outM || 0);
    var cache = Math.max(0, Math.min(0.95, +opts.cache || 0)), write = Math.max(0, Math.min(1, +opts.write || 0));
    var budget = Math.max(0, +opts.budgetUsd || 0);
    // 每个系列只留智能指数最高的那个档位，避免同一模型刷屏
    var best = {};
    aaData.models.forEach(function (m) {
      if (m.intelligenceIndex == null) return;
      var k = m.releaseName || m.name;
      if (!best[k] || m.intelligenceIndex > best[k].intelligenceIndex) best[k] = m;
    });
    var rows = [];
    Object.keys(best).forEach(function (k) {
      var m = best[k];
      var price = K.priceOf(m, pricesData);
      if (!price) return;
      var c = K.monthlyCost(price, inM, outM, cache, write);
      if (!c) return;
      rows.push({ m: m, price: price, c: c, ii: m.intelligenceIndex, over: c.total - budget });
    });
    rows.sort(function (a, b) { return a.c.total - b.c.total || b.ii - a.ii; });
    return rows;
  };

  /**
   * 金额展示：比 C.money 多两档小数，token 计价里 0.0002 这种量级也要看得清。
   * usd 为 0 时返回「免费」，null 返回「—」。
   */
  K.money = function (usd) {
    if (usd == null) return '—';
    if (!(usd > 0)) return '免费';
    var cny = C.settings.currency === 'CNY', v = cny ? usd * C.fxRate() : usd;
    // 小到 0.0001 以下时按数量级补足小数位，避免「$0」这种看不出量级的结果
    var d = v >= 100 ? 0 : v >= 10 ? 1 : v >= 1 ? 2 : v >= 0.1 ? 3 : v >= 0.01 ? 4 : v >= 0.001 ? 5
      : Math.max(6, Math.min(12, Math.ceil(-Math.log10(v)) + 2));
    return C.money(usd, d);
  };

  w.Calc = K;
})(window);
