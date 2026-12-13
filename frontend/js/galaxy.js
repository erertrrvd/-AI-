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
  hashStr,
  makeRand,
  mat4LookAt,
  mat4Model,
  mat4Mul,
  mat4Perspective,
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

// 统一太阳主光源方向（用于 IMAX 变形太阳炫光 + GPU 行星光照 + 土星环精确本影）
const CINEMA_SUN_DIR = [-0.68, 0.34, 0.65];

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

/** 绘制紧凑清晰的四维遥测微卡（上下文 / 缓存 / 消耗 / 花费） */
function drawTelemetryCard(c, anchorX, anchorY, offsetY, node, W, H, { roleTag = "", highlight = false, moonCount = 0 } = {}) {
  const tokTotal = node.tokens?.total || 0;
  const cacheSum = (node.tokens?.cache_read || 0) + (node.tokens?.cache_write || 0);
  const ctxTxt = node.context?.ratio != null ? `CTX ${Math.round(node.context.ratio * 100)}%` : "CTX --";
  const cacheTxt = `缓存 ${formatCompact(cacheSum)}`;
  const tokTxt = `消耗 ${formatCompact(tokTotal)}`;
  const costNum = node.cost?.reported ?? node.cost?.estimated;
  const costCur = node.cost?.reported != null ? node.cost.reported_currency || "USD" : node.cost?.currency || "USD";
  const costTxt = costNum != null ? formatCost(costNum, costCur) : "--";

  const moonBadge = moonCount > 0 ? ` · ${moonCount}卫星` : "";
  const prefix = roleTag ? `[${roleTag}] ` : "";
  const line1 = `${prefix}${node.agent_label} · ${shortText(node.title || stateLabel(node.live_state), 13)}${moonBadge}`;
  const line2 = `${ctxTxt} · ${cacheTxt} · ${tokTxt} · ${costTxt}`;

  c.save();
  c.font = '600 10.5px "Segoe UI","Microsoft YaHei UI"';
  const w1 = c.measureText(line1).width;
  c.font = '10px "Cascadia Code", Consolas, monospace';
  const w2 = c.measureText(line2).width;
  const boxW = max(w1, w2) + 18;
  const boxH = 34;
  const bx = clamp(anchorX - boxW / 2, 10, W - boxW - 10);
  const by = clamp(anchorY - offsetY - boxH, 62, H - 104);

  c.fillStyle = "rgba(5, 12, 24, 0.86)";
  c.strokeStyle = highlight
    ? "rgba(255, 214, 150, 0.82)"
    : isActiveNode(node)
    ? "rgba(116, 240, 224, 0.58)"
    : "rgba(154, 196, 240, 0.28)";
  c.lineWidth = 1;
  c.beginPath();
  c.roundRect(bx, by, boxW, boxH, 7);
  c.fill();
  c.stroke();

  c.textAlign = "left";
  c.fillStyle = node.color || "#d2e8ff";
  c.font = '600 10.5px "Segoe UI","Microsoft YaHei UI"';
  c.fillText(line1, bx + 9, by + 13);

  c.fillStyle = "#b8d2ec";
  c.font = '10px "Cascadia Code", Consolas, monospace';
  c.fillText(line2, bx + 9, by + 27);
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
    this.warp = 0.9;
    this.targetCenter = [0, 0, 0];
    this.targetYaw = 0.22;
    this.targetPitch = 0.32;
    this.targetDist = 13.5;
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
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.target.matches("input,textarea,select")) {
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
      if (e.key.toLowerCase() === "h" || (e.key === "Escape" && document.body.classList.contains("clean"))) {
        toggleClean();
      }
    });

    const pick = (e) =>
      this.hits.find((h) =>
        h.w
          ? abs(e.clientX - h.x) < h.w && abs(e.clientY - h.y) < h.h
          : hypot(e.clientX - h.x, e.clientY - h.y) < h.r
      );

    let drag = null;
    this.isDragging = () => Boolean(drag);

    overlay.onpointerdown = (e) => {
      if (e.button !== 0) return;
      this.touring = false;
      overlay.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, yaw: this.targetYaw, pitch: this.targetPitch, moved: false };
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
        this.targetYaw = drag.yaw - dx * 0.0058;
        this.targetPitch = clamp(drag.pitch + dy * 0.0048, -1.35, 1.35);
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
    this.t += dt;
    const goalE = this.demo ? 0.92 : this.targetEnergy;
    this.energy += (goalE - this.energy) * (1 - exp(-dt * 2.5));
    this.warp *= exp(-dt * 3.2);

    if (this.pulseAmp > 0.01) {
      this.pulseRadius += dt * 0.72;
      this.pulseAmp *= exp(-dt * 1.15);
      if (this.pulseRadius > 1.5) this.pulseAmp = 0;
    } else if (this.demo) {
      this.pulseRadius = (this.t * 0.42) % 1.3;
      this.pulseAmp = 0.85;
    }

    if (this.spin && !this.isDragging()) {
      this.orbit += dt * (this.demo ? 0.22 : 0.14);
      this.targetYaw += dt * (this.far ? 0.06 : this.level === "planet" ? 0.055 : 0.038);
    }

    // 宇宙巡游模式（在宇宙总览各星系之间平滑飞掠）
    if (this.touring && this.universeLayout.length > 0) {
      const segSec = 10.0;
      const idx = Math.floor((this.t - this.depart) / segSec) % this.universeLayout.length;
      const phase = ((this.t - this.depart) % segSec) / segSec;
      const targetItem = this.universeLayout[idx];
      this.targetCenter = [...targetItem.pos];
      const baseD = targetItem.isMain ? 15.5 : 11.2;
      this.targetDist = baseD - sin(phase * PI) * 3.4;
      this.targetPitch = 0.34 + 0.16 * sin(phase * PI);
    }

    const damp = 1 - exp(-dt * (this.touring ? 1.8 : 4.8));
    this.camYaw += (this.targetYaw - this.camYaw) * damp;
    this.camPitch += (this.targetPitch - this.camPitch) * damp;
    this.camDist += (this.targetDist - this.camDist) * damp;
    for (let i = 0; i < 3; i++) {
      this.camTarget[i] += (this.targetCenter[i] - this.camTarget[i]) * damp;
    }
  }

  _buildCamera(width, height) {
    const aspect = width / max(1, height);
    // 虫洞跃迁与 Token 激波脉冲触发细微 IMAX 镜头冲击微震
    const shakeAmp = this.warp * 0.016 + this.pulseAmp * 0.004;
    const shakeYaw = shakeAmp * sin(this.t * 47.0);
    const shakePitch = shakeAmp * cos(this.t * 39.0);
    const breathPitch = this.camPitch + shakePitch + (this.spin ? 0.022 * sin(this.orbit * 0.9) : 0);
    const cp = cos(breathPitch), sp = sin(breathPitch);
    const cy = cos(this.camYaw + shakeYaw), sy = sin(this.camYaw + shakeYaw);

    const eye = [
      this.camTarget[0] + cp * sy * this.camDist,
      this.camTarget[1] + sp * this.camDist,
      this.camTarget[2] + cp * cy * this.camDist,
    ];

    const proj = mat4Perspective((46 * PI) / 180, aspect, 0.25, 240.0);
    const view = mat4LookAt(eye, this.camTarget, [0, 1, 0]);
    const vp = mat4Mul(proj, view);

    const camRight = [view[0], view[4], view[8]];
    const camUp = [view[1], view[5], view[9]];
    const camFwd = [-view[2], -view[6], -view[10]];

    return { eye, vp, camRight, camUp, camFwd, aspect };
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

    // 1) WebGL2 真 3D 动态宇宙与星系背景渲染
    if (this.gl && this.renderer) {
      const gl = this.gl;
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0.005, 0.010, 0.024, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      // 动态 360° JWST 超深场 + 船底座流动星云穹顶 + IMAX 变形太阳炫光 + 虫洞跃迁星轨
      this.renderer.drawSky(
        cam.camRight,
        cam.camUp,
        cam.camFwd,
        cam.aspect,
        this.t,
        this.energy,
        this.warp,
        CINEMA_SUN_DIR
      );

      const activeProj = this.groups.find((g) => g.key === this.activeProjectKey);
      const qualityGain = this.quality === "ultra" ? 0.68 : this.quality === "eco" ? 1.55 : 1.0;

      // 3D 影像融合层
      if (this.observation) {
        if (this.level === "universe") {
          for (const item of this.universeLayout) {
            const plate = PLATES[item.p.type % PLATES.length];
            if (!plate.image) continue;
            const rot = [item.rot[0], item.rot[1] + this.t * 0.032, item.rot[2]];
            const model = mat4Model(item.pos, rot, item.radius * 1.18);
            this.renderer.drawPlate3D(plate.image, cam.vp, model, item.isMain ? 0.56 : 0.42);
          }
        } else if (activeProj) {
          // 第 2 层星系内部 / 第 3 层星球近轨：把母星系铺展为浩瀚 3D 旋臂星盘背景
          const plate = PLATES[activeProj.type % PLATES.length];
          if (plate.image) {
            const rot = [0.22, this.t * 0.018, -0.08];
            const rad = this.level === "galaxy" ? 31.0 : 38.0;
            const pos = this.level === "galaxy" ? [0, -1.2, 0] : [0, -6.5, -18.0];
            this.renderer.drawPlate3D(
              plate.image,
              cam.vp,
              mat4Model(pos, rot, rad),
              this.level === "galaxy" ? 0.36 : 0.24
            );
          }
        }
      }

      this.renderer.beginStars(cam.vp, this.t, this.dpr);

      // 3D 穿梭星海
      const starMat = mat4Model([0, 0, 0], [0, this.t * 0.008, 0], 1.0);
      this.renderer.drawStarBatch(this.renderer.starOffset, this.renderer.starCount, starMat, 0.94);

      if (this.level === "universe") {
        // 第 1 层：宇宙长城 + 24 座远景星系 + 全部项目星系
        const webMat = mat4Model([0, 0, 0], [0.12, this.t * 0.012, -0.08], 1.15);
        this.renderer.drawStarBatch(this.renderer.webOffset, this.renderer.webCount, webMat, this.far ? 1.55 : 0.52);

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
          const model = mat4Model(item.pos, item.rot, item.radius);
          const liveBoost = item.p.live.length > 0 ? 1.25 : 1.0;
          const bright = qualityGain * liveBoost * (item.isMain ? 1.18 : 0.96) * (this.observation ? 0.88 : 1.18);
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
      } else if (activeProj) {
        // 第 2 层 / 第 3 层：置身浩瀚母星系内部，粒子星盘宏大旋转
        const typeIdx = activeProj.type % GALAXY_TYPES.length;
        const gPos = this.level === "galaxy" ? [0, -1.2, 0] : [0, -6.5, -18.0];
        const gRad = this.level === "galaxy" ? 28.0 : 34.0;
        const gModel = mat4Model(gPos, [0.22, this.t * 0.012, -0.08], gRad);
        this.renderer.drawStarBatch(
          this.renderer.offsets[typeIdx],
          this.renderer.counts[typeIdx],
          gModel,
          qualityGain * (this.level === "galaxy" ? 0.72 : 0.48),
          this.pulseRadius,
          this.pulseAmp
        );
      }

      this.renderer.endStars();

      // 《星际穿越》卡冈图雅黑洞实时引力透镜光线追踪（三层均呈现震撼时空奇点）
      if (this.level === "universe") {
        // 宇宙总览：卡冈图雅超大质量黑洞坐镇全局星系中心，弯曲周围星光并点燃炽热吸积盘
        this.renderer.drawGargantua(cam, this.t, [0, 0, 0], this.far ? 1.32 : 0.72, this.energy, this.pulseAmp, 0.96);
      } else if (this.level === "galaxy") {
        // 星系内部：超大质量银心黑洞在星系中心咆哮，百余对话星球环绕公转
        this.renderer.drawGargantua(cam, this.t, [0, -0.6, 0], 0.86, this.energy, this.pulseAmp, 0.95);
      } else if (this.level === "planet") {
        // 星球近轨：卡冈图雅黑洞悬于深空地平线远方（经典《星际穿越》构图）
        this.renderer.drawGargantua(cam, this.t, [14.8, 4.2, -26.5], 2.55, this.energy, this.pulseAmp, 0.96);

        // 《流浪地球2》级真 3D GPU 巨行星 + 万丈行星发动机重聚变蓝色光柱 + 精确本影土星环
        if (activeProj) {
          const { roots } = buildProjectTree(activeProj, this.edges);
          const planetEntry = roots.find((r) => r.root.id === this.activePlanetRootId) || roots[0];
          const mainNode = planetEntry?.root;
          if (mainNode) {
            const pal = PLANET_PALETTES[mainNode.agent_id] || PLANET_PALETTES.default;
            const hot = isActiveNode(mainNode) || (planetEntry.moons || []).some(isActiveNode);
            const enginePower = this.demo
              ? 1.15
              : hot
              ? 1.05 + this.pulseAmp * 0.35
              : 0.62 + this.energy * 0.35;
            this.renderer.drawHeroPlanet3D(cam, this.t, {
              pos: [0, 0, 0],
              radius: 2.75,
              sunDir: CINEMA_SUN_DIR,
              colorLit: hexToRgb01(pal.lit, [0.86, 0.92, 0.98]),
              colorMid: hexToRgb01(pal.mid, [0.24, 0.48, 0.72]),
              atmoCol: mainNode.agent_id === "antigravity" ? [0.46, 0.62, 1.0] : [0.24, 0.68, 1.0],
              ringCol: [0.84, 0.80, 0.72],
              hasRing: true,
              enginePower,
              seed: (hashStr(mainNode.id) % 1000) * 0.01,
            });
          }
        }
      }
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

  // ==================== Level 1：宇宙总览 Overlay ====================
  _renderUniverseOverlay(c, cam, W, H, clean) {
    const vp = cam.vp;
    const hits = [];
    const projProjects = new Map();

    const sortedItems = this.universeLayout
      .map((item) => ({ item, sc: project3D(vp, item.pos[0], item.pos[1], item.pos[2], W, H) }))
      .filter((x) => x.sc && x.sc.z <= 1.0)
      .sort((a, b) => b.sc.w - a.sc.w);

    for (const { item, sc } of sortedItems) {
      const { p, pos, radius, isMain } = item;
      const screenR = clamp(sc.scale * radius * 0.42, 22, 250);
      projProjects.set(p.key, { x: sc.x, y: sc.y, r: screenR, item });

      if (p.live.length > 0) {
        drawGlow(c, sc.x, sc.y, screenR * 0.34, "rgba(130, 236, 255, 0.24)");
      }

      const orbitAng = this.t * (0.28 + (p.index % 3) * 0.05) + p.index * 1.45;
      const orbitR = radius * 1.15;
      const stWorld = [
        pos[0] + cos(orbitAng) * orbitR,
        pos[1] + sin(orbitAng) * orbitR * 0.32 + radius * 0.14,
        pos[2] + sin(orbitAng) * orbitR * 0.85,
      ];

      if (!clean) {
        c.save();
        c.beginPath();
        let oStart = false;
        for (let k = 0; k <= 36; k++) {
          const a = (k / 36) * TAU;
          const op = project3D(
            vp,
            pos[0] + cos(a) * orbitR,
            pos[1] + sin(a) * orbitR * 0.32 + radius * 0.14,
            pos[2] + sin(a) * orbitR * 0.85,
            W,
            H
          );
          if (!op) continue;
          if (!oStart) {
            c.moveTo(op.x, op.y);
            oStart = true;
          } else c.lineTo(op.x, op.y);
        }
        c.strokeStyle = isMain ? "rgba(164, 210, 255, 0.16)" : "rgba(164, 210, 255, 0.09)";
        c.lineWidth = 1;
        c.stroke();
        c.restore();

        const stHit = drawStation3D(c, vp, stWorld, isMain ? 0.28 : 0.20, p.peak, this.t, W, H);
        if (stHit) {
          hits.unshift({ x: stHit.x, y: stHit.y, r: stHit.r, p, station: true });
        }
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

        c.fillStyle = isMain ? "rgba(6, 14, 28, 0.86)" : "rgba(6, 13, 25, 0.74)";
        c.strokeStyle = this.hover === p.key ? "rgba(255, 214, 150, 0.72)" : isMain ? "rgba(164, 214, 255, 0.42)" : "rgba(164, 214, 255, 0.18)";
        c.lineWidth = 1;
        c.beginPath();
        c.roundRect(tx - pillW / 2, finalY - pillH / 2, pillW, pillH, 999);
        c.fill();
        c.stroke();

        c.fillStyle = p.live.length > 0 ? "#61f5c7" : "#6e82a3";
        c.beginPath();
        c.arc(tx - pillW / 2 + 12, finalY, 3.2, 0, TAU);
        c.fill();

        c.textBaseline = "middle";
        c.fillStyle = "#edf5ff";
        c.textAlign = "left";
        c.fillText(label, tx - pillW / 2 + 21, finalY + 0.5);
        c.fillStyle = statusColor;
        c.textAlign = "right";
        c.fillText(suffix, tx + pillW / 2 - 11, finalY + 0.5);
        c.textBaseline = "alphabetic";

        hits.unshift({ x: tx, y: finalY, w: pillW / 2, h: pillH / 2 + 2, p });
      }
    }

    this.hits = hits;
    this._updateBottomBar(null, null);
  }

  // ==================== Level 2：项目星系内部（100+ 主对话星球浩瀚总览） ====================
  _renderGalaxyOverlay(c, cam, W, H, clean) {
    const vp = cam.vp;
    const hits = [];
    const proj = this.groups.find((g) => g.key === this.activeProjectKey);
    if (!proj) return;

    const { roots } = buildProjectTree(proj, this.edges);
    const planets = buildGalaxyPlanetsLayout(roots);

    // 投影所有主对话星球并按深度排序（支持 100+ 星球流畅 3D 遮挡）
    const projected = planets
      .map((entry, idx) => {
        const ang = entry.baseAngle + this.t * entry.speed;
        const wp = [cos(ang) * entry.orbitR, entry.baseY + sin(ang * 2) * 0.45, sin(ang) * entry.orbitR];
        const sc = project3D(vp, wp[0], wp[1], wp[2], W, H);
        return { entry, idx, wp, sc };
      })
      .filter((x) => x.sc && x.sc.z <= 1.0)
      .sort((a, b) => b.sc.w - a.sc.w);

    const cardBudget = projected.length > 24 ? 10 : 18;
    const labelOccupied = [];

    for (const { entry, idx, wp, sc } of projected) {
      const node = entry.root;
      const moons = entry.moons;
      const hot = isActiveNode(node) || moons.some(isActiveNode);
      const hov = this.hover === node.id;
      const sel = this.focus === node.id;

      const tokTotal = node.tokens?.total || 0;
      const sizeBoost = tokTotal > 5_000_000 ? 1.28 : tokTotal > 500_000 ? 1.12 : 1.0;
      const planetR = clamp(sc.scale * 0.26 * sizeBoost, hot || hov ? 5.2 : 3.2, 15);

      if (!clean) {
        // 1) 绘制主对话 3D 星球
        drawPlanet3D(c, sc.x, sc.y, planetR, node, this.t, sel || hov);
        hits.unshift({ x: sc.x, y: sc.y, r: max(13, planetR + 5), n: node, p: proj });

        // 2) 在星系总览中用微型环绕卫星点示意该主对话拥有的子对话卫星（如土卫六）
        moons.forEach((m, mi) => {
          const ma = this.t * 0.75 + mi * (TAU / max(1, moons.length));
          const mr = 1.15 + (mi % 2) * 0.38;
          const msc = project3D(vp, wp[0] + cos(ma) * mr, wp[1] + sin(ma) * 0.28, wp[2] + sin(ma) * mr, W, H);
          if (msc && msc.z <= 1.0) {
            const mHot = isActiveNode(m);
            c.fillStyle = mHot ? "#7ef8e4" : "#ffd28a";
            c.beginPath();
            c.arc(msc.x, msc.y, mHot ? 3.2 : 2.1, 0, TAU);
            c.fill();
          }
        });

        // 3) 绘制主对话专属真实 NASA 空间站（前排/活跃/悬停/有子卫星的主星球清晰显示）
        const showStation = hot || hov || sel || moons.length > 0 || idx < 18;
        if (showStation) {
          const stAng = this.t * 0.52 + idx * 1.3;
          const stR = 1.35;
          const stWorld = [wp[0] + cos(stAng) * stR, wp[1] + 0.32, wp[2] + sin(stAng) * stR];
          const cacheSum = (node.tokens?.cache_read || 0) + (node.tokens?.cache_write || 0);
          const cacheRatio = tokTotal > 0 ? clamp(cacheSum / tokTotal, 0, 1) : 0;
          const stHit = drawStation3D(
            c,
            vp,
            stWorld,
            0.15,
            node.context?.ratio != null ? node.context : null,
            this.t + idx,
            W,
            H,
            cacheRatio
          );
          if (stHit) {
            c.save();
            c.strokeStyle = "rgba(130, 220, 255, 0.22)";
            c.lineWidth = 0.75;
            c.beginPath();
            c.moveTo(sc.x, sc.y);
            c.lineTo(stHit.x, stHit.y);
            c.stroke();
            c.restore();
            hits.unshift({ x: stHit.x, y: stHit.y, r: max(12, stHit.r * 0.8), n: node, p: proj, station: true });
          }
        }

        // 4) 防重叠绘制四维遥测微卡（优先活跃、悬停、近景星球，保证 100+ 星球时画面依然清爽）
        const wantCard = hot || hov || sel || labelOccupied.length < cardBudget;
        if (wantCard && sc.x > 60 && sc.x < W - 60 && sc.y > 70 && sc.y < H - 100) {
          const overlaps = labelOccupied.some((b) => abs(sc.x - b.x) < 165 && abs(sc.y - b.y) < 44);
          if (!overlaps || hov || sel) {
            labelOccupied.push({ x: sc.x, y: sc.y });
            drawTelemetryCard(c, sc.x, sc.y, planetR + 10, node, W, H, {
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

  // ==================== Level 3：主对话星球行星系生态（主星球 + 子对话卫星 + 各自空间站） ====================
  _renderPlanetOverlay(c, cam, W, H, clean) {
    const vp = cam.vp;
    const hits = [];
    const proj = this.groups.find((g) => g.key === this.activeProjectKey);
    if (!proj) return;

    const { roots } = buildProjectTree(proj, this.edges);
    const planetEntry = roots.find((r) => r.root.id === this.activePlanetRootId) || roots[0];
    if (!planetEntry) return;

    const mainNode = planetEntry.root;
    const moons = planetEntry.moons;
    const mainPos = [0, 0, 0];
    const mainSc = project3D(vp, 0, 0, 0, W, H);
    if (!mainSc) return;

    const heroR = clamp(mainSc.scale * 2.55, 58, 152);
    const gpuHeroActive = Boolean(this.gl && this.renderer);
    const planetSeed = (hashStr(mainNode.id) % 1000) * 0.01;
    const hotPlanet = isActiveNode(mainNode) || moons.some(isActiveNode) || this.demo;

    // 0) 电影前景漂浮微尘（增强近轨巨物压迫感）
    c.save();
    for (const d of ORBITAL_DUST) {
      const dx = d.x + sin(this.t * d.speed + d.phase) * 1.4;
      const dy = d.y + cos(this.t * d.speed * 0.8 + d.phase) * 0.9;
      const dz = d.z + cos(this.t * d.speed * 0.6 + d.phase) * 1.4;
      const ds = project3D(vp, dx, dy, dz, W, H);
      if (!ds || ds.z > 1 || ds.w > 24) continue;
      const a = clamp((1 - ds.w / 24) * 0.42, 0.04, 0.42);
      c.fillStyle = `rgba(218, 236, 255, ${a.toFixed(3)})`;
      c.beginPath();
      c.arc(ds.x, ds.y, d.size, 0, TAU);
      c.fill();
    }
    c.restore();

    // 收集所有要按深度排序绘制的对象（主星球/太空电梯、主空间站、子卫星、子空间站）
    const drawables = [];

    // 1) 主对话巨行星（WebGL2 启用时由 GPU 实时光线追踪渲染，此处绘制《流浪地球2》3D 太空电梯与命中区）
    drawables.push({
      depth: mainSc.w,
      draw: () => {
        if (!gpuHeroActive) {
          drawPlanet3D(c, mainSc.x, mainSc.y, heroR, mainNode, this.t, this.focus === mainNode.id, {
            forceHero: true,
          });
        } else {
          // 太空电梯（从 2.75 半径星球赤道直插同步轨道端站 + 往返发光轿厢）
          drawSpaceElevator3D(c, vp, 2.75, this.t, planetSeed, W, H, hotPlanet ? 1.35 : 0.75);
          if (mainNode.live_state === "waiting_permission") {
            const pulse = heroR * 1.18 + sin(this.t * 5.2) * 3.0;
            c.strokeStyle = "rgba(255, 193, 94, 0.88)";
            c.lineWidth = 1.6;
            c.beginPath();
            c.arc(mainSc.x, mainSc.y, pulse, 0, TAU);
            c.stroke();
          }
        }
        hits.unshift({ x: mainSc.x, y: mainSc.y, r: heroR * 0.92, n: mainNode, p: proj });
      },
    });

    // 2) 主对话专属近轨真实比例 NASA 实拍空间站（紧贴低行星轨道 LEO）
    const mainStAng = this.t * 0.28 + 0.6;
    const mainStR = 3.85;
    const mainStWorld = [cos(mainStAng) * mainStR, sin(mainStAng) * 0.72 + 0.95, sin(mainStAng) * mainStR];
    const mainStSc = project3D(vp, mainStWorld[0], mainStWorld[1], mainStWorld[2], W, H);
    const mainTok = mainNode.tokens?.total || 0;
    const mainCache = (mainNode.tokens?.cache_read || 0) + (mainNode.tokens?.cache_write || 0);
    const mainCacheRatio = mainTok > 0 ? clamp(mainCache / mainTok, 0, 1) : 0;

    if (!clean && mainStSc) {
      drawables.push({
        depth: mainStSc.w,
        draw: () => {
          // 极细近轨轨道线
          c.save();
          c.beginPath();
          let sStart = false;
          for (let k = 0; k <= 40; k++) {
            const a = (k / 40) * TAU;
            const op = project3D(vp, cos(a) * mainStR, sin(a) * 0.72 + 0.95, sin(a) * mainStR, W, H);
            if (!op) continue;
            if (!sStart) { c.moveTo(op.x, op.y); sStart = true; }
            else c.lineTo(op.x, op.y);
          }
          c.strokeStyle = "rgba(180, 212, 245, 0.14)";
          c.lineWidth = 0.8;
          c.stroke();
          c.restore();

          const stHit = drawStation3D(
            c,
            vp,
            mainStWorld,
            0.34,
            mainNode.context?.ratio != null ? mainNode.context : null,
            this.t,
            W,
            H,
            mainCacheRatio
          );
          if (stHit) {
            c.save();
            c.strokeStyle = "rgba(180, 220, 255, 0.22)";
            c.lineWidth = 0.75;
            c.beginPath();
            c.moveTo(mainSc.x, mainSc.y);
            c.lineTo(stHit.x, stHit.y);
            c.stroke();
            c.restore();

            hits.unshift({ x: stHit.x, y: stHit.y, r: max(18, stHit.r), n: mainNode, p: proj, station: true });
            drawTelemetryCard(c, stHit.x, stHit.y, stHit.r * 0.85 + 8, mainNode, W, H, {
              roleTag: "近轨空间站",
              highlight: this.focus === mainNode.id || this.hover === mainNode.id,
              moonCount: moons.length,
            });
          }
        },
      });
    }

    // 3) 所有子对话卫星（按真实土卫六/土星 1:12~1:16 比例）+ 每颗子卫星专属小比例 NASA 实拍空间站
    moons.forEach((moon, mi) => {
      const orbitR = 6.8 + mi * 2.55;
      const tiltY = (mi % 2 === 0 ? 1 : -1) * (0.16 + (mi % 3) * 0.08);
      const speed = 0.18 / (1 + mi * 0.25);
      const ang = this.t * speed + mi * (TAU / max(1, moons.length)) + 0.9;
      const mWorld = [cos(ang) * orbitR, sin(ang) * orbitR * tiltY, sin(ang) * orbitR];
      const mSc = project3D(vp, mWorld[0], mWorld[1], mWorld[2], W, H);
      if (!mSc || mSc.z > 1.0) return;

      // 绘制极细真实 3D 卫星公转轨道线
      if (!clean) {
        c.save();
        c.beginPath();
        let mStart = false;
        for (let k = 0; k <= 48; k++) {
          const a = (k / 48) * TAU;
          const op = project3D(vp, cos(a) * orbitR, sin(a) * orbitR * tiltY, sin(a) * orbitR, W, H);
          if (!op) continue;
          if (!mStart) { c.moveTo(op.x, op.y); mStart = true; }
          else c.lineTo(op.x, op.y);
        }
        c.strokeStyle = isActiveNode(moon) ? "rgba(255, 214, 150, 0.26)" : "rgba(180, 206, 238, 0.11)";
        c.lineWidth = 0.85;
        c.stroke();
        c.restore();

        // 主星球 ↔ 子卫星 3D 协作细光轨与流动光子
        const edgeActive = isActiveNode(moon) || isActiveNode(mainNode);
        const bend = min(75, hypot(mSc.x - mainSc.x, mSc.y - mainSc.y) * 0.2);
        const mx = (mainSc.x + mSc.x) * 0.5;
        const my = (mainSc.y + mSc.y) * 0.5 - bend;
        c.save();
        c.beginPath();
        c.moveTo(mainSc.x, mainSc.y);
        c.quadraticCurveTo(mx, my, mSc.x, mSc.y);
        c.strokeStyle = edgeActive ? "rgba(255, 206, 135, 0.65)" : "rgba(154, 198, 255, 0.20)";
        c.lineWidth = edgeActive ? 1.2 : 0.8;
        c.stroke();
        if (edgeActive) {
          for (let k = 0; k < 2; k++) {
            const u = (this.t * 0.36 + k * 0.5) % 1;
            const inv = 1 - u;
            const px = inv * inv * mainSc.x + 2 * inv * u * mx + u * u * mSc.x;
            const py = inv * inv * mainSc.y + 2 * inv * u * my + u * u * mSc.y;
            drawGlow(c, px, py, 7, "rgba(255, 204, 120, 0.82)");
            c.fillStyle = "#fff9dc";
            c.beginPath();
            c.arc(px, py, 1.8, 0, TAU);
            c.fill();
          }
        }
        c.restore();
      }

      // 真实小比例卫星（如土卫六相对土星的真实优雅尺度）
      const moonR = clamp(mSc.scale * 0.30, 6.5, 16.5);
      const mTok = moon.tokens?.total || 0;
      const mCache = (moon.tokens?.cache_read || 0) + (moon.tokens?.cache_write || 0);
      const mCacheRatio = mTok > 0 ? clamp(mCache / mTok, 0, 1) : 0;

      // 子卫星本体 + 子卫星专属真实小比例 NASA 实拍空间站
      drawables.push({
        depth: mSc.w,
        draw: () => {
          drawPlanet3D(c, mSc.x, mSc.y, moonR, moon, this.t + mi, this.focus === moon.id || this.hover === moon.id, {
            isMoon: true,
            moonIdx: mi,
          });
          hits.unshift({ x: mSc.x, y: mSc.y, r: max(14, moonR + 4), n: moon, p: proj });

          if (!clean) {
            const msAng = this.t * 0.58 + mi * 2.1;
            const msR = 1.15;
            const msWorld = [mWorld[0] + cos(msAng) * msR, mWorld[1] + 0.28, mWorld[2] + sin(msAng) * msR];
            const msHit = drawStation3D(
              c,
              vp,
              msWorld,
              0.16,
              moon.context?.ratio != null ? moon.context : null,
              this.t + mi * 0.9,
              W,
              H,
              mCacheRatio
            );
            if (msHit) {
              c.save();
              c.strokeStyle = "rgba(180, 218, 250, 0.20)";
              c.lineWidth = 0.7;
              c.beginPath();
              c.moveTo(mSc.x, mSc.y);
              c.lineTo(msHit.x, msHit.y);
              c.stroke();
              c.restore();
              hits.unshift({ x: msHit.x, y: msHit.y, r: max(14, msHit.r), n: moon, p: proj, station: true });
            }
            drawTelemetryCard(c, mSc.x, mSc.y, moonR + 10, moon, W, H, {
              roleTag: `子卫星 ${mi + 1}`,
              highlight: this.focus === moon.id || this.hover === moon.id,
            });
          }
        },
      });
    });

    // 严格按 3D 远近深度绘制，实现真实行星遮挡与卫星穿行环绕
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
      line = `尺度 1:1 · 行星-卫星-近轨空间站 (km)  |  主星球 ${planetEntry.root.agent_label} · 环绕 ${countHint} 颗子卫星  ·  滚轮可贴近观察空间站  ·  Backspace 返回星系`;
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
