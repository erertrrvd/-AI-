/**
 * 真 3D 宇宙纪录片渲染内核（WebGL2）
 *
 * - 真正 4×4 透视投影与 3D 自由相机矩阵（无角度锁死）
 * - JWST / NASA 纪录片级 360° 球面动态深空穹顶：
 *   银道面星云与暗尘埃吸收裂谷 + 船底座式电离氢云墙 + 无穷深场红移微星 + 引力透镜微弧
 * - 8 种真实天文形态 3D 体积星系（GPU 开普勒差动自转 + 星云云团 + H-II 恒星形成区 + Token 径向激波）
 * - JWST 标志性六芒星光学衍射星芒（Diffraction Spikes）前景亮星 + 3D 动态宇宙长城纤维
 * - 可选 3D 空间真实哈勃影像柔和融合层
 */

const { sin, cos, PI, abs, pow, exp, sqrt, min, max, log } = Math;
const TAU = PI * 2;

export function makeRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function hashStr(str) {
  let h = 2166136261;
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

// ==================== 4×4 3D 矩阵数学 ====================

export function mat4Perspective(fovy, aspect, near, far) {
  const f = 1.0 / Math.tan(fovy * 0.5);
  const nf = 1.0 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

export function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xy /= len; xz /= len;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]);
}

export function mat4Mul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

/** 构造 TRS 3D 模型矩阵（平移 + ZXY 欧拉旋转 + 统一缩放） */
export function mat4Model(pos, rot, scale) {
  const cx = cos(rot[0]), sx = sin(rot[0]);
  const cy = cos(rot[1]), sy = sin(rot[1]);
  const cz = cos(rot[2]), sz = sin(rot[2]);

  const r00 = (cy * cz + sy * sx * sz) * scale;
  const r01 = (cx * sz) * scale;
  const r02 = (-sy * cz + cy * sx * sz) * scale;

  const r10 = (-cy * sz + sy * sx * cz) * scale;
  const r11 = (cx * cz) * scale;
  const r12 = (sy * sz + cy * sx * cz) * scale;

  const r20 = (sy * cx) * scale;
  const r21 = (-sx) * scale;
  const r22 = (cy * cx) * scale;

  return new Float32Array([
    r00, r01, r02, 0,
    r10, r11, r12, 0,
    r20, r21, r22, 0,
    pos[0], pos[1], pos[2], 1,
  ]);
}

export function project3D(vp, x, y, z, width, height) {
  const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12];
  const cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13];
  const cz = vp[2] * x + vp[6] * y + vp[10] * z + vp[14];
  const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
  if (cw <= 0.15) return null;
  const nx = cx / cw;
  const ny = cy / cw;
  const nz = cz / cw;
  return {
    x: (nx * 0.5 + 0.5) * width,
    y: (1.0 - (ny * 0.5 + 0.5)) * height,
    z: nz,
    w: cw,
    scale: height / (cw * 0.92),
  };
}

// ==================== 3D 星系与宇宙大尺度结构生成器 ====================

export const GALAXY_TYPES = [
  "M51 涡状双臂星系",
  "霍格天体 · 蓝环星系",
  "M104 草帽侧视星系",
  "NGC 1300 棒旋星系",
  "斯蒂芬相互作用星系",
  "NGC 7049 巨型椭圆尘埃系",
  "Holmberg II 不规则星云系",
  "M101 多臂风车星系",
];

/**
 * 生成单个 3D 星系的静态粒子顶点数据：
 * 每顶点 9 floats: [x, y, z, r, g, b, size, alpha, omega]
 * 注：size > 100 表示带 JWST 六芒星衍射星芒的前景超亮恒星（实际像素尺寸为 size - 100）
 */
