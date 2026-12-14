/* views-workshop.js — 插件工坊独立页：收录 / 社区 / 已安装 三个分段，插件详情页（社区插件带 AI 四段总结），安装 / 更新 / 启用 / 删除。
 * 官方收录来自 workshop.js，已安装来自 mods.js；社区清单 / AI 总结 / 事件推送来自 community.js（没加载时社区分段只显示提示，不报错）。
 * ES2019，面向 Chrome 91 WebView。
 */
(function (w) {
  'use strict';
  var C = w.Core, esc = C.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  function debounce(f, ms) { var t; return function (a) { var self = this; clearTimeout(t); t = setTimeout(function () { f.call(self, a); }, ms); }; }
  /** 社区模块可能还没接进来：所有调用都先过这一层。 */
  function CM() { return w.Community || null; }

  /** 收录项与已装项的关系：不兼容 / 未装 / 已装 / 可更新 */
  function status(entry) {
    if (w.Mods.compat(entry)) return { k: 'incompat', label: '不兼容', cls: '' };
    var m = w.Mods.get(entry.id);
    if (!m) return { k: 'none', label: '下载', cls: 'main' };
    if (w.Mods.cmpVersion(entry.version, m.version) > 0) return { k: 'update', label: '更新', cls: 'main' };
    return { k: 'ok', label: '已安装', cls: '' };
  }
  /** 标题后的小标签：DEMO 仅供体验 */
  function demoTag(x) { return x && x.demo ? ' <span class="mut" style="font-size:11px;border:1px solid currentColor;border-radius:4px;padding:0 4px">DEMO</span>' : ''; }
  /** 适配范围文字：只写了 minApp 就是「x 及以上」，两端都写就是「x – y」，都没写是「不限」 */
  function compatRange(x) {
    if (x.minApp && x.maxApp) return x.minApp + ' – ' + x.maxApp;
    if (x.minApp) return x.minApp + ' 及以上';
    if (x.maxApp) return '最高 ' + x.maxApp;
    return '不限';
  }

  /** 插件是否处于启用状态：主题看 enabledId，效果看 effectId */
  function isActive(m) {
    if (!m) return false;
    if (m.type === 'effect') return w.Mods.effectId === m.id;
    if (m.type === 'pet') return w.Mods.petId === m.id;
    if (m.type === 'background') return w.Mods.backgroundId === m.id;
    return w.Mods.enabledId === m.id;
  }
  /** 按类型开启（传 null 关闭）。主题与效果各自独立。 */
  function setActive(m, on) {
    if (!m) return;
    if (m.type === 'effect') w.Mods.enableEffect(on ? m.id : null);
    else if (m.type === 'pet') w.Mods.enablePet(on ? m.id : null);
    else if (m.type === 'background') w.Mods.enableBackground(on ? m.id : null);
    else w.Mods.enable(on ? m.id : null);
  }

  /** 工坊概况，供更多页入口卡片使用：已装数量、可更新数量、社区收录数量。 */
  w.Workshop = w.Workshop || {};
  w.Workshop.summary = function () {
    var list = w.Workshop.cached ? w.Workshop.cached() : [];
    var updates = list.filter(function (e) { return status(e).k === 'update'; }).length;
    var cm = CM(), cl = cm && cm.cached ? cm.cached() : [];
    return {
      installed: w.Mods.list().length, listed: list.length, updates: updates,
      community: cl.length,
      communityUpdates: cl.filter(function (e) { return status(e).k === 'update'; }).length,
      communityUnread: cm && cm.unreadCount ? cm.unreadCount() : 0
    };
  };

  w.registerWorkshopView = function (A) {
    var page = A.page, toast = A.toast, openSheet = A.openSheet, closeSheet = A.closeSheet;
    var confirmSheet = A.confirmSheet, render = A.render, go = A.go;
    var st = {
      seg: 'list', detail: null, dsrc: 'official', cat: 'all', ccat: 'all', cq: '', evOpen: false, sumTok: 0
    }; // detail: 插件 id；dsrc: 详情来自收录还是社区；cat / ccat: 分类筛选；cq: 社区搜索词

    // ---------- 层级衔接（t43）：列表→详情从右侧推入，详情→列表向右推出，换分段淡入 ----------
    var lastWs = '', lastWsAt = 0, lastWsCls = '';
    /** 同一次切换的「连锁重绘」窗口：render 之后紧跟的 refresh().then(render) / community 事件
     *  会在同一帧到几十毫秒内把根节点整块重建，类必须再给一次，否则这次切换没有可见的进出场。 */
    var NAV_REPLAY_MS = 120;
    function wsNav() {
      var key = st.detail ? 'd:' + st.detail : 'l:' + st.seg;
      var now = Date.now();
      if (key === lastWs) return (now - lastWsAt < NAV_REPLAY_MS) ? lastWsCls : '';
      var prev = lastWs;
      lastWs = key;
      lastWsAt = now;
      lastWsCls = '';
      // 首次进工坊：整页入场归 app.js 的 #page pg-*，这里不挂；列表项 stagger 由 pagelink.css 的
      // #page.pg-fade .row 承担（挂了自己的类也会被下面那条 refresh().then(render) 覆盖掉）。
      if (!prev) return '';
      var wasD = prev.charAt(0) === 'd', isD = key.charAt(0) === 'd';
      if (isD && !wasD) lastWsCls = ' sp-nav sp-push-in';        // 列表 → 详情
      else if (!isD && wasD) lastWsCls = ' sp-nav sp-push-back'; // 详情 → 列表
      else lastWsCls = ' sp-nav sp-fade';                        // 同级：换分段 / 换插件
      return lastWsCls;
    }
    /** 局部重绘（社区列表）不再重播入场 */
    function disarmNav() { lastWsAt = 0; var r = page.querySelector('.sp'); if (r) r.classList.remove('sp-nav'); }
    function entries() { return w.Workshop.cached ? w.Workshop.cached() : []; }
    function cmEntries() { var cm = CM(); return cm && cm.cached ? cm.cached() : []; }
    function catOf(x) { return (x && w.Mods.CATEGORIES[x.category]) ? x.category : 'ui'; }
    function catLabel(x) { return w.Mods.CATEGORIES[catOf(x)]; }
    /** 社区项的分类：不在内置分类表里的归到「其它」，不硬塞进「界面」 */
    function cmCatOf(x) { return (x && w.Mods.CATEGORIES[x.category]) ? x.category : 'other'; }
    function cmCatLabel(k) { return k === 'all' ? '全部' : (w.Mods.CATEGORIES[k] || '其它'); }
    function originLabel(o) { return o === 'live' ? '已联网' : o === 'cache' ? '本地缓存' : o === 'builtin' ? '内置示例' : '未加载'; }

    function catChips() {
      var keys = ['all'].concat(Object.keys(w.Mods.CATEGORIES));
      return '<div class="chips">' + keys.map(function (k) {
        var label = k === 'all' ? '全部' : w.Mods.CATEGORIES[k];
        return '<button class="chip' + (st.cat === k ? ' on' : '') + '" data-cat="' + k + '">' + label + '</button>';
      }).join('') + '</div>';
    }
    function findEntry(id) { return entries().filter(function (e) { return e.id === id; })[0] || null; }
    function findCm(id) { return cmEntries().filter(function (e) { return e.id === id; })[0] || null; }

    // ---------- 动作 ----------
    function doInstall(entry, btn) {
      var before = status(entry).k; // 安装前记录：'none' | 'update' | 'ok'，安装后再算就不对了
      if (btn) { btn.disabled = true; btn.textContent = '下载中…'; }
      w.Workshop.install(entry).then(function (r) {
        if (!r.ok) { toast(r.error); render(); return; }
        var isUpdate = before === 'update';
        // 新装的插件自动启用；正在使用的插件更新后保持启用；其它已装插件的更新不改变当前选择
        var wasActive = isActive(w.Mods.get(r.mod.id));
        if (!isUpdate || wasActive) setActive(r.mod, true);
        toast((isUpdate ? '已更新到 ' : '已安装 ') + r.mod.version);
        render();
      });
    }
    /** 社区插件的安装：走 community.js 的下载与校验。 */
    function doInstallCm(entry, btn) {
      var cm = CM();
      if (!cm) { toast('社区模块还没接上'); return; }
      var before = status(entry).k;
      if (btn) { btn.disabled = true; btn.textContent = '下载中…'; }
      cm.install(entry).then(function (r) {
        if (!r.ok) { toast(r.error); render(); return; }
        var isUpdate = before === 'update';
        var wasActive = isActive(w.Mods.get(r.mod.id));
        if (!isUpdate || wasActive) setActive(r.mod, true);
        toast((isUpdate ? '已更新到 ' : '已安装 ') + r.mod.version);
        render();
      });
    }

    function removeMod(id) {
      var m = w.Mods.get(id); if (!m) return;
      confirmSheet('删除「' + m.name + '」？', '删除', function () { w.Mods.remove(id); toast('已删除'); render(); });
    }

    // ---------- 官方收录列表 ----------
    function listView() {
      var list = entries();
      if (!list.length) {
        return '<div class="empty"><i class="sp-ico">' + (w.Workshop.error ? '!' : '＋') + '</i><b>' + (w.Workshop.error ? '收录列表加载失败' : '还没有收录的插件') + '</b>' +
          '<p>' + esc(w.Workshop.error || '点下面的按钮重新拉一次收录清单。') + '</p>' +
          '<div class="btns"><button class="btn sm" id="wsRef">刷新列表</button></div></div>';
      }
      var shown = st.cat === 'all' ? list : list.filter(function (e) { return catOf(e) === st.cat; });
      if (!shown.length) return catChips() + '<div class="empty"><i class="sp-ico">?</i><b>这个分类下还没有插件</b><p>切回「全部」看看别的分类。</p></div>';
      return catChips() + '<div class="list boxed">' + shown.map(function (e) {
        var s = status(e);
        var btn = s.k === 'ok' ? '<span class="sp-state">已安装</span>'
          : s.k === 'incompat' ? '<span class="sp-state">不兼容</span>'
          : '<button class="btn sm ' + s.cls + '" data-dl="' + esc(e.id) + '">' + s.label + '</button>';
        return '<div class="row sp-row" data-detail="' + esc(e.id) + '">' +
          '<div class="mid"><div class="nm"><span class="nt">' + esc(e.name) + '</span>' + demoTag(e) + ' <span class="sp-meta">v' + esc(e.version) + ' · ' + esc(catLabel(e)) + (e.author ? ' · ' + esc(e.author) : '') + '</span></div>' +
          '<div class="sub">' + esc(e.description || '') + '</div></div>' + btn + '</div>';
      }).join('') + '</div><div class="btns sp-btns-c"><button class="btn sm" id="wsRef">刷新列表</button></div>';
    }

    // ---------- 社区列表 ----------
    function cmRow(e) {
      var s = status(e);
      var btn = s.k === 'ok' ? '<span class="sp-state">已安装</span>'
        : s.k === 'incompat' ? '<span class="sp-state">不兼容</span>'
        : '<button class="btn sm ' + s.cls + '" data-cdl="' + esc(e.id) + '">' + s.label + '</button>';
      // 没有的字段就不渲染：下载量、星标、更新时间都只在源里真的给了才显示
      var meta = ['<span>适配 ' + esc(compatRange(e)) + '</span>'];
      if (e.downloads != null) meta.push('<span>下载 ' + esc(e.downloads) + '</span>');
      if (e.stars != null) meta.push('<span>星标 ' + esc(e.stars) + '</span>');
      if (e.updatedAt) meta.push('<span>更新于 ' + esc(e.updatedAt) + '</span>');
      return '<div class="row sp-row" data-cdetail="' + esc(e.id) + '">' +
        '<div class="mid"><div class="nm"><span class="nt">' + esc(e.name) + '</span>' + demoTag(e) +
        ' <span class="sp-meta">' + (e.version ? 'v' + esc(e.version) + ' · ' : '') + esc(cmCatLabel(cmCatOf(e))) + (e.author ? ' · ' + esc(e.author) : '') + '</span></div>' +
        '<div class="sub">' + esc(e.description || '') + '</div>' +
        '<div class="cm-meta">' + meta.join('') + '</div></div>' + btn + '</div>';
    }
    function cmBody() {
      var cm = CM();
      if (!cm) return '<div class="empty"><i class="sp-ico">!</i><b>社区工坊还没接上</b><p>community.js 没有加载。</p></div>';
      var list = cmEntries();
      if (!list.length) {
        return '<div class="empty"><i class="sp-ico">!</i><b>社区清单还没拉到</b><p>' + esc(cm.error || '点下面的按钮重试；所有镜像都不通时会退回内置示例。') + '</p>' +
          '<div class="btns"><button class="btn sm" id="cmRef">刷新社区</button></div></div>';
      }
      var keys = ['all'];
      list.forEach(function (e) { var k = cmCatOf(e); if (keys.indexOf(k) < 0) keys.push(k); });
      var q = st.cq.trim().toLowerCase();
      var shown = list.filter(function (e) {
        if (st.ccat !== 'all' && cmCatOf(e) !== st.ccat) return false;
        if (!q) return true;
        return (e.name + ' ' + e.id + ' ' + (e.author || '') + ' ' + (e.description || '')).toLowerCase().indexOf(q) >= 0;
      });
      var chips = '<div class="chips">' + keys.map(function (k) {
        return '<button class="chip' + (st.ccat === k ? ' on' : '') + '" data-ccat="' + esc(k) + '">' + esc(cmCatLabel(k)) + '</button>';
      }).join('') + '</div>';
      if (!shown.length) return chips + '<div class="empty"><i class="sp-ico">?</i><b>没有匹配的社区插件</b><p>换个分类，或清空搜索词。</p></div>';
      return chips + '<div class="list boxed">' + shown.map(cmRow).join('') + '</div>' +
        '<div class="btns sp-btns-c"><button class="btn sm" id="cmRef">刷新社区</button></div>';
    }
    function communityView() {
      var cm = CM();
      if (!cm) return '<div class="empty"><i class="sp-ico">!</i><b>社区工坊还没接上</b><p>community.js 没有加载。</p></div>';
      return '<div class="cm-tools"><div class="sbox"><input class="search" id="cmQ" placeholder="搜社区插件：名称 / 作者 / 简介" value="' + esc(st.cq) + '">' +
        (st.cq ? '<button class="sclr" id="cmClr" aria-label="清空">×</button>' : '') + '</div></div>' +
        '<div class="cm-src">来源 ' + esc(cm.repo()) + ' · ' + originLabel(cm.origin) + '<button class="btn sm ghost" id="cmSrc">换源</button></div>' +
        '<div id="cmBody">' + cmBody() + '</div>';
    }

    // ---------- 未读事件条 ----------
    function eventsBar() {
      var cm = CM();
      if (!cm || !cm.events) return '';
      var evs = cm.events();
      if (!evs.length) return '';
      var n = cm.unreadCount();
      var top = evs[0];
      var bar = '<div class="cm-bar"><div class="cm-bar-txt"><b>' + (n ? '有 ' + n + ' 条插件动态' : '插件动态') + '</b>' +
        '<span>' + esc(top.title + '：' + top.body) + '</span></div>' +
        '<button class="btn sm" id="cmEvT">' + (st.evOpen ? '收起' : '查看') + '</button></div>';
      if (!st.evOpen) return bar;
      bar += '<div class="cm-events">' + evs.slice(0, 20).map(function (e) {
        return '<div class="cm-ev ' + esc(e.kind || 'new') + '"><i></i><div><b>' + esc(e.title) + '</b>' +
          (e.unread ? ' <span class="cm-tag">新</span>' : '') +
          '<small>' + esc(e.body) + ' · ' + esc(C.ago(e.at || Date.now())) + '</small></div></div>';
      }).join('') + '</div>' +
        '<div class="btns sp-btns-c"><button class="btn sm" id="cmEvR">全部已读</button><button class="btn sm ghost" id="cmEvC">清空</button></div>';
      return bar;
    }

    function installedView() {
      var list = w.Mods.list();
      if (!list.length) return '<div class="empty"><i class="sp-ico">＋</i><b>还没有安装插件</b><p>在「收录」或「社区」里下载，或粘贴 mod.json 导入。</p></div>';
      return '<div class="list boxed">' + list.map(function (m) {
        var active = isActive(m);
        return '<div class="row sp-row" data-detail="' + esc(m.id) + '">' +
          '<div class="mid"><div class="nm"><span class="nt">' + esc(m.name) + '</span> <span class="sp-meta">v' + esc(m.version) + '</span></div>' +
          '<div class="sub">' + esc(m.description || '') + '</div></div>' +
          (active ? '<span class="sp-state on">使用中</span>' : '') + '</div>';
      }).join('') + '</div><div class="btns sp-btns-c"><button class="btn sm" id="wsImp">粘贴导入</button></div>';
    }

    // ---------- AI 四段总结 ----------
    function sumLoadingHtml() { return '<div class="cm-sum-hd"><span>AI 正在读它的说明</span><small>请稍等</small></div><div class="cm-sum-load"><i></i>正在把 mod.json 和说明交给 AI…</div>'; }
    function sumHtml(res) {
      var head = '<div class="cm-sum-hd"><span>AI 看了它的说明</span><small>' + (res.source === 'ai' ? 'AI 生成' : '本地解读') + (res.cached ? ' · 已缓存' : '') + '</small></div>';
      var body = res.sections.map(function (s) {
        return '<div class="cm-sec"><b>' + esc(s.label) + '</b><p>' + esc(s.text) + '</p></div>';
      }).join('');
      var fb = '<div class="cm-sum-fb">' + (res.source === 'ai' ? '由 AI 依据 mod.json 与说明生成，仅供参考。'
        : 'AI 不可用（' + esc(res.aiError || '没配置密钥') + '），这四段是按清单字段在本地拼出来的。') +
        '<button class="btn sm ghost" id="cmRe">重新生成</button></div>';
      return head + body + fb;
    }
    /** 拉总结并只替换 #cmSum 这一块，不整页重绘（保住滚动位置）。tok 用来丢弃过期的结果。 */
    function loadSummary(entry, force) {
      var cm = CM();
      if (!cm || !entry || !cm.summary) return;
      var tok = ++st.sumTok;
      cm.summary(entry, { force: !!force }).then(function (res) {
        if (tok !== st.sumTok) return;
        var box = $('#cmSum'); if (!box) return;
        box.innerHTML = sumHtml(res);
        box.classList.add('cm-in');
      }, function (e) {
        if (tok !== st.sumTok) return;
        var box = $('#cmSum'); if (!box) return;
        box.innerHTML = '<div class="cm-sum-fb">总结失败：' + esc((e && e.message) || e) + '</div>';
      });
    }

    // ---------- 详情 ----------
    function detailView(id, src) {
      var isCm = src === 'community';
      var entry = isCm ? findCm(id) : findEntry(id);
      var m = w.Mods.get(id);
      var info = entry || m; // 收录信息优先，否则用已装清单
      if (!info) return '<div class="empty"><i class="sp-ico">?</i><b>找不到这个插件</b><p>清单可能已经刷新过了。</p></div>';
      var s = entry ? status(entry) : { k: 'ok' };
      var on = isActive(m);
      var rows = '<div class="kv"><span>分类</span><span>' + esc(isCm ? cmCatLabel(cmCatOf(entry || m)) : w.Mods.CATEGORIES[catOf(info)]) + '</span></div>' +
        '<div class="kv"><span>版本</span><span>' + esc(info.version) + (m && entry && s.k === 'update' ? ' <span class="mut" style="font-size:12px">（已装 ' + esc(m.version) + '）</span>' : '') + '</span></div>' +
        (entry ? '<div class="kv"><span>适配 App</span><span>' + esc(compatRange(entry)) + '</span></div>' : '') +
        (info.author ? '<div class="kv"><span>作者</span><span>' + esc(info.author) + '</span></div>' : '') +
        (isCm && entry && entry.downloads != null ? '<div class="kv"><span>下载量</span><span>' + esc(entry.downloads) + '</span></div>' : '') +
        (isCm && entry && entry.stars != null ? '<div class="kv"><span>星标</span><span>' + esc(entry.stars) + '</span></div>' : '') +
        (isCm && entry && entry.updatedAt ? '<div class="kv"><span>更新时间</span><span>' + esc(entry.updatedAt) + '</span></div>' : '') +
        '<div class="kv"><span>状态</span><span>' + (m ? (on ? '已安装 · 使用中' : '已安装') : (s.k === 'incompat' ? '不兼容当前 App' : '未安装')) + '</span></div>';
      var btns = '';
      if (!m && s.k === 'incompat') btns += '<button class="btn" disabled>不兼容</button>';
      else if (!m) btns += '<button class="btn main" id="dDl">下载安装</button>';
      if (m && s.k === 'update') btns += '<button class="btn main" id="dDl">更新到 ' + esc(entry.version) + '</button>';
      var kind = m ? m.type : '';
      var onLabel = kind === 'effect' ? '开启效果' : kind === 'pet' ? '开启宠物' : kind === 'background' ? '使用此背景' : '启用';
      var offLabel = kind === 'effect' ? '关闭效果' : kind === 'pet' ? '关闭宠物' : kind === 'background' ? '取消背景' : '恢复默认配色';
      if (m && !on) btns += '<button class="btn" id="dOn">' + onLabel + '</button>';
      if (m && on) btns += '<button class="btn" id="dOff">' + offLabel + '</button>';
      if (m) btns += '<button class="btn ghost" id="dRm">删除</button>';
      var sum = isCm && entry ? '<div class="cm-sum" id="cmSum">' + sumLoadingHtml() + '</div>' : '';
      return '<div class="card"><h3>' + esc(info.name) + demoTag(info) + '</h3><p>' + esc(info.description || '暂无简介') + '</p></div>' +
        '<div class="card"><div class="sec">基本信息</div>' + rows +
        '<div class="btns">' + btns + '</div></div>' + sum;
    }

    // ---------- 页面 ----------
    function viewWorkshop() {
      if (st.detail) {
        page.innerHTML = '<div class="sp sp-page' + wsNav() + '"><div class="sp-back"><button class="btn sm ghost" id="back">‹ 返回工坊</button><b>插件详情</b></div>' + detailView(st.detail, st.dsrc) + '</div>';
        bindDetail(st.detail, st.dsrc);
        if (st.dsrc === 'community') { var en = findCm(st.detail); if (en) loadSummary(en, false); }
        return;
      }
      page.innerHTML = '<div class="sp sp-page' + wsNav() + '"><div class="seg-wrap"><div class="seg"><button data-seg="list" class="' + (st.seg === 'list' ? 'on' : '') + '">收录</button>' +
        '<button data-seg="community" class="' + (st.seg === 'community' ? 'on' : '') + '">社区</button>' +
        '<button data-seg="installed" class="' + (st.seg === 'installed' ? 'on' : '') + '">已安装</button></div></div>' +
        eventsBar() +
        (st.seg === 'list' ? listView() : st.seg === 'community' ? communityView() : installedView()) + '</div>';
      page.onclick = function (e) {
        var seg = e.target.closest('[data-seg]');
        if (seg) { st.seg = seg.getAttribute('data-seg'); render(); return; }
        var chip = e.target.closest('[data-cat]');
        if (chip) { st.cat = chip.getAttribute('data-cat'); render(); return; }
        var cchip = e.target.closest('[data-ccat]');
        if (cchip) {
          st.ccat = cchip.getAttribute('data-ccat');
          var body = $('#cmBody');
          if (body) { disarmNav(); body.innerHTML = cmBody(); } else render();
          return;
        }
        var dl = e.target.closest('[data-dl]');
        if (dl) { var en = findEntry(dl.getAttribute('data-dl')); if (en) doInstall(en, dl); return; }
        var cdl = e.target.closest('[data-cdl]');
        if (cdl) { var ce = findCm(cdl.getAttribute('data-cdl')); if (ce) doInstallCm(ce, cdl); return; }
        if (e.target.closest('#wsRef')) {
          toast('正在刷新…');
          w.Workshop.refresh().then(function () { toast('列表已更新'); render(); }, function (err) { toast('刷新失败：' + (err.message || err)); render(); });
          return;
        }
        if (e.target.closest('#cmRef')) {
          var cm = CM(); if (!cm) return;
          toast('正在刷新社区…');
          cm.refresh().then(function () { toast('社区清单已更新'); render(); }, function () { render(); });
          return;
        }
        if (e.target.closest('#cmSrc')) { sourceSheet(); return; }
        if (e.target.closest('#cmClr')) { st.cq = ''; render(); return; }
        if (e.target.closest('#cmEvT')) { st.evOpen = !st.evOpen; render(); return; }
        if (e.target.closest('#cmEvR')) { var c1 = CM(); if (c1) { c1.markRead(); toast('已全部标为已读'); } render(); return; }
        if (e.target.closest('#cmEvC')) { var c2 = CM(); if (c2) c2.clearEvents(); st.evOpen = false; render(); return; }
        if (e.target.closest('#wsImp')) { importSheet(); return; }
        var row = e.target.closest('[data-detail]');
        if (row) { st.detail = row.getAttribute('data-detail'); st.dsrc = 'official'; render(); return; }
        var crow = e.target.closest('[data-cdetail]');
        if (crow) { st.detail = crow.getAttribute('data-cdetail'); st.dsrc = 'community'; render(); }
      };
      // 社区搜索：只重绘列表那一块，输入框保持焦点
      var q = $('#cmQ');
      if (q) q.addEventListener('input', debounce(function (e) {
        st.cq = e.target.value || '';
        var body = $('#cmBody'); if (body) { disarmNav(); body.innerHTML = cmBody(); }
      }, 200));
      if (!w.Workshop.tried && !w.Workshop.loading) {
        w.Workshop.tried = true;
        w.Workshop.refresh().then(function () { render(); }, function () { render(); });
      }
      if (st.seg === 'community') {
        var cm2 = CM();
        if (cm2 && !cm2.list && !cm2.loading && !cm2.tried) {
          cm2.tried = true;
          cm2.refresh().then(function () { render(); }, function () { render(); });
        }
      }
    }

    function bindDetail(id, src) {
      var isCm = src === 'community';
      var entry = isCm ? findCm(id) : findEntry(id);
      page.onclick = function (e) {
        if (e.target.closest('#back')) { st.detail = null; render(); return; }
        if (e.target.closest('#dDl') && entry) { if (isCm) doInstallCm(entry, e.target.closest('#dDl')); else doInstall(entry, e.target.closest('#dDl')); return; }
        var mm = w.Mods.get(id) || {};
        var on1 = mm.type === 'effect' ? '已开启效果' : mm.type === 'pet' ? '已开启宠物' : mm.type === 'background' ? '已应用背景' : '已启用';
        var off1 = mm.type === 'effect' ? '已关闭效果' : mm.type === 'pet' ? '已关闭宠物' : mm.type === 'background' ? '已取消背景' : '已恢复默认配色';
        if (e.target.closest('#dOn')) { setActive(mm, true); toast(on1); render(); return; }
        if (e.target.closest('#dOff')) { setActive(mm, false); toast(off1); render(); return; }
        if (e.target.closest('#dRm')) { removeMod(id); return; }
        if (e.target.closest('#cmRe') && entry) {
          var box = $('#cmSum'); if (box) { box.classList.remove('cm-in'); box.innerHTML = sumLoadingHtml(); }
          loadSummary(entry, true);
        }
      };
    }

    /** 社区来源设置：仓库 owner/repo 或完整网址 + 分支，保存后立刻重新拉清单。 */
    function sourceSheet() {
      var cm = CM(); if (!cm) return;
      openSheet('<div class="sp sp-sheet"><h2>社区来源</h2><p class="sp-sub">社区清单读自 GitHub 仓库里的 community/index.json。填 owner/repo 或仓库网址都行。</p>' +
        '<label class="fld"><span>仓库</span><input id="cmRepo" value="' + esc(C.settings.communityRepo || cm.repo()) + '" placeholder="owner/repo"></label>' +
        '<label class="fld"><span>分支</span><input id="cmBranch" value="' + esc(C.settings.communityBranch || 'main') + '" placeholder="main"></label>' +
        '<div class="btns"><button class="btn main" id="cmSrcOk">保存并刷新</button><button class="btn" id="cl">取消</button></div></div>', function () {
        $('#cmSrcOk').onclick = function () {
          var r = $('#cmRepo').value, b = $('#cmBranch').value;
          closeSheet(); toast('正在换源…');
          cm.setRepo(r, b).then(function () { toast('社区来源已更新'); render(); }, function () { render(); });
        };
        $('#cl').onclick = closeSheet;
      });
    }

    function importSheet() {
      openSheet('<div class="sp sp-sheet"><h2>粘贴导入</h2><p class="sp-sub">粘贴插件的 mod.json 内容：</p>' +
        '<textarea class="cfg-box" id="wsTxt" rows="8" placeholder="粘贴 mod.json 内容"></textarea>' +
        '<div class="btns"><button class="btn main" id="wsOk">导入并启用</button><button class="btn" id="cl">取消</button></div></div>', function () {
        $('#wsOk').onclick = function () {
          var r = w.Mods.install($('#wsTxt').value);
          if (!r.ok) { toast('导入失败：' + r.error); return; }
          setActive(r.mod, true); closeSheet(); toast('已导入并启用「' + r.mod.name + '」'); render();
        };
        $('#cl').onclick = closeSheet;
      });
    }

    // 社区数据回来 / 有新推送时，只有当前真的停在工坊页才重绘
    C.on('community', function () { if (page.querySelector('[data-seg]')) render(); });
    C.on('community-push', function () { if (page.querySelector('[data-seg]')) render(); });

    return {
      view: viewWorkshop,
      reset: function () { st.detail = null; st.dsrc = 'official'; st.seg = 'list'; st.evOpen = false; st.sumTok++; lastWs = ''; lastWsAt = 0; lastWsCls = ''; }
    };
  };
})(window);
