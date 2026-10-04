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

# Must stay in step with FLIGHT_MODE_SERIES in src/flightdebrief/lib/palette.ts,
# which documents why these hues and this order.
#
# The previous list opened "#2ecc71, #f1c40f, ... #e74c3c" - the same green,
# yellow and red the link-quality scale uses - so the first flight mode was
# literally the same colour as "good signal". It also failed four of the five
# computable palette checks: "#95a5a6" read as grey (chroma 0.018), and it sat
# ΔE 1.2 from "#1abc9c" under deuteranopia, i.e. indistinguishable.
#
# This set passes all five against the app's dark surface, and opens on blue so
# a flight mode can never be mistaken for a link state.
_PALETTE = [
    "#3987e5",  # blue
    "#d95926",  # orange
    "#199e70",  # aqua
    "#c98500",  # yellow
    "#d55181",  # magenta
    "#9085e9",  # violet
    "#e66767",  # red
    "#008300",  # green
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
