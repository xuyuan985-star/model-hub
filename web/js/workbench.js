/* AI 工作的会话工具。面板不创建会话、不管理模型配置。 */
(function(w){
  'use strict';
  var N=w.Native, pending={}, seq=0, ctx, catalog, installed=[], sessions=[], section='';
  var modes={count:'统计字数',unique:'排序去重',sha256:'SHA-256 校验'};
  function state(){try{return JSON.parse(N.workState())||{};}catch(e){return {};}}
  w.__workResult=function(id,res){
    var x=pending[id]; if(!x)return;
    delete pending[id]; clearTimeout(x.timer);
    if(res.error)x.reject(new Error(res.error)); else x.resolve(res.value);
  };
  function op(name,args){
    return new Promise(function(resolve,reject){
      if(!N || !N.workOp || state().bundled==null)return reject(new Error('当前版本没有此工具'));
      var id='w'+(++seq);
      pending[id]={resolve:resolve,reject:reject,timer:setTimeout(function(){
        w.__workResult(id,{error:'操作超时，请刷新状态后重试'});
      },name==='voice'?75000:240000)};
      try{N.workOp(id,name,JSON.stringify(args||{}));}catch(e){w.__workResult(id,{error:'工具服务未响应，请重试'});}
    });
  }
  // 共用 pending/seq 的通用桥请求（供 dsh_*、plugin_run/plugin_invoke 等使用，不拦截 bundled==null，resolve 内层 value）。
  function workRequest(name,args,timeoutMs){
    return new Promise(function(resolve,reject){
      if(!N || typeof N.workOp!=='function')return reject(new Error('当前版本没有本机桥接口'));
      var id='w'+(++seq);
      pending[id]={resolve:resolve,reject:reject,timer:setTimeout(function(){
        w.__workResult(id,{error:'操作超时，请刷新状态后重试'});
      },timeoutMs||120000)};
      try{N.workOp(id,name,JSON.stringify(args||{}));}catch(e){w.__workResult(id,{error:'工具服务未响应，请重试'});}
    });
  }
  w.workRequest=workRequest;
  function voice(action,text,params){return op('voice',Object.assign({action:action,text:text},params||{}));}
  function schema(name,desc,props){
    return {type:'function',function:{name:name,description:desc,parameters:{
      type:'object',properties:props,required:Object.keys(props),additionalProperties:false}}};
  }
  var actions=[],workBusy='',inventoryReady=false,restoring=null;
  var localName='local-lingda-text';
  function hasTextPlugin(){return installed.some(function(item){return item.name===localName;});}
  function localDescription(){return '灵搭文本 · '+localName+' · 整理 JSON 和提取 Markdown 大纲';}
  var configEntries=[],configProblem='';
  function usable(row){
    if(!row || !row.pkg || !row.key || !row.rev)return false;
    var bundle=installed.find(function(item){return item.name===row.pkg;});
    if(bundle && (!bundle.enabled || bundle.overridden || bundle.restartRequired || bundle.errorCode ||
      (bundle.version && row.rev!==bundle.version)))return false;
    return !row.staticEffects || !row.staticEffects.length || row.staticEffects.some(function(e){return e.type!=='open';});
  }
  async function loadActions(){
    actions=[];configEntries=[];inventoryReady=false;configProblem='';
    var rows=await op('pluginActions',{});
    if(!Array.isArray(rows))throw Error('插件能力清单异常');
    actions=rows.filter(usable);
    try{
      var configs=await op('pluginConfigList',{});
      if(!Array.isArray(configs))throw Error();
      configEntries=configs;
    }catch(_){configProblem='配置服务不可用，已保留可核实的动作。';}
    inventoryReady=true;
    return actions;
  }
  // WebView 重建时插件服务可能仍在，读取现有动作，不启动服务或安装插件。
  function restoreInventory(){
    var s=state();
    if(!s.plugins){inventoryReady=false;actions=[];installed=[];configEntries=[];return;}
    if(restoring)return restoring;
    if(inventoryReady||workBusy||!s.bundled||!s.ready)return;
    restoring=manage('refresh').finally(function(){restoring=null;});
    return restoring;
  }
  function actionNames(){return actions.map(function(a){return a.key+' '+a.label+(a.acceptsText===false?'（无需文字）':'');}).join('；').slice(0,3500);}
  var manager={start:'启动服务',stop:'停止服务',install:'安装',enable:'启用',disable:'停用'};
  var voiceModes={start:'开始连续语音对话',read:'自动朗读回复',stop:'结束语音陪伴'};
  function extras(s,arr){
    if(s.remote){
      arr.push(schema('pc_status','查本对话的电脑任务与结果。',{}));
      arr.push(schema('pc_stop','仅在用户明确要求停止电脑任务时使用。',{}));
    }
    if(s.bundled==null)return;
    arr.push(schema('voice_mode','语音陪伴。持续语音聊天 start，自动朗读 read，停止 stop。',{mode:{type:'string',enum:s.voice?Object.keys(voiceModes):['read','stop']}}));
    arr.push(schema('plugin_search','本地搜索插件，传短关键词，空串查已安装和可用动作。',{query:{type:'string'}}));
    if(s.bundled)arr.push(schema('plugin_manage','管理用户点名的插件，name 传准确包名。本地插件 local-lingda-text 能整理 JSON、提取 Markdown 大纲。start 和 stop 管理本机服务，name 填空串。',{
      action:{type:'string',enum:Object.keys(manager)},name:{type:'string'}}));
    if(s.plugins&&actions.length)arr.push(schema('plugin_run','调用指定的插件动作，只传用户指定的文本。动作：'+actionNames(),{
      key:{type:'string',enum:actions.map(function(a){return a.key;})},text:{type:'string',maxLength:4096}}));
  }
  function extraProposal(key,a,s){
    var thread=w.Chat.threadId();
    if(key==='voice_mode' && Object.keys(voiceModes).includes(a.mode) && (a.mode!=='start'||s.voice)){
      return {name:key,mode:a.mode,preview:voiceModes[a.mode],hint:a.mode==='start'?
        '开始后使用麦克风，识别的文字会逐轮发给当前模型，离开对话即停止。':'仅改变本对话的朗读设置。'};
    }
    if(key==='plugin_search'&&typeof a.query==='string'&&a.query.length<=64)
      return {name:key,query:a.query,hint:'将匹配的插件信息返回当前模型。',preview:a.query||'列出本机可用插件'};
    if(key==='plugin_manage'&&Object.keys(manager).includes(a.action)){
      var service=['start','stop'].includes(a.action);
      if(a.action==='install' && (a.name===localName||a.name==='灵搭文本')){
        if(hasTextPlugin())return {name:key,method:'start',preview:'灵搭文本已安装，刷新可用动作',hint:'刷新本机插件列表。'};
        return {name:key,method:'textPlugin',preview:localDescription(),
          hint:(!s.ready?'首次展开 Linux 需预留 1.6 GB。':'')+'安装并启用随包附带的插件，将重启本机插件服务。'};
      }
      var hit=market().find(function(p){return p.name===a.name||p.title===a.name||p.spec===a.name;});
      if(!service&&a.action!=='install'&&!hit&&installed.some(function(i){return i.name===a.name;})){
        hit={spec:a.name,title:a.name};
      }
      if(!service&&!hit)return null;
      return {name:key,method:a.action,preview:manager[a.action]+(service?'':' · '+hit.title+' · '+hit.spec),
        data:service?{}:{name:hit.name||hit.title,spec:hit.spec,enabled:a.action==='enable'},
        hint:(!s.ready?'首次会展开 Linux，需预留 1.6 GB。':'')+'在本机运行。第三方插件可执行代码，请核实来源。'};
    }
    if(key==='plugin_run'&&s.plugins){
      var row=actions.find(function(i){return i.key===a.key&&usable(i);});
      if(!row||typeof a.text!=='string'||a.text.length>4096)return null;
      if(row.acceptsText===false&&a.text)return null;
      return {name:key,preview:a.text||'无文字输入',hint:row.pkg+' · '+row.label+'。结果将返回当前模型。',
        data:{key:row.key,rev:row.rev,text:a.text}};
    }
    if(s.remote&&(key==='pc_status'||key==='pc_stop'))return {name:key,preview:s.remote,
      hint:key==='pc_status'?'将本对话对应的电脑任务状态和回复发送给当前模型。':'只停止当前对话关联的电脑任务。',
      data:{host:s.remote,pairing:s.pairing,thread:thread}};
    return null;
  }
  async function pc(method,data){
    var reply=await op(method,data);
    var result=method==='pc_send'?reply.previous:method==='pc_status'&&!data.job?reply:null;
    if(result&&result.job&&result.done)w.Core.emit('computerResult',data,result);
    return reply;
  }
  async function execute(x){
    if(x.media)throw new Error('请在当前对话中明确提出创作需求。');
    if(x.name==='voice_mode')return {voice:x.mode,reply:x.mode==='start'?'语音陪伴已就绪，请在下方开始说话。':x.preview+'。'};
    if(x.name==='plugin_search'){
      var list=market().filter(function(p){return [p.name,p.desc,p.title].join(' ').toLowerCase().includes(x.query.toLowerCase());})
        .slice(0,10).map(function(p){return p.title+' · '+p.name+' · '+p.desc;}).join('\n');
      if(!x.query||localDescription().toLowerCase().includes(x.query.toLowerCase())) list=localDescription()+'\n'+list;
      return '已安装：'+(installed.map(function(i){return i.name;}).join('，')||'未读取')+
        '。已开放动作：'+(actionNames()||'暂无')+'。目录匹配：'+(list||'无');
    }
    if(x.name==='plugin_manage'){
      if(x.method==='stop'){
        await op('pluginsStop');actions=[];installed=[];inventoryReady=false;return {reply:'已停止本机插件服务。'};
      }
      if(!state().ready)await op('setup');
      if(x.method==='textPlugin'){
        installed=await op('textPlugin');
        await loadActions();
        if(!actions.some(function(item){return item.pkg===localName;}))throw new Error('未找到文本插件动作，请刷新已安装插件。');
        return {reply:'灵搭文本已启用。可以让我整理 JSON 或提取 Markdown 大纲。'};
      }
      if(!state().plugins)installed=await op('pluginsStart');
      else if(x.method==='start')installed=await op('plugins');
      if(x.method!=='start'){
        installed=await op(x.method==='install'?'install':'enable',x.data);
        var item=installed.find(function(p){return x.data.name===p.name||x.data.spec.indexOf(p.name+'@')===0;});
        if(!item || x.method!=='install'&&item.enabled!==x.data.enabled)throw new Error('未能确认插件状态，请刷新插件工坊。');
      }
      await loadActions();
      if(item && (item.errorCode||item.restartRequired||item.overridden))throw Error('当前插件还未生效，请检查配置或重启服务');
      return {reply:x.preview+'已完成。可调用 '+actions.length+' 个插件动作。'+(x.method==='install'?'新装插件默认关闭。':'')};
    }
    if(x.name==='pc_send'){
      var sent=await pc(x.name,x.data);
      return {reply:'电脑已接收任务，结果将在这里显示。',pc:{host:x.data.host,pairing:x.data.pairing,thread:x.data.thread,job:sent.job}};
    }
    var res=x.name==='pc_status'?await pc(x.name,x.data):await op(x.name,x.data);
    if(x.name==='pc_status')return res.state+'\n'+res.text;
    if(x.name==='pc_stop')return {reply:res};
    return res;
  }
  function tools(){
    var s=state(), arr=[];
    if(s.ready)arr.push(schema('linux_text','在本机 Linux 统计换行、单词、字符和字节(count)，按行排序去重(unique)或计算 SHA-256(sha256)。原样传入用户文本。',{
      mode:{type:'string',enum:Object.keys(modes)},text:{type:'string',maxLength:8192}}));
    if(s.remote)arr.push(schema('pc_send','仅当本轮用户明确要求把任务发送给本人已连接的电脑时使用。仅提交任务，不代表已完成。',{
      text:{type:'string',maxLength:4096}}));
    extras(s,arr);
    return w.Studio?arr.concat(w.Studio.mediaTools()):arr;
  }
  function describe(f){
    var a;try{a=JSON.parse(f.arguments);}catch(e){return null;}
    if(!a)return null;
    if(w.Studio && /^generate_(image|video)$/.test(f.name))return w.Studio.mediaProposal(f.name,a);
    if(!['linux_text','pc_send'].includes(f.name))return extraProposal(f.name,a,state());
    if(!a || typeof a.text!=='string'||!a.text.trim())return null;
    var s=state();
    if(f.name==='linux_text' && s.ready && Object.prototype.hasOwnProperty.call(modes,a.mode) && a.text.length<=8192)
      return {name:f.name,preview:a.text,data:{mode:a.mode,text:a.text},hint:modes[a.mode]+' · 仅处理以下文本，结果将返回当前模型。'};
    if(f.name==='pc_send' && s.remote && a.text.length<=4096)
      return {name:f.name,preview:a.text,data:{host:s.remote,pairing:s.pairing,text:a.text,thread:w.Chat.threadId()},
        hint:'仅将以下任务发送到 '+s.remote+'，电脑将使用自身配置执行。'};
    return null;
  }
  function market(){
    if(!catalog)try{
      var data=JSON.parse(N.readAsset('web/seed/work-market.json'));
      if(!Array.isArray(data))return [];
      catalog=data.filter(function(p){return p&&p.name&&p.spec&&p.title;});
    }catch(e){return [];}
    return catalog;
  }
  function esc(x){return ctx.esc(String(x||''));}
  function button(action,label,primary){return '<button type="button" class="'+(primary?'wk-primary':'wk-link')+'" data-work="'+action+'">'+esc(label)+'</button>';}
  function header(id,name,detail){
    return '<button type="button" class="wk-option" data-work="tab-'+id+'" aria-expanded="'+(id===section)+'">'+
      w.LingdaIcon(id)+'<span><b>'+name+'</b>'+(detail?'<small>'+esc(detail)+'</small>':'')+'</span>'+w.LingdaIcon(id==='linux'?'down':'arrow')+'</button>';
  }
  function workshop(c){
    if(w.RemoteUI)w.RemoteUI.leave();
    c.panel('插件工坊','<div class="wk-shop"></div>');
    w.Workshop.inChat(c.el.querySelector('.wk-shop'),c.insert);
  }
  function workInventory(){
    var rows=[{name:localName,title:'灵搭文本',desc:'整理 JSON、提取 Markdown 大纲。随包附带，可离线安装。',local:true},
      {name:'dsh-go-example-toolbox',title:'会话工具箱',en:'Session toolbox',desc:'DSH Go 官方示例，支持字数统计、选择模板和标记会话。可离线安装。',
       enDesc:'DSH Go sample with character count, templates and session markers. Available offline.',local:true}].concat(market());
    var running=state().plugins;
    var byName=new Map();
    rows.forEach(function(p){byName.set(p.name,Object.assign({},p,{actions:[]}));});
    if(running){
      installed.forEach(function(b){
        if(!byName.has(b.name))byName.set(b.name,{name:b.name,title:b.name,desc:b.description||'',actions:[]});
        byName.get(b.name).bundle=b;
      });
      actions.forEach(function(a){
        // A live dshGo handler can be loaded by an existing profile or a
        // host overlay without being an installable manager bundle.
        if(!byName.has(a.pkg))byName.set(a.pkg,{name:a.pkg,title:a.pkg,desc:'运行时已加载',actions:[]});
        var p=byName.get(a.pkg), b=p.bundle;
        if(!b)b=p.bundle={name:a.pkg,version:a.rev,enabled:true,readOnly:true,runtimeOnly:true};
        if(!b||!b.enabled||b.overridden||b.restartRequired||b.errorCode)return;
        if(a.staticEffects&&a.staticEffects.length&&a.staticEffects.every(function(e){return e.type==='open';}))return;
        p.actions.push(a);
      });
      configEntries.forEach(function(e){
        var item=byName.get(e.name),b=item&&item.bundle;
        if(!b || !b.enabled || b.runtimeOnly || b.errorCode || b.overridden || b.restartRequired)return;
        (item.configs||(item.configs=[])).push(e);
      });
    }
    var items=Array.from(byName.values());
    return {items:items,busy:workBusy,running:running,configProblem:configProblem,count:running?installed.length:0,actions:items.reduce(function(n,p){return n+p.actions.length;},0)};
  }
  async function manage(key,name){
    if(workBusy)throw new Error('上一项插件操作尚未完成');
    workBusy=key;actions=[];configEntries=[];
    try{
      inventoryReady=false;
      if(key==='stop'){await op('pluginsStop');installed=[];actions=[];return;}
      if(!state().ready)await op('setup');
      if(key==='local'){
        if(name!==localName && name!=='dsh-go-example-toolbox')throw new Error('请选择内置插件');
        installed=await op(name===localName?'textPlugin':'toolboxPlugin');
      }
      else{
        if(!state().plugins)installed=await op('pluginsStart');
        if(key==='refresh')installed=await op('plugins');
        if(key==='install'){
          var pkg=market().find(function(x){return x.name===name;});
          if(!pkg)throw new Error('目录中没有这个插件');
          installed=await op('install',{spec:pkg.spec});
        }
        if(['enable','disable','remove'].includes(key)){
          installed=await op(key==='remove'?'remove':'enable',{name:name,enabled:key==='enable'});
        }
      }
      await loadActions();
      var target=installed.find(function(x){return x.name===name;});
      if((key==='remove'&&target)||(['install','local','enable','disable'].includes(key)&&!target)||
        (key==='enable'&&!target.enabled)||(key==='disable'&&target.enabled))throw new Error('插件状态未更新，请刷新查看');
    }finally{workBusy='';}
  }
  function showDshState(c,node){
    if(!node || !w.workRequest)return;
    var timer, waiting=false, started=0, observedStart=false, refreshPending=false;
    function visible(){return c===ctx && node.isConnected && !!node.getClientRects().length;}
    function paint(label,state){
      node.dataset.state=state;
      node.textContent=label;
      node.setAttribute('aria-label',label+'，刷新引擎状态');
      var perm=c.el.querySelector('#wkDshPermBox');
      if(perm && w.ChatDshFusion && (state==='ready'||(state!=='reading' && perm._engineReady))){
        perm._engineReady=state==='ready';
        w.ChatDshFusion.renderPermBox(perm);
      }
    }
    function check(){
      clearTimeout(timer);
      if(waiting || !visible())return;
      waiting=true;
      w.workRequest('dsh_state',{},8000).then(function(st){
        waiting=false;
        if(!visible())return;
        if(refreshPending){refreshPending=false;check();return;}
        var d=st && (st.value && typeof st.value==='object'?st.value:st);
        if(!d){paint('重新查询','error');return;}
        if(d.ready || (d.connected && d.ready!==false) || d.enginePhase==='ready'){
          paint('运行中','ready');
          return;
        }
        if(d.phase==='error'){paint('连接中断','error');return;}
        // installPhase may retain the last completed install step. Only use
        // it while the rootfs is actually being prepared.
        var starting=!!(d.enginePhase==='starting' || d.connected || /^(starting|connecting|installing)$/.test(d.phase) ||
          (!d.linuxReady && d.installPhase));
        observedStart=observedStart||starting;
        if(!starting && (observedStart || !c.dsh || Date.now()-started>6500)){
          paint('使用时启动','idle');return;
        }
        if(Date.now()-started>90000){paint('重新查询','error');return;}
        paint(starting?'启动中…':'使用时启动',starting?'starting':'idle');
        timer=setTimeout(check,Date.now()-started>20000?3500:1500);
      },function(){
        waiting=false;
        if(refreshPending){refreshPending=false;check();return;}
        if(visible())paint('重新查询','error');
      });
    }
    node.refreshStatus=function(){
      if(!visible())return;
      started=Date.now();
      if(waiting){refreshPending=true;return;}
      check();
    };
    node.onclick=function(){
      if(waiting)return;
      started=Date.now();observedStart=false;
      paint('查询中…','reading');check();
    };
    started=Date.now();
    check();
  }
  function refreshDshState(){
    var el=ctx && ctx.el && ctx.el.querySelector('#wkDshSub');
    if(el && el.refreshStatus)el.refreshStatus();
  }
  function draw(){
    var s=state();
    var h='<div class="wk-line wk-identity"><img class="wk-avatar" src="'+esc(ctx.avatar||'assets/lingda.svg')+'" alt="">'+
      '<b>'+esc(ctx.persona||'灵搭')+'<small>'+esc(ctx.model||'未选择模型')+'</small></b><button data-chact="personas" class="wk-link">人格卡</button></div>'+
      (ctx.phoneHint?'<p class="wk-hint">'+esc(ctx.phoneHint)+'</p>':'')+
        '<div class="wk-dsh-card"><div class="wk-dsh-top"><span class="wk-dsh-ic">'+w.LingdaIcon('cpu')+'</span><span class="wk-dsh-info"><b>本机 DSH</b><button type="button" id="wkDshSub" aria-label="刷新引擎状态">查询中…</button></span></div>'+
        (!ctx.dsh?'<p class="wk-hint wk-dsh-help">在当前对话里处理文件、运行命令。</p>':'')+
        '<div class="wk-dsh-actions">'+(ctx.dsh?
          '<button type="button" class="wk-link" data-chact="dshModels">切换模型</button>':
          '<button type="button" class="wk-primary-sm" data-chact="openDsh">启用 DSH</button>')+
        '<button type="button" class="wk-link" data-chact="openDshFiles">工作区文件</button><button type="button" class="wk-link" data-chact="openDshTerm">本机终端</button></div>'+
        (ctx.dsh?'<div id="wkDshPermBox" class="ch-dperm"></div>':'')+'</div>'+
      '<div class="wk-sec-t">设备与工具</div><div class="wk-tools">'+
      '<div class="wk-handset"><button class="wk-option" data-chact="phone">'+w.LingdaIcon('phone')+'<span><b>手机助手</b></span>'+w.LingdaIcon('arrow')+'</button>'+
      (w.PhoneAgent ? w.PhoneAgent.approvalButton() : '') + '</div>' +
      header('linux','文本工具','');
    var text=ctx.localText;
    if(section==='linux'&&!s.bundled&&!s.ready){
      h+='<div class="wk-group"><button disabled>准备 Linux</button><small>当前版本缺少 Linux 组件，请使用含工作引擎的安装包。</small></div>';
    }else if(section==='linux'){
      h+='<div class="wk-group">'+(s.ready?'<div class="fld"><select id="wkMode" aria-label="文本工具">'+Object.keys(modes).map(function(m){return '<option value="'+m+'" '+(m===text.mode?'selected':'')+'>'+modes[m]+'</option>';}).join('')+'</select></div>'+
        '<textarea id="wkText" maxlength="8192" rows="4" placeholder="粘贴需要处理的文本">'+esc(text.input)+'</textarea>'+button('run','在本机处理',true)+
        (text.result?'<div id="wkTextResult"><pre class="wk-output">'+esc(text.result)+'</pre>'+button('insert','带回当前对话')+'</div>':'')+button('setup','检查运行环境'):
        s.bundled?'<p class="wk-hint">首次展开请预留 1.6 GB，模型仍按需下载。</p>'+button('setup','准备 Linux',true):'')+'</div>';
    }
    h+=header('pc','电脑任务',s.remote||(s.relaySaved?'已配对':'Remote · 绑定电脑'));
    if(section==='pc'){
      h='';
      if(s.remote){
        var previous=ctx.lastPC(),job=previous&&previous.computer;
        h+='<div class="wk-group wk-pc-send"><b>直接交给电脑</b><p class="wk-hint">只发送下方文字，不附带聊天记录。回复会回到当前对话。</p>'+
        '<textarea id="pcPrompt" maxlength="4096" rows="3" placeholder="输入电脑任务"></textarea>'+button('directPC','确认并发送',true)+
        (job&&job.host===s.remote&&job.pairing===s.pairing?'<small>本会话最近任务 · '+esc(job.state||'等待回复')+'</small>':'')+'</div>';
      }
      if(s.relayReady&&w.RemoteUI)h+='<div id="wkRemote" class="wk-group"></div>';
      else if(s.bundled==null)h+='<div class="wk-group"><button disabled>连接电脑</button><small>当前版本没有电脑连接组件。</small></div>';
      else h+='<div class="wk-group">'+(s.remote?'<p class="wk-hint">当前主机有 '+sessions.length+' 个会话，'+sessions.filter(function(i){return i.running;}).length+' 个运行中。请在聊天中明确说「发给电脑」。</p>'+
        '<div class="wk-actions">'+button('pcList','刷新状态')+button('pcStop','停止本对话任务')+'</div>'+button('disconnect','断开连接'):
        '<p class="wk-hint">当前安装包无法使用 Remote 扫码。填写你电脑上 dsh web 服务的 HTTPS 配对链接。连接只在应用运行期间有效，不会把链接交给模型。</p>'+
        '<input id="wkPair" type="password" autocomplete="off" placeholder="https://主机/?token=…">'+button('pair','连接电脑',true))+'</div>';
    }
    if(section!=='pc')h+='</div><div class="wk-sec-t">扩展与陪伴</div><div class="wk-tools">'+
      '<button class="wk-option" data-work="workshop">'+w.LingdaIcon('plugin')+'<span><b>插件工坊</b></span>'+w.LingdaIcon('arrow')+'</button>'+
      header('pet','桌宠','')+header('voice','语音陪伴',ctx.auto()?'自动朗读中':'')+'</div>';
    if(section==='voice'){
      h='<div class="wk-group bd-voice">'+w.Companion.profile(ctx)+(ctx.pane===0?'<p class="wk-hint">'+(s.voice?'使用系统语音识别，语音输入后可编辑再发送。':'本机未提供语音识别服务，可用输入法语音输入。')+'自动朗读使用本机离线中文语音。</p>'+
      '<div class="wk-actions">'+button('auto',ctx.auto()?'关闭自动朗读':'自动朗读回复')+button('quiet','停止朗读')+'</div>'+(s.voice?button('call','连续语音对话',true)+button('mic','语音输入') :'<button disabled>本机暂不支持语音输入</button>'):'')+'</div>';
    }
    var body=ctx.el.querySelector('.wk-work');
    var title=section==='pc'?'电脑任务 · Remote':section==='voice'?(ctx.pane===2?'桌宠':'语音陪伴'):'工具箱';
    if(!body||section==='pc'||section==='voice'&&!body.querySelector('.bd-room'))ctx.panel(title,'<div class="wk-work">'+h+'</div>');
    else {
      body.innerHTML=h;
      var heading=ctx.el.querySelector('.ch-page-hd h2');
      if(heading)heading.textContent=title;
    }
    if(ctx.dsh && w.ChatDshFusion && ctx.el.querySelector('#wkDshPermBox')) w.ChatDshFusion.renderPermBox(ctx.el.querySelector('#wkDshPermBox'));
    showDshState(ctx,ctx.el.querySelector('#wkDshSub'));
    var input=ctx.el.querySelector('#wkText'),mode=ctx.el.querySelector('#wkMode');
    if(input)input.oninput=mode.onchange=function(){
      text.input=input.value;text.mode=mode.value;text.result='';
      var stale=input.parentNode&&input.parentNode.querySelector('#wkTextResult');
      if(stale)stale.remove();
    };
    if(section==='voice')w.Companion.mount(ctx,draw);
    if(w.RemoteUI){
      var remote=ctx.el.querySelector('#wkRemote');
      var pairingContext=Object.assign({},ctx,{refresh:function(){if(ctx.el.querySelector('#wkRemote'))draw();}});
      w.RemoteUI.mount(remote,pairingContext,op);
    }
  }
  var active='', progress=0;
  function show(c){
    ctx=c;if(c.section==='plugins')return workshop(c);section=c.section||'';draw();
    var tab=c.el.querySelector('.wk-tools [aria-expanded=true]');
    if(tab)tab.scrollIntoView({block:'start'});
  }
  function click(b){
    var key=b.dataset.work, data={}, s=state(), c=ctx;
    if(!c||!c.el.contains(b))return;
    if(key.indexOf('tab-')===0){
      if(key==='tab-pet'||key==='tab-voice'){
        section='voice';c.pane=key==='tab-pet'?2:0;
      }else section=section===key.slice(4)?'':key.slice(4);
      draw();
      if (section==='linux') w.PageMotion.enter(c.el.querySelector('.wk-option[aria-expanded=true] + .wk-group'),0,true);
      return;
    }
    if(key==='workshop')return workshop(c);
    if(key==='directPC'){
      var entry=c.el.querySelector('#pcPrompt');
      if(!entry||!entry.value.trim())return c.toast('先填写要交给电脑的任务');
      b.disabled=true;
      c.sendPC(entry.value).catch(function(e){c.toast(e.message||'电脑任务发送失败');}).finally(function(){b.disabled=false;});
      return;
    }
    if(key==='call')return c.call();
    if(key==='mic')return c.mic();
    if(key==='auto'){c.toggle();draw();return;}
    if(key==='quiet'){c.quiet();return;}
    if(key==='insert')return c.insert(c.localText.result,'linux');
    if(active)return c.toast('上一项操作尚未结束');
    if(key==='run'){
      if(!c.localText.input.trim())return c.toast('请先填写文本');
      key='linux_text';data={text:c.localText.input,mode:c.localText.mode};
    }else if(key==='pair'){
      var field=c.el.querySelector('#wkPair');
      if(!field||!/^https:\/\/[^/]+/i.test(field.value.trim()))return c.toast('请填写完整的 HTTPS 配对链接');
      data.url=field.value.trim();field.value='';
    }else if(key==='pcList'||key==='pcStop'){
      data.host=s.remote;data.thread=c.thread;data.pairing=s.pairing;
      if(!s.remote)return c.toast('电脑已断开，请先重新连接');
      if(key==='pcStop'){
        w.LayerStack.confirm({title:'停止电脑任务',text:'停止这段对话关联的电脑任务？',okText:'停止任务',cancelText:'取消',danger:true}).then(function(ok){
          if(!ok)return;
          runWorkOp();
        }).catch(function(e){c.toast(e&&e.message||String(e));});
        return;
      }
    }
    function runWorkOp(){
      active=key;b.disabled=true;b.textContent='处理中…';
      progress=setInterval(function(){if(b.isConnected)b.textContent=state().phase||'处理中…';},750);
      op(key,data).then(function(v){
        if(key==='linux_text'&&c.localText.input===data.text&&c.localText.mode===data.mode)c.localText.result=v;
        if(key==='pair'||key==='pcList')sessions=v;
        if(key==='disconnect')sessions=[];
        if(key==='setup'||key==='pcStop'||key==='disconnect')c.toast(v);
        if(key==='pair')c.toast('已连接电脑');
      }).catch(function(e){c.toast(e.message);}).then(function(){
        clearInterval(progress);active='';
        if(ctx.thread===c.thread&&ctx.el.querySelector('.wk-work')&&(key!=='linux_text'||section==='linux'))draw();
      });
    }
    runWorkOp();
  }
  w.Workbench={inventory:workInventory,restoreInventory:restoreInventory,manage:manage,restore:function(){if(w.RemoteUI)w.RemoteUI.restore(op);},state:state,show:show,click:click,voice:voice,tools:tools,describe:describe,execute:execute,pc:pc,refreshDshState:refreshDshState};
})(window);
