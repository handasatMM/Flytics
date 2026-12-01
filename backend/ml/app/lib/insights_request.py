"""Shared body parsing for the insights routes (satcom and supernova). Both
modules send the same shape: already-resolved numeric columns, never raw CSVs.

{
  "features": { "<name>": [number | null, ...], ... },
  "target":   [number | null, ...],
  "groups":   [int | string, ...],                  # optional: flight id per row
  "featureGroups":    { "<group>": ["<name>", ...] },  # optional
  "circularFeatures": { "<name>": <period> },         # optional, e.g. 360 or 24
  "events": { "higherIsBetter": true }                # optional: also flag unexplained drops
}
"""

from __future__ import annotations

from typing import Any

import numpy as np

from app.lib.arrays import to_float_array
from app.lib.http_error import HttpError
from app.lib.satcom_insight_model import compute_flight_dynamics_insights


def handle_insights_body(body: dict[str, Any]) -> dict[str, object]:
    features_raw = body.get("features")
    target_raw = body.get("target")

    if not isinstance(features_raw, dict) or not features_raw:
        raise HttpError(400, "INVALID_BODY", 'Expected a non-empty "features" object of name -> number[].')
    if not isinstance(target_raw, list):
        raise HttpError(400, "INVALID_BODY", 'Expected a "target" array of numbers.')

    try:
        target = to_float_array(target_raw)
        features = {name: to_float_array(values) for name, values in features_raw.items()}
    except TypeError as exc:
        raise HttpError(400, "INVALID_BODY", str(exc)) from exc

    for name, values in features.items():
        if len(values) != len(target):
            raise HttpError(
                400, "LENGTH_MISMATCH", f'Feature "{name}" has {len(values)} rows, target has {len(target)}.',
            )

    groups = None
    groups_raw = body.get("groups")
    if groups_raw is not None:
        if not isinstance(groups_raw, list) or len(groups_raw) != len(target):
            raise HttpError(400, "LENGTH_MISMATCH", '"groups" must be an array with one entry per target row.')
        groups = np.array([str(g) for g in groups_raw])

    feature_groups_raw = body.get("featureGroups") or {}
    if not isinstance(feature_groups_raw, dict) or not all(
        isinstance(v, list) and all(isinstance(m, str) for m in v) for v in feature_groups_raw.values()
    ):
        raise HttpError(400, "INVALID_BODY", '"featureGroups" must map group name -> list of feature names.')

    circular_raw = body.get("circularFeatures") or {}
    if not isinstance(circular_raw, dict) or not all(
        isinstance(p, (int, float)) and p > 0 for p in circular_raw.values()
    ):
        raise HttpError(400, "INVALID_BODY", '"circularFeatures" must map feature name -> positive period.')

    events_raw = body.get("events")
    if events_raw is not None and not (
        isinstance(events_raw, dict) and isinstance(events_raw.get("higherIsBetter", True), bool)
    ):
        raise HttpError(400, "INVALID_BODY", '"events" must be an object like {"higherIsBetter": true}.')

    return compute_flight_dynamics_insights(
        features,
        target,
        groups=groups,
        feature_groups=feature_groups_raw,
        circular={k: float(v) for k, v in circular_raw.items()},
        events=events_raw,
    )
