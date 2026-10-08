/**
 * Builds the report's basemap off-screen, from tiles, without touching the map
 * the operator is looking at.
 *
 * The previous approach screenshotted the live Leaflet map with html2canvas,
 * and all three of the complaints about PDF export came from that one choice:
 *
 *   it froze the tab   html2canvas rasterises the whole DOM subtree
 *                      synchronously. Measured at 1,891 ms in a single
 *                      unbroken task on a small flight - nothing can paint,
 *                      scroll or respond for that entire time.
 *
 *   the map glitched   capturing needed the LIVE map to be the right map at
 *                      the right view, so the export switched its base layer,
 *                      fitted it to the route, captured, then put both back.
 *                      Four visible jumps on a map the operator was using.
 *
 *   it was slow        after all that it still had to wait up to five seconds
 *                      for whatever tiles the new view had just queued.
 *
 * None of that is inherent to drawing a map onto a canvas. A slippy map is
 * just square images on a grid, and the arithmetic that places them is
 * Web Mercator, which is about fifteen lines. So this fetches exactly the
 * tiles the route's bounds need, in parallel, and draws them - no DOM, no
 * rasterisation, and the live map is never read from or written to.
 *
 * Tiles already on screen come from the browser's HTTP cache, so in the normal
 * case most of this is decode-and-draw rather than network.
 *
 * It returns its own projection alongside the canvas. The route has to be
 * drawn in the same frame of reference as the tiles, and borrowing Leaflet's
 * `latLngToContainerPoint` would mean borrowing a live map's current view -
 * the exact coupling this module exists to remove.
 */

const TILE_SIZE = 256;

/** How long a single tile may take before it is skipped. A missing tile leaves
 * a blank square; a hung one would hold the whole report. */
const TILE_TIMEOUT_MS = 4000;

export type Bounds = { north: number; south: number; east: number; west: number };

export type RasterBasemap = {
  canvas: HTMLCanvasElement;
  /** Latitude/longitude to pixel coordinates within `canvas`. */
  project: (lat: number, lon: number) => { x: number; y: number };
};

/** Web Mercator, in world pixels at the given zoom. */
function worldPixel(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const scale = TILE_SIZE * 2 ** zoom;
  const x = ((lon + 180) / 360) * scale;
  // Clamped to the Mercator limit: the projection is undefined at the poles
  // and a flight near one would otherwise produce Infinity and a blank page.
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const sin = Math.sin((clamped * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale;
  return { x, y };
}

/** The highest zoom at which `bounds` still fits inside `width` x `height`.
 *
 * Highest rather than lowest: a report map wants as much tile detail as the
 * page can carry, and stepping down one level at a time is both exact and
 * cheap to reason about. Bounded by `maxNativeZoom` because asking a tile
 * server for a level it does not have returns nothing at all. */
function fitZoom(b: Bounds, width: number, height: number, maxNativeZoom: number, minZoom: number): number {
  for (let z = maxNativeZoom; z > minZoom; z--) {
    const nw = worldPixel(b.north, b.west, z);
    const se = worldPixel(b.south, b.east, z);
    if (Math.abs(se.x - nw.x) <= width && Math.abs(se.y - nw.y) <= height) return z;
  }
  return minZoom;
}

function loadTile(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    // Same-origin in this deployment (/tiles/...), but set explicitly so a
    // tile server behind another host cannot taint the canvas and break
    // toDataURL - which would fail the whole export rather than one square.
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), TILE_TIMEOUT_MS);
    img.onload = () => { window.clearTimeout(timer); resolve(img); };
    img.onerror = () => { window.clearTimeout(timer); resolve(null); };
    img.src = url;
  });
}

/**
 * Renders the basemap covering `bounds` into a `width` x `height` canvas.
 *
 * `padding` keeps the route off the edge of the frame, matching what the
 * on-screen map does with fitBounds.
 */
