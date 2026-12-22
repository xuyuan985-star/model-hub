(function(w,d){
  'use strict';
  function createArena(online){
  var snap=null;
  var root,canvas,c,cfg,match,frame,prev,carry,mode=0,speed=1,paused=false,loop=false,nextAt=0;
  var lineup=null,series=null,draft,draftMode,slot,preview,replay=false;
  var rolls=0;
  var lastHit=0,lastBeat=-1;
  function sound(kind){if(root&&w.GameSound)w.GameSound.sfx(kind);}
  function strikes(){
    var now=performance.now(),cue='';
    match.events.forEach(function(e){
      if(e.at<=lastBeat)return;
      if(e.kind==='out'||e.kind==='crit')cue='knockout';
      else if(!cue&&e.kind==='hit')cue='clash';
    });
    lastBeat=match.time;
    if(!cue||now-lastHit<(cue==='knockout'?95:165))return;
    sound(cue);lastHit=now;
  }
  var side;
  var Engine=w.BrawlEngine,images={},colors=['#44e7cd','#ff9882','#e0afff','#ffda72'],esc=w.Core.esc;
  function $(s){return root.querySelector(s);}
  function time(t){return String(Math.floor(t/60)).padStart(2,'0')+':'+String(Math.floor(t%60)).padStart(2,'0');}
  function color(a){return colors[a.team-1];}
  function portrait(a){
    var key=a.spec.model,asset=w.PX_MODELS[key];
    if(!images[key]){
      var img=images[key]=new Image();
      img.onload=function(){if(match)paint();};
      img.src=key==='naiwa'?'assets/naiwa/hop.png':w.Game.pxUrl(asset[1]);
    }
    return images[key];
  }
  function line(x,y,u,v,ink,width){
    c.strokeStyle=ink;c.lineWidth=width;c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.stroke();
  }
  function ring(x,y,r,ink,weight){
    c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.strokeStyle=ink;c.lineWidth=weight;c.stroke();
  }
  function label(t,x,y,ink,size){
    c.font='bold '+size+'px sans-serif';c.textAlign='center';c.lineWidth=3;c.lineJoin='round';
    c.strokeStyle='#0a192e';c.strokeText(t,x,y);c.fillStyle=ink;c.fillText(t,x,y);
  }
  function stage(){
    var bg=d.createElement('canvas');bg.width=bg.height=720;c=bg.getContext('2d');c.scale(2,2);
    // Pixel stands and a beveled octagonal fighting floor, cached once per visit.
    var g=c.createLinearGradient(0,0,0,360);
    g.addColorStop(0,'#352362');g.addColorStop(.5,'#131833');g.addColorStop(1,'#502954');
    c.fillStyle=g;c.fillRect(0,0,360,360);
    for(var x=0;x<360;x+=8)for(var y=0;y<360;y+=8){
      var n=(x*13+y*7+x*y)%37;
      c.fillStyle=n<9?'#0d0d28':n<28?'#211c49':n<33?'#905093':'#fcb87c';
      c.fillRect(x,y,6,4);
    }
    function octagon(r,fill,stroke,width){
      c.beginPath();
      for(var i=0;i<8;i++){
        var a=(i+.5)*Math.PI/4;
        c.lineTo(180+Math.cos(a)*r,180+Math.sin(a)*r);
      }
      c.closePath();c.fillStyle=fill;c.fill();c.lineWidth=width;c.strokeStyle=stroke;c.stroke();
    }
    octagon(191,'#342b61','#101532',5);
    octagon(185,'#201d40','#a889eb',2);
    var mat=c.createRadialGradient(180,160,15,180,180,208);
    mat.addColorStop(0,'#404277');mat.addColorStop(1,'#1f2247');
    octagon(178,mat,'#6568b1',2);
    c.save();c.clip();
    for(var j=-360;j<360;j+=24){
      line(j,0,j+360,360,'#ada6fc14',1);
      line(360-j,0,-j,360,'#ada6fc14',1);
    }
    c.restore();
    ring(180,180,119,'#aea4f536',2);
    c.setLineDash([3,7]);ring(180,180,112,'#aea4f555',2);c.setLineDash([]);
    octagon(62,'#393669','#b4abe23d',3);
    octagon(55,'#302f60','#aca9dd48',1);
    for(var k=0;k<4;k++){
      var ink=k%2?'#ff947d':'#71fbe3';
      for(var l=0;l<5;l++)line(144+l*16,6,155+l*16,6,ink,3);
      line(180,143,193,180,'#afa5ff66',4);line(180,143,167,180,'#afa5ff66',4);
      c.translate(360,0);c.rotate(Math.PI/2);
    }
    return bg;
  }
  var background,wasPaused=false;
  var motion=w.matchMedia('(prefers-reduced-motion: reduce)');
  // 仅从比赛时钟取进度，暂停、倍速、回放都沿用同一条轨迹。
  function drawHit(e,time,ink){
    var u=time/.21,crit=e.kind==='crit',tx=e.to[0],ty=e.to[1];
    var dx=tx-e.from[0],dy=ty-e.from[1],dist=Math.hypot(dx,dy);
    c.save();c.translate(tx,ty);c.rotate(Math.atan2(dy,dx));
    c.globalAlpha=1-u;
    var trail=c.createLinearGradient(-dist,0,0,0);
    trail.addColorStop(0,ink+'00');trail.addColorStop(.76,ink);trail.addColorStop(1,'#fff');
    c.fillStyle=trail;c.beginPath();c.moveTo(-dist*(1-u),0);
    c.lineTo(-8,-(crit?5:2));c.lineTo(6,0);c.lineTo(-8,crit?5:2);c.fill();
    c.globalCompositeOperation='lighter';
    for(var j=0;j<6;j++){
      c.rotate(Math.PI/3);
      var r=8+u*(crit?39:26);
      line(r*.65,0,r,0,j%2?'#fff':ink,crit?2.6:1.5);
    }
    c.restore();
  }
  function drawExit(e,time,ink){
    if(time>.42)return;
    var t=time/.42;
    c.save();c.translate(e.to[0],e.to[1]);
    c.globalAlpha=1-t;
    for(var i=0;i<16;i++){
      var x=(i%4-1.5)*8,y=(Math.floor(i/4)-1.5)*9;
      c.fillStyle=i%3?ink:'#fff';
      c.fillRect(x*(1+t)+Math.sin(i*2)*t*12,y-t*(20+i*2),5*(1-t),5*(1-t));
    }
    c.restore();
  }
  var actions=w.BrawlMotion;
  function paint(){
    var now=match.time;
    c.drawImage(background,0,0,360,360);
    if(match.rush){
      c.strokeStyle='#ff926d';c.lineWidth=6;c.strokeRect(0,0,360,360);
      label('决胜 · 伤害 +50%',180,22,'#ffda87',12);
    }
    match.events.forEach(function(e){
      var u=now-e.at,ink=color(match.all[e.actor]);
      if(motion.matches)return;
      if(e.kind==='skill'&&u<.72)actions.cast(c,e,u);
      else if(!e.skill&&(e.kind==='hit'||e.kind==='crit')&&u<.21)drawHit(e,u,ink);
      else if(e.kind==='out')drawExit(e,u,color(match.all[e.target]));
      c.globalAlpha=1;
    });
    match.all.slice().sort(function(a,b){return a.y-b.y;}).forEach(function(a){
      if(!a.hp)return;
      var img=portrait(a),x=a.x,y=a.y,r=a.boss?34:27,ink=color(a);
      c.fillStyle='#07142b96';c.beginPath();c.ellipse(x,y+18,22,6,0,0,7);c.fill();
      var skill=a.skills[0],until=skill.next-now;
      ring(x,y-1,r-3,ink+'60',1.5);
      c.beginPath();c.arc(x,y-1,r-3,-Math.PI/2,Math.PI*(1.5-2*Math.max(0,until/skill.spec.cooldown)));
      c.strokeStyle=until<.5?'#ffdd7b':ink;c.lineWidth=2;c.stroke();
      if(until>0 && until<.5 && a.target!=null){
        var target=match.all[a.target];
        c.setLineDash([4,4]);line(x,y,target.x,target.y,ink+'aa',1);c.setLineDash([]);
      }
      if(a.shield)ring(x,y-1,r+3,'#9ae8ff',2);
      if(a.boss)label('擂主',x,Math.max(14,y-39),'#ffca70',11);
      if(img.complete&&img.naturalWidth){
        if(motion.matches)c.drawImage(img,x-r,y+19-2*r,2*r,2*r);
        else actions.fighter(c,match,a,img,side);
      }else label(a.name,x,y,ink,11);
      if(a.flash>now)ring(x,y,r,'#fff',1.6);
      if(motion.matches&&a.stun>now)label('✦',x,y-15,'#ffd779',15);
      if(!motion.matches)actions.status(c,a,now);
      c.fillStyle='#08142a';c.fillRect(x-23,y+20,46,6);c.fillStyle=ink;c.fillRect(x-22,y+21,44*a.hp/a.max,4);
    });
    // 同帧触发护盾、伤害、技能名时，先保留技能名，再寻找不重叠的飘字位置。
    var occupied=[];
    if(!motion.matches)match.events.forEach(function(e){
      if(e.kind==='hit'||e.kind==='crit'||e.kind==='buff')actions.response(c,match,e,now-e.at);
    });
    match.events.slice().reverse().sort(function(a,b){return Number(b.kind==='skill')-Number(a.kind==='skill');}).forEach(function(e){
      var u=now-e.at,skill=e.kind==='skill',pos=skill?e.from:e.to;
      var half=Math.min(51,6+e.label.length*5.5),x=Math.max(half,Math.min(360-half,pos[0]+(skill?-7:6)));
      var y=Math.max(15,pos[1]-(skill?38:28)-(motion.matches?0:u*27));
      var base=y,offset=0;
      while(offset<8&&occupied.some(function(box){return Math.abs(box.x-x)<box.w+half&&Math.abs(box.y-y)<15;})){
        offset++;
        y=base-16*offset;
        if(y<15)y=base+16*(offset-Math.floor((base-15)/16));
      }
      occupied.push({x:x,y:y,w:half});
      c.globalAlpha=Math.min(1,(.9-u)*2.5);
      label(e.label,x,y,skill?color(match.all[e.actor]):e.kind==='buff'?'#91ffc7':e.kind==='crit'?'#ffe683':'white',skill?14:12);
      c.globalAlpha=1;
    });
    if($('.bf-time').textContent!==time(now))$('.bf-time').textContent=time(now);
    match.all.forEach(function(a,i){
      var item=$('.bf-roster').children[i];
      item.classList.toggle('out',!a.hp);
      var hp=item.querySelector('small'),health=a.hp?Math.ceil(a.hp)+' / '+a.max:'已出局';
      if(hp.textContent!==health)hp.textContent=health;
      var cd=Math.ceil(a.skills[0].next-now);
      var status=a.stun>now?'眩晕':a.shield?'盾 '+a.shield:cd>0?cd+'s':'就绪';
      var info=a.hp?a.skills[0].spec.name+' '+status:'淘汰 '+a.kills;
      var em=item.querySelector('em');
      if(em.textContent!==info)em.textContent=info;
      if(item._hp!==a.hp){
        item._hp=a.hp;
        item.querySelector('i').style.transform='scaleX('+Math.min(1,a.hp/a.max)+')';
      }
    });
    var last=match.log[match.log.length-1];
    var feed=last?time(last.at)+'  '+last.text:'光圈蓄满释放技能，虚线指向目标';
    var ticker=$('.bf-feed');
    if(ticker.textContent!==feed){
      ticker.textContent=feed;
      if(!motion.matches && ticker.animate)ticker.animate([{opacity:.5,transform:'translateY(4px)'},{opacity:1,transform:'none'}],{duration:170});
    }
  }
  function score(){
    if(!series)return '';
    return series.points.map(function(v,i){return '<b style="color:'+colors[i]+'">'+(i+1)+' 队 '+v+'</b>';}).join('　');
  }
  function start(seed){
    if(!canvas){
      canvas=d.createElement('canvas');
      canvas.width=canvas.height=720;
      canvas.setAttribute('aria-label','自动战斗擂台');
      $('.bf-stage').prepend(canvas);
      background=stage();c=canvas.getContext('2d');c.scale(2,2);
    }
    replay=seed!=null;
    lastHit=0;lastBeat=-1;sound('confirm');
    nextAt=0;paused=false;carry=0;prev=0;
    match=Engine.create(cfg,mode,seed==null?Math.floor(Math.random()*4294967295):seed,lineup);
    $('.bf-note').innerHTML=(replay?'回放 · ':'')+(series?'第 '+series.round+' / 3 局　'+score():
      esc(cfg.modes[mode].name)+' · '+Engine.rushAt+' 秒后伤害 +50%');
    $('.bf-roster').innerHTML=match.all.map(function(a){
      return '<section style="--team:'+color(a)+'"><img src="'+portrait(a).src+'" alt=""><b>'+(a.boss?'♛ ':'')+esc(a.name)+'</b><small></small><em></em><i></i></section>';
    }).join('');
    $('.bf-result').hidden=true;$('.bf-result').innerHTML='';$('.bf-pause').textContent='暂停';$('.bf-pause').disabled=false;
    $('.bf-format').textContent=cfg.modes[mode].name+(series?' · 三局积分赛':' · 单局');
    paint();schedule();
  }
  function advance(auto){
    if(series && series.round<3){
      series.round++;
      start();
    }else if(auto){
      if(series)series=newSeries();
      start();
    }else{
      match=series=null;
      choose();
    }
  }
  function finish(){
    sound(match.result.team?'winner':'loss');
    $('.bf-pause').disabled=true;
    var box=$('.bf-result');box.hidden=false;box.scrollTop=0;
    if(!cfg.exhibition && !replay && w.Game && w.Game.recordBrawl){
      var boss=cfg.modes[mode].boss;
      w.Game.recordBrawl(mode, match.all.map(function(a){return a.pick;}),
        !!series && series.round===3, boss!=null && !!match.result.team && match.result.team!==match.all[boss].team);
    }
    var heading=match.result.title,summary='',next='赛前选人';
    if(series){
      if(!replay && match.result.team)series.points[match.result.team-1]++;
      summary='<p>'+score()+'</p>';
      next='下一局';
      if(series.round===3){
        var best=Math.max.apply(null,series.points);
        var winners=series.points.map(function(v,i){return v===best?i+1:0;}).filter(Boolean);
        summary='<small>本局 '+esc(heading)+'</small>'+summary;
        heading=winners.length===1?'第 '+winners[0]+' 队夺冠':'积分并列第一';
        next='赛前选人';
      }
    }
    box.innerHTML='<small>'+(replay?'回放':'终局')+' · '+time(match.time)+'</small><h3>'+esc(heading)+'</h3>'+summary+
      match.all.slice().sort(function(a,b){return b.damage-a.damage;}).map(function(a){
        return '<div><b style="color:'+color(a)+'">'+esc(a.name)+'</b><span>伤害 '+a.damage+'　淘汰 '+a.kills+'　技能 '+a.casts+'</span></div>';
      }).join('')+'<button data-bf="prizes">游戏奖励</button><button data-bf="replay">原局回放</button><button data-bf="advance">'+next+'</button>';
    if(loop)nextAt=performance.now()+4500;
  }
  function schedule(){cancelAnimationFrame(frame);if(root&&match&&!paused&&!d.hidden&&(!match.result||nextAt))frame=requestAnimationFrame(tick);}
  function tick(now){
    if(!match||paused||d.hidden)return;
    if(online){stepRoom();schedule();return;}
    if(match.result){if(nextAt&&now>=nextAt){advance(true);return;}schedule();return;}
    if(prev)carry+=Math.min(.18,(now-prev)/1000)*speed;prev=now;
    if(carry>=Engine.dt){
      while(carry>=Engine.dt&&!match.result){match.step();carry-=Engine.dt;}
      paint();if(match.result)finish();else strikes();
    }
    schedule();
  }
  function pause(value){
    paused=value;prev=0;$('.bf-pause').textContent=paused?'继续':'暂停';schedule();
  }
  function newSeries(){
    return {points:Array(Math.max.apply(null,cfg.modes[mode].teams)).fill(0),round:1};
  }
  function role(i){
    var format=cfg.modes[draftMode];
    if(i===format.boss)return '擂主';
    if(format.boss!=null)return '挑战者 '+(i+1);
    if(format.teams.length===2)return i?'红方':'青方';
    if(format.teams.length===3)return (i+1)+' 号位';
    return (format.teams[i]===1?'青队':'红队')+' '+(i%2+1);
  }
  function skillInfo(spec){
    var skill=cfg.skills[spec.skills[0]];
    var effects=skill.effects.map(function(f){
      if(f.kind==='dash')return '突进';
      if(f.kind==='heal')return '回复 '+f.power;
      if(f.kind==='shield')return '护盾 '+f.power;
      return (f.kind==='burst'?'范围伤害 ':'伤害 ')+f.power+(f.stun?' · 眩晕 '+f.stun+' 秒':'');
    }).join(' · ');
    return '<b>'+esc(spec.name)+'</b>　生命 '+spec.hp+'　攻击 '+spec.power+'　射程 '+spec.range+
      '<br><strong>'+esc(skill.name)+' · '+skill.cooldown+' 秒</strong>　'+effects+'<br>'+esc(spec.perk);
  }
  function choose(shuffle){
    // 草稿与比赛独立，切换模式后取消仍可回到之前的对局。
    if(match){
      wasPaused=paused;
      if(!match.result)pause(true);
      nextAt=0;
    }
    schedule();
    draftMode=mode;
    rolls=0;
    draft=lineup?lineup.slice():Array(cfg.modes[mode].teams.length).fill(null);
    slot=0;preview=draft[0];
    $('.bf-wrap').hidden=true;
    $('.bf-draft').hidden=false;
    root.scrollTop=0;
    $('.bf-draft header button').setAttribute('aria-label',match?'返回原局':'返回游戏');
    $('.bf-draft header b').textContent=match?'调整阵容':'电子斗蛐蛐';
    $('.bf-submit small').textContent=match&&!match.result?'重新开赛将结束当前对局':'积分赛固定阵容打三局，每胜一局得一分';
    if(shuffle)randomize();
    else renderDraft();
  }
  function addNaiwa(){
    var id=cfg.fighters.length;
    cfg.fighters.push(cfg.naiwa);
    if(!side){side=new Image();side.src='assets/naiwa/side.png';}
    $('.bf-draft').classList.add('nw-unlocked');
    $('.bf-options').insertAdjacentHTML('beforeend','<button class="bf-pick nw-fighter" data-pick="'+id+
      '" aria-label="奶蛙 · 捧腹大笑"><i></i><img alt="" src="'+portrait({spec:cfg.naiwa}).src+
      '"><b>奶蛙　·　捧腹大笑</b><small>隐藏</small></button>');
    return id;
  }
  function randomize(){
    var fill=draft.includes(null),previous=draft;
    var bag=cfg.fighters.map(function(_,i){return i;}).filter(function(id){
      return !fill || !draft.includes(id);
    });
    draft=draft.map(function(id){
      return fill && id!=null?id:bag.splice(Math.floor(Math.random()*bag.length),1)[0];
    });
    if(!fill && draft.every(function(id,i){return id===previous[i];}))draft.push(draft.shift());
    if(!cfg.exhibition && rolls===3 && w.GamePacks.naiwa && cfg.naiwa && !cfg.fighters.includes(cfg.naiwa)){
      if(w.Game.discoverBrawlNaiwa())draft[0]=addNaiwa();
      else w.Native.toast('未能保存隐藏选手，重新随机组队可再试');
      rolls=0;
    }
    slot=0;preview=draft[0];renderDraft();
  }
  function selectFighter(id){
    var other=draft.indexOf(id);
    preview=id;
    if(other===slot){
      draft[slot]=null;
    }else if(other!==-1 && draft[slot]==null){
      slot=other;
    }else{
      if(other!==-1)draft[other]=draft[slot];
      draft[slot]=id;
      var empty=draft.indexOf(null);
      if(empty!==-1)slot=empty;
    }
    renderDraft();
  }
  function renderDraft(){
    var format=cfg.modes[draftMode],count=draft.filter(function(id){return id!=null;}).length;
    var full=count===draft.length;
    $('.bf-modes').querySelectorAll('button').forEach(function(b,i){b.setAttribute('aria-pressed',i===draftMode);});
    $('[data-bf=random]').textContent=full?'随机换组':count?'随机补齐':'随机组队';
    $('[data-bf=clear]').disabled=!count;
    $('.bf-count').textContent=count+' / '+draft.length;
    var scene=$('.bf-select');
    scene.dataset.mode=draftMode;
    scene.classList.toggle('ready',full);
    scene.style.setProperty('--cursor',colors[format.teams[slot]-1]);
    var slots=$('.bf-slots'),origins={},moves=[];
    var animate=!motion.matches && slots.animate;
    if(animate){
      slots.querySelectorAll('img[data-id]').forEach(function(img){
        origins[img.dataset.id]=img.getBoundingClientRect();
      });
    }
    if(slots.children.length!==draft.length){
      slots.innerHTML=draft.map(function(_,i){
        return '<button data-slot="'+i+'"><small></small><span></span><b></b></button>';
      }).join('');
    }
    draft.forEach(function(id,i){
      var btn=slots.children[i],spec=cfg.fighters[id];
      btn.style.setProperty('--team',colors[format.teams[i]-1]);
      btn.setAttribute('aria-pressed',slot===i);
      btn.querySelector('small').textContent=role(i);
      var spot=btn.querySelector('span'),current=spot.firstElementChild;
      btn.classList.toggle('empty',!spec);
      btn.classList.toggle('rival',i>0 && format.teams[i]!==format.teams[i-1]);
      if(!spec){
        spot.innerHTML='<img alt="" src="'+portrait({spec:cfg.fighters[[0,5,2,1][i]]}).src+'"><em>?</em>';
      }else if(!current || current.dataset.id!==String(id)){
        spot.innerHTML='<img alt="" data-id="'+id+'" src="'+portrait({spec:spec}).src+'">';
        if(animate)moves.push(spot.firstElementChild);
      }
      btn.querySelector('b').textContent=spec?spec.name:slot===i?'选人中':'待选';
    });
    $('.bf-options').querySelectorAll('[data-pick]').forEach(function(btn,id){
      var index=draft.indexOf(id);
      btn.setAttribute('aria-pressed',index!==-1);
      btn.classList.toggle('focused',preview===id);
      btn.style.setProperty('--team',index===-1?'#bda8ff':colors[format.teams[index]-1]);
      btn.querySelector('i').textContent=index===-1?'':(index===format.boss?'擂主':(index+1)+'P');
    });
    $('.bf-turn').textContent=full?'阵容就绪 · 点席位换人':'请选择'+role(slot);
    $('.bf-select strong').textContent=full?'READY !':'PLAYER SELECT';
    $('.bf-detail').classList.toggle('intro',preview==null);
    $('.bf-detail').innerHTML=preview!=null?skillInfo(cfg.fighters[preview]):
      ['三人各自为战，最后留在擂台的选手获胜。射程不足 100 的选手受到射程外伤害降低 20%。',
       '青红双方一对一交锋，击败对手即可获胜。',
       '青红两队各选两人，队友会自动配合。击败对方全队即可获胜。',
       '三位挑战者合力挑战一位擂主。擂主拥有更高的生命、伤害和眩晕抗性。'][draftMode];
    var ready=full && $('[data-bf=single]').disabled;
    $('[data-bf=single]').disabled=$('[data-bf=series]').disabled=!full;
    if(!animate)return;
    // 对调时从原来的席位出发。新选中的角色从下方角色栏升到目标位。
    moves.forEach(function(img,i){
      var id=img.dataset.id,from=origins[id] || $('[data-pick="'+id+'"] img').getBoundingClientRect();
      var to=img.getBoundingClientRect();
      var dx=from.left+from.width/2-to.left-to.width/2;
      var dy=from.top+from.height/2-to.top-to.height/2;
      if(!to.height || Math.hypot(dx,dy)<2)return;
      img.animate([
        {opacity:.45,transform:'translate('+dx+'px,'+dy+'px) scale(1.15)'},
        {opacity:1,transform:'translate('+(dx*.32)+'px,'+(dy*.28-16)+'px) scale(1.1)',offset:.55},
        {opacity:1,transform:'none'}
      ],{duration:315,delay:i*28,easing:'cubic-bezier(.18,.68,.2,1)',fill:'backwards'});
    });
    if(ready)$('.bf-submit').animate([{transform:'translateY(4px)'},{transform:'translateY(-3px)'},{transform:'none'}],
      {duration:300,easing:'ease-out'});
  }
  function commit(seriesPlay){
    mode=draftMode;lineup=draft.slice();
    series=seriesPlay?newSeries():null;
    $('.bf-draft').hidden=true;
    $('.bf-wrap').hidden=false;
    root.scrollTop=0;
    start();
  }
  function overlay(){
    wasPaused=paused;if(!match.result)pause(true);
    nextAt=0;schedule();
    $('.bf-wrap').inert=true;
    $('.bf-report').hidden=false;
    $('.bf-report').innerHTML='';
    $('.bf-report').scrollTop=0;
  }
  function report(){
    overlay();
    var el=$('.bf-report');
    el.innerHTML='<button data-bf="dismiss">‹ 返回擂台</button><h3>本局战报</h3><small>场次 '+match.seed+' · '+esc(cfg.modes[mode].name)+'</small>'+
      match.all.map(function(a){return '<p><b style="color:'+color(a)+'">'+esc(a.spec.model)+'</b><br>'+
        esc(a.skills.map(function(s){return s.spec.name;}).join('、'))+'　伤害 '+a.damage+'　淘汰 '+a.kills+'</p>';}).join('')+
      '<hr>'+match.log.map(function(e){return '<p>'+time(e.at)+'　'+esc(e.text)+'</p>';}).join('');

  }
  function dismiss(){
    $('.bf-draft').hidden=true;
    $('.bf-report').hidden=true;
    $('.bf-wrap').hidden=false;$('.bf-wrap').inert=false;
    root.scrollTop=0;
    w.PageMotion.enter($('.bf-wrap'),-1,true);
    if(match.result&&loop){nextAt=performance.now()+4500;schedule();}
    else if(!match.result)pause(wasPaused);
  }
  function close(){
    if(!root)return;
    if(w.GameSound)w.GameSound.hush();
    d.removeEventListener('visibilitychange',visibility);
    cancelAnimationFrame(frame);root.remove();root=canvas=c=match=series=lineup=background=draft=null;
    loop=false;nextAt=0;
  }
  function back(){
    if(!root)return false;
    if(match&&(!$('.bf-report').hidden||!$('.bf-draft').hidden))dismiss();
    else {close();w.PageMotion.enter(d.getElementById('page'),-1);}
    return true;
  }
  function click(e){
    var b=e.target.closest('button');if(!b)return;
    if(b.disabled)return;
    if(online)return roomInput(b);
    if(b.dataset.bf==='friends')return w.GameRoomPilotView.open('brawl');
    if(b.dataset.bf!=='back'&&!/^(single|series|replay)$/.test(b.dataset.bf||''))
      sound(/^(clear|dismiss|pause)$/.test(b.dataset.bf)?'cancel':b.hasAttribute('data-pick')?'cell':'nav');
    rolls=b.dataset.bf==='random'?rolls+1:0;
    if(b.hasAttribute('data-mode')){
      draftMode=Number(b.dataset.mode);
      draft=cfg.modes[draftMode].teams.map(function(_,i){return draft[i]==null?null:draft[i];});
      slot=Math.max(0,draft.indexOf(null));preview=draft[slot];renderDraft();return;
    }
    if(b.hasAttribute('data-slot')){
      slot=Number(b.dataset.slot);preview=draft[slot];renderDraft();return;
    }
    if(b.hasAttribute('data-pick')){selectFighter(Number(b.dataset.pick));return;}
    switch(b.dataset.bf){
      case 'prizes':
        nextAt=0;schedule();
        w.RewardCenter.openGame('brawl',function(){
          if(loop&&match&&match.result){nextAt=performance.now()+4500;schedule();}
        });break;
      case 'rewards':w.RewardCenter.openGame('brawl');break;
      case 'back':back();break;
      case 'pause':pause(!paused);break;
      case 'speed':speed=speed===4?1:speed*2;b.textContent=speed+'×';break;
      case 'loop':loop=!loop;b.setAttribute('aria-pressed',loop);b.textContent=loop?'连赛中':'自动连赛';
        if(match.result){nextAt=loop?performance.now()+4500:0;schedule();}break;
      case 'draft':choose();break;
      case 'random':randomize();break;
      case 'clear':draft.fill(null);slot=0;preview=null;renderDraft();break;
      case 'single':case 'series':commit(b.dataset.bf==='series');break;
      case 'advance':advance();break;
      case 'next':choose(true);break;
      case 'replay':start(match.seed);break;
      case 'log':report();break;
      case 'dismiss':dismiss();break;
    }
  }
  function open(){
    if(root)return;
    cfg=w.Core.store.asset('web/seed/brawl.json');
    // Optional local exhibition roster. Keep shared fighter ids and normal records intact.
    if(!online && cfg && cfg.exhibition){
      var demo=cfg.exhibition;
      cfg=Object.assign({},cfg,{skills:Object.assign({},cfg.skills,demo.skills),
        fighters:cfg.fighters.map(function(f,i){return demo.replacements[i]||f;})});
    }
    if(!cfg||!Engine||!actions||!cfg.fighters.every(function(f){return !!w.PX_MODELS[f.model];})){
      if(w.GameSound)w.GameSound.sfx('mistake');
      w.Native.toast('暂时无法载入参赛角色');return;
    }
    // Draft-only unlocks must never mutate the shared six-fighter seed.
    cfg=Object.assign({},cfg,{fighters:cfg.fighters.slice()});
    root=d.createElement('section');root.id='bfArena';root.setAttribute('aria-label','电子斗蛐蛐');
    sound('enter');
    root.innerHTML='<section class="bf-draft" aria-label="赛前选人">'+
      '<header><button data-bf="back">‹</button><b></b><button data-bf="rewards">奖励</button><button data-bf="random"></button></header>'+
      '<nav class="bf-modes" aria-label="比赛模式">'+cfg.modes.map(function(m,i){return '<button data-mode="'+i+'">'+esc(m.name)+'</button>';}).join('')+'</nav>'+
      '<div class="bf-select"><strong aria-hidden="true"></strong><div class="bf-slots"></div>'+
      '<div class="bf-line"><b class="bf-count"></b><div class="bf-turn" aria-live="polite"></div><button data-bf="clear">清空</button></div></div>'+
      '<div class="bf-options">'+cfg.fighters.map(function(spec,id){
        var skill=cfg.skills[spec.skills[0]];
        return '<button class="bf-pick" data-pick="'+id+'" aria-label="'+esc(spec.name+' · '+skill.name+' '+skill.cooldown+' 秒')+'"><i></i><img alt="" src="'+portrait({spec:spec}).src+'">'+
          '<b>'+esc(spec.name)+'</b><small>0'+(id+1)+'</small></button>';
      }).join('')+'</div><div class="bf-detail" aria-live="polite"></div>'+
      '<div class="bf-submit"><button data-bf="single">单局开赛</button><button data-bf="series">三局积分赛</button>'+
      '<button data-bf="friends" aria-haspopup="dialog">好友排位</button>'+
      '<small>积分赛固定阵容打三局，每胜一局得一分</small></div></section>'+
      '<div class="bf-wrap" hidden><header><button data-bf="back" aria-label="退出擂台">‹</button><b>电子斗蛐蛐</b><span class="bf-time"></span><button data-bf="draft">选人</button><button data-bf="log">战报</button></header>'+
      '<div class="bf-format"></div>'+
      '<div class="bf-roster"></div><div class="bf-stage"><div class="bf-result" hidden></div></div>'+
      '<div class="bf-feed"></div><footer><button class="bf-pause" data-bf="pause">暂停</button><button data-bf="speed">'+speed+'×</button><button data-bf="loop" aria-pressed="'+loop+'">'+(loop?'连赛中':'自动连赛')+'</button><button data-bf="next">换一组</button></footer>'+
      '<div class="bf-note"></div></div><div class="bf-report" hidden></div>';
    d.body.appendChild(root);root.onclick=click;
    d.addEventListener('visibilitychange',visibility);
    if(online){mode=1;choose();return;}
    if(w.GamePacks.naiwa && cfg.naiwa && w.Game.brawlStats().naiwa===true)addNaiwa();
    choose();
  }
  function roomInput(b){
    if(b.dataset.bf==='back'){online.menu();return;}
    if(!snap||snap.phase!=='playing'||snap.locked)return;
    if(b.hasAttribute('data-pick')){
      sound('cell');
      draft[slot]=preview=Number(b.dataset.pick);renderDraft();roomDraft();
    }else if(b.dataset.bf==='single'&&draft[slot]!=null&&snap.match.turn===slot){
      online.send(snap.match.actions.find(function(a){return a.pick===draft[slot];}));
    }
  }
  function roomDraft(){
    var mine=snap.seat,locked=snap.locked,turn=snap.match.turn===mine;
    var select=$('[data-bf=single]');
    select.disabled=locked||!turn||draft[mine]==null;
    select.textContent=locked?'已锁定 · 等待对手':turn?'锁定出战':'等待对手锁定';
    $('.bf-submit small').textContent='双方锁定后揭晓阵容，自动开战';
    $('.bf-select strong').textContent=locked?'READY !':'RANKED  1 VS 1';
    $('.bf-count').textContent=role(mine);
    $('.bf-turn').textContent=locked?'阵容已锁定':draft[mine]==null?'点选下方角色':cfg.fighters[draft[mine]].name+' · '+(turn?'请锁定':'可换人');
    $('.bf-slots').children[mine].querySelector('small').textContent='我方';
    $('.bf-slots').children[1-mine].querySelector('small').textContent='@'+snap.peer;
    $('.bf-slots').children[1-mine].querySelector('b').textContent=mine&&turn?'已锁定':'选人中';
    $('.bf-options').querySelectorAll('button').forEach(function(b){b.disabled=locked;});
  }
  function roomClock(){
    if(!snap||snap.phase!=='fighting')return;
    var n=Math.ceil(snap.match.starts-online.now()),counter=$('.rm-starts');
    if(n>0){counter.textContent=n;counter.hidden=false;}
    else counter.hidden=true;
  }
  function stepRoom(){
    var m=snap.match,at=snap.result?m.frames:
      Math.min(m.frames,Math.floor((online.now()-m.starts)/Engine.dt));
    if(at<=match.frame)return;
    while(match.frame<at&&!match.result)match.step();
    paint();strikes();
    if(match.result&&!snap.result)$('.bf-note').textContent='正在确认排位分…';
  }
  function renderRoom(s){
    snap=s;
    var m=s.match;
    if(s.phase==='playing'){
      draftMode=mode=1;slot=s.seat;
      if(draft.length!==2)draft=[null,null];
      if(m.lockedPick!=null)draft[slot]=preview=m.lockedPick;
      $('.bf-draft header b').textContent='排位赛 · '+s.room;
      renderDraft();roomDraft();return;
    }
    $('.bf-draft').hidden=true;$('.bf-wrap').hidden=false;root.scrollTop=0;
    $('.bf-wrap header b').textContent='排位赛 · '+s.room;
    if(m.picks&&!match){
      mode=1;lineup=m.picks;start(m.seed);
      $('.bf-note').textContent=role(s.seat)+' · 我方　　'+role(1-s.seat)+' · @'+s.peer;
      $('.bf-format').textContent='真人排位　1 VS 1';
      $('.bf-roster').children[s.seat].classList.add('rm-me');
    }
    if(match)stepRoom();
    if(!s.result)return;
    cancelAnimationFrame(frame);
    $('.rm-starts').hidden=true;
    $('.bf-note').textContent='本场已计入排位战绩';
    var box=$('.bf-result'),result=online.score(s);
    sound(m.winner===s.seat?'winner':'loss');
    box.hidden=false;
    box.innerHTML='<small>'+result.reason+' · @'+esc(s.peer)+'</small><h3>'+result.title+'</h3>'+
      (match?match.all.map(function(a){
        return '<div><b style="color:'+color(a)+'">'+esc(a.name)+'</b><span>伤害 '+a.damage+'　技能 '+a.casts+'</span></div>';
      }).join(''):'')+'<strong>'+result.points+'</strong><button data-rm="exit">返回排位大厅</button>';
    if(!match)box.classList.add('rm-early');
  }
  function ranked(){
    open();
    if(!root)throw Error('unavailable');
    root.querySelectorAll('header').forEach(function(bar){
      bar.insertAdjacentHTML('beforeend','<button data-rm="menu" class="rm-clock" aria-label="排位菜单">排位</button>');
    });
    $('.bf-stage').insertAdjacentHTML('beforeend','<b class="rm-starts" hidden></b>');
    return {root:root,render:renderRoom,close:close,tick:roomClock};
  }
  function visibility(){if(root&&root.isConnected){prev=0;schedule();}}
  return {open:open,close:close,back:back,ranked:ranked,suspend:function(){
    if(!root)return function(){};
    var el=root;
    cancelAnimationFrame(frame);el.remove();
    return function(){if(el===root){d.body.appendChild(el);visibility();}};
  }};
  }
  // A ranked fight has a separate clock and roster. A paused solo draft
  // underneath the lobby is restored unchanged on exit.
  var solo=createArena(null);
  w.Brawl={open:solo.open,close:solo.close,back:solo.back,connectRoom:function(ctl){
    var resume=solo.suspend(),room;
    try{room=createArena(ctl).ranked();}catch(e){resume();throw e;}
    var close=room.close;
    room.close=function(){close();resume();};
    return room;
  }};
})(window,document);
