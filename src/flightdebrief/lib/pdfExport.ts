import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';
import html2canvas from 'html2canvas';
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

export type ReportPayload = { images: ReportImages; dashboard: ReportDashboardCard[] };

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
  } catch {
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
 */
async function captureDashboard(flight: FlightDebriefBundle): Promise<ReportDashboardCard[]> {
  let cards: DashboardCard[] = [];
  try {
    const storage = loadStorage();
    const active = storage.presets.find((p) => p.id === storage.lastActivePresetId) ?? null;
    cards = storage.draft?.cards ?? active?.cards ?? [];
  } catch {
    return [];
  }

  const { columnsByName, timeSec } = flight.raw;
  const out: ReportDashboardCard[] = [];

  for (const card of cards) {
    if (card.type === 'kpi') {
      const col = card.column ? columnsByName[card.column] : undefined;
      if (!col) {
        out.push({ kind: 'missing', title: card.title, note: card.column || '—' });
        continue;
      }
      const result = kpiResult(card, col);
      out.push({
        kind: 'kpi',
        title: card.title,
        value: result === null ? '—' : typeof result === 'number' ? result.toFixed(2) : String(result),
        subLabel: card.aggregation === 'count'
          ? `${AGGREGATION_LABELS.count} "${card.matchValue}" · ${card.column}`
          : `${AGGREGATION_LABELS[card.aggregation]} · ${card.column}`,
      });
      continue;
    }

    const present = card.columns.filter((c) => columnsByName[c]);
    if (present.length === 0) {
      out.push({ kind: 'missing', title: card.title, note: card.columns.join(', ') || '—' });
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
      out.push({ kind: 'table', title: card.title, columns: present, rows, totalRows: total });
      continue;
    }

    const series = present
      .filter((c) => columnsByName[c].kind === 'numeric')
      .map((c) => ({ name: c, pairs: toPairs(timeSec, columnsByName[c].values as number[]) }));
    if (series.length === 0) {
      out.push({ kind: 'missing', title: card.title, note: present.join(', ') });
      continue;
    }
    const dashes = ['solid', 'dashed', 'dotted'] as const;
    out.push({
      kind: 'graph',
      title: card.title,
      image: await captureChartImage({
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
      }),
    });
  }

  return out;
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
): Promise<ReportPayload> {
  const { raw, stats } = flight;
  const images: ReportImages = {};
  projectionCache = null;

  if (mapEl) {
    const base = await captureBaseMap(mapEl);
    if (base) {
      images.map = mapWithRoute(base, mapEl, map, flight, null, null);

      // One trail per communication method, from the SAME rasterised basemap.
      const validIdx: number[] = [];
      for (let i = 0; i < raw.lat.length; i++) {
        if (Number.isFinite(raw.lat[i]) && Number.isFinite(raw.lon[i])) validIdx.push(i);
      }
      for (const { mode, imageKey } of COMMS_METHODS) {
        const down = buildCommsBlankSet(mode, validIdx, flight);
        images[imageKey] = mapWithRoute(base, mapEl, map, flight, down, mode);
      }
    }
  }

  const altitudeSource = raw.altitudeSeries[0]?.values ?? raw.altitude;
  if (hasAnyFinite(altitudeSource)) images.altitude = await captureChartImage(lineOption(toPairs(raw.timeSec, altitudeSource), PRINT_SERIES_COLORS.altitude, 'ft'));
  if (hasAnyFinite(raw.speedKmh)) images.speed = await captureChartImage(lineOption(toPairs(raw.timeSec, raw.speedKmh), PRINT_SERIES_COLORS.speed, 'קמ"ש'));
  if (hasAnyFinite(raw.fuelLiters)) images.fuelLevel = await captureChartImage(lineOption(toPairs(raw.timeSec, raw.fuelLiters), PRINT_SERIES_COLORS.fuelLevel, 'L'));
  if (stats.fuelConsumptionSeries.length > 0) {
    images.fuelRate = await captureChartImage(lineOption(
      downsamplePairs(
        Float64Array.from(stats.fuelConsumptionSeries, (p) => p[0]),
        Float64Array.from(stats.fuelConsumptionSeries, (p) => p[1]),
        CHART_POINTS,
      ), PRINT_SERIES_COLORS.fuelRate, 'L/h'));
  }
  if (stats.battery && hasAnyFinite(raw.batteryVoltage)) images.battery = await captureChartImage(lineOption(toPairs(raw.timeSec, raw.batteryVoltage), PRINT_SERIES_COLORS.battery, 'V'));

  const commsSeries: { name: string; pairs: [number, number][]; dash: 'solid' | 'dashed' | 'dotted' }[] = [];
  if (hasAnyFinite(raw.channel1Quality)) commsSeries.push({ name: 'ערוץ 1', pairs: toPairs(raw.timeSec, raw.channel1Quality), dash: 'solid' });
  if (hasAnyFinite(raw.channel2Quality)) commsSeries.push({ name: 'ערוץ 2', pairs: toPairs(raw.timeSec, raw.channel2Quality), dash: 'dashed' });
  if (hasAnyFinite(raw.channel3Quality)) commsSeries.push({ name: 'ערוץ 3', pairs: toPairs(raw.timeSec, raw.channel3Quality), dash: 'dotted' });
  if (commsSeries.length > 0) {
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
  }

  const dashboard = await captureDashboard(flight);
  projectionCache = null;
  return { images, dashboard };
}
