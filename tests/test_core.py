"""龙脉 · DIMO NEXUS 核心单元测试与真实只读集成验证。"""

from __future__ import annotations

import json
import sqlite3
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import uuid
from pathlib import Path

from backend.config import AppConfig, DEFAULT_DIMO_DB_PATH
from backend.dimo_reader import DimoReadOnlyReader
from backend.engine import NexusEngine, redact_text
from backend.ledger import NexusLedger
from backend.server import NexusHTTPServer


def _build_fixture_dimo_db(path: Path) -> tuple[str, str]:
    """构造一个精简版仿真 Dimo SQLite 库，复现真实协作续接与累计 usage_updated 语义。"""
    con = sqlite3.connect(str(path))
    con.executescript(
        """
        CREATE TABLE projects (id BLOB PRIMARY KEY, name TEXT, root_path TEXT, default_agent_working_dir TEXT);
        CREATE TABLE workspaces (id BLOB PRIMARY KEY, project_id BLOB, branch TEXT, name TEXT, agent_working_dir TEXT, use_worktree INTEGER);
        CREATE TABLE sessions (
            id BLOB PRIMARY KEY, workspace_id BLOB, name TEXT, status TEXT,
            agent_id TEXT, agent_type TEXT, model TEXT, parent_session_id BLOB,
            delegation_call_id TEXT, active_turn_id BLOB, message_count INTEGER,
            created_at TEXT, updated_at TEXT, deleted_at TEXT, external_session_id TEXT
        );
        CREATE TABLE conversation_turns (
            id BLOB PRIMARY KEY, conversation_id BLOB, ordinal INTEGER, status TEXT,
            model TEXT, stop_reason TEXT, origin TEXT, text_preview TEXT,
            started_at TEXT, completed_at TEXT, updated_at TEXT
        );
        CREATE TABLE conversation_tool_calls (
            id BLOB PRIMARY KEY, conversation_id BLOB, turn_id BLOB, tool_call_id TEXT,
            title TEXT, kind TEXT, status TEXT, created_at TEXT, updated_at TEXT
        );
        CREATE TABLE conversation_permissions (
            id BLOB PRIMARY KEY, conversation_id BLOB, turn_id BLOB, permission_id TEXT,
            title TEXT, status TEXT, created_at TEXT
        );
        CREATE TABLE conversation_delegations (
            run_id TEXT PRIMARY KEY, parent_conversation_id BLOB, child_conversation_id BLOB,
            agent_id TEXT, model TEXT, role TEXT, task_preview TEXT, isolation TEXT,
            mode TEXT, status TEXT, branch TEXT, created_at TEXT, updated_at TEXT, finished_at TEXT
        );
        CREATE TABLE conversation_relations (
            id TEXT PRIMARY KEY, parent_conversation_id TEXT, child_conversation_id TEXT,
            kind TEXT, visibility TEXT, created_at TEXT
        );
        CREATE TABLE conversation_usage_snapshots (
            conversation_id BLOB PRIMARY KEY, last_sequence INTEGER,
            protocol_input_tokens INTEGER, protocol_output_tokens INTEGER,
            protocol_cache_write_tokens INTEGER, protocol_cache_read_tokens INTEGER,
            protocol_total_tokens INTEGER, context_used INTEGER, context_window_max INTEGER,
            protocol_cost_amount REAL, protocol_cost_currency TEXT,
            model TEXT, last_usage_at TEXT, updated_at TEXT
        );
        CREATE TABLE conversation_events (
            id BLOB PRIMARY KEY, conversation_id BLOB, turn_id BLOB, binding_id BLOB,
            sequence INTEGER, event_kind TEXT, normalized_json TEXT, created_at TEXT
        );
        CREATE TABLE vendor_usage_sessions (
            provider TEXT, external_session_id TEXT, model TEXT,
            input_tokens INTEGER, output_tokens INTEGER, cache_write_tokens INTEGER,
            cache_read_tokens INTEGER, total_tokens INTEGER, cost REAL, turns INTEGER, timestamp INTEGER
        );
        """
    )

    proj_id = uuid.uuid4()
    ws_id = uuid.uuid4()
    parent_id = uuid.uuid4()
    child_id = uuid.uuid4()
    turn_p = uuid.uuid4()
    turn_c = uuid.uuid4()
    bind_c = uuid.uuid4()
    now_iso = "2026-12-12 12:10:00.000"

    con.execute("INSERT INTO projects VALUES (?, ?, ?, ?)", (proj_id.bytes, "龙脉观测舱", "D:/work", "D:/work"))
    con.execute("INSERT INTO workspaces VALUES (?, ?, ?, ?, ?, ?)", (ws_id.bytes, proj_id.bytes, "main", "main", "D:/work", 0))
    con.execute(
        "INSERT INTO sessions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (parent_id.bytes, ws_id.bytes, "主控讨论 sk-secret1234567890", "inprogress", "antigravity", "antigravity", "gemini-4-neon", None, None, turn_p.bytes, 4, now_iso, now_iso, None, ""),
    )
    con.execute(
        "INSERT INTO sessions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (child_id.bytes, ws_id.bytes, "Codex 协作对端", "inprogress", "codex", "codex", "gpt-6.3-astra", parent_id.bytes, "call-1", turn_c.bytes, 2, now_iso, now_iso, None, ""),
    )
    # 关键场景：首次委派 status='completed'，但子会话通过续接正处于 turn status='running'！
    con.execute(
        "INSERT INTO conversation_delegations VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        ("run-1", parent_id.bytes, child_id.bytes, "codex", "gpt-6.3-astra", "Codex 协作对端", "建链", "shared", "async", "completed", "main", now_iso, now_iso, now_iso),
    )
    con.execute(
        "INSERT INTO conversation_turns VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        (turn_p.bytes, parent_id.bytes, 1, "running", "gemini-4-neon", "", "user", "主控任务", now_iso, None, now_iso),
    )
    con.execute(
        "INSERT INTO conversation_turns VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        (turn_c.bytes, child_id.bytes, 2, "running", "gpt-6.3-astra", "", "user", "续接方案评审", now_iso, None, now_iso),
    )
    con.execute(
        "INSERT INTO conversation_tool_calls VALUES (?,?,?,?,?,?,?,?,?)",
        (uuid.uuid4().bytes, child_id.bytes, turn_c.bytes, "tc-1", "view_file", "read", "running", now_iso, now_iso),
    )
    con.execute(
        "INSERT INTO conversation_usage_snapshots VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (child_id.bytes, 47, 29127, 852, 0, 81280, 111259, 64000, 258400, None, None, "gpt-6.3-astra", now_iso, now_iso),
    )

    # 同一 turn 内累计上报序列 + 一次异常回退测试
    seq_samples = [
        (39, 27927, 390, 24448),
        (43, 28379, 535, 52608),
        (47, 29127, 852, 81280),
        (48, 12000, 100, 10000),  # 模拟同 binding 异常计数回退，绝不能导致后续重复记账
    ]
    for seq, inp, outp, cr in seq_samples:
        payload = json.dumps(
            {
                "kind": "usage_updated",
                "usage": {
                    "input_tokens": inp,
                    "output_tokens": outp,
                    "cache_read_input_tokens": cr,
                    "cache_creation_input_tokens": 0,
                    "model": "gpt-6.3-astra",
                },
            }
        )
        con.execute(
            "INSERT INTO conversation_events VALUES (?,?,?,?,?,?,?,?)",
            (uuid.uuid4().bytes, child_id.bytes, turn_c.bytes, bind_c.bytes, seq, "usage_updated", payload, now_iso),
        )

    con.commit()
    con.close()
    return str(parent_id), str(child_id)


