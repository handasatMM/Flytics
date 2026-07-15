# Offline tile server

`public/tiles/{z}/{x}/{y}.png` is a full-world raster pyramid for zoom 0-9 —
about 350,000 individual PNG files. That's a lot of small files to keep in
git, for Vite's dev-server file watcher to track, and for sync clients (e.g.
OneDrive) that watch the whole project folder. This directory packs the same
tiles into one file and serves them from there instead.

## One-time setup

```
npm run tiles:build
```

Reads every file under `public/tiles` and writes `tools/tiles.mbtiles` — a
single SQLite file in the standard [MBTiles](https://github.com/mapbox/mbtiles-spec)
format (openable in QGIS, tileserver-gl, etc., not just this project's own
server). Takes a couple of minutes; only needs to be re-run if `public/tiles`
changes. `tools/tiles.mbtiles` is gitignored — it's a derived build artifact,
not a source file.

## Running

```
npm run tile-server     # serves http://localhost:5500/tiles/{z}/{x}/{y}.png
npm run dev             # in another terminal — proxies /tiles/* to the server above
```

`vite.config.ts` proxies `/tiles/*` to `localhost:5500` in dev, so the app's
default tile URL (`/tiles/{z}/{x}/{y}.png`, unchanged) transparently uses this
server instead of the loose files, as long as `tile-server` is also running.
If you don't run `tile-server`, `npm run dev` still works — Vite just falls
back to serving the static files straight out of `public/tiles`.

For a production deployment, run `tile-server` as its own long-lived process
and point `VITE_TILE_URL` at wherever it's reachable, e.g.
`VITE_TILE_URL=https://tiles.internal.example/tiles/{z}/{x}/{y}.png`.

## Zooming in past what's stored

The real imagery only goes to zoom 9. Rather than downloading (and storing)
an exponentially larger tile set for every zoom level past that, both
`MapCanvas.tsx` files set `maxNativeZoom: 9` with a deeper `maxZoom` (18).
Leaflet stops requesting new tiles past zoom 9 and instead scales the zoom-9
tile up for closer views — so you get deeper zoom for free, at the cost of
the image getting softer the further past zoom 9 you go. Override the native
cutoff with `VITE_TILE_MAX_NATIVE_ZOOM` if you later add real deeper tiles for
a specific region.
