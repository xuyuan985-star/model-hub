/* views-workshop.js — 统一插件工坊，AI 工作插件与 App 插件共用入口。App 插件包含收录 / 社区 / 已安装 三个分段，插件详情页（社区插件带 AI 四段总结），安装 / 更新 / 启用 / 删除。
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
    if (!m) return { k:'none',label:w.Workshop.local(entry) ? '安装' : '下载',cls:'main' };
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
    var $ = function(s,r){
      if(r)return r.querySelector(s);
      if(/^#(cmRepo|cmBranch|cmSrcOk|cl|wsTxt|wsOk)$/.test(s))return document.querySelector('#sheet '+s);
      return page.querySelector(s);
    };
    var confirmSheet = A.confirmSheet, render = A.render, go = A.go;
    var st = {
      scope:'work',workQuery:'',workFilter:'all',workCat:'all',appQuery:'',seg: 'list', detail: null, dsrc: 'official', cat: 'all', ccat: 'all', cq: '', evOpen: false, sumTok: 0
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
    function catOf(x) {
      return x && Object.prototype.hasOwnProperty.call(w.Mods.CATEGORIES,x.category) ? x.category : 'other';
    }
    function catLabel(x) { return cmCatLabel(catOf(x)); }
    function cmCatOf(x) { return catOf(x); }
    function cmCatLabel(k) { return k === 'all' ? '全部' : w.Mods.CATEGORIES[k] || '其他'; }
    var badges = {'ocean-blue':'双色主题','rose-ink':'双色主题','hall-podium':'榜单效果','palace':'背景','desktop-pet':'应用内桌宠'};
    function appMatches(e) {
      if(st.cat!=='all' && st.cat!==catOf(e))return false;
      return [e.id,e.name,e.author,e.description,catLabel(e),badges[e.id]].join(' ').toLowerCase().includes(st.appQuery.trim().toLowerCase());
    }
    function appListing(){
      var content=st.seg==='installed'?installedView():listView();
      return '<input type="search" class="ws-query" id="appQuery" maxlength="90" placeholder="搜索插件、作者或功能" aria-label="搜索 App 插件" value="'+esc(st.appQuery)+'"><div id="appResults">'+content+'</div>';
    }
    function originLabel(o) { return o === 'live' ? '已联网' : o === 'cache' ? '本地缓存' : o === 'builtin' ? '内置示例' : '未加载'; }

    function catChips() {
      var keys = ['all'].concat(Object.keys(w.Mods.CATEGORIES),['other']);
      return '<div class="chips">' + keys.map(function (k) {
        var label = cmCatLabel(k);
        return '<button class="chip' + (st.cat === k ? ' on' : '') + '" data-cat="' + k + '">' + label + '</button>';
      }).join('') + '</div>';
    }
    function findEntry(id) { return entries().filter(function (e) { return e.id === id; })[0] || null; }
    function findCm(id) { return cmEntries().filter(function (e) { return e.id === id; })[0] || null; }

    // ---------- 动作 ----------
    function doInstall(entry, btn) {
      var before = status(entry).k; // 安装前记录：'none' | 'update' | 'ok'，安装后再算就不对了
      if (btn) { btn.disabled = true; btn.textContent = w.Workshop.local(entry) ? '安装中…' : '下载中…'; }
      Promise.resolve().then(function(){return w.Workshop.install(entry);}).then(function (r) {
        if (!r.ok) { toast(r.error); render(); return; }
        var isUpdate = before === 'update';
        // 更新保留开关，Mods.install 已重新应用当前配色。
        if (!isUpdate) setActive(r.mod, true);
        toast((isUpdate ? '已更新到 ' : '已安装 ') + r.mod.version);
        render();
      }).catch(function () {
        toast('安装未完成，请检查插件来源和本机存储后重试');
        if (btn && btn.isConnected) render();
      });
    }
    /** 社区插件的安装：走 community.js 的下载与校验。 */
    function doInstallCm(entry, btn) {
      var cm = CM();
      if (!cm) { toast('社区模块还没接上'); return; }
      var before = status(entry).k;
      if (btn) { btn.disabled = true; btn.textContent = '下载中…'; }
      Promise.resolve().then(function(){return cm.install(entry);}).then(function (r) {
        if (!r.ok) { toast(r.error); render(); return; }
        var isUpdate = before === 'update';
        if (!isUpdate) setActive(r.mod, true);
        toast((isUpdate ? '已更新到 ' : '已安装 ') + r.mod.version);
        render();
      }).catch(function () {
        toast('安装未完成，请检查插件来源和本机存储后重试');
        if (btn && btn.isConnected) render();
      });
    }

    function removeMod(id) {
      var m = w.Mods.get(id); if (!m) return;
      confirmSheet('删除「' + m.name + '」？', '删除', function () { w.Mods.remove(id); toast('已删除'); render(); });
    }

    // ---------- 官方收录列表 ----------
    function icon(e) {
      var known = Object.prototype.hasOwnProperty.call(badges,e.id);
      return '<span class="ws-art art-'+(known ? e.id : 'custom')+'" aria-hidden="true">'+
        (known ? '' : esc(Array.from(e.name || e.id)[0]))+'</span>';
    }
    function appRow(e, installed) {
      var m = w.Mods.get(e.id), active = isActive(m);
      var label = Object.prototype.hasOwnProperty.call(badges,e.id) ? badges[e.id] : catLabel(e);
      var s = status(installed ? findEntry(e.id) || e : e);
      var action = '';
      if (s.k === 'update' || s.k === 'none') {
        action = '<button class="ws-get" aria-label="'+s.label+esc(e.name)+'" data-dl="'+esc(e.id)+'">'+s.label+'</button>';
      } else if (m && !w.Mods.compat(m)) {
        action = '<button class="ws-get" aria-label="'+(active?'停用':'启用')+esc(e.name)+'" data-switch="'+esc(e.id)+'" aria-pressed="'+active+'">'+(active?'使用中':'启用')+'</button>';
      } else action = '<span class="sp-state">不兼容</span>';
      return '<div class="ws-entry"><button class="ws-about" data-detail="'+esc(e.id)+'">'+icon(e)+
        '<span class="ws-copy"><b>'+esc(e.name)+demoTag(e)+'</b><small>'+esc(label)+
        ' · v'+esc(e.version)+(active && s.k==='update'?' · 使用中':'')+'</small></span></button>'+action+'</div>';
    }
    function listView() {
      var list = entries();
      if (!list.length) {
        return '<div class="empty"><i class="sp-ico">' + (w.Workshop.error ? '!' : '＋') + '</i><b>' + (w.Workshop.error ? '收录列表加载失败' : '还没有收录的插件') + '</b>' +
          '<p>' + esc(w.Workshop.error || '点下面的按钮重新拉一次收录清单。') + '</p>' +
          '<div class="btns"><button class="btn sm" id="wsRef">刷新列表</button></div></div>';
      }
      var shown = list.filter(appMatches);
      if (!shown.length) return catChips() + '<div class="empty"><i class="sp-ico">?</i><b>没有匹配的插件</b><p>试试其他分类或调整搜索词。</p></div>';
      return catChips() + '<div class="ws-entries">' + shown.map(function(e){return appRow(e,false);}).join('') +
        '</div><div class="ws-reload"><span>'+(shown.some(w.Workshop.local) ? '内置插件可离线安装' : '收录插件')+
        '</span><button id="wsRef">刷新列表</button></div>';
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
      if (!keys.includes(st.ccat)) st.ccat='all';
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
      var footer = '<div class="btns sp-btns-c"><button class="btn sm" id="wsImp">粘贴导入</button></div>';
      if (!list.length) return '<p class="ws-blank">还没有安装插件，可从收录或社区选择。</p>' + footer;
      list=list.filter(appMatches);
      return catChips() + (list.length ? '<div class="ws-entries">' + list.map(function(m){return appRow(m,true);}).join('') +
        '</div>' : '<p class="ws-blank">没有匹配的已安装插件</p>') + footer;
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
      var info = m && (!entry || w.Mods.cmpVersion(m.version,entry.version)>0 || (st.seg==='installed' && m.version===entry.version)) ? m : entry;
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
      var blocked = m && w.Mods.compat(m);
      if (m && on && m.type === 'pet' && document.getElementById('buddyPet')) {
        rows += '<p>人格桌宠正在陪伴你。关闭「应用内桌宠」后，鲸鱼娘会自动回来。</p>';
      }
      if (!m && s.k === 'incompat') btns += '<button class="btn" disabled>不兼容</button>';
      else if (!m) btns += '<button class="btn main" id="dDl">'+(!isCm && w.Workshop.local(entry)?'安装并启用':'下载安装')+'</button>';
      if (m && s.k === 'update') btns += '<button class="btn main" id="dDl">更新到 ' + esc(entry.version) + '</button>';
      var kind = m ? m.type : '';
      var onLabel = kind === 'effect' ? '开启效果' : kind === 'pet' ? '开启宠物' : kind === 'background' ? '使用此背景' : '启用';
      var offLabel = kind === 'effect' ? '关闭效果' : kind === 'pet' ? '关闭宠物' : kind === 'background' ? '取消背景' : '恢复默认配色';
      if (blocked) rows += '<p>'+esc(blocked)+'</p>';
      if (m && !on && !blocked) btns += '<button class="btn" id="dOn">' + onLabel + '</button>';
      if (m && on) btns += '<button class="btn" id="dOff">' + offLabel + '</button>';
      if (m) btns += '<button class="btn ghost" id="dRm">删除</button>';
      var sum = isCm && entry ? '<div class="cm-sum" id="cmSum">' + sumLoadingHtml() + '</div>' : '';
      return '<div class="card"><div class="ws-identity">'+icon(info)+'<h3>' + esc(info.name) + demoTag(info) + '</h3></div><p>' + esc(info.description || '暂无简介') + '</p></div>' +
        '<div class="card"><div class="sec">基本信息</div>' + rows +
        '<div class="btns">' + btns + '</div></div>' + sum;
    }

    // ---------- 页面 ----------
    function scopes(){
      var heading=A.insert?'':'<div class="ws-heading"><button data-ws-home aria-label="返回">‹</button><b>插件工坊</b></div>';
      return heading+'<div class="ws-scopes">'+[['work','AI 工作插件'],['app','App 插件']].map(function(t){
        return '<button data-scope="'+t[0]+'" aria-pressed="'+(st.scope===t[0])+'">'+t[1]+'</button>';
      }).join('')+'</div>';
    }
    function switchScope(e){
      if(e.target.closest('[data-ws-home]')){if(w.AppRouter)w.AppRouter.backFromWorkshop();else go('mine');return true;}
      var target=e.target.closest('[data-scope]');if(!target)return false;
      if (st.scope === target.dataset.scope) return true;
      st.scope=target.dataset.scope;st.detail=null;st.sumTok++;render();
      w.PageMotion.enter(page.querySelector('.ws-content'),st.scope==='app'?1:-1,true);
      return true;
    }
    var workCats={all:'全部分类',search:'搜索与知识',creative:'图像与影音',usage:'用量与费用',chat:'会话与记忆',link:'设备与连接',productivity:'办公与开发',other:'其他'};
    var hints=[
      ['usage',/用量|余额|费用|单价|额度|预算|计费|花费/],
      ['creative',/语音|图片|生图|文生图|画图|视频|音色|图层|speech|绘画|绘图|音乐|图像/i],
      ['search',/知识|搜索|检索|引用管理|search|网页抓取|科研|简报/i],
      ['chat',/会话|聊天|记忆|上下文|对话|回复|提示词|压缩|文体|归档|审查|接着|迁移/],
      ['link',/连接|互联|同步|网关|桥|远程|局域|渠道|供应商|adb|ssh|mcp|操控|浏览器|中转|本地模型|直连/i],
      ['productivity',/工作|技能|项目|任务|办公|开发|文档|文[字本]|日志|代码|造书|json|打印|答题|编辑器|jetbrains|vscode/i]
    ];
    function workCategory(p){
      if(p.category && p.category!=='all')return Object.prototype.hasOwnProperty.call(workCats,p.category)?p.category:'other';
      var title=p.title||p.name, detail=[p.desc,p.name,p.actions.map(function(a){return a.label;}).join(' ')].join(' ');
      var hit=hints.find(function(h){return h[1].test(title);})||hints.find(function(h){return h[1].test(detail);});
      return hit?hit[0]:'other';
    }
    function workRows(inventory,bundled){
      var q=st.workQuery.trim().toLowerCase();
      var list=inventory.items.filter(function(p){
        if(st.workFilter==='installed'&&!p.bundle)return false;
        if(st.workFilter==='actions'&&!p.actions.length)return false;
        var cat=workCategory(p);
        if(st.workCat!=='all'&&st.workCat!==cat)return false;
        return !q||[workCats[cat],p.title,p.desc,p.name,p.actions.map(function(a){return a.label+' '+a.key;}).join(' ')].join(' ').toLowerCase().includes(q);
      });
      if(!list.length)return '<p class="ws-blank">'+(!inventory.running&&st.workFilter!=='all'?'启动服务即可读取本机已安装插件。':'没有匹配的插件。')+' <button data-clearfilters>清除筛选</button></p>';
      return list.map(function(p){
        var b=p.bundle;
        function btn(action,label){
          return '<button data-plugin-op="'+action+'" data-plugin-name="'+esc(p.name)+'" '+(inventory.busy?'disabled':'')+'>'+label+'</button>';
        }
        var detail=b?(b.enabled?'已启用':'已停用')+(b.version?' · '+b.version:''):p.local?'内置':p.spec;
        var options=!bundled?'<small>当前安装包仅可浏览</small>':b?(b.readOnly?'<small>系统管理</small>':btn(b.enabled?'disable':'enable',b.enabled?'停用':'启用')+
          (b.removable?btn('remove','卸载'):'')):btn(p.local?'local':'install',p.local?'安装并启用':'安装');
        return '<section class="ws-package"><div><b>'+esc(p.title)+'</b><small>'+workCats[workCategory(p)]+' · '+esc(detail)+'</small></div>'+
          '<p>'+esc(p.desc||'暂无说明')+'</p><div class="ws-ops">'+options+'</div>'+
          p.actions.map(function(a){return '<div class="ws-act-wrap"><button class="ws-act" data-use="'+esc(a.key)+'">在对话里使用 · '+esc(a.label)+'　›</button>'+(bundled?'<div class="ws-subacts"><button type="button" class="ws-subact" data-ws-run="'+esc(a.key)+'">直接运行</button><button type="button" class="ws-subact" data-ws-chip="'+esc(a.key)+'">带入对话</button></div>':'')+'</div>';}).join('')+
          '</section>';
      }).join('');
    }
    function workView(){
      var api=w.Workbench,loading=api.restoreInventory(),inv=api.inventory(),s=api.state();
      if(!inv.running)st.workFilter='all';
      function statusText(){
        return inv.running?'运行中 · '+inv.count+' 个已安装 · '+inv.actions+' 个可调用动作':s.bundled?'未启动 · 浏览目录无需安装':'当前版本仅可浏览';
      }
      var status=loading?'正在读取本机插件…':statusText();
      page.innerHTML='<div class="sp sp-page ws-main">'+scopes()+
        '<div class="ws-content"><section class="ws-service"><div><b>本机插件服务</b><p>'+esc(status)+'</p></div>'+
        (s.bundled?'<button data-plugin-op="'+(inv.running?'stop':'start')+'">'+(inv.running?'停止':'启动')+'</button>':'')+'</section>'+
        '<input class="ws-query" type="search" maxlength="90" value="'+esc(st.workQuery)+'" placeholder="搜索名称、功能或动作" aria-label="搜索工作插件">'+
        '<div class="ws-filters">'+[['all','全部 '+inv.items.length],['installed','已安装'],['actions','可调用']].map(function(x){
          return '<button data-wfilter="'+x[0]+'" '+(!inv.running&&x[0]!=='all'?'disabled title="请先启动服务" ':'')+'aria-pressed="'+(x[0]===st.workFilter)+'">'+x[1]+'</button>';
        }).join('')+(inv.running?'<button data-plugin-op="refresh">刷新</button>':'')+'</div>'+
        '<div class="ws-categories" aria-label="功能分类">'+Object.keys(workCats).map(function(k){
          return '<button data-wcat="'+k+'" aria-pressed="'+(k===st.workCat)+'">'+workCats[k]+'</button>';
        }).join('')+'</div>'+
        '<p class="ws-state" role="status">'+(inv.busy?'正在处理插件…':'')+'</p><div class="ws-list">'+workRows(inv,s.bundled)+'</div></div></div>';
      var input=page.querySelector('.ws-query');
      if(loading){
        var done=function(error){
          if(!input.isConnected||page.querySelector('.ws-query')!==input)return;
          inv=api.inventory();
          page.querySelector('.ws-service p').textContent=statusText();
          page.querySelector('.ws-state').textContent=error?'插件列表未读到，请点刷新重试':'';
          page.querySelector('.ws-list').innerHTML=workRows(inv,s.bundled);
        };
        loading.then(function(){done(false);},function(){done(true);});
      }
      input.oninput=function(){st.workQuery=input.value;page.querySelector('.ws-list').innerHTML=workRows(inv,s.bundled);};
      page.onclick=async function(e){
        if(switchScope(e))return;
        if(e.target.closest('[data-clearfilters]')){st.workFilter=st.workCat='all';st.workQuery='';workView();return;}
        var cat=e.target.closest('[data-wcat]');
        if(cat){
          if(st.workCat===cat.dataset.wcat)return;
          st.workCat=cat.dataset.wcat;
          page.querySelectorAll('[data-wcat]').forEach(function(b){b.setAttribute('aria-pressed',String(cat===b));});
          page.querySelector('.ws-list').innerHTML=workRows(inv,s.bundled);return;
        }
        var f=e.target.closest('[data-wfilter]');
        if(f){
          if(st.workFilter===f.dataset.wfilter)return;
          st.workFilter=f.dataset.wfilter;
          page.querySelectorAll('[data-wfilter]').forEach(function(b){b.setAttribute('aria-pressed',String(f===b));});
          var list=page.querySelector('.ws-list');list.innerHTML=workRows(inv,s.bundled);
          w.PageMotion.enter(list,0,true);return;
        }
        var use=e.target.closest('[data-use]');
        if(use){
          var action=use.dataset.use;
          var text='请使用插件动作 '+action+' 处理下面的内容：\n';
          if(A.insert)A.insert(text);else w.Chat.open({pluginPrompt:text});
          return;
        }
        var b=e.target.closest('[data-plugin-op]');if(!b)return;
        if(!s.bundled)return toast('请使用含本机运行环境的版本');
        var key=b.dataset.pluginOp,name=b.dataset.pluginName||'',item=inv.items.find(function(p){return p.name===name;});
        var titles={local:'安装并启用',install:'安装',remove:'卸载',enable:'启用',disable:'停用',start:'启动服务',stop:'停止服务'};
        var warn=!s.ready?'首次展开运行环境请预留 1.6 GB。':'';
        if(key==='install')warn+='安装后默认停用。第三方插件可执行代码，请核对来源。';
        if(key==='enable')warn+='启用后可在本机运行插件代码，请确认来源可信。';
        if(key==='local')warn+='将重启本机插件服务。';
        if(key==='remove')warn+='将从本机移除此插件。';
        if(warn||key==='stop'){
          confirmSheet(titles[key]+(item?'「'+item.title+'」':'')+'？ '+warn,titles[key],runAction);
        }else await runAction();
        async function runAction(){
          if(!b.isConnected || b.disabled || st.scope!=='work')return;
          var signal=page.querySelector('.ws-state');
          signal.textContent='正在处理，请稍候…';b.disabled=true;
          var interval=setInterval(function(){if(signal.isConnected)signal.textContent=api.state().phase||'正在处理插件…';},800);
          try{
            await api.manage(key,name);
            if(key==='install'||key==='local')st.workFilter='installed';
            toast(key==='install'?'已安装，启用后才会运行':'插件状态已更新');
          }catch(err){toast(err && err.message || '操作失败，请检查本机服务后重试');}
          finally{
            clearInterval(interval);
            if(page.querySelector('.ws-main')&&st.scope==='work')render();
          }
        }
      };
    }

    function viewWorkshop() {
      if(st.scope==='work'&&w.Workbench)return workView();
      if (st.detail) {
        page.innerHTML = '<div class="sp sp-page ws-app' + wsNav() + '"><div class="sp-back"><button class="btn sm ghost" id="back">‹ 返回工坊</button><b>插件详情</b></div>' + detailView(st.detail, st.dsrc) + '</div>';
        bindDetail(st.detail, st.dsrc);
        if (st.dsrc === 'community') { var en = findCm(st.detail); if (en) loadSummary(en, false); }
        return;
      }
      page.innerHTML = '<div class="sp sp-page ws-app' + wsNav() + '">' + scopes() + '<div class="ws-content"><div class="seg-wrap"><div class="seg"><button data-seg="list" class="' + (st.seg === 'list' ? 'on' : '') + '">收录</button>' +
        '<button data-seg="community" class="' + (st.seg === 'community' ? 'on' : '') + '">社区</button>' +
        '<button data-seg="installed" class="' + (st.seg === 'installed' ? 'on' : '') + '">已安装</button></div></div>' +
        eventsBar() +
        (st.seg === 'community' ? communityView() : appListing()) + '</div></div>';
      page.onclick = function (e) {
        if(switchScope(e))return;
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
        var toggle = e.target.closest('[data-switch]');
        if (toggle) {
          var mod = w.Mods.get(toggle.dataset.switch);
          if (mod && !w.Mods.compat(mod)) {
            var off = isActive(mod);
            setActive(mod,!off);
            toast((off?'已停用':'已启用')+'「'+mod.name+'」');
            render();
          }
          return;
        }
        var dl = e.target.closest('[data-dl]');
        if (dl) { var en = findEntry(dl.getAttribute('data-dl')); if (en) doInstall(en, dl); else toast('插件列表已变化，请刷新'); return; }
        var cdl = e.target.closest('[data-cdl]');
        if (cdl) { var ce = findCm(cdl.getAttribute('data-cdl')); if (ce) doInstallCm(ce, cdl); else toast('插件列表已变化，请刷新'); return; }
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
      var appQuery = $('#appQuery');
      if(appQuery)appQuery.oninput=function(){
        st.appQuery=appQuery.value;
        $('#appResults').innerHTML=st.seg==='installed'?installedView():listView();
      };
      // 社区搜索：只重绘列表那一块，输入框保持焦点
      var q = $('#cmQ');
      if (q) q.addEventListener('input', debounce(function (e) {
        st.cq = e.target.value || '';
        var body = $('#cmBody'); if (body) { disarmNav(); body.innerHTML = cmBody(); }
      }, 200));
      if (!w.Workshop.tried && !w.Workshop.loading) {
        w.Workshop.tried = true;
        w.Workshop.refresh().then(function () {
          var target = $('#appResults');
          if (target && st.scope==='app' && st.seg==='list' && !st.detail) target.innerHTML=listView();
        }, function () { if (!entries().length && $('#appResults')) render(); });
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
        if (e.target.closest('#dOn') && !w.Mods.compat(mm)) { setActive(mm, true); toast(on1); render(); return; }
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

    function findWorkAction(key){
      try{
        var inv=w.Workbench?w.Workbench.inventory():null;
        var items=inv&&inv.items||[];
        for(var i=0;i<items.length;i++){
          var acts=items[i].actions||[];
          for(var j=0;j<acts.length;j++)if(acts[j]&&acts[j].key===key)return acts[j];
        }
      }catch(e){}
      return null;
    }
    function bridgeReq(op,args,timeoutMs){
      if(typeof w.workRequest==='function')return w.workRequest(op,args,timeoutMs);
      return Promise.reject(new Error('本机请求通道未就绪'));
    }
    function ensurePluginService(){
      if(!w.Workbench)return Promise.reject(new Error('本机插件模块未加载'));
      var stNow=w.Workbench.state();
      if(!stNow.bundled)return Promise.reject(new Error('当前安装包不含本机运行环境，无法直接运行插件'));
      if(w.Workbench.inventory().running)return Promise.resolve();
      return w.Workbench.manage('start','');
    }
    function invokeAction(a,text){
      return ensurePluginService().then(function(){
        return bridgeReq('plugin_invoke',{key:a.key,rev:a.rev||'',text:text||''},150000);
      }).catch(function(err){
        var msg=String(err&&err.message||err||'');
        if(msg.indexOf('请先启动本机插件服务')>=0){
          return w.Workbench.manage('start','').then(function(){
            return bridgeReq('plugin_invoke',{key:a.key,rev:a.rev||'',text:text||''},150000);
          });
        }
        if(msg.indexOf('版本已变化')>=0||msg.indexOf('不再可用')>=0){
          return bridgeReq('pluginActions',{},30000).then(function(list){
            var fresh=null;
            (list||[]).forEach(function(x){if(x&&x.key===a.key)fresh=x;});
            if(!fresh)throw new Error('动作已下线，请刷新工坊后重试');
            a.rev=fresh.rev||'';
            return bridgeReq('plugin_invoke',{key:a.key,rev:a.rev,text:text||''},150000);
          });
        }
        throw err;
      }).then(function(res){
        if(typeof res==='string')return res;
        if(res&&typeof res.text==='string')return res.text;
        return res?JSON.stringify(res,null,2):'';
      },function(err){
        var msg=String(err&&err.message||err||'');
        if(msg.indexOf('不支持')>=0||msg.indexOf('未知')>=0||/unknown op/i.test(msg)){
          return bridgeReq('plugin_run',{key:a.key,rev:a.rev||'',text:text||''},150000).then(function(r2){
            return typeof r2==='string'?r2:(r2&&r2.text!=null?String(r2.text):'');
          });
        }
        throw err;
      });
    }
    function openDirectRunSheet(key){
      var a=findWorkAction(key);
      if(!a){toast('动作信息未加载，请先启动服务或刷新工坊');return;}
      if(!w.LayerStack||!w.LayerStack.sheet){toast('弹层组件不可用');return;}
      var lastText='';
      w.LayerStack.sheet({
        title:'直接运行 · '+(a.label||a.key),
        cls:'ws-run-sheet',
        footer:'<button type="button" class="btn" data-ws-run-cancel>关闭</button><button type="button" class="btn main" data-ws-run-go>运行</button>',
        html:'<p style="margin:0 0 10px;font-size:12px;color:var(--c-ink-3);word-break:break-all">'+esc(a.key)+'</p>'+
          '<label class="fld"><span>输入内容</span><textarea id="wsRunInput" rows="4" maxlength="4096" placeholder="输入要交给插件处理的文本（部分动作可留空）"></textarea></label>'+
          '<div class="ws-run-status" role="status" style="margin:10px 0;font-size:13px;color:var(--c-ink-2)">将直接在本机运行环境执行，无需经过对话模型。</div>'+
          '<div class="ws-run-result" hidden style="margin-top:10px">'+
          '<div class="sec" style="margin:0 0 6px">运行结果</div>'+
          '<pre class="ws-run-pre" style="white-space:pre-wrap;word-break:break-word;background:var(--c-surface-2,var(--surface-2));padding:12px;border-radius:10px;max-height:260px;overflow:auto;margin:0 0 10px;font-size:13px"></pre>'+
          '<div class="btns"><button type="button" class="btn sm" data-ws-run-copy>复制</button><button type="button" class="btn sm main" data-ws-run-insert>插入到对话</button></div></div>',
        onMount:function(shell,handle){
          var input=shell.querySelector('#wsRunInput'),
              status=shell.querySelector('.ws-run-status'),
              box=shell.querySelector('.ws-run-result'),
              pre=shell.querySelector('.ws-run-pre'),
              goBtn=shell.querySelector('[data-ws-run-go]'),
              busy=false;
          shell.querySelector('[data-ws-run-cancel]').onclick=function(){handle.close({reason:'cancel'});};
          goBtn.onclick=function(){
            if(busy)return;
            busy=true;goBtn.disabled=true;goBtn.textContent='运行中…';
            status.style.color='var(--c-ink-2)';
            status.textContent='正在准备本机插件服务并执行…';
            invokeAction(a,input?input.value:'').then(function(out){
              if(!shell.isConnected)return;
              lastText=String(out==null?'':out);
              pre.textContent=lastText||'（插件执行成功，无文本输出）';
              box.hidden=false;box.style.display='block';
              status.textContent='运行完成';
              busy=false;goBtn.disabled=false;goBtn.textContent='再次运行';
            },function(err){
              if(!shell.isConnected)return;
              status.style.color='var(--c-danger,#B42318)';
              status.textContent='运行失败：'+String(err&&err.message||err||'未知错误');
              busy=false;goBtn.disabled=false;goBtn.textContent='重试';
            });
          };
          shell.querySelector('[data-ws-run-copy]').onclick=function(){
            var t=lastText||pre.textContent||'';
            try{
              if(w.Native&&w.Native.copy){w.Native.copy(t);toast('已复制');}
              else if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(function(){toast('已复制');},function(){toast('复制失败');});}
              else toast('当前环境不支持自动复制');
            }catch(e){toast('复制失败');}
          };
          shell.querySelector('[data-ws-run-insert]').onclick=function(){
            var t=lastText||'';
            handle.close({reason:'insert'});
            if(A.insert)A.insert(t);
            else if(w.Chat)w.Chat.open({prompt:t});
          };
        }
      });
    }
    function attachActionToChat(key){
      var a=findWorkAction(key);
      if(!a){toast('动作信息未加载，请刷新工坊');return;}
      var chip={key:a.key,rev:a.rev||'',label:a.label||a.key};
      if(w.Chat&&w.Chat.attachPluginChip){w.Chat.attachPluginChip(chip);return;}
      if(A.insert)A.insert('请使用插件动作 '+chip.key+' 处理下面的内容：\n');
      else if(w.Chat)w.Chat.open({pluginPrompt:'请使用插件动作 '+chip.key+' 处理下面的内容：\n'});
    }
    page.addEventListener('click',function(e){
      var rb=e.target.closest('[data-ws-run]');
      if(rb){openDirectRunSheet(rb.getAttribute('data-ws-run'));return;}
      var cb=e.target.closest('[data-ws-chip]');
      if(cb){attachActionToChat(cb.getAttribute('data-ws-chip'));}
    });

    return {
      view: viewWorkshop,
      reset: function () { st.scope='work';st.workFilter=st.workCat=st.cat=st.ccat='all';st.appQuery=st.workQuery=st.cq='';st.detail = null; st.dsrc = 'official'; st.seg = 'list'; st.evOpen = false; st.sumTok++; lastWs = ''; lastWsAt = 0; lastWsCls = ''; }
    };
  };
})(window);
