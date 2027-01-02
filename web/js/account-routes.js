/* The bridge returns a short-lived model list. No provider URL, header or key is
   accepted by this module. Only an explicit model pick changes the composer. */
(function (w) {
  'use strict';
  var N=w.CardSaveNative;
  var auth=w.RegistrationPage, liveAccount=!!(auth && auth.configured && auth.configured());
  if(!liveAccount && (!N||!N.assignedAvailable||!N.assignedAvailable()))return;
  var esc=w.Core.esc, labels={text:'对话',image:'生图',video:'视频'};
  var session=null, assignment=null, selected='', invalid=false, timer, choiceTurn=0, fetchSeq=0, loginSeq=0;
  var standard=null, pool=null;
  var outstanding=new Set(), textCall=null, notify=function(){};
  var changed='专属模型已更新或失效，请重新选择。';
  var failed='未能完成专属请求。请检查连接和模型分配，未重复提交。';
  var problems={
    unsupported_feature:'当前账号或专属模型未开通此功能，请检查模型授权。',
    invalid_tool:'专属模型返回了不合规的工具调用，本轮已停止。',
    provider_denied:'专属接口拒绝访问，请联系管理员核对模型授权。',
    quota_exhausted:'专属模型额度已用尽，请联系管理员。灵搭积分与专属额度分开计算。',
    provider_busy:'专属接口请求过于频繁，请稍后再试。',
    slow_down:'已有请求正在处理，请稍后再试。',
    offline:'暂时无法连接账号服务，请检查网络后再试。',
    certificate:'服务证书验证失败，已停止连接。',
    provider_connection:'模型连接中断，可能已收到请求。请先核对用量，避免重复发送。',
    provider_timeout:'模型响应超时，可能已收到请求。请先核对用量，避免重复发送。'
  };
  function stale(item){return !item || Date.now()>=item.until || performance.now()>=item.tick;}
  function expired(){return stale(assignment);}
  function valid(){return !!session&&!expired();}
  function active(){return !!selected||invalid;}
  function label(){
    return active()?(valid()&&selected?(assignment.pool?'':'专属 · ')+assignment.models[selected]:'重新选择模型'):'';
  }
  function discard(block){
    clearTimeout(timer);choiceTurn++;fetchSeq++;
    outstanding.forEach(function(x){if(x.cancel)x.cancel();});
    outstanding.clear();textCall=null;
    assignment=standard=pool=null;invalid=!!block;selected='';
  }
  function invalidate(){
    var had=active();
    discard(had);
    if(had)notify();
  }
  function reset(){
    var had=active();
    discard(false);session=null;context=new WeakMap();
    if(had)notify();
  }
  function connect(call,expiresAt,logout){
    reset();
    if(Number.isSafeInteger(expiresAt))session={call:call,expires:expiresAt,logout:logout,seq:++loginSeq};
  }
  function run(action,payload){
    var owner=session;
    if(!owner)throw Error(changed);
    var q=owner.call(action,payload?JSON.stringify(payload):'');
    outstanding.add(q);
    var promise=q.then(function(r){
      if(owner!==session||!outstanding.has(q))throw Error(changed);
      return r;
    },function(e){
      if(owner!==session||!outstanding.has(q))throw Error(changed);
      if(e.message==='session_expired'){owner.logout();throw Error('登录已过期，请重新登录。');}
      if(e.message==='assignment_expired'){invalidate();throw Error(changed);}
      if(e.message==='cancelled')throw Error('已停止等待，不会自动重发。');
      throw Error(Object.prototype.hasOwnProperty.call(problems,e.message)?problems[e.message]:failed);
    }).finally(function(){outstanding.delete(q);});
    promise.cancel=q.cancel;
    return promise;
  }
  function slot(){
    if(!session)return '';
    return '<div data-account-models><div class="wk-line"><b>账号专属</b><small>读取中…</small></div></div>';
  }
  function sync(result){
    if(!liveAccount)return;
    if(!result){reset();return;}
    if (!session || session.name!==result.account){
      connect(auth.direct,result.expiresAt,reset);
      session.name=result.account;
    }
    if(session){
      session.expires=result.expiresAt;
      try{update(session,result.access||{},performance.now(),Date.now());}catch(_){invalidate();}
    }
  }
  function paint(slot,error){
    if(!slot||!slot.isConnected)return;
    var ready=!stale(standard)||!stale(pool);
    var html='<div class="wk-line"><b>账号专属</b><button class="wk-link" data-chpick="assignedRefresh">刷新</button></div>';
    if(error)html+='<p role="status" class="wk-hint">'+esc(error)+'</p>';
    else if(!ready)html+='<p class="wk-hint">'+(session&&session.state==='pending'?'邀请码已绑定，等待配置':session&&session.state==='expired'?'专属接口已到期':'当前账号没有可用分配')+'</p>';
    else [pool,standard].forEach(function(item){
      if(stale(item))return;
      Object.keys(labels).forEach(function(kind){
        var name=item.models[kind],on=assignment===item&&selected===kind;
        if(!name)return;
        if(item.pool){
          html+='<div class="wk-line"><b>公益 API</b><button type="button" class="wk-link" data-chpick="poolModels">获取可选模型</button></div>';
          (item.available||[name]).forEach(function(id){
            var current=on && id===name;
            html+='<button type="button" data-chpick="assigned" data-chpv="pool" data-pool-model="'+esc(id)+'" aria-pressed="'+current+
              '" class="wk-option'+(current?' selected':'')+'"><span data-no-i18n>'+esc(id)+'<small>'+esc(item.host)+
              '</small></span>'+(current?'<b class="wk-checked">✓</b>':'')+'</button>';
          });
          return;
        }
        if(!name)return;
        html+='<button type="button" data-chpick="assigned" data-chpv="'+(item.pool?'pool':kind)+'" aria-pressed="'+on+
          '" class="wk-option'+(on?' selected':'')+'"><span>'+esc(name)+'<small>'+labels[kind]+
          (liveAccount?' · 已锁定 · '+esc(item.host)+(item.phone?' · 手机助手':''):' · 仅本次登录')+'</small></span>'+(on?'<b class="wk-checked">✓</b>':'')+'</button>';
      });
    });
    if(active())html+='<button class="wk-link" data-chpick="assignedOwn">切回我的设置</button>';
    slot.innerHTML=html;
  }
  function option(owner,r,t,wall,publicApi){
      if(!r||!r.active)return null;
      var span=(Math.min(r.expires,owner.expires)-r.now)*1000;
      if(!/^[a-f0-9]{32}$/.test(r.binding)||!(span>0&&span<=86400000)||!r.models||
          !Object.keys(r.models).length||Object.keys(r.models).some(function(k){
            return !Object.prototype.hasOwnProperty.call(labels,k)||!(liveAccount?/^[a-zA-Z0-9][a-zA-Z0-9_.\/:-]{0,127}$/:/^[a-zA-Z0-9_.-]{1,100}$/).test(r.models[k]);
          }))throw Error();
      if(publicApi&&(!r.models.text||Object.keys(r.models).length!==1))throw Error();
      return {binding:r.binding,models:Object.assign({},r.models),original:r.models.text,host:r.host||'',until:wall+span,tick:t+span,pool:publicApi,
        phone:!publicApi&&liveAccount&&r.phoneTools===true,
        news:!publicApi&&liveAccount&&(r.newsTranslation===undefined||r.newsTranslation===true)};
  }
  function activate(item,slot){
    clearTimeout(timer);assignment=item;
    if(item)timer=setTimeout(function(){
      if(session&&!item.pool)session.state='expired';
      invalidate();paint(slot,changed);
    },Math.max(0,item.tick-performance.now()));
  }
  function update(owner,r,t,wall,slot){
    owner.state=r.state;
    var first=option(owner,r,t,wall,false), second=liveAccount?option(owner,r.pool,t,wall,true):null;
    if(pool && second && !stale(pool) && pool.binding===second.binding && pool.host===second.host && pool.original===second.original){
      second.available=pool.available;
      second.models.text=pool.models.text;
    }
    var next=assignment&&assignment.pool?second:first;
    if(assignment&&(!next||assignment.binding!==next.binding||assignment.phone!==next.phone||assignment.news!==next.news)){
      invalidate();
      next=first;
    }
    standard=first;pool=second;
    activate(next,slot);
  }
  async function refresh(slot){
    if(!session)return;
    var seq=++fetchSeq, owner=session;
    var button=slot&&slot.querySelector('button[data-chpick=assignedRefresh]');
    if(button){button.disabled=true;button.textContent='读取中…';}
    try{
      var t=performance.now(),wall=Date.now(),r=await run('assignedList');
      if(owner!==session||seq!==fetchSeq)return;
      update(owner,r,t,wall,slot);
      if(slot&&liveAccount&&!r.active&&!r.state&&!pool&&!active()){slot.remove();return;}
      paint(slot);
    }catch(e){
      if(!session){if(slot)slot.remove();else throw e;return;}
      if(owner!==session||seq!==fetchSeq)return;
      invalidate();
      if(!slot)throw e;
      paint(slot,'暂时无法读取，请检查连接后刷新。');
    }
  }
  async function discover(button){
    var item=pool,slot=button.closest('[data-account-models]');
    if(button.disabled||!session||stale(item))return;
    button.disabled=true;button.textContent='读取中…';
    try{
      var ids=await run('poolModels',{binding:item.binding,scope:w.Native.roomSession()});
      if(pool!==item||!slot.isConnected||stale(item))return;
      if(!Array.isArray(ids)||!ids.length||!ids.every(w.WorkServices.safeModel))throw Error();
      item.available=Array.from(new Set([item.original].concat(ids)));
      if(!item.available.includes(item.models.text)){
        if(assignment===item&&selected){selected='';invalid=true;choiceTurn++;notify();}
        item.models.text=item.original;
      }
      paint(slot);
    }catch(e){
      if(item===pool&&slot.isConnected)paint(slot,'未获取到可选模型，已保留原选择。请检查授权或稍后重试。');
    }
  }
  function pick(kind,model){
    var item=kind==='pool'?pool:standard;
    if(kind==='pool')kind='text';
    if(!session||stale(item)||!Object.prototype.hasOwnProperty.call(labels,kind)||!item.models[kind])return false;
    if(item.pool && model){
      if(!(item.available||[item.original]).includes(model))return false;
      item.models.text=model;
    }
    activate(item);
    choiceTurn++;selected=kind;invalid=false;return true;
  }
  function own(){
    if(active()){choiceTurn++;invalid=false;selected='';activate(stale(standard)?null:standard);}
  }
  function route(kind){
    if(!valid()||!selected||!assignment.models[kind]||!['text','image','video'].includes(kind))return null;
    return {id:'assigned_'+assignment.binding,kind:kind,model:assignment.models[kind],format:'standard',base:''};
  }
  function same(r){
    var current=r&&route(r.kind);
    return !!current&&['id','model','format','base'].every(function(k){return r[k]===current[k];});
  }
  function capture(){
    var chosen=route(selected);
    if(!chosen)return null;
    var turn=choiceTurn;
    return {kind:selected,model:chosen.model,id:chosen.id,current:function(){return turn===choiceTurn&&same(chosen);}};
  }
  function unavailable(){
    if(!session)return '请先登录或选择个人模型。';
    if(session.state==='expired')return '专属模型已到期，请重新确认分配。';
    if(session.state==='pending')return '邀请码已绑定，管理员还未配置专属模型。';
    if(invalid||assignment&&expired())return changed;
    return '当前账号未绑定专属模型。普通邀请码或积分不能代替模型授权。';
  }
  // Feature calls never use the chat context, fetch a different service, or retry.
  function feature(kind){
    if(!liveAccount||!valid())return {error:unavailable()};
    if(assignment.pool)return {error:kind==='phone'?'公益线路未开通手机工具，请选择支持工具调用的模型。':'公益线路未开通快讯翻译，请选择其他模型。'};
    if(!assignment.models.text||!assignment[kind]||selected&&selected!=='text')
      return {error:kind==='phone'?'当前专属模型未开通手机工具，请选择支持工具调用的模型。':'当前专属模型未开通快讯翻译。'};
    var owner=session,binding=assignment.binding,turn=choiceTurn,model=assignment.models.text,request;
    function current(){
      return session===owner&&turn===choiceTurn&&valid()&&!invalid&&assignment.binding===binding&&
        assignment.models.text===model&&assignment[kind]===true;
    }
    async function completeMessages(messages,opt){
      var start=performance.now(), q;
      try{
        if(!current())throw Error(changed);
        if(textCall)throw Error(problems.slow_down);
        var data={binding:binding,kind:'text',model:model,tool:kind,messages:messages,requestId:w.WorkServices.requestId()};
        if(kind==='phone')data.tools=opt.tools.map(function(t){return t.function.name;});
        if(JSON.stringify(data).length>65536)throw Error('本轮内容过长，已停止。请缩短任务后再试。');
        request=textCall=q=run('assignedText',data);
        var r=await q;
        if(!current())throw Error(changed);
        var message={role:'assistant',content:r.text||''};
        if(kind==='phone'&&Array.isArray(r.calls)&&r.calls.length){
          message.tool_calls=r.calls;
          if(typeof r.reasoning==='string')message.reasoning_content=r.reasoning;
        }
        return {ok:true,message:message,text:message.content,trustedTool:!!message.tool_calls,
          ms:Math.round(performance.now()-start)};
      }catch(e){return {ok:false,error:e.message||failed};}
      finally{if(textCall===q)textCall=null;if(request===q)request=null;}
    }
    async function recheck(){
      if(!current())return false;
      var t=performance.now(),wall=Date.now(),r=await run('assignedList');
      if(!current())return false;
      update(owner,r,t,wall);
      return current();
    }
    return {id:'assigned_'+owner.seq+'_'+binding,model:model,provider:'assigned',current:current,recheck:recheck,
      completeMessages:completeMessages,stop:function(){if(request&&request.cancel)request.cancel();}};
  }
  function phone(){
    if(!active())return null;
    if(!selected||!valid())return {error:unavailable()};
    return feature('phone');
  }
  async function news(){
    if(!session||!liveAccount)return {error:unavailable()};
    if(!active()&&!valid())await refresh(null);
    if(invalid)return {error:unavailable()};
    return feature('news');
  }
  // Only include messages typed under this binding during this login. Other
  // account turns, device screen contents and personal context never cross over.
  var context=new WeakMap();
  function remember(message,choice){
    message.accountDirect=true;
    if(choice.current())context.set(message,{owner:session,id:choice.id,model:choice.model});
  }
  // Only plain chat from this live account and grant can be restored for editing.
  // Device actions and persisted history have no entry in this in-memory map.
  function canEdit(message){
    var tag=context.get(message), activeRoute=selected==='text'&&route('text');
    return !!(activeRoute&&tag&&tag.owner===session&&tag.id===activeRoute.id&&tag.model===activeRoute.model);
  }
  async function converse(choice,thread,question,ticket,isCurrent){
    var start=performance.now();
    function live(){return choice.current()&&isCurrent()&&thread.msgs[thread.msgs.length-1]===question;}
    try{
      if(!live())throw Error(changed);
      var messages=[],size=0;
      for(var i=thread.msgs.length-1;i>=0&&messages.length<20;i--){
        var m=thread.msgs[i],tag=context.get(m);
        if(!tag||tag.owner!==session||tag.id!==choice.id||tag.model!==choice.model||m.err||m.untrusted||!m.content||m.studio)break;
        size+=new TextEncoder().encode(m.content).length;
        if(size>44000)break;
        messages.unshift({role:m.role,content:m.content});
      }
      if(!messages.length)throw Error('消息过长，请分段发送。');
      var tool=ticket?'generate_'+ticket.kind:'';
      var data={binding:choice.id.slice(9),kind:'text',model:choice.model,
        requestId:w.WorkServices.requestId(),messages:messages,tool:tool};
      if(assignment.pool)data.pool=true;
      var request=run('assignedText',data);
      textCall=request;
      var r=await request;
      if(!live())throw Error(changed);
      var result={ok:true,ms:Math.round(performance.now()-start)};
      if(r.tool){
        if(!ticket||r.tool!==tool||!same(ticket.route)||w.WorkServices.intent(question.content)!==ticket.kind)
          throw Error('生成请求与当前指令不符，已停止。');
        var offer=w.Studio.mediaProposal(tool,{prompt:r.prompt},ticket.route);
        if(!offer||!live())throw Error('生成参数不匹配，已停止。');
        result.action=w.Studio.create(offer.media,ticket);
        result.text=result.action.reply;
      }else{
        if(!r.text)throw Error('没有收到有效回复。');
        result.text=r.text;
      }
      return result;
    }catch(e){return {ok:false,error:e.message||failed};}
    finally{if(textCall===request)textCall=null;}
  }
  function media(p,done){
    if(!same(p.route)||p.model!==p.route.model){done({error:changed,terminal:!p.id});return;}
    var call=run('assignedMedia',{binding:p.route.id.slice(9),kind:p.route.kind,model:p.model,
      requestId:p.requestId,prompt:p.prompt,id:p.id||''});
    call.then(function(r){
      if(!same(p.route))done({error:changed,terminal:!p.id});
      else done(r);
    },function(e){done({error:e.message||failed,terminal:!p.id});});
    return call.cancel;
  }
  if(liveAccount && auth.saved())connect(auth.direct,Number.MAX_SAFE_INTEGER,reset);
  w.AccountRoutes={connect:connect,reset:reset,slot:slot,refresh:refresh,pick:pick,own:own,
    sync:sync,discover:discover,liveAccount:liveAccount,phone:phone,news:news,connected:function(){return liveAccount&&!!session;},
    active:active,revision:function(){return choiceTurn;},label:label,route:route,capture:capture,same:same,remember:remember,canEdit:canEdit,converse:converse,
    media:media,stop:function(){if(textCall&&textCall.cancel)textCall.cancel();},watch:function(f){notify=f;}};
})(window);
