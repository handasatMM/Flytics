#!/usr/bin/env node
// Packs the on-disk public/tiles/{z}/{x}/{y}.png pyramid into a single MBTiles
// (SQLite) file. Run this once (or whenever public/tiles changes):
//
//   node tools/build-mbtiles.mjs
//
// Why: public/tiles currently holds ~350k individual PNG files. That many
// small files is heavy for git, for Vite's file watcher, and for OneDrive/
// Dropbox-style sync clients that watch the project folder — all of which
// this project has hit in practice. A single .mbtiles file has the exact
// same pixels, in one file, and can be served by tools/tile-server.mjs (or
// any other MBTiles-aware tool) without any of that overhead.
//
// Uses Node's built-in `node:sqlite` (stable enough for this use case as of
// Node 22.5+) so there is no native dependency to install/compile.

import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, statSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC_DIR = join(ROOT, 'public', 'tiles');
const OUT_FILE = join(ROOT, 'tools', 'tiles.mbtiles');

function* walkTiles(dir) {
  for (const zEntry of readdirSync(dir, { withFileTypes: true })) {
    if (!zEntry.isDirectory()) continue;
    const z = Number(zEntry.name);
    if (!Number.isInteger(z)) continue;
    const zDir = join(dir, zEntry.name);
    for (const xEntry of readdirSync(zDir, { withFileTypes: true })) {
      if (!xEntry.isDirectory()) continue;
      const x = Number(xEntry.name);
      if (!Number.isInteger(x)) continue;
      const xDir = join(zDir, xEntry.name);
      for (const yEntry of readdirSync(xDir, { withFileTypes: true })) {
        if (!yEntry.isFile() || !yEntry.name.endsWith('.png')) continue;
        const y = Number(yEntry.name.slice(0, -4));
        if (!Number.isInteger(y)) continue;
        yield { z, x, y, path: join(xDir, yEntry.name) };
      }
    }
  }
}

function main() {
  if (!existsSync(SRC_DIR)) {
    console.error(`No source tiles found at ${SRC_DIR}`);
    process.exit(1);
  }
  if (existsSync(OUT_FILE)) unlinkSync(OUT_FILE); // rebuild clean each time

  const db = new DatabaseSync(OUT_FILE);
  db.exec(`
    CREATE TABLE metadata (name TEXT, value TEXT);
    CREATE TABLE tiles (
      zoom_level  INTEGER,
      tile_column INTEGER,
      tile_row    INTEGER,
      tile_data   BLOB
    );
    CREATE UNIQUE INDEX tile_index ON tiles (zoom_level, tile_column, tile_row);
  `);

  const insertTile = db.prepare(
    'INSERT INTO tiles (zoom_level, tile_column, tile_row, tile_data) VALUES (?, ?, ?, ?)',
  );

  let count = 0;
  let minZoom = Infinity, maxZoom = -Infinity;
  const start = Date.now();

  db.exec('BEGIN');
  for (const tile of walkTiles(SRC_DIR)) {
    const data = readFileSync(tile.path);
    // MBTiles stores rows top-to-bottom flipped (TMS), while our source
    // directory tree is the standard XYZ (slippy-map) scheme.
    const tmsRow = (2 ** tile.z - 1) - tile.y;
    insertTile.run(tile.z, tile.x, tmsRow, data);
    if (tile.z < minZoom) minZoom = tile.z;
    if (tile.z > maxZoom) maxZoom = tile.z;
    count++;
    if (count % 20000 === 0) {
      db.exec('COMMIT'); db.exec('BEGIN'); // keep the transaction from growing unbounded
      console.log(`  ${count.toLocaleString()} tiles packed (${((Date.now() - start) / 1000).toFixed(0)}s)...`);
    }
  }
  db.exec('COMMIT');

  const insertMeta = db.prepare('INSERT INTO metadata (name, value) VALUES (?, ?)');
  insertMeta.run('name', 'flytics-basemap');
  insertMeta.run('format', 'png');
  insertMeta.run('type', 'baselayer');
  insertMeta.run('version', '1');
  insertMeta.run('bounds', '-180,-85.0511,180,85.0511');
  insertMeta.run('minzoom', String(minZoom));
  insertMeta.run('maxzoom', String(maxZoom));

  db.close();

  const sizeMb = (statSync(OUT_FILE).size / 1e6).toFixed(1);
  console.log(`\nDone: ${count.toLocaleString()} tiles -> ${OUT_FILE} (${sizeMb} MB), zoom ${minZoom}-${maxZoom}, ${((Date.now() - start) / 1000).toFixed(0)}s total.`);
}

main();
