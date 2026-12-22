/* Input, paths, camera and the 3D stage. The apartment has no access to the save.
   Selecting a model can only produce the same intent as using it at arm's reach. */
(function(w,d){
  'use strict';
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
  const dist=(x,z,u,v)=>Math.hypot(x-u,z-v);
  function navigation({bounds,blocks}){
    const r=.28, left=bounds[0]+r,right=bounds[2]-r,top=bounds[1]+r,bottom=bounds[3]-r;
    function free(x,z){
      return x>=left&&x<=right&&z>=top&&z<=bottom&&blocks.every(([a,b,c,e])=>
        x<=a-r||x>=c+r||z<=b-r||z>=e+r||dist(x,z,clamp(x,a,c),clamp(z,b,e))>=r);
    }
    function line(x,z,u,v){
      const n=Math.max(1,Math.ceil(dist(x,z,u,v)/.096));
      for(let i=1;i<=n;i++)if(!free(x+(u-x)*i/n,z+(v-z)*i/n))return false;
      return true;
    }
    function route(x,z,tx,tz){
      tx=clamp(tx,left,right);tz=clamp(tz,top,bottom);
      if(line(x,z,tx,tz))return [[tx,tz]];
      // Flood a fine lattice, then collapse straight segments. A tap inside a
      // solid uses the closest reachable point, never a teleport through it.
      const h=.16, cols=Math.ceil((right-left)/h)+1, rows=Math.ceil((bottom-top)/h)+1;
      const seen=new Int32Array(cols*rows).fill(-2);
      const pair=i=>[left+(i%cols)*h,top+Math.floor(i/cols)*h];
      const q=[];
      let best=-1, err=Infinity;
      for(let i=0;i<seen.length;i++){
        const [a,b]=pair(i);
        if(dist(a,b,x,z)<.32&&line(x,z,a,b)){q.push(i);seen[i]=-1;}
      }
      for(let p=0;p<q.length;p++){
        const at=q[p],[u,v]=pair(at),e=dist(u,v,tx,tz);
        if(e<err){best=at;err=e;if(e<h*.72)break;}
        for(const j of [at+1,at-1,at+cols,at-cols]){
          if(seen[j]!==-2)continue;
          const [a,b]=pair(j);
          if(Math.abs(a-u)>.2||!free(a,b))continue;
          seen[j]=at;q.push(j);
        }
      }
      if(best<0)return [];
      const path=[];
      if(line(...pair(best),tx,tz))path.push([tx,tz]);
      for(let i=best;i!==-1;i=seen[i])path.push(pair(i));
      const short=[];
      while(path.length){
        let i=path.findIndex(([a,b])=>line(x,z,a,b));
        if(i<0)return [];
        [x,z]=path[i];short.push(path[i]);path.length=i;
      }
      return short;
    }
    return {free,route};
  }
  const icons={
    back:'M14 5 7 12l7 7M7 12h13',
    sound:'M3 9h4l5-4v14l-5-4H3z M16 8q4 4 0 8M19 5q7 7 0 14',
    mute:'M3 9h4l5-4v14l-5-4H3z M16 9l6 6m0-6-6 6',
    log:'M5 3h14v18H5zM9 3v18M12 8h4m-4 4h4',
    path:'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zm6-3v15m6-12v15',
    hand:'M7 13V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7a6.5 6.5 0 0 1-6.5 6.5Q9 22 7 19l-4-6q-1-2 1.5-2z',
    door:'M4 21h16M6 21V3h12v18m-4-8h1',
    torch:'M4 3h16l-2 6-3 3v9H9v-9L6 9Z M6 8h12 M11 15h2',
    energy:'M13 2 5 14h6l-1 8 9-13h-7z',
    eye:'M1 12q11-16 22 0-11 16-22 0zm14.5 0a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
    cross:'M6 6l12 12M18 6 6 18'
  };
  const icon=key=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[key]+'"/></svg>';
  function make(parent,tag,cls,html){
    const e=d.createElement(tag);e.className=cls;
    if(html)e.innerHTML=html;
    parent.appendChild(e);return e;
  }
  function create(layer,act,sound,recover){
    const T=w.THREE, stage=make(layer,'div','tide-stage'), cv=make(stage,'canvas','tide-world');
    cv.setAttribute('aria-label','潮声公寓 · 第一人称视野，滑动转头，点按物件互动');
    let renderer;
    try{
      renderer=new T.WebGLRenderer({canvas:cv,alpha:false,antialias:true,powerPreference:'high-performance'});
    }catch(error){stage.remove();throw error;}
    const assets=w.TideMaterials.library(T);
    const camera=new T.PerspectiveCamera(58,1,.029,41), ray=new T.Raycaster();
    const controls=make(stage,'div','tide-controls'), ground=new T.Plane(new T.Vector3(0,1,0),0);
    const v=new T.Vector3(),pointer=new T.Vector2(),point=new T.Vector3();
    const quiet=w.matchMedia('(prefers-reduced-motion: reduce)');
    const switches=new Map();
    const pressed=new Set(),stick={x:0,z:0,id:null};
    const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
    let hands,active=true,key='',config,model,kit,pathing,raf,prev=0,t=0,walked=0;
    let target=null,route=[],action=null,near=null,held=null,compass=false;
    let stickEl,knob,use,objective,reticle,mark,mini,tip,torchKey;
    let px=0,pz=0,yaw=0,pitch=0,camShift=0,camLift=0,width=0,height=0,dpr=1;
    let lamp=true,torch=false,wave=0,pace=0,tutorial=true;
    const clickable=()=>active&&config&&(config.mode==='play'||config.mode==='assign')&&!d.hidden;
    const stop=()=>{
      route=[];target=null;pressed.clear();stick.id=null;stick.x=stick.z=0;held=null;
      if(knob)knob.style.transform='';
    };
    function spawn(from){
      const c=config;
      let x=0,z=0,a=0,b=-.105;
      if(c.place==='office'){
        if(from==='hall'){x=.935;z=-1.981;a=2.493;}
        else{x=-.707;z=.486;a=-.243;b=-.116;}
      }else if(c.place==='hall'){
        const prev=model.items.find(item=>item.key==='room-'+from);
        if(prev){x=prev.tx;z=prev.tz;a=prev.z<z?1.796:1.276;}
        else if(from==='office'&&c.mode==='play'){x=3.5;z=.169;a=-.955;}
        else{x=.37;z=-.77;a=1.603;}
      }else if(c.place==='entry'){
        x=from==='lens'||from==='hall'?.787:2.071;z=-.699;a=-Math.PI/2;b=-.056;
      }else if(typeof c.place==='number'){
        x=0;z=2.198;
        const guest=model.items.find(i=>i.actor);
        a=guest&&model.actors.length===1?Math.atan2(guest.x-x,z-guest.z):0;b=-.166;
      }
      px=x;pz=z;yaw=a;pitch=b;wave=pace=walked=0;
      if(!pathing.free(px,pz))for(let i=1;i<80&&!pathing.free(px,pz);i++)for(let n=0;n<20;n++){
        const u=x+i*.083*Math.sin(n*1.713),v=z+i*.083*Math.cos(n*1.713);
        if(pathing.free(u,v)){px=u;pz=v;break;}
      }
    }
    function suggestion(){
      return model.items.find(i=>!i.full&&i.key===config.guide)||model.items.find(i=>!i.full&&i.pulse);
    }
    function flash(text){
      if(!tip)return;
      tip.textContent=text;tip.hidden=false;tip.dataset.until=String(t+2.5);
    }
    function map(show){
      if(!mini)return;
      compass=show;mini.hidden=!show;
      if(show)stop();
      controls.querySelector('[data-map]').setAttribute('aria-expanded',String(show));
    }
    function light(){
      torch=!torch;stage.dataset.beam=torch?'on':'off';kit.studio.uniforms.uTorch.value=torch?1:0;
      torchKey.setAttribute('aria-pressed',String(torch));sound('select');
    }
    function request(item,x,z){
      if(!clickable()||action)return;
      if(compass)map(false);
      stop();
      if(item&&item.full){flash('这间已住满，请选其他房间');return;}
      if(item){
        x=item.tx;z=item.tz;
        if(dist(px,pz,x,z)<.248){begin(item);return;}
      }
      route=pathing.route(px,pz,x,z);
      if(!route.length)return;
      const [a,b]=route[route.length-1];
      if(item&&dist(a,b,x,z)>.49){route=[];flash('前面有遮挡，请换个角度');return;}
      target=item;feedback();
    }
    function interact(){
      if(!clickable()||action)return;
      if(route.length){stop();feedback();return;}
      const item=near||suggestion();
      if(item)request(item);else map(true);
    }
    function begin(item){
      if(!clickable()||!item||dist(px,pz,item.tx,item.tz)>.54)return;
      const a=Math.atan2(item.x-px,pz-item.z);
      const b=Math.atan2(item.y-1.62,Math.max(.32,dist(px,pz,item.x,item.z)));
      const align=quiet.matches?0:.147+Math.min(.424,Math.abs(wrap(a-yaw))*.19);
      action={item,start:t,align,a,b,last:false,progress:0};
      stage.dataset.using=item.key;
      stage.classList.add('tide-using');
    }
    function move(dt){
      if(action){
        const {item,start,align,a,b}=action;
        const ease=quiet.matches?1:Math.min(1,dt*13.5);
        yaw+=wrap(a-yaw)*ease;pitch+=(b-pitch)*ease;
        if(t-start<align)return 0;
        if(!action.last){sound(item.hinge?'doorHinge':item.handle?'phone':'select');action.last=true;}
        const duration=item.hinge?.644:(item.handle||item.toggle)?.577:item.actor?.178:.457;
        const u=quiet.matches?1:clamp((t-start-align)/duration,0,1);
        action.progress=u;
        const p=u*u*(3-2*u);
        if(item.hinge&&config.mode!=='assign')item.hinge.rotation.y=(item.open||1)*p*(item.key==='fridge'?1.74:1.31);
        if(item.handle){
          item.handle.position.y=.342+.254*p;item.handle.rotation.z=-.21*p;
        }
        if(item.toggle)item.toggle(switches.get(item.key)?1-p:p,t);
        if(item.front)camera.fov=58-21*p;
        if(u===1){
          action=null;stage.classList.remove('tide-using');delete stage.dataset.using;
          if(item.toggle){
            const next=!switches.get(item.key);
            switches.set(item.key,next);
            stage.dataset[item.key]=next?'on':'off';
            flash(next?item.on:item.off);return 0;
          }
          if(item.action==='lamp'){
            lamp=!lamp;kit.studio.uniforms.uLamp.value=+lamp;
            flash(lamp?'台灯已打开':'台灯已关闭');return 0;
          }
          act(item.action);
          return true;
        }
        return 0;
      }
      const turn=Number(pressed.has('turnR'))-Number(pressed.has('turnL'));
      const look=Number(pressed.has('lookUp'))-Number(pressed.has('lookDown'));
      if(turn||look){
        yaw=wrap(yaw+turn*dt*2.25);pitch=clamp(pitch+look*dt*1.67,-1.166,1.071);
        route=[];target=null;
      }
      const sx=stick.x+Number(pressed.has('right'))-Number(pressed.has('left'));
      const sz=stick.z+Number(pressed.has('down'))-Number(pressed.has('up'));
      let power=Math.min(1,Math.hypot(sx,sz)),to=Infinity;
      let dx=sx*Math.cos(yaw)-sz*Math.sin(yaw),dz=sx*Math.sin(yaw)+sz*Math.cos(yaw);
      if(power>.055){route=[];target=null;}
      else if(route.length){
        dx=route[0][0]-px;dz=route[0][1]-pz;power=1;to=Math.hypot(dx,dz);
        if(to>.034){
          const f=quiet.matches?1:1-Math.exp(-dt*8.37);
          yaw+=wrap(Math.atan2(dx,-dz)-yaw)*f;
          pitch+=(-.119-pitch)*f;
        }
      }
      if(power<=.055)return 0;
      const len=Math.max(Math.hypot(dx,dz),.00001),step=Math.min(to,dt*power*(route.length?2.84:2.27));
      const x=px,z=pz,parts=Math.max(1,Math.ceil(step/.04));
      dx*=step/len/parts;dz*=step/len/parts;
      for(let i=0;i<parts;i++){
        if(pathing.free(px+dx,pz+dz)){px+=dx;pz+=dz;}
        else{
          if(pathing.free(px+dx,pz))px+=dx;
          if(pathing.free(px,pz+dz))pz+=dz;
        }
      }
      const distance=dist(px,pz,x,z);
      if(route.length&&to<=step+.002){
        route.shift();
        if(!route.length){const item=target;stop();if(item)begin(item);}
      }else if(route.length&&distance<.0001&&dt>.001)stop();
      walked+=distance;wave+=distance*4.71;
      if(walked>.67){walked%=.67;sound('hallStep',Math.round(t*4)%2);}
      return distance;
    }
    function ui(){
      controls.textContent='';compass=false;near=null;knob=null;mini=null;
      controls.hidden=!['play','assign'].includes(config.mode);
      if(controls.hidden)return;
      const c=config, assigning=c.mode==='assign';
      const header=make(controls,'div','tide-head');
      function button(parent,name,html,click,cls=''){
        const b=make(parent,'button',cls,html);b.type='button';b.setAttribute('aria-label',name);
        b.onclick=e=>{e.stopPropagation();click();};return b;
      }
      button(header,assigning?'取消':c.place==='hall'?'返回值班室':typeof c.place==='number'?'返回走廊':'返回菜单',icon('back'),()=>act(assigning?'cancel':'back'),'tide-icon');
      make(header,'div','tide-place','<b>'+c.title+'</b><small>'+c.dayText+'</small>');
      if(!assigning){
        const vitals=make(header,'div','tide-vitals');
        for(const [name,label,value,cap] of [['energy','精力',c.energy,c.capacity],['eye','清醒',c.sanity,4]]){
          const info=make(vitals,'span','',icon(name)+'<i>'+Array.from({length:cap},(_,i)=>'<u'+(i<value?' class="on"':'')+'></u>').join('')+'</i>');
          info.setAttribute('aria-label',label+' '+value+'/'+cap);
        }
        if(c.night)make(header,'span','tide-count','来访 '+c.count);
      }
      make(header,'i','tide-space');
      if(assigning){
        const ok=button(header,'确认入住','入住'+w.FishRules.rooms[c.room],()=>act('ok'),'tide-accept');
        ok.dataset.fishAction='ok';
      }else{
        button(header,'值班记录',icon('log'),()=>act('go:log'),'tide-icon');
        button(header,c.audible?'静音':'开启声音',icon(c.audible?'sound':'mute'),()=>act('sound'),'tide-icon');
      }
      torchKey=button(header,'手电',icon('torch'),light,'tide-icon');
      torchKey.dataset.torch='';torchKey.setAttribute('aria-pressed',String(torch));
      button(header,'查看房间路线',icon('path'),()=>map(true),'tide-icon').dataset.map='';
      reticle=make(controls,'i','tide-dot');
      mark=make(controls,'div','tide-focus');
      stickEl=make(controls,'div','tide-stick','<i></i><b></b>');
      stickEl.setAttribute('role','application');stickEl.setAttribute('aria-label','移动摇杆');
      knob=stickEl.querySelector('b');
      use=button(controls,'互动',icon('hand')+'<span>互动</span>',interact,'tide-use');
      objective=button(controls,'当前目标','<i></i><span></span>',()=>{
        if(route.length){stop();return;}
        const obj=suggestion();if(obj)request(obj);else map(true);
      },'tide-objective');
      tip=make(controls,'div','tide-tip');tip.hidden=true;
      mini=make(controls,'div','tide-plan');mini.hidden=true;
      const card=make(mini,'section','');
      button(card,'收起路线',icon('cross'),()=>map(false),'tide-x');
      make(card,'h3','',c.title+' · 路线');
      const plan=make(card,'div','tide-map');
      model.items.forEach(item=>{
        const p=button(plan,item.label,'<i></i><span></span>',()=>request(item),'tide-map-to');
        p.querySelector('span').textContent=item.label;
        p.classList.toggle('chosen',item.key===c.guide);
        p.disabled=!!item.full;p.dataset.goto=item.key;
      });
      make(card,'p','','点选目的地自动靠近，拖动摇杆可中途停止');
      mini.onclick=e=>{if(e.target===mini)map(false);};
      const axis=e=>{
        const b=stickEl.getBoundingClientRect(),x=(e.clientX-b.x-b.width/2)/(.34*b.width),z=(e.clientY-b.y-b.height/2)/(.34*b.height);
        const n=Math.max(1,Math.hypot(x,z));
        stick.x=x/n;stick.z=z/n;
        knob.style.transform='translate('+stick.x*.34*b.width+'px,'+stick.z*.34*b.height+'px)';
      };
      stickEl.onpointerdown=e=>{
        if(stick.id!==null||action)return;
        target=null;route=[];stick.id=e.pointerId;stickEl.setPointerCapture(e.pointerId);axis(e);
      };
      stickEl.onpointermove=e=>{if(e.pointerId===stick.id)axis(e);};
      stickEl.onpointerup=stickEl.onpointercancel=stickEl.onlostpointercapture=e=>{
        if(e.pointerId===stick.id){stick.id=null;stick.x=stick.z=0;knob.style.transform='';}
      };
      if(tutorial&&c.place==='office'){
        flash('左手走动  ·  滑动画面转头  ·  点物件互动');
        tutorial=false;
      }
    }
    function bounds(item){
      const x=item.x,y=item.y,z=item.z;
      let a=.29,b=.29,h=.26;
      if(item.actor){a=.315;b=.284;h=.225;}
      else if(item.door){a=.452;b=.124;h=.59;}
      else if(item.front){a=.08;b=.342;h=.34;}
      else if(item.key==='tv'){a=.876;b=.291;h=.529;}
      else if(item.key==='bed'){a=.875;b=1.41;h=.456;}
      else if(item.key==='fridge'){a=.629;b=.265;h=.969;}
      else if(item.key==='window'){a=config.place==='hall'?.086:1.14;b=.421;h=.551;}
      else if(item.key==='radio'||item.key==='journal'||item.key==='assign'){a=.416;b=.377;h=.286;}
      const lo=(item.door||item.actor)?.056:y-h,hi=item.door?2.093:y+h;
      return new T.Box3(new T.Vector3(x-a,lo,z-b),new T.Vector3(x+a,hi,z+b));
    }
    function pick(x,y,widen){
      ray.setFromCamera(pointer.set(x,y),camera);
      let best=null,nearest=Infinity;
      for(const item of model.items){
        if(item.full||!ray.ray.intersectBox(item.zone,point))continue;
        const len=camera.position.distanceTo(point);
        if(len>=nearest||len>8.8)continue;
        // A focus volume behind the L-shaped corner cannot be used through a wall.
        if((config.place==='entry'||config.place==='hall')&&point.z>.746&&pz<.7){
          const cross=px+(point.x-px)*(.7-pz)/(point.z-pz);
          if(cross<7.576||cross>10.274)continue;
        }
        nearest=len;best=item;
      }
      if(!best&&widen){
        let error=.213;
        for(const item of model.items){
          if(item.full||dist(px,pz,item.tx,item.tz)>1.19)continue;
          v.set(item.x,item.y,item.z).project(camera);
          const r=Math.hypot(v.x*camera.aspect,v.y);
          if(r<error&&v.z<1&&v.z>=0){best=item;error=r;}
        }
      }
      return best;
    }
    function feedback(){
      if(!use||!clickable())return;
      const selected=!action&&!route.length&&pick(0,0,true);
      near=selected||null;
      let label=route.length?'停止':near?'互动':suggestion()?'前往':'路线';
      if(use.dataset.label!==label){
        use.dataset.label=label;use.setAttribute('aria-label',label);
        use.querySelector('span').textContent=label;
      }
      const msg=route.length?'正在前往'+(target?target.label:'目标位置')+' · 停止':config.task;
      if(objective.lastChild.textContent!==msg)objective.lastChild.textContent=msg;
      use.classList.toggle('ready',!!near);reticle.classList.toggle('active',!!near);
      mark.hidden=!near;
      if(near&&mark.dataset.object!==near.key){
        mark.dataset.object=near.key;mark.textContent=near.label;
      }
      if(!near)delete mark.dataset.object;
      stage.dataset.x=px.toFixed(2);stage.dataset.z=pz.toFixed(2);
      stage.dataset.yaw=yaw.toFixed(3);stage.dataset.pitch=pitch.toFixed(3);
      if(tip&&!tip.hidden&&+tip.dataset.until<t)tip.hidden=true;
    }
    function resize(){
      const b=stage.getBoundingClientRect();
      if(!b.width||!b.height)return;
      width=b.width;height=b.height;
      dpr=Math.max(.68,Math.min(w.devicePixelRatio||1,1.65,Math.sqrt(1100000/(width*height))));
      renderer.setPixelRatio(dpr);renderer.setSize(width,height,false);
      camera.aspect=width/height;camera.updateProjectionMatrix();
    }
    function view(c,dt,distance){
      const portrait=camera.aspect<1.05;
      const comfort=quiet.matches?0:1;
      let fov=clamp(73-camera.aspect*8.59,50,77),subject=null;
      pace+=(Math.min(1,distance/Math.max(.001,2*dt))-pace)*Math.min(1,dt*12);
      const breath=comfort*.0037*Math.sin(1.734*t),step=comfort*pace;
      if(camera.view&&camera.view.enabled)camera.clearViewOffset();
      if(c.titleScene){
        // The opening is in the same apartment as play, at the authored eye height.
        const drift=comfort*.127*Math.sin(t*.233);
        camera.position.set(2.97+drift,1.62+breath,-.799);
        camera.lookAt(8.671,1.181,-.781+drift*.12);
        fov=portrait?71:53;
      }else if(c.place==='lens'){
        subject=model.actors[0];
        const level=subject.eye;
        camera.position.set(camShift*.22,1.55+breath,portrait?1.407:1.197);
        camera.lookAt(camShift,level-.269+camLift,.042);
        camera.setViewOffset(width,height,portrait?0:.17*width,portrait?.186*height:0,width,height);
        fov=portrait?72:58;
      }else if(c.focus==='fridge'||c.focus==='phone'){
        const item=model.items.find(i=>i.key===c.focus);
        if(item){
          const fridge=c.focus==='fridge';
          if(fridge){
            camera.position.set(item.x-.31,1.42+breath,item.z+1.596);
            camera.lookAt(item.x,1.014,item.z-.19);
          }else{
            camera.position.set(item.x+.79,1.439+breath,item.z+.168);
            camera.lookAt(item.x-.131,1.065,item.z-.038);
          }
          if(!portrait)camera.setViewOffset(width,height,width*.242,-height*.01,width,height);
          fov=fridge?63:57;
        }
      }else if(c.person!=null){
        const item=model.items.find(i=>i.key==='guest-'+c.person||i.key==='visitor');
        if(item){
          subject=item.actor;
          const facing=Math.cos(subject.heading||0);
          const distance=portrait?1.31:1.144;
          camera.position.set(item.x,1.616+breath,item.z+distance*facing);
          camera.lookAt(item.x+camShift*facing,item.y-.177+camLift,item.z);
          camera.setViewOffset(width,height,portrait?0:.26*width,portrait?.212*height:-.044*height,width,height);
          fov=portrait?71:56;
        }
      }else{
        const rise=Math.sin(wave*2)*.019*step,lean=Math.sin(wave)*.018*step;
        camera.position.set(px+Math.cos(yaw)*lean,1.62+breath+rise,pz+Math.sin(yaw)*lean);
        camera.rotation.set(pitch+step*.006*Math.sin(wave*2),-yaw,-lean*.41,'YXZ');
        if(action&&action.item.front&&t-action.start>=action.align)fov=camera.fov;
      }
      camera.fov=fov;camera.updateProjectionMatrix();camera.updateMatrixWorld();
      model.update(t,camera,subject);
      hands(camera,action,torch&&clickable(),step*Math.sin(wave),comfort*Math.sin(1.734*t));
    }
    function frame(now){
      raf=0;
      if(!active||d.hidden||!model||!stage.isConnected)return;
      if(!width)resize();
      const dt=prev?clamp((now-prev)/1000,0,.12):0;
      prev=now;t+=dt;kit.time.value=t;
      const c=config;
      const distance=clickable()&&!compass?move(dt):0;
      if(distance===true){wake();return;}
      view(c,dt,distance);
      renderer.render(model.scene,camera);
      if(model.actors.length){
        const visitors=model.actors.map(a=>a.pose).join(',');
        if(stage.dataset.visitors!==visitors)stage.dataset.visitors=visitors;
      }
      if(clickable())feedback();
      if(!stage.dataset.rendered)stage.dataset.rendered='true';
      if(c.mode!=='panel'||c.person!=null)wake();
    }
    function wake(){if(!raf&&active&&!d.hidden)raf=w.requestAnimationFrame(frame);}
    function show(c){
      const from=config&&!config.titleScene?config.place:null;
      const rebuild=key!==c.key;
      stop();config=c;action=null;delete stage.dataset.using;stage.classList.remove('tide-using');
      if(c.titleScene){lamp=true;torch=false;switches.clear();}camShift=camLift=0;
      if(rebuild){
        if(kit)kit.dispose();
        kit=w.FishModels.workshop(T,c.night,assets,c.place==='hall'||c.place==='entry');
        kit.refresh=wake;
        model=w.FishApartment.build(kit,c.place,c);
        delete stage.dataset.visitors;
        hands=w.TideHands.create(kit,model.scene);
        pathing=navigation(model);
        if(c.place!==from||c.titleScene||!pathing.free(px,pz))spawn(from);
        key=c.key;
      }
      if(c.place==='lens')model.actors[0].setPose(c.mood);
      for(const item of model.items){
        if(item.hinge)item.hinge.rotation.y=item.key==='fridge'&&c.focus==='fridge'?1.74:0;
        if(item.handle){
          item.handle.position.y=c.focus==='phone'?.596:.342;
          item.handle.rotation.z=c.focus==='phone'?-.21:0;
        }
        if(item.toggle){
          const active=!!switches.get(item.key);
          item.toggle(active?1:0,t);
          stage.dataset[item.key]=active?'on':'off';
        }
        if(item.refill)item.refill(c.stock);
        if(c.mode==='assign'&&item.key.startsWith('room-')){
          item.action='place:'+item.key.slice(-1);
          item.full=c.occupied[+item.key.slice(-1)]>=w.FishRules.seats;
        }
        if(!item.zone)item.zone=bounds(item);
      }
      stage.dataset.beam=torch?'on':'off';
      kit.studio.uniforms.uTorch.value=+(torch&&!c.titleScene&&c.place!=='lens');
      kit.studio.uniforms.uLamp.value=+(c.titleScene||lamp);
      stage.dataset.place=c.place;stage.dataset.mode=c.mode;stage.classList.toggle('night',!!c.night);
      ui();resize();prev=0;wake();
    }
    cv.onpointerdown=e=>{
      if(action||compass||held||(!clickable()&&config.mode!=='lens'&&config.person==null))return;
      held={id:e.pointerId,firstX:e.clientX,firstY:e.clientY,x:e.clientX,y:e.clientY,drag:false};
      cv.setPointerCapture(e.pointerId);
    };
    cv.onpointermove=e=>{
      if(!held||e.pointerId!==held.id)return;
      if(!held.drag&&dist(held.firstX,held.firstY,e.clientX,e.clientY)<5)return;
      held.drag=true;
      const dx=e.clientX-held.x,dy=e.clientY-held.y;
      held.x=e.clientX;held.y=e.clientY;
      if(config.mode==='lens'||config.person!=null){
        camShift=clamp(camShift-dx*1.63/width,-.496,.479);
        camLift=clamp(camLift+dy*1.235/height,-.821,.459);
      }else{
        route=[];target=null;
        yaw=wrap(yaw+dx*2.329/Math.max(225,height));
        pitch=clamp(pitch-dy*1.824/Math.max(225,height),-1.166,1.071);
      }
    };
    cv.onpointercancel=cv.onlostpointercapture=e=>{if(held&&e.pointerId===held.id)held=null;};
    cv.onpointerup=e=>{
      if(!held||e.pointerId!==held.id)return;
      const press=held;held=null;
      if(press.drag||!clickable()||action)return;
      const b=cv.getBoundingClientRect(),x=(e.clientX-b.left)/width*2-1,y=1-(e.clientY-b.top)/height*2;
      const hit=pick(x,y,false);
      if(hit)request(hit);
      else if(ray.ray.intersectPlane(ground,v)&&v.distanceTo(camera.position)<10.3)request(null,v.x,v.z);
    };
    const keys={ArrowLeft:'turnL',ArrowRight:'turnR',ArrowUp:'lookUp',ArrowDown:'lookDown',KeyW:'up',KeyS:'down',KeyA:'left',KeyD:'right'};
    function keydown(e){
      if(!clickable()||e.ctrlKey||e.altKey||e.metaKey)return;
      if(keys[e.code]&&!compass){e.preventDefault();pressed.add(keys[e.code]);}
      if(!e.repeat){
        if(e.code==='KeyM'){e.preventDefault();map(!compass);}
        if(e.code==='KeyF'){e.preventDefault();light();}
        if(!compass&&(e.code==='KeyE'||(e.code==='Space'&&e.target.tagName!=='BUTTON'))){e.preventDefault();interact();}
      }
    }
    function keyup(e){pressed.delete(keys[e.code]);}
    function visibility(){
      stop();prev=0;
      if(d.hidden){cancelAnimationFrame(raf);raf=0;}
      else wake();
    }
    const resizeStage=()=>{resize();wake();};
    const observer=w.ResizeObserver?new ResizeObserver(resizeStage):null;
    if(observer)observer.observe(stage);
    w.addEventListener('resize',resizeStage);w.addEventListener('blur',stop);
    d.addEventListener('visibilitychange',visibility);
    d.addEventListener('keydown',keydown);d.addEventListener('keyup',keyup);
    cv.addEventListener('webglcontextlost',e=>{e.preventDefault();if(active)recover();});
    function close(){
      active=false;stop();cancelAnimationFrame(raf);
      if(observer)observer.disconnect();
      w.removeEventListener('resize',resizeStage);w.removeEventListener('blur',stop);
      d.removeEventListener('visibilitychange',visibility);d.removeEventListener('keydown',keydown);d.removeEventListener('keyup',keyup);
      if(kit)kit.dispose();
      assets.close();renderer.dispose();renderer.forceContextLoss();stage.remove();
    }
    return {show,close,back:()=>{if(compass){map(false);return true;}return false;}};
  }
  w.FishWorld={create,navigation};
})(window,document);
