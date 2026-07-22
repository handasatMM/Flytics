#!/usr/bin/env python
"""
Generates fixtures/sample-flight-real-schema.csv: a customer-facing demo CSV
using the *exact* real-world column names the user's production data source
provides (see app/lib/fd_roles.py for the corresponding role mappings).
Deterministic (seeded PRNG, same mulberry32 as demo_flights.py) so re-running
this script produces byte-identical output.

Includes the "unmapped" columns too (uav_apl_alt_cmd_rpt_vir, alt_rpt_vir,
uav_east_coord_vir, uav_north_coord_vir, uav_heading_rpt_vir,
uav_ant_direction_rpt_vir, true_airspeed_rpt, fuel_volume) so the fixture is a
faithful stand-in for a real export — the app just doesn't map them to
anything (per "the app doesn't need to use all of the columns").

Deliberately has NO battery or component-fault columns, to demo the
Battery/Components tabs' "TBD" placeholder state.
"""

from __future__ import annotations

import math
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.lib.demo_flights import mulberry32  # noqa: E402

SEED = 7001
STEP_SEC = 1
DURATION_MIN = 24
N = (DURATION_MIN * 60) // STEP_SEC

START_LAT = 31.9860
START_LON = 34.7440
HEADING_DEG = 55
UAV_ADDRESS = 40521
INITIAL_FUEL_L = 300.0
CRUISE_ALT_FT = 4800.0
CRUISE_SPEED_KMH = 165.0

HEADER = [
    "timestamp", "latitude", "longitude",
    "uav_gps_altitude_rpt", "uav_alt_rpt", "uav_apl_alt_cmd_rpt_vir", "alt_rpt_vir",
    "uav_east_coord_vir", "uav_north_coord_vir", "uav_heading_rpt_vir", "uav_ant_direction_rpt_vir",
    "ground_speed_rpt", "true_airspeed_rpt",
    "heron_fuel_level_rpt", "fuel_volume", "initial_fuel_rpt", "fuel_temp_rpt",
    "engine_load_rpt", "engine_coolant_temp",
    "link1_loss_rpt", "link2_loss_rpt", "sat_link_loss",
    "gps1_fail", "gps2_fail", "ing_gps_fail", "gps_jamming_alert", "ins_gps_num_of_sats",
    "flight_mode", "uav_address_rpt",
]


def _scatter_windows(rand, n: int, count: int, min_len: float, max_len: float) -> list[dict[str, int]]:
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


