"""
Server-side PDF report for a single flight debrief — a plain, black-and-white,
printable document mirroring the app's tabs as sections (Flight Data, Event
Log, Communications, and the viewer's own Personal Dashboard), each starting on
its own page.

Battery and fuel are not sections of their own — they are tiles and graphs of
the Flight Data tab, and appear there, so the document matches what the app
actually shows.

The dashboard section is built from card VALUES, not a screenshot: KPIs and
tables arrive as text so they print crisply and stay selectable, and only
graphs arrive as images. A DOM capture would have clipped the scrollable grid
at the fold.

Hebrew text needs two things reportlab doesn't do on its own:
  1. A font with Hebrew glyph coverage (bundled: Noto Sans Hebrew, SIL OFL —
     free to redistribute — see app/assets/fonts/OFL.txt). reportlab's built-in
     14 base fonts are Latin-only.
  2. Bidi reordering (python-bidi's `get_display`) — reportlab draws characters
     in the order given with no bidi awareness, so a raw Hebrew string comes
     out reversed. Every user-facing string is passed through `_rtl()` first.

Charts and the flight-path map are NOT drawn here — they're rendered client-side
(the app already has the map and chart data in the browser) and handed in as
base64 PNGs, already grayscale/monochrome for a consistent black-and-white look.
"""

from __future__ import annotations

import base64
import io
import math
from datetime import datetime
from pathlib import Path
from typing import Any

from bidi.algorithm import get_display
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Image, KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.lib.platform_ids import normalize_platform_id

_FONTS_DIR = Path(__file__).resolve().parent.parent / "assets" / "fonts"
_FONT = "NotoHebrew"
_FONT_BOLD = "NotoHebrew-Bold"
_fonts_ready = False

_LOGO_PATH = Path(__file__).resolve().parent.parent / "assets" / "mate.png"
# Kept in the backend's own assets rather than read from the frontend's
# public/ folder: the two are separate stages of the image and public/ is not
# present alongside the Python code at runtime. Stored pre-scaled and with its
# transparent edges trimmed, so the drawn box is the visible artwork and the
# logo sits exactly on the margin instead of floating inside its own padding.

_PLATFORM_LABELS = {"kokhav": "כוכב", "shoval": "שובל", "zeek": "זיק", "saharon": "סהרון"}

# Platforms keyed by row rather than by clock (see the frontend's xAxisMode.ts):
# their first "timestamp" is row 0, so the title carries the date alone.
_ROW_KEYED_PLATFORMS = {"saharon"}

# Matches pdfExport.ts's ReportChapter — the report's 4 possible sections.
# `chapters=None` (the API default, also every existing/older caller) means
# "everything", same as before this selection existed.
_ALL_CHAPTERS = {"overview", "eventlog", "comms", "personaldashboard"}

PAGE_SIZE = A4
_MARGIN = 16 * mm
_CONTENT_W = PAGE_SIZE[0] - 2 * _MARGIN

_LINE_GRAY = colors.HexColor("#888888")
_FILL_GRAY = colors.HexColor("#e8e8e8")
_TEXT_GRAY = colors.HexColor("#444444")
_RULE_BLACK = colors.HexColor("#1a1a1a")


def _ensure_fonts() -> None:
    global _fonts_ready
    if _fonts_ready:
        return
    pdfmetrics.registerFont(TTFont(_FONT, str(_FONTS_DIR / "NotoSansHebrew-Regular.ttf")))
    pdfmetrics.registerFont(TTFont(_FONT_BOLD, str(_FONTS_DIR / "NotoSansHebrew-Bold.ttf")))
    _fonts_ready = True


def _rtl(text: Any) -> str:
    """Bidi-reorder for correct visual rendering in a non-bidi-aware renderer.
    Safe to call on pure-Latin/numeric strings too (no-op in that case)."""
    s = str(text)
    s = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return get_display(s)


