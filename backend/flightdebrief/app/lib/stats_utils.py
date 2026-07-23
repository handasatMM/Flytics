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


# Broad on purpose: real telemetry exports serialize booleans as word forms
# ("true"/"yes"), single letters ("t"/"y"), or numeric forms ("1"/"1.0") —
# narrower matching (e.g. just {"true", "1"}) silently treats every row as
# false for a column using any other convention, with no error to signal it.
_TRUTHY = {"true", "1", "1.0", "yes", "y", "t", "on"}


def is_truthy_flag(value: str) -> bool:
    return (value or "").strip().lower() in _TRUTHY
