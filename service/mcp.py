"""One Stillmix workspace over MCP stdio. No HTTP token, network listener or shell."""
from __future__ import annotations

import argparse
import json
import os
import sys

from .project import Conflict, INTEGER_PARAMS, MASTER, TRACK, Store, check_revision, fields

VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
MAX_LINE = 64 * 1024


def object_schema(properties):
    return {"type": "object", "properties": properties, "required": list(properties),
            "additionalProperties": False}


def mixer_schema():
    props = {}
    for key, bounds in {**TRACK, **MASTER}.items():
        if bounds is bool:
            props[key] = {"type": "boolean"}
        else:
            props[key] = {"type": "integer" if key in INTEGER_PARAMS else "number",
                          "minimum": bounds[0], "maximum": bounds[1]}
    props["masterComp"]["description"] = (
        "Master only: enable or disable dynamic compression of the stereo mix. "
        "Absent means off. This is not a true-peak limiter.")
    props["bars"]["description"] = (
        "Master only: arrangement length in four-beat bars. Shortening the mix "
        "does not move WAV stems; placements beyond the new end are silent.")
    props["startFrame"]["description"] = (
        "WAV stems only: start position in integer frames on the 48000 Hz timeline. "
        "0 resets the position; an absent value on a track means zero.")
    props["trimInFrame"]["description"] = (
        "WAV only: inclusive source start in 48000 Hz frames, before the selected end. "
        "0 resets to the beginning. This does not move the stem on the timeline.")
    props["trimOutFrame"]["description"] = (
        "WAV only: exclusive source end in 48000 Hz frames, after trimInFrame and no later "
        "than the source length. 0 means EOF. Send both boundaries together to change the range.")
    for field, side in (("fadeInFrames", "first"), ("fadeOutFrames", "last")):
        props[field]["description"] = (
            f"WAV only: linear fade over the {side} N dry audio frames at 48000 Hz, "
            "limited to the placed length. Overlaps multiply. 0 disables the fade; "
            "an absent value on a track means zero.")
    return {"type": "object", "properties": props, "additionalProperties": False,
            "minProperties": 1}


def catalog(allow_edits, allow_render):
    revision = {"type": "integer", "minimum": 0, "maximum": 2**53 - 1,
                "description": "Current revision from inspect_project."}
    tools = {
        "inspect_project": ("Read the selected mix and revision. No WAV data or file paths.", {}),
    }
    if allow_edits:
        tools["set_mix"] = (
            "Save one approved adjustment. Tracks: gainDb, pan, mute, solo, lowDb, highDb, send. "
            "WAVs support timeline startFrame, fades (fadeInFrames, fadeOutFrames) and source "
            "[trimInFrame, trimOutFrame), all at 48000 frames/s. Absent frame controls mean 0. "
            "For trackId master use only masterDb, masterComp, bars or bpm. Refresh on conflict.",
            {"revision": revision, "trackId": {"type": "string", "pattern": "^[A-Za-z0-9_-]{1,64}$"},
             "changes": mixer_schema()})
    if allow_render:
        tools["render_mix"] = (
            "Create a new local WAV in Previews/ or Exports/ for this revision. No overwrite.",
            {"revision": revision, "kind": {"type": "string", "enum": ["preview", "export"]}})
    return {key: {"name": key, "description": desc, "inputSchema": object_schema(props),
                  "annotations": {"readOnlyHint": key == "inspect_project",
                                  "destructiveHint": key == "set_mix",
                                  "idempotentHint": key == "inspect_project",
                                  "openWorldHint": False}}
            for key, (desc, props) in tools.items()}


def public(snapshot):
    project = {**snapshot.project}
    project["tracks"] = [{k: v for k, v in t.items() if k != "file"} for t in project["tracks"]]
    return {"revision": snapshot.revision, "project": project}


