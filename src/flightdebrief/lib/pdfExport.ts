import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';
import html2canvas from 'html2canvas';
import { LatLngBounds, TileLayer } from 'leaflet';
import type { Map as LeafletMap } from 'leaflet';
import type { FlightDebriefBundle, FlightDebriefColumnEntry } from './apiTypes';
import type { CommsSubTab } from '../components/debrief/CommsTab';
import { buildCommsBlankSet, buildCommsDotColors, buildRouteSegments } from '../components/map/StaticMapCanvas';
import type { DashboardCard, KpiCardConfig } from '../components/debrief/personalDashboard/dashboardTypes';
import { loadStorage } from '../components/debrief/personalDashboard/dashboardPresetsStorage';
import {
  average, countMatching, firstDefined, lastDefined, maxValue, minValue, sumNumeric,
} from '../components/debrief/personalDashboard/dashboardAggregations';
import { downsamplePairs } from '../../components/charts/base';
import { seriesColor } from './chartTheme';
import type { MapLayerHandle } from '../../lib/mapWmsLayer';
import { displayName, fetchColumnDisplayNames, type ColumnDisplayNames } from './columnDisplayNames';

/** Values sent to the backend's PDF endpoint. Any entry may be absent. */
export type ReportImages = Partial<{
  map: string;
  altitude: string;
  speed: string;
  fuelLevel: string;
  fuelRate: string;
  battery: string;
  comms: string;
  commsMapMain: string;
  commsMapSecondary: string;
  commsMapSat: string;
}>;

/** A rebuilt dashboard card, ready for the report. KPIs and tables travel as
 * text so they print crisply and stay selectable; only graphs become images. */
export type ReportDashboardCard =
  | { kind: 'kpi'; title: string; value: string; subLabel: string }
  | { kind: 'table'; title: string; columns: string[]; rows: string[][]; totalRows: number }
  | { kind: 'graph'; title: string; image: string }
  | { kind: 'missing'; title: string; note: string };

/** The PDF's 4 sections, matched 1:1 to pdf_report.py's build_report_pdf —
 * exactly the subset of app tabs the report ever includes (navigation and
 * מטע"דים carry no report section of their own). */
export type ReportChapter = 'overview' | 'eventlog' | 'comms' | 'personaldashboard';

export const REPORT_CHAPTERS: { id: ReportChapter; label: string }[] = [
  { id: 'overview', label: 'נתוני גיחה' },
  { id: 'eventlog', label: 'לוג אירועים' },
  { id: 'comms', label: 'תקשורת' },
  { id: 'personaldashboard', label: 'דאשבורד אישי' },
];

/** Base titles for the 3 fixed charts whose source column can be resolved
 * unambiguously (altitude/speed/battery) — a translated column name when the
 * admin set one, the fixed Hebrew name otherwise. pdf_report.py appends
 * "לאורך זמן" itself. Fuel level/rate aren't included (see their callers'
 * comments) and keep pdf_report.py's own fixed captions. */
export type ReportChartTitles = { altitude: string; speed: string; battery: string };

export type ReportPayload = {
  images: ReportImages;
  dashboard: ReportDashboardCard[];
  chapters: ReportChapter[];
  chartTitles: ReportChartTitles;
};

// ---------------------------------------------------------------------------
// Output budget.
//
// A 900px-wide chart cannot resolve more than about 1800 points, so plotting a
// 60,000-row flight in full was ~97% invisible work — it was the main reason a
// long flight took minutes and could exhaust the tab. Rendering resolution is
// likewise capped: past these sizes the PDF gains nothing and the base64
// payload grows faster than the image improves.
// ---------------------------------------------------------------------------
const CHART_POINTS = 2000;
const CHART_PIXEL_RATIO = 1.5;
const MAP_MAX_WIDTH = 1400;
/** Tiles are photographic, so JPEG is far smaller than PNG at the same
 * apparent quality. Charts stay PNG — line art bands badly under JPEG. */
const MAP_MIME = 'image/jpeg';
const MAP_QUALITY = 0.82;
const TABLE_ROWS = 12;

/** Lightest the basemap is allowed to get dark, on a 0-255 scale. */
const MAP_PRINT_FLOOR = 165;

/** The connecting thread on a comms map, where the dots carry the colour.
 * Dark enough to read against a basemap that never goes below MAP_PRINT_FLOOR. */
const MAP_TRAIL_GRAY = '#5a6572';

/** Dots drawn across a whole printed route. Past this they overlap into a
 * solid band, so more of them only cost time and PDF weight. */
const MAX_PRINT_DOTS = 4000;

/** Contrast a route colour must reach against white before it is drawn. */
const MIN_PRINT_CONTRAST = 3;

const printColorCache = new Map<string, string>();

