"""Measure the fixed master preset on actual stereo PCM, independently of the DSP."""
from copy import deepcopy
import math
from pathlib import Path
import struct
import tempfile
from threading import Event
import unittest
from unittest.mock import patch
import wave

from engine import mixer, render, validate_project
from engine._master_comp import _reduction

RATE = 48_000
N = 57_600  # One 4/4 bar at 200 BPM.
FIELD = "masterCompReductionDb"


def song(**fields):
    return {"name": "Dynamics", "bars": 1, "bpm": 200, "masterDb": 0,
            "tracks": [{"id": "pair", "instrument": "wav", "file": "pair.wav"}], **fields}


def pair(x, y):
    return struct.pack("<hh", x, y)


def signed(data, index, channel):
    byte = 6 * index + 3 * channel
    return int.from_bytes(data[byte:byte+3], "little", signed=True)


class MasterCompTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.count = 0

    def source(self, data):
        with wave.open(str(self.root / "pair.wav"), "wb") as f:
            f.setparams((2, 2, RATE, 0, "NONE", ""))
            f.writeframes(data)

    def bounce(self, project):
        self.count += 1
        path = self.root / f"output{self.count}.wav"
        original = deepcopy(project)
        report = render(project, path, asset_root=self.root)
        self.assertEqual(project, original)
        with wave.open(str(path), "rb") as f:
            self.assertEqual((f.getframerate(), f.getnframes(), f.getnchannels(), f.getsampwidth()),
                             (RATE, N, 2, 3))
            data = f.readframes(N)
            self.assertEqual(len(data), 6*N)
        self.assertEqual(report["clippedSamples"], 0)
        return report, data

    def test_strict_master_only_flag_and_exact_bypass(self):
        self.assertEqual(validate_project(song()), validate_project(song(masterComp=False)))
        self.assertNotIn("masterComp", validate_project(song(masterComp=False)))
        self.assertIs(validate_project(song(masterComp=True))["masterComp"], True)
        for invalid in (1, 0, None, -1, 1., "true", {}, []):
            with self.subTest(value=invalid), self.assertRaises(ValueError):
                validate_project(song(masterComp=invalid))
        track_setting = song()
        track_setting["tracks"][0]["masterComp"] = False
        with self.assertRaises(ValueError):
            validate_project(track_setting)
        self.source(pair(-24000, 7000) * 23001)
        with patch.object(mixer, "MasterCompressor", side_effect=AssertionError("not bypassed")):
            dry = self.bounce(song())
            self.assertEqual(self.bounce(song(masterComp=False)), dry)
        self.assertNotIn(FIELD, dry[0])
        self.assertEqual((self.root / "output1.wav").read_bytes(), (self.root / "output2.wav").read_bytes())

    def test_knee_value_and_slope(self):
        def curve(db):
            return _reduction(10**(db/20))
        for level, expected in [(-40, 0), (-17, 0), (-14, .375), (-11, 1.5), (-6, 4), (0, 7)]:
            self.assertAlmostEqual(curve(level), expected)
        delta = .00001
        for level, slope in [(-17, 0), (-11, .5)]:
            for step in (-delta, delta):
                self.assertAlmostEqual((curve(level+step)-curve(level))/step, slope, places=5)

    def test_silent_or_quiet_audio_unchanged_until_master_fader_drives_detector(self):
        self.source(pair(8192, -4096) * N)
        for option in ({"masterDb": -9}, {"tracks": [{**song()["tracks"][0], "mute": True}]}):
            dry = self.bounce(song(**option))
            report, data = self.bounce(song(masterComp=True, **option))
            self.assertEqual(report.pop(FIELD), 0)
            self.assertEqual((report, data), dry)
        report, data = self.bounce(song(masterDb=6, masterComp=True))
        target = (20*math.log10(.25) + 6 + 14) / 2  # Upper side, 2:1 ratio.
        self.assertAlmostEqual(report[FIELD], target, places=5)
        self.assertAlmostEqual(signed(data, N-1, 0), 2**21 * 10**((6-target)/20), delta=1.5)

    def test_step_timing_link_and_release_preserve_sign_and_stereo_ratio(self):
        # Durations align with 240-frame peak windows, not 8192-frame blocks.
        start, stop = 9600, 28800
        level = (20*math.log10(.5) + 14) / 2
        for loud, quiet in [((16384, -4096), (1024, -256)), ((-4096, 16384), (-256, 1024))]:
            self.source(bytes(4*start) + pair(*loud)*(stop-start) + pair(*quiet)*(N-stop))
            report, data = self.bounce(song(masterComp=True))
            self.assertEqual(data[:6*start], bytes(6*start))
            self.assertEqual(report["reductionDb"], 0.)
            self.assertAlmostEqual(report[FIELD], level, places=5)
            for t in (start, start+575, 16384, stop-1, stop, stop+239, stop+240, stop+5039, N-1):
                # 12 ms attack, a full previous window held here, 100 ms release.
                attack = min(t+1, stop+240) - start
                release = max(0, t+1 - (stop+240))
                reduction = level*(1-math.exp(-attack/576))*math.exp(-release/4800)
                signal = loud if t < stop else quiet
                for ch in (0, 1):
                    expected = 256 * signal[ch] * 10**(-reduction/20)
                    self.assertAlmostEqual(signed(data, t, ch), expected, delta=1.5)

    def test_isolated_impulse_keeps_its_frame_and_still_needs_protection(self):
        index = 8191
        self.source(bytes(4*index) + pair(16384, -8192))
        report, data = self.bounce(song(masterComp=True, masterDb=12))
        self.assertEqual(data[:6*index], bytes(6*index))
        self.assertEqual(data[6*(index+1):], bytes(6*(N-index-1)))
        peak = 20*math.log10(.5)+12
        expected = peak - (peak+14)/2*(1-math.exp(-1/576))
        self.assertAlmostEqual(report["prePeakDb"], expected, places=5)
        self.assertAlmostEqual(report["reductionDb"], expected + 1, places=5)
        self.assertGreater(report[FIELD], 0.)
        self.assertGreater(report["overSamples"], 0)
        self.assertAlmostEqual(signed(data, index, 0), 2**23 * 10**(-1/20), delta=1.5)
        self.assertAlmostEqual(signed(data, index, 1), -2**22 * 10**(-1/20), delta=1.5)

    def test_room_return_crosses_threshold_and_odd_chunks_are_identical(self):
        self.source(pair(4096, 4096) * 31337)
        project = song(masterComp=True)
        self.assertEqual(self.bounce(project)[0][FIELD], 0.)
        project["tracks"][0].update(send=1., startFrame=711)
        normal = self.bounce(project)
        self.assertGreater(normal[0][FIELD], .01)
        with patch.object(mixer, "_CHUNK", 977):
            self.assertEqual(self.bounce(project), normal)
        self.assertEqual(self.bounce(project), normal)  # No compressor history retained.

    def test_stop_after_compressed_block_does_not_publish(self):
        self.source(pair(16384, -4096) * N)
        stop = Event()
        apply = mixer.MasterCompressor.apply
        sizes = []

        def interrupt(comp, left, right, master):
            apply(comp, left, right, master)
            sizes.append(len(left))
            stop.set()

        before = (self.root / "pair.wav").read_bytes()
        with patch.object(mixer.MasterCompressor, "apply", interrupt), self.assertRaises(mixer.RenderCancelled):
            render(song(masterComp=True), self.root / "new.wav", asset_root=self.root, cancel=stop.is_set)
        self.assertEqual(sizes, [mixer._CHUNK])
        self.assertEqual(list(self.root.iterdir()), [self.root / "pair.wav"])
        self.assertEqual((self.root / "pair.wav").read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
