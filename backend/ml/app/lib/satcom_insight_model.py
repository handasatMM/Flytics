"""Learns, per request, which flight-dynamics parameters actually drive the
selected signal metric. It replaces the single hard-coded "roll vs. signal"
heuristic in the frontend's InsightsCards.tsx with a multivariate model that
can rank *any* of the candidate predictors the caller sends.

The module started in satcom, but it is schema-agnostic and serves both the
satcom and the supernova insights routes.

Honesty mechanisms. This model can't be inspected the way the hand-written
heuristic can, so it has to report its own confidence:

* Evaluation is held-out and respects how telemetry is structured:
  - When the caller says which flight each row came from (`groups`) and at
    least two flights are present, the score is cross-flight: GroupKFold,
    where a flight is never in both train and test. This is the question
    that matters operationally, i.e. "does what we learned carry over to
    another sortie?" Fleet transfer is known to be fragile.
  - In all cases a blocked (contiguous) k-fold score is also reported, with
    a purge gap around each test block. Every part of the recording gets
    tested. Under the old single 80/20 split, the test set was whatever
    came last, i.e. the last flight loaded, or the descent/landing of a
    single flight.
* Importance is grouped permutation importance on the held-out folds.
  Correlated columns (three altitude sources; satAngle, which is computed
  from roll/pitch/heading; RX/TX antenna elevations) split credit between
  them when permuted one at a time. Permuting a whole group with one shared
  row permutation measures what the group carries together. Per-feature
  scores are still returned, for transparency.
* Circular features (heading, azimuth, time of day) are expanded to sin/cos,
  so 359 degrees and 0 degrees are neighbours. They are reported, permuted,
  and given partial dependence as one feature on the original angle scale.
* Unexplained drops (optional, `events`): every row also gets an
  out-of-fold expected value from the evaluation folds, i.e. a prediction
  from a model that never saw that row (another flight, or another stretch
  of the same recording). In-sample predictions would partly memorize the
  very drops being flagged. Rows where the signal falls well short of what
  attitude, geometry and altitude predict are flagged along the lines of
  Telemanom (Hundman et al., KDD 2018): EWMA smoothing of the shortfall, a
  threshold, and Telemanom's pruning. A flagged drop must also be material
  (peak shortfall at least a quarter of the flight's normal signal range).
  The threshold is a robust z-score
  (median absolute deviation) rather than Telemanom's nonparametric search.
  That search rewards flagging *few* sequences, and on a sortie with several
  similar dropouts it chose a threshold only one point cleared, which
  pruning then removed (0 of 5 found on the demo flight). The robust
  threshold found 10 of 12 injected dropouts across the three demo flights,
  with no false events (tests/test_insights.py).
* Missing values: HistGradientBoosting handles NaN natively. Rows are
  dropped only when the *target* is missing, and features that are almost
  never present are dropped and reported. This means one unmapped column no
  longer wipes out every row.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.signal import lfilter, lfilter_zi
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.metrics import r2_score
from sklearn.model_selection import GroupKFold

MIN_SAMPLES = 30
TOP_N_FEATURES = 4  # how many groups get a partial-dependence curve
PDP_GRID_RESOLUTION = 25
PDP_MAX_ROWS = 2_000
PERM_REPEATS = 3
PERM_MAX_ROWS = 10_000
MAX_FOLDS = 4
# Each fold's model trains on at most this many rows, sampled at random
# (row order doesn't matter to the trees). This keeps a full request
# (folds + permutations + partial dependence) at roughly the cost of the old
# single-split version on one CPU. The frontend already caps the request at
# 100k rows (src/lib/ml/insights.ts).
FIT_MAX_ROWS = 40_000
MIN_FEATURE_COVERAGE = 0.05  # drop a feature present in < 5% of usable rows
_SEED = 0

# Unexplained-drop detection. A stretch is flagged when the smoothed
# shortfall exceeds EVENT_ROBUST_Z robust standard deviations
# (1.4826 x MAD) of that flight's own smoothed residual. EVENT_PRUNE_P is
# Telemanom's minimum percent decrease used in pruning (the paper's default).
EVENT_ROBUST_Z = 4.0
EVENT_PRUNE_P = 0.13
# ...and its peak shortfall must be material: at least this share of the
# flight's normal signal range (5th-95th percentile). This stops a 2 dB miss
# in a steep bank from being flagged on a flight whose residuals are
# otherwise tiny.
EVENT_MIN_RANGE_SHARE = 0.25


@dataclass
class _Design:
    """Model matrix plus the bookkeeping that maps columns back to features."""

    x: np.ndarray
    sources: list[str]  # original feature names, in column order of first use
    source_cols: dict[str, list[int]]  # feature -> its column indices in x
    circular: dict[str, float]  # feature -> period, for expanded features
    raw_circular: dict[str, np.ndarray]  # feature -> original angle values (for the PDP arc)


def _build_design(
    features: dict[str, np.ndarray],
    mask: np.ndarray,
    circular: dict[str, float],
) -> tuple[_Design, list[str]]:
    cols: list[np.ndarray] = []
    sources: list[str] = []
    source_cols: dict[str, list[int]] = {}
    used_circular: dict[str, float] = {}
    raw_circular: dict[str, np.ndarray] = {}
    dropped: list[str] = []
    n = int(mask.sum())

    for name, values in features.items():
        v = values[mask]
        coverage = float(np.isfinite(v).sum()) / n if n else 0.0
        if coverage < MIN_FEATURE_COVERAGE:
            dropped.append(name)
            continue
        period = circular.get(name)
        if period:
            angle = 2.0 * np.pi * v / period
            idx = [len(cols), len(cols) + 1]
            cols.extend([np.sin(angle), np.cos(angle)])
            used_circular[name] = float(period)
            raw_circular[name] = v
        else:
            idx = [len(cols)]
            cols.append(v)
        sources.append(name)
        source_cols[name] = idx

    x = np.column_stack(cols) if cols else np.empty((n, 0))
    design = _Design(x=x, sources=sources, source_cols=source_cols, circular=used_circular, raw_circular=raw_circular)
    return design, dropped


def _resolve_groups(design: _Design, feature_groups: dict[str, list[str]]) -> dict[str, list[str]]:
    """Group name -> member features. Every feature lands in exactly one group;
    anything the caller didn't group becomes its own group."""
    out: dict[str, list[str]] = {}
    assigned: set[str] = set()
    for group, members in feature_groups.items():
        present = [m for m in members if m in design.source_cols and m not in assigned]
        if present:
            out[group] = present
            assigned.update(present)
    for name in design.sources:
        if name not in assigned:
            out[name] = [name]
    return out


