"""Read-only diagnostic for one explicitly named, unmodified Stillmix WAV.

Exit 0: measured, not a compliance verdict. 1: estimated value above zero.
2: invalid or changed input. 3: unable to estimate true peak.
"""
import argparse
import json
import math
import os
from pathlib import Path
import re
import selectors
import stat
import struct
import subprocess
import sys
from time import monotonic

RATE = 48_000
# Remain standalone: the engine limit is cross-checked in the song tests.
MAX_FRAMES = 256 * RATE
MAX_LOG = 64 * 1024
TIMEOUT = 15
HEADER = struct.Struct("<4sI4s4sIHHIIHH4sI")
BIN_DIRS = (Path("/opt/homebrew/bin"), Path("/usr/local/bin"), Path("/usr/bin"))


class Unavailable(Exception):
    """The optional meter could not return a reliable summary."""


def trusted_ffmpeg():
    """Ignore PATH entries in the project, working directory or other arbitrary locations."""
    search = os.environ.get("PATH", "").split(os.pathsep)
    for folder in BIN_DIRS:
        if str(folder) not in search:
            continue
        try:
            binary = (folder / "ffmpeg").resolve(strict=True)
            # Homebrew normally links bin/ffmpeg into its own Cellar.
            cellar = folder.parent / "Cellar"
            in_cellar = (folder != Path("/usr/bin") and cellar in binary.parents
                         and binary.parent.name == "bin" and binary.name == "ffmpeg")
            if binary != folder / "ffmpeg" and not in_cellar:
                continue
            mode = binary.stat().st_mode
            if stat.S_ISREG(mode) and not mode & 0o022 and os.access(binary, os.X_OK):
                return binary
        except (OSError, RuntimeError):
            continue
    return None


