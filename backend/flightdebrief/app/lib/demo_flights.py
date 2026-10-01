"""
Deterministic demo flights so the search screen has real content to filter
over before any CSV has been uploaded, ported from src/flightdebrief/lib/demoFlights.ts.
Seeded PRNG keeps values stable across restarts.
"""

from __future__ import annotations

import math
import time
from dataclasses import dataclass
from datetime import datetime

import numpy as np

from app.lib.build_flight_bundle import build_flight_bundle
from app.lib.fd_types import FlightDebriefDataset, FlightDebriefDatasetMeta, FlightDebriefRawColumns, PlatformType
from app.lib.geo_distance import compute_bbox

_MASK32 = 0xFFFFFFFF


def mulberry32(seed: int):
    """Bit-for-bit port of the JS mulberry32 PRNG (32-bit wraparound arithmetic)."""
    state = seed & _MASK32

    def imul(x: int, y: int) -> int:
        return (x * y) & _MASK32

    def next_val() -> float:
        nonlocal state
        state = (state + 0x6D2B79F5) & _MASK32
        a = state
        t = imul(a ^ (a >> 15), 1 | a)
        old_t = t
        t = ((old_t + imul(old_t ^ (old_t >> 7), 61 | old_t)) & _MASK32) ^ old_t
        t &= _MASK32
        return (t ^ (t >> 14)) / 4294967296

    return next_val


@dataclass
class _Seed:
    tailNumber: str
    sortieId: str
    platformType: PlatformType
    date: str
    seed: int
    startLat: float
    startLon: float
    headingDeg: float
    durationMin: float


_SEEDS: list[_Seed] = [
    _Seed("4X-345", "S-1042", "fixedWing", "2026-06-20", 101, 32.01, 34.79, 20, 95),
    _Seed("4X-212", "S-1043", "rotary", "2026-06-25", 202, 31.25, 34.45, -40, 55),
    _Seed("4X-560", "S-1044", "jet", "2026-07-01", 303, 32.81, 35.0, 80, 70),
    _Seed("4X-891", "S-1045", "fixedWing", "2026-07-05", 404, 31.6, 34.9, -100, 120),
    _Seed("4X-104", "S-1046", "rotary", "2026-07-10", 505, 32.3, 34.6, 150, 40),
    _Seed("4X-733", "S-1047", "jet", "2026-07-14", 606, 31.9, 35.15, -15, 85),
]


def generate_demo_flights() -> list[dict[str, object]]:
    return [build_flight_bundle(_build_flight(s)) for s in _SEEDS]


def _scatter_windows(
    rand, n: int, count: int, min_len: float, max_len: float
) -> list[dict[str, int]]:
    """Scatters `count` non-overlapping [start, len] windows across [0, n)."""
    windows: list[dict[str, int]] = []
    attempts = 0
    while len(windows) < count and attempts < count * 20:
        attempts += 1
        length = max(1, round(min_len + rand() * (max_len - min_len)))
        start = math.floor(rand() * max(1, n - length))
        overlaps = any(start < w["start"] + w["len"] + 5 and start + length + 5 > w["start"] for w in windows)
        if not overlaps:
            windows.append({"start": start, "len": length})
    return windows


def _in_any_window(windows: list[dict[str, int]], i: int) -> bool:
    return any(w["start"] <= i < w["start"] + w["len"] for w in windows)


def _iso_to_epoch_local(date_str: str, hour: int, minute: int, second: int) -> float:
    year, month, day = (int(p) for p in date_str.split("-"))
    return datetime(year, month, day, hour, minute, second).timestamp()


