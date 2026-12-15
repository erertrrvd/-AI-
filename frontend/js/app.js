/**
 * 「龙脉 · DIMO NEXUS」主指挥舱应用控制器。
 * 严格使用 textContent 与安全 DOM 构造，避免任何来自数据库预览文本的 HTML 注入。
 */

import {
  fetchReplayFrames,
  fetchState,
  openMiniWindowApi,
  saveSettingsApi,
  subscribeStateStream,
} from "./api.js";
import { NexusAudio } from "./audio.js";
import { drawEnergyRings, drawTimelineChart } from "./charts.js";
import { AwakeningDemoRunner } from "./demo.js";
import { Galaxy } from "./galaxy.js";
import {
  formatAgo,
  formatClock,
  formatCompact,
  formatCost,
  formatDuration,
  formatNumber,
  formatRate,
  isValidDimoLink,
  stateLabel,
} from "./formatter.js";

const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

const appState = {
  realState: null,
  currentState: null,
  selectedNodeId: null,
  selectedProjectKey: null,
  selectedProjectName: null,
  usageRange: "today", // today | last_hour | last_7d | all_snapshots
  rightTab: "models", // models | vendors
  chartMode: "burn", // burn | daily
  demoActive: false,
  demoTimer: null,
  demoRunner: null,
  replayActive: false,
  replayFrames: [],
  replayIndex: 0,
  replayTimer: null,
  settings: null,
  brandClicks: [],
};

const audio = new NexusAudio();
const scene = new Galaxy($("dragon-gl"), $("overlay-2d"), {
  onSelectNode: (node) => openDetailDrawer(node.id),
  onSelectProject: (projKey, projName) => {
    appState.selectedProjectKey = projKey || null;
    appState.selectedProjectName = projName || null;
    if (appState.currentState) {
      renderLeftPanel(appState.currentState);
      renderRightPanel(appState.currentState);
      renderEventStream(appState.currentState);
    }
  },
  onLayerChange: (info) => updateLayerBreadcrumb(info),
});

function updateLayerBreadcrumb({ level, projectKey, projectName, planetTitle, planetId, selectedId }) {
  if (appState.selectedNodeId && appState.selectedNodeId !== selectedId) closeDetailDrawer();
  const bUni = $("crumb-universe");
  const s1 = $("crumb-sep-1");
  const bGal = $("crumb-galaxy");
  const s2 = $("crumb-sep-2");
  const bPla = $("crumb-planet");
  if (!bUni) return;

  bUni.classList.toggle("active", level === "universe");
  bUni.onclick = () => scene.enterUniverse();

  if (level === "galaxy" || level === "planet") {
    s1.classList.remove("hidden");
    bGal.classList.remove("hidden");
    bGal.textContent = `🌀 ${projectName || "项目星系"}`;
    bGal.classList.toggle("active", level === "galaxy");
    bGal.onclick = () => projectKey && scene.enterGalaxy(projectKey);
  } else {
    s1.classList.add("hidden");
    bGal.classList.add("hidden");
  }

  if (level === "planet") {
    s2.classList.remove("hidden");
    bPla.classList.remove("hidden");
    bPla.textContent = `🪐 ${planetTitle || "主对话星球"}`;
    bPla.classList.add("active");
    bPla.onclick = () => scene.enterPlanet(planetId);
  } else {
    s2.classList.add("hidden");
    bPla.classList.add("hidden");
  }
}

function getScopedNodes(state) {
  const all = state.nodes || [];
  if (!appState.selectedProjectKey) return all;
  return all.filter(
    (n) => (n.project_key || n.project_id || n.project_name || "unknown") === appState.selectedProjectKey
  );
}

// ==================== 顶部时间与状态更新 ====================

setInterval(() => {
  $("kpi-clock").textContent = new Date().toTimeString().slice(0, 8);
}, 1000);
$("kpi-clock").textContent = new Date().toTimeString().slice(0, 8);

