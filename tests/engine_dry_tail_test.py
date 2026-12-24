"""Drop only fully padded blocks of flat WAV channels; preserve EQ and shared room tails."""
from contextlib import ExitStack
from itertools import islice
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch
import wave

from engine import mixer, render, validate_project


CHUNK = mixer._CHUNK
FRAMES = 96_000
BLOCKS = (FRAMES + CHUNK - 1) // CHUNK


class DryTailTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def fixture(self, count, rate=48_000):
        with wave.open(str(self.root / "hit.wav"), "wb") as out:
            out.setparams((2, 2, rate, 0, "NONE", ""))
            out.writeframes(struct.pack("<hh", 4096, -2048) * (count - 1)
                            + struct.pack("<hh", -16384, 8192))

    def song(self, **changes):
        return validate_project({"name": "Hits", "bars": 1, "bpm": 120, "masterDb": 0, "tracks": [
            {"id": "hit", "file": "hit.wav", "instrument": "wav", **changes}]})

    def blocks(self, song):
        with ExitStack() as stack:
            [(ch, row)] = list(mixer._prepare(song, FRAMES, stack, self.root))
            # Bound the probe, and catch an extra element or a non-terminating iterator.
            blocks = list(islice(ch.sources, BLOCKS + 1))
            self.assertEqual(len(blocks), BLOCKS)
            return blocks, row

    def test_keep_last_sample_on_both_sides_of_block_boundaries(self):
        self.fixture(173)
        for stop in (CHUNK - 1, CHUNK, CHUNK + 1, 2 * CHUNK, FRAMES):
            start = stop - 173
            blocks, row = self.blocks(self.song(startFrame=start))
            last, offset = divmod(stop - 1, CHUNK)
            self.assertEqual(row["placedFrames"], 173)
            self.assertEqual(blocks[last][0][offset], -.5)
            self.assertTrue(all(b is None for b in blocks[last + 1:]))
            self.assertTrue(all(b is None for b in blocks[:start // CHUNK]))
            if stop == FRAMES:
                self.assertEqual(len(blocks[last][0]), FRAMES - last * CHUNK)

    def test_trim_fade_and_fractional_eof_match_full_pre_effects_reader(self):
        # A non-flat EQ retains the full iterator. Before mixing, it must
        # return the same retained samples as flat dry and flat send channels.
        for rate in (44_100, 48_000, 96_000):
            self.fixture(19_711, rate)
            for trim_out in (0, 8_246):
                edits = dict(startFrame=CHUNK + 23, trimInFrame=73, trimOutFrame=trim_out,
                             fadeInFrames=91, fadeOutFrames=103)
                dry, row = self.blocks(self.song(**edits))
                send, send_row = self.blocks(self.song(**edits, send=.2))
                full, ref = self.blocks(self.song(**edits, lowDb=.5, send=.2))
                self.assertEqual(row, ref)
                self.assertEqual(row, send_row)
                self.assertEqual(send, dry)
                end = row["startFrame"] + row["placedFrames"]
                through = (end + CHUNK - 1) // CHUNK
                self.assertEqual(dry[:through], full[:through])
                self.assertTrue(all(b is None for b in dry[through:]))
                for left, right in full[through:]:
                    self.assertFalse(any(left) or any(right))
        for effect in ({"lowDb": -.5}, {"highDb": 1}, {"send": .01, "highDb": 1}):
            wet, _ = self.blocks(self.song(**effect))
            self.assertTrue(all(b is not None for b in wet))

    def test_flat_send_keeps_shared_room_after_exact_eof(self):
        self.fixture(2)
        project = self.song(startFrame=CHUNK - 2, pan=-1, send=.5)
        blocks, _ = self.blocks(project)
        self.assertIsNotNone(blocks[0])
        self.assertTrue(all(b is None for b in blocks[1:]))
        calls = []
        original = mixer._Room.apply

        def witness(room, left, right, aux):
            calls.append((len(aux), any(aux)))
            return original(room, left, right, aux)

        output = self.root / "wet.wav"
        with patch.object(mixer._Room, "apply", witness):
            report = render(project, output, asset_root=self.root)
        self.assertEqual(sum(n for n, _ in calls), FRAMES)
        self.assertEqual(len(calls), BLOCKS)
        self.assertTrue(calls[0][1])
        self.assertFalse(any(active for _, active in calls[1:]))
        self.assertEqual(report["frames"], FRAMES)
        with wave.open(str(output), "rb") as wav:
            self.assertEqual((wav.getnchannels(), wav.getsampwidth(), wav.getframerate()), (2, 3, 48_000))
            pcm = wav.readframes(FRAMES)
        def signed(frame, channel):
            offset = 6 * frame + 3 * channel
            return int.from_bytes(pcm[offset:offset + 3], "little", signed=True)
        # The final source sample is -0.5 left, the right is hard panned
        # away, and half-send produces an auxiliary impulse of -0.125.
        # First arrivals are independent of later feedback intersections.
        last = CHUNK - 1
        scale = 1 << 23
        points = [(last, 0, -.5), (last + 1451, 0, -.125 * .39),
                  (last + 2311, 1, -.125 * .36),
                  (last + 3547, 0, -.125 * .21), (last + 3547, 1, -.125 * .19)]
        for frame, channel, value in points:
            self.assertLessEqual(abs(signed(frame, channel) - round(scale * value)), 1)
        self.assertEqual(signed(last, 1), 0)
        self.assertEqual(signed(last + 1451, 1), 0)

    def test_padding_still_checks_cancellation_and_validates_sources(self):
        self.fixture(2)
        output = self.root / "new.wav"
        original = mixer._Channel.add
        calls = []

        def record(*args):
            calls.append(1)
            return original(*args)

        for send in (0, .5):
            calls.clear()
            with patch.object(mixer._Channel, "add", record), self.assertRaises(mixer.RenderCancelled):
                render(self.song(send=send), output, asset_root=self.root, cancel=lambda: len(calls) >= 2)
            self.assertEqual(len(calls), 2)
            self.assertEqual(list(self.root.iterdir()), [self.root / "hit.wav"])
        with self.assertRaises(FileNotFoundError):
            render(self.song(file="missing.wav", mute=True), output, asset_root=self.root)
        self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