def _esc(text: Any) -> str:
    """HTML-escape only, no bidi reordering."""
    s = str(text)
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _label_value(label: str, value: Any) -> str:
    """Builds a "value :label" visual string from two SEPARATELY bidi-processed
    pieces, rather than feeding get_display() one compound "value :label"
    string. get_display() reorders a single mixed RTL/LTR string correctly
    when there's exactly one embedded LTR run (confirmed with a tail number),
    but is unreliable with more than one bare numeric/LTR run ahead of the
    label — confirmed bug: a "clock date :label" string put the label at the
    wrong end entirely, and explicitly forcing base_dir='R' didn't fix it
    either. Bidi-processing *only* the pure-Hebrew label and concatenating
    the untouched value (which needs no reordering — it's plain LTR/neutral
    text) sidesteps the unreliable multi-run case entirely. Multiple of
    these can be joined with a plain neutral separator (e.g. " · ") — since
    neither side is bidi-processed again after that, the join is exact."""
    return f"{_esc(value)} :{get_display(_esc(label))}"


_STYLES = {
    "title": ParagraphStyle("title", fontName=_FONT_BOLD, fontSize=19, leading=24, alignment=TA_RIGHT, textColor=colors.black),
    "subtitle": ParagraphStyle("subtitle", fontName=_FONT, fontSize=10, leading=15, alignment=TA_RIGHT, textColor=_TEXT_GRAY, spaceBefore=2),
    "section": ParagraphStyle("section", fontName=_FONT_BOLD, fontSize=13, leading=17, alignment=TA_RIGHT, spaceBefore=2, spaceAfter=6),
    "body": ParagraphStyle("body", fontName=_FONT, fontSize=9.5, leading=14, alignment=TA_RIGHT),
    "hint": ParagraphStyle("hint", fontName=_FONT, fontSize=7.5, leading=10, alignment=TA_RIGHT, textColor=_TEXT_GRAY),
    "note": ParagraphStyle("note", fontName=_FONT, fontSize=9.5, leading=14, alignment=TA_RIGHT, textColor=_TEXT_GRAY),
    "caption": ParagraphStyle("caption", fontName=_FONT, fontSize=8, leading=11, alignment=TA_CENTER, textColor=_TEXT_GRAY, spaceBefore=3, spaceAfter=10),
    # Sits directly ABOVE its chart with a tight gap, so the binding between
    # heading and image is unambiguous — the previous design put a caption
    # BELOW each chart, which between two consecutive charts reads just as
    # easily as the title of the one below it as the caption of the one above.
    "figure_title": ParagraphStyle(
        "figure_title", fontName=_FONT_BOLD, fontSize=9.5, leading=13, alignment=TA_RIGHT,
        textColor=colors.black, spaceBefore=0, spaceAfter=0,
    ),
}


def _p(text: Any, style: str = "body") -> Paragraph:
    return Paragraph(_rtl(text), _STYLES[style])


def _p_wrapped(text: Any, style: str, width: float) -> Paragraph:
    """Like _p(), for text long enough to wrap.

    get_display() reorders a whole string as ONE visual line; when reportlab
    then wraps that line, the pieces come out in the wrong vertical order —
    the sentence's first words land on the last line. Breaking the logical
    text into lines that fit first, and reordering each line on its own, keeps
    every line where a reader expects it."""
    st = _STYLES[style]
    words = str(text).split()
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip()
        if current and pdfmetrics.stringWidth(candidate, st.fontName, st.fontSize) > width:
            lines.append(current)
            current = word
        else:
            current = candidate
    if current:
        lines.append(current)
    return Paragraph("<br/>".join(_rtl(line) for line in lines), st)


def _p_visual(visual_text: str, style: str = "body") -> Paragraph:
    """Like _p(), but for text that's already in correct visual order (e.g.
    built via _label_value) — does NOT run it through get_display() again,
    which would scramble an already-correctly-ordered string."""
    return Paragraph(visual_text, _STYLES[style])


def _fmt_clock(sec: float | None) -> str:
    if sec is None or not math.isfinite(sec):
        return "—"
    return datetime.fromtimestamp(sec).strftime("%H:%M:%S")


def _fmt_hms(sec: float | None) -> str:
    if sec is None or not math.isfinite(sec):
        return "—"
    total = int(round(sec))
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h > 0 else f"00:{m:02d}:{s:02d}"


