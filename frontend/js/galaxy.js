/**
 * 长城深空观测站 · DIMO NEXUS — 三层动态 3D 宇宙生态引擎
 *
 * Level 1 · UNIVERSE（宇宙总览）：
 *   - 360° 动态 JWST 超深场 + 船底座星云穹顶 + 3D 穿梭星海 + 24 座远景星系 + 宇宙长城
 *   - 全局（Global）星系居中主位，其余项目星系在 3D 后方与周边立体环绕，各配 NASA 实拍空间站
 *
 * Level 2 · GALAXY（进入项目星系内部 — 支持 100+ 对话）：
 *   - 跃迁进入选中项目星系内部，所有主对话化作 3D 行星沿黄金对数螺旋分布在浩瀚星域中
 *   - 展示每颗主星球的子卫星数量、专属 NASA 实拍空间站与 CTX/缓存/消耗/花费四维遥测
 *
 * Level 3 · PLANET（降临主对话星球行星系 — 土星 & 土卫六生态）：
 *   - 主对话化作前景宏伟 3D 巨行星（动态云带、大气散射、卡西尼缝行星环）+ 近轨巨型 NASA 空间站
 *   - 所有子对话化作围绕主星球公转的 3D 真实卫星（土卫六/木卫二等），每颗子卫星均配有专属空间站与四维遥测
 */

import {
  CosmicRenderer,
  GALAXY_TYPES,
  createCameraFrame,
  hashStr,
  makeRand,
  mat4Model,
  project3D,
} from "./volume.js";
import { formatCompact, formatCost, stateLabel } from "./formatter.js";

const { sin, cos, PI, abs, min, max, hypot, exp, pow, sqrt } = Math;
const TAU = PI * 2;
const clamp = (x, a, b) => min(b, max(a, x));
const isActiveNode = (n) =>
  ["working", "collaborating", "waiting_permission"].includes(n.live_state);
const byId = (id) => document.getElementById(id);
const fmt = (n) => Number(n || 0).toLocaleString("en-US");
const shortText = (v, l) => (v.length > l ? v.slice(0, l - 1) + "…" : v);

function hexToRgb01(hex, fallback = [0.7, 0.82, 0.96]) {
  if (!hex || typeof hex !== "string") return fallback;
  const m = hex.trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return fallback;
  const v = parseInt(m[1], 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

// 统一太阳主光源方向（用于 IMAX 变形太阳炫光 + GPU 行星光照 + 土星环精确本影 + 真实月食 + 彗星离子尾）
const CINEMA_SUN_DIR = [-0.68, 0.34, 0.65];

// 5 大 3D 电影摄影机视角（快捷键 1~5）
const CAM_MODES = [
  { id: "orbit", label: "自由轨道" },
  { id: "station", label: "空间站伴飞" },
  { id: "horizon", label: "地平线掠飞" },
  { id: "ecliptic", label: "黄道俯瞰" },
  { id: "director", label: "电影运镜" },
];

// 宇宙时间流速档位（快捷键 T）
const TIME_SCALES = [
  { val: 1.0, label: "1×" },
  { val: 4.0, label: "4×" },
  { val: 0.25, label: "0.25×" },
  { val: 0.0, label: "定格" },
];

/** 解析计算某三维坐标是否处于主行星阴影锥内（返回 SUNLIT / PENUMBRA / UMBRA） */
function computeEclipseState(pos, planetRadius) {
  const sLen = Math.hypot(CINEMA_SUN_DIR[0], CINEMA_SUN_DIR[1], CINEMA_SUN_DIR[2]) || 1;
  const sx = CINEMA_SUN_DIR[0] / sLen;
  const sy = CINEMA_SUN_DIR[1] / sLen;
  const sz = CINEMA_SUN_DIR[2] / sLen;
  const proj = pos[0] * sx + pos[1] * sy + pos[2] * sz;
  if (proj >= 0) return "SUNLIT";
  const px = pos[0] - sx * proj;
  const py = pos[1] - sy * proj;
  const pz = pos[2] - sz * proj;
  const d = Math.hypot(px, py, pz);
  if (d < planetRadius * 0.96) return "UMBRA";
  if (d < planetRadius * 1.06) return "PENUMBRA";
  return "SUNLIT";
}

// 3D 前景微尘（近轨巨物压迫感与电影空气感）
const ORBITAL_DUST = (() => {
  const rand = makeRand(20442075);
  return Array.from({ length: 42 }, () => ({
    x: (rand() - 0.5) * 26,
    y: (rand() - 0.5) * 14,
    z: (rand() - 0.5) * 22,
    speed: 0.15 + rand() * 0.35,
    size: 0.8 + rand() * 1.6,
    phase: rand() * TAU,
  }));
})();

// 真实天文观测影像元数据
const PLATES = [
  ["heic0506a", "M51 · 涡状星系", "NASA, ESA, S. Beckwith (STScI) & Hubble Heritage Team"],
  ["opo0221a", "霍格天体 · 环状星系", "NASA, ESA & Hubble Heritage Team (STScI/AURA)"],
  ["opo0328a", "M104 · 草帽星系", "NASA, ESA & Hubble Heritage Team (STScI/AURA)"],
  ["opo0501a", "NGC 1300 · 棒旋星系", "NASA, ESA & Hubble Heritage Team (STScI/AURA)"],
  ["heic0910i", "斯蒂芬五重星系", "NASA, ESA & Hubble SM4 ERO Team"],
  ["heic0905a", "NGC 7049 · 尘埃环", "NASA, ESA & W. Harris (McMaster University)"],
  ["heic1114a", "Holmberg II · 不规则星系", "NASA & ESA"],
  ["heic0602a", "M101 · 风车星系", "ESA & NASA · D. De Martin · NOAO/AURA/NSF"],
].map(([id, name, credit]) => {
  const plate = { id, name, credit, image: null };
  const img = new Image();
  img.onload = () => {
    plate.image = img;
  };
  img.src = "/styles/" + id + ".jpg";
  return plate;
});

// 真实 NASA 国际空间站高清透明实拍图（iss056e201248）
const STATION_IMG = new Image();
let stationImgReady = false;
STATION_IMG.onload = () => {
  stationImgReady = true;
};
STATION_IMG.src = "/styles/station_real.png";

const TYPE_TILTS = [
  [0.52, 0.15, -0.18],
  [0.42, -0.2, 0.24],
  [1.36, 0.25, -0.22],
  [0.64, -0.3, -0.35],
  [0.55, 0.4, 0.18],
  [0.48, 0.1, -0.15],
  [0.38, -0.2, 0.32],
  [0.46, 0.2, -0.26],
];

// 24 座远景深空背景星系（增强 3D 宇宙无垠纵深）
const BG_GALAXIES = (() => {
  const rand = makeRand(90210);
  return Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * TAU + rand() * 0.42;
    const dist = 34 + pow(rand(), 0.75) * 54;
    const y = (rand() - 0.5) * 44;
    return {
      type: i % GALAXY_TYPES.length,
      pos: [cos(a) * dist, y, sin(a) * dist - 8],
      rot: [(rand() - 0.5) * 2.4, rand() * TAU, (rand() - 0.5) * 1.6],
      scale: 1.2 + rand() * 2.6,
      bright: 0.16 + rand() * 0.22,
    };
  });
})();

// 真实天文星系相对直径比例系数（基于 ESA/NASA 实测直径：M101 17万光年、Holmberg II 3.5万光年等）
const REAL_GALAXY_SCALE = [
  1.00, // 0: M51 涡状 (~7.6万光年，主位标准)
  1.10, // 1: 霍格天体 (~12万光年)
  0.86, // 2: M104 草帽 (~5万光年)
  1.08, // 3: NGC 1300 (~11万光年)
  0.96, // 4: 斯蒂芬五重星系群
  1.15, // 5: NGC 7049 (~15万光年)
  0.64, // 6: Holmberg II 矮不规则星系 (~3.5万光年)
  1.22, // 7: M101 风车星系 (~17万光年)
];

// 真实天文行星黑体与反照率光谱（告别卡通高饱和荧光色，采用卡西尼/哈勃真实实拍色温）
const PLANET_PALETTES = {
  antigravity: {
    lit: "#e4def2",
    mid: "#7f72a8",
    dark: "#04040a",
    band: "rgba(218, 224, 248, 0.16)",
    atmo: "rgba(156, 176, 255, 0.55)",
    ring: "rgba(206, 200, 192, 0.52)",
  },
  codex: {
    lit: "#dcecf7",
    mid: "#4e7699",
    dark: "#02050b",
    band: "rgba(225, 240, 252, 0.18)",
    atmo: "rgba(118, 186, 255, 0.62)",
    ring: "rgba(210, 206, 198, 0.54)",
  },
  kimi_code: {
    lit: "#e8e8e6",
    mid: "#82848a",
    dark: "#030406",
    band: "rgba(240, 240, 240, 0.12)",
    atmo: "rgba(200, 214, 232, 0.36)",
    ring: "rgba(198, 196, 192, 0.42)",
  },
  deepseek_harness: {
    lit: "#d4e0f2",
    mid: "#3e5782",
    dark: "#02040a",
    band: "rgba(224, 210, 190, 0.16)",
    atmo: "rgba(104, 152, 235, 0.56)",
    ring: "rgba(196, 198, 204, 0.48)",
  },
  // 卡西尼号实拍土卫六 Titan（橙金厚霾大气）
  titan: {
    lit: "#f2d6a2",
    mid: "#b88446",
    dark: "#060402",
    band: "rgba(255, 226, 172, 0.18)",
    atmo: "rgba(240, 186, 108, 0.62)",
    ring: "rgba(220, 198, 165, 0.40)",
  },
  default: {
    lit: "#e2ecea",
    mid: "#597c7e",
    dark: "#020608",
    band: "rgba(222, 240, 238, 0.15)",
    atmo: "rgba(136, 208, 212, 0.52)",
    ring: "rgba(205, 202, 195, 0.46)",
  },
};

// ==================== 数据归组与主/子对话树构建 ====================

function groupState(state) {
  const groups = new Map((state.projects || []).map((p) => [p.key, { ...p, nodes: [] }]));
  for (const n of state.nodes || []) {
    const key = n.project_key || n.project_id || n.project_name || "unknown";
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        name: n.project_name,
        nodes: [],
        count: 0,
        reported: 0,
        peak: null,
        local: true,
      });
    }
    const p = groups.get(key);
    p.nodes.push(n);
    if (p.local) {
      p.count++;
      if (Number.isFinite(n.context?.ratio)) {
        p.reported++;
        if (!p.peak || p.peak.ratio < n.context.ratio) {
          p.peak = { ...n.context, id: n.id };
        }
      }
    }
  }
  return [...groups.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((p, i) => ({
      ...p,
      index: i,
      type: p.is_global ? 0 : (i % (GALAXY_TYPES.length - 1)) + 1,
      name: !p.name || p.name.includes("已隐藏") ? "项目 " + (i + 1) : p.name,
      live: p.nodes.filter(isActiveNode),
      pct: p.peak ? Math.round(p.peak.ratio * 100) + "%" : "未上报",
    }));
}

/**
 * 将项目内的全部对话组织为「主对话星球 -> 子对话卫星列表」两级宇宙生态树
 */
