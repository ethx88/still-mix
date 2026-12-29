"""Offline stereo mix. Optional master compression precedes constant peak protection."""
from array import array
from contextlib import ExitStack
from itertools import chain, islice, repeat
import math
import os
from pathlib import Path
import random
import struct
import tempfile
import wave

from . import pcm, resample, storage, synth
from ._master_comp import MasterCompressor
from .project import RATE, require_tracks, validate_project

_CHUNK = 8192
_CEILING = 10 ** (-1 / 20)
_SCALE = 1 << 23
_BINS = 96


class RenderCancelled(RuntimeError):
    """Cooperative stop observed before this render committed an output."""


def _check_cancel(cancel):
    if cancel is not None and cancel():
        raise RenderCancelled("Render cancelled")


def _db(peak):
    return round(20 * math.log10(peak), 5) if peak else None


def _read_block(stream, channels, bits, count, length, *, valid_bits=None):
    raw = (pcm.samples(stream, channels, bits, count) if valid_bits is None else
           pcm.samples(stream, channels, bits, count, valid_bits=valid_bits))
    raw.extend([0.] * ((length - count) * channels))
    return (raw[::2], raw[1::2]) if channels == 2 else (raw, None)


def _split(stream, info, frames):
    remaining = info["frames"]
    channels = info["channels"]
    valid_bits = info.get("validBits")
    for start in range(0, frames, _CHUNK):
        length = min(frames - start, _CHUNK)
        count = min(length, remaining)
        remaining -= count
        # A suspended track must not retain the decoded interleaved block.
        if valid_bits is None:
            yield _read_block(stream, channels, info["bits"], count, length)
        else:
            yield _read_block(stream, channels, info["bits"], count, length, valid_bits=valid_bits)


def _pad_tail(source, placed, remaining, stereo):
    """Extend a bounded trim with zeros so EQ and room decay past the cut."""
    for first in range(0, remaining, _CHUNK):
        size = min(remaining - first, _CHUNK)
        if first < placed:
            left, right = next(source)
            missing = size - len(left)
            if missing:
                left.extend([0.] * missing)
                if stereo:
                    right.extend([0.] * missing)
        else:
            left = [0.] * size
            right = [0.] * size if stereo else None
        yield left, right


def _fade(source, placed, incoming, outgoing):
    """Scale only the placed source edges, before timeline padding, EQ and room.

    Separate short loops multiply in the overlap and never scan middle samples.
    A one-frame fade has a zero numerator and a safe divisor of one.
    """
    up = max(1, incoming - 1)
    down = max(1, outgoing - 1)
    first = 0
    for left, right in source:
        stop = first + len(left)
        if first < incoming:
            for i in range(min(incoming, stop) - first):
                gain = (first + i) / up
                left[i] *= gain
                if right is not None:
                    right[i] *= gain
        if outgoing and stop > placed - outgoing and first < placed:
            for i in range(max(0, placed - outgoing - first), min(placed, stop) - first):
                gain = (placed - 1 - first - i) / down
                left[i] *= gain
                if right is not None:
                    right[i] *= gain
        yield left, right
        first = stop


def _place(source, start, stereo):
    """Delay a 48 kHz stream without allocating the silent prefix.

    The caller requests exactly project_frames - start frames from the reader.
    Keep only a partial block across iterations. Whole leading blocks can skip
    processing because the channel has no filter history yet. Trailing zeroes
    from the reader still pass through the EQ and shared room as usual.
    """
    whole, offset = divmod(start, _CHUNK)
    for _ in range(whole):
        yield None
    if not offset:
        yield from source
        return
    left = [0.] * offset
    right = [0.] * offset if stereo else None
    for x, y in source:
        left.extend(x)
        if stereo:
            right.extend(y)
        if len(left) >= _CHUNK:
            yield left[:_CHUNK], right[:_CHUNK] if stereo else None
            left = left[_CHUNK:]
            if stereo:
                right = right[_CHUNK:]
    if left:
        yield left, right


