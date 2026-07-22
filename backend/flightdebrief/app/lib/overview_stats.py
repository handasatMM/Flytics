"""Ported from src/flightdebrief/lib/overviewStats.ts."""

from __future__ import annotations

import math

from app.lib.comms_config import DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD
from app.lib.disconnections import compute_disconnection_events
from app.lib.fd_types import FlightDebriefDataset
from app.lib.fuel_engine_stats import fuel_tank_capacity_l
from app.lib.geo_distance import haversine_km


def compute_overview_stats(flight: FlightDebriefDataset) -> dict[str, object]:
    raw = flight.raw
    lat, lon, altitude, speed_kmh = raw.lat, raw.lon, raw.altitude, raw.speedKmh
    fuel_percent, channel1_quality, time_sec = raw.fuelPercent, raw.channel1Quality, raw.timeSec

    distance_km = 0.0
    last_lat, last_lon = math.nan, math.nan
    max_altitude_ft = -math.inf
    max_speed_kmh = -math.inf

    for i in range(len(lat)):
        if math.isfinite(lat[i]) and math.isfinite(lon[i]):
            if math.isfinite(last_lat):
                distance_km += haversine_km(last_lat, last_lon, float(lat[i]), float(lon[i]))
            last_lat, last_lon = float(lat[i]), float(lon[i])
        # NaN comparisons are always False in both JS and Python, so NaN
        # samples are naturally skipped here without an explicit finite check.
        if altitude[i] > max_altitude_ft:
            max_altitude_ft = float(altitude[i])
        if speed_kmh[i] > max_speed_kmh:
            max_speed_kmh = float(speed_kmh[i])

    disconnect_count = len(
        compute_disconnection_events(channel1_quality, lat, lon, time_sec, DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD)
    )

    capacity_l = fuel_tank_capacity_l(flight.raw)

    return {
        "durationSec": flight.meta.durationSec,
        "distanceKm": distance_km,
        "maxAltitudeFt": max_altitude_ft if math.isfinite(max_altitude_ft) else 0.0,
        "maxSpeedKmh": max_speed_kmh if math.isfinite(max_speed_kmh) else 0.0,
        "fuelAtLandingL": (float(fuel_percent[-1]) if len(fuel_percent) else 0.0) / 100 * capacity_l,
        "fuelAtTakeoffL": (float(fuel_percent[0]) if len(fuel_percent) else 0.0) / 100 * capacity_l,
        "disconnectCount": disconnect_count,
    }