/**
 * Darkens a colour just enough to read on paper, keeping its hue.
 *
 * The app's route and signal colours are chosen for a dark map, where light
 * greens and yellows show up well. The printed basemap is the opposite — pale
 * grey up to white — and measured against white, `#2ecc71` lands at 2.1:1 and
 * `#eab308` at 1.9:1, i.e. barely visible in exactly the places the tiles are
 * lightest.
 *
 * Scaling the channels down preserves the hue, so green still reads as green
 * and amber as amber — the meaning the colour carries is what matters, and it
 * survives. Colours that already pass (red, the muted blue-grey) come back
 * untouched, so this only acts where it is needed rather than dulling
 * everything uniformly. Deriving it also means the app's palette can change
 * without a second hard-coded print palette silently going stale.
 */
function toPrintColor(hex: string): string {
  const cached = printColorCache.get(hex);
  if (cached) return cached;
  const parsed = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!parsed) return hex;

  const n = parseInt(parsed[1], 16);
  let [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const ratio = () => 1.05 / (0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) + 0.05);
  for (let i = 0; i < 40 && ratio() < MIN_PRINT_CONTRAST; i++) { r *= 0.94; g *= 0.94; b *= 0.94; }

  const h = (v: number) => Math.round(v).toString(16).padStart(2, '0');
  const out = `#${h(r)}${h(g)}${h(b)}`;
  printColorCache.set(hex, out);
  return out;
}

/** One comms method: its map key and the label used in the report. */
export const COMMS_METHODS: { mode: CommsSubTab; imageKey: keyof ReportImages; label: string }[] = [
  { mode: 'main', imageKey: 'commsMapMain', label: 'ראשי' },
  { mode: 'secondary', imageKey: 'commsMapSecondary', label: 'משני' },
  { mode: 'sat', imageKey: 'commsMapSat', label: 'לוויני' },
];

// ---------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------

/** Same padding StaticMapCanvas itself uses when it first fits a selected
 * flight's route, so the report map frames the trail the same way the
 * on-screen map does right after picking a flight. */
const MAP_FIT_PADDING: [number, number] = [48, 48];

/** How long to wait for a freshly-fitted view's tiles to finish loading
 * before capturing. Bounded rather than open-ended: a slow or unreachable
 * WMS server must not be able to hang report generation, it should just
 * capture whatever loaded in time (same fail-soft spirit as captureBaseMap's
 * own catch below). */
const TILE_LOAD_TIMEOUT_MS = 5000;

/** The route's bounds across every valid fix, or null if the flight has none.
 * Same valid-point filter used everywhere else this file/StaticMapCanvas
 * project lat/lon: finite, and not the (0,0) null-island sentinel that shows
 * up in real exports. */
function routeBounds(flight: FlightDebriefBundle): LatLngBounds | null {
  const { lat, lon } = flight.raw;
  const pts: [number, number][] = [];
  for (let i = 0; i < lat.length; i++) {
    const la = lat[i];
    const lo = lon[i];
    if (Number.isFinite(la) && Number.isFinite(lo) && !(la === 0 && lo === 0)) pts.push([la, lo]);
  }
  if (pts.length === 0) return null;
  const bounds = new LatLngBounds(pts);
  return bounds.isValid() ? bounds : null;
}

/**
 * Waits for every currently-active tile layer to report nothing pending, or
 * `timeoutMs`, whichever comes first.
 *
 * Polls Leaflet's internal `_loading` flag every frame rather than listening
 * once for GridLayer's public 'load' event — a single `.once('load', ...)`
 * assumes there's exactly one loading wave to wait for, but a fitBounds that
 * crosses a zoom level can queue tiles in more than one pass (old zoom's
 * fallback tiles settling, then the target zoom's real tiles), and the first
 * 'load' firing early was resolving this before the second wave had even
 * started — capturing a still-mostly-blank basemap that then finished
 * loading a moment later on its own, which is why the on-screen map "came
 * back to normal" right after a report that shipped with no basemap.
 * Polling the actual current state sidesteps that ordering assumption
 * entirely. `_loading` has no public equivalent; defensive fallback below
 * (missing flag = keep waiting) errs toward the timeout rather than a false
 * "done".
 */
/**
 * Hands control back to the browser for one frame.
 *
 * `html2canvas`, `getImageData`/`putImageData`, and `canvas.toDataURL` are
 * all synchronous — nothing awaits inside them, so once one starts the
 * event loop cannot paint a frame or handle a click/scroll until it returns.
 * Chained back-to-back with no gap (as the four map/trail captures used to
 * be) that reads as the whole tab freezing, even though each individual
 * step is a few hundred milliseconds at most. Awaiting this between steps
 * doesn't make any single step faster, but it lets the browser paint the
 * progress bar and stay responsive in the gaps — a few short stalls instead
 * of one long one.
 */
