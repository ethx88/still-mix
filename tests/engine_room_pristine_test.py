"""Skip the unexcited room's zero feedback arithmetic, not its clock or dry additions."""
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch
import wave

from engine import mixer

DELAYS = (1451, 2311, 3547)


def doubles(values):
    return struct.pack(f"<{len(values)}d", *values)


class Reference:
    """Chronological sample history, independent of the circular delay slots."""
    def __init__(self):
        self.histories = ([], [], [])

    def apply(self, left, right, aux):
        a, b, c = self.histories
        for i, dry in enumerate(aux):
            t = len(a)
            x = a[t - DELAYS[0]] if t >= DELAYS[0] else 0.
            y = b[t - DELAYS[1]] if t >= DELAYS[1] else 0.
            z = c[t - DELAYS[2]] if t >= DELAYS[2] else 0.
            a.append(dry + .33 * y - .12 * z)
            b.append(dry + .29 * z + .16 * x)
            c.append(dry + .37 * x - .09 * y)
            left[i] += .39 * x + .21 * z
            right[i] += .36 * y + .19 * z

    def slots(self, history, size):
        result = [0.] * size
        first = max(0, len(history) - size)
        for i in range(first, len(history)):
            result[i % size] = history[i]
        return result


class ObservedDelay(list):
    def __init__(self, samples):
        super().__init__(samples)
        self.reads = self.writes = 0

    def __getitem__(self, key):
        self.reads += 1
        return super().__getitem__(key)

    def __setitem__(self, key, value):
        self.writes += 1
        return super().__setitem__(key, value)


