"""配置管理模块：路径解析、运行参数、模型价格表与用户设置持久化。"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent.parent
FRONTEND_DIR = PROJECT_ROOT / "frontend"

# 本地数据目录，绝不污染项目 Git 仓库
LOCAL_DATA_ROOT = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "DimoNexus"
DATA_DIR = LOCAL_DATA_ROOT / "data"
LOG_DIR = LOCAL_DATA_ROOT / "logs"
EDGE_PROFILE_DIR = LOCAL_DATA_ROOT / "edge-profile"
LEDGER_DB_PATH = DATA_DIR / "nexus.sqlite3"
SETTINGS_PATH = DATA_DIR / "settings.json"
RUNTIME_INFO_PATH = DATA_DIR / "runtime.json"

# 默认 Dimo 数据库路径（只读访问）
DEFAULT_DIMO_DB_PATH = (
    Path(os.environ.get("APPDATA", str(Path.home())))
    / "Dimo"
    / "dimo"
    / "data"
    / "db.sqlite"
)

# 默认参考单价（美元 / 1M tokens），仅用于用户开启估算时参考，可在设置中自由修改
DEFAULT_PRICING: dict[str, dict[str, float]] = {
    "gpt-6.3-astra": {"input": 8.0, "output": 40.0, "cache_read": 0.8, "cache_write": 10.0},
    "gpt-6.2-astra": {"input": 8.0, "output": 40.0, "cache_read": 0.8, "cache_write": 10.0},
    "gpt-6.2-sol": {"input": 2.5, "output": 10.0, "cache_read": 0.25, "cache_write": 3.0},
    "gpt-6.1-sol": {"input": 2.0, "output": 8.0, "cache_read": 0.2, "cache_write": 2.5},
    "gemini-4-neon": {"input": 3.0, "output": 15.0, "cache_read": 0.3, "cache_write": 3.75},
    "kimi-code/k3.1-pro": {"input": 1.2, "output": 5.0, "cache_read": 0.15, "cache_write": 1.5},
    "deepseek": {"input": 0.55, "output": 2.2, "cache_read": 0.14, "cache_write": 0.7},
}

DEFAULT_SETTINGS: dict[str, Any] = {
    "quality": "standard",  # ultra | standard | eco
    "sound_enabled": False,  # 默认静音，用户点击后开启
    "privacy_mode": False,  # 开启后隐藏会话标题与工具明细
    "follow_dimo_close": False,  # Dimo 退出时是否自动关闭窗口
    "always_on_top_mini": True,
    "pricing_currency": "USD",
    "pricing_rules": DEFAULT_PRICING,
}


def ensure_local_dirs() -> None:
    """确保本地运行数据目录存在。"""
    for folder in (DATA_DIR, LOG_DIR, EDGE_PROFILE_DIR):
        folder.mkdir(parents=True, exist_ok=True)


def load_settings() -> dict[str, Any]:
    """加载用户设置，缺省项用默认值补齐。"""
    ensure_local_dirs()
    merged = json.loads(json.dumps(DEFAULT_SETTINGS))
    if SETTINGS_PATH.exists():
        try:
            raw = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                for key, val in raw.items():
                    if key == "pricing_rules" and isinstance(val, dict):
                        merged["pricing_rules"].update(val)
                    elif key in merged:
                        merged[key] = val
        except Exception:
            pass
    return merged


def save_settings(patch: dict[str, Any]) -> dict[str, Any]:
    """合并保存用户设置并返回最新配置。"""
    current = load_settings()
    for key, val in patch.items():
        if key == "pricing_rules" and isinstance(val, dict):
            cleaned: dict[str, dict[str, float]] = {}
            for model, rule in val.items():
                if not isinstance(model, str) or not isinstance(rule, dict):
                    continue
                cleaned[model.strip()[:80]] = {
                    "input": max(0.0, float(rule.get("input", 0.0))),
                    "output": max(0.0, float(rule.get("output", 0.0))),
                    "cache_read": max(0.0, float(rule.get("cache_read", 0.0))),
                    "cache_write": max(0.0, float(rule.get("cache_write", 0.0))),
                }
            current["pricing_rules"].update(cleaned)
        elif key in DEFAULT_SETTINGS:
            current[key] = val
    ensure_local_dirs()
    SETTINGS_PATH.write_text(
        json.dumps(current, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return current


@dataclass
class AppConfig:
    """应用运行配置。"""

    dimo_db_path: Path = field(default_factory=lambda: DEFAULT_DIMO_DB_PATH)
    ledger_db_path: Path = field(default_factory=lambda: LEDGER_DB_PATH)
    host: str = "127.0.0.1"
    port: int = 0  # 0 表示自动选择随机空闲端口
    poll_active_sec: float = 0.65
    poll_idle_sec: float = 1.6
    max_recent_sessions: int = 240
