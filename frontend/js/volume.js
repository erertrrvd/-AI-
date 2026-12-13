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
uniform vec3 uSunDir;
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

  // 层 1：JWST 韦伯超深场 SMACS 0723 实拍（IMAX 高动态深空黑场）
  vec2 uvDeep = mirrorUv(vec2((lon + t * 0.0018) * 3.0, lat * 2.0));
  vec3 deep = texture(uSkyDeep, uvDeep).rgb;
  deep = pow(max(deep - vec3(0.016), vec3(0.0)), vec3(1.42)) * 0.78;

  // 层 2：银道面深空尘埃与船底座电离星云带
  float band = exp(-abs(dir.y * 0.78 + dir.x * 0.42 - dir.z * 0.25) * 3.2);
  float swirl = noise3(dir * 3.2 + vec3(t * 0.022, -t * 0.014, t * 0.018));
  vec2 uvNeb = mirrorUv(vec2(
    (lon - t * 0.0025) * 2.0 + 0.25 + (swirl - 0.5) * 0.025,
    clamp(lat * 1.45 - 0.22 + (swirl - 0.5) * 0.018, 0.0, 1.0)
  ));
  vec3 neb = texture(uSkyNebula, uvNeb).rgb;
  neb = pow(max(neb - vec3(0.025), vec3(0.0)), vec3(1.55)) * (0.28 + uEnergy * 0.12);

  return deep + neb * band;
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
  float tw = 0.86 + 0.14 * sin(t * 2.1 + h * 150.0);
  vec3 tint = mix(vec3(0.74, 0.88, 1.0), vec3(1.0, 0.86, 0.68), fract(h * 29.7));
  return tint * star * tw * pow(smoothstep(threshold, 1.0, h), 1.5);
}

// IMAX 70mm 变形宽银幕太阳镜头炫光（《星际穿越》《流浪地球2》同款光学质感）
vec3 sunAnamorphicFlare(vec3 dir, vec3 sunDir, vec2 ndc, vec3 camRight, vec3 camUp, vec3 camFwd, float aspect) {
  float sDot = dot(dir, sunDir);
  vec3 col = vec3(0.0);
  if (sDot > 0.0) {
    // 太阳本体与日冕
    float core = exp(-max(0.0, 1.0 - sDot) * 2800.0) * 3.2;
    float corona = exp(-max(0.0, 1.0 - sDot) * 95.0) * 0.75;
    float outerHalo = exp(-max(0.0, 1.0 - sDot) * 14.0) * 0.16;
    col += vec3(1.0, 0.96, 0.88) * core;
    col += vec3(1.0, 0.84, 0.58) * corona;
    col += vec3(0.32, 0.58, 0.96) * outerHalo;
  }

  // 将太阳投影到屏幕坐标，绘制标志性水平蓝色变形镜头光条与光学鬼影
  float sunZ = dot(sunDir, camFwd);
  if (sunZ > 0.12) {
    vec2 sunNdc = vec2(
      dot(sunDir, camRight) / (sunZ * aspect * 0.52),
      dot(sunDir, camUp) / (sunZ * 0.52)
    );
    vec2 diff = ndc - sunNdc;
    float vis = smoothstep(0.12, 0.55, sunZ) * smoothstep(2.2, 0.6, length(sunNdc));
    // 宽幅水平变形蓝金光条（Panavision Anamorphic Streak）
    float streakY = exp(-abs(diff.y) * 58.0);
    float streakX = exp(-abs(diff.x) * 1.45);
    float streakCore = exp(-abs(diff.y) * 180.0) * exp(-abs(diff.x) * 3.8);
    col += vec3(0.38, 0.72, 1.0) * streakY * streakX * 0.42 * vis;
    col += vec3(0.95, 0.97, 1.0) * streakCore * 0.55 * vis;

    // 柔和光学虹膜鬼影（Iris Ghosts）
    vec2 g1 = ndc + sunNdc * 0.45;
    float r1 = length(g1 * vec2(aspect, 1.0));
    col += vec3(0.28, 0.56, 0.95) * exp(-pow((r1 - 0.18) * 24.0, 2.0)) * 0.08 * vis;
    vec2 g2 = ndc + sunNdc * 0.92;
    float r2 = length(g2 * vec2(aspect, 1.0));
    col += vec3(0.95, 0.72, 0.42) * exp(-r2 * r2 * 65.0) * 0.10 * vis;
  }
  return col;
}

