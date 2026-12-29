#!/usr/bin/env python3
"""
Headless Chromium CDP bridge for PDF Layer Studio MCP Server.

Runs an embedded loopback HTTP server serving the repository's real frontend
modules + `render_runner.html`, lazily launches a local Chromium-family browser
(Playwright Chromium, Google Chrome, or Microsoft Edge) via `--headless=new`,
and executes pixel-identical PNG previews, PDF text-coordinate inspection,
high-DPI PDF export, and JPG export over Chrome DevTools Protocol (CDP).

Zero Playwright Python package or Node.js dependency required.
"""

from __future__ import annotations

import asyncio
import atexit
import glob
import http.server
import json
import os
import secrets
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse

import httpx
import websockets

REPO_ROOT = Path(__file__).resolve().parent.parent
RUNNER_HTML_PATH = Path(__file__).resolve().parent / "render_runner.html"


def find_chromium_executable() -> Optional[str]:
    """Locate a locally installed Chromium-family browser executable."""
    env_override = os.environ.get("PDF_STUDIO_BROWSER", "").strip()
    if env_override and Path(env_override).is_file():
        return env_override

    candidates: List[str] = []

    if sys.platform == "win32":
        local_app = os.environ.get("LOCALAPPDATA", "")
        prog_files = os.environ.get("ProgramFiles", r"C:\Program Files")
        prog_files_x86 = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")

        if local_app:
            # Prefer Playwright's bundled Chromium if present
            for pat in (
                os.path.join(local_app, "ms-playwright", "chromium-*", "chrome-win64", "chrome.exe"),
                os.path.join(local_app, "ms-playwright", "chromium-*", "chrome-win", "chrome.exe"),
            ):
                candidates.extend(sorted(glob.glob(pat), reverse=True))
            candidates.append(os.path.join(local_app, "Google", "Chrome", "Application", "chrome.exe"))

        candidates.extend(
            [
                os.path.join(prog_files, "Google", "Chrome", "Application", "chrome.exe"),
                os.path.join(prog_files_x86, "Google", "Chrome", "Application", "chrome.exe"),
                os.path.join(prog_files_x86, "Microsoft", "Edge", "Application", "msedge.exe"),
                os.path.join(prog_files, "Microsoft", "Edge", "Application", "msedge.exe"),
                os.path.join(prog_files, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
            ]
        )
    elif sys.platform == "darwin":
        candidates.extend(
            [
                "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
                "/Applications/Chromium.app/Contents/MacOS/Chromium",
                "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
            ]
        )
    else:
        for name in ("chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "microsoft-edge"):
            found = shutil.which(name)
            if found:
                candidates.append(found)

    for c in candidates:
        if c and Path(c).is_file():
            return c
    return None


class _ThreadedTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


class HeadlessStudioBridge:
    """Manages an embedded loopback HTTP server + reusable headless Chromium CDP session."""

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._token = secrets.token_urlsafe(24)
        self._jobs: Dict[str, Dict[str, Any]] = {}
        self._results: Dict[str, bytes] = {}
        self._jobs_lock = threading.Lock()

        self._httpd: Optional[_ThreadedTCPServer] = None
        self._http_thread: Optional[threading.Thread] = None
        self._http_port: int = 0

        self._browser_proc: Optional[subprocess.Popen] = None
        self._user_data_dir: Optional[str] = None
        self._cdp_ws_url: Optional[str] = None
        self._cdp_ws: Any = None
        self._cdp_msg_id: int = 0

        atexit.register(self.close_sync)

    def _start_http_server(self) -> None:
        if self._httpd is not None:
            return

        bridge = self
        runner_bytes = RUNNER_HTML_PATH.read_bytes()

        class _Handler(http.server.SimpleHTTPRequestHandler):
            extensions_map = {
                **http.server.SimpleHTTPRequestHandler.extensions_map,
                ".js": "application/javascript; charset=utf-8",
                ".mjs": "application/javascript; charset=utf-8",
                ".css": "text/css; charset=utf-8",
                ".svg": "image/svg+xml",
                ".png": "image/png",
                ".json": "application/json; charset=utf-8",
                ".wasm": "application/wasm",
            }

            def __init__(self, *args, **kwargs):
                super().__init__(*args, directory=str(REPO_ROOT), **kwargs)

            def end_headers(self):
                self.send_header("Cache-Control", "no-store")
                super().end_headers()

            def log_message(self, format, *args):
                # Keep stdout/stderr clean for MCP stdio transport
                return

            def _check_token(self, parsed) -> bool:
                qs = parse_qs(parsed.query)
                tok = (qs.get("token") or [""])[0]
                return secrets.compare_digest(tok, bridge._token)

            def do_GET(self):
                parsed = urlparse(self.path)
                if parsed.path == "/__mcp_runner__.html":
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Content-Length", str(len(runner_bytes)))
                    self.end_headers()
                    self.wfile.write(runner_bytes)
                    return

                if parsed.path.startswith("/__mcp_api__/job/"):
                    if not self._check_token(parsed):
                        self.send_response(403)
                        self.end_headers()
                        return
                    job_id = parsed.path.split("/__mcp_api__/job/", 1)[1]
                    with bridge._jobs_lock:
                        payload = bridge._jobs.get(job_id)
                    if payload is None:
                        self.send_response(404)
                        self.end_headers()
                        return
                    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return

                super().do_GET()

            def do_POST(self):
                parsed = urlparse(self.path)
                if parsed.path.startswith("/__mcp_api__/result/"):
                    if not self._check_token(parsed):
                        self.send_response(403)
                        self.end_headers()
                        return
                    job_id = parsed.path.split("/__mcp_api__/result/", 1)[1]
                    length = int(self.headers.get("Content-Length", "0") or 0)
                    raw = self.rfile.read(length) if length > 0 else b""
                    with bridge._jobs_lock:
                        bridge._results[job_id] = raw
                    self.send_response(204)
                    self.end_headers()
                    return
                self.send_response(404)
                self.end_headers()

        self._httpd = _ThreadedTCPServer(("127.0.0.1", 0), _Handler)
        self._http_port = int(self._httpd.server_address[1])
        self._http_thread = threading.Thread(target=self._httpd.serve_forever, daemon=True)
        self._http_thread.start()

    async def _cdp_send(self, method: str, params: Optional[Dict[str, Any]] = None, timeout: float = 90.0) -> Dict[str, Any]:
        if self._cdp_ws is None:
            raise RuntimeError("CDP WebSocket is not connected.")
        self._cdp_msg_id += 1
        req_id = self._cdp_msg_id
        payload: Dict[str, Any] = {"id": req_id, "method": method}
        if params:
            payload["params"] = params
        await self._cdp_ws.send(json.dumps(payload))

        deadline = time.monotonic() + timeout
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError(f"CDP command '{method}' timed out after {timeout}s")
            raw = await asyncio.wait_for(self._cdp_ws.recv(), timeout=remaining)
            msg = json.loads(raw)
            if msg.get("id") == req_id:
                if "error" in msg:
                    raise RuntimeError(f"CDP error in {method}: {msg['error']}")
                return msg.get("result") or {}

    async def _ensure_browser_ready(self) -> None:
        self._start_http_server()

        if self._browser_proc is not None and self._browser_proc.poll() is None and self._cdp_ws is not None:
            try:
                res = await self._cdp_send(
                    "Runtime.evaluate",
                    {"expression": "Boolean(window.__PDF_STUDIO_MCP__ && window.__PDF_STUDIO_MCP__.ready)", "returnByValue": True},
                    timeout=5.0,
                )
                if res.get("result", {}).get("value") is True:
                    return
            except Exception:
                pass

        await self._restart_browser()

    async def _restart_browser(self) -> None:
        await self._close_browser_only()

        exe = find_chromium_executable()
        if not exe:
            raise RuntimeError(
                "No Chromium-based browser found (checked Playwright Chromium, Chrome, Edge, Brave). "
                "Install Chrome/Edge or set PDF_STUDIO_BROWSER to your browser executable path."
            )

        self._user_data_dir = tempfile.mkdtemp(prefix="pdf_layer_studio_mcp_")
        args = [
            exe,
            "--headless=new",
            "--remote-debugging-port=0",
            f"--user-data-dir={self._user_data_dir}",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            "--disable-background-networking",
            "--disable-sync",
            "--mute-audio",
            "--hide-scrollbars",
            "--window-size=1280,900",
            "about:blank",
        ]
        if sys.platform != "win32":
            args.extend(["--no-sandbox", "--disable-dev-shm-usage"])

        creation_flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        self._browser_proc = subprocess.Popen(
            args,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=creation_flags,
        )

        # Wait for DevToolsActivePort file written by Chromium in user_data_dir
        port_file = Path(self._user_data_dir) / "DevToolsActivePort"
        debug_port: Optional[int] = None
        deadline = time.monotonic() + 20.0
        while time.monotonic() < deadline:
            if self._browser_proc.poll() is not None:
                raise RuntimeError(f"Headless browser exited prematurely with code {self._browser_proc.returncode}")
            if port_file.is_file():
                lines = [ln.strip() for ln in port_file.read_text(encoding="utf-8", errors="ignore").splitlines() if ln.strip()]
                if lines and lines[0].isdigit():
                    debug_port = int(lines[0])
                    break
            await asyncio.sleep(0.1)

        if not debug_port:
            raise RuntimeError("Timed out waiting for headless Chromium DevTools port.")

        # Fetch page target WebSocket URL
        page_ws_url: Optional[str] = None
        async with httpx.AsyncClient(timeout=5.0) as client:
            for _ in range(30):
                try:
                    r = await client.get(f"http://127.0.0.1:{debug_port}/json/list")
                    if r.status_code == 200:
                        targets = r.json()
                        for t in targets:
                            if t.get("type") == "page" and t.get("webSocketDebuggerUrl"):
                                page_ws_url = t["webSocketDebuggerUrl"]
                                break
                        if page_ws_url:
                            break
                except Exception:
                    pass
                await asyncio.sleep(0.15)

        if not page_ws_url:
            raise RuntimeError("Could not obtain DevTools page WebSocket URL from headless browser.")

        self._cdp_ws_url = page_ws_url
        self._cdp_ws = await websockets.connect(page_ws_url, max_size=32 * 1024 * 1024)

        await self._cdp_send("Page.enable")
        await self._cdp_send("Runtime.enable")
        runner_url = f"http://127.0.0.1:{self._http_port}/__mcp_runner__.html"
        await self._cdp_send("Page.navigate", {"url": runner_url})

        # Wait until runner ES module & CDN libraries are loaded and ready
        wait_deadline = time.monotonic() + 30.0
        while time.monotonic() < wait_deadline:
            res = await self._cdp_send(
                "Runtime.evaluate",
                {
                    "expression": (
                        "Boolean(window.__PDF_STUDIO_MCP__ && window.__PDF_STUDIO_MCP__.ready "
                        "&& window.pdfjsLib && window.PDFLib)"
                    ),
                    "returnByValue": True,
                },
                timeout=10.0,
            )
            if res.get("result", {}).get("value") is True:
                return
            await asyncio.sleep(0.15)

        raise RuntimeError(
            "Headless render runner did not initialize in time (verify internet access for pdf.js/pdf-lib CDN)."
        )

    async def run_job(
        self,
        op: str,
        project_data: Dict[str, Any],
        params: Optional[Dict[str, Any]] = None,
        timeout: float = 120.0,
    ) -> Tuple[Dict[str, Any], Optional[bytes]]:
        async with self._lock:
            await self._ensure_browser_ready()
            job_id = secrets.token_hex(12)
            with self._jobs_lock:
                self._jobs[job_id] = {"op": op, "project": project_data, "params": params or {}}
                self._results.pop(job_id, None)

            try:
                expr = f"window.__PDF_STUDIO_MCP__.runJob({json.dumps(job_id)}, {json.dumps(self._token)})"
                res = await self._cdp_send(
                    "Runtime.evaluate",
                    {
                        "expression": expr,
                        "awaitPromise": True,
                        "returnByValue": True,
                    },
                    timeout=timeout,
                )
                if "exceptionDetails" in res:
                    exc_text = res["exceptionDetails"].get("exception", {}).get("description") or res["exceptionDetails"].get("text")
                    raise RuntimeError(f"Headless runner error: {exc_text}")

                meta = (res.get("result") or {}).get("value")
                if not isinstance(meta, dict) or not meta.get("ok"):
                    raise RuntimeError(f"Unexpected headless runner response: {meta}")

                with self._jobs_lock:
                    result_bytes = self._results.pop(job_id, None)
                return (meta, result_bytes)
            finally:
                with self._jobs_lock:
                    self._jobs.pop(job_id, None)
                    self._results.pop(job_id, None)

    async def _close_browser_only(self) -> None:
        if self._cdp_ws is not None:
            try:
                await self._cdp_ws.close()
            except Exception:
                pass
            self._cdp_ws = None
        if self._browser_proc is not None:
            try:
                self._browser_proc.terminate()
                self._browser_proc.wait(timeout=3)
            except Exception:
                try:
                    self._browser_proc.kill()
                except Exception:
                    pass
            self._browser_proc = None
        if self._user_data_dir:
            shutil.rmtree(self._user_data_dir, ignore_errors=True)
            self._user_data_dir = None

    async def close(self) -> None:
        async with self._lock:
            await self._close_browser_only()
        if self._httpd is not None:
            try:
                self._httpd.shutdown()
                self._httpd.server_close()
            except Exception:
                pass
            self._httpd = None

    def close_sync(self) -> None:
        if self._browser_proc is not None:
            try:
                self._browser_proc.terminate()
                self._browser_proc.wait(timeout=2)
            except Exception:
                try:
                    self._browser_proc.kill()
                except Exception:
                    pass
            self._browser_proc = None
        if self._user_data_dir:
            shutil.rmtree(self._user_data_dir, ignore_errors=True)
            self._user_data_dir = None
        if self._httpd is not None:
            try:
                self._httpd.shutdown()
                self._httpd.server_close()
            except Exception:
                pass
            self._httpd = None


_bridge_singleton: Optional[HeadlessStudioBridge] = None


def get_bridge() -> HeadlessStudioBridge:
    global _bridge_singleton
    if _bridge_singleton is None:
        _bridge_singleton = HeadlessStudioBridge()
    return _bridge_singleton