export function buildGalaxyGeometry(type, count) {
  const rand = makeRand(type * 9973 + 1337);
  const gauss = () => (rand() + rand() + rand() - 1.5) * 0.92;
  const data = new Float32Array(count * 9);

  for (let i = 0; i < count; i++) {
    let x = 0, y = 0, z = 0;
    let r = pow(rand(), 0.72);
    let ang = rand() * TAU;
    let isCore = rand() < 0.17;
    let isHII = false;
    let isDust = false;
    let isGas = rand() < 0.14;
    let omega = 0.22 / (0.28 + r * 1.45);

    if (type === 5) {
      // NGC 7049 巨型椭圆星系 + 内环尘埃带
      const rr = pow(rand(), 1.55);
      const phi = Math.acos(2 * rand() - 1);
      x = rr * sin(phi) * cos(ang);
      y = rr * cos(phi) * 0.68;
      z = rr * sin(phi) * sin(ang) * 0.92;
      isCore = rr < 0.45;
      isDust = rr > 0.28 && rr < 0.52 && abs(y) < 0.045 && rand() < 0.45;
      omega = 0.08 / (0.4 + rr);
    } else if (type === 1) {
      // 霍格天体 / 车轮环状星系：金核 + 独立炽蓝外环 + 稀薄轮辐
      const sel = rand();
      if (sel < 0.24) {
        const rr = pow(rand(), 1.6) * 0.24;
        const phi = Math.acos(2 * rand() - 1);
        x = rr * sin(phi) * cos(ang);
        y = rr * cos(phi) * 0.75;
        z = rr * sin(phi) * sin(ang);
        isCore = true;
      } else if (sel < 0.86) {
        const rr = 0.76 + gauss() * 0.095;
        x = rr * cos(ang);
        z = rr * sin(ang);
        y = gauss() * 0.032;
        isHII = rand() < 0.14;
      } else {
        const spoke = Math.floor(rand() * 12) * (TAU / 12);
        const rr = 0.24 + rand() * 0.52;
        const a = spoke + rr * 0.45 + gauss() * 0.05;
        x = rr * cos(a);
        z = rr * sin(a);
        y = gauss() * 0.028;
      }
    } else if (type === 2) {
      // M104 草帽星系：宽广明亮核球 + 锋利扁平外盘 + 暗尘埃吸收带
      if (isCore || rand() < 0.32) {
        const rr = pow(rand(), 1.45) * 0.58;
        const phi = Math.acos(2 * rand() - 1);
        x = rr * sin(phi) * cos(ang);
        y = rr * cos(phi) * 0.52;
        z = rr * sin(phi) * sin(ang);
        isCore = true;
      } else {
        const rr = 0.35 + rand() * 0.72;
        const a = ang + 2.8 * log(1 + rr * 1.8);
        x = rr * cos(a);
        z = rr * sin(a);
        y = gauss() * 0.036;
        isDust = rr > 0.72 && rr < 0.96 && abs(y) < 0.025;
      }
    } else if (type === 3) {
      // NGC 1300 棒旋星系
      if (rand() < 0.28) {
        const bx = (rand() - 0.5) * 0.86;
        x = bx;
        z = gauss() * 0.085 * (1 - abs(bx) * 0.45);
        y = gauss() * 0.065;
        isCore = true;
      } else {
        const arm = rand() < 0.5 ? 0 : 1;
        const rr = 0.40 + pow(rand(), 0.78) * 0.65;
        const a = arm * PI + 3.2 * log(1 + (rr - 0.38) * 2.2) + gauss() * (0.11 + rr * 0.22);
        x = rr * cos(a);
        z = rr * sin(a);
        y = gauss() * (0.045 + 0.08 * exp(-rr * 3));
        isHII = sin(a * 5 + rr * 16) > 0.86;
      }
    } else if (type === 4) {
      // 斯蒂芬相互作用双星系
      const sub = rand() < 0.55 ? 1 : -1;
      const rr = pow(rand(), 0.75) * 0.55;
      if (rand() < 0.16) {
        const t = rand();
        x = sub * (0.28 + t * 0.78) + gauss() * 0.05;
        z = sub * (0.12 + t * t * 0.62) + gauss() * 0.05;
        y = sub * (t * 0.22) + gauss() * 0.04;
        isHII = rand() < 0.24;
      } else {
        const a = (rand() < 0.5 ? 0 : PI) + 3.4 * log(1 + rr * 2.4) + gauss() * 0.22;
        x = rr * cos(a) + sub * 0.36;
        z = rr * sin(a) * 0.82 + sub * 0.16;
        y = (rr * sin(a) * 0.35 * sub) + gauss() * 0.045;
        isCore = rr < 0.14;
        isHII = !isCore && rand() < 0.16;
      }
      omega = 0.16 / (0.35 + rr);
    } else if (type === 6) {
      // Holmberg II 不规则星系
      const cluster = Math.floor(rand() * 14);
      const ca = cluster * 2.39996;
      const cr = sqrt((cluster + 0.5) / 14) * 0.68;
      x = cos(ca) * cr + gauss() * 0.22;
      z = sin(ca) * cr + gauss() * 0.22;
      y = gauss() * 0.18;
      isHII = cluster % 3 === 1 && rand() < 0.44;
      isCore = cluster < 2 && rand() < 0.35;
      omega = 0.11;
    } else {
      // M51 双臂涡状 / M101 五臂风车
      const arms = type === 7 ? 5 : 2;
      if (isCore) {
        const rr = pow(rand(), 1.75) * 0.26;
        const phi = Math.acos(2 * rand() - 1);
        x = rr * sin(phi) * cos(ang);
        y = rr * cos(phi) * 0.55;
        z = rr * sin(phi) * sin(ang);
      } else {
        const arm = Math.floor(rand() * arms);
        const rr = 0.10 + pow(rand(), 0.72) * 0.94;
        const wind = type === 7 ? 3.1 : 3.95;
        let a = arm * (TAU / arms) + wind * log(1 + rr * 2.35) + gauss() * (0.10 + rr * 0.25);
        if (rand() < 0.14) a = rand() * TAU;
        x = rr * cos(a);
        z = rr * sin(a);
        y = gauss() * (0.032 + 0.10 * exp(-rr * 3.8));
        isHII = sin(a * 4.0 + rr * 18.0) > 0.85 && rr > 0.20 && rr < 0.86;
      }
    }

    // 真实天文黑体与电离星云光谱配色
    let cr, cg, cb;
    if (isDust) {
      cr = 0.22; cg = 0.12; cb = 0.07;
    } else if (isCore) {
      cr = 1.00; cg = 0.82; cb = 0.54;
    } else if (isHII) {
      cr = 1.00; cg = 0.34; cb = 0.58;
    } else if (type === 1) {
      cr = 0.46; cg = 0.78; cb = 1.00;
    } else if (type === 7) {
      cr = 0.68; cg = 0.72; cb = 1.00;
    } else if (type === 2) {
      cr = 0.98; cg = 0.86; cb = 0.68;
    } else {
      const dist = Math.hypot(x, z);
      const t = min(1, dist);
      cr = 0.96 * (1 - t) + 0.42 * t;
      cg = 0.84 * (1 - t) + 0.72 * t;
      cb = 0.68 * (1 - t) + 1.00 * t;
    }

    const radialFade = max(0.18, 1.0 - 0.52 * (x * x + z * z));
    let sz, alpha;
    if (isGas && !isDust) {
      sz = 13.0 + rand() * 24.0;
      alpha = (isCore ? 0.056 : isHII ? 0.050 : 0.028) * radialFade;
    } else if (isDust) {
      sz = 8.0 + rand() * 12.0;
      alpha = 0.014;
    } else {
      sz = 1.05 + pow(rand(), 6.5) * 4.2;
      alpha = (isCore ? 0.68 : 0.26 + rand() * 0.62) * radialFade;
    }

    const o = i * 9;
    data[o] = x;
    data[o + 1] = y;
    data[o + 2] = z;
    data[o + 3] = cr;
    data[o + 4] = cg;
    data[o + 5] = cb;
    data[o + 6] = sz;
    data[o + 7] = alpha;
    data[o + 8] = omega;
  }

  return data;
}

