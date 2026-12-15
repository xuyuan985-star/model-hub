(function(w){
  'use strict';
  var names={low:'轻快',medium:'均衡',high:'深入',max:'极致'};
  var four=['low','medium','high','max'], three=['low','medium','high'], direct=['low','high','max'];

  // Match the endpoint as well as the model. Do not add vendor parameters to unrelated APIs.
  function choices(url,model){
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
    function apply(payload){
      var list=choices(baseUrl(),payload.model);
      if(!list||cfg.localId)return;
      payload.reasoning_effort=selected(list,key(payload.model));
    }
    function paint(){
      var index=Number(slider.value), value=levels[index];
      var pct=(100*index/(levels.length-1))+'%';
      root.dataset.level=value;
      rail.style.setProperty('--at',pct);
      readout.textContent=names[value];
      slider.setAttribute('aria-valuetext',names[value]+'，第 '+(index+1)+' 档，共 '+levels.length+' 档');
      return value;
    }
    function mount(el){
      root=el;
      root.innerHTML='<span class="ef-title"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 3Q11 12 2 12Q11 12 11 21Q11 12 20 12Q11 12 11 3Z"/><path d="M19 2v5m-2.5-2.5h5"/></svg>思考</span>'+
        '<div class="ef-track"><input type="range" min="0" step="1" aria-label="思考强度">'+
          '<div class="ef-rail" aria-hidden="true"><div class="ef-fill"></div><div class="ef-dots"></div>'+
          '<i class="ef-star"></i><i class="ef-star"></i><i class="ef-star"></i><b class="ef-knob"></b></div></div>'+
        '<span class="ef-value" aria-hidden="true"></span>';
      slider=el.querySelector('input');
      rail=el.querySelector('.ef-rail');
      readout=el.querySelector('.ef-value');
      slider.addEventListener('input',function(){
        if(levels&&!slider.disabled) prefs[selectedKey]=paint();
      });
      slider.addEventListener('change',function(){
        if(!levels||slider.disabled)return;
        prefs[selectedKey]=paint();
        save();
      });
    }
    function sync(show,busy){
      var list=show&&!cfg.localId&&choices(baseUrl(),cfg.model);
      root.hidden=!list;
      slider.disabled=!!busy||!list;
      if(!list)return;
      if(levels!==list){
        levels=list;
        slider.max=String(list.length-1);
        rail.querySelector('.ef-dots').innerHTML=list.map(function(){
          return '<i></i>';
        }).join('');
      }
      selectedKey=key(cfg.model);
      slider.value=String(list.indexOf(selected(list,selectedKey)));
      paint();
    }
    return {mount:mount,sync:sync,apply:apply};
  }
  w.WorkEffort={create:create};
})(window);