function renderAll(state) {
  if (!state) return;
  appState.currentState = state;
  scene.updateData(state);

  // 顶部状态与 KPI
  const pill = $("live-pill");
  const isOffline = !state.connected && !appState.demoActive;
  pill.classList.toggle("offline", isOffline);
  $("live-status-text").textContent = appState.demoActive
    ? "DEMO"
    : appState.replayActive
    ? "REPLAY"
    : state.connected
    ? "LIVE"
    : "离线";

  const summary = state.summary || {};
  $("kpi-active").textContent = String(summary.active_agents || 0);
  $("kpi-collab").textContent = String(summary.active_collaborations || 0);
  const permCount = Number(summary.pending_permissions || 0);
  const permEl = $("kpi-perm");
  permEl.textContent = String(permCount);
  permEl.className = permCount > 0 ? "kpi-val accent-amber" : "kpi-val";

  // 舞台状态副标题
  const dragonTag = $("dragon-state-tag");
  if (appState.demoActive) {
    dragonTag.textContent = "✦ 超新星演示 · 模拟数据（不写入真实账本）";
  } else if (appState.replayActive) {
    dragonTag.textContent = "↺ 轨道回放 · 历史协作回放中（后台采集持续运行）";
  } else if ((summary.active_agents || 0) >= 2 && (summary.active_collaborations || 0) >= 1) {
    dragonTag.textContent = `星际连线 · ${summary.active_agents} 个活跃 AI · 协作链路已连接`;
  } else if ((summary.active_agents || 0) >= 1) {
    dragonTag.textContent = `银河在线 · ${summary.active_agents} 个 AI 正在专注执行`;
  } else if (state.connected) {
    dragonTag.textContent = "银河巡航 · Dimo 在线静候任务";
  } else {
    dragonTag.textContent = state.status_text || "正在连接本机 Dimo 数据库…";
  }

  // 待审批紧急横幅
  const banner = $("permission-banner");
  const perms = state.permissions || [];
  if (perms.length > 0) {
    banner.classList.remove("hidden");
    $("permission-banner-text").textContent = `${perms[0].agent_label} 等待授权：${perms[0].title}${
      perms.length > 1 ? `（共 ${perms.length} 项）` : ""
    }`;
    $("permission-jump-btn").onclick = () => {
      openDetailDrawer(perms[0].conversation_id);
      scene.focusNode(perms[0].conversation_id);
    };
  } else {
    banner.classList.add("hidden");
  }

  // 播放真实脉冲音效（仅在开启声音时）
  for (const p of state.pulses || []) {
    if (p.type === "permission") audio.play("permission");
    else if (p.type === "delegation") audio.play("delegation");
    else if (p.type === "complete") audio.play("complete");
    else if (p.type === "token_surge" && (p.delta || 0) > 1500) audio.play("token_surge");
  }

  renderLeftPanel(state);
  renderRightPanel(state);
  renderEventStream(state);
  drawTimelineChart($("burn-chart-canvas"), appState.chartMode, state.usage?.burn, state.usage?.daily);

  if (appState.selectedNodeId) {
    refreshDetailDrawer(state);
  }
}

// ==================== 左侧：会话星图 ====================

