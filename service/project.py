"""Shared one-project store: revisions and publication are serialized across UI and MCP."""
from __future__ import annotations

import fcntl
import heapq
import json
import os
import secrets
import stat
import tempfile
import time
from contextlib import contextmanager, nullcontext
from copy import deepcopy
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path

from engine import demo_project, inspect_wav, render, storage, validate_project
from engine.mixer import RenderCancelled
from engine.project import MAX_BARS, MAX_FADE_FRAMES, MAX_START_FRAME, MAX_TRIM_FRAME, RATE, require_tracks
from engine.resample import frame_count


class Conflict(ValueError):
    """A different client has changed the project or holds the render slot."""


class RenderSlotBusy(Conflict):
    """Another process held the project render slot at attempted acquisition."""


class ImportWavRejected(ValueError):
    """A selected WAV failed validation before publishing any project edits."""

    def __init__(self, filename, detail):
        super().__init__(f"{filename}: {detail}")
        self.filename = filename


# Used by the service validator AND the MCP tool schemas.
TRIM_FRAMES = {"trimInFrame": (0, MAX_TRIM_FRAME), "trimOutFrame": (0, MAX_TRIM_FRAME)}
WAV_FRAMES = {"startFrame": (0, MAX_START_FRAME), "fadeInFrames": (0, MAX_FADE_FRAMES),
              "fadeOutFrames": (0, MAX_FADE_FRAMES), **TRIM_FRAMES}
TRACK = {"gainDb": (-60, 12), "pan": (-1, 1), "mute": bool, "solo": bool,
         "lowDb": (-12, 12), "highDb": (-12, 12), "send": (0, 1), **WAV_FRAMES}
MASTER = {"masterDb": (-60, 12), "masterComp": bool, "bpm": (60, 200), "bars": (1, MAX_BARS)}
OPTIONAL_DEFAULTS = {"masterComp": False, **dict.fromkeys(WAV_FRAMES, 0)}
INTEGER_PARAMS = ("bpm", "bars", *WAV_FRAMES)
OUTPUT = {"preview": "Previews", "export": "Exports"}
LIMIT = 256 * 1024
COPY_BLOCK = 128 * 1024


def _check_cancel(cancel):
    if cancel is not None and cancel():
        raise RenderCancelled("Session closing")


def fields(obj, *keys):
    if not isinstance(obj, dict) or set(obj) != set(keys):
        raise ValueError("Expected exactly: " + (", ".join(keys) or "no arguments"))


def check_revision(value):
    if type(value) is not int or not 0 <= value < 2**53:
        raise ValueError("revision must be a non-negative integer")


def check_changes(track_id, changes, *, allow_track_name=False):
    rules = MASTER if track_id == "master" else TRACK
    if not isinstance(track_id, str) or not isinstance(changes, dict) or not changes:
        raise ValueError("Provide trackId and at least one mixer change")
    # Display names are editable only through the authenticated app session.
    # The MCP schema and default Store.edit permission remain unchanged.
    # Do not combine a metadata rename with other mixer fields.
    if allow_track_name and track_id != "master" and set(changes) == {"name"}:
        value = changes["name"]
        if not isinstance(value, str) or not 1 <= len(value) <= 96 or not value.strip() or not value.isprintable():
            raise ValueError("Tên kênh phải có 1–96 ký tự in được.")
        return
    for key, value in changes.items():
        if key not in rules:
            raise ValueError("Unknown mixer parameter")
        rule = rules[key]
        if rule is bool:
            valid = type(value) is bool
        else:
            valid = (type(value) in (int, float) and rule[0] <= value <= rule[1]
                     and (key not in INTEGER_PARAMS or type(value) is int))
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


