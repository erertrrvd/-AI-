// Local-only textures; missing files never stop rendering. Credit in styles/realism/ATTRIBUTION.txt.
const ROOT = '/styles/realism/';
const PLANETS = ['earth.jpg','jupiter.jpg','moon.jpg',null,'mars.jpg','saturn.jpg','mercury.jpg','neptune.jpg'];
const GALAXIES = ['heic0506a.jpg','opo0221a.jpg','opo0328a.jpg','opo0501a.jpg','heic0910i.jpg','heic0905a.jpg','heic1114a.jpg','heic0602a.jpg'];
export class RealismTextures {
  constructor(gl) {
    this.gl=gl; this.maps=new Map(); this.mask=0;
    this.empty=this.make2D(null); this.milky=this.make2D(ROOT+'milkyway.jpg');
    const t=gl.createTexture(); this.galaxies=t;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY,t);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY,10,gl.RGBA8,512,512,GALAXIES.length);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    GALAXIES.forEach((name,i)=>{const image=new Image();image.onload=()=>{
      if(gl.isContextLost())return;
      const canvas=document.createElement('canvas');canvas.width=canvas.height=512;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#000';ctx.fillRect(0,0,512,512);
      const k=512/Math.max(image.width,image.height),w=image.width*k,h=image.height*k;
      ctx.drawImage(image,(512-w)/2,(512-h)/2,w,h);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY,t);gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,i,512,512,1,gl.RGBA,gl.UNSIGNED_BYTE,canvas);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);this.mask|=1<<i;
    };image.src='/styles/'+name;});
  }
  make2D(url) {
    const gl=this.gl, tex=gl.createTexture(), entry={tex,ready:0};
    gl.bindTexture(gl.TEXTURE_2D,tex);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([0,0,0,255]));
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    if(!url)return entry;
    const image=new Image();image.onload=()=>{
      if(gl.isContextLost())return;
      const max=gl.getParameter(gl.MAX_TEXTURE_SIZE);let source=image;
      if(image.width>max||image.height>max){source=document.createElement('canvas');const s=max/Math.max(image.width,image.height);source.width=Math.floor(image.width*s);source.height=Math.floor(image.height*s);source.getContext('2d').drawImage(image,0,0,source.width,source.height);}
      gl.bindTexture(gl.TEXTURE_2D,tex);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      const anis=gl.getExtension('EXT_texture_filter_anisotropic');if(anis)gl.texParameterf(gl.TEXTURE_2D,anis.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(16,gl.getParameter(anis.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      entry.ready=1;
    };image.src=url;return entry;
  }
  get(name){if(!name)return this.empty;if(!this.maps.has(name))this.maps.set(name,this.make2D(ROOT+name));return this.maps.get(name);}
  bind2D(program,sampler,ready,entry,unit){const gl=this.gl;gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,entry.tex);gl.uniform1i(sampler,unit);gl.uniform1f(ready,entry.ready);}
  sky(u){const gl=this.gl;this.bind2D(u.handle,u.uMilkyMap,u.uMilkyReady,this.milky,0);gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.galaxies);gl.uniform1i(u.uGalaxyMaps,1);gl.uniform1i(u.uGalaxyMask,this.mask);gl.activeTexture(gl.TEXTURE0);}
  planet(u,terrain,moonKind=0){const gl=this.gl;this.bind2D(null,u.surfaceMap,u.surfaceReady,this.get(moonKind===1 ? "moon.jpg" : moonKind ? null : PLANETS[terrain]),2);this.bind2D(null,u.cloudMap,u.cloudReady,!moonKind&&terrain===0?this.get('earth_clouds.jpg'):this.empty,3);this.bind2D(null,u.nightMap,u.nightReady,!moonKind&&terrain===0?this.get('earth_night.jpg'):this.empty,4);gl.activeTexture(gl.TEXTURE0);}
}