function renderLeftPanel(state) {
  const nodes = getScopedNodes(state);
  const subTxt = appState.selectedProjectName
    ? `${appState.selectedProjectName} · ${nodes.length} 个会话`
    : `${nodes.length} 个会话`;
  $("agent-summary-sub").textContent = subTxt;

  // 若选中了星系，仅按当前星系内的会话重新聚合 Agent 分组
  let groups = state.agent_groups || [];
  if (appState.selectedProjectKey) {
    const gMap = new Map();
    for (const n of nodes) {
      let g = gMap.get(n.agent_id);
      if (!g) {
        g = {
          agent_id: n.agent_id,
          label: n.agent_label,
          color: n.color,
          active_count: 0,
          total_count: 0,
        };
        gMap.set(n.agent_id, g);
      }
      g.total_count++;
      if (["working", "collaborating", "waiting_permission", "blocked"].includes(n.live_state)) {
        g.active_count++;
      }
    }
    groups = [...gMap.values()];
  }

  const groupBar = $("agent-groups-bar");
  groupBar.replaceChildren();
  for (const g of groups) {
    const pill = el("div", `group-pill${g.active_count > 0 ? " has-active" : ""}`);
    const dot = el("span", "group-dot");
    dot.style.background = g.color;
    pill.append(
      dot,
      el("span", "", g.label),
      el("span", "mono", g.active_count > 0 ? `${g.active_count}活跃` : `${g.total_count}`)
    );
    groupBar.append(pill);
  }

  const list = $("session-list");
  list.replaceChildren();
  if (nodes.length === 0) {
    list.append(el("div", "panel-sub", "暂未检测到 Dimo 会话记录"));
    return;
  }

  for (const n of nodes) {
    const isActive = ["working", "collaborating", "waiting_permission", "blocked"].includes(n.live_state);
    const card = el(
      "div",
      `session-card${isActive ? " is-active" : ""}${
        n.live_state === "waiting_permission" ? " is-perm" : ""
      }${appState.selectedNodeId === n.id ? " selected" : ""}`
    );

    const top = el("div", "sc-top");
    const dot = el("span", `sc-dot${isActive ? " pulsing" : ""}`);
    dot.style.background = n.color;
    dot.style.boxShadow = isActive ? `0 0 10px ${n.color}` : "none";

    top.append(
      dot,
      el("span", "sc-agent", n.agent_label),
      el("span", "sc-model mono", n.model),
      el("span", `sc-state ${n.live_state}`, stateLabel(n.live_state))
    );

    const action = el("div", "sc-action", n.action_text);
    const meta = el("div", "sc-meta mono");
    const leftMeta = n.parent_id ? `↳ 子协作 · ${n.project_name}` : n.project_name;
    const rightMeta = `${formatCompact(n.tokens?.total || 0)} tok`;
    meta.append(el("span", "", leftMeta.slice(0, 22)), el("span", "", rightMeta));

    card.append(top, action, meta);

    if (n.context?.ratio != null) {
      const bar = el("div", "sc-ctx-bar");
      const fill = el("div", "sc-ctx-fill");
      fill.style.width = `${Math.max(2, Math.min(100, n.context.ratio * 100))}%`;
      bar.append(fill);
      card.append(bar);
    }

    card.addEventListener("click", () => {
      scene.focusNode(n.id);
      openDetailDrawer(n.id);
    });
    list.append(card);
  }
}

// ==================== 右侧：Token 账本 ====================

const RANGE_LABELS = {
  today: "今日已记录 Token（账本）",
  last_hour: "近 1 小时已记录 Token",
  last_7d: "近 7 日已记录 Token",
  all_snapshots: "Dimo 会话累计快照总计",
};

