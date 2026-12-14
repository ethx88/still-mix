"""Exercise cooperative cancellation at observed file/block boundaries, not wall times."""
from hashlib import sha256
import json
import os
from pathlib import Path
import struct
import tempfile
from threading import Event
import unittest
from unittest.mock import patch
import wave

from engine import mixer, render
from engine.mixer import RenderCancelled


class CancellationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.output = self.root / "new.wav"
        self.stop = Event()
        with wave.open(str(self.root / "source.wav"), "wb") as source:
            source.setparams((2, 2, 48000, 0, "NONE", ""))
            source.writeframes(struct.pack("<hhhh", 1024, -3000, -18000, 4500) * 30000)
        self.song = {"name": "Cancellation", "bpm": 200, "bars": 1, "masterDb": 0, "tracks": [
            {"id": "a", "instrument": "wav", "file": "source.wav", "startFrame": 83,
             "trimInFrame": 37, "trimOutFrame": 40123, "fadeInFrames": 109, "fadeOutFrames": 107}
        ]}
        (self.root / "previous.wav").write_bytes(b"older export")
        (self.root / ".stillmix-other").write_bytes(b"unrelated scratch file")

    def snapshot(self):
        return {p.name: (p.read_bytes(), p.stat().st_mtime_ns) for p in self.root.iterdir()}

    def assert_cancelled(self, *, expect_spool=True):
        before = self.snapshot()
        spools = []
        temporary = tempfile.TemporaryFile

        def track_spool(*args, **kwargs):
            file = temporary(*args, **kwargs)
            spools.append(file)
            return file

        with patch.object(tempfile, "TemporaryFile", track_spool), patch.object(os, "link") as link:
            with self.assertRaises(RenderCancelled):
                render(self.song, self.output, asset_root=self.root, cancel=self.stop.is_set)
            link.assert_not_called()
        self.assertEqual(len(spools), int(expect_spool))
        self.assertTrue(all(f.closed for f in spools))
        self.assertEqual(before, self.snapshot())

    def test_pre_cancelled_never_opens_assets_or_scratch(self):
        self.stop.set()
        with patch.object(mixer.pcm, "open_wav") as opened:
            self.assert_cancelled(expect_spool=False)
            opened.assert_not_called()

    def test_stop_during_mix_does_not_decode_the_next_stem(self):
        self.song["tracks"].append({**self.song["tracks"][0], "id": "b"})
        read = mixer.pcm.samples
        streams = []

        def stop_after_read(stream, *args):
            result = read(stream, *args)
            streams.append(stream)
            self.stop.set()
            return result

        with patch.object(mixer.pcm, "samples", stop_after_read), \
             patch.object(tempfile, "NamedTemporaryFile") as stage:
            self.assert_cancelled()
            stage.assert_not_called()
        self.assertEqual(len(streams), 1)
        self.assertTrue(streams[0].closed)

    def test_stop_during_encode_unlinks_partial_wav(self):
        write = wave.Wave_write.writeframesraw
        sizes = []

        def stop_after_write(writer, data):
            write(writer, data)
            sizes.append(len(data))
            self.stop.set()

        with patch.object(wave.Wave_write, "writeframesraw", stop_after_write):
            self.assert_cancelled()
        self.assertEqual(sizes, [mixer._CHUNK * 6])

    def test_stop_after_sync_still_prevents_commit(self):
        sync = os.fsync

        def stop_after_sync(fd):
            sync(fd)
            self.assertEqual(os.fstat(fd).st_size, 44 + 57600 * 6)
            self.stop.set()

        with patch.object(os, "fsync", stop_after_sync):
            self.assert_cancelled()

    def test_no_stop_and_late_stop_preserve_legacy_wav_and_report(self):
        # Baseline from 0.1.9: PCM24, seeded dither, fades, placement and trim.
        report = render(self.song, self.output, asset_root=self.root)
        data = self.output.read_bytes()
        self.assertEqual(sha256(data).hexdigest(),
                         "4a89b9faf51bd6ddb314142c0aeafe62d71efd0650968c054f5f547ba684e8d8")
        canonical = json.dumps(report, sort_keys=True, separators=(",", ":")).encode()
        self.assertEqual(sha256(canonical).hexdigest(),
                         "3fb4bfc24b0a3a0b8cebd229f343e9f47eb4483d6f1b24a5c3cebec3e38c39ea")
        link = os.link

        def stop_after_link(src, dst):
            link(src, dst)
            self.stop.set()

        for late in (False, True):
            path = self.root / f"late-{late}.wav"
            with patch.object(os, "link", stop_after_link if late else link):
                actual = render(self.song, path, asset_root=self.root, cancel=self.stop.is_set)
            self.assertEqual(self.stop.is_set(), late)
            self.assertEqual(report, actual)
            self.assertEqual(data, path.read_bytes())


if __name__ == "__main__":
    unittest.main()
