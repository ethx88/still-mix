"""Read-only, optional local meter for an authenticated session's own export."""
from __future__ import annotations

from hashlib import sha256
import math
import os
import re
import selectors
import stat
import subprocess
from time import monotonic

from engine.project import MAX_FRAMES, RATE
from scripts.check_true_peak import HEADER, MAX_LOG, TIMEOUT, trusted_ffmpeg
from .project import COPY_BLOCK, Conflict, _check_cancel

# Only the true-peak branch gets silence before/after the file. The loudness
# branch must see the original timing and exactly the original number of frames.
_GRAPH = ("[0:a]asplit=2[orig][pad];"
          "[orig]ebur128@dry=peak=none:framelog=verbose[lo];"
          "[pad]adelay=256S:all=1,apad=pad_len=256,"
          "ebur128@tp=peak=true:framelog=verbose[pe]")
_SUMMARY = re.compile(r"^\[ebur128@(dry|tp) @ [^\]\r\n]+\][ \t]+Summary:[ \t]*$", re.M)
_NUMBER = r"([+-]?\d+(?:\.\d+)?|-inf)"
_CHANGED = "Bản xuất đã thay đổi. Hãy xuất lại trước khi đo."
_TIMEOUT = "Quá thời gian đo bản xuất. Hãy thử lại."
_INVALID = "Không xác minh được kết quả đo từ FFmpeg."


class MeterError(ValueError):
    """Only path-free, fixed messages reach the client; never include FFmpeg output."""


def _summary(log, frames, sample):
    parts = _SUMMARY.split(log.replace("\r\n", "\n"))
    if (len(parts) != 5 or log.count("Summary:") != 2 or {parts[1], parts[3]} != {"dry", "tp"}):
        raise MeterError(_INVALID)
    # Summary order is not fixed. Never use the padded branch's integrated value.
    blocks = {parts[i]: parts[i+1].split("\n[", 1)[0] for i in (1, 3)}

    def value(branch, pattern):
        found = re.findall(pattern, blocks[branch], re.M)
        if len(found) > 1:
            raise MeterError(_INVALID)
        if not found:
            return None
        number = float(found[0])
        if not math.isfinite(number) and found[0] != "-inf":
            raise MeterError(_INVALID)
        return number if number else 0.0

    loudness = value("dry", r"^[ \t]*Integrated loudness:\s*I:\s*" + _NUMBER + r"[ \t]+LUFS[ \t]*$")
    peak = value("tp", r"^[ \t]*True peak:\s*Peak:\s*" + _NUMBER + r"[ \t]+dB(?:FS|TP)[ \t]*$")
    if loudness is None and peak is None:
        raise MeterError(_INVALID)
    if sample is None:
        # Digital silence has no finite peak or measurable integrated loudness.
        if peak not in (None, -math.inf) or loudness not in (None, -math.inf, -70.):
            raise MeterError(_INVALID)
        loudness = peak = None
    else:
        # FFmpeg initializes I to its silence gate, even on a sub-400 ms file.
        if frames < RATE * 2 // 5 or loudness is None or not -70 < loudness <= 10:
            loudness = None
        # The summary is rounded to 0.1 dB. Do not round up to sample peak
        # or show a too-low "true" value, even if it missed by only 0.01 dB.
        if peak is None or not sample <= peak <= 20:
            peak = None
    return {"integratedLufs": loudness, "truePeakDbtp": peak}


def _run(binary, source, frames, cancel, deadline):
    expected_end = source.tell() + 6 * frames
    cmd = [str(binary), "-hide_banner", "-nostdin", "-nostats", "-loglevel", "info", "-xerror",
           "-protocol_whitelist", "pipe", "-f", "s24le", "-ar", str(RATE), "-ac", "2",
           "-t", f"{frames/RATE:.9f}", "-i", "pipe:0",
           "-filter_complex", _GRAPH, "-map", "[lo]", "-map", "[pe]", "-f", "null", "-"]

    def step():
        _check_cancel(cancel)
        remaining = deadline - monotonic()
        if remaining <= 0:
            raise MeterError(_TIMEOUT)
        return min(.05, remaining)

    step()
    with subprocess.Popen(cmd, stdin=source, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                          env={"LC_ALL": "C"}, cwd="/", close_fds=True) as proc:
        try:
            log = bytearray()
            with selectors.DefaultSelector() as events:
                events.register(proc.stderr, selectors.EVENT_READ)
                while True:
                    if not events.select(step()):
                        continue
                    chunk = os.read(proc.stderr.fileno(), 8192)
                    if not chunk:
                        break
                    if len(log) + len(chunk) > MAX_LOG:
                        raise MeterError(_INVALID)
                    log.extend(chunk)
            # A child can close stderr before exiting. Keep cancellation responsive.
            while proc.poll() is None:
                try:
                    proc.wait(timeout=step())
                except subprocess.TimeoutExpired:
                    pass
            step()
            if proc.returncode or source.tell() != expected_end:
                raise MeterError("FFmpeg không đo được bản xuất trên máy này.")
            return log.decode("utf-8", errors="replace")
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()


def measure(receipt, cancel):
    """Never open a caller-supplied path or pass any pathname to the meter."""
    _check_cancel(cancel)
    binary = trusted_ffmpeg()
    if not binary:
        raise MeterError("Không tìm thấy FFmpeg ở vị trí cục bộ được hỗ trợ.")
    deadline = monotonic() + TIMEOUT
    frames = receipt.report["frames"]
    if type(frames) is not int or not 1 <= frames <= MAX_FRAMES:
        raise Conflict(_CHANGED)
    size = HEADER.size + 6 * frames
    if receipt.signature[2] != size or not receipt.matches():
        raise Conflict(_CHANGED)
    fd = os.open(receipt.path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    # Unbuffered: the inherited descriptor must start at byte 44, not at a
    # Python buffer's read-ahead offset. No media parser is involved in FFmpeg.
    with os.fdopen(fd, "rb", buffering=0) as source:
        if not stat.S_ISREG(os.fstat(fd).st_mode) or not receipt.matches(source):
            raise Conflict(_CHANGED)
        expected = HEADER.pack(b"RIFF", size-8, b"WAVE", b"fmt ", 16, 1, 2, RATE, RATE*6,
                               6, 24, b"data", size-HEADER.size)
        if source.read(HEADER.size) != expected:
            raise Conflict(_CHANGED)
        digest = sha256(expected)
        remaining = size - HEADER.size
        while remaining:
            _check_cancel(cancel)
            if monotonic() >= deadline:
                raise MeterError(_TIMEOUT)
            block = source.read(min(COPY_BLOCK, remaining))
            if not block:
                raise Conflict(_CHANGED)
            digest.update(block)
            remaining -= len(block)
        if digest.digest() != receipt.digest or not receipt.matches(source):
            raise Conflict(_CHANGED)
        source.seek(HEADER.size)
        log = _run(binary, source, frames, cancel, deadline)
        _check_cancel(cancel)
        if not receipt.matches(source):
            raise Conflict(_CHANGED)
    return _summary(log, frames, receipt.report["peakDb"])
