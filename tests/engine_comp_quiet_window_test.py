"""Below-knee spans keep exact detector windows and signed dry samples."""
import math
from pathlib import Path
import random
import struct
import tempfile
import unittest
from unittest.mock import patch
import wave

from engine import mixer
from engine._master_comp import MasterCompressor


FLOOR = 10 ** (-17 / 20)


def floats(values):
    return struct.pack(f"<{len(values)}d", *values)


def state(c):
    return (floats((c.previous, c.current, c.reduction, c.max_reduction)), c.remaining)


class History:
    """Sample-ordered reference: keep each 5-ms window's observed peaks."""
    def __init__(self):
        self.window = []
        self.previous = 0.
        self.reduction = self.max_reduction = 0.

    @property
    def current(self):
        return max([0., *self.window])

    @property
    def remaining(self):
        return 240 - len(self.window)

    def apply(self, left, right, master):
        attack = 1 - math.exp(-1 / (.012 * 48000))
        release = 1 - math.exp(-1 / (.100 * 48000))
        db_to_gain = -math.log(10) / 20
        for i, (x, y) in enumerate(zip(left, right)):
            self.window.append(max(abs(x), abs(y)) * master)
            detector = max(self.previous, self.current)
            if detector <= FLOOR:
                target = 0.
            else:
                level = 20 * math.log10(detector)
                target = (level + 14) * .5 if level >= -11 else (level + 17) ** 2 * .5 / 12
            if target or self.reduction:
                rate = attack if target > self.reduction else release
                self.reduction += rate * (target - self.reduction)
                if not target and self.reduction < 1e-12:
                    self.reduction = 0.
                self.max_reduction = max(self.max_reduction, self.reduction)
                gain = math.exp(db_to_gain * self.reduction)
                left[i], right[i] = x * gain, y * gain
            if len(self.window) == 240:
                self.previous = self.current
                self.window.clear()


class Observed(list):
    def __init__(self, data):
        super().__init__(data)
        self.scalar_reads = self.slices = 0

    def __getitem__(self, index):
        if isinstance(index, slice):
            self.slices += 1
        else:
            self.scalar_reads += 1
        return super().__getitem__(index)


