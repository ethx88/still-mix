"""Refresh the local NSH documents bundle from three canonical Markdown files."""
from pathlib import Path
import argparse
import json

ROOT = Path(__file__).resolve().parents[1]
DOCS = (("prd", "PRD", "PRD.md"), ("journal", "Nhật ký", "JOURNAL.md"),
        ("tasks", "Công việc", "TASKS.md"))

def build():
    docs = [{"id": k, "title": title, "body": (ROOT/"docs"/path).read_text(encoding="utf-8").strip()}
            for k, title, path in DOCS]
    return "// Generated from docs/ by scripts/sync_docs.py. Do not edit by hand.\n" + \
        "export const projectDocuments = " + json.dumps(docs, ensure_ascii=False, indent=2) + ";\n"

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--check", action="store_true")
    args = p.parse_args()
    dest = ROOT / "UI" / "project-docs.ts"
    contents = build()
    if args.check:
        if dest.read_text(encoding="utf-8") != contents:
            raise SystemExit("Run python3 scripts/sync_docs.py to refresh NSH documents.")
    else:
        dest.write_text(contents, encoding="utf-8")
