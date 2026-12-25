"""Exact integer PCM normalization and bounded 40 s waveform over HTTP."""
import importlib.util
import io
import pathlib
import random
import secrets
import tempfile
import unittest
import wave

from engine import pcm
from service import clip_peaks

CHECK = pathlib.Path(__file__).with_name("check-desktop-bridge.py")
SPEC = importlib.util.spec_from_file_location("bridge_wave_limit_fixture", CHECK)
fixture = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(fixture)


class IntegerClipPeaks(unittest.TestCase):
    def test_all_input_widths_match_float_baseline(self):
        rng = random.Random(24)
        for bits in (16, 24, 32):
            for channels in (1, 2):
                scale = 1 << (bits - 1)
                for frames in (1, 2, 95, 96, 4095, 4096):
                    for impulse in (None, -scale, scale-1):
                        n = channels * frames
                        values = [rng.randrange(-scale // 2, scale // 2) for _ in range(n)]
                        if impulse is not None:
                            values[-1] = impulse
                        raw = b"".join(x.to_bytes(bits//8, "little", signed=True) for x in values)
                        old = pcm.samples(io.BytesIO(raw), channels, bits, frames)
                        self.assertEqual(clip_peaks._pcm_peak(io.BytesIO(raw), channels, bits, frames),
                                         max(max(old), -min(old)))
                with self.assertRaises(ValueError):
                    clip_peaks._pcm_peak(io.BytesIO(raw[:-1]), channels, bits, frames)

    def test_zero_blocks_are_exact_and_cannot_hide_tiny_or_truncated_samples(self):
        from unittest.mock import patch

        for bits in (16, 24, 32):
            width = bits // 8
            scale = 1 << (bits - 1)
            for channels in (1, 2):
                for frames in (1, 95, 4095, 4096):
                    with self.subTest(bits=bits, channels=channels, frames=frames):
                        size = frames * channels * width
                        # A complete all-zero integer PCM block needs no word
                        # expansion. A short read must still fail, even if zero.
                        with patch.object(clip_peaks.struct, "unpack",
                                          side_effect=AssertionError("unnecessary word expansion")):
                            self.assertEqual(
                                clip_peaks._pcm_peak(io.BytesIO(bytes(size)), channels, bits, frames), 0.)
                            with self.assertRaises(ValueError):
                                clip_peaks._pcm_peak(io.BytesIO(bytes(size - 1)), channels, bits, frames)
                        # One nonzero byte may be the quietest signed sample in
                        # either channel, at either limit of a partial block.
                        for offset in (0, size - width):
                            for value in (1, -1, -scale, scale - 1):
                                raw = bytearray(size)
                                raw[offset:offset + width] = value.to_bytes(width, "little", signed=True)
                                self.assertEqual(
                                    clip_peaks._pcm_peak(io.BytesIO(raw), channels, bits, frames),
                                    abs(value) / scale)
        # Unsupported unsigned PCM8 and an impossible empty block do not
        # receive the new silence shortcut.
        with self.assertRaises(clip_peaks.struct.error):
            clip_peaks._pcm_peak(io.BytesIO(b"\0"), 1, 8, 1)
        with self.assertRaises(ValueError):
            clip_peaks._pcm_peak(io.BytesIO(b""), 1, 16, 0)

    def test_40_second_boundary_24_bit_opposite_phase(self):
        bridge = fixture.BridgeWorkflow()
        with tempfile.TemporaryDirectory(prefix="Stillmix-measure-limit-") as root:
            project = pathlib.Path(root) / "project"
            bridge.token = secrets.token_hex(32)
            process = fixture.start_service(project, bridge.token, new_empty=True)
            try:
                bridge.base = f"http://127.0.0.1:{fixture.await_port(process)}"
                state = bridge.json_request("/api/state")
                state = bridge.json_request("/api/mix", {"revision": state["revision"], "trackId": "master",
                                                        "changes": {"bars": 21,"bpm": 120}})
                path = project / "Inputs" / "Long pulse.wav"
                # At 96 kHz the final pair of source frames occupies one 48 kHz interval.
                # Put full-scale negative in one channel; do not cancel its other channel.
                with wave.open(str(path), "wb") as w:
                    w.setparams((2,3,96000,0,"NONE",""))
                    for _ in range(40):
                        w.writeframesraw(bytes(6*96000))
                    w.writeframesraw(bytes(12))
                tail = (0x7fffff).to_bytes(3,"little") + (-0x800000).to_bytes(3,"little",signed=True)
                with path.open("r+b") as f:
                    f.seek(44+6*(40*96000-1))
                    f.write(tail)

                state = bridge.json_request("/api/import", {"revision": state["revision"], "name": path.name})
                id = state["project"]["tracks"][0]["id"]
                measure = lambda s: bridge.json_request("/api/clip-peaks",
                                   {"revision":s["revision"],"trackId":id})
                self.assertIsNone(measure(state)["sourcePeaks"])
                self.assertNotIn("sourcePeaks", bridge.json_request("/api/state"))
                selected = bridge.json_request("/api/mix", {"revision":state["revision"],"trackId":id,
                                                            "changes":{"trimInFrame":0,"trimOutFrame":40*48000}})
                measured = measure(selected)
                self.assertEqual(measured["sourcePeaks"], {"id":id,"frames":40*48000,"bins":[0.]*95+[1.]})
                final = bridge.json_request("/api/state")
                self.assertEqual(final["revision"],selected["revision"])
                self.assertIsNone(final["report"])
                self.assertIsNone(final["previewUrl"])
                self.assertIsNone(final["exportPath"])
            finally:
                fixture.stop(process)
