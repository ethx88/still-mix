"""Publish a sample-exact excerpt of this session's own stereo preview.

Not a renderer. A stale source is an error, never an invitation to bounce a
different mix. No path, output filename or media capability comes from the UI.
"""
from __future__ import annotations

from contextlib import contextmanager, suppress
from dataclasses import dataclass
from hashlib import sha256
import os
from pathlib import Path
import secrets
import tempfile

from engine import storage
from engine.project import MAX_FRAMES, RATE
from scripts.check_true_peak import HEADER
from .project import COPY_BLOCK, Conflict, _Preview, _check_cancel, _directory, _regular, identity

_CHANGED = "Bản nghe thử không còn hợp lệ. Hãy dựng lại trước khi xuất đoạn."
_STALE = "Bản phối đã thay đổi. Hãy dựng lại trước khi xuất đoạn."
_OUTPUT = "Không xác minh được tệp WAV của đoạn đã chọn."
CHECK_EXPORTS = "Không xác minh được kết quả sau khi lưu đoạn. Hãy kiểm tra Exports/ trước khi xuất lại."
_STRIDE = 6  # two signed 24-bit samples, tightly packed


class InvalidPreview(Conflict):
    """Revoke only the failed preview, never the full mix export."""


@dataclass(frozen=True)
class RangeExport:
    path: Path
    start: int
    end: int
    preview_id: str
    signature: tuple

    def matches(self):
        try:
            _directory(self.path.parent)
            return identity(self.path.lstat()) == self.signature
        except (ValueError, OSError):
            return False

    def wire(self):
        return {"path": str(self.path), "startFrame": self.start, "endFrame": self.end,
                "previewId": self.preview_id}


def validate_span(start, end, total=MAX_FRAMES):
    if (type(start) is not int or type(end) is not int or type(total) is not int
            or not 0 <= start < end <= total <= MAX_FRAMES):
        raise ValueError("Khoảng xuất phải nằm trong bản nghe thử và có ít nhất một khung.")


def _header(frames):
    length = frames * _STRIDE
    return HEADER.pack(b"RIFF", HEADER.size + length - 8, b"WAVE", b"fmt ", 16, 1, 2, RATE,
                       RATE * _STRIDE, _STRIDE, 24, b"data", length)


def _match(receipt, source=None):
    if not receipt.matches(source):
        raise InvalidPreview(_CHANGED)


def _read(source, count):
    try:
        block = source.read(count)
    except OSError:
        raise InvalidPreview(_CHANGED) from None
    if not block:
        raise InvalidPreview(_CHANGED)
    return block


def _copy(source, receipt, out, start, end, cancel):
    # Header was already verified. Hash the ENTIRE preview once, including bytes
    # outside the requested span. A 128 KiB read can split a six-byte frame.
    frames = receipt.report["frames"]
    digest = sha256(_header(frames))
    header = _header(end - start)
    selected = sha256(header)
    out.write(header)
    first, stop = start * _STRIDE, end * _STRIDE
    pos, length = 0, frames * _STRIDE
    while pos < length:
        _check_cancel(cancel)
        block = _read(source, min(length - pos, COPY_BLOCK))
        digest.update(block)
        lo, hi = max(first, pos), min(stop, pos + len(block))
        if lo < hi:
            piece = memoryview(block)[lo - pos:hi - pos]
            out.write(piece)
            selected.update(piece)
        pos += len(block)
    _check_cancel(cancel)
    _match(receipt, source)
    if digest.digest() != receipt.digest:
        raise InvalidPreview(_CHANGED)
    return selected.digest()


def _verify_stage(out, size, expected, cancel):
    if out.tell() != size:
        raise Conflict(_OUTPUT)
    out.flush()
    os.fsync(out.fileno())
    _check_cancel(cancel)
    staged = identity(os.fstat(out.fileno()))
    if staged[2] != size:
        raise Conflict(_OUTPUT)
    out.seek(0)
    written = sha256()
    remaining = size
    while remaining:
        _check_cancel(cancel)
        block = out.read(min(COPY_BLOCK, remaining))
        if not block:
            raise Conflict(_OUTPUT)
        written.update(block)
        remaining -= len(block)
    if written.digest() != expected:
        raise Conflict(_OUTPUT)
    return staged


