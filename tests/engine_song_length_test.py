"""Explicit longer clock and backward-compatibility checks.

STILLMIX_LONG_SONG=1 python3 -B -S -m unittest discover -s tests -p 'engine_song_length_test.py'
The opt-in renders full 64 and 128 s files, one at a time. No product overrides.
"""
from hashlib import sha256
import json
import os
from pathlib import Path
import struct
import tempfile
import unittest
import wave

from engine import render, validate_project
from engine.project import MAX_BARS, MAX_FRAMES, MAX_START_FRAME, MAX_TRIM_FRAME
from scripts import check_true_peak


def song(bars, bpm, positions):
    return {"name": "Clock", "bars": bars, "bpm": bpm, "masterDb": 0,
            "tracks": [{"instrument": "wav", "file": "marker.wav", "id": f"m{i}", "startFrame": t}
                       for i, t in enumerate(positions)]}


class SongLengthTests(unittest.TestCase):
    def test_engine_and_standalone_meter_share_the_physical_ceiling(self):
        self.assertEqual((MAX_BARS, MAX_FRAMES, MAX_START_FRAME), (64, 12_288_000, 12_287_999))
        self.assertEqual(check_true_peak.MAX_FRAMES, MAX_FRAMES)
        self.assertEqual(check_true_peak.RATE, 48000)
        self.assertEqual(MAX_START_FRAME + 1, MAX_BARS * 4 * 48_000)
        for bars in (1, 16, 17, 32, 64):
            track = validate_project(song(bars, 60, [0, MAX_START_FRAME]))["tracks"]
            self.assertNotIn("startFrame", track[0])
            self.assertEqual(track[1]["startFrame"], MAX_START_FRAME)
        for bars in (0, 65, True, 64., "64"):
            with self.subTest(bars=bars), self.assertRaises(ValueError):
                validate_project(song(bars, 60, [0]))

    def test_track_and_source_trim_limits_are_independent(self):
        self.assertEqual(MAX_TRIM_FRAME, 180 * 48_000)
        longest = song(64, 60, range(16))
        longest["tracks"][0]["trimOutFrame"] = MAX_TRIM_FRAME
        self.assertEqual(len(validate_project(longest)["tracks"]), 16)
        longest["tracks"][0]["trimOutFrame"] += 1
        for invalid in (longest, song(64, 60, range(17)), song(64, 60, [12_288_000])):
            with self.assertRaises(ValueError):
                validate_project(invalid)


if os.environ.get("STILLMIX_LONG_SONG") == "1":
    class FullClockTests(unittest.TestCase):
        def check_markers(self, bars, bpm, seconds, starts):
            words = (8192, -4096, -16384, 1024, 4096, 8192)
            n = 48_000 * seconds
            with tempfile.TemporaryDirectory() as d:
                root = Path(d)
                with wave.open(str(root / "marker.wav"), "wb") as src:
                    src.setparams((2, 2, 48000, 0, "NONE", ""))
                    src.writeframes(struct.pack("<hhhhhh", *words))
                target = root / "mix.wav"
                report = render(song(bars, bpm, starts), target, asset_root=root)
                self.assertEqual((report["frames"], report["duration"]), (n, seconds))
                self.assertEqual(report["tracks"][-1]["placedFrames"], 1)
                self.assertEqual(report["tracks"][-1]["trimmedFrames"], 2)
                self.assertEqual(target.stat().st_size, 44 + n * 6)
                with wave.open(str(target), "rb") as wav:
                    self.assertEqual((wav.getnchannels(), wav.getsampwidth(), wav.getframerate(),
                                      wav.getnframes()), (2, 3, 48_000, n))
                    for start in starts:
                        while wav.tell() < start:
                            count = min(8192, start-wav.tell())
                            self.assertEqual(wav.readframes(count), bytes(6 * count))
                        self.assertEqual(wav.tell(), start)
                        count = min(3, n-start)
                        data = wav.readframes(count)
                        self.assertEqual(len(data), count*6)
                        for i, expected in enumerate(words[:2*count]):
                            actual = int.from_bytes(data[i*3:i*3+3], "little", signed=True)
                            self.assertAlmostEqual(actual, expected*256, delta=1)
                    self.assertEqual(wav.tell(), n)
                    self.assertEqual(wav.readframes(1), b"")
                digest = sha256()
                with target.open("rb") as f:
                    for piece in iter(lambda: f.read(65536), b""):
                        digest.update(piece)
                return report, digest.hexdigest()

        def test_legacy_64s_identical_to_packaged_0111(self):
            report, checksum = self.check_markers(16, 60, 64, [0, 3_071_999])
            self.assertEqual(checksum, "4f2aa3ecf88f1a4cbc225a3e87a7942b9c7dc16728feb43de495fe06806744ca")
            raw = json.dumps(report, sort_keys=True, separators=(",", ":")).encode()
            self.assertEqual(sha256(raw).hexdigest(),
                             "934e414b92549bf0f7e2467e0beb13d33a63372c138ea921d941ff14309722ed")

        def test_64_bars_at_120_bpm_spans_old_limit_and_last_sample(self):
            report, _ = self.check_markers(64, 120, 128, [0, 3_071_999, 3_072_003, 6_143_999])
            active = [i for i, v in enumerate(report["peaks"]) if v]
            self.assertEqual(active, [0, 47, 48, 95])
            self.assertEqual(report["clippedSamples"], 0)
