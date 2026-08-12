"""
The "לוג אירועים" (Event Log) rows.

Every entry is derived from the continuous telemetry channels already parsed —
there is no dedicated "events" column in the source schema. Rows are emitted in
any order here and sorted by timestamp at the end.
"""

from __future__ import annotations

import math

import numpy as np

from app.lib.comms_config import DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD
from app.lib.disconnections import compute_disconnection_events
from app.lib.fd_types import FlightDebriefDataset
from app.lib.flight_window import compute_flight_window
from app.lib.raw_columns_assembly import primary_altitude
from app.lib.stats_utils import is_truthy_flag

DISCONNECT_EVENT_LABEL = "ניתוק תקשורת"

# Only disconnections of at least this long are logged. Short dropouts are
# routine and were burying the ones that matter — the log is a record of
# events worth reviewing, not of every momentary flicker.
MIN_DISCONNECT_SEC = 180.0

# The `... more than 3m` columns only turn TRUE once the link has ALREADY been
# down for three minutes, so the TRUE run is the outage minus its first three
# minutes. Adding this back is what makes the reported duration the real one.
OVER_3M_HEAD_START_SEC = 180.0

# `<link> more than 3m` flags: raw column field -> event label. Each rising
# edge is one long-disconnection event, timestamped at the moment the flag
# first went TRUE (per spec).
_OVER_3M_FLAGS: tuple[tuple[str, str], ...] = (
    ("satLinkLossOver3m", 'ניתוק קישור לוויין מעל 3 דקות'),
    ("mainCommLossOver3m", 'ניתוק תקשורת ראשית מעל 3 דקות'),
    ("secondaryCommLossOver3m", 'ניתוק תקשורת משנית מעל 3 דקות'),
    ("insGpsFailOver3m", 'כשל INS-GPS מעל 3 דקות'),
    ("gps1FailOver3m", 'כשל GPS 1 מעל 3 דקות'),
    ("gps2FailOver3m", 'כשל GPS 2 מעל 3 דקות'),
    ("threeGpsFailOver3m", 'כשל שלושת מקלטי ה-GPS מעל 3 דקות'),
)

