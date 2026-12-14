"""Empty workspace lifecycle through the actual store, HTTP CLI and MCP stdio."""
from concurrent.futures import ThreadPoolExecutor
import io
import json
import os
from pathlib import Path
import secrets
import subprocess as sp
import sys
from tempfile import TemporaryDirectory
from time import monotonic, sleep
import unittest
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener
import wave

from engine import demo_project
from scripts.session import await_port, stop
from service.project import Conflict, Store

ROOT = Path(__file__).resolve().parents[1]
HTTP = build_opener(ProxyHandler({}))


def fresh(path):
    return Store(path, initialize=True, new_empty=True)


def wav(path):
    with wave.open(str(path), "wb") as source:
        source.setparams((1, 2, 48000, 0, "NONE", ""))
        source.writeframes(b"\x80\x1f\x80\xe0" * 12000)
    return path.read_bytes()


class EmptyProject(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name).resolve() / "selected"

    def test_demo_and_existing_edits_are_never_reset(self):
        for make_empty in (False, True):
            path = self.path / str(make_empty)
            store = Store(path, initialize=True, new_empty=make_empty)
            initial = store.read()
            self.assertEqual(initial.revision, 0)
            if make_empty:
                self.assertEqual(initial.project, {"name": "Untitled", "bpm": 96, "bars": 4,
                                                  "masterDb": -3, "tracks": []})
            else:
                self.assertEqual(initial.project, demo_project())
            edited = store.edit("mix", {"trackId": "master", "changes": {"bpm": 160}, "revision": 0})
            original = store.path.read_bytes()
            marker = store.path.stat().st_mtime_ns
            with self.assertRaises(Conflict):
                fresh(path)
            self.assertEqual(Store(path, initialize=True).read(), edited)
            self.assertEqual(store.path.read_bytes(), original)
            self.assertEqual(store.path.stat().st_mtime_ns, marker)

    def test_malformed_or_linked_project_remains_untouched(self):
        for key in ("malformed", "wrong_type", "broken_link", "link"):
            path = self.path / key
            path.mkdir(parents=True)
            target = path / "project.json"
            external = self.path / "other.json"
            if key == "link":
                external.write_bytes(b"unmodified")
            if "link" in key:
                target.symlink_to(external)
            else:
                target.write_bytes(b"{bad" if key == "malformed" else
                                   b'{"revision": 0, "project": {"name":"X", "tracks": null}}')
            before = target.lstat()
            for empty in (True, False):
                with self.subTest(key=key, empty=empty), self.assertRaises((OSError, ValueError)):
                    Store(path, initialize=True, new_empty=empty)
                self.assertEqual(list(path.iterdir()), [target])  # Not even an Inputs dir or lock.
                self.assertEqual(target.lstat().st_ino, before.st_ino)
                self.assertEqual(target.lstat().st_mtime_ns, before.st_mtime_ns)
            if key == "link":
                self.assertEqual(external.read_bytes(), b"unmodified")

    def test_only_one_initializer_claims_new_project(self):
        def create(_):
            try:
                return fresh(self.path).read().revision
            except Conflict:
                return "already initialized"
        with ThreadPoolExecutor(max_workers=2) as clients:
            self.assertCountEqual(clients.map(create, (0, 1)), [0, "already initialized"])
        self.assertEqual(Store(self.path).read().project["tracks"], [])

    def test_mcp_cannot_initialize_or_publish_a_blank_project(self):
        cmd = [sys.executable, "-IB", str(ROOT / "agent/server.py"), "--project-dir", str(self.path)]
        for extra in ([], ["--new-empty"], ["--allow-render", "--allow-edits"]):
            result = sp.run(cmd + extra, capture_output=True, input="", text=True, timeout=10)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(self.path.exists())
        store = fresh(self.path)
        before = set(self.path.iterdir())
        messages = [
            {"id": 1, "method": "initialize", "params": {"protocolVersion": "2025-11-25",
             "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}}},
            {"method": "notifications/initialized"},
            {"id": 2, "method": "tools/list"},
            {"id": 3, "method": "tools/call", "params": {"name": "inspect_project", "arguments": {}}},
            {"id": 4, "method": "tools/call", "params": {"name": "render_mix",
             "arguments": {"kind": "export", "revision": 0}}},
        ]
        payload = "".join(json.dumps({"jsonrpc": "2.0", **row}) + "\n" for row in messages)
        for flags in ([], ["--allow-render"]):
            result = sp.run(cmd + flags, input=payload, capture_output=True, text=True,
                            check=True, timeout=10)
            replies = {row["id"]: row for row in map(json.loads, result.stdout.splitlines())}
            self.assertEqual(replies[3]["result"]["structuredContent"]["project"]["tracks"], [])
            tools = [t["name"] for t in replies[2]["result"]["tools"]]
            if flags:
                self.assertEqual(tools, ["inspect_project", "render_mix"])
                self.assertTrue(replies[4]["result"]["isError"])
                self.assertIn("WAV", replies[4]["result"]["content"][0]["text"])
            else:
                self.assertEqual(tools, ["inspect_project"])
                self.assertIn("error", replies[4])
            self.assertEqual(set(self.path.iterdir()), before)
            self.assertEqual(store.read().revision, 0)

    def test_blank_accepts_sixteen_stems_without_demo_slots(self):
        store = fresh(self.path)
        for i in range(17):
            name = f"Stem {i}.wav"
            wav(store.inputs / name)
            body = {"revision": i, "name": name}
            if i == 16:
                with self.assertRaises(ValueError):
                    store.edit("import", body)
            else:
                store.edit("import", body)
        result = store.read()
        self.assertEqual(result.revision, 16)
        self.assertEqual([t["instrument"] for t in result.project["tracks"]], ["wav"] * 16)

    def test_cli_empty_then_first_import_export_remove_and_reopen(self):
        token = secrets.token_hex(32)
        cmd = [sys.executable, "-B", "-m", "service.httpd", "--project-dir", str(self.path), "--new-empty"]
        env = {**os.environ, "STILLMIX_TOKEN": token}
        process = sp.Popen(cmd, env=env, cwd=ROOT, stdin=sp.DEVNULL, stdout=sp.PIPE)
        self.addCleanup(stop, process)
        base = f"http://127.0.0.1:{await_port(process)}"

        def api(op, body=None):
            data = json.dumps(body).encode() if body is not None else None
            req = Request(base + "/api/" + op, data=data, headers={
                "X-Stillmix": token, "Content-Type": "application/json"})
            with HTTP.open(req, timeout=5) as answer:
                return json.load(answer)

        def bounce(op):
            state = api(op, {"revision": 2})
            deadline = monotonic() + 15
            while state["job"]["state"] == "running" and monotonic() < deadline:
                sleep(.03)
                state = api("state")
            self.assertEqual(state["job"]["state"], "done", state["job"])
            self.assertEqual(state["revision"], 2)
            return state

        initial = api("state")
        self.assertEqual(initial["project"]["tracks"], [])
        self.assertEqual(initial["inputs"], [])
        for op in ("preview", "export"):
            with self.assertRaises(HTTPError) as denied:
                api(op, {"revision": 0})
            with denied.exception as err:
                self.assertEqual(err.code, 400)
                self.assertIn("WAV", json.load(err)["error"])
        self.assertEqual(api("state"), initial)
        self.assertEqual(set(p.name for p in self.path.iterdir()), {"project.json", "Inputs", ".stillmix.lock"})
        api("mix", {"revision": 0, "trackId": "master", "changes": {"bars": 1, "bpm": 200}})
        stem = self.path / "Inputs" / "Take.wav"
        original = wav(stem)
        imported = api("import", {"revision": 1, "name": stem.name})
        self.assertEqual(len(imported["project"]["tracks"]), 1)
        first = imported["project"]["tracks"][0]
        self.assertEqual(first["instrument"], "wav")
        preview = bounce("preview")
        self.assertTrue(preview["previewUrl"].startswith(base + "/media/"))
        with HTTP.open(preview["previewUrl"], timeout=5) as answer:
            audio = answer.read()
        with wave.open(io.BytesIO(audio), "rb") as w:
            self.assertEqual((w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()),
                             (48000, 2, 3, 57600))
            self.assertTrue(any(w.readframes(24000)))
            self.assertFalse(any(w.readframes(33600)))  # No hidden demo signal after the stem.
        output = Path(bounce("export")["exportPath"])
        self.assertEqual(output.read_bytes(), audio)
        last = api("remove", {"revision": 2, "trackId": first["id"]})
        self.assertEqual(last["project"]["tracks"], [])
        self.assertEqual(last["revision"], 3)
        for key in ("previewUrl", "exportPath", "report"):
            self.assertIsNone(last[key])
        with self.assertRaises(HTTPError) as expired:
            HTTP.open(preview["previewUrl"], timeout=5)
        expired.exception.close()
        self.assertEqual(stem.read_bytes(), original)
        self.assertEqual(output.read_bytes(), audio)
        stop(process)
        retry = sp.run(cmd, cwd=ROOT, env=env, capture_output=True, timeout=5)
        self.assertNotEqual(retry.returncode, 0)
        self.assertFalse(retry.stdout)
        self.assertNotIn(token.encode(), retry.stderr)
        reopened = Store(self.path, initialize=True).read()
        self.assertEqual((reopened.revision, reopened.project), (3, last["project"]))


if __name__ == "__main__":
    unittest.main()
