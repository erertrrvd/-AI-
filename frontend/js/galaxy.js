/**
 * 长城深空观测站 · DIMO NEXUS — 真 3D 宇宙纪录片舞台引擎
 *
 * - 全局（Global）星系稳居 3D 宇宙中心主位，其余项目星系以真 3D 坐标错落分布于后方与周边深空
 * - 真正 360° 自由 3D 阻尼相机 + 电影纪录片平滑飞掠运镜（巡游 / 聚焦 / 长城远景 / 沉浸观星）
 * - GPU 3D 深空星云穹顶 + 3D 穿梭星海 + 远景背景星系 + 3D 动态宇宙长城
 * - 真 3D 投影立体轨道空间站（实时展示各项目上下文最高占用率）
 * - 3D 跨星系与星系内 AI 协作光轨、流动光子与待审批琥珀警示环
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

const { sin, cos, PI, abs, min, max, hypot, exp, pow } = Math;
const TAU = PI * 2;
const clamp = (x, a, b) => min(b, max(a, x));
const isActiveNode = (n) =>
  ["working", "collaborating", "waiting_permission"].includes(n.live_state);
const byId = (id) => document.getElementById(id);
const fmt = (n) => Number(n || 0).toLocaleString("en-US");
const shortText = (v, l) => (v.length > l ? v.slice(0, l - 1) + "…" : v);

// 真实天文观测影像元数据（用于 3D 空间柔和融合层与署名）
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

// 每个星系形态的默认 3D 倾角（欧拉角 [rx, ry, rz]），保证从全局视角看各有优美立体姿态
const TYPE_TILTS = [
  [0.52, 0.15, -0.18], // M51 涡状（倾斜展臂）
  [0.42, -0.2, 0.24],  // 霍格蓝环
  [1.36, 0.25, -0.22], // M104 草帽（经典大倾角侧视）
  [0.64, -0.3, -0.35], // NGC 1300 棒旋
  [0.55, 0.4, 0.18],   // 斯蒂芬相互作用
  [0.48, 0.1, -0.15],  // NGC 7049 椭圆尘埃
  [0.38, -0.2, 0.32],  // Holmberg II 不规则
  [0.46, 0.2, -0.26],  // M101 风车
];

// 远景装饰背景星系（24 座不同形态深空星系，构建哈勃/JWST 超深场浩瀚宇宙纵深）
const BG_GALAXIES = (() => {
  const rand = makeRand(90210);
  return Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * TAU + rand() * 0.42;
    const dist = 32 + pow(rand(), 0.75) * 52;
    const y = (rand() - 0.5) * 42;
    return {
      type: i % GALAXY_TYPES.length,
      pos: [cos(a) * dist, y, sin(a) * dist - 8],
      rot: [(rand() - 0.5) * 2.4, rand() * TAU, (rand() - 0.5) * 1.6],
      scale: 1.2 + rand() * 2.6,
      bright: 0.16 + rand() * 0.22,
    };
  });
})();

/** 按项目汇总状态（保留隐私模式下的项目独立区分） */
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
 * 为全局主星系 + 周边/后方项目星系分配真实的 3D 世界坐标：
 * - 全局（Global）固定在世界中心 (0, 0, 0)，半径 6.0，占据宏大主位
 * - 其余项目分布在全局后方与四周的 3D 立体纵深弧带上（半径 14 ~ 25，带高低起伏与后景深度），
 *   无论从正面俯瞰还是 360° 环绕，都呈现清晰的层次感与纪录片景深
 */
