/* news.js — AI 快讯数据源（国内 CDN 镜像直读 news.json + 可选本机自定义 RSS 源）与快讯页渲染。ES2019。 */
(function (w) {
  'use strict';
  var C = w.Core, esc = C.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  var NS = {};
  function englishUI() { return !!(w.I18n && w.I18n.lang() === 'en'); }
  function t(zh, en) { return englishUI() ? en : zh; }
  function ago(at) {
    if (!at) return t('时间未知','Date unknown');
    if (!englishUI()) return C.ago(at);
    var minutes = Math.floor((Date.now() - at) / 60000);
    return minutes < 1 ? 'Now' : minutes < 60 ? minutes + 'm ago' : minutes < 1440 ?
      Math.floor(minutes / 60) + 'h ago' : Math.floor(minutes / 1440) + 'd ago';
  }
  function visibleItem(x) {
    return x && typeof x.title === 'string' && x.title.trim() && !x.pin && x.cat !== 'pin' && x.src !== '圈内速报';
  }
  function bilingual(x) {
    return x && x.titleZh && x.titleEn && (!x.summary || x.summaryZh && x.summaryEn);
  }
  function oldFeed(data) {
    return !data.meta || !(data.meta.schema>=2) || data.items.some(function(x){
      return visibleItem(x) && x.cat!=='custom' && !bilingual(x);
    });
  }
  function articleUrl(raw) {
    try {
      var url = new URL(raw);
      return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : '';
    } catch (_) { return ''; }
  }
  function localized(x) {
    var lng = t('Zh','En'), title = cleanText(x['title'+lng] || x.title), body = cleanText(x['summary'+lng] || x.summary);
    if (body === title) body = '';
    var untranslated = (!x['title'+lng] ? title : '')+' '+(!x['summary'+lng] ? body : '');
    var raw = englishUI() ? /[\u3400-\u9fff]/.test(untranslated) :
      !/[\u3400-\u9fff]/.test(untranslated) && w.NewsTranslate && w.NewsTranslate.english(untranslated);
    return {title:title,summary:body,raw:raw};
  }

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
  // Only use HTTPS article media from the matching publisher or its image CDN.
  var mediaHosts = {
    'ithome.com':['img.ithome.com'], 'qbitai.com':['i.qbitai.com','www.qbitai.com'],
    'openai.com':['images.ctfassets.net','cdn.openai.com','openai.com'],
    'blog.google':['storage.googleapis.com','lh3.googleusercontent.com'],
    'deepmind.google':['deepmind.google','storage.googleapis.com','lh3.googleusercontent.com'],
    'huggingface.co':['huggingface.co','cdn-uploads.huggingface.co'],
    'techcrunch.com':['techcrunch.com','i0.wp.com'],
    'simonwillison.net':['simonwillison.net','static.simonwillison.net'],
    'github.com':['opengraph.githubassets.com'], 'x.com':['pbs.twimg.com']
  };
  function mediaUrl(item) {
    var raw = item.image || item.thumbnail;
    if (typeof raw !== 'string' || !raw || raw.length > 2048) return '';
    try {
      var article = new URL(item.url), image = new URL(raw);
      if (article.protocol !== 'https:' || image.protocol !== 'https:' || image.port || article.port ||
          image.username || image.password || article.username || article.password) return '';
      var key = article.host.replace(/^www\.(ithome|qbitai)\.com$/, '$1.com');
      if (!Array.isArray(mediaHosts[key]) || !mediaHosts[key].includes(image.host)) return '';
      if (key === 'qbitai.com' && !image.pathname.startsWith('/wp-content/uploads/')) return '';
      if (image.host === 'pbs.twimg.com' && !/^\/(?:media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\//.test(image.pathname)) return '';
      if (image.host === 'storage.googleapis.com' && !image.pathname.startsWith('/gweb-uniblog-publish-prod/')) return '';
      if (image.host === 'i0.wp.com' && !image.pathname.startsWith('/techcrunch.com/')) return '';
      return image.href;
    } catch (_) { return ''; }
  }
  // Local illustrations remain available when a publisher blocks hotlinking or the device is offline.
  function artwork(item) {
    var text = [item.title,item.titleZh,item.titleEn,item.handle].join(' ');
    if (item.local || /调价|涨价|降价|股价|报价|融资|估值|funding|price|\bIPO\b/i.test(text)) return 'market';
    if (/汽车|驾驶|特斯拉|tesla|self.driving|FSD|robotaxi/i.test(text)) return 'drive';
    if (/space[x ]|rocket|satellite|planet|火箭|太空|航天|卫星|轨道|行星|天文/i.test(text)) return 'orbit';
    if (/芯片|硬件|显卡|英伟达|算力|数据中心|GPU|chip|nvidia|hardware/i.test(text)) return 'chip';
    if (/视频|动画|视觉|照片|相机|图片|摄影|影像|图像|video|film|image|visual/i.test(text)) return 'studio';
    if (/游戏|电竞|game|gaming/i.test(text)) return 'game';
    if (item.cat === 'tool' || /开源|编程|代码|编译|开发者|coding|github|software|codex|developer|harness/i.test(text)) return 'code';
    if (/早报|快报|一周|roundup|briefing/i.test(text)) return 'voice';
    if (/chatgpt|openai|gpt[- ]?\d/i.test(text)) return 'model';
    if (/论文|研究|科学|数学|实验|医疗|science|research|lab\b/i.test(text)) return 'orbit';
    var options = isX(item) ? ['voice','studio','orbit'] : ['chip','voice','code','studio'];
    var sum = 0;
    for (var i=0;i<text.length;i++) sum = (sum*31 + text.charCodeAt(i)) >>> 0;
    return options[sum % options.length];
  }
  function articleImage(item, eager) {
    var topic = artwork(item), cover = 'assets/news/'+topic+'.svg', photo = mediaUrl(item);
    return '<span class="news-visual" aria-hidden="true" style="background-image:url('+cover+')">' +
      (topic==='model'?'<span class="news-model-mark"></span>':'')+
      (photo ? '<img class="news-photo" alt="" decoding="async" loading="'+(eager?'eager':'lazy')+
        '" referrerpolicy="no-referrer" data-news-src="'+esc(photo)+'">' : '')+'</span>';
  }
  function bindPhotos(root) {
    // Leave local artwork visible when the feed opens offline. On reconnect
    // only attach images on cards that are still in the document.
    if (w.navigator.onLine === false) return;
    root.querySelectorAll('.news-photo[data-news-src]').forEach(function (img) {
      function settle(){
        if (img.naturalWidth < 80 || img.naturalHeight < 42) img.remove();
        else img.classList.add('loaded');
      }
      img.onload = settle;
      img.onerror = function () { img.remove(); };
      img.src = img.getAttribute('data-news-src');
      img.removeAttribute('data-news-src');
      if (img.complete) settle();
    });
  }
  w.addEventListener('online', function () { bindPhotos(document); });
  NS.cover = articleImage;
  NS.bindPhotos = bindPhotos;
  NS.ago = ago;
  NS.original = function (item) {
    var text = localized(item), title = cleanText(item.title), summary = cleanText(item.summary);
    if (item.lang===t('zh','en') || text.raw || !item[t('titleZh','titleEn')] ||
        (title === text.title && (!text.summary || summary === text.summary))) return '';
    if (isX(item)) {
      title = cleanText(item[t('titleEn','titleZh')] || title);
      summary = cleanText(item[t('summaryEn','summaryZh')] || summary);
    }
    return '<details class="news-source"><summary>'+t('查看原文摘要','Original summary')+'</summary>'+
      (title !== text.title?'<b>'+esc(title)+'</b>':'')+
      (summary && summary !== title && summary !== text.summary?'<p>'+esc(summary)+'</p>':'')+'</details>';
  };
  function parseCustomRss(xml, feed) {
    var blocks = xml.match(/<item\b[\s\S]*?<\/item>|<entry\b[\s\S]*?<\/entry>/gi) || [];
    var out = [];
    for (var i = 0; i < blocks.length && out.length < 10; i++) {
      var b = blocks[i];
      var title = tagText(b, 'title');
      var atom = b.match(/<link[^>]+href=["']([^"']+)["']/i);
      var url = atom ? atom[1].replace(/&amp;/g, '&') : tagText(b, 'link');
      if (!title || !articleUrl(url)) continue;
      var media = b.match(/<(?:media:thumbnail|media:content|enclosure)\b[^>]*\burl=["']([^"']+)["']/i);
      var desc = (tagText(b, 'description') || tagText(b, 'summary')).slice(0, 180);
      var rd = tagText(b, 'pubDate') || tagText(b, 'published') || tagText(b, 'updated');
      out.push({
        id: 'rss_' + feed.id + '_' + i,
        cat: 'custom',
        thumbnail: media ? media[1].replace(/&amp;/g, '&') : '',
        src: feed.name || t('自定义源','RSS'),
        title: title.slice(0, 120),
        summary: desc,
        url: url,
        at: Date.parse(rd) || Date.now()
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

  var bundled;
  function seedItems(){
    if (!bundled) {
      var seed = C.store.asset('web/seed/news.json');
      bundled = seed && seed.data && Array.isArray(seed.data.items) ? seed.data.items.filter(visibleItem) : [];
    }
    return bundled;
  }
  // Older caches and CDN snapshots may lack artwork and translations. Never reuse a
  // translation for edited text, or attach a previous feed's image to a different URL.
  function mergeFeed(rows, previous, legacy) {
    var seed = seedItems(), byUrl = new Map(), unique = new Map(), posts = [], articles = [];
    var cutoff = Date.now()-14*86400000;
    function index(x){
      if (!visibleItem(x)) return;
      var k = x.url || x.id;
      if (k && (!byUrl.has(k) || x.titleZh && x.titleEn)) byUrl.set(k,x);
    }
    seed.forEach(index);
    (previous || []).forEach(index);
    function add(x) {
      if (!visibleItem(x)) return;
      var k = x.url || x.id || x.title;
      if (unique.has(k) || isX(x) && tsOf(x)<cutoff) return;
      unique.set(k,true);
      var old = byUrl.get(k);
      if (old && old!==x && old.title===x.title && old.url===x.url) {
        var copy = Object.assign({},x);
        ['titleZh','titleEn','image','thumbnail','lang'].forEach(function(f){ if (!copy[f] && old[f]) copy[f]=old[f]; });
        if (x.summary===old.summary) ['summaryZh','summaryEn'].forEach(function(f){ if(!copy[f] && old[f]) copy[f]=old[f]; });
        x = copy;
      }
      (isX(x)?posts:articles).push(x);
    }
    rows.forEach(add);
    if (legacy) (previous || []).filter(bilingual).forEach(add);
    if (legacy || !articles.length) seed.forEach(add);
    (previous || []).filter(isX).forEach(add);
    if (!posts.length) seed.filter(isX).forEach(add);
    function newest(a,b){return tsOf(b)-tsOf(a);}
    // An old mirror may contain only new, untranslated records. Leave room for
    // both feeds during migration, without displacing the latest posts.
    posts = posts.sort(newest).slice(0,legacy?48:24);
    return articles.sort(newest).slice(0,(legacy?200:100)-posts.length).concat(posts).sort(newest);
  }

  // 注册 news 数据源：优先走国内免梯 CDN 读仓库 web/seed/news.json（内置 snapshots 秒开）
  C.defSource({
    id: 'news', title: 'AI 快讯', ttlMin: 90, defer: true,
    // Normalize exactly once on first access, including a background refresh.
    onLoad: function (initial) {
      if (initial.origin === 'seed') bundled = initial.data.items.filter(visibleItem);
      initial.data.items = mergeFeed(initial.data.items,[],initial.origin === 'cache' && oldFeed(initial.data));
    },
    valid: function (d) { return Array.isArray(d.items) && d.items.length > 0; },
    fetch: function (source) {
      var baseP = C.fetchMirrorSeed ? C.fetchMirrorSeed('news') : Promise.reject(new Error('无镜像'));
      return Promise.all([baseP.catch(function (e) { return { err: e }; }), fetchAllCustom()]).then(function (res) {
        var r0 = res[0], extra = res[1] || [];
        var baseItems = r0 && r0.data && Array.isArray(r0.data.items) ? r0.data.items : [];
        if (!baseItems.length && !extra.length) {
          throw (r0 && r0.err) || new Error('快讯获取失败');
        }
        var previous = source.data && source.data.items || [];
        var incoming = baseItems.filter(visibleItem);
        var current = incoming.length ? incoming : previous.filter(function(x){return x && x.cat !== 'custom';});
        var items = mergeFeed(current.concat(extra),previous,incoming.length ? oldFeed(r0.data) : source.data && oldFeed(source.data));
        return {
          data: { items: items, meta: (r0 && r0.data && r0.data.meta) || source.data && source.data.meta || {} },
          meta: (r0 && r0.meta) || { via: '国内镜像' }
        };
      });
    }
  });

  /** 把本机监测到的调价/上新记录转成快讯卡片条目，融合进「模型与调价」分类。 */
  function localPriceItems() {
    return (C.feed || []).slice(0, 25).map(function (x, i) {
      var title = x.k === 'aa-new' ? t('新上榜：','New ranking · ') + x.title +
        (x.ii != null ? t('（智能 ',' (Intelligence ') + (+x.ii).toFixed(1) + t('）',')') : '')
        : (x.k === 'price-new' ? t('新上架：','Now available · ') : t('调价：','Price change · '))+x.title;
      var summary = x.k === 'price-change'
        ? x.sub + t(' · 输入 ',' · Input ') + C.money(x.i0) + ' → ' + C.money(x.i) + t('，输出 ', ', output ') + C.money(x.o0) + ' → ' + C.money(x.o)
        : x.k === 'price-new' ? x.sub + ' · ' + C.money(x.i) + ' / ' + C.money(x.o) : (x.sub || '');
      return { id:'loc_'+i+'_'+x.t, cat:'model', src:t('本机监测','On device'), title:title, summary:summary, url:'', at:x.t || 0, local:true };
    });
  }
  function catLabel(c) {
    return {all:t('全部','All'),x:t('X 原帖','On X'),model:t('模型与价格','Models & pricing'),
      tool:t('工具','Tools'),industry:t('行业动态','Industry'),custom:t('订阅','RSS')}[c] || t('快讯','News');
  }
  function isX(x) { return !!x && (x.kind === 'x' || x.source === 'x' || x.cat === 'x'); }
  function catOf(x) { return isX(x) ? 'x' : x.cat || 'industry'; }
  function sourceName(x){
    if (isX(x)) return xWho(x) || 'X';
    if (!x.src) return catLabel(x.cat);
    return englishUI() ? ({'IT之家':'IT Home','量子位':'QbitAI','机器之心':'Synced','自定义源':'RSS'}[x.src] || x.src) : x.src;
  }
  /** 时间戳：优先 at，其次 publishedAt（X 条目两者都可能缺，缺了就是 0） */
  function tsOf(x) {
    return Number(x && x.at) || Date.parse(x && (x.at || x.publishedAt)) || 0;
  }
  /** X 帖子的作者行：@handle · 作者名 */
  function xWho(x) {
    var h = x.handle ? '@' + x.handle : '', a = x.author || '';
    return h && a ? h + ' · ' + a : (h || a);
  }
  /** 摘要 sheet / 观看页顶部那行「来源 · 时间」 */
  function metaLine(x) {
    return sourceName(x) + (tsOf(x) ? ' · ' + ago(tsOf(x)) : '');
  }
  /** 打开外部链接：优先原生桥，桥没加载出来时退回 window.open */
  function openExternal(u) {
    if (!u) return;
    try { if (w.Native && w.Native.openUrl) { w.Native.openUrl(u); return; } } catch (e) {}
    try { w.open(u, '_blank', 'noopener'); } catch (e2) {}
  }

  var NEWS_CATS = ['all','x','model','tool','industry','custom'];
  function teaser(x,i) {
    var text = localized(x), author = sourceName(x), lead = !i, at = tsOf(x);
    var tag = isX(x) ? 'X' : catLabel(catOf(x));
    return '<div class="row news-row'+(lead?' news-lead':'')+(isX(x)?' is-x':'')+'" role="button" tabindex="0" data-ni="'+i+'">'+
      articleImage(x,lead)+
      '<div class="mid"><div class="news-meta"><span class="news-author">'+
      (tag && tag!==author && lead ? '<em>'+esc(tag)+'</em>' : '')+esc(author)+'</span>'+
      (at ? '<span class="news-time">'+esc(ago(at))+'</span>' : '')+'</div>'+
      '<div class="news-title">'+esc(text.title)+'</div>'+
      (text.summary?'<div class="news-sum">'+esc(text.summary)+'</div>':'')+
      (text.raw && !x.local && w.NewsTranslate ? '<div class="nt-bar compact"></div>' : '')+
      '</div></div>';
  }
  function promotion() {
    return '<button type="button" id="newsStore"><span><small>'+t('推广','Ad')+'</small><b>'+
      t('选购手机卡','SIM plans')+'</b><em>'+t('查看套餐','View plans')+' ›</em></span></button>';
  }

  /** 注册独立的「AI 快讯」整页视图。 */
  NS.registerView = function (A) {
    var page = A.page, st = A.st, toast = A.toast, openSheet = A.openSheet, closeSheet = A.closeSheet, confirmSheet = A.confirmSheet, render = A.render;

    function customRssSheet() {
      var listHtml = NS.customFeeds.length
        ? '<div class="list boxed" style="margin:0 0 12px">' + NS.customFeeds.map(function (f) {
            return '<div class="kv" style="padding:8px 12px"><span>' + esc(f.name) + '</span><button class="btn sm" data-rdel="' + esc(f.id) + '">'+t('移除','Remove')+'</button></div>';
          }).join('') + '</div>'
        : '<p class="mut" style="margin:0 0 12px">'+t('还没有添加自定义 RSS 源。','No subscriptions yet.')+'</p>';
      openSheet('<section data-no-i18n><h2>'+t('自定义 RSS 快讯源','RSS subscriptions')+'</h2>' + listHtml +
        '<label class="fld"><span>'+t('名称','Name')+'</span><input id="rnName" placeholder="'+t('例如：某 AI 博客','e.g. AI blog')+'"></label>' +
        '<label class="fld"><span>'+t('RSS / Atom 网址','RSS / Atom URL')+'</span><input id="rnUrl" placeholder="https://example.com/feed.xml"></label>' +
        '<div class="btns"><button class="btn main" id="rnAdd">'+t('添加并刷新','Add & refresh')+'</button><button class="btn" id="cl">'+t('关闭','Close')+'</button></div></section>', function () {
        $('#cl').onclick = closeSheet;
        $('#sheet').onclick = function (e) {
          var id = e.target.getAttribute('data-rdel'); if (!id) return;
          NS.customFeeds = NS.customFeeds.filter(function (x) { return x.id !== id; });
          NS.saveFeeds(); closeSheet(); toast(t('已移除','Removed')); C.refresh('news', true);
        };
        $('#rnAdd').onclick = function () {
          var nm = $('#rnName').value.trim(), u = $('#rnUrl').value.trim();
          if (!articleUrl(u)) { toast(t('请填写有效的 HTTP 或 HTTPS 网址','Enter a valid HTTP or HTTPS URL')); return; }
          NS.customFeeds.push({ id: C.uid(), name: nm || u.replace(/^https?:\/\/([^/]+).*$/, '$1'), url: u });
          NS.saveFeeds(); closeSheet(); toast(t('已添加，正在抓取…','Added. Refreshing…'));
          C.refresh('news', true).then(function () { render(); });
        };
      });
    }

    function viewNews() {
      var s = C.sources.news;
      var remote = ((s && s.data && s.data.items) || []).filter(visibleItem);
      function group(x) {
        if (x.local) return 2;
        return x.cat==='custom' || bilingual(x) ? 0 : 1;
      }
      var rows = remote.concat(localPriceItems()).sort(function(a,b){
        return group(a)-group(b) || tsOf(b)-tsOf(a);
      });
      if (st.newsQ) {
        var q = st.newsQ.trim().toLowerCase();
        rows = rows.filter(function(x){
          return [x.title,x.titleZh,x.titleEn,x.summary,x.summaryZh,x.summaryEn,x.src,sourceName(x),x.handle,x.author].join(' ').toLowerCase().includes(q);
        });
      }
      var cat = NEWS_CATS.includes(st.newsCat) ? st.newsCat : 'all';
      if (cat !== 'all') rows = rows.filter(function(x){ return catOf(x) === cat; });
      var shown = rows.slice(0, st.rankLimit || 50);
      var html = '<section class="news-feed" data-no-i18n lang="'+t('zh-CN','en')+'">'+
        '<div class="tools ld-news-search"><div class="sbox"><input class="search" id="newsQ" type="search" aria-label="'+
        t('搜索快讯','Search news')+'" placeholder="'+t('搜索快讯、来源或模型','Search stories, sources or models')+'" value="'+esc(st.newsQ || '')+'">'+
        (st.newsQ ? '<button class="sclr news-sclr" data-clr="newsQ" aria-label="'+t('清空','Clear')+'">×</button>' : '')+'</div></div>'+
        '<div class="chips" id="newsCats">'+NEWS_CATS.map(function(c){
          return '<button class="chip'+(cat===c?' on':'')+'" type="button" aria-pressed="'+(cat===c)+'" data-ncat="'+c+'">'+catLabel(c)+'</button>';
        }).join('')+'</div>';
      if (cat === 'x' || cat === 'custom') {
        var newest = rows.reduce(function(last,x){ return Math.max(last,tsOf(x)); },0);
        html += '<div class="x-freshness"><span>'+(cat === 'x' ?
          (newest ? t('最新原帖 · ','Latest post · ')+esc(ago(newest)) : t('等待原帖更新','No recent posts')) :
          t('自定义 RSS 源','RSS subscriptions'))+'</span>'+
          (cat==='custom'?'<button id="newsRss" type="button">'+t('管理订阅','Manage feeds')+'</button>':
            '<button id="xRefresh" type="button">'+t('刷新','Refresh')+'</button>')+'</div>';
      }
      if (!shown.length) {
        html += '<div class="empty"><b>'+t('没有符合的快讯','No stories found')+'</b><p>'+
          (cat==='custom' && !NS.customFeeds.length ? t('添加 RSS 或 Atom 订阅后，快讯会出现在这里。','Add an RSS or Atom feed to read its stories here.') :
          t('试试其他关键词，或下拉刷新。','Try another search or pull down to refresh.'))+'</p></div>';
      } else {
        var promo = !st.newsQ && cat==='all' ? Math.min(3,shown.length) : 0;
        html += '<div class="list ld-news">'+shown.map(function(x,i){
          return teaser(x,i)+(i+1===promo?promotion():'');
        }).join('')+'</div>';
      }
      if (rows.length > shown.length) {
        var count = Math.min(30,rows.length-shown.length);
        html += '<div class="morewrap"><button class="btn sm" id="moreN">'+t('再看 '+count+' 条','Show '+count+' more')+'</button></div>';
      }
      html += '</section>';

      var oldBar = page.querySelector('#newsCats');
      var previousX = oldBar && oldBar.scrollLeft || 0;
      page.innerHTML = html;
      if ($('#newsStore')) $('#newsStore').onclick = function () {
        try { w.Native.openUrl('https://www.haokaxinyao.com/#/pages/sales_index/my_store?mall_id=PPz0PTlF3DIwX49AxPhqKg%3D%3D'); }
        catch (_) { toast(t('暂时无法打开店铺','Could not open the store')); }
      };
      if ($('#newsRss')) $('#newsRss').onclick = customRssSheet;
      bindPhotos(page);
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
        refreshX.disabled = true; refreshX.textContent = t('正在刷新…','Refreshing…');
        var before = remote.filter(isX).map(function (x) { return x.url; });
        C.refresh('news', true).then(function (ok) {
          var count = (s.data && s.data.items || []).filter(function (x) { return isX(x) && before.indexOf(x.url) < 0; }).length;
          refreshX.disabled = false; refreshX.textContent = t('刷新','Refresh');
          if (st.tab === 'news' && st.newsCat === 'x') toast(!ok ? t('更新失败，保留上次的原帖','Unable to refresh. Showing saved posts.') :
            count ? t('已更新 '+count+' 条原帖',count+' new posts') : t('暂无新原帖','No new posts'));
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
        var text = localized(x), url = articleUrl(x.url), post = isX(x);
        var item = {title:text.title, summary:text.summary, src:sourceName(x), url:url, at:tsOf(x), news:x};
        if (!post && url && w.Viewer && w.Viewer.openArticle) {
          w.Viewer.openArticle(item);
          return;
        }
        openSheet('<section class="news-post" data-no-i18n><div class="news-post-meta">'+esc(metaLine(x))+'</div>'+
          '<h2>'+esc(item.title)+'</h2>'+articleImage(x,true)+
          '<div class="nt-bar" id="ntPost"></div><div class="vw-art" id="ntContent">'+
          (item.summary ? mdToHtml(item.summary) : '')+'</div>'+NS.original(x)+
          '<div class="btns">'+(url?'<button class="btn main" id="nOpenExt">'+
          (post?t('去 X 看原帖','Open on X'):t('阅读原文','Read original'))+'</button><button class="btn" id="nCopy">'+
          t('复制链接','Copy link')+'</button>':'')+'<button class="btn" id="cl">'+t('关闭','Close')+'</button></div></section>',function(){
          bindPhotos($('#sheet'));
          if (w.NewsTranslate && text.raw) w.NewsTranslate.mount($('#ntPost'),[$('#sheet h2'),$('#ntContent')],
            {post:true,active:function(){return !$('#sheet').hidden;}});
          if ($('#nOpenExt')) $('#nOpenExt').onclick = function () { openExternal(url); };
          if ($('#nCopy')) $('#nCopy').onclick = function () { if (w.Native && w.Native.copy) w.Native.copy(url); toast(t('已复制原文链接','Link copied')); };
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

    C.on('language',function(){ if (st.tab==='news') render(); });
    return viewNews;
  };

  w.News = NS;
})(window);
