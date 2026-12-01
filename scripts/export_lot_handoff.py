"""Generate the signed-in console's example trace and its portable, read-only replay."""

import argparse
import base64
import json
import re
import subprocess
from pathlib import Path

from harness.lot_handoff import run_suite

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "frontend/dist"
FIXTURE = DIST / "lot-handoff-example.json"
DEFAULT_HTML = ROOT / "docs/demo/Lot-Handoff-Acceptance.html"


def build_html(fixture):
    scene_images = {}
    for name in ("inspection", "cell"):
        asset = (DIST / f"lot-handoff-{name}.webp").read_bytes()
        scene_images[name] = "data:image/webp;base64," + base64.b64encode(asset).decode("ascii")

    bundled = subprocess.run(
        ["npm", "exec", "--yes", "--package=esbuild@0.25.12", "--", "esbuild",
         "lot-handoff.js", "--bundle", "--minify", "--format=iife", "--log-level=error"],
        cwd=DIST, check=True, capture_output=True, text=True,
    ).stdout
    html = (DIST / "lot-handoff.html").read_text(encoding="utf-8")
    css = (DIST / "lot-handoff.css").read_text(encoding="utf-8")
    # JSON and JavaScript live inside raw-text HTML elements in the offline copy.
    fixture_tag = '<script type="application/json" id="lot-handoff-fixture">' + fixture.replace("<", "\\u003c") + "</script>"
    module_pattern = r'<script\b[^>]*src=["\'](?:\./)?lot-handoff\.js(?:\?[^"\']*)?["\'][^>]*>\s*</script>'
    script = bundled.replace("</script", r"<\/script")
    offline = f'{fixture_tag}\n<script>globalThis.LOT_HANDOFF_SCENE_IMAGES={json.dumps(scene_images)};</script>\n<script>{script}</script>'
    html, styles = re.subn(
        r'<link\b[^>]*href=["\'](?:\./)?lot-handoff\.css(?:\?[^"\']*)?["\'][^>]*>',
        lambda _: f"<style>{css}</style>", html,
    )
    html, scripts = re.subn(module_pattern, lambda _: offline, html)
    if styles != 1 or scripts != 1:
        raise ValueError("Could not locate the console entry stylesheet and module.")
    return html


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture-only", action="store_true", help="Only generate the example JSON")
    parser.add_argument("--check", action="store_true", help="Verify the example matches a fresh run")
    parser.add_argument("--output", type=Path, default=DEFAULT_HTML)
    args = parser.parse_args()
    suite = run_suite()
    fixture = json.dumps(suite, ensure_ascii=False, indent=2) + "\n"
    if args.check:
        if not FIXTURE.is_file() or FIXTURE.read_text(encoding="utf-8") != fixture:
            parser.exit(1, "Example trace differs from the current simulator; regenerate it.\n")
        return
    FIXTURE.write_text(fixture, encoding="utf-8")
    if not args.fixture_only:
        document = build_html(json.dumps(suite, ensure_ascii=False, separators=(",", ":")))
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(document, encoding="utf-8")


if __name__ == "__main__":
    main()
