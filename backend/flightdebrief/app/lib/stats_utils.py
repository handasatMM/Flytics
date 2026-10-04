"""Tiny helpers shared by more than one stats module."""

from __future__ import annotations

import math

import numpy as np


def avg_finite(arr: np.ndarray) -> float:
    total = 0.0
    count = 0
    for i in range(len(arr)):
        if math.isfinite(arr[i]):
            total += float(arr[i])
            count += 1
    return total / count if count > 0 else 0.0


def has_any_finite(arr: np.ndarray) -> bool:
    return any(math.isfinite(v) for v in arr)


# One condition holding over a stretch of samples is ONE event, and real
# telemetry does not cross a threshold cleanly: a satellite count sitting on the
# limit reads 3,5,3,5 for a minute, and a single blank sample is enough to end a
# run on its own. Taken literally that yields one log row per sample, which is
# the opposite of what an event log is for. Runs separated by less than this are
# therefore treated as one event that never really cleared in between; anything
# further apart stays a separate excursion.
EVENT_MERGE_GAP_SEC = 30.0


def merge_adjacent_runs(
    runs: list[tuple[float, float, float]],
    extreme,
    merge_gap_sec: float = EVENT_MERGE_GAP_SEC,
) -> list[tuple[float, float, float]]:
    """Folds runs closer together than `merge_gap_sec` into one.

    The merged run spans from the first start to the last end, and keeps the
    `extreme` of the worst values it absorbed — so a stretch that dipped to 2
    once and 3 the rest of the time still reports 2.
    """
    if merge_gap_sec <= 0 or len(runs) < 2:
        return runs
    merged = [runs[0]]
    for start, end, worst in runs[1:]:
        prev_start, prev_end, prev_worst = merged[-1]
        if start - prev_end <= merge_gap_sec:
            merged[-1] = (prev_start, end, extreme(prev_worst, worst))
        else:
            merged.append((start, end, worst))
    return merged


def runs_where(
    values: np.ndarray,
    time_sec: np.ndarray,
    is_bad,
    extreme,
    merge_gap_sec: float = EVENT_MERGE_GAP_SEC,
) -> list[tuple[float, float, float]]:
    """[(startTimeSec, endTimeSec, worstValue), ...] for each contiguous run
    where `is_bad(value)` holds at a finite value and a finite timestamp.
    `worstValue` is whichever sample in the run `extreme` (`min` or `max`)
    picks — the deepest point of the excursion, so a caller can say how far
    past a limit it actually got, not just that it crossed it.

    Shared by range_exceedance.py (admin-configured min/max thresholds) and
    event_log.py (the built-in low-satellite-count check) — same contiguous-
    run detection either way, just a different `is_bad` predicate.
    """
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
    return merge_adjacent_runs(runs, extreme, merge_gap_sec)


# Broad on purpose: real telemetry exports serialize booleans as word forms
# ("true"/"yes"), single letters ("t"/"y"), or numeric forms ("1"/"1.0") —
# narrower matching (e.g. just {"true", "1"}) silently treats every row as
# false for a column using any other convention, with no error to signal it.
_TRUTHY = {"true", "1", "1.0", "yes", "y", "t", "on"}


def is_truthy_flag(value: str) -> bool:
    return (value or "").strip().lower() in _TRUTHY
