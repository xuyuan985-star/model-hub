/* One channel per match. The two games own rendering, input and animation.
   After a lost acknowledgement, only a read can enable another move. */
(function(w,d){
  'use strict';
  function connect(scope,game,code,valid){
    return w.GameRoomClient.connect(game,code,async function(req){
      if(!valid())throw Error('account_changed');
      var data={game:game,code:code,op:'view'};
      if(req.kind!=='sync'){
        data.op='move';data.rev=req.revision;
        data.action=req.kind==='lock'?req.payload[0]:req.payload;
        if(req.mask!==undefined)data.mask=req.mask;
      }
      var r=await w.RegistrationPage.roomRequest(scope,data);
      if(!valid())throw Error('account_changed');
      var m=r.match;
      return {game:r.game,room:r.code,seat:r.seat,peer:r.peer,phase:r.phase,revision:r.rev,match:m,
        mode:r.mode,due:r.due,until:r.until,serverTime:r.serverTime,
        actions:m?m.actions.map(function(a){return a.id;}):[],events:[],
        result:m&&r.phase==='finished'?{winner:m.winner}:null,slots:1,
        locked:r.game==='brawl'&&!!m&&(m.lockedPick!=null||!!m.picks||r.phase==='finished')};
    });
  }
  function score(s){
    var m=s.match,change=m.change;
    return {title:m.winner<0?'平局':m.winner===s.seat?'胜利':'落败',
      reason:({resign:m.winner===s.seat?'对方认输':'我方认输',timeout:m.winner===s.seat?'对方超时':'我方超时'})[m.reason]||'排位赛',
      points:'排位分 '+m.rating+'  ('+(change>0?'+':'')+change+')'};
  }
  function open(scope,client,initial,valid,exit){
    var snap=initial,game=snap.game,stopped=false,inFlight='',next=null,timer,clock,popup,
      unavailable=false,refreshAt=performance.now(),anchor=snap.serverTime;
    var adapter,root;
    function now(){return anchor+(performance.now()-refreshAt)/1000;}
    function remaining(){return Math.max(0,Math.ceil(snap.due-now()));}
    function stop(){
      if(stopped)return;
      stopped=true;clearTimeout(timer);clearInterval(clock);
      d.removeEventListener('visibilitychange',visible);
      root.removeEventListener('click',clicked,true);
      dismiss();
      root.classList.remove('room-match','rm-sending','rm-disconnected');
      ['room','seat','phase','turn','rev'].forEach(function(k){delete root.dataset[k];});
      adapter.close();
      exit();
    }
    function schedule(){
      clearTimeout(timer);
      if(stopped||snap.result||d.hidden||inFlight)return;
      var wait=unavailable?3200:snap.phase==='fighting'?3500:snap.match.turn===snap.seat?4800:1350;
      timer=setTimeout(sync,Math.min(wait,Math.max(1000,(snap.due-now())*1000+240)));
    }
    function visible(){
      if(d.hidden)clearTimeout(timer);
      else if(!snap.result)sync();
    }
    function tick(){
      if(stopped)return;
      var left=remaining();
      root.querySelectorAll('[data-rm=menu]').forEach(function(b){
        b.classList.toggle('rm-urgent',unavailable||(!snap.result&&left<=12&&snap.match.turn===snap.seat));
        var label=unavailable?'重连':inFlight==='move'?'提交中':snap.result?'结算':
          snap.phase==='fighting'?'对战中':left+' 秒';
        if(b.textContent!==label)b.textContent=label;
      });
      if(adapter.tick)adapter.tick();
    }
    function apply(s){
      if(!s.match){stop();return;}
      var changed=s.revision!==snap.revision;
      refreshAt=performance.now();anchor=s.serverTime;snap=s;
      unavailable=false;
      root.classList.remove('rm-disconnected');
      if(changed){
        if(s.result||s.phase==='fighting')dismiss();
        show(true);
      }
    }
    function show(live){
      root.dataset.rev=snap.revision;root.dataset.turn=snap.match.turn;root.dataset.phase=snap.phase;
      adapter.render(snap,live);
      tick();
    }
    function sync(){run('sync',function(){return client.resume();});}
    async function run(op,work){
      if(stopped||snap.result||!valid())return;
      if(inFlight){
        // Allow one tap made during a read, only while its action is still current.
        if(inFlight==='sync'&&op!=='sync'&&!next)next={op:op,work:work,rev:snap.revision};
        return;
      }
      clearTimeout(timer);inFlight=op;
      root.classList.toggle('rm-sending',op!=='sync');tick();
      var s;
      try{
        s=await work();
      }catch(e){
        if(stopped)return;
        if(!valid()||e.message==='room_unavailable'||e.message==='account_changed'){
          stop();return;
        }
        unavailable=true;
        root.classList.add('rm-disconnected');
        if(op!=='sync'&&w.Native.toast)w.Native.toast('正在核对对局进度，请勿重复操作');
      }finally{
        inFlight='';
        root.classList.remove('rm-sending');
      }
      if(stopped)return;
      if(!valid()){stop();return;}
      if(s)apply(s);
      var q=next;next=null;
      if(q&&s&&s.revision===q.rev)return run(q.op,q.work);
      tick();schedule();
    }
    function send(a,mask){
      if(!a||!snap.actions.includes(a.id)||unavailable){
        if(!inFlight)sync();return;
      }
      run('move',function(){return game==='duel'?client.act(a.id,mask):client.lock([a.id]);});
    }
    function concede(){
      var args={op:'leave',game:game,code:snap.room,rev:snap.revision};
      run('move',async function(){
        await w.RegistrationPage.roomRequest(scope,args);
        return client.resume();
      });
    }
    function dismiss(){
      if(!popup)return;
      popup.close();popup.remove();popup=null;
    }
    function menu(){
      if(snap.result){stop();return;}
      if(popup){dismiss();return;}
      popup=d.createElement('dialog');popup.className='rm-options';
      popup.setAttribute('aria-label','排位对局');
      popup.innerHTML='<h3>排位赛 · '+snap.room+'</h3><p>对手 @'+w.Core.esc(snap.peer)+'</p>'+
        '<p>返回大厅后对局继续，超时会判负。</p>'+
        '<button data-rm="resume">继续对战</button><button data-rm="refresh">重新同步</button>'+
        '<button data-rm="exit">返回排位大厅</button>'+
        (snap.phase==='playing'?'<button data-rm="leave">认输</button>':'');
      popup.oncancel=function(e){e.preventDefault();dismiss();};
      popup.onclick=function(e){
        var k=e.target.dataset.rm;
        if(k==='leave'){e.target.dataset.rm='confirm';e.target.textContent='确认认输并扣分';return;}
        if(!k)return;
        dismiss();
        if(k==='refresh')sync();
        if(k==='exit')stop();
        if(k==='confirm')concede();
      };
      d.body.appendChild(popup);popup.showModal();
    }
    function clicked(e){
      var b=e.target.closest('[data-rm]');
      if(!b)return;
      e.preventDefault();e.stopPropagation();
      if(b.dataset.rm==='menu'&&unavailable)sync();
      else if(b.dataset.rm==='menu')menu();
      else if(b.dataset.rm==='exit')stop();
    }
    var ctl={send:send,now:now,menu:menu,clock:tick,score:score};
    adapter=(game==='duel'?w.Duel:w.Brawl).connectRoom(ctl);
    root=adapter.root;
    root.classList.add('room-match');root.dataset.room=snap.room;root.dataset.seat=snap.seat;
    root.addEventListener('click',clicked,true);
    d.addEventListener('visibilitychange',visible);
    show(false);
    clock=setInterval(tick,240);
    schedule();
    return {back:menu,stop:stop};
  }
  w.RoomMatch={open:open,connect:connect};
})(window,document);
