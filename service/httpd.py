"""Private NSH/HTTP adapter. This module is not a public web service."""
from __future__ import annotations

import argparse
import errno
import hmac
import json
import os
import re
import secrets
import signal
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from engine.mixer import RenderCancelled
from engine.project import require_tracks
from . import clip_peaks, meter, range_export
from .preflight import ClipPreflight
from .project import Conflict, ImportWavRejected, RenderSlotBusy, Store, _directory, _regular, check_revision, fields


def _missing_stem_hint(exc, snap):
    """Only identify the linked WAV that both the snapshot and decoder found absent."""
    if not isinstance(exc, FileNotFoundError) or exc.errno != errno.ENOENT:
        return None
    name = exc.filename
    if not isinstance(name, str) or (name, None) not in snap.assets:
        return None
    for channel, track in enumerate(snap.project["tracks"], 1):
        if track["instrument"] == "wav" and track["file"] == "Inputs/" + name:
            return (f"Không tìm thấy WAV của kênh {channel}. "
                    "Khôi phục tệp trong Inputs/ hoặc gỡ kênh ở Nguồn WAV.")
    return None


def _export_storage_hint(exc, folder):
    """Name Exports/ only if the I/O error identifies this exact destination."""
    if not isinstance(exc, OSError):
        return None
    destinations = set()
    for value in (exc.filename, exc.filename2):
        if isinstance(value, str):
            path = Path(value)
            if ".." not in path.parts and (path == folder or folder in path.parents):
                destinations.add(path)
    if not destinations:
        return None
    if exc.errno in (errno.EACCES, errno.EPERM, errno.EROFS):
        return "Không ghi được vào Exports/. Kiểm tra quyền ghi của thư mục rồi thử lại."
    if exc.errno in (errno.ENOSPC, errno.EDQUOT):
        return "Không đủ dung lượng để ghi WAV vào Exports/. Giải phóng chỗ trống rồi thử lại."
    if folder in destinations and exc.errno in (errno.EEXIST, errno.ENOTDIR):
        return "Không tạo được thư mục Exports/. Kiểm tra có tệp cùng tên rồi thử lại."
    return None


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
        self.commit_gate = threading.Lock()
        self.closing = threading.Event()
        self.worker = None
        self.preflight = ClipPreflight()
        self.peaks_gate = threading.Lock()
        self.peaks = self.peaks_track = None
        self.receipt = self.media = self.snap = None
        self.previewed = False
        self.range_preview_id = self.range_result = None
        self.export_receipt = self.measurement = None
        self.measurement_available = meter.trusted_ffmpeg() is not None  # No process launch.
        self.job = {"state": "idle", "kind": None, "message": ""}
        self.refresh()

    @property
    def closed(self):
        return self.closing.is_set()

    @property
    def preview(self):
        return self.receipt.path if self.receipt else None

    def forget_preview(self):
        self.receipt = self.media = self.range_preview_id = self.range_result = None

    def discard_preview(self):
        if self.receipt and self.receipt.matches():
            try:
                self.preview.unlink()
            except OSError:
                pass
        self.forget_preview()

    def refresh(self, *, committed=None):
        try:
            snap = self.store.read(cancel=self.closing.is_set)
        except RenderCancelled:
            # Shutdown interrupted only the refresh, not an earlier successful
            # commit. Finish acknowledging it (including cleanup of a new preview).
            if committed is None:
                raise
            snap = committed
        if self.receipt and not self.receipt.matches():
            # User deleted or modified our file. Revoke access without touching it.
            self.forget_preview()
            if self.job["state"] == "done" and self.job["kind"] == "preview":
                self.job = {"state": "error", "kind": "preview",
                            "message": "Bản nghe thử đã thay đổi. Hãy dựng lại."}
                self.report = None
        if self.range_result and not self.range_result.matches():
            self.range_result = None
        if not self.range_result and self.job["state"] == "done" and self.job["kind"] == "export-range":
            self.job = {"state": "error", "kind": "export-range",
                        "message": "Đoạn WAV hoặc bản nghe thử đã thay đổi."}
        if self.export_receipt and not self.export_receipt.matches():
            # Never adopt or delete an external replacement. Revoke only this export.
            self.export_receipt = self.export = self.measurement = None
            if self.job["state"] == "done" and self.job["kind"] in ("measure", "export"):
                self.job = {"state": "error", "kind": self.job["kind"],
                            "message": "Bản xuất đã thay đổi. Hãy xuất lại trước khi đo."}
        if snap != self.snap:
            self.snap = snap
            self.previewed = False
            self.discard_preview()
            self.export = self.report = None
            self.export_receipt = self.measurement = None
            if self.job["state"] != "running":
                self.job = {"state": "idle", "kind": None, "message": ""}

    def revoke(self, receipt):
        with self.lock:
            if self.receipt is receipt:
                # Failed proof: never delete this file or revoke a newer receipt.
                self.forget_preview()
            if self.export_receipt is receipt:
                self.export_receipt = self.export = self.measurement = None
                if self.receipt is None:
                    self.report = None

    def run_job(self, kind, snap, preview, master=None):
        try:
            result, report, receipt = self.store._publish(kind, snap, session=True, preview=preview, master=master,
                                                         on_miss=self.revoke, cancel=self.closing.is_set,
                                                         commit_gate=self.commit_gate)
            with self.lock:
                if not self.closed:
                    self.refresh(committed=snap)
                if kind == "preview":
                    self.discard_preview()
                    self.receipt = receipt
                    if self.closed or self.snap != snap or not receipt.matches():
                        self.discard_preview()
                        raise Conflict("Project changed. Render again.")
                    self.media = f"/media/{result.name}?token={secrets.token_hex(32)}"
                    self.previewed = True
                    self.range_preview_id = secrets.token_hex(16)
                elif self.snap == snap and receipt.matches():
                    self.export = str(result)
                    self.export_receipt = receipt
                    self.measurement = None
                else:
                    raise Conflict("Project or export changed. Refresh the project.")
                self.report = report
                self.job = {"state": "done", "kind": kind, "message": ""}
        except Exception as exc:
            message = str(exc) if isinstance(exc, ValueError) else "Unable to render. Check WAV files and output folder."
            code = None
            if isinstance(exc, RenderCancelled):
                message = "Đã dừng dựng âm thanh khi đóng phiên."
            elif isinstance(exc, RenderSlotBusy):
                # This is the previous attempt, not information about the lock now.
                if kind == "preview":
                    message = ("Lần dựng trước chưa bắt đầu vì trùng lúc dự án xử lý tác vụ khác. "
                               "Khi tác vụ đó xong, nhấn Dựng thử hoặc Dựng lại.")
                elif kind == "export":
                    message = ("Lần xuất WAV trước chưa bắt đầu vì trùng lúc dự án xử lý tác vụ khác. "
                               "Khi tác vụ đó xong, nhấn Xuất WAV để thử lại.")
            else:
                missing = _missing_stem_hint(exc, snap)
                if missing:
                    message = missing
                    code = "missing-wav-source"
                elif kind == "export":
                    message = _export_storage_hint(exc, self.store.root / "Exports") or message
            with self.lock:
                self.job = {"state": "error", "kind": kind, "message": message}
                if code:
                    self.job["code"] = code

    def run_range(self, receipt, preview_id, start, end):
        # Never acquire self.lock inside the copy/publication locks.
        def cancelled():
            return self.closed or self.receipt is not receipt or self.range_preview_id != preview_id
        result = None
        try:
            result = range_export.publish(self.store, receipt, preview_id, start, end,
                                          cancel=cancelled, commit_gate=self.commit_gate)
            with self.lock:
                self.refresh()
                if cancelled() or self.snap != receipt.snap or not receipt.matches() or not result.matches():
                    raise Conflict("Đoạn WAV hoặc bản nghe thử đã thay đổi.")
                self.range_result = result
                self.job = {"state": "done", "kind": "export-range", "message": ""}
        except Exception as exc:
            if isinstance(exc, range_export.InvalidPreview):
                self.revoke(receipt)
            message = "Không xuất được đoạn WAV. Hãy kiểm tra bản nghe thử và thư mục đích."
            if isinstance(exc, ValueError):
                message = str(exc)
            elif isinstance(exc, RenderCancelled):
                message = "Đã dừng xuất đoạn do đóng phiên hoặc bản phối thay đổi."
            elif isinstance(exc, OSError):
                # The range publisher preserves uncertainty once its link
                # succeeded. Only a known, path-bound destination error
                # before that point can use the normal export storage advice.
                message = _export_storage_hint(exc, self.store.root / "Exports") or message
            if result is not None:
                message = range_export.CHECK_EXPORTS
            with self.lock:
                # Refresh while still running: an external edit, including a
                # same-revision file swap, must not hide the failed job on poll.
                if not self.closed:
                    try:
                        self.refresh()
                    except (OSError, ValueError, RenderCancelled):
                        pass
                self.job = {"state": "error", "kind": "export-range", "message": message}

    def run_measure(self, receipt):
        def cancelled():
            return self.closed or self.export_receipt is not receipt
        try:
            values = meter.measure(receipt, cancelled)
            with self.lock:
                self.refresh()
                if cancelled() or self.snap != receipt.snap or not receipt.matches():
                    raise Conflict("Dự án hoặc bản xuất đã thay đổi. Hãy xuất lại trước khi đo.")
                self.measurement = {"exportId": receipt.export_id, **values}
                self.job = {"state": "done", "kind": "measure", "message": ""}
        except Exception as exc:
            message = "Không đo được bản xuất. Hãy kiểm tra tệp WAV và FFmpeg rồi thử lại."
            if isinstance(exc, (meter.MeterError, Conflict)):
                message = str(exc)
            elif isinstance(exc, RenderCancelled):
                message = "Đã dừng đo do phiên đóng hoặc bản phối thay đổi."
            with self.lock:
                self.measurement = None
                self.job = {"state": "error", "kind": "measure", "message": message}

    def source_peaks(self, body):
        fields(body, "revision", "trackId")
        check_revision(body["revision"])
        track_id = body["trackId"]
        if not isinstance(track_id, str) or not 1 <= len(track_id) <= 64:
            raise ValueError("Mã kênh không hợp lệ.")
        if not self.peaks_gate.acquire(blocking=False):
            raise Conflict("Đang đọc dạng sóng nguồn.")
        try:
            with self.lock:
                self.refresh()
                snap, worker = self.snap, self.worker
                if self.closed or self.job["state"] == "running" or body["revision"] != snap.revision:
                    raise Conflict("Phiên đang bận hoặc dự án đã đổi.")
                item = clip_peaks.select(snap, track_id)
                if item is None:
                    raise ValueError("Không có clip WAV đang hoạt động cho kênh này.")
                # Leave the last completed row visible during this scan.
                # api() still verifies its own asset and span against the
                # current snapshot before giving it to a polling client.
                old = self.peaks

            def cancelled():
                return self.closed or self.worker is not worker or self.snap != snap

            try:
                result = old if old and old.matches(item) else clip_peaks.read(self.store.root, item, cancelled)
            except (Conflict, RenderCancelled):
                raise
            except (ValueError, OSError):
                raise ValueError("Không đọc được dạng sóng nguồn WAV.") from None
            with self.lock:
                self.refresh()
                if cancelled():
                    raise Conflict("Phiên đang bận hoặc dự án đã đổi.")
                # An unsupported span has nothing new to publish. Keep the
                # last completed row; api() still verifies it against the snapshot.
                if result is not None:
                    self.peaks, self.peaks_track = result, track_id
                return {"revision": snap.revision,
                        "sourcePeaks": result.wire(item) if result else None}
        finally:
            self.peaks_gate.release()

    def api(self, op=None, body=None):
        with self.lock:
            if self.closed:
                raise Conflict("Session closing")
            committed = None
            if op in ("mix", "import", "import-batch", "remove"):
                committed = self.store.edit(op, body, cancel=self.closing.is_set,
                                            allow_track_name=op == "mix")
            self.refresh(committed=committed)
            if op in ("preview", "export", "measure", "export-range"):
                if op == "export-range":
                    fields(body, "revision", "previewId", "startFrame", "endFrame")
                    if not isinstance(body["previewId"], str) or not re.fullmatch("[0-9a-f]{32}", body["previewId"]):
                        raise ValueError("Mã bản nghe thử không hợp lệ.")
                    range_export.validate_span(body["startFrame"], body["endFrame"])
                elif op == "measure":
                    fields(body, "revision", "exportId")
                    if not isinstance(body["exportId"], str) or not re.fullmatch("[0-9a-f]{32}", body["exportId"]):
                        raise ValueError("Mã bản xuất không hợp lệ.")
                else:
                    fields(body, "revision")
                check_revision(body["revision"])
                if body["revision"] != self.snap.revision:
                    raise Conflict("Project changed. Refresh before rendering.")
                if self.job["state"] == "running":
                    raise Conflict("A render is already running")
                if op == "export-range":
                    receipt = self.receipt
                    if not receipt or self.range_preview_id != body["previewId"] or receipt.snap != self.snap:
                        raise Conflict("Hãy chọn bản nghe thử hiện tại trước khi xuất đoạn.")
                    start, end = body["startFrame"], body["endFrame"]
                    range_export.validate_span(start, end, receipt.report.get("frames"))
                    self.range_result = None  # The previous output remains on disk.
                    self.worker = threading.Thread(target=self.run_range,
                                                   args=(receipt, self.range_preview_id, start, end),
                                                   name="stillmix-range", daemon=False)
                elif op == "measure":
                    receipt = self.export_receipt
                    if (not receipt or receipt.export_id != body["exportId"] or receipt.snap != self.snap):
                        raise Conflict("Hãy chọn bản xuất mới nhất của phiên hiện tại.")
                    self.measurement = None
                    self.worker = threading.Thread(target=self.run_measure, args=(receipt,),
                                                   name="stillmix-meter", daemon=False)
                else:
                    require_tracks(self.snap.project)
                    # "Dựng lại" always re-renders, including after a preview was revoked.
                    master = self.export_receipt if op == "preview" and not self.previewed else None
                    self.worker = threading.Thread(target=self.run_job, args=(op, self.snap, self.receipt, master),
                                                   name="stillmix-render", daemon=False)
                self.job = {"state": "running", "kind": op, "message": ""}
                self.worker.start()
            state = {**self.snap.wire(), "inputs": self.store.available(), "job": self.job,
                     "previewUrl": f"http://{self.host}{self.media}" if self.media else None,
                     "rangeExportAvailable": True, "rangePreviewId": self.range_preview_id,
                     "rangeExport": self.range_result.wire() if self.range_result else None,
                     "exportPath": self.export, "report": self.report,
                     "measurementAvailable": self.measurement_available, "sourcePeaksAvailable": True,
                     "exportId": self.export_receipt.export_id if self.export_receipt else None,
                     "measurement": self.measurement}
            if self.peaks is not None and self.peaks_track is not None:
                item = clip_peaks.select(self.snap, self.peaks_track)
                if self.peaks.matches(item):
                    state["sourcePeaks"] = self.peaks.wire(item)
                elif item is None or item.asset != self.peaks.source.asset:
                    self.peaks = self.peaks_track = None
            warnings = self.preflight.warnings(self.store, self.snap, self.closing.is_set)
            if warnings is not None:
                state["preflightTails"], state["preflightEmptyTrims"] = warnings
            return state

    def open_media(self, path):
        with self.lock:
            if self.closed or not self.media or not hmac.compare_digest(path.encode(), self.media.encode()):
                return None
            self.refresh()
            if not self.media:
                return None
            _directory(self.preview.parent)
            f = _regular(self.preview, "rb")
            if self.receipt.matches(f):
                return f
            f.close()
            return None

    def close(self):
        # Signal first. This gate is held by the worker only for the final link.
        # Never join while holding a lock required by worker cleanup.
        with self.commit_gate:
            self.closing.set()
        with self.lock:
            self.discard_preview()
            self.measurement = None
            worker = self.worker
        if worker and worker is not threading.current_thread():
            worker.join()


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
                "/api/mix", "/api/preview", "/api/export", "/api/measure", "/api/export-range",
                "/api/import", "/api/import-batch", "/api/remove", "/api/clip-peaks"):
            if (self.headers.get_content_type() != "application/json"
                    or self.headers.get("Transfer-Encoding") is not None
                    or len(self.headers.get_all("Content-Length", [])) != 1):
                return self.reply(400, {"error": "Expected a JSON request with Content-Length"})
            count = int(self.headers["Content-Length"])
            if not 0 < count <= 16 * 1024:
                return self.reply(413, {"error": "Invalid request size"})
            body = json.loads(self.rfile.read(count).decode("utf-8"))
            if self.path == "/api/clip-peaks":
                return self.reply(200, s.source_peaks(body))
            return self.reply(200, s.api(self.path[5:], body))
        self.reply(404, {"error": "Unknown endpoint"})

    def do_GET(self):
        try:
            self.handle_route()
        except (Conflict, RenderCancelled) as exc:
            self.reply(409, {"error": str(exc)})
        except (RecursionError, UnicodeError, json.JSONDecodeError):
            self.reply(400, {"error": "Invalid JSON"})
        except ImportWavRejected as exc:
            result = {"error": str(exc)}
            if self.command == "POST" and self.path == "/api/import-batch":
                result.update(code="invalid-import-wav", filename=exc.filename)
            self.reply(400, result)
        except ValueError as exc:
            self.reply(400, {"error": str(exc)})
        except (ConnectionError, TimeoutError):
            pass
        except OSError:
            self.reply(500, {"error": "Check the local project folder and WAV inputs"})

    do_POST = do_HEAD = do_GET


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--project-dir", required=True)
    parser.add_argument("--new-empty", action="store_true",
                        help="Create an empty project; refuse an existing project.json")
    parser.add_argument("--port", default=0, type=int)
    args = parser.parse_args()
    token = os.environ.pop("STILLMIX_TOKEN", "")
    if not re.fullmatch("[0-9a-f]{64}", token):
        parser.error("Provide a fresh 32-byte lowercase hex STILLMIX_TOKEN in the environment")
    os.umask(0o077)
    try:
        store = Store(args.project_dir, initialize=True, new_empty=args.new_empty)
    except Conflict as exc:
        parser.error(str(exc))
    except (ValueError, OSError):
        parser.error("Không thể mở dự án. Kiểm tra thư mục, quyền truy cập và tệp project.json.")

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
