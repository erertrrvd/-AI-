/**
 * 传输层封装（隔离 REST 与 SSE，便于后续平滑迁移到 WebView2 消息桥）。
 */

const TOKEN = document.querySelector('meta[name="nexus-token"]')?.content || "";

function authHeaders(extra = {}) {
  return {
    "X-Nexus-Token": TOKEN,
    ...extra,
  };
}

export async function fetchState() {
  const res = await fetch("/api/v1/state", { headers: authHeaders() });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchReplayFrames(limit = 120) {
  const res = await fetch(`/api/v1/replay?limit=${limit}`, { headers: authHeaders() });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function saveSettingsApi(patch) {
  const res = await fetch("/api/v1/settings", {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function openMiniWindowApi() {
  await fetch("/api/v1/window/mini", { method: "POST", headers: authHeaders() });
}

export async function openMainWindowApi() {
  await fetch("/api/v1/window/main", { method: "POST", headers: authHeaders() });
}

export function subscribeStateStream(onState, onStatus) {
  let es = null;
  let closed = false;
  let retryMs = 800;

  function connect() {
    if (closed) return;
    const url = `/api/v1/stream?token=${encodeURIComponent(TOKEN)}`;
    es = new EventSource(url);

    es.addEventListener("open", () => {
      retryMs = 800;
      onStatus?.(true);
    });

    es.addEventListener("state", (ev) => {
      try {
        const data = JSON.parse(ev.data);
        onState(data);
      } catch (_) {
        // 忽略损坏帧
      }
    });

    es.addEventListener("error", () => {
      onStatus?.(false);
      es?.close();
      if (!closed) {
        setTimeout(connect, retryMs);
        retryMs = Math.min(5000, retryMs * 1.4);
      }
    });
  }

  connect();
  return () => {
    closed = true;
    es?.close();
  };
}
