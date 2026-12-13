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

function buildStationMesh() {
  const verts = [];
  const pushTri = (a, b, c, n, matId, grp) => {
    verts.push(
      a[0], a[1], a[2], n[0], n[1], n[2], matId, grp,
      b[0], b[1], b[2], n[0], n[1], n[2], matId, grp,
      c[0], c[1], c[2], n[0], n[1], n[2], matId, grp
    );
  };

  const addBox = (cx, cy, cz, sx, sy, sz, matId, grp = 0) => {
    const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
    const faces = [
      { n: [1, 0, 0], pts: [[hx,-hy,-hz],[hx,hy,-hz],[hx,hy,hz],[hx,-hy,hz]] },
      { n: [-1, 0, 0], pts: [[-hx,-hy,hz],[-hx,hy,hz],[-hx,hy,-hz],[-hx,-hy,-hz]] },
      { n: [0, 1, 0], pts: [[-hx,hy,-hz],[-hx,hy,hz],[hx,hy,hz],[hx,hy,-hz]] },
      { n: [0, -1, 0], pts: [[-hx,-hy,hz],[-hx,-hy,-hz],[hx,-hy,-hz],[hx,-hy,hz]] },
      { n: [0, 0, 1], pts: [[-hx,-hy,hz],[hx,-hy,hz],[hx,hy,hz],[-hx,hy,hz]] },
      { n: [0, 0, -1], pts: [[hx,-hy,-hz],[-hx,-hy,-hz],[-hx,hy,-hz],[hx,hy,-hz]] },
    ];
    for (const f of faces) {
      const p = f.pts.map(([x, y, z]) => [cx + x, cy + y, cz + z]);
      pushTri(p[0], p[1], p[2], f.n, matId, grp);
      pushTri(p[0], p[2], p[3], f.n, matId, grp);
    }
  };

  const addCylinderX = (cx, cy, cz, len, r, segs, matId, grp = 0) => {
    const x0 = cx - len * 0.5;
    const x1 = cx + len * 0.5;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * TAU;
      const a1 = ((i + 1) / segs) * TAU;
      const c0 = cos(a0), s0 = sin(a0);
      const c1 = cos(a1), s1 = sin(a1);
      const am = (a0 + a1) * 0.5;
      const nSide = [0, cos(am), sin(am)];
      const p00 = [x0, cy + c0 * r, cz + s0 * r];
      const p01 = [x0, cy + c1 * r, cz + s1 * r];
      const p10 = [x1, cy + c0 * r, cz + s0 * r];
      const p11 = [x1, cy + c1 * r, cz + s1 * r];
      pushTri(p00, p10, p11, nSide, matId, grp);
      pushTri(p00, p11, p01, nSide, matId, grp);
      // 端盖
      pushTri([x0, cy, cz], p01, p00, [-1, 0, 0], matId, grp);
      pushTri([x1, cy, cz], p10, p11, [1, 0, 0], matId, grp);
    }
  };

  // 添加绕 X 轴旋转的《流浪地球2》领航员级离心重力环
  const addCentrifugeRing = (xPos, majorR, tubeW, tubeH, segs, grp) => {
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * TAU;
      const a1 = ((i + 1) / segs) * TAU;
      const c0 = cos(a0), s0 = sin(a0);
      const c1 = cos(a1), s1 = sin(a1);
      const am = (a0 + a1) * 0.5;
      const rIn = majorR - tubeH * 0.5;
      const rOut = majorR + tubeH * 0.5;
      const x0 = xPos - tubeW * 0.5;
      const x1 = xPos + tubeW * 0.5;
      const mat = i % 3 === 0 ? 3 : 0; // 每隔 3 段嵌入暖白舷窗舱段

      // 外圈面
      const o00 = [x0, c0 * rOut, s0 * rOut];
      const o01 = [x0, c1 * rOut, s1 * rOut];
      const o10 = [x1, c0 * rOut, s0 * rOut];
      const o11 = [x1, c1 * rOut, s1 * rOut];
      pushTri(o00, o10, o11, [0, cos(am), sin(am)], mat, grp);
      pushTri(o00, o11, o01, [0, cos(am), sin(am)], mat, grp);

      // 内圈面
      const i00 = [x0, c0 * rIn, s0 * rIn];
      const i01 = [x0, c1 * rIn, s1 * rIn];
      const i10 = [x1, c0 * rIn, s0 * rIn];
      const i11 = [x1, c1 * rIn, s1 * rIn];
      pushTri(i00, i11, i10, [0, -cos(am), -sin(am)], 1, grp);
      pushTri(i00, i01, i11, [0, -cos(am), -sin(am)], 1, grp);

      // 左右侧面
      pushTri(i00, o00, o01, [-1, 0, 0], 0, grp);
      pushTri(i00, o01, i01, [-1, 0, 0], 0, grp);
      pushTri(i10, o11, o10, [1, 0, 0], 0, grp);
      pushTri(i10, i11, o11, [1, 0, 0], 0, grp);
    }
    // 4 根辐射支撑桁架辐条
    for (let s = 0; s < 4; s++) {
      const a = (s / 4) * TAU;
      const rMid = majorR * 0.5;
      const cy = cos(a) * rMid;
      const cz = sin(a) * rMid;
      if (s % 2 === 0) addBox(xPos, cy, cz, 0.055, majorR, 0.055, 1, grp);
      else addBox(xPos, cy, cz, 0.055, 0.055, majorR, 1, grp);
    }
  };

  // 1) 主轴桁架与加压核心居住舱段（沿 X 轴展开）
  addBox(0, 0, 0, 3.8, 0.14, 0.14, 1, 0);
  addCylinderX(0, 0, 0, 1.35, 0.22, 14, 0, 0);
  addCylinderX(-1.05, 0, 0, 0.52, 0.17, 12, 0, 0);
  addCylinderX(1.05, 0, 0, 0.52, 0.17, 12, 0, 0);
  // 核心对接球与观察窗灯带
  addBox(0, 0.21, 0, 0.42, 0.06, 0.14, 3, 0);
  addBox(0, -0.21, 0, 0.42, 0.06, 0.14, 3, 0);

  // 2) 双反向旋转领航员离心重力环（外环大、副环紧随，电影级机械厚重感）
  addCentrifugeRing(-0.42, 0.92, 0.14, 0.12, 24, 1);
  addCentrifugeRing(0.46, 0.72, 0.11, 0.10, 20, -1);

  // 3) 4 组共 8 片巨型金蓝光伏太阳翼（ISS / 领航员标志性镜面反光翼）
  const wingXs = [-1.68, -1.28, 1.28, 1.68];
  for (const wx of wingXs) {
    addBox(wx, 0, 0.96, 0.26, 0.018, 1.52, 2, 0);
    addBox(wx, 0, -0.96, 0.26, 0.018, 1.52, 2, 0);
    // 翼根支撑杆
    addBox(wx, 0, 0, 0.04, 0.04, 0.46, 1, 0);
  }

  // 4) 白色热控散热翼（垂直于太阳翼，matId = 5：上下文负载 >70% 时物理红热发光预警！）
  addBox(-0.88, 0.48, 0, 0.18, 0.62, 0.016, 5, 0);
  addBox(0.88, -0.48, 0, 0.18, 0.62, 0.016, 5, 0);

  // 5) 顶部高增益定向通信天线（AI 委派协作时点亮定向信标）
  addBox(0, 0.44, 0, 0.045, 0.42, 0.045, 1, 0);
  addBox(0, 0.66, 0, 0.24, 0.05, 0.24, 4, 0);

  return new Float32Array(verts);
}

