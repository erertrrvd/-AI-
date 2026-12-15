import { stationClass } from "./station-mesh.js";
import { RealismTextures } from "./realism-textures.js";
import { FULLSCREEN_VERT, linkProgram, makeRand, mat4Model } from "./volume.js";
import { SUN, bounds, sunVisibility, stationModel } from "./planet-system.js";

// 星空固定在天球上。太阳亮斑与星球明暗分界线使用同一条世界空间光线。
const SKY = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 pixel;
uniform vec3 uSun,uRight,uUp,uForward;
uniform vec2 uLens;
uniform float uVisibility,uPixel;
uniform sampler2D uMilkyMap;
uniform highp sampler2DArray uGalaxyMaps;
uniform float uMilkyReady;
uniform int uGalaxyMask;
float hash(vec2 p){vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));a+=dot(a,a.yzx+33.33);return fract((a.x+a.y)*a.z);}
float h3(vec3 p){p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
float n3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float a=0.,w=.54;for(int i=0;i<5;i++){a+=w*n3(p);p=p*2.07+vec3(7.3,4.1,9.2);w*=.5;}return a;}
// World-space sky: one dominant cube face, no camera-relative star motion.
vec2 cubeCoord(vec3 d,out float face){vec3 a=abs(d);if(a.x>=a.y&&a.x>=a.z){face=d.x>0.?1.:2.;return d.zy/a.x;}if(a.y>=a.z){face=d.y>0.?3.:4.;return d.xz/a.y;}face=d.z>0.?5.:6.;return d.xy/a.z;}
// Fixed celestial star positions. Several angular scales approximate a luminosity function;
// pixel footprint filtering conserves sub-pixel energy during the camera pullback.
vec3 starLayer(vec2 p,float face,float scale,float density,float radius,float flux){
 vec2 cell=floor(p*scale);vec2 key=cell+face*vec2(573.13,127.71);float k=hash(key);if(k>density)return vec3(0.);
 vec2 q=(fract(p*scale)-.08-.84*vec2(hash(key+3.),hash(key-7.)))/scale;
 float mag=pow(hash(key+19.),5.);float sigma=max(radius*(.65+.65*mag),.53*uPixel);float r=length(q)/sigma;
 float energy=min(1.,radius*radius/(sigma*sigma));
 vec3 tint=mix(vec3(.40,.61,1.),vec3(1.,.65,.31),hash(key+13.));tint=mix(tint,vec3(.93,.97,1.),.48);
 float core=exp(-r*r*1.5);float halo=mag*.075*exp(-r*.64);
 float rays=pow(mag,3.)*.13*exp(-min(abs(q.x),abs(q.y))/max(uPixel*.52,.00012)-max(abs(q.x),abs(q.y))/(sigma*5.));
 return tint*flux*(.36+mag*3.4)*energy*(core+halo+rays);
}
// Each galaxy has a fixed celestial direction, independent of camera pose.
// Angular sizes are deliberately exaggerated for a readable observatory view.
vec3 galaxy(vec3 d,vec3 c,float size,float angle,float type){
 c=normalize(c);float front=dot(d,c);if(front<.97)return vec3(0.);
 vec3 u=normalize(cross(abs(c.y)>.92?vec3(1,0,0):vec3(0,1,0),c));vec3 v=cross(c,u);
 vec2 p=vec2(dot(d,u),dot(d,v))/(front*size);p=mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*p;
 p.y/=mix(.38,.78,fract(type*.37+.23));float r=length(p);if(r>1.35)return vec3(0.);
 float a=atan(p.y,p.x),spiral=.5+.5*cos(2.*a-6.8*log(r+.14)+type);
 float arms=pow(spiral,3.)*exp(-r*2.7)*smoothstep(.06,.23,r);
 float core=exp(-r*r*55.);float disk=exp(-r*4.6);float edge=1.-smoothstep(.8,1.35,r);
 float dust=fbm(vec3(p*11.,type*3.));float knots=pow(max(0.,dust),3.);
 vec3 outer=mix(vec3(.35,.57,1.),vec3(.94,.59,.36),fract(type*.19));
 float lane=1.-.56*smoothstep(.22,.65,fbm(vec3(p*24.,type+9.)))*smoothstep(.08,.3,r);
 vec3 model=edge*(vec3(1.,.87,.71)*core*.48+outer*(disk*.10+arms*(.24+.82*knots))*(.65+.55*dust)*lane);
 int layer=int(mod(type-1.,8.));
 if((uGalaxyMask & (1<<layer))!=0){
   vec3 raw=texture(uGalaxyMaps,vec3(p*.37+.5,float(layer))).rgb;
   vec3 photo=pow(max(raw-vec3(.014),vec3(0)),vec3(2.2));
   model=mix(model,photo*edge*.79,.82);
 }
 return model;
}
vec3 deepSky(vec3 d){
 // A diagonal, irregular galactic lane instead of a uniformly luminous gray sky.
 vec3 normal=normalize(vec3(.87,-.47,.02));float lat=dot(d,normal);
 float broad=fbm(d*7.);float detail=fbm(d*41.+5.);
 float band=exp(-pow((lat+(broad-.50)*.13)*5.2,2.));
 float narrow=exp(-pow((lat+(detail-.50)*.09)*11.,2.));
 float knots=pow(clamp(fbm(d*78.+11.),0.,1.),1.65);
 float lane=1.-.85*narrow*smoothstep(.32,.68,fbm(d*26.+8.));
 vec3 col=vec3(.00045,.00065,.0013);
 col+=vec3(.052,.046,.040)*band*(.30+1.8*knots)*lane;
 col+=vec3(.015,.027,.065)*band*pow(broad,1.8);
 float face;vec2 p=cubeCoord(d,face);
 col+=starLayer(p,face,740.,.035+.46*band,.00034,.24);
 col+=starLayer(p,face,385.,.085+.40*band,.00055,.36);
 col+=starLayer(p,face,175.,.15+.35*band,.00083,.70);
 col+=starLayer(p,face,75.,.16+.24*band,.00122,1.28);
 col+=starLayer(p,face,27.,.20,.00205,4.5);
 if(uMilkyReady>.5){
   vec3 bx=normalize(cross(normal,vec3(0.,0.,1.)));vec3 bz=cross(bx,normal);
   vec2 skyUv=vec2(atan(dot(d,bz),dot(d,bx))/6.2831853+.5,acos(clamp(lat,-1.,1.))/3.14159265);
   vec3 photo=pow(texture(uMilkyMap,skyUv).rgb,vec3(2.2));
   col=mix(col,photo*.85+col*.56,.65);
 }
 // Galaxies remain at distant angular scales: mostly barely resolved flecks, not oversized spirals.
 col+=galaxy(d,vec3(-.66,.29,-1.),.009,1.1,1.)*.38;
 col+=galaxy(d,vec3(.60,-.34,-1.),.007,-.6,2.)*.35;
 col+=galaxy(d,vec3(-.24,-.48,-1.),.006,.8,3.)*.40;
 for(int i=0;i<15;i++){float j=float(i);float y=1.-2.*(j+.5)/15.;float r=sqrt(max(0.,1.-y*y));float a=j*2.399963;vec3 c=vec3(r*cos(a),y,r*sin(a));col+=galaxy(d,c,.004+.007*hash(vec2(j,4.)),j*1.7,j+4.)*.40;}
 return col;
}
void main(){
 vec2 uv=(vUv*2.-1.)*uLens;vec3 dir=normalize(uForward+uRight*uv.x+uUp*uv.y);vec3 col=deepSky(dir);
 float front=dot(uSun,uForward);float d=length(dir-uSun);
 // Angular glare is evaluated even when the sun crosses the edge of frame.
 float core=1.-smoothstep(.018,.028,d);float glow=.00020/(.000010+pow(d,3.15))+.19*exp(-d*8.);
 col+=uVisibility*vec3(.82,.88,1.)*(core*18.+glow);
 if(front>.02){vec2 sun=vec2(dot(uSun,uRight),dot(uSun,uUp))/front;vec2 rel=uv-sun;float streak=exp(-abs(rel.y-.105*rel.x)*210.-abs(rel.x)*3.9);col+=uVisibility*vec3(.73,.83,1.)*streak*.85; float ghost=exp(-dot(rel+sun*1.8,rel+sun*1.8)*7.);col+=uVisibility*vec3(.039,.003,.026)*ghost;}
 pixel=vec4(col,1.);
}`;

// 细冰尘和大块岩石共用环坐标、开普勒角速度、环缝、本影和深度缓冲。
const ORBIT = `precision highp float;
uniform mat4 uVP;
uniform vec3 uPole, uCenter, uEye, uSun;
uniform float uRadius, uTime, uSeed, uZoom, uAmount;
layout(location=0) in vec4 aOrbit;
out float shade;
out float alpha;
// Cassini-inspired C/B/A belts; radii are scaled for this fictional system.
float ringProfile(float r,float footprint,float seed){
 float c=smoothstep(1.32,1.38,r)*(1.-smoothstep(1.51,1.55,r))*.28;
 float b=smoothstep(1.51,1.58,r)*(1.-smoothstep(1.91,1.943,r))*1.65;
 float a=smoothstep(2.015,2.045,r)*(1.-smoothstep(2.45,2.53,r))*.73;
 float f=1.-smoothstep(.001,.018,footprint);
 float str=.80+.17*sin(73.*r+seed)+f*(.11*sin(417.*r+seed)+.07*sin(913.*r)+.045*sin(1663.*r));
 float gaps=(1.-.94*exp(-pow(abs(r-2.335)/.006,2.)))*(1.-.8*exp(-pow(abs(r-2.465)/.003,2.)));
 return max(0.,(c+b+a)*str*gaps);
}
vec3 orbit(out float scale) {
  float r = aOrbit.x;
  float theta = aOrbit.y+uSeed+uTime*.010*pow(2./r,1.5);
  vec3 basis = vec3(uPole.y,-uPole.x,0.);
  vec3 p = basis*(r*sin(theta))+uPole*aOrbit.z+vec3(0.,0.,r*cos(theta));
  float gapMask = clamp(ringProfile(r,.002,uSeed)*.75,0.,1.);
  float dist = length(p-(uEye-uCenter)/uRadius);
  alpha = gapMask*smoothstep(.012,.057,dist)*(1.-smoothstep(1.15,2.5,dist))*uAmount;
  float lit = length(p+uSun*max(0.,-dot(p,uSun)));
  shade = .025+.975*smoothstep(.975,1.04,lit);
  scale = aOrbit.w*uRadius;
  return uCenter+p*uRadius;
}
`;

const DUST_VS = `#version 300 es
${ORBIT}
out float grain;
void main(){
  float diameter;
  vec3 pos=orbit(diameter);
  gl_Position=uVP*vec4(pos,1.);
  float width=diameter*uZoom/max(.0001,gl_Position.w);
  gl_PointSize=clamp(width,1.,24.);
  grain=aOrbit.y*433.;
  alpha*=min(1.,width*.87);
}
`;

const DUST_FS = `#version 300 es
precision highp float;
in float shade, alpha, grain;
uniform vec3 uLight;
out vec4 color;
void main(){
  vec2 d=2.*gl_PointCoord-1.;
  d.y=-d.y*(1.04+.17*sin(grain));
  float r=dot(d,d);
  if(r>1. || alpha<.008) discard;
  vec3 n=vec3(d,sqrt(1.-r));
  float lambert=max(0.,dot(n,uLight));
  float phase=.10+.90*pow(max(0.,-uLight.z),6.);
  float edge=pow(r,2.)*.35*shade;
  color=vec4(vec3(.90,.88,.83)*(.008+shade*(lambert*.85+phase*.28)+edge),alpha*.88);
}
`;

const ROCK_VS = `#version 300 es
${ORBIT}
layout(location=1) in vec3 aPosition;
out vec3 local;
out vec3 normal;
out vec3 rel;
void main(){
  float diameter;
  vec3 origin=orbit(diameter);
  if(alpha<.001){gl_Position=vec4(-3.,0.,0.,1.);return;}
  float k=aOrbit.y*148.;
  float turn=k+uTime*(.079+.037*cos(k));
  vec3 p=aPosition;
  float lobe=sin(3.*p.x+k)*sin(4.*p.y-k)*cos(3.*p.z+k);
  float ridge=cos(7.*p.z+p.y*6.+k)*sin(5.*p.x-3.*p.y+k);
  // broad, asymmetric ice fragments with distinct silhouettes, not polished spheres
  p*=vec3(1.,.63+.29*cos(k),.76+.24*sin(k))*(1.+.20*lobe+.11*ridge);
  local=p+vec3(sin(k),cos(k),sin(4.*k));
  p.xz=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*p.xz;
  p.yz=mat2(cos(k),sin(k),-sin(k),cos(k))*p.yz;
  normal=normalize(p);
  vec3 pos=origin+p*diameter*.5;
  rel=(pos-uEye)/uRadius;
  gl_Position=uVP*vec4(pos,1.);
  alpha*=smoothstep(.42,1.8,diameter*uZoom/max(gl_Position.w,.0001));
}
`;

const ROCK_FS = `#version 300 es
precision highp float;
in vec3 normal, local, rel;
in float alpha, shade;
uniform vec3 uSun;
out vec4 color;
float hash(vec3 p){p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
float rough(vec3 p){
  vec3 i=floor(p), f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
void main(){
  if(alpha<.009)discard;
  vec3 face=normalize(cross(dFdx(rel),dFdy(rel)));face*=dot(face,normal)<0.?-1.:1.;
  vec3 n=normalize(mix(normal,face,.57));
  float detail=rough(local*7.)+.53*rough(local*19.)+.34*rough(local*50.)+.22*rough(local*128.);
  vec3 dx=dFdx(rel),dy=dFdy(rel);float depth=.028*(length(dx)+length(dy));
  vec3 slope=normalize(cross(dx+depth*n*dFdx(detail),dy+depth*n*dFdy(detail)));slope*=dot(slope,n)<0.?-1.:1.;
  vec3 nn=normalize(n+.48*slope);float l=max(0.,dot(nn,uSun));
  float variation=rough(local*3.3);l*=.5+.82*variation;
  float rim=pow(max(0.,1.-abs(dot(normalize(rel),n))),4.);
  float frost=smoothstep(.48,.79,rough(local*11.)+.16*rough(local*42.));
  vec3 tint=mix(vec3(.25,.23,.21),vec3(.90,.88,.84),frost)*(.43+.47*detail);
  // Dark rocky cores with a narrow silver rim and small rough-ice glints.
  float glint=pow(max(0.,dot(nn,normalize(uSun-normalize(rel)))),28.)*frost;
  color=vec4(tint*(.006+shade*(l*1.38+.24*rim*(.2+l)))+vec3(.35)*glint*shade,alpha);
}
`;

// 二次细分二十面体，顶点在共享边上复用，岩石转动时轮廓保持闭合。
function icosphere() {
  const a = (1+Math.sqrt(5))/2;
  const points = [[-1,a,0],[1,a,0],[-1,-a,0],[1,-a,0],[0,-1,a],[0,1,a],
    [0,-1,-a],[0,1,-a],[a,0,-1],[a,0,1],[-a,0,-1],[-a,0,1]];
  let faces = [[0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],[1,5,9],[5,11,4],
    [11,10,2],[10,7,6],[7,1,8],[3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],
    [4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1]];
  const normalize = p => p.map(v => v/Math.hypot(...p));
  for (let i=0;i<points.length;i++) points[i] = normalize(points[i]);
  for (let n=0; n<2; n++) {
    const edges = new Map();
    function midpoint(i,j) {
      const key = Math.min(i,j)*1024+Math.max(i,j);
      if (!edges.has(key)) {
        edges.set(key,points.length);
        points.push(normalize(points[i].map((v,k) => v+points[j][k])));
      }
      return edges.get(key);
    }
    faces=faces.flatMap(([i,j,k])=>{
      const x=midpoint(i,j),y=midpoint(j,k),z=midpoint(k,i);
      return [[i,x,z],[j,y,x],[k,z,y],[x,y,z]];
    });
  }
  return {vertices:new Float32Array(points.flat()), indices:new Uint16Array(faces.flat())};
}

function program(gl,vs,fs) {
  const handle = linkProgram(gl,vs,fs);
  const locations = {};
  for (let i=0; i<gl.getProgramParameter(handle,gl.ACTIVE_UNIFORMS);i++) {
    const {name} = gl.getActiveUniform(handle,i);
    locations[name] = gl.getUniformLocation(handle,name);
  }
  return {handle,...locations};
}

function attribute(gl, index, data, stride, divisor) {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
  gl.enableVertexAttribArray(index);
  gl.vertexAttribPointer(index,stride,gl.FLOAT,false,0,0);
  gl.vertexAttribDivisor(index,divisor);
  return buffer;
}

function ringParticles(gl, count, mesh) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const random = makeRand(mesh ? 16331 : 12137);
  const data = new Float32Array(count*4);
  for (let i=0; i<count; i++) {
    const y=(random()+random()+random()-1.5)*.068;
    const size=mesh ? .0018+.045*Math.pow(random(),4.5) : .00012+.0014*random()**3.2;
    data.set([1.32+1.21*random(),random()*Math.PI*2,y,size],4*i);
  }
  const buffer = attribute(gl,0,data,4,mesh?1:0);
  if (mesh) {
    attribute(gl,1,mesh.vertices,3,0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.indices,gl.STATIC_DRAW);
  }
  gl.bindVertexArray(null);
  if (!mesh) return {vao,count};
  return {vao,count,indices:mesh.indices.length,buffer,data,visible:new Float32Array(data.length)};
}

// CPU 先剔除视锥之外的实例，只把可见岩块的轨道参数上传给网格着色器。
function cullRocks(gl,rocks,count,cam,body,time) {
  const {data,visible,buffer} = rocks;
  const r = body.radius;
  const [cx,cy,cz] = body.pos.map((x,i) => (x-cam.eye[i])/r);
  const [nx,ny] = body.pole;
  const [fx,fy,fz] = cam.camFwd, [ux,uy,uz] = cam.camUp, [rx,ry,rz] = cam.camRight;
  let n=0;
  for (let i=0;i<4*count;i+=4) {
    const d=data[i], height=data[i+2], size=data[i+3];
    const angle=data[i+1]+body.seed+time*.010*Math.pow(2/d,1.5);
    const side=d*Math.sin(angle);
    const x=cx+ny*side+nx*height, y=cy-nx*side+ny*height, z=cz+d*Math.cos(angle);
    if (x*x+y*y+z*z>6.26) continue;
    const depth=x*fx+y*fy+z*fz;
    if (depth < -size) continue;
    const half=depth*cam.tanHalfFov;
    if (Math.abs(x*ux+y*uy+z*uz)>half+2*size) continue;
    if (Math.abs(x*rx+y*ry+z*rz)>half*cam.aspect+2*size) continue;
    visible[n++]=d;
    visible[n++]=data[i+1];
    visible[n++]=height;
    visible[n++]=size;
  }
  if (n>0) {
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER,0,visible,0,n);
  }
  return n/4;
}

const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

export class OrbitRenderer {
  constructor(gl) {
    this.gl = gl;
    this.sky = program(gl,FULLSCREEN_VERT,SKY);
    this.realismTextures = new RealismTextures(gl);
    this.dust = program(gl,DUST_VS,DUST_FS);
    this.rock = program(gl,ROCK_VS,ROCK_FS);
    this.grains = ringParticles(gl, 650000, null);
    this.stones = ringParticles(gl, 8200, icosphere());
  }

  background(system) {
    const gl = this.gl, u = this.sky, cam = system.cam;
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    gl.useProgram(u.handle);
    this.realismTextures.sky(u);
    gl.uniform3fv(u.uRight,cam.camRight);
    gl.uniform3fv(u.uUp,cam.camUp);
    gl.uniform3fv(u.uForward,cam.camFwd);
    gl.uniform3fv(u.uSun,SUN);
    gl.uniform1f(u.uVisibility,sunVisibility(system));
    gl.uniform2f(u.uLens,cam.tanHalfFov*cam.aspect,cam.tanHalfFov);
    gl.uniform1f(u.uPixel,2*cam.tanHalfFov/gl.drawingBufferHeight);
    gl.drawArrays(gl.TRIANGLES,0,3);
  }

  particles(cam,body,time,quality) {
    const gl = this.gl;
    const zoom = gl.drawingBufferHeight/(2*cam.tanHalfFov);
    const fraction = quality==="eco" ? .18 : quality==="ultra" ? 1 : .54;
    const bind = (u,buffer) => {
      gl.useProgram(u.handle);
      gl.bindVertexArray(buffer.vao);
      gl.uniformMatrix4fv(u.uVP,false,cam.vp);
      gl.uniform3fv(u.uCenter,body.pos);
      gl.uniform3fv(u.uPole,body.pole);
      gl.uniform3fv(u.uEye,cam.eye);
      gl.uniform3fv(u.uSun,SUN);
      gl.uniform1f(u.uRadius,body.radius);
      gl.uniform1f(u.uZoom,zoom);
      gl.uniform1f(u.uTime,time);
      gl.uniform1f(u.uSeed,body.seed);
      gl.uniform1f(u.uAmount,.42+.58*body.ringDensity);
      return Math.floor(buffer.count*fraction);
    };
    gl.depthFunc(gl.LESS);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
    const count = bind(this.dust,this.grains);
    gl.uniform3f(this.dust.uLight,dot(SUN,cam.camRight),dot(SUN,cam.camUp),-dot(SUN,cam.camFwd));
    gl.drawArrays(gl.POINTS,0,count);
    const instances = cullRocks(gl,this.stones,bind(this.rock,this.stones),cam,body,time);
    gl.enable(gl.CULL_FACE);
    gl.drawElementsInstanced(gl.TRIANGLES,this.stones.indices,gl.UNSIGNED_SHORT,0,instances);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(null);
  }

  draw(renderer,system,quality,activity) {
    const gl=this.gl, cam=system.cam, t=system.time;
    const w=gl.drawingBufferWidth, h=gl.drawingBufferHeight;
    this.background(system);
    const visible=[];
    for (const b of system.bodies) {
      const box=bounds(cam,b.pos,b.radius*(b.slot ? 1.13 : 2.545),w,h);
      if (!box) continue;
      const range = Math.hypot(...cam.eye.map((x,i)=>x-b.pos[i]))/b.radius;
      visible.push({b,box,range});
    }
    visible.sort((a,b)=>b.box.z-a.box.z);
    // 每颗子星只计算自身及环带覆盖的像素，数十个会话时避免反复填满全屏。
    gl.enable(gl.SCISSOR_TEST);
    for (const {b,box,range} of visible) {
      gl.scissor(Math.floor(box.x-box.rx)-1,Math.floor(h-box.y-box.ry)-1,
        Math.ceil(2*box.rx)+3,Math.ceil(2*box.ry)+3);
      renderer.drawHeroPlanet3D(cam,t,{
        ...b, sunDir:SUN, eclipsePos:system.main.pos, eclipseRadius:b.slot ? system.main.radius : 0, realismTextures:this.realismTextures,
        ringDensity: b.slot ? 0 : b.ringDensity,
        auroraPower:b.terrain===0 || b.terrain===7 ? activity : 0,
      });
    }
    gl.disable(gl.SCISSOR_TEST);
    for (const b of system.bodies) {
      const range = Math.hypot(...cam.eye.map((x,i)=>x-b.pos[i]))/b.radius;
      const ratio = b.node.context?.ratio || 0;
      const active = ["working","collaborating","waiting_permission"].includes(b.node.live_state);
      const scale = b.radius*(b.slot ? .034 : .029);
      if (bounds(cam,b.station,scale*7.2,w,h)) {
      renderer.drawStationMesh3D(cam,t,{
        model:stationModel(b,scale), stationClass:stationClass(b.node.id),
        sunDir:SUN, planetPos:b.pos, planetRadius:b.radius, planetAtmo:b.atmoCol,
        primaryPos:system.main.pos, primaryRadius:b.slot ? system.main.radius : 0,
        statusColor:b.node.live_state==="waiting_permission" ? [1,.68,.20] : b.node.live_state==="error" ? [1,.22,.17] : ratio>=.9 ? [1,.34,.26] : ratio>=.7 ? [1,.76,.36] : active ? [.46,.92,.86] : [.25,.40,.55],
        signalPulse:active ? 1 : 0, thermalLoad:ratio,
      });
      }
      if (!b.slot && range<5.04) this.particles(cam,b,t,quality);
    }
  }
}
