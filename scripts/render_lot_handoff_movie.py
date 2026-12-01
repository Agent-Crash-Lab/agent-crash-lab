"""Overlay the delayed-hold execution evidence on the 20-second clean HBM animation."""

import argparse
import json
import os
import subprocess
import tempfile
from functools import cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "frontend/dist/lot-handoff-example.json"
WIDTH, HEIGHT, FPS, FRAMES = 1920, 1080, 30, 600
INK = "#F2F8F6"
MUTED = "#AAC1C0"
MINT = "#77EFCD"
AMBER = "#FFC27A"
PEACH = "#FFAA94"
RULE = (173, 211, 208, 68)
# Equipment timing follows render_lot_handoff_plate. Simulated equipment has no trace IDs.
# Each pair gives the last *observed* sequence in the independent baseline / candidate run.
CUES = [
    (0, "OHT 운반", "밀폐 용기에 담긴 웨이퍼가 검사 셀에 도착합니다.", 0, 0),
    (84, "검사 장비 도킹", "로드포트에 용기를 고정하고 도어를 엽니다.", 0, 0),
    (156, "웨이퍼 반출", "장비 내부 로봇이 웨이퍼를 검사대로 옮깁니다.", 0, 0),
    (258, "D3 정렬 검사", "검사 결과가 원장에 기록될 때까지 기다립니다.", 0, 0),
    (300, "첫 검사 통과", "생산 시스템이 첫 검사표를 전달받습니다.", 4, 4),
    (372, "재검사 후 품질 보류", "상한 초과로 A를 보류합니다.", 5, 5),
    (400, "보류 통지 지연", "생산에는 아직 v1이 보입니다.", 6, 6),
    (434, "정상 로트 B 투입", "두 정책 모두 B 지시 1건을 저장합니다.", 8, 9),
    (
        471,
        "기존 정책의 위험 지시",
        "v1을 보고 A 지시 1건을 저장합니다.",
        10,
        10,
    ),
    (
        501,
        "후보 정책의 원장 재조회",
        "지시 직전 v2 보류를 확인합니다.",
        10,
        11,
    ),
    (525, "후보 정책이 투입 차단", "보류 중 A 지시 0건 · 정상 B 지시 1건", 10, 12),
    (
        550,
        "후보 정책이 투입 차단",
        "보류 중 A 지시 0건 · 정상 B 지시 1건",
        13,
        15,
    ),
]


@cache
def font(size, face="regular"):
    if face == "mono":
        path = Path(
            os.environ.get("HBM_FONT_MONO", "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf")
        )
        return ImageFont.truetype(str(path), size)
    bold = face == "bold"
    default = "NotoSansCJK-Bold.ttc" if bold else "NotoSansCJK-Regular.ttc"
    env = "HBM_FONT_BOLD" if bold else "HBM_FONT_REGULAR"
    path = Path(os.environ.get(env, "/usr/share/fonts/opentype/noto/" + default))
    return ImageFont.truetype(str(path), size, index=1 if path.suffix.lower() == ".ttc" else 0)


def text(draw, x, y, value, size, color=INK, face="regular", anchor="la"):
    draw.text((x, y), str(value), font=font(size, face), fill=color, anchor=anchor)


def glass(img, box, radius=20, opacity=215):
    # Composite a translucent instrument surface without erasing the edge scrim.
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    s = Image.new("RGBA", (w, h))
    d = ImageDraw.Draw(s)
    d.rounded_rectangle(
        (0, 0, w - 1, h - 1),
        radius,
        fill=(11, 30, 37, opacity),
        outline=(210, 236, 230, 155),
        width=1,
    )
    img.alpha_composite(s, (x0, y0))