function buildProjectTree(project, allEdges) {
  const nodes = project?.nodes || [];
  const byIdMap = new Map(nodes.map((n) => [n.id, n]));
  const parentOf = new Map();

  for (const n of nodes) {
    if (n.parent_id && byIdMap.has(n.parent_id) && n.parent_id !== n.id) {
      parentOf.set(n.id, n.parent_id);
    }
  }
  for (const e of allEdges || []) {
    if (byIdMap.has(e.source) && byIdMap.has(e.target) && e.source !== e.target && !parentOf.has(e.target)) {
      parentOf.set(e.target, e.source);
    }
  }

  // 递归查找最顶层主对话根，防止环路
  const findRoot = (id) => {
    let cur = id;
    const seen = new Set();
    while (parentOf.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = parentOf.get(cur);
    }
    return cur;
  };

  const rootsMap = new Map();
  for (const n of nodes) {
    const rid = findRoot(n.id);
    if (!rootsMap.has(rid)) {
      rootsMap.set(rid, { root: byIdMap.get(rid) || n, moons: [] });
    }
    if (n.id !== rid) {
      rootsMap.get(rid).moons.push(n);
    }
  }

  // 排序：活跃主对话 & 带子卫星的协作对话优先靠内环展示，其余按最近活动排序
  const roots = [...rootsMap.values()].sort((a, b) => {
    const aHot = isActiveNode(a.root) || a.moons.some(isActiveNode) ? 1 : 0;
    const bHot = isActiveNode(b.root) || b.moons.some(isActiveNode) ? 1 : 0;
    if (aHot !== bHot) return bHot - aHot;
    if (a.moons.length !== b.moons.length) return b.moons.length - a.moons.length;
    return (b.root.tokens?.total || 0) - (a.root.tokens?.total || 0);
  });

  roots.forEach((r) => r.moons.sort((a, b) => a.id.localeCompare(b.id)));
  return { roots, findRoot };
}

/** 第 1 层：宇宙总览 3D 坐标布局（全局主位 + 周边与后方项目星系） */
function buildUniverseLayout(groups) {
  const primary =
    groups.find((p) => p.is_global || /^(global|全局)$/i.test(p.name.trim())) || groups[0];
  const others = groups.filter((p) => p !== primary);
  const layout = [];

  if (primary) {
    layout.push({
      p: primary,
      isMain: true,
      pos: [0, 0, 0],
      rot: [0.46, 0.0, -0.14],
      radius: 6.2,
    });
  }

  const slots = [
    { az: -2.45, dist: 15.8, y: 4.8 },
    { az: -1.85, dist: 20.5, y: 6.2 },
    { az: -1.20, dist: 22.8, y: 4.2 },
    { az: -0.62, dist: 16.5, y: 3.4 },
    { az: -2.85, dist: 14.5, y: -4.2 },
    { az: -0.25, dist: 15.2, y: -4.6 },
    { az: -1.55, dist: 19.2, y: -5.8 },
    { az: 0.45, dist: 17.5, y: 5.5 },
    { az: 2.65, dist: 17.8, y: -2.2 },
    { az: 1.55, dist: 21.0, y: 6.5 },
  ];

  others.forEach((p, idx) => {
    let pos;
    if (idx < slots.length) {
      const s = slots[idx];
      pos = [cos(s.az) * s.dist, s.y, sin(s.az) * s.dist];
    } else {
      const a = idx * 2.39996;
      const dist = 23 + (idx - slots.length) * 3.2;
      const y = sin(idx * 1.1) * 9.5;
      pos = [cos(a) * dist, y, sin(a) * dist - 4];
    }
    const baseTilt = TYPE_TILTS[p.type % TYPE_TILTS.length];
    const h = (hashStr(p.key) % 100) / 100;
    const realRatio = REAL_GALAXY_SCALE[p.type % REAL_GALAXY_SCALE.length] || 1.0;
    layout.push({
      p,
      isMain: false,
      pos,
      rot: [baseTilt[0] + (h - 0.5) * 0.25, baseTilt[1] + h * 1.4, baseTilt[2]],
      radius: 3.35 * realRatio,
    });
  });

  return layout;
}

/**
 * 第 2 层：项目星系内部 100+ 主对话星球的 3D 黄金螺旋排布
 * 均匀分布在 r = 4.4 ~ 25.5 的浩瀚三维星系盘面中，哪怕 150 个对话依然清爽不重叠
 */
function buildGalaxyPlanetsLayout(roots) {
  const n = roots.length;
  const maxR = n > 40 ? 25.5 : n > 12 ? 19.5 : 14.5;
  const minR = 4.2;
  return roots.map((entry, idx) => {
    const t = n <= 1 ? 0.15 : sqrt((idx + 0.6) / (n + 0.4));
    const r = minR + t * (maxR - minR);
    const angle = idx * 2.3999632 + (hashStr(entry.root.id) % 30) * 0.015;
    const h = ((hashStr(entry.root.id) % 100) / 100 - 0.5) * 2.0;
    const y = h * (1.6 + t * 2.2);
    const speed = 0.032 / (0.45 + t * 1.2);
    return {
      ...entry,
      orbitR: r,
      baseAngle: angle,
      baseY: y,
      speed,
    };
  });
}

// ==================== 高精度 3D 星球 / 卫星 / 真实 NASA 空间站渲染 ====================

function drawGlow(c, x, y, r, col) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, col);
  g.addColorStop(1, "transparent");
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fill();
}

/**
 * 卡西尼号 / NASA 实拍级 1:1 真实光学行星 & 卫星渲染：
 * - 真实平行恒星光照 + 漆黑真空夜面（锐利晨昏线 Terminator）
 * - 极薄物理瑞利散射大气边缘细弧（仅在受光面边缘显现）
 * - 多层真实比例土星级冰尘环（C环 / B环 / 卡西尼环缝 / A环）
 * - 行星本体投射在后半段行星环上的真实黑色本影（Planet Shadow on Rings）
 */
function drawPlanet3D(c, px, py, radius, node, time, isSelected, { forceHero = false, isMoon = false, moonIdx = 0 } = {}) {
  let pal = PLANET_PALETTES[node.agent_id] || PLANET_PALETTES.default;
  if (isMoon && moonIdx % 2 === 1) {
    pal = PLANET_PALETTES.titan; // 卡西尼号实拍土卫六 Titan 风格
  }

  const hot = isActiveNode(node);
  // 真实比例土星环（外径约 2.35× 行星半径，带卡西尼环缝）
  const hasRing = forceHero || (!isMoon && ((node.tokens?.total || 0) >= 2_000_000 || hot));
  const tilt = forceHero ? -0.24 : ((hashStr(node.id) % 100) / 100 - 0.5) * 0.65 - 0.22;

  c.save();
  c.translate(px, py);

  // 1) 后半段多层卡西尼缝土星级冰尘环 + 行星投射在环面上的真实黑色本影
  if (hasRing && radius >= 4.8) {
    c.save();
    c.rotate(tilt);
    const rings = forceHero
      ? [
          { rx: 2.34, ry: 0.58, w: radius * 0.19, a: 0.44 }, // A 环
          { rx: 1.88, ry: 0.46, w: radius * 0.24, a: 0.66 }, // B 环（最亮）
          { rx: 1.48, ry: 0.36, w: radius * 0.11, a: 0.26 }, // C 环（薄纱暗环）
        ]
      : [{ rx: 2.05, ry: 0.50, w: max(1.0, radius * 0.15), a: hot ? 0.48 : 0.28 }];
    for (const rg of rings) {
      c.beginPath();
      c.ellipse(0, 0, radius * rg.rx, radius * rg.ry, 0, PI, TAU);
      c.strokeStyle = pal.ring.replace(/0\.\d+\)$/, `${rg.a})`);
      c.lineWidth = rg.w;
      c.stroke();
    }
    // 真实行星本影（行星背光侧向右上方投射到后环上的漆黑切影）
    if (forceHero) {
      c.beginPath();
      c.moveTo(radius * 0.15, -radius * 0.12);
      c.lineTo(radius * 2.55, -radius * 0.85);
      c.lineTo(radius * 2.55, -radius * 0.05);
      c.lineTo(radius * 0.65, radius * 0.05);
      c.closePath();
      c.fillStyle = "rgba(1, 2, 6, 0.88)";
      c.fill();
    }
    c.restore();
  }

  // 2) 极克制的真实大气薄晕（不发塑料霓虹光）
  if (forceHero || hot) {
    drawGlow(c, -radius * 0.15, -radius * 0.12, radius * 1.32, pal.atmo.replace(/0\.\d+\)$/, "0.18)"));
  }

  // 3) 3D 球体本体（真实平行阳光左上方照亮 + 右下方沉入真空漆黑）
  c.save();
  c.beginPath();
  c.arc(0, 0, radius, 0, TAU);
  c.clip();

  const bodyGrad = c.createRadialGradient(
    -radius * 0.46,
    -radius * 0.42,
    radius * 0.04,
    -radius * 0.08,
    -radius * 0.06,
    radius * 1.18
  );
  bodyGrad.addColorStop(0, pal.lit);
  bodyGrad.addColorStop(0.46, pal.mid);
  bodyGrad.addColorStop(0.76, "#080b14");
  bodyGrad.addColorStop(1, pal.dark);
  c.fillStyle = bodyGrad;
  c.fillRect(-radius, -radius, radius * 2, radius * 2);

  // 真实低反差自然行星纬向云带（如卡西尼号实拍的土星浅金/浅蓝条纹）
  if (radius >= 4.5) {
    c.rotate(tilt * 0.5);
    const drift = (time * (forceHero ? 0.045 : 0.08) + (hashStr(node.id) % 50)) % 1;
    const bandCount = forceHero ? 6 : 2;
    c.fillStyle = pal.band;
    for (let b = -bandCount; b <= bandCount; b++) {
      const by = (b / (bandCount + 0.5)) * radius * 0.94;
      const bw = radius * (1.8 - abs(b / (bandCount + 1)) * 0.5);
      const bh = max(0.9, radius * (forceHero ? 0.06 : 0.10));
      c.beginPath();
      c.ellipse((drift - 0.5) * radius * 0.45, by, bw, bh, 0, 0, TAU);
      c.fill();
    }
  }

  // 锐利真实晨昏线（Terminator）：背光半面真正沉入深空漆黑
  const shadowGrad = c.createLinearGradient(-radius * 0.75, -radius * 0.65, radius * 0.72, radius * 0.65);
  shadowGrad.addColorStop(0, "rgba(0, 0, 0, 0)");
  shadowGrad.addColorStop(0.52, "rgba(1, 2, 6, 0.06)");
  shadowGrad.addColorStop(0.74, "rgba(1, 2, 6, 0.76)");
  shadowGrad.addColorStop(1, "rgba(1, 2, 5, 0.96)");
  c.fillStyle = shadowGrad;
  c.fillRect(-radius, -radius, radius * 2, radius * 2);

  // 仅在受光面边缘显现一层极薄的真实瑞利大气散射细光弧
  c.beginPath();
  c.arc(0, 0, radius - 0.6, PI * 0.78, PI * 1.68);
  c.strokeStyle = pal.atmo;
  c.lineWidth = max(0.8, radius * 0.032);
  c.stroke();
  c.restore();

  // 4) 前半段多层行星冰尘环（横跨星球受光面与夜面）
  if (hasRing && radius >= 4.8) {
    c.save();
    c.rotate(tilt);
    const rings = forceHero
      ? [
          { rx: 2.34, ry: 0.58, w: radius * 0.19, a: 0.56 },
          { rx: 1.88, ry: 0.46, w: radius * 0.24, a: 0.78 },
          { rx: 1.48, ry: 0.36, w: radius * 0.11, a: 0.34 },
        ]
      : [{ rx: 2.05, ry: 0.50, w: max(1.1, radius * 0.16), a: hot ? 0.62 : 0.36 }];
    for (const rg of rings) {
      c.beginPath();
      c.ellipse(0, 0, radius * rg.rx, radius * rg.ry, 0, 0, PI);
      c.strokeStyle = pal.ring.replace(/0\.\d+\)$/, `${rg.a})`);
      c.lineWidth = rg.w;
      c.stroke();
    }
    c.restore();
  }

  // 5) 克制的待审批琥珀微环 / 选中天文十字准星
  if (node.live_state === "waiting_permission") {
    const pulse = radius * 1.38 + sin(time * 5.2) * 2.0;
    c.strokeStyle = "rgba(255, 193, 94, 0.85)";
    c.lineWidth = 1.4;
    c.beginPath();
    c.arc(0, 0, pulse, 0, TAU);
    c.stroke();
  } else if (isSelected && !forceHero) {
    const rSel = radius + 6;
    c.strokeStyle = "rgba(235, 242, 255, 0.68)";
    c.lineWidth = 1;
    c.beginPath();
    c.arc(0, 0, rSel, 0, TAU);
    c.stroke();
  }

  c.restore();
}

/**
 * 真实比例 NASA 国际空间站实拍 + 极简精密 NASA 望远镜观测微刻度（告别浮夸霓虹大圈）
 */
