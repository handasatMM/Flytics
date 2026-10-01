"""
The "נתוני גיחה" (Flight Info) tile values.

Everything here is measured over the airborne window derived from
weight-on-wheels (see flight_window.py) rather than over the whole file, with
two deliberate exceptions called out inline: total fuel used and average fuel
consumption, which are whole-file by definition (the engine burns fuel on the
ground too, and the average is specified against the full timestamp span).
"""

from __future__ import annotations

import math

import numpy as np

from app.lib.comms_config import DISCONNECT_COMPARISON, DISCONNECT_FIELD, DISCONNECT_THRESHOLD
from app.lib.disconnections import compute_disconnection_events
from app.lib.fd_types import FlightDebriefDataset
from app.lib.flight_window import FlightWindow, compute_flight_window
from app.lib.fuel_engine_stats import fuel_liters
from app.lib.geo_distance import haversine_km
from app.lib.raw_columns_assembly import primary_altitude

# A single 1Hz-ish sample step implying more than this is a coordinate glitch
# (a dropped fix, a datum reset, a 0,0 sentinel), not real movement. Without
# this guard one bad row can add hundreds of kilometers to the total, which is
# exactly the kind of silent inflation that made the old distance untrustworthy.
_MAX_PLAUSIBLE_SEGMENT_KMH = 2000.0


def _max_with_index(values: np.ndarray, lo: int, hi: int) -> tuple[float, int]:
    """Maximum over the inclusive [lo, hi] slice and the index it occurred at.

    NaN-safe by construction: every comparison against a NaN is False, so NaN
    samples can never win, and `best_idx` stays -1 if the slice is entirely
    non-finite (callers treat that as "no reading").
    """
    best = -math.inf
    best_idx = -1
    for i in range(max(0, lo), min(hi, len(values) - 1) + 1):
        v = values[i]
        if v > best:
            best = float(v)
            best_idx = i
    return best, best_idx


def _avg_over(values: np.ndarray, lo: int, hi: int) -> float | None:
    total = 0.0
    count = 0
    for i in range(max(0, lo), min(hi, len(values) - 1) + 1):
        if math.isfinite(values[i]):
            total += float(values[i])
            count += 1
    return total / count if count else None


def _min_max_finite(values: np.ndarray) -> tuple[float, float] | None:
    lo = math.inf
    hi = -math.inf
    for v in values:
        if not math.isfinite(v):
            continue
        lo = min(lo, float(v))
        hi = max(hi, float(v))
    return (lo, hi) if math.isfinite(lo) else None


def _last_finite(values: np.ndarray) -> float | None:
    """The last real reading in a column, ignoring trailing blanks."""
    for i in range(len(values) - 1, -1, -1):
        if math.isfinite(values[i]):
            return float(values[i])
    return None


def _first_finite_at_or_before(values: np.ndarray, idx: int) -> float | None:
    """Reading at `idx`, walking backwards to the nearest earlier sample that
    actually has one — a single dropped sample at touchdown shouldn't blank
    out the fuel-at-landing tile."""
    for i in range(min(idx, len(values) - 1), -1, -1):
        if math.isfinite(values[i]):
            return float(values[i])
    return None


def compute_distance_km(lat: np.ndarray, lon: np.ndarray, time_sec: np.ndarray, lo: int, hi: int) -> float:
    """Great-circle path length over the inclusive [lo, hi] slice.

    Rewritten from the previous whole-file version, which summed every row in
    the export — including taxi, and including glitch jumps — and so reported a
    distance well above the actual sortie. Now it covers only the airborne
    window and rejects physically impossible segments.
    """
    total = 0.0
    last_lat = math.nan
    last_lon = math.nan
    last_t = math.nan

    for i in range(max(0, lo), min(hi, len(lat) - 1) + 1):
        la, lo_ = float(lat[i]), float(lon[i])
        if not (math.isfinite(la) and math.isfinite(lo_)):
            continue
        # (0, 0) is a null-island sentinel in real exports, never a real fix.
        if la == 0.0 and lo_ == 0.0:
            continue
        t = float(time_sec[i]) if i < len(time_sec) else math.nan
        if math.isfinite(last_lat):
            seg_km = haversine_km(last_lat, last_lon, la, lo_)
            dt_hr = (t - last_t) / 3600 if (math.isfinite(t) and math.isfinite(last_t)) else math.nan
            implausible = math.isfinite(dt_hr) and dt_hr > 0 and (seg_km / dt_hr) > _MAX_PLAUSIBLE_SEGMENT_KMH
            if not implausible:
                total += seg_km
        last_lat, last_lon, last_t = la, lo_, t

    return total


