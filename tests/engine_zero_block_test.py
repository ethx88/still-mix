"""Regression coverage for exact digital silence in the final WAV encoder."""
from array import array
import errno
import io
import math
from pathlib import Path
import random
import struct
import tempfile
import unittest
from unittest.mock import patch
import wave

from engine import mixer, render, storage


CHUNK = mixer._CHUNK
SCALE = 1 << 23


class ZeroBlockTests(unittest.TestCase):
    def check_pcm(self, frames, events):
        # Independent sample-by-sample oracle, including the RNG sequence
        # after a nonzero input too small to survive 24-bit quantization.
        data = array("d", [0., -0.]) * frames
        expected = bytearray(6 * frames)
        peaks = [0.] * 96
        rand = random.Random(0x51A7).random
        for index, value in sorted(events.items()):
            data[index] = value
            code = round(value * SCALE + (rand() - rand()))
            expected[index*3:index*3+3] = code.to_bytes(3, "little", signed=True)
            k = (index // 2) * len(peaks) // frames
            peaks[k] = max(peaks[k], abs(code) / SCALE)
        out = io.BytesIO()
        checks = []
        actual = mixer._encode(io.BytesIO(data.tobytes()), out, frames, 1.,
                               lambda: checks.append(True))
        self.assertEqual(len(checks), math.ceil(frames / CHUNK))
        self.assertEqual(actual, (peaks, 0))
        with wave.open(io.BytesIO(out.getvalue()), "rb") as wav:
            self.assertEqual(wav.getnframes(), frames)
            self.assertEqual(wav.readframes(frames), expected)

    def test_signed_zeros_and_partial_final_block(self):
        self.check_pcm(1, {})
        self.check_pcm(3 * CHUNK + 19, {})
        self.check_pcm(3 * CHUNK + 19, {0: -.5, 4 * CHUNK: .25})

    def test_last_word_tiny_negative_advances_dither_and_does_not_erase_peaks(self):
        frames = 4 * CHUNK + 19
        events = {2 * CHUNK - 1: .75, 6 * CHUNK - 1: -math.ulp(0.), 2 * frames - 1: -.83}
        events.update({6 * CHUNK + j: .23456789 for j in range(43)})
        self.check_pcm(frames, events)

    def test_short_spool_still_raises(self):
        with self.assertRaises(EOFError):
            mixer._encode(io.BytesIO(bytes(16 * CHUNK - 8)), io.BytesIO(), CHUNK, 1.)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        with wave.open(str(self.root / "impulse.wav"), "wb") as w:
            w.setparams((2, 2, 48000, 1, "NONE", ""))
            w.writeframes(struct.pack("<hh", 26000, -1200))
        self.out = self.root / "new.wav"
        self.track = {"id": "w", "instrument": "wav", "file": "impulse.wav",
                      "startFrame": 57599}
        self.song = {"name": "Late", "bpm": 200, "bars": 1, "tracks": [self.track]}

    def test_room_output_remains_after_dry_track_ends(self):
        self.track.update(startFrame=CHUNK-1, send=.84)
        render(self.song, self.out, asset_root=self.root)
        with wave.open(str(self.out), "rb") as wav:
            wav.setpos(CHUNK)
            self.assertTrue(any(wav.readframes(CHUNK)))

    def test_silent_writes_keep_capacity_cancellation_and_enospc_guards(self):
        (self.root / "older.wav").write_bytes(b"untouched")
        before = {p.name: p.read_bytes() for p in self.root.iterdir()}
        write = wave.Wave_write.writeframesraw
        need = 22 * 57600 + 44 + storage.MARGIN_BYTES
        for action, error, count in (("capacity", storage.InsufficientSpace, 0),
                                     ("cancel", mixer.RenderCancelled, 1),
                                     ("disk", OSError, 2)):
            writes = []

            def checked_write(wav, data):
                self.assertEqual(data, bytes(6 * CHUNK))
                writes.append(len(data))
                if action == "disk" and len(writes) == 2:
                    raise OSError(errno.ENOSPC, "simulated disk full")
                write(wav, data)

            free = need - 1 if action == "capacity" else need
            with patch.object(storage, "_volume", return_value=(1, free)), \
                 patch.object(wave.Wave_write, "writeframesraw", checked_write), self.assertRaises(error) as caught:
                render(self.song, self.out, asset_root=self.root,
                       cancel=lambda: action == "cancel" and bool(writes))
            if action == "disk":
                self.assertEqual(caught.exception.errno, errno.ENOSPC)
            self.assertEqual(len(writes), count)
            self.assertEqual({p.name: p.read_bytes() for p in self.root.iterdir()}, before)


if __name__ == "__main__":
    unittest.main()
