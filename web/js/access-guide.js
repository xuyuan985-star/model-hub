/* First-run permission choices. Re-read Android state after every system screen. */
(function(w,d){
  'use strict';
  var n=w.Native, key='lingda.access.v1', stage,root,awaiting='',err='',focus,initial;
  try{initial=n.setupStep();}catch(_){}
  var items=[
    ['camera','扫码连接电脑','识别 DSH Remote 配对码','使用后置相机读取电脑上的配对二维码。相机只在扫码时打开，画面在本机识别。','相机','也可粘贴配对链接或选择二维码截图。'],
    ['record_audio','语音陪伴','语音输入与连续对话','开启语音后，灵搭会使用麦克风。连续对话会把识别文字发给当前对话模型。','麦克风','不授权仍可打字和朗读回复。'],
    ['notifications','任务通知','查看任务进度，随时停止','显示手机助手的运行状态和停止按钮。通知还可用于你开启的其他提醒。','通知','也可以回到 AI 工作，查看和停止任务。'],
    ['accessibility','手机助手','让灵搭按确认的任务操作手机','开启后，灵搭可以读取屏幕文字、点击控件和输入内容。你确认跨应用任务后，屏幕文字可能发送给当前模型。','无障碍服务','在系统设置中找到灵搭的协作助手，核对服务说明后自行开启。普通聊天和电脑配对无需此权限。'],
    ['overlay','悬浮确认卡','在其他应用上方查看任务控制条','让灵搭在其他应用上方显示确认、暂停和停止控件。敏感操作仍然需要你单独确认。','显示在其他应用上层','可在系统设置中选择灵搭并开启。跳过后，部分确认需要切回应用处理。']
  ];
  function read(){try{return JSON.parse(localStorage.getItem(key)||'null');}catch(e){return null;}}
  function save(){try{localStorage.setItem(key,JSON.stringify(stage));}catch(e){}}
  function enabled(id){
    try{return id==='notifications'?!!n.canNotify():!!n.hasPermission(id);}catch(e){return false;}
  }
  function selected(){return items.filter(function(row){return stage.ids.includes(row[0]);});}
  var agExtSync=false;
  if(w.LayerStack&&typeof w.LayerStack.onChange==='function'&&typeof w.LayerStack.hasExternal==='function'){
    w.LayerStack.onChange(function(){
      if(agExtSync||!root||w.LayerStack.hasExternal('access-guide'))return;
      var pAg2=agExtSync;agExtSync=true;
      try{var r=root;root=null;awaiting='';try{r.style.zIndex='';r.remove();}catch(eR){}}finally{agExtSync=pAg2;}
    });
  }
  function finish(){
    stage={done:true};save();awaiting='';
    var pAg=agExtSync;agExtSync=true;try{if(w.LayerStack)w.LayerStack.detachExternal('access-guide');}catch(e){}finally{agExtSync=pAg;}
    if(root&&root.style)root.style.zIndex='';
    root.remove();root=null;
    if(initial==='permissions'){initial='done';try{n.advanceSetup('done');}catch(_){}}
    if(focus&&focus.isConnected)focus.focus();
  }
  function next(){
    stage.index++;stage.view=stage.index>=selected().length?'summary':'ask';
    err='';save();paint();
  }
  function back(){
    if(!root)return false;
    if(stage.view==='choose'){finish();return true;}
    awaiting='';err='';stage.view='choose';save();paint();return true;
  }
  function button(action,text){
    return '<button type="button" data-guide="'+action+'">'+text+'</button>';
  }
  function tick(){return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l4 4L19 6" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5"/></svg>';}
  function paint(){
    if(!root)return;
    var choose=stage.view==='choose',summary=stage.view==='summary',rows=selected();
    var main='',foot='',heading='',sub='';
    if(choose){
      heading='你想让灵搭做什么？';
      sub='选择想用的功能，稍后逐项确认权限。只想聊天或看榜单，可以直接跳过。';
      main='<div class="ag-choices">'+items.map(function(a){
        var on=enabled(a[0]);
        return '<button data-guide="select" data-name="'+a[0]+'" aria-pressed="'+(!on&&stage.ids.includes(a[0]))+'" '+(on?'disabled':'')+'><span><b>'+a[1]+'</b><small>'+a[2]+'</small></span>'+(on?'<em>已开启</em>':'<i>'+tick()+'</i>')+'</button>';
      }).join('')+'</div>';
      foot=button('continue',rows.length?'逐项设置 · '+rows.length:'直接进入灵搭');
    }else if(summary){
      heading='权限设置完成';
      sub='以后可以在「我的 → 权限引导」中补开。已授权的项目可以在系统设置里关闭。';
      main='<div class="ag-choices">'+items.map(function(a){
        var on=enabled(a[0]);
        return '<button data-guide="review" data-name="'+a[0]+'" '+(on?'disabled':'')+'><b>'+a[1]+'</b><em class="'+(on?'':'ag-off')+'">'+(on?'已开启':'未开启　›')+'</em></button>';
      }).join('')+'</div>';
      foot=button('done','进入灵搭');
    }else{
      var a=rows[stage.index],id=a[0],on=enabled(id),again=stage.tried.includes(id);
      heading=a[1];sub=a[3];
      main='<div class="ag-focus"><small>需要的权限</small><b>'+a[4]+'</b><p>'+a[5]+'</p></div>'+
        '<p class="ag-state" role="status">'+(err|| (on?'已允许使用'+a[4] : again?'尚未开启，可以稍后再设。':''))+'</p>';
      foot=on?button('next','继续'):button('allow',awaiting?'等待系统确认…':again?'打开系统设置':id==='overlay'||id==='accessibility'?'前往系统设置':'申请'+a[4]+'权限')+button('next','跳过此项');
    }
    var key = stage.view + (choose || summary ? '' : stage.index);
    var previous = root.dataset.step, old = root.querySelector('main'), top = old && old.scrollTop;
    root.dataset.step = key;
    root.innerHTML='<header><div><img src="assets/lingda.svg" alt="">灵搭</div>'+(summary?'':button('done',choose?'全部跳过':'稍后再设'))+'</header>'+
      '<main><div class="ag-step">'+(choose?'欢迎使用':summary?'授权概览':'设置权限　'+(stage.index+1)+' / '+rows.length)+'</div>'+
      '<h1 tabindex="-1">'+heading+'</h1><p>'+sub+'</p>'+main+'</main><footer>'+foot+'</footer>';
    var content = root.querySelector('main');
    if (previous === key) content.scrollTop = top || 0;
    else if (previous) w.PageMotion.enter(content, choose ? -1 : 1, true);
    var allow=root.querySelector('[data-guide=allow]');if(allow)allow.disabled=!!awaiting;
  }
  function result(id){
    if(!root||id!==awaiting)return;
    awaiting='';paint();
  }
  function authorize(){
    var id=selected()[stage.index][0];
    if(enabled(id)){next();return;}
    var again=stage.tried.includes(id);
    if(!again)stage.tried.push(id);
    awaiting=id;save();paint();
    try{
      if(again&&id!=='overlay'&&id!=='accessibility'||id==='notifications'&&JSON.parse(n.info()||'{}').sdk<33)n.permissionSettings(id);
      else n.requestPermission(id);
    }catch(e){awaiting='';err='请从系统设置中手动开启。';paint();}
  }
  function act(e){
    var b=e.target.closest('[data-guide]');if(!b||b.disabled)return;
    var id=b.dataset.name;
    switch(b.dataset.guide){
      case 'done':finish();return;
      case 'select':
        if(stage.ids.includes(id))stage.ids=stage.ids.filter(function(k){return k!==id;});
        else stage.ids.push(id);
        save();paint();break;
      case 'continue':
        if(!stage.ids.length){finish();return;}
        stage.index=-1;next();break;
      case 'allow':if(e.isTrusted&&!awaiting)authorize();break;
      case 'next':awaiting='';next();break;
      case 'review':stage.ids=[id];stage.index=0;stage.view='ask';save();paint();break;
    }
  }
  function open(resume){
    if(root)return;
    focus=d.activeElement;
    // Restore in display order. Never replay an interrupted system permission request.
    var known=items.map(function(row){return row[0];});
    function valid(list){return known.filter(function(id){return Array.isArray(list)&&list.includes(id);});}
    resume=resume||{};
    stage={view:'choose',ids:valid(resume.ids),tried:valid(resume.tried),index:0};
    if(resume.view==='summary')stage.view='summary';
    if(resume.view==='ask'&&Array.isArray(resume.ids)&&stage.ids.length===resume.ids.length&&
       Number.isInteger(resume.index)&&resume.index>=0&&resume.index<stage.ids.length){
      stage.view='ask';stage.index=resume.index;
    }
    err='';awaiting='';save();
    root=d.createElement('section');root.id='accessGuide';root.setAttribute('role','dialog');
    root.setAttribute('aria-modal','true');root.setAttribute('aria-label','权限引导');
    d.body.appendChild(root);root.addEventListener('click',act);
    paint();root.querySelector('h1').focus();
    var pAo=agExtSync;agExtSync=true;try{if(w.LayerStack)w.LayerStack.attachExternal('access-guide',root,{kind:'modal',selfMask:true,onBack:function(){if(!root)return true;back();return true;},onClosed:function(){}});}catch(e){}finally{agExtSync=pAo;}
  }
  if(w.BackDispatcher)w.BackDispatcher.register('access-guide',function(){return root?!!back():false;},1000);
  var resume=w.__onResume;
  w.__onResume=function(){
    if(root){if(awaiting)result(awaiting);else paint();}
    if(resume)return resume.apply(w,arguments);
  };
  var prior=w.__permResult;
  w.__permResult=function(id,ok){if(root&&awaiting===id)result(id);else if(prior)prior(id,ok);};
  function offer(page){
    if(initial)return;
    try{if(!n.guideAvailable()||root||(read()||{}).done||!page||page.querySelector('.ws-welcome'))return;}catch(_){return;}
    var box=d.createElement('aside');
    box.className='ws-welcome';
    box.innerHTML='<button data-start="try"><b>第一次用 AI？试做清单　›</b><small>在本机体验，不用开权限</small></button>'+
      '<button data-start="permissions">权限用途</button><button data-start="skip">跳过</button>';
    page.prepend(box);
    box.onclick=function(e){
      var btn=e.target.closest('[data-start]');if(!btn)return;
      box.remove();
      if(btn.dataset.start==='permissions')return open(read());
      stage={done:true};save();
      if(btn.dataset.start==='try'){
        d.querySelector('#tabs [data-tab=chat]').click();
        var sample=d.querySelector('.ch-body [data-ws=sample]');
        if(sample)sample.click();
      }
    };
  }
  w.AccessGuide={open:function(){open();},offer:offer};
  function permissions(){
    initial='permissions';
    try{n.advanceSetup(initial);}catch(_){}
    open(read());
  }
  if((read()||{}).done===true&&initial&&initial!=='done'){
    initial='done';try{n.advanceSetup('done');}catch(_){}
  }
  if(initial==='account'&&w.RegistrationPage&&!w.RegistrationPage.saved()){
    w.RegistrationPage.showAccount(permissions);
  }else if(initial==='permissions'||initial==='account')permissions();
  else offer(d.querySelector('#page'));
})(window,document);
