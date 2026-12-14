"""Independent PCM waveform, duration and filter checks. No external decoder."""
from hashlib import sha256
import io
import json
import math
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch
import wave

from engine import render, inspect_wav
from engine.resample import blocks, frame_count


def song(file):
    return {"name": "Baseline", "bars": 1, "bpm": 200, "masterDb": 0,
            "tracks": [{"id": "old", "instrument": "wav", "file": file}]}


def length(n, rate):
    # Independent expression for the number of timestamps before source EOF.
    return 1 + ((n * 48_000 - 1) // rate)


def rms(xs):
    return math.sqrt(math.fsum(v * v for v in xs) / len(xs))


def tone(hz, t, phase=0):
    return math.sin(math.tau * hz * t + phase)


def signal(t, rate):
    left = .19 * tone(997, t) + .31 * tone(20_000, t, .25)
    if rate == 44_100:
        right = .29 * tone(8500, t, .3) + .2 * tone(55, t, .2)
    else:  # Would alias to 23.9, 16 and 5 kHz under simple decimation.
        right = .2 * (tone(24_100, t) + tone(32_000, t, .35) + tone(43_000, t, .2))
    return left, right


class ConversionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.source = self.root / "old.wav"
        self.counter = 0

    def write(self, rate, channels, width, data):
        with wave.open(str(self.source), "wb") as w:
            w.setparams((channels, width, rate, 0, "NONE", ""))
            w.writeframes(data)

    def render(self, project=None):
        self.counter += 1
        dest = self.root / f"out{self.counter}.wav"
        before = self.source.read_bytes()
        report = render(project or song(self.source.name), dest, asset_root=self.root)
        self.assertEqual(before, self.source.read_bytes())
        with wave.open(str(dest), "rb") as w:
            self.assertEqual((w.getframerate(), w.getsampwidth(), w.getnchannels(), w.getnframes()),
                             (48_000, 3, 2, report["frames"]))
            return report, w.readframes(report["frames"]), dest

    def test_unchanged_48k_file_and_report_from_010(self):
        self.write(48000, 2, 2, b"".join(struct.pack("<hh", (17*i) % 20000 - 10000, (3*i) % 8000 - 4000)
                                         for i in range(19211)))
        report, _, path = self.render()
        # Baseline captured from the unmodified engine before conversion was added.
        self.assertEqual(sha256(path.read_bytes()).hexdigest(),
                         "db9837130138e0e07d9f4df96b364b6039da0106450301c4783edb0f76699fe8")
        self.assertEqual(sha256(json.dumps(report, sort_keys=True, separators=(",", ":")).encode()).hexdigest(),
                         "6aa82068ef392dc45a770cc8c502826560ec1b241e0a9ec160711a378e88a319")

    def test_pcm24_tones_stereo_passband_and_rejection(self):
        for rate in (44_100, 96_000):
            with self.subTest(rate=rate):
                count = rate // 2 + 13  # Deliberately not an integer number of output frames.
                source = b"".join(struct.pack("<ii", *(round(v * 2**31) for v in signal(i/rate, rate)))
                                  for i in range(count))
                self.write(rate, 2, 4, source)
                meta = inspect_wav(self.source.name, asset_root=self.root)
                self.assertEqual((meta["sampleRate"], meta["frames"]), (rate, count))
                report, pcm, _ = self.render()
                track = report["tracks"][0]
                n = length(count, rate)
                self.assertEqual(report["frames"], 57600)
                self.assertEqual((track["sourceSampleRate"], track["sourceFrames"]), (rate, count))
                self.assertEqual((track["convertedFrames"], track["paddedFrames"], track["trimmedFrames"]),
                                 (n, 57_600 - n, 0))
                self.assertEqual(report["reductionDb"], 0)
                self.assertFalse(any(pcm[6*n:]))
                # Compare decoded, dithered PCM to analytic tones at 48 kHz.
                # Exclude the first/last 5 ms of a zero-extended finite signal.
                measured = [int.from_bytes(pcm[j:j+3], "little", signed=True) / 2**23
                            for j in range(6 * 240, 6 * (n - 240), 3)]
                reference = list(zip(*(signal(i/48_000, rate) for i in range(240, n - 240))))
                for ch in (0, 1):
                    actual, expected = measured[ch::2], reference[ch]
                    if ch == 1 and rate == 96_000:
                        # RMS relative to all three out-of-band tones at their source rate.
                        ref = rms([signal(i / rate, rate)[1] for i in range(240, count - 240)])
                        residual = 20 * math.log10(rms(actual) / ref)
                    else:
                        gain = 20 * math.log10(rms(actual) / rms(expected))
                        residual = 20 * math.log10(rms([x-y for x, y in zip(actual, expected)]) / rms(expected))
                        self.assertLess(abs(gain), .001)
                    self.assertLess(residual, -100., (rate, ch, residual))
                # Change render block boundaries. Phase, dither and metadata must not change.
                with patch("engine.mixer._CHUNK", 977):
                    self.assertEqual((report, pcm), self.render()[:2])

    def test_mono_short_sources_odd_lengths_and_continuous_phase(self):
        for rate in (44100, 96000):
            for count in (1, 2, 3, 146, 147, 148, 171, 8191, 8192, 8193):
                with self.subTest(rate=rate, count=count):
                    src = b"".join(struct.pack("<h", i % 1000 - 500) for i in range(count))
                    info = {"channels": 1, "bits": 16, "sampleRate": rate, "frames": count}
                    n = length(count, rate)
                    def read(chunk):
                        stream = io.BytesIO(src)
                        out = []
                        for left, right in blocks(stream, info, n+13, chunk):
                            self.assertIsNone(right)
                            out.extend(left)
                        self.assertEqual(len(out), n + 13)
                        self.assertEqual(stream.tell(), count * 2)
                        self.assertEqual(out[n:], [0.] * 13)
                        return out
                    self.assertEqual(read(n + 13), read(137))
                    self.assertEqual(frame_count(count, rate), n)

    def test_trimming_never_reads_beyond_the_project(self):
        for rate in (44_100, 96_000):
            with self.subTest(rate=rate):
                n = 57_600
                keep = math.ceil(n * rate / 48_000)
                # Any look-ahead beyond project time would leak the impulse into the end.
                self.write(rate, 1, 3, bytes(keep * 3) + (5000000).to_bytes(3, "little") + bytes(3 * 201))
                report, data, _ = self.render()
                self.assertFalse(any(data))
                t = report["tracks"][0]
                self.assertEqual(t["trimmedFrames"], length(keep + 202, rate) - n)
                self.assertEqual(t["paddedFrames"], 0)
                p = song(self.source.name)
                p["tracks"][0]["mute"] = True
                with patch("engine.pcm.samples", side_effect=AssertionError("muted source decoded")):
                    muted, data, _ = self.render(p)
                self.assertFalse(any(data))
                self.assertEqual(muted["tracks"][0]["convertedFrames"], t["convertedFrames"])

    def test_unsupported_rates_rejected_for_inspect_and_render(self):
        for rate in (22050, 32000, 44099, 48001, 88200, 192000):
            with self.subTest(rate=rate):
                self.write(rate, 1, 2, bytes(20))
                with self.assertRaises(ValueError):
                    inspect_wav(self.source.name, asset_root=self.root)
                with self.assertRaises(ValueError):
                    self.render()
        self.assertEqual(list(self.root.iterdir()), [self.source])


if __name__ == "__main__":
    unittest.main()
