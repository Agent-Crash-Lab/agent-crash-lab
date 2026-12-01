"""Render the 20-second, full-HD HBM cleanroom plate.

Capture moving geometry at 15 fps, interpolate to 30 fps, then push the camera
in on the held wafer during the policy comparison. Requires FFmpeg, Playwright,
NumPy and opencv-python-headless.
"""

import argparse
import base64
import functools
import subprocess
import tempfile
import threading
import time
from contextlib import contextmanager
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import cv2
import numpy as np
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WIDTH, HEIGHT, FPS, SECONDS = 1920, 1080, 30, 20
CAPTURE_FPS = 15
STAGES = (
    (0, 2.8, "transport"),
    (2.8, 5.2, "dock"),
    (5.2, 8.6, "extract"),
    (8.6, 10.6, "scan"),
    (10.6, 12.6, "revision"),
    (12.6, SECONDS, "snapshot"),
)
LAST_POSE = round(STAGES[-1][0] * CAPTURE_FPS)
SHELL = """<!doctype html>
<style>*{margin:0}canvas#cell{width:100vw;height:100vh;display:block}</style>
<div data-mode="cell"><canvas id="cell"></canvas><i data-cell-tag hidden></i>
<div data-scope style="display:none"><canvas width="100" height="64"></canvas></div>
<button data-cell-zoom hidden></button></div>
<script type="module">
import { mountCell } from "./hbm-cell.js";
await document.fonts.ready;
const canvas=document.querySelector("#cell");
const cell=mountCell(canvas);
if(!cell) throw new Error("WebGL cleanroom could not initialize");
await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
window.pose=opts=>{cell.renderPose(opts);return canvas.toDataURL("image/jpeg",.96).split(",")[1]};
</script>"""


def ease(x):
    value = min(1.0, max(0.0, x))
    return value * value * (3.0 - 2.0 * value)


def pose(seconds):
    start, stop, kind = next(s for s in STAGES if s[0] <= seconds < s[1])
    dolly = ease((seconds - 4.8) / 6.4)
    orbit = ease(min(seconds, 12.6) / 12.6)
    return {
        "kind": kind,
        "phase": (seconds - start) / (stop - start),
        "zoom": 0.12 + 0.81 * dolly,
        "azimuth": 0.39 + 0.21 * orbit,
        "elevation": 0.44 - 0.10 * dolly,
        "framing": 0.065 + 0.07 * dolly,
        "hold": seconds >= 12.4,
    }


