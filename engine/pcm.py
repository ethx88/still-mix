"""Small bounded RIFF PCM reader. Reports original units; conversion is in resample."""
from array import array
from contextlib import contextmanager
import os
import stat
import struct
import sys

from .project import RATE, path_parts

SOURCE_RATES = (44_100, RATE, 96_000)


def _parse(stream, file_size):
    def read(n):
        data = stream.read(n)
        if len(data) != n:
            raise ValueError("truncated WAV")
        return data

    riff, size, wave = struct.unpack("<4sI4s", read(12))
    end = size + 8
    if riff != b"RIFF" or wave != b"WAVE" or end > file_size:
        raise ValueError("invalid or truncated RIFF/WAVE")
    fmt = None
    for _ in range(256):  # Don't spend unbounded time on bogus RIFF chunks.
        if stream.tell() + 8 > end:
            break
        tag, n = struct.unpack("<4sI", read(8))
        start = stream.tell()
        if start + n > end:
            raise ValueError("truncated WAV chunk")
        if tag == b"fmt ":
            if n < 16 or fmt is not None:
                raise ValueError("invalid PCM format block")
            encoding, channels, rate, byte_rate, align, bits = struct.unpack("<HHIIHH", read(16))
            valid_bits = None
            if encoding == 0xfffe and n >= 40:  # WAVE_FORMAT_EXTENSIBLE
                extra, valid, layout, guid = struct.unpack("<HHI16s", read(24))
                if (extra == 22 and (valid == bits or (valid, bits) == (24, 32))
                        and layout in (0, 4 if channels == 1 else 3)
                        and guid == bytes.fromhex("0100000000001000800000aa00389b71")):
                    encoding = 1
                    # Keep bytes/framing/seek based on the container width.
                    # Only the supported unequal-width integer format needs
                    # padding validation when its actual PCM is read.
                    if valid != bits:
                        valid_bits = valid
            if (encoding != 1 or channels not in (1, 2) or rate not in SOURCE_RATES
                    or bits not in (16, 24, 32) or align != channels * (bits // 8)
                    or byte_rate != rate * align):
                raise ValueError("WAV must be 44100, 48000 or 96000 Hz mono or stereo integer PCM 16, 24 or 32 bit")
            fmt = {"sampleRate": rate, "channels": channels, "bits": bits}
            if valid_bits is not None:
                fmt["validBits"] = valid_bits
        elif tag == b"data":
            if fmt is None or not n or n % align:
                raise ValueError("missing WAV format, empty data or partial frame")
            frames = n // align
            return {**fmt, "frames": frames, "duration": frames / rate}
        stream.seek(start + n + (n & 1))
    raise ValueError("WAV data chunk not found within first 256 chunks")


@contextmanager
def open_wav(file, *, asset_root, header_guard=None):
    """Walk an approved local root by descriptor; never follow symlinks or open FIFOs."""
    if asset_root is None:
        raise ValueError("wav sources require an asset_root")
    parts = path_parts(file)
    directory = os.O_RDONLY | os.O_NOFOLLOW | os.O_DIRECTORY
    parent = os.open(asset_root, directory)
    try:
        for folder in parts[:-1]:
            child = os.open(folder, directory, dir_fd=parent)
            os.close(parent)
            parent = child
        if header_guard is not None:
            header_guard(os.stat(parts[-1], dir_fd=parent, follow_symlinks=False))
        fd = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    finally:
        os.close(parent)
    # The advisory header probe must not read ahead into sample data. Leave
    # the normal decoder's buffering and file-validation policy unchanged.
    with os.fdopen(fd, "rb", buffering=0 if header_guard is not None else -1) as stream:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise ValueError("WAV source must be a regular file")
        if header_guard is not None:
            header_guard(info)
        metadata = _parse(stream, info.st_size)
        if header_guard is not None:
            header_guard(os.fstat(fd))
        yield stream, metadata


def inspect_wav(relative_file, *, asset_root):
    with open_wav(relative_file, asset_root=asset_root) as (_, info):
        return info


def check_padding(data, bits, valid_bits):
    """Validate only the already-read block of supported 24-in-32 PCM."""
    if valid_bits is not None and (bits != 32 or valid_bits != 24 or any(data[::4])):
        raise ValueError("WAV Extensible 24 bit trong ô 32 bit có bit đệm thấp khác 0.")


def samples(stream, channels, bits, frames, *, valid_bits=None):
    count = frames * channels * (bits // 8)
    data = stream.read(count)
    if len(data) != count:
        raise ValueError("WAV data truncated during render")
    if valid_bits is not None:
        check_padding(data, bits, valid_bits)
    if bits == 24:
        # Left-align LE [lo, mid, hi] as [0, lo, mid, hi]. The signed
        # 32-bit path divides by 2**31, preserving sample / 2**23 exactly.
        aligned = bytearray(frames * channels * 4)
        aligned[1::4] = data[0::3]
        aligned[2::4] = data[1::3]
        aligned[3::4] = data[2::3]
        data = aligned
        bits = 32
    words = array("h" if bits == 16 else "i", data)
    if sys.byteorder != "little":
        words.byteswap()
    scale = 1 / (1 << (bits - 1))
    return [word * scale for word in words]
