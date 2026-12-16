/* Doorway action sprites. Run the bundled Anime4K Restore + x2 kernels once per
 * pose, before keying or tinting. No render loop or network requests. */
(function(w,d){
  'use strict';
  var pipeline=null,disabled=false;
  function build(){
    var canvas=d.createElement('canvas');
    var gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false});
    if(!gl)return null;
    var lose=gl.getExtension('WEBGL_lose_context');
    function dispose(){if(lose&&!gl.isContextLost())lose.loseContext();}
    if(!gl.getExtension('EXT_color_buffer_float')&&!gl.getExtension('EXT_color_buffer_half_float')){
      dispose();return null;
    }
    function compile(type,source){
      var s=gl.createShader(type);
      gl.shaderSource(s,'#version 300 es\nprecision highp float;\n'+source);
      gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
      return s;
    }
    function program(body){
      var p=gl.createProgram();
      var vs=compile(gl.VERTEX_SHADER,
        'void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}');
      var fs=compile(gl.FRAGMENT_SHADER,'uniform highp sampler2D source;out vec4 colour;\n'+body);
      gl.attachShader(p,vs);gl.attachShader(p,fs);gl.linkProgram(p);
      gl.deleteShader(vs);gl.deleteShader(fs);
      if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
      return p;
    }
    function texture(mode){
      var t=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,t);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mode);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,mode);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      return t;
    }
    try{
      // Layer 0 consumes RGB. Later layers have two banks of kernels for
      // the positive and negative parts of each four-channel feature map.
      var conv=program(`
        uniform mat4 kernel[18];
        uniform vec4 bias;
        uniform highp sampler2D original;
        uniform bool reconstruct;
        void main(){
          ivec2 p=ivec2(gl_FragCoord.xy), last=textureSize(source,0)-1;
          vec4 sum=bias;
          for(int i=0;i<9;i++){
            ivec2 q=clamp(p+ivec2(i/3-1,i%3-1),ivec2(0),last);
            vec4 v=texelFetch(source,q,0);
            sum+=kernel[i]*max(v,0.)+kernel[i+9]*max(-v,0.);
          }
          colour=reconstruct ? texelFetch(original,p,0)+.85*sum : sum;
        }`);
      // Each residual component belongs to a different corner of a 2x2 block.
      // The input was uploaded with top row first. Flip only on screen output.
      var resolve=program(`
        uniform highp sampler2D residual;
        void main(){
          ivec2 size=2*textureSize(source,0);
          ivec2 p=ivec2(gl_FragCoord.xy);
          p.y=size.y-1-p.y;
          vec3 base=texture(source,(vec2(p)+.5)/vec2(size)).rgb;
          vec4 delta=texelFetch(residual,p/2,0);
          colour=vec4(base+delta[(p.y%2)*2+p.x%2],1.);
        }`);
      var bias=gl.getUniformLocation(conv,'bias'),kernel=gl.getUniformLocation(conv,'kernel[0]');
      var reconstruct=gl.getUniformLocation(conv,'reconstruct');
      var passes=w.FishRestoreKernels.concat(w.FishX2Kernels).map(function(k){
        var weights=new Float32Array(18*16);weights.set(k.weights);
        return {weights:weights,bias:new Float32Array(k.bias)};
      });
      var frame=gl.createFramebuffer(),input=texture(gl.LINEAR),restored=texture(gl.LINEAR);
      var buffers=[texture(gl.NEAREST),texture(gl.NEAREST)];
      gl.useProgram(conv);
      gl.uniform1i(gl.getUniformLocation(conv,'original'),1);
      gl.useProgram(resolve);
      gl.uniform1i(gl.getUniformLocation(resolve,'residual'),1);
      gl.disable(gl.DITHER);
      return {dispose:dispose,draw:function(sprite){
        if(gl.isContextLost())return null;
        var width=sprite.width,height=sprite.height;
        canvas.width=width*2;canvas.height=height*2;
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D,input);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,sprite);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D,restored);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
        gl.viewport(0,0,width,height);
        gl.bindFramebuffer(gl.FRAMEBUFFER,frame);
        gl.useProgram(conv);
        var previous=input;
        for(var i=0;i<passes.length;i++){
          var restore=i===w.FishRestoreKernels.length-1;
          var out=restore?restored:buffers[i%2];
          if(i<2){
            gl.bindTexture(gl.TEXTURE_2D,out);
            gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,width,height,0,gl.RGBA,gl.HALF_FLOAT,null);
          }
          gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,out,0);
          if(i===0&&gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)return null;
          gl.bindTexture(gl.TEXTURE_2D,previous);
          gl.uniform1i(reconstruct,restore?1:0);
          gl.uniform4fv(bias,passes[i].bias);
          gl.uniformMatrix4fv(kernel,false,passes[i].weights);
          gl.drawArrays(gl.TRIANGLES,0,3);
          previous=out;
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
        gl.viewport(0,0,canvas.width,canvas.height);
        gl.useProgram(resolve);
        gl.bindTexture(gl.TEXTURE_2D,restored);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D,previous);
        gl.drawArrays(gl.TRIANGLES,0,3);
        return gl.getError()===gl.NO_ERROR&&!gl.isContextLost()?canvas:null;
      }};
    }catch(e){dispose();throw e;}
  }
  function clear(){
    if(pipeline)pipeline.dispose();
    pipeline=null;disabled=false;
  }
  function upscale(img,box){
    if(disabled||!w.FishX2Kernels||!w.FishRestoreKernels)return null;
    try{
      if(!pipeline)pipeline=build();
      if(pipeline){
        var tile=img;
        if(box){
          tile=d.createElement('canvas');tile.width=box[2];tile.height=box[3];
          tile.getContext('2d').drawImage(img,box[0],box[1],box[2],box[3],0,0,tile.width,tile.height);
        }
        var result=pipeline.draw(tile);
        if(result)return result;
      }
    }catch(e){console.warn('Fish: using Canvas 2D for poses',e.message);}
    clear();disabled=true;return null;
  }
  w.FishUpscale={draw:upscale,clear:clear};
})(window,document);
