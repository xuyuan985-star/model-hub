/* news.js — AI 快讯数据源（国内 CDN 镜像直读 news.json + 可选本机自定义 RSS 源）与快讯页渲染。ES2019。 */
(function (w) {
  'use strict';
  var C = w.Core, esc = C.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  var NS = {};

  NS.customFeeds = C.store.get('custom-rss.json', []);
  NS.saveFeeds = function () { C.store.set('custom-rss.json', NS.customFeeds); };

  function cleanText(s) {
    var t = String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
    for (var pass = 0; pass < 2; pass++) {
      t = t
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
        .replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
        .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(+n); });
    }
    return t.replace(/```[\s\S]*?```/g, ' ').replace(/<[^>]+>/g, ' ').replace(/<[^>]*$/g, '').replace(/\s+/g, ' ').trim();
  }

  /** 详情页正文：用 markdown-it 渲染 + DOMPurify 净化；库不可用时退回纯文本段落。 */
  var md = null, mdTried = false;
  function mdToHtml(s) {
    if (!mdTried) {
      mdTried = true;
      try { if (w.markdownit) md = w.markdownit({ html: false, linkify: true, breaks: true }); } catch (e) { md = null; }
    }
    var text = String(s || '');
    if (!text) return '';
    if (md && w.DOMPurify) {
      try {
        return w.DOMPurify.sanitize(md.render(text), { ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'code', 'pre', 'ul', 'ol', 'li', 'a', 'blockquote'], ALLOWED_ATTR: ['href'] });
      } catch (e) { /* 退回纯文本 */ }
    }
    return '<p>' + esc(cleanText(text)) + '</p>';
  }
  NS.mdToHtml = mdToHtml;
  function decodeXml(s) { return cleanText(s); }
  function tagText(block, tag) {
    var m = block.match(new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + tag + '>', 'i'));
    return m ? decodeXml(m[1]) : '';
  }
  function parseCustomRss(xml, feed) {
    var blocks = xml.match(/<item\b[\s\S]*?<\/item>|<entry\b[\s\S]*?<\/entry>/gi) || [];
    var out = [];
    for (var i = 0; i < blocks.length && out.length < 10; i++) {
      var b = blocks[i];
      var title = tagText(b, 'title');
      var atom = b.match(/<link[^>]+href=["']([^"']+)["']/i);
      var url = atom ? atom[1].replace(/&amp;/g, '&') : tagText(b, 'link');
      if (!title || !url) continue;
      var desc = (tagText(b, 'description') || tagText(b, 'summary')).slice(0, 180);
      var rd = tagText(b, 'pubDate') || tagText(b, 'published') || tagText(b, 'updated');
      out.push({
        id: 'rss_' + feed.id + '_' + i,
        cat: 'custom',
        src: feed.name || '自定义源',
        title: title.slice(0, 120),
        summary: desc,
        url: url,
        at: Date.parse(rd) || Date.now(),
        pin: false
      });
    }
    return out;
  }

  function fetchAllCustom() {
    if (!NS.customFeeds.length) return Promise.resolve([]);
    return Promise.all(NS.customFeeds.map(function (f) {
      return C.net(f.url, { timeoutMs: 12000, headers: { 'User-Agent': UA } }).then(function (r) {
        if (!r.status || r.status >= 400) return [];
        try { return parseCustomRss(r.body, f); } catch (e) { return []; }
      }).catch(function () { return []; });
    })).then(function (arrs) {
      var merged = [];
      arrs.forEach(function (a) { merged = merged.concat(a); });
      return merged;
    });
  }

  // 注册 news 数据源：优先走国内免梯 CDN 读仓库 web/seed/news.json（内置 snapshots 秒开）
  C.defSource({
    id: 'news', title: 'AI 快讯', ttlMin: 90,
    fetch: function () {
      var baseP = C.fetchMirrorSeed ? C.fetchMirrorSeed('news') : Promise.reject(new Error('无镜像'));
      return Promise.all([baseP.catch(function (e) { return { err: e }; }), fetchAllCustom()]).then(function (res) {
        var r0 = res[0], extra = res[1] || [];
        var baseItems = r0 && r0.data && Array.isArray(r0.data.items) ? r0.data.items : [];
        if (!baseItems.length && !extra.length) {
          throw (r0 && r0.err) || new Error('快讯获取失败');
        }
        var seen = {}, items = [];
        baseItems.concat(extra).forEach(function (x) {
          if (!x || !x.title || seen[x.url || x.id]) return;
          seen[x.url || x.id] = 1;
          items.push(x);
        });
        items.sort(function (a, b) {
          return (Number(!!b.pin) - Number(!!a.pin)) || (Number(!!b.urgent) - Number(!!a.urgent)) || ((b.at || 0) - (a.at || 0));
        });
        return {
          data: { items: items.slice(0, 100), meta: (r0 && r0.data && r0.data.meta) || {} },
          meta: (r0 && r0.meta) || { via: '国内镜像' }
        };
      });
    }
  });

  /** 把本机监测到的调价/上新记录转成快讯卡片条目，融合进「模型与调价」分类。 */
  function localPriceItems() {
    return (C.feed || []).slice(0, 25).map(function (x, i) {
      var title = x.k === 'aa-new' ? '新上榜：' + x.title + (x.ii != null ? '（智能 ' + (+x.ii).toFixed(1) + '）' : '')
        : x.k === 'price-new' ? '新上架：' + x.title
        : '调价：' + x.title;
      var summary = x.k === 'price-change'
        ? x.sub + ' · 输入 ' + C.money(x.i0) + ' → ' + C.money(x.i) + '，输出 ' + C.money(x.o0) + ' → ' + C.money(x.o)
        : x.k === 'price-new' ? x.sub + ' · ' + C.money(x.i) + ' / ' + C.money(x.o) : (x.sub || '');
      return { id: 'loc_' + i + '_' + x.t, cat: 'model', src: '本机监测', title: title, summary: summary, url: '', at: x.t || 0, pin: false, local: true };
    });
  }

  /** 是否有没看过的置顶速报（底部「快讯」标签亮红点用）。 */
  NS.hasUnseenPin = function () {
    var s = C.sources.news;
    var pins = ((s && s.data && s.data.items) || []).filter(function (x) { return !!x.pin; });
    if (!pins.length) return false;
    var seen = 0;
    try { seen = +(w.localStorage.getItem('news.pinSeen') || 0); } catch (e) { seen = 0; }
    return pins.some(function (x) { return (x.at || 0) > seen; });
  };
  NS.markPinsSeen = function () {
    var s = C.sources.news;
    var pins = ((s && s.data && s.data.items) || []).filter(function (x) { return !!x.pin; });
    if (!pins.length) return;
    var max = Math.max.apply(null, pins.map(function (x) { return x.at || 0; }));
    try { w.localStorage.setItem('news.pinSeen', String(Math.max(max, Date.now() - 60000))); } catch (e) {}
  };

  function catLabel(c) {
    return { pin: '置顶速报', model: '模型/调价', tool: '工具/平台', industry: '行业动态', custom: '自定义' }[c] || '资讯';
  }

  /** 注册独立的「AI 快讯」整页视图。 */
  NS.registerView = function (A) {
    var page = A.page, st = A.st, toast = A.toast, openSheet = A.openSheet, closeSheet = A.closeSheet, confirmSheet = A.confirmSheet, render = A.render;

    function customRssSheet() {
      var listHtml = NS.customFeeds.length
        ? '<div class="list boxed" style="margin:0 0 12px">' + NS.customFeeds.map(function (f) {
            return '<div class="kv" style="padding:8px 12px"><span>' + esc(f.name) + '</span><button class="btn sm" data-rdel="' + esc(f.id) + '">移除</button></div>';
          }).join('') + '</div>'
        : '<p class="mut" style="margin:0 0 12px">还没有添加自定义 RSS 源。</p>';
      openSheet('<h2>自定义 RSS 快讯源</h2>' + listHtml +
        '<label class="fld"><span>名称</span><input id="rnName" placeholder="例如：某 AI 博客"></label>' +
        '<label class="fld"><span>RSS / Atom 网址</span><input id="rnUrl" placeholder="https://example.com/feed.xml"></label>' +
        '<div class="btns"><button class="btn main" id="rnAdd">添加并刷新</button><button class="btn" id="cl">关闭</button></div>', function () {
        $('#cl').onclick = closeSheet;
        $('#sheet').onclick = function (e) {
          var id = e.target.getAttribute('data-rdel'); if (!id) return;
          NS.customFeeds = NS.customFeeds.filter(function (x) { return x.id !== id; });
          NS.saveFeeds(); closeSheet(); toast('已移除'); C.refresh('news', true);
        };
        $('#rnAdd').onclick = function () {
          var nm = $('#rnName').value.trim(), u = $('#rnUrl').value.trim();
          if (!/^https?:\/\//.test(u)) { toast('网址要以 http:// 或 https:// 开头'); return; }
          NS.customFeeds.push({ id: C.uid(), name: nm || u.replace(/^https?:\/\/([^/]+).*$/, '$1'), url: u });
          NS.saveFeeds(); closeSheet(); toast('已添加，正在抓取…');
          C.refresh('news', true).then(function () { render(); });
        };
      });
    }

    function viewNews() {
      var s = C.sources.news;
      var remote = (s && s.data && s.data.items) || [];
      var locals = localPriceItems();
      var all = remote.concat(locals);
      all.sort(function (a, b) {
        return (Number(!!b.pin) - Number(!!a.pin)) || (Number(!!b.urgent) - Number(!!a.urgent)) || (Number(!!a.local) - Number(!!b.local)) || ((b.at || 0) - (a.at || 0));
      });
      var rows = all;
      if (st.newsQ) {
        var q = st.newsQ.toLowerCase();
        rows = rows.filter(function (x) { return (x.title + ' ' + (x.summary || '') + ' ' + (x.src || '')).toLowerCase().indexOf(q) >= 0; });
      }
      var shown = rows.slice(0, st.rankLimit || 50);
      // 进入快讯页即视为看过置顶速报，底部标签的红点随之熄灭
      if (rows.some(function (x) { return !!x.pin; })) NS.markPinsSeen();

      // 顶部只留搜索栏
      var html = '<div class="tools"><div class="sbox"><input class="search" id="newsQ" placeholder="搜索快讯关键词（如 GPT、调价、DeepSeek）" value="' + esc(st.newsQ || '') + '">' +
        (st.newsQ ? '<button class="sclr" data-clr="newsQ" aria-label="清空">×</button>' : '') + '</div></div>';

      if (!shown.length) {
        html += '<div class="empty"><b>没有符合的快讯</b><p>换个关键词试试，或下拉刷新。</p></div>';
      } else {
        html += '<div class="list">' + shown.map(function (x, i) {
          var ct = cleanText(x.title), cs = cleanText(x.summary);
          // 行本身直接进应用内观看页；右侧「⋯」才开摘要 sheet（分享 / 其他 app 打开都在观看页右上角，这里只留摘要与复制）
          return '<div class="row news-row' + (x.pin ? ' is-pin' : '') + '" role="button" tabindex="0" data-ni="' + i + '">' +
            '<div class="mid">' +
            '<div class="news-meta">' +
              '<span class="tag' + (x.pin ? ' zhu' : x.local ? ' good' : '') + '">' + esc(x.pin ? '置顶速报' : x.src || catLabel(x.cat)) + '</span>' +
              '<span class="news-time">' + (x.at ? C.ago(x.at) : '') + '</span>' +
            '</div>' +
            '<div class="news-title">' + esc(ct) + '</div>' +
            (cs ? '<div class="news-sum">' + esc(cs) + '</div>' : '') +
            '</div>' +
            '<button class="news-more" type="button" data-nmore="' + i + '" aria-label="摘要与更多操作">⋯</button>' +
            '</div>';
        }).join('') + '</div>';
      }
      if (rows.length > shown.length) html += '<div class="morewrap"><button class="btn sm" id="moreN">再看 ' + Math.min(30, rows.length - shown.length) + ' 条</button></div>';

      page.innerHTML = html;
      $('#newsQ').addEventListener('input', A.debounce(function (e) {
        st.newsQ = e.target.value; st.rankLimit = 50;
        var pos = e.target.selectionStart; render();
        var q = $('#newsQ'); if (q) { q.focus(); q.setSelectionRange(pos, pos); }
      }, 250));
      var clr = page.querySelector('[data-clr="newsQ"]'); if (clr) clr.onclick = function () { st.newsQ = ''; render(); };
      if ($('#moreN')) $('#moreN').onclick = function () { st.rankLimit += 30; render(); };
      var lst = page.querySelector('.list');
      if (lst) lst.addEventListener('click', function (e) {
        var more = e.target.closest ? e.target.closest('[data-nmore]') : null;
        var b = more || (e.target.closest ? e.target.closest('[data-ni]') : null);
        if (!b) return;
        var x = shown[+(more ? more.getAttribute('data-nmore') : b.getAttribute('data-ni'))];
        if (!x) return;
        var ct = cleanText(x.title), cs = cleanText(x.summary);
        // 点行：直接进应用内观看页（不再先弹 sheet）；Viewer 没加载出来时降级回外部打开
        if (!more) {
          if (x.url && w.Viewer && w.Viewer.openArticle) {
            w.Viewer.openArticle({ title: ct, url: x.url, src: x.src || catLabel(x.cat), at: x.at, summary: cs });
            return;
          }
          if (x.url) { w.Native.openUrl(x.url); return; }
          // 本机监测条目没有原文链接（url 为空）：退回摘要 sheet
        }
        openSheet('<h2>' + esc(ct) + '</h2>' +
          '<p class="mut" style="margin:-4px 0 10px;font-size:12.5px">' + esc(x.src || catLabel(x.cat)) + (x.at ? ' · ' + C.ago(x.at) : '') + '</p>' +
          '<p style="margin:0 0 14px;line-height:1.65;color:var(--ink)">' + (cs ? mdToHtml(cs) : '暂无更多摘要，点下方按钮阅读原文。') + '</p>' +
          '<div class="btns">' +
          (x.url ? '<button class="btn main" id="nOpen">在应用内阅读</button><button class="btn" id="nCopy">复制链接</button><button class="btn ghost" id="nOpenExt">用系统浏览器打开</button>' : '') +
          '<button class="btn" id="cl">关闭</button></div>', function () {
          if ($('#nOpen')) $('#nOpen').onclick = function () {
            // 同样走应用内阅读器；Viewer 没加载出来（加载顺序问题）时降级回外部打开
            if (w.Viewer && w.Viewer.openArticle) {
              closeSheet();
              w.Viewer.openArticle({ title: ct, url: x.url, src: x.src || catLabel(x.cat), at: x.at, summary: cs });
            } else {
              w.Native.openUrl(x.url);
            }
          };
          if ($('#nOpenExt')) $('#nOpenExt').onclick = function () { w.Native.openUrl(x.url); };
          if ($('#nCopy')) $('#nCopy').onclick = function () { w.Native.copy(x.url); toast('已复制原文链接'); };
          $('#cl').onclick = closeSheet;
        });
      });
      // 行是 div[role=button]：补键盘回车 / 空格
      if (lst) lst.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        var b = e.target.closest ? e.target.closest('[data-ni]') : null;
        if (!b || e.target.closest('[data-nmore]')) return;
        e.preventDefault();
        b.click();
      });
    }

    return viewNews;
  };

  w.News = NS;
})(window);
