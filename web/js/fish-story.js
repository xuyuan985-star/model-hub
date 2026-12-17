/* Optional encounters use the existing move log. No additional RNG calls or save files. */
(function(w){
  'use strict';
  function create(seed){
    return {listens:[],heard:false,verified:false,signal:false,letter:false,date:false,roster:'',
      suspect:false,boat:false,inspection:false,hid:false,complied:0,tide:0,sealed:false,
      cat:false,traded:false,visited:[],events:{
        cat:2+seed%3,trade:5+(seed>>>3)%3,preacher:9+(seed>>>6)%2,stranger:11+(seed>>>8)%2}};
  }
  function option(id,place,heading,line,button,reply){
    return {id:id,place:place,heading:heading,line:line,button:button,reply:reply};
  }
  function choices(s){
    var p=s.plot,n=s.day,a=[];
    function add(){a.push(option.apply(null,arguments));}
    if(s.phase==='night' && !s.queue[s.next].asked){
      if(n===p.events.cat && !p.cat)
        add('cat','entry','小葵 · 门外','“你看见我家花生了吗？奇怪，连野猫都不叫了。”','隔门回应','小葵抱着空猫笼走了。远处响起一声很像人打喷嚏的猫叫。');
      if(n===p.events.trade && !p.traded)
        add('trade','entry','老莫 · 漂流的小船','“小老板，我不进屋。拿一罐咖啡，换我兜里这两瓶能量饮料？”',
          s.stock[0]?'交换补给':'没有咖啡','换到了两瓶能量饮料。老莫划着搪瓷盆，消失在拐角。');
      if((n===p.events.preacher||n===p.events.stranger)&&p.visited.indexOf(n)<0){
        var first=n===p.events.preacher;
        add('listen','entry',first?'迎潮者 · 门外':'无名者 · 门外',first?'“别拿绿灯照了。你听，连屋里的人都在学水声。”':'“别开门。我想在忘掉名字之前，再听一次正常人关门的声音。”',
          first?'听完布道　清醒 −2':'收下遗物　清醒 −1',first?'你听到了自己的声音在水下答应。':'门缝里躺着一枚还带着体温的贝壳。');
      }
      if(n===13&&p.tide&&!p.sealed)add('seal','entry','潮声 · 最后一夜','回声越来越近。要在接待最后一位来客前，把门底的缝隙封住吗？','封住门缝','你把湿布塞进缝里，回声断了。');
      return a;
    }
    if(s.phase!=='day')return a;
    if(n>=6&&n<=7&&!p.letter)
      add('letter','window','门缝下的旧信','涉水邮差举了举空邮袋。最后一封信是给 102 室的。','展开旧信','“别等最后一班船。去问管水表的，她抄过那天的数。”落款只剩半个日期。');
    if(n===9&&!p.roster){
      var demand='“我是物业督察。把 101 室的住户名册从门缝递给我。今晚要统一核查。”';
      add('keep','window','来历不明的督察',demand,'留下名册','督察没能说出物业撤离的日期。你把名册锁进了抽屉。');
      add('hand','window','来历不明的督察',demand,'交出名册　清醒 −1','督察拿走了名册。你听到纸张上盖章的声音。');
    }
    if(n===12&&!p.boat)add('boat','window','救生艇上的水手','“安置点早就封了！你们还在往那儿送人？”','听清喊话','高地已停止接收住客。水手指着楼道，让你留意黄雨衣。');
    if(p.inspection){
      if(p.boat)add('hide','window','楼梯间的黄雨衣','记录员站在门口，铅笔已经抵住了纸。','藏好住客，拒绝开门','记录员等了很久，在门上划了个叉。没有人被带走。');
      add('comply','window','楼梯间的黄雨衣','记录员站在门口，铅笔已经抵住了纸。','配合最后一次抽检','你让开了门口。');
    }
    s.queue.forEach(function(g,i){
      if(g.status!=='in'||!g.talked)return;
      var role=w.FishContent.roles[g.id][0],place='person-'+i;
      if(p.heard&&!p.verified&&n<=11&&(role==='minimax'||role==='perplexity'))
        add('verify',place,'96.3 MHz','那句插播的女声，能找出从哪里发来的吗？','核对频段',
          role==='minimax'?'MiniMax 把录音倒放。报时前的换气声里藏着一组坐标，等第十一天再听。':'Perplexity 把气压纸叠在波形上。两个峰对齐了，第十一天再听一次。');
      if(p.letter&&!p.date&&n<=9&&(role==='glm'||role==='wenxin'))
        add('date',place,'102 室旧信','姐姐究竟是哪天离开的？','核对日期',
          role==='glm'?'GLM 翻到最后一张拓印。撤离日的水表数和信封背面一致。':'〔文心的纸条〕“姐姐是在撤离前一天走的。背面写的是第二天的水表读数。”');
      if(n>=3&&n<=11&&!p.suspect&&(role==='llama'||role==='mistral'))
        add('suspect',place,'高地安置点','那些被带走的住客，后来有人见过吗？','核实去向',
          role==='llama'?'Llama 拿出了空白的签收单。“三趟转运，一份回执都没有。”':'Mistral 用法杖在地上画了一条路。“路障一直没挪过，车怎么上去？”');
    });
    return a;
  }
  function inspect(s,log,residents){
    var people=residents(s);
    s.plot.inspection=false;
    if(people.length<2){log(s,'记录员 · “屋里人不多，名册我先记下。”');return;}
    var g=people[0];g.status='taken';s.plot.complied++;
    log(s,'应急中心带走了 '+w.FishContent.roles[g.id][1]+' · “上面要求集中复检。”');
  }
  function act(s,id,log,residents){
    var p=s.plot,n=s.day;
    if(id==='radio'){
      if(s.phase!=='day'||n>13||p.listens.indexOf(n)>=0)return false;
      if(n===8&&p.listens.length>=3){p.heard=true;log(s,'失真女声 · 96.3 频道已经被水淹透了。');}
      if(n===11&&p.verified){p.signal=true;log(s,'锁定废弃深海声呐中继站。第 11 至 13 天，第 8 期通告的查验不耗精力。');}
      p.listens.push(n);return true;
    }
    var event=choices(s).find(function(x){return x.id===id;});
    if(!event)return false;
    switch(id){
      case 'trade':if(!s.stock[0])return false;s.stock[0]--;s.stock[1]+=2;p.traded=true;break;
      case 'listen':p.visited.push(n);p.tide++;s.sanity=Math.max(0,s.sanity-(n===p.events.preacher?2:1));break;
      case 'keep':case 'hand':p.roster=id;if(id==='hand')s.sanity--;break;
      case 'hide':p.inspection=false;p.hid=true;break;
      case 'comply':inspect(s,log,residents);break;
      case 'verify':p.verified=true;break;
      case 'seal':p.sealed=true;break;
      default:p[id]=true;
    }
    log(s,event.reply);
    if(!s.sanity){s.phase='end';s.result='sanity';}
    return true;
  }
  function ending(s,pop){
    var p=s.plot;
    if(p.tide&&!p.sealed&&s.sanity<=2&&s.queue.some(function(g){return g.status==='in'&&g.fake&&g.joined<13;}))return 'tide';
    if(p.roster==='hand'||(p.suspect&&p.boat&&!p.hid&&p.complied>=3))return 'seized';
    if(p.date&&p.roster==='keep'&&pop.real.some(function(g){return w.FishContent.roles[g.id][0]==='wenxin';}))return 'reunion';
    if(p.signal&&!pop.fake)return 'signal';
    return pop.fake?'remaining':'clear';
  }
  w.FishStory={create:create,choices:choices,act:act,inspect:inspect,ending:ending,
    free:function(s,j){return j===7&&s.plot.signal&&s.day>=11&&s.day<=13;}};
})(window);
