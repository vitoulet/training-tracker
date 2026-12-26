#!/usr/bin/env python3
"""Render the approved card-style session fiches to PDF."""

import html
import json
import subprocess
import time
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parents[1]
SESSION_DIR = ROOT / "sessions/cardio-pleinair-qc/hiver-printemps"

KIND_FR = {
    "reps": "Répétitions",
    "circuit": "Circuit",
    "groups": "Stations",
    "hiit": "HIIT",
    "timed": "Intervalles",
    "amrap": "AMRAP",
    "emom": "EMOM",
    "tabata": "Tabata",
    "max": "Max",
    "run": "Course",
    "buyIn": "Buy-in",
    "buyOut": "Buy-out",
}
KIND_COLOR = {
    "reps": "#3d4c63",
    "circuit": "#1f6f5b",
    "groups": "#8a4b12",
    "hiit": "#b42318",
    "timed": "#b42318",
    "amrap": "#1d4e89",
    "emom": "#1d4e89",
    "tabata": "#b42318",
    "max": "#6b3fa0",
    "run": "#1d4e89",
    "buyIn": "#1d4e89",
    "buyOut": "#1d4e89",
}


def esc(value):
    return html.escape("" if value is None else str(value), quote=True)


def fmt_dur(seconds):
    seconds = int(round(seconds))
    minutes, secs = divmod(seconds, 60)
    return f"{minutes} min" if secs == 0 else f"{minutes} min {secs:02d} s"


def exercise_label(item):
    if isinstance(item, str):
        return item, ""
    if isinstance(item, dict) and "run" in item:
        return "Course", str(item.get("run") or "")
    name = item.get("name", "")
    bits = []
    if item.get("reps") not in (None, ""):
        bits.append(str(item["reps"]))
    if item.get("work") is not None:
        bits.append(f"{item['work']} s")
    return name, " · ".join(bits)


def block_seconds(block):
    kind = block.get("kind")
    if kind in ("buyIn", "buyOut"):
        return sum(block_seconds(step) for step in block.get("steps", []))
    if kind == "sections":
        return sum(block_seconds(child) for child in block.get("blocks", [])) * int(block.get("repeat") or 1)
    if kind == "tabata" and "duration" not in block:
        rounds = int(block.get("rounds") or 8)
        return rounds * (int(block.get("work") or 20) + int(block.get("rest") or 10)) - int(block.get("rest") or 10)
    return int(block.get("duration") or 0)


def timing_line(block):
    kind = block.get("kind")
    parts = [KIND_FR.get(kind, kind), fmt_dur(block_seconds(block))]
    if block.get("rounds"):
        parts.append(f"{block['rounds']} tours" if kind != "tabata" else f"{block['rounds']} intervalles")
    elif kind == "tabata":
        parts.append("8 intervalles · 20 s / 10 s")
    if block.get("work") is not None:
        rest = block.get("rest", 0)
        parts.append(f"{block['work']} s / {rest} s")
    if kind == "emom":
        parts.append(f"toutes les {block.get('interval') or 60} s")
    if block.get("switch"):
        parts.append(f"changement toutes les {fmt_dur(block['switch'])}")
    if kind == "max":
        parts.append(f"départ {block.get('start', 1)}, +{block.get('step', 1)}")
    if block.get("label"):
        parts.append(block["label"])
    return " · ".join(parts)


def wrap_text(text, width):
    words = str(text).split()
    lines, current = [], ""
    for word in words:
        trial = word if not current else current + " " + word
        if len(trial) <= width:
            current = trial
        else:
            if current:
                lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines or [""]


def exercises_of(block):
    if block.get("kind") == "run":
        return [("Course", block.get("label") or "")]
    return [exercise_label(item) for item in block.get("exercises") or []]


def note_lines(block, width=96):
    lines = []
    for key, label in (("notes", "Note"), ("weatherAlt", "Météo"), ("partner", "Binôme"), ("equipment", "Matériel")):
        if block.get(key):
            lines.extend(wrap_text(f"{label} : {block[key]}", width))
    return lines


def step_lines(block):
    lines = []
    for step in block.get("steps") or []:
        title = step.get("name") or KIND_FR.get(step.get("kind"), "Étape")
        if step.get("kind") == "run":
            label = step.get("label") or "Course"
            lines.extend(wrap_text(f"{title} — {label} · {fmt_dur(block_seconds(step))}", 96))
        else:
            lines.extend(wrap_text(f"{title} · {timing_line(step)}", 96))
            for name, detail in exercises_of(step):
                lines.extend(wrap_text(name if not detail else f"{name}  —  {detail}", 92))
        for line in note_lines(step, 92):
            lines.append(line)
    return lines