def _fuel_stats(flight: FlightDebriefDataset, window: FlightWindow) -> dict[str, object]:
    fuel_l = fuel_liters(flight.raw)
    time_sec = flight.raw.timeSec
    out: dict[str, object] = {}

    # Fuel used and average consumption are whole-file, per spec: the delta
    # between the highest and lowest readings anywhere in the file, over the
    # full min..max timestamp span (NOT the airborne window).
    bounds = _min_max_finite(fuel_l)
    fuel_used_l = (bounds[1] - bounds[0]) if bounds else None
    out["fuelUsedL"] = fuel_used_l

    total_hours = ((float(time_sec[-1]) - float(time_sec[0])) / 3600) if len(time_sec) else 0.0
    out["avgFuelConsumptionLph"] = (
        fuel_used_l / total_hours if (fuel_used_l is not None and total_hours > 0) else None
    )

    # Fuel at landing is read at touchdown — the WOW false->true edge — not at
    # the last row of the file, which is typically after taxi and shutdown.
    out["fuelAtLandingL"] = _first_finite_at_or_before(fuel_l, window.end_idx)
    out["fuelAtTakeoffL"] = _first_finite_at_or_before(fuel_l, window.start_idx)
    return out


def compute_overview_stats(flight: FlightDebriefDataset) -> dict[str, object]:
    raw = flight.raw
    time_sec = raw.timeSec
    n = len(time_sec)

    window = compute_flight_window(raw.weightOnWheels, time_sec, raw.speedKmh)
    lo, hi = window.start_idx, window.end_idx

    altitude = primary_altitude(raw)
    max_altitude_ft, max_alt_idx = _max_with_index(altitude, lo, hi)
    max_speed_kmh, max_speed_idx = _max_with_index(raw.speedKmh, lo, hi)

    # The source's own odometer is authoritative when it is mapped. It is a
    # monotonically incrementing per-flight total, so its LAST reading is the
    # distance flown — no reconstruction needed, and it reflects the aircraft's
    # own measurement rather than a great-circle approximation between fixes.
    #
    # Summing haversine steps only happens when that column is absent. That
    # path systematically disagrees: it cuts corners between samples, and every
    # dropped fix removes real distance.
    distance_reported_km = _last_finite(raw.flightDistanceReported)
    if distance_reported_km is not None:
        distance_km = distance_reported_km
        distance_source = "odometer"
    else:
        distance_km = compute_distance_km(raw.lat, raw.lon, time_sec, lo, hi)
        distance_source = "computed"

    disconnect_count = len(
        compute_disconnection_events(
            getattr(raw, DISCONNECT_FIELD), raw.lat, raw.lon, time_sec, DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD
        )
    )

    # משך גיחה is deliberately the file's own first-to-last timestamp span, NOT
    # the WOW-derived airborne window above — those two are different numbers
    # by design now. `window`/`lo`/`hi` still drive every other stat below
    # (distance, avg speed, max altitude, fuel-at-landing/takeoff) exactly as
    # before; only this one field stopped being window-derived.
    whole_file_duration_sec = float(time_sec[-1] - time_sec[0]) if n > 0 else 0.0

    stats: dict[str, object] = {
        "durationSec": whole_file_duration_sec,
        "windowFromWow": window.from_wow,
        "takeoffTimeSec": window.start_time_sec,
        "landingTimeSec": window.end_time_sec,
        "takeoffDurationSec": window.takeoff_duration_sec,
        "distanceKm": distance_km,
        "distanceSource": distance_source,
        "maxAltitudeFt": max_altitude_ft if math.isfinite(max_altitude_ft) else 0.0,
        "maxAltitudeTimeSec": float(time_sec[max_alt_idx]) if max_alt_idx >= 0 else None,
        "maxSpeedKmh": max_speed_kmh if math.isfinite(max_speed_kmh) else 0.0,
        "maxSpeedTimeSec": float(time_sec[max_speed_idx]) if max_speed_idx >= 0 else None,
        "avgGroundSpeedKmh": _avg_over(raw.speedKmh, lo, hi),
        "avgBatteryV": _avg_over(raw.batteryVoltage, lo, hi),
        "disconnectCount": disconnect_count,
        "rowCount": n,
    }
    stats.update(_fuel_stats(flight, window))
    return stats
