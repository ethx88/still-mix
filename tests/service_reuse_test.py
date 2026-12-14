"""Authenticated-session export path. No real recordings, devices or network services."""
from copy import deepcopy
from dataclasses import replace
import os
from pathlib import Path
import secrets
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import wave

from engine import render
from service.httpd import Session
from service.project import Conflict, Store, _Preview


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
