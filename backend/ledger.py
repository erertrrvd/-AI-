"""独立持久化 Token 增量账本（%LOCALAPPDATA%\\DimoNexus\\data\\nexus.sqlite3）。

核心职责：
1. 按 (conversation_id, sequence) 去重记录 usage_updated 事件，避免重复入账。
2. 正确处理同一 turn_id 内 usage_updated 为累计值语义：新增量 = 当前累计 - 上次累计；
   遇到计数回退时不盲目归零覆盖，防止恢复后重复记账。
3. 提供今日 / 7日 / 全量统计、60 秒实时燃速波形以及“时光逆鳞”历史回放切片。
"""

from __future__ import annotations

import json
import sqlite3
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS source_cursors (
    conversation_id TEXT PRIMARY KEY,
    last_sequence INTEGER NOT NULL DEFAULT -1,
    updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS turn_counters (
    conversation_id TEXT NOT NULL,
    turn_id TEXT NOT NULL,
    binding_id TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    cache_write_tokens INTEGER NOT NULL DEFAULT 0,
    last_sequence INTEGER NOT NULL DEFAULT -1,
    updated_at REAL NOT NULL,
    PRIMARY KEY (conversation_id, turn_id)
);

CREATE TABLE IF NOT EXISTS usage_deltas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL NOT NULL,
    day_key TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    turn_id TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    agent_id TEXT NOT NULL,
    model TEXT NOT NULL,
    project_name TEXT NOT NULL DEFAULT '',
    input_delta INTEGER NOT NULL DEFAULT 0,
    output_delta INTEGER NOT NULL DEFAULT 0,
    cache_read_delta INTEGER NOT NULL DEFAULT 0,
    cache_write_delta INTEGER NOT NULL DEFAULT 0,
    total_delta INTEGER NOT NULL DEFAULT 0,
    anomaly TEXT DEFAULT NULL,
    UNIQUE(conversation_id, sequence)
);

CREATE INDEX IF NOT EXISTS idx_usage_deltas_ts ON usage_deltas(ts DESC);
CREATE INDEX IF NOT EXISTS idx_usage_deltas_day ON usage_deltas(day_key);