function renderRightPanel(state) {
  const usage = state.usage || {};
  const burn = usage.burn || {};

  // 选中特定星系时，右侧 Token 账本自动聚焦展示该星系内会话的真实汇总统计
  let bucket = usage[appState.usageRange] || usage.today || {};
  let ctxPeak = usage.context_peak || {};
  let models = usage.models || [];
  let costVal =
    appState.usageRange === "all_snapshots"
      ? usage.estimated_all_cost
      : appState.usageRange === "today"
      ? usage.estimated_today_cost
      : null;

  if (appState.selectedProjectKey) {
    const scoped = getScopedNodes(state);
    let inp = 0, outp = 0, cr = 0, cw = 0, tot = 0, estSum = 0;
    let hasEst = false;
    let bestCtx = null;
    const mMap = new Map();
    for (const n of scoped) {
      const tk = n.tokens || {};
      inp += tk.input || 0;
      outp += tk.output || 0;
      cr += tk.cache_read || 0;
      cw += tk.cache_write || 0;
      tot += tk.total || 0;
      const cVal = n.cost?.reported ?? n.cost?.estimated;
      if (cVal != null) {
        estSum += Number(cVal);
        hasEst = true;
      }
      if (n.context?.ratio != null && (!bestCtx || n.context.ratio > bestCtx.ratio)) {
        bestCtx = {
          used: n.context.used,
          max: n.context.max,
          ratio: n.context.ratio,
          label: `${n.agent_label} · ${n.model}`,
        };
      }
      const mk = n.model || "unknown";
      let me = mMap.get(mk);
      if (!me) {
        me = { model: mk, color: n.color, total: 0, estimated_cost: 0, has_price: false };
        mMap.set(mk, me);
      }
      me.total += tk.total || 0;
      if (cVal != null) {
        me.estimated_cost += Number(cVal);
        me.has_price = true;
      }
    }
    bucket = { input: inp, output: outp, cache_read: cr, cache_write: cw, total: tot };
    ctxPeak = bestCtx || { ratio: null, label: "当前星系暂无上下文上报" };
    models = [...mMap.values()].sort((a, b) => b.total - a.total);
    costVal = hasEst ? estSum : null;
    $("hero-range-label").textContent = `${appState.selectedProjectName || "当前星系"} · 会话累计 Token`;
  } else {
    $("hero-range-label").textContent = RANGE_LABELS[appState.usageRange] || "Token 消耗";
  }

  $("hero-token-total").textContent = formatNumber(bucket.total || 0);
  $("hero-60s-delta").textContent = `+${formatCompact(burn.last_60s_total || 0)}`;
  $("hero-burn-rate").textContent = formatRate(burn.rate_10s || burn.rate_60s || 0);
  $("hero-cost-badge").textContent = costVal != null ? `估算 ${formatCost(costVal, usage.currency)}` : "估算按模型单价";

  // 四层同心能量环
  const cacheSum = (bucket.cache_read || 0) + (bucket.cache_write || 0);
  drawEnergyRings($("energy-ring-canvas"), {
    contextRatio: ctxPeak.ratio,
    input: bucket.input || 0,
    output: bucket.output || 0,
    cache: cacheSum,
  });

  $("eb-ctx").textContent =
    ctxPeak.ratio != null ? `${(ctxPeak.ratio * 100).toFixed(1)}%` : "未上报";
  $("eb-input").textContent = formatCompact(bucket.input || 0);
  $("eb-output").textContent = formatCompact(bucket.output || 0);
  $("eb-cache").textContent = formatCompact(cacheSum);
  $("eb-ctx-owner").textContent = ctxPeak.label || "等待上下文快照";

  // 模型排行 vs 供应商账本
  const list = $("model-rank-list");
  list.replaceChildren();
  if (appState.rightTab === "vendors") {
    $("right-list-note").textContent = "vendor_usage 独立口径（不混加）";
    const vendors = usage.vendor_sessions || [];
    if (vendors.length === 0) {
      list.append(el("div", "panel-sub", "暂无供应商独立用量记录"));
      return;
    }
    const maxV = Math.max(1, ...vendors.map((v) => v.total_tokens || 0));
    for (const v of vendors) {
      const item = el("div", "rank-item");
      const row = el("div", "rank-row");
      row.append(
        el("span", "rank-name mono", `${v.provider} · ${v.model}`),
        el(
          "span",
          "mono",
          `${formatCompact(v.total_tokens)}${v.cost != null ? ` · $${v.cost.toFixed(3)}` : ""}`
        )
      );
      const bg = el("div", "rank-bar-bg");
      const fill = el("div", "rank-bar-fill");
      fill.style.width = `${Math.max(4, (v.total_tokens / maxV) * 100)}%`;
      fill.style.background = "linear-gradient(90deg, #58cbff, #e8c58d)";
      bg.append(fill);
      item.append(row, bg);
      list.append(item);
    }
  } else {
    $("right-list-note").textContent = appState.selectedProjectKey ? "当前星系会话快照" : "按 Dimo 会话快照口径";
    if (models.length === 0) {
      list.append(el("div", "panel-sub", "暂无模型消耗统计"));
      return;
    }
    const maxM = Math.max(1, ...models.map((m) => m.total || 0));
    for (const m of models) {
      const item = el("div", "rank-item");
      const row = el("div", "rank-row");
      const nameBox = el("span", "rank-name");
      const dot = el("span", "group-dot");
      dot.style.background = m.color || "#a4f4ed";
      nameBox.append(dot, el("span", "mono", m.model));
      const rightTxt = `${formatCompact(m.total)}${
        m.has_price ? ` · ${formatCost(m.estimated_cost, usage.currency)}` : ""
      }`;
      row.append(nameBox, el("span", "mono", rightTxt));
      const bg = el("div", "rank-bar-bg");
      const fill = el("div", "rank-bar-fill");
      fill.style.width = `${Math.max(4, (m.total / maxM) * 100)}%`;
      fill.style.background = m.color || "#a4f4ed";
      bg.append(fill);
      item.append(row, bg);
      list.append(item);
    }
  }
}

