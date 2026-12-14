"""Portable validation plus explicitly enabled real FFmpeg + HTTP fixtures.

STILLMIX_CHECK_TRUE_PEAK=1 python3 -B -S tests/true_peak_cli_test.py -v
"""
import io
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import wave

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import check_true_peak as check


def make_wav(raw, width=3, channels=2, rate=48_000):
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setparams((channels, width, rate, 0, "NONE", ""))
        wav.writeframes(raw)
    return buffer.getvalue()


def invoke(path, search):
    cmd = [sys.executable, "-B", "-S", str(ROOT / "scripts/check_true_peak.py"), str(path)]
    proc = subprocess.run(cmd, cwd=path.parent, env={"PATH": search}, stdin=subprocess.DEVNULL,
                          text=True, capture_output=True, timeout=30)
    assert not proc.stderr and path.name not in proc.stdout
    return proc.returncode, json.loads(proc.stdout)


class PeakCliTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.file = self.root / "Stillmix-export-r1-abcdef123456.wav"
        # Left absolute peak 1/2, right 1/4.
        self.payload = make_wav(bytes.fromhex("0000c0000020") * 10_001)
        self.file.write_bytes(self.payload)

    def test_signed_peak_across_channels_including_negative_rail_and_silence(self):
        self.assertEqual(check.sample_peak(io.BytesIO(self.payload), len(self.payload)), (10001, -6.0206))
        for tail, peak in [(bytes(6), None), (bytes.fromhex("000000000080"), 0.)]:
            data = make_wav(bytes(8192*6) + tail)
            self.assertEqual(check.sample_peak(io.BytesIO(data), len(data)), (8193, peak))

    def test_unavailable_cli_returns_sample_only_with_nonzero_status(self):
        code, result = invoke(self.file, "")
        self.assertEqual((code, result["status"]), (3, "unavailable"))
        self.assertIsNone(result["estimatedTruePeakDbtp"])
        self.assertEqual(result["samplePeakDbfs"], -6.0206)
        self.assertEqual(self.file.read_bytes(), self.payload)
        self.assertEqual(list(self.root.iterdir()), [self.file])

    def test_ignore_nonstandard_path_including_current_directory(self):
        with patch.dict(os.environ, PATH=f".:{self.root}"):
            self.assertIsNone(check.trusted_ffmpeg())

    def test_noncanonical_and_oversized_files_rejected_before_meter(self):
        wrong = (b"", make_wav(b""), self.payload[:-6], self.payload + bytes(6),
                 self.payload.replace(b"data", b"junk", 1), make_wav(bytes(12), width=2),
                 make_wav(bytes(12), channels=1), make_wav(bytes(12), rate=44_100))
        with patch.object(check, "estimate", side_effect=AssertionError("meter should not run")):
            for data in wrong:
                with self.subTest(size=len(data)), self.assertRaises(ValueError):
                    self.file.write_bytes(data)
                    check.check(self.file)
            with self.file.open("wb") as f:
                f.truncate(44 + 6 * (256 * 48_000 + 1))
            with self.assertRaisesRegex(ValueError, "256 giây"):
                check.check(self.file)
        code, result = invoke(self.file, "")
        self.assertEqual((code, result["status"]), (2, "invalid"))

    def test_special_files_and_nonwav_paths_rejected(self):
        (self.root / "alias.wav").symlink_to(self.file)
        (self.root / "dir.wav").mkdir()
        os.mkfifo(self.root / "pipe.wav")
        (self.root / "wrong.bin").write_bytes(self.payload)
        for name in ("alias.wav", "dir.wav", "pipe.wav", "wrong.bin"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                check.check(self.root / name)

    def test_replacement_during_sample_scan_or_estimation_rejected(self):
        original = check.sample_peak
        def replace():
            swap = self.root / "replacement.wav"
            swap.write_bytes(self.payload)
            os.replace(swap, self.file)
        def replace_after_scan(f, size):
            result = original(f, size)
            replace()
            return result
        with patch.object(check, "sample_peak", replace_after_scan), \
             patch.object(check, "estimate", side_effect=AssertionError("replaced input")), \
             self.assertRaises(ValueError):
            check.check(self.file)
        def replace_during_meter(f, frames, sample):
            self.assertTrue(os.path.samestat(os.fstat(f.fileno()), self.file.stat()))
            replace()
            return -5.
        with patch.object(check, "estimate", replace_during_meter), self.assertRaises(ValueError):
            check.check(self.file)

    def test_summary_parser_rejects_absent_ambiguous_and_inconsistent_estimates(self):
        section = "Summary:\n  True peak:\n    Peak: "
        self.assertEqual(check.parse_peak(section + "+2.0 dBTP", -1), 2.)
        self.assertIsNone(check.parse_peak(section + "-inf dBFS", None))
        for invalid in ("", "Summary: Sample peak: Peak: -3.0 dBFS", section + "-inf dBFS",
                        section + "-8.0 dBFS", section + "1.0 dBFS" + section + "2.0 dBFS"):
            with self.subTest(invalid=invalid), self.assertRaises(check.Unavailable):
                check.parse_peak(invalid, -1.)

    def test_rounded_zero_is_explicitly_uncertain(self):
        with patch.object(check, "trusted_ffmpeg", return_value=Path("/not-run")), \
             patch.object(check, "meter_log", return_value="Summary: True peak: Peak: -0.0 dBFS"):
            code, result = check.check(self.file)
        self.assertEqual((code, result["status"], result["estimatedTruePeakDbtp"]), (0, "near_zero", 0.))
        self.assertIn("Chưa xác định", result["message"])

    def test_failed_unsupported_and_timed_out_meter_is_not_a_pass(self):
        for error in (FileNotFoundError(), subprocess.TimeoutExpired("ffmpeg", 15),
                      check.Unavailable("Unsupported")):
            with self.subTest(error=error), patch.object(check, "trusted_ffmpeg", return_value=Path("/not-run")), \
                 patch.object(check, "meter_log", side_effect=error):
                code, result = check.check(self.file)
                self.assertEqual((code, result["status"]), (3, "unavailable"))
                self.assertEqual(result["samplePeakDbfs"], -6.0206)
                self.assertIsNone(result["estimatedTruePeakDbtp"])


if os.environ.get("STILLMIX_CHECK_TRUE_PEAK") == "1":
    class InstalledMeterTests(unittest.TestCase):
        def test_real_http_exports_and_cli(self):
            from service_truepeak_probe import source_wav, flat_mix
            self.assertIsNotNone(check.trusted_ffmpeg(), "A trusted FFmpeg with ebur128 is required")
            cases = [(-1., 1, "above_zero", 2.), (-10., 0, "measured", -7.),
                     (-10*math.log10(2), 0, "near_zero", 0.), (-200., 0, "silence", None)]
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "Stillmix-export-r1-123456abcdef.wav"
                for level, expected, status, tp in cases:
                    with self.subTest(dbfs=level):
                        _, saved, _ = flat_mix(source_wav(level))
                        path.write_bytes(saved)
                        code, result = invoke(path, os.environ["PATH"])
                        self.assertEqual((code, result["status"]), (expected, status))
                        if tp is None:
                            self.assertIsNone(result["samplePeakDbfs"])
                            self.assertIsNone(result["estimatedTruePeakDbtp"])
                        else:
                            self.assertAlmostEqual(result["samplePeakDbfs"], level, delta=.00002)
                            self.assertAlmostEqual(result["estimatedTruePeakDbtp"], tp, delta=.15)
                        self.assertEqual(path.read_bytes(), saved)
                        self.assertEqual(list(path.parent.iterdir()), [path])


if __name__ == "__main__":
    unittest.main()
