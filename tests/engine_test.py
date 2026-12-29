"""Render actual WAV files; the checks decode signed PCM independently."""
import copy
import json
import math
import os
from pathlib import Path
import struct
import tempfile
import unittest
from unittest import mock
import wave

from engine import demo_project, inspect_wav, render, validate_project


def pcm(value, width):
    return value.to_bytes(width, "little", signed=True)


def decode(data):
    return [int.from_bytes(data[i:i+3], "little", signed=True) for i in range(0, len(data), 3)]


def extensible(raw, *, channels=2, rate=48000, bits=32, valid=24,
               layout=None, guid=bytes.fromhex("0100000000001000800000aa00389b71"),
               extra=22):
    """Independent RIFF construction with declared container vs valid bits."""
    align = channels * (bits // 8)
    if layout is None:
        layout = 4 if channels == 1 else 3
    fmt = struct.pack("<HHIIHHHHI16s", 0xfffe, channels, rate, rate * align,
                      align, bits, extra, valid, layout, guid)
    body = (b"WAVEfmt " + struct.pack("<I", len(fmt)) + fmt + b"data"
            + struct.pack("<I", len(raw)) + raw + (b"\0" if len(raw) & 1 else b""))
    return b"RIFF" + struct.pack("<I", len(body)) + body


class MixTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        (self.root / "Inputs").mkdir()
        self.counter = 0
        self.fixture = "Inputs/Ghi âm.WAV"

    def source(self, raw, bits=16, channels=1, rate=48000):
        path = self.root / self.fixture
        with wave.open(str(path), "wb") as f:
            f.setparams((channels, bits // 8, rate, 0, "NONE", ""))
            f.writeframes(raw)
        return path

    def project(self, **track):
        return {"name": "Unit mix", "masterDb": 0, "bars": 1, "bpm": 200,
                "tracks": [{"id": "voice", "instrument": "wav", "file": self.fixture, **track}]}

    def run_mix(self, project):
        self.counter += 1
        path = self.root / f"new{self.counter}.wav"
        before = copy.deepcopy(project)
        report = render(project, path, asset_root=self.root)
        self.assertEqual(before, project)
        json.dumps(report, allow_nan=False)
        with wave.open(str(path), "rb") as f:
            self.assertEqual((f.getnchannels(), f.getsampwidth(), f.getframerate()), (2, 3, 48000))
            self.assertEqual(f.getnframes(), report["frames"])
            return report, f.readframes(f.getnframes())

    def test_demo_is_audible_deterministic_stereo(self):
        project = demo_project()
        report, data = self.run_mix(project)
        self.assertEqual(report["frames"], 480000)
        self.assertEqual(report["duration"], 10.)
        self.assertEqual(report["clippedSamples"], 0)
        self.assertEqual(report["reductionDb"], 0)
        self.assertEqual(len(report["peaks"]), 96)
        self.assertTrue(all(0 < v < 1 for v in report["peaks"]))
        self.assertEqual({t["id"] for t in report["tracks"]}, {"guitar", "piano", "bass", "drums"})
        self.assertTrue(all(-36 < t["peakDb"] < 0 for t in report["tracks"]))
        decoded = decode(data)
        self.assertNotEqual(decoded[::2], decoded[1::2])
        measured = max(map(abs, decoded)) / (1 << 23)
        self.assertAlmostEqual(max(report["peaks"]), measured, places=7)
        self.assertAlmostEqual(report["peakDb"], 20 * math.log10(measured), places=4)
        self.assertEqual((report, data), self.run_mix(project))

    def test_solo_mute_precedence_and_digital_silence(self):
        project = {**demo_project(), "bars": 1, "bpm": 200}
        project["tracks"][0]["solo"] = True
        report, a = self.run_mix(project)
        self.assertEqual([t["active"] for t in report["tracks"]], [True, False, False, False])
        b = self.run_mix({**project, "tracks": project["tracks"][:1]})[1]
        self.assertEqual(a, b)
        project["tracks"][0]["mute"] = True
        report, data = self.run_mix(project)
        self.assertFalse(any(data))
        self.assertEqual(report["peakDb"], None)
        self.assertFalse(any(report["peaks"]))

    def test_stereo_source_identity_to_within_dither_and_balance(self):
        # Null test at unity gain over signed, asymmetric 24-bit input.
        source = [(i * 19517 % 12_000_000) - 6_000_000 for i in range(40_002)]
        raw = b"".join(pcm(v, 3) for v in source)
        path = self.source(raw, bits=24, channels=2)
        before = path.read_bytes()
        report, data = self.run_mix(self.project())
        words = decode(data)
        errors = [x-y for x, y in zip(words, source)]
        self.assertLessEqual(max(map(abs, errors)), 1)
        self.assertLess(abs(sum(errors) / len(errors)), .01)
        self.assertFalse(any(words[len(source):]))
        self.assertEqual(report["tracks"][0]["paddedFrames"], 57600 - len(source) // 2)
        self.assertEqual(path.read_bytes(), before)
        words = decode(self.run_mix(self.project(pan=1))[1])
        self.assertFalse(any(words[::2]))
        self.assertTrue(any(words[1::2]))

    def test_mono_pcm_depth_gain_pan_and_truncation(self):
        for bits in (16, 24, 32):
            with self.subTest(bits=bits):
                scale = 1 << (bits - 1)
                self.source((pcm(-scale//2, bits//8) + pcm(scale//4, bits//8)) * 30_000, bits)
                meta = inspect_wav(self.fixture, asset_root=self.root)
                self.assertEqual(meta, {"frames": 60000, "channels": 1, "bits": bits,
                                        "sampleRate": 48000, "duration": 1.25})
                report, data = self.run_mix(self.project(pan=-1, gainDb=-6.020599913))
                self.assertEqual(report["tracks"][0]["trimmedFrames"], 2400)
                left, mute, next_left, mute2 = decode(data[:12])
                self.assertAlmostEqual(left, -(1 << 21), delta=1)
                self.assertAlmostEqual(next_left, 1 << 20, delta=1)
                self.assertEqual((mute, mute2), (0, 0))
        report, data = self.run_mix(self.project())
        expected = -0.5 * (1 << 23) / math.sqrt(2)
        for channel in decode(data[:6]):
            self.assertAlmostEqual(channel, expected, delta=1.5)

    def test_hot_mix_uses_one_constant_protection_gain(self):
        self.source(pcm(-32768, 2) + pcm(8192, 2))
        report, data = self.run_mix({**self.project(pan=-1, gainDb=12), "masterDb": 12})
        self.assertEqual(report["overSamples"], 2)
        self.assertEqual(report["clippedSamples"], 0)
        self.assertAlmostEqual(report["prePeakDb"], 24., places=4)
        self.assertAlmostEqual(report["peakDb"], -1., places=4)
        self.assertAlmostEqual(report["reductionDb"], 25., places=4)
        large, _, small, _ = decode(data[:12])
        self.assertAlmostEqual(large / small, -4., places=4)

    def test_shelves_and_send_affect_audio_across_blocks(self):
        # Low shelf converges on DC; high shelf converges at Nyquist.
        for high in (True, False):
            self.source((pcm(4096, 2) + pcm(-4096 if high else 4096, 2)) * 5000)
            opts = {"highDb" if high else "lowDb": 6.020599913}
            dry = decode(self.run_mix(self.project(pan=-1, **opts))[1])
            for index in (8000, 8191, 8192, 9000):
                self.assertAlmostEqual(abs(dry[2*index]), 1 << 21, delta=1.5)
        self.source(bytes(16000) + pcm(16384, 2))
        _, wet = self.run_mix(self.project(send=1))
        self.assertTrue(any(wet[9200*6:]))
        _, dry = self.run_mix(self.project())
        self.assertFalse(any(dry[9200*6:]))

    def test_wav_extensible_pcm_and_malformed_formats(self):
        path = self.source(b"\0" * 30, bits=24)
        guid = bytes.fromhex("0100000000001000800000aa00389b71")
        fmt = struct.pack("<HHIIHHHHI16s", 65534, 2, 48000, 288000, 6, 24, 22, 24, 3, guid)
        body = b"WAVEfmt " + struct.pack("<I", len(fmt)) + fmt + b"data" + struct.pack("<I", 30) + bytes(30)
        wav = b"RIFF" + struct.pack("<I", len(body)) + body
        path.write_bytes(wav)
        self.assertEqual(inspect_wav(self.fixture, asset_root=self.root)["frames"], 5)
        for bad in [wav[:-1], wav.replace(guid, bytes(16)), b"not a wav",
                    wav.replace(b"data", b"JUNK"), wav.replace(b"data\x1e", b"data\x1d")]:
            path.write_bytes(bad)
            with self.assertRaises(ValueError):
                inspect_wav(self.fixture, asset_root=self.root)
        for settings in ({"bits": 8}, {"channels": 3}, {"rate": 32000}):
            self.source(bytes(24), **settings)
            with self.assertRaises(ValueError):
                inspect_wav(self.fixture, asset_root=self.root)

    def test_extensible_24_in_32_matches_packed_signed_pcm_and_source_peaks(self):
        from engine import pcm as wave_pcm
        from service import clip_peaks
        from service.project import identity

        frames = 8194
        values = (-8388608, 8388607, -1, 1, 0, 345678, -234567)
        for rate in (44100, 48000, 96000):
            for channels in (1, 2):
                with self.subTest(rate=rate, channels=channels):
                    words = [0] * (frames * channels)
                    for i, frame in enumerate((0, 1, 4095, 4096, 8191, 8192, 8193)):
                        for c in range(channels):
                            words[frame * channels + c] = values[(i + 2*c) % len(values)]
                    path = self.source(b"".join(pcm(v, 3) for v in words),
                                       bits=24, channels=channels, rate=rate)
                    packed = path.read_bytes()
                    project = self.project(gainDb=-6, trimInFrame=1,
                                           trimOutFrame=round((frames-1)*48000/rate))
                    ref = self.run_mix(project)
                    selection = lambda: clip_peaks.Selection("voice", (path.name, *identity(path.stat())),
                                                             1, project["tracks"][0]["trimOutFrame"], 57600)
                    peak_ref = clip_peaks.read(self.root, selection(), lambda: False)
                    for mask in (0, 4 if channels == 1 else 3):
                        with self.subTest(mask=mask):
                            ext = extensible(b"".join(pcm(v << 8, 4) for v in words),
                                             channels=channels, rate=rate, layout=mask)
                            path.write_bytes(ext)
                            meta = inspect_wav(self.fixture, asset_root=self.root)
                            self.assertEqual(meta, {"sampleRate": rate, "channels": channels,
                                                    "bits": 32, "validBits": 24, "frames": frames,
                                                    "duration": frames/rate})
                            with wave_pcm.open_wav(self.fixture, asset_root=self.root) as (stream, info):
                                self.assertEqual(wave_pcm.samples(stream, channels, info["bits"], frames,
                                                                  valid_bits=info["validBits"]),
                                                 [v / 8388608 for v in words])
                            self.assertEqual(ref, self.run_mix(project))
                            peak_ext = clip_peaks.read(self.root, selection(), lambda: False)
                            self.assertEqual((peak_ref.frames, peak_ref.bins),
                                             (peak_ext.frames, peak_ext.bins))
                            self.assertEqual(path.read_bytes(), ext)
                    self.assertNotEqual(packed, ext)

    def test_extensible_24_in_32_rejects_bad_format_and_keeps_ordinary_32(self):
        from engine import pcm as wave_pcm
        from service import clip_peaks
        import io

        raw = b"".join(pcm(v, 4) for v in (-2147483647, 2147483647, -1, 1))
        path = self.root / self.fixture
        # Ordinary and equal-valid 32-bit paths may have real nonzero low bytes.
        for ext in (False, True):
            if ext:
                path.write_bytes(extensible(raw, valid=32))
            else:
                self.source(raw, bits=32, channels=2)
            with wave_pcm.open_wav(self.fixture, asset_root=self.root) as (f, info):
                self.assertNotIn("validBits", info)
                self.assertEqual(wave_pcm.samples(f, 2, info["bits"], 2),
                                 [-2147483647/(1<<31), 2147483647/(1<<31), -1/(1<<31), 1/(1<<31)])
            self.assertEqual(clip_peaks._pcm_peak(io.BytesIO(raw), 2, 32, 2), 2147483647/(1<<31))
        good = bytes(16)
        for bad in (extensible(good, valid=23), extensible(good, valid=33),
                    extensible(good, valid=16), extensible(good, extra=21),
                    extensible(good, layout=6), extensible(good, rate=32000),
                    extensible(good, guid=bytes.fromhex("0300000000001000800000aa00389b71")),
                    extensible(good[:-1]), extensible(good)[:-1]):
            path.write_bytes(bad)
            with self.assertRaises(ValueError):
                inspect_wav(self.fixture, asset_root=self.root)

    def test_extensible_24_in_32_padding_fails_only_when_consumed(self):
        from engine import pcm as wave_pcm
        from service import clip_peaks
        from service.project import Store, identity

        frames = 8194
        path = self.root / self.fixture
        raw_ok = bytearray(frames * 8)
        raw_ok[0:4] = pcm(-1 << 8, 4)
        raw_ok[-4:] = pcm(1 << 8, 4)
        path.write_bytes(extensible(raw_ok))
        _, trimmed = self.run_mix(self.project(trimOutFrame=8192))
        # Header-only import remains bounded and accepts a syntactically valid
        # descriptor; bad padding is observed only when its sample is read.
        for rate, index in ((48000, 0), (48000, 8191), (48000, 8192),
                            (48000, 8193), (44100, 8192), (96000, 8192)):
            with self.subTest(rate=rate, index=index):
                raw = bytearray(raw_ok)
                raw[index*8+4] = 0x01
                bad = extensible(raw, rate=rate)
                path.write_bytes(bad)
                self.assertEqual(inspect_wav(self.fixture, asset_root=self.root)["validBits"], 24)
                if rate == 48000 and index == 8192:
                    store = Store(self.root, initialize=True, new_empty=True)
                    before = store.read()
                    changed = store.edit("import", {"name":path.name, "revision":before.revision})
                    self.assertEqual(changed.revision, before.revision + 1)
                    self.assertEqual(changed.project["tracks"][0]["file"], self.fixture)
                    # Explicitly trimmed-out bad padding is not read in the
                    # native-rate path; an inactive track is not scanned.
                    self.assertEqual(self.run_mix(self.project(trimOutFrame=8192))[1], trimmed)
                    safe = clip_peaks.Selection("voice", (path.name, *identity(path.stat())), 0, 8192, 57600)
                    self.assertEqual(max(clip_peaks.read(self.root, safe, lambda: False).bins), 1/8388608)
                selection = clip_peaks.Selection("voice", (path.name, *identity(path.stat())),
                                                  0, None, 57600)
                with self.assertRaisesRegex(ValueError, "bit đệm thấp khác 0"):
                    clip_peaks.read(self.root, selection, lambda: False)
                failed = self.root / "failed.wav"
                with self.assertRaisesRegex(ValueError, "bit đệm thấp khác 0"):
                    render(self.project(), failed, asset_root=self.root)
                self.assertFalse(failed.exists())
                with wave_pcm.open_wav(self.fixture, asset_root=self.root) as (f, info):
                    with self.assertRaisesRegex(ValueError, "bit đệm thấp khác 0"):
                        wave_pcm.samples(f, 2, 32, frames, valid_bits=info["validBits"])
                self.assertFalse(any(self.run_mix(self.project(mute=True))[1]))
                self.assertEqual(path.read_bytes(), bad)

    def test_extensible_24_in_32_cancel_keeps_prior_file(self):
        from engine.mixer import RenderCancelled
        path = self.root / self.fixture
        raw = b"".join(pcm(v << 8, 4) for v in (-1, 1)) * 16385
        before = extensible(raw)
        path.write_bytes(before)
        kept = self.root / "kept.wav"
        render(self.project(), kept, asset_root=self.root)
        kept_raw = kept.read_bytes()
        calls = 0
        def cancel():
            nonlocal calls
            calls += 1
            return calls > 5
        out = self.root / "cancelled.wav"
        with self.assertRaises(RenderCancelled):
            render(self.project(), out, asset_root=self.root, cancel=cancel)
        self.assertFalse(out.exists())
        self.assertEqual(kept.read_bytes(), kept_raw)
        self.assertEqual(path.read_bytes(), before)

    def test_untrusted_paths_rejected(self):
        path = self.source(bytes(8))
        (self.root / "link.wav").symlink_to(path)
        (self.root / "alias").symlink_to(path.parent, target_is_directory=True)
        os.mkfifo(self.root / "pipe.wav")
        for name in ["../a.wav", "Inputs/../a.wav", str(path), ".gone.wav", "alias/Ghi âm.WAV",
                     "link.wav", "pipe.wav", r"Inputs\x.wav", "bad.flac", "C:/x.wav"]:
            with self.subTest(name=name), self.assertRaises((ValueError, OSError)):
                inspect_wav(name, asset_root=self.root)
        with self.assertRaises(ValueError):
            render(self.project(), self.root / "mix.wav")
        self.assertFalse((self.root / "mix.wav").exists())

    def test_output_collision_and_interrupted_write_leave_no_partial_files(self):
        path = self.source(bytes(128))
        before = path.read_bytes()
        with self.assertRaises(FileExistsError):
            render(self.project(), path, asset_root=self.root)
        self.assertEqual(path.read_bytes(), before)
        output = self.root / "new.wav"
        with mock.patch("engine.mixer.os.link", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                render(self.project(), output, asset_root=self.root)
        self.assertEqual(list(self.root.iterdir()), [self.root / "Inputs"])

    def test_empty_project_is_editable_but_not_renderable(self):
        blank = validate_project({"name": "Untitled", "tracks": []})
        self.assertEqual(blank["tracks"], [])
        self.assertEqual((blank["bpm"], blank["bars"], blank["masterDb"]), (96, 4, -3))
        target = self.root / "empty.wav"
        with self.assertRaisesRegex(ValueError, "WAV"):
            render(blank, target, asset_root=self.root)
        self.assertFalse(target.exists())

    def test_validation_limits_duplicate_ids_and_input_copy(self):
        p = self.project()
        for edit in [{"bars": 0}, {"bars": True}, {"bpm": 58}, {"bpm": 100.5}, {"bpm": 201},
                     {"bars": 65}, {"masterDb": -61}, {"unknown": 0}, {"tracks": None},
                     {"tracks": p["tracks"]*2}, {"tracks": p["tracks"]*17}]:
            with self.assertRaises(ValueError):
                validate_project({**p, **edit})
        for edit in [{"pan": -1.1}, {"gainDb": float("inf")}, {"gainDb": 13}, {"highDb": -13},
                     {"lowDb": float("nan")}, {"send": 1.1}, {"mute": 1}, {"solo": "no"},
                     {"instrument": "piano"}, {"id": "master"}, {"file": "../test.wav"}]:
            with self.assertRaises(ValueError):
                validate_project(self.project(**edit))
        new = validate_project(p)
        new["tracks"][0]["id"] = "other"
        self.assertEqual(p["tracks"][0]["id"], "voice")


if __name__ == "__main__":
    unittest.main()
