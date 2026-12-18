/* Fixed-step match simulation. Rendering and wall time never influence targeting or rolls. */
(function(root){
  'use strict';
  var dt=1/30,size=360,rushAt=25;
  function distance(a,b){return Math.hypot(a.x-b.x,a.y-b.y);}
  function nearest(all,a){
    var other=null,r=Infinity;
    all.forEach(function(b){
      if(b.team===a.team||b.hp<=0)return;
      var d=distance(a,b);
      if(d<r){r=d;other=b;}
    });
    return other;
  }
  function bound(a){
    ['x','y'].forEach(function(k){
      if(a[k]<31||a[k]>size-31){
        a[k]=Math.max(31,Math.min(size-31,a[k]));
        a['v'+k]*=-.62;
      }
    });
    // 对角边的法线为 (±1, ±1)，只反弹指向擂台外的速度分量。
    var dx=a.x-size/2,dy=a.y-size/2,excess=Math.abs(dx)+Math.abs(dy)-204;
    if(excess>0){
      var nx=Math.sign(dx),ny=Math.sign(dy),out=Math.max(0,a.vx*nx+a.vy*ny);
      a.x-=nx*excess/2;a.y-=ny*excess/2;
      a.vx-=nx*out*.81;a.vy-=ny*out*.81;
    }
  }
  function create(cfg,modeId,seed,picks){
    var mode=cfg.modes[modeId],rng=seed>>>0;
    var freeForAll=mode.teams.length>2 && new Set(mode.teams).size===mode.teams.length;
    function rand(){rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/4294967296;}
    var bag=cfg.fighters.map(function(_,i){return i;});
    var match={frame:0,time:0,seed:seed,log:[],events:[],result:null,mode:modeId};
    var all=match.all=mode.teams.map(function(team,i){
      var pick=bag.splice(Math.floor(rand()*bag.length),1)[0];
      if(picks&&picks[i]!=null)pick=picks[i];
      var spec=cfg.fighters[pick],angle=(i+.08+rand()*.15)*2*Math.PI/mode.teams.length;
      var boss=i===mode.boss,max=Math.round(spec.hp*(boss?3.25:1));
      return {i:i,team:team,pick:pick,spec:spec,name:spec.name,max:max,hp:max,shield:0,boss:boss,
        x:180+123*Math.cos(angle),y:180+123*Math.sin(angle),vx:0,vy:0,stun:0,
        next:.3+rand()*.6,skills:spec.skills.map(function(id){
          var skill=cfg.skills[id];return {spec:skill,next:skill.cooldown*(.3+rand()*.45)};
        }),damage:0,casts:0,kills:0,attacks:0,guarded:false,turn:1,change:0,flash:0};
    });
    function emit(kind,a,b,label,log,detail){
      var event={kind:kind,actor:a.i,target:b.i,from:[a.x,a.y],to:[b.x,b.y],label:label,at:match.time};
      if(detail)Object.assign(event,detail);
      match.events.push(event);
      if(log)match.log.push({at:match.time,text:log});
    }
    function strike(a,b,power,effect,skill){
      if(b.hp<=0)return;
      var crit=rand()<.11;
      var value=Math.max(1,Math.round(power*(crit?1.55:1)*(.92+rand()*.16)*(a.boss?2.15:1)*(match.rush?1.5:1)));
      // 乱斗近战需要穿过两人的射程，接近目标前减伤。
      if(freeForAll && b.spec.range<100 && distance(a,b)>b.spec.range)value=Math.round(value*.8);
      var absorb=Math.min(value,b.shield);
      b.shield-=absorb;
      var loss=Math.min(b.hp,value-absorb);b.hp-=loss;a.damage+=loss;
      if(b.hp && loss && b.spec.trait==='belly'){
        b.giggles=((b.giggles||0)+1)%4;
        if(!b.giggles){
          b.skills[0].next=Math.max(match.time,b.skills[0].next-1);
          emit('buff',b,b,'憋不住了',b.name+' 的笑声提前了',{effect:'belly'});
        }
      }
      var r=distance(a,b)||1,force=effect.push||18;
      b.vx+=(b.x-a.x)/r*force*4;b.vy+=(b.y-a.y)/r*force*4;
      b.stun=Math.max(b.stun,match.time+(effect.stun||0)*(b.boss ? .55 : 1));
      b.flash=match.time+.14;
      if(freeForAll && b.target!==a.i && !(b.focusUntil>match.time)){
        b.focus=a.i;b.focusUntil=match.time+1.4;
      }
      emit(crit?'crit':'hit',a,b,loss?(crit?'暴击 ':'')+'−'+loss:'格挡',null,{
        skill:skill||'',absorbed:absorb,broken:absorb>0&&!b.shield,stun:effect.stun?b.stun-match.time:0,
        push:force,damage:loss
      });
      // Optional one-shot reversal for guest fighters. All state belongs to this match.
      var comeback=b.spec.comeback;
      if(b.hp && comeback && !b.reversed && b.hp<=b.max*comeback.threshold){
        b.reversed=true;
        b.hp=Math.min(b.max,b.hp+comeback.heal);
        b.skills[0].next=match.time;
        emit('buff',b,b,comeback.line,b.name+'：'+comeback.line,{effect:'heal'});
      }
      if(b.hp && b.hp<=b.max/2 && b.spec.trait==='guard' && !b.guarded){
        b.guarded=true;b.shield+=85;
        emit('buff',b,b,'护盾 +85',b.name+' 触发护盾',{effect:'guard'});
      }
      if(!b.hp){a.kills++;emit('out',a,b,'出局',a.name+' 淘汰了 '+b.name);}
      return crit;
    }
    function basic(a,b,r){
      var trait=a.spec.trait,power=a.spec.power;
      a.attacks++;
      if(trait==='charge' && a.attacks%3===0)a.skills[0].next-=1;
      if(trait==='reflect' && a.shield)power*=1.35;
      if(trait==='focus' && r>120)power*=1.25;
      var crit=strike(a,b,power,{});
      if(trait==='drain' && crit && a.hp<a.max){
        var gain=Math.min(28,a.max-a.hp);
        a.hp+=gain;emit('buff',a,a,'+'+gain,null,{effect:'drain'});
      }
      a.next=match.time+a.spec.interval*(trait==='rapid' && a.hp<a.max/2 ? .75 : 1);
    }
    function cast(a,b,skill,key){
      a.casts++;emit('skill',a,b,skill.name,a.name+' 对 '+b.name+' 释放「'+skill.name+'」',{skill:key});
      skill.effects.forEach(function(e){
        switch(e.kind){
          case 'dash':{
            var r=distance(a,b)||1;
            a.x=b.x+45*(a.x-b.x)/r;a.y=b.y+45*(a.y-b.y)/r;bound(a);break;
          }
          case 'burst':
            all.forEach(function(c){if(c.team!==a.team&&distance(c,b)<=e.radius)strike(a,c,e.power,e,key);});break;
          case 'hit':strike(a,b,e.power,e,key);break;
          case 'shield':
            a.shield=Math.min(a.max/2,a.shield+e.power);emit('buff',a,a,'护盾 +'+e.power,null,{effect:'shield'});break;
          case 'heal':{
            var heal=Math.min(a.max-a.hp,e.power);a.hp+=heal;if(heal)emit('buff',a,a,'+'+heal,null,{effect:'heal'});break;
          }
          default:throw Error('未知效果 '+e.kind);
        }
      });
    }
    function move(a){
      if(!a.hp)return;
      var b=nearest(all,a);if(!b)return;
      // In a free-for-all, break away from a prolonged crossfire.
      if(freeForAll && a.focusUntil>match.time && all[a.focus].hp)b=all[a.focus];
      a.target=b.i;
      if(match.time>=a.stun){
        var r=distance(a,b)||1,dx=(b.x-a.x)/r,dy=(b.y-a.y)/r;
        if(match.time>=a.change){a.turn=rand()<.5?-1:1;a.change=match.time+.7+rand()*1.6;}
        var chase=Math.max(-.6,Math.min(1,(r-a.spec.range*.76)/32));
        var drift=a.turn*(r>a.spec.range ? .31 : .78);
        a.vx+=((dx*chase-dy*drift)*a.spec.speed-a.vx)*.15;
        a.vy+=((dy*chase+dx*drift)*a.spec.speed-a.vy)*.15;
        var ready=a.skills.find(function(s){return s.next<=match.time&&r<=s.spec.range;});
        if(ready){
          cast(a,b,ready.spec,a.spec.skills[a.skills.indexOf(ready)]);ready.next=match.time+ready.spec.cooldown;
          a.next=Math.max(match.time+.25,a.next);
        }else if(r<=a.spec.range&&a.next<=match.time){
          basic(a,b,r);
        }
      }else{a.vx*=.87;a.vy*=.87;}
      a.x+=a.vx*dt;a.y+=a.vy*dt;bound(a);
    }
    match.step=function(){
      if(match.result)return;
      match.time=++match.frame*dt;
      if(!match.rush && match.time>=rushAt){
        match.rush=true;
        match.log.push({at:match.time,text:'决胜时刻，所有伤害增加 50%'});
      }
      match.events=match.events.filter(function(e){return match.time-e.at<.9;});
      for(var i=0;i<all.length;i++)move(all[(match.frame+i)%all.length]);
      all.forEach(function(a,i){
        if(!a.hp)return;
        all.slice(i+1).forEach(function(b){
          if(!b.hp)return;
          var r=distance(a,b);if(r>=51)return;
          var dx=r?(a.x-b.x)/r:1,dy=r?(a.y-b.y)/r:0,space=(51-r)/2;
          a.x+=dx*space;a.y+=dy*space;b.x-=dx*space;b.y-=dy*space;bound(a);bound(b);
        });
      });
      var teams=new Set(all.filter(function(a){return a.hp>0;}).map(function(a){return a.team;}));
      if(teams.size<=1||match.time>=cfg.limit){
        var winner=teams.size===1?Array.from(teams)[0]:0;
        match.result={team:winner,title:winner?all.filter(function(a){return a.team===winner;}).map(function(a){return a.name;}).join('、')+' 获胜':'平局'};
        match.log.push({at:match.time,text:match.result.title});
      }
    };
    return match;
  }
  root.BrawlEngine={create:create,nearest:nearest,dt:dt,rushAt:rushAt};
})(typeof window==='undefined'?module.exports:window);
