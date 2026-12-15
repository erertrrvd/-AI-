import { FULLSCREEN_VERT, linkProgram, makeRand, mat4Model } from "./volume.js";
import { SUN, bounds, sunVisibility } from "./planet-system.js";

// 星空固定在天球上。太阳亮斑与星球明暗分界线使用同一条世界空间光线。
const SKY = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 pixel;
uniform vec3 uSun, uRight, uUp, uForward;
uniform vec2 uLens;
uniform float uVisibility, uPixel;

float hash(vec2 p){
  vec3 a = fract(p.xyx*vec3(.1031,.1030,.0973));
  a += dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
float noise(vec2 p){
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float clouds(vec2 p){
  float a=0., w=.5;
  for(int i=0;i<6;i++){
    a+=w*noise(p);
    p=mat2(1.6,1.28,-1.28,1.6)*p+7.;
    w*=.52;
  }
  return a;
}

vec3 stars(vec2 p,float scale,float fill,float radius,float flux){
  vec2 cell=floor(p*scale);
  float k=hash(cell);
  if(k>fill) return vec3(0);
  vec2 delta=(fract(p*scale)-.14-.72*vec2(hash(cell+3.),hash(cell-7.)))/scale;
  float width=max(radius,.66*uPixel);
  float d2=dot(delta,delta)/(width*width);
  float light=pow(hash(cell+19.),5.);
  vec3 tint=mix(vec3(.45,.64,1),vec3(1.,.55,.26),hash(cell+13.));
  tint=mix(tint,vec3(.87,.93,1.),hash(cell+5.)*.76);
  float energy=min(1.,radius*radius/(width*width));
  float wings=.014*light/(1.+d2*.058);
  wings*=1.-smoothstep(.065,.14,length(delta)*scale);
  return tint*flux*(.065+light*1.9)*energy*(exp(-d2)+wings);
}

vec3 starField(vec2 p){
  float n=clouds(p*6.);
  float gas=clouds(p*21.+n*2.);
  float band=exp(-abs(p.y-.87*p.x+.23+(n-.5)*.56)*4.);
  float milk=band*pow(n*.91+.46*gas,3.);
  vec3 col=vec3(.001,.0013,.0028)+vec3(.058,.061,.085)*milk;
  col+=vec3(.064,.001,.025)*exp(-length(p+vec2(.62,.5))*3.)*(.62+n);
  col+=stars(p,225.,.146+.34*band,.00076,.87)+stars(p,65.,.21,.0013,.87)
      +stars(p,18.,.18,.0024,3.7);
  return col;
}
void main(){
  vec2 uv=(vUv*2.-1.)*uLens;
  vec3 dir=normalize(uForward+uRight*uv.x+uUp*uv.y);
  // 从前后两个方向做球极投影，俯视和绕到背面时星野不会挤成一道经线。
  float back=smoothstep(-.15,.18,dir.z);
  vec3 col=vec3(0);
  if(back<1.) col=(1.-back)*starField(2.*dir.xy/(1.-dir.z));
  if(back>0.) col+=back*starField(2.*dir.yx/(1.+dir.z)+vec2(.6,-.3));
  float forward=dot(uSun,uForward);
  if(forward>.001 && uVisibility>0.){
    vec2 sun=vec2(dot(uSun,uRight),dot(uSun,uUp))/forward;
    vec2 rel=uv-sun;
    float d=length(dir-uSun);
    float core=1.-smoothstep(.042,.065,d);
    float glow=.000092/(.000004+pow(d,3.35))+.146*exp(-d*7.);
    float streak=exp(-abs(rel.y-.106*rel.x)*180.-abs(rel.x)*5.);
    float rays=.64+.36*noise(vec2(atan(rel.y,rel.x)*92.,1.));
    col+=uVisibility*vec3(.78,.83,1.)*(core*8.+glow*(.95+.15*rays)+streak*.53);
    float ghost=length(uv+.58*sun);
    col+=vec3(.002,.012,.007)*uVisibility*(1.-smoothstep(.026,.04,ghost))*exp(-length(sun));
  }
  pixel=vec4(col,1);
}`;

// 细冰尘和大块岩石共用环坐标、开普勒角速度、环缝、本影和深度缓冲。
const ORBIT = `
precision highp float;
uniform mat4 uVP;
uniform vec3 uPole, uCenter, uEye, uSun;
uniform float uRadius, uTime, uSeed, uZoom, uAmount;
layout(location=0) in vec4 aOrbit;
out float shade;
out float alpha;
vec3 orbit(out float scale) {
  float r = aOrbit.x;
  float theta = aOrbit.y+uSeed+uTime*.010*pow(2./r,1.5);
  vec3 basis = vec3(uPole.y,-uPole.x,0.);
  vec3 p = basis*(r*sin(theta))+uPole*aOrbit.z+vec3(0.,0.,r*cos(theta));
  float gap = 1.966+.044*sin(uSeed);
  float gapMask = smoothstep(.041,.053,abs(r-gap))*smoothstep(.005,.012,abs(r-2.335));
  float dist = length(p-(uEye-uCenter)/uRadius);
  alpha = gapMask*smoothstep(.02,.079,dist)*(1.-smoothstep(1.15,2.5,dist))*uAmount;
  float lit = length(p+uSun*max(0.,-dot(p,uSun)));
  shade = .05+.95*smoothstep(.975,1.04,lit);
  scale = aOrbit.w*uRadius;
  return uCenter+p*uRadius;
}`;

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
}`;

const DUST_FS = `#version 300 es
precision highp float;
in float shade, alpha, grain;
uniform vec3 uLight;
out vec4 color;
void main(){
  vec2 d=2.*gl_PointCoord-1.;
  d.y=-d.y*(1.04+.17*sin(grain));
  float r=dot(d,d);
  if(r>1. || alpha<.012) discard;
  vec3 n=vec3(d,sqrt(1.-r));
  float lambert=max(0.,dot(n,uLight));
  color=vec4(vec3(1.,.97,.9)*(.008+shade*lambert*.79),alpha);
}`;

const ROCK_VS = `#version 300 es
${ORBIT}
layout(location=1) in vec3 aPosition;
out vec3 local;
out vec3 normal;
out vec3 rel;
void main(){
  float diameter;
  vec3 origin=orbit(diameter);
  // 只给近处可分辨的大块岩石提交三角形。
  if(alpha<.001){
    gl_Position=vec4(-3.,0.,0.,1.);
    return;
  }
  float k=aOrbit.y*148.;
  float turn=k+uTime*(.079+.037*cos(k));
  vec3 p=aPosition;
  float lobe=sin(3.*p.x+k)*sin(4.*p.y-k)*cos(3.*p.z+k);
  float ridge=cos(7.*p.z+p.y*6.+k)*sin(5.*p.x-3.*p.y+k);
  p*=vec3(1.,.79+.17*cos(k),.83+.23*sin(k))*(1.+.21*lobe+.115*ridge);
  local=p+vec3(sin(k),cos(k),sin(4.*k));
  p.xz=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*p.xz;
  p.yz=mat2(cos(k),sin(k),-sin(k),cos(k))*p.yz;
  normal=normalize(p);
  vec3 pos=origin+p*diameter*.5;
  rel=(pos-uEye)/uRadius;
  gl_Position=uVP*vec4(pos,1.);
  alpha*=smoothstep(.56,2.,diameter*uZoom/max(gl_Position.w,.0001));
}`;

const ROCK_FS = `#version 300 es
precision highp float;
in vec3 normal, local, rel;
in float alpha, shade;
uniform vec3 uSun;
out vec4 color;
float hash(vec3 p){
  p=fract(p*.1031);
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
float rough(vec3 p){
  vec3 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),
             mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),
             mix(hash(i+vec3(0,1,1)),hash(i+1.),f.x),f.y),f.z);
}
void main(){
  vec3 face=normalize(cross(dFdx(rel),dFdy(rel)));
  vec3 n=normalize(mix(normal,face,.49));
  float detail=rough(local*7.)+.53*rough(local*19.)+.34*rough(local*50.)+.22*rough(local*128.);
  vec3 dx=dFdx(rel),dy=dFdy(rel);
  float depth=.028*(length(dx)+length(dy));
  vec3 slope=normalize(cross(dx+depth*n*dFdx(detail),dy+depth*n*dFdy(detail)));
  float variation=rough(local*3.3);
  float light=smoothstep(-.21,.82,dot(normalize(n+.63*slope),uSun));
  light*=.5+.82*variation;
  float rim=pow(max(0.,1.-abs(dot(normalize(rel),n))),4.);
  vec3 tint=vec3(.89,.86,.80)*(.47+.49*detail);
  color=vec4(tint*(.004+shade*(light*1.32+.18*rim*(.20+light))),alpha);
}`;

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
    const y=(random()+random()+random()-1.5)*.091;
    const size=mesh ? .004+.022*Math.pow(random(),3.1) : .00057+.0029*random()**3;
    data.set([1.39+1.12*random(),random()*Math.PI*2,y,size],4*i);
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
    this.dust = program(gl,DUST_VS,DUST_FS);
    this.rock = program(gl,ROCK_VS,ROCK_FS);
    this.grains = ringParticles(gl, 185000, null);
    this.stones = ringParticles(gl, 3300, icosphere());
  }

  background(system) {
    const gl = this.gl, u = this.sky, cam = system.cam;
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    gl.useProgram(u.handle);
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
    const fraction = quality==="eco" ? .36 : quality==="ultra" ? 1 : .74;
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
      const box=bounds(cam,b.pos,b.radius*2.545,w,h);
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
        ...b, sunDir:SUN, eclipseRadius:b.slot ? system.main.radius : 0,
        ringDensity: b.slot ? b.ringDensity + (1.-b.ringDensity)*.78*Math.max(0,Math.min(1,(4.4-range)/1.72)) : b.ringDensity,
        auroraPower:b.terrain===0 || b.terrain===7 ? activity : 0,
      });
    }
    gl.disable(gl.SCISSOR_TEST);
    for (const {b,range} of visible) {
      const ratio = b.node.context?.ratio || 0;
      const active = ["working","collaborating","waiting_permission"].includes(b.node.live_state);
      const scale = b.radius*.029;
      renderer.drawStationMesh3D(cam,t,{
        model:mat4Model(b.station,[.22,-b.stationAngle+.91,.14],scale),
        sunDir:SUN, planetPos:b.pos, planetRadius:b.radius, planetAtmo:b.atmoCol,
        statusColor:ratio>=.9 ? [1,.34,.26] : ratio>=.7 ? [1,.76,.36] : [.46,.92,.86],
        signalPulse:active ? 1 : 0, thermalLoad:ratio,
      });
      if (range<5.04) this.particles(cam,b,t,quality);
    }
  }
}