CREATE TABLE IF NOT EXISTS replay_frames (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL NOT NULL,
    active_count INTEGER NOT NULL,
    collab_count INTEGER NOT NULL,
    pending_count INTEGER NOT NULL,
    burn_rate REAL NOT NULL,
    summary_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_replay_frames_ts ON replay_frames(ts DESC);

CREATE TABLE IF NOT EXISTS ledger_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS session_counters (
    conversation_id TEXT PRIMARY KEY,
    turn_id TEXT NOT NULL DEFAULT '',
    binding_id TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
    cache_write_tokens INTEGER NOT NULL DEFAULT 0,
    last_sequence INTEGER NOT NULL DEFAULT -1,
    updated_at REAL NOT NULL
);
"""

LEDGER_ALGO_VERSION = "2"


def _local_day_key(ts: float | None = None) -> str:
    dt = datetime.fromtimestamp(ts if ts is not None else time.time())
    return dt.strftime("%Y-%m-%d")


class NexusLedger:
    """产品自有 SQLite 账本（独立于 Dimo 只读库）。"""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(
            str(self.db_path),
            timeout=5.0,
            check_same_thread=False,
        )
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode = WAL")
        self._conn.execute("PRAGMA synchronous = NORMAL")
        self._conn.executescript(SCHEMA_SQL)
        self._migrate_algo_if_needed()
        self._conn.commit()
        self._last_replay_ts: float = 0.0

    def _migrate_algo_if_needed(self) -> None:
        """从旧版按 turn 累加升级到 v2 跨 turn 累计去重算法时，重置游标与明细以便精准重算。"""
        row = self._conn.execute(
            "SELECT value FROM ledger_meta WHERE key = 'algo_version'"
        ).fetchone()
        if row and row["value"] == LEDGER_ALGO_VERSION:
            return
        with self._conn:
            self._conn.execute("DELETE FROM usage_deltas")
            self._conn.execute("DELETE FROM source_cursors")
            self._conn.execute("DELETE FROM turn_counters")
            self._conn.execute("DELETE FROM session_counters")
            self._conn.execute(
                "INSERT OR REPLACE INTO ledger_meta(key, value) VALUES ('algo_version', ?)",
                (LEDGER_ALGO_VERSION,),
            )

    def close(self) -> None:
        try:
            self._conn.close()
        except Exception:
            pass

    def get_cursors(self) -> dict[str, int]:
        """获取所有会话已处理的最大 usage_updated 序号。"""
        rows = self._conn.execute(
            "SELECT conversation_id, last_sequence FROM source_cursors"
        ).fetchall()
        return {r["conversation_id"]: int(r["last_sequence"]) for r in rows}

    def ingest_usage_events(
        self,
        events: list[dict[str, Any]],
        session_meta: dict[str, dict[str, Any]],
    ) -> list[dict[str, Any]]:
        """将新采集的 usage_updated 事件安全核算为增量并持久化，返回本次确认的新增增量。

        同时兼容两种主流上报协议：
        - 会话/连接级单调累计（如 Codex 同 binding_id 跨 turn 单调递增）：增量 = cur - prev；
        - 轮次级独立上报（如 Antigravity 每轮结束后上报本轮用量、新轮归零）：换 turn 且数值回落时按新轮独立增量计入。
        """
        if not events:
            return []

        confirmed: list[dict[str, Any]] = []
        now = time.time()

        with self._conn:
            for ev in sorted(events, key=lambda x: (x["conversation_id"], x["sequence"])):
                cid = ev["conversation_id"]
                seq = int(ev["sequence"])
                turn_id = ev["turn_id"] or "unknown-turn"
                binding_id = ev.get("binding_id") or ""
                ev_ts = float(ev.get("created_at") or now)

                meta = session_meta.get(cid, {})
                agent_id = meta.get("agent_id") or "unknown"
                model = ev.get("model") or meta.get("model") or "unknown"
                project_name = meta.get("project_name") or ""

                cur_in = max(0, int(ev.get("input_tokens", 0)))
                cur_out = max(0, int(ev.get("output_tokens", 0)))
                cur_cr = max(0, int(ev.get("cache_read_tokens", 0)))
                cur_cw = max(0, int(ev.get("cache_write_tokens", 0)))

                # 全零心跳仅推进游标，不覆盖水位
                if (cur_in + cur_out + cur_cr + cur_cw) == 0:
                    self._conn.execute(
                        """
                        INSERT INTO source_cursors(conversation_id, last_sequence, updated_at)
                        VALUES (?, ?, ?)
                        ON CONFLICT(conversation_id) DO UPDATE SET
                            last_sequence = MAX(source_cursors.last_sequence, excluded.last_sequence),
                            updated_at = excluded.updated_at
                        """,
                        (cid, seq, now),
                    )
                    continue

                prev = self._conn.execute(
                    """
                    SELECT turn_id, binding_id, input_tokens, output_tokens,
                           cache_read_tokens, cache_write_tokens, last_sequence
                    FROM session_counters
                    WHERE conversation_id = ?
                    """,
                    (cid,),
                ).fetchone()

                anomaly: str | None = None
                if prev is None:
                    d_in, d_out, d_cr, d_cw = cur_in, cur_out, cur_cr, cur_cw
                    should_update_counter = True
                else:
                    if seq <= int(prev["last_sequence"]):
                        continue
                    prev_in = int(prev["input_tokens"])
                    prev_out = int(prev["output_tokens"])
                    prev_cr = int(prev["cache_read_tokens"])
                    prev_cw = int(prev["cache_write_tokens"])
                    same_turn = (turn_id == (prev["turn_id"] or ""))
                    same_binding = (
                        not binding_id
                        or not prev["binding_id"]
                        or binding_id == prev["binding_id"]
                    )
                    regressed = (
                        cur_in < prev_in
                        or cur_out < prev_out
                        or cur_cr < prev_cr
                        or cur_cw < prev_cw
                    )

                    if not same_binding:
                        # 发生 Agent 重绑定，按新连接周期起算
                        d_in, d_out, d_cr, d_cw = cur_in, cur_out, cur_cr, cur_cw
                        anomaly = "rebinding_reset"
                        should_update_counter = True
                    elif not regressed:
                        # 同连接内单调不减（无论是否跨 turn）：统一只取差分，彻底杜绝跨 turn 重复累加
                        d_in = cur_in - prev_in
                        d_out = cur_out - prev_out
                        d_cr = cur_cr - prev_cr
                        d_cw = cur_cw - prev_cw
                        should_update_counter = True
                    elif not same_turn:
                        # 换了新 turn 且计数比上轮更小：属于按 turn 归零独立上报（如 Antigravity）
                        d_in, d_out, d_cr, d_cw = cur_in, cur_out, cur_cr, cur_cw
                        should_update_counter = True
                    else:
                        # 同一 turn 内异常回退：不记增量，也不拉低高水位基线
                        d_in = d_out = d_cr = d_cw = 0
                        anomaly = "counter_regression"
                        should_update_counter = False

                total_delta = d_in + d_out + d_cr + d_cw

                if should_update_counter:
                    self._conn.execute(
                        """
                        INSERT INTO session_counters(
                            conversation_id, turn_id, binding_id, model,
                            input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
                            last_sequence, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(conversation_id) DO UPDATE SET
                            turn_id = excluded.turn_id,
                            binding_id = excluded.binding_id,
                            model = excluded.model,
                            input_tokens = excluded.input_tokens,
                            output_tokens = excluded.output_tokens,
                            cache_read_tokens = excluded.cache_read_tokens,
                            cache_write_tokens = excluded.cache_write_tokens,
                            last_sequence = excluded.last_sequence,
                            updated_at = excluded.updated_at
                        """,
                        (cid, turn_id, binding_id, model, cur_in, cur_out, cur_cr, cur_cw, seq, now),
                    )

                self._conn.execute(
                    """
                    INSERT INTO source_cursors(conversation_id, last_sequence, updated_at)
                    VALUES (?, ?, ?)
                    ON CONFLICT(conversation_id) DO UPDATE SET
                        last_sequence = MAX(source_cursors.last_sequence, excluded.last_sequence),
                        updated_at = excluded.updated_at
                    """,
                    (cid, seq, now),
                )

                if total_delta > 0 or anomaly is not None:
                    self._conn.execute(
                        """
                        INSERT OR IGNORE INTO usage_deltas(
                            ts, day_key, conversation_id, turn_id, sequence,
                            agent_id, model, project_name,
                            input_delta, output_delta, cache_read_delta, cache_write_delta,
                            total_delta, anomaly
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            ev_ts,
                            _local_day_key(ev_ts),
                            cid,
                            turn_id,
                            seq,
                            agent_id,
                            model,
                            project_name,
                            d_in,
                            d_out,
                            d_cr,
                            d_cw,
                            total_delta,
                            anomaly,
                        ),
                    )
                    if total_delta > 0:
                        confirmed.append(
                            {
                                "ts": ev_ts,
                                "conversation_id": cid,
                                "agent_id": agent_id,
                                "model": model,
                                "input_delta": d_in,
                                "output_delta": d_out,
                                "cache_read_delta": d_cr,
                                "cache_write_delta": d_cw,
                                "total_delta": total_delta,
                            }
                        )

        return confirmed

    def record_replay_frame(
        self,
        active_count: int,
        collab_count: int,
        pending_count: int,
        burn_rate: float,
        summary: dict[str, Any],
        min_interval: float = 5.0,
    ) -> None:
        """节流写入历史回放帧，并自动裁剪 7 天前旧帧控制体积。"""
        now = time.time()
        if now - self._last_replay_ts < min_interval:
            return
        self._last_replay_ts = now
        cutoff = now - 7 * 86400
        with self._conn:
            self._conn.execute(
                """
                INSERT INTO replay_frames(ts, active_count, collab_count, pending_count, burn_rate, summary_json)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    now,
                    active_count,
                    collab_count,
                    pending_count,
                    round(burn_rate, 2),
                    json.dumps(summary, ensure_ascii=False),
                ),
            )
            self._conn.execute("DELETE FROM replay_frames WHERE ts < ?", (cutoff,))

    def get_range_totals(self, since_ts: float | None = None, day_key: str | None = None) -> dict[str, int]:
        """查询指定时间段内的账本累计 Token 拆分。"""
        if day_key is not None:
            row = self._conn.execute(
                """
                SELECT coalesce(sum(input_delta), 0) AS inp,
                       coalesce(sum(output_delta), 0) AS outp,
                       coalesce(sum(cache_read_delta), 0) AS cr,
                       coalesce(sum(cache_write_delta), 0) AS cw,
                       coalesce(sum(total_delta), 0) AS tot,
                       count(DISTINCT conversation_id) AS convs
                FROM usage_deltas
                WHERE day_key = ?
                """,
                (day_key,),
            ).fetchone()
        elif since_ts is not None:
            row = self._conn.execute(
                """
                SELECT coalesce(sum(input_delta), 0) AS inp,
                       coalesce(sum(output_delta), 0) AS outp,
                       coalesce(sum(cache_read_delta), 0) AS cr,
                       coalesce(sum(cache_write_delta), 0) AS cw,
                       coalesce(sum(total_delta), 0) AS tot,
                       count(DISTINCT conversation_id) AS convs
                FROM usage_deltas
                WHERE ts >= ?
                """,
                (since_ts,),
            ).fetchone()
        else:
            row = self._conn.execute(
                """
                SELECT coalesce(sum(input_delta), 0) AS inp,
                       coalesce(sum(output_delta), 0) AS outp,
                       coalesce(sum(cache_read_delta), 0) AS cr,
                       coalesce(sum(cache_write_delta), 0) AS cw,
                       coalesce(sum(total_delta), 0) AS tot,
                       count(DISTINCT conversation_id) AS convs
                FROM usage_deltas
                """
            ).fetchone()

        return {
            "input": int(row["inp"]),
            "output": int(row["outp"]),
            "cache_read": int(row["cr"]),
            "cache_write": int(row["cw"]),
            "total": int(row["tot"]),
            "sessions": int(row["convs"]),
        }

    def get_burn_series(self, window_sec: int = 60, buckets: int = 30) -> dict[str, Any]:
        """构建最近 window_sec 秒的燃速波形序列与 10s / 60s 平均上报速率。"""
        now = time.time()
        start = now - window_sec
        step = window_sec / buckets
        rows = self._conn.execute(
            """
            SELECT ts, input_delta, output_delta, cache_read_delta, cache_write_delta, total_delta
            FROM usage_deltas
            WHERE ts >= ?
            ORDER BY ts ASC
            """,
            (start,),
        ).fetchall()

        series = [
            {"t": round(start + i * step, 1), "total": 0, "input": 0, "output": 0, "cache": 0}
            for i in range(buckets)
        ]
        sum_10 = 0
        sum_60 = 0
        out_60 = 0
        for r in rows:
            ts = float(r["ts"])
            tot = int(r["total_delta"])
            inp = int(r["input_delta"])
            outp = int(r["output_delta"])
            cache = int(r["cache_read_delta"]) + int(r["cache_write_delta"])
            sum_60 += tot
            out_60 += outp
            if ts >= now - 10.0:
                sum_10 += tot
            idx = int((ts - start) / step)
            idx = max(0, min(buckets - 1, idx))
            series[idx]["total"] += tot
            series[idx]["input"] += inp
            series[idx]["output"] += outp
            series[idx]["cache"] += cache

        return {
            "window_sec": window_sec,
            "rate_10s": round(sum_10 / 10.0, 1),
            "rate_60s": round(sum_60 / float(window_sec), 1),
            "output_rate_60s": round(out_60 / float(window_sec), 1),
            "last_60s_total": sum_60,
            "buckets": series,
        }

    def get_daily_history(self, days: int = 7) -> list[dict[str, Any]]:
        """返回最近 N 天的按日消耗序列。"""
        today = datetime.now().date()
        keys = [(today - timedelta(days=i)).strftime("%Y-%m-%d") for i in range(days - 1, -1, -1)]
        rows = self._conn.execute(
            """
            SELECT day_key,
                   coalesce(sum(input_delta), 0) AS inp,
                   coalesce(sum(output_delta), 0) AS outp,
                   coalesce(sum(cache_read_delta + cache_write_delta), 0) AS cache,
                   coalesce(sum(total_delta), 0) AS tot
            FROM usage_deltas
            WHERE day_key >= ?
            GROUP BY day_key
            """,
            (keys[0],),
        ).fetchall()
        by_day = {r["day_key"]: r for r in rows}
        out: list[dict[str, Any]] = []
        for key in keys:
            r = by_day.get(key)
            out.append(
                {
                    "day": key,
                    "label": key[5:],
                    "input": int(r["inp"]) if r else 0,
                    "output": int(r["outp"]) if r else 0,
                    "cache": int(r["cache"]) if r else 0,
                    "total": int(r["tot"]) if r else 0,
                }
            )
        return out

    def get_model_breakdown(self, since_ts: float | None = None) -> list[dict[str, Any]]:
        """按模型汇总账本增量消耗。"""
        if since_ts is not None:
            rows = self._conn.execute(
                """
                SELECT model, agent_id,
                       coalesce(sum(input_delta), 0) AS inp,
                       coalesce(sum(output_delta), 0) AS outp,
                       coalesce(sum(cache_read_delta), 0) AS cr,
                       coalesce(sum(cache_write_delta), 0) AS cw,
                       coalesce(sum(total_delta), 0) AS tot
                FROM usage_deltas
                WHERE ts >= ?
                GROUP BY model, agent_id
                ORDER BY tot DESC
                LIMIT 16
                """,
                (since_ts,),
            ).fetchall()
        else:
            rows = self._conn.execute(
                """
                SELECT model, agent_id,
                       coalesce(sum(input_delta), 0) AS inp,
                       coalesce(sum(output_delta), 0) AS outp,
                       coalesce(sum(cache_read_delta), 0) AS cr,
                       coalesce(sum(cache_write_delta), 0) AS cw,
                       coalesce(sum(total_delta), 0) AS tot
                FROM usage_deltas
                GROUP BY model, agent_id
                ORDER BY tot DESC
                LIMIT 16
                """
            ).fetchall()
        return [
            {
                "model": r["model"],
                "agent_id": r["agent_id"],
                "input": int(r["inp"]),
                "output": int(r["outp"]),
                "cache_read": int(r["cr"]),
                "cache_write": int(r["cw"]),
                "total": int(r["tot"]),
            }
            for r in rows
        ]

    def get_replay_frames(self, limit: int = 120) -> list[dict[str, Any]]:
        """获取最近历史回放帧（按时间正序）。"""
        rows = self._conn.execute(
            """
            SELECT id, ts, active_count, collab_count, pending_count, burn_rate, summary_json
            FROM replay_frames
            ORDER BY ts DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
        frames: list[dict[str, Any]] = []
        for r in reversed(rows):
            try:
                summary = json.loads(r["summary_json"])
            except Exception:
                summary = {}
            frames.append(
                {
                    "id": int(r["id"]),
                    "ts": float(r["ts"]),
                    "active_count": int(r["active_count"]),
                    "collab_count": int(r["collab_count"]),
                    "pending_count": int(r["pending_count"]),
                    "burn_rate": float(r["burn_rate"]),
                    "summary": summary,
                }
            )
        return frames
