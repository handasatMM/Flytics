import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';
import html2canvas from 'html2canvas';
import type { FlightDebriefBundle } from './apiTypes';

/** Images sent to the backend's PDF-report endpoint — keys match what
 * app/lib/pdf_report.py expects. Any entry can be omitted/undefined when
 * there's nothing to show (e.g. no battery data). */
export type ReportImages = Partial<{
  map: string;
  altitude: string;
  speed: string;
  battery: string;
  engineTemp: string;
  fuelConsumption: string;
  comms: string;
}>;

/**
 * Captures a live DOM node (the flight-path map) as a PNG data URL, then
 * converts it to grayscale — the map keeps its real tile imagery/route
 * (per product decision) but the overall report is black-and-white/printable,
 * so every image in it, including this one, reads as monochrome.
 *
 * html2canvas's two render modes each get one part of the Leaflet map wrong:
 * the default renderer paints tile <img>s correctly but silently drops the
 * SVG overlay pane (the flight-path polyline/markers) since it doesn't
 * understand Leaflet's transformed/positioned SVG layer; `foreignObjectRendering`
 * renders the overlay correctly (delegating to the browser's own SVG
 * rendering) but fails to paint the tile images within the serialized SVG,
 * leaving them as the pane's own solid placeholder background instead. So:
 * capture both, mask the foreignObjectRendering pass down to just the vivid
 * route colors and white marker outlines, and composite that onto the
 * tiles-only capture.
 */
export async function captureMapImage(el: HTMLElement): Promise<string | null> {
  try {
    const tilesCanvas = await html2canvas(el, {
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
      foreignObjectRendering: false,
    });
    const overlayCanvas = await html2canvas(el, {
      useCORS: true,
      backgroundColor: '#000000',
      logging: false,
      foreignObjectRendering: true,
    });
    maskToRouteOnly(overlayCanvas);

    const ctx = tilesCanvas.getContext('2d');
    ctx?.drawImage(overlayCanvas, 0, 0);

    return grayscaleDataUrl(tilesCanvas);
  } catch {
    return null;
  }
}

/**
 * Keeps only vivid (saturated) or near-white pixels — the flight-path route
 * and its start/end marker outlines — making everything else transparent, in
 * place. Everything else is the tile-grid placeholder background that
 * foreignObjectRendering fails to fill with real tile imagery; compositing
 * that as-is over the tiles-only capture would paint visible grid-line
 * artifacts on top of the real map.
 */
function maskToRouteOnly(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = imageData.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const isWhiteish = r > 230 && g > 230 && b > 230;
    const isVivid = max - min > 40 && max > 90;
    d[i + 3] = isWhiteish || isVivid ? 255 : 0;
  }
  ctx.putImageData(imageData, 0, 0);
}

function grayscaleDataUrl(canvas: HTMLCanvasElement): string {
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas.toDataURL('image/png');
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = imageData.data;
  for (let i = 0; i < d.length; i += 4) {
    // Standard luminance-weighted grayscale, not a flat average — matches how
    // a B&W print of a color map would actually look.
    const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = d[i + 1] = d[i + 2] = gray;
  }
  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * Renders an ECharts option headlessly (no React, no visible DOM) and returns
 * a PNG data URL — used for every chart embedded in the PDF, since the
 * backend has no browser/chart renderer of its own.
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
    // Two rAFs: one for echarts' own layout pass, one to let it actually paint
    // before we read the canvas back out.
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return chart.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#ffffff' });
  } finally {
    chart.dispose();
    document.body.removeChild(container);
  }
}

const MONO_AXIS = {
  axisLine: { lineStyle: { color: '#000000' } },
  axisLabel: { color: '#000000', fontSize: 11 },
  axisTick: { lineStyle: { color: '#000000' } },
  splitLine: { lineStyle: { color: '#cccccc' } },
};

