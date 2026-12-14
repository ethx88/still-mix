"""Create a reproducible source-only archive from Stillmix's project directories."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import argparse
import hashlib
import json
import re

ROOT = Path(__file__).resolve().parents[1]
DIRS = ("UI","engine","service","agent","tests","docs","scripts")
TOP = (".gitignore","README.md","SPEC-interfaces.md")
SKIP = {".git",".nsh",".DS_Store","node_modules","connection.ts","fixture-marker.ts","__pycache__",
        ".venv",".env","local-projects","dist","build"}
TYPES = {".md",".txt",".tsx",".ts",".mjs",".js",".json",".toml",".py",".sh",".command",
         ".svg",".yaml",".yml",".lock"}
SECRET = re.compile(rb"(?:-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|"
                    rb"gh[pousr]_[A-Za-z0-9]{25,}|sk-proj-[A-Za-z0-9_-]{25,})")

def package(dest):
    version = json.loads((ROOT/"UI/nsh.json").read_text(encoding="utf-8"))["version"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.]+)?", version):
        raise ValueError("Invalid manifest version.")
    entries = []
    paths = [ROOT/name for name in TOP if (ROOT/name).is_file()]
    for name in DIRS:
        paths += [f for f in (ROOT/name).rglob("*") if f.is_file()]
    for f in sorted(set(paths)):
        rel = f.relative_to(ROOT)
        if f.is_symlink() or any(part in SKIP or part.startswith(".env") for part in rel.parts):
            continue
        if f.name not in TOP and f.suffix not in TYPES:
            continue
        data = f.read_bytes()
        if len(data)>2_000_000 or SECRET.search(data):
            raise ValueError(f"Unexpected source content: {rel}")
        entries.append((rel, data, f.stat().st_mode))
    paths = {str(path) for path,_,_ in entries}
    required = ("README.md","UI/nsh.json","UI/main.tsx","UI/project-docs.ts","docs/PRD.md",
                "docs/JOURNAL.md","docs/TASKS.md","scripts/session.py",
                "service/httpd.py","service/mcp.py","agent/skills/stillmix/SKILL.md")
    if not paths.issuperset(required):
        raise ValueError(f"Incomplete source snapshot: {sorted(set(required)-paths)}")
    with ZipFile(dest, "x", compression=ZIP_DEFLATED, compresslevel=8) as archive:
        for rel,data,mode in entries:
            z = ZipInfo(f"Stillmix-{version}/{rel.as_posix()}", (2026,12,14,0,0,0))
            z.compress_type = ZIP_DEFLATED
            z.create_system = 3
            z.external_attr = ((mode & 0o777) | 0o100000) << 16
            archive.writestr(z,data)
    with ZipFile(dest) as archive:
        assert archive.testzip() is None
        assert len(archive.namelist()) == len(entries)
    print(json.dumps({"name":dest.name,"version":version,"files":len(entries),
                      "bytes":dest.stat().st_size,"sha256":hashlib.sha256(dest.read_bytes()).hexdigest()}))

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output",type=Path)
    args=parser.parse_args()
    if args.output.suffix.lower()!=".zip":
        parser.error("Output must end in .zip")
    package(args.output)
