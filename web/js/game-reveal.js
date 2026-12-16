/* 日轮与棱晶揭晓舞台。每次只绘制当前一张，落定后停止逐帧绘制。 */
(function (w) {
  'use strict';
  function back(mode) {
    var ur = mode === 2;
    var face = '<svg viewBox="-120 -170 240 340" aria-hidden="true" fill="none" stroke="currentColor" stroke-width=".7">';
    face += '<rect x="-112" y="-162" width="224" height="324" rx="8" opacity=".5"/>';
    for (var i=0; i<4; i++) {
      face += '<g transform="scale('+(i%2?-1:1)+' '+(i<2?1:-1)+')">' +
        '<path d="M8 156H81L106 131V34M81 156Q81 131 106 131M88 149L99 138"/>' +
        '<path d="M99 143L102 148L99 153L96 148Z" fill="currentColor"/></g>';
    }
    face += '<g opacity=".45"><circle r="91"/><circle r="87" stroke-dasharray="1 4"/><circle r="69"/>' +
      '<path d="M0-136L88 0 0 136 -88 0Z M0-136V136M-105 0H105"/>';
    face+='<g class="orbit-dial">';
    for (i=0;i<(ur?6:3);i++) face+='<ellipse rx="51" ry="92" transform="rotate('+(i*(ur?30:60))+')"/>';
    face += '</g></g><circle r="50" fill="var(--night)"/><circle r="46" stroke-dasharray="1 3"/>';
    if (ur) {
      face += '<g class="orbit-glyph"><path d="M0-82L36 0L0 82L-36 0Z M-69 0H69"/>' +
        '<path d="M0-54L29-6L0 56L-29-6Z" fill="#6143ca"/>' +
        '<path d="M0-54L-29-6L-11-10Z M0 56L11-10L29-6Z" fill="#aeedff"/>' +
        '<path d="M0-54L11-10L29-6Z M0 56L-29-6L-11-10Z" fill="#ed9fff"/>' +
        '<path d="M-11-10L0-54L11-10L0 56Z" fill="#707afe"/>' +
        '<path d="M-11-10L0-54V-2L11-10L0 56V-2Z" fill="#fff"/>' +
        '<path d="M-30-6L-62-29L-42 0L-53 10L-9 49M30-6L62-29L42 0L53 10L9 49"/></g>';
    } else {
      face += '<g class="orbit-glyph">';
      for(i=0;i<12;i++) face += '<g transform="rotate('+i*30+')">' +
        '<path d="M0-'+(i%3?41:74)+'L-6-22L0-17L6-22Z" fill="#da6318"/>' +
        '<path d="M0-'+(i%3?41:74)+'L0-17L6-22Z" fill="currentColor"/></g>';
      face += '<circle r="18" fill="var(--night)"/><circle r="15"/>' +
        '<path d="M0-14L4-3L11 0L4 3L0 14L-4 3L-11 0L-4-3Z" fill="#ffed9e"/></g>';
    }
    return '<span class="gp-face-b orbit-back">' + face +
      '<path d="M0-144L4-150 0-156 -4-150Z" fill="currentColor"/></svg>' +
      '<b>' + (ur?'U R':'S S R') + '</b></span>';
  }
  var TAU = Math.PI * 2;

  // 设计坐标以卡中心为原点，卡牌左右边在 ±125。静态底画只在换卡、转屏时重画。
  function drawScene(c, ur, stars, reach) {
    function polygon(points, fill, edge) {
      c.beginPath();
      for (var j=0; j<points.length; j+=2) c.lineTo(points[j],points[j+1]);
      c.closePath();
      c.fillStyle=fill; c.fill();
      if (edge) { c.lineWidth=.7; c.strokeStyle=edge; c.stroke(); }
    }
    function ramp(x,y,u,v,colors) {
      var g=c.createLinearGradient(x,y,u,v);
      colors.forEach(function(color,i){g.addColorStop(i/(colors.length-1),color);});
      return g;
    }
    function halo(x,y,size,color) {
      var g=c.createRadialGradient(x,y,0,x,y,size);
      g.addColorStop(0,'#fff'); g.addColorStop(.05,color);
      g.addColorStop(.24,color+'70'); g.addColorStop(1,color+'00');
      c.fillStyle=g; c.fillRect(x-size,y-size,size*2,size*2);
    }
    function ring(r,color,line) {
      c.strokeStyle=color; c.lineWidth=line;
      c.beginPath(); c.arc(0,0,r,0,TAU); c.stroke();
    }
    function sun() {
      // 光冠交替长短，每个尖角分为受光面和暗面。
      c.save();
      for (var j=0;j<32;j++) {
        var len=j%4===0?274:j%2===0?232:201, w=j%2===0?12:6;
        polygon([0,-len,w,-166,0,-145],ramp(0,-len,0,-154,['#fffed2','#ffc34c','#fc580345']),'#ffec9b');
        polygon([0,-len,-w,-166,0,-145],ramp(0,-len,0,-154,['#fff5be','#c84609a8','#e3310011']),'#ffba43');
        c.rotate(TAU/32);
      }
      c.restore();
      ring(209,'#ffb14075',.9);
      ring(176,'#ffce55',1);
      ring(168,'#fff4ad',2);
      ring(147,'#ffbf45',.8);
      c.save();
      for(var i=0;i<128;i++){
        c.fillStyle=i%4?'#fff0adad':'#fffacf';
        c.fillRect(-.65,-164,1.3,i%4?4:12);
        if(i%16===0){
          halo(0,-182,55,'#ff8f1e');
          polygon([0,-210,5,-182,0,-154,-5,-182],'#ffffdc');
          polygon([0,-187,20,-182,0,-177,-20,-182],'#ffffdc');
        }
        c.rotate(TAU/128);
      }
      c.restore();
      // 下方两弧组成一条有厚薄变化的金色光轨。
      for(i=0;i<2;i++){
        c.save(); c.rotate(.28+i*Math.PI);
        var g=ramp(-288,0,290,0,['#f40a0000','#ffb828','#fffed0','#ffcc49','#f40a0000']);
        c.beginPath(); c.moveTo(-300,110); c.bezierCurveTo(-176,272,138,224,308,10);
        c.bezierCurveTo(138,238,-176,278,-300,110);
        c.fillStyle=g; c.fill();
        c.beginPath(); c.moveTo(-300,120); c.bezierCurveTo(-176,280,138,252,308,18);
        c.lineWidth=.95;c.strokeStyle=g;c.stroke();
        c.restore();
      }
    }

    function prism() {
      // 极光带沿对角线穿过星空，晶片的高光边把每层翼片分开。
      c.save(); c.rotate(.43);
      for(var i=-3;i<=3;i++){
        var x=i*56;
        var col=i%2?'#9052ff':'#20dfff';
        c.fillStyle=ramp(x-68,0,x+18,0,[col+'00',col+'09',col+'22',col+'42',col+'00']);
        c.fillRect(x-68,-reach,86,reach*2);
        c.fillStyle=col+'60'; c.fillRect(x-4,-reach,1,reach*2);
      }
      c.restore();
      for(var side=-1;side<=1;side+=2) {
        c.save(); c.scale(side,1);
        var tips=[[161,-293],[224,-262],[205,-162],[259,-141],[226,-53],[202,17],[216,100],[186,170],[173,231],[125,257]];
        tips.forEach(function(t,i){
          var u=t[0],v=t[1],dx=55,dy=i*18-100,wide=12+(i%3)*3;
          var mx=(u+dx)*.5, my=(v+dy)*.5;
          var ax=mx+wide*(dy-v)/155,ay=my+wide*(u-dx)/155;
          var bx=2*mx-ax,by=2*my-ay;
          var hi=i%3===0?'#ffcafa':'#85fcff';
          var tone=i%3===0?'#ef4cfb':i%3===1?'#26a6ff':'#7543f9';
          polygon([dx,dy,ax,ay,u,v,mx,my],ramp(dx,dy,u,v,['#1a0f6590',tone+'ce',hi,'#ffffff']),hi+'da');
          polygon([dx,dy,bx,by,u,v,mx,my],ramp(dx,dy,u,v,['#2e0c9988','#481cd48a',tone+'aa',hi]),hi+'ce');
          polygon([mx,my,u,v,bx,by],ramp(mx,my,u,v,['#26097391',tone+'00',hi+'b0']));
        });
        // 锐利的弧形切面向中心聚合。
        var g=ramp(-110,239,226,-175,['#51e9ff00','#a853ff','#ffb5ff','#ffffff','#6ef7ff','#3c52ff00']);
        c.beginPath();c.moveTo(-145,271);c.quadraticCurveTo(184,167,235,-215);
        c.quadraticCurveTo(202,165,-145,271);c.fillStyle=g;c.fill();
        c.beginPath();c.moveTo(-125,276);c.quadraticCurveTo(218,140,247,-194);
        c.strokeStyle=g; c.lineWidth=1; c.stroke();
        halo(150,-112,48,'#91ddff');
        halo(147,51,48,'#e998ff');
        c.restore();
      }
    }

    var core=c.createRadialGradient(0,0,70,0,0,366);
    (ur ? ['#fff','#5aabff','#6822e2b0','#b523fb29','#5400fa00'] :
      ['#fff2ab','#ffbd22','#ff7104ad','#ff370022','#e0280000']).forEach(function(col,i){core.addColorStop(i*.25,col);});
    c.fillStyle=core; c.fillRect(-366,-366,732,732);
    c.save();
    stars.forEach(function(s,j){
      c.rotate(s.a);
      var len=190+s.d*350, w=1+s.v*s.v*14;
      var col=ur ? (j%2?'#84ffff':'#fd6aff') : (j%2?'#fff599':'#ff8609');
      polygon([0,-70,-w,-len,w,-len],ramp(0,-80,0,-len,[col+'b5',col+'25',col+'00']));
      c.rotate(-s.a);
    });
    c.restore();
    if(ur) prism(); else sun();
    c.globalCompositeOperation='lighter';
    stars.forEach(function(s,j){
      var x=Math.cos(s.a)*(148+s.d*(reach-148)),y=Math.sin(s.a)*(148+s.d*(reach-148));
      var r=.25+1.3*s.v;
      if(j%7===0){
        halo(x,y,9+r*6,ur?'#9d65ff':'#ff8116');
        polygon([x,y-r*8,x+r,y-r,x+r*5,y,x+r,y+r,x,y+r*8,x-r,y+r,x-r*5,y,x-r,y-r],'#fff');
      }else {
        c.fillStyle=j%2?'#fff':ur?'#44d0ff':'#ffbc64';
        c.fillRect(x-r/2,y-r/2,r,r);
      }
    });
  }
  function mount(ov,stage,mode,reduced) {
    var ur=mode===2, grade=ur?'UR':'SSR';
    var scene=document.createElement('div'), crest=document.createElement('div');
    scene.className='orbit-scene';
    scene.setAttribute('aria-hidden','true');
    scene.innerHTML='<canvas class="orbit-sky"></canvas><canvas class="orbit-trails"></canvas>';
    crest.className='orbit-crest';
    crest.innerHTML='<i></i><strong>'+grade+'</strong><i></i>';
    ov.dataset.grade=grade;
    ov.insertBefore(scene,ov.firstChild);
    stage.parentNode.appendChild(crest);
    var sky=scene.firstChild, trails=scene.lastChild;
    var c=sky.getContext('2d'), fx=trails.getContext('2d');
    var opened=false, frame, start, x, y, reach, width, height, unit;
    var duration=ur?760:620, impact=Math.round(duration*.44);
    var colors=ur?['#88faff','#ff95ff','#eedfff','#61abff']:['#ffa736','#fff999','#fff','#ffcf58'];
    var stars=[],seed=907;
    function noise(){seed=seed*16807%2147483647;return seed/2147483647;}
    for(var i=0;i<172;i++) stars.push({a:noise()*TAU,d:noise(),v:noise()});
    scene.style.setProperty('--impact',impact+'ms');
    stage.querySelector('.gp-card').style.setProperty('--turn',duration+'ms');

    function measure() {
      if(!c || !fx) return;
      var card=stage.querySelector('.gp-card');
      width=ov.clientWidth; height=ov.clientHeight;
      var rect=stage.getBoundingClientRect();
      x=rect.left+rect.width/2; y=rect.top+card.offsetHeight/2;
      unit=card.offsetWidth/250;
      if(!unit || !width || !height)return;
      reach=Math.hypot(width,height)*.58/unit;
      // 蓄力缩放时四边也需要有画面。底画留出 15% 出血，逐帧粒子只画视口。
      var scale=Math.min(w.devicePixelRatio||1,2,Math.sqrt(1800000/(width*height*1.69)));
      function size(canvas,ctx,dpr,pad) {
        var ox=x+width*pad, oy=y+height*pad;
        canvas.width=Math.round(width*dpr*(1+2*pad));
        canvas.height=Math.round(height*dpr*(1+2*pad));
        ctx.setTransform(unit*dpr,0,0,unit*dpr,ox*dpr,oy*dpr);
        canvas.style.transformOrigin=ox+'px '+oy+'px';
      }
      size(sky,c,scale,.15);
      size(trails,fx,Math.min(scale,1.25),0);
      c.save(); drawScene(c,ur,stars,reach); c.restore();
      paint(opened && !reduced ? performance.now()-start : 2000);
    }

    function pulse(r,alpha) {
      var g=fx.createRadialGradient(0,0,0,0,0,r);
      g.addColorStop(0,'#fff'); g.addColorStop(.42,colors[0]); g.addColorStop(1,colors[1]+'00');
      fx.globalAlpha=alpha; fx.fillStyle=g; fx.fillRect(-r,-r,r*2,r*2);
    }
    function paint(ms) {
      if(!fx || !unit)return;
      fx.clearRect(-x/unit,-y/unit,width/unit,height/unit);
      var elapsed=ms-impact, burst=opened && elapsed>=0;
      var pull=opened && !burst?Math.max(0,ms/impact):0;
      var p=burst?Math.min(1,elapsed/(ur?1100:880)):0;
      var ease=1-Math.pow(1-p,3);
      fx.save(); fx.globalCompositeOperation='lighter';
      if(pull>0) pulse(310-115*pull,pull*pull);
      if(burst && p<1) {
        pulse(230+ease*270,Math.pow(1-p,6));
        // SSR 双重金环外扩，UR 的菱形冲击波和纵向裂隙在翻面时打开。
        for(var k=0;k<2;k++) {
          var r=100+(1-Math.pow(1-Math.min(1,p*(1.7-k*.45)),3))*reach;
          fx.globalAlpha=Math.pow(1-p,3);
          fx.strokeStyle=colors[k]; fx.lineWidth=(1-p)*6;
          fx.beginPath();
          if(ur){
            fx.moveTo(0,-r*1.52);fx.lineTo(r,0);fx.lineTo(0,r*1.52);fx.lineTo(-r,0);fx.closePath();
          } else fx.arc(0,0,r,0,TAU);
          fx.stroke();
        }
        if(ur){
          fx.save();fx.rotate(.3);
          var w=4+ease*100;
          var beam=fx.createLinearGradient(-w,0,w,0);
          beam.addColorStop(0,'#ac39ff00');beam.addColorStop(.5,'#cfffff');beam.addColorStop(1,'#79cfff00');
          fx.globalAlpha=Math.pow(1-p,5);
          fx.fillStyle=beam;fx.fillRect(-w,-reach,w*2,reach*2);fx.restore();
        }
      }
      stars.forEach(function(s,j){
        // 收束和爆裂共用轨迹，尾迹结束后保留一层发光的碎晶或金箔。
        var angle=s.a+(1-s.v)*(pull|| (burst?1-ease:0))*(ur ? .46 : 1.4);
        var at=154+s.d*(reach-155);
        var dist=burst ? 48+(at-48)*ease+175*Math.sin(Math.PI*p)*s.v : at*(1-.7*pull);
        var twinkle=j%4===0;
        var tail=(burst?Math.sin(Math.PI*Math.sqrt(p))*(1-p):pull)*s.v;
        var len=tail*(ur?183:106);
        if(!twinkle && len<1)return;
        fx.save();fx.rotate(angle);fx.translate(dist,0);
        fx.fillStyle=colors[j%4];
        if(len>=1){
          fx.globalAlpha=.34+tail*.66;
          fx.beginPath();fx.moveTo(-len,0);fx.lineTo(0,1+tail*2);fx.lineTo(9,0);fx.lineTo(0,-1-tail*2);fx.fill();
        }
        if(twinkle) {
          fx.globalAlpha=.34+s.v*.65;
          fx.rotate(s.a+ease*5);
          var size=1+s.v*3+tail*6;
          fx.scale(size,size);
          fx.fillStyle=colors[(j/4)%4];
          fx.beginPath();fx.moveTo(0,ur?-3:-1.6);fx.lineTo(.8,0);fx.lineTo(0,ur?3:1.6);fx.lineTo(-.8,0);fx.fill();
          fx.fillStyle='#ffffffb0';fx.beginPath();fx.moveTo(0,ur?-3:-1.6);fx.lineTo(.8,0);fx.lineTo(0,ur?3:1.6);fx.fill();
        }
        fx.restore();
      });
      fx.restore();
    }
    function flip() {
      if(opened)return;
      opened=true;
      scene.classList.add('ignited'); crest.classList.add('ignited');
      start=performance.now();
      if(reduced || !fx || !c) {paint(2000);return;}
      function tick(now) {
        var ms=Math.max(0,now-start);
        paint(ms);
        if(ms<impact+(ur?1100:880))frame=requestAnimationFrame(tick);
      }
      frame=requestAnimationFrame(tick);
    }
    measure();
    w.addEventListener('resize',measure);
    return {
      flip:flip, impact:impact, duration:duration,
      destroy:function(closing){
        cancelAnimationFrame(frame);
        w.removeEventListener('resize',measure);
        if(!closing){scene.remove();crest.remove();delete ov.dataset.grade;}
        ov._rare=null;
      }
    };
  }
  w.GameReveal={back:back,mount:mount};
})(window);
