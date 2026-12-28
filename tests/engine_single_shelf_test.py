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

    def test_hardpan_stereo_skips_only_discarded_history_and_preserves_raw_mix(self):
        # Fixed offline coefficients, exact endpoints only. The reference
        # always advances both stereo histories, then independently mixes.
        apply = mixer._Tone.apply
        for stereo in (False, True):
            for pan in (-1, math.nextafter(-1., 0.), -.99, 0, .99, math.nextafter(1., 0.), 1):
                with self.subTest(stereo=stereo, pan=pan):
                    track = dict(lowDb=3.5, highDb=-2., gainDb=-6., pan=pan, send=.25)
                    blocks = [(values(n), [v * .5 for v in reversed(values(n))] if stereo else None)
                              for n in (13, CHUNK, 31, CHUNK)]
                    blocks[2] = ([-0.] * 31, [0.] * 31 if stereo else None)
                    test = mixer._Channel(track, ((x[:], y[:] if y is not None else None) for x,y in blocks), stereo)
                    ref_l, ref_r = mixer._Tone(track), mixer._Tone(track)
                    gain = 10 ** (track["gainDb"] / 20)
                    if stereo:
                        a = gain * math.cos(max(0, pan) * math.pi / 2)
                        b = gain * math.cos(min(0, pan) * math.pi / 2)
                    else:
                        a = gain * math.cos((1 + pan) * math.pi / 4)
                        b = gain * math.sin((1 + pan) * math.pi / 4)
                    if pan == 1:
                        a = 0.
                    if pan == -1:
                        b = 0.
                    peak = 0.
                    for x, y in blocks:
                        u = x[:]
                        apply(ref_l, u)
                        if stereo:
                            v = y[:]
                            apply(ref_r, v)
                        else:
                            v = u
                        count = len(u)
                        left, right, aux = [0.] * count, [0.] * count, [0.] * count
                        # Previous finite channel contribution survives the
                        # discarded side's exact zero additions.
                        left[7], right[9] = -.0625, .125
                        expected_l, expected_r, expected_aux = left[:], right[:], aux[:]
                        for i, (xl, yr) in enumerate(zip(u,v)):
                            pl, pr = xl*a, yr*b
                            expected_l[i] += pl
                            expected_r[i] += pr
                            expected_aux[i] += (pl+pr)*track["send"]*.5
                            peak = max(peak, abs(pl), abs(pr))
                        calls = []
                        def witness(tone, data):
                            calls.append(tone)
                            apply(tone, data)
                        with patch.object(mixer._Tone, "apply", witness):
                            test.add(left, right, aux)
                        want = [test.eq_l] if not stereo else [
                            tone for coefficient, tone in ((a,test.eq_l),(b,test.eq_r)) if coefficient != 0.]
                        self.assertEqual(calls, want)
                        for actual, expected in ((left,expected_l),(right,expected_r),(aux,expected_aux)):
                            self.assertEqual(struct.pack(f"<{count}d", *actual),
                                             struct.pack(f"<{count}d", *expected))
                        self.assertEqual(test.peak, peak)
                        # Only the unused stereo state is allowed to differ.
                        lstate = (test.eq_l.lo_state, test.eq_l.hi_state)
                        rstate = (test.eq_r.lo_state, test.eq_r.hi_state)
                        self.assertEqual(lstate, (ref_l.lo_state,ref_l.hi_state) if not stereo or a else (0.,0.))
                        self.assertEqual(rstate, (ref_r.lo_state,ref_r.hi_state) if stereo and b else (0.,0.))

    def test_hardpan_stereo_cancel_after_active_eq_keeps_sources_and_prior_master(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            src, prior, dest = root/"stereo.wav", root/"prior.wav", root/"new.wav"
            with wave.open(str(src), "wb") as wav:
                wav.setparams((2,2,48000,0,"NONE",""))
                wav.writeframes(struct.pack("<hh",-4096,3072) * (CHUNK+17))
            original = src.read_bytes()
            prior.write_bytes(b"prior durable fixture")
            project = dict(name="Cancel hard stereo",bpm=120,bars=1,masterDb=0,
                           tracks=[dict(id="stem",instrument="wav",file=src.name,pan=1,
                                        lowDb=3.5,highDb=-2.,send=.25)])
            apply = mixer._Tone.apply
            calls = []
            def observed(tone, data):
                calls.append(tone)
                apply(tone,data)
            with patch.object(mixer._Tone,"apply",observed):
                with self.assertRaises(mixer.RenderCancelled):
                    mixer.render(project,dest,asset_root=root,cancel=lambda:bool(calls))
            self.assertEqual(len(calls),1)
            self.assertFalse(dest.exists())
            self.assertEqual(src.read_bytes(),original)
            self.assertEqual(prior.read_bytes(),b"prior durable fixture")
