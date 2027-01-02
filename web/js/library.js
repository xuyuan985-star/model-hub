/* Game library. Existing games own their saves, overlays and back stacks. */
(function(w){
  'use strict';
  // A source-only checkout uses the bundled pixel cards and the original game covers.
  var files=new Set();
  try{files=new Set(JSON.parse(w.Native.gameAssets()));}catch(e){}
  function has(dir,names,ext){
    return names.split(' ').every(function(name){return files.has(dir+'/'+name+ext);});
  }
  var ids='deepseek qwen claude gpt gemini grok kimi glm seed doubao minimax mistral llama perplexity wenxin';
  var portraits=has('fish/roles',ids,'.jpg');
  var art=w.GamePacks={
    naiwa:has('naiwa','bubble laugh','.jpg') && has('naiwa','side hop glow','.png'),
    album:files.has('covers/last-token.jpg'),
    audio:files.has('duel/cues.js'),
    duel:portraits && has('duel','actions harbor','.png') && files.has('duel/chart.svg')
  };
  document.documentElement.classList.toggle('dl-classic',!art.duel);
  var selected=0;
  // 两个目录都在末尾登记新游戏。大厅倒序展示，切换分区时不改动原始目录。
  function newestFirst(entries){return entries.slice().reverse();}
  var games=newestFirst([
    {id:'duel', name:'对决', cover:'模型对决', genre:'对战', desc:'三人组队，掷骰打连锁', glow:'#135753', attr:'data-duel-start'},
    {id:'brawl', name:'电子斗蛐蛐', genre:'观战', desc:'街机选人，围观单挑和组队赛', glow:'#692e75', attr:'data-brawl'},
    {id:'tycoon', name:'商业街', cover:'星樱商业街', genre:'经营', desc:'开店、经营，建设你的街区', glow:'#873d39', attr:'data-tycoon'},
    {id:'pack', name:'抽卡', cover:'星海典藏', genre:'收藏', desc:'撕开卡包，收集模型角色', glow:'#374a82'},
    {id:'neon-tide', name:'潮汐航线', genre:'飞行', desc:'驾驶飞船，穿过光环，躲避障碍', glow:'#693765'}
  ]);
  function coverArt(id,title){
    var src='assets/covers/hall/'+id+'.webp';
    var cards='';
    if(id==='duel'&&art.duel){
      src='assets/duel/harbor.png';
      cards='<i></i><i></i><i></i>';
    }
    return '<span class="lib-art"><img alt="" draggable="false" src="'+src+'">'+cards+(title?'<b>'+title+'</b>':'')+'</span>';
  }
  // Web games have their own shelf. They do not participate in local saves or trophies.
  function webCovers(list){
    var esc=w.Core.esc;
    return '<p class="lib-source"><span>Hirako 制作 · tesaguridesu.com</span><span>需联网</span></p>'+
      '<div class="lib-web-grid">'+list.map(function(g){
        var id=esc(g.id), name=esc(g.name), genre=esc(g.genre);
        var cover='https://tesaguridesu.com/games/'+encodeURIComponent(g.id)+'/media/'+encodeURIComponent(g.cover);
        return '<button type="button" data-web-game="'+id+'" aria-label="进入'+name+'，'+genre+'">'+
          '<span class="lib-web-art" aria-hidden="true">'+
          '<img alt="" draggable="false" referrerpolicy="no-referrer" width="480" height="480" data-cover="'+esc(cover)+'"></span>'+
          '<span><b>'+name+'</b><small>'+genre+'</small></span></button>';
      }).join('')+'</div>';
  }
  // Only the visible web shelf requests posters. A missing image never disables the game.
  function loadPosters(){
    document.querySelectorAll('.lib-online .lib-web-art img:not([src]),.lib-online .lib-web-art.failed img')
      .forEach(function(img){
        var art=img.parentNode;
        art.classList.remove('failed');
        img.onerror=function(){art.classList.add('failed');};
        img.src=img.dataset.cover;
      });
  }
  w.addEventListener('online',loadPosters);
  function needsGameEngine(){
    // Check the running WebView. Android version alone cannot tell us its JS/Wasm support.
    return typeof Object.hasOwn!=='function' || typeof Array.prototype.at!=='function' ||
      typeof w.structuredClone!=='function' || !w.WebAssembly ||
      typeof w.WebAssembly.Exception!=='function' || typeof w.WebAssembly.Tag!=='function' ||
      !w.CSS || !w.CSS.supports('height','100dvh');
  }
  function openNeonTide(toast){
    try{
      var host=w.Native;
      if(host&&typeof host.openNeonTide==='function'){
        var opened=host.openNeonTide();
        if(opened===true)return;
        if(opened===false)return toast('暂时无法启动潮汐航线，请重试');
      }
      // Only a browser preview may navigate away. An older Android shell must keep its main WebView.
      if(!w.location.pathname.startsWith('/android_asset/')&&!/;\s*wv\b/.test(w.navigator.userAgent)&&
          !(host&&typeof host.info==='function'&&JSON.parse(host.info()||'{}').packageName)){
        return w.location.assign('assets/neon-tide/index.html');
      }
    }catch(err){}
    toast('无法启动潮汐航线，请检查灵搭版本后重试');
  }
  function show(page, launch, toast){
    if(page.querySelector('.lib-hall'))return;
    var webGames=w.Core.store.asset('web/seed/web-games.json');
    var shelves=Array.isArray(webGames)&&webGames.length?
      '<div class="lib-shelves" role="group" aria-label="游戏分区">'+
        '<button type="button" data-shelf="local" aria-pressed="true">灵搭游乐场</button>'+
        '<button type="button" data-shelf="web" aria-pressed="false">网页游戏</button></div>':
      '<span>灵搭游乐场</span>';
    page.innerHTML='<section class="lib-hall"><header><h1>游戏</h1>'+shelves+'<em></em>'+
      '</header>'+
      '<div class="lib-track" role="group" aria-label="游戏封面，左右滑动切换">'+games.map(function(g){
        return '<button type="button" data-launch="'+g.id+'" '+(g.attr||'')+' class="lib-cover lib-'+g.id+'" aria-label="进入'+g.name+'">'+
          coverArt(g.id,g.cover||g.name)+'</button>';
      }).join('')+'</div><div class="lib-nav"><button aria-label="上一个游戏" data-move="-1">'+w.LingdaIcon('arrow')+'</button>'+
      '<div aria-live="polite"><strong></strong><small></small></div><button aria-label="下一个游戏" data-move="1">'+w.LingdaIcon('arrow')+'</button></div>'+
      '<div class="lib-dots" aria-hidden="true">'+games.map(function(){return '<i></i>';}).join('')+'</div>'+
      '<div class="lib-actions"><button class="lib-start" data-start></button>'+
      '<button class="lib-friend" aria-haspopup="dialog" hidden>好友排位</button></div><section class="lib-extra" aria-label="我的收藏">'+
      [['book','抽卡图鉴','game'],['ach','成就','rank'],['reward','抽卡补给','plugin']].map(function(p){
        return '<button data-launch="'+p[0]+'">'+w.LingdaIcon(p[2])+p[1]+'</button>';
      }).join('')+'</section><section class="lib-web" aria-label="网页游戏" hidden></section></section>';
    if(w.RewardCenter)w.RewardCenter.sync();
    var box=page.firstElementChild, track=box.querySelector('.lib-track');
    var cards=Array.from(track.children), dots=box.querySelector('.lib-dots').children;
    var start=box.querySelector('[data-start]'), pending=0, touching=false;
    var shelf=box.querySelector('.lib-web'), counter=box.querySelector('header em');
    function localCount(){
      return String(selected+1).padStart(2,'0')+'  /  '+String(games.length).padStart(2,'0');
    }
    function switchShelf(button){
      if(button.getAttribute('aria-pressed')==='true')return;
      var online=button.dataset.shelf==='web';
      if(online&&!shelf.firstChild)shelf.innerHTML=webCovers(newestFirst(webGames));
      box.querySelectorAll('[data-shelf]').forEach(function(b){b.setAttribute('aria-pressed',String(b===button));});
      clearTimeout(pending);
      box.classList.toggle('lib-online',online);
      shelf.hidden=!online;
      counter.textContent=online?webGames.length+' 款':localCount();
      page.scrollTop=0;
      if(online)loadPosters();
      else center(selected,true);
    }
    function paint(i){
      if(selected!==i&&start.textContent&&box.isConnected&&w.GameSound)w.GameSound.sfx('cell',i);
      selected=i;
      cards.forEach(function(c,n){
        c.setAttribute('aria-current',String(i===n));
        dots[n].classList.toggle('active',n===i);
      });
      var game=games[i];
      box.style.setProperty('--glow',game.glow);
      counter.textContent=localCount();
      box.querySelector('.lib-nav strong').textContent=game.genre;
      box.querySelector('.lib-nav small').textContent=game.desc;
      start.innerHTML='进入'+game.name+w.LingdaIcon('arrow');
      box.querySelector('.lib-friend').hidden=!['duel','brawl'].includes(game.id);
    }
    function position(i){
      return cards[i].offsetLeft-(track.clientWidth-cards[i].offsetWidth)/2;
    }
    function center(i, instant){
      i=(i+cards.length)%cards.length;
      clearTimeout(pending);
      var left=position(i);
      if(i!==selected || !start.textContent)paint(i);
      track.scrollTo({left:left,behavior:instant||w.PageMotion.quiet()?'auto':'smooth'});
    }
    function nearest(){
      var mid=track.scrollLeft+track.clientWidth/2, gap=Infinity, best=0;
      cards.forEach(function(c,n){var d=Math.abs(mid-c.offsetLeft-c.offsetWidth/2);if(d<gap){best=n;gap=d;}});
      return best;
    }
    // Smooth navigation already selected its destination. Do not repaint
    // intermediate covers or restart their transitions during a fling.
    function settle(){
      clearTimeout(pending);
      if(touching||!box.isConnected||!shelf.hidden)return;
      var index=nearest();
      // A new touch just as a smooth scroll ends can cancel native snapping.
      // Correct only once the finger is up and scrolling has actually stopped.
      if(Math.abs(track.scrollLeft-position(index))>1)center(index,false);
      else if(index!==selected)paint(index);
    }
    function schedule(){
      clearTimeout(pending);
      if(!touching)pending=setTimeout(settle,120);
    }
    function release(e){touching=!!e.touches.length;schedule();}
    track.addEventListener('touchstart',function(){touching=true;clearTimeout(pending);},{passive:true});
    track.addEventListener('touchend',release,{passive:true});
    track.addEventListener('touchcancel',release,{passive:true});
    track.addEventListener('scroll',schedule,{passive:true});
    track.addEventListener('scrollend',function(){
      if(!touching && Math.abs(track.scrollLeft-position(nearest()))<=1)settle();
    });
    track.onkeydown=function(e){
      if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft')return;
      e.preventDefault();
      center(selected+(e.key==='ArrowRight'?1:-1));
      cards[selected].focus({preventScroll:true});
    };
    box.onclick=function(e){
      var b=e.target.closest('button');if(!b)return;
      if(b.hasAttribute('data-shelf'))return switchShelf(b);
      if(b.hasAttribute('data-web-game')){
        try{
          if(w.Native.openWebGame(b.dataset.webGame,needsGameEngine()))return;
        }catch(err){ /* A preview or older host has no game player. */ }
        toast('无法打开网页游戏，请检查灵搭版本后重试');
        return;
      }
      if(b.hasAttribute('data-move')){center(selected+Number(b.dataset.move));return;}
      if(b.classList.contains('lib-friend'))return w.GameRoomPilotView.open(games[selected].id);
      var id=b.dataset.launch||games[selected].id;
      var i=games.findIndex(function(g){return g.id===id;});
      if(i>=0)center(i,true);
      if(id==='neon-tide')return openNeonTide(toast);
      // Only an explicit user launch while a phone task is waiting can enter
      // the isolated player. Never expose the main application WebView.
      if(i>=0 && w.PhoneAgent && w.PhoneAgent.waitingForContent && w.PhoneAgent.waitingForContent()
          && w.Native && typeof w.Native.openOfflineContent==='function' && w.Native.openOfflineContent(id)===true){
        e.stopPropagation();
        return;
      }
      if(w.GameSound&&['pack','reward','book','ach'].includes(id))w.GameSound.sfx(id==='pack'?'enter':'sheet');
      launch(id);
    };
    center(selected,true);
  }
  w.GameLibrary={coverArt:coverArt,show:show,ids:games.map(function(g){return g.id;})};
})(window);