// ACES 电影级色调映射
vec3 acesTone(vec3 x) {
  float a = 2.51;
  float b = 0.03;
  float c = 2.43;
  float d = 0.59;
  float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  float rad = length(ndc);
  float ang = atan(ndc.y, ndc.x);

  // 《星际穿越》虫洞曲率跃迁扭曲（切层瞬间触发时空隧道星轨）
  vec2 warpedNdc = ndc * (1.0 - uWarp * 0.14 * smoothstep(0.0, 1.2, rad));
  vec3 dir = normalize(uCamFwd + uCamRight * (warpedNdc.x * uAspect * 0.52) + uCamUp * (warpedNdc.y * 0.52));

  vec3 col = vec3(0.0012, 0.0022, 0.0052);
  if (uSkyReady > 0.5) {
    col += sampleWebbDome(dir, uTime);
  }
  col += deepFieldStars(dir, 210.0, 0.968, 115.0, uTime) * 0.56;
  col += sunAnamorphicFlare(dir, normalize(uSunDir), ndc, uCamRight, uCamUp, uCamFwd, uAspect);

  // 虫洞跃迁时的蓝金切伦科夫径向星轨隧道
  if (uWarp > 0.005) {
    float rays = pow(max(0.0, sin(ang * 38.0 + uTime * 9.0) * 0.5 + 0.5), 6.0);
    float rays2 = pow(max(0.0, sin(ang * 72.0 - uTime * 14.0) * 0.5 + 0.5), 8.0);
    float tunnelMask = smoothstep(0.18, 1.15, rad);
    float shockRing = exp(-pow((rad - (1.1 - uWarp * 0.85)) * 8.5, 2.0));
    col += vec3(0.28, 0.68, 1.0) * (rays * 0.55 + rays2 * 0.45) * tunnelMask * uWarp * 0.95;
    col += vec3(1.0, 0.84, 0.55) * shockRing * uWarp * 0.65;
  }

  col = acesTone(col);
  float vig = 1.0 - dot(ndc, ndc) * 0.16;
  fragColor = vec4(col * vig, 1.0);
}
`;

// ==================== 通道 1B：《星际穿越》卡冈图雅黑洞 GPU 实时引力透镜光线追踪 ====================
const GARGANTUA_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec3 uCamEye;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform float uAspect;
uniform float uTime;
uniform vec3 uBhPos;
uniform float uBhRadius;
uniform float uEnergy;
uniform float uPulseAmp;
uniform float uOpacity;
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

vec3 acesTone(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  if (uOpacity <= 0.01) discard;
  vec2 ndc = vUv * 2.0 - 1.0;
  // 匹配 46° 垂直视角 (tan(23°) ≈ 0.42447)
  float tanHalf = 0.4244748;
  vec3 rd = normalize(uCamFwd + uCamRight * (ndc.x * uAspect * tanHalf) + uCamUp * (ndc.y * tanHalf));

  // 转换到以黑洞事件视界半径 Rs=1.0 为单位的局部空间
  vec3 ro = (uCamEye - uBhPos) / max(0.001, uBhRadius);
  float boundR = 9.8;

  // 快速包围球剔除，确保非黑洞区域零开销
  float b = dot(ro, rd);
  float c = dot(ro, ro) - boundR * boundR;
  float disc = b * b - c;
  if (disc < 0.0) discard;

  float sq = sqrt(disc);
  float tNear = max(0.0, -b - sq);
  float tFar = -b + sq;
  if (tFar <= 0.0) discard;

  // 经典《星际穿越》近侧视卡冈图雅倾角：让前方盘面横贯黑洞，后方盘面被强引力透镜弯成上下双拱光环！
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

  // 广义相对论史瓦西零测地线弯曲步进（72 步精细弯曲）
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

    // 真实爱因斯坦光线偏折加速度：a = -1.5 * |r x d|^2 * r / |r|^5
    vec3 hVec = cross(pos, dir);
    float h2 = dot(hVec, hVec);
    float dt = clamp(r * 0.082, 0.042, 0.38);
    vec3 acc = -1.5 * h2 * pos / max(0.0001, r2 * r2 * r);
    dir = normalize(dir + acc * dt);

    vec3 prevPos = pos;
    pos += dir * dt;

    // 检测光线是否穿过吸积盘赤道面（前景盘面横切视界 + 背面盘面经引力透镜弯折成上下双拱！）
    vec3 p0 = diskRot * prevPos;
    vec3 p1 = diskRot * pos;
    if ((p0.y <= 0.0 && p1.y >= 0.0) || (p0.y >= 0.0 && p1.y <= 0.0)) {
      float frac = abs(p0.y) / max(0.0001, abs(p0.y - p1.y));
      vec3 hitL = mix(p0, p1, frac);
      float rad = length(hitL.xz);
      if (rad > 1.72 && rad < 8.2) {
        // 开普勒差动高速旋转等离子体丝状纹理
        float phi = atan(hitL.z, hitL.x);
        float swirl = phi + uTime * (1.45 / pow(rad, 0.65)) + 3.2 * log(rad);
        vec3 nCoord = vec3(cos(swirl) * rad * 0.85, sin(swirl) * rad * 0.85, rad * 1.6 - uTime * 0.38);
        float turb = fbmDisk(nCoord);
        float rings = 0.52 + 0.48 * sin(rad * 10.5 - turb * 4.8 + uTime * 0.9);

        float innerFade = smoothstep(1.72, 2.18, rad);
        float outerFade = 1.0 - smoothstep(4.8, 8.2, rad);
        float density = innerFade * outerFade * (0.38 + 0.88 * turb) * rings;

        // 相对论多普勒聚束效应（迎向相机一侧灼白耀眼，背离一侧深橙暗红）
        vec3 velLocal = normalize(vec3(-hitL.z, 0.0, hitL.x));
        vec3 velWorld = transpose(diskRot) * velLocal;
        float doppler = dot(velWorld, -rd);
        float beam = pow(clamp(1.0 + doppler * 0.62, 0.32, 2.05), 2.4);

        // 黑体高温光谱：内缘白金炽热 -> 中段烈焰橙金 -> 外缘深红余烬
        float temp = clamp(1.0 - (rad - 1.75) / 5.8, 0.0, 1.0);
        vec3 hotCol = mix(vec3(0.92, 0.24, 0.04), vec3(1.0, 0.74, 0.36), pow(temp, 0.72));
        hotCol = mix(hotCol, vec3(1.0, 0.97, 0.90), smoothstep(0.60, 1.0, temp) * 0.88);
        hotCol = mix(hotCol, vec3(0.86, 0.95, 1.0), clamp(doppler * 0.55, 0.0, 0.62));

        float energyBoost = 1.42 + uEnergy * 0.78 + uPulseAmp * 0.58;
        vec3 emit = hotCol * density * beam * energyBoost * 1.55;
        accumCol += emit * trans;
        trans *= max(0.14, 1.0 - density * 0.68);
      }
    }
  }

  // 仅在掠过光子球而未坠入视界的边缘光线处，点亮锋利如刀的爱因斯坦白金光子环（黑洞视界内部严格漆黑！）
  if (!hitHorizon) {
    float pRing = exp(-pow((minR - 1.48) * 14.5, 2.0)) * 2.15;
    float outerHalo = exp(-max(0.0, minR - 1.48) * 1.65) * 0.28;
    accumCol += vec3(1.0, 0.92, 0.76) * pRing * (0.9 + uEnergy * 0.6) * trans;
    accumCol += vec3(1.0, 0.64, 0.26) * outerHalo * (0.8 + uEnergy * 0.4) * trans;
  }

  vec3 finalCol = acesTone(accumCol);
  float glowAlpha = clamp(max(finalCol.r, max(finalCol.g, finalCol.b)) * 1.4, 0.0, 1.0);
  float alpha = (hitHorizon ? 1.0 : glowAlpha) * uOpacity;
  if (alpha <= 0.004) discard;

  fragColor = vec4(finalCol * uOpacity, alpha);
}
`;

