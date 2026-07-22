"""Ported from src/flightdebrief/lib/rawColumnsAssembly.ts."""

from __future__ import annotations

import math
import re
from datetime import datetime

import numpy as np

from app.lib.fd_types import ExtraColumn, FlightDebriefRawColumns, PlatformType

CORE_ROLE_STORAGE: dict[str, str] = {
    "date": "string",
    "time": "TimeSec",
    "timestamp": "TimeSec",
    "lat": "Float64",
    "lon": "Float64",
    "altitude": "Float64",
    "altitudeGps": "Float64",
    "altitudeReported": "Float64",
    "speedKmh": "Float32",
    "fuelPercent": "Float32",
    "fuelLevelAbs": "Float32",
    "fuelTemp": "Float32",
    "batteryVoltage": "Float32",
    "engineTempC": "Float32",
    "engineLoad": "Float32",
    "channel1Quality": "Float32",
    "channel2Quality": "Float32",
    "channel3Quality": "Float32",
    "gpsBlocked": "string",
    "gpsSatellites": "Float32",
    "link1Loss": "string",
    "link2Loss": "string",
    "satLinkLoss": "string",
    "gps1Fail": "string",
    "gps2Fail": "string",
    "insGpsFail": "string",
    "gpsJammingAlert": "string",
    "flightMode": "Float32",
    "tailNumber": "string",
    "sortieId": "string",
    "platformType": "string",
    "component1Fault": "string",
    "component2Fault": "string",
    "component3Fault": "string",
    "component4Fault": "string",
    "fuelCapacityLiters": "Float32",
}

