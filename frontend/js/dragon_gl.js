/**
 * 龙脉 · DIMO NEXUS 三维东方神龙与协作星枢引擎
 *
 * 技术亮点：
 * - 纯手写 WebGL2 着色器（零外部引擎 CDN），支持一键性能分档（ultra / standard / eco）。
 * - 108 节三维动态骨骼 + Instanced Rendering（1,600 ~ 6,000 枚青玉鎏金立体龙鳞）
 *   + 龙首角冠 + HDR 龙眼 + 物理弹性龙须 + 脊背金鬃。
 * - 真实 Token 增量驱动沿龙脊传播的能量光波；活跃 AI 驱动神龙转向守护；
 *   父子协作驱动三维贝塞尔能量龙脉与双向光子脉冲。
 * - 当设备不支持 WebGL2 时，自动平滑降级到 Canvas 2D 光脉星图，确保 100% 可用。
 */

const QUALITY_PRESETS = {
  ultra: { scalesPerRing: 20, rings: 300, dustCount: 28000, dprCap: 2.0 },
  standard: { scalesPerRing: 15, rings: 240, dustCount: 14000, dprCap: 1.75 },
  eco: { scalesPerRing: 10, rings: 160, dustCount: 4800, dprCap: 1.25 },
};

function hexToRgb(hex) {
  const clean = String(hex || "#a4f4ed").replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return [0.64, 0.96, 0.93];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// 轻量 4x4 矩阵数学工具
function mat4Perspective(fovy, aspect, near, far) {
  const f = 1.0 / Math.tan(fovy / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function mat4LookAt(eye, center, up) {
  let zx = eye[0] - center[0];
  let zy = eye[1] - center[1];
  let zz = eye[2] - center[2];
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

function mat4Mul(a, b) {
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

function projectPoint(vp, x, y, z, width, height) {
  const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12];
  const cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13];
  const cz = vp[2] * x + vp[6] * y + vp[10] * z + vp[14];
  const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
  if (cw <= 0.05) return null;
  const nx = cx / cw;
  const ny = cy / cw;
  const nz = cz / cw;
  return {
    x: (nx * 0.5 + 0.5) * width,
    y: (1 - (ny * 0.5 + 0.5)) * height,
    z: nz,
    scale: 1 / cw,
  };
}

// ==================== WebGL2 着色器源码 ====================

const SCALE_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec3 iCenter;
layout(location = 3) in vec3 iRight;
layout(location = 4) in vec3 iUp;
layout(location = 5) in vec3 iFwd;
layout(location = 6) in vec4 iMeta; // x=size, y=tAlongSpine, z=ridgeFactor, w=phase

uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform float uTime;
uniform float uEnergy;
uniform float uPulseHead;
uniform float uPulseAmp;

out vec3 vNormal;
out vec3 vWorldPos;
out float vSpineT;
out float vRidge;
out float vPulse;

void main() {
  float sz = iMeta.x;
  float spineT = iMeta.y;
  float ridge = iMeta.z;
  float phase = iMeta.w;

  // 轻微鳞片呼吸微颤（能量越高波动越活跃）
  float flutter = sin(uTime * (2.6 + uEnergy * 3.5) - spineT * 24.0 + phase) * 0.045 * (0.4 + uEnergy);
  vec3 local = aPos * sz;
  local.y += flutter * sz;

  vec3 world = iCenter + iRight * local.x + iUp * local.y + iFwd * local.z;
  vec3 worldNorm = normalize(iRight * aNorm.x + iUp * aNorm.y + iFwd * aNorm.z);

  // Token 增量沿脊柱传播的荧光波
  float dWave = abs(spineT - uPulseHead);
  float pulse = exp(-dWave * dWave * 95.0) * uPulseAmp;

  vNormal = worldNorm;
  vWorldPos = world;
  vSpineT = spineT;
  vRidge = ridge;
  vPulse = pulse;

  gl_Position = uViewProj * vec4(world, 1.0);
}
`;

const SCALE_FRAG = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vWorldPos;
in float vSpineT;
in float vRidge;
in float vPulse;

uniform vec3 uCamPos;
uniform float uTime;
uniform float uEnergy;
uniform vec3 uTint;

out vec4 fragColor;

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L1 = normalize(vec3(0.45, 0.85, 0.55));
  vec3 L2 = normalize(vec3(-0.7, -0.25, -0.5));

  float diff1 = max(dot(N, L1), 0.0);
  float diff2 = max(dot(N, L2), 0.0) * 0.45;
  vec3 H = normalize(L1 + V);
  float spec = pow(max(dot(N, H), 0.0), 42.0);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.6);

  // 玄青玉底 + 低饱和鎏金脊背
  vec3 abyssJade = vec3(0.06, 0.24, 0.30);
  vec3 paleJade  = mix(vec3(0.56, 0.94, 0.91), uTint, 0.28);
  vec3 giltGold  = vec3(0.93, 0.78, 0.54);

  vec3 base = mix(abyssJade, paleJade, 0.35 + diff1 * 0.65);
  base = mix(base, giltGold, smoothstep(0.62, 1.0, vRidge) * 0.78);

  // 头部与龙颈高亮，尾部渐入星雾（严格遵守 GLSL ES 3.00 edge0 < edge1 规范）
  float headBoost = (1.0 - smoothstep(0.0, 0.28, vSpineT)) * 0.35;
  float tailFade = 1.0 - smoothstep(0.88, 1.0, vSpineT);

  // 脊柱持续流动微光 + Token 脉冲波
  float flow = 0.5 + 0.5 * sin(vSpineT * 28.0 - uTime * (2.5 + uEnergy * 4.5));
  vec3 emissive = paleJade * (fresnel * (0.55 + uEnergy * 0.75) + headBoost + flow * 0.14 * uEnergy);
  emissive += giltGold * (spec * 0.9 + vRidge * flow * 0.26 * (0.4 + uEnergy));
  emissive += vec3(0.75, 1.0, 0.98) * vPulse * 1.45;

  vec3 col = base * (0.42 + diff1 * 0.72 + diff2) + emissive;
  // 简易 ACES 色调映射与深空雾化
  float dist = length(uCamPos - vWorldPos);
  float fog = exp(-dist * 0.018);
  vec3 fogCol = vec3(0.016, 0.045, 0.075);
  col = mix(fogCol, col, clamp(fog, 0.0, 1.0));
  col = col / (col + vec3(0.85));

  fragColor = vec4(col, 0.94 * tailFade + 0.06);
}
`;

const POINT_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColor;
layout(location = 2) in float aSize;

uniform mat4 uViewProj;
uniform float uPixelRatio;

out vec4 vColor;

void main() {
  vec4 clip = uViewProj * vec4(aPos, 1.0);
  gl_Position = clip;
  float invW = max(0.05, clip.w);
  gl_PointSize = clamp((aSize * uPixelRatio * 240.0) / invW, 1.2, 72.0);
  vColor = aColor;
}
`;

const POINT_FRAG = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 fragColor;

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  float core = exp(-r2 * 5.2);
  float halo = exp(-r2 * 1.9) * 0.45;
  float alpha = (core + halo) * vColor.a;
  fragColor = vec4(vColor.rgb * (1.0 + core * 0.9), alpha);
}
`;

const LINE_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColor;

uniform mat4 uViewProj;
out vec4 vColor;

void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
  vColor = aColor;
}
`;

const LINE_FRAG = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 fragColor;

void main() {
  fragColor = vColor;
}
`;

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(`Shader compile error: ${info}`);
  }
  return s;
}

