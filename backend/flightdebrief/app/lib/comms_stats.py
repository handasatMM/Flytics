"""Ported from src/flightdebrief/lib/commsStats.ts, extended with per-link
boolean pass/fail stats for the real-world schema (link1/link2/sat-link)."""

from __future__ import annotations

import numpy as np

from app.lib.comms_config import DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD, SUSTAINED_DISCONNECT_SEC
from app.lib.disconnections import compute_disconnection_events
from app.lib.fd_types import FlightDebriefDataset
from app.lib.stats_utils import avg_finite

_TRUTHY = {"true", "1", "yes"}


def _bool_channel_stats(flags: list[str]) -> tuple[float, int]:
    """Percentage of samples the flag was true, and how many separate true-runs
    occurred (rising-edge count) — same style as the existing gpsBlockedCount
    logic. Assumes roughly uniform sampling, so "percent of samples" stands in
    directly for "percent of flight time" (the source data is ~1Hz)."""
    n = len(flags)
    if n == 0:
        return 0.0, 0
    true_count = 0
    run_count = 0
    was_true = False
    for flag in flags:
        is_true = (flag or "").strip().lower() in _TRUTHY
        if is_true:
            true_count += 1
            if not was_true:
                run_count += 1
        was_true = is_true
    return (true_count / n) * 100, run_count


def _link_stat(id_: str, label: str, flags: list[str]) -> dict[str, object] | None:
    if not any((f or "").strip() for f in flags):
        return None
    down_pct, disconnect_count = _bool_channel_stats(flags)
    return {"id": id_, "label": label, "downPct": down_pct, "disconnectCount": disconnect_count}


def compute_comms_stats(flight: FlightDebriefDataset) -> dict[str, object]:
    raw = flight.raw
    lat, lon, time_sec = raw.lat, raw.lon, raw.timeSec
    ch1, ch2, ch3 = raw.channel1Quality, raw.channel2Quality, raw.channel3Quality
    gps_blocked, gps_satellites = raw.gpsBlocked, raw.gpsSatellites

    disconnects = compute_disconnection_events(ch1, lat, lon, time_sec, DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD)
    durations = [e.endTimeSec - e.timeSec for e in disconnects]
    sustained = [d for d in durations if d >= SUSTAINED_DISCONNECT_SEC]

    gps_blocked_count = 0
    was_blocked = False
    for flag in gps_blocked:
        is_blocked = (flag or "").strip().lower() in _TRUTHY
        if is_blocked and not was_blocked:
            gps_blocked_count += 1
        was_blocked = is_blocked

    link_stats = [
        s
        for s in (
            _link_stat("link1", "קישור 1", raw.link1Loss),
            _link_stat("link2", "קישור 2", raw.link2Loss),
            _link_stat("satLink", "קישור לוויין", raw.satLinkLoss),
        )
        if s is not None
    ]

    return {
        "disconnectCount": len(disconnects),
        "disconnectTotalSec": sum(durations),
        "sustainedDisconnectCount": len(sustained),
        "sustainedDisconnectTotalSec": sum(sustained),
        "gpsBlockedCount": gps_blocked_count,
        "avgSatellites": avg_finite(gps_satellites),
        "channelAvgQuality": [avg_finite(ch1), avg_finite(ch2), avg_finite(ch3)],
        "linkStats": link_stats,
    }