function drawStation3D(c, vp, worldPos, unitSize, peak, time, width, height, cacheRatio = null) {
  const center = project3D(vp, worldPos[0], worldPos[1], worldPos[2], width, height);
  if (!center || center.z > 1) return null;

  const statusColor =
    peak == null
      ? "#90a4c2"
      : peak.ratio >= 0.9
      ? "#ff6458"
      : peak.ratio >= 0.7
      ? "#ffc462"
      : "#7ee8dc";

  const pxScale = clamp(center.scale * unitSize, 7, 42);
  const drawW = pxScale * 2.45;
  const drawH = drawW * (358 / 640);
  const roll = -0.18 + 0.12 * sin(time * 0.30 + worldPos[0] * 0.5);

  c.save();
  c.translate(center.x, center.y);

  // 极细精密 NASA 观测环（外细弧 = 上下文 CTX%，内细弧 = 缓存占比 Cache%）
  const ringR = pxScale * 1.12;
  c.beginPath();
  c.arc(0, 0, ringR, 0, TAU);
  c.strokeStyle = "rgba(210, 226, 245, 0.14)";
  c.lineWidth = 0.9;
  c.stroke();

  if (peak && peak.ratio > 0.005) {
    c.beginPath();
    c.arc(0, 0, ringR, -PI * 0.5, -PI * 0.5 + TAU * clamp(peak.ratio, 0, 1));
    c.strokeStyle = statusColor;
    c.lineWidth = 1.6;
    c.stroke();
  }

  if (cacheRatio != null && cacheRatio > 0.01) {
    const innerR = ringR * 0.86;
    c.beginPath();
    c.arc(0, 0, innerR, -PI * 0.5, -PI * 0.5 + TAU * clamp(cacheRatio, 0, 1));
    c.strokeStyle = "rgba(130, 212, 255, 0.72)";
    c.lineWidth = 1.1;
    c.stroke();
  }

  // 真实 NASA 国际空间站实拍本体 + 《流浪地球2》领航员/方舟双离心重力环（近距显现）
  c.rotate(roll);
  if (pxScale >= 13) {
    // 3D 倾斜双离心重力环（领航员空间站 / 永恒号 Endurance 风格旋转舱环）
    const rotA = time * 0.55 + worldPos[0];
    const ringRx = pxScale * 0.92;
    const ringRy = pxScale * 0.34;
    c.save();
    c.strokeStyle = "rgba(218, 232, 248, 0.48)";
    c.lineWidth = max(1.1, pxScale * 0.065);
    c.beginPath();
    c.ellipse(0, 0, ringRx, ringRy, 0.28, 0, TAU);
    c.stroke();

    // 离心环桁架辐条与舱段微光窗
    const spokes = 6;
    c.strokeStyle = "rgba(182, 208, 236, 0.28)";
    c.lineWidth = max(0.7, pxScale * 0.025);
    for (let s = 0; s < spokes; s++) {
      const a = rotA + (s / spokes) * TAU;
      const sx = cos(a) * ringRx;
      const sy = sin(a) * ringRy;
      const rx = sx * cos(0.28) - sy * sin(0.28);
      const ry = sx * sin(0.28) + sy * cos(0.28);
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(rx, ry);
      c.stroke();

      // 舱段舷窗暖白微光
      c.fillStyle = s % 2 === 0 ? "rgba(255, 224, 168, 0.82)" : "rgba(150, 225, 255, 0.78)";
      c.beginPath();
      c.arc(rx, ry, max(1.0, pxScale * 0.045), 0, TAU);
      c.fill();
    }
    c.restore();
  }

  if (stationImgReady) {
    c.drawImage(STATION_IMG, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
  } else {
    c.fillStyle = "#d8e8ff";
    c.fillRect(-drawW * 0.3, -1.5, drawW * 0.6, 3);
  }

  // 姿态控制 RCS 冰晶微推喷流（周期性极细白雾喷射）
  const rcs = sin(time * 2.7 + worldPos[2] * 1.9);
  if (pxScale >= 12 && rcs > 0.72) {
    const pLen = (rcs - 0.72) * pxScale * 2.2;
    const gJet = c.createLinearGradient(drawW * 0.32, 0, drawW * 0.32 + pLen, -pLen * 0.45);
    gJet.addColorStop(0, "rgba(220, 244, 255, 0.72)");
    gJet.addColorStop(1, "rgba(160, 218, 255, 0)");
    c.strokeStyle = gJet;
    c.lineWidth = max(1.0, pxScale * 0.05);
    c.beginPath();
    c.moveTo(drawW * 0.32, 0);
    c.lineTo(drawW * 0.32 + pLen, -pLen * 0.45);
    c.stroke();
  }

  // 微弱航行频闪信标
  const strobe = sin(time * 4.2 + worldPos[0]) > 0.45 ? 0.9 : 0.2;
  c.fillStyle = statusColor;
  c.globalAlpha = strobe;
  c.beginPath();
  c.arc(0, -drawH * 0.16, max(1.2, pxScale * 0.055), 0, TAU);
  c.fill();
  c.globalAlpha = 1;

  c.restore();
  return { x: center.x, y: center.y, r: clamp(ringR + 4, 14, 44), depth: center.w };
}

/**
 * 《流浪地球2》宏伟 3D 太空电梯（从主星球赤道直插同步轨道端站 + 往返发光轿厢 + 碳纳米管缆索）
 */
function drawSpaceElevator3D(c, vp, planetRadius, time, seed, W, H, activeBoost = 1.0) {
  const spin = time * 0.055 + seed;
  // 固定在星球赤道偏北纬度，随星球同步自转
  const lat = 0.22;
  const lon = spin + 0.55;
  const dir = [cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon)];

  const baseW = [dir[0] * planetRadius * 0.99, dir[1] * planetRadius * 0.99, dir[2] * planetRadius * 0.99];
  const apexR = planetRadius * 2.18;
  const apexW = [dir[0] * apexR, dir[1] * apexR, dir[2] * apexR];

  const baseSc = project3D(vp, baseW[0], baseW[1], baseW[2], W, H);
  const apexSc = project3D(vp, apexW[0], apexW[1], apexW[2], W, H);
  const centerSc = project3D(vp, 0, 0, 0, W, H);
  if (!baseSc || !apexSc || !centerSc) return;
  // 若基座在星球背面深处则跳过主体缆索
  if (baseSc.w > centerSc.w + planetRadius * 0.35) return;

  c.save();
  // 1) 碳纳米管超高张力主缆索（基座受大气层电离泛青白，高空渐细入深空）
  const cableGrad = c.createLinearGradient(baseSc.x, baseSc.y, apexSc.x, apexSc.y);
  cableGrad.addColorStop(0, "rgba(128, 224, 255, 0.92)");
  cableGrad.addColorStop(0.28, "rgba(180, 228, 255, 0.58)");
  cableGrad.addColorStop(1, "rgba(216, 232, 255, 0.32)");
  c.strokeStyle = cableGrad;
  c.lineWidth = 1.25;
  c.beginPath();
  c.moveTo(baseSc.x, baseSc.y);
  c.lineTo(apexSc.x, apexSc.y);
  c.stroke();

  // 基座大气穿云电离耀斑
  drawGlow(c, baseSc.x, baseSc.y, 13, "rgba(96, 212, 255, 0.65)");

  // 2) 3 部往返穿梭的发光太空电梯轿厢（沿缆索攀升与降落）
  for (let k = 0; k < 3; k++) {
    const raw = (time * (0.09 + 0.04 * activeBoost) + k / 3) % 1;
    const u = k % 2 === 0 ? raw : 1 - raw;
    const r = planetRadius * (1.02 + u * 1.12);
    const carSc = project3D(vp, dir[0] * r, dir[1] * r, dir[2] * r, W, H);
    if (!carSc || carSc.z > 1) continue;
    const isUp = k % 2 === 0;
    drawGlow(c, carSc.x, carSc.y, 9, isUp ? "rgba(98, 228, 255, 0.85)" : "rgba(255, 198, 112, 0.82)");
    c.fillStyle = isUp ? "#e4faff" : "#fff1d0";
    c.beginPath();
    c.arc(carSc.x, carSc.y, 2.0, 0, TAU);
    c.fill();
  }

  // 3) 同步轨道巨型端站（方舟锚点平台）
  const apexSz = clamp(apexSc.scale * 0.14, 4.5, 13);
  c.translate(apexSc.x, apexSc.y);
  c.strokeStyle = "rgba(210, 232, 255, 0.78)";
  c.lineWidth = 1.2;
  c.beginPath();
  c.moveTo(-apexSz * 1.5, 0);
  c.lineTo(apexSz * 1.5, 0);
  c.moveTo(0, -apexSz * 0.75);
  c.lineTo(0, apexSz * 0.75);
  c.stroke();
  c.fillStyle = "#e8f4ff";
  c.beginPath();
  c.arc(0, 0, max(1.8, apexSz * 0.28), 0, TAU);
  c.fill();
  const blink = sin(time * 5.0) > 0.35;
  if (blink) {
    c.fillStyle = "#ff6a5e";
    c.beginPath();
    c.arc(apexSz * 1.4, 0, 1.5, 0, TAU);
    c.fill();
  }
  c.restore();
}

/** 绘制极简《流浪地球2》UEG / NASA 光学取景器开放式四角定位框 */
function drawViewfinderReticle(c, x, y, r, color = "rgba(180, 218, 250, 0.55)", lineW = 1) {
  const b = max(4, min(9, r * 0.34));
  c.save();
  c.strokeStyle = color;
  c.lineWidth = lineW;
  c.beginPath();
  // 左上角
  c.moveTo(x - r, y - r + b); c.lineTo(x - r, y - r); c.lineTo(x - r + b, y - r);
  // 右上角
  c.moveTo(x + r - b, y - r); c.lineTo(x + r, y - r); c.lineTo(x + r, y - r + b);
  // 右下角
  c.moveTo(x + r, y + r - b); c.lineTo(x + r, y + r); c.lineTo(x + r - b, y + r);
  // 左下角
  c.moveTo(x - r + b, y + r); c.lineTo(x - r, y + r); c.lineTo(x - r, y + r - b);
  c.stroke();
  c.restore();
}

/** 绘制 UEG / NASA 光学取景器遥测标签（细引导线 + 左侧状态竖线 + 极简等宽遥测数字，不再用厚重圆角气泡遮挡天体） */
function drawTelemetryCard(c, anchorX, anchorY, offsetY, node, W, H, { roleTag = "", highlight = false, moonCount = 0 } = {}) {
  const tokTotal = node.tokens?.total || 0;
  const cacheSum = (node.tokens?.cache_read || 0) + (node.tokens?.cache_write || 0);
  const ctxTxt = node.context?.ratio != null ? `CTX ${Math.round(node.context.ratio * 100)}%` : "CTX --";
  const cacheTxt = `CACHE ${formatCompact(cacheSum)}`;
  const tokTxt = `TOK ${formatCompact(tokTotal)}`;
  const costNum = node.cost?.reported ?? node.cost?.estimated;
  const costCur = node.cost?.reported != null ? node.cost.reported_currency || "USD" : node.cost?.currency || "USD";
  const costTxt = costNum != null ? formatCost(costNum, costCur) : "--";

  const moonBadge = moonCount > 0 ? ` · ${moonCount}SAT` : "";
  const prefix = roleTag ? `${roleTag} // ` : "";
  const line1 = `${prefix}${node.agent_label} · ${shortText(node.title || stateLabel(node.live_state), 13)}${moonBadge}`;
  const line2 = `${ctxTxt}  ${cacheTxt}  ${tokTxt}  ${costTxt}`;

  c.save();
  c.font = '500 10.5px "Segoe UI","Microsoft YaHei UI"';
  const w1 = c.measureText(line1).width;
  c.font = '10px "Cascadia Code", Consolas, monospace';
  const w2 = c.measureText(line2).width;
  const boxW = max(w1, w2) + 16;
  const boxH = 30;
  const side = anchorX > W * 0.68 ? -1 : 1;
  const bx = clamp(anchorX + side * (offsetY * 0.55 + 14) - (side < 0 ? boxW : 0), 12, W - boxW - 12);
  const by = clamp(anchorY - offsetY - boxH * 0.6, 68, H - 102);

  const accent = highlight
    ? "rgba(255, 214, 150, 0.92)"
    : isActiveNode(node)
    ? "rgba(116, 240, 224, 0.85)"
    : "rgba(168, 202, 236, 0.55)";

  // 极细光学折线引导线（从目标边缘牵引至文字区）
  const leadX = side > 0 ? bx : bx + boxW;
  const leadY = by + boxH * 0.5;
  c.strokeStyle = highlight ? "rgba(255, 214, 150, 0.48)" : "rgba(176, 210, 242, 0.28)";
  c.lineWidth = 0.8;
  c.beginPath();
  c.moveTo(anchorX, anchorY);
  c.lineTo(leadX - side * 8, leadY);
  c.lineTo(leadX, leadY);
  c.stroke();

  // 极轻半透明暗底 + 左侧 2px 状态竖条（无厚重圆角边框）
  c.fillStyle = "rgba(3, 8, 16, 0.54)";
  c.fillRect(bx, by, boxW, boxH);
  c.fillStyle = accent;
  c.fillRect(side > 0 ? bx : bx + boxW - 2, by, 2, boxH);

  c.textAlign = "left";
  c.fillStyle = highlight ? "#fff2d6" : "#e4f0fc";
  c.font = '500 10.5px "Segoe UI","Microsoft YaHei UI"';
  c.fillText(line1, bx + 8, by + 12);

  c.fillStyle = "rgba(176, 206, 232, 0.86)";
  c.font = '10px "Cascadia Code", Consolas, monospace';
  c.fillText(line2, bx + 8, by + 25);
  c.restore();
}

