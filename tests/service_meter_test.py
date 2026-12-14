"""HTTP export meter: only synthetic WAVs, never user media or playback.

STILLMIX_CHECK_TRUE_PEAK=1 python3 -B -m unittest discover -s tests -p service_meter_test.py -v
"""
from dataclasses import replace
import hashlib
import http.client
import json
import math
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import threading
from time import monotonic
import unittest
from unittest.mock import patch
import wave

from service import meter
from service.httpd import Handler, Session, ThreadingHTTPServer
from service.project import Conflict, Store, identity


def summary(lufs="-18.0", tp="-17.8"):
    # Deliberately list TP first and include the padded branch's irrelevant I.
    return (f"[ebur128@tp @ 0xa] Summary:\n  Integrated loudness:\n    I: -1.0 LUFS\n"
            f"  True peak:\n    Peak: {tp} dBFS\n"
            f"[ebur128@dry @ 0xb] Summary:\n\n  Integrated loudness:\n    I: {lufs} LUFS\n"
            f"    Threshold: -28.0 LUFS\n  Loudness range:\n    LRA: 0.0 LU\n")


class ParseMeter(unittest.TestCase):
    def test_dry_loudness_only_and_no_false_peak_precision(self):
        parse = meter._summary
        self.assertEqual(parse(summary(), 48_000, -18.01), {"integratedLufs": -18., "truePeakDbtp": -17.8})
        self.assertIsNone(parse(summary("-18.0", "-2.0"), 48_000, -1.96001)["truePeakDbtp"])
        self.assertIsNone(parse(summary("-18.0", "-inf"), 48_000, -18.)["truePeakDbtp"])
        self.assertIsNone(parse(summary(), 19_199, -18.)["integratedLufs"])
        self.assertEqual(parse(summary(), 19_200, -18.)["integratedLufs"], -18.)
        self.assertEqual(parse(summary("-70.0", "-inf"), 48_000, None),
                         {"integratedLufs": None, "truePeakDbtp": None})
        self.assertEqual(parse(summary("-70.0", "-90.0"), 48_000, -90.01),
                         {"integratedLufs": None, "truePeakDbtp": -90.})
        self.assertEqual(parse(summary("+3.0", "+2.1").replace("dBFS", "dBTP"), 48_000, -1.),
                         {"integratedLufs": 3., "truePeakDbtp": 2.1})
        self.assertIsNone(parse(summary().replace("True peak", "Sample peak"), 48_000, -18.)["truePeakDbtp"])

    def test_invalid_or_ambiguous_summary_does_not_publish(self):
        for log in ("", summary()*2, summary().replace("@tp", "@dry"), summary().replace("@dry", "@tp"),
                    summary().replace("True peak:", "True peak:\n Peak: 9.0 dBFS\n True peak:")):
            with self.subTest(log=log), self.assertRaises(meter.MeterError):
                meter._summary(log, 48_000, -18.)
        with self.assertRaises(meter.MeterError):
            meter._summary(summary(), 48_000, None)


