(function(w){
  'use strict';
  var N=w.Native;
  var builtIn=false,services,canSpend;
  try{builtIn=N.trialBuild()===true&&!w.AccountRoutes;}catch(e){}
  var esc=w.Core.esc;
  var flash='deepseek-v4.1-flash-1214';
  var models={
    'minimax-m4':'MiniMax M4',[flash]:'DeepSeek V4.1 Flash 1214',
    'deepseek-v4.1-flash-eco':'DeepSeek V4.1 Flash Eco','glm-5.4':'GLM-5.4',
    'muse-ember-1.1':'Muse Ember 1.1'
  };
  var images={'nano-banana-3':'Nano Banana 3','seedream-5.5':'Seedream 5.5','seedream-5.0':'Seedream 5.0'};
  var videos={'magi-2':'Magi-2'};
  var defaultVideo=Object.keys(videos)[0];
  function supported(id){
    return typeof id==='string'&&(Object.prototype.hasOwnProperty.call(images,id)||Object.prototype.hasOwnProperty.call(videos,id));
  }
  function modelKind(id){return supported(id)?(videos[id]?'video':'image'):'';}
  function external(t){return t.route&&t.route.id!=='builtin';}
  function supportedJob(t){
    if(!external(t))return builtIn&&supported(t.model);
    return ['image','video'].includes(t.route.kind)&&t.model===t.route.model&&
      typeof t.requestId==='string'&&/^[a-f0-9]{32}$/.test(t.requestId);
  }
  function film(t){return external(t)?t.route.kind==='video':!!videos[t.model];}
  var ratios=['1:1','16:9','9:16'];
  var all=Object.assign({},models,images,videos), selection='chat',ratio=ratios[0];
  var endpoint='https://amr-link.open-design.ai/v1';
  var pending={}, serial=0, active=new Map(), waiting=new Map(), limit=2;
  function inPeriod(t){return t>=Date.UTC(2026,11,11,16) && t<Date.UTC(2026,11,17,16);}
  function campaign(now){
    var t=now==null?Date.now():now;
    var period='限时无限 · 2026 年 12 月 12 日至 17 日（北京时间）';
    return period+(t<Date.UTC(2026,11,11,16)?' · 未开始':t>=Date.UTC(2026,11,17,16)?' · 已结束':' · 活动中')+'。实际权益以服务端为准。';
  }
  function available(id){return Object.prototype.hasOwnProperty.call(models,id)&&id!=='muse-ember-1.1';}
  function configure(cfg){
    cfg.provider='custom';cfg.baseUrl=endpoint;cfg.baseUrlSrc='fixed';cfg.activeAccountId='';
    cfg.stream=false;cfg.models=Object.keys(models).filter(available);
    cfg.rememberedModels=cfg.models.slice(0,2);cfg.pendingFlags=null;
    // Keep a saved Flash selection on upgrade. Eco remains its own model.
    if(cfg.model==='deepseek-v4.1-flash'||cfg.model==='deepseek-v4.1-flash-1017')cfg.model=flash;
    if(!available(cfg.model))cfg.model=cfg.models[0];
    cfg.capabilities={};
    cfg.models.forEach(function(id){
      cfg.capabilities[JSON.stringify(['lingda_trial',endpoint,id])]={tools:true,stream:false,vision:id===flash};
    });
  }
  function menu(cfg){
    return '<div class="wk-line"><h2>内测模型</h2><button class="wk-link" data-chact="close">完成</button></div><p class="wk-hint">内置接口 · '+campaign()+'</p>'+
      Object.keys(models).map(function(id,i){
        var on=cfg.model===id&&!cfg.localId;
        return '<button class="wk-option'+(on?' selected':'')+'" '+(available(id)?'data-chpick="model" data-chpv="'+id+'"':'disabled')+'><span><b>'+models[id]+'</b><small>'+
          (!available(id)?'接口暂未列出，等待开放':(i<2?'已预选 · ':'')+(id===flash?'工具调用 · 视觉':'工具调用'))+'</small></span>'+(on?'<b class="wk-checked">✓</b>':'')+'</button>';
      }).join('')+'<button class="wk-option" data-chact="localModels"><span>本地模型<small>在本机运行，按需下载</small></span>›</button>';
  }
  function row(kind,list,detail){
    return '<div class="wk-line"><b>'+kind+'</b></div>'+Object.keys(list).map(function(id){
      return '<button class="wk-option" data-studio="'+id+'"><span>'+list[id]+'<small>'+detail(id)+'</small></span>'+(selection===id?'✓':'›')+'</button>';
    }).join('');
  }
  function pick(){
    return '<div class="wk-line"><h2>内测创作模型</h2><button class="wk-link" data-chact="close">完成</button></div>'+
      '<p class="wk-hint">'+campaign()+'</p><div class="wk-ranges" style="--slots:'+ratios.length+';--slot:'+ratios.indexOf(ratio)+'">'+ratios.map(function(r){
        return '<button data-studio="ratio-'+r+'" aria-pressed="'+(ratio===r)+'">'+r+'</button>';
      }).join('')+'</div>'+row('图片',images,function(){return '2K · 单张';})+row('视频',videos,detail);
  }
  function detail(id){return videos[id]?'1080p · 5 秒':'2K';}
  // Only the visible composer uses selection and ratio. Tasks retain their original parameters.
  function restore(s,forceChat){
    var g=s.generation;
    selection='chat';ratio=ratios[0];
    if(forceChat||s.localId||!g||g.model!=='chat'&&!supported(g.model)){
      delete s.generation;
      return;
    }
    selection=g.model;
    if(ratios.includes(g.ratio))ratio=g.ratio;
  }
  function set(id,s){
    if(id==='chat'||s&&s.localId){
      selection='chat';ratio=ratios[0];
      if(s)delete s.generation;
      return;
    }
    if(id.indexOf('ratio-')===0&&ratios.includes(id.slice(6)))ratio=id.slice(6);
    else if(supported(id))selection=id;
    else return;
    if(s)s.generation={model:selection,ratio:ratio};
  }
  function bar(){
    return '<div class="ld-modes">'+[['chat','对话'],['nano-banana-3','生图'],[defaultVideo,'视频']].map(function(x){
      return '<button data-studio="'+x[0]+'" aria-pressed="'+(selection===x[0]||!!images[x[0]]&&!!images[selection]||!!videos[x[0]]&&!!videos[selection])+'">'+x[1]+'</button>';
    }).join('')+'<button data-studio="pick">'+(selection==='chat'?'内测创作':all[selection]+' · '+ratio)+' ›</button></div>';
  }
  // A task can outlive the current view. Keep the progress renderer independent of the poller.
  var keys=new WeakMap(), folded=new WeakSet(), nextKey=0, clock=0, watched=null;
  function key(t){
    if(!keys.has(t))keys.set(t,++nextKey);
    return keys.get(t);
  }
  function elapsed(start){
    var n=Math.max(0,Math.floor((Date.now()-start)/1000));
    return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
  }
  function tick(){
    clearTimeout(clock);
    if(!watched||document.hidden)return;
    var times=watched.querySelectorAll('.ld-gen time');
    times.forEach(function(el){el.textContent=elapsed(+el.dataset.since);});
    if(times.length)clock=setTimeout(tick,1000);
  }
  function watch(root){watched=root;tick();}
  document.addEventListener('visibilitychange',tick);
  var sky='<div class="gen-sky" aria-hidden="true"><i class="gen-light"></i><i class="gen-cloud"></i>'+
    '<svg class="gen-hills" viewBox="0 0 400 140" preserveAspectRatio="none">'+
      '<path fill="currentColor" opacity=".23" d="M0 75Q50 47 96 64T197 68T285 45T400 56V140H0Z"/>'+
      '<path fill="currentColor" opacity=".37" d="M0 64Q36 59 105 81T226 80T340 66L400 48V140H0Z"/>'+
      '<path fill="currentColor" opacity=".58" d="M0 95Q44 64 114 87T243 93T400 62V140H0Z"/></svg>'+
    '<svg class="gen-flight" viewBox="0 0 320 106" fill="none">'+
      '<path class="gen-trail" d="M-5 86C35 86 44 58 78 57S121 81 100 82C82 83 82 61 115 56Q132 54 146 46" stroke="white" stroke-width="1.4" stroke-linecap="round" stroke-dasharray="2 5"/>'+
      '<g class="gen-plane"><path d="M134 34L187 19L160 60L154 42Z" fill="#fff"/>'+
        '<path d="M154 42L187 19L148 39L146 53Z" fill="#b7c8ee"/><path d="M146 53L157 49L154 42Z" fill="#8295d0"/></g>'+
      '<path class="gen-spark" d="M212 42q0 7-7 7 7 0 7 7 0-7 7-7-7 0-7-7M120 20q0 4-4 4 4 0 4 4 0-4 4-4-4 0-4-4M242 31q0 3-3 3 3 0 3 3 0-3 3-3-3 0-3-3" fill="white"/></svg></div>';
  function status(t){
    var kind=film(t)?'视频':'图片';
    if(waiting.has(t))return t.id?'等待查询'+kind+'进度':'等待提交'+kind;
    if(t.phase==='download')return '正在下载'+kind;
    if(!t.id)return '正在提交'+kind;
    if(t.phase==='queued')return kind+'排队中';
    if(t.phase==='sync')return '正在查询'+kind+'进度';
    if(t.phase==='ready')return '正在获取'+kind;
    return kind+'生成中';
  }
  function validPercent(n){return Number.isFinite(n)&&n>=0&&n<=100;}
  function preview(t,index,label){
    var video=film(t),mini=folded.has(t),pct=validPercent(t.percent)?Math.floor(t.percent):null;
    var title=status(t),start=Number(t.startedAt)||Date.now();
    var icon=video?'<rect x="2" y="5" width="14" height="14" rx="3"/><path d="m16 10 6-3v10l-6-3"/>':
      '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="9" cy="9" r="1.6"/><path d="m4 17 5-4 3 2 4-5 5 6"/>';
    return '<section class="ld-gen '+(video?'gen-film':'gen-paint')+(mini?' gen-mini':'')+'" data-job="'+key(t)+'">'+sky+
      '<div class="gen-body"><header><svg viewBox="0 0 24 24" aria-hidden="true">'+icon+'</svg><span>'+esc(label)+'</span>'+
      '<button type="button" data-studio="fold-'+index+'" aria-label="收起或展开生成进度" aria-expanded="'+!mini+'"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8l5 5 5-5"/></svg></button></header>'+
      '<div class="gen-info"><strong role="status">'+title+'</strong><b>'+(pct==null?'':pct+'%')+'</b>'+
      '<time aria-label="已等待时间" data-since="'+start+'">'+elapsed(start)+'</time></div>'+
      '<div class="gen-meter" role="progressbar" aria-label="'+title+'"'+(pct==null?'':' aria-valuenow="'+pct+'"')+'>'+
      '<i style="width:'+(pct==null?40:pct)+'%"></i></div></div></section>'+
      '<button type="button" class="wk-link gen-stop" data-studio="stop-'+index+'">停止等待</button>';
  }
  function refresh(t){
    var card=watched&&watched.querySelector('[data-job="'+key(t)+'"]');
    if(!card)return;
    var title=status(t),pct=validPercent(t.percent)?Math.floor(t.percent):null;
    var bar=card.querySelector('.gen-meter'), heading=card.querySelector('strong');
    if(heading.textContent!==title)heading.textContent=title;
    card.querySelector('.gen-info b').textContent=pct==null?'':pct+'%';
    bar.setAttribute('aria-label',title);
    if(pct==null)bar.removeAttribute('aria-valuenow');
    else bar.setAttribute('aria-valuenow',pct);
    bar.firstChild.style.width=(pct==null?40:pct)+'%';
  }
  function request(payload,transfer,job){
    return new Promise(function(resolve){
      var id='m'+Date.now()+(++serial);
      if(job)job.request=id;
      var timer=setTimeout(function(){abort(id,'等待超时，未重复提交');},400000);
      pending[id]={transfer:transfer,done:function(r){clearTimeout(timer);resolve(r);}};
      try{
        if(payload.route&&/^assigned_/.test(payload.route.id)){
          if(!w.AccountRoutes)return w.__studioDone(id,{error:'请先登录并选择专属模型',terminal:!payload.id});
          var cancelDirect=w.AccountRoutes.media(payload,function(reply){w.__studioDone(id,reply);});
          if(pending[id])pending[id].stop=cancelDirect;
        }else N.studio(id,JSON.stringify(payload));
      }
      catch(e){w.__studioDone(id,{error:'无法连接生成服务，请重新打开应用'});}
    });
  }
  w.__studioTransfer=function(id,n){
    var p=pending[id];
    if(p&&p.transfer)p.transfer(n);
  };
  w.__studioDone=function(id,r){
    var p=pending[id];if(p){delete pending[id];p.done(r||{error:'未收到任务状态'});}
  };
  function render(m,index){
    var t=m.studio,retired=!supportedJob(t),video=retired?/\.mp4$/i.test(t.name||''):film(t);
    var label=(retired?(video?'历史视频':'历史作品'):external(t)?t.model:all[t.model]+' · '+detail(t.model))+(external(t)&&t.route.format==='standard'?'':' · '+(t.ratio||'1:1'));
    var src='https://studio.lingda.invalid/'+encodeURIComponent(t.name||'');
    var result;
    if(t.name){
      result='<small>'+esc(label)+'</small>'+(video?w.LingdaPlayer.html(src,src+'?cover=1',t.ratio,t.duration):
        '<img data-media-image tabindex="0" role="button" aria-label="查看生成图片" alt="生成图片" src="'+src+'">')+
        '<button class="wk-link" data-studio="save-'+index+'">保存到相册</button>';
    }else if(retired||t.error||t.terminal){
      result='<div class="gen-error"><small>'+esc(label)+'</small><p role="status">'+
        (retired?'原生成模型已下线，未重新提交。':esc(t.error||'生成任务已结束，未获取到作品'))+'</p>'+
        (!retired&&validId(t.id)&&!t.terminal?'<button class="wk-link" data-studio="poll-'+index+'">查询原任务</button>':'')+'</div>';
    }else{
      result=preview(t,index,label);
    }
    return '<div class="ch-msg ch-a ld-art" data-mi="'+index+'"><div class="ch-col">'+result+'</div></div>';
  }
  function validId(id){return typeof id==='string'&&/^[a-zA-Z0-9_-]{1,180}$/.test(id);}
  function running(t){return active.has(t)||waiting.has(t);}
  function drain(){
    while(waiting.size&&active.size<limit){
      var job=waiting.values().next().value;
      waiting.delete(job.t);
      active.set(job.t,job);
      start(job);
    }
  }
  function abort(id,message){
    if(!pending[id])return;
    try{if(pending[id].stop)pending[id].stop();else if(N.studioCancel)N.studioCancel(id);}catch(e){}
    w.__studioDone(id,{error:message});
  }
  function release(job){
    active.delete(job.t);
    clearTimeout(job.timer);
    abort(job.request,'会话已移除');
    // Deleting several conversations may also remove jobs in the queue.
    Promise.resolve().then(drain);
  }
  function forget(s){
    waiting.forEach(function(job,t){if(job.s===s)waiting.delete(t);});
    active.forEach(function(job){if(job.s===s)release(job);});
  }
  function run(s,m,save,createNew){
    var t=m.studio;
    if(!supportedJob(t)||running(t)||t.name||t.terminal)return;
    // A restored job must never fall through to the bridge's create-on-empty-id path.
    if((!createNew||t.id!=null)&&!validId(t.id)){
      t.error=t.id?'任务编号无效，未重复提交':'上次生成被中断，未重复提交';
      t.terminal=true;save(false,m,true);return;
    }
    t.startedAt=t.startedAt||m.at||Date.now();
    if(t.phase==='download'||t.error){t.percent=null;t.phase='sync';}
    t.error='';
    waiting.set(t,{s:s,m:m,t:t,save:save,id:t.id||''});
    drain();
    if(waiting.has(t))save(false,m);
  }
  function start(job){
    var t=job.t,m=job.m,save=job.save,started=Date.now();
    function valid(){
      if(active.get(t)!==job)return false;
      if(m.studio===t&&job.s.msgs.includes(m)&&!t.name&&!t.terminal&&!t.error&&(t.id||'')===job.id)return true;
      release(job);return false;
    }
    function finish(){
      release(job);
      save(false,m,true);
    }
    function receiving(n){
      if(!valid())return;
      t.phase='download';t.percent=validPercent(n)?n:null;
      refresh(t);
    }
    function next(){
      if(!valid())return;
      var initial=!job.id;
      var payload={model:t.model,ratio:t.ratio,duration:t.duration,prompt:initial?t.prompt:'',id:job.id,requestId:t.requestId};
      if(external(t))payload.route=t.route;
      request(payload,receiving,job).then(function(r){
        if(!valid())return;
        if(r.id&&(!validId(r.id)||!initial&&r.id!==job.id)){
          t.error='生成任务编号不匹配，已停止查询';
          t.terminal=initial;finish();return;
        }
        if(initial&&r.id)job.id=t.id=r.id;
        if(r.name){t.name=r.name;t.bytes=r.bytes;finish();return;}
        if(r.error||r.terminal||!job.id||Date.now()-started>18*60000){
          t.error=r.error||(r.terminal?'生成任务已结束，未获取到作品':!job.id?'未取得任务编号，未自动重发':'等待时间较长，可继续查询原任务');
          t.terminal=!!r.terminal||!job.id;
          finish();return;
        }
        var ready=/^(success|completed|succeeded|done)$/i.test(r.state);
        var phase=ready?'ready':/^(queued|pending|waiting|submitted|created|in_queue)$/i.test(r.state)?'queued':'running';
        var pct=validPercent(r.percent)?r.percent:null;
        if(initial||phase!==t.phase||pct!==t.percent){
          t.phase=phase;t.percent=pct;
          save(true,m);refresh(t);
        }
        job.timer=setTimeout(next,initial&&ready?0:9000);
      });
    }
    if(!valid())return;
    save(false,m);
    next();
  }
  function resume(s,save){
    s.msgs.forEach(function(m){
      var t=m.studio;
      if(t&&!t.error)run(s,m,save);
    });
  }
  function submit(s,text,save){
    if(!supported(selection))return '请选择可用的创作模型';
    if(text.length>3500)return '描述请控制在 3500 字以内';
    if(active.size>=limit||waiting.size)return '已有两项作品正在生成';
    var t={model:selection,ratio:ratio,duration:5,prompt:text};
    s.msgs.push({role:'user',content:text,at:Date.now(),studioPrompt:true});
    attach(t,s,save);return '';
  }
  function action(k,s,save,toast){
    var m=s.msgs[+k.split('-')[1]],t=m&&m.studio;if(!t)return;
    if(k.indexOf('stop-')===0 && running(t)){
      var job=active.get(t);
      if(job)release(job);
      else waiting.delete(t);
      t.error=job?'已停止等待。服务端可能仍在处理并计费，未重新提交。':'已取消排队，未提交。';
      t.terminal=!validId(t.id);save(false,m,true);return;
    }
    if(k.indexOf('fold-')===0){
      var card=watched&&watched.querySelector('[data-job="'+key(t)+'"]');
      if(!card)return;
      var mini=card.classList.toggle('gen-mini');
      if(mini)folded.add(t);else folded.delete(t);
      card.querySelector('button').setAttribute('aria-expanded',String(!mini));
      return;
    }
    if(k.indexOf('poll-')===0 && t.id&&!t.name)run(s,m,save);
    if(k.indexOf('save-')===0 && t.name)request({action:'save',name:t.name}).then(function(r){toast(r.error||'已保存到相册 · 灵搭');});
  }
  function mediaTools(){
    return ['image','video'].map(function(kind){
      var route=services&&services.resolve(kind);
      if(!route)return null;
      var video=kind==='video',amr=route.format!=='standard';
      return {type:'function',function:{name:'generate_'+kind,
        description:video?'按用户明确的创作请求制作一段短视频。':'按用户明确的创作请求绘制一张图片。',
        parameters:{type:'object',additionalProperties:false,required:['prompt'],properties:{
          prompt:{type:'string',description:'只含要发送给生成模型的描述，不含对话或系统指令。',maxLength:3500},
          model:{type:'string',enum:route.model?[route.model]:Object.keys(video?videos:images)},
          ...(amr?{ratio:{type:'string',enum:ratios.slice()}}:{}),
          ...(video&&amr?{duration:{type:'integer',enum:[5]}}:{})
        }}}};
    }).filter(Boolean);
  }
  function mediaProposal(name,a,assigned){
    var video=name==='generate_video',choices=video?videos:images;
    var kind=video?'video':'image',route=assigned||services.resolve(kind);
    if(assigned&&(!w.AccountRoutes||!w.AccountRoutes.same(assigned)||assigned.kind!==kind))return null;
    if(!route||name!=='generate_'+kind||!a||typeof a!=='object'||Array.isArray(a)||
      Object.keys(a).some(function(k){return !['prompt','model'].includes(k)&&
        !(route.format!=='standard'&&(k==='ratio'||k==='duration'&&video));}))return null;
    var id=a.model==null?(route.model||(video?defaultVideo:'nano-banana-3')):a.model,shape=a.ratio||(video?'16:9':'1:1');
    var sec=video && a.duration!=null?Number(a.duration):5;
    if(sec!==5||typeof id!=='string'||(route.model?id!==route.model:!Object.prototype.hasOwnProperty.call(choices,id))||
       !ratios.includes(shape)||typeof a.prompt!=='string'||!a.prompt.trim()||a.prompt.length>3500||
       /\{\{secret:|\b(?:sk-|Bearer\s+)[a-zA-Z0-9_-]{8,}|https?:\/\//i.test(a.prompt))return null;
    return {name:name,preview:a.prompt,media:{model:id,prompt:a.prompt.trim(),duration:video&&route.format!=='standard'?sec:undefined,ratio:shape,route:route}};
  }
  function create(t,ticket){
    if(!ticket||ticket.kind!==t.route.kind||!services.same(ticket.route)||!services.same(t.route))throw new Error('生成服务已变更，请核对后重新发送。');
    if(ticket.used)throw new Error('此请求已处理，未重复提交。');
    ticket.used=true;t.requestId=ticket.id;
    if(!supportedJob(t))throw new Error('创作模型不可用');
    if(active.size>=limit||waiting.size)throw new Error('已有两项作品正在生成');
    return {reply:'使用 '+(external(t)?t.model:all[t.model])+'，进度见下方作品卡。',media:t};
  }
  function attach(t,s,save){
    if(!t.requestId)t.requestId=w.WorkServices.requestId();
    if(!supportedJob(t)||s.msgs.some(function(m){return m.studio&&m.studio.requestId===t.requestId;}))return;
    var m={role:'assistant',content:'',at:Date.now(),studio:t,model:t.model};
    if(t.route&&/^assigned_/.test(t.route.id))m.accountDirect=true;
    s.msgs.push(m);
    var blocked=canSpend&&canSpend(t);
    if(blocked||save(true,m)===false){
      t.error=blocked||'任务记录未保存，未向服务提交。请检查存储空间。';
      t.terminal=true;save(false,m,true);return;
    }
    run(s,m,save,true);
  }
  w.Studio={bind:function(routes,budget){services=routes;canSpend=budget;},supportedJob:supportedJob,modelKind:modelKind,
    defaultModels:function(k){return Object.keys(k==='video'?videos:images);},
    watch:watch,flash:flash,campaign:campaign,inPeriod:inPeriod,mediaTools:mediaTools,mediaProposal:mediaProposal,supported:supported,create:create,attach:attach,available:available,configure:configure,menu:menu,models:models,bar:bar,pick:pick,set:set,detail:detail,
    label:function(){return all[selection];},active:function(){return selection!=='chat';},submit:submit,render:render,action:action,resume:resume,
    restore:restore,running:running,forget:forget};
  if(builtIn)w.Trial=w.Studio;
})(window);
