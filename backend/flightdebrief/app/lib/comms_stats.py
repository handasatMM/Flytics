"""
Every per-channel (main/secondary/sat) communication stat, computed ONE way,
server-side — the single source of truth both CommsTab.tsx (on screen) and
pdf_report.py (the PDF) read from. These used to be two independent,
disagreeing implementations (this module fed only the PDF; the on-screen tab
recomputed everything itself from raw columns) — consolidated here so they
can't drift apart again, and because the on-screen version had a real bug
(see qualityPct below).
"""

from __future__ import annotations

import math

import numpy as np

from app.lib.fd_types import FlightDebriefDataset
from app.lib.stats_utils import avg_finite, is_truthy_flag


def _chunk_count(flags: list[str]) -> int:
    """Rising-edge count of a boolean-ish column — one per contiguous TRUE
    run, so a link that's down for 4 straight minutes counts as ONE event,
    not one per sample."""
    count = 0
    was_true = False
    for flag in flags:
        is_true = is_truthy_flag(flag)
        if is_true and not was_true:
            count += 1
        was_true = is_true
    return count


def _percent_true(flags: list[str]) -> float | None:
    valid = [f for f in flags if (f or "").strip() != ""]
    if not valid:
        return None
    true_count = sum(1 for f in valid if is_truthy_flag(f))
    return (true_count / len(valid)) * 100


def _last_finite(arr: np.ndarray) -> float | None:
    """Walks backward from the end — these are running/cumulative counters
    (increment once per event, never reset), so the last valid reading IS
    the flight's total, not something to average or sum."""
    for i in range(len(arr) - 1, -1, -1):
        if math.isfinite(arr[i]):
            return float(arr[i])
    return None


def _channel_stats(
    loss_flag: list[str], over3m_flag: list[str], strength: np.ndarray, event_count: np.ndarray,
) -> dict[str, object]:
    percent_down = _percent_true(loss_flag)
    return {
        # "ניתוקים ממושכים" — a disconnect sustained past 3 minutes; the
        # *Over3m column only turns TRUE once already down that long, so
        # each TRUE-run is one such event regardless of how much longer it
        # continues.
        "sustainedDisconnectCount": _chunk_count(over3m_flag),
        # "איכות הקשר" — percentage of samples the link was actually up,
        # computed directly (100 - percent-down) rather than through an
        # intermediate "downPct"-named variable that then got inverted a
        # second time — that double negation was a real bug in the
        # previous on-screen implementation (an 80%-healthy link displayed
        # as 20%, colored red).
        "qualityPct": None if percent_down is None else 100 - percent_down,
        # "סה״כ אירועי ניתוק תקשורת" — the source's own running counter,
        # last value only (see _last_finite) — not derived from anything
        # else here.
        "totalDisconnectEvents": _last_finite(event_count),
        # "עוצמת תקשורת ממוצעת" — plain average of the channel's own
        # strength/quality reading.
        "avgStrength": avg_finite(strength),
    }


def compute_comms_stats(flight: FlightDebriefDataset) -> dict[str, object]:
    raw = flight.raw
    main = _channel_stats(raw.link1Loss, raw.mainCommLossOver3m, raw.channel1Quality, raw.mainCommEventCount)
    secondary = _channel_stats(
        raw.link2Loss, raw.secondaryCommLossOver3m, raw.channel2Quality, raw.secondaryCommEventCount
    )
    sat = _channel_stats(raw.satLinkLoss, raw.satLinkLossOver3m, raw.channel3Quality, raw.satCommEventCount)
    # sat-only extra: average satellite count.
    sat["avgSatellites"] = avg_finite(raw.gpsSatellites)

    return {"main": main, "secondary": secondary, "sat": sat}
