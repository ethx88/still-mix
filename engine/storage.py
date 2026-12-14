"""Preflight local disk budgets, not reservations: writes can still fail."""
import os
import shutil
import tempfile


_MIB = 1024 * 1024
MARGIN_BYTES = 8 * _MIB
_PROBE_ERROR = "Không thể kiểm tra dung lượng trống. Hãy kiểm tra quyền truy cập thư mục."


class InsufficientSpace(ValueError):
    """The expected writes would consume the safety margin on a volume."""


def _volume(directory):
    try:
        # disk_usage.free counts space available to non-privileged processes.
        return os.stat(directory).st_dev, shutil.disk_usage(directory).free
    except OSError:
        raise ValueError(_PROBE_ERROR) from None


def _require(free, payload, location):
    deficit = payload + MARGIN_BYTES - free
    if deficit > 0:
        mib = (deficit + _MIB - 1) // _MIB
        raise InsufficientSpace(
            f"Không đủ dung lượng trống. Hãy giải phóng thêm khoảng {mib} MiB "
            f"trên ổ chứa {location} rồi thử lại."
        )


def check_copy_space(directory, byte_count):
    """A verified preview copy needs just the incoming WAV on the destination."""
    if type(byte_count) is not int or byte_count <= 0:
        raise ValueError("Kích thước tệp không hợp lệ.")
    _, free = _volume(directory)
    _require(free, byte_count, "thư mục đích")


def check_render_space(directory, frames):
    """Check both paths and return the exact directory to pass to TemporaryFile."""
    if type(frames) is not int or frames <= 0:
        raise ValueError("Độ dài bản phối không hợp lệ.")
    try:
        scratch = tempfile.gettempdir()
    except OSError:
        raise ValueError(_PROBE_ERROR) from None
    scratch_dev, scratch_free = _volume(scratch)
    target_dev, target_free = _volume(directory)
    # Spool and staged WAV coexist. Atomic link publication adds no second WAV.
    spool = 16 * frames  # Two float64 samples per frame.
    wav = 44 + 6 * frames  # RIFF/WAVE header + two 24-bit samples per frame.
    if scratch_dev == target_dev:
        _require(min(scratch_free, target_free), spool + wav, "thư mục tạm và thư mục đích")
    else:
        _require(scratch_free, spool, "thư mục tạm")
        _require(target_free, wav, "thư mục đích")
    return scratch
