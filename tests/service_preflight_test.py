"""Synthetic RIFF headers only for the preflight; the parity test also bounces audio."""
import http.client
import json
import os
from pathlib import Path
import secrets
import struct
import tempfile
import threading
import unittest
from unittest.mock import patch

from engine import pcm
from service.httpd import Handler, Session, ThreadingHTTPServer
from service.mcp import public
from service.project import Store


def wav(path, frames=57_601, rate=48_000, junk=0):
    """Sparse mono PCM16. In particular, the sample bytes need never be read."""
    size = 2 * frames
    with path.open("wb") as f:
        f.write(struct.pack("<4sI4s4sIHHIIHH", b"RIFF", 36 + size + 8*junk, b"WAVE", b"fmt ",
                            16, 1, 1, rate, rate*2, 2, 16))
        f.write(b"JUNK\0\0\0\0" * junk)
        f.write(struct.pack("<4sI", b"data", size))
        f.truncate(44 + 8*junk + size)
    return path.name


class ClipPreflightTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.store = Store(self.root, initialize=True, new_empty=True)
        self.inputs = self.store.inputs
        self.store.edit("mix", {"revision": 0, "trackId": "master", "changes": {"bars": 1, "bpm": 200}})
        self.session = Session(self.store, secrets.token_hex(32), 12345)
        self.addCleanup(self.session.close)

    def link(self, *names):
        snap = self.store.edit("import-batch", {"revision": self.store.read().revision, "names": list(names)})
        return [t["id"] for t in snap.project["tracks"][-len(names):]]

    def mix(self, key, **changes):
        return self.session.api("mix", {"revision": self.store.read().revision,
                                       "trackId": key, "changes": changes})

    def test_fractional_last_samples_and_intentional_trim_match_actual_render(self):
        a, b, c = self.link(wav(self.inputs/"A.wav", 52_921, 44_100),
                            wav(self.inputs/"B.wav", 115_201, 96_000),
                            wav(self.inputs/"C.wav", 57_600))
        self.assertEqual(self.session.api()["preflightTails"], [{"id": a, "frames": 2}, {"id": b, "frames": 1}])
        edit = self.mix(a, trimInFrame=1)
        expected = [{"id": a, "frames": 1}, {"id": b, "frames": 1}]
        self.assertEqual(edit["preflightTails"], expected)
        self.assertIsNone(edit["report"])
        before = self.store.path.read_bytes()
        self.session.api("preview", {"revision": edit["revision"]})
        self.session.worker.join(30)
        state = self.session.api()
        self.assertEqual(state["job"]["state"], "done", state["job"])
        self.assertEqual(state["preflightTails"], expected)
        report = state["report"]
        self.assertNotIn("preflightTails", report)
        self.assertNotIn("preflightTails", public(self.store.read()))
        self.assertEqual(self.store.path.read_bytes(), before)
        observed = []
        for row in report["tracks"]:
            kept = row.get("convertedFrames", row["sourceFrames"]) - row.get("trimInFrame", 0)
            placed = report["frames"] - row["paddedFrames"]
            if kept > placed > 0:
                observed.append({"id": row["id"], "frames": kept - placed})
        self.assertEqual(observed, expected)
        self.assertEqual(self.mix(a, trimOutFrame=57_601)["preflightTails"], expected[1:])
        self.assertEqual(self.mix(b, trimOutFrame=57_600)["preflightTails"], [])

    def test_active_partial_only_and_off_song_placements(self):
        a, b = self.link(wav(self.inputs/"First.wav", 96_000), wav(self.inputs/"Second.wav", 57_601))
        self.assertEqual(self.mix(b, solo=True)["preflightTails"], [{"id": b, "frames": 1}])
        self.assertEqual(self.mix(b, mute=True)["preflightTails"], [])
        self.assertEqual(self.mix(b, solo=False)["preflightTails"], [{"id": a, "frames": 38_400}])
        self.assertEqual(self.mix(a, trimInFrame=2400, trimOutFrame=26_400)["preflightTails"], [])
        self.assertEqual(self.mix(a, startFrame=33_601)["preflightTails"], [{"id": a, "frames": 1}])
        self.assertEqual(self.mix(a, startFrame=57_599)["preflightTails"], [{"id": a, "frames": 23_999}])
        self.assertEqual(self.mix(a, startFrame=57_600)["preflightTails"], [])
        self.assertEqual(self.mix(a, startFrame=57_601)["preflightTails"], [])
        self.assertEqual(self.mix("master", bars=2)["preflightTails"], [])
        wav(self.inputs/"First.wav", 2400)  # stored trim starts exactly at new EOF
        self.assertEqual(self.mix(a, startFrame=0)["preflightTails"], [])

    def test_empty_trims_use_converted_clock_keep_one_frame_and_preserve_tails(self):
        self.assertEqual(self.session.api()["preflightEmptyTrims"], [])
        paths = [self.inputs/f"{rate}.wav" for rate in (44_100, 48_000, 96_000)]
        a, b, c, tail = self.link(*(wav(p, 7200) for p in paths), wav(self.inputs/"tail.wav"))
        for key in (a, b, c):
            self.mix(key, trimInFrame=1200)
        initial = self.session.api()
        self.assertEqual(initial["preflightEmptyTrims"], [])
        expected = [{"id": a, "sourceFrames48": 1200}, {"id": b, "sourceFrames48": 1199},
                    {"id": c, "sourceFrames48": 1200}]
        with patch.object(pcm, "samples", side_effect=AssertionError("decoded PCM")):
            for path, frames, rate in zip(paths, (1102, 1199, 2399), (44_100, 48_000, 96_000)):
                wav(path, frames, rate)
            state = self.session.api()
            self.assertEqual(state["revision"], initial["revision"])
            self.assertEqual(state["preflightTails"], [{"id": tail, "frames": 1}])
            self.assertEqual(state["preflightEmptyTrims"], expected)
            with patch.object(pcm, "open_wav", side_effect=AssertionError("reopened WAV")):
                self.assertEqual(self.session.api()["preflightEmptyTrims"], expected)
                self.assertEqual(self.mix(c, startFrame=57_599)["preflightEmptyTrims"], expected)
                self.assertEqual(self.mix(c, startFrame=57_600)["preflightEmptyTrims"], expected[:2])
                self.assertEqual(self.mix(b, mute=True)["preflightEmptyTrims"], expected[:1])
                self.assertEqual(self.mix(tail, solo=True)["preflightEmptyTrims"], [])
                self.assertEqual(self.mix(tail, solo=False)["preflightEmptyTrims"], expected[:1])
                self.mix(b, mute=False)
                self.mix(c, startFrame=0)
            for path, frames, rate in zip(paths, (1103, 1201, 2401), (44_100, 48_000, 96_000)):
                wav(path, frames, rate)  # exactly one converted frame remains in every clip
            self.assertEqual(self.session.api()["preflightEmptyTrims"], [])

    def test_empty_trim_vs_muted_and_valid_silent_preview_keeps_source_and_report(self):
        paths = [self.inputs/name for name in ("Guitar.wav", "Drums.wav", "Piano.wav")]
        ids = self.link(*(wav(path, 7200) for path in paths))
        for i, key in enumerate(ids):
            self.mix(key, trimInFrame=1200, trimOutFrame=4800, startFrame=6000, mute=(i == 1))
        for path in paths[:2]:
            wav(path, 2399, 96_000)
        before = [p.read_bytes() for p in [self.store.path, *paths]]
        state = self.session.api()
        expected = [{"id": ids[0], "sourceFrames48": 1200}]
        self.assertEqual(state["preflightEmptyTrims"], expected)
        self.assertEqual(state["preflightTails"], [])
        self.assertIsNone(state["report"])
        self.session.api("preview", {"revision": state["revision"]})
        self.session.worker.join(15)
        ready = self.session.api()
        self.assertEqual(ready["job"]["state"], "done", ready["job"])
        self.assertEqual(ready["preflightEmptyTrims"], expected)
        rows = ready["report"]["tracks"]
        self.assertEqual([r["active"] for r in rows], [True, False, True])
        self.assertEqual([r["placedFrames"] for r in rows], [0, 0, 3600])
        self.assertTrue(all(r["peakDb"] is None for r in rows))
        self.assertEqual(self.session.preview.read_bytes()[44:], bytes(57_600*6))
        self.assertEqual(before, [p.read_bytes() for p in [self.store.path, *paths]])
        self.assertNotIn("preflightEmptyTrims", ready["report"])
        self.assertNotIn("preflightEmptyTrims", public(self.store.read()))
        self.assertEqual(self.mix(ids[0], trimInFrame=0, trimOutFrame=0)["preflightEmptyTrims"], [])

    def test_cache_at_capacity_reads_no_samples_skips_unlinked_files_and_prunes(self):
        paths = [self.inputs/f"{i}.wav" for i in range(16)]
        ids = self.link(*(wav(path, junk=254 if i == 0 else 0) for i, path in enumerate(paths)))
        wav(self.inputs/"unlinked.wav")
        reads = []
        parse = pcm._parse

        def header(stream, size):
            result = parse(stream, size)
            reads.append(os.lseek(stream.fileno(), 0, os.SEEK_CUR))  # test kernel offset, not buffer
            return result

        with patch.object(pcm, "_parse", header), patch.object(pcm, "samples", side_effect=AssertionError):
            for _ in range(6):
                state = self.session.api()
                self.assertEqual(state["preflightTails"], [{"id": i, "frames": 1} for i in ids])
                self.assertEqual(state["preflightEmptyTrims"], [])
            self.assertEqual(reads, [44+254*8] + [44]*15)
            self.assertEqual(len(self.session.preflight.lengths), 16)
            self.assertEqual(self.mix("master", bars=2)["preflightTails"], [])
            self.mix(ids[4], gainDb=-10)
            self.assertEqual(len(reads), 16)
            before = paths[3].stat()
            os.utime(paths[3], ns=(before.st_atime_ns, before.st_mtime_ns + 2_000_000_000))
            self.session.api()
            self.assertEqual(len(reads), 17)
            removed = self.session.api("remove", {"revision": 4, "trackId": ids[0]})
            self.assertEqual(len(self.session.preflight.lengths), 15)
            self.assertEqual(removed["revision"], 5)
            self.assertEqual(len(reads), 17)

    def test_live_poll_same_size_and_mtime_replacement_restores_unknown(self):
        target = self.inputs/"Take.wav"
        key, = self.link(wav(target))
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        server.session = Session(self.store, self.session.token, server.server_port)
        self.addCleanup(server.session.close)
        threading.Thread(target=server.serve_forever, args=(.02,), daemon=True).start()
        self.addCleanup(server.shutdown)

        def poll(revision=2):
            c = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=5)
            try:
                c.request("GET", "/api/state", headers={"X-Stillmix": self.session.token})
                response = c.getresponse()
                self.assertEqual(response.status, 200)
                data = json.loads(response.read())
                self.assertEqual(data["revision"], revision)
                self.assertIsNone(data["report"])
                return data
            finally:
                c.close()

        self.assertEqual(poll()["preflightTails"], [{"id": key, "frames": 1}])
        stamp = target.stat()
        replacement = self.inputs/"new.wav"
        wav(replacement, rate=96_000)
        os.utime(replacement, ns=(stamp.st_atime_ns, stamp.st_mtime_ns))
        self.assertEqual(stamp.st_size, replacement.stat().st_size)
        os.replace(replacement, target)
        self.assertEqual(poll()["preflightTails"], [])
        target.unlink()
        missing = poll()
        self.assertNotIn("preflightTails", missing)
        self.assertNotIn("preflightEmptyTrims", missing)
        wav(target)
        self.assertEqual(poll()["preflightTails"], [{"id": key, "frames": 1}])
        self.mix(key, trimInFrame=28_801)
        prior = poll(3)
        self.assertEqual(prior["preflightEmptyTrims"], [])
        stamp = target.stat()
        wav(replacement, rate=96_000)
        os.utime(replacement, ns=(stamp.st_atime_ns, stamp.st_mtime_ns))
        self.assertEqual(stamp.st_size, replacement.stat().st_size)
        os.replace(replacement, target)
        current = poll(3)
        self.assertEqual(current["preflightEmptyTrims"], [{"id": key, "sourceFrames48": 28_801}])
        self.assertEqual({k: v for k, v in current.items() if k != "preflightEmptyTrims"},
                         {k: v for k, v in prior.items() if k != "preflightEmptyTrims"})

    def test_missing_malformed_and_hardlinks_are_unknown_not_all_clear(self):
        target = self.inputs/"Keys.wav"
        a, b = self.link(wav(self.inputs/"OK.wav"), wav(target))
        target.unlink()
        self.assertNotIn("preflightTails", self.session.api())
        self.assertEqual(self.mix(b, mute=True)["preflightTails"], [{"id": a, "frames": 1}])
        self.mix(b, mute=False)
        wav(target, junk=255)  # data chunk 257 is beyond the parser's limit
        with patch.object(pcm, "_parse", wraps=pcm._parse) as parsed:
            for _ in range(2):
                unknown = self.session.api()
                self.assertNotIn("preflightTails", unknown)
                self.assertNotIn("preflightEmptyTrims", unknown)
            parsed.assert_called_once()
        foreign = self.root/"outside.wav"
        wav(foreign)
        with patch.object(pcm, "_parse", side_effect=AssertionError("unexpected file read")):
            target.unlink()
            os.link(foreign, target)
            unknown = self.session.api()
            self.assertNotIn("preflightTails", unknown)
            self.assertNotIn("preflightEmptyTrims", unknown)
            target.unlink()
            target.symlink_to(foreign)
            with self.assertRaises(ValueError):  # existing Store rejects non-regular assets
                self.session.api()

    def test_input_folder_swap_does_not_follow_outside_symlink(self):
        target = self.inputs/"Guide.wav"
        self.link(wav(target))
        other = self.root/"other"
        other.mkdir()
        wav(other/target.name)
        original = pcm.open_wav

        def swap(*args, **kwargs):
            self.inputs.rename(self.root/"saved")
            self.inputs.symlink_to(other, target_is_directory=True)
            return original(*args, **kwargs)

        with patch.object(pcm, "open_wav", swap), patch.object(pcm, "_parse") as parse:
            self.assertNotIn("preflightTails", self.session.api())
            parse.assert_not_called()
            self.assertFalse(self.session.preflight.lengths)

    def test_file_changed_during_parse_and_another_stem_replaced_before_publish(self):
        a, b = self.inputs/"A.wav", self.inputs/"B.wav"
        self.link(wav(a), wav(b))
        parse = pcm._parse
        calls = []

        def change(stream, size):
            result = parse(stream, size)
            calls.append(1)
            if len(calls) == 1:
                wav(a, 19_200)  # invalidates the open descriptor
            if len(calls) == 3:
                other = self.inputs/"other.wav"
                wav(other, 57_600)
                other.replace(a)  # first stem replaced while parsing the second
            return result

        with patch.object(pcm, "_parse", change):
            for _ in range(2):
                stale = self.session.api()
                self.assertNotIn("preflightTails", stale)
                self.assertNotIn("preflightEmptyTrims", stale)
                self.assertFalse(self.session.preflight.lengths)
        after = self.session.api()
        self.assertEqual(after["preflightTails"], [{"id": after["project"]["tracks"][1]["id"], "frames": 1}])

    def test_concurrent_project_change_omits_unverified_result(self):
        self.link(wav(self.inputs/"A.wav"))
        parse = pcm._parse

        def edit(stream, size):
            result = parse(stream, size)
            Store(self.root).edit("mix", {"revision": 2, "trackId": "master", "changes": {"bars": 2}})
            return result

        with patch.object(pcm, "_parse", edit):
            stale = self.session.api()
            self.assertNotIn("preflightTails", stale)
            self.assertNotIn("preflightEmptyTrims", stale)
        state = self.session.api()
        self.assertEqual(state["revision"], 3)
        self.assertEqual(state["preflightTails"], [])


if __name__ == "__main__":
    unittest.main()
