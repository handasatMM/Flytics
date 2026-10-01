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


def runs_where(values: np.ndarray, time_sec: np.ndarray, is_bad, extreme) -> list[tuple[float, float, float]]:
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
    return runs


# Broad on purpose: real telemetry exports serialize booleans as word forms
# ("true"/"yes"), single letters ("t"/"y"), or numeric forms ("1"/"1.0") —
# narrower matching (e.g. just {"true", "1"}) silently treats every row as
# false for a column using any other convention, with no error to signal it.
_TRUTHY = {"true", "1", "1.0", "yes", "y", "t", "on"}


def is_truthy_flag(value: str) -> bool:
    return (value or "").strip().lower() in _TRUTHY
