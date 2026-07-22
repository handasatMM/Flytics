"""
Generalizes the old fixed climb/cruise/descent 3-phase bar (flight_phases.py)
into a bar segmented by however many distinct `flight_mode` codes a real flight
actually reports. There's no fixed code->color dictionary — colors are
assigned from a palette in first-encounter order, per flight, exactly as
requested ("every flight if there is a new color, assign a new color and
build a dictionary like that").
"""

from __future__ import annotations

import math

import numpy as np

_PALETTE = [
    "#2ecc71", "#f1c40f", "#3498db", "#e74c3c", "#9b59b6",
    "#1abc9c", "#e67e22", "#95a5a6", "#34495e", "#f39c12",
]


def compute_flight_mode_segments(flight_mode: np.ndarray, time_sec: np.ndarray) -> list[dict[str, object]] | None:
    n = len(flight_mode)
    if n == 0 or not any(math.isfinite(v) for v in flight_mode):
        return None

    # Keyed by `None` for gaps (NaN) or the plain float value otherwise — using
    # `None`/float keys directly (not the raw numpy NaN) avoids NaN's
    # never-equal-to-itself behavior scattering "the same" gap across colors.
    color_by_value: dict[float | None, str] = {}

    def normalize(raw_value: float) -> float | None:
        return None if math.isnan(raw_value) else float(raw_value)

    def color_for(value: float | None) -> str:
        if value not in color_by_value:
            color_by_value[value] = _PALETTE[len(color_by_value) % len(_PALETTE)]
        return color_by_value[value]

    def make_segment(value: float | None, start_idx: int, end_idx: int) -> dict[str, object]:
        return {
            "value": value,
            "colorHex": color_for(value),
            "startIdx": start_idx,
            "endIdx": end_idx,
            "startTimeSec": float(time_sec[start_idx]),
            "endTimeSec": float(time_sec[end_idx]),
        }

    segments: list[dict[str, object]] = []
    seg_start = 0
    seg_value = normalize(flight_mode[0])
    for i in range(1, n):
        value = normalize(flight_mode[i])
        if value != seg_value:
            segments.append(make_segment(seg_value, seg_start, i - 1))
            seg_start = i
            seg_value = value
    segments.append(make_segment(seg_value, seg_start, n - 1))
    return segments
