"""Ported from src/flightdebrief/lib/eventLog.ts."""

from __future__ import annotations

import math

import numpy as np

from app.lib.comms_config import DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD
from app.lib.disconnections import compute_disconnection_events
from app.lib.fd_types import FlightDebriefDataset

DISCONNECT_EVENT_LABEL = "ניתוק תקשורת"

_TRUTHY = {"true", "1", "yes"}


def _compute_boolean_runs(flags: list[str], time_sec: np.ndarray) -> list[dict[str, float]]:
    """Run-length-encodes a boolean-ish string column into contiguous true-runs."""
    runs: list[dict[str, float]] = []
    current: dict[str, float] | None = None
    for i in range(len(flags)):
        is_true = (flags[i] or "").strip().lower() in _TRUTHY
        if is_true:
            if current is None:
                current = {"timeSec": float(time_sec[i]), "endTimeSec": float(time_sec[i])}
                runs.append(current)
            else:
                current["endTimeSec"] = float(time_sec[i])
        else:
            current = None
    return runs


def compute_event_log(flight: FlightDebriefDataset) -> list[dict[str, object]]:
    """Discrete event log derived generically from the continuous telemetry
    channels already present — no dedicated "events" column exists or is needed."""
    raw = flight.raw
    time_sec, altitude, channel1_quality = raw.timeSec, raw.altitude, raw.channel1Quality
    gps_blocked, lat, lon = raw.gpsBlocked, raw.lat, raw.lon
    n = len(time_sec)
    if n == 0:
        return []

    rows: list[dict[str, object]] = []
    rows.append({"timeSec": float(time_sec[0]), "label": "המראה", "severity": "normal"})
    rows.append({"timeSec": float(time_sec[n - 1]), "label": "נחיתה", "severity": "normal"})

    max_alt_idx = 0
    min_quality_idx = 0
    for i in range(1, n):
        if altitude[i] > altitude[max_alt_idx]:
            max_alt_idx = i
        # Bug-compatible with the original: if channel1Quality[0] is NaN, this
        # comparison is always False (NaN < NaN is False in both JS and Python),
        # so min_quality_idx can get stuck at 0 — not "fixed" here.
        if math.isfinite(channel1_quality[i]) and channel1_quality[i] < channel1_quality[min_quality_idx]:
            min_quality_idx = i
    rows.append({"timeSec": float(time_sec[max_alt_idx]), "label": "גובה מקסימלי", "severity": "normal"})
    rows.append(
        {"timeSec": float(time_sec[min_quality_idx]), "label": "איכות תקשורת הכי נמוכה", "severity": "normal"}
    )

    for ev in compute_disconnection_events(
        channel1_quality, lat, lon, time_sec, DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD
    ):
        rows.append(
            {
                "timeSec": ev.timeSec,
                "durationSec": ev.endTimeSec - ev.timeSec,
                "label": DISCONNECT_EVENT_LABEL,
                "severity": "normal",
            }
        )
    for run in _compute_boolean_runs(gps_blocked, time_sec):
        rows.append(
            {
                "timeSec": run["timeSec"],
                "durationSec": run["endTimeSec"] - run["timeSec"],
                "label": "חסימת GPS",
                "severity": "critical",
            }
        )

    # Real-world schema: each GPS-related boolean flag gets its own event rows
    # (user request: "show all events for gps" — not merged into one indicator).
    for flags, label in (
        (raw.gps1Fail, "כשל GPS 1"),
        (raw.gps2Fail, "כשל GPS 2"),
        (raw.insGpsFail, "כשל INS/GPS"),
        (raw.gpsJammingAlert, "התרעת שיבוש GPS"),
    ):
        for run in _compute_boolean_runs(flags, time_sec):
            rows.append(
                {
                    "timeSec": run["timeSec"],
                    "durationSec": run["endTimeSec"] - run["timeSec"],
                    "label": label,
                    "severity": "critical",
                }
            )

    # Comm-link boolean loss flags — same severity as the existing quality-based
    # disconnect event above, since both represent "this link was down".
    for flags, label in (
        (raw.link1Loss, "ניתוק קישור 1"),
        (raw.link2Loss, "ניתוק קישור 2"),
        (raw.satLinkLoss, "ניתוק קישור לוויין"),
    ):
        for run in _compute_boolean_runs(flags, time_sec):
            rows.append(
                {
                    "timeSec": run["timeSec"],
                    "durationSec": run["endTimeSec"] - run["timeSec"],
                    "label": label,
                    "severity": "normal",
                }
            )

    rows.sort(key=lambda r: r["timeSec"])
    return rows