def _num(value: Any, decimals: int = 0, unit: str = "") -> str:
    if value is None or (isinstance(value, float) and not math.isfinite(value)):
        return "—"
    return f"{value:,.{decimals}f}{unit}"


def _stat_table(rows: list[tuple[str, str]]) -> Table:
    """2-column label/value table. Value goes in the left cell, label in the
    right cell, so reading right-to-left it's "label: value" — matching the
    app's own RTL layout, since reportlab always lays its first column leftmost
    regardless of the text direction inside each cell."""
    data = [[_p(v), _p(k)] for k, v in rows]
    t = Table(data, colWidths=[_CONTENT_W * 0.55, _CONTENT_W * 0.45])
    t.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("BOX", (0, 0), (-1, -1), 0.75, _RULE_BLACK),
                ("LINEBELOW", (0, 0), (-1, -2), 0.4, _LINE_GRAY),
                ("LINEAFTER", (0, 0), (0, -1), 0.4, _LINE_GRAY),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("BACKGROUND", (1, 0), (1, -1), _FILL_GRAY),
            ]
        )
    )
    return t


def _decode_image(data_uri: str | None) -> bytes | None:
    if not data_uri:
        return None
    payload = data_uri.split(",", 1)[1] if "," in data_uri else data_uri
    try:
        return base64.b64decode(payload)
    except Exception:
        return None


def _image_flowable(raw: bytes | None, max_width: float, max_height: float) -> Image | None:
    if raw is None:
        return None
    iw, ih = ImageReader(io.BytesIO(raw)).getSize()
    if not iw or not ih:
        return None
    scale = min(max_width / iw, max_height / ih, 1.0)
    return Image(io.BytesIO(raw), width=iw * scale, height=ih * scale)


def _chart_block(fignum: int, data_uri: str | None, caption: str, max_height: float = 55 * mm) -> list:
    """Numbered figure heading directly above its chart with a tight,
    unambiguous gap (2pt) — a generous gap (16pt) *before* the heading is what
    actually separates it from whatever precedes it, so there's no reading in
    which the heading could belong to the previous element instead."""
    img = _image_flowable(_decode_image(data_uri), _CONTENT_W, max_height)
    if img is None:
        return []
    heading = _p(f"{caption} :{fignum} איור", "figure_title")
    rule = Table([[""]], colWidths=[_CONTENT_W], rowHeights=[0.4], style=TableStyle([("LINEBELOW", (0, 0), (-1, -1), 0.5, _RULE_BLACK)]))
    # KeepTogether — otherwise reportlab can split the heading from its own
    # image across a page break when the block doesn't fit what's left of the
    # page, stranding the heading at the bottom of one page and leaving the
    # image orphaned with no visible label at the top of the next.
    return [Spacer(1, 16), KeepTogether([heading, Spacer(1, 2), rule, Spacer(1, 4), img])]


def _section_heading(number: int, title: str) -> list:
    heading = _p(f"{title} .{number}", "section")
    rule = Table([[""]], colWidths=[_CONTENT_W], rowHeights=[0.6], style=TableStyle([("LINEBELOW", (0, 0), (-1, -1), 1.1, _RULE_BLACK)]))
    return [heading, rule, Spacer(1, 10)]


def _not_available(message: str) -> Paragraph:
    return _p(message, "note")


_GRID_STYLE = [
    ("BOX", (0, 0), (-1, -1), 0.75, _RULE_BLACK),
    ("LINEBELOW", (0, 0), (-1, 0), 1, colors.black),
    ("LINEBELOW", (0, 1), (-1, -1), 0.3, _LINE_GRAY),
    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ("TOPPADDING", (0, 0), (-1, -1), 4),
    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ("LEFTPADDING", (0, 0), (-1, -1), 6),
    ("RIGHTPADDING", (0, 0), (-1, -1), 6),
]


