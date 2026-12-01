# ML backend

Stateless ML microservice for the satcom and supernova modules. Same shape as
`backend/flightdebrief`: a standalone Python/FastAPI service with its own
`requirements.txt`, no database, no persisted state — every request carries
the columns it needs and gets back a JSON result, computed fresh.

The frontend already owns CSV parsing and schema-mapping (`src/lib/schema`,
`src/supernova/lib/schema`); this service only ever receives already-resolved
numeric columns, never raw CSVs.

## Run

```
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt      # PowerShell
.venv/Scripts/pip install -r requirements.txt      # Git Bash

.venv\Scripts\python -m uvicorn app.server:app --reload --port 8789
```

Listens on `http://localhost:8789` by default (override with `PORT`).

## API

`POST /mlapi/satcom/insights` and `POST /mlapi/supernova/insights` take the
same body. Both routes share `app/lib/insights_request.py`:
```json
{
  "features": { "roll": [1.2, null, ...], "heading": [...], "baroAlt": [...] },
  "target": [...],
  "groups": [0, 0, 0, 1, 1, ...],
  "featureGroups": { "Altitude": ["baroAlt", "gpsAlt", "altitude"] },
  "circularFeatures": { "heading": 360 }
}
```
Only `features` and `target` are required.

- `groups` is a flight id per row.
- `featureGroups` lists columns that should be scored together.
- `circularFeatures` lists angle-like columns and their period (360 for
  degrees, 24 for hours). They are expanded to sin/cos internally and
  reported as one feature on the original scale.

The route trains a `HistGradientBoostingRegressor` and returns:

- `rSquared`: the primary held-out score. When `groups` has at least two
  flights it is cross-flight (`evaluation: "crossFlight"`, GroupKFold, so a
  flight is never in both train and test, with per-fold scores in
  `rSquaredCrossFlightFolds`). Otherwise it is blocked k-fold
  (`evaluation: "blocked"`, contiguous test blocks with a purge gap).
  `rSquaredBlocked` is always reported as well.
- `groupImportances`: grouped permutation importance on the held-out folds.
  All columns of a group are shuffled with one shared permutation, so
  correlated columns don't split credit. `importances` gives the same scores
  per feature.
- `partialDependence`: curves for the lead feature of each of the top 4
  groups.
- `events` (only when the request has `"events": {"higherIsBetter": true}`;
  use `false` for latency-like signals): unexplained drops. Every row gets an
  out-of-fold expected value, from a model that never saw that row (another
  flight, or another stretch of the recording). A stretch is flagged when the
  EWMA-smoothed shortfall is both unusual and material:
  - unusual: at least 4 robust standard deviations of that flight's residual,
    after Telemanom's pruning;
  - material: a peak at least a quarter of the flight's 5th-95th percentile
    signal range.

  Each event gives `group`, `startRow`, `endRow` and `peakRow` (indices into
  the request arrays), plus `expected`, `actual` and `shortfall` at the peak.
  On the demo flights it finds all 5 injected dropouts on the single flight
  and 10 of 12 across three flights, flags nothing on a clean flight, and
  leaves roll-driven dips alone.
- `droppedFeatures`: columns present in fewer than 5% of rows. Missing
  values are otherwise left to the model, which handles NaN natively. Only
  rows with a missing target are dropped, so one unmapped column no longer
  empties the dataset.

The frontend caps a request at 100k rows, sampled in contiguous blocks, and
each fold trains on at most 40k rows. A full request costs about the same
as the old single-split version: roughly 15-20 s on one CPU at the cap.
Fewer than 30 usable rows returns `sampleCount < 30` and empty results
rather than an error.

`POST /mlapi/supernova/obstruction-clusters` — body:
```json
{ "points": [{ "lat": 32.1, "lon": 34.8, "severity": 0.6 }, ...], "epsMeters": 500, "minSamples": 5 }
```
Runs `DBSCAN` (haversine metric) over the given points and returns cluster
centroids, point counts, radii, and mean severity, plus a `noiseCount` for
points that didn't fall in any cluster. Clusters only reflect whatever points
are sent in this one request — there's no persistence layer, so this is
"recurring across what's currently loaded," not "recurring across the
fleet's full history."

`GET /health` returns `{ "ok": true }`.

## Tests

```
pip install -r requirements-dev.txt
python -m pytest -q
```
