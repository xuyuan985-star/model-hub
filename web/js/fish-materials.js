/* Shared environment materials for the Tide apartment. The meshes carry
   a local AO bake. Window light, the torch and the entry lamp are live. */
(function(w){
  'use strict';
  const surfaces=['','view','light','spot','mirror','door','floor','metal'];
  function geometry(T,batch,source){
    const raw=atob(batch.data), bytes=new Uint8Array(raw.length);
    for(let i=0;i<bytes.length;i++)bytes[i]=raw.charCodeAt(i);
    const i16=new Int16Array(bytes.buffer),i8=new Int8Array(bytes.buffer);
    const n=batch.n,g=new T.BufferGeometry();
    const positions=new Float32Array(n*3),normals=new Float32Array(n*3),
      tint=new Float32Array(n*3),uvs=new Float32Array(n*2),surface=new Float32Array(n*2);
    for(let i=0;i<n;i++){
      const p=8*i,b=16*i;
      const m=source.materials[bytes[b+9]];
      for(let j=0;j<3;j++){
        positions[3*i+j]=i16[p+j]/2048;normals[3*i+j]=i8[b+6+j]/127;
        tint[3*i+j]=m.color[j];
      }
      uvs[2*i]=i16[p+5]/1024;uvs[2*i+1]=i16[p+6]/1024;
      surface[2*i]=bytes[b+14]/255;surface[2*i+1]=surfaces.indexOf(m.effect);
    }
    Object.entries({position:positions,normal:normals,color:tint,uv:uvs,surface}).forEach(([name,array])=>{
      g.setAttribute(name,new T.BufferAttribute(array,array.length/n));
    });
    g.setIndex(new T.BufferAttribute(new Uint16Array(bytes.buffer,n*16),1));
    return g;
  }
  async function preload(){
    const maps=Object.assign({},w.TideHall.textures,w.TideRoom.textures);
    if(w.TideHall.images)return;
    const images={};
    await Promise.all(Object.keys(maps).map(key=>new Promise((resolve,reject)=>{
      const im=images[key]=new Image();
      im.onload=resolve;im.onerror=reject;im.src=maps[key];
    })));
    w.TideHall.images=images;
  }
  function library(T){
    const maps={},meshes={};
    for(const [key,im] of Object.entries(w.TideHall.images)){
      const tex=maps[key]=new T.Texture(im);
      tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.needsUpdate=true;
    }
    function part(name){
      if(!meshes[name]){
        const source=w.TideRoom.bounds[name]?w.TideRoom:w.TideHall;
        meshes[name]=source.mesh.filter(m=>m.part===name).map(m=>({geo:geometry(T,m,source),key:m.map}));
      }
      return meshes[name];
    }
    function close(){
      for(const m of Object.values(maps))m.dispose();
      for(const list of Object.values(meshes))for(const m of list)m.geo.dispose();
    }
    return {close,part,maps};
  }
  const vertex=`
    varying vec3 vP,vN,vTint,vEye;
    varying vec2 vUV,vSurface;
    #ifdef BAKED
      attribute vec2 surface;
    #endif
    void main(){
      vec4 world=modelMatrix*vec4(position,1.);
      vec4 eye=viewMatrix*world;
      vP=world.xyz;
      vN=normalize(mat3(modelMatrix)*normal);
      vTint=color;
      vEye=eye.xyz;
      #ifdef BAKED
        vSurface=surface;
        vUV=uv;
      #else
        vSurface=vec2(1.,0.);
        vec3 n=abs(vN);
        vUV=n.y>.66?vP.xz:n.x>.66?vP.zy:vP.xy;
      #endif
      gl_Position=projectionMatrix*eye;
    }`;
  const fragment=`
    varying vec3 vP,vN,vTint,vEye;
    varying vec2 vUV,vSurface;
    uniform float uNight,uTime,uHall,uTorch,uLamp,uRoom;
    uniform sampler2D uMap;
    float point(vec3 delta,vec3 n,float size){
      float d=dot(delta,delta);
      return (.19+.81*max(0.,dot(n,delta)*inversesqrt(d+.012)))/(size+d);
    }
    float noise21(vec2 p){
      vec3 v=fract(p.xyx*vec3(.1031,.1021,.0973));
      v+=dot(v,v.yzx+33.33);return fract((v.x+v.y)*v.z);
    }
    float sq(float n){return n*n;}
    void main(){
      vec3 n=normalize(vN);
      if(!gl_FrontFacing)n=-n;
      vec3 base=vTint;
      vec3 view=normalize(cameraPosition-vP);
      vec2 plane=vEye.xy/max(.012,-vEye.z);
      float dist=length(vEye);
      float fx=floor(vSurface.y+.5);
      float floorPlank=1.-step(.5,abs(fx-6.));
      vec2 uv=vUV;
      #ifdef WOOD
        uv=(abs(n.y)>.6?vec2(vP.z,vP.x*.47):abs(n.x)>.6?vec2(vP.z,vP.y*.48):vec2(vP.x,vP.y*.48))*.83;
        if(floorPlank>.5)uv.y+=fract(floor(vP.z*6.25)*.612);
      #endif
      #ifdef WALL
        uv=vec2(abs(n.x)>.6?vP.z:vP.x,vP.y)*.78;
      #endif
      #ifdef PARQUET
        uv*=.32;
      #endif
      #ifdef TEXTURED
        vec3 tex=texture2D(uMap,uv).rgb;
        #if defined(LEAF) || defined(FERN)
          base=mix(base*.38,tex*tex,.84);
        #elif defined(CABINET) || defined(FOLD) || defined(SPINES) || defined(DIAL)
          base=tex*tex*1.03;
        #elif defined(PARQUET)
          base=tex*tex*vec3(.79,.68,.58);
        #elif defined(BOUCLE)
          base=vec3(.184,.266,.247)*(.53+tex*.76);
        #elif defined(RUNNER)
          base=tex*tex*vec3(.99,.89,.84);
        #elif defined(PLASTER)
          base*=.56+tex*.52;
        #elif defined(WALL)
          base=mix(vec3(.39,.46,.44),base,.23)*(.38+tex*.84);
        #elif defined(WOOD)
          base*=.24+tex*1.26;
        #elif defined(FITTINGS)
          base*=mix(vec3(1.),.44+tex*1.12,smoothstep(.02,.19,base.r-base.b));
        #else
          base*=.37+tex*.84;
        #endif
      #endif
      float sun=1.-uNight;
      float rim=sq(1.-abs(dot(n,view)));
      float up=max(0.,n.y);
      float ambient=clamp(.6+.23*n.y+.13*n.z,.2,.9);
      vec3 fill=mix(vec3(.072,.111,.164),vec3(.47,.55,.6),sun)*ambient;
      vec3 warm=vec3(1.,.427,.173),cold=vec3(.32,.61,.84);
      float silver=0.;
      if(uHall>.5){
        vec3 a=vec3(5.73,1.222,.47)-vP;
        vec3 b=vec3(10.77,1.62,-.7)-vP;
        vec3 c=vec3(8.92,1.65,2.08)-vP;
        float cone=abs(a.y)*inversesqrt(dot(a,a)+.001);
        float shade=.36+.64*smoothstep(.37,.59,cone);
        float cutoff=1.-smoothstep(7.54,7.78,vP.x)*smoothstep(.64,.88,vP.z);
        fill+=warm*point(a,n,.145)*shade*cutoff*(.82+sun*.13)*uLamp;
        fill+=cold*(point(b,n,.81)*1.2+point(c,n,.76)*1.56)*(1.+sun*1.8);
        vec3 bulbs=vec3(mod(vP.x-.006,2.145)-1.067,vP.y-2.535,vP.z+.7);
        float practical=point(-bulbs,n,.46)*(.41+.18*sin(vP.x));
        fill+=mix(vec3(.19,.29,.36),vec3(1.,.87,.62),sun)*practical*(.59+sun);
        fill+=vec3(.19,.34,.32)*point(vec3(.16,2.34,-.68)-vP,n,.27);
        // Two interruptions in the strip of light under the bedroom door.
        float gap=1.-smoothstep(.386,.45,abs(vP.x-5.45));
        gap*=.12+.88*smoothstep(.042,.099,abs(abs(vP.x-5.45)-.136));
        float spill=gap*exp(-abs(vP.z+2.107)*4.9-abs(vP.y)*41.);
        fill+=vec3(1.,.46,.2)*spill*5.;
        silver=pow(max(0.,dot(reflect(-view,n),normalize(a))),24.)*uLamp;
        base*=.7+.3*smoothstep(.023,.35,vP.y+up*.3);
        if(floorPlank>.5){
          float edge=min(abs(vP.z+2.1),abs(vP.z-.7));
          base*=mix(.6,1.,smoothstep(.01,.28,edge));
          silver+=.09*sq(max(0.,dot(reflect(-view,n),normalize(b))));
          if(up<.51){base*=.09;silver=0.;}
        }
        if(fx==2.){fill+=vec3(2.4,.95,.26)*uLamp;}
        if(fx==3.)fill+=vec3(.52,.74,.83)*.74+sun*1.3;
        if(fx==4.){
          float stripe=fract((vP.x+vP.y*.46)*3.);
          fill+=vec3(.2,.28,.38)*(.35+.7*step(.32,stripe)*step(stripe,.5)+.44*rim);
        }
        if(fx==1.){
          vec2 win=vec2(abs(n.x)>.5?vP.z:vP.x,vP.y);
          float skyline=noise21(vec2(floor(win.x*16.),1.));
          float mist=smoothstep(.5,1.9,win.y);
          base=mix(vec3(.066,.12,.18),vec3(.34,.55,.69),mist);
          base*=.51+.49*smoothstep(.98+skyline*.39,1.18+skyline*.39,win.y);
          float drop=fract(win.y*2.6+uTime*(1.25+skyline)+noise21(vec2(floor(win.x*118.),0.)));
          base+=vec3(.22,.35,.38)*step(.926,fract(win.x*118.))*step(.91,drop);
          fill+=vec3(.53,.76,.96)*(1.+sun*.8);
        }
      }else{
        bool duty=uRoom<-.5 && uRoom>-1.5;
        bool rain=uRoom<-1.5;
        bool tiles=uRoom==4.||uRoom==2.;
        vec3 key=vec3(duty?-3.62:0.,1.82,-3.13)-vP;
        vec3 tv=vec3(-1.41,1.17,-2.08)-vP;
        vec3 a=(duty?vec3(2.393,2.145,-2.956):vec3(-3.22,1.27,-2.75))-vP;
        vec3 b=vec3(-2.552,1.246,2.725)-vP;
        vec3 c=vec3(0.,2.61,.164)-vP;
        float ao=mix(.36,1.,smoothstep(.02,.41,vP.y+up*.45));
        float side=min(5.2-abs(vP.x)+abs(n.x),3.36-abs(vP.z)+abs(n.z));
        ao*=mix(.56,1.,smoothstep(.042,.43,side));
        fill*=rain?.47:.49;
        if(!rain){
          float lampShade=.24+.76*smoothstep(.22,.6,abs(a.y)*inversesqrt(dot(a,a)+.001));
          fill+=warm*point(a,n,.124)*1.16*lampShade*uLamp;
          fill+=mix(vec3(.96,.6,.33),cold,tiles?.78:.09)*point(c,n,.88)*1.18;
          fill+=cold*point(key,n,1.32)*(duty?2.39:3.63);
          if(duty){
            fill+=vec3(.16,.68,.77)*point(tv,n,.317)*(.656+.04*sin(uTime*18.));
            fill+=warm*point(b,n,.116)*.718*uLamp;
          }
          if(fx==2.)fill+=vec3(2.98,1.101,.247)*(vP.y>2.292&&abs(vP.x)<.39?.76:uLamp);
          if(fx==7.)silver+=.369*pow(max(0.,dot(reflect(-view,n),normalize(a))),14.);
          if(vP.y<.037 && up>.6){
            // Rainy window reflection on the polished floor.
            float s=vP.x-(duty?-3.62:0.)+(vP.z+3.17)*.49;
            float strip=(1.-smoothstep(.98,1.37,abs(s)))*(.23+.77*smoothstep(.024,.11,abs(fract(s*1.73)-.5)));
            fill+=vec3(.26,.38,.42)*strip*exp(-abs(vP.z+3.17)*.43);
            if(tiles){
              vec2 tile=fract(vP.xz*2.69);
              float grout=min(min(tile.x,tile.y),1.-max(tile.x,tile.y));
              float value=noise21(floor(vP.xz*2.69));
              base=vec3(.249,.335,.345)*(.8+value*.26)*(.37+.63*smoothstep(.001,.018,grout));
              silver+=.39*sq(max(0.,dot(reflect(-view,n),normalize(key))));
            }
          }
        }else{
          fill+=vec3(.24,.426,.58)*point(vec3(.037,2.3,-.46)-vP,n,.51)*.92;
          fill+=vec3(.34,.54,.58)*point(key,n,1.13)*.74;
          if(fx==2.)fill+=vec3(.43,.212,.078);
        }
        base*=ao;
      }
      float axial=length(plane+vec2(.009,.016));
      float beam=(.24+.76*(1.-smoothstep(.048,.55,axial)))*(1.-smoothstep(.29,.915,axial));
      fill+=vec3(1.,.9,.72)*uTorch*beam*(.23+.77*max(0.,dot(view,n)))*2.6/(.79+dist*dist*.087);
      float occlusion=vSurface.x*vSurface.x*.75+.25;
      vec3 col=base*fill*occlusion;
      col+=vec3(.13,.23,.27)*rim*max(0.,n.y+.2)*.27;
      col+=silver*(fx==7.?vec3(.79,.53,.28):vec3(.034,.023,.018));
      col=mix(col,vec3(.038,.065,.093),smoothstep(2.,15.,dist)*(.35+.24*uNight));
      col*=1.-smoothstep(.14,1.49,axial)*.235;
      col=pow(max(col,vec3(0.)),vec3(.48));
      gl_FragColor=vec4(col,1.);
    }`;
  function studio(k,assets,night,isHall){
    const {T,own,time}=k, cache=new Map();
    const uniforms={
      uTime:time,uNight:{value:night?1:0},uRoom:{value:-1},uLamp:{value:1},
      uTorch:{value:0},uHall:{value:isHall?1:0}
    };
    function surface(key,baked=true){
      const id=key+String(baked);
      if(!cache.has(id)){
        const defs={};
        if(baked)defs.BAKED=1;
        if(key){defs[key.toUpperCase()]=1;defs.TEXTURED=1;}
        const mat=own(new T.ShaderMaterial({defines:defs,vertexColors:true,
          uniforms:Object.assign({},uniforms,{uMap:{value:assets.maps[key==='fittings'?'wood':key]||null}}),
          vertexShader:vertex,fragmentShader:fragment,side:T.DoubleSide}));
        cache.set(id,mat);
      }
      return cache.get(id);
    }
    function add(parent,name,pivot){
      const g=k.group(parent);
      if(pivot)g.position.set(...pivot);
      for(const b of assets.part(name)){
        const mesh=new T.Mesh(b.geo,surface(b.key));
        mesh.position.copy(g.position).negate();
        g.add(mesh);
      }
      return g;
    }
    return {surface,uniforms,add};
  }
  w.TideMaterials={library,studio,preload};
})(window);
