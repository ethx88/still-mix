"""Selection/fallback tests remain dependency-free; parity runs on explicit opt-in."""
import builtins
from importlib.util import find_spec
import io
import os
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch
import wave

from engine import render, resample


class EvaluatorPolicyTests(unittest.TestCase):
    def test_default_and_48k_do_not_request_optional_code(self):
        with patch.object(resample, "_optional", side_effect=AssertionError("unexpected import")):
            for flag in ("", "0", "yes", "true", "1 "):
                with patch.dict(os.environ, STILLMIX_NUMPY=flag):
                    self.assertEqual(resample.backend_name(44100), "stdlib")
                    self.assertEqual(resample.backend_name(96000), "stdlib")
            with patch.dict(os.environ, STILLMIX_NUMPY="1"):
                self.assertEqual(resample.backend_name(48000), "native")
                with self.assertRaises(ValueError):
                    resample.backend_name(32000)

    def test_missing_or_broken_optional_backend_falls_back(self):
        original = builtins.__import__
        for error in (ImportError, OSError, ArithmeticError):
            def unavailable(name, globals=None, locals=None, fromlist=(), level=0):
                if "_fir_numpy" in (fromlist or ()):
                    raise error("optional FIR unavailable")
                return original(name, globals, locals, fromlist, level)
            with self.subTest(error=error):
                resample._optional.cache_clear()
                try:
                    with patch.dict(os.environ, STILLMIX_NUMPY="1"), patch("builtins.__import__", unavailable):
                        self.assertEqual(resample.backend_name(44100), "stdlib")
                finally:
                    resample._optional.cache_clear()

    def test_failed_right_channel_reprocesses_both_with_scalar(self):
        pcm = struct.pack("<hh", -3012, 2900) * 808
        info = {"channels": 2, "frames": 808, "bits": 16, "sampleRate": 96000}
        def read():
            return list(resample.blocks(io.BytesIO(pcm), info, 1024, 128))
        with patch.object(resample, "_evaluator", return_value=None):
            expected = read()
        calls = []
        def broken(samples, first, count, origin):
            calls.append(first)
            if len(calls) == 2:
                raise FloatingPointError("simulated vector error")
            return [1.] * count
        with patch.object(resample, "_evaluator", return_value=broken):
            self.assertEqual(expected, read())
        self.assertEqual(calls, [0, 0])


if os.environ.get("STILLMIX_NUMPY") == "1" and find_spec("numpy") is not None:
    class OptionalEvaluatorTests(unittest.TestCase):
        def test_exact_silence_cancellation_stereo_and_late_dither(self):
            with tempfile.TemporaryDirectory() as d:
                root = Path(d)
                project = {"name": "Cross-check", "bpm": 200, "bars": 1, "masterDb": 0,
                           "tracks": [{"id": "tone", "instrument": "wav", "file": "input.wav"}]}
                for rate in (44100, 96000):
                    with self.subTest(rate=rate):
                        self.assertEqual(resample.backend_name(rate), "numpy")
                        # Long zero runs, equal-and-opposite near impulses around
                        # a phase-zero center, anti-correlated channels, then tone.
                        base = [0] * 17_000
                        base[11_760-2] = 9001
                        base[11_760+2] = -9001
                        base += [((i * 47) % 1023) - 511 for i in range(13000)]
                        with wave.open(str(root / "input.wav"), "wb") as w:
                            w.setparams((2, 2, rate, 0, "NONE", ""))
                            w.writeframes(b"".join(struct.pack("<hh", v, -v) for v in base))
                        def bounce(mode):
                            path = root / f"{rate}-{mode}.wav"
                            with patch.dict(os.environ, STILLMIX_NUMPY=mode):
                                report = render(project, path, asset_root=root)
                            return report, path.read_bytes()
                        self.assertEqual(bounce("0"), bounce("1"))


if __name__ == "__main__":
    unittest.main()
