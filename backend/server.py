"""本地受限 HTTP / SSE 服务器（仅监听 127.0.0.1，纯 Python 标准库实现）。"""

from __future__ import annotations

import json
import mimetypes
import queue
import secrets
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, urlparse

from .config import FRONTEND_DIR
from .engine import NexusEngine

# 注册常见静态资源 MIME，防止 Windows 注册表缺省导致 ES Module 加载失败
mimetypes.add_type("application/javascript; charset=utf-8", ".js")
mimetypes.add_type("text/css; charset=utf-8", ".css")
mimetypes.add_type("text/html; charset=utf-8", ".html")
mimetypes.add_type("image/svg+xml", ".svg")


class NexusHTTPServer:
    """封装本地多线程 HTTP + SSE 服务与安全校验。"""

    def __init__(
        self,
        engine: NexusEngine,
        host: str = "127.0.0.1",
        port: int = 0,
        on_open_mini: Callable[[], None] | None = None,
        on_open_main: Callable[[], None] | None = None,
        on_shutdown: Callable[[], None] | None = None,
    ) -> None:
        self.engine = engine
        self.host = host
        self.token = secrets.token_urlsafe(18)
        self.on_open_mini = on_open_mini
        self.on_open_main = on_open_main
        self.on_shutdown = on_shutdown
        self._sse_lock = threading.Lock()
        self._sse_clients = 0
        self._max_sse_clients = 16

        outer = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                # 静默标准日志，避免后台无控制台时触发异常输出
                return

            def _is_valid_host(self) -> bool:
                host_hdr = (self.headers.get("Host") or "").split(":")[0].lower()
                return host_hdr in ("127.0.0.1", "localhost")

            def _is_authorized(self, query: dict[str, list[str]]) -> bool:
                hdr_token = self.headers.get("X-Nexus-Token")
                qry_token = (query.get("token") or [None])[0]
                return secrets.compare_digest(str(hdr_token or qry_token or ""), outer.token)

            def _send_security_headers(self) -> None:
                self.send_header("X-Content-Type-Options", "nosniff")
                self.send_header("Referrer-Policy", "no-referrer")
                self.send_header(
                    "Content-Security-Policy",
                    "default-src 'self'; script-src 'self'; "
                    "style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
                    "connect-src 'self'; font-src 'self' local:;",
                )

            def _send_json(self, data: Any, status: int = 200) -> None:
                body = json.dumps(data, ensure_ascii=False).encode("utf-8")
                self.send_response(status)
                self._send_security_headers()
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def _serve_file(self, rel_path: str) -> None:
                # 严格防路径穿越
                candidate = (FRONTEND_DIR / rel_path.lstrip("/")).resolve()
                try:
                    candidate.relative_to(FRONTEND_DIR.resolve())
                except ValueError:
                    self._send_json({"error": "forbidden"}, status=HTTPStatus.FORBIDDEN)
                    return

                if not candidate.is_file():
                    self._send_json({"error": "not_found"}, status=HTTPStatus.NOT_FOUND)
                    return

                raw = candidate.read_bytes()
                # 向 HTML 页面注入一次性会话 Token（仅限本机环回访问）
                if candidate.suffix.lower() == ".html":
                    text = raw.decode("utf-8").replace("__NEXUS_TOKEN__", outer.token)
                    raw = text.encode("utf-8")

                ctype, _ = mimetypes.guess_type(str(candidate))
                self.send_response(HTTPStatus.OK)
                self._send_security_headers()
                self.send_header("Content-Type", ctype or "application/octet-stream")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_GET(self) -> None:  # noqa: N802
                if not self._is_valid_host():
                    self._send_json({"error": "invalid_host"}, status=HTTPStatus.FORBIDDEN)
                    return

                parsed = urlparse(self.path)
                path = parsed.path
                query = parse_qs(parsed.query)

                if path in ("/", "/index.html"):
                    self._serve_file("index.html")
                    return
                if path in ("/mini", "/mini.html"):
                    self._serve_file("mini.html")
                    return
                if path.startswith("/styles/") or path.startswith("/js/"):
                    self._serve_file(path)
                    return

                if path == "/api/v1/health":
                    st = outer.engine.get_state()
                    self._send_json(
                        {
                            "ok": True,
                            "connected": st.get("connected", False),
                            "status_text": st.get("status_text", ""),
                            "ts": time.time(),
                        }
                    )
                    return

                if not self._is_authorized(query):
                    self._send_json({"error": "unauthorized"}, status=HTTPStatus.UNAUTHORIZED)
                    return

                if path == "/api/v1/state":
                    self._send_json(outer.engine.get_state())
                    return

                if path == "/api/v1/replay":
                    limit = min(300, max(10, int((query.get("limit") or ["120"])[0])))
                    self._send_json({"frames": outer.engine.get_replay_frames(limit=limit)})
                    return

                if path == "/api/v1/settings":
                    self._send_json(outer.engine.get_settings())
                    return

                if path == "/api/v1/stream":
                    self._handle_sse()
                    return

                self._send_json({"error": "not_found"}, status=HTTPStatus.NOT_FOUND)

            def do_POST(self) -> None:  # noqa: N802
                if not self._is_valid_host():
                    self._send_json({"error": "invalid_host"}, status=HTTPStatus.FORBIDDEN)
                    return

                parsed = urlparse(self.path)
                query = parse_qs(parsed.query)
                if not self._is_authorized(query):
                    self._send_json({"error": "unauthorized"}, status=HTTPStatus.UNAUTHORIZED)
                    return

                length = int(self.headers.get("Content-Length") or "0")
                body = self.rfile.read(min(length, 65536)) if length > 0 else b"{}"
                try:
                    payload = json.loads(body.decode("utf-8")) if body else {}
                except Exception:
                    self._send_json({"error": "invalid_json"}, status=HTTPStatus.BAD_REQUEST)
                    return

                if parsed.path == "/api/v1/settings":
                    if not isinstance(payload, dict):
                        self._send_json({"error": "invalid_payload"}, status=HTTPStatus.BAD_REQUEST)
                        return
                    updated = outer.engine.update_settings(payload)
                    self._send_json(updated)
                    return

                if parsed.path == "/api/v1/window/mini":
                    if outer.on_open_mini:
                        threading.Thread(target=outer.on_open_mini, daemon=True).start()
                    self._send_json({"ok": True})
                    return

                if parsed.path == "/api/v1/window/main":
                    if outer.on_open_main:
                        threading.Thread(target=outer.on_open_main, daemon=True).start()
                    self._send_json({"ok": True})
                    return

                if parsed.path == "/api/v1/shutdown":
                    self._send_json({"ok": True, "closing": True})
                    if outer.on_shutdown:
                        threading.Thread(target=outer.on_shutdown, daemon=True).start()
                    return

                self._send_json({"error": "not_found"}, status=HTTPStatus.NOT_FOUND)

            def _handle_sse(self) -> None:
                with outer._sse_lock:
                    if outer._sse_clients >= outer._max_sse_clients:
                        self._send_json({"error": "too_many_streams"}, status=HTTPStatus.TOO_MANY_REQUESTS)
                        return
                    outer._sse_clients += 1

                try:
                    self.connection.settimeout(20.0)
                except Exception:
                    pass

                self.send_response(HTTPStatus.OK)
                self._send_security_headers()
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "keep-alive")
                self.end_headers()

                sub = outer.engine.subscribe()
                try:
                    # 立即推送首帧完整快照
                    first = json.dumps(outer.engine.get_state(), ensure_ascii=False)
                    self.wfile.write(f"event: state\ndata: {first}\n\n".encode("utf-8"))
                    self.wfile.flush()

                    while True:
                        try:
                            data = sub.get(timeout=15.0)
                            encoded = json.dumps(data, ensure_ascii=False)
                            self.wfile.write(f"event: state\ndata: {encoded}\n\n".encode("utf-8"))
                            self.wfile.flush()
                        except queue.Empty:
                            self.wfile.write(b": heartbeat\n\n")
                            self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError, OSError):
                    pass
                finally:
                    outer.engine.unsubscribe(sub)
                    with outer._sse_lock:
                        outer._sse_clients = max(0, outer._sse_clients - 1)

        self._httpd = ThreadingHTTPServer((host, port), Handler)
        self._httpd.daemon_threads = True
        self.port = int(self._httpd.server_address[1])
        self._thread: threading.Thread | None = None

    @property
    def base_url(self) -> str:
        return f"http://{self.host}:{self.port}"

    def start(self) -> None:
        self._thread = threading.Thread(
            target=self._httpd.serve_forever,
            kwargs={"poll_interval": 0.4},
            name="NexusHTTPServer",
            daemon=True,
        )
        self._thread.start()

    def stop(self) -> None:
        try:
            self._httpd.shutdown()
            self._httpd.server_close()
        except Exception:
            pass
