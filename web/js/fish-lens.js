/* Draw the supplied portraits at game time. The character sheets themselves
 * stay in full colour. Keep two frames of the current visitor for cancel/back. */
(function(w,d){
  'use strict';
  var last=null,previous=null;
  // Full silhouettes in the sheets, in FishContent.roles order. Several hats,
  // tails and sleeves cross a nominal grid line. Never crop by equal columns.
  var poses={
    angry:[
      [0,14,229,455],[220,14,216,458],[435,16,216,453],[652,8,215,463],[859,13,225,455],
      [5,492,217,460],[218,488,218,465],[434,487,218,464],[653,489,203,463],[877,494,201,457],
      [11,975,200,454],[214,979,225,450],[438,969,203,460],[636,984,220,448],[850,994,233,423]
    ],
    masking:[
      [9,19,220,456],[237,16,194,459],[439,18,215,457],[657,10,210,465],[868,13,210,460],
      [22,487,193,468],[218,492,217,463],[438,492,215,463],[660,492,192,461],[906,492,128,462],
      [11,973,190,464],[212,964,215,474],[438,962,187,475],[644,974,194,463],[856,992,221,437]
    ],
    sly:[
      [3,13,221,455],[226,8,190,462],[425,13,222,457],[649,4,210,463],[874,8,204,460],
      [9,487,203,464],[217,490,204,462],[434,483,207,468],[662,493,182,457],[917,491,119,460],
      [10,970,178,465],[202,966,224,472],[444,968,178,465],[639,975,199,462],[856,978,225,433]
    ],
    joy:[
      [7,11,218,458],[229,10,198,459],[436,11,205,458],[643,8,219,461],[871,8,207,461],
      [6,491,218,462],[229,495,203,458],[436,488,213,465],[652,490,201,463],[892,492,149,461],
      [10,975,197,464],[209,972,215,467],[431,967,199,472],[634,978,210,461],[859,985,223,431]
    ],
    proud:[
      [16,7,204,466],[219,9,209,464],[431,19,204,450],[638,5,230,468],[866,7,209,459],
      [5,487,215,455],[227,488,210,455],[432,487,236,459],[657,492,202,452],[882,490,167,453],
      [11,967,181,459],[210,962,231,466],[434,963,197,465],[636,967,214,460],[852,980,226,436]
    ]
  };
  function exposed(data,k){
    var lo=Math.min(data[k],data[k+1],data[k+2]);
    return lo>231 && Math.max(data[k],data[k+1],data[k+2])-lo<15;
  }
  function screenHeight(parent){
    var height=parent.clientHeight||Math.min(w.innerWidth,w.innerHeight);
    if(parent.classList.contains('fy-image'))height*=1.21;
    return Math.max(720,Math.min(1800,Math.round(height*(w.devicePixelRatio||1))));
  }
  function raster(img,key,mood,box,h,indoor,original){
    var c=d.createElement('canvas'),pose=mood!=='neutral',upscaled=null;
    // Full-resolution portraits are already 1536–1600 px. Only the small
    // expression tiles benefit from a single 2x reconstruction before grading.
    if(pose&&w.FishUpscale)upscaled=w.FishUpscale.draw(img,box);
    if(upscaled){img=upscaled;box=null;}
    box=box||[0,0,img.naturalWidth||img.width,img.naturalHeight||img.height];
    c.height=h;
    var dh=Math.round(h*.925),b=c.width=Math.round(dh*box[2]/box[3]);
    var ctx=c.getContext('2d',{willReadFrequently:true});
    ctx.imageSmoothingEnabled=true;
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(img,box[0],box[1],box[2],box[3],0,Math.round((h-dh)/2),b,dh);
    var raw=ctx.getImageData(0,0,b,h),a=raw.data,n=b*h;
    // Key only the outer white paper. Internal highlights, lace and white
    // hair are protected by their outlines, unlike a luminance-only key.
    var q=new Int32Array(n),mask=new Uint8Array(n),head=0,tail=0,i;
    // Kimi's plate has a pale grey floor shadow baked into its lower edge.
    var shadow=key==='kimi'&&!pose?n*.892:n;
    function edge(j){
      if(mask[j])return;
      var k=j*4;
      if(a[k+3] && !exposed(a,k) && !(j>shadow && Math.min(a[k],a[k+1],a[k+2])>177))return;
      mask[j]=1;q[tail++]=j;
    }
    for(i=0;i<b;i++){edge(i);edge(n-1-i);}
    for(i=0;i<h;i++){edge(i*b);edge((i+1)*b-1);}
    while(head<tail){
      i=q[head++];
      if(i%b)edge(i-1);
      if(i%b<b-1)edge(i+1);
      if(i>=b)edge(i-b);
      if(i<n-b)edge(i+b);
    }
    // Enclosed gaps in this drawing's flying strands are paper too. Seed
    // just these openings, leaving pale clothes and specular details untouched.
    if(original && !pose && key==='deepseek'){
      for(var xy of [[.249,.333],[.253,.302],[.242,.385],[.305,.359],[.197,.336],[.209,.39],[.144,.302],[.737,.348]]){
        var col=Math.floor(xy[0]*b),line=Math.floor(h*.0375+xy[1]*dh);
        edge(line*b+col);
      }
      while(head<tail){
        i=q[head++];
        if(i%b)edge(i-1);
        if(i%b<b-1)edge(i+1);
        if(i>=b)edge(i-b);
        if(i<n-b)edge(i+b);
      }
    }
    // Discard disconnected bits from neighbours at the edges of tight tiles.
    if(mood!=='neutral'){
      var margin=Math.ceil(b*.07);
      for(i=0;i<n;i++){
        if(!mask[i] && i%b>=margin && i%b<b-margin){mask[i]=2;q[tail++]=i;}
      }
      function keep(j){
        if(!mask[j]){mask[j]=2;q[tail++]=j;}
      }
      while(head<tail){
        i=q[head++];
        if(i%b)keep(i-1);
        if(i%b<b-1)keep(i+1);
        if(i>=b)keep(i-b);
        if(i<n-b)keep(i+b);
      }
    }
    // Reuse the flood-fill queue for luma. Recover fine ink before tinting.
    // Suppress ringing against the white backing and soften its brightest rim.
    var luma=new Float32Array(q.buffer),foreground=pose?2:0,k;
    for(i=0;i<n;i++){
      k=i*4;
      if(mask[i]!==foreground){a[k+3]=0;luma[i]=-1;continue;}
      luma[i]=(a[k]*.33+a[k+1]*.54+a[k+2]*.13)/255;
    }
    var strength=pose?(upscaled ? .67 : 1.25):.63;
    for(var y=0;y<h;y++){
      var light=1-.105*(y/h)*(y/h);
      for(var col=0;col<b;col++){
        i=y*b+col;
        var v=luma[i];
        if(v<0)continue;
        k=i*4;
        var left=col?luma[i-1]:-1,right=col<b-1?luma[i+1]:-1;
        var top=y?luma[i-b]:-1,down=y<h-1?luma[i+b]:-1;
        if(Math.min(left,right,top,down)<0){
          if(v>.54)a[k+3]*=Math.max(.06,(.94-v)*2.5);
        }else{
          var edge=v-(left+right+top+down)*.25;
          v+=Math.max(-.135,Math.min(.095,edge*strength));
        }
        if(original)continue;
        if(indoor){
          a[k]*=.98;a[k+1]*=.925;a[k+2]*=.84;
          continue;
        }
        var x=col/b-.5;
        var t=Math.min(1,Math.max(0,(v-.06)*1.04))*(light-.25*x*x);
        // Keep the cold green cast. Reserve mint highlights for reflected light.
        var high=Math.max(0,(t-.61)*2.56);
        a[k]=t*5+high*high*72;
        a[k+1]=t*210+high*23;
        a[k+2]=t*(186+21*t)+high*18;
      }
    }
    ctx.putImageData(raw,0,0);
    c.dataset.pose=mood;
    c.dataset.sampling=upscaled?'x2':pose?'canvas':'native';
    c.setAttribute('role','img');c.setAttribute('aria-label',key+(indoor?' 室内全身立绘':' 夜视立绘'));
    return c;
  }
  // The WebGL apartment and the illustrated fallback use the same source
  // portraits, pose boxes and paper mask. Scene lights grade the raw colours.
  function illustration(index,mood,sheet){
    var key=w.FishContent.roles[index][0];
    var box=sheet?sheet.box:Object.prototype.hasOwnProperty.call(poses,mood)?poses[mood][index]:null;
    var file=sheet?sheet.file:box?mood:'roles/'+key;
    var src='assets/fish/'+file+(box?'.png':'.jpg');
    return new Promise(function(resolve,reject){
      var img=new Image(),uri='';
      if(w.location.protocol==='file:' && w.Native){
        try{
          if(box && w.Native.fishPose)uri=w.Native.fishPose(file,box[0],box[1],box[2],box[3])||'';
          else if(!box && w.Native.fishPortrait)uri=w.Native.fishPortrait(key)||'';
        }catch(e){}
      }
      img.onload=function(){
        try{
          if(sheet){
            var c=d.createElement('canvas');
            c.width=box[2];c.height=box[3];
            var ctx=c.getContext('2d');
            if(sheet.clip){
              ctx.beginPath();
              sheet.clip.split(',').forEach(function(pair,i){
                var a=pair.split(' '),x=parseFloat(a[0])*.01*c.width,y=parseFloat(a[1])*.01*c.height;
                if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);
              });
              ctx.closePath();ctx.clip();
            }
            ctx.drawImage(img,uri?0:box[0],uri?0:box[1],box[2],box[3],0,0,c.width,c.height);
            resolve(c);
          }else{
            resolve(raster(img,key,box?mood:'neutral',uri?null:box,box?944:1536,true,true));
          }
        }catch(e){reject(e);}
      };
      img.onerror=function(){reject(new Error('未找到立绘 '+src));};
      img.src=uri||(w.FishBundle?w.FishBundle.url(src):src);
    });
  }
  function mount(parent,key,mood){
    var index=w.FishContent.roles.findIndex(function(role){return role[0]===key;});
    if(index<0)return;
    var box=Object.prototype.hasOwnProperty.call(poses,mood)?poses[mood][index]:null;
    if(!box)mood='neutral';
    var indoor=parent.classList.contains('fy-standing');
    var h=screenHeight(parent),stamp=key+'-'+mood+'-'+h+(indoor?'-indoor':'');
    parent.dataset.sprite=stamp;
    if(last && (last.key!==key||last.indoor!==indoor))last=previous=null;
    if(previous && previous.stamp===stamp){
      var swap=last;last=previous;previous=swap;
    }
    if(last){
      parent.replaceChildren(last.canvas);
      if(last.stamp===stamp)return;
    }
    var img=new Image(),uri='';
    if(w.location.protocol==='file:' && w.Native){
      try{
        if(box && w.Native.fishPose){
          uri=w.Native.fishPose(mood,box[0],box[1],box[2],box[3])||'';
          if(uri)box=null;
        }else if(!box && w.Native.fishPortrait)uri=w.Native.fishPortrait(key)||'';
      }catch(e){}
    }
    function active(){return parent.isConnected && parent.dataset.sprite===stamp;}
    function fallback(){
      if(!active())return;
      if(indoor)return;
      if(mood!=='neutral'){mount(parent,key,'neutral');return;}
      if(!img.naturalWidth){parent.textContent='角色图片载入失败';return;}
      img.className='fy-lens-fallback';img.alt=key;parent.replaceChildren(img);
    }
    img.onload=function(){
      if(!active())return;
      try{
        var canvas=raster(img,key,mood,box,h,indoor);
        previous=last && last.key===key && last.canvas.height===h ? last : null;
        last={key:key,mood:mood,stamp:stamp,canvas:canvas,indoor:indoor};parent.replaceChildren(canvas);
      }catch(e){fallback();}
    };
    img.onerror=fallback;
    var src='assets/fish/'+(mood==='neutral'?'roles/'+key+'.jpg':mood+'.png');
    img.src=uri||(w.FishBundle?w.FishBundle.url(src):src);
  }
  var resized=0;
  w.addEventListener('resize',function(){
    clearTimeout(resized);
    resized=setTimeout(function(){
      var stage=d.querySelector('#fishGame .fy-image,#fishGame .fy-standing');
      if(!stage||!stage.dataset.sprite)return;
      var parts=stage.dataset.sprite.split('-');
      if(screenHeight(stage)!==Number(parts[2]))mount(stage,parts[0],parts[1]);
    },110);
  });
  w.FishLens={mount:mount,illustration:illustration,clear:function(){
    clearTimeout(resized);last=previous=null;
    if(w.FishUpscale)w.FishUpscale.clear();
  }};
})(window,document);
