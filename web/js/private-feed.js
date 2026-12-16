/* Private test catalog. Read-only, no links, plugin code, device commands or installer bridge. */
(function (w) {
  'use strict';
  var C=w.Core, esc=C.esc, CACHE='pilot-catalog.json';
  var PIN='4d2e03687796019adbf5c152f7c753b2f9bb10d8c3bdb92d6fa0116d73cbff52';
  var GROUPS={app:['ui','data','reader','game','tools','other'],work:['tools','search','files','voice','tasks','other']};
  var CATS={ui:'外观',data:'数据',reader:'阅读',game:'游戏',tools:'工具',other:'其他',
    search:'检索',files:'文件',voice:'语音',tasks:'任务'};
  var TYPES={app:'App 插件',work:'AI 工作插件'};
  function check(test) { if (!test) throw Error('damaged_catalog'); }
  function shape(value,required) {
    var names=required.split(' ');
    check(value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).length===names.length &&
      names.every(function (key) { return Object.prototype.hasOwnProperty.call(value,key); }));
  }
  function positive(n,limit) { return Number.isSafeInteger(n) && n>0 && n<=(limit||2147483647); }
  function version(str) { return typeof str==='string' && /^\d{1,6}(\.\d{1,6}){1,3}$/.test(str); }
  function hash(str) { return typeof str==='string' && /^[a-f0-9]{64}$/.test(str); }
  function text(s,limit,empty) {
    return typeof s==='string' && (empty || s.trim()) && Array.from(s).length<=limit &&
      !/[\x00-\x09\x0b-\x1f\x7f<>\u202a-\u202e\u2066-\u2069]|:\/\/|javascript:|data:/i.test(s);
  }
  function verify(data) {
    shape(data,'format source release plugins notices');
    check(data.format==='pilot-catalog-v1' && data.source==='fixture');
    var r=data.release, names=new Set(), ids=new Set();
    shape(r,'packageName version versionCode signerSha256 size sha256 notes tag patches publishedAt');
    check(r.packageName==='app.modelhub.trial' && version(r.version) && r.tag==='v'+r.version &&
      positive(r.versionCode) && r.signerSha256===PIN && positive(r.size) && r.size>=1024 &&
      hash(r.sha256) && text(r.notes,1024,true) && typeof r.publishedAt==='string' &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(r.publishedAt) &&
      new Date(r.publishedAt).toISOString()===r.publishedAt.slice(0,-1)+'.000Z');
    check(Array.isArray(r.patches) && r.patches.length>=1 && r.patches.length<=12);
    r.patches.forEach(function (p) {
      shape(p,'format name size sha256 fromVersion fromVersionCode fromSize fromSha256');
      check(p.format==='ld-apk-v1' && hash(p.fromSha256) && hash(p.sha256) && positive(p.fromSize) &&
        p.fromSize>=1024 && positive(p.size) && p.size>=96 && p.size<r.size &&
        positive(p.fromVersionCode) && p.fromVersionCode<r.versionCode && version(p.fromVersion) &&
        new Set([r.sha256,p.fromSha256,p.sha256]).size===3 && !names.has(p.name) &&
        p.name==='delta-'+p.fromVersionCode+'-'+p.fromSha256.slice(0,16)+'-'+r.sha256.slice(0,16)+'.ldp');
      names.add(p.name);
    });
    check(Array.isArray(data.notices) && data.notices.length<=5 && Array.isArray(data.plugins) && data.plugins.length<=80);
    data.notices.forEach(function (n) { shape(n,'title body'); check(text(n.title,56) && text(n.body,450)); });
    data.plugins.forEach(function (p) {
      shape(p,'id name version kind category description');
      check(typeof p.id==='string' && /^[a-z0-9][a-z0-9-]{0,47}$/.test(p.id) && text(p.name,32) &&
        text(p.description,140,true) && version(p.version) && (p.kind==='work' || p.kind==='app') &&
        GROUPS[p.kind].includes(p.category) && !ids.has(p.kind+'/'+p.id));
      ids.add(p.kind+'/'+p.id);
    });
    return data;
  }
  async function validate(reply,digest) {
    try {
      check(positive(reply.generation,Number.MAX_SAFE_INTEGER) && positive(reply.createdAt,Number.MAX_SAFE_INTEGER) &&
        typeof reply.payload==='string' && reply.payload.length<=65536 &&
        new TextEncoder().encode(reply.payload).length<=65536 && hash(reply.sha256) && await digest(reply.payload)===reply.sha256);
      var data=verify(JSON.parse(reply.payload));
      var record={generation:reply.generation,createdAt:reply.createdAt,sha256:reply.sha256,payload:reply.payload};
      return {record:record,data:data};
    } catch (err) { throw Error('damaged_catalog'); }
  }
  function create(call,digest,refresh) {
    var shown=null, mode='', task=null, asking='', query='', kind='', category='', alarm=0;
    function clearTask() { clearTimeout(alarm); alarm=0; task=null; asking=''; }
    function reset() { clearTask(); shown=null; mode=query=kind=category=''; }
    async function catalog(current) {
      var records=C.store.get(CACHE,[]), saved=null;
      if (Array.isArray(records)) {
        for (var item of records.slice(0,2)) {
          try {
            var ok=await validate(item,digest);
            if (item.stamp===await digest(JSON.stringify(ok.record)) &&
                (!saved || ok.record.generation>saved.record.generation)) saved=ok;
          } catch (badCopy) { /* Try the previous validated snapshot. */ }
        }
      }
      if (!current()) return;
      try {
        var incoming=await validate(await call('catalog'),digest);
        var next=incoming.record, prev=saved && saved.record;
        check(!prev || next.generation>prev.generation || (next.generation===prev.generation &&
          next.sha256===prev.sha256 && next.createdAt===prev.createdAt));
        if (!current()) return;
        if (!prev || next.generation>prev.generation) {
          var list=[Object.assign({stamp:await digest(JSON.stringify(next))},next)];
          if (prev) list.push(Object.assign({stamp:await digest(JSON.stringify(prev))},prev));
          if (!current()) return;
          mode=C.store.set(CACHE,list)?'刚刚刷新':'本次预览 · 缓存空间不足';
        } else mode='已是最新目录';
        shown=incoming;
      } catch (err) {
        if (!current()) return;
        if (err.message==='session_expired' || !saved) { shown=null; throw err; }
        shown=saved;
        mode=err.message==='offline'?'离线 · 本机缓存':'刷新未通过 · 本机缓存';
      }
      return '';
    }
    function results() {
      if (!shown) return '';
      var needle=query.trim().toLowerCase();
      var entries=shown.data.plugins.filter(function (p) {
        return (!kind || p.kind===kind) && (!category || p.category===category) &&
          [p.name,p.description,p.id,TYPES[p.kind],CATS[p.category]].join(' ').toLowerCase().includes(needle);
      });
      return entries.map(function (p) {
        return '<article><b>'+esc(p.name)+'</b><small>'+TYPES[p.kind]+' · '+CATS[p.category]+' · '+esc(p.version)+'</small>'+
          (p.description?'<p>'+esc(p.description)+'</p>':'')+'</article>';
      }).join('') || '<p>暂无匹配的测试插件，试试其他分类或关键词。</p>';
    }
    function options() {
      var cats=kind?GROUPS[kind]:Object.keys(CATS);
      return '<option value="">全部分类</option>'+cats.map(function (cat) {
        return '<option value="'+cat+'"'+(cat===category?' selected':'')+'>'+CATS[cat]+'</option>';
      }).join('');
    }
    function filter(node) {
      if (!shown || !node.matches('[data-feed]')) return;
      var box=node.closest('.cs-feed');
      if (!box) return;
      if (node.dataset.feed==='q') query=node.value.slice(0,48);
      if (node.dataset.feed==='type') {
        kind=node.value; category='';
        box.querySelector('[data-feed=category]').innerHTML=options();
      }
      if (node.dataset.feed==='category') category=node.value;
      box.querySelector('[data-feed-results]').innerHTML=results();
    }
    function render(btn) {
      var html='<section class="cs-feed"><div class="cs-account"><h4>试验目录</h4>'+btn('feedLoad','刷新目录')+'</div>';
      if (shown) {
        var d=shown.data, r=d.release;
        html+='<section class="cs-summary"><small class="cs-source">'+mode+' · 第 '+shown.record.generation+' 版</small>'+
          '<b>灵搭·内测 '+esc(r.version)+' · '+r.versionCode+'</b><span>'+r.patches.length+' 个差分基线 · 整包 '+
          (r.size/1048576).toFixed(1)+' MiB</span><span>仅作预览，安装请前往版本更新。</span></section>';
        d.notices.forEach(function (n) { html+='<article><h4>'+esc(n.title)+'</h4><p>'+esc(n.body)+'</p></article>'; });
        html+='<label>插件样例<input type="search" data-feed="q" maxlength="48" value="'+esc(query)+'" placeholder="查找名称或用途"></label>'+
          '<div class="cs-row"><select data-feed="type" aria-label="插件类型"><option value="">全部类型</option>'+
          Object.keys(TYPES).map(function (key) { return '<option value="'+key+'"'+(kind===key?' selected':'')+'>'+TYPES[key]+'</option>'; }).join('')+
          '</select><select data-feed="category" aria-label="插件分类">'+options()+'</select></div>'+
          '<div data-feed-results aria-live="polite">'+results()+'</div>';
      } else html+='<p>暂未读取到版本、插件和公告。这里仅作预览。</p>';
      html+='<details class="cs-notice"'+(task || asking?' open':'')+'><summary>同账号备份提醒</summary>'+
        '<p>仅在打开这里并查看时读取。提醒 5 分钟后失效，不会自动恢复或操作设备。</p>';
      if (asking) html+='<p class="cs-warn">为同一账号创建「查看'+(asking==='cards'?'抽卡存档':'偏好备份')+'」提醒？</p>'+
        '<div class="cs-row">'+btn('feedBack','取消')+btn('feedCreate','确认创建',true)+'</div>';
      else if (task && task.id) {
        html+='<p>待查看 · '+(task.kind==='cards'?'抽卡存档':'偏好备份')+'</p><div class="cs-row">'+
          btn('feedCancel','撤销提醒')+btn('feedSeen','标为已读',true)+'</div>';
      } else {
        if (task) html+='<p>暂无待查看的提醒。</p>';
        html+='<div class="cs-row">'+btn('feedCards','提醒看存档')+btn('feedPrefs','提醒看偏好')+'</div>';
      }
      if (!asking) html+=btn('feedCheck','查看最新提醒');
      return html+'</details></section>';
    }
    async function handle(op,current) {
      if (op==='feedLoad') return catalog(current);
      if (op==='feedCards' || op==='feedPrefs' || op==='feedBack') {
        asking=op==='feedCards'?'cards':op==='feedPrefs'?'profile':'';
        return '';
      }
      if (op==='feedSeen' || op==='feedCancel') {
        if (!task || !task.id) throw Error('no_reminder');
        var result=await call('finishReminder',JSON.stringify({id:task.id,action:op==='feedSeen'?'seen':'cancel'}));
        if (!current()) return;
        check(result.done===true);
        clearTask(); task={empty:true};
        return op==='feedSeen'?'已标为看过。':'已撤销提醒。';
      }
      var creating=op==='feedCreate' && !!asking;
      if (!creating && op!=='feedCheck') return '';
      var data=creating?await call('remind',JSON.stringify({kind:asking,confirmed:true})):await call('reminder');
      if (!current()) return;
      clearTask();
      if (data.empty===true && !creating) { task={empty:true}; return ''; }
      check(typeof data.id==='string' && /^[a-f0-9]{24}$/.test(data.id) &&
        (data.kind==='cards'||data.kind==='profile') && positive(data.expiresAt,Number.MAX_SAFE_INTEGER));
      var delay=Math.max(0,Math.min(300000,data.expiresAt*1000-Date.now()));
      if (!delay) throw Error('no_reminder');
      task={id:data.id,kind:data.kind};
      alarm=setTimeout(function () { clearTask(); task={empty:true}; refresh(); },delay);
      return creating?'已创建同账号提醒，5 分钟内可查看。':'';
    }
    return {render:render, handle:handle, filter:filter, reset:reset, clearTask:clearTask};
  }
  w.PrivateFeed={create:create};
})(window);