class _Tone:
    """Parallel first-order low/high shelves, continuous state across blocks."""
    _low = math.tan(math.pi * 180 / RATE)
    _high = math.tan(math.pi * 4_200 / RATE)
    _lo = _low / (1 + _low)
    _hi = _high / (1 + _high)

    def __init__(self, track):
        self.low = 10 ** (track["lowDb"] / 20) - 1
        self.high = 10 ** (track["highDb"] / 20) - 1
        self.lo_state = self.hi_state = 0.

    def apply(self, signal):
        low, high = self.low, self.high
        if not low and not high:
            return
        # Coefficients are fixed for this offline render. If one shelf is
        # exactly unity, its history cannot affect the output or the other
        # shelf. Preserve the active recurrence and operation order.
        if not high:
            state, a = self.lo_state, self._lo
            for i, value in enumerate(signal):
                lo = state + (value - state) * a
                state = 2 * lo - state
                signal[i] = value + low * lo
            self.lo_state = state
            return
        if not low:
            state, b = self.hi_state, self._hi
            for i, value in enumerate(signal):
                hi = state + (value - state) * b
                state = 2 * hi - state
                signal[i] = value + high * (value - hi)
            self.hi_state = state
            return
        lo_state, hi_state = self.lo_state, self.hi_state
        a, b = self._lo, self._hi
        for i, value in enumerate(signal):
            lo = lo_state + (value - lo_state) * a
            hi = hi_state + (value - hi_state) * b
            lo_state = 2 * lo - lo_state
            hi_state = 2 * hi - hi_state
            signal[i] = value + low * lo + high * (value - hi)
        self.lo_state, self.hi_state = lo_state, hi_state


class _Channel:
    def __init__(self, track, sources, stereo):
        self.sources = sources
        self.send = track["send"]
        self.eq_l, self.eq_r = _Tone(track), _Tone(track)
        self.peak = 0.
        gain = 10 ** (track["gainDb"] / 20)
        pan = track["pan"]
        if stereo:
            # Stereo balance only attenuates the opposite channel.
            self.left = gain * math.cos(max(0, pan) * math.pi / 2)
            self.right = gain * math.cos(min(0, pan) * math.pi / 2)
        else:
            # Equal-power mono pan.
            self.left = gain * math.cos((1 + pan) * math.pi / 4)
            self.right = gain * math.sin((1 + pan) * math.pi / 4)
        if pan == 1:
            self.left = 0.
        elif pan == -1:
            self.right = 0.

    def add(self, left, right, aux):
        if self.sources is None:
            return
        block = next(self.sources)
        if block is None:  # Entire block lies outside this WAV by construction.
            return
        x, y = block
        if y is None:
            self.eq_l.apply(x)
            y = x
        else:
            # Stereo balance is fixed for this offline render. At the
            # exact hard endpoints one coefficient is zero for every
            # block, so the discarded shelf history cannot contribute
            # to dry, linked peak or post-pan room send. Mono still uses
            # one shared filtered signal, including hard pan.
            if self.left:
                self.eq_l.apply(x)
            if self.right:
                self.eq_r.apply(y)
        a, b, send = self.left, self.right, self.send
        self.peak = max(self.peak, a * max(max(x), -min(x)), b * max(max(y), -min(y)))
        if send:
            for i in range(len(x)):
                l, r = x[i] * a, y[i] * b
                left[i] += l
                right[i] += r
                aux[i] += (l + r) * send * .5
        else:
            for i in range(len(x)):
                left[i] += x[i] * a
                right[i] += y[i] * b


class _Room:
    """Short, diffuse stereo echo: three unequal, bounded feedback delays."""
    def __init__(self):
        self.a = [0.] * 1451
        self.b = [0.] * 2311
        self.c = [0.] * 3547
        self.time = 0
        self.pristine = True

    def apply(self, left, right, aux):
        # Before the first nonzero send, every delay slot is exactly +0.
        # A wholly zero auxiliary block (including -0) leaves that history
        # unchanged. Still advance the absolute delay clock and preserve
        # the original +0 additions to the dry accumulators (signed zeros).
        # After any excitation, never infer empty feedback from its level.
        if self.pristine:
            if not any(aux):
                for i in range(len(aux)):
                    left[i] += 0.
                    right[i] += 0.
                self.time += len(aux)
                return
            self.pristine = False
        a, b, c, start = self.a, self.b, self.c, self.time
        for i, dry in enumerate(aux):
            t = start + i
            ia, ib, ic = t % 1451, t % 2311, t % 3547
            x, y, z = a[ia], b[ib], c[ic]
            a[ia] = dry + .33 * y - .12 * z
            b[ib] = dry + .29 * z + .16 * x
            c[ic] = dry + .37 * x - .09 * y
            left[i] += .39 * x + .21 * z
            right[i] += .36 * y + .19 * z
        self.time += len(aux)


