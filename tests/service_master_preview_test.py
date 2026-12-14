"""Master -> first preview is session-local; rebuilding remains an explicit render."""
from copy import deepcopy
from dataclasses import replace
import errno
from hashlib import sha256
import os
from pathlib import Path
import secrets
import struct
from tempfile import TemporaryDirectory
from threading import Event, Thread
import unittest
from unittest.mock import patch
import wave

from engine import render, storage
from service import project
from service.httpd import Session
from service.project import Conflict, Store, _Export, identity


def replace_file(path, *, index=None):
    data = bytearray(path.read_bytes())
    if index is not None:
        data[index] ^= 0x20
    info = path.stat()
    other = path.with_suffix(".next")
    other.write_bytes(data)
    os.utime(other, ns=(info.st_atime_ns, info.st_mtime_ns))
    os.replace(other, path)


class MasterPreview(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.store = self.project_at(self.root / "one", 2530)
        self.source = self.store.inputs / "Keys.wav"
        self.folder = self.store.root / "Previews"
        self.session = self.new_session(self.store)
        self.first = self.job("export")
        self.master = Path(self.first["exportPath"])
        self.raw = self.master.read_bytes()
        self.report = deepcopy(self.first["report"])
        self.assertIsNone(self.first["previewUrl"])

    def project_at(self, directory, value):
        store = Store(directory, initialize=True, new_empty=True)
        with wave.open(str(store.inputs / "Keys.wav"), "wb") as f:
            f.setparams((2, 2, 48000, 0, "NONE", ""))
            f.writeframes(struct.pack("<hh", value, -3211) * 4800)
        store.edit("import", {"revision": 0, "name": "Keys.wav"})
        store.edit("mix", {"revision": 1, "trackId": "master", "changes": {"bars": 1, "bpm": 200}})
        return store

    def new_session(self, store):
        s = Session(store, secrets.token_hex(32), 12345)
        self.addCleanup(s.close)
        return s

    def job(self, kind="preview", *, revision=2, session=None, error=False):
        s = session or self.session
        s.api(kind, {"revision": revision})
        s.worker.join(15)
        self.assertFalse(s.worker.is_alive())
        self.assertEqual(s.job["state"], "error" if error else "done", s.job)
        return s.api()

    def fallback(self, *, revision=2):
        with patch.object(project, "render", wraps=render) as dsp:
            state = self.job(revision=revision)
            dsp.assert_called_once()
        self.assertIsNone(state["exportPath"])
        self.assertFalse(list(self.folder.glob(".mix-*")))
        return self.session.preview.read_bytes()

    def test_first_preview_uses_own_inode_original_report_and_keeps_meter(self):
        self.session.report["peakDb"] = -199  # Never borrow the latest UI report.
        self.session.measurement = {"integratedLufs": -20, "exportId": self.first["exportId"]}
        with patch.object(project, "render", side_effect=AssertionError("unexpected DSP")) as dsp:
            ready = self.job()
            dsp.assert_not_called()
        self.assertEqual(ready["report"], self.report)
        self.assertEqual(ready["exportId"], self.first["exportId"])
        self.assertEqual(ready["measurement"]["integratedLufs"], -20)
        preview = self.session.preview
        self.assertEqual(preview.read_bytes(), self.raw)
        self.assertFalse(preview.samefile(self.master))
        self.assertEqual((preview.stat().st_mode & 0o777, preview.stat().st_nlink), (0o600, 1))
        self.assertIsNot(self.session.receipt.report, self.session.export_receipt.report)
        self.assertNotEqual(ready["rangePreviewId"], ready["exportId"])
        self.session.close()
        self.assertFalse(preview.exists())
        self.assertEqual(self.master.read_bytes(), self.raw)

    def test_rebuild_always_renders_including_after_revoked_preview(self):
        first = self.job()
        with patch.object(project, "render", wraps=render) as dsp:
            second = self.job()
            self.assertNotEqual(second["rangePreviewId"], first["rangePreviewId"])
            self.session.preview.unlink()
            self.assertIsNone(self.session.api()["previewUrl"])
            third = self.job()
            self.assertNotEqual(second["rangePreviewId"], third["rangePreviewId"])
            self.assertEqual(dsp.call_count, 2)

    def test_missing_master(self):
        self.master.unlink()
        self.assertEqual(self.fallback(), self.raw)
        self.assertFalse(self.master.exists())

    def test_replaced_master_same_name_size_and_mtime(self):
        replace_file(self.master, index=-1)
        replacement = self.master.read_bytes()
        self.assertEqual(self.fallback(), self.raw)
        self.assertEqual(self.master.read_bytes(), replacement)

    def test_master_link_not_adopted_or_deleted(self):
        outside = self.root / "other.wav"
        outside.write_bytes(b"unrelated")
        self.master.unlink()
        self.master.symlink_to(outside)
        self.assertEqual(self.fallback(), self.raw)
        self.assertTrue(self.master.is_symlink())
        self.assertEqual(outside.read_bytes(), b"unrelated")

    def test_noncanonical_even_with_matching_signature_and_digest(self):
        replace_file(self.master, index=26)
        self.session.export_receipt = replace(self.session.export_receipt,
            signature=identity(self.master.lstat()), digest=sha256(self.master.read_bytes()).digest())
        self.assertEqual(self.fallback(), self.raw)
        self.assertNotEqual(self.master.read_bytes(), self.raw)

    def test_missing_receipt_report_is_not_derived_from_latest_report(self):
        self.session.export_receipt = replace(self.session.export_receipt, report=None)
        self.assertEqual(self.fallback(), self.raw)

    def test_invalid_render_result_cannot_supply_a_stale_report(self):
        for bad in (["not a report"], {}, dict(self.report, frames=1.2), dict(self.report, tracks=[None])):
            session = self.new_session(self.store)

            def invalid_result(*args, **kwargs):
                render(*args, **kwargs)
                return bad

            with patch.object(project, "render", invalid_result):
                self.job("export", session=session)
            self.assertEqual(session.export_receipt.report, bad)
            with patch.object(project, "render", wraps=render) as dsp:
                ready = self.job(session=session)
                dsp.assert_called_once()
            self.assertEqual(ready["report"], self.report)
            self.assertIsNone(ready["exportId"])
            self.assertEqual(session.preview.read_bytes(), self.raw)

    def test_changed_stem_without_revision(self):
        replace_file(self.source, index=44+301)
        self.assertNotEqual(self.fallback(), self.raw)
        self.assertEqual(self.master.read_bytes(), self.raw)

    def test_stale_revision_cannot_supply_audio(self):
        self.store.edit("mix", {"trackId": "master", "revision": 2, "changes": {"masterDb": -30}})
        with self.assertRaises(Conflict):
            self.session.api("preview", {"revision": 2})
        self.assertNotEqual(self.fallback(revision=3), self.raw)

    def test_short_by_one_byte_then_exact_budget(self):
        need = storage.MARGIN_BYTES + len(self.raw)
        with patch.object(project, "render") as dsp:
            with patch.object(storage, "_volume", return_value=(1, need - 1)):
                self.assertIn("dung lượng", self.job(error=True)["job"]["message"])
            self.assertFalse(list(self.folder.iterdir()))
            self.assertIsNotNone(self.session.export_receipt)
            with patch.object(storage, "_volume", return_value=(1, need)):
                self.assertEqual(self.job()["report"], self.report)
            dsp.assert_not_called()
        self.assertEqual(self.master.read_bytes(), self.raw)

    def test_bad_digest_releases_stage_before_rechecking_spool_budget(self):
        self.session.export_receipt = replace(self.session.export_receipt, digest=b"x" * 32)
        leftovers = []

        def volume(_):
            leftovers.append(sum(p.stat().st_size for p in self.folder.glob(".mix-*/copy.wav")))
            return 1, storage.MARGIN_BYTES + len(self.raw)

        with patch.object(storage, "_volume", volume):
            state = self.job(error=True)
        self.assertIn("dung lượng", state["job"]["message"])
        self.assertIsNone(state["exportPath"])
        self.assertFalse(list(self.folder.iterdir()))
        self.assertEqual(leftovers, [0, 0, 0])
        self.assertEqual(self.master.read_bytes(), self.raw)

    def test_io_error_on_sync_does_not_retry_or_overwrite(self):
        with patch.object(project.os, "fsync", side_effect=OSError(errno.ENOSPC, "injected")), \
                patch.object(project, "render") as dsp:
            self.job(error=True)
            dsp.assert_not_called()
        self.assertFalse(list(self.folder.iterdir()))
        self.assertEqual(self.master.read_bytes(), self.raw)

    def test_collision_cannot_replace_existing_preview_path(self):
        self.folder.mkdir()
        existing = self.folder / "Stillmix-preview-r2-existing.wav"
        existing.write_bytes(b"separate preview")
        with patch.object(project.secrets, "token_hex", return_value="existing"), \
                patch.object(project, "render") as dsp:
            self.job(error=True)
            dsp.assert_not_called()
        self.assertIsNone(self.session.preview)
        self.assertEqual(list(self.folder.iterdir()), [existing])
        self.assertEqual(existing.read_bytes(), b"separate preview")
        self.assertEqual(self.master.read_bytes(), self.raw)

    def test_reject_replacement_between_copy_and_publication(self):
        copy = _Export.copy_to
        for target in ("inode", "content", "master", "stem", "revision"):
            if self.session.export_receipt is None:
                self.master = Path(self.job("export")["exportPath"])
            events = []

            def swap(receipt, dest, **kwargs):
                signature = copy(receipt, dest, **kwargs)
                if not signature:
                    raise AssertionError("test requires a valid initial copy")
                if target == "revision":
                    self.store.edit("mix", {"trackId": "master", "revision": 2, "changes": {"masterDb": -7}})
                elif target == "content":
                    # Read-back SHA must reject even a matching stage signature.
                    replace_file(dest, index=-1)
                    signature = identity(dest.lstat())
                elif target == "inode":
                    replace_file(dest)  # Exactly the same bytes on a different inode.
                else:
                    replace_file(receipt.path if target == "master" else self.source, index=-1)
                events.append(target)
                return signature

            with self.subTest(target=target), patch.object(_Export, "copy_to", swap), \
                    patch.object(project, "render") as dsp:
                self.job(error=True)
                self.assertEqual(events, [target])
                dsp.assert_not_called()
                self.assertFalse(list(self.folder.iterdir()))
                self.assertIsNone(self.session.preview)
                self.assertTrue(self.master.exists())

    def test_cancel_after_a_source_block_stops_without_fallback(self):
        entered, release = Event(), Event()
        sizes = []
        digest = sha256()

        class DelayedHash:
            def update(_, block):
                sizes.append(len(block))
                entered.set()
                if not release.wait(10):
                    raise TimeoutError
                digest.update(block)

            def digest(_):
                return digest.digest()

        with patch.object(project, "sha256", return_value=DelayedHash()), \
                patch.object(project, "render") as dsp:
            self.session.api("preview", {"revision": 2})
            self.assertTrue(entered.wait(5))
            closing = Thread(target=self.session.close)
            closing.start()
            try:
                self.assertTrue(self.session.closing.wait(5))
            finally:
                release.set()
            closing.join(5)
            self.assertFalse(closing.is_alive())
            dsp.assert_not_called()
        self.assertEqual(sizes, [project.COPY_BLOCK])
        self.assertEqual(self.master.read_bytes(), self.raw)
        self.assertFalse(list(self.folder.iterdir()))

    def test_no_passing_a_path_or_borrowing_from_another_session_project_or_mcp(self):
        with self.assertRaises(ValueError):
            self.session.api("preview", {"revision": 2, "path": str(self.master)})
        other = self.new_session(self.project_at(self.root / "two", -5680))
        with patch.object(project, "render", wraps=render) as dsp:
            self.job(session=self.new_session(self.store))
            self.job(session=other)
            self.store.bounce("preview", self.store.read())  # Standalone / MCP entry point.
            self.assertEqual(dsp.call_count, 3)
        self.assertNotEqual(other.preview.read_bytes(), self.raw)


if __name__ == "__main__":
    unittest.main()
