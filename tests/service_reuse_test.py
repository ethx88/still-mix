"""Authenticated-session export path. No real recordings, devices or network services."""
from copy import deepcopy
from dataclasses import replace
import errno
import os
from pathlib import Path
import secrets
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import wave

from engine import render, storage
from service.httpd import Session, _export_storage_hint
from service.project import Conflict, Store, _Preview


class ExportStorageHint(unittest.TestCase):
    def test_only_known_errors_in_the_bound_destination_get_local_advice(self):
        target = Path("/project/Exports")
        for code, filename, message in (
            (errno.EACCES, target / ".mix-probe", "Kiểm tra quyền ghi"),
            (errno.EROFS, target / ".mix-probe", "Kiểm tra quyền ghi"),
            (errno.ENOSPC, target / ".mix-probe" / "copy.wav", "Giải phóng chỗ trống"),
            (errno.EEXIST, target, "tệp cùng tên"),
        ):
            with self.subTest(code=code, filename=filename):
                result = _export_storage_hint(OSError(code, "raw diagnostic", str(filename)), target)
                self.assertIn(message, result)
                self.assertNotIn(str(filename), result)
        for code, filename in (
            (errno.EACCES, "/project/Inputs/source.wav"),
            (errno.EACCES, "/project/Exports-other/.mix-probe"),
            (errno.EACCES, "/project/Exports/../Inputs/source.wav"),
            (errno.EACCES, None),
            (errno.EIO, str(target)),
            (errno.EEXIST, str(target / "old.wav")),
        ):
            self.assertIsNone(_export_storage_hint(OSError(code, "raw diagnostic", filename), target))