/**
 * 生成 3D 宇宙长城（Cosmic Web 暗物质纤维网络）+ 浩瀚 3D 深空星海（含 JWST 六芒星芒亮星）
 */
export function buildCosmicWebAndStars(webCount, starCount) {
  const rand = makeRand(20261213);
  const gauss = () => (rand() + rand() + rand() - 1.5);
  const total = webCount + starCount;
  const data = new Float32Array(total * 9);

  // 1) 三维宇宙纤维网（大尺度暗物质纤维与星系团超节点）
  const nodes = Array.from({ length: 28 }, (_, i) => {
    const a = (i / 28) * TAU * 1.6 - 2.0;
    const rad = 24 + sin(i * 1.25) * 14 + gauss() * 5;
    return [
      cos(a) * rad,
      sin(i * 0.68) * 14 + gauss() * 3.8,
      sin(a) * rad - 10,
    ];
  });

  for (let i = 0; i < webCount; i++) {
    const k = Math.floor(rand() * (nodes.length - 1));
    const a = nodes[k];
    const b = nodes[(k + 1 + (i % 5 === 0 ? 2 : 0)) % nodes.length];
    const t = rand();
    const spread = 0.8 + 3.4 * pow(sin(t * PI), 1.35);
    const x = a[0] + (b[0] - a[0]) * t + gauss() * spread;
    const y = a[1] + (b[1] - a[1]) * t + gauss() * spread * 0.72;
    const z = a[2] + (b[2] - a[2]) * t + gauss() * spread;

    const gas = rand() < 0.16;
    const warm = i % 5 === 0;
    const o = i * 9;
    data[o] = x;
    data[o + 1] = y;
    data[o + 2] = z;
    data[o + 3] = warm ? 0.96 : 0.34;
    data[o + 4] = warm ? 0.68 : 0.58;
    data[o + 5] = warm ? 0.44 : 1.00;
    data[o + 6] = gas ? 22.0 + rand() * 26.0 : 1.05 + pow(rand(), 5.0) * 3.0;
    data[o + 7] = gas ? 0.014 : 0.095 + rand() * 0.24;
    data[o + 8] = 0.007;
  }

  // 2) 浩瀚 3D 立体深空星海（覆盖半径 14 ~ 145 的无垠球域，含 JWST 六芒星衍射亮星）
  for (let i = 0; i < starCount; i++) {
    const u = rand() * 2 - 1;
    const th = rand() * TAU;
    const sr = sqrt(1 - u * u);
    const dist = 15 + pow(rand(), 0.58) * 130;
    const x = dist * sr * cos(th);
    const y = dist * u;
    const z = dist * sr * sin(th);

    const spec = rand();
    let cr, cg, cb;
    if (spec < 0.20) { cr = 1.00; cg = 0.83; cb = 0.58; }       // K/G 型暖金恒星
    else if (spec < 0.52) { cr = 0.92; cg = 0.96; cb = 1.00; }  // A/F 型纯白恒星
    else if (spec < 0.84) { cr = 0.62; cg = 0.82; cb = 1.00; }  // O/B 型炽蓝巨星
    else { cr = 1.00; cg = 0.55; cb = 0.62; }                   // M 型红巨星/红移星

    const isSpiked = rand() < 0.022 && dist < 85; // 约 2.2% 前景亮星带 JWST 六芒星衍射星芒
    const bright = !isSpiked && rand() < 0.06;
    const o = (webCount + i) * 9;
    data[o] = x;
    data[o + 1] = y;
    data[o + 2] = z;
    data[o + 3] = cr;
    data[o + 4] = cg;
    data[o + 5] = cb;
    // size > 100 编码为六芒星芒亮星
    data[o + 6] = isSpiked
      ? 100.0 + 16.0 + rand() * 14.0
      : bright
      ? 3.8 + rand() * 3.4
      : 1.0 + pow(rand(), 3.0) * 2.2;
    data[o + 7] = isSpiked ? 0.96 : bright ? 0.86 : 0.20 + rand() * 0.52;
    data[o + 8] = 0.003 * (rand() - 0.5);
  }

  return data;
}

