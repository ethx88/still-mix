"""Shared one-project store: revisions and publication are serialized across UI and MCP."""
from __future__ import annotations

import fcntl
import heapq
import json
import os
import secrets
import stat
import tempfile
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

from engine import demo_project, inspect_wav, render, validate_project


class Conflict(ValueError):
    """A different client has changed the project or holds the render slot."""


# Used by the service validator AND the MCP tool schemas.
TRACK = {"gainDb": (-60, 12), "pan": (-1, 1), "mute": bool, "solo": bool,
         "lowDb": (-12, 12), "highDb": (-12, 12), "send": (0, 1)}
MASTER = {"masterDb": (-60, 12), "bpm": (60, 200), "bars": (1, 16)}
OUTPUT = {"preview": "Previews", "export": "Exports"}
LIMIT = 256 * 1024


def fields(obj, *keys):
    if not isinstance(obj, dict) or set(obj) != set(keys):
        raise ValueError("Expected exactly: " + (", ".join(keys) or "no arguments"))


def check_revision(value):
    if type(value) is not int or not 0 <= value < 2**53:
        raise ValueError("revision must be a non-negative integer")


def check_changes(track_id, changes):
    rules = MASTER if track_id == "master" else TRACK
    if not isinstance(track_id, str) or not isinstance(changes, dict) or not changes:
        raise ValueError("Provide trackId and at least one mixer change")
    for key, value in changes.items():
        if key not in rules:
            raise ValueError("Unknown mixer parameter")
        rule = rules[key]
        if rule is bool:
            valid = type(value) is bool
        else:
            valid = (type(value) in (int, float) and rule[0] <= value <= rule[1]
                     and (key not in ("bpm", "bars") or type(value) is int))
        if not valid:
            raise ValueError("Invalid value for " + key)


def valid_name(name):
    return (isinstance(name, str) and 4 < len(name) <= 180 and name.isprintable()
            and not name.startswith(".") and name.lower().endswith(".wav")
            and bool(name[:-4].strip()) and ":" not in name
            and "/" not in name and "\\" not in name)


def _directory(path, create=False):
    if create:
        path.mkdir(mode=0o700, exist_ok=True)
    if not stat.S_ISDIR(path.lstat().st_mode):
        raise ValueError("Project folders must be real directories")
    return path


def _regular(path, mode):
    # O_NONBLOCK avoids blocking on a FIFO if a project contains a non-file.
    access = os.O_RDWR if "+" in mode else os.O_RDONLY
    fd = os.open(path, access | os.O_NOFOLLOW | os.O_NONBLOCK)
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise ValueError("Expected a regular project file")
    return os.fdopen(fd, mode)


@dataclass(frozen=True)
class Snapshot:
    revision: int
    project: dict
    assets: tuple

    def wire(self):
        return {"revision": self.revision, "project": self.project}


