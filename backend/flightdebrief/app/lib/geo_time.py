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

# Whitespace between the time and a trailing UTC offset ("...:00 +00:00").
_SPACE_BEFORE_OFFSET_RE = re.compile(r"\s+(?=(?:[+-]\d{2}:?\d{2}|Z)$)")
# Fractional seconds. Safe to match anywhere in the string: a date uses `-` or
# `/` as separators, so a dot followed by digits is only ever the fraction.
_FRACTIONAL_SECONDS_RE = re.compile(r"\.(\d+)")


def _normalize_fraction_and_offset(s: str) -> str:
    """Makes a datetime string digestible by `datetime.fromisoformat`.

    Two real-world variations broke it before, and both failed *silently* —
    the row parsed as NaN and got forward-filled into a flat timestamp series:

      * Fractional seconds with anything other than exactly 6 digits.
        `...06:00:00.000 +00:00` (milliseconds — what Excel and most DB
        exports emit) parsed as NaN while the same value with 6 digits
        parsed fine.
      * A space between the time and the offset, which only survived when
        the fraction happened to be 6 digits long.

    Both are normalized here rather than in the caller so every entry point
    (Timestamp role, Date+Time roles, event parsing) benefits identically.
    """
    out = _SPACE_BEFORE_OFFSET_RE.sub("", s)
    # Pad/truncate to the 6 digits fromisoformat wants. Truncating rather than
    # rounding keeps this monotonic, which the sanitizer downstream relies on.
    return _FRACTIONAL_SECONDS_RE.sub(lambda m: "." + m.group(1)[:6].ljust(6, "0"), out)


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

    normalized = _normalize_fraction_and_offset(normalized)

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
