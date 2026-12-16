/* Both in-app pets use viewport pixels and seconds. Keep launch tuning in sync with PetFlight. */
(function(w){
  'use strict';
  var reduced=w.matchMedia('(prefers-reduced-motion: reduce)');
  var reactions=['wave','spin','bow','done','listening'];
  function clamp(n,min,max){return Math.max(min,Math.min(max,n));}

  function bind(el,hooks){
    var touch,frame,hold,timer,previous,firstTap,reacting=false,airborne=false;
    function busy(){return !!touch||airborne||reacting;}
    function cancel(){
      clearTimeout(hold);clearTimeout(timer);cancelAnimationFrame(frame);
      var id=touch&&touch.id;
      touch=null;firstTap=null;airborne=reacting=false;
      if(id!=null&&el.hasPointerCapture(id))el.releasePointerCapture(id);
      delete el.dataset.flight;delete el.dataset.reaction;
      el.style.visibility='';
      if(hooks.reset)hooks.reset();
    }
    function land(x,y){
      cancel();
      hooks.rest(x,y);
    }
    function tap(){
      if(touch||airborne)return;
      if(hooks.open&&firstTap&&performance.now()-firstTap<320){
        land();hooks.open();return;
      }
      cancel();
      firstTap=performance.now();
      reacting=true;
      var choices=reactions.filter(function(name){return name!==previous;});
      previous=choices[Math.floor(Math.random()*choices.length)];
      el.dataset.reaction=previous;
      timer=setTimeout(function(){land();},hooks.react(previous,reduced.matches)||1000);
    }
    function launch(x,y,vx,vy,b){
      // The upward part of the throw travels vy² / (2g). Never clamp the apex.
      var h=innerHeight,g=4.2*h,impacts=0,last=performance.now();
      vx=clamp(vx*1.16,-3*h,3*h);
      vy=clamp(vy*1.16,-3.8*h,3.8*h);
      if(Math.abs(vy)<Math.abs(vx)*.25)vy=-Math.abs(vx)*.28;
      airborne=true;
      hooks.pose('flying');
      function step(now){
        // Stretch only the flight clock. Keep release thresholds and arc intact.
        var dt=(now-last)*.88/1000;
        last=now;
        // Split slow frames so impacts have the same damping at 60 and 120 Hz.
        while(dt>0){
          var t=Math.min(dt,1/120);
          dt-=t;
          x+=vx*t;y+=vy*t+g*t*t/2;vy+=g*t;
          if(x<b.left||x>b.right){x=clamp(x,b.left,b.right);vx*=-.65;}
          if(y>=b.floor&&vy>0){
            y=b.floor;
            if(impacts===2||vy<.7*h){land(x,y);return;}
            vy*=-.28;vx*=.55;impacts++;
          }
        }
        var outside=y+b.size<=0,wasOutside=el.dataset.flight==='outside';
        el.dataset.flight=outside?'outside':impacts?'bounce':vy<0?'rise':'fall';
        el.style.visibility=outside?'hidden':'';
        if(!outside||!wasOutside)hooks.draw(x,y,clamp(vx/h*9,-22,22));
        frame=requestAnimationFrame(step);
      }
      frame=requestAnimationFrame(step);
    }
    function lift(){
      if(!touch||touch.moving)return;
      touch.moving=true;firstTap=null;
      hooks.pose('drag');
    }
    el.onpointerdown=function(e){
      if(touch||!e.isPrimary||e.button!==0)return;
      var caught=airborne,stamp=firstTap;
      cancel();
      firstTap=stamp;
      el.setPointerCapture(e.pointerId);
      var origin=hooks.origin();
      touch={id:e.pointerId,origin:origin,x:origin.x,y:origin.y,b:hooks.bounds(),
        startX:e.clientX,startY:e.clientY,history:[{x:e.clientX,y:e.clientY,t:e.timeStamp}]};
      if(hooks.hold)hooks.hold();
      if(caught)lift();
      else hold=setTimeout(lift,320);
    };
    function move(e){
      var d=touch,points=d.history;
      var dx=e.clientX-d.startX,dy=e.clientY-d.startY;
      while(points.length&&e.timeStamp-points[0].t>105)points.shift();
      points.push({x:e.clientX,y:e.clientY,t:e.timeStamp});
      if(!d.moving&&Math.hypot(dx,dy)<7)return;
      lift();
      d.x=clamp(d.origin.x+dx,d.b.left,d.b.right);
      d.y=clamp(d.origin.y+dy,d.b.top,d.b.floor);
      hooks.draw(d.x,d.y,0);
    }
    el.onpointermove=function(e){if(touch&&touch.id===e.pointerId)move(e);};
    el.onpointerup=el.onpointercancel=el.onlostpointercapture=function(e){
      if(!touch||touch.id!==e.pointerId)return;
      var d=touch,up=e.type==='pointerup';
      clearTimeout(hold);
      if(up)move(e);
      touch=null;
      if(!up){land();return;}
      if(!d.moving){tap();return;}
      var p=d.history[0],dt=Math.max(20,e.timeStamp-p.t)/1000;
      var dx=e.clientX-p.x,dy=e.clientY-p.y,distance=Math.hypot(dx,dy);
      if(!reduced.matches&&distance>=16&&distance/dt>=500){
        launch(d.x,d.y,dx/dt,dy/dt,d.b);
      }else land(d.x,d.y);
    };
    return {busy:busy,cancel:cancel,tap:tap};
  }
  w.PetGesture={bind:bind};
})(window);
