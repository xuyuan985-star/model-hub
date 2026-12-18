/* 海港星轨。只在技能演出期间绘制，所有点都是横屏牌桌的局部坐标。 */
(function(w){
  'use strict';
  var tau=2*Math.PI;
  function clamp(x){return Math.max(0,Math.min(1,x));}
  function socket(root){
    var cv=document.createElement('canvas'),ctx=cv.getContext('2d');
    if(!ctx)return null;
    cv.className='dl-particles';
    cv.setAttribute('aria-hidden','true');
    var W=root.clientWidth,H=root.clientHeight,dpr=Math.min(2,w.devicePixelRatio||1,1620/W);
    cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);
    ctx.scale(dpr,dpr);
    root.appendChild(cv);
    var jobs=[],frame=0,birth=performance.now();
    function path(points,col,width){
      ctx.beginPath();
      for(var i=0;i<points.length;i+=2)ctx[i?'lineTo':'moveTo'](points[i],points[i+1]);
      if(width){ctx.strokeStyle=col;ctx.lineWidth=width;ctx.stroke();}
      else{ctx.closePath();ctx.fillStyle=col;ctx.fill();}
    }
    function rotate(x,y,a,fn){
      ctx.save();ctx.translate(x,y);ctx.rotate(a);fn();ctx.restore();
    }
    function star(x,y,r,c,spin){
      rotate(x,y,spin||0,function(){
        path([0,-r,r*.13,-r*.14,r*.78,0,r*.12,r*.16,0,r,-r*.12,r*.16,-r*.78,0,-r*.13,-r*.14],c);
      });
    }
    function halo(x,y,r,color,opacity){
      if(r<1)return;
      var g=ctx.createRadialGradient(x,y,0,x,y,r);
      g.addColorStop(0,'#ffffff');g.addColorStop(.18,color);g.addColorStop(1,color+'00');
      ctx.save();ctx.globalAlpha*=clamp(opacity);
      ctx.fillStyle=g;ctx.fillRect(x-r,y-r,2*r,2*r);ctx.restore();
    }
    function arc(x,y,r,c,width,start,length){
      ctx.beginPath();ctx.arc(x,y,Math.max(0,r),start||0,(start||0)+(length||tau));
      ctx.lineWidth=width;ctx.strokeStyle=c;ctx.stroke();
    }
    function compass(x,y,r,a,col){
      arc(x,y,r,col,1.1);arc(x,y,r*.83,'#fff3c4',.9);
      for(var i=0;i<24;i++){
        rotate(x,y,a+tau*i/24,function(){
          if(i%6===0)star(r,0,r*.21,'#fff9de');
          else path([r*.86,0,r*(i%3?.93:1.07),0],col,1.7);
        });
      }
      for(i=0;i<3;i++)arc(x,y,r*1.08,col,2,i*tau/3-a,tau*.19);
    }
    function filament(x,y,X,Y,n,seed,amp,ink){
      var dx=X-x,dy=Y-y,len=Math.hypot(dx,dy)||1,pts=[x,y];
      for(var i=1;i<n;i++){
        var v=i/n,z=Math.sin(i*81.44+seed*51.67)*Math.cos(seed+43.17*i)*amp;
        pts.push(x+dx*v-dy*z/len,y+dy*v+dx*z/len);
      }
      pts.push(X,Y);path(pts,ink,4.5);path(pts,'#ffffff',1.6);
    }
    // A tapered, curved ribbon with a bright leading edge.
    function trail(a,b,u,swing,width,col){
      var dx=b.x-a.x,dy=b.y-a.y,L=Math.hypot(dx,dy)||1;
      var px=-dy/L,py=dx/L,pts=[],rev=[],head;
      for(var i=0;i<=16;i++){
        var f=i/16,q=Math.max(0,u-(1-f)*.73);
        var bend=Math.sin(Math.PI*q)*swing;
        var x=a.x+dx*q+px*bend,y=a.y+dy*q+py*bend;
        var k=width*f*(.5+.58*Math.sin(f*2.6));
        pts.push(x+px*k,y+py*k);rev.unshift(x-px*k,y-py*k);head={x:x,y:y};
      }
      path(pts.concat(rev),col);
      return head;
    }
    function cast(j,t,unit){
      var a=j.from,b=j.to,p=clamp(t/j.flight),ink=j.ink,el=j.el;
      var size=unit*(j.burst?1.43:j.el==='phys'?.76:1);
      ctx.globalAlpha=Math.sin(Math.PI*clamp(p*1.08))*.96;
      if(el!=='phys')compass(a.x,a.y,size*(.72+.28*Math.sin(p*4)),p*2.15,ink);
      for(var k=0;k<11;k++){
        var angle=2*p+k*tau/11,r=size*(1.36-p);
        star(a.x+r*Math.cos(angle),a.y+r*Math.sin(angle),size*(.055+.068*(k%3)),k%2?ink:'#ffffff',angle);
      }
      var u=clamp((p-.32)/.68);u=u*u*(2-u);
      if(u<=0)return;
      ctx.globalAlpha=1;
      for(var i=0;i<(j.burst?3:1);i++){
        var swing=size*(i===0?.43:i===1?-1.1:1.19),width=size*(i?.078:.172);
        var head=trail(a,b,u,swing,width,ink);
        trail(a,b,u,swing,width*.41,'#fffce5');
        halo(head.x,head.y,size*.57,ink,.84);
        if(el==='electro')filament(a.x,a.y,head.x,head.y,12,Math.floor(t/37),size*.42,ink);
        star(head.x,head.y,size*.38,'#ffffff',-u);
      }
    }
    function element(el,r,p,ink,seed){
      var i,a;
      if(el==='pyro'){
        for(i=0;i<8;i++)rotate(0,0,i*tau/8+p*.88,function(){
          var m=r*(i%2?1.14:1.55);
          ctx.beginPath();ctx.moveTo(0,0);ctx.quadraticCurveTo(m*.38,-m*.43,m,-m*.12);
          ctx.quadraticCurveTo(m*.42,-m*.2,m*.53,m*.09);ctx.closePath();
          ctx.fillStyle=i%2?'#ff572e':'#ffbe57';ctx.fill();
          path([0,0,m*.39,-m*.14,m*.76,-m*.14,m*.41,-m*.06],'#fff6a1');
        });
      }else if(el==='electro'){
        for(i=0;i<7;i++){
          a=tau*i/7+.3;filament(0,0,Math.cos(a)*r*1.47,Math.sin(a)*r*1.47,8,i+seed,r*.36,ink);
        }
      }else if(el==='cryo'||el==='geo'){
        for(i=0;i<(el==='cryo'?12:8);i++)rotate(0,0,i*tau/(el==='cryo'?12:8)+.3,function(){
          var l=r*(i%2?.84:1.45),w=l*(el==='geo'?.29:.12);
          path([0,0,l*.65,-w,l,0,l*.62,w],ink);
          path([0,0,l*.65,-w,l,0,l*.58,-w*.18],'#fffcdb');
          path([l*.61,w,l,0,l*.58,0],el==='geo'?'#b56829':'#54abd6');
        });
      }else if(el==='dendro'){
        for(i=0;i<9;i++)rotate(0,0,i*tau/9+p*.68,function(){
          ctx.beginPath();ctx.moveTo(0,0);ctx.quadraticCurveTo(r*.64,-r*.44,r*1.34,0);
          ctx.quadraticCurveTo(r*.74,r*.52,0,0);ctx.fillStyle=i%2?ink:'#65d993';ctx.fill();
          path([0,0,r*1.28,0,r*.57,r*.065],'#fbffcb');
        });
      }else if(el==='anemo'||el==='hydro'){
        for(i=0;i<6;i++)rotate(0,0,i*tau/6+p*3.6,function(){
          var v=r*(i%2?1.25:.91);
          ctx.beginPath();ctx.moveTo(-v*.07,0);ctx.quadraticCurveTo(v*.1,-v,v*1.18,-v*.58);
          ctx.quadraticCurveTo(v*.41,-v*.63,-v*.07,0);ctx.fillStyle=i%2?ink:'#ecfffe';ctx.fill();
          if(el==='hydro')arc(v,-v*.37,v*.095,'#e0fbff',2);
        });
      }else{
        [-.93,.46].forEach(function(angle){rotate(0,0,angle,function(){
          path([-r*1.85,0,0,-r*.15,r*1.84,0,0,r*.11],'#fff7c1');
        });});
      }
    }
    function impact(j,t,unit){
      var p=clamp(t/j.life),pop=1-Math.pow(1-p,5);
      var ink=j.ink,size=unit*(j.burst?1.58:j.minor?.63:1),x=j.to.x,y=j.to.y;
      ctx.save();ctx.translate(x,y);
      ctx.globalAlpha=clamp(1-p*1.48);
      arc(0,0,size*(.12+pop*1.44),ink,1+7*(1-pop));
      arc(0,0,size*(.12+pop*1.23),'#fffde5',1.4);
      if(j.kind==='heal'||j.kind==='shield'){
        compass(0,0,size*(.4+pop*.53),p,ink);
        for(var i=0;i<6;i++){
          var dx=Math.cos(i*4)*size*.84,dy=size*(.85-1.71*p+.19*Math.sin(i));
          path([dx-5,dy,dx+5,dy],ink,3);path([dx,dy-5,dx,dy+5],ink,3);
        }
      }else{
        element(j.el,size*(.38+pop*.62),p,ink,Math.floor(t/65));
        halo(0,0,size*1.52,ink,.86);
        if(p<.39)star(0,0,size*(1.95-p*4),'#fffee8',.53+p);
      }
      ctx.globalAlpha=1-p;
      for(var k=0;k<j.bits.length;k++){
        var b=j.bits[k],r=size*b.range*pop,angle=b.a;
        var px=r*Math.cos(angle),py=r*Math.sin(angle)+size*(p*p*.88-.3*p);
        var col=k%3?ink:'#fffae3';
        if(k%4===0)star(px,py,(1-p)*b.width*2.4,col,angle+3*p);
        else rotate(px,py,angle,function(){
          path([0,-b.width,(.12+pop*.25)*size*(1-p),0,-b.width,b.width,-size*(1-pop)*.6,0],col);
        });
      }
      ctx.restore();
    }
    function draw(now){
      if(!cv.isConnected)return;
      ctx.clearRect(0,0,W,H);
      var live=false;
      jobs.forEach(function(j){
        var t=now-birth-j.start,unit=Math.min(H*.146,W*.092);
        if(t>=j.flight+j.life)return;
        live=true;
        if(t<0)return;
        ctx.save();
        if(t<j.flight)cast(j,t,unit);
        else impact(j,t-j.flight,unit);
        ctx.restore();
      });
      if(live)frame=requestAnimationFrame(draw);
      else{frame=0;cv.remove();}
    }
    return {
      add:function(job){
        job.bits=[];
        var count=job.burst?54:job.minor?12:28;
        for(var n=0;n<count;n++)job.bits.push({a:n*2.39996,range:.75+Math.random()*1.48,width:1+Math.random()*3});
        jobs.push(job);
        if(!frame)frame=requestAnimationFrame(draw);
      },
      stop:function(){cancelAnimationFrame(frame);cv.remove();}
    };
  }
  w.DuelFX={socket:socket};
})(window);
