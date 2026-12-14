"""Optional float64 FIR evaluator. Invoked only after an explicit opt-in.

No decoded user samples are retained between calls. Filter coefficients are
shared across tracks. All views are read-only and refer to a single block.
"""
import numpy as np
from numpy.lib.stride_tricks import sliding_window_view


def make(kernel, radius, dot):
    step, phases, rows = kernel
    matrix = np.asarray(rows, dtype=np.float64)
    matrix.flags.writeable = False
    width = 2 * radius + 1

    def evaluate(signal, first, count, origin):
        values = np.asarray(signal, dtype=np.float64)
        if not values.any():
            return [0.] * count
        windows = sliding_window_view(values, width)
        result = np.empty(count, dtype=np.float64)
        # Consecutive visits to the same phase advance the input by 'step'.
        # Group those windows rather than copying a count x 209 tap matrix.
        for i in range(min(count, phases)):
            center, phase = divmod((first + i) * step, phases)
            start = center - origin - radius
            group = result[i::phases]
            views = windows[start:start + len(group) * step:step]
            np.einsum("ij,j->i", views, matrix[phase], out=group, optimize=False)
        if not np.isfinite(result).all():
            raise FloatingPointError("non-finite sample from optional FIR")
        # Different float64 accumulation orders can leave tiny residues on
        # exact cancellation. Recheck these with the original dot product:
        # the encoder deliberately consumes no dither on exact silence.
        near_zero = np.flatnonzero(np.abs(result) < 1.e-12)
        if near_zero.size:
            occupied = np.empty(len(values) + 1, dtype=np.int32)
            occupied[0] = 0
            np.cumsum(values != 0, out=occupied[1:])
            for i in near_zero.tolist():
                center, phase = divmod((first + i) * step, phases)
                start = center - origin - radius
                stop = start + width
                if occupied[start] != occupied[stop]:
                    result[i] = dot(rows[phase], signal[start:stop])
        return result.tolist()

    # Fail closed if this NumPy build mishandles strided views, high phases
    # or the precision of the actual coefficient rows. Only synthetic samples.
    count = 2 * phases + 7
    size = ((count - 1) * step) // phases + width
    probe = [((n * 17) % 257 - 128) / 128 for n in range(size)]
    actual = evaluate(probe, 0, count, -radius)
    for i, value in enumerate(actual):
        start, phase = divmod(i * step, phases)
        expected = dot(rows[phase], probe[start:start + width])
        if abs(value - expected) > 1.e-12:
            raise ArithmeticError("optional FIR self-test failed")
    return evaluate