// ==================== WebGL2 线性 HDR 着色器管线 ====================

const FULLSCREEN_VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = pos;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.9999, 1.0);
}
`;

// 通道 1：真实物理动态深空穹顶（无接缝球面银河尘埃裂谷 + 普朗克黑体多色恒星 + 脉冲星双极相对论喷流 + 远景彗星双尾 + 太阳光学）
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

// 动态真实天体现象：遥远脉冲星双极相对论喷流 + 深空彗星双尾（离子蓝尾严格背离太阳！）
vec3 dynamicCosmicPhenomena(vec3 dir, vec3 sunDir, float t, float energy) {
  vec3 outCol = vec3(0.0);

  // 1) 遥远活跃脉冲星（旋转双极同步辐射喷流，随 Dimo 实时算力微弱脉动）
  vec3 pulsarDir = normalize(vec3(-0.62, 0.44, -0.65));
  vec3 dP = dir - pulsarDir * dot(dir, pulsarDir);
  float distP = length(dP);
  if (dot(dir, pulsarDir) > 0.92 && distP < 0.16) {
    float pCore = exp(-distP * distP * 9500.0) * (1.8 + energy * 1.2);
    // 脉冲星旋转磁轴喷流
    float rot = t * 0.65;
    vec3 uAxis = normalize(cross(pulsarDir, vec3(0.0, 1.0, 0.0)));
    vec3 vAxis = cross(pulsarDir, uAxis);
    vec2 loc = vec2(dot(dP, uAxis), dot(dP, vAxis));
    vec2 jetAxis = vec2(cos(rot), sin(rot));
    float along = dot(loc, jetAxis);
    float perp = abs(dot(loc, vec2(-jetAxis.y, jetAxis.x)));
    float jet = exp(-perp * 420.0) * exp(-abs(along) * 18.0) * smoothstep(0.002, 0.014, abs(along));
    float pulse = 0.65 + 0.35 * sin(t * 9.5);
    outCol += vec3(0.75, 0.90, 1.0) * (pCore + jet * 1.65 * pulse);
  }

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
uniform vec3 uCamEye;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform mat4 uViewProj;
uniform vec3 uSunDir;
uniform float uAspect;
uniform float uTanHalfFov;
uniform float uTime;
uniform vec3 uPlanetPos;
uniform float uPlanetRadius;
uniform vec3 uColorLit;
uniform vec3 uColorMid;
uniform vec3 uAtmoCol;
uniform vec3 uRingCol;
uniform float uHasRing;
uniform float uEnginePower;
uniform float uAuroraPower;
uniform float uIsMoon;
uniform vec3 uEclipsePos;
uniform float uEclipseRadius;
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

// 《流浪地球2》重聚变行星发动机蓝白离子光柱（克制且真实的高能辐射，由 HDR Bloom 扩散光晕）
vec3 evalEnginePlumes(vec3 ro, vec3 rd, float maxT, float spinAng, float power, float time) {
  if (power <= 0.05) return vec3(0.0);
  float cs = cos(spinAng), sn = sin(spinAng);

  vec3 dirs[5];
  dirs[0] = normalize(vec3(0.86, 0.34, 0.38));
  dirs[1] = normalize(vec3(-0.42, 0.48, 0.77));
  dirs[2] = normalize(vec3(0.24, 0.56, -0.79));
  dirs[3] = normalize(vec3(-0.88, 0.18, -0.44));
  dirs[4] = normalize(vec3(0.15, -0.32, 0.93));

  vec3 accum = vec3(0.0);
  float beamLen = 0.38 + power * 0.22;

  for (int i = 0; i < 5; i++) {
    vec3 d0 = dirs[i];
    vec3 eDir = vec3(d0.x * cs - d0.z * sn, d0.y, d0.x * sn + d0.z * cs);
    vec3 pStart = eDir * 0.992;

    vec3 w0 = ro - pStart;
    float a = dot(rd, rd);
    float b = dot(rd, eDir);
    float c = dot(eDir, eDir);
    float d = dot(rd, w0);
    float e = dot(eDir, w0);
    float denom = max(0.0001, a * c - b * b);

    float tRay = clamp((b * e - c * d) / denom, 0.0, maxT);
    float sBeam = (a * e - b * d) / denom;
    if (sBeam < -0.015 || sBeam > beamLen) continue;

    vec3 closestOnRay = ro + rd * tRay;
    if (length(closestOnRay) < 0.996) continue;

    vec3 closestOnBeam = pStart + eDir * max(0.0, sBeam);
    float dist = length(closestOnRay - closestOnBeam);

    float hNorm = clamp(sBeam / beamLen, 0.0, 1.0);
    float width = 0.011 + hNorm * 0.026;
    float mach = 0.80 + 0.20 * sin(hNorm * 36.0 - time * 12.0 + float(i) * 1.7);
    float fade = (1.0 - smoothstep(0.12, 1.0, hNorm)) * smoothstep(-0.015, 0.025, sBeam);

    float core = exp(-pow(dist / (width * 0.40), 2.0)) * fade * mach;
    float sheath = exp(-pow(dist / (width * 1.55), 2.0)) * fade * 0.45;
    float baseFlash = exp(-length(closestOnRay - pStart) * 14.0) * 0.72;

    accum += vec3(0.92, 0.98, 1.0) * core * 3.4 * power;
    accum += vec3(0.14, 0.62, 1.0) * (sheath + baseFlash) * 1.65 * power;
  }
  return accum;
}

vec4 evalRing(vec3 ro, vec3 rd, vec3 sunDir, mat3 ringRot, vec3 ringCol) {
  vec3 rRo = ringRot * ro;
  vec3 rRd = ringRot * rd;
  if (abs(rRd.y) < 0.0002) return vec4(0.0);
  float t = -rRo.y / rRd.y;
  if (t <= 0.0) return vec4(0.0);

  vec3 hitL = rRo + rRd * t;
  float rad = length(hitL.xz);
  if (rad < 1.32 || rad > 2.42) return vec4(0.0);

  float cRing = smoothstep(1.32, 1.38, rad) * (1.0 - smoothstep(1.53, 1.57, rad)) * 0.28;
  float bRing = smoothstep(1.55, 1.60, rad) * (1.0 - smoothstep(1.93, 1.97, rad)) * 0.84;
  float aRing = smoothstep(2.03, 2.07, rad) * (1.0 - smoothstep(2.36, 2.42, rad)) * 0.60;
  float encke = 1.0 - exp(-pow((rad - 2.29) * 55.0, 2.0)) * 0.85;
  float micro = 0.74 + 0.26 * sin(rad * 120.0) * cos(rad * 43.0);
  float dens = (cRing + bRing + aRing) * encke * micro;
  if (dens <= 0.01) return vec4(0.0);

  vec3 hitWorld = ro + rd * t;
  vec2 sh = intersectSphere(hitWorld, sunDir, 1.0);
  float shadow = 1.0;
  if (sh.x > 0.0) {
    vec3 missP = hitWorld + sunDir * max(0.0, -dot(hitWorld, sunDir));
    shadow = smoothstep(0.96, 1.04, length(missP)) * 0.96 + 0.04;
  }

  vec3 col = ringCol * (0.90 + 0.22 * sin(rad * 19.0)) * shadow * 1.15;
  return vec4(col * dens, clamp(dens, 0.0, 0.92));
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uCamFwd + uCamRight * (ndc.x * uAspect * uTanHalfFov) + uCamUp * (ndc.y * uTanHalfFov));

  vec3 ro = (uCamEye - uPlanetPos) / max(0.001, uPlanetRadius);
  vec3 sunDir = normalize(uSunDir);

  float tiltX = 0.24;
  float tiltZ = -0.20;
  float cx = cos(tiltX), sx = sin(tiltX);
  float cz = cos(tiltZ), sz = sin(tiltZ);
  mat3 ringRot = mat3(
    cz, -sz, 0.0,
    sz * cx, cz * cx, -sx,
    sz * sx, cz * sx, cx
  );

  vec2 hitAtmo = intersectSphere(ro, rd, 1.13);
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

  vec2 hitOuter = intersectSphere(ro, rd, 1.72);
  if (hitAtmo.y < 0.0 && ringSample.a <= 0.005 && hitOuter.y < 0.0) discard;

  float spinAng = uTime * 0.032 + uSeed;
  vec3 col = vec3(0.0);
  float alpha = 0.0;
  float depthWorldT = -1.0;

  bool ringBehind = (ringT > 0.0 && ringSample.a > 0.005) && (hitPlanet.x < 0.0 || ringT > hitPlanet.x);
  if (ringBehind) {
    col = ringSample.rgb;
    alpha = ringSample.a;
    if (ringSample.a > 0.35) depthWorldT = ringT * uPlanetRadius;
  }

  float maxPlumeT = hitPlanet.x > 0.0 ? hitPlanet.x : (hitOuter.y > 0.0 ? hitOuter.y : 20.0);
  if (hitPlanet.x > 0.0) {
    depthWorldT = hitPlanet.x * uPlanetRadius;
    vec3 p = ro + rd * hitPlanet.x;
    vec3 N = normalize(p);
    float cs = cos(-spinAng), sn = sin(-spinAng);
    vec3 loc = vec3(N.x * cs - N.z * sn, N.y, N.x * sn + N.z * cs);

    float cont = fbm(loc * 3.2 + vec3(uSeed * 0.37));
    float detail = fbm(loc * 10.5 + vec3(cont * 1.25));
    float isLand = smoothstep(0.49, 0.56, cont + (detail - 0.5) * 0.22);

    vec3 cloudPos = vec3(loc.x * 4.4 + uTime * 0.015, loc.y * 6.8, loc.z * 4.4 - uTime * 0.012);
    float clouds = uIsMoon > 0.5 ? smoothstep(0.55, 0.85, fbm(cloudPos * 0.8)) * 0.35 : smoothstep(0.47, 0.78, fbm(cloudPos + vec3(detail * 0.85)));
    // 云层向下方地表/海面投射微弱真实浮雕阴影
    float cloudShad = uIsMoon > 0.5 ? 1.0 : (1.0 - smoothstep(0.48, 0.78, fbm(cloudPos + vec3(0.06, 0.02, -0.05) + vec3(detail * 0.85))) * 0.38);

    vec3 oceanCol = uColorMid * 0.32;
    vec3 landCol = mix(uColorMid * 0.78, uColorLit * 0.94, clamp(detail * 1.35, 0.0, 1.0));
    vec3 iceCap = vec3(0.92, 0.95, 0.99) * smoothstep(0.74, 0.92, abs(loc.y)) * (1.0 - uIsMoon);
    vec3 surfCol = uIsMoon > 0.5 ? mix(uColorMid * 0.62, uColorLit * 0.92, clamp(cont * 1.15 + detail * 0.45, 0.0, 1.0)) : mix(oceanCol, landCol, isLand);
    surfCol = mix(surfCol, vec3(0.94, 0.97, 1.0), clamp(iceCap.r, 0.0, 0.85));

    float NdotL = dot(N, sunDir);
    float diff = smoothstep(-0.07, 0.14, NdotL) * max(0.0, NdotL * 0.96 + 0.04);
    float cloudDiff = smoothstep(-0.05, 0.20, NdotL) * max(0.0, NdotL);

    vec3 H = normalize(sunDir - rd);
    float spec = pow(max(dot(N, H), 0.0), 64.0) * (1.0 - isLand) * (1.0 - clouds) * max(0.0, NdotL) * (1.0 - uIsMoon);

    float nightMask = smoothstep(0.04, -0.20, NdotL);
    float cityNoise = pow(vnoise(loc * 115.0) * vnoise(loc * 46.0 + 4.1), 2.6);
    float cities = smoothstep(0.28, 0.56, cityNoise) * isLand * (1.0 - clouds * 0.72) * nightMask * (1.0 - uIsMoon);

    // 真实月食物理检测：当子卫星公转进入主行星阴影锥时，阳光熄灭并泛起大气折射铜红血月光！
    vec3 eclipseTint = vec3(1.0);
    if (uEclipseRadius > 0.001) {
      vec3 worldP = uPlanetPos + p * uPlanetRadius;
      vec3 relE = worldP - uEclipsePos;
      float projE = dot(relE, sunDir);
      if (projE < 0.0) {
        float distE = length(relE - sunDir * projE);
        float umbra = smoothstep(uEclipseRadius * 0.92, uEclipseRadius * 1.08, distE);
        eclipseTint = mix(vec3(0.22, 0.06, 0.03), vec3(1.0), umbra);
      }
    }

    float ringShadow = 1.0;
    if (uHasRing > 0.5) {
      vec3 rP = ringRot * p;
      vec3 rS = ringRot * sunDir;
      if (abs(rS.y) > 0.001) {
        float st = -rP.y / rS.y;
        if (st > 0.0) {
          float sRad = length((rP + rS * st).xz);
          if (sRad > 1.55 && sRad < 2.38 && abs(sRad - 2.00) > 0.03) ringShadow = 0.45;
        }
      }
    }

    // 真实高反差太阳照度（深邃海洋 + 锐利白云立体层次 + 漆黑夜面与点点城市微光 + 真实月食铜红本影）
    vec3 litBody = surfCol * (diff * 1.08 * ringShadow * cloudShad * eclipseTint + 0.003);
    litBody += vec3(0.96, 0.98, 1.0) * clouds * (cloudDiff * 1.18 * ringShadow * eclipseTint + 0.002);
    litBody += vec3(1.0, 0.95, 0.85) * spec * 1.25 * ringShadow * eclipseTint;
    litBody += vec3(1.0, 0.72, 0.30) * cities * 2.15;

    // 真实南北极地磁极光带（Aurora Borealis/Australis，随 AI 算力/地磁指数 Kp 实时脉动！）
    if (uIsMoon < 0.5 && uAuroraPower > 0.02) {
      float polarBelt = exp(-pow((abs(loc.y) - 0.80) * 14.0, 2.0));
      float lonA = atan(loc.z, loc.x);
      float curtain = sin(lonA * 7.0 + uTime * 1.3 + fbm(loc * 6.0 + vec3(uTime * 0.25)) * 5.0) * 0.5 + 0.5;
      float auroraMask = polarBelt * pow(curtain, 2.2) * smoothstep(0.18, -0.25, NdotL);
      vec3 auroraCol = mix(vec3(0.12, 0.96, 0.58), vec3(0.32, 0.52, 1.0), smoothstep(0.78, 0.88, abs(loc.y)));
      litBody += auroraCol * auroraMask * uAuroraPower * 1.65;
    }

    float fresnel = pow(1.0 - max(dot(N, -rd), 0.0), 3.8);
    float twilight = exp(-pow((NdotL + 0.02) * 6.2, 2.0));
    litBody += uAtmoCol * fresnel * (0.18 + 1.45 * smoothstep(-0.20, 0.45, NdotL));
    litBody += vec3(1.0, 0.44, 0.16) * twilight * fresnel * 0.85;

    col = litBody;
    alpha = 1.0;
  }

  // 仅在星球本体外缘的薄大气层壳绘制瑞利散射外晕（本体表面已由 fresnel 平滑着色，彻底消除近景圆环断层）
  if (hitAtmo.y > 0.0 && hitPlanet.x < 0.0) {
    float tMid = (max(0.0, hitAtmo.x) + hitAtmo.y) * 0.5;
    vec3 aPos = ro + rd * tMid;
    float rimDist = length(aPos);
    float shell = exp(-max(0.0, rimDist - 1.0) * 18.0);
    float sunSide = smoothstep(-0.32, 0.55, dot(normalize(aPos), sunDir));
    float atmoAlpha = shell * (0.10 + 0.82 * sunSide) * 0.90;
    col += uAtmoCol * atmoAlpha * 1.55;
    alpha = max(alpha, clamp(atmoAlpha, 0.0, 1.0));
  }

  vec3 plumes = evalEnginePlumes(ro, rd, maxPlumeT, spinAng, uEnginePower, uTime);
  col += plumes;
  alpha = max(alpha, clamp(max(plumes.r, max(plumes.g, plumes.b)) * 0.85, 0.0, 1.0));

  bool ringFront = (ringT > 0.0 && ringSample.a > 0.005) && (hitPlanet.x < 0.0 || ringT < hitPlanet.x);
  if (ringFront) {
    col = col * (1.0 - ringSample.a) + ringSample.rgb;
    alpha = max(alpha, ringSample.a);
    if (ringSample.a > 0.35 && (depthWorldT < 0.0 || ringT * uPlanetRadius < depthWorldT)) {
      depthWorldT = ringT * uPlanetRadius;
    }
  }

  if (alpha <= 0.004) discard;

  // 写入精确硬件深度！让 3D 金属空间站绕到行星背后时被行星地平线真实遮挡
  if (depthWorldT > 0.0) {
    vec3 worldHit = uCamEye + rd * depthWorldT;
    vec4 clipHit = uViewProj * vec4(worldHit, 1.0);
    gl_FragDepth = clamp((clipHit.z / clipHit.w) * 0.5 + 0.5, 0.0, 0.9999);
  } else {
    gl_FragDepth = 0.9999;
  }

  fragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`;