// ==================== 底部左侧：协作事件流 ====================

function renderEventStream(state) {
  let feed = state.events || [];
  if (appState.selectedProjectKey) {
    const allowedIds = new Set(getScopedNodes(state).map((n) => n.id));
    feed = feed.filter((ev) => !ev.node_id || allowedIds.has(ev.node_id));
  }
  $("event-count-sub").textContent = appState.selectedProjectName
    ? `${appState.selectedProjectName} · ${feed.length} 条`
    : `最近 ${feed.length} 条`;
  const container = $("event-stream");
  container.replaceChildren();
  if (feed.length === 0) {
    container.append(el("div", "panel-sub", "等待 Dimo 协作与工具事件…"));
    return;
  }
  for (const ev of feed) {
    const row = el("div", "event-row");
    const timeEl = el("span", "ev-time mono", formatClock(ev.ts));
    const actorEl = el("span", "ev-actor", ev.actor || "AI");
    actorEl.style.color = ev.color || "#a4f4ed";
    const textEl = el("span", "ev-text", ev.text || "");
    row.append(timeEl, actorEl, textEl);
    if (ev.node_id) {
      row.addEventListener("click", () => {
        scene.focusNode(ev.node_id);
        openDetailDrawer(ev.node_id);
      });
    }
    container.append(row);
  }
}

// ==================== 行星详情抽屉 ====================

function openDetailDrawer(nodeId) {
  appState.selectedNodeId = nodeId;
  $("detail-drawer").classList.remove("hidden");
  refreshDetailDrawer(appState.currentState);
}

function closeDetailDrawer() {
  appState.selectedNodeId = null;
  $("detail-drawer").classList.add("hidden");
}

function refreshDetailDrawer(state) {
  if (!state || !appState.selectedNodeId) return;
  const node = (state.nodes || []).find((n) => n.id === appState.selectedNodeId);
  if (!node) return;

  $("drawer-agent").textContent = `${node.agent_label} · ${stateLabel(node.live_state)}`;
  $("drawer-agent").style.color = node.color || "#a4f4ed";
  $("drawer-model").textContent = node.model;

  const body = $("drawer-body");
  body.replaceChildren();

  const kv = el("div", "kv-grid");
  const rows = [
    ["会话标题", node.title],
    ["所属项目", `${node.project_name} (${node.branch})`],
    ["当前动作", node.action_text],
    ["本轮耗时", node.elapsed_turn_sec > 0 ? formatDuration(node.elapsed_turn_sec) : "—"],
    ["最近活动", formatAgo(node.idle_since_sec)],
    ["总计 Token", formatNumber(node.tokens?.total || 0)],
    ["输入 / 输出", `${formatNumber(node.tokens?.input || 0)} / ${formatNumber(node.tokens?.output || 0)}`],
    ["缓存读 / 写", `${formatNumber(node.tokens?.cache_read || 0)} / ${formatNumber(node.tokens?.cache_write || 0)}`],
    [
      "上下文水位",
      node.context?.ratio != null
        ? `${formatCompact(node.context.used)} / ${formatCompact(node.context.max)} (${(
            node.context.ratio * 100
          ).toFixed(1)}%)`
        : "模型未上报上下文上限",
    ],
    [
      "费用口径",
      node.cost?.reported != null
        ? `官方上报 ${formatCost(node.cost.reported, node.cost.reported_currency || "USD")}`
        : node.cost?.estimated != null
        ? `本地估算 ${formatCost(node.cost.estimated, node.cost.currency)}`
        : "未上报",
    ],
  ];

  for (const [k, v] of rows) {
    kv.append(el("div", "kv-k", k), el("div", "kv-v mono", v));
  }
  body.append(kv);

  if ((node.recent_tools || []).length > 0) {
    body.append(el("div", "drawer-section-title", "最近工具动作"));
    for (const t of node.recent_tools) {
      body.append(el("div", "tool-pill", `[${t.status}] ${t.label}`));
    }
  }

  const openLink = $("drawer-open-dimo");
  if (!state.is_demo && isValidDimoLink(node.link)) {
    openLink.href = node.link;
    openLink.classList.remove("hidden");
  } else {
    openLink.href = "#";
    openLink.classList.add("hidden");
  }
}

