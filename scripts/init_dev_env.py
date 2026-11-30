"""Prepare first-run development credentials, keeping any existing .env intact."""

import os
import secrets
import tempfile
from pathlib import Path


def main():
    root = Path(__file__).resolve().parents[1]
    dest = root / ".env"
    if dest.exists():
        return
    template = (root / ".env.example").read_text()
    content = template.replace(
        "INTERNAL_API_TOKEN=\n", f"INTERNAL_API_TOKEN={secrets.token_hex(32)}\n"
    )
    with tempfile.NamedTemporaryFile("w", dir=root, delete=False) as tmp:
        tmp.write(content)
    try:
        os.link(tmp.name, dest)
    except FileExistsError:
        pass
    finally:
        Path(tmp.name).unlink()


if __name__ == "__main__":
    main()
