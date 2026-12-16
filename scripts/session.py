"""Stage a private NSH session; no dev web server or application credentials shipped."""
import argparse
import json
import os
from pathlib import Path
import plistlib
import platform
import re
import secrets
import selectors
import shutil
import signal
import subprocess as sp
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]


def stage_ui(root, work, port, token, *, tests=False):
    if not 1 <= port <= 65535 or not re.fullmatch(r"[a-f0-9]{64}", token):
        raise ValueError("Invalid loopback session.")
    ui = work / "UI"
    ignore = [".nsh", "__pycache__", "node_modules", "connection.ts", "fixture-marker.ts", ".DS_Store"]
    if not tests:
        ignore += ["*.test.*", "*-fixture.*"]
    shutil.copytree(root / "UI", ui, ignore=shutil.ignore_patterns(*ignore))
    path = ui / "connection.ts"
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as file:
        file.write(f"export const bridgePort = {port};\nexport const bridgeToken = {json.dumps(token)};\n")
    manifest = ui / "nsh.json"
    body = json.loads(manifest.read_text(encoding="utf-8"))
    capability = body.setdefault("capabilities", {}).setdefault("network", {})
    # Permit network access only to this session's loopback server.
    capability["http"] = [
        {"schemes":["http"],"host":"127.0.0.1","port":port,
         "methods":["GET","POST"],"pathPrefix":"/api/"},
        {"schemes":["http"],"host":"127.0.0.1","port":port,
         "methods":["GET","HEAD"],"pathPrefix":"/media/"},
    ]
    plist = body.setdefault("macos", {}).setdefault("infoPlist", {})
    plist["LSMinimumSystemVersion"] = "15.0"
    ats = plist.setdefault("NSAppTransportSecurity", {})
    if ats.get("NSAllowsArbitraryLoads"):
        raise RuntimeError("Refusing to disable App Transport Security.")
    ats["NSAllowsLocalNetworking"] = True
    manifest.write_text(json.dumps(body, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
    return ui


def await_port(service):
    deadline = time.monotonic() + 15
    buf = bytearray()
    with selectors.DefaultSelector() as selector:
        selector.register(service.stdout, selectors.EVENT_READ)
        while time.monotonic() < deadline:
            if service.poll() is not None:
                break
            if not selector.select(.2):
                continue
            chunk = os.read(service.stdout.fileno(), 512)
            if not chunk:
                break
            buf.extend(chunk)
            if b"\n" in buf:
                try:
                    value = json.loads(buf.split(b"\n", 1)[0])
                    port = value.get("port")
                except (ValueError, AttributeError):
                    break
                if type(port) is int and 1 <= port <= 65535:
                    return port
                break
            if len(buf) > 4096:
                break
    raise RuntimeError("Không khởi động được dịch vụ Stillmix trên máy này.")


def start_service(project, token, *, new_empty=False):
    env = dict(os.environ, STILLMIX_TOKEN=token, PYTHONDONTWRITEBYTECODE="1")
    args = [sys.executable, "-B", "-m", "service.httpd", "--project-dir", str(project), "--port", "0"]
    if new_empty:
        args.append("--new-empty")
    return sp.Popen(args,
                    cwd=ROOT, env=env, stdin=sp.DEVNULL, stdout=sp.PIPE)


def stop(process):
    if process is None:
        return
    try:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except sp.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
    finally:
        for stream in (process.stdin, process.stdout, process.stderr):
            if stream is not None:
                stream.close()


def interrupt(_signal, _frame):
    raise KeyboardInterrupt


def require_nsh():
    nsh = shutil.which("nsh")
    if not nsh:
        raise RuntimeError("Cần CLI Native Shell của Longbridge (NSH 0.10.x) trong PATH.")
    version = sp.check_output([nsh, "--version"], text=True).strip()
    if not re.fullmatch(r"nsh 0\.10\.\d+(?: \([0-9a-f]{7,40}\))?", version):
        raise RuntimeError("Cần Native Shell 0.10.x bản ổn định.")
    return nsh


def macos_package_command(nsh, out):
    # NSH 0.10 leaves the app unsigned by default. The local session
    # keeps the ad-hoc signing that earlier NSH did automatically.
    return [nsh, "package", ".", "--target", "macos", "--name", "Stillmix",
            "--id", "com.stillmix.studio", "--sign", "-", "-o", str(out)]


def launch(project, *, build_only=False, new_empty=False):
    if new_empty and (build_only or project is None):
        raise ValueError("--new-empty needs an explicit project directory and cannot build headless.")
    nsh = require_nsh()
    if not build_only:
        major = platform.mac_ver()[0].split(".")[0]
        if sys.platform != "darwin" or not major.isdigit() or int(major) < 15:
            raise RuntimeError("Bản giao diện nhắm macOS 15+. Trên Linux dùng --headless-build hoặc scripts/check.sh.")

    os.umask(0o077)
    signal.signal(signal.SIGTERM, interrupt)
    token = secrets.token_hex(32)
    with tempfile.TemporaryDirectory(prefix="Stillmix-") as folder:
        tmp = Path(folder)
        service = app = None
        try:
            service = start_service(tmp / "synthetic-build" if build_only else project, token, new_empty=new_empty)
            port = await_port(service)
            ui = stage_ui(ROOT, tmp, port, token)
            if build_only:
                sp.run([nsh, "build", ".", "--release", "-o", str(tmp/"built")], cwd=ui, check=True)
                return
            out = tmp / "product"
            # Never run a hot reload server with an app session token.
            sp.run(macos_package_command(nsh, out), cwd=ui, check=True)
            info = out/"Stillmix.app"/"Contents"/"Info.plist"
            metadata = plistlib.loads(info.read_bytes())
            binary = info.parent/"MacOS"/metadata["CFBundleExecutable"]
            if not binary.is_file():
                raise RuntimeError("Không tìm thấy ứng dụng NSH sau khi đóng gói.")
            app = sp.Popen([str(binary)], cwd=tmp, stdin=sp.DEVNULL)
            while app.poll() is None:
                if service.poll() is not None:
                    raise RuntimeError("Dịch vụ Stillmix đã đóng trước giao diện.")
                time.sleep(.2)
            if app.returncode:
                raise RuntimeError("Giao diện Stillmix đóng bất thường.")
        finally:
            stop(app)
            stop(service)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--project-dir", type=Path)
    cli.add_argument("--new-empty", action="store_true", help="Initialize a blank project in an explicitly chosen unused workspace.")
    cli.add_argument("--headless-build", action="store_true", help="Build NSH bytecode only; does not launch macOS UI.")
    args = cli.parse_args()
    if args.new_empty and (args.project_dir is None or args.headless_build):
        cli.error("--new-empty requires --project-dir and cannot be combined with --headless-build")
    selected = (args.project_dir or Path.home()/"Music"/"Stillmix"/"Demo").expanduser()
    try:
        launch(selected.absolute() if args.new_empty else selected.resolve(),
               build_only=args.headless_build, new_empty=args.new_empty)
    except KeyboardInterrupt:
        raise SystemExit(130)
    except (OSError, ValueError, RuntimeError, sp.CalledProcessError) as exc:
        print(str(exc), file=sys.stderr)
        raise SystemExit(1)