def identity(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


@dataclass(frozen=True)
class _Publication:
    """In-memory receipt minted from our own staged WAV, never from an API path."""
    path: Path
    snap: Snapshot
    report: dict
    signature: tuple
    digest: bytes

    def matches(self, stream=None):
        try:
            _directory(self.path.parent)
            return (identity(self.path.lstat()) == self.signature and
                    (stream is None or identity(os.fstat(stream.fileno())) == self.signature))
        except (OSError, ValueError):
            return False

    def _copy_to(self, destination, *, cancel=None, header=None):
        """A missing or altered source is a cache miss. Destination errors must propagate."""
        _check_cancel(cancel)
        if not self.matches():
            return False
        try:
            source = _regular(self.path, "rb")
        except (OSError, ValueError):
            return False
        with source:
            if not self.matches(source):
                return False
            if header is not None and os.fstat(source.fileno()).st_nlink != 1:
                return False
            remaining = self.signature[2]
            # This path stages only a WAV, never the floating-point mix spool.
            # Insufficient space is a destination error, not a failed receipt.
            storage.check_copy_space(destination.parent, remaining)
            _check_cancel(cancel)
            digest = sha256()
            with destination.open("xb") as staged:
                if header is not None:
                    os.fchmod(staged.fileno(), 0o600)
                while remaining:
                    _check_cancel(cancel)
                    try:
                        chunk = source.read(min(remaining, COPY_BLOCK))
                    except OSError:
                        return False
                    if not chunk or (header is not None and remaining == self.signature[2]
                                     and not chunk.startswith(header)):
                        return False
                    staged.write(chunk)
                    digest.update(chunk)
                    remaining -= len(chunk)
                # An export -> preview copy is also read back and verified by
                # descriptor before linking. Bind it to this newly created file.
                if header is not None:
                    staged.flush()
                    signature = identity(os.fstat(staged.fileno()))
            _check_cancel(cancel)
            if not self.matches(source) or digest.digest() != self.digest:
                return False
            return signature if header is not None else True


@dataclass(frozen=True)
class _Preview(_Publication):
    def copy_to(self, destination, *, cancel=None):
        return self._copy_to(destination, cancel=cancel)


@dataclass(frozen=True)
class _Export(_Publication):
    export_id: str

    def copy_to(self, destination, *, cancel=None):
        """Return a staged signature or False. Never resolve a client path."""
        # Reuse the same canonical header as range export in HTTP sessions only.
        from .range_export import _header
        _check_cancel(cancel)
        p, r = self.snap.project, self.report
        frames = round(RATE * 240 * p["bars"] / p["bpm"])
        header = _header(frames)
        if (not isinstance(r, dict) or type(r.get("frames")) is not int or r["frames"] != frames
                or r.get("duration") != frames / RATE or r.get("sampleRate") != RATE
                or r.get("channels") != 2 or r.get("bits") != 24
                or self.signature[2] != len(header) + frames * 6
                or not isinstance(r.get("tracks"), list) or len(r["tracks"]) != len(p["tracks"])
                or any(not isinstance(row, dict) or row.get("id") != track["id"]
                       for row, track in zip(r["tracks"], p["tracks"]))):
            return False
        return self._copy_to(destination, cancel=cancel, header=header)


class Store:
    def __init__(self, root, *, initialize=False, new_empty=False):
        if new_empty and not initialize:
            raise ValueError("Creating a project requires explicit initialization")
        self.root = Path(root).expanduser().absolute()
        if initialize:
            self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        _directory(self.root)
        self.root = self.root.resolve(strict=True)
        self.path = self.root / "project.json"
        self.inputs = self.root / "Inputs"
        if not initialize:
            self.read()  # No implicit project creation in MCP.
            return
        exists_error = "Dự án đã tồn tại. Mở lại mà không dùng --new-empty hoặc chọn thư mục khác."
        # Refuse even dangling links or malformed projects before adding a lock or Inputs/.
        if os.path.lexists(self.path):
            if new_empty:
                raise Conflict(exists_error)
            self._read_document()
        with self.locked(create=True):
            exists = os.path.lexists(self.path)
            if new_empty and exists:
                raise Conflict(exists_error)
            _directory(self.inputs, create=True)
            if not exists:
                initial = validate_project({"name": "Untitled", "tracks": []}) if new_empty else demo_project()
                self._write(0, initial)  # Hard link: even a concurrent create cannot be replaced.
            self._read()

    @contextmanager
    def locked(self, *, create=False, rendering=False, cancel=None):
        _directory(self.root)
        name = ".render.lock" if rendering else ".stillmix.lock"
        flags = os.O_NOFOLLOW | os.O_RDONLY | os.O_NONBLOCK
        fd = os.open(self.root / name, flags | (os.O_CREAT if create else 0), 0o600)
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                raise ValueError("Invalid project lock")
            # Only a cancellable HTTP session polls a busy edit lock. The render slot
            # stays nonblocking, and standalone clients retain their blocking lock.
            nonblocking = rendering or cancel is not None
            while True:
                _check_cancel(cancel)
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | (fcntl.LOCK_NB if nonblocking else 0))
                    break
                except BlockingIOError as exc:
                    if rendering:
                        raise RenderSlotBusy("A render is already running") from exc
                    if cancel is None:
                        raise Conflict("A render is already running") from exc
                    time.sleep(.01)
            _check_cancel(cancel)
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
                result.append((name, *identity(s)))
            except FileNotFoundError:
                result.append((name, None))  # Permit removing a missing source from the mix.
        return tuple(result)

    def _read_document(self):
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
        return obj["revision"], validate_project(obj["project"])

    def _read(self):
        revision, project = self._read_document()
        return Snapshot(revision, project, self._assets(project))

    def read(self, revision=None, *, cancel=None):
        with self.locked(cancel=cancel):
            snap = self._read()
            if revision is not None:
                self._expect(snap, revision)
            return snap

    @staticmethod
    def _expect(snap, revision):
        check_revision(revision)
        if revision != snap.revision:
            raise Conflict("Project changed. Refresh before editing or rendering.")

    def _write(self, revision, project, *, expected_assets=None):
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
            # A WAV can be replaced outside the app even while we hold the project lock.
            if expected_assets is not None and self._assets(project) != expected_assets:
                raise Conflict("Tệp nguồn đã thay đổi. Hãy kiểm tra lại trước khi lưu.")
            if revision == 0:
                os.link(temp, self.path)
            else:
                os.replace(temp, self.path)
        finally:
            Path(temp).unlink(missing_ok=True)

    def _stage_import(self, snap, names):
        """Validate every requested stem before adding any, preserving selection order."""
        if not isinstance(names, list) or not 1 <= len(names) <= 16:
            raise ValueError("Chọn từ 1 đến 16 tệp WAV.")
        if len(snap.project["tracks"]) + len(names) > 16:
            raise ValueError("Dự án chỉ chứa được tối đa 16 track.")
        if not all(valid_name(name) for name in names):
            raise ValueError("Chỉ chọn tên tệp WAV trực tiếp trong Inputs.")
        if len(set(names)) != len(names) or set(names).intersection(a[0] for a in snap.assets):
            raise ValueError("Có tệp trùng nhau hoặc đã có trong dự án.")
        available = set(self.available())
        if not available.issuperset(names):
            raise ValueError("Một tệp đã biến mất hoặc không có trong danh sách Inputs.")
        staged = []
        expected = list(snap.assets)
        for name in names:
            relative = "Inputs/" + name
            try:
                info = (self.inputs / name).lstat()
                if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                    raise ValueError("Chỉ nhận tệp WAV thông thường, không nhận liên kết.")
                inspect_wav(relative, asset_root=self.root)
            except OSError as exc:
                raise ValueError(f"Không đọc được tệp {name}.") from exc
            except ValueError as exc:
                raise ImportWavRejected(name, str(exc)) from exc
            expected.append((name, *identity(info)))
            staged.append({
                "id": "stem-" + secrets.token_hex(6), "name": name[:-4].strip()[:36],
                "instrument": "wav", "file": relative, "gainDb": -6,
                "pan": 0, "mute": False, "solo": False,
                "lowDb": 0, "highDb": 0, "send": 0})
        return staged, tuple(expected)

    def _check_trim(self, track):
        """Validate an actual trim edit, not an old range after external source changes."""
        try:
            info = inspect_wav(track["file"], asset_root=self.root)
        except (OSError, ValueError) as exc:
            raise ValueError("Không đọc được nguồn WAV để kiểm tra điểm cắt.") from exc
        length = frame_count(info["frames"], info["sampleRate"])
        start = track.get("trimInFrame", 0)
        end = track.get("trimOutFrame", 0) or length
        if not start < end <= length:
            raise ValueError(f"Điểm cắt phải thỏa 0 ≤ đầu < cuối ≤ {length} khung ở 48 kHz.")

    def edit(self, op, body, *, cancel=None, allow_track_name=False):
        # Interrupt only acquisition. An already-running edit finishes atomically.
        with self.locked(cancel=cancel):
            snap = self._read()
            project = snap.project
            expected = None
            if op == "mix":
                fields(body, "revision", "trackId", "changes")
                self._expect(snap, body["revision"])
                track_id, changes = body["trackId"], body["changes"]
                check_changes(track_id, changes, allow_track_name=allow_track_name)
                target = project if track_id == "master" else next(
                    (t for t in project["tracks"] if t["id"] == track_id), None)
                if target is None:
                    raise ValueError("Unknown track")
                if WAV_FRAMES.keys() & changes.keys() and target.get("instrument") != "wav":
                    raise ValueError("Placement, trims and fades apply only to imported WAV stems")
                # Disabled compressor and zero frame controls are omitted on disk.
                # Reapplying those defaults must not revoke a legacy preview.
                changed = {k: v for k, v in changes.items()
                           if target.get(k, OPTIONAL_DEFAULTS.get(k)) != v}
                if not changed:
                    return snap
                target.update(changed)
                if TRIM_FRAMES.keys() & changed.keys():
                    self._check_trim(target)
                    expected = snap.assets
            elif op in ("import", "import-batch"):
                fields(body, "revision", "name" if op == "import" else "names")
                self._expect(snap, body["revision"])
                names = [body["name"]] if op == "import" else body["names"]
                staged, expected = self._stage_import(snap, names)
                project["tracks"].extend(staged)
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
            assets = expected if expected is not None else self._assets(normalized)
            out = Snapshot(snap.revision + 1, normalized, assets)
            self._write(out.revision, out.project, expected_assets=expected)
            return out

    def bounce(self, kind, snap):
        """Standalone callers, including MCP, always render from the supplied snapshot."""
        final, report, _ = self._publish(kind, snap)
        return final, report

    def _publish(self, kind, snap, *, session=False, preview=None, master=None, on_miss=None,
                 cancel=None, commit_gate=None):
        """Render or copy outside the edit lock; recheck inputs before no-replace publish."""
        _check_cancel(cancel)
        if kind not in OUTPUT:
            raise ValueError("Choose preview or export")
        require_tracks(snap.project)
        with self.locked(create=True, rendering=True, cancel=cancel):
            if self.read(cancel=cancel) != snap:
                raise Conflict("Project changed before render")
            folder = _directory(self.root / OUTPUT[kind], create=True)
            final = folder / f"Stillmix-{kind}-r{snap.revision}-{secrets.token_hex(6)}.wav"
            with tempfile.TemporaryDirectory(prefix=".mix-", dir=folder) as stage:
                temp = Path(stage) / "render.wav"
                receipt = report = digest_bytes = None
                reuse = copied_master = None
                if (session and kind == "export" and preview is not None and preview.snap == snap
                        and preview.path.parent == self.root / OUTPUT["preview"]):
                    reuse = preview
                elif (session and kind == "preview" and preview is None and isinstance(master, _Export)
                        and master.snap == snap and master.path.parent == self.root / OUTPUT["export"]):
                    reuse = master
                if reuse is not None:
                    candidate = Path(stage) / "copy.wav"
                    staged = reuse.copy_to(candidate, cancel=cancel)
                    if staged:
                        temp, report = candidate, deepcopy(reuse.report)
                        if kind == "export":
                            digest_bytes = reuse.digest  # Verified during the copy.
                        else:
                            copied_master = reuse  # Read back the staged preview before adoption.
                    else:
                        # Drop access even if stat still matches or the subsequent render fails.
                        # No project/edit lock is held while notifying the owning session.
                        if on_miss is not None:
                            on_miss(reuse)
                        # A short read or digest mismatch may have staged a whole
                        # WAV. Free only this private copy before re-budgeting DSP.
                        candidate.unlink(missing_ok=True)
                        if self.read(cancel=cancel) != snap:
                            raise Conflict("Project or stem changed. Render again.")
                if report is None:
                    _check_cancel(cancel)
                    report = render(snap.project, temp, asset_root=self.root, cancel=cancel)
                _check_cancel(cancel)
                json.dumps(report, allow_nan=False)
                with _regular(temp, "r+b") as f:
                    if copied_master:
                        info = os.fstat(f.fileno())
                        if (identity(info) != staged or info.st_nlink != 1
                                or info.st_size != copied_master.signature[2]):
                            raise Conflict("Không xác minh được bản nghe thử.")
                    else:
                        os.fchmod(f.fileno(), 0o600)
                    os.fsync(f.fileno())
                    _check_cancel(cancel)
                    if session and digest_bytes is None:
                        digest = sha256()
                        for chunk in iter(lambda: f.read(COPY_BLOCK), b""):
                            _check_cancel(cancel)
                            digest.update(chunk)
                        digest_bytes = digest.digest()
                        if copied_master and digest_bytes != copied_master.digest:
                            raise Conflict("Không xác minh được bản nghe thử.")
                    with self.locked(cancel=cancel):
                        if self._read() != snap:
                            raise Conflict("Project or stem changed. Render again.")
                        _directory(folder)
                        # The close event and the no-replace commit are ordered by
                        # a dedicated gate; never acquire the UI lock under flock.
                        with commit_gate if commit_gate is not None else nullcontext():
                            _check_cancel(cancel)
                            if copied_master:
                                info = os.fstat(f.fileno())
                                if (not copied_master.matches() or info.st_nlink != 1
                                        or identity(info) != staged or identity(temp.lstat()) != staged):
                                    raise Conflict("Bản xuất hoặc bản nghe thử đã thay đổi.")
                                _check_cancel(cancel)
                            os.link(temp, final, follow_symlinks=False)
                        if session:
                            # Unlinking changes ctime. Record identity from the original open
                            # descriptor after detaching staging, never by trusting the new path.
                            temp.unlink()
                            proof = (final, deepcopy(snap), deepcopy(report),
                                     identity(os.fstat(f.fileno())), digest_bytes)
                            receipt = (_Preview(*proof) if kind == "preview"
                                       else _Export(*proof, secrets.token_hex(16)))
            return final, report, receipt
