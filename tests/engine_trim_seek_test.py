"""Exact FIR range reads on synthetic PCM. No mixer, project, or public API changes."""
from array import array
import io
import os
from pathlib import Path
import random
import struct
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from engine import pcm, resample

RATE = 48_000
RATES = (44_100, 96_000)


def ceil_ratio(n, rate):
    return (n * rate + RATE - 1) // RATE


def fixture(rate, channels, bits, frames):
    info = {"sampleRate": rate, "channels": channels, "bits": bits, "frames": frames}
    return info, random.Random(rate + bits + channels).randbytes(frames * channels * (bits // 8))


class Trace:
    """Observe logical bytes requested relative to the already-open PCM data."""
    def __init__(self, stream):
        self.stream = stream
        self.base = stream.tell()
        self.seeks = []
        self.reads = []

    def seek(self, count, whence):
        result = self.stream.seek(count, whence)
        self.seeks.append((count, whence))
        return result

    def read(self, count):
        self.reads.append((self.stream.tell() - self.base, count))
        return self.stream.read(count)


def collect(stream, info, frames, chunk, **options):
    left = array("d")
    right = array("d")
    for x, y in resample.blocks(stream, info, frames, chunk, **options):
        if not 0 < len(x) <= chunk or (y is None) != (info["channels"] == 1):
            raise AssertionError("Unexpected block layout")
        left.extend(x)
        if y is not None:
            right.extend(y)
    if len(left) != frames or len(right) != frames * (info["channels"] - 1):
        raise AssertionError("Incorrect number of output frames")
    return left, right


class TrimSeekTests(unittest.TestCase):
    def compare(self, info, data, first, frames, chunk=137):
        # Baseline and seek use the same absolute exclusive right edge, not
        # a longer render: audio beyond the selected end must not pre-ring.
        full = collect(io.BytesIO(data), info, first + frames, 8192)
        cursor = io.BytesIO(b"opaque WAV metadata" + data)
        cursor.seek(len(b"opaque WAV metadata"))
        source = Trace(cursor)
        cropped = collect(source, info, frames, chunk, first_output=first)
        for channel, reference in zip(cropped, full):
            self.assertEqual(channel.tobytes(), reference[first:].tobytes())
        rate = info["sampleRate"]
        start = max(0, first * rate // RATE - 104)
        stop = min(info["frames"], ceil_ratio(first + frames, rate))
        width = info["channels"] * (info["bits"] // 8)
        if frames == 0 or first * rate >= info["frames"] * RATE:
            self.assertFalse(source.seeks or source.reads)
            return
        self.assertEqual(source.seeks, [(start * width, os.SEEK_CUR)] if start else [])
        cursor = start * width
        for position, size in source.reads:
            self.assertEqual(position, cursor)
            self.assertLessEqual(size, (ceil_ratio(chunk, rate) + 208) * width)
            cursor += size
        self.assertEqual(cursor, stop * width)

    def test_early_zero_extension_phase_boundaries_eof_and_depths(self):
        for rate in RATES:
            for bits, channels in ((16, 1), (24, 2), (32, 2)):
                info, data = fixture(rate, channels, bits, 677)
                last = (info["frames"] * RATE - 1) // rate
                for first in (0, 1, 52, 53, 113, 114, 115, 147, 159, 160, 161, last-1, last, last+1):
                    with self.subTest(rate=rate, bits=bits, first=first):
                        self.compare(info, data, first, 73, 37)

    def test_noninteger_phase_across_blocks_and_right_edge_trim(self):
        for rate in RATES:
            info, data = fixture(rate, 2, 24, 43_109)
            for first in (8191, 8192, 8193):
                with self.subTest(rate=rate, first=first):
                    self.compare(info, data, first, 10_117, 977)

    def test_no_seek_needed_for_default_or_eof(self):
        class NonSeekable(io.BytesIO):
            def seek(self, *args):
                raise AssertionError("Unexpected seek")
        for rate in RATES:
            info, data = fixture(rate, 1, 16, 150)
            normal = collect(NonSeekable(data), info, 499, 219)
            zero = collect(NonSeekable(data), info, 499, 219, first_output=0)
            self.assertEqual(normal, zero)
            for first, n in ((277, 0), (48_000 * 180 + 131, 1_799)):
                trace = Trace(NonSeekable(data))
                left, _ = collect(trace, info, n, 139, first_output=first)
                self.assertFalse(trace.seeks or trace.reads or any(left))

    def test_strict_offset_and_short_read_errors(self):
        info, data = fixture(44_100, 2, 16, 12_345)
        for bad in (-1, True, 1., .1, "1", None):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                collect(io.BytesIO(data), info, 10, 4, first_output=bad)
        with self.assertRaises(ValueError):
            collect(io.BytesIO(data[:-1]), info, 10_000, 239, first_output=11_123)

    def test_vector_error_recomputes_sought_block_with_absolute_phase(self):
        info, data = fixture(44_100, 2, 24, 11_111)
        calls = []
        def broken(samples, first, count, origin):
            calls.append(first)
            if len(calls) == 2:
                raise ArithmeticError("Unusable accelerated right channel")
            return [0.] * count
        with patch.object(resample, "_evaluator", return_value=None):
            expected = collect(io.BytesIO(data), info, 10_200, 8192)
        with patch.object(resample, "_evaluator", return_value=broken):
            got = collect(io.BytesIO(data), info, 2_001, 231, first_output=8199)
        self.assertEqual(calls, [8199, 8199])
        for channel, ref in zip(got, expected):
            self.assertEqual(channel.tobytes(), ref[8199:].tobytes())

    def test_sparse_wav_late_seek_with_real_header_and_odd_metadata(self):
        # 150 seconds is an integer period in both clocks. A copied short
        # suffix is therefore a complete, phase-exact independent reference.
        lead = 150
        offset, n = 313, 4099
        for rate in RATES:
            info, data = fixture(rate, 2, 24, ceil_ratio(offset+n, rate) - 17)
            short = collect(io.BytesIO(data), info, offset+n, 599)
            width = 6
            data_size = lead * rate * width + len(data)
            fmt = struct.pack("<HHIIHH", 1, 2, rate, rate*width, width, 24)
            chunks = (b"fmt " + struct.pack("<I", 16) + fmt + b"JUNK" + struct.pack("<I", 5)
                      + b"tests\0" + b"data" + struct.pack("<I", data_size))
            header = b"RIFF" + struct.pack("<I", 4 + len(chunks) + data_size) + b"WAVE" + chunks
            with TemporaryDirectory() as tmp:
                path = Path(tmp) / "late.wav"
                with path.open("xb") as f:
                    f.write(header)
                    f.seek(lead*rate*width, os.SEEK_CUR)
                    f.write(data)
                with pcm.open_wav(path.name, asset_root=tmp) as (file, meta):
                    self.assertEqual(file.tell(), len(header))
                    trace = Trace(file)
                    late = collect(trace, meta, n, 317, first_output=lead*RATE+offset)
                    start = (lead*rate + offset*rate//RATE - 104) * width
                    self.assertEqual(trace.seeks, [(start, os.SEEK_CUR)])
                    self.assertEqual(trace.reads[0][0], start)
                    self.assertEqual(sum(size for _, size in trace.reads), data_size - start)
                    self.assertEqual(file.tell(), path.stat().st_size)
                for channel, reference in zip(late, short):
                    self.assertEqual(channel.tobytes(), reference[offset:].tobytes())
                    self.assertFalse(any(channel[-8:]))


if __name__ == "__main__":
    unittest.main()
