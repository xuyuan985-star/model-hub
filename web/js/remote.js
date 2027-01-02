/* DSH Go device pairing stays inside AI Work. Nothing in the pairing form is a chat message. */
(function(w,d){
  'use strict';
  var view={phase:'idle'}, panel,context, call, busy='', error='', timer, videoStream, tick=0, observing, decoder, generation=0;
  var esc=w.Core.esc;
  var clock, actionId=0, attempt=null;
  // A pending pairing belongs to this panel in this thread, never to the
  // global desktop connection. A remount must not reuse a late reply.
  function beginPair(){
    var bytes=w.crypto.getRandomValues(new Uint8Array(16));
    return {thread:context.thread,attempt:Array.from(bytes,function(b){return ('0'+b.toString(16)).slice(-2);}).join('')};
  }
  function discardPair(){
    var old=attempt;
    attempt=null;
    if(old)call('relay',Object.assign({action:'cancel'},old)).catch(function(){});
  }
  // Only these public setup strings can be copied. Never copy a ticket, fingerprint or code.
  var setup={
    site:'https://deepseek.com/harness/',
    plugin:'ds-harness-remote',
    desktop:'dsh plugin --profile desktop add -w ds-harness-remote'
  };
  function stopCamera(){
    generation++;clearTimeout(tick);
    if(videoStream)videoStream.getTracks().forEach(function(t){t.stop();});
    videoStream=null;
  }
  function leave(){
    stopCamera();clearTimeout(clock);
    if(attempt){
      ++actionId;clearTimeout(timer);busy='';error='';view={phase:'idle'};
      discardPair();
    }
    if(panel){
      panel.onclick=panel.onchange=panel.onkeydown=null;
      panel.textContent='';
    }
    panel=null;context=null;
    if(observing){observing.disconnect();observing=null;}
  }
  function shown(){return panel && panel.isConnected;}
  function button(k,label,main){
    return '<button type="button" class="'+(main?'wk-primary':'wk-link')+'" data-remote="'+k+'">'+label+'</button>';
  }
  function copyRow(key,label){
    return '<div class="pc-copy"><code>'+setup[key]+'</code>'+button('copy-'+key,label)+'</div>';
  }
  async function copySetup(key){
    if(!Object.prototype.hasOwnProperty.call(setup,key))return;
    try {
      if(w.Native&&w.Native.copy)w.Native.copy(setup[key]);
      else await navigator.clipboard.writeText(setup[key]);
      context.toast('已复制');
    } catch(_){context.toast('请长按文字复制');}
  }
  function guide(){
    return '<details class="pc-guide"><summary>电脑端怎么安装？</summary>'+
      '<ol><li>在电脑上下载并安装 DeepSeek Harness 桌面端。'+copyRow('site','复制网址')+'</li>'+
      '<li>打开「扩展 → 插件管理」，选从 npm 安装，填入插件名。'+copyRow('plugin','复制名称')+'</li>'+
      '<li>重启桌面端，在侧栏打开 Remote，在登录页选「DSH Go」。</li></ol>'+
      '<details><summary>用桌面端命令安装插件</summary><small>仅适用于桌面端自带的 dsh。在电脑终端运行后重启桌面端。</small>'+
      copyRow('desktop','复制命令')+'</details>'+
      '<small>没有「DSH Go」选项？请更新 Remote 插件，并确认配对服务支持扫码。</small></details>';
  }
  function expired(){
    return (view.phase==='offer'||view.phase==='code') && view.expires>0 && view.expires<=Date.now();
  }
  function problem(reason){
    var msg=String(reason||'');
    if(/配对码已失效/.test(msg))return '配对码已失效。请在电脑重新生成二维码，再用手机扫描。';
    if(/电脑身份不匹配/.test(msg))return '电脑指纹已变化。请在电脑端核实身份，确认前不要重新配对。';
    if(/电脑离线/.test(msg))return '电脑已离线。请唤醒电脑并打开 Remote，保持联网后点「重新连接」。';
    if(/电脑授权不可用/.test(msg))return '电脑授权不可用。核对电脑端授权后，可移除本机配对并重新扫码。';
    if(/无法连接配对服务/.test(msg))return '请检查两端网络和 Remote 服务地址，确认电脑端仍在运行。';
    if(/远程连接未完成/.test(msg))return '请在电脑查看绑定结果。若验证码输错，请重新生成二维码。';
    return msg;
  }
  function codeInfo(){
    return '<div class="pc-host"><b data-no-i18n>'+esc(view.name||'我的电脑')+'</b> · '+esc(view.platform||'DSH')+
      '<small data-no-i18n>'+esc(view.server||'')+'</small><small>电脑指纹</small><code>'+esc(view.fingerprint||'')+'</code></div>';
  }
  function webForm(){
    return '<details class="pc-web"><summary>使用 DSH Web 地址</summary><p class="wk-hint">仅用于已有 HTTPS 服务的电脑。粘贴本次启动链接，退出应用后需重连。</p>'+
      '<input type="password" id="wkPair" autocomplete="off" placeholder="https://主机/?token=…"><button class="wk-link" data-work="pair">本次连接</button></details>';
  }
  function paint(){
    if(!shown())return;
    var p=view.phase,h='',s=w.Workbench.state(), issue=error||view.error;
    var en=d.documentElement.lang==='en';
    if(busy){
      h='<div class="pc-busy" role="status"><i></i>'+esc(s.phase||busy)+'</div>';
    }else if(s.remote&&(!view.saved||!s.relayAuto)){
      h='<b>'+esc(s.remote)+'</b><p class="wk-hint">本次通过 DSH Web 连接。</p><button class="wk-link" data-work="disconnect">断开连接</button>';
    }else if(view.saved){
      var states={connected:'已连接',connecting:'连接中…',reconnecting:'正在自动重连…',failed:'连接中断',disconnected:'未连接'};
      h='<b class="pc-state">'+(states[p]||'未连接')+'</b>'+codeInfo();
      if(p==='connected'){
        h+='<p class="wk-hint">回到当前会话，发送「发给电脑，帮我…」。每个会话的电脑任务单独记录。</p>'+
        button('chat','回到对话',true)+'<div class="wk-actions">'+button('list','查询主机状态')+
        '<button class="wk-link" data-work="pcStop">停止本轮任务</button></div><small data-pc-info></small>';
      }
      h+='<div class="wk-actions">'+(p==='disconnected'||p==='failed'?button('connect','重新连接',true):button('disconnect','断开连接'))+button('forget','移除本机配对')+'</div>';
      if(p==='failed'&&view.auto)h+=button('disconnect',en?'Turn off auto-reconnect':'关闭自动重连');
      if(p==='disconnected')h+=webForm();
    }else if(p==='saving'){
      h='<div role="status">'+(en?'Saving on your phone…':'正在手机上保存配对…')+'</div>';
    }else if(p==='unsaved'&&attempt){
      h='<b>'+(en?'Computer confirmed':'电脑已确认')+'</b><p class="wk-hint">'+
        (en?'Retry saving here without another code. Leaving may require a new scan.':'留在此页重试保存，无需再次输入验证码。离开后可能需要重新扫码。')+
        '</p><div class="wk-actions">'+button('cancel','取消')+button('retrySave',en?'Retry save':'重试保存',true)+'</div>';
    }else if(expired() || (p==='offer'||p==='server')&&/配对码已失效/.test(issue)){
      h='<b>本次配对已过期</b><p class="wk-hint">请在电脑上重新生成配对二维码，旧码不能继续使用。</p>'+
        button('cancel','返回重新配对',true);
      issue='';
    }else if(p==='server'){
      h='<b>核对服务地址</b><p class="pc-origin" data-no-i18n>'+esc(view.server)+'</p><p class="wk-hint">确认与电脑 Remote 显示的地址一致，再查询电脑信息。</p>'+
        '<div class="wk-actions">'+button('cancel','取消')+button('resolve','查询电脑',true)+'</div>';
    }else if(p==='offer'){
      h='<b>这是你的电脑吗？</b>'+codeInfo()+'<p class="wk-hint">核对名称和指纹。配对后进入 AI 工作会自动重连。</p>'+
        '<div class="wk-actions">'+button('cancel','取消')+button('claim','确认配对',true)+'</div>';
    }else if(p==='code'){
      h='<b>在电脑 Remote 中输入验证码</b><div class="pc-code" data-no-i18n>'+esc(view.code)+'</div>'+
        '<p class="wk-hint">核对申请手机后点「确认绑定」。验证码只能提交一次，请勿转发。</p>'+
        '<div class="pc-wait"><span data-pc-left></span>'+button('cancel','取消配对')+'</div>';
    }else{
      h='<b>在电脑打开 DeepSeek Harness</b>'+
        '<p class="pc-path">Remote → DSH Go → 生成配对二维码</p>'+guide()+
        '<p class="wk-hint">用手机扫码并核对电脑指纹，再将手机显示的 8 位验证码填回电脑，点「确认绑定」。</p>'+
        (!s.ready?'<p class="wk-hint">首次配对需准备本机环境，请预留 1.6 GB。</p>':'')+
        '<div class="wk-actions">'+button('scan','扫码配对',true)+button('photo','从相册识别')+'</div>'+
        '<input id="pcPhoto" type="file" accept="image/*" hidden><div class="pc-paste"><input id="pcTicket" type="password" autocomplete="off" autocorrect="off" spellcheck="false" aria-label="Remote 配对链接" placeholder="粘贴 Remote 配对链接">'+button('paste','继续')+'</div>'+
        '<small>二维码在手机上识别，链接和验证码不会发给聊天模型。</small>'+webForm();
      if(s.relaySaved)h+=button('forget','移除本机配对');
    }
    if(attempt&&!busy&&['server','offer','code'].includes(p))
      h+='<small>'+(d.documentElement.lang==='en'?'Leaving this panel cancels unfinished pairing.':'离开此页将取消未完成的配对。')+'</small>';
    panel.innerHTML='<p class="wk-warn pc-error" role="alert"></p>'+h;
    panel.querySelector('.pc-error').textContent=busy?'':problem(issue);
    remaining();
  }
  function remaining(){
    clearTimeout(clock);
    if(!shown()||busy)return;
    var el=panel.querySelector('[data-pc-left]');
    if(!el&&!(view.phase==='offer'&&panel.querySelector('[data-remote=claim]')))return;
    if(expired()){paint();return;}
    if(!(view.expires>0))return;
    var seconds=Math.ceil((view.expires-Date.now())/1000);
    if(el)el.textContent=Math.floor(seconds/60)+':'+('0'+seconds%60).slice(-2);
    clock=setTimeout(remaining,Math.min(1000,Math.max(1,view.expires-Date.now())));
  }
  function sync(next){
    var old=view.phase;
    view=next||{phase:'idle'};
    if(!view.phase)view.phase='idle';
    if(view.saved||view.phase==='idle')attempt=null;
    else if(view.phase==='failed'&&attempt)discardPair();
    if(view.phase==='connected'&&old!=='connected')w.Core.emit('computerConnected');
    if(view.phase==='connected'&&old!=='connected'&&context){
      context.toast('已连接电脑');
      if(shown())context.refresh();
    }
  }
  function poll(){
    clearTimeout(timer);
    if(!['code','saving','connecting','reconnecting'].includes(view.phase)&&!(shown()&&view.phase==='connected'))return;
    timer=setTimeout(async function(){
      if(busy||d.hidden){poll();return;}
      var seq=actionId;
      try{
        var v=await call('relay',Object.assign({action:'status'},attempt));
        if(seq!==actionId)return;
        if(!busy && JSON.stringify(v)!==JSON.stringify(view)){sync(v);paint();}
      }catch(e){if(seq!==actionId)return;if(attempt)discardPair();error=e.message;view=view.saved?Object.assign({},view,{phase:'failed'}):{phase:'failed'};paint();}
      poll();
    },view.phase==='connected'?4500:1200);
  }
  async function act(key,text){
    if(busy)return;
    if(key==='claim'&&expired()){paint();return;}
    if(key==='forget'){
      var original=panel, originalId=actionId;
      var okFg=await w.LayerStack.confirm({title:'移除电脑配对',text:'移除此手机保存的电脑配对和任务关联？如需撤销授权，请同时在电脑 Remote 插件中移除此设备。',okText:'移除配对',cancelText:'取消',danger:true}).catch(function(){return false;});
      if(!okFg||panel!==original||!shown()||originalId!==actionId)return;
    }
    if(key==='inspect')attempt=beginPair();
    if(['resolve','claim','retrySave','cancel'].includes(key)&&(!attempt||attempt.thread!==context.thread))return;
    var seq=++actionId;
    stopCamera();clearTimeout(timer);error='';
    busy=({inspect:'正在识别配对信息…',resolve:'正在查询电脑…',claim:'正在申请配对…',retrySave:d.documentElement.lang==='en'?'Saving…':'正在保存配对…',connect:'正在连接电脑…',restore:'正在恢复连接…'})[key]||'正在更新…';
    paint();
    try{
      var v=await call('relay',Object.assign({action:key,text:text},attempt));
      if(seq!==actionId)return;
      sync(v);
      if(['disconnect','forget'].includes(key)&&shown())context.refresh();
    }catch(e){
      if(seq!==actionId)return;
      if(key==='inspect'||key==='cancel'){discardPair();view={phase:'idle'};}
      error=e.message;
    }
    if(seq===actionId){busy='';paint();poll();}
  }
  function loadDecoder(){
    if(w.jsQR)return Promise.resolve(w.jsQR);
    if(!decoder)decoder=new Promise(function(resolve,reject){
      var tag=d.createElement('script');tag.src='vendor/jsQR.js';tag.onload=function(){resolve(w.jsQR);};
      tag.onerror=function(){decoder=null;reject(new Error('无法加载二维码识别器'));};d.head.appendChild(tag);
    });
    return decoder;
  }
  function decode(el,width,height,max){
    var cv=d.createElement('canvas'),k=Math.min(1,max/Math.max(width,height));
    cv.width=Math.max(1,Math.round(width*k));cv.height=Math.max(1,Math.round(height*k));
    var ctx=cv.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(el,0,0,cv.width,cv.height);
    var hit=w.jsQR(ctx.getImageData(0,0,cv.width,cv.height).data,cv.width,cv.height,{inversionAttempts:'attemptBoth'});
    return hit&&hit.data;
  }
  async function photo(file){
    if(!file)return;
    var n=generation,src=URL.createObjectURL(file);
    try{
      var img=new Image();img.src=src;await Promise.all([img.decode(),loadDecoder()]);
      if(n!==generation||!shown())return;
      var raw=decode(img,img.naturalWidth,img.naturalHeight,1740);
      if(!raw)throw new Error('没有找到二维码，请截取完整配对码再试');
      inspect(raw);
    }catch(e){if(n===generation&&shown()){error='未能识别图片，请使用清晰的配对二维码';paint();}}
    finally{URL.revokeObjectURL(src);}
  }
  async function camera(){
    var n=++generation;
    var allowed=false;
    try{allowed=await context.camera();}catch(_){}
    if(n!==generation||!shown())return;
    if(!allowed){error='未开启相机，可改用相册或配对链接';paint();return;}
    panel.innerHTML='<div class="pc-scanner"><video autoplay muted playsinline></video><span></span></div><p class="wk-hint">请对准电脑上 Remote 插件的二维码</p>'+button('back','取消扫码');
    try{
      await loadDecoder();
      if(n!==generation||!shown())return;
      var stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280}}});
      if(n!==generation||!shown()){stream.getTracks().forEach(function(t){t.stop();});return;}
      videoStream=stream;
      var video=panel.querySelector('video');video.srcObject=stream;await video.play();
      function frame(){
        if(n!==generation||!shown())return;
        if(video.readyState>=2){
          var text=decode(video,video.videoWidth,video.videoHeight,960);
          if(text){inspect(text);return;}
        }
        tick=setTimeout(frame,280);
      }
      frame();
    }catch(e){if(n===generation){stopCamera();error='相机未就绪，可使用相册识别或粘贴链接';paint();}}
  }
  function inspect(text){
    text=String(text||'').trim();
    if(!shown()||!call||busy)return;
    var state=w.Workbench.state();
    if(view.saved||state.relaySaved||state.remote||['server','offer','code','saving','unsaved'].includes(view.phase)){
      error=state.remote?'请先断开当前电脑连接，再配对其他电脑。':view.saved||state.relaySaved?
        '请先移除本机保存的配对，再连接其他电脑。':'配对进行中。要更换二维码，请先取消本次配对。';
      paint();return;
    }
    var legacy=false;
    if(text[0]==='{'&&text.length<=4096){
      try{var data=JSON.parse(text);legacy=data.type==='dsh.remote.pairing'&&/^https:\/\//i.test(data.serverUrl);}catch(_){}
    }
    if(text.length>4096||!(legacy||/^https:\/\/[^/?#@\\\s]+\/pair#v1\.[A-Za-z0-9_-]{43}$/i.test(text))){
      stopCamera();
      error=/^dshgo:\/\/pair/i.test(text)?'这是 DSH Go 的局域网配对码。请在电脑 Remote 插件中生成配对二维码。':
        /[?&]token=/i.test(text)?'这是 DSH Web 启动链接。请在下方展开「使用 DSH Web 地址」。':
        '请扫描 Remote 配对二维码，或粘贴完整的 HTTPS 配对链接。';
      paint();
      if(/[?&]token=/i.test(text)&&panel.querySelector('.pc-web'))panel.querySelector('.pc-web').open=true;
      return;
    }
    act('inspect',text);
  }
  function mount(el,ctx,op){
    // Workbench can redraw the same panel without the user leaving it.
    if(el&&attempt&&context&&context.thread===ctx.thread){
      stopCamera();clearTimeout(clock);
      if(observing)observing.disconnect();
      if(panel&&panel!==el){panel.onclick=panel.onchange=panel.onkeydown=null;panel.textContent='';}
    }else leave();
    context=ctx;call=op;panel=el;
    if(!el)return;
    error='';
    observing=new MutationObserver(function(){if(!shown())leave();});
    observing.observe(ctx.el,{childList:true,subtree:true});
    el.onclick=async function(e){
      var b=e.target.closest('button[data-remote]');if(!b||busy||el!==panel||b.disabled||b.closest('[hidden]'))return;
      var k=b.dataset.remote;
      if(k.indexOf('copy-')===0)return copySetup(k.slice(5));
      if(k==='chat'){ctx.back();return;}
      if(k==='scan')return camera();
      if(k==='photo'){el.querySelector('#pcPhoto').click();return;}
      if(k==='paste'){var t=el.querySelector('#pcTicket');var raw=t.value;t.value='';inspect(raw);return;}
      if(k==='back'){stopCamera();paint();return;}
      if(k==='list'){
        var s=w.Workbench.state(),out=el.querySelector('[data-pc-info]');
        try{
          var list=await call('pcList',{host:s.remote,thread:ctx.thread,pairing:s.pairing});
          var count=list.filter(function(a){return a.running;}).length;
          out.innerHTML='<span>会话数</span> '+Number(list.length)+' · <span>运行中的会话</span> '+count;
        }catch(e){out.textContent=e.message;}
        return;
      }
      if(['cancel','resolve','claim','retrySave','connect','disconnect','forget'].includes(k))await act(k);
    };
    el.onchange=function(e){if(e.target.id==='pcPhoto'){stopCamera();photo(e.target.files[0]);}};
    el.onkeydown=function(e){
      if(e.target.id==='pcTicket'&&e.key==='Enter'&&!e.isComposing){
        e.preventDefault();e.stopPropagation();el.querySelector('[data-remote=paste]').click();
      }
    };
    paint();poll();
    var ws=w.Workbench.state();
    if(ws.relaySaved&&!view.saved&&!busy)act('status');
  }
  function restore(op){
    call=op;
    var s=w.Workbench.state();
    if(s.relayReady&&s.relayAuto&&!s.remote&&!busy)act('restore');
  }
  d.addEventListener('visibilitychange',function(){
    if(d.hidden&&shown()&&panel.querySelector('.pc-scanner')){stopCamera();paint();}
    if(!d.hidden)remaining();
  });
  w.RemoteUI={mount:mount,restore:restore,leave:leave,inspect:inspect};
})(window,document);
