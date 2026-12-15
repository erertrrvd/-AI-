import { createCameraFrame, hashStr, makeRand } from "./volume.js";

// 尺度采用主星半径。摄影机、岩块、空间站、屏幕命中都从这里取同一帧坐标。
export const SUN = unit([.354, .362, -1]);
const TAU = Math.PI * 2;
const { sin, cos, atan2, hypot, sqrt, exp, min, max, abs } = Math;
const limit = (v, a, b) => max(a, min(b, v));
const mix = (a, b, t) => a + (b-a)*t;
function smooth(t) {
  const u = limit(t,0,1);
  return u*u*(3-2*u);
}
const ease = (lo, hi, t) => smooth((t-lo)/(hi-lo));
const offset = (p, dir, k) => p.map((v,i) => v + dir[i]*k);
const delta = (p, q) => p.map((v,i) => v - q[i]);
const blend = (p, q, t) => p.map((v,i) => mix(v, q[i], t));
const dot = (p, q) => p[0]*q[0] + p[1]*q[1] + p[2]*q[2];
function unit(p) {
  const len = Math.hypot(...p) || 1;
  return p.map(x => x/len);
}
function axis(yaw, pitch) {
  return [sin(yaw)*cos(pitch), sin(pitch), cos(yaw)*cos(pitch)];
}
const bearing = v => atan2(v[0], v[2]);
const latitude = v => atan2(v[1], hypot(v[0],v[2]));
const arc = (a,b) => atan2(sin(b-a), cos(b-a));

// 主色、亮区、散射色、冰尘反照率。第二层缩略球也使用同一组颜色。
const TYPES = [
  ["海洋", "#245a85", "#9fbfa0", "#509fe9", "#d8c9ad"],
  ["风暴", "#814525", "#ffd19a", "#d9a175", "#e7be86"],
  ["陨石坑", "#61564c", "#c3b5a8", "#b3a491", "#afa299"],
  ["冰裂", "#356c85", "#ccf3ff", "#7bd9ef", "#d2e6ef"],
  ["赤岩", "#792e1c", "#f4ac72", "#ed8250", "#cc8865"],
  ["云海", "#446e6d", "#c8ecdb", "#77d2c4", "#d2d3c3"],
  ["玄武岩", "#302e38", "#99877a", "#b48673", "#ada7a2"],
  ["冰巨星", "#214368", "#99c3dc", "#72afff", "#e7d6be"],
];

function rgb(hex) {
  return [1,3,5].map(i => parseInt(hex.slice(i,i+2),16)/255);
}

export function surface(id, terrain = (hashStr(id) >>> 28) % TYPES.length) {
  const seed = hashStr(id);
  const rand = makeRand(seed);
  const [name, mid, lit, air, ring] = TYPES[terrain];
  const tilt = .16 + rand()*.16;
  return {
    terrain, name, mid, lit, tilt, seed: .1 + rand()*31,
    pole: [sin(tilt),cos(tilt),0],
    colorMid: rgb(mid).map(x => x*(.75+rand()*.48)),
    colorLit: rgb(lit).map(x => x*(.90+rand()*.18)),
    atmoCol: rgb(air), ringCol: rgb(ring),
  };
}

function newBody(node, slot, used) {
  const rand = makeRand(hashStr(node.id));
  const child = slot !== 0;
  // 相邻会话优先分配不同地貌，已有卫星在数据刷新时保持材质和轨道。
  let terrain = (hashStr(node.id) >>> 28)%TYPES.length;
  for (let n = 0; n < TYPES.length && used.has(terrain); n++) terrain = (terrain+1)%TYPES.length;
  const moonKind = child ? 1 + ((slot-1)%4) : 0;
  if (child) terrain = [2,3,5,6][moonKind-1];
  const mat = surface(node.id,terrain);
  if (moonKind===3) Object.assign(mat,{name:"泰坦式卫星",atmoCol:[.92,.54,.20]});
  const radius = child ? .155+rand()*.096 : 1;
  const band = Math.floor((slot-1)/6);
  const orbit = child ? 3.55 + band*1.94 + ((slot-1)%3)*.41 : 0;
  const phase = [0, Math.PI, 1.92, 4.47, 2.92, 5.34][(slot-1)%6] || 0;
  return {
    ...mat, node, slot, radius, orbit, moonKind,
    phase: phase+band*.39+rand()*.11-.055,
    incline: (slot%2 ? 1 : -1)*(.14+rand()*.22),
    speed: child ? .084/Math.pow(orbit,1.5) : 0,
    ringDensity: child ? 0 : .76+rand()*.24,
    pos: [0,0,0], station: [0,0,0],
  };
}

