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
from reportlab.platypus import Image, KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

_FONTS_DIR = Path(__file__).resolve().parent.parent / "assets" / "fonts"
_FONT = "NotoHebrew"
_FONT_BOLD = "NotoHebrew-Bold"
_fonts_ready = False

_LOGO_PATH = Path(__file__).resolve().parent.parent / "assets" / "mate.png"

_PLATFORM_LABELS = {"fixedWing": "כוכב", "rotary": "שובל", "jet": "זיק"}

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


def _draw_logo(canvas_obj) -> None:
    """Top-right corner, first page only — sized to fit inside the reserved
    top-margin strip without overlapping the classification banner (centered)
    or the title block (which starts below topMargin, in the flowable area)."""
    if not _LOGO_PATH.exists():
        return
    iw, ih = ImageReader(str(_LOGO_PATH)).getSize()
    if not iw or not ih:
        return
    target_h = 16 * mm
    target_w = target_h * iw / ih
    x = PAGE_SIZE[0] - _MARGIN - target_w
    y = PAGE_SIZE[1] - _MARGIN - target_h + 4 * mm
    canvas_obj.saveState()
    canvas_obj.drawImage(str(_LOGO_PATH), x, y, width=target_w, height=target_h, mask="auto", preserveAspectRatio=True)
    canvas_obj.restoreState()


def _draw_first_page(canvas_obj, doc) -> None:
    _draw_classification_banner(canvas_obj)
    _draw_logo(canvas_obj)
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
    platform_label = _PLATFORM_LABELS.get(meta.get("platformType") or "", "")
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
    takeoff_clock = _fmt_clock(flight.get("raw", {}).get("timeSec", [None])[0])
    story.append(_p_visual(_label_value("תאריך המראה", f"{meta.get('date', '—')} {takeoff_clock}"), "subtitle"))
    story.append(Spacer(1, 10))
    story.append(Table([[""]], colWidths=[_CONTENT_W], rowHeights=[0.6], style=TableStyle([("LINEBELOW", (0, 0), (-1, -1), 1, colors.black)])))
    story.append(Spacer(1, 10))

    # --- Section 1: Flight Data --------------------------------------------
    story += _section_heading(1, "נתוני גיחה")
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
    story += _chart_block(next_fig(), images.get("map"), "מסלול טיסה", max_height=90 * mm)
    story += _chart_block(next_fig(), images.get("altitude"), "גובה לאורך זמן")
    story += _chart_block(next_fig(), images.get("speed"), "מהירות לאורך זמן")
    story.append(PageBreak())

    # --- Section 2: Event Log ----------------------------------------------
    story += _section_heading(2, "לוג אירועים")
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
        story.append(t)
        story.append(Spacer(1, 6))
        story.append(_p("* אירוע קריטי", "caption"))
    else:
        story.append(_not_available("לא נרשמו אירועים בגיחה זו."))
    story.append(PageBreak())

    # --- Section 3: Communications ------------------------------------------
    story += _section_heading(3, "תקשורת")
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
        story.append(lt)
    story += _chart_block(next_fig(), images.get("comms"), "איכות ערוצי תקשורת לאורך זמן")
    story.append(PageBreak())

    # --- Section 4: Components ----------------------------------------------
    story += _section_heading(4, "רכיבים")
    if components:
        rows = [[_p("סטטוס", "note"), _p("רכיב", "note")]]
        for c in components:
            status = "תקין" if c.get("ok") else "לא תקין"
            rows.append([_p(status), _p(c.get("label", "—"))])
        t = Table(rows, colWidths=[_CONTENT_W * 0.5, _CONTENT_W * 0.5])
        t.setStyle(
            TableStyle(
                [
                    ("BOX", (0, 0), (-1, -1), 0.75, _RULE_BLACK),
                    ("LINEBELOW", (0, 0), (-1, 0), 1, colors.black),
                    ("LINEBELOW", (0, 1), (-1, -1), 0.3, _LINE_GRAY),
                    ("TOPPADDING", (0, 0), (-1, -1), 5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                    ("LEFTPADDING", (0, 0), (-1, -1), 8),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ]
            )
        )
        story.append(t)
    else:
        story.append(_not_available("אין נתוני רכיבים בקובץ זה."))
    story.append(PageBreak())

    # --- Section 5: Battery ---------------------------------------------------
    story += _section_heading(5, "סוללה")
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
        story += _chart_block(next_fig(), images.get("battery"), "מתח סוללה לאורך זמן")
    else:
        story.append(_not_available("אין נתוני סוללה בקובץ זה — בקרוב."))
    story.append(PageBreak())

    # --- Section 6: Fuel & Engine ----------------------------------------------
    story += _section_heading(6, "דלק ומנוע")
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
    story += _chart_block(next_fig(), images.get("engineTemp"), "חום מנוע לאורך זמן")
    story += _chart_block(next_fig(), images.get("fuelConsumption"), "צריכת דלק לאורך זמן")

    doc.build(story, onFirstPage=_draw_first_page, onLaterPages=lambda c, d: _draw_later_page(c, d, meta))
    return buf.getvalue()
