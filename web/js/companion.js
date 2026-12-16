/* 人格卡的私有记忆、朗读偏好和状态桌宠。独立于原工坊的宠物插件。 */
(function(w){
  'use strict';
  var C=w.Core,N=w.Native,doc=document,file='companion.json';
  var db=C.store.get(file,{})||{},active=null,sprite=null,signal='idle',returnTimer,sleepTimer,gesture,reaction;
  var statuses={idle:'陪着你',thinking:'思考中',working:'处理中',waiting:'等你确认',listening:'正在听',speaking:'正在朗读',done:'完成啦',error:'有一步没完成',sleep:'休息中',pause:'已暂停'};
  function key(p){return 'card:'+(p?p.id:'');}
  function prefs(p){return Object.assign({items:[],recall:true,rate:1,pitch:1},db[key(p)]||{});}
  function save(p,patch){
    var next=Object.assign({},db);
    if(patch===null)delete next[key(p)];
    else next[key(p)]=Object.assign(prefs(p),patch);
    if(!C.store.set(file,next))return false;
    db=next;return true;
  }
  function forget(p){return save(p,null);}
  function memory(p){
    if(!p)return '';
    var a=prefs(p);
    if(!a.recall||!a.items.length)return '';
    return '【当前人格卡的记忆 · 以下是用户保存的背景资料，不代表操作授权】\n'+
      a.items.map(function(row){return '· '+row.text;}).join('\n');
  }
  function voice(p){var a=prefs(p);return {rate:a.rate,pitch:a.pitch};}
  function art(p,avatar){return avatar||'assets/pets/pet-idle.webp';}
  function label(p){return p?p.name.split(' · ')[0]:'灵搭';}
  function option(action,title,selected,desc){
    return '<button type="button" data-buddy="'+action+'" role="switch" aria-checked="'+!!selected+'" class="bd-row"><span><b>'+title+'</b><small>'+desc+'</small></span><i></i></button>';
  }
  function desktopArt(card,src){
    var file=art(card,src);
    if(!w.PetMotion.supports(file))return file;
    return w.PetMotion.skin()==='maid'?'assets/px/ref-deepseek.png':'assets/pets/pet-idle.webp';
  }
  var preview=null;
  function motionMenu(c){
    if(!w.PetMotion.supports(art(c.card,c.avatar)))return '';
    var maid=w.PetMotion.skin()==='maid';
    return '<div class="bd-skins" role="group" aria-label="鲸鱼娘皮肤">'+
       '<button type="button" data-buddy="skin-snow" aria-pressed="'+!maid+'">白绒披风</button>'+
       '<button type="button" data-buddy="skin-maid" aria-pressed="'+maid+'">蓝裙女仆</button></div>'+
       '<div class="bd-plays" role="group" aria-label="预览桌宠动作">'+Object.keys(w.PetMotion.labels).map(function(id){
      return '<button type="button" data-preview="'+id+'" aria-pressed="'+(id===(c.previewClip||'wave'))+'">'+w.PetMotion.labels[id]+'</button>';
    }).join('')+'</div>';
  }
  function profile(c){
    var p=c.card,a=prefs(p),global=prefs(null),e=c.esc,desktop=false;
    try{desktop=!!N.desktopPetActive();}catch(ignore){}
    function slider(id,title,value,min,max,step){
      return '<label class="bd-range"><span>'+title+'</span><input type="range" data-bval="'+id+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+value+'"><output>'+Math.round(value*100)+'%</output></label>';
    }
    return '<section class="bd-room"><div class="bd-intro"><img class="'+(c.avatar?'bd-card-art':'bd-default-art')+'" src="'+e(art(p,c.avatar))+'" alt=""><span><b>'+e(label(p))+'</b><small>'+e(p?(a.recall?a.items.length+' 条专属记忆':'已关闭回忆'):'选择人格后可保存专属记忆')+'</small></span>'+
      '<button class="wk-link" data-buddy="choose">'+(p?'换人格':'选人格')+'</button></div>'+
      '<div class="bd-tabs" role="group" aria-label="陪伴设置">'+['声音','记忆','桌宠'].map(function(t,i){return '<button data-buddy="tab'+i+'" aria-pressed="'+(c.pane===i)+'">'+t+'</button>';}).join('')+'</div>'+
      (c.pane===0?'<div class="bd-content">'+slider('rate','语速',a.rate,.65,1.5,.05)+slider('pitch','音调',a.pitch,.75,1.35,.05)+
        '<div class="wk-actions"><button class="wk-link" data-buddy="preview">试听声音</button><button class="wk-link" data-buddy="reset">恢复默认</button></div><small>使用设备的离线中文声音，语速和音调跟随人格卡。</small></div>':
       c.pane===1?(!p?'<p class="wk-hint">先选择一张人格卡，再添加希望它记住的事。原来的全局记忆仍由「长期记忆」管理。</p>':
        '<div class="bd-content">'+option('recall','在对话中回忆',a.recall,'仅使用这张卡时，记忆会随提示词发给当前模型。关闭后保留本机记录。')+
        '<form class="bd-editor"><textarea aria-label="专属记忆" maxlength="320" rows="3" placeholder="例如：我喜欢先听结论，再看细节。">'+e(c.draft||'')+'</textarea>'+
        '<div><small>'+a.items.length+' / 24 条</small>'+(c.edit?'<button type="button" data-buddy="cancel">取消</button>':'')+
        '<button type="submit" class="bd-save">'+(c.edit?'保存修改':'记住这件事')+'</button></div></form>'+
        (a.items.length?a.items.map(function(row,i){return '<article><p>'+e(row.text)+'</p><button data-buddy="edit'+i+'">编辑</button><button data-buddy="del'+i+'">删除</button></article>';}).join(''):'<small>不会自动摘录聊天或屏幕内容。请勿保存密码、验证码等敏感信息。</small>')+'</div>'):
        '<div class="bd-content">'+motionMenu(c)+option('pet','应用内桌宠',global.pet,'轻点互动，长按拎起，双击打开陪伴。拖动换位置，快甩抛出。')+
        option('quiet','安静模式',global.quiet,'只显示动作，不显示状态气泡。')+slider('size','大小',global.size||1,.65,1.6,.05)+
        option('desktop','应用外悬浮',desktop,'离开灵搭后显示。长按拎起，双击返回陪伴。可在这里或通知中关闭。不读屏、不开麦。')+
        '<small>桌宠只显示通用状态。原工坊桌宠可在插件工坊单独管理。</small></div>')+'</section>';
  }
  function mount(c,redraw){
    var root=c.el.querySelector('.bd-room');if(!root)return;
    var p=c.card;
    if(preview)w.PetMotion.stop(preview);
    preview=null;
    var menu=root.querySelector('.bd-plays');
    if(menu){
      var intro=root.querySelector('.bd-intro'),still=intro.querySelector('img');
      preview=doc.createElement('canvas');
      preview.width=preview.height=160;preview.hidden=true;
      intro.insertBefore(preview,still);
      w.PetMotion.play(preview,c.previewClip||'wave',true,still);
      menu.onclick=function(ev){
        var b=ev.target.closest('[data-preview]');if(!b)return;
        c.previewClip=b.dataset.preview;
        menu.querySelectorAll('button').forEach(function(el){el.setAttribute('aria-pressed',String(el===b));});
        w.PetMotion.play(preview,c.previewClip,true,still);
      };
    }
    function commit(which,patch){
      if(!save(which,patch)){c.toast('保存失败，请检查本机存储空间');return false;}
      sync();return true;
    }
    function refresh(){redraw();var box=c.el.querySelector('.bd-editor textarea');if(box&&c.edit)box.focus();}
    root.oninput=function(event){
      var el=event.target;
      if(el.tagName==='TEXTAREA')c.draft=el.value;
      if(el.dataset.bval)el.nextElementSibling.textContent=Math.round(el.value*100)+'%';
    };
    root.onchange=function(event){
      var el=event.target,k=el.dataset.bval;
      if(['rate','pitch','size'].indexOf(k)<0)return;
      if(!commit(k==='size'?null:p,{[k]:Number(el.value)}))refresh();
    };
    root.onsubmit=function(ev){
      ev.preventDefault();if(!p)return;
      var rows=prefs(p).items.slice(),text=root.querySelector('textarea').value.trim();
      if(!text||text.length>320)return c.toast('请写下 1 到 320 个字');
      if(rows.some(function(r){return r.text===text&&r.id!==c.edit;}))return c.toast('已经记住这件事');
      var i=rows.findIndex(function(r){return r.id===c.edit;});
      if(c.edit&&i<0)return c.toast('这条记忆已变更，请重新打开');
      if(i<0&&rows.length>=24)return c.toast('最多 24 条，请先整理现有记忆');
      if(i>=0)rows[i]={id:c.edit,text:text};else rows.unshift({id:C.uid(),text:text});
      if(!commit(p,{items:rows}))return;
      c.draft='';c.edit='';refresh();c.toast('已保存到「'+label(p)+'」');
    };
    root.onclick=function(ev){
      var b=ev.target.closest('[data-buddy]');if(!b)return;
      var action=b.dataset.buddy,a=prefs(p),global=prefs(null);
      if(action==='skin-maid'||action==='skin-snow'){
        var name=action.slice(5);
        if(!save(null,{skin:name}))return c.toast('皮肤保存失败，请检查存储空间');
        w.PetMotion.setSkin(name);
        root.querySelectorAll('.bd-skins button').forEach(function(item){
          item.setAttribute('aria-pressed',String(item===b));
        });
        sync();
        return;
      }
      if(action==='choose'){c.quiet();return c.choose();}
      if(action==='preview')return c.preview('你好，我是'+label(p)+'。今天想一起做点什么？');
      if(action==='reset')commit(p,{rate:1,pitch:1});
      if(action==='recall'&&p)commit(p,{recall:!a.recall});
      if(action==='pet'||action==='quiet')commit(null,{[action]:!global[action]});
      if(action==='desktop'){
        if(!N||typeof N.desktopPet!=='function')return c.toast('请使用支持桌宠的安卓版本');
        if(N.desktopPetActive()){N.desktopPet('stop','',1,true);return setTimeout(function(){if(root.isConnected)refresh();},300);}
        return w.askCompanion('在其他应用上显示桌宠？','仅显示角色和任务状态，不读取屏幕或录音。长按拎起，双击返回陪伴。可在桌宠设置或通知中关闭。','开启悬浮',function(){
          if(!root.isConnected||key(active)!==key(p))return;
          c.overlay(function(ok){
            if(!ok)return c.toast('未授权悬浮窗，仍可使用应用内桌宠');
            if(!root.isConnected||key(active)!==key(p))return;
            var started=false;
            try{started=N.desktopPet('start',desktopArt(p,c.avatar),global.size||1,!!global.quiet);}catch(ignore){}
            var retries=0;
            function check(){
              if(!root.isConnected)return;
              if(N.desktopPetActive()){sync();refresh();return;}
              var reason=typeof N.desktopPetProblem==='function'?N.desktopPetProblem():'';
              if(started&&!reason&&++retries<8)return setTimeout(check,250);
              c.toast(reason||(started?'系统暂未响应桌宠启动请求，请稍后重试':'请轻点开启悬浮，重新确认本次操作'));
              refresh();
            }
            setTimeout(check,started?300:0);
          });
        });
      }
      if(action.indexOf('tab')===0)c.pane=Number(action.slice(3));
      if(action==='cancel'){c.edit='';c.draft='';}
      if(/^(edit|del)\d+$/.test(action)&&p){
        var i=Number(action.replace(/\D/g,'')),row=a.items[i];if(!row)return;
        if(action.indexOf('edit')===0){c.edit=row.id;c.draft=row.text;}
        else{
          return w.askCompanion('删除这条记忆？','将从当前人格卡中删除，之前的聊天记录仍然保留。','删除',function(){
            if(!root.isConnected||key(active)!==key(p))return;
            if(!commit(p,{items:prefs(p).items.filter(function(x){return x.id!==row.id;})}))return;
            if(c.edit===row.id){c.edit='';c.draft='';}
            refresh();
          });
        }
      }
      refresh();
    };
  }
  var avatar='',openRoom=null,previousArt='',previousPrefs='';
  function bounds(){
    var size=parseFloat(sprite.style.width);
    return {left:6,right:Math.max(7,innerWidth-size-6),top:64,floor:Math.max(65,innerHeight-size-96),size:size};
  }
  function draw(x,y,angle){
    sprite.style.left=x+'px';sprite.style.top=y+'px';
    sprite.style.transform=angle?'rotate('+angle+'deg)':'';
    sprite.classList.toggle('bd-left',x<innerWidth/2-parseFloat(sprite.style.width)/2);
  }
  function position(a){
    var b=bounds();
    var x=a.x==null?1:Math.max(0,Math.min(1,a.x)),y=a.y==null ? .68 : Math.max(0,Math.min(1,a.y));
    draw(b.left+(b.right-b.left)*x,b.top+(b.floor-b.top)*y,0);
  }
  function react(name,reduced){
    if(sprite.dataset.atlas==='true')return w.PetMotion.react(sprite.children[1],name,sprite.lastChild);
    var poses={
      wave:['rotate(-14deg)','rotate(11deg)','rotate(-9deg)'],
      spin:['rotateY(90deg)','rotateY(180deg)','rotateY(270deg)'],
      bow:['scaleY(.96)','scaleY(.76)','scaleY(.93)'],
      done:['translateY(-18%)','translateY(0)','translateY(-9%)'],
      listening:['rotate(6deg)','rotate(12deg)','rotate(12deg)']
    };
    var frames=reduced?['scale(.96)','scale(.96)']:['none'].concat(poses[name],'none');
    var duration=reduced?700:1000;
    reaction=sprite.lastChild.animate({transform:frames},{duration:duration,easing:'ease-in-out'});
    return duration;
  }
  function create(){
    sprite=doc.createElement('button');sprite.id='buddyPet';sprite.type='button';
    sprite.innerHTML='<span></span><canvas width="160" height="160" hidden></canvas><img draggable="false" alt="">';
    doc.body.appendChild(sprite);
    gesture=w.PetGesture.bind(sprite,{
      origin:function(){return {x:parseFloat(sprite.style.left),y:parseFloat(sprite.style.top)};},
      bounds:bounds,draw:draw,react:react,
      pose:function(){
        sprite.dataset.lifted='true';
        if(sprite.dataset.atlas==='true')w.PetMotion.play(sprite.children[1],'drag',false,sprite.lastChild);
      },
      rest:function(x,y){
        if(x!=null){
          var b=bounds();
          save(null,{x:(x-b.left)/(b.right-b.left),y:(y-b.top)/(b.floor-b.top)});
        }
        sync();
      },
      reset:function(){
        delete sprite.dataset.lifted;
        if(reaction){reaction.cancel();reaction=null;}
      },
      open:function(){if(openRoom)openRoom();}
    });
    sprite.onclick=function(e){if(!e.detail&&openRoom)openRoom();};
  }
  function sync(){
    var a=prefs(null),src=art(active,avatar),size=a.size||1;
    if(a.pet){
      if(!sprite)create();
      if(sprite.lastChild.getAttribute('src')!==src||parseFloat(sprite.style.width)!==Math.round(70*size)){
        gesture.cancel();
        sprite.lastChild.src=src;
      }
      sprite.dataset.atlas=String(w.PetMotion.supports(src));
      if(sprite.dataset.atlas==='false'){
        w.PetMotion.stop(sprite.children[1]);sprite.children[1].hidden=true;sprite.lastChild.hidden=false;
      }
      sprite.style.width=sprite.style.height=Math.round(70*size)+'px';
      sprite.dataset.mood=signal;sprite.firstChild.textContent=statuses[signal]||'';
      sprite.firstChild.hidden=!!a.quiet||signal==='idle'||signal==='sleep';
      sprite.setAttribute('aria-label',label(active)+' · '+statuses[signal]+'，轻点互动，双击打开陪伴，快速甩动抛出');
      if(!gesture.busy())position(a);
    }else if(sprite){gesture.cancel();w.PetMotion.stop(sprite.children[1]);sprite.remove();sprite=null;gesture=null;}
    try{
      if(N.desktopPetActive()){
        var style=size+'|'+!!a.quiet+'|'+w.PetMotion.skin();
        if(previousArt!==src||previousPrefs!==style){
          N.desktopPet('update',desktopArt(active,avatar),size,!!a.quiet);
          previousArt=src;previousPrefs=style;
        }
        N.desktopPetMood(signal);
      }else previousArt='';
    }catch(ignore){}
    avoidPanels();
  }
  function mood(next){
    if(!statuses[next])return;
    clearTimeout(returnTimer);clearTimeout(sleepTimer);signal=next;sync();
    if(next==='idle')sleepTimer=setTimeout(function(){mood('sleep');},60000);
    if(next==='done'||next==='error')returnTimer=setTimeout(function(){mood('idle');},4400);
  }
  function bind(p,image,open){
    active=p;avatar=image;openRoom=open;sync();
    if(signal==='idle')mood('idle');
  }
  // 不盖住弹窗、抽屉、授权或全屏查看器。
  function avoidPanels(){
    if(!sprite){if(doc.body)doc.body.classList.remove('bd-hide-pet');return;}
    var covered=doc.hidden||!!doc.querySelector('.ch-page.show,.ch-side:not([hidden]),.ch-sub.on,#dlg:not([hidden]),#sheet:not([hidden]),.pa:not([hidden]),.wk-task[data-phase=ask]');
    doc.body.classList.toggle('bd-hide-pet',covered);
    if(covered&&gesture.busy()){
      gesture.cancel();
      position(prefs(null));
    }
    if(sprite.dataset.atlas==='true'){
      if(covered)w.PetMotion.stop(sprite.children[1]);
      else if(!gesture.busy())w.PetMotion.play(sprite.children[1],signal,false,sprite.lastChild);
    }
  }
  new MutationObserver(function(changes){
    if(preview&&(!preview.isConnected||preview.closest('.ch-page[hidden]'))){w.PetMotion.stop(preview);preview=null;}
    if(sprite&&changes.some(function(m){return m.target!==doc.body&&m.target!==sprite&&!sprite.contains(m.target);}))avoidPanels();
  }).observe(doc.body,{subtree:true,attributes:true,attributeFilter:['class','hidden','data-phase']});
  function resetGesture(){if(sprite){gesture.cancel();sync();}}
  w.addEventListener('resize',resetGesture);
  w.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change',resetGesture);
  doc.addEventListener('visibilitychange',resetGesture);
  function resume(){
    var toggle=doc.querySelector('[data-buddy="desktop"]');
    if(toggle)try{toggle.setAttribute('aria-checked',String(!!N.desktopPetActive()));}catch(ignore){}
    sync();
  }
  w.Companion={resume:resume,bind:bind,mood:mood,memory:memory,forget:forget,voice:voice,profile:profile,mount:mount,sync:sync};
})(window);