function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function waitForTilesToLoad(map: LeafletMap, timeoutMs: number): Promise<void> {
  const layers: TileLayer[] = [];
  map.eachLayer((l) => { if (l instanceof TileLayer) layers.push(l); });
  if (layers.length === 0) return Promise.resolve();

  const stillLoading = () => layers.some((l) => (l as unknown as { _loading?: boolean })._loading ?? true);

  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const check = () => {
      if (!stillLoading() || Date.now() >= deadline) { resolve(); return; }
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
}

/**
 * Rasterises the map ONCE and returns a reusable printable basemap.
 *
 * The tiles are identical for every trail we draw — only the line changes — so
 * running html2canvas per comms method meant four full-viewport rasterisations
 * and four `getImageData` passes for pixels that were the same every time.
 * Capturing once and drawing each trail onto a copy removes three quarters of
 * the most expensive step, and with it the need to drive the live UI through
 * each comms tab (no flicker, no waiting for repaints).
 */
async function captureBaseMap(el: HTMLElement): Promise<HTMLCanvasElement | null> {
  try {
    // Downscaled at capture time rather than after: html2canvas never
    // allocates the oversized canvas in the first place.
    const scale = el.clientWidth > MAP_MAX_WIDTH ? MAP_MAX_WIDTH / el.clientWidth : 1;
    const canvas = await html2canvas(el, {
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
      foreignObjectRendering: false,
      scale,
    });
    toPrintableGrayscale(canvas);
    return canvas;
  } catch (err) {
    // Most likely cause: the active base layer is a cross-origin WMS tile
    // server that isn't sending Access-Control-Allow-Origin, which taints
    // the canvas for the getImageData/toDataURL calls above (a MapProxy/
    // server-side config gap, not something this app can work around).
    // Logged rather than swallowed so that gap is visible in the console
    // instead of just quietly producing a report with no map.
    console.warn('[report] map capture failed - report will ship without a map image', err);
    return null;
  }
}

/** A copy of the basemap with one trail drawn on it.
 *
 * `commsMode` selects how the trail is coloured: null draws the flight's own
 * phase/mode segments, a sub-tab draws that channel's per-sample signal
 * colours. Either way the basemap underneath stays grey — only the overlay
 * carries colour, so the tiles never compete with the data drawn on them. */
function mapWithRoute(
  base: HTMLCanvasElement,
  el: HTMLElement,
  map: LeafletMap | null,
  flight: FlightDebriefBundle,
  downIdx: Set<number> | null,
  commsMode: CommsSubTab | null,
): string {
  const canvas = document.createElement('canvas');
  canvas.width = base.width;
  canvas.height = base.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return base.toDataURL(MAP_MIME, MAP_QUALITY);
  ctx.drawImage(base, 0, 0);
  if (map) drawRoute(canvas, el, map, flight, downIdx, commsMode);
  return canvas.toDataURL(MAP_MIME, MAP_QUALITY);
}

/** Draws the flight path onto a captured canvas, in canvas pixels. */
function drawRoute(
  canvas: HTMLCanvasElement,
  el: HTMLElement,
  map: LeafletMap,
  flight: FlightDebriefBundle,
  downIdx: Set<number> | null,
  commsMode: CommsSubTab | null,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { lat, lon } = flight.raw;
  const scale = el.clientWidth > 0 ? canvas.width / el.clientWidth : 1;

  // Projected once and reused for every trail — previously this ran per map,
  // which on a long flight meant hundreds of thousands of Leaflet transforms.
  const points = projectRoute(map, lat, lon, scale);

  const stroke = (width: number, color: string, keep: (a: number, b: number) => boolean) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width * scale;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    let penDown = false;
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1];
      const b = points[k];
      // A missing fix breaks the line rather than bridging across the gap.
      if (!a || !b || !keep(a.i, b.i)) { penDown = false; continue; }
      if (!penDown) { ctx.moveTo(a.x, a.y); penDown = true; }
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
    ctx.restore();
  };

  if (commsMode) {
    // Comms maps: the colour lives in the per-sample dots, exactly as on
    // screen. The connecting line stays a neutral thread so it reads as the
    // path taken rather than as data of its own — and so a run of muted dots
    // is not visually joined into something that looks like signal.
    stroke(1.5, MAP_TRAIL_GRAY, (a, b) => !downIdx || (!downIdx.has(a) && !downIdx.has(b)));
    const validIdx: number[] = [];
    for (let i = 0; i < lat.length; i++) {
      if (Number.isFinite(lat[i]) && Number.isFinite(lon[i])) validIdx.push(i);
    }
    const colors = buildCommsDotColors(commsMode, validIdx, flight);
    drawDots(ctx, points, scale, (i) => {
      if (downIdx?.has(i)) return null;
      const style = colors.get(i);
      return style ? { color: toPrintColor(style.color), muted: style.muted } : null;
    });
    return;
  }

  // Route map: one stroke per flight-mode/phase segment, in that segment's own
  // colour — the same segmentation the on-screen map draws.
  const segments = buildRouteSegments(flight);
  if (segments.length === 0) {
    stroke(2.5, '#000000', () => true);
    return;
  }
  for (const seg of segments) {
    stroke(2.5, toPrintColor(seg.color), (a, b) => a >= seg.startIdx && b <= seg.endIdx);
  }
}

