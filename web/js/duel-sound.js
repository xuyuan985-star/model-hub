/* 只在打开牌桌时解码一条 Ogg 音轨，切片经大厅的限幅器输出。 */
(function(w){
  'use strict';
  var buffer,loading=false,paper=0,session=0,latest;
  var lastThrow=-Infinity,rollTake=0;
  var keys={start:'ready',again:'ready',resume:'sweep',begin:'sweep',
    suggest:'select',die:'select',lock:'select',rand:'sweep',lead:'place',keep:'turn',back:'paper',
    swap:'paper',pick:'place',card:'paper',subback:'paper',saveDeck:'tune',end:'turn'};
  function enabled(toggle){
    var g=w.GameSound;
    if(!g)return false;
    if(toggle)g.setEnabled(!g.isEnabled());
    return g.isEnabled();
  }
  function prepare(){
    if(!w.GamePacks.audio||!enabled()||document.hidden||!w.GameSound.decodeSample)return;
    w.GameSound.unlock();
    if(buffer||loading)return;
    loading=true;
    function fail(){loading=false;latest=null;}
    function decode(){
      try{
        var binary=atob(w.DuelCues.data),bytes=new Uint8Array(binary.length);
        for(var i=0;i<bytes.length;i++)bytes[i]=binary.charCodeAt(i);
        var promise=w.GameSound.decodeSample(bytes.buffer);
        if(!promise){fail();return;}
        promise.then(function(b){
          buffer=b;loading=false;
          if(latest&&latest.session===session&&performance.now()-latest.at<320)sample.apply(null,latest.args);
          latest=null;
        },fail);
      }catch(e){fail();}
    }
    if(w.DuelCues){decode();return;}
    var script=document.createElement('script');
    script.src='assets/duel/cues.js';script.onload=decode;script.onerror=fail;
    document.head.appendChild(script);
  }
  function play(name,gain,pan,pitch){
    if(!enabled()||document.hidden)return;
    if(name==='win'||name==='loss')w.GameSound.sfx(name==='win'?'winner':'loss');
    else if(name==='heavy')w.GameSound.sfx('knockout');
    sample(name,gain,pan,pitch);
  }
  function sample(name,gain,pan,pitch){
    if(!enabled()||document.hidden)return;
    if(!w.GamePacks.audio){
      if(/^(tap|select|paper|place|turn|tune|sweep|ready|block)$/.test(name))w.GameSound.sfx(name==='block'?'mistake':'cell');
      return;
    }
    if(!buffer){
      latest={args:arguments,at:performance.now(),session:session};
      prepare();return;
    }
    if(name==='paper')name='paper'+(paper++%3);
    var cue=w.DuelCues.index[name];
    if(!cue)return;
    try{w.GameSound.playSample(buffer,cue[0],cue[1],gain==null?1:gain,pan||0,pitch||1);}catch(e){}
  }
  function throwDice(count){
    var now=performance.now();
    if(!count||!enabled()||document.hidden||now-lastThrow<150)return;
    lastThrow=now;
    var name=count===1?'rollOne':count<5?'rollFew':rollTake++%2?'rollAlt':'roll';
    w.GameSound.sfx('dice',count===1?1:2);
    play(name,.61);
  }
  function ui(key){
    // These actions play a single recording when the dice reach the table.
    if(key==='practice'||key==='trial'||key==='all'||key==='reroll')return;
    if(!enabled()||document.hidden)return;
    if(key==='back'||key==='subback')w.GameSound.sfx('cancel');
    else if(/^(start|again|resume|begin|saveDeck|keep)$/.test(key))w.GameSound.sfx('confirm');
    var name=keys[key]||'tap';
    var level=key==='begin' ? .23 : (key==='die'||key==='suggest') ? .15 : 1;
    play(name,level,0,name==='tap'||name==='select'? .94+Math.random()*.12 : 1);
  }
  function reset(){
    session++;latest=null;lastThrow=-Infinity;
  }
  w.addEventListener('game-sound-change',reset);
  document.addEventListener('visibilitychange',function(){if(document.hidden)reset();});
  function close(){
    reset();
    if(w.GameSound&&w.GameSound.hush)w.GameSound.hush();
  }
  w.DuelSound={prepare:prepare,enabled:enabled,ui:ui,play:play,throwDice:throwDice,close:close};
})(window);
