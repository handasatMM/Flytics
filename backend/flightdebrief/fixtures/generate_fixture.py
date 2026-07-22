#!/usr/bin/env python
"""
Generates fixtures/generated-multi-tail.csv: a larger synthetic CSV covering two
tail numbers (so it exercises the backend's split_by_tail_number path end-to-end),
with a handful of comm disconnects, a GPS-blocked window, and one faulted
component per tail. Ported from generate-fixture.mjs — same seeded-PRNG
approach as app/lib/demo_flights.py, adapted to emit real CSV rows (separate
Date/Time columns, dd/mm/yyyy) instead of in-memory arrays.
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.lib.demo_flights import mulberry32  # noqa: E402

TAILS = [
    {"tail": "4X-345", "sortie": "S-3001", "platform": "FixedWing", "seed": 11, "startLat": 32.0, "startLon": 34.8, "headingDeg": 25},
    {"tail": "4X-212", "sortie": "S-3002", "platform": "Rotary", "seed": 22, "startLat": 31.3, "startLon": 34.5, "headingDeg": -60},
]

STEP_SEC = 5
DURATION_MIN = 20
N = round((DURATION_MIN * 60) / STEP_SEC)

HEADER = [
    "Date", "Time", "Latitude", "Longitude", "Altitude", "Speed", "Fuel", "Battery", "EngineTemp",
    "Channel1Quality", "Channel2Quality", "Channel3Quality", "GpsBlocked", "GpsSatellites",
    "TailNumber", "SortieId", "PlatformType",
    "Component1Fault", "Component2Fault", "Component3Fault", "Component4Fault", "FuelCapacityLiters",
]


def _pad(n: int) -> str:
    return str(n).zfill(2)


def _rows_for_tail(cfg: dict, date_str: str) -> list[str]:
    rand = mulberry32(cfg["seed"])
    heading_rad = (cfg["headingDeg"] * math.pi) / 180
    cruise_alt = 3000 if cfg["platform"] == "Rotary" else 20000
    cruise_speed = 200 if cfg["platform"] == "Rotary" else 400
    capacity_l = 100 if cfg["platform"] == "Rotary" else 220
    faulty_component = 1 + math.floor(rand() * 4)
    fault_start = math.floor(N * 0.4)
    fault_len = 4

    lat = cfg["startLat"]
    lon = cfg["startLon"]
    rows: list[str] = []

    for i in range(N):
        t = i / N
        climb = min(1.0, t / 0.12)
        descent = min(1.0, (1 - t) / 0.15)
        phase = min(climb, descent)

        altitude = round(cruise_alt * phase)
        speed = round(cruise_speed * (0.3 + 0.7 * phase) + (rand() - 0.5) * 8)
        dist_km = (speed * STEP_SEC) / 3600
        deg_per_km = 1 / 111.32
        lat += math.cos(heading_rad) * dist_km * deg_per_km + (rand() - 0.5) * 0.0006
        lon += (math.sin(heading_rad) * dist_km * deg_per_km) / math.cos((lat * math.pi) / 180) + (rand() - 0.5) * 0.0006

        fuel = max(4.0, 100 - t * 60)
        battery = round(28.2 - t * 15 + (rand() - 0.5) * 0.2, 1)
        engine_temp = round(78 + phase * 14 + (rand() - 0.5) * 3)

        in_sustained_dip = N * 0.5 < i < N * 0.5 + 4
        in_short_dip = i == math.floor(N * 0.75)
        if in_sustained_dip:
            ch1 = round(10 + rand() * 15)
        elif in_short_dip:
            ch1 = round(15 + rand() * 10)
        else:
            ch1 = round(75 + rand() * 20)
        ch2 = round(82 + rand() * 15)
        ch3 = round(92 + rand() * 8)

        in_gps_block = N * 0.3 < i < N * 0.3 + 3
        gps_blocked = "true" if in_gps_block else "false"
        gps_sats = math.floor(rand() * 2) if in_gps_block else round(7 + rand() * 5)

        faults = [False, False, False, False]
        if fault_start <= i < fault_start + fault_len:
            faults[faulty_component - 1] = True

        time_of_day_sec = 8 * 3600 + i * STEP_SEC
        hh = math.floor(time_of_day_sec / 3600) % 24
        mm = math.floor((time_of_day_sec % 3600) / 60)
        ss = time_of_day_sec % 60

        rows.append(
            ",".join(
                str(v)
                for v in [
                    date_str, f"{_pad(hh)}:{_pad(mm)}:{_pad(ss)}",
                    f"{lat:.5f}", f"{lon:.5f}", altitude, speed, f"{fuel:.1f}", battery, engine_temp,
                    ch1, ch2, ch3, gps_blocked, gps_sats,
                    cfg["tail"], cfg["sortie"], cfg["platform"],
                    str(faults[0]).lower(), str(faults[1]).lower(), str(faults[2]).lower(), str(faults[3]).lower(),
                    capacity_l,
                ]
            )
        )
    return rows


def main() -> None:
    date_str = "19/07/2026"
    all_rows: list[str] = []
    for cfg in TAILS:
        all_rows.extend(_rows_for_tail(cfg, date_str))
    csv = "\n".join([",".join(HEADER), *all_rows]) + "\n"

    out_path = Path(__file__).resolve().parent / "generated-multi-tail.csv"
    out_path.write_text(csv, encoding="utf-8")
    print(f"Wrote {len(all_rows)} rows across {len(TAILS)} tails -> {out_path}")


if __name__ == "__main__":
    main()