// ==================== 主三层宇宙引擎 Galaxy ====================

export class Galaxy {
  constructor(canvas, overlay, { onSelectNode, onSelectProject, onLayerChange }) {
    this.canvas = canvas;
    this.overlay = overlay;
    this.ctx = overlay.getContext("2d");
    this.stage = document.querySelector(".center-stage-hud");
    this.onSelectNode = onSelectNode;
    this.onSelectProject = onSelectProject;
    this.onLayerChange = onLayerChange;

    this.nodes = [];
    this.edges = [];
    this.groups = [];
    this.universeLayout = [];
    this.hits = [];

    // 三层导航状态：universe -> galaxy -> planet
    this.level = "universe";
    this.activeProjectKey = null;
    this.activePlanetRootId = null;

    // 真 3D 阻尼轨道相机
    this.camYaw = 0.18;
    this.camPitch = 0.36;
    this.camDist = 19.5;
    this.camTarget = [0, 0, 0];

    this.targetYaw = 0.18;
    this.targetPitch = 0.36;
    this.targetDist = 19.5;
    this.targetCenter = [0, 0, 0];

    this.spin = true;
    this.far = false;
    this.focus = null;
    this.hover = null;
    this.touring = false;
    this.demo = false;
    this.observation = true;

    this.t = 0;
    this.orbit = 0;
    this.camModeIdx = 0;
    this.timeScaleIdx = 0;
    this.burnRate = 0;
    this.kpIndex = 1.4;
    this.keysDown = new Set();
    this.lastStationWorld = [4.55, 0.72, 0];
    this.energy = 0.18;
    this.targetEnergy = 0.18;
    this.pulseRadius = -1;
    this.pulseAmp = 0;
    this.warp = 0;
    this.quality = "standard";
    this.dpr = 1;

    this._initWebGL();
    this._bindControls();
  }

