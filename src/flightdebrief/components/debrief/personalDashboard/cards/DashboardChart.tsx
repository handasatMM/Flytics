import ReactECharts from 'echarts-for-react';
import type { EChartsOption } from 'echarts';
import type { ECharts } from 'echarts/types/dist/echarts';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The personal dashboard's chart. Unlike the app-wide StaticChart, whose
 * built-in zoom lets every chart wander off on its own time window, here:
 *
 *  - the x window is shared: it is the dashboard's one time window (the same
 *    one the toolbar slider shows and the map greys around), so dragging or
 *    Shift+wheel on any card moves every card together;
 *  - the mouse wheel alone zooms this card's own y axis and leaves time alone.
 *
 * The heavy option (series) is handed to ECharts only when it changes; the
 * windows are applied afterwards as a small merge, so dragging the timeline
 * does not re-feed every series to every card on each frame.
 */

const WHEEL_FACTOR = 1.2;
const BUTTON_FACTOR = 0.6;
const DRAG_THRESHOLD_PX = 4;
/** The narrowest x window the zoom allows, in the axis' own seconds. */
const MIN_X_SPAN = 2;

type Range = readonly [number, number];

type Props = {
  /** Everything but the x/y window (no dataZoom). Keep it memoised: a new
   * object means a full re-render of the series. */
  option: EChartsOption;
  height: number;
  /** Seconds -> axis units (ms on a time axis). */
  scale: number;
  /** The flight's own first/last x, in seconds. */
  bounds: Range;
  /** The shared x window in seconds; null is the whole flight. */
  xWindow: Range | null;
  onXWindowChange: (next: Range | null) => void;
  /** A click on the plot that was not a drag, in seconds. */
  onPointClick?: (xSec: number) => void;
};

function yExtent(inst: ECharts): [number, number] | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ext = (inst as any).getModel().getComponent('yAxis', 0).axis.scale.getExtent();
    return Number.isFinite(ext[0]) && Number.isFinite(ext[1]) ? [ext[0], ext[1]] : null;
  } catch {
    return null;
  }
}

function clampWindow(lo: number, hi: number, bounds: Range): Range | null {
  const [min, max] = bounds;
  let span = Math.max(MIN_X_SPAN, hi - lo);
  if (span >= max - min) return null;
  let a = lo;
  if (a < min) a = min;
  if (a + span > max) a = max - span;
  span = Math.min(span, max - a);
  return [a, a + span];
}

