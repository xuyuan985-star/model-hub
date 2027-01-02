/* 同一场游戏有两条奖励线。App 只读实战统计，领取与佩戴不写入游戏存档。 */
(function(w,d){
  'use strict';
  var C=w.Core, T=w.GameTrophies, file='app-rewards.json';
  var ranks=['铜','银','银','金','白金'], points=[15,30,30,90,180];
  // 固定的徽章 ID 与显示顺序、游戏任务 ID 分离。
  var sets={
    pack:[
      ['first','初见星光','开启第一个卡包','pack','opens',1],
      ['shelf','图鉴记录员','收集 20 种不同的卡','book','collectedCount',20],
      ['ten','寻星旅人','累计开启 30 个卡包','spark','opens',30],
      ['vault','星海收藏家','收集 100 种不同的卡','gem','collectedCount',100],
      ['atlas','群星编目师']
    ],
    tycoon:[
      ['start','初代店长','开设第一家店铺','seed','shops',1],
      ['lane','街角掌柜','同时经营 3 家店铺','flag','shops',3],
      ['voyage','远行商人','完成 3 次远征','rocket','expDoneCount',3],
      ['city','四方领主','解锁樱花至星穹的 4 个经营街区','globe','districts',4],
      ['capital','星樱大亨']
    ],
    brawl:[
      ['seat','前排观众','看完首场比赛，回放不计入','eye','rounds',1],
      ['scout','王牌星探','派出过 6 位不同选手','star','cast',6],
      ['season','擂台解说','看完一次三局积分赛','medal','series',1],
      ['master','百战见证者','看完 20 局比赛，回放不计入','flame','rounds',20],
      ['legend','传奇经纪人']
    ],
    duel:[
      ['first','入局者','完成第一场对决','card','rounds',1],
      ['chain','元素学徒','主动触发 5 次元素反应','bolt','reactions',5],
      ['guard','守阵人','全队存活时获胜一次','shield','flawless',1],
      ['victory','十胜谋士','累计赢得 10 场对决','crown','win',10],
      ['peak','星盘执棋者']
    ]
  };
  var data=C.store.get(file,null)||{};
  // 保留旧版写入的额外字段及已领记录，界面只展示当前游戏。
  var state=Object.assign({},data,{version:1,progress:data.progress||{},claimed:data.claimed||{},wearing:data.wearing||''});
  // 下架前已发放的 XP 计入总额，不再展示、佩戴或补领旧徽章。
  var archivedXp=['fish.air','fish.light','fish.verify','fish.dawn','fish.watch'].reduce(function(sum,key,i){
    return sum+(state.claimed[key]?points[i]:0);
  },0);
  var dialog,body,trail=[],current,afterClose,timer;
  function stats(id){
    if(id==='pack')return w.Game.status();
    if(id==='brawl'){
      var b=w.Game.brawlStats();
      return {rounds:b.rounds,cast:Object.keys(b.picks||{}).length,series:b.series};
    }
    if(id==='tycoon'){
      var t=w.Tycoon.state();
      return {shops:Object.values(t.shops||{}).filter(function(v){return v.owned;}).length,
        districts:T.districts(t),expDoneCount:t.expDoneCount};
    }
    if(id!=='duel')return {};
    var a=w.Duel.stats();
    a.rounds=(a.win||0)+(a.lose||0)+(a.draw||0);
    return a;
  }
  function commit(next){
    if(!C.store.set(file,next))return false;
    state=next;return true;
  }
  // 各项记录历史最佳值。重置、覆盖游戏存档不会撤回已经达成的 App 目标。
  function sync(only){
    var progress=Object.assign({},state.progress),dirty=false;
    T.games.forEach(function(g){
      if(only&&g.id!==only)return;
      var raw=stats(g.id),done=0;
      sets[g.id].forEach(function(def){
        var key=g.id+'.'+def[0],need=def[5]||sets[g.id].length-1;
        var value=def[4]?Number(raw[def[4]])||0:done;
        var have=Math.min(need,Math.max(state.claimed[key]?need:0,progress[key]||0,value));
        if(have>=need)done++;
        if(have>(progress[key]||0)){progress[key]=have;dirty=true;}
      });
    });
    var saved=!dirty||commit(Object.assign({},state,{progress:progress}));
    if(saved&&(dirty||!only))hall();
    return saved;
  }
  function book(g){
    var b={game:g,done:0,ready:0,owned:0,xp:0};
    b.rows=sets[g.id].map(function(def,i){
      var id=g.id+'.'+def[0],need=def[5]||sets[g.id].length-1,have=state.progress[id]||0;
      var taken=!!state.claimed[id],done=taken||have>=need;
      if(done)b.done++;
      if(taken){b.owned++;b.xp+=points[i];}else if(done)b.ready++;
      return {id:id,name:def[1],desc:def[2]||'达成该游戏的其余 4 枚徽章',icon:def[3]||'trophy',
        rank:i,have:have,need:need,status:taken?'claimed':done?'ready':'pending'};
    });
    return b;
  }
  function summary(){
    var s={total:0,owned:0,ready:0,xp:archivedXp};
    s.books=T.games.map(book);
    s.books.forEach(function(b){
      s.total+=b.rows.length;s.owned+=b.owned;s.ready+=b.ready;s.xp+=b.xp;
      b.rows.forEach(function(r){if(r.status==='claimed'&&r.id===state.wearing)s.worn=r;});
    });
    return s;
  }
  function medal(r){
    var icon=r?r.icon:'trophy',rank=r?[0,1,1,2,3][r.rank]:2;
    return '<span aria-hidden="true" class="rc-medal tr-r'+rank+'"><i>'+w.GAME_ACH.icons[icon]+'</i></span>';
  }
  function hall(){
    var btn=d.querySelector('.lib-extra [data-launch=ach]');
    if(!btn)return;
    var count=summary().ready;
    btn.classList.toggle('lib-rewards-ready',count>0);
    btn.setAttribute('aria-label',count?'成就，'+count+' 枚徽章可领取':'成就');
    if(count)btn.dataset.ready=String(count);
    else delete btn.dataset.ready;
  }
  function cover(g){return '<span class="rc-cover lib-'+g.id+'" aria-hidden="true">'+w.GameLibrary.coverArt(g.id)+'</span>';}
  function profile(){
    var btn=d.getElementById('mineRewards');
    if(!btn)return;
    sync();
    var s=summary();
    btn.innerHTML=medal(s.worn)+'<span><b>'+(s.worn?s.worn.name:'成就')+'</b><small>'+
      (s.worn?'成就 · 已佩戴':s.owned?'已收藏 '+s.owned+' 枚徽章 · 选择称号':'玩游戏解锁徽章和称号')+'</small></span>'+
      (s.ready?'<em>'+s.ready+' 可领</em>':'')+w.LingdaIcon('arrow');
    btn.onclick=function(){open();};
  }
  function hero(s){
    return '<section class="rc-hero">'+medal(s.worn)+'<div><small>'+(s.worn?'当前佩戴':'个人荣誉')+'</small>'+
      '<strong>'+(s.worn?s.worn.name:'徽章陈列室')+'</strong><p>已收藏 '+s.owned+' / '+s.total+'　·　'+s.xp+' XP</p></div></section>';
  }
  function wall(){
    var s=summary();
    var wallet=w.CardBackup&&w.CardBackup.openPoints?
      '<button type="button" class="rc-points" data-award-points><span><b>积分与用量</b><small>签到 · 凑一对成就 · 模型用量</small></span>'+w.LingdaIcon('arrow')+'</button>':'';
    return hero(s)+wallet+'<div class="rc-line"><b>按游戏查看</b><small>'+(s.ready?s.ready+' 枚待领取':'玩游戏解锁徽章和称号')+'</small></div>'+
      s.books.map(function(b){
        var g=b.game;
        return '<section class="rc-entry"><button data-app-game="'+g.id+'">'+cover(g)+
          '<span><b>'+g.name+'</b><small>已达成 '+b.done+' / '+b.rows.length+(b.ready?'　<em>'+b.ready+' 可领</em>':'')+'</small></span>'+
          '<i>›</i></button><button data-achg="'+g.id+'" aria-label="'+g.name+'游戏奖励">游戏奖励</button></section>';
      }).join('');
  }
  function appDetail(g){
    var b=book(g),tabs={all:'全部',ready:'可领取',pending:'进行中',claimed:'已领取'};
    var rows=b.rows.filter(function(r){return current.filter==='all'||current.filter===r.status;});
    return '<section class="rc-scene">'+cover(g)+
      '<small>徽章与称号　·　'+b.xp+' XP</small><strong>'+g.name+'</strong><p>已达成 '+b.done+' / '+b.rows.length+'　已领取 '+b.owned+'</p></section>'+
      '<button class="rc-jump" data-achg="'+g.id+'">查看本游戏的卡包奖励 <span>›</span></button>'+
      '<div class="rc-line"><b>成就徽章</b><button class="rc-take" data-app-take="'+g.id+'" '+(b.ready?'':'disabled')+'>一键领取'+(b.ready?' · '+b.ready:'')+'</button></div>'+
      '<div class="rc-tabs">'+Object.keys(tabs).map(function(k){return '<button data-app-filter="'+k+'" aria-pressed="'+(current.filter===k)+'">'+tabs[k]+'</button>';}).join('')+'</div>'+
      '<div class="rc-list">'+rows.map(function(r){
        var worn=state.wearing===r.id;
        return '<article class="rc-row '+r.status+'" data-badge="'+r.id+'">'+medal(r)+
          '<div><small>'+ranks[r.rank]+'徽章　·　'+points[r.rank]+' XP</small><b>'+r.name+'</b><p>'+r.desc+'</p></div>'+
          (r.status==='ready'?'<button class="rc-take" data-app-claim="'+r.id+'">领取</button>':
            r.status==='claimed'?'<button class="rc-wear" aria-pressed="'+!!worn+'" data-wear="'+r.id+'">'+(worn?'卸下':'佩戴')+'</button>':
            '<small>'+r.have+' / '+r.need+'</small>')+'</article>';
      }).join('')+(rows.length?'':'<p class="rc-empty">暂无符合条件的徽章</p>')+'</div>'+
      '<p class="rc-note">佩戴后，徽章和同名称号会一起显示在「我的」。</p>'+
      '<button data-rc-wall class="rc-jump">查看全部游戏成就 <span>›</span></button>';
  }
  function notify(msg){
    var el=dialog.querySelector('[role=status]');clearTimeout(timer);
    el.textContent=msg;el.hidden=false;
    timer=setTimeout(function(){el.hidden=true;},2200);
  }
  function render(){
    var g=current.game,game=current.view==='game',pos=body.scrollTop;
    // 从抽卡页直接打开时没有上级；从 成就下钻时保留徽章入口。
    var packOnly=game&&g.id==='pack'&&!trail.length;
    dialog.classList.toggle('rc-light',game);
    dialog.querySelector('h2').textContent=packOnly?'抽卡成就':game?'游戏奖励':'成就';
    body.innerHTML=game?T.detail(w.Game.rewardBook(g.id),current.filter,current.category,w.Game.giveText,C.esc,!packOnly):
      g?appDetail(g):wall();
    var selected=body.querySelector('.tr-cats [aria-pressed=true]');
    if(selected)selected.parentNode.scrollLeft=selected.offsetLeft-6;
    body.scrollTop=pos;
  }
  function display(next,back){
    current=next;
    dialog.querySelector('[role=status]').hidden=true;
    if(current.view==='game')T.motion(body,back?'back':'open',render);
    else{
      var saved=sync();render();
      if(!saved)notify('成就进度写入失败，请重试');
    }
    body.scrollTop=current.top;
    dialog.querySelector('[data-achback]').focus({preventScroll:true});
  }
  function go(view,id){
    var g=T.games.find(function(game){return game.id===id;});
    if(id&&!g)return;
    var found=trail.findIndex(function(v){return v.view===view&&v.game===g;});
    if(found!==-1){display(trail.splice(found)[0],true);return;}
    if(current){current.top=body.scrollTop;trail.push(current);}
    display({view:view,game:g,filter:'all',category:'',top:0});
  }
  var rcExtSync=false;
  if(w.LayerStack&&typeof w.LayerStack.onChange==='function'&&typeof w.LayerStack.hasExternal==='function'){
    w.LayerStack.onChange(function(){
      if(rcExtSync||!dialog||w.LayerStack.hasExternal('reward-center'))return;
      var pR2=rcExtSync;rcExtSync=true;
      try{close();}finally{rcExtSync=pR2;}
    });
  }
  function close(){
    if(!dialog)return;
    var pR=rcExtSync;rcExtSync=true;try{if(w.LayerStack)w.LayerStack.detachExternal('reward-center');}catch(e){}finally{rcExtSync=pR;}
    if(dialog.style)dialog.style.zIndex='';
    if(w.GameSound)w.GameSound.hush();
    clearTimeout(timer);
    dialog.close();dialog.remove();
    dialog=body=current=null;trail=[];
    var cb=afterClose;afterClose=null;
    if(cb)cb();
    profile();
  }
  function back(){if(trail.length)display(trail.pop(),true);else close();}
  function onClick(e){
    var b=e.target.closest('button');
    if(!b||b.disabled)return;
    var a=b.dataset,g=current.game;
    if(w.GameSound&&!(a.trophy||a.takeGame||a.appClaim||a.appTake))
      w.GameSound.sfx('achback' in a?'cancel':'nav');
    if('achback' in a)return back();
    if('rcClose' in a)return close();
    if('rcWall' in a)return go('app');
    if('awardPoints' in a&&w.CardBackup&&w.CardBackup.openPoints){close();w.CardBackup.openPoints();return;}
    if(a.appGame)return go('app',a.appGame);
    if(a.achg)return go('game',a.achg);
    if(!g)return;
    if(current.view==='game'){
      if(a.tfilter||'tcat' in a){
        if(a.tfilter)current.filter=a.tfilter;
        else current.category=a.tcat;
        T.motion(body,'filter',render);return;
      }
      if(!a.trophy&&a.takeGame!==g.id)return;
      var result=w.Game.takeRewards(g.id,a.trophy);
      if(!result)return;
      if(result.error)return notify(result.error);
      T.motion(body,'claim',render,result.gained,b);
      notify('已领取 '+result.count+' 项 · '+result.text);
      return;
    }
    if(a.appFilter){current.filter=a.appFilter;render();return;}
    var rows=book(g).rows,next=Object.assign({},state),message;
    if(a.wear){
      if(!rows.some(function(r){return r.id===a.wear&&r.status==='claimed';}))return;
      next.wearing=state.wearing===a.wear?'':a.wear;
      message=next.wearing?'徽章与称号已佩戴到「我的」':'已卸下徽章和称号';
    }else{
      var pending=rows.filter(function(r){return r.status==='ready'&&(r.id===a.appClaim||a.appTake===g.id);});
      if(!pending.length)return;
      next.claimed=Object.assign({},state.claimed);
      pending.forEach(function(r){next.claimed[r.id]=Date.now();});
      message='已获得 '+pending.length+' 组徽章与称号';
    }
    if(!commit(next)){if(w.GameSound)w.GameSound.sfx('mistake');return notify('成就保存失败，请重试');}
    if(!a.wear&&w.GameSound)w.GameSound.sfx('claim');
    hall();render();notify(message);
    if(!w.matchMedia('(prefers-reduced-motion: reduce)').matches){
      body.querySelectorAll('.rc-row.claimed').forEach(function(row){
        if(a.wear?row.dataset.badge===a.wear:pending.some(function(r){return r.id===row.dataset.badge;}))
          row.querySelector('.rc-medal').animate([{transform:'scale(.68) rotate(-25deg)'},{transform:'scale(1.2) rotate(6deg)'},{transform:'none'}],{duration:430});
      });
    }
  }
  function open(id,cb){
    if(dialog||(id&&!T.games.some(function(g){return g.id===id;})))return;
    afterClose=cb;
    dialog=d.createElement('dialog');dialog.className='rc-dialog';
    dialog.setAttribute('aria-labelledby','rcTitle');
    dialog.innerHTML='<header><button data-achback aria-label="返回">‹</button><h2 id="rcTitle"></h2><button data-rc-close aria-label="关闭">×</button></header>'+
      '<div class="rc-scroll"></div><div role="status" hidden></div>';
    d.body.appendChild(dialog);body=dialog.querySelector('.rc-scroll');
    dialog.onclick=onClick;
    dialog.oncancel=function(e){e.preventDefault();back();};
    dialog.showModal();
    var pRo=rcExtSync;rcExtSync=true;try{if(w.LayerStack)w.LayerStack.attachExternal('reward-center',dialog,{kind:'modal',selfMask:true,onBack:function(){back();return true;},onClosed:function(){}});}catch(e){}finally{rcExtSync=pRo;}
    go(id?'game':'app',id);
  }
  if(w.BackDispatcher)w.BackDispatcher.register('reward-center',function(){if(dialog){back();return true;}return false;},900);
  w.addEventListener('keydown',function(e){
    if(dialog&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();back();}
  },true);
  w.RewardCenter={sync:sync,profile:profile,claimedXp:function(){return summary().xp;},open:function(){open();},openGame:open};
  sync();profile();
})(window,document);