function locate(body, time) {
  const phase = body.phase + time*body.speed;
  const a = body.orbit*cos(phase), b = body.orbit*sin(phase);
  const beta = body.incline;
  body.pos = [a, b*sin(beta), b*cos(beta)];
  // 空间站位于内环以内，轨道倾角独立于环面。
  const theta = body.seed + time*(body.slot ? .106 : .066);
  body.stationAngle = theta;
  const inclination = body.slot ? .52 : .37;
  const radial = [cos(theta),sin(inclination)*sin(theta),cos(inclination)*sin(theta)];
  const tangent = [-sin(theta),sin(inclination)*cos(theta),cos(inclination)*cos(theta)];
  body.station = offset(body.pos, radial, body.radius*(body.slot ? 1.34 : 1.19));
  body.stationRadial = radial;
  body.stationTangent = tangent;
}

// 轨道镜头的 yaw/pitch 指机位，pan/rise 只改变视轴。掠过碎石时，镜头保持朝向远方恒星。
function sweep(t, body, finish) {
  t=limit(t,0,33);
  if(body.slot){
    const travel=ease(0,16,t), retreat=ease(18,33,t);
    const yaw=body.phase+.7+1.18*travel;
    const pitch=mix(.14,.42,travel);
    const d=exp(mix(Math.log(mix(2.85,1.68,travel)),Math.log(7.8),retreat));
    return {d,yaw,pitch,pan:.15*(1-retreat),rise:-.06*(1-retreat)};
  }
  const lift=ease(14.8,21.0,t), pull=ease(20.2,30.5,t);
  const yaw=.348-.018*ease(0,14.8,t)-.105*ease(20,30,t);
  const pan=.348-.022*ease(0,14.8,t)-.326*ease(17.5,27.5,t);
  const pitch=-Math.atan(sin(yaw)*Math.tan(body.tilt))+.006+.32*lift;
  const lookPitch=mix(-Math.atan(sin(.348)*Math.tan(body.tilt)),.045,ease(18,27,t));
  const d=exp(mix(Math.log(2.43+.012*min(t,14.8)+.38*lift),Math.log(max(175,finish)),pull));
  return {d,yaw,pitch,pan,rise:lookPitch-pitch};
}

function poseFor(body, pose, pan) {
  const center = offset(body.pos, pan, body.radius);
  const eye = offset(center, axis(pose.yaw,pose.pitch), pose.d*body.radius);
  return {eye, yaw:pose.yaw-pose.pan, pitch:pose.pitch+pose.rise, distance:pose.d*body.radius};
}

// LVLH-like attitude: station X along velocity, Y toward local zenith.
export function stationModel(body, scale) {
  const x = body.stationTangent, y = body.stationRadial;
  const z = [x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0]];
  return new Float32Array([...x.map(v=>v*scale),0,...y.map(v=>v*scale),0,...z.map(v=>v*scale),0,...body.station,1]);
}
function stationShot(body) {
  const radial = unit(delta(body.station, body.pos));
  const side = body.stationTangent || unit([radial[2],0,-radial[0]]);
  const eye = offset(offset(body.station,radial,.17*body.radius),side,.13*body.radius);
  const aim = blend(body.station,body.pos,.045);
  const back = delta(eye,aim);
  return {eye, yaw:bearing(back), pitch:latitude(back), distance:hypot(...back)};
}

// 两个镜头之间从环面上方绕行，避免切换子对话时直穿主星。
function bridge(from,to,t) {
  const u = smooth(t);
  const scale = limit(sqrt(to.distance/max(.01,from.distance)),.25,4);
  const f = u/(u+(1-u)*scale);
  const eye = blend(from.eye,to.eye,f);
  const len = hypot(...delta(from.eye,to.eye));
  const lift = min(3,len*.31)*4*f*(1-f);
  eye[1] += lift;
  eye[2] += lift*.87;
  // 视轴始终跟着两个焦点之间的连线，抬高机位时也能看见飞越的天体。
  const aim = shot => offset(shot.eye,axis(shot.yaw,shot.pitch),-shot.distance);
  const back = delta(eye,blend(aim(from),aim(to),f));
  return {eye,yaw:bearing(back),pitch:latitude(back),distance:hypot(...back)};
}