  _initWebGL() {
    const init = () => {
      try {
        const gl = this.canvas.getContext("webgl2", {
          alpha: false,
          antialias: true,
          powerPreference: "high-performance",
        });
        if (gl) {
          this.gl = gl;
          this.renderer = new CosmicRenderer(gl);
          this.renderer.uploadQuality(this.quality);
        }
      } catch (err) {
        console.warn("[DIMO NEXUS] WebGL2 init fallback:", err);
        this.gl = null;
        this.renderer = null;
      }
    };
    init();
    this.canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.gl = null;
      this.renderer = null;
    });
    this.canvas.addEventListener("webglcontextrestored", init);
  }

  _notifyLayer() {
    const proj = this.groups.find((g) => g.key === this.activeProjectKey) || null;
    const rootNode = this.nodes.find((n) => n.id === this.activePlanetRootId) || null;
    this.onSelectProject?.(proj?.key || null, proj?.name || null);
    this.onLayerChange?.({
      level: this.level,
      projectKey: proj?.key || null,
      projectName: proj?.name || null,
      planetId: rootNode?.id || null,
      planetTitle: rootNode ? `${rootNode.agent_label} · ${shortText(rootNode.title || "", 16)}` : null,
    });
  }

  /** 返回第 1 层：宇宙总览 */
  enterUniverse() {
    this.level = "universe";
    this.activeProjectKey = null;
    this.activePlanetRootId = null;
    this.touring = false;
    this.far = false;
    this.focus = null;
    this.hover = null;
    this.warp = 0.7;
    this.targetCenter = [0, 0, 0];
    this.targetYaw = 0.18;
    this.targetPitch = 0.36;
    this.targetDist = 19.5;
    this._notifyLayer();
  }

  /** 进入第 2 层：浩瀚项目星系内部（100+ 对话星球总览） */
  enterGalaxy(projectKey) {
    const proj = this.groups.find((g) => g.key === projectKey);
    if (!proj) return;
    this.level = "galaxy";
    this.activeProjectKey = projectKey;
    this.activePlanetRootId = null;
    this.touring = false;
    this.far = false;
    this.hover = null;
    this.warp = 1.0;
    this.targetCenter = [0, 0, 0];
    this.targetPitch = 0.56;
    this.targetDist = proj.nodes.length > 30 ? 34.0 : 24.5;
    this._notifyLayer();
  }

  /** 进入第 3 层：主对话星球行星系生态（主星球 + 近轨空间站 + 所有子对话卫星及各自空间站） */
  enterPlanet(nodeId) {
    const node = this.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const projKey = node.project_key || node.project_id || node.project_name || "unknown";
    const proj = this.groups.find((g) => g.key === projKey);
    if (!proj) return;
    const { findRoot } = buildProjectTree(proj, this.edges);
    const rootId = findRoot(node.id);

    this.level = "planet";
    this.activeProjectKey = proj.key;
    this.activePlanetRootId = rootId;
    this.focus = node.id;
    this.touring = false;
    this.far = false;
    this.hover = null;
    this.warp = 0.75;
    this.targetCenter = [0, 0.25, 0];
    this.targetYaw = 0.36;
    this.targetPitch = 0.24;
    this.targetDist = 11.4;
    this._notifyLayer();
  }

  /** 逐层返回上一级 */
  goBackLayer() {
    if (this.level === "planet" && this.activeProjectKey) {
      this.enterGalaxy(this.activeProjectKey);
    } else {
      this.enterUniverse();
    }
  }

  _bindControls() {
    const overlay = this.overlay;

    const sourcesEl = byId("sources");
    if (sourcesEl && !sourcesEl.childElementCount) {
      for (const plate of PLATES) {
        const link = document.createElement("a");
        link.textContent = `${plate.name} · ${plate.credit}`;
        link.href = `https://esahubble.org/images/${plate.id}/`;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        sourcesEl.append(link);
      }
    }

    const photoBtn = byId("photo");
    if (photoBtn) {
      photoBtn.textContent = this.observation ? "纯3D星系" : "3D影像融合";
      photoBtn.onclick = () => {
        this.observation = !this.observation;
        photoBtn.textContent = this.observation ? "纯3D星系" : "3D影像融合";
      };
    }

    const tourBtn = byId("tour");
    if (tourBtn) {
      tourBtn.onclick = () => {
        if (this.touring) {
          this.enterUniverse();
        } else {
          this.enterUniverse();
          this.touring = true;
          this.depart = this.t;
        }
      };
    }

    const camModeBtn = byId("cam-mode");
    const syncCamBtn = () => {
      if (camModeBtn) camModeBtn.textContent = `视角: ${CAM_MODES[this.camModeIdx].label}`;
    };
    this.setCamMode = (idxOrId) => {
      const idx =
        typeof idxOrId === "string"
          ? CAM_MODES.findIndex((m) => m.id === idxOrId)
          : ((idxOrId % CAM_MODES.length) + CAM_MODES.length) % CAM_MODES.length;
      if (idx < 0) return;
      this.camModeIdx = idx;
      this.touring = false;
      const mode = CAM_MODES[idx].id;
      if (mode === "horizon") {
        this.targetCenter = [0, 1.35, 0];
        this.targetPitch = 0.06;
        this.targetDist = this.level === "planet" ? 6.6 : 14.5;
      } else if (mode === "ecliptic") {
        this.targetCenter = [0, 0, 0];
        this.targetPitch = 1.18;
        this.targetDist = this.level === "planet" ? 18.5 : 32.0;
      } else if (mode === "orbit") {
        this.targetCenter = [0, this.level === "planet" ? 0.25 : 0, 0];
        this.targetPitch = this.level === "planet" ? 0.24 : 0.38;
        this.targetDist = this.level === "planet" ? 11.4 : this.level === "galaxy" ? 26.0 : 19.5;
      }
      syncCamBtn();
    };
    if (camModeBtn) {
      syncCamBtn();
      camModeBtn.onclick = () => this.setCamMode(this.camModeIdx + 1);
    }

    const timeScaleBtn = byId("time-scale");
    const syncTimeBtn = () => {
      if (timeScaleBtn) timeScaleBtn.textContent = `流速 ${TIME_SCALES[this.timeScaleIdx].label}`;
    };
    this.cycleTimeScale = () => {
      this.timeScaleIdx = (this.timeScaleIdx + 1) % TIME_SCALES.length;
      syncTimeBtn();
    };
    if (timeScaleBtn) {
      syncTimeBtn();
      timeScaleBtn.onclick = () => this.cycleTimeScale();
    }

    const spinBtn = byId("spin");
    if (spinBtn) {
      spinBtn.onclick = () => {
        this.spin = !this.spin;
        spinBtn.textContent = this.spin ? "暂停运镜" : "继续运镜";
      };
    }

    const wideBtn = byId("wide");
    if (wideBtn) {
      wideBtn.onclick = () => {
        const full = document.body.classList.toggle("wide");
        wideBtn.textContent = full ? "数据面板" : "收起面板";
        window.dispatchEvent(new Event("resize"));
      };
    }

    const retBtn = byId("return");
    if (retBtn) retBtn.onclick = () => this.goBackLayer();

    const moreBtn = byId("more");
    if (moreBtn) moreBtn.hidden = true;

    const wallBtn = byId("wall-view");
    if (wallBtn) {
      wallBtn.onclick = () => {
        const nextFar = !this.far;
        this.enterUniverse();
        this.far = nextFar;
        if (nextFar) {
          this.targetCenter = [0, 0, -4];
          this.targetDist = 50.0;
          this.targetPitch = 0.42;
        }
      };
    }

    const toggleClean = () => {
      document.body.classList.toggle("clean");
      window.dispatchEvent(new Event("resize"));
    };
    const hideBtn = byId("hide-ui");
    if (hideBtn) hideBtn.onclick = toggleClean;
    overlay.ondblclick = () => {
      if (document.body.classList.contains("clean")) toggleClean();
    };

    window.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches("input,textarea,select")) {
        return;
      }
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "q", "e"].includes(k)) {
        this.keysDown.add(k);
        return;
      }
      if (e.repeat) return;
      if (k >= "1" && k <= "5") {
        this.setCamMode(Number(k) - 1);
        return;
      }
      if (k === "t") {
        this.cycleTimeScale();
        return;
      }
      if (e.key === "Backspace" && !document.body.classList.contains("clean") && this.level !== "universe") {
        e.preventDefault();
        this.goBackLayer();
        return;
      }
      if (e.key === "Escape" && !document.body.classList.contains("clean") && this.touring) {
        this.enterUniverse();
        return;
      }
      if (k === "h" || (e.key === "Escape" && document.body.classList.contains("clean"))) {
        toggleClean();
      }
    });
    window.addEventListener("keyup", (e) => {
      this.keysDown.delete(e.key.toLowerCase());
    });
    window.addEventListener("blur", () => this.keysDown.clear());
    overlay.addEventListener("contextmenu", (e) => e.preventDefault());

    const pick = (e) =>
      this.hits.find((h) =>
        h.w
          ? abs(e.clientX - h.x) < h.w && abs(e.clientY - h.y) < h.h
          : hypot(e.clientX - h.x, e.clientY - h.y) < h.r
      );

    let drag = null;
    this.isDragging = () => Boolean(drag);

    overlay.onpointerdown = (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      this.touring = false;
      if (CAM_MODES[this.camModeIdx].id === "director") this.setCamMode("orbit");
      overlay.setPointerCapture(e.pointerId);
      drag = {
        btn: e.button,
        x: e.clientX,
        y: e.clientY,
        yaw: this.targetYaw,
        pitch: this.targetPitch,
        center: [...this.targetCenter],
        moved: false,
      };
    };

    overlay.onpointermove = (e) => {
      if (!drag) {
        const h = pick(e);
        this.hover = h?.n?.id || h?.p?.key || null;
        overlay.style.cursor = h ? "pointer" : "grab";
        return;
      }
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (hypot(dx, dy) > 4) drag.moved = true;
      if (drag.moved) {
        if (drag.btn === 2) {
          // 右键拖拽：自由 3D 空间平移摄影机焦点
          const panScale = this.camDist * 0.0018;
          const cy = cos(this.camYaw), sy = sin(this.camYaw);
          this.targetCenter[0] = drag.center[0] - dx * cy * panScale;
          this.targetCenter[2] = drag.center[2] + dx * sy * panScale;
          this.targetCenter[1] = drag.center[1] + dy * panScale;
        } else {
          this.targetYaw = drag.yaw - dx * 0.0058;
          this.targetPitch = clamp(drag.pitch + dy * 0.0048, -1.35, 1.35);
        }
      }
    };

    overlay.onpointerleave = () => {
      this.hover = null;
    };
    overlay.onpointercancel = () => {
      drag = null;
    };

    overlay.onpointerup = (e) => {
      const h = pick(e);
      if (drag && !drag.moved && !document.body.classList.contains("clean")) {
        if (this.level === "universe") {
          if (h?.p) {
            const peakNode = h.p.nodes.find((n) => n.id === h.p.peak?.id);
            if (h.station && peakNode) {
              this.enterPlanet(peakNode.id);
              this.onSelectNode?.(peakNode);
            } else {
              this.enterGalaxy(h.p.key);
            }
          }
        } else if (this.level === "galaxy") {
          if (h?.n) {
            this.enterPlanet(h.n.id);
            this.onSelectNode?.(h.n);
          }
        } else if (this.level === "planet") {
          if (h?.n) {
            this.focus = h.n.id;
            this.onSelectNode?.(h.n);
          }
        }
      }
      drag = null;
    };

    overlay.onwheel = (e) => {
      e.preventDefault();
      this.touring = false;
      const factor = exp(e.deltaY * 0.0011);
      const minD = this.level === "planet" ? 6.5 : this.level === "galaxy" ? 8.5 : 7.0;
      const maxD = this.level === "planet" ? 28.0 : 62.0;
      this.targetDist = clamp(this.targetDist * factor, minD, maxD);
    };
  }

  setQuality(q, force = false) {
    if (!force && q === this.quality) return;
    this.quality = q;
    if (this.renderer) {
      this.renderer.uploadQuality(q);
    }
  }

  setAwakening(flag) {
    this.demo = Boolean(flag);
    this.enterUniverse();
    if (flag) {
      this.pulseRadius = 0.0;
      this.pulseAmp = 1.35;
    }
  }

  resetCamera() {
    this.enterUniverse();
  }

  focusNode(id) {
    this.enterPlanet(id);
  }

  focusActive() {
    const list = this.nodes.filter(isActiveNode);
    if (list.length) {
      const next = list[(list.findIndex((n) => n.id === this.focus) + 1) % list.length];
      this.enterPlanet(next.id);
      this.onSelectNode?.(next);
    } else {
      this.enterUniverse();
    }
  }

  updateData(state) {
    this.nodes = state.nodes || [];
    this.edges = state.edges || [];
    this.groups = groupState(state);
    this.universeLayout = buildUniverseLayout(this.groups);
    this.targetEnergy = Number(state.summary?.dragon_energy ?? 0.2);
    this.burnRate = Number(state.usage?.burn_rate_60s ?? 0);
    const activeCnt = Number(state.summary?.active_agents ?? 0);
    // 真实地磁指数 Kp (1.0 ~ 9.0)：由活跃 AI 数与 60s Token 燃速实时驱动主行星南北极极光！
    this.kpIndex = clamp(1.2 + activeCnt * 1.1 + Math.log10(1 + this.burnRate) * 1.15, 1.0, 9.0);

    if (this.focus && !this.nodes.some((n) => n.id === this.focus)) this.focus = null;
    if (this.activeProjectKey && !this.groups.some((p) => p.key === this.activeProjectKey)) {
      this.enterUniverse();
    }
    if (this.activePlanetRootId && !this.nodes.some((n) => n.id === this.activePlanetRootId)) {
      if (this.activeProjectKey) this.enterGalaxy(this.activeProjectKey);
      else this.enterUniverse();
    }

    if (state.pulses?.some((p) => p.type === "token_surge")) {
      this.pulseRadius = 0.0;
      this.pulseAmp = 1.4;
    }

    const atlasCount = byId("atlas-count");
    if (atlasCount) {
      atlasCount.textContent = `${this.groups.length} 个项目星系 · ${this.nodes.length} 个对话 · 今日 ${fmt(state.usage?.today?.total || 0)} Token`;
    }

    if (!this._initViewDone && this.groups.length > 0 && typeof window !== "undefined") {
      this._initViewDone = true;
      const params = new URLSearchParams(window.location.search);
      const viewMode = params.get("view");
      const camParam = params.get("cam");
      if (viewMode === "galaxy") {
        this.enterGalaxy(this.groups[0].key);
      } else if (viewMode === "planet" && this.nodes.length > 0) {
        const best = this.nodes.find((n) => n.tokens?.total > 0) || this.nodes[0];
        this.enterPlanet(best.id);
      }
      if (camParam && this.setCamMode) {
        this.setCamMode(camParam);
        this.camYaw = this.targetYaw;
        this.camPitch = this.targetPitch;
        this.camDist = this.targetDist;
        this.camTarget = [...this.targetCenter];
      }
    }
  }

  start() {
    let last = performance.now();
    const tick = (now) => {
      requestAnimationFrame(tick);
      if (document.hidden) {
        last = now;
        return;
      }
      const dt = clamp((now - last) / 1000, 0.001, 0.05);
      last = now;
      this._step(dt);
      this._render();
    };
    requestAnimationFrame(tick);
  }

  _step(dt) {
    const tScale = TIME_SCALES[this.timeScaleIdx]?.val ?? 1.0;
    const simDt = dt * tScale;
    this.t += simDt;
    this.realT = (this.realT || 0) + dt;
    const goalE = this.demo ? 0.92 : this.targetEnergy;
    this.energy += (goalE - this.energy) * (1 - exp(-dt * 2.5));
    this.warp *= exp(-dt * 3.8);

    // WASD / QE 自由 3D 空间飞行平移（即使在定格 0× 下依然可 360° 自由漫游）
    if (this.keysDown.size > 0) {
      const spd = this.camDist * 0.65 * dt;
      const cy = cos(this.camYaw), sy = sin(this.camYaw);
      if (this.keysDown.has("w")) { this.targetCenter[0] -= sy * spd; this.targetCenter[2] -= cy * spd; }
      if (this.keysDown.has("s")) { this.targetCenter[0] += sy * spd; this.targetCenter[2] += cy * spd; }
      if (this.keysDown.has("a")) { this.targetCenter[0] -= cy * spd; this.targetCenter[2] += sy * spd; }
      if (this.keysDown.has("d")) { this.targetCenter[0] += cy * spd; this.targetCenter[2] -= sy * spd; }
      if (this.keysDown.has("e")) this.targetCenter[1] += spd * 0.7;
      if (this.keysDown.has("q")) this.targetCenter[1] -= spd * 0.7;
    }

    if (this.pulseAmp > 0.01) {
      this.pulseRadius += simDt * 0.72;
      this.pulseAmp *= exp(-dt * 1.15);
      if (this.pulseRadius > 1.5) this.pulseAmp = 0;
    } else if (this.demo) {
      this.pulseRadius = (this.t * 0.42) % 1.3;
      this.pulseAmp = 0.85;
    }

    const mode = CAM_MODES[this.camModeIdx]?.id || "orbit";

    if (this.spin && !this.isDragging() && mode !== "station") {
      this.orbit += simDt * (this.demo ? 0.22 : 0.14);
      this.targetYaw += simDt * (this.far ? 0.05 : this.level === "planet" ? 0.035 : 0.028);
    }

    // 电影运镜导演模式：自动在掠飞地平线 / 低轨伴飞 / 远轨全景之间平滑切换构图
    if (mode === "director" && !this.isDragging()) {
      const seg = Math.floor(this.realT / 12.0) % 3;
      if (this.level === "planet") {
        if (seg === 0) {
          this.targetCenter = [0, 1.45, 0];
          this.targetPitch = 0.07;
          this.targetDist = 6.7;
        } else if (seg === 1) {
          this.targetCenter = [this.lastStationWorld[0] * 0.65, this.lastStationWorld[1] * 0.65, this.lastStationWorld[2] * 0.65];
          this.targetPitch = 0.18;
          this.targetDist = 7.4;
        } else {
          this.targetCenter = [0, 0.25, 0];
          this.targetPitch = 0.34;
          this.targetDist = 12.8;
        }
      }
    }

    // 宇宙巡游模式（在宇宙总览各星系之间平滑飞掠）
    if (this.touring && this.universeLayout.length > 0) {
      const segSec = 10.0;
      const idx = Math.floor((this.realT - (this.depart || 0)) / segSec) % this.universeLayout.length;
      const phase = ((this.realT - (this.depart || 0)) % segSec) / segSec;
      const targetItem = this.universeLayout[idx];
      this.targetCenter = [...targetItem.pos];
      const baseD = targetItem.isMain ? 15.5 : 11.2;
      this.targetDist = baseD - sin(phase * PI) * 3.4;
      this.targetPitch = 0.34 + 0.16 * sin(phase * PI);
    }

    const damp = 1 - exp(-dt * (this.touring || mode === "director" ? 1.8 : 4.8));
    this.camYaw += (this.targetYaw - this.camYaw) * damp;
    this.camPitch += (this.targetPitch - this.camPitch) * damp;
    this.camDist += (this.targetDist - this.camDist) * damp;
    for (let i = 0; i < 3; i++) {
      this.camTarget[i] += (this.targetCenter[i] - this.camTarget[i]) * damp;
    }
  }

  _buildCamera(width, height) {
    const aspect = width / max(1, height);
    const mode = CAM_MODES[this.camModeIdx]?.id || "orbit";

    // 「空间站伴飞」POV 视角：机位紧贴 3D 金属空间站外侧，越过双离心环与太阳翼眺望弧形行星地平线！
    if (mode === "station" && this.level === "planet") {
      const st = this.lastStationWorld;
      const stR = Math.hypot(st[0], st[2]) || 4.55;
      const rx = st[0] / stR, rz = st[2] / stR;
      const tx = -rz, tz = rx; // 轨道切线方向
      const eye = [
        st[0] + rx * 1.45 - tx * 1.35,
        st[1] + 0.58,
        st[2] + rz * 1.45 - tz * 1.35,
      ];
      // 镜头越过空间站核心看向行星明亮弧形地平线
      const lookTarget = [st[0] * 0.25, st[1] * 0.25 + 0.2, st[2] * 0.25];
      return createCameraFrame(eye, lookTarget, [0, 1, 0], 48.0, aspect, 0.15, 260.0);
    }

    const shakeAmp = this.warp * 0.009;
    const shakeYaw = shakeAmp * sin((this.realT || this.t) * 42.0);
    const shakePitch = shakeAmp * cos((this.realT || this.t) * 35.0);
    const breathPitch = this.camPitch + shakePitch + (this.spin ? 0.012 * sin(this.orbit * 0.7) : 0);
    const cp = cos(breathPitch), sp = sin(breathPitch);
    const cy = cos(this.camYaw + shakeYaw), sy = sin(this.camYaw + shakeYaw);

    const eye = [
      this.camTarget[0] + cp * sy * this.camDist,
      this.camTarget[1] + sp * this.camDist,
      this.camTarget[2] + cp * cy * this.camDist,
    ];

    return createCameraFrame(eye, this.camTarget, [0, 1, 0], 46.0, aspect, 0.2, 260.0);
  }

  _render() {
    const c = this.ctx;
    const W = window.innerWidth;
    const H = window.innerHeight;
    this.dpr = min(window.devicePixelRatio || 1, this.quality === "eco" ? 1.0 : 1.75);

    const pw = Math.round(W * this.dpr);
    const ph = Math.round(H * this.dpr);
    for (const el of [this.canvas, this.overlay]) {
      if (el.width !== pw || el.height !== ph) {
        el.width = pw;
        el.height = ph;
      }
    }

    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, W, H);

    const clean = document.body.classList.contains("clean");
    const cam = this._buildCamera(W, H);

    // 同步按钮状态
    const wallBtn = byId("wall-view");
    if (wallBtn) {
      const lbl = this.far ? "回到全局" : "长城远景";
      if (wallBtn.textContent !== lbl) wallBtn.textContent = lbl;
    }
    const tourBtn = byId("tour");
    if (tourBtn) {
      const tLbl = this.touring ? "结束巡游" : "巡游";
      if (tourBtn.textContent !== tLbl) tourBtn.textContent = tLbl;
    }
    const retBtn = byId("return");
    if (retBtn) {
      retBtn.hidden = this.level === "universe" && !this.far;
      retBtn.textContent = this.level === "planet" ? "← 返回星系" : "← 宇宙总览";
    }

    // 1) WebGL2 统一线性 HDR + 真实深度缓冲 + 四通道物理 Bloom + 全局单次 ACES 渲染管线
    if (this.gl && this.renderer) {
      this.renderer.beginFrame(pw, ph);

      // 真实物理动态深空穹顶（无接缝银河尘埃裂谷 + 普朗克黑体多色恒星 + 脉冲星喷流 + 彗星双尾 + 太阳光学）
      this.renderer.drawSky(cam, this.t, this.warp, CINEMA_SUN_DIR, this.level === "planet", this.energy);

      const activeProj = this.groups.find((g) => g.key === this.activeProjectKey);
      const qualityGain = this.quality === "ultra" ? 0.68 : this.quality === "eco" ? 1.55 : 1.0;

      // 3D 影像融合层：仅 L1/L2 使用，且与粒子盘共享完全一致的旋转角，彻底消除滑动撕裂
      if (this.observation) {
        if (this.level === "universe") {
          for (const item of this.universeLayout) {
            const plate = PLATES[item.p.type % PLATES.length];
            if (!plate.image) continue;
            const rot = [item.rot[0], item.rot[1] + this.t * 0.015, item.rot[2]];
            const model = mat4Model(item.pos, rot, item.radius * 1.12);
            this.renderer.drawPlate3D(plate.image, cam.vp, model, item.isMain ? 0.52 : 0.38);
          }
        } else if (this.level === "galaxy" && activeProj) {
          const plate = PLATES[activeProj.type % PLATES.length];
          if (plate.image) {
            const rot = [0.20, this.t * 0.012, -0.06];
            this.renderer.drawPlate3D(plate.image, cam.vp, mat4Model([0, -1.2, 0], rot, 31.0), 0.32);
          }
        }
      }

      this.renderer.beginStars(cam.vp, this.t, this.dpr);

      // 静止深空星海（不人为旋转，提供真实航天惯性参照系；L3 近轨随曝光自然退隐）
      const starMat = mat4Model([0, 0, 0], [0, 0, 0], 1.0);
      this.renderer.drawStarBatch(
        this.renderer.starOffset,
        this.renderer.starCount,
        starMat,
        this.level === "planet" ? 0.58 : 0.92
      );

      if (this.level === "universe") {
        // 第 1 层（Mpc 宇宙巡天）：宇宙长城 + 24 座远景星系 + 项目星系（零尺度穿帮）
        const webMat = mat4Model([0, 0, 0], [0.12, 0, -0.08], 1.15);
        this.renderer.drawStarBatch(this.renderer.webOffset, this.renderer.webCount, webMat, this.far ? 1.45 : 0.42);

        for (const bg of BG_GALAXIES) {
          this.renderer.drawStarBatch(
            this.renderer.offsets[bg.type],
            this.renderer.counts[bg.type],
            mat4Model(bg.pos, bg.rot, bg.scale),
            bg.bright
          );
        }

        for (const item of this.universeLayout) {
          const typeIdx = item.p.type % GALAXY_TYPES.length;
          // 与哈勃面片共享完全相同的世界旋转矩阵
          const rot = [item.rot[0], item.rot[1] + this.t * 0.015, item.rot[2]];
          const model = mat4Model(item.pos, rot, item.radius);
          const liveBoost = item.p.live.length > 0 ? 1.22 : 1.0;
          const bright = qualityGain * liveBoost * (item.isMain ? 1.15 : 0.94) * (this.observation ? 0.84 : 1.15);
          const showPulse = item.isMain || item.p.live.length > 0;
          this.renderer.drawStarBatch(
            this.renderer.offsets[typeIdx],
            this.renderer.counts[typeIdx],
            model,
            bright,
            showPulse ? this.pulseRadius : -1,
            showPulse ? this.pulseAmp : 0
          );
        }
      } else if (this.level === "galaxy" && activeProj) {
        // 第 2 层（kly 星系内部）：置身母星系旋臂，粒子星盘宏大旋转
        const typeIdx = activeProj.type % GALAXY_TYPES.length;
        const gModel = mat4Model([0, -1.2, 0], [0.20, this.t * 0.012, -0.06], 28.0);
        this.renderer.drawStarBatch(
          this.renderer.offsets[typeIdx],
          this.renderer.counts[typeIdx],
          gModel,
          qualityGain * 0.68,
          this.pulseRadius,
          this.pulseAmp
        );
      }

      this.renderer.endStars();

      // 按物理尺度精准分配核心天体：
      // - L2 星系内部：超大质量银心黑洞坐镇中心，逃逸光线真实偏折背景星空形成爱因斯坦引力透镜弧
      // - L3 行星近轨：巨大写实行星地平线 + 真 3D 程序化金属空间站（共享硬件深度缓冲与行星本影遮阳！）
      if (this.level === "galaxy") {
        this.renderer.drawGargantua(cam, this.t, [0, -0.6, 0], 0.90, this.energy, this.pulseAmp, 0.98);
      } else if (this.level === "planet" && activeProj) {
        const { roots } = buildProjectTree(activeProj, this.edges);
        const planetEntry = roots.find((r) => r.root.id === this.activePlanetRootId) || roots[0];
        const mainNode = planetEntry?.root;
        if (mainNode) {
          const pal = PLANET_PALETTES[mainNode.agent_id] || PLANET_PALETTES.default;
          const moons = planetEntry.moons || [];
          const hot = isActiveNode(mainNode) || moons.some(isActiveNode);
          const planetR = 3.25;
          const atmoRgb = mainNode.agent_id === "antigravity" ? [0.46, 0.62, 1.0] : [0.24, 0.68, 1.0];
          const enginePower = this.demo
            ? 1.10
            : hot
            ? 0.95 + this.pulseAmp * 0.30
            : 0.48 + this.energy * 0.25;

          // 1) GPU 写实行星（写入精确 gl_FragDepth 到硬件深度缓冲 + 地磁极光 Aurora + 云影浮雕）
          this.renderer.drawHeroPlanet3D(cam, this.t, {
            pos: [0, 0, 0],
            radius: planetR,
            sunDir: CINEMA_SUN_DIR,
            colorLit: hexToRgb01(pal.lit, [0.86, 0.92, 0.98]),
            colorMid: hexToRgb01(pal.mid, [0.24, 0.48, 0.72]),
            atmoCol: atmoRgb,
            ringCol: [0.84, 0.80, 0.72],
            hasRing: true,
            enginePower,
            auroraPower: clamp((this.kpIndex - 1.0) / 5.5, 0.25, 1.35),
            isMoon: false,
            seed: (hashStr(mainNode.id) % 1000) * 0.01,
          });

          // 2) 主对话真 3D 金属空间站（开普勒低轨公转 + 硬件深度遮挡 + 本影遮阳 + 上下文热控散热发光！）
          const mainStR = 4.55;
          const mainStOmega = 1.65 / pow(mainStR, 1.5);
          const mainStAng = this.t * mainStOmega + 0.55;
          const mainStPos = [cos(mainStAng) * mainStR, sin(mainStAng) * 0.85 + 0.72, sin(mainStAng) * mainStR];
          this.lastStationWorld = mainStPos;
          const mainCtxRatio = Number(mainNode.context?.ratio ?? 0);
          const mainStatusRgb =
            mainCtxRatio >= 0.9
              ? [1.0, 0.36, 0.32]
              : mainCtxRatio >= 0.7
              ? [1.0, 0.76, 0.36]
              : [0.46, 0.92, 0.86];
          this.renderer.drawStationMesh3D(cam, this.t, {
            model: mat4Model(mainStPos, [0.18, -mainStAng + PI * 0.5, 0.14], 0.38),
            sunDir: CINEMA_SUN_DIR,
            planetPos: [0, 0, 0],
            planetRadius: planetR,
            planetAtmo: atmoRgb,
            statusColor: mainStatusRgb,
            signalPulse: hot ? 1.0 : this.pulseAmp,
            thermalLoad: mainCtxRatio,
          });

          // 3) 每颗子对话卫星（真 3D WebGL2 GPU 卫星 + 真实月食铜红本影！）及其专属真 3D 金属子空间站
          moons.forEach((moon, mi) => {
            const orbitR = 7.2 + mi * 2.45;
            const tiltY = (mi % 2 === 0 ? 1 : -1) * (0.15 + (mi % 3) * 0.07);
            const speed = 2.4 / pow(orbitR, 1.5);
            const ang = this.t * speed + mi * (TAU / max(1, moons.length)) + 0.9;
            const mWorld = [cos(ang) * orbitR, sin(ang) * orbitR * tiltY, sin(ang) * orbitR];
            const mPal = mi % 2 === 1 ? PLANET_PALETTES.titan : PLANET_PALETTES[moon.agent_id] || PLANET_PALETTES.default;
            const moonWorldR = 0.42 + (mi % 2) * 0.10;

            // GPU 渲染真 3D 子卫星（共享硬件深度缓冲，进入主行星阴影锥时呈现真实铜红血月月食！）
            this.renderer.drawHeroPlanet3D(cam, this.t + mi * 1.7, {
              pos: mWorld,
              radius: moonWorldR,
              sunDir: CINEMA_SUN_DIR,
              colorLit: hexToRgb01(mPal.lit, [0.88, 0.78, 0.62]),
              colorMid: hexToRgb01(mPal.mid, [0.58, 0.42, 0.24]),
              atmoCol: mi % 2 === 1 ? [0.92, 0.64, 0.32] : [0.42, 0.66, 0.92],
              ringCol: [0.8, 0.76, 0.7],
              hasRing: false,
              enginePower: 0.0,
              auroraPower: 0.0,
              isMoon: true,
              eclipsePos: [0, 0, 0],
              eclipseRadius: planetR,
              seed: (hashStr(moon.id) % 1000) * 0.01,
            });

            const msAng = this.t * 0.52 + mi * 2.1;
            const msPos = [mWorld[0] + cos(msAng) * 1.15, mWorld[1] + 0.28, mWorld[2] + sin(msAng) * 1.15];
            const mCtxRatio = Number(moon.context?.ratio ?? 0);
            const mStatusRgb =
              mCtxRatio >= 0.9
                ? [1.0, 0.36, 0.32]
                : mCtxRatio >= 0.7
                ? [1.0, 0.76, 0.36]
                : [0.46, 0.92, 0.86];
            this.renderer.drawStationMesh3D(cam, this.t + mi * 1.3, {
              model: mat4Model(msPos, [0.12, -msAng, -0.18], 0.22),
              sunDir: CINEMA_SUN_DIR,
              planetPos: [0, 0, 0],
              planetRadius: planetR,
              planetAtmo: atmoRgb,
              statusColor: mStatusRgb,
              signalPulse: isActiveNode(moon) ? 1.0 : 0.0,
              thermalLoad: mCtxRatio,
            });
          });
        }
      }

      // 动态相机曝光：L3 明亮行星云层入镜时自动压低曝光（背景暗星自然退隐），L1 深空巡天抬高曝光
      const targetExp = this.level === "planet" ? 0.76 : this.level === "galaxy" ? 1.02 : 1.18;
      this._curExposure = (this._curExposure ?? targetExp) + (targetExp - (this._curExposure ?? targetExp)) * 0.06;
      const bloomStr = this.level === "planet" ? 0.46 : this.level === "galaxy" ? 0.52 : 0.38;
      this.renderer.endFrameAndComposite(pw, ph, this._curExposure, bloomStr, this.t);
    } else {
      c.fillStyle = "#030712";
      c.fillRect(0, 0, W, H);
    }

    // 2) 按当前层级渲染对应的 3D 生态对象与交互命中
    if (this.level === "universe") {
      this._renderUniverseOverlay(c, cam, W, H, clean);
    } else if (this.level === "galaxy") {
      this._renderGalaxyOverlay(c, cam, W, H, clean);
    } else {
      this._renderPlanetOverlay(c, cam, W, H, clean);
    }
  }

  // ==================== Level 1：Mpc 深空巡天总览 Overlay（零尺度穿帮 + UEG/NASA 光学取景器标注） ====================
  _renderUniverseOverlay(c, cam, W, H, clean) {
    const hits = [];
    const projProjects = new Map();

    const sortedItems = this.universeLayout
      .map((item) => ({ item, sc: project3D(cam, item.pos[0], item.pos[1], item.pos[2], W, H) }))
      .filter((x) => x.sc && x.sc.z <= 1.0)
      .sort((a, b) => b.sc.w - a.sc.w);

    for (const { item, sc } of sortedItems) {
      const { p, radius, isMain } = item;
      const screenR = clamp(sc.scale * radius * 0.42, 22, 240);
      projProjects.set(p.key, { x: sc.x, y: sc.y, r: screenR, item });

      if (!clean && (isMain || this.hover === p.key || p.live.length > 0)) {
        const retCol =
          this.hover === p.key
            ? "rgba(255, 214, 150, 0.78)"
            : p.live.length > 0
            ? "rgba(116, 240, 224, 0.62)"
            : "rgba(168, 206, 242, 0.34)";
        drawViewfinderReticle(c, sc.x, sc.y, clamp(screenR * 0.42, 18, 56), retCol, isMain ? 1.1 : 0.85);
      }
      hits.unshift({ x: sc.x, y: sc.y, r: screenR * 0.72, p });
    }

    // 跨项目协作金色星际航线
    if (!clean) {
      const nodeProjMap = new Map();
      for (const p of this.groups) {
        for (const n of p.nodes) nodeProjMap.set(n.id, p.key);
      }
      for (const e of this.edges) {
        if (!e.active) continue;
        const pkA = nodeProjMap.get(e.source);
        const pkB = nodeProjMap.get(e.target);
        if (!pkA || !pkB || pkA === pkB) continue;
        const a = projProjects.get(pkA);
        const b = projProjects.get(pkB);
        if (!a || !b) continue;
        const bend = min(120, hypot(b.x - a.x, b.y - a.y) * 0.3);
        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5 - bend;
        c.save();
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.quadraticCurveTo(mx, my, b.x, b.y);
        c.strokeStyle = "rgba(255, 206, 135, 0.80)";
        c.lineWidth = 1.5;
        c.stroke();
        for (let k = 0; k < 3; k++) {
          const u = (this.t * 0.36 + k / 3) % 1;
          const inv = 1 - u;
          const px = inv * inv * a.x + 2 * inv * u * mx + u * u * b.x;
          const py = inv * inv * a.y + 2 * inv * u * my + u * u * b.y;
          drawGlow(c, px, py, 10, "rgba(255, 198, 104, 0.85)");
          c.fillStyle = "#fff9dc";
          c.beginPath();
          c.arc(px, py, 2.2, 0, TAU);
          c.fill();
        }
        c.restore();
      }
    }

    // 项目星系铭牌
    if (!clean) {
      const occupied = [];
      const minY = 98, maxY = H - 92;
      const labelList = [...sortedItems].sort((a, b) => Number(b.item.isMain) - Number(a.item.isMain));
      for (const { item, sc } of labelList) {
        const { p, isMain } = item;
        const rec = projProjects.get(p.key);
        if (!rec || sc.x < 40 || sc.x > W - 40 || sc.y < 52 || sc.y > H - 72) continue;

        const label = shortText(p.name, isMain ? 16 : 11);
        const statusColor = !p.peak ? "#a8b8cf" : p.peak.ratio >= 0.9 ? "#ff8472" : p.peak.ratio >= 0.7 ? "#ffcf84" : "#7af6e2";
        c.font = isMain ? '600 14.5px "Segoe UI","Microsoft YaHei UI"' : '600 12px "Segoe UI","Microsoft YaHei UI"';
        const suffix = `${p.count}对话 · ${p.pct}`;
        const pillW = c.measureText(`${label}   ${suffix}`).width + 32;
        const pillH = isMain ? 27 : 23;
        const tx = clamp(sc.x, pillW / 2 + 12, W - pillW / 2 - 12);
        const preferY = clamp(sc.y + min(rec.r * 0.78, 130), minY, maxY);
        const ty = [preferY, sc.y - min(rec.r * 0.78, 120), preferY + 30, preferY - 30]
          .map((y) => clamp(y, minY, maxY))
          .find((y) => !occupied.some((b) => abs(tx - b.x) < (b.w + pillW) / 2 + 8 && abs(y - b.y) < 28));
        if (ty === undefined && !isMain) continue;
        const finalY = ty ?? preferY;
        occupied.push({ x: tx, y: finalY, w: pillW });

        c.fillStyle = isMain ? "rgba(4, 10, 20, 0.62)" : "rgba(4, 9, 18, 0.50)";
        c.fillRect(tx - pillW / 2, finalY - pillH / 2, pillW, pillH);
        c.fillStyle = this.hover === p.key ? "rgba(255, 214, 150, 0.92)" : p.live.length > 0 ? "#61f5c7" : "rgba(154, 194, 232, 0.45)";
        c.fillRect(tx - pillW / 2, finalY - pillH / 2, 2.5, pillH);

        c.textBaseline = "middle";
        c.fillStyle = "#eaf4ff";
        c.textAlign = "left";
        c.fillText(label, tx - pillW / 2 + 12, finalY + 0.5);
        c.fillStyle = statusColor;
        c.textAlign = "right";
        c.fillText(suffix, tx + pillW / 2 - 10, finalY + 0.5);
        c.textBaseline = "alphabetic";

        hits.unshift({ x: tx, y: finalY, w: pillW / 2, h: pillH / 2 + 2, p });
      }
    }

    this.hits = hits;
    this._updateBottomBar(null, null);
  }

  // ==================== Level 2：kly 项目星系内部（100+ 主对话恒星系螺旋分布 + 银心黑洞） ====================
  _renderGalaxyOverlay(c, cam, W, H, clean) {
    const hits = [];
    const proj = this.groups.find((g) => g.key === this.activeProjectKey);
    if (!proj) return;

    const { roots } = buildProjectTree(proj, this.edges);
    const planets = buildGalaxyPlanetsLayout(roots);

    const projected = planets
      .map((entry, idx) => {
        const ang = entry.baseAngle + this.t * entry.speed;
        const wp = [cos(ang) * entry.orbitR, entry.baseY + sin(ang * 2) * 0.45, sin(ang) * entry.orbitR];
        const sc = project3D(cam, wp[0], wp[1], wp[2], W, H);
        return { entry, idx, wp, sc };
      })
      .filter((x) => x.sc && x.sc.z <= 1.0)
      .sort((a, b) => b.sc.w - a.sc.w);

    const cardBudget = projected.length > 24 ? 6 : 10;
    const labelOccupied = [];

    for (const { entry, wp, sc } of projected) {
      const node = entry.root;
      const moons = entry.moons;
      const hot = isActiveNode(node) || moons.some(isActiveNode);
      const hov = this.hover === node.id;
      const sel = this.focus === node.id;

      const tokTotal = node.tokens?.total || 0;
      const sizeBoost = tokTotal > 5_000_000 ? 1.25 : tokTotal > 500_000 ? 1.10 : 1.0;
      const planetR = clamp(sc.scale * 0.22 * sizeBoost, hot || hov ? 4.8 : 2.8, 12.5);

      if (!clean) {
        drawPlanet3D(c, sc.x, sc.y, planetR, node, this.t, sel || hov);
        if (hot || hov || sel) {
          drawViewfinderReticle(
            c,
            sc.x,
            sc.y,
            planetR + 7,
            hov || sel ? "rgba(255, 214, 150, 0.85)" : "rgba(116, 240, 224, 0.68)",
            0.9
          );
        }
        hits.unshift({ x: sc.x, y: sc.y, r: max(13, planetR + 5), n: node, p: proj });

        moons.forEach((m, mi) => {
          const ma = this.t * 0.65 + mi * (TAU / max(1, moons.length));
          const mr = 1.05 + (mi % 2) * 0.35;
          const msc = project3D(cam, wp[0] + cos(ma) * mr, wp[1] + sin(ma) * 0.25, wp[2] + sin(ma) * mr, W, H);
          if (msc && msc.z <= 1.0) {
            const mHot = isActiveNode(m);
            c.fillStyle = mHot ? "#7ef8e4" : "#ffd28a";
            c.beginPath();
            c.arc(msc.x, msc.y, mHot ? 2.8 : 1.8, 0, TAU);
            c.fill();
          }
        });

        const wantCard = hot || hov || sel || labelOccupied.length < cardBudget;
        if (wantCard && sc.x > 60 && sc.x < W - 60 && sc.y > 70 && sc.y < H - 100) {
          const overlaps = labelOccupied.some((b) => abs(sc.x - b.x) < 175 && abs(sc.y - b.y) < 42);
          if (!overlaps || hov || sel) {
            labelOccupied.push({ x: sc.x, y: sc.y });
            drawTelemetryCard(c, sc.x, sc.y, planetR + 8, node, W, H, {
              highlight: hov || sel,
              moonCount: moons.length,
            });
          }
        }
      }
    }

    this.hits = hits;
    this._updateBottomBar(proj, null, roots.length);
  }

  // ==================== Level 3：km 主对话行星近轨（GPU 行星 + 3D 金属空间站硬件遮挡 + 太空电梯 + 子卫星） ====================
  _renderPlanetOverlay(c, cam, W, H, clean) {
    const hits = [];
    const proj = this.groups.find((g) => g.key === this.activeProjectKey);
    if (!proj) return;

    const { roots } = buildProjectTree(proj, this.edges);
    const planetEntry = roots.find((r) => r.root.id === this.activePlanetRootId) || roots[0];
    if (!planetEntry) return;

    const mainNode = planetEntry.root;
    const moons = planetEntry.moons;
    const mainSc = project3D(cam, 0, 0, 0, W, H);
    if (!mainSc) return;

    const planetR = 3.25;
    // 与 WebGL GPU 行星 100% 精确一致的屏幕半径（不再 clamp 失真）
    const heroR = mainSc.scale * planetR;
    const gpuHeroActive = Boolean(this.gl && this.renderer);
    const planetSeed = (hashStr(mainNode.id) % 1000) * 0.01;
    const hotPlanet = isActiveNode(mainNode) || moons.some(isActiveNode) || this.demo;

    // 极微弱的前景近轨微尘（仅在近景增加空气纵深感）
    c.save();
    for (const d of ORBITAL_DUST) {
      const dx = d.x + sin(this.t * d.speed + d.phase) * 0.8;
      const dy = d.y + cos(this.t * d.speed * 0.8 + d.phase) * 0.6;
      const dz = d.z + cos(this.t * d.speed * 0.6 + d.phase) * 0.8;
      const ds = project3D(cam, dx, dy, dz, W, H);
      if (!ds || ds.z > 1 || ds.w > 22) continue;
      const a = clamp((1 - ds.w / 22) * 0.24, 0.02, 0.24);
      c.fillStyle = `rgba(218, 236, 255, ${a.toFixed(3)})`;
      c.beginPath();
      c.arc(ds.x, ds.y, d.size * 0.85, 0, TAU);
      c.fill();
    }
    c.restore();

    const drawables = [];

    // 1) 主行星本体命中区 + 太空电梯（WebGL2 启用时主行星由 GPU 写实渲染并写硬件深度）
    drawables.push({
      depth: mainSc.w,
      draw: () => {
        if (!gpuHeroActive) {
          drawPlanet3D(c, mainSc.x, mainSc.y, clamp(heroR, 58, 220), mainNode, this.t, this.focus === mainNode.id, {
            forceHero: true,
          });
        } else {
          drawSpaceElevator3D(c, cam, planetR, this.t, planetSeed, W, H, hotPlanet ? 1.25 : 0.7);
          if (mainNode.live_state === "waiting_permission") {
            const pulse = heroR * 1.06 + sin(this.t * 5.2) * 2.5;
            c.strokeStyle = "rgba(255, 193, 94, 0.88)";
            c.lineWidth = 1.4;
            c.beginPath();
            c.arc(mainSc.x, mainSc.y, pulse, 0, TAU);
            c.stroke();
          }
        }
        hits.unshift({ x: mainSc.x, y: mainSc.y, r: heroR * 0.92, n: mainNode, p: proj });
      },
    });

    // 2) 主对话真 3D 金属空间站的 UEG/NASA 取景器遥测标（空间站本体已在 WebGL2 中参与硬件深度遮挡！）
    const mainStR = 4.55;
    const mainStOmega = 1.65 / pow(mainStR, 1.5);
    const mainStAng = this.t * mainStOmega + 0.55;
    const mainStWorld = [cos(mainStAng) * mainStR, sin(mainStAng) * 0.85 + 0.72, sin(mainStAng) * mainStR];
    const mainStSc = project3D(cam, mainStWorld[0], mainStWorld[1], mainStWorld[2], W, H);
    // 判定空间站此刻是否被巨大的行星本体遮挡在背面：若被遮挡则自动隐藏取景框与文字！
    const mainStOccluded =
      mainStSc && mainStSc.w > mainSc.w && hypot(mainStSc.x - mainSc.x, mainStSc.y - mainSc.y) < heroR * 0.98;

    if (!clean && mainStSc && !mainStOccluded) {
      drawables.push({
        depth: mainStSc.w,
        draw: () => {
          const stPx = clamp(mainStSc.scale * 0.65, 16, 46);
          const ctxRatio = mainNode.context?.ratio;
          const stColor =
            ctxRatio == null
              ? "rgba(168, 204, 236, 0.55)"
              : ctxRatio >= 0.9
              ? "rgba(255, 102, 92, 0.88)"
              : ctxRatio >= 0.7
              ? "rgba(255, 196, 98, 0.85)"
              : "rgba(126, 232, 220, 0.78)";

          if (!gpuHeroActive) {
            drawStation3D(c, cam, mainStWorld, 0.34, mainNode.context, this.t, W, H);
          } else {
            drawViewfinderReticle(c, mainStSc.x, mainStSc.y, stPx, stColor, 1.0);
          }
          hits.unshift({ x: mainStSc.x, y: mainStSc.y, r: max(20, stPx), n: mainNode, p: proj, station: true });
          drawTelemetryCard(c, mainStSc.x, mainStSc.y, stPx + 6, mainNode, W, H, {
            roleTag: "LEO-STATION",
            highlight: this.focus === mainNode.id || this.hover === mainNode.id,
            moonCount: moons.length,
          });
        },
      });
    }

    // 3) 所有子对话卫星（严格开普勒公转 ω ∝ r^(-3/2) + 各自真 3D 金属子空间站取景标注）
    moons.forEach((moon, mi) => {
      const orbitR = 7.2 + mi * 2.45;
      const tiltY = (mi % 2 === 0 ? 1 : -1) * (0.15 + (mi % 3) * 0.07);
      const speed = 2.4 / pow(orbitR, 1.5);
      const ang = this.t * speed + mi * (TAU / max(1, moons.length)) + 0.9;
      const mWorld = [cos(ang) * orbitR, sin(ang) * orbitR * tiltY, sin(ang) * orbitR];
      const mSc = project3D(cam, mWorld[0], mWorld[1], mWorld[2], W, H);
      if (!mSc || mSc.z > 1.0) return;

      const moonOccluded = mSc.w > mainSc.w && hypot(mSc.x - mainSc.x, mSc.y - mainSc.y) < heroR * 0.98;
      if (moonOccluded) return;

      if (!clean) {
        // 极细卫星轨道线与活跃委派通信定向脉冲
        const edgeActive = isActiveNode(moon) || isActiveNode(mainNode);
        if (edgeActive) {
          const bend = min(65, hypot(mSc.x - mainSc.x, mSc.y - mainSc.y) * 0.16);
          const mx = (mainSc.x + mSc.x) * 0.5;
          const my = (mainSc.y + mSc.y) * 0.5 - bend;
          c.save();
          c.beginPath();
          c.moveTo(mainSc.x, mainSc.y);
          c.quadraticCurveTo(mx, my, mSc.x, mSc.y);
          c.strokeStyle = "rgba(255, 206, 135, 0.42)";
          c.lineWidth = 0.9;
          c.setLineDash([4, 6]);
          c.stroke();
          c.setLineDash([]);
          const u = (this.t * 0.42) % 1;
          const inv = 1 - u;
          const px = inv * inv * mainSc.x + 2 * inv * u * mx + u * u * mSc.x;
          const py = inv * inv * mainSc.y + 2 * inv * u * my + u * u * mSc.y;
          c.fillStyle = "#fff5d6";
          c.beginPath();
          c.arc(px, py, 1.8, 0, TAU);
          c.fill();
          c.restore();
        }
      }

      const moonWorldR = 0.42 + (mi % 2) * 0.10;
      const moonR = max(8.0, mSc.scale * moonWorldR);
      drawables.push({
        depth: mSc.w,
        draw: () => {
          // WebGL2 启用时子卫星已由 GPU 真 3D 渲染（含真实月食），此处仅作 2D 降级与命中/取景标注
          if (!gpuHeroActive) {
            drawPlanet3D(c, mSc.x, mSc.y, clamp(moonR, 6.5, 22.0), moon, this.t + mi, this.focus === moon.id || this.hover === moon.id, {
              isMoon: true,
              moonIdx: mi,
            });
          } else if (this.focus === moon.id || this.hover === moon.id) {
            drawViewfinderReticle(c, mSc.x, mSc.y, moonR + 6, "rgba(255, 214, 150, 0.82)", 0.95);
          }
          hits.unshift({ x: mSc.x, y: mSc.y, r: max(15, moonR + 4), n: moon, p: proj });

          if (!clean) {
            const msAng = this.t * 0.52 + mi * 2.1;
            const msWorld = [mWorld[0] + cos(msAng) * 1.15, mWorld[1] + 0.28, mWorld[2] + sin(msAng) * 1.15];
            const msSc = project3D(cam, msWorld[0], msWorld[1], msWorld[2], W, H);
            if (msSc && msSc.z <= 1.0) {
              if (!gpuHeroActive) {
                drawStation3D(c, cam, msWorld, 0.16, moon.context, this.t + mi * 0.9, W, H);
              } else {
                drawViewfinderReticle(c, msSc.x, msSc.y, clamp(msSc.scale * 0.34, 9, 20), "rgba(168, 212, 245, 0.52)", 0.8);
              }
              hits.unshift({ x: msSc.x, y: msSc.y, r: 16, n: moon, p: proj, station: true });
            }
            drawTelemetryCard(c, mSc.x, mSc.y, moonR + 8, moon, W, H, {
              roleTag: `SAT-${mi + 1}`,
              highlight: this.focus === moon.id || this.hover === moon.id,
            });
          }
        },
      });
    });

    drawables.sort((a, b) => b.depth - a.depth);
    for (const d of drawables) d.draw();

    this.hits = hits;
    this._updateBottomBar(proj, planetEntry, moons.length);
  }

  _updateBottomBar(proj, planetEntry, countHint = 0) {
    const creditEl = byId("credit");
    if (creditEl) {
      const attr = proj && this.observation ? PLATES[proj.type % PLATES.length].credit : "NASA, ESA, CSA, STScI (JWST)";
      if (creditEl.textContent !== attr) creditEl.textContent = attr;
    }

    const infoEl = byId("atlas-info");
    if (!infoEl) return;

    const hovNode = this.nodes.find((n) => n.id === this.hover);
    const hovProj = this.groups.find((p) => p.key === this.hover);
    let line;

    if (hovNode) {
      const cSum = (hovNode.tokens?.cache_read || 0) + (hovNode.tokens?.cache_write || 0);
      const ctxP = hovNode.context?.ratio != null ? `${Math.round(hovNode.context.ratio * 100)}%` : "未上报";
      const cVal = hovNode.cost?.reported ?? hovNode.cost?.estimated;
      const cCur = hovNode.cost?.reported != null ? hovNode.cost.reported_currency || "USD" : hovNode.cost?.currency || "USD";
      const cTxt = cVal != null ? formatCost(cVal, cCur) : "未定价";
      line = `${hovNode.agent_label} · ${hovNode.action_text}  |  上下文 ${ctxP}  ·  缓存 ${formatCompact(cSum)}  ·  消耗 ${formatCompact(hovNode.tokens?.total || 0)}  ·  花费 ${cTxt}`;
    } else if (this.level === "planet" && planetEntry) {
      const ecl = computeEclipseState(this.lastStationWorld, 3.25);
      const altKm = Math.round((Math.hypot(this.lastStationWorld[0], this.lastStationWorld[1], this.lastStationWorld[2]) - 3.25) * 310);
      const velKms = (7.68 * Math.sqrt(4.55 / max(3.6, Math.hypot(this.lastStationWorld[0], this.lastStationWorld[2])))).toFixed(2);
      const modeLbl = CAM_MODES[this.camModeIdx]?.label || "自由轨道";
      const timeLbl = TIME_SCALES[this.timeScaleIdx]?.label || "1×";
      line = `ALT ${altKm} km · VEL ${velKms} km/s · ${ecl} · Kp ${this.kpIndex.toFixed(1)}  |  视角 ${modeLbl} (1-5) · 流速 ${timeLbl} (T) · 右键/WASD漫游 · Backspace返回`;
    } else if (this.level === "galaxy" && proj) {
      line = `尺度 1:1 · 十万光年星系盘面 (kly)  |  ${proj.name} · ${countHint} 个主对话恒星系（共 ${proj.nodes.length} 对话）  ·  点击降临星球  ·  Backspace 返回宇宙`;
    } else if (hovProj) {
      const peakTxt = hovProj.peak
        ? `最高上下文 ${fmt(hovProj.peak.used)} / ${fmt(hovProj.peak.max)} (${hovProj.pct})`
        : "上下文未上报";
      line = `${hovProj.name}  /  ${GALAXY_TYPES[hovProj.type % GALAXY_TYPES.length]}  ·  ${hovProj.live.length} 活跃  ·  ${hovProj.count} 对话  ·  ${peakTxt}`;
    } else if (this.far) {
      line = "尺度 1:1 · 亿光年宇宙长城大尺度结构 (Mpc)  ·  左键 360° 环视  ·  点击项目星系跃迁进入";
    } else {
      line = "尺度 1:1 · 百万光年星系群宇宙总览 (Mpc)  ·  全局星系主位  ·  点击星系进入内部  ·  再点击星球进入行星-卫星近轨";
    }
    if (infoEl.textContent !== line) infoEl.textContent = line;
  }
}