export function DashboardChart({ option, height, scale, bounds, xWindow, onXWindowChange, onPointClick }: Props) {
  const ref = useRef<ReactECharts>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [yWindow, setYWindow] = useState<Range | null>(null);

  // Latest values for the native listeners below, which are bound once.
  const live = useRef({ bounds, xWindow, onXWindowChange, onPointClick, yWindow });
  live.current = { bounds, xWindow, onXWindowChange, onPointClick, yWindow };

  // Window changes arrive per mouse event; the dashboard re-renders every card
  // for each, so they are folded into one update per frame.
  const pending = useRef<{ value: Range | null } | null>(null);
  const frame = useRef(0);
  const pushX = useCallback((value: Range | null) => {
    pending.current = { value };
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const p = pending.current;
      pending.current = null;
      if (p) live.current.onXWindowChange(p.value);
    });
  }, []);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const getInst = () => ref.current?.getEchartsInstance() ?? null;

  // The windows, merged on top of whatever full option ECharts last received.
  // Runs after ECharts' own update (a child's commit precedes this effect),
  // so a fresh option never wipes the window back to auto.
  useEffect(() => {
    const inst = getInst();
    if (!inst) return;
    const x = xWindow ?? bounds;
    inst.setOption({
      xAxis: { min: x[0] * scale, max: x[1] * scale },
      // A zoomed y window ends on arbitrary values; ECharts would print them
      // raw (77.4997793...) at the axis' ends, so those two labels are hidden.
      yAxis: yWindow
        ? { min: yWindow[0], max: yWindow[1], axisLabel: { showMinLabel: false, showMaxLabel: false } }
        : { min: baseYMin(option), max: baseYMax(option), axisLabel: { showMinLabel: null, showMaxLabel: null } },
    }, { lazyUpdate: false });
  }, [option, xWindow, yWindow, bounds, scale]);

  // Native listeners: the wheel needs passive:false to stop the panel scrolling,
  // and a drag must not also count as a click.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;

    const pixelOf = (e: MouseEvent): [number, number] => {
      const r = el.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const inGrid = (inst: ECharts, px: [number, number]) => inst.containPixel({ gridIndex: 0 }, px);
    const dataAt = (inst: ECharts, px: [number, number]) =>
      inst.convertFromPixel({ gridIndex: 0 }, px) as number[] | null;

    const onWheel = (e: WheelEvent) => {
      const inst = getInst();
      if (!inst) return;
      const px = pixelOf(e);
      if (!inGrid(inst, px)) return;
      const at = dataAt(inst, px);
      if (!at) return;
      e.preventDefault();
      // Shift+wheel turns into a horizontal wheel in some browsers.
      const delta = e.deltaY || e.deltaX;
      if (!delta) return;
      const f = delta > 0 ? WHEEL_FACTOR : 1 / WHEEL_FACTOR;
      if (e.shiftKey) {
        const { bounds: b, xWindow: w } = live.current;
        const [lo, hi] = w ?? b;
        const x = at[0] / scale;
        pushX(clampWindow(x - (x - lo) * f, x + (hi - x) * f, b));
      } else {
        const ext = live.current.yWindow ?? yExtent(inst);
        if (!ext) return;
        const y = at[1];
        const lo = y - (y - ext[0]) * f;
        const hi = y + (ext[1] - y) * f;
        if (hi - lo > 0) setYWindow([lo, hi]);
      }
    };

    let drag: { startPx: number; lo: number; hi: number; secPerPx: number; moved: boolean; id: number } | null = null;

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const inst = getInst();
      if (!inst) return;
      const px = pixelOf(e);
      if (!inGrid(inst, px)) return;
      const { bounds: b, xWindow: w } = live.current;
      const [lo, hi] = w ?? b;
      const p0 = inst.convertToPixel({ gridIndex: 0 }, [lo * scale, 0]) as number[];
      const p1 = inst.convertToPixel({ gridIndex: 0 }, [hi * scale, 0]) as number[];
      const widthPx = Math.abs(p1[0] - p0[0]);
      if (!widthPx) return;
      drag = { startPx: px[0], lo, hi, secPerPx: (hi - lo) / widthPx, moved: false, id: e.pointerId };
    };

    const onMove = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = pixelOf(e)[0] - drag.startPx;
      if (!drag.moved) {
        if (Math.abs(dx) < DRAG_THRESHOLD_PX) return;
        drag.moved = true;
        el.setPointerCapture(e.pointerId);
        el.classList.add('dragging');
      }
      // The content follows the hand: dragging right brings earlier time in.
      const shift = -dx * drag.secPerPx;
      pushX(clampWindow(drag.lo + shift, drag.hi + shift, live.current.bounds));
    };

    const onUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const wasDrag = drag.moved;
      drag = null;
      el.classList.remove('dragging');
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      if (wasDrag) return;
      const inst = getInst();
      const cb = live.current.onPointClick;
      if (!inst || !cb) return;
      const at = dataAt(inst, pixelOf(e));
      if (at && Number.isFinite(at[0])) cb(at[0] / scale);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
  }, [scale, pushX]);

  const zoomX = (factor: number) => {
    const { bounds: b, xWindow: w } = live.current;
    const [lo, hi] = w ?? b;
    const mid = (lo + hi) / 2;
    const half = ((hi - lo) / 2) * factor;
    onXWindowChange(clampWindow(mid - half, mid + half, b));
  };

  return (
    <div className="chart-zoomable dashboard-chart" ref={wrapRef}>
      <ReactECharts
        ref={ref}
        option={{ ...option, dataZoom: [] }}
        style={{ height, width: '100%' }}
        notMerge
        lazyUpdate
        opts={{ renderer: 'canvas' }}
      />
      <div className="chart-zoom-controls">
        <button type="button" className="chart-zoom-btn" title="הגדלת ציר הזמן בכל הגרפים" onClick={() => zoomX(BUTTON_FACTOR)}>+</button>
        <button type="button" className="chart-zoom-btn" title="הקטנת ציר הזמן בכל הגרפים" onClick={() => zoomX(1 / BUTTON_FACTOR)}>−</button>
        <button type="button" className="chart-zoom-btn" title="איפוס ציר ה-Y של הגרף" onClick={() => setYWindow(null)}>⤢</button>
      </div>
    </div>
  );
}

// The y axis' own min/max as the option declared them (e.g. 0..100 in
// relative mode), restored when the wheel zoom is reset.
function axisOf(option: EChartsOption): Record<string, unknown> {
  const y = option.yAxis as unknown;
  return ((Array.isArray(y) ? y[0] : y) ?? {}) as Record<string, unknown>;
}
const baseYMin = (option: EChartsOption) => (axisOf(option).min ?? null) as number | null;
const baseYMax = (option: EChartsOption) => (axisOf(option).max ?? null) as number | null;
