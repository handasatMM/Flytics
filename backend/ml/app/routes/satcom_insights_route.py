"""POST /mlapi/satcom/insights — the frontend already owns CSV parsing and
schema-mapping (src/lib/schema); it sends the already-resolved candidate
predictor columns plus the currently-selected signal column, and this route
returns a ranked, model-backed explanation of what drives that signal."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body

from app.lib.arrays import to_float_array
from app.lib.http_error import HttpError
from app.lib.satcom_insight_model import compute_flight_dynamics_insights

router = APIRouter()


@router.post("/mlapi/satcom/insights")
async def satcom_insights(body: dict[str, Any] = Body(...)) -> dict[str, object]:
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

    return compute_flight_dynamics_insights(features, target)
