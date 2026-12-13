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

// 不同 AI / 卫星对应的真实行星大气与地貌配色
const PLANET_PALETTES = {
  antigravity: {
    lit: "#dfd0ff",
    mid: "#6e52c9",
    dark: "#130d2b",
    band: "rgba(186, 232, 255, 0.28)",
    atmo: "rgba(173, 145, 255, 0.78)",
    ring: "rgba(196, 178, 255, 0.55)",
  },
  codex: {
    lit: "#d2f3ff",
    mid: "#2b78c7",
    dark: "#08172e",
    band: "rgba(196, 244, 255, 0.30)",
    atmo: "rgba(88, 203, 255, 0.80)",
    ring: "rgba(176, 230, 255, 0.58)",
  },
  kimi_code: {
    lit: "#f5f9fd",
    mid: "#7d92ab",
    dark: "#141c28",
    band: "rgba(255, 255, 255, 0.24)",
    atmo: "rgba(216, 234, 252, 0.65)",
    ring: "rgba(220, 232, 245, 0.48)",
  },
  deepseek_harness: {
    lit: "#b6cdff",
    mid: "#294ab8",
    dark: "#09102b",
    band: "rgba(255, 198, 134, 0.26)",
    atmo: "rgba(100, 134, 255, 0.78)",
    ring: "rgba(164, 192, 255, 0.52)",
  },
  // 土卫六 Titan 风格（用于子卫星多地貌变化）
  titan: {
    lit: "#ffe4a8",
    mid: "#c9853b",
    dark: "#261407",
    band: "rgba(255, 218, 150, 0.30)",
    atmo: "rgba(255, 196, 108, 0.78)",
    ring: "rgba(255, 214, 148, 0.45)",
  },
  default: {
    lit: "#d0f8f0",
    mid: "#2e8b89",
    dark: "#081c22",
    band: "rgba(214, 255, 246, 0.25)",
    atmo: "rgba(120, 238, 224, 0.72)",
    ring: "rgba(164, 244, 237, 0.50)",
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
    layout.push({
      p,
      isMain: false,
      pos,
      rot: [baseTilt[0] + (h - 0.5) * 0.25, baseTilt[1] + h * 1.4, baseTilt[2]],
      radius: 3.35,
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
 * 绘制真实 3D 质感行星 / 卫星（支持巨行星近轨高精度卡西尼缝土星环、多层风暴云带、大气散射）
 */
function drawPlanet3D(c, px, py, radius, node, time, isSelected, { forceHero = false, isMoon = false, moonIdx = 0 } = {}) {
  let pal = PLANET_PALETTES[node.agent_id] || PLANET_PALETTES.default;
  if (isMoon && moonIdx % 2 === 1 && node.agent_id === "codex") {
    pal = PLANET_PALETTES.titan; // 土卫六 Titan 琥珀金大气风格
  }

  const hot = isActiveNode(node);
  const hasRing = forceHero || (!isMoon && ((node.tokens?.total || 0) >= 1_000_000 || hot));
  const tilt = forceHero ? -0.26 : ((hashStr(node.id) % 100) / 100 - 0.5) * 0.7 - 0.25;

  c.save();
  c.translate(px, py);

  // 1) 后半段多层卡西尼缝土星级行星冰尘环
  if (hasRing && radius >= 5.5) {
    c.save();
    c.rotate(tilt);
    const rings = forceHero
      ? [
          { rx: 2.38, ry: 0.62, w: radius * 0.22, a: 0.34 },
          { rx: 1.96, ry: 0.50, w: radius * 0.16, a: 0.55 },
          { rx: 1.62, ry: 0.41, w: radius * 0.10, a: 0.38 },
        ]
      : [{ rx: 1.95, ry: 0.52, w: max(1.2, radius * 0.16), a: hot ? 0.50 : 0.28 }];
    for (const rg of rings) {
      c.beginPath();
      c.ellipse(0, 0, radius * rg.rx, radius * rg.ry, 0, PI, TAU);
      c.strokeStyle = pal.ring.replace(/0\.\d+\)$/, `${rg.a})`);
      c.lineWidth = rg.w;
      c.stroke();
    }
    c.restore();
  }

  // 2) 外层瑞利大气散射辉光
  drawGlow(
    c,
    0,
    0,
    radius * (forceHero ? 1.85 : hot ? 2.3 : 1.7),
    hot || forceHero ? pal.atmo : pal.atmo.replace(/0\.\d+\)$/, "0.32)")
  );

  // 3) 3D 球体本体（晨昏线受光 + 动态流转多云带 + 气旋风暴斑）
  c.save();
  c.beginPath();
  c.arc(0, 0, radius, 0, TAU);
  c.clip();

  const bodyGrad = c.createRadialGradient(
    -radius * 0.38,
    -radius * 0.34,
    radius * 0.06,
    radius * 0.16,
    radius * 0.16,
    radius * 1.28
  );
  bodyGrad.addColorStop(0, pal.lit);
  bodyGrad.addColorStop(0.42, pal.mid);
  bodyGrad.addColorStop(0.80, pal.dark);
  bodyGrad.addColorStop(1, "#02040b");
  c.fillStyle = bodyGrad;
  c.fillRect(-radius, -radius, radius * 2, radius * 2);

  if (radius >= 5.0) {
    c.rotate(tilt * 0.55);
    const drift = (time * (forceHero ? 0.06 : 0.11) + (hashStr(node.id) % 50)) % 1;
    const bandCount = forceHero ? 5 : 2;
    c.fillStyle = pal.band;
    for (let b = -bandCount; b <= bandCount; b++) {
      const by = (b / (bandCount + 0.6)) * radius * 0.92 + sin(time * 0.35 + b) * radius * 0.03;
      const bw = radius * (1.75 - abs(b / (bandCount + 1)) * 0.45);
      const bh = max(1.1, radius * (forceHero ? 0.075 : 0.12));
      c.beginPath();
      c.ellipse((drift - 0.5) * radius * 0.55, by, bw, bh, 0, 0, TAU);
      c.fill();
    }

    // 近轨巨行星增加标志性风暴气旋斑
    if (forceHero) {
      const sx = sin(time * 0.18) * radius * 0.42;
      const sy = radius * 0.24;
      c.fillStyle = "rgba(255, 226, 178, 0.22)";
      c.beginPath();
      c.ellipse(sx, sy, radius * 0.20, radius * 0.10, -0.1, 0, TAU);
      c.fill();
    }
  }

  // 右下真实夜面阴影 + 晨昏线亮大气边光
  const nightGrad = c.createRadialGradient(
    -radius * 0.42,
    -radius * 0.36,
    radius * 0.45,
    radius * 0.22,
    radius * 0.22,
    radius * 1.15
  );
  nightGrad.addColorStop(0, "transparent");
  nightGrad.addColorStop(0.7, "rgba(2, 5, 14, 0.28)");
  nightGrad.addColorStop(1, "rgba(1, 3, 10, 0.78)");
  c.fillStyle = nightGrad;
  c.fillRect(-radius, -radius, radius * 2, radius * 2);

  const rimGrad = c.createRadialGradient(0, 0, radius * 0.76, 0, 0, radius);
  rimGrad.addColorStop(0, "transparent");
  rimGrad.addColorStop(1, pal.atmo);
  c.fillStyle = rimGrad;
  c.fillRect(-radius, -radius, radius * 2, radius * 2);
  c.restore();

  // 4) 前半段行星冰尘环（横跨球体正面）
  if (hasRing && radius >= 5.5) {
    c.save();
    c.rotate(tilt);
    const rings = forceHero
      ? [
          { rx: 2.38, ry: 0.62, w: radius * 0.22, a: 0.48 },
          { rx: 1.96, ry: 0.50, w: radius * 0.16, a: 0.72 },
          { rx: 1.62, ry: 0.41, w: radius * 0.10, a: 0.52 },
        ]
      : [{ rx: 1.95, ry: 0.52, w: max(1.3, radius * 0.18), a: hot ? 0.68 : 0.40 }];
    for (const rg of rings) {
      c.beginPath();
      c.ellipse(0, 0, radius * rg.rx, radius * rg.ry, 0, 0, PI);
      c.strokeStyle = pal.ring.replace(/0\.\d+\)$/, `${rg.a})`);
      c.lineWidth = rg.w;
      c.stroke();
    }
    c.restore();
  }

  // 5) 待审批琥珀警示环 / 选中准星环
  if (node.live_state === "waiting_permission") {
    const pulse = radius * 1.48 + sin(time * 6) * 2.5;
    c.strokeStyle = "#ffc15e";
    c.lineWidth = 2.0;
    c.beginPath();
    c.arc(0, 0, pulse, 0, TAU);
    c.stroke();
  } else if (isSelected && !forceHero) {
    c.strokeStyle = "rgba(255, 224, 156, 0.85)";
    c.lineWidth = 1.3;
    c.setLineDash([4, 3]);
    c.beginPath();
    c.arc(0, 0, radius * 1.6 + 3, 0, TAU);
    c.stroke();
    c.setLineDash([]);
  }

  c.restore();
}

/**
 * 真实 NASA 国际空间站实拍图 + 3D 半透明全息双环遥测仪（外环 CTX% + 内环 Cache%）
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
      : "#68f4df";

  const pxScale = clamp(center.scale * unitSize, 10, 58);
  const drawW = pxScale * 2.55;
  const drawH = drawW * (358 / 640);
  const roll = -0.18 + 0.14 * sin(time * 0.35 + worldPos[0] * 0.5);

  c.save();
  c.translate(center.x, center.y);

  drawGlow(c, 0, 0, pxScale * 1.45, statusColor + "28");

  const ringR = pxScale * 1.18;
  c.beginPath();
  c.arc(0, 0, ringR, 0, TAU);
  c.strokeStyle = "rgba(156, 194, 232, 0.22)";
  c.lineWidth = max(1.4, pxScale * 0.065);
  c.stroke();

  if (peak && peak.ratio > 0.005) {
    c.beginPath();
    c.arc(0, 0, ringR, -PI * 0.5, -PI * 0.5 + TAU * clamp(peak.ratio, 0, 1));
    c.strokeStyle = statusColor;
    c.lineWidth = max(2.0, pxScale * 0.09);
    c.shadowBlur = 10;
    c.shadowColor = statusColor;
    c.stroke();
    c.shadowBlur = 0;
  }

  if (cacheRatio != null && cacheRatio > 0.01) {
    const innerR = ringR * 0.84;
    c.beginPath();
    c.arc(0, 0, innerR, -PI * 0.5, -PI * 0.5 + TAU * clamp(cacheRatio, 0, 1));
    c.strokeStyle = "rgba(98, 214, 255, 0.86)";
    c.lineWidth = max(1.3, pxScale * 0.06);
    c.stroke();
  }

  c.rotate(roll);
  if (stationImgReady) {
    c.drawImage(STATION_IMG, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
  } else {
    c.fillStyle = "#d8e8ff";
    c.fillRect(-drawW * 0.3, -2, drawW * 0.6, 4);
  }

  const strobe = sin(time * 4.8 + worldPos[0]) > 0.3 ? 0.95 : 0.25;
  c.fillStyle = statusColor;
  c.globalAlpha = strobe;
  c.beginPath();
  c.arc(0, -drawH * 0.18, max(1.6, pxScale * 0.075), 0, TAU);
  c.fill();
  c.globalAlpha = 1;

  c.restore();
  return { x: center.x, y: center.y, r: clamp(ringR + 4, 18, 58), depth: center.w };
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
    const breathPitch = this.camPitch + (this.spin ? 0.022 * sin(this.orbit * 0.9) : 0);
    const cp = cos(breathPitch), sp = sin(breathPitch);
    const cy = cos(this.camYaw), sy = sin(this.camYaw);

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

      // 动态 360° JWST 超深场 + 船底座流动星云穹顶
      this.renderer.drawSky(cam.camRight, cam.camUp, cam.camFwd, cam.aspect, this.t, this.energy, this.warp);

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

        const stHit = drawStation3D(c, vp, stWorld, isMain ? 0.58 : 0.42, p.peak, this.t, W, H);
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
      const minY = 66, maxY = H - 92;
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
      const sizeBoost = tokTotal > 5_000_000 ? 1.32 : tokTotal > 500_000 ? 1.15 : 1.0;
      const planetR = clamp(sc.scale * 0.42 * sizeBoost, hot || hov ? 7.5 : 4.5, 26);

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
            0.24,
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

    const heroR = clamp(mainSc.scale * 2.15, 42, 128);

    // 收集所有要按深度排序绘制的对象（主星球、主空间站、子卫星、子空间站）
    const drawables = [];

    // 1) 主对话巨行星
    drawables.push({
      depth: mainSc.w,
      draw: () => {
        drawPlanet3D(c, mainSc.x, mainSc.y, heroR, mainNode, this.t, this.focus === mainNode.id, {
          forceHero: true,
        });
        hits.unshift({ x: mainSc.x, y: mainSc.y, r: heroR * 0.92, n: mainNode, p: proj });
      },
    });

    // 2) 主对话专属近轨巨型 NASA 实拍空间站
    const mainStAng = this.t * 0.32 + 0.6;
    const mainStR = 4.1;
    const mainStWorld = [cos(mainStAng) * mainStR, sin(mainStAng) * 0.9 + 1.15, sin(mainStAng) * mainStR];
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
            const op = project3D(vp, cos(a) * mainStR, sin(a) * 0.9 + 1.15, sin(a) * mainStR, W, H);
            if (!op) continue;
            if (!sStart) { c.moveTo(op.x, op.y); sStart = true; }
            else c.lineTo(op.x, op.y);
          }
          c.strokeStyle = "rgba(130, 224, 255, 0.22)";
          c.lineWidth = 1;
          c.stroke();
          c.restore();

          const stHit = drawStation3D(
            c,
            vp,
            mainStWorld,
            0.55,
            mainNode.context?.ratio != null ? mainNode.context : null,
            this.t,
            W,
            H,
            mainCacheRatio
          );
          if (stHit) {
            c.save();
            c.strokeStyle = "rgba(116, 240, 224, 0.34)";
            c.lineWidth = 1;
            c.setLineDash([3, 3]);
            c.beginPath();
            c.moveTo(mainSc.x, mainSc.y);
            c.lineTo(stHit.x, stHit.y);
            c.stroke();
            c.setLineDash([]);
            c.restore();

            hits.unshift({ x: stHit.x, y: stHit.y, r: stHit.r, n: mainNode, p: proj, station: true });
            drawTelemetryCard(c, stHit.x, stHit.y, stHit.r * 0.82 + 6, mainNode, W, H, {
              roleTag: "主星球空间站",
              highlight: this.focus === mainNode.id || this.hover === mainNode.id,
              moonCount: moons.length,
            });
          }
        },
      });
    }

    // 3) 所有子对话卫星（如土卫六 Titan）+ 每颗子卫星专属 NASA 实拍空间站 + 主↔子协作光轨
    moons.forEach((moon, mi) => {
      const orbitR = 6.2 + mi * 2.15;
      const tiltY = (mi % 2 === 0 ? 1 : -1) * (0.22 + (mi % 3) * 0.10);
      const speed = 0.22 / (1 + mi * 0.22);
      const ang = this.t * speed + mi * (TAU / max(1, moons.length)) + 0.9;
      const mWorld = [cos(ang) * orbitR, sin(ang) * orbitR * tiltY, sin(ang) * orbitR];
      const mSc = project3D(vp, mWorld[0], mWorld[1], mWorld[2], W, H);
      if (!mSc || mSc.z > 1.0) return;

      // 绘制子卫星 3D 倾斜椭圆公转轨道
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
        c.strokeStyle = isActiveNode(moon) ? "rgba(255, 210, 138, 0.34)" : "rgba(164, 206, 248, 0.16)";
        c.lineWidth = 1;
        c.setLineDash([5, 4]);
        c.stroke();
        c.setLineDash([]);
        c.restore();

        // 主星球 ↔ 子卫星 3D 协作能量光轨与双向流动光子
        const edgeActive = isActiveNode(moon) || isActiveNode(mainNode);
        const bend = min(85, hypot(mSc.x - mainSc.x, mSc.y - mainSc.y) * 0.24);
        const mx = (mainSc.x + mSc.x) * 0.5;
        const my = (mainSc.y + mSc.y) * 0.5 - bend;
        c.save();
        c.beginPath();
        c.moveTo(mainSc.x, mainSc.y);
        c.quadraticCurveTo(mx, my, mSc.x, mSc.y);
        c.strokeStyle = edgeActive ? "rgba(255, 206, 135, 0.78)" : "rgba(154, 198, 255, 0.28)";
        c.lineWidth = edgeActive ? 1.5 : 1.0;
        c.stroke();
        if (edgeActive) {
          for (let k = 0; k < 3; k++) {
            const u = (this.t * 0.42 + k / 3) % 1;
            const inv = 1 - u;
            const px = inv * inv * mainSc.x + 2 * inv * u * mx + u * u * mSc.x;
            const py = inv * inv * mainSc.y + 2 * inv * u * my + u * u * mSc.y;
            drawGlow(c, px, py, 9, "rgba(255, 198, 104, 0.85)");
            c.fillStyle = "#fff9dc";
            c.beginPath();
            c.arc(px, py, 2.2, 0, TAU);
            c.fill();
          }
        }
        c.restore();
      }

      const moonR = clamp(mSc.scale * 0.62, 11, 30);
      const mTok = moon.tokens?.total || 0;
      const mCache = (moon.tokens?.cache_read || 0) + (moon.tokens?.cache_write || 0);
      const mCacheRatio = mTok > 0 ? clamp(mCache / mTok, 0, 1) : 0;

      // 子卫星本体 + 子卫星专属 NASA 实拍空间站
      drawables.push({
        depth: mSc.w,
        draw: () => {
          drawPlanet3D(c, mSc.x, mSc.y, moonR, moon, this.t + mi, this.focus === moon.id || this.hover === moon.id, {
            isMoon: true,
            moonIdx: mi,
          });
          hits.unshift({ x: mSc.x, y: mSc.y, r: max(14, moonR + 4), n: moon, p: proj });

          if (!clean) {
            const msAng = this.t * 0.65 + mi * 2.1;
            const msR = 1.65;
            const msWorld = [mWorld[0] + cos(msAng) * msR, mWorld[1] + 0.42, mWorld[2] + sin(msAng) * msR];
            const msHit = drawStation3D(
              c,
              vp,
              msWorld,
              0.36,
              moon.context?.ratio != null ? moon.context : null,
              this.t + mi * 0.9,
              W,
              H,
              mCacheRatio
            );
            if (msHit) {
              c.save();
              c.strokeStyle = "rgba(130, 224, 255, 0.28)";
              c.lineWidth = 0.85;
              c.beginPath();
              c.moveTo(mSc.x, mSc.y);
              c.lineTo(msHit.x, msHit.y);
              c.stroke();
              c.restore();
              hits.unshift({ x: msHit.x, y: msHit.y, r: msHit.r, n: moon, p: proj, station: true });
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
      line = `🪐 主星球：${planetEntry.root.agent_label} · ${shortText(planetEntry.root.title || "", 24)}  |  环绕 ${countHint} 颗子对话卫星  ·  每颗卫星配专属空间站  ·  按 Backspace 返回星系`;
    } else if (this.level === "galaxy" && proj) {
      line = `🌀 ${proj.name} 星系内部  |  ${countHint} 颗主对话星球（共 ${proj.nodes.length} 个对话）  ·  点击任意星球降临查看子对话卫星与空间站  ·  按 Backspace 返回宇宙`;
    } else if (hovProj) {
      const peakTxt = hovProj.peak
        ? `最高上下文 ${fmt(hovProj.peak.used)} / ${fmt(hovProj.peak.max)} (${hovProj.pct})`
        : "上下文未上报";
      line = `${hovProj.name}  /  ${GALAXY_TYPES[hovProj.type % GALAXY_TYPES.length]}  ·  ${hovProj.live.length} 活跃  ·  ${hovProj.count} 对话  ·  ${peakTxt}`;
    } else if (this.far) {
      line = "3D 宇宙长城大尺度结构 · 左键 360° 环视 · 点击任意项目星系跃迁进入";
    } else {
      line = "第 1 层 · 宇宙总览（全局主位） · 点击项目星系进入内部（支持 100+ 对话） · 再点击星球查看子卫星与空间站";
    }
    if (infoEl.textContent !== line) infoEl.textContent = line;
  }
}
