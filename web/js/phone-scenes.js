/* 有明确终点的手机任务。本地流程只持有当前屏，不保存界面或上传给模型。
 * 每个动作仍经过同一个原生任务、包名校验、暂停和审批。 */
(function(w){
  'use strict';
  var qq='com.tencent.mobileqq',bili='tv.danmaku.bili';
  var platforms={'哔哩哔哩':bili,'b站':bili,'bilibili':bili,'抖音':'com.ss.android.ugc.aweme','抖音极速版':'com.ss.android.ugc.aweme.lite','快手':'com.smile.gifmaker'};
  var digit='一二三四五六七八九';
  function num(s){return s==='两'?2:Number(s)||digit.indexOf(s)+1;}
  function parse(goal){
    var s=String(goal||'').trim().replace(/^(?:请|麻烦)?(?:帮我)?/,'');
    var m=s.match(/^(?:打开|在|用)?\s*QQ\s*[，, ]*(?:给|向|回复)\s*(?:[「“"]([^」”"\n]{1,30})[」”"]|([\w\u4e00-\u9fff]{1,18}?))\s*(写草稿|输入草稿|草稿|发送(?:一条)?(?:消息)?|发消息|回复|消息|试填)\s*[:：]?\s*[「“"]([^」”"\n]{1,240})[」”"]\s*([，,]?(?:不发送|不要发送|只写草稿|然后清除|并清除))?[。！!]?$/i);
    if(m && (m[1]||m[2]).trim() && m[4].trim()){
      var to=(m[1]||m[2]).trim(),send=/^(发送|发消息)/.test(m[3])&&!m[5],clear=m[3]==='试填'&&/清除/.test(m[5]);
      if(m[2]&&/(?:不|不要|别|禁止|暂缓|取消|不用|切勿|不许)$/.test(to))send=false;
      return {kind:'qq',pkg:qq,to:to,body:m[4],send:send,clear:clear,
        title:'QQ · '+(send?'确认后发送给':clear?'试填后清除':'只写草稿')+'「'+to+'」',
        note:send?'只发送一次。发送前会再次核对收件人和正文。':'有原草稿或找不到唯一联系人时停止，不发送。'};
    }
    m=s.match(/^(?:打开|在)?\s*(哔哩哔哩|B站|bilibili|抖音极速版|抖音|快手)\s*[，, ]*(?:里|上)?(?:刷|看|浏览)\s*([1-9一二两三四五六七八九])\s*(?:条|个)(?:短|竖屏)?视频(?:[，, ]*每条(?:停留|看)\s*([1-9]\d?)\s*秒)?[。！!]?$/i);
    if(m){
      var seconds=+(m[3]||5);
      if(seconds<2||seconds>30)return null;
      return {kind:'feed',pkg:platforms[m[1].toLowerCase()],count:num(m[2]),seconds:seconds,
        title:m[1]+' · 浏览 '+num(m[2])+' 条视频',note:'从'+(platforms[m[1].toLowerCase()]===bili?'推荐页或':'')+'当前竖屏视频开始，每条停留 '+seconds+' 秒。不点赞、关注或评论。'};
    }
    m=s.match(/^打开([^，,。\n]{1,20})[，, ]+按(?:屏幕)?提示点(?:击)?数字[，, ]*(?:连续完成|完成|最多|共)?([1-9一二两三四五六七八九])(?:题|次)[。！!]?(?:只操作这个应用，不点重新开始。)?$/);
    if(m && m[1].trim() && !/[「」“”]/.test(m[1]))return {kind:'number',app:m[1].trim(),count:num(m[2]),title:m[1]+' · 按提示点数字 '+num(m[2])+' 次',
      note:'仅点与当前题目匹配的数字按钮。没有明确提示、按钮重名或题目没有变化时停止。'};
    // Exact user-supplied label only. Never return arbitrary page text.
    m=s.match(/^打开\s*([\u3400-\u9fffA-Za-z0-9_.+ -]{2,64}?)[，, ]+\s*(?:只|仅)?(?:看看|看一下|核对|确认|检查)(?:当前)?(?:屏幕|页面|界面)?(?:上)?(?:有没有|是否有|是否显示)\s*[「“"]([^「」“”"\n]{1,24})[」”"]\s*(按钮|文字|标签)?[。？！!?]?$/);
    var en=!m && s.match(/^(?:please )?open ([\u3400-\u9fffA-Za-z0-9_.+ -]{2,64}?) (?:and )?check for (?:the )?(button|label|text) (?:["“]([^"“”\n]{1,24})["”]|([a-z0-9_+-]{1,24}))[.!?]?$/i);
    if(en)m=[null,en[1],en[3]||en[4],en[2]];
    if(m && m[1].trim() && m[2].trim()){
      var app=m[1].trim(),label=m[2].trim(),button=/^(?:按钮|button)$/i.test(m[3]);
      return {kind:'checkLabel',button:button,app:app,needle:label,title:app+' · 核对「'+label+'」'+(button?'按钮':'标签'),
        note:'打开后只在本机读屏核对，不点击、不上传界面。'};
    }
    m=s.match(/^打开([^，,。\n「」“”]{1,20})[，, ]+(?:最多)?向下滚动([1-9一二两三四五六七八九])次(?:，|,| )?查找「([^「」\n]{1,32})」([，, ]+找到后返回)?[。！!]?$/);
    if(m&&m[1].trim()&&m[3].trim())return {kind:'find',app:m[1].trim(),count:num(m[2]),needle:m[3].trim(),back:!!m[4],
      title:m[1].trim()+' · 最多向下滚动 '+num(m[2])+' 次',
      note:'只在本机逐屏核对文字，不点击结果。'+(m[4]?'找到唯一匹配后返回一次。':'找到后停在原处。')};
    return null;
  }
  function stop(why){throw new Error(why);}
  function single(list){return list.length===1?list[0]:null;}
  function exact(s,label){return single(s.elements.filter(function(e){return e.label===label && !e.editable && e.enabled!==false;}));}
  function box(e){return String(e.bounds||'').split(',').map(Number);}
  function field(s){return single(s.elements.filter(function(e){return e.editable&&!e.secret&&!e.password&&e.enabled!==false;}));}
  function inChat(s,to){
    var title=exact(s,to), input=field(s);
    return title && input && box(title)[3]<s.screenHeight*.2 && box(input)[1]>s.screenHeight*.25 &&
      !/群聊设置|群成员|群公告|搜索结果/.test(s.text) && !/search|搜索/i.test(input.viewId+' '+input.label);
  }
  function messageInput(s,job,value){
    if(!inChat(s,job.to))stop('未核实聊天标题和输入框，请先打开目标单聊。');
    var e=field(s);
    if(e.value!==value)stop('聊天输入框已有内容或刚被修改，已保留原文。');
    return e;
  }
  async function run(job,exec,wait){
    var pkg=job.pkg, s;
    async function act(tool,args,label){
      var r=await exec(tool,args,label);
      var page=r && r.snapshot;
      // The player can replace its Activity before the new tree exists. Only
      // observe the transition, never reissue the original click/back/swipe.
      if(job.kind==='feed' && tool!=='screen'){
        for(var poll=0;poll<4;poll++){
          if(page && (page.secure || (page.packageName && page.packageName!==pkg)))break;
          if(page && page.id && page.packageName && !page.hidden && !page.unreadable && Array.isArray(page.elements))break;
          await wait(180+poll*130);
          var read=await exec('screen',{},'等待视频界面加载');
          page=read && read.snapshot;
        }
      }
      if(!page||page.hidden||page.unreadable||page.secure||!page.id||!page.packageName||!Array.isArray(page.elements))
        stop('当前界面不可读，已停止。请确认目标应用已打开。');
      if(!pkg && tool==='open' && (page.appLabel===job.app || job.kind==='checkLabel' && page.packageName===job.app))pkg=page.packageName;
      if(page.packageName!==pkg)stop('已离开指定应用，后续动作已停止。');
      s=page;
    }
    async function check(test){
      for(var i=0;i<4&&!test();i++){
        await wait(170+i*95);
        await act('screen',{},'核对界面');
      }
      return !!test();
    }
    function tap(e,label,guard){
      if(!e||e.enabled===false||e.secret||e.password)stop('没有找到唯一可用的控件，请核对当前界面。');
      return act('tap',Object.assign({screen:s.id,id:e.id,expected_app:pkg},guard),label);
    }
    function write(e,value,guard,label){
      if(!e||!e.focused)stop('输入框没有获得焦点，请在目标对话里点一下输入框。');
      return act('type',Object.assign({screen:s.id,id:e.id,expected_app:pkg,submit:false,text:value},guard),label);
    }
    await act('open',{app:pkg||job.app},'打开'+(job.app||job.title.split(' · ')[0]));
    if(job.kind==='checkLabel'){
      // The launch snapshot can still describe the splash screen. Only
      // use a fresh read from the same package, never a screenshot.
      var initial=s.id;
      for(var attempt=0;attempt<3;attempt++){
        await wait(180+attempt*120);
        await act('screen',{expected_app:pkg,image:false,detail:true},'核对当前页面');
        if(s.id===initial || s.captureComplete!==true || s.keyboardShown || !s.elements.length)continue;
        var matches=s.elements.filter(function(e){
          return !e.password && !e.secret && !e.editable && typeof e.label==='string' && e.label.trim()===job.needle;
        });
        if(!matches.length)continue;
        var label='「'+job.needle+'」';
        if(!job.button)return {verified:true,text:'已核实当前页面有'+label+'标签。没有点击。'};
        if(matches.some(function(e){return e.clickable===true && e.enabled===true;}))
          return {verified:true,text:'已核实当前页面有标为可点击的'+label+'控件。没有点击。'};
        return {verified:false,text:'读到了'+label+'标签，但未能确认是可用按钮。没有点击。'};
      }
      return {verified:false,text:'未能从当前页面的可读控件中核实目标。没有点击。'};
    }
    if(job.kind==='find'){
      var pages=[];
      for(var pageNo=0;pageNo<=job.count;pageNo++){
        var labels=s.elements.filter(function(e){return !e.editable&&!e.secret&&!e.password&&e.label;})
          .map(function(e){return e.label;});
        var hits=labels.filter(function(t){return t===job.needle;}).length;
        if(hits>1)stop('可见区域有同名内容，已停在当前页，没有返回。');
        if(hits===1){
          if(job.back)await exec('key',{key:'back',screen:s.id,expected_app:pkg,expected_prompt:job.needle},'核对目标并返回一次');
          return '已找到指定文字，向下滚动 '+pageNo+' 次。'+(job.back?'已发出一次返回操作。':'已停在当前页。');
        }
        var signature=JSON.stringify(labels);
        if(!labels.length||pages.includes(signature))stop('可见内容没有变化或无法读取，已停止滚动，没有重复操作。');
        if(pageNo===job.count)break;
        pages.push(signature);
        await wait(280);
        await act('scroll',{screen:s.id,expected_app:pkg,direction:'down'},'向下滚动 '+(pageNo+1)+' / '+job.count);
      }
      return '已到指定滚动次数，未发现完全匹配的文字。没有点击或返回。';
    }
    if(job.kind==='number'){
      function prompt(){return single(s.elements.filter(function(e){return !e.editable&&!e.clickable&&/^请?(?:点|点击|选择)(?:数字)?\s*[:：]?\s*\d{1,3}$/.test(e.label);}));}
      for(var i=0;i<job.count;i++){
        if(!await check(prompt))stop('未找到唯一的数字题目，已完成 '+i+' 次点击。');
        var question=prompt().label,answer=question.match(/\d+$/)[0],button=exact(s,answer);
        if(!button||!button.clickable)stop('数字按钮缺失或重名，已停止。');
        await tap(button,'第 '+(i+1)+' 题 · 点击 '+answer,{expected_prompt:question});
        if(!await check(function(){return (prompt() && prompt().label!==question)||/挑战完成|游戏结束|已通关/.test(s.text);}))
          stop('无法确认题目变化，没有重复点击。');
        if(!prompt())return '已点击 '+(i+1)+' 次，看到结束提示。'+((s.text||'').match(/答对\s*\d+\s*题[，, ]+答错\s*\d+\s*题/)||[''])[0];
      }
      return '已按屏幕提示完成 '+job.count+' 次点击，已停止。';
    }
    if(job.kind==='feed'){
      var seen=[];
      function videoCards(){
        if(!/推荐/.test(s.text)||!/热门|直播/.test(s.text))return [];
        return s.elements.filter(function(e){
          var b=box(e);
          return e.enabled!==false && e.clickable && /^视频[,，]/.test(e.label) && !/推广|广告|购物|带货|直播|活动/.test(e.label) &&
            b[3]-b[1]>s.screenHeight*.12 && b[2]-b[0]>s.screenWidth*.35;
        });
      }
      function playing(){return /弹幕|简介|播放设置|倍速|暂停/.test(s.text)&&/评论|投币|收藏|简介/.test(s.text)&&
        !/播放失败|网络异常|重新加载|视频已失效|登录后观看|需要会员/.test(s.text)&&!videoCards().length;}
      function vertical(){
        return /评论/.test(s.text) && /分享|转发/.test(s.text) && /点赞|喜欢|关注/.test(s.text) &&
          !/弹窗|登录后|直播中|青少年模式|打开应用|正在下载/.test(s.text) && !field(s);
      }
      if(pkg===bili && await check(function(){return videoCards().length||vertical();}) && videoCards().length){
        function videoId(e){return e.label.split(/[,，](?:播放|时长|弹幕|\d+(?:\.\d+)?万?(?:播放|弹幕))/)[0];}
        for(var j=0;j<job.count;j++){
          var card=videoCards().find(function(e){return seen.indexOf(videoId(e))<0;});
          if(!card)stop('没有找到下一张可核对的视频卡，已浏览 '+seen.length+' 条。');
          seen.push(videoId(card));
          await tap(card,'打开第 '+(j+1)+' 条视频');
          if(!await check(playing))stop('未能核对视频详情，已停止。不会重复打开。');
          await wait(job.seconds*1000);
          await act('screen',{},'确认仍在播放页');
          if(!playing())stop('已离开播放页，停止浏览。');
          await act('key',{screen:s.id,key:'back',expected_app:pkg},'返回推荐页');
          if(!await check(function(){return videoCards().length;}))stop('已打开 '+seen.length+' 条视频，未确认返回到推荐页，已停止。');
        }
        return '已打开 '+seen.length+' 条不同的视频详情，每条停留 '+job.seconds+' 秒，已返回推荐页。没有互动。';
      }
      if(!await check(vertical))stop('请先进入竖屏短视频播放页，再发起浏览。');
      function identity(){
        return s.elements.filter(function(e){return !e.editable && e.label && e.label.length>5 &&
          !/^\d|播放进度|评论|点赞|收藏|分享|推荐|广告/.test(e.label);}).map(function(e){return e.label;}).join('|');
      }
      for(var k=0;k<job.count;k++){
        var old=identity();
        if(!old||seen.includes(old))stop('没有辨认出新视频，已停止翻页。');
        seen.push(old);
        await wait(job.seconds*1000);
        await act('screen',{},'核对当前视频');
        if(!vertical()||identity()!==old)stop('当前视频已变化，已停止翻页。');
        if(k+1===job.count)break;
        await act('scroll',{screen:s.id,expected_app:pkg,direction:'down'},'切换下一条');
        if(!await check(function(){return vertical()&&identity()&&identity()!==old;}))stop('未确认视频切换，没有重复滑动。');
      }
      return '已浏览 '+seen.length+' 条视频，已停止翻页。没有互动。';
    }
    function readySearch(){
      var e=field(s);
      return e && !e.value && /搜索|取消/.test(s.text);
    }
    function contact(){
      if(!s.captureComplete||!field(s)||field(s).value!==job.to)return null;
      var hits=s.elements.filter(function(e){return !e.editable && e.enabled!==false &&
        (e.label===job.to||e.label.startsWith(job.to+',')||e.label.startsWith(job.to+'，')) &&
        !/群聊|群成员|聊天记录|公众号|服务号|搜索历史/.test(e.label);});
      var match=single(hits);
      return match && match.clickable ? match : null;
    }
    if(!inChat(s,job.to)){
      if(!await check(function(){return inChat(s,job.to)||exact(s,'搜索')||readySearch();}))
        stop('请先切到 QQ 消息列表，或打开目标单聊。没有输入内容。');
      if(!inChat(s,job.to)){
        if(!readySearch())await tap(exact(s,'搜索'),'打开 QQ 搜索');
        if(!await check(function(){return readySearch()&&field(s).focused;}))
          stop('当前 QQ 搜索框无法安全填写。请先在 QQ 打开「'+job.to+'」单聊，再回到灵搭发起任务。没有输入内容。');
        await write(field(s),job.to,{expected_value:''},'查找指定联系人');
        await wait(400);
        if(!await check(contact))stop('未找到唯一匹配的联系人，请手动打开目标单聊。');
        await tap(contact(),'进入目标会话');
        if(!await check(function(){return inChat(s,job.to);}))stop('无法核对对话标题，未输入消息。请手动打开目标单聊。');
      }
    }
    var input=messageInput(s,job,''),guard={expected_title:job.to,expected_value:''};
    if(!input.focused){
      await tap(input,'聚焦消息输入框',guard);
      await check(function(){return inChat(s,job.to) && field(s).focused;});
    }
    await write(messageInput(s,job,''),job.body,guard,'填写草稿');
    var written=messageInput(s,job,job.body);
    var match={expected_title:job.to,expected_value:job.body};
    if(job.clear){
      await write(written,'',match,'仅清除刚才试填的文字');
      messageInput(s,job,'');
      return '已在 QQ「'+job.to+'」试填并清除本次草稿，未发送。';
    }
    if(!job.send)return '已在 QQ「'+job.to+'」写好草稿，未发送。';
    var send=exact(s,'发送');
    if(!send||!send.clickable||!s.captureComplete||/群聊|群资料|群设置/.test(s.text))
      stop('无法确认唯一的单聊发送按钮，请手动核对草稿。');
    await tap(send,'请确认联系人及发送内容',match);
    if(!inChat(s,job.to)||field(s).value!==''||/重发|发送失败/.test(s.text))
      stop('发送结果未确认，已停止，不会自动重发。');
    return '已在 QQ「'+job.to+'」点击一次发送，输入框已清空。请在 QQ 查看送达状态。';
  }
  w.PhoneScenes={parse:parse,run:run};
})(window);
