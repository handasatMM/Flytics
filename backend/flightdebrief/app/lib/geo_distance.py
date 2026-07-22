"""Ported from src/lib/geo/distance.ts."""

from __future__ import annotations

import math

import numpy as np


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in kilometers."""
    r = 6371.0088
    to_rad = math.pi / 180
    d_lat = (lat2 - lat1) * to_rad
    d_lon = (lon2 - lon1) * to_rad
    a = math.sin(d_lat / 2) ** 2 + math.cos(lat1 * to_rad) * math.cos(lat2 * to_rad) * math.sin(d_lon / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def compute_bbox(lat: np.ndarray, lon: np.ndarray) -> dict[str, float]:
    min_lat, max_lat = math.inf, -math.inf
    min_lon, max_lon = math.inf, -math.inf
    for i in range(len(lat)):
        la, lo = float(lat[i]), float(lon[i])
        if not (math.isfinite(la) and math.isfinite(lo)):
            continue
        if la < min_lat:
            min_lat = la
        if la > max_lat:
            max_lat = la
        if lo < min_lon:
            min_lon = lo
        if lo > max_lon:
            max_lon = lo
    return {"minLat": min_lat, "maxLat": max_lat, "minLon": min_lon, "maxLon": max_lon}
