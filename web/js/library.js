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
    duel:portraits && has('duel','actions harbor','.png') && files.has('duel/chart.svg'),
    fish:portraits && has('fish/roles',ids,'-sheet.jpg') &&
      has('fish','angry apartment bed-a bed-b bed-c bed-d bed-e bedroom busy-a busy-b busy-c busy-d busy-e costume court cushion dental entry favorites foot hands joy kitchen lounge masking props proud sly sofa-b sofa-c sofa-d sofa-e speakers steps storage tongue','.png')
  };
  document.documentElement.classList.toggle('dl-classic',!art.duel);
  var selected=0;
  var games=[
    ['pack','抽卡','撕开卡包，收集模型角色','收藏',''],
    ['tycoon','商业街','开店、经营，建设你的街区','经营','data-tycoon'],
    ['brawl','电子斗蛐蛐','街机选人，围观单挑和组队赛','观战','data-brawl'],
    ['duel','对决','三人组队，掷骰打连锁','对战','data-duel-start'],
    ['fish','寻找伪鱼','白天查验住客，夜里决定为谁开门','推理','data-fish']
  ];
  if(!art.fish)games.pop();
  var subtitles=['星海典藏','星樱商业街','电子斗蛐蛐','模型对决','寻找伪鱼'];
  var themes=['#374a82','#873d39','#692e75','#135753','#155147'];
  function labelSound(){
    var button=document.querySelector('.lib-hall [data-lib-sound]');
    if(!button)return;
    var on=!!(w.GameSound&&w.GameSound.isEnabled());
    button.setAttribute('aria-pressed',String(on));
    button.innerHTML=w.LingdaIcon('speak')+(on?'有声':'静音');
  }
  w.addEventListener('game-sound-change',labelSound);
  function show(page, launch){
    if(page.querySelector('.lib-hall'))return;
    page.innerHTML='<section class="lib-hall"><header><h1>游戏</h1><span>灵搭游乐场</span><em></em>'+
      '<button type="button" aria-label="游戏音效" data-lib-sound></button></header>'+
      '<div class="lib-track" role="group" aria-label="游戏封面，左右滑动切换">'+games.map(function(g,i){
        var src=g[0]==='fish'?'assets/fish/roles/deepseek.jpg':'assets/covers/hall/'+g[0]+'.webp';
        var cards='';
        if(g[0]==='duel'&&art.duel){
          src='assets/duel/harbor.png';
          cards='<i></i><i></i><i></i>';
        }
        return '<button type="button" data-launch="'+g[0]+'" '+g[4]+' class="lib-cover lib-'+g[0]+'" aria-label="进入'+g[1]+'">'+
          '<span class="lib-art"><img alt="" draggable="false" src="'+src+'">'+cards+'<b>'+subtitles[i]+'</b></span></button>';
      }).join('')+'</div><div class="lib-nav"><button aria-label="上一个游戏" data-move="-1">'+w.LingdaIcon('arrow')+'</button>'+
      '<div aria-live="polite"><strong></strong><small></small></div><button aria-label="下一个游戏" data-move="1">'+w.LingdaIcon('arrow')+'</button></div>'+
      '<div class="lib-dots" aria-hidden="true">'+games.map(function(){return '<i></i>';}).join('')+'</div>'+
      '<button class="lib-start" data-start></button><section class="lib-extra" aria-label="我的收藏">'+
      [['book','抽卡图鉴','game'],['ach','成就','rank'],['reward','抽卡补给','plugin']].map(function(p){
        return '<button data-launch="'+p[0]+'">'+w.LingdaIcon(p[2])+p[1]+'</button>';
      }).join('')+'</section></section>';
    labelSound();
    if(w.RewardCenter)w.RewardCenter.sync();
    var box=page.firstElementChild, track=box.querySelector('.lib-track');
    var cards=Array.from(track.children), dots=box.querySelector('.lib-dots').children;
    var start=box.querySelector('[data-start]'), pending=0, touching=false;
    function paint(i){
      if(selected!==i&&start.textContent&&box.isConnected&&w.GameSound)w.GameSound.sfx('cell',i);
      selected=i;
      cards.forEach(function(c,n){
        c.setAttribute('aria-current',String(i===n));
        dots[n].classList.toggle('active',n===i);
      });
      box.style.setProperty('--glow',themes[i]);
      box.querySelector('header em').textContent=String(i+1).padStart(2,'0')+'  /  '+String(games.length).padStart(2,'0');
      box.querySelector('.lib-nav strong').textContent=games[i][3];
      box.querySelector('.lib-nav small').textContent=games[i][2];
      start.innerHTML='进入'+games[i][1]+w.LingdaIcon('arrow');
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
      if(touching||!box.isConnected)return;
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
      if(b.hasAttribute('data-lib-sound')){
        if(w.GameSound){
          w.GameSound.setEnabled(!w.GameSound.isEnabled());
          if(w.GameSound.isEnabled())w.GameSound.sfx('confirm');
        }
        return;
      }
      if(b.hasAttribute('data-move')){center(selected+Number(b.dataset.move));return;}
      var id=b.dataset.launch||games[selected][0];
      var i=games.findIndex(function(g){return g[0]===id;});
      if(i>=0)center(i,true);
      if(w.GameSound&&['pack','reward','book','ach'].includes(id))w.GameSound.sfx(id==='pack'?'enter':'sheet');
      launch(id);
    };
    center(selected,true);
  }
  w.GameLibrary={show:show,ids:games.map(function(g){return g[0];})};
})(window);