def _prepare(project, frames, stack, asset_root, cancel=None):
    any_solo = any(track["solo"] for track in project["tracks"])
    for track in project["tracks"]:
        _check_cancel(cancel)
        active = not track["mute"] and (not any_solo or track["solo"])
        instrument = track["instrument"]
        stereo = False
        source_frames = timeline_frames = frames
        start = track.get("startFrame", 0)
        remaining = max(0, frames - start)
        conversion = {}
        trim = {k: track[k] for k in ("trimInFrame", "trimOutFrame") if k in track}
        placed = remaining
        data = None
        if instrument == "wav":
            stream, info = stack.enter_context(pcm.open_wav(track["file"], asset_root=asset_root))
            source_frames = timeline_frames = info["frames"]
            stereo = info["channels"] == 2
            rate = info["sampleRate"]
            if rate != RATE:
                timeline_frames = resample.frame_count(source_frames, rate)
                conversion = {"sourceSampleRate": rate, "convertedFrames": timeline_frames}
            # The source may have shortened since editing. A trim beyond EOF
            # remains stored but contributes no samples, even if still soloed.
            first = trim.get("trimInFrame", 0)
            stop = min(timeline_frames, trim.get("trimOutFrame", timeline_frames))
            placed = min(max(0, stop - first), remaining)
            if active and placed:
                # Preserve the old path including its own padding by default.
                # A trim bounds the decoder first; extend only AFTER conversion.
                read_frames = placed if trim else remaining
                if rate != RATE:
                    data = resample.blocks(stream, info, read_frames, _CHUNK,
                                           first_output=first, isolate_start=bool(first))
                else:
                    if first:
                        stream.seek(first * info["channels"] * (info["bits"] // 8), os.SEEK_CUR)
                    data = _split(stream, info, read_frames)
                if read_frames < remaining:
                    data = _pad_tail(data, placed, remaining, stereo)
        elif active:
            raw = synth.blocks(instrument, project["bpm"], project["bars"], frames, _CHUNK)
            data = ((samples, None) for samples in raw)
        # Placement is independent of mute/solo. All lengths except sourceFrames
        # are at 48 kHz. trimmedFrames counts excluded source plus project
        # overflow; paddedFrames counts lead silence plus the unfilled tail.
        fades = {k: min(placed, track[k]) for k in ("fadeInFrames", "fadeOutFrames") if k in track}
        if data is not None:
            if fades:
                data = _fade(data, placed, fades.get("fadeInFrames", 0), fades.get("fadeOutFrames", 0))
            if start:
                data = _place(data, start, stereo)
            if instrument == "wav" and not track["lowDb"] and not track["highDb"]:
                # Keep the block straddling EOF, including any non-aligned placement.
                # Later blocks have neither dry samples nor EQ history to contribute.
                # A flat channel's send is then zero too. The shared room is still
                # instantiated from the channel's send and processes every block;
                # its feedback survives independently of this channel's reader.
                through = (start + placed + _CHUNK - 1) // _CHUNK
                total = (frames + _CHUNK - 1) // _CHUNK
                if through < total:
                    data = chain(islice(data, through), repeat(None, total - through))
        yield _Channel(track, data, stereo), {
            "id": track["id"], "active": active, "sourceFrames": source_frames,
            "trimmedFrames": timeline_frames - placed,
            "paddedFrames": frames - placed,
            **conversion,
            **({"startFrame": start} if start else {}),
            **({"placedFrames": placed} if start or trim else {}),
            **trim,
            **fades,
        }


def _mix(channels, frames, spool, master, cancel=None, compressor=None):
    room = _Room() if any(ch.send and ch.sources is not None for ch in channels) else None
    peak, overloaded = 0., 0
    for first in range(0, frames, _CHUNK):
        n = min(_CHUNK, frames - first)
        left, right = [0.] * n, [0.] * n
        aux = [0.] * n if room else None
        for channel in channels:
            # A block of many converted stems can be expensive: don't wait
            # for all remaining channels before responding to a stop.
            _check_cancel(cancel)
            channel.add(left, right, aux)
        if room:
            room.apply(left, right, aux)
        if compressor is not None:
            _check_cancel(cancel)
            compressor.apply(left, right, master)
        block = array("d", [0.]) * (2*n)
        block[::2] = array("d", left)
        block[1::2] = array("d", right)
        block_peak = max(max(block), -min(block)) * master
        peak = max(peak, block_peak)
        if block_peak > 1:
            overloaded += sum(abs(x) * master > 1 for x in block)
        block.tofile(spool)
    return peak, overloaded


def _pack24(words):
    """Pack already-clamped signed PCM24 without looping over each byte plane."""
    data = bytearray()
    group = 2048  # Bound the temporary argument list for struct.pack.
    for first in range(0, len(words), group):
        part = words[first:first + group]
        data.extend(struct.pack(f"<{len(part)}i", *part))
    # Each LE int32 holds the three PCM bytes followed by sign extension.
    del data[3::4]
    return data


def _encode(spool, dest, frames, gain, cancel=None):
    # Seeded TPDF dither at 24-bit conversion. Preserve exact digital silence,
    # including hard-panned channels and WAV padding.
    rand = random.Random(0x51A7).random
    factor = gain * _SCALE
    spool.seek(0)
    clipped = 0
    peaks = [0.] * _BINS
    with wave.open(dest, "wb") as wav:
        wav.setparams((2, 3, RATE, frames, "NONE", "not compressed"))
        for first in range(0, frames, _CHUNK):
            _check_cancel(cancel)
            n = min(_CHUNK, frames - first)
            values = array("d")
            values.fromfile(spool, 2 * n)
            # Test the actual post-effects samples, not a gain-scaled peak.
            # Exact zeros consume no dither and cannot raise any peak bin.
            if not any(values):
                wav.writeframesraw(bytes(n * 6))
                continue
            words = [round(x * factor + (rand() - rand())) if x else 0 for x in values]
            if max(words) >= _SCALE or min(words) < -_SCALE:
                # Guard against wraparound even if the protection policy changes.
                clipped += sum(v >= _SCALE or v < -_SCALE for v in words)
                words = [min(_SCALE - 1, max(-_SCALE, v)) for v in words]
            # Windows partition the final file into exactly 96 contiguous bins.
            offset = 0
            while offset < n:
                k = (first + offset) * _BINS // frames
                end = min(n, ((k + 1) * frames + _BINS - 1) // _BINS - first)
                window = words[offset * 2:end * 2]
                peaks[k] = max(peaks[k], max(max(window), -min(window)) / _SCALE)
                offset = end
            wav.writeframesraw(_pack24(words))
    return peaks, clipped


def render(project, output, *, asset_root=None, cancel=None):
    """Render an approved new path without replacing files or editing sources.

    Pass a nonblocking predicate such as threading.Event.is_set to cancel.
    A truthy result raises RenderCancelled and discards this render's scratch
    files. Cancellation is cooperative: once the final check passes, the
    atomic link may commit and is never undone.
    """
    _check_cancel(cancel)
    project = validate_project(project)
    require_tracks(project)
    target = Path(output)
    if target.suffix.lower() != ".wav":
        raise ValueError("output must be a new .wav path")
    if os.path.lexists(target):
        raise FileExistsError("output already exists")
    frames = round(RATE * 240 * project["bars"] / project["bpm"])
    master = 10 ** (project["masterDb"] / 20)
    compressor = MasterCompressor() if project.get("masterComp") else None
    scratch = storage.check_render_space(target.parent, frames)
    with ExitStack() as stack:
        channels, tracks = zip(*_prepare(project, frames, stack, asset_root, cancel))
        _check_cancel(cancel)
        spool = stack.enter_context(tempfile.TemporaryFile(dir=scratch))
        peak, overloaded = _mix(channels, frames, spool, master, cancel, compressor)
        _check_cancel(cancel)
        protection = min(1., _CEILING / peak) if peak else 1.
        for track, channel in zip(tracks, channels):
            track["peakDb"] = _db(channel.peak)
        # Link a fully written same-directory temporary file to commit. A
        # competing writer cannot be overwritten between validation and commit.
        with tempfile.NamedTemporaryFile(dir=target.parent, prefix=".stillmix-") as tmp:
            peaks, clipped = _encode(spool, tmp, frames, master * protection, cancel)
            _check_cancel(cancel)
            tmp.flush()
            os.fsync(tmp.fileno())
            _check_cancel(cancel)
            os.link(tmp.name, target)
    report = {
        "sampleRate": RATE, "channels": 2, "bits": 24,
        "frames": frames, "duration": frames / RATE,
        "prePeakDb": _db(peak), "peakDb": _db(max(peaks)),
        "clippedSamples": clipped, "overSamples": overloaded,
        "reductionDb": max(0., -_db(protection)),
        "peaks": [round(x, 8) for x in peaks], "tracks": list(tracks),
    }
    if compressor is not None:
        report["masterCompReductionDb"] = round(compressor.max_reduction, 5)
    return report