// ==================== 通道 1C：《流浪地球2》级 3D GPU 行星 + 行星发动机重聚变光柱 + 真实土星环本影 ====================
const PLANET_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec3 uCamEye;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform vec3 uSunDir;
uniform float uAspect;
uniform float uTime;
uniform vec3 uPlanetPos;
uniform float uPlanetRadius;
uniform vec3 uColorLit;
uniform vec3 uColorMid;
uniform vec3 uAtmoCol;
uniform vec3 uRingCol;
uniform float uHasRing;
uniform float uEnginePower;
uniform float uSeed;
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

float fbm(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * vnoise(p);
    p = p * 2.04 + vec3(3.1, 1.7, 5.3);
    a *= 0.5;
  }
  return v;
}

vec2 intersectSphere(vec3 ro, vec3 rd, float rad) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - rad * rad;
  float h = b * b - c;
  if (h < 0.0) return vec2(-1.0);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

vec3 acesTone(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

// 评估《流浪地球2》重聚变行星发动机离子光柱（从地表直冲太空的万丈蓝白光焰）
vec3 evalEnginePlumes(vec3 ro, vec3 rd, float maxT, float spinAng, float power, float time) {
  if (power <= 0.02) return vec3(0.0);
  float cs = cos(spinAng), sn = sin(spinAng);

  // 5 座宏伟行星发动机在赤道与北纬的固定经纬度（随星球自转）
  vec3 dirs[5];
  dirs[0] = normalize(vec3(0.86, 0.34, 0.38));
  dirs[1] = normalize(vec3(-0.42, 0.48, 0.77));
  dirs[2] = normalize(vec3(0.24, 0.56, -0.79));
  dirs[3] = normalize(vec3(-0.88, 0.18, -0.44));
  dirs[4] = normalize(vec3(0.15, -0.32, 0.93));

  vec3 accum = vec3(0.0);
  float beamLen = 0.52 + power * 0.28; // 直冲大气层外 0.5~0.8 倍行星半径的巨型等离子柱

  for (int i = 0; i < 5; i++) {
    vec3 d0 = dirs[i];
    vec3 eDir = vec3(d0.x * cs - d0.z * sn, d0.y, d0.x * sn + d0.z * cs);
    vec3 pStart = eDir * 0.99;

    // 计算视线 (ro + t*rd) 与发动机轴线 (pStart + s*eDir) 的最短距离
    vec3 w0 = ro - pStart;
    float a = dot(rd, rd);
    float b = dot(rd, eDir);
    float c = dot(eDir, eDir);
    float d = dot(rd, w0);
    float e = dot(eDir, w0);
    float denom = max(0.0001, a * c - b * b);

    float tRay = clamp((b * e - c * d) / denom, 0.0, maxT);
    float sBeam = (a * e - b * d) / denom;
    if (sBeam < -0.02 || sBeam > beamLen) continue;

    // 确认该点未被星球本体遮挡
    vec3 closestOnRay = ro + rd * tRay;
    if (length(closestOnRay) < 0.995) continue;

    vec3 closestOnBeam = pStart + eDir * max(0.0, sBeam);
    float dist = length(closestOnRay - closestOnBeam);

    float hNorm = clamp(sBeam / beamLen, 0.0, 1.0);
    // 光柱基部粗壮、向上微扩散，带马赫环激波节（Mach Diamonds）
    float width = 0.016 + hNorm * 0.038;
    float mach = 0.78 + 0.22 * sin(hNorm * 34.0 - time * 14.0 + float(i) * 1.7);
    float fade = (1.0 - smoothstep(0.15, 1.0, hNorm)) * smoothstep(-0.02, 0.03, sBeam);

    float core = exp(-pow(dist / (width * 0.42), 2.0)) * fade * mach;
    float sheath = exp(-pow(dist / (width * 1.65), 2.0)) * fade * 0.55;
    float baseFlash = exp(-length(closestOnRay - pStart) * 12.0) * 0.85;

    accum += vec3(0.92, 0.98, 1.0) * core * 2.2 * power;
    accum += vec3(0.16, 0.66, 1.0) * (sheath + baseFlash) * 1.45 * power;
  }
  return accum;
}

// 评估 3D 土星级冰尘环（含精确行星本影投射）
vec4 evalRing(vec3 ro, vec3 rd, vec3 sunDir, mat3 ringRot, vec3 ringCol) {
  vec3 rRo = ringRot * ro;
  vec3 rRd = ringRot * rd;
  if (abs(rRd.y) < 0.0002) return vec4(0.0);
  float t = -rRo.y / rRd.y;
  if (t <= 0.0) return vec4(0.0);

  vec3 hitL = rRo + rRd * t;
  float rad = length(hitL.xz);
  if (rad < 1.32 || rad > 2.42) return vec4(0.0);

  // 多层真实环带结构：C环(1.32-1.56) + B环(1.56-1.96) + 卡西尼环缝(1.96-2.04) + A环(2.04-2.42) + 恩克环缝
  float cRing = smoothstep(1.32, 1.38, rad) * (1.0 - smoothstep(1.53, 1.57, rad)) * 0.32;
  float bRing = smoothstep(1.55, 1.60, rad) * (1.0 - smoothstep(1.93, 1.97, rad)) * 0.86;
  float aRing = smoothstep(2.03, 2.07, rad) * (1.0 - smoothstep(2.36, 2.42, rad)) * 0.64;
  float encke = 1.0 - exp(-pow((rad - 2.29) * 55.0, 2.0)) * 0.85;
  float micro = 0.72 + 0.28 * sin(rad * 115.0) * cos(rad * 43.0);
  float dens = (cRing + bRing + aRing) * encke * micro;
  if (dens <= 0.01) return vec4(0.0);

  // 精确 3D 行星本影射线测试（从环面交点向太阳发射阴影射线）
  vec3 hitWorld = ro + rd * t;
  vec2 sh = intersectSphere(hitWorld, sunDir, 1.0);
  float shadow = 1.0;
  if (sh.x > 0.0) {
    // 软化本影边缘
    vec3 missP = hitWorld + sunDir * max(0.0, -dot(hitWorld, sunDir));
    shadow = smoothstep(0.96, 1.04, length(missP)) * 0.94 + 0.06;
  }

  vec3 col = ringCol * (0.85 + 0.25 * sin(rad * 19.0)) * shadow;
  return vec4(col * dens, clamp(dens, 0.0, 0.92));
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  float tanHalf = 0.4244748;
  vec3 rd = normalize(uCamFwd + uCamRight * (ndc.x * uAspect * tanHalf) + uCamUp * (ndc.y * tanHalf));

  vec3 ro = (uCamEye - uPlanetPos) / max(0.001, uPlanetRadius);
  vec3 sunDir = normalize(uSunDir);

  // 环面倾斜矩阵
  float tiltX = 0.26;
  float tiltZ = -0.22;
  float cx = cos(tiltX), sx = sin(tiltX);
  float cz = cos(tiltZ), sz = sin(tiltZ);
  mat3 ringRot = mat3(
    cz, -sz, 0.0,
    sz * cx, cz * cx, -sx,
    sz * sx, cz * sx, cx
  );

  vec2 hitAtmo = intersectSphere(ro, rd, 1.15);
  vec2 hitPlanet = intersectSphere(ro, rd, 1.0);

  float ringT = -1.0;
  vec4 ringSample = vec4(0.0);
  if (uHasRing > 0.5) {
    vec3 rRo = ringRot * ro;
    vec3 rRd = ringRot * rd;
    if (abs(rRd.y) >= 0.0002) {
      float rt = -rRo.y / rRd.y;
      if (rt > 0.0) {
        ringT = rt;
        ringSample = evalRing(ro, rd, sunDir, ringRot, uRingCol);
      }
    }
  }

  // 快速剔除：既不命中大气层、也不命中行星环、也不靠近发动机光柱范围
  vec2 hitOuter = intersectSphere(ro, rd, 1.85);
  if (hitAtmo.y < 0.0 && ringSample.a <= 0.005 && hitOuter.y < 0.0) discard;

  float spinAng = uTime * 0.055 + uSeed;
  vec3 col = vec3(0.0);
  float alpha = 0.0;

  // 1) 后半段行星环（位于星球背面）
  bool ringBehind = (ringT > 0.0 && ringSample.a > 0.005) && (hitPlanet.x < 0.0 || ringT > hitPlanet.x);
  if (ringBehind) {
    col = ringSample.rgb;
    alpha = ringSample.a;
  }

  // 2) 星球本体着色
  float maxPlumeT = hitPlanet.x > 0.0 ? hitPlanet.x : (hitOuter.y > 0.0 ? hitOuter.y : 20.0);
  if (hitPlanet.x > 0.0) {
    vec3 p = ro + rd * hitPlanet.x;
    vec3 N = normalize(p);
    float cs = cos(-spinAng), sn = sin(-spinAng);
    vec3 loc = vec3(N.x * cs - N.z * sn, N.y, N.x * sn + N.z * cs);

    // 大陆/海洋 + 气旋云带程序化高细节地表
    float cont = fbm(loc * 3.1 + vec3(uSeed * 0.37));
    float detail = fbm(loc * 9.5 + vec3(cont * 1.2));
    float isLand = smoothstep(0.49, 0.56, cont + (detail - 0.5) * 0.22);

    // 动态纬向风带与高空卷云
    vec3 cloudPos = vec3(loc.x * 4.2 + uTime * 0.025, loc.y * 6.8, loc.z * 4.2 - uTime * 0.018);
    float clouds = smoothstep(0.46, 0.76, fbm(cloudPos + vec3(detail * 0.85)));

    vec3 oceanCol = uColorMid * 0.42;
    vec3 landCol = mix(uColorMid * 0.88, uColorLit * 0.96, clamp(detail * 1.35, 0.0, 1.0));
    vec3 iceCap = vec3(0.90, 0.94, 0.98) * smoothstep(0.72, 0.92, abs(loc.y));
    vec3 surfCol = mix(oceanCol, landCol, isLand);
    surfCol = mix(surfCol, vec3(0.92, 0.95, 0.99), clamp(iceCap.r, 0.0, 0.85));

    float NdotL = dot(N, sunDir);
    float diff = smoothstep(-0.08, 0.16, NdotL) * max(0.0, NdotL * 0.92 + 0.08);
    float cloudDiff = smoothstep(-0.06, 0.22, NdotL) * max(0.0, NdotL);

    // 海洋太阳镜面高光（《流浪地球2》轨道俯拍质感）
    vec3 H = normalize(sunDir - rd);
    float spec = pow(max(dot(N, H), 0.0), 48.0) * (1.0 - isLand) * (1.0 - clouds) * max(0.0, NdotL);

    // 夜面人类地下城与环带城市微光（只在背光暗面显现！）
    float nightMask = smoothstep(0.06, -0.18, NdotL);
    float cityNoise = pow(vnoise(loc * 34.0) * vnoise(loc * 16.0 + 4.1), 2.2);
    float cities = smoothstep(0.24, 0.52, cityNoise) * isLand * (1.0 - clouds * 0.72) * nightMask;

    // 环面投射在星球上的柔和阴影
    float ringShadow = 1.0;
    if (uHasRing > 0.5) {
      vec3 rP = ringRot * p;
      vec3 rS = ringRot * sunDir;
      if (abs(rS.y) > 0.001) {
        float st = -rP.y / rS.y;
        if (st > 0.0) {
          float sRad = length((rP + rS * st).xz);
          if (sRad > 1.55 && sRad < 2.38 && abs(sRad - 2.00) > 0.03) {
            ringShadow = 0.52;
          }
        }
      }
    }

    vec3 litBody = surfCol * (diff * ringShadow + 0.012);
    litBody += vec3(0.95, 0.97, 1.0) * clouds * (cloudDiff * 0.95 * ringShadow + 0.008);
    litBody += vec3(1.0, 0.94, 0.82) * spec * 0.75 * ringShadow;
    litBody += vec3(1.0, 0.76, 0.38) * cities * 1.45;

    // 晨昏线琥珀色大气散射余晖 + 边缘瑞利蓝光
    float fresnel = pow(1.0 - max(dot(N, -rd), 0.0), 3.6);
    float twilight = exp(-pow((NdotL + 0.02) * 5.8, 2.0));
    litBody += uAtmoCol * fresnel * (0.28 + 1.15 * smoothstep(-0.22, 0.45, NdotL));
    litBody += vec3(1.0, 0.48, 0.18) * twilight * fresnel * 0.65;

    col = litBody;
    alpha = 1.0;
  }

  // 3) 大气层外缘物理瑞利散射光晕（包裹星球边缘的湛蓝薄纱）
  if (hitAtmo.y > 0.0) {
    float tMid = hitPlanet.x > 0.0 ? (max(0.0, hitAtmo.x) + hitPlanet.x) * 0.5 : (max(0.0, hitAtmo.x) + hitAtmo.y) * 0.5;
    vec3 aPos = ro + rd * tMid;
    float rimDist = length(aPos);
    float shell = exp(-max(0.0, rimDist - 1.0) * 16.5);
    float sunSide = smoothstep(-0.35, 0.55, dot(normalize(aPos), sunDir));
    float atmoAlpha = shell * (0.16 + 0.72 * sunSide) * (hitPlanet.x > 0.0 ? 0.35 : 0.88);
    col += uAtmoCol * atmoAlpha * 1.15;
    alpha = max(alpha, clamp(atmoAlpha, 0.0, 1.0));
  }

  // 4) 《流浪地球2》行星发动机重聚变蓝色等离子光柱
  vec3 plumes = evalEnginePlumes(ro, rd, maxPlumeT, spinAng, uEnginePower, uTime);
  col += plumes;
  alpha = max(alpha, clamp(max(plumes.r, max(plumes.g, plumes.b)) * 1.2, 0.0, 1.0));

  // 5) 前半段行星环（横跨星球受光面与夜面）
  bool ringFront = (ringT > 0.0 && ringSample.a > 0.005) && (hitPlanet.x < 0.0 || ringT < hitPlanet.x);
  if (ringFront) {
    col = col * (1.0 - ringSample.a) + ringSample.rgb;
    alpha = max(alpha, ringSample.a);
  }

  if (alpha <= 0.004) discard;
  vec3 tone = acesTone(col);
  fragColor = vec4(tone, clamp(alpha, 0.0, 1.0));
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
    this.gargantuaProg = linkProgram(gl, SKY_VERT, GARGANTUA_FRAG);
    this.planetProg = linkProgram(gl, SKY_VERT, PLANET_FRAG);
    this.starProg = linkProgram(gl, STAR_VERT, STAR_FRAG);
    this.plateProg = linkProgram(gl, PLATE_VERT, PLATE_FRAG);

    this.skyU = {
      camRight: gl.getUniformLocation(this.skyProg, "uCamRight"),
      camUp: gl.getUniformLocation(this.skyProg, "uCamUp"),
      camFwd: gl.getUniformLocation(this.skyProg, "uCamFwd"),
      sunDir: gl.getUniformLocation(this.skyProg, "uSunDir"),
      aspect: gl.getUniformLocation(this.skyProg, "uAspect"),
      time: gl.getUniformLocation(this.skyProg, "uTime"),
      energy: gl.getUniformLocation(this.skyProg, "uEnergy"),
      warp: gl.getUniformLocation(this.skyProg, "uWarp"),
      skyDeep: gl.getUniformLocation(this.skyProg, "uSkyDeep"),
      skyNebula: gl.getUniformLocation(this.skyProg, "uSkyNebula"),
      skyReady: gl.getUniformLocation(this.skyProg, "uSkyReady"),
    };

    this.bhU = {
      camEye: gl.getUniformLocation(this.gargantuaProg, "uCamEye"),
      camRight: gl.getUniformLocation(this.gargantuaProg, "uCamRight"),
      camUp: gl.getUniformLocation(this.gargantuaProg, "uCamUp"),
      camFwd: gl.getUniformLocation(this.gargantuaProg, "uCamFwd"),
      aspect: gl.getUniformLocation(this.gargantuaProg, "uAspect"),
      time: gl.getUniformLocation(this.gargantuaProg, "uTime"),
      bhPos: gl.getUniformLocation(this.gargantuaProg, "uBhPos"),
      bhRadius: gl.getUniformLocation(this.gargantuaProg, "uBhRadius"),
      energy: gl.getUniformLocation(this.gargantuaProg, "uEnergy"),
      pulseAmp: gl.getUniformLocation(this.gargantuaProg, "uPulseAmp"),
      opacity: gl.getUniformLocation(this.gargantuaProg, "uOpacity"),
    };

    this.plU = {
      camEye: gl.getUniformLocation(this.planetProg, "uCamEye"),
      camRight: gl.getUniformLocation(this.planetProg, "uCamRight"),
      camUp: gl.getUniformLocation(this.planetProg, "uCamUp"),
      camFwd: gl.getUniformLocation(this.planetProg, "uCamFwd"),
      sunDir: gl.getUniformLocation(this.planetProg, "uSunDir"),
      aspect: gl.getUniformLocation(this.planetProg, "uAspect"),
      time: gl.getUniformLocation(this.planetProg, "uTime"),
      planetPos: gl.getUniformLocation(this.planetProg, "uPlanetPos"),
      planetRadius: gl.getUniformLocation(this.planetProg, "uPlanetRadius"),
      colorLit: gl.getUniformLocation(this.planetProg, "uColorLit"),
      colorMid: gl.getUniformLocation(this.planetProg, "uColorMid"),
      atmoCol: gl.getUniformLocation(this.planetProg, "uAtmoCol"),
      ringCol: gl.getUniformLocation(this.planetProg, "uRingCol"),
      hasRing: gl.getUniformLocation(this.planetProg, "uHasRing"),
      enginePower: gl.getUniformLocation(this.planetProg, "uEnginePower"),
      seed: gl.getUniformLocation(this.planetProg, "uSeed"),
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

  drawSky(camRight, camUp, camFwd, aspect, time, energy, warp = 0.0, sunDir = [-0.66, 0.34, 0.67]) {
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.useProgram(this.skyProg);
    gl.uniform3fv(this.skyU.camRight, camRight);
    gl.uniform3fv(this.skyU.camUp, camUp);
    gl.uniform3fv(this.skyU.camFwd, camFwd);
    gl.uniform3fv(this.skyU.sunDir, sunDir);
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

  /** 绘制《星际穿越》卡冈图雅黑洞（真实引力透镜光线追踪 + 多普勒炽热吸积盘） */
  drawGargantua(cam, time, bhPos, bhRadius, energy, pulseAmp = 0.0, opacity = 1.0) {
    if (opacity <= 0.01) return;
    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.gargantuaProg);
    gl.uniform3fv(this.bhU.camEye, cam.eye);
    gl.uniform3fv(this.bhU.camRight, cam.camRight);
    gl.uniform3fv(this.bhU.camUp, cam.camUp);
    gl.uniform3fv(this.bhU.camFwd, cam.camFwd);
    gl.uniform1f(this.bhU.aspect, cam.aspect);
    gl.uniform1f(this.bhU.time, time);
    gl.uniform3fv(this.bhU.bhPos, bhPos);
    gl.uniform1f(this.bhU.bhRadius, bhRadius);
    gl.uniform1f(this.bhU.energy, energy);
    gl.uniform1f(this.bhU.pulseAmp, pulseAmp);
    gl.uniform1f(this.bhU.opacity, opacity);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  /** 绘制《流浪地球2》级真 3D GPU 巨行星（地表云层 + 夜面灯火 + 行星发动机重聚变光柱 + 精确本影行星环） */
  drawHeroPlanet3D(cam, time, opts) {
    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.planetProg);
    gl.uniform3fv(this.plU.camEye, cam.eye);
    gl.uniform3fv(this.plU.camRight, cam.camRight);
    gl.uniform3fv(this.plU.camUp, cam.camUp);
    gl.uniform3fv(this.plU.camFwd, cam.camFwd);
    gl.uniform3fv(this.plU.sunDir, opts.sunDir || [-0.66, 0.34, 0.67]);
    gl.uniform1f(this.plU.aspect, cam.aspect);
    gl.uniform1f(this.plU.time, time);
    gl.uniform3fv(this.plU.planetPos, opts.pos || [0, 0, 0]);
    gl.uniform1f(this.plU.planetRadius, opts.radius || 2.8);
    gl.uniform3fv(this.plU.colorLit, opts.colorLit || [0.85, 0.90, 0.98]);
    gl.uniform3fv(this.plU.colorMid, opts.colorMid || [0.24, 0.44, 0.66]);
    gl.uniform3fv(this.plU.atmoCol, opts.atmoCol || [0.28, 0.66, 1.0]);
    gl.uniform3fv(this.plU.ringCol, opts.ringCol || [0.84, 0.80, 0.72]);
    gl.uniform1f(this.plU.hasRing, opts.hasRing ? 1.0 : 0.0);
    gl.uniform1f(this.plU.enginePower, opts.enginePower ?? 0.85);
    gl.uniform1f(this.plU.seed, opts.seed || 1.0);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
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
