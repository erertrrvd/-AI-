import { buildStationMesh } from "./station-mesh.js";
/**
 * 真 3D 物理写实宇宙与电影级 HDR 渲染内核（WebGL2）
 *
 * 架构原则（整体真实感重构）：
 * 1. 唯一 CameraFrame：天空穹顶、黑洞引力透镜、GPU 行星、3D 金属空间站、星系粒子、
 *    真实哈勃面片及 2D 取景器投影全部共享同一份 view/proj/vp/tanHalfFovY，彻底消除各层滑动。
 * 2. 统一线性 HDR + 真实硬件深度缓冲（RGBA16F + DEPTH_COMPONENT24）：
 *    - GPU 主行星与黑洞写入精确 gl_FragDepth
 *    - 3D 程序化金属空间站开启 DEPTH_TEST，绕行至行星背面时被弧形地平线像素级真实遮挡
 * 3. 统一物理光照与单次后处理：
 *    - 全部着色器输出线性 HDR 辐射亮度，统一经由四通道物理 Bloom 泛光、相机自动曝光、
 *      单次全局 ACES 电影色调映射、极克制色差/暗角/微胶片颗粒与 sRGB 校正输出。
 * 4. 真实天文光学细节：
 *    - 静止无漂移深空穹顶；卡冈图雅黑洞逃逸光线重新采样真实深空背景形成爱因斯坦引力透镜弧；
 *    - 3D 程序化金属空间站（桁架、居住舱、双离心旋转重力环、太阳翼、散热板、通信天线）
 *      带 GGX 金属反光、解析行星本影遮阳与行星反照光。
 */

const { sin, cos, tan, PI, abs, pow, exp, sqrt, min, max, log } = Math;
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

// ==================== 4×4 3D 矩阵数学与唯一 CameraFrame ====================

export function mat4Perspective(fovy, aspect, near, far) {
  const f = 1.0 / tan(fovy * 0.5);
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

/** 唯一 CameraFrame：确保 WebGL 全通道与 Canvas 2D 取景器使用 100% 一致的焦距与透视 */
export function createCameraFrame(eye, target, up, fovDeg, aspect, near = 0.2, far = 260.0) {
  const fovY = (fovDeg * PI) / 180;
  const tanHalfFov = tan(fovY * 0.5);
  const proj = mat4Perspective(fovY, aspect, near, far);
  const view = mat4LookAt(eye, target, up);
  const vp = mat4Mul(proj, view);
  return {
    eye,
    target,
    view,
    proj,
    vp,
    camRight: [view[0], view[4], view[8]],
    camUp: [view[1], view[5], view[9]],
    camFwd: [-view[2], -view[6], -view[10]],
    fovY,
    tanHalfFov,
    aspect,
    near,
    far,
  };
}

/** 与 WebGL 透视矩阵精确一致的 3D -> 屏幕投影（scale = 世界单位 1.0 在该深度下的精确像素高度） */
export function project3D(camOrVp, x, y, z, width, height) {
  const vp = camOrVp.vp || camOrVp;
  const tanHalf = camOrVp.tanHalfFov || 0.4244748;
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
    // 精确像素焦距：f_y = H / (2 * tan(fovY/2))，世界半径 R 的屏幕像素半径即为 R * scale
    scale: height / (2.0 * cw * tanHalf),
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
    // 统一星系整体缓慢角速度（与 3D 哈勃照片共享同一旋转矩阵，避免滑动撕裂）
    let omega = 0.028 / (0.35 + r * 1.4);

    if (type === 5) {
      const rr = pow(rand(), 1.55);
      const phi = Math.acos(2 * rand() - 1);
      x = rr * sin(phi) * cos(ang);
      y = rr * cos(phi) * 0.68;
      z = rr * sin(phi) * sin(ang) * 0.92;
      isCore = rr < 0.45;
      isDust = rr > 0.28 && rr < 0.52 && abs(y) < 0.045 && rand() < 0.45;
      omega = 0.015;
    } else if (type === 1) {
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
      omega = 0.022;
    } else if (type === 6) {
      const cluster = Math.floor(rand() * 14);
      const ca = cluster * 2.39996;
      const cr = sqrt((cluster + 0.5) / 14) * 0.68;
      x = cos(ca) * cr + gauss() * 0.22;
      z = sin(ca) * cr + gauss() * 0.22;
      y = gauss() * 0.18;
      isHII = cluster % 3 === 1 && rand() < 0.44;
      isCore = cluster < 2 && rand() < 0.35;
      omega = 0.015;
    } else {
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

    let cr, cg, cb;
    if (isDust) {
      cr = 0.16; cg = 0.09; cb = 0.05;
    } else if (isCore) {
      cr = 1.00; cg = 0.84; cb = 0.58;
    } else if (isHII) {
      cr = 0.96; cg = 0.36; cb = 0.56;
    } else if (type === 1) {
      cr = 0.48; cg = 0.78; cb = 1.00;
    } else if (type === 7) {
      cr = 0.68; cg = 0.76; cb = 1.00;
    } else if (type === 2) {
      cr = 0.98; cg = 0.86; cb = 0.68;
    } else {
      const dist = Math.hypot(x, z);
      const t = min(1, dist);
      cr = 0.96 * (1 - t) + 0.46 * t;
      cg = 0.84 * (1 - t) + 0.74 * t;
      cb = 0.68 * (1 - t) + 1.00 * t;
    }

    const radialFade = max(0.16, 1.0 - 0.52 * (x * x + z * z));
    let sz, alpha;
    if (isGas && !isDust) {
      sz = 12.0 + rand() * 22.0;
      alpha = (isCore ? 0.042 : isHII ? 0.036 : 0.022) * radialFade;
    } else if (isDust) {
      sz = 7.0 + rand() * 10.0;
      alpha = 0.011;
    } else {
      sz = 1.0 + pow(rand(), 6.5) * 3.8;
      alpha = (isCore ? 0.58 : 0.22 + rand() * 0.52) * radialFade;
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

export function buildCosmicWebAndStars(webCount, starCount) {
  const rand = makeRand(20261213);
  const gauss = () => (rand() + rand() + rand() - 1.5);
  const total = webCount + starCount;
  const data = new Float32Array(total * 9);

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
    data[o + 3] = warm ? 0.92 : 0.34;
    data[o + 4] = warm ? 0.68 : 0.56;
    data[o + 5] = warm ? 0.44 : 0.96;
    data[o + 6] = gas ? 20.0 + rand() * 24.0 : 1.0 + pow(rand(), 5.0) * 2.6;
    data[o + 7] = gas ? 0.011 : 0.08 + rand() * 0.20;
    data[o + 8] = 0.0; // 宇宙长城保持静止稳定参照，不人为乱转
  }

  for (let i = 0; i < starCount; i++) {
    const u = rand() * 2 - 1;
    const th = rand() * TAU;
    const sr = sqrt(1 - u * u);
    const dist = 22 + pow(rand(), 0.55) * 165;
    const x = dist * sr * cos(th);
    const y = dist * u;
    const z = dist * sr * sin(th);

    const spec = rand();
    let cr, cg, cb;
    if (spec < 0.22) { cr = 1.00; cg = 0.84; cb = 0.60; }
    else if (spec < 0.58) { cr = 0.94; cg = 0.96; cb = 1.00; }
    else if (spec < 0.86) { cr = 0.66; cg = 0.84; cb = 1.00; }
    else { cr = 1.00; cg = 0.60; cb = 0.58; }

    // 极克制的 JWST 6 尖衍射前景星（0.9% 比例，避免满屏星芒喧宾夺主）
    const isSpiked = rand() < 0.009 && dist < 85;
    const bright = !isSpiked && rand() < 0.045;
    const o = (webCount + i) * 9;
    data[o] = x;
    data[o + 1] = y;
    data[o + 2] = z;
    data[o + 3] = cr;
    data[o + 4] = cg;
    data[o + 5] = cb;
    data[o + 6] = isSpiked
      ? 100.0 + 13.0 + rand() * 10.0
      : bright
      ? 3.2 + rand() * 2.6
      : 0.95 + pow(rand(), 3.2) * 1.9;
    data[o + 7] = isSpiked ? 0.85 : bright ? 0.78 : 0.16 + rand() * 0.44;
    data[o + 8] = 0.0; // 背景恒星完全固定在天球上，镜头旋转才有真实航天惯性感
  }

  return data;
}

// ==================== 真 3D 程序化金属空间站几何网格生成器 ====================
// 顶点格式：8 floats/vert = [x, y, z, nx, ny, nz, matId, groupFlag]
// groupFlag: 0 = 静止主体（主桁架/居住舱/太阳翼/散热板/通信天线）, 1 = 正向旋转离心环, -1 = 反向旋转离心环
// matId: 0=白色隔热舱体, 1=深钛合金桁架, 2=金蓝光伏太阳翼, 3=暖白舷窗/灯带, 4=通信脉冲天线

// Geometry moved to station-mesh.js (V4).

// ==================== WebGL2 线性 HDR 着色器管线 ====================

export const FULLSCREEN_VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = pos;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.9999, 1.0);
}
`;

// 通道 1：真实物理动态深空穹顶（无接缝球面银河尘埃裂谷 + 普朗克黑体多色恒星 + 远景彗星双尾 + 太阳光学）
const SKY_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform vec3 uSunDir;
uniform float uAspect;
uniform float uTanHalfFov;
uniform float uTime;
uniform float uWarp;
uniform float uShowSun;
uniform float uEnergy;
uniform sampler2D uSkyDeep;
uniform sampler2D uSkyNebula;
uniform float uSkyReady;
out vec4 fragColor;

float hash3(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float vnoise(vec3 p) {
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

float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = p * 2.05 + vec3(2.3, 4.1, 1.9);
    a *= 0.5;
  }
  return v;
}

// 普朗克黑体恒星光谱（3000K 红矮星 -> 5800K 太阳白 -> 25000K O/B 型炽蓝巨星）
vec3 blackbodyTint(float t) {
  vec3 cRed = vec3(1.00, 0.58, 0.36);
  vec3 cSun = vec3(1.00, 0.94, 0.86);
  vec3 cBlue = vec3(0.62, 0.82, 1.00);
  return t < 0.5 ? mix(cRed, cSun, t * 2.0) : mix(cSun, cBlue, (t - 0.5) * 2.0);
}

// 无接缝三平面球面采样（彻底消除经度接缝与镜像对称伪影！）
vec3 sampleTriplanar(sampler2D tex, vec3 dir, float scale) {
  vec3 w = pow(abs(dir), vec3(4.0));
  w /= max(0.0001, w.x + w.y + w.z);
  vec3 cx = texture(tex, fract(dir.yz * scale + 0.5)).rgb;
  vec3 cy = texture(tex, fract(dir.xz * scale + 0.5)).rgb;
  vec3 cz = texture(tex, fract(dir.xy * scale + 0.5)).rgb;
  return cx * w.x + cy * w.y + cz * w.z;
}

// 真实三维银道面 + 暗分子云尘埃吸收裂谷（Great Rift）+ H-II 电离星云
vec3 sampleAstrophysicalSky(vec3 dir, float t) {
  vec3 col = vec3(0.0004, 0.0008, 0.0018);

  // 1) 无接缝 JWST 深场底纹（极暗克制，还原深空真实遥远星系微尘）
  if (uSkyReady > 0.5) {
    vec3 deep = sampleTriplanar(uSkyDeep, dir, 0.95);
    col += pow(max(deep - vec3(0.028), vec3(0.0)), vec3(2.35)) * 0.34;
  }

  // 2) 真实倾斜银道面坐标系（模拟银河系银盘 + 银心核球 + 暗尘埃裂谷）
  vec3 gUp = normalize(vec3(0.36, 0.86, -0.35));
  vec3 gRight = normalize(cross(vec3(0.0, 1.0, 0.0), gUp));
  vec3 gFwd = cross(gUp, gRight);
  float galLat = dot(dir, gUp);
  float galLon = atan(dot(dir, gRight), dot(dir, gFwd));

  float planeMask = exp(-abs(galLat) * 5.2);
  float bulgeMask = exp(-length(vec2(galLat * 2.6, galLon * 0.65)) * 2.4);

  // 3D 体积星云丝状结构 + 极缓慢星际气体脉动
  float nCloud = fbm3(dir * 3.8 + vec3(0.0, t * 0.003, 0.0));
  float nFine = fbm3(dir * 9.2 - vec3(nCloud * 0.8));
  // 真实暗分子尘埃吸收裂谷（Great Rift）：挡住后方恒星形成真实深暗裂痕！
  float dustRift = smoothstep(0.42, 0.68, fbm3(dir * 5.6 + vec3(2.4, -1.1, 3.7))) * exp(-abs(galLat) * 9.5);
  float extinction = 1.0 - dustRift * 0.84;

  vec3 mwLight = mix(vec3(0.18, 0.28, 0.52), vec3(0.78, 0.62, 0.44), clamp(bulgeMask * 1.4 + nFine * 0.4, 0.0, 1.0));
  vec3 hiiGlow = vec3(0.75, 0.24, 0.36) * smoothstep(0.62, 0.85, nFine) * planeMask;
  col += (mwLight * (0.14 * planeMask * (0.4 + 0.9 * nCloud) + 0.28 * bulgeMask) + hiiGlow * 0.14) * extinction;

  if (uSkyReady > 0.5) {
    vec3 neb = sampleTriplanar(uSkyNebula, dir, 0.62);
    neb = pow(max(neb - vec3(0.04), vec3(0.0)), vec3(2.4)) * 0.20;
    col += neb * planeMask * extinction;
  }

  return col;
}

// 多视星等普朗克黑体恒星场（海量极细微暗星 + 稀疏明亮主序星，受银道面尘埃消光影响）
vec3 starField(vec3 dir, float scale, float threshold, float sharpness, float t) {
  vec3 p = dir * scale;
  vec3 cell = floor(p);
  vec3 f = fract(p) - 0.5;
  float h = hash3(cell);
  if (h < threshold) return vec3(0.0);
  vec3 jitter = vec3(hash3(cell + 11.7), hash3(cell + 23.4), hash3(cell + 37.1)) - 0.5;
  float d = length(f - jitter * 0.72);
  float star = exp(-d * d * sharpness);
  // 极细微星际闪烁（仅最亮星体轻微呼吸）
  float tw = 0.94 + 0.06 * sin(t * 1.4 + h * 190.0);
  vec3 tint = blackbodyTint(fract(h * 37.13));
  return tint * star * tw * pow(smoothstep(threshold, 1.0, h), 1.75);
}

// 动态真实天体现象：遥远深空彗星双尾（离子蓝尾严格背离太阳！）
vec3 dynamicCosmicPhenomena(vec3 dir, vec3 sunDir, float t, float energy) {
  vec3 outCol = vec3(0.0);

  // 2) 深空大彗星（明亮彗发 + 严格背离太阳的湛蓝离子尾 + 微弯暖金尘埃尾）
  vec3 cometDir = normalize(vec3(0.58, 0.28, -0.76));
  if (dot(dir, cometDir) > 0.94) {
    vec3 rel = dir - cometDir;
    float cDist = length(rel);
    float coma = exp(-cDist * cDist * 14000.0) * 1.8 + exp(-cDist * 110.0) * 0.22;
    // 反太阳方向投影到切平面 -> 物理真实离子尾方向
    vec3 antiSun = normalize(-sunDir - cometDir * dot(-sunDir, cometDir));
    vec3 sideDir = normalize(cross(cometDir, antiSun));
    float along = dot(rel, antiSun);
    float side = dot(rel, sideDir);
    if (along > 0.0 && along < 0.18) {
      // 笔直湛蓝离子尾
      float ionTail = exp(-abs(side) * (240.0 / (1.0 + along * 28.0))) * exp(-along * 18.0);
      // 微弯暖白尘埃尾
      float dustSide = side - along * along * 0.65;
      float dustTail = exp(-abs(dustSide) * (135.0 / (1.0 + along * 35.0))) * exp(-along * 22.0);
      outCol += vec3(0.36, 0.72, 1.0) * ionTail * 0.32;
      outCol += vec3(0.95, 0.86, 0.72) * dustTail * 0.22;
    }
    outCol += vec3(0.82, 0.95, 1.0) * coma;
  }

  return outCol;
}

vec3 sunOptics(vec3 dir, vec3 sunDir, vec2 ndc, vec3 camRight, vec3 camUp, vec3 camFwd, float aspect, float tanHalf) {
  float sDot = dot(dir, sunDir);
  vec3 col = vec3(0.0);
  if (sDot > 0.0) {
    float core = exp(-max(0.0, 1.0 - sDot) * 4200.0) * 8.5;
    float corona = exp(-max(0.0, 1.0 - sDot) * 140.0) * 1.15;
    float halo = exp(-max(0.0, 1.0 - sDot) * 18.0) * 0.14;
    col += vec3(1.0, 0.97, 0.92) * core + vec3(1.0, 0.85, 0.62) * corona + vec3(0.32, 0.58, 0.98) * halo;
  }

  float sunZ = dot(sunDir, camFwd);
  if (sunZ > 0.15) {
    vec2 sunNdc = vec2(
      dot(sunDir, camRight) / (sunZ * aspect * tanHalf),
      dot(sunDir, camUp) / (sunZ * tanHalf)
    );
    vec2 diff = ndc - sunNdc;
    float vis = smoothstep(0.15, 0.55, sunZ) * smoothstep(2.1, 0.5, length(sunNdc));
    float streak = exp(-abs(diff.y) * 72.0) * exp(-abs(diff.x) * 1.6);
    float coreStreak = exp(-abs(diff.y) * 210.0) * exp(-abs(diff.x) * 4.2);
    col += vec3(0.34, 0.68, 1.0) * streak * 0.45 * vis;
    col += vec3(1.0, 0.98, 0.94) * coreStreak * 0.65 * vis;

    vec2 g1 = ndc + sunNdc * 0.48;
    float r1 = length(g1 * vec2(aspect, 1.0));
    col += vec3(0.28, 0.54, 0.92) * exp(-pow((r1 - 0.16) * 28.0, 2.0)) * 0.06 * vis;
  }
  return col;
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  float rad = length(ndc);
  vec2 warpedNdc = ndc * (1.0 - uWarp * 0.08 * smoothstep(0.0, 1.2, rad));
  vec3 dir = normalize(uCamFwd + uCamRight * (warpedNdc.x * uAspect * uTanHalfFov) + uCamUp * (warpedNdc.y * uTanHalfFov));
  vec3 sunDir = normalize(uSunDir);

  vec3 col = sampleAstrophysicalSky(dir, uTime);
  col += starField(dir, 195.0, 0.964, 135.0, uTime) * 0.62;
  col += starField(dir, 430.0, 0.978, 170.0, uTime) * 0.34;
  col += dynamicCosmicPhenomena(dir, sunDir, uTime, uEnergy);

  if (uShowSun > 0.5) {
    col += sunOptics(dir, sunDir, ndc, uCamRight, uCamUp, uCamFwd, uAspect, uTanHalfFov);
  }

  if (uWarp > 0.005) {
    float rim = smoothstep(0.45, 1.25, rad);
    col += vec3(0.08, 0.20, 0.38) * rim * uWarp * 0.24;
  }

  fragColor = vec4(col, 1.0);
}
`;

// 通道 2：《星际穿越》卡冈图雅黑洞（逃逸光线真实采样深空背景形成引力透镜弧 + 线性 HDR 输出）
const GARGANTUA_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec3 uCamEye;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform mat4 uViewProj;
uniform float uAspect;
uniform float uTanHalfFov;
uniform float uTime;
uniform vec3 uBhPos;
uniform float uBhRadius;
uniform float uEnergy;
uniform float uPulseAmp;
uniform float uOpacity;
uniform sampler2D uSkyDeep;
uniform float uSkyReady;
out vec4 fragColor;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

float fbmDisk(vec3 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = p * 2.06 + vec3(1.7, 9.2, 4.3);
    a *= 0.5;
  }
  return v;
}

