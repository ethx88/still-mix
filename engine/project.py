"""Stillmix v1: JSON project model. Validation never mutates the request."""
import math
from pathlib import PurePosixPath
import re

RATE = 48_000
MAX_BARS = 64
MAX_FRAMES = MAX_BARS * 4 * RATE  # Four beats per bar at the 60 BPM minimum.
MAX_TRIM_FRAME = RATE * 180  # Absolute boundary on the 48 kHz source clock.
MAX_FADE_FRAMES = RATE  # At most one second per WAV edge.
MAX_START_FRAME = MAX_FRAMES - 1
SYNTHS = ("guitar", "piano", "drums", "bass")


def _label(value, key):
    if (not isinstance(value, str) or not 1 <= len(value) <= 96 or not value.strip()
            or any(not c.isprintable() for c in value)):
        raise ValueError(f"{key} must be a nonempty printable label (max 96 characters)")
    return value


def _in_range(value, key, lo, hi, integer=False):
    if (type(value) not in ((int,) if integer else (int, float))
            or not lo <= value <= hi or not math.isfinite(value)):
        raise ValueError(f"{key} must be {'an integer' if integer else 'a number'} in [{lo}, {hi}]")
    return value


def _flag(value, key):
    if type(value) is not bool:
        raise ValueError(f"{key} must be true or false")
    return value


def path_parts(file):
    if (not isinstance(file, str) or not 1 <= len(file) <= 512
            or not file.isprintable() or not file.lower().endswith(".wav")
            or ":" in file or "\\" in file
            or any(not part or part.startswith(".") for part in file.split("/"))):
        raise ValueError("file must be a relative .wav path without hidden or dot components")
    return PurePosixPath(file).parts


def validate_project(project):
    """Check structure and ranges; opening the WAV sources belongs to render()."""
    allowed = {"name", "bpm", "bars", "masterDb", "masterComp", "tracks"}
    if not isinstance(project, dict) or project.keys() - allowed:
        raise ValueError("expected a project object with supported fields")
    tracks = project.get("tracks")
    if not isinstance(tracks, list) or len(tracks) > 16:
        raise ValueError("a project must have a list of 0..16 tracks")
    result = {
        "name": _label(project.get("name"), "name"),
        "bpm": _in_range(project.get("bpm", 96), "bpm", 60, 200, True),
        "bars": _in_range(project.get("bars", 4), "bars", 1, MAX_BARS, True),
        "masterDb": _in_range(project.get("masterDb", -3), "masterDb", -60, 12),
        "tracks": [],
    }
    if _flag(project.get("masterComp", False), "masterComp"):
        result["masterComp"] = True  # Retain the legacy shape when bypassed.
    ids = {"master"}  # Reserved for the service/API master fader.
    for source in tracks:
        fields = {"id", "name", "instrument", "gainDb", "pan", "mute", "solo",
                  "lowDb", "highDb", "send", "file", "startFrame", "fadeInFrames", "fadeOutFrames",
                  "trimInFrame", "trimOutFrame"}
        if not isinstance(source, dict) or source.keys() - fields:
            raise ValueError("expected a track object with supported fields")
        key = source.get("id")
        if (not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", key)
                or key in ids):
            raise ValueError("each id must be unique, not master, 1..64 letters/digits, - or _")
        ids.add(key)
        instrument = source.get("instrument")
        if instrument not in (*SYNTHS, "wav"):
            raise ValueError("unrecognized instrument")
        track = {
            "id": key, "name": _label(source.get("name", key), "track name"),
            "instrument": instrument,
            "gainDb": _in_range(source.get("gainDb", 0), "gainDb", -60, 12),
            "pan": _in_range(source.get("pan", 0), "pan", -1, 1),
            "mute": _flag(source.get("mute", False), "mute"),
            "solo": _flag(source.get("solo", False), "solo"),
            "lowDb": _in_range(source.get("lowDb", 0), "lowDb", -12, 12),
            "highDb": _in_range(source.get("highDb", 0), "highDb", -12, 12),
            "send": _in_range(source.get("send", 0), "send", 0, 1),
        }
        if instrument == "wav":
            path_parts(source.get("file"))
            track["file"] = source["file"]
            for field, limit in (("startFrame", MAX_START_FRAME), ("fadeInFrames", MAX_FADE_FRAMES),
                                 ("fadeOutFrames", MAX_FADE_FRAMES), ("trimInFrame", MAX_TRIM_FRAME),
                                 ("trimOutFrame", MAX_TRIM_FRAME)):
                value = _in_range(source.get(field, 0), field, 0, limit, True)
                if value:  # Keep legacy projects canonical, including after reset.
                    track[field] = value
            # The selected source range is [in, out). Absent out means EOF.
            if "trimOutFrame" in track and track["trimOutFrame"] <= track.get("trimInFrame", 0):
                raise ValueError("trimOutFrame must exceed trimInFrame or be zero for EOF")
        elif {"file", "startFrame", "fadeInFrames", "fadeOutFrames",
              "trimInFrame", "trimOutFrame"}.intersection(source):
            raise ValueError("only a wav instrument accepts file, startFrame, fades or trims")
        result["tracks"].append(track)
    return result


def require_tracks(project):
    """An empty list is editable; it is not an audio mix."""
    if not project["tracks"]:
        raise ValueError("Dự án đang trống. Hãy thêm một tệp WAV trước khi dựng thử hoặc xuất.")


def demo_project():
    """A fresh, editable arrangement. All sounds are generated locally."""
    return validate_project({
        "name": "Afterglow", "bpm": 96, "bars": 4, "masterDb": -3,
        "tracks": [
            {"id": "guitar", "name": "Guitar", "instrument": "guitar",
             "gainDb": -4, "pan": -0.32, "send": 0.22},
            {"id": "piano", "name": "Piano", "instrument": "piano",
             "gainDb": -5, "pan": 0.28, "send": 0.32},
            {"id": "drums", "name": "Drums", "instrument": "drums", "gainDb": -3},
            {"id": "bass", "name": "Bass", "instrument": "bass", "gainDb": -5},
        ],
    })
