"""POST /mlapi/supernova/obstruction-clusters — the frontend already
computes the run-length-encoded disconnection/obstruction events client-side
(src/lib/analysis/disconnections.ts); it flattens those across every
currently visible terminal and sends the points here to be clustered
geographically."""

from __future__ import annotations

from typing import Any

import numpy as np
from fastapi import APIRouter, Body

from app.lib.http_error import HttpError
from app.lib.obstruction_clustering import (
    DEFAULT_EPS_METERS,
    DEFAULT_MIN_SAMPLES,
    cluster_obstruction_events,
)

router = APIRouter()


@router.post("/mlapi/supernova/obstruction-clusters")
async def supernova_obstruction_clusters(body: dict[str, Any] = Body(...)) -> dict[str, object]:
    points = body.get("points")
    if not isinstance(points, list):
        raise HttpError(400, "INVALID_BODY", 'Expected a "points" array of {lat, lon, severity} objects.')

    eps_meters = body.get("epsMeters", DEFAULT_EPS_METERS)
    min_samples = body.get("minSamples", DEFAULT_MIN_SAMPLES)
    if not isinstance(eps_meters, (int, float)) or eps_meters <= 0:
        raise HttpError(400, "INVALID_BODY", '"epsMeters" must be a positive number.')
    if not isinstance(min_samples, int) or min_samples < 1:
        raise HttpError(400, "INVALID_BODY", '"minSamples" must be a positive integer.')

    lat_list: list[float] = []
    lon_list: list[float] = []
    severity_list: list[float] = []
    for i, point in enumerate(points):
        if not isinstance(point, dict) or "lat" not in point or "lon" not in point:
            raise HttpError(400, "INVALID_BODY", f'Point at index {i} is missing "lat"/"lon".')
        lat_list.append(point["lat"])
        lon_list.append(point["lon"])
        severity = point.get("severity")
        severity_list.append(np.nan if severity is None else severity)

    result = cluster_obstruction_events(
        np.array(lat_list, dtype=np.float64),
        np.array(lon_list, dtype=np.float64),
        np.array(severity_list, dtype=np.float64),
        eps_meters=float(eps_meters),
        min_samples=int(min_samples),
    )
    return result
