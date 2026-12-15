/* 模型对决 · 编队夜景、投骰和牌桌特效。 */
(function (w) {
  'use strict';

  var EL_HEX = {
    pyro: '#ef4444', hydro: '#38bdf8', cryo: '#7dd3fc', electro: '#c084fc',
    anemo: '#34d399', dendro: '#a3e635', geo: '#f59e0b', omni: '#f8fafc', phys: '#cbd5e1'
  };
  function legacySprite(c) {
    var src = '';
    try {
      if (w.Game && typeof w.Game.pxCard === 'function') {
        var px = w.Game.pxCard(c);
        if (px && px.f) src = w.Game.pxUrl(px.f);
      }
      if (!src && w.LOGOS && w.LOGOS[c.creator]) src = 'assets/logos/' + w.LOGOS[c.creator];
    } catch (e) {}
    return src;
  }

  function night(g, width, height) {
    var sky = g.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, '#121934'); sky.addColorStop(.64, '#655281'); sky.addColorStop(1, '#fcaa88');
    g.fillStyle = sky; g.fillRect(0, 0, width, height);
    var x = width / 2, y = height * .37, r = Math.min(height * .2, width * .12);
    var glow = g.createRadialGradient(x, y, r, x, y, r * 3);
    glow.addColorStop(0, '#ffc88773'); glow.addColorStop(1, '#ffbe8800');
    g.fillStyle = glow; g.fillRect(0, 0, width, height);
    for (var i = 0; i < 96; i++) {
      g.fillStyle = i % 5 ? '#ffeadbaa' : '#fff';
      g.fillRect(width * ((i * 37) % 97) / 97, height * ((i * i * 17) % 109) / 178, i % 5 ? 1 : 2, 1);
    }
    g.fillStyle = '#ffe4b0'; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#ffdda57a'; g.lineWidth = 1;
    g.beginPath(); g.arc(x, y, r * 1.19, 0, Math.PI * 2); g.stroke();
    for (var layer = 0; layer < 3; layer++) {
      g.fillStyle = ['#64486b','#362e53','#171c39'][layer];
      g.beginPath(); g.moveTo(0, height);
      for (var u = 0; u <= 80; u++) {
        var ridge = .62 + .107 * layer - Math.abs(u - 40) * .006 +
          Math.sin(.34 * u + layer * 6.9) * .065 + Math.sin(1.77 * u) * .019;
        g.lineTo(width * u / 80, height * ridge);
      }
      g.lineTo(width, height); g.fill();
    }
    g.fillStyle = '#11162b'; g.fillRect(0, height * .84, width, height * .16);
    g.fillStyle = '#d99873'; g.fillRect(0, height * .84, width, 1);
  }

  // 位置取自刚渲染的实体牌。动画随牌桌节点销毁，无常驻绘制循环。
  function roll(root,indices){ w.DuelBoard.roll(root,indices); }
  function animate(root,events){
    var table=root.querySelector('.dl-table');
    if(!table||!table.animate||w.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    function card(side,index){
      return table.querySelector('[data-side="'+side+'"][data-i="'+index+'"]');
    }
    function effect(css,at,ink,frames,duration,delay,text){
      var node=document.createElement('span'),origin=table.getBoundingClientRect();
      node.className=css;
      node.textContent=text||'';
      node.style.left=(at.left+at.width/2-origin.left)+'px';
      node.style.top=(at.top+at.height/2-origin.top)+'px';
      node.style.color=ink;
      table.appendChild(node);
      node.animate(frames,{duration:duration,delay:delay,fill:'both',easing:'ease-out'}).onfinish=function(){node.remove();};
      return node;
    }
    events.forEach(function(fx){
      var src=card(fx.fromSide,fx.fromIdx),dest=card(fx.toSide,fx.toIdx);
      if(!dest)return;
      var to=dest.getBoundingClientRect(),ink=EL_HEX[fx.el]||'#ffe5a5',delay=0;
      if(fx.kind==='card'){
        if(fx.key){
          var played=document.createElement('div'),bounds=table.getBoundingClientRect();
          played.className='dl-used';played.innerHTML=w.DuelBoard.art(fx.key);
          played.style.top=to.top+to.height/2-bounds.top+'px';
          played.style.left=to.left+to.width/2-bounds.left+'px';
          table.appendChild(played);
          var dy=fx.fromSide?bounds.top-to.top-to.height/2:bounds.bottom-to.top-to.height/2;
          played.animate([{transform:'perspective(440px) translateY('+dy+'px) rotateY(-75deg) rotateZ(-15deg)',opacity:0},
            {transform:'perspective(440px) translateY('+dy*.35+'px) rotateY(12deg) scale(1.15)',opacity:1,offset:.42},
            {transform:'perspective(440px) translateY(0) rotateX(42deg) scale(.38)',opacity:0}],
            {duration:450,easing:'ease-out'}).onfinish=function(){played.remove();};
        }
        effect('dl-spell',to,'#fff2cc',[
          {opacity:0,transform:'translate(-50%,25%) scale(.8)'},
          {opacity:1,transform:'translate(-50%,-50%)',offset:.28},
          {opacity:1,offset:.8},{opacity:0,transform:'translate(-50%,-100%)'}
        ],600,0,fx.label);
        return;
      }
      if(fx.kind==='switch'){
        var resting=getComputedStyle(dest).transform;
        dest.animate([{transform:resting+' translate3d(0,6px,-8px) rotateY(38deg) scale(.88)'},
          {transform:resting+' translateZ(17px) scale(1.05)',offset:.58},{transform:resting}],
          {duration:370,easing:'cubic-bezier(.19,.65,.27,1)'});
        return;
      }
      if(src&&fx.kind==='attack'){
        var from=src.getBoundingClientRect(),x=to.left+to.width/2-from.left-from.width/2,y=to.top+to.height/2-from.top-from.height/2;
        delay=fx.burst?330:240;
        var base=getComputedStyle(src).transform,hitBase=getComputedStyle(dest).transform;
        src.animate([{transform:base},{transform:base+' translate3d(0,'+(-y*.04)+'px,19px) rotateX(-9deg)',offset:.3},
          {transform:base+' translate3d('+x*.15+'px,'+y*.16+'px,23px) scale(1.04)',offset:.56},
          {transform:base}],{duration:delay+140,easing:'ease-in-out'});
        var angle=Math.atan2(y,x),nx=Math.sin(angle),ny=-Math.cos(angle);
        var paths=fx.burst?[-1,1,0]:[0];
        paths.forEach(function(dir){
          var spread=dir*46;
          effect('dl-bolt',from,ink,[
            {opacity:0,transform:'rotate('+angle+'rad) scale(.25)'},
            {opacity:1,transform:'translate('+(x*.4+nx*spread)+'px,'+(y*.4+ny*spread)+'px) rotate('+angle+'rad) scale('+(dir ? .65 : 1)+')',offset:.56},
            {opacity:1,transform:'translate('+x+'px,'+y+'px) rotate('+angle+'rad) scale('+(dir ? .8 : 1.15)+')'}
          ],delay,0);
        });
        var shards=fx.burst?12:6;
        for(var j=0;j<shards;j++){
          var spin='rotate('+(360*j/shards+12)+'deg) ',reach=fx.burst?(j%2?67:95):48;
          effect('dl-shard',to,ink,[
            {opacity:0,transform:spin+'translateX(5px) scale(.5)'},
            {opacity:1,transform:spin+'translateX(23px) scale(1.15)',offset:.23},
            {opacity:0,transform:spin+'translateX('+reach+'px) scale(.1)'}
          ],fx.burst?440:305,delay);
        }
        dest.animate([{transform:hitBase},{transform:hitBase+' translate3d(5px,3px,4px) rotateY(-8deg)'},
          {transform:hitBase+' translateX(-3px)'},{transform:hitBase}],{delay:delay,duration:210});
      }
      effect('dl-wave',to,ink,[{opacity:1,transform:'scale(.12)'},{opacity:0,transform:'scale(1.6)'}],380,delay);
      var line=fx.kind==='attack'?(fx.reaction||'')+(fx.dmg?' −'+fx.dmg:' 格挡'):'+'+fx.val;
      var hit=effect('dl-hit',to,fx.kind==='heal'?'#8affcf':'#fff3c7',[
        {opacity:0,transform:'translate(-50%,0) scale(.55)'},{opacity:1,transform:'translate(-50%,-65%) scale(1.1)',offset:.3},
        {opacity:1,offset:.72},{opacity:0,transform:'translate(-50%,-150%)'}
      ],570,delay,line);
      var bounds=table.getBoundingClientRect(),half=hit.offsetWidth/2+4;
      hit.style.left=Math.max(half,Math.min(bounds.width-half,to.left+to.width/2-bounds.left))+'px';
    });
  }
  w.DuelStage={night:night,portrait:legacySprite,colors:EL_HEX,animate:animate,roll:roll};
})(typeof window !== 'undefined' ? window : globalThis);
