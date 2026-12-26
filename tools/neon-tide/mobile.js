// App-specific controls, bundled into the original main module in a temporary build.
let pinching=false;
function updateFull(full) {
  icon('fullBtn',full?'small':'full');
  const label=full?'退出全屏':'全屏';
  $('fullBtn').title=label;
  $('fullBtn').setAttribute('aria-label',label);
}
if(window.TideHost)updateFull(true);

function stopInput(){
  pinching=false;
  clearControls();
}
function suspendFlight(){
  hostPaused=true;then=0;
  stopInput();
  if(mode==='play')change('pause');
  else saveRun();
  audio.background(true);
}
function wakeFlight(){
  hostPaused=false;then=0;
  audio.background(false);
  resize();
}
function closeFlight(){
  suspendFlight();
  audio.dispose();
}
window.NeonTide={
  pause:suspendFlight, wake:wakeFlight, close:closeFlight,
  back(){
    if(!game||!$('loader').classList.contains('ready'))return false;
    if(clean){hide(false);return true}
    switch(mode){
      case 'dock':closeDock();break;
      case 'play':pause();break;
      case 'help':case 'photo':resume();break;
      case 'over':case 'pause':reset();change('home');break;
      default:return false;
    }
    return true;
  }
};
window.addEventListener('pagehide',e=>{if(!e.persisted)closeFlight()});
window.addEventListener('resize',stopInput);
window.addEventListener('blur',stopInput);
if(touch){
  // Leave one-finger orbit and drag steering to the original pointer handlers.
  let baseDistance=0,baseZoom=1;
  const span=t=>Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);
  canvas.addEventListener('touchstart',e=>{
    if(mode!=='photo'||e.touches.length!==2)return;
    baseDistance=span(e.touches);baseZoom=orbit().r;
    pinching=true;drag=null;
  },{passive:true});
  canvas.addEventListener('touchmove',e=>{
    if(mode!=='photo'||!pinching||e.touches.length!==2)return;
    orbit().r=Math.max(5.6,Math.min(22,baseZoom*baseDistance/Math.max(1,span(e.touches))));
    dirty=true;
  },{passive:true});
  for(const ev of ['touchcancel','touchend'])canvas.addEventListener(ev,e=>{
    if(e.touches.length<2)pinching=false;
  },{passive:true});

  const full=$('fullBtn');
  let hold,skipClick=false;
  full.addEventListener('pointerdown',e=>{
    if(e.pointerType!=='touch')return;
    clearTimeout(hold);skipClick=false;
    hold=setTimeout(()=>{
      if(mode!=='home'&&mode!=='play')return;
      skipClick=true;hide(true);toast('轻触画面恢复界面');
    },550);
  });
  for(const name of ['pointercancel','pointerup','lostpointercapture','pointerleave'])
    full.addEventListener(name,()=>clearTimeout(hold));
  full.addEventListener('contextmenu',e=>e.preventDefault());
  full.addEventListener('click',e=>{if(skipClick){skipClick=false;e.stopImmediatePropagation()}},true);
}
