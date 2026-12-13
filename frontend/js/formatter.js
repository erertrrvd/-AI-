/**
 * 格式化工具：Token、速率、时长、成本与中文状态标签。
 */

export function formatNumber(n) {
  if (n == null || Number.isNaN(Number(n))) return "0";
  return Math.round(Number(n)).toLocaleString("zh-CN");
}

export function formatCompact(n) {
  const v = Number(n || 0);
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(Math.round(v));
}

export function formatRate(r) {
  const v = Number(r || 0);
  if (v >= 1000) return `${(v / 1000).toFixed(1)}K T/s`;
  return `${v.toFixed(1)} T/s`;
}

export function formatDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function formatClock(tsSec) {
  if (!tsSec) return "--:--:--";
  const d = new Date(tsSec * 1000);
  return d.toTimeString().slice(0, 8);
}

export function formatAgo(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  if (s < 3) return "刚刚";
  if (s < 60) return `${s} 秒前`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.floor(h / 24)} 天前`;
}

export function formatCost(val, currency = "USD") {
  if (val == null || Number.isNaN(Number(val))) return "未定价";
  const prefix = currency === "CNY" ? "¥" : "$";
  const v = Number(val);
  if (v < 0.01) return `${prefix}${v.toFixed(4)}`;
  return `${prefix}${v.toFixed(2)}`;
}

export function stateLabel(st) {
  switch (st) {
    case "working":
      return "工作中";
    case "collaborating":
      return "协作中";
    case "waiting_permission":
      return "待审批";
    case "blocked":
      return "受阻";
    case "failed":
      return "异常";
    default:
      return "待命";
  }
}

export function isValidDimoLink(link) {
  return /^dimo:\/\/conversation\/[0-9a-f-]{36}$/i.test(String(link || ""));
}