def signature(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def sample_peak(stream, size):
    """Accept only the canonical 44-byte RIFF header emitted by the mixer."""
    count = size - HEADER.size
    if not (6 <= count <= 6 * MAX_FRAMES) or count % 6:
        raise ValueError(f"Kích thước WAV không hợp lệ hoặc thời lượng vượt {MAX_FRAMES // RATE} giây.")
    expected = HEADER.pack(b"RIFF", size-8, b"WAVE", b"fmt ", 16, 1, 2, RATE, RATE*6,
                           6, 24, b"data", count)
    if stream.read(HEADER.size) != expected:
        raise ValueError("Cần WAV stereo PCM24 48 kHz với phần đầu chuẩn do Stillmix xuất.")
    peak = 0
    remaining = count
    while remaining:
        need = min(remaining, 8192 * 6)
        data = stream.read(need)
        if len(data) != need:
            raise ValueError("WAV bị thiếu dữ liệu.")
        # Little-endian signed 24-bit, independently of the render engine.
        local = max(abs((a | b << 8 | (c ^ 128) << 16) - 8388608)
                    for a, b, c in zip(data[::3], data[1::3], data[2::3]))
        peak = max(peak, local)
        remaining -= need
    return count // 6, (round(20 * math.log10(peak / 8388608), 6) if peak else None)


def meter_log(binary, stream, frames):
    # Use the already validated descriptor, never pass a filename to FFmpeg.
    # Read only its signed PCM payload, not a second interpretation of the WAV.
    stream.seek(HEADER.size)
    cmd = [str(binary), "-hide_banner", "-nostdin", "-nostats", "-loglevel", "info",
           "-protocol_whitelist", "pipe", "-f", "s24le", "-ar", str(RATE), "-ac", "2",
           "-t", f"{frames/RATE:.9f}", "-i", "pipe:0",
           "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-"]
    with subprocess.Popen(cmd, stdin=stream, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                          env={"LC_ALL": "C"}, cwd="/", close_fds=True) as process:
        try:
            end = monotonic() + TIMEOUT
            log = bytearray()
            with selectors.DefaultSelector() as events:
                events.register(process.stderr, selectors.EVENT_READ)
                while True:
                    remaining = end - monotonic()
                    if remaining <= 0 or not events.select(remaining):
                        raise Unavailable("FFmpeg đo quá thời gian cho phép.")
                    chunk = os.read(process.stderr.fileno(), 8192)
                    if not chunk:
                        break
                    if len(log) + len(chunk) > MAX_LOG:
                        raise Unavailable("Phản hồi từ FFmpeg vượt giới hạn.")
                    log.extend(chunk)
            if process.wait(timeout=max(0., end - monotonic())):
                raise Unavailable("FFmpeg không đo được true peak bằng ebur128.")
            return log.decode("utf-8", errors="replace")
        finally:
            if process.poll() is None:
                process.kill()


def parse_peak(log, sample):
    # Some FFmpeg versions label the true-peak summary "dBFS". Never use the
    # sample-peak section or periodic frame logs as substitutes.
    section = log.split("Summary:")
    if len(section) != 2:
        raise Unavailable("Không có bản tổng kết duy nhất từ FFmpeg.")
    matches = re.findall(r"True peak:\s*Peak:\s*([+-]?\d+(?:\.\d+)?|-inf)\s*dB(?:FS|TP)\b",
                         section[1])
    if len(matches) != 1:
        raise Unavailable("Không đọc được true peak từ FFmpeg.")
    if matches[0] == "-inf" and sample is None:
        return None
    value = float(matches[0])
    if sample is None or not math.isfinite(value) or value < sample - .15:
        raise Unavailable("Kết quả FFmpeg không nhất quán với các mẫu PCM.")
    return value if value else 0.0  # Canonicalize FFmpeg's possible -0.0.


def estimate(stream, frames, sample):
    binary = trusted_ffmpeg()
    if not binary:
        raise Unavailable("Không tìm thấy FFmpeg ở vị trí cục bộ được hỗ trợ.")
    try:
        log = meter_log(binary, stream, frames)
    except subprocess.TimeoutExpired as exc:
        raise Unavailable("FFmpeg đo quá thời gian cho phép.") from exc
    except (OSError, subprocess.SubprocessError) as exc:
        raise Unavailable("Không chạy được FFmpeg để đo true peak.") from exc
    return parse_peak(log, sample)


def check(path):
    if path.suffix.lower() != ".wav":
        raise ValueError("Hãy chỉ định một tệp WAV do Stillmix xuất.")
    original = path.lstat()
    if not stat.S_ISREG(original.st_mode):
        raise ValueError("Chỉ nhận tệp WAV thông thường, không nhận liên kết.")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb", buffering=0) as stream:
        def verify():
            if (signature(os.fstat(fd)) != signature(original)
                    or signature(path.lstat()) != signature(original)):
                raise ValueError("Tệp đã thay đổi trong khi đo. Hãy kiểm tra lại.")
        verify()
        frames, sample = sample_peak(stream, original.st_size)
        verify()
        result = {"frames": frames, "sampleRate": RATE, "samplePeakDbfs": sample,
                  "estimatedTruePeakDbtp": None}
        try:
            value = estimate(stream, frames, sample)
        except Unavailable as exc:
            verify()
            return 3, {**result, "status": "unavailable",
                       "message": f"Chưa đo được true peak. {exc}"}
        verify()
    if value is None:
        status, message = "silence", "Tất cả mẫu PCM đều bằng 0. Không có đỉnh hữu hạn."
    elif value > 0:
        status, message = "above_zero", "Ước tính trên 0 dBTP. Điều này chưa chứng minh âm thanh bị méo."
    elif value == 0:
        status, message = "near_zero", "FFmpeg làm tròn về 0,0 dBTP. Chưa xác định được đỉnh ở phía nào của 0."
    else:
        status, message = "measured", "Ước tính dưới 0 dBTP, không phải chứng nhận chất lượng."
    return (1 if status == "above_zero" else 0), {
        **result, "estimatedTruePeakDbtp": value, "status": status,
        "message": message, "meter": "FFmpeg ebur128=peak=true (ước tính)"}


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("wav", type=Path, help="Một tệp WAV đã xuất, không phải thư mục dự án")
    args = parser.parse_args()
    try:
        code, result = check(args.wav)
    except (OSError, ValueError) as exc:
        message = str(exc) if isinstance(exc, ValueError) else "Không mở hoặc đọc được tệp WAV."
        code, result = 2, {"status": "invalid", "message": message}
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))
    return code


if __name__ == "__main__":
    sys.exit(main())