export async function renderReportBasemap(
  urlTemplate: string,
  bounds: Bounds,
  width: number,
  height: number,
  options: { maxNativeZoom?: number; minZoom?: number; padding?: number } = {},
): Promise<RasterBasemap> {
  const padding = options.padding ?? 32;
  const maxNativeZoom = options.maxNativeZoom ?? 18;
  const minZoom = options.minZoom ?? 0;

  const zoom = fitZoom(bounds, width - padding * 2, height - padding * 2, maxNativeZoom, minZoom);

  const nw = worldPixel(bounds.north, bounds.west, zoom);
  const se = worldPixel(bounds.south, bounds.east, zoom);
  // Centre the route in the frame rather than pinning it to a corner: the
  // bounds almost never have the page's aspect ratio.
  const originX = (nw.x + se.x) / 2 - width / 2;
  const originY = (nw.y + se.y) / 2 - height / 2;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const project = (lat: number, lon: number) => {
    const p = worldPixel(lat, lon, zoom);
    return { x: p.x - originX, y: p.y - originY };
  };
  if (!ctx) return { canvas, project };

  // A neutral ground under any tile that fails, so a gap reads as "no tile"
  // rather than as transparent nothing in the PDF.
  ctx.fillStyle = '#e8eef3';
  ctx.fillRect(0, 0, width, height);

  const maxTile = 2 ** zoom;
  const firstX = Math.floor(originX / TILE_SIZE);
  const lastX = Math.floor((originX + width) / TILE_SIZE);
  const firstY = Math.floor(originY / TILE_SIZE);
  const lastY = Math.floor((originY + height) / TILE_SIZE);

  const jobs: Promise<void>[] = [];
  for (let ty = firstY; ty <= lastY; ty++) {
    // Vertically out of the world: no tile exists, leave the ground showing.
    if (ty < 0 || ty >= maxTile) continue;
    for (let tx = firstX; tx <= lastX; tx++) {
      // Horizontal wrap is real - a route near the antimeridian legitimately
      // needs tiles from the other side of the world.
      const wrappedX = ((tx % maxTile) + maxTile) % maxTile;
      const url = urlTemplate
        .replace('{z}', String(zoom))
        .replace('{x}', String(wrappedX))
        .replace('{y}', String(ty))
        .replace('{s}', 'a');
      const dx = tx * TILE_SIZE - originX;
      const dy = ty * TILE_SIZE - originY;
      // Every tile is requested at once. They are independent, the browser
      // caps its own connection count, and most are already in cache from the
      // map on screen - which is what makes this fast rather than merely
      // non-blocking.
      jobs.push(loadTile(url).then((img) => {
        if (img) ctx.drawImage(img, dx, dy, TILE_SIZE, TILE_SIZE);
      }));
    }
  }
  await Promise.all(jobs);

  return { canvas, project };
}

/** The route's bounds, padded slightly so the trail never touches the frame. */
export function boundsOf(
  lat: Float64Array | Float32Array | number[],
  lon: Float64Array | Float32Array | number[],
): Bounds | null {
  let north = -Infinity; let south = Infinity; let east = -Infinity; let west = Infinity;
  let found = false;
  for (let i = 0; i < lat.length; i++) {
    const la = lat[i];
    const lo = lon[i];
    // (0,0) is the null-island sentinel that shows up in real exports, not a
    // position anyone flew through.
    if (!Number.isFinite(la) || !Number.isFinite(lo) || (la === 0 && lo === 0)) continue;
    found = true;
    if (la > north) north = la;
    if (la < south) south = la;
    if (lo > east) east = lo;
    if (lo < west) west = lo;
  }
  if (!found) return null;
  // A stationary flight has zero extent, which would make the zoom search
  // meaningless - give it a small window so it still renders somewhere.
  if (north - south < 1e-6) { north += 5e-4; south -= 5e-4; }
  if (east - west < 1e-6) { east += 5e-4; west -= 5e-4; }
  return { north, south, east, west };
}

/* ---- WMS: one request for the whole frame -------------------------------
 * A WMS server takes an arbitrary bounding box and an image size, so the
 * report map is a single GetMap rather than a grid — fewer requests than the
 * XYZ path, not more. This exists so a deployment whose report basemap is a
 * WMS layer actually gets that layer. */

const EARTH_RADIUS_M = 6378137;

function toMercator(lat: number, lon: number): { x: number; y: number } {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  return {
    x: (lon * Math.PI / 180) * EARTH_RADIUS_M,
    y: Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI / 180) / 2)) * EARTH_RADIUS_M,
  };
}

/** Grows the shorter side of a bbox so it matches the canvas aspect ratio.
 * Without this the server returns the right area squashed into the wrong
 * shape, and the route drawn on top no longer lines up with it. */
function matchAspect(
  box: { minX: number; minY: number; maxX: number; maxY: number },
  width: number,
  height: number,
) {
  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  let halfW = (box.maxX - box.minX) / 2;
  let halfH = (box.maxY - box.minY) / 2;
  const target = width / height;
  if (halfW / halfH < target) halfW = halfH * target;
  else halfH = halfW / target;
  return { minX: cx - halfW, minY: cy - halfH, maxX: cx + halfW, maxY: cy + halfH };
}

export async function renderWmsBasemap(
  getUrl: (bbox: { minX: number; minY: number; maxX: number; maxY: number }, w: number, h: number) => string,
  bounds: Bounds,
  width: number,
  height: number,
  padFraction = 0.06,
): Promise<RasterBasemap> {
  const sw = toMercator(bounds.south, bounds.west);
  const ne = toMercator(bounds.north, bounds.east);
  const padX = (ne.x - sw.x) * padFraction;
  const padY = (ne.y - sw.y) * padFraction;
  const box = matchAspect(
    { minX: sw.x - padX, minY: sw.y - padY, maxX: ne.x + padX, maxY: ne.y + padY },
    width, height,
  );

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  const project = (lat: number, lon: number) => {
    const m = toMercator(lat, lon);
    return {
      x: ((m.x - box.minX) / (box.maxX - box.minX)) * width,
      // Mercator y grows northward, canvas y grows downward.
      y: ((box.maxY - m.y) / (box.maxY - box.minY)) * height,
    };
  };
  if (!ctx) return { canvas, project };

  ctx.fillStyle = '#e8eef3';
  ctx.fillRect(0, 0, width, height);
  const img = await loadTile(getUrl(box, width, height));
  if (img) ctx.drawImage(img, 0, 0, width, height);
  return { canvas, project };
}
