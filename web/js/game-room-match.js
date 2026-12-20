/* Render only the server's public board and this seat's legal actions. */
(function(w){
  'use strict';
  var seat=['房主','客方'];
  function element(parent,tag,cls,text){
    var el=document.createElement(tag);
    if(cls)el.className=cls;
    if(text!=null)el.textContent=text;
    parent.appendChild(el);
    return el;
  }
  function button(parent,text,fn,cls){
    var el=element(parent,'button',cls,text);
    el.type='button';el.onclick=fn;
    return el;
  }
  function portrait(parent,name){
    var data=w.Core.store.asset('web/seed/brawl.json');
    var fighter=data.fighters.find(function(f){return f.name===name;});
    var art=fighter && w.PX_MODELS[fighter.model];
    if(!art)return;
    var img=element(parent,'img');
    img.alt='';img.src=w.Game.pxUrl(art[1]);
  }
  function teams(parent,s){
    s.match.teams.forEach(function(team,i){
      var side=element(parent,'div','rm-team');
      var name=element(side,'b','',seat[i]);
      if(s.game==='duel')element(name,'small','',team.dice+' 骰');
      team.units.forEach(function(u,j){
        var card=element(side,'div','rm-unit'+(team.active===j?' active':'')+(u.hp?'':' out'));
        if(s.game==='brawl')portrait(card,u.name);
        element(card,'strong','',u.name);
        element(card,'span','',u.hp+'/'+u.max);
        var bar=element(card,'i');
        element(bar,'i').style.width=Math.min(100,100*u.hp/u.max)+'%';
        if(s.game==='duel')element(card,'small','','能量 '+u.energy+(u.shield?' · 盾 '+u.shield:''));
      });
    });
  }
  function playback(parent,s,events,current){
    var stage=element(parent,'div','rm-replay');
    var arena=element(stage,'div','rm-arena');
    var sprites=s.match.teams.map(function(team){
      var sprite=element(arena,'div');
      portrait(sprite,team.units[0].name);
      return {node:sprite,hp:element(sprite,'b')};
    });
    var clock=element(stage,'p'), n=0,timer;
    function paint(){
      if(!stage.isConnected || !current()){clearInterval(timer);return;}
      var row=events[n];
      sprites.forEach(function(sprite,i){
        sprite.node.style.left=row[i*3]/3.6+'%';
        sprite.node.style.top=row[i*3+1]/3.6+'%';
        sprite.hp.textContent=seat[i]+' '+row[i*3+2];
        sprite.node.classList.toggle('out',row[i*3+2]===0);
      });
      clock.textContent='战斗回放 · 2 倍速 · '+(Math.min(n*6,s.match.frames)/30).toFixed(1)+' 秒';
      if(++n===events.length){clearInterval(timer);clock.textContent+=' · 已结束';}
    }
    button(stage,'收起回放',function(){clearInterval(timer);stage.remove();});
    paint();timer=setInterval(paint,100);
    stage.scrollIntoView({block:'nearest'});
  }

  function open(body,client,initial,valid,leave){
    var root=element(body,'div','room-match'), busy=false, poll, snap=initial;
    var modal=body.closest('dialog');
    body.classList.add('in-match');
    modal.classList.add('playing');
    var top=element(root,'div','rm-head');
    button(top,'‹ 房间列表',function(){
      if(busy)return;
      clearTimeout(poll);root.remove();
      body.classList.remove('in-match');modal.classList.remove('playing');
      leave();
    });
    var info=element(top,'span');
    var sync=button(top,'重连',function(){update();});
    var status=element(root,'p','rm-status');
    status.setAttribute('role','status');
    var board=element(root,'div','rm-board');
    function current(){return root.isConnected && valid();}
    function schedule(){
      clearTimeout(poll);
      if(!snap.result && !snap.actions.length)poll=setTimeout(function(){
        if(!current())return;
        if(document.hidden){schedule();return;}
        update(null,true);
      },4000);
    }
    function draw(s){
      snap=s;
      var m=s.match, brawl=s.game==='brawl';
      root.dataset.rev=s.revision;root.dataset.seat=s.seat;root.dataset.turn=m.turn;
      root.dataset.phase=s.phase;root.dataset.room=s.room;
      info.textContent=seat[s.seat]+' · '+s.room+' · v'+s.revision;
      status.textContent=s.result?'对局已结算':s.actions.length?'轮到你了':'等待对方行动 · 自动刷新';
      board.textContent='';
      var state=element(board,'div','rm-state');
      var title=s.result?(m.winner===-1?'平局':seat[m.winner]+'获胜'):
        (brawl?(m.turn?'房主已锁定 · 客方选人':'房主选人 · 双方各锁定一位'):'第 '+m.round+' 回合 · '+seat[m.turn]+'行动');
      element(state,'h3','rm-title',title);
      if(brawl&&!s.result){
        element(state,'p','',s.locked?'已锁定你的角色，等待对方选择。':'点击角色即锁定。双方选定后自动战斗，结算后可看回放。');
      }
      if(m.teams.length)teams(state,s);
      var log=element(state,'div','rm-log');
      m.recent.forEach(function(line){element(log,'p','',line);});
      var controls=element(board,'div','rm-controls');
      if(s.result){
        element(controls,'b','rm-result',(brawl?'用时 '+(m.frames/30).toFixed(1)+' 秒':'第 '+m.round+' 回合')+' · '+title);
        controls.appendChild(log);
        if(brawl)button(controls,'战斗回放',function(){
          if(!controls.querySelector('.rm-replay'))playback(controls,s,client.replay().events,current);
        });
        return;
      }
      if(!s.actions.length)return;
      var choices=element(controls,'div','rm-actions'+(brawl?' rm-picks':''));
      m.actions.forEach(function(a){
        var pick=button(choices,'',function(){if(pick.isConnected)update(a.id);});
        pick.dataset.move=a.kind;
        if(brawl)portrait(pick,a.label);
        element(pick,'span','',a.label);
      });
    }
    async function update(id,silent){
      if(busy||!current())return;
      clearTimeout(poll);busy=true;
      root.querySelectorAll('button').forEach(function(b){b.disabled=true;});
      if(!silent)status.textContent=id?'正在提交行动…':'正在同步…';
      try {
        var next=await (!id?client.resume():snap.game==='brawl'?client.lock([id]):client.act(id));
        if(!current())return;
        if(!silent || next.revision!==snap.revision)draw(next);
        schedule();
      } catch(e) {
        if(!current())return;
        status.textContent=({room_unavailable:'房间已过期，请返回列表重新建房。',not_member:'当前账号不在此房间，请返回列表。',
          revision_conflict:'对局已更新，点重连读取新进度。',not_your_turn:'当前不能行动，点重连刷新。',
          illegal_move:'行动已失效，点重连重新选择。'})[e.message]||'连接未确认，点重连读取进度。不会自动重发行动。';
        board.querySelectorAll('[data-move]').forEach(function(b){b.disabled=true;});
      } finally {
        busy=false;
        top.querySelectorAll('button').forEach(function(b){b.disabled=false;});
        if(current() && snap.result)sync.disabled=true;
      }
    }
    draw(initial);sync.disabled=!!initial.result;modal.scrollTop=0;schedule();
  }
  w.RoomMatch={open:open};
})(window);
