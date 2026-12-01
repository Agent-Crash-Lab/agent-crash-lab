"""Overlay the replay's translucent measurement chart above its IR inset.

The clean master uses record_hbm_demo.py's 12-second cut at 1080p and 30 fps.
Rendering the chart separately preserves the recorded camera and machine motion.
"""
import argparse
import json
import os
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
FRAME_COUNT = 360
FPS = 30
CHART_WIDTH, CHART_HEIGHT = 340, 166
# The master recorder places a 340 x 202 IR image 26 px from the bottom left.
INSET_LEFT = 26
INSET_TOP = 1080 - 26 - 202
CHART_TOP = INSET_TOP - 8 - CHART_HEIGHT


def validate_movie(path):
    command = [
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height,avg_frame_rate,nb_frames",
        "-of", "json", str(path),
    ]
    streams = json.loads(subprocess.check_output(command))["streams"]
    expected = {
        "width": 1920, "height": 1080,
        "avg_frame_rate": "30/1", "nb_frames": str(FRAME_COUNT),
    }
    if not streams or any(streams[0].get(key) != value for key, value in expected.items()):
        raise ValueError(f"Expected a 1920 × 1080, 360-frame, 30 fps movie: {path}")


def render_graphs(frames, directory, chromium):
    # One transparent image per distinct recorded state. Keep all other pixels
    # transparent, including the entire interval when the IR inset is hidden.
    cache = {}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=chromium,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        page = browser.new_page(
            viewport={"width": CHART_WIDTH, "height": CHART_HEIGHT},
            device_scale_factor=1, offline=True,
        )
        for index, frame in enumerate(frames):
            path = directory / f"{index:04d}.png"
            markup = frame["html"]
            if markup in cache:
                os.link(cache[markup], path)
                continue
            page.set_content(
                '<!doctype html><meta charset="utf-8">'
                '<style>body{margin:0}svg{display:block}</style>' + markup
            )
            page.evaluate("document.fonts.ready")
            if markup:
                box = page.locator("svg").bounding_box()
                if (box["width"], box["height"]) != (CHART_WIDTH, CHART_HEIGHT):
                    raise ValueError(f"Chart dimensions do not match the IR inset: {box}")
            page.screenshot(path=path, omit_background=True)
            cache[markup] = path
        browser.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=ROOT / "docs/images/hbm-cleanroom.mp4")
    parser.add_argument("--output", type=Path, default=ROOT / "docs/images/hbm-inspection-status.mp4")
    parser.add_argument("--chromium", default=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
    args = parser.parse_args()
    if args.source.resolve() == args.output.resolve():
        parser.error("--output must differ from the clean --source master")
    validate_movie(args.source)
    frames = json.loads(subprocess.check_output(["node", str(ROOT / "scripts/hbm_movie_states.mjs")]))
    if len(frames) != FRAME_COUNT:
        raise ValueError("Overlay schedule must match the 360-frame master")

    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.output.parent, prefix=".hbm-graph-") as temp:
        directory = Path(temp)
        render_graphs(frames, directory, args.chromium)
        movie = directory / "composite.mp4"
        subprocess.run([
            "ffmpeg", "-v", "error", "-y", "-i", str(args.source),
            "-framerate", str(FPS), "-i", str(directory / "%04d.png"),
            "-filter_complex", f"[0:v][1:v]overlay=x={INSET_LEFT}:y={CHART_TOP}[video]",
            "-map", "[video]", "-frames:v", str(FRAME_COUNT), "-c:v", "libx264",
            "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p",
            "-movflags", "+faststart", str(movie),
        ], check=True)
        validate_movie(movie)
        movie.replace(args.output)
    print(f"Exported {FPS} fps, {FRAME_COUNT} frames at 1920 × 1080: {args.output}")


if __name__ == "__main__":
    main()