// ==================== 超新星演示（视觉演示模式） ====================

function toggleAwakeningMode(forceState) {
  const next = forceState !== undefined ? Boolean(forceState) : !appState.demoActive;
  if (next === appState.demoActive) return;

  if (next && appState.replayActive) exitReplayMode();
  appState.demoActive = next;
  scene.setAwakening(next);
  $("btn-awakening").classList.toggle("active", next);

  const banner = $("mode-banner");
  if (next) {
    banner.textContent = "模拟数据 · 不入账";
    banner.className = "mode-banner";
    audio.play("awakening");
    appState.demoRunner = new AwakeningDemoRunner();
    renderAll(appState.demoRunner.nextState());
    appState.demoTimer = setInterval(() => {
      if (appState.demoActive) {
        renderAll(appState.demoRunner.nextState());
      }
    }, 1200);
  } else {
    clearInterval(appState.demoTimer);
    appState.demoTimer = null;
    banner.classList.add("hidden");
    if (appState.realState) renderAll(appState.realState);
  }
}

// ==================== 轨道回放（历史回放模式） ====================

async function enterReplayMode() {
  if (appState.demoActive) toggleAwakeningMode(false);
  try {
    const res = await fetchReplayFrames(120);
    const frames = res.frames || [];
    if (frames.length === 0) {
      $("dragon-state-tag").textContent = "暂无足够历史帧，运行数秒后即可体验轨道回放";
      return;
    }
    appState.replayActive = true;
    appState.replayFrames = frames;
    appState.replayIndex = frames.length - 1;
    $("btn-replay").classList.add("active");
    $("replay-bar").classList.remove("hidden");
    const slider = $("replay-slider");
    slider.min = "0";
    slider.max = String(frames.length - 1);
    slider.value = String(appState.replayIndex);

    const banner = $("mode-banner");
    banner.textContent = "REPLAY · 轨道回放历史回放";
    banner.className = "mode-banner replay";
    applyReplayFrame(appState.replayIndex);
  } catch (err) {
    console.error("Failed to load replay frames:", err);
  }
}

function applyReplayFrame(idx) {
  const f = appState.replayFrames[idx];
  if (!f || !appState.realState) return;
  $("replay-time-label").textContent = formatClock(f.ts);
  const s = f.summary || {};
  const replayNodes = (s.active_nodes || []).map((n) => ({
    ...n,
    link: `dimo://conversation/${n.id}`,
    title: n.agent_label,
    project_name: appState.realState.projects?.find(p=>p.key===n.project_key)?.name || "历史快照",
    branch: "—",
    parent_id: null,
    tokens: { input: 0, output: 0, cache_read: 0, cache_write: 0, total: 0 },
    context: n.context || { used: null, max: null, ratio: null },
    cost: { reported: null, estimated: null, currency: "USD" },
    pending_permission_count: 0,
    elapsed_turn_sec: 0,
    idle_since_sec: 0,
    recent_tools: [],
  }));
  const synthetic = {
    ...appState.realState,
    ts: f.ts,
    summary: {
      ...appState.realState.summary,
      active_agents: f.active_count,
      active_collaborations: f.collab_count,
      pending_permissions: f.pending_count,
      dragon_energy: s.dragon_energy ?? 0.25,
    },
    usage: {...appState.realState.usage, today: {total:s.today_total||0}},
    projects: (s.projects||[]).map(p=>({...p,name:appState.realState.projects?.find(item=>item.key===p.key)?.name})),
    nodes: replayNodes,
    edges: s.edges||[],
    permissions: [],
    pulses: [],
  };
  renderAll(synthetic);
}

