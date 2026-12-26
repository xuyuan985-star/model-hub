/* The public lobby binds to the account session. A game owns every live match. */
(function(w,d){
  'use strict';
  var dialog=null,controller=null,cleanup=null;
  var pilotExtSync=false;
  var pilotLsOn=false;
  function ensurePilotLsOn(){
    if(pilotLsOn||!w.LayerStack||typeof w.LayerStack.onChange!=='function'||typeof w.LayerStack.hasExternal!=='function')return;
    pilotLsOn=true;
    w.LayerStack.onChange(function(){
      if(pilotExtSync||!dialog||!dialog.open||w.LayerStack.hasExternal('room-pilot'))return;
      pilotExtSync=true;try{close();}finally{pilotExtSync=false;}
    });
  }
  ensurePilotLsOn();
  function detachPilotExt(){
    var pp1=pilotExtSync;pilotExtSync=true;try{if(w.LayerStack)w.LayerStack.detachExternal('room-pilot');}catch(e){}finally{pilotExtSync=pp1;}
    if(dialog&&dialog.style)dialog.style.zIndex='';
  }
  function attachPilotExt(){
    ensurePilotLsOn();
    if(!w.LayerStack||!dialog||!dialog.open)return;
    var pp2=pilotExtSync;pilotExtSync=true;
    try{
      w.LayerStack.attachExternal('room-pilot',dialog,{kind:'modal',selfMask:true,onBack:function(){close();return true;},onClosed:function(){}});
    }catch(e){}finally{pilotExtSync=pp2;}
  }
  function close(){
    if(controller){controller.back();if(dialog&&!dialog.open)detachPilotExt();return true;}
    if(!dialog){detachPilotExt();return false;}
    detachPilotExt();
    if(cleanup)cleanup();
    cleanup=null;
    dialog.close();dialog.remove();dialog=null;
    return true;
  }
  var signIn='请先到「我的 → 登录 / 注册」登录，再回来打开排位。';
  var errors={
    rooms_unsupported:'当前账号服务尚未开通游戏内排位，请检查版本更新。',
    incompatible:'排位服务版本不匹配，请检查版本更新。',
    unavailable:'账号服务暂不可用，请稍后刷新。',
    certificate:'无法验证账号服务，请检查系统时间后重试。',
    locked:'请先解锁手机，再重新打开排位。',
    slow_down:'请求较多，请稍后刷新。',
    room_unavailable:'房间已过期或不存在，请核对六位房间号。',
    wrong_game:'请在对应游戏的排位大厅加入该房间。',
    friends_only:'请先添加好友，或用房间号约战。',
    not_member:'这是其他玩家的专属房间，请核对房间号。',
    not_recipient:'房主请从「我的对局」返回房间。',
    no_peer:'请核对好友账号，不能添加自己。',
    already_requested:'已是好友或已发送过申请。',
    room_limit:'房间已满，请先取消闲置的房间。',
    friend_limit:'好友或申请已满，请先处理待确认申请。',
    not_waiting:'该房间已结束招募，请刷新列表。',
    revision_conflict:'对局有进展，请重新进入房间。'
  };
  function open(game){
    if(dialog||(game!=='duel'&&game!=='brawl'))return;
    var enabled=w.RegistrationPage.configured()&&typeof w.Native.roomSession==='function';
    var epoch=enabled&&w.Native.roomSession();
    dialog=d.createElement('dialog');
    dialog.className='friend-room';
    dialog.setAttribute('aria-labelledby','friendRoomTitle');
    dialog.innerHTML='<section><header><h2 id="friendRoomTitle">'+
      (game==='duel'?'模型对决':'电子斗蛐蛐')+' · 排位大厅</h2>'+
      '<button type="button" aria-label="关闭排位大厅">×</button></header>'+
      '<div class="room-body"><p role="status"></p></div></section>';
    var body=dialog.querySelector('.room-body');
    body.firstChild.textContent=epoch?'正在载入排位…':enabled?signIn:
      '此版本未配置账号服务。请到「我的 → 检查更新」检查新版。';
    dialog.querySelector('header button').onclick=close;
    dialog.oncancel=function(e){e.preventDefault();close();};
    dialog.onclick=function(e){if(e.target===dialog)close();};
    d.body.appendChild(dialog);dialog.showModal();
    attachPilotExt();
    if(epoch)cleanup=lobby(body,epoch,game);
  }
  function button(parent,label,fn,cls){
    var b=d.createElement('button');
    b.type='button';b.textContent=label;b.onclick=fn;b.className=cls||'';
    parent.appendChild(b);
    return b;
  }
  function row(parent,label){
    var item=d.createElement('div'),span=d.createElement('span');
    item.className='room-row';span.textContent=label;
    item.appendChild(span);parent.appendChild(item);
    return item;
  }
  var codeBox='<input aria-label="房间号" placeholder="6 位房间号" inputmode="numeric" pattern="[0-9]{6}" required '+
    'maxlength="6" autocomplete="off" enterkeyhint="go" spellcheck="false"><button type="submit">加入</button>';
  function numeric(box){
    box.oninput=function(){box.value=box.value.replace(/[^0-9]/g,'').slice(0,6);};
    box.onpaste=function(e){
      var s=e.clipboardData.getData('text').replace(/[\s-]/g,'');
      if(/^[0-9]{6}$/.test(s)){e.preventDefault();box.value=s;}
    };
  }
  function roster(container,team){
    var data=w.DuelData,chosen=-1;
    function portrait(i,label){
      var m=data.CAST[i],src=w.DuelStage.portrait(m);
      return (src?'<img alt="" style="object-position:'+m.x+'% '+m.y+'%" src="'+w.Core.esc(src)+'">':
        w.DuelStage.icon(m.element))+'<span>'+w.Core.esc(m.name)+'</span>'+(label?'<small>'+label+'</small>':'');
    }
    function draw(){
      container.innerHTML='<div class="rm-team-head"><b>出战阵容</b><span>点头像换人</span></div>'+
        '<div class="rm-team"></div><div class="rm-heroes"></div>';
      var group=container.querySelector('.rm-team'),list=container.querySelector('.rm-heroes');
      team.slice(0,3).forEach(function(id,i){
        var b=button(group,'',function(){chosen=chosen===i?-1:i;draw();});
        b.setAttribute('aria-pressed',chosen===i);b.dataset.slot=i;
        b.innerHTML=portrait(id,i===0?'首发':'');
      });
      var deck=button(group,'',function(){team[3]=(team[3]+1)%data.PRESETS.length;draw();},'rm-deck');
      deck.innerHTML=w.DuelStage.icon('deck')+'<span>'+data.PRESETS[team[3]].name+'</span><small>换牌组</small>';
      if(chosen===-1)return;
      data.CAST.forEach(function(m,id){
        var old=team.slice(0,3).indexOf(id);
        var b=button(list,'',function(){
          if(old!==-1)team[old]=team[chosen];
          team[chosen]=id;chosen=-1;draw();
        });
        b.dataset.hero=id;b.innerHTML=portrait(id,old===0?'首发':old>0?'替补':'');
        b.setAttribute('aria-pressed',old===chosen);
      });
      list.scrollIntoView({block:'nearest'});
    }
    draw();
  }
  function lobby(body,epoch,game){
    var tools,notice,waiting,team=[3,0,4,0],watch=null,pending='',timer,queued,attempt=null,lastList='',dead=false;
    function $(s){return body.querySelector(s);}
    function valid(){
      if(dead||!body.isConnected)return false;
      if(w.Native.roomSession()===epoch)return true;
      dead=true;clearTimeout(timer);body.textContent='登录状态已更换或失效。'+signIn;
      return false;
    }
    function say(s){
      notice.textContent=s;
      if(s)notice.scrollIntoView({block:'nearest'});
    }
    function setUp(){
      body.innerHTML='<p class="room-notice" role="status"></p><div class="rm-wait" hidden></div>'+
        '<fieldset class="room-tools">'+
        '<div class="rm-lobby"><div class="rm-rank">'+
        '<div class="rm-standing"></div><button data-queue class="room-primary">开始排位</button>'+
        '<div class="rm-team-box"></div></div>'+
        '<div class="rm-friends"><form class="friend-join" novalidate>'+codeBox+'</form>'+
        '<div class="room-create"><button type="button" data-create>创建好友房</button>'+
        '<button type="button" data-refresh>刷新</button></div>'+
        '<p class="rm-tip">好友房计排位分 · 每次行动限时 90 秒</p>'+
        '<div data-invites></div><div data-rooms></div><div data-incoming></div>'+
        '<div class="room-picker"></div>'+
        '<details><summary>添加好友</summary><div class="room-row">'+
        '<input type="text" aria-label="好友账号" placeholder="好友的完整账号" maxlength="24" autocomplete="off" autocapitalize="none">'+
        '<button type="button" data-request>发送申请</button></div><p data-sent></p></details>'+
        '<details class="rm-past" hidden><summary>最近结算</summary><div data-history></div></details></div></div></fieldset>';
      tools=$('.room-tools');notice=$('.room-notice');waiting=$('.rm-wait');
      if(game==='duel')roster($('.rm-team-box'),team);
      var number=$('.friend-join input');
      numeric(number);
      $('.friend-join').onsubmit=function(e){
        e.preventDefault();
        if(!/^[0-9]{6}$/.test(number.value)){say('请输入 6 位数字房间号');number.focus();return;}
        number.blur();act('join',{code:number.value,rev:0});
      };
      $('[data-refresh]').onclick=function(){act('inbox');};
      $('[data-create]').onclick=function(){act('create');};
      $('[data-queue]').onclick=function(){act('queue');};
      $('[data-request]').onclick=function(){
        var name=$('details input').value.trim().toLowerCase();
        if(!/^[a-z][a-z0-9_-]{3,23}$/.test(name)){say('请填写以字母开头的 4 至 24 位好友账号。');return;}
        act('request',{account:name});
      };
    }
    function render(data){
      if(!tools)setUp();
      waiting.hidden=true;tools.hidden=false;
      var key=JSON.stringify([data.rank,data.rooms,data.friends,data.incoming,data.outgoing]);
      if(lastList===key)return;
      lastList=key;
      var r=data.rank;
      $('.rm-standing').innerHTML=w.DuelStage.icon('trophy')+'<div><strong>'+r.rating+'</strong> 排位分'+
        '<small>'+r.wins+' 胜　'+r.losses+' 负　'+r.draws+' 平</small></div>'+
        '<b>'+(r.position?'第 '+r.position+' 名':'待定级')+'</b>';
      function area(selector){var el=$(selector);el.textContent='';return el;}
      var invites=area('[data-invites]'),rooms=area('[data-rooms]'),past=area('[data-history]');
      data.rooms.forEach(function(item){
        var peer=item.peer?'@'+item.peer+' · ':'',line;
        if(item.seat===1&&item.phase==='waiting'){
          if(!invites.firstChild)invites.innerHTML='<h3>好友邀战</h3>';
          line=row(invites,'@'+item.peer);
          button(line,'应战',function(){act('join',{code:item.code,rev:0});},'room-primary');
          button(line,'拒绝',function(){act('decline',{code:item.code,rev:item.rev});});
        }else{
          var done=item.phase==='finished',box=done?past:rooms;
          if(!done&&!box.firstChild)box.innerHTML='<h3>我的对局</h3>';
          line=row(box,peer+(item.mode==='auto'?'自动匹配':item.code));
          button(line,done?'看结算':item.phase==='waiting'?'等待中':'回到对局',function(){act('resume',item);});
        }
      });
      $('.rm-past').hidden=!past.firstChild;
      var incoming=area('[data-incoming]'),picker=area('.room-picker');
      data.incoming.forEach(function(name){
        if(!incoming.firstChild)incoming.innerHTML='<h3>好友申请</h3>';
        var line=row(incoming,'@'+name);
        button(line,'同意',function(){act('accept',{account:name});});
        button(line,'拒绝',function(){act('reject',{account:name});});
      });
      data.friends.forEach(function(name){
        if(!picker.firstChild)picker.innerHTML='<h3>邀请好友</h3>';
        var b=button(row(picker,'@'+name),'邀请对战',function(){act('create',{account:name});},'room-primary');
        b.dataset.invite=name;
      });
      $('[data-sent]').textContent=data.outgoing.length?'等待同意 · @'+data.outgoing.join('、@'):'';
    }
    function showWaiting(s){
      if(watch&&watch.code===s.code)return;
      watch={code:s.code,rev:s.rev};
      tools.hidden=true;waiting.hidden=false;
      var auto=s.mode==='auto';
      waiting.innerHTML=w.DuelStage.icon(auto?'trophy':'shield')+
        '<h3>'+(auto?'正在匹配真人对手':s.peer?'已邀请 @'+w.Core.esc(s.peer):'等待好友加入')+'</h3>'+
        (auto?'<p>优先匹配排位分接近的玩家，最多等待 2 分钟。</p>':
          '<strong>'+s.code+'</strong><p>房间有效期 15 分钟 · 对方加入后自动开战</p>');
      if(!auto)button(waiting,'复制房间号',function(){
        try{w.Native.copy(s.code);this.textContent='已复制';}catch(_){say('房间号为 '+s.code);}
      },'room-primary');
      button(waiting,auto?'取消匹配':'取消房间',function(){act('leave',watch);});
      if(!auto)button(waiting,'返回大厅',function(){act('inbox');});
      dialog.scrollTop=0;
    }
    function schedule(){
      clearTimeout(timer);
      if(controller||pending||dead||d.hidden||!tools)return;
      timer=setTimeout(refresh,watch?1450:5300);
    }
    function refresh(){
      if(!controller&&!pending&&valid()&&!d.hidden)act('refresh');
    }
    function request(op,args){
      var data=Object.assign({game:game,op:op},args);
      if(game==='duel'&&['create','queue','join'].includes(op))data.team=team.slice();
      return w.RegistrationPage.roomRequest(epoch,data);
    }
    async function enter(item){
      if(item.phase==='waiting'){showWaiting(item);return;}
      attempt=item.code;
      var client=w.RoomMatch.connect(epoch,game,item.code,valid),snap=await client.resume();
      if(!valid())return;
      if(!snap.match)throw Error('room_unavailable');
      watch=attempt=null;
      say('');
      dialog.close();
      detachPilotExt();
      controller=w.RoomMatch.open(epoch,client,snap,valid,function(){
        controller=null;
        if(!dialog||!body.isConnected)return;
        dialog.showModal();
        attachPilotExt();
        if(valid())act('inbox');
      });
    }
    async function act(op,args){
      if(!valid()||controller)return;
      if(pending){
        if(pending==='refresh'&&op!=='refresh'&&!queued)queued=[op,args];
        return;
      }
      clearTimeout(timer);pending=op;
      if(tools&&op!=='refresh'){tools.disabled=true;say('');}
      try{
        if(op==='refresh'&&watch){
          var s=await request('view',{code:watch.code});
          if(!valid())return;
          if(s.phase==='waiting'){say('');return;}
          if(s.match){await enter(s);return;}
          op=s.phase;
        }
        if(['create','queue','join','resume'].includes(op)){
          if(op==='join')attempt=args.code;
          var item=op==='resume'?args:await request(op,args);
          if(valid())await enter(item);
          return;
        }
        if(['request','accept','reject','decline','leave'].includes(op))await request(op,args);
        if(!valid())return;
        var data=await request('inbox');
        if(!valid())return;
        watch=attempt=null;render(data);
        if(op==='request')$('details input').value='';
        if(op!=='refresh')say(({request:'已发出申请',accept:'已添加好友',reject:'已拒绝申请',
          declined:'好友已拒绝邀请',closed:'房间已取消',leave:'已取消',decline:'已拒绝邀请'})[op]||'');
      }catch(e){
        if(!valid())return;
        if(!dialog.open){dialog.showModal();attachPilotExt();}
        var known=errors[e.message],message=known||'连接未确认，请刷新查看对局进度。';
        if(!tools){
          body.textContent=message;
          button(body,'重新加载',function(){act('inbox');},'room-retry');
        }else{
          if(watch&&['room_unavailable','revision_conflict','not_waiting'].includes(e.message)){
            watch=null;waiting.hidden=true;tools.hidden=false;lastList='';
            queued=['refresh'];
          }
          say(message);
          if(attempt&&!known)button(notice,'重连',function(){act('resume',{code:attempt});});
        }
      }finally{
        pending='';if(tools)tools.disabled=false;
        var next=queued;queued=null;
        if(next&&!controller)act(next[0],next[1]);
        else schedule();
      }
    }
    d.addEventListener('visibilitychange',refresh);
    act('inbox');
    return function(){dead=true;clearTimeout(timer);d.removeEventListener('visibilitychange',refresh);};
  }
  // Separate developer-only transport, never used for public matches.
  function mount(page){
    var host=w.LingdaRoomPilotHost;
    if(!host||host.enabled!==true||typeof host.session!=='function'||
       typeof host.join!=='function'||typeof host.exchange!=='function')return;
    var epoch=host.session();if(!epoch)return;
    var box=d.createElement('section');
    box.className='lib-room-pilot';
    box.innerHTML='<details><summary>好友房 · 本地联调</summary><form novalidate>'+
      '<label>房间类型 <select><option value="duel">模型对决</option><option value="brawl">电子斗蛐蛐</option></select></label>'+
      codeBox+'<button type="button" disabled>重连</button><p role="status"></p></form></details>';
    page.appendChild(box);
    var form=box.querySelector('form'),input=form.querySelector('input'),select=form.querySelector('select'),
      out=form.querySelector('p'),submit=form.querySelector('[type=submit]'),retry=form.querySelector('[type=button]');
    numeric(input);
    var client,code,game;
    function valid(){return box.isConnected&&w.LingdaRoomPilotHost===host&&host.session()===epoch;}
    async function run(join){
      if(!valid()){out.textContent='账号已更换，请重新打开游戏大厅。';return;}
      if(!/^[0-9]{6}$/.test(input.value)){out.textContent='请输入 6 位数字房间号';return;}
      if(!join&&(input.value!==code||select.value!==game)){out.textContent='房间号或类型已变更';return;}
      submit.disabled=retry.disabled=input.disabled=select.disabled=true;
      try{
        if(join){
          code=input.value;game=select.value;
          client=w.GameRoomClient.connect(game,code,function(req){
            if(!valid())throw Error('account_changed');
            return host.exchange(epoch,req);
          });
          await host.join(epoch,game,code);
        }
        var s=await client.resume();
        out.textContent=valid()?'房间已连接 · 版本 '+s.revision:'账号已更换';
      }catch(_){out.textContent=valid()?'连接未确认，可点重连查询。':'账号已更换';}
      finally{submit.disabled=retry.disabled=input.disabled=select.disabled=!valid();}
    }
    form.onsubmit=function(e){e.preventDefault();run(true);};
    retry.onclick=function(){run(false);};
  }
  w.GameRoomPilotView={mount:mount,open:open,close:close};
})(window,document);
