"""MCP entry point for clients without a working-directory setting. Use python3 -IB."""
from pathlib import Path
import sys

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from service.mcp import main
    main()
