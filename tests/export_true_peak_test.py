"""Cross-check a synthetic inter-sample peak through the desktop export meter."""
import importlib.util
import pathlib
import re
import secrets
import shutil
import struct
import subprocess
import tempfile
import unittest
import wave
from hashlib import sha256

CHECK = pathlib.Path(__file__).with_name("check-desktop-bridge.py")
SPEC = importlib.util.spec_from_file_location("bridge_meter_fixture", CHECK)
fixture = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(fixture)


@unittest.skipUnless(shutil.which("ffmpeg"), "optional FFmpeg not installed")
class ExportTruePeak(unittest.TestCase):
    def test_meter_reports_peak_above_zero_without_altering_audio(self):
        # Reuse the real authenticated loopback harness, not a mock measurement.
        bridge = fixture.BridgeWorkflow()
        with tempfile.TemporaryDirectory(prefix="Stillmix-peak-qa-") as root:
            project = pathlib.Path(root) / "project"
            bridge.token = secrets.token_hex(32)
            process = fixture.start_service(project, bridge.token, new_empty=True)
            try:
                bridge.base = f"http://127.0.0.1:{fixture.await_port(process)}"
                state = bridge.json_request("/api/state")
                self.assertTrue(state["measurementAvailable"])
                state = bridge.json_request("/api/mix", {
                    "revision": state["revision"], "trackId": "master",
                    "changes": {"bpm": 200, "bars": 1, "masterDb": 0},
                })
                # 12 kHz sampled at the two midpoints of each half-wave. This
                # stress tone has a higher reconstructed peak than its PCM peak.
                source = project / "Inputs" / "Quarter-sample tone.wav"
                with wave.open(str(source), "wb") as wav:
                    wav.setparams((2, 2, 48_000, 0, "NONE", "not compressed"))
                    wav.writeframes(struct.pack("<8h", *([30_000] * 4 + [-30_000] * 4)) * 14_400)
                source_digest = sha256(source.read_bytes()).digest()
                state = bridge.json_request("/api/import", {"revision": state["revision"], "name": source.name})
                state = bridge.json_request("/api/mix", {
                    "revision": state["revision"], "trackId": state["project"]["tracks"][0]["id"],
                    "changes": {"gainDb": 0, "pan": 0, "send": 0},
                })
                bridge.json_request("/api/preview", {"revision": state["revision"]})
                preview = bridge.done("preview")
                pcm = bridge.media(preview["previewUrl"])
                bridge.json_request("/api/export", {"revision": state["revision"]})
                exported = bridge.done("export")
                out = pathlib.Path(exported["exportPath"])
                self.assertEqual(out.read_bytes(), pcm)
                self.assertIsNone(exported["measurement"])
                bridge.json_request("/api/measure", {"revision": exported["revision"], "exportId": exported["exportId"]})
                measured = bridge.done("measure")
                peak = measured["measurement"]["truePeakDbtp"]
                ref = subprocess.run([
                    shutil.which("ffmpeg"), "-hide_banner", "-i", str(out), "-af",
                    "adelay=256S:all=1,apad=pad_len=256,ebur128=peak=true:framelog=verbose", "-f", "null", "-",
                ], capture_output=True, text=True, check=True, timeout=10)
                estimates = re.findall(r"Peak:\s+(-?\d+\.\d+) dBFS", ref.stderr)
                self.assertTrue(estimates)
                self.assertEqual(peak, float(estimates[-1]))
                self.assertGreater(peak, 1.8)
                self.assertLess(peak, 2.3)
                self.assertAlmostEqual(exported["report"]["peakDb"], -1.0, places=2)
                self.assertEqual(measured["revision"], exported["revision"])
                self.assertEqual(measured["exportPath"], exported["exportPath"])
                self.assertEqual(measured["previewUrl"], preview["previewUrl"])
                self.assertEqual(measured["report"], exported["report"])
                self.assertEqual(out.read_bytes(), pcm)
                self.assertEqual(sha256(source.read_bytes()).digest(), source_digest)
            finally:
                fixture.stop(process)


if __name__ == "__main__":
    unittest.main()
