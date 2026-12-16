/* 星盘牌桌。局面仍由 duel.js 结算，镜头、投掷和拖牌都只读本帧的界面。 */
(function(w){
  'use strict';
  var view,observer,rollFrame,flat=false,previewTimer;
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
    var info=w.DuelData.CARDS[key],fx=info.fx;
    var n=info.kind==='support'?5:info.kind==='equip'?3:
      fx==='heal'||fx==='drawHeal'?4:fx==='draw'||fx==='cycle'?2:
      /^(rerollAll|snipe|freeSwitch|strike|discount|atkBonus)$/.test(fx)?1:0;
    return '<i aria-hidden="true" class="dl-art" style="--col:'+(n%3*50)+'%;--row:'+(n<3?0:100)+'%"></i>';
  }

  // 反推桌面尺寸使近端与远端均留在可见区。每一排牌在同一透视空间内独立立起。
  function fit(){
    if(!view||!view.isConnected)return;
    var h=view.clientHeight-28,wid=view.clientWidth;
    if(h<1||!wid)return;
    var tilt=flat?0:32,angle=tilt*PI/180,depth=flat?0:.135;
    var height=h*(1-depth*depth)/Math.cos(angle);
    var focal=depth?height*Math.sin(angle)/(2*depth):4000;
    var center=9+h*(1-depth)/2;
    var cardHeight=Math.min(height*.318,wid*.38);
    var width=Math.min(wid*(flat ? .266 : .241),cardHeight*.84);
    var style=view.style;
    style.perspective=focal+'px';
    style.perspectiveOrigin='50% '+center+'px';
    style.setProperty('--world-h',height+'px');
    style.setProperty('--world-y',center+'px');
    style.setProperty('--pitch',tilt+'deg');
    style.setProperty('--card-w',width+'px');
    style.setProperty('--card-h',cardHeight+'px');
    style.setProperty('--mid',(center+(flat?0:4))+'px');
    style.setProperty('--lift',Math.min(11,cardHeight*.064)+'px');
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

  // 将四圈八边形顶点连接成封闭的宝石骰。坐标的第三维朝向镜头。
  var mesh=[],polys=[],rings=[[.72,.61],[1,.21],[1,-.21],[.72,-.61]];
  rings.forEach(function(r,j){
    for(var i=0;i<8;i++){
      var theta=(i-.5)*PI/4;
      mesh.push([Math.cos(theta)*r[0],Math.sin(theta)*r[0],r[1]]);
      if(j===3)continue;
      var a=j*8+i,b=j*8+(i+1)%8;
      polys.push([a,a+8,b+8,b]);
    }
  });
  polys.push([0,1,2,3,4,5,6,7],[31,30,29,28,27,26,25,24]);
  function renderDie(btn,u,index){
    var cv=btn.querySelector('canvas'),g=cv.getContext('2d');
    if(!g)return;
    var k=btn.dataset.element,ink=w.DuelStage.colors[k],selected=btn.classList.contains('mark');
    var spin=(1-u)*(1-u),x=-.14+spin*PI*(index%2?3:4),y=.09+spin*PI*(index%3-1.25)*2;
    var sx=Math.sin(x),cx=Math.cos(x),sy=Math.sin(y),cy=Math.cos(y);
    var points=mesh.map(function(v){
      var a=v[1]*cx-v[2]*sx,b=v[1]*sx+v[2]*cx;
      var z=b*cy-v[0]*sy,s=46/(1-z*.12);
      return [(v[0]*cy+b*sy)*s,a*s,z];
    });
    g.clearRect(0,0,112,112);g.save();g.translate(56,56);g.lineJoin='round';
    polys.forEach(function(face,i){
      var a=points[face[0]],b=points[face[1]],c=points[face[2]];
      if((b[0]-a[0])*(c[1]-a[1])<=(c[0]-a[0])*(b[1]-a[1]))return;
      g.beginPath();
      face.forEach(function(n){g.lineTo(points[n][0],points[n][1]);});g.closePath();
      g.fillStyle=ink;g.fill();
      if(i===24||i===25){
        var grad=g.createLinearGradient(0,-34,0,33);
        grad.addColorStop(0,selected?'#ffffff88':'#101c3f66');
        grad.addColorStop(1,selected?'#ffffff33':'#0c1537ed');
        g.fillStyle=grad;
      }else{
        var brightness=Math.cos(i*PI/4+2.15-u*PI*4)*.41-(i>7 ? .22 : 0);
        g.fillStyle=brightness>0?'rgba(255,255,255,'+brightness+')':'rgba(6,11,44,'+(-brightness)+')';
      }
      g.fill();g.strokeStyle=i===24?'#fff5d9a0':'#12214255';g.lineWidth=1.6;g.stroke();
    });
    if(u>.69){
      g.globalAlpha=Math.min(1,(u-.69)/.2);g.textBaseline='middle';g.textAlign='center';
      g.font='900 43px sans-serif';g.fillStyle=selected?'#172335':'#fff9e5';
      if(!selected){g.strokeStyle='#101932bb';g.lineWidth=5;g.strokeText(w.DuelData.EL[k].glyph,2,7);}
      g.fillText(w.DuelData.EL[k].glyph,2,7);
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
    if(quiet.matches||!view)return;
    var box=view.getBoundingClientRect();
    var dice=Array.from(root.querySelectorAll('.dl-console .dl-die')).filter(function(btn,i){
      return !indices||indices.indexOf(i)!==-1;
    }).map(function(btn){
      var pos=btn.getBoundingClientRect();
      return {btn:btn,startY:box.top+box.height*.53-pos.top-pos.height/2,
        startX:(box.left+box.width*.5-pos.left-pos.width/2)*.19};
    });
    if(!dice.length)return;
    var start=performance.now();
    function tick(now){
      var live=false;
      dice.forEach(function(die,i){
        var btn=die.btn;
        if(die.landed||!btn.isConnected)return;
        var u=Math.min(1,Math.max(0,(now-start-i*23)/690));
        renderDie(btn,u,i);
        // 从星盘向托盘滚落，碰撞后的两次回弹逐次衰减。
        var t=Math.min(1,u/.63),s=1-t*t;
        var bounce=u<.63?Math.sin(t*PI)*32:u<.86?13*(1-Math.pow((u-.745)/.115,2)):3.6*(1-Math.pow((u-.93)/.07,2));
        btn.style.transform='translate3d('+(die.startX*s)+'px,'+(die.startY*s-bounce)+'px,0) scale('+(1+.23*s)+')';
        btn.style.opacity=Math.min(1,u*7);
        if(u<1)live=true;
        else{btn.style.transform='';btn.style.opacity='';die.landed=true;}
      });
      if(live)rollFrame=w.requestAnimationFrame(tick);
    }
    w.cancelAnimationFrame(rollFrame);
    tick(start);
  }

  // 横向仍交给手牌滚动，抬牌超过阈值只进入预览，不自动消耗卡牌。
  function bindHand(hand){
    var drag=null;
    function reset(){
      if(!drag)return;
      drag.card.classList.remove('lifting');
      drag.card.style.removeProperty('--raise');
      hand.classList.remove('pulling');
      drag=null;
    }
    hand.addEventListener('pointerdown',function(e){
      var card=e.target.closest('.dl-card');
      if(!e.isPrimary||e.button!==0||!card||card.disabled)return;
      drag={card:card,x:e.clientX,y:e.clientY,id:e.pointerId,dist:0};
      card.setPointerCapture(e.pointerId);
    });
    hand.addEventListener('pointermove',function(e){
      if(!drag||drag.id!==e.pointerId)return;
      var up=drag.y-e.clientY,dx=Math.abs(e.clientX-drag.x);
      if(!drag.dist&&dx>8&&dx>up){reset();return;}
      if(!drag.dist&&up<6)return;
      drag.dist=up;
      hand.classList.add('pulling');
      drag.card.classList.add('lifting');
      drag.card.style.setProperty('--raise',-Math.min(42,Math.max(0,up)*.52)+'px');
    });
    hand.addEventListener('touchmove',function(e){
      if(drag&&drag.dist>6&&e.cancelable)e.preventDefault();
    },{passive:false});
    hand.addEventListener('pointerup',function(e){
      if(!drag||drag.id!==e.pointerId)return;
      var card=drag.card,inspect=drag.dist>=34,wasDrag=!!drag.dist;
      reset();
      // 先让原节点收完 touchend，再换整棵牌桌，避免 WebView 吞掉下一次点按。
      if(inspect)w.requestAnimationFrame(function(){if(card.isConnected)card.click();});
      else if(wasDrag){
        var stop=function(ev){ev.stopPropagation();};
        card.addEventListener('click',stop,{once:true});
        setTimeout(function(){card.removeEventListener('click',stop);},300);
      }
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
  function mount(root){
    root.classList.toggle('dl-playing',!!root.querySelector('.dl-table'));
    if(root.classList.contains('dl-playing'))root.scrollTop=0;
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
        child.style.setProperty('--drop',offset*offset*1.6+'px');
      });
      bindHand(hand);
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
  w.DuelBoard={deal:deal,mount:mount,unmount:unmount,toggle:toggle,roll:roll,backs:backs,art:art};
})(window);