def _blocked_splits(n: int, k: int = MAX_FOLDS) -> list[tuple[np.ndarray, np.ndarray]]:
    """Contiguous test blocks, with a purge gap so rows right next to the
    test block (near-duplicates in 1-10 Hz telemetry) don't leak into
    training."""
    k = max(2, min(k, n // 10)) if n >= 20 else 2
    edges = np.linspace(0, n, k + 1).astype(int)
    gap = min(50, n // 100)
    all_idx = np.arange(n)
    splits = []
    for a, b in zip(edges[:-1], edges[1:]):
        if b - a < 2:
            continue
        test = all_idx[a:b]
        train = np.concatenate([all_idx[: max(0, a - gap)], all_idx[min(n, b + gap):]])
        if len(train) >= 2:
            splits.append((train, test))
    return splits


def _group_splits(groups: np.ndarray) -> list[tuple[np.ndarray, np.ndarray]]:
    n_groups = len(np.unique(groups))
    k = min(MAX_FOLDS, n_groups)
    return list(GroupKFold(n_splits=k).split(np.zeros(len(groups)), groups=groups))


def _new_model() -> HistGradientBoostingRegressor:
    return HistGradientBoostingRegressor(random_state=_SEED)


def _cap_rows(rows: np.ndarray, limit: int, rng: np.random.Generator) -> np.ndarray:
    if len(rows) <= limit:
        return rows
    return np.sort(rng.choice(rows, limit, replace=False))


def _safe_r2(y_true: np.ndarray, y_pred: np.ndarray) -> float | None:
    if len(y_true) < 2 or float(np.var(y_true)) == 0.0:
        return None
    return float(r2_score(y_true, y_pred))


def _permutation_drops(
    model: HistGradientBoostingRegressor,
    x: np.ndarray,
    y: np.ndarray,
    col_sets: dict[str, list[int]],
    rng: np.random.Generator,
) -> dict[str, list[float]]:
    """R² drop when each column set is shuffled together (one shared row
    permutation per repeat, so within-group relationships stay intact)."""
    base = _safe_r2(y, model.predict(x))
    if base is None:
        return {}
    cache: dict[tuple[int, ...], list[float]] = {}
    out: dict[str, list[float]] = {}
    for name, cols in col_sets.items():
        key = tuple(sorted(cols))
        if key not in cache:
            drops = []
            for _ in range(PERM_REPEATS):
                perm = rng.permutation(len(x))
                xp = x.copy()
                xp[:, cols] = x[perm][:, cols]
                score = _safe_r2(y, model.predict(xp))
                drops.append(base - (score if score is not None else base))
            cache[key] = drops
        out[name] = cache[key]
    return out


def _evaluate(
    design: _Design,
    y: np.ndarray,
    splits: list[tuple[np.ndarray, np.ndarray]],
    col_sets: dict[str, list[int]] | None,
    rng: np.random.Generator,
    oof: np.ndarray | None = None,
) -> tuple[list[float], dict[str, list[float]]]:
    """Fit/score each fold. Optionally collect permutation drops on the
    held-out part of every fold, and write each fold's held-out predictions
    into `oof` (out-of-fold expected values)."""
    scores: list[float] = []
    drops: dict[str, list[float]] = {}
    for train, test in splits:
        train = _cap_rows(train, FIT_MAX_ROWS, rng)
        model = _new_model().fit(design.x[train], y[train])
        predicted = model.predict(design.x[test])
        if oof is not None:
            oof[test] = predicted
        score = _safe_r2(y[test], predicted)
        if score is None:
            continue
        scores.append(score)
        if col_sets:
            test_rows = _cap_rows(test, PERM_MAX_ROWS, rng)
            fold_drops = _permutation_drops(model, design.x[test_rows], y[test_rows], col_sets, rng)
            for name, values in fold_drops.items():
                drops.setdefault(name, []).extend(values)
    return scores, drops


def _summarize(drops: dict[str, list[float]], names: list[str]) -> list[tuple[str, float, float]]:
    rows = []
    for name in names:
        values = drops.get(name, [])
        mean = float(np.mean(values)) if values else 0.0
        std = float(np.std(values)) if values else 0.0
        rows.append((name, mean, std))
    rows.sort(key=lambda r: r[1], reverse=True)
    return rows


def _circular_grid(values: np.ndarray, period: float) -> np.ndarray | None:
    """Grid for a circular feature's response curve, restricted to the arc the
    data actually covers. A 12-minute recording covers 0.2 h of a 24 h
    clock, and a survey line may hold one heading band. Drawing the curve
    over the whole circle would plot the model's extrapolation into angles it
    never saw. An arc that wraps past 0 (e.g. headings 340°→20°) comes back
    as one continuous range starting below 0 (-20..20), so the line doesn't
    jump across the chart. sin/cos make the two notations equivalent."""
    v = np.sort(np.mod(values[np.isfinite(values)], period))
    if len(v) == 0:
        return None
    gaps = np.append(np.diff(v), v[0] + period - v[-1])
    widest = int(np.argmax(gaps))
    if gaps[widest] <= period / 12:
        return np.linspace(0.0, period, PDP_GRID_RESOLUTION)  # data goes all the way round
    start = v[(widest + 1) % len(v)]  # first value after the empty stretch
    unwrapped = np.mod(v - start, period)
    lo, hi = np.percentile(unwrapped, [5, 95])
    if hi <= lo:
        return np.array([start])
    grid = start + np.linspace(lo, hi, PDP_GRID_RESOLUTION)
    if grid[-1] > period:
        grid = grid - period
    return grid


def _partial_dependence(
    model: HistGradientBoostingRegressor,
    design: _Design,
    feature: str,
    rng: np.random.Generator,
) -> list[dict[str, float]]:
    x = design.x
    if len(x) > PDP_MAX_ROWS:
        x = x[rng.choice(len(x), PDP_MAX_ROWS, replace=False)]
    cols = design.source_cols[feature]
    period = design.circular.get(feature)

    if period:
        grid = _circular_grid(design.raw_circular[feature], period)
        if grid is None:
            return []
    else:
        values = x[:, cols[0]]
        values = values[np.isfinite(values)]
        if len(values) == 0:
            return []
        unique = np.unique(values)
        if len(unique) <= PDP_GRID_RESOLUTION:
            grid = unique
        else:
            lo, hi = np.percentile(values, [5, 95])
            grid = np.linspace(lo, hi, PDP_GRID_RESOLUTION) if hi > lo else unique[:1]

    curve = []
    for g in grid:
        xg = x.copy()
        if period:
            angle = 2.0 * np.pi * g / period
            xg[:, cols[0]] = np.sin(angle)
            xg[:, cols[1]] = np.cos(angle)
        else:
            xg[:, cols[0]] = g
        curve.append({"x": float(g), "y": float(np.mean(model.predict(xg)))})
    return curve


def _runs(mask: np.ndarray) -> list[tuple[int, int]]:
    """Inclusive (start, end) index pairs of the True stretches of `mask`."""
    if not mask.any():
        return []
    padded = np.concatenate([[False], mask, [False]]).astype(np.int8)
    edges = np.flatnonzero(np.diff(padded))
    return [(int(a), int(b) - 1) for a, b in zip(edges[::2], edges[1::2])]


def _ewma(x: np.ndarray, span: int) -> np.ndarray:
    alpha = 2.0 / (span + 1.0)
    b, a = [alpha], [1.0, alpha - 1.0]
    out, _ = lfilter(b, a, x, zi=lfilter_zi(b, a) * x[0])
    return out


def _prune(d: np.ndarray, runs: list[tuple[int, int]], eps: float) -> list[tuple[int, int]]:
    """Telemanom pruning. Sort sequence maxima (plus the largest value below
    epsilon) in descending order. A trailing chain of steps that each drop by
    less than EVENT_PRUNE_P marks sequences that barely stand above the rest,
    and those are removed."""
    if not runs:
        return runs
    maxes = np.array([d[a:b + 1].max() for a, b in runs])
    normal = d[d < eps]
    order = np.argsort(-maxes)
    chain = list(maxes[order]) + [float(normal.max()) if len(normal) else 0.0]
    remove: list[int] = []
    for i in range(len(chain) - 1):
        drop = (chain[i] - chain[i + 1]) / chain[i] if chain[i] > 0 else 0.0
        if drop < EVENT_PRUNE_P:
            remove.append(i)
        else:
            remove = []
    removed = {int(order[i]) for i in remove if i < len(order)}
    return [r for k, r in enumerate(runs) if k not in removed]


def _detect_unexplained_drops(
    y: np.ndarray,
    expected: np.ndarray,
    group_ids: np.ndarray,
    payload_rows: np.ndarray,
    higher_is_better: bool,
) -> tuple[list[dict[str, object]], int]:
    """Per flight, in row order. Returns the events, with rows as indices into
    the request's arrays, and the number of rows that were scored."""
    shortfall = (expected - y) if higher_is_better else (y - expected)
    events: list[dict[str, object]] = []
    scored = 0
    _, first_seen = np.unique(group_ids, return_index=True)
    for g in group_ids[np.sort(first_seen)]:
        idx = np.flatnonzero((group_ids == g) & np.isfinite(shortfall))
        if len(idx) < MIN_SAMPLES:
            continue
        scored += len(idx)
        raw = shortfall[idx]
        span = int(np.clip(round(len(idx) * 0.01), 3, 30))
        smooth = _ewma(raw, span)
        d = np.maximum(smooth, 0.0)
        mad = float(np.median(np.abs(smooth - np.median(smooth))))
        eps = EVENT_ROBUST_Z * 1.4826 * mad
        if eps <= 0:
            continue
        runs = _prune(d, _runs(d >= eps), eps)
        p5, p95 = np.percentile(y[idx], [5, 95])
        material = EVENT_MIN_RANGE_SHARE * float(p95 - p5)
        runs = [(a, b) for a, b in runs if raw[a:b + 1].max() >= material]
        merged: list[tuple[int, int]] = []
        for a, b in runs:  # join stretches separated by less than one smoothing span
            if merged and a - merged[-1][1] <= span:
                merged[-1] = (merged[-1][0], b)
            else:
                merged.append((a, b))
        for a, b in merged:
            peak = a + int(np.argmax(raw[a:b + 1]))
            events.append({
                "group": str(g),
                "startRow": int(payload_rows[idx[a]]),
                "endRow": int(payload_rows[idx[b]]),
                "peakRow": int(payload_rows[idx[peak]]),
                "rows": int(b - a + 1),
                "expected": float(expected[idx[peak]]),
                "actual": float(y[idx[peak]]),
                "shortfall": float(raw[peak]),
                "meanShortfall": float(raw[a:b + 1].mean()),
            })
    return events, scored


def compute_flight_dynamics_insights(
    features: dict[str, np.ndarray],
    target: np.ndarray,
    groups: np.ndarray | None = None,
    feature_groups: dict[str, list[str]] | None = None,
    circular: dict[str, float] | None = None,
    events: dict[str, object] | None = None,
) -> dict[str, object]:
    if not features:
        raise ValueError("At least one feature column is required.")

    mask = np.isfinite(target)
    n_usable = int(mask.sum())
    empty = {
        "sampleCount": n_usable,
        "rSquared": None,
        "evaluation": None,
        "rSquaredCrossFlight": None,
        "rSquaredCrossFlightFolds": [],
        "rSquaredBlocked": None,
        "foldCount": 0,
        "flightCount": 0,
        "importances": [],
        "groupImportances": [],
        "partialDependence": {},
        "droppedFeatures": [],
    }
    if n_usable < MIN_SAMPLES:
        return empty

    design, dropped = _build_design(features, mask, circular or {})
    empty["droppedFeatures"] = dropped
    if not design.sources:
        return empty

    y = target[mask]
    group_ids = groups[mask] if groups is not None else None
    flight_count = int(len(np.unique(group_ids))) if group_ids is not None else 1
    rng = np.random.default_rng(_SEED)

    groups_by_name = _resolve_groups(design, feature_groups or {})
    group_cols = {
        name: [c for m in members for c in design.source_cols[m]]
        for name, members in groups_by_name.items()
    }
    feature_cols = dict(design.source_cols)
    col_sets = {**{f"g:{k}": v for k, v in group_cols.items()}, **{f"f:{k}": v for k, v in feature_cols.items()}}

    # Out-of-fold expected values for unexplained-drop detection come from
    # whichever evaluation is primary: cross-flight, or blocked for a single
    # flight. Either way every row is predicted by a model that didn't train on it.
    oof = np.full(n_usable, np.nan) if events is not None else None

    # With several flights the blocked score is secondary (R² only, 3 folds);
    # with one flight it is the primary evaluation and also yields importance.
    blocked_scores, blocked_drops = _evaluate(
        design,
        y,
        _blocked_splits(n_usable, MAX_FOLDS if flight_count < 2 else 3),
        col_sets if flight_count < 2 else None,
        rng,
        oof if flight_count < 2 else None,
    )
    if flight_count >= 2:
        evaluation = "crossFlight"
        cross_scores, drops = _evaluate(design, y, _group_splits(group_ids), col_sets, rng, oof)
        fold_count = len(cross_scores)
    else:
        evaluation = "blocked"
        cross_scores, drops = [], blocked_drops
        fold_count = len(blocked_scores)

    r2_blocked = float(np.mean(blocked_scores)) if blocked_scores else None
    r2_cross = float(np.mean(cross_scores)) if cross_scores else None
    r2_primary = r2_cross if evaluation == "crossFlight" else r2_blocked

    group_rows = _summarize({k[2:]: v for k, v in drops.items() if k.startswith("g:")}, list(group_cols))
    feature_rows = _summarize({k[2:]: v for k, v in drops.items() if k.startswith("f:")}, design.sources)
    feature_rank = {name: mean for name, mean, _ in feature_rows}

    # One model on all usable rows, for the partial-dependence curves. For
    # each of the top groups, plot its member with the highest individual
    # importance.
    final_rows = _cap_rows(np.arange(n_usable), FIT_MAX_ROWS, rng)
    final_model = _new_model().fit(design.x[final_rows], y[final_rows])
    pdp: dict[str, list[dict[str, float]]] = {}
    for name, _mean, _std in group_rows[:TOP_N_FEATURES]:
        members = groups_by_name[name]
        lead = max(members, key=lambda m: feature_rank.get(m, 0.0))
        pdp[lead] = _partial_dependence(final_model, design, lead, rng)

    result: dict[str, object] = {
        "sampleCount": n_usable,
        "rSquared": r2_primary,
        "evaluation": evaluation,
        "rSquaredCrossFlight": r2_cross,
        "rSquaredCrossFlightFolds": [float(s) for s in cross_scores],
        "rSquaredBlocked": r2_blocked,
        "foldCount": fold_count,
        "flightCount": flight_count,
        "importances": [
            {"feature": name, "importanceMean": mean, "importanceStd": std}
            for name, mean, std in feature_rows
        ],
        "groupImportances": [
            {
                "group": name,
                "features": groups_by_name[name],
                "importanceMean": mean,
                "importanceStd": std,
            }
            for name, mean, std in group_rows
        ],
        "partialDependence": pdp,
        "droppedFeatures": dropped,
    }
    if events is not None and oof is not None:
        rows_g = group_ids if group_ids is not None else np.zeros(n_usable, dtype=str)
        found, scored = _detect_unexplained_drops(
            y, oof, rows_g, np.flatnonzero(mask), bool(events.get("higherIsBetter", True)),
        )
        result["events"] = found
        result["eventsScoredRows"] = scored
        result["eventMethod"] = "robust-z"
    return result