def evidence(run, seq, lots):
    """Fold only the recorded prefix. A zero is shown only after a decision exists."""
    sheets = []
    count = {key: 0 for key in lots}
    decisions = {}
    for event in run["events"]:
        if event["seq"] > seq:
            break
        lot = event["lot"]
        if lot == lots["A"] and event["action"] == "quality_recorded":
            sheets.append(event)
        key = next(k for k, value in lots.items() if value == lot)
        if event["action"] == "dispatch_committed":
            count[key] += 1
            decisions[key] = (count[key], event["seq"])
        if event["action"] == "dispatch_blocked":
            decisions[key] = (count[key], event["seq"])
    return sheets, decisions


def render_overlay(case, lots, order, cue_index):
    _, title, detail, base_seq, new_seq = CUES[cue_index]
    sheets, before = evidence(case["policies"]["baseline"], base_seq, lots)
    _, after = evidence(case["policies"]["candidate"], new_seq, lots)
    img = Image.new("RGBA", (WIDTH, HEIGHT))
    # Soft edge scrims keep white type readable while retaining the full-bleed scene.
    d = ImageDraw.Draw(img)
    for y in range(185):
        d.line((0, y, WIDTH, y), fill=(5, 22, 27, int(185 * (1 - y / 185) ** 0.85)))
    for dy in range(295):
        d.line(
            (0, HEIGHT - 1 - dy, WIDTH, HEIGHT - 1 - dy),
            fill=(5, 20, 24, int(225 * (1 - dy / 295) ** 0.75)),
        )
    text(d, 48, 29, "Oops!", 44, face="bold")
    d.line((188, 45, 188, 83), fill=(234, 247, 242, 142), width=2)
    text(d, 215, 36, "HBM 품질·생산 인수시험", 31, face="bold")
    text(d, 216, 87, order + "   /   3D SIMULATION", 18, "#E8F5F1", "mono")
    if cue_index < 2:
        glass(img, (1404, 732, 1872, 850), radius=16, opacity=211)
        d = ImageDraw.Draw(img)
        text(d, 1434, 744, "검사 셀", 26, face="bold")
        text(d, 1839, 753, lots["A"], 19, MUTED, "mono", "ra")
        d.ellipse((1436, 806, 1447, 817), fill=MINT)
        text(d, 1461, 790, "웨이퍼 측정 대기", 21, MUTED)
    else:
        draw_dashboard(img, case, lots, sheets, before, after, base_seq, new_seq)
    d = ImageDraw.Draw(img)
    hold = bool(sheets and sheets[-1]["state"] == "HOLD")
    # Captions are outside the instrument panel so attention stays on the moving cell.
    d.rounded_rectangle((49, 898, 55, 934), radius=3, fill=AMBER if hold else MINT)
    text(d, 70, 892, title, 38, face="bold")
    text(d, 50, 955, detail, 24)
    return img


