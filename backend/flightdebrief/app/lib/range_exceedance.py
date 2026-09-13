"""
Detects a numeric role's value going outside an admin-configured min/max
range (see column_thresholds_store.py) for a contiguous stretch — modeled on
disconnections.py's compute_disconnection_events, but two-sided (min and/or
max) and without lat/lon bookkeeping of its own: the map-marker feature that
shows a selected event's location (StaticMapCanvas.tsx) already resolves
lat/lon by nearest timestamp independently of what's stored on the event, so
an exceedance event only needs a time range.

Unlike the comms-disconnect detector's 3-minute floor (MIN_DISCONNECT_SEC in
event_log.py), no minimum duration is applied here — a hard limit being
crossed even briefly is still worth flagging.
"""

from __future__ import annotations

import math

import numpy as np

from app.lib.fd_roles import FLIGHTDEBRIEF_ROLES
from app.lib.fd_types import FlightDebriefDataset

_ROLE_LABEL = {r.id: r.label for r in FLIGHTDEBRIEF_ROLES}

Bounds = dict[str, float | None]


def _runs_where(values: np.ndarray, time_sec: np.ndarray, is_bad, extreme) -> list[tuple[float, float, float]]:
    """[(startTimeSec, endTimeSec, worstValue), ...] for each contiguous run
    where `is_bad(value)` holds at a finite value and a finite timestamp.
    `worstValue` is whichever sample in the run `extreme` (`min` or `max`)
    picks — the deepest point of the excursion, so the label can say how far
    past the limit it actually got, not just that it crossed it."""
    runs: list[tuple[float, float, float]] = []
    start: float | None = None
    end = 0.0
    worst = 0.0
    for i in range(len(values)):
        v = float(values[i])
        t = float(time_sec[i])
        active = math.isfinite(v) and math.isfinite(t) and is_bad(v)
        if active:
            worst = v if start is None else extreme(worst, v)
            if start is None:
                start = t
            end = t
        elif start is not None:
            runs.append((start, end, worst))
            start = None
    if start is not None:
        runs.append((start, end, worst))
    return runs


def compute_range_exceedance_events(
    flight: FlightDebriefDataset,
    thresholds: dict[str, Bounds],
) -> list[dict[str, object]]:
    """One event-log-shaped row per contiguous stretch where a thresholded
    role's value is below its configured min or above its configured max —
    the label states what exceeded and by how much, nothing else, since it's
    what the חריגות בגיחה card renders verbatim as its whole content."""
    raw = flight.raw
    time_sec = raw.timeSec
    events: list[dict[str, object]] = []

    for role_id, bounds in thresholds.items():
        values = getattr(raw, role_id, None)
        if values is None:
            continue
        label = _ROLE_LABEL.get(role_id, role_id)
        min_v, max_v = bounds.get("min"), bounds.get("max")

        if min_v is not None:
            for start, end, worst in _runs_where(values, time_sec, lambda v, m=min_v: v < m, min):
                events.append({
                    "timeSec": start,
                    "durationSec": max(0.0, end - start),
                    "label": f"{label}: {round(min_v - worst, 1):g} מתחת למינימום ({min_v:g})",
                    "severity": "critical",
                })
        if max_v is not None:
            for start, end, worst in _runs_where(values, time_sec, lambda v, m=max_v: v > m, max):
                events.append({
                    "timeSec": start,
                    "durationSec": max(0.0, end - start),
                    "label": f"{label}: {round(worst - max_v, 1):g} מעל למקסימום ({max_v:g})",
                    "severity": "critical",
                })

    return events
