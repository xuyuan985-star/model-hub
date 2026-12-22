/* Lingda's printed foil. The rigid print is rasterised once, only the loose seal bends. */
(function(w){
  'use strict';
  var width=640,height=920,seam=90,headroom=220;
  var palettes={
    basic:['#0a1738','#234590','#83d9ff','#b093f8'],
    sr:['#190e37','#6938a4','#dda7ff','#83c5ff'],
    ssr:['#341710','#9d4520','#ffdd83','#ffa57a'],
    ur:['#320f36','#aa305d','#ffca9e','#bcabff'],
    v:['#082630','#126167','#9ef4da','#93c9fa']
  };
  var logo=new Path2D('M51 17C35 17 20 31 19 48C18 57 21 65 27 72L38 61C35 57 34 53 35 48C36 39 43 33 51 33H57L73 17ZM57 91C73 91 88 77 89 60C90 51 87 43 81 36L70 47C73 51 74 55 73 60C72 69 65 75 57 75H51L35 91ZM54 39Q56 52 69 54Q56 56 54 69Q52 56 39 54Q52 52 54 39Z');
  function paint(pack){
    if(pack.foil)return;
    var full=document.createElement('canvas'),ctx=full.getContext('2d'),seed=1709;
    var p=palettes[pack.dataset.tier]||palettes.basic;
    full.width=width;full.height=height;
    function rnd(){seed=seed*16807%2147483647;return seed/2147483647;}
    function ramp(x,y,X,Y,colors){
      var g=ctx.createLinearGradient(x,y,X,Y);
      colors.forEach(function(c,i){g.addColorStop(i/(colors.length-1),c);});return g;
    }
    function rect(color,x,y,W,H){ctx.fillStyle=color;ctx.fillRect(x,y,W,H);}
    function text(str,x,y,font,color,max){
      ctx.font=font;ctx.textAlign='center';ctx.fillStyle=color;ctx.fillText(str,x,y,max||width);
    }
    function tooth(y,step,dy){
      ctx.beginPath();ctx.moveTo(0,y);
      for(var i=0;i<width;i+=step){ctx.lineTo(i+step/2,y+dy);ctx.lineTo(i+step,y);}
    }
    // Alternating ridges at the heat seal, plus a die-cut saw edge.
    function crimp(){
      ctx.save();tooth(0,16,9);ctx.lineTo(width,49);ctx.lineTo(0,49);ctx.closePath();ctx.clip();
      rect(ramp(0,0,width,18,[p[0],p[2],p[1],p[3],p[1],p[2],p[0]]),0,0,width,50);
      for(var i=0;i<width;i+=6){
        rect('#06072262',i,0,2,47);rect('#ffffff54',i+2,0,1.6,44);
      }
      rect(ramp(0,0,0,50,['#ffffff11','#ffffff66','#ffffff00','#0104129c','#ffffffaf','#00021aae']),0,0,width,50);
      ctx.restore();
    }
    rect(ramp(30,100,width,725,[p[1],p[0],p[1],p[0],p[1]]),0,12,width,height-24);
    var halo=ctx.createRadialGradient(320,413,20,320,413,321);
    halo.addColorStop(0,p[2]);halo.addColorStop(.32,p[1]);halo.addColorStop(1,p[0]+'00');
    rect(halo,0,90,width,704);
    for(var i=0;i<210;i++){
      var x=24+rnd()*592,y=133+rnd()*601,r=rnd()*2.3;
      rect('rgba(255,255,255,'+rnd()+')',x,y,r,r);
    }
    var pearl=ramp(115,190,488,644,[p[2],'#ffffff',p[3],'#f7ffff',p[2],'#fcfcff']);
    text('L  I  N  G  D  A      /      0  1',320,167,'600 23px sans-serif',pearl);
    ctx.save();ctx.translate(320,408);
    for(i=0;i<13;i++){
      ctx.beginPath();
      ctx.ellipse(0,0,230+i*3.6,92+i*6.1,-.65+i*.016,0,2*Math.PI);
      ctx.lineWidth=i===0||i===12?2.5:1;
      ctx.strokeStyle=i===0?'#fbffff':p[i%2+2];ctx.globalAlpha=i===0?1:.54;ctx.stroke();
    }
    ctx.restore();
    ctx.save();ctx.translate(320,410);ctx.scale(3.6,3.6);ctx.translate(-54,-54);
    ctx.fillStyle=ramp(24,20,89,91,['#fff',p[2],'#ffffff',p[3],'#ffffff']);
    ctx.shadowColor=p[0];ctx.shadowBlur=24;ctx.fill(logo);ctx.restore();
    [[111,246,15],[487,267,21],[168,554,10],[533,493,14],[84,511,7]].forEach(function(a){
      ctx.save();ctx.translate(a[0],a[1]);ctx.scale(a[2],a[2]);
      ctx.fillStyle='#fcffff';ctx.fill(new Path2D('M0 -1.4Q.07 -.08 1 0Q.07 .08 0 1.4Q-.07 .08 -1 0Q-.07 -.08 0 -1.4Z'));ctx.restore();
    });
    // Contour lines wrap around the print below the central foil mark.
    for(i=0;i<24;i++){
      ctx.beginPath();ctx.moveTo(0,495+i*8);
      ctx.bezierCurveTo(152,668+i*1.4,300,537+i*9,649,755+i*4);
      ctx.strokeStyle=p[2]+'45';ctx.stroke();
    }
    rect(ramp(0,583,0,865,[p[0]+'00',p[0]+'dd',p[0]+'ef',p[1]]),0,583,width,287);
    text(pack.dataset.title,320,724,'bold 60px sans-serif','#f4fbff',500);
    text('内 含  '+(pack.dataset.size||1)+'  张       ·       持 有  '+pack.dataset.count+'  包',320,796,'500 26px sans-serif',p[2]);
    // Fold highlights gather near the side gussets. Fixed seed keeps idle frames stable.
    for(var edge=0;edge<2;edge++){
      ctx.save();if(edge){ctx.translate(width,0);ctx.scale(-1,1);}
      rect(ramp(0,0,58,0,['#070416bf','#ffffff83','#0a072daa','#ffffff38','#ffffff00']),0,16,58,875);
      for(i=0;i<49;i++){
        x=rnd()*26;y=18+rnd()*870;
        var dist=24+Math.pow(rnd(),3)*153,dy=(rnd()-.5)*180;
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(dist,y+dy);ctx.lineTo(x,y+12+rnd()*38);ctx.closePath();
        ctx.fillStyle=ramp(x,y,dist,y+dy,[i%2?'#ffffff49':'#02041588','#ffffff00']);ctx.fill();
      }
      ctx.restore();
    }
    crimp();ctx.save();ctx.translate(0,height);ctx.scale(1,-1);crimp();ctx.restore();
    rect(ramp(0,50,0,90,[p[1],p[0],p[1]]),0,49,width,42);
    text('‹   ‹      横  向  撕  开      ›   ›',320,78,'600 21px sans-serif','#ffffff');
    for(i=0;i<width;i+=16)rect('#dae6ffb0',i,87,10,2);
    rect(ramp(0,600,width,302,['#00000044','#ffffff24','#fcfbff00','#ffffff33','#c1deff03','#ffffff1c','#0507243a']),0,12,width,height-24);
    // Fine-grain print; avoid reading pixels back from the composited WebView.
    var noise=document.createElement('canvas');noise.width=noise.height=128;
    var g=noise.getContext('2d'),grain=g.createImageData(128,128);
    for(i=0;i<grain.data.length;i+=4){
      var v=rnd()<.5?255:0;
      grain.data[i]=grain.data[i+1]=grain.data[i+2]=v;grain.data[i+3]=rnd()*24;
    }
    g.putImageData(grain,0,0);rect(ctx.createPattern(noise,'repeat'),0,12,width,height-24);
    var base=pack.querySelector('.foil-print'),seal=pack.querySelector('.foil-edge');
    base.width=width;base.height=height;
    var b=base.getContext('2d');
    b.beginPath();b.moveTo(0,seam-2);
    for(i=0;i<=width;i+=4)b.lineTo(i,seam-2+rnd()*6);
    b.lineTo(width,height);b.lineTo(0,height);b.closePath();b.clip();
    b.drawImage(full,0,0);
    seal.width=width;seal.height=headroom+seam+8;
    pack.foil={print:full,pen:seal.getContext('2d')};
    bend(pack,0,'l');
  }
  function bend(pack,fraction,side){
    if(!pack.foil)return;
    var c=pack.foil.pen,source=pack.foil.print;
    c.clearRect(0,0,width,headroom+seam+8);
    if(fraction<=0){
      c.drawImage(source,0,0,width,seam+4,0,headroom,width,seam+4);return;
    }
    var end=width*fraction,mirror=side==='r';
    c.save();c.translate(mirror?width:0,headroom+seam);if(mirror)c.scale(-1,1);
    // Arc tangent at the tear front is horizontal. The free end curls upward.
    var radius=width*1.33;
    function draw(x,n){
      var a=Math.max(0,(end-x)/radius);
      var dx=a?end-radius*Math.sin(a):x,dy=radius*(Math.cos(a)-1);
      c.save();c.translate(dx,dy);c.rotate(a);
      if(mirror){c.translate(n,0);c.scale(-1,1);}
      c.drawImage(source,mirror?width-x-n:x,0,n,seam+2,0,-seam,n+.9,seam+2);
      if(a){c.fillStyle='rgba(217,241,255,'+(.16+.13*Math.cos(22*a))+')';c.fillRect(0,-seam+10,n+1,seam-10);}
      c.restore();
    }
    var front=Math.min(width,Math.ceil(end/8)*8);
    if(front<width)draw(front,width-front);
    for(var x=0;x<front;x+=8)draw(x,8);
    c.restore();
  }
  w.PackFoil={paint:paint,bend:bend};
})(window);
