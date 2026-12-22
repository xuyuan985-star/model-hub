/* Public menus use the signed-in account bridge. The optional lab stays in mount(). */
(function (w) {
  'use strict';
  var dialog = null;
  function labHost() {
    var host = w.LingdaRoomPilotHost;
    if (!host || host.enabled !== true || typeof host.session !== 'function' ||
        typeof host.join !== 'function' || typeof host.exchange !== 'function') return null;
    return host;
  }
  var accountHost = {
    session:function(){return w.Native.roomSession();},
    join:function(scope,game,code){
      return w.RegistrationPage.roomRequest(scope,{op:'join',game:game,code:code,rev:0});
    },
    exchange:async function(scope,req){
      var request={op:'view',game:req.game,code:req.room};
      if(req.kind!=='sync'){
        if(req.kind!==(req.game==='brawl'?'lock':'act'))throw Error('incompatible');
        request.op='move';request.rev=req.revision;
        request.action=req.kind==='lock'?req.payload[0]:req.payload;
      }
      var r=await w.RegistrationPage.roomRequest(scope,request), m=r.match;
      return {game:r.game,room:r.code,seat:r.seat,phase:r.phase,revision:r.rev,match:m,
        actions:m?m.actions.map(function(a){return a.id;}):[],events:m?m.samples:[],
        result:m&&r.phase==='finished'?{winner:m.winner}:null,
        slots:1,locked:r.game==='brawl' && !!m && (r.phase==='finished'||(r.seat===0&&m.turn===1))};
    }
  };
  var signIn='请先到「我的 → 登录 / 注册」登录，再回来打开好友房。';
  var errors={
    rooms_unsupported:'当前账号服务还不支持好友房。请稍后再试，或到「我的 → 设置 → 版本更新」检查新版。',
    incompatible:'好友房服务版本不匹配，请检查版本更新后再试。',
    unavailable:'好友房服务暂不可用，请稍后刷新。',
    certificate:'无法验证账号服务，请检查系统时间后重试。',
    locked:'请先解锁手机，再重新打开好友房。',
    slow_down:'请求较多，请稍后刷新。',
    room_unavailable:'房间已过期或不存在，请向好友索取新房间码。',
    wrong_game:'房间属于另一款游戏，请在对应游戏首页加入。',
    friends_only:'定向邀请需要双方先成为好友。也可创建房间码，私下分享给对方。',
    not_member:'这是其他好友的专属邀请，请核对房间码。',
    not_recipient:'你不是受邀人。房主请从「我的房间」查看进度。',
    no_peer:'请核对好友的完整账号，不能添加自己。',
    already_requested:'已是好友或已发送过申请，请刷新列表。',
    room_limit:'当前房间较多，请等旧房间过期后再试。',
    friend_limit:'好友或申请已满，请先处理待确认申请。',
    not_waiting:'房间已不再等待加入，请刷新列表。',
    revision_conflict:'房间状态已变化，请刷新列表。'
  };
  function close() {
    if (!dialog) return false;
    dialog.close();
    dialog.remove();
    dialog = null;
    return true;
  }
  function open(game) {
    if (dialog || (game !== 'duel' && game !== 'brawl')) return;
    var enabled=w.RegistrationPage.configured() && typeof w.Native.roomSession==='function';
    var epoch=enabled && accountHost.session();
    dialog = document.createElement('dialog');
    dialog.className = 'friend-room';
    dialog.setAttribute('aria-labelledby','friendRoomTitle');
    dialog.innerHTML = '<section><header><h2 id="friendRoomTitle">'+
      (game === 'duel' ? '模型对决' : '电子斗蛐蛐')+' · 好友房</h2>'+
      '<button type="button" aria-label="关闭好友房">×</button></header>'+
      '<div class="room-body"><p role="status"></p></div></section>';
    var body = dialog.querySelector('.room-body');
    body.firstChild.textContent = epoch ? '正在加载好友与邀请…' : enabled ? signIn :
      '此版本未配置账号服务。请到「我的 → 设置 → 版本更新」检查新版。';
    dialog.querySelector('header button').onclick = close;
    dialog.oncancel = function (e) { e.preventDefault(); close(); };
    dialog.onclick = function (e) { if (e.target === dialog) close(); };
    document.body.appendChild(dialog);
    dialog.showModal();
    if (epoch) lobby(body,epoch,game);
  }
  function lobby(body,epoch,game) {
    var tools, notice, form, enter, selected='', pending=false;
    function current() {
      if (!body.isConnected) return false;
      if (accountHost.session()===epoch) return true;
      body.textContent='登录状态已更换或失效。'+signIn;
      return false;
    }
    function button(parent,text,action,cls) {
      var el=document.createElement('button');
      el.type='button'; el.textContent=text; el.className=cls||'';
      el.onclick=action;
      parent.appendChild(el);
      return el;
    }
    function row(parent,label) {
      var line=document.createElement('div'), text=document.createElement('span');
      line.className='room-row'; text.textContent=label;
      line.appendChild(text); parent.appendChild(line);
      return line;
    }
    function render(data) {
      if (!tools) {
        body.innerHTML='<h3>输入房间码</h3><div class="friend-join"></div>'+
          '<fieldset class="room-tools"><div class="room-row"><h3>收到的邀请</h3>'+
          '<button type="button" data-refresh>刷新</button></div>'+
          '<p class="room-notice" role="status"></p><div data-invites></div>'+
          '<h3>创建房间与邀请</h3><p>选好友定向邀请，或用房间码直接加入，无需加好友。房间有效期 15 分钟。</p>'+
          '<div class="room-picker"></div><div class="room-create">'+
          '<button type="button" data-invite disabled>建房并邀请</button>'+
          '<button type="button" data-create>仅创建房间码</button></div>'+
          '<div data-rooms></div><div data-incoming></div>'+
          '<details><summary>添加好友</summary><div class="room-row">'+
          '<input type="text" aria-label="好友账号" placeholder="好友的完整账号" maxlength="24" autocomplete="off" autocapitalize="none">'+
          '<button type="button" data-request>发送申请</button></div><p data-sent></p></details></fieldset>';
        tools=body.querySelector('.room-tools'); notice=tools.querySelector('.room-notice');
        form=body.querySelector('.friend-join');
        enter=bind(form,accountHost,epoch,game,current,tools,load);
        tools.querySelector('[data-refresh]').onclick=function(){load();};
        tools.querySelector('[data-create]').onclick=function(){load('create');};
        tools.querySelector('[data-invite]').onclick=function(){if(selected)load('create',selected);};
        tools.querySelector('[data-request]').onclick=function(){
          var name=tools.querySelector('input').value.trim().toLowerCase();
          if(!/^[a-z][a-z0-9_-]{3,23}$/.test(name)){say('请输入好友的完整账号，例如 4 至 24 位字母或数字，以字母开头。');return;}
          load('request',name);
        };
      }
      function area(selector){var el=tools.querySelector(selector);el.textContent='';return el;}
      var invites=area('[data-invites]'), rooms=area('[data-rooms]'), incoming=area('[data-incoming]');
      data.rooms.forEach(function(r){
        if(r.game!==game)return;
        if (r.seat===1 && r.phase==='waiting') {
          button(row(invites,'@'+r.peer+' 邀请你对战'),'接受邀请',function(){enter(r.code,true);},'room-primary');
        } else {
          if(!rooms.children.length)rooms.innerHTML='<h3>我的房间</h3>';
          button(row(rooms,(r.peer?'@'+r.peer+' · ':'')+r.code),r.phase==='waiting'?'查看等待':r.phase==='finished'?'查看结算':'回到房间',
            function(){enter(r.code,false);});
        }
      });
      if(!invites.children.length)invites.textContent='暂无本游戏的待处理邀请';
      var picker=area('.room-picker'), send=tools.querySelector('[data-invite]');
      selected='';send.disabled=true;
      data.friends.forEach(function(name){
        var option=button(picker,'@'+name,function(){
          var prev=picker.querySelector('[aria-pressed=true]');
          if(prev)prev.setAttribute('aria-pressed','false');
          selected=name;option.setAttribute('aria-pressed','true');send.disabled=false;
        });
        option.setAttribute('aria-pressed','false');
      });
      if (!data.friends.length)picker.textContent='还没有好友，请先在下方添加。';
      data.incoming.forEach(function(name){
        if(!incoming.children.length)incoming.innerHTML='<h3>好友申请</h3>';
        var line=row(incoming,'@'+name);
        button(line,'同意',function(){load('accept',name);});
        button(line,'拒绝',function(){load('reject',name);});
      });
      tools.querySelector('[data-sent]').textContent=data.outgoing.length?'等待同意 · @'+data.outgoing.join('、@'):'';
    }
    function say(message){
      notice.textContent=message;
      if(message)notice.scrollIntoView({block:'nearest'});
    }
    async function load(op,account) {
      if(pending || !current())return;
      pending=true;
      if(tools){tools.disabled=true;form.inert=true;notice.textContent='正在更新…';}
      try {
        var args={game:game,op:op||'inbox'};
        if(account)args.account=account;
        var result=await w.RegistrationPage.roomRequest(epoch,args);
        if(!current())return;
        if(op==='create') {
          notice.textContent='';
          await enter(result.code,false,account);
          if(!current())return;
          tools.disabled=true;
        }
        if(op)result=await w.RegistrationPage.roomRequest(epoch,{game:game,op:'inbox'});
        if(!current())return;
        render(result);
        if(op==='request')tools.querySelector('input').value='';
        say(({request:'申请已发送，等待对方同意。',accept:'已添加好友。',reject:'已拒绝申请。'})[op]||'');
      } catch(e) {
        if(!current())return;
        var message=errors[e.message]||'未确认结果，请检查网络后刷新列表。';
        if(!tools){
          body.textContent=message;
          button(body,'重新加载',function(){load();},'room-retry');
        }else say(message);
      } finally {
        pending=false;
        if(tools){tools.disabled=false;form.inert=false;}
      }
    }
    load();
  }
  function mount(page) {
    var host = labHost(), epoch = host && host.session();
    if (!epoch) return;
    var wrap = document.createElement('section');
    wrap.className = 'lib-room-pilot';
    wrap.innerHTML = '<details><summary>好友房 · 本地联调</summary></details>';
    bind(wrap.firstChild, host, epoch);
    page.appendChild(wrap);
  }
  function bind(wrap, host, epoch, fixedGame, active, tools, reload) {
    wrap.insertAdjacentHTML('beforeend','<form>'+
      (fixedGame ? '' : '<label>房间类型 <select><option value="duel">模型对决</option><option value="brawl">电子斗蛐蛐</option></select></label>')+
      '<input aria-label="房间码" placeholder="12 位房间码" required maxlength="16" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="go">'+
      '<button type="submit">加入房间</button><button type="button" disabled>重连</button><p role="status" aria-live="polite"></p></form>');
    var form = wrap.querySelector('form'), input = form.querySelector('input');
    var choose = form.querySelector('select'), out = form.querySelector('[role=status]');
    var submit = form.querySelector('[type=submit]'), refresh = form.querySelector('[type=button]');
    var client = null, busy = false, room = '', roomGame = '';
    function current() { return active ? active() : wrap.isConnected && labHost() === host && host.session() === epoch; }
    function stale() { client=null; room=''; roomGame=''; input.value=''; out.textContent='账号已更换，请重新打开游戏大厅。'; refresh.disabled=true; submit.disabled=true; }
    function statuses(s,invited) {
      if(s.phase==='waiting') {
        out.textContent = s.seat===0 ? '房间已创建，'+(invited?'已邀请 @'+invited:'等待好友加入')+'。点「重连」更新状态。' :
          '尚未加入，请先接受邀请。';
      } else {
        out.textContent = '房间已连接 · 版本 ' + s.revision + (s.result ? ' · 已结算' : ' · 连接正常');
      }
    }
    function matchesRoom() {
      return (fixedGame || choose.value)===roomGame && input.value.trim().toLowerCase()===room;
    }
    function edited() {
      if (!current()) { stale(); return; }
      if (client) out.textContent=matchesRoom()?'可重连查询当前房间。':'房间码或类型已变更，请加入新房间或恢复原信息后重连。';
    }
    input.addEventListener('input',edited);
    if (choose) choose.addEventListener('change',edited);
    function setBusy(value) {
      busy=value;
      if (tools) tools.disabled=value;
      input.disabled=value;
      if (choose) choose.disabled=value;
      var picker=wrap.querySelector('button.sel');
      if (picker) picker.disabled=value;
    }
    async function run(join,codeToOpen,invited) {
      if (!current()) { stale(); return; }
      if (busy) return;
      if (codeToOpen) input.value=codeToOpen;
      if (!join && !codeToOpen && !matchesRoom()) { edited(); return; }
      var game = (join || codeToOpen) ? (fixedGame || choose.value) : roomGame;
      var code = (join || codeToOpen) ? input.value.trim().toLowerCase() : room;
      if (!/^[a-f0-9]{12}$/.test(code)) { out.textContent='请输入 12 位房间码，仅含数字和字母 A–F。'; return; }
      setBusy(true); submit.disabled=refresh.disabled=true; out.textContent='正在连接…';
      try {
        if (join || codeToOpen) {
          // Remember the attempted room before joining. A lost reply is reconciled
          // by a read-only resume; no automatic retry of the join mutation.
          room=code; roomGame=game;
          client=w.GameRoomClient.connect(game,code,async function(req) {
            if (!current()) throw Error('account_changed');
            var result=await host.exchange(epoch,req);
            if (!current()) throw Error('account_changed');
            return result;
          });
          if(join)await host.join(epoch,game,code);
          if (!current()) { stale(); return; }
        }
        var snap=await client.resume();
        if (current()) statuses(snap,invited); else stale();
      } catch (e) {
        if (current()) out.textContent=errors[e.message]||'连接未确认。可点重连查询，不会自动重复加入。';
        else stale();
      } finally {
        setBusy(false);
        if (current()) { submit.disabled=false; refresh.disabled=!client; }
        if (active && wrap.isConnected) {
          wrap.scrollIntoView({block:'nearest'});
          if (snap && snap.match && current()) {
            w.RoomMatch.open(wrap.parentNode,client,snap,current,function(){
              client=null;room=roomGame=input.value=out.textContent='';refresh.disabled=true;
              reload();
            });
          }
        }
      }
    }
    form.addEventListener('submit',function(event){event.preventDefault();run(true);});
    refresh.addEventListener('click',function(){if(client)run(false);});
    return function(code,join,invited){return run(join,code,invited);};
  }
  w.GameRoomPilotView={mount:mount,open:open,close:close};
})(window);
