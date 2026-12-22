"""Run a real NSH build and mock/live headless editor tests with a disposable session."""
import argparse
import math
import struct
import wave
from pathlib import Path
import secrets
import shutil
import subprocess as sp
import tempfile

from session import ROOT, await_port, require_nsh, stage_ui, start_service, stop
from check_keyboard_hold import browser_path, check as check_held_keyboard


def check(*, build_only, browser=None):
    try:
        nsh = require_nsh()
    except RuntimeError as exc:
        raise SystemExit(str(exc)) from exc
    with tempfile.TemporaryDirectory(prefix="Stillmix-test-") as folder:
        temp = Path(folder)
        run_stage(nsh, temp / "demo", ("arrangement-geometry.test.tsx", "arrangement.test.tsx", "drag-geometry.test.tsx", "clip-drag.test.tsx",
                   "trim-geometry.test.tsx", "clip-trim.test.tsx",
                   "clip-wave.test.tsx", "clip-peaks-session.test.tsx", "wave-lane.test.tsx", "seek-window.test.tsx", "arrangement-view.test.tsx", "clip-fade.test.tsx", "export-range.test.tsx",
                   "mixer.test.tsx", "live.test.tsx"), build_only=build_only,
                  web_tests=("placement-keyboard.test.tsx", "fader-routing.test.tsx"), browser=browser)
        if not build_only:
            # A real local bridge holds each acknowledgment until the test
            # has inspected the busy slider and tried an extra key.
            held = temp / "held-keyboard"
            held.mkdir()
            check_held_keyboard(nsh, browser_path(browser), held)
            run_stage(nsh, temp / "empty", ("blank.test.tsx",), new_empty=True)
            run_stage(nsh, temp / "zoom", ("zoom-live.test.tsx",), new_empty=True)
    print("NSH checks complete; native device playback and Mac app launch not tested.")


def run_stage(nsh, work, tests, *, build_only=False, new_empty=False, web_tests=(), browser=None):
    work.mkdir()
    project = work / "synthetic-project"
    if new_empty:
        inputs=project/"Inputs"
        inputs.mkdir(parents=True)
        with wave.open(str(inputs/"Stem.wav"),"wb") as out:
            rate=48000
            out.setparams((1,2,rate,rate//5,"NONE","not compressed"))
            out.writeframes(b"".join(struct.pack("<h",round(12000*math.sin(
                2*math.pi*440*i/rate))) for i in range(rate//5)))
        shutil.copyfile(inputs/"Stem.wav", inputs/"Second.wav")
    token = secrets.token_hex(32)
    service = start_service(project, token, new_empty=new_empty)
    try:
        port = await_port(service)
        ui = stage_ui(ROOT, work, port, token, tests=True)
        (ui/'fixture-marker.ts').write_text('export const synthetic = true;\n', encoding='utf-8')
        if not new_empty:
            sp.run([nsh,"build",".","--release","-o",str(work/"bundle")],
                   cwd=ui,check=True,timeout=120)
        if not build_only:
            for test in (*tests,*web_tests):
                if not (ui/test).is_file():
                    raise RuntimeError("Missing shipped NSH test: " + test)
                options = []
                if test in web_tests:
                    # The Web emulation in the 0.10 headless engine cannot
                    # exercise hardware key-up after a taken slider binding.
                    options = ["--target", "web"]
                    if browser:
                        options += ["--browser", str(browser)]
                sp.run([nsh,"test","--release",*options,test],cwd=ui,check=True,timeout=120)
    finally:
        stop(service)


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build-only",action="store_true")
    parser.add_argument("--browser", type=str, help="Chrome, Chromium or Edge for NSH Web keyboard tests.")
    opts=parser.parse_args()
    check(build_only=opts.build_only, browser=opts.browser)
