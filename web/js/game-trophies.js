/* 奖杯册只负责目标和展示。进度来自各游戏结算，卡包由 game.js 统一入账。 */
(function(w){
  'use strict';
  var games=[
    {id:'pack',name:'抽卡',color:'#6852b8',art:'pack',title:'典藏大师'},
    {id:'tycoon',name:'商业街',color:'#b24e6d',art:3,title:'不夜城'},
    {id:'brawl',name:'电子斗蛐蛐',color:'#147673',art:4,title:'擂台传奇'},
    {id:'duel',name:'对决',color:'#375dac',art:7,title:'巅峰战术家'}
  ];
  var tiers=['铜','银','金','白金'], points=[15,30,90,180];
  var icons=w.GAME_ACH.icons;
  function goals(game,s){
    var rows=[];
    function goal(key,name,desc,icon,rank,value,need){
      rows.push({id:game+'-'+key,name:name,desc:desc,icon:icon,rank:rank,have:Number(value)||0,
        need:need||1,give:[{basic:2},{sr:1},{ssr:1}][rank]});
    }
    if(game==='tycoon'){
      var shops=Object.values(s.shops||{}).filter(function(shop){return shop.owned;});
      var levels=shops.map(function(shop){return shop.level||1;});
      var districts=Object.values(s.unlockedDist||{}).filter(Boolean).length;
      goal('open','开张大吉','开设第一家店铺','flag',0,shops.length);
      goal('street','比邻而居','同时经营 3 家店铺','seed',0,shops.length,3);
      goal('star','招牌老店','任意店铺升到 10 级','star',0,Math.max.apply(null,[0].concat(levels)),10);
      goal('trip','满载而归','完成 3 次远征','rocket',1,s.expDoneCount,3);
      goal('festival','祭典之星','通过 1 次祭典考核','crown',1,s.festWinCount);
      goal('district','开疆拓土','解锁第 2 个街区','globe',1,districts,2);
      goal('levels','百级街市','所有店铺等级之和达到 100','medal',2,levels.reduce(function(n,l){return n+l;},0),100);
      goal('city','满城灯火','解锁全部 4 个街区','trophy',2,districts,4);
    }else if(game==='duel'){
      var rounds=(s.win||0)+(s.lose||0)+(s.draw||0);
      goal('match','初临战场','完成一场对决','flag',0,rounds);
      goal('win','旗开得胜','赢得第一场对决','star',0,s.win);
      goal('reaction','连锁反应','主动触发 3 次元素反应','bolt',0,s.reactions,3);
      goal('burst','蓄势待发','累计施放 5 次元素爆发','flame',1,s.bursts,5);
      goal('veteran','久经沙场','完成 10 场对决','medal',1,rounds,10);
      goal('team','全员凯旋','在三名角色都存活时获胜','shield',1,s.flawless);
      goal('master','元素共鸣','主动触发 30 次元素反应','gem',2,s.reactions,30);
      goal('champ','常胜之师','累计获胜 10 场','trophy',2,s.win,10);
    }else if(game==='brawl'){
      goal('match','开锣','选好阵容并看完一局比赛','flag',0,s.rounds);
      goal('solo','狭路相逢','看完一场单挑','bolt',0,s.solo);
      goal('team','默契搭档','看完一场双人组队赛','shield',0,s.team);
      goal('series','三局定音','完整看完一次三局积分赛','medal',1,s.series);
      goal('modes','花样擂台','体验全部 4 种比赛模式','star',1,Object.keys(s.modes||{}).length,4);
      goal('cast','全员登场','让 6 位不同的选手登上擂台','crown',1,Object.keys(s.picks||{}).length,6);
      goal('boss','以小博大','三人挑战中，挑战者击败擂主','flame',2,s.boss);
      goal('fan','前排常客','看完 20 局比赛，回放不计入','trophy',2,s.rounds,20);
    }
    return rows;
  }
  function build(g,rows,claimed,earned){
    var out={game:g,rows:rows,ready:0,done:0,xp:0,counts:[0,0,0,0]};
    function score(row){
      if(row.rank==null)row.rank=row.rar==='R'?0:row.rar==='SR'?1:2;
      row.claimed=!!row.claimed||!!claimed[row.id];
      row.done=row.claimed||!!earned[row.id]||row.have>=row.need;
      row.status=row.claimed?'claimed':row.done?'ready':'pending';
      if(row.done){
        row.have=row.need;
        out.done++;out.counts[row.rank]++;out.xp+=points[row.rank];
        if(!row.claimed)out.ready++;
      }
    }
    rows.forEach(score);
    // 抽卡包含已错过的限定条件，因此按累计数量授予白金。
    var target=g.id==='pack'?60:rows.length;
    var platinum={id:g.id+'-platinum',name:g.title,icon:'trophy',rank:3,need:target,
      desc:g.id==='pack'?'解锁 60 项抽卡成就':'解锁本游戏全部其他成就',have:out.done,give:{ur:1}};
    score(platinum);rows.push(platinum);
    return out;
  }
  function counts(count){
    return '<div class="tr-counts">'+[3,2,1,0].map(function(n){
      return '<span class="tr-r'+n+'" aria-label="'+tiers[n]+'奖杯 '+count[n]+'">'+icons.trophy+count[n]+'</span>';
    }).join('')+'</div>';
  }
  function bar(n,total){
    return '<div class="tr-bar"><i style="width:'+Math.min(100,n*100/total)+'%"></i></div>';
  }
  function art(g){
    var path=g.art==='pack'?'pack/body/pack-ssr':'px/model-0'+g.art+'-01';
    return '<span class="tr-art"><img alt="" src="assets/'+path+'.webp"></span>';
  }
  function overview(books){
    var total=0,done=0,xp=0,c=[0,0,0,0];
    var list=books.map(function(b){
      var g=b.game;
      total+=b.rows.length;done+=b.done;xp+=b.xp;
      b.counts.forEach(function(n,i){c[i]+=n;});
      return '<button class="tr-entry" data-achg="'+g.id+'" style="--tone:'+g.color+'">'+art(g)+
        '<span class="tr-main"><span class="tr-line"><strong>'+g.name+'</strong>'+
        (b.ready?'<em>'+b.ready+' 可领取</em>':'<small>'+b.xp+' XP</small>')+'</span>'+
        bar(b.done,b.rows.length)+'<span class="tr-line"><small>'+b.done+' / '+b.rows.length+' 已解锁</small>'+
        '<small>'+Math.floor(100*b.done/b.rows.length)+'%</small></span></span><i>›</i></button>';
    }).join('');
    return '<div class="tr-room"><section class="tr-hero"><div class="tr-laurel">'+icons.trophy+'</div>'+
      '<small>奖杯陈列室</small><div class="tr-num">'+xp+' <b>XP</b></div>'+counts(c)+'</section>'+
      '<div class="tr-line tr-label"><strong>游戏成就</strong><small>已解锁 '+done+' / '+total+'</small></div>'+list+'</div>';
  }
  function detail(b,filter,category,giveText,esc){
    var g=b.game;
    var html='<div class="tr-room" style="--tone:'+g.color+'"><div class="tr-head">'+
      '<button class="gp-back" data-achback aria-label="返回游戏成就"><i></i></button><strong>'+g.name+'</strong>'+
      '<button class="tr-take" data-take-game="'+g.id+'" '+(b.ready?'':'disabled')+'>一键领取'+(b.ready?' · '+b.ready:'')+'</button></div>'+
      '<section class="tr-hero tr-game">'+art(g)+'<div class="tr-main"><span class="tr-line"><strong>'+b.done+' / '+b.rows.length+' 已解锁</strong><b>'+b.xp+' XP</b></span>'+
      bar(b.done,b.rows.length)+counts(b.counts)+'</div></section>';
    var states={all:'全部',ready:'可领取',pending:'进行中',claimed:'已领取'};
    html+='<div class="tr-tabs">'+Object.keys(states).map(function(k){
      return '<button data-tfilter="'+k+'" aria-pressed="'+(k===filter)+'">'+states[k]+'</button>';
    }).join('')+'</div>';
    if(g.id==='pack'){
      html+='<div class="tr-cats">'+[{id:'',name:'所有类型'}].concat(w.GAME_ACH.groups,[{id:'fixed',name:'固定成就'},{id:'milestone',name:'里程碑'},{id:'platinum',name:'白金'}]).map(function(c){
        return '<button data-tcat="'+c.id+'" aria-pressed="'+(c.id===category)+'">'+esc(c.name)+'</button>';
      }).join('')+'</div>';
    }
    var order={ready:0,pending:1,claimed:2};
    var rows=b.rows.filter(function(r){
      return (!category||category===(r.group||'platinum'))&&(filter==='all'||r.status===filter);
    }).sort(function(a,b){return order[a.status]-order[b.status]||b.have/b.need-a.have/a.need;});
    if(!rows.length)html+='<p class="gp-empty">暂无符合条件的成就</p>';
    return html+'<div class="tr-rows">'+rows.map(function(r){
      return '<article data-row="'+esc(r.id)+'" class="tr-item tr-r'+r.rank+' '+r.status+'"><div class="tr-icon">'+(icons[r.icon]||icons.trophy)+'</div>'+
        '<div class="tr-main"><strong>'+esc(r.name)+'</strong><small>'+tiers[r.rank]+'杯 · '+points[r.rank]+' XP</small>'+
        (r.desc?'<p>'+esc(r.desc)+'</p>':'')+'<small>'+esc(giveText(r.give))+'</small>'+
        (r.done?'':bar(r.have,r.need))+'</div>'+
        (r.status==='ready'?'<button data-trophy="'+esc(r.id)+'" class="tr-take">领取</button>':
        '<small>'+(r.claimed?'已领取':r.have+' / '+r.need)+'</small>')+'</article>';
    }).join('')+'</div></div>';
  }
  // 只响应主动导航或领奖，后台数据刷新时不重播入场动画。
  function motion(page,kind,update,gained,source){
    if(!page.animate || w.matchMedia('(prefers-reduced-motion: reduce)').matches){update();return;}
    var old=page.querySelector('.tr-room'),view=page.getBoundingClientRect(),prev={};
    function visibleRows(room,visit){
      var rows=room.querySelectorAll('.tr-item');
      for(var i=0;i<rows.length;i++){
        var box=rows[i].getBoundingClientRect();
        if(box.top>view.bottom+130)break;
        if(box.bottom>view.top-130)visit(rows[i],box);
      }
    }
    var origin=source && source.getBoundingClientRect();
    if(kind==='claim' && old)visibleRows(old,function(row,box){prev[row.dataset.row]=box.top;});
    update();
    var room=page.querySelector('.tr-room');
    if(!room)return;
    var ease='cubic-bezier(.2,.75,.24,1)';
    if(kind==='claim'){
      visibleRows(room,function(row,box){
        var before=prev[row.dataset.row],dy=before==null?12:before-box.top;
        if(Math.abs(dy)<1)return;
        row.animate([{opacity:before==null ? .35 : 1,transform:'translateY('+Math.max(-115,Math.min(115,dy))+'px)'},
          {opacity:1,transform:'none'}],{duration:260,easing:ease});
      });
      var target=page.querySelector('[data-seg=pack]');
      if(!origin||!target)return;
      var dest=target.getBoundingClientRect();
      var pack=['ur','ssr','sr','basic'].find(function(k){return gained[k]>0;})||'v';
      var count=Math.min(3,Object.keys(gained).reduce(function(sum,k){return k==='v'?sum+Object.keys(gained.v).length:sum+gained[k];},0));
      var x=origin.left+origin.width/2,y=origin.top+origin.height/2;
      var dx=dest.left+dest.width/2-x,dy=Math.max(24,dest.top+dest.height/2)-y;
      for(var n=0;n<count;n++){
        var token=document.createElement('img');
        token.alt='';token.className='tr-prize';
        token.src='assets/pack/body/pack-'+pack+'.webp';
        token.style.left=x+'px';token.style.top=y+'px';
        room.appendChild(token);
        var flight=token.animate([
          {transform:'scale(.4)',opacity:0},
          {transform:'translate(-22px,-22px) rotate(-12deg)',opacity:1,offset:.21},
          {transform:'translate('+(dx*.57-18)+'px,'+(dy*.48-28)+'px) rotate(9deg)',opacity:1,offset:.62},
          {transform:'translate('+dx+'px,'+dy+'px) scale(.32)',opacity:0}
        ],{duration:520,delay:n*57,fill:'both',easing:'cubic-bezier(.29,.05,.48,1)'});
        flight.onfinish=flight.oncancel=token.remove.bind(token);
      }
      target.animate([{transform:'scale(1)'},{transform:'scale(1.12)'},{transform:'scale(1)'}],
        {duration:230,delay:410,easing:ease});
    }else if(kind==='filter'){
      room.querySelector('.tr-rows').animate([{opacity:.55,transform:'translateY(7px)'},{opacity:1,transform:'none'}],
        {duration:180,easing:ease});
    }else{
      room.animate([{opacity:.5,transform:'translateX('+(kind==='back'?-18:18)+'px)'},{opacity:1,transform:'none'}],
        {duration:230,easing:ease});
      room.querySelectorAll('.tr-bar i').forEach(function(fill){
        if(fill.closest('.tr-item'))return;
        fill.animate([{transform:'scaleX(0)'},{transform:'scaleX(1)'}],{duration:440,easing:ease});
      });
    }
  }
  w.GameTrophies={games:games,goals:goals,build:build,overview:overview,detail:detail,motion:motion};
})(window);
