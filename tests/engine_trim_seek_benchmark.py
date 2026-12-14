"""Range-read research only. No project edits and no user audio.

python3 -B -S tests/engine_trim_seek_benchmark.py
STILLMIX_NUMPY=1 python3 -B tests/engine_trim_seek_benchmark.py
"""
from array import array
from hashlib import sha256
import json
import os
from pathlib import Path
import resource
from statistics import median
import struct
import sys
from tempfile import TemporaryDirectory
from time import perf_counter

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine import pcm, resample
from engine_trim_seek_test import RATE, RATES, Trace, ceil_ratio, fixture

FIRST = 48_137
LENGTH = 12_003
LEAD_SECONDS = 150
WIDTH = 4  # stereo 16-bit
CHUNK = 8192
ROUNDS = 3


def write(path, rate, body, lead):
    size = lead * rate * WIDTH + len(body)
    with path.open("xb") as f:
        f.write(struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", 36 + size, b"WAVE",
                            b"fmt ", 16, 1, 2, rate, rate * WIDTH, WIDTH, 16, b"data", size))
        f.seek(lead * rate * WIDTH, os.SEEK_CUR)  # sparse, not an allocated audio prefix
        f.write(body)


def read(path, lead, direct):
    start = lead * RATE + FIRST
    assert direct or lead == 0, "Never replay a long prefix in this benchmark"
    with pcm.open_wav(path.name, asset_root=path.parent) as (f, info):
        trace = Trace(f)
        rate = info["sampleRate"]
        first = start if direct else 0
        a, b = array("d"), array("d")
        cursor = first
        t = perf_counter()
        for left, right in resample.blocks(trace, info, start+LENGTH-first, CHUNK, first_output=first):
            skip = max(0, start - cursor)
            if skip < len(left):
                a.extend(left[skip:])
                b.extend(right[skip:])
            cursor += len(left)
        seconds = perf_counter() - t
    assert len(a) == len(b) == LENGTH and cursor == start+LENGTH
    skipped = (start * rate // RATE - 104) * WIDTH if direct else 0
    cap = ceil_ratio(start + LENGTH, rate) * WIDTH
    assert trace.seeks == ([(skipped, os.SEEK_CUR)] if direct else [])
    assert trace.reads[0][0] == skipped
    assert sum(size for _, size in trace.reads) == cap - skipped
    assert sum(trace.reads[-1]) == cap
    largest = max(size for _, size in trace.reads)
    assert largest <= (ceil_ratio(CHUNK, rate) + (208 if direct else 104)) * WIDTH
    if sys.byteorder != "little":
        a.byteswap()
        b.byteswap()
    samples = a.tobytes() + b.tobytes()
    return samples, seconds, {"seek_bytes": skipped, "read_bytes": cap - skipped,
                              "largest_read_bytes": largest}


def benchmark(rate):
    with TemporaryDirectory(prefix="stillmix-trim-") as d:
        short = Path(d) / "short.wav"
        long = Path(d) / "long.wav"
        _, payload = fixture(rate, 2, 16, ceil_ratio(FIRST+LENGTH, rate) + 111)
        write(short, rate, payload, 0)
        write(long, rate, payload, LEAD_SECONDS)
        # Warm coefficient caches. Hashing, opening and creating fixtures are
        # outside the timing window. Measure decoding, FIR and suffix collection.
        reference = read(short, 0, False)[0]
        cases = {"replay": (short, 0, False), "seek": (short, 0, True),
                 "seek_late": (long, LEAD_SECONDS, True)}
        times = {name: [] for name in cases}
        stats = {}
        for index in range(ROUNDS):
            for name in (tuple(cases) if index % 2 == 0 else reversed(cases)):
                samples, elapsed, footprint = read(*cases[name])
                assert samples == reference, (name, rate, "different float64 sample bits")
                assert stats.setdefault(name, footprint) == footprint
                times[name].append(elapsed)
        rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return {"rate": rate, "backend": resample.backend_name(rate),
                "output_frames": LENGTH, "bounded_first_output": FIRST,
                "late_first_output": LEAD_SECONDS * RATE + FIRST,
                "sha256_planar_f64le": sha256(reference).hexdigest(),
                "logical_pcm_io": stats, "rounds": ROUNDS,
                "median_seconds": {k: round(median(v), 6) for k, v in times.items()},
                "process_peak_mib": round(rss / (1024**2 if sys.platform == "darwin" else 1024), 2)}


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run with assertions enabled")
    for sr in RATES:
        print(json.dumps(benchmark(sr), indent=2), flush=True)
