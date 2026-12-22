/* Original artwork at a fixed location in the apartment. Only the viewing
   angle changes. Foot contact comes from each drawing, in image coordinates. */
(function(w){
  'use strict';
  const feet=[.958,.949,.961,.951,.929,.917,.956,.925,.933,.939,.944,.956,.957,.944,.938];
  const eyes=[.172,.174,.148,.161,.195,.188,.164,.183,.168,.207,.176,.214,.183,.19,.241];
  function build(k,id,sheet){
    const {T,own,group,shadow,studio}=k;
    const root=group(null),turn=group(root);
    const sit=sheet&&sheet.sit,wheel=id===14;
    const height=sit?1.294:wheel?1.346:id===9?1.547:1.69+((id*7)%5-2)*.022;
    const eye=sit?1.177:wheel?1.097:height*(1-eyes[id]/feet[id]);
    const mat=own(new T.MeshBasicMaterial({transparent:true,alphaTest:.21,side:T.DoubleSide}));
    const mesh=new T.Mesh(own(new T.PlaneGeometry()),mat);
    mesh.visible=false;turn.add(mesh);
    // The illustration shares a depth buffer with doors, walls and furniture.
    shadow(root,0,0,sit?.82:.99,sit?.36:.57,sit?.543:.031);
    let disposed=false,requested='',revision=0;
    mat.addEventListener('dispose',()=>{
      disposed=true;
      if(mat.map)mat.map.dispose();
    });
    const actor={root,eye,id,heading:0,pose:'',setPose,animate};
    function setPose(mood='neutral'){
      if(requested===mood||disposed)return;
      requested=mood;
      const loading=++revision;
      const use=mood==='neutral'?sheet:null;
      w.FishLens.illustration(id,mood,use).then(canvas=>{
        if(disposed||loading!==revision)return;
        const tex=new T.CanvasTexture(canvas);
        tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=2;
        if(mat.map)mat.map.dispose();
        mat.map=tex;mat.needsUpdate=true;
        const pivot=use?use.pivot:mood==='neutral'?feet[id]:.954;
        const h=sit?.81/(pivot-.067):height/(pivot-.053);
        mesh.scale.set(h*canvas.width/canvas.height,h,1);
        mesh.position.y=h*(pivot-.5)+(sit?.515:0);
        mesh.visible=true;
        actor.pose=use?use.file:mood;
        if(k.refresh)k.refresh();
      }).catch(error=>{
        if(disposed||loading!==revision)return;
        if(use){sheet=null;requested='';setPose();return;}
        if(mood!=='neutral'){setPose();return;}
        actor.pose='missing';console.warn('访客立绘加载失败',error);
        if(k.refresh)k.refresh();
      });
    }
    const lit=new T.Color(1,.97,.902);
    function animate(t,angle,focus){
      turn.rotation.y=sit?Math.max(-.195,Math.min(.195,angle)):angle;
      if(focus)mat.color.setRGB(.981,.965,.953);
      else if(studio.uniforms.uNight.value)mat.color.setRGB(.45,.556,.637);
      else mat.color.setRGB(.81,.817,.821);
      if(studio.uniforms.uTorch.value)mat.color.lerp(lit,.76);
    }
    setPose();
    return actor;
  }
  w.TidePeople={build};
})(window);