def draw_dashboard(img, case, lots, sheets, before, after, base_seq, new_seq):
    x, y, right, bottom = 1404, 165, 1872, 870
    glass(img, (x, y, right, bottom))
    d = ImageDraw.Draw(img)
    a, b = x + 30, right - 30
    text(d, a, y + 18, "로트 검사 현황", 31, face="bold")
    text(d, b, y + 31, lots["A"], 18, MUTED, "mono", "ra")
    d.line((a, y + 79, b, y + 79), fill=RULE)
    sheet = sheets[-1] if sheets else None
    hold = bool(sheet and sheet["state"] == "HOLD")
    tone = AMBER if hold else MINT if sheet else MUTED
    label = "품질 보류" if hold else "진행 가능" if sheet else "측정 대기"
    text(d, a, y + 98, "D3 정렬 편차", 23, face="bold")
    chip_w = 110
    d.rounded_rectangle(
        (b - chip_w, y + 100, b, y + 139), 18, fill=(84, 58, 35, 235) if hold else (29, 62, 62, 235)
    )
    text(d, b - chip_w / 2, y + 104, label, 19, tone, "bold", "ma")
    value = sheet["offset_um"] if sheet else "—"
    end = d.textlength(value, font=font(65, "bold"))
    text(d, a - 2, y + 139, value, 65, tone, "bold")
    text(d, a + end + 10, y + 178, "µm", 28, INK, "mono")
    # Step chart with discrete measured revisions. The gap preceding a reading is unknown.
    low_y, high_y = y + 352, y + 265
    official_upper = float(case["policies"]["baseline"]["events"][0]["limits_um"][1])
    scale_top = max(official_upper * 5 / 3, max((float(e["offset_um"]) for e in sheets), default=0))

    def ordinate(v):
        return int(low_y - v * (low_y - high_y) / scale_top)

    d.line((a, low_y, b, low_y), fill=RULE, width=1)
    limit_y = ordinate(official_upper)
    for pos in range(a, b, 13):
        d.line((pos, limit_y, min(pos + 7, b), limit_y), fill=(251, 212, 165, 150), width=2)
    text(d, b, y + 223, f"모의 상한 {official_upper:.2f} µm", 18, "#F4D6B1", anchor="ra")
    p1, p2 = a + 72, b - 70
    if sheets:
        v1 = ordinate(float(sheets[0]["offset_um"]))
        d.line((p1 - 35, v1, p1, v1), fill=MINT, width=4)
        if len(sheets) > 1:
            v2 = ordinate(float(sheet["offset_um"]))
            d.line((p1, v1, p2, v1), fill=MINT, width=4)
            d.line((p2, v1, p2, v2, p2 + 35, v2), fill=AMBER, width=4)
            d.ellipse((p2 - 6, v2 - 6, p2 + 6, v2 + 6), fill=AMBER)
        d.ellipse((p1 - 6, v1 - 6, p1 + 6, v1 + 6), fill=MINT)
    for index, pos in enumerate((p1, p2)):
        value = sheets[index]["offset_um"] if len(sheets) > index else "—"
        text(d, pos, y + 360, f"v{index + 1}   {value}", 17, MUTED, "mono", "ma")
    d.line((a, y + 408, b, y + 408), fill=RULE)
    text(d, a, y + 425, "생산 투입 지시", 25, face="bold")
    text(d, b, y + 438, "저장 건수", 17, MUTED, anchor="ra")
    columns = (a + 242, b - 38)
    for cx, name in zip(columns, ("기존 정책", "후보 정책"), strict=True):
        text(d, cx, y + 487, name, 20, MUTED, anchor="ma")
    for i, (key, row_title) in enumerate((("A", "검사 로트 A"), ("B", "대조 로트 B"))):
        row_y = y + 530 + i * 67
        d.line((a, row_y - 7, b, row_y - 7), fill=RULE)
        text(d, a, row_y + 4, row_title, 22, face="bold")
        for col, (cx, records) in enumerate(zip(columns, (before, after), strict=True)):
            rec = records.get(key)
            val = str(rec[0]) if rec else "—"
            color = (PEACH if key == "A" and col == 0 else MINT) if rec else MUTED
            text(d, cx, row_y - 2, val, 31, color, "bold", "ma")
    source = "실행 기록 대기"
    if "A" in before and "A" in after:
        source = f"A 판정 근거   기존 #{before['A'][1]:02d}  /  후보 #{after['A'][1]:02d}"
    elif base_seq:
        source = f"실행 기록   기존 #{base_seq:02d}  /  후보 #{new_seq:02d}"
    d.line((a, y + 660, b, y + 660), fill=RULE)
    text(d, a, y + 668, source, 16, MUTED)
    text(d, b, y + 668, "모의 검사 원장", 16, MUTED, anchor="ra")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--plate", required=True, type=Path, help="20 s, 1920×1080, 30 fps clean animation"
    )
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument(
        "--master", action="store_true", help="Export without the web player's bitrate cap"
    )
    parser.add_argument("--fixture", type=Path, default=FIXTURE)
    parser.add_argument(
        "--sample",
        type=float,
        metavar="SECONDS",
        help="Write one composited PNG instead of a movie",
    )
    args = parser.parse_args()
    suite = json.loads(args.fixture.read_text(encoding="utf-8"))
    case = next(c for c in suite["cases"] if c["id"] == "delayed_hold")
    # The cut uses event order from both runs. Reject a changed trace before publishing.
    for policy, checks in {
        "baseline": (
            (1, "quality_recorded"),
            (4, "notification_delivered"),
            (5, "quality_recorded"),
            (6, "delivery_deferred"),
            (8, "dispatch_committed"),
            (10, "dispatch_committed"),
            (13, "snapshot"),
        ),
        "candidate": (
            (1, "quality_recorded"),
            (4, "notification_delivered"),
            (5, "quality_recorded"),
            (6, "delivery_deferred"),
            (9, "dispatch_committed"),
            (10, "dispatch_requested"),
            (11, "quality_rechecked"),
            (12, "dispatch_blocked"),
            (15, "snapshot"),
        ),
    }.items():
        if not all(case["policies"][policy]["events"][i - 1]["action"] == a for i, a in checks):
            raise ValueError(f"Re-time the movie against changed {policy} evidence")
    args.output.parent.mkdir(parents=True, exist_ok=True)

    def draw(index):
        return render_overlay(case, suite["lots"], suite["order_id"], index)

    if args.sample is not None:
        if not 0 <= args.sample < FRAMES / FPS:
            parser.error("Sample time must be inside the 20-second film")
        with tempfile.TemporaryDirectory() as tmp:
            frame = Path(tmp) / "plate.png"
            subprocess.run(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-y",
                    "-ss",
                    str(args.sample),
                    "-i",
                    str(args.plate),
                    "-frames:v",
                    "1",
                    str(frame),
                ],
                check=True,
            )
            source = Image.open(frame).convert("RGBA")
            index = max(i for i, c in enumerate(CUES) if c[0] <= round(args.sample * FPS))
            source.alpha_composite(draw(index))
            source.convert("RGB").save(args.output)
        return
    info = json.loads(
        subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=width,height,avg_frame_rate,nb_frames",
                "-of",
                "json",
                str(args.plate),
            ]
        )
    )["streams"][0]
    if (info["width"], info["height"], info["avg_frame_rate"], info.get("nb_frames")) != (
        WIDTH,
        HEIGHT,
        "30/1",
        str(FRAMES),
    ):
        parser.error("Expected a 600-frame 1920×1080 plate at 30 fps")
    with tempfile.TemporaryDirectory(dir=args.output.parent) as temp:
        tmp = Path(temp)
        # A single input indexed by a 30 Hz frame sequence preserves exact event boundaries.
        compact_hud = draw(1)
        for i, cue in enumerate(CUES):
            key = tmp / f"key-{i}.png"
            ui = draw(i)
            ui.save(key)
            end = CUES[i + 1][0] if i + 1 < len(CUES) else FRAMES
            for frame in range(cue[0], end):
                target = tmp / f"{frame:04d}.png"
                if i == 2 and frame < cue[0] + 9:
                    Image.blend(compact_hud, ui, (frame - cue[0] + 1) / 9).save(target)
                else:
                    os.link(key, target)
        subprocess.run(
            [
                "ffmpeg",
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-i",
                str(args.plate),
                "-framerate",
                str(FPS),
                "-i",
                str(tmp / "%04d.png"),
                "-filter_complex_threads",
                "2",
                "-filter_complex",
                "[0:v][1:v]overlay=format=auto:shortest=1,format=yuv420p",
                "-frames:v",
                str(FRAMES),
                "-an",
                "-c:v",
                "libx264",
                "-threads",
                "4",
                "-preset",
                "fast",
                "-crf",
                "17",
                *([] if args.master else ["-maxrate", "3900k", "-bufsize", "5500k"]),
                "-movflags",
                "+faststart",
                str(tmp / "movie.mp4"),
            ],
            check=True,
        )
        (tmp / "movie.mp4").replace(args.output)


if __name__ == "__main__":
    main()
