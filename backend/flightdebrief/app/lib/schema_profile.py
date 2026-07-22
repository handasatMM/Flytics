"""Column profiling, ported from src/lib/schema/profile.ts."""

from __future__ import annotations

import math
import re
from dataclasses import dataclass

from app.lib.csv_parse_number import parse_numeric_cell

_SAMPLE_UNIQUE_CAP = 50
_TIMESTAMP_RE = re.compile(
    r"^\d{1,3}:[0-5]?\d:[0-5]?\d(\.\d+)?$|^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}"
)
_NAME_LOOKS_TIMEY_RE = re.compile(r"\bts\b|\btime\b|\bdate\b|timestamp")
_ANGLE_NAME_RE = re.compile(r"heading|yaw|azimuth|course|bearing")


@dataclass
class ColumnProfile:
    name: str
    sample_count: int
    non_null_count: int
    inferred_type: str
    examples: list[str]
    numeric_parse_rate: float
    timestamp_parse_rate: float
    numeric_range: dict[str, float] | None = None
    unique_values: int | None = None


def _try_parse_numeric(v: str) -> float | None:
    s = v.strip()
    if s == "":
        return None
    n = parse_numeric_cell(s)
    return n if math.isfinite(n) else None


def _try_parse_timestamp(v: str) -> bool:
    return _TIMESTAMP_RE.match(v.strip()) is not None


def profile_column(name: str, values: list[str]) -> ColumnProfile:
    numeric_hits = 0
    timestamp_hits = 0
    non_null_count = 0
    min_v = math.inf
    max_v = -math.inf
    unique: set[str] = set()
    examples: list[str] = []

    for raw in values:
        if raw is None:
            continue
        trimmed = str(raw).strip()
        if trimmed == "":
            continue
        non_null_count += 1

        if len(examples) < 5:
            examples.append(trimmed)
        if len(unique) < _SAMPLE_UNIQUE_CAP:
            unique.add(trimmed)

        numeric = _try_parse_numeric(trimmed)
        if numeric is not None:
            numeric_hits += 1
            if numeric < min_v:
                min_v = numeric
            if numeric > max_v:
                max_v = numeric
        if _try_parse_timestamp(trimmed):
            timestamp_hits += 1

    numeric_rate = numeric_hits / non_null_count if non_null_count > 0 else 0.0
    timestamp_rate = timestamp_hits / non_null_count if non_null_count > 0 else 0.0

    name_lower = name.lower()
    name_looks_timey = _NAME_LOOKS_TIMEY_RE.search(name_lower) is not None

    if timestamp_rate >= 0.9 and name_looks_timey:
        inferred_type = "timestamp"
    elif numeric_rate >= 0.95:
        inferred_type = "angle_deg" if _ANGLE_NAME_RE.search(name_lower) else "numeric"
    elif len(unique) <= 20 and len(unique) < non_null_count * 0.1:
        inferred_type = "categorical"
    elif numeric_rate >= 0.5:
        inferred_type = "numeric"
    else:
        inferred_type = "text"

    profile = ColumnProfile(
        name=name,
        sample_count=len(values),
        non_null_count=non_null_count,
        inferred_type=inferred_type,
        examples=examples,
        unique_values=len(unique),
        numeric_parse_rate=numeric_rate,
        timestamp_parse_rate=timestamp_rate,
    )
    if numeric_hits > 0 and math.isfinite(min_v) and math.isfinite(max_v):
        profile.numeric_range = {"min": min_v, "max": max_v}
    return profile


def profile_dataset(rows: list[dict[str, str]], headers: list[str]) -> list[ColumnProfile]:
    columns: dict[str, list[str]] = {h: [] for h in headers}
    for row in rows:
        for h in headers:
            columns[h].append(row.get(h, ""))
    return [profile_column(h, columns[h]) for h in headers]
