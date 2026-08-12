"""Ported from src/flightdebrief/lib/fuelEngineStats.ts, extended for the
real-world schema's engine load / fuel temperature readings."""

from __future__ import annotations

import math

import numpy as np

from app.lib.fd_types import FlightDebriefDataset, FlightDebriefRawColumns
from app.lib.stats_utils import avg_finite, has_any_finite

_DEFAULT_CAPACITY_L = 220.0


def fuel_tank_capacity_l(raw: FlightDebriefRawColumns) -> float:
    arr = raw.fuelCapacityLiters
    for i in range(len(arr)):
        if math.isfinite(arr[i]) and arr[i] > 0:
            return float(arr[i])
    return _DEFAULT_CAPACITY_L


def fuel_liters(raw: FlightDebriefRawColumns) -> np.ndarray:
    """Fuel as liters, whichever way the source file expresses it: a direct
    absolute reading when present, otherwise the percentage scaled by tank
    capacity.

    Single definition shared by the overview tiles and the series handed to the
    frontend, so the fuel graph and the fuel numbers drawn beside it can never
    disagree about what "fuel" means.
    """
    if has_any_finite(raw.fuelLevelAbs):
        return raw.fuelLevelAbs.astype(np.float64)
    return raw.fuelPercent.astype(np.float64) / 100.0 * fuel_tank_capacity_l(raw)


def compute_fuel_engine_stats(flight: FlightDebriefDataset) -> dict[str, float]:
    raw = flight.raw
    fuel_percent = raw.fuelPercent
    capacity_l = fuel_tank_capacity_l(raw)
    # Unguarded against NaN, same as the original — battery_stats guards, this doesn't.
    takeoff_pct = float(fuel_percent[0]) if len(fuel_percent) else 0.0
    landing_pct = float(fuel_percent[-1]) if len(fuel_percent) else 0.0
    stats: dict[str, float] = {
        "capacityL": capacity_l,
        "fuelAtTakeoffL": (takeoff_pct / 100) * capacity_l,
        "fuelAtLandingL": (landing_pct / 100) * capacity_l,
    }
    if has_any_finite(raw.engineLoad):
        stats["avgEngineLoad"] = avg_finite(raw.engineLoad)
    if has_any_finite(raw.fuelTemp):
        stats["avgFuelTemp"] = avg_finite(raw.fuelTemp)
    return stats


def compute_fuel_consumption_series(flight: FlightDebriefDataset) -> list[list[float]]:
    """Fuel consumption rate (L/hr) over time, as [timeMs, rate] pairs — a
    smoothed centered derivative of the fuel level."""
    time_sec, fuel_percent = flight.raw.timeSec, flight.raw.fuelPercent
    capacity_l = fuel_tank_capacity_l(flight.raw)
    n = len(time_sec)
    window_sec = 120
    out: list[list[float]] = []

    for i in range(n):
        t = time_sec[i]
        lo, hi = i, i
        while lo > 0 and t - time_sec[lo - 1] < window_sec / 2:
            lo -= 1
        while hi < n - 1 and time_sec[hi + 1] - t < window_sec / 2:
            hi += 1
        dt_hr = (time_sec[hi] - time_sec[lo]) / 3600
        if dt_hr <= 0:
            continue
        d_liters = ((float(fuel_percent[lo]) - float(fuel_percent[hi])) / 100) * capacity_l
        out.append([float(t) * 1000, max(0.0, d_liters / dt_hr)])
    return out