// ==================== WebGL2 着色器源码 ====================

// 通道 1：JWST / NASA 纪录片级 360° 动态深空穹顶着色器
const SKY_VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = pos;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.999, 1.0);
}
`;

const SKY_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform float uAspect;
uniform float uTime;
uniform float uEnergy;
uniform float uWarp;
uniform sampler2D uSkyDeep;
uniform sampler2D uSkyNebula;
uniform float uSkyReady;
out vec4 fragColor;

float hash3(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
        mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
        mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

vec2 mirrorUv(vec2 uv) {
  vec2 m = mod(uv, 2.0);
  return vec2(m.x > 1.0 ? 2.0 - m.x : m.x, m.y > 1.0 ? 2.0 - m.y : m.y);
}

vec3 sampleWebbDome(vec3 dir, float t) {
  float lon = atan(dir.z, dir.x) / 6.2831853 + 0.5;
  float lat = asin(clamp(dir.y, -1.0, 1.0)) / 3.1415926 + 0.5;

  // 层 1：JWST 韦伯首个超深场 SMACS 0723 实拍（极慢深空视差漂移）
  vec2 uvDeep = mirrorUv(vec2((lon + t * 0.0028) * 3.0, lat * 2.0));
  vec3 deep = texture(uSkyDeep, uvDeep).rgb;
  deep = pow(max(deep, vec3(0.0)), vec3(1.18)) * 0.82;

  // 层 2：JWST 船底座「宇宙悬崖」星云实拍（带动态流体星云扰动与柔和呼吸脉动）
  float band = exp(-abs(dir.y * 0.78 + dir.x * 0.42 - dir.z * 0.25) * 2.8);
  float swirl = noise3(dir * 3.2 + vec3(t * 0.035, -t * 0.02, t * 0.028));
  vec2 uvNeb = mirrorUv(vec2(
    (lon - t * 0.0045) * 2.0 + 0.25 + (swirl - 0.5) * 0.035,
    clamp(lat * 1.45 - 0.22 + (swirl - 0.5) * 0.025, 0.0, 1.0)
  ));
  vec3 neb = texture(uSkyNebula, uvNeb).rgb;
  float breath = 0.44 + 0.10 * sin(t * 0.45 + swirl * 4.0) + uEnergy * 0.16;
  neb = pow(max(neb, vec3(0.0)), vec3(1.32)) * breath;

  // 层 3：动态流动的电离星际气体薄纱（随时间真实游弋，让背景始终鲜活）
  float gasFlow = noise3(dir * 4.5 + vec3(t * 0.055, t * 0.025, -t * 0.04));
  float gasMask = smoothstep(0.45, 0.86, gasFlow) * band;
  vec3 auroraGas = mix(vec3(0.04, 0.14, 0.26), vec3(0.22, 0.09, 0.16), swirl) * gasMask * 0.52;

  return deep + neb * band + auroraGas;
}

vec3 deepFieldStars(vec3 dir, float scale, float threshold, float sharpness, float t) {
  vec3 p = dir * scale;
  vec3 cell = floor(p);
  vec3 f = fract(p) - 0.5;
  float h = hash3(cell);
  if (h < threshold) return vec3(0.0);
  vec3 jitter = vec3(hash3(cell + 11.7), hash3(cell + 23.4), hash3(cell + 37.1)) - 0.5;
  float d = length(f - jitter * 0.72);
  float star = exp(-d * d * sharpness);
  float tw = 0.76 + 0.24 * sin(t * 2.8 + h * 150.0);
  vec3 tint = mix(vec3(0.68, 0.86, 1.0), vec3(1.0, 0.84, 0.62), fract(h * 29.7));
  return tint * star * tw * pow(smoothstep(threshold, 1.0, h), 1.35);
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  // 星际跃迁（切换宇宙/星系/星球层级）时的径向微拉伸星光感
  vec2 warpedNdc = ndc * (1.0 - uWarp * 0.09);
  vec3 dir = normalize(uCamFwd + uCamRight * (warpedNdc.x * uAspect * 0.52) + uCamUp * (warpedNdc.y * 0.52));

  vec3 col = vec3(0.004, 0.007, 0.016);
  if (uSkyReady > 0.5) {
    col += sampleWebbDome(dir, uTime);
  }
  col += deepFieldStars(dir, 190.0, 0.968, 88.0, uTime) * 0.48;

  // 跃迁瞬间的柔和冷蓝径向星云闪晕
  float rad = length(ndc);
  col += vec3(0.18, 0.45, 0.75) * smoothstep(0.25, 1.15, rad) * uWarp * 0.26;

  float vig = 1.0 - dot(ndc, ndc) * 0.16;
  fragColor = vec4(col * vig, 1.0);
}
`;