vec2 mirrorUv(vec2 uv) {
  vec2 m = mod(uv, 2.0);
  return vec2(m.x > 1.0 ? 2.0 - m.x : m.x, m.y > 1.0 ? 2.0 - m.y : m.y);
}

vec3 sampleLensedBg(vec3 dir) {
  vec3 col = vec3(0.0005, 0.0009, 0.0022);
  if (uSkyReady > 0.5) {
    float lon = atan(dir.z, dir.x) / 6.2831853 + 0.5;
    float lat = asin(clamp(dir.y, -1.0, 1.0)) / 3.1415926 + 0.5;
    vec3 deep = texture(uSkyDeep, mirrorUv(vec2(lon * 2.0, lat * 1.5))).rgb;
    col += pow(max(deep - vec3(0.024), vec3(0.0)), vec3(2.2)) * 0.48;
  }
  vec3 p = dir * 220.0;
  vec3 cell = floor(p);
  vec3 f = fract(p) - 0.5;
  float h = hash31(cell);
  if (h > 0.965) {
    float d = length(f);
    col += vec3(0.85, 0.92, 1.0) * exp(-d * d * 120.0) * 0.65;
  }
  return col;
}

void main() {
  if (uOpacity <= 0.01) discard;
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uCamFwd + uCamRight * (ndc.x * uAspect * uTanHalfFov) + uCamUp * (ndc.y * uTanHalfFov));

  vec3 ro = (uCamEye - uBhPos) / max(0.001, uBhRadius);
  float boundR = 9.6;

  float b = dot(ro, rd);
  float c = dot(ro, ro) - boundR * boundR;
  float disc = b * b - c;
  if (disc < 0.0) discard;

  float sq = sqrt(disc);
  float tNear = max(0.0, -b - sq);
  float tFar = -b + sq;
  if (tFar <= 0.0) discard;

  float tiltX = -0.26;
  float tiltZ = -0.14;
  float cx = cos(tiltX), sx = sin(tiltX);
  float cz = cos(tiltZ), sz = sin(tiltZ);
  mat3 diskRot = mat3(
    cz, -sz, 0.0,
    sz * cx, cz * cx, -sx,
    sz * sx, cz * sx, cx
  );

  vec3 pos = ro + rd * tNear;
  vec3 dir = rd;

  vec3 accumCol = vec3(0.0);
  float trans = 1.0;
  bool hitHorizon = false;
  float minR = 100.0;

  for (int i = 0; i < 72; i++) {
    float r2 = dot(pos, pos);
    float r = sqrt(r2);
    minR = min(minR, r);

    if (r < 1.02) {
      hitHorizon = true;
      break;
    }
    if (r > boundR + 0.5 && dot(pos, dir) > 0.0) {
      break;
    }

    vec3 hVec = cross(pos, dir);
    float h2 = dot(hVec, hVec);
    float dt = clamp(r * 0.082, 0.042, 0.38);
    vec3 acc = -1.5 * h2 * pos / max(0.0001, r2 * r2 * r);
    dir = normalize(dir + acc * dt);

    vec3 prevPos = pos;
    pos += dir * dt;

    vec3 p0 = diskRot * prevPos;
    vec3 p1 = diskRot * pos;
    if ((p0.y <= 0.0 && p1.y >= 0.0) || (p0.y >= 0.0 && p1.y <= 0.0)) {
      float frac = abs(p0.y) / max(0.0001, abs(p0.y - p1.y));
      vec3 hitL = mix(p0, p1, frac);
      float rad = length(hitL.xz);
      if (rad > 1.72 && rad < 8.0) {
        float phi = atan(hitL.z, hitL.x);
        float swirl = phi + uTime * (1.25 / pow(rad, 0.65)) + 3.1 * log(rad);
        vec3 nCoord = vec3(cos(swirl) * rad * 0.85, sin(swirl) * rad * 0.85, rad * 1.5 - uTime * 0.32);
        float turb = fbmDisk(nCoord);
        float rings = 0.55 + 0.45 * sin(rad * 10.0 - turb * 4.5 + uTime * 0.7);

        float innerFade = smoothstep(1.72, 2.18, rad);
        float outerFade = 1.0 - smoothstep(4.6, 8.0, rad);
        float density = innerFade * outerFade * (0.36 + 0.88 * turb) * rings;

        vec3 velLocal = normalize(vec3(-hitL.z, 0.0, hitL.x));
        vec3 velWorld = transpose(diskRot) * velLocal;
        float doppler = dot(velWorld, -rd);
        float beam = pow(clamp(1.0 + doppler * 0.62, 0.30, 2.15), 2.35);

        float temp = clamp(1.0 - (rad - 1.75) / 5.6, 0.0, 1.0);
        vec3 hotCol = mix(vec3(0.92, 0.22, 0.03), vec3(1.0, 0.72, 0.34), pow(temp, 0.75));
        hotCol = mix(hotCol, vec3(1.0, 0.96, 0.88), smoothstep(0.62, 1.0, temp) * 0.88);
        hotCol = mix(hotCol, vec3(0.84, 0.94, 1.0), clamp(doppler * 0.55, 0.0, 0.60));

        float energyBoost = 1.65 + uEnergy * 0.75 + uPulseAmp * 0.55;
        vec3 emit = hotCol * density * beam * energyBoost * 1.65;
        accumCol += emit * trans;
        trans *= max(0.12, 1.0 - density * 0.72);
      }
    }
  }

  // 逃逸光线被黑洞引力偏折后重新采样真实背景星空 -> 形成真实爱因斯坦环与背景扭曲弧！
  float lensBlend = 0.0;
  if (!hitHorizon) {
    float pRing = exp(-pow((minR - 1.48) * 15.0, 2.0)) * 3.2;
    float outerHalo = exp(-max(0.0, minR - 1.48) * 1.8) * 0.24;
    accumCol += vec3(1.0, 0.92, 0.74) * pRing * (0.95 + uEnergy * 0.5) * trans;
    accumCol += vec3(1.0, 0.62, 0.24) * outerHalo * trans;

    // 引力偏折角越明显，越把偏折后的真实星空覆盖到未偏折背景之上
    float deflect = 1.0 - clamp(dot(dir, rd), -1.0, 1.0);
    lensBlend = smoothstep(0.002, 0.06, deflect) * smoothstep(9.5, 4.2, minR);
    vec3 lensedSky = sampleLensedBg(dir);
    accumCol += lensedSky * trans * lensBlend;
  }

  float diskAlpha = clamp(1.0 - trans, 0.0, 1.0);
  float glowAlpha = clamp(max(accumCol.r, max(accumCol.g, accumCol.b)) * 0.85, 0.0, 1.0);
  float alpha = (hitHorizon ? 1.0 : max(max(diskAlpha, lensBlend), glowAlpha)) * uOpacity;
  if (alpha <= 0.004) discard;

  // 写入真实事件视界深度（仅实体黑洞圆心写入，使前景星球/粒子自然排布）
  vec4 clipCenter = uViewProj * vec4(uBhPos, 1.0);
  gl_FragDepth = hitHorizon ? clamp((clipCenter.z / clipCenter.w) * 0.5 + 0.5, 0.0, 0.9999) : 0.9998;
  fragColor = vec4(accumCol * uOpacity, alpha);
}
`;

// 通道 3：真 3D 物理写实 GPU 行星（写入精确 gl_FragDepth，供 3D 金属空间站硬件遮挡！输出线性 HDR）
const PLANET_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform vec3 uCamEye,uCamRight,uCamUp,uCamFwd,uSunDir,uPlanetPos,uColorLit,uColorMid,uAtmoCol,uRingCol,uPole,uEclipsePos;
uniform mat4 uViewProj;
uniform float uAspect,uTanHalfFov,uTime,uPlanetRadius,uRingDensity,uPixel,uAuroraPower,uTerrain,uEclipseRadius,uSeed;
uniform sampler2D uSurfaceMap,uCloudMap,uNightMap;
uniform float uSurfaceReady,uCloudReady,uNightReady,uMoonKind;
const float PI=3.14159265359;
float hash31(vec3 p){p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
float noise3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(hash31(i),hash31(i+vec3(1,0,0)),f.x),mix(hash31(i+vec3(0,1,0)),hash31(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash31(i+vec3(0,0,1)),hash31(i+vec3(1,0,1)),f.x),mix(hash31(i+vec3(0,1,1)),hash31(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float v=0.,a=.53;for(int i=0;i<6;i++){v+=a*noise3(p);p=mat3(.0,.8,.6,-.8,.36,-.48,-.6,-.48,.64)*p*2.07+vec3(3.1,1.7,5.3);a*=.49;}return v;}
vec2 sphere(vec3 o,vec3 d,float r){float b=dot(o,d),h=b*b-dot(o,o)+r*r;if(h<0.)return vec2(-1.);h=sqrt(h);return vec2(-b-h,-b+h);}
float sunVis(vec3 p,vec3 sun){if(dot(p,sun)>=0.)return 1.;float miss=length(cross(p,sun));return smoothstep(.997,1.007,miss);}
float eclipse(vec3 p,vec3 sun){if(uEclipseRadius<=0.)return 1.;vec3 rel=(uPlanetPos+p*uPlanetRadius-uEclipsePos)/uEclipseRadius;return sunVis(rel,sun);}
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

float belt(float r,float f){return ringProfile(r,f,uSeed)*uRingDensity;}
float ringShadow(vec3 p,vec3 sun){float den=dot(sun,uPole);if(abs(den)<.00001)return 1.;float t=-dot(p,uPole)/den;return t>0.?exp(-belt(length(p+t*sun),.003)/max(.04,abs(den))):1.;}
float phaseHG(float mu,float g){return (1.-g*g)/pow(max(.015,1.+g*g-2.*g*mu),1.5);}
vec4 rings(vec3 o,vec3 d,vec3 sun,float stop,out float depth){
 depth=-1.;float y=dot(o,uPole),slope=dot(d,uPole);float den=abs(slope);float t=-y/(den<.000001?.000001:slope);
 float mu=dot(d,sun);float scatter=.075+.17*phaseHG(mu,.65)+.095*phaseHG(mu,-.28);
 float alpha=0.;vec3 color=vec3(0.);
 if(t>.003&&t<stop){vec3 p=o+t*d;float r=length(p);float tau=belt(r,t*uPixel/max(.04,den));
  if(tau>.0001){alpha=1.-exp(-tau*1.65/max(.035,den));float incoming=abs(dot(sun,uPole));float direct=sunVis(p,sun)*eclipse(p,sun);float same=step(0.,dot(-d,uPole)*dot(sun,uPole));
  float shade=mix(exp(-tau/max(.07,incoming))*.60,.28+.38*incoming,same);float micro=.9+.10*noise3(vec3(r*274.,r*19.,uSeed));vec3 ice=mix(vec3(.48,.40,.30),vec3(.84,.80,.72),smoothstep(1.52,1.68,r));ice*=mix(vec3(.96,.94,.90),uRingCol,.22);
  color=alpha*ice*micro*(.018+direct*(shade*.68+scatter*.29));depth=t;}}
 // Volumetric edge-on ice dust: Beer-Lambert front-to-back integration, shadow per sample.
 float volume=(1.-smoothstep(2.77,3.44,length(o)))*(1.-smoothstep(.075,.19,abs(y)));
 if(volume>.002){vec2 b=sphere(o,d,2.54);float lo=max(.003,b.x),hi=min(stop,b.y);if(den>.00001){lo=max(lo,t-.105/den);hi=min(hi,t+.105/den);}if(hi>lo){
 float ds=(hi-lo)/64.,tr=1.,mean=0.,weight=0.;vec3 sum=vec3(0.);
 for(int i=0;i<64;i++){float s=lo+(float(i)+.5)*ds;vec3 p=o+s*d;float h=dot(p,uPole);float r=length(p-uPole*h);float wake=.28+.72*pow(noise3(vec3(r*245.,dot(p,vec3(.8,.2,.3))*47.,uSeed)),1.7);float rho=belt(r,ds*.1)*wake*exp(-h*h/.00045)*3.3;float da=1.-exp(-rho*ds);float w=tr*da;float lit=sunVis(p,sun)*eclipse(p,sun);sum+=w*vec3(.77,.76,.72)*(.006+(.12+.88*lit)*(.077+scatter*.19));mean+=w*s;weight+=w;tr*=1.-da;if(tr<.005)break;}
 color=mix(color,sum,volume);alpha=mix(alpha,1.-tr,volume);if(depth<0.&&weight>.003)depth=mean/weight;}}
 return vec4(color,alpha);
}
vec2 uvMap(vec3 p){return vec2(atan(p.z,p.x)/(2.*PI)+.5,acos(clamp(p.y,-1.,1.))/PI);}
vec3 lin(vec3 c){return pow(max(c,vec3(0.)),vec3(2.2));}
float crater(vec3 p){vec3 i=floor(p),f=fract(p)-.5;float h=hash31(i);float r=length(f-(vec3(h,hash31(i+8.),hash31(i-11.))-.5)*.32)/(.14+.26*h);return .31*exp(-pow(abs(r-1.)*7.,2.))-.60*(1.-smoothstep(.1,1.,r));}
vec3 material(vec3 p,out float height,out float clouds,out float spec){vec3 q=p+vec3(uSeed*.13,0.,uSeed*.29);float a=fbm(q*3.),b=fbm(q*14.+a),c=fbm(q*65.+b);height=0.;clouds=0.;spec=0.;vec3 base;
 if(uTerrain<.5){float land=smoothstep(.46,.51,a+.22*(b-.5));float mountain=pow(max(0.,b-.3),1.2);vec3 ocean=mix(vec3(.004,.018,.065),vec3(.017,.16,.20),smoothstep(.39,.49,a));vec3 ground=mix(vec3(.037,.13,.035),vec3(.43,.29,.13),smoothstep(.46,.74,b+abs(p.y)*.12));base=mix(ocean,ground,land);base=mix(base,vec3(.73,.78,.83),smoothstep(.82,.97,abs(p.y)+.12*(b-.5)));height=land*mountain*.013;spec=(1.-land)*.18;}
 else if(uTerrain==1.||uTerrain==5.||uTerrain==7.){float lat=p.y+.06*(b-.5)+.021*(c-.5);float vortex=exp(-dot(vec2(p.x+.22,(p.y-.22)*2.6),vec2(p.x+.22,(p.y-.22)*2.6))*16.)*smoothstep(.1,.6,p.z);lat+=vortex*.085*sin(32.*p.x+uSeed);float band=.50+.22*sin(lat*35.+uSeed)+.10*sin(lat*81.+b*3.)+.045*sin(lat*194.+c*4.);vec3 dark=uTerrain==7.?vec3(.012,.044,.13):uTerrain==5.?vec3(.24,.22,.13):vec3(.26,.13,.062);vec3 bright=uTerrain==7.?vec3(.18,.37,.57):uTerrain==5.?vec3(.77,.69,.47):vec3(.78,.59,.39);base=mix(dark,bright,clamp(band+(b-.5)*.42,0.,1.));base=mix(base,vec3(.44,.18,.07),vortex*.69*step(.5,1.-abs(uTerrain-1.)));base*=.84+.23*c;}
 else {float pits=crater(q*4.)+.46*crater(q*12.)+.21*crater(q*35.);float ridges=abs(fbm(q*8.+b*.6)-.5);height=.012*(a+b*.5+c*.17+pits*.53);vec3 dark=uTerrain==4.?vec3(.12,.035,.013):uTerrain==3.?vec3(.07,.13,.18):vec3(.07,.063,.056);vec3 bright=uTerrain==4.?vec3(.54,.23,.088):uTerrain==3.?vec3(.66,.75,.78):vec3(.37,.35,.31);base=mix(dark,bright,smoothstep(.19,.77,a*.56+b*.32+c*.12+pits*.12));if(uTerrain==3.){base*=.68+.32*smoothstep(.004,.035,ridges);spec=.10;}base*=.82+.33*c;}
 if(uMoonKind>.5){
  float impact=crater(q*5.)+.48*crater(q*17.)+.22*crater(q*49.);float grit=fbm(q*105.);float ridge=abs(fbm(q*8.+b*.7)-.5);float fineRidge=abs(fbm(q*28.+c*.3)-.5);
  if(uMoonKind<1.5){float maria=smoothstep(.36,.64,a+.16*(b-.5));base=mix(vec3(.085,.079,.072),vec3(.38,.36,.33),maria)*(.72+.5*b+.16*grit);height=.019*(a*.33+b*.25+impact*.60);}
  else if(uMoonKind<2.5){float fracture=1.-smoothstep(.006,.027,ridge);float hair=1.-smoothstep(.002,.012,fineRidge);base=mix(vec3(.58,.67,.70),vec3(.20,.13,.09),clamp(fracture*.66+hair*.30,0.,1.));base*=.72+.39*b; height=.008*(b+impact*.4-fracture*.28);spec=.08;}
  else if(uMoonKind<3.5){float dune=sin((p.y+.20*b)*61.+12.*a+5.*c);float haze=smoothstep(.33,.69,a+.18*b);base=mix(vec3(.18,.084,.027),vec3(.62,.36,.10),haze)*(.87+.13*dune);height=.004*b;spec=.015;}
  else {float sulfur=smoothstep(.35,.65,a+.22*b);float hot=1.-smoothstep(.003,.015,abs(fbm(q*15.+b)-.5));base=mix(vec3(.12,.075,.034),vec3(.67,.46,.105),sulfur);base=mix(base,vec3(.39,.09,.025),hot*.48);height=.010*(b+impact*.20);}
 }
 if(uSurfaceReady>.5){vec3 tex=lin(texture(uSurfaceMap,uvMap(p)).rgb);float lum=dot(tex,vec3(.299,.587,.114));base=tex*(.88+.14*b+.08*c);if(uTerrain<.5){float water=smoothstep(.04,.16,tex.b-tex.r);spec=.22*water;height=(1.-water)*(.004+.011*lum+.004*b);}else if(uMoonKind>.5||uTerrain==2.||uTerrain==4.||uTerrain==6.){height=mix(height,.018*lum+.006*b,.62);}}
 if(uMoonKind<.5&&uTerrain<.5){vec3 wind=p;float ang=uTime*.006;wind.xz=mat2(cos(ang),sin(ang),-sin(ang),cos(ang))*wind.xz;float warp=fbm(wind*5.);clouds=smoothstep(.40,.70,fbm(wind*vec3(8.,12.,8.)+warp*2.)+.08*(c-.5));if(uCloudReady>.5)clouds=smoothstep(.08,.77,texture(uCloudMap,uvMap(wind)).r);}
 return base;}
// Approximate single scattering in spherical exponential atmosphere, view and solar optical depth.
vec4 air(vec3 o,vec3 d,vec3 sun,float surfaceT,float atm,float scale){
 if(atm<.001)return vec4(0.);float outer=1.+scale*7.;vec2 a=sphere(o,d,outer);float lo=max(0.,a.x),hi=min(a.y,surfaceT);if(hi<=lo)return vec4(0.);
 vec3 betaR=mix(vec3(.22,.48,1.0),max(vec3(.12),uAtmoCol),uMoonKind>2.5&&uMoonKind<3.5?.94:.34)*(.042*atm/scale);vec3 betaM=vec3(.012*atm/scale);float mu=dot(d,sun);float pr=.75*(1.+mu*mu),pm=phaseHG(mu,.72)*.22;float ds=(hi-lo)/16.;vec3 sum=vec3(0.),trans=vec3(1.);
 for(int i=0;i<16;i++){vec3 p=o+d*(lo+(float(i)+.5)*ds);float h=max(0.,length(p)-1.);float r=exp(-h/scale),m=exp(-h/(scale*.43));vec3 ext=betaR*r+betaM*m;vec3 delta=exp(-ext*ds);float vis=sunVis(p,sun)*eclipse(p,sun);if(vis>.001){float len=sphere(p,sun,outer).y;float dl=max(0.,len)/8.;vec2 od=vec2(0.);for(int j=0;j<8;j++){float sh=max(0.,length(p+sun*((float(j)+.5)*dl))-1.);od+=vec2(exp(-sh/scale),exp(-sh/(scale*.43)))*dl;}vec3 sunlight=exp(-betaR*od.x-betaM*od.y);sum+=trans*(vec3(1.)-delta)*(betaR*r*pr+betaM*m*pm)/max(ext,vec3(.00001))*sunlight*vis; }trans*=delta;}
 float opacity=clamp(1.-dot(trans,vec3(.2126,.7152,.0722)),0.,1.);return vec4(sum*.78,opacity);
}
void main(){vec2 ndc=vUv*2.-1.;vec3 d=normalize(uCamFwd+uCamRight*ndc.x*uAspect*uTanHalfFov+uCamUp*ndc.y*uTanHalfFov);vec3 o=(uCamEye-uPlanetPos)/uPlanetRadius;vec3 sun=normalize(uSunDir);vec2 s=sphere(o,d,1.);float surfaceT=s.x>0.?s.x:1e6;float limb=length(cross(o,d));if((limb>2.54||dot(o,d)>0.)&&length(o)>2.54)discard;
 float rt;vec4 ring=rings(o,d,sun,surfaceT,rt);vec3 col=vec3(0.);float alpha=0.;float hit=surfaceT;
 float atm=uTerrain==2.||uTerrain==6.?0.:uTerrain==4.?.29:1.;float scale=uTerrain==4.?.0035:uTerrain==1.||uTerrain==5.||uTerrain==7.?.009:.0055;if(uMoonKind>.5){atm=uMoonKind>2.5&&uMoonKind<3.5?1.9:0.;scale=.017;}
 if(surfaceT<1e5){vec3 n=normalize(o+surfaceT*d);vec3 p=vec3(dot(n,vec3(uPole.y,-uPole.x,0.)),dot(n,uPole),n.z);float angle=uTime*.024+uSeed;if(uMoonKind>.5){vec3 toPrimary=normalize(uEclipsePos-uPlanetPos);angle=-atan(toPrimary.z,dot(toPrimary,vec3(uPole.y,-uPole.x,0.)))+uSeed;}p.xz=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*p.xz;float height,cloud,spec;vec3 base=material(p,height,cloud,spec);vec3 dx=dFdx(n),dy=dFdy(n);vec3 relief=cross(dx+n*dFdx(height),dy+n*dFdy(height));relief*=dot(relief,n)<0.?-1.:1.;vec3 normal=normalize(mix(n,normalize(relief+1e-9*n),.84*smoothstep(.10,.40,dot(n,-d))));float light=max(0.,dot(normal,sun))*smoothstep(-.02,.035,dot(n,sun));float visibility=eclipse(n,sun)*ringShadow(n,sun);float cloudCast=1.;if(uMoonKind<.5&&uTerrain<.5&&uCloudReady>.5){vec3 sw=p+vec3(.0045,.0018,-.0035);float angC=uTime*.006;sw.xz=mat2(cos(angC),sin(angC),-sin(angC),cos(angC))*sw.xz;cloudCast=1.-.42*smoothstep(.16,.78,texture(uCloudMap,uvMap(sw)).r);}vec3 amb=vec3(.0015,.0035,.007)*(.25+.75*uRingDensity);if(uMoonKind>.5){vec3 pr=uEclipsePos-uPlanetPos;float pd=max(.01,length(pr));vec3 toward=pr/pd;float phase=.5-.5*dot(toward,sun);amb+=vec3(.48,.36,.22)*max(0.,dot(n,toward))*phase*pow(clamp(uEclipseRadius/pd,0.,1.),2.)*.28;}col=base*(amb+light*visibility*cloudCast*1.24);if(cloud>.001){float clLight=max(0.,dot(n,sun))*smoothstep(-.02,.04,dot(n,sun));col=col*(1.-cloud*.92)+vec3(.84,.87,.90)*cloud*(amb+clLight*visibility*1.04);}col+=vec3(.95,.97,1.)*spec*pow(max(0.,dot(normal,normalize(sun-d))),110.)*light*visibility*cloudCast*(1.-cloud);if(uTerrain<.5&&uNightReady>.5)col+=lin(texture(uNightMap,uvMap(p)).rgb)*.42*(1.-smoothstep(-.15,.03,dot(n,sun)))*(1.-cloud);if(uAuroraPower>.01&&uTerrain<.5)col+=vec3(.005,.033,.018)*uAuroraPower*exp(-pow(abs(abs(p.y)-.85)*45.,2.))*(1.-smoothstep(-.15,.08,dot(n,sun)));alpha=1.;}
 vec4 atmosphere=air(o,d,sun,surfaceT,atm,scale);col=col*(1.-atmosphere.a)+atmosphere.rgb;alpha=alpha+(1.-alpha)*atmosphere.a;if(hit>1e5&&atmosphere.a>.001)hit=max(.001,-dot(o,d));
 col=ring.rgb+col*(1.-ring.a);alpha=ring.a+alpha*(1.-ring.a);if(alpha<.001)discard;if(rt>0.&&ring.a>.88&&abs(dot(o,uPole))>.13)hit=min(hit,rt);if(hit>1e5){gl_FragDepth=.999999;}else{vec4 clip=uViewProj*vec4(uCamEye+d*max(.001,hit)*uPlanetRadius,1.);gl_FragDepth=clamp(clip.z/clip.w*.5+.5,0.,1.);}fragColor=vec4(col,alpha);
}
`;

