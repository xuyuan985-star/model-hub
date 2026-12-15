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
  function request(payload){
    return new Promise(function(resolve){
      var id='m'+(++serial);
      var timer=setTimeout(function(){w.__studioDone(id,{error:'等待超时，未重复提交'});},400000);
      pending[id]=function(r){clearTimeout(timer);resolve(r);};
      N.studio(id,JSON.stringify(payload));
    });
  }
  w.__studioDone=function(id,r){var done=pending[id];if(done){delete pending[id];done(r);}};
  function render(m,index){
    // Retired models can still have a downloaded video in the conversation.
    var t=m.studio,retired=!supported(t.model),video=retired?/\.mp4$/i.test(t.name||''):!!videos[t.model];
    var label=retired?(video?'历史视频':'历史作品'):all[t.model]+' · '+detail(t.model);
    var src='https://studio.lingda.invalid/'+encodeURIComponent(t.name||'');
    var result=t.name?(video?w.LingdaPlayer.html(src,src+'?cover=1',t.ratio,t.duration):'<img data-media-image tabindex="0" role="button" aria-label="查看生成图片" alt="生成图片" src="'+src+'">')+
      '<button class="wk-link" data-studio="save-'+index+'">保存到相册</button>':
      retired?'<p>原生成模型已下线，未重新提交。</p>':
      '<p>'+esc(t.error||(t.id?(video?'视频':'图片')+'生成中，稍后自动更新…':'正在提交生成请求…'))+'</p>'+
      (t.id&&t.error&&!t.terminal?'<button class="wk-link" data-studio="poll-'+index+'">查询原任务</button>':'');
    return '<div class="ch-msg ch-a ld-art"><div class="ch-col"><small>'+esc(label)+' · '+esc(t.ratio)+'</small>'+result+'</div></div>';
  }
  function run(t,save){
    if(!supported(t.model)||active.has(t))return;
    seen.add(t);active.add(t);t.error='';save();
    var started=Date.now();
    function next(){
      request({model:t.model,ratio:t.ratio,duration:t.duration,prompt:t.id?'':t.prompt,id:t.id||''}).then(function(r){
        if(r.name){t.name=r.name;t.bytes=r.bytes;active.delete(t);save();return;}
        if(r.id)t.id=r.id;
        if(r.error||!t.id||Date.now()-started>18*60000){
          t.error=r.error||'仍在排队，可稍后继续查询';t.terminal=!!r.terminal;
          active.delete(t);save();return;
        }
        if(!t.queued){t.queued=true;save();}
        setTimeout(next,9000);
      });
    }
    next();
  }
  function resume(s,save){
    s.msgs.forEach(function(m){
      var t=m.studio;
      if(!t||t.name||t.error||!supported(t.model)||seen.has(t))return;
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
  w.Trial={flash:flash,campaign:campaign,inPeriod:inPeriod,mediaTools:mediaTools,mediaProposal:mediaProposal,supported:supported,create:create,attach:attach,available:available,configure:configure,menu:menu,models:models,bar:bar,pick:pick,set:set,detail:detail,
    label:function(){return all[selection];},active:function(){return selection!=='chat';},submit:submit,render:render,action:action,resume:resume};
})(window);
