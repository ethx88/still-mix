"""The final PCM24 packer preserves little-endian signed words after clipping."""
from array import array
import io
import random
import unittest
from unittest.mock import patch
import wave

from engine import mixer


SCALE = 1 << 23


def oracle(words):
    return b"".join(word.to_bytes(3, "little", signed=True) for word in words)


class Pack24Tests(unittest.TestCase):
    def test_signed_limits_byte_carries_and_partial_groups(self):
        values = (-SCALE, SCALE - 1, -SCALE + 1, -65537, -65536, -65535,
                  -257, -256, -255, -1, 0, 1, 255, 256, 65535, 65536, 65537)
        for count in (0, 1, 17, 2047, 2048, 2049, 4097, 2 * mixer._CHUNK):
            with self.subTest(count=count):
                words = [values[i % len(values)] for i in range(count)]
                self.assertEqual(mixer._pack24(words), oracle(words))

    def test_clip_after_dither_before_pack_and_partial_last_block(self):
        frames = mixer._CHUNK + 11
        pattern = (-2., 2., 0., -0., -.125, .12345678, -1., 1., -1. / SCALE)
        signal = array("d", (pattern[i % len(pattern)] for i in range(2 * frames)))
        rand = random.Random(0x51A7).random
        codes = []
        clipped = 0
        peaks = [0.] * 96
        for index, x in enumerate(signal):
            value = round(x * SCALE + (rand() - rand())) if x else 0
            word = max(-SCALE, min(SCALE - 1, value))
            clipped += word != value
            codes.append(word)
            k = (index // 2) * len(peaks) // frames
            peaks[k] = max(peaks[k], abs(word) / SCALE)
        self.assertGreater(clipped, 0)
        dst = io.BytesIO()
        actual = mixer._encode(io.BytesIO(signal.tobytes()), dst, frames, 1.)
        self.assertEqual(actual, (peaks, clipped))
        with wave.open(io.BytesIO(dst.getvalue()), "rb") as wav:
            self.assertEqual(wav.getparams()[:4], (2, 3, 48000, frames))
            self.assertEqual(wav.readframes(frames), oracle(codes))

    def test_cancel_still_stops_before_packing_another_block(self):
        frames = mixer._CHUNK + 1
        source = io.BytesIO(array("d", [-.5, .25]).tobytes() * frames)
        dst = io.BytesIO()
        with patch.object(mixer, "_pack24", wraps=mixer._pack24) as pack:
            with self.assertRaises(mixer.RenderCancelled):
                mixer._encode(source, dst, frames, 1., cancel=lambda: pack.called)
            pack.assert_called_once()
        self.assertEqual(source.tell(), 16 * mixer._CHUNK)
        self.assertEqual(len(dst.getvalue()), 44 + 6 * mixer._CHUNK)


if __name__ == "__main__":
    unittest.main()
