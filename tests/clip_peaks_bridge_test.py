"""Use real HTTP, stereo impulses and same-revision file replacement."""
import importlib.util
import pathlib
import secrets
import struct
import tempfile
import unittest
import wave
from hashlib import sha256

CHECK = pathlib.Path(__file__).with_name("check-desktop-bridge.py")
SPEC = importlib.util.spec_from_file_location("bridge_clip_peaks_fixture", CHECK)
fixture = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(fixture)


class ClipPeaksBridge(unittest.TestCase):
    def test_native_waveform_does_not_change_preview_and_ignores_excluded_edges(self):
        for rate in (44100, 96000):
            with self.subTest(rate=rate):
                self.run_rate(rate)

    def run_rate(self, rate):
        bridge = fixture.BridgeWorkflow()
        with tempfile.TemporaryDirectory(prefix="Stillmix-peaks-qa-") as root:
            project = pathlib.Path(root) / "project"
            bridge.token = secrets.token_hex(32)
            process = fixture.start_service(project, bridge.token, new_empty=True)
            try:
                bridge.base = f"http://127.0.0.1:{fixture.await_port(process)}"
                state = bridge.json_request("/api/state")
                state = bridge.json_request("/api/mix", {
                    "revision": state["revision"], "trackId": "master", "changes": {"bars": 1, "bpm": 200},
                })
                wav_path = project / "Inputs" / "Pulse.wav"
                first, stop = 2167, 8980
                lo, hi = ((x * rate + 47999) // 48000 for x in (first, stop))

                def source(path, opposite):
                    data = bytearray(4 * (hi + 100))
                    struct.pack_into("<hh", data, 4 * (lo - 1), 30000, 0)
                    struct.pack_into("<hh", data, 4 * lo, opposite, -opposite)
                    struct.pack_into("<hh", data, 4 * hi, 29000, -29000)
                    with wave.open(str(path), "wb") as w:
                        w.setparams((2, 2, rate, 0, "NONE", ""))
                        w.writeframes(data)

                source(wav_path, 16384)
                original = sha256(wav_path.read_bytes()).digest()
                state = bridge.json_request("/api/import", {"revision": state["revision"], "name": wav_path.name})
                track_id = next(t["id"] for t in state["project"]["tracks"] if t["file"].endswith("/Pulse.wav"))

                def change(state, **changes):
                    return bridge.json_request("/api/mix", {"revision": state["revision"], "trackId": track_id,
                                                          "changes": changes})

                state = change(state, trimInFrame=first, trimOutFrame=stop, startFrame=7200)
                req = {"revision": state["revision"], "trackId": track_id}
                self.assertNotIn("sourcePeaks", bridge.json_request("/api/state"))
                bridge.json_request("/api/preview", {"revision": state["revision"]})
                before = bridge.done("preview")
                before_bytes = bridge.media(before["previewUrl"])
                row = bridge.json_request("/api/clip-peaks", req)["sourcePeaks"]
                self.assertEqual(row["id"], track_id)
                self.assertEqual(row["frames"], stop-first)
                self.assertEqual(row["bins"], [.5] + [0.] * 95)
                after = bridge.json_request("/api/state")
                self.assertEqual(after["previewUrl"], before["previewUrl"])
                self.assertEqual(after["report"], before["report"])
                self.assertEqual(bridge.media(after["previewUrl"]), before_bytes)
                self.assertEqual(sha256(wav_path.read_bytes()).digest(), original)
                moved = change(state, startFrame=13000, gainDb=-9)
                self.assertEqual(moved["sourcePeaks"], row)
                spare = wav_path.with_name("replacement.wav")
                source(spare, 8192)
                spare.replace(wav_path)
                replaced = bridge.json_request("/api/state")
                self.assertEqual(replaced["revision"], moved["revision"])
                self.assertNotIn("sourcePeaks", replaced)
                new = bridge.json_request("/api/clip-peaks", {"revision": replaced["revision"], "trackId": track_id})
                self.assertEqual(new["sourcePeaks"]["bins"], [.25] + [0.] * 95)
            finally:
                fixture.stop(process)


class ClipPeaksConcurrency(unittest.TestCase):
    def test_unsupported_long_clip_keeps_last_completed_row(self):
        from service.httpd import Session
        from service.project import Store

        with tempfile.TemporaryDirectory(prefix="Stillmix-wave-limit-") as directory:
            store = Store(pathlib.Path(directory), initialize=True, new_empty=True)
            for name, count in (("Short.wav", 192), ("Long.wav", 40 * 48000 + 1)):
                with wave.open(str(store.inputs / name), "wb") as out:
                    out.setparams((1, 2, 48000, 0, "NONE", ""))
                    out.writeframes(struct.pack("<h", 8192) * count)
            session = Session(store, "test-only", 0)
            try:
                state = session.api("mix", {"revision": 0, "trackId": "master",
                                            "changes": {"bars": 21, "bpm": 120}})
                state = session.api("import-batch", {"revision": state["revision"],
                                                     "names": ["Short.wav", "Long.wav"]})
                ids = {t["file"]: t["id"] for t in state["project"]["tracks"]}
                a, b = ids["Inputs/Short.wav"], ids["Inputs/Long.wav"]
                revision = state["revision"]
                measured = session.source_peaks({"revision": revision, "trackId": a})
                self.assertEqual(measured["sourcePeaks"]["bins"], (.25,) * 96)
                declined = session.source_peaks({"revision": revision, "trackId": b})
                self.assertEqual(declined, {"revision": revision, "sourcePeaks": None})
                after = session.api()
                self.assertEqual(after["sourcePeaks"], measured["sourcePeaks"])
                self.assertEqual(after["revision"], revision)
                self.assertIsNone(after["previewUrl"])
                # Retention does not override ordinary invalidation.
                replacement = store.inputs / ".replacement.wav"
                with wave.open(str(replacement), "wb") as out:
                    out.setparams((1, 2, 48000, 0, "NONE", ""))
                    out.writeframes(struct.pack("<h", 4096) * 192)
                replacement.replace(store.inputs / "Short.wav")
                self.assertNotIn("sourcePeaks", session.api())
            finally:
                session.close()

    def test_pending_source_replacement_never_publishes_old_waveform(self):
        import threading
        from unittest.mock import patch
        from service import clip_peaks
        from service.httpd import Session
        from service.project import Conflict, Store

        with tempfile.TemporaryDirectory(prefix="Stillmix-wave-race-") as root:
            store = Store(pathlib.Path(root) / "project", initialize=True, new_empty=True)
            src = store.inputs / "pulse.wav"
            def write(path, val):
                with wave.open(str(path), "wb") as f:
                    f.setparams((1, 2, 48000, 0, "NONE", ""))
                    f.writeframes(struct.pack("<h", val) * 96)
            write(src, 16000)
            s = Session(store, "test-only", 0)
            ready, wait = threading.Event(), threading.Event()
            real_read = clip_peaks.read
            seen = []
            def delayed(*a):
                measured = real_read(*a)
                ready.set()
                if not wait.wait(4):
                    raise AssertionError("test failed to release scanner")
                return measured
            def run(body):
                try:
                    s.source_peaks(body)
                    seen.append("published")
                except Exception as exc:
                    seen.append(type(exc))
            try:
                state = s.api("import", {"revision": 0, "name": src.name})
                body = {"revision": state["revision"], "trackId": state["project"]["tracks"][0]["id"]}
                with patch.object(clip_peaks, "read", side_effect=delayed):
                    thread = threading.Thread(target=run, args=(body,))
                    thread.start()
                    try:
                        self.assertTrue(ready.wait(4))
                        self.assertNotIn("sourcePeaks", s.api(), "poll must not wait for or emit partial analysis")
                        with self.assertRaises(Conflict):
                            s.source_peaks(body)
                        new = src.with_name("new.wav")
                        write(new, 4096)
                        new.replace(src)
                        self.assertEqual(s.api()["revision"], body["revision"])
                    finally:
                        wait.set()
                        thread.join(4)
                self.assertEqual(seen, [Conflict])
                self.assertNotIn("sourcePeaks", s.api())
                self.assertEqual(s.source_peaks(body)["sourcePeaks"]["bins"], (.125,) * 96)
            finally:
                s.close()

    def test_pending_scan_keeps_only_the_last_verified_row_until_publication(self):
        import threading
        from unittest.mock import patch
        from service import clip_peaks
        from service.httpd import Session
        from service.project import Conflict, Store

        with tempfile.TemporaryDirectory(prefix="Stillmix-wave-keep-") as root:
            for replace in (False, True):
                with self.subTest(replace=replace):
                    store = Store(pathlib.Path(root) / str(replace), initialize=True, new_empty=True)

                    def write(path, value):
                        with wave.open(str(path), "wb") as out:
                            out.setparams((1, 2, 48000, 0, "NONE", ""))
                            out.writeframes(struct.pack("<h", value) * 192)

                    previous = store.inputs / "First.wav"
                    write(previous, 8192)
                    write(store.inputs / "Second.wav", 16384)
                    s = Session(store, "test-only", 0)
                    reached, release = threading.Event(), threading.Event()
                    result = []
                    real_read = clip_peaks.read
                    try:
                        current = s.api("import-batch", {"revision": 0, "names": ["First.wav", "Second.wav"]})
                        first, second = [t["id"] for t in current["project"]["tracks"]]
                        body = {"revision": current["revision"], "trackId": first}
                        old = s.source_peaks(body)["sourcePeaks"]
                        self.assertEqual(old["bins"], (.25,) * 96)

                        def delayed(*args):
                            real = real_read(*args)
                            reached.set()
                            if not release.wait(4):
                                raise AssertionError("test failed to release second waveform read")
                            return real

                        def run():
                            try:
                                result.append(s.source_peaks({**body, "trackId": second})["sourcePeaks"])
                            except Conflict:
                                result.append("stale")

                        with patch.object(clip_peaks, "read", side_effect=delayed):
                            worker = threading.Thread(target=run)
                            worker.start()
                            try:
                                self.assertTrue(reached.wait(4))
                                self.assertEqual(s.api().get("sourcePeaks"), old)
                                with self.assertRaises(Conflict):
                                    s.source_peaks(body)
                                if replace:
                                    replacement = store.inputs / "Replacement.tmp"
                                    write(replacement, 4096)
                                    replacement.replace(previous)
                                    self.assertNotIn("sourcePeaks", s.api())
                            finally:
                                release.set()
                                worker.join(4)
                            self.assertFalse(worker.is_alive())
                        if replace:
                            self.assertEqual(result, ["stale"])
                            self.assertNotIn("sourcePeaks", s.api())
                            self.assertEqual(s.source_peaks(body)["sourcePeaks"]["bins"], (.125,) * 96)
                        else:
                            self.assertEqual(len(result), 1)
                            self.assertEqual(result[0]["id"], second)
                            self.assertEqual(result[0]["bins"], (.5,) * 96)
                            self.assertEqual(s.api().get("sourcePeaks"), result[0])
                    finally:
                        s.close()