_DATE_RE = re.compile(r"^(\d{1,2})[/\-](\d{1,2})[/\-](\d{4})$")
_ROTARY_RE = re.compile(r"rotor|heli|רוטור|מסוק|רחפן")
_JET_RE = re.compile(r"jet|סילון")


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
    the CSV, no override) — previously this silently defaulted to "fixedWing"
    for every such flight, which reads as real data even though nothing about
    the platform was actually known."""
    s = (raw or "").strip().lower()
    if not s:
        return None
    if _ROTARY_RE.search(s):
        return "rotary"
    if _JET_RE.search(s):
        return "jet"
    return "fixedWing"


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
    altitude_reported = _as_f64(core.get("altitudeReported"), n)
    # Legacy single `altitude` field backfilled from whichever named altitude
    # source is present, so overview_stats/flight_phases (which only ever read
    # `raw.altitude`) keep working unchanged. Preference order is arbitrary
    # among real sources; a future barometer source just extends this chain.
    if n > 0 and not bool(np.any(np.isfinite(altitude))):
        if bool(np.any(np.isfinite(altitude_gps))):
            altitude = altitude_gps
        elif bool(np.any(np.isfinite(altitude_reported))):
            altitude = altitude_reported

    return FlightDebriefRawColumns(
        timeSec=time_sec,
        lat=_as_f64(core.get("lat"), n),
        lon=_as_f64(core.get("lon"), n),
        altitude=altitude,
        speedKmh=_as_f32(core.get("speedKmh"), n),
        fuelPercent=_as_f32(core.get("fuelPercent"), n),
        batteryVoltage=_as_f32(core.get("batteryVoltage"), n),
        engineTempC=_as_f32(core.get("engineTempC"), n),
        channel1Quality=_as_f32(core.get("channel1Quality"), n),
        channel2Quality=_as_f32(core.get("channel2Quality"), n),
        channel3Quality=_as_f32(core.get("channel3Quality"), n),
        gpsBlocked=_as_str_arr(core.get("gpsBlocked"), n),
        gpsSatellites=_as_f32(core.get("gpsSatellites"), n),
        tailNumber=_as_str_arr(core.get("tailNumber"), n),
        sortieId=_as_str_arr(core.get("sortieId"), n),
        platformType=_as_str_arr(core.get("platformType"), n),
        component1Fault=_as_str_arr(core.get("component1Fault"), n),
        component2Fault=_as_str_arr(core.get("component2Fault"), n),
        component3Fault=_as_str_arr(core.get("component3Fault"), n),
        component4Fault=_as_str_arr(core.get("component4Fault"), n),
        fuelCapacityLiters=_as_f32(core.get("fuelCapacityLiters"), n),
        altitudeGps=altitude_gps,
        altitudeReported=altitude_reported,
        fuelLevelAbs=_as_f32(core.get("fuelLevelAbs"), n),
        fuelTemp=_as_f32(core.get("fuelTemp"), n),
        engineLoad=_as_f32(core.get("engineLoad"), n),
        flightMode=_as_f32(core.get("flightMode"), n),
        link1Loss=_as_str_arr(core.get("link1Loss"), n),
        link2Loss=_as_str_arr(core.get("link2Loss"), n),
        satLinkLoss=_as_str_arr(core.get("satLinkLoss"), n),
        gps1Fail=_as_str_arr(core.get("gps1Fail"), n),
        gps2Fail=_as_str_arr(core.get("gps2Fail"), n),
        insGpsFail=_as_str_arr(core.get("insGpsFail"), n),
        gpsJammingAlert=_as_str_arr(core.get("gpsJammingAlert"), n),
        extras=extras_typed,
    )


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

    def pick_f64(arr: np.ndarray) -> np.ndarray:
        return np.array([arr[i] for i in indices], dtype=np.float64)

    def pick_f32(arr: np.ndarray) -> np.ndarray:
        return np.array([arr[i] for i in indices], dtype=np.float32)

    extras: dict[str, ExtraColumn] = {}
    for col, ex in raw.extras.items():
        if ex.kind == "numeric":
            extras[col] = ExtraColumn(kind="numeric", label=ex.label, values=pick_f64(ex.values), unit=ex.unit)
        else:
            extras[col] = ExtraColumn(kind="string", label=ex.label, values=pick_list(ex.values))

    return FlightDebriefRawColumns(
        timeSec=pick_f64(raw.timeSec),
        lat=pick_f64(raw.lat),
        lon=pick_f64(raw.lon),
        altitude=pick_f64(raw.altitude),
        speedKmh=pick_f32(raw.speedKmh),
        fuelPercent=pick_f32(raw.fuelPercent),
        batteryVoltage=pick_f32(raw.batteryVoltage),
        engineTempC=pick_f32(raw.engineTempC),
        channel1Quality=pick_f32(raw.channel1Quality),
        channel2Quality=pick_f32(raw.channel2Quality),
        channel3Quality=pick_f32(raw.channel3Quality),
        gpsBlocked=pick_list(raw.gpsBlocked),
        gpsSatellites=pick_f32(raw.gpsSatellites),
        tailNumber=pick_list(raw.tailNumber),
        sortieId=pick_list(raw.sortieId),
        platformType=pick_list(raw.platformType),
        component1Fault=pick_list(raw.component1Fault),
        component2Fault=pick_list(raw.component2Fault),
        component3Fault=pick_list(raw.component3Fault),
        component4Fault=pick_list(raw.component4Fault),
        fuelCapacityLiters=pick_f32(raw.fuelCapacityLiters),
        altitudeGps=pick_f64(raw.altitudeGps),
        altitudeReported=pick_f64(raw.altitudeReported),
        fuelLevelAbs=pick_f32(raw.fuelLevelAbs),
        fuelTemp=pick_f32(raw.fuelTemp),
        engineLoad=pick_f32(raw.engineLoad),
        flightMode=pick_f32(raw.flightMode),
        link1Loss=pick_list(raw.link1Loss),
        link2Loss=pick_list(raw.link2Loss),
        satLinkLoss=pick_list(raw.satLinkLoss),
        gps1Fail=pick_list(raw.gps1Fail),
        gps2Fail=pick_list(raw.gps2Fail),
        insGpsFail=pick_list(raw.insGpsFail),
        gpsJammingAlert=pick_list(raw.gpsJammingAlert),
        extras=extras,
    )
