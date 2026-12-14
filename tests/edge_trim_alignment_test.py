"""Check that non-destructive WAV edge trims preserve the retained sample clock."""
import importlib.util
import pathlib
import secrets
import struct
import tempfile
import unittest
import wave
from hashlib import sha256

CHECK = pathlib.Path(__file__).with_name("check-desktop-bridge.py")
SPEC = importlib.util.spec_from_file_location("bridge_edge_fixture", CHECK)
fixture = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(fixture)


def peak_index(data, approximate, width=96):
    first = approximate - width
    last = approximate + width
    return max(range(first, last + 1),
               key=lambda frame: abs(int.from_bytes(data[44+6*frame:47+6*frame], "little", signed=True)))


def is_silent(data, mid, width=96):
    return not any(data[44+6*(mid-width):44+6*(mid+width+1)])


class EdgeTrimAlignment(unittest.TestCase):
    def test_left_and_right_trim_preserve_midpoint_at_mixed_source_rates(self):
        for rate in (44100, 96000):
            with self.subTest(rate=rate):
                self.run_rate(rate)

    def run_rate(self, rate):
        bridge = fixture.BridgeWorkflow()
        with tempfile.TemporaryDirectory(prefix="Stillmix-edge-qa-") as root:
            project = pathlib.Path(root) / "project"
            bridge.token = secrets.token_hex(32)
            process = fixture.start_service(project, bridge.token, new_empty=True)
            try:
                bridge.base = f"http://127.0.0.1:{fixture.await_port(process)}"
                state = bridge.json_request("/api/state")
                state = bridge.json_request("/api/mix", {
                    "revision": state["revision"], "trackId": "master", "changes": {"bars": 1, "bpm": 200},
                })
                path = project / "Inputs" / "Three markers.wav"
                source = bytearray(2*rate)
                marks = (rate//10, round(rate*.435), round(rate*.75))
                for index in marks:
                    struct.pack_into("<h", source, 2*index, 18_000)
                with wave.open(str(path), "wb") as wav:
                    wav.setparams((1, 2, rate, 0, "NONE", "not compressed"))
                    wav.writeframes(source)
                digest = sha256(path.read_bytes()).digest()
                state = bridge.json_request("/api/import", {"revision": state["revision"], "name": path.name})
                track = next(t for t in state["project"]["tracks"] if t["file"].endswith("/"+path.name))
                identifier = track["id"]
                def change(st, patch):
                    return bridge.json_request("/api/mix", {"revision": st["revision"], "trackId": identifier, "changes": patch})
                def render(st):
                    bridge.json_request("/api/preview", {"revision": st["revision"]})
                    ready = bridge.done("preview")
                    return ready, bridge.media(ready["previewUrl"])
                state = change(state, {"startFrame": 6000, "gainDb": 0, "pan": -1, "send": 0})
                original, dry = render(state)
                first, mid, last = [6000+round(at*48000/rate) for at in marks]
                self.assertFalse(any(is_silent(dry, center) for center in (first, mid, last)))
                midpoint = peak_index(dry, mid)
                # Moving the left edge right by 9600 project samples is one
                # atomic update: it advances both the source in-point and clip.
                left = change(state, {"startFrame": 15600, "trimInFrame": 9600, "trimOutFrame": 0})
                self.assertEqual(left["revision"], state["revision"] + 1)
                ready, after_left = render(left)
                self.assertTrue(is_silent(after_left, first))
                self.assertFalse(is_silent(after_left, last))
                self.assertEqual(peak_index(after_left, mid), midpoint)
                right = change(left, {"trimInFrame": 9600, "trimOutFrame": 28800})
                self.assertEqual(right["revision"], left["revision"] + 1)
                proof, after_both = render(right)
                selected = next(t for t in proof["project"]["tracks"] if t["id"] == identifier)
                self.assertEqual(selected["startFrame"], 15600)
                self.assertEqual(proof["report"]["frames"], 57600)
                self.assertTrue(is_silent(after_both, first))
                self.assertTrue(is_silent(after_both, last))
                self.assertFalse(is_silent(after_both, mid))
                self.assertEqual(peak_index(after_both, mid), midpoint)
                bridge.json_request("/api/export", {"revision": right["revision"]})
                output = pathlib.Path(bridge.done("export")["exportPath"])
                self.assertEqual(output.read_bytes(), after_both)
                # Reapply the original controls and compare whole WAV, not just
                # the marker. UI undo/redo commands are checked separately.
                undone = change(right, {"startFrame": 6000, "trimInFrame": 0, "trimOutFrame": 0})
                _, restored = render(undone)
                self.assertEqual(restored, dry)
                self.assertEqual(sha256(path.read_bytes()).digest(), digest)
            finally:
                fixture.stop(process)


if __name__ == "__main__":
    unittest.main()
