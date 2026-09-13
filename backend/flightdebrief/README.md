# Flight Debrief backend

Stateless compute service for the Flight Debrief module. Upload a CSV, get back
one JSON response with everything the frontend needs to render every tab for
each flight found in the file — no client-side recalculation. It also serves
the seeded demo flights the search screen shows before any CSV has been
uploaded.

This is a standalone Python/FastAPI service (its own `requirements.txt`), not
part of the Vite frontend build. All CSV parsing, column auto-mapping, and
stats math (comms disconnects, battery drop, flight phases, fuel/engine, event
log, ...) live entirely in `app/lib/` — nothing is shared with or imported
from the TypeScript frontend; both sides simply agree on the same JSON
contract.

## Run

```
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt      # PowerShell
.venv/Scripts/pip install -r requirements.txt      # Git Bash

.venv\Scripts\python -m uvicorn app.server:app --reload --port 8787
```

Listens on `http://localhost:8787` by default (override with `PORT`).

## API

`POST /api/flightdebrief/import` — `multipart/form-data`:
- `file` (required) — the CSV
- `encoding` (optional) — one of `auto` (default) | `utf-8` | `windows-1255` | `windows-1252` | `iso-8859-8`

Column mapping is fully automatic (no interactive confirmation step): required
roles (Date, Time, Latitude, Longitude) must be confidently auto-matched or
the request fails with `400 MISSING_REQUIRED_ROLES`.

`GET /api/flightdebrief/demo` — no params. Returns the 6 deterministically-seeded
demo flights (same shape as `flights` below), computed by `app/lib/demo_flights.py`.

`GET /health` — liveness check.

### Response shape

```jsonc
{
  "fileName": "sample-flight.csv",
  "encodingUsed": "utf-8",
  "flights": [
    {
      "id": "...",
      "label": "sample-flight — 4X-777",
      "meta": { "tailNumber": "4X-777", "sortieId": "S-2001", "platformType": "fixedWing", "date": "2026-07-19", "durationSec": 55, "bbox": { ... }, ... },
      "raw": { "timeSec": [...], "lat": [...], "lon": [...], "altitude": [...], "speedKmh": [...], "batteryVoltage": [...], "engineTempC": [...], "channel1Quality": [...], "channel2Quality": [...], "channel3Quality": [...] },
      "stats": {
        "overview": { "durationSec": 55, "distanceKm": 1.7, "maxAltitudeFt": 1000, "maxSpeedKmh": 200, "fuelAtLandingL": 120, "fuelAtTakeoffL": 160, "disconnectCount": 2 },
        "flightPhases": [ ... ],
        "eventLog": [ ... ],
        "comms": {
          "main": { "sustainedDisconnectCount": 1, "qualityPct": 92.3, "totalDisconnectEvents": 2, "avgStrength": 87.4 },
          "secondary": { "sustainedDisconnectCount": 0, "qualityPct": 99.1, "totalDisconnectEvents": 0, "avgStrength": 94.0 },
          "sat": { "sustainedDisconnectCount": 0, "qualityPct": 97.6, "totalDisconnectEvents": 1, "avgStrength": 90.2, "avgSatellites": 8.6 }
        },
        "components": [ { "label": "רכיב 2", "ok": false }, ... ],
        "battery": { "initialV": 28.0, "finalV": 26.0, "minV": 26.0, "dropV": 2.0, "dropPct": 7.1 },
        "fuelEngine": { "capacityL": 200, "fuelAtTakeoffL": 160, "fuelAtLandingL": 120 },
        "fuelConsumptionSeries": [ [ts_ms, Lhr], ... ]
      }
    }
  ]
}
```

`NaN`/`Infinity` values (e.g. an empty `bbox` when a flight has no valid GPS
fix) serialize as JSON `null`, matching the equivalent JS behavior — this
relies on `orjson` (via FastAPI's `ORJSONResponse`), not the stdlib `json`
module, which would otherwise emit invalid `NaN`/`Infinity` tokens.

One CSV can produce multiple flights — if the `TailNumber` column has more
than one distinct value, the file is split into one flight per tail (see
`app/lib/raw_columns_assembly.py`'s `split_by_tail_number`).

### Errors

`{ "error": { "code": "...", "message": "...", ...extra } }`, with an HTTP
status: `400` (`NO_FILE`, `NO_HEADERS`, `EMPTY_FILE`, `MISSING_REQUIRED_ROLES`,
`INVALID_MAPPING`, `INVALID_TIME`, `INVALID_ENCODING`), `413` (`FILE_TOO_LARGE`),
`500` (`INTERNAL_ERROR`).

## Fixtures

- `fixtures/sample-flight.csv` — hand-written, 12 rows, one tail number. Has a
  15s sustained comms dip (rows 4-6, channel 1 < 40), one isolated 5s dip
  (row 10), and a 10s GPS-blocked window (rows 7-8) — small enough to
  hand-verify exact expected `disconnectCount`/`sustainedDisconnectCount`.
- `fixtures/generate_fixture.py` — `python fixtures/generate_fixture.py` writes
  `fixtures/generated-multi-tail.csv` (gitignored, regenerate on demand): a
  larger synthetic CSV with **two tail numbers**, exercising the
  `split_by_tail_number` path end-to-end.

## Manual test

```
curl.exe -s -X POST http://localhost:8787/api/flightdebrief/import \
  -F "file=@fixtures/sample-flight.csv" | jq .
```

(Git Bash `curl.exe`, not PowerShell's `curl` alias — it doesn't support `-F`.)