function exitReplayMode() {
  appState.replayActive = false;
  clearInterval(appState.replayTimer);
  appState.replayTimer = null;
  $("replay-play-btn").textContent = "▶ 播放";
  $("btn-replay").classList.remove("active");
  $("replay-bar").classList.add("hidden");
  $("mode-banner").classList.add("hidden");
  if (appState.realState) renderAll(appState.realState);
}

// ==================== 设置与单价编辑器 ====================

function openSettingsModal() {
  const st = appState.settings || appState.realState?.settings || {};
  $("set-quality").value = st.quality || "standard";
  $("set-sound").checked = Boolean(audio.enabled);
  $("set-privacy").checked = Boolean(st.privacy_mode);

  const editor = $("pricing-editor");
  editor.replaceChildren();
  const hdr = el("div", "price-row header");
  hdr.append(
    el("span", "", "模型"),
    el("span", "", "输入"),
    el("span", "", "输出"),
    el("span", "", "缓存读"),
    el("span", "", "缓存写")
  );
  editor.append(hdr);

  const rules = st.pricing_rules || {};
  for (const [model, rule] of Object.entries(rules)) {
    const row = el("div", "price-row");
    row.dataset.model = model;
    row.append(el("span", "mono", model));
    for (const field of ["input", "output", "cache_read", "cache_write"]) {
      const inp = document.createElement("input");
      inp.type = "number";
      inp.step = "0.05";
      inp.min = "0";
      inp.className = "price-input";
      inp.dataset.field = field;
      inp.value = String(rule[field] ?? 0);
      row.append(inp);
    }
    editor.append(row);
  }
  $("settings-modal").classList.remove("hidden");
}

async function handleSaveSettings() {
  const quality = $("set-quality").value;
  const soundEnabled = $("set-sound").checked;
  const privacyMode = $("set-privacy").checked;

  const pricingRules = {};
  for (const row of $("pricing-editor").querySelectorAll(".price-row[data-model]")) {
    const model = row.dataset.model;
    const rule = {};
    for (const inp of row.querySelectorAll("input[data-field]")) {
      rule[inp.dataset.field] = Number(inp.value || 0);
    }
    pricingRules[model] = rule;
  }

  try {
    const updated = await saveSettingsApi({
      quality,
      sound_enabled: soundEnabled,
      privacy_mode: privacyMode,
      pricing_rules: pricingRules,
    });
    appState.settings = updated;
    scene.setQuality(quality);
    audio.setEnabled(soundEnabled);
    syncToolbarIcons();
    $("settings-modal").classList.add("hidden");
  } catch (err) {
    $("settings-hint").textContent = `保存失败：${err.message}`;
  }
}

function syncToolbarIcons() {
  $("btn-sound").textContent = audio.enabled ? "🔊" : "🔇";
  $("btn-sound").classList.toggle("active", audio.enabled);
  const priv = Boolean(appState.settings?.privacy_mode);
  $("btn-privacy").classList.toggle("active", priv);
}

// ==================== 事件绑定与启动 ====================