// 通道 4：真 3D 程序化金属空间站 PBR 着色器（GGX 太阳翼反光 + 解析行星本影遮阳 + 行星反照光 + 硬件深度遮挡）
const STATION_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;layout(location=1) in vec3 aNormal;layout(location=2) in vec2 aMeta;
uniform mat4 uViewProj,uModel;uniform float uTime;
out vec3 vWorldPos,vWorldNormal,vLocal,vLocalNormal;flat out float vMatId;out float vMotion;
float cycle(float t,float lo,float hi){return smoothstep(lo,hi,t);}
void main(){
 vec3 p=aPos,n=aNormal;vLocal=p;vLocalNormal=n;vMotion=0.;float g=aMeta.y;
 if(abs(g)>.5&&abs(g)<1.5){float a=uTime*.25*g;mat2 r=mat2(cos(a),sin(a),-sin(a),cos(a));p.yz=r*p.yz;n.yz=r*n.yz;}
 else if(g>9.5&&g<11.5){
   float t=mod(uTime+(g-10.)*32.,64.);
   // Hold -> outer approach -> soft capture -> hard dock -> release -> reverse -> hold.
   float away=1.-cycle(t,0.,18.)+cycle(t,38.,56.);
   float hold=1.-cycle(t,0.,7.)+cycle(t,49.,56.);
   p.x+=sign(aPos.x)*2.15*away;
   p.y+=.42*hold;
   vMotion=.8*(1.-cycle(t,14.,18.))*cycle(t,0.,2.)+.8*cycle(t,38.,40.)*(1.-cycle(t,54.,56.));
 }else if(g>19.5&&g<23.5){
   float t=mod(uTime,32.);
   float travel=cycle(t,9.,19.)-cycle(t,26.,32.);
   // Crane moves from pickup to delivery. Cargo is left at destination until next return.
   p.x+=sign(aPos.x)*mix(-.38,.38,travel);
   float lift=cycle(t,4.,9.)-cycle(t,19.,24.);
   if(g>20.5&&g<21.5)p.y+=.055*lift-.075;
   if(g>21.5)p.y+=(.055*lift-.075)*(1.-smoothstep(.405,.465,aPos.y));
   vMotion=cycle(t,3.,5.)*(1.-cycle(t,23.,25.));
 }else if(g>29.5&&g<31.5){
   // Small service figures walking on the exposed observation deck; no physics claims.
   float t=uTime*.16+(g-30.)*2.7;float q=sin(t);
   p.x+=.22*q; p.y+=.003*abs(sin(t*14.));
 }
 vec4 w=uModel*vec4(p,1.);vWorldPos=w.xyz;vWorldNormal=normalize(mat3(uModel)*n);vMatId=aMeta.x;gl_Position=uViewProj*w;
}
`;

const STATION_FRAG = `#version 300 es
precision highp float;
in vec3 vWorldPos,vWorldNormal,vLocal,vLocalNormal;flat in float vMatId;in float vMotion;
uniform vec3 uCamEye,uSunDir,uPlanetPos,uPlanetAtmo,uStatusColor,uPrimaryPos;
uniform float uPlanetRadius,uPrimaryRadius,uSignalPulse,uThermalLoad,uTime;
uniform sampler2D uStationShadow;
uniform mat4 uStationLightVP;
uniform float uStationShadowReady,uStationShadowPixel;
out vec4 fragColor;
float selfShadow(vec3 p,vec3 N,vec3 L){
 if(uStationShadowReady<.5)return 1.;
 float worldTexel=2.*uStationShadowPixel/max(.000001,length(uStationLightVP[0].xyz));
 vec4 clip=uStationLightVP*vec4(p+N*worldTexel*(.8+1.2*(1.-max(0.,dot(N,L)))),1.);vec3 q=clip.xyz/clip.w*.5+.5;
 if(any(lessThan(q,vec3(0.)))||any(greaterThan(q,vec3(1.))))return 1.;
 float bias=.00032+.00115*(1.-max(0.,dot(N,L)));float vis=0.;
 for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
  float z=texture(uStationShadow,q.xy+vec2(float(i),float(j))*uStationShadowPixel).r;
  vis+=step(q.z-bias,z);
 }
 return vis/9.;
}
float visibility(vec3 p,vec3 L,vec3 c,float r){if(r<=0.)return 1.;vec3 q=p-c;if(dot(q,L)>0.)return 1.;return smoothstep(.996*r,1.012*r,length(cross(q,L)));}
float hash(vec3 p){p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
float noise(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
float filtNoise(vec3 p){float w=max(length(dFdx(p)),length(dFdy(p)));return mix(noise(p),.5,smoothstep(.45,1.9,w));}
float line(float x,float width){float f=abs(fract(x+.5)-.5),aa=max(.001,fwidth(x));return (1.-smoothstep(width-aa,width+aa,f))*(1.-smoothstep(.35,.85,aa));}
vec2 uvFor(int axis){return axis==0?vLocal.yz:axis==1?vLocal.xz:vLocal.xy;}
vec4 panel(vec2 p){
 vec2 q=p*vec2(8.4,13.5);q.y+=.5*mod(floor(q.x),2.);
 vec2 f=fract(q);float edge=max(line(q.x,.011),line(q.y,.015));
 float shoulder=max(line(q.x-.037,.011),line(q.y-.043,.012));
 vec2 corner=min(f,1.-f)-vec2(.105,.12);float rr=length(corner);
 float bolt=(1.-smoothstep(.037,.065,rr))*(1.-smoothstep(.3,.8,max(fwidth(q.x),fwidth(q.y))));
 float color=hash(vec3(floor(q),3.));
 return vec4(edge,shoulder,bolt,color);
}
vec3 macroPanel(vec2 p){
 vec2 m=p*vec2(2.4,3.8);
 float seam=max(line(m.x,.016),line(m.y,.018));
 float id=hash(vec3(floor(m),7.1));
 float stripe=step(.84,id)*line(m.y*2.,.09);
 return vec3(seam,id,stripe);
}
vec4 panels(vec3 w){return panel(uvFor(0))*w.x+panel(uvFor(1))*w.y+panel(uvFor(2))*w.z;}
vec3 macroPanels(vec3 w){return macroPanel(uvFor(0))*w.x+macroPanel(uvFor(1))*w.y+macroPanel(uvFor(2))*w.z;}
float scratches(vec2 p){float t=p.x*207.+noise(vec3(p*13.,.6))*.8;float sparse=smoothstep(.72,.93,noise(vec3(floor(t),p.y*9.,5.)));return line(t,.022)*sparse;}
float ggx(float nh,float a){float a2=a*a;float d=nh*nh*(a2-1.)+1.;return a2/max(.00001,3.14159*d*d);}
float smith(float nv,float a){return 2.*nv/max(.0001,nv+sqrt(a*a+(1.-a*a)*nv*nv));}
vec3 bumpNormal(vec3 N,float h){vec3 a=dFdx(vWorldPos),b=dFdy(vWorldPos),r1=cross(b,N),r2=cross(N,a);float det=dot(a,r1);if(abs(det)<1e-17)return N;float scale=(length(a)+length(b))/max(.000001,length(dFdx(vLocal))+length(dFdy(vLocal)));vec3 grad=(r1*dFdx(h)+r2*dFdy(h))/det;return normalize(N-grad*scale*.00125);}
void main(){
 vec3 N=normalize(vWorldNormal),V=normalize(uCamEye-vWorldPos),L=normalize(uSunDir);
 vec3 w=pow(abs(normalize(vLocalNormal)),vec3(5.));w/=max(.001,w.x+w.y+w.z);
 vec4 panelData=panels(w);float seam=panelData.x,lip=panelData.y,bolt=panelData.z,variation=panelData.w;
 vec3 macData=macroPanels(w);float mSeam=macData.x,mId=macData.y,mStripe=macData.z;
 float allSeam=max(seam,mSeam*1.15);
 float macro=filtNoise(vLocal*11.),grain=filtNoise(vLocal*230.),fine=filtNoise(vLocal*670.);
 float brushed=filtNoise(vLocal*vec3(420.,42.,420.));
 float sc=scratches(uvFor(0))*w.x+scratches(uvFor(1))*w.y+scratches(uvFor(2))*w.z;
 float worn=clamp(lip*(.42+.58*macro)+sc*.62+bolt*.68+mSeam*.35,0.,1.);
 float sun=visibility(vWorldPos,L,uPlanetPos,uPlanetRadius)*visibility(vWorldPos,L,uPrimaryPos,uPrimaryRadius);
 vec3 base=vec3(.55,.57,.59),F0=vec3(.045),emit=vec3(0.);float rough=.46,metal=0.,height=0.,ao=1.;
 if(vMatId<.5){
   // 多尺度装甲板（《无尽的拉格朗日》/ NASA 陶瓷白灰主甲 + 钛灰检修盖板 + 航空橙灰标识带 + 拉丝磨损边缘）
   vec3 hullTone=mix(vec3(.36,.40,.43),vec3(.65,.67,.66),smoothstep(.12,.82,variation*.65+mId*.35));
   hullTone=mix(hullTone,vec3(.24,.28,.33),step(.78,variation)*.42);
   hullTone=mix(hullTone,vec3(.54,.33,.14),mStripe*.72);
   float grime=smoothstep(.45,.84,macro)*(.34+allSeam*.52);
   base=mix(hullTone*(.84+.20*grain+.08*brushed),vec3(.11,.13,.15),grime*.56);
   base=mix(base,vec3(.50,.54,.57),worn*.72)*(1.-.54*allSeam);
   rough=clamp(.46+.14*macro+.06*fine-.26*worn-.06*brushed,.15,.82);metal=.10+.68*worn;
   height=-seam*.85-mSeam*1.15+lip*.42+bolt*.45+grain*.09+brushed*.05;ao=1.-.60*allSeam;
 }else if(vMatId<1.5){
   // 深钛合金结构桁架（定向拉丝金属光泽 + 铆接焊缝）
   base=mix(vec3(.07,.088,.105),vec3(.29,.34,.39),macro*.7+brushed*.3)*(.80+.28*grain);
   base=mix(base,vec3(.42,.46,.50),sc*.70+lip*.24);
   rough=clamp(.30+.14*macro-.08*brushed,.14,.62);metal=.84;
   height=grain*.10+brushed*.08-allSeam*.32+sc*.12;ao=1.-.28*allSeam;
 }else if(vMatId<2.5){
   // 光伏太阳翼（硅晶蓝紫薄膜干涉虹彩 + 金色汇流条 + 电池片微倒角）
   vec2 q=vLocal.xz*vec2(54.,32.);float cell=max(line(q.x,.034),line(q.y,.043));float wire=line(vLocal.x*162.,.022);
   float tone=hash(vec3(floor(q),1.));float graze=pow(1.-max(0.,dot(N,V)),2.4);
   vec3 siBase=mix(vec3(.012,.032,.092),vec3(.035,.088,.165),graze)*(.68+.60*tone);
   base=mix(siBase,vec3(.36,.28,.11),max(cell*.88,wire*.55));
   F0=mix(vec3(.08,.14,.24),vec3(.24,.32,.44),graze);rough=.13+.11*macro;metal=.58;height=-cell*.22-wire*.06;
 }else if(vMatId<3.5){
   // 居住舱多楼层灯火舷窗（真实窗棂框架 + 不同舱室冷暖亮度分布 + 玻璃镜面反光）
   vec2 wuv=(uvFor(0)*w.x+uvFor(1)*w.y+uvFor(2)*w.z)*vec2(38.,26.);
   float mullion=max(line(wuv.x,.09),line(wuv.y,.12));
   float roomH=hash(vec3(floor(wuv),2.3));
   float litRoom=smoothstep(.26,.74,roomH);
   vec3 roomCol=mix(vec3(.34,.22,.10),vec3(.44,.38,.28),hash(vec3(floor(wuv),9.1)));
   base=vec3(.012,.020,.032);rough=.09;metal=.15;height=-mullion*.28;
   emit=roomCol*(1.-mullion)*(.22+.95*litRoom)*(.55+.45*(1.-sun));
 }else if(vMatId<4.5){
   base=vec3(.18,.23,.24);metal=.48;emit=uStatusColor*(.10+uSignalPulse*1.45)*(.36+.64*pow(.5+.5*sin(uTime*4.),4.));
 }else if(vMatId<5.5){
   // 热控散热翼 + 边缘金色 Kapton MLI 多层隔热箔褶皱 + 真实热辐射预警
   float rib=line(vLocal.y*98.,.13);float crinkle=filtNoise(vLocal*175.);
   float foilBand=step(.82,fract(vLocal.x*3.5));
   vec3 radCol=mix(vec3(.50,.54,.58)*(.86+.22*grain)*(1.-.48*rib),vec3(.62,.44,.14)*(.75+.45*crinkle),foilBand);
   base=radCol;rough=mix(.44,.22,foilBand);metal=mix(.36,.88,foilBand);
   height=mix(-rib*.85,crinkle*.35,foilBand);ao=1.-.36*rib*(1.-foilBand);
   float heat=smoothstep(.68,.98,uThermalLoad);
   emit=mix(vec3(.42,.09,.02),vec3(1.1,.42,.08),heat)*heat*(1.-foilBand)*.55;
 }else if(vMatId<6.5){
   // 工业制造/船坞重装甲（黑黄斜纹警戒涂装带 + 油污缝隙 AO + 剥漆亮钢边缘）
   vec2 huv=uvFor(0)*w.x+uvFor(1)*w.y+uvFor(2)*w.z;
   float chev=step(.5,fract((huv.x+huv.y)*18.));
   float trimMask=mStripe;
   vec3 indCol=mix(vec3(.22,.095,.028),vec3(.42,.24,.09),macro)*(1.-.50*allSeam);
   indCol=mix(indCol,mix(vec3(.05,.05,.06),vec3(.58,.44,.08),chev),trimMask*.78);
   base=mix(indCol,vec3(.46,.50,.54),worn*.76);
   rough=.44+.14*grain-.20*worn;metal=.32+.58*worn;height=-allSeam*.8+bolt*.35+sc*.08;ao=1.-.55*allSeam;
 }else if(vMatId<7.5){base=vec3(.010,.015,.022)*(1.+.22*brushed);metal=.66;rough=.24;height=grain*.10+brushed*.06;}
 else if(vMatId<8.5){base=vec3(.08,.28,.13)*(.65+.52*macro);rough=.72;emit=vec3(.018,.055,.022);height=grain*.18;}
 else if(vMatId<9.5){
   // 生态穹顶与观景玻璃（细窗格 + 柔和内部青白微光 + 高光反射）
   vec2 guv=(uvFor(0)*w.x+uvFor(1)*w.y+uvFor(2)*w.z)*vec2(26.,18.);
   float frame=max(line(guv.x,.06),line(guv.y,.08));
   base=mix(vec3(.014,.052,.072),vec3(.12,.15,.18),frame);rough=mix(.08,.38,frame);metal=mix(.22,.65,frame);
   height=frame*.22;emit=vec3(.028,.12,.145)*(1.-frame)*(.55+.45*(1.-sun))*(.65+.35*macro);
 }else if(vMatId<10.5){base=vec3(.39,.19,.03);rough=.34;emit=vec3(1.25,.48,.05)*(.55+.45*(1.-sun));}
 else if(vMatId<11.5){base=vec3(.06,.10,.14);rough=.20;emit=vec3(.14,.46,1.)*(.010+2.3*vMotion);}
 else if(vMatId<12.5){base=mix(vec3(.035,.078,.125),vec3(.18,.27,.35),macro*.7+brushed*.3)*(1.-.48*allSeam);base=mix(base,vec3(.42,.48,.52),worn*.45);rough=.44-.14*worn;metal=.48+.30*worn;height=-allSeam*.50+bolt*.28;ao=1.-.38*allSeam;}
 else{base=vec3(.39,.43,.46)*(.74+.26*grain);rough=.58;metal=.14;emit=vec3(.045,.050,.055);}
 float localShadow=selfShadow(vWorldPos,N,L);
 N=bumpNormal(N,height);vec3 H=normalize(V+L);float nl=max(0.,dot(N,L)),nv=max(.001,dot(N,V)),nh=max(0.,dot(N,H)),vh=max(0.,dot(V,H));
 vec3 f0=mix(F0,base,metal),F=f0+(1.-f0)*pow(1.-vh,5.);float a=max(.035,rough*rough);
 vec3 spec=ggx(nh,a)*smith(nl,a)*smith(nv,a)*F/max(.004,4.*nl*nv);vec3 diff=(1.-F)*(1.-metal)*base/3.14159;
 vec3 toward=normalize(uPlanetPos-vWorldPos);float bounce=max(0.,dot(N,toward))*max(0.,dot(-toward,L))*pow(clamp(uPlanetRadius/max(.001,length(uPlanetPos-vWorldPos)),0.,1.),2.);
 vec3 skyReflect=vec3(.024,.034,.050)*(.35+.65*pow(max(0.,dot(reflect(-V,N),-toward)),2.));
 float rimLight=pow(1.-nv,3.8)*max(.15,dot(-toward,L))*.06;
 vec3 indirect=(base*(vec3(.006,.009,.014)+uPlanetAtmo*(bounce*.28+rimLight))+F*skyReflect*(1.-rough*.72))*ao;
 fragColor=vec4((diff*ao+spec)*nl*sun*localShadow*vec3(3.8,3.61,3.34)+indirect+emit,1.);
}
`;

// 通道 5：3D 星系粒子与深空星海（输出线性 HDR，不单独压缩色阶）
const STAR_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aTint;
layout(location = 2) in vec3 aMeta;

uniform mat4 uViewProj;
uniform mat4 uModel;
uniform float uTime;
uniform float uPixelRatio;
uniform float uBrightness;
uniform float uPulseRadius;
uniform float uPulseAmp;

out vec4 vColor;
out float vMode;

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
    ? clamp(scale * 1.35, 9.0, 54.0)
    : clamp(scale * (1.0 + wave * 0.35), 1.1, 68.0);

  vec3 rgb = mix(aTint, vec3(0.72, 0.94, 1.0), wave * 0.45);
  float alpha = aMeta.y * uBrightness * (1.0 + wave * 0.9);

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
    float core = exp(-r2 * 44.0) * 1.4;
    float halo = exp(-r2 * 8.0) * 0.28;
    float s1 = exp(-abs(q.y) * 30.0) * exp(-abs(q.x) * 2.8);
    vec2 q60 = vec2(q.x * 0.5 - q.y * 0.866025, q.x * 0.866025 + q.y * 0.5);
    float s2 = exp(-abs(q60.y) * 30.0) * exp(-abs(q60.x) * 2.8);
    vec2 q120 = vec2(q.x * 0.5 + q.y * 0.866025, -q.x * 0.866025 + q.y * 0.5);
    float s3 = exp(-abs(q120.y) * 30.0) * exp(-abs(q120.x) * 2.8);
    shape = core + halo + (s1 + s2 + s3) * 0.48 * (1.0 - r2);
  } else if (vMode > 0.5) {
    shape = pow(1.0 - r2, 2.5);
  } else {
    shape = exp(-r2 * 9.0) + exp(-r2 * 2.6) * 0.28;
  }

  vec3 col = vColor.rgb * shape * vColor.a;
  fragColor = vec4(col, shape * vColor.a);
}
`;

// 通道 6：3D 空间真实哈勃影像面片（转线性空间，与星系粒子共享同一模型矩阵）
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
  vec3 lin = pow(max(tex.rgb - vec3(0.015), vec3(0.0)), vec3(2.05));
  float vig = 1.0 - smoothstep(0.45, 0.98, rad);
  float lum = max(lin.r, max(lin.g, lin.b));
  float a = tex.a * vig * smoothstep(0.008, 0.16, lum) * uOpacity;
  fragColor = vec4(lin * a * 1.45, a);
}
`;

// ==================== 统一电影级后处理着色器（高亮提取 -> 可分离高斯 Bloom -> 单次 ACES + 胶片质感） ====================

const BLOOM_EXTRACT_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
out vec4 fragColor;
void main() {
  vec3 c = texture(uScene, vUv).rgb;
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float soft = smoothstep(0.75, 2.2, lum);
  fragColor = vec4(c * soft, 1.0);
}
`;

const BLOOM_BLUR_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uDir; // (1/w, 0) 或 (0, 1/h)
out vec4 fragColor;
void main() {
  float w[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  vec3 sum = texture(uTex, vUv).rgb * w[0];
  for (int i = 1; i < 5; i++) {
    vec2 off = uDir * float(i) * 1.75;
    sum += texture(uTex, vUv + off).rgb * w[i];
    sum += texture(uTex, vUv - off).rgb * w[i];
  }
  fragColor = vec4(sum, 1.0);
}
`;

const COMPOSITE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uExposure;
uniform float uBloomStrength;
uniform float uTime;
out vec4 fragColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  float r2 = dot(ndc, ndc);

  // 极克制的 IMAX 70mm 镜头边缘色散（仅在画面最外缘隐约可见）
  vec2 caOff = ndc * min(.0011, .29/float(textureSize(uScene,0).x)) * r2;
  vec3 sceneCol = vec3(
    texture(uScene, vUv + caOff).r,
    texture(uScene, vUv).g,
    texture(uScene, vUv - caOff).b
  );
  vec3 bloomCol = texture(uBloom, vUv).rgb;

  // 统一线性 HDR 合并 + 相机动态曝光 + 全局单次 ACES 色调映射
  vec3 hdr = (sceneCol + bloomCol * uBloomStrength) * uExposure;
  vec3 mapped = acesFilmic(hdr);

  // 线性 -> sRGB 伽马校正
  vec3 srgb = pow(max(mapped, vec3(0.0)), vec3(1.0 / 2.2));

  // 自然摄影机暗角 + 极细 70mm 胶片颗粒
  float vig = 1.0 - r2 * 0.14;
  float grain = (hash12(gl_FragCoord.xy + fract(uTime * 13.7) * 100.0) - 0.5) * 0.015;
  srgb = clamp(srgb * vig + grain, 0.0, 1.0);

  fragColor = vec4(srgb, 1.0);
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

export function linkProgram(gl, vsSrc, fsSrc) {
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
    this.hasFloatRT = Boolean(gl.getExtension("EXT_color_buffer_float"));

    this.skyProg = linkProgram(gl, FULLSCREEN_VERT, SKY_FRAG);
    this.gargantuaProg = linkProgram(gl, FULLSCREEN_VERT, GARGANTUA_FRAG);
    this.planetProg = linkProgram(gl, FULLSCREEN_VERT, PLANET_FRAG);
    this.stationProg = linkProgram(gl, STATION_VERT, STATION_FRAG);
    this.starProg = linkProgram(gl, STAR_VERT, STAR_FRAG);
    this.plateProg = linkProgram(gl, PLATE_VERT, PLATE_FRAG);
    this.extractProg = linkProgram(gl, FULLSCREEN_VERT, BLOOM_EXTRACT_FRAG);
    this.blurProg = linkProgram(gl, FULLSCREEN_VERT, BLOOM_BLUR_FRAG);
    this.compProg = linkProgram(gl, FULLSCREEN_VERT, COMPOSITE_FRAG);

    this.skyU = {
      camRight: gl.getUniformLocation(this.skyProg, "uCamRight"),
      camUp: gl.getUniformLocation(this.skyProg, "uCamUp"),
      camFwd: gl.getUniformLocation(this.skyProg, "uCamFwd"),
      sunDir: gl.getUniformLocation(this.skyProg, "uSunDir"),
      aspect: gl.getUniformLocation(this.skyProg, "uAspect"),
      tanHalf: gl.getUniformLocation(this.skyProg, "uTanHalfFov"),
      time: gl.getUniformLocation(this.skyProg, "uTime"),
      warp: gl.getUniformLocation(this.skyProg, "uWarp"),
      showSun: gl.getUniformLocation(this.skyProg, "uShowSun"),
      energy: gl.getUniformLocation(this.skyProg, "uEnergy"),
      skyDeep: gl.getUniformLocation(this.skyProg, "uSkyDeep"),
      skyNebula: gl.getUniformLocation(this.skyProg, "uSkyNebula"),
      skyReady: gl.getUniformLocation(this.skyProg, "uSkyReady"),
    };

    this.bhU = {
      camEye: gl.getUniformLocation(this.gargantuaProg, "uCamEye"),
      camRight: gl.getUniformLocation(this.gargantuaProg, "uCamRight"),
      camUp: gl.getUniformLocation(this.gargantuaProg, "uCamUp"),
      camFwd: gl.getUniformLocation(this.gargantuaProg, "uCamFwd"),
      vp: gl.getUniformLocation(this.gargantuaProg, "uViewProj"),
      aspect: gl.getUniformLocation(this.gargantuaProg, "uAspect"),
      tanHalf: gl.getUniformLocation(this.gargantuaProg, "uTanHalfFov"),
      time: gl.getUniformLocation(this.gargantuaProg, "uTime"),
      bhPos: gl.getUniformLocation(this.gargantuaProg, "uBhPos"),
      bhRadius: gl.getUniformLocation(this.gargantuaProg, "uBhRadius"),
      energy: gl.getUniformLocation(this.gargantuaProg, "uEnergy"),
      pulseAmp: gl.getUniformLocation(this.gargantuaProg, "uPulseAmp"),
      opacity: gl.getUniformLocation(this.gargantuaProg, "uOpacity"),
      skyDeep: gl.getUniformLocation(this.gargantuaProg, "uSkyDeep"),
      skyReady: gl.getUniformLocation(this.gargantuaProg, "uSkyReady"),
    };

    this.plU = {
      camEye: gl.getUniformLocation(this.planetProg, "uCamEye"),
      camRight: gl.getUniformLocation(this.planetProg, "uCamRight"),
      camUp: gl.getUniformLocation(this.planetProg, "uCamUp"),
      camFwd: gl.getUniformLocation(this.planetProg, "uCamFwd"),
      vp: gl.getUniformLocation(this.planetProg, "uViewProj"),
      sunDir: gl.getUniformLocation(this.planetProg, "uSunDir"),
      aspect: gl.getUniformLocation(this.planetProg, "uAspect"),
      tanHalf: gl.getUniformLocation(this.planetProg, "uTanHalfFov"),
      time: gl.getUniformLocation(this.planetProg, "uTime"),
      planetPos: gl.getUniformLocation(this.planetProg, "uPlanetPos"),
      planetRadius: gl.getUniformLocation(this.planetProg, "uPlanetRadius"),
      colorLit: gl.getUniformLocation(this.planetProg, "uColorLit"),
      colorMid: gl.getUniformLocation(this.planetProg, "uColorMid"),
      atmoCol: gl.getUniformLocation(this.planetProg, "uAtmoCol"),
      ringCol: gl.getUniformLocation(this.planetProg, "uRingCol"),
      pole: gl.getUniformLocation(this.planetProg, "uPole"),
      ringDensity: gl.getUniformLocation(this.planetProg, "uRingDensity"),
      pixel: gl.getUniformLocation(this.planetProg, "uPixel"),
      auroraPower: gl.getUniformLocation(this.planetProg, "uAuroraPower"),
      terrain: gl.getUniformLocation(this.planetProg, "uTerrain"),
      moonKind: gl.getUniformLocation(this.planetProg, "uMoonKind"),
      eclipsePos: gl.getUniformLocation(this.planetProg, "uEclipsePos"),
      eclipseRadius: gl.getUniformLocation(this.planetProg, "uEclipseRadius"),
      seed: gl.getUniformLocation(this.planetProg, "uSeed"),
      surfaceMap: gl.getUniformLocation(this.planetProg, "uSurfaceMap"),
      cloudMap: gl.getUniformLocation(this.planetProg, "uCloudMap"),
      nightMap: gl.getUniformLocation(this.planetProg, "uNightMap"),
      surfaceReady: gl.getUniformLocation(this.planetProg, "uSurfaceReady"),
      cloudReady: gl.getUniformLocation(this.planetProg, "uCloudReady"),
      nightReady: gl.getUniformLocation(this.planetProg, "uNightReady"),
    };

    this.stU = {
      vp: gl.getUniformLocation(this.stationProg, "uViewProj"),
      model: gl.getUniformLocation(this.stationProg, "uModel"),
      time: gl.getUniformLocation(this.stationProg, "uTime"),
      camEye: gl.getUniformLocation(this.stationProg, "uCamEye"),
      sunDir: gl.getUniformLocation(this.stationProg, "uSunDir"),
      planetPos: gl.getUniformLocation(this.stationProg, "uPlanetPos"),
      planetRadius: gl.getUniformLocation(this.stationProg, "uPlanetRadius"),
      shadowTex: gl.getUniformLocation(this.stationProg, "uStationShadow"),
      shadowVP: gl.getUniformLocation(this.stationProg, "uStationLightVP"),
      shadowReady: gl.getUniformLocation(this.stationProg, "uStationShadowReady"),
      shadowPixel: gl.getUniformLocation(this.stationProg, "uStationShadowPixel"),
      primaryPos: gl.getUniformLocation(this.stationProg, "uPrimaryPos"),
      primaryRadius: gl.getUniformLocation(this.stationProg, "uPrimaryRadius"),
      planetAtmo: gl.getUniformLocation(this.stationProg, "uPlanetAtmo"),
      statusColor: gl.getUniformLocation(this.stationProg, "uStatusColor"),
      signalPulse: gl.getUniformLocation(this.stationProg, "uSignalPulse"),
      thermalLoad: gl.getUniformLocation(this.stationProg, "uThermalLoad"),
    };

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

    this.extU = { scene: gl.getUniformLocation(this.extractProg, "uScene") };
    this.blurU = {
      tex: gl.getUniformLocation(this.blurProg, "uTex"),
      dir: gl.getUniformLocation(this.blurProg, "uDir"),
    };
    this.compU = {
      scene: gl.getUniformLocation(this.compProg, "uScene"),
      bloom: gl.getUniformLocation(this.compProg, "uBloom"),
      exposure: gl.getUniformLocation(this.compProg, "uExposure"),
      bloomStrength: gl.getUniformLocation(this.compProg, "uBloomStrength"),
      time: gl.getUniformLocation(this.compProg, "uTime"),
    };

    this.skyDeepTex = this._createSkyTex("/styles/bg_webb_deep.jpg");
    this.skyNebulaTex = this._createSkyTex("/styles/bg_carina.jpg");
    this._skyLoadedCount = 0;

    this.emptyVao = gl.createVertexArray();

    // 星空与星系 VAO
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

    // V5: lazily allocate one mesh per station class.
    this.stationMeshes = new Map();

    // HDR 离屏帧缓冲与四通道物理 Bloom 缓冲
    this.hdrReady = false;
    this.rtW = 0;
    this.rtH = 0;
    this.bloomW = 0;
    this.bloomH = 0;
    this.sceneFbo = null;
    this.sceneTex = null;
    this.sceneDepthRb = null;
    this.bloomFboA = null;
    this.bloomTexA = null;
    this.bloomFboB = null;
    this.bloomTexB = null;

    this.textures = new Map();
    this.offsets = [];
    this.counts = [];
    this.webOffset = 0;
    this.webCount = 0;
    this.starOffset = 0;
    this.starCount = 0;
  }

  _makeRenderTex(w, h) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const internal = this.hasFloatRT ? gl.RGBA16F : gl.RGBA8;
    const type = this.hasFloatRT ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  _ensureTargets(w, h) {
    if (this.rtW === w && this.rtH === h && this.sceneFbo) return;
    const gl = this.gl;
    for (const f of [this.sceneFbo, this.bloomFboA, this.bloomFboB]) if (f) gl.deleteFramebuffer(f);
    for (const t of [this.sceneTex, this.bloomTexA, this.bloomTexB]) if (t) gl.deleteTexture(t);
    if (this.sceneDepthRb) gl.deleteRenderbuffer(this.sceneDepthRb);

    this.rtW = w;
    this.rtH = h;
    this.bloomW = max(64, Math.floor(w / 4));
    this.bloomH = max(64, Math.floor(h / 4));

    this.sceneTex = this._makeRenderTex(w, h);
    this.sceneDepthRb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.sceneDepthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);

    this.sceneFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.sceneTex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.sceneDepthRb);
    const okScene = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

    this.bloomTexA = this._makeRenderTex(this.bloomW, this.bloomH);
    this.bloomFboA = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomFboA);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.bloomTexA, 0);
    const okA = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

    this.bloomTexB = this._makeRenderTex(this.bloomW, this.bloomH);
    this.bloomFboB = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomFboB);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.bloomTexB, 0);
    const okB = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.hdrReady = okScene && okA && okB;
  }

  /** 开启本帧统一线性 HDR + 真实深度缓冲渲染 */
  beginFrame(pw, ph) {
    const gl = this.gl;
    this._ensureTargets(pw, ph);
    if (this.hdrReady) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFbo);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.viewport(0, 0, pw, ph);
    gl.depthMask(true);
    gl.clearColor(0.0005, 0.0009, 0.0022, 1.0);
    gl.clearDepth(1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  }

  /** 结束离屏渲染并执行：四通道物理 Bloom 泛光 -> 相机曝光 -> 全局单次 ACES -> sRGB 输出 */
  endFrameAndComposite(pw, ph, exposure = 1.0, bloomStrength = 0.42, time = 0.0) {
    const gl = this.gl;
    if (!this.hdrReady) return;

    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.emptyVao);

    // 1) 提取 HDR 亮部到 1/4 分辨率
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomFboA);
    gl.viewport(0, 0, this.bloomW, this.bloomH);
    gl.useProgram(this.extractProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTex);
    gl.uniform1i(this.extU.scene, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2) 两轮水平+垂直高斯模糊（4 Pass 柔和广域物理泛光）
    gl.useProgram(this.blurProg);
    gl.uniform1i(this.blurU.tex, 0);
    for (let pass = 0; pass < 2; pass++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomFboB);
      gl.bindTexture(gl.TEXTURE_2D, this.bloomTexA);
      gl.uniform2f(this.blurU.dir, 1.0 / this.bloomW, 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomFboA);
      gl.bindTexture(gl.TEXTURE_2D, this.bloomTexB);
      gl.uniform2f(this.blurU.dir, 0.0, 1.0 / this.bloomH);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // 3) 最终合成到屏幕：统一曝光 + 单次 ACES + 极细 70mm 胶片质感
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, pw, ph);
    gl.useProgram(this.compProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTex);
    gl.uniform1i(this.compU.scene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.bloomTexA);
    gl.uniform1i(this.compU.bloom, 1);
    gl.uniform1f(this.compU.exposure, exposure);
    gl.uniform1f(this.compU.bloomStrength, bloomStrength);
    gl.uniform1f(this.compU.time, time);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(null);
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
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([3, 6, 14, 255]));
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

  drawSky(cam, time, warp = 0.0, sunDir = [-0.68, 0.34, 0.65], showSun = true, energy = 0.2) {
    const gl = this.gl;
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    gl.useProgram(this.skyProg);
    gl.uniform3fv(this.skyU.camRight, cam.camRight);
    gl.uniform3fv(this.skyU.camUp, cam.camUp);
    gl.uniform3fv(this.skyU.camFwd, cam.camFwd);
    gl.uniform3fv(this.skyU.sunDir, sunDir);
    gl.uniform1f(this.skyU.aspect, cam.aspect);
    gl.uniform1f(this.skyU.tanHalf, cam.tanHalfFov);
    gl.uniform1f(this.skyU.time, time);
    gl.uniform1f(this.skyU.warp, warp);
    gl.uniform1f(this.skyU.showSun, showSun ? 1.0 : 0.0);
    gl.uniform1f(this.skyU.energy, energy);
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

  drawGargantua(cam, time, bhPos, bhRadius, energy, pulseAmp = 0.0, opacity = 1.0) {
    if (opacity <= 0.01) return;
    const gl = this.gl;
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.gargantuaProg);
    gl.uniform3fv(this.bhU.camEye, cam.eye);
    gl.uniform3fv(this.bhU.camRight, cam.camRight);
    gl.uniform3fv(this.bhU.camUp, cam.camUp);
    gl.uniform3fv(this.bhU.camFwd, cam.camFwd);
    gl.uniformMatrix4fv(this.bhU.vp, false, cam.vp);
    gl.uniform1f(this.bhU.aspect, cam.aspect);
    gl.uniform1f(this.bhU.tanHalf, cam.tanHalfFov);
    gl.uniform1f(this.bhU.time, time);
    gl.uniform3fv(this.bhU.bhPos, bhPos);
    gl.uniform1f(this.bhU.bhRadius, bhRadius);
    gl.uniform1f(this.bhU.energy, energy);
    gl.uniform1f(this.bhU.pulseAmp, pulseAmp);
    gl.uniform1f(this.bhU.opacity, opacity);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.skyDeepTex);
    gl.uniform1i(this.bhU.skyDeep, 0);
    gl.uniform1f(this.bhU.skyReady, this._skyLoadedCount >= 1 ? 1.0 : 0.0);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  drawHeroPlanet3D(cam, time, opts) {
    const gl = this.gl;
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.planetProg);
    if (opts.realismTextures) opts.realismTextures.planet(this.plU, opts.terrain ?? 0, opts.moonKind ?? 0);
    gl.uniform3fv(this.plU.camEye, cam.eye);
    gl.uniform3fv(this.plU.camRight, cam.camRight);
    gl.uniform3fv(this.plU.camUp, cam.camUp);
    gl.uniform3fv(this.plU.camFwd, cam.camFwd);
    gl.uniformMatrix4fv(this.plU.vp, false, cam.vp);
    gl.uniform3fv(this.plU.sunDir, opts.sunDir || [-0.68, 0.34, 0.65]);
    gl.uniform1f(this.plU.aspect, cam.aspect);
    gl.uniform1f(this.plU.tanHalf, cam.tanHalfFov);
    gl.uniform1f(this.plU.time, time);
    gl.uniform3fv(this.plU.planetPos, opts.pos || [0, 0, 0]);
    gl.uniform1f(this.plU.planetRadius, opts.radius || 3.15);
    gl.uniform3fv(this.plU.colorLit, opts.colorLit || [0.85, 0.90, 0.98]);
    gl.uniform3fv(this.plU.colorMid, opts.colorMid || [0.24, 0.44, 0.66]);
    gl.uniform3fv(this.plU.atmoCol, opts.atmoCol || [0.28, 0.66, 1.0]);
    gl.uniform3fv(this.plU.ringCol, opts.ringCol || [0.84, 0.80, 0.72]);
    gl.uniform3fv(this.plU.pole, opts.pole);
    gl.uniform1f(this.plU.ringDensity, opts.ringDensity);
    gl.uniform1f(this.plU.pixel, 2*cam.tanHalfFov/gl.drawingBufferHeight);
    gl.uniform1f(this.plU.auroraPower, opts.auroraPower ?? 0.0);
    gl.uniform1f(this.plU.terrain, opts.terrain ?? 0);
    gl.uniform1f(this.plU.moonKind, opts.moonKind ?? 0);
    gl.uniform3fv(this.plU.eclipsePos, opts.eclipsePos || [0, 0, 0]);
    gl.uniform1f(this.plU.eclipseRadius, opts.eclipseRadius || 0.0);
    gl.uniform1f(this.plU.seed, opts.seed || 1.0);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  _stationMesh(kind) {
    kind = Number.isInteger(kind) && kind >= 0 && kind < 4 ? kind : 0;
    if (this.stationMeshes.has(kind)) return this.stationMeshes.get(kind);
    const gl=this.gl, data=buildStationMesh(kind), vao=gl.createVertexArray(), buffer=gl.createBuffer();
    gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
    for(const [i,size,offset] of [[0,3,0],[1,3,12],[2,2,24]]){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,size,gl.FLOAT,false,32,offset);}
    gl.bindVertexArray(null);const result={vao,buffer,count:data.length/8};this.stationMeshes.set(kind,result);return result;
  }

  // V7: local station shadow map. Same animated vertices as the visible mesh.
  _stationShadowPass(opts, station, time) {
    const gl=this.gl;
    const cx=opts.model[12],cy=opts.model[13],cz=opts.model[14];
    const scale=Math.hypot(opts.model[0],opts.model[1],opts.model[2]);
    if (!(scale>0)||this._stationShadowFailed) return null;
    const sun=opts.sunDir||[-.68,.34,.65], n=Math.hypot(...sun)||1;
    const l=sun.map(x=>x/n), a=Math.abs(l[1])>.9?[1,0,0]:[0,1,0];
    const cross=(x,y)=>[x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0]];
    let r=cross(l,a);const rr=Math.hypot(...r)||1;r=r.map(x=>x/rr);const u=cross(r,l);
    const e=7.2*scale, z=l.map(x=>-x), dot=(x,y)=>x[0]*y[0]+x[1]*y[1]+x[2]*y[2], c=[cx,cy,cz];
    const vp=new Float32Array([r[0]/e,u[0]/e,z[0]/e,0,r[1]/e,u[1]/e,z[1]/e,0,r[2]/e,u[2]/e,z[2]/e,0,-dot(r,c)/e,-dot(u,c)/e,-dot(z,c)/e,1]);
    // Only high-detail near stations need a separate shadow pass; avoid extra GPU work in L3 overview.
    if (!this._stationShadow) {
      const saved=gl.getParameter(gl.FRAMEBUFFER_BINDING), tex=gl.createTexture(), fb=gl.createFramebuffer();
      const oldUnit=gl.getParameter(gl.ACTIVE_TEXTURE);gl.activeTexture(gl.TEXTURE7);const oldTex=gl.getParameter(gl.TEXTURE_BINDING_2D);
      gl.bindTexture(gl.TEXTURE_2D,tex);const size=Math.min(2048,gl.getParameter(gl.MAX_TEXTURE_SIZE));
      gl.texImage2D(gl.TEXTURE_2D,0,gl.DEPTH_COMPONENT24,size,size,0,gl.DEPTH_COMPONENT,gl.UNSIGNED_INT,null);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,tex,0);gl.drawBuffers([gl.NONE]);gl.readBuffer(gl.NONE);
      const ok=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER,saved);gl.bindTexture(gl.TEXTURE_2D,oldTex);gl.activeTexture(oldUnit);
      if(!ok){gl.deleteFramebuffer(fb);gl.deleteTexture(tex);this._stationShadowFailed=true;return null;}
      const program=linkProgram(gl,STATION_VERT,`#version 300 es\nprecision highp float;\nvoid main(){}`);
      this._stationShadow={tex,fb,size,program,vp:gl.getUniformLocation(program,'uViewProj'),model:gl.getUniformLocation(program,'uModel'),time:gl.getUniformLocation(program,'uTime')};
    }
    const s=this._stationShadow, oldFb=gl.getParameter(gl.FRAMEBUFFER_BINDING), oldVp=gl.getParameter(gl.VIEWPORT);
    const scissor=gl.isEnabled(gl.SCISSOR_TEST);gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER,s.fb);gl.viewport(0,0,s.size,s.size);gl.depthMask(true);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LESS);gl.disable(gl.BLEND);
    const poly=gl.isEnabled(gl.POLYGON_OFFSET_FILL), oldFactor=gl.getParameter(gl.POLYGON_OFFSET_FACTOR), oldUnits=gl.getParameter(gl.POLYGON_OFFSET_UNITS);gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(2,4);
    gl.clear(gl.DEPTH_BUFFER_BIT);gl.useProgram(s.program);gl.uniformMatrix4fv(s.vp,false,vp);gl.uniformMatrix4fv(s.model,false,opts.model);gl.uniform1f(s.time,time);
    gl.bindVertexArray(station.vao);gl.drawArrays(gl.TRIANGLES,0,station.count);gl.bindVertexArray(null);
    gl.polygonOffset(oldFactor,oldUnits);if(!poly)gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindFramebuffer(gl.FRAMEBUFFER,oldFb);gl.viewport(...oldVp);if(scissor)gl.enable(gl.SCISSOR_TEST);
    return {vp,tex:s.tex,pixel:1/s.size};
  }

  /** 绘制真 3D 程序化金属空间站（与 GPU 行星共享硬件深度缓冲 + 行星本影遮阳 + GGX 太阳翼反光） */
  drawStationMesh3D(cam, time, opts) {
    const gl = this.gl;
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    const station = this._stationMesh(opts.stationClass);
    const stationScale=Math.hypot(opts.model[0],opts.model[1],opts.model[2]);
    const distance=Math.hypot(cam.eye[0]-opts.model[12],cam.eye[1]-opts.model[13],cam.eye[2]-opts.model[14]);
    const shadow=distance<40*stationScale ? this._stationShadowPass(opts,station,time) : null;
    gl.useProgram(this.stationProg);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D,shadow?.tex || this._stationShadow?.tex || this.skyDeepTex);
    gl.uniform1i(this.stU.shadowTex,7);
    gl.uniform1f(this.stU.shadowReady,shadow?1:0);
    if(shadow){gl.uniformMatrix4fv(this.stU.shadowVP,false,shadow.vp);gl.uniform1f(this.stU.shadowPixel,shadow.pixel);}
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(station.vao);
    gl.uniformMatrix4fv(this.stU.vp, false, cam.vp);
    gl.uniformMatrix4fv(this.stU.model, false, opts.model);
    gl.uniform1f(this.stU.time, time);
    gl.uniform3fv(this.stU.camEye, cam.eye);
    gl.uniform3fv(this.stU.sunDir, opts.sunDir || [-0.68, 0.34, 0.65]);
    gl.uniform3fv(this.stU.planetPos, opts.planetPos || [0, 0, 0]);
    gl.uniform1f(this.stU.planetRadius, opts.planetRadius || 0.0);
    gl.uniform3fv(this.stU.primaryPos, opts.primaryPos || [0,0,0]);
    gl.uniform1f(this.stU.primaryRadius, opts.primaryRadius || 0);
    gl.uniform3fv(this.stU.planetAtmo, opts.planetAtmo || [0.28, 0.64, 1.0]);
    gl.uniform3fv(this.stU.statusColor, opts.statusColor || [0.48, 0.92, 0.86]);
    gl.uniform1f(this.stU.signalPulse, opts.signalPulse || 0.0);
    gl.uniform1f(this.stU.thermalLoad, opts.thermalLoad || 0.0);
    gl.drawArrays(gl.TRIANGLES, 0, station.count);
    gl.bindVertexArray(null);
    gl.enable(gl.BLEND);
  }

  beginStars(vp, time, dpr) {
    const gl = this.gl;
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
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
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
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
