"""Exercise shared revisions, real MCP pipes and authenticated media. No user audio."""
from concurrent.futures import ThreadPoolExecutor
import errno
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
from service.project import Conflict, RenderSlotBusy, Store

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

    def import_stem(self):
        path = self.store.inputs / "Take.wav"
        write_stem(path)
        snap = self.store.edit("import", {"name": path.name, "revision": 0})
        return snap.project["tracks"][-1]["id"]

    def test_wav_position_canonical_zero_persistence_and_conflict(self):
        track_id = self.import_stem()
        before = self.store.path.read_bytes()
        self.assertNotIn(b"startFrame", before)
        same = self.store.edit("mix", mix(1, track_id, startFrame=0))
        self.assertEqual(same.revision, 1)
        self.assertEqual(self.store.path.read_bytes(), before)
        end = self.store.edit("mix", mix(1, track_id, startFrame=3_071_999))
        self.assertEqual(end.revision, 2)
        self.assertEqual(Store(self.path).read().project["tracks"][-1]["startFrame"], 3_071_999)
        with self.assertRaises(Conflict):
            self.store.edit("mix", mix(1, track_id, startFrame=0))
        self.assertEqual(self.store.edit("mix", mix(2, track_id, startFrame=3_071_999)), end)
        reset = self.store.edit("mix", mix(2, track_id, startFrame=0, pan=.5))
        self.assertEqual(reset.revision, 3)
        self.assertEqual(reset.project["tracks"][-1]["pan"], .5)
        self.assertNotIn(b"startFrame", self.store.path.read_bytes())

    def test_position_is_wav_only_strict_integer_and_atomic(self):
        track_id = self.import_stem()
        before = self.store.read()
        for bad in (True, False, -1, 0.0, 1.0, 1.5, 12_288_000, "4800", None):
            with self.subTest(value=bad), self.assertRaises(ValueError):
                self.store.edit("mix", mix(1, track_id, gainDb=-12, startFrame=bad))
        for other in ("master", "guitar", "piano", "drums", "bass"):
            for value in (0, 1):
                with self.subTest(track=other, value=value), self.assertRaises(ValueError):
                    self.store.edit("mix", mix(1, other, startFrame=value))
        with self.assertRaises(ValueError):
            self.store.edit("mix", mix(1, track_id, startFrame=1, file="Inputs/Other.wav"))
        self.assertEqual(self.store.read(), before)

    def test_wav_fades_reset_independently_and_zero_stays_absent(self):
        track_id = self.import_stem()
        initial = self.store.path.read_bytes()
        self.assertNotIn(b"fadeInFrames", initial)
        self.assertNotIn(b"fadeOutFrames", initial)
        zero = mix(1, track_id, fadeInFrames=0, fadeOutFrames=0)
        self.assertEqual(self.store.edit("mix", zero).revision, 1)
        self.assertEqual(self.store.path.read_bytes(), initial)
        changes = mix(1, track_id, startFrame=3, fadeInFrames=48_000, fadeOutFrames=1)
        current = self.store.edit("mix", changes)
        self.assertEqual(current.revision, 2)
        self.assertEqual(Store(self.path).read(), current)
        with self.assertRaises(Conflict):
            self.store.edit("mix", zero)
        repeated = self.store.edit("mix", {**changes, "revision": 2})
        self.assertEqual(repeated, current)
        out = self.store.edit("mix", mix(2, track_id, fadeInFrames=0))
        stem = out.project["tracks"][-1]
        self.assertNotIn("fadeInFrames", stem)
        self.assertEqual((stem["fadeOutFrames"], stem["startFrame"]), (1, 3))
        self.store.edit("mix", mix(3, track_id, fadeInFrames=1, fadeOutFrames=48_000))
        reset = self.store.edit("mix", {**zero, "revision": 4})
        self.assertEqual(reset.revision, 5)
        self.assertEqual(reset.project["tracks"][-1]["startFrame"], 3)
        self.assertNotIn(b"fadeInFrames", self.store.path.read_bytes())
        self.assertNotIn(b"fadeOutFrames", self.store.path.read_bytes())

    def test_fades_are_wav_only_and_reject_invalid_changes_atomically(self):
        track_id = self.import_stem()
        before = self.store.read()
        for key in ("fadeInFrames", "fadeOutFrames"):
            for value in (False, True, -1, 0.0, 1.0, 1.5, 48_001, "100", None):
                with self.subTest(field=key, value=value), self.assertRaises(ValueError):
                    self.store.edit("mix", mix(1, track_id, gainDb=-7, **{key: value}))
            for other in ("master", "guitar", "piano", "drums", "bass"):
                for value in (0, 1):
                    with self.subTest(field=key, track=other, value=value), self.assertRaises(ValueError):
                        self.store.edit("mix", mix(1, other, **{key: value}))
        with self.assertRaises(ValueError):
            self.store.edit("mix", mix(1, track_id, fadeInFrames=1, file="Inputs/Other.wav"))
        self.assertEqual(self.store.read(), before)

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
        with self.store.locked(create=True, rendering=True), self.assertRaises(RenderSlotBusy) as busy:
            self.store.bounce("preview", self.store.read())
        self.assertIsInstance(busy.exception, Conflict)
        self.assertEqual(str(busy.exception), "A render is already running")

    def test_async_render_slot_rejection_names_the_attempt_and_manual_retry(self):
        session = Session(self.store, secrets.token_hex(32), 12345)
        self.addCleanup(session.close)
        baseline = self.store.path.read_bytes()
        messages = {
            "preview": ("Lần dựng trước chưa bắt đầu vì trùng lúc dự án xử lý tác vụ khác. "
                        "Khi tác vụ đó xong, nhấn Dựng thử hoặc Dựng lại."),
            "export": ("Lần xuất WAV trước chưa bắt đầu vì trùng lúc dự án xử lý tác vụ khác. "
                       "Khi tác vụ đó xong, nhấn Xuất WAV để thử lại."),
        }
        for kind, message in messages.items():
            with self.subTest(kind=kind), patch("service.project.render") as render:
                with self.store.locked(create=True, rendering=True):
                    initial = session.api(kind, {"revision": 0})
                    self.assertEqual(initial["job"], {"kind": kind, "state": "running", "message": ""})
                    session.worker.join(5)
                    self.assertFalse(session.worker.is_alive())
                done = session.api()
                self.assertEqual(done["job"], {"kind": kind, "state": "error", "message": message})
                self.assertIsNone(done["previewUrl"])
                self.assertIsNone(done["exportId"])
                render.assert_not_called()
        self.assertEqual(self.store.path.read_bytes(), baseline)
        for folder in ("Previews", "Exports"):
            self.assertFalse(list((self.path / folder).glob("*.wav")))

    def test_render_diagnoses_only_the_confirmed_missing_linked_stem(self):
        store = Store(self.path.parent / "only-two-wavs", initialize=True, new_empty=True)
        first, second = (store.inputs / name for name in ("Jazz A.wav", "Jazz B.wav"))
        for file in (first, second):
            write_stem(file)
        snap = store.edit("import-batch", {"revision": 0, "names": [first.name, second.name]})
        source = second.read_bytes()
        archived = store.root / "Archived.wav"
        second.rename(archived)
        session = Session(store, secrets.token_hex(32), 12345)
        self.addCleanup(session.close)

        def wait_for(kind):
            session.api(kind, {"revision": snap.revision})
            session.worker.join(5)
            self.assertFalse(session.worker.is_alive())
            return session.api()

        for kind in ("preview", "export"):
            with self.subTest(kind=kind):
                result = wait_for(kind)
                self.assertEqual(result["job"], {"kind": kind, "state": "error",
                    "code": "missing-wav-source", "message": ("Không tìm thấy WAV của kênh 2. "
                                "Khôi phục tệp trong Inputs/ hoặc gỡ kênh ở Nguồn WAV.")})
                self.assertIsNone(result["previewUrl"])
                self.assertIsNone(result["exportId"])
                self.assertEqual(result["revision"], snap.revision)
                self.assertEqual(archived.read_bytes(), source)

        for fault in (FileNotFoundError(errno.ENOENT, "unrelated", "Other.wav"),
                      FileNotFoundError(errno.ENOENT, "path", str(second)),
                      PermissionError(errno.EACCES, "denied", second.name),
                      ValueError("invalid or truncated RIFF/WAVE")):
            with self.subTest(fault=type(fault)), patch.object(store, "_publish", side_effect=fault):
                state = wait_for("preview")
                self.assertEqual(state["job"]["state"], "error")
                self.assertNotIn("Không tìm thấy WAV", state["job"]["message"])
                self.assertNotIn("code", state["job"])
                self.assertNotIn(str(store.root), state["job"]["message"])

        archived.rename(second)
        passive = session.api()
        self.assertEqual(passive["job"], {"kind": None, "state": "idle", "message": ""})
        self.assertIsNone(passive["report"])
        self.assertIsNone(passive["previewUrl"])
        self.assertEqual(wait_for("preview")["job"]["state"], "done")
        self.assertEqual(second.read_bytes(), source)
        self.assertFalse(list((store.root / "Exports").glob("*.wav")))

    def test_async_plain_conflicts_do_not_claim_the_render_slot_was_held(self):
        session = Session(self.store, secrets.token_hex(32), 12345)
        self.addCleanup(session.close)
        for kind, message in (("preview", "A render is already running"),
                              ("export", "Project changed before render")):
            with self.subTest(kind=kind), patch.object(self.store, "_publish", side_effect=Conflict(message)):
                session.api(kind, {"revision": 0})
                session.worker.join(5)
                self.assertEqual(session.api()["job"],
                                 {"kind": kind, "state": "error", "message": message})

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

    def live_http(self):
        token = secrets.token_hex(32)
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(httpd.server_close)
        session = httpd.session = Session(self.store, token, httpd.server_port)
        self.addCleanup(session.close)
        thread = threading.Thread(target=httpd.serve_forever, args=(.02,), daemon=True)
        thread.start()
        self.addCleanup(httpd.shutdown)

        def request(path, *, method="GET", body=None, **headers):
            client = http.client.HTTPConnection("127.0.0.1", httpd.server_port, timeout=5)
            try:
                if body is not None:
                    headers["Content-Type"] = "application/json"
                    body = json.dumps(body).encode()
                client.request(method, path, body=body, headers=headers)
                response = client.getresponse()
                return response.status, response.read(), response.headers
            finally:
                client.close()
        return session, request, {"X-Stillmix": token}

    def test_real_http_range_scope_and_revocation(self):
        session, request, auth = self.live_http()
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
        self.assertNotIn(auth["X-Stillmix"], route)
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

    def test_ui_only_track_name_validation_auth_and_receipts(self):
        source = self.store.inputs / "Takes.wav"
        write_stem(source)
        imported = self.store.edit("import", {"revision": 0, "name": source.name})
        stem = imported.project["tracks"][-1]
        track = stem["id"]
        self.store.edit("mix", mix(1, "master", bars=1, bpm=200))
        self.store.edit("mix", mix(2, track, solo=True))
        session, request, auth = self.live_http()

        def edit(body, expected=200, **headers):
            code, raw, _ = request("/api/mix", method="POST", body=body, **headers)
            self.assertEqual(code, expected, raw)
            return json.loads(raw)

        for kind in ("preview", "export"):
            self.assertEqual(request("/api/" + kind, method="POST", body={"revision": 3}, **auth)[0], 200)
            session.worker.join(timeout=20)
            self.assertEqual(session.api()["job"]["state"], "done")
        old = session.api()
        old_master = Path(old["exportPath"])
        old_master_bytes = old_master.read_bytes()
        old_source = source.read_bytes()
        before = self.store.path.read_bytes()
        old_media = session.media
        label = "Đàn đệm 🎸"
        body = mix(3, track, name=label)
        edit(body, 401)
        edit(body, 401, **{"X-Stillmix": "wrong"})
        edit(body, 403, Origin="https://outside.invalid", **auth)
        edit(body, 403, Host="outside.invalid", **auth)
        for invalid in ("", "   ", "X" * 97, "line\n", "name\u200b", "name\u00a0",
                        None, 123, True, ["name"]):
            edit(mix(3, track, name=invalid), 400, **auth)
        for invalid in (mix(3, track, name=label, gainDb=0),
                        mix(3, track, name=label, file="Inputs/no.wav"),
                        mix(3, "master", name=label),
                        mix(3, "unknown", name=label),
                        {**body, "allow_track_name": True}):
            edit(invalid, 400, **auth)
        edit(mix(2, track, name=label), 409, **auth)
        with self.assertRaises(ValueError):
            self.store.edit("mix", body)
        unchanged = edit(mix(3, track, name=stem["name"]), **auth)
        self.assertEqual(unchanged["revision"], 3)
        self.assertEqual(unchanged["previewUrl"], old["previewUrl"])
        self.assertEqual(unchanged["exportId"], old["exportId"])
        self.assertEqual(self.store.path.read_bytes(), before)

        # Duplicate labels are intentionally permitted by the project model;
        # the UI edits the exact ID, not the display name.
        renamed = edit(body, **auth)
        self.assertEqual(renamed["revision"], 4)
        now = self.store.read().project["tracks"][-1]
        self.assertEqual(now["name"], label)
        self.assertEqual({k: v for k, v in now.items() if k != "name"},
                         {k: v for k, v in stem.items() if k not in ("name", "solo")} | {"solo": True})
        self.assertIsNone(renamed["previewUrl"])
        self.assertIsNone(renamed["exportId"])
        self.assertIsNone(session.open_media(old_media))
        self.assertEqual(old_master.read_bytes(), old_master_bytes)
        self.assertEqual(source.read_bytes(), old_source)
        duplicate = edit(mix(4, track, name="Guitar"), **auth)
        self.assertEqual(duplicate["revision"], 5)
        self.assertEqual([t["name"] for t in duplicate["project"]["tracks"]].count("Guitar"), 2)
        self.assertEqual(edit(mix(5, track, name="🎸"*96), **auth)["revision"], 6)
        edit(mix(6, track, name="🎸"*97), 400, **auth)
        self.assertEqual(self.store.read().revision, 6)

    def test_mcp_never_grants_track_rename_even_with_all_flags(self):
        before = self.store.path.read_bytes()
        body = mix(0, "guitar", name="Agent Rename")
        call = self.call("set_mix", body)
        for flags in ((), ("--allow-render",)):
            replies = self.mcp([*self.handshake(), call], *flags)
            self.assertEqual(replies[-1]["error"]["code"], -32602)
        for flags in (("--allow-edits",), ("--allow-edits", "--allow-render")):
            replies = self.mcp([*self.handshake(), call,
                                self.call("set_mix", {**body, "allow_track_name": True}, 4),
                                self.call("set_mix", mix(0, "guitar", name="Agent Rename", gainDb=-20), 5),
                                self.call("inspect_project", {}, 6)], *flags)
            tools = {tool["name"]: tool for tool in replies[1]["result"]["tools"]}
            self.assertNotIn("name", tools["set_mix"]["inputSchema"]["properties"]["changes"]["properties"])
            self.assertTrue(all(reply["result"]["isError"] for reply in replies[2:5]))
            self.assertEqual(replies[5]["result"]["structuredContent"]["revision"], 0)
        self.assertEqual(self.store.path.read_bytes(), before)
        self.assertEqual(self.store.read().project["tracks"][0]["name"], "Guitar")

    def test_mcp_position_scope_schema_and_preview_revocation(self):
        track_id = self.import_stem()
        session = Session(self.store, secrets.token_hex(32), 12345)
        self.addCleanup(session.close)
        session.api("mix", mix(1, "master", bars=1, bpm=200))
        session.api("mix", mix(2, track_id, solo=True))
        session.api("preview", {"revision": 3})
        session.worker.join(timeout=20)
        self.assertEqual(session.api()["job"]["state"], "done")
        old_media = session.media
        self.assertIsNotNone(old_media)
        request = self.call("set_mix", mix(3, track_id, startFrame=12_345), 5)
        for flags in ((), ("--allow-render",)):
            replies = self.mcp([*self.handshake(), request], *flags)
            self.assertEqual(replies[-1]["error"]["code"], -32602)
            self.assertEqual(self.store.read().revision, 3)
        unchanged = session.api("mix", mix(3, track_id, startFrame=0))
        self.assertEqual(unchanged["revision"], 3)
        self.assertEqual(session.media, old_media)
        replies = self.mcp([*self.handshake(),
                            self.call("set_mix", mix(3, track_id, startFrame=1.0), 3),
                            self.call("set_mix", mix(3, "piano", startFrame=0), 4), request,
                            self.call("inspect_project", {}, 6)], "--allow-edits")
        tools = {tool["name"]: tool for tool in replies[1]["result"]["tools"]}
        self.assertEqual(set(tools), {"inspect_project", "set_mix"})
        schema = tools["set_mix"]["inputSchema"]["properties"]["changes"]["properties"]["startFrame"]
        self.assertEqual((schema["type"], schema["minimum"], schema["maximum"]), ("integer", 0, 12_287_999))
        self.assertTrue(replies[2]["result"]["isError"])
        self.assertTrue(replies[3]["result"]["isError"])
        for reply in replies[4:]:
            state = reply["result"]["structuredContent"]
            self.assertEqual(state["revision"], 4)
            stem = state["project"]["tracks"][-1]
            self.assertEqual(stem["startFrame"], 12_345)
            self.assertNotIn("file", stem)
        self.assertIsNone(session.open_media(old_media))
        self.assertIsNone(session.api()["previewUrl"])
        self.assertIsNone(session.api()["report"])

    def test_long_arrangement_http_and_stdio_share_limits_and_revocations(self):
        stem = self.import_stem()
        session, request, auth = self.live_http()

        def edit(body, status=200):
            code, raw, _ = request("/api/mix", method="POST", body=body, **auth)
            self.assertEqual(code, status, raw)
            return json.loads(raw)

        edit(mix(1, "master", bars=1, bpm=200))
        edit(mix(2, stem, solo=True))
        self.assertEqual(request("/api/preview", method="POST", body={"revision": 3}, **auth)[0], 200)
        session.worker.join(timeout=20)
        first = session.api()
        self.assertEqual(first["job"]["state"], "done")
        media = session.media
        before = self.store.path.read_bytes()
        for bad in (0, 65, True, 64.0, "64", None):
            edit(mix(3, "master", bpm=60, bars=bad), 400)
        edit(mix(3, stem, bars=64), 400)
        edit(mix(3, stem, startFrame=12_288_000), 400)
        edit(mix(2, "master", bars=64), 409)
        edit(mix(3, "master", bars=1))  # No-op.
        change = self.call("set_mix", mix(3, "master", bars=64, bpm=60))
        denied = self.mcp([*self.handshake(), change])
        self.assertEqual(denied[-1]["error"]["code"], -32602)
        self.assertEqual(self.store.path.read_bytes(), before)
        self.assertEqual(request(media, Range="bytes=0-3")[:2], (206, b"RIFF"))
        self.assertEqual(session.api()["report"], first["report"])

        replies = self.mcp([*self.handshake(), change,
                            self.call("set_mix", mix(4, "master", bars=65), 4),
                            self.call("set_mix", mix(4, "master", bars=64.0), 5),
                            self.call("set_mix", mix(4, stem, startFrame=12_288_000), 6),
                            self.call("set_mix", mix(4, stem, startFrame=12_287_999), 7)],
                           "--allow-edits")
        tools = {tool["name"]: tool for tool in replies[1]["result"]["tools"]}
        schema = tools["set_mix"]["inputSchema"]["properties"]["changes"]["properties"]
        for key, lo, hi in (("bars", 1, 64), ("startFrame", 0, 12_287_999),
                            ("trimInFrame", 0, 8_640_000), ("trimOutFrame", 0, 8_640_000)):
            self.assertEqual((schema[key]["type"], schema[key]["minimum"], schema[key]["maximum"]),
                             ("integer", lo, hi))
        self.assertEqual(replies[2]["result"]["structuredContent"]["revision"], 4)
        for reply in replies[3:6]:
            self.assertTrue(reply["result"]["isError"])
        saved = replies[6]["result"]["structuredContent"]
        self.assertEqual(saved["revision"], 5)
        self.assertEqual(saved["project"]["tracks"][-1]["startFrame"], 12_287_999)
        self.assertEqual(request(media)[0], 404)
        self.assertIsNone(session.api()["report"])
        # Shortening the song preserves off-song placement, including after reopening.
        edit(mix(4, stem, startFrame=0), 409)
        short = edit(mix(5, "master", bars=16))
        self.assertEqual(short["revision"], 6)
        self.assertEqual(Store(self.path).read().project["tracks"][-1]["startFrame"], 12_287_999)
        restored = edit(mix(6, "master", bars=64))
        self.assertEqual((restored["project"]["bars"], restored["project"]["bpm"]), (64, 60))
        self.assertEqual(edit(mix(7, stem, startFrame=12_287_999))["revision"], 7)

    def test_master_comp_http_strict_scope_and_legacy_preview(self):
        stem = self.import_stem()
        session, request, auth = self.live_http()

        def edit(body, status=200):
            code, raw, _ = request("/api/mix", method="POST", body=body, **auth)
            self.assertEqual(code, status, raw)
            return json.loads(raw)

        edit(mix(1, "master", bars=1, bpm=200))
        legacy = self.store.path.read_bytes()
        self.assertNotIn(b"masterComp", legacy)
        self.assertEqual(request("/api/preview", method="POST", body={"revision": 2}, **auth)[0], 200)
        session.worker.join(timeout=20)
        state = session.api()
        self.assertEqual(state["job"]["state"], "done")
        self.assertNotIn("masterCompReductionDb", state["report"])
        old_media = session.media
        enable = mix(2, "master", masterComp=True)
        self.assertEqual(request("/api/mix", method="POST", body=enable)[0], 401)
        for bad in (0, 1, 0.0, 1.0, None, "true", "false", [], {}):
            edit(mix(2, "master", masterDb=3, masterComp=bad), 400)
        for track in (stem, "piano"):
            edit(mix(2, track, masterComp=False, gainDb=3), 400)
        edit(mix(2, "master", masterComp=True, masterCompReductionDb=1), 400)
        edit(mix(1, "master", masterComp=False), 409)
        noop = edit(mix(2, "master", masterComp=False))
        self.assertEqual(noop, state)
        self.assertEqual(self.store.path.read_bytes(), legacy)
        self.assertEqual(request(old_media, Range="bytes=0-3")[:2], (206, b"RIFF"))
        current = edit(enable)
        self.assertEqual(current["revision"], 3)
        self.assertIs(current["project"]["masterComp"], True)
        self.assertIsNone(current["previewUrl"])
        self.assertIsNone(current["report"])
        self.assertEqual(request(old_media)[0], 404)
        edit(enable, 409)
        self.assertEqual(edit(mix(3, "master", masterComp=True)), current)
        self.assertEqual(Store(self.path).read().project, current["project"])
        off = edit(mix(3, "master", masterComp=False))
        self.assertEqual(off["revision"], 4)
        self.assertEqual(off["project"], state["project"])
        self.assertNotIn(b"masterComp", self.store.path.read_bytes())

    def test_master_comp_stdio_permissions_copy_report_and_reversible_output(self):
        source = self.store.inputs / "Pulse.wav"
        with wave.open(str(source), "wb") as wav:
            wav.setparams((1, 2, 48000, 0, "NONE", ""))
            wav.writeframes((b"\x00\x60" * 24 + b"\x00\xa0" * 24) * 500)
        original = source.read_bytes()
        stem = self.store.edit("import", {"revision": 0, "name": source.name}).project["tracks"][-1]["id"]
        self.store.edit("mix", mix(1, stem, solo=True, pan=-1, gainDb=0))
        self.store.edit("mix", mix(2, "master", masterDb=0, bars=1, bpm=200))
        session, request, auth = self.live_http()

        def bounce(kind, revision):
            code, _, _ = request("/api/" + kind, method="POST", body={"revision": revision}, **auth)
            self.assertEqual(code, 200)
            session.worker.join(timeout=20)
            state = session.api()
            self.assertEqual(state["job"]["state"], "done", state["job"])
            return state

        baseline = bounce("preview", 3)
        plain = session.preview.read_bytes()
        old_media = session.media
        enable = self.call("set_mix", mix(3, "master", masterComp=True), 6)
        for flags in ((), ("--allow-render",)):
            denied = self.mcp([*self.handshake(), enable], *flags)
            self.assertEqual(denied[-1]["error"]["code"], -32602)
        replies = self.mcp([*self.handshake(),
                            self.call("set_mix", mix(3, stem, masterComp=True)),
                            self.call("set_mix", mix(3, "master", masterComp=1), 4),
                            self.call("set_mix", mix(3, "master", masterComp=False), 5),
                            enable, self.call("set_mix", mix(3, "master", masterComp=False), 7),
                            self.call("inspect_project", {}, 8)], "--allow-edits")
        tools = {t["name"]: t for t in replies[1]["result"]["tools"]}
        self.assertEqual(set(tools), {"inspect_project", "set_mix"})
        fields = tools["set_mix"]["inputSchema"]["properties"]["changes"]["properties"]
        self.assertEqual(fields["masterComp"]["type"], "boolean")
        self.assertNotIn("masterCompReductionDb", fields)
        for i in (2, 3, 6):
            self.assertTrue(replies[i]["result"]["isError"])
        self.assertEqual(replies[4]["result"]["structuredContent"]["revision"], 3)
        for i in (5, 7):
            current = replies[i]["result"]["structuredContent"]
            self.assertEqual(current["revision"], 4)
            self.assertIs(current["project"]["masterComp"], True)
            self.assertNotIn("file", current["project"]["tracks"][-1])
        self.assertEqual(request(old_media)[0], 404)
        active = bounce("preview", 4)
        report = active["report"]
        self.assertGreater(report["masterCompReductionDb"], 0)
        self.assertEqual(report["reductionDb"], 0)
        compressed = session.preview.read_bytes()
        self.assertNotEqual(compressed, plain)
        with patch("service.project.render", side_effect=AssertionError("unexpected re-render")) as dsp:
            copied = bounce("export", 4)
            dsp.assert_not_called()
        exported = Path(copied["exportPath"])
        self.assertEqual(copied["report"], report)
        self.assertEqual(copied["previewUrl"], active["previewUrl"])
        self.assertFalse(exported.samefile(session.preview))
        self.assertEqual(exported.read_bytes(), compressed)
        replies = self.mcp([*self.handshake(),
                            self.call("render_mix", {"kind": "export", "revision": 4}),
                            self.call("set_mix", mix(4, "master", masterComp=False), 4)],
                           "--allow-edits", "--allow-render")
        fresh = replies[2]["result"]["structuredContent"]
        self.assertEqual(fresh["report"], report)
        self.assertEqual((self.path / fresh["relativePath"]).read_bytes(), compressed)
        self.assertNotIn("masterComp", replies[3]["result"]["structuredContent"]["project"])
        restored = bounce("preview", 5)
        self.assertEqual(restored["report"], baseline["report"])
        self.assertEqual(session.preview.read_bytes(), plain)
        self.assertEqual(exported.read_bytes(), compressed)
        self.assertEqual(source.read_bytes(), original)

    def test_mcp_fade_permissions_and_preview_lifetime(self):
        track_id = self.import_stem()
        session = Session(self.store, secrets.token_hex(32), 12345)
        self.addCleanup(session.close)
        session.api("mix", mix(1, "master", bars=1, bpm=200))
        session.api("mix", mix(2, track_id, solo=True))

        def preview(revision):
            session.api("preview", {"revision": revision})
            session.worker.join(timeout=20)
            state = session.api()
            self.assertEqual(state["job"]["state"], "done", state["job"])
            with wave.open(str(session.preview), "rb") as wav:
                return wav.readframes(48)

        original = preview(3)
        self.assertTrue(any(original[:6]) and any(original[-6:]))
        media = session.media
        apply = self.call("set_mix", mix(3, track_id, fadeInFrames=12, fadeOutFrames=16), 3)
        for flags in ((), ("--allow-render",)):
            replies = self.mcp([*self.handshake(), apply], *flags)
            self.assertEqual(replies[-1]["error"]["code"], -32602)
        zero = self.call("set_mix", mix(3, track_id, fadeInFrames=0, fadeOutFrames=0), 5)
        replies = self.mcp([*self.handshake(),
                            self.call("set_mix", mix(3, track_id, fadeInFrames=True), 3),
                            self.call("set_mix", mix(3, "piano", fadeOutFrames=0), 4), zero],
                           "--allow-edits")
        tools = {t["name"]: t for t in replies[1]["result"]["tools"]}
        self.assertEqual(set(tools), {"inspect_project", "set_mix"})
        schema = tools["set_mix"]["inputSchema"]["properties"]["changes"]["properties"]
        for key in ("fadeInFrames", "fadeOutFrames"):
            self.assertEqual((schema[key]["type"], schema[key]["minimum"], schema[key]["maximum"]),
                             ("integer", 0, 48_000))
        self.assertTrue(replies[2]["result"]["isError"])
        self.assertTrue(replies[3]["result"]["isError"])
        self.assertEqual(replies[4]["result"]["structuredContent"]["revision"], 3)
        self.assertEqual(session.api()["revision"], 3)
        self.assertEqual(session.media, media)
        replies = self.mcp([*self.handshake(), apply, self.call("inspect_project", {}, 4)], "--allow-edits")
        for reply in replies[2:]:
            state = reply["result"]["structuredContent"]
            self.assertEqual(state["revision"], 4)
            stem = state["project"]["tracks"][-1]
            self.assertEqual((stem["fadeInFrames"], stem["fadeOutFrames"]), (12, 16))
            self.assertNotIn("file", stem)
        self.assertIsNone(session.open_media(media))
        self.assertIsNone(session.api()["report"])
        faded = preview(4)
        self.assertEqual(faded[:6], bytes(6))
        self.assertEqual(faded[-6:], bytes(6))
        self.assertTrue(any(faded[12*6:32*6]))
        self.assertNotEqual(session.media, media)


if __name__ == "__main__":
    unittest.main()