def card_svg(session, week_label):
    width, left, card_w = 920, 36, 848
    y = 108
    parts = []

    def text(x, yy, content, size=13, weight="400", fill="#15181d"):
        parts.append(
            f'<text x="{x}" y="{yy}" font-family="Noto Sans, sans-serif" font-size="{size}" '
            f'font-weight="{weight}" fill="{fill}">{esc(content)}</text>'
        )

    def arrow():
        nonlocal y
        mid = left + card_w / 2
        parts.append(f'<line x1="{mid}" y1="{y}" x2="{mid}" y2="{y + 22}" stroke="#8b95a3" stroke-width="2"/>')
        parts.append(f'<polygon points="{mid - 5},{y + 20} {mid + 5},{y + 20} {mid},{y + 28}" fill="#8b95a3"/>')
        y += 32

    total = sum(block_seconds(b) for b in session["blocks"])
    for index, block in enumerate(session["blocks"], 1):
        if index > 1:
            arrow()
        notes = note_lines(block)
        stations = block.get("stations") or []
        exercise_lines = []
        if block.get("kind") in ("buyIn", "buyOut"):
            exercise_lines = step_lines(block)
        elif not stations:
            for name, detail in exercises_of(block):
                exercise_lines.extend(wrap_text(name if not detail else f"{name}  —  {detail}", 96))
        station_rows = []
        station_h = 0
        if stations:
            gap = 16
            col_w = (card_w - 48 - gap * (len(stations) - 1)) / len(stations)
            chars = max(12, int((col_w - 24) / 7.1))
            for station in stations:
                rows = [station.get("name") or "Station"]
                for item in station.get("exercises") or []:
                    name, detail = exercise_label(item)
                    rows.extend(wrap_text(name if not detail else f"{name} — {detail}", chars))
                station_rows.append(rows)
            station_h = 16 + max(len(rows) for rows in station_rows) * 18
        height = 58 + len(exercise_lines) * 18 + station_h + (8 if notes else 0) + len(notes) * 18 + 14
        parts.append(f'<rect x="{left}" y="{y}" width="{card_w}" height="{height}" rx="10" fill="#ffffff" stroke="#d5dbe3"/>')
        parts.append(
            f'<rect x="{left}" y="{y}" width="8" height="{height}" rx="4" fill="{KIND_COLOR.get(block.get("kind"), "#3d4c63")}"/>'
        )
        text(left + 24, y + 26, f'{index}. {block.get("name") or "Bloc"}', 16, "700")
        text(left + 24, y + 46, timing_line(block), 12, "400", "#5b6370")
        cursor = y + 68
        for line in exercise_lines:
            text(left + 24, cursor, line)
            cursor += 18
        if stations:
            gap = 16
            col_w = (card_w - 48 - gap * (len(stations) - 1)) / len(stations)
            for i, rows in enumerate(station_rows):
                sx = left + 24 + i * (col_w + gap)
                parts.append(
                    f'<rect x="{sx}" y="{cursor - 14}" width="{col_w}" height="{station_h}" rx="8" fill="#f7f4ef" stroke="#e4d7c8"/>'
                )
                text(sx + 12, cursor + 6, rows[0], 13, "700")
                ly = cursor + 26
                for line in rows[1:]:
                    text(sx + 12, ly, line)
                    ly += 18
            cursor += station_h + 8
        if notes:
            cursor += 4
            for line in notes:
                text(left + 24, cursor, line, 12, "400", "#3d4c63")
                cursor += 18
        y += height

    height = y + 32
    head = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">',
        '<rect width="100%" height="100%" fill="#f4f5f7"/>',
        f'<text x="{left}" y="42" font-family="Noto Sans, sans-serif" font-size="22" font-weight="700" fill="#15181d">{esc(session["name"])}</text>',
        f'<text x="{left}" y="68" font-family="Noto Sans, sans-serif" font-size="13" fill="#5b6370">Fiche de séance · {esc(fmt_dur(total))}</text>',
        f'<text x="{left}" y="90" font-family="Noto Sans, sans-serif" font-size="12" fill="#5b6370">Hiver-printemps · {esc(week_label)} · plein air, parc au Québec</text>',
    ]
    return "\n".join(head + parts) + "\n</svg>\n", height


def print_pdf(svg, pdf_path, svg_height):
    # A4 content box is about 190mm by 277mm. Keep a small safety margin so a
    # fiche never spills a blank second page or splits the last card.
    printed_mm = 190 * svg_height / 920
    scale = 1 if printed_mm <= 268 else 268 / printed_mm
    html_path = Path("/tmp/session-fiche.html")
    html_path.write_text(
        "<!doctype html><html><head><meta charset='utf-8'><style>"
        "@page { size: A4; margin: 10mm; }"
        "html, body { margin: 0; background: #f4f5f7; }"
        f"svg {{ width: {scale * 100:.2f}%; height: auto; display: block; margin: 0 auto; }}"
        "</style></head><body>" + svg + "</body></html>"
    )
    if pdf_path.exists():
        pdf_path.unlink()
    profile = Path("/tmp/chrome-pdf-profile")
    proc = subprocess.Popen(
        [
            "google-chrome",
            "--headless",
            "--disable-gpu",
            "--no-first-run",
            f"--user-data-dir={profile}",
            "--no-pdf-header-footer",
            f"--print-to-pdf={pdf_path}",
            html_path.as_uri(),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    deadline = time.time() + 20
    last_size = -1
    stable = 0
    while time.time() < deadline:
        if pdf_path.exists():
            size = pdf_path.stat().st_size
            if size > 1000 and size == last_size:
                stable += 1
                if stable >= 3:
                    break
            else:
                stable = 0
            last_size = size
        time.sleep(0.3)
    proc.terminate()
    try:
        proc.wait(timeout=3)
    except subprocess.TimeoutExpired:
        proc.kill()
    if not pdf_path.exists() or pdf_path.stat().st_size < 1000:
        raise SystemExit(f"PDF not written: {pdf_path}")


def main():
    sessions = sorted(SESSION_DIR.glob("semaine-*.json"))
    if not sessions:
        raise SystemExit(f"No sessions in {SESSION_DIR}")
    for path in sessions:
        week = path.stem.replace("semaine-", "")
        session = json.loads(path.read_text())
        svg, height = card_svg(session, f"semaine {week}")
        pdf_path = path.with_suffix(".pdf")
        print_pdf(svg, pdf_path, height)
        doc = pymupdf.open(pdf_path)
        if doc.page_count != 1:
            raise SystemExit(f"{pdf_path.name} has {doc.page_count} pages")
        print(f"{pdf_path.name} pages={doc.page_count} svg_h={height} bytes={pdf_path.stat().st_size}")
        doc.close()


if __name__ == "__main__":
    main()
