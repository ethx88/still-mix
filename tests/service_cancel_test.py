"""Deterministic shutdown gates around DSP, staged copies, and the final commit."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import fcntl
from hashlib import sha256
from http.client import HTTPConnection
import json
from pathlib import Path
import secrets
from tempfile import TemporaryDirectory
from threading import Event, Thread
import unittest
from unittest.mock import patch
import wave

from engine import mixer
from service import project
from service.httpd import Handler, Session, ThreadingHTTPServer


class CloseDuringRender(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.store = project.Store(self.root, initialize=True, new_empty=True)
        self.source = self.store.inputs / "Keys.wav"
        with wave.open(str(self.source), "wb") as f:
            f.setparams((1, 2, 48000, 0, "NONE", ""))
            f.writeframes(b"\x30\x15" * 48000)
        self.original = self.source.read_bytes()
        self.store.edit("import", {"revision": 0, "name": self.source.name})
        self.store.edit("mix", {"revision": 1, "trackId": "master", "changes": {"bars": 1, "bpm": 200}})
        self.session = Session(self.store, secrets.token_hex(32), 12345)
        self.exports = self.root / "Exports"
        self.foreign = self.exports / ".mix-other"
        self.foreign.mkdir(parents=True)
        self.old = self.exports / "saved.wav"
        self.old.write_bytes(b"previous export")
        self.entered, self.release = Event(), Event()
        self.addCleanup(self.session.close)
        self.addCleanup(self.release.set)

    def pause(self):
        self.entered.set()
        if not self.release.wait(10):
            raise TimeoutError("test gate not released")

    def close_at_gate(self, kind):
        self.session.api(kind, {"revision": 2})
        self.assertTrue(self.entered.wait(10), self.session.job)
        close = Thread(target=self.session.close, daemon=True)
        # The event must be signalled even when an API thread holds the session lock.
        with self.session.lock:
            close.start()
            try:
                self.assertTrue(self.session.closing.wait(5))
            finally:
                self.release.set()
        close.join(10)
        self.assertFalse(close.is_alive(), "close() deadlocked")
        self.assertFalse(self.session.worker.is_alive())
        self.assertTrue(self.session.closed)
        with self.assertRaises(project.Conflict):
            self.session.api("export", {"revision": 2})
        self.assertEqual(self.old.read_bytes(), b"previous export")
        self.assertEqual(self.source.read_bytes(), self.original)
        self.assertTrue(self.foreign.is_dir())
        self.assertEqual(list(self.exports.glob(".mix-*")), [self.foreign])
        self.assertFalse(list((self.root / "Previews").glob(".mix-*")))
        with self.store.locked(create=True, rendering=True):
            pass  # Rendering slot was released.

    def no_new_export(self):
        self.assertCountEqual(list(self.exports.iterdir()), [self.old, self.foreign])
        self.assertEqual(self.session.job["state"], "error")

    def preview(self):
        self.session.api("preview", {"revision": 2})
        self.session.worker.join(10)
        self.assertEqual(self.session.job["state"], "done")
        self.assertGreater(self.session.preview.stat().st_size, project.COPY_BLOCK)

    def test_real_engine_stops_after_active_block(self):
        calls = []
        add = mixer._Channel.add
        def first_block(channel, *args):
            calls.append(1)
            if len(calls) == 1:
                self.pause()
            return add(channel, *args)
        with patch.object(mixer._Channel, "add", first_block):
            self.close_at_gate("export")
        self.assertEqual(len(calls), 1)
        self.no_new_export()

    def blocked_digest(self):
        sizes = []
        digest = sha256()
        class Digest:
            def update(_, block):
                sizes.append(len(block))
                if len(sizes) == 1:
                    self.pause()
                digest.update(block)
            def digest(_):
                return digest.digest()
        return Digest(), sizes

    def test_preview_hash_stops_without_publishing(self):
        digest, sizes = self.blocked_digest()
        with patch("service.project.sha256", return_value=digest):
            self.close_at_gate("preview")
        self.assertEqual(sizes, [project.COPY_BLOCK])
        self.assertFalse(list((self.root / "Previews").iterdir()))

    def test_reuse_copy_stops_between_blocks_without_starting_dsp(self):
        self.preview()
        digest, sizes = self.blocked_digest()
        with patch("service.project.sha256", return_value=digest), patch("service.project.render") as dsp:
            self.close_at_gate("export")
            dsp.assert_not_called()
        self.assertEqual(sizes, [project.COPY_BLOCK])
        self.no_new_export()

    def test_failed_proof_does_not_fall_back_to_dsp_when_closing(self):
        self.preview()
        def miss(_receipt, _destination, **_):
            self.pause()
            return False
        with patch.object(project._Preview, "copy_to", miss), patch("service.project.render") as dsp:
            self.close_at_gate("export")
            dsp.assert_not_called()
        self.no_new_export()

    def test_close_at_final_directory_check_prevents_link(self):
        directory = project._directory
        def last_check(path, create=False):
            result = directory(path, create)
            if path == self.exports and not create:
                self.pause()
            return result
        with patch("service.project._directory", last_check):
            self.close_at_gate("export")
        self.no_new_export()

    def test_committed_export_survives_late_shutdown(self):
        publish = self.store._publish
        def after_commit(*args, **kwargs):
            result = publish(*args, **kwargs)
            self.pause()
            return result
        with patch.object(self.store, "_publish", after_commit):
            self.close_at_gate("export")
        output = Path(self.session.export)
        self.assertNotEqual(output, self.old)
        with wave.open(str(output), "rb") as f:
            self.assertEqual((f.getnframes(), f.getsampwidth()), (57600, 3))

    def test_committed_preview_is_cleaned_if_close_wins_before_adoption(self):
        publish = self.store._publish
        def after_commit(*args, **kwargs):
            result = publish(*args, **kwargs)
            self.pause()
            return result
        with patch.object(self.store, "_publish", after_commit):
            self.close_at_gate("preview")
        self.assertFalse(list((self.root / "Previews").iterdir()))

    @contextmanager
    def held_edit_lock(self):
        """Simulate a separate editor with an independently opened flock descriptor."""
        blocked = Event()
        flock = fcntl.flock
        def notify(fd, flags):
            try:
                return flock(fd, flags)
            except BlockingIOError:
                blocked.set()
                raise
        with (self.root / ".stillmix.lock").open("rb") as external:
            flock(external.fileno(), fcntl.LOCK_EX)
            with patch("service.project.fcntl.flock", notify):
                yield blocked

    def close_during_lock_wait(self):
        closer = Thread(target=self.session.close, daemon=True)
        closer.start()
        closer.join(5)
        self.assertFalse(closer.is_alive(), "a held edit lock prevented shutdown")

    def test_close_interrupts_wait_for_busy_project_lock(self):
        def stage(_project, target, **kwargs):
            target.write_bytes(b"stage only")
            self.pause()
            return {}
        with patch("service.project.render", stage):
            self.session.api("export", {"revision": 2})
            self.assertTrue(self.entered.wait(5))
            with self.held_edit_lock() as blocked:
                self.release.set()
                self.assertTrue(blocked.wait(5))
                self.close_during_lock_wait()
        self.no_new_export()

    def test_close_interrupts_post_commit_refresh_and_cleans_own_preview(self):
        publish = self.store._publish
        def after_commit(*args, **kwargs):
            result = publish(*args, **kwargs)
            self.pause()
            return result
        with patch.object(self.store, "_publish", after_commit):
            self.session.api("preview", {"revision": 2})
            self.assertTrue(self.entered.wait(5))
            with self.held_edit_lock() as blocked:
                self.release.set()
                self.assertTrue(blocked.wait(5))
                self.close_during_lock_wait()
        self.assertFalse(list((self.root / "Previews").iterdir()))

    def http_wait(self, method, path, body=None):
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        self.session.host = f"127.0.0.1:{server.server_port}"
        server.session = self.session
        Thread(target=server.serve_forever, args=(.02,), daemon=True).start()
        self.addCleanup(server.shutdown)
        connection = HTTPConnection("127.0.0.1", server.server_port, timeout=8)
        self.addCleanup(connection.close)
        with self.held_edit_lock() as blocked:
            connection.request(method, path, None if body is None else json.dumps(body),
                               {"X-Stillmix": self.session.token, "Content-Type": "application/json"})
            self.assertTrue(blocked.wait(5))
            self.close_during_lock_wait()
            with connection.getresponse() as response:
                self.assertEqual(response.status, 409)
        self.assertEqual(self.store.read().revision, 2)

    def test_held_flock_cannot_block_close_during_real_http_state(self):
        self.http_wait("GET", "/api/state")

    def test_held_flock_cannot_block_close_during_real_http_edit(self):
        self.http_wait("POST", "/api/mix", {"revision": 2, "trackId": "master",
                                            "changes": {"masterDb": -8}})

    def test_edit_already_started_finishes_atomically(self):
        write = self.store._write
        def in_progress(*args, **kwargs):
            self.pause()
            write(*args, **kwargs)
        body = {"revision": 2, "trackId": "master", "changes": {"masterDb": -8}}
        with patch.object(self.store, "_write", in_progress), ThreadPoolExecutor(2) as pool:
            request = pool.submit(self.session.api, "mix", body)
            self.assertTrue(self.entered.wait(5))
            close = pool.submit(self.session.close)
            try:
                self.assertTrue(self.session.closing.wait(5))
            finally:
                self.release.set()
            self.assertEqual(request.result(timeout=5)["revision"], 3)
            close.result(timeout=5)
        durable = self.store.read()
        self.assertEqual((durable.revision, durable.project["masterDb"]), (3, -8))
        self.assertFalse(list(self.root.glob(".project-*")))


if __name__ == "__main__":
    unittest.main()
