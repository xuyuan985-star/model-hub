/* 角色动作使用比赛时间与已结算的事件，不调用随机数、不推进模拟。
   头部沿用角色原画，身体、关节、道具和命中特效在擂台坐标内独立绘制。 */
(function(w){
  'use strict';
  var PI=Math.PI,TAU=PI*2;
  // 250 格原画上的头部中心与剪裁范围，以及衣装、镶边、技能配色。
  var rigs={
    laugh:{fx:'#ffe072'},
    pulse:{face:[159,77,121,109],dress:'#443e8e',trim:'#ffe39d',fx:'#c6a0ff',hair:'#d9d1f1'},
    drift:{face:[150,79,126,117],dress:'#244a93',trim:'#ffffee',fx:'#50edff',hair:'#3558a2'},
    orbit:{face:[122,76,123,109],dress:'#ce536c',trim:'#ffecbc',fx:'#ffb351',hair:'#e8794c'},
    echo:{face:[103,74,113,110],dress:'#ffb3cb',trim:'#fff1df',fx:'#ff91c5',hair:'#a95237'},
    nova:{face:[116,75,124,116],dress:'#292244',trim:'#f0e4ff',fx:'#b299ff',hair:'#302544'},
    flare:{face:[120,66,113,101],dress:'#54389b',trim:'#ffdf9c',fx:'#ff8e42',hair:'#6950be'}
  };
  var edge='#15112c';
  function arc(c,x,y,r,ink,width,start,end){
    c.beginPath();c.arc(x,y,r,start||0,end==null?TAU:end);
    if(width){c.lineWidth=width;c.strokeStyle=ink;c.stroke();}
    else{c.fillStyle=ink;c.fill();}
  }
  function stroke(c,x,y,X,Y,ink,width){
    c.strokeStyle=ink;c.lineWidth=width;c.beginPath();c.moveTo(x,y);c.lineTo(X,Y);c.stroke();
  }
  function polygon(c,p,fill,ink,width){
    c.beginPath();c.moveTo(p[0],p[1]);
    for(var i=2;i<p.length;i+=2)c.lineTo(p[i],p[i+1]);
    c.closePath();c.fillStyle=fill;c.fill();
    if(ink){c.lineWidth=width||1;c.strokeStyle=ink;c.stroke();}
  }
  function star(c,x,y,r,ink){
    polygon(c,[x,y-r,x+r*.25,y-r*.23,x+r,y,x+r*.25,y+r*.23,x,y+r,x-r*.25,y+r*.23,x-r,y,x-r*.25,y-r*.23],ink);
  }
  function ease(u){return Math.sin(Math.PI*Math.min(1,Math.max(0,u)));}
  function direction(a,b){return Math.atan2(b[1]-a[1],b[0]-a[0]);}
  function near(m,a){
    var track={};
    m.events.forEach(function(e){
      var t=m.time-e.at;
      if(e.actor===a.i&&e.kind==='skill'&&t<.72)track.cast=e;
      if(e.kind==='hit'||e.kind==='crit'){
        if(e.actor===a.i&&!e.skill&&t<.3)track.swing=e;
        if(e.target===a.i&&t<(e.skill ? .5 : .24)){
          if(!track.hit||e.skill||!track.hit.skill)track.hit=e;
        }
      }
    });
    return track;
  }
  // 坐标以胸口为原点，肘、手、脚和头部独立摆动。施法动作与受击动作可以叠加。
  function pose(m,a,key){
    var tr=near(m,a),now=m.time,cast=tr.cast,hit=tr.hit,sw=tr.swing;
    var foe=m.all[a.target],face=foe&&foe.x<a.x?-1:1;
    if(cast)face=cast.to[0]<cast.from[0]?-1:1;
    var move=Math.min(1,Math.hypot(a.vx,a.vy)/95),step=Math.sin(now*13+a.i)*move;
    var cd=a.skills[0].next-now;
    var wind=cd>0&&cd<.45&&foe&&Math.hypot(a.x-foe.x,a.y-foe.y)<=a.skills[0].spec.range?1-cd/.45:0;
    var u=cast?(now-cast.at)/.72:1,f=ease(Math.pow(u,.59)),s=sw?ease((now-sw.at)/.3):0;
    var p={x:0,y:-Math.abs(step)*2,turn:.09*a.vx/100*face,face:face,look:0,
      hand:[11,4],off:[-10,5],step:step,kick:0,power:f,wind:wind};
    switch(key){
      case 'laugh':
        p.y+=3*wind-7*f-4*s;p.turn+=.24*wind+.15*s-.32*f+.12*Math.sin(now*36)*f;
        break;
      case 'pulse': // 托起星盘，腾空展开双臂
        p.y-=2+1.4*Math.sin(now*4)+9*f+3*wind;p.turn-=.13*f;
        p.hand=[12+6*s+3*f,-1-12*wind-14*f-6*s];p.off=[-11-6*f,4-10*f];
        p.look=-.16*wind+.14*s;p.step*=.3;break;
      case 'drift': // 下潜、折跃、踏浪滑停
        p.y+=5*wind-5*f;p.turn+=.27*s+.63*f-.3*wind;
        p.hand=[11+8*s+7*f,4-6*s-9*f];p.off=[-10-7*f,6-11*f];p.kick=7*f;
        if(cast&&u<.26){
          var slip=Math.pow(1-u/.26,3);
          p.x+=(cast.from[0]-a.x)*slip;p.y+=(cast.from[1]-a.y)*slip;
        }
        break;
      case 'orbit': // 画笔横扫，调色盘抬起接盾
        p.turn+=.2*s-.3*wind+.32*f;p.y+=wind*2-4*f;
        p.hand=[10+4*s+6*f-8*wind,3-10*s-14*wind-5*f];
        p.off=[-10+8*f,5-9*f];p.look=.22*f;break;
      case 'echo': // 收伞点刺，回身撑伞接住回流花瓣
        p.turn+=.21*s-.21*f;p.x+=face*(4*s-4*f);p.y-=3*f;
        p.hand=[10+8*s,3-5*s-9*f];p.off=[-9+7*f,3-9*f];
        p.look=-.24*f;p.kick=-4*f;break;
      case 'nova': // 蹲姿取景，快门后仰、复位
        p.y+=3*wind-3*f;p.turn+=.18*wind-.36*f-.17*s;
        p.hand=[10-3*f,2-10*Math.max(s,f,wind)];p.off=[-7+9*Math.max(s,f,wind),4-10*Math.max(s,f,wind)];
        p.look=.17*wind;break;
      case 'flare': // 举星、落地砸盾
        p.y-=7*wind+9*f;p.turn-=.34*wind-.26*f-.19*s;p.kick=5*f;
        p.hand=[12+6*s+4*f,2-17*wind-6*s-5*f];p.off=[-9-6*f,3-13*f];
        p.look=-.15*wind;break;
    }
    if(hit){
      var t=(now-hit.at)/(hit.skill ? .5 : .24),r=ease(Math.pow(t,.67));
      var dir=(hit.from[0]<hit.to[0]?1:-1)*face;
      var stagger={pulse:.21,drift:.42,orbit:.26,echo:.33,nova:.48,flare:.17,laugh:.38}[key];
      p.x+=dir*face*r*(hit.absorbed?1.5:3);p.turn+=dir*r*stagger;p.look+=dir*r*.23;
      p.off[1]-=r*7;p.kick+=dir*r*4;
      if(hit.absorbed){p.hand=[8,-3];p.y+=r*3;}
      else if(hit.skill==='pulse'){p.y-=r*10;p.off[0]-=r*7;}
      else if(hit.skill==='drift'){p.turn+=dir*.38*r;p.kick-=8*r;}
      else if(hit.skill==='orbit'){p.turn+=Math.sin(t*TAU)*.32;p.y-=4*r;}
      else if(hit.skill==='echo'){p.y+=r*4;p.look-=r*.38;}
      else if(hit.skill==='flare'){p.y+=r*6;p.look+=r*.32;p.hand[1]+=r*6;}
      else p.y-=r*(hit.kind==='crit'?6:2);
    }
    if(a.stun>now){
      p.x+=Math.sin(now*44)*1.1;p.turn+=.15*Math.sin(now*12);p.look=.28;p.hand=[9,9];p.off=[-8,9];p.step=0;
    }
    return p;
  }
  function arm(c,r,side,hand){
    var x=side*5,y=-2,ex=(hand[0]+x)*.5+side*1.5,ey=(y+hand[1])*.5+3;
    stroke(c,x,y,ex,ey,edge,6);stroke(c,ex,ey,hand[0],hand[1],edge,6);
    stroke(c,x,y,ex,ey,r.dress,4.3);stroke(c,ex,ey,hand[0],hand[1],r.trim,4.2);
    arc(c,hand[0],hand[1],2.2,'#ffddbd');
  }
  function prop(c,key,p,r){
    var x=p.hand[0],y=p.hand[1];
    c.save();c.translate(x,y);
    if(key==='pulse'){
      c.translate(1,-5);arc(c,0,0,5,'#453990');
      arc(c,0,0,5,r.trim,1);star(c,0,0,4,'#fff4ab');
      c.beginPath();c.ellipse(0,0,8,2,p.power*PI-.4,0,TAU);c.stroke();
    }else if(key==='drift'){
      c.rotate(p.power);arc(c,0,0,5,r.fx,1.5);arc(c,2,-1,3,'#d9ffff',1,1,5);
    }else if(key==='orbit'){
      arc(c,p.off[0]-x,p.off[1]-y,4,'#ffeca3');
      c.rotate(.35+p.power*1.1-p.wind*.4);stroke(c,0,4,0,-9,'#ffe5b0',2);
      polygon(c,[-2,-8,0,-14,2,-8],'#ff6b84','#fff');
    }else if(key==='echo'){
      c.rotate(.45-.2*p.power);stroke(c,0,2,0,-16,'#ffdda6',1.5);
      var span=6+p.power*7;
      polygon(c,[-span,-12,-span*.7,-17,0,-20,span*.7,-17,span,-12],'#e35176','#ffdbbd');
      stroke(c,0,-19,-span*.5,-12,'#ffe7d4',1);stroke(c,0,-19,span*.5,-12,'#ffe7d4',1);
    }else if(key==='nova'){
      c.fillStyle='#13122e';c.fillRect(-5,-4,11,8);arc(c,2,0,3,'#bbaaff',1.6);
      if(p.power>.45)star(c,5,-2,7,'white');
    }else{
      c.rotate(.18-p.wind*.6);
      polygon(c,[-6,-6,0,-9,6,-6,5,4,0,9,-5,4],r.dress,r.trim,1.4);
      star(c,0,0,5,'#fff7c3');
    }
    c.restore();
  }
  function costume(c,key,r,tail){
    // 下摆的外轮廓和褶皱保持清晰，配色与选人页服饰对应。
    var hem=key==='pulse'?14:key==='nova'?10:12;
    polygon(c,[-6,-6,6,-6,7,2,12,hem-2,5,hem,0,hem+1,-7,hem,-12,hem-2,-7,2],r.dress,edge,1.3);
    stroke(c,-6,1,6,1,r.trim,1.7);
    polygon(c,[-5,2,-7,hem-1,0,hem+1,-3,4],'#10092841');
    polygon(c,[0,1,1,hem,6,hem,4,4],'#ffffff30');
    if(key==='pulse'){
      polygon(c,[-5,1,-9,13,-5,14,0,4,6,14,10,13,5,1],r.dress,r.trim,.8);
      star(c,0,1,3,r.trim);star(c,-7,9,2,'white');
    }else if(key==='drift'){
      polygon(c,[-9,-5,0,2,8,-5,8,-2,0,4,-8,-2],r.trim);
      polygon(c,[-11,8,0,10,11,8,10,11,0,13,-10,11],'#efe9ff',edge,.7);
      star(c,0,1,2.5,'#ffcc4d');
    }else if(key==='orbit'){
      polygon(c,[-5,0,6,0,10,10,1,12,-9,10],'#f3c892','#ffeac0');
      stroke(c,-4,7,6,7,'#d79967',1);stroke(c,3,1,3,11,'#d79967',1);
      polygon(c,[-4,-3,4,1,4,-3,-4,1],'#a9214c');
    }else if(key==='echo'){
      stroke(c,-6,1,6,1,'#de385c',3);
      for(var i=-1;i<=1;i++)star(c,i*6,6+2*Math.sin(i),2.2,'#fff5cc');
      polygon(c,[-6,-3,-12,-1,-15,6+tail,-7,4],'#ff8399',edge);
    }else if(key==='nova'){
      polygon(c,[-4,-1,4,-1,8,8,0,10,-8,8],'#f5eeff',edge,.7);
      polygon(c,[-4,-1,4,2,5,-1,-5,2],r.dress);
      star(c,0,1,2,'#edbd65');
    }else{
      polygon(c,[-8,0,0,4,8,0,12,8,5,6,0,11,-5,6,-12,8],'#fbf0d2','#dd9940',1);
      polygon(c,[-7,0,0,7,7,0,0,3],r.dress);
      star(c,0,2,3,r.trim);
    }
  }
  function fighter(c,m,a,img,side){
    var key=a.spec.skills[0],r=rigs[key],p=pose(m,a,key);
    var size=a.boss?1.27:1,tail=Math.sin(m.time*5+a.i)*2;
    c.save();c.lineJoin=c.lineCap='round';
    c.translate(a.x+p.x,a.y+p.y);c.scale(p.face*size,size);
    if(key==='laugh'){
      c.rotate(p.turn);
      c.scale(-1,1);
      if(p.wind && side && side.naturalWidth)c.drawImage(side,-13,-32,26,52);
      else c.drawImage(img,-23,-28,46,46);
      c.restore();return;
    }
    [-1,1].forEach(function(side){
      var x=side*(4+4*p.step+p.kick*.6),y=16-Math.max(0,p.step*side)*4;
      stroke(c,side*3,6,x,y,edge,5.7);stroke(c,side*3,6,x,y-1,r.trim,3.5);
      stroke(c,x-1,y,x+2,y,edge,4);
    });
    c.rotate(p.turn);
    polygon(c,[-9,-14,-14,-5,-15,2,-19,5+tail,-12,6,-9,9,-5,7,8,5,10,-12],r.hair,edge);
    if(key==='drift')polygon(c,[-9,6,-17,8,-22,1+tail,-22,7+tail,-18,13,-8,12],r.dress,r.fx);
    if(key==='pulse'){
      polygon(c,[-6,-4,-15,-11,-20,-8,-22,2,-15,-1,-12,3,-8,5],r.hair,edge);
      stroke(c,-15,-10,-15,-1,'#9088cc',1);
    }
    if(key==='echo')prop(c,key,p,r);
    arm(c,r,-1,p.off);
    costume(c,key,r,tail);
    var f=r.face;
    c.save();c.translate(0,-15);c.rotate(p.look);
    c.beginPath();c.ellipse(0,0,15,13.7,0,0,TAU);c.clip();
    c.imageSmoothingEnabled=true;
    c.drawImage(img,(f[0]-f[2]/2)*img.width/250,(f[1]-f[3]/2)*img.height/250,
      f[2]*img.width/250,f[3]*img.height/250,-15,-14,30,28);
    c.restore();
    arm(c,r,1,p.hand);
    if(key!=='echo')prop(c,key,p,r);
    if(p.wind){
      c.globalAlpha=p.wind;star(c,p.hand[0],p.hand[1],5+p.wind*5,r.fx);
      arc(c,0,0,25+7*(1-p.wind),r.fx,1.6,.2,PI-.2);
    }
    c.restore();
  }

  // 技能轨迹绘制在角色后方，受击与状态反馈在前方。
  function castFx(c,e,t){
    var u=t/.72,ink=rigs[e.skill].fx,x=e.from[0],y=e.from[1],tx=e.to[0],ty=e.to[1];
    var dx=tx-x,dy=ty-y,len=Math.hypot(dx,dy),angle=direction(e.from,e.to);
    var i,a,r;
    c.save();c.lineCap='round';c.globalAlpha=Math.min(1,1.65*(1-u));
    switch(e.skill){
      case 'laugh':
        c.translate(tx,ty);
        for(i=0;i<3;i++){
          a=(u-i*.14)/.72;
          if(a<=0||a>=1)continue;
          r=8+80*a;
          c.globalAlpha=1-a;
          arc(c,0,0,r,ink,2.5);
          c.fillStyle='#fff0ac';c.textAlign='center';c.font='bold 13px sans-serif';
          c.fillText('哈',(i-1)*r*.8,-r*.75);
        }
        break;
      case 'pulse':
        c.translate(tx,ty);
        r=12+88*(1-Math.pow(1-u,3));
        arc(c,0,0,r,'#ba8aff29');arc(c,0,0,r,ink,2.5*(1-u)+.5);
        c.rotate(u);c.scale(1,.54);arc(c,0,0,r+9,'#fffbc3',1.6);
        for(i=0;i<8;i++){
          c.rotate(PI/4);
          star(c,r,0,i%2?5:9,i%2?ink:'#fff6c9');
          stroke(c,r*.55,0,r-9,0,ink,1);
        }
        break;
      case 'drift':
        c.translate(x,y);c.rotate(angle);
        for(i=-1;i<=1;i++){
          c.beginPath();c.moveTo(0,i*9);
          c.quadraticCurveTo(len*.55,i*(22+u*32),len,0);
          c.lineWidth=i?2:9;c.strokeStyle=i?'#f5ffff':ink;c.stroke();
        }
        for(i=0;i<10;i++)arc(c,len*i/10,Math.cos(i*13)*u*30,1+i%4,'#bcfaff',1.3);
        break;
      case 'orbit':
        c.translate(x,y);c.rotate(angle);
        ['#ff7496','#ffdf64','#62f8df'].forEach(function(tint,n){
          c.beginPath();c.moveTo(0,0);c.quadraticCurveTo(len/2,Math.sin(u*TAU+n*2)*50,len,0);
          c.strokeStyle=tint;c.lineWidth=3.5*(1-u)+.7;c.stroke();
          arc(c,len*(.4+.19*n),Math.sin(u*TAU+n*2)*24,4,tint);
        });
        break;
      case 'echo':
        for(i=0;i<13;i++){
          a=Math.min(1,u*1.45-i*.037);
          if(a<0)continue;
          c.save();c.translate(tx-dx*a,ty-dy*a+Math.sin(PI*a)*(i%2?35:-35));
          c.rotate(i+u*7);c.fillStyle=i%3?ink:'#fff7eb';
          c.beginPath();c.ellipse(0,0,6,2.7,0,0,TAU);c.fill();c.restore();
        }
        break;
      case 'nova':
        c.translate(x,y);c.rotate(angle);
        if(t<.15)polygon(c,[0,0,len,-29,len,29],'#fbfaff45');
        c.translate(len,0);c.rotate(-angle);
        for(i=0;i<4;i++){
          c.rotate(PI/2);r=24+12*(1-u);
          stroke(c,r,r,r,r-12,ink,3);stroke(c,r,r,r-12,r,ink,3);
        }
        break;
      case 'flare':
        c.translate(tx,ty);c.rotate(-.45);
        polygon(c,[0,-170,17,-19,0,7,-17,-19],'#ff6a25ae');
        polygon(c,[0,-114,8,-13,0,5,-8,-13],'#fff6aa');
        for(i=0;i<12;i++){
          c.rotate(PI/6);r=21+u*(i%2?44:66);
          stroke(c,r*.62,0,r,0,i%2?ink:'#fff5a4',4*(1-u)+1);
        }
        break;
    }
    c.restore();
  }
  function response(c,m,e,t){
    var a=m.all[e.target],ink=rigs[a.spec.skills[0]].fx,u=t/.55,i,r;
    if(u>=1)return;
    c.save();c.translate(a.hp?a.x:e.to[0],a.hp?a.y:e.to[1]);
    c.globalAlpha=1-u*u;
    if(e.effect==='heal'||e.effect==='drain'){
      for(i=-1;i<=1;i++){
        var x=i*18,y=12-u*37-i*6;
        stroke(c,x-4,y,x+4,y,'#87ffbd',2.5);stroke(c,x,y-4,x,y+4,'#87ffbd',2.5);
      }
    }else if(e.effect==='guard'||e.effect==='shield'){
      c.rotate(u*.9);
      for(i=0;i<6;i++){
        c.rotate(PI/3);r=18+ease(u)*11;
        stroke(c,r,-r*.49,r,r*.49,e.effect==='guard'?'#6ae7ff':'#ffd98f',3);
        star(c,r,0,4,'white');
      }
    }else if(e.absorbed){
      c.rotate(direction(e.to,e.from));
      if(e.broken){
        for(i=0;i<7;i++){
          c.rotate(TAU/7);r=21+u*(23+i);
          polygon(c,[r,-5,r+9,1,r,4],'#a8edff','white');
        }
      }else arc(c,0,0,25+u*5,'#d2fbff',5*(1-u),-1,1);
    }else if(e.skill==='nova'){
      c.translate(0,4);
      for(i=0;i<2;i++){
        c.rotate(PI/2);stroke(c,-13,-13,13,13,'#c7adff',3*(1-u)+1);
      }
    }else if(e.skill==='echo'){
      for(i=0;i<3;i++)arc(c,0,0,8+i*6+16*u,'#ff99d7',1.6,-1,1.4);
    }else if(e.skill==='drift'){
      c.rotate(direction(e.from,e.to));
      for(i=-1;i<=1;i++)stroke(c,-14+i*8,20+u*6,12+i*8,-20-u*6,i?'#80edff':'white',2);
    }else if(e.skill==='flare'){
      for(i=-2;i<3;i++){
        c.fillStyle=i%2?'#ff6d34':'#ffdc66';
        c.fillRect(i*(10+6*u),8-(19-i*i*2)*ease(u),4,5);
      }
    }else if(e.skill==='orbit'){
      for(i=0;i<7;i++){c.rotate(2.4);arc(c,15+u*21,0,5*(1-u)+1,['#ff7eb7','#ffdf64','#62f8df'][i%3]);}
    }else if(e.skill==='pulse'){
      c.rotate(u*3);
      for(i=0;i<4;i++){c.rotate(PI/2);star(c,23+u*18,0,7,'#fff1a0');}
    }else if(e.kind==='crit')star(c,-15,-7,10,ink);
    c.restore();
  }
  function status(c,a,time){
    if(a.stun<=time)return;
    for(var i=0;i<3;i++){
      var phase=time*7+i*TAU/3;
      star(c,a.x+Math.cos(phase)*15,Math.max(8,a.y-31)+Math.sin(phase)*4,4.8,'#ffec79');
    }
  }
  w.BrawlMotion={fighter:fighter,cast:castFx,response:response,status:status};
})(window);