class MeterHTTP(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.store = Store(self.root, initialize=True, new_empty=True)
        self.file = self.store.inputs / "synthetic.wav"
        word = lambda v: round(v * (2**23-1)).to_bytes(3, "little", signed=True) * 2
        cycle = b"".join(word(math.sin(i*math.pi/24)*10**(-18/20)) for i in range(48))
        with wave.open(str(self.file), "wb") as wav:
            wav.setparams((2, 3, 48000, 0, "NONE", ""))
            wav.writeframes(cycle * 1200)
        stem = self.store.edit("import", {"revision": 0, "name": self.file.name}).project["tracks"][0]
        self.store.edit("mix", {"trackId": stem["id"], "revision": 1, "changes": {"gainDb": 0}})
        self.store.edit("mix", {"trackId": "master", "revision": 2, "changes": {
            "bars": 1, "bpm": 200, "masterDb": 0}})
        server = self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        self.token = secrets.token_hex(32)
        self.session = server.session = Session(self.store, self.token, server.server_port)
        self.addCleanup(self.session.close)
        threading.Thread(target=server.serve_forever, args=(.02,), daemon=True).start()
        self.addCleanup(server.shutdown)

    def api(self, op="state", body=None, *, status=200, auth=True):
        c = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        headers = {"Content-Type": "application/json"}
        if auth:
            headers["X-Stillmix"] = self.token
        try:
            c.request("GET" if body is None else "POST", "/api/" + op,
                      None if body is None else json.dumps(body), headers)
            response = c.getresponse()
            data = json.loads(response.read())
            self.assertEqual(response.status, status, data)
            return data
        finally:
            c.close()

    def settle(self, kind, body=None, *, error=False):
        start = self.api(kind, body or {"revision": 3})
        self.assertEqual(start["job"]["state"], "running")
        if kind == "measure":
            self.assertIsNone(start["measurement"])
        self.session.worker.join(timeout=20)
        final = self.api()
        self.assertEqual(final["job"]["kind"], kind)
        self.assertEqual(final["job"]["state"], "error" if error else "done", final["job"])
        return final

    def export(self):
        state = self.settle("export")
        self.assertRegex(state["exportId"], r"^[a-f0-9]{32}$")
        self.assertIsNone(state["measurement"])
        return {"revision": 3, "exportId": state["exportId"]}, Path(state["exportPath"])

    def test_no_auto_measurement_auth_latest_export_only_and_no_mcp(self):
        from service.mcp import catalog
        self.assertEqual(set(catalog(True, True)), {"set_mix", "inspect_project", "render_mix"})
        with patch.object(meter, "measure") as worker:
            self.api("measure", {"revision": 3, "exportId": "0"*32}, status=409)
            self.settle("preview")
            first, old = self.export()
            selected, newest = self.export()
            self.assertNotEqual(first, selected)
            self.api("measure", selected, auth=False, status=401)
            self.api("measure", first, status=409)
            self.api("measure", {**selected, "revision": 2}, status=409)
            for bad in ({"revision": 3}, {**selected, "path": str(old)},
                        {**selected, "exportId": str(newest)}, {**selected, "exportId": None},
                        {**selected, "revision": True}, {**selected, "filter": "other"}):
                self.api("measure", bad, status=400)
            other = Session(self.store, secrets.token_hex(32), 12345)
            self.addCleanup(other.close)
            with self.assertRaises(Conflict):
                other.api("measure", selected)
            worker.assert_not_called()

    def test_verified_descriptor_failure_retry_and_no_report_mutation(self):
        source, document = self.file.read_bytes(), self.store.path.read_bytes()
        self.settle("preview")
        selected, path = self.export()
        saved = path.read_bytes()
        first = self.api()
        seen = []
        def observe(_binary, stream, frames, _cancel, _deadline):
            seen.append((os.lseek(stream.fileno(), 0, os.SEEK_CUR), frames, stream.read()))
            return summary()
        with patch.object(meter, "trusted_ffmpeg", return_value="/not-executed"):
            with patch.object(meter, "_run", observe):
                measured = self.settle("measure", selected)
            self.assertEqual(seen, [(44, 57_600, saved[44:])])
            self.assertEqual(measured["measurement"],
                             {"exportId": selected["exportId"], "integratedLufs": -18., "truePeakDbtp": -17.8})
            with patch.object(meter, "_run", side_effect=OSError("do not leak " + str(path))):
                failed = self.settle("measure", selected, error=True)
            self.assertIsNone(failed["measurement"])
            self.assertNotIn(str(path), failed["job"]["message"])
            # A later preview cannot change the report being checked for this export.
            self.settle("preview")
            self.session.report["peakDb"] = 0.
            with patch.object(meter, "_run", observe):
                retried = self.settle("measure", selected)
            self.assertEqual(retried["measurement"], measured["measurement"])
        for key in ("revision", "exportId", "exportPath", "previewUrl", "report"):
            self.assertEqual(first[key], measured[key])
            self.assertEqual(first[key], failed[key])
        self.assertEqual((path.read_bytes(), self.file.read_bytes(), self.store.path.read_bytes()),
                         (saved, source, document))
        self.assertEqual(list(path.parent.iterdir()), [path])
        next_export, _ = self.export()
        self.assertNotEqual(next_export, selected)

    def test_missing_binary_no_program_no_hidden_install(self):
        with patch.object(meter, "trusted_ffmpeg", return_value=None), patch.object(meter, "_run") as ff:
            other = Session(self.store, secrets.token_hex(32), 12345)
            self.addCleanup(other.close)
            self.assertFalse(other.api()["measurementAvailable"])
            key, path = self.export()
            result = self.settle("measure", key, error=True)
            self.assertIsNone(result["measurement"])
            self.assertEqual(result["exportPath"], str(path))
            ff.assert_not_called()

    def test_file_swaps_and_stale_revision_invalidate_results_not_files(self):
        key, path = self.export()
        other = self.root / "other.wav"
        other.write_bytes(path.read_bytes())
        with patch.object(meter, "trusted_ffmpeg", return_value="/not-executed"):
            with patch.object(meter, "_run", return_value=summary()):
                self.assertIsNotNone(self.settle("measure", key)["measurement"])
            path.unlink()
            path.symlink_to(other)
            self.api("measure", key, status=409)
            self.assertIsNone(self.api()["measurement"])
            self.assertIsNone(self.api()["exportId"])
            self.assertTrue(path.is_symlink())
            self.assertTrue(other.exists())
            key, path = self.export()
            def swap(*args):
                path.write_bytes(other.read_bytes())  # same size, same content, changed signature
                return summary()
            with patch.object(meter, "_run", swap):
                result = self.settle("measure", key, error=True)
            self.assertIsNone(result["measurement"])
            self.assertIsNone(result["exportId"])
            self.assertEqual(path.read_bytes(), other.read_bytes())
            key, path = self.export()
            def edit(*args):
                Store(self.root).edit("mix", {"revision": 3, "trackId": "master", "changes": {"bars": 2}})
                return summary()
            with patch.object(meter, "_run", edit):
                result = self.settle("measure", key, error=True)
            self.assertEqual(result["revision"], 4)
            self.assertIsNone(result["measurement"])
            self.assertIsNone(result["exportId"])
            self.assertEqual(path.read_bytes(), other.read_bytes())

    def test_header_frame_bound_digest_checked_before_ffmpeg(self):
        _, path = self.export()
        record = self.session.export_receipt
        with patch.object(meter, "trusted_ffmpeg", return_value="/not-executed"), \
                patch.object(meter, "_run") as ff:
            for invalid in (replace(record, digest=bytes(32)),
                            replace(record, report={"frames": meter.MAX_FRAMES+1})):
                with self.assertRaises(Conflict):
                    meter.measure(invalid, lambda: False)
            altered = b"JUNK" + path.read_bytes()[4:]
            path.write_bytes(altered)
            record = replace(record, signature=identity(path.stat()), digest=hashlib.sha256(altered).digest())
            with self.assertRaises(Conflict):
                meter.measure(record, lambda: False)
            ff.assert_not_called()

    def test_timeout_log_bound_and_close_reap_the_only_worker(self):
        key, path = self.export()
        contents = path.read_bytes()
        popen, children, launched = subprocess.Popen, [], threading.Event()
        def child(cmd, **kwargs):
            self.assertNotIn(str(path), cmd)
            self.assertIn("pipe:0", cmd)
            self.assertEqual(kwargs["env"], {"LC_ALL": "C"})
            program = "import os,time;" + behavior + ";time.sleep(30)"
            process = popen([sys.executable, "-ISBc", program], **kwargs)
            children.append(process)
            launched.set()
            return process
        with patch.object(meter, "trusted_ffmpeg", return_value="/not-executed"), \
                patch.object(meter.subprocess, "Popen", child):
            behavior = "os.close(2)"
            with patch.object(meter, "TIMEOUT", .25):
                timed = self.settle("measure", key, error=True)
            self.assertIn("thời gian", timed["job"]["message"])
            behavior = "os.write(2,b'X'*70000)"
            oversized = self.settle("measure", key, error=True)
            self.assertIsNone(oversized["measurement"])
            self.assertNotIn("XXXX", oversized["job"]["message"])
            launched.clear()
            behavior = "pass"
            self.api("measure", key)
            self.assertTrue(launched.wait(5))
            self.api("measure", key, status=409)
            self.api("export", {"revision": 3}, status=409)
            start = monotonic()
            self.session.close()
            self.assertLess(monotonic()-start, 3.)
        self.assertEqual(len(children), 3)
        self.assertTrue(all(p.poll() is not None for p in children))
        self.assertIsNone(self.session.measurement)
        self.assertEqual(path.read_bytes(), contents)


if os.environ.get("STILLMIX_CHECK_TRUE_PEAK") == "1":
    class RealMeter(unittest.TestCase):
        def test_local_ffmpeg_first_last_short_silent_and_gated_audio(self):
            binary = meter.trusted_ffmpeg()
            self.assertIsNotNone(binary)
            pulse = round(.8 * (2**23-1)).to_bytes(3, "little", signed=True) * 2
            quiet = round(10**(-90/20) * (2**23-1)).to_bytes(3, "little", signed=True) * 2
            def run(data, sample=-1.9382):
                with tempfile.TemporaryFile(buffering=0) as f:
                    f.write(data)
                    f.seek(0)
                    frames = len(data)//6
                    log = meter._run(binary, f, frames, lambda: False, monotonic() + 15)
                    return meter._summary(log, frames, sample)
            silence = bytes(6*48_000)
            for edge in (pulse, pulse*2):
                body = silence[len(edge):]
                first, last = run(edge + body), run(body + edge)
                self.assertIsNotNone(first["integratedLufs"])
                self.assertIsNotNone(last["integratedLufs"])
                self.assertEqual(first["truePeakDbtp"], last["truePeakDbtp"])
                self.assertAlmostEqual(first["truePeakDbtp"], .1 if edge == pulse*2 else -1.9, delta=.15)
            self.assertIsNone(run(pulse*19_199)["integratedLufs"])
            self.assertIsNone(run(quiet*48_000, -90.008881)["integratedLufs"])
            self.assertEqual(run(silence, None), {"integratedLufs": None, "truePeakDbtp": None})


if __name__ == "__main__":
    unittest.main()
