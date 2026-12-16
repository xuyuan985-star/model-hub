/* App 插件的鲸鱼娘。仅在应用内显示，避开人格桌宠、输入和全屏交互。 */
(function (w) {
  'use strict';
  var C = w.Core, doc = document, el, watch, frame, stroll, sleep, gesture;
  var motion = w.matchMedia('(prefers-reduced-motion: reduce)');
  var x, y, dir = -1, state = 'idle', last = 0, until = 0, awake = false;
  var size = 96;
  var covered = '#buddyPet,#sheet:not([hidden]),#dlg:not([hidden]),#cmpBar:not([hidden]),' +
    '.ch:not([hidden]),.pa:not([hidden]),.pa-cf-wrap:not([hidden]),.pa-island:not([hidden]),' +
    '#tabs [data-tab=game].on,.gp,.ws-app,.viewer:not([hidden]),[aria-modal=true]:not([hidden])';

  function pose(next,clip) {
    if (!el || (next === state && el.dataset.clip && !clip)) return;
    state = next;
    el.dataset.pose = next;
    return clip ? w.PetMotion.react(el,clip) : w.PetMotion.play(el,next==='flying'?'drag':next);
  }

  function bounds() {
    var nav = doc.getElementById('tabs');
    var bottom = Math.min(w.innerHeight, nav && nav.offsetHeight ? nav.getBoundingClientRect().top : w.innerHeight);
    var floor = Math.max(0, bottom - size - 4);
    return {left:0,right:Math.max(0,w.innerWidth-size),top:Math.min(44,floor),floor:floor,size:size};
  }
  function draw(px,py,angle) {
    x=px;y=py;
    el.style.transform='translate3d('+Math.round(x)+'px,'+Math.round(y)+'px,0) rotate('+angle+'deg) scaleX('+dir+')';
  }
  function place() {
    var b=bounds();
    draw(Math.max(0,Math.min(x==null?b.right:x,b.right)),Math.max(b.top,Math.min(y==null?b.floor:y,b.floor)),0);
  }

  // Rest long enough for a full blink. No animation-frame polling while still.
  function pauseWalk() {
    pose('idle');
    if (!motion.matches) stroll=setTimeout(function(){
      if (!awake || motion.matches || gesture.busy() || state !== 'idle') return;
      pose('walk');
      last=performance.now();
      until=last+3400+Math.random()*2600;
      frame=requestAnimationFrame(tick);
    },4200+Math.random()*2000);
  }
  function tick(now) {
    frame = 0;
    if (!awake || motion.matches || gesture.busy() || state === 'sleep') return;
    if (now >= until) return pauseWalk();
    if (state === 'walk' && now - last >= 32) {
      x += dir * Math.min(100, now - last) * .030;
      if (x <= 0) dir = 1;
      if (x >= w.innerWidth - size) dir = -1;
      place();
      last = now;
    }
    frame = requestAnimationFrame(tick);
  }

  function hold() {
    clearTimeout(sleep);
    clearTimeout(stroll);
    cancelAnimationFrame(frame);
  }
  function rest() {
    hold();
    if (!awake) return;
    place();
    pauseWalk();
    // 自动走路不算用户互动。
    sleep = setTimeout(function () { hold(); pose('sleep'); }, 60000);
  }

  function reset(){
    if(!el)return;
    gesture.cancel();
    rest();
  }

  function visible() {
    if (!el) return;
    var show = !doc.hidden && !doc.querySelector(covered) &&
      !(doc.activeElement && doc.activeElement.matches('input,textarea,[contenteditable=true]'));
    if (awake === show) return;
    awake = show;
    el.hidden = !show;
    if(!show){w.PetMotion.stop(el);delete el.dataset.clip;}
    reset();
  }

  function sync() {
    var m = w.Mods.get(w.Mods.petId);
    if (!m || m.type !== 'pet' || m.sprite !== 'whale-girl') {
      if (!el) return;
      awake = false;
      reset();
      watch.disconnect();
      w.PetMotion.stop(el);
      el.remove();
      el = null;
      return;
    }
    if (el) return visible();
    el = doc.createElement('canvas');
    el.id = 'petSprite';
    el.hidden = true;
    el.draggable = false;
    el.alt = '鲸鱼娘，轻点互动，拖动换位置，快速甩动抛出';
    el.tabIndex = 0;
    el.setAttribute('role','button');
    el.width = el.height = 160;
    el.style.width=el.style.height=size+'px';
    el.setAttribute('aria-label',el.alt);
    gesture=w.PetGesture.bind(el,{
      origin:function(){return {x:x,y:y};},bounds:bounds,draw:draw,hold:hold,pose:pose,rest:rest,
      react:function(name){hold();return pose('surprised',name);}
    });
    el.onclick = function(e) { if (!e.detail) gesture.tap(); };
    doc.body.appendChild(el);
    el.onkeydown = function(e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); gesture.tap(); }
    };
    // Observe layer visibility, not every message streamed into chat or game frame.
    function trackLayer(node) {
      if (node.nodeType === 1 && node !== el)
        watch.observe(node, {attributes:true,attributeFilter:['hidden']});
    }
    watch = new MutationObserver(function(records){
      records.forEach(function(r){
        if (r.target === doc.body) r.addedNodes.forEach(trackLayer);
      });
      visible();
    });
    Array.from(doc.body.children).forEach(trackLayer);
    watch.observe(doc.getElementById('tabs'), {attributes:true,subtree:true,attributeFilter:['class']});
    watch.observe(doc.getElementById('page'), {childList:true});
    watch.observe(doc.body, {childList:true});
    visible();
  }

  C.on('mods',sync);
  doc.addEventListener('visibilitychange',visible);
  doc.addEventListener('focusin',visible);
  doc.addEventListener('focusout',function(){ if(el) requestAnimationFrame(visible); });
  w.addEventListener('resize',reset);
  motion.addEventListener('change',reset);
  w.Pet = {sync:sync,state:function(){return state;}};
  sync();
})(window);