function outsideBodies(eye, bodies) {
  for (const body of bodies) {
    const dir = delta(eye,body.pos);
    const distance = hypot(...dir);
    if (distance < body.radius*1.09) {
      eye = offset(body.pos,distance ? unit(dir) : [0,1,0],body.radius*1.09);
    }
  }
  return eye;
}

export class PlanetSystem {
  constructor(entry, id) {
    this.time = 0;
    this.elapsed = 0;
    this.pan = [0,0,0];
    this.sync(entry);
    this.select(id);
  }

  sync(entry) {
    this.entry = entry;
    const nodes = [entry.root,...entry.moons];
    const old = new Map(this.bodies?.map(body => [body.node.id,body]));
    const retained = nodes.map(n => old.get(n.id)).filter(Boolean);
    const slots = new Set(retained.map(b => b.slot));
    const used = new Set(retained.map(b => b.terrain));
    let next = 1;
    this.bodies = nodes.map((node,i) => {
      let b = old.get(node.id);
      if (!b) {
        if (used.size === TYPES.length) used.clear();
        while (slots.has(next)) next++;
        b = newBody(node,i ? next++ : 0,used);
        used.add(b.terrain);
        locate(b,this.time);
      }
      b.node = node;
      return b;
    });
    this.main = this.bodies[0];
    this.extent = this.bodies.reduce((r,b) => max(r,b.orbit+b.radius*2.5),2.6);
    if (this.target && !this.bodies.includes(this.target)) this.select(this.main.node.id,"overview");
  }

  select(id,mode="director") {
    this.target = this.bodies.find(b => b.node.id === id) || this.main;
    this.move(mode);
  }

  move(mode) {
    this.mode = mode;
    this.orbitCenter = null;
    this.elapsed = 0;
    this.pan = [0,0,0];
    this.transition = this.last ? {from:this.last,t:0,duration:mode==="director"?1.85:1.15} : null;
    const yaw = this.last?.yaw ?? .8;
    if (mode === "overview") {
      this.pose = {d:this.fit(),yaw:.79,pitch:.53,pan:0,rise:0};
    } else if (mode === "horizon") {
      this.pose = {d:1.44, yaw, pitch:.42, pan:.16, rise:-.65};
    } else if (mode === "ecliptic") {
      this.pose = {d:5.85, yaw, pitch:1.12, pan:0, rise:0};
    } else {
      this.pose = {d:4.35, yaw:1.38, pitch:.26, pan:0, rise:0};
    }
    if (mode === "director") this.pose = sweep(0,this.target,this.fit());
    this.goal = {...this.pose};
  }

  fit() {
    return max(5.6,this.extent*1.81);
  }

  get anchor() {
    return this.mode === "overview" ? this.main : this.target;
  }

  takeControl() {
    if (this.mode === "orbit" && !this.transition) return;
    const anchor = this.anchor;
    const last = this.last || poseFor(anchor,this.pose,this.pan);
    const rel = delta(last.eye,anchor.pos);
    const yaw = bearing(rel), pitch = latitude(rel);
    this.pose = {d:hypot(...rel)/anchor.radius, yaw, pitch,
      pan:arc(last.yaw,yaw),rise:last.pitch-pitch};
    this.pan = [0,0,0];
    // 全景由主星居中，接管时继续绕主星旋转。
    this.orbitCenter = anchor;
    this.mode = "orbit";
    this.transition = null;
    this.goal = {...this.pose,pan:0,rise:0};
  }

  zoom(deltaY) {
    this.takeControl();
    const r = (this.orbitCenter || this.target).radius;
    this.goal.d = limit(this.goal.d*exp(deltaY*.0011),1.14,max(190, this.fit()*3/r));
  }

  shift(x,y,z) {
    this.takeControl();
    const yaw = this.pose.yaw-this.pose.pan;
    const scale = this.pose.d;
    this.pan[0] += (cos(yaw)*x+sin(yaw)*z)*scale;
    this.pan[1] += y*scale;
    this.pan[2] += (-sin(yaw)*x+cos(yaw)*z)*scale;
  }