class Server:
    def __init__(self, store, *, allow_edits=False, allow_render=False):
        self.store = store
        self.tools = catalog(allow_edits, allow_render)
        self.version = None
        self.ready = False

    def call(self, name, args):
        # Only dispatch a name enabled by flags. No method is selected by attribute lookup.
        if name not in self.tools:
            raise ValueError("Tool unavailable")
        if name == "inspect_project":
            fields(args)
            return public(self.store.read())
        if name == "set_mix":
            return public(self.store.edit("mix", args))
        fields(args, "revision", "kind")
        check_revision(args["revision"])
        kind = args["kind"]
        if kind not in ("preview", "export"):
            raise ValueError("Choose preview or export")
        snap = self.store.read(args["revision"])
        output, report = self.store.bounce(kind, snap)
        return {"revision": snap.revision, "kind": kind, "report": report,
                "relativePath": output.relative_to(self.store.root).as_posix()}

    def handle(self, request):
        ident = request.get("id") if isinstance(request, dict) else None
        if type(ident) not in (str, int):
            if isinstance(request, dict) and "id" not in request:
                if (self.version and request.get("jsonrpc") == "2.0"
                        and request.get("method") == "notifications/initialized"):
                    self.ready = True
                return None  # Never run tools or reply to notifications.
            return rpc_error(None, -32600, "Invalid request ID")
        if request.get("jsonrpc") != "2.0" or not isinstance(request.get("method"), str):
            return rpc_error(ident, -32600, "Invalid JSON-RPC request")
        method = request["method"]
        params = request.get("params", {})
        if not isinstance(params, dict):
            return rpc_error(ident, -32602, "Expected named parameters")
        if method == "ping":
            result = {}
        elif method == "initialize":
            if self.version or not isinstance(params.get("protocolVersion"), str):
                return rpc_error(ident, -32602, "Expected one initialization with a protocolVersion")
            client = params["protocolVersion"]
            self.version = client if client in VERSIONS else VERSIONS[0]
            result = {"protocolVersion": self.version, "capabilities": {"tools": {"listChanged": False}},
                      "serverInfo": {"name": "stillmix", "version": "0.1.18"}}
        elif not self.ready:
            return rpc_error(ident, -32002, "Initialize first")
        elif method == "tools/list":
            if params.get("cursor"):
                return rpc_error(ident, -32602, "No cursor available")
            result = {"tools": list(self.tools.values())}
        elif method == "tools/call":
            name = params.get("name")
            if not isinstance(name, str) or name not in self.tools:
                return rpc_error(ident, -32602, "Unknown or disabled tool")
            try:
                data = self.call(name, params.get("arguments", {}))
                result = {"content": [{"type": "text", "text": json.dumps(data, allow_nan=False)}],
                          "isError": False}
                if self.version >= "2025-06-18":
                    result["structuredContent"] = data
            except (ValueError, OSError) as exc:
                message = str(exc) if isinstance(exc, ValueError) else "Check the project and local WAV files"
                if isinstance(exc, Conflict):
                    message = "Conflict: " + message
                result = {"content": [{"type": "text", "text": message}], "isError": True}
        else:
            return rpc_error(ident, -32601, "Method not found")
        return {"jsonrpc": "2.0", "id": ident, "result": result}


def rpc_error(ident, code, message):
    return {"jsonrpc": "2.0", "id": ident, "error": {"code": code, "message": message}}


def run(server, source, sink):
    while True:
        line = source.readline(MAX_LINE + 1)
        if not line:
            return
        if len(line) > MAX_LINE:
            while line and not line.endswith(b"\n"):
                line = source.readline(MAX_LINE + 1)
            response = rpc_error(None, -32600, "Message exceeds 64 KiB")
        else:
            try:
                request = json.loads(line.decode("utf-8"))
            except (ValueError, RecursionError):
                response = rpc_error(None, -32700, "Parse error")
            else:
                response = server.handle(request)
        if response is not None:
            sink.write(json.dumps(response, allow_nan=False).encode("utf-8") + b"\n")
            sink.flush()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-dir", required=True, help="Existing workspace initialized by Stillmix")
    parser.add_argument("--allow-edits", action="store_true", help="Expose set_mix")
    parser.add_argument("--allow-render", action="store_true", help="Expose render_mix; writes WAV files")
    opts = parser.parse_args()
    os.umask(0o077)
    try:
        store = Store(opts.project_dir)
    except (ValueError, OSError):
        parser.error("Choose one existing Stillmix workspace. Open it in the app first.")
    server = Server(store, allow_edits=opts.allow_edits, allow_render=opts.allow_render)
    run(server, sys.stdin.buffer, sys.stdout.buffer)


if __name__ == "__main__":
    main()
