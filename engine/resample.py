"""Offline 44.1/96 kHz to 48 kHz. Symmetric low-pass FIR, exact rational time.

The native 48 kHz reader bypasses this module. Decode only the source time
inside the project, with zero extension at both ends. Only the FIR overlap
survives each block. No decoder processes, unbounded buffers or clock drift.
"""
from functools import lru_cache
import math
import operator
import os

from . import pcm
from .project import RATE

_RADIUS = 104
_WIDTH = 2 * _RADIUS + 1
_CUTOFF = {44_100: 21_025, 96_000: 22_000}
_BETA = 12.


# Python 3.12+ has an accurate native dot product. Keep the same coefficients
# and timeline on earlier Python installations, with normal float64 sums.
try:
    from math import sumprod as _dot
except ImportError:
    def _dot(a, b):
        return sum(map(operator.mul, a, b))


def frame_count(frames, source_rate, dest_rate=RATE):
    """Number of destination sample times in [0, frames / source_rate)."""
    return (frames * dest_rate + source_rate - 1) // source_rate


def _i0(x):
    """Modified Bessel I0 for the bounded nonnegative Kaiser argument."""
    term = value = 1.
    for k in range(1, 64):
        term *= (x / (2 * k)) ** 2
        value += term
        if term < 1e-17 * value:
            break
    return value


@lru_cache(maxsize=2)
def _kernel(rate):
    # The transition spans 20 kHz to the lower of the two Nyquist limits.
    # For 44100:48000 the center walks 147/160 input frames per output frame;
    # 96000:48000 advances 2/1, i.e. just one phase.
    if rate not in _CUTOFF:
        raise ValueError("unsupported rate for conversion")
    gcd = math.gcd(rate, RATE)
    step, phases = rate // gcd, RATE // gcd
    width = 2 * _CUTOFF[rate] / rate
    norm = _i0(_BETA)
    rows = []
    for phase in range(phases):
        row = []
        for k in range(-_RADIUS, _RADIUS + 1):
            distance = k - phase / phases
            if abs(distance) >= _RADIUS:
                row.append(0.)
                continue
            x = math.pi * distance
            sinc = math.sin(width * x) / x if distance else width
            window = _i0(_BETA * math.sqrt(1 - (distance / _RADIUS) ** 2)) / norm
            row.append(sinc * window)
        dc = math.fsum(row)
        rows.append(tuple(v / dc for v in row))
    return step, phases, tuple(rows)


@lru_cache(maxsize=2)
def _optional(rate):
    try:
        from . import _fir_numpy
        return _fir_numpy.make(_kernel(rate), _RADIUS, _dot)
    except (ImportError, OSError, AttributeError, TypeError, ValueError, RuntimeError, ArithmeticError):
        # Missing, incompatible, or unable to reproduce the scalar self-test.
        return None


def _evaluator(rate):
    if os.environ.get("STILLMIX_NUMPY") == "1":
        return _optional(rate)
    return None


def backend_name(rate):
    """Inspect the evaluator selected for this input rate, without loading audio."""
    if rate == RATE:
        return "native"
    if rate not in _CUTOFF:
        raise ValueError("unsupported input rate")
    return "numpy" if _evaluator(rate) else "stdlib"


def blocks(stream, info, frames, chunk, *, first_output=0, isolate_start=False):
    """Yield `frames` samples from `first_output` on the 48 kHz clock.

    The stream starts at PCM data byte zero (not the WAV header). A seek
    retains the actual left FIR context, as if we discarded a converted
    prefix. For an actual clip trim, isolate_start replaces all earlier
    samples with zeros without changing the absolute phase. Both modes
    exclude data past the selected end.
    """
    if type(first_output) is not int or first_output < 0:
        raise ValueError("first_output must be a nonnegative integer frame")
    if type(isolate_start) is not bool:
        raise ValueError("isolate_start must be boolean")
    rate, channels = info["sampleRate"], info["channels"]
    step, phases, rows = _kernel(rate)
    evaluate = _evaluator(rate)
    output_end = first_output + frames
    available = min(info["frames"], frame_count(output_end, RATE, rate))
    useful = min(output_end, frame_count(info["frames"], rate))
    # This is the first input index touched by the first 209-tap row.
    # For an isolated cut the first allowed native sample is at or
    # AFTER the boundary. Fractional positions may need 105 leading zeros.
    earliest = (first_output * step) // phases - _RADIUS
    end = frame_count(first_output, RATE, rate) if isolate_start else max(0, earliest)
    left = [0.] * (end - earliest)
    right = left.copy() if channels == 2 else None
    if end and first_output < useful and end < available:
        # Relative to the descriptor's current data position. Do not replay
        # a prefix or assume canonical header length, even for sparse WAVs.
        stream.seek(end * channels * (info["bits"] // 8), os.SEEK_CUR)
    for first in range(first_output, output_end, chunk):
        n = min(output_end - first, chunk)
        out_l = [0.] * n
        out_r = [0.] * n if right is not None else None
        count = min(n, useful - first)
        if count > 0:
            origin = end - len(left)
            needed = ((first + count - 1) * step) // phases + _RADIUS + 1
            take = min(available, needed) - min(available, end)
            pad = [0.] * (needed - end - take)
            if take:
                valid_bits = info.get("validBits")
                if valid_bits is None:
                    raw = pcm.samples(stream, channels, info["bits"], take)
                else:
                    raw = pcm.samples(stream, channels, info["bits"], take, valid_bits=valid_bits)
                if right is None:
                    left.extend(raw)
                else:
                    left.extend(raw[::2])
                    right.extend(raw[1::2])
                del raw
            left.extend(pad)
            if right is not None:
                right.extend(pad)
            if evaluate is not None:
                try:
                    out_l[:count] = evaluate(left, first, count, origin)
                    if right is not None:
                        out_r[:count] = evaluate(right, first, count, origin)
                except (ValueError, TypeError, ArithmeticError, RuntimeError):
                    # Discard either partial result before the scalar fallback,
                    # including an output whose entire input buffer is silent.
                    evaluate = None
                    out_l = [0.] * n
                    out_r = [0.] * n if right is not None else None
            if evaluate is None:
                # Include the retained FIR overlap and the new lookahead, not
                # merely samples within the output block. Exactly zero support
                # cannot contribute to a dot product. Keep the reads, phase,
                # overlap, output length and all downstream filter state.
                live_l = any(left)
                live_r = right is not None and any(right)
                if live_l or live_r:
                    for i in range(count):
                        # Absolute integer coordinates avoid restarting phase at block edges.
                        center, phase = divmod((first + i) * step, phases)
                        start = center - origin - _RADIUS
                        stop = start + _WIDTH
                        weights = rows[phase]
                        if live_l:
                            out_l[i] = _dot(weights, left[start:stop])
                        if live_r:
                            out_r[i] = _dot(weights, right[start:stop])
            # 44.1 kHz may use the same center twice. Retain a whole row.
            left = left[-_WIDTH:]
            if right is not None:
                right = right[-_WIDTH:]
            end = needed
        yield out_l, out_r
