/* 8 列 × 15 行。画格按时间查找，持帧时不重绘，隐藏后取消计时。 */
(function(w){
  'use strict';
  var motion=w.matchMedia('(prefers-reduced-motion: reduce)'),image,spec;
  var active=new Map(),timer=0,doc=document;
  // 工坊先于陪伴页加载。两个入口使用同一份已保存的皮肤设置。
  var skin='snow';
  try{if(w.Core.store.get('companion.json',{})['card:'].skin==='maid')skin='maid';}catch(ignore){}
  function setSkin(next){
    next=next==='maid'?'maid':'snow';
    if(next===skin)return;
    skin=next;
    if(image){image.onload=null;image.onerror=null;image=null;}
    active.forEach(function(s){s.frame=-1;});
    render();
  }
  var labels={idle:'眨眼',wave:'挥手',spin:'转圈',bow:'鞠躬',done:'欢呼',walk:'小跑',drag:'拎起',sleep:'打盹',thinking:'思考',working:'记录',listening:'倾听',speaking:'讲述',error:'委屈'};
  function load(){
    if(!spec)spec=w.Core.store.asset('web/seed/whale-motion.json');
    if(!image){
      image=new Image();
      image.onload=render;
      image.onerror=function(){active.forEach(function(s,c){c.hidden=true;if(s.fallback)s.fallback.hidden=false;});};
      image.src=skin==='maid'?'assets/pets/whale-motion.webp':'assets/pets/whale-snow.webp';
    }
    return spec&&image.complete&&image.naturalWidth;
  }
  function stop(c){
    active.delete(c);
    if(!active.size){clearTimeout(timer);timer=0;}
  }
  function paint(c,state,frame){
    if(state.frame===frame)return;
    var ctx=c.getContext('2d');
    if(c.width!==160||c.height!==160)c.width=c.height=160;
    ctx.clearRect(0,0,160,160);
    ctx.drawImage(image,(frame%8)*160,Math.floor(frame/8)*160,160,160,0,0,160,160);
    state.frame=frame;c.dataset.skin=skin;c.dataset.frame=String(frame);c.hidden=false;
    if(state.fallback)state.fallback.hidden=true;
  }
  function render(){
    clearTimeout(timer);timer=0;
    if(doc.hidden||!active.size||!load())return;
    var now=performance.now(),wait=Infinity;
    active.forEach(function(s,c){
      if(!c.isConnected){stop(c);return;}
      if(motion.matches){
        paint(c,s,s.name==='drag'?s.frames[s.restart]:s.preview?s.frames[Math.floor(s.frames.length/2)]:0);
        return;
      }
      var tick=Math.floor((now-s.start)*spec.fps/1000),idx=tick;
      // The gesture timer restores the current mood. If it fires a frame late,
      // keep the final pose instead of flashing the start of a second reaction.
      if(s.once&&tick>=s.frames.length){paint(c,s,s.frames[s.frames.length-1]);return;}
      if(idx>=s.frames.length)idx=s.restart+(idx-s.restart)%(s.frames.length-s.restart);
      paint(c,s,s.frames[idx]);
      var end=idx+1;
      while(end<s.frames.length&&s.frames[end]===s.frames[idx])end++;
      wait=Math.min(wait,s.start+(tick+end-idx)*1000/spec.fps-now);
    });
    if(isFinite(wait))timer=setTimeout(render,Math.max(8,Math.ceil(wait)));
  }
  function play(c,name,preview,fallback,once){
    if(!c)return;
    var old=active.get(c);
    if(old&&old.name===name&&!old.preview&&!preview)return;
    load();
    if(!spec)return;
    var frames=[],restart=0;
    // 拎起的预览和手势共用同一条时间轴，过了起手段只循环悬挂。
    var seq=preview&&name!=='drag'?[0,name]:spec.tracks[name]||spec.tracks.idle;
    for(var i=1;i<seq.length;i++){
      if(i===seq[0]+1)restart=frames.length;
      var clip=spec.clips[seq[i]];
      if(!clip)return;
      for(var j=0;j<clip.length;j+=2)for(var t=0;t<clip[j+1];t++)frames.push(clip[j]);
    }
    active.set(c,{name:name,frames:frames,start:performance.now(),restart:restart,preview:preview,once:once,fallback:fallback});
    c.dataset.clip=name;render();
    return Math.ceil(frames.length*1000/spec.fps);
  }
  function react(c,name,fallback){return play(c,name,true,fallback,true);}
  function supports(src){return /^(assets\/px\/ref-deepseek\.png|assets\/pets\/pet-idle\.webp)$/.test(src);}
  doc.addEventListener('visibilitychange',render);
  motion.addEventListener('change',render);
  w.PetMotion={skin:function(){return skin;},setSkin:setSkin,play:play,react:react,stop:stop,labels:labels,supports:supports};
})(window);
