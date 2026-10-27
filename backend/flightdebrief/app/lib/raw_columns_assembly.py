"""Ported from src/flightdebrief/lib/rawColumnsAssembly.ts."""

from __future__ import annotations

import math
import re
from datetime import datetime

import numpy as np

from app.lib.fd_types import ExtraColumn, FlightDebriefRawColumns, PlatformType, column_field_names
from app.lib.platform_ids import LEGACY_PLATFORM_IDS, PLATFORM_IDS

CORE_ROLE_STORAGE: dict[str, str] = {
    "date": "string",
    "time": "TimeSec",
    "timestamp": "TimeSec",
    "lat": "Float64",
    "lon": "Float64",
    "altitude": "Float64",
    "altitudeGps": "Float64",
    "speedKmh": "Float32",
    "fuelPercent": "Float32",
    "fuelLevelAbs": "Float32",
    "batteryVoltage": "Float32",
    "engineTempC": "Float32",
    "channel1Quality": "Float32",
    "channel2Quality": "Float32",
    "channel3Quality": "Float32",
    "gpsSatellites": "Float32",
    "link1Loss": "string",
    "link2Loss": "string",
    "satLinkLoss": "string",
    "flightMode": "Float32",
    "tailNumber": "string",
    "sortieId": "string",
    "platformType": "string",
    "fuelCapacityLiters": "Float32",
    # Real-world DB schema — see fd_types._OPTIONAL_COLUMN_KINDS (kinds must
    # agree) and fd_roles.FLIGHTDEBRIEF_ROLES (ids must agree).
    "weightOnWheels": "string",
    "takshalConnection": "string",
    "gps1Jam": "string",
    "gps2Jam": "string",
    "insGpsJam": "string",
    "satLinkLossOver3m": "string",
    "mainCommLossOver3m": "string",
    "secondaryCommLossOver3m": "string",
    "flightDistanceReported": "Float64",
    "antennaAngleUpper": "Float32",
    "antennaAngleLower": "Float32",
    "mainCommEventCount": "Float32",
    "secondaryCommEventCount": "Float32",
    "satCommEventCount": "Float32",
    "mainCommOn": "string",
    "secondaryCommOn": "string",
    "satCommOn": "string",
}

_DATE_RE = re.compile(r"^(\d{1,2})[/\-](\d{1,2})[/\-](\d{4})$")
_ROTARY_RE = re.compile(r"rotor|heli|רוטור|מסוק|רחפן")
_JET_RE = re.compile(r"jet|סילון")
# Lower-cased current and legacy ids -> current id.
_KNOWN_PLATFORM_IDS = {
    **{p.lower(): p for p in PLATFORM_IDS},
    **{old.lower(): new for old, new in LEGACY_PLATFORM_IDS.items()},
}


def parse_date_ddmmyyyy_to_midnight_epoch_sec(date_str: str) -> float:
    """Parses dd/mm/yyyy (or dd-mm-yyyy) as a local midnight, in epoch seconds."""
    m = _DATE_RE.match(date_str.strip())
    if not m:
        return math.nan
    day, month, year = int(m.group(1)), int(m.group(2)), int(m.group(3))
    try:
        d = datetime(year, month, day, 0, 0, 0, 0)
    except ValueError:
        return math.nan
    try:
        return d.timestamp()
    except (OverflowError, ValueError):
        return math.nan


def epoch_sec_to_iso_date(sec: float) -> str:
    if not math.isfinite(sec):
        return "—"
    d = datetime.fromtimestamp(sec)
    return f"{d.year:04d}-{d.month:02d}-{d.day:02d}"


def most_common(values: list[str]) -> str | None:
    counts: dict[str, int] = {}
    for v in values:
        t = (v or "").strip()
        if not t:
            continue
        counts[t] = counts.get(t, 0) + 1
    best: str | None = None
    best_count = 0
    for v, c in counts.items():
        if c > best_count:
            best = v
            best_count = c
    return best


def normalize_platform_type(raw: str | None) -> PlatformType | None:
    """None when there's no genuine platform-type signal at all (no column in
    the CSV, no override) — previously this silently defaulted to "kokhav"
    for every such flight, which reads as real data even though nothing about
    the platform was actually known."""
    s = (raw or "").strip().lower()
    if not s:
        return None
    # A column that already holds a platform id (current or pre-rename) is
    # taken at its word rather than run through the keyword guess below.
    known = _KNOWN_PLATFORM_IDS.get(s)
    if known:
        return known  # type: ignore[return-value]
    if _ROTARY_RE.search(s):
        return "shoval"
    if _JET_RE.search(s):
        return "zeek"
    return "kokhav"


def _as_f64(v: object, n: int) -> np.ndarray:
    if isinstance(v, np.ndarray) and v.dtype == np.float64:
        return v
    return np.full(n, np.nan, dtype=np.float64)


def _as_f32(v: object, n: int) -> np.ndarray:
    if isinstance(v, np.ndarray) and v.dtype == np.float32:
        return v
    return np.full(n, np.nan, dtype=np.float32)


def _as_str_arr(v: object, n: int) -> list[str]:
    return list(v) if isinstance(v, list) else [""] * n