// 通道 2：3D 差动自转星系 / 宇宙长城 / 深空星海（含 JWST 六芒星衍射星芒）
const STAR_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aTint;
layout(location = 2) in vec3 aMeta; // x=size(>100为六芒星芒), y=alpha, z=omega

uniform mat4 uViewProj;
uniform mat4 uModel;
uniform float uTime;
uniform float uPixelRatio;
uniform float uBrightness;
uniform float uPulseRadius;
uniform float uPulseAmp;

out vec4 vColor;
out float vMode; // 0=普通恒星, 1=柔和体积星云, 2=JWST六芒星衍射亮星

void main() {
  float ang = uTime * aMeta.z;
  float ca = cos(ang), sa = sin(ang);
  vec3 p = vec3(aPos.x * ca - aPos.z * sa, aPos.y, aPos.x * sa + aPos.z * ca);

  float r = length(p.xz);
  float wave = exp(-pow((r - uPulseRadius) * 6.5, 2.0)) * uPulseAmp;

  vec4 world = uModel * vec4(p, 1.0);
  vec4 clip = uViewProj * world;
  gl_Position = clip;

  bool isSpiked = aMeta.x > 99.0;
  float rawSize = isSpiked ? (aMeta.x - 100.0) : aMeta.x;
  float invW = max(0.6, clip.w);
  float scale = (rawSize * uPixelRatio * 18.0) / invW;
  gl_PointSize = isSpiked
    ? clamp(scale * 1.45, 10.0, 64.0)
    : clamp(scale * (1.0 + wave * 0.45), 1.15, 76.0);

  float twinkle = 0.85 + 0.15 * sin(uTime * 2.6 + aPos.x * 19.0 + aPos.z * 23.0);
  vec3 rgb = mix(aTint, vec3(0.68, 0.96, 1.0), wave * 0.55);
  float alpha = aMeta.y * uBrightness * twinkle * (1.0 + wave * 1.1);

  vColor = vec4(rgb, alpha);
  vMode = isSpiked ? 2.0 : (rawSize >= 7.5 ? 1.0 : 0.0);
}
`;

const STAR_FRAG = `#version 300 es
precision highp float;
in vec4 vColor;
in float vMode;
out vec4 fragColor;

