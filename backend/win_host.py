"""Windows 宿主与联动守护模块（纯 ctypes Win32 + Edge App 独立窗，零第三方依赖）。

核心职责：
1. 命名互斥量单实例控制，避免重复启动多个后台服务。
2. 过滤当前用户会话 ID 稳定检测 Dimo.exe（兼容多进程与无 MainWindowHandle 场景）。
3. 优先通过 Win32 恢复已打开的「龙脉 / 龙瞳」独立窗口，避免重复双击无限弹窗；
   无已有窗口时使用独立 --user-data-dir + SW_SHOWNORMAL + --new-window 启动 Edge 独立桌面软件窗。
4. 完整声明 64 位安全的 Win32 ctypes 函数签名，实现原生系统托盘图标与右键菜单。
5. 日志文件自动写入 %LOCALAPPDATA%\\DimoNexus\\logs\\nexus.log（绝不记录 Token）。
"""

from __future__ import annotations

import csv
import ctypes
import ctypes.wintypes as wt
import io
import json
import logging
import os
import shutil
import subprocess
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

from .config import EDGE_PROFILE_DIR, LOG_DIR, RUNTIME_INFO_PATH, ensure_local_dirs

MUTEX_NAME_SERVICE = "Local\\DimoNexusServiceSingleInstance_v1"
EDGE_CANDIDATES = [
    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
    Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
    Path(os.environ.get("LOCALAPPDATA", "")) / r"Microsoft\Edge\Application\msedge.exe",
]


def setup_logger() -> logging.Logger:
    """初始化本地文件日志（严禁打印会话 Token）。"""
    ensure_local_dirs()
    logger = logging.getLogger("dimo_nexus")
    if not logger.handlers:
        logger.setLevel(logging.INFO)
        fh = logging.FileHandler(LOG_DIR / "nexus.log", encoding="utf-8")
        fh.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(message)s"))
        logger.addHandler(fh)
    return logger


