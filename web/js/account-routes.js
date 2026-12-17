/* The bridge returns a short-lived model list. No provider URL, header or key is
   accepted by this module. Only an explicit model pick changes the composer. */
(function (w) {
  'use strict';
  var N=w.CardSaveNative;
  var auth=w.RegistrationPage, liveAccount=!!(auth && auth.configured && auth.configured());
  if(!liveAccount && (!N||!N.assignedAvailable||!N.assignedAvailable()))return;
  var esc=w.Core.esc, labels={text:'对话',image:'生图',video:'视频'};
  var session=null, assignment=null, selected='', invalid=false, timer, choiceTurn=0, fetchSeq=0;
  var outstanding=new Set(), textCall=null, notify=function(){};
  var changed='专属模型已更新或失效，请重新选择。';
  var failed='未能完成专属请求。请检查连接和模型分配，未重复提交。';
  function expired(){return !assignment || Date.now()>=assignment.until || performance.now()>=assignment.tick;}
  function valid(){return !!session&&!expired();}
  function active(){return !!selected||invalid;}
  function label(){
    return active()?(valid()&&selected?'专属 · '+assignment.models[selected]:'重新选择模型'):'';
  }
  function discard(block){
    clearTimeout(timer);choiceTurn++;fetchSeq++;
    outstanding.forEach(function(x){if(x.cancel)x.cancel();});
    outstanding.clear();textCall=null;
    assignment=null;invalid=!!block;selected='';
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
    if(Number.isSafeInteger(expiresAt))session={call:call,expires:expiresAt,logout:logout};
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
      throw Error(failed);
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
    if(assignment&&assignment.binding!==(result.access||{}).binding)invalidate();
  }
  function paint(slot,error){
    if(!slot||!slot.isConnected)return;
    var ready=valid();
    var html='<div class="wk-line"><b>账号专属</b><button class="wk-link" data-chpick="assignedRefresh">刷新</button></div>';
    if(error)html+='<p role="status" class="wk-hint">'+esc(error)+'</p>';
    else if(!ready)html+='<p class="wk-hint">'+(session&&session.state==='pending'?'邀请码已绑定，等待配置':session&&session.state==='expired'?'专属接口已到期':'当前账号没有可用分配')+'</p>';
    else Object.keys(labels).forEach(function(kind){
      var name=assignment.models[kind],on=selected===kind;
      if(!name)return;
      html+='<button type="button" data-chpick="assigned" data-chpv="'+kind+'" aria-pressed="'+on+
        '" class="wk-option'+(on?' selected':'')+'"><span>'+esc(name)+'<small>'+labels[kind]+
        (liveAccount?' · 已锁定 · '+esc(assignment.host):' · 仅本次登录')+'</small></span>'+(on?'<b class="wk-checked">✓</b>':'')+'</button>';
    });
    if(active())html+='<button class="wk-link" data-chpick="assignedOwn">切回我的设置</button>';
    slot.innerHTML=html;
  }
  async function refresh(slot){
    if(!slot||!session)return;
    var seq=++fetchSeq, owner=session;
    var button=slot.querySelector('button[data-chpick=assignedRefresh]');
    if(button){button.disabled=true;button.textContent='读取中…';}
    try{
      var t=performance.now(),wall=Date.now(),r=await run('assignedList');
      if(owner!==session||seq!==fetchSeq)return;
      owner.state=r.state;
      if(!r.active){
        invalidate();
        if(liveAccount&&!r.state&&!active()){slot.remove();return;}
        paint(slot);return;
      }
      var span=(Math.min(r.expires,owner.expires)-r.now)*1000;
      if(!/^[a-f0-9]{32}$/.test(r.binding)||!(span>0&&span<=86400000)||!r.models||
          !Object.keys(r.models).length||Object.keys(r.models).some(function(k){
            return !Object.prototype.hasOwnProperty.call(labels,k)||!(liveAccount?/^[a-zA-Z0-9][a-zA-Z0-9_.\/:-]{0,127}$/:/^[a-zA-Z0-9_.-]{1,100}$/).test(r.models[k]);
          }))throw Error();
      if(assignment&&assignment.binding!==r.binding)invalidate();
      clearTimeout(timer);
      assignment={binding:r.binding,models:r.models,host:r.host||'',until:wall+span,tick:t+span};
      timer=setTimeout(function(){invalidate();paint(slot,changed);},Math.max(0,span-(performance.now()-t)));
      paint(slot);
    }catch(e){
      if(!session){slot.remove();return;}
      if(owner!==session||seq!==fetchSeq)return;
      invalidate();paint(slot,'暂时无法读取，请检查连接后刷新。');
    }
  }
  function pick(kind){
    if(!valid()||!Object.prototype.hasOwnProperty.call(labels,kind)||!assignment.models[kind])return false;
    choiceTurn++;selected=kind;invalid=false;return true;
  }
  function own(){
    if(active()){choiceTurn++;invalid=false;selected='';}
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
  // Only include messages typed under this binding during this login. Other
  // account turns, device screen contents and personal context never cross over.
  var context=new WeakMap();
  function remember(message,choice){
    message.accountDirect=true;
    if(choice.current())context.set(message,{owner:session,id:choice.id});
  }
  async function converse(choice,thread,question,ticket,isCurrent){
    var start=performance.now();
    function live(){return choice.current()&&isCurrent()&&thread.msgs[thread.msgs.length-1]===question;}
    try{
      if(!live())throw Error(changed);
      var messages=[],size=0;
      for(var i=thread.msgs.length-1;i>=0&&messages.length<20;i--){
        var m=thread.msgs[i],tag=context.get(m);
        if(!tag||tag.owner!==session||tag.id!==choice.id||m.err||m.untrusted||!m.content||m.studio)break;
        size+=new TextEncoder().encode(m.content).length;
        if(size>44000)break;
        messages.unshift({role:m.role,content:m.content});
      }
      if(!messages.length)throw Error('消息过长，请分段发送。');
      var tool=ticket?'generate_'+ticket.kind:'';
      var request=run('assignedText',{binding:choice.id.slice(9),kind:'text',model:choice.model,
        requestId:w.WorkServices.requestId(),messages:messages,tool:tool});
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
    sync:sync,liveAccount:liveAccount,
    active:active,label:label,route:route,capture:capture,same:same,remember:remember,converse:converse,
    media:media,stop:function(){if(textCall&&textCall.cancel)textCall.cancel();},watch:function(f){notify=f;}};
})(window);
