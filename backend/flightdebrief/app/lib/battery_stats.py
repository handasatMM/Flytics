"""Ported from src/flightdebrief/lib/batteryStats.ts."""

from __future__ import annotations

import math

from app.lib.fd_types import FlightDebriefDataset


def compute_battery_stats(flight: FlightDebriefDataset) -> dict[str, float]:
    v = flight.raw.batteryVoltage
    initial_v = math.nan
    final_v = math.nan
    min_v = math.inf
    for i in range(len(v)):
        if not math.isfinite(v[i]):
            continue
        if not math.isfinite(initial_v):
            initial_v = float(v[i])
        final_v = float(v[i])
        if v[i] < min_v:
            min_v = float(v[i])
    if not math.isfinite(min_v):
        min_v = 0.0
    drop_v = initial_v - final_v if (math.isfinite(initial_v) and math.isfinite(final_v)) else 0.0
    drop_pct = (drop_v / initial_v) * 100 if (math.isfinite(initial_v) and initial_v != 0) else 0.0
    return {
        "initialV": initial_v if math.isfinite(initial_v) else 0.0,
        "finalV": final_v if math.isfinite(final_v) else 0.0,
        "minV": min_v,
        "dropV": drop_v,
        "dropPct": drop_pct,
    }
