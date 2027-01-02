// A bridge-free offline page can only open, handle Back or exit.
// No commands or internal module state cross this boundary.
(function(w,body){
  'use strict';
  var module=w[body.dataset.module], active=body.dataset.active;
  if(!module || w.Native || !active)return;
  w.GamePacks={duel:true,audio:true};
  module.open();
  if(!body.classList.contains(active))return;
  w.offlineBack=function(){return module.handleBack();};
  new MutationObserver(function(){
    if(!body.classList.contains(active)) w.location.replace('/close');
  }).observe(body,{attributes:true,attributeFilter:['class']});
})(window,document.body);