def _kv_table(rows: list[dict]) -> Table:
    """Like _stat_table, with each tile's hint printed small under its value —
    the same three lines a stat tile shows on screen."""
    data = []
    for row in rows:
        value_cell: list = [_p(row.get("value", "—"))]
        if row.get("hint"):
            value_cell.append(_p_wrapped(row["hint"], "hint", _CONTENT_W * 0.55 - 20))
        data.append([value_cell, _p(row.get("label", ""))])
    t = Table(data, colWidths=[_CONTENT_W * 0.55, _CONTENT_W * 0.45])
    t.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("BOX", (0, 0), (-1, -1), 0.75, _RULE_BLACK),
                ("LINEBELOW", (0, 0), (-1, -2), 0.4, _LINE_GRAY),
                ("LINEAFTER", (0, 0), (0, -1), 0.4, _LINE_GRAY),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("BACKGROUND", (1, 0), (1, -1), _FILL_GRAY),
            ]
        )
    )
    return t


def _grid_table(columns: list[str], rows: list[list[str]]) -> Table:
    """A table whose columns arrive in reading order (right to left). reportlab
    always lays the first column leftmost, so the order is reversed here."""
    cols = list(reversed(columns))
    data = [[_p(c, "note") for c in cols]]
    for row in rows:
        data.append([_p(v) for v in reversed(row)])
    width = _CONTENT_W / max(1, len(cols))
    t = Table(data, colWidths=[width] * len(cols), repeatRows=1)
    t.setStyle(TableStyle(_GRID_STYLE))
    return t


def _render_items(items: list, next_fig) -> list:
    """One chapter described as items (see the frontend's sahron/lib/report.ts):
    headings, label/value tables, data tables, charts and notes, in order."""
    block: list = []
    for item in items:
        if not isinstance(item, dict):
            continue
        kind = item.get("type")
        if kind == "heading":
            block.append(Spacer(1, 12))
            block.append(_p(item.get("text", ""), "figure_title"))
            if item.get("hint"):
                block.append(_p_wrapped(item["hint"], "hint", _CONTENT_W - 4))
            block.append(Spacer(1, 4))
        elif kind == "kv":
            rows = [r for r in item.get("rows") or [] if isinstance(r, dict)]
            if rows:
                block.append(_kv_table(rows))
                block.append(Spacer(1, 4))
        elif kind == "table":
            columns = [str(c) for c in item.get("columns") or []]
            rows = [[str(v) for v in r] for r in item.get("rows") or [] if isinstance(r, list)]
            if columns:
                block.append(_grid_table(columns, rows))
                if item.get("note"):
                    block.append(_p(item["note"], "caption"))
                block.append(Spacer(1, 4))
        elif kind == "chart":
            height = item.get("height")
            max_h = float(height) * mm if isinstance(height, (int, float)) and 20 <= height <= 120 else 55 * mm
            block += _chart_block(next_fig(), item.get("image"), item.get("title") or "גרף", max_height=max_h)
        elif kind == "note":
            block.append(_p_wrapped(item.get("text", ""), "note", _CONTENT_W - 4))
    if not block:
        block.append(_not_available("אין נתונים להצגה בפרק זה."))
    return block


def _draw_footer(canvas_obj, doc) -> None:
    canvas_obj.saveState()
    canvas_obj.setStrokeColor(_LINE_GRAY)
    canvas_obj.setLineWidth(0.6)
    canvas_obj.line(_MARGIN, _MARGIN - 4 * mm, PAGE_SIZE[0] - _MARGIN, _MARGIN - 4 * mm)
    canvas_obj.setFont(_FONT, 8)
    canvas_obj.setFillColor(_TEXT_GRAY)
    canvas_obj.drawCentredString(PAGE_SIZE[0] / 2, _MARGIN - 9 * mm, str(doc.page))
    canvas_obj.restoreState()


def _draw_classification_banner(canvas_obj) -> None:
    """"סודי ביותר" centered at the very top of every page — drawn above the
    running tail-number/date header (which sits lower, closer to the margin
    line) so the two never crowd each other."""
    canvas_obj.saveState()
    canvas_obj.setFont(_FONT_BOLD, 10)
    canvas_obj.setFillColor(colors.black)
    canvas_obj.drawCentredString(PAGE_SIZE[0] / 2, PAGE_SIZE[1] - 8 * mm, _rtl("סודי ביותר"))
    canvas_obj.restoreState()


# Hangs from a TOP edge (rather than the image's own natural baseline) so it
# lines up with the classification banner regardless of the artwork's aspect
# ratio.
_LOGO_TOP = PAGE_SIZE[1] - _MARGIN + 4 * mm
_LOGO_HEIGHT = 16 * mm