function bindEvents() {
  $("btn-awakening").addEventListener("click", () => toggleAwakeningMode());
  $("btn-replay").addEventListener("click", () =>
    appState.replayActive ? exitReplayMode() : enterReplayMode()
  );
  $("btn-mini").addEventListener("click", () => openMiniWindowApi().catch(() => {}));
  $("btn-reset-cam").addEventListener("click", () => scene.resetCamera());
  $("btn-focus-active").addEventListener("click", () => scene.focusActive());
  $("drawer-close").addEventListener("click", closeDetailDrawer);

  $("btn-sound").addEventListener("click", () => {
    audio.setEnabled(!audio.enabled);
    syncToolbarIcons();
  });

  $("btn-privacy").addEventListener("click", async () => {
    const next = !Boolean(appState.settings?.privacy_mode);
    appState.settings = await saveSettingsApi({ privacy_mode: next }).catch(() => appState.settings);
    syncToolbarIcons();
  });

  $("btn-settings").addEventListener("click", openSettingsModal);
  $("settings-close").addEventListener("click", () => $("settings-modal").classList.add("hidden"));
  $("settings-save").addEventListener("click", handleSaveSettings);

  // 连点龙脉徽标 3 次彩蛋触发「超新星演示」
  $("brand-logo").addEventListener("click", () => {
    const now = performance.now();
    appState.brandClicks = appState.brandClicks.filter((t) => now - t < 1200);
    appState.brandClicks.push(now);
    if (appState.brandClicks.length >= 3) {
      appState.brandClicks = [];
      toggleAwakeningMode();
    }
  });

  // 用量范围切换
  $("usage-range-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-range]");
    if (!btn) return;
    appState.usageRange = btn.dataset.range;
    for (const b of $("usage-range-tabs").querySelectorAll(".tab-btn")) {
      b.classList.toggle("active", b === btn);
    }
    if (appState.currentState) renderRightPanel(appState.currentState);
  });

  // 模型排行 / 供应商独立账本切换
  $("right-list-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-tab]");
    if (!btn) return;
    appState.rightTab = btn.dataset.tab;
    for (const b of $("right-list-tabs").querySelectorAll(".mini-tab")) {
      b.classList.toggle("active", b === btn);
    }
    if (appState.currentState) renderRightPanel(appState.currentState);
  });

  // 底部波形 / 7日趋势切换
  $("chart-mode-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-mode]");
    if (!btn) return;
    appState.chartMode = btn.dataset.mode;
    for (const b of $("chart-mode-tabs").querySelectorAll(".tab-btn")) {
      b.classList.toggle("active", b === btn);
    }
    if (appState.currentState) {
      drawTimelineChart(
        $("burn-chart-canvas"),
        appState.chartMode,
        appState.currentState.usage?.burn,
        appState.currentState.usage?.daily
      );
    }
  });

  // 轨道回放控件
  $("replay-slider").addEventListener("input", (e) => {
    appState.replayIndex = Number(e.target.value);
    applyReplayFrame(appState.replayIndex);
  });
  $("replay-exit-btn").addEventListener("click", exitReplayMode);
  $("replay-play-btn").addEventListener("click", () => {
    if (appState.replayTimer) {
      clearInterval(appState.replayTimer);
      appState.replayTimer = null;
      $("replay-play-btn").textContent = "▶ 播放";
    } else {
      $("replay-play-btn").textContent = "⏸ 暂停";
      appState.replayTimer = setInterval(() => {
        appState.replayIndex = (appState.replayIndex + 1) % appState.replayFrames.length;
        $("replay-slider").value = String(appState.replayIndex);
        applyReplayFrame(appState.replayIndex);
      }, 650);
    }
  });

  window.addEventListener("resize", () => {
    if (appState.currentState) {
      drawTimelineChart(
        $("burn-chart-canvas"),
        appState.chartMode,
        appState.currentState.usage?.burn,
        appState.currentState.usage?.daily
      );
    }
  });
}

async function boot() {
  bindEvents();
  scene.start();

  try {
    const initial = await fetchState();
    document.getElementById("static-fallback")?.remove();
    appState.realState = initial;
    appState.settings = initial.settings || {};
    if (appState.settings.quality) scene.setQuality(appState.settings.quality);
    syncToolbarIcons();
    renderAll(initial);
  } catch (err) {
    $("dragon-state-tag").textContent = `初始化等待本地服务响应：${err.message}`;
  }

  subscribeStateStream(
    (st) => {
      appState.realState = st;
      if (st.settings) {
        appState.settings = st.settings;
        syncToolbarIcons();
      }
      if (!appState.demoActive && !appState.replayActive) {
        renderAll(st);
      }
    },
    (ok) => {
      if (!ok && !appState.demoActive) {
        $("live-pill").classList.add("offline");
        $("live-status-text").textContent = "重连中";
      }
    }
  );
}

boot();
