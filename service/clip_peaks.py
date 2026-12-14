"""Display-only overview of one local WAV, separate from the mixer."""
from __future__ import annotations

from dataclasses import dataclass
import os
import stat

from engine import pcm
from engine.mixer import RenderCancelled
from engine.project import RATE
from engine.resample import frame_count
from .project import Conflict, identity

MAX_SECONDS = 16


@dataclass(frozen=True)
class Selection:
    track_id: str
    asset: tuple
    first: int
    stop: int | None
    room: int

    def placed(self, available):
        return min(self.room, (available if self.stop is None else min(available, self.stop)) - self.first)


@dataclass(frozen=True)
class Peaks:
    source: Selection
    available: int
    frames: int
    bins: tuple

    def matches(self, item):
        return (item is not None and item.asset == self.source.asset
                and item.first == self.source.first and item.placed(self.available) == self.frames)

    def wire(self, item):
        return {"id": item.track_id, "frames": self.frames, "bins": self.bins}


def select(snap, track_id):
    project = snap.project
    total = round(RATE * 240 * project["bars"] / project["bpm"])
    solo = any(track["solo"] for track in project["tracks"])
    tracks = (track for track in project["tracks"] if track["instrument"] == "wav")
    for track, asset in zip(tracks, snap.assets, strict=True):
        if track["id"] == track_id and not track["mute"] and (not solo or track["solo"]):
            return Selection(track_id, asset, track.get("trimInFrame", 0),
                             track.get("trimOutFrame"), total - track.get("startFrame", 0))
    return None


def read(root, item, cancelled):
    if len(item.asset) != 6 or item.room <= 0:
        return None

    def check(info):
        if cancelled():
            raise RenderCancelled("Đã dừng đọc dạng sóng.")
        if (identity(info) != item.asset[1:] or not stat.S_ISREG(info.st_mode)
                or info.st_nlink != 1):
            raise Conflict("Nguồn WAV đã thay đổi.")

    with pcm.open_wav("Inputs/" + item.asset[0], asset_root=root, header_guard=check) as (stream, info):
        source_rate = info["sampleRate"]
        channels, bits = info["channels"], info["bits"]
        available = frame_count(info["frames"], source_rate)
        placed = item.placed(available)
        if not 0 < placed <= RATE * MAX_SECONDS:
            return None
        count = min(96, placed)

        def boundary(index):
            # Half-open timeline bins; sample centers at/after a boundary use the next bin.
            elapsed = (index * placed + count - 1) // count
            return min(info["frames"], frame_count(item.first + elapsed, RATE, source_rate))

        cursor = boundary(0)
        stream.seek(cursor * channels * (bits // 8), os.SEEK_CUR)
        bins = []
        for index in range(1, count + 1):
            end = boundary(index)
            if end <= cursor:
                # Coarse display cannot resolve a fractional-native-frame bin.
                return None
            peak = 0.
            while cursor < end:
                if cancelled():
                    raise RenderCancelled("Đã dừng đọc dạng sóng.")
                size = min(end - cursor, 4096)
                values = pcm.samples(stream, channels, bits, size)
                peak = max(peak, max(values), -min(values))
                cursor += size
            bins.append(peak)
        check(os.fstat(stream.fileno()))
        return Peaks(item, available, placed, tuple(bins))
