"""Optional real-clock conversion probe (not part of the quick unit suite).

Run from the source root: PYTHONPATH=. python3 -B tests/engine_long_probe.py
"""
import math
import struct
from time import perf_counter
from engine.resample import blocks


class SineReader:
    """One repeating PCM16 tone, no whole-file allocation."""
    def __init__(self, rate):
        self.cycle = b"".join(struct.pack("<h", round(16384 * math.sin(math.tau * 1000 * i / rate)))
                              for i in range(rate // math.gcd(1000, rate)))
        self.cursor = 0
        self.largest = 0

    def read(self, size):
        start = self.cursor % len(self.cycle)
        self.largest = max(self.largest, size)
        self.cursor += size
        return (self.cycle * (1 + (start + size) // len(self.cycle)))[start:start + size]


def probe(rate):
    source, chunk, frames = SineReader(rate), 8192, 64 * 48_000
    info = {"sampleRate": rate, "channels": 1, "bits": 16, "frames": 1000 * rate}
    elapsed = perf_counter()
    n, error = 0, 0.
    for signal, right in blocks(source, info, frames, chunk):
        assert len(signal) <= chunk and right is None
        for i in (0, 1, 2, len(signal) // 2, len(signal) - 1):
            t = n + i
            if 240 <= t < frames - 240:
                expected = .5 * math.sin(math.tau * t / 48)
                error = max(error, abs(signal[i] - expected))
        n += len(signal)
    elapsed = perf_counter() - elapsed
    assert source.cursor == 64 * rate * 2 and n == frames
    assert source.largest <= 2 * (2 * chunk + 104)
    assert error < 5e-5, error
    print(f"{rate} Hz: {n} frames in {elapsed:.2f}s, largest read {source.largest} bytes, "
          f"max sampled absolute error {error:.3g}", flush=True)


if __name__ == "__main__":
    for sample_rate in (44_100, 96_000):
        probe(sample_rate)
