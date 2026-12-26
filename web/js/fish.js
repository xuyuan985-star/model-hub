/* 寻找伪鱼 · WebView 91. All paths, portraits and optional script are local. */
(function(w,d){
  'use strict';
  var F=w.FishRules, C=w.FishContent, esc=w.Core.esc, ico=w.LingdaIcon;
  var FILE='fish.json', dir='assets/fish/';
  // The single-file browser build supplies the same assets as local Blob URLs.
  function art(path){return w.FishBundle?w.FishBundle.url(path):path;}
  var layer=null, opener=null, history=[], state=null, slot=null, blocked=false;
  var channel=0;
  var world=null, overlay=null, loading=false;
  var pending=null, preview=null, message='', audio=null, dial=885, looking=false, choices=false;
  var outcomes={signal:'真相广播',reunion:'名册重逢',seized:'被征用的门厅',tide:'化入潮声',alone:'孤立无援',clear:'平安度过十四天',remaining:'仍有伪鱼',overrun:'住客失守',sanity:'清醒耗尽',mistakes:'连续误判'};
  var statuses={in:'在屋内',denied:'拒绝',lost:'遇害',out:'离开',sent:'送检',taken:'被带走',removed:'清退'};
  var symbols={
    bed:'M2 5v15m20 0v-8a3 3 0 0 0-3-3h-8v7M2 16h20M8 11a2 2 0 1 0-4 0 2 2 0 1 0 4 0'

  };
  function icon(id){
    return symbols[id]?'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="'+symbols[id]+'"/></svg>':ico(id);
  }
  function button(cmd,html,cls,off){
    return '<button type="button" data-fish-action="'+cmd+'" class="'+(cls||'')+'"'+(off?' disabled':'')+'>'+html+'</button>';
  }
  function tip(t){return '<p class="fy-tip">'+esc(t)+'</p>';}
  function dayText(day){
    if(day>=4&&day<=10&&!F.known(state,day-1)){
      var mornings=['主持人换了身干爽的制服，低头翻找今天的通告。','玄关的门垫洇出一圈半干的水渍。','昨晚又没睡好。应急中心的人正在楼道里徘徊。','走廊尽头的空水管传来一声闷响。','客厅的电视机断断续续地响着。','应急中心的敲门声比前几次更急促。','电视信号又开始飘雪花了。'];
      return mornings[day-4]+'第 '+day+' 天的应急通告还没看。';
    }
    return C.day[day];
  }
  function story(table,key){
    var t=table==='day'?dayText(+key):C[table][key];
    return typeof t==='string'&&t?'<p class="fy-story">'+esc(t)+'</p>':'';
  }
  function num(n){return String(n).padStart(2,'0');}
  var cues={knock:'doorKnock',look:'fishLook',listen:'listen',echo:'echo',croak:'croak',
    tv:'broadcast',radio:'broadcast',inspect:'fishCheck',cancel:'cancel',mistake:'mistake',select:'cell',
    new:'enter',resume:'enter',restore:'enter',wake:'confirm',allow:'doorHinge',deny:'doorLatch',
    supply:'claim',use:'confirm',remove:'doorLatch',send:'doorLatch',rooms:'doorHinge',
    hallStep:'hallStep',doorHinge:'doorHinge',doorLatch:'doorLatch',end:'fishEnd',clear:'winner'};
  function stopSound(){
    if(audio){audio.pause();audio=null;}
    if(w.GameSound)w.GameSound.hush();
  }
  function sound(kind,tier){
    var g=w.GameSound;
    if(!slot||!slot.sound||!layer||d.hidden||!g||!g.isEnabled())return;
    var file=C.audio[kind];
    if(file && /^[a-z0-9_-]+\.(mp3|ogg|wav)$/i.test(file)){
      if(audio)audio.pause();
      audio=new Audio(dir+'audio/'+file);audio.play().catch(function(){});
    }else g.sfx(cues[kind]||'nav',tier);
  }
  w.addEventListener('game-sound-change',function(){
    if(layer&&!w.GameSound.isEnabled()&&audio){audio.pause();audio=null;}
  });
  function load(){
    slot={v:1,current:null,tea:null,sound:true};blocked=false;state=null;
    try{
      var text=w.Native.readFile(FILE);
      if(!text)return;
      var saved=JSON.parse(text);
      if(!saved||saved.v!==1||!saved.current)throw Error('version');
      state=F.replay(saved.current);
      if(saved.tea)F.replay(saved.tea);
      slot=saved;
    }catch(e){state=null;blocked=true;}
  }
  function write(next,s){
    if(blocked || !w.Core.store.set(FILE,next)){
      sound('mistake');
      message='进度未能写入，本次操作没有生效。';return false;
    }
    slot=next;state=s;
    if(w.RewardCenter)w.RewardCenter.sync('fish');
    return true;
  }
  // Only count accepted, replayable moves. A replay or a tea restore is never
  // an extra event. Do not expose hidden identities or future story flags.
  function achievementStats(){
    var best={};
    try{
      var saved=layer&&slot&&!blocked?slot:w.Core.store.get(FILE,null);
      if(!saved||saved.v!==1||!saved.current)return best;
      [saved.current,saved.tea].forEach(function(record){
        if(!record)return;
        var run=layer&&saved===slot&&record===slot.current?state:F.replay(record);
        var values={broadcasts:F.traits.filter(function(_,i){return F.known(run,i);}).length,
          asked:run.queue.filter(function(g){return g.asked;}).length,
          admitted:run.queue.filter(function(g){return g.joined>0;}).length,
          checks:record.moves.filter(function(cmd){return /^inspect:/.test(cmd);}).length,
          day:run.day,ending:run.result?1:0};
        Object.keys(values).forEach(function(k){best[k]=Math.max(best[k]||0,values[k]);});
      });
    }catch(_){/* Leave unreadable local saves untouched. */}
    return best;
  }
  function begin(record){
    var next={v:1,current:record,tea:slot.tea,sound:slot.sound};
    if(write(next,F.replay(record))){history=['main'];dial=885;looking=false;}
  }
  function commit(cmd){
    var s=JSON.parse(JSON.stringify(state));
    if(!F.apply(s,cmd))return false;
    var moves=slot.current.moves;
    var boundary=slot.current.v<5?moves.length:slot.current.roomLegacy;
    // Consecutive room edits describe the same group; keep only the final plan.
    if(cmd.indexOf('rooms:')===0 && moves.length>(boundary||0) && /^rooms:/.test(moves[moves.length-1]))moves=moves.slice(0,-1);
    var rec={v:5,seed:slot.current.seed,moves:moves.concat(cmd)};
    if(boundary)rec.roomLegacy=boundary;
    var previous=slot.current.v<4?slot.current.moves.length:slot.current.tvLegacy;
    if(previous)rec.tvLegacy=Math.min(previous,moves.length);
    if(slot.current.v===1)rec.legacyMoves=slot.current.moves.length;
    else if(slot.current.legacyMoves!=null)rec.legacyMoves=slot.current.legacyMoves;
    return write({v:1,current:rec,tea:cmd==='use:3'?rec:slot.tea,sound:slot.sound},s);
  }
  function portrait(id,cls){
    var r=C.roles[id];
    if(!cls)return '<span class="fy-lens" role="img" aria-label="'+esc(r[1])+'" style="background-position:'+(8.33+(id%3)*41.67)+'% '+(Math.floor(id/3)*25)+'%"></span>';
    return '<span class="fy-lens '+(cls||'')+'"><img src="'+art(dir+'roles/'+r[0]+'.jpg')+'" alt="'+esc(r[1])+'" draggable="false"></span>';
  }
  function top(){
    var title=history.length>1?'返回':screen()==='home'?'游戏':'菜单';
    var heading=state && screen()!=='home'?'第 '+num(state.day)+(state.phase==='night'?' 夜':' 天')+' <i>/ 14</i>':'寻找伪鱼';
    if(screen().indexOf('room-')===0){
      var k=Number(screen().slice(5));
      var n=F.inRoom(state,k).length;
      if(preview)return '<header>'+button('back','取消')+'<b>'+F.rooms[k]+'　·　预览</b>'+
        button('arrange-ok','确认入住','fy-accept')+'</header>';
      title='走廊';
      heading=F.rooms[k]+'　<i>'+n+' / '+F.seats+'</i>';
      if(n<F.seats && F.residents(state).length>n){
        heading+=button('arrange','安排住客','fy-arrange');
      }
    }else if(screen()==='rooms'){title='值班室';heading='走廊';}
    return '<header>'+button('back',icon('arrow')+title,'fy-back')+
      '<b>'+heading+'</b>'+
      button('sound',icon('speak')+(audible()?'有声':w.GameSound&&!w.GameSound.isEnabled()?'总静音':'静音'),audible()?'':'fy-off')+'</header>';
  }
  function audible(){return !!(slot.sound&&w.GameSound&&w.GameSound.isEnabled());}
  function screen(){return history[history.length-1];}
  function home(){
    return '<div class="fy-home"><div class="fy-key">'+portrait(0,'fy-hero')+'</div>'+
      '<div class="fy-title"><div class="fy-label"><i></i> 夜 视　／　14 天</div><h1>寻找伪鱼</h1>'+
      '<p>白天检查住客　·　夜里辨认访客</p></div><div class="fy-menu">'+
      (blocked?tip('本机存档暂时无法读取，已保留原文件。'):
       (state?button('resume',state.result?'查看本局结果':'继续游戏　·　第 '+state.day+(state.phase==='night'?' 夜':' 天'),'fy-primary'):'')+
       button('new','开始新游戏',state?'':'fy-primary')+(slot.tea?button('restore','读取茶存档　·　第 '+F.replay(slot.tea).day+' 天'):'') )+
      '<div class="fy-row">'+button('go:help','玩法说明')+button('go:credits','素材来源')+'</div></div></div>';
  }
  function stats(){
    return '<div class="fy-stats"><span>精力 <b>'+state.energy+' / '+F.capacity(state)+'</b></span>'+
      '<span>清醒 <b>'+state.sanity+' / 4</b></span><span>住客 <b>'+F.residents(state).length+' 人</b></span></div>';
  }
  function scene(pic,title,caption){
    return '<div class="fy-scene fy-'+pic+'"><div><h2>'+esc(title)+'</h2><p>'+esc(caption)+'</p></div></div>';
  }
  function panel(title,html){return '<div class="fy-panel"><h2>'+title+'</h2>'+html+'</div>';}
  function options(place){
    return w.FishStory.choices(state).filter(function(a){return a.place===place;});
  }
  function encounter(place){
    var list=options(place);
    if(!list.length)return '';
    var text='',last='';
    list.forEach(function(a){
      if(a.heading!==last)text+='<h3>'+esc(a.heading)+'</h3>'+tip(a.line);
      text+=button('plot:'+a.id,esc(a.button),'fy-query',a.id==='trade'&&!state.stock[0]);
      last=a.heading;
    });
    return '<div class="fy-encounter">'+text+'</div>';
  }
  function journal(){
    var p=state.plot,leads=[];
    if(p.signal)leads.push(F.known(state,7)?'坐标已锁定。第 11 至 13 天查验肚子不耗精力。':'坐标已锁定。请补看第 8 天的电视通告。');
    else if(p.verified)leads.push('第 11 天回到 96.3 MHz 收听最后一次报时。');
    else if(p.heard&&state.day<=11)leads.push('找 MiniMax 或 Perplexity 交谈，核对那句失真的警告。');
    else if(state.day<=7)leads.push('收音机刻度上有人刻了三道划痕。已在 '+p.listens.length+' 天收听 96.3 MHz。');
    if(p.letter&&!p.date&&state.day<=9)leads.push('试着向 GLM 或文心询问旧信上的日期。');
    if(p.date&&p.roster==='keep')leads.push('102 的日期已核实。第 10 天起可用原册对照入住记忆。');
    if(p.suspect&&!p.boat&&state.day<=12)leads.push('安置点没有回执。第 12 天到窗边等船。');
    if(p.tide&&!p.sealed)leads.push('水下的声音记住了你。第十三夜留意门缝。');
    return panel('101 室　／　值班本',story('day',state.day)+leads.map(tip).join('')+
      (options('window').length?button('go:window','去窗边查看','fy-primary'):'')+
      '<details><summary>交接记录　·　暴雨之前</summary>'+tip(C.intro)+tip(C.origin)+'</details>'+
      '<details><summary>翻看往日记录</summary>'+Object.keys(C.day).filter(function(d){return +d<state.day;}).reverse().map(function(d){
        return '<h3>第 '+d+' 天</h3>'+story('day',d)+story('night',d);
      }).join('')+'</details>'+button('back','合上值班本','fy-query'));
  }
  function tune(){
    if(canReply() && Math.abs(dial-999)<=2)dial=999;
    var reply=layer.querySelector('[data-fish-action="nw:reply"]');
    if(reply)reply.hidden=dial!==999;
    if(dial===963 && state.day<=13 && state.plot.listens.indexOf(state.day)<0)commit('plot:radio');
    layer.querySelector('#fyMHz').textContent=(dial/10).toFixed(1)+' MHz';
    layer.querySelector('#fySignal').textContent=radioText();
  }
  function missed(){
    var released=Math.min(F.traits.length,state.day);
    return state.watched!==(1<<released)-1;
  }
  function day(){
    var news=state.tv<Math.min(F.traits.length,state.day);
    var friend=frogOnSill();
    return '<div class="fy-room">'+stats()+
      button('go:window',options('window').length?'窗边有动静':friend?'窗边 · 奶蛙':'窗户','fy-spot fy-at-window'+(options('window').length||friend?' fy-news':''))+
      button('go:phone','电话','fy-spot fy-at-phone')+
      button('go:tv',news?'电视 · 新播报':missed()?'电视 · 可补看':'电视','fy-spot fy-at-tv'+(news?' fy-news':''))+
      button('go:rooms','走廊','fy-spot fy-at-hall')+
      button('go:fridge','冰箱','fy-spot fy-at-fridge')+
      button('go:radio','收音机','fy-spot fy-at-radio')+
      button('sleep',icon('bed')+(state.day===14?'结束查验':'入夜'),'fy-spot fy-at-bed')+
      button('go:log',icon('list')+'记录','fy-spot fy-at-log')+
      button('go:journal','<b>值班本</b>　'+esc(dayText(state.day).slice(0,13))+'…','fy-journal')+'</div>';
  }
  // Room props are kept separate from the residents.
  var furniture=[
    [10,71,505,443],[598,2,345,509],[1033,60,475,459],
    [514,570,489,422],[1034,544,478,456]
  ];
  function cutout(file,w,h,x,y,width,height,clip){
    return '<span class="fy-cut" style="aspect-ratio:'+width+'/'+height+(clip?';clip-path:polygon('+clip+')':'')+'">'+
      '<img alt="" draggable="false" src="'+art(dir+file+'.png')+'" style="width:'+100*w/width+'%;height:'+100*h/height+
      '%;left:'+(-100*x/width)+'%;top:'+(-100*y/height)+'%"></span>';
  }
  function backdrop(k){
    if(k===1)return '<div class="fy-interior fy-bedroom"></div>';
    var image=k===0?'lounge':k===2?'kitchen':'storage';
    return '<div class="fy-interior" style="background-image:url('+art(dir+image+'.png')+');background-position:center '+(k===4?'bottom':'top')+'"></div>';
  }
  function rooms(placing){
    var doors=F.rooms.map(function(room,k){
      var names=F.inRoom(state,k).map(function(g){return esc(C.roles[g.id][1]);});
      var full=placing && names.length>=F.seats;
      var status=full?'已满':names.length?names.length+' / '+F.seats:'空房';
      return '<button type="button" class="fw-target" data-fish-action="'+(placing?'place:':'go:room-')+k+
        '" aria-label="'+room+'　'+status+'　'+names.join('、')+'"'+
        (placing?' aria-pressed="'+(pending.room===k)+'"':'')+(full?' disabled':'')+'>'+
        '<span><b>'+room+'</b><small>'+status+'</small></span>'+
        (names.length?'<em>'+names.join('<br>')+'</em>':'')+'</button>';
    }).join('');
    return '<div class="fw-scene">'+doors+'</div>';
  }
  // Contact point in the painted room, height and illumination (back to front).
  // Keep the open floor available to Wenxin and her equipment.
  var roomsArt=[
    {spots:[[47.6,64.3,43,.88],[62.5,64.3,43,.79],[28,85,74,.94]], seats:2, prop:[55,114,39]},
    {spots:[[68,58,0,.89],[22.5,59.6,43,.92],[41,87,77,.85]], seats:2},
    {spots:[[56,81,71,.89],[35,87,80,.97],[79,88,81,.82]], seats:0, prop:[17,106,53]},
    {spots:[[56,82,70,.84],[36,78,64,.79],[77,88,79,.76]], seats:0, prop:[19,96,40]},
    {spots:[[68,84,74,.84],[46,80,69,.85],[24,88,80,.79]], seats:0, prop:[85,95,46]}
  ];
  // Cutouts are ordered by role. The third value is hip or foot contact as
  // a percentage of the sprite. Follow hair/tail contours between tight tiles.
  var sofaBounds=[
    [0,614,65,'0 0,100% 0,100% 47%,96% 54%,95.5% 61%,93% 66%,93% 100%,0 100%'],
    [571,1171,65,'7% 0,100% 0,100% 100%,0 100%,0 66%,2.5% 61%,3% 54%,7% 47%'],[1171,1774,64],
    [20,597,62,'0 0,100% 0,100% 52%,96% 55%,96% 100%,0 100%'],
    [574,1186,65,'4% 0,100% 0,100% 100%,0 100%,0 55%,4% 52%'],[1188,1751,62],
    [38,584,63],[601,1157,62],[1186,1748,60],
    [113,514,66],[568,1084,66],[1126,1751,66],
    [67,612,64],[634,1164,64],[1180,1769,98]
  ];
  var busyBounds=[
    [121,567],[630,1094],[1255,1704],[79,620],[681,1186],[1255,1706],
    [86,562],[676,1130],[1268,1679],[186,468],[654,982],[1150,1574],
    [142,560],[660,1080],[1138,1699]
  ];
  var meals=[[120,586],[632,1082],[1229,1688]];
  var bedRows=[
    [0,437],[437,888],[888,1312],
    [0,291,'0 0,100% 0,100% 93%,76% 93%,72% 100%,0 100%'],
    [269,597,'0 7%,75% 7%,78% 0,100% 0,100% 93%,87% 93%,80% 100%,0 100%'],
    [570,887,'0 11%,76% 11%,82% 1%,100% 1%,100% 100%,0 100%'],
    [0,451],[451,862,'0 0,100% 0,100% 94%,72% 94%,56% 100%,0 100%'],
    [842,1312,'0 5%,55% 5%,75% 0,100% 0,100% 100%,0 100%'],
    [48,372],[406,820],[821,1312],[0,428],[428,841],[841,1312]
  ];
  var chores=['叠毛巾','整理折扇','在书上做笔记','倒茶','玩掌机','洗牌','对着乐谱打拍子','擦拭黑皮书',
    '戴耳机听磁带','核对购物清单','检查相机','从纸袋取出法棍','抱着干净的毛巾','调节提灯','调收音机'];
  var relaxing=['吃白米饭','喝珍珠奶茶','翻阅厚书','品茶','抱着星星靠垫','托腮休息','读谱','读黑皮书',
    '听音乐','捧着热饮','看照片','吃法棍','裹着毯子打盹','查看地图','在轮椅上读书'];
  var resting=['看食谱','看手机','卧读','小憩','抱着星星靠垫看手机','玩掌机','写乐谱','卧读','摆弄磁带机',
    '枕着手臂睡觉','看底片','读信','盖着毯子睡觉','摊开地图查路线'];
  function strip(id,file,bounds){
    var a=bounds[id];
    return cutout(file,1774,887,a[0],0,a[1]-a[0],887,a[3]);
  }
  function lying(id){
    var a=bedRows[id],wide=id>=3&&id<6,w=wide?1774:1199,h=wide?887:1312;
    var x=wide?(id===4?258:225):0,width=wide?(id===4?1153:1322):w;
    return cutout('bed-'+'abcde'[Math.floor(id/3)],w,h,x,a[0],width,a[1]-a[0],a[2]);
  }
  function activity(id,k,slot){
    var sheet='abcde'[Math.floor(id/3)],wheel=id===14;
    if(k===1&&slot===0)return ['resting',resting[id],lying(id),100];
    if(slot<roomsArt[k].seats || (wheel && (k===0||k===1||k===4))){
      return [wheel?'wheel':'seated',relaxing[id],strip(id,id<3?'cushion':'sofa-'+sheet,sofaBounds),sofaBounds[id][2]];
    }
    if(id<3 && (k===0||k===2))return ['busy',relaxing[id],strip(id,'favorites',meals),99];
    // Keep refreshments and photography out of the bathroom. A change of
    // room can also change the task without advancing time or using the RNG.
    var quiet=k===4 ? ![0,1,5,12].includes(id) : (k!==2&&k!==0&&[3,9,11].includes(id));
    if(k===3 && [1,4,6,8,13].includes(id))quiet=true;
    if(quiet){
      var feet=[95.8,94.9,96.1,95.1,92.9,91.7,95.6,92.5,93.3,93.9,94.4,95.6,95.7,94.4];
      return ['upright','站立','<span class="fy-standing" data-key="'+C.roles[id][0]+'"></span>',feet[id]];
    }
    return [wheel?'wheel':'busy',chores[id],strip(id,'busy-'+sheet,busyBounds),99];
  }
  function stageGuest(g,k,slot){
    var mark=roomsArt[k].spots[slot],pose=activity(g.id,k,slot),mode=pose[0],light=mark[3];
    var height=mark[2]*(mode==='wheel' ? .72 : mode==='busy' ? .9 : 1);
    var horizontal=mode==='resting'?'right:8%':'left:'+mark[0]+'%';
    if(g.id===12 || g.id===3)light*=.92;
    return '<button type="button" class="fy-sitter fy-'+mode+'" data-fish-action="go:person-'+state.queue.indexOf(g)+
      '" aria-label="'+esc(C.roles[g.id][1]+' · '+pose[1])+'" style="'+horizontal+';top:'+mark[1]+'%;'+
      (height?'height:'+height+'%;':'')+'--pivot:'+pose[3]+'%;--light:'+light+';--depth:'+Math.round(mark[1])+';"'+
      (preview?' disabled':'')+'>'+pose[2]+'<b>'+esc(C.roles[g.id][1])+'</b></button>';
  }
  function room(k){
    var people=preview?F.residents(state).filter(function(g){return g.room===k||preview.includes(g);}):F.inRoom(state,k);
    var p=furniture[k],prop=roomsArt[k].prop;
    // Assign the single bed first. Reorder only display marks, never the residents or save.
    var onFoot=people.filter(function(g){return g.id!==14;});
    if(k===1){
      var order=[12,9,2,6,7,8,4,13,3,10,0,1,5,11];
      onFoot.sort(function(a,b){return order.indexOf(a.id)-order.indexOf(b.id);});
    }
    return '<div class="fy-interiors" data-room="'+k+'">'+backdrop(k)+
      people.map(function(g){return stageGuest(g,k,g.id===14?2:onFoot.indexOf(g));}).join('')+
      (prop?'<div class="fy-prop" style="left:'+prop[0]+'%;top:'+(prop[1]-prop[2])+'%;height:'+prop[2]+'%">'+
      cutout('props',1536,1024,p[0],p[1],p[2],p[3])+'</div>':'')+
      (people.length?'':'<p class="fy-vacant">还没有住客</p>')+'</div>';
  }
  function guestsPicker(){
    return '<div class="fy-invite">'+F.residents(state).map(function(g){
      if(g.room===pending.room)return '';
      return '<button type="button" aria-pressed="false" data-fish-action="guest:'+state.queue.indexOf(g)+'">'+
        esc(C.roles[g.id][1])+'<small>'+F.rooms[g.room]+'</small></button>';
    }).join('')+'</div>';
  }
  function dawn(){
    return '<div class="fy-dawn"><div class="fy-label">第 '+num(state.day)+' 天　／　黎明</div><h2>天亮了</h2>'+
      story('day',state.day)+state.morning.map(tip).join('')+stats()+button('wake','回到值班室','fy-primary')+'</div>';
  }
  function profile(g){
    var role=C.roles[g.id];
    return '<div class="fy-file">'+tip(role[2])+button('go:sheet-'+g.id,icon('photo')+'查看三视图')+'</div>';
  }
  function reaction(g){
    var role=C.roles[g.id][0], index=(g.id+g.room)%C.answerText.length;
    var beat=pending?pending.cmd:g.pressed?'press':g.asked?'ask':'meet';
    var cues=C.reactions[state.day+'/'+role]||{};
    var custom=cues[beat]||(C.reactions[role]||{})[beat]||{};
    var mood='neutral',line='';
    if(beat==='ask'){
      mood=['masking','sly','sly','angry'][index];
      line=C.answer[role]||C.answerText[index];
    }else if(beat==='press'){
      mood=['sly','angry','proud','masking'][index];
      line=C.pressed[index];
    }else if(beat==='deny'){
      mood='angry';line='你要把我留在外面？';
    }else if(beat==='allow'){
      mood=g.pressed && index===2?'proud':'joy';
      line=mood==='joy'?'谢谢！终于能进去了。':'我就知道。';
    }
    if(typeof custom.line==='string'&&custom.line)line=custom.line;
    if(['neutral','angry','masking','sly','joy','proud'].indexOf(custom.mood)>=0)mood=custom.mood;
    return {mood:mood,line:line};
  }
  function frogAtDoor(){
    return w.GamePacks.naiwa && state.phase==='night' && (state.naiwa==='signal'||state.naiwa==='asked');
  }
  function frogView(){
    var asked=state.naiwa==='asked';
    return '<div class="fy-scope nw-scope"><div class="fy-image"><img src="'+art('assets/naiwa/side.png')+'" alt="抱着肚皮的黄色来客"></div>'+
      '<div class="fy-dialogue"><b>'+(asked?'奶蛙':'99.9 MHz')+'</b>'+
      tip(asked?'“我叫奶蛙。能借你家窗沿躲躲雨吗？我保证不笑。”':'“呱，呱，呱。白天叫我的，是你吧？”')+'</div>'+
      '<div class="fy-decide">'+(asked?button('nw:keep','让它在窗沿避雨')+button('nw:leave','请它离开'):button('nw:ask','你到底是谁？'))+
      '</div>'+button('back','退出 <kbd>Q</kbd>','fy-exit')+'</div>';
  }
  function frogOnSill(){
    return w.GamePacks.naiwa && (state.naiwa==='sill'||state.naiwa==='laugh');
  }
  function frogWindow(){
    if(!frogOnSill())return '';
    var laughing=state.naiwa==='laugh';
    return '<div class="nw-window"><img src="'+art('assets/naiwa/'+(laughing?'glow':'side')+'.png')+'" alt="奶蛙"><div><b>奶蛙　·　'+
      (laughing?'捧腹大笑':'惊鸿一瞥')+'</b>'+tip(laughing?'窗沿空了半秒。它笑得飘了起来，收音机也跟着笑出了声。':'它侧着脸，把圆肚皮贴在玻璃上，拼命憋着笑。')+
      (laughing?'':button('nw:tap','轻敲三下玻璃','fy-query'))+'</div></div>';
  }
  function night(){
    var g=state.queue[state.next],r=C.roles[g.id];
    if(!looking && !g.asked){
      return '<div class="fy-entrance"><div class="fy-label"><i></i> 门外有敲门声</div>'+
        button('look','<span></span>查看猫眼','fy-peep')+
        (frogAtDoor()?button('go:naiwa','门下传来三声蛙叫','nw-knock'):'')+
        '<div class="fy-rain">'+(options('entry').length?button('go:entry',esc(options('entry')[0].heading)+'　›','fy-visitor'):'')+
        '<p>'+esc(C.night[state.day])+'</p><small>第 '+(state.day===1?state.next+1:1)+' 位访客　／　共 '+(state.day===1?3:1)+' 位</small></div></div>';
    }
    var cue=reaction(g),line=story('door',r[0])||story('night',state.day);
    var caption=line||esc(C.request[(g.id+state.day)%C.request.length]);
    var visible=[0,1,2].filter(function(k){return F.known(state,k);});
    var j=visible.length?visible[state.next%visible.length]:-1;
    var sign=j<0?'':C.glimpse[j][g.flags&(1<<j)?1:0];
    var reveal=!g.asked&&!pending&&!choices?' fy-arrive':'';
    return '<div class="fy-scope"><div class="fy-image'+reveal+'" data-mood="'+cue.mood+'"></div>'+
      '<div class="fy-dialogue'+(r[0]==='wenxin'?' fy-paper':'')+'">'+(g.asked&&!pending?
        '<b>'+esc(r[1])+'</b>'+tip(cue.line)+(sign?'<em>'+sign+'</em>':''):
        cue.line?tip(cue.line):caption)+'</div>'+(pending?'':g.asked||choices?'<div class="fy-decide">'+
      (g.asked?'<div class="fy-row">'+(g.pressed?'':button('press','再问一句'))+button('go:sheet-'+g.id,'查看三视图')+'</div>':button('ask','追问来意'))+
      '<div class="fy-row">'+button('deny','拒绝')+button('allow','开门接纳')+'</div></div>':
      '<button type="button" class="fy-next" data-fish-action="choices" aria-label="显示选项">﹀</button>')+
      button('back','退出 <kbd>Q</kbd>','fy-exit')+'</div>';
  }
  function faceCrop(i,j,changed){
    var p=C.checks.point(i,j),z=j===1?2.35:2.5,role=C.roles[i];
    var y=Math.max(p[2],100/z),targetY=50+(p[2]-y)*z/2.4;
    var portrait='<img draggable="false" alt="'+esc(role[1])+'" src="'+art(dir+'roles/'+role[0]+'.jpg')+'" style="width:'+z*100+
      '%;margin-left:'+(-z*p[1]/2.4)+'%;margin-top:'+(-z*y/2.4)+'%">';
    // A colour discrepancy follows the landmark, not the resident's whole face.
    var tint=changed?'<span aria-hidden="true" class="fy-tint" style="--cy:'+targetY+'%;--radius:'+z*p[3]/1.2+'%">'+portrait+'</span>':'';
    return '<div class="fy-crop">'+portrait+tint+'</div>';
  }
  function person(i){
    var g=state.queue[i],r=C.roles[g.id];
    function tests(title,ids){
      ids=ids.filter(function(j){return F.known(state,j)||(g.checked&(1<<j));});
      if(!ids.length)return '';
      return '<div class="fy-group"><h3>'+title+'</h3><div class="fy-checks">'+ids.map(function(j){
        var done=g.checked&(1<<j);
        var free=w.FishStory.free(state,j);
        return button(done?'go:detail-'+i+'-'+j:'inspect:'+i+':'+j,esc(C.checks.label(g,j))+
          (done?'<small>回看</small>':free?'<small>免费</small>':''),done?'fy-read':'',!done&&!free&&!state.energy);
      }).join('')+'</div></div>';
    }
    return (world?'':backdrop(g.room)+'<div class="fy-standing" data-key="'+r[0]+'">'+strip(g.id,'busy-'+'abcde'[Math.floor(g.id/3)],busyBounds)+'</div>')+
      '<section class="fy-guest">'+stats()+'<div class="fy-person">'+
      '<div><h2>'+esc(r[1])+'</h2><p>'+F.rooms[g.room]+'　·　第 '+g.joined+' 夜入住</p></div>'+
      (g.talked?'':button('talk:'+i,'交谈　−1 精力','',!state.energy))+'</div>'+
      (g.talked?'<div'+(r[0]==='wenxin'?' class="fy-paper"':'')+'>'+story('talk',r[0])+'</div>'+encounter('person-'+i)+profile(g):'')+
      '<div class="fy-tests">'+(state.tv?tests('角色查验',[0,1,3,2,9])+tests('通用查验',[4,5,6,7,8]):'')+
      (missed()?button('go:tv',!state.tv?'打开电视解锁查验':state.tv<Math.min(state.day,F.traits.length)?'查看新播报':'补看往日通告','fy-alert fy-query'):'')+
      tip('常规查验消耗 1 精力，回看免费。')+'</div>'+
      '<div class="fy-row">'+button('send:'+i,'送检　×'+state.stock[4],'',!state.stock[4])+button('remove:'+i,'清退住客','fy-danger')+'</div></section>';
  }
  function plate(i,src,extra){
    var wide=src==='speakers'||src==='dental'||src==='tongue';
    var x=wide?(i%3)*50:(i%5)*25,y=wide?Math.floor(i/3)*25:Math.floor(i/5)*50;
    return '<div class="fy-plate '+(wide?'fy-wide ':'')+(extra||'')+'" style="background-image:url('+art(dir+src+'.png')+');background-position:'+x+'% '+y+'%"></div>';
  }
  function sample(i,j,flag){
    if(!w.GamePacks.fish){
      return '<div class="tide-sample'+(flag?' altered':'')+'"><span>'+esc(C.roles[i][1])+'</span>'+
        (j===6||j===7?'<div class="fy-wave'+(flag?' fy-double':'')+'"></div>':'<i></i>')+
        '<b>'+esc(j===2||j===9?F.traits[j][0]:flag?F.traits[j][1]:C.clear[j]||'信号稳定')+'</b></div>';
    }
    if(j===1||j===3)return faceCrop(i,j,flag);
    if(j===0||j===2||j===9)return plate(i,'speakers')+(j===0&&flag?plate(i,'speakers','fy-afterimage'):'');
    var overlay='';
    if(j===6||j===7)overlay='<div class="fy-wave'+(flag?' fy-double':'')+'"></div>';
    if(j===5)overlay='<i class="fy-glint"></i><i class="fy-breath"></i>'+(flag?'<i class="fy-glyph"></i>':'');
    if(j===8&&flag)overlay='<i class="fy-mesh"></i>';
    if(j===4&&flag)overlay=plate(i,'foot','fy-odd-shoes');
    return plate(i,['foot','tongue','dental','costume','hands'][j-4])+overlay;
  }
  function detail(i,j){
    var g=state.queue[i],role=C.roles[g.id],flag=!!(g.flags&(1<<j)),test=C.checks.label(g,j);
    var ask=j===2||j===9,visual=j<=4&&!ask;
    var qa=ask?C.checks.question(g,j,flag):null;
    var report=ask?tip(qa[0])+storyReply(qa[1])+tip(j===9?'入住记录　·　第 '+g.joined+' 夜':role[0]==='claude'?'本局暗号　·　Claude 若格外热情，就是伪鱼。':'对照她的角色设定。'):
      visual?tip(j===0?'只亮一盏灯。对照发梢和脸缘，看看是否多出一层轮廓。':j===4?'对照鞋履的颜色和样式。':'对照图鉴，留意'+test+'的颜色。'):tip(flag?F.traits[j][1]:C.clear[j]);
    return '<div class="fy-detail"><div class="fy-specimen fy-kind-'+j+'">'+sample(g.id,j,flag)+
      (visual?'<div class="fy-reference" hidden>'+(!w.GamePacks.fish?sample(g.id,j,false):j===0?plate(g.id,'speakers'):faceCrop(g.id,j,false))+'</div>':'')+
      '</div><section><div class="fy-label">'+esc(role[1])+'　／　精力 '+state.energy+
      '</div><h2>'+test+'</h2>'+report+(j===3?story('clue',role[0]):'')+
      (j===9&&state.day>=10&&state.plot.date&&state.plot.roster==='keep'?tip('名册复核 · '+(flag?'与签入日期有出入。':'与签入日期相符。')):'')+
      (visual?button('compare','对照图鉴','fy-query'):'')+
      button('back','继续观察','fy-query')+button('remove:'+i,'清退住客','fy-danger fy-query')+'</section></div>';
  }
  function storyReply(t){return '<p class="fy-story">「'+esc(t)+'」</p>';}
  function broadcast(){
    var j=channel-1;
    if(!F.known(state,j))return panel('无信号',button('back','返回'));
    var subject=[1,0,2,3,12,0,0,0,0,4][j];
    var title=['千问 · 对照面容','DeepSeek · 鲸鱼耳鳍','Claude · 专属提问','GPT · 白龙尾','Llama · 毛绒拖鞋'][j]||F.traits[j][0];
    return '<div class="fy-monitor"><div class="fy-antenna">CH　'+num(channel)+'　／　住客辨识</div>'+
      '<div class="fy-specimen fy-kind-'+j+'">'+sample(subject,j,j>=5&&j<=8)+'</div><strong>'+title+'</strong></div><section><h3>第 '+channel+' 天　·　'+F.traits[j][0]+'</h3>'+
      tip(F.traits[j][1])+
      tip(j===2?'本局暗号　·　Claude 得知对方是中国人后，若态度格外友好，就是伪鱼。':'走进走廊，点住客查验。普通住客也可能有异常。')+
      '<ol class="fy-list">'+F.traits.slice(0,Math.min(state.day,F.traits.length)).map(function(t,i){
        var watched=F.known(state,i);
        return '<li>'+button('replay:'+(i+1),num(i+1)+'　'+(watched?t[0]:'补看播报'),i===j?'fy-read':'',i===j)+
          '<span>'+(watched?t[1]:'未收看')+'</span></li>';
      }).reverse().join('')+'</ol>'+button('back','关掉电视','fy-primary')+'</section>';
  }
  function canReply(){return w.GamePacks.naiwa && !state.naiwa && state.day<14;}
  function radioText(){
    if(dial===999 && w.GamePacks.naiwa){
      if(canReply())return '……呱。呱。呱。\n听见的话，请学我叫三声。';
      if(state.naiwa==='signal')return '……天黑以后，听听门底下。';
      if(state.naiwa==='laugh')return '……哈哈哈哈哈……';
    }
    var delta=Math.abs(dial-963);
    var text=C.radio[state.day] || (state.tv?'识别特征　'+F.traits[state.tv-1][1]:'打开电视查看识别特征');
    if([1,5,6,7,8,10].includes(state.day)&&!F.known(state,state.day-1))
      text='……各位住户，请留意客厅电视的应急通告。错过播出时间，可调回往日频道……';
    if(state.day===8&&state.plot.heard)text+='\n〔信号中断〕……别信刚才那条，96.3 频道已经被水淹透了……';
    if(state.day===11&&state.plot.signal)text+='\n〔录音还原〕废弃深海声呐中继站，坐标已锁定。';
    return Array.from(text).map(function(c,i){
      return (i*37+11)%100<Math.min(100,delta*6)?'░':c;
    }).join('');
  }
  function radio(){
    return panel('收音机','<div class="fy-receiver"><div class="fy-scale"></div><strong id="fyMHz">'+(dial/10).toFixed(1)+' MHz</strong>'+
      '<input type="range" id="fyDial" min="875" max="1080" value="'+dial+'" aria-label="收音机频率">'+
      '<output id="fySignal">'+esc(radioText())+'</output></div>'+
      (canReply()?'<button class="nw-reply" data-fish-action="nw:reply"'+(dial===999?'':' hidden')+'>对着收音机学三声蛙叫</button>':'')+
      tip('滑动调频　·　96.3 MHz'+(canReply()?'　／　刻度盘上有人刻了三个 9':''))+
      button('tune','调至 96.3 MHz','fy-query')+button('back','返回','fy-primary'));
  }
  function supplies(phone){
    var wait=state.delivery>state.day;
    var html=world?'<div class="tide-stock">'+(phone?'<h2>电话订购</h2>'+story('phone',state.day)+tip(wait?'下一次送达在第 '+state.delivery+' 天。':'每三天可订购一件补给。'):'<h2>冰箱</h2>'+tip(state.fed?'今晚已喂猫':'选择架上的物品'))+'</div>':phone?panel('电话订购',story('phone',state.day)+tip(wait?'下一次送达在第 '+state.delivery+' 天。':'每三天可订购一件补给。')):scene('fridge','冰箱',state.fed?'今晚已喂猫':'点选物品使用');
    return html+'<section><div class="fy-supplies">'+F.items.map(function(it,i){
      var full=state.energy>=F.capacity(state);
      var disabled=phone?wait:(!state.stock[i]||i===4||(i===2&&(state.fed||state.day===14))||
        (i===1&&full)||(i===5&&(full||state.day<=state.rest+2))||(i===6&&!state.energy));
      return button((phone?'supply:':'use:')+i,'<span><b>'+it[0]+'</b><small>'+it[1]+'</small></span><em>'+(phone?'订购':i===4?'住客页':'使用')+'　×'+state.stock[i]+'</em>','',disabled);
    }).join('')+'</div>'+button('back','返回','fy-query')+'</section>';
  }
  function sheet(id){
    var r=C.roles[id];
    if(!w.GamePacks.fish)return panel(esc(r[1]),tip(r[2])+button('back','返回','fy-primary'));
    return panel(esc(r[1]),tip(r[2])+'<img class="fy-sheet" data-media-image tabindex="0" role="button" alt="'+esc(r[1])+' 三视图" src="'+art(dir+'roles/'+r[0]+'-sheet.jpg')+'">'+
      tip('点图放大查看')+button('back','返回','fy-primary'));
  }
  function logPage(){
    return panel('查验记录',state.log.length?'<ol class="fy-list">'+state.log.map(function(x){return '<li>'+esc(x)+'</li>';}).join('')+'</ol>':tip('暂无记录。'));
  }
  function result(){
    var p=F.population(state);
    return panel(outcomes[state.result],(story('result',state.result)||tip(C.consequence[state.result]))+tip('第 '+state.day+' 天　·　屋内真实住客 '+p.real.length+' 人，伪鱼 '+p.fake+' 人')+
      '<ol class="fy-list">'+state.queue.slice(0,state.next).map(function(g){
        return '<li><b>'+esc(C.roles[g.id][1])+'</b><span>'+(g.fake?'伪鱼':'真实')+'　'+statuses[g.status]+'</span></li>';
      }).join('')+'</ol><div class="fy-row">'+button('go:log','查看记录')+button('back','返回菜单','fy-primary')+'</div>');
  }
  function view(){
    var id=screen();
    if(id==='home')return home();
    if(id==='main')return state.phase==='end'?result():state.phase==='night'?night():state.phase==='dawn'?dawn():day();
    if(id==='naiwa')return frogView();
    if(id==='rooms')return rooms();
    if(id.indexOf('room-')===0)return room(Number(id.slice(5)));
    if(id.indexOf('detail-')===0){var pair=id.split('-');return detail(+pair[1],+pair[2]);}
    if(id.indexOf('person-')===0)return person(Number(id.slice(7)));
    if(id.indexOf('sheet-')===0)return sheet(Number(id.slice(6)));
    if(id==='receipt')return panel('值班记录',tip(state.log[0])+button('back','记下了','fy-primary'));
    if(id==='journal')return journal();
    if(id==='entry')return panel('门外的声音',encounter('entry')+button('back','暂不回应','fy-query'));
    if(id==='log')return logPage();
    if(id==='tv')return broadcast();
    if(id==='radio')return radio();
    if(id==='fridge'||id==='phone')return supplies(id==='phone');
    if(id==='window')return scene('window','窗外','第 '+state.day+' 天　／　白昼')+frogWindow()+
      encounter('window')+(state.day===4?tip('街口的高音喇叭反复喊着“禁止私自收留”。最后一个字被雨冲得听不清了。'):'')+
      tip(state.plot.inspection?'抽检队仍在楼梯口。':state.day===14?'今日查验完毕后结算。':state.day>=12?'本局应急检查已结束。':'下一次应急中心检查在第 '+(state.day+3-state.day%3)+' 天。')+
      button('back','返回','fy-primary');
    if(id==='credits')return panel('素材来源',
      tip('潮声公寓 · 第一人称实时 3D 场景，住客使用原版立绘和动作图。使用 Three.js（MIT，© 2010–2023 three.js authors）。')+
      (w.GamePacks.naiwa?tip('隐藏来客形象来自《奶蛙图片图鉴》，收录自 milkyfrog.com、naiwa.meme。'):'')+
      tip('角色立绘与三视图来自所附《AI 大模型娘化形象图鉴》，整理来源 GenderSwapAI。')+
      tip('DeepSeek 原角色为上善无形创作。除豆包外的角色立绘由 ZipZipPipe 创作，图鉴标注 CC BY-NC-SA 4.0。豆包形象由 GenderSwapAI 据官方头像补全。')+
      tip('第一人称主廊来自《潮声公寓》v05 工程。室内陈设由 Jay-Artist、Wig42、NewSee2l035 创作，经 Benedikt Bitterli 转换，按 CC BY 3.0 使用。其余材质来自 Poly Haven（CC0）。模型经减面、灯光烘焙和 WebGL 材质适配。详见 assets/tide/CREDITS.txt。')+
      tip('门外动作立绘使用 Anime4K 的离线放大技术。© 2019–2021 bloc97，MIT 许可。')+
      button('back','返回','fy-primary'));
    return panel('玩法说明','<h3>走动与互动</h3>'+tip('左手拖摇杆走动，右手滑动转头。对准物件点右下角互动，也能直接点物件或点地板走过去。右上角可开手电、查看路线。键盘用 WASD 走动、方向键转头、E 互动、F 开灯、M 找路。')+
      '<h3>白天</h3>'+tip('前十天每天有一期电视通告。收看后才能使用对应查验，错过的节目可在电视里逐期补看。走进走廊，点房门进入房间，再点住客查验，每次消耗一点精力。走到房间的桌前可安排住客，预览后确认，不消耗精力。普通住客也可能出现一两项异常。Claude 有专属暗号，详见提问。')+
      tip('电话每三天可订购一件补给。冰箱里的茶能另存进度。猫罐头可防止今晚有住客遇害。')+
      '<h3>夜里</h3>'+tip('靠近大门看猫眼，拖动画面观察来客，再追问来意，再决定是否开门。开门时选择房间，每间最多住三人。首夜三人来访，之后每晚一人。')+
      tip('整夜结束时若屋内没有真实住客，或伪鱼多于真实住客，就会失守。两条以上伪鱼可能导致住客遇害。')+
      '<h3>查验</h3>'+tip('清退后在次日黎明或终局确认身份。误判或住客遇害会扣除清醒。每三天应急中心会在多人入住时带走一位住客。第十四天完成最后查验。')+
      tip('每次决定自动保存。左上角返回菜单，再次返回退出游戏。')+button('back','返回','fy-primary'));
  }
  function drawStanding(body){
    body.querySelectorAll('.fy-standing').forEach(function(standing){
      w.FishLens.mount(standing,standing.dataset.key,'neutral');
    });
  }
  function startWorld(){
    var host=layer;
    function fallback(error){
      if(layer!==host)return;
      if(world)world.close();
      world=overlay=null;loading=false;
      host.classList.remove('tide');
      host.innerHTML='';
      if(!w.GamePacks.fish){
        host.innerHTML='<section class="fy-panel"><h2>画面未能启动</h2>'+tip('请开启硬件加速或更新 Android System WebView。进度已保留。')+button('back','返回游戏厅')+'</section>';
        history=['home'];return;
      }
      message='3D 画面暂不可用，已启用插画模式。';paintClassic();
    }
    function ready(){
      if(layer!==host)return;
      loading=false;
      try{
        layer.innerHTML='';layer.classList.add('tide');
        world=w.FishWorld.create(layer,act,sound,fallback);
        overlay=d.createElement('div');overlay.className='tide-overlay';
        layer.appendChild(overlay);
        paint();
      }catch(error){console.warn('公寓初始化失败',error);fallback(error);}
    }
    loading=true;
    layer.innerHTML='<div class="tide-loading"><b>潮声公寓</b>正在进入公寓…</div>';
    function script(src,loaded){
      if(loaded)return Promise.resolve();
      return new Promise(function(resolve,reject){
        var tag=d.createElement('script');
        tag.onload=resolve;tag.onerror=reject;tag.src=src;
        d.head.appendChild(tag);
      });
    }
    Promise.all([script('vendor/three.min.js',w.THREE),script('assets/tide/hall.js',w.TideHall),script('assets/tide/rooms.js',w.TideRoom)])
      .then(w.TideMaterials.preload).then(ready).catch(fallback);
  }
  function residentArt(id,place,index){
    var sit=place===0&&index===1&&id!==14;
    if(!sit&&place!==2&&place!==3)return null;
    var suffix='abcde'[Math.floor(id/3)],eating=place===2&&id<3;
    var file=sit?(id<3?'cushion':'sofa-'+suffix):eating?'favorites':'busy-'+suffix;
    var bounds=(sit?sofaBounds:eating?meals:busyBounds)[id];
    return {file:file,sit:sit,box:[bounds[0],0,bounds[1]-bounds[0],887],
      clip:bounds[3],pivot:sit?bounds[2]*.01:.992};
  }
  function worldConfig(){
    var id=screen(),homePage=history[0]==='home', nightTime=!homePage&&state.phase==='night';
    var assigning=pending&&pending.cmd==='allow', room=history.find(function(s){return s.indexOf('room-')===0;});
    var place=homePage?'hall':assigning?'hall':nightTime?(looking?'lens':'entry'):room?Number(room.slice(5)):history.includes('rooms')?'hall':'office';
    var mode=assigning?'assign':id==='home'?'title':pending||preview?'panel':
      id==='main'&&nightTime&&looking?'lens':
      ['rooms',room].includes(id)||id==='main'&&['day','night'].includes(state.phase)?'play':'panel';
    var numDay=homePage?1:state.day;
    var occupied=F.rooms.map(function(_,n){return homePage?0:F.inRoom(state,n).length;});
    var people=typeof place==='number'?F.inRoom(state,place).concat(preview||[]).map(function(g,i){
      return {id:g.id,index:state.queue.indexOf(g),art:residentArt(g.id,place,i)};
    }):[];
    var c={place:place,mode:mode,focus:id,night:nightTime||homePage,occupied:occupied,people:people,audible:audible(),
      stock:homePage?[]:state.stock,
      title:place==='office'?'值班室':place==='hall'?'公寓走廊':typeof place==='number'?F.rooms[place]:'门厅',
      dayText:'第 '+num(numDay)+(nightTime?' 夜':' 天')+' / 14',
      energy:homePage?3:state.energy,capacity:homePage?3:F.capacity(state),sanity:homePage?4:state.sanity,
      count:nightTime?(numDay===1?state.next+1+' / 3':'1 / 1'):'',
      visitor:nightTime?state.queue[state.next].id:-1,
      mood:place==='lens'?reaction(state.queue[state.next]).mood:'neutral',
      arriving:homePage?null:state.queue.findIndex(function(g){return g.status==='in';}),
      titleScene:homePage,
      person:id.indexOf('person-')===0?+id.slice(7):null,
      signal:!homePage&&!nightTime&&(options('window').length>0||frogOnSill()),
      knock:nightTime&&options('entry').length?options('entry')[0].heading:'',
      frog:nightTime&&frogAtDoor(), room:assigning?pending.room:null,
      arrange:typeof place==='number'&&people.length<F.seats&&F.residents(state).length>people.length,
      final:numDay===14,news:!homePage&&!nightTime&&missed()};
    if(place==='hall'&&!homePage&&!nightTime&&c.arriving>=0){
      var visitor=state.queue[c.arriving];
      c.hallGuest={id:visitor.id,index:c.arriving,room:visitor.room};
    }
    if(assigning){
      c.title=pending.label;c.dayText='选一扇房门，再确认入住';c.task='选择房间';c.guide='room-'+pending.room;
    }else if(place==='entry'){
      c.task=c.frog?'听门下的蛙叫':c.knock?'门外还有人':'靠近大门，查看猫眼';
      c.guide=c.frog?'frog':c.knock?'knock':'eye';
    }else if(place==='hall'){
      var n=occupied.findIndex(function(v){return v>0;});
      c.task=n>=0?'走进房间查验住客':'还没有住客，返回值班室';c.guide=n>=0?'room-'+n:'exit';
    }else if(typeof place==='number'){
      c.task=people.length?'靠近住客，交谈或查验':c.arrange?'在桌前安排住客':'回到走廊';
      c.guide=people.length?'guest-'+people[0].index:c.arrange?'assign':'exit';
    }else if(c.news){
      c.task='打开电视，学习查验';c.guide='tv';
    }else if(c.signal){
      c.task='窗外有动静';c.guide='window';
    }else if(!homePage&&!nightTime&&F.residents(state).length&&state.energy){
      c.task='进走廊，查验住客';c.guide='hall';
    }else{
      c.task=c.final?'完成最后查验':'去床边，准备入夜';c.guide='bed';c.bed=true;
    }
    c.key=JSON.stringify([place,c.night,c.visitor,people,occupied,c.frog,c.knock,c.signal,c.news,c.final,!!c.bed,c.arrange,c.hallGuest,!!assigning,homePage]);
    return c;
  }
  function titleScene(){
    return '<section class="tide-title">'+button('back',icon('arrow')+(w.FishBundle?' 退出游戏':' 游戏厅'),'tide-leave')+
      '<div><p><i></i> 潮声公寓</p><h1>寻找伪鱼</h1>'+
      '<div class="tide-menu">'+(blocked?tip('存档暂时无法读取，已保留原文件。'):
        (state?button('resume',state.result?'查看本局结果':'继续巡楼　·　第 '+state.day+(state.phase==='night'?' 夜':' 天'),'main'):'')+
        button('new','开始新游戏',state?'':'main')+
        (slot.tea?button('restore','读取茶存档　·　第 '+F.replay(slot.tea).day+' 天'):'') )+'</div>'+
      '<div class="tide-links">'+button('go:help','玩法说明')+button('go:credits','素材来源')+'</div></div></section>';
  }
  function lensScene(){
    var g=state.queue[state.next], r=C.roles[g.id], cue=reaction(g);
    var visible=[0,1,2].filter(function(k){return F.known(state,k);});
    var j=visible.length?visible[state.next%visible.length]:-1;
    var sign=j<0?'':C.glimpse[j][g.flags&(1<<j)?1:0];
    var line=cue.line||C.door[r[0]]||C.request[(g.id+state.day)%C.request.length];
    return '<div class="tide-lens"><div class="tide-reticle"><i></i></div>'+
      '<div class="tide-monitor">'+button('back','‹ 门厅')+'<span>猫眼　·　拖动观察</span></div>'+
      '<section><b>'+esc(g.asked?r[1]:'门外的访客')+'</b>'+tip(line)+
      (g.asked&&sign?'<em>'+esc(sign)+'</em>':'')+
      '<div class="tide-questions">'+(g.asked?(g.pressed?'':button('press','再问一句'))+button('go:sheet-'+g.id,'查看图鉴'):button('ask','追问来意'))+
      '</div><div class="fy-row">'+button('deny','拒绝','fy-danger')+button('allow','开门接纳','fy-primary')+'</div></section></div>';
  }
  var fishExtNodes={cf:null,al:null},fishExtSync=false;
  function clearFishExt(key,slot,node){
    if(node&&node.style){try{node.style.zIndex='';}catch(e){}}
    fishExtNodes[slot]=null;
    var pF=fishExtSync;fishExtSync=true;
    try{if(w.LayerStack)w.LayerStack.detachExternal(key);}catch(e){}finally{fishExtSync=pF;}
  }
  function syncFishOverlays(){
    if(!w.LayerStack||typeof w.LayerStack.attachExternal!=='function')return;
    var cf=null,al=null;
    if(layer){
      if(world&&overlay)cf=overlay.querySelector('.fy-confirm');
      else{cf=layer.querySelector('.fy-confirm');al=layer.querySelector('.fy-allot');}
    }
    if(fishExtNodes.cf&&fishExtNodes.cf!==cf)clearFishExt('fish-confirm','cf',fishExtNodes.cf);
    if(fishExtNodes.al&&fishExtNodes.al!==al)clearFishExt('fish-allot','al',fishExtNodes.al);
    if(cf&&(fishExtNodes.cf!==cf||!(w.LayerStack.hasExternal&&w.LayerStack.hasExternal('fish-confirm')))){
      fishExtNodes.cf=cf;
      var pA=fishExtSync;fishExtSync=true;
      try{w.LayerStack.attachExternal('fish-confirm',cf,{kind:'modal',selfMask:true,onBack:function(){
        if(pending){pending=null;sound('cancel');paint(true);}else{syncFishOverlays();}
        return true;
      },onClosed:function(){}});}catch(e){}finally{fishExtSync=pA;}
    }
    if(al&&(fishExtNodes.al!==al||!(w.LayerStack.hasExternal&&w.LayerStack.hasExternal('fish-allot')))){
      fishExtNodes.al=al;
      var pB=fishExtSync;fishExtSync=true;
      try{w.LayerStack.attachExternal('fish-allot',al,{kind:'sheet',selfMask:true,onBack:function(){
        if(pending){pending=null;sound('cancel');paint(true);}else{syncFishOverlays();}
        return true;
      },onClosed:function(){}});}catch(e){}finally{fishExtSync=pB;}
    }
  }
  if(w.LayerStack&&typeof w.LayerStack.onChange==='function'&&typeof w.LayerStack.hasExternal==='function'){
    w.LayerStack.onChange(function(){
      if(fishExtSync)return;
      if((fishExtNodes.cf&&!w.LayerStack.hasExternal('fish-confirm'))||(fishExtNodes.al&&!w.LayerStack.hasExternal('fish-allot'))){
        var pC=fishExtSync;fishExtSync=true;
        try{pending=null;paint(true);}catch(eF2){}finally{fishExtSync=pC;}
      }
    });
  }
  function paint(keep){
    if(loading||!layer)return;
    if(!world){paintClassic(keep);return;}
    var old=overlay.querySelector('.fy-guest')||overlay.querySelector('.fy-body'),y=keep&&old?old.scrollTop:0;
    var c=worldConfig(),id=screen(),html='';
    layer.dataset.view=id==='main'?state.phase:id.split('-')[0];
    layer.classList.toggle('fy-viewing',c.mode==='lens'||id==='naiwa');
    layer.classList.toggle('nw-sill',id==='window'&&frogOnSill());
    world.show(c);
    overlay.dataset.mode=c.mode;
    if(id==='home')html=titleScene();
    else if(c.mode==='lens'||pending&&c.place==='lens')html=lensScene();
    else if(preview)html='<div class="tide-preview">'+button('back','取消')+'<b>'+esc(c.title)+' · 预览</b>'+button('arrange-ok','确认入住','fy-primary')+'</div>';
    else if(c.mode==='panel'&&!['main','rooms'].includes(id)&&!/^room-/.test(id)||id==='main'&&['dawn','end'].includes(state.phase)){
      html='<div class="tide-panel">'+(id==='naiwa'?'':top())+'<div class="fy-body">'+view()+'</div></div>';
    }
    if(pending&&c.mode!=='assign'){
      var arranging=pending.cmd==='arrange';
      html+='<div class="fy-confirm"><div role="alertdialog" aria-modal="true" aria-label="确认操作"><h3>'+esc(pending.label)+'</h3>'+
        (arranging?guestsPicker():'')+'<div class="fy-row">'+button('cancel','取消')+button('ok',arranging?'预览':'确认','fy-primary',arranging)+'</div></div></div>';
    }
    overlay.innerHTML=html;
    if(pending&&c.mode!=='assign')overlay.querySelector('[data-fish-action="cancel"]').focus({preventScroll:true});
    var body=overlay.querySelector('.fy-body');
    if(y&&body)(body.querySelector('.fy-guest')||body).scrollTop=y;
    if(message){
      var note=d.createElement('div');note.className='fy-msg';note.setAttribute('role','status');
      note.textContent=message;message='';overlay.appendChild(note);
      setTimeout(function(){note.remove();},2600);
    }
    syncFishOverlays();
  }
  function paintClassic(keep){
    var old=layer.querySelector('.fy-guest')||layer.querySelector('.fy-body'),y=keep&&old?old.scrollTop:0;
    layer.classList.toggle('fy-dark',screen()==='home'||state&&state.phase==='night');
    var scope=screen()==='main' && state.phase==='night' && (looking||state.queue[state.next].asked);
    layer.dataset.view=screen()==='main'?state.phase:screen().split('-')[0];
    var frog=screen()==='naiwa';
    layer.classList.toggle('nw-sill',screen()==='window' && frogOnSill());
    layer.classList.toggle('fy-viewing',scope||frog);
    var placing=pending && pending.cmd==='allow';
    var html=(scope||frog?'':top())+'<div class="fy-body">'+view()+'</div>'+
      (message?'<div class="fy-msg" role="status">'+esc(message)+'</div>':'');
    layer.innerHTML=html;
    var body=layer.querySelector('.fy-body');
    drawStanding(body);
    if(screen()==='rooms')w.FishWalk.mount(body.querySelector('.fw-scene'));
    if(scope){
      var stage=body.querySelector('.fy-image');
      w.FishLens.mount(stage,C.roles[state.queue[state.next].id][0],stage.dataset.mood);
    }
    if(y)(body.querySelector('.fy-guest')||body).scrollTop=y;
    if(message){
      var note=layer.querySelector('.fy-msg');message='';
      setTimeout(function(){note.remove();},2600);
    }
    if(placing){
      var pick=d.createElement('div');
      pick.className='fy-allot';
      pick.setAttribute('role','dialog');pick.setAttribute('aria-modal','true');
      pick.setAttribute('aria-label',pending.label);
      pick.innerHTML='<header>'+button('cancel','取消')+'<b>'+esc(pending.label)+'</b>'+
        button('ok','入住'+F.rooms[pending.room],'fy-accept')+'</header>'+rooms(true);
      layer.appendChild(pick);
      body.setAttribute('aria-hidden','true');
      body.querySelectorAll('button').forEach(function(b){b.disabled=true;});
      w.FishWalk.mount(pick.querySelector('.fw-scene'));
      pick.querySelector('[data-fish-action="cancel"]').focus({preventScroll:true});
    }else if(pending){
      var confirm=d.createElement('div');confirm.className='fy-confirm';
      var arranging=pending.cmd==='arrange';
      confirm.innerHTML='<div role="alertdialog" aria-modal="true" aria-label="确认操作"><h3>'+esc(pending.label)+'</h3>'+
        (arranging?guestsPicker():'')+
        '<div class="fy-row">'+button('cancel','取消')+button('ok',arranging?'预览':'确认','fy-primary',arranging)+'</div></div>';
      layer.appendChild(confirm);
      confirm.querySelector('[data-fish-action="cancel"]').focus({preventScroll:true});
    }
    syncFishOverlays();
  }
  function walk(k,out){
    if(world||!w.FishWalk)return false;
    return w.FishWalk.start(layer,k,out,function(body){
      if(out){
        body.insertAdjacentHTML('beforeend',rooms());
        w.FishWalk.mount(body.lastElementChild);
      }else{
        body.insertAdjacentHTML('afterbegin',room(k));
        drawStanding(body.firstElementChild);
      }
    },function(){
      if(out)history.pop();else history.push('room-'+k);
      layer.dataset.view=out?'rooms':'room';
      layer.querySelector('header').outerHTML=top();
    },function(cue,side){if(cue==='stop')stopSound();else sound(cue,side);});
  }
  function back(){
    if(!layer)return false;
    if(world&&world.back())return true;
    var peek=layer.querySelector('.fw-scope');
    if(peek){peek.remove();return true;}
    if(w.FishWalk && w.FishWalk.stop(screen()!=='rooms'))return true;
    if(preview){preview=null;sound('cancel');paint();return true;}
    if(pending){pending=null;sound('cancel');paint(true);return true;}
    if(world&&screen()==='main'&&state.phase==='night'&&looking){looking=choices=false;sound('cancel');paint();return true;}
    if(history.length===1&&screen()==='home'){close();return true;}
    stopSound();
    if(/^room-[0-4]$/.test(screen()) && walk(Number(screen().slice(5)),true))return true;
    if(history.length>1)history.pop();
    else history=['home'];
    sound('cancel');paint();return true;
  }
  function prompt(cmd){
    if(cmd==='new' && state && !state.result)return '开始新游戏将替换当前进度，保留茶存档。';
    if(cmd==='restore')return '用茶存档替换当前进度？';
    if(cmd==='plot:hand')return '交出整本名册？这会失去 1 点清醒，无法撤销。';
    if(cmd==='plot:listen')return '回应水声可能耗尽清醒。继续吗？';
    if(cmd==='plot:comply'||(cmd==='sleep'&&state.plot.inspection))return '接受最后一次抽检？未藏好的住客可能被带走。';
    if(cmd==='sleep')return state.day===14?'完成本局查验？':'结束白昼？剩余精力不会保留。';
    if(cmd==='allow')return '安排 '+C.roles[state.queue[state.next].id][1]+' 入住';
    if(cmd==='deny')return '让 '+C.roles[state.queue[state.next].id][1]+' 离开？';
    if(cmd==='use:3'&&slot.tea)return '替换已有的茶存档？';
    if(cmd.indexOf('remove:')===0 || cmd.indexOf('send:')===0){
      var g=state.queue[Number(cmd.split(':')[1])];
      return (cmd.indexOf('remove:')===0?'确定清退 ':'确定消耗收治函送走 ')+C.roles[g.id][1]+'？';
    }
    return '';
  }
  function act(cmd){
    var hall=layer.querySelector('.fw-scene.fw-peeking:not(.fy-passage)');
    if(hall && /^go:room-[0-4]$/.test(cmd)){
      var k=Number(cmd.slice(-1)), lens=document.createElement('div');
      lens.className='fw-scope';
      lens.innerHTML='<div inert>'+room(k)+'</div><button data-fish-action="back">离开猫眼</button>';
      hall.appendChild(lens);
      drawStanding(lens);
      sound('look');
      return;
    }
    if(w.FishWalk && w.FishWalk.busy()){
      if(cmd==='skip')w.FishWalk.stop(true);
      else if(cmd==='back')back();
      return;
    }
    if(cmd==='back'){back();return;}
    if(preview){
      if(cmd==='arrange-ok'){
        var k=Number(screen().slice(5));
        var layout=F.residents(state).map(function(g){return preview.includes(g)?k:g.room;}).join('');
        if(commit('rooms:'+layout)){preview=null;sound('confirm');}
        paint();
      }
      return;
    }
    if(cmd==='compare'&&!pending){
      var ref=layer.querySelector('.fy-reference');ref.hidden=!ref.hidden;
      layer.querySelector('[data-fish-action="compare"]').textContent=ref.hidden?'对照图鉴':'查看现场';return;
    }
    if(pending){
      if(cmd==='cancel'){pending=null;sound('cancel');paint(true);return;}
      if(pending.cmd==='arrange'){
        var selected=pending.selected;
        if(cmd==='ok' && selected.length){
          preview=selected;pending=null;paint();return;
        }
        if(/^guest:\d+$/.test(cmd)){
          var guest=state.queue[Number(cmd.slice(6))],pos=selected.indexOf(guest);
          if(!guest || guest.status!=='in'||guest.room===pending.room)return;
          if(pos>=0)selected.splice(pos,1);
          else if(selected.length<pending.limit)selected.push(guest);
          layer.querySelectorAll('.fy-invite button').forEach(function(b){
            var chosen=selected.includes(state.queue[Number(b.dataset.fishAction.slice(6))]);
            b.setAttribute('aria-pressed',String(chosen));
            b.disabled=!chosen && selected.length>=pending.limit;
          });
          layer.querySelector('[data-fish-action="ok"]').disabled=!selected.length;
        }
        return;
      }
      if(pending.cmd==='allow' && /^place:[0-4]$/.test(cmd)){
        var roomId=Number(cmd.slice(6));
        if(F.inRoom(state,roomId).length>=F.seats)return;
        pending.room=roomId;sound('select');
        if(world){paint(true);return;}
        layer.querySelector('.fy-allot [data-fish-action="ok"]').textContent='入住'+F.rooms[roomId];
        layer.querySelectorAll('.fy-allot .fw-target').forEach(function(b){
          b.setAttribute('aria-pressed',String(b.dataset.fishAction===cmd));
        });
        return;
      }
      if(cmd!=='ok')return;
      cmd=pending.cmd==='allow'?'allow:'+pending.room:pending.cmd;pending=null;
    }else{
      if(cmd==='arrange'){
        var target=Number(screen().slice(5)),limit=F.seats-F.inRoom(state,target).length;
        pending={cmd:cmd,room:target,selected:[],limit:limit,label:'搬到'+F.rooms[target]+'　·　可选 '+limit+' 人'};
        paint();return;
      }
      var label=prompt(cmd);
      if(label){
        sound('select');
        pending={cmd:cmd,label:label};
        if(cmd==='allow'){
          var suggested=state.queue[state.next].room;
          pending.room=F.inRoom(state,suggested).length<F.seats?suggested:
            F.rooms.findIndex(function(_,k){return F.inRoom(state,k).length<F.seats;});
        }
        paint(true);return;
      }
    }
    var kind=cmd.split(':')[0], keep=false;
    if(kind==='replay'&&screen()==='tv'){
      var episode=Number(cmd.slice(7));
      if(F.known(state,episode-1)||commit('tv:'+episode)){channel=episode;paint(false);sound('tv');}
      return;
    }
    if(cmd==='tune'){dial=963;layer.querySelector('#fyDial').value='963';tune();sound('radio');return;}
    if(kind==='nw'){
      if(!w.GamePacks.naiwa || (cmd==='nw:reply' && (screen()!=='radio'||dial!==999)) ||
          (cmd==='nw:tap' && screen()!=='window') || (state.phase==='night' && screen()!=='naiwa'))return;
      if(commit(cmd)){
        if(cmd==='nw:keep'||cmd==='nw:leave'){history.pop();message=state.log[0];}
        sound(cmd==='nw:tap'?'knock':'croak');
      }
      paint();return;
    }
    if(cmd==='look'){looking=true;choices=false;}
    else if(cmd==='choices')choices=true;
    else if(cmd==='sound'){
      var enabled=!audible();
      if(enabled&&w.GameSound&&!w.GameSound.isEnabled())w.GameSound.setEnabled(true);
      if(slot.current)write(Object.assign({},slot,{sound:enabled}),state);
      else slot.sound=enabled;
      if(!enabled)stopSound();
      keep=true;
    }else if(cmd==='new'){
      begin({v:5,seed:Math.floor(Math.random()*4294967296),moves:[]});
    }else if(cmd==='restore')begin(slot.tea);
    else if(cmd==='resume'){history=['main'];looking=false;if(state.phase==='night'&&!state.queue[state.next].asked)kind='knock';}
    else if(kind==='go'){
      var dest=cmd.slice(3);
      if(dest==='naiwa' && (!frogAtDoor()||screen()!=='main'))return;
      if(dest.indexOf('room-')===0){
        if(screen()!=='rooms'||!/^room-[0-4]$/.test(dest)||walk(Number(dest.slice(5)),false))return;
      }
      if(dest==='radio'&&dial===963&&state.day<=13&&state.plot.listens.indexOf(state.day)<0)commit('plot:radio');
      if(dest==='tv'){
        channel=Math.min(state.day,F.traits.length);
        if(!F.known(state,channel-1)&&!commit('tv'))return;
      }
      if(dest.indexOf('detail-')===0){
        var fields=dest.split('-'),guest=state.queue[Number(fields[1])];
        if(!/^detail-\d{1,2}-\d$/.test(dest)||!guest||!(guest.checked&(1<<Number(fields[2]))))return;
      }
      history.push(dest);kind=dest;
    }else{
      var prev=state.phase, sanity=state.sanity;
      if(commit(cmd)){
        keep=true;
        if(kind==='inspect'){
          history.push(cmd.replace(/:/g,'-').replace('inspect-','detail-'));keep=false;
        }
        if(prev!==state.phase || prev==='night'){
          history=['main'];keep=false;
        }else if(kind==='remove' || kind==='send'){
          while(history.length>1 && screen().indexOf('room-')!==0)history.pop();
          keep=false;
        }
        if(state.phase==='night' && cmd!=='ask' && cmd!=='press'){kind='knock';looking=false;}
        if(kind==='plot' && !state.result){
          history.push('receipt');looking=false;keep=false;
        }
        if(kind==='remove'||kind==='send'||kind==='supply'||kind==='use')message=state.log[0];
        if(state.result)kind=/^(clear|signal|reunion)$/.test(state.result)?'clear':'end';
        else if(state.sanity<sanity)kind='mistake';
      }else{sound('mistake');paint(true);return;}
    }
    if(screen().indexOf('detail-')===0){
      var part=screen().split('-'),j=+part[2];
      if((j===6||j===7) && (state.queue[+part[1]].flags&(1<<j)))kind=j===6?'echo':'listen';
    }
    sound(kind);paint(keep);
    if(!world&&cmd==='go:rooms')layer.querySelector('.fw-scene').classList.add('fw-arrive');
  }
  function open(){
    if(layer)return;
    load();history=['home'];pending=preview=null;message='';opener=d.activeElement;
    layer=d.createElement('dialog');layer.id='fishGame';layer.setAttribute('aria-label','寻找伪鱼');
    d.body.appendChild(layer);
    layer.onclick=function(e){
      var b=e.target.closest('[data-fish-action]');
      if(!b && e.target.closest('.fy-entrance')){act('look');return;}
      if(!b && e.target.closest('.fy-scope') && layer.querySelector('.fy-next')){act('choices');return;}
      if(!b||b.disabled||!layer.contains(b))return;
      act(b.dataset.fishAction);
    };
    layer.oninput=function(e){
      if(e.target.id!=='fyDial')return;
      dial=Number(e.target.value);
      tune();
    };
    layer.oncancel=function(e){e.preventDefault();back();};
    layer.onkeydown=function(e){
      if((e.key==='q'||e.key==='Q')&&!e.repeat&&layer.classList.contains('fy-viewing')){
        e.preventDefault();back();
      }
    };
    layer.showModal();startWorld();sound('look');
    if(w.Native && w.Native.fishDisplay)w.Native.fishDisplay(true);
  }
  function close(){
    clearFishExt('fish-confirm','cf',fishExtNodes.cf);
    clearFishExt('fish-allot','al',fishExtNodes.al);
    if(!layer)return;
    if(world)world.close();
    world=overlay=null;loading=false;
    if(w.FishWalk)w.FishWalk.stop(false);
    try{layer.style.zIndex='';}catch(e0){}
    stopSound();layer.close();layer.remove();layer=null;pending=preview=null;
    w.FishLens.clear();
    if(w.Native && w.Native.fishDisplay)w.Native.fishDisplay(false);
    if(opener&&opener.isConnected)opener.focus({preventScroll:true});
    opener=null;
    if(w.__flushData)w.__flushData();
  }
  if(w.BackDispatcher)w.BackDispatcher.register('fish',function(){return !!back();},850);
  d.addEventListener('visibilitychange',function(){if(d.hidden&&audio){audio.pause();audio=null;}});
  w.FishGame={open:open,close:close,stats:achievementStats,isOpen:function(){return !!layer;}};
})(window,document);
