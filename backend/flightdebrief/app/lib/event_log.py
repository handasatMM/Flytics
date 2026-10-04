"""
The "לוג אירועים" (Event Log) rows.

Every entry is derived from the continuous telemetry channels already parsed —
there is no dedicated "events" column in the source schema. Rows are emitted in
any order here and sorted by timestamp at the end.
"""

from __future__ import annotations

import math

import numpy as np

from app.lib.fd_types import FlightDebriefDataset
from app.lib.flight_window import compute_flight_window
from app.lib.raw_columns_assembly import primary_altitude
from app.lib.stats_utils import EVENT_MERGE_GAP_SEC, is_truthy_flag, runs_where

# The `... more than 3m` columns only turn TRUE once the link has ALREADY been
# down for three minutes, so the TRUE run is the outage minus its first three
# minutes. Adding this back is what makes the reported duration the real one.
OVER_3M_HEAD_START_SEC = 180.0

# Matches StaticMapCanvas.tsx's SAT_COUNT_CRITICAL_THRESHOLD — the map colors
# a point red and the log gets an entry for the same underlying condition, so
# the two must never drift apart.
LOW_SATELLITE_THRESHOLD = 4

# A dip below the satellite threshold shorter than this is not reported at all.
# Reception routinely drops a satellite or two for a few seconds while the
# aircraft manoeuvres, and those blips are noise, not a loss of navigation -
# listing them buried the handful of excursions that actually matter. Applied
# after runs are merged (stats_utils.runs_where folds runs separated by a short
# gap into one), so a genuine minute-long stretch still counts even if the
# count flickered back over the line on the way through.
MIN_SATELLITE_EVENT_SEC = 60.0

# `<link> more than 3m` flags: raw column field -> event label. Each rising
# edge is one long-disconnection event, timestamped at the moment the flag
# first went TRUE (per spec).
_OVER_3M_FLAGS: tuple[tuple[str, str], ...] = (
    ("satLinkLossOver3m", 'ניתוק קישור לוויין מעל 3 דקות'),
    ("mainCommLossOver3m", 'ניתוק תקשורת ראשית מעל 3 דקות'),
    ("secondaryCommLossOver3m", 'ניתוק תקשורת משנית מעל 3 דקות'),
)


def _compute_boolean_runs(flags: list[str], time_sec: np.ndarray) -> list[dict[str, float]]:
    """Run-length-encodes a boolean-ish string column into contiguous true-runs.

    Each run's `timeSec` is the rising edge — the moment the flag became TRUE —
    and `endTimeSec` is the FALLING edge: the timestamp of the first sample
    that is no longer true. Ending at the last true sample instead would
    under-report every duration by one sample interval, since the condition
    demonstrably still held right up until the sample that cleared it.
    """
    runs: list[dict[str, float]] = []
    current: dict[str, float] | None = None
    n = min(len(flags), len(time_sec))
    for i in range(n):
        if is_truthy_flag(flags[i]):
            if current is None:
                current = {"timeSec": float(time_sec[i]), "endTimeSec": float(time_sec[i])}
                runs.append(current)
        elif current is not None:
            current["endTimeSec"] = float(time_sec[i])
            current = None
    # A run still open at the last sample ends there — the recording stopped
    # before the flag cleared, so that is all that is known.
    if current is not None and n > 0:
        current["endTimeSec"] = float(time_sec[n - 1])

    # Same rule the numeric thresholds follow (stats_utils.runs_where): a flag
    # that drops false for a sample or two has not really cleared, so runs that
    # close and reopen within EVENT_MERGE_GAP_SEC are one outage rather than
    # several. Without this a flickering link produced a log row per flicker.
    merged: list[dict[str, float]] = []
    for run in runs:
        if merged and run["timeSec"] - merged[-1]["endTimeSec"] <= EVENT_MERGE_GAP_SEC:
            merged[-1]["endTimeSec"] = run["endTimeSec"]
        else:
            merged.append(run)
    return merged


def _argmax_finite(values: np.ndarray, lo: int, hi: int) -> int:
    """Index of the maximum finite value in the inclusive [lo, hi] slice, or -1."""
    best = -math.inf
    best_idx = -1
    for i in range(max(0, lo), min(hi, len(values) - 1) + 1):
        if values[i] > best:  # NaN compares False, so NaNs can never win
            best = float(values[i])
            best_idx = i
    return best_idx


def compute_event_log(flight: FlightDebriefDataset) -> list[dict[str, object]]:
    raw = flight.raw
    time_sec = raw.timeSec
    n = len(time_sec)
    if n == 0:
        return []

    window = compute_flight_window(raw.weightOnWheels, time_sec, raw.speedKmh)
    lo, hi = window.start_idx, window.end_idx
    rows: list[dict[str, object]] = []

    def add(time: float | None, label: str, severity: str = "normal", duration: float | None = None) -> None:
        if time is None or not math.isfinite(time):
            return
        row: dict[str, object] = {"timeSec": time, "label": label, "severity": severity}
        if duration is not None:
            row["durationSec"] = duration
        rows.append(row)

    # --- Flight boundaries, from the weight-on-wheels edges -----------------
    add(window.start_time_sec, "המראה" if window.from_wow else "תחילת הקלטה")
    add(window.end_time_sec, "נחיתה" if window.from_wow else "סוף הקלטה")

    # Ground roll: brake release -> wheels-up. Only derivable when both a WOW
    # column and a ground-speed column are mapped.
    if window.takeoff_duration_sec is not None:
        add(window.roll_start_time_sec, "משך ההמראה (ריצת קרקע)", duration=window.takeoff_duration_sec)

    # --- Peak moments, measured over the airborne window only --------------
    max_alt_idx = _argmax_finite(primary_altitude(raw), lo, hi)
    if max_alt_idx >= 0:
        add(float(time_sec[max_alt_idx]), "גובה מקסימלי")

    max_speed_idx = _argmax_finite(raw.speedKmh, lo, hi)
    if max_speed_idx >= 0:
        add(float(time_sec[max_speed_idx]), "מהירות מקסימלית")

    # --- Long disconnections, straight from the source's own flags ----------
    # These columns are the authoritative record of a >3 minute outage: the
    # database has already decided the link was down that long. The TRUE run
    # starts at the three-minute mark, so the run's own length is the outage
    # MINUS its first three minutes — hence the head start added back below.
    for field_name, label in _OVER_3M_FLAGS:
        for run in _compute_boolean_runs(getattr(raw, field_name), time_sec):
            add(
                run["timeSec"],
                label,
                "critical",
                (run["endTimeSec"] - run["timeSec"]) + OVER_3M_HEAD_START_SEC,
            )

    # --- Low satellite count, contiguous runs only ---------------------------
    # Mirrors the map's own red-dot condition (StaticMapCanvas.tsx's
    # SAT_COUNT_CRITICAL_THRESHOLD) — one row per contiguous stretch below the
    # threshold, not one row per sample.
    for start, end, worst in runs_where(
        raw.gpsSatellites, time_sec, lambda v: v < LOW_SATELLITE_THRESHOLD, min
    ):
        if (end - start) < MIN_SATELLITE_EVENT_SEC:
            continue
        # Rounded for display, matching the map tooltip's satellite count
        # (StaticMapCanvas.tsx: `satCount.toFixed(0)`) — the source column can
        # carry fractional values, but a satellite count reads as a whole number.
        add(start, f"מספר לוויינים נמוך ({round(worst):g})", "critical", max(0.0, end - start))

    rows.sort(key=lambda r: r["timeSec"])
    return rows