  step(dt,sim,spin,dragging,keys) {
    this.time += sim;
    for (const body of this.bodies) locate(body,this.time);
    if (keys.size) {
      const amount = k => keys.has(k) ? dt*.65 : 0;
      this.shift(amount("d")-amount("a"),amount("e")-amount("q"),amount("s")-amount("w"));
    }
    if (this.transition) {
      this.transition.t += dt;
      if (this.transition.t >= this.transition.duration) this.transition = null;
    }
    if (this.mode === "director") {
      if (spin && !dragging && !this.transition) this.elapsed = min(33,this.elapsed+dt);
      this.pose = sweep(this.elapsed,this.target,this.fit());
    } else {
      if (spin && !dragging && this.mode !== "station") this.goal.yaw += sim*.035;
      if (this.mode === "overview") this.goal.d = this.fit();
      for (const k in this.goal) {
        const rate = k === "pan" || k === "rise" ? 1.45 : 6;
        this.pose[k] = mix(this.pose[k],this.goal[k],1-exp(-dt*rate));
      }
    }
  }

  camera(aspect) {
    const center = this.mode === "orbit" && this.orbitCenter ? this.orbitCenter : this.anchor;
    let shot = this.mode === "station" ? stationShot(this.target) : poseFor(center,this.pose,this.pan);
    if (this.transition) {
      const {from,t,duration} = this.transition;
      shot = bridge(from,shot,t/duration);
    }
    shot.eye = outsideBodies(shot.eye,this.bodies);
    this.last = shot;
    const aim = offset(shot.eye,axis(shot.yaw,shot.pitch),-1);
    const fov = 2*Math.atan(.55431*max(1,1.50/aspect))*180/Math.PI;
    const cam = createCameraFrame(shot.eye,aim,[0,1,0],fov,aspect,.006,max(350,this.extent*5+hypot(...shot.eye)));
    this.cam = cam;
    return cam;
  }
}

// 射线与球面最近的正交点。选择卫星时尊重沿视线的前后顺序。
function rayDepth(origin,dir,body) {
  const v = delta(body.pos,origin);
  const t = dot(v,dir);
  if (t <= 0) return Infinity;
  const d = body.radius**2-dot(v,v)+t*t;
  return d < 0 ? Infinity : t-sqrt(d);
}

export function pickBody(system,x,y,w,h) {
  const cam = system.cam;
  if (!cam) return null;
  const ray = unit(offset(offset(cam.camFwd,cam.camRight,(2*x-w)*cam.tanHalfFov/h),
    cam.camUp,(h-2*y)*cam.tanHalfFov/h));
  let nearest = Infinity, hit = null;
  for (const b of system.bodies) {
    const t = rayDepth(cam.eye,ray,b);
    if (t < nearest) {hit=b;nearest=t;}
  }
  return hit;
}

export function visiblePoint(system,p) {
  const v = delta(p,system.cam.eye);
  const depth = hypot(...v), dir = unit(v);
  return !system.bodies.some(b => rayDepth(system.cam.eye,dir,b) < depth-.0001);
}

export function sunVisibility(system) {
  let vis = 1;
  for (const b of system.bodies) {
    const v = delta(b.pos,system.cam.eye);
    const d = dot(v,SUN);
    if (d <= 0) continue;
    const miss = hypot(...offset(v,SUN,-d));
    vis = min(vis,ease(-.046,.046,(miss-b.radius)/d));
  }
  return vis;
}

// 求球的透视轮廓包围框，供 GPU 裁剪和二维标注共用。
export function bounds(cam,p,r,w,h) {
  const v = delta(p,cam.eye);
  const z = dot(v,cam.camFwd);
  if (z+r <= cam.near || z-r >= cam.far) return null;
  if (z <= r) return {x:w/2,y:h/2,rx:w/2,ry:h/2,z};
  const a = z*z-r*r;
  const f = h/(2*cam.tanHalfFov);
  const x = dot(v,cam.camRight), y = dot(v,cam.camUp);
  const px = w*.5+f*x*z/a, py = h*.5-f*y*z/a;
  const rx = f*r*sqrt(a+x*x)/a, ry = f*r*sqrt(a+y*y)/a;
  if (px+rx<0 || px-rx>w || py+ry<0 || py-ry>h) return null;
  return {x:px,y:py,rx,ry,z};
}

