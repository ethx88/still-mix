"""Advisory clip warnings for the desktop session. No PCM decode or persistent state."""
from __future__ import annotations

import stat

from engine import pcm
from engine.mixer import RenderCancelled
from engine.project import RATE
from engine.resample import frame_count
from .project import identity


class _Stale(Exception):
    pass


def _length(root, asset):
    # The key comes from Store._assets, never from an HTTP argument.
    if asset[1] is None:
        return None

    def verify(info):
        if identity(info) != asset[1:]:
            raise _Stale
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError("Expected a single-link regular stem")

    with pcm.open_wav("Inputs/" + asset[0], asset_root=root, header_guard=verify) as (_, info):
        return frame_count(info["frames"], info["sampleRate"])


class ClipPreflight:
    """Up to 16 converted lengths, keyed by file name and five stat fields.

    Call under the session lock immediately after a normal snapshot refresh.
    Only a cache miss needs a second snapshot read after header inspection.
    """
    def __init__(self):
        self.lengths = {}

    def warnings(self, store, snap, cancel):
        """Both lists derive from one verified snapshot, or neither is known."""
        # Prune removed/replaced assets without losing unchanged entries on mix edits.
        if not snap.assets:
            self.lengths.clear()
            return [], []
        current = {key: self.lengths[key] for key in snap.assets if key in self.lengths}
        project = snap.project
        frames = round(RATE * 240 * project["bars"] / project["bpm"])
        solo = any(t["solo"] for t in project["tracks"])
        stems = (t for t in project["tracks"] if t["instrument"] == "wav")
        rows, empty_trims = [], []
        dirty = unknown = False
        for track, key in zip(stems, snap.assets, strict=True):
            if track["mute"] or (solo and not track["solo"]):
                continue
            if key not in current:
                if cancel():
                    return None
                dirty = True
                try:
                    current[key] = _length(store.root, key)
                except _Stale:
                    self.lengths = {}
                    return None
                except (OSError, ValueError):
                    # Stable malformed or unavailable file: unknown, never "all clear".
                    current[key] = None
            end = current[key]
            if end is None:
                unknown = True
                continue
            first = track.get("trimInFrame", 0)
            length = min(end, track.get("trimOutFrame", end)) - first
            room = frames - track.get("startFrame", 0)
            # A source can shorten outside the app without changing the saved
            # trim. This is not silence detection: even one retained frame counts.
            if room > 0 and 0 < end <= first:
                empty_trims.append({"id": track["id"], "sourceFrames48": end})
            # Fully off-song placements have their own warning. Only the excess
            # of the user's retained span is a partial clip tail.
            if 0 < room < length:
                rows.append({"id": track["id"], "frames": length - room})
        if dirty:
            try:
                # Recheck the entire set: another file or the project may have
                # changed while we parsed the last stem. Never publish a mixed view.
                if store.read(cancel=cancel) != snap:
                    raise _Stale
            except (_Stale, OSError, ValueError, RenderCancelled):
                self.lengths = {}
                return None
        # Never cache an unverified or mixed snapshot.
        self.lengths = current
        return None if unknown else (rows, empty_trims)
