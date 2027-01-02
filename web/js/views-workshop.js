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
    if (!m) return { k:'none',label:entry.manifest||w.Workshop.local(entry) ? '安装' : '下载',cls:'main' };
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
    if (!m) return false;
    var op=m.type==='effect'?'enableEffect':m.type==='pet'?'enablePet':m.type==='background'?'enableBackground':'enable';
    if(w.Mods[op](on?m.id:null)===false)return false;
    return true;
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
      scope:'work',limit:24,workQuery:'',workFilter:'all',workCat:'all',appQuery:'',seg: 'list', detail: null, dsrc: 'official', cat: 'all', ccat: 'all', cq: '', evOpen: false, sumTok: 0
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
    function originLabel(o) { return o === 'live' ? '已联网' : o === 'cache' ? '本地缓存' : o === 'builtin' ? '离线可用' : '未加载'; }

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
        if (!isUpdate&&!setActive(r.mod,true))toast('已安装，未能保存启用状态');
        else toast((isUpdate ? '已更新到 ' : '已安装 ') + r.mod.version);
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
      if (btn) { btn.disabled = true; btn.textContent = entry.manifest?'安装中…':'下载中…'; }
      Promise.resolve().then(function(){return cm.install(entry);}).then(function (r) {
        if (!r.ok) { toast(r.error); render(); return; }
        var isUpdate = before === 'update';
        if (!isUpdate&&!setActive(r.mod,true))toast('已安装，未能保存启用状态');
        else toast((isUpdate ? '已更新到 ' : '已安装 ') + r.mod.version);
        render();
      }).catch(function () {
        toast('安装未完成，请检查插件来源和本机存储后重试');
        if (btn && btn.isConnected) render();
      });
    }

    function removeMod(id) {
      var m = w.Mods.get(id); if (!m) return;
      confirmSheet('删除「' + m.name + '」？', '删除', function () { toast(w.Mods.remove(id)===false?'未能保存，请重试':'已删除'); render(); });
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
      var s=status(e),m=w.Mods.get(e.id),active=isActive(m),action;
      if(s.k==='ok'&&m&&!w.Mods.compat(m)){
        action='<button class="ws-get" data-switch="'+esc(e.id)+'" aria-pressed="'+active+'" aria-label="'+(active?'停用':'启用')+esc(e.name)+'">'+(active?'使用中':'启用')+'</button>';
      }else if(s.k==='incompat'||s.k==='ok'){
        action='<span class="sp-state">不兼容</span>';
      }else{
        action='<button class="ws-get" data-cdl="'+esc(e.id)+'" aria-label="'+s.label+esc(e.name)+'">'+s.label+'</button>';
      }
      return '<div class="ws-entry"><button class="ws-about" data-cdetail="'+esc(e.id)+'">'+icon(e)+
        '<span class="ws-copy"><b>'+esc(e.name)+demoTag(e)+'</b><small>'+esc(cmCatLabel(cmCatOf(e)))+
        (e.version?' · v'+esc(e.version):'')+(e.author?' · '+esc(e.author):'')+'</small>'+
        (e.description?'<small>'+esc(e.description)+'</small>':'')+'</span></button>'+action+'</div>';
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
      return chips + '<div class="ws-entries">' + shown.map(cmRow).join('') + '</div>' +
        '<div class="btns sp-btns-c"><button class="btn sm" id="cmRef">刷新社区</button></div>';
    }
    function communityView() {
      var cm = CM();
      if (!cm) return '<div class="empty"><i class="sp-ico">!</i><b>社区工坊还没接上</b><p>community.js 没有加载。</p></div>';
      return '<div class="cm-tools"><div class="sbox"><input class="search" id="cmQ" placeholder="搜社区插件：名称 / 作者 / 简介" value="' + esc(st.cq) + '">' +
        (st.cq ? '<button class="sclr" id="cmClr" aria-label="清空">×</button>' : '') + '</div></div>' +
        '<div class="cm-src">来源 ' + esc(cm.repo()) + ' · ' + '<span>'+originLabel(cm.origin)+'</span><button class="btn sm ghost" id="cmSrc">换源</button></div>' +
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
      var generated=res.source==='ai';
      return '<div class="cm-sum-hd"><span>插件说明</span><small>'+(generated?'AI 生成':'本地解读')+'</small></div>'+
        res.sections.map(function(s){return '<div class="cm-sec"><b>'+esc(s.label)+'</b><p>'+esc(s.text)+'</p></div>';}).join('')+
        '<div class="cm-sum-fb">'+(generated?'由 AI 根据插件说明生成，仅供参考。':res.routeHint?esc(res.routeHint):res.aiError?'AI 暂不可用，以下为本地说明。':'AI 解读会将公开插件说明发送给当前模型。')+
        (res.routeHint?'<button class="btn sm ghost" id="cmChoose">选择模型</button>':'')+
        '<button class="btn sm ghost" id="cmRe">'+(generated?'重新生成':'AI 解读')+'</button></div>';
    }
    /** 拉总结并只替换 #cmSum 这一块，不整页重绘（保住滚动位置）。tok 用来丢弃过期的结果。 */
    function loadSummary(entry, force) {
      var cm = CM();
      if (!cm || !entry || !cm.summary) return;
      var tok = ++st.sumTok;
      cm.summary(entry, { force: !!force, localOnly: !force, current:function(){return tok===st.sumTok&&!!$('#cmSum');} }).then(function (res) {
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
      else if (!m) btns += '<button class="btn main" id="dDl">'+(entry.manifest||(!isCm && w.Workshop.local(entry))?'安装并启用':'下载安装')+'</button>';
      if (m && s.k === 'update') btns += '<button class="btn main" id="dDl">更新到 ' + esc(entry.version) + '</button>';
      var kind = m ? m.type : '';
      var onLabel = kind === 'effect' ? '开启效果' : kind === 'pet' ? '开启宠物' : kind === 'background' ? '使用此背景' : '启用';
      var offLabel = kind === 'effect' ? '关闭效果' : kind === 'pet' ? '关闭宠物' : kind === 'background' ? '取消背景' : '恢复默认配色';
      if (blocked) rows += '<p>'+esc(blocked)+'</p>';
      if (m && !on && !blocked) btns += '<button class="btn" id="dOn">' + onLabel + '</button>';
      if (m && on) btns += '<button class="btn" id="dOff">' + offLabel + '</button>';
      if (m) btns += '<button class="btn ghost" id="dRm">删除</button>';
      var sum = isCm && entry ? '<div class="cm-sum" id="cmSum"></div>' : '';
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
    function english(){return w.I18n && w.I18n.lang()==='en';}
    function riskText(item){
      var flags={network:'网络访问',filesystem:'文件读写',shell:'执行命令',obfuscated:'压缩或混淆代码'};
      return (item.flags||[]).map(function(k){return flags[k];}).filter(Boolean).join('、');
    }
    function panelMismatch(p){
      var reviewed=p.name==='dsh-agent-team-playbook'?'1.52.15':p.name==='dsh-go-example-toolbox'?'0.1.0':'';
      return reviewed&&p.bundle&&p.bundle.version!==reviewed?reviewed:'';
    }
    function capability(p){
      if(panelMismatch(p))return '会话面板版本未适配';
      if(p.name==='dsh-agent-team-playbook')return '工作模式可检查冲突';
      if(p.name==='dsh-go-example-toolbox')return !p.bundle?'离线安装':p.bundle.enabled?'工作模式可选模板':'启用后可选模板';
      if(p.actions.length)return '可直接运行';
      if(p.local)return p.bundle?'内置':'离线安装';
      if(p.bundle&&p.bundle.enabled)return '未提供可直接运行的动作';
      if(p.shortcut)return '声明了快捷动作';
      if(p.panel)return '需 DSH Go 原生面板';
      return 'DSH 引擎扩展';
    }
    function usage(p){
      var b=p.bundle;
      if(b && b.restartRequired)return '需要重启本机服务才能生效。请先结束正在进行的对话。';
      if(b && b.overridden)return '当前配置覆盖了这个插件的开关。';
      if(b && b.errorCode)return '加载异常，请检查版本和配置后刷新。';
      if(panelMismatch(p))return '会话面板仅核验过 v'+panelMismatch(p)+'。请在更新后刷新列表，其他工具仍以主机返回为准。';
      if(p.name==='dsh-agent-team-playbook')return '在「工作模式 → 插件」查看同名文件冲突，在「团队 → 规程」读取摘要和用法。文件检查为只读。';
      if(p.name==='dsh-go-example-toolbox')return '在「工作模式 → 插件」选择模板、标记当前会话或查看标记数。';
      if(p.local)return b && b.enabled && !p.actions.length?'暂未读到动作，请稍后刷新。':'';
      if(p.actions.length)return '';
      if(p.panel)return '此插件的 DSH Go 面板尚未适配。'+(p.shortcut?'启用后仅列出兼容动作。':'需要该面板的功能无法使用。');
      if(p.shortcut)return '启用后会列出可运行的动作，部分功能需要额外配置。';
      return '在 DSH 中使用。部分功能需要单独配置，工坊没有直接运行入口。';
    }
    function quickList(q){
      if(st.workFilter==='installed'||!['all','productivity'].includes(st.workCat))return '';
      var quick=(w.WorkQuick||[]).filter(function(a){return !q||[a.key,a.label,a.hint].join(' ').toLowerCase().includes(q);});
      if(!quick.length)return '';
      return '<div class="ws-instant"><b>即开即用</b><small>本机处理 · 无需安装</small></div><div class="ws-quick">'+quick.map(function(a){
        return '<button type="button" data-quick="'+a.key+'"><i aria-hidden="true">'+a.mark+'</i><span>'+esc(a.label)+'</span></button>';
      }).join('')+'</div>';
    }
    function workRows(inventory,bundled){
      var q=st.workQuery.trim().toLowerCase(),quick=quickList(q);
      var list=inventory.items.filter(function(p){
        if(st.workFilter==='installed'&&!p.bundle)return false;
        if(st.workFilter==='actions'&&!p.actions.length)return false;
        var cat=workCategory(p);
        if(st.workCat!=='all'&&st.workCat!==cat)return false;
        return !q||[workCats[cat],p.title,p.en,p.desc,p.enDesc,p.keywords,p.name,capability(p),p.actions.map(function(a){return a.label+' '+a.key;}).join(' ')].join(' ').toLowerCase().includes(q);
      });
      function rank(p){return p.actions.length?0:p.local?1:p.bundle?2:3;}
      list.sort(function(a,b){return rank(a)-rank(b);});
      if(!list.length)return quick||'<p class="ws-blank">'+(st.workFilter==='installed'&&!inventory.count?'暂未安装插件。':'没有匹配的插件。')+' <button data-clearfilters>清除筛选</button></p>';
      return quick+list.slice(0,st.limit).map(function(p){
        var b=p.bundle, note=usage(p), risk=riskText(p);
        function btn(action,label){
          return '<button data-plugin-op="'+action+'" data-plugin-name="'+esc(p.name)+'" '+(inventory.busy?'disabled':'')+'>'+label+'</button>';
        }
        var state=b?(b.errorCode?'加载错误':b.restartRequired?'待重启':b.overridden?'受其他配置覆盖':
          b.runtimeOnly?'运行时管理':b.enabled?'已启用':'已停用'):workCats[workCategory(p)];
        var options=!bundled?'<small>当前安装包仅可浏览</small>':inventory.reading?'<small>读取中…</small>':b?(b.readOnly?'<small>系统管理</small>':btn(b.enabled?'disable':'enable',b.enabled?'停用':'启用')+
          (b.removable?btn('remove','卸载'):'')):btn(p.local?'local':'install',p.local?'安装并启用':'安装');
        (p.configs||[]).forEach(function(entry){
          options+='<button data-config-name="'+esc(p.name)+'" data-config-id="'+esc(entry.id)+'">'+
            (entry.writable?'配置':'查看配置')+(p.configs.length>1?' · '+esc(entry.id):'')+'</button>';
        });
        var actions=bundled?p.actions.map(function(a){
          return '<button type="button" class="ws-act" data-ws-run="'+esc(a.key)+'"><b>'+esc(a.label)+'</b><span>运行 ›</span></button>';
        }).join(''):'';
        return '<section class="ws-package"><div class="ws-headline"><div><b>'+esc(english()&&p.en||p.title)+'</b><small>'+esc(state)+' · '+esc(capability(p))+'</small></div>'+
          '<div class="ws-ops">'+options+'</div></div>'+
          '<p>'+esc(english()&&p.enDesc||p.desc||'暂无说明')+'</p>'+actions+
          (note?'<small class="ws-notice">'+esc(note)+'</small>':'')+
          (p.local?'':'<details class="ws-source"><summary>来源与权限</summary><code>'+esc(p.spec||p.name)+'</code>'+
            (b&&b.version?'<small>本机版本 '+esc(b.version)+'</small>':'')+
            (p.unverified?'<small>作者未声明适用的 DSH 版本</small>':'')+
            '<small>'+esc(risk?'静态检查发现可能涉及'+risk:'第三方插件会在本机运行代码，请核对来源。')+'</small></details>')+'</section>';
      }).join('')+(list.length>st.limit?'<button type="button" class="ws-more" data-wmore>显示更多</button>':'');
    }
    async function configurePlugin(name,id){
      var snap;
      try{snap=await bridgeReq('pluginConfigGet',{name:name,id:id});}
      catch(e){toast(e.message||'读取配置失败');return;}
      if(!page.isConnected || st.scope!=='work')return;
      var fields=snap.fields||{},keys=Object.keys(fields);
      if(!keys.length)return toast('未找到可编辑的普通字段，敏感及复合配置请用原插件管理。');
      w.LayerStack.sheet({
        title:'插件配置',
        footer:'<button class="btn" data-config-close>完成</button>',
        html:'<p class="wk-hint">'+esc(name)+' · '+esc(id)+'</p><p class="wk-hint">仅显示运行时允许的普通字段，逐项保存。'+
          (snap.writable?'':'当前为只读。')+'</p>'+keys.map(function(k,i){
            var v=fields[k],bool=typeof v==='boolean',number=typeof v==='number';
            return '<div class="wk-line"><label class="fld">'+esc(k)+'<input data-config-index="'+i+'" '+
              (bool?'type="checkbox" '+(v?'checked':''):'type="'+(number?'number':'text')+'" step="any" maxlength="1024" autocomplete="off" value="'+esc(String(v))+'"')+
              (snap.writable?'':' disabled')+'></label>'+(snap.writable?'<button class="wk-link" data-config-save="'+i+'">保存</button>':'')+'</div>';
          }).join('')+'<p class="wk-hint" role="status" data-config-msg></p>',
        onMount:function(shell,handle){
          var status=$('[data-config-msg]',shell);
          $('[data-config-close]',shell).onclick=function(){handle.close();};
          shell.querySelectorAll('[data-config-save]').forEach(function(btn){
            btn.onclick=async function(){
              if(shell.dataset.saving)return;
              var i=Number(btn.dataset.configSave),k=keys[i],el=$('[data-config-index="'+i+'"]',shell);
              var v=el.type==='checkbox'?el.checked:el.type==='number'?el.valueAsNumber:el.value;
              if(typeof v==='number'&&!Number.isFinite(v)){status.textContent='请填写有效数字';return;}
              shell.dataset.saving='1';status.textContent='等待运行时确认…';el.disabled=true;
              try{
                var result=await bridgeReq('pluginConfigSet',{id:id,name:name,field:k,value:v,revision:snap.revision});
                if(!result || !result.fields || result.fields[k]!==v || !result.revision)throw Error('未确认修改，请重新打开核对');
                snap=result;status.textContent=k+' 已保存';
              }catch(err){status.textContent=err.message||'配置未确认，请重新读取';}
              finally{el.disabled=false;delete shell.dataset.saving;}
            };
          });
        }
      });
    }
    function workView(){
      var api=w.Workbench,loading=api.restoreInventory(),inv=api.inventory(),s=api.state();
      function starting(state){return !state.plugins && state.bundled && /本机 DSH 引擎|Linux 运行环境/.test(state.phase||'');}
      var waiting=starting(s),readFailed=false;
      if(!inv.running)st.workFilter='all';
      function statusText(){
        return inv.running?'已安装 '+inv.count+' · 可用动作 '+inv.actions+(inv.configProblem?' · '+inv.configProblem:''):s.bundled?'安装插件时自动启动':'当前版本仅可浏览';
      }
      function serviceContent(){
        return '<div><b>本机插件服务</b><p>'+esc(statusText())+'</p></div>'+
          (s.bundled?(inv.running?'<button data-plugin-op="refresh">刷新</button>':'')+'<button data-plugin-op="'+(inv.running?'stop':'start')+'">'+(inv.running?'停止':'启动')+'</button>':'');
      }
      page.innerHTML='<div class="sp sp-page ws-main">'+scopes()+
        '<div class="ws-content"><input class="ws-query" type="search" maxlength="90" value="'+esc(st.workQuery)+'" placeholder="搜索名称、功能或动作" aria-label="搜索工作插件">'+
        '<div class="ws-filters">'+[['all','全部'],['installed','已安装'],['actions','可直接运行']].map(function(x){
          return '<button data-wfilter="'+x[0]+'" '+(!inv.running&&x[0]==='installed'&&!s.bundled?'disabled ':'')+'aria-pressed="'+(x[0]===st.workFilter)+'">'+x[1]+'</button>';
        }).join('')+(s.bundled?'<button data-wservice aria-expanded="false">管理</button>':'')+'</div>'+
        '<section class="ws-service" hidden></section>'+
        (s.bundled?'<p class="wk-hint">智能体团队随引擎提供。请在聊天中点「工作模式」→「团队」。</p>':'')+
        '<div class="ws-categories" aria-label="功能分类">'+Object.keys(workCats).map(function(k){
          return '<button data-wcat="'+k+'" aria-pressed="'+(k===st.workCat)+'">'+workCats[k]+'</button>';
        }).join('')+'</div>'+
        '<p class="ws-state" role="status"></p><div class="ws-list"></div></div></div>';
      var input=page.querySelector('.ws-query'),signal=page.querySelector('.ws-state');
      function rows(){
        inv=api.inventory();
        inv.reading=!!(waiting||loading||readFailed);
        var service=page.querySelector('.ws-service');
        service.innerHTML=serviceContent();
        service.querySelectorAll('button').forEach(function(b){b.disabled=!!(waiting||loading||inv.busy);});
        page.querySelector('.ws-list').innerHTML=workRows(inv,s.bundled);
      }
      rows();
      // DSH may have been launched independently by chat. Do not offer a
      // duplicate install before it reports its bundles. Keep the search box.
      if(!inv.running&&s.bundled&&!inv.busy){
        if(waiting)signal.textContent=s.phase;
        var until=Date.now()+120000;
        setTimeout(function watch(){
          if(!input.isConnected||st.scope!=='work'||page.querySelector('.ws-query')!==input)return;
          var now=api.state();
          if(api.inventory().busy)return;
          if(starting(now)&&Date.now()<until){
            if(!waiting){waiting=true;rows();}
            signal.textContent=now.phase;
            setTimeout(watch,950);return;
          }
          if(!now.plugins&&!waiting)return;
          waiting=false;s=now;
          loading=api.restoreInventory();
          signal.textContent=loading?'正在读取本机插件…':'';
          rows();
          if(loading)observeLoad(loading);
        },850);
      }
      if(loading||inv.busy)signal.textContent=loading?'正在读取本机插件…':'正在处理插件…';
      if(!loading&&inv.busy){
        // Re-entering the workshop during an install should not leave disabled rows.
        var check=function(){
          if(!input.isConnected)return;
          if(api.inventory().busy){setTimeout(check,700);return;}
          workView();
        };
        setTimeout(check,700);
      }
      function observeLoad(promise){
        var done=function(error){
          if(!input.isConnected||page.querySelector('.ws-query')!==input)return;
          loading=null;readFailed=error;
          signal.textContent=error?'插件列表未读到，请在管理中刷新':'';
          rows();
        };
        promise.then(function(){done(false);},function(){done(true);});
      }
      if(loading)observeLoad(loading);
      input.oninput=function(){st.workQuery=input.value;st.limit=24;rows();};
      page.onclick=async function(e){
        if(switchScope(e))return;
        var service=e.target.closest('[data-wservice]');
        if(service){
          var group=page.querySelector('.ws-service');
          group.hidden=!group.hidden;
          service.setAttribute('aria-expanded',String(!group.hidden));return;
        }
        var quick=e.target.closest('[data-quick]');
        if(quick){openDirectRunSheet('',quick.dataset.quick);return;}
        var run=e.target.closest('[data-ws-run]');
        if(run){openDirectRunSheet(run.dataset.wsRun);return;}
        if(e.target.closest('[data-wmore]')){st.limit+=24;rows();return;}
        if(e.target.closest('[data-clearfilters]')){st.workFilter=st.workCat='all';st.workQuery='';st.limit=24;workView();return;}
        var cat=e.target.closest('[data-wcat]');
        if(cat){
          if(st.workCat===cat.dataset.wcat)return;
          st.workCat=cat.dataset.wcat;st.limit=24;
          page.querySelectorAll('[data-wcat]').forEach(function(b){b.setAttribute('aria-pressed',String(cat===b));});
          page.querySelector('.ws-list').innerHTML=workRows(inv,s.bundled);return;
        }
        var f=e.target.closest('[data-wfilter]');
        if(f){
          if(st.workFilter===f.dataset.wfilter)return;
          if(f.dataset.wfilter==='installed'&&!waiting&&!api.state().plugins){
            if(!s.ready){
              var toggle=page.querySelector('[data-wservice]');
              if(toggle&&toggle.getAttribute('aria-expanded')!=='true')toggle.click();
              return toast('请先启动本机插件服务');
            }
            f.disabled=true;signal.textContent='正在读取本机插件…';
            try{await api.manage('start');if(input.isConnected){st.workFilter='installed';workView();}}
            catch(err){if(input.isConnected){f.disabled=false;signal.textContent=err.message;}}return;
          }
          st.workFilter=f.dataset.wfilter;st.limit=24;
          page.querySelectorAll('[data-wfilter]').forEach(function(b){b.setAttribute('aria-pressed',String(f===b));});
          var list=page.querySelector('.ws-list');list.innerHTML=workRows(inv,s.bundled);
          w.PageMotion.enter(list,0,true);return;
        }
        var setting=e.target.closest('[data-config-id]');
        if(setting){configurePlugin(setting.dataset.configName,setting.dataset.configId);return;}
        var b=e.target.closest('[data-plugin-op]');if(!b)return;
        if(!s.bundled)return toast('请使用含本机运行环境的版本');
        var key=b.dataset.pluginOp,name=b.dataset.pluginName||'',item=inv.items.find(function(p){return p.name===name;});
        var titles={local:'安装并启用',install:'安装',remove:'卸载',enable:'启用',disable:'停用',start:'启动服务',stop:'停止服务'};
        var warn=!s.ready?'首次展开运行环境请预留 1.6 GB。':'';
        if(key==='install'){
          warn+='将从 npm 安装 '+item.spec+'，默认停用。第三方插件可执行代码，请核对来源。';
          var risk=riskText(item);
          if(risk)warn+='可能涉及'+risk+'。';
          if(item.unverified)warn+='作者未声明适用的 DSH 版本。';
          warn+=usage(item);
        }
        if(key==='enable')warn+='启用后可在本机运行插件代码，请确认来源可信。';
        if(key==='local'||key==='stop')warn+='将'+(key==='local'?'重启':'停止')+'本机 DSH 服务，请先结束进行中的任务。';
        if(key==='remove')warn+='将从本机移除此插件。';
        if(warn||key==='stop'){
          confirmSheet(titles[key]+(item?'「'+item.title+'」':'')+'？ '+warn,titles[key],runAction);
        }else await runAction();
        async function runAction(){
          if(!b.isConnected || b.disabled || st.scope!=='work')return;
          var failed='';signal.textContent='正在处理，请稍候…';b.disabled=true;
          if(name)b.textContent=key==='local'||key==='install'?'安装中…':'处理中…';
          var interval=setInterval(function(){if(signal.isConnected)signal.textContent=api.state().phase||'正在处理插件…';},800);
          try{
            await api.manage(key,name);
            if(!input.isConnected)return;
            if(key==='install'||key==='local'){st.workFilter='installed';st.limit=24;}
            var changed=api.inventory().items.find(function(x){return x.name===name;});
            if(changed&&changed.bundle&&(changed.bundle.restartRequired||changed.bundle.overridden||changed.bundle.errorCode))toast(usage(changed));
            else toast(key==='install'?'已安装，启用后才会运行':key==='local'&&changed&&changed.actions.length?'已安装，可点动作直接运行':key==='refresh'?'已刷新':'插件状态已更新');
          }catch(err){
            var msg=err && err.message || '操作失败，请检查本机服务后重试';
            if(input.isConnected&&st.scope==='work')failed=msg;
            toast(msg);
          }
          finally{
            clearInterval(interval);
            if(input.isConnected&&st.scope==='work'){
              render();
              if(failed){
                var note=document.createElement('p');
                note.className='wk-hint';note.setAttribute('role','alert');note.textContent=failed;
                var list=page.querySelector('.ws-list');
                if(list)list.prepend(note);
              }
            }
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
            if(!setActive(mod,!off))return toast('未能保存，请重试');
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
          cm.refresh().then(function () { toast(cm.error||'社区清单已更新'); render(); }, function (err) { toast(err.message||'刷新失败');render(); });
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
        if (cm2 && cm2.origin!=='live' && !cm2.loading && !cm2.tried) {
          cm2.tried = true;
          var refreshCommunity=function(){
            var target=$('#cmBody');
            if(!target||!target.isConnected||st.seg!=='community')return;
            target.innerHTML=cmBody();
            var label=$('.cm-src span');if(label)label.textContent=originLabel(cm2.origin);
          };
          cm2.refresh().then(refreshCommunity,refreshCommunity);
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
        if (e.target.closest('#dOn') && !w.Mods.compat(mm)) { toast(setActive(mm,true)?on1:'未能保存，请重试'); render(); return; }
        if (e.target.closest('#dOff')) { toast(setActive(mm,false)?off1:'未能保存，请重试'); render(); return; }
        if (e.target.closest('#dRm')) { removeMod(id); return; }
        if (e.target.closest('#cmChoose') && w.Chat) { w.Chat.open({panel:'models'});return; }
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
          toast('正在换源…');
          var submit=$('#cmSrcOk');submit.disabled=true;
          cm.setRepo(r,b).then(function(){
            if(submit.isConnected)closeSheet();
            toast(cm.error||'社区来源已更新');render();
          },function(err){submit.disabled=false;toast(err.message||'切换来源失败');});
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
          var enabled=setActive(r.mod,true); closeSheet(); toast(enabled?'已导入并启用「' + r.mod.name + '」':'已安装，未能保存启用状态'); render();
        };
        $('#cl').onclick = closeSheet;
      });
    }

    // 社区数据回来 / 有新推送时，只有当前真的停在工坊页才重绘
    // Only the permanent page subscribes. In-chat workshops are recreated every time.
    if(!A.insert)C.on('community-push',function(){
      if(page.querySelector('.ws-app [data-seg]')&&!page.querySelector('.wk-shop')&&st.seg!=='community')render();
    });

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
    async function invokeAction(a,text){
      await ensurePluginService();
      try{
        var res=await bridgeReq('plugin_invoke',{key:a.key,rev:a.rev||'',text:text||''},150000);
        if(!res || res.key!==a.key || !Array.isArray(res.effects) || !res.effects.length ||
           typeof res.text!=='string' || !res.text.trim())throw Error('未收到有效的动作回执，未自动重试。');
        if(res&&Array.isArray(res.effects)){
          if(a.pkg==='local-lingda-text'&&res.effects.some(function(e){return e&&(e.type==='toast'||e.toast);}))
            throw new Error(res.text||'请检查输入内容');
          if(res.effects.length&&res.effects.every(function(e){return e&&(e.type==='open'||e.open);}))
            throw new Error('该动作需要专属面板，请到「工作模式 → 插件」查看支持情况。');
        }
        if(!res.effects.some(function(e){return e && ['insert','toast','copy','modal','alert','sheet','patch'].includes(e.type);}))
          throw Error('插件返回了当前界面不支持的操作。');
        return res.text;
      }catch(err){
        // A plugin may have already run before returning an unsupported effect.
        // Do not replay it or silently move user input to a different revision.
        if(/版本已变化|不再可用/.test(String(err&&err.message))){
          try{await w.Workbench.manage('refresh');}catch(_){}
          if(page.isConnected&&page.querySelector('.ws-main'))render();
          throw new Error('动作已变化，请关闭后重新选择');
        }
        throw err;
      }
    }
    function openDirectRunSheet(key,quick){
      var a=quick?(w.WorkQuick||[]).find(function(item){return item.key===quick;}):findWorkAction(key);
      if(!a){toast('动作信息未加载，请先启动服务或刷新工坊');return;}
      var bundled=a.pkg==='local-lingda-text';
      var sample=a.sample||(bundled?(a.id==='json'?'{"name":"Lingda","items":[1,2]}':'# 项目进度\n\n## 本周任务\n\n## 下周计划'):'');
      var hint=a.hint||(bundled?'在本机运行，输入不会发送给模型。':'仅向该插件提供下方文字，请勿粘贴密码或配对信息。');
      if(!quick && a.acceptsText===false){hint='该动作不接收文字，不会附带聊天记录。';sample='';}
      w.LayerStack.sheet({
        title:a.label||a.key,cls:'ws-run-sheet',
        footer:'<button type="button" class="btn" data-ws-run-cancel>关闭</button><button type="button" class="btn main" data-ws-run-go>运行</button>',
        html:'<p class="ws-run-hint">'+esc(hint)+'</p>'+
          '<label class="fld"><span>输入内容</span><textarea id="wsRunInput" rows="4" maxlength="4096" placeholder="输入或粘贴文字"></textarea></label>'+
          (sample?'<button class="btn sm ghost" type="button" data-ws-example>填入示例</button>':'')+
          '<div class="ws-run-status" role="status"></div><div class="ws-run-result" hidden>'+
          '<div class="sec">运行结果</div><pre class="ws-run-pre" data-no-i18n></pre>'+
          '<div class="btns"><button type="button" class="btn sm" data-ws-run-copy>复制</button><button type="button" class="btn sm main" data-ws-run-insert>带回对话</button></div></div>',
        onMount:function(shell,handle){
          var input=shell.querySelector('#wsRunInput'),status=shell.querySelector('.ws-run-status'),
              box=shell.querySelector('.ws-run-result'),pre=shell.querySelector('.ws-run-pre'),
              example=shell.querySelector('[data-ws-example]'),goBtn=shell.querySelector('[data-ws-run-go]');
          function clearResult(){
            box.hidden=true;pre.textContent='';status.textContent='';status.classList.remove('is-error');
            goBtn.textContent='运行';if(example)example.hidden=!!input.value;
          }
          if(!quick && a.acceptsText===false)input.parentElement.hidden=true;
          input.oninput=clearResult;
          if(example)example.onclick=function(){input.value=sample;clearResult();};
          shell.querySelector('[data-ws-run-cancel]').onclick=function(){handle.close({reason:'cancel'});};
          goBtn.onclick=async function(){
            if(goBtn.disabled)return;
            clearResult();
            if(!input.value.trim()&&(quick||bundled)){status.textContent='请先输入文字或填入示例';return;}
            goBtn.disabled=input.disabled=true;if(example)example.disabled=true;
            goBtn.textContent='运行中…';
            try{
              var out=quick?a.run(input.value):await invokeAction(a,input.value);
              if(!shell.isConnected)return;
              pre.textContent=String(out==null?'':out);
              status.textContent=quick?'本机处理完成':a.staticEffects&&a.staticEffects.length?'已读取插件静态内容':'已收到运行时回执';
              box.hidden=!pre.textContent;
              if(!box.hidden)box.scrollIntoView({block:'nearest'});
              goBtn.textContent='再次运行';
            }catch(err){
              status.classList.add('is-error');
              status.textContent=String(err&&err.message||err||'运行失败');goBtn.textContent='重试';
            }finally{
              goBtn.disabled=input.disabled=false;if(example)example.disabled=false;
            }
          };
          shell.querySelector('[data-ws-run-copy]').onclick=async function(){
            try{
              if(w.Native&&w.Native.copy)w.Native.copy(pre.textContent);
              else await navigator.clipboard.writeText(pre.textContent);
              toast('已复制');
            }catch(e){toast('复制失败');}
          };
          shell.querySelector('[data-ws-run-insert]').onclick=function(){
            var text=pre.textContent;
            if(!text.trim())return;
            handle.close({reason:'insert'});
            if(A.insert)A.insert(text,'pluginResult');
            else if(w.Chat)w.Chat.open({prompt:text});
          };
        }
      });
    }

    return {
      view: viewWorkshop,
      reset: function () { st.scope='work';st.limit=24;st.workFilter=st.workCat=st.cat=st.ccat='all';st.appQuery=st.workQuery=st.cq='';st.detail = null; st.dsrc = 'official'; st.seg = 'list'; st.evOpen = false; st.sumTok++; lastWs = ''; lastWsAt = 0; lastWsCls = ''; }
    };
  };
})(window);
