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

`POST /mlapi/satcom/insights` — body:
```json
{ "features": { "roll": [1.2, null, ...], "pitch": [...] }, "target": [...] }
```
Trains a `HistGradientBoostingRegressor` per request, ranks the given feature
columns by permutation importance against the target signal, and returns
partial-dependence curves for the top 4. `null` entries are treated as
missing (rows with any missing value are dropped before fitting). Returns
`404`-free — an all-`null`/too-small dataset comes back with
`sampleCount < 30` and empty `importances`/`partialDependence` rather than an
error, so the frontend can render an "not enough data" state instead of a
failure state.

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

`GET /health` — `{ "ok": true }`.
