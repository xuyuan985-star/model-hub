(function(w){
  'use strict';
  var N=w.Native;
  try{if(N.trialBuild()!==true)return;}catch(e){return;}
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
    return Object.prototype.hasOwnProperty.call(images,id)||Object.prototype.hasOwnProperty.call(videos,id);
  }
  var all=Object.assign({},models,images,videos), selection='chat',ratio='1:1';
  var endpoint='https://amr-link.open-design.ai/v1';
  var pending={}, serial=0, active=new Set(), seen=new WeakSet();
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
          (!available(id)?'接口暂未列出，等待开放':(i<2?'已预选 · ':'')+(id===flash?'工具调用 · 视觉':'工具调用'))+'</small></span>'+(on?'✓':'')+'</button>';
      }).join('')+'<button class="wk-option" data-chact="localModels"><span>本地模型<small>在本机运行，按需下载</small></span>›</button>';
  }
  function row(kind,list,detail){
    return '<div class="wk-line"><b>'+kind+'</b></div>'+Object.keys(list).map(function(id){
      return '<button class="wk-option" data-studio="'+id+'"><span>'+list[id]+'<small>'+detail(id)+'</small></span>'+(selection===id?'✓':'›')+'</button>';
    }).join('');
  }
  function pick(){
    return '<div class="wk-line"><h2>生成设置</h2><button class="wk-link" data-chact="close">完成</button></div>'+
      '<p class="wk-hint">'+campaign()+'</p><div class="wk-ranges">'+['1:1','16:9','9:16'].map(function(r){
        return '<button data-studio="ratio-'+r+'" aria-pressed="'+(ratio===r)+'">'+r+'</button>';
      }).join('')+'</div>'+row('图片',images,function(){return '2K · 单张';})+row('视频',videos,detail);
  }
  function detail(id){return videos[id]?'1080p · 5 秒':'2K';}
  function set(id){
    if(id.indexOf('ratio-')===0){ratio=id.slice(6);return;}
    if(id==='chat'||supported(id))selection=id;
  }
  function bar(){
    return '<div class="ld-modes">'+[['chat','对话'],['nano-banana-3','生图'],[defaultVideo,'视频']].map(function(x){
      return '<button data-studio="'+x[0]+'" aria-pressed="'+(selection===x[0]||!!images[x[0]]&&!!images[selection]||!!videos[x[0]]&&!!videos[selection])+'">'+x[1]+'</button>';
    }).join('')+'<button data-studio="pick">'+(selection==='chat'?'创作模型':all[selection]+' · '+ratio)+' ›</button></div>';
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
    var kind=videos[t.model]?'视频':'图片';
    if(t.phase==='download')return '正在下载'+kind;
    if(!t.id)return '正在提交'+kind;
    if(t.phase==='queued')return kind+'排队中';
    if(t.phase==='sync')return '正在查询'+kind+'进度';
    if(t.phase==='ready')return '正在获取'+kind;
    return kind+'生成中';
  }
  function validPercent(n){return Number.isFinite(n)&&n>=0&&n<=100;}
  function preview(t,index,label){
    var video=!!videos[t.model],mini=folded.has(t),pct=validPercent(t.percent)?Math.floor(t.percent):null;
    var title=status(t),start=Number(t.startedAt)||Date.now();
    var icon=video?'<rect x="2" y="5" width="14" height="14" rx="3"/><path d="m16 10 6-3v10l-6-3"/>':
      '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="9" cy="9" r="1.6"/><path d="m4 17 5-4 3 2 4-5 5 6"/>';
    return '<section class="ld-gen '+(video?'gen-film':'gen-paint')+(mini?' gen-mini':'')+'" data-job="'+key(t)+'">'+sky+
      '<div class="gen-body"><header><svg viewBox="0 0 24 24" aria-hidden="true">'+icon+'</svg><span>'+esc(label)+'</span>'+
      '<button type="button" data-studio="fold-'+index+'" aria-label="收起或展开生成进度" aria-expanded="'+!mini+'"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8l5 5 5-5"/></svg></button></header>'+
      '<div class="gen-info"><strong role="status">'+title+'</strong><b>'+(pct==null?'':pct+'%')+'</b>'+
      '<time aria-label="已等待时间" data-since="'+start+'">'+elapsed(start)+'</time></div>'+
      '<div class="gen-meter" role="progressbar" aria-label="'+title+'"'+(pct==null?'':' aria-valuenow="'+pct+'"')+'>'+
      '<i style="width:'+(pct==null?40:pct)+'%"></i></div></div></section>';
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
  function request(payload,transfer){
    return new Promise(function(resolve){
      var id='m'+Date.now()+(++serial);
      var timer=setTimeout(function(){w.__studioDone(id,{error:'等待超时，未重复提交'});},400000);
      pending[id]={transfer:transfer,done:function(r){clearTimeout(timer);resolve(r);}};
      try{N.studio(id,JSON.stringify(payload));}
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
    var t=m.studio,retired=!supported(t.model),video=retired?/\.mp4$/i.test(t.name||''):!!videos[t.model];
    var label=(retired?(video?'历史视频':'历史作品'):all[t.model]+' · '+detail(t.model))+' · '+(t.ratio||'1:1');
    var src='https://studio.lingda.invalid/'+encodeURIComponent(t.name||'');
    var result;
    if(t.name){
      result='<small>'+esc(label)+'</small>'+(video?w.LingdaPlayer.html(src,src+'?cover=1',t.ratio,t.duration):
        '<img data-media-image tabindex="0" role="button" aria-label="查看生成图片" alt="生成图片" src="'+src+'">')+
        '<button class="wk-link" data-studio="save-'+index+'">保存到相册</button>';
    }else if(retired||t.error){
      result='<div class="gen-error"><small>'+esc(label)+'</small><p role="status">'+
        (retired?'原生成模型已下线，未重新提交。':esc(t.error))+'</p>'+
        (!retired&&t.id&&!t.terminal?'<button class="wk-link" data-studio="poll-'+index+'">查询原任务</button>':'')+'</div>';
    }else{
      result=preview(t,index,label);
    }
    return '<div class="ch-msg ch-a ld-art"><div class="ch-col">'+result+'</div></div>';
  }
  function run(t,save){
    if(!supported(t.model)||active.has(t)||t.name||t.terminal)return;
    var started=Date.now();
    t.startedAt=t.startedAt||started;
    if(t.phase==='download'||t.error){t.percent=null;t.phase='sync';}
    seen.add(t);active.add(t);t.error='';save();
    function receiving(n){
      t.phase='download';t.percent=validPercent(n)?n:null;
      refresh(t);
    }
    function next(){
      request({model:t.model,ratio:t.ratio,duration:t.duration,prompt:t.id?'':t.prompt,id:t.id||''},receiving).then(function(r){
        if(r.name){t.name=r.name;t.bytes=r.bytes;active.delete(t);save();return;}
        var initial=!t.id;
        if(r.id)t.id=r.id;
        if(r.error||!t.id||Date.now()-started>18*60000){
          t.error=r.error||(!t.id?'未取得任务编号，未自动重发':'等待时间较长，可继续查询原任务');
          t.terminal=!!r.terminal;
          active.delete(t);save();return;
        }
        var ready=/^(success|completed|succeeded|done)$/i.test(r.state);
        var phase=ready?'ready':/^(queued|pending|waiting|submitted|created|in_queue)$/i.test(r.state)?'queued':'running';
        var pct=validPercent(r.percent)?r.percent:null;
        if(initial||phase!==t.phase||pct!==t.percent){
          t.phase=phase;t.percent=pct;
          save(true);refresh(t);
        }
        setTimeout(next,initial&&ready?0:9000);
      });
    }
    next();
  }
  function resume(s,save){
    s.msgs.forEach(function(m){
      var t=m.studio;
      if(!t||t.name||t.error||!supported(t.model)||seen.has(t))return;
      if(!t.startedAt)t.startedAt=m.at||Date.now();
      if(t.id)run(t,save);
      else {t.error='上次生成被中断，未重复提交';save();}
    });
  }
  function submit(s,text,save){
    if(!supported(selection))return '请选择可用的创作模型';
    if(text.length>3500)return '描述请控制在 3500 字以内';
    if(active.size>=2)return '已有两项作品正在生成';
    var t={model:selection,ratio:ratio,duration:5,prompt:text};
    s.msgs.push({role:'user',content:text,at:Date.now(),studioPrompt:true});
    s.msgs.push({role:'assistant',content:'',at:Date.now(),studio:t,model:t.model});
    run(t,save);return '';
  }
  function action(k,s,save,toast){
    var m=s.msgs[+k.split('-')[1]],t=m&&m.studio;if(!t)return;
    if(k.indexOf('fold-')===0){
      var card=watched&&watched.querySelector('[data-job="'+key(t)+'"]');
      if(!card)return;
      var mini=card.classList.toggle('gen-mini');
      if(mini)folded.add(t);else folded.delete(t);
      card.querySelector('button').setAttribute('aria-expanded',String(!mini));
      return;
    }
    if(k.indexOf('poll-')===0 && t.id&&!t.name)run(t,save);
    if(k.indexOf('save-')===0 && t.name)request({action:'save',name:t.name}).then(function(r){toast(r.error||'已保存到相册 · 灵搭');});
  }
  function mediaTools(){
    return ['image','video'].map(function(kind){
      var video=kind==='video';
      return {type:'function',function:{name:'generate_'+kind,
        description:video?'用 Magi-2 生成 1080p 视频，仅支持 5 秒。把用户要求整理为完整镜头描述。':'文生图。在当前对话绘制一张 2K 图片。把用户要求整理为完整的画面描述，保留指定文字。',
        parameters:{type:'object',additionalProperties:false,required:['prompt'],properties:{
          prompt:{type:'string',description:'只含要发送给生成模型的描述，不含对话或系统指令。',maxLength:3500},
          model:{type:'string',enum:Object.keys(video?videos:images)},ratio:{type:'string',enum:['1:1','16:9','9:16']},
          ...(video?{duration:{type:'integer',enum:[5]}}:{})
        }}}};
    });
  }
  function mediaProposal(name,a){
    var video=name==='generate_video',choices=video?videos:images;
    var id=a.model||(video?defaultVideo:'nano-banana-3'),shape=a.ratio||(video?'16:9':'1:1');
    var sec=video && a.duration!=null?Number(a.duration):5;
    if(sec!==5 || typeof id!=='string'||!Object.prototype.hasOwnProperty.call(choices,id)||!['1:1','16:9','9:16'].includes(shape)||
       typeof a.prompt!=='string'||!a.prompt.trim()||a.prompt.length>3500)return null;
    return {name:name,preview:a.prompt,hint:all[id]+' · '+detail(id)+' · '+shape+'。只发送下方描述，可能消耗额度。',
      media:{model:id,prompt:a.prompt.trim(),duration:sec,ratio:shape}};
  }
  function create(t){
    if(!supported(t.model))throw new Error('创作模型不可用');
    if(active.size>=2)throw new Error('已有两项作品正在生成');
    return {reply:'已确认使用 '+all[t.model]+'，生成进度见下方作品卡。',media:t};
  }
  function attach(t,s,save){
    if(!supported(t.model))return;
    s.msgs.push({role:'assistant',content:'',at:Date.now(),studio:t,model:t.model});
    run(t,save);
  }
  w.Trial={watch:watch,flash:flash,campaign:campaign,inPeriod:inPeriod,mediaTools:mediaTools,mediaProposal:mediaProposal,supported:supported,create:create,attach:attach,available:available,configure:configure,menu:menu,models:models,bar:bar,pick:pick,set:set,detail:detail,
    label:function(){return all[selection];},active:function(){return selection!=='chat';},submit:submit,render:render,action:action,resume:resume};
})(window);