def assemble_raw_columns(
    core: dict[str, object],
    extras: dict[str, dict[str, object]],
) -> FlightDebriefRawColumns:
    time_of_day_sec: np.ndarray = core["time"]  # type: ignore[assignment]
    date_strs: list[str] = core["date"]  # type: ignore[assignment]
    timestamp_arr: np.ndarray | None = core.get("timestamp")  # type: ignore[assignment]
    n = len(time_of_day_sec)

    time_sec = np.zeros(n, dtype=np.float64)
    # A combined `timestamp` column (real-world schema) takes priority over
    # the separate Date+Time merge (generic/demo schema) when it has any data.
    if timestamp_arr is not None and n > 0 and bool(np.any(np.isfinite(timestamp_arr))):
        time_sec[:] = timestamp_arr
    else:
        for i in range(n):
            midnight = parse_date_ddmmyyyy_to_midnight_epoch_sec(date_strs[i] if i < len(date_strs) else "")
            tod = time_of_day_sec[i]
            time_sec[i] = midnight + (tod if math.isfinite(tod) else 0.0) if math.isfinite(midnight) else math.nan

    extras_typed: dict[str, ExtraColumn] = {}
    for col, ex in extras.items():
        if ex["kind"] == "numeric":
            extras_typed[col] = ExtraColumn(kind="numeric", label=ex["label"], values=ex["values"])
        else:
            extras_typed[col] = ExtraColumn(kind="string", label=ex["label"], values=ex["values"])

    altitude = _as_f64(core.get("altitude"), n)
    altitude_gps = _as_f64(core.get("altitudeGps"), n)
    # Legacy single `altitude` field backfilled from GPS when the legacy field
    # itself is empty, so any code still reading `raw.altitude` directly gets
    # a usable value. GPS is the app-wide authoritative height indicator (see
    # primary_altitude(), which every real calculation actually goes through
    # and applies this same GPS-first preference at the point of use).
    if n > 0 and not bool(np.any(np.isfinite(altitude))) and bool(np.any(np.isfinite(altitude_gps))):
        altitude = altitude_gps

    # Every remaining column is copied across generically, driven by
    # CORE_ROLE_STORAGE, so adding a role never means editing this function.
    # `timeSec` is derived above, and `altitude`/`altitudeGps` were resolved
    # above (the legacy-altitude backfill), so all three are pre-seeded here.
    kwargs: dict[str, object] = {
        "timeSec": time_sec,
        "altitude": altitude,
        "altitudeGps": altitude_gps,
    }
    for name in column_field_names():
        if name in kwargs:
            continue
        storage = CORE_ROLE_STORAGE.get(name)
        value = core.get(name)
        if storage == "string":
            kwargs[name] = _as_str_arr(value, n)
        elif storage == "Float32":
            kwargs[name] = _as_f32(value, n)
        else:
            kwargs[name] = _as_f64(value, n)

    return FlightDebriefRawColumns(extras=extras_typed, **kwargs)  # type: ignore[arg-type]


def split_by_tail_number(raw: FlightDebriefRawColumns) -> list[dict[str, object]]:
    """When Tail number has more than one distinct value, splits into one
    dataset per tail — each becomes its own flight record."""
    tails = raw.tailNumber
    distinct = {t.strip() for t in tails if t.strip() != ""}
    if len(distinct) <= 1:
        return [{"tail": None, "raw": raw}]

    indices_by_tail: dict[str, list[int]] = {}
    for i, t in enumerate(tails):
        tt = (t or "").strip()
        if not tt:
            continue
        indices_by_tail.setdefault(tt, []).append(i)

    return [{"tail": tail, "raw": slice_raw_columns(raw, indices)} for tail, indices in indices_by_tail.items()]


def slice_raw_columns(raw: FlightDebriefRawColumns, indices: list[int]) -> FlightDebriefRawColumns:
    def pick_list(arr: list[str]) -> list[str]:
        return [arr[i] for i in indices]

    def pick_num(arr: np.ndarray) -> np.ndarray:
        return np.array([arr[i] for i in indices], dtype=arr.dtype)

    def pick_any(value: object) -> object:
        return pick_num(value) if isinstance(value, np.ndarray) else pick_list(value)  # type: ignore[arg-type]

    extras: dict[str, ExtraColumn] = {}
    for col, ex in raw.extras.items():
        if ex.kind == "numeric":
            extras[col] = ExtraColumn(kind="numeric", label=ex.label, values=pick_num(ex.values), unit=ex.unit)
        else:
            extras[col] = ExtraColumn(kind="string", label=ex.label, values=pick_list(ex.values))

    # Driven off the dataclass's own field list (and each column's actual
    # dtype) rather than a hand-written copy of it: the previous explicit
    # version had to be edited for every new role, and silently dropped any
    # column whose line was forgotten.
    sliced = {name: pick_any(getattr(raw, name)) for name in column_field_names()}
    return FlightDebriefRawColumns(extras=extras, **sliced)  # type: ignore[arg-type]


# Preference order for "the" altitude of a flight — GPS altitude is the
# app-wide authoritative height indicator; barometric is only a fallback when
# GPS isn't mapped or is entirely empty for this file. Matches the order
# build_flight_bundle offers the sources to the chart, which is the point: the
# maximum-altitude tile and the chart must read the SAME series.
_ALTITUDE_PREFERENCE = ("altitudeGps", "altitude")


def primary_altitude(raw: FlightDebriefRawColumns) -> np.ndarray:
    """The altitude series the app treats as authoritative.

    Every altitude figure — the maximum-height tile, the moment of maximum
    height in the event log, the climb/cruise/descent split — must come from
    this, because it is the series the chart plots by default.

    Reading `raw.altitude` directly is what broke that. A source mapping BOTH a
    barometric column and a GPS column put the barometer in `raw.altitude` and
    GPS first in the chart's list, so the chart showed 4,000 ft while the tile
    reported the barometer's 1 ft and the event log timestamped the peak of a
    flat, meaningless column. The legacy backfill only filled `raw.altitude`
    when it was entirely empty, so a mapped-but-useless column silently won.
    """
    for name in _ALTITUDE_PREFERENCE:
        values = getattr(raw, name, None)
        if isinstance(values, np.ndarray) and bool(np.any(np.isfinite(values))):
            return values
    return raw.altitude