class MasterCompWindowTests(unittest.TestCase):
    def compare(self, actual, history, left, right, master):
        l, r = left[:], right[:]
        history.apply(l, r, master)
        actual.apply(left, right, master)
        self.assertEqual(floats(left), floats(l))
        self.assertEqual(floats(right), floats(r))
        self.assertEqual(state(actual), state(history))

    def test_quiet_spans_exact_boundary_partial_windows_and_no_scalar_reads(self):
        actual, history = MasterCompressor(), History()
        below = math.nextafter(FLOOR, 0.)
        tiny = math.nextafter(0., 1.)
        pos = 0
        for count in (0, 1, 238, 1, 2, 243, 8192, 11, 240, 17):
            with self.subTest(count=count):
                left = Observed([(-0., tiny, -below, FLOOR, .01, -tiny)[(pos+i)%6] for i in range(count)])
                right = Observed([(0., -FLOOR, below, -0., -.04, tiny)[(2*pos+i)%6] for i in range(count)])
                # In a whole below-knee span no scalar detector access is needed.
                self.compare(actual, history, left, right, 1.)
                self.assertEqual(right.scalar_reads, 0)
                self.assertEqual(actual.reduction, 0.)
                self.assertEqual(actual.max_reduction, 0.)
                pos += count

    def test_transition_order_release_and_nonzero_master_gain(self):
        a, h = MasterCompressor(), History()
        rng = random.Random(712)
        for size, gain, mode in ((19, .5, "quiet"), (477, 1., "cross"),
                                 (241, .75, "loud"), (8192, 1., "quiet"),
                                 (239, 2., "cross"), (706, .25, "loud"),
                                 (4096, 3., "loud"), (8191, 1., "quiet")):
            l = [rng.uniform(-.06,.06) for _ in range(size)]
            r = [rng.uniform(-.06,.06) for _ in range(size)]
            if mode == "cross":
                l[0] = FLOOR/gain
                r[len(r)//2] = -math.nextafter(FLOOR/gain, math.inf)
                l[-1] = .61/gain
            elif mode == "loud":
                for i in range(0,size,11):
                    r[i] = -.9/gain
            l[-1] = -0.
            self.compare(a,h,l,r,gain)
        # A real attack must decay using the original per-sample release;
        # returning to a zero envelope can then use quiet spans again.
        for _ in range(25):
            n = 8192
            self.compare(a,h,[-0.]*n,[.003]*n,1.)
        self.assertEqual(a.reduction, 0.)
        self.assertGreater(a.max_reduction, 0.)
        l, r = Observed([-0.,.05]*321), Observed([-.04,0.]*321)
        self.compare(a,h,l,r,1.)
        self.assertEqual(r.scalar_reads, 0)

    def test_real_render_against_chronological_detector_and_cancel(self):
        references = {}
        def reference(comp,left,right,master):
            h = references.setdefault(comp, History())
            h.apply(left,right,master)
            comp.previous, comp.current, comp.remaining = h.previous, h.current, h.remaining
            comp.reduction, comp.max_reduction = h.reduction, h.max_reduction
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            tracks=[]
            pins={}
            for i,(rate,ch,bits) in enumerate(((48000,2,16),(44100,1,24),(96000,2,32))):
                path=root/f"test{i}.wav"
                with wave.open(str(path),"wb") as out:
                    n=24001+i*1301
                    out.setparams((ch,bits//8,rate,n,"NONE",""))
                    data=bytearray()
                    for j in range(n):
                        for k in range(ch):
                            raw = ((j*7919+k*1709)%16001-8000) if (j>13003) else ((j*53+k*113)%901-450)
                            if j%17==0:raw=0
                            data.extend((raw<<(bits-16)).to_bytes(bits//8,"little",signed=True))
                    out.writeframes(data)
                pins[path]=path.read_bytes()
                tracks.append(dict(id=f"t{i}",instrument="wav",file=path.name,gainDb=[0,3,-2][i],
                            pan=[0,-.5,.4][i],send=[0,.2,0][i],lowDb=[0,3,-2][i],highDb=[0,-2,1][i],
                            startFrame=[0,8197,240][i],fadeInFrames=37,fadeOutFrames=49,
                            trimInFrame=17,trimOutFrame=18013))
            project=dict(name="Detector probe",bpm=137,bars=1,masterDb=6,masterComp=True,tracks=tracks)
            a,b=root/"reference.wav",root/"actual.wav"
            calls=[]
            def check():
                calls.append(1)
                return False
            with patch.object(MasterCompressor,"apply",reference):
                expected=mixer.render(project,a,asset_root=root,cancel=check)
            n=len(calls);calls.clear()
            actual=mixer.render(project,b,asset_root=root,cancel=check)
            self.assertEqual(len(calls),n)
            self.assertEqual(actual,expected)
            self.assertEqual(a.read_bytes(),b.read_bytes())
            self.assertGreater(actual["masterCompReductionDb"],0.)
            old=b.read_bytes()
            dest=root/"cancelled.wav"
            applied=[]
            original=MasterCompressor.apply
            def mark(comp,left,right,master):
                original(comp,left,right,master)
                applied.append(len(left))
            with patch.object(MasterCompressor,"apply",mark):
                with self.assertRaises(mixer.RenderCancelled):
                    mixer.render(project,dest,asset_root=root,cancel=lambda:len(applied)>=2)
            self.assertEqual(applied,[8192,8192])
            self.assertFalse(dest.exists())
            self.assertEqual(b.read_bytes(),old)
            self.assertTrue(all(p.read_bytes()==v for p,v in pins.items()))


if __name__ == "__main__":
    unittest.main()

