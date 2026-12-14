"""WAV edge envelopes measured from the actual 48 kHz stereo PCM24 export."""
from copy import deepcopy
import math
import os
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch
import wave

from engine import pcm, render, validate_project
from engine.project import MAX_FADE_FRAMES

TOTAL = 57_600  # One 4/4 bar, 200 BPM.


def song(**changes):
    return {"name": "Fades", "bars": 1, "bpm": 200, "masterDb": 0, "tracks": [
        {"id": "wav1", "instrument": "wav", "file": "take.wav", **changes}]}


def sample(payload, frame, channel=0):
    offset = frame*6 + channel*3
    return int.from_bytes(payload[offset:offset+3], "little", signed=True)


def pair(left, right):
    return left.to_bytes(3, "little", signed=True) + right.to_bytes(3, "little", signed=True)


class FadeTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.number = 0

    def write(self, data, rate=48_000, channels=2, width=3, file="take.wav"):
        with wave.open(str(self.root / file), "wb") as w:
            w.setparams((channels, width, rate, 0, "NONE", ""))
            w.writeframes(data)

    def bounce(self, project):
        self.number += 1
        source = self.root / project["tracks"][0]["file"]
        before, raw = deepcopy(project), source.read_bytes()
        dest = self.root / f"export-{self.number}.wav"
        report = render(project, dest, asset_root=self.root)
        self.assertEqual(before, project)
        self.assertEqual(raw, source.read_bytes())
        with wave.open(str(dest), "rb") as w:
            self.assertEqual((w.getnframes(), w.getframerate(), w.getnchannels(), w.getsampwidth()),
                             (TOTAL, 48_000, 2, 3))
            self.assertEqual(report["clippedSamples"], 0)
            return report, w.readframes(TOTAL)

    def test_strict_integer_wav_only_and_omitted_zero(self):
        self.assertEqual(MAX_FADE_FRAMES, 48_000)
        for key in ("fadeInFrames", "fadeOutFrames"):
            self.assertEqual(validate_project(song(**{key: 0})), validate_project(song()))
            self.assertEqual(validate_project(song(**{key: 48_000}))["tracks"][0][key], 48_000)
            for value in (True, False, 0., .25, -1, 48_001, None, "24"):
                with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                    validate_project(song(**{key: value}))
            for value in (0, 1):
                synth = song(**{key: value}, instrument="piano")
                del synth["tracks"][0]["file"]
                with self.assertRaises(ValueError):
                    validate_project(synth)
                with self.assertRaises(ValueError):
                    validate_project({**song(), key: value})

    def test_zero_fades_preserve_report_and_audio_including_placement(self):
        for rate in (44_100, 48_000, 96_000):
            with self.subTest(rate=rate):
                self.write(pair(123456, -789012) * 71, rate)
                legacy = self.bounce(song(startFrame=8359))
                self.assertEqual(legacy, self.bounce(song(startFrame=8359, fadeInFrames=0, fadeOutFrames=0)))
                self.assertNotIn("fadeInFrames", legacy[0]["tracks"][0])
                self.assertNotIn("fadeOutFrames", legacy[0]["tracks"][0])

    def test_both_channels_exact_linear_edges_across_blocks_and_untouched_middle(self):
        count, start, level = 45_811, 8_209, (3_200_000, -2_200_000)
        self.write(pair(*level) * count)
        project = song(startFrame=start, fadeInFrames=15_000, fadeOutFrames=13_321)
        report, data = self.bounce(project)
        track = report["tracks"][0]
        self.assertEqual((track["fadeInFrames"], track["fadeOutFrames"]), (15_000, 13_321))
        self.assertEqual(track["placedFrames"], count)
        self.assertFalse(any(data[:6*(start+1)]))
        self.assertFalse(any(data[6*(start+count-1):]))
        for i in range(count):
            gain = min(1., i / 14999, (count - 1 - i) / 13320)
            for ch in (0, 1):
                self.assertAlmostEqual(sample(data, start+i, ch), level[ch] * gain, delta=1.51)
        with patch("engine.mixer._CHUNK", 733):
            self.assertEqual((report, data), self.bounce(project))

    def test_overlap_multiplies_and_one_frame_attenuates_the_endpoint(self):
        self.write(struct.pack("<h", 8192)*5, channels=1, width=2)
        for up, down, expected in (
            (48000, 6, (0., .1875, .25, .1875, 0.)),
            (1, 1, (0., 1., 1., 1., 0.)),
            (1, 0, (0., 1., 1., 1., 1.)),
            (0, 1, (1., 1., 1., 1., 0.)),
        ):
            with self.subTest(up=up, down=down):
                report, data = self.bounce(song(pan=-1, fadeInFrames=up, fadeOutFrames=down))
                track = report["tracks"][0]
                self.assertNotIn("placedFrames", track)  # No explicit start.
                self.assertEqual(track.get("fadeInFrames", 0), min(up, 5))
                self.assertEqual(track.get("fadeOutFrames", 0), min(down, 5))
                for i, gain in enumerate(expected):
                    self.assertAlmostEqual(sample(data, i), gain * (1 << 21), delta=1 if gain else 0)
                    self.assertEqual(sample(data, i, 1), 0)
                self.assertFalse(any(data[30:]))
        report, data = self.bounce(song(startFrame=TOTAL-1, fadeOutFrames=200))
        self.assertFalse(any(data))
        self.assertEqual(report["tracks"][0]["fadeOutFrames"], 1)
        self.assertNotIn("fadeInFrames", report["tracks"][0])

    def test_src_truncated_at_project_end_fades_after_conversion(self):
        placed, up = 11_445, 3300
        start = TOTAL - placed
        for rate in (44_100, 96_000):
            with self.subTest(rate=rate):
                keep = math.ceil(placed*rate / 48_000)
                count = keep + 200
                self.write(b"".join(struct.pack("<hh", round(9163*math.cos(997*math.tau*t/rate)),
                                                round(-6709*math.cos(6651*math.tau*t/rate)))
                                    for t in range(count)), rate=rate, width=2)
                project = song(startFrame=start, fadeInFrames=up, fadeOutFrames=48_000)
                with patch.dict(os.environ, STILLMIX_NUMPY="0"):
                    _, dry = self.bounce(song(startFrame=start))
                    with patch("engine.pcm.samples", wraps=pcm.samples) as reader:
                        report, data = self.bounce(project)
                    self.assertEqual(sum(call.args[-1] for call in reader.call_args_list), keep)
                track = report["tracks"][0]
                self.assertEqual((track["sourceFrames"], track["sourceSampleRate"]), (count, rate))
                self.assertEqual((track["placedFrames"], track["fadeOutFrames"]), (placed, placed))
                self.assertEqual(track["trimmedFrames"], math.ceil(count*48_000/rate)-placed)
                self.assertFalse(any(data[:(start + 1)*6]))
                self.assertFalse(any(data[-6:]))
                for i in range(placed):
                    gain = min(1., i / (up-1)) * (placed-1-i) / (placed-1)
                    for ch in (0, 1):
                        self.assertAlmostEqual(sample(data, start+i, ch), gain*sample(dry, start+i, ch),
                                               delta=3.01)  # Two independently dithered renders.
                with patch("engine.mixer._CHUNK", 601):
                    self.assertEqual((report, data), self.bounce(project))

    def test_effective_metadata_survives_muting_and_off_song_positions(self):
        self.write(pair(150000, -400000) * 10)
        for start, muted, length in ((TOTAL-4, True, 4), (TOTAL+500, False, 0)):
            with self.subTest(start=start), patch("engine.pcm.samples", side_effect=AssertionError("decoded")):
                report, data = self.bounce(song(startFrame=start, mute=muted, fadeInFrames=20, fadeOutFrames=2))
                track = report["tracks"][0]
                self.assertEqual(track["fadeInFrames"], length)
                self.assertEqual(track["fadeOutFrames"], min(2, length))
                self.assertEqual(track["placedFrames"], length)
                self.assertFalse(any(data))

    def test_eq_and_room_process_faded_dry_source_and_decay_after_end(self):
        self.write(struct.pack("<hhh", 9000, 12000, -7000), channels=1, width=2)
        self.write(struct.pack("<hhh", 0, 12000, 0), channels=1, width=2, file="reference.wav")
        opts = {"startFrame": 8191, "pan": -1, "lowDb": 6, "highDb": -2, "send": .75}
        _, reference = self.bounce(song(file="reference.wav", **opts))
        _, data = self.bounce(song(fadeInFrames=2, fadeOutFrames=2, **opts))
        self.assertEqual(reference, data)
        self.assertNotEqual(sample(data, 8194), 0)
        self.assertNotEqual(sample(data, 8192+2311, 1), 0)


if __name__ == "__main__":
    unittest.main()
