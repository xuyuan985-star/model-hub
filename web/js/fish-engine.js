/* Deterministic local rules. Save only the initial seed and accepted decisions.
 * Version 1 keeps the order of characters, signs and RNG calls stable. */
(function(w){
  'use strict';
  var roles=w.FishContent.roles, Story=w.FishStory;
  var rooms=['客厅','卧室','厨房','储藏间','浴室'];
  // V1–4 counted the corridor as room 3. Only the replay of those moves uses six slots.
  var oldRooms=[0,1,2,-1,3,4];
  var traits=[
    ['看脸','灯下的脸出现第二层轮廓'],['角色标志','标志与图鉴不符'],['专属提问','回答不符合角色习惯'],
    ['随身特征','特征与图鉴不符'],['脚','鞋履与图鉴不符'],['舌头','舌面有蓝色菱形'],
    ['口腔','口腔内有双重回声'],['肚子','腹部传出规律的电子声'],['指甲','甲面出现方格纹'],['入住记忆','记错了入住时间']
  ];
  var items=[
    ['咖啡','今日精力上限和精力各加一'],['能量饮料','补充一点精力'],['猫罐头','今晚防止住客遇害'],
    ['茶','保存一份可单独读取的进度'],['收治函','送走指定住客'],
    ['香烟','恢复精力，随后两天上限减一'],['啤酒','耗尽今日剩余精力']
  ];
  function capacity(s){
    var tired=s.day>s.rest && s.day<=s.rest+2;
    return 3+(s.day>=3?1:0)-(s.day>=6?1:0)+(s.day>=9?1:0)+(s.day>=12?1:0)+s.boost-(tired?1:0);
  }
  function residents(s){return s.queue.filter(function(g){return g.status==='in';});}
  var seats=3;
  function inRoom(s,k){return residents(s).filter(function(r){return r.room===k;});}
  function signals(g){return traits.filter(function(t,i){return (g.checked & g.flags & (1<<i))!==0;}).length;}
  function population(s){
    var inside=residents(s), real=inside.filter(function(g){return !g.fake;});
    return {real:real, fake:inside.length-real.length};
  }
  function log(s,line){s.log.unshift('第 '+s.day+(s.phase==='night'?' 夜':' 天')+'　'+line);}
  function name(g){return roles[g.id][1];}
  function end(s,reason){s.phase='end';s.result=reason;}
  function create(seed,legacy,oldPlan){
    var r=seed;
    function pick(n){r=(Math.imul(r,1664525)+1013904223)>>>0;return Math.floor(r/4294967296*n);}
    function shuffle(a){
      for(var i=a.length-1;i>0;i--){
        var j=pick(i+1),v=a[i];a[i]=a[j];a[j]=v;
      }
      return a;
    }
    var order=shuffle(roles.map(function(row,i){return i;}));
    // Suggested rooms only. Keep the original shuffle for old save files.
    var positions=shuffle([0,1,2,3,4,5]),firstFake=pick(3);
    if(!oldPlan)positions=positions.map(function(k){return oldRooms[k];}).filter(function(k){return k>=0;});
    var rest=shuffle([1,1,1,1,0,0,0,0,0,0,0,0]);
    var queue=order.map(function(id,i){
      var fake=i<3?i===firstFake:!!rest[i-3];
      var signs=shuffle([0,1,2,3,4,5,6,7,8,9]);
      var count=fake?4+pick(4):pick(3),flags=0;
      // Preserve the legacy random sequence and previous checks on import.
      if(legacy && fake && i<5 && signs.indexOf(0)>=count)signs[0]=0;
      signs.slice(0,count).forEach(function(n){flags|=1<<n;});
      // The warm answer to Claude's special question is an explicit game rule.
      if(roles[id][0]==='claude')flags=fake?flags|4:flags&~4;
      return {id:id,room:positions[i%positions.length],fake:fake,flags:flags,
        checked:0,asked:false,status:'waiting',joined:0};
    });
    return {day:1,phase:'day',next:0,energy:3,boost:0,rest:-3,sanity:4,stock:[1,1,1,1,1,0,0],
      fed:false,delivery:1,tv:0,watched:0,queue:queue,log:[],removed:0,streak:0,result:'',
      legacy:legacy,pending:[],morning:[],plot:Story.create(seed)};
  }
  function resolveRemoval(s,g){
    if(g.fake){s.streak=0;log(s,'查实伪鱼 · '+name(g));}
    else{s.streak++;s.sanity--;log(s,'误判真实住客 · '+name(g)+'，清醒 −1');}
    if(s.streak>=4)end(s,'mistakes');
    else if(!s.sanity)end(s,'sanity');
  }
  function resolvePending(s){
    while(s.pending.length && !s.result)resolveRemoval(s,s.queue[s.pending.shift()]);
    return !s.result;
  }
  function settle(s){
    var before=s.log.length;
    if(!resolvePending(s))return;
    var pop=population(s);
    if(!s.legacy && !pop.real.length && !pop.fake)return end(s,'alone');
    if(!pop.real.length || pop.fake>pop.real.length)return end(s,'overrun');
    if(pop.fake>=2 && !s.fed){
      var lost=pop.real[0];
      lost.status='lost';s.sanity--;
      log(s,name(lost)+' 夜间遇害，清醒 −1');
      pop=population(s);
      if(!s.sanity)return end(s,'sanity');
      if(pop.fake>pop.real.length)return end(s,'overrun');
    }else log(s,s.fed?'已喂猫，住客平安':'没有住客遇害');
    s.day++;s.phase='day';s.boost=0;s.fed=false;s.energy=capacity(s);
    if(s.day%3===0){
      if(s.day===12 && s.plot.suspect && residents(s).length>1){
        s.plot.inspection=true;log(s,'抽检队正在上楼。先到窗边听听救生艇上的喊话。');
      }else Story.inspect(s,log,residents);
    }
    if(!s.legacy){
      s.phase='dawn';
      s.morning=s.log.slice(0,s.log.length-before).reverse();
    }
  }
  function advance(s){
    if(s.day===14){
      if(!resolvePending(s))return;
      var p=population(s);
      if(!s.legacy && !p.real.length)return end(s,p.fake?'overrun':'alone');
      end(s,Story.ending(s,p));
    }else{
      s.phase='night';
    }
  }
  function moveFromHall(s){
    var counts=rooms.map(function(){return 0;});
    s.queue.forEach(function(g){
      g.room=oldRooms[g.room];
      if(g.room>=0 && g.status==='in')counts[g.room]++;
    });
    // Reserve real beds first. There are at most 15 visitors and exactly 15 beds.
    s.queue.forEach(function(g){
      if(g.room>=0)return;
      g.room=counts.indexOf(Math.min.apply(null,counts));
      if(g.status==='in')counts[g.room]++;
    });
  }
  function decide(s,action,oldSave,oldPlan){
    var g=s.queue[s.next];
    if(action==='press' && g.asked && !g.pressed){
      g.pressed=true;return true;
    }
    if(action==='ask' && !g.asked){
      g.asked=true;
      // At the door only one visible feature from the broadcasts can be checked.
      if(s.legacy && s.tv)g.checked=1<<(s.next%Math.min(3,s.tv));
      return true;
    }
    if(action==='deny'){
      g.status='denied';log(s,'拒绝 '+name(g));
    }else if(action==='allow'||/^allow:[0-5]$/.test(action)||(oldSave&&action==='swap')){
      var k=action.indexOf(':')<0?g.room:Number(action.slice(6)),people=inRoom(s,k);
      if(k>=(oldPlan?oldRooms:rooms).length || people.length>=seats)return false;
      if(action==='swap'){
        if(people.length!==1)return false;
        people[0].status='out';log(s,name(people[0])+' 已离开');
      }
      g.room=k;
      var room=rooms[oldPlan?oldRooms[k]:k];
      g.status='in';g.joined=s.day;log(s,'接纳 '+name(g)+(room?' · '+room:''));
    }else return false;
    s.next++;
    if(s.next>=s.day+2)settle(s);
    return true;
  }
  function known(s,j){return Number.isInteger(j) && j>=0 && j<traits.length && !!(s.watched & (1<<j));}
  // An optional visitor outside the apartment. Never reshuffle the 15 residents,
  // consume a bed, advance the night or call the main story's generator.
  function naiwa(s,action){
    var stage=s.naiwa;
    if(action==='nw:reply' && s.phase==='day' && s.day<14 && !stage){
      s.naiwa='signal';log(s,'99.9 MHz · 我学了三声蛙叫。门外约好入夜见。');
    }else if(s.phase==='night' && action==='nw:ask' && stage==='signal'){
      s.naiwa='asked';log(s,'隐藏来客 · 奶蛙。它说自己是被收音机叫醒的。');
    }else if(s.phase==='night' && stage==='asked' && (action==='nw:keep'||action==='nw:leave')){
      s.naiwa=action==='nw:keep'?'sill':'gone';
      log(s,s.naiwa==='sill'?'奶蛙留在窗外避雨。天亮去窗边看看。':'奶蛙挥了挥手，消失在雨里。');
    }else if(action==='nw:tap' && s.phase==='day' && stage==='sill'){
      s.naiwa='laugh';log(s,'窗沿留下一枚圆肚皮的雾印。收音机里再也藏不住笑声了。');
    }else return false;
    return true;
  }
  function apply(s,action){return step(s,action,false);}
  function step(s,action,oldRules,oldPlan){
    if(s.phase==='end'||typeof action!=='string'||action.length>26)return false;
    if(action.indexOf('nw:')===0)return naiwa(s,action);
    if(action.indexOf('plot:')===0)return Story.act(s,action.slice(5),log,residents);
    if(s.phase==='night')return decide(s,action,false,oldPlan);
    if(s.phase==='dawn'){
      if(action!=='wake')return false;
      s.phase='day';return true;
    }
    // One digit per current resident in queue order. Validate the whole layout
    // before changing any room, including when reading a saved arrangement.
    if(/^rooms:[0-5]+$/.test(action)){
      var inside=residents(s),layout=action.slice(6);
      if(layout.length!==inside.length)return false;
      var counts=(oldPlan?oldRooms:rooms).map(function(){return 0;});
      for(var n=0;n<layout.length;n++)if(+layout[n]>=counts.length || ++counts[layout[n]]>seats)return false;
      inside.forEach(function(g,index){g.room=Number(layout[index]);});
      return true;
    }
    if(action==='sleep'){
      if(s.plot.inspection)Story.inspect(s,log,residents);
      advance(s);return true;
    }
    if(action==='tv' || /^tv:([1-9]|10)$/.test(action)){
      var latest=Math.min(traits.length,s.day),episode=action==='tv'?latest:Number(action.slice(3));
      if(episode>latest || known(s,episode-1))return false;
      s.tv=Math.max(s.tv,episode);
      // Old broadcasts included the complete archive on one screen.
      s.watched|=oldRules?(1<<episode)-1:1<<(episode-1);
      return true;
    }
    var m=/^(supply|use|remove|send|inspect|talk):(\d{1,2})(?::(\d))?$/.exec(action);
    if(!m)return false;
    var verb=m[1],i=Number(m[2]),j=Number(m[3]);
    if((verb==='inspect')!==(m[3]!==undefined))return false;
    if(verb==='supply' && i<items.length && s.day>=s.delivery){
      s.stock[i]++;s.delivery=s.day+3;log(s,'补给送达 · '+items[i][0]);return true;
    }
    if(verb==='use' && i!==4 && s.stock[i]>0){
      if(i===0){s.boost++;s.energy++;}
      if(i===1){if(s.energy>=capacity(s))return false;s.energy++;}
      if(i===2){if(s.fed||s.day===14)return false;s.fed=true;}
      if(i===5){if(s.energy>=capacity(s)||s.day<=s.rest+2)return false;s.rest=s.day;s.energy=capacity(s);}
      if(i===6){if(!s.energy)return false;s.energy=0;}
      s.stock[i]--;log(s,'使用 '+items[i][0]);return true;
    }
    var g=s.queue[i];
    if(!g||g.status!=='in')return false;
    if(verb==='inspect' && (known(s,j)||(oldRules&&s.tv&&j<traits.length)) && !(g.checked & (1<<j)) && (s.energy>0 || Story.free(s,j))){
      g.checked|=1<<j;if(!Story.free(s,j))s.energy--;
      log(s,name(g)+' · '+traits[j][0]+' 已记录');
      return true;
    }
    if(verb==='talk' && !g.talked && s.energy>0){
      g.talked=true;s.energy--;log(s,'交谈 · '+name(g));return true;
    }
    if(verb==='send'&&s.stock[4]>0){
      s.stock[4]--;g.status='sent';log(s,'送交应急中心 · '+name(g));return true;
    }
    if(verb==='remove'){
      g.status='removed';s.removed++;
      if(s.legacy)resolveRemoval(s,g);
      else{s.pending.push(i);log(s,'清退 '+name(g)+'，等待结算');}
      return true;
    }
    return false;
  }
  function replay(record){
    if(!record || ![1,2,3,4,5].includes(record.v) || !Number.isInteger(record.seed) || record.seed<0 ||
       record.seed>4294967295 || !Array.isArray(record.moves) || record.moves.length>400)throw Error('save');
    // Reproduce legacy flags and all old moves before enabling the new dawn step.
    var cutoff=record.v===1?record.moves.length:record.legacyMoves;
    if(cutoff!=null && (!Number.isInteger(cutoff)||cutoff<0||cutoff>record.moves.length))throw Error('cutoff');
    var previous=record.v<4?record.moves.length:record.tvLegacy;
    if(previous!=null&&(!Number.isInteger(previous)||previous<0||previous>record.moves.length))throw Error('tvLegacy');
    var boundary=record.v<5?record.moves.length:record.roomLegacy;
    if(boundary!=null&&(!Number.isInteger(boundary)||boundary<0||boundary>record.moves.length))throw Error('roomLegacy');
    var s=create(record.seed,cutoff!=null,!!boundary),assigned=false;
    record.moves.forEach(function(move,k){
      if(k===cutoff)s.legacy=false;
      // Migrated records can contain old replacements before the first room choice.
      if(typeof move==='string' && /^(allow|rooms):/.test(move))assigned=true;
      if(k<boundary && move==='swap' && !assigned && s.phase==='night'){
        if(!decide(s,move,true,true))throw Error('swap');
      }else if(!step(s,move,k<previous,k<boundary))throw Error('move');
      if(k+1===boundary)moveFromHall(s);
    });
    s.legacy=false;
    return s;
  }
  w.FishRules={rooms:rooms,traits:traits,items:items,capacity:capacity,signals:signals,
    known:known,population:population,residents:residents,inRoom:inRoom,seats:seats,apply:apply,replay:replay};
})(window);
