/* Keep WebView's default movie icon and controls off the preview. */
(function(w,d){
  'use strict';
  function html(src,cover,ratio,duration){
    var esc=w.Core.esc;
    var shape=ratio==='9:16'?'portrait':ratio==='1:1'?'square':'wide';
    return '<dialog open aria-label="视频播放器" class="ld-player '+shape+'" data-state="idle">'+
      '<video playsinline controlslist="nofullscreen" disablepictureinpicture preload="none" aria-label="视频" src="'+esc(src)+'"></video>'+
      (cover?'<img class="ld-cover" alt="" loading="lazy" referrerpolicy="no-referrer" src="'+esc(cover)+'">':'')+
      '<button class="ld-play" type="button" aria-label="播放视频">'+
      '<span><svg viewBox="0 0 24 24" width="25" height="25" aria-hidden="true"><path fill="currentColor" d="M7 5.7a1.4 1.4 0 0 1 2.1-1.2l10 6.3a1.4 1.4 0 0 1 0 2.4l-10 6.3A1.4 1.4 0 0 1 7 18.3Z"/></svg></span>'+
      (duration?'<time>0:'+String(Math.max(0,Number(duration)||0)).padStart(2,'0')+'</time>':'')+
      '<em role="status"></em></button>'+
      '<button type="button" class="ld-expand" aria-label="全屏播放"><svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2" fill="none"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5"/></svg></button></dialog>';
  }
  function phase(v,state){
    var wrap=v.parentNode;
    if(!wrap || !wrap.classList.contains('ld-player'))return;
    var play=wrap.querySelector('.ld-play');
    var busy=state==='loading'||state==='buffer';
    clearTimeout(v.ldDeadline);
    wrap.dataset.state=state;
    wrap.setAttribute('aria-busy',String(busy));
    if(busy)v.ldDeadline=setTimeout(function(){
      if(!wrap.isConnected||wrap.dataset.state!==state)return;
      phase(v,'error');
      v.pause();
    },25000);
    v.controls=!wrap.classList.contains('is-full')&&(state==='playing'||state==='buffer');
    play.disabled=state==='buffer';
    if(w.LingdaMedia)w.LingdaMedia.update(v);
    play.setAttribute('aria-label',state==='error'?'重新加载视频':busy?'取消加载视频':'播放视频');
    play.querySelector('em').textContent=state==='error'?'视频未能加载 · 点按重试':state==='loading'?'加载中 · 点按取消':state==='buffer'?'正在缓冲':'';
  }
  function pause(root){
    root.querySelectorAll('.ld-player video').forEach(function(v){
      if(!v.paused)v.pause();
      if(v.parentNode.dataset.state==='loading')phase(v,'idle');
    });
  }
  d.addEventListener('click',function(event){
    var b=event.target.closest && event.target.closest('.ld-play');
    if(!b||b.disabled)return;
    var v=b.parentNode.querySelector('video');
    if(b.parentNode.dataset.state==='loading'){
      phase(v,'idle');
      v.pause();
      v.load();
      return;
    }
    if(v.error || b.parentNode.dataset.state==='error')v.load();
    phase(v,'loading');
    var task=v.play();
    v.ldAttempt=task;
    if(task)task.catch(function(){
      if(v.ldAttempt===task && v.parentNode && v.parentNode.dataset.state==='loading')phase(v,'error');
    });
  });
  function media(e){
    var v=e.target;
    if(!v.matches || !v.matches('.ld-player > video'))return;
    var state=v.parentNode.dataset.state;
    if(e.type==='error')phase(v,'error');
    if(e.type==='ended')phase(v,'idle');
    if(e.type==='playing'){
      if(d.hidden||state==='idle'||state==='error'){v.pause();return;}
      d.querySelectorAll('.ld-player video').forEach(function(other){if(other!==v&&!other.paused)other.pause();});
      phase(v,'playing');
    }
    if(e.type==='waiting' && state==='playing')phase(v,'buffer');
    if(e.type==='pause' && state==='buffer')phase(v,'playing');
    if(e.type==='canplay' && state==='buffer')phase(v,'playing');
  }
  ['error','ended','playing','waiting','pause','canplay'].forEach(function(type){d.addEventListener(type,media,true);});
  d.addEventListener('error',function(e){
    if(e.target.classList && e.target.classList.contains('ld-cover'))e.target.remove();
  },true);
  d.addEventListener('visibilitychange',function(){if(d.hidden)pause(d);});
  w.LingdaPlayer={html:html,pause:pause};
})(window,document);
