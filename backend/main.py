"""龙脉 · DIMO NEXUS 主入口。

支持四种运行模式：
- app     : 复用已有实例唤醒主窗，或启动本地服务 + 托盘 + 弹出独立「龙脉」指挥舱窗口。
- mini    : 复用已有实例唤醒迷你条，或启动本地服务 + 托盘 + 弹出「龙瞳」迷你悬浮条。
- watcher : 后台静默守护模式（随系统登录自启，监听 Dimo.exe 启动即自动打开龙脉独立窗口）。
- server  : 仅启动本地 HTTP/SSE 服务并输出访问地址（适合调试）。
"""

from __future__ import annotations

import argparse
import signal
import sys
import threading
import time
from pathlib import Path

from .config import AppConfig, ensure_local_dirs
from .engine import NexusEngine
from .server import NexusHTTPServer
from .win_host import (
    WindowsTrayIcon,
    acquire_single_instance,
    call_existing_instance,
    dimo_pids,
    launch_edge_app_window,
    release_single_instance,
    setup_logger,
    write_runtime_info,
)


def watch_dimo(stop_event, open_window, logger):
    previous = set()
    while not stop_event.is_set():
        current = dimo_pids()
        if current is not None:
            # Dimo 主进程仍在时，渲染子进程的增减不会重新唤窗。
            if current and current.isdisjoint(previous):
                logger.info("Detected a new Dimo run, opening observatory.")
                if stop_event.wait(0.8):
                    break
                if open_window():
                    previous = current
            else:
                previous = current
        stop_event.wait(1.5)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="龙脉 · DIMO NEXUS — AI 协作同步与 Token 消耗观测舱")
    parser.add_argument(
        "--mode",
        choices=("app", "mini", "watcher", "server"),
        default="app",
        help="启动模式",
    )
    parser.add_argument("--port", type=int, default=0, help="指定端口（默认 0 自动分配空闲端口）")
    parser.add_argument("--db", type=str, default="", help="自定义只读 Dimo db.sqlite 路径")
    parser.add_argument("--no-tray", action="store_true", help="禁用系统托盘图标")
    args = parser.parse_args(argv)

    ensure_local_dirs()
    logger = setup_logger()

    # 共享单实例协调：
    # - app/mini 模式：若已有健康服务，直接通过受鉴权 API 唤醒独立窗口并退出，绝不重复启第二份服务。
    # - watcher 模式：若已有的是普通 app 服务，先优雅请它交棒再由 watcher 接管，确保 Dimo 监听始终在线。
    mutex_handle = None
    if args.mode in ("app", "mini", "watcher"):
        mutex_handle = acquire_single_instance()
        if mutex_handle is None:
            if args.mode == "app":
                ok, _ = call_existing_instance("/api/v1/window/main")
                if ok:
                    logger.info("Reused running instance to open main window.")
                    return 0
            elif args.mode == "mini":
                ok, _ = call_existing_instance("/api/v1/window/mini")
                if ok:
                    logger.info("Reused running instance to open mini window.")
                    return 0
            elif args.mode == "watcher":
                ok_info, info = call_existing_instance("/api/v1/window/main")
                if info and info.get("mode") == "watcher" and ok_info:
                    logger.info("Watcher already active; restored window.")
                    return 0
                # 若原实例为非 watcher 模式，请其优雅退出后由 watcher 接管
                call_existing_instance("/api/v1/shutdown")
                for _ in range(15):
                    time.sleep(0.2)
                    mutex_handle = acquire_single_instance()
                    if mutex_handle is not None:
                        break
                if mutex_handle is None:
                    logger.warning("Another DimoNexus instance still holds mutex; exiting.")
                    return 0

    cfg = AppConfig(port=args.port)
    if args.db:
        cfg.dimo_db_path = Path(args.db)

    engine = NexusEngine(cfg)
    stop_event = threading.Event()
    server_ref: list[NexusHTTPServer] = []

    def open_main_window() -> bool:
        if not server_ref:
            return False
        return launch_edge_app_window(
            f"{server_ref[0].base_url}/",
            width=1440,
            height=900,
            profile_suffix="main",
            title_keyword="长城深空观测站 · DIMO NEXUS",
        )

    def open_mini_window() -> bool:
        if not server_ref:
            return False
        return launch_edge_app_window(
            f"{server_ref[0].base_url}/mini",
            width=430,
            height=136,
            profile_suffix="mini",
            pos=(48, 48),
            title_keyword="龙瞳 · DIMO NEXUS",
        )

    def request_exit() -> None:
        stop_event.set()

    server = NexusHTTPServer(
        engine=engine,
        host=cfg.host,
        port=cfg.port,
        on_open_mini=open_mini_window,
        on_open_main=open_main_window,
        on_shutdown=request_exit,
    )
    server_ref.append(server)

    engine.start()
    server.start()
    write_runtime_info(server.base_url, server.port, args.mode, server.token)
    logger.info("DimoNexus started on %s (mode=%s)", server.base_url, args.mode)
    print(f"[DIMO NEXUS] 服务已就绪：{server.base_url} (mode={args.mode})")

    tray: WindowsTrayIcon | None = None
    if not args.no_tray and args.mode != "server" and sys.platform == "win32":
        tray = WindowsTrayIcon(
            tooltip="长城深空观测站 · DIMO NEXUS（双击打开指挥舱，右键菜单）",
            on_open_main=open_main_window,
            on_open_mini=open_mini_window,
            on_exit=request_exit,
        )
        tray.start()

    def _handle_sig(_signum: int, _frame: object) -> None:
        stop_event.set()

    signal.signal(signal.SIGINT, _handle_sig)
    signal.signal(signal.SIGTERM, _handle_sig)

    try:
        if args.mode == "app":
            open_main_window()
            while not stop_event.is_set():
                stop_event.wait(0.8)

        elif args.mode == "mini":
            open_mini_window()
            while not stop_event.is_set():
                stop_event.wait(0.8)

        elif args.mode == "server":
            while not stop_event.is_set():
                stop_event.wait(0.8)

        elif args.mode == "watcher":
            watch_dimo(stop_event, open_main_window, logger)
    finally:
        if tray is not None:
            tray.stop()
        server.stop()
        engine.stop()
        release_single_instance(mutex_handle)
        logger.info("DimoNexus exited cleanly.")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