void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 > 1.0) discard;

  float shape;
  if (vMode > 1.5) {
    // JWST 标志性 6 尖光学衍射星芒 + 水平微副芒 + 珠宝核心
    float core = exp(-r2 * 42.0) * 1.35;
    float halo = exp(-r2 * 7.5) * 0.34;
    // 三个对称轴向：0°, 60°, 120°
    float s1 = exp(-abs(q.y) * 28.0) * exp(-abs(q.x) * 2.6);
    vec2 q60 = vec2(q.x * 0.5 - q.y * 0.866025, q.x * 0.866025 + q.y * 0.5);
    float s2 = exp(-abs(q60.y) * 28.0) * exp(-abs(q60.x) * 2.6);
    vec2 q120 = vec2(q.x * 0.5 + q.y * 0.866025, -q.x * 0.866025 + q.y * 0.5);
    float s3 = exp(-abs(q120.y) * 28.0) * exp(-abs(q120.x) * 2.6);
    float spikes = (s1 + s2 + s3) * 0.58 * (1.0 - r2);
    shape = core + halo + spikes;
  } else if (vMode > 0.5) {
    shape = pow(1.0 - r2, 2.4);
  } else {
    float core = exp(-r2 * 8.5);
    float halo = exp(-r2 * 2.4) * 0.36;
    shape = core + halo;
  }

  vec3 col = vColor.rgb * shape * vColor.a;
  col = col / (1.0 + col * 0.42);
  fragColor = vec4(col, shape * vColor.a);
}
`;

// 通道 3：3D 空间真实哈勃影像柔和融合面片
const PLATE_VERT = `#version 300 es
precision highp float;
uniform mat4 uViewProj;
uniform mat4 uModel;
out vec2 vUv;
void main() {
  vec2 corners[4] = vec2[4](vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(-1.0, 1.0), vec2(1.0, 1.0));
  vec2 c = corners[gl_VertexID];
  vUv = c * 0.5 + 0.5;
  vec4 world = uModel * vec4(c.x, 0.0, c.y, 1.0);
  gl_Position = uViewProj * world;
}
`;

const PLATE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uOpacity;
out vec4 fragColor;
void main() {
  vec2 d = vUv * 2.0 - 1.0;
  float rad = length(d);
  if (rad > 1.0) discard;
  vec4 tex = texture(uTex, vUv);
  float vig = 1.0 - smoothstep(0.45, 0.98, rad);
  float lum = max(tex.r, max(tex.g, tex.b));
  float a = tex.a * vig * smoothstep(0.02, 0.22, lum) * uOpacity;
  fragColor = vec4(tex.rgb * a, a);
}
`;

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const msg = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(`Shader error: ${msg}`);
  }
  return s;
}

