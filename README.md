# Flight Replay — Reconstructed Source

This project was reconstructed from the Docker image `flight-replay:latest`
(exported as `flight-replay-docker-image.tar`). The image is a multi-stage
build: the final stage is nginx serving a Vite production build, but that
build shipped with **full source maps**, which embed the original,
un-minified `sourcesContent` for every application file. All `.ts`/`.tsx`
files under `src/` here are extracted directly from those source maps —
this is the real original source, not a decompilation guess.

## What's reconstructed

- **`src/`** — 47 files, ~6,450 lines, pulled from
  `assets/index-*.js.map` and `assets/csvParser.worker-*.js.map`.
  Third-party/`node_modules` code embedded in the maps (three.js internals,
  gl-matrix, etc.) was excluded — only your own app code was extracted.
- **`index.html`**, **`vite.config.ts`**, **`tsconfig.json`** — rebuilt to
  match the original build output (module entry, worker format `es`, etc.).
- **`package.json`** — dependency list inferred from the actual `import`
  statements found in the source (`react`, `react-dom`, `zustand`,
  `leaflet`, `three` + `three/examples/jsm/...`, `echarts` +
  `echarts-for-react`, `gl-matrix`). Version numbers are my best-guess
  pins based on typical compatible ranges — **you should double check
  these against what you actually used**, since exact versions aren't
  recoverable from the image.
- **`public/`** — logos/icons extracted from the served static files.

## What's NOT fully original

- **`src/index.css`** — there was no CSS source map, only the final minified
  CSS bundle (which also has Leaflet's own stylesheet merged into it by
  Vite). I ran it through a CSS beautifier for readability, but this is
  reconstructed formatting, not your original authored CSS/SCSS. If you
  had separate stylesheet files or a preprocessor, that structure is lost.
- The `tiles/` and `offline-map/` folders (~101MB of offline map tile
  images) were present in the image but are data assets, not code — I
  left them out of this package. Let me know if you want those pulled out
  too.
- No `.env`, CI config, or Dockerfile was part of the image itself, so
  those aren't included.

## Getting it running

```bash
npm install
npm run dev
```

If a version pin in `package.json` doesn't resolve or behaves differently
than you remember, loosen/adjust it — the app logic in `src/` is exact,
but the dependency manifest is inferred.