// 通道 4：真 3D 程序化金属空间站 PBR 着色器（GGX 太阳翼反光 + 解析行星本影遮阳 + 行星反照光 + 硬件深度遮挡）
const STATION_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aMeta; // x=matId, y=groupFlag (1/-1 为反向旋转双离心重力环)

uniform mat4 uViewProj;
uniform mat4 uModel;
uniform float uTime;

out vec3 vWorldPos;
out vec3 vWorldNormal;
out float vMatId;

void main() {
  vec3 lp = aPos;
  vec3 ln = aNormal;

  // 双离心重力环绕主轴 X 实时反向旋转
  if (abs(aMeta.y) > 0.5) {
    float ang = uTime * 0.55 * aMeta.y;
    float ca = cos(ang), sa = sin(ang);
    lp = vec3(lp.x, lp.y * ca - lp.z * sa, lp.y * sa + lp.z * ca);
    ln = vec3(ln.x, ln.y * ca - ln.z * sa, ln.y * sa + ln.z * ca);
  }

  vec4 world = uModel * vec4(lp, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(mat3(uModel) * ln);
  vMatId = aMeta.x;
  gl_Position = uViewProj * world;
}
`;

const STATION_FRAG = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vWorldNormal;
in float vMatId;

uniform vec3 uCamEye;
uniform vec3 uSunDir;
uniform vec3 uPlanetPos;
uniform float uPlanetRadius;
uniform vec3 uPlanetAtmo;
uniform vec3 uStatusColor;
uniform float uSignalPulse;
uniform float uThermalLoad;
uniform float uTime;
out vec4 fragColor;

// 简化 GGX 高光项（真实金属太阳翼与隔热箔反光）
float ggxSpec(vec3 N, vec3 V, vec3 L, float rough) {
  vec3 H = normalize(V + L);
  float NdotH = max(dot(N, H), 0.0);
  float a = rough * rough;
  float a2 = a * a;
  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  return a2 / max(0.0008, 3.1415926 * denom * denom);
}

// 解析球体本影遮阳：空间站绕到行星背后进入本影后，太阳直射熄灭！
float planetSunVisibility(vec3 pos, vec3 sunDir, vec3 planetPos, float planetR) {
  if (planetR <= 0.001) return 1.0;
  vec3 rel = pos - planetPos;
  float proj = dot(rel, sunDir);
  if (proj > 0.0) return 1.0; // 在行星向阳侧，完全受光
  vec3 perp = rel - sunDir * proj;
  float dist = length(perp);
  // 真实半影软边过渡（空间站从行星漆黑本影转出时，太阳翼先亮起一线金白强光！）
  return smoothstep(planetR * 0.96, planetR * 1.06, dist);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(uCamEye - vWorldPos);
  vec3 L = normalize(uSunDir);

  float sunVis = planetSunVisibility(vWorldPos, L, uPlanetPos, uPlanetRadius);
  float NdotL = max(dot(N, L), 0.0);

  // 来自下方明亮行星云层的天蓝反照光（Earthshine / Planet Albedo Bounce）
  vec3 toPlanet = normalize(uPlanetPos - vWorldPos);
  float planetLitSide = smoothstep(-0.35, 0.55, dot(-toPlanet, L));
  float bounce = max(dot(N, toPlanet), 0.0) * (0.14 + 0.34 * planetLitSide);

  vec3 baseCol;
  float rough;
  float metal;
  vec3 emissive = vec3(0.0);

  if (vMatId < 0.5) {
    // 0: 白色多层隔热舱体（NASA/UEG 空间站白陶瓷隔热层）
    baseCol = vec3(0.86, 0.89, 0.93);
    rough = 0.42;
    metal = 0.15;
  } else if (vMatId < 1.5) {
    // 1: 深钛合金桁架
    baseCol = vec3(0.28, 0.32, 0.38);
    rough = 0.36;
    metal = 0.78;
  } else if (vMatId < 2.5) {
    // 2: 金蓝光伏太阳翼（高镜面反光，受光时触发物理 Bloom 闪烁）
    baseCol = vec3(0.22, 0.34, 0.56);
    rough = 0.16;
    metal = 0.92;
  } else if (vMatId < 3.5) {
    // 3: 居住舱暖白观察窗（进入行星漆黑本影时清晰可见的微弱暖灯）
    baseCol = vec3(0.82, 0.85, 0.90);
    rough = 0.25;
    metal = 0.20;
    emissive = vec3(1.0, 0.78, 0.44) * (1.25 + 0.35 * (1.0 - sunVis));
  } else if (vMatId < 4.5) {
    // 4: 高增益定向通信天线（响应真实 AI 活跃与跨 AI 委派脉冲）
    baseCol = vec3(0.74, 0.78, 0.84);
    rough = 0.28;
    metal = 0.65;
    float beacon = 0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * 5.2));
    emissive = uStatusColor * (0.85 + uSignalPulse * 2.8) * beacon;
  } else {
    // 5: 热控散热翼（真实物理热力学逻辑：上下文 CTX 超过 70% 时暗红发光，>90% 炙橙预警！）
    baseCol = vec3(0.84, 0.86, 0.90);
    rough = 0.38;
    metal = 0.35;
    float heat = smoothstep(0.68, 0.98, uThermalLoad);
    emissive = mix(vec3(0.85, 0.14, 0.04), vec3(1.0, 0.56, 0.14), heat) * heat * 2.4;
  }

  // 太阳硬直射光 + GGX 金属镜面反光
  vec3 sunCol = vec3(1.0, 0.96, 0.90) * 2.35 * sunVis;
  vec3 diff = baseCol * (1.0 - metal * 0.65) * NdotL * sunCol;
  vec3 specTint = mix(vec3(0.08), vMatId > 1.5 && vMatId < 2.5 ? vec3(1.0, 0.84, 0.58) : baseCol, metal);
  vec3 spec = specTint * ggxSpec(N, V, L, rough) * NdotL * sunCol * (vMatId > 1.5 && vMatId < 2.5 ? 2.4 : 0.85);

  // 行星反照补光 + 极微弱宇宙背景环境光
  vec3 env = baseCol * (uPlanetAtmo * bounce * 0.55 + vec3(0.008, 0.012, 0.020));

  vec3 col = diff + spec + env + emissive;
  fragColor = vec4(col, 1.0);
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
  vec2 caOff = ndc * 0.0011 * r2;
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
      hasRing: gl.getUniformLocation(this.planetProg, "uHasRing"),
      enginePower: gl.getUniformLocation(this.planetProg, "uEnginePower"),
      auroraPower: gl.getUniformLocation(this.planetProg, "uAuroraPower"),
      isMoon: gl.getUniformLocation(this.planetProg, "uIsMoon"),
      eclipsePos: gl.getUniformLocation(this.planetProg, "uEclipsePos"),
      eclipseRadius: gl.getUniformLocation(this.planetProg, "uEclipseRadius"),
      seed: gl.getUniformLocation(this.planetProg, "uSeed"),
    };

    this.stU = {
      vp: gl.getUniformLocation(this.stationProg, "uViewProj"),
      model: gl.getUniformLocation(this.stationProg, "uModel"),
      time: gl.getUniformLocation(this.stationProg, "uTime"),
      camEye: gl.getUniformLocation(this.stationProg, "uCamEye"),
      sunDir: gl.getUniformLocation(this.stationProg, "uSunDir"),
      planetPos: gl.getUniformLocation(this.stationProg, "uPlanetPos"),
      planetRadius: gl.getUniformLocation(this.stationProg, "uPlanetRadius"),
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

    // 真 3D 程序化金属空间站 VAO
    const stData = buildStationMesh();
    this.stationVertCount = stData.length / 8;
    this.stationVao = gl.createVertexArray();
    this.stationBuf = gl.createBuffer();
    gl.bindVertexArray(this.stationVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.stationBuf);
    gl.bufferData(gl.ARRAY_BUFFER, stData, gl.STATIC_DRAW);
    const stStride = 8 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stStride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stStride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stStride, 24);
    gl.bindVertexArray(null);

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
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.planetProg);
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
    gl.uniform1f(this.plU.hasRing, opts.hasRing ? 1.0 : 0.0);
    gl.uniform1f(this.plU.enginePower, opts.enginePower ?? 0.85);
    gl.uniform1f(this.plU.auroraPower, opts.auroraPower ?? 0.0);
    gl.uniform1f(this.plU.isMoon, opts.isMoon ? 1.0 : 0.0);
    gl.uniform3fv(this.plU.eclipsePos, opts.eclipsePos || [0, 0, 0]);
    gl.uniform1f(this.plU.eclipseRadius, opts.eclipseRadius || 0.0);
    gl.uniform1f(this.plU.seed, opts.seed || 1.0);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  /** 绘制真 3D 程序化金属空间站（与 GPU 行星共享硬件深度缓冲 + 行星本影遮阳 + GGX 太阳翼反光） */
  drawStationMesh3D(cam, time, opts) {
    const gl = this.gl;
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.useProgram(this.stationProg);
    gl.bindVertexArray(this.stationVao);
    gl.uniformMatrix4fv(this.stU.vp, false, cam.vp);
    gl.uniformMatrix4fv(this.stU.model, false, opts.model);
    gl.uniform1f(this.stU.time, time);
    gl.uniform3fv(this.stU.camEye, cam.eye);
    gl.uniform3fv(this.stU.sunDir, opts.sunDir || [-0.68, 0.34, 0.65]);
    gl.uniform3fv(this.stU.planetPos, opts.planetPos || [0, 0, 0]);
    gl.uniform1f(this.stU.planetRadius, opts.planetRadius || 0.0);
    gl.uniform3fv(this.stU.planetAtmo, opts.planetAtmo || [0.28, 0.64, 1.0]);
    gl.uniform3fv(this.stU.statusColor, opts.statusColor || [0.48, 0.92, 0.86]);
    gl.uniform1f(this.stU.signalPulse, opts.signalPulse || 0.0);
    gl.uniform1f(this.stU.thermalLoad, opts.thermalLoad || 0.0);
    gl.drawArrays(gl.TRIANGLES, 0, this.stationVertCount);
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
