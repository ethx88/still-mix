"""Export an exact, all-channel section from a verified preview. Synthetic WAVs only."""
from dataclasses import replace
import errno
import fcntl
from hashlib import sha256
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import secrets
import struct
import tempfile
from threading import Event, Thread
import unittest
from unittest.mock import patch
import wave

from engine import storage
from service import meter, project, range_export
from service.httpd import Handler, Session, ThreadingHTTPServer
from service.project import Conflict, Store, identity


def replace_same_bytes(path):
    other = path.with_suffix(".replacement")
    other.write_bytes(path.read_bytes())
    os.replace(other, path)


def flip_last_byte(path):
    with path.open("r+b") as f:
        f.seek(-1, 2)
        byte = f.read(1)
        f.seek(-1, 2)
        f.write(bytes([byte[0] ^ 1]))


class RangeHTTP(unittest.TestCase):
    n = 57_600  # One 4/4 bar at 200 BPM, 1.2 s

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        store = self.store = Store(root, initialize=True, new_empty=True)
        self.exports = root / "Exports"
        self.sources = [store.inputs / name for name in ("Left.wav", "Right.wav")]
        for side, path in enumerate(self.sources):
            cycle = b"".join(struct.pack("<hh", 0 if side else i + 3000, -i - 5000 if side else 0)
                             for i in range(240))
            with wave.open(str(path), "wb") as f:
                f.setparams((2, 2, 48_000, 0, "NONE", ""))
                f.writeframes(cycle * (self.n // 240))
        store.edit("import-batch", {"revision": 0, "names": [p.name for p in self.sources]})
        store.edit("mix", {"revision": 1, "trackId": "master", "changes": {"bpm": 200, "bars": 1}})
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(self.server.server_close)
        self.token = secrets.token_hex(32)
        self.session = self.server.session = Session(store, self.token, self.server.server_port)
        self.addCleanup(self.session.close)
        Thread(target=self.server.serve_forever, args=(.02,), daemon=True).start()
        self.addCleanup(self.server.shutdown)

    def api(self, op="state", body=None, *, status=200, auth=True):
        conn = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            headers = {"Content-Type": "application/json"}
            if auth:
                headers["X-Stillmix"] = self.token
            conn.request("GET" if body is None else "POST", "/api/" + op,
                         None if body is None else json.dumps(body), headers)
            reply = conn.getresponse()
            value = json.loads(reply.read())
            self.assertEqual(reply.status, status, value)
            return value
        finally:
            conn.close()

    def settle(self, kind, body=None, *, error=False):
        start = self.api(kind, body or {"revision": 2})
        self.assertEqual(start["job"]["state"], "running")
        self.assertEqual(start["job"]["kind"], kind)
        if kind == "export-range":
            self.assertIsNone(start["rangeExport"])
        self.session.worker.join(20)
        self.assertFalse(self.session.worker.is_alive())
        state = self.api()
        self.assertEqual(state["job"]["kind"], kind)
        self.assertEqual(state["job"]["state"], "error" if error else "done", state["job"])
        if error:
            self.assertIsNone(state["rangeExport"])
        return state

    def preview(self):
        s = self.settle("preview")
        self.assertRegex(s["rangePreviewId"], r"^[a-f0-9]{32}$")
        self.assertNotIn(s["rangePreviewId"], s["previewUrl"])
        self.assertIsNone(s["rangeExport"])
        return {"revision": s["revision"], "previewId": s["rangePreviewId"], "startFrame": 0, "endFrame": 1}

    def assert_section(self, path, start, end, original):
        self.assertEqual(path.parent, self.exports)
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(path.stat().st_nlink, 1)
        self.assertEqual(path.stat().st_size, 44 + 6 * (end - start))
        with wave.open(str(path), "rb") as f:
            self.assertEqual((f.getnchannels(), f.getframerate(), f.getsampwidth(), f.getnframes()),
                             (2, 48000, 3, end - start))
            self.assertEqual(f.readframes(end - start), original[44 + 6 * start:44 + 6 * end])
            self.assertEqual(f.readframes(1), b"")

    def test_auth_preview_generation_and_shape_no_new_mcp_or_fallback(self):
        from service.mcp import catalog
        self.assertEqual(set(catalog(True, True)), {"inspect_project", "set_mix", "render_mix"})
        initial = self.api()
        self.assertTrue(initial["rangeExportAvailable"])
        self.assertIsNone(initial["rangePreviewId"])
        self.assertIsNone(initial["rangeExport"])
        body = {"revision": 2, "previewId": "f" * 32, "startFrame": 0, "endFrame": self.n}
        self.api("export-range", body, auth=False, status=401)
        self.api("export-range", {**body, "extra": "0"*16384}, status=413)
        self.api("export-range", body, status=409)
        first = self.preview()
        good = self.preview()
        self.assertNotEqual(first["previewId"], good["previewId"])
        with patch("service.project.render") as render:
            self.api("export-range", first, status=409)
            self.api("export-range", {**good, "revision": 1}, status=409)
            for edit in ({"revision": True}, {"previewId": "F"*32}, {"previewId": None},
                         {"previewId": self.api()["previewUrl"]}, {"startFrame": -1}, {"startFrame": True},
                         {"endFrame": 1.}, {"endFrame": 0}, {"startFrame": 2}, {"endFrame": self.n+1},
                         {"endFrame": 2**53}, {"path": "/tmp/other.wav"}, {"trackId": "Left"}):
                with self.subTest(edit=list(edit)):
                    self.api("export-range", {**good, **edit}, status=400)
            self.api("export-range", {"revision": 2}, status=400)
            other = Session(self.store, secrets.token_hex(32), 1)
            try:
                with self.assertRaises(Conflict):
                    other.api("export-range", good)
                with self.assertRaises(ValueError):
                    self.store.bounce("export-range", self.store.read())
            finally:
                other.close()
            render.assert_not_called()
        self.assertFalse(self.exports.exists())

    def test_exact_pcm_shared_mix_and_unchanged_full_export_meter(self):
        request = self.preview()
        preview = self.session.preview
        original = preview.read_bytes()
        self.assertNotEqual(original[44:47], b"\0"*3)
        self.assertNotEqual(original[47:50], b"\0"*3)
        full = self.settle("export")
        output = Path(full["exportPath"])
        measured = {"integratedLufs": -18.7, "truePeakDbtp": -5.2}
        with patch.object(meter, "measure", return_value=measured):
            base = self.settle("measure", {"revision": 2, "exportId": full["exportId"]})
        self.assertEqual(base["measurement"], {**measured, "exportId": full["exportId"]})
        files = self.sources + [preview, output, self.store.path]
        source_bytes = [p.read_bytes() for p in files]
        paths = set()
        with patch("service.project.render") as render, patch.object(storage, "check_render_space") as spool:
            # 128 KiB lies inside frame 21845. Both ends must be byte exact.
            for start, end in ((0, 1), (self.n-1, self.n), (21845, 21846), (21844, 21848),
                               (1, self.n-1), (0, self.n), (0, 1)):
                result = self.settle("export-range", {**request, "startFrame": start, "endFrame": end})
                for key in ("revision", "project", "previewUrl", "report", "rangePreviewId",
                            "exportId", "exportPath", "measurement"):
                    self.assertEqual(result[key], base[key], key)
                info = result["rangeExport"]
                path = Path(info["path"])
                self.assertEqual(info, {"path": str(path), "previewId": request["previewId"],
                                        "startFrame": start, "endFrame": end})
                self.assert_section(path, start, end, original)
                self.assertFalse(path.samefile(preview) or path.samefile(output))
                self.assertNotIn(path, paths)
                paths.add(path)
            render.assert_not_called()
            spool.assert_not_called()
        self.assertEqual([p.read_bytes() for p in files], source_bytes)
        self.assertEqual(set(self.exports.iterdir()), paths | {output})
        next_full = self.settle("export")
        self.assertEqual(next_full["rangeExport"], info)
        replace_same_bytes(path)
        fresh = self.api()
        self.assertIsNone(fresh["rangeExport"])
        self.assertEqual(fresh["exportId"], next_full["exportId"])
        self.assertTrue(path.exists())

    def test_destination_budget_exact_no_replace_and_no_orphans(self):
        request = self.preview()
        full = self.settle("export")
        path = Path(full["exportPath"])
        saved = path.read_bytes()
        with patch.object(meter, "measure", return_value={"integratedLufs": -20.4, "truePeakDbtp": -16.1}):
            measured = self.settle("measure", {"revision": 2, "exportId": full["exportId"]})
        with patch.object(storage, "_volume", return_value=(1, storage.MARGIN_BYTES + 49)):
            failed = self.settle("export-range", request, error=True)
            self.assertIn("dung lượng", failed["job"]["message"])
            for key in ("exportPath", "exportId", "measurement", "report", "previewUrl", "rangePreviewId"):
                self.assertEqual(failed[key], measured[key])
        with patch.object(storage, "_volume", return_value=(1, storage.MARGIN_BYTES + 50)), \
                patch.object(range_export.secrets, "token_hex", return_value="1"*12):
            ok = self.settle("export-range", request)
            new = Path(ok["rangeExport"]["path"])
            chunk = new.read_bytes()
            failed = self.settle("export-range", request, error=True)
            self.assertEqual(failed["exportId"], full["exportId"])
            self.assertEqual(failed["rangePreviewId"], request["previewId"])
            self.assertEqual(new.read_bytes(), chunk)
        self.assertEqual(path.read_bytes(), saved)
        self.assertEqual(set(self.exports.iterdir()), {path, new})

    def test_bound_precommit_storage_errors_and_deliberate_retry_keep_prior_wav(self):
        request = self.preview()
        full = self.settle("export")
        previous = self.settle("export-range", request)
        old = Path(previous["rangeExport"]["path"])
        master = Path(full["exportPath"])
        original = self.session.preview.read_bytes()
        files = self.sources + [self.store.path, self.session.preview, master, old]
        saved = [p.read_bytes() for p in files]
        # One actual private partial write, then a bounded destination error.
        writes = []
        def disk_full(source, receipt, out, start, end, cancel):
            writes.append(out.write(b"partial"))
            out.flush()
            raise OSError(errno.ENOSPC, "private diagnostic", out.name)
        body = {**request, "startFrame": 21844, "endFrame": 21849}
        with patch.object(range_export, "_copy", disk_full), patch("service.project.render") as render:
            failed = self.settle("export-range", body, error=True)
            render.assert_not_called()
        self.assertEqual(writes, [7])
        self.assertEqual(failed["job"]["message"],
                         "Không đủ dung lượng để ghi WAV vào Exports/. Giải phóng chỗ trống rồi thử lại.")
        self.assertEqual(set(self.exports.iterdir()), {master, old})

        # A denied final commit is not a successful publication.
        def denied(temp, final, **kwargs):
            raise PermissionError(errno.EACCES, "private diagnostic", str(temp), None, str(final))
        with patch.object(range_export.os, "link", denied):
            denied_state = self.settle("export-range", body, error=True)
        self.assertEqual(denied_state["job"]["message"],
                         "Không ghi được vào Exports/. Kiểm tra quyền ghi của thư mục rồi thử lại.")
        self.assertEqual(set(self.exports.iterdir()), {master, old})

        # Neither a source path nor an unlocated error proves destination failure.
        for name in (str(self.sources[0]), None):
            with self.subTest(filename=name), patch.object(
                    range_export, "_verify_stage",
                    side_effect=OSError(errno.EACCES, "private diagnostic", name)):
                unknown = self.settle("export-range", body, error=True)
            self.assertEqual(unknown["job"]["message"],
                             "Không xuất được đoạn WAV. Hãy kiểm tra bản nghe thử và thư mục đích.")
            self.assertEqual(set(self.exports.iterdir()), {master, old})
        for state in (failed, denied_state, unknown):
            for key in ("revision", "project", "previewUrl", "rangePreviewId", "report",
                        "exportId", "exportPath", "measurement"):
                self.assertEqual(state[key], full[key], key)
            self.assertNotIn(str(self.store.root), state["job"]["message"])
        retry = self.settle("export-range", body)
        current = Path(retry["rangeExport"]["path"])
        self.assertNotIn(current, {master, old})
        self.assert_section(current, 21844, 21849, original)
        self.assertEqual([p.read_bytes() for p in files], saved)
        self.assertEqual(set(self.exports.iterdir()), {master, old, current})

    def test_post_link_cleanup_io_cannot_hide_uncertain_publication(self):
        request = self.preview()
        full = self.settle("export")
        previous = self.settle("export-range", request)
        old = Path(previous["rangeExport"]["path"])
        master = Path(full["exportPath"])
        original = self.session.preview.read_bytes()
        files = self.sources + [self.store.path, self.session.preview, master, old]
        saved = [p.read_bytes() for p in files]
        committed, attempts = {}, []
        link, unlink = os.link, Path.unlink

        def linked(temp, final, **kwargs):
            link(temp, final, **kwargs)  # The complete WAV really commits.
            committed.update(temp=Path(temp), final=Path(final))

        def denied_cleanup(path, *args, **kwargs):
            if path == committed.get("temp"):
                attempts.append(path)
                raise PermissionError(errno.EACCES, "private cleanup diagnostic", str(path))
            return unlink(path, *args, **kwargs)

        body = {**request, "startFrame": 21844, "endFrame": 21849}
        with patch.object(range_export.os, "link", linked), patch.object(Path, "unlink", denied_cleanup):
            failed = self.settle("export-range", body, error=True)
        temp, final = committed["temp"], committed["final"]
        self.assertEqual(attempts, [temp, temp])  # Both attempts denied; no false cleanup claim.
        self.assertEqual(failed["job"]["message"], range_export.CHECK_EXPORTS)
        self.assertEqual(self.api()["job"]["message"], range_export.CHECK_EXPORTS)
        self.assertNotIn(str(self.store.root), failed["job"]["message"])
        self.assertIsNone(failed["rangeExport"])
        for key in ("revision", "project", "previewUrl", "rangePreviewId", "report",
                    "exportId", "exportPath", "measurement"):
            self.assertEqual(failed[key], full[key], key)
        self.assertTrue(temp.samefile(final))
        self.assertEqual(final.stat().st_nlink, 2)
        self.assertEqual(set(self.exports.iterdir()), {old, master, final, temp.parent})
        with wave.open(str(final), "rb") as f:
            self.assertEqual(f.getnframes(), 5)
            self.assertEqual(f.readframes(5), original[44+6*21844:44+6*21849])
        # Test-only cleanup of our fixture hardlink after the injected error
        # is removed, never the committed WAV or any unrelated path.
        temp.unlink()
        temp.parent.rmdir()
        self.assert_section(final, 21844, 21849, original)
        self.assertEqual([p.read_bytes() for p in files], saved)
        retry = self.settle("export-range", {**request, "startFrame": 21849, "endFrame": 21853})
        new = Path(retry["rangeExport"]["path"])
        self.assertNotIn(new, {old, master, final})
        self.assert_section(new, 21849, 21853, original)
        self.assert_section(final, 21844, 21849, original)
        self.assertEqual(set(self.exports.iterdir()), {old, master, final, new})
        self.assertEqual([p.read_bytes() for p in files], saved)

    def test_cleanup_only_io_after_verified_link_is_still_uncertain(self):
        request = self.preview()
        original = self.session.preview.read_bytes()
        linked, detached = {}, []
        link, unlink, lstat = os.link, Path.unlink, Path.lstat

        def remember_link(temp, final, **kwargs):
            link(temp, final, **kwargs)
            linked.update(temp=Path(temp), final=Path(final))

        def remember_detach(path, *args, **kwargs):
            result = unlink(path, *args, **kwargs)
            if path == linked.get("temp"):
                detached.append(path)
            return result

        def denied_final_cleanup(path, *args, **kwargs):
            if detached and path == linked["temp"].parent:
                raise OSError(errno.EIO, "private cleanup-only diagnostic", str(path))
            return lstat(path, *args, **kwargs)

        with patch.object(range_export.os, "link", remember_link), \
                patch.object(Path, "unlink", remember_detach), \
                patch.object(Path, "lstat", denied_final_cleanup):
            failed = self.settle("export-range", request, error=True)
        temp, final = linked["temp"], linked["final"]
        self.assertEqual(detached, [temp])
        self.assertEqual(failed["job"]["message"], range_export.CHECK_EXPORTS)
        self.assertIsNone(failed["rangeExport"])
        self.assertFalse(temp.exists())
        self.assert_section(final, 0, 1, original)
        self.assertEqual(set(self.exports.iterdir()), {final, temp.parent})
        temp.parent.rmdir()

    def test_precommit_preview_proof_failure_is_not_masked_by_cleanup_io(self):
        request = self.preview()
        full = self.settle("export")
        old_range = Path(self.settle("export-range", request)["rangeExport"]["path"])
        master = Path(full["exportPath"])
        preview = self.session.preview
        original = preview.read_bytes()
        files = self.sources + [self.store.path, preview, master, old_range]
        saved = [p.read_bytes() for p in files]

        # Same file identities and bytes, but the test receipt no longer
        # proves them. The real _copy must reject its full digest before link.
        self.session.receipt = replace(self.session.receipt, digest=bytes(32))
        attempts, unlink = [], Path.unlink
        def denied_cleanup(path, *args, **kwargs):
            if path.name == "range.wav" and path.parent.parent == self.exports:
                attempts.append(path)
                raise PermissionError(errno.EACCES, "private cleanup diagnostic", str(path))
            return unlink(path, *args, **kwargs)

        with patch.object(Path, "unlink", denied_cleanup):
            failed = self.settle("export-range", {**request, "startFrame": 21844, "endFrame": 21849},
                                 error=True)
        self.assertEqual(len(attempts), 1)
        self.assertEqual(failed["job"]["message"],
                         "Bản nghe thử không còn hợp lệ. Hãy dựng lại trước khi xuất đoạn.")
        self.assertIsNone(failed["previewUrl"])
        self.assertIsNone(failed["rangePreviewId"])
        self.assertEqual(failed["exportId"], full["exportId"])
        self.assertEqual(failed["exportPath"], full["exportPath"])
        self.assertNotIn(str(self.store.root), failed["job"]["message"])
        self.assertEqual([p.read_bytes() for p in files], saved)
        # Cleanup denial may leave our private stage; no output was linked.
        temp, = attempts
        self.assertEqual(temp.stat().st_nlink, 1)
        self.assertEqual(set(self.exports.iterdir()), {master, old_range, temp.parent})
        with wave.open(str(temp), "rb") as f:
            self.assertEqual(f.getnframes(), 5)
            self.assertEqual(f.readframes(5), original[44+6*21844:44+6*21849])
        temp.unlink()  # Test-owned cleanup only after the fault is removed.
        temp.parent.rmdir()
        self.api("export-range", request, status=409)
        self.assertEqual(set(self.exports.iterdir()), {master, old_range})

    def test_wrong_header_and_undetected_flip_outside_selected_frame_revoke_only_preview(self):
        with patch("service.project.render", wraps=project.render) as dsp:
            for malformed in (False, True):
                request = self.preview()
                full = self.settle("export")
                prior = Path(full["exportPath"])
                saved = prior.read_bytes()
                receipt = self.session.receipt
                if malformed:
                    damaged = b"JUNK" + saved[4:]
                    receipt.path.write_bytes(damaged)
                    digest = sha256(damaged).digest()  # header must be checked even if SHA agrees
                else:
                    flip_last_byte(receipt.path)  # selected frame 0 unchanged
                    digest = receipt.digest
                # Fault injection: even if metadata appears current, do not trust it alone.
                self.session.receipt = replace(receipt, signature=identity(receipt.path.lstat()), digest=digest)
                existing = set(self.exports.iterdir())
                dsp.reset_mock()
                result = self.settle("export-range", request, error=True)
                dsp.assert_not_called()
                self.assertIsNone(result["previewUrl"])
                self.assertIsNone(result["rangePreviewId"])
                self.assertTrue(receipt.path.exists())
                self.assertEqual(result["exportId"], full["exportId"])
                self.assertEqual(prior.read_bytes(), saved)
                self.assertEqual(set(self.exports.iterdir()), existing)

    def test_same_revision_preview_swap_input_swap_and_edit_before_link(self):
        verify = range_export._verify_stage
        for what in ("stage", "preview", "input", "edit"):
            request = self.preview()
            preview = self.session.preview
            def change(out, *args):
                signature = verify(out, *args)
                if what == "edit":
                    self.store.edit("mix", {"revision": 2, "trackId": "master", "changes": {"masterDb": -4}})
                else:
                    target = {"stage": Path(out.name), "preview": preview, "input": self.sources[0]}[what]
                    replace_same_bytes(target)
                return signature
            with self.subTest(what=what), patch.object(range_export, "_verify_stage", change):
                self.settle("export-range", request, error=True)
                if what == "stage":
                    # The injected inode belongs to the test, not to the worker.
                    replacement, = self.exports.glob(".mix-*/range.wav")
                    self.assertFalse(list(self.exports.glob("*.wav")))
                    replacement.unlink()
                    replacement.parent.rmdir()
                self.assertEqual(list(self.exports.iterdir()), [])
                if what != "stage":
                    self.api("export-range", request, status=409)
                if what == "preview":
                    self.assertTrue(preview.exists())
                if what != "edit":
                    self.assertEqual(self.api()["revision"], 2)
        self.assertEqual(self.api()["revision"], 3)

    def test_changed_stage_bytes_and_replaced_final_are_never_adopted(self):
        request = self.preview()
        verify = range_export._verify_stage
        def altered(out, *args):
            out.flush()
            flip_last_byte(Path(out.name))
            return verify(out, *args)
        with patch.object(range_export, "_verify_stage", altered):
            self.settle("export-range", request, error=True)
            self.assertEqual(list(self.exports.iterdir()), [])
        link = os.link
        def replace_output(temp, final, **kwargs):
            link(temp, final, **kwargs)
            replace_same_bytes(final)
        with patch.object(range_export.os, "link", replace_output):
            failed = self.settle("export-range", request, error=True)
            self.assertIn("Exports/", failed["job"]["message"])
        self.assertEqual(len(list(self.exports.iterdir())), 1)  # replacement is not ours to delete
        self.assertEqual(self.api()["rangePreviewId"], request["previewId"])

    def test_swap_after_link_before_worker_result_preserves_only_valid_export(self):
        request = self.preview()
        before = self.settle("export")
        preview = self.session.preview
        payload = preview.read_bytes()
        publish = range_export.publish
        def swap(*args, **kwargs):
            result = publish(*args, **kwargs)
            replace_same_bytes(preview)
            return result
        with patch.object(range_export, "publish", swap):
            failed = self.settle("export-range", request, error=True)
        self.assertIn("Exports/", failed["job"]["message"])
        self.assertIsNone(failed["rangePreviewId"])
        self.assertIsNone(failed["previewUrl"])
        self.assertEqual(failed["exportId"], before["exportId"])
        self.assertTrue(preview.exists())
        self.api("export-range", request, status=409)
        # Commit won before the swap. Never remove the completed file.
        path, = self.exports.glob("Stillmix-range-*.wav")
        self.assert_section(path, 0, 1, payload)

    def test_replaced_stage_after_link_is_not_deleted(self):
        request = self.preview()
        link = os.link
        def swap_stage(temp, final, **kwargs):
            link(temp, final, **kwargs)
            temp.unlink()
            temp.write_bytes(b"independent")
        with patch.object(range_export.os, "link", swap_stage):
            failed = self.settle("export-range", request, error=True)
            self.assertIn("Exports/", failed["job"]["message"])
        foreign, = self.exports.glob(".mix-*/range.wav")
        self.assertEqual(foreign.read_bytes(), b"independent")
        path, = self.exports.glob("Stillmix-range-*.wav")
        self.assert_section(path, 0, 1, self.session.preview.read_bytes())

    def close_worker(self):
        closer = Thread(target=self.session.close, daemon=True)
        closer.start()
        closer.join(5)
        self.assertFalse(closer.is_alive(), "close blocked while waiting for range worker")
        self.assertFalse(self.session.worker.is_alive())

    def test_shared_worker_busy_close_during_copy_no_cleanup_of_old_output(self):
        request = self.preview()
        previous = self.settle("export-range", request)
        old = Path(previous["rangeExport"]["path"])
        saved = old.read_bytes()
        full = self.settle("export")
        other = self.exports / ".mix-foreign"
        other.mkdir()
        entered = Event()
        read = range_export._read
        def pause(source, count):
            block = read(source, count)
            if count > 44:
                entered.set()
                self.session.closing.wait(10)
            return block
        with patch.object(range_export, "_read", pause):
            self.api("export-range", request)
            self.assertTrue(entered.wait(5))
            self.api("export-range", request, status=409)
            self.api("export", {"revision": 2}, status=409)
            self.close_worker()
        self.assertEqual(old.read_bytes(), saved)
        self.assertEqual(set(self.exports.iterdir()), {other, old, Path(full["exportPath"])})
        self.assertEqual(self.session.job["state"], "error")
        self.assertIsNone(self.session.range_result)

    def test_close_cancels_final_edit_lock_wait(self):
        request = self.preview()
        copied, release, waiting = Event(), Event(), Event()
        verify, flock = range_export._verify_stage, fcntl.flock
        def notify(*args):
            result = verify(*args)
            copied.set()
            release.wait(10)
            return result
        def observe(fd, flags):
            try:
                return flock(fd, flags)
            except BlockingIOError:
                waiting.set()
                raise
        with patch.object(range_export, "_verify_stage", notify), patch.object(fcntl, "flock", observe):
            self.api("export-range", request)
            self.assertTrue(copied.wait(5))
            with self.store.locked():
                release.set()
                self.assertTrue(waiting.wait(5))
                self.close_worker()
        self.assertEqual(list(self.exports.iterdir()), [])

    def test_close_after_commit_keeps_complete_range(self):
        request = self.preview()
        original = self.session.preview.read_bytes()
        publish = range_export.publish
        committed = Event()
        def pause(*args, **kwargs):
            result = publish(*args, **kwargs)
            committed.set()
            self.session.closing.wait(10)
            return result
        with patch.object(range_export, "publish", pause):
            self.api("export-range", request)
            self.assertTrue(committed.wait(5))
            self.close_worker()
        path, = self.exports.iterdir()
        self.assert_section(path, 0, 1, original)


if __name__ == "__main__":
    unittest.main()
