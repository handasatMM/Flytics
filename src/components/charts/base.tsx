import ReactECharts from 'echarts-for-react';
import type { EChartsOption } from 'echarts';
import type { ECharts } from 'echarts/types/dist/echarts';
import { useCallback, useEffect, useMemo, useRef } from 'react';

const ZOOM_IN_FACTOR = 0.6;
const ZOOM_OUT_FACTOR = 1 / 0.6;
const MIN_SPAN_PCT = 2;

function zoomChart(inst: ECharts, factor: number) {
  const dz = (inst.getOption().dataZoom as { start?: number; end?: number }[]) || [];
  if (!dz.length) return;
  const batch = dz.map((d, i) => {
    const start = d.start ?? 0;
    const end = d.end ?? 100;
    const center = (start + end) / 2;
    const half = Math.max(MIN_SPAN_PCT / 2, ((end - start) / 2) * factor);
    let newStart = center - half;
    let newEnd = center + half;
    if (newStart < 0) { newEnd -= newStart; newStart = 0; }
    if (newEnd > 100) { newStart -= newEnd - 100; newEnd = 100; }
    return { dataZoomIndex: i, start: Math.max(0, newStart), end: Math.min(100, newEnd) };
  });
  inst.dispatchAction({ type: 'dataZoom', batch });
}

function resetZoom(inst: ECharts) {
  const dz = (inst.getOption().dataZoom as unknown[]) || [];
  if (!dz.length) return;
  inst.dispatchAction({
    type: 'dataZoom',
    batch: dz.map((_, i) => ({ dataZoomIndex: i, start: 0, end: 100 })),
  });
}

/** Small +/-/reset overlay, wired straight to the chart's dataZoom window. */
function ZoomControls({ chartRef }: { chartRef: React.RefObject<ReactECharts> }) {
  const withInstance = (fn: (inst: ECharts) => void) => () => {
    const inst = chartRef.current?.getEchartsInstance();
    if (inst) fn(inst);
  };
  return (
    <div className="chart-zoom-controls">
      <button type="button" className="chart-zoom-btn" title="Zoom in" onClick={withInstance((i) => zoomChart(i, ZOOM_IN_FACTOR))}>+</button>
      <button type="button" className="chart-zoom-btn" title="Zoom out" onClick={withInstance((i) => zoomChart(i, ZOOM_OUT_FACTOR))}>−</button>
      <button type="button" className="chart-zoom-btn" title="Reset zoom" onClick={withInstance(resetZoom)}>⤢</button>
    </div>
  );
}

type Props = {
  option: EChartsOption;
  height?: number;
  showCursor?: boolean; // draws a moving vertical marker at sim time (for time-series charts)
  // This chart's own absolute start time (aircraft.raw.timeSec[0]). The playback
  // position is elapsed-since-start, not absolute, so it's added to this to land the
  // cursor on this flight's own absolute x-axis. Defaults to 0 for non-time axes.
  timeOrigin?: number;
  // Matches the x-axis's own unit scale: 1000 when the chart uses a 'time' axis
  // (which is in milliseconds) for absolute timestamps, 1 for a plain 'value' axis
  // (elapsed seconds, no calendar date). Defaults to 1.
  timeScale?: number;
  // Cursor tracking + click-to-seek, decoupled from any specific store so this
  // component works for any app's own entity/playback store. When both are provided,
  // the cursor tracks `getPlaybackSec()`'s value every frame, and clicking the chart
  // calls `onSeek(elapsedSec)` — every other loaded entity is untouched, since each
  // chart is wired to just its own entity's callbacks.
  getPlaybackSec?: () => number;
  onSeek?: (elapsedSec: number) => void;
  // Optional horizontal reference line (e.g. the mean of the plotted series). Drawn as
  // a dashed line with a small "avg" label; omitted entirely when not finite.
  avgValue?: number;
  avgLabel?: string;
};

/**
 * Thin wrapper that installs a moving "current time" vertical line without triggering
 * React re-renders. Uses a mutable markLine updated via the instance every animation
 * frame. This keeps cursor movement at 60Hz while chart data stays memoized.
 *
 * Also wires click-to-seek: clicking a point on the chart calls `onSeek` with the
 * clicked instant, without touching any other loaded entity's independent playback.
 */
