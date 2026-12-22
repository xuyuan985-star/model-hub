/* news.js — AI 快讯数据源（国内 CDN 镜像直读 news.json + 可选本机自定义 RSS 源）与快讯页渲染。ES2019。 */
(function (w) {
  'use strict';
  var C = w.Core, esc = C.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  var NS = {};

  // 快讯页自己的样式表（css/news.css）按需注入：index.html 不一定带这个 <link>，
  // 没注入也只是少几条 X 卡片的细节样式，不影响功能。
  (function () {
    try {
      if (document.querySelector('link[href$="css/news.css"]')) return;
      var l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = 'css/news.css';
      (document.head || document.documentElement).appendChild(l);
    } catch (e) { /* 没有 DOM 时忽略 */ }
  })();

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
    return t.replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/g, '$1')
      .replace(/^#{1,6}\s+/gm, '').replace(/```[\s\S]*?```/g, ' ').replace(/<[^>]+>/g, ' ').replace(/<[^>]*$/g, '').replace(/\s+/g, ' ').trim();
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
  // Only explicit article media on a known publisher's image host.
  var mediaHosts = {
    'www.ithome.com':'img.ithome.com', 'x.com':'pbs.twimg.com',
    'techcrunch.com':'techcrunch.com', 'www.qbitai.com':'www.qbitai.com',
    'deepmind.google':'deepmind.google',
    'huggingface.co':'huggingface.co'
  };
  function articleImage(item) {
    var raw = item.thumbnail || item.image;
    if (typeof raw !== 'string' || !raw || raw.length > 2048) return '';
    try {
      var article = new URL(item.url), image = new URL(raw);
      if (article.protocol !== 'https:' || image.protocol !== 'https:' || image.username || image.password ||
          mediaHosts[article.host] !== image.host || !/\.(?:png|jpe?g|webp)$/i.test(image.pathname)) return '';
      if (image.host === 'pbs.twimg.com' && !image.pathname.startsWith('/media/')) return '';
      return '<img class="news-photo" alt="" loading="lazy" referrerpolicy="no-referrer" src="' + esc(image.href) + '">';
    } catch (_) { return ''; }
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
        thumbnail: media ? media[1].replace(/&amp;/g, '&') : '',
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
      return C.net(f.url, { reader: true, timeoutMs: 12000, headers: { 'User-Agent': UA } }).then(function (r) {
        if (!r.status || r.status >= 400) return [];
        try { return parseCustomRss(r.body, f); } catch (e) { return []; }
      }).catch(function () { return []; });
    })).then(function (arrs) {
      var merged = [];
      arrs.forEach(function (a) { merged = merged.concat(a); });
      return merged;
    });
  }

  // 部分远程快照只有普通快讯。保留两周内的 X 原帖，并为它们预留展示名额。
  function retainPosts(rows, previous) {
    var cutoff = Date.now() - 14 * 86400000, seen = Object.create(null), posts = [];
    function collect(list) {
      (list || []).forEach(function (x) {
        if (!isX(x) || !x.url || seen[x.url] || !(tsOf(x) >= cutoff)) return;
        seen[x.url] = true;
        posts.push(x);
      });
    }
    collect(rows);
    collect(previous);
    if (!posts.length) {
      var seed = C.store.asset('web/seed/news.json');
      collect(seed && seed.data && seed.data.items);
    }
    posts.sort(function (a, b) { return tsOf(b) - tsOf(a); });
    posts = posts.slice(0, 24);
    return rows.filter(function (x) { return !isX(x); }).slice(0, 100 - posts.length).concat(posts);
  }

  // 注册 news 数据源：优先走国内免梯 CDN 读仓库 web/seed/news.json（内置 snapshots 秒开）
  C.defSource({
    id: 'news', title: 'AI 快讯', ttlMin: 90,
    valid: function (d) { return Array.isArray(d.items) && d.items.length > 0; },
    fetch: function (source) {
      var baseP = C.fetchMirrorSeed ? C.fetchMirrorSeed('news') : Promise.reject(new Error('无镜像'));
      return Promise.all([baseP.catch(function (e) { return { err: e }; }), fetchAllCustom()]).then(function (res) {
        var r0 = res[0], extra = res[1] || [];
        var baseItems = r0 && r0.data && Array.isArray(r0.data.items) ? r0.data.items : [];
        if (!baseItems.length && !extra.length) {
          throw (r0 && r0.err) || new Error('快讯获取失败');
        }
        var seen = {}, items = [];
        (baseItems.length ? baseItems : (source.data && source.data.items || [])).concat(extra).forEach(function (x) {
          if (!x || !x.title || seen[x.url || x.id]) return;
          seen[x.url || x.id] = 1;
          items.push(x);
        });
        items = retainPosts(items, source.data && source.data.items);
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

  var initial = C.sources.news;
  if (initial.data) initial.data.items = retainPosts(initial.data.items);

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
    return { pin: '置顶速报', model: '模型/调价', tool: '工具/平台', industry: '行业动态', custom: '自定义', x: 'X 大佬' }[c] || '资讯';
  }

  /** 是不是 X 大佬帖子：老 news.json 没有 kind/source 时返回 false（向后兼容，不报错） */
  function isX(x) { return !!x && (x.kind === 'x' || x.source === 'x'); }
  /** 条目归属的分类：X 帖子归「x」，置顶归「pin」，其余按 cat（缺省算行业动态） */
  function catOf(x) {
    if (isX(x)) return 'x';
    if (x.pin) return 'pin';
    return x.cat || 'industry';
  }
  /** 时间戳：优先 at，其次 publishedAt（X 条目两者都可能缺，缺了就是 0） */
  function tsOf(x) {
    return (x && x.at) || (x && x.publishedAt ? Date.parse(x.publishedAt) : 0) || 0;
  }
  /** X 帖子的作者行：@handle · 作者名 */
  function xWho(x) {
    var h = x.handle ? '@' + x.handle : '', a = x.author || '';
    return h && a ? h + ' · ' + a : (h || a);
  }
  /** 摘要 sheet / 观看页顶部那行「来源 · 时间」 */
  function metaLine(x) {
    var t = tsOf(x), tm = t ? C.ago(t) : (isX(x) ? '时间未知' : '');
    if (isX(x)) { var who = xWho(x); return (who ? who + ' · ' : '') + tm; }
    return (x.src || catLabel(x.cat)) + (tm ? ' · ' + tm : '');
  }
  /** 打开外部链接：优先原生桥，桥没加载出来时退回 window.open */
  function openExternal(u) {
    if (!u) return;
    try { if (w.Native && w.Native.openUrl) { w.Native.openUrl(u); return; } } catch (e) {}
    try { w.open(u, '_blank', 'noopener'); } catch (e2) {}
  }

  // 快讯页分类 chip（「X 大佬」排在第二位，方便一眼找到）
  var NEWS_CATS = [
    { k: 'all', n: '全部' },
    { k: 'x', n: 'X 大佬' },
    { k: 'pin', n: '置顶速报' },
    { k: 'model', n: '模型/调价' },
    { k: 'tool', n: '工具/平台' },
    { k: 'industry', n: '行业动态' },
    { k: 'custom', n: '自定义' }
  ];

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
        rows = rows.filter(function (x) {
          return (x.title + ' ' + (x.summary || '') + ' ' + (x.src || '') + ' ' + (x.handle || '') + ' ' + (x.author || '')).toLowerCase().indexOf(q) >= 0;
        });
      }
      // 分类 chip：先按搜索结果数出各分类条数，再按当前分类收窄（「X 大佬」= kind === 'x'）
      var cat = st.newsCat || 'all';
      var counts = { all: rows.length };
      rows.forEach(function (x) { var c = catOf(x); counts[c] = (counts[c] || 0) + 1; });
      if (cat !== 'all') rows = rows.filter(function (x) { return catOf(x) === cat; });
      var shown = rows.slice(0, st.rankLimit || 50);
      // 进入快讯页即视为看过置顶速报，底部标签的红点随之熄灭。
      // 必须用未收窄的 all：rows 已经被搜索词 / 分类收窄过，停在「工具/平台」这类没有置顶的
      // 分类时 rows 里一条 pin 都没有，红点就永远熄不掉。
      if (all.some(function (x) { return !!x.pin; })) NS.markPinsSeen();

      // 顶部：搜索栏 + 分类 chip + 手机卡推广（「X 大佬」筛 kind === 'x'）
      var html = '<div class="tools ld-news-search"><div class="sbox"><input class="search" id="newsQ" aria-label="搜索快讯" placeholder="搜索快讯、来源或模型" value="' + esc(st.newsQ || '') + '">' +
        (st.newsQ ? '<button class="sclr news-sclr" data-clr="newsQ" aria-label="清空">×</button>' : '') + '</div></div>' +
        '<div class="chips" id="newsCats">' + NEWS_CATS.map(function (c) {
          return '<button class="chip' + (cat === c.k ? ' on' : '') + '" type="button" data-ncat="' + c.k + '">' + esc(c.n) + '</button>';
        }).join('') + '</div>';

      html += '<button type="button" id="newsStore" aria-label="推广 · 选购手机卡，前往店铺">' +
          '<span><small>推广</small><b>选购手机卡</b><em>到店查看可选套餐　›</em></span>' +
          '<i aria-hidden="true"><i></i></i></button>';
      if (cat === 'x') {
        var newest = remote.filter(isX).reduce(function (t, x) { return Math.max(t, tsOf(x)); }, 0);
        html += '<div class="x-freshness"><span>' + (newest ? '最新原帖 · ' + esc(C.ago(newest)) : '等待原帖更新') +
          '</span><button id="xRefresh" type="button">刷新</button></div>';
      }
      if (!shown.length) {
        // 「X 大佬」分类本身一条都没有时显示「暂无」
        html += (cat === 'x' && !st.newsQ && !counts.x)
          ? '<div class="empty"><b>暂无</b><p>还没抓到 X 大佬的帖子，下拉刷新或稍后再来。</p></div>'
          : '<div class="empty"><b>没有符合的快讯</b><p>换个关键词或分类试试，或下拉刷新。</p></div>';
      } else {
        html += '<div class="list ld-news">' + shown.map(function (x, i) {
          var ct = cleanText(x.title), cs = cleanText(x.summary);
          var xr = isX(x), ts = tsOf(x);
          // X 卡片：标签写「X 大佬」，作者行写 @handle · 作者名，右侧写时间（解析不出时间写「时间未知」）
          var tagTxt = x.pin ? '置顶速报' : xr ? 'X 大佬' : (x.src || catLabel(x.cat));
          var tagCls = 'tag' + (x.pin ? ' zhu' : x.local ? ' good' : '');
          var tagSty = xr ? ' style="background:var(--dian-soft);border-color:transparent;color:var(--dian)"' : '';
          var who = xr ? xWho(x) : '';
          // 行本身直接进应用内观看页；右侧「⋯」才开摘要 sheet（X 帖子点行也走 sheet，x.com 在阅读器里渲染不出来）
          return '<div class="row news-row' + (x.pin ? ' is-pin' : '') + (xr ? ' is-x' : '') + '" role="button" tabindex="0" data-ni="' + i + '">' +
            '<div class="mid">' +
            '<div class="news-meta">' +
              '<span style="display:flex;align-items:center;gap:6px;min-width:0;flex:1">' +
                '<span class="' + tagCls + '"' + tagSty + '>' + esc(tagTxt) + '</span>' +
                (who ? '<span class="news-author" style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--ink2)">' + esc(who) + '</span>' : '') +
              '</span>' +
              '<span class="news-time">' + esc(ts ? C.ago(ts) : xr ? '时间未知' : '') + '</span>' +
            '</div>' +
            articleImage(x) +
            '<div class="news-title">' + esc(ct) + '</div>' +
            (cs ? '<div class="news-sum">' + esc(cs) + '</div>' : '') +
            (w.NewsTranslate && w.NewsTranslate.english(ct+' '+cs)?'<div class="nt-bar compact"></div>':'') +
            '</div>' +
            '</div>';
        }).join('') + '</div>';
      }
      if (rows.length > shown.length) html += '<div class="morewrap"><button class="btn sm" id="moreN">再看 ' + Math.min(30, rows.length - shown.length) + ' 条</button></div>';

      var oldBar = page.querySelector('#newsCats');
      var previousX = oldBar && oldBar.scrollLeft || 0;
      page.innerHTML = html;
      $('#newsStore').onclick = function () {
        try { w.Native.openUrl('https://www.haokaxinyao.com/#/pages/sales_index/my_store?mall_id=PPz0PTlF3DIwX49AxPhqKg%3D%3D'); }
        catch (_) { toast('暂时无法打开店铺'); }
      };
      page.querySelectorAll('.news-photo').forEach(function (img) {
        function settle() {
          if (img.naturalWidth < 64 || img.naturalHeight < 48) img.remove();
          else if (img.naturalWidth >= 480 && img.naturalWidth / img.naturalHeight >= 1.6)
            img.classList.add('is-wide');
        }
        img.onload = settle;
        img.onerror = function () { img.remove(); };
        if (img.complete) settle();
      });
      var strip = page.querySelector('#newsCats'), current = strip.querySelector('.on');
      strip.scrollLeft = previousX;
      if (current) {
        var bounds = strip.getBoundingClientRect(), rect = current.getBoundingClientRect();
        var shift = Math.min(0,rect.left - bounds.left - 12) + Math.max(0,rect.right - bounds.right + 12);
        if (shift) strip.scrollBy({left:shift,behavior:oldBar && !w.PageMotion.quiet() ? 'smooth' : 'auto'});
      }
      $('#newsQ').addEventListener('input', A.debounce(function (e) {
        st.newsQ = e.target.value; st.rankLimit = 50;
        var pos = e.target.selectionStart; render();
        var q = $('#newsQ'); if (q) { q.focus(); q.setSelectionRange(pos, pos); }
      }, 250));
      var clr = page.querySelector('[data-clr="newsQ"]'); if (clr) clr.onclick = function () { st.newsQ = ''; render(); };
      var refreshX = $('#xRefresh', page);
      if (refreshX) refreshX.onclick = function () {
        refreshX.disabled = true; refreshX.textContent = '正在刷新…';
        var before = remote.filter(isX).map(function (x) { return x.url; });
        C.refresh('news', true).then(function (ok) {
          var count = (s.data && s.data.items || []).filter(function (x) { return isX(x) && before.indexOf(x.url) < 0; }).length;
          refreshX.disabled = false; refreshX.textContent = '刷新';
          if (st.tab === 'news' && st.newsCat === 'x') toast(!ok ? '更新失败，保留上次的原帖' :
            count ? '已更新 ' + count + ' 条原帖' : '暂无新原帖，保留已有内容');
        });
      };
      var catBar = page.querySelector('#newsCats');
      if (catBar) catBar.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('[data-ncat]') : null;
        if (!b || b.classList.contains('on')) return;
        st.newsCat = b.getAttribute('data-ncat') || 'all';
        st.rankLimit = 50;
        render();
      });
      if ($('#moreN')) $('#moreN').onclick = function () { st.rankLimit += 30; render(); };
      var lst = page.querySelector('.list');
      if(lst&&w.NewsTranslate)lst.querySelectorAll('.nt-bar').forEach(function(bar){
        var row=bar.closest('[data-ni]');
        w.NewsTranslate.mount(bar,[row.querySelector('.news-title'),row.querySelector('.news-sum')],{short:true,always:true});
      });
      if (lst) lst.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('[data-ni]') : null;
        if (!b) return;
        var x = shown[+b.getAttribute('data-ni')];
        if (!x) return;
        var ct = cleanText(x.title), cs = cleanText(x.summary);
        var xr = isX(x);
        // 版本公告含多个下载链接，直接打开官方发布页，避免阅读器剥离附件。
        if (x.pin && /^https:\/\/github\.com\/xuyuan985-star\/model-hub\/releases\/tag\/v?\d+(?:\.\d+){1,3}$/.test(x.url)) {
          openExternal(x.url);
          return;
        }
        // 点行：直接进应用内观看页（不再先弹 sheet）；Viewer 没加载出来时降级回外部打开。
        // X 帖子例外：x.com 在阅读器里渲染不出来，点行也走下面这个摘要 sheet。
        if (!xr) {
          if (x.url && w.Viewer && w.Viewer.openArticle) {
            w.Viewer.openArticle({ title: ct, url: x.url, src: x.src || catLabel(x.cat), at: x.at, summary: cs });
            return;
          }
          if (x.url) { openExternal(x.url); return; }
          // 本机监测条目没有原文链接（url 为空）：退回摘要 sheet
        }
        // 走到这里只有两种情况：X 帖子（x.com 在阅读器里渲染不出来），或没有原文链接的本机监测条目。
        // 两种都开下面这个摘要 sheet —— sheet 里才有「去 X 看原帖 / 复制链接」两个按钮。
        // （原来这里有一行 `if (x.url) { w.Native.openUrl(x.url); return; }` 直接跳浏览器：
        //  它把 sheet 连同那两个按钮变成了死代码；桥没加载时还会抛错，用户点了没有任何反应。）
        openSheet('<h2>' + esc(ct) + '</h2>' +
          '<p class="mut" style="margin:-4px 0 10px;font-size:12.5px">' + esc(metaLine(x)) + '</p>' +
          '<div class="nt-bar" id="ntPost"></div><div class="vw-art" id="ntContent">' + (cs ? mdToHtml(cs) : '暂无更多摘要，点下方按钮阅读原文。') + '</div>' +
          '<div class="btns">' +
          (xr && x.url ? '<button class="btn main" id="nOpenExt">去 X 看原帖</button><button class="btn" id="nCopy">复制链接</button>' : '') +
          '<button class="btn" id="cl">关闭</button></div>', function () {
          if(w.NewsTranslate)w.NewsTranslate.mount($('#ntPost'),[$('#sheet h2'),$('#ntContent')],{post:true,active:function(){return !$('#sheet').hidden;}});
          if ($('#nOpenExt')) $('#nOpenExt').onclick = function () { openExternal(x.url); };
          if ($('#nCopy')) $('#nCopy').onclick = function () { if (w.Native && w.Native.copy) w.Native.copy(x.url); toast('已复制原文链接'); };
          $('#cl').onclick = closeSheet;
        });
      });
      // 行是 div[role=button]：补键盘回车 / 空格
      if (lst) lst.addEventListener('keydown', function (e) {
        if (e.target.closest('button') || e.key !== 'Enter' && e.key !== ' ') return;
        var b = e.target.closest ? e.target.closest('[data-ni]') : null;
        if (!b) return;
        e.preventDefault();
        b.click();
      });
    }

    return viewNews;
  };

  w.News = NS;
})(window);
