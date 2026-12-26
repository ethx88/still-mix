"""Gentle, causal master compressor. No look-ahead, make-up or peak limiting."""
import math

from .project import RATE


_THRESHOLD = -14.0  # dBFS, including the master fader
_RATIO = 2.0
_KNEE = 6.0  # Full width in dB.
_SLOPE = 1.0 - 1.0 / _RATIO
_START = _THRESHOLD - _KNEE / 2
_FLOOR = 10 ** (_START / 20)
_WINDOW = RATE // 200  # 5 ms at 48 kHz; independent of render block size.
_ATTACK = 1 - math.exp(-1 / (.012 * RATE))
_RELEASE = 1 - math.exp(-1 / (.100 * RATE))
_DB_TO_GAIN = -math.log(10) / 20


def _reduction(peak):
    """Target attenuation in dB, with a quadratic knee and continuous slope."""
    if peak <= _FLOOR:
        return 0.
    level = 20 * math.log10(peak)
    if level >= _THRESHOLD + _KNEE / 2:
        return (level - _THRESHOLD) * _SLOPE
    return (level - _START) ** 2 * _SLOPE / (2 * _KNEE)


class MasterCompressor:
    """Stereo-linked peak detector followed by one-pole gain smoothing in dB.

    Only past and current samples participate. The previous 5 ms window and
    the partial current one hold peaks for 5–10 ms to reduce bass ripple.
    Detector time advances even over silence. The signal path has no delay.
    """

    __slots__ = ("previous", "current", "remaining", "reduction", "max_reduction")

    def __init__(self):
        self.previous = self.current = self.reduction = self.max_reduction = 0.
        self.remaining = _WINDOW

    def apply(self, left, right, master):
        # The master fader is physically applied only once, during encoding.
        # Include it in the sidechain so the threshold sees the intended level.
        previous, current = self.previous, self.current
        remaining = self.remaining
        reduction, maximum = self.reduction, self.max_reduction
        first = 0
        # A zero envelope cannot move while both detector windows and every
        # new sample stay at or below the knee. Advance the exact remaining
        # window spans and their linked peaks, not an assumed silent clock.
        if not reduction and max(previous, current) <= _FLOOR:
            while first < len(left):
                n = min(remaining, len(left) - first)
                end = first + n
                a, b = left[first:end], right[first:end]
                peak = max(max(a), -min(a), max(b), -min(b)) * master
                if peak > _FLOOR:
                    break  # Sample-order detector/attack must see this span.
                if peak > current:
                    current = peak
                remaining -= n
                if not remaining:
                    previous, current = current, 0.
                    remaining = _WINDOW
                first = end
        target = _reduction(max(previous, current))
        samples = left[first:] if first else left
        for i, x in enumerate(samples, first):
            y = right[i]
            a, b = abs(x), abs(y)
            peak = (a if a > b else b) * master
            if peak > current:
                current = peak
                if current > previous:
                    target = _reduction(current)
            if target or reduction:
                speed = _ATTACK if target > reduction else _RELEASE
                reduction += speed * (target - reduction)
                if not target and reduction < 1e-12:
                    reduction = 0.  # Avoid a subnormal tail after a long pause.
                if reduction > maximum:
                    maximum = reduction
                gain = math.exp(_DB_TO_GAIN * reduction)
                left[i], right[i] = x * gain, y * gain
            remaining -= 1
            if not remaining:
                previous, current = current, 0.
                remaining = _WINDOW
                target = _reduction(previous)
        self.previous, self.current = previous, current
        self.remaining = remaining
        self.reduction, self.max_reduction = reduction, maximum
