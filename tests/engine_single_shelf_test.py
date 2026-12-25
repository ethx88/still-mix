"""Only the active shelf of a fixed offline EQ needs history."""
from pathlib import Path
import copy
import math
import struct
import tempfile
import unittest
from unittest.mock import patch
import wave

from engine import mixer

CHUNK = mixer._CHUNK


def unpruned(tone, samples):
    """Independent two-state reference; the zero-coefficient term is explicit."""
    k_low = math.tan(math.pi * 180 / 48000)
    k_high = math.tan(math.pi * 4200 / 48000)
    a, b = k_low / (1 + k_low), k_high / (1 + k_high)
    if not tone.low and not tone.high:
        return
    left, right = tone.lo_state, tone.hi_state
    for i, v in enumerate(samples):
        low = left + (v - left) * a
        high = right + (v - right) * b
        left, right = 2 * low - left, 2 * high - right
        samples[i] = v + tone.low * low + tone.high * (v - high)
    tone.lo_state, tone.hi_state = left, right


def values(n):
    data = [((i * 17391) % 65535 - 32767) / 32768 for i in range(n)]
    for i in range(0, n, 31):
        data[i] = -0.0 if i % 2 else 0.0
    data[0:4] = [-0.0, 5e-324, -5e-324, -0.0]
    return data


class SingleShelfTests(unittest.TestCase):
    def test_single_active_history_and_nonzero_float_bits(self):
        for low, high in ((6, 0), (-7.5, 0), (0, 5.5), (0, -12)):
            with self.subTest(low=low, high=high):
                actual = mixer._Tone(dict(lowDb=low, highDb=high))
                reference = mixer._Tone(dict(lowDb=low, highDb=high))
                for chunk in (values(CHUNK), values(13), [0.] * CHUNK, values(1), [0.] * 31):
                    x, y = chunk[:], chunk[:]
                    actual.apply(x)
                    unpruned(reference, y)
                    # Both signs of exact zero are silence; nonzero doubles
                    # and the active recurrence must be identical bitwise.
                    self.assertEqual(x, y)
                    self.assertEqual(
                        b"".join(struct.pack("<d", v) for v in x if v),
                        b"".join(struct.pack("<d", v) for v in y if v))
                    if low:
                        self.assertEqual(actual.lo_state, reference.lo_state)
                        self.assertEqual(actual.hi_state, 0.)
                    else:
                        self.assertEqual(actual.hi_state, reference.hi_state)
                        self.assertEqual(actual.lo_state, 0.)

    def test_both_shelves_and_flat_preserve_old_state(self):
        for low, high in ((0, 0), (6, -4), (-3, 4), (-12, -12)):
            x, y = values(CHUNK + 7), values(CHUNK + 7)
            actual = mixer._Tone(dict(lowDb=low, highDb=high))
            reference = mixer._Tone(dict(lowDb=low, highDb=high))
            actual.apply(x)
            unpruned(reference, y)
            self.assertEqual(struct.pack(f"<{len(x)}d", *x), struct.pack(f"<{len(y)}d", *y))
            self.assertEqual((actual.lo_state, actual.hi_state), (reference.lo_state, reference.hi_state))

    def test_exact_render_with_mixed_stems_fades_room_and_master(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            tracks, pins = [], {}
            for i, (rate, channels, bits) in enumerate(((44100, 2, 24), (48000, 1, 16), (96000, 2, 32))):
                name = f"diagnostic{i}.wav"
                path = root / name
                raw = bytearray()
                width = bits // 8
                for j in range(8193 + i * 31):
                    for c in range(channels):
                        v = 0 if j % 13 == 0 else ((j * 7919 + c * 317) % 24001 - 12000)
                        raw.extend((v * (1 << (bits - 16))).to_bytes(width, "little", signed=True))
                with wave.open(str(path), "wb") as out:
                    out.setparams((channels, width, rate, 0, "NONE", ""))
                    out.writeframes(raw)
                pins[path] = path.read_bytes()
                tracks.append(dict(id=f"stem{i}", instrument="wav", file=name, gainDb=-4,
                                   startFrame=8191 + i, trimInFrame=3, trimOutFrame=1307 + i * 101,
                                   fadeInFrames=17, fadeOutFrames=37, lowDb=6 if i != 1 else 0,
                                   highDb=-7 if i == 1 else 0, pan=[-1, .2, 1][i], send=.37))
            project = dict(name="One shelf", bpm=137, bars=1, masterDb=0, masterComp=True, tracks=tracks)
            saved = copy.deepcopy(project)
            a, b = root / "reference.wav", root / "actual.wav"
            with patch.object(mixer._Tone, "apply", unpruned):
                report_a = mixer.render(project, a, asset_root=root)
            report_b = mixer.render(project, b, asset_root=root)
            self.assertEqual(report_b, report_a)
            self.assertEqual(a.read_bytes(), b.read_bytes())
            self.assertEqual(project, saved)
            self.assertTrue(all(p.read_bytes() == content for p, content in pins.items()))

    def test_cancellation_after_active_filter_keeps_source_and_existing_output(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            p = root / "source.wav"
            with wave.open(str(p), "wb") as out:
                out.setparams((1, 2, 48000, 0, "NONE", ""))
                out.writeframes(struct.pack("<hh", -4096, 3072) * CHUNK)
            before = p.read_bytes()
            old = root / "old.wav"
            old.write_bytes(b"existing fixture")
            dest = root / "new.wav"
            project = dict(name="Cancel", bpm=137, bars=1, masterDb=0,
                           tracks=[dict(id="stem", instrument="wav", file=p.name, highDb=3)])
            reached = False
            apply = mixer._Tone.apply
            def tick(tone, data):
                nonlocal reached
                apply(tone, data)
                if tone.high:
                    reached = True
            with patch.object(mixer._Tone, "apply", tick):
                with self.assertRaises(mixer.RenderCancelled):
                    mixer.render(project, dest, asset_root=root, cancel=lambda: reached)
            self.assertTrue(reached)
            self.assertFalse(dest.exists())
            self.assertEqual(p.read_bytes(), before)
            self.assertEqual(old.read_bytes(), b"existing fixture")