def _setup_win32_types() -> tuple[Any, Any, Any]:
    """统一声明 64 位 Windows 安全的 ctypes 指针与句柄签名，避免句柄截断。"""
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    shell32 = ctypes.WinDLL("shell32", use_last_error=True)

    kernel32.GetModuleHandleW.argtypes = [wt.LPCWSTR]
    kernel32.GetModuleHandleW.restype = wt.HMODULE
    kernel32.CreateMutexW.argtypes = [wt.LPVOID, wt.BOOL, wt.LPCWSTR]
    kernel32.CreateMutexW.restype = wt.HANDLE
    kernel32.CloseHandle.argtypes = [wt.HANDLE]
    kernel32.CloseHandle.restype = wt.BOOL
    kernel32.ProcessIdToSessionId.argtypes = [wt.DWORD, ctypes.POINTER(wt.DWORD)]
    kernel32.ProcessIdToSessionId.restype = wt.BOOL

    user32.DefWindowProcW.argtypes = [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
    user32.DefWindowProcW.restype = ctypes.c_ssize_t
    user32.CreateWindowExW.argtypes = [
        wt.DWORD, wt.LPCWSTR, wt.LPCWSTR, wt.DWORD,
        ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
        wt.HWND, wt.HMENU, wt.HINSTANCE, wt.LPVOID,
    ]
    user32.CreateWindowExW.restype = wt.HWND
    user32.DestroyWindow.argtypes = [wt.HWND]
    user32.DestroyWindow.restype = wt.BOOL
    user32.PostMessageW.argtypes = [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
    user32.PostMessageW.restype = wt.BOOL
    user32.LoadIconW.argtypes = [wt.HINSTANCE, wt.LPCWSTR]
    user32.LoadIconW.restype = wt.HICON
    user32.LoadImageW.argtypes = [wt.HINSTANCE, wt.LPCWSTR, wt.UINT, ctypes.c_int, ctypes.c_int, wt.UINT]
    user32.LoadImageW.restype = wt.HANDLE
    user32.CreatePopupMenu.argtypes = []
    user32.CreatePopupMenu.restype = wt.HMENU
    user32.AppendMenuW.argtypes = [wt.HMENU, wt.UINT, ctypes.c_size_t, wt.LPCWSTR]
    user32.AppendMenuW.restype = wt.BOOL
    user32.DestroyMenu.argtypes = [wt.HMENU]
    user32.DestroyMenu.restype = wt.BOOL
    user32.SetForegroundWindow.argtypes = [wt.HWND]
    user32.SetForegroundWindow.restype = wt.BOOL
    user32.ShowWindow.argtypes = [wt.HWND, ctypes.c_int]
    user32.ShowWindow.restype = wt.BOOL
    user32.IsIconic.argtypes = [wt.HWND]
    user32.IsIconic.restype = wt.BOOL
    user32.IsWindowVisible.argtypes = [wt.HWND]
    user32.IsWindowVisible.restype = wt.BOOL
    user32.GetWindowTextLengthW.argtypes = [wt.HWND]
    user32.GetWindowTextLengthW.restype = ctypes.c_int
    user32.GetWindowTextW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
    user32.GetWindowTextW.restype = ctypes.c_int
    user32.GetCursorPos.argtypes = [ctypes.POINTER(wt.POINT)]
    user32.GetCursorPos.restype = wt.BOOL
    user32.TrackPopupMenu.argtypes = [
        wt.HMENU, wt.UINT, ctypes.c_int, ctypes.c_int,
        ctypes.c_int, wt.HWND, wt.LPVOID,
    ]
    user32.TrackPopupMenu.restype = wt.BOOL
    user32.GetMessageW.argtypes = [ctypes.POINTER(wt.MSG), wt.HWND, wt.UINT, wt.UINT]
    user32.GetMessageW.restype = wt.BOOL
    user32.TranslateMessage.argtypes = [ctypes.POINTER(wt.MSG)]
    user32.TranslateMessage.restype = wt.BOOL
    user32.DispatchMessageW.argtypes = [ctypes.POINTER(wt.MSG)]
    user32.DispatchMessageW.restype = ctypes.c_ssize_t
    user32.PostQuitMessage.argtypes = [ctypes.c_int]
    user32.PostQuitMessage.restype = None

    return kernel32, user32, shell32


def get_current_session_id() -> int | None:
    """获取当前进程所属 Windows 用户会话 ID。"""
    try:
        kernel32, _, _ = _setup_win32_types()
        sid = wt.DWORD(0)
        if kernel32.ProcessIdToSessionId(os.getpid(), ctypes.byref(sid)):
            return int(sid.value)
    except Exception:
        pass
    return None


def find_msedge() -> str | None:
    """定位本机 Microsoft Edge 可执行文件。"""
    for p in EDGE_CANDIDATES:
        if p.is_file():
            return str(p)
    return shutil.which("msedge") or shutil.which("msedge.exe")


def dimo_pids() -> set[int] | None:
    """当前桌面会话中的 Dimo 进程号，检测失败时保留上一次状态。"""
    my_sid = get_current_session_id()
    found = set()
    try:
        out = subprocess.check_output(
            ["tasklist", "/FI", "IMAGENAME eq Dimo.exe", "/NH", "/FO", "CSV"],
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            text=True,
            encoding="utf-8",
            errors="ignore",
            timeout=3.0,
        )
        reader = csv.reader(io.StringIO(out))
        for row in reader:
            if len(row) < 4:
                continue
            if row[0].strip().lower() != "dimo.exe":
                continue
            if my_sid is not None:
                try:
                    proc_sid = int(row[3].strip())
                    if proc_sid != my_sid:
                        continue
                except ValueError:
                    continue
            found.add(int(row[1]))
        return found
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def acquire_single_instance(name: str = MUTEX_NAME_SERVICE) -> int | None:
    """获取当前用户会话命名互斥量；若已存在实例则返回 None。"""
    kernel32, _, _ = _setup_win32_types()
    handle = kernel32.CreateMutexW(None, False, name)
    if not handle:
        return None
    err = ctypes.get_last_error()
    ERROR_ALREADY_EXISTS = 183
    if err == ERROR_ALREADY_EXISTS:
        kernel32.CloseHandle(handle)
        return None
    return int(handle)


def release_single_instance(handle: int | None) -> None:
    if not handle:
        return
    try:
        kernel32, _, _ = _setup_win32_types()
        kernel32.CloseHandle(wt.HANDLE(handle))
    except Exception:
        pass


def try_focus_existing_window(title_keyword: str) -> bool:
    """尝试查找并恢复当前桌面中已打开的对应独立窗口，避免重复双击无限弹窗。"""
    try:
        _, user32, _ = _setup_win32_types()
        SW_RESTORE = 9
        SW_SHOW = 5
        found: list[int] = []

        enum_proc = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)

        def _cb(hwnd: int, _lparam: int) -> bool:
            if not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length <= 0:
                return True
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            if title_keyword in buf.value:
                found.append(int(hwnd))
                return False
            return True

        user32.EnumWindows(enum_proc(_cb), 0)
        if not found:
            return False
        hwnd = wt.HWND(found[0])
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
        else:
            user32.ShowWindow(hwnd, SW_SHOW)
        user32.SetForegroundWindow(hwnd)
        return True
    except Exception:
        return False


def launch_edge_app_window(
    url: str,
    width: int = 1440,
    height: int = 900,
    profile_suffix: str = "main",
    pos: tuple[int, int] | None = None,
    title_keyword: str | None = None,
) -> bool:
    """优先唤醒已有独立窗口；若不存在则以 SW_SHOWNORMAL 拉起独立 Edge App 桌面窗口。"""
    logger = setup_logger()
    if title_keyword and try_focus_existing_window(title_keyword):
        logger.info("Restored existing window matching: %s", title_keyword)
        return True

    ensure_local_dirs()
    edge = find_msedge()
    if not edge:
        try:
            os.startfile(url)  # type: ignore[attr-defined]
            return True
        except Exception as exc:
            logger.error("Fallback os.startfile failed: %s", exc)
            return False

    profile_dir = EDGE_PROFILE_DIR / profile_suffix
    profile_dir.mkdir(parents=True, exist_ok=True)
    args = [
        edge,
        "--new-window",
        f"--app={url}",
        f"--user-data-dir={profile_dir}",
        f"--window-size={width},{height}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-features=msEdgeSidebarV2",
    ]
    if pos is not None:
        args.append(f"--window-position={pos[0]},{pos[1]}")

    # 显式指定 SW_SHOWNORMAL，彻底避免继承任何隐藏窗口状态
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 1  # SW_SHOWNORMAL

    try:
        proc = subprocess.Popen(
            args,
            startupinfo=si,
            close_fds=True,
        )
        logger.info("Launched independent Edge app window (profile=%s, pid=%s)", profile_suffix, proc.pid)
        return proc is not None
    except Exception as exc:
        logger.error("Failed to launch Edge app window: %s", exc)
        return False


def read_runtime_info() -> dict[str, Any] | None:
    """读取并校验 runtime.json（严格限制 127.0.0.1 环回地址）。"""
    if not RUNTIME_INFO_PATH.is_file():
        return None
    try:
        info = json.loads(RUNTIME_INFO_PATH.read_text(encoding="utf-8"))
        if not isinstance(info, dict):
            return None
        url = str(info.get("url") or "")
        parsed = urlparse(url)
        if parsed.scheme != "http" or parsed.hostname != "127.0.0.1" or not parsed.port:
            return None
        if not info.get("token"):
            return None
        return info
    except Exception:
        return None


def call_existing_instance(endpoint: str) -> tuple[bool, dict[str, Any] | None]:
    """向已在运行的本地龙脉服务发送受鉴权 POST 请求（如 /api/v1/window/main 或 /api/v1/shutdown）。"""
    info = read_runtime_info()
    if not info:
        return False, None
    url = f"{info['url']}{endpoint}"
    req = urllib.request.Request(
        url,
        data=b"{}",
        method="POST",
        headers={
            "X-Nexus-Token": str(info["token"]),
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=1.5) as resp:
            if resp.status == 200:
                return True, info
    except Exception:
        pass
    return False, info


def write_runtime_info(url: str, port: int, mode: str, token: str) -> None:
    """记录当前运行端口、模式与本地优雅停服凭证（仅保存在当前用户 LocalAppData）。"""
    ensure_local_dirs()
    try:
        RUNTIME_INFO_PATH.write_text(
            json.dumps(
                {
                    "url": url,
                    "port": port,
                    "mode": mode,
                    "pid": os.getpid(),
                    "token": token,
                    "updated_at": time.time(),
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
    except Exception:
        pass


# ==================== 纯 ctypes Win32 系统托盘图标 ====================

WM_DESTROY = 0x0002
WM_COMMAND = 0x0111
WM_USER = 0x0400
WM_TRAY = WM_USER + 20
WM_LBUTTONDBLCLK = 0x0203
WM_RBUTTONUP = 0x0205

NIM_ADD = 0x00000000
NIM_DELETE = 0x00000002
NIF_MESSAGE = 0x00000001
NIF_ICON = 0x00000002
NIF_TIP = 0x00000004
MF_STRING = 0x00000000
MF_SEPARATOR = 0x00000800
TPM_RIGHTBUTTON = 0x0002
IDI_APPLICATION = 32512

CMD_OPEN_MAIN = 1001
CMD_OPEN_MINI = 1002
CMD_EXIT = 1009

WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)


class WNDCLASSW(ctypes.Structure):
    _fields_ = [
        ("style", wt.UINT),
        ("lpfnWndProc", WNDPROC),
        ("cbClsExtra", ctypes.c_int),
        ("cbWndExtra", ctypes.c_int),
        ("hInstance", wt.HINSTANCE),
        ("hIcon", wt.HICON),
        ("hCursor", wt.HANDLE),
        ("hbrBackground", wt.HBRUSH),
        ("lpszMenuName", wt.LPCWSTR),
        ("lpszClassName", wt.LPCWSTR),
    ]


class NOTIFYICONDATAW(ctypes.Structure):
    _fields_ = [
        ("cbSize", wt.DWORD),
        ("hWnd", wt.HWND),
        ("uID", wt.UINT),
        ("uFlags", wt.UINT),
        ("uCallbackMessage", wt.UINT),
        ("hIcon", wt.HICON),
        ("szTip", wt.WCHAR * 128),
    ]


class WindowsTrayIcon:
    """轻量原生 Windows 托盘菜单（纯标准库 ctypes，64 位安全指针签名）。"""

    def __init__(
        self,
        tooltip: str,
        on_open_main: Callable[[], None],
        on_open_mini: Callable[[], None],
        on_exit: Callable[[], None],
    ) -> None:
        self.tooltip = tooltip[:120]
        self.on_open_main = on_open_main
        self.on_open_mini = on_open_mini
        self.on_exit = on_exit
        self._hwnd: int | None = None
        self._thread: threading.Thread | None = None
        self._wndproc_ref: Any = None

    def start(self) -> None:
        self._thread = threading.Thread(target=self._run_message_loop, name="NexusTray", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        if self._hwnd:
            try:
                _, user32, _ = _setup_win32_types()
                user32.PostMessageW(wt.HWND(self._hwnd), WM_DESTROY, 0, 0)
            except Exception:
                pass

    def _run_message_loop(self) -> None:
        kernel32, user32, shell32 = _setup_win32_types()
        user32.RegisterClassW.argtypes = [ctypes.POINTER(WNDCLASSW)]
        user32.RegisterClassW.restype = wt.ATOM
        shell32.Shell_NotifyIconW.argtypes = [wt.DWORD, ctypes.POINTER(NOTIFYICONDATAW)]
        shell32.Shell_NotifyIconW.restype = wt.BOOL

        hinstance = kernel32.GetModuleHandleW(None)
        class_name = f"DimoNexusTrayClass_{os.getpid()}"

        def _wnd_proc(hwnd: int, msg: int, wparam: int, lparam: int) -> int:
            if msg == WM_TRAY:
                if lparam == WM_LBUTTONDBLCLK:
                    threading.Thread(target=self.on_open_main, daemon=True).start()
                    return 0
                if lparam == WM_RBUTTONUP:
                    self._show_context_menu(user32, hwnd)
                    return 0
            elif msg == WM_COMMAND:
                cmd = wparam & 0xFFFF
                if cmd == CMD_OPEN_MAIN:
                    threading.Thread(target=self.on_open_main, daemon=True).start()
                elif cmd == CMD_OPEN_MINI:
                    threading.Thread(target=self.on_open_mini, daemon=True).start()
                elif cmd == CMD_EXIT:
                    threading.Thread(target=self.on_exit, daemon=True).start()
                    user32.DestroyWindow(hwnd)
                return 0
            elif msg == WM_DESTROY:
                nid = NOTIFYICONDATAW()
                nid.cbSize = ctypes.sizeof(NOTIFYICONDATAW)
                nid.hWnd = hwnd
                nid.uID = 1
                shell32.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(nid))
                user32.PostQuitMessage(0)
                return 0
            return int(user32.DefWindowProcW(hwnd, msg, wparam, lparam))

        self._wndproc_ref = WNDPROC(_wnd_proc)
        wc = WNDCLASSW()
        wc.lpfnWndProc = self._wndproc_ref
        wc.hInstance = hinstance
        wc.lpszClassName = class_name
        user32.RegisterClassW(ctypes.byref(wc))

        hwnd = user32.CreateWindowExW(
            0, class_name, "DimoNexusTray", 0, 0, 0, 0, 0, None, None, hinstance, None
        )
        if not hwnd:
            return
        self._hwnd = int(hwnd)

        dimo_ico = Path(os.environ.get("APPDATA", "")) / r"Dimo\dimo\data\taskbar-icons\app-logo-default-dark.ico"
        hicon = None
        if dimo_ico.is_file():
            IMAGE_ICON = 1
            LR_LOADFROMFILE = 0x0010
            hicon = user32.LoadImageW(None, str(dimo_ico), IMAGE_ICON, 32, 32, LR_LOADFROMFILE)
        if not hicon:
            hicon = user32.LoadIconW(None, ctypes.cast(ctypes.c_void_p(IDI_APPLICATION), wt.LPCWSTR))

        nid = NOTIFYICONDATAW()
        nid.cbSize = ctypes.sizeof(NOTIFYICONDATAW)
        nid.hWnd = hwnd
        nid.uID = 1
        nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP
        nid.uCallbackMessage = WM_TRAY
        nid.hIcon = hicon
        nid.szTip = self.tooltip
        shell32.Shell_NotifyIconW(NIM_ADD, ctypes.byref(nid))

        msg = wt.MSG()
        while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            user32.TranslateMessage(ctypes.byref(msg))
            user32.DispatchMessageW(ctypes.byref(msg))

    def _show_context_menu(self, user32: Any, hwnd: int) -> None:
        hmenu = user32.CreatePopupMenu()
        if not hmenu:
            return
        user32.AppendMenuW(hmenu, MF_STRING, CMD_OPEN_MAIN, "打开「龙脉」指挥舱")
        user32.AppendMenuW(hmenu, MF_STRING, CMD_OPEN_MINI, "打开「龙瞳」迷你悬浮条")
        user32.AppendMenuW(hmenu, MF_SEPARATOR, 0, None)
        user32.AppendMenuW(hmenu, MF_STRING, CMD_EXIT, "退出龙脉守护")

        pt = wt.POINT()
        user32.GetCursorPos(ctypes.byref(pt))
        user32.SetForegroundWindow(hwnd)
        user32.TrackPopupMenu(hmenu, TPM_RIGHTBUTTON, pt.x, pt.y, 0, hwnd, None)
        user32.DestroyMenu(hmenu)
