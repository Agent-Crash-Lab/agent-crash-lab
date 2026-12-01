"""Bundle the interactive HBM sample replay, including Three.js, for offline viewing."""

import argparse
import re
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "frontend/dist"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    entry = """
import {mountWheel} from './wheel.js';
import recordings from './hbm-recordings.json';
mountWheel(document.getElementById('wheel'), {domain:'hbm', recordings});
"""
    with tempfile.TemporaryDirectory() as directory:
        bundle = Path(directory) / "replay.js"
        subprocess.run(
            [
                "npm",
                "exec",
                "--yes",
                "--package=esbuild@0.25.12",
                "--",
                "esbuild",
                "--bundle",
                "--minify",
                "--format=iife",
                "--legal-comments=inline",
                "--sourcefile=replay-entry.js",
                f"--outfile={bundle}",
            ],
            cwd=DIST,
            input=entry,
            text=True,
            check=True,
        )
        html = (DIST / "hbm.html").read_text()
        css = "\n".join((DIST / name).read_text() for name in ("wheel.css", "hbm.css", "hbm-inspection.css"))
        html = re.sub(r'<link rel="stylesheet"[^>]+>', "", html)
        html = html.replace("</head>", f"<style>{css}</style></head>")
        script = bundle.read_text().replace("</script", r"<\/script")
        html = re.sub(
            r'<script type="module">.*?</script>',
            lambda _: f"<script>{script}</script>",
            html,
            flags=re.DOTALL,
        )
        args.output.parent.mkdir(exist_ok=True, parents=True)
        args.output.write_text("\n".join(line.rstrip() for line in html.split("\n")), encoding="utf-8")


if __name__ == "__main__":
    main()
