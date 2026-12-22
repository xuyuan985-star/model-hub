/* First-person rooms. Every usable prop has a solid, a focus point and a
   reachable approach point. +Y is up, all measurements are in metres. */
(function(w){
  'use strict';
  function build(k,place,data){
    const {T,group,box,round,oval,cyl,rod,hoop,sign,shadow,glow,finish,own}=k;
    const scene=new T.Scene(), shell=group(scene),props=group(scene),PI=Math.PI;
    const hall=place==='hall', entry=place==='entry', office=place==='office', lens=place==='lens';
    const night=entry||lens||data.night;
    const W=5.2,D=3.36;
    const floorY=.004;
    k.studio.uniforms.uRoom.value=office?-1:lens?-2:typeof place==='number'?place:-3;
    // Coordinates for licensed props are their floor contact centres. All
    // instances share the offline mesh, shadow bake and texture buffers.
    function piece(parent,tag,x,y,z,rotation=0,scale=1){
      const [low,high]=w.TideRoom.bounds[tag];
      const root=k.studio.add(parent,tag,[(low[0]+high[0])*.5,low[1],(low[2]+high[2])*.5]);
      root.position.set(x,y,z);root.rotation.y=rotation;root.scale.setScalar(scale);
      return root;
    }
    function tea(g,x,y,z,scale=1){
      const cup=k.studio.add(g,'tea',[7.7,.99,.936]);
      cup.position.set(x,y,z);cup.scale.setScalar(scale);
      shadow(g,x,z,.268*scale,.219*scale,y+.005);
    }
    const ink='#253337', dark='#483432', plum='#673e38', wood='#976044', honey='#ce8c50',gold='#ecc27c',brass='#cb9457';
    const paper='#fce8c4', mint='#8fc1ac',red='#b64232',teal='#3a716b',blue='#2f545b',tile='#bddbd1';
    const actors=[],items=[],blocks=[],updates=[],lights=[];
    let seed=2931;
    function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
    const add=(key,label,x,z,y,tx,tz,action,extra={})=>{
      const item={key,label,x,z,y,tx,tz,action,...extra};
      items.push(item);return item;
    };
    function solid(x,z,w,d){blocks.push([x-w/2,z-d/2,x+w/2,z+d/2]);}
    function text(g,x,y,z,width,h,label,bg=ink,fg=paper,size=49,ry=0){
      return sign(g,x,y,z,width,h,(ctx,a,b)=>{
        ctx.fillStyle=bg;ctx.fillRect(0,0,a,b);
        ctx.strokeStyle=fg;ctx.lineWidth=2;ctx.strokeRect(6,6,a-12,b-12);
        ctx.fillStyle=fg;ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold '+size+'px sans-serif';
        ctx.fillText(label,a*.5,b*.52,a-23);
      },ry,0,256,Math.round(256*h/width));
    }
    function clock(x,y,z,size){
      piece(props,'clock',x,y,z,-PI/2,size);
      const g=group(props,x,y+.202*size,z+.032*size);
      g.scale.setScalar(size);
      const face=sign(g,0,0,.004,.379,.379,(ctx,a,b)=>{
        ctx.translate(a/2,b/2);
        const edge=ctx.createRadialGradient(-7,-8,77,0,0,128);
        edge.addColorStop(0,'#dbcaa6');edge.addColorStop(1,'#9f895e');
        ctx.fillStyle=edge;ctx.beginPath();ctx.arc(0,0,127,0,PI*2);ctx.fill();
        ctx.fillStyle='#302422';ctx.font='bold 21px serif';ctx.textAlign='center';ctx.textBaseline='middle';
        for(let j=0;j<60;j++){
          ctx.save();ctx.rotate(j*PI/30);ctx.fillRect(-.9,-119,j%5?1.8:3.8,j%5?5:11);ctx.restore();
          if(j%5===0)ctx.fillText(String(j/5||12),92*Math.sin(j*PI/30),-92*Math.cos(j*PI/30));
        }
        ctx.font='12px serif';ctx.fillText('潮  声',0,35);
      },0,0,256,256,true);
      face.material.color.setScalar(.69);
      hoop(g,'#493327',0,0,.013,.194,.011);
      const short=group(g,0,0,.012),long=group(g,0,0,.017),seconds=group(g,0,0,.021);
      box(short,'#271d1b',0,.041,0,.012,.104,.007);
      box(long,'#271d1b',0,.058,0,.008,.148,.005);
      box(seconds,'#ad342b',0,.048,0,.003,.203,.003);
      oval(g,brass,0,0,.026,.013,.013,.008);
      updates.push(t=>{
        const minute=17+(data.energy==null?0:Math.max(0,data.capacity-data.energy)*42)+t/60;
        short.rotation.z=-(9+minute/60)*PI/6;long.rotation.z=-minute*PI/30;
        seconds.rotation.z=-Math.floor(t)*PI/30;
      });
    }
    function furniture(x,z,width,depth,height,c=wood){
      const g=group(props,x,0,z);
      solid(x,z,width,depth);
      shadow(g,0,0,width*1.45,depth*1.57);
      for(const i of [-1,1])for(const j of [-1,1])box(g,dark,i*(width/2-.103),height/2,j*(depth/2-.088),.106,height,.102);
      box(g,plum,0,height-.121,0,width-.062,.185,depth-.068);
      round(g,c,0,height,0,width+.026,.09,depth+.013,.026);
      return g;
    }
    function rug(x,z,width,depth,main,border){
      sign(shell,x,.012,z,width,depth,(ctx,a,b)=>{
        ctx.fillStyle=main;ctx.fillRect(0,0,a,b);ctx.strokeStyle=border;
        for(let j=0;j<3;j++){const s=j===0?6:11+j*6;ctx.lineWidth=j===1?5:1.5;ctx.strokeRect(s,s,a-2*s,b-2*s);}
        ctx.save();ctx.translate(a/2,b/2);ctx.scale(a/b,1);ctx.rotate(PI/4);ctx.lineWidth=2;
        for(let j=0;j<3;j++){const d=26+j*11;ctx.strokeRect(-d,-d,2*d,2*d);}
        ctx.restore();
        for(let x=35;x<a-30;x+=22)for(let y=31;y<b-24;y+=22){
          ctx.fillStyle=border;ctx.globalAlpha=.38;ctx.fillRect(x,y,3,3);
        }
        ctx.fillStyle='#211a23';ctx.globalAlpha=.09;
        for(let j=0;j<b;j+=3)ctx.fillRect(0,j,a,1);
      },0,-PI/2,512,256);
    }
    function outside(x,y,z,width,height,ry=0){
      const g=group(props,x,y,z);g.rotation.y=ry;
      // Painted far skyline behind timber frames and a moving sheet of rain.
      const view=sign(g,0,0,0,width,height,(ctx,a,b)=>{
        const sky=ctx.createLinearGradient(0,0,0,b);
        sky.addColorStop(0,night?'#0a1c2c':'#496677');
        sky.addColorStop(.63,night?'#305367':'#abc3c6');
        sky.addColorStop(1,night?'#142430':'#617886');
        ctx.fillStyle=sky;ctx.fillRect(0,0,a,b);
        for(let j=0;j<3;j++){
          ctx.fillStyle=['#557484','#375667','#243f52'][j];
          for(let i=-2;i<a;){
            const h=b*(.17+random()*.38+.192*(1-j)),w=30+random()*72;
            ctx.fillRect(i,b-h,w,h+1);
            if(random()>.5)ctx.fillRect(i+w*.211,b-h-8,w*.46,9);
            if(random()>.52){
              const u=i+w*.61,v=b-h-17-random()*72;
              ctx.fillRect(u,v,1,b-h-v);
              ctx.fillRect(u-7,v+7,15,1);
              if(night){ctx.fillStyle='#ca6c4e';ctx.fillRect(u-1,v-2,3,3);ctx.fillStyle=['#557484','#375667','#243f52'][j];}
            }
            ctx.save();ctx.globalAlpha=night?.43:.36;
            for(let r=10;r<h-1;r+=13)for(let p=7;p<w-9;p+=13){
              if(random()<.41)continue;
              ctx.fillStyle=random()>(night?.67:.875)?'#ffe6a0':'#25364a';
              ctx.fillRect(i+p,b-h+r,5,6);
            }
            ctx.restore();i+=w+random()*17;
          }
          ctx.fillStyle=night?'#00182685':'#88b1c252';ctx.fillRect(0,0,a,b);
        }
        ctx.fillStyle=night?'#061c2944':'#bed6db36';ctx.fillRect(0,0,a,b);
        const shade=ctx.createRadialGradient(a*.48,b*.58,b*.136,a*.48,b*.58,a*.597);
        shade.addColorStop(0,'#041c2900');shade.addColorStop(1,'#041c29b0');
        ctx.fillStyle=shade;ctx.fillRect(0,0,a,b);
        for(let i=0;i<1500;i++){
          let u=random()*a,v=random()*b,n=.29+random()*1.71;
          ctx.fillStyle=random()<.61?'#d0fbfc56':'#13283a3a';
          ctx.fillRect(u,v,n,n*(random()*2.56+.42));
        }
      },0,0,1024,512);
      const store=own(new T.ShaderMaterial({
        uniforms:{map:{value:view.material.map},time:k.time},
        vertexShader:'varying vec2 coord;void main(){coord=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader:`
          varying vec2 coord;
          uniform sampler2D map;
          uniform float time;
          float random(vec2 p){vec3 a=fract(p.xyx*vec3(.1053,.1071,.113));a+=dot(a,a.yzx+33.31);return fract((a.x+a.y)*a.z);}
          vec3 rain(vec2 uv){
            float x=uv.x*113.+.53*uv.y;
            float rate=random(vec2(floor(x),13.7));
            float t=uv.y*1.86+time*(.34+rate*.76)+17.4*rate;
            vec2 p=vec2((fract(x)-.5)*.29,fract(t)-.243);
            p.x+=.018*sin(t*9.3+rate);
            float h=length(p*vec2(1.13,.72));
            float glass=1.-smoothstep(.009,.023,h);
            float tail=(1.-smoothstep(.002,.006,abs(p.x)))*smoothstep(.013,.036,p.y)*(1.-smoothstep(.053,.34,p.y));
            return step(.27,rate)*vec3(p*glass*.31,glass*(-p.y*17.+.08)+tail*.067);
          }
          void main(){
            vec3 drop=rain(coord)+.76*rain(coord*1.534+vec2(.2,.6));
            vec3 diffuse=texture2D(map,coord+drop.xy).rgb;
            gl_FragColor=vec4(pow(max(diffuse,vec3(.001)),vec3(.46)) + drop.z,1.);
          }`}));
      view.material=store;
      for(const side of [-1,1]){
        box(g,dark,side*width/2,0,.06,.112,height+.185,.14);
        box(g,'#745347',0,side*height/2,.069,width+.18,.105,.14);
        box(g,'#926853',side*width/2,.002,.134,.069,height+.12,.017);
        box(g,'#513b38',side*(width*.5+.061),0,.126,.017,height+.17,.018);
      }
      const panes=width>3?4:2;
      for(let i=1;i<panes;i++){
        const u=-width*.5+width*i/panes;
        box(g,'#453938',u,0,.049,.063,height,.086);
        box(g,'#705347',u,0,.097,.055,height,.02);
      }
      box(g,'#463738',0,height*.211,.048,width,.052,.086);
      box(g,'#7e5742',0,-height/2,.152,width+.29,.052,.287);
      box(g,dark,0,-height/2-.055,.084,width+.129,.061,.144);
      box(g,brass,0,.021,.117,.024,.073,.02);
      rod(g,brass,[0,.022,.138],[.097,.042,.149],.009,.014);
      if(!lens){
        const blinds=width>3?2:1,span=(width-.134)/blinds;
        for(let i=0;i<blinds;i++){
          const blind=piece(g,'blind',span*(i-(blinds-1)/2),height/2-.575,.139);
          blind.scale.set(span/1.756,.821,.9);
        }
        if(place!==2&&place!==4&&place!==3){
          const curtain=k.studio.add(g,'drape',[8.92,2.19,1.944]);
          curtain.position.set(0,height/2+.085,.24);curtain.rotation.y=PI;
          curtain.scale.set((width+.463)/1.624,(height+.29)/1.588,1);
        }
      }
    }
    function plant(g,x,y,z,size,small=false){
      const fern=small||size<.76;
      const p=k.studio.add(g,fern?'fern':'plant',fern?[3.953,.938,-1.948]:[6.59,.75,.42]);
      p.position.set(x,y,z);p.rotation.y=random()*2.4;p.scale.setScalar(size*(fern?2.52:1.38));
      shadow(g,x,z,.79*size,.623*size,y+.007);
      return p;
    }
    function lamp(g,x,y,z,size=1){
      const l=k.studio.add(g,'lamp',[5.73,.75,.47]);
      l.position.set(x,y,z);l.scale.setScalar(size);
      shadow(g,x,z,.47*size,.36*size,y+.008);
      const aura=glow(l,0,.457,.083,1.22,'#ff9c548e');
      updates.push((t,camera)=>{
        aura.visible=k.studio.uniforms.uLamp.value===1;
        aura.quaternion.copy(camera.quaternion);
        aura.scale.setScalar(.884+Math.sin(t*7)*.008);
      });
      return l;
    }
    function books(g,x,y,z,n){
      for(let i=0;i<n;i++){
        const height=.18+random()*.15;
        box(g,[blue,red,brass,teal,paper][i%5],x+.08*i,y+height/2,z,.075,height,.202);
        box(g,gold,x+.08*i,y+.084,z+.102,.065,.017,.008);
      }
    }
    function crate(g,x,y,z,s=.8){
      box(g,wood,x,y+s*.42,z,s,s*.84,s*.93);
      for(let i=-1;i<=1;i++)box(g,honey,x,y+s*(.412+.305*i),z+s*.469,s-.024,.24*s,.024);
      for(const a of [-1,1])box(g,dark,x+a*s*.39,y+s*.42,z,s*.108,s*.867,s*.996);
      box(g,paper,x+.038,y+.46*s,z+.498*s,s*.321,s*.167,.01);
    }
    function door(x,z,label,ry=0){
      const g=group(props,x,0,z);g.rotation.y=ry;
      const leaf=k.studio.add(g,'door2',[1.405,0,-2.175]);
      leaf.position.set(-.425,0,.035);
      for(const s of [-1,1]){
        box(g,'#57342c',s*.457,1.069,.014,.083,2.138,.173);
        box(g,'#865136',s*.469,1.08,.104,.044,2.16,.023);
        box(g,'#382b2b',s*.504,1.074,.078,.021,2.146,.026);
      }
      box(g,'#57342c',0,2.124,.013,1.017,.084,.17);
      box(g,'#865136',0,2.144,.101,1.038,.038,.028);
      box(g,'#111721',0,1.046,-.032,.865,2.092,.041);
      box(leaf,'#261c17',.425,1.647,.053,.343,.128,.02);
      text(leaf,.425,1.647,.071,.321,.108,label,'#3c3025','#dfc691',49).material.color.setScalar(.86);
      box(g,brass,0,.017,.092,.92,.022,.138);
      shadow(g,0,.16,1.476,.448);
      box(g,ink,0,2.316,.052,.349,.126,.12);
      box(g,'#9fe9c8',0,2.316,.118,.294,.083,.027);
      glow(g,0,2.316,.158,.72,'#60ffc16a');
      return leaf;
    }
    function television(x,z){
      const tv=furniture(x,z,1.764,.858,.55);
      box(tv,plum,0,.26,0,1.622,.474,.711);
      for(const s of [-1,1]){
        box(tv,wood,s*.396,.266,.38,.756,.354,.062);box(tv,brass,s*.396,.29,.424,.183,.046,.044);
      }
      round(tv,dark,0,1.099,0,1.61,1.032,.752,.103);
      round(tv,honey,0,1.099,.045,1.563,.992,.718,.084);
      round(tv,ink,-.125,1.108,.372,1.21,.9,.13,.064);
      const screen=sign(tv,-.125,1.108,.442,1.123,.783,(ctx,a,b)=>{
        const g=ctx.createRadialGradient(a/2,b/2,4,a/2,b/2,a*.61);
        g.addColorStop(0,night?'#447681':'#b0f8e2');g.addColorStop(1,'#1b686a');
        ctx.fillStyle=g;ctx.fillRect(0,0,a,b);
        ctx.strokeStyle='#d1ffea';ctx.lineWidth=2;
        for(let i=1;i<=4;i++){ctx.beginPath();ctx.arc(a/2,b/2,12+i*15,0,PI*2);ctx.stroke();}
        ctx.fillStyle='#093640';ctx.fillRect(0,56,a,52);
        ctx.fillStyle='#e1ffdf';ctx.textAlign='center';ctx.font='bold 35px sans-serif';ctx.fillText('应急频道',a/2,95);
        ctx.fillStyle='#063c4b54';for(let y=0;y<b;y+=4)ctx.fillRect(0,y,a,1);
      },0,0,256,176);
      const bar=group(tv);
      box(bar,'#d2fff0',-.125,0,.445,1.094,.013,.006);
      glow(tv,-.13,1.12,.51,1.15,'#75ffcd64');
      updates.push(t=>{bar.position.y=.743+.724*(1-((t*.41)%1));screen.material.color.setScalar(.91+.073*Math.sin(19*t));});
      for(let j=0;j<2;j++)cyl(tv,ink,.621,1.404-.188*j,.445,.071,.089,.064,PI/2);
      for(let j=0;j<6;j++)box(tv,dark,.625,.773+.05*j,.416,.16,.018,.04);
      for(const s of [-1,1])rod(tv,ink,[0,1.589,0],[s*.451,1.995,0],.016,.012);
      add('tv',data.news?'电视 · 新通告':'电视',x,z+.387,1.128,x,z+1.867,'go:tv',{pulse:data.news});
    }
    function can(g,x,y,z,c,label,h=.196,r=.067){
      const root=group(g,x,y,z);
      cyl(root,c,0,h*.5,0,r,r,h,0,0,0,24);
      for(const f of [.018,.982])cyl(root,'#9f9e92',0,h*f,0,r*1.026,r*1.026,.012);
      cyl(root,'#cbcab9',0,h+.002,0,r*.9,r*.9,.005);
      hoop(root,'#484841',0,h+.006,0,r*.24,.003,PI/2);
      box(root,paper,0,h*.512,r*.98,r*1.38,h*.463,.009);
      text(root,0,h*.516,r+ .008,r*1.29,h*.395,label,'#dfd1ad','#423426',label.length<2?105:68);
      shadow(root,0,0,.257,.263,.002);
      return root;
    }
    function refrigerator(x,z){
      const g=group(props,x,0,z);
      solid(x,z,1.217,1.059);shadow(g,0,0,1.87,1.442);
      // Separate cavity, door bins and shelves. Opening the door exposes
      // the current local inventory, including its changes while in use.
      round(g,'#8ba99d',0,1.084,-.464,1.15,2.083,.111,.044);
      for(const side of [-1,1]){
        round(g,'#bbcbc2',side*.545,1.085,-.019,.09,2.087,.943,.037);
        box(g,'#cbd6c7',side*.498,.818,-.007,.017,1.284,.785);
      }
      for(const y of [.094,1.445,2.088])round(g,'#becfc1',0,y,0,1.141,.141,.908,.053);
      round(g,'#d6decd',0,1.801,.433,1.176,.64,.243,.076);
      round(g,'#605441',-.254,1.886,.564,.387,.087,.019,.009);
      text(g,-.254,1.886,.577,.36,.07,'T I D E','#704936','#ebd3a5',35);
      box(g,'#dee1ce',0,.81,-.359,1,1.179,.041);
      for(const y of [.217,.517,.816,1.113,1.36]){
        box(g,'#93afa8',0,y,.034,1.057,.031,.779);
        box(g,'#cdbca6',0,y,.404,1.038,.04,.036);
      }
      const supply=[];
      for(const [i,u,v,c,label,h,r] of [
        [0,-.318,1.129,'#684335','咖啡',.203,.093],[1,-.006,1.129,'#d8904b','能量',.202,.066],
        [2,.297,1.129,'#a93128','猫',.144,.1],[3,-.304,.832,'#376755','茶',.216,.097],
        [6,.246,.832,'#bd8741','啤酒',.235,.071]
      ]){
        const item=can(g,u,v,.201,c,label,h,r);finish(item);supply.push([i,item]);
      }
      for(let j=0;j<3;j++){
        const u=.29*(j-1);
        round(g,j===2?'#56817d':'#a86840',u,.644,-.036,.226,.177,.358,.029);
        round(g,paper,u,.742,-.036,.24,.025,.374,.012);
      }
      round(g,'#a4c3ba',0,.35,.089,.951,.249,.586,.029);
      box(g,'#436861',0,.428,.392,.295,.032,.024);
      const a=group(g,.573,0,.455);
      round(a,'#a9c8b9',-.577,.77,0,1.185,1.414,.252,.077);
      box(a,paper,-.483,.989,.134,.361,.414,.014,0,0,-.146);
      for(let i=0;i<4;i++)box(a,'#647774',-.498,1.065-.068*i,.142,.217,.008,.006,0,0,-.146);
      oval(a,red,-.46,1.162,.15,.049,.049,.026);
      for(const y of [1.63,1.28])round(y>1.5?g:a,brass,y>1.5?-.402:-.987,y,y>1.5?.599:.164,.073,.221,.078,.03);
      for(const y of [.327,.743,1.062]){
        box(a,'#d4d6bd',-.564,y,-.164,.884,.034,.12);
        box(a,'#7da8a2',-.564,y+.069,-.219,.873,.112,.025);
      }
      plant(g,.212,2.157,-.038,.568);
      const light=glow(g,0,1.327,.359,1.25,'#e3ffd676');
      updates.push(()=>{light.visible=a.rotation.y>.048;});
      add('fridge','冰箱',x,z+.55,1.17,x,z+1.959,'go:fridge',{hinge:a,
        refill(stock){for(const [id,can] of supply)can.visible=!!stock[id];}
      });
    }
    function kitchen(){
      const g=group(props,0,0,-2.702);
      solid(0,-2.702,4.732,1.075);
      shadow(props,0,-2.707,6.239,2.415);
      box(g,'#322e2c',0,.423,-.115,4.676,.846,.762);
      box(g,'#806757',0,.874,-.048,4.75,.089,.932);
      box(g,'#c7b49a',0,.928,-.046,4.765,.032,.972);
      box(g,'#653f31',0,1.025,-.496,4.767,.188,.047);
      const woodwork=group(g);
      for(let j=0;j<6;j++){
        const u=-1.942+j*.777;
        for(const i of [-1,1]){
          box(woodwork,'#634231',u+i*.372,.456,.332,.046,.821,.068);
          box(woodwork,'#634231',u,.462+i*.38,.332,.695,.066,.077);
          box(woodwork,'#a27452',u+i*.311,.452,.355,.034,.651,.028);
        }
        box(woodwork,'#7a543e',u,.463,.298,.704,.774,.061);
        box(woodwork,'#573726',u,.68,.362,.202,.053,.026);
        rod(woodwork,brass,[u-.089,.676,.389],[u+.089,.676,.389],.012);
        for(const v of [-.081,.081])rod(woodwork,brass,[u+v,.676,.35],[u+v,.676,.391],.013);
      }
      finish(woodwork,k.studio.surface('wood',false));
      // Double enamel hob, copper pot and lifting lid.
      const hob=group(g,1.413,.955,-.018);
      round(hob,'#293337',0,.016,0,1.392,.051,.682,.018);
      for(const u of [-.321,.321]){
        hoop(hob,'#111c23',u,.069,0,.208,.018,PI/2);
        cyl(hob,'#2a3032',u,.062,0,.127,.143,.043);
        for(let j=0;j<4;j++){
          const v=group(hob,u,0,0);
          v.rotation.y=j*PI/2;box(v,'#161e29',.161,.081,0,.185,.039,.027);
        }
      }
      const pot=group(hob,-.321,.088,0);
      cyl(pot,'#8c4233',0,.138,0,.234,.195,.252,0,0,0,36);
      hoop(pot,'#d69762',0,.26,0,.231,.008,PI/2);
      cyl(pot,'#471f18',0,.264,0,.219,.213,.008,0,0,0,32);
      for(const j of [-1,1]){
        box(pot,brass,.245*j,.193,0,.068,.058,.078);
        hoop(pot,'#261f1c',.295*j,.195,0,.054,.014,PI/2);
      }
      const lid=group(pot,0,.268,0);
      oval(lid,'#ad583e',0,0,0,.239,.053,.239);
      hoop(lid,'#c7986e',0,0,0,.235,.008,PI/2);
      cyl(lid,'#2b2222',0,.071,0,.043,.022,.053);
      cyl(lid,brass,0,.102,0,.033,.038,.009);
      const steam=Array.from({length:5},()=>glow(pot,0,.28,0,.204,'#cedde431'));
      let lift=0;
      updates.push((t,camera)=>{
        for(let i=0;i<steam.length;i++){
          const smoke=steam[i],p=(i*.2+t*.477)%1;
          smoke.visible=lift>.22;
          smoke.position.set(.089*Math.sin(2*t+2*i),.296+p*.395,.086*Math.cos(i*2));
          smoke.quaternion.copy(camera.quaternion);
          smoke.scale.set(.137+.21*p,.208+.211*p,.1);
        }
      });
      add('kettle','铜锅盖',1.092,-2.721,1.393,.99,-1.317,'toggle',{
        on:'锅盖掀开了，汤还热着',off:'盖好锅盖',
        toggle(p){lift=p;lid.position.set(.642*p,.268-.211*p+Math.sin(PI*p)*.314,0);lid.rotation.z=-.513*Math.sin(PI*p);}
      });
      for(const u of [-.274,.248]){
        cyl(hob,brass,u,.036,.293,.043,.046,.057);
        box(hob,ink,u,.071,.293,.01,.008,.036);
      }
      // A steel sink set into the counter and a curved faucet.
      round(g,'#728785',-1.386,.946,0,1.03,.024,.629,.012);
      round(g,'#2e4348',-1.386,.953,0,.976,.024,.573,.012);
      round(g,'#4e6564',-1.386,.96,0,.854,.019,.466,.009);
      cyl(g,'#21232b',-1.385,.974,0,.065,.069,.012);
      tap(g,-1.368,.966,-.293,.271,.314);
      add('water','厨房水龙头',-1.371,-2.913,1.208,-1.428,-1.553,'toggle',g.userData.faucet);
      round(g,'#795036',-.312,.969,.073,.632,.044,.417,.021,0,.14);
      piece(g,'pot',-.337,.996,.012,.224,1.432);
      tea(g,.012,.947,.214,1.043);
      for(let j=0;j<4;j++)can(g,.037-.158*j,.945,-.293,j%2?'#485342':'#8c4e3a',['盐','糖','茶','米'][j],.134+.023*(j%3),.061);
      piece(props,'shelf',-3.707,1.831,-3.224,PI,.893);
      refrigerator(4.223,1.001);
    }
    function tap(g,x,y,z,height,span,fall=0){
      const faucet=group(g,x,y,z),c='#aea484';
      const points=[[0,0,0],[0,height*.83,0]];
      for(let i=0;i<=11;i++){
        const a=PI*(1-i/11);
        points.push([0,height*.88+Math.sin(a)*.41*height,span*(.5+.5*Math.cos(a))]);
      }
      for(let i=1;i<points.length;i++)rod(faucet,c,points[i-1],points[i],.016,.016,12);
      cyl(faucet,c,0,.031,0,.031,.043,.067);
      cyl(faucet,'#756951',0,height*.844,span,.026,.023,.05);
      const handle=group(faucet,.058,.093,0);
      cyl(handle,c,0,0,0,.033,.021,.086);
      rod(handle,c,[0,.041,0],[.132,.045,.041],.009,.014);
      const stream=group(faucet,0,height*.79,span);
      cyl(stream,'#93c7bf',0,-height*.395-fall/2,0,.006,.009,height*.79+fall);
      for(let i=0;i<13;i++){
        const angle=2.399*i;
        oval(stream,'#accdc5',.038*Math.sin(angle),-height*.788+random()*.019-fall,.036*Math.cos(angle),.004,.003,.004);
      }
      let flow=0;
      updates.push(t=>{stream.rotation.y=t*7;stream.scale.x=stream.scale.z=flow*(1.15+.17*Math.sin(43*t));});
      g.userData.faucet={on:'打开水龙头',off:'水龙头已关好',
        toggle(p){flow=p;handle.rotation.y=p*1.423;stream.visible=p>.03;}
      };
    }
    function officeProps(){
      outside(-3.73,1.88,-D+.087,2.344,1.59);
      const windowDesk=piece(props,'sideboard',-3.7,0,-2.917,PI);
      windowDesk.scale.set(1.07,1.303,1.312);
      solid(-3.7,-2.917,2.095,.576);shadow(props,-3.7,-2.946,3.02,1.436);
      plant(props,-4.448,.701,-2.913,.844);
      piece(props,'books',-3.201,.7,-2.913,PI,1.28);
      tea(props,-3.681,.706,-2.841);
      clock(-.207,1.706,-3.261,1.08);
      add('clock','挂钟 · 值班记录',-.207,-3.19,1.91,-.193,-2.317,'go:log');
      add('window',data.signal?'窗边 · 动静':'窗边',-3.767,-2.848,1.844,-3.728,-1.871,'go:window',{pulse:data.signal});
      television(-1.446,-2.741);
      const gate=door(.935,-D+.145,'走廊');
      add('hall','走廊',.935,-D+.314,1.481,.935,-2.137,'go:rooms',{hinge:gate,door:true});
      rug(.94,-2.643,1.796,.908,red,gold);
      const shelf=group(props,2.457,0,-2.994);
      solid(2.457,-2.994,.886,.547);
      box(shelf,dark,0,.881,0,.934,1.729,.456);
      for(let i=0;i<4;i++){
        const h=.117+.398*i;
        box(shelf,wood,0,h,.062,.986,.074,.519);books(shelf,-.357,h+.04,.218,i%2===1?9:6);
      }
      lamp(shelf,0,1.766,.039);
      add('lamp','台灯开关',2.455,-2.89,2.16,2.425,-2.084,'lamp');
      piece(props,'shelf',-4.963,1.502,.264,-PI/2,1.115);
      piece(props,'vase',-4.466,.812,.13,1.34,1.063);
      piece(props,'shelf',-1.641,1.422,3.19);
      piece(props,'screen',2.937,0,2.449,-.88,1.017);
      solid(2.937,2.449,1.321,1.158);
      refrigerator(4.024,-2.587);
      const counter=furniture(-4.522,.345,.922,2.786,.764);
      box(counter,wood,0,.363,0,.791,.649,2.652);
      const radio=k.studio.add(counter,'radio',[4.29,.939,-1.94]);
      radio.position.set(.07,.811,-.77);radio.rotation.y=1.286;radio.scale.setScalar(1.735);
      shadow(counter,.066,-.77,.516,.818,.815);
      add('radio','收音机',-4.352,-.429,1.014,-3.627,-.428,'go:radio');
      const phone=group(counter,.06,.813,.847);phone.rotation.y=1.473;
      round(phone,red,0,.104,0,.557,.204,.393,.041);
      cyl(phone,ink,0,.206,.065,.116,.117,.025);
      hoop(phone,brass,0,.226,.065,.092,.011,PI/2);
      for(let j=0;j<10;j++)cyl(phone,paper,.072*Math.cos(j*.585),.229,.065+.072*Math.sin(j*.585),.012,.014,.008);
      const receiver=group(phone,0,.342,-.081);
      round(receiver,'#8e312b',0,0,0,.621,.11,.131,.04);
      for(const s of [-1,1]){
        oval(receiver,red,s*.247,-.045,.002,.109,.087,.118);
        cyl(receiver,'#722825',s*.247,-.093,.009,.099,.1,.019);
        box(phone,'#943a2f',s*.157,.253,-.082,.036,.102,.139);
      }
      add('phone','电话',-4.267,1.227,1.136,-3.512,1.244,'go:phone',{handle:receiver});
      const desk=furniture(-1.683,2.783,2.462,.899,.737);
      const book=group(desk,0,.808,0);book.rotation.y=-.239;
      round(book,plum,0,.017,0,.958,.07,.564,.029);
      for(const s of [-1,1]){
        box(book,paper,s*.216,.055,0,.42,.058,.514,0,0,s*.082);
        for(let i=0;i<5;i++)box(book,'#886c53',s*.221,.09,-.162+i*.078,.296,.009,.015,0,0,s*.082);
      }
      lamp(desk,-.871,.784,0,.883);
      piece(desk,'books',.87,.783,0,.17,1.26);tea(desk,-.571,.782,-.123);
      add('journal','值班本',-1.7,2.53,1.016,-1.7,1.53,'go:journal');
      bed(4.176,.811);
      add('bed',data.final?'结束查验':'入夜',3.847,.631,.751,2.55,.663,'sleep',{pulse:data.bed});
      plant(props,4.468,0,2.93,1.128);solid(4.468,2.93,.715,.702);
      rug(.088,.121,4.918,2.854,'#397575','#cca164');
    }
    function bed(x,z){
      const g=furniture(x,z,1.603,2.745,.372);
      round(g,dark,0,.658,-1.311,1.703,1.117,.139,.063);
      round(g,paper,0,.566,0,1.55,.32,2.668,.139);
      const bedding=group(g);
      round(bedding,'#fff2da',0,.813,-.894,1.154,.245,.568,.115);
      round(bedding,place===1?'#6a4040':'#2b5254',0,.666,.468,1.637,.318,1.851,.106);
      round(bedding,place===1?'#94665b':'#57736d',0,.738,-.243,1.671,.283,.329,.078);
      for(let j=0;j<2;j++)box(bedding,'#b89f74',0,.832,.834+.114*j,1.543,.018,.039);
      finish(bedding,k.studio.surface('jacquard',false));
      for(const s of [-1,1]){
        box(g,'#5e4238',s*.804,.673,-1.304,.104,1.266,.124);
        oval(g,brass,s*.804,1.314,-1.303,.055,.049,.055);
      }
      for(let i=-6;i<=6;i++)box(g,'#6c4841',i*.111,.948,-1.233,.06,.438,.02);
    }
    function sofa(x,z){
      const g=piece(props,'sofa',x,0,z);
      g.scale.set(1.31,1.1,1.17);
      solid(x,z,3.105,1.139);
      shadow(props,x,z,4.146,1.97);
    }
    function hallway(){
      // The hall is in metres, +x towards the far window and +z down the spur.
      // Only the five doors, table lamp and props need their own transforms.
      const st=k.studio;
      for(const tag of ['hall','radio','tea','lamp','plant','fern','drape'])st.add(scene,tag);
      blocks.push([0,.7,7.575,2.34],[10.275,.7,11.1,2.34],
        [.19,-2.15,1.26,-1.625],[1.14,.469,2.416,.7],[3.743,-2.14,4.967,-1.788],
        [5.445,.198,6.961,.73],[7.51,.8,7.843,1.28],[9.526,1.749,9.945,2.11]);
      const onDoor=(num,x,z,s,room,extra=false)=>{
        const orig=[null,null,1.83,5.45,7.51,3.5][num];
        const leaf=st.add(scene,'door'+num,[orig-.425,0,s===1?-2.175:.775]);
        leaf.position.set(x-.425,0,z);
        const caption=room<0?'值班室':w.FishRules.rooms[room];
        const count=room<0?0:data.occupied[room];
        if(extra){
          for(const a of [-1,1])box(props,dark,x+a*.446,1.064,z+s*.077,.076,2.137,.172);
          box(props,dark,x,2.112,z+s*.081,.934,.085,.179);
        }
        box(props,'#0d111a',x,1.048,z-s*.068,.899,2.113,.018);
        // The plates follow the hinges and only the room names live on them.
        box(leaf,'#261c17',.425,1.647,s*.069,.343,.128,.02);
        const plate=text(leaf,.425,1.647,s*.085,.321,.108,caption,'#3c3025','#dfc691',49,s===1?0:PI);
        plate.material.color.setScalar(night?.51:.86);
        if(count)for(let j=0;j<count;j++)oval(leaf,gold,.403+.029*j,1.543,s*.048,.009,.009,.008);
        if(entry||data.titleScene||(room===-1&&data.mode==='assign'))return;
        const roomId=room<0?'exit':'room-'+room;
        add(roomId,caption+(room<0?'':' '+count+'/3'),x,z+s*.092,1.454,x,z+s*1.09,
          room<0?'back':'go:room-'+room,{hinge:leaf,open:s,door:true,pulse:count>0});
      };
      onDoor(2,1.83,-2.175,1,0);
      onDoor(3,5.45,-2.175,1,1);
      onDoor(4,7.51,-2.175,1,2);
      onDoor(5,3.5,.775,-1,-1);
      onDoor(2,9.539,-2.034,1,3,true);
      onDoor(5,4.644,.634,-1,4,true);
      st.add(scene,'door1',[-.076,0,-.224]);
      box(props,'#0c1823',-.123,1.045,-.7,.017,2.089,.955);
      const front=text(props,-.007,1.822,-.7,.277,.112,'101','#3a3127','#bc9266',69,PI/2);
      front.material.color.setScalar(.57);
      if(entry){
        add('eye','查看猫眼',.018,-.7,1.55,.544,-.7,'look',{pulse:true,front:true});
        if(data.knock)add('knock',data.knock,.042,-1.333,1.063,.774,-1.123,'go:entry',{pulse:true});
        if(data.frog)add('frog','三声蛙叫',.067,-.445,.126,.746,-.428,'go:naiwa',{pulse:true});
      }
      if(hall&&!data.titleScene&&data.mode!=='assign'){
        add('radio','收音机',4.296,-1.89,1.07,4.289,-1.081,'go:radio');
        add('window','观察窗',10.79,-.7,1.52,10.039,-.7,'go:window');
        if(data.hallGuest){
          const g=data.hallGuest,a=w.TidePeople.build(k,g.id);
          a.root.position.set(8.25,0,1.424);a.root.rotation.y=PI;a.heading=PI;
          actors.push(a);scene.add(a.root);solid(8.25,1.424,.52,.54);
          add('visitor',w.FishContent.roles[g.id][1],8.25,1.375,a.eye,8.25,.359,'go:person-'+g.index,{actor:a});
        }
      }
      if(!data.titleScene&&data.mode!=='assign')add('lamp','台灯开关',5.73,.445,1.191,5.73,-.489,'lamp');
      const halo=glow(props,5.73,1.233,.266,1.38,'#ff843d8a');
      const emergency=glow(props,.082,2.3,-.7,.75,'#57e0af69');
      emergency.rotation.y=PI/2;
      box(props,'#2b373b',.037,2.305,-.7,.083,.111,.327);
      box(props,'#78c9a9',.087,2.305,-.7,.021,.062,.289);
      shadow(props,6.173,.321,2.025,1.137,.027);
      shadow(props,4.318,-1.859,1.74,.91,.021);
      shadow(props,.712,-1.711,1.554,.714,.021);
      updates.push((t,eye)=>{
        halo.visible=st.uniforms.uLamp.value>0;
        halo.scale.setScalar(1.096+.007*Math.sin(13*t));
        if(eye)halo.quaternion.copy(eye.quaternion);
      });
    }
    function bathtub(){
      const root=group(props,-.427,0,-2.316);
      solid(-.427,-2.316,3.209,1.335);
      shadow(root,0,0,4.273,2.244);
      // Sweep the ceramic lip into the inside wall. Water sits below the rim.
      const strips=[
        [.035,1.362,.449],[.064,1.413,.478],[.128,1.447,.514],
        [.62,1.572,.648],[.689,1.603,.674],[.719,1.6,.67],
        [.735,1.574,.644],[.736,1.426,.521],[.712,1.402,.492],
        [.611,1.379,.462],[.132,1.181,.32],[.096,.664,.229]
      ];
      const points=[],ix=[],seg=80;
      strips.forEach(([y,w,h],j)=>{
        for(let i=0;i<seg;i++){
          const t=2*PI*i/seg,a=Math.cos(t),b=Math.sin(t);
          points.push(w*Math.sign(a)*Math.pow(Math.abs(a),.49),y,h*Math.sign(b)*Math.pow(Math.abs(b),.58));
          if(!j)continue;
          const p=j*seg+i,q=j*seg+(i+1)%seg;
          ix.push(p-seg,p,q,q,q-seg,p-seg);
        }
      });
      const tub=new T.BufferGeometry();
      tub.setAttribute('position',new T.Float32BufferAttribute(points,3));tub.setIndex(ix);tub.computeVertexNormals();
      k.part(root,tub,'#e3dfcd',0,0,0);tub.dispose();
      const flow={value:0};
      const waterMat=own(new T.ShaderMaterial({
        uniforms:{clock:k.time,flow,torch:k.studio.uniforms.uTorch},
        vertexShader:`varying vec2 st;void main(){st=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader:`
          uniform float clock,flow,torch;
          varying vec2 st;
          void main(){
            vec2 p=(st-.5)*vec2(2.778,.952);
            float r=length(p-vec2(-1.161,.076));
            float ring=sin(85.*r-clock*12.)*flow*exp(-4.3*r);
            float ripple=sin(6.*p.x+clock+sin(p.y*17.-clock*.45))*.042+.013*sin(97.*p.y+p.x*31.+clock*1.7);
            float edge=pow(abs(p.x)/1.389,4.)+pow(abs(p.y)/.476,3.3);
            if(edge>1.)discard;
            float glint=pow(max(0.,.5+.48*cos(p.x*11.+p.y*.71+ripple+ring)),12.);
            vec3 col=vec3(.142,.321,.348)+vec3(.17,.26,.27)*(glint*.48+.41-st.y*.26+ripple+ring);
            col+=torch*vec3(.13,.139,.133);
            col*=1.-.52*smoothstep(.64,.993,edge);
            gl_FragColor=vec4(col,1.);
          }`}));
      const surface=new T.Mesh(own(new T.PlaneGeometry(2.778,.952)),waterMat);
      surface.position.y=.621;surface.rotation.x=-PI/2;root.add(surface);
      const fixture=group(root,0,.735,0);
      tap(fixture,-1.486,0,-.071,.295,.336,.118);
      fixture.children[0].rotation.y=PI/2;
      const faucet=fixture.userData.faucet;
      add('bath','浴缸水龙头',-1.844,-2.381,.966,-1.728,-1.06,'toggle',{
        on:faucet.on,off:faucet.off,toggle(p){flow.value=p;faucet.toggle(p);}
      });
      for(const s of [-1,1]){
        rod(fixture,brass,[s*.65,.03,.578],[s*.369,.03,.578],.015);
        for(const a of [.65,.369])rod(fixture,brass,[s*a,.031,.578],[s*a,-.01,.578],.013);
      }
      for(let j=0;j<3;j++)can(fixture,.615+.127*j,0,-.526,['#5b7365','#95653d','#a4786e'][j],['皂','浴','盐'][j],.128+.067*(j%2),.049);
    }
    function guestRoom(){
      if(place===4)outside(-.48,2.148,-D+.089,2.552,.934);
      else if(place===3)outside(.179,2.323,-D+.088,1.844,.693);
      else if(place===1)outside(-1.264,1.88,-D+.091,2.687,1.62);
      else outside(0,1.95,-D+.089,3.98,1.666);
      const desk=piece(props,'sideboard',-3.741,0,-2.933,PI);
      desk.scale.set(.98,1.423,1.456);
      solid(-3.741,-2.933,1.925,.634);shadow(props,-3.741,-2.91,2.788,1.286);
      lamp(props,-3.213,.771,-2.867);piece(props,'books',-4.336,.772,-2.868,PI);
      tea(props,-3.765,.77,-2.746,1.086);
      add('lamp','台灯开关',-3.21,-2.772,1.241,-3.198,-2.086,'lamp');
      piece(props,'shelf',-4.956,1.476,-.427,-PI/2,1.107);
      piece(props,'drawers',-4.766,0,-.236,-.23,1.187);
      solid(-4.766,-.236,.51,1.192);shadow(props,-4.766,-.236,1.1,1.73);
      piece(props,'vase',-4.776,1.277,-.292,1.211);
      clock(2.873,1.716,-3.244,1.155);
      add('clock','挂钟 · 值班记录',2.873,-3.17,1.914,2.883,-2.218,'go:log');
      plant(props,4.338,0,-2.747,1.713);solid(4.338,-2.747,.856,.809);
      if(place<2)rug(.03,.428,5.06,2.816,['#3a6971','#95493e','#707348','#6e5748','#327684'][place],gold);
      if(place===0){
        sofa(0,-2.157);
        piece(props,'table',3.644,0,.765,PI/2);
        solid(3.644,.765,.784,1.524);shadow(props,3.644,.765,1.589,2.417);
        tea(props,3.561,.591,.492,1.187);piece(props,'pot',3.593,.597,1.095,.78,1.312);
        piece(props,'screen',4.32,0,-.821,-.217);solid(4.32,-.821,.757,1.68);
      }
      if(place===1){
        bed(.317,-1.754);
        const cabinet=piece(props,'drawers',2.371,0,-2.953,-PI/2);
        cabinet.scale.set(.974,.899,1.198);
        plant(props,2.624,.971,-2.952,.776,true);solid(2.371,-2.953,1.087,.465);
        piece(props,'screen',-3.743,0,1.236,.536);solid(-3.743,1.236,1.02,1.616);
        const notes=group(props,.115,.845,-.919);
        notes.rotation.y=.164;
        round(notes,plum,0,.016,0,.344,.031,.231,.013);
        box(notes,paper,0,.035,0,.306,.016,.203);
        for(let j=0;j<4;j++)box(notes,'#786954',0,.044,-.068+j*.039,.229,.002,.006);
        add('pillow','床边 · 值班本',.117,-.838,.896,.174,.303,'go:journal');
      }
      if(place===2)kitchen();
      if(place===3){
        for(let j=0;j<7;j++)crate(props,-1.96+j%4,Math.floor(j/4)*.753,-2.585,.876);
        solid(-.397,-2.585,4,.887);
        const boxSet=group(props,3.929,0,.215);
        solid(3.929,.215,.897,.897);
        box(boxSet,'#291e1a',0,.21,0,.781,.418,.76);
        for(const s of [-1,1]){
          box(boxSet,'#674735',s*.376,.322,0,.054,.642,.749);
          box(boxSet,'#965b3e',0,.322,s*.347,.795,.64,.063);
          for(const j of [-1,1])box(boxSet,'#392a29',s*.39,.322,j*.298,.069,.647,.059);
        }
        const lid=group(boxSet,.387,.65,0);
        box(lid,wood,-.386,0,0,.814,.052,.766);
        for(const s of [-1,1])box(lid,'#664434',-.392,.041,.256*s,.836,.039,.084);
        box(lid,brass,-.812,-.034,0,.01,.104,.055);
        hoop(boxSet,brass,-.421,.579,0,.036,.006,0,PI/2);
        piece(boxSet,'books',.058,.419,.022,.7,.72);
        piece(boxSet,'books',-.112,.419,-.151,.3,.629);
        finish(boxSet,k.studio.surface('wood',false));
        shadow(props,3.929,.215,1.54,1.535);
        add('chest','木箱盖',3.818,.269,.731,2.874,.313,'toggle',{
          on:'箱里剩下一摞旧书',off:'木箱已合上',toggle(p){lid.rotation.z=-p*1.831;}
        });
      }
      if(place===4){
        bathtub();
        rug(-.367,-.991,2.087,.831,'#3c6260','#73978c');
        const rack=group(props,3.559,0,-3.137);
        for(const u of [-1,1])rod(rack,brass,[u*.476,1.53,-.144],[u*.476,1.53,.06],.017);
        rod(rack,brass,[-.518,1.53,.053],[.518,1.53,.053],.019);
        for(const u of [-1,1]){
          round(rack,u>0?'#bbcfcb':'#807262',u*.229,1.198,.061,.376,.715,.081,.029);
          box(rack,brass,u*.229,.914,.103,.371,.018,.003);
        }
        finish(rack,k.studio.surface('linen',false));
      }
      const spots=[[-1.894,-.41],place===1?[1.576,-1.117]:[.052,-.707],[2.117,-.328]];
      data.people.forEach(({id,index,art},i)=>{
        let [x,z]=spots[i];
        const sit=art&&art.sit;
        if(sit){x=0;z=-1.45;solid(x,z,.71,.27);}else solid(x,z,.609,.554);
        const a=w.TidePeople.build(k,id,art);
        scene.add(a.root);a.root.position.set(x,0,z);actors.push(a);
        add('guest-'+index,w.FishContent.roles[id][1],x,z,a.eye,x,z+1.169,'go:person-'+index,{actor:a,pulse:true});
      });
      const gate=door(0,D-.14,'走廊',PI);
      add('exit','走廊',0,D-.312,1.452,0,2.123,'back',{hinge:gate,door:true});
      if(data.arrange){
        text(props,-3.831,1.333,-3.196,.57,.262,'入住登记','#493626','#eed1a4',50);
        box(props,'#3e2c25',-3.831,1.333,-3.237,.622,.317,.041);
        add('assign','安排住客',-3.83,-3.083,1.33,-3.723,-1.763,'arrange');
      }
      if(!data.people.length&&place<3){plant(props,-4.316,0,.53,1.37);solid(-4.316,.53,.715,.716);}
    }
    function exterior(){
      outside(0,1.684,-D+.123,9.122,2.867);
      for(const x of [-3.33,3.33])lamp(props,x,0,-2.022,2.94);
      const a=w.TidePeople.build(k,data.visitor);
      a.root.position.set(0,0,0);scene.add(a.root);actors.push(a);
    }
    function interiors(){
      const wet=lens||place===4||place===2;
      const panel=group(shell),floor=group(shell);
      box(floor,'#baa393',0,floorY-.091,0,W*2+.22,.182,D*2+.22);
      finish(floor,k.studio.surface('parquet',false));
      const wainscot=['#455c57','#644c47','#50645d','#584b48','#486566'][place]||'#465451';
      const wallpaper=['#b3a383','#ab9582','#aaa49b','#a9a495','#90a49b'][place]||'#aaa28e';
      box(panel,'#a7a59e',0,3.119,0,W*2+.33,.145,D*2+.36);
      if(!lens){
        piece(props,'pendant',0,2.317,.165);
        const halo=glow(props,0,2.512,.17,1.31,'#ffcf9264');
        updates.push((t,eye)=>{halo.quaternion.copy(eye.quaternion);});
      }
      for(const s of [-1,0,1,2]){
        const g=group(shell,s===2?0:s*W,0,s===2?D:s?0:-D), width=Math.abs(s)===1?D*2:W*2+.28;
        g.rotation.y=-s*PI/2;
        const wall=group(g);
        box(wall,wallpaper,0,1.56,-.092,width,3.12,.18);
        finish(wall,k.studio.surface(wet?'plaster':'wall',false));
        const cap=place===4?1.71:place===2?1.35:.922;
        box(g,wainscot,0,cap/2,.007,width,cap,.035);
        const step=wet?.273:.638;
        for(let j=0;j<width/step;j++){
          const x=-width/2+j*step;
          if(!wet){
            box(g,'#273c3a',x,cap*.51,.046,.036,cap*.889,.042);
            box(g,'#56675f',x,cap*.51,.07,.019,cap*.889,.01);
            for(const h of [.219,cap-.124])box(g,'#52635c',x+step*.5,h,.033,step-.108,.018,.021);
          }else box(g,'#253e43',x,cap*.5,.025,.004,cap,.005);
        }
        if(wet)for(let j=.27;j<cap;j+=.27)box(g,'#253e43',0,j,.025,width,.004,.005);
        box(g,'#312426',0,.065,.048,width,.13,.082);
        box(g,'#593e34',0,.131,.056,width,.019,.088);
        box(g,'#4f372f',0,cap,.049,width,.077,.082);
        box(g,'#81543f',0,cap+.038,.049,width,.026,.112);
        box(g,'#baad98',0,2.996,.024,width,.112,.102);
        box(g,'#9e9283',0,2.958,.079,width,.045,.048);
        box(g,'#644334',0,2.925,.026,width,.029,.058);
      }
      finish(panel,k.studio.surface('plaster',false));
      if(office)officeProps();
      else if(lens)exterior();
      else guestRoom();
    }
    const corridor=hall||entry;
    if(corridor)hallway();else interiors();
    finish(shell);finish(props);
    scene.background=new T.Color(night?'#101622':'#314349');
    function update(t,camera,subject){
      for(const fn of updates)fn(t,camera);
      for(const l of lights){
        l.scale.setScalar(1.23+.025*Math.sin(3*t)+.009*Math.sin(18*t));
        l.quaternion.copy(camera.quaternion);
      }
      actors.forEach((a,i)=>{
        const pos=a.root.position,v=camera.position;
        const delta=Math.atan2(v.x-pos.x,v.z-pos.z)-(a.heading||0);
        const angle=Math.atan2(Math.sin(delta),Math.cos(delta));
        a.animate(t+i*.345,angle,subject===a||lens);
      });
    }
    const bounds=corridor?[0,-2.1,10.825,2.12]:[-W,-D,W,D];
    return {scene,actors,items,blocks,bounds,update};
  }
  w.FishApartment={build};
})(window);
