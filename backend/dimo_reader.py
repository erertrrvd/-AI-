"""严格只读的 Dimo SQLite 数据采集器。

工程约束：
1. 仅以 `mode=ro` + `PRAGMA query_only = ON` 连接，绝不修改 Dimo 数据库或 WAL。
2. 短读即放，不长时间占用读事务，避免阻塞 Dimo 自身的 WAL checkpoint。
3. 不采集完整对话正文、工具 raw_input/raw_output 或密钥字段，仅采集状态与用量元数据。
"""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def to_uuid_str(val: Any) -> str | None:
    """将 SQLite 中的 16 字节 BLOB 或文本 UUID 统一转为标准小写 UUID 字符串。"""
    if val is None:
        return None
    if isinstance(val, (bytes, bytearray, memoryview)):
        raw = bytes(val)
        if len(raw) == 16:
            return str(uuid.UUID(bytes=raw))
        try:
            text = raw.decode("utf-8", errors="ignore").strip()
            return str(uuid.UUID(text))
        except Exception:
            return raw.hex()
    text = str(val).strip()
    if not text:
        return None
    try:
        return str(uuid.UUID(text))
    except Exception:
        return text


def to_uuid_blob(uid: str) -> bytes:
    """将标准 UUID 字符串转为 16 字节 BLOB（供按主键/索引精准查询）。"""
    return uuid.UUID(uid).bytes


