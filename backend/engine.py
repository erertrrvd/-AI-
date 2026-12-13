"""核心状态聚合引擎：融合 Dimo 实时数据与独立账本，向前端输出统一结构化快照与脉冲事件。"""

from __future__ import annotations

import queue
import re
import threading
import time
from datetime import datetime
from typing import Any

from .config import AppConfig, load_settings, save_settings
from .dimo_reader import DimoReadOnlyReader
from .ledger import NexusLedger

# 品牌配色与可读显示名
AGENT_STYLES: dict[str, dict[str, str]] = {
    "antigravity": {"label": "Antigravity", "color": "#AD91FF", "badge": "AG"},
    "codex": {"label": "Codex", "color": "#58CBFF", "badge": "CX"},
    "kimi_code": {"label": "Kimi Code", "color": "#DCE7F0", "badge": "KM"},
    "deepseek_harness": {"label": "DeepSeek", "color": "#6486FF", "badge": "DS"},
    "claude_code": {"label": "Claude Code", "color": "#F3B579", "badge": "CC"},
    "gemini": {"label": "Gemini", "color": "#9B8BFF", "badge": "GM"},
}

# 工具名到本地可读动作字幕映射
TOOL_LABELS: list[tuple[str, str]] = [
    ("delegate_task", "正在发起 AI 协作委派"),
    ("send_session_input", "正在续接协作子会话"),
    ("thread_wait", "正在等待协作对端答复"),
    ("thread_read", "正在回收协作答复"),
    ("pending_request", "正在处理子会话授权请求"),
    ("orchestrator_capabilities", "正在核验可用协作对端"),
    ("get_session_info", "正在核对会话信息"),
    ("search_web", "正在检索公开资料"),
    ("read_url", "正在读取网页内容"),
    ("view_file", "正在阅读代码文件"),
    ("read", "正在阅读文件"),
    ("write_to_file", "正在编写新文件"),
    ("replace_file", "正在修改代码文件"),
    ("edit", "正在编辑文件"),
    ("run_command", "正在执行终端命令"),
    ("terminal", "正在执行终端命令"),
    ("exec", "正在运行命令检查"),
    ("grep", "正在检索代码符号"),
    ("find", "正在查找项目文件"),
]

# 简单敏感信息脱敏（避免预览意外带入 token/key）
_SECRET_RE = re.compile(
    r"(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{16,}|Bearer\s+[A-Za-z0-9._-]{12,}|AIza[0-9A-Za-z_-]{20,})",
    re.IGNORECASE,
)


def redact_text(text: str, privacy_mode: bool = False, max_len: int = 72) -> str:
    """对标题/预览进行长度限制与敏感片段脱敏。"""
    if not text:
        return ""
    if privacy_mode:
        return "已隐藏（隐私模式）"
    cleaned = " ".join(text.replace("\r", " ").replace("\n", " ").split())
    cleaned = _SECRET_RE.sub("[已脱敏]", cleaned)
    if len(cleaned) > max_len:
        return cleaned[: max_len - 1] + "…"
    return cleaned


def describe_tool_action(title: str, kind: str, privacy_mode: bool = False) -> str:
    """将工具名称或类型映射为简洁可读的中文动作描述。"""
    hay = f"{title} {kind}".lower()
    for needle, label in TOOL_LABELS:
        if needle in hay:
            return label
    if privacy_mode:
        return "正在调用工具"
    if title:
        short = redact_text(title, privacy_mode=False, max_len=28)
        return f"正在执行：{short}"
    return "正在调用工具"


def agent_meta(agent_id: str) -> dict[str, str]:
    key = (agent_id or "unknown").lower()
    if key in AGENT_STYLES:
        return AGENT_STYLES[key]
    return {"label": agent_id or "Unknown AI", "color": "#7FE8DF", "badge": (agent_id[:2] or "AI").upper()}


def match_pricing_rule(model: str, rules: dict[str, dict[str, float]]) -> dict[str, float] | None:
    """按精确匹配或前缀匹配寻找自定义估算单价规则。"""
    if not model:
        return None
    low = model.lower()
    if low in rules:
        return rules[low]
    for k, rule in rules.items():
        if k.lower() in low or low in k.lower():
            return rule
    return None


