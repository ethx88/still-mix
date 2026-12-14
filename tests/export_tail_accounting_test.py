"""Cross-check project-tail accounting after real WAV resampling and trimming."""
import importlib.util
import pathlib
import secrets
import struct
import tempfile
import unittest
import wave
from hashlib import sha256

CHECK = pathlib.Path(__file__).with_name("check-desktop-bridge.py")
SPEC = importlib.util.spec_from_file_location("bridge_tail_fixture", CHECK)
fixture = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(fixture)


class ExportTailAccounting(unittest.TestCase):
    def test_only_the_post_trim_overhang_counts(self):
        bridge = fixture.BridgeWorkflow()
        with tempfile.TemporaryDirectory(prefix="Stillmix-tail-qa-") as root:
            project = pathlib.Path(root) / "project"
            bridge.token = secrets.token_hex(32)
            process = fixture.start_service(project, bridge.token, new_empty=True)
            try:
                bridge.base = f"http://127.0.0.1:{fixture.await_port(process)}"
                state = bridge.json_request("/api/state")
                state = bridge.json_request("/api/mix", {
                    "revision": state["revision"], "trackId": "master", "changes": {"bpm": 200, "bars": 1},
                })
                stems = [
                    ("First tone.wav", 44_100, 44_101, 48_002, 16_000, (100, 46_000), 4_300),
                    ("Second tone.wav", 96_000, 96_001, 48_001, 9_600, (0, 0), 1),
                ]
                checks = {}
                for name, rate, original, converted, start, (trim_in, trim_out), overhang in stems:
                    path = project / "Inputs" / name
                    with wave.open(str(path), "wb") as wav:
                        wav.setparams((1, 2, rate, 0, "NONE", "not compressed"))
                        wav.writeframes((struct.pack("<4h", 0, 1500, 0, -1500) * original)[:2 * original])
                    digest = sha256(path.read_bytes()).digest()
                    state = bridge.json_request("/api/import", {"revision": state["revision"], "name": name})
                    track = next(t for t in state["project"]["tracks"] if t["file"].endswith("/" + name))
                    state = bridge.json_request("/api/mix", {
                        "revision": state["revision"], "trackId": track["id"],
                        "changes": {"startFrame": start, "trimInFrame": trim_in, "trimOutFrame": trim_out, "send": 0},
                    })
                    checks[track["id"]] = (path, digest, original, converted, trim_in, trim_out, overhang)
                bridge.json_request("/api/preview", {"revision": state["revision"]})
                preview = bridge.done("preview")
                before = bridge.media(preview["previewUrl"])
                bridge.json_request("/api/export", {"revision": state["revision"]})
                exported = bridge.done("export")
                output = pathlib.Path(exported["exportPath"])
                self.assertEqual(output.read_bytes(), before)
                report = exported["report"]
                self.assertEqual(report["frames"], 57_600)
                self.assertEqual(report, preview["report"])
                for track in report["tracks"]:
                    path, digest, original, converted, trim_in, trim_out, overhang = checks[track["id"]]
                    self.assertTrue(track["active"])
                    self.assertEqual(track["sourceFrames"], original)
                    self.assertEqual(track["convertedFrames"], converted)
                    self.assertEqual(sha256(path.read_bytes()).digest(), digest)
                    intended = (trim_out or converted) - trim_in
                    placed = track["placedFrames"]
                    self.assertEqual(intended - placed, overhang)
                    self.assertEqual(track["trimmedFrames"], converted - placed)
                    if trim_out:
                        self.assertGreater(track["trimmedFrames"], overhang)
                updated = bridge.json_request("/api/mix", {
                    "revision": state["revision"], "trackId": "master", "changes": {"bars": 2},
                })
                self.assertIsNone(updated["report"])
                self.assertEqual(output.read_bytes(), before)
            finally:
                fixture.stop(process)


if __name__ == "__main__":
    unittest.main()
