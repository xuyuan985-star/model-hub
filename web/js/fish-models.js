/* 潮声公寓 | geometry and scene materials. All dimensions in metres.
   Static coloured parts share one draw per rigid joint. Keep all textures local. */
(function (w) {
  'use strict';
  function workshop(T, night, assets, isHall) {
    const shapes = new Map(), resources = new Set();
    const cache = (key, make) => {
      if (!shapes.has(key)) shapes.set(key, make());
      return shapes.get(key);
    };
    function own(v){resources.add(v);return v;}
    const time={value:0};
    const studio=w.TideMaterials.studio({T,own,group,time},assets,night,isHall);
    const material=studio.surface('fittings',false);
    function group(parent,x=0,y=0,z=0) {
      const o=new T.Group();
      o.position.set(x,y,z);
      if(parent)parent.add(o);
      return o;
    }
    // Accumulate primitives directly into the joint instead of traversing thousands
    // of leaves each frame. The same primitive geometry is reused across the room.
    const m=new T.Matrix4(), q=new T.Quaternion(), pos=new T.Vector3(), scale=new T.Vector3();
    const nmat=new T.Matrix3(), p=new T.Vector3(), color=new T.Color(), rot=new T.Euler();
    function part(g,geometry,c,x,y,z,sx=1,sy=1,sz=1,rx=0,ry=0,rz=0) {
      const a=g.userData.batch || (g.userData.batch={v:[],n:[],c:[],i:[]});
      const {position:points,normal:normals}=geometry.attributes, base=a.v.length/3;
      q.setFromEuler(rot.set(rx,ry,rz));
      m.compose(pos.set(x,y,z),q,scale.set(sx,sy,sz));
      nmat.getNormalMatrix(m);color.set(c);
      for(let i=0;i<points.count;i++){
        p.fromBufferAttribute(points,i).applyMatrix4(m);
        a.v.push(p.x,p.y,p.z);
        p.fromBufferAttribute(normals,i).applyNormalMatrix(nmat);
        a.n.push(p.x,p.y,p.z);
        a.c.push(color.r,color.g,color.b);
      }
      const id=geometry.index;
      if(id) for(let i=0;i<id.count;i++)a.i.push(base+id.getX(i));
      else for(let i=0;i<points.count;i++)a.i.push(base+i);
    }
    function finish(g,skin=material) {
      g.traverse(o=>{
        const a=o.userData.batch;
        if(!a)return;
        delete o.userData.batch;
        const geom=own(new T.BufferGeometry());
        geom.setAttribute('position',new T.Float32BufferAttribute(a.v,3));
        geom.setAttribute('normal',new T.Float32BufferAttribute(a.n,3));
        geom.setAttribute('color',new T.Float32BufferAttribute(a.c,3));
        geom.setIndex(a.i);
        o.add(new T.Mesh(geom,skin));
      });
      return g;
    }
    function box(g,c,x,y,z,a,b,h,rx,ry,rz){
      part(g,cache('cube',()=>new T.BoxGeometry()),c,x,y,z,a,b,h,rx,ry,rz);
    }
    function round(g,c,x,y,z,a,b,h,r=.04,rx,ry,rz){
      r=Math.min(a*.49,b*.49,h*.49,r);
      const geom=cache([a,b,h,r].join('/'),()=>{
        const geo=new T.BoxGeometry(a,b,h,4,4,4);
        const pt=geo.attributes.position, normal=geo.attributes.normal;
        const corner=new T.Vector3(), sizes=[a/2,b/2,h/2];
        // Place inner bevel rows at 45°; keep large faces planar.
        for(let i=0;i<pt.count;i++){
          p.fromBufferAttribute(pt,i);
          for(let j=0;j<3;j++){
            const v=p.getComponent(j), edge=sizes[j], s=Math.sign(v);
            corner.setComponent(j,s*(edge-r));
            p.setComponent(j,Math.abs(v)>edge*.75?s:0);
          }
          p.normalize();
          normal.setXYZ(i,p.x,p.y,p.z);
          p.multiplyScalar(r).add(corner);pt.setXYZ(i,p.x,p.y,p.z);
        }
        return geo;
      });
      part(g,geom,c,x,y,z,1,1,1,rx,ry,rz);
    }
    function oval(g,c,x,y,z,a,b,h,rx,ry,rz){
      const fine=Math.max(a,b,h)>.19;
      part(g,cache(fine?'oval':'bead',()=>new T.SphereGeometry(1,fine?20:10,fine?14:7)),c,x,y,z,a,b,h,rx,ry,rz);
    }
    function cyl(g,c,x,y,z,top,bottom,h,rx,ry,rz,sides=16) {
      const factor=Math.max(top,bottom), ratio=top/factor, other=bottom/factor;
      part(g,cache('cyl'+[ratio,other,sides].join('/'),()=>new T.CylinderGeometry(ratio,other,1,sides)),c,x,y,z,factor,h,factor,rx,ry,rz);
    }
    function hoop(g,c,x,y,z,r,d,rx,ry,rz){
      part(g,cache('ring'+d/r,()=>new T.TorusGeometry(1,d/r,6,24)),c,x,y,z,r,r,r,rx,ry,rz);
    }
    function rod(g,c,a,b,r,top=r,n=8){
      const A=new T.Vector3(...a), B=new T.Vector3(...b), v=B.clone().sub(A);
      const middle=A.add(B).multiplyScalar(.5);
      const e=new T.Euler().setFromQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),v.clone().normalize()));
      cyl(g,c,middle.x,middle.y,middle.z,top,r,v.length(),e.x,e.y,e.z,n);
    }
    function sign(g,x,y,z,width,height,draw,ry=0,rx=0,px=256,py=128,alpha=false){
      const canvas=document.createElement('canvas');
      canvas.width=px;canvas.height=py;
      const ctx=canvas.getContext('2d');
      draw(ctx,px,py);
      const map=own(new T.CanvasTexture(canvas));map.colorSpace=T.SRGBColorSpace;
      map.anisotropy=2;
      const mat=own(new T.MeshBasicMaterial({map,transparent:alpha,depthWrite:!alpha}));
      const plane=new T.Mesh(own(new T.PlaneGeometry(width,height)),mat);
      plane.rotation.set(rx,ry,0,'YXZ');plane.position.set(x,y,z);g.add(plane);
      return plane;
    }
    function radial(g,x,y,z,width,height,c,horizontal=false){
      const key=c+(horizontal?'s':'g');
      let mat=shapes.get(key);
      if(!mat){
        const cv=document.createElement('canvas');cv.width=cv.height=64;
        const ctx=cv.getContext('2d'), grad=ctx.createRadialGradient(32,32,0,32,32,32);
        grad.addColorStop(0,c);grad.addColorStop(horizontal?.66:.36,c.slice(0,7)+(horizontal?'45':'30'));
        grad.addColorStop(1,c.slice(0,7)+'00');ctx.fillStyle=grad;ctx.fillRect(0,0,64,64);
        const map=own(new T.CanvasTexture(cv));map.colorSpace=T.SRGBColorSpace;
        mat=own(new T.MeshBasicMaterial({map,transparent:true,depthWrite:false,blending:horizontal?T.NormalBlending:T.AdditiveBlending}));
        shapes.set(key,mat);
      }
      const mesh=new T.Mesh(cache('quad',()=>new T.PlaneGeometry()),mat);
      mesh.position.set(x,y,z);mesh.scale.set(width,height,1);
      if(horizontal)mesh.rotation.x=-Math.PI/2;
      g.add(mesh);return mesh;
    }
    const shadow=(g,x,z,width,depth,y=.014)=>radial(g,x,y,z,width,depth,'#100f1aa0',true);
    const glow=(g,x,y,z,d,c='#ffb753bb')=>radial(g,x,y,z,d,d,c);
    function dispose(){shapes.forEach(v=>v.dispose());resources.forEach(v=>v.dispose());resources.clear();shapes.clear();}
    return {T,material,studio,part,time,own,group,box,round,oval,cyl,hoop,rod,sign,shadow,glow,finish,dispose};
  }

  w.FishModels={workshop};
})(window);
