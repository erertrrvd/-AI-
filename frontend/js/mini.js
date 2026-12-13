/**
 * 「龙瞳」迷你悬浮条控制器 + 边缘微光龙脉动效。
 */

import { fetchState, openMainWindowApi, subscribeStateStream } from "./api.js";
import { formatCompact, formatRate, isValidDimoLink } from "./formatter.js";

const $ = (id) => document.getElementById(id);
let energy = 0.2;

function renderMini(st) {
  if (!st) return;
  const sum = st.summary || {};
  energy = Number(sum.dragon_energy ?? 0.2);

  $("m-active").textContent = String(sum.active_agents || 0);
  $("m-collab").textContent = String(sum.active_collaborations || 0);
  $("m-rate").textContent = formatRate(st.usage?.burn?.rate_10s || 0);
  $("m-today").textContent = `今日 ${formatCompact(st.usage?.today?.total || 0)}`;

  const orb = $("mini-orb");
  if ((sum.pending_permissions || 0) > 0) {
    orb.style.background = "#ffc15e";
    orb.style.boxShadow = "0 0 14px #ffc15e";
  } else if ((sum.active_agents || 0) > 0) {
    orb.style.background = "#a4f4ed";
    orb.style.boxShadow = "0 0 14px #a4f4ed";
  } else {
    orb.style.background = "#587388";
    orb.style.boxShadow = "none";
  }

  const row = $("m-agents");
  row.replaceChildren();
  const nodes = (st.nodes || []).filter((n) =>
    ["waiting_permission", "working", "collaborating"].includes(n.live_state)
  );
  const display = nodes.length ? nodes.slice(0, 5) : (st.nodes || []).slice(0, 3);

  if (!display.length) {
    const s = document.createElement("span");
    s.className = "mini-idle";
    s.textContent = st.connected ? "神龙静候 · 当前无活跃 AI" : "等待 Dimo 连接…";
    row.append(s);
    return;
  }

  for (const n of display) {
    const a = document.createElement("a");
    a.className = `m-chip${n.live_state === "waiting_permission" ? " perm" : ""}`;
    a.href = isValidDimoLink(n.link) ? n.link : "#";
    a.title = `${n.agent_label} · ${n.model} — ${n.action_text}`;

    const dot = document.createElement("span");
    dot.className = "m-dot";
    dot.style.background = n.live_state === "waiting_permission" ? "#ffc15e" : n.color;

    const txt = document.createElement("span");
    txt.textContent =
      n.live_state === "waiting_permission"
        ? `⚠ ${n.agent_label} 待审批`
        : `${n.agent_label} · ${n.action_text.slice(0, 10)}`;

    a.append(dot, txt);
    row.append(a);
  }
}

// 边缘流动微光龙脉动画
function startVeinAnim() {
  const c = $("mini-vein");
  const ctx = c.getContext("2d");
  let t = 0;

  function draw() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    t += 0.025 + energy * 0.04;
    ctx.clearRect(0, 0, w, h);

    const x = ((Math.sin(t) * 0.5 + 0.5) * w);
    const grad = ctx.createLinearGradient(x - 110, 0, x + 110, 0);
    grad.addColorStop(0, "rgba(164, 244, 237, 0)");
    grad.addColorStop(0.5, `rgba(164, 244, 237, ${0.35 + energy * 0.55})`);
    grad.addColorStop(1, "rgba(232, 197, 141, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, 2.5);
    ctx.fillRect(0, h - 2.5, w, 2.5);
    requestAnimationFrame(draw);
  }
  draw();
}

$("m-expand").addEventListener("click", () => openMainWindowApi().catch(() => {}));
document.body.addEventListener("dblclick", () => openMainWindowApi().catch(() => {}));

startVeinAnim();
fetchState()
  .then((st) => {
    document.getElementById("static-fallback")?.remove();
    renderMini(st);
  })
  .catch(() => {});
subscribeStateStream((st) => {
  document.getElementById("static-fallback")?.remove();
  renderMini(st);
});