function createProgram(gl, vsSrc, fsSrc) {
  const p = gl.createProgram();
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(`Program link error: ${gl.getProgramInfoLog(p)}`);
  }
  return p;
}

// 构造单枚立体菱形曲面龙鳞几何（4 个三角形构成棱面）
function buildScaleGeometry() {
  const verts = new Float32Array([
    // x, y, z,  nx, ny, nz
    0.0, 0.14, 0.65,   0.0, 0.55, 0.83,   // 0 鳞尖
    -0.38, 0.04, 0.05, -0.75, 0.55, 0.36, // 1 左翼
    0.0, 0.22, -0.05,  0.0, 0.98, 0.12,   // 2 鳞脊高点
    0.38, 0.04, 0.05,  0.75, 0.55, 0.36,  // 3 右翼
    0.0, -0.05, -0.55, 0.0, 0.45, -0.89,  // 4 鳞根
  ]);
  const indices = new Uint16Array([
    0, 1, 2,
    0, 2, 3,
    1, 4, 2,
    2, 4, 3,
  ]);
  return { verts, indices };
}

export class DragonNexusScene {
  constructor(glCanvas, overlayCanvas, { onSelectNode } = {}) {
    this.glCanvas = glCanvas;
    this.overlayCanvas = overlayCanvas;
    this.ctx2d = overlayCanvas.getContext("2d");
    this.onSelectNode = onSelectNode;

    this.quality = "standard";
    this.gl = glCanvas.getContext("webgl2", {
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.useWebGL = Boolean(this.gl);

    // 相机轨道参数
    this.camYaw = 0.25;
    this.camPitch = 0.22;
    this.camDist = 20.5;
    this.targetYaw = 0.25;
    this.targetPitch = 0.22;
    this.targetDist = 20.5;
    this.camCenter = [0, 0.2, 0];
    this.targetCenter = [0, 0.2, 0];

    // 真实状态驱动参数
    this.energy = 0.16;
    this.targetEnergy = 0.16;
    this.awakeningMode = false;
    this.tintColor = [0.64, 0.96, 0.93];
    this.pulseHead = -0.3;
    this.pulseAmp = 0.0;

    // 节点、边与投影缓存
    this.nodes = [];
    this.edges = [];
    this.nodePositions = new Map();
    this.projectedNodes = [];
    this.selectedNodeId = null;
    this.hoveredNodeId = null;
    this.ripples = [];

    // 龙脊骨骼数组
    this.spineCount = 104;
    this.spine = Array.from({ length: this.spineCount }, () => [0, 0, 0]);
    this.dragonHeadTarget = [0, 0, 0];
    this.headPos = [0, 0, 0];

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    this._running = false;
    this._raf = 0;
    this._lastTime = performance.now();
    this._elapsed = 0;

    if (this.useWebGL) {
      try {
        this._initWebGL();
      } catch (err) {
        console.warn("[DIMO NEXUS] WebGL2 初始化失败，已自动切换至 Canvas 2D 安全降级模式：", err);
        this.useWebGL = false;
        this.gl = null;
        // 同一个已获取过 webgl2 上下文的 canvas 不能再获取 2d 上下文，因此就地替换新 canvas
        const replacement = this.glCanvas.cloneNode(false);
        this.glCanvas.parentNode?.replaceChild(replacement, this.glCanvas);
        this.glCanvas = replacement;
      }
    }
    this._initInteractions();
    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  setQuality(q) {
    if (!QUALITY_PRESETS[q]) return;
    this.quality = q;
    this.dpr = Math.min(window.devicePixelRatio || 1, QUALITY_PRESETS[q].dprCap);
    if (this.useWebGL) {
      this._rebuildDynamicBuffers();
    }
    this.resize();
  }

  setAwakening(flag) {
    this.awakeningMode = Boolean(flag);
    if (flag) {
      this.triggerTokenPulse(1.4);
    }
  }

  triggerTokenPulse(intensity = 1.0) {
    this.pulseHead = 0.0;
    this.pulseAmp = Math.min(1.6, Math.max(this.pulseAmp, intensity));
  }

  addRipple(nodeId, color = "#a4f4ed") {
    this.ripples.push({ nodeId, color, age: 0, maxAge: 1.5 });
  }

  resetCamera() {
    this.targetYaw = 0.25;
    this.targetPitch = 0.22;
    this.targetDist = 20.5;
    this.targetCenter = [0, 0.2, 0];
    this.selectedNodeId = null;
  }

  focusNode(nodeId) {
    this.selectedNodeId = nodeId || null;
    if (!nodeId) {
      this.targetCenter = [0, 0.2, 0];
      this.targetDist = 20.5;
      return;
    }
    const pos = this.nodePositions.get(nodeId);
    if (pos) {
      this.targetCenter = [pos[0] * 0.55, pos[1] * 0.55, pos[2] * 0.55];
      this.targetDist = 14.5;
    }
  }

  focusActive() {
    const active = this.nodes.find((n) =>
      ["waiting_permission", "working", "collaborating"].includes(n.live_state)
    );
    if (active) {
      this.focusNode(active.id);
    } else {
      this.resetCamera();
    }
  }

  updateData(state) {
    this.nodes = state.nodes || [];
    this.edges = state.edges || [];
    this.targetEnergy = Number(state.summary?.dragon_energy ?? 0.16);

    // 根据主活跃节点切换微调神龙光色
    const lead = this.nodes.find((n) =>
      ["working", "collaborating", "waiting_permission"].includes(n.live_state)
    );
    this.tintColor = lead ? hexToRgb(lead.color) : [0.64, 0.96, 0.93];

    // 稳定布局三维星核坐标（父会话居中内环，子会话绕父分布，历史会话在外围星域）
    const activeNodes = [];
    const idleNodes = [];
    for (const n of this.nodes) {
      if (["working", "collaborating", "waiting_permission", "blocked"].includes(n.live_state)) {
        activeNodes.push(n);
      } else {
        idleNodes.push(n);
      }
    }

    const nextPos = new Map();
    const placeCircle = (arr, radius, yAmp, phaseOffset) => {
      const count = arr.length;
      arr.forEach((n, idx) => {
        const angle = (idx / Math.max(1, count)) * Math.PI * 2 + phaseOffset;
        const r = count === 1 ? 0.0 : radius;
        const x = Math.cos(angle) * r;
        const z = Math.sin(angle) * r;
        const y = Math.sin(angle * 2.0 + idx) * yAmp;
        nextPos.set(n.id, [x, y, z]);
      });
    };

    placeCircle(activeNodes, activeNodes.length <= 2 ? 3.8 : 4.8, 1.35, 0.35);
    placeCircle(idleNodes.slice(0, 14), 7.8, 2.2, 1.1);

    // 若子节点有明确父节点，拉近到父节点周围形成清晰的星座簇
    for (const n of this.nodes) {
      if (n.parent_id && nextPos.has(n.parent_id) && nextPos.has(n.id)) {
        const p = nextPos.get(n.parent_id);
        const c = nextPos.get(n.id);
        nextPos.set(n.id, [
          p[0] * 0.45 + c[0] * 0.55,
          p[1] * 0.45 + c[1] * 0.55 + 0.5,
          p[2] * 0.45 + c[2] * 0.55,
        ]);
      }
    }

    // 平滑保留旧位置，防止节点刷新跳变
    for (const [id, target] of nextPos.entries()) {
      const prev = this.nodePositions.get(id);
      if (prev) {
        this.nodePositions.set(id, [
          prev[0] + (target[0] - prev[0]) * 0.25,
          prev[1] + (target[1] - prev[1]) * 0.25,
          prev[2] + (target[2] - prev[2]) * 0.25,
        ]);
      } else {
        this.nodePositions.set(id, target);
      }
    }
    for (const oldId of Array.from(this.nodePositions.keys())) {
      if (!nextPos.has(oldId)) this.nodePositions.delete(oldId);
    }

    // 消费实时脉冲事件
    for (const p of state.pulses || []) {
      if (p.type === "token_surge") {
        const amp = Math.min(1.5, 0.45 + Math.log1p(p.delta || 100) / 10);
        this.triggerTokenPulse(amp);
      }
      if (p.node_id) {
        this.addRipple(p.node_id, p.color || "#a4f4ed");
      }
    }
  }

  _initWebGL() {
    const gl = this.gl;
    this.scaleProg = createProgram(gl, SCALE_VERT, SCALE_FRAG);
    this.pointProg = createProgram(gl, POINT_VERT, POINT_FRAG);
    this.lineProg = createProgram(gl, LINE_VERT, LINE_FRAG);

    // 鳞片 VAO
    const geo = buildScaleGeometry();
    this.scaleIndexCount = geo.indices.length;
    this.scaleVao = gl.createVertexArray();
    gl.bindVertexArray(this.scaleVao);

    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, geo.verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);

    const ebo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.indices, gl.STATIC_DRAW);

    this.scaleInstBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.scaleInstBuf);
    // 每枚实例 16 个 float：center(3), right(3), up(3), fwd(3), meta(4)
    const stride = 16 * 4;
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(2 + i);
      gl.vertexAttribPointer(2 + i, 3, gl.FLOAT, false, stride, i * 12);
      gl.vertexAttribDivisor(2 + i, 1);
    }
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 4, gl.FLOAT, false, stride, 48);
    gl.vertexAttribDivisor(6, 1);

    gl.bindVertexArray(null);

    // 通用动态点云 VAO（星尘 + 星核 + 光子 + 龙眼）
    this.pointVao = gl.createVertexArray();
    gl.bindVertexArray(this.pointVao);
    this.pointBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pointBuf);
    // pos(3) + rgba(4) + size(1) = 8 floats
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 32, 28);
    gl.bindVertexArray(null);

    // 通用线条 VAO（龙角、龙须、龙鬃、能量龙脉弧线、轨道环）
    this.lineVao = gl.createVertexArray();
    gl.bindVertexArray(this.lineVao);
    this.lineBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    // pos(3) + rgba(4) = 7 floats
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    gl.bindVertexArray(null);

    this._rebuildDynamicBuffers();
  }

  _rebuildDynamicBuffers() {
    const preset = QUALITY_PRESETS[this.quality] || QUALITY_PRESETS.standard;
    this.maxScales = preset.rings * preset.scalesPerRing;
    this.scaleInstData = new Float32Array(this.maxScales * 16);

    // 生成深空星尘与星云涡旋基底
    this.dustCount = preset.dustCount;
    this.dustSeeds = new Float32Array(this.dustCount * 5);
    for (let i = 0; i < this.dustCount; i++) {
      const r = 4.5 + Math.pow(Math.random(), 0.72) * 28.0;
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.5) * Math.PI * 0.9;
      const speed = (0.04 + Math.random() * 0.14) * (Math.random() > 0.5 ? 1 : -1);
      const size = 0.08 + Math.pow(Math.random(), 3.2) * 0.45;
      const off = i * 5;
      this.dustSeeds[off] = r;
      this.dustSeeds[off + 1] = theta;
      this.dustSeeds[off + 2] = phi;
      this.dustSeeds[off + 3] = speed;
      this.dustSeeds[off + 4] = size;
    }

    this.pointCapacity = this.dustCount + 1600;
    this.pointData = new Float32Array(this.pointCapacity * 8);
    this.lineData = new Float32Array(26000 * 7);
  }

  _initInteractions() {
    let dragging = false;
    let moved = false;
    let lastX = 0;
    let lastY = 0;

    this.overlayCanvas.addEventListener("pointerdown", (e) => {
      dragging = true;
      moved = false;
      lastX = e.clientX;
      lastY = e.clientY;
    });

    window.addEventListener("pointermove", (e) => {
      if (dragging) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        if (Math.hypot(dx, dy) > 3) moved = true;
        lastX = e.clientX;
        lastY = e.clientY;
        this.targetYaw -= dx * 0.0055;
        this.targetPitch = Math.max(-0.95, Math.min(1.15, this.targetPitch + dy * 0.0045));
      } else {
        this._updateHover(e.clientX, e.clientY);
      }
    });

    window.addEventListener("pointerup", (e) => {
      if (dragging && !moved) {
        const hit = this._pickNode(e.clientX, e.clientY);
        if (hit) {
          this.focusNode(hit.node.id);
          this.onSelectNode?.(hit.node);
        }
      }
      dragging = false;
    });

    this.overlayCanvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.targetDist = Math.max(9.5, Math.min(34.0, this.targetDist + e.deltaY * 0.012));
      },
      { passive: false }
    );
  }

  _pickNode(clientX, clientY) {
    let best = null;
    let bestDist = 36;
    for (const item of this.projectedNodes) {
      const d = Math.hypot(item.x - clientX, item.y - clientY);
      if (d < bestDist) {
        bestDist = d;
        best = item;
      }
    }
    return best;
  }

  _updateHover(clientX, clientY) {
    const hit = this._pickNode(clientX, clientY);
    this.hoveredNodeId = hit ? hit.node.id : null;
    this.overlayCanvas.style.cursor = hit ? "pointer" : "grab";
  }

  resize() {
    const preset = QUALITY_PRESETS[this.quality] || QUALITY_PRESETS.standard;
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, preset.dprCap);

    this.glCanvas.width = Math.floor(this.width * this.dpr);
    this.glCanvas.height = Math.floor(this.height * this.dpr);
    this.overlayCanvas.width = Math.floor(this.width * this.dpr);
    this.overlayCanvas.height = Math.floor(this.height * this.dpr);
    if (this.gl) {
      this.gl.viewport(0, 0, this.glCanvas.width, this.glCanvas.height);
    }
  }

  start() {
    if (this._running) return;
    this._running = true;
    this._lastTime = performance.now();
    const tick = (now) => {
      if (!this._running) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - this._lastTime) / 1000));
      this._lastTime = now;
      if (!document.hidden) {
        this._step(dt);
        this._render();
      }
      this._raf = requestAnimationFrame(tick);
    };
    this._raf = requestAnimationFrame(tick);
  }

  stop() {
    this._running = false;
    cancelAnimationFrame(this._raf);
  }

  _step(dt) {
    this._elapsed += dt;

    // 能量与视角平滑缓动
    const goalE = this.awakeningMode ? 0.96 : this.targetEnergy;
    this.energy += (goalE - this.energy) * (1 - Math.exp(-dt * 2.4));

    // 自动缓慢巡航微转
    if (!this.selectedNodeId) {
      this.targetYaw += dt * (this.awakeningMode ? 0.14 : 0.045);
    }
    this.camYaw += (this.targetYaw - this.camYaw) * (1 - Math.exp(-dt * 5.0));
    this.camPitch += (this.targetPitch - this.camPitch) * (1 - Math.exp(-dt * 5.0));
    this.camDist += (this.targetDist - this.camDist) * (1 - Math.exp(-dt * 5.0));
    for (let i = 0; i < 3; i++) {
      this.camCenter[i] += (this.targetCenter[i] - this.camCenter[i]) * (1 - Math.exp(-dt * 4.0));
    }

    // Token 荧光波沿龙脊推进
    if (this.pulseAmp > 0.01) {
      this.pulseHead += dt * (0.72 + this.energy * 0.5);
      if (this.pulseHead > 1.25) {
        this.pulseAmp *= 0.25;
      } else {
        this.pulseAmp *= Math.exp(-dt * 0.65);
      }
    } else if (this.awakeningMode) {
      this.pulseHead = (this._elapsed * 0.55) % 1.2;
      this.pulseAmp = 1.15;
    }

    // 更新波纹
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      this.ripples[i].age += dt;
      if (this.ripples[i].age >= this.ripples[i].maxAge) {
        this.ripples.splice(i, 1);
      }
    }

    // 计算三维东方神龙游弋脊柱曲线（能量越高，盘旋越开阔凌厉）
    const t = this._elapsed * (0.58 + this.energy * 0.68);
    const rx = 5.4 + this.energy * 2.4;
    const ry = 2.0 + this.energy * 1.45;
    const rz = 4.6 + this.energy * 2.1;

    // 若存在活跃星核，让神龙整体轻柔偏向该星核区域守护
    let attract = [0, 0.3, 0];
    const lead = this.nodes.find((n) =>
      ["waiting_permission", "working", "collaborating"].includes(n.live_state)
    );
    if (lead && this.nodePositions.has(lead.id)) {
      const p = this.nodePositions.get(lead.id);
      attract = [p[0] * 0.22, p[1] * 0.22 + 0.35, p[2] * 0.22];
    }

    for (let i = 0; i < this.spineCount; i++) {
      const u = i / (this.spineCount - 1);
      const phase = t - u * 4.9;
      const x = Math.sin(phase) * rx + Math.sin(phase * 2.15) * (1.2 + this.energy * 0.8) + attract[0];
      const y =
        Math.sin(phase * 1.5 + 0.6) * ry +
        Math.cos(phase * 2.8) * 0.45 +
        attract[1] +
        (this.awakeningMode ? Math.sin(u * Math.PI) * 1.3 : 0);
      const z = Math.cos(phase * 0.92) * rz + Math.cos(phase * 1.9) * 1.1 + attract[2];
      this.spine[i][0] = x;
      this.spine[i][1] = y;
      this.spine[i][2] = z;
    }
    this.headPos = this.spine[0];
  }

  _buildCameraMatrices() {
    const aspect = this.width / Math.max(1, this.height);
    const proj = mat4Perspective((46 * Math.PI) / 180, aspect, 0.2, 120.0);
    const eye = [
      this.camCenter[0] + Math.cos(this.camPitch) * Math.sin(this.camYaw) * this.camDist,
      this.camCenter[1] + Math.sin(this.camPitch) * this.camDist,
      this.camCenter[2] + Math.cos(this.camPitch) * Math.cos(this.camYaw) * this.camDist,
    ];
    const view = mat4LookAt(eye, this.camCenter, [0, 1, 0]);
    const vp = mat4Mul(proj, view);
    return { eye, vp };
  }

  _spineFrame(idx) {
    const i0 = Math.max(0, Math.min(this.spineCount - 1, idx));
    const iPrev = Math.max(0, i0 - 1);
    const iNext = Math.min(this.spineCount - 1, i0 + 1);
    const p = this.spine[i0];
    // 切线指向头部方向
    let fx = this.spine[iPrev][0] - this.spine[iNext][0];
    let fy = this.spine[iPrev][1] - this.spine[iNext][1];
    let fz = this.spine[iPrev][2] - this.spine[iNext][2];
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;

    // 构造稳定法向与副法向
    let rx = fz;
    let ry = 0;
    let rz = -fx;
    let rl = Math.hypot(rx, ry, rz);
    if (rl < 0.001) {
      rx = 1; ry = 0; rz = 0; rl = 1;
    }
    rx /= rl; ry /= rl; rz /= rl;

    const ux = fy * rz - fz * ry;
    const uy = fz * rx - fx * rz;
    const uz = fx * ry - fy * rx;
    return { p, fwd: [fx, fy, fz], right: [rx, ry, rz], up: [ux, uy, uz] };
  }

  _render() {
    const { eye, vp } = this._buildCameraMatrices();

    if (this.useWebGL) {
      this._renderWebGL(eye, vp);
    } else {
      this._renderFallback2D(vp);
    }
    this._renderOverlay2D(vp);
  }

  _renderWebGL(eye, vp) {
    const gl = this.gl;
    gl.clearColor(0.012, 0.028, 0.052, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);

    // 1) 填充 Instanced 立体龙鳞缓冲（环绕脊柱分布，头粗尾细，带脊背鎏金标识）
    const preset = QUALITY_PRESETS[this.quality] || QUALITY_PRESETS.standard;
    let instIdx = 0;
    for (let r = 0; r < preset.rings; r++) {
      const u = r / (preset.rings - 1);
      const sf = u * (this.spineCount - 1);
      const s0 = Math.floor(sf);
      const s1 = Math.min(this.spineCount - 1, s0 + 1);
      const frac = sf - s0;
      const f0 = this._spineFrame(s0);
      const f1 = this._spineFrame(s1);

      const cx = f0.p[0] + (f1.p[0] - f0.p[0]) * frac;
      const cy = f0.p[1] + (f1.p[1] - f0.p[1]) * frac;
      const cz = f0.p[2] + (f1.p[2] - f0.p[2]) * frac;

      // 龙身剖面半径：龙首饱满，龙颈修长，中躯雄健，龙尾优雅收尖
      let radius;
      if (u < 0.055) {
        radius = 0.24 + Math.sin((u / 0.055) * Math.PI * 0.85) * 0.42;
      } else {
        radius = (0.52 * Math.pow(1 - u, 0.62) + 0.06) * (0.92 + 0.14 * Math.sin(u * 18.0));
      }

      const scaleSize = Math.max(0.075, radius * 0.46);
      const twist = r * 0.21;

      for (let k = 0; k < preset.scalesPerRing; k++) {
        const ang = (k / preset.scalesPerRing) * Math.PI * 2 + twist;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);

        // 表面外法线（沿龙体圆周辐射）
        const nx = f0.right[0] * ca + f0.up[0] * sa;
        const ny = f0.right[1] * ca + f0.up[1] * sa;
        const nz = f0.right[2] * ca + f0.up[2] * sa;

        // 沿周向切线
        const tx = -f0.right[0] * sa + f0.up[0] * ca;
        const ty = -f0.right[1] * sa + f0.up[1] * ca;
        const tz = -f0.right[2] * sa + f0.up[2] * ca;

        // 鳞片朝向略微外翘，形成层叠铠甲质感
        const tilt = 0.24;
        const fwdX = -f0.fwd[0] + nx * tilt;
        const fwdY = -f0.fwd[1] + ny * tilt;
        const fwdZ = -f0.fwd[2] + nz * tilt;

        const base = instIdx * 16;
        this.scaleInstData[base] = cx + nx * radius;
        this.scaleInstData[base + 1] = cy + ny * radius;
        this.scaleInstData[base + 2] = cz + nz * radius;

        this.scaleInstData[base + 3] = tx;
        this.scaleInstData[base + 4] = ty;
        this.scaleInstData[base + 5] = tz;

        this.scaleInstData[base + 6] = nx;
        this.scaleInstData[base + 7] = ny;
        this.scaleInstData[base + 8] = nz;

        this.scaleInstData[base + 9] = fwdX;
        this.scaleInstData[base + 10] = fwdY;
        this.scaleInstData[base + 11] = fwdZ;

        // 背脊方向（sa > 0.7）呈鎏金龙脊
        const ridgeFactor = Math.max(0, sa);
        this.scaleInstData[base + 12] = scaleSize;
        this.scaleInstData[base + 13] = u;
        this.scaleInstData[base + 14] = ridgeFactor;
        this.scaleInstData[base + 15] = ang;
        instIdx++;
      }
    }

    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.scaleProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.scaleProg, "uViewProj"), false, vp);
    gl.uniform3fv(gl.getUniformLocation(this.scaleProg, "uCamPos"), eye);
    gl.uniform1f(gl.getUniformLocation(this.scaleProg, "uTime"), this._elapsed);
    gl.uniform1f(gl.getUniformLocation(this.scaleProg, "uEnergy"), this.energy);
    gl.uniform1f(gl.getUniformLocation(this.scaleProg, "uPulseHead"), this.pulseHead);
    gl.uniform1f(gl.getUniformLocation(this.scaleProg, "uPulseAmp"), this.pulseAmp);
    gl.uniform3fv(gl.getUniformLocation(this.scaleProg, "uTint"), this.tintColor);

    gl.bindVertexArray(this.scaleVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.scaleInstBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.scaleInstData.subarray(0, instIdx * 16), gl.DYNAMIC_DRAW);
    gl.drawElementsInstanced(gl.TRIANGLES, this.scaleIndexCount, gl.UNSIGNED_SHORT, 0, instIdx);
    gl.bindVertexArray(null);

    // 2) 渲染加法发光线条：龙角、物理龙须、脊背金鬃、三维贝塞尔协作龙脉与星核轨道环
    let lineVerts = 0;
    const pushSeg = (ax, ay, az, bx, by, bz, r, g, b, a) => {
      if (lineVerts + 2 >= 25800) return;
      let o = lineVerts * 7;
      this.lineData[o] = ax; this.lineData[o + 1] = ay; this.lineData[o + 2] = az;
      this.lineData[o + 3] = r; this.lineData[o + 4] = g; this.lineData[o + 5] = b; this.lineData[o + 6] = a;
      o += 7;
      this.lineData[o] = bx; this.lineData[o + 1] = by; this.lineData[o + 2] = bz;
      this.lineData[o + 3] = r; this.lineData[o + 4] = g; this.lineData[o + 5] = b; this.lineData[o + 6] = a;
      lineVerts += 2;
    };

    // 龙角冠 + 双条弹性飘逸龙须
    const hf = this._spineFrame(1);
    for (const side of [-1, 1]) {
      // 鎏金分叉龙角
      const hornPts = [];
      for (let step = 0; step <= 10; step++) {
        const s = step / 10;
        const px = hf.p[0] + hf.right[0] * side * (0.24 + s * 0.72) + hf.up[0] * (0.35 + s * 1.15) - hf.fwd[0] * (s * 1.35);
        const py = hf.p[1] + hf.right[1] * side * (0.24 + s * 0.72) + hf.up[1] * (0.35 + s * 1.15) - hf.fwd[1] * (s * 1.35);
        const pz = hf.p[2] + hf.right[2] * side * (0.24 + s * 0.72) + hf.up[2] * (0.35 + s * 1.15) - hf.fwd[2] * (s * 1.35);
        hornPts.push([px, py, pz]);
      }
      for (let j = 0; j < hornPts.length - 1; j++) {
        const a = 0.85 * (1 - j / hornPts.length * 0.4);
        pushSeg(...hornPts[j], ...hornPts[j + 1], 0.94, 0.8, 0.55, a);
      }
      // 角杈分支
      const mid = hornPts[5];
      pushSeg(
        mid[0], mid[1], mid[2],
        mid[0] + hf.right[0] * side * 0.32 + hf.up[0] * 0.45,
        mid[1] + hf.right[1] * side * 0.32 + hf.up[1] * 0.45,
        mid[2] + hf.right[2] * side * 0.32 + hf.up[2] * 0.45,
        0.96, 0.84, 0.6, 0.75
      );

      // 飘逸动态龙须（随速度与时间起伏）
      const whiskPts = [];
      for (let step = 0; step <= 18; step++) {
        const s = step / 18;
        const wave = Math.sin(this._elapsed * 4.5 - s * 5.2 + side) * 0.34 * s;
        const sway = Math.cos(this._elapsed * 3.1 - s * 4.0) * 0.25 * s;
        const px = hf.p[0] + hf.fwd[0] * (0.55 - s * 2.8) + hf.right[0] * (side * (0.26 + s * 1.5) + sway) + hf.up[0] * (-0.08 + wave);
        const py = hf.p[1] + hf.fwd[1] * (0.55 - s * 2.8) + hf.right[1] * (side * (0.26 + s * 1.5) + sway) + hf.up[1] * (-0.08 + wave);
        const pz = hf.p[2] + hf.fwd[2] * (0.55 - s * 2.8) + hf.right[2] * (side * (0.26 + s * 1.5) + sway) + hf.up[2] * (-0.08 + wave);
        whiskPts.push([px, py, pz]);
      }
      for (let j = 0; j < whiskPts.length - 1; j++) {
        const fade = 1 - j / whiskPts.length;
        pushSeg(...whiskPts[j], ...whiskPts[j + 1], 0.68, 0.98, 0.95, 0.72 * fade);
      }
    }

    // 脊背金鬃流光刺
    for (let i = 2; i < this.spineCount - 8; i += 2) {
      const f = this._spineFrame(i);
      const u = i / this.spineCount;
      const finLen = (0.48 * Math.pow(1 - u, 0.55) + 0.1) * (0.75 + 0.45 * this.energy);
      const bend = Math.sin(this._elapsed * 4.2 - u * 16.0) * 0.12;
      pushSeg(
        f.p[0] + f.up[0] * 0.32,
        f.p[1] + f.up[1] * 0.32,
        f.p[2] + f.up[2] * 0.32,
        f.p[0] + f.up[0] * (0.32 + finLen) - f.fwd[0] * finLen * 0.75 + f.right[0] * bend,
        f.p[1] + f.up[1] * (0.32 + finLen) - f.fwd[1] * finLen * 0.75 + f.right[1] * bend,
        f.p[2] + f.up[2] * (0.32 + finLen) - f.fwd[2] * finLen * 0.75 + f.right[2] * bend,
        0.94, 0.78, 0.54, 0.65 * (1 - u * 0.6)
      );
    }

    // 协作星核三维轨道环 + 能量龙脉贝塞尔弧线
    const photonPoints = [];
    for (const n of this.nodes) {
      const pos = this.nodePositions.get(n.id);
      if (!pos) continue;
      const rgb = hexToRgb(n.color);
      const active = ["working", "collaborating", "waiting_permission"].includes(n.live_state);
      const ringR = active ? 0.85 : 0.48;
      const segs = 28;
      const spinA = this._elapsed * (active ? 1.4 : 0.35);
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2 + spinA;
        const a1 = ((s + 1) / segs) * Math.PI * 2 + spinA;
        const x0 = pos[0] + Math.cos(a0) * ringR;
        const y0 = pos[1] + Math.sin(a0) * ringR * 0.45;
        const z0 = pos[2] + Math.sin(a0) * ringR;
        const x1 = pos[0] + Math.cos(a1) * ringR;
        const y1 = pos[1] + Math.sin(a1) * ringR * 0.45;
        const z1 = pos[2] + Math.sin(a1) * ringR;
        pushSeg(x0, y0, z0, x1, y1, z1, rgb[0], rgb[1], rgb[2], active ? 0.68 : 0.22);
      }

      // 等待审批时升起醒目琥珀警示外环
      if (n.live_state === "waiting_permission") {
        const warnR = 1.25 + Math.sin(this._elapsed * 6.0) * 0.14;
        for (let s = 0; s < 28; s++) {
          const a0 = (s / 28) * Math.PI * 2 - this._elapsed * 2.2;
          const a1 = ((s + 1) / 28) * Math.PI * 2 - this._elapsed * 2.2;
          pushSeg(
            pos[0] + Math.cos(a0) * warnR, pos[1] + Math.sin(a0) * warnR * 0.7, pos[2] + Math.sin(a0) * warnR,
            pos[0] + Math.cos(a1) * warnR, pos[1] + Math.sin(a1) * warnR * 0.7, pos[2] + Math.sin(a1) * warnR,
            1.0, 0.76, 0.36, 0.92
          );
        }
      }
    }

    for (const e of this.edges) {
      const a = this.nodePositions.get(e.source);
      const b = this.nodePositions.get(e.target);
      if (!a || !b) continue;
      // 贝塞尔高拱控制点
      const mx = (a[0] + b[0]) * 0.5;
      const my = (a[1] + b[1]) * 0.5 + 2.0;
      const mz = (a[2] + b[2]) * 0.5;
      const steps = 26;
      const alpha = e.active ? 0.82 : 0.2;
      const col = e.both_active ? [0.94, 0.8, 0.55] : [0.56, 0.95, 0.92];
      let prev = a;
      for (let i = 1; i <= steps; i++) {
        const u = i / steps;
        const inv = 1 - u;
        const px = inv * inv * a[0] + 2 * inv * u * mx + u * u * b[0];
        const py = inv * inv * a[1] + 2 * inv * u * my + u * u * b[1];
        const pz = inv * inv * a[2] + 2 * inv * u * mz + u * u * b[2];
        pushSeg(prev[0], prev[1], prev[2], px, py, pz, col[0], col[1], col[2], alpha);
        prev = [px, py, pz];
      }
      // 沿活跃龙脉持续发射流动光子脉冲
      if (e.active) {
        for (let p = 0; p < 5; p++) {
          const u = (this._elapsed * 0.65 + p * 0.2) % 1.0;
          const inv = 1 - u;
          const px = inv * inv * a[0] + 2 * inv * u * mx + u * u * b[0];
          const py = inv * inv * a[1] + 2 * inv * u * my + u * u * b[1];
          const pz = inv * inv * a[2] + 2 * inv * u * mz + u * u * b[2];
          photonPoints.push([px, py, pz, col[0], col[1], col[2], 0.95, 0.52]);
        }
      }
    }

    gl.depthMask(false);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);

    if (lineVerts > 0) {
      gl.useProgram(this.lineProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.lineProg, "uViewProj"), false, vp);
      gl.bindVertexArray(this.lineVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.lineData.subarray(0, lineVerts * 7), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.LINES, 0, lineVerts);
      gl.bindVertexArray(null);
    }

    // 3) 渲染深空星尘、发光龙眼、星核本体与龙脉光子
    let ptCount = 0;
    const pushPoint = (x, y, z, r, g, b, a, sz) => {
      if (ptCount >= this.pointCapacity) return;
      const o = ptCount * 8;
      this.pointData[o] = x; this.pointData[o + 1] = y; this.pointData[o + 2] = z;
      this.pointData[o + 3] = r; this.pointData[o + 4] = g; this.pointData[o + 5] = b; this.pointData[o + 6] = a;
      this.pointData[o + 7] = sz;
      ptCount++;
    };

    // GPU 深空星尘
    const dustSpin = this._elapsed * (0.28 + this.energy * 0.55);
    for (let i = 0; i < this.dustCount; i++) {
      const off = i * 5;
      const r = this.dustSeeds[off];
      const th = this.dustSeeds[off + 1] + this.dustSeeds[off + 3] * dustSpin;
      const ph = this.dustSeeds[off + 2];
      const sz = this.dustSeeds[off + 4];
      const cp = Math.cos(ph);
      const x = Math.cos(th) * cp * r;
      const y = Math.sin(ph) * r * 0.72;
      const z = Math.sin(th) * cp * r;
      const warm = (i % 7 === 0);
      const alpha = (0.14 + 0.28 * this.energy) * (i % 3 === 0 ? 1.0 : 0.55);
      pushPoint(
        x, y, z,
        warm ? 0.92 : 0.55,
        warm ? 0.78 : 0.92,
        warm ? 0.55 : 0.95,
        alpha,
        sz * (0.85 + this.energy * 0.45)
      );
    }

    // 双枚 HDR 龙眼（鎏金白炽辉光）
    for (const side of [-1, 1]) {
      const ex = hf.p[0] + hf.fwd[0] * 0.34 + hf.right[0] * side * 0.3 + hf.up[0] * 0.16;
      const ey = hf.p[1] + hf.fwd[1] * 0.34 + hf.right[1] * side * 0.3 + hf.up[1] * 0.16;
      const ez = hf.p[2] + hf.fwd[2] * 0.34 + hf.right[2] * side * 0.3 + hf.up[2] * 0.16;
      pushPoint(ex, ey, ez, 1.0, 0.92, 0.65, 1.0, 0.95 + this.energy * 0.45);
      pushPoint(ex, ey, ez, 0.75, 1.0, 0.98, 0.85, 0.45);
    }

    // 星核发光球
    for (const n of this.nodes) {
      const pos = this.nodePositions.get(n.id);
      if (!pos) continue;
      const rgb = hexToRgb(n.color);
      const active = ["working", "collaborating", "waiting_permission"].includes(n.live_state);
      const breath = 1.0 + Math.sin(this._elapsed * 4.2 + pos[0]) * 0.14;
      const sz = (active ? 1.55 : 0.78) * breath * (this.selectedNodeId === n.id ? 1.3 : 1.0);
      pushPoint(pos[0], pos[1], pos[2], rgb[0], rgb[1], rgb[2], active ? 0.95 : 0.52, sz);
      pushPoint(pos[0], pos[1], pos[2], 1.0, 1.0, 1.0, active ? 0.9 : 0.45, sz * 0.38);
    }

    for (const ph of photonPoints) {
      pushPoint(...ph);
    }

    gl.useProgram(this.pointProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.pointProg, "uViewProj"), false, vp);
    gl.uniform1f(gl.getUniformLocation(this.pointProg, "uPixelRatio"), this.dpr);
    gl.bindVertexArray(this.pointVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pointBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.pointData.subarray(0, ptCount * 8), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.POINTS, 0, ptCount);
    gl.bindVertexArray(null);

    gl.depthMask(true);
  }

  _renderFallback2D(vp) {
    // WebGL2 不可用时的优雅 Canvas 2D 神龙光带降级
    const ctx = this.glCanvas.getContext("2d");
    if (!ctx) return;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.fillStyle = "#03070d";
    ctx.fillRect(0, 0, this.width, this.height);

    ctx.beginPath();
    let started = false;
    for (let i = 0; i < this.spineCount; i++) {
      const p = projectPoint(vp, ...this.spine[i], this.width, this.height);
      if (!p) continue;
      if (!started) {
        ctx.moveTo(p.x, p.y);
        started = true;
      } else {
        ctx.lineTo(p.x, p.y);
      }
    }
    ctx.strokeStyle = "rgba(164, 244, 237, 0.78)";
    ctx.lineWidth = 6;
    ctx.shadowBlur = 24;
    ctx.shadowColor = "#a4f4ed";
    ctx.stroke();
    ctx.restore();
  }

  _renderOverlay2D(vp) {
    const ctx = this.ctx2d;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, this.width, this.height);

    this.projectedNodes = [];
    for (const n of this.nodes) {
      const pos = this.nodePositions.get(n.id);
      if (!pos) continue;
      const p = projectPoint(vp, pos[0], pos[1], pos[2], this.width, this.height);
      if (!p || p.z < -1 || p.z > 1) continue;
      this.projectedNodes.push({ ...p, node: n });
    }

    // 深度排序：远处先画，近处清晰叠加
    this.projectedNodes.sort((a, b) => b.z - a.z);

    // 绘制脉冲涟漪
    for (const rp of this.ripples) {
      const hit = this.projectedNodes.find((x) => x.node.id === rp.nodeId);
      if (!hit) continue;
      const prog = rp.age / rp.maxAge;
      const rad = 12 + prog * 68;
      ctx.beginPath();
      ctx.arc(hit.x, hit.y, rad, 0, Math.PI * 2);
      ctx.strokeStyle = rp.color;
      ctx.globalAlpha = (1 - prog) * 0.75;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // 为活跃节点、悬停节点、选中节点绘制极简星核标签与实时动作微字幕
    for (const item of this.projectedNodes) {
      const { x, y, node } = item;
      // 避开左右侧 HUD 面板正后方的标签遮挡视觉杂乱
      if (x < this.width * 0.21 || x > this.width * 0.75 || y < 68 || y > this.height - 200) {
        continue;
      }
      const isActive = ["working", "collaborating", "waiting_permission"].includes(node.live_state);
      const isHighlight = node.id === this.selectedNodeId || node.id === this.hoveredNodeId;
      if (!isActive && !isHighlight && this.projectedNodes.length > 6) {
        continue;
      }

      // 选中准星环
      if (isHighlight) {
        ctx.beginPath();
        ctx.arc(x, y, 22, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(232, 197, 141, 0.85)";
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 微型文字胶囊
      const title = `${node.agent_label} · ${node.model}`;
      const sub = node.action_text || "";
      ctx.font = '600 11.5px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
      const w1 = ctx.measureText(title).width;
      ctx.font = '10.5px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
      const w2 = ctx.measureText(sub).width;
      const boxW = Math.min(230, Math.max(w1, w2) + 20);
      const boxH = sub ? 36 : 22;
      const bx = x - boxW / 2;
      const by = y + 18;

      ctx.fillStyle = "rgba(4, 12, 21, 0.76)";
      ctx.strokeStyle = isHighlight ? "rgba(232, 197, 141, 0.85)" : "rgba(164, 244, 237, 0.32)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 7);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = node.color || "#a4f4ed";
      ctx.font = '600 11.5px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
      ctx.fillText(title.slice(0, 28), bx + 10, by + 15);
      if (sub) {
        ctx.fillStyle = "#cde4f2";
        ctx.font = '10.5px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
        ctx.fillText(sub.slice(0, 24), bx + 10, by + 30);
      }
    }

    ctx.restore();
  }
}
