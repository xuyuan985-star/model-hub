/* First person corridor. All geometry uses cm, looking north from the duty room.
   West: lounge (south courtyard), bath (west) | East: bedroom (east), kitchen
   (north). The narrow store at the end faces north between the two wings.
   Only the lounge and kitchen have a window on the viewer's LEFT. */
(function(w){
  'use strict';
  var active=null, width=145, half=65, near=210, far=438, bend=690, end=bend+width, wing=475;
  // side -1 west, +1 east, 0 straight ahead. Same coordinates for plaques,
  // room allocation, door leaves and both directions of the camera path.
  var plan=[
    {side:-1,z:near},{side:1,z:near},{side:1,z:far},{side:0,z:end},{side:-1,z:far}
  ];
  var lens=.525;
  function face(type,x,y,z,ry,rx,a,b,content){
    return '<div class="fw-'+type+'" style="width:'+a+'px;height:'+b+'px;transform:translate3d('+x+'px,'+y+'px,'+z+'px) rotateY('+ry+'deg) rotateX('+rx+'deg) translate(-50%,-50%)">'+(content||'')+'</div>';
  }
  // Texture coordinates in the existing painted hallway, in a 1536 x 512 view
  // of the lower half of kitchen.png. Reproject the floor and wall strips once.
  // Only transforms change while walking. No canvas readbacks or WebGL context.
  var atlas, textures;
  function prepare(){
    if(textures)return;
    var sx=atlas.naturalWidth/1536,sy=atlas.naturalHeight/512/2.02,oy=atlas.naturalHeight-sy*512;
    textures={};
    function plane(name,w,h,draw){
      var c=document.createElement('canvas');c.width=w;c.height=h;
      draw(c.getContext('2d'),w,h);textures[name]=c;
    }
    plane('rug',640,900,function(ctx,w,h){
      for(var i=0;i<h;i++){
        var t=i/(h-1),scale=1/(1-.73*t);
        var y=237+73*scale,radius=111*scale;
        ctx.drawImage(atlas,(768-radius)*sx,oy+y*sy,2*radius*sx,1.3,0,i,w,1);
      }
    });
    plane('door',214,340,function(ctx,w,h){
      for(var i=0;i<w;i++){
        var t=i/(w-1);
        ctx.drawImage(atlas,(470+68*t)*sx,oy+(15+48*t)*sy,1.2,(377-72*t)*sy,i,0,1,h);
      }
    });
    plane('plaster',248,420,function(ctx,w,h){
      ctx.drawImage(atlas,273*sx,oy+1*sy,186*sx,392*sy,0,0,w,h);
    });
    plane('plain',162,420,function(ctx,w,h){
      ctx.drawImage(atlas,1084*sx,oy+1*sy,76*sx,392*sy,0,0,w,h);
    });
    plane('wood',138,232,function(ctx,w,h){
      ctx.drawImage(atlas,731*sx,oy+171*sy,76*sx,111*sy,0,0,w,h);
    });
  }
  function paintTextures(world){
    if(!atlas){
      atlas=new Image();
      atlas.src=w.FishBundle?w.FishBundle.url('assets/fish/kitchen.png'):'assets/fish/kitchen.png';
    }
    function render(){
      if(!world.isConnected||!atlas.naturalWidth)return;
      prepare();
      world.querySelectorAll('canvas').forEach(function(c){
        var tex=textures[c.dataset.tex];
        c.width=tex.width;c.height=tex.height;
        c.getContext('2d').drawImage(tex,0,0);
      });
    }
    if(atlas.complete)render();else atlas.addEventListener('load',render,{once:true});
  }
  function texture(key){return '<canvas data-tex="'+key+'"></canvas>';}
  function geometry(){
    var html='',start=-145;
    html+=face('floor',0,126,-(end+start)/2,0,90,width*2+2,end-start+2,texture('rug'));
    html+=face('ceiling',0,-153,-(end+start)/2,0,90,width*2+2,end-start+2);
    // End the right wall at the elbow, leaving a full-width opening.
    for(var side=-1;side<=1;side+=2){
      var x=side*width,last=start;
      [near,far,(side>0?bend-width:end)+half].forEach(function(z,i){
        var stop=z-half;
        html+=face('wall',x,-13.5,-(last+stop)/2,-90*side,0,stop-last+1,280,texture(i===1?'plaster':'plain'));
        last=z+half;
      });
    }
    var length=wing-width;
    html+=face('wall',length/2,-13.5,-end,0,0,wing+width+1,280,texture('plain'));
    html+=face('wall',width+length/2,-13.5,-bend+width,180,0,length+1,280,texture('plaster'));
    html+=face('floor',width+length/2,126,-bend,0,90,length+1,2*width+1,texture('rug'));
    html+=face('ceiling',width+length/2,-153,-bend,0,90,length+1,2*width+1);
    html+=face('lamp',285,-115,-bend,90,0,60,80,'<i></i>');
    plan.forEach(function(p,k){
      if(k===3){
        html+='<div class="fw-wing" style="transform-style:preserve-3d;transform:translate3d('+wing+'px,0,'+(-bend)+'px) rotateY(-90deg) translateZ('+end+'px)">';
        [-1,1].forEach(function(sign){html+=face('wall',sign*(width+half)/2,-13.5,-end,0,0,width-half+1,280,texture('plain'));});
      }
      var s=p.side,x=s*width,z=-p.z,angle=-s*90;
      html+=face('lintel',x,-125,z,angle,0,2*half+1,57);
      html+=face('frame',x-s*3,10,z+(s?0:3),angle,0,2*half+18,237);
      html+=face('door',x,14,z,angle,0,2*half+1,224,
        '<section>'+texture(s?'door':'wood')+'<i></i><span>'+w.FishRules.rooms[k]+'</span></section>');
      if(s){
        html+=face('light',s*(width-5),-35,z-half-24,angle,0,68,120,'<i></i>');
      }
      for(var edge=-1;edge<=1;edge+=2){
        html+=face('jamb',s?s*(width+19):edge*half,14,s?z+edge*half:z-19,s?0:90,0,39,224);
      }
      html+=face('step',s*(width+19),125,z-(s?0:19),angle,90,2*half,39);
      if(k===3)html+='</div>';
    });
    [308,526].forEach(function(z){
      html+=face('lamp',0,-115,-z,0,0,60,80,'<i></i>');
    });
    return html;
  }
  function mount(el){
    el.insertAdjacentHTML('afterbegin','<div class="fw-camera" aria-hidden="true"><div class="fw-world"></div></div><div class="fw-glass"></div>');
    var camera=el.firstChild,world=camera.firstChild;
    var f=el.clientWidth*lens;
    camera.style.perspective=f+'px';
    world.innerHTML=geometry();
    paintTextures(world);
    world.style.setProperty('--f',f+'px');
    el.querySelectorAll('.fw-target').forEach(function(button,k){
      var p=plan[k],offset=p.side*width*lens/p.z;
      button.style.left=(50+100*offset)+'%';
      button.classList.add(!p.side?'fw-center':p.z===near?'fw-near':'fw-far');
    });
    if(!el.closest('.fy-allot')){
      var stops=[0,62,273,535,690,855,1005], index=0;
      el.insertAdjacentHTML('beforeend','<div class="fw-walk"><button disabled>退一步</button><span>走廊入口</span><button aria-pressed="false">猫眼</button><button>向前走</button></div>');
      var nav=el.lastChild,targets=el.querySelectorAll('.fw-target');
      nav.onclick=function(e){
        if(active||e.target.tagName!=='BUTTON')return;
        if(e.target===nav.children[2]){
          var on=el.classList.toggle('fw-peeking');
          e.target.setAttribute('aria-pressed',String(on));
          e.target.textContent=on?'选门查看':'猫眼';
          return;
        }
        index+=e.target===nav.firstChild?-1:1;
        var d=el.walkDistance=stops[index];
        nav.firstChild.disabled=!index;nav.lastChild.disabled=index===stops.length-1;
        nav.children[1].textContent=['走廊入口','近门','里间','转角','右转','尽头','储藏间门外'][index];
        world.style.transform=viewAt(d);
        targets.forEach(function(b,k){
          var visible=!index || (index===1?(k===0||k===1):index===2?(k===2||k===4):index>=4&&k===3);
          b.style.visibility=visible?'':'hidden';
          b.style.left=(50+(index?(k===3?0:plan[k].side*33):100*plan[k].side*width*lens/plan[k].z))+'%';
        });
      };
    }
    // Recompute the focal length when the WebView rotates or the insets change.
    if(typeof ResizeObserver!=='undefined'){
      var observer=new ResizeObserver(function(){
        if(!el.isConnected){observer.disconnect();return;}
        var f=el.clientWidth*lens;
        camera.style.perspective=f+'px';
        world.style.setProperty('--f',f+'px');
      });
      observer.observe(el);
    }
  }
  function viewAt(d){
    var turn=Math.min(1,Math.max(0,(d-535)/155));
    return 'translateZ(var(--f)) rotateY('+(90*turn)+'deg) translate3d('+(-Math.max(0,d-bend))+'px,0,'+Math.min(bend,d)+'px)';
  }
  function start(layer,k,out,prepare,done,cue){
    if(active||!plan[k]||matchMedia('(prefers-reduced-motion: reduce)').matches||
      !CSS.supports('transform-style','preserve-3d'))return false;
    // Keep the actual room mounted behind the open doorway. On WebView 91 a
    // large, off-camera 3D child is culled until the camera is already inside.
    // Recreating the whole layer at that point left an unpainted frame.
    var body=layer.querySelector('.fy-body');
    prepare(body);
    var el=body.querySelector('.fw-scene'),world=el.querySelector('.fw-world');
    var room=body.querySelector('.fy-interiors'),leaf=world.querySelectorAll('.fw-door')[k];
    var door=leaf.firstChild,f=el.clientWidth*lens,rooms=w.FishRules.rooms;
    leaf.classList.add('fw-open');
    body.classList.add('fw-crossing');
    el.classList.remove('fw-arrive');
    el.classList.add('fy-passage');
    el.insertAdjacentHTML('beforeend','<small class="fw-destination">'+(out?rooms[k]+' → 走廊':'走廊 → '+rooms[k])+'</small>'+
      '<button type="button" data-fish-action="skip">跳过</button>');
    var side=plan[k].side,dist=plan[k].z,startAt=0,frame=0,clock=0;
    var origin=el.walkDistance||0;
    if(k===3)beats=out?[[.08,'doorHinge'],[.26,'doorLatch'],[.5,'hallStep',0],[.8,'hallStep',1]]:
      [[.1,'hallStep',1],[.38,'hallStep',0],[.6,'doorHinge'],[.77,'hallStep',1],[.97,'doorLatch']];
    var duration=(out?720:950)+(k===3?bend+wing-origin:Math.abs(dist-origin))*.72;
    world.style.transition='none';
    // Trigger by camera travel, never with independent timers. Skip dropped
    // frames instead of playing a backlog after a pause or a slow render.
    var beats=out?[[.09,'hallStep',1],[.22,'doorHinge'],[.47,'hallStep',0],[.56,'doorLatch'],[.81,'hallStep',1]]:
      [[.06,'hallStep',0],[.34,'hallStep',1],[.46,'doorHinge'],[.68,'hallStep',0],[.94,'doorLatch']];
    var beat=0;
    function clamp(t){return Math.max(0,Math.min(t,1));}
    function smooth(t){t=clamp(t);return t*t*(3-2*t);}
    function pose(t){
      var along=smooth(t/(side ? .71 : 1)),turn=smooth((t-.30)/.45),across=smooth((t-.56)/.44);
      var forward=origin+(dist-origin)*along;
      var x=side*((width+10)*across-12*Math.sin(Math.PI*along));
      var step=Math.sin((forward+Math.abs(x))*Math.PI/68)*Math.sin(Math.PI*t);
      door.style.transform='rotateY('+(108*smooth((t-.45)/.34))+'deg)';
      var approach=smooth((t-.52)/.48);
      // The camera is still walking towards the far wall after it turns.
      room.style.transform='translateX('+(-side*7*(1-approach))+'%) scale('+(.84+.16*approach)+')';
      if(k===3){
        var travel=origin+(bend+wing+10-origin)*smooth(t);
        world.style.transform=viewAt(travel);
        door.style.transform='rotateY('+(108*smooth((t-.59)/.28))+'deg)';
        return;
      }
      world.style.transform='translateZ('+f+'px) rotateZ('+(step*.34)+'deg) rotateY('+(90*side*turn)+'deg) translate3d('+(-x)+'px,'+(step*2.1)+'px,'+forward+'px)';
    }
    function finish(commit,completed){
      if(active!==finish)return;
      if(!completed&&cue)cue('stop');
      cancelAnimationFrame(frame);clearTimeout(clock);active=null;
      body.classList.remove('fw-crossing');
      if(out===commit){
        room.remove();
        leaf.classList.remove('fw-open');
        el.classList.remove('fy-passage');
        el.style.opacity=door.style.transform='';world.style.transform=origin?viewAt(origin):'';world.style.transition='';
        el.querySelector('small.fw-destination').remove();
        el.querySelector('[data-fish-action="skip"]').remove();
      }else{
        room.style.transform='';
        el.remove();
      }
      if(commit)done();
    }
    function tick(now){
      if(!startAt)startAt=now+(out?130:75);
      if(now<startAt){frame=requestAnimationFrame(tick);return;}
      el.style.opacity='.999';
      var t=clamp((now-startAt)/duration);
      if(t>=1)return finish(true,true);
      while(beat<beats.length&&beats[beat][0]<=t){
        var b=beats[beat++];
        if(cue&&t-b[0]<.15)cue(b[1],b[2]);
      }
      pose(out?1-t:t);
      frame=requestAnimationFrame(tick);
    }
    active=finish;
    el.style.opacity=out?'.01':'.999';
    pose(0);
    if(out)room.style.transform='';
    frame=requestAnimationFrame(tick);
    clock=setTimeout(function(){finish(true);},duration+800);
    return true;
  }
  w.FishWalk={mount:mount,start:start,stop:function(commit){if(!active)return false;active(commit);return true;},
    busy:function(){return !!active;}};
})(window);
