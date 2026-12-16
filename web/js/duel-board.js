/* 星盘牌桌。局面仍由 duel.js 结算，镜头、投掷和拖牌都只读本帧的界面。 */
(function(w){
  'use strict';
  var view,observer,rollFrame,flat=false,previewTimer;
  var portrait=w.matchMedia('(orientation:portrait)');
  var quiet=w.matchMedia('(prefers-reduced-motion: reduce)');
  var PI=Math.PI;
  function backs(n){
    var cards='',count=Math.min(n,7);
    for(var i=0;i<count;i++){
      var step=i-(count-1)/2;
      cards+='<i style="transform:translateY('+Math.abs(step)*1.4+'px) rotate('+step*7+'deg)"></i>';
    }
    return '<span class="dl-backs" aria-hidden="true">'+cards+'</span>';
  }
  function art(key){
    // 每张牌在插画表中占一格，纸张的上下留白随行略有不同。
    var n=typeof key==='number'?key:w.DuelData.CARD_KEYS.indexOf(key);
    var y=[2,23.2,44.1,63.2,81.7,100][Math.floor(n/6)];
    return '<i aria-hidden="true" class="dl-art" style="--col:'+(n%6*20)+'%;--row:'+y+'%"></i>';
  }

  // 原生已转屏时使用视窗坐标。竖窗内整层顺时针旋转时把物理触点反推回牌桌。
  function point(x,y){
    return portrait.matches?{x:y,y:w.innerWidth-x}:{x:x,y:y};
  }
  function rect(node){
    var r=node.getBoundingClientRect();
    if(!portrait.matches)return r;
    return {left:r.top,top:w.innerWidth-r.right,right:r.bottom,bottom:w.innerWidth-r.left,
      width:r.height,height:r.width};
  }
  function fit(){
    if(!view||!view.isConnected)return;
    var h=view.clientHeight,wid=view.clientWidth;
    if(h<1||!wid)return;
    var tilt=flat?0:16,angle=tilt*PI/180,depth=flat?0:.056;
    var height=h*(1-depth*depth)/Math.cos(angle);
    var focal=depth?height*Math.sin(angle)/(2*depth):4000;
    var center=h*(1-depth)/2;
    var cardHeight=Math.min(height*.396,wid*.425);
    var width=Math.min(wid*.252,cardHeight*.765);
    var style=view.style;
    style.perspective=focal+'px';
    style.perspectiveOrigin='50% '+center+'px';
    style.setProperty('--world-h',height+'px');
    style.setProperty('--world-y',center+'px');
    style.setProperty('--pitch',tilt+'deg');
    style.setProperty('--card-w',width+'px');
    style.setProperty('--card-h',cardHeight+'px');
    style.setProperty('--mid',center+'px');
    style.setProperty('--lift',Math.min(12,cardHeight*.053)+'px');
  }
  function camera(root){
    var button=root.querySelector('[data-dl=view]');
    if(!button)return;
    button.textContent=flat?'立体':'俯视';
    button.setAttribute('aria-label',flat?'切换到立体视角':'切换到俯视视角');
    view.classList.toggle('overhead',flat);
    fit();
  }
  function toggle(root){
    if(!view)return;
    // 仅手动换镜头时做过渡，出牌或点骰重绘不改变相机。
    view.classList.add('adjusting');
    flat=!flat;
    try{w.localStorage.setItem('duel.camera',flat?'overhead':'perspective');}catch(e){}
    camera(root);
  }

  // 正八面体。镜头正对三角面，三个顶点的对径点构成背面。
  var mesh=[],faces=[];
  for(var i=0;i<3;i++){
    var a=i*2*PI/3;
    mesh.push([Math.sin(a),-Math.cos(a),Math.SQRT1_2]);
  }
  mesh=mesh.concat(mesh.map(function(v){return v.map(function(x){return -x;});}));
  for(i=0;i<8;i++)faces.push([i&1?3:0,i&2?4:1,i&4?5:2]);
  function renderDie(btn,u,index){
    var cv=btn.querySelector('canvas'),g=cv.getContext('2d');
    if(!g)return;
    var key=btn.dataset.element,ink=w.DuelStage.colors[key];
    var spin=(1-u)*(1-u),x=spin*PI*(index%2?3:4),y=spin*PI*(index%3-1.25)*2;
    var sx=Math.sin(x),cx=Math.cos(x),sy=Math.sin(y),cy=Math.cos(y);
    var pts=mesh.map(function(v){
      var a=v[1]*cx-v[2]*sx,b=v[1]*sx+v[2]*cx;
      var z=b*cy-v[0]*sy,s=47/(1-z*.13);
      return [(v[0]*cy+b*sy)*s,a*s,z];
    });
    g.clearRect(0,0,112,112);g.save();g.translate(56,56);g.lineJoin='round';
    faces.forEach(function(face,i){
      var a=pts[face[0]],b=pts[face[1]],c=pts[face[2]];
      var turn=(b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1]);
      if(turn*([0,3,5,6].indexOf(i)>=0?1:-1)<0)return;
      g.beginPath();face.forEach(function(n){g.lineTo(pts[n][0],pts[n][1]);});g.closePath();
      g.fillStyle=ink;g.fill();
      g.fillStyle=['#ffffff28','#0f274d9c','#15305b54','#172d49ac','#1d38692e','#12254887','#1b2f46b0','#13283a70'][i];
      g.fill();g.strokeStyle='#162e4a';g.lineWidth=3;g.stroke();
    });
    if(u>.68){
      g.globalAlpha=Math.min(1,(u-.68)/.21);g.translate(-21,-20);g.scale(1.75,1.75);
      g.lineCap='round';g.lineWidth=2.25;g.strokeStyle='#172c48';
      g.stroke(new Path2D(w.DuelStage.paths[key]));
    }
    g.restore();cv.classList.add('painted');
  }
  function deal(root){
    if(quiet.matches||!root.animate)return;
    root.querySelectorAll('.dl-world .dl-ch').forEach(function(card,i){
      var base=getComputedStyle(card).transform;
      var x=(1-i%3)*card.offsetWidth*.85,y=(i<3?-1:1)*card.offsetHeight*.55;
      card.animate([
        {opacity:0,transform:base+' translate3d('+x+'px,'+y+'px,72px) rotateY(74deg) rotateZ(-12deg)'},
        {opacity:1,transform:base+' translate3d(0,0,14px) rotateY(-6deg)',offset:.73},
        {opacity:1,transform:base}
      ],{duration:430,delay:i*42,fill:'backwards',easing:'cubic-bezier(.2,.64,.32,1)'});
    });
  }
  function roll(root,indices){
    if(!view)return;
    var buttons=Array.from(root.querySelectorAll('.dl-console .dl-die')).filter(function(btn,i){
      return !indices||indices.indexOf(i)!==-1;
    });
    w.cancelAnimationFrame(rollFrame);
    if(!buttons.length)return;
    if(quiet.matches){w.DuelSound.throwDice(buttons.length);return;}
    var box=rect(view);
    var dice=buttons.map(function(btn){
      var pos=rect(btn);
      return {btn:btn,startY:box.top+box.height*.53-pos.top-pos.height/2,
        startX:(box.left+box.width*.5-pos.left-pos.width/2)*.19};
    });
    var start=performance.now(),sounded=false,duration=690,landing=.63;
    function tick(now){
      var live=false;
      dice.forEach(function(die,i){
        var btn=die.btn;
        if(die.landed||!btn.isConnected)return;
        // Let the recording's lead-in and the audio output buffer precede contact.
        if(!sounded&&now-start>=duration*landing-55){
          sounded=true;
          w.DuelSound.throwDice(dice.length);
        }
        var u=Math.min(1,Math.max(0,(now-start-i*23)/duration));
        renderDie(btn,u,i);
        // 从星盘向托盘滚落，碰撞后的两次回弹逐次衰减。
        var t=Math.min(1,u/landing),s=1-t*t;
        var bounce=u<landing?Math.sin(t*PI)*32:u<.86?13*(1-Math.pow((u-.745)/.115,2)):3.6*(1-Math.pow((u-.93)/.07,2));
        btn.style.transform='translate3d('+(die.startX*s)+'px,'+(die.startY*s-bounce)+'px,0) scale('+(1+.23*s)+')';
        btn.style.opacity=Math.min(1,u*7);
        if(u<1)live=true;
        else{btn.style.transform='';btn.style.opacity='';die.landed=true;}
      });
      if(live)rollFrame=w.requestAnimationFrame(tick);
    }
    tick(start);
  }

  // 轻拉看牌，跨过操作区后才可松手使用。拖动时保留原槽位，避免影响命中测试。
  function bindHand(hand,play){
    var drag=null,root=hand.closest('.duel'),table=root.querySelector('.dl-table');
    function reset(){
      if(!drag)return;
      if(drag.ghost)drag.ghost.remove();
      if(drag.target)drag.target.classList.remove('dl-aim');
      table.classList.remove('dl-dropping');
      drag.card.classList.remove('lifting');
      drag=null;
    }
    hand.addEventListener('pointerdown',function(e){
      var card=e.target.closest('.dl-card');
      if(!e.isPrimary||e.button!==0||!card||card.disabled)return;
      var start=point(e.clientX,e.clientY);
      drag={card:card,x:start.x,y:start.y,id:e.pointerId,dist:0};
      card.setPointerCapture(e.pointerId);
    });
    hand.addEventListener('pointermove',function(e){
      if(!drag||drag.id!==e.pointerId)return;
      var current=point(e.clientX,e.clientY);
      var up=drag.y-current.y,dx=Math.abs(current.x-drag.x);
      if(!drag.ghost&&dx>8&&dx>up){reset();return;}
      if(!drag.ghost){
        if(up<8)return;
        var ghost=drag.ghost=drag.card.cloneNode(true);
        ghost.removeAttribute('data-dl');
        ghost.setAttribute('aria-hidden','true');
        ghost.classList.add('dl-ghost');
        drag.card.classList.add('lifting');
        root.appendChild(ghost);
      }
      drag.dist=up;
      var at=document.elementFromPoint(e.clientX,e.clientY);
      var hit=at&&at.closest('.dl-opp .dl-ch:not(.dead)');
      var inside=up>=root.clientHeight*.22&&at&&table.contains(at)&&!at.closest('.dl-rail');
      var aimed=w.DuelData.CARDS[drag.card.dataset.k].fx==='snipe';
      if(drag.target)drag.target.classList.remove('dl-aim');
      drag.target=aimed&&hit;
      drag.ready=inside&&drag.card.dataset.ready==='true'&&(!aimed||hit);
      if(drag.ready&&drag.target)drag.target.classList.add('dl-aim');
      table.classList.toggle('dl-dropping',!!drag.ready);
      drag.ghost.style.left=current.x+'px';
      drag.ghost.style.top=current.y+'px';
      drag.ghost.dataset.note=drag.ready?'松开打出':drag.card.dataset.ready!=='true'?'可用骰不足':inside&&aimed?'指向敌方角色':'拉到牌桌打出';
    });
    hand.addEventListener('touchmove',function(e){
      if(drag&&drag.ghost&&e.cancelable)e.preventDefault();
    },{passive:false});
    hand.addEventListener('pointerup',function(e){
      if(!drag||drag.id!==e.pointerId)return;
      var d=drag;
      reset();
      if(!d.ghost)return;
      var stop=function(ev){if(ev.detail)ev.stopPropagation();};
      d.card.addEventListener('click',stop);
      setTimeout(function(){d.card.removeEventListener('click',stop);},350);
      w.requestAnimationFrame(function(){
        if(!d.card.isConnected)return;
        if(d.ready)play(d.card.dataset.k,d.target?+d.target.dataset.i:undefined);
        else if(d.dist>=34)d.card.click();
      });
    });
    hand.addEventListener('pointercancel',reset);
    hand.addEventListener('lostpointercapture',reset);
  }
  function bindPreview(root,btn){
    var armed=false,skip=false;
    var foe=root.querySelector('.dl-opp .dl-ch.on'),guide=root.querySelector('.dl-record span');
    var label=guide.textContent;
    var dice=Array.from(root.querySelectorAll('.dl-console .dl-die'));
    var spend=btn.dataset.spend?btn.dataset.spend.split(',').map(Number):[];
    function reset(){
      clearTimeout(previewTimer);
      if(!armed)return;
      armed=false;
      foe.classList.remove('forecast');
      guide.textContent=label;
      dice.forEach(function(die){die.classList.remove('paying','saved');});
    }
    btn.addEventListener('contextmenu',function(e){e.preventDefault();});
    btn.addEventListener('pointerdown',function(e){
      if(!e.isPrimary||e.button!==0)return;
      skip=false;
      btn.setPointerCapture(e.pointerId);
      previewTimer=setTimeout(function(){
        if(!btn.isConnected)return;
        skip=armed=true;
        var hp=Number(foe.querySelector('.dl-hpn').textContent);
        var rest=hp-Number(btn.dataset.loss);
        foe.dataset.rest=rest>0?'剩余 '+rest+' 生命':'击倒';
        foe.classList.add('forecast');
        guide.textContent='消耗 '+spend.length+' 骰 · 松开取消预览';
        dice.forEach(function(die,i){die.classList.add(spend.indexOf(i)<0?'saved':'paying');});
      },280);
    });
    btn.addEventListener('pointerup',function(e){
      var box=btn.getBoundingClientRect();
      if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)skip=true;
      reset();
    });
    btn.addEventListener('pointercancel',reset);
    btn.addEventListener('lostpointercapture',reset);
    btn.addEventListener('click',function(e){
      if(skip&&e.detail){e.stopPropagation();skip=false;}
    });
  }
  function mount(root,play){
    root.classList.toggle('dl-playing',!!root.querySelector('.dl-table'));
    root.scrollTop=0;
    view=root.querySelector('.dl-scene');
    if(!view)return;
    camera(root);
    if(w.ResizeObserver){
      observer=new ResizeObserver(fit);observer.observe(view);
    }else w.addEventListener('resize',fit);
    root.querySelectorAll('.dl-die').forEach(function(btn,i){renderDie(btn,1,i);});
    root.querySelectorAll('[data-spend]').forEach(function(btn){bindPreview(root,btn);});
    var hand=root.querySelector('.dl-hand');
    if(hand){
      var n=hand.children.length;
      Array.from(hand.children).forEach(function(child,i){
        var offset=n>5?0:i-(n-1)/2;
        child.style.setProperty('--fan',offset*3+'deg');
        child.style.setProperty('--drop',offset*offset*.29+'vmin');
      });
      bindHand(hand,play);
    }
  }
  function unmount(){
    clearTimeout(previewTimer);
    if(observer)observer.disconnect();
    observer=null;view=null;
    w.removeEventListener('resize',fit);
    w.cancelAnimationFrame(rollFrame);
  }
  try{flat=w.localStorage.getItem('duel.camera')==='overhead';}catch(e){}
  w.DuelBoard={rect:rect,deal:deal,mount:mount,unmount:unmount,toggle:toggle,roll:roll,backs:backs,art:art};
})(window);
