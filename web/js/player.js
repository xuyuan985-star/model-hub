/* Keep WebView's default movie icon and controls off the preview. */
(function(w,d){
  'use strict';
  function html(src,cover,ratio,duration){
    var esc=w.Core.esc;
    var shape=ratio==='9:16'?'portrait':ratio==='1:1'?'square':'wide';
    return '<div class="ld-player '+shape+'" data-state="idle">'+
      '<video playsinline preload="none" aria-label="视频" src="'+esc(src)+'"></video>'+
      (cover?'<img class="ld-cover" alt="" loading="lazy" referrerpolicy="no-referrer" src="'+esc(cover)+'">':'')+
      '<button class="ld-play" type="button" aria-label="播放视频">'+
      '<span><svg viewBox="0 0 24 24" width="25" height="25" aria-hidden="true"><path fill="currentColor" d="M7 5.7a1.4 1.4 0 0 1 2.1-1.2l10 6.3a1.4 1.4 0 0 1 0 2.4l-10 6.3A1.4 1.4 0 0 1 7 18.3Z"/></svg></span>'+
      (duration?'<time>0:'+String(duration===10?10:'05')+'</time>':'')+
      '<em role="status"></em></button></div>';
  }
  function phase(v,state){
    var wrap=v.parentNode;
    if(!wrap || !wrap.classList.contains('ld-player'))return;
    var play=wrap.querySelector('.ld-play');
    var busy=state==='loading'||state==='buffer';
    wrap.dataset.state=state;
    v.controls=state==='playing'||state==='buffer';
    play.disabled=busy;
    play.setAttribute('aria-label',state==='error'?'重新加载视频':busy?'正在加载视频':'播放视频');
    play.querySelector('em').textContent=state==='error'?'加载失败，点按重试':'';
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
    if(v.error)v.load();
    phase(v,'loading');
    var task=v.play();
    if(task)task.catch(function(){if(v.parentNode.dataset.state==='loading')phase(v,'error');});
  });
  function media(e){
    var v=e.target;
    if(!v.matches || !v.matches('.ld-player > video'))return;
    var state=v.parentNode.dataset.state;
    if(e.type==='error')phase(v,'error');
    if(e.type==='ended')phase(v,'idle');
    if(e.type==='playing'){
      d.querySelectorAll('.ld-player video').forEach(function(other){if(other!==v&&!other.paused)other.pause();});
      phase(v,'playing');
    }
    if(e.type==='waiting' && state==='playing')phase(v,'buffer');
    if(e.type==='pause' && (state==='buffer'||state==='loading'))phase(v,state==='buffer'?'playing':'idle');
    if(e.type==='canplay' && state==='buffer')phase(v,'playing');
  }
  ['error','ended','playing','waiting','pause','canplay'].forEach(function(type){d.addEventListener(type,media,true);});
  d.addEventListener('error',function(e){
    if(e.target.classList && e.target.classList.contains('ld-cover'))e.target.remove();
  },true);
  d.addEventListener('visibilitychange',function(){if(d.hidden)pause(d);});
  w.LingdaPlayer={html:html,pause:pause};
})(window,document);
