/**
 * 「超新星演示」极限视觉演示数据生成器（完全独立于真实账本与真实 Dimo 数据库）。
 * 全程在内存中运行，绝不调用真实 AI、绝不写入账本、界面始终显示模拟演示标识。
 */

const DEMO_NODES_TEMPLATE = [
  {
    id: "demo-0001-0000-0000-000000000001",
    agent_id: "antigravity",
    agent_label: "Antigravity",
    badge: "AG",
    color: "#AD91FF",
    model: "gemini-4-neon",
    project_name: "银河观测站 · 主控编排",
    branch: "main",
    parent_id: null,
    live_state: "collaborating",
    actions: ["正在协调 4 路子行星并汇总架构", "正在审阅 WebGL2 着色器性能报告", "正在派发实时压力测试任务"],
  },
  {
    id: "demo-0002-0000-0000-000000000002",
    agent_id: "codex",
    agent_label: "Codex",
    badge: "CX",
    color: "#58CBFF",
    model: "gpt-6.3-astra",
    project_name: "星云物理渲染器",
    branch: "feat/webgl2-dragon",
    parent_id: "demo-0001-0000-0000-000000000001",
    live_state: "working",
    actions: ["正在编写 Instanced 星云着色器", "正在调优 Catmull-Rom 航线插值", "正在执行 60FPS 帧时验证"],
  },
  {
    id: "demo-0003-0000-0000-000000000003",
    agent_id: "codex",
    agent_label: "Codex",
    badge: "CX",
    color: "#58CBFF",
    model: "gpt-6.3-astra",
    project_name: "增量账本对账引擎",
    branch: "feat/ledger-sync",
    parent_id: "demo-0001-0000-0000-000000000001",
    live_state: "working",
    actions: ["正在核对 usage_updated 累计语义", "正在校验只读 WAL 并发安全"],
  },
  {
    id: "demo-0004-0000-0000-000000000004",
    agent_id: "kimi_code",
    agent_label: "Kimi Code",
    badge: "KM",
    color: "#DCE7F0",
    model: "kimi-code/k3.1-pro",
    project_name: "东方星枢声学合成",
    branch: "feat/web-audio",
    parent_id: "demo-0001-0000-0000-000000000001",
    live_state: "working",
    actions: ["正在合成玉石泛音脉冲包络", "正在校准低频深空共鸣曲线"],
  },
  {
    id: "demo-0005-0000-0000-000000000005",
    agent_id: "deepseek_harness",
    agent_label: "DeepSeek",
    badge: "DS",
    color: "#6486FF",
    model: "deepseek-r2-coder",
    project_name: "Windows 原生宿主守护",
    branch: "feat/win-tray",
    parent_id: "demo-0002-0000-0000-000000000002",
    live_state: "waiting_permission",
    actions: ["等待授权：注册随 Dimo 自启守护测试"],
  },
  {
    id: "demo-0006-0000-0000-000000000006",
    agent_id: "antigravity",
    agent_label: "Antigravity",
    badge: "AG",
    color: "#AD91FF",
    model: "gemini-4-neon",
    project_name: "全链路自动化验收",
    branch: "main",
    parent_id: "demo-0003-0000-0000-000000000003",
    live_state: "working",
    actions: ["正在执行端到端压测断言", "正在生成协作拓扑稳定性报告"],
  },
];

export class AwakeningDemoRunner {
  constructor() {
    this.tick = 0;
    this.totalTokens = 1_284_392;
    this.buckets = Array.from({ length: 30 }, (_, i) => ({
      t: Date.now() / 1000 - (30 - i) * 2,
      total: Math.round(1200 + Math.sin(i * 0.45) * 900 + Math.random() * 800),
      input: 420,
      output: Math.round(180 + Math.random() * 260),
      cache: 900,
    }));
  }

