/* cnbench.js — 中文评测（非线智能 ReLE）快照。不再单独成页，只给模型详情页提供一条「中文综合」。ES2019。 */
(function (w) {
  'use strict';
  var C = w.Core, NB = {};

  C.defSource({
    id: 'cn_bench', title: '中文评测', ttlMin: 720,
    fetch: function () {
      return C.fetchMirrorSeed('cn_bench').then(function (r) {
        if (!r || !r.data || !Array.isArray(r.data.rows) || r.data.rows.length < 20) throw new Error('中文评测数据异常');
        return r;
      }).catch(function (e) {
        // 兜底：读内置快照，保证详情页永远有数据
        var seed = C.store.asset('web/seed/cn_bench.json');
        if (seed && seed.data && seed.data.rows && seed.data.rows.length) {
          return { data: seed.data, meta: { via: '内置数据' } };
        }
        throw e;
      });
    }
  });

  // 按模型名找中文评测行（Norm.modelKey 会去掉档位括号、日期、大小写与分隔符）；只返回综合总分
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
