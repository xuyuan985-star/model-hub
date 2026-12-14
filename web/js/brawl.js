(function(w,d){
  'use strict';
  var root,canvas,c,cfg,match,frame,prev,carry,mode=0,speed=1,paused=false,loop=false,nextAt=0;
  var Engine=w.BrawlEngine,images={},colors=['#44e7cd','#ff9882','#e0afff','#ffda72'],esc=w.Core.esc;
  function $(s){return root.querySelector(s);}
  function time(t){return String(Math.floor(t/60)).padStart(2,'0')+':'+String(Math.floor(t%60)).padStart(2,'0');}
  function color(a){return colors[a.team-1];}
  function portrait(a){
    var key=a.spec.model,asset=w.PX_MODELS[key];
    if(!images[key]){var img=images[key]=new Image();img.src=w.Game.pxUrl(asset[1]);img.onload=function(){if(root)paint();};}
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
    var g=c.createRadialGradient(180,145,0,180,180,250);g.addColorStop(0,'#21496a');g.addColorStop(1,'#0c1b34');
    c.fillStyle=g;c.fillRect(0,0,360,360);
    for(var i=12;i<360;i+=14)for(var j=12;j<360;j+=14){
      c.fillStyle=(i+j)%42?'#99d8ff1c':'#99d8ff35';c.fillRect(i,j,1,1);
    }
    c.strokeStyle='#a4e7ff4c';c.strokeRect(10,10,340,340);c.setLineDash([4,6]);
    ring(180,180,128,'#91d5ff44',1);c.setLineDash([]);
    ring(180,180,46,'#91d5ff39',1);ring(180,180,49,'#91d5ff28',1);
    line(10,180,350,180,'#91d5ff22',1);line(180,10,180,350,'#91d5ff22',1);
    for(var k=0;k<4;k++){
      line(10,10,32,10,'#a6defbaf',2);line(10,10,10,32,'#a6defbaf',2);
      c.translate(360,0);c.rotate(Math.PI/2);
    }
    label('灵 搭',180,184,'#79bad0',12);
    return bg;
  }
  var background,wasPaused=false;
  function paint(){
    var now=match.time;
    c.drawImage(background,0,0,360,360);
    match.events.forEach(function(e){
      var u=(now-e.at),ink=color(match.all[e.actor]),x=e.from[0],y=e.from[1],tx=e.to[0],ty=e.to[1];
      if(e.kind==='skill'&&u<.42){
        c.globalAlpha=1-u/.42;line(x,y,tx,ty,ink,8);line(x,y,tx,ty,'white',2);
        ring(tx,ty,10+u*138,ink,2);
        for(var i=0;i<9;i++){var a=i*Math.PI/4.5;c.fillStyle=ink;c.fillRect(tx+Math.sin(a)*(16+u*100),ty+Math.cos(a)*(16+u*100),3,3);}
      }else if((e.kind==='hit'||e.kind==='crit')&&u<.19){c.globalAlpha=1-u/.19;line(x,y,tx,ty,ink,2);}
      c.globalAlpha=1;
    });
    match.all.slice().sort(function(a,b){return a.y-b.y;}).forEach(function(a){
      if(!a.hp)return;
      var img=portrait(a),x=a.x,y=a.y,r=a.boss?34:27,ink=color(a);
      c.fillStyle='#07142b96';c.beginPath();c.ellipse(x,y+18,22,6,0,0,7);c.fill();
      ring(x,y-1,r-3,ink+'82',1);
      if(a.shield)ring(x,y-1,r+3,'#9ae8ff',2);
      if(img.complete&&img.naturalWidth){
        var scale=2*r/Math.max(img.naturalWidth,img.naturalHeight);
        var width=Math.round(img.naturalWidth*scale),height=Math.round(img.naturalHeight*scale);
        c.imageSmoothingEnabled=false;c.drawImage(img,Math.round(x-width/2),Math.round(y-height+19),width,height);
      }else label(a.name,x,y,ink,11);
      if(a.flash>now)ring(x,y,r,'#fff',1.6);
      if(a.stun>now)label('✦',x,y-15,'#ffd779',15);
      c.fillStyle='#08142a';c.fillRect(x-23,y+20,46,6);c.fillStyle=ink;c.fillRect(x-22,y+21,44*a.hp/a.max,4);
    });
    match.events.forEach(function(e){
      var u=now-e.at,skill=e.kind==='skill',pos=skill?e.from:e.to;
      c.globalAlpha=Math.min(1,(.9-u)*2.5);
      label(e.label,Math.max(27,Math.min(333,pos[0]+(skill?-7:6))),Math.max(15,pos[1]-(skill?38:19)-u*31),
        skill?color(match.all[e.actor]):e.kind==='buff'?'#91ffc7':e.kind==='crit'?'#ffe683':'white',skill?14:12);
      c.globalAlpha=1;
    });
    $('.bf-time').textContent=time(now);
    match.all.forEach(function(a,i){
      var item=$('.bf-roster').children[i];
      item.classList.toggle('out',!a.hp);
      item.querySelector('small').textContent=a.hp?Math.ceil(a.hp)+' / '+a.max:'已出局';
      item.querySelector('i').style.transform='scaleX('+Math.min(1,a.hp/a.max)+')';
    });
    var last=match.log[match.log.length-1];
    $('.bf-feed').textContent=last?time(last.at)+'  '+last.text:'自动索敌 · 优先攻击最近的对手';
  }
  function start(seed,picks){
    nextAt=0;paused=false;carry=0;prev=0;
    match=Engine.create(cfg,mode,seed==null?Math.floor(Math.random()*4294967295):seed,picks);
    $('.bf-roster').innerHTML=match.all.map(function(a){
      return '<section style="--team:'+color(a)+'"><img src="'+portrait(a).src+'" alt=""><b>'+esc(a.name)+'</b><small></small><i></i></section>';
    }).join('');
    $('.bf-result').hidden=true;$('.bf-pause').textContent='暂停';$('.bf-pause').disabled=false;
    $('.bf-modes').querySelectorAll('button').forEach(function(b,i){b.setAttribute('aria-pressed',i===mode);});
    paint();schedule();
  }
  function finish(){
    $('.bf-pause').disabled=true;
    var box=$('.bf-result');box.hidden=false;box.scrollTop=0;
    box.innerHTML='<small>终局 · '+time(match.time)+'</small><h3>'+esc(match.result.title)+'</h3>'+
      match.all.slice().sort(function(a,b){return b.damage-a.damage;}).map(function(a){
        return '<div><b style="color:'+color(a)+'">'+esc(a.name)+'</b><span>伤害 '+a.damage+'　技能 '+a.casts+' 次</span></div>';
      }).join('')+'<button data-bf="replay">原局回放</button><button data-bf="next">下一场</button>';
    if(loop)nextAt=performance.now()+4500;
  }
  function schedule(){cancelAnimationFrame(frame);if(root&&!paused&&!d.hidden&&(!match.result||nextAt))frame=requestAnimationFrame(tick);}
  function tick(now){
    if(!root||paused||d.hidden)return;
    if(match.result){if(nextAt&&now>=nextAt){start();return;}schedule();return;}
    if(prev)carry+=Math.min(.18,(now-prev)/1000)*speed;prev=now;
    if(carry>=Engine.dt){
      while(carry>=Engine.dt&&!match.result){match.step();carry-=Engine.dt;}
      paint();if(match.result)finish();
    }
    schedule();
  }
  function pause(value){
    paused=value;prev=0;$('.bf-pause').textContent=paused?'继续':'暂停';schedule();
  }
  function report(){
    wasPaused=paused;if(!match.result)pause(true);
    var el=$('.bf-report');el.hidden=false;
    el.innerHTML='<button data-bf="dismiss">‹ 返回擂台</button><h3>本局战报</h3><small>场次 '+match.seed+' · '+(cfg.demo?'示例技能':'正式技能')+'</small>'+
      match.all.map(function(a){return '<p><b style="color:'+color(a)+'">'+esc(a.spec.model)+'</b><br>'+
        esc(a.skills.map(function(s){return s.spec.name;}).join('、'))+'　伤害 '+a.damage+'　淘汰 '+a.kills+'</p>';}).join('')+
      '<hr>'+match.log.map(function(e){return '<p>'+time(e.at)+'　'+esc(e.text)+'</p>';}).join('');
    el.scrollTop=0;nextAt=0;schedule();
  }
  function dismiss(){
    $('.bf-report').hidden=true;
    w.PageMotion.enter($('.bf-wrap'),-1,true);
    if(match.result&&loop){nextAt=performance.now()+4500;schedule();}
    else if(!match.result)pause(wasPaused);
  }
  function close(){
    if(!root)return;
    cancelAnimationFrame(frame);root.remove();root=canvas=c=match=null;
  }
  function back(){
    if(!root)return false;
    if(!$('.bf-report').hidden)dismiss();
    else {close();w.PageMotion.enter(d.getElementById('page'),-1);}
    return true;
  }
  function click(e){
    var b=e.target.closest('button');if(!b)return;
    if(b.hasAttribute('data-mode')){mode=Number(b.dataset.mode);start();return;}
    switch(b.dataset.bf){
      case 'back':back();break;
      case 'pause':pause(!paused);break;
      case 'speed':speed=speed===4?1:speed*2;b.textContent=speed+'×';break;
      case 'loop':loop=!loop;b.setAttribute('aria-pressed',loop);b.textContent=loop?'连赛中':'自动连赛';
        if(match.result){nextAt=loop?performance.now()+4500:0;schedule();}break;
      case 'next':start();break;
      case 'replay':start(match.seed,match.all.map(function(a){return a.pick;}));break;
      case 'log':report();break;
      case 'dismiss':dismiss();break;
    }
  }
  function open(){
    if(root)return;
    cfg=w.Core.store.asset('web/seed/brawl.json');
    if(!cfg||!Engine||!cfg.fighters.every(function(f){return !!w.PX_MODELS[f.model];})){
      w.Native.toast('暂时无法载入参赛角色');return;
    }
    root=d.createElement('section');root.id='bfArena';root.setAttribute('aria-label','电子斗蛐蛐');
    root.innerHTML='<div class="bf-wrap"><header><button data-bf="back" aria-label="退出擂台">‹</button><b>电子斗蛐蛐</b><span class="bf-time"></span><button data-bf="log">战报</button></header>'+
      '<nav class="bf-modes">'+cfg.modes.map(function(m,i){return '<button data-mode="'+i+'">'+esc(m.name)+'</button>';}).join('')+'</nav>'+
      '<div class="bf-roster"></div><div class="bf-stage"><canvas width="720" height="720" aria-label="自动战斗擂台"></canvas><div class="bf-result" hidden></div></div>'+
      '<div class="bf-feed"></div><footer><button class="bf-pause" data-bf="pause">暂停</button><button data-bf="speed">'+speed+'×</button><button data-bf="loop" aria-pressed="'+loop+'">'+(loop?'连赛中':'自动连赛')+'</button><button data-bf="next">换一组</button></footer>'+
      '<div class="bf-note">'+(cfg.demo?'技能演示 · ':'')+'观战不消耗卡片</div></div><div class="bf-report" hidden></div>';
    d.body.appendChild(root);root.onclick=click;
    canvas=$('canvas');background=stage();c=canvas.getContext('2d');c.scale(2,2);start();
  }
  d.addEventListener('visibilitychange',function(){if(root){prev=0;schedule();}});
  w.Brawl={open:open,close:close,back:back};
})(window,document);