export function TimeCursorChart({
  option, height = 220, showCursor = true, timeOrigin = 0, timeScale = 1, getPlaybackSec, onSeek, avgValue, avgLabel,
}: Props) {
  const ref = useRef<ReactECharts>(null);
  const rafRef = useRef(0);
  const clickBindingRef = useRef<{ zr: ReturnType<ECharts['getZr']>; handler: (e: { offsetX: number; offsetY: number }) => void } | null>(null);

  useEffect(() => {
    if (!showCursor || !getPlaybackSec) return;
    // Both lines live in the SAME markLine.data array: setOption's merge replaces the
    // whole array wholesale (not element-by-element), so the avg entry has to be
    // rebuilt alongside the cursor every frame or it'd get wiped by the next tick.
    const avgEntry = Number.isFinite(avgValue) ? [{
      yAxis: avgValue,
      lineStyle: { color: '#f1c40f', width: 1, type: 'dashed' as const, opacity: 0.65 },
      label: {
        show: true,
        formatter: `${avgLabel ?? 'avg'} ${avgValue!.toFixed(2)}`,
        color: '#f1c40f',
        fontSize: 9,
        position: 'insideEndTop' as const,
      },
    }] : [];
    const tick = () => {
      const inst = ref.current?.getEchartsInstance();
      if (inst) {
        const elapsed = getPlaybackSec();
        const t = (timeOrigin + elapsed) * timeScale;
        inst.setOption(
          {
            series: [
              {
                markLine: {
                  silent: true,
                  symbol: ['none', 'none'],
                  animation: false,
                  data: [
                    {
                      xAxis: t,
                      lineStyle: { color: '#ffffff', width: 1, type: 'solid', opacity: 0.75 },
                      label: { show: false },
                    },
                    ...avgEntry,
                  ],
                },
              },
            ],
          },
          false,
          true,
        );
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [showCursor, timeOrigin, timeScale, getPlaybackSec, avgValue, avgLabel]);

  // echarts-for-react draws a throwaway instance on first mount purely to
  // measure final size, then disposes it and creates the real one — binding
  // the click listener at mount time (via a ref effect) attaches it to that
  // throwaway instance's zrender canvas, which is gone a tick later. Binding
  // through onChartReady guarantees we always get the instance that's
  // actually on screen, and rebinds if echarts-for-react ever swaps it again.
  const handleChartReady = useCallback((inst: ECharts) => {
    if (clickBindingRef.current) {
      clickBindingRef.current.zr.off('click', clickBindingRef.current.handler);
      clickBindingRef.current = null;
    }
    if (!onSeek) return;
    const zr = inst.getZr();
    // Clicking anywhere on the plot (a data point / "dot", or blank space along the
    // timeline) seeks just this entity to that instant — other loaded entities are
    // untouched, so each can be scrubbed independently via its own chart.
    const handleClick = (e: { offsetX: number; offsetY: number }) => {
      const pixel: [number, number] = [e.offsetX, e.offsetY];
      if (!inst.containPixel({ gridIndex: 0 }, pixel)) return;
      // `{ gridIndex: 0 }` (not `{ xAxisIndex: 0 }`) is what makes convertFromPixel accept
      // a [x, y] pixel pair and return a [x, y] data pair — a single-axis finder expects/
      // returns a bare scalar instead, which silently produced NaN here.
      const dataPoint = inst.convertFromPixel({ gridIndex: 0 }, pixel) as number[] | null;
      if (!dataPoint) return;
      const x = dataPoint[0];
      if (!Number.isFinite(x)) return;
      const elapsedClicked = x / timeScale - timeOrigin;
      onSeek(elapsedClicked);
    };
    zr.on('click', handleClick);
    clickBindingRef.current = { zr, handler: handleClick };
  }, [onSeek, timeOrigin, timeScale]);

  // Keep option stable across cursor updates.
  const opt = useMemo(() => mergeDefaults(option), [option]);

  return (
    <div className="chart-zoomable">
      <ReactECharts
        ref={ref}
        option={opt}
        style={{ height, width: '100%' }}
        notMerge={false}
        lazyUpdate
        opts={{ renderer: 'canvas' }}
        onChartReady={handleChartReady}
      />
      <ZoomControls chartRef={ref} />
    </div>
  );
}

export function StaticChart({
  option, height = 220, notMerge = false, onPointClick,
}: {
  option: EChartsOption;
  height?: number;
  /** Set true when the series count/identity can shrink between updates
   * (e.g. a user removing a series) - echarts' default merge mode only
   * overwrites series it can match against the previous option, so a
   * series dropped from a shorter array would otherwise linger on screen. */
  notMerge?: boolean;
  /** Fires with the x-axis data value under the click (same unit as the
   * series' own x data — milliseconds for a 'time' axis) when the plot area
   * itself is clicked. Used by the personal dashboard's click-to-filter. */
  onPointClick?: (xValue: number) => void;
}) {
  const ref = useRef<ReactECharts>(null);
  const clickBindingRef = useRef<{ zr: ReturnType<ECharts['getZr']>; handler: (e: { offsetX: number; offsetY: number }) => void } | null>(null);
  const opt = useMemo(() => mergeDefaults(option), [option]);

  // Same reasoning as TimeCursorChart above: echarts-for-react's real
  // instance only exists once onChartReady fires (and can in principle fire
  // again), so the click listener is (re)bound there rather than at mount.
  const handleChartReady = useCallback((inst: ECharts) => {
    if (clickBindingRef.current) {
      clickBindingRef.current.zr.off('click', clickBindingRef.current.handler);
      clickBindingRef.current = null;
    }
    if (!onPointClick) return;
    const zr = inst.getZr();
    const handleClick = (e: { offsetX: number; offsetY: number }) => {
      const pixel: [number, number] = [e.offsetX, e.offsetY];
      if (!inst.containPixel({ gridIndex: 0 }, pixel)) return;
      const dataPoint = inst.convertFromPixel({ gridIndex: 0 }, pixel) as number[] | null;
      if (!dataPoint) return;
      const x = dataPoint[0];
      if (Number.isFinite(x)) onPointClick(x);
    };
    zr.on('click', handleClick);
    clickBindingRef.current = { zr, handler: handleClick };
  }, [onPointClick]);

  return (
    <div className="chart-zoomable">
      <ReactECharts
        ref={ref}
        option={opt}
        style={{ height, width: '100%' }}
        notMerge={notMerge}
        lazyUpdate
        opts={{ renderer: 'canvas' }}
        onChartReady={handleChartReady}
      />
      <ZoomControls chartRef={ref} />
    </div>
  );
}

function mergeDefaults(opt: EChartsOption): EChartsOption {
  return {
    backgroundColor: 'transparent',
    textStyle: { color: '#cbd5e1' },
    animation: false,
    grid: { left: 48, right: 16, top: 28, bottom: 32, ...((opt.grid as object) ?? {}) },
    tooltip: { trigger: 'axis', confine: true, ...((opt.tooltip as object) ?? {}) },
    // Scroll/pinch to zoom, drag to pan once zoomed; the +/-/reset buttons drive the
    // same dataZoom windows. "inside" keeps the chart compact (no slider chrome), which
    // matters for the short telemetry strips.
    dataZoom: opt.dataZoom ?? [
      { type: 'inside' as const, xAxisIndex: 0, filterMode: 'none' as const },
      { type: 'inside' as const, yAxisIndex: 0, filterMode: 'none' as const },
    ],
    ...opt,
  };
}

/**
 * Stride-based downsampling for display only. Raw values preserved.
 * Returns pairs [x, y] suitable for ECharts data arrays.
 *
 * Within each stride bucket this takes the first sample that actually HAS a
 * value, rather than whatever sits at the bucket's first index. On a densely
 * populated column those are the same sample and nothing changes. On a sparse
 * one — a column that only reports when its value changes, which is common in
 * these telemetry exports — they are very different: taking the first index
 * blindly means most kept points are gaps, consecutive kept points are almost
 * never both real, and since ECharts only draws a segment between two real
 * points, the series renders as an empty chart despite being full of data.
 *
 * A bucket with no value at all still emits one gap, so a genuine outage
 * breaks the line instead of being bridged by a segment across data that was
 * never recorded.
 */
/**
 * How many times its own average sample spacing a column may skip before the
 * line is cut. Four keeps an isolated dropped sample from shattering a trace,
 * while still cutting anything long enough to be a real stretch of missing
 * data — about a second on a 4 Hz feed.
 */
const GAP_FACTOR = 4;

/**
 * A smooth curve through sparse samples, as points: monotone cubic (PCHIP)
 * interpolation inside each unbroken run (a NaN y breaks the line, as
 * downsamplePairs marks gaps). The curve passes through every sample and
 * never overshoots them — between two readings it stays between their
 * values, and a peak or dip is a real reading, not an artifact.
 * `maxOut` caps the number of points returned.
 */
export function monotoneSmoothPairs(pts: [number, number][], maxOut = 12000): [number, number][] {
  const finite = pts.filter(([, y]) => Number.isFinite(y)).length;
  const sub = Math.min(8, Math.floor(maxOut / Math.max(1, finite)) - 1);
  if (sub < 1) return pts;
  const out: [number, number][] = [];
  let run: [number, number][] = [];
  const flush = () => {
    const n = run.length;
    if (n < 3) { out.push(...run); run = []; return; }
    const h: number[] = [], d: number[] = [];
    for (let k = 0; k < n - 1; k++) {
      h.push(run[k + 1][0] - run[k][0]);
      d.push(h[k] > 0 ? (run[k + 1][1] - run[k][1]) / h[k] : 0);
    }
    const m: number[] = new Array(n);
    m[0] = d[0];
    m[n - 1] = d[n - 2];
    for (let k = 1; k < n - 1; k++) {
      if (d[k - 1] * d[k] <= 0 || h[k - 1] <= 0 || h[k] <= 0) { m[k] = 0; continue; }
      const w1 = 2 * h[k] + h[k - 1], w2 = h[k] + 2 * h[k - 1];
      m[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k]);
    }
    for (let k = 0; k < n - 1; k++) {
      const [x0, y0] = run[k], [, y1] = run[k + 1];
      out.push(run[k]);
      if (!(h[k] > 0)) continue;
      for (let j = 1; j <= sub; j++) {
        const t = j / (sub + 1), t2 = t * t, t3 = t2 * t;
        const y = (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h[k] * m[k]
          + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h[k] * m[k + 1];
        out.push([x0 + t * h[k], y]);
      }
    }
    out.push(run[n - 1]);
    run = [];
  };
  for (const p of pts) {
    if (Number.isFinite(p[0]) && Number.isFinite(p[1])) { run.push(p); continue; }
    flush();
    out.push(p);
  }
  flush();
  return out;
}

export function downsamplePairs(
  x: Float64Array | Float32Array | number[],
  y: Float64Array | Float32Array | number[],
  target = 4000,
  /** Also break the line where consecutive real samples are further apart
   * than this on the x axis (a gap in time). Default: no such break. */
  maxGapX = Infinity,
): [number, number][] {
  const n = Math.min(x.length, y.length);
  if (n <= target && Number.isFinite(maxGapX)) {
    const out: [number, number][] = [];
    let prevX = NaN;
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(x[i]) || !Number.isFinite(y[i])) { out.push([x[i], y[i]]); continue; }
      if (Number.isFinite(prevX) && x[i] - prevX > maxGapX) out.push([(prevX + x[i]) / 2, NaN]);
      out.push([x[i], y[i]]);
      prevX = x[i];
    }
    return out;
  }
  if (n <= target) {
    const out: [number, number][] = new Array(n);
    for (let i = 0; i < n; i++) out[i] = [x[i], y[i]];
    return out;
  }
  // The stride counts REAL samples, not rows. Striding by row index assumes
  // the column is populated on every row; when it is not, a column with fewer
  // real samples than the target still has most of them thrown away, and what
  // survives renders as a dashed line that reads as data loss rather than as
  // the sparse-but-complete series it is.
  let finite = 0;
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(x[i]) && Number.isFinite(y[i])) finite++;
  }
  if (finite === 0) return [];

  const stride = Math.max(1, Math.ceil(finite / target));

  // A hole is judged against the column's OWN average spacing between real
  // samples, never against the display stride. Measuring it against the stride
  // made the threshold depend on how many points the chart happened to be
  // drawing: on a densely populated 700k-row column the stride is ~175 rows,
  // so any outage shorter than ~700 rows counted as "normal spacing" and the
  // line was drawn straight across it. On a 0/1 state column that produced a
  // diagonal sweep between 0 and 1 over a stretch where nothing was recorded
  // at all — the chart's most confident-looking line being its least real one.
  const sampleSpacing = n / finite;
  const gapThreshold = Math.max(2, sampleSpacing * GAP_FACTOR);

  const out: [number, number][] = [];
  let sinceKept = 0;
  let prevFiniteIdx = -1;
  let pendingGapIdx = -1;
  let pendingGapX = NaN;
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(x[i]) || !Number.isFinite(y[i])) continue;
    if (prevFiniteIdx >= 0 && x[i] - x[prevFiniteIdx] > maxGapX) pendingGapX = (x[prevFiniteIdx] + x[i]) / 2;
    // Detected across consecutive RAW samples, so a hole is still found when
    // the points on either side of it are the ones thinning drops.
    if (prevFiniteIdx >= 0 && i - prevFiniteIdx > gapThreshold) {
      // The middle of the hole, so the break is drawn across the span that is
      // actually missing rather than at its edge.
      pendingGapIdx = (prevFiniteIdx + i) >> 1;
    }
    prevFiniteIdx = i;

    if (sinceKept > 0 && sinceKept < stride) { sinceKept++; continue; }
    sinceKept = 1;
    if (pendingGapIdx >= 0 && out.length > 0) out.push([x[pendingGapIdx], NaN]);
    else if (Number.isFinite(pendingGapX) && out.length > 0) out.push([pendingGapX, NaN]);
    pendingGapIdx = -1;
    pendingGapX = NaN;
    out.push([x[i], y[i]]);
  }
  return out;
}
