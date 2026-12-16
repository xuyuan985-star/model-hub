/* Game library. Existing games own their saves, overlays and back stacks. */
(function(w){
  'use strict';
  var selected=0;
  var games=[
    ['pack','抽卡','撕开卡包，收集模型角色','收藏',''],
    ['tycoon','商业街','开店、经营，建设你的街区','经营','data-tycoon'],
    ['brawl','电子斗蛐蛐','街机选人，围观单挑和组队赛','观战','data-brawl'],
    ['duel','对决','三人组队，掷骰出牌，连锁反应','对战','data-duel-start']
  ];
  var subtitles=['星海典藏','星樱商业街','电子斗蛐蛐','模型对决'];
  var themes=['#374a82','#873d39','#692e75','#135753'];
  function show(page, launch){
    if(page.querySelector('.lib-hall'))return;
    page.innerHTML='<section class="lib-hall"><header><h1>游戏</h1><span>灵搭游乐场</span><em></em></header>'+
      '<div class="lib-track" role="group" aria-label="游戏封面，左右滑动切换">'+games.map(function(g,i){
        return '<button type="button" data-launch="'+g[0]+'" '+g[4]+' class="lib-cover lib-'+g[0]+'" aria-label="进入'+g[1]+'">'+
          '<img alt="" src="assets/covers/hall/'+g[0]+'.webp"><b>'+subtitles[i]+'</b></button>';
      }).join('')+'</div><div class="lib-nav"><button aria-label="上一个游戏" data-move="-1">'+w.LingdaIcon('arrow')+'</button>'+
      '<div aria-live="polite"><strong></strong><small></small></div><button aria-label="下一个游戏" data-move="1">'+w.LingdaIcon('arrow')+'</button></div>'+
      '<div class="lib-dots" aria-hidden="true">'+games.map(function(){return '<i></i>';}).join('')+'</div>'+
      '<button class="lib-start" data-start></button><section class="lib-extra" aria-label="我的收藏">'+
      [['book','抽卡图鉴','game'],['ach','成就','rank'],['reward','抽卡补给','plugin']].map(function(p){
        return '<button data-launch="'+p[0]+'">'+w.LingdaIcon(p[2])+p[1]+'</button>';
      }).join('')+'</section></section>';
    var box=page.firstElementChild, track=box.querySelector('.lib-track');
    var cards=Array.from(track.children), dots=box.querySelector('.lib-dots').children;
    var start=box.querySelector('[data-start]'), pending=0;
    function paint(i){
      selected=i;
      cards.forEach(function(c,n){
        c.setAttribute('aria-current',String(i===n));
        dots[n].classList.toggle('active',n===i);
      });
      box.style.setProperty('--glow',themes[i]);
      box.querySelector('header em').textContent='0'+(i+1)+'  /  04';
      box.querySelector('.lib-nav strong').textContent=games[i][3];
      box.querySelector('.lib-nav small').textContent=games[i][2];
      start.innerHTML='进入'+games[i][1]+w.LingdaIcon('arrow');
    }
    function center(i, instant){
      i=(i+cards.length)%cards.length;
      paint(i);
      var left=cards[i].offsetLeft-(track.clientWidth-cards[i].offsetWidth)/2;
      track.scrollTo({left:left,behavior:instant||w.PageMotion.quiet()?'auto':'smooth'});
    }
    function nearest(){
      var mid=track.scrollLeft+track.clientWidth/2, gap=Infinity, best=0;
      cards.forEach(function(c,n){var d=Math.abs(mid-c.offsetLeft-c.offsetWidth/2);if(d<gap){best=n;gap=d;}});
      return best;
    }
    track.addEventListener('scroll',function(){
      if(pending)return;
      pending=requestAnimationFrame(function(){
        pending=0;
        if(!box.isConnected)return;
        var index=nearest();
        if(index!==selected)paint(index);
      });
    },{passive:true});
    track.onkeydown=function(e){
      if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft')return;
      e.preventDefault();
      center(selected+(e.key==='ArrowRight'?1:-1));
      cards[selected].focus({preventScroll:true});
    };
    box.onclick=function(e){
      var b=e.target.closest('button');if(!b)return;
      if(b.hasAttribute('data-move')){center(selected+Number(b.dataset.move));return;}
      var id=b.dataset.launch||games[selected][0];
      var i=games.findIndex(function(g){return g[0]===id;});
      if(i>=0)center(i,true);
      launch(id);
    };
    center(selected,true);
  }
  w.GameLibrary={show:show};
})(window);
