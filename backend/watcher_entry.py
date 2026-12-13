"""无工作目录依赖的后台守护入口（供 Windows 注册表 Run 自启直接调用）。"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.main import main

if __name__ == "__main__":
    raise SystemExit(main(["--mode", "watcher"]))
