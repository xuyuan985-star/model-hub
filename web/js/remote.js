/* DSH Go device pairing stays inside AI Work. Nothing in the pairing form is a chat message. */
(function(w,d){
  'use strict';
  var view={phase:'idle'}, panel,context, call, busy='', error='', timer, videoStream, tick=0, observing, decoder, generation=0;
  var esc=w.Core.esc;
  function stopCamera(){
    generation++;clearTimeout(tick);
    if(videoStream)videoStream.getTracks().forEach(function(t){t.stop();});
    videoStream=null;
  }
  function leave(){
    stopCamera();panel=null;
    if(observing){observing.disconnect();observing=null;}
  }
  function shown(){return panel && panel.isConnected;}
  function button(k,label,main){
    return '<button type="button" class="'+(main?'wk-primary':'wk-link')+'" data-remote="'+k+'">'+label+'</button>';
  }
  function codeInfo(){
    return '<div class="pc-host"><b>'+esc(view.name||'我的电脑')+'</b> · '+esc(view.platform||'DSH')+
      '<small>'+esc(view.server||'')+'</small><small>电脑指纹</small><code>'+esc(view.fingerprint||'')+'</code></div>';
  }
  function webForm(){
    return '<details class="pc-web"><summary>使用 DSH Web 地址</summary><p class="wk-hint">仅支持 HTTPS，退出应用后需要重新连接。</p>'+
      '<input type="password" id="wkPair" autocomplete="off" placeholder="https://主机/?token=…"><button class="wk-link" data-work="pair">本次连接</button></details>';
  }
  function paint(){
    if(!shown())return;
    var p=view.phase,h='',s=w.Workbench.state();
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
      if(p==='disconnected')h+=webForm();
    }else if(p==='server'){
      h='<b>核对配对服务</b><p class="pc-origin">'+esc(view.server)+'</p><p class="wk-hint">请与电脑上的 Remote 服务地址核对。确认后才会向此地址查询配对信息。</p>'+
        '<div class="wk-actions">'+button('cancel','取消')+button('resolve','查询电脑',true)+'</div>';
    }else if(p==='offer'){
      h='<b>这是你的电脑吗？</b>'+codeInfo()+'<p class="wk-hint">核对名称和指纹。配对后会记住这台电脑，进入 AI 工作时自动重连。</p>'+
        '<div class="wk-actions">'+button('cancel','取消')+button('claim','确认配对',true)+'</div>';
    }else if(p==='code'){
      h='<b>在电脑的 Remote 插件中输入</b><div class="pc-code" aria-live="polite">'+esc(view.code)+'</div>'+
        '<p class="wk-hint">等待电脑确认 · <span data-pc-left></span><br>验证码仅用于本次配对，请勿发给他人。</p>'+button('cancel','取消配对');
    }else{
      h='<b>DSH Remote · 实验功能</b><p class="wk-hint">在电脑打开 DSH 的 Remote 插件，选择添加设备，显示配对二维码。</p>'+
        (!s.ready?'<p class="wk-hint">首次配对会展开本机运行环境，请预留 1.6 GB。</p>':'')+
        '<div class="wk-actions">'+button('scan','扫码配对',true)+button('photo','从相册识别')+'</div>'+
        '<input id="pcPhoto" type="file" accept="image/*" hidden><div class="pc-paste"><input id="pcTicket" type="password" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="粘贴 Remote 配对链接">'+button('paste','继续')+'</div>'+
        '<p class="wk-hint">二维码在本机识别，配对信息不会交给聊天模型。</p>'+webForm();
      if(s.relaySaved)h+=button('forget','移除本机配对');
    }
    panel.innerHTML=h+'<p class="wk-warn pc-error" role="alert"></p>';
    panel.querySelector('.pc-error').textContent=error||view.error||'';
    remaining();
  }
  function remaining(){
    var el=shown()&&panel.querySelector('[data-pc-left]');
    if(el)el.textContent=Math.max(0,Math.ceil((view.expires-Date.now())/1000))+' 秒';
  }
  function sync(next){
    var old=view.phase;
    view=next||{phase:'idle'};
    if(!view.phase)view.phase='idle';
    if(view.phase==='connected'&&old!=='connected')w.Core.emit('computerConnected');
    if(view.phase==='connected'&&old!=='connected'&&context){
      context.toast('已连接 '+view.name);
      if(shown())context.refresh();
    }
  }
  function poll(){
    clearTimeout(timer);
    if(!['code','connecting','reconnecting'].includes(view.phase)&&!(shown()&&view.phase==='connected'))return;
    timer=setTimeout(async function(){
      remaining();
      if(busy||d.hidden){poll();return;}
      try{
        var v=await call('relay',{action:'status'});
        if(!busy && JSON.stringify(v)!==JSON.stringify(view)){sync(v);paint();}
      }catch(e){error=e.message;view={phase:'failed'};paint();}
      poll();
    },view.phase==='connected'?4500:1200);
  }
  async function act(key,text){
    if(busy)return;
    if(key==='forget'){
      var okFg=await w.LayerStack.confirm({title:'移除电脑配对',text:'移除此手机保存的电脑配对和任务关联？如需撤销授权，请同时在电脑 Remote 插件中移除此设备。',okText:'移除配对',cancelText:'取消',danger:true}).catch(function(){return false;});
      if(!okFg)return;
    }
    stopCamera();clearTimeout(timer);error='';
    busy=({inspect:'正在识别配对信息…',resolve:'正在查询电脑…',claim:'正在申请配对…',connect:'正在连接电脑…',restore:'正在恢复连接…'})[key]||'正在更新…';
    paint();
    try{
      var v=await call('relay',{action:key,text:text});
      sync(v);
      if(['disconnect','forget'].includes(key)&&shown())context.refresh();
    }catch(e){error=e.message;}
    busy='';paint();poll();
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
    }catch(e){error='未能识别图片，请使用清晰的配对二维码';paint();}
    finally{URL.revokeObjectURL(src);}
  }
  async function camera(){
    var n=++generation;
    var allowed=await context.camera();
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
    if(!shown()||!call)return;
    if(!text||text.length>4096||!(/^[{]/.test(text)||/^https:\/\/[^/?#]+\/pair#v1\./i.test(text))){
      stopCamera();error='仅支持 DSH Remote 配对二维码或 HTTPS 配对链接';paint();return;
    }
    act('inspect',text);
  }
  function mount(el,ctx,op){
    leave();context=ctx;call=op;panel=el;
    if(!el)return;
    error='';
    observing=new MutationObserver(function(){if(!shown())leave();});
    observing.observe(ctx.el,{childList:true,subtree:true});
    el.onclick=async function(e){
      var b=e.target.closest('[data-remote]');if(!b||busy)return;
      var k=b.dataset.remote;
      if(k==='chat'){ctx.back();return;}
      if(k==='scan')return camera();
      if(k==='photo'){el.querySelector('#pcPhoto').click();return;}
      if(k==='paste'){var t=el.querySelector('#pcTicket');var raw=t.value;t.value='';inspect(raw);return;}
      if(k==='back'){stopCamera();paint();return;}
      if(k==='list'){
        var s=w.Workbench.state(),out=el.querySelector('[data-pc-info]');
        try{
          var list=await call('pcList',{host:s.remote,thread:ctx.thread,pairing:s.pairing});
          out.textContent=list.length+' 个会话，'+list.filter(function(a){return a.running;}).length+' 个运行中';
        }catch(e){out.textContent=e.message;}
        return;
      }
      await act(k);
    };
    el.onchange=function(e){if(e.target.id==='pcPhoto')photo(e.target.files[0]);};
    paint();poll();
    var ws=w.Workbench.state();
    if(ws.relaySaved&&!view.saved&&!busy)act('status');
  }
  function restore(op){
    call=op;
    var s=w.Workbench.state();
    if(s.relayReady&&s.relayAuto&&!s.remote&&!busy)act('restore');
  }
  d.addEventListener('visibilitychange',function(){if(d.hidden&&shown()&&panel.querySelector('.pc-scanner')){stopCamera();paint();}});
  w.RemoteUI={mount:mount,restore:restore,leave:leave,inspect:inspect};
})(window,document);
