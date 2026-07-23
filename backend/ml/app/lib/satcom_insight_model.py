"""Learns, per request, which flight-dynamics parameters actually drive the
selected signal metric — replaces the single hard-coded "roll vs. signal"
heuristic in the frontend's InsightsCards.tsx with a multivariate model that
can rank *any* of the candidate predictors the caller sends.

Honesty mechanism (this model isn't inspectable the way the hand-written
heuristic is, so it has to report its own confidence): `rSquared` is a
held-out score from a time-contiguous train/test split (not a random
shuffle — flight telemetry is autocorrelated, so a random split would leak
adjacent rows between train and test and overstate the fit), and feature
ranking comes from permutation importance on that same held-out split rather
than the model's internal (and less trustworthy) impurity importances.
"""

from __future__ import annotations

import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.inspection import partial_dependence, permutation_importance

from app.lib.arrays import finite_row_mask

MIN_SAMPLES = 30
TOP_N_FEATURES = 4
PDP_GRID_RESOLUTION = 25
_TEST_FRACTION = 0.2


def compute_flight_dynamics_insights(
    features: dict[str, np.ndarray],
    target: np.ndarray,
) -> dict[str, object]:
    feature_names = list(features.keys())
    if not feature_names:
        raise ValueError("At least one feature column is required.")

    columns = [features[name] for name in feature_names]
    mask = finite_row_mask(target, *columns)
    n_usable = int(mask.sum())
    if n_usable < MIN_SAMPLES:
        return {
            "sampleCount": n_usable,
            "rSquared": None,
            "importances": [],
            "partialDependence": {},
        }

    x = np.column_stack([col[mask] for col in columns])
    y = target[mask]

    # Time-contiguous split: rows arrive in the same order as the source
    # telemetry, so the first `1 - _TEST_FRACTION` fraction is "earlier" and
    # the tail is "later" — held out as an out-of-sample block instead of
    # randomly interleaved rows.
    split = max(1, int(n_usable * (1 - _TEST_FRACTION)))
    split = min(split, n_usable - 1) if n_usable > 1 else n_usable
    x_train, x_test = x[:split], x[split:]
    y_train, y_test = y[:split], y[split:]

    model = HistGradientBoostingRegressor(random_state=0)
    model.fit(x_train, y_train)

    r_squared: float | None = None
    importances_result = None
    if len(x_test) >= 2:
        r_squared = float(model.score(x_test, y_test))
        importances_result = permutation_importance(
            model, x_test, y_test, n_repeats=10, random_state=0,
        )

    if importances_result is not None:
        order = np.argsort(importances_result.importances_mean)[::-1]
        importances = [
            {
                "feature": feature_names[i],
                "importanceMean": float(importances_result.importances_mean[i]),
                "importanceStd": float(importances_result.importances_std[i]),
            }
            for i in order
        ]
    else:
        # Too few held-out rows to permute meaningfully — fall back to the
        # model's built-in importances so the endpoint still returns a ranking.
        importances = [
            {"feature": name, "importanceMean": float(imp), "importanceStd": 0.0}
            for name, imp in sorted(
                zip(feature_names, model.feature_importances_), key=lambda p: p[1], reverse=True,
            )
        ]

    partial_dependence_by_feature: dict[str, list[dict[str, float]]] = {}
    for entry in importances[:TOP_N_FEATURES]:
        idx = feature_names.index(entry["feature"])
        pdp = partial_dependence(
            model, x_train, [idx], kind="average", grid_resolution=PDP_GRID_RESOLUTION,
        )
        grid = pdp["grid_values"][0]
        avg = pdp["average"][0]
        partial_dependence_by_feature[entry["feature"]] = [
            {"x": float(gx), "y": float(gy)} for gx, gy in zip(grid, avg)
        ]

    return {
        "sampleCount": n_usable,
        "rSquared": r_squared,
        "importances": importances,
        "partialDependence": partial_dependence_by_feature,
    }