function monoLineOption(pairs: [number, number][], yName?: string): EChartsOption {
  return {
    grid: { left: 56, right: 24, top: 24, bottom: 40 },
    xAxis: { type: 'time', ...MONO_AXIS },
    yAxis: { type: 'value', name: yName, nameTextStyle: { color: '#000000' }, ...MONO_AXIS },
    series: [
      {
        type: 'line',
        showSymbol: false,
        data: pairs,
        lineStyle: { color: '#000000', width: 2 },
        areaStyle: undefined,
      },
    ],
  };
}

function hasAnyFinite(arr: ArrayLike<number>): boolean {
  for (let i = 0; i < arr.length; i++) if (Number.isFinite(arr[i])) return true;
  return false;
}

function toPairs(timeSec: ArrayLike<number>, values: ArrayLike<number>): [number, number][] {
  const n = Math.min(timeSec.length, values.length);
  const out: [number, number][] = new Array(n);
  for (let i = 0; i < n; i++) out[i] = [timeSec[i] * 1000, values[i]];
  return out;
}

/**
 * Captures every image the PDF report needs: the live map (if a DOM node is
 * given) plus a dedicated monochrome render of each chart, built fresh from
 * the flight's own data (not the colorful on-screen charts, which stay as-is
 * for the app itself). Omits any chart with no real data to show.
 */
export async function captureFlightReportImages(
  flight: FlightDebriefBundle,
  mapEl: HTMLElement | null,
): Promise<ReportImages> {
  const { raw, stats } = flight;
  const images: ReportImages = {};

  if (mapEl) {
    const mapImg = await captureMapImage(mapEl);
    if (mapImg) images.map = mapImg;
  }

  const altitudeSource = raw.altitudeSeries[0]?.values ?? raw.altitude;
  if (hasAnyFinite(altitudeSource)) {
    images.altitude = await captureChartImage(monoLineOption(toPairs(raw.timeSec, altitudeSource), 'ft'));
  }
  if (hasAnyFinite(raw.speedKmh)) {
    images.speed = await captureChartImage(monoLineOption(toPairs(raw.timeSec, raw.speedKmh), 'קמ"ש'));
  }
  if (stats.battery && hasAnyFinite(raw.batteryVoltage)) {
    images.battery = await captureChartImage(monoLineOption(toPairs(raw.timeSec, raw.batteryVoltage), 'V'));
  }
  if (hasAnyFinite(raw.engineTempC)) {
    images.engineTemp = await captureChartImage(monoLineOption(toPairs(raw.timeSec, raw.engineTempC), '°C'));
  }
  if (stats.fuelConsumptionSeries.length > 0) {
    images.fuelConsumption = await captureChartImage(monoLineOption(stats.fuelConsumptionSeries, 'L/hr'));
  }

  const commsSeries: { name: string; pairs: [number, number][]; dash: 'solid' | 'dashed' | 'dotted' }[] = [];
  if (hasAnyFinite(raw.channel1Quality)) commsSeries.push({ name: 'ערוץ 1', pairs: toPairs(raw.timeSec, raw.channel1Quality), dash: 'solid' });
  if (hasAnyFinite(raw.channel2Quality)) commsSeries.push({ name: 'ערוץ 2', pairs: toPairs(raw.timeSec, raw.channel2Quality), dash: 'dashed' });
  if (hasAnyFinite(raw.channel3Quality)) commsSeries.push({ name: 'ערוץ 3', pairs: toPairs(raw.timeSec, raw.channel3Quality), dash: 'dotted' });
  if (commsSeries.length > 0) {
    images.comms = await captureChartImage({
      grid: { left: 56, right: 24, top: 40, bottom: 40 },
      legend: { top: 0, textStyle: { color: '#000000' }, data: commsSeries.map((s) => s.name) },
      xAxis: { type: 'time', ...MONO_AXIS },
      yAxis: { type: 'value', name: '%', nameTextStyle: { color: '#000000' }, ...MONO_AXIS },
      series: commsSeries.map((s) => ({
        type: 'line' as const,
        name: s.name,
        showSymbol: false,
        data: s.pairs,
        lineStyle: { color: '#000000', width: 1.5, type: s.dash },
      })),
    });
  }

  return images;
}