class PreviewReuse(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve() / "workspace"
        self.store = Store(self.root, initialize=True, new_empty=True)
        self.source = self.store.inputs / "A.wav"
        with wave.open(str(self.source), "wb") as f:
            f.setparams((1, 2, 48000, 0, "NONE", ""))
            f.writeframes(b"\x80\x0f" * 24000)
        self.store.edit("import", {"revision": 0, "name": self.source.name})
        self.store.edit("mix", {"revision": 1, "trackId": "master", "changes": {"bars": 1, "bpm": 200}})
        self.session = self.new_session()
        self.first = self.job("preview")
        self.preview = self.session.preview
        self.audio = self.preview.read_bytes()
        self.exports = self.root / "Exports"

    def new_session(self):
        session = Session(self.store, secrets.token_hex(32), 12345)
        self.addCleanup(session.close)
        return session

    def job(self, kind, session=None, *, revision=2, error=False):
        session = session or self.session
        session.api(kind, {"revision": revision})
        session.worker.join(timeout=15)
        self.assertEqual(session.job["state"], "error" if error else "done", session.job)
        return session.api()

    def test_reuse_without_render_independent_inode_and_original_report(self):
        expected = deepcopy(self.first["report"])
        self.session.report["tracks"][0]["peakDb"] = -200  # A different last report cannot supply metrics.
        with patch("service.project.render", side_effect=AssertionError("unexpected DSP")) as dsp:
            first = self.job("export")
            previous = Path(first["exportPath"])
            self.assertEqual(previous.read_bytes(), self.audio)
            self.assertEqual(first["report"], expected)
            self.assertEqual(first["previewUrl"], self.first["previewUrl"])
            self.assertEqual(previous.stat().st_mode & 0o777, 0o600)
            self.assertFalse(previous.samefile(self.preview))
            previous.write_bytes(b"user edit")
            second = self.job("export")
            current = Path(second["exportPath"])
            self.assertEqual(previous.read_bytes(), b"user edit")
            self.assertEqual(current.read_bytes(), self.audio)
            self.assertEqual(self.preview.read_bytes(), self.audio)
            self.assertFalse(current.samefile(self.preview))
            self.session.close()
            self.assertFalse(self.preview.exists())
            self.assertEqual(current.read_bytes(), self.audio)
            dsp.assert_not_called()

    def test_no_reuse_by_other_sessions_standalone_callers_or_api_paths(self):
        with self.assertRaises(ValueError):
            self.session.api("export", {"revision": 2, "preview": str(self.preview)})
        with patch("service.project.render", wraps=render) as dsp:
            second = self.job("export", self.new_session())
            separate, _ = Store(self.root).bounce("export", self.store.read())  # MCP entry point
            self.assertEqual(dsp.call_count, 2)
        self.assertEqual(Path(second["exportPath"]).read_bytes(), self.audio)
        self.assertEqual(separate.read_bytes(), self.audio)

    def test_copy_preflight_one_byte_short_preserves_preview_then_exact_budget_works(self):
        previous = Path(self.job("export")["exportPath"])
        needed = storage.MARGIN_BYTES + len(self.audio)
        probes = []
        def volume(folder):
            stage = Path(folder)
            probes.append((stage.parent, list(stage.iterdir())))
            return 11, needed - 1 if len(probes) == 1 else needed
        with patch.object(storage, "_volume", volume), patch("service.project.render") as dsp:
            blocked = self.job("export", error=True)
            self.assertIn("Không đủ dung lượng", blocked["job"]["message"])
            self.assertIn("thư mục đích", blocked["job"]["message"])
            self.assertNotIn(str(self.root), blocked["job"]["message"])
            self.assertEqual(blocked["previewUrl"], self.first["previewUrl"])
            self.assertEqual(blocked["report"], self.first["report"])
            self.assertEqual(blocked["exportPath"], str(previous))
            self.assertEqual(list(self.exports.iterdir()), [previous])
            with self.session.open_media(self.session.media) as f:
                self.assertEqual(f.read(), self.audio)
            retry = self.job("export")
            dsp.assert_not_called()
        self.assertEqual(probes, [(self.exports, []), (self.exports, [])])
        current = Path(retry["exportPath"])
        self.assertNotEqual(previous, current)
        self.assertEqual(previous.read_bytes(), self.audio)
        self.assertEqual(current.read_bytes(), self.audio)
        self.assertEqual(retry["report"], self.first["report"])

    def test_failed_proof_reclaims_copy_before_tight_fresh_render_budget(self):
        self.session.receipt = replace(self.session.receipt, digest=bytes(32))
        foreign = self.exports / ".mix-other" / "copy.wav"
        foreign.parent.mkdir(parents=True)
        foreign.write_bytes(b"unrelated file")
        budget = storage.MARGIN_BYTES + len(self.audio) + 16 * self.first["report"]["frames"]
        leftovers = []
        def volume(_directory):
            used = sum(p.stat().st_size for p in self.exports.glob(".mix-*/copy.wav")
                       if p != foreign)
            leftovers.append(used)
            return 11, budget - used
        with patch.object(storage, "_volume", volume):
            state = self.check_fallback()
        self.assertEqual(leftovers, [0, 0, 0])  # Copy target, then spool and target.
        self.assertIsNone(state["previewUrl"])
        self.assertEqual(foreign.read_bytes(), b"unrelated file")
        self.assertEqual(list(self.exports.glob(".mix-*")), [foreign.parent])

    def test_failed_proof_does_not_bypass_larger_spool_budget(self):
        self.session.receipt = replace(self.session.receipt, digest=bytes(32))
        copy_only = storage.MARGIN_BYTES + len(self.audio)
        with patch.object(storage, "_volume", return_value=(11, copy_only)):
            state = self.job("export", error=True)
        self.assertIn("Không đủ dung lượng", state["job"]["message"])
        self.assertIsNone(state["previewUrl"])
        self.assertIsNone(state["exportPath"])
        self.assertEqual(self.preview.read_bytes(), self.audio)
        self.assertFalse(list(self.exports.iterdir()))

    def test_copy_race_after_probe_propagates_write_failure_and_cleans_partial_stage(self):
        original = Path.open
        writes = []
        def out_of_space(path, mode="r", *args, **kwargs):
            if path.name == "copy.wav" and mode == "xb":
                with original(path, mode, *args, **kwargs) as f:
                    writes.append(f.write(b"partial"))
                raise OSError(errno.ENOSPC, "disk full", str(path))
            return original(path, mode, *args, **kwargs)
        with patch.object(storage, "_volume", return_value=(11, 1 << 30)), \
                patch.object(Path, "open", out_of_space), patch("service.project.render") as dsp:
            state = self.job("export", error=True)
            dsp.assert_not_called()
        self.assertEqual(writes, [7])
        self.assertIn("Không đủ dung lượng để ghi WAV vào Exports/", state["job"]["message"])
        self.assertNotIn(str(self.root), state["job"]["message"])
        self.assertEqual(state["previewUrl"], self.first["previewUrl"])
        self.assertIsNone(state["exportPath"])
        self.assertEqual(self.preview.read_bytes(), self.audio)
        self.assertFalse(list(self.exports.iterdir()))

    @unittest.skipIf(os.name != "posix", "POSIX owner permissions")
    def test_read_only_exports_keep_preview_and_old_export_allowing_one_retry(self):
        ready = self.job("export")
        older = Path(ready["exportPath"])
        mode = self.exports.stat().st_mode & 0o777
        self.exports.chmod(0o500)
        try:
            if os.access(self.exports, os.W_OK):
                self.skipTest("Process can bypass owner write permission")
            failed = self.job("export", error=True)
            self.assertEqual(failed["job"]["message"],
                             "Không ghi được vào Exports/. Kiểm tra quyền ghi của thư mục rồi thử lại.")
            self.assertEqual(failed["previewUrl"], ready["previewUrl"])
            self.assertEqual(failed["exportId"], ready["exportId"])
            self.assertEqual(list(self.exports.iterdir()), [older])
        finally:
            self.exports.chmod(mode)
        with patch("service.project.render", side_effect=AssertionError("unexpected DSP")) as dsp:
            recovered = self.job("export")
            dsp.assert_not_called()
        later = Path(recovered["exportPath"])
        self.assertNotEqual(later, older)
        self.assertEqual(recovered["previewUrl"], ready["previewUrl"])
        self.assertEqual(set(self.exports.iterdir()), {older, later})
        self.assertEqual(older.read_bytes(), self.audio)
        self.assertEqual(later.read_bytes(), self.audio)

    def check_fallback(self):
        with patch("service.project.render", wraps=render) as dsp:
            exported = self.job("export")
            dsp.assert_called_once()
        self.assertEqual(Path(exported["exportPath"]).read_bytes(), self.audio)
        self.assertEqual(exported["report"], self.first["report"])
        return exported

    def test_deleted_preview_is_a_cache_miss(self):
        self.preview.unlink()
        self.assertIsNone(self.check_fallback()["previewUrl"])

    def test_untrusted_link_never_supplies_audio(self):
        outside = self.root.parent / "other.wav"
        outside.write_bytes(b"unrelated audio")
        self.preview.unlink()
        self.preview.symlink_to(outside)
        self.assertIsNone(self.check_fallback()["previewUrl"])
        self.session.close()
        self.assertTrue(self.preview.is_symlink())
        self.assertEqual(outside.read_bytes(), b"unrelated audio")

    def test_digest_mismatch_does_not_reuse_even_with_identical_stat(self):
        media = self.session.media
        self.session.receipt = replace(self.session.receipt, digest=bytes(32))
        self.assertIsNone(self.check_fallback()["previewUrl"])
        self.assertIsNone(self.session.open_media(media))
        self.session.close()
        self.assertEqual(self.preview.read_bytes(), self.audio)

    def test_failed_proof_revokes_before_fallback_even_if_render_fails(self):
        self.session.receipt = replace(self.session.receipt, digest=bytes(32))
        with patch("service.project.render", side_effect=OSError("no space")) as dsp:
            state = self.job("export", error=True)
            dsp.assert_called_once()
        self.assertIsNone(state["previewUrl"])
        self.assertIsNone(state["exportPath"])
        self.assertEqual(self.preview.read_bytes(), self.audio)
        self.assertFalse(list(self.exports.iterdir()))

    def test_replacement_and_in_place_edit_after_open_cause_fresh_render(self):
        matches = _Preview.matches
        for action in ("replace", "rewrite"):
            with self.subTest(action=action):
                if action == "rewrite":
                    self.job("preview")
                    self.preview = self.session.preview
                events = []
                def change_after_check(receipt, stream=None):
                    valid = matches(receipt, stream)
                    if valid and stream is not None and not events:
                        events.append("replaced")
                        if action == "replace":
                            other = receipt.path.with_suffix(".other")
                            other.write_bytes(b"other")
                            other.replace(receipt.path)
                        else:
                            receipt.path.write_bytes(b"x" * len(self.audio))
                    return valid
                with patch.object(_Preview, "matches", change_after_check):
                    self.assertIsNone(self.check_fallback()["previewUrl"])
                self.assertEqual(events, ["replaced"])
                self.assertTrue(self.preview.exists())  # Never remove the replacement.

    def test_changed_source_before_export_forces_fresh_audio(self):
        with self.source.open("r+b") as f:
            f.seek(44)
            f.write(bytes(48000))
        with patch("service.project.render", wraps=render) as dsp:
            state = self.job("export")
            dsp.assert_called_once()
        self.assertIsNone(state["previewUrl"])
        self.assertIsNone(state["report"]["peakDb"])
        self.assertNotEqual(Path(state["exportPath"]).read_bytes(), self.audio)

    def test_stale_revision_refused_then_new_mix_renders(self):
        self.store.edit("mix", {"revision": 2, "trackId": "master", "changes": {"masterDb": -14}})
        with self.assertRaises(Conflict):
            self.session.api("export", {"revision": 2})
        with patch("service.project.render", wraps=render) as dsp:
            state = self.job("export", revision=3)
            dsp.assert_called_once()
        self.assertIsNone(state["previewUrl"])
        self.assertNotEqual(Path(state["exportPath"]).read_bytes(), self.audio)

    def test_asset_changes_after_copy_cannot_publish(self):
        copy = _Preview.copy_to
        def replace_stem(receipt, dest, **kwargs):
            self.assertTrue(copy(receipt, dest, **kwargs))
            new = self.source.with_suffix(".new")
            new.write_bytes(self.source.read_bytes())
            new.replace(self.source)
            return True
        with patch.object(_Preview, "copy_to", replace_stem):
            self.job("export", error=True)
        self.assertFalse(list(self.exports.iterdir()))

    def test_render_lock_sync_and_exclusive_publish_are_not_bypassed(self):
        with patch("service.project.render", side_effect=AssertionError("unexpected fallback")) as dsp:
            with self.store.locked(create=True, rendering=True):
                self.job("export", error=True)
            self.assertFalse(self.exports.exists())
            with patch("service.project.os.fsync", side_effect=OSError("disk full")):
                self.job("export", error=True)
            self.assertFalse(list(self.exports.iterdir()))
            with patch("service.project.secrets.token_hex", return_value="same"):
                saved = Path(self.job("export")["exportPath"])
                saved.write_bytes(b"existing")
                self.job("export", error=True)
                self.assertEqual(saved.read_bytes(), b"existing")
            dsp.assert_not_called()

    def test_substitution_at_preview_publication_is_not_adopted(self):
        original = os.link
        replacements = []
        def swap(src, dst, **kwargs):
            original(src, dst, **kwargs)
            if Path(dst).parent == self.root / "Previews":
                other = self.root / "other"
                other.write_bytes(b"unrelated")
                other.replace(dst)
                replacements.append(Path(dst))
        with patch("service.project.os.link", swap):
            self.job("preview", error=True)
        self.assertIsNone(self.session.preview)
        self.assertEqual(replacements[0].read_bytes(), b"unrelated")
        self.check_fallback()


if __name__ == "__main__":
    unittest.main()
