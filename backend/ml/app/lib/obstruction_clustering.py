"""Clusters recurring obstruction/disconnection coordinates into physical
"problem zones" for the map, instead of one dot per flight.

Uses DBSCAN with a haversine metric (not a flat Euclidean one — lat/lon
degrees aren't equal-distance, and this data spans real geography) so `eps`
can be specified in meters. Honesty mechanism: noise points (DBSCAN label
-1, i.e. not part of any cluster) are reported alongside the clusters rather
than silently dropped, so a caller can tell "few clusters because the eps is
too tight" apart from "few clusters because there's genuinely no recurring
pattern".

Scoping note: clusters only reflect whatever points the caller sends in this
one request — there's no persistence layer in this app, so this is
"recurring across the currently loaded session", not "recurring across the
fleet's full history".
"""

from __future__ import annotations

import numpy as np
from sklearn.cluster import DBSCAN

EARTH_RADIUS_M = 6_371_000.0
DEFAULT_EPS_METERS = 500.0
DEFAULT_MIN_SAMPLES = 5


def _haversine_m(lat1: np.ndarray, lon1: np.ndarray, lat2: float, lon2: float) -> np.ndarray:
    lat1r, lon1r, lat2r, lon2r = map(np.radians, (lat1, lon1, lat2, lon2))
    dlat = lat2r - lat1r
    dlon = lon2r - lon1r
    a = np.sin(dlat / 2) ** 2 + np.cos(lat1r) * np.cos(lat2r) * np.sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_M * np.arcsin(np.sqrt(np.clip(a, 0, 1)))


def cluster_obstruction_events(
    lat: np.ndarray,
    lon: np.ndarray,
    severity: np.ndarray,
    eps_meters: float = DEFAULT_EPS_METERS,
    min_samples: int = DEFAULT_MIN_SAMPLES,
) -> dict[str, object]:
    n = len(lat)
    if n == 0:
        return {"clusters": [], "noiseCount": 0, "totalPoints": 0}

    coords_rad = np.radians(np.column_stack([lat, lon]))
    eps_rad = eps_meters / EARTH_RADIUS_M
    labels = DBSCAN(eps=eps_rad, min_samples=min_samples, metric="haversine").fit_predict(coords_rad)

    clusters: list[dict[str, object]] = []
    for cluster_id in sorted(set(labels)):
        if cluster_id == -1:
            continue
        member_mask = labels == cluster_id
        member_lat = lat[member_mask]
        member_lon = lon[member_mask]
        member_severity = severity[member_mask]

        center_lat = float(np.mean(member_lat))
        center_lon = float(np.mean(member_lon))
        distances = _haversine_m(member_lat, member_lon, center_lat, center_lon)
        finite_severity = member_severity[np.isfinite(member_severity)]

        clusters.append({
            "id": int(cluster_id),
            "centerLat": center_lat,
            "centerLon": center_lon,
            "pointCount": int(member_mask.sum()),
            "radiusMeters": float(np.max(distances)) if len(distances) else 0.0,
            "meanSeverity": float(np.mean(finite_severity)) if len(finite_severity) else None,
        })

    clusters.sort(key=lambda c: c["pointCount"], reverse=True)
    return {
        "clusters": clusters,
        "noiseCount": int(np.sum(labels == -1)),
        "totalPoints": n,
    }
