(function(w){
  'use strict';
  var names={low:'轻快',medium:'均衡',high:'深入',max:'极致',xhigh:'更深入'};
  var four=['low','medium','high','max'], three=['low','medium','high'], direct=['low','high','max'];

  // Match the endpoint as well as the model. Do not add vendor parameters to unrelated APIs.
  function profile(url,model){
    if((url==='https://api.deepseek.com'||url==='https://api.deepseek.com/v1') &&
       (model==='deepseek-flash'||model==='deepseek-v4-pro'))return 'deepseek';
    if((url==='https://api.minimax.io/v1'||url==='https://api.minimaxi.com/v1') && model==='MiniMax-M4')return 'm4';
    return '';
  }
  function choices(url,model){
    if(profile(url,model)==='m4')return ['low','medium','high','xhigh','max'];
    if(url==='https://amr-link.open-design.ai/v1'){
      if(model==='deepseek-v4.1-flash-1214'||model==='deepseek-v4.1-flash-eco')return four;
      if(model==='glm-5.4')return three;
    }
    if((url==='https://api.deepseek.com'||url==='https://api.deepseek.com/v1') &&
       (model==='deepseek-flash'||model==='deepseek-v4-pro'))return direct;
    return null;
  }

  function create(cfg,baseUrl,key,save){
    var root,slider,readout,rail,levels,selectedKey;
    var prefs=cfg.efforts;
    if(!prefs||Array.isArray(prefs)||typeof prefs!=='object')prefs=cfg.efforts={};
    function selected(list,k){
      return list.includes(prefs[k])?prefs[k]:'high';
    }
    function enabled(model){
      var flags=(cfg.capabilities||{})[key(model)];
      return !flags || flags.thinking!==false;
    }
    function apply(payload){
      var list=choices(baseUrl(),payload.model);
      if(!list||cfg.localId||!enabled(payload.model))return;
      payload.reasoning_effort=selected(list,key(payload.model));
    }
    var track,thumb,fill,drag=null,frame=0,fraction=0,lastIndex=-1;
    function draw(ratio){
      var idx=Math.round(ratio*(levels.length-1));
      fill.style.transform='scaleX('+ratio+')';
      thumb.style.transform='translate3d('+(ratio*100)+'%,0,0)';
      if(idx===lastIndex)return;
      lastIndex=idx;
      root.dataset.level=levels[idx];
      readout.textContent=names[levels[idx]];
      slider.setAttribute('aria-valuetext',names[levels[idx]]+'，第 '+(idx+1)+' 档，共 '+levels.length+' 档');
    }
    function paintAt(x){
      fraction=Math.max(0,Math.min(1,(x-drag.left)/drag.width));
      if(!frame)frame=w.requestAnimationFrame(function(){frame=0;if(drag)draw(fraction);});
    }
    function settle(index,commit){
      if(frame){w.cancelAnimationFrame(frame);frame=0;}
      drag=null;
      if(!root)return;
      root.classList.remove('ef-drag');
      if(!levels)return;
      index=Math.max(0,Math.min(levels.length-1,index));
      slider.value=String(index);
      draw(index/(levels.length-1));
      if(commit&&levels[index]!==selected(levels,selectedKey)){
        prefs[selectedKey]=levels[index];
        save();
      }
    }
    function restore(){if(levels)settle(levels.indexOf(selected(levels,selectedKey)),false);}
    function unmount(){
      if(frame)w.cancelAnimationFrame(frame);
      frame=0;drag=null;lastIndex=-1;
      levels=root=slider=track=thumb=fill=rail=readout=null;
    }
    function mount(el){
      unmount();
      root=el;
      root.innerHTML='<div class="ef-head"><span class="ef-title">思考深度</span>'+
        '<span class="ef-model"></span><span class="ef-value" aria-hidden="true"></span></div>'+
        '<div class="ef-track"><input type="range" min="0" step="1" aria-label="思考强度">'+
          '<div class="ef-rail" aria-hidden="true"><div class="ef-fill"></div>'+
          '<i class="ef-star"></i><i class="ef-star"></i><i class="ef-star"></i>'+
          '<span class="ef-thumb"><b class="ef-knob"></b></span></div></div>'+
        '<div class="ef-labels" aria-hidden="true"></div>';
      slider=el.querySelector('input');
      track=el.querySelector('.ef-track');
      rail=el.querySelector('.ef-rail');
      fill=el.querySelector('.ef-fill');
      thumb=el.querySelector('.ef-thumb');
      readout=el.querySelector('.ef-value');
      // Captured pointer movement is continuous. The native range exposes only valid provider
      // values to keyboard and accessibility clients. It changes once when the drag is released.
      track.addEventListener('pointerdown',function(e){
        if(root!==el||!levels||slider.disabled||drag||!e.isPrimary||e.button!==0)return;
        var r=rail.getBoundingClientRect();
        if(!r.width)return;
        track.setPointerCapture(e.pointerId);
        drag={id:e.pointerId,left:r.left,width:r.width,key:selectedKey};
        el.classList.add('ef-drag');
        paintAt(e.clientX);
      });
      track.addEventListener('pointermove',function(e){
        if(root===el&&drag&&drag.id===e.pointerId)paintAt(e.clientX);
      });
      track.addEventListener('pointerup',function(e){
        if(root!==el||!drag||drag.id!==e.pointerId)return;
        if(slider.disabled||drag.key!==key(cfg.model)||cfg.localId){restore();return;}
        paintAt(e.clientX);
        settle(Math.round(fraction*(levels.length-1)),true);
      });
      function cancel(e){
        if(root===el&&drag&&drag.id===e.pointerId)restore();
      }
      track.addEventListener('pointercancel',cancel);
      track.addEventListener('lostpointercapture',cancel);
      slider.addEventListener('input',function(){
        if(root===el&&!drag&&levels&&!slider.disabled)draw(Number(slider.value)/(levels.length-1));
      });
      slider.addEventListener('change',function(){
        if(root===el&&!drag&&levels&&!slider.disabled)settle(Number(slider.value),true);
      });
    }
    function sync(show,busy,label){
      if(!root)return false;
      var list=show&&!cfg.localId&&enabled(cfg.model)&&choices(baseUrl(),cfg.model);
      root.hidden=!list;
      slider.disabled=!!busy||!list;
      if(!list){if(drag)restore();levels=null;return false;}
      var modelKey=key(cfg.model);
      if(drag&&modelKey===selectedKey&&!busy)return true;
      if(levels!==list){
        levels=list;
        slider.max=String(list.length-1);
        root.querySelector('.ef-labels').innerHTML=list.map(function(level){
          return '<span>'+names[level]+'</span>';
        }).join('');
      }
      selectedKey=modelKey;
      root.querySelector('.ef-model').textContent=label||cfg.model;
      lastIndex=-1;
      restore();
      return true;
    }
    return {mount:mount,unmount:unmount,sync:sync,apply:apply};
  }
  w.WorkEffort={profile:profile,create:create,supports:function(url,model){return !!choices(url,model);}};
})(window);
