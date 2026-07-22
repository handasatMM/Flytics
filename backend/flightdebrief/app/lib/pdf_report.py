"""
Server-side PDF report for a single flight debrief — a plain, black-and-white,
printable document mirroring the app's tabs as continuous sections (Flight
Data, Event Log, Communications, Components, Battery, Fuel & Engine), each
starting on its own page.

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
from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

_FONTS_DIR = Path(__file__).resolve().parent.parent / "assets" / "fonts"
_FONT = "NotoHebrew"
_FONT_BOLD = "NotoHebrew-Bold"
_fonts_ready = False

_PLATFORM_LABELS = {"fixedWing": "כנף קבועה", "rotary": "רוטור", "jet": "סילון"}

PAGE_SIZE = A4
_MARGIN = 16 * mm
_CONTENT_W = PAGE_SIZE[0] - 2 * _MARGIN

_LINE_GRAY = colors.HexColor("#888888")
_FILL_GRAY = colors.HexColor("#e8e8e8")
_TEXT_GRAY = colors.HexColor("#444444")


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


_STYLES = {
    "title": ParagraphStyle("title", fontName=_FONT_BOLD, fontSize=19, leading=24, alignment=TA_RIGHT, textColor=colors.black),
    "subtitle": ParagraphStyle("subtitle", fontName=_FONT, fontSize=10, leading=15, alignment=TA_RIGHT, textColor=_TEXT_GRAY, spaceBefore=2),
    "section": ParagraphStyle("section", fontName=_FONT_BOLD, fontSize=13, leading=17, alignment=TA_RIGHT, spaceBefore=2, spaceAfter=8),
    "body": ParagraphStyle("body", fontName=_FONT, fontSize=9.5, leading=14, alignment=TA_RIGHT),
    "note": ParagraphStyle("note", fontName=_FONT, fontSize=9.5, leading=14, alignment=TA_RIGHT, textColor=_TEXT_GRAY),
    "caption": ParagraphStyle("caption", fontName=_FONT, fontSize=8, leading=11, alignment=TA_CENTER, textColor=_TEXT_GRAY, spaceBefore=3, spaceAfter=10),
}


def _p(text: Any, style: str = "body") -> Paragraph:
    return Paragraph(_rtl(text), _STYLES[style])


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
                ("LINEBELOW", (0, 0), (-1, -2), 0.4, _LINE_GRAY),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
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


def _chart_block(data_uri: str | None, caption: str, max_height: float = 55 * mm) -> list:
    img = _image_flowable(_decode_image(data_uri), _CONTENT_W, max_height)
    if img is None:
        return []
    return [Spacer(1, 4), img, _p(caption, "caption")]


def _section_heading(number: int, title: str) -> Paragraph:
    return _p(f"{title} .{number}", "section")


def _not_available(message: str) -> Paragraph:
    return _p(message, "note")


def _draw_footer(canvas_obj, doc) -> None:
    canvas_obj.saveState()
    canvas_obj.setStrokeColor(_LINE_GRAY)
    canvas_obj.setLineWidth(0.6)
    canvas_obj.line(_MARGIN, _MARGIN - 4 * mm, PAGE_SIZE[0] - _MARGIN, _MARGIN - 4 * mm)
    canvas_obj.setFont(_FONT, 8)
    canvas_obj.setFillColor(_TEXT_GRAY)
    canvas_obj.drawCentredString(PAGE_SIZE[0] / 2, _MARGIN - 9 * mm, str(doc.page))
    canvas_obj.restoreState()


def _draw_first_page(canvas_obj, doc) -> None:
    _draw_footer(canvas_obj, doc)


def _draw_later_page(canvas_obj, doc, flight_meta: dict) -> None:
    canvas_obj.saveState()
    canvas_obj.setFont(_FONT, 8)
    canvas_obj.setFillColor(_TEXT_GRAY)
    header_text = _rtl(f"{flight_meta.get('tailNumber', '—')} — {flight_meta.get('date', '—')} :דוח תחקור טיסה")
    canvas_obj.drawRightString(PAGE_SIZE[0] - _MARGIN, PAGE_SIZE[1] - _MARGIN + 8 * mm, header_text)
    canvas_obj.setStrokeColor(_LINE_GRAY)
    canvas_obj.setLineWidth(0.6)
    canvas_obj.line(_MARGIN, PAGE_SIZE[1] - _MARGIN + 4 * mm, PAGE_SIZE[0] - _MARGIN, PAGE_SIZE[1] - _MARGIN + 4 * mm)
    canvas_obj.restoreState()
    _draw_footer(canvas_obj, doc)


def build_report_pdf(flight: dict, images: dict[str, str | None]) -> bytes:
    _ensure_fonts()
    meta = flight.get("meta", {})
    stats = flight.get("stats", {})
    overview = stats.get("overview", {})
    comms = stats.get("comms", {})
    battery = stats.get("battery")
    components = stats.get("components", [])
    fuel_engine = stats.get("fuelEngine", {})
    event_log = stats.get("eventLog", [])

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=PAGE_SIZE,
        leftMargin=_MARGIN,
        rightMargin=_MARGIN,
        topMargin=_MARGIN + 12 * mm,
        bottomMargin=_MARGIN,
        title="Flight Debrief Report",
    )

    story: list = []

    # --- Title block -------------------------------------------------------
    story.append(_p("דוח תחקור טיסה", "title"))
    story.append(
        _p(
            f"{_PLATFORM_LABELS.get(meta.get('platformType'), meta.get('platformType', '—'))} · "
            f"{meta.get('sortieId', '—')} :מזהה גיחה · {meta.get('tailNumber', '—')} :מספר זנב",
            "subtitle",
        )
    )
    story.append(
        _p(f"{_fmt_clock(flight.get('raw', {}).get('timeSec', [None])[0])} {meta.get('date', '—')} :תאריך המראה", "subtitle")
    )
    story.append(Spacer(1, 10))
    story.append(Table([[""]], colWidths=[_CONTENT_W], rowHeights=[0.6], style=TableStyle([("LINEBELOW", (0, 0), (-1, -1), 1, colors.black)])))
    story.append(Spacer(1, 10))

    # --- Section 1: Flight Data --------------------------------------------
    story.append(_section_heading(1, "נתוני גיחה"))
    story.append(
        _stat_table(
            [
                ("משך גיחה", _fmt_hms(overview.get("durationSec"))),
                ("מרחק גיחה", _num(overview.get("distanceKm"), 1, ' ק"מ')),
                ("גובה מרבי", _num(overview.get("maxAltitudeFt"), 0, " ft")),
                ("מהירות מרבית", _num(overview.get("maxSpeedKmh"), 0, ' קמ"ש')),
                ("מס ניתוקי תקשורת", _num(overview.get("disconnectCount"), 0)),
                ("כמות דלק בהמראה", _num(overview.get("fuelAtTakeoffL"), 0, " L")),
                ("כמות דלק בנחיתה", _num(overview.get("fuelAtLandingL"), 0, " L")),
            ]
        )
    )
    story += _chart_block(images.get("map"), "מסלול טיסה", max_height=90 * mm)
    story += _chart_block(images.get("altitude"), "גובה לאורך זמן")
    story += _chart_block(images.get("speed"), "מהירות לאורך זמן")
    story.append(PageBreak())

    # --- Section 2: Event Log ----------------------------------------------
    story.append(_section_heading(2, "לוג אירועים"))
    if event_log:
        rows = [[_p("סוג אירוע", "note"), _p("משך", "note"), _p("זמן האירוע", "note")]]
        for ev in sorted(event_log, key=lambda e: e.get("timeSec", 0)):
            label = ev.get("label", "")
            if ev.get("severity") == "critical":
                label = f"* {label}"
            dur = ev.get("durationSec")
            rows.append([_p(_fmt_clock(ev.get("timeSec"))), _p(_fmt_hms(dur) if dur is not None else "—"), _p(label)])
        t = Table(rows, colWidths=[_CONTENT_W * 0.25, _CONTENT_W * 0.25, _CONTENT_W * 0.5])
        t.setStyle(
            TableStyle(
                [
                    ("LINEBELOW", (0, 0), (-1, 0), 1, colors.black),
                    ("LINEBELOW", (0, 1), (-1, -1), 0.3, _LINE_GRAY),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(t)
        story.append(Spacer(1, 6))
        story.append(_p("* אירוע קריטי", "caption"))
    else:
        story.append(_not_available("לא נרשמו אירועים בגיחה זו."))
    story.append(PageBreak())

    # --- Section 3: Communications ------------------------------------------
    story.append(_section_heading(3, "תקשורת"))
    ch_avg = comms.get("channelAvgQuality", [0, 0, 0])
    comms_rows = [
        ("מספר ניתוקי תקשורת", _num(comms.get("disconnectCount"), 0)),
        ("זמן ניתוק כולל", _fmt_hms(comms.get("disconnectTotalSec"))),
        ("מספר ניתוקים מעל 10 שניות", _num(comms.get("sustainedDisconnectCount"), 0)),
        ("מספר חסימות GPS", _num(comms.get("gpsBlockedCount"), 0)),
        ("מספר לוויינים ממוצע", _num(comms.get("avgSatellites"), 0)),
        ("איכות ערוץ 1 ממוצעת", _num(ch_avg[0] if len(ch_avg) > 0 else None, 0, "%")),
        ("איכות ערוץ 2 ממוצעת", _num(ch_avg[1] if len(ch_avg) > 1 else None, 0, "%")),
        ("איכות ערוץ 3 ממוצעת", _num(ch_avg[2] if len(ch_avg) > 2 else None, 0, "%")),
    ]
    story.append(_stat_table(comms_rows))
    link_stats = comms.get("linkStats") or []
    if link_stats:
        story.append(Spacer(1, 8))
        story.append(_p("קישורים בוליאניים", "note"))
        link_rows = [[_p("קישור", "note"), _p("אחוז זמן לא זמין", "note"), _p("מספר ניתוקים", "note")]]
        for l in link_stats:
            link_rows.append([_p(l.get("label", l.get("id", "—"))), _p(_num(l.get("downPct"), 1, "%")), _p(_num(l.get("disconnectCount"), 0))])
        lt = Table(link_rows, colWidths=[_CONTENT_W / 3] * 3)
        lt.setStyle(
            TableStyle(
                [
                    ("LINEBELOW", (0, 0), (-1, 0), 1, colors.black),
                    ("LINEBELOW", (0, 1), (-1, -1), 0.3, _LINE_GRAY),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(lt)
    story += _chart_block(images.get("comms"), "איכות ערוצי תקשורת לאורך זמן")
    story.append(PageBreak())

    # --- Section 4: Components ----------------------------------------------
    story.append(_section_heading(4, "רכיבים"))
    if components:
        rows = [[_p("סטטוס", "note"), _p("רכיב", "note")]]
        for c in components:
            status = "תקין" if c.get("ok") else "לא תקין"
            rows.append([_p(status), _p(c.get("label", "—"))])
        t = Table(rows, colWidths=[_CONTENT_W * 0.5, _CONTENT_W * 0.5])
        t.setStyle(
            TableStyle(
                [
                    ("LINEBELOW", (0, 0), (-1, 0), 1, colors.black),
                    ("LINEBELOW", (0, 1), (-1, -1), 0.3, _LINE_GRAY),
                    ("TOPPADDING", (0, 0), (-1, -1), 5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ]
            )
        )
        story.append(t)
    else:
        story.append(_not_available("אין נתוני רכיבים בקובץ זה."))
    story.append(PageBreak())

    # --- Section 5: Battery ---------------------------------------------------
    story.append(_section_heading(5, "סוללה"))
    if battery is not None:
        story.append(
            _stat_table(
                [
                    ("מתח התחלתי", _num(battery.get("initialV"), 1, " V")),
                    ("מתח סופי", _num(battery.get("finalV"), 1, " V")),
                    ("מתח מינימלי", _num(battery.get("minV"), 1, " V")),
                    ("ירידה במתח", f"{_num(battery.get('dropV'), 1, ' V')} ({_num(battery.get('dropPct'), 0, '%')})"),
                ]
            )
        )
        story += _chart_block(images.get("battery"), "מתח סוללה לאורך זמן")
    else:
        story.append(_not_available("אין נתוני סוללה בקובץ זה — בקרוב."))
    story.append(PageBreak())

    # --- Section 6: Fuel & Engine ----------------------------------------------
    story.append(_section_heading(6, "דלק ומנוע"))
    fe_rows = [
        ("קיבולת מיכל", _num(fuel_engine.get("capacityL"), 0, " L")),
        ("כמות דלק בהמראה", _num(fuel_engine.get("fuelAtTakeoffL"), 0, " L")),
        ("כמות דלק בנחיתה", _num(fuel_engine.get("fuelAtLandingL"), 0, " L")),
    ]
    if fuel_engine.get("avgEngineLoad") is not None:
        fe_rows.append(("עומס מנוע ממוצע", _num(fuel_engine.get("avgEngineLoad"), 0, "%")))
    if fuel_engine.get("avgFuelTemp") is not None:
        fe_rows.append(("טמפרטורת דלק ממוצעת", _num(fuel_engine.get("avgFuelTemp"), 1, "°C")))
    story.append(_stat_table(fe_rows))
    story += _chart_block(images.get("engineTemp"), "חום מנוע לאורך זמן")
    story += _chart_block(images.get("fuelConsumption"), "צריכת דלק לאורך זמן")

    doc.build(story, onFirstPage=_draw_first_page, onLaterPages=lambda c, d: _draw_later_page(c, d, meta))
    return buf.getvalue()