def _draw_corner_logo(canvas_obj, path: Path, height: float) -> None:
    """The logo in the top-right corner.

    Width follows the aspect ratio, and the image hangs from `_LOGO_TOP`.

    A missing or unreadable file is skipped rather than raised: an absent
    decoration must not be able to fail a report that is otherwise complete.
    """
    if not path.exists():
        return
    try:
        iw, ih = ImageReader(str(path)).getSize()
    except Exception:
        return
    if not iw or not ih:
        return

    target_w = height * iw / ih
    x = PAGE_SIZE[0] - _MARGIN - target_w
    canvas_obj.saveState()
    canvas_obj.drawImage(
        str(path), x, _LOGO_TOP - height, width=target_w, height=height, mask="auto", preserveAspectRatio=True
    )
    canvas_obj.restoreState()


def _draw_first_page(canvas_obj, doc) -> None:
    _draw_classification_banner(canvas_obj)
    _draw_corner_logo(canvas_obj, _LOGO_PATH, _LOGO_HEIGHT)
    _draw_footer(canvas_obj, doc)


def _draw_later_page(canvas_obj, doc, flight_meta: dict) -> None:
    _draw_classification_banner(canvas_obj)
    canvas_obj.saveState()
    canvas_obj.setFont(_FONT, 8)
    canvas_obj.setFillColor(_TEXT_GRAY)
    # See _label_value's docstring — two bare values ahead of a label (tail
    # number + date, here) is exactly the shape that confirmed-buggy compound
    # bidi processing on, so the combined value is built manually instead.
    combined_value = f"{flight_meta.get('tailNumber', '—')} — {flight_meta.get('date', '—')}"
    header_text = _label_value("דוח תחקור טיסה", combined_value)
    canvas_obj.drawRightString(PAGE_SIZE[0] - _MARGIN, PAGE_SIZE[1] - _MARGIN + 8 * mm, header_text)
    canvas_obj.setStrokeColor(_LINE_GRAY)
    canvas_obj.setLineWidth(0.6)
    canvas_obj.line(_MARGIN, PAGE_SIZE[1] - _MARGIN + 4 * mm, PAGE_SIZE[0] - _MARGIN, PAGE_SIZE[1] - _MARGIN + 4 * mm)
    canvas_obj.restoreState()
    _draw_footer(canvas_obj, doc)


