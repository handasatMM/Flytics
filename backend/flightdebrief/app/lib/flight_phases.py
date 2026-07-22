"""Ported from src/flightdebrief/lib/flightPhases.ts. `PHASE_COLORS`/`PHASE_LABELS`
are frontend display constants and stay in the (trimmed) TS file — not ported here."""

from __future__ import annotations

import math

import numpy as np


def compute_flight_phase_segments(altitude: np.ndarray, time_sec: np.ndarray) -> list[dict[str, object]]:
    """Generic climb / cruise / descent split from an altitude series: phase 1
    (climb) ends at the first point reaching 90% of the flight's max altitude,
    phase 3 (descent) starts at the last such point, everything between is
    phase 2 (cruise)."""
    n = len(altitude)
    if n == 0:
        return []

    max_alt = -math.inf
    for i in range(n):
        if altitude[i] > max_alt:
            max_alt = altitude[i]
    threshold = max_alt * 0.9

    climb_end_idx = n - 1
    for i in range(n):
        if altitude[i] >= threshold:
            climb_end_idx = i
            break
    descent_start_idx = 0
    for i in range(n - 1, -1, -1):
        if altitude[i] >= threshold:
            descent_start_idx = i
            break
    if descent_start_idx < climb_end_idx:
        descent_start_idx = climb_end_idx

    segments: list[dict[str, object]] = [
        {
            "phase": 1,
            "startIdx": 0,
            "endIdx": climb_end_idx,
            "startTimeSec": float(time_sec[0]),
            "endTimeSec": float(time_sec[climb_end_idx]),
        }
    ]
    if descent_start_idx > climb_end_idx:
        segments.append(
            {
                "phase": 2,
                "startIdx": climb_end_idx,
                "endIdx": descent_start_idx,
                "startTimeSec": float(time_sec[climb_end_idx]),
                "endTimeSec": float(time_sec[descent_start_idx]),
            }
        )
    segments.append(
        {
            "phase": 3,
            "startIdx": descent_start_idx,
            "endIdx": n - 1,
            "startTimeSec": float(time_sec[descent_start_idx]),
            "endTimeSec": float(time_sec[n - 1]),
        }
    )
    return segments
