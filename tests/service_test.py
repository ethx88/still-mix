"""Exercise shared revisions, real MCP pipes and authenticated media. No user audio."""
from concurrent.futures import ThreadPoolExecutor
import http.client
import json
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit
import wave

from service.httpd import Handler, Session, ThreadingHTTPServer
from service.project import Conflict, Store

ROOT = Path(__file__).resolve().parents[1]


def mix(revision=0, track="guitar", **changes):
    return {"revision": revision, "trackId": track, "changes": changes}


def write_stem(path):
    with wave.open(str(path), "wb") as wav:
        wav.setparams((1, 2, 48000, 48, "NONE", ""))
        wav.writeframes(b"\x00\x20" * 48)


class Workspace(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "selected"
        self.store = Store(self.path, initialize=True)

    def test_reopen_invalid_noop_and_conflict(self):
        self.assertEqual(self.store.edit("mix", mix(gainDb=-4)).revision, 0)
        for changes in ({"gainDb": True}, {"gainDb": float("nan")}, {"mute": 0},
                        {"pan": 1.2}, {"solo": "true"}, {"file": "../file.wav"}, {}):
            with self.assertRaises(ValueError):
                self.store.edit("mix", mix(**changes))
        out = self.store.edit("mix", mix(mute=True, lowDb=3, send=.4))
        reopened = Store(self.path)
        self.assertEqual(reopened.read(), out)
        with self.assertRaises(Conflict):
            reopened.edit("mix", mix(gainDb=1))
        with self.assertRaises(ValueError):
            reopened.edit("mix", mix(True, gainDb=1))
        self.assertEqual(out.revision, 1)
        self.assertEqual(reopened.read(), out)

    def test_two_clients_compare_and_swap(self):
        def edit(n):
            try:
                return Store(self.path).edit("mix", mix(gainDb=n)).revision
            except Conflict:
                return "conflict"
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertCountEqual(pool.map(edit, [-6, -8]), [1, "conflict"])

    def test_no_implicit_repair_or_clobber(self):
        self.store.path.write_text("{invalid")
        with self.assertRaises(ValueError):
            Store(self.path, initialize=True)
        self.assertEqual(self.store.path.read_text(), "{invalid")
        self.store.path.unlink()
        other = self.path.parent / "outside"
        other.write_bytes(b"untouched")
        self.store.path.symlink_to(other)
        with self.assertRaises(OSError):
            Store(self.path, initialize=True)
        self.assertEqual(other.read_bytes(), b"untouched")

    def test_stem_scope_and_removal_preserve_source(self):
        stem = self.store.inputs / "Trống A.wav"
        write_stem(stem)
        original = stem.read_bytes()
        (self.store.inputs / "link.wav").symlink_to(stem)
        self.assertEqual(self.store.available(), [stem.name])
        for bad in ["link.wav", "../Trống A.wav", str(stem), "dir/file.wav", "missing.wav"]:
            with self.assertRaises(ValueError):
                self.store.edit("import", {"name": bad, "revision": 0})
        result = self.store.edit("import", {"name": stem.name, "revision": 0})
        last = result.project["tracks"][-1]
        self.assertEqual(last["file"], "Inputs/" + stem.name)
        with self.assertRaises(ValueError):
            self.store.edit("import", {"name": stem.name, "revision": 1})
        self.store.edit("remove", {"trackId": last["id"], "revision": 1})
        self.assertEqual(stem.read_bytes(), original)
        self.assertEqual(len(self.store.read().project["tracks"]), 4)

    def test_stale_and_failed_bounces_publish_nothing(self):
        def change(project, target, **kwargs):
            write_stem(target)
            self.store.edit("mix", mix(mute=True))
            return {}
        with patch("service.project.render", change), self.assertRaises(Conflict):
            self.store.bounce("export", self.store.read())
        with patch("service.project.render", side_effect=OSError()), self.assertRaises(OSError):
            self.store.bounce("export", self.store.read())
        self.assertFalse(list((self.path / "Exports").iterdir()))
        with self.store.locked(create=True, rendering=True), self.assertRaises(Conflict):
            self.store.bounce("preview", self.store.read())

    def test_symlinked_output_and_duplicate_name(self):
        (self.path / "Exports").symlink_to(self.path.parent, target_is_directory=True)
        with self.assertRaises(ValueError):
            self.store.bounce("export", self.store.read())
        def render(project, target, **kwargs):
            write_stem(target)
            return {}
        with patch("service.project.render", render), patch("service.project.secrets.token_hex", return_value="fixed"):
            first, _ = self.store.bounce("preview", self.store.read())
            first.write_bytes(b"untouched")
            with self.assertRaises(FileExistsError):
                self.store.bounce("preview", self.store.read())
            self.assertEqual(first.read_bytes(), b"untouched")

    def test_modified_preview_is_revoked_without_deletion(self):
        session = Session(self.store, secrets.token_hex(32), 12345)
        self.addCleanup(session.close)
        def render(project, target, **kwargs):
            write_stem(target)
            return {}
        with patch("service.project.render", render):
            session.api("preview", {"revision": 0})
            session.worker.join(timeout=5)
        path = session.preview
        path.write_bytes(b"edited elsewhere")
        self.assertIsNone(session.open_media(session.media))
        state = session.api()
        self.assertIsNone(state["previewUrl"])
        self.assertEqual(state["job"]["state"], "error")
        self.assertEqual(path.read_bytes(), b"edited elsewhere")

    def test_stem_replacement_during_render_invalidates_export(self):
        source = self.store.inputs / "Piano.wav"
        write_stem(source)
        snap = self.store.edit("import", {"name": source.name, "revision": 0})
        def render(project, target, **kwargs):
            replacement = self.store.inputs / "replacement.wav"
            write_stem(replacement)
            replacement.replace(source)
            write_stem(target)
            return {}
        with patch("service.project.render", render), self.assertRaises(Conflict):
            self.store.bounce("export", snap)
        self.assertFalse(list((self.path / "Exports").iterdir()))

    def test_real_http_range_scope_and_revocation(self):
        token = secrets.token_hex(32)
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(httpd.server_close)
        session = httpd.session = Session(self.store, token, httpd.server_port)
        self.addCleanup(session.close)
        thread = threading.Thread(target=httpd.serve_forever, args=(.02,), daemon=True)
        thread.start()
        self.addCleanup(httpd.shutdown)

        def request(path, *, method="GET", **headers):
            client = http.client.HTTPConnection("127.0.0.1", httpd.server_port, timeout=5)
            try:
                client.request(method, path, headers=headers)
                response = client.getresponse()
                return response.status, response.read(), response.headers
            finally:
                client.close()
        auth = {"X-Stillmix": token}
        self.assertEqual(request("/api/state", **auth)[0], 200)
        self.assertEqual(request("/api/state", Origin="https://outside.invalid", **auth)[0], 403)
        self.assertEqual(request("/api/state", Host="outside.invalid", **auth)[0], 403)
        session.api("mix", mix(0, "master", bars=1, bpm=200))
        session.api("preview", {"revision": 1})
        session.worker.join(timeout=20)
        state = session.api()
        self.assertEqual(state["job"]["state"], "done")
        url = urlsplit(state["previewUrl"])
        route = url.path + "?" + url.query
        self.assertNotIn(token, route)
        self.assertEqual(request(url.path, **auth)[0], 404)
        self.assertEqual(request("/api/state", **{"X-Stillmix": url.query.split("=")[1]})[0], 401)
        code, body, head = request(route, method="HEAD")
        self.assertEqual((code, body), (200, b""))
        length = int(head["Content-Length"])
        self.assertEqual(request(route, Range="bytes=0-3")[:2], (206, b"RIFF"))
        self.assertEqual(request(route, Range="bytes=-8")[1], session.preview.read_bytes()[-8:])
        self.assertEqual(request(route, Range=f"bytes={length}-")[0], 416)
        self.store.edit("mix", mix(1, solo=True))  # independent client
        self.assertEqual(request(route)[0], 404)
        self.assertIsNone(session.api()["report"])

    def mcp(self, lines, *flags):
        data = "".join((line if isinstance(line, str) else json.dumps(line)) + "\n" for line in lines)
        proc = subprocess.run([sys.executable, "-IB", str(ROOT / "agent/server.py"),
                               "--project-dir", str(self.path), *flags], cwd=self.path.parent,
                              input=data, text=True, capture_output=True, timeout=35, check=True)
        self.assertEqual(proc.stderr, "")
        return [json.loads(line) for line in proc.stdout.splitlines()]

    @staticmethod
    def handshake():
        return [{"id": 1, "jsonrpc": "2.0", "method": "initialize",
                 "params": {"protocolVersion": "2025-11-25", "capabilities": {},
                            "clientInfo": {"name": "test", "version": "1"}}},
                {"jsonrpc": "2.0", "method": "notifications/initialized"},
                {"id": 2, "jsonrpc": "2.0", "method": "tools/list"}]

    @staticmethod
    def call(name, args, ident=3):
        return {"id": ident, "jsonrpc": "2.0", "method": "tools/call",
                "params": {"name": name, "arguments": args}}

    def test_mcp_readonly_stdio_and_handshake_required(self):
        before = {p.name: p.stat().st_mtime_ns for p in self.path.iterdir()}
        edit = self.call("set_mix", mix(gainDb=-8), 4)
        lines = ["{broken", self.call("inspect_project", {}), *self.handshake(),
                 self.call("inspect_project", {}), edit,
                 self.call("render_mix", {"revision": 0, "kind": "export"}, 5)]
        r = self.mcp(lines)
        self.assertEqual([i["error"]["code"] for i in r[:2]], [-32700, -32002])
        self.assertIn("tools", r[2]["result"]["capabilities"])
        self.assertEqual([t["name"] for t in r[3]["result"]["tools"]], ["inspect_project"])
        self.assertEqual(r[4]["result"]["structuredContent"]["revision"], 0)
        self.assertEqual([i["error"]["code"] for i in r[5:]], [-32602, -32602])
        self.assertEqual(before, {p.name: p.stat().st_mtime_ns for p in self.path.iterdir()})

    def test_mcp_explicit_edit_export_no_path_or_notifications(self):
        notification = self.call("set_mix", mix(mute=True))
        del notification["id"]
        lines = [*self.handshake(), notification,
                 self.call("set_mix", mix(0, "master", bars=1, bpm=200)),
                 self.call("set_mix", mix(gainDb=-8), 4),
                 self.call("render_mix", {"kind": "export", "revision": 1, "path": "../bad.wav"}, 5),
                 self.call("render_mix", {"kind": "export", "revision": 1}, 6)]
        r = self.mcp(lines, "--allow-edits", "--allow-render")
        self.assertEqual(len(r), 6)
        self.assertEqual(r[2]["result"]["structuredContent"]["revision"], 1)
        self.assertTrue(r[3]["result"]["isError"])
        self.assertTrue(r[4]["result"]["isError"])
        data = r[5]["result"]["structuredContent"]
        exported = self.path / data["relativePath"]
        self.assertEqual(exported.parent, self.path / "Exports")
        with wave.open(str(exported), "rb") as wav:
            self.assertEqual((wav.getsampwidth(), wav.getframerate(), wav.getnchannels()), (3, 48000, 2))
            self.assertEqual(wav.getnframes(), data["report"]["frames"])
        self.assertFalse((self.path.parent / "bad.wav").exists())


if __name__ == "__main__":
    unittest.main()
