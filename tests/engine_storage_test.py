"""Inject storage reports and write failures; never exhaust a real volume."""
import errno
import os
from pathlib import Path
import shutil
import struct
import tempfile
import unittest
from unittest.mock import call, patch
import wave

from engine import mixer, render, storage


MARGIN = 8 * 1024 * 1024
N = 3_072_000
SPOOL = 49_152_000
WAV = 18_432_044


class CapacityTests(unittest.TestCase):
    def test_same_device_counts_both_live_files_and_just_one_margin(self):
        need = SPOOL + WAV + MARGIN
        with patch.object(tempfile, "gettempdir", return_value="scratch"), \
             patch.object(storage, "_volume", return_value=(71, need)) as probe:
            self.assertEqual(storage.check_render_space("output", N), "scratch")
            self.assertEqual(probe.call_args_list, [call("scratch"), call("output")])
        # Even if separate path readings disagree, use the lower usable value.
        for free in [(need - 1, need), (need, need - 1)]:
            with self.subTest(free=free), patch.object(storage, "_volume",
                    side_effect=[(71, count) for count in free]), \
                 self.assertRaises(storage.InsufficientSpace):
                storage.check_render_space("output", N)

    def test_different_devices_enforce_independent_exact_thresholds(self):
        a, b = SPOOL + MARGIN, WAV + MARGIN
        with patch.object(storage, "_volume", side_effect=[(1, a), (2, b)]):
            storage.check_render_space("output", N)
        for space, location in [([(1, a - 1), (2, b * 3)], "thư mục tạm"),
                                ([(1, a * 3), (2, b - 1)], "thư mục đích")]:
            with self.subTest(space=space), patch.object(storage, "_volume", side_effect=space), \
                 self.assertRaisesRegex(storage.InsufficientSpace, location):
                storage.check_render_space("output", N)

    def test_copy_only_checks_destination_and_declared_bytes(self):
        with patch.object(tempfile, "gettempdir") as scratch, \
             patch.object(storage, "_volume", return_value=(1, WAV + MARGIN)) as probe:
            storage.check_copy_space("dest", WAV)
            probe.assert_called_once_with("dest")
            with self.assertRaises(storage.InsufficientSpace):
                storage.check_copy_space("dest", WAV + 1)
            scratch.assert_not_called()

    def test_user_available_space_and_path_free_probe_errors(self):
        root = tempfile.gettempdir()
        usage = shutil.disk_usage(root)._replace(free=12345)
        with patch.object(shutil, "disk_usage", return_value=usage):
            self.assertEqual(storage._volume(root), (os.stat(root).st_dev, 12345))
        private = "/private/location/hidden"
        with patch.object(shutil, "disk_usage", side_effect=OSError(private)):
            with self.assertRaisesRegex(ValueError, "Không thể kiểm tra") as caught:
                storage.check_copy_space(root, WAV)
            self.assertNotIn(private, str(caught.exception))
        with patch.object(tempfile, "gettempdir", side_effect=OSError(private)):
            with self.assertRaises(ValueError) as caught:
                storage.check_render_space(root, N)
            self.assertNotIn(private, str(caught.exception))

    def test_invalid_budget_units(self):
        for invalid in (False, -1, 0, 1.5):
            for check in (storage.check_copy_space, storage.check_render_space):
                with self.subTest(invalid=invalid, check=check), self.assertRaises(ValueError):
                    check("unused", invalid)


class RenderCapacityTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.scratch = self.root / "custom-temp"
        self.scratch.mkdir()
        self.output = self.root / "new.wav"
        self.song = {"name": "Space", "bpm": 200, "bars": 1, "tracks": [
            {"id": "a", "instrument": "wav", "file": "source.wav"}]}
        with wave.open(str(self.root / "source.wav"), "wb") as source:
            source.setparams((2, 2, 48000, 0, "NONE", ""))
            source.writeframes(struct.pack("<hh", 4100, -6300) * 16400)
        (self.root / "previous.wav").write_bytes(b"unrelated export")
        self.need = 22 * 57600 + 44 + MARGIN

    def snapshot(self):
        return {p.name: (p.read_bytes(), p.stat().st_mtime_ns)
                for p in self.root.rglob("*") if p.is_file()}

    def test_low_space_rejected_before_spool_mix_and_stage(self):
        before = self.snapshot()
        with patch.object(storage, "_volume", return_value=(9, self.need - 1)), \
             patch.object(tempfile, "TemporaryFile") as spool, \
             patch.object(tempfile, "NamedTemporaryFile") as stage, \
             patch.object(mixer, "_mix") as mix:
            with self.assertRaisesRegex(storage.InsufficientSpace, "Không đủ dung lượng"):
                render(self.song, self.output, asset_root=self.root)
            spool.assert_not_called()
            mix.assert_not_called()
            stage.assert_not_called()
        self.assertEqual(self.snapshot(), before)

    def test_exact_fit_uses_probed_scratch_and_keeps_audio_identical(self):
        control = self.root / "control.wav"
        report = render(self.song, control, asset_root=self.root)
        with patch.object(tempfile, "gettempdir", return_value=str(self.scratch)), \
             patch.object(storage, "_volume", return_value=(9, self.need)) as probe, \
             patch.object(tempfile, "TemporaryFile", wraps=tempfile.TemporaryFile) as spool:
            actual = render(self.song, self.output, asset_root=self.root)
            self.assertEqual(probe.call_args_list, [call(str(self.scratch)), call(self.root)])
            spool.assert_called_once_with(dir=str(self.scratch))
        self.assertEqual(report, actual)
        self.assertEqual(control.read_bytes(), self.output.read_bytes())
        self.assertEqual(list(self.scratch.iterdir()), [])

    def test_post_probe_enospc_never_leaves_partial_output(self):
        def fail_mix(channels, frames, spool, *args):
            spool.write(bytes(1024))
            raise OSError(errno.ENOSPC, "injected")

        def fail_encode(spool, stage, *args):
            stage.write(bytes(1024))
            raise OSError(errno.ENOSPC, "injected")

        before = self.snapshot()
        for phase, fail in [("_mix", fail_mix), ("_encode", fail_encode)]:
            with self.subTest(phase=phase), patch.object(mixer, phase, fail), \
                 patch.object(storage, "_volume", return_value=(9, self.need)):
                with self.assertRaises(OSError) as caught:
                    render(self.song, self.output, asset_root=self.root)
                self.assertEqual(caught.exception.errno, errno.ENOSPC)
                self.assertEqual(self.snapshot(), before)


if __name__ == "__main__":
    unittest.main()