@contextmanager
def _stage(folder, size, cancel):
    # Never recurse through an unexpected replacement or delete foreign files.
    parent = Path(tempfile.mkdtemp(prefix=".mix-", dir=folder))
    parent_id = identity(parent.lstat())[:2]
    temp = parent / "range.wav"
    primary = None
    try:
        storage.check_copy_space(parent, size)
        _check_cancel(cancel)
        with temp.open("x+b") as out:
            try:
                os.fchmod(out.fileno(), 0o600)
                yield temp, out
            except BaseException as exc:
                primary = exc
                raise
            finally:
                with suppress(FileNotFoundError):
                    if (identity(parent.lstat())[:2] == parent_id
                            and identity(temp.lstat()) == identity(os.fstat(out.fileno()))):
                        temp.unlink()
    except OSError as exc:
        # The same owned cleanup is always attempted. If unlink or close
        # also fails, preserve an earlier primary proof/copy failure
        # (including InvalidPreview and CHECK_EXPORTS). A cleanup-only
        # error still propagates, and a successful link is marked outside.
        if primary is not None and primary is not exc:
            raise primary from None
        raise
    finally:
        with suppress(OSError):
            if identity(parent.lstat())[:2] == parent_id:
                parent.rmdir()  # Only if empty.


@contextmanager
def _publication_errors():
    # A successful link is the commit. An OSError during later validation
    # or context cleanup (including a second attempt to unlink the stage)
    # must not turn that publication into a known pre-commit failure.
    linked = False

    def commit(temp, final):
        nonlocal linked
        os.link(temp, final, follow_symlinks=False)
        linked = True

    try:
        yield commit
    except OSError:
        if linked:
            raise Conflict(CHECK_EXPORTS) from None
        raise


def publish(store, receipt, preview_id, start, end, *, cancel, commit_gate):
    """Worker only: cancel also detects a changed session generation.

    Use the same lock order, private staging and no-replace publication as
    Store._publish. Do not take the session lock while holding either flock.
    """
    _check_cancel(cancel)
    if not isinstance(receipt, _Preview) or receipt.path.parent != store.root / "Previews":
        raise InvalidPreview(_CHANGED)
    report = receipt.report
    frames = report.get("frames")
    if (type(frames) is not int or not 1 <= frames <= MAX_FRAMES
            or report.get("sampleRate") != RATE or report.get("channels") != 2
            or report.get("bits") != 24 or receipt.signature[2] != HEADER.size + frames * _STRIDE):
        raise InvalidPreview(_CHANGED)
    validate_span(start, end, frames)
    size = HEADER.size + (end - start) * _STRIDE
    snap = receipt.snap
    with _publication_errors() as commit, store.locked(create=True, rendering=True, cancel=cancel):
        if store.read(cancel=cancel) != snap:
            raise Conflict(_STALE)
        _match(receipt)
        try:
            opened = _regular(receipt.path, "rb")
        except (OSError, ValueError):
            raise InvalidPreview(_CHANGED) from None
        with opened as source:
            _match(receipt, source)
            if _read(source, HEADER.size) != _header(frames):
                raise InvalidPreview(_CHANGED)
            folder = _directory(store.root / "Exports", create=True)
            folder_id = identity(folder.lstat())[:2]
            final = folder / f"Stillmix-range-r{snap.revision}-{start}-{end}-{secrets.token_hex(6)}.wav"
            with _stage(folder, size, cancel) as (temp, out):
                digest = _copy(source, receipt, out, start, end, cancel)
                staged = _verify_stage(out, size, digest, cancel)
                with store.locked(cancel=cancel):
                    if store._read() != snap:
                        raise Conflict(_STALE)
                    with commit_gate:
                        _check_cancel(cancel)
                        _match(receipt, source)
                        if (identity(_directory(folder).lstat())[:2] != folder_id
                                or identity(temp.lstat()) != staged
                                or identity(os.fstat(out.fileno())) != staged):
                            raise Conflict(_OUTPUT)
                        _check_cancel(cancel)
                        commit(temp, final)
                    # The link is the commit. Link count changes ctime. Take the
                    # new identity from the same open descriptor. Never "roll
                    # back" final by pathname: it may already be a replacement.
                    try:
                        linked = os.fstat(out.fileno())
                        if linked.st_nlink != 2 or identity(temp.lstat()) != identity(linked):
                            raise Conflict(CHECK_EXPORTS)
                        temp.unlink()
                        info = os.fstat(out.fileno())
                        result = RangeExport(final, start, end, preview_id, identity(info))
                        if info.st_nlink != 1 or result.signature[:4] != staged[:4] or not result.matches():
                            raise Conflict(CHECK_EXPORTS)
                        return result
                    except OSError:
                        raise Conflict(CHECK_EXPORTS) from None
