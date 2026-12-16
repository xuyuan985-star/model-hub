/* Test-only wallet. A server-issued request ID represents one version of an offer.
 * No local scores, files, model keys or generated user messages are accepted here. */
(function(w){
  'use strict';
  var N=w.CardSaveNative,C=w.Core;
  if(!N||!C.info||C.info.packageName!=='app.modelhub.trial.pointslab'||
     typeof N.pointsLab!=='function'||!N.pointsLab())return;
  var esc=C.esc,labels={go:'领取 Go',grant:'管理员发放',sign:'每日签到',start:'开始数字挑战',win:'凑一对成就',miss:'挑战未答对',use:'文字模型体验'};
  var ops={pointGo:'go',pointSign:'sign',pointStart:'start',pointAnswer:'answer',pointUse:'use'};
  var errors={stale_wallet:'余额或预估已更新，请先刷新。',request_conflict:'这次操作已处理，请刷新明细。',
    already_signed:'今天已签到，请刷新余额。',round_closed:'本局已结算或超时，请刷新。',round_active:'已有进行中的挑战，请先刷新。',
    tier_unavailable:'当前档位暂不可用，请刷新。',window_full:'近 5 小时用量已达上限，请稍后再试。',
    not_enough_points:'可用积分不足。',daily_game_limit:'今日挑战次数已用完。',
    price_unavailable:'暂时无法核对模型价格，已暂停使用。',budget_reserved_or_spent:'服务预算暂不可用，不会转用付费服务。',
    in_flight_limit:'上一笔体验仍在处理中，请稍后刷新。',per_minute_limit:'体验过于频繁，请稍后再试。',
    paused:'测试服务已暂停。',member_disabled:'账号暂时无法体验模型。',
    points_unavailable:'请返回应用前台再操作。',not_found:'此私有服务未开启积分试验。',slow_down:'操作过于频繁，请稍后再试。'};
  function integer(n,min){return Number.isSafeInteger(n)&&n>=(min||0);}
  function hex(t){return typeof t==='string'&&/^[a-f0-9]{32}$/.test(t);}
  function check(v){if(!v)throw Error('invalid_points');}
  // Decimal strings come directly from the server. Never round a receipt in JavaScript.
  function decimal(value){return typeof value==='string'&&/^(?:0|[1-9]\d{0,16})(?:\.\d{0,4}[1-9])?$/.test(value);}
  function entry(e){
    check(e&&integer(e.seq,1)&&Object.prototype.hasOwnProperty.call(labels,e.action)&&integer(e.at,1)&&
          ['ok','pending','unconfirmed','released'].includes(e.status)&&
          decimal(e.balance)&&decimal(e.held)&&typeof e.points==='string'&&decimal(e.points.replace(/^-/,''))&&
          (e.tokens===null||integer(e.tokens,1)));
    if(e.action!=='use') check(e.status==='ok'&&e.held==='0'&&e.points[0]!=='-'&&e.tokens===null);
    else if(e.status==='ok') check(e.points[0]==='-'&&e.points!=='-0'&&e.held==='0'&&integer(e.tokens,1));
    else check(e.points==='0'&&e.tokens===null&&(e.status==='released' ? e.held==='0':e.held!=='0'));
  }
  function entries(a) {
    check(a&&Array.isArray(a.entries)&&a.entries.length<=12&&typeof a.more==='boolean');
    var prev=Infinity;
    a.entries.forEach(function(e){entry(e);check(e.seq<prev);prev=e.seq;});
    return a.entries;
  }
  function tierInfo(obj){
    check(['Free','Go','Plus','Pro'].includes(obj.tier)&&typeof obj.claimable==='boolean'&&
          (!obj.claimable||obj.tier==='Free'));
    var win=obj.window;
    check(win&&win.seconds===18000&&decimal(win.used)&&decimal(win.spent)&&win.held===obj.held&&
          (win.limit===null||decimal(win.limit))&&typeof win.fits==='boolean'&&
          (!win.fits||win.limit!==null&&obj.estimate!==null));
    ['availableAt','nextAt'].forEach(function(name){
      check(win[name]===null||integer(win[name],obj.now+1));
    });
    check(integer(obj.achievementXp)&&Array.isArray(obj.achievements)&&obj.achievements.length<=2);
    obj.achievements.forEach(function(a,i){
      check(a&&a.id===['pair.first','pair.second'][i]&&integer(a.xp,1)&&a.day===obj.day);
    });
  }
  function plan(s,btn,blocked){
    var win=s.window;
    var msg=win.limit===null?'暂未开放本档位的积分调用。':
      win.availableAt?'预计 '+date(win.availableAt,true)+' 可再次使用':
      win.nextAt?'下笔于 '+date(win.nextAt,true)+' 恢复':
      win.held!=='0'?'已预留的积分正在核对，核对完成后更新。':
      !win.fits&&s.estimate!==null?'当前上限不足以运行示例。':'暂无窗口内消费';
    return '<section class="pw-plan" aria-label="当前档位和用量"><div class="pw-row"><div>'+
      '<span class="pw-tier" data-pt-tier>'+s.tier+'</span>'+
      '</div>'+(s.claimable?btn('pointGo','领取 Go',true,blocked):'')+'</div>'+
      '<div class="pw-row"><span>近 5 小时用量</span><b data-pt-window>'+win.used+' / '+(win.limit===null?'—':win.limit)+' 分</b></div>'+
      (Number(win.limit)>0?'<progress aria-label="近五小时用量" max="'+win.limit+'" value="'+win.used+'"></progress>':'')+
      '<small data-pt-time>'+msg+'</small></section>';
  }
  function wallet(obj) {
    check(obj&&obj.format==='points-lab-v2'&&/^\d{4}-\d\d-\d\d$/.test(obj.day)&&obj.rules&&obj.requests);
    ['starts','wins','callsToday','callsTotal','revision','now','resets'].forEach(function(n){check(integer(obj[n]));});
    ['sign','win','starts','wins','seconds'].forEach(function(n){check(integer(obj.rules[n]));});
    check(decimal(obj.balance)&&decimal(obj.held)&&obj.callsToday<=obj.callsTotal);
    ['signed','paused','pending','affordable'].forEach(function(k){check(typeof obj[k]==='boolean');});
    check(obj.estimate===null?(!obj.affordable&&!obj.requests.use):(decimal(obj.estimate)&&obj.estimate!=='0'));
    Object.keys(ops).forEach(function(k){if(k!=='pointUse'||obj.estimate!==null)check(hex(obj.requests[ops[k]]));});
    var p=obj.puzzle;
    if(p)check(hex(p.round)&&integer(p.target,1)&&integer(p.expires)&&Array.isArray(p.numbers)&&
         p.numbers.length===6&&p.numbers.every(function(n){return integer(n,1)&&n<30;}));
    if(obj.result){
      entry(obj.result);check(typeof obj.result.replay==='boolean');
      if(obj.result.action==='use'&&obj.result.status==='ok')check(typeof obj.result.response==='string');
    }
    tierInfo(obj);entries(obj);return obj;
  }
  function date(sec,seconds) {
    var d=new Date((sec+8*3600)*1000);
    return isNaN(+d)?'':d.toISOString().slice(5,seconds?19:16).replace('T',' ');
  }
  function create(call) {
    var s,choice,retry,warning,note,frozen,history,more;
    function reset(){s=null;choice=[];retry=null;warning=note='';frozen=false;history=[];more=false;}
    reset();
    function replace(obj) {
      var same=s&&s.puzzle&&obj.puzzle&&s.puzzle.round===obj.puzzle.round;
      s=wallet(obj);history=s.entries.slice();more=s.more;
      retry=null;warning='';frozen=false;
      if(!same)choice=[];
      var r=s.result;
      note=r?(r.replay?'已核对原操作，未重复记账。':'')+
        (r.status==='pending'?'体验请求仍在处理，请稍后刷新明细。':
         r.status==='unconfirmed'?'结果未确认，已预留 '+r.held+' 分，请查看明细。':
         r.status==='released'?'本次未执行，预留积分已退回。':
         r.action==='go'?'已领取 Go。':
         r.action==='sign'?'签到成功，已入账 '+r.points+' 分。':
         r.action==='win'?'达成「凑一对」成就，+'+r.points+' XP，+'+r.points+' 积分。':
         r.action==='miss'?'这两个数的和不符合目标，本局已结束。':
         r.action==='use'?'模型回复「'+r.response.slice(0,60)+'」 · 已扣 '+r.points.slice(1)+' 分，'+r.tokens+' Token。':''):'';
    }
    async function handle(op,current) {
      var next;
      if(op==='pointLoad'){
        try{
          var value=await call('points');
          if(current())replace(value);
        }catch(e){if(e.message==='session_expired')throw e;
          if(current()){warning=errors[e.message]||'当前无法核对余额。请联网后刷新，本地游戏照常使用。';frozen=true;}}
        return;
      }
      if(!s||!current())return;
      if(op==='pointHistory'){
        if(!history.length||!more)return;
        try{
          var h=await call(op,JSON.stringify({before:history[history.length-1].seq}));
          if(!current())return;
          var list=entries(h);
          check(!list.length||list[0].seq<history[history.length-1].seq);
          history=history.concat(list);more=h.more;
        }catch(e){if(e.message==='session_expired')throw e;warning='明细暂时读不到，请稍后再试。';}
        return;
      }
      if(op==='pointRetry'&&retry)next=retry;
      else if(frozen||s.paused||s.pending)return;
      else if(/^pointPick[0-5]$/.test(op)&&s.puzzle){
        var i=Number(op.slice(-1)),pos=choice.indexOf(i);
        if(pos>=0)choice.splice(pos,1);
        else if(choice.length<2)choice.push(i);
        else choice=[choice[1],i];
        return;
      }else if(Object.prototype.hasOwnProperty.call(ops,op)){
        if(op==='pointGo'&&!s.claimable)return;
        if(op==='pointUse'&&(!s.affordable||s.estimate===null||!s.window.fits))return;
        var data={requestId:s.requests[ops[op]]};
        if(op==='pointAnswer'){
          if(!s.puzzle||choice.length!==2)return;
          data.round=s.puzzle.round;data.choice=choice.slice().sort();
        }
        next={name:op,body:JSON.stringify(data)};
      }else return;
      note='';
      try {
        var updated=await call(next.name,next.body);
        if(current())replace(updated);
      }catch(e){
        if(!current())return;
        if(e.message==='session_expired')throw e;
        frozen=true;
        if(Object.prototype.hasOwnProperty.call(errors,e.message)){warning=errors[e.message];retry=null;}
        else {retry=next;warning='未收到确认。可用同一请求编号重试，或先刷新查看结果。';}
      }
    }
    function render(busy) {
      function btn(id,label,main,off,extra) {
        return '<button type="button" data-card-op="'+id+'" class="btn'+(main?' main':'')+'"'+
            (off||busy?' disabled':'')+(extra||'')+'>'+esc(label)+'</button>';
      }
      var head='<section class="point-wallet" aria-label="测试积分"><div class="pw-meta"><b>我的积分</b>'+
        btn('pointLoad','刷新')+'</div>';
      var notices=(warning?'<div class="pw-alert" role="alert">'+esc(warning)+
          (retry?btn('pointRetry','原请求重试'):'')+'</div>':'')+(note?'<p class="pw-note" role="status">'+esc(note)+'</p>':'');
      if(!s)return head+notices+'<p>使用测试账号手动参与。离线成就和游戏存档不计入积分。</p></section>';
      var r=s.rules,p=s.puzzle,blocked=frozen||s.paused||s.pending,played=s.starts>=r.starts||s.wins>=r.wins;
      var useLabel=s.pending?'正在核对':s.estimate===null||s.window.limit===null?'暂不可用':
        !s.affordable?'积分不足':s.window.fits?'运行文字示例':'已达用量上限';
      var result=head+'<div class="pw-balances"><div><span>'+(frozen?'上次余额':'可用积分')+'</span><strong data-pt-balance>'+s.balance+'</strong></div>'+
        '<div class="pw-counts"><span>今日调用 <b data-pt-today>'+s.callsToday+'</b></span>'+
        '<span>累计调用 <b data-pt-total>'+s.callsTotal+'</b></span></div></div>'+
        plan(s,btn,blocked)+
        (s.held!=='0'?'<p class="pw-note">已预留 <b data-pt-held>'+s.held+'</b> 积分，等待核对用量。</p>':'')+
        '<p class="pw-date">北京时间 '+esc(s.day)+' · 每日零点重置签到和挑战</p>'+notices+
        (s.paused?'<p class="pw-alert">服务暂停中，请稍后刷新。</p>':'')+
        '<div class="pw-row"><div><b>每日签到</b><small>每天一次 · +'+r.sign+' 分</small></div>'+
        btn('pointSign',s.signed?'已签到':'签到',!s.signed,blocked||s.signed)+'</div>';
      result+='<article class="pw-game"><div class="pw-row"><h4>凑一对</h4><b data-pt-xp>'+s.achievementXp+' XP</b></div>'+
        '<p>选两个数字凑出目标。每项成就 +'+r.win+' XP、+'+r.win+' 积分。</p>'+
        '<div class="pw-badges">'+['初试身手','再下一城'].slice(0,r.wins).map(function(name,i){
          var done=s.achievements.some(function(a){return a.id===(i?'pair.second':'pair.first');});
          return '<span data-earned="'+done+'">'+(done?'✓ ':'')+name+' · '+(i?'第二胜':'首胜')+'</span>';
        }).join('')+'</div>'+
        '<p>今日已赢 '+s.wins+' / '+r.wins+' 局 · 已玩 '+s.starts+' / '+r.starts+' 局</p>';
      if(!p)result+=btn('pointStart',played?'明天再来':'开始挑战',true,blocked||played);
      else {
        result+='<div class="pw-goal"><b>目标 <strong data-pt-target>'+p.target+'</strong></b><small>截至 '+date(p.expires,true).slice(6)+'（北京时间）</small></div>'+
          '<div class="pw-nums">'+p.numbers.map(function(n,k){
            return btn('pointPick'+k,String(n),false,blocked,' aria-pressed="'+(choice.indexOf(k)>=0)+'"');
          }).join('')+'</div>'+btn('pointAnswer','提交答案并结算',true,blocked||choice.length!==2);
      }
      result+='</article><article class="pw-model"><h4>灵搭文字体验</h4>'+
        '<p>本机模拟 · 发送一条固定测试文本</p>'+
        (s.estimate===null?'<p class="pw-alert">暂时无法核对价格，已暂停使用。</p>':
          '<div class="pw-row"><span>预计最多</span><b data-pt-estimate>'+s.estimate+' 积分</b></div>')+
        btn('pointUse',useLabel,s.affordable&&s.window.fits,blocked||!s.affordable||s.estimate===null||!s.window.fits)+'</article>';
      result+='<h4>账户明细</h4><ol class="pw-records">'+history.map(function(e){
        var change=e.status==='released'?'已退回预留':e.held!=='0'?'预留 '+e.held+' 分':
          e.points==='0'?'':(e.points[0]==='-'?'−'+e.points.slice(1):'+'+e.points)+' 分';
        return '<li data-pt-event="'+e.action+'"><span>'+labels[e.action]+
          '<small>'+date(e.at)+' · 余 '+e.balance+' 分</small></span><b>'+change+
          (e.status==='pending'?'<small>处理中</small>':e.status==='unconfirmed'?'<small>待核对</small>':
           e.tokens?'<small>'+e.tokens+' Token</small>':'')+'</b></li>';
      }).join('')+'</ol>'+(history.length?'':'<p>还没有积分流水，试试今天的签到。</p>')+
        (more?btn('pointHistory','更早的明细'):'')+
        '<details class="pw-info"><summary>哪些游戏可以领积分？</summary><p>目前只有服务端判分的「凑一对」。本地抽卡、商业街和对战继续发原有奖励，不上传分数、聊天、密钥或游戏存档。</p></details></section>';
      return result;
    }
    return {handle:handle,render:render,reset:reset};
  }
  w.PointWallet={create:create};
})(window);
