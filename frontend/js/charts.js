/**
 * Canvas 2D 高精度数据视觉组件：
 * 1. 四层同心「灵能环」（上下文水位 / Input / Output / Cache）
 * 2. 底部双视图曲线（60 秒实时燃速波形 / 7 日累计堆叠趋势）
 */

import { formatCompact } from "./formatter.js";

export function drawEnergyRings(canvas, { contextRatio, input, output, cache }) {
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const size = 148;
  if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
    canvas.width = size * dpr;
    canvas.height = size * dpr;
  }
  const ctx = canvas.getContext("2d");
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  const total = Math.max(1, (input || 0) + (output || 0) + (cache || 0));

  const rings = [
    {
      radius: 62,
      width: 6.5,
      ratio: contextRatio == null ? 0.0 : Math.min(1, Math.max(0.02, contextRatio)),
      color: "#e8c58d",
      glow: "rgba(232, 197, 141, 0.45)",
    },
    {
      radius: 50,
      width: 6,
      ratio: Math.min(1, (input || 0) / total),
      color: "#58cbff",
      glow: "rgba(88, 203, 255, 0.4)",
    },
    {
      radius: 38.5,
      width: 6,
      ratio: Math.min(1, (output || 0) / total),
      color: "#ad91ff",
      glow: "rgba(173, 145, 255, 0.4)",
    },
    {
      radius: 27,
      width: 5.5,
      ratio: Math.min(1, (cache || 0) / total),
      color: "#a4f4ed",
      glow: "rgba(164, 244, 237, 0.42)",
    },
  ];

  // 外圈刻度点
  ctx.fillStyle = "rgba(164, 244, 237, 0.22)";
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const px = cx + Math.cos(a) * 70;
    const py = cy + Math.sin(a) * 70;
    ctx.fillRect(px - 0.7, py - 0.7, 1.4, 1.4);
  }

  const startAngle = -Math.PI / 2;
  for (const r of rings) {
    // 轨道底色
    ctx.beginPath();
    ctx.arc(cx, cy, r.radius, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.07)";
    ctx.lineWidth = r.width;
    ctx.stroke();

    // 能量弧
    if (r.ratio > 0.002) {
      ctx.beginPath();
      ctx.arc(cx, cy, r.radius, startAngle, startAngle + r.ratio * Math.PI * 2);
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.width;
      ctx.lineCap = "round";
      ctx.shadowBlur = 10;
      ctx.shadowColor = r.glow;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
  }

  // 中心上下文百分比或徽标
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#edf6fb";
  ctx.font = '700 13px "Cascadia Code", Consolas, monospace';
  const centerTxt = contextRatio == null ? "--" : `${(contextRatio * 100).toFixed(0)}%`;
  ctx.fillText(centerTxt, cx, cy - 3);

  ctx.fillStyle = "#7a98b0";
  ctx.font = '9.5px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
  ctx.fillText("CTX", cx, cy + 11);

  ctx.restore();
}

export function drawTimelineChart(canvas, mode, burn, daily) {
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 20) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.floor(rect.width);
  const h = Math.floor(rect.height);
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }

  const ctx = canvas.getContext("2d");
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const padL = 38;
  const padR = 10;
  const padT = 10;
  const padB = 22;
  const plotW = Math.max(10, w - padL - padR);
  const plotH = Math.max(10, h - padT - padB);

  // 背景水平网格线
  ctx.strokeStyle = "rgba(164, 244, 237, 0.08)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i++) {
    const y = padT + (plotH * i) / 3;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
  }

  if (mode === "daily") {
    const list = daily || [];
    const maxV = Math.max(100, ...list.map((d) => d.total || 0));
    const slotW = plotW / Math.max(1, list.length);
    const barW = Math.min(28, slotW * 0.52);

    ctx.fillStyle = "#6c879e";
    ctx.font = '10px "Cascadia Code", Consolas, monospace';
    ctx.textAlign = "right";
    ctx.fillText(formatCompact(maxV), padL - 6, padT + 6);
    ctx.fillText("0", padL - 6, padT + plotH);

    list.forEach((d, idx) => {
      const cx = padL + slotW * idx + slotW / 2;
      const totH = ((d.total || 0) / maxV) * plotH;
      const x = cx - barW / 2;
      const y = padT + plotH - totH;

      const grad = ctx.createLinearGradient(0, y, 0, padT + plotH);
      grad.addColorStop(0, "rgba(232, 197, 141, 0.92)");
      grad.addColorStop(0.4, "rgba(164, 244, 237, 0.72)");
      grad.addColorStop(1, "rgba(88, 203, 255, 0.28)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(x, y, barW, Math.max(2, totH), [4, 4, 0, 0]);
      ctx.fill();

      ctx.fillStyle = "#8fa9be";
      ctx.textAlign = "center";
      ctx.fillText(d.label || "", cx, h - 6);
    });
  } else {
    const buckets = burn?.buckets || [];
    const maxV = Math.max(200, ...buckets.map((b) => b.total || 0));

    ctx.fillStyle = "#6c879e";
    ctx.font = '10px "Cascadia Code", Consolas, monospace';
    ctx.textAlign = "right";
    ctx.fillText(formatCompact(maxV), padL - 6, padT + 6);
    ctx.fillText("0", padL - 6, padT + plotH);

    if (buckets.length > 0) {
      const stepX = plotW / Math.max(1, buckets.length - 1);
      // 柔和面积填充
      ctx.beginPath();
      buckets.forEach((b, i) => {
        const x = padL + i * stepX;
        const y = padT + plotH - ((b.total || 0) / maxV) * plotH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.lineTo(padL + (buckets.length - 1) * stepX, padT + plotH);
      ctx.lineTo(padL, padT + plotH);
      ctx.closePath();

      const areaGrad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
      areaGrad.addColorStop(0, "rgba(164, 244, 237, 0.36)");
      areaGrad.addColorStop(1, "rgba(164, 244, 237, 0.01)");
      ctx.fillStyle = areaGrad;
      ctx.fill();

      // 主光流曲线
      ctx.beginPath();
      buckets.forEach((b, i) => {
        const x = padL + i * stepX;
        const y = padT + plotH - ((b.total || 0) / maxV) * plotH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = "#a4f4ed";
      ctx.lineWidth = 2;
      ctx.shadowBlur = 10;
      ctx.shadowColor = "rgba(164, 244, 237, 0.6)";
      ctx.stroke();
      ctx.shadowBlur = 0;

      // 细粒柱脉冲（输出高亮）
      const bw = Math.max(2, stepX * 0.42);
      buckets.forEach((b, i) => {
        if (!b.output) return;
        const x = padL + i * stepX - bw / 2;
        const bh = Math.min(plotH, (b.output / maxV) * plotH * 2.2);
        ctx.fillStyle = "rgba(173, 145, 255, 0.85)";
        ctx.fillRect(x, padT + plotH - bh, bw, bh);
      });
    }

    ctx.fillStyle = "#6c879e";
    ctx.textAlign = "left";
    ctx.fillText("-60s", padL, h - 6);
    ctx.textAlign = "center";
    ctx.fillText("协议用量上报燃速波形（紫柱=输出）", padL + plotW / 2, h - 6);
    ctx.textAlign = "right";
    ctx.fillText("NOW", w - padR, h - 6);
  }

  ctx.restore();
}
