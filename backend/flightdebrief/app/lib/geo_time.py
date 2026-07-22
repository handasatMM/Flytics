"""Ported from src/lib/geo/time.ts. Only the parsing/sanitizing functions the
CSV-import pipeline actually needs — the TS file's many display/formatting
helpers (formatSeconds, formatClockTime, ...) are frontend-only and not ported."""

from __future__ import annotations

import math
import re
from datetime import datetime

import numpy as np

from app.lib.csv_parse_number import parse_numeric_cell

_DATE_HINT_ISO_RE = re.compile(r"\d{4}-\d{2}-\d{2}")
_DATE_HINT_SLASH_YMD_RE = re.compile(r"\d{4}/\d{2}/\d{2}")
_DATE_HINT_SLASH_DMY_RE = re.compile(r"\d{2}/\d{2}/\d{4}")
_T_DIGIT_RE = re.compile(r"[Tt]\s*\d")

_ISO_DASH_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})(?:\s+|T)(.+)$")
_ISO_SLASH_RE = re.compile(r"^(\d{4}/\d{2}/\d{2})(?:\s+|T)(.+)$")
_DMY_SLASH_RE = re.compile(r"^(\d{2})/(\d{2})/(\d{4})(?:\s+|T)(.+)$")


def _part_seconds(p: str) -> float:
    return parse_numeric_cell(p)


def _try_parse_absolute_datetime_unix_seconds(s: str) -> float:
    """Calendar date/time -> Unix seconds. Supports ISO
    (`2024-01-15T10:30:00`, `2024-01-15 10:30:00`, trailing Z / offset)."""
    t = s.strip()
    if not t:
        return math.nan

    has_date_hint = bool(
        _DATE_HINT_ISO_RE.search(t) or _DATE_HINT_SLASH_YMD_RE.search(t) or _DATE_HINT_SLASH_DMY_RE.search(t)
    )
    if not has_date_hint and not _T_DIGIT_RE.search(t):
        return math.nan

    normalized = _ISO_DASH_RE.sub(r"\1T\2", t)
    m = _ISO_SLASH_RE.match(normalized)
    if m:
        normalized = f"{m.group(1).replace('/', '-')}T{m.group(2)}"
    m = _DMY_SLASH_RE.match(normalized)
    if m:
        day, month, year, rest = m.group(1), m.group(2), m.group(3), m.group(4)
        normalized = f"{year}-{month}-{day}T{rest}"

    try:
        iso = normalized[:-1] + "+00:00" if normalized.endswith("Z") else normalized
        dt = datetime.fromisoformat(iso)
    except ValueError:
        return math.nan

    # A naive `datetime` (no explicit offset) is treated by `.timestamp()` as
    # local time, matching Node's `Date.parse` default for date strings with
    # no timezone.
    try:
        return dt.timestamp()
    except (OverflowError, ValueError):
        return math.nan


def parse_ts_to_seconds(ts: object) -> float:
    """Parse hh:mm:ss (or h:mm:ss, mm:ss, seconds), numeric epoch seconds, or
    calendar datetime -> seconds. Datetimes return absolute Unix seconds."""
    if not isinstance(ts, str):
        return math.nan
    s = ts.strip()
    if s == "":
        return math.nan

    absolute = _try_parse_absolute_datetime_unix_seconds(s)
    if math.isfinite(absolute):
        return absolute

    if ":" not in s:
        n = _part_seconds(s)
        return n if math.isfinite(n) else math.nan

    parts = s.split(":")
    if len(parts) == 2:
        m = _part_seconds(parts[0])
        sec = _part_seconds(parts[1])
        if not (math.isfinite(m) and math.isfinite(sec)):
            return math.nan
        return m * 60 + sec
    if len(parts) == 3:
        h = _part_seconds(parts[0])
        m = _part_seconds(parts[1])
        sec = _part_seconds(parts[2])
        if not (math.isfinite(h) and math.isfinite(m) and math.isfinite(sec)):
            return math.nan
        return h * 3600 + m * 60 + sec
    return math.nan


def sanitize_monotonic_time_sec(t: np.ndarray) -> None:
    """Forward-fill NaN timestamps and keep the series monotonic, in place."""
    n = len(t)
    if n == 0:
        return
    last = float(t[0]) if math.isfinite(t[0]) else 0.0
    for i in range(n):
        if not math.isfinite(t[i]):
            t[i] = last
        else:
            last = float(t[i])
    for i in range(1, n):
        if t[i] < t[i - 1]:
            t[i] = t[i - 1]
