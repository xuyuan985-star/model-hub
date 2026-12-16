/* Small, dismissible hints at the point of use. No credentials or requests here. */
(function(w){
  'use strict';
  var esc=w.Core.esc, key='lingda.coach.v1.', skipped={};
  function seen(step){
    try{return !!localStorage.getItem(key+step);}catch(_){return skipped[step];}
  }
  function dismiss(step){
    skipped[step]=true;
    try{localStorage.setItem(key+step,'1');}catch(_){}
  }
  function reset(){
    ['home','model','api','message','work','attach'].forEach(function(step){
      delete skipped[step];
      try{localStorage.removeItem(key+step);}catch(_){}
    });
  }
  function hint(step,text){
    if(seen(step))return '';
    return '<div class="ws-tip"><span>'+esc(text)+'</span><button type="button" data-ws-hide="'+step+'">知道了</button></div>';
  }
  var sample='查天气，给相机充电，带雨伞，给相机充电';
  function intro(ready,tiles){
    return '<div class="ch-guide ws-home">'+
      '<header><span class="ws-seal" aria-hidden="true">灵搭</span><h2>'+(ready?'今天想做点什么？':'从一件小事开始')+'</h2></header>'+
      (seen('home')?'':'<section class="ws-example"><div><b>把出行便签整理成清单</b><button data-ws-hide="home">跳过</button></div>'+
        '<p>在本机拆分、去重，无需账号或联网。</p>'+
        '<svg class="ws-land" aria-hidden="true" viewBox="0 0 180 106"><circle cx="119" cy="35" r="18" fill="#cb755c" opacity=".74"/>'+
        '<path d="M2 108 70 46 89 64 138 15 188 61V110Z" fill="currentColor" opacity=".15"/>'+
        '<path d="M25 110 69 71 84 80 119 52 134 63 160 32 188 56V110Z" fill="currentColor" opacity=".23"/>'+
        '<path d="M58 110Q78 88 111 85T180 55V110" fill="currentColor" opacity=".45"/>'+
        '<path d="M62 35q4-3 8 1 0-5 6-7m7 13q4-3 7 0 0-5 5-7" stroke="currentColor" fill="none" stroke-width="1.6"/></svg>'+
        '<button class="ws-try" data-ws="sample">试一试<span aria-hidden="true">　→</span></button></section>')+
      (ready?'<div class="ch-qs">'+tiles+'</div>':
        '<section class="ws-connect"><b>让 AI 回答问题</b><p>模型负责理解和回答。可以下载到手机，也可以连接已有的云端账号。</p>'+
        '<div class="wk-actions"><button data-chact="localModels">下载本地模型</button><button data-chact="settings">配置 API</button></div></section>')+
      '</div>';
  }
  function list(text){
    var result=[];
    text.split(/[\r\n，,、；;。]+/).forEach(function(part){
      var item=part.trim().replace(/^[-*•]\s+/,'').trim();
      if(item&&result.indexOf(item)<0)result.push(item);
    });
    return result;
  }
  function remaining(m){return m.items.filter(function(_,n){return !m.done[n];});}
  function progress(m){
    var left=remaining(m).length;
    return left?'还有 '+left+' 项待办':'全部完成';
  }
  function receipt(m,i,ready){
    return '<section class="ws-result" data-mi="'+i+'"><small>本机整理 · <span data-ws-progress>'+progress(m)+'</span></small><h3>待办清单</h3>'+
      m.items.map(function(item,n){return '<label><input type="checkbox" data-ws-item="'+n+'" '+(m.done[n]?'checked':'')+'><span>'+esc(item)+'</span></label>';}).join('')+
      '<div><button data-ws="copy">复制清单</button><button data-ws="sample">再整理一条</button></div></section>'+
      '<div class="ws-next">'+(ready?'<button data-ws="plan" data-list="'+i+'" '+(remaining(m).length?'':'hidden')+'>带入未完成项，向模型提问　→</button>':
      '<button data-chact="localModels">下载本地模型</button>　<button data-chact="settings">连接云端 API</button>')+'</div>';
  }
  function loadImage(file){
    return new Promise(function(resolve,reject){
      if(file.size>12*1024*1024)return reject(new Error('请选择 12 MB 以内的图片'));
      var img=new Image(),url=URL.createObjectURL(file);
      img.onload=function(){
        URL.revokeObjectURL(url);
        try{
          var canvas=document.createElement('canvas'),k=Math.min(1,1280/Math.max(img.naturalWidth,img.naturalHeight));
          canvas.width=Math.max(1,Math.round(img.naturalWidth*k));canvas.height=Math.max(1,Math.round(img.naturalHeight*k));
          var ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
          ctx.drawImage(img,0,0,canvas.width,canvas.height);
          var src=canvas.toDataURL('image/jpeg',.81);
          if(!src.startsWith('data:image/jpeg;base64,')||src.length>1800000)throw new Error();
          resolve(src);
        }catch(_){reject(new Error('处理图片失败，请换一张小一些的照片'));}
      };
      img.onerror=function(){URL.revokeObjectURL(url);reject(new Error('打不开图片，请换用 JPG、PNG 或 WebP'));};
      img.src=url;
    });
  }
  w.WorkStart={seen:seen,dismiss:dismiss,reset:reset,hint:hint,intro:intro,list:list,receipt:receipt,sample:sample,loadImage:loadImage,remaining:remaining,progress:progress};
})(window);
