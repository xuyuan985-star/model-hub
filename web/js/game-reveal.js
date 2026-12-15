/* 星仪卡背与揭晓舞台。每次只绘制当前一张，落定后停止逐帧绘制。 */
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
    for(i=0;i<4;i++) face += '<g transform="rotate('+i*90+')"><path d="M0-74L10-12 0 0Z" fill="currentColor"/>' +
      '<path d="M0-74L-10-12 0 0Z M-9-11L-29-29 -12-8"/><circle cy="-87" r="2" fill="currentColor"/></g>';
    return '<span class="gp-face-b orbit-back">' + face +
      '<path d="M0-15L11 0 0 15 -11 0Z" fill="var(--night)"/><circle r="4" fill="white"/>' +
      '<path d="M0-144L4-150 0-156 -4-150Z" fill="currentColor"/></svg>' +
      '<b>' + (ur?'U R':'S S R') + '</b></span>';
  }
  function mount(ov,stage,mode,reduced) {
    var ur=mode===2, canvas=document.createElement('canvas'), ctx=canvas.getContext('2d');
    var frame, start, opened=false, width, height, x, y, radius;
    var ink=ur?'180,201,255':'248,204,140', tau=Math.PI*2;
    canvas.className='orbit-sky';
    canvas.setAttribute('aria-hidden','true');
    ov.dataset.grade=ur?'UR':'SSR';
    ov.insertBefore(canvas,ov.firstChild);
    // 同一叠牌共享星位，翻面不重排背景，也不消耗游戏的随机数。
    var stars=[],seed=907;
    function noise(){seed=seed*16807%2147483647;return seed/2147483647;}
    for(var i=0;i<128;i++) stars.push([noise()*tau, Math.sqrt(noise()), noise()]);
    function measure(){
      if(!ctx)return;
      var scale=Math.min(w.devicePixelRatio||1,1.6);
      width=ov.clientWidth; height=ov.clientHeight;
      canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
      ctx.setTransform(scale,0,0,scale,0,0);
      var rect=stage.getBoundingClientRect(),card=stage.querySelector('.gp-card');
      x=rect.left+rect.width/2;y=rect.top+card.offsetHeight/2;radius=card.offsetWidth*.86;
      paint(!start && !reduced ? 0 : 1);
    }
    function tint(alpha){return 'rgba('+ink+','+alpha+')';}
    // 暖金日晕沿弧线合拢，冰蓝光幕分层折射。两种演出只在翻面窗口内绘制。
    function light(t){
      if(!opened || t<=.08 || t>=.96)return;
      var p=(t-.08)/.88, power=Math.sin(p*Math.PI), r=radius;
      ctx.save();
      ctx.globalCompositeOperation='lighter';
      ctx.scale(r,r);
      if(ur){
        ctx.rotate(-.24);
        for(var j=-2;j<=2;j++){
          var span=j*(.11+.26*p),offset=span+Math.sin(p*5+j)*.18;
          var veil=ctx.createLinearGradient(offset-.28,0,offset+.28,0);
          var rgb=j%2?'102,116,255':'94,205,255';
          veil.addColorStop(0,'rgba('+rgb+',0)');
          veil.addColorStop(.46,'rgba('+rgb+',.15)');
          veil.addColorStop(.5,'rgba('+rgb+',.42)');
          veil.addColorStop(.55,'rgba('+rgb+',.13)');
          veil.addColorStop(1,'rgba('+rgb+',0)');
          ctx.globalAlpha=power*power*.72;
          ctx.fillStyle=veil;
          ctx.fillRect(offset-.28,-2.9,.56,5.8);
        }
      }else{
        ctx.rotate(-.51);
        for(var k=0;k<2;k++){
          ctx.rotate(Math.PI);
          var a=-1.95+2.8*p, dist=.62+.55*p;
          ctx.globalAlpha=power;
          ctx.strokeStyle='#ffbb66';ctx.lineWidth=.009;
          ctx.beginPath();ctx.arc(0,0,dist,a-power*1.45,a);ctx.stroke();
          var sx=Math.cos(a)*dist,sy=Math.sin(a)*dist;
          var sun=ctx.createRadialGradient(sx,sy,0,sx,sy,.34);
          sun.addColorStop(0,'#fff');sun.addColorStop(.07,'#ffda8a');
          sun.addColorStop(.25,'#ff9b474d');sun.addColorStop(1,'#ef953000');
          ctx.fillStyle=sun;ctx.fillRect(sx-.34,sy-.34,.68,.68);
        }
      }
      ctx.restore();
    }
    function paint(t){
      if(!ctx)return;
      var motion=1-Math.pow(1-t,3), flash=opened?Math.pow(Math.sin(t*Math.PI),4):0;
      // 翻转前向中心聚拢，卡面转正时释放。起点和终点重合，避免点击瞬间跳帧。
      var pull=opened?Math.sin(Math.min(1,t/.55)*Math.PI):0;
      var spread=opened ? 1-.13*pull+.21*flash : .86+.14*motion;
      ctx.clearRect(0,0,width,height);
      ctx.save();ctx.translate(x,y);
      var glow=ctx.createRadialGradient(0,0,0,0,0,radius*1.8);
      glow.addColorStop(0,tint(.55+flash*.35));glow.addColorStop(.48,tint(.15+flash*.2));glow.addColorStop(1,tint(0));
      ctx.fillStyle=glow;ctx.fillRect(-x,-y,width,height);
      light(t);
      var diagonal=Math.hypot(width,height)*.56;
      stars.forEach(function(star,j){
        var a=star[0],r=star[1]*diagonal*(.98+.02*spread), size=star[2];
        var px=r*Math.cos(a),py=r*Math.sin(a);
        ctx.fillStyle=tint(.2+size*.75);
        ctx.beginPath();ctx.arc(px,py,.25+size*.85,0,tau);ctx.fill();
        if(j%10===0){
          ctx.fillRect(px-3,py-.4,6,.8);ctx.fillRect(px-.4,py-5,.8,10);
        }
      });
      if(opened && t>.22 && t<.94){
        var phase=(t-.22)/.72;
        var reach=radius*(.5+1.25*(1-Math.pow(1-phase,3)));
        ctx.save();
        ctx.globalAlpha=Math.sin(phase*Math.PI);
        ctx.lineWidth=1;
        ctx.globalCompositeOperation='lighter';
        for(var j=0;j<(ur?42:24);j++){
          var particle=stars[j],theta=particle[0];
          var head=reach*(.62+.48*particle[1]);
          var tail=head-radius*(.04+.16*particle[2])*(1-phase);
          ctx.strokeStyle=tint(.25+particle[2]*.6);
          ctx.beginPath();
          ctx.moveTo(tail*Math.cos(theta),tail*Math.sin(theta));
          ctx.lineTo(head*Math.cos(theta),head*Math.sin(theta));
          ctx.stroke();
        }
        ctx.restore();
      }
      ctx.scale(spread,spread);
      for(var k=0;k<(ur?4:2);k++){
        var angle=(k%2?1:-1)*(.48+.22*k+(opened ? .36*pull : .3*(1-motion)));
        ctx.beginPath();ctx.ellipse(0,0,radius*(1.72-.08*k),radius*(.48+.075*k),angle,0,tau);
        ctx.lineWidth=.8;ctx.strokeStyle=tint(.32+flash*.3);ctx.stroke();
        ctx.save();ctx.rotate(angle);
        var pos=(k+1)*2.6+(opened ? .7*pull : motion-1);
        ctx.beginPath();ctx.arc(radius*(1.72-.08*k)*Math.cos(pos),radius*(.48+.075*k)*Math.sin(pos),k===0?3:2,0,tau);
        ctx.fillStyle='#fff';ctx.shadowColor=tint(1);ctx.shadowBlur=8;ctx.fill();ctx.restore();
      }
      ctx.beginPath();ctx.arc(0,0,radius,0,tau);ctx.strokeStyle=tint(.38);ctx.stroke();
      if(ur){
        ctx.setLineDash([1,6]);ctx.beginPath();ctx.arc(0,0,radius*1.045,0,tau);ctx.stroke();
      }
      ctx.restore();
    }
    function play(){
      cancelAnimationFrame(frame);
      if(reduced||!ctx)return;
      start=performance.now();
      var last=-100;
      function tick(now){
        var t=Math.min(1,Math.max(0,(now-start)/(opened?810:680)));
        if(t===1||now-last>=1000/60-1){paint(t);last=now;}
        if(t<1)frame=requestAnimationFrame(tick);
      }
      frame=requestAnimationFrame(tick);
    }
    measure();play();
    w.addEventListener('resize',measure);
    return {
      flip:function(){opened=true;play();},
      destroy:function(closing){
        cancelAnimationFrame(frame);w.removeEventListener('resize',measure);
        // 关闭时保留最后一帧，随整层一起淡出。
        if(!closing){canvas.remove();delete ov.dataset.grade;}
        ov._rare=null;
      }
    };
  }
  w.GameReveal={back:back,mount:mount};
})(window);
