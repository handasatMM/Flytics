#!/usr/bin/env python
"""Generates two demo CSVs for manually exercising the satcom and supernova
apps end-to-end (upload -> map/charts -> ML insights / obstruction clusters),
since neither app ships sample data of its own (only backend/flightdebrief
does). Column headers are literal synonyms from the apps' own role registries
(src/lib/schema/roles.ts, src/supernova/lib/schema/roles.ts) so both files
auto-map with full confidence on upload — no manual column mapping needed.

Deterministic (seeded) — rerun any time to regenerate identical files.
"""

from __future__ import annotations

import csv
import math
import random
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parent


# ----------------------------------------------------------------------------
# satcom-demo-flight.csv — one flight, roll-driven signal degradation plus a
# handful of short dropout events, so InsightsCards/MlInsightsCards and the
# disconnections dashboard all have something real to show.
# ----------------------------------------------------------------------------

def generate_satcom_csv() -> None:
    random.seed(7)
    rows = []
    duration_sec = 720  # 12 minutes @ 1 Hz
    center_lat, center_lon = 32.05, 34.78
    radius_deg = 0.05

    # A few short signal dropouts (occlusion/obstruction events), each 2-6s,
    # scattered through the flight — these should show up as red dots in the
    # disconnections dashboard (default rule: UAV Es/No below 5).
    dropout_windows = [(90, 94), (240, 246), (310, 313), (480, 485), (610, 616)]

    for t in range(duration_sec):
        frac = t / duration_sec
        # Racetrack path: continuous heading rotation, one full loop every 90s.
        angle = (t / 90.0) * 2 * math.pi
        lat = center_lat + radius_deg * math.sin(angle)
        lon = center_lon + radius_deg * math.cos(angle)
        heading = (math.degrees(angle) + 90) % 360

        # Banking turns: roll oscillates faster than the heading loop itself.
        roll = 25 * math.sin(2 * math.pi * t / 45) + random.gauss(0, 2)
        pitch = 2 + 1.5 * math.sin(2 * math.pi * t / 130) + random.gauss(0, 0.5)

        climb = min(1.0, frac / 0.08)
        descent = min(1.0, (1 - frac) / 0.08)
        alt_phase = min(climb, descent)
        gps_alt = 500 + alt_phase * 4500 + random.gauss(0, 15)
        baro_alt = gps_alt - 40 + random.gauss(0, 10)

        ant_mech_azimuth = (heading + 45) % 360 + random.gauss(0, 1.5)
        # Antenna tracking error grows with steep bank — a secondary (weaker)
        # driver alongside roll, so the ML insights ranking has more than one
        # real feature to surface.
        ant_rx_elev = 35 - 0.03 * (roll ** 2) / 10 + random.gauss(0, 1.2)
        ant_tx_elev = 33 - 0.02 * (roll ** 2) / 10 + random.gauss(0, 1.2)

        in_dropout = any(a <= t <= b for a, b in dropout_windows)
        uav_esno = 12 - 0.018 * (roll ** 2) + random.gauss(0, 0.4)
        gdt_esno = 10 - 0.015 * (roll ** 2) + random.gauss(0, 0.4)
        gdt_rssi = -55 - 0.03 * (roll ** 2) + random.gauss(0, 1.0)
        if in_dropout:
            uav_esno = random.uniform(-3, 1)
            gdt_esno = random.uniform(-4, 0)
            gdt_rssi = random.uniform(-95, -85)

        if uav_esno > 10:
            rate = "4Mbps"
        elif uav_esno > 6:
            rate = "2Mbps"
        elif uav_esno > 2:
            rate = "1Mbps"
        else:
            rate = "512kbps"

        h, rem = divmod(t, 3600)
        m, s = divmod(rem, 60)
        rows.append([
            f"{h:02d}:{m:02d}:{s:02d}",
            f"{lat:.6f}", f"{lon:.6f}",
            f"{heading:.2f}", f"{pitch:.2f}", f"{roll:.2f}",
            f"{gps_alt:.1f}", f"{baro_alt:.1f}",
            f"{ant_mech_azimuth:.2f}", f"{ant_rx_elev:.2f}", f"{ant_tx_elev:.2f}",
            f"{uav_esno:.2f}", f"{gdt_esno:.2f}", f"{gdt_rssi:.2f}",
            rate,
        ])

    header = [
        "Timestamp", "Latitude", "Longitude", "Heading", "Pitch", "Roll",
        "GPS Alt", "Baro Alt", "Ant Mech Az", "Antenna RX Elevation", "Antenna TX Elevation",
        "UAV EsNo", "GDT EsNo", "GDT RSSI", "Inbound Rate",
    ]
    path = OUT_DIR / "satcom-demo-flight.csv"
    with path.open("w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(header)
        writer.writerows(rows)
    print(f"Wrote {path.name} ({len(rows)} rows)")


# ----------------------------------------------------------------------------
# supernova-demo-fleet.csv — three tails whose obstruction events recur at
# the same 3 geographic hotspots (same coordinates as
# backend/ml/fixtures/supernova_clusters_fixture.json), so the obstruction
# clustering feature has a real recurring pattern to find, plus scattered
# one-off noise points that shouldn't cluster.
# ----------------------------------------------------------------------------

HOTSPOTS = [(32.05, 34.78), (31.90, 34.90), (32.20, 34.65)]

TAILS = [
    {"tail": "4X-101", "terminal": "TERM-01", "seed": 101, "start": (32.02, 34.75), "hotspots": [0, 1]},
    {"tail": "4X-202", "terminal": "TERM-02", "seed": 202, "start": (31.88, 34.87), "hotspots": [1, 2]},
    {"tail": "4X-303", "terminal": "TERM-03", "seed": 303, "start": (32.18, 34.62), "hotspots": [0, 2]},
]

STEP_SEC = 5
DURATION_MIN = 12
N = (DURATION_MIN * 60) // STEP_SEC
DATE_STR = "22/07/2026"


def generate_supernova_csv() -> None:
    rows = []

    for cfg in TAILS:
        rand = random.Random(cfg["seed"])
        lat, lon = cfg["start"]
        uptime = rand.randint(1000, 50000)

        # Each assigned hotspot gets one obstructed pass — a contiguous run of
        # samples near that hotspot's coordinates, partway through the flight.
        obstructed_windows = []
        for i, h_idx in enumerate(cfg["hotspots"]):
            start = int(N * (0.25 + 0.35 * i))
            obstructed_windows.append((start, start + 8, h_idx))

        # One isolated noise blip, far from every hotspot.
        noise_idx = rand.randint(int(N * 0.6), int(N * 0.7))

        for i in range(N):
            t = i * STEP_SEC
            in_window = next((w for w in obstructed_windows if w[0] <= i < w[1]), None)

            if in_window:
                hlat, hlon = HOTSPOTS[in_window[2]]
                lat = hlat + rand.gauss(0, 0.0012)
                lon = hlon + rand.gauss(0, 0.0012)
                obstructions = rand.randint(1, 3)
                signal_quality = rand.uniform(35, 60)
                download = rand.uniform(2, 8)
                upload = rand.uniform(0.5, 2)
                latency = rand.uniform(180, 400)
                ping_drop = rand.uniform(8, 25)
            elif i == noise_idx:
                lat = lat + rand.gauss(0, 0.02)
                lon = lon + rand.gauss(0, 0.02)
                obstructions = 1
                signal_quality = rand.uniform(50, 70)
                download = rand.uniform(5, 12)
                upload = rand.uniform(1, 3)
                latency = rand.uniform(120, 220)
                ping_drop = rand.uniform(4, 12)
            else:
                # Gentle drift toward the next assigned hotspot, clear link.
                target = HOTSPOTS[cfg["hotspots"][0]]
                lat += (target[0] - lat) * 0.01 + rand.gauss(0, 0.0006)
                lon += (target[1] - lon) * 0.01 + rand.gauss(0, 0.0006)
                obstructions = 0
                signal_quality = rand.uniform(82, 98)
                download = rand.uniform(15, 30)
                upload = rand.uniform(4, 9)
                latency = rand.uniform(25, 60)
                ping_drop = rand.uniform(0, 2)

            uptime += STEP_SEC
            h, rem = divmod(t % 86400, 3600)
            m, s = divmod(rem, 60)

            rows.append([
                DATE_STR, f"{h:02d}:{m:02d}:{s:02d}",
                f"{lat:.6f}", f"{lon:.6f}",
                cfg["terminal"],
                f"{download:.2f}", f"{upload:.2f}", f"{latency:.1f}", f"{ping_drop:.2f}",
                f"{signal_quality:.1f}", uptime, obstructions,
                "v2.3.1", cfg["tail"],
                f"{rand.uniform(3000, 8000):.0f}", f"{rand.uniform(250, 400):.1f}", f"{rand.uniform(-5, 5):.1f}",
                rand.randint(8, 14), "true",
            ])

    header = [
        "Date", "Time", "Latitude", "Longitude", "Terminal Id",
        "Download Mbps", "Upload Mbps", "Latency Ms", "Ping Drop Rate",
        "Signal Quality", "Uptime Sec", "Obstructions",
        "Software Version", "Tail Number",
        "Altitude", "Horizontal Speed", "Vertical Speed",
        "GPS Satellites", "GPS Ready",
    ]
    path = OUT_DIR / "supernova-demo-fleet.csv"
    with path.open("w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(header)
        writer.writerows(rows)
    print(f"Wrote {path.name} ({len(rows)} rows across {len(TAILS)} tails)")


if __name__ == "__main__":
    generate_satcom_csv()
    generate_supernova_csv()
