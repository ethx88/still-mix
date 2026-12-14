"""Run a real NSH build and mock/live headless editor tests with a disposable session."""
import argparse
from pathlib import Path
import secrets
import shutil
import subprocess as sp
import tempfile

from session import ROOT, await_port, stage_ui, start_service, stop


def check(*, build_only):
    nsh = shutil.which("nsh")
    if not nsh:
        raise SystemExit("Native Shell 0.9.x not found on PATH.")
    with tempfile.TemporaryDirectory(prefix="Stillmix-test-") as folder:
        temp = Path(folder)
        token = secrets.token_hex(32)
        service = start_service(temp / "synthetic-project", token)
        try:
            port = await_port(service)
            ui = stage_ui(ROOT, temp, port, token, tests=True)
            (ui/'fixture-marker.ts').write_text('export const synthetic = true;\n', encoding='utf-8')
            sp.run([nsh,"build",".","--release","-o",str(temp/"bundle")],
                   cwd=ui,check=True,timeout=120)
            if not build_only:
                for test in ("mixer.test.tsx", "live.test.tsx"):
                    if not (ui/test).is_file():
                        raise RuntimeError("Missing shipped NSH test: " + test)
                    sp.run([nsh,"test","--release",test],cwd=ui,check=True,timeout=120)
        finally:
            stop(service)
    print("NSH headless checks complete; native device playback and Mac app launch not tested.")


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build-only",action="store_true")
    opts=parser.parse_args()
    check(build_only=opts.build_only)
