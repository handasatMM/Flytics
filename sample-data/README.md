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
  sides — this is what the "Optimal roll window" heuristic card and the new
  **ML insights (beta)** panel (Analysis → Overview) are meant to recover.
  Antenna RX/TX elevation carries a weaker secondary roll-correlated effect,
  so the ranked feature list has more than one real entry to show.
- 5 short signal dropouts (2–6s each) are seeded through the flight — these
  show up as red dots on the map and in the Disconnections tab (default
  rule: UAV Es/No below 5).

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
- **ML insights (beta)** (Analysis → Overview) shows on this file why the
  ranking is *predictive, not causal*. All three tails fly the same 12
  minutes (00:00–00:12) over the same hotspots. So without obstructions,
  **Time of day** ranks first (cross-tail R² ≈ 0.6): in this file it is a
  stand-in for location, not a cause. The same confound can appear in real
  data whenever tails share a mission timeline. Tick **Include
  obstructions** and obstructions dominate (R² ≈ 0.8). They are a symptom of
  the same link, which is why that toggle is off by default.
