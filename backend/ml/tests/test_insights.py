"""Checks for the insights model and routes. They cover the known-ground-truth
fixture plus synthetic cases for grouped evaluation, grouped importance,
circular features and missing columns.

Run from backend/ml:  python -m pytest -q
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

ML_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML_DIR))

from app.lib.satcom_insight_model import compute_flight_dynamics_insights  # noqa: E402
from app.server import app  # noqa: E402

client = TestClient(app)


def _fixture() -> dict:
    return json.loads((ML_DIR / "fixtures" / "satcom_insights_fixture.json").read_text())


def _cols(body: dict) -> tuple[dict[str, np.ndarray], np.ndarray]:
    features = {k: np.array(v, dtype=float) for k, v in body["features"].items()}
    return features, np.array(body["target"], dtype=float)


def _synthetic_fleet(n_flights: int = 3, rows: int = 1500, seed: int = 1):
    """Signal driven by |roll| (attitude) and altitude. Altitude is reported
    three times (near-duplicates), and pitch/heading are noise."""
    rng = np.random.default_rng(seed)
    cols: dict[str, list[np.ndarray]] = {k: [] for k in ["roll", "pitch", "heading", "baroAlt", "gpsAlt", "altitude"]}
    target, groups = [], []
    for f in range(n_flights):
        t = np.arange(rows)
        roll = 30 * np.sin(t / 40 + f) + rng.normal(0, 2, rows)
        alt = 3000 + 2000 * np.sin(t / 300 + f) + rng.normal(0, 30, rows)
        cols["roll"].append(roll)
        cols["pitch"].append(rng.normal(0, 3, rows))
        cols["heading"].append(rng.uniform(0, 360, rows))
        cols["baroAlt"].append(alt + rng.normal(0, 10, rows))
        cols["gpsAlt"].append(alt + rng.normal(0, 10, rows))
        cols["altitude"].append(alt)
        target.append(12 - 0.01 * roll**2 + 0.001 * alt + rng.normal(0, 0.4, rows))
        groups.append(np.full(rows, f))
    features = {k: np.concatenate(v) for k, v in cols.items()}
    return features, np.concatenate(target), np.concatenate(groups)


def test_fixture_ranks_roll_first_with_blocked_evaluation():
    features, target = _cols(_fixture())
    result = compute_flight_dynamics_insights(features, target)
    assert result["evaluation"] == "blocked"
    assert result["importances"][0]["feature"] == "roll"
    assert result["rSquared"] is not None and result["rSquared"] > 0.5
    assert "roll" in result["partialDependence"]


def test_cross_flight_evaluation_and_grouped_importance():
    features, target, groups = _synthetic_fleet()
    result = compute_flight_dynamics_insights(
        features,
        target,
        groups=groups,
        feature_groups={"Attitude": ["roll", "pitch"], "Altitude": ["baroAlt", "gpsAlt", "altitude"]},
        circular={"heading": 360},
    )
    assert result["evaluation"] == "crossFlight"
    assert result["flightCount"] == 3
    assert result["foldCount"] == 3
    assert len(result["rSquaredCrossFlightFolds"]) == 3
    assert result["rSquaredCrossFlight"] > 0.5
    assert result["rSquaredBlocked"] is not None

    groups_ranked = [g["group"] for g in result["groupImportances"]]
    assert groups_ranked[:2] == ["Attitude", "Altitude"] or groups_ranked[:2] == ["Altitude", "Attitude"]
    assert groups_ranked[-1] == "heading"

    # The altitude group carries more than any single altitude column alone.
    by_group = {g["group"]: g["importanceMean"] for g in result["groupImportances"]}
    by_feature = {f["feature"]: f["importanceMean"] for f in result["importances"]}
    assert by_group["Altitude"] > max(by_feature["baroAlt"], by_feature["gpsAlt"], by_feature["altitude"])


def test_circular_feature_is_one_feature_on_angle_scale():
    rng = np.random.default_rng(3)
    n = 3000
    heading = rng.uniform(0, 360, n)
    noise = rng.normal(0, 3, n)
    # Peak signal when heading points north (0/360), i.e. wraps around.
    target = 10 * np.cos(np.radians(heading)) + rng.normal(0, 0.5, n)
    result = compute_flight_dynamics_insights(
        {"heading": heading, "noise": noise}, target, circular={"heading": 360},
    )
    assert result["importances"][0]["feature"] == "heading"
    assert {f["feature"] for f in result["importances"]} == {"heading", "noise"}
    curve = result["partialDependence"]["heading"]
    xs = [p["x"] for p in curve]
    ys = [p["y"] for p in curve]
    assert xs[0] == 0.0 and xs[-1] == 360.0
    assert abs(ys[0] - ys[-1]) < 1.5  # 0 and 360 degrees agree
    assert ys[0] > ys[len(ys) // 2] + 10  # north beats south


def test_circular_curve_stays_on_the_observed_arc():
    rng = np.random.default_rng(4)
    n = 2000
    # A 12-minute recording: clock hours 0.0-0.2 of a 24 h period.
    hour = np.linspace(0.0, 0.2, n)
    target = 50 + 100 * hour + rng.normal(0, 0.5, n)
    result = compute_flight_dynamics_insights({"hourOfDay": hour}, target, circular={"hourOfDay": 24})
    xs = [p["x"] for p in result["partialDependence"]["hourOfDay"]]
    assert 0.0 <= min(xs) and max(xs) <= 0.2

    # Headings 340-20 degrees wrap past north: one continuous range below/above 0.
    heading = np.mod(rng.uniform(-20, 20, n), 360)
    target = 5 + 0.2 * np.where(heading > 180, heading - 360, heading) + rng.normal(0, 0.3, n)
    result = compute_flight_dynamics_insights({"heading": heading}, target, circular={"heading": 360})
    xs = [p["x"] for p in result["partialDependence"]["heading"]]
    assert -20 <= xs[0] < 0 < xs[-1] <= 20
    assert xs == sorted(xs)


def test_unmapped_column_is_dropped_not_fatal():
    features, target = _cols(_fixture())
    features["antMechAzimuth"] = np.full_like(target, np.nan)  # column absent from file
    features["pitch"][::3] = np.nan  # partially missing column stays in
    result = compute_flight_dynamics_insights(features, target)
    assert result["droppedFeatures"] == ["antMechAzimuth"]
    assert result["sampleCount"] == len(target)
    assert result["importances"][0]["feature"] == "roll"


def test_too_few_samples_returns_empty_result():
    result = compute_flight_dynamics_insights({"roll": np.arange(10.0)}, np.arange(10.0))
    assert result["sampleCount"] == 10
    assert result["importances"] == [] and result["rSquared"] is None


@pytest.mark.parametrize("path", ["/mlapi/satcom/insights", "/mlapi/supernova/insights"])
def test_routes_accept_groups_and_options(path):
    features, target, groups = _synthetic_fleet(n_flights=2, rows=400)
    body = {
        "features": {k: [None if not np.isfinite(x) else round(float(x), 3) for x in v] for k, v in features.items()},
        "target": [round(float(x), 3) for x in target],
        "groups": [int(g) for g in groups],
        "featureGroups": {"Altitude": ["baroAlt", "gpsAlt", "altitude"]},
        "circularFeatures": {"heading": 360},
    }
    res = client.post(path, json=body)
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["evaluation"] == "crossFlight"
    assert data["groupImportances"]


def test_route_rejects_mismatched_groups():
    res = client.post(
        "/mlapi/satcom/insights",
        json={"features": {"roll": [1, 2, 3]}, "target": [1, 2, 3], "groups": [0, 1]},
    )
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "LENGTH_MISMATCH"
