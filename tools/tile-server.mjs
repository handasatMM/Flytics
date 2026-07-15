#!/usr/bin/env node
// Minimal offline tile server: reads tiles.mbtiles (built by build-mbtiles.mjs)
// and serves them over HTTP as GET /tiles/{z}/{x}/{y}.png — the same URL shape
// MapCanvas.tsx already expects. No framework, no native dependency: just
// Node's built-in http and node:sqlite.
//
//   node tools/tile-server.mjs [port]     (default port 5500)
//
// Deeper zoom than what's stored is handled on the CLIENT side by Leaflet's
// `maxNativeZoom` option (see MapCanvas.tsx) — Leaflet simply stops asking
// this server for tiles past the native max and stretches the deepest tile it
// has instead, so this server only ever needs to answer for zoom levels that
// actually exist in the .mbtiles file.

import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DB_FILE = join(ROOT, 'tools', 'tiles.mbtiles');
const PORT = Number(process.argv[2]) || 5500;

if (!existsSync(DB_FILE)) {
  console.error(`${DB_FILE} not found — run "node tools/build-mbtiles.mjs" first.`);
  process.exit(1);
}

// Read-only: safe for multiple readers, and avoids ever writing to the file.
const db = new DatabaseSync(DB_FILE, { readOnly: true });
const getTile = db.prepare(
  'SELECT tile_data FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ?',
);

const TILE_RE = /^\/tiles\/(\d+)\/(\d+)\/(\d+)\.png$/;
const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

const server = createServer((req, res) => {
  const m = req.url ? TILE_RE.exec(req.url) : null;
  if (!m) {
    res.writeHead(404).end('not found');
    return;
  }
  const z = Number(m[1]), x = Number(m[2]), y = Number(m[3]);
  const tmsRow = (2 ** z - 1) - y; // MBTiles stores TMS row order, requests come in as XYZ
  const row = getTile.get(z, x, tmsRow);

  res.writeHead(200, {
    'Content-Type': 'image/png',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(row ? row.tile_data : BLANK_PNG);
});

server.listen(PORT, () => {
  console.log(`Offline tile server on http://localhost:${PORT}/tiles/{z}/{x}/{y}.png`);
  console.log(`Serving from ${DB_FILE}`);
});

process.on('SIGINT', () => { db.close(); process.exit(0); });
