"""Opt-in end-to-end benchmark; requires a pre-existing trusted NumPy.

STILLMIX_NUMPY=1 python3 -B tests/engine_fir_benchmark.py

Generates only synthetic PCM. Starts this same file with the same interpreter
in clean processes for true cold times. No shell, installation, network, or
project files. No user audio is involved.
"""
from hashlib import sha256
import importlib.util
import json
import math
import os
from pathlib import Path
import resource
import struct
import subprocess
import sys
import tempfile
import time
import wave

HERE = Path(__file__).resolve()
sys.path.insert(0, str(HERE.parent.parent))


def project():
    return {"name": "16 distinct stems", "bars": 1, "bpm": 200, "masterDb": -12,
            "tracks": [{"id": f"i{i}", "instrument": "wav", "file": f"{i}.wav",
                        "gainDb": -7 - i % 4, "pan": (i - 7.5) / 15} for i in range(16)]}


def fixtures(root, rate):
    hashes = set()
    for i in range(16):
        left = math.tau * (171 + 107*i) / rate
        right = math.tau * (269 + 199*i) / rate
        # Avoid a high fixture-generation memory watermark before child exec.
        data = bytearray(4 * (rate * 6 // 5))
        for j in range(rate * 6 // 5):
            struct.pack_into("<hh", data, j*4, round(8581 * math.sin(left*j + .1*i)),
                             round(5707 * math.sin(right*j + .07*i)))
        with wave.open(str(root / f"{i}.wav"), "wb") as w:
            w.setparams((2, 2, rate, 0, "NONE", ""))
            w.writeframes(data)
        hashes.add(sha256(data).digest())
    assert len(hashes) == 16


def run_worker(root, rate, launch):
    from engine import render, resample
    assert "numpy" not in sys.modules, "worker already loaded NumPy"
    enabled = os.environ.get("STILLMIX_NUMPY") == "1"
    order = [enabled, enabled] + ([True] if not enabled else [])
    baseline = None
    results = []
    with tempfile.TemporaryDirectory() as d:
        for index, use_numpy in enumerate(order):
            if use_numpy:
                os.environ["STILLMIX_NUMPY"] = "1"
            target = Path(d) / f"{index}.wav"
            cpu = time.process_time()
            start = time.monotonic()
            report = render(project(), target, asset_root=root)
            stop = time.monotonic()
            elapsed_cpu = time.process_time() - cpu
            rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
            if sys.platform == "darwin":
                rss /= 1024
            name = resample.backend_name(rate)
            assert name == ("native" if rate == 48000 else "numpy" if use_numpy else "stdlib")
            assert ("numpy" in sys.modules) == (name == "numpy")
            digest = {"file": sha256(target.read_bytes()).hexdigest(),
                      "report": sha256(json.dumps(report, sort_keys=True).encode()).hexdigest()}
            if baseline is None:
                baseline = digest
            assert baseline == digest, "warm or in-process paired render changed WAV or report"
            results.append({"backend": name, "seconds": round(stop-(launch if index == 0 else start), 4),
                            "render_seconds": round(stop-start, 4), "render_cpu": round(elapsed_cpu, 4),
                            "rss_mib": round(rss/1024, 2)})
    print(json.dumps({"hashes": baseline, "measurements": results}))


def main():
    if os.environ.get("STILLMIX_NUMPY") != "1" or not importlib.util.find_spec("numpy"):
        raise SystemExit("Opt in with STILLMIX_NUMPY=1 in an environment that already has NumPy.")
    for rate in (44100, 96000, 48000):
        with tempfile.TemporaryDirectory() as d:
            fixtures(Path(d), rate)
            outcomes = {}
            for mode in (0, 1):
                env = {**os.environ, "STILLMIX_NUMPY": str(mode)}
                proc = subprocess.run([sys.executable, "-B", str(HERE), "--worker", d, str(rate),
                                       str(time.monotonic())], check=True, env=env, stdout=subprocess.PIPE,
                                      text=True)
                result = json.loads(proc.stdout)
                if mode:
                    assert result["hashes"] == digest, "fresh workers rendered different WAV or report"
                else:
                    digest = result["hashes"]
                outcomes["opt-in" if mode else "default_then_paired"] = result["measurements"]
            print(json.dumps({"rate": rate, **digest, **outcomes}, indent=2), flush=True)


if __name__ == "__main__":
    if len(sys.argv) == 5 and sys.argv[1] == "--worker":
        run_worker(Path(sys.argv[2]), int(sys.argv[3]), float(sys.argv[4]))
    else:
        main()
