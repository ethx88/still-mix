"""Nondestructive WAV placement, including clock changes and block boundaries."""
import copy
import math
import os
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch
import wave

from engine import pcm, render, validate_project
from engine.project import MAX_START_FRAME

FRAMES = 57_600  # one bar at 200 BPM


def project(**edits):
    return {"name": "Timeline", "bars": 1, "bpm": 200, "masterDb": 0,
            "tracks": [{"id": "wave", "instrument": "wav", "file": "source.wav", **edits}]}


def sample(payload, frame, channel=0):
    start = frame * 6 + 3 * channel
    return int.from_bytes(payload[start:start+3], "little", signed=True)


class PlacementTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.number = 0

    def write(self, data, rate=48_000, channels=1, file="source.wav"):
        with wave.open(str(self.root / file), "wb") as w:
            w.setparams((channels, 2, rate, 0, "NONE", ""))
            w.writeframes(data)

    def bounce(self, song):
        self.number += 1
        output = self.root / f"out{self.number}.wav"
        before = copy.deepcopy(song)
        report = render(song, output, asset_root=self.root)
        self.assertEqual(song, before)
        with wave.open(str(output), "rb") as w:
            self.assertEqual((w.getnchannels(), w.getsampwidth(), w.getframerate()), (2, 3, 48_000))
            self.assertEqual(w.getnframes(), report["frames"])
            return report, w.readframes(w.getnframes())

    def test_wav_only_strict_integer_and_canonical_zero(self):
        self.assertEqual(MAX_START_FRAME, 12_287_999)
        self.assertEqual(validate_project(project()), validate_project(project(startFrame=0)))
        for value in (1, 8192, MAX_START_FRAME):
            self.assertEqual(validate_project(project(startFrame=value))["tracks"][0]["startFrame"], value)
        for invalid in (-1, MAX_START_FRAME + 1, True, False, .5, 0., "100", None):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                validate_project(project(startFrame=invalid))
        for value in (0, 7):
            song = project(instrument="bass", startFrame=value)
            del song["tracks"][0]["file"]
            with self.assertRaises(ValueError):
                validate_project(song)

    def test_native_legacy_and_placement_on_either_side_of_block_edges(self):
        count = 10_137
        self.write(b"".join(struct.pack("<hh", (i % 5000) + 100, -9000 + i % 900)
                            for i in range(count)), channels=2)
        source = (self.root / "source.wav").read_bytes()
        legacy, raw = self.bounce(project())
        self.assertEqual((legacy, raw), self.bounce(project(startFrame=0)))
        for key in ("startFrame", "placedFrames"):
            self.assertNotIn(key, legacy["tracks"][0])
        for start in (1, 8191, 8192, 8193, 2*8192 + 37, FRAMES-1):
            with self.subTest(start=start):
                report, data = self.bounce(project(startFrame=start))
                track = report["tracks"][0]
                placed = min(count, FRAMES-start)
                self.assertEqual(track["startFrame"], start)
                self.assertEqual((track["sourceFrames"], track["placedFrames"]), (count, placed))
                self.assertEqual((track["trimmedFrames"], track["paddedFrames"]),
                                 (count - placed, FRAMES - placed))
                self.assertEqual(bytes(6*start) + raw[:6*(FRAMES-start)], data)
                self.assertAlmostEqual(sample(data, start), 100 * 256, delta=1)
                self.assertAlmostEqual(sample(data, start, 1), -9000 * 256, delta=1)
        self.assertEqual((self.root / "source.wav").read_bytes(), source)

    def test_source_relative_phase_and_stereo_across_rate_and_block_changes(self):
        start = 10_619
        for rate in (44_100, 96_000):
            with self.subTest(rate=rate):
                count = rate // 5 + 1
                source = b"".join(struct.pack("<hh",
                    round(8000 * math.cos(math.tau * 997 * i / rate)),
                    round(-5000 * math.cos(math.tau * 2201 * i / rate))) for i in range(count))
                self.write(source, rate=rate, channels=2)
                placed = math.ceil(count * 48_000 / rate)
                shifted = project(startFrame=start)
                with patch.dict(os.environ, STILLMIX_NUMPY="0"):
                    legacy = self.bounce(project())
                    self.assertEqual(legacy, self.bounce(project(startFrame=0)))
                    report, data = self.bounce(shifted)
                    self.assertEqual(data, bytes(6*start) + legacy[1][:6*(FRAMES-start)])
                with patch("engine.mixer._CHUNK", 977):
                    # Also tests cross-evaluator parity in the explicit NumPy suite.
                    self.assertEqual((report, data), self.bounce(shifted))
                track = report["tracks"][0]
                self.assertEqual((track["sourceSampleRate"], track["sourceFrames"]), (rate, count))
                self.assertEqual((track["convertedFrames"], track["placedFrames"]), (placed, placed))
                self.assertEqual((track["trimmedFrames"], track["paddedFrames"]), (0, FRAMES-placed))
                self.assertFalse(any(data[:6*start]))
                self.assertFalse(any(data[6*(start+placed):]))
                self.assertGreater(sample(data, start), 0)
                self.assertLess(sample(data, start, 1), 0)
                # Analytic reference on the 48k clock; leave FIR edge transients out.
                for t in (200, 8191, 8192, placed - 200, 16_384 - start, 16_385 - start):
                    for ch, hz, level in ((0, 997, 8000), (1, 2201, -5000)):
                        expected = (level / 32768) * math.cos(math.tau * hz * t / 48_000)
                        self.assertAlmostEqual(sample(data, start+t, ch) / 2**23, expected, delta=5e-5)

    def test_only_decodes_the_available_tail_no_filter_lookahead_past_end(self):
        n = 1237
        for rate in (44_100, 48_000, 96_000):
            with self.subTest(rate=rate):
                keep = math.ceil(n * rate / 48_000)
                count = keep + 300
                # First excluded frame is loud enough to pre-ring if the FIR sees it.
                self.write(bytes(2*keep) + struct.pack("<h", 16_000)*300, rate)
                with patch("engine.pcm.samples", wraps=pcm.samples) as reader:
                    report, raw = self.bounce(project(startFrame=FRAMES-n))
                self.assertEqual(sum(call.args[-1] for call in reader.call_args_list), keep)
                self.assertFalse(any(raw))
                track = report["tracks"][0]
                self.assertEqual(track["placedFrames"], n)
                self.assertEqual(track["paddedFrames"], FRAMES-n)
                self.assertEqual(track["trimmedFrames"], math.ceil(count*48_000/rate)-n)

    def test_no_decode_past_song_and_placement_reappears_on_extension(self):
        for rate in (44_100, 48_000, 96_000):
            self.write(struct.pack("<h", 14_000) * 50, rate)
            for start in (FRAMES, MAX_START_FRAME):
                with self.subTest(start=start, rate=rate):
                    song = validate_project(project(startFrame=start))
                    with patch("engine.pcm.samples", side_effect=AssertionError("unexpected decode")), \
                         patch("engine.resample.blocks", side_effect=AssertionError("unexpected FIR")):
                        report, data = self.bounce(song)
                    self.assertFalse(any(data))
                    track = report["tracks"][0]
                    self.assertEqual(track["startFrame"], start)
                    self.assertEqual((track["placedFrames"], track["paddedFrames"]), (0, FRAMES))
                    self.assertEqual(track["trimmedFrames"], math.ceil(50*48_000/rate))
                    self.assertIsNone(track["peakDb"])
                    if start == FRAMES:
                        song["bars"] = 2
                        extended, data = self.bounce(song)
                        self.assertEqual(extended["tracks"][0]["startFrame"], start)
                        self.assertFalse(any(data[:start*6]))
                        self.assertGreater(sample(data, start), 0)

    def test_overlap_muting_and_solo(self):
        self.write(struct.pack("<h", 4096) * 5000)
        self.write(struct.pack("<h", -2048) * 5000, file="second.wav")
        song = project(startFrame=4097, pan=-1)
        song["tracks"].append({"id": "b", "file": "second.wav", "instrument": "wav",
                               "startFrame": 8191, "pan": -1})
        report, data = self.bounce(song)
        self.assertEqual([t["placedFrames"] for t in report["tracks"]], [5000, 5000])
        for pos, value in [(4096, 0), (4097, 4096), (8190, 4096), (8191, 2048),
                           (9096, 2048), (9097, -2048), (13190, -2048), (13191, 0)]:
            self.assertAlmostEqual(sample(data, pos), value*256, delta=1)
            self.assertEqual(sample(data, pos, 1), 0)
        song["tracks"][1]["solo"] = True
        report, data = self.bounce(song)
        self.assertFalse(report["tracks"][0]["active"])
        self.assertFalse(any(data[:8191*6]))
        self.assertAlmostEqual(sample(data, 8191), -2048*256, delta=1)
        song["tracks"][1]["mute"] = True
        self.assertFalse(any(self.bounce(song)[1]))

    def test_eq_and_room_decay_after_shifted_wav_eof(self):
        self.write(struct.pack("<h", 12_000))
        start = 16_383
        options = {"lowDb": 6, "highDb": -2, "send": .8, "pan": -1}
        _, dry_start = self.bounce(project(**options))
        report, delayed = self.bounce(project(startFrame=start, **options))
        self.assertEqual(report["tracks"][0]["placedFrames"], 1)
        self.assertEqual(delayed, bytes(start*6) + dry_start[:(FRAMES-start)*6])
        self.assertNotEqual(sample(delayed, start), 0)
        self.assertNotEqual(sample(delayed, start+1), 0)  # EQ state
        self.assertNotEqual(sample(delayed, start+2311, 1), 0)  # room reflection


if __name__ == "__main__":
    unittest.main()
