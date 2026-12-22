/* First-person interaction rig. The sleeve, hand and torch share a wrist
   transform, expressed in eye space so the player never sees their avatar. */
(function(w){
  'use strict';
  function create(k,scene){
    const {T,group,cyl,box,oval,hoop,rod,own,finish}=k;
    const root=group(scene), wrist=group(root),grip=group(wrist),palm=group(wrist);
    const glove='#503f37',stitch='#876553',pad='#322c28';
    const sleeve='#28383c',edge='#705341',brass='#bf9054',iron='#172229',rim='#566366';
    // Closed rounded sections along a bent centreline, with a taper at each joint.
    function loft(g,color,sections){
      const v=[],ids=[],n=14;
      const side=new T.Vector3(1,0,0),up=new T.Vector3(),axis=new T.Vector3();
      const p=sections.map(c=>new T.Vector3(c[0],c[1],c[2]));
      sections.forEach((row,i)=>{
        axis.subVectors(p[Math.min(p.length-1,i+1)],p[Math.max(0,i-1)]).normalize();
        side.addScaledVector(axis,-axis.dot(side)).normalize();
        up.crossVectors(side,axis).normalize();
        const a=row[3],b=row[4]||a;
        for(let j=0;j<n;j++){
          const theta=2*j*Math.PI/n;
          const q=p[i].clone().addScaledVector(side,a*Math.cos(theta)).addScaledVector(up,b*Math.sin(theta));
          v.push(q.x,q.y,q.z);
          const f=i*n+j,s=i*n+(j+1)%n;
          if(i)ids.push(f-n,f,s,s,s-n,f-n);
        }
      });
      const last=v.length/3-n;
      for(let j=1;j<n-1;j++)ids.push(0,j,j+1,last,last+j+1,last+j);
      const geo=new T.BufferGeometry();
      geo.setAttribute('position',new T.Float32BufferAttribute(v,3));
      geo.setIndex(ids);geo.computeVertexNormals();
      k.part(g,geo,color,0,0,0);geo.dispose();
    }
    loft(wrist,sleeve,[
      [.189,-.15,.28,.096,.088],[.124,-.107,.193,.08,.071],
      [.079,-.072,.138,.066,.061],[.061,-.056,.116,.06,.054],
      [.054,-.047,.097,.067,.058],[.047,-.04,.087,.062,.057],
      [.04,-.031,.074,.059,.05],[.027,-.023,.051,.049,.046],
      [.014,-.017,.021,.044,.042]
    ]);
    loft(wrist,edge,[[.031,-.025,.057,.055,.049],[.028,-.023,.051,.056,.05],[.018,-.015,.032,.05,.046],[.013,-.012,.023,.048,.044]]);
    loft(wrist,pad,[[.013,-.014,.031,.046,.042],[.005,-.006,.009,.043,.033],[0,0,-.021,.039,.03]]);
    for(const s of [.026,.05]){
      const a=s*.58;
      hoop(wrist,stitch,a,-s*.45,s,.047+(s-.026)*.17,.0017,.416,.509,.09);
    }
    box(wrist,brass,.021,.025,.042,.022,.007,.02,.36,.38,-.123);
    box(wrist,edge,.02,.03,.042,.011,.005,.01,.36,.38,-.123);
    // A right glove. Separate index finger leads when reaching an object.
    loft(palm,glove,[[0,0,.012,.035,.023],[0,.006,-.024,.042,.026],
      [-.004,.01,-.058,.047,.024],[-.008,.013,-.087,.044,.018],[-.008,.01,-.097,.038,.011]]);
    const lengths=[.082,.087,.081,.065];
    for(let i=0;i<4;i++){
      const x=-.038+.021*i,l=lengths[i],y=.015-Math.abs(i-1)*.002;
      const drop=[.013,.034,.042,.043][i],split=(i-1.5)*.004;
      const q=-.085;
      loft(palm,glove,[[x,y,q,.012],[x,y+.001,q-.012,.011],
        [x+split*.5,y-drop*.18,q-l*.43,.0101],
        [x+split*.7,y-drop*.39,q-l*.64,.0096],
        [x+split,y-drop*.74,q-l*.844,.009],
        [x+split,y-drop,q-l*.932,.0074],[x+split,y-drop-.002,q-l*.962,.003]]);
      oval(palm,stitch,x,y+.012,q,.006,.0021,.009);
      rod(palm,pad,[x,y+.012,q+.009],[x*.75,y+.014,q+.05],.0013,.0029);
    }
    loft(palm,glove,[[-.023,-.001,-.02,.018],[-.037,0,-.037,.021],
      [-.055,-.009,-.054,.015],[-.065,-.02,-.072,.0134],
      [-.071,-.023,-.087,.011],[-.07,-.024,-.094,.006]]);
    // Metal torch rests inside a closed grip with a flared, knurled bezel.
    const torch=group(grip,-.026,.019,-.082);
    torch.rotation.x=-.1;
    const barrel=(c,z,r,h,r2=r)=>cyl(torch,c,0,0,z,r,r2,h,-Math.PI/2,0,0,26);
    barrel(iron,.022,.026,.195);
    barrel(rim,.123,.028,.022);
    barrel(iron,.136,.026,.008,.029);
    barrel(brass,.111,.027,.009);
    barrel(rim,-.076,.032,.031,.026);
    barrel(iron,-.102,.047,.045,.031);
    for(let i=0;i<5;i++)barrel(i===2?brass:rim,-.127-i*.005,.049,.0035);
    barrel(iron,-.153,.048,.014);
    barrel(brass,-.162,.047,.006);
    for(let j=0;j<20;j++){
      const a=j*Math.PI/10;
      rod(torch,'#2d383b',[.025*Math.sin(a),.025*Math.cos(a),-.054],[.025*Math.sin(a),.025*Math.cos(a),.103],.0013);
    }
    oval(torch,brass,0,.026,-.038,.012,.0044,.014);
    loft(grip,glove,[[.003,0,.005,.039,.033],[.01,.005,-.031,.031,.039],
      [.013,.009,-.076,.027,.04],[.009,.014,-.115,.025,.036],[.006,.017,-.126,.015,.029]]);
    for(let i=0;i<4;i++){
      const z=-.113+i*.024;
      loft(grip,glove,[[.022,.022,z,.012],[.012,.042,z,.014],[-.011,.051,z,.0118],
        [-.038,.048,z,.011],[-.055,.033,z,.0104],[-.055,.018,z,.009],[-.051,.013,z,.005]]);
    }
    oval(grip,glove,-.032,-.014,-.044,.028,.022,.047,.18,-.496);
    loft(grip,stitch,[[-.047,-.012,-.038,.015],[-.06,.009,-.056,.014],
      [-.059,.03,-.078,.013],[-.047,.047,-.094,.012],[-.035,.051,-.105,.006]]);
    const skinMat=own(new T.ShaderMaterial({
      vertexColors:true,side:T.DoubleSide,
      uniforms:{torch:k.studio.uniforms.uTorch,night:k.studio.uniforms.uNight},
      vertexShader:`
        varying vec3 tint,n;
        void main(){
          tint=color;n=normalMatrix*normal;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader:`
        uniform float torch,night;
        varying vec3 tint,n;
        void main(){
          vec3 v=normalize(n);if(!gl_FrontFacing)v=-v;
          float a=dot(v,normalize(vec3(-.41,.794,.34)));
          float s=pow(max(dot(v,normalize(vec3(-.327,.68,.666))),0.),15.);
          vec3 light=vec3(.176,.205,.217)+(1.-night)*.165+vec3(.887,.698,.465)*(.27+.68*max(0.,a)+torch*.176);
          vec3 col=tint*light+s*vec3(.109,.085,.061)+vec3(.058,.079,.091)*pow(1.-abs(v.z),3.);
          gl_FragColor=vec4(pow(max(vec3(0.),col),vec3(.46)),1.);
        }`}));
    finish(root,skinMat);
    root.visible=false;
    return function(camera,action,torch,walk,breath){
      const reaching=action&&action.progress>0&&!action.item.actor&&!action.item.front;
      root.visible=!!(torch||reaching);
      if(!root.visible)return;
      root.position.copy(camera.position);root.quaternion.copy(camera.quaternion);
      grip.visible=!reaching;palm.visible=!!reaching;
      const side=Math.min(1,camera.aspect*.72);
      if(reaching){
        const p=Math.pow(Math.sin(Math.PI*action.progress),.69);
        wrist.position.set((.221-.141*p)*side,-.298+.239*p,-.246-.153*p);
        wrist.rotation.set(.294*p,.37+.136*p,.19-.35*p,'YXZ');
      }else{
        wrist.position.set(.216*side+.008*walk,-.209+.003*breath+.004*walk,-.335);
        wrist.rotation.set(.244+.012*walk,.412*side,-.18,'YXZ');
      }
    };
  }
  w.TideHands={create};
})(window);