/**
 * One filled dot per sample, thinned to `MAX_PRINT_DOTS` across the whole
 * route. `colorFor` returning null drops that sample entirely.
 *
 * Thinned for the same reason the on-screen map thins its markers: at full
 * density the dots overlap into a solid band, so the extra ones cost drawing
 * time and PDF weight while changing nothing that can be seen. Any sample
 * whose colour differs from the previous one is kept regardless of the
 * stride, so a brief signal drop is never thinned out of existence.
 */
function drawDots(
  ctx: CanvasRenderingContext2D,
  points: RoutePoint[],
  scale: number,
  colorFor: (i: number) => { color: string; muted: boolean } | null,
): void {
  const drawable: { p: NonNullable<RoutePoint>; style: { color: string; muted: boolean } }[] = [];
  for (const p of points) {
    if (!p) continue;
    const style = colorFor(p.i);
    if (style) drawable.push({ p, style });
  }
  const stride = Math.max(1, Math.ceil(drawable.length / MAX_PRINT_DOTS));

  ctx.save();
  for (let k = 0; k < drawable.length; k++) {
    if (stride > 1) {
      const changed = k > 0 && drawable[k - 1].style.color !== drawable[k].style.color;
      const isEdge = k === 0 || k === drawable.length - 1;
      if (k % stride !== 0 && !changed && !isEdge) continue;
    }
    const { p, style } = drawable[k];
    ctx.beginPath();
    ctx.fillStyle = style.color;
    ctx.globalAlpha = style.muted ? 0.6 : 1;
    ctx.arc(p.x, p.y, (style.muted ? 1.8 : 2.5) * scale, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

type RoutePoint = { x: number; y: number; i: number } | null;
let projectionCache: { map: LeafletMap; scale: number; points: RoutePoint[] } | null = null;

function projectRoute(
  map: LeafletMap, lat: number[], lon: number[], scale: number,
): RoutePoint[] {
  if (projectionCache && projectionCache.map === map && projectionCache.scale === scale) {
    return projectionCache.points;
  }
  const points: RoutePoint[] = [];
  for (let i = 0; i < lat.length; i++) {
    const la = lat[i];
    const lo = lon[i];
    // (0, 0) is a null-island sentinel in real exports, never a real fix.
    if (!Number.isFinite(la) || !Number.isFinite(lo) || (la === 0 && lo === 0)) {
      points.push(null);
      continue;
    }
    const p = map.latLngToContainerPoint([la, lo]);
    points.push({ x: p.x * scale, y: p.y * scale, i });
  }
  projectionCache = { map, scale, points };
  return points;
}

/** Drops the route-projection cache above. It's already reset at the start of
 * every `captureFlightReport` call, but until then it holds one flight's
 * whole projected route (one entry per row) AND a reference to its Leaflet
 * map instance — if the operator exports a PDF once and then just moves on
 * to another flight without exporting again, that reference would otherwise
 * sit in memory for the rest of the session. Called from the "leave this
 * flight" path (FlightDebriefApp's backToSearch) so it never outlives the
 * flight it belongs to. */
export function resetPdfExportCaches(): void {
  projectionCache = null;
}

/**
 * Flattens the captured map to a pale grey basemap for print.
 *
 * The app's map is dark-themed, so a straight grayscale gives a near-black
 * page that buries the black route and floods a printer. Compressing the range
 * into the light end keeps tile detail readable while leaving full black
 * unused by anything but the trail.
 */
function toPrintableGrayscale(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = imageData.data;
  for (let i = 0; i < d.length; i += 4) {
    const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = d[i + 1] = d[i + 2] = MAP_PRINT_FLOOR + gray * (1 - MAP_PRINT_FLOOR / 255);
  }
  ctx.putImageData(imageData, 0, 0);
}

// ---------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------

/**
 * Renders an ECharts option headlessly and returns a PNG data URL — the
 * backend has no chart renderer of its own.
 */
async function captureChartImage(option: EChartsOption, width = 900, height = 320): Promise<string> {
  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-99999px';
  container.style.top = '0';
  container.style.width = `${width}px`;
  container.style.height = `${height}px`;
  document.body.appendChild(container);

  const chart = echarts.init(container, undefined, { renderer: 'canvas', width, height });
  try {
    chart.setOption({ backgroundColor: '#ffffff', animation: false, ...option });
    // Two rAFs: one for echarts' layout pass, one to let it actually paint
    // before the canvas is read back out.
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return chart.getDataURL({ type: 'png', pixelRatio: CHART_PIXEL_RATIO, backgroundColor: '#ffffff' });
  } finally {
    chart.dispose();
    document.body.removeChild(container);
  }
}

/** Axes, ticks and gridlines stay black on white. Only the plotted line takes
 * colour: the chrome is there to be read, not to compete with the data, and
 * black-on-white survives a monochrome printer unchanged. */
const PRINT_AXIS = {
  axisLine: { lineStyle: { color: '#000000' } },
  axisLabel: { color: '#000000', fontSize: 11 },
  axisTick: { lineStyle: { color: '#000000' } },
  splitLine: { lineStyle: { color: '#cccccc' } },
};

/** One colour per metric, so a chart is identifiable at a glance and matches
 * the same series on screen. Chosen dark enough to stay legible on white —
 * the on-screen palette is tuned for a dark background, where lighter values
 * read well and on paper wash out. */
export const PRINT_SERIES_COLORS = {
  altitude: '#1d4ed8',
  speed: '#b45309',
  fuelLevel: '#047857',
  fuelRate: '#9333ea',
  battery: '#be123c',
} as const;

function lineOption(pairs: [number, number][], color: string, yName?: string): EChartsOption {
  return {
    grid: { left: 56, right: 24, top: 24, bottom: 40 },
    xAxis: { type: 'time', ...PRINT_AXIS },
    yAxis: { type: 'value', name: yName, nameTextStyle: { color: '#000000' }, ...PRINT_AXIS },
    series: [{
      type: 'line', showSymbol: false, data: pairs,
      lineStyle: { color, width: 2 },
    }],
  };
}

function hasAnyFinite(arr: ArrayLike<number>): boolean {
  for (let i = 0; i < arr.length; i++) if (Number.isFinite(arr[i])) return true;
  return false;
}

/** Time/value pairs, thinned to what the chart can actually resolve. */
function toPairs(timeSec: ArrayLike<number>, values: ArrayLike<number>): [number, number][] {
  const times = Float64Array.from({ length: timeSec.length }, (_, i) => timeSec[i] * 1000);
  return downsamplePairs(times, values as number[], CHART_POINTS);
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

const AGGREGATION_LABELS: Record<KpiCardConfig['aggregation'], string> = {
  average: 'ממוצע', min: 'מינימום', max: 'מקסימום',
  last: 'ערך אחרון', first: 'ערך ראשון', sum: 'סכום', count: 'ספירת',
};

function kpiResult(config: KpiCardConfig, col: FlightDebriefColumnEntry): number | string | null {
  switch (config.aggregation) {
    case 'average': return average(col);
    case 'min': return minValue(col);
    case 'max': return maxValue(col);
    case 'last': return lastDefined(col);
    case 'first': return firstDefined(col);
    case 'sum': return sumNumeric(col);
    case 'count': return countMatching(col, config.matchValue);
  }
}

/**
 * Rebuilds the dashboard cards for the report from their saved configuration.
 *
 * Rebuilt rather than screenshotted: the tab is a scrollable grid, so a DOM
 * capture would clip whatever is below the fold and rasterise text that prints
 * far better as text. KPIs and tables therefore travel as values, and only
 * graphs become images — using the same aggregation helpers the on-screen
 * cards use, so the report cannot disagree with the tab.
 *
 * KPI/table cards are resolved synchronously, right here. Graph cards are
 * NOT captured here — that would mean one more sequential `await` per graph
 * card on top of the ~6 fixed charts already in the report. Instead a
 * placeholder is pushed into `cards` (fixing its position in the output) and
 * the actual capture is returned as a task for the caller to run alongside
 * every other chart capture — see the `graphTasks` batch in
 * captureFlightReport. Mutating `placeholder.image` once that task resolves
 * is what fills it in; the object identity is what makes that safe.
 */
function buildDashboardTasks(flight: FlightDebriefBundle, displayNames: ColumnDisplayNames): {
  cards: ReportDashboardCard[];
  graphTasks: (() => Promise<void>)[];
} {
  let dashCards: DashboardCard[] = [];
  try {
    const storage = loadStorage();
    const active = storage.presets.find((p) => p.id === storage.lastActivePresetId) ?? null;
    dashCards = storage.draft?.cards ?? active?.cards ?? [];
  } catch {
    return { cards: [], graphTasks: [] };
  }

  const { columnsByName, timeSec } = flight.raw;
  const cards: ReportDashboardCard[] = [];
  const graphTasks: (() => Promise<void>)[] = [];

  for (const card of dashCards) {
    if (card.type === 'kpi') {
      const col = card.column ? columnsByName[card.column] : undefined;
      if (!col) {
        cards.push({ kind: 'missing', title: card.title, note: displayName(displayNames, card.column) || '—' });
        continue;
      }
      const result = kpiResult(card, col);
      const colLabel = displayName(displayNames, card.column);
      cards.push({
        kind: 'kpi',
        title: card.title,
        value: result === null ? '—' : typeof result === 'number' ? result.toFixed(2) : String(result),
        subLabel: card.aggregation === 'count'
          ? `${AGGREGATION_LABELS.count} "${card.matchValue}" · ${colLabel}`
          : `${AGGREGATION_LABELS[card.aggregation]} · ${colLabel}`,
      });
      continue;
    }

    const present = card.columns.filter((c) => columnsByName[c]);
    if (present.length === 0) {
      cards.push({
        kind: 'missing', title: card.title,
        note: card.columns.map((c) => displayName(displayNames, c)).join(', ') || '—',
      });
      continue;
    }

    if (card.type === 'table') {
      // A sample, not the whole flight — a table card in a printed report is
      // for showing shape, and thousands of rows would bury the document.
      const total = Math.max(...present.map((c) => columnsByName[c].values.length));
      const step = Math.max(1, Math.floor(total / TABLE_ROWS));
      const rows: string[][] = [];
      for (let i = 0; i < total && rows.length < TABLE_ROWS; i += step) {
        rows.push(present.map((c) => {
          const v = (columnsByName[c].values as (number | string | null)[])[i];
          return v === null || v === undefined ? '' : typeof v === 'number' ? v.toFixed(2) : String(v);
        }));
      }
      cards.push({
        kind: 'table', title: card.title,
        columns: present.map((c) => displayName(displayNames, c)),
        rows, totalRows: total,
      });
      continue;
    }

    const series = present
      .filter((c) => columnsByName[c].kind === 'numeric')
      .map((c) => ({ name: displayName(displayNames, c), pairs: toPairs(timeSec, columnsByName[c].values as number[]) }));
    if (series.length === 0) {
      cards.push({ kind: 'missing', title: card.title, note: present.map((c) => displayName(displayNames, c)).join(', ') });
      continue;
    }
    const dashes = ['solid', 'dashed', 'dotted'] as const;
    const placeholder: { kind: 'graph'; title: string; image: string } = { kind: 'graph', title: card.title, image: '' };
    cards.push(placeholder);
    graphTasks.push(async () => {
      placeholder.image = await captureChartImage({
        grid: { left: 56, right: 24, top: series.length > 1 ? 40 : 24, bottom: 40 },
        ...(series.length > 1
          ? { legend: { top: 0, textStyle: { color: '#000000' }, data: series.map((s) => s.name) } }
          : {}),
        xAxis: { type: 'time', ...PRINT_AXIS },
        yAxis: { type: 'value', ...PRINT_AXIS },
        // Colour AND dash together: the dash keeps the series apart if the
        // report is printed on a monochrome printer, where the colour is gone.
        series: series.map((s, i) => ({
          type: 'line' as const, name: s.name, showSymbol: false, data: s.pairs,
          lineStyle: { color: seriesColor(i), width: 1.5, type: dashes[i % dashes.length] },
        })),
      });
    });
  }

  return { cards, graphTasks };
}

// ---------------------------------------------------------------------------

/**
 * Captures everything the report needs: the flight-info, event-log and
 * communications tabs, plus the personal dashboard's own cards.
 *
 * Charts are re-rendered from the flight's data rather than screenshotted, so
 * the report gets clean line art on white instead of a dark-themed screenshot:
 * black axes, one coloured line per metric.
 */
export async function captureFlightReport(
  flight: FlightDebriefBundle,
  mapEl: HTMLElement | null,
  map: LeafletMap | null = null,
  // Called after each independent capture finishes — `done` counts up to
  // `total`, in no particular order (see below). Optional: nothing here
  // depends on it being wired up.
  onProgress?: (done: number, total: number) => void,
  // `forceBaseName` is the admin-configured report basemap (see
  // ReportMapSourceCard.tsx / pdf_map_source_store.py) — null/omitted means
  // "use whatever's active on screen", same as before this existed.
  // `layers` is required to act on it; either side missing just skips the
  // force-switch and captures the current basemap, same fail-soft handling
  // as everywhere else in this file.
  mapOptions?: { layers: MapLayerHandle | null; forceBaseName: string | null },
  // Which report sections the operator checked in the chapters dropdown.
  // Defaults to all 4 so every other caller (there is only the one today)
  // keeps generating a full report without having to pass this explicitly.
  chapters: Set<ReportChapter> = new Set(REPORT_CHAPTERS.map((c) => c.id)),
): Promise<ReportPayload> {
  const { raw, stats } = flight;
  const images: ReportImages = {};
  projectionCache = null;
  // Cached module-wide (see columnDisplayNames.ts) - cheap to fetch again
  // here even if another component on screen already triggered it.
  const displayNames = await fetchColumnDisplayNames(flight.meta.platformType ?? 'rotary');

  // Every chart, fixed or from the dashboard, is built as an independent
  // task FIRST and run together via Promise.all further down, instead of one
  // `await` after another. Each task creates its own detached DOM node and
  // ECharts instance, so nothing is shared between them to race on — the
  // only reason they used to run sequentially was that nobody had asked them
  // not to. Sequentially, a long flight's ~6 fixed charts plus however many
  // dashboard graph cards each paid their own ~2-animation-frame wait in
  // turn (see captureChartImage); together, that wait effectively happens
  // once for the whole batch instead of once per chart, and it's the single
  // biggest lever available on the client side — the actual PDF assembly on
  // the server is comparatively cheap (see pdf_report.py).
  const chartTasks: (() => Promise<void>)[] = [];

  const wantsOverview = chapters.has('overview');
  const wantsComms = chapters.has('comms');

  // A translated column name (see "תרגום שמות עמודות") replaces a fixed
  // chart's generic caption wherever the admin bothered to set one — same
  // treatment, same 3-metric scope (fuel level can come from either of two
  // roles, fuel rate isn't a column at all), as the on-screen pop-out panel
  // (ProfileChartPanel.tsx). Resolved via THIS flight's own mapping (not
  // whatever the platform's mapping happens to be right now) so the report
  // never disagrees with the file it was actually built from. The backend
  // has no raw column data of its own (see forReport's trimmed payload in
  // api.ts) — only base titles cross the wire; pdf_report.py appends "לאורך
  // זמן" itself so both the fixed and translated captions share one format.
  const roleByColumn = flight.meta.mapping?.roleByColumn ?? {};
  const columnByRole: Record<string, string> = {};
  for (const [column, roleId] of Object.entries(roleByColumn)) columnByRole[roleId] = column;
  const titleFor = (roleId: string, fixedName: string): string => {
    const column = columnByRole[roleId];
    return column && displayNames[column] ? displayNames[column] : fixedName;
  };
  const chartTitles = {
    altitude: titleFor(raw.altitudeSeries[0]?.id === 'gps' ? 'altitudeGps' : 'altitude', 'גובה'),
    speed: titleFor('speedKmh', 'מהירות'),
    battery: titleFor('batteryVoltage', 'מתח'),
  };

  const altitudeSource = raw.altitudeSeries[0]?.values ?? raw.altitude;
  if (wantsOverview && hasAnyFinite(altitudeSource)) {
    chartTasks.push(async () => {
      images.altitude = await captureChartImage(lineOption(toPairs(raw.timeSec, altitudeSource), PRINT_SERIES_COLORS.altitude, 'ft'));
    });
  }
  if (wantsOverview && hasAnyFinite(raw.speedKmh)) {
    chartTasks.push(async () => {
      images.speed = await captureChartImage(lineOption(toPairs(raw.timeSec, raw.speedKmh), PRINT_SERIES_COLORS.speed, 'קשר'));
    });
  }
  if (wantsOverview && hasAnyFinite(raw.fuelLiters)) {
    chartTasks.push(async () => {
      images.fuelLevel = await captureChartImage(lineOption(toPairs(raw.timeSec, raw.fuelLiters), PRINT_SERIES_COLORS.fuelLevel, 'L'));
    });
  }
  if (wantsOverview && stats.fuelConsumptionSeries.length > 0) {
    chartTasks.push(async () => {
      images.fuelRate = await captureChartImage(lineOption(
        downsamplePairs(
          Float64Array.from(stats.fuelConsumptionSeries, (p) => p[0]),
          Float64Array.from(stats.fuelConsumptionSeries, (p) => p[1]),
          CHART_POINTS,
        ), PRINT_SERIES_COLORS.fuelRate, 'L/h'));
    });
  }
  if (wantsOverview && stats.battery && hasAnyFinite(raw.batteryVoltage)) {
    chartTasks.push(async () => {
      images.battery = await captureChartImage(lineOption(toPairs(raw.timeSec, raw.batteryVoltage), PRINT_SERIES_COLORS.battery, 'V'));
    });
  }

  const commsSeries: { name: string; pairs: [number, number][]; dash: 'solid' | 'dashed' | 'dotted' }[] = [];
  if (wantsComms && hasAnyFinite(raw.channel1Quality)) commsSeries.push({ name: 'ערוץ 1', pairs: toPairs(raw.timeSec, raw.channel1Quality), dash: 'solid' });
  if (wantsComms && hasAnyFinite(raw.channel2Quality)) commsSeries.push({ name: 'ערוץ 2', pairs: toPairs(raw.timeSec, raw.channel2Quality), dash: 'dashed' });
  if (wantsComms && hasAnyFinite(raw.channel3Quality)) commsSeries.push({ name: 'ערוץ 3', pairs: toPairs(raw.timeSec, raw.channel3Quality), dash: 'dotted' });
  if (commsSeries.length > 0) {
    chartTasks.push(async () => {
      images.comms = await captureChartImage({
        grid: { left: 56, right: 24, top: 40, bottom: 40 },
        legend: { top: 0, textStyle: { color: '#000000' }, data: commsSeries.map((s) => s.name) },
        xAxis: { type: 'time', ...PRINT_AXIS },
        yAxis: { type: 'value', name: '%', nameTextStyle: { color: '#000000' }, ...PRINT_AXIS },
        series: commsSeries.map((s, i) => ({
          type: 'line' as const, name: s.name, showSymbol: false, data: s.pairs,
          lineStyle: { color: seriesColor(i), width: 1.5, type: s.dash },
        })),
      });
    });
  }

  const { cards: dashboard, graphTasks } = chapters.has('personaldashboard')
    ? buildDashboardTasks(flight, displayNames)
    : { cards: [] as ReportDashboardCard[], graphTasks: [] as (() => Promise<void>)[] };

  // The map capture is up to 5 heavy synchronous steps in a row (base-map
  // rasterisation, then a route projection + JPEG encode per map variant —
  // main route plus 3 comms trails), each of which can run long enough on a
  // large flight to visibly stall the tab. Counted as up to 5 progress units,
  // not 1, and interleaved with `yieldToBrowser` below (see there for why) so
  // the page actually gets to paint the growing percentage and stay
  // responsive to input between each step instead of locking up for the whole
  // phase. Only the sub-steps whose chapter is actually wanted run at all —
  // the main route belongs to "overview", the 3 comms trails to "comms", and
  // the shared base-map rasterisation only happens when at least one of them
  // is wanted.
  const mapSubUnits = (wantsOverview ? 1 : 0) + (wantsComms ? COMMS_METHODS.length : 0);
  const wantsMap = mapEl && mapSubUnits > 0;
  const total = (wantsMap ? 1 + mapSubUnits : 0) + chartTasks.length + graphTasks.length;
  let done = 0;
  const tick = () => onProgress?.(++done, Math.max(total, 1));

  if (wantsMap) {
    // Puts the WHOLE route in view before capturing (a long flight's on-screen
    // pan/zoom at the moment "download PDF" was clicked otherwise clips the
    // trail at the image edges — the capture is just a screenshot of whatever
    // viewport happens to be showing), optionally forces the admin-configured
    // report basemap, and restores both afterward so the operator's own view
    // is untouched once the download finishes.
    let restore: (() => void) | null = null;
    if (map) {
      const originalCenter = map.getCenter();
      const originalZoom = map.getZoom();
      const originalBaseName = mapOptions?.layers?.getActiveBaseName() ?? null;
      // "offline" is the admin setting/API's abstract sentinel (see
      // pdf_map_source_store.py's DEFAULT_SOURCE) - not itself a Leaflet
      // layer name, which is whatever Hebrew label the caller happened to
      // pass attachConfiguredMapLayers. Resolved through the handle rather
      // than assumed, so forcing "offline" actually finds the real layer
      // instead of silently failing to match anything.
      const resolvedForceBaseName = mapOptions?.forceBaseName === 'offline'
        ? mapOptions.layers?.offlineName ?? null
        : mapOptions?.forceBaseName ?? null;
      if (resolvedForceBaseName) mapOptions?.layers?.setActiveBase(resolvedForceBaseName);

      const bounds = routeBounds(flight);
      if (bounds) map.fitBounds(bounds, { padding: MAP_FIT_PADDING, animate: false });
      await waitForTilesToLoad(map, TILE_LOAD_TIMEOUT_MS);

      // Hides the layer switcher / zoom control for the capture only — this
      // is a printed report, not a screenshot of the app's UI. See the
      // matching .pdf-capturing rule in index.css.
      mapEl.classList.add('pdf-capturing');
      restore = () => {
        mapEl.classList.remove('pdf-capturing');
        map.setView(originalCenter, originalZoom, { animate: false });
        if (resolvedForceBaseName && originalBaseName) mapOptions?.layers?.setActiveBase(originalBaseName);
      };
    }

    try {
      const base = await captureBaseMap(mapEl);
      tick();
      if (base) {
        if (wantsOverview) {
          await yieldToBrowser();
          images.map = mapWithRoute(base, mapEl, map, flight, null, null);
          tick();
        }

        if (wantsComms) {
          // One trail per communication method, from the SAME rasterised basemap.
          const validIdx: number[] = [];
          for (let i = 0; i < raw.lat.length; i++) {
            if (Number.isFinite(raw.lat[i]) && Number.isFinite(raw.lon[i])) validIdx.push(i);
          }
          for (const { mode, imageKey } of COMMS_METHODS) {
            await yieldToBrowser();
            const down = buildCommsBlankSet(mode, validIdx, flight);
            images[imageKey] = mapWithRoute(base, mapEl, map, flight, down, mode);
            tick();
          }
        }
      } else {
        // No base to draw trails onto — the wanted map sub-units still count
        // toward `total`, so mark them all done rather than leaving the
        // progress bar stuck short of 100%.
        for (let i = 0; i < mapSubUnits; i++) tick();
      }
    } finally {
      restore?.();
    }
  }

  await Promise.all([...chartTasks, ...graphTasks].map((task) => task().then(tick)));

  projectionCache = null;
  return { images, dashboard, chapters: [...chapters], chartTitles };
}
