"""WAV trims are source-clock boundaries, independent of arrangement placement."""
from array import array
from copy import deepcopy
import io
import math
import os
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch
import wave

from engine import pcm, render, resample, validate_project
from engine.project import MAX_TRIM_FRAME

RATES = (44_100, 48_000, 96_000)
TOTAL = 57_600


def boundary(frame, rate):
    return (frame * rate + 47_999) // 48_000


def song(**edits):
    return {"name": "Source clock", "bpm": 200, "bars": 1, "masterDb": 0, "tracks": [
        {"id": "src", "instrument": "wav", "file": "src.wav", **edits}]}


def sample(raw, pos, channel=0):
    i = pos * 6 + channel * 3
    return int.from_bytes(raw[i:i+3], "little", signed=True)


class TrimTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.number = 0

    def write(self, data, rate, channels=1, width=2, name="src.wav", skip=0):
        # Sparse prefix for late seeks; only the generated tail occupies disk.
        align = width * channels
        count = skip * align + len(data)
        with (self.root / name).open("wb") as stream:
            stream.write(struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", count+36, b"WAVE", b"fmt ",
                                     16, 1, channels, rate, rate*align, align, width*8, b"data", count))
            stream.seek(skip * align, os.SEEK_CUR)
            stream.write(data)

    def bounce(self, project, allowed=None):
        """Observe absolute native PCM frame positions requested by the decoder."""
        self.number += 1
        output = self.root / f"{self.number}.wav"
        before = deepcopy(project)
        source = self.root / project["tracks"][0]["file"]
        original = source.stat()
        reads = []
        read = pcm.samples
        def trace(stream, channels, bits, count):
            offset = stream.tell() - 44
            align = channels * (bits // 8)
            self.assertEqual(offset % align, 0)
            if count:
                reads.append((offset // align, count))
            return read(stream, channels, bits, count)
        with patch("engine.pcm.samples", trace):
            result = render(project, output, asset_root=self.root)
        self.assertEqual(before, project)
        self.assertEqual(source.stat().st_mtime_ns, original.st_mtime_ns)
        self.assertEqual(source.stat().st_size, original.st_size)
        if allowed is not None:
            cursor, stop = allowed
            for position, count in reads:
                self.assertEqual(position, cursor)
                self.assertLessEqual(count, 8192*2 + 104)
                cursor += count
            self.assertEqual(cursor, stop)
        with wave.open(str(output), "rb") as w:
            self.assertEqual((w.getframerate(), w.getnframes(), w.getsampwidth(), w.getnchannels()),
                             (48_000, TOTAL, 3, 2))
            return result, w.readframes(TOTAL)

    def test_integer_exclusive_boundaries_zero_reset_and_wav_only(self):
        self.assertEqual(MAX_TRIM_FRAME, 8_640_000)
        self.assertEqual(validate_project(song()), validate_project(song(trimInFrame=0, trimOutFrame=0)))
        for low, high in ((0, 1), (1, 0), (8_639_999, 8_640_000), (8_640_000, 0)):
            track = validate_project(song(trimInFrame=low, trimOutFrame=high))["tracks"][0]
            self.assertEqual((track.get("trimInFrame", 0), track.get("trimOutFrame", 0)), (low, high))
        for low, high in ((3, 3), (4, 3), (8_640_000, 8_640_000)):
            with self.assertRaises(ValueError):
                validate_project(song(trimInFrame=low, trimOutFrame=high))
        for key in ("trimInFrame", "trimOutFrame"):
            for invalid in (-1, MAX_TRIM_FRAME+1, .5, 0., False, True, None, "1"):
                with self.subTest(key=key, value=invalid), self.assertRaises(ValueError):
                    validate_project(song(**{key: invalid}))
            for value in (0, 1):
                synth = song(**{key: value, "instrument": "drums"})
                del synth["tracks"][0]["file"]
                with self.assertRaises(ValueError):
                    validate_project(synth)
                with self.assertRaises(ValueError):
                    validate_project({**song(), key: value})
        with self.assertRaises(ValueError):
            next(resample.blocks(io.BytesIO(), {}, 1, 1, isolate_start=1))

    def test_default_and_explicit_zero_byte_and_report_parity(self):
        for rate in RATES:
            self.write(struct.pack("<h", 2100)*97, rate)
            opts = {"startFrame": 8193, "fadeInFrames": 7, "fadeOutFrames": 21}
            a = self.bounce(song(**opts))
            self.assertEqual(a, self.bounce(song(**opts, trimInFrame=0, trimOutFrame=0)))
            self.assertFalse({"trimInFrame", "trimOutFrame"} & a[0]["tracks"][0].keys())

    def test_48k_matches_physical_slice_including_edge_fades_and_effect_tails(self):
        first, end, start = 237, 8593, 8191
        count = end + 211
        for width, channels in ((2, 1), (3, 2), (4, 2)):
            with self.subTest(width=width, channels=channels):
                align = width*channels
                values = b"".join((((i*173 + ch*547) % 12001 - 6000) << (8*(width-2)))
                                  .to_bytes(width, "little", signed=True)
                                  for i in range(count) for ch in range(channels))
                self.write(values, 48_000, channels, width)
                self.write(values[first*align:end*align], 48_000, channels, width, "cut.wav")
                opts = {"startFrame": start, "fadeInFrames": 71, "fadeOutFrames": 12,
                        "lowDb": 4, "highDb": -1, "send": .8, "pan": -.31}
                ref = self.bounce(song(file="cut.wav", **opts))[1]
                report, data = self.bounce(song(trimInFrame=first, trimOutFrame=end, **opts), (first, end))
                self.assertEqual(data, ref)
                self.assertFalse(any(data[:6*(start+1)]))
                self.assertTrue(any(data[6*(start+end-first):]))  # EQ and room ring out.
                info = report["tracks"][0]
                self.assertEqual((info["trimInFrame"], info["trimOutFrame"], info["startFrame"]),
                                 (first, end, start))
                self.assertEqual(info["placedFrames"], end-first)
                self.assertEqual(info["paddedFrames"], TOTAL-(end-first))
                self.assertEqual(info["trimmedFrames"], count-(end-first))

    def test_outside_markers_cannot_feed_left_or_right_filter_edges(self):
        first, keep = 1001, 991
        for rate in RATES:
            begin, stop = boundary(first, rate), boundary(first+keep, rate)
            payload = bytearray(2*(stop+110))
            struct.pack_into("<h", payload, (begin-1)*2, 20000)
            struct.pack_into("<h", payload, stop*2, -20000)
            self.write(payload, rate)
            for start, out in ((73, first+keep), (TOTAL-keep, first+keep+37)):
                with self.subTest(rate=rate, start=start):
                    p = song(startFrame=start, trimInFrame=first, trimOutFrame=out, send=.91,
                             lowDb=3, fadeOutFrames=3500)
                    report, data = self.bounce(p, (begin, stop))
                    self.assertFalse(any(data))
                    t = report["tracks"][0]
                    self.assertEqual((t["placedFrames"], t["fadeOutFrames"]), (keep, keep))
                    self.assertEqual(t["trimOutFrame"], out)

    def test_src_absolute_phase_matches_zeroed_full_clock_reference(self):
        first, n, start = 1001, 9517, 9301
        for rate in (44_100, 96_000):
            with self.subTest(rate=rate):
                begin, stop = boundary(first, rate), boundary(first+n, rate)
                source = b"".join(struct.pack("<hh", round(8000*math.cos(1777*math.tau*i/rate)),
                                              round(-6000*math.cos(2311*math.tau*i/rate)))
                                  for i in range(stop+137))
                info = {"channels": 2, "bits": 16, "sampleRate": rate, "frames": stop+137}
                def planar(stream, count, **kwargs):
                    a, b = array("d"), array("d")
                    for x, y in resample.blocks(stream, info, count, 433, **kwargs):
                        a.extend(x)
                        b.extend(y)
                    return a, b
                reference = planar(io.BytesIO(bytes(begin*4) + source[4*begin:]), first+n)
                actual = planar(io.BytesIO(source), n, first_output=first, isolate_start=True)
                for ch, ref in zip(actual, reference):
                    self.assertEqual(ch.tobytes(), ref[first:].tobytes())
                self.write(source, rate, channels=2)
                p = song(trimInFrame=first, trimOutFrame=first+n, startFrame=start,
                         fadeInFrames=37, fadeOutFrames=29)
                result, data = self.bounce(p, (begin, stop))
                with patch.dict(os.environ, STILLMIX_NUMPY="0"), patch("engine.mixer._CHUNK", 977):
                    self.assertEqual((result, data), self.bounce(p, (begin, stop)))
                self.assertFalse(any(data[:(start+1)*6]))
                self.assertFalse(any(data[(start+n-1)*6:]))
                for i in (201, 8191, 8192, n-200):
                    for ch, hz, level in ((0, 1777, 8000), (1, 2311, -6000)):
                        expected = level / 32768 * math.cos(math.tau*hz*(first+i)/48_000)
                        self.assertAlmostEqual(sample(data, start+i, ch) / 2**23, expected, delta=5e-5)

    def test_one_frame_including_fractional_interval_with_no_native_sample(self):
        for rate in RATES:
            self.write(struct.pack("<h", 13_000)*400, rate)
            for first in (12, 160):
                lo, hi = boundary(first, rate), boundary(first+1, rate)
                p = song(trimInFrame=first, trimOutFrame=first+1, startFrame=7)
                report, data = self.bounce(p, (lo, hi))
                self.assertEqual(report["tracks"][0]["placedFrames"], 1)
                self.assertFalse(any(data[:42]) or any(data[48:]))
                self.assertEqual(bool(sample(data, 7)), hi > lo)
                p["tracks"][0]["fadeOutFrames"] = 911
                report, data = self.bounce(p, (lo, hi))
                self.assertEqual(report["tracks"][0]["fadeOutFrames"], 1)
                self.assertFalse(any(data))

    def test_shortened_file_clamps_to_eof_then_goes_silent_without_replaying(self):
        first, end = 700, 2400
        for rate in RATES:
            count = boundary(first + 400, rate)
            self.write(struct.pack("<h", -5050)*count, rate)
            p = song(trimInFrame=first, trimOutFrame=end, fadeInFrames=900)
            expected = math.ceil(count*48_000/rate) - first
            result, data = self.bounce(p, (boundary(first, rate), count))
            track = result["tracks"][0]
            self.assertEqual((track["placedFrames"], track["fadeInFrames"]), (expected, expected))
            self.assertEqual(track["trimOutFrame"], end)
            self.assertEqual(data, self.bounce(song(trimInFrame=first, fadeInFrames=900))[1])
            self.write(struct.pack("<h", -5050)*10, rate)
            short, data = self.bounce(p, (0, 0))
            t = short["tracks"][0]
            self.assertEqual((t["trimInFrame"], t["trimOutFrame"], t["placedFrames"]), (first, end, 0))
            self.assertEqual((t["paddedFrames"], t["fadeInFrames"]), (TOTAL, 0))
            self.assertFalse(any(data))

    def test_late_real_descriptor_reads_only_selected_interval(self):
        # 150 seconds is an exact whole number of cycles at all three rates.
        base, first, n = 150, 313, 4099
        for rate in RATES:
            lo, hi = boundary(first, rate), boundary(first+n, rate)
            payload = b"".join(struct.pack("<hh", i%12000-5000, i%7001+1200) for i in range(hi+17))
            self.write(payload, rate, 2, name="short.wav")
            self.write(payload, rate, 2, skip=base*rate)
            full = self.bounce(song(file="short.wav", trimInFrame=first, trimOutFrame=first+n))[1]
            late = first + base*48_000
            p = song(trimInFrame=late, trimOutFrame=late+n)
            report, data = self.bounce(p, (base*rate+lo, base*rate+hi))
            self.assertEqual(data, full)
            self.assertEqual(report["tracks"][0]["placedFrames"], n)
            p["tracks"][0]["mute"] = True
            muted, data = self.bounce(p, (0, 0))
            self.assertEqual(muted["tracks"][0]["placedFrames"], n)
            self.assertFalse(any(data))


if __name__ == "__main__":
    unittest.main()