def build_report_pdf(
    flight: dict,
    images: dict[str, str | None],
    dashboard: list | None = None,
    chapters: list[str] | set[str] | None = None,
    chart_titles: dict[str, str] | None = None,
    sections: list | None = None,
) -> bytes:
    _ensure_fonts()
    meta = flight.get("meta", {})
    stats = flight.get("stats", {})
    overview = stats.get("overview", {})
    comms = stats.get("comms", {})
    event_log = stats.get("eventLog", [])
    exceedances = stats.get("exceedances", [])
    selected = (set(chapters) & _ALL_CHAPTERS) if chapters is not None else _ALL_CHAPTERS
    # See pdfExport.ts's ReportChartTitles — a translated column name for
    # each of the 3 charts whose source role is unambiguous, or the fixed
    # Hebrew name. Absent entirely (an older client) falls back the same way.
    chart_titles = chart_titles or {}

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=PAGE_SIZE,
        leftMargin=_MARGIN,
        rightMargin=_MARGIN,
        topMargin=_MARGIN + 16 * mm,
        bottomMargin=_MARGIN,
        title="Flight Debrief Report",
    )

    story: list = []
    fig_counter = [0]

    def next_fig() -> int:
        fig_counter[0] += 1
        return fig_counter[0]

    # --- Title block -------------------------------------------------------
    story.append(_p("דוח תחקור טיסה", "title"))
    # Platform is only shown when actually known (a real column or explicit
    # override) — omitted entirely rather than showing a guessed default that
    # reads as real data, or a stray "· " separator with nothing before it.
    #
    # Built from separately bidi-processed segments (_label_value), not one
    # compound "value :label · value :label" string run through
    # get_display() as a whole — confirmed that produces wrong ordering with
    # more than one bare numeric run ahead of a label (see _label_value's
    # docstring). Segments below are listed in DRAWN left-to-right order,
    # which is the REVERSE of reading order (the rightmost-drawn segment is
    # read first) — platform is meant to be read first, so it's last here.
    # Normalized: a stale cached frontend may post a flight carrying an old
    # platform id (see platform_ids.py).
    platform_id = normalize_platform_id(meta.get("platformType") or "")
    platform_label = _PLATFORM_LABELS.get(platform_id, "")
    subtitle_segments = [
        seg
        for seg in (
            _label_value("מספר זנב", meta.get("tailNumber", "—")),
            _label_value("מזהה גיחה", meta.get("sortieId", "—")),
            get_display(_esc(platform_label)) if platform_label else "",
        )
        if seg
    ]
    story.append(_p_visual(" · ".join(subtitle_segments), "subtitle"))
    if platform_id in _ROW_KEYED_PLATFORMS:
        story.append(_p_visual(_label_value("תאריך המראה", meta.get("date", "—")), "subtitle"))
    else:
        takeoff_clock = _fmt_clock(flight.get("raw", {}).get("timeSec", [None])[0])
        story.append(_p_visual(_label_value("תאריך המראה", f"{meta.get('date', '—')} {takeoff_clock}"), "subtitle"))
    story.append(Spacer(1, 10))
    story.append(Table([[""]], colWidths=[_CONTENT_W], rowHeights=[0.6], style=TableStyle([("LINEBELOW", (0, 0), (-1, -1), 1, colors.black)])))
    story.append(Spacer(1, 10))

    # Each section's body is built into its own block first (heading excluded
    # — its number depends on how many EARLIER chapters were selected) and
    # collected below, then joined with exactly one PageBreak between two
    # consecutive rendered sections: none at the very start, none trailing
    # the last one, regardless of which subset the operator checked.
    rendered: list[tuple[str, list]] = []

    # A platform that describes its own chapters (סהרון) gets exactly those,
    # in the order sent; the fixed שובל sections below are not built at all.
    if sections is not None:
        for section in sections:
            if isinstance(section, dict):
                rendered.append((str(section.get("title", "")), _render_items(section.get("items") or [], next_fig)))
        selected = set()

    # --- Flight Data -----------------------------------------------------
    # The report carries the three tabs that hold real flight data. The
    # personal dashboard is deliberately absent: its cards are whatever the
    # viewer happened to assemble, not part of the flight record.
    if "overview" in selected:
        block: list = []
        block.append(
            _stat_table(
                [
                    # Same values, same order as the Flight Info tiles on screen.
                    ("משך גיחה", _fmt_hms(overview.get("durationSec"))),
                    ("גובה מקסימלי", _num(overview.get("maxAltitudeFt"), 0, " ft")),
                    ("מהירות קרקעית ממוצעת", _num(overview.get("avgGroundSpeedKmh"), 0, " קשר")),
                    ("צריכת דלק בגיחה", _num(overview.get("fuelUsedL"), 1, " L")),
                    ("צריכת דלק ממוצעת", _num(overview.get("avgFuelConsumptionLph"), 1, " L/h")),
                    ("כמות דלק בנחיתה", _num(overview.get("fuelAtLandingL"), 1, " L")),
                    ("מרחק גיחה", _num(overview.get("distanceKm"), 1, ' ק"מ')),
                    ("מתח מטוס ממוצע", _num(overview.get("avgBatteryV"), 2, " V")),
                    ("משך המראה (ריצת קרקע)", _fmt_hms(overview.get("takeoffDurationSec"))),
                    ("מהירות מרבית", _num(overview.get("maxSpeedKmh"), 0, " קשר")),
                    ("מס ניתוקי תקשורת", _num(overview.get("disconnectCount"), 0)),
                ]
            )
        )
        # חריגות בגיחה — text only, exceedances only, same as the on-screen card:
        # what crossed its limit and by how much (already baked into each
        # label by range_exceedance.py), nothing else. Genuinely omitted, not a
        # placeholder sentence, when nothing exceeded.
        if exceedances:
            block.append(Spacer(1, 6))
            block.append(_p("חריגות בגיחה", "figure_title"))
            for ev in exceedances:
                block.append(_p(ev.get("label", ""), "note"))
        # Stated plainly when the airborne window could not be derived, so the
        # figures above are never mistaken for flight-only measurements.
        if overview.get("windowFromWow") is False:
            block.append(Spacer(1, 6))
            block.append(_p('לא שויכה עמודת "משקל על גלגלים" — הנתונים מחושבים על כל הקובץ.', "caption"))

        block += _chart_block(next_fig(), images.get("map"), "מסלול טיסה", max_height=90 * mm)
        # One graph per tile that opens one on screen, in the same order.
        block += _chart_block(next_fig(), images.get("altitude"), f"{chart_titles.get('altitude', 'גובה')} לאורך זמן")
        block += _chart_block(next_fig(), images.get("speed"), f"{chart_titles.get('speed', 'מהירות')} לאורך זמן")
        block += _chart_block(next_fig(), images.get("fuelLevel"), "מפלס דלק לאורך זמן")
        block += _chart_block(next_fig(), images.get("fuelRate"), "קצב צריכת דלק לאורך זמן")
        block += _chart_block(next_fig(), images.get("battery"), f"{chart_titles.get('battery', 'מתח')} לאורך זמן")
        rendered.append(("נתוני גיחה", block))

    # --- Event Log ---------------------------------------------------------
    if "eventlog" in selected:
        block = []
        if event_log:
            rows = [[_p("סוג אירוע", "note"), _p("משך", "note"), _p("זמן האירוע", "note")]]
            for ev in sorted(event_log, key=lambda e: e.get("timeSec", 0)):
                label = ev.get("label", "")
                dur = ev.get("durationSec")
                rows.append([_p(_fmt_clock(ev.get("timeSec"))), _p(_fmt_hms(dur) if dur is not None else "—"), _p(label)])
            t = Table(rows, colWidths=[_CONTENT_W * 0.25, _CONTENT_W * 0.25, _CONTENT_W * 0.5], repeatRows=1)
            t.setStyle(
                TableStyle(
                    [
                        ("BOX", (0, 0), (-1, -1), 0.75, _RULE_BLACK),
                        ("LINEBELOW", (0, 0), (-1, 0), 1, colors.black),
                        ("LINEBELOW", (0, 1), (-1, -1), 0.3, _LINE_GRAY),
                        ("TOPPADDING", (0, 0), (-1, -1), 4),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                        ("LEFTPADDING", (0, 0), (-1, -1), 8),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                    ]
                )
            )
            block.append(t)
        else:
            block.append(_not_available("לא נרשמו אירועים בגיחה זו."))
        rendered.append(("לוג אירועים", block))

    # --- Communications ------------------------------------------------------
    # Same per-channel breakdown, and same comms_stats.py output, as the
    # on-screen Comms tab — no separate calculation to keep in sync.
    if "comms" in selected:
        block = []
        channel_rows = [
            [_p("ערוץ", "note"), _p("ניתוקים ממושכים", "note"), _p("איכות הקשר", "note"),
             _p("סה״כ אירועי ניתוק", "note"), _p("עוצמה ממוצעת", "note")],
        ]
        for key, label in (("main", "ראשי"), ("secondary", "משני"), ("sat", "לוויני")):
            ch = comms.get(key, {})
            channel_rows.append([
                _p(label),
                _p(_num(ch.get("sustainedDisconnectCount"), 0)),
                _p(_num(ch.get("qualityPct"), 1, "%")),
                _p(_num(ch.get("totalDisconnectEvents"), 0)),
                _p(_num(ch.get("avgStrength"), 1)),
            ])
        ct = Table(channel_rows, colWidths=[_CONTENT_W / 5] * 5, repeatRows=1)
        ct.setStyle(
            TableStyle(
                [
                    ("BOX", (0, 0), (-1, -1), 0.75, _RULE_BLACK),
                    ("LINEBELOW", (0, 0), (-1, 0), 1, colors.black),
                    ("LINEBELOW", (0, 1), (-1, -1), 0.3, _LINE_GRAY),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ("LEFTPADDING", (0, 0), (-1, -1), 8),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ]
            )
        )
        block.append(ct)
        sat_sats = comms.get("sat", {}).get("avgSatellites")
        if sat_sats is not None:
            block.append(Spacer(1, 6))
            block.append(_p(f"מספר לווינים ממוצע (לוויני): {_num(sat_sats, 1)}", "note"))

        block += _chart_block(next_fig(), images.get("comms"), "איכות ערוצי תקשורת לאורך זמן")

        # One connectivity trail per communication method: the same route each
        # time, with that method's own outages drawn heavy. A single combined map
        # could only ever speak for one of the three.
        comms_maps = [
            ("commsMapMain", "ראשי"),
            ("commsMapSecondary", "משני"),
            ("commsMapSat", "לוויני"),
        ]
        drawn_any = False
        for key, label in comms_maps:
            if images.get(key):
                block += _chart_block(
                    next_fig(), images.get(key), f"מסלול קישוריות — {label}", max_height=80 * mm
                )
                drawn_any = True
        if drawn_any:
            block.append(_p("קו עבה מסמן קטעים שבהם הקישור היה מנותק.", "caption"))
        rendered.append(("תקשורת", block))

    # --- Personal dashboard ---------------------------------------------------
    # The viewer's own cards, rebuilt from their configuration rather than
    # screenshotted — KPIs and tables arrive as values so they print as crisp,
    # selectable text, and only graphs are images. Omitted entirely (not just
    # emptied) when there are no cards, same as before chapter selection
    # existed — an empty dashboard isn't a section worth a heading and a page.
    cards = dashboard or []
    if "personaldashboard" in selected and cards:
        block = []
        kpis = [c for c in cards if c.get("kind") == "kpi"]
        if kpis:
            block.append(_stat_table([(c.get("title") or c.get("subLabel") or "—",
                                       f'{c.get("value", "—")}') for c in kpis]))
            block.append(Spacer(1, 4))
            for c in kpis:
                block.append(_p(f'{c.get("title", "")} — {c.get("subLabel", "")}', "caption"))

        for card in cards:
            kind = card.get("kind")
            if kind == "graph" and card.get("image"):
                block += _chart_block(next_fig(), card.get("image"), card.get("title") or "גרף")
            elif kind == "table":
                columns = card.get("columns") or []
                rows = card.get("rows") or []
                if not columns:
                    continue
                block.append(Spacer(1, 6))
                block.append(_p(card.get("title") or "טבלה", "figure_title"))
                data = [[_p(str(c), "note") for c in columns]]
                for row in rows:
                    data.append([_p(str(v)) for v in row])
                width = _CONTENT_W / max(1, len(columns))
                t_card = Table(data, colWidths=[width] * len(columns), repeatRows=1)
                t_card.setStyle(
                    TableStyle(
                        [
                            ("BOX", (0, 0), (-1, -1), 0.75, _RULE_BLACK),
                            ("LINEBELOW", (0, 0), (-1, 0), 1, colors.black),
                            ("LINEBELOW", (0, 1), (-1, -1), 0.3, _LINE_GRAY),
                            ("TOPPADDING", (0, 0), (-1, -1), 3),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                            ("LEFTPADDING", (0, 0), (-1, -1), 5),
                            ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                        ]
                    )
                )
                block.append(t_card)
                total_rows = card.get("totalRows")
                if isinstance(total_rows, int) and total_rows > len(rows):
                    block.append(_p(f"מדגם של {len(rows)} שורות מתוך {total_rows:,}", "caption"))
            elif kind == "missing":
                block.append(Spacer(1, 6))
                block.append(_p(card.get("title") or "—", "figure_title"))
                block.append(_not_available(f'העמודה אינה קיימת בגיחה זו: {card.get("note", "—")}'))
        rendered.append(("דאשבורד אישי", block))

    for i, (title, block) in enumerate(rendered, start=1):
        if i > 1:
            story.append(PageBreak())
        story += _section_heading(i, title)
        story += block

    doc.build(story, onFirstPage=_draw_first_page, onLaterPages=lambda c, d: _draw_later_page(c, d, meta))
    return buf.getvalue()
