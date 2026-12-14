"""Optional real HTTP + MCP comparison. No installs, credentials or user audio.

STILLMIX_NUMPY=1 python3 -B tests/service_fir_bridge.py [--rounds 3]
Run this explicitly; not part of the dependency-free default suite.
"""
import argparse
from hashlib import sha256
import io
import json
import os
from pathlib import Path
import secrets
from statistics import median
import struct
import subprocess as sp
import sys
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from urllib.error import HTTPError
from urllib.request import Request, ProxyHandler, build_opener
import wave

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from session import await_port, stop

HTTP = build_opener(ProxyHandler({}))
RATES = (44100, 96000)


def fixture(path, rate):
    # Distinct stereo PCM; 44.1 pads by 1/2 second, 96 trims 1/10 second.
    n = rate * (7 if rate == 44100 else 13) // 10 + 1
    with wave.open(str(path), "wb") as f:
        f.setparams((2, 2, rate, n, "NONE", ""))
        f.writeframes(b"".join(struct.pack("<hh", (i*137) % 16001 - 8000,
                                           (i*241) % 18001 - 9000) for i in range(n)))


def digest(data):
    return sha256(data).hexdigest()


def rpc(project, args, env, revision, allow):
    rows = [{"id": 1, "method": "initialize", "params": {"protocolVersion": "2025-11-25",
             "clientInfo": {"name": "FIR QA", "version": "1"}, "capabilities": {}}},
            {"method": "notifications/initialized"}, {"id": 2, "method": "tools/list"}]
    for name, params in (("set_mix", {"revision": revision, "trackId": "master",
                                     "changes": {"masterDb": -12}}),
                         ("render_mix", {"revision": revision, "kind": "export"})):
        rows.append({"id": len(rows), "method": "tools/call",
                     "params": {"name": name, "arguments": params}})
    payload = "".join(json.dumps({"jsonrpc": "2.0", **r}) + "\n" for r in rows)
    proc = sp.run([*args, str(ROOT / "agent/server.py"), "--project-dir", str(project),
                   *(["--allow-render"] if allow else [])], cwd=project.parent, env=env, text=True,
                  input=payload, capture_output=True, check=True, timeout=45)
    responses = {r["id"]: r for r in map(json.loads, proc.stdout.splitlines())}
    assert responses[1]["result"]["protocolVersion"] == "2025-11-25"
    assert [tool["name"] for tool in responses[2]["result"]["tools"]] == (
        ["inspect_project", "render_mix"] if allow else ["inspect_project"])
    assert responses[3]["error"]["code"] == -32602
    if not allow:
        assert responses[4]["error"]["code"] == -32602
        return
    result = responses[4]["result"]["structuredContent"]
    path = project / result["relativePath"]
    assert path.parent == project / "Exports" and path.stat().st_mode & 0o777 == 0o600
    return path, result["report"]