function linkProgram(gl, vsSrc, fsSrc) {
  const p = gl.createProgram();
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(`Program link error: ${gl.getProgramInfoLog(p)}`);
  }
  return p;
}

export class CosmicRenderer {
  constructor(gl) {
    this.gl = gl;
    this.skyProg = linkProgram(gl, SKY_VERT, SKY_FRAG);
    this.starProg = linkProgram(gl, STAR_VERT, STAR_FRAG);
    this.plateProg = linkProgram(gl, PLATE_VERT, PLATE_FRAG);

    this.skyU = {
      camRight: gl.getUniformLocation(this.skyProg, "uCamRight"),
      camUp: gl.getUniformLocation(this.skyProg, "uCamUp"),
      camFwd: gl.getUniformLocation(this.skyProg, "uCamFwd"),
      aspect: gl.getUniformLocation(this.skyProg, "uAspect"),
      time: gl.getUniformLocation(this.skyProg, "uTime"),
      energy: gl.getUniformLocation(this.skyProg, "uEnergy"),
      warp: gl.getUniformLocation(this.skyProg, "uWarp"),
      skyDeep: gl.getUniformLocation(this.skyProg, "uSkyDeep"),
      skyNebula: gl.getUniformLocation(this.skyProg, "uSkyNebula"),
      skyReady: gl.getUniformLocation(this.skyProg, "uSkyReady"),
    };

    this.skyDeepTex = this._createSkyTex("/styles/bg_webb_deep.jpg");
    this.skyNebulaTex = this._createSkyTex("/styles/bg_carina.jpg");
    this._skyLoadedCount = 0;

    this.starU = {
      vp: gl.getUniformLocation(this.starProg, "uViewProj"),
      model: gl.getUniformLocation(this.starProg, "uModel"),
      time: gl.getUniformLocation(this.starProg, "uTime"),
      dpr: gl.getUniformLocation(this.starProg, "uPixelRatio"),
      bright: gl.getUniformLocation(this.starProg, "uBrightness"),
      pulseR: gl.getUniformLocation(this.starProg, "uPulseRadius"),
      pulseA: gl.getUniformLocation(this.starProg, "uPulseAmp"),
    };

    this.plateU = {
      vp: gl.getUniformLocation(this.plateProg, "uViewProj"),
      model: gl.getUniformLocation(this.plateProg, "uModel"),
      opacity: gl.getUniformLocation(this.plateProg, "uOpacity"),
    };

    this.emptyVao = gl.createVertexArray();
    this.starVao = gl.createVertexArray();
    this.starBuf = gl.createBuffer();
    gl.bindVertexArray(this.starVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.starBuf);
    const stride = 9 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 24);
    gl.bindVertexArray(null);

