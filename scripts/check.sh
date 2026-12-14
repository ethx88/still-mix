#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
python3 -B scripts/sync_docs.py --check
python3 -B -m unittest discover -s tests -p '*test*.py'
python3 -B tests/check-desktop-bridge.py
python3 -B scripts/check_ui.py "$@"
