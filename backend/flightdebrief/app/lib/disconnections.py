"""Ported from src/lib/analysis/disconnections.ts."""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np


@dataclass
class DisconnectionEvent:
    index: int
    timeSec: float
    endTimeSec: float
    lat: float
    lon: float
    value: float
    altitude: float


def compute_disconnection_events(
    values: np.ndarray,
    lat: np.ndarray,
    lon: np.ndarray,
    time_sec: np.ndarray,
    comparison: str,
    threshold: float,
    altitude: np.ndarray | None = None,
) -> list[DisconnectionEvent]:
    """Run-length-encodes a chosen parameter against a threshold: one event per
    contiguous "bad" segment (at its first sample with a valid position), not
    one per raw row."""
    if not math.isfinite(threshold):
        return []
    n = len(values)
    events: list[DisconnectionEvent] = []
    in_run = False
    recorded_this_run = False
    current: DisconnectionEvent | None = None

    for i in range(n):
        v = float(values[i])
        is_bad = math.isfinite(v) and ((v < threshold) if comparison == "below" else (v > threshold))
        if is_bad:
            if not in_run:
                in_run = True
                recorded_this_run = False
                current = None
            if not recorded_this_run and math.isfinite(lat[i]) and math.isfinite(lon[i]):
                current = DisconnectionEvent(
                    index=i,
                    timeSec=float(time_sec[i]),
                    endTimeSec=float(time_sec[i]),
                    lat=float(lat[i]),
                    lon=float(lon[i]),
                    value=v,
                    altitude=float(altitude[i]) if altitude is not None else math.nan,
                )
                events.append(current)
                recorded_this_run = True
            if current is not None and math.isfinite(time_sec[i]):
                current.endTimeSec = float(time_sec[i])
        else:
            in_run = False
            current = None
    return events