    this.textures = new Map();
    this.offsets = [];
    this.counts = [];
    this.webOffset = 0;
    this.webCount = 0;
    this.starOffset = 0;
    this.starCount = 0;
  }

  uploadQuality(quality) {
    const gl = this.gl;
    const perGalaxy = ({ eco: 5400, standard: 12000, ultra: 23000 })[quality] || 12000;
    const webN = ({ eco: 6500, standard: 15000, ultra: 26000 })[quality] || 15000;
    const starN = ({ eco: 3200, standard: 6400, ultra: 11000 })[quality] || 6400;

    const totalVerts = perGalaxy * GALAXY_TYPES.length + webN + starN;
    const merged = new Float32Array(totalVerts * 9);
    this.offsets = [];
    this.counts = [];

    let cursor = 0;
    for (let t = 0; t < GALAXY_TYPES.length; t++) {
      const gData = buildGalaxyGeometry(t, perGalaxy);
      merged.set(gData, cursor * 9);
      this.offsets.push(cursor);
      this.counts.push(perGalaxy);
      cursor += perGalaxy;
    }

    const bgData = buildCosmicWebAndStars(webN, starN);
    merged.set(bgData, cursor * 9);
    this.webOffset = cursor;
    this.webCount = webN;
    this.starOffset = cursor + webN;
    this.starCount = starN;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.starBuf);
    gl.bufferData(gl.ARRAY_BUFFER, merged, gl.STATIC_DRAW);
  }

  _createSkyTex(url) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(
      gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array([3, 6, 14, 255])
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const img = new Image();
    img.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      this._skyLoadedCount = (this._skyLoadedCount || 0) + 1;
    };
    img.src = url;
    return tex;
  }

  drawSky(camRight, camUp, camFwd, aspect, time, energy, warp = 0.0) {
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.useProgram(this.skyProg);
    gl.uniform3fv(this.skyU.camRight, camRight);
    gl.uniform3fv(this.skyU.camUp, camUp);
    gl.uniform3fv(this.skyU.camFwd, camFwd);
    gl.uniform1f(this.skyU.aspect, aspect);
    gl.uniform1f(this.skyU.time, time);
    gl.uniform1f(this.skyU.energy, energy);
    gl.uniform1f(this.skyU.warp, warp);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.skyDeepTex);
    gl.uniform1i(this.skyU.skyDeep, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.skyNebulaTex);
    gl.uniform1i(this.skyU.skyNebula, 1);
    gl.uniform1f(this.skyU.skyReady, this._skyLoadedCount >= 1 ? 1.0 : 0.0);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
    gl.enable(gl.BLEND);
  }

  beginStars(vp, time, dpr) {
    const gl = this.gl;
    gl.useProgram(this.starProg);
    gl.bindVertexArray(this.starVao);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniformMatrix4fv(this.starU.vp, false, vp);
    gl.uniform1f(this.starU.time, time);
    gl.uniform1f(this.starU.dpr, dpr);
  }

  drawStarBatch(offset, count, modelMat, brightness, pulseR = -1, pulseA = 0) {
    const gl = this.gl;
    gl.uniformMatrix4fv(this.starU.model, false, modelMat);
    gl.uniform1f(this.starU.bright, brightness);
    gl.uniform1f(this.starU.pulseR, pulseR);
    gl.uniform1f(this.starU.pulseA, pulseA);
    gl.drawArrays(gl.POINTS, offset, count);
  }

  endStars() {
    this.gl.bindVertexArray(null);
  }

  drawPlate3D(image, vp, modelMat, opacity) {
    if (!image || opacity <= 0.01) return;
    const gl = this.gl;
    let tex = this.textures.get(image);
    if (!tex) {
      tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      this.textures.set(image, tex);
    }
    gl.useProgram(this.plateProg);
    gl.bindVertexArray(this.emptyVao);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniformMatrix4fv(this.plateU.vp, false, vp);
    gl.uniformMatrix4fv(this.plateU.model, false, modelMat);
    gl.uniform1f(this.plateU.opacity, opacity);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }
}
