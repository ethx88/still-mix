"""Atomic ordered stem imports: all or none, including through the real HTTP service."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import secrets
from tempfile import TemporaryDirectory
from time import monotonic, sleep
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener
import wave

from engine import inspect_wav
from scripts.session import await_port, start_service, stop
from service.project import Conflict, Store

HTTP = build_opener(ProxyHandler({}))


def wav(path, rate=48000):
    with wave.open(str(path), "wb") as f:
        f.setparams((1, 2, rate, 0, "NONE", ""))
        f.writeframes(b"\x00\x10" * 512)
    return path.name


class BatchImport(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve() / "selected"
        self.store = Store(self.root, initialize=True, new_empty=True)
        self.names = [wav(self.store.inputs / name) for name in ("Trống A.wav", "Keys.wav", "Bass.WAV")]

    def batch(self, names, revision=0):
        return self.store.edit("import-batch", {"revision": revision, "names": names})

    def test_exact_capacity_and_single_commit(self):
        names = [wav(self.store.inputs / f"Take {i}.wav") for i in range(16, 0, -1)]
        with self.assertRaises(ValueError):
            self.batch(names + self.names[:1])
        saved = self.batch(names)
        self.assertEqual(saved.revision, 1)
        tracks = saved.project["tracks"]
        self.assertEqual([t["file"] for t in tracks], ["Inputs/" + name for name in names])
        self.assertEqual(len({t["id"] for t in tracks}), 16)
        long_mix = self.store.edit("mix", {"revision": 1, "trackId": "master", "changes": {"bars": 64}})
        self.assertEqual(long_mix.revision, 2)
        self.assertEqual(len(long_mix.project["tracks"]), 16)
        with self.assertRaises(ValueError):
            self.batch(self.names[:1], revision=2)
        self.assertEqual(Store(self.root).read(), long_mix)

    def test_change_while_inspecting_last_stem_cannot_publish(self):
        before = self.store.path.read_bytes()
        def inspect(name, *, asset_root):
            result = inspect_wav(name, asset_root=asset_root)
            if name == "Inputs/" + self.names[-1]:
                original = self.store.inputs / self.names[0]
                replacement = self.store.inputs / "Replacement.wav"
                wav(replacement)
                replacement.replace(original)
            return result
        with patch("service.project.inspect_wav", inspect), self.assertRaises(Conflict):
            self.batch(self.names)
        self.assertEqual(self.store.path.read_bytes(), before)

    def test_disk_failure_and_retry(self):
        before = self.store.read()
        with patch("service.project.os.replace", side_effect=OSError("disk full")), self.assertRaises(OSError):
            self.batch(self.names)
        self.assertEqual(self.store.read(), before)
        self.assertFalse(list(self.root.glob(".project-*")))
        self.assertEqual(self.batch(self.names).revision, 1)

    def test_competing_batches_cannot_merge_or_partially_commit(self):
        def apply(names):
            try:
                return self.batch(names)
            except Conflict:
                return None
        options = [self.names, self.names[::-1]]
        with ThreadPoolExecutor(max_workers=2) as clients:
            committed = [result for result in clients.map(apply, options) if result is not None]
        self.assertEqual(committed, [self.store.read()])
        self.assertEqual(committed[0].revision, 1)
        self.assertIn([t["file"].split("/")[-1] for t in committed[0].project["tracks"]], options)

    def test_live_http_errors_preserve_preview_and_success_revokes_it(self):
        token = secrets.token_hex(32)
        service = start_service(self.root, token)
        self.addCleanup(stop, service)
        base = f"http://127.0.0.1:{await_port(service)}"
        def request(op, body=None, *, authenticated=True):
            headers = {"Content-Type": "application/json"}
            if authenticated:
                headers["X-Stillmix"] = token
            payload = None if body is None else json.dumps(body).encode()
            req = Request(base + "/api/" + op, data=payload, headers=headers)
            with HTTP.open(req, timeout=5) as result:
                return json.load(result)

        inputs = self.store.inputs
        outside = self.root.parent / "Outside.wav"
        wav(outside)
        (inputs / "Alias.wav").symlink_to(outside)
        os.link(outside, inputs / "Hardlink.wav")
        os.mkfifo(inputs / "Pipe.wav")
        (inputs / "Directory.wav").mkdir()
        (inputs / "Bad.wav").write_bytes(b"incomplete")
        wav(inputs / "Wrong.wav", rate=32000)
        guide = wav(inputs / "Guide.wav")
        originals = {p: p.read_bytes() for p in [outside, inputs / guide, *(inputs / n for n in self.names)]}
        request("import", {"revision": 0, "name": guide})
        request("mix", {"revision": 1, "trackId": "master", "changes": {"bars": 1, "bpm": 200}})
        current = request("preview", {"revision": 2})
        end = monotonic() + 15
        while current["job"]["state"] == "running" and monotonic() < end:
            sleep(.03)
            current = request("state")
        self.assertEqual(current["job"]["state"], "done")
        before = self.store.path.read_bytes()
        valid = {"revision": 2, "names": self.names}
        invalid = [[], True, None, "Keys.wav", {}, [None], [1], [["Bass.WAV"]], [{}]]
        invalid += [["Keys.wav", bad] for bad in (
            guide, "Keys.wav", "Lost.wav", "Alias.wav", "Hardlink.wav", "Pipe.wav", "Directory.wav",
            "Bad.wav", "Wrong.wav", str(outside), "../Outside.wav", "Inputs/Bass.WAV", ".hidden.wav")]
        invalid += [[wav(inputs / f"Extra-{i}.wav") for i in range(16)]]  # 1 existing + 16
        cases = [(400, True, {**valid, "names": value}) for value in invalid]
        cases += [(400, True, {**valid, "path": str(outside)}), (401, False, valid),
                  (409, True, {**valid, "revision": 1})]
        for status, auth, body in cases:
            with self.subTest(body=body):
                with self.assertRaises(HTTPError) as denied:
                    request("import-batch", body, authenticated=auth)
                with denied.exception as error:
                    self.assertEqual(error.code, status)
                self.assertEqual(self.store.path.read_bytes(), before)
        after = request("state")
        for key in ("project", "revision", "previewUrl", "report"):
            self.assertEqual(after[key], current[key])
        url = current["previewUrl"]
        self.assertTrue(url.startswith(base + "/media/"))
        with HTTP.open(url, timeout=5) as response:
            self.assertEqual(response.read(4), b"RIFF")
        saved = request("import-batch", valid)
        self.assertEqual(saved["revision"], 3)
        self.assertEqual([t["file"] for t in saved["project"]["tracks"]],
                         ["Inputs/" + name for name in [guide, *self.names]])
        self.assertIsNone(saved["previewUrl"])
        self.assertIsNone(saved["report"])
        with self.assertRaises(HTTPError) as expired:
            HTTP.open(url, timeout=5)
        with expired.exception as error:
            self.assertEqual(error.code, 404)
        self.assertEqual({p: p.read_bytes() for p in originals}, originals)


if __name__ == "__main__":
    unittest.main()