# Every channel that means "GPS is being denied/blocked right now".
_GPS_BLOCKING_FLAGS: tuple[tuple[str, str], ...] = (
    ("gpsBlocked", "חסימת GPS"),
    ("gpsJammingAlert", "התרעת שיבוש GPS"),
    ("insGpsJam", "שיבוש GPS ב-INS-GPS"),
    ("gps1Jam", "שיבוש GPS במקלט 1"),
    ("gps2Jam", "שיבוש GPS במקלט 2"),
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
    return runs


def _compute_false_runs(flags: list[str], time_sec: np.ndarray) -> list[dict[str, float]]:
    """Contiguous FALSE runs of an "is up" flag — i.e. its outages. Leading
    falses before the link ever comes up are skipped: a link that hasn't been
    established yet has not "dropped"."""
    runs: list[dict[str, float]] = []
    current: dict[str, float] | None = None
    seen_true = False
    n = min(len(flags), len(time_sec))
    for i in range(n):
        if is_truthy_flag(flags[i]):
            seen_true = True
            # Recovery: the outage ends at the sample the link came back.
            if current is not None:
                current["endTimeSec"] = float(time_sec[i])
                current = None
            continue
        if not seen_true:
            continue
        if current is None:
            current = {"timeSec": float(time_sec[i]), "endTimeSec": float(time_sec[i])}
            runs.append(current)
    if current is not None and n > 0:
        current["endTimeSec"] = float(time_sec[n - 1])
    return runs


def _argmax_finite(values: np.ndarray, lo: int, hi: int) -> int:
    """Index of the maximum finite value in the inclusive [lo, hi] slice, or -1."""
    best = -math.inf
    best_idx = -1
    for i in range(max(0, lo), min(hi, len(values) - 1) + 1):
        if values[i] > best:  # NaN compares False, so NaNs can never win
            best = float(values[i])
            best_idx = i
    return best_idx


def _argmin_finite(values: np.ndarray, lo: int, hi: int) -> int:
    """Index of the minimum finite value in the inclusive [lo, hi] slice, or -1.

    Explicitly finite-guarded. The original walked from index 0 and compared
    against `values[min_idx]`, so a non-finite first sample pinned the result at
    index 0 forever (NaN < NaN is False) and the "lowest comm quality" row
    silently reported the start of the flight.
    """
    best = math.inf
    best_idx = -1
    for i in range(max(0, lo), min(hi, len(values) - 1) + 1):
        v = values[i]
        if math.isfinite(v) and v < best:
            best = float(v)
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

    min_quality_idx = _argmin_finite(raw.channel1Quality, lo, hi)
    if min_quality_idx >= 0:
        add(float(time_sec[min_quality_idx]), "איכות תקשורת הכי נמוכה")

    # --- Takshal: the moment the connection first came up ------------------
    takshal_runs = _compute_boolean_runs(raw.takshalConnection, time_sec)
    if takshal_runs:
        add(takshal_runs[0]["timeSec"], 'חיבור תקש"ל')

    # --- UHF: outages of the link, long ones only ---------------------------
    # The mapped column is "link is UP", so an outage is a FALSE run. Measured
    # directly here, so it is filtered against the same threshold rather than
    # being taken on trust.
    for run in _compute_false_runs(raw.uhfLink, time_sec):
        duration = run["endTimeSec"] - run["timeSec"]
        if duration >= MIN_DISCONNECT_SEC:
            add(run["timeSec"], "ניתוק UHF", "critical", duration)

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

    # --- Every GPS blocking / jamming channel, kept as separate rows --------
    for field_name, label in _GPS_BLOCKING_FLAGS:
        for run in _compute_boolean_runs(getattr(raw, field_name), time_sec):
            add(run["timeSec"], label, "critical", run["endTimeSec"] - run["timeSec"])

    # --- Quality-threshold comm disconnections, long ones only --------------
    # A link dipping below the quality threshold for a few seconds is normal
    # and produced dozens of rows per flight; only sustained losses are logged.
    for ev in compute_disconnection_events(
        raw.channel1Quality, raw.lat, raw.lon, time_sec, DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD
    ):
        duration = ev.endTimeSec - ev.timeSec
        if duration >= MIN_DISCONNECT_SEC:
            add(ev.timeSec, DISCONNECT_EVENT_LABEL, "normal", duration)

    # --- GPS / INS failures, sustained ones only ---------------------------
    # Same rule as the comm links: a receiver dropping out for a few seconds is
    # routine and produced a row per blip, burying the failures worth reviewing.
    # Only a fault that persisted past the threshold is logged, timestamped at
    # the moment it started.
    for flags, label in (
        (raw.gps1Fail, "כשל GPS 1"),
        (raw.gps2Fail, "כשל GPS 2"),
        (raw.insGpsFail, "כשל INS/GPS"),
    ):
        for run in _compute_boolean_runs(flags, time_sec):
            duration = run["endTimeSec"] - run["timeSec"]
            if duration >= MIN_DISCONNECT_SEC:
                add(run["timeSec"], label, "critical", duration)

    # --- Boolean comm-link loss flags, long ones only -----------------------
    # These are plain "link is down right now" flags with no duration built in,
    # so the run length IS the outage and is filtered on directly. Contrast the
    # `... more than 3m` columns above, where the flag itself already encodes
    # the three-minute threshold.
    for flags, label in (
        (raw.link1Loss, "ניתוק קישור 1"),
        (raw.link2Loss, "ניתוק קישור 2"),
        (raw.satLinkLoss, "ניתוק קישור לוויין"),
    ):
        for run in _compute_boolean_runs(flags, time_sec):
            duration = run["endTimeSec"] - run["timeSec"]
            if duration >= MIN_DISCONNECT_SEC:
                add(run["timeSec"], label, "normal", duration)

    rows.sort(key=lambda r: r["timeSec"])
    return rows