class RoomPristineTests(unittest.TestCase):
    def test_exact_zero_prefix_keeps_signed_dry_clock_and_delay_state(self):
        actual, reference = mixer._Room(), Reference()
        actual.a, actual.b, actual.c = [ObservedDelay(x) for x in (actual.a, actual.b, actual.c)]
        long_zero = [0., -0.] * 4096
        tiny = [0.] * 11 + [5e-324]  # not an amplitude threshold
        pulse = [0.] * 73 + [-.125, .0625, 0., -.25]
        chunks = [[-0.], [], long_zero, [0.] * 3549, [0.] * 17,
                  tiny, [0.] * 8193, pulse, [0.] * 10001, [0., -0.] * 4097,
                  [.13, -.13, -0.], [0.] * 77]
        excited = False
        clock = 0
        for aux in chunks:
            left = [-0. if i % 3 == 0 else (i % 9 - 4) / 64 for i in range(len(aux))]
            right = [-0. if i % 5 == 0 else (i % 11 - 5) / 32 for i in range(len(aux))]
            l, r = left[:], right[:]
            delays = (actual.a, actual.b, actual.c)
            before = [(x.reads, x.writes) for x in delays]
            reference.apply(l, r, aux)
            actual.apply(left, right, aux)
            excited |= any(aux)
            clock += len(aux)
            self.assertEqual(actual.time, clock)
            self.assertEqual(doubles(left), doubles(l))
            self.assertEqual(doubles(right), doubles(r))
            count = len(aux) if excited else 0
            self.assertEqual([(x.reads-a, x.writes-b) for x, (a,b) in zip(delays, before)], [(count,count)]*3)
            self.assertEqual(actual.pristine, not excited)
            for delay, history, size in zip(delays, reference.histories, DELAYS):
                self.assertEqual(doubles(delay), doubles(reference.slots(history, size)))

    def test_renderer_matches_chronological_room_with_mixed_wavs_and_controls(self):
        def ref_apply(room, left, right, aux):
            if not hasattr(room, "_test_reference"):
                room._test_reference = Reference()
            room._test_reference.apply(left, right, aux)
            room.time += len(aux)

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            tracks, pins = [], {}
            # Stereo independent dry, mono delayed wet, stereo mixed-rate wet.
            for i, (rate, ch, bits) in enumerate(((48000, 2, 16), (44100, 1, 24), (96000, 2, 32))):
                path = root / f"diagnostic{i}.wav"
                w = bits // 8
                samples = 7401 + 811*i
                with wave.open(str(path), "wb") as out:
                    out.setparams((ch,w,rate,0,"NONE",""))
                    data=bytearray()
                    for j in range(samples):
                        for c in range(ch):
                            v = 0 if j % 7 == 0 else ((j*7919+c*317)%18001-9000)
                            data.extend((v*(1<<(bits-16))).to_bytes(w,"little",signed=True))
                    out.writeframes(data)
                pins[path] = path.read_bytes()
                tracks.append(dict(id=f"stem{i}", file=path.name, instrument="wav", gainDb=-6,
                                   pan=[0,-1,.25][i], send=[0,.37,.19][i],
                                   startFrame=[0,2*mixer._CHUNK+7,3*mixer._CHUNK-1][i],
                                   trimInFrame=17, trimOutFrame=1103+i*91,
                                   fadeInFrames=19, fadeOutFrames=37,
                                   lowDb=[0,3,0][i], highDb=[0,0,-4][i]))
            variants = []
            variants.append((tracks, True))
            # Active wet from the very first block, then ordinary feedback tail.
            variants.append(([{**t,"startFrame":0} for t in tracks], False))
            # All source wet gains removed: no Room instance.
            variants.append(([{**t,"send":0} for t in tracks], True))
            # Exact aux zero via stereo antisymmetry, despite nonzero dry output.
            anti = root / "opposites.wav"
            with wave.open(str(anti),"wb") as f:
                f.setparams((2,2,48000,0,"NONE",""));f.writeframes(struct.pack("<hh",4096,-4096)*19001)
            pins[anti]=anti.read_bytes()
            variants.append(([dict(id="opposites",file=anti.name,instrument="wav",send=.75)],False))
            for i, (rows, comp) in enumerate(variants):
                with self.subTest(variant=i):
                    project = dict(name="Room control", bpm=137, bars=1, masterDb=0, masterComp=comp, tracks=rows)
                    a,b = root/f"reference{i}.wav",root/f"actual{i}.wav"
                    counts=[]
                    def check():
                        counts.append(1)
                        return False
                    with patch.object(mixer._Room,"apply",ref_apply):
                        ra=mixer.render(project,a,asset_root=root,cancel=check)
                    count=len(counts);counts.clear()
                    rb=mixer.render(project,b,asset_root=root,cancel=check)
                    self.assertEqual(len(counts),count)
                    self.assertEqual(ra,rb)
                    self.assertEqual(a.read_bytes(),b.read_bytes())
                    self.assertTrue(all(path.read_bytes()==data for path,data in pins.items()))

    def test_cancel_during_pristine_prefix_does_not_publish(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            source=root/"diagnostic.wav"
            with wave.open(str(source),"wb") as out:
                out.setparams((1,2,48000,0,"NONE",""));out.writeframes(struct.pack("<h",-8192)*17)
            source_bytes=source.read_bytes()
            old=root/"old.wav";old.write_bytes(b"existing fixture")
            dest=root/"new.wav"
            project=dict(name="Prefix cancel",bpm=120,bars=1,masterDb=0,
                         tracks=[dict(id="late",file=source.name,instrument="wav",send=.6,startFrame=3*mixer._CHUNK+2)])
            called=[]
            original=mixer._Room.apply
            def mark(room,left,right,aux):
                original(room,left,right,aux)
                called.append((room.time,any(aux)))
            with patch.object(mixer._Room,"apply",mark):
                with self.assertRaises(mixer.RenderCancelled):
                    mixer.render(project,dest,asset_root=root,cancel=lambda:len(called)>=2)
            self.assertEqual(called,[(mixer._CHUNK,False),(2*mixer._CHUNK,False)])
            self.assertFalse(dest.exists())
            self.assertEqual(source.read_bytes(),source_bytes)
            self.assertEqual(old.read_bytes(),b"existing fixture")

if __name__=="__main__":
    unittest.main()

