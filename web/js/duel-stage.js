/* 模型对决 · 海港牌桌，角色卡和元素纹章。 */
(function (w) {
  'use strict';

  var EL_HEX = {
    pyro:'#ff8b64',hydro:'#80caff',cryo:'#9ae6f2',electro:'#b9a2fc',
    anemo:'#6cddbf',dendro:'#bddd78',geo:'#ffca69',omni:'#fff5cf',phys:'#d9e6eb'
  };
  var paths={
    pyro:'M11 2Q20 9 19 15C18 24 5 24 5 14Q5 11 9 7L9 12Q13 9 11 2ZM12 14Q7 21 12 21Q17 20 12 14Z',
    hydro:'M12 2Q19 11 19 14A7 7 0 1 1 5 14Q5 11 12 2ZM9 14Q9 17 12 17',
    cryo:'M12 2V22M3.4 7L20.6 17M3.4 17L20.6 7M9 4L12 7L15 4M9 20L12 17L15 20M4 11L8 10L7 6M17 18L16 14L20 13M4 13L8 14L7 18M17 6L16 10L20 11',
    electro:'M14 2L4 14H11L9 22L20 9H13Z',
    anemo:'M3 10H14C21 10 20 2 16 3Q13 3 13 6M2 14H18C23 14 23 9 21 9M5 18H12Q17 18 15 21Q14 22 12 21',
    dendro:'M21 3Q20 17 13 19Q3 21 5 12Q6 7 21 3ZM3 22L15 10',
    geo:'M12 2L21 11L12 21L3 11ZM12 7L16 11L12 15L8 11Z',
    omni:'M12 1L15 9L23 12L15 15L12 23L9 15L1 12L9 9Z',
    phys:'M3 16L16 3L12 11L21 7L8 21L12 13Z',
    burst:'M12 2L20 7V17L12 22L4 17V7ZM12 6L14 10L18 12L14 14L12 18L10 14L6 12L10 10Z',
    deck:'M7 3H21V20H7ZM3 6V22H17M14 7L17 11L14 15L11 11Z',
    next:'M8 4L16 12L8 20',back:'M16 4L8 12L16 20',
    swap:'M3 7H21L17 3M21 17H3L7 21',end:'M19 3V21M5 4L15 12L5 20Z',
    dice:'M12 2L21 8V17L12 22L3 17V8ZM3 8L12 13L21 8M12 13V22',
    log:'M4 3H20V21H4ZM8 8H16M8 12H16M8 16H12',
    shield:'M12 2L20 5V12Q20 18 12 22Q4 18 4 12V5Z',
    trophy:'M6 3H18V10C18 18 6 18 6 10ZM6 6H2Q2 12 6 12M18 6H22Q22 12 18 12M12 16V21M7 21H17',
    sound:'M3 9H7L12 5V19L7 15H3ZM16 8Q20 12 16 16M19 5Q25 12 19 19',
    mute:'M3 9H7L12 5V19L7 15H3ZM16 9L22 15M22 9L16 15',
    eye:'M2 12Q12 -2 22 12Q12 26 2 12ZM9 12A3 3 0 1 0 15 12A3 3 0 1 0 9 12'
  };
  function icon(key){
    return '<svg aria-hidden="true" viewBox="0 0 24 24" class="dl-icon"><path d="'+(paths[key]||paths.omni)+'"/></svg>';
  }
  function profile(c){
    return w.DuelData.CAST.find(function(m){return m.key===c.key;})||
      w.DuelData.CAST.find(function(m){return c.creator===m.creator;});
  }
  function portrait(c){
    var m=profile(c);
    return m&&w.GamePacks.duel?'assets/fish/roles/'+m.portrait+'.jpg':legacySprite(c);
  }
  function legacySprite(c) {
    var src = '';
    try {
      if (w.Game && typeof w.Game.pxCard === 'function') {
        var px = w.Game.pxCard(c);
        if (px && px.f) src = w.Game.pxUrl(px.f);
      }
      if (!src && w.LOGOS && w.LOGOS[c.creator]) src = 'assets/logos/' + w.LOGOS[c.creator];
    } catch (e) {}
    return src;
  }

  var quiet=w.matchMedia('(prefers-reduced-motion: reduce)');
  var pending=[],field=null;
  function stop(){
    pending.forEach(clearTimeout);pending=[];
    if(field)field.stop();
    field=null;
  }
  function later(ms,fn){
    if(ms<=0){fn();return;}
    pending.push(setTimeout(fn,ms));
  }
  function move(node,frames,duration,delay,remove,curve){
    if(!node||quiet.matches||!node.animate)return;
    var effect=node.animate(frames,{duration:duration,delay:delay||0,fill:'backwards',
      easing:curve||'cubic-bezier(.2,.76,.29,1)'});
    if(remove)effect.onfinish=function(){node.remove();};
  }
  function node(root,css,txt,pt){
    var el=document.createElement('div');
    el.className=css;
    if(txt)el.textContent=txt;
    if(pt){el.style.left=pt.x+'px';el.style.top=pt.y+'px';}
    root.appendChild(el);return el;
  }
  function center(el){
    var r=w.DuelBoard.rect(el);
    return {x:r.left+r.width/2,y:r.top+r.height/2};
  }
  function banner(root,title,sub,op,delay){
    if(quiet.matches)return;
    var b=node(root,'dl-banner-fx'+(op?' enemy':''));
    node(b,'',title);node(b,'',sub);
    var dir=op?-1:1;
    move(b,[{opacity:0,transform:'translate('+dir*20+'%,-50%) scaleX(1.3)'},
      {opacity:1,transform:'translate(0,-50%)',offset:.23},
      {opacity:1,transform:'translate(0,-50%)',offset:.72},
      {opacity:0,transform:'translate('+dir*-12+'%,-50%)'}],810,delay,true,'linear');
  }
  function arrival(root,phase,prev,S){
    if(!S||!prev||prev===phase||prev==='sub'||quiet.matches)return;
    if(phase==='opening'){
      root.querySelectorAll('.dl-opening .dl-ch,.dl-draw .dl-card').forEach(function(el,i){
        var start=i<3?'translate(-45%,-32%) rotateY(-58deg)':'translate(85%,48%) rotateY(76deg) rotateZ(11deg)';
        move(el,[{opacity:0,transform:'perspective(620px) '+start},{opacity:1,transform:getComputedStyle(el).transform}],360,i*52);
        if(i>=3)later(i*52,function(){w.DuelSound.play('paper',.55,(i-5)*.2);});
      });
    }
    if(phase==='action'&&prev==='reroll'){
      banner(root,'行动阶段',S.turn?'对手先行动':'轮到你行动',S.turn,0);
      root.querySelectorAll('.dl-hand .dl-card').forEach(function(el,i){
        move(el,[{opacity:0,transform:'translate(-130%,90%) rotate(-32deg)'},{opacity:1,transform:getComputedStyle(el).transform}],320,i*29);
      });
      root.querySelectorAll('.dl-console .dl-die').forEach(function(el,i){
        move(el,[{opacity:0,transform:'translate(-26vmax,17vmin) scale(1.5) rotate(-120deg)'},{opacity:1,transform:'none'}],290,i*29);
      });
    }
  }
  function cinematic(root,src,fx,ink){
    var cut=node(root,'dl-cinema');
    cut.style.setProperty('--hue',ink);
    var scene=node(cut,'dl-cine-scene');
    node(scene,'dl-meridian');
    var face=src.querySelector('.dl-face').cloneNode(true);
    scene.appendChild(face);
    var flare=node(scene,'dl-glint-field');
    for(var g=0;g<23;g++){
      var spark=node(flare,'');
      var r=2+g%4*1.35,angle=g*2.4;
      var cx=34+Math.cos(angle)*18,cy=50+Math.sin(angle)*42;
      spark.style.cssText='left:'+cx+'%;top:'+cy+'%;width:'+r+'vmin;height:'+r+'vmin';
      move(spark,[{opacity:0,transform:'translate(-8vmin,17vmin) scale(.1)'},
        {opacity:1,transform:'translate(0,0) rotate(33deg) scale(1)',offset:.52},
        {opacity:0,transform:'translate(8vmin,-21vmin) rotate(80deg) scale(.35)'}],567+g%5*90,28*g,false,'linear');
    }
    var lines=node(scene,'dl-speed-lines');
    for(var i=0;i<28;i++){
      var ray=node(lines,'');
      ray.style.cssText='top:'+((i*41.7)%100)+'%;left:'+((i*17.14)%91)+'%;width:'+(8+i%9*6)+'%;height:'+(i%7===0?3:1)+'px';
      move(ray,[{transform:'translateX(170%)',opacity:0},{opacity:.86,offset:.3},{opacity:0,transform:'translateX(-260%)'}],350+(i%4)*84,110+i*24,false,'linear');
    }
    var name=node(scene,'dl-cine-title');
    node(name,'dl-cine-model',(fx.fromSide?'对手':'我方')+'    /    '+fx.actor);
    node(name,'dl-cine-skill',fx.skill);
    var seal=node(name,'dl-cine-seal');seal.innerHTML=icon(fx.el);
    node(name,'dl-cine-type','元素爆发');
    var skip=document.createElement('button');skip.dataset.dl='skip';skip.textContent='跳过  〉';cut.appendChild(skip);
    move(cut,[{opacity:0},{opacity:1,offset:.056},{opacity:1,offset:.91},{opacity:0}],1290,0,true,'linear');
    move(scene,[{clipPath:'polygon(0 75%,100% 22%,100% 22%,0 75%)'},
      {clipPath:'polygon(0 15%,100% 0,100% 85%,0 100%)',offset:.165},
      {clipPath:'polygon(0 9%,100% 0,100% 91%,0 100%)',offset:.855},
      {clipPath:'polygon(0 64%,100% 34%,100% 34%,0 64%)'}],1280,0,false,'linear');
    move(face,[{transform:'translateX(-15%) scale(1.35)'},{transform:'translateX(0) scale(1.08)',offset:.3},
      {transform:'translateX(1%) scale(1.03)',offset:.86},{transform:'translateX(4%) scale(1.19)'}],1250,0,false,'ease-out');
    var slash=node(cut,'dl-finish-streak');
    move(slash,[{transform:'rotate(-12deg) scale(0,0)',opacity:0},{transform:'rotate(-12deg) scale(1,.28)',opacity:.98,offset:.54},
      {transform:'rotate(-12deg) scale(1,2)',opacity:0}],200,1080,false,'linear');
    move(name,[{opacity:0,transform:'translateX(24%) skew(-9deg)'},{opacity:1,transform:'translateX(0) skew(-6deg)'}],270,122);
    w.DuelSound.play('overture',1,fx.fromSide?.24:-.24);
  }
  function launchCard(root,fx,to){
    var src=root.querySelector(fx.fromSide?'.dl-backs':'.dl-hand');
    var p=src?center(src):{x:root.clientWidth/2,y:root.clientHeight};
    var card=node(root,'dl-used',null,to);
    card.innerHTML=w.DuelBoard.art(fx.key);
    var dx=p.x-to.x,dy=p.y-to.y;
    move(card,[{transform:'translate('+dx+'px,'+dy+'px) rotateY(73deg) rotate(-12deg)',opacity:0},
      {transform:'translate('+dx*.33+'px,'+dy*.39+'px) rotateY(-6deg) scale(1.18)',opacity:1,offset:.42},
      {transform:'translate(0,0) scale(.62)',opacity:0}],455,0,true,'ease-in-out');
    var label=node(root,'dl-spell',fx.label,to);
    move(label,[{opacity:0,transform:'translate(-50%,0)'},{opacity:1,transform:'translate(-50%,-70%)',offset:.18},
      {opacity:1,offset:.75},{opacity:0,transform:'translate(-50%,-128%)'}],598,130,true,'linear');
  }
  function damage(root,to,fx,ink,delay){
    var pt={x:to.x,y:Math.max(51,to.y)};
    var badge=node(root,'dl-damage'+(fx.burst?' big':''),null,pt);
    var kind=fx.kind;
    badge.style.setProperty('--hue',ink);
    var desc=fx.reaction||(kind==='heal'?'回复':kind==='shield'?'护盾':'');
    if(desc)node(badge,'dl-reaction',desc);
    node(badge,'dl-delta',kind==='attack'?fx.dmg?'−'+fx.dmg:'格挡':'+'+fx.val);
    move(badge,[{opacity:0,transform:'translate(-50%,0) scale(1.64)'},
      {opacity:1,transform:'translate(-50%,-49%) scale(.93)',offset:.13},
      {opacity:1,transform:'translate(-50%,-54%) scale(1.06)',offset:.25},
      {opacity:1,transform:'translate(-50%,-64%)',offset:.73},
      {opacity:0,transform:'translate(-50%,-96%) scale(.83)'}],fx.burst?895:645,delay,true,'linear');
  }

  function animate(root,events,S,prev,phase,previous){
    var sound=w.DuelSound.play,table=root.querySelector('.dl-table');
    var reduced=quiet.matches||!root.animate;
    var endAt=0,impact=0,splash=0,lock=0;
    function card(side,i){return root.querySelector('.dl-world .dl-ch[data-side="'+side+'"][data-i="'+i+'"]');}
    function displayHP(dest,hp,max){
      dest.querySelector('.dl-hpn').textContent=hp;
      dest.querySelector('.dl-hp i').style.width=100*hp/max+'%';
    }
    if(!S||!table)return 0;
    // 结算已经写入存档，画面暂时保留命中前的附着、充能和战报。
    var totals=new Map(),restores=[];
    function stageText(current,earlier){
      if(!current||!earlier)return;
      var final=current.innerHTML;
      current.innerHTML=earlier.innerHTML;
      restores.push(function(){current.innerHTML=final;});
    }
    if(!reduced&&previous&&events.some(function(f){return f.kind==='attack';})){
      ['.dl-record span','.dl-world .dl-badges','.dl-world .dl-en'].forEach(function(sel){
        var old=previous.querySelectorAll(sel);
        table.querySelectorAll(sel).forEach(function(el,i){stageText(el,old[i]);});
      });
      var title=root.querySelector('.dl-title'),after=title.textContent;
      title.textContent='第 '+S.round+' 回合　'+(prev==='action'&&phase==='reroll'?'场上结算':'技能结算');
      restores.push(function(){title.textContent=after;});
    }
    if(!reduced)events.forEach(function(fx){
      if(fx.kind!=='attack'&&fx.kind!=='heal')return;
      var dest=card(fx.toSide,fx.toIdx),ch=S.sides[fx.toSide].chars[fx.toIdx];
      if(!dest)return;
      var hp=(totals.has(dest)?totals.get(dest):ch.hp)+(fx.kind==='attack'?fx.dmg:-fx.val);
      totals.set(dest,hp);
      displayHP(dest,hp,ch.maxHp);
      if(ch.dead){dest.classList.remove('dead');dest.querySelector('.dl-ch-nm').textContent=ch.name;}
    });
    events.forEach(function(fx){
      var src=card(fx.fromSide,fx.fromIdx),dest=card(fx.toSide,fx.toIdx);
      var ink=EL_HEX[fx.el]||(fx.kind==='heal'?'#79ffc1':'#ffdc8a');
      var to=dest?center(dest):null,pan=to?Math.max(-.62,Math.min(.62,2*to.x/root.clientWidth-1)):0;
      if(fx.kind==='end'){
        sound('turn',.86,fx.fromSide?.4:-.4,.84);
        banner(root,fx.fromSide?'对手结束回合':'我方结束回合',phase==='reroll'?'结算场上效果':fx.first?'下回合先手':'交出行动权',fx.fromSide,0);
        endAt=625;return;
      }
      if(fx.kind==='tune'){
        sound('tune');
        var die=root.querySelector('[data-dl=lock][data-i="'+fx.die+'"]');
        if(die&&!fx.fromSide)move(die,[{transform:'rotate(-105deg) scale(1.7)',filter:'brightness(2)'},{transform:'none',filter:'none'}],430);
        return;
      }
      if(fx.kind==='draw'){
        if(fx.fromSide||phase!=='action')return;
        var added=root.querySelectorAll('.dl-hand .dl-card'),slot=added[fx.index];
        if(slot){
          move(slot,[{transform:'translate(-34vmax,15%) rotateY(65deg) rotate(-18deg)',opacity:0},
            {transform:getComputedStyle(slot).transform,opacity:1}],330,impact+75);
          later(reduced?0:impact+75,function(){sound('paper',.66);});
        }
        return;
      }
      if(!dest)return;
      if(fx.kind==='card'){
        sound('paper',1,pan);impact=reduced?0:340;
        if(!reduced){
          launchCard(root,fx,to);
          lock=Math.max(lock,impact+56);
        }
        later(impact,function(){sound('place',.96,pan);});
        endAt=710;return;
      }
      if(fx.kind==='switch'){
        var resting=getComputedStyle(dest).transform;
        var wait=reduced?0:impact?impact+280:0;
        move(dest,[{transform:resting+' translate3d(0,6px,-8px) rotateY(40deg) scale(.86)'},
          {transform:resting+' translateZ(17px) scale(1.07)',offset:.62},{transform:resting}],380,wait);
        later(wait,function(){sound('sweep',.82,pan);});
        later(wait+(reduced?0:170),function(){sound('place',.82,pan);});
        endAt=Math.max(endAt,wait+420);return;
      }
      var attack=fx.kind==='attack',main=attack&&src,from=main?center(src):to;
      var start=0,flight=0;
      if(main){
        if(fx.burst&&!reduced){cinematic(root,src,fx,ink);start=1150;}
        flight=reduced?0:fx.burst?380:fx.el==='phys'?195:355;
        if(fx.burst&&reduced)sound('ready',.66);
        if(fx.reaction==='星灵')start=reduced?0:Math.max(0,impact+78);
        impact=start+flight;
        var dx=to.x-from.x,dy=to.y-from.y,base=getComputedStyle(src).transform;
        move(src,[{transform:base},{transform:base+' translate3d(0,'+(-dy*.07)+'px,18px) rotateX(-10deg)',offset:.31},
          {transform:base+' translate3d('+dx*.19+'px,'+dy*.19+'px,27px) scale(1.06)',offset:.6},
          {transform:base}],flight+128,start,false,'ease-in-out');
        later(start,function(){sound('sweep',.91,pan,fx.burst?.83:1.08);});
        if(fx.skill&&!fx.burst&&!reduced){
          var skill=node(root,'dl-skill-fx'+(fx.fromSide?' enemy':''),fx.actor+'  ·  '+fx.skill);
          skill.style.setProperty('--hue',ink);
          move(skill,[{opacity:0,transform:'translate(-35%,-50%)'},{opacity:1,transform:'translate(0,-50%)',offset:.17},
            {opacity:1,offset:.69},{opacity:0,transform:'translate(14%,-50%)'}],696,0,true,'linear');
        }
      }else start=reduced?0:impact+60+(splash++)*77;
      var at=start+flight,minor=attack&&!main;
      endAt=Math.max(endAt,at+(fx.burst?890:655));
      lock=Math.max(lock,at+95);
      if(!reduced){
        if(!field)field=w.DuelFX.socket(root);
        if(field)field.add({from:from,to:to,el:fx.el,kind:fx.kind,burst:fx.burst,minor:minor,ink:ink,
          start:start,flight:flight,life:fx.burst?850:minor?434:fx.el==='phys'?330:575});
        damage(root,to,fx,ink,at);
      }
      later(at,function(){
        var blocked=fx.kind==='shield'||(attack&&fx.dmg===0);
        if(attack&&!blocked&&!minor&&!fx.burst&&w.GameSound)w.GameSound.sfx('clash');
        if(blocked)sound('block',minor?.42:.73,pan,.84);
        else sound(attack?fx.el||'phys':fx.kind==='heal'?'heal':'cryo',minor?.5:.98,pan,minor?1.08:1);
        if(fx.burst&&!blocked)sound('heavy',.97,pan);
        if(fx.reaction&&!minor&&fx.reaction!=='星灵')sound('reaction',.9,pan);
        if(reduced)return;
        var ch=S.sides[fx.toSide].chars[fx.toIdx];
        if(totals.has(dest)){
          var hp=totals.get(dest)+(attack?-fx.dmg:fx.kind==='heal'?fx.val:0);
          totals.set(dest,hp);displayHP(dest,hp,ch.maxHp);
          if(hp===0){
            dest.classList.add('dead');dest.querySelector('.dl-ch-nm').textContent='已倒下';
            if(!fx.burst)sound('heavy',.6,pan,.78);
            move(dest,[{opacity:1,filter:'brightness(2)'},{opacity:.32,filter:'grayscale(1)'},{opacity:1}],500);
          }
        }
        if(attack){
          var hit=getComputedStyle(dest).transform,power=fx.burst?9:4;
          move(dest,[{transform:hit,filter:'brightness(2)'},{transform:hit+' translate3d('+power+'px,3px,4px) rotateY(-9deg)'},
            {transform:hit+' translateX(-3px)'},{transform:hit,filter:getComputedStyle(dest).filter}],243);
          if(main&&fx.burst){
          var shade=node(root,'dl-focus');
          move(shade,[{opacity:.08},{opacity:.6,offset:.37},{opacity:0}],330,0,true,'linear');
          move(table.querySelector('.dl-scene'),[{transform:'scale(1.044)'},{transform:'none'}],304);
        }
        if(main)move(table,[{transform:'translate(0,0)'},{transform:'translate('+power+'px,-3px)'},
            {transform:'translate(-4px,2px)'},{transform:'translate(1px,0)'},{transform:'translate(0,0)'}],166,0,false,'linear');
        }
      });
    });
    if(restores.length)later(impact||60,function(){restores.forEach(function(fn){fn();});});
    if(!reduced&&lock>0){
      root.classList.add('dl-resolving');
      // 限制的是本次操作涉及的牌桌控件。保留返回、跳过及系统静音。
      var held=Array.from(root.querySelectorAll('.dl-table button:enabled,.dl-console button:enabled,.dl-result button:enabled'));
      held.forEach(function(button){button.disabled=true;});
      later(Math.max(lock,phase==='over'?endAt:0),function(){
        held.forEach(function(button){button.disabled=false;});
        root.classList.remove('dl-resolving');
      });
    }
    if(!reduced&&phase==='action'&&S.turn===0&&!S.pending[0]&&events.some(function(e){return e.fromSide===1;})){
      var token=node(root,'dl-transfer','轮到你行动');
      move(token,[{opacity:0,transform:'translateX(20%)'},{opacity:1,transform:'translateX(0)',offset:.2},
        {opacity:1,offset:.75},{opacity:0,transform:'translateX(-8%)'}],785,Math.max(0,impact+135),true,'linear');
    }
    if(phase==='over'&&prev!=='over'){
      var result=root.querySelector('.dl-result'),wait=reduced?0:Math.max(360,endAt-125);
      move(result,[{opacity:0,transform:'translate(-50%,-50%) scale(.74)'},{opacity:1,transform:'translate(-50%,-50%) scale(1.04)',offset:.7},
        {opacity:1,transform:'translate(-50%,-50%)'}],446,wait);
      later(wait,function(){sound(S.trial?'ready':S.winner===0?'win':'loss');});
    }
    if(phase==='reroll'&&(prev==='action'||prev==='opening')){
      var delay=reduced?0:prev==='action'?Math.max(665,endAt-80):515;
      if(prev==='opening')banner(root,'第一回合','我方先手',false,0);
      if(delay){
        root.classList.add('dl-dealing');
        later(delay,function(){root.classList.remove('dl-dealing');});
      }
      move(root.querySelector('.dl-roll'),[{opacity:0},{opacity:1}],196,delay);
      later(delay,function(){
        w.DuelBoard.roll(root);
      });
    }
    return reduced?0:endAt;
  }
  w.DuelStage={icon:icon,paths:paths,sound:w.DuelSound.ui,audioSetting:w.DuelSound.enabled,
    profile:profile,portrait:portrait,colors:EL_HEX,animate:animate,arrival:arrival,stop:stop,roll:w.DuelBoard.roll};
})(window);