def exercise(project, mode):
    env = {k: v for k, v in os.environ.items()
           if k not in ("STILLMIX_NUMPY", "STILLMIX_TOKEN", "PYTHONPATH")}
    if mode != "default":
        env["STILLMIX_NUMPY"] = "1"
    args = [sys.executable, "-B", *(["-S"] if mode == "missing" else [])]
    # Probe each interpreter configuration separately, without warming either live process.
    probe = ("import sys; sys.path.insert(0,'.'); from engine.resample import backend_name; "
             "print(backend_name(44100),backend_name(96000),backend_name(48000),"
             "getattr(sys.modules.get('numpy'),'__version__','absent'))")
    for probe_args in (args, [*args, "-I"]):
        line = sp.check_output([*probe_args, "-c", probe], cwd=ROOT, env=env, text=True).strip()
        expected = "numpy" if mode == "enabled" else "stdlib"
        assert line.split()[:3] == [expected, expected, "native"], (mode, line)
        assert line.endswith("absent") == (mode != "enabled"), (mode, line)
    token = secrets.token_hex(32)
    process = sp.Popen([*args, "-m", "service.httpd", "--project-dir", str(project), "--port", "0"],
                       env={**env, "STILLMIX_TOKEN": token}, cwd=ROOT, stdin=sp.DEVNULL, stdout=sp.PIPE)
    try:
        base = f"http://127.0.0.1:{await_port(process)}"
        def api(op, body=None, auth=True):
            headers = {"Content-Type": "application/json"}
            if auth:
                headers["X-Stillmix"] = token
            data = json.dumps(body).encode() if body is not None else None
            with HTTP.open(Request(base + "/api/" + op, data=data, headers=headers), timeout=10) as res:
                return json.load(res)
        try:
            api("state", auth=False)
            raise AssertionError("Missing token accepted")
        except HTTPError as err:
            assert err.code == 401
            err.close()
        state = api("state")
        if state["revision"] == 0:
            state = api("mix", {"revision": 0, "trackId": "master", "changes": {"bars": 1, "bpm": 200}})
            for rate in RATES:
                path = project / "Inputs" / f"{rate}.wav"
                fixture(path, rate)
                state = api("import", {"revision": state["revision"], "name": path.name})
                track = state["project"]["tracks"][-1]["id"]
                state = api("mix", {"revision": state["revision"], "trackId": track, "changes": {"solo": True}})
        revision = state["revision"]
        files = [project / "project.json", *(project / "Inputs" / f"{rate}.wav" for rate in RATES)]
        original = [digest(path.read_bytes()) for path in files]
        timings = {}
        def job(kind):
            t = monotonic()
            out = api(kind, {"revision": revision})
            while out["job"]["state"] == "running" and monotonic() < t + 45:
                sleep(.02)
                out = api("state")
            timings[kind] = monotonic() - t
            assert out["job"]["state"] == "done" and out["job"]["kind"] == kind, out["job"]
            assert out["revision"] == revision
            return out
        preview = job("preview")
        assert preview["previewUrl"].startswith(base + "/media/")
        with HTTP.open(preview["previewUrl"], timeout=10) as f:
            audio = f.read()
        with wave.open(io.BytesIO(audio), "rb") as wav:
            assert (wav.getframerate(), wav.getnframes(), wav.getsampwidth(), wav.getnchannels()) == (
                48000, 57600, 3, 2)
        report = preview["report"]
        a, b = [t for t in report["tracks"] if t["active"]]
        assert (a["sourceSampleRate"], b["sourceSampleRate"]) == RATES
        assert a["paddedFrames"] > 0 and b["trimmedFrames"] > 0
        assert report["peakDb"] is not None and report["clippedSamples"] == 0
        export = job("export")
        path = Path(export["exportPath"])
        assert path.parent == project / "Exports" and path.stat().st_mode & 0o777 == 0o600
        assert export["report"] == report and path.read_bytes() == audio
        before = set(path.parent.iterdir())
        rpc(project, [*args, "-I"], env, revision, False)
        assert set(path.parent.iterdir()) == before
        mcp_path, mcp_report = rpc(project, [*args, "-I"], env, revision, True)
        assert mcp_path not in before and mcp_path.read_bytes() == audio and mcp_report == report
        assert [digest(path.read_bytes()) for path in files] == original
        assert api("state")["revision"] == revision
        return {"wav": digest(audio), "report": digest(json.dumps(report, sort_keys=True).encode())}, timings, line
    finally:
        stop(process)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rounds", type=int, choices=range(1, 6), default=1)
    count = parser.parse_args().rounds
    if os.environ.get("STILLMIX_NUMPY") != "1" or not __debug__:
        parser.error("Use STILLMIX_NUMPY=1 with preinstalled NumPy and Python assertions enabled")
    with TemporaryDirectory(prefix="stillmix-fir-qa-") as tmp:
        project = Path(tmp) / "project"
        baseline = None
        timings = {"enabled": [], "default": [], "missing": []}
        for i in range(count):
            for mode in (list(timings) if i % 2 == 0 else reversed(timings)):
                # Reopen exactly the same project so every track ID and report field is comparable.
                hashes, seconds, probe = exercise(project, mode)
                if baseline is None:
                    baseline = hashes
                assert hashes == baseline, (mode, hashes, baseline)
                timings[mode].append(seconds)
                print(json.dumps({"mode": mode, "probe": probe, "seconds": seconds, **hashes}), flush=True)
        print(json.dumps({name: {k: round(median(item[k] for item in values), 3)
                                 for k in ("preview", "export")} for name, values in timings.items()}))


if __name__ == "__main__":
    main()