class Store:
    def __init__(self, root, *, initialize=False):
        self.root = Path(root).expanduser().absolute()
        if initialize:
            self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        _directory(self.root)
        self.root = self.root.resolve(strict=True)
        self.path = self.root / "project.json"
        self.inputs = self.root / "Inputs"
        if initialize:
            with self.locked(create=True):
                _directory(self.inputs, create=True)
                if not os.path.lexists(self.path):
                    self._write(0, validate_project(demo_project()))
                self._read()  # Never repair or replace an unreadable existing project.
        else:
            self.read()  # No implicit project creation in MCP.

    @contextmanager
    def locked(self, *, create=False, rendering=False):
        _directory(self.root)
        name = ".render.lock" if rendering else ".stillmix.lock"
        flags = os.O_NOFOLLOW | os.O_RDONLY | os.O_NONBLOCK
        fd = os.open(self.root / name, flags | (os.O_CREAT if create else 0), 0o600)
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                raise ValueError("Invalid project lock")
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | (fcntl.LOCK_NB if rendering else 0))
            except BlockingIOError as exc:
                raise Conflict("A render is already running") from exc
            yield
        finally:
            os.close(fd)

    def available(self):
        # Don't probe, decode or expose unrelated files, links or subfolders.
        with os.scandir(_directory(self.inputs)) as entries:
            return heapq.nsmallest(256, (e.name for e in entries
                                         if valid_name(e.name) and e.is_file(follow_symlinks=False)))

    def _assets(self, project):
        _directory(self.inputs)
        result = []
        for t in project["tracks"]:
            if t["id"] == "master":
                raise ValueError("Track ID 'master' is reserved")
            if t["instrument"] != "wav":
                continue
            name = t["file"].partition("/")[2]
            if not valid_name(name) or t["file"] != "Inputs/" + name:
                raise ValueError("Stem must be a WAV in Inputs")
            try:
                s = (self.inputs / name).lstat()
                if not stat.S_ISREG(s.st_mode):
                    raise ValueError("Stem must be a regular file, not a link")
                result.append((name, s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns))
            except FileNotFoundError:
                result.append((name, None))  # Permit removing a missing source from the mix.
        return tuple(result)

    def _read(self):
        with _regular(self.path, "rb") as f:
            raw = f.read(LIMIT + 1)
        if len(raw) > LIMIT:
            raise ValueError("Project exceeds size limit")
        try:
            obj = json.loads(raw.decode("utf-8"))
        except (RecursionError, UnicodeError, ValueError) as exc:
            raise ValueError("Invalid project JSON") from exc
        fields(obj, "project", "revision")
        check_revision(obj["revision"])
        project = validate_project(obj["project"])
        return Snapshot(obj["revision"], project, self._assets(project))

    def read(self, revision=None):
        with self.locked():
            snap = self._read()
            if revision is not None:
                self._expect(snap, revision)
            return snap

    @staticmethod
    def _expect(snap, revision):
        check_revision(revision)
        if revision != snap.revision:
            raise Conflict("Project changed. Refresh before editing or rendering.")

    def _write(self, revision, project):
        check_revision(revision)
        data = json.dumps({"project": project, "revision": revision}, allow_nan=False,
                          ensure_ascii=False, indent=2).encode("utf-8")
        if len(data) > LIMIT:
            raise ValueError("Project exceeds size limit")
        fd, temp = tempfile.mkstemp(dir=self.root, prefix=".project-")
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
            if revision == 0:
                os.link(temp, self.path)
            else:
                os.replace(temp, self.path)
        finally:
            Path(temp).unlink(missing_ok=True)

    def edit(self, op, body):
        with self.locked():
            snap = self._read()
            project = snap.project
            if op == "mix":
                fields(body, "revision", "trackId", "changes")
                self._expect(snap, body["revision"])
                track_id, changes = body["trackId"], body["changes"]
                check_changes(track_id, changes)
                target = project if track_id == "master" else next(
                    (t for t in project["tracks"] if t["id"] == track_id), None)
                if target is None:
                    raise ValueError("Unknown track")
                if all(target[k] == v for k, v in changes.items()):
                    return snap
                target.update(changes)
            elif op == "import":
                fields(body, "revision", "name")
                self._expect(snap, body["revision"])
                name = body["name"]
                if not valid_name(name) or name not in self.available():
                    raise ValueError("Choose an available WAV in Inputs")
                relative = "Inputs/" + name
                if any(t.get("file") == relative for t in project["tracks"]):
                    raise ValueError("Stem already imported")
                inspect_wav(relative, asset_root=self.root)
                project["tracks"].append({
                    "id": "stem-" + secrets.token_hex(6), "name": name[:-4].strip()[:36],
                    "instrument": "wav", "file": relative, "gainDb": -6,
                    "pan": 0, "mute": False, "solo": False,
                    "lowDb": 0, "highDb": 0, "send": 0})
            elif op == "remove":
                fields(body, "revision", "trackId")
                self._expect(snap, body["revision"])
                tracks = project["tracks"]
                stem = next((t for t in tracks if t["id"] == body["trackId"]
                             and t["instrument"] == "wav"), None)
                if stem is None:
                    raise ValueError("Choose an imported stem")
                tracks.remove(stem)  # No filesystem deletion.
            else:
                raise ValueError("Unknown operation")
            normalized = validate_project(project)
            out = Snapshot(snap.revision + 1, normalized, self._assets(normalized))
            self._write(out.revision, out.project)
            return out

    def bounce(self, kind, snap):
        """Render outside the edit lock. Recheck inputs before atomic no-replace publish."""
        if kind not in OUTPUT:
            raise ValueError("Choose preview or export")
        with self.locked(create=True, rendering=True):
            if self.read() != snap:
                raise Conflict("Project changed before render")
            folder = _directory(self.root / OUTPUT[kind], create=True)
            final = folder / f"Stillmix-{kind}-r{snap.revision}-{secrets.token_hex(6)}.wav"
            with tempfile.TemporaryDirectory(prefix=".mix-", dir=folder) as stage:
                temp = Path(stage) / "render.wav"
                report = render(snap.project, temp, asset_root=self.root)
                json.dumps(report, allow_nan=False)
                with _regular(temp, "r+b") as f:
                    os.fchmod(f.fileno(), 0o600)
                    os.fsync(f.fileno())
                with self.locked():
                    if self._read() != snap:
                        raise Conflict("Project or stem changed. Render again.")
                    _directory(folder)
                    os.link(temp, final, follow_symlinks=False)
            return final, report
