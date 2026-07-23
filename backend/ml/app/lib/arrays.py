"""JSON request bodies carry missing values as `null` (JS `JSON.stringify(NaN)`
is `"null"`) — these helpers turn those back into `np.nan` so the rest of the
pipeline can just use `np.isfinite` everywhere, same convention as the rest
of the app."""

from __future__ import annotations

from typing import Any

import numpy as np


def to_float_array(values: Any) -> np.ndarray:
    if not isinstance(values, list):
        raise TypeError("Expected a JSON array of numbers.")
    return np.array([np.nan if v is None else v for v in values], dtype=np.float64)


def finite_row_mask(*columns: np.ndarray) -> np.ndarray:
    """Rows where every given column is finite — the common "usable sample" filter."""
    mask = np.isfinite(columns[0])
    for col in columns[1:]:
        mask &= np.isfinite(col)
    return mask