def _fmt_ts(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%d %H:%M:%S.%f") + "+00:00"


def main() -> None:
    rand = mulberry32(SEED)
    start_dt = datetime(2026, 7, 12, 6, 30, 0, tzinfo=timezone.utc)
    heading_rad = (HEADING_DEG * math.pi) / 180

    link1_dips = _scatter_windows(rand, N, 3, 3, 8)
    link2_dips = _scatter_windows(rand, N, 2, 2, 5)
    sat_link_dips = _scatter_windows(rand, N, 1, 4, 10)
    gps1_fails = _scatter_windows(rand, N, 1, 3, 6)
    gps2_fails = _scatter_windows(rand, N, 1, 3, 6)
    ins_gps_fails = _scatter_windows(rand, N, 1, 2, 4)
    jam_alerts = _scatter_windows(rand, N, 1, 3, 5)

    # flight_mode: a handful of distinct reported codes over the flight —
    # 0 idle, 1 takeoff, 2 climb, 3 cruise, 4 descent, 5 landing.
    mode_bounds = [0, round(N * 0.03), round(N * 0.08), round(N * 0.14), round(N * 0.82), round(N * 0.95), N]
    mode_values = [0, 1, 2, 3, 4, 5]

    def flight_mode_at(i: int) -> int:
        for b in range(len(mode_bounds) - 1):
            if mode_bounds[b] <= i < mode_bounds[b + 1]:
                return mode_values[b]
        return mode_values[-1]

    cur_lat, cur_lon = START_LAT, START_LON
    rows: list[str] = []

    for i in range(N):
        t = i / N
        climb = min(1.0, t / 0.1)
        descent = min(1.0, (1 - t) / 0.15)
        phase = min(climb, descent)

        gps_alt = CRUISE_ALT_FT * phase + (rand() - 0.5) * 15
        alt_rpt = gps_alt * 0.98 + 20 + (rand() - 0.5) * 20
        alt_cmd_vir = CRUISE_ALT_FT * phase
        alt_rpt_vir = gps_alt + (rand() - 0.5) * 10

        speed = CRUISE_SPEED_KMH * (0.25 + 0.75 * phase) + (rand() - 0.5) * 6
        tas = speed * 1.02 + (rand() - 0.5) * 4

        dist_km = (speed * STEP_SEC) / 3600
        deg_per_km = 1 / 111.32
        cur_lat += math.cos(heading_rad) * dist_km * deg_per_km + (rand() - 0.5) * 0.00003
        cur_lon += math.sin(heading_rad) * dist_km * deg_per_km / math.cos((cur_lat * math.pi) / 180) + (
            rand() - 0.5
        ) * 0.00003

        # Rough ITM/UTM-like projected coordinates (unmapped/unused by the app —
        # just needs to look like plausible telemetry, not a real projection).
        east_coord = round(700000 + (cur_lon - 34.7) * 96000)
        north_coord = round(3480000 + (cur_lat - 31.9) * 111000)

        heading = (HEADING_DEG + (rand() - 0.5) * 6) % 360
        ant_dir = (heading + 180 + (rand() - 0.5) * 10) % 360

        fuel_l = max(8.0, INITIAL_FUEL_L - t * (INITIAL_FUEL_L - 40) + (rand() - 0.5) * 0.5)
        fuel_volume = fuel_l + (rand() - 0.5) * 1.2
        fuel_temp = 19 + t * 4 + (rand() - 0.5) * 0.8

        engine_load = 35 + phase * 45 + (rand() - 0.5) * 6
        coolant_temp = 38 + min(1.0, t / 0.08) * 50 + (rand() - 0.5) * 2

        link1 = "true" if _in_any_window(link1_dips, i) else "false"
        link2 = "true" if _in_any_window(link2_dips, i) else "false"
        sat_link = "true" if _in_any_window(sat_link_dips, i) else "false"
        gps1_fail = "true" if _in_any_window(gps1_fails, i) else "false"
        gps2_fail = "true" if _in_any_window(gps2_fails, i) else "false"
        ins_gps_fail = "true" if _in_any_window(ins_gps_fails, i) else "false"
        jam_alert = "true" if _in_any_window(jam_alerts, i) else "false"
        num_sats = 3 + round(rand() * 2) if (gps1_fail == "true" or gps2_fail == "true") else 9 + round(rand() * 3)

        ts = _fmt_ts(start_dt + timedelta(seconds=i * STEP_SEC))

        rows.append(
            ",".join(
                str(v)
                for v in [
                    ts, f"{cur_lat:.8f}", f"{cur_lon:.8f}",
                    round(gps_alt, 1), round(alt_rpt, 3), round(alt_cmd_vir, 3), round(alt_rpt_vir, 3),
                    east_coord, north_coord, round(heading, 3), round(ant_dir, 3),
                    round(speed, 1), round(tas, 1),
                    round(fuel_l, 3), round(fuel_volume, 3), round(INITIAL_FUEL_L, 1), round(fuel_temp, 3),
                    round(engine_load, 3), round(coolant_temp, 3),
                    link1, link2, sat_link,
                    gps1_fail, gps2_fail, ins_gps_fail, jam_alert, num_sats,
                    flight_mode_at(i), UAV_ADDRESS,
                ]
            )
        )

    csv = "\n".join([",".join(HEADER), *rows]) + "\n"
    out_path = Path(__file__).resolve().parent / "sample-flight-real-schema.csv"
    out_path.write_text(csv, encoding="utf-8")
    print(f"Wrote {len(rows)} rows -> {out_path}")


if __name__ == "__main__":
    main()