function buildWorldLayout(groups) {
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

  // 预设优美的 3D 后方与周边立体方位角与纵深（从相机默认 +Z 朝 -Z 看去，负 Z 为深远后方）
  const slots = [
    { az: -2.45, dist: 15.8, y: 4.8 },   // 左后上方
    { az: -1.85, dist: 20.5, y: 6.2 },   // 正左后深空
    { az: -1.20, dist: 22.8, y: 4.2 },   // 正后偏右深空
    { az: -0.62, dist: 16.5, y: 3.4 },   // 右后侧
    { az: -2.85, dist: 14.5, y: -4.2 },  // 左前下侧
    { az: -0.25, dist: 15.2, y: -4.6 },  // 右前下侧
    { az: -1.55, dist: 19.2, y: -5.8 },  // 正后下方深空
    { az: 0.45, dist: 17.5, y: 5.5 },    // 右前上
    { az: 2.65, dist: 17.8, y: -2.2 },   // 左前侧
    { az: 1.55, dist: 21.0, y: 6.5 },    // 前方高空
  ];

  others.forEach((p, idx) => {
    let pos;
    if (idx < slots.length) {
      const s = slots[idx];
      pos = [cos(s.az) * s.dist, s.y, sin(s.az) * s.dist];
    } else {
      // 超出预设槽位时沿 3D 黄金螺旋球壳扩展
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

// ==================== 真 3D 立体轨道空间站绘制 ====================

function drawGlow(c, x, y, r, col) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, col);
  g.addColorStop(1, "transparent");
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fill();
}

// 不同 AI Agent 对应的真实 3D 行星大气与地貌配色方案
const PLANET_PALETTES = {
  antigravity: {
    lit: "#d7c8ff",
    mid: "#6e52c9",
    dark: "#130d2b",
    band: "rgba(186, 232, 255, 0.28)",
    atmo: "rgba(173, 145, 255, 0.72)",
  },
  codex: {
    lit: "#c8f0ff",
    mid: "#2b78c7",
    dark: "#08172e",
    band: "rgba(196, 244, 255, 0.30)",
    atmo: "rgba(88, 203, 255, 0.75)",
  },
  kimi_code: {
    lit: "#f2f7fc",
    mid: "#7d92ab",
    dark: "#141c28",
    band: "rgba(255, 255, 255, 0.24)",
    atmo: "rgba(216, 234, 252, 0.62)",
  },
  deepseek_harness: {
    lit: "#a9c4ff",
    mid: "#294ab8",
    dark: "#09102b",
    band: "rgba(255, 198, 134, 0.25)",
    atmo: "rgba(100, 134, 255, 0.74)",
  },
  default: {
    lit: "#c8f7ef",
    mid: "#2e8b89",
    dark: "#081c22",
    band: "rgba(214, 255, 246, 0.25)",
    atmo: "rgba(120, 238, 224, 0.68)",
  },
};

/**
 * 绘制真实 3D 质感对话星球：
 * - 球面昼夜明暗（来自星系银心方向的光照）+ 大气瑞利散射边缘辉光
 * - 动态缓慢流转的行星云带纹理
 * - 高消耗（>=1M Token）或活跃协作星球附带倾斜 3D 冰尘行星环
 */
function drawPlanet3D(c, px, py, radius, node, time, isSelected) {
  const pal = PLANET_PALETTES[node.agent_id] || PLANET_PALETTES.default;
  const hot = isActiveNode(node);
  const hasRing = (node.tokens?.total || 0) >= 1_000_000 || hot;
  const tilt = ((hashStr(node.id) % 100) / 100 - 0.5) * 0.7 - 0.28;

  c.save();
  c.translate(px, py);

  // 1) 后半段行星冰尘环（被球体遮挡的部分）
  if (hasRing && radius >= 5.5) {
    c.save();
    c.rotate(tilt);
    c.beginPath();
    c.ellipse(0, 0, radius * 1.95, radius * 0.52, 0, PI, TAU);
    c.strokeStyle = hot ? "rgba(182, 238, 255, 0.48)" : "rgba(185, 206, 236, 0.28)";
    c.lineWidth = max(1.2, radius * 0.16);
    c.stroke();
    c.restore();
  }

  // 2) 外层大气散射辉光
  drawGlow(c, 0, 0, radius * (hot ? 2.4 : 1.75), hot ? pal.atmo : pal.atmo.replace(/0\.\d+\)$/, "0.34)"));

  // 3) 球体本体（3D 偏心径向光照渐变：左上受光，右下深邃夜面）
  c.save();
  c.beginPath();
  c.arc(0, 0, radius, 0, TAU);
  c.clip();

  const bodyGrad = c.createRadialGradient(
    -radius * 0.38,
    -radius * 0.36,
    radius * 0.08,
    radius * 0.12,
    radius * 0.14,
    radius * 1.25
  );
  bodyGrad.addColorStop(0, pal.lit);
  bodyGrad.addColorStop(0.45, pal.mid);
  bodyGrad.addColorStop(0.84, pal.dark);
  bodyGrad.addColorStop(1, "#03060f");
  c.fillStyle = bodyGrad;
  c.fillRect(-radius, -radius, radius * 2, radius * 2);

  // 动态缓慢自转的行星云带
  if (radius >= 5.0) {
    c.rotate(tilt * 0.6);
    const drift = (time * 0.12 + (hashStr(node.id) % 50)) % 1;
    c.fillStyle = pal.band;
    for (let b = -2; b <= 2; b++) {
      const by = b * radius * 0.34 + sin(time * 0.4 + b) * radius * 0.04;
      const bw = radius * (1.7 - abs(b) * 0.24);
      const bh = max(1.1, radius * 0.13);
      c.beginPath();
      c.ellipse((drift - 0.5) * radius * 0.4, by, bw, bh, 0, 0, TAU);
      c.fill();
    }
  }

  // 晨昏线边缘大气边缘光（Rim Light）
  const rimGrad = c.createRadialGradient(0, 0, radius * 0.72, 0, 0, radius);
  rimGrad.addColorStop(0, "transparent");
  rimGrad.addColorStop(1, pal.atmo);
  c.fillStyle = rimGrad;
  c.fillRect(-radius, -radius, radius * 2, radius * 2);
  c.restore();

  // 4) 前半段行星冰尘环（横跨星球正面）
  if (hasRing && radius >= 5.5) {
    c.save();
    c.rotate(tilt);
    c.beginPath();
    c.ellipse(0, 0, radius * 1.95, radius * 0.52, 0, 0, PI);
    c.strokeStyle = hot ? "rgba(210, 246, 255, 0.68)" : "rgba(202, 220, 246, 0.40)";
    c.lineWidth = max(1.3, radius * 0.18);
    c.stroke();
    c.restore();
  }

  // 5) 待审批琥珀警示双环 / 选中准星环
  if (node.live_state === "waiting_permission") {
    const pulse = radius * 1.65 + sin(time * 6) * 2.2;
    c.strokeStyle = "#ffc15e";
    c.lineWidth = 1.8;
    c.beginPath();
    c.arc(0, 0, pulse, 0, TAU);
    c.stroke();
  } else if (isSelected) {
    c.strokeStyle = "rgba(255, 224, 156, 0.85)";
    c.lineWidth = 1.3;
    c.setLineDash([4, 3]);
    c.beginPath();
    c.arc(0, 0, radius * 1.65 + 3, 0, TAU);
    c.stroke();
    c.setLineDash([]);
  }

  c.restore();
}

/**
 * 《流浪地球2》领航员国际空间站（Navigator ISS）硬科幻 3D 立体渲染：
 * - 长轴重型模块化核心舱 + 顶部高增益深空通讯碟 + 红色航空障碍频闪灯
 * - 外层主重力环：3D 上下文容量全息状态槽（CTX%）
 * - 内层对转副环：3D 缓存占比能量槽（Cache / Total）
 * - 6 组重型双梁交叉轮辐桁架 + 对称散热/太阳翼 + 尾部重型核聚变推进尾焰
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

  // 整体缓慢姿态倾角（让重力环与中轴呈经典太空纪录片 3/4 俯视角）
  const baseYaw = time * 0.12 + worldPos[0] * 0.25;
  const basePitch = 0.58;
  const cy = cos(baseYaw), sy = sin(baseYaw);
  const cp = cos(basePitch), sp = sin(basePitch);

  const projLocal = (lx, ly, lz) => {
    const rx = lx * cy - lz * sy;
    const rz = lx * sy + lz * cy;
    const ry = ly * cp - rz * sp;
    const rz2 = ly * sp + rz * cp;
    return project3D(
      vp,
      worldPos[0] + rx * unitSize,
      worldPos[1] + ry * unitSize,
      worldPos[2] + rz2 * unitSize,
      width,
      height
    );
  };

  // 将绕中轴（Z 轴）自转的环形构件投影到屏幕
  const projRingPt = (radius, angle, zOffset) =>
    projLocal(cos(angle) * radius, sin(angle) * radius, zOffset);

  c.save();
  const pxScale = clamp(center.scale * unitSize, 6, 48);

  // 1) 柔和环境光晕
  drawGlow(c, center.x, center.y, pxScale * 1.9, statusColor + "26");

  // 2) 尾部重型核聚变多喷口推进发动机组 + 冰蓝电离等离子尾焰
  const engHub = projLocal(0, 0, -1.78);
  const flameTip = projLocal(0, 0, -2.55 - 0.18 * sin(time * 9.0 + worldPos[2]));
  if (engHub && flameTip) {
    // 主聚变尾焰柔和脉冲光锥
    const fGrad = c.createLinearGradient(engHub.x, engHub.y, flameTip.x, flameTip.y);
    fGrad.addColorStop(0, "rgba(185, 240, 255, 0.92)");
    fGrad.addColorStop(0.45, "rgba(76, 178, 255, 0.48)");
    fGrad.addColorStop(1, "rgba(40, 110, 255, 0)");
    c.strokeStyle = fGrad;
    c.lineWidth = max(2.2, pxScale * 0.26);
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(engHub.x, engHub.y);
    c.lineTo(flameTip.x, flameTip.y);
    c.stroke();

    // 4 具外围矢量姿态喷口微焰
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * TAU + PI * 0.25;
      const noz = projRingPt(0.32, a, -1.72);
      const tip = projRingPt(0.34, a, -2.15 - 0.08 * sin(time * 11 + k));
      if (noz && tip) {
        c.strokeStyle = "rgba(130, 215, 255, 0.65)";
        c.lineWidth = max(1.0, pxScale * 0.09);
        c.beginPath();
        c.moveTo(noz.x, noz.y);
        c.lineTo(tip.x, tip.y);
        c.stroke();
      }
    }
  }

  // 3) 轴向对称重型热辐射散热翼与太阳翼阵列（安装于后段中轴）
  for (const side of [-1, 1]) {
    const p1 = projLocal(side * 0.36, 0.0, -1.52);
    const p2 = projLocal(side * 1.95, 0.0, -1.52);
    const p3 = projLocal(side * 1.95, 0.0, -0.82);
    const p4 = projLocal(side * 0.36, 0.0, -0.82);
    if (p1 && p2 && p3 && p4) {
      const wGrad = c.createLinearGradient(p1.x, p1.y, p3.x, p3.y);
      wGrad.addColorStop(0, "rgba(128, 174, 232, 0.78)");
      wGrad.addColorStop(0.5, "rgba(22, 46, 86, 0.88)");
      wGrad.addColorStop(1, "rgba(12, 24, 48, 0.90)");
      c.fillStyle = wGrad;
      c.beginPath();
      c.moveTo(p1.x, p1.y);
      c.lineTo(p2.x, p2.y);
      c.lineTo(p3.x, p3.y);
      c.lineTo(p4.x, p4.y);
      c.closePath();
      c.fill();
      c.strokeStyle = "rgba(176, 204, 240, 0.55)";
      c.lineWidth = max(0.65, pxScale * 0.04);
      c.stroke();

      // 金属主纵梁
      const b1 = projLocal(side * 0.22, 0, -1.17);
      const b2 = projLocal(side * 1.98, 0, -1.17);
      if (b1 && b2) {
        c.strokeStyle = "rgba(218, 186, 134, 0.85)";
        c.lineWidth = max(0.9, pxScale * 0.06);
        c.beginPath();
        c.moveTo(b1.x, b1.y);
        c.lineTo(b2.x, b2.y);
        c.stroke();
      }
    }
  }

  // 4) 6 组重型网格双梁轮辐桁架（连接中轴枢纽与主离心重力环）
  const ringSpin = time * 0.42;
  const mainR = 1.32;
  const subR = 0.78;
  const ringZ = 0.24;
  for (let s = 0; s < 6; s++) {
    const a = ringSpin + (s / 6) * TAU;
    const aL = a - 0.065;
    const aR = a + 0.065;
    const hubA = projRingPt(0.18, a, ringZ + 0.08);
    const hubB = projRingPt(0.18, a, ringZ - 0.08);
    const rimL = projRingPt(mainR - 0.08, aL, ringZ);
    const rimR = projRingPt(mainR - 0.08, aR, ringZ);
    if (hubA && hubB && rimL && rimR) {
      c.strokeStyle = "rgba(164, 184, 212, 0.62)";
      c.lineWidth = max(0.75, pxScale * 0.045);
      c.beginPath();
      c.moveTo(hubA.x, hubA.y);
      c.lineTo(rimL.x, rimL.y);
      c.moveTo(hubB.x, hubB.y);
      c.lineTo(rimR.x, rimR.y);
      // 桁架中段交叉支撑
      const midL = projRingPt(mainR * 0.56, aL, ringZ);
      const midR = projRingPt(mainR * 0.56, aR, ringZ);
      if (midL && midR) {
        c.moveTo(midL.x, midL.y);
        c.lineTo(midR.x, midR.y);
      }
      c.stroke();
    }
  }

  // 5) 内层反向对转辅助离心环（精密工业双环特征 + 缓存占比能量槽）
  const innerSegs = 28;
  const innerSpin = -time * 0.58;
  c.beginPath();
  let iStarted = false;
  for (let i = 0; i <= innerSegs; i++) {
    const pt = projRingPt(subR, innerSpin + (i / innerSegs) * TAU, -0.26);
    if (!pt) continue;
    if (!iStarted) {
      c.moveTo(pt.x, pt.y);
      iStarted = true;
    } else {
      c.lineTo(pt.x, pt.y);
    }
  }
  c.strokeStyle = "rgba(148, 174, 208, 0.45)";
  c.lineWidth = max(1.4, pxScale * 0.11);
  c.stroke();

  if (cacheRatio != null && cacheRatio > 0.01) {
    const cSegs = max(2, Math.round(clamp(cacheRatio, 0, 1) * innerSegs));
    c.beginPath();
    let cStarted = false;
    for (let i = 0; i <= cSegs; i++) {
      const pt = projRingPt(subR, -PI * 0.5 + (i / innerSegs) * TAU, -0.26);
      if (!pt) continue;
      if (!cStarted) {
        c.moveTo(pt.x, pt.y);
        cStarted = true;
      } else {
        c.lineTo(pt.x, pt.y);
      }
    }
    c.strokeStyle = "#62d6ff";
    c.lineWidth = max(1.6, pxScale * 0.12);
    c.shadowBlur = 8;
    c.shadowColor = "#62d6ff";
    c.stroke();
    c.shadowBlur = 0;
  }

  // 6) 领航员标志性外层巨型主重力环（厚重工业双层装甲 + 暖白舷窗灯带 + 3D 上下文容量能量槽）
  const segs = 36;
  const outerPts = [];
  const innerPts = [];
  for (let i = 0; i <= segs; i++) {
    const a = ringSpin + (i / segs) * TAU;
    outerPts.push(projRingPt(mainR + 0.08, a, ringZ));
    innerPts.push(projRingPt(mainR - 0.08, a, ringZ));
  }

  // 主环重金属底壳
  c.beginPath();
  let oStarted = false;
  for (const pt of outerPts) {
    if (!pt) continue;
    if (!oStarted) {
      c.moveTo(pt.x, pt.y);
      oStarted = true;
    } else {
      c.lineTo(pt.x, pt.y);
    }
  }
  c.strokeStyle = "rgba(202, 218, 238, 0.72)";
  c.lineWidth = max(2.4, pxScale * 0.19);
  c.stroke();

  // 内缘深色装甲阴影线，增强立体厚度
  c.beginPath();
  let inStarted = false;
  for (const pt of innerPts) {
    if (!pt) continue;
    if (!inStarted) {
      c.moveTo(pt.x, pt.y);
      inStarted = true;
    } else {
      c.lineTo(pt.x, pt.y);
    }
  }
  c.strokeStyle = "rgba(18, 30, 52, 0.85)";
  c.lineWidth = max(1.2, pxScale * 0.09);
  c.stroke();

  // 居住环分段舷窗暖白灯点（模拟领航员空间站数万名宇航员生活区灯火）
  c.fillStyle = "rgba(255, 232, 184, 0.78)";
  for (let i = 0; i < segs; i += 2) {
    const pt = projRingPt(mainR, ringSpin + (i / segs) * TAU, ringZ + 0.02);
    if (pt) {
      c.fillRect(pt.x - 0.8, pt.y - 0.8, 1.6, 1.6);
    }
  }

  // 上下文占用率 3D 弧形能量状态槽（精准沿主重力环外缘点亮）
  if (peak && peak.ratio > 0.005) {
    const fillSegs = max(2, Math.round(clamp(peak.ratio, 0, 1) * segs));
    c.beginPath();
    let fStarted = false;
    for (let i = 0; i <= fillSegs; i++) {
      const a = -PI * 0.5 + (i / segs) * TAU;
      const pt = projRingPt(mainR + 0.15, a, ringZ);
      if (!pt) continue;
      if (!fStarted) {
        c.moveTo(pt.x, pt.y);
        fStarted = true;
      } else {
        c.lineTo(pt.x, pt.y);
      }
    }
    c.strokeStyle = statusColor;
    c.lineWidth = max(2.2, pxScale * 0.14);
    c.shadowBlur = 11;
    c.shadowColor = statusColor;
    c.stroke();
    c.shadowBlur = 0;
  }

  // 7) 中心长轴重型模块化核心舱（对接枢纽 + 节段装甲 + 顶部高增益通讯碟 + 频闪航标）
  const spineTail = projLocal(0, 0, -1.75);
  const spineMid = projLocal(0, 0, 0.24);
  const spineNose = projLocal(0, 0, 1.55);
  const dishTip = projLocal(0, 0, 2.05);

  if (spineTail && spineNose) {
    const sGrad = c.createLinearGradient(spineTail.x, spineTail.y, spineNose.x, spineNose.y);
    sGrad.addColorStop(0, "#4e5d75");
    sGrad.addColorStop(0.45, "#e6f0ff");
    sGrad.addColorStop(0.75, "#9bb0cc");
    sGrad.addColorStop(1, "#f2f7ff");
    c.strokeStyle = sGrad;
    c.lineWidth = max(2.8, pxScale * 0.25);
    c.lineCap = "butt";
    c.beginPath();
    c.moveTo(spineTail.x, spineTail.y);
    c.lineTo(spineNose.x, spineNose.y);
    c.stroke();

    // 节段金色对接法兰环
    for (const zf of [-1.4, -0.65, 0.24, 0.95, 1.38]) {
      const fp = projLocal(0, 0, zf);
      if (fp) {
        c.fillStyle = "#dfb572";
        c.beginPath();
        c.arc(fp.x, fp.y, max(1.6, pxScale * 0.14), 0, TAU);
        c.fill();
      }
    }
  }

  // 顶部深空高增益通讯天线塔 + 频闪信标灯
  if (spineNose && dishTip) {
    c.strokeStyle = "rgba(216, 232, 255, 0.85)";
    c.lineWidth = max(1.0, pxScale * 0.07);
    c.beginPath();
    c.moveTo(spineNose.x, spineNose.y);
    c.lineTo(dishTip.x, dishTip.y);
    c.stroke();

    // 航空障碍红/状态频闪信标
    const strobe = sin(time * 5.2 + worldPos[0]) > 0.35 ? 1.0 : 0.25;
    c.fillStyle = peak && peak.ratio >= 0.9 ? "#ff5247" : statusColor;
    c.globalAlpha = strobe;
    c.beginPath();
    c.arc(dishTip.x, dishTip.y, max(1.8, pxScale * 0.11), 0, TAU);
    c.fill();
    c.globalAlpha = 1;
  }

  // 中央对接枢纽核点
  if (spineMid) {
    c.fillStyle = "#081224";
    c.beginPath();
    c.arc(spineMid.x, spineMid.y, max(2.2, pxScale * 0.18), 0, TAU);
    c.fill();
    c.fillStyle = statusColor;
    c.beginPath();
    c.arc(spineMid.x, spineMid.y, max(1.3, pxScale * 0.10), 0, TAU);
    c.fill();
  }

  c.restore();
  return { x: center.x, y: center.y, r: clamp(pxScale * 1.65, 18, 52), depth: center.w };
}

// ==================== 主舞台类 Galaxy ====================

export class Galaxy {
  constructor(canvas, overlay, { onSelectNode }) {
    this.canvas = canvas;
    this.overlay = overlay;
    this.ctx = overlay.getContext("2d");
    this.stage = document.querySelector(".center-stage-hud");
    this.onSelectNode = onSelectNode;

    this.nodes = [];
    this.edges = [];
    this.groups = [];
    this.layout = [];
    this.hits = [];

    // 真 3D 阻尼轨道相机状态（支持完整 360° 环绕与平滑飞掠）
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
    this.solo = null;
    this.focus = null;
    this.hover = null;
    this.touring = false;
    this.demo = false;
    this.observation = true; // true = 3D 体积星系 + 柔和哈勃影像立体融合；false = 纯 3D 体积星系粒子

    this.t = 0;
    this.orbit = 0;
    this.energy = 0.18;
    this.targetEnergy = 0.18;
    this.pulseRadius = -1;
    this.pulseAmp = 0;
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

  _bindControls() {
    const overlay = this.overlay;

    // 填充影像署名出处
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
          this.resetCamera();
        } else {
          this.far = false;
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
    if (retBtn) retBtn.onclick = () => this.resetCamera();

    const moreBtn = byId("more");
    if (moreBtn) moreBtn.hidden = true;

    const wallBtn = byId("wall-view");
    if (wallBtn) {
      wallBtn.onclick = () => {
        const nextFar = !this.far;
        this.resetCamera();
        this.far = nextFar;
        if (nextFar) {
          this.targetCenter = [0, 0, -4];
          this.targetDist = 48.0;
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
      if (e.key === "Escape" && !document.body.classList.contains("clean") && this.touring) {
        this.resetCamera();
        return;
      }
      if (e.key.toLowerCase() === "h" || (e.key === "Escape" && document.body.classList.contains("clean"))) {
        toggleClean();
      }
    });

    // 360° 真 3D 鼠标拖拽旋转 + 滚轮平滑缩放 + 点击聚焦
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
        // 真正无锁死 360° 水平旋转 + 宽幅俯仰角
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
        if (h?.n) {
          this.focusNode(h.n.id);
          this.onSelectNode?.(h.n);
        } else if (h?.p) {
          const peakNode = h.p.nodes.find((n) => n.id === h.p.peak?.id);
          if (h.station && peakNode) {
            this.focusNode(peakNode.id);
            this.onSelectNode?.(peakNode);
          } else {
            this.focusProject(h.p.key);
          }
        } else if (this.solo) {
          this.resetCamera();
        }
      }
      drag = null;
    };

    overlay.onwheel = (e) => {
      e.preventDefault();
      this.touring = false;
      const factor = exp(e.deltaY * 0.0011);
      this.targetDist = clamp(this.targetDist * factor, 6.2, 62.0);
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
    this.resetCamera();
    if (flag) {
      this.pulseRadius = 0.0;
      this.pulseAmp = 1.35;
    }
  }

  resetCamera() {
    this.touring = false;
    this.far = false;
    this.solo = null;
    this.focus = null;
    this.hover = null;
    this.targetCenter = [0, 0, 0];
    this.targetYaw = 0.18;
    this.targetPitch = 0.36;
    this.targetDist = 19.5;
  }

  focusProject(projectKey) {
    const item = this.layout.find((x) => x.p.key === projectKey);
    if (!item) return;
    this.touring = false;
    this.far = false;
    this.solo = projectKey;
    this.hover = null;
    this.targetCenter = [...item.pos];
    this.targetDist = item.isMain ? 13.5 : 10.2;
    this.targetPitch = 0.44;
  }

  focusNode(id) {
    this.touring = false;
    const proj = this.groups.find((g) => g.nodes.some((n) => n.id === id));
    if (proj) {
      this.focus = id;
      this.focusProject(proj.key);
    }
  }

  focusActive() {
    const list = this.nodes.filter(isActiveNode);
    if (list.length) {
      const next = list[(list.findIndex((n) => n.id === this.focus) + 1) % list.length];
      this.focusNode(next.id);
    } else {
      this.resetCamera();
    }
  }

  updateData(state) {
    this.nodes = state.nodes || [];
    this.edges = state.edges || [];
    this.groups = groupState(state);
    this.layout = buildWorldLayout(this.groups);
    this.targetEnergy = Number(state.summary?.dragon_energy ?? 0.2);

    if (this.focus && !this.nodes.some((n) => n.id === this.focus)) this.focus = null;
    if (this.solo && !this.groups.some((p) => p.key === this.solo)) this.resetCamera();

    if (state.pulses?.some((p) => p.type === "token_surge")) {
      this.pulseRadius = 0.0;
      this.pulseAmp = 1.4;
    }

    const atlasCount = byId("atlas-count");
    if (atlasCount) {
      atlasCount.textContent = `${this.groups.length} 个项目星系 · 今日 ${fmt(state.usage?.today?.total || 0)} Token`;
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

    // Token 径向激波环向外扩散
    if (this.pulseAmp > 0.01) {
      this.pulseRadius += dt * 0.72;
      this.pulseAmp *= exp(-dt * 1.15);
      if (this.pulseRadius > 1.5) this.pulseAmp = 0;
    } else if (this.demo) {
      this.pulseRadius = (this.t * 0.42) % 1.3;
      this.pulseAmp = 0.85;
    }

    // 自动纪录片平滑运镜
    if (this.spin && !this.isDragging()) {
      this.orbit += dt * (this.demo ? 0.22 : 0.14);
      this.targetYaw += dt * (this.far ? 0.065 : this.solo ? 0.08 : 0.042);
    }

    // 宇宙纪录片巡游：在全局与周边各个 3D 星系之间真正三维飞掠，无黑屏断层
    if (this.touring && this.layout.length > 0) {
      const segSec = 11.0;
      const idx = Math.floor((this.t - this.depart) / segSec) % this.layout.length;
      const phase = ((this.t - this.depart) % segSec) / segSec;
      const targetItem = this.layout[idx];
      this.solo = targetItem.p.key;
      this.targetCenter = [...targetItem.pos];
      // 镜头缓慢推近再略微拉远，呈现 BBC / NASA 纪录片运镜感
      const baseD = targetItem.isMain ? 15.5 : 11.2;
      this.targetDist = baseD - sin(phase * PI) * 3.4;
      this.targetPitch = 0.34 + 0.16 * sin(phase * PI);
    }

    // 阻尼插值相机参数，保证极度顺滑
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
    // 轻微的纪录片呼吸起伏
    const breathPitch = this.camPitch + (this.spin ? 0.025 * sin(this.orbit * 0.9) : 0);
    const cp = cos(breathPitch), sp = sin(breathPitch);
    const cy = cos(this.camYaw), sy = sin(this.camYaw);

    const eye = [
      this.camTarget[0] + cp * sy * this.camDist,
      this.camTarget[1] + sp * this.camDist,
      this.camTarget[2] + cp * cy * this.camDist,
    ];

    const proj = mat4Perspective((46 * PI) / 180, aspect, 0.25, 220.0);
    const view = mat4LookAt(eye, this.camTarget, [0, 1, 0]);
    const vp = mat4Mul(proj, view);

    // 提取相机基向量供程序化 3D 深空穹顶着色器使用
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

    // 同步按钮文案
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
    if (retBtn) retBtn.hidden = !this.solo && !this.far;

    // 1) WebGL2 真 3D 宇宙渲染（动态深空穹顶 + 宇宙长城 + 穿梭星海 + 背景星系 + 8 大项目星系）
    if (this.gl && this.renderer) {
      const gl = this.gl;
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0.008, 0.015, 0.032, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      // 1a. 360° 动态深空星云穹顶（替代静态平面贴图）
      this.renderer.drawSky(cam.camRight, cam.camUp, cam.camFwd, cam.aspect, this.t, this.energy);

      // 1b. 若开启「3D影像融合」，先在 3D 星系盘面渲染柔和的真实哈勃影像（与粒子共面共景深）
      if (this.observation) {
        for (const item of this.layout) {
          const plate = PLATES[item.p.type % PLATES.length];
          if (!plate.image) continue;
          const rot = [item.rot[0], item.rot[1] + this.t * 0.035, item.rot[2]];
          const model = mat4Model(item.pos, rot, item.radius * 1.18);
          const op = item.isMain || this.solo === item.p.key ? 0.56 : 0.42;
          this.renderer.drawPlate3D(plate.image, cam.vp, model, op);
        }
      }

      // 1c. GPU 3D 差动自转粒子总批渲染
      this.renderer.beginStars(cam.vp, this.t, this.dpr);

      // 3D 穿梭星海（随世界坐标系固定，相机运动时产生真实视差）
      const idMat = mat4Model([0, 0, 0], [0, this.t * 0.006, 0], 1.0);
      this.renderer.drawStarBatch(this.renderer.starOffset, this.renderer.starCount, idMat, 0.92);

      // 3D 动态宇宙长城纤维网络（远景更清晰，近景做深空暗物质氛围）
      const webMat = mat4Model([0, 0, 0], [0.12, this.t * 0.012, -0.08], 1.15);
      this.renderer.drawStarBatch(
        this.renderer.webOffset,
        this.renderer.webCount,
        webMat,
        this.far ? 1.55 : 0.52
      );

      // 遥远背景小星系群（增强哈勃深场真实纵深）
      for (const bg of BG_GALAXIES) {
        const bgModel = mat4Model(bg.pos, bg.rot, bg.scale);
        this.renderer.drawStarBatch(
          this.renderer.offsets[bg.type],
          this.renderer.counts[bg.type],
          bgModel,
          bg.bright
        );
      }

      // 所有项目 3D 星系（全局主位 + 后方与周边 3D 项目星系）
      const qualityGain = this.quality === "ultra" ? 0.68 : this.quality === "eco" ? 1.55 : 1.0;
      for (const item of this.layout) {
        const typeIdx = item.p.type % GALAXY_TYPES.length;
        const model = mat4Model(item.pos, item.rot, item.radius);
        const liveBoost = item.p.live.length > 0 ? 1.25 : 1.0;
        const focusBoost = item.isMain || this.solo === item.p.key ? 1.18 : 0.95;
        const bright = qualityGain * liveBoost * focusBoost * (this.observation ? 0.88 : 1.18);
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

      this.renderer.endStars();
    } else {
      this._renderFallback2D(c, cam.vp, W, H);
    }

    // 2) Overlay 2D 层：3D 立体轨道空间站、3D 协作光轨、AI 卫星节点与清爽防遮挡标签
    this._renderOverlay(c, cam, W, H, clean);
  }

  _renderOverlay(c, cam, W, H, clean) {
    const vp = cam.vp;
    const hits = [];
    const projProjects = new Map();
    const projNodes = new Map();

    // 按相机深度从远到近排序（画家算法保证近处空间站与标签盖在远处之上）
    const sortedItems = this.layout
      .map((item) => {
        const sc = project3D(vp, item.pos[0], item.pos[1], item.pos[2], W, H);
        return { item, sc };
      })
      .filter((x) => x.sc && x.sc.z <= 1.0)
      .sort((a, b) => b.sc.w - a.sc.w);

    for (const { item, sc } of sortedItems) {
      const { p, pos, radius, isMain } = item;
      const screenR = clamp(sc.scale * radius * 0.42, 22, 260);
      projProjects.set(p.key, { x: sc.x, y: sc.y, r: screenR, depth: sc.w, item });

      // 活跃星系在银心叠加柔和脉冲光晕
      if (p.live.length > 0) {
        drawGlow(c, sc.x, sc.y, screenR * 0.34, "rgba(130, 236, 255, 0.22)");
      }

      // 计算围绕该星系公转的 3D 轨道空间站世界坐标
      const orbitAng = this.t * (0.28 + (p.index % 3) * 0.05) + p.index * 1.45;
      const orbitR = radius * 1.14;
      const stWorld = [
        pos[0] + cos(orbitAng) * orbitR,
        pos[1] + sin(orbitAng) * orbitR * 0.32 + radius * 0.14,
        pos[2] + sin(orbitAng) * orbitR * 0.85,
      ];

      if (!clean) {
        // 绘制极细的 3D 空间站公转轨道弧
        c.save();
        c.beginPath();
        let oStarted = false;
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
          if (!oStarted) {
            c.moveTo(op.x, op.y);
            oStarted = true;
          } else {
            c.lineTo(op.x, op.y);
          }
        }
        c.strokeStyle = isMain ? "rgba(164, 210, 255, 0.16)" : "rgba(164, 210, 255, 0.09)";
        c.lineWidth = 1;
        c.stroke();
        c.restore();

        // 绘制真 3D 立体轨道空间站
        const stHit = drawStation3D(
          c,
          vp,
          stWorld,
          isMain ? 0.56 : 0.42,
          p.peak,
          this.t,
          W,
          H
        );
        if (stHit) {
          projProjects.get(p.key).st = stHit;
          hits.unshift({ x: stHit.x, y: stHit.y, r: stHit.r, p, station: true });
        }
      }

      hits.unshift({ x: sc.x, y: sc.y, r: screenR * 0.72, p });

      // 每个对话（Session）都是一个真实 3D 星球，且每颗星球配有一座《流浪地球2》领航员空间站
      const sortedNodes = [...p.nodes].sort((a, b) => a.id.localeCompare(b.id));
      const isFocusedGalaxy = this.solo === p.key;
      const showPlanets = isFocusedGalaxy || isMain || p.live.length > 0 || !this.far;

      sortedNodes.forEach((node, ni) => {
        const hot = isActiveNode(node);
        const sel = node.id === this.focus;
        const hov = this.hover === node.id;

        // 稳定 3D 椭圆公转轨道参数（聚焦该星系时行星间距更舒展，便于观察每颗星球与专属空间站）
        const orbitPhase = (ni / max(1, sortedNodes.length)) * TAU + (hashStr(node.id) % 100) * 0.02;
        const na = orbitPhase + this.t * (hot ? 0.16 : 0.045);
        const tier = ni % 3;
        const nr = radius * (isFocusedGalaxy ? 0.58 + tier * 0.28 : 0.50 + tier * 0.22);
        const ny = sin(na * 1.5 + ni * 1.1) * radius * 0.16;
        const pWorld = [pos[0] + cos(na) * nr, pos[1] + ny, pos[2] + sin(na) * nr];
        const np = project3D(vp, pWorld[0], pWorld[1], pWorld[2], W, H);
        if (!np || np.z > 1) return;

        projNodes.set(node.id, { x: np.x, y: np.y, p, node, world: pWorld });
        if (clean || !showPlanets) return;

        // 星球 3D 透视半径（按消耗体量微调大小，聚焦星系或活跃星球更宏大）
        const tokTotal = node.tokens?.total || 0;
        const sizeBoost = tokTotal > 5_000_000 ? 1.28 : tokTotal > 500_000 ? 1.12 : 1.0;
        const planetR = clamp(
          np.scale * (isFocusedGalaxy ? 0.36 : isMain ? 0.26 : 0.19) * sizeBoost,
          hot || sel ? 6.5 : 4.2,
          isFocusedGalaxy ? 23 : 15
        );

        // 1) 在聚焦星系中绘制每颗对话星球的极细公转轨道线
        if (isFocusedGalaxy && ni < 14) {
          c.save();
          c.beginPath();
          let pOrbStart = false;
          for (let k = 0; k <= 32; k++) {
            const oa = (k / 32) * TAU;
            const op = project3D(
              vp,
              pos[0] + cos(oa) * nr,
              pos[1] + sin(oa * 1.5 + ni * 1.1) * radius * 0.16,
              pos[2] + sin(oa) * nr,
              W,
              H
            );
            if (!op) continue;
            if (!pOrbStart) {
              c.moveTo(op.x, op.y);
              pOrbStart = true;
            } else {
              c.lineTo(op.x, op.y);
            }
          }
          c.strokeStyle = hot ? "rgba(154, 224, 255, 0.20)" : "rgba(148, 178, 214, 0.08)";
          c.lineWidth = 0.8;
          c.stroke();
          c.restore();
        }

        // 2) 绘制真实 3D 质感对话星球
        drawPlanet3D(c, np.x, np.y, planetR, node, this.t, sel);
        hits.unshift({ x: np.x, y: np.y, r: max(12, planetR + 4), n: node, p });

        // 3) 为这颗对话星球绘制环绕公转的《流浪地球2》领航员空间站（表示上下文 + 缓存 + 消耗 + 花费）
        const showPlanetStation = isFocusedGalaxy || hot || sel || hov || (isMain && ni < 6);
        if (showPlanetStation) {
          const stAng = this.t * 0.55 + ni * 1.7;
          const stOrbit = isFocusedGalaxy ? 0.92 : 0.68;
          const stWorld = [
            pWorld[0] + cos(stAng) * stOrbit,
            pWorld[1] + sin(stAng) * stOrbit * 0.35 + 0.18,
            pWorld[2] + sin(stAng) * stOrbit * 0.85,
          ];
          const cacheSum = (node.tokens?.cache_read || 0) + (node.tokens?.cache_write || 0);
          const cacheRatio = tokTotal > 0 ? clamp(cacheSum / tokTotal, 0, 1) : 0;
          const pStation = drawStation3D(
            c,
            vp,
            stWorld,
            isFocusedGalaxy ? 0.25 : 0.19,
            node.context?.ratio != null ? node.context : null,
            this.t + ni * 0.7,
            W,
            H,
            cacheRatio
          );
          if (pStation) {
            // 绘制空间站到星球之间的极细激光通信链路
            c.save();
            c.strokeStyle = "rgba(130, 220, 255, 0.24)";
            c.lineWidth = 0.75;
            c.beginPath();
            c.moveTo(np.x, np.y);
            c.lineTo(pStation.x, pStation.y);
            c.stroke();
            c.restore();
            hits.unshift({ x: pStation.x, y: pStation.y, r: max(12, pStation.r * 0.85), n: node, p, station: true });
          }

          // 4) 对话星球空间站四维遥测微卡（上下文 / 缓存 / 消耗 / 花费）
          if (isFocusedGalaxy || hot || sel || hov) {
            const ctxTxt =
              node.context?.ratio != null ? `CTX ${Math.round(node.context.ratio * 100)}%` : "CTX --";
            const cacheTxt = `缓存 ${formatCompact(cacheSum)}`;
            const tokTxt = `消耗 ${formatCompact(tokTotal)}`;
            const costNum = node.cost?.reported ?? node.cost?.estimated;
            const costCur = node.cost?.reported != null ? node.cost.reported_currency || "USD" : node.cost?.currency || "USD";
            const costTxt = costNum != null ? formatCost(costNum, costCur) : "--";

            const line1 = `${node.agent_label} · ${shortText(node.title || stateLabel(node.live_state), 12)}`;
            const line2 = `${ctxTxt} · ${cacheTxt} · ${tokTxt} · ${costTxt}`;

            c.save();
            c.font = '600 10.5px "Segoe UI","Microsoft YaHei UI"';
            const w1 = c.measureText(line1).width;
            c.font = '10px "Cascadia Code", Consolas, monospace';
            const w2 = c.measureText(line2).width;
            const boxW = max(w1, w2) + 18;
            const boxH = 34;
            const bx = clamp(np.x - boxW / 2, 10, W - boxW - 10);
            const by = clamp(np.y - planetR - boxH - 8, 62, H - 105);

            c.fillStyle = "rgba(5, 12, 24, 0.84)";
            c.strokeStyle =
              sel || hov
                ? "rgba(255, 212, 146, 0.75)"
                : hot
                ? "rgba(116, 240, 224, 0.55)"
                : "rgba(154, 196, 240, 0.25)";
            c.lineWidth = 1;
            c.beginPath();
            c.roundRect(bx, by, boxW, boxH, 7);
            c.fill();
            c.stroke();

            c.textAlign = "left";
            c.fillStyle = node.color || "#cde6ff";
            c.font = '600 10.5px "Segoe UI","Microsoft YaHei UI"';
            c.fillText(line1, bx + 9, by + 13);

            c.fillStyle = "#b8d0e8";
            c.font = '10px "Cascadia Code", Consolas, monospace';
            c.fillText(line2, bx + 9, by + 27);
            c.restore();
          }
        }
      });
    }

    // 绘制 3D 协作光轨与流动光子（星系内父子协作 + 跨项目星际航线）
    if (!clean) {
      for (const e of this.edges) {
        if (!e.active && !this.solo) continue;
        const a = projNodes.get(e.source);
        const b = projNodes.get(e.target);
        if (!a || !b) continue;
        if (!this.solo && a.p.key === b.p.key && !e.active) continue;

        const bend = min(110, hypot(b.x - a.x, b.y - a.y) * 0.28);
        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5 - bend;

        c.save();
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.quadraticCurveTo(mx, my, b.x, b.y);
        c.strokeStyle = e.active ? "rgba(255, 206, 135, 0.78)" : "rgba(164, 202, 255, 0.25)";
        c.lineWidth = e.active ? 1.5 : 1.0;
        c.stroke();

        if (e.active) {
          for (let k = 0; k < 3; k++) {
            const u = (this.t * 0.38 + k / 3) % 1;
            const inv = 1 - u;
            const px = inv * inv * a.x + 2 * inv * u * mx + u * u * b.x;
            const py = inv * inv * a.y + 2 * inv * u * my + u * u * b.y;
            drawGlow(c, px, py, 10, "rgba(255, 198, 104, 0.85)");
            c.fillStyle = "#fff9dc";
            c.beginPath();
            c.arc(px, py, 2.2, 0, TAU);
            c.fill();
          }
        }
        c.restore();
      }
    }

    // 绘制简洁防重叠的项目星系铭牌（避开底部控制栏与彼此碰撞）
    if (!clean) {
      const occupied = [];
      const minY = 66;
      const maxY = H - 92;

      // 主星系优先占位
      const labelList = [...sortedItems].sort((a, b) => Number(b.item.isMain) - Number(a.item.isMain));
      for (const { item, sc } of labelList) {
        const { p, isMain } = item;
        const rec = projProjects.get(p.key);
        if (!rec) continue;
        if (sc.x < 40 || sc.x > W - 40 || sc.y < 52 || sc.y > H - 72) continue;

        const label = shortText(p.name, this.solo === p.key ? 26 : isMain ? 16 : 11);
        const statusColor = !p.peak
          ? "#a8b8cf"
          : p.peak.ratio >= 0.9
          ? "#ff8472"
          : p.peak.ratio >= 0.7
          ? "#ffcf84"
          : "#7af6e2";

        c.font = isMain
          ? '600 14.5px "Segoe UI","Microsoft YaHei UI"'
          : '600 12px "Segoe UI","Microsoft YaHei UI"';
        const pillW = c.measureText(`${label}   ${p.pct}`).width + 32;
        const pillH = isMain ? 27 : 23;
        const tx = clamp(sc.x, pillW / 2 + 12, W - pillW / 2 - 12);
        const preferY = clamp(sc.y + min(rec.r * 0.78, 130), minY, maxY);

        const candidates = [preferY, sc.y - min(rec.r * 0.78, 120), preferY + 30, preferY - 30];
        const ty = candidates
          .map((y) => clamp(y, minY, maxY))
          .find((y) => !occupied.some((b) => abs(tx - b.x) < (b.w + pillW) / 2 + 8 && abs(y - b.y) < 28));
        if (ty === undefined && !isMain) continue;
        const finalY = ty ?? preferY;
        occupied.push({ x: tx, y: finalY, w: pillW });

        c.fillStyle = isMain ? "rgba(6, 14, 28, 0.84)" : "rgba(6, 13, 25, 0.72)";
        c.strokeStyle =
          this.hover === p.key || this.solo === p.key
            ? "rgba(255, 214, 150, 0.65)"
            : isMain
            ? "rgba(164, 214, 255, 0.38)"
            : "rgba(164, 214, 255, 0.16)";
        c.lineWidth = 1;
        c.beginPath();
        c.roundRect(tx - pillW / 2, finalY - pillH / 2, pillW, pillH, 999);
        c.fill();
        c.stroke();

        // 活跃状态小圆点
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
        c.fillText(p.pct, tx + pillW / 2 - 11, finalY + 0.5);
        c.textBaseline = "alphabetic";

        hits.unshift({ x: tx, y: finalY, w: pillW / 2, h: pillH / 2 + 2, p });
      }
    }

    this.hits = hits;

    // 底部状态提示与影像署名（严格分开，避免文字撞车）
    const curProj = this.groups.find((p) => p.key === this.hover) || this.groups.find((p) => p.key === this.solo);
    const creditEl = byId("credit");
    if (creditEl) {
      const attr = this.solo && curProj && this.observation ? PLATES[curProj.type % PLATES.length].credit : "";
      if (creditEl.textContent !== attr) creditEl.textContent = attr;
    }

    const infoEl = byId("atlas-info");
    if (infoEl) {
      const hovNode = this.nodes.find((n) => n.id === this.hover);
      let line;
      if (hovNode) {
        const cSum = (hovNode.tokens?.cache_read || 0) + (hovNode.tokens?.cache_write || 0);
        const ctxP = hovNode.context?.ratio != null ? `${Math.round(hovNode.context.ratio * 100)}%` : "未上报";
        const cVal = hovNode.cost?.reported ?? hovNode.cost?.estimated;
        const cCur = hovNode.cost?.reported != null ? hovNode.cost.reported_currency || "USD" : hovNode.cost?.currency || "USD";
        const cTxt = cVal != null ? formatCost(cVal, cCur) : "未定价";
        line = `${hovNode.agent_label} · ${hovNode.action_text}  |  上下文 ${ctxP}  ·  缓存 ${formatCompact(cSum)}  ·  消耗 ${formatCompact(hovNode.tokens?.total || 0)}  ·  花费 ${cTxt}`;
      } else if (curProj) {
        const typeName = GALAXY_TYPES[curProj.type % GALAXY_TYPES.length];
        const peakTxt = curProj.peak
          ? `最高占用 ${fmt(curProj.peak.used)} / ${fmt(curProj.peak.max)} (${curProj.pct})`
          : "上下文未上报";
        line = `${curProj.name}  /  ${typeName}  ·  ${curProj.live.length} 活跃  ·  ${curProj.reported}/${curProj.count} 会话上报  ·  ${peakTxt}`;
      } else if (this.far) {
        line = "3D 宇宙长城结构示意 · 项目星系沿暗物质纤维分布 · 自由拖动 360° 环视";
      } else {
        line = "全局星系主位 · 周边 3D 深空项目环绕 · 左键 360° 环飞 · 滚轮穿行缩放 · 点击星系飞掠";
      }
      if (infoEl.textContent !== line) infoEl.textContent = line;
    }
  }

  _renderFallback2D(c, vp, W, H) {
    // WebGL2 不可用时的 Canvas 2D 3D 投影降级
    c.fillStyle = "#030712";
    c.fillRect(0, 0, W, H);
    for (const item of this.layout) {
      const sc = project3D(vp, item.pos[0], item.pos[1], item.pos[2], W, H);
      if (!sc) continue;
      const r = clamp(sc.scale * item.radius * 0.4, 18, 180);
      drawGlow(c, sc.x, sc.y, r, item.isMain ? "rgba(130, 190, 255, 0.45)" : "rgba(120, 170, 240, 0.28)");
      drawGlow(c, sc.x, sc.y, r * 0.35, "rgba(255, 210, 140, 0.72)");
    }
  }
}
