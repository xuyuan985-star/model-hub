/* A single top-layer viewer. Opening a film never moves/reparents its decoder. */
(function(w,d) {
  'use strict';
  var active=null, canRotate=!!(w.Native&&w.Native.mediaDisplay);
  var clamp=function(n,min,max){return Math.max(min,Math.min(max,n));};
  function bars(open,rotate){
    if(canRotate)try{w.Native.mediaDisplay(open,!!rotate);}catch(_){}
  }
  function button(id,label,text){
    return '<button type="button" class="ld-'+id+'" aria-label="'+label+'">'+(text||label)+'</button>';
  }
  function enter(node,source,film){
    var state=active={box:node,source:source,film:film};
    node.classList.add('is-full');
    var bar=d.createElement('div');
    bar.className='ld-head';
    var returnLabel=source.closest('.gp-book-hd')?'返回图鉴':'返回会话';
    bar.innerHTML=button('leave',returnLabel,'‹　返回')+(canRotate?button('rotate','切换横竖屏','旋转'):'');
    node.appendChild(bar);
    bar.querySelector('.ld-leave').onclick=leave;
    if(canRotate)bar.querySelector('.ld-rotate').onclick=function(){bars(true,true);};
    node.oncancel=function(e){e.preventDefault();leave();};
    node.showModal();
    var pMa=mExtSync;mExtSync=true;try{if(w.LayerStack)w.LayerStack.attachExternal('media',node,{kind:'modal',selfMask:true,onBack:function(){leave();return true;},onClosed:function(){}});}catch(e){}finally{mExtSync=pMa;}
    bars(true);
    state.watcher=new MutationObserver(function(){if(active===state&&!node.isConnected)leave();});
    state.watcher.observe(d.body,{childList:true,subtree:true});
    return state;
  }
  var mExtSync=false;
  if(w.LayerStack&&typeof w.LayerStack.onChange==='function'&&typeof w.LayerStack.hasExternal==='function'){
    w.LayerStack.onChange(function(){
      if(mExtSync||!active||w.LayerStack.hasExternal('media'))return;
      var pM=mExtSync;mExtSync=true;
      try{leave();}finally{mExtSync=pM;}
    });
  }
  function leave(){
    if(!active)return false;
    var state=active,box=state.box;
    active=null;
    var pMd=mExtSync;mExtSync=true;try{if(w.LayerStack)w.LayerStack.detachExternal('media');}catch(e){}finally{mExtSync=pMd;}
    if(box.style)box.style.zIndex='';
    state.watcher.disconnect();
    box.oncancel=null;
    box.close();
    bars(false);
    box.classList.remove('is-full','ld-clear');
    clearTimeout(state.timer);
    if(state.film){
      state.film.removeEventListener('click',switchControls);
      box.removeEventListener('pointerdown',showControls);
      box.querySelector('.ld-head').remove();
      box.querySelector('.ld-foot').remove();
      box.open=true;
      state.film.controls=['buffer','playing'].indexOf(box.dataset.state)!==-1;
      state.spacer.remove();
    }else box.remove();
    if(state.source.isConnected)state.source.focus({preventScroll:true});
    return true;
  }
  function clock(sec){
    if(!isFinite(sec))return '--:--';
    return Math.floor(sec/60)+':'+('0'+Math.floor(sec%60)).slice(-2);
  }
  function showControls(){
    if(!active||!active.film)return;
    active.wasClear=active.box.classList.contains('ld-clear');
    clearTimeout(active.timer);
    active.box.classList.remove('ld-clear');
    if(!active.film.paused&&active.box.dataset.state==='playing'){
      active.timer=setTimeout(function(){
        if(active&&active.film&&!active.drag&&!active.film.paused)active.box.classList.add('ld-clear');
      },3200);
    }
  }
  function switchControls(){
    if(active&&!active.film.paused&&!active.wasClear){
      clearTimeout(active.timer);
      active.box.classList.add('ld-clear');
    }else showControls();
  }
  function update(v){
    if(!active||active.film!==v)return;
    var show=v.paused||active.box.dataset.state!=='playing';
    if(active.visible!==show){active.visible=show;showControls();}
    var range=active.range;
    if(!range)return;
    var text=clock(v.currentTime)+' / '+clock(v.duration);
    range.disabled=!isFinite(v.duration)||!v.duration;
    range.max=range.disabled?1:v.duration;
    if(!active.drag)range.value=v.currentTime;
    range.setAttribute('aria-valuetext',text);
    active.stamp.textContent=text;
    active.toggle.disabled=['loading','buffer'].includes(active.box.dataset.state);
    active.toggle.textContent=active.box.dataset.state==='error'?'重试':v.paused?'播放':'暂停';
    active.toggle.setAttribute('aria-label',active.toggle.textContent);
  }
  function film(b){
    var box=b.closest('.ld-player'),v=box.querySelector('video');
    var space=d.createElement('div');
    space.className=box.className;
    space.style.visibility='hidden';
    box.before(space);
    box.close();
    v.controls=false;
    var state=enter(box,b,v),foot=d.createElement('div');
    state.spacer=space;
    v.addEventListener('click',switchControls);
    box.addEventListener('pointerdown',showControls);
    foot.className='ld-foot';
    foot.innerHTML=button('toggle','播放')+'<input type="range" aria-label="视频进度" min="0" step="0.01"><output></output>';
    box.appendChild(foot);
    var range=state.range=foot.querySelector('input');
    state.stamp=foot.querySelector('output');
    state.toggle=foot.querySelector('button');
    state.toggle.onclick=function(){
      if(box.dataset.state==='idle'||box.dataset.state==='error')box.querySelector('.ld-play').click();
      else if(v.paused)v.play().catch(function(){update(v);});
      else v.pause();
    };
    range.onpointerdown=function(e){range.setPointerCapture(e.pointerId);state.drag=true;};
    range.onlostpointercapture=function(){state.drag=false;update(v);showControls();};
    range.oninput=function(){if(!range.disabled){v.currentTime=Number(range.value);update(v);}};
    update(v);
    if(box.dataset.state==='idle')state.toggle.click();
  }
  ['durationchange','timeupdate','play','pause','seeked','loadedmetadata'].forEach(function(event){
    d.addEventListener(event,function(e){update(e.target);},true);
  });
  function photo(source){
    var box=d.createElement('dialog');
    box.className='ld-photo';
    box.setAttribute('aria-label','大图查看');
    box.innerHTML='<div class="ld-canvas"><img draggable="false"></div><div class="ld-foot">'+
      button('minus','缩小','−')+button('fit','还原图片','100%')+button('plus','放大','＋')+
      '</div><button type="button" class="ld-reload" role="status" disabled>正在载入图片…</button>';
    d.body.appendChild(box);
    var state=enter(box,source,null),surface=box.querySelector('.ld-canvas'),img=surface.firstChild;
    var retry=box.querySelector('.ld-reload'),fit=box.querySelector('.ld-fit');
    var scale=1,x=0,y=0,points=new Map(),base=null,lastTap=null,down=null;
    function paint(){
      var dx=Math.max(0,(scale*img.clientWidth-surface.clientWidth)/2);
      var dy=Math.max(0,(scale*img.clientHeight-surface.clientHeight)/2);
      x=clamp(x,-dx,dx);y=clamp(y,-dy,dy);
      img.style.transform='translate3d('+x+'px,'+y+'px,0) scale('+scale+')';
      fit.textContent=Math.round(scale*100)+'%';
      box.querySelector('.ld-minus').disabled=scale<=1;
      box.querySelector('.ld-plus').disabled=scale>=6;
    }
    state.resize=paint;
    function zoom(value,cx,cy){
      var old=scale;
      scale=clamp(value,1,6);
      x=cx+(x-cx)*scale/old;
      y=cy+(y-cy)*scale/old;
      paint();
    }
    fit.onclick=function(){zoom(1,0,0);};
    box.querySelector('.ld-plus').onclick=function(){zoom(scale*1.6,0,0);};
    box.querySelector('.ld-minus').onclick=function(){zoom(scale/1.6,0,0);};
    function center(){
      var pts=Array.from(points.values()),a=pts[0],b=pts[1]||a;
      return {cx:(a.x+b.x-surface.clientWidth)/2,cy:(a.y+b.y-surface.clientHeight)/2,
        dist:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
    }
    surface.onpointerdown=function(e){
      if(e.button!==0||points.size>=2)return;
      surface.setPointerCapture(e.pointerId);
      points.set(e.pointerId,{x:e.clientX,y:e.clientY});
      base=center();
      down=points.size===1?{x:e.clientX,y:e.clientY,t:Date.now()}:null;
      if(!down)lastTap=null;
    };
    surface.onpointermove=function(e){
      if(!points.has(e.pointerId))return;
      if(down&&Math.hypot(e.clientX-down.x,e.clientY-down.y)>10)down=null;
      points.set(e.pointerId,{x:e.clientX,y:e.clientY});
      var c=center();
      x+=c.cx-base.cx;y+=c.cy-base.cy;
      zoom(scale*c.dist/base.dist,c.cx,c.cy);
      base=c;
    };
    surface.onpointerup=surface.onpointercancel=surface.onlostpointercapture=function(e){
      if(!points.delete(e.pointerId))return;
      if(down&&e.type==='pointerup'&&Date.now()-down.t<320){
        if(lastTap&&down.t-lastTap.t<330&&Math.hypot(down.x-lastTap.x,down.y-lastTap.y)<32){
          zoom(scale>1?1:2.4,base.cx,base.cy);
          lastTap=null;
        }else lastTap=down;
      }else lastTap=null;
      base=points.size?center():null;down=null;
    };
    img.alt=source.dataset.originalAlt||source.alt||'图片';
    img.onload=function(){
      box.classList.add('ld-loaded');retry.hidden=true;img.style.visibility='visible';paint();
      // Retry the failed bubble too, without rebuilding the conversation or its playing video.
      if(source.isConnected&&source.classList.contains('ld-broken')&&source.src===img.src)source.src=img.src;
    };
    img.onerror=function(){retry.disabled=false;retry.textContent='图片未能加载 · 点按重试';};
    retry.onclick=function(){retry.disabled=true;retry.textContent='正在载入图片…';img.src=source.currentSrc||source.src;};
    retry.onclick();
  }
  d.addEventListener('click',function(e){
    if(active||!e.target.closest)return;
    var b=e.target.closest('.ld-expand,[data-media-image]');
    if(!b)return;
    e.preventDefault();
    if(b.matches('.ld-expand'))film(b);else photo(b);
  });
  d.addEventListener('load',function(e){
    var el=e.target;
    if(el.matches&&el.matches('img[data-media-image].ld-broken')){
      el.classList.remove('ld-broken');
      el.alt=el.dataset.originalAlt||'图片';
      delete el.dataset.originalAlt;
    }
  },true);
  d.addEventListener('error',function(e){
    var el=e.target;
    if(el.matches&&el.matches('img[data-media-image]')){
      if(!el.classList.contains('ld-broken'))el.dataset.originalAlt=el.alt;
      el.alt='图片加载失败，点按查看或重试';
      el.classList.add('ld-broken');
    }
  },true);
  d.addEventListener('keydown',function(e){
    if(!active&&e.target.matches&&e.target.matches('[data-media-image]')&&(e.key==='Enter'||e.key===' ')){
      e.preventDefault();photo(e.target);
    }
  });
  w.addEventListener('resize',function(){if(active&&active.resize)requestAnimationFrame(active.resize);});
  w.addEventListener('pagehide',leave);
  if(w.BackDispatcher)w.BackDispatcher.register('media',function(){return leave()?true:false;},1100);
  w.LingdaMedia={update:update,close:leave};
})(window,document);