def estimate_cost(
    model: str,
    inp: int,
    outp: int,
    cache_read: int,
    cache_write: int,
    rules: dict[str, dict[str, float]],
) -> float | None:
    rule = match_pricing_rule(model, rules)
    if not rule:
        return None
    val = (
        inp * float(rule.get("input", 0.0))
        + outp * float(rule.get("output", 0.0))
        + cache_read * float(rule.get("cache_read", 0.0))
        + cache_write * float(rule.get("cache_write", 0.0))
    ) / 1_000_000.0
    return round(val, 5)


class NexusEngine:
    """后台采集与状态计算中枢。"""

    def __init__(self, config: AppConfig) -> None:
        self.config = config
        self.reader = DimoReadOnlyReader(config.dimo_db_path)
        self.ledger = NexusLedger(config.ledger_db_path)
        self.settings = load_settings()

        self._lock = threading.RLock()
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._subscribers: list[queue.Queue[dict[str, Any]]] = []

        self._boot_ts = time.time()
        self._last_state: dict[str, Any] = self._empty_state("正在初始化龙脉观测舱…")
        self._last_pulses: list[dict[str, Any]] = []
        self._prev_turn_states: dict[str, str] = {}
        self._prev_delegation_ids: set[str] = set()
        self._first_cycle = True

    def start(self) -> None:
        """启动后台只读轮询线程。"""
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop_event.clear()
        # 启动时同步做一次首次采样，避免前端打开时短暂空白
        self.poll_once()
        self._thread = threading.Thread(target=self._run_loop, name="NexusEngineLoop", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread is not None:
            self._thread.join(timeout=2.0)
        self.reader.close()
        self.ledger.close()

    def subscribe(self) -> queue.Queue[dict[str, Any]]:
        q: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=32)
        with self._lock:
            self._subscribers.append(q)
        return q

    def unsubscribe(self, q: queue.Queue[dict[str, Any]]) -> None:
        with self._lock:
            if q in self._subscribers:
                self._subscribers.remove(q)

    def get_state(self) -> dict[str, Any]:
        with self._lock:
            return self._last_state

    def get_settings(self) -> dict[str, Any]:
        with self._lock:
            return dict(self.settings)

    def update_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self.settings = save_settings(patch)
        self.poll_once()
        return self.get_settings()

    def get_replay_frames(self, limit: int = 120) -> list[dict[str, Any]]:
        return self.ledger.get_replay_frames(limit=limit)

    def _broadcast(self, payload: dict[str, Any]) -> None:
        with self._lock:
            subs = list(self._subscribers)
        for q in subs:
            try:
                q.put_nowait(payload)
            except queue.Full:
                try:
                    q.get_nowait()
                    q.put_nowait(payload)
                except Exception:
                    pass

    def _run_loop(self) -> None:
        while not self._stop_event.is_set():
            active = self.poll_once()
            interval = self.config.poll_active_sec if active else self.config.poll_idle_sec
            self._stop_event.wait(interval)

    def _empty_state(self, message: str) -> dict[str, Any]:
        now = time.time()
        return {
            "ts": now,
            "connected": False,
            "status_text": message,
            "db_path": str(self.config.dimo_db_path),
            "summary": {
                "active_agents": 0,
                "active_collaborations": 0,
                "pending_permissions": 0,
                "total_sessions": 0,
                "dragon_energy": 0.08,
            },
            "nodes": [],
            "edges": [],
            "agent_groups": [],
            "permissions": [],
            "events": [],
            "pulses": [],
            "usage": {
                "today": {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0, "total": 0, "sessions": 0},
                "last_hour": {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0, "total": 0, "sessions": 0},
                "last_7d": {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0, "total": 0, "sessions": 0},
                "all_snapshots": {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0, "total": 0, "sessions": 0},
                "burn": {"window_sec": 60, "rate_10s": 0.0, "rate_60s": 0.0, "output_rate_60s": 0.0, "last_60s_total": 0, "buckets": []},
                "daily": [],
                "models": [],
                "context_peak": {"used": 0, "max": 0, "ratio": 0.0, "label": "暂无数据"},
                "estimated_today_cost": None,
                "estimated_all_cost": None,
                "currency": self.settings.get("pricing_currency", "USD"),
                "vendor_sessions": [],
            },
            "settings": self.settings,
        }

    def poll_once(self) -> bool:
        """执行一次完整采集、增量入账与拓扑构建。返回当前是否存在活跃 AI。"""
        now = time.time()
        cursors = self.ledger.get_cursors()
        raw = self.reader.read_snapshot(cursors, max_sessions=self.config.max_recent_sessions)

        if not raw.get("available"):
            with self._lock:
                # 瞬态锁等待时保留上次节点画面，仅标记同步提示
                if raw.get("transient") and self._last_state.get("nodes"):
                    st = dict(self._last_state)
                    st["ts"] = now
                    st["status_text"] = raw.get("error") or "同步等待中"
                    self._last_state = st
                else:
                    self._last_state = self._empty_state(raw.get("error") or "未连接 Dimo")
                snapshot = self._last_state
            self._broadcast(snapshot)
            return False

        privacy = bool(self.settings.get("privacy_mode", False))
        pricing_rules = self.settings.get("pricing_rules", {})
        currency = str(self.settings.get("pricing_currency", "USD"))

        sessions_list: list[dict[str, Any]] = raw["sessions"]
        sessions_by_id = {s["id"]: s for s in sessions_list}
        turns_by_sid: dict[str, dict[str, Any]] = raw["turns"]
        tools_by_sid: dict[str, list[dict[str, Any]]] = raw["tools"]
        usage_snaps: dict[str, dict[str, Any]] = raw["usage_snapshots"]
        delegations: list[dict[str, Any]] = raw["delegations"]
        relations: list[dict[str, Any]] = raw["relations"]
        permissions: list[dict[str, Any]] = raw["permissions"]
        recent_events: list[dict[str, Any]] = raw["recent_events"]

        # 1. 将新采集到的 usage_updated 事件核算进独立账本
        confirmed_deltas = self.ledger.ingest_usage_events(raw["usage_events"], sessions_by_id)

        # 2. 构建待审批索引与最新文本事件索引
        perms_by_sid: dict[str, list[dict[str, Any]]] = {}
        for pm in permissions:
            perms_by_sid.setdefault(pm["conversation_id"], []).append(pm)

        recent_text_ts: dict[str, float] = {}
        for ev in recent_events:
            if ev["event_kind"] == "assistant_text_delta":
                cid = ev["conversation_id"]
                ts = ev["created_at"] or 0.0
                if ts > recent_text_ts.get(cid, 0.0):
                    recent_text_ts[cid] = ts

        # 3. 整理去重后的父子协作边
        edge_map: dict[tuple[str, str], dict[str, Any]] = {}

        def _upsert_edge(
            parent_id: str,
            child_id: str,
            kind: str,
            role: str = "",
            delegation_status: str | None = None,
            run_id: str | None = None,
            created_at: float | None = None,
            updated_at: float | None = None,
        ) -> None:
            if parent_id == child_id:
                return
            if parent_id not in sessions_by_id or child_id not in sessions_by_id:
                return
            key = (parent_id, child_id)
            cur = edge_map.get(key)
            if cur is None:
                edge_map[key] = {
                    "id": f"{parent_id}->{child_id}",
                    "source": parent_id,
                    "target": child_id,
                    "kind": kind,
                    "role": role,
                    "delegation_status": delegation_status or "linked",
                    "run_id": run_id,
                    "created_at": created_at,
                    "updated_at": updated_at or created_at,
                }
            else:
                if role and not cur["role"]:
                    cur["role"] = role
                if delegation_status:
                    cur["delegation_status"] = delegation_status
                if run_id:
                    cur["run_id"] = run_id
                if updated_at and (not cur["updated_at"] or updated_at > cur["updated_at"]):
                    cur["updated_at"] = updated_at

        for d in delegations:
            _upsert_edge(
                d["parent_id"],
                d["child_id"],
                kind="delegation",
                role=d["role"],
                delegation_status=d["status"],
                run_id=d["run_id"],
                created_at=d["created_at"],
                updated_at=d["updated_at"],
            )
        for rel in relations:
            _upsert_edge(
                rel["parent_id"],
                rel["child_id"],
                kind=rel["kind"],
                created_at=rel["created_at"],
            )
        for s in sessions_list:
            if s.get("parent_session_id"):
                _upsert_edge(
                    s["parent_session_id"],
                    s["id"],
                    kind="delegation",
                    created_at=s.get("created_at"),
                    updated_at=s.get("updated_at"),
                )

        # 建立父->子列表，辅助判断父会话是否在等待活跃子会话
        children_by_parent: dict[str, list[str]] = {}
        for edge in edge_map.values():
            children_by_parent.setdefault(edge["source"], []).append(edge["target"])

        # 4. 构造每个 AI 会话节点（核心：实时活跃判定绝不仅仅看 delegation.status）
        nodes: list[dict[str, Any]] = []
        active_node_ids: set[str] = set()
        pulses: list[dict[str, Any]] = []

        # 先记录哪些节点有活跃轮次，便于父节点判断“等待子会话返回”
        def _is_turn_active(s: dict[str, Any], turn: dict[str, Any] | None) -> bool:
            if turn and turn["status"] in ("running", "pending", "queued", "blocked"):
                return True
            if s.get("active_turn_id") and (not turn or turn["status"] not in ("completed", "failed", "cancelled", "interrupted")):
                return True
            return False

        raw_active_map = {
            s["id"]: _is_turn_active(s, turns_by_sid.get(s["id"]))
            for s in sessions_list
        }

        for s in sessions_list:
            sid = s["id"]
            turn = turns_by_sid.get(sid)
            tools = tools_by_sid.get(sid, [])
            sid_perms = perms_by_sid.get(sid, [])
            snap = usage_snaps.get(sid)
            meta = agent_meta(s["agent_id"])

            is_active = raw_active_map.get(sid, False)
            running_tool = next((t for t in tools if t["status"] in ("running", "pending")), None)
            latest_tool = tools[0] if tools else None
            has_active_child = any(raw_active_map.get(cid, False) for cid in children_by_parent.get(sid, []))

            # 判定语义状态与实时动作字幕（严格基于真实数据库证据）
            if sid_perms:
                live_state = "waiting_permission"
                action_text = f"等待授权：{redact_text(sid_perms[0]['title'], privacy, 32)}"
            elif running_tool is not None and is_active:
                live_state = "working"
                action_text = describe_tool_action(running_tool["title"], running_tool["kind"], privacy)
            elif turn and turn["status"] == "blocked":
                live_state = "blocked"
                action_text = "当前轮次受阻，等待处理"
            elif is_active and has_active_child and (
                latest_tool and "thread_wait" in (latest_tool["title"] or "").lower()
            ):
                live_state = "collaborating"
                action_text = "正在等待协作子会话回传"
            elif is_active and (now - recent_text_ts.get(sid, 0.0) <= 6.0):
                live_state = "working"
                action_text = "正在生成回复内容"
            elif is_active and has_active_child:
                live_state = "collaborating"
                action_text = "正在与子会话协同推进"
            elif is_active:
                live_state = "working"
                if turn and turn["status"] in ("pending", "queued"):
                    action_text = "排队等待执行"
                else:
                    action_text = "正在处理当前任务"
            elif turn and turn["status"] == "failed":
                live_state = "failed"
                action_text = "上轮任务异常结束"
            elif turn and turn["status"] == "completed":
                live_state = "idle"
                action_text = "本轮已完成 · 待命"
            else:
                live_state = "idle"
                action_text = "待命中"

            if live_state in ("working", "collaborating", "waiting_permission", "blocked"):
                active_node_ids.add(sid)

            # 计算上下文水位（缺失上限时不臆造）
            ctx_used = snap["context_used"] if snap and snap["context_used"] is not None else None
            ctx_max = snap["context_window_max"] if snap and snap["context_window_max"] else None
            ctx_ratio = (
                min(1.0, max(0.0, ctx_used / float(ctx_max)))
                if (ctx_used is not None and ctx_max and ctx_max > 0)
                else None
            )

            model_name = (snap["model"] if snap and snap["model"] else "") or s["model"] or (turn["model"] if turn else "") or "未上报模型"
            tok_in = snap["input_tokens"] if snap else 0
            tok_out = snap["output_tokens"] if snap else 0
            tok_cr = snap["cache_read_tokens"] if snap else 0
            tok_cw = snap["cache_write_tokens"] if snap else 0
            tok_total = snap["total_tokens"] if snap else 0
            reported_cost = snap["cost_amount"] if snap else None
            est_cost = estimate_cost(model_name, tok_in, tok_out, tok_cr, tok_cw, pricing_rules)

            last_activity_ts = max(
                filter(
                    None,
                    [
                        s.get("updated_at"),
                        turn.get("updated_at") if turn else None,
                        latest_tool.get("updated_at") if latest_tool else None,
                        snap.get("last_usage_at") if snap else None,
                    ],
                ),
                default=now,
            )
            elapsed_turn_sec = (
                max(0, int(now - turn["started_at"]))
                if (is_active and turn and turn.get("started_at"))
                else 0
            )

            # 检测状态跃迁以触发瞬态脉冲事件
            prev_st = self._prev_turn_states.get(sid)
            if not self._first_cycle and prev_st != live_state:
                if live_state in ("working", "collaborating"):
                    pulses.append({"type": "wake", "node_id": sid, "color": meta["color"]})
                elif live_state == "waiting_permission":
                    pulses.append({"type": "permission", "node_id": sid, "color": "#FFC15E"})
                elif prev_st in ("working", "collaborating") and live_state == "idle":
                    pulses.append(
                        {
                            "type": "complete",
                            "node_id": sid,
                            "parent_id": s.get("parent_session_id"),
                            "color": "#6CE7B0",
                        }
                    )
            self._prev_turn_states[sid] = live_state

            display_title = redact_text(
                s["name"] or (turn["preview"] if turn else "") or f"{meta['label']} 会话",
                privacy_mode=privacy,
                max_len=48,
            )

            nodes.append(
                {
                    "id": sid,
                    "link": f"dimo://conversation/{sid}",
                    "title": display_title,
                    "agent_id": s["agent_id"],
                    "agent_label": meta["label"],
                    "badge": meta["badge"],
                    "color": meta["color"],
                    "model": model_name,
                    "project_key": s.get("project_id") or s.get("workspace_id") or "unknown",
                    "project_name": redact_text(s["project_name"], privacy, 36),
                    "branch": s["branch"],
                    "parent_id": s.get("parent_session_id"),
                    "live_state": live_state,
                    "session_status": s["status"],
                    "action_text": action_text,
                    "message_count": s["message_count"],
                    "pending_permission_count": len(sid_perms),
                    "elapsed_turn_sec": elapsed_turn_sec,
                    "idle_since_sec": max(0, int(now - last_activity_ts)),
                    "last_activity_ts": last_activity_ts,
                    "tokens": {
                        "input": tok_in,
                        "output": tok_out,
                        "cache_read": tok_cr,
                        "cache_write": tok_cw,
                        "total": tok_total,
                    },
                    "context": {
                        "used": ctx_used,
                        "max": ctx_max,
                        "ratio": round(ctx_ratio, 4) if ctx_ratio is not None else None,
                    },
                    "cost": {
                        "reported": reported_cost,
                        "reported_currency": snap["cost_currency"] if snap else None,
                        "estimated": est_cost,
                        "currency": currency,
                    },
                    "recent_tools": [
                        {
                            "title": redact_text(t["title"], privacy, 44),
                            "kind": t["kind"],
                            "status": t["status"],
                            "label": describe_tool_action(t["title"], t["kind"], privacy),
                            "updated_at": t["updated_at"],
                        }
                        for t in tools[:4]
                    ],
                }
            )

        # 5. 完善边实时活跃属性（只有子会话正在运行/委派中，或父活跃且子刚在 60 秒内交互才点亮）
        edges: list[dict[str, Any]] = []
        active_collab_count = 0
        nodes_by_id = {n["id"]: n for n in nodes}
        for edge in edge_map.values():
            src_active = edge["source"] in active_node_ids
            dst_active = edge["target"] in active_node_ids
            dst_node_full = nodes_by_id.get(edge["target"])
            recently_synced = bool(
                src_active
                and dst_node_full
                and (now - float(dst_node_full.get("last_activity_ts") or 0.0) <= 60.0)
            )
            is_live_edge = (
                dst_active
                or edge["delegation_status"] in ("running", "preparing")
                or recently_synced
            )
            if is_live_edge:
                active_collab_count += 1
            if not self._first_cycle and edge["id"] not in self._prev_delegation_ids:
                pulses.append(
                    {
                        "type": "delegation",
                        "source": edge["source"],
                        "target": edge["target"],
                        "color": "#A4F4ED",
                    }
                )
            self._prev_delegation_ids.add(edge["id"])

            src_node = sessions_by_id.get(edge["source"], {})
            dst_node = sessions_by_id.get(edge["target"], {})
            cross_project = bool(
                src_node.get("project_id")
                and dst_node.get("project_id")
                and src_node.get("project_id") != dst_node.get("project_id")
            )
            edges.append(
                {
                    **edge,
                    "active": is_live_edge,
                    "both_active": src_active and dst_active,
                    "cross_project": cross_project,
                }
            )

        # Token 增量触发龙鳞波动脉冲
        for d in confirmed_deltas:
            if not self._first_cycle:
                pulses.append(
                    {
                        "type": "token_surge",
                        "node_id": d["conversation_id"],
                        "delta": d["total_delta"],
                        "output_delta": d["output_delta"],
                        "color": agent_meta(d["agent_id"])["color"],
                    }
                )

        # 6. 构造左侧 Agent 分组统计
        groups_map: dict[str, dict[str, Any]] = {}
        for n in nodes:
            aid = n["agent_id"]
            g = groups_map.setdefault(
                aid,
                {
                    "agent_id": aid,
                    "label": n["agent_label"],
                    "color": n["color"],
                    "badge": n["badge"],
                    "active_count": 0,
                    "pending_count": 0,
                    "total_count": 0,
                    "total_tokens": 0,
                },
            )
            g["total_count"] += 1
            g["total_tokens"] += n["tokens"]["total"]
            if n["live_state"] in ("working", "collaborating", "waiting_permission", "blocked"):
                g["active_count"] += 1
            g["pending_count"] += n["pending_permission_count"]
        agent_groups = sorted(
            groups_map.values(),
            key=lambda x: (-x["active_count"], -x["pending_count"], -x["total_tokens"]),
        )

        # 7. 构造可读实时协作事件流
        events_feed = self._build_event_feed(recent_events, delegations, permissions, nodes, privacy)

        # 8. 汇总 Token 用量（独立账本时间范围 + Dimo 全量快照权威核验 + 供应商侧独立口径）
        today_key = datetime.now().strftime("%Y-%m-%d")
        today_usage = self.ledger.get_range_totals(day_key=today_key)
        hour_usage = self.ledger.get_range_totals(since_ts=now - 3600)
        week_usage = self.ledger.get_range_totals(since_ts=now - 7 * 86400)
        burn = self.ledger.get_burn_series(window_sec=60, buckets=30)
        daily_history = self.ledger.get_daily_history(days=7)

        # 全量 Dimo 快照汇总（不与 vendor_usage_sessions 混加）
        snap_in = sum(u["input_tokens"] for u in usage_snaps.values())
        snap_out = sum(u["output_tokens"] for u in usage_snaps.values())
        snap_cr = sum(u["cache_read_tokens"] for u in usage_snaps.values())
        snap_cw = sum(u["cache_write_tokens"] for u in usage_snaps.values())
        snap_tot = sum(u["total_tokens"] for u in usage_snaps.values())

        # 按模型聚合（优先结合账本与全量快照）
        model_totals: dict[str, dict[str, Any]] = {}
        for cid, u in usage_snaps.items():
            m = u["model"] or (sessions_by_id.get(cid, {}).get("model") or "unknown")
            aid = sessions_by_id.get(cid, {}).get("agent_id") or "unknown"
            entry = model_totals.setdefault(
                m,
                {
                    "model": m,
                    "agent_id": aid,
                    "color": agent_meta(aid)["color"],
                    "input": 0,
                    "output": 0,
                    "cache_read": 0,
                    "cache_write": 0,
                    "total": 0,
                    "sessions": 0,
                    "estimated_cost": 0.0,
                    "has_price": False,
                },
            )
            entry["input"] += u["input_tokens"]
            entry["output"] += u["output_tokens"]
            entry["cache_read"] += u["cache_read_tokens"]
            entry["cache_write"] += u["cache_write_tokens"]
            entry["total"] += u["total_tokens"]
            entry["sessions"] += 1
            est = estimate_cost(m, u["input_tokens"], u["output_tokens"], u["cache_read_tokens"], u["cache_write_tokens"], pricing_rules)
            if est is not None:
                entry["estimated_cost"] = round(entry["estimated_cost"] + est, 4)
                entry["has_price"] = True

        models_ranked = sorted(model_totals.values(), key=lambda x: x["total"], reverse=True)[:10]

        # 计算今日估算成本（基于账本今日按模型统计）
        today_start_ts = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
        today_models = self.ledger.get_model_breakdown(since_ts=today_start_ts)
        today_est_sum = 0.0
        today_has_price = False
        for tm in today_models:
            c = estimate_cost(tm["model"], tm["input"], tm["output"], tm["cache_read"], tm["cache_write"], pricing_rules)
            if c is not None:
                today_est_sum += c
                today_has_price = True

        all_est_sum = sum(m["estimated_cost"] for m in models_ranked if m["has_price"])
        all_has_price = any(m["has_price"] for m in models_ranked)

        # 查找当前最受关注会话的上下文水位（优先活跃节点中占比最高者）
        ctx_candidates = [
            n for n in nodes if n["context"]["ratio"] is not None
        ]
        active_ctx = [n for n in ctx_candidates if n["id"] in active_node_ids]
        pick_pool = active_ctx or ctx_candidates
        if pick_pool:
            top_ctx = max(pick_pool, key=lambda n: n["context"]["ratio"] or 0.0)
            context_peak = {
                "used": top_ctx["context"]["used"],
                "max": top_ctx["context"]["max"],
                "ratio": top_ctx["context"]["ratio"],
                "label": f"{top_ctx['agent_label']} · {top_ctx['model']}",
                "node_id": top_ctx["id"],
            }
        else:
            context_peak = {"used": 0, "max": 0, "ratio": None, "label": "上下文上限未上报", "node_id": None}

        # 计算神龙能量等级 [0.08, 1.0]（对数映射防极端值过曝）
        import math

        active_count = len(active_node_ids)
        rate_score = min(1.0, math.log1p(max(0.0, burn["rate_10s"])) / math.log1p(8000.0))
        dragon_energy = min(
            1.0,
            max(
                0.08,
                0.14
                + min(0.45, active_count * 0.18)
                + min(0.22, active_collab_count * 0.11)
                + rate_score * 0.35,
            ),
        )

        # 空间站统计全部未删除会话，工具明细仍限于近期会话。
        visible_nodes = nodes
        def project_entry(key, name):
            return {"key": key, "name": redact_text(name, privacy, 56),
                    "is_global": name.strip().casefold() in ("global", "全局"),
                    "count": 0, "reported": 0, "peak": None}

        atlas = {key: project_entry(key, name) for key, name in raw.get("project_names", {}).items()}
        for sid, key in raw.get("memberships", {}).items():
            if key not in atlas:
                atlas[key] = project_entry(key, "未分组工作区")
            entry = atlas[key]
            entry["count"] += 1
            snap = usage_snaps.get(sid, {})
            used, ceiling = snap.get("context_used"), snap.get("context_window_max")
            if used is None or used < 0 or not ceiling or ceiling <= 0:
                continue
            entry["reported"] += 1
            if not entry["peak"] or used / ceiling > entry["peak"]["ratio"]:
                entry["peak"] = {"id": sid, "used": used, "max": ceiling, "ratio": used / ceiling}

        visible_id_set = {n["id"] for n in visible_nodes}
        visible_edges = [
            e for e in edges if e["source"] in visible_id_set and e["target"] in visible_id_set
        ]

        state = {
            "ts": now,
            "connected": True,
            "status_text": "LIVE · Dimo 实时同步中",
            "db_path": str(self.config.dimo_db_path),
            "summary": {
                "active_agents": active_count,
                "active_collaborations": active_collab_count,
                "pending_permissions": len(permissions),
                "total_sessions": len(sessions_list),
                "dragon_energy": round(dragon_energy, 3),
                "uptime_sec": int(now - self._boot_ts),
            },
            "projects": list(atlas.values()),
            "nodes": visible_nodes,
            "edges": visible_edges,
            "agent_groups": agent_groups,
            "permissions": [
                {
                    **pm,
                    "title": redact_text(pm["title"], privacy, 50),
                    "link": f"dimo://conversation/{pm['conversation_id']}",
                    "agent_label": agent_meta(sessions_by_id.get(pm["conversation_id"], {}).get("agent_id", ""))["label"],
                }
                for pm in permissions
            ],
            "events": events_feed,
            "pulses": pulses[:16],
            "usage": {
                "today": today_usage,
                "last_hour": hour_usage,
                "last_7d": week_usage,
                "all_snapshots": {
                    "input": snap_in,
                    "output": snap_out,
                    "cache_read": snap_cr,
                    "cache_write": snap_cw,
                    "total": snap_tot,
                    "sessions": len(usage_snaps),
                },
                "burn": burn,
                "daily": daily_history,
                "models": models_ranked,
                "context_peak": context_peak,
                "estimated_today_cost": round(today_est_sum, 4) if today_has_price else None,
                "estimated_all_cost": round(all_est_sum, 4) if all_has_price else None,
                "currency": currency,
                "vendor_sessions": raw["vendor_usage"][:12],
            },
            "settings": self.settings,
        }

        # 写入“时光逆鳞”历史回放帧
        self.ledger.record_replay_frame(
            active_count=active_count,
            collab_count=active_collab_count,
            pending_count=len(permissions),
            burn_rate=burn["rate_10s"],
            summary={
                "dragon_energy": round(dragon_energy, 3),
                "today_total": today_usage["total"],
                "projects": [{k: v for k, v in p.items() if k != "name"} for p in atlas.values()],
                "edges": [{"source": e["source"], "target": e["target"], "active": e["active"]}
                          for e in visible_edges],
                "active_nodes": [
                    {
                        "id": n["id"],
                        "project_key": n["project_key"],
                        "context": n["context"],
                        "agent_label": n["agent_label"],
                        "model": n["model"],
                        "color": n["color"],
                        "live_state": n["live_state"],
                        "action_text": n["action_text"],
                    }
                    for n in visible_nodes
                ],
                "top_event": events_feed[0]["text"] if events_feed else "静默盘旋",
            },
            min_interval=4.0 if active_count > 0 else 15.0,
        )

        self._first_cycle = False
        with self._lock:
            self._last_state = state
            self._last_pulses = pulses

        self._broadcast(state)
        return active_count > 0

    def _build_event_feed(
        self,
        recent_events: list[dict[str, Any]],
        delegations: list[dict[str, Any]],
        permissions: list[dict[str, Any]],
        nodes: list[dict[str, Any]],
        privacy: bool,
    ) -> list[dict[str, Any]]:
        node_by_id = {n["id"]: n for n in nodes}
        feed: list[dict[str, Any]] = []

        for pm in permissions:
            n = node_by_id.get(pm["conversation_id"])
            feed.append(
                {
                    "ts": pm["created_at"] or time.time(),
                    "kind": "permission",
                    "color": "#FFC15E",
                    "actor": n["agent_label"] if n else "Agent",
                    "text": f"等待授权：{redact_text(pm['title'], privacy, 40)}",
                    "node_id": pm["conversation_id"],
                }
            )

        for d in delegations[:12]:
            pn = node_by_id.get(d["parent_id"])
            cn = node_by_id.get(d["child_id"])
            p_name = pn["agent_label"] if pn else "主会话"
            c_name = cn["agent_label"] if cn else agent_meta(d["agent_id"])["label"]
            status_map = {
                "running": "正在协作执行",
                "completed": "完成首轮委派",
                "failed": "委派执行异常",
                "cancelled": "委派已取消",
                "preparing": "正在初始化协作",
            }
            feed.append(
                {
                    "ts": d["updated_at"] or d["created_at"] or 0.0,
                    "kind": "delegation",
                    "color": "#A4F4ED",
                    "actor": f"{p_name} → {c_name}",
                    "text": f"{status_map.get(d['status'], d['status'])}"
                    + (f"（{redact_text(d['role'], privacy, 18)}）" if d["role"] else ""),
                    "node_id": d["child_id"],
                }
            )

        kind_labels = {
            "delegation_started": ("发起跨 AI 委派", "#A4F4ED"),
            "delegation_completed": ("收到子会话委派回传", "#6CE7B0"),
            "conversation_relation_created": ("建立龙脉父子连接", "#A4F4ED"),
            "user_turn_created": ("开启新一轮任务", "#E8C58D"),
            "turn_completed": ("完成本轮任务", "#6CE7B0"),
            "tool_call_upsert": ("触发工具调用", "#58CBFF"),
            "assistant_text_delta": ("输出模型推理内容", "#AD91FF"),
            "agent_connection_status_changed": ("Agent 连接状态更新", "#8EAAC0"),
        }
        for ev in recent_events[:36]:
            n = node_by_id.get(ev["conversation_id"])
            if not n:
                continue
            label, col = kind_labels.get(ev["event_kind"], (ev["event_kind"], "#8EAAC0"))
            feed.append(
                {
                    "ts": ev["created_at"] or 0.0,
                    "kind": ev["event_kind"],
                    "color": col,
                    "actor": n["agent_label"],
                    "text": f"{label} · {n['project_name']}",
                    "node_id": n["id"],
                }
            )

        # 按时间倒序并去重相近重复事件
        feed.sort(key=lambda x: x["ts"], reverse=True)
        deduped: list[dict[str, Any]] = []
        seen: set[tuple[str, str, int]] = set()
        for item in feed:
            sig = (item["actor"], item["text"], int(item["ts"] // 3))
            if sig in seen:
                continue
            seen.add(sig)
            deduped.append(item)
            if len(deduped) >= 24:
                break
        return deduped