def parse_iso_ts(raw: Any) -> float | None:
    """将 SQLite 时间文本或毫秒时间戳统一解析为 UTC Unix 秒。"""
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        v = float(raw)
        return v / 1000.0 if v > 1e11 else v
    text = str(raw).strip()
    if not text:
        return None
    try:
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        dt = datetime.fromisoformat(text.replace(" ", "T"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except Exception:
        return None


def safe_int(val: Any, default: int = 0) -> int:
    """安全转为整数。"""
    if val is None:
        return default
    try:
        return int(val)
    except Exception:
        return default


def safe_float(val: Any) -> float | None:
    """安全转为浮点数。"""
    if val is None:
        return None
    try:
        return float(val)
    except Exception:
        return None


class DimoReadOnlyReader:
    """Dimo 本地数据库的严格只读访问器。"""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self._conn: sqlite3.Connection | None = None
        self._last_inode_sig: tuple[int, int] | None = None
        self._table_set: set[str] = set()

    def close(self) -> None:
        """关闭只读连接。"""
        if self._conn is not None:
            try:
                self._conn.close()
            except Exception:
                pass
            self._conn = None

    def _connect(self) -> sqlite3.Connection | None:
        """按需建立或重建只读连接（检测到文件替换时自动重连）。"""
        if not self.db_path.exists():
            self.close()
            return None

        try:
            st = self.db_path.stat()
            sig = (st.st_ino, st.st_dev)
        except OSError:
            self.close()
            return None

        if self._conn is not None and self._last_inode_sig != sig:
            self.close()

        if self._conn is None:
            uri = self.db_path.resolve().as_uri() + "?mode=ro"
            conn = sqlite3.connect(
                uri,
                uri=True,
                timeout=0.15,
                isolation_level=None,
                check_same_thread=False,
            )
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA query_only = ON")
            conn.execute("PRAGMA temp_store = MEMORY")
            conn.execute("PRAGMA busy_timeout = 150")
            self._conn = conn
            self._last_inode_sig = sig
            self._table_set = {
                row[0]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            }
        return self._conn

    def _has_table(self, name: str) -> bool:
        return name in self._table_set

    def read_snapshot(
        self,
        event_cursors: dict[str, int],
        max_sessions: int = 40,
    ) -> dict[str, Any]:
        """执行一次快速只读采集，返回会话、关系、轮次、工具、权限、用量与增量事件。"""
        conn = self._connect()
        if conn is None:
            return {
                "available": False,
                "error": f"未检测到 Dimo 数据库：{self.db_path}",
                "db_path": str(self.db_path),
            }

        try:
            data_version = conn.execute("PRAGMA data_version").fetchone()[0]
            projects = self._read_projects(conn)
            workspaces = self._read_workspaces(conn, projects)
            sessions = self._read_sessions(conn, workspaces, max_sessions)
            session_ids = [s["id"] for s in sessions]

            turns = self._read_latest_turns(conn, session_ids)
            active_tools = self._read_recent_tools(conn, session_ids, turns)
            permissions = self._read_pending_permissions(conn, session_ids)
            delegations = self._read_delegations(conn)
            relations = self._read_relations(conn)
            usage_snapshots = self._read_usage_snapshots(conn)
            vendor_usage = self._read_vendor_usage(conn)
            # 合并所有活跃会话与已有快照会话，避免老会话或第 25 个之后的会话漏计入账本
            all_usage_sids = list(dict.fromkeys([*session_ids, *usage_snapshots.keys()]))
            usage_events = self._read_new_usage_events(conn, all_usage_sids, event_cursors)
            recent_events = self._read_recent_activity_events(conn, session_ids)

            return {
                "available": True,
                "error": None,
                "db_path": str(self.db_path),
                "data_version": data_version,
                "sessions": sessions,
                "turns": turns,
                "tools": active_tools,
                "permissions": permissions,
                "delegations": delegations,
                "relations": relations,
                "usage_snapshots": usage_snapshots,
                "vendor_usage": vendor_usage,
                "usage_events": usage_events,
                "recent_events": recent_events,
                "projects_count": len(projects),
                "project_names": {pid: item["name"] for pid, item in projects.items()},
                "memberships": {
                    to_uuid_str(row["id"]): workspaces.get(to_uuid_str(row["workspace_id"]), {}).get("project_id")
                    or to_uuid_str(row["workspace_id"]) or "unknown"
                    for row in conn.execute("SELECT id, workspace_id FROM sessions WHERE deleted_at IS NULL")
                },
            }
        except sqlite3.OperationalError as exc:
            # 遇到忙锁时绝不崩溃，直接返回瞬态提示，等待下一轮重试
            return {
                "available": False,
                "transient": True,
                "error": f"Dimo 数据库瞬态只读等待：{exc}",
                "db_path": str(self.db_path),
            }
        except Exception as exc:
            self.close()
            return {
                "available": False,
                "transient": True,
                "error": f"读取 Dimo 数据库异常：{exc}",
                "db_path": str(self.db_path),
            }

    def _read_projects(self, conn: sqlite3.Connection) -> dict[str, dict[str, Any]]:
        if not self._has_table("projects"):
            return {}
        out: dict[str, dict[str, Any]] = {}
        rows = conn.execute(
            "SELECT id, name, root_path, default_agent_working_dir FROM projects"
        ).fetchall()
        for r in rows:
            pid = to_uuid_str(r["id"])
            if not pid:
                continue
            out[pid] = {
                "id": pid,
                "name": (r["name"] or "未命名项目")[:80],
                "root_path": r["root_path"] or r["default_agent_working_dir"] or "",
            }
        return out

    def _read_workspaces(
        self, conn: sqlite3.Connection, projects: dict[str, dict[str, Any]]
    ) -> dict[str, dict[str, Any]]:
        if not self._has_table("workspaces"):
            return {}
        out: dict[str, dict[str, Any]] = {}
        rows = conn.execute(
            "SELECT id, project_id, branch, name, agent_working_dir, use_worktree FROM workspaces"
        ).fetchall()
        for r in rows:
            wid = to_uuid_str(r["id"])
            if not wid:
                continue
            pid = to_uuid_str(r["project_id"])
            proj = projects.get(pid or "", {})
            out[wid] = {
                "id": wid,
                "project_id": pid,
                "project_name": proj.get("name") or r["name"] or "默认工作区",
                "branch": r["branch"] or "main",
                "working_dir": r["agent_working_dir"] or proj.get("root_path") or "",
                "use_worktree": bool(r["use_worktree"]),
            }
        return out

    def _read_sessions(
        self,
        conn: sqlite3.Connection,
        workspaces: dict[str, dict[str, Any]],
        limit: int,
    ) -> list[dict[str, Any]]:
        if not self._has_table("sessions"):
            return []
        rows = conn.execute(
            """
            SELECT id, workspace_id, name, status, agent_id, agent_type, model,
                   parent_session_id, delegation_call_id, active_turn_id,
                   message_count, created_at, updated_at, external_session_id
            FROM sessions
            WHERE deleted_at IS NULL
            ORDER BY
                CASE WHEN active_turn_id IS NOT NULL THEN 0 ELSE 1 END,
                CASE WHEN status = 'inprogress' THEN 0 ELSE 1 END,
                updated_at DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()

        sessions: list[dict[str, Any]] = []
        for r in rows:
            sid = to_uuid_str(r["id"])
            if not sid:
                continue
            wid = to_uuid_str(r["workspace_id"])
            ws = workspaces.get(wid or "", {})
            agent_id = (r["agent_id"] or r["agent_type"] or "unknown").strip().lower()
            sessions.append(
                {
                    "id": sid,
                    "workspace_id": wid,
                    "project_id": ws.get("project_id"),
                    "project_name": ws.get("project_name", "未分组项目"),
                    "branch": ws.get("branch", "main"),
                    "name": (r["name"] or "")[:120],
                    "status": r["status"] or "todo",
                    "agent_id": agent_id,
                    "model": r["model"] or "",
                    "parent_session_id": to_uuid_str(r["parent_session_id"]),
                    "delegation_call_id": r["delegation_call_id"],
                    "active_turn_id": to_uuid_str(r["active_turn_id"]),
                    "message_count": safe_int(r["message_count"]),
                    "created_at": parse_iso_ts(r["created_at"]),
                    "updated_at": parse_iso_ts(r["updated_at"]),
                    "external_session_id": r["external_session_id"] or "",
                }
            )
        return sessions

    def _read_latest_turns(
        self, conn: sqlite3.Connection, session_ids: list[str]
    ) -> dict[str, dict[str, Any]]:
        if not session_ids or not self._has_table("conversation_turns"):
            return {}
        out: dict[str, dict[str, Any]] = {}
        for sid in session_ids:
            try:
                blob = to_uuid_blob(sid)
            except Exception:
                continue
            row = conn.execute(
                """
                SELECT id, ordinal, status, model, stop_reason, origin,
                       started_at, completed_at, updated_at,
                       substr(coalesce(text_preview, ''), 1, 90) AS preview
                FROM conversation_turns
                WHERE conversation_id = ?
                ORDER BY ordinal DESC
                LIMIT 1
                """,
                (blob,),
            ).fetchone()
            if row:
                out[sid] = {
                    "id": to_uuid_str(row["id"]),
                    "ordinal": safe_int(row["ordinal"]),
                    "status": row["status"] or "pending",
                    "model": row["model"] or "",
                    "stop_reason": row["stop_reason"] or "",
                    "origin": row["origin"] or "user",
                    "started_at": parse_iso_ts(row["started_at"]),
                    "completed_at": parse_iso_ts(row["completed_at"]),
                    "updated_at": parse_iso_ts(row["updated_at"]),
                    "preview": row["preview"] or "",
                }
        return out

    def _read_recent_tools(
        self,
        conn: sqlite3.Connection,
        session_ids: list[str],
        turns: dict[str, dict[str, Any]],
    ) -> dict[str, list[dict[str, Any]]]:
        if not session_ids or not self._has_table("conversation_tool_calls"):
            return {}
        out: dict[str, list[dict[str, Any]]] = {}
        for sid in session_ids:
            try:
                blob = to_uuid_blob(sid)
            except Exception:
                continue
            cur_turn = turns.get(sid)
            turn_blob = None
            if cur_turn and cur_turn.get("id"):
                try:
                    turn_blob = to_uuid_blob(cur_turn["id"])
                except Exception:
                    turn_blob = None
            if turn_blob is not None:
                rows = conn.execute(
                    """
                    SELECT tool_call_id, turn_id, title, kind, status, created_at, updated_at
                    FROM conversation_tool_calls
                    WHERE conversation_id = ? AND turn_id = ?
                    ORDER BY
                        CASE WHEN status IN ('running', 'pending') THEN 0 ELSE 1 END,
                        updated_at DESC
                    LIMIT 6
                    """,
                    (blob, turn_blob),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT tool_call_id, turn_id, title, kind, status, created_at, updated_at
                    FROM conversation_tool_calls
                    WHERE conversation_id = ?
                    ORDER BY
                        CASE WHEN status IN ('running', 'pending') THEN 0 ELSE 1 END,
                        updated_at DESC
                    LIMIT 6
                    """,
                    (blob,),
                ).fetchall()
            if rows:
                out[sid] = [
                    {
                        "tool_call_id": r["tool_call_id"] or "",
                        "turn_id": to_uuid_str(r["turn_id"]),
                        "title": (r["title"] or "")[:120],
                        "kind": (r["kind"] or "")[:40],
                        "status": r["status"] or "pending",
                        "created_at": parse_iso_ts(r["created_at"]),
                        "updated_at": parse_iso_ts(r["updated_at"]),
                    }
                    for r in rows
                ]
        return out

    def _read_pending_permissions(
        self, conn: sqlite3.Connection, session_ids: list[str]
    ) -> list[dict[str, Any]]:
        if not self._has_table("conversation_permissions"):
            return []
        rows = conn.execute(
            """
            SELECT conversation_id, turn_id, permission_id, title, status, created_at
            FROM conversation_permissions
            WHERE status = 'pending'
            ORDER BY created_at DESC
            LIMIT 24
            """
        ).fetchall()
        allowed = set(session_ids)
        out: list[dict[str, Any]] = []
        for r in rows:
            cid = to_uuid_str(r["conversation_id"])
            if not cid or (allowed and cid not in allowed):
                continue
            out.append(
                {
                    "conversation_id": cid,
                    "turn_id": to_uuid_str(r["turn_id"]),
                    "permission_id": r["permission_id"] or "",
                    "title": (r["title"] or "等待授权确认")[:100],
                    "created_at": parse_iso_ts(r["created_at"]),
                }
            )
        return out

    def _read_delegations(self, conn: sqlite3.Connection) -> list[dict[str, Any]]:
        if not self._has_table("conversation_delegations"):
            return []
        rows = conn.execute(
            """
            SELECT run_id, parent_conversation_id, child_conversation_id,
                   agent_id, model, role, substr(coalesce(task_preview, ''), 1, 100) AS preview,
                   isolation, mode, status, branch, created_at, updated_at, finished_at
            FROM conversation_delegations
            ORDER BY updated_at DESC
            LIMIT 60
            """
        ).fetchall()
        out: list[dict[str, Any]] = []
        for r in rows:
            parent_id = to_uuid_str(r["parent_conversation_id"])
            child_id = to_uuid_str(r["child_conversation_id"])
            if not parent_id or not child_id:
                continue
            out.append(
                {
                    "run_id": r["run_id"],
                    "parent_id": parent_id,
                    "child_id": child_id,
                    "agent_id": (r["agent_id"] or "").lower(),
                    "model": r["model"] or "",
                    "role": (r["role"] or "")[:60],
                    "preview": r["preview"] or "",
                    "isolation": r["isolation"] or "shared",
                    "mode": r["mode"] or "async",
                    "status": r["status"] or "preparing",
                    "branch": r["branch"] or "",
                    "created_at": parse_iso_ts(r["created_at"]),
                    "updated_at": parse_iso_ts(r["updated_at"]),
                    "finished_at": parse_iso_ts(r["finished_at"]),
                }
            )
        return out

    def _read_relations(self, conn: sqlite3.Connection) -> list[dict[str, Any]]:
        if not self._has_table("conversation_relations"):
            return []
        rows = conn.execute(
            """
            SELECT parent_conversation_id, child_conversation_id, kind, visibility, created_at
            FROM conversation_relations
            ORDER BY created_at DESC
            LIMIT 80
            """
        ).fetchall()
        out: list[dict[str, Any]] = []
        for r in rows:
            parent_id = to_uuid_str(r["parent_conversation_id"])
            child_id = to_uuid_str(r["child_conversation_id"])
            if not parent_id or not child_id:
                continue
            out.append(
                {
                    "parent_id": parent_id,
                    "child_id": child_id,
                    "kind": r["kind"] or "delegation",
                    "visibility": r["visibility"] or "visible",
                    "created_at": parse_iso_ts(r["created_at"]),
                }
            )
        return out

    def _read_usage_snapshots(self, conn: sqlite3.Connection) -> dict[str, dict[str, Any]]:
        if not self._has_table("conversation_usage_snapshots"):
            return {}
        rows = conn.execute(
            """
            SELECT conversation_id, last_sequence,
                   protocol_input_tokens, protocol_output_tokens,
                   protocol_cache_write_tokens, protocol_cache_read_tokens,
                   protocol_total_tokens, context_used, context_window_max,
                   protocol_cost_amount, protocol_cost_currency,
                   model, last_usage_at, updated_at
            FROM conversation_usage_snapshots
            """
        ).fetchall()
        out: dict[str, dict[str, Any]] = {}
        for r in rows:
            cid = to_uuid_str(r["conversation_id"])
            if not cid:
                continue
            inp = safe_int(r["protocol_input_tokens"])
            outp = safe_int(r["protocol_output_tokens"])
            cw = safe_int(r["protocol_cache_write_tokens"])
            cr = safe_int(r["protocol_cache_read_tokens"])
            tot = safe_int(r["protocol_total_tokens"])
            if tot == 0 and (inp or outp or cw or cr):
                tot = inp + outp + cw + cr
            out[cid] = {
                "conversation_id": cid,
                "last_sequence": safe_int(r["last_sequence"]),
                "input_tokens": inp,
                "output_tokens": outp,
                "cache_write_tokens": cw,
                "cache_read_tokens": cr,
                "total_tokens": tot,
                "context_used": safe_int(r["context_used"]) if r["context_used"] is not None else None,
                "context_window_max": safe_int(r["context_window_max"]) if r["context_window_max"] is not None else None,
                "cost_amount": safe_float(r["protocol_cost_amount"]),
                "cost_currency": r["protocol_cost_currency"] or None,
                "model": r["model"] or "",
                "last_usage_at": parse_iso_ts(r["last_usage_at"] or r["updated_at"]),
            }
        return out

    def _read_vendor_usage(self, conn: sqlite3.Connection) -> list[dict[str, Any]]:
        if not self._has_table("vendor_usage_sessions"):
            return []
        rows = conn.execute(
            """
            SELECT provider, external_session_id, model,
                   input_tokens, output_tokens, cache_write_tokens,
                   cache_read_tokens, total_tokens, cost, turns, timestamp
            FROM vendor_usage_sessions
            ORDER BY timestamp DESC
            LIMIT 40
            """
        ).fetchall()
        return [
            {
                "provider": r["provider"] or "unknown",
                "external_session_id": (r["external_session_id"] or "")[:36],
                "model": r["model"] or "unknown",
                "input_tokens": safe_int(r["input_tokens"]),
                "output_tokens": safe_int(r["output_tokens"]),
                "cache_write_tokens": safe_int(r["cache_write_tokens"]),
                "cache_read_tokens": safe_int(r["cache_read_tokens"]),
                "total_tokens": safe_int(r["total_tokens"]),
                "cost": safe_float(r["cost"]),
                "turns": safe_int(r["turns"]),
                "timestamp": parse_iso_ts(r["timestamp"]),
            }
            for r in rows
        ]

    def _read_new_usage_events(
        self,
        conn: sqlite3.Connection,
        session_ids: list[str],
        cursors: dict[str, int],
    ) -> list[dict[str, Any]]:
        """利用复合索引 (conversation_id, event_kind, sequence DESC) 增量拉取 usage_updated 事件。"""
        if not session_ids or not self._has_table("conversation_events"):
            return []
        out: list[dict[str, Any]] = []
        # 使用复合索引按游标增量扫描全部传入会话，避免历史或第 25 个之后的会话漏计
        for sid in session_ids:
            try:
                blob = to_uuid_blob(sid)
            except Exception:
                continue
            last_seq = cursors.get(sid, -1)
            rows = conn.execute(
                """
                SELECT sequence, turn_id, binding_id, created_at, normalized_json
                FROM conversation_events
                WHERE conversation_id = ?
                  AND event_kind = 'usage_updated'
                  AND sequence > ?
                ORDER BY sequence ASC
                LIMIT 200
                """,
                (blob, last_seq),
            ).fetchall()
            for r in rows:
                try:
                    payload = json.loads(r["normalized_json"])
                except Exception:
                    continue
                usage = payload.get("usage") if isinstance(payload, dict) else None
                if not isinstance(usage, dict):
                    continue
                out.append(
                    {
                        "conversation_id": sid,
                        "sequence": safe_int(r["sequence"]),
                        "turn_id": to_uuid_str(r["turn_id"]) or "unknown-turn",
                        "binding_id": to_uuid_str(r["binding_id"]) or "",
                        "created_at": parse_iso_ts(r["created_at"]),
                        "model": str(usage.get("model") or ""),
                        "input_tokens": safe_int(usage.get("input_tokens")),
                        "output_tokens": safe_int(usage.get("output_tokens")),
                        "cache_read_tokens": safe_int(usage.get("cache_read_input_tokens")),
                        "cache_write_tokens": safe_int(usage.get("cache_creation_input_tokens")),
                        "context_used": safe_int(usage.get("context_used")) if usage.get("context_used") is not None else None,
                        "context_window_max": safe_int(usage.get("context_window_max")) if usage.get("context_window_max") is not None else None,
                    }
                )
        return out

    def _read_recent_activity_events(
        self, conn: sqlite3.Connection, session_ids: list[str]
    ) -> list[dict[str, Any]]:
        """获取最近若干条语义事件（委派、工具、轮次开始/完成、文本输出），用于实时事件流与动作判定。"""
        if not session_ids or not self._has_table("conversation_events"):
            return []
        kinds = (
            "delegation_started",
            "delegation_completed",
            "conversation_relation_created",
            "user_turn_created",
            "turn_completed",
            "assistant_text_delta",
            "tool_call_upsert",
            "agent_connection_status_changed",
        )
        placeholders = ",".join("?" for _ in kinds)
        events: list[dict[str, Any]] = []
        for sid in session_ids[:12]:
            try:
                blob = to_uuid_blob(sid)
            except Exception:
                continue
            for kind in kinds:
                row = conn.execute(
                    """
                    SELECT sequence, turn_id, event_kind, created_at
                    FROM conversation_events
                    WHERE conversation_id = ?
                      AND event_kind = ?
                    ORDER BY sequence DESC
                    LIMIT 2
                    """,
                    (blob, kind),
                ).fetchall()
                for r in row:
                    events.append(
                        {
                            "conversation_id": sid,
                            "sequence": safe_int(r["sequence"]),
                            "turn_id": to_uuid_str(r["turn_id"]),
                            "event_kind": r["event_kind"],
                            "created_at": parse_iso_ts(r["created_at"]),
                        }
                    )
        _ = placeholders  # 保留语义常量
        events.sort(key=lambda item: item["created_at"] or 0.0, reverse=True)
        return events[:60]
