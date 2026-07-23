#!/usr/bin/env python
"""Generates deterministic JSON fixtures for the two ML endpoints, so both
have a known-ground-truth input for local dev and the validation checks
described in the plan (does the satcom model recover "roll matters most",
does DBSCAN recover the right cluster count).

- satcom_insights_fixture.json: `target` is built mostly from `roll` (plus
  noise), with `pitch`/`heading` deliberately near-irrelevant — the insights
  endpoint should rank `roll` first.
- supernova_clusters_fixture.json: three tight groups of points around known
  centers, plus scattered noise points — DBSCAN with the default eps/min
  samples should recover exactly 3 clusters.
"""

from __future__ import annotations

import json
import random
from pathlib import Path

random.seed(42)

FIXTURES_DIR = Path(__file__).resolve().parent


def _generate_satcom_insights_fixture() -> dict[str, object]:
    n = 500
    roll, pitch, heading, target = [], [], [], []
    for _ in range(n):
        r = random.uniform(-45, 45)
        p = random.uniform(-10, 10)
        h = random.uniform(0, 360)
        # Peaks near roll=0, falls off with |roll| — pitch/heading contribute
        # only noise, so they shouldn't outrank roll.
        signal = 10 - 0.02 * (r ** 2) + random.gauss(0, 0.5)
        roll.append(round(r, 3))
        pitch.append(round(p, 3))
        heading.append(round(h, 3))
        target.append(round(signal, 3))

    return {
        "features": {"roll": roll, "pitch": pitch, "heading": heading},
        "target": target,
    }


def _generate_supernova_clusters_fixture() -> dict[str, object]:
    centers = [(32.05, 34.78), (31.90, 34.90), (32.20, 34.65)]
    points = []
    for center_lat, center_lon in centers:
        for _ in range(15):
            points.append({
                "lat": round(center_lat + random.gauss(0, 0.0015), 6),
                "lon": round(center_lon + random.gauss(0, 0.0015), 6),
                "severity": round(random.uniform(0.3, 1.0), 3),
            })
    # Scattered noise, far enough apart that it shouldn't form its own cluster.
    for _ in range(8):
        points.append({
            "lat": round(random.uniform(31.5, 32.5), 6),
            "lon": round(random.uniform(34.4, 35.1), 6),
            "severity": round(random.uniform(0.1, 0.5), 3),
        })
    random.shuffle(points)
    return {"points": points, "epsMeters": 300, "minSamples": 5}


def main() -> None:
    satcom_path = FIXTURES_DIR / "satcom_insights_fixture.json"
    supernova_path = FIXTURES_DIR / "supernova_clusters_fixture.json"
    satcom_path.write_text(json.dumps(_generate_satcom_insights_fixture(), indent=2))
    supernova_path.write_text(json.dumps(_generate_supernova_clusters_fixture(), indent=2))
    print(f"Wrote {satcom_path.name} and {supernova_path.name}")


if __name__ == "__main__":
    main()