def _build_flight(s: _Seed) -> FlightDebriefDataset:
    rand = mulberry32(s.seed)
    step_sec = 5
    n = round((s.durationMin * 60) / step_sec)

    time_sec = np.zeros(n, dtype=np.float64)
    lat = np.zeros(n, dtype=np.float64)
    lon = np.zeros(n, dtype=np.float64)
    altitude = np.zeros(n, dtype=np.float64)
    speed_kmh = np.zeros(n, dtype=np.float32)
    fuel_percent = np.zeros(n, dtype=np.float32)
    battery_voltage = np.zeros(n, dtype=np.float32)
    engine_temp_c = np.zeros(n, dtype=np.float32)
    channel1_quality = np.zeros(n, dtype=np.float32)
    channel2_quality = np.zeros(n, dtype=np.float32)
    channel3_quality = np.zeros(n, dtype=np.float32)
    gps_satellites = np.zeros(n, dtype=np.float32)
    tail_number = [s.tailNumber] * n
    sortie_id = [s.sortieId] * n
    platform_type = [s.platformType] * n
    fuel_capacity_liters = np.zeros(n, dtype=np.float32)

    day_start_sec = _iso_to_epoch_local(s.date, 8, 0, 0) + s.seed
    cruise_alt = 3000 + rand() * 1500 if s.platformType == "rotary" else 18000 + rand() * 12000
    if s.platformType == "rotary":
        cruise_speed = 180 + rand() * 60
    elif s.platformType == "jet":
        cruise_speed = 750 + rand() * 150
    else:
        cruise_speed = 350 + rand() * 100
    heading_rad = (s.headingDeg * math.pi) / 180

    ch1_dips = _scatter_windows(rand, n, 3, 4, 7) + _scatter_windows(rand, n, 16, 1, 2)
    ch2_dips = _scatter_windows(rand, n, 2, 1, 3)
    gps_block_windows = _scatter_windows(rand, n, 2, 2, 4)
    # Secondary/satellite link failures — real customer data has these; demo
    # data didn't, so link2Loss/satLinkLoss were always blank and the comms
    # tab's secondary/satellite sub-tabs never had a real failure state to show.
    link2_fail_windows = _scatter_windows(rand, n, 2, 3, 6)
    sat_fail_windows = _scatter_windows(rand, n, 2, 2, 5)
    # Deliberately-OFF windows (channel powered down on purpose, not failed) —
    # the source data's own loss flag reads "1" during these too (that's the
    # real-world quirk this fix is for), which is exactly what makes this a
    # meaningful test: the OLD quality-% calc would count these as failures,
    # the NEW one (comms_stats._percent_true_when_on) must exclude them.
    main_off_windows = _scatter_windows(rand, n, 1, 20, 35)
    sat_off_windows = _scatter_windows(rand, n, 1, 15, 25)
    # One deliberate >3min data outage per flight (row-index gap; the actual
    # multi-minute jump is added to time_sec below), to exercise the map's
    # timestamp-gap trail rendering.
    gap_after_idx = math.floor(n * 0.4)
    gap_offset_sec = 260

    capacity_l = 90 + rand() * 30 if s.platformType == "rotary" else 200 + rand() * 60
    fuel_capacity_liters.fill(capacity_l)
    battery_sag_center = 0.65 + rand() * 0.15
    fuel_burn_rate = 55 + rand() * 15

    cur_lat = s.startLat
    cur_lon = s.startLon

    for i in range(n):
        time_sec[i] = day_start_sec + i * step_sec + (gap_offset_sec if i >= gap_after_idx else 0)
        t = i / n
        climb_phase = min(1.0, t / 0.12)
        descent_phase = min(1.0, (1 - t) / 0.15)
        phase_factor = min(climb_phase, descent_phase)

        altitude[i] = cruise_alt * phase_factor
        speed = cruise_speed * (0.3 + 0.7 * phase_factor)
        speed_kmh[i] = speed + (rand() - 0.5) * 8

        dist_km = (speed * step_sec) / 3600
        deg_per_km = 1 / 111.32
        cur_lat += math.cos(heading_rad) * dist_km * deg_per_km + (rand() - 0.5) * 0.0006
        cur_lon += math.sin(heading_rad) * dist_km * deg_per_km / math.cos((cur_lat * math.pi) / 180) + (
            rand() - 0.5
        ) * 0.0006
        lat[i] = cur_lat
        lon[i] = cur_lon

        fuel = max(4.0, 100 - (t * fuel_burn_rate))
        fuel_percent[i] = fuel

        sag = math.exp(-((t - battery_sag_center) ** 2) / (2 * 0.04**2)) * 2.6
        battery_voltage[i] = 28.2 - t * 15 - sag + (rand() - 0.5) * 0.2
        engine_temp_c[i] = 78 + phase_factor * 14 + (rand() - 0.5) * 3

        channel1_quality[i] = 10 + rand() * 25 if _in_any_window(ch1_dips, i) else 70 + rand() * 25
        channel2_quality[i] = 30 + rand() * 20 if _in_any_window(ch2_dips, i) else 82 + rand() * 15
        # Split into thirds (high/medium/low) rather than a flat 92-100 band —
        # gives the satellite tab's map coloring a clear, visually-checkable
        # green/yellow/red progression along the route instead of always green.
        if t < 1 / 3:
            channel3_quality[i] = 88 + rand() * 10
        elif t < 2 / 3:
            channel3_quality[i] = 45 + rand() * 10
        else:
            channel3_quality[i] = 5 + rand() * 15

        in_gps_block = _in_any_window(gps_block_windows, i)
        gps_satellites[i] = rand() * 2 if in_gps_block else 7 + rand() * 5

    raw = FlightDebriefRawColumns(
        timeSec=time_sec,
        lat=lat,
        lon=lon,
        altitude=altitude,
        speedKmh=speed_kmh,
        fuelPercent=fuel_percent,
        batteryVoltage=battery_voltage,
        engineTempC=engine_temp_c,
        channel1Quality=channel1_quality,
        channel2Quality=channel2_quality,
        channel3Quality=channel3_quality,
        gpsSatellites=gps_satellites,
        tailNumber=tail_number,
        sortieId=sortie_id,
        platformType=platform_type,
        fuelCapacityLiters=fuel_capacity_liters,
        # Demo flights use the generic/legacy schema only — none of the
        # real-world telemetry fields apply, so these are all empty/NaN.
        altitudeGps=np.full(n, np.nan, dtype=np.float64),
        fuelLevelAbs=np.full(n, np.nan, dtype=np.float32),
        flightMode=np.full(n, np.nan, dtype=np.float32),
        # "0"/"1" rather than blank — blank is excluded from the quality-%
        # calculation entirely (see comms_stats._percent_true), which used to
        # leave the secondary/satellite "איכות הקשר" card always showing "—".
        # A channel's own loss flag reads "1" during its OFF window too — the
        # real-world quirk _percent_true_when_on exists to correctly exclude.
        link1Loss=["1" if _in_any_window(ch1_dips, i) or _in_any_window(main_off_windows, i) else "0" for i in range(n)],
        link2Loss=["1" if _in_any_window(link2_fail_windows, i) else "0" for i in range(n)],
        satLinkLoss=["1" if _in_any_window(sat_fail_windows, i) or _in_any_window(sat_off_windows, i) else "0" for i in range(n)],
        mainCommOn=["0" if _in_any_window(main_off_windows, i) else "1" for i in range(n)],
        secondaryCommOn=["1"] * n,
        satCommOn=["0" if _in_any_window(sat_off_windows, i) else "1" for i in range(n)],
        extras={},
    )

    return FlightDebriefDataset(
        id=f"demo-{s.tailNumber}-{s.sortieId}",
        label=f"{s.sortieId} — {s.tailNumber}",
        raw=raw,
        meta=FlightDebriefDatasetMeta(
            fileName=f"{s.sortieId}.csv",
            rowCount=n,
            durationSec=float(time_sec[n - 1] - time_sec[0]),
            loadedAt=round(time.time() * 1000),
            bbox=compute_bbox(lat, lon),
            tailNumber=s.tailNumber,
            sortieId=s.sortieId,
            platformType=s.platformType,
            date=s.date,
        ),
    )
