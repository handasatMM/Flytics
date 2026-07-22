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