class TestNexusCore(unittest.TestCase):
    def test_readonly_protection(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "dimo.sqlite"
            _build_fixture_dimo_db(db)
            reader = DimoReadOnlyReader(db)
            try:
                conn = reader._connect()
                self.assertIsNotNone(conn)
                with self.assertRaises(sqlite3.OperationalError):
                    conn.execute("CREATE TABLE evil (id INT)")
            finally:
                reader.close()

    def test_usage_dedup_regression_and_continuation_active(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            dimo_db = Path(tmp) / "dimo.sqlite"
            ledger_db = Path(tmp) / "nexus.sqlite3"
            parent_id, child_id = _build_fixture_dimo_db(dimo_db)

            cfg = AppConfig(dimo_db_path=dimo_db, ledger_db_path=ledger_db)
            engine = NexusEngine(cfg)
            try:
                has_active = engine.poll_once()
                self.assertTrue(has_active)
                st = engine.get_state()

                # 验证续接子会话虽 delegation='completed'，但因 turn='running' 依然被识别为 working
                child_node = next(n for n in st["nodes"] if n["id"] == child_id)
                self.assertEqual(child_node["live_state"], "working")
                self.assertIn("阅读", child_node["action_text"])

                # 验证密钥脱敏生效
                parent_node = next(n for n in st["nodes"] if n["id"] == parent_id)
                self.assertNotIn("sk-secret", parent_node["title"])
                self.assertIn("[已脱敏]", parent_node["title"])

                # 验证边存在且因节点活跃被点亮
                self.assertEqual(len(st["edges"]), 1)
                self.assertTrue(st["edges"][0]["active"])
                self.assertTrue(st["edges"][0]["both_active"])

                # 验证同一 turn 内累计事件准确对账（29127 + 852 + 81280 = 111259），且二次轮询绝不重复记账
                tot_all = engine.ledger.get_range_totals()
                self.assertEqual(tot_all["input"], 29127)
                self.assertEqual(tot_all["output"], 852)
                self.assertEqual(tot_all["cache_read"], 81280)
                self.assertEqual(tot_all["total"], 111259)

                # 二次轮询应零重复增量
                engine.poll_once()
                tot_after = engine.ledger.get_range_totals()
                self.assertEqual(tot_after["total"], 111259)
            finally:
                engine.stop()

    def test_http_server_auth_and_api(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            dimo_db = Path(tmp) / "dimo.sqlite"
            ledger_db = Path(tmp) / "nexus.sqlite3"
            _build_fixture_dimo_db(dimo_db)

            cfg = AppConfig(dimo_db_path=dimo_db, ledger_db_path=ledger_db)
            engine = NexusEngine(cfg)
            engine.poll_once()
            srv = NexusHTTPServer(engine, host="127.0.0.1", port=0)
            srv.start()
            try:
                # 1. 无 Token 访问 /api/v1/state 必须返回 401
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(f"{srv.base_url}/api/v1/state", timeout=3)
                self.assertEqual(ctx.exception.code, 401)

                # 2. 带正确 Token 访问返回 200 且结构完整
                req = urllib.request.Request(
                    f"{srv.base_url}/api/v1/state",
                    headers={"X-Nexus-Token": srv.token},
                )
                with urllib.request.urlopen(req, timeout=3) as resp:
                    self.assertEqual(resp.status, 200)
                    data = json.loads(resp.read().decode("utf-8"))
                    self.assertTrue(data["connected"])
                    self.assertEqual(data["summary"]["active_agents"], 2)

                # 3. 首页正常注入一次性 Token
                with urllib.request.urlopen(f"{srv.base_url}/", timeout=3) as resp:
                    html = resp.read().decode("utf-8")
                    self.assertIn(srv.token, html)
                    self.assertNotIn("__NEXUS_TOKEN__", html)
            finally:
                srv.stop()
                engine.stop()

    def test_live_dimo_readonly_integration(self) -> None:
        """若本机存在真实 Dimo 数据库，执行一次只读端到端核验。"""
        if not DEFAULT_DIMO_DB_PATH.exists():
            self.skipTest("本机未检测到真实 Dimo 数据库")
        with tempfile.TemporaryDirectory() as tmp:
            ledger_db = Path(tmp) / "test_live_ledger.sqlite3"
            cfg = AppConfig(dimo_db_path=DEFAULT_DIMO_DB_PATH, ledger_db_path=ledger_db)
            engine = NexusEngine(cfg)
            try:
                engine.poll_once()
                st = engine.get_state()
                self.assertTrue(st["connected"])
                self.assertGreater(len(st["nodes"]), 0)
                self.assertGreater(st["usage"]["all_snapshots"]["total"], 0)
            finally:
                engine.stop()

    def test_station_peak_and_private_replay(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "dimo.sqlite"
            parent, child = _build_fixture_dimo_db(db)
            con = sqlite3.connect(db)
            con.execute("INSERT INTO projects VALUES (?, ?, ?, ?)", (uuid.uuid4().bytes, "同名", "", ""))
            con.execute("UPDATE projects SET name = '同名'")
            con.execute("INSERT INTO conversation_usage_snapshots "
                        "(conversation_id, context_used, context_window_max) VALUES (?, ?, ?)",
                        (uuid.UUID(parent).bytes, 3000, 4000))
            con.commit()
            con.close()
            engine = NexusEngine(AppConfig(dimo_db_path=db, ledger_db_path=Path(tmp) / "test.sqlite"))
            try:
                engine.settings["privacy_mode"] = True
                engine.poll_once()
                state = engine.get_state()
                projects = sorted(state["projects"], key=lambda item: item["count"])
                self.assertEqual(len(projects), 2)
                self.assertIsNone(projects[0]["peak"])
                self.assertEqual(projects[1]["peak"]["ratio"], .75)
                self.assertEqual(projects[1]["reported"], 2)
                self.assertEqual(projects[1]["peak"]["id"], str(parent))
                self.assertNotIn("同名", str(projects))
                frame = engine.get_replay_frames()[0]["summary"]
                self.assertEqual(len(frame["projects"]), 2)
                self.assertNotIn("name", frame["projects"][0])
                self.assertEqual(frame["active_nodes"][0]["project_key"], projects[1]["key"])
            finally:
                engine.stop()

    def test_global_project_survives_privacy(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "dimo.sqlite"
            _build_fixture_dimo_db(db)
            con = sqlite3.connect(db)
            con.execute("UPDATE projects SET name = 'Global'")
            con.execute("INSERT INTO projects VALUES (?, ?, ?, ?)", (uuid.uuid4().bytes, "global-tools", "", ""))
            con.commit()
            con.close()
            engine = NexusEngine(AppConfig(dimo_db_path=db, ledger_db_path=Path(tmp) / "test.sqlite"))
            try:
                engine.settings["privacy_mode"] = True
                engine.poll_once()
                projects = engine.get_state()["projects"]
                self.assertEqual([p["count"] for p in projects if p["is_global"]], [2])
                self.assertTrue(all("global" not in p["name"].lower() for p in projects))
                replay = engine.get_replay_frames()[0]["summary"]["projects"]
                self.assertEqual(sum(p["is_global"] for p in replay), 1)
            finally:
                engine.stop()

    def test_watcher_restart_without_eight_second_gap(self) -> None:
        from unittest.mock import Mock, patch
        from backend.main import watch_dimo
        samples = iter([set(), {10, 11}, {10, 12}, None, {10}, {21}, set(), {32}])
        stop, launch = Mock(), Mock(return_value=True)
        stop.is_set.side_effect = [False] * 8 + [True]
        stop.wait.return_value = False
        with patch("backend.main.dimo_pids", side_effect=samples):
            watch_dimo(stop, launch, Mock())
        self.assertEqual(launch.call_count, 3)

    def test_redact_text_privacy(self) -> None:
        self.assertEqual(redact_text("敏感标题", privacy_mode=True), "已隐藏（隐私模式）")
        self.assertIn("[已脱敏]", redact_text("token Bearer eyJhbGciOiJIUzI1NiJ9.abc"))

    def test_cross_turn_cumulative_not_double_counted(self) -> None:
        """验证 Codex 同 binding 跨 turn 累计值只记差分，且 Antigravity 按 turn 归零独立上报不丢账。"""
        with tempfile.TemporaryDirectory() as tmp:
            ledger = NexusLedger(Path(tmp) / "ledger.sqlite3")
            try:
                now = time.time()
                meta = {
                    "c-codex": {"agent_id": "codex", "model": "gpt-6.3-astra", "project_name": "P1"},
                    "c-ag": {"agent_id": "antigravity", "model": "gemini-4-neon", "project_name": "P1"},
                }
                events = [
                    # Codex: turn1 累计 1000，turn2 跨 turn 累计到 1350（真实增量应为 350，总计 1350）
                    {"conversation_id": "c-codex", "sequence": 1, "turn_id": "t1", "binding_id": "b1", "created_at": now, "model": "gpt-6.3-astra", "input_tokens": 200, "output_tokens": 50, "cache_read_tokens": 750, "cache_write_tokens": 0},
                    {"conversation_id": "c-codex", "sequence": 2, "turn_id": "t2", "binding_id": "b1", "created_at": now, "model": "gpt-6.3-astra", "input_tokens": 250, "output_tokens": 100, "cache_read_tokens": 1000, "cache_write_tokens": 0},
                    # Antigravity: turn1 报 500，中间全零心跳，turn2 归零后报独立 300（总计 800）
                    {"conversation_id": "c-ag", "sequence": 1, "turn_id": "a1", "binding_id": "ba1", "created_at": now, "model": "gemini-4-neon", "input_tokens": 0, "output_tokens": 100, "cache_read_tokens": 400, "cache_write_tokens": 0},
                    {"conversation_id": "c-ag", "sequence": 2, "turn_id": "a2", "binding_id": "ba1", "created_at": now, "model": "gemini-4-neon", "input_tokens": 0, "output_tokens": 0, "cache_read_tokens": 0, "cache_write_tokens": 0},
                    {"conversation_id": "c-ag", "sequence": 3, "turn_id": "a2", "binding_id": "ba1", "created_at": now, "model": "gemini-4-neon", "input_tokens": 0, "output_tokens": 50, "cache_read_tokens": 250, "cache_write_tokens": 0},
                ]
                ledger.ingest_usage_events(events, meta)
                tot = ledger.get_range_totals()
                self.assertEqual(tot["total"], 1350 + 800)
            finally:
                ledger.close()


if __name__ == "__main__":
    unittest.main()
