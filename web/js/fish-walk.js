/* First-person apartment passage. CSS 3D world units are centimetres.
   Left and right doors share a landing. Moving the camera never writes a move. */
(function(w){
  'use strict';
  var active=null;
  var width=144, half=66, length=1100, row=[245,535,825];
  function face(kind,x,y,z,ry,rx,a,b,html){
    return '<div class="fw-'+kind+'" style="width:'+a+'px;height:'+b+'px;transform:translate3d('+x+'px,'+y+'px,'+z+'px) rotateY('+ry+'deg) rotateX('+rx+'deg) translate(-50%,-50%)">'+(html||'')+'</div>';
  }
  function hall(k,rooms,backdrop,ratio,size){
    var side=k%2?1:-1,z=-row[k>>1],html='';
    html+=face('floor',0,141,-460,0,90,width*2+1,length+180,'<i></i>');
    html+=face('ceiling',0,-155,-460,0,90,width*2+1,length+180);
    html+=face('end',0,-7,-length,0,0,width*2,298,'<div></div>');
    for(var sign=-1;sign<=1;sign+=2){
      var x=width*sign,angle=-90*sign,last=-180;
      for(var r=0;r<4;r++){
        var stop=r===3?length:row[r]-half;
        html+=face('wall',x,-7,-(last+stop)/2,angle,0,stop-last+1,298,'<i></i>');
        if(r===3)break;
        var n=r*2+(sign>0?1:0),pos=-row[r];
        html+=face('lintel',x,-127,pos,angle,0,2*half+1,57);
        html+=face('frame',x-sign*4,19,pos,angle,0,2*half+19,245);
        var door='<b>0'+(n+1)+'</b><span>'+rooms[n]+'</span><i></i>';
        html+=face('door'+(n===k?' fw-open':''),x,23,pos,angle,0,half*2+1,236,'<section>'+door+'</section>');
        // Both jambs and the reveal remain visible through the turn.
        if(n===k){
          for(var edge=-1;edge<=1;edge+=2)
            html+=face('jamb',x+sign*25,22,pos+edge*half,0,0,51,238);
          html+=face('step',x+sign*22,140,pos,0,90,45,half*2);
        }
        html+=face('sconce',x-sign*3,-47,pos+half+34,angle,0,47,92,'<i></i>');
        last=row[r]+half;
      }
    }
    row.forEach(function(v){
      html+=face('lamp',0,-104,-v+60,0,0,65,57,'<i></i>');
    });
    // A separate interior sits beyond the actual threshold, not on the door.
    html+=face('beyond',side*(width+146),0,z,-side*90,0,size*ratio,size,backdrop(k));
    return html;
  }
  function start(layer,k,out,rooms,backdrop,done){
    if(active||k<0||k>=rooms.length||matchMedia('(prefers-reduced-motion: reduce)').matches||
      !CSS.supports('transform-style','preserve-3d'))return false;
    var el=document.createElement('div');
    el.className='fy-passage';
    el.innerHTML='<div class="fw-camera"><div class="fw-world"></div></div><div class="fw-glass"></div>'+
      '<small>潮声公寓　／　'+(out?rooms[k]+' → 走廊':'走廊 → '+rooms[k])+'</small>'+
      '<button type="button" data-fish-action="skip">跳过</button>';
    layer.appendChild(el);
    var world=el.querySelector('.fw-world'),camera=el.firstChild;
    var side=k%2?1:-1,dist=row[k>>1],startAt=0,frame=0,clock=0;
    var h=el.clientHeight,b=el.clientWidth,f=Math.max(h*.88,b*.47);
    camera.style.perspective=f+'px';
    world.innerHTML=hall(k,rooms,backdrop,b/h,138*h/f);
    var door=world.querySelector('.fw-open section');
    var arrived=false,duration=(out?880:1230)+180*(k>>1);
    function clamp(t){return Math.max(0,Math.min(t,1));}
    function smooth(t){t=clamp(t);return t*t*(3-2*t);}
    function pose(t){
      var along=smooth(t/.71),turn=smooth((t-.29)/.46),across=smooth((t-.53)/.47);
      var forward=dist*along,travel=forward+across*(width+14);
      var x=side*((width+14)*across-10*Math.sin(Math.PI*along));
      var step=Math.sin(travel*Math.PI/68)*Math.sin(Math.PI*t);
      var yaw=90*side*turn;
      door.style.transform='rotateY('+(118*smooth((t-.47)/.31))+'deg)';
      world.style.transform='translateZ('+f+'px) rotateZ('+(step*.3)+'deg) rotateY('+yaw+'deg) translate3d('+(-x)+'px,'+(step*2.2)+'px,'+forward+'px)';
      el.style.opacity=String(.03+.95*smooth(t/.16));
    }
    function end(commit){
      if(active!==end)return;
      cancelAnimationFrame(frame);clearTimeout(clock);active=null;el.remove();
      if(commit&&!arrived)done();
    }
    function tick(now){
      // Give older WebViews two frames to raster the side walls before the turn.
      if(!startAt)startAt=now+65;
      var t=clamp((now-startAt)/duration);
      if(t>=1)return end(true);
      // Prepare the destination behind the opaque corridor before revealing it.
      if(out && !arrived && t>.54){arrived=true;done();}
      pose(out?1-t:t);
      frame=requestAnimationFrame(tick);
    }
    active=end;pose(out?1:0);frame=requestAnimationFrame(tick);
    clock=setTimeout(function(){end(true);},duration+800);
    return true;
  }
  w.FishWalk={start:start,stop:function(commit){if(!active)return false;active(commit);return true;},
    busy:function(){return !!active;}};
})(window);
