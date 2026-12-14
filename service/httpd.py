"""Private NSH/HTTP adapter. This module is not a public web service."""
from __future__ import annotations

import argparse
import hmac
import json
import os
import re
import secrets
import signal
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .project import Conflict, Store, _directory, _regular, check_revision, fields


def identity(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def byte_range(value, size):
    """Single inclusive HTTP byte range, or ValueError for an unsatisfiable request."""
    match = re.fullmatch(r"bytes=([0-9]*)-([0-9]*)", value)
    if not match or size <= 0:
        raise ValueError("Unsupported range")
    first, last = match.groups()
    if not first:
        first, last = max(0, size - int(last)), size - 1
    else:
        first, last = int(first), min(int(last), size - 1) if last else size - 1
    if first > last:
        raise ValueError("Unsatisfiable range")
    return first, last


class Session:
    """One active render per workspace. A media capability never authorizes edits."""

    def __init__(self, store, token, port):
        self.store, self.token = store, token
        self.host = f"127.0.0.1:{port}"
        self.lock = threading.RLock()
        self.worker = None
        self.closed = False
        self.preview = self.media = self.snap = None
        self.job = {"state": "idle", "kind": None, "message": ""}
        self.refresh()

    def owns_preview(self):
        if not self.preview:
            return False
        try:
            _directory(self.preview.parent)
            return identity(self.preview.lstat()) == self.preview_identity
        except (OSError, ValueError):
            return False

    def discard_preview(self):
        if self.owns_preview():
            try:
                self.preview.unlink()
            except OSError:
                pass
        self.preview = self.media = None

    def refresh(self):
        snap = self.store.read()
        if self.preview and not self.owns_preview():
            # User deleted or modified our file. Revoke access without touching it.
            self.preview = self.media = None
            if self.job["state"] == "done" and self.job["kind"] == "preview":
                self.job = {"state": "error", "kind": "preview",
                            "message": "Bản nghe thử đã thay đổi. Hãy dựng lại."}
                self.report = None
        if snap != self.snap:
            self.snap = snap
            self.discard_preview()
            self.export = self.report = None
            if self.job["state"] != "running":
                self.job = {"state": "idle", "kind": None, "message": ""}

    def run_job(self, kind, snap):
        try:
            result, report = self.store.bounce(kind, snap)
            with self.lock:
                self.refresh()
                if kind == "preview":
                    self.discard_preview()
                    self.preview_identity = identity(result.lstat())
                    self.preview = result
                    if self.closed or self.snap != snap:
                        self.discard_preview()
                        raise Conflict("Project changed. Render again.")
                    self.media = f"/media/{result.name}?token={secrets.token_hex(32)}"
                elif self.snap == snap:
                    self.export = str(result)
                else:
                    raise Conflict("An earlier revision was exported. Refresh the project.")
                self.report = report
                self.job = {"state": "done", "kind": kind, "message": ""}
        except Exception as exc:
            message = str(exc) if isinstance(exc, ValueError) else "Unable to render. Check WAV files and output folder."
            with self.lock:
                self.job = {"state": "error", "kind": kind, "message": message}

    def api(self, op=None, body=None):
        with self.lock:
            if self.closed:
                raise Conflict("Session closing")
            if op in ("mix", "import", "remove"):
                self.store.edit(op, body)
            self.refresh()
            if op in ("preview", "export"):
                fields(body, "revision")
                check_revision(body["revision"])
                if body["revision"] != self.snap.revision:
                    raise Conflict("Project changed. Refresh before rendering.")
                if self.job["state"] == "running":
                    raise Conflict("A render is already running")
                self.job = {"state": "running", "kind": op, "message": ""}
                self.worker = threading.Thread(target=self.run_job, args=(op, self.snap),
                                               name="stillmix-render", daemon=False)
                self.worker.start()
            return {**self.snap.wire(), "inputs": self.store.available(), "job": self.job,
                    "previewUrl": f"http://{self.host}{self.media}" if self.media else None,
                    "exportPath": self.export, "report": self.report}

    def open_media(self, path):
        with self.lock:
            if not self.media or not hmac.compare_digest(path.encode(), self.media.encode()):
                return None
            self.refresh()
            if not self.media:
                return None
            _directory(self.preview.parent)
            f = _regular(self.preview, "rb")
            if identity(os.fstat(f.fileno())) == self.preview_identity:
                return f
            f.close()
            return None

    def close(self):
        with self.lock:
            self.closed = True
            self.discard_preview()
        if self.worker:
            self.worker.join()


class Handler(BaseHTTPRequestHandler):
    timeout = 10
    server_version = "Stillmix"
    sys_version = ""

    def log_message(self, *args):
        pass  # Media URLs contain short-lived credentials.

    def reply(self, status, obj):
        data = json.dumps(obj, allow_nan=False, ensure_ascii=True).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def serve_media(self, f):
        size = os.fstat(f.fileno()).st_size
        first, last = 0, size - 1
        if "Range" in self.headers:
            try:
                first, last = byte_range(self.headers["Range"], size)
            except ValueError:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {first}-{last}/{size}")
        else:
            self.send_response(200)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        remaining = last - first + 1
        self.send_header("Content-Length", str(remaining))
        self.end_headers()
        if self.command == "HEAD":
            return
        f.seek(first)
        while remaining:
            data = f.read(min(65536, remaining))
            if not data:
                break
            self.wfile.write(data)
            remaining -= len(data)

    def handle_route(self):
        s = self.server.session
        if (self.headers.get_all("Host") != [s.host]
                or self.headers.get_all("Origin", []) not in ([], ["http://" + s.host])):
            return self.reply(403, {"error": "Local session only"})
        if self.command in ("HEAD", "GET") and self.path.startswith("/media/"):
            f = s.open_media(self.path)
            if not f:
                return self.reply(404, {"error": "Preview unavailable"})
            with f:
                return self.serve_media(f)
        if not hmac.compare_digest(self.headers.get("X-Stillmix", "").encode(), s.token.encode()):
            return self.reply(401, {"error": "Invalid session"})
        if self.command == "GET" and self.path == "/api/state":
            return self.reply(200, s.api())
        if self.command == "POST" and self.path in (
                "/api/mix", "/api/preview", "/api/export", "/api/import", "/api/remove"):
            if (self.headers.get_content_type() != "application/json"
                    or self.headers.get("Transfer-Encoding") is not None
                    or len(self.headers.get_all("Content-Length", [])) != 1):
                return self.reply(400, {"error": "Expected a JSON request with Content-Length"})
            count = int(self.headers["Content-Length"])
            if not 0 < count <= 16 * 1024:
                return self.reply(413, {"error": "Invalid request size"})
            body = json.loads(self.rfile.read(count).decode("utf-8"))
            return self.reply(200, s.api(self.path[5:], body))
        self.reply(404, {"error": "Unknown endpoint"})

    def do_GET(self):
        try:
            self.handle_route()
        except Conflict as exc:
            self.reply(409, {"error": str(exc)})
        except (RecursionError, UnicodeError, json.JSONDecodeError):
            self.reply(400, {"error": "Invalid JSON"})
        except ValueError as exc:
            self.reply(400, {"error": str(exc)})
        except (ConnectionError, TimeoutError):
            pass
        except OSError:
            self.reply(500, {"error": "Check the local project folder and WAV inputs"})

    do_POST = do_HEAD = do_GET


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-dir", required=True)
    parser.add_argument("--port", default=0, type=int)
    args = parser.parse_args()
    token = os.environ.pop("STILLMIX_TOKEN", "")
    if not re.fullmatch("[0-9a-f]{64}", token):
        parser.error("Provide a fresh 32-byte lowercase hex STILLMIX_TOKEN in the environment")
    os.umask(0o077)
    store = Store(args.project_dir, initialize=True)

    def interrupt(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupt)
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.session = Session(store, token, server.server_port)
        print(json.dumps({"port": server.server_port}), flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.session.close()


if __name__ == "__main__":
    main()
