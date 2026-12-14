"""Lossless PCM block lifetime and signed decoding across the mixer / FIR boundary."""
import gc
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import wave
import weakref

from engine import mixer, pcm, render


def fixture(count, channels, bits):
    half = 1 << (bits - 1)
    values = (-half, half - 1, -half + 1, -1, 0, 1, -257, 257, -32767, 32766, half // 3)
    return b"".join(values[i % len(values)].to_bytes(bits // 8, "little", signed=True)
                    for i in range(count * channels))


def independent(stream, channels, bits, frames):
    width = bits // 8
    raw = stream.read(frames * channels * width)
    return [int.from_bytes(raw[i:i + width], "little", signed=True) / (1 << (bits - 1))
            for i in range(0, len(raw), width)]


class PcmBlockTests(unittest.TestCase):
    def test_signed_endpoints_partial_last_block_and_zero_padding(self):
        n = mixer._CHUNK + 13
        for channels in (1, 2):
            for bits in (16, 24, 32):
                with self.subTest(bits=bits, channels=channels):
                    data = fixture(n, channels, bits)
                    info = {"channels": channels, "bits": bits, "frames": n}
                    expected = independent(io.BytesIO(data), channels, bits, n)
                    stream = io.BytesIO(data)
                    blocks = list(mixer._split(stream, info, n + 7))
                    self.assertEqual([len(x) for x, _ in blocks], [mixer._CHUNK, 20])
                    for c in range(channels):
                        actual = [v for pair in blocks for v in pair[c]]
                        self.assertEqual(actual, expected[c::channels] + [0.] * 7)
                    if channels == 1:
                        self.assertTrue(all(y is None for _, y in blocks))
                    self.assertEqual(stream.tell(), len(data))

    def test_suspended_tracks_do_not_own_decoded_interleaved_blocks(self):
        class Buffer(list):
            pass

        live = []
        decode = pcm.samples

        def tracked(*args):
            buf = Buffer(decode(*args))
            live.append(weakref.ref(buf))
            return buf

        info = {"channels": 2, "bits": 24, "frames": mixer._CHUNK + 1}
        data = fixture(info["frames"], 2, 24)
        # Keep all streams suspended, as the next mixer block would.
        streams = [mixer._split(io.BytesIO(data), info, info["frames"]) for _ in range(16)]
        with patch.object(pcm, "samples", tracked):
            for source in streams:
                next(source)
        gc.collect()
        self.assertEqual(len(live), 16)
        self.assertTrue(all(ref() is None for ref in live))

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.song = {"name": "PCM blocks", "bars": 1, "bpm": 200, "tracks": []}

    def add(self, rate, bits, channels):
        name = "w" + str(len(self.song["tracks"]))
        path = self.root / (name + ".wav")
        with wave.open(str(path), "wb") as w:
            w.setparams((channels, bits // 8, rate, 0, "NONE", ""))
            w.writeframes(fixture(mixer._CHUNK + 13, channels, bits))
        self.song["tracks"].append({"id": name, "instrument": "wav", "file": path.name})

    def test_master_and_report_match_integer_reference_with_src(self):
        for settings in ((48000, 24, 2), (48000, 16, 1), (48000, 32, 2),
                         (44100, 24, 2), (96000, 24, 1)):
            self.add(*settings)

        def bounce(name):
            path = self.root / name
            report = render(self.song, path, asset_root=self.root)
            return path.read_bytes(), json.dumps(report, separators=(",", ":"))

        with patch.object(pcm, "samples", independent):
            expected = bounce("reference.wav")
        self.assertEqual(bounce("actual.wav"), expected)

    def test_late_short_read_and_cancel_stop_without_publication(self):
        self.add(48000, 24, 2)
        (self.root / "old.wav").write_bytes(b"previous export")
        before = {p.name: p.read_bytes() for p in self.root.iterdir()}
        decode = pcm.samples
        for cancel in (False, True):
            reads = []

            def read(stream, channels, bits, frames):
                reads.append(frames)
                if not cancel and len(reads) == 2:
                    stream = io.BytesIO(stream.read(frames * 6 - 1))
                return decode(stream, channels, bits, frames)

            error = mixer.RenderCancelled if cancel else ValueError
            with patch.object(pcm, "samples", read), self.assertRaises(error) as failure:
                render(self.song, self.root / "new.wav", asset_root=self.root,
                       cancel=lambda: cancel and bool(reads))
            if not cancel:
                self.assertIn("truncated", str(failure.exception))
            self.assertEqual(reads, [mixer._CHUNK] if cancel else [mixer._CHUNK, 13])
            self.assertEqual({p.name: p.read_bytes() for p in self.root.iterdir()}, before)


if __name__ == "__main__":
    unittest.main()