  nextState() {
    this.tick += 1;
    const now = Date.now() / 1000;
    const burst = Math.round(2400 + Math.sin(this.tick * 0.6) * 1600 + Math.random() * 2200);
    this.totalTokens += burst;

    this.buckets.shift();
    this.buckets.push({
      t: now,
      total: burst,
      input: Math.round(burst * 0.24),
      output: Math.round(burst * 0.14),
      cache: Math.round(burst * 0.62),
    });

    const nodes = DEMO_NODES_TEMPLATE.map((tpl, idx) => {
      const tok = Math.round(120_000 + idx * 85_000 + this.tick * (1800 + idx * 350));
      const ctxMax = idx % 2 === 0 ? 1_048_576 : 258_400;
      const ctxUsed = Math.round(ctxMax * (0.28 + ((idx * 13 + this.tick) % 45) / 100));
      return {
        ...tpl,
        // 六个演示会话属于同一个项目，任务名单独作为会话标题。
        project_key: "demo-observatory",
        project_name: "银河观测站",
        link: `dimo://conversation/${tpl.id}`,
        title: `${tpl.project_name}（演示）`,
        session_status: "inprogress",
        action_text: tpl.actions[Math.floor(this.tick / 3 + idx) % tpl.actions.length],
        message_count: 14 + idx * 5 + Math.floor(this.tick / 2),
        pending_permission_count: tpl.live_state === "waiting_permission" ? 1 : 0,
        elapsed_turn_sec: 42 + this.tick * 2 + idx * 17,
        idle_since_sec: 0,
        last_activity_ts: now,
        tokens: {
          input: Math.round(tok * 0.22),
          output: Math.round(tok * 0.11),
          cache_read: Math.round(tok * 0.64),
          cache_write: Math.round(tok * 0.03),
          total: tok,
        },
        context: {
          used: ctxUsed,
          max: ctxMax,
          ratio: Number((ctxUsed / ctxMax).toFixed(3)),
        },
        cost: { reported: null, reported_currency: null, estimated: Number((tok / 1e6 * 2.4).toFixed(3)), currency: "USD" },
        recent_tools: [
          { title: tpl.actions[0], kind: "demo", status: "running", label: tpl.actions[0], updated_at: now },
        ],
      };
    });

    const edges = nodes
      .filter((n) => n.parent_id)
      .map((n) => ({
        id: `${n.parent_id}->${n.id}`,
        source: n.parent_id,
        target: n.id,
        kind: "delegation",
        role: n.project_name,
        delegation_status: "running",
        active: true,
        both_active: true,
        cross_project: false,
      }));

    return {
      ts: now,
      connected: true,
      is_demo: true,
      status_text: "VISUAL DEMO · 超新星演示演练中（模拟数据）",
      summary: {
        active_agents: nodes.length,
        active_collaborations: edges.length,
        pending_permissions: 1,
        total_sessions: nodes.length,
        dragon_energy: 0.96,
      },
      nodes,
      edges,
      agent_groups: [
        { agent_id: "antigravity", label: "Antigravity", color: "#AD91FF", active_count: 2, pending_count: 0, total_count: 2 },
        { agent_id: "codex", label: "Codex", color: "#58CBFF", active_count: 2, pending_count: 0, total_count: 2 },
        { agent_id: "kimi_code", label: "Kimi Code", color: "#DCE7F0", active_count: 1, pending_count: 0, total_count: 1 },
        { agent_id: "deepseek_harness", label: "DeepSeek", color: "#6486FF", active_count: 1, pending_count: 1, total_count: 1 },
      ],
      permissions: [
        {
          conversation_id: nodes[4].id,
          title: "演示告警：注册随 Dimo 自启守护（模拟）",
          agent_label: "DeepSeek",
          link: nodes[4].link,
        },
      ],
      events: [
        { ts: now, kind: "delegation", color: "#A4F4ED", actor: "Antigravity → Codex", text: "派发 GPT-6.3 Astra 星云着色器压测（模拟）", node_id: nodes[1].id },
        { ts: now - 1, kind: "tool_call_upsert", color: "#58CBFF", actor: "Codex", text: "旋臂粒子 星云着色器编译通过（模拟）", node_id: nodes[1].id },
        { ts: now - 3, kind: "permission", color: "#FFC15E", actor: "DeepSeek", text: "等待授权确认（模拟告警）", node_id: nodes[4].id },
        { ts: now - 5, kind: "assistant_text_delta", color: "#AD91FF", actor: "Antigravity", text: "汇总跨 AI 协同结果并点亮星际航线（模拟）", node_id: nodes[0].id },
      ],
      pulses: [
        { type: "token_surge", node_id: nodes[this.tick % nodes.length].id, delta: burst, color: "#A4F4ED" },
      ],
      usage: {
        today: {
          input: Math.round(this.totalTokens * 0.22),
          output: Math.round(this.totalTokens * 0.11),
          cache_read: Math.round(this.totalTokens * 0.64),
          cache_write: Math.round(this.totalTokens * 0.03),
          total: this.totalTokens,
          sessions: 6,
        },
        last_hour: { input: 162000, output: 81000, cache_read: 492000, cache_write: 19000, total: 754000, sessions: 6 },
        last_7d: { input: 2450000, output: 910000, cache_read: 9820000, cache_write: 180000, total: 13360000, sessions: 18 },
        all_snapshots: { input: 5400000, output: 1920000, cache_read: 22800000, cache_write: 410000, total: 30530000, sessions: 24 },
        burn: {
          window_sec: 60,
          rate_10s: Math.round(burst / 1.5),
          rate_60s: Math.round(burst / 1.8),
          output_rate_60s: Math.round((burst * 0.14) / 1.8),
          last_60s_total: this.buckets.reduce((s, b) => s + b.total, 0),
          buckets: this.buckets,
        },
        daily: [
          { label: "12-06", total: 1120000 },
          { label: "12-07", total: 1890000 },
          { label: "12-08", total: 2430000 },
          { label: "12-09", total: 1680000 },
          { label: "12-10", total: 3120000 },
          { label: "12-11", total: 4210000 },
          { label: "12-12", total: this.totalTokens },
        ],
        models: [
          { model: "gpt-6.3-astra", color: "#58CBFF", total: 682000, estimated_cost: 3.42, has_price: true },
          { model: "gemini-4-neon", color: "#AD91FF", total: 418000, estimated_cost: 1.86, has_price: true },
          { model: "kimi-code/k3.1-pro", color: "#DCE7F0", total: 114000, estimated_cost: 0.29, has_price: true },
          { model: "deepseek-r2-coder", color: "#6486FF", total: 70392, estimated_cost: 0.08, has_price: true },
        ],
        context_peak: { used: 684200, max: 1048576, ratio: 0.6525, label: "Antigravity · gemini-4-neon" },
        estimated_today_cost: 5.65,
        estimated_all_cost: 42.18,
        currency: "USD",
        vendor_sessions: [],
      },
    };
  }
}
