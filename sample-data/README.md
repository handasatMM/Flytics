# Sample data

Demo CSVs for exercising the satcom and supernova apps end-to-end, since
neither ships sample data of its own (only `backend/flightdebrief` does).
Regenerate anytime with:

```
python sample-data/generate_sample_data.py
```

Deterministic (seeded) — output is identical every run.

## satcom-demo-flight.csv

One 12-minute flight, 720 rows @ 1 Hz. Upload it in the satcom app
(`#satcom` → Upload CSV) — every column auto-maps at 100% confidence, so
just click Import.

- Roll oscillates through several banking turns; UAV Es/No is built mostly
  from `-0.018 * roll²`, so it peaks near roll = 0 and drops off on both
  sides — this is what the "Optimal roll window" rule-based card and the
  model's **What drives UAV Es/No** ranking (Analysis → Overview, runs
  automatically after import) are meant to recover. Antenna RX/TX elevation
  carries a weaker secondary roll-correlated effect, so the ranked feature
  list has more than one real entry to show.
- 5 short signal dropouts (2–6s each) are seeded through the flight — these
  show up as red dots on the map and in the Disconnections tab (default
  rule: UAV Es/No below 5). The model flags all 5 as **unexplained drops**
  (amber rings on the map, a table under Disconnections) and nothing else:
  the deep dips in steep banks are what the model expects from roll, so
  they are not flagged.

## supernova-demo-fleet.csv

Three tails (`4X-101`, `4X-202`, `4X-303`), 144 rows each @ 5s intervals.
Upload it in the supernova app (`#supernova` → Upload CSV) — 18 of 19
columns auto-map at 100% confidence (`Software Version` is intentionally
left as an extra column, since it isn't part of the app's schema).

- Each tail passes through 2 of 3 shared geographic hotspots
  ((32.05, 34.78), (31.90, 34.90), (32.20, 34.65) — the same coordinates
  used in `backend/ml/fixtures/supernova_clusters_fixture.json`), setting
  `Obstructions > 0` and degrading signal quality/latency/throughput while
  passing through. Turn on **Obstruction clusters (beta)** in the top strip
  to see all three recovered as map hotspots, each built from samples across
  multiple tails — the point of the feature (recurring problem zones, not
  just per-flight dots). One isolated noise blip per tail is scattered well
  away from every hotspot and should *not* join a cluster.
- The model's ranking (Analysis → Overview) shows on this file what
  "no signal" looks like. Altitude, speed, course and GNSS quality don't
  predict signal quality across tails here (cross-tail R² ≈ −0.3), so the
  panel says so and greys the bars out instead of naming a top driver. The
  hotspot passes are then left unexplained, and the model flags 6 of them as
  **unexplained drops** (amber rings on the map). Time of day is
  deliberately not a model input: all three tails fly the same 12 minutes,
  so it would stand in for location and absorb those drops. Tick **Include
  obstructions** and obstructions dominate (R² ≈ 0.8) and explain the drops,
  so none remain. They are a symptom of the same link, which is why that
  box is unticked by default.

## Realistic test data (`generate_realistic_data.py`)

The two files above are small, hand-shaped demos. For testing against
something closer to real logs, generate the realistic set (needs numpy;
deterministic, about 15 s, about 13 MB, git-ignored):

```
python sample-data/generate_realistic_data.py     # writes sample-data/realistic/
```

The files come from a physical simulation rather than formulas tied to the
target, and every planted anomaly is listed with its time span in a
ground-truth file, so detection can be scored:

| File | What it is |
|---|---|
| `satcom-uav-{a,b,c}.csv` | Three UAV sorties on 24 Nov 2026, 1 Hz, 4.5-6 h each: taxi, takeoff, racetracks, orbits, a low-level survey, approach, landing |
| `satcom-ground-truth.csv` | Hub outage (all three at once), modem reset, rain fade, RF interference in a fixed area, rain at the hub (return link only), a terminal running 1.8 dB low all flight, airframe blockage in turns (negative control), TX start-up, and logging artefacts |
| `supernova-fleet.csv` | Four business jets, two days of regional legs from TLV, gate to gate, one row per 5 s |
| `supernova-ground-truth.csv` | No-service area, firmware regression on one tail, an in-flight reboot, rain at TLV, GNSS jamming and one spoofing episode, gate and turn obstructions (negative controls) |

The `expected` column says what a good detector should do with each row:
`flag`, `explained` (flight dynamics accounts for it), `whole-flight`
(a per-flight offset rather than a drop) or `data-quality`.

Things in these files that real logs do too, and that the demos don't have:

- GEO geometry at 0 deg E (the app's default slot), rotated into the
  airframe with standard aerospace angles. The antenna columns are an az-el
  antenna tracking that direction, so they carry the blockage geometry.
- Orbit bank angles swing with the wind (about 7-22 deg) as ground speed
  changes around the circle.
- Uplink power control holds GDT Es/No near 9.5 dB until it runs out of
  headroom, and the inbound rate follows ACM on DVB-S2 thresholds.
- TX is inhibited on the ground, so **GDT Es/No and GDT RSSI are blank for
  the first ~12 minutes**. The importer only samples the first 500 rows, so
  it types these columns as text and doesn't map them: map them by hand in
  the import dialog, or the GDT signals have no data.
- Baro and GPS altitude differ through QNH and temperature, and QNH falls
  through the day. Logs have gaps, duplicate rows, GPS glitches and blank
  fields. Under GNSS jamming the Supernova position freezes, and while
  spoofed it reports a false fixed location with GPS ready.
- Supernova RTT grows with distance to the nearest (assumed) ground station
  and steps at Starlink's 15 s reconfiguration boundaries. Uplink capacity is
  higher above 17,000 ft.

Places such as the base, the op areas, the ground stations and the
no-service area are synthetic.
