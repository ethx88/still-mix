"""Original four-bar pattern and deterministic, monophonic instrument voices.

Only individual note samples are cached. Timeline length never determines the
size of the sample cache. No microphone, downloaded samples or MIDI required.
"""
from array import array
from functools import lru_cache
from math import exp, pi, sin
from random import Random

from .project import RATE

_TAU = 2 * pi


def _finish(buffer, attack_ms=2, release_ms=40):
    up, down = round(RATE * attack_ms / 1000), round(RATE * release_ms / 1000)
    for i in range(up):
        buffer[i] *= i / up
    for i in range(down):
        buffer[-1 - i] *= i / down
    return buffer


@lru_cache(maxsize=80)
def _voice(instrument, note):
    """Deterministic, band-limited partials for the pitched keys and bass."""
    step = _TAU * 440 * 2 ** ((note - 69) / 12) / RATE
    if instrument == "piano":
        # A slightly detuned unison, a bright hammer transient and stretched
        # partials which decay more quickly than the fundamental.
        env, decay = 1., exp(-2.7 / RATE)
        out = array("f")
        for i in range(round(RATE * 1.35)):
            angle = step * i
            out.append(env * (0.17 * sin(angle) + 0.085 * sin(angle * 1.002)
                              + env * (0.092 * sin(angle * 2.0008)
                                       + 0.052 * env * sin(angle * 3.003)
                                       + 0.031 * env ** 4 * sin(angle * 5.012))))
            env *= decay
        return _finish(out, 4, 110)
    if instrument == "bass":
        env, decay = 1., exp(-2.0 / RATE)
        out = array("f")
        for i in range(round(RATE * .67)):
            angle = step * i
            out.append(env * (.68 * sin(angle) + env * (.16 * sin(2 * angle)
                                                        + .083 * sin(3 * angle))))
            env *= decay
        return _finish(out, 6, 80)
    if instrument == "guitar":
        # Fractional-delay plucked string. Blend pick noise into a periodic
        # seed and feed the string back through a two-point damping filter.
        period = _TAU / step
        delay = int(period)
        frac = period - delay
        rng = Random(note)
        string = [(.48 * sin(step * i) + .23 * sin(2 * step * i)
                   + .12 * sin(4 * step * i) + .11 * rng.uniform(-1, 1)) for i in range(delay)]
        bias = sum(string) / delay
        string = [v - bias for v in string]
        last, feedback = string[-1], exp(-4.25 * period / RATE)
        out = array("f")
        for i in range(round(RATE * .86)):
            index = i % delay
            current = string[index]
            string[index] = feedback * (current + frac * (last - current))
            last = current
            out.append(current)
        return _finish(out, 1.4, 65)
    rng = Random(927 + note)
    if note == 0:  # Kick: rapid pitch drop, then a low sine tail.
        out = array("f", ((.93 * sin(_TAU * (52*t + 3.5 * (1 - exp(-43*t))))
                          + .045 * rng.uniform(-1, 1) * exp(-420*t)) * exp(-10*t)
                          for t in (i / RATE for i in range(round(.46 * RATE)))))
        return _finish(out, .45, 35)
    if note == 1:  # Snare
        out = array("f", ((.48 * rng.uniform(-1, 1) * exp(-18*t)
                          + .38 * sin(_TAU * 188 * t) * exp(-23*t))
                          for t in (i / RATE for i in range(round(.32 * RATE)))))
        return _finish(out, .8, 20)
    # Short and open hats, with the low noise components differentiated away.
    speed = 52 if note == 2 else 19
    out, last = array("f"), 0.
    for i in range(round(RATE * 5 / speed)):
        current = rng.uniform(-1, 1)
        out.append(.25 * (current - last) * exp(-i * speed / RATE))
        last = current
    return _finish(out, .5, 12)


# MIDI pitches for Am7 / Fmaj7 / C6 / Gadd9 with a separately voiced bass.
_HARMONY = (
    (33, (57, 60, 64, 67), (64, 72, 69, 67)),
    (29, (53, 57, 60, 64), (65, 69, 72, 76)),
    (36, (55, 60, 64, 69), (72, 67, 64, 69)),
    (31, (55, 59, 62, 69), (71, 69, 67, 62)),
)


def _bar(voice, number):
    root, chord, melody = _HARMONY[number % 4]
    if voice == "guitar":
        for eighth, index in enumerate((0, 2, 1, 3, 2, 1, 3, 2)):
            yield eighth / 2 + .024 * (eighth % 2), chord[index], .78 if eighth % 2 else .59
    elif voice == "piano":
        for i, note in enumerate(chord[1:]):
            yield i * .015, note, .55
        for i, beat in enumerate((.51, 1.52, 2.01, 3.03)):
            yield beat, melody[i], (1., .77, .93, .87)[i]
    elif voice == "bass":
        for beat, offset, velocity in ((0, 0, .94), (1.5, 7, .66), (2, 0, .84), (3.25, 12, .59)):
            yield beat, root + offset, velocity
    else:
        for beat in (0, 1.5 if number % 2 else 1.75, 2.5):
            yield beat, 0, .92 if beat == 0 else .74
        for beat in (1.01, 3.01):
            yield beat, 1, .88
        if number % 4 == 3:
            yield 3.75, 1, .41
        for eighth in range(8):
            yield eighth / 2 + .023 * (eighth % 2), 3 if eighth == 7 else 2, (.38, .54)[eighth % 2]


def blocks(voice, bpm, bars, frames, chunk):
    events = []
    for bar in range(bars):
        for beat, note, gain in _bar(voice, bar):
            start = round((4 * bar + beat) * RATE * 60 / bpm)
            pcm = _voice(voice, note)
            events.append((start, start + len(pcm), gain, pcm))
    # Use absolute event positions. Neither timestamp rounding nor render
    # block boundaries can accumulate an offset over the project.
    for first in range(0, frames, chunk):
        stop = min(first + chunk, frames)
        signal = [0.] * (stop - first)
        for start, end, gain, pcm in events:
            if start >= stop or end <= first:
                continue
            offset = start - first
            for i in range(max(first, start) - start, min(stop, end) - start):
                signal[i + offset] += gain * pcm[i]
        for i in range(max(first, frames - 480), stop):
            signal[i - first] *= (frames - 1 - i) / 480
        yield signal
