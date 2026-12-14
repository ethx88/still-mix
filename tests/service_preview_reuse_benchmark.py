"""Local HTTP preview → explicit export comparison. Run with a trusted checkout:

python3 -B tests/service_preview_reuse_benchmark.py --baseline /path/to/Stillmix-0.1.5

Each side starts its own service from its source tree without site packages.
Only generated temporary projects are opened. Timings include HTTP and job
polling; they are not server-only timings, playback tests or device latencies.
"""
import argparse
from hashlib import sha256
from http.client import HTTPConnection
import io
import json
import os
from pathlib import Path
import secrets
from statistics import median
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import monotonic, sleep
import wave

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from session import await_port, stop

POLL = .010
FRAMES = 57_600
RATES = (44_100, 96_000)


def digest(payload):
    return sha256(payload).hexdigest()


def canonical(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def source_digest(root):
    parts = [path for folder in ("engine", "service") for path in sorted((root / folder).glob("*.py"))]
    return digest(canonical({str(p.relative_to(root)): digest(p.read_bytes()) for p in parts}))


def wav_bytes(rate, variant=0):
    # Deterministic nonidentical stereo, with an alternative of exactly the
    # same length to check that changed content cannot reuse an old preview.
    count = (rate * (43 if rate == RATES[0] else 110) // 100) + 1
    data = bytearray(count * 4)
    for i in range(count):
        struct.pack_into("<hh", data, i * 4,
                         i * (109 + variant * 8) % 17001 - 8500,
                         i * (247 + variant * 4) % 15001 - 7500)
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as w:
        w.setparams((2, 2, rate, count, "NONE", ""))
        w.writeframes(data)
    return buffer.getvalue()


def fixture():
    tracks = [
        {"id": "first", "name": "Upper", "file": "Inputs/upper.wav", "instrument": "wav",
         "startFrame": 3117, "fadeInFrames": 1201, "fadeOutFrames": 971, "pan": -.3, "gainDb": -4},
        {"id": "second", "name": "Lower", "file": "Inputs/lower.wav", "instrument": "wav",
         "startFrame": 9631, "fadeInFrames": 59, "fadeOutFrames": 3103, "pan": .22, "gainDb": -2}]
    song = {"name": "Reuse comparison", "bars": 1, "bpm": 200, "masterDb": -3, "tracks": tracks}
    return {"project.json": canonical({"revision": 4, "project": song}),
            **{track["file"]: wav_bytes(rate) for track, rate in zip(tracks, RATES)}}


class LocalHTTP:
    def __init__(self, port, token):
        self.port, self.token = port, token
        self.prefix = f"http://127.0.0.1:{port}"

    def request(self, route, payload=None, *, authorized=True, status=200):
        conn = HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {"Content-Type": "application/json"}
        if authorized:
            headers["X-Stillmix"] = self.token
        try:
            conn.request("POST" if payload is not None else "GET", route, payload, headers)
            response = conn.getresponse()
            body = response.read()
            assert response.status == status, (response.status, status)
            return body
        finally:
            conn.close()

    def api(self, op, body=None):
        data = canonical(body) if body is not None else None
        return json.loads(self.request("/api/" + op, data))

    def media(self, url, status=200):
        assert url.startswith(self.prefix + "/media/")
        return self.request(url[len(self.prefix):], authorized=False, status=status)

    def job(self, kind, revision):
        started = monotonic()
        state = self.api(kind, {"revision": revision})
        while state["job"]["state"] == "running" and monotonic() - started < 60:
            sleep(POLL)
            state = self.api("state")
        elapsed = monotonic() - started
        assert state["job"]["state"] == "done" and state["job"]["kind"] == kind, state["job"]
        assert state["revision"] == revision
        return state, elapsed


def run(root, fixtures, *, fallbacks):
    """New process and identical deterministic project per side per round."""
    with TemporaryDirectory(prefix="stillmix-reuse-") as tmp:
        project = Path(tmp).resolve()
        (project / "Inputs").mkdir()
        for name, data in fixtures.items():
            (project / name).write_bytes(data)
        token = secrets.token_hex(32)
        server = subprocess.Popen([sys.executable, "-B", "-S", "-m", "service.httpd",
                                   "--project-dir", str(project), "--port", "0"],
                                  cwd=root, env={"STILLMIX_TOKEN": token},
                                  stdin=subprocess.DEVNULL, stdout=subprocess.PIPE)
        seconds, hashes, exports = {}, {}, {}
        try:
            http = LocalHTTP(await_port(server), token)
            http.request("/api/state", authorized=False, status=401)
            initial = http.api("state")
            revision = initial["revision"]
            assert revision == 4 and not initial["previewUrl"]
            hashes["state"] = digest(canonical(initial["project"]))

            def job(label, kind):
                state, seconds[label] = http.job(kind, revision)
                report = state["report"]
                if kind == "preview":
                    data = http.media(state["previewUrl"])
                    path = next((project / "Previews").glob("*.wav"))
                    assert path.read_bytes() == data
                else:
                    path = Path(state["exportPath"])
                    assert path.parent == project / "Exports" and not path.is_symlink()
                    assert path not in exports and path.stat().st_mode & 0o777 == 0o600
                    assert path.stat().st_nlink == 1  # Not a second link to preview bytes.
                    data = path.read_bytes()
                    exports[path] = digest(data)
                with wave.open(io.BytesIO(data), "rb") as wav:
                    assert (wav.getframerate(), wav.getnframes(), wav.getsampwidth(),
                            wav.getnchannels()) == (48000, FRAMES, 3, 2)
                    assert len(wav.readframes(FRAMES)) == FRAMES * 6
                assert report["peakDb"] is not None and report["clippedSamples"] == 0
                a, b = report["tracks"]
                assert (a["sourceSampleRate"], b["sourceSampleRate"]) == RATES
                assert a["paddedFrames"] > a["startFrame"] and b["trimmedFrames"] > 0
                hashes[label] = {"wav": digest(data), "report": digest(canonical(report))}
                return state

            # First explicit export has no preview. The next pair is timed in
            # the same warmed session; preview bytes and report must match both.
            job("standalone", "export")
            pair_start = monotonic()
            preview = job("preview", "preview")
            job("after_preview", "export")
            # Pair includes media retrieval and the two local verification steps.
            seconds["preview_through_export_check"] = monotonic() - pair_start
            assert digest(http.media(preview["previewUrl"])) == hashes["preview"]["wav"]
            assert hashes["standalone"] == hashes["preview"] == hashes["after_preview"]
            assert all((project / name).read_bytes() == data for name, data in fixtures.items())
            if fallbacks:
                changed = http.api("mix", {"revision": revision, "trackId": "first",
                                           "changes": {"fadeInFrames": 9600}})
                assert changed["revision"] == revision + 1 and not changed["previewUrl"]
                revision = changed["revision"]
                http.media(preview["previewUrl"], status=404)
                fade = job("after_fade", "export")
                assert fade["report"]["tracks"][0]["fadeInFrames"] == 9600
                assert hashes["after_fade"]["wav"] != hashes["preview"]["wav"]
                faded = job("fade_check", "preview")
                assert hashes["fade_check"] == hashes["after_fade"]
                document = (project / "project.json").read_bytes()

                # Keep revision, filename, sample rate and size unchanged. The
                # first request after replacing the synthetic stem is Export.
                swap = project / "Inputs" / "swap.wav"
                changed_bytes = wav_bytes(RATES[1], variant=1)
                assert len(changed_bytes) == len(fixtures["Inputs/lower.wav"])
                swap.write_bytes(changed_bytes)
                os.replace(swap, project / "Inputs/lower.wav")
                job("after_asset", "export")
                http.media(faded["previewUrl"], status=404)
                assert hashes["after_asset"]["wav"] != hashes["after_fade"]["wav"]
                job("asset_check", "preview")
                assert hashes["asset_check"] == hashes["after_asset"]
                assert (project / "project.json").read_bytes() == document
                assert (project / "Inputs/upper.wav").read_bytes() == fixtures["Inputs/upper.wav"]
                assert (project / "Inputs/lower.wav").read_bytes() == changed_bytes
        finally:
            stop(server)
        assert not list((project / "Previews").iterdir())
        assert set((project / "Exports").iterdir()) == set(exports)
        assert all(digest(path.read_bytes()) == h for path, h in exports.items())
        return hashes, seconds


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--baseline", required=True, type=Path,
                        help="Trusted unpacked Stillmix baseline; executes that tree's service.httpd")
    parser.add_argument("--rounds", type=int, choices=range(3, 10), default=3)
    args = parser.parse_args()
    baseline = args.baseline.resolve(strict=True)
    if not __debug__ or baseline == ROOT or not (baseline / "service/httpd.py").is_file():
        parser.error("Use assertions and a different trusted baseline source tree")
    inputs = fixture()
    roots = {"baseline": baseline, "candidate": ROOT}
    versions = {key: source_digest(root) for key, root in roots.items()}
    timings = {key: [] for key in roots}
    expected = None
    for i in range(args.rounds):
        for mode in (tuple(roots) if i % 2 == 0 else reversed(roots)):
            hashes, seconds = run(roots[mode], inputs, fallbacks=i == 0)
            assert versions[mode] == source_digest(roots[mode]), "Service or engine changed during measurement"
            if expected is None:
                expected = hashes
            assert all(expected[k] == value for k, value in hashes.items()), mode
            timings[mode].append(seconds)
            print(json.dumps({"round": i+1, "mode": mode, "seconds":
                              {k: round(v, 4) for k, v in seconds.items()}}), flush=True)
    medians = {mode: {kind: round(median(row[kind] for row in rows), 4)
                      for kind in ("standalone", "preview", "after_preview", "preview_through_export_check")}
               for mode, rows in timings.items()}
    print(json.dumps({"rounds": args.rounds, "poll_ms": POLL * 1000,
                      "code_sha256": versions, "median_wall_seconds": medians, "matching_sha256": expected}, indent=2))


if __name__ == "__main__":
    main()