class LocalAssets(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/capture.html":
            data = SHELL.encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        else:
            super().do_GET()

    def log_message(self, fmt, *args):
        pass


@contextmanager
def assets_url():
    factory = functools.partial(LocalAssets, directory=str(ROOT / "frontend/dist"))
    with ThreadingHTTPServer(("127.0.0.1", 0), factory) as server:
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/capture.html"
        finally:
            server.shutdown()
            worker.join()


def capture_range(frames, bounds, sample):
    frames.mkdir(parents=True, exist_ok=True)
    for number in range(*bounds):
        dest = frames / f"{number:04d}.jpg"
        if dest.exists():
            continue
        data = sample(number / CAPTURE_FPS)
        temp = dest.with_suffix(".tmp")
        temp.write_bytes(data)
        temp.replace(dest)
        if number % 10 == 0:
            print(f"{number}/{LAST_POSE}", flush=True)


def compose(frames, out):
    """Insert one motion-compensated midpoint between two native 1080p exposures."""
    cv2.setNumThreads(3)
    flow = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_FAST)
    y, x = np.indices((HEIGHT, WIDTH), dtype=np.float32)
    pixels = np.dstack((x, y))

    def load_pose(number):
        image = cv2.imread(str(frames / f"{number:04d}.jpg"))
        if image is None or image.shape[:2] != (HEIGHT, WIDTH):
            raise ValueError(f"Invalid full-HD plate image at index {number}")
        # Flow is estimated on a reduced image. Warping uses the full-resolution render.
        reduced = cv2.resize(
            image, (WIDTH // 3, HEIGHT // 3), interpolation=cv2.INTER_AREA
        )
        return image, cv2.cvtColor(reduced, cv2.COLOR_BGR2GRAY)

    def half_step(image, from_gray, to_gray):
        motion = flow.calc(from_gray, to_gray, None)
        # Factor 3 rescales the pixel displacement; factor 0.5 places the camera halfway.
        shift = cv2.resize(motion, (WIDTH, HEIGHT)) * 1.5
        return cv2.remap(
            image,
            pixels + shift,
            None,
            cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_REPLICATE,
        )

    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as directory:
        staged = Path(directory) / "plate.mp4"
        command = [
            "ffmpeg",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "bgr24",
            "-s",
            f"{WIDTH}x{HEIGHT}",
            "-r",
            str(FPS),
            "-i",
            "pipe:0",
            "-an",
            "-c:v",
            "libx264",
            "-threads",
            "3",
            "-preset",
            "veryfast",
            "-crf",
            "17",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            str(staged),
        ]
        with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
            previous, gray = load_pose(0)
            for number in range(1, LAST_POSE + 1):
                current, next_gray = load_pose(number)
                # Inverse-map both exposures to the midpoint, then combine them symmetrically.
                toward_current = half_step(current, gray, next_gray)
                toward_previous = half_step(previous, next_gray, gray)
                middle = cv2.addWeighted(toward_previous, 0.5, toward_current, 0.5, 0.0)
                encoder.stdin.write(previous.data)
                encoder.stdin.write(middle.data)
                previous, gray = current, next_gray
            # A restrained camera push maintains continuity on the parked wafer.
            hold_frames = round((SECONDS - STAGES[-1][0]) * FPS)
            for frame in range(hold_frames):
                zoom = 1 + 0.045 * (1 - np.cos(np.pi * frame / (hold_frames - 1))) * 0.5
                matrix = cv2.getRotationMatrix2D((WIDTH * 0.49, HEIGHT * 0.63), 0, zoom)
                shot = cv2.warpAffine(
                    previous,
                    matrix,
                    (WIDTH, HEIGHT),
                    flags=cv2.INTER_CUBIC,
                    borderMode=cv2.BORDER_REPLICATE,
                )
                encoder.stdin.write(shot.data)
            encoder.stdin.close()
            if encoder.wait():
                raise RuntimeError("FFmpeg failed to encode the clean plate")
        staged.replace(out)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--chromium", help="Installed Chromium or Playwright's browser by default"
    )
    parser.add_argument(
        "--frames", type=Path, help="Cache 15 fps source renders for compositing/resume"
    )
    parser.add_argument(
        "--range",
        type=int,
        nargs=2,
        metavar=("FIRST", "STOP"),
        help="Render only this range of source frames into --frames",
    )
    parser.add_argument(
        "--benchmark",
        action="store_true",
        help="Export three stills to the output directory",
    )
    args = parser.parse_args()
    if args.range:
        if args.frames is None:
            parser.error("--range requires --frames")
        if args.benchmark or not 0 <= args.range[0] < args.range[1] <= LAST_POSE + 1:
            parser.error(
                f"--range must select 0 <= FIRST < STOP <= {LAST_POSE + 1} without --benchmark"
            )
    with assets_url() as url, sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=args.chromium,
            args=[
                "--no-sandbox",
                "--use-angle=swiftshader",
                "--enable-unsafe-swiftshader",
                "--disable-dev-shm-usage",
            ],
        )
        page = browser.new_page(
            viewport={"width": WIDTH, "height": HEIGHT}, device_scale_factor=1
        )
        page.on("pageerror", lambda e: print(e, flush=True))
        page.goto(url)
        page.wait_for_function("typeof window.pose === 'function'", timeout=120000)

        def sample(seconds):
            return base64.b64decode(
                page.evaluate("opts=>window.pose(opts)", pose(seconds))
            )

        if args.benchmark:
            args.output.mkdir(parents=True, exist_ok=True)
            for i, sec in enumerate((0.2, 6.8, 15)):
                start = time.monotonic()
                (args.output / f"pose-{i}.jpg").write_bytes(sample(sec))
                print(f"{sec}s render {time.monotonic() - start:.2f}s", flush=True)
        elif args.range:
            capture_range(args.frames, args.range, sample)
        else:
            args.output.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory() as tmp:
                frames = args.frames or Path(tmp)
                capture_range(frames, (0, LAST_POSE + 1), sample)
                compose(frames, args.output)
        browser.close()


if __name__ == "__main__":
    main()
