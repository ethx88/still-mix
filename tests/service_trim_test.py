"""Non-destructive stem trims. Use the 48 kHz source clock, never the song clock."""
import json
import os
from pathlib import Path
import secrets
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import wave

from service.httpd import Session
from service.project import Conflict, Store

ROOT = Path(__file__).resolve().parents[1]


def fixture(path, n=480, rate=48_000):
    with wave.open(str(path), "wb") as file:
        file.setparams((1, 2, rate, 0, "NONE", ""))
        file.writeframes(b"\x00\x18" * n)


class Trim(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "selected"
        self.store = Store(self.root, initialize=True)
        self.source = self.store.inputs / "Guide.wav"
        fixture(self.source)
        saved = self.store.edit("import", {"revision": 0, "name": self.source.name})
        self.track = saved.project["tracks"][-1]["id"]

    def body(self, revision, **changes):
        return {"revision": revision, "trackId": self.track, "changes": changes}

    def edit(self, revision, **changes):
        return self.store.edit("mix", self.body(revision, **changes))

    def test_physical_eof_is_ceiling_of_resampled_length_at_all_rates(self):
        revision = 1
        for rate in (44100, 48000, 96000):
            n = rate // 100 + 1
            fixture(self.source, n=n, rate=rate)
            length = (n * 48000 + rate - 1) // rate
            first = self.edit(revision, trimInFrame=length - 1, trimOutFrame=length)
            self.assertEqual(first.revision, revision + 1)
            self.assertEqual(Store(self.root).read(), first)
            before = self.store.path.read_bytes()
            for changes in ({"trimInFrame": length, "trimOutFrame": 0}, {"trimOutFrame": length + 1},
                            {"trimOutFrame": length - 1}, {"trimInFrame": length + 1}):
                with self.subTest(rate=rate, changes=changes), self.assertRaises(ValueError):
                    self.edit(first.revision, gainDb=-1, **changes)
            self.assertEqual(self.store.path.read_bytes(), before)
            self.assertEqual(self.store.read(), first)
            end = self.edit(first.revision, trimOutFrame=0)
            self.assertEqual(end.project["tracks"][-1]["trimInFrame"], length - 1)
            self.assertNotIn("trimOutFrame", end.project["tracks"][-1])
            reset = self.edit(end.revision, trimInFrame=0, trimOutFrame=0)
            self.assertNotIn(b"trimInFrame", self.store.path.read_bytes())
            self.assertNotIn(b"trimOutFrame", self.store.path.read_bytes())
            revision = reset.revision

    def test_strict_integer_and_wav_scope_before_noop(self):
        before = self.store.read()
        for field in ("trimInFrame", "trimOutFrame"):
            for bad in (True, False, 0., 1., 1.25, -1, 8_640_001, "120", None, [], {}):
                with self.subTest(field=field, bad=bad), self.assertRaises(ValueError):
                    self.edit(1, send=.4, **{field: bad})
            for track in ("guitar", "bass", "piano", "drums", "master"):
                with self.assertRaises(ValueError):
                    self.store.edit("mix", {"revision": 1, "trackId": track, "changes": {field: 0}})
        with self.assertRaises(Conflict):
            self.edit(0, trimInFrame=3)
        self.assertEqual(self.store.read(), before)

    def test_maximum_boundary_on_long_source_does_not_depend_on_project_length(self):
        # Sparse PCM file, so the test does not allocate or decode a three-minute recording.
        size = (8_640_000 + 2) * 2
        with self.source.open("wb") as f:
            f.write(struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", size + 36, b"WAVE", b"fmt ",
                                16, 1, 1, 48000, 96000, 2, 16, b"data", size))
            f.truncate(44 + size)
        self.edit(1, trimInFrame=8_639_999, trimOutFrame=8_640_000)
        self.edit(2, trimInFrame=8_640_000, trimOutFrame=0)
        with self.assertRaises(ValueError):
            self.edit(3, trimInFrame=8_640_001)
        with self.assertRaises(ValueError):
            self.edit(3, trimOutFrame=8_640_001)
        self.assertEqual(self.store.read().revision, 3)

    def test_source_replaced_after_json_sync_cancels_commit(self):
        before = self.store.path.read_bytes()
        fsync = os.fsync
        def replace_after_sync(fd):
            fsync(fd)
            other = self.store.inputs / "Replacement.wav"
            fixture(other, n=30)
            other.replace(self.source)
        with patch("service.project.os.fsync", replace_after_sync), self.assertRaises(Conflict):
            self.edit(1, trimInFrame=100)
        self.assertEqual(self.store.path.read_bytes(), before)
        self.assertFalse(list(self.root.glob(".project-*")))

    def test_rejected_or_noop_preserves_preview_and_accepted_pair_revokes_it(self):
        self.store.edit("mix", {"revision": 1, "trackId": "master", "changes": {"bars": 1, "bpm": 200}})
        self.edit(2, solo=True, fadeInFrames=5, startFrame=3)
        session = Session(self.store, secrets.token_hex(32), 12345)
        self.addCleanup(session.close)
        session.api("preview", {"revision": 3})
        session.worker.join(timeout=15)
        original = session.api()
        self.assertEqual(original["job"]["state"], "done")
        media = session.media
        self.assertIsNotNone(media)
        raw = self.store.path.read_bytes()
        with patch("service.project.inspect_wav", side_effect=AssertionError("no-op rechecked source")):
            self.assertEqual(session.api("mix", self.body(3, trimInFrame=0, trimOutFrame=0)), original)
        with self.assertRaises(ValueError):
            session.api("mix", self.body(3, trimInFrame=239, trimOutFrame=20, gainDb=-10))
        self.assertEqual(self.store.path.read_bytes(), raw)
        self.assertEqual(session.api(), original)
        with session.open_media(media) as f:
            self.assertEqual(f.read(4), b"RIFF")
        saved = session.api("mix", self.body(3, trimInFrame=100, trimOutFrame=240))
        self.assertEqual(saved["revision"], 4)
        self.assertIsNone(session.open_media(media))
        self.assertIsNone(saved["previewUrl"])
        self.assertIsNone(saved["report"])
        self.assertEqual(saved["project"]["tracks"][-1]["fadeInFrames"], 5)
        self.assertEqual(saved["project"]["tracks"][-1]["startFrame"], 3)

    def test_shortened_source_does_not_rewrite_stored_range(self):
        self.store.edit("mix", {"revision": 1, "trackId": "master", "changes": {"bars": 1, "bpm": 200}})
        initial = self.edit(2, trimInFrame=90, trimOutFrame=300, solo=True)
        before = self.store.path.read_bytes()
        fixture(self.source, n=80)
        current = Store(self.root).read()
        self.assertEqual(current.project, initial.project)
        _, report = self.store.bounce("export", current)
        self.assertIsNone(report["peakDb"])
        self.assertEqual(report["tracks"][-1]["placedFrames"], 0)
        self.assertEqual(self.store.path.read_bytes(), before)
        with self.assertRaises(ValueError):
            self.edit(3, trimInFrame=60)  # prior out still exceeds the replacement
        self.assertEqual(self.edit(3, trimInFrame=90, trimOutFrame=300), current)
        changed = self.edit(3, trimInFrame=90, pan=.3)  # unchanged trim does not block unrelated work
        self.assertEqual(changed.project["tracks"][-1]["trimOutFrame"], 300)
        self.edit(4, trimInFrame=0, trimOutFrame=0)
        self.assertNotIn("trimInFrame", self.store.read().project["tracks"][-1])

    def test_real_stdio_schema_validation_and_authorization(self):
        requests = [{"id": 1, "method": "initialize", "params": {"protocolVersion": "2025-11-25",
                     "clientInfo": {"name": "QA", "version": "1"}, "capabilities": {}}},
                    {"method": "notifications/initialized"}, {"id": 2, "method": "tools/list"}]
        tests = ({"trimInFrame": 20, "trimOutFrame": 20}, {"trimOutFrame": 481},
                 {"trimInFrame": 1.0}, {"trimInFrame": 16, "trimOutFrame": 32})
        for i, changes in enumerate(tests, start=3):
            requests.append({"id": i, "method": "tools/call",
                             "params": {"name": "set_mix", "arguments": self.body(1, **changes)}})
        payload = "".join(json.dumps({"jsonrpc": "2.0", **row}) + "\n" for row in requests)
        for flags in ([], ["--allow-render"], ["--allow-edits"]):
            result = subprocess.run([sys.executable, "-IB", str(ROOT / "agent/server.py"),
                                     "--project-dir", str(self.root), *flags], input=payload, text=True,
                                    capture_output=True, timeout=15, check=True)
            rows = {r["id"]: r for r in map(json.loads, result.stdout.splitlines())}
            tools = {t["name"]: t for t in rows[2]["result"]["tools"]}
            if "--allow-edits" not in flags:
                self.assertNotIn("set_mix", tools)
                self.assertEqual(rows[6]["error"]["code"], -32602)
                self.assertEqual(self.store.read().revision, 1)
                continue
            self.assertEqual(set(tools), {"inspect_project", "set_mix"})
            schema = tools["set_mix"]["inputSchema"]["properties"]["changes"]["properties"]
            for key in ("trimInFrame", "trimOutFrame"):
                self.assertEqual((schema[key]["type"], schema[key]["minimum"], schema[key]["maximum"]),
                                 ("integer", 0, 8_640_000))
            for i in (3, 4, 5):
                self.assertTrue(rows[i]["result"]["isError"])
            saved = rows[6]["result"]["structuredContent"]
            self.assertEqual(saved["revision"], 2)
            stem = saved["project"]["tracks"][-1]
            self.assertNotIn("file", stem)
            self.assertEqual((stem["trimInFrame"], stem["trimOutFrame"]), (16, 32))


if __name__ == "__main__":
    unittest.main()
