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


class ScalarSilenceTests(unittest.TestCase):
    def test_absolute_support_across_silent_blocks_cuts_and_channels(self):
        # Independent absolute coordinates with explicit zero extension;
        # count complete buffered support, including preceding FIR overlap.
        first, chunk, frames = 37, 431, 6 * 431 + 13
        end = first + frames
        for rate in (44100, 96000):
            for channels, bits in ((1, 16), (2, 24), (2, 32)):
                for isolate in (False, True):
                    with self.subTest(rate=rate, channels=channels, bits=bits, isolate=isolate):
                        step, phases, rows = resample._kernel(rate)
                        center = lambda n: n * rate // 48000
                        ceil = lambda n: (n * rate + 47999) // 48000
                        available = ceil(end)
                        size = available + 31
                        lower = ceil(first) if isolate else 0
                        words = [[0] * size for _ in range(channels)]
                        # Nonzero beyond the next output block still contributes
                        # through the lookahead, and later blocks need the overlap.
                        words[0][ceil(first)-1] = -4411
                        words[0][ceil(first)] = 12029
                        words[0][center(first+chunk-1)+103] = -8191
                        words[-1][center(first+4*chunk+7)] = -2907
                        words[-1][available-1] = 8123
                        words[-1][available] = 10001  # Excluded right context.
                        raw = b"".join((words[c][i] << (bits - 16)).to_bytes(bits//8, "little", signed=True)
                                       for i in range(size) for c in range(channels))
                        info = dict(sampleRate=rate, channels=channels, bits=bits, frames=size)
                        reference = [[] for _ in range(channels)]
                        original_dot = resample._dot
                        for n in range(first, end):
                            middle, phase = divmod(n * step, phases)
                            for c in range(channels):
                                window = [words[c][j] / 32768 if lower <= j < available else 0.
                                          for j in range(middle-104, middle+105)]
                                reference[c].append(original_dot(rows[phase], window))
                        calls = 0
                        origin = center(first) - 104
                        for pos in range(first, end, chunk):
                            count = min(chunk, end-pos)
                            needed = center(pos+count-1) + 105
                            live = sum(any(words[c][max(0, lower, origin):min(available, needed)])
                                       for c in range(channels))
                            calls += count * live
                            origin = needed - 209
                        self.assertLess(calls, frames * channels)
                        stream = io.BytesIO(raw)
                        with patch.object(resample, "_evaluator", return_value=None), \
                             patch.object(resample, "_dot", wraps=original_dot) as dot:
                            blocks = list(resample.blocks(stream, info, frames, chunk,
                                                         first_output=first, isolate_start=isolate))
                            self.assertEqual(dot.call_count, calls)
                        self.assertEqual(stream.tell(), available * channels * (bits//8))
                        for c in range(channels):
                            actual = [v for block in blocks for v in block[c]]
                            self.assertEqual(struct.pack(f"<{frames}d", *actual),
                                             struct.pack(f"<{frames}d", *reference[c]))

    def test_silent_source_is_read_and_truncation_is_not_hidden(self):
        for rate in (44100, 96000):
            with self.subTest(rate=rate):
                info = dict(sampleRate=rate, channels=2, bits=24, frames=5177)
                pcm_bytes = bytes(info["frames"] * 6)
                frames = resample.frame_count(info["frames"], rate) + 13
                stream = io.BytesIO(pcm_bytes)
                with patch.object(resample, "_evaluator", return_value=None), \
                     patch.object(resample, "_dot", side_effect=AssertionError("silent dot")):
                    blocks = list(resample.blocks(stream, info, frames, 431))
                    self.assertEqual(stream.tell(), len(pcm_bytes))
                    self.assertEqual(sum(len(left) for left, _ in blocks), frames)
                    self.assertTrue(all(not any(left) and not any(right) for left, right in blocks))
                    with self.assertRaisesRegex(ValueError, "truncated"):
                        list(resample.blocks(io.BytesIO(pcm_bytes[:-1]), info, frames, 431))

    def test_failed_optional_right_discards_partial_silent_left(self):
        # A backend may fill left then fail on right; silent scalar support
        # must not leave the previously written (invalid) left result behind.
        info = dict(sampleRate=96000, channels=2, bits=16, frames=1901)
        raw = struct.pack("<hh", 0, -1001) * info["frames"]
        def read():
            return list(resample.blocks(io.BytesIO(raw), info, 1000, 431))
        with patch.object(resample, "_evaluator", return_value=None):
            expected = read()
        calls = []
        def broken(samples, first, count, origin):
            calls.append(first)
            if len(calls) == 2:
                raise ArithmeticError("right failure")
            return [42.] * count
        with patch.object(resample, "_evaluator", return_value=broken):
            self.assertEqual(read(), expected)
        self.assertEqual(calls, [0, 0])
        self.assertTrue(all(not any(x) for x, _ in expected))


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
