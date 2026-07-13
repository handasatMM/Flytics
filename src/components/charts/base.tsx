import ReactECharts from 'echarts-for-react';
import type { EChartsOption } from 'echarts';
import { useEffect, useMemo, useRef } from 'react';
import { useSimStore } from '../../features/simulation/store';

type Props = {
  option: EChartsOption;
  height?: number;
  showCursor?: boolean; // draws a moving vertical marker at sim time (for time-series charts)
  // This chart's own absolute start time (aircraft.raw.timeSec[0]). The shared sim
  // clock is elapsed-since-start, not absolute, so it's added to this to land the
  // cursor on this flight's own absolute x-axis. Defaults to 0 for non-time axes.
  timeOrigin?: number;
  // Matches the x-axis's own unit scale: 1000 when the chart uses a 'time' axis
  // (which is in milliseconds) for absolute timestamps, 1 for a plain 'value' axis
  // (elapsed seconds, no calendar date). Defaults to 1.
  timeScale?: number;
};

/**
 * Thin wrapper that installs a moving "current time" vertical line without triggering
 * React re-renders. Uses a mutable markLine updated via the instance every animation
 * frame. This keeps cursor movement at 60Hz while chart data stays memoized.
 */
export function TimeCursorChart({ option, height = 220, showCursor = true, timeOrigin = 0, timeScale = 1 }: Props) {
  const ref = useRef<ReactECharts>(null);
  const rafRef = useRef(0);

  useEffect(() => {
    if (!showCursor) return;
    const tick = () => {
      const inst = ref.current?.getEchartsInstance();
      if (inst) {
        const t = (timeOrigin + useSimStore.getState().timeSec) * timeScale;
        inst.setOption(
          {
            series: [
              {
                markLine: {
                  silent: true,
                  symbol: ['none', 'none'],
                  lineStyle: { color: '#ffffff', width: 1, type: 'solid', opacity: 0.75 },
                  data: [{ xAxis: t }],
                  animation: false,
                  label: { show: false },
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
  }, [showCursor, timeOrigin, timeScale]);

  // Keep option stable across cursor updates.
  const opt = useMemo(() => mergeDefaults(option), [option]);

  return (
    <ReactECharts
      ref={ref}
      option={opt}
      style={{ height, width: '100%' }}
      notMerge={false}
      lazyUpdate
      opts={{ renderer: 'canvas' }}
    />
  );
}

export function StaticChart({ option, height = 220 }: { option: EChartsOption; height?: number }) {
  const opt = useMemo(() => mergeDefaults(option), [option]);
  return (
    <ReactECharts
      option={opt}
      style={{ height, width: '100%' }}
      notMerge={false}
      lazyUpdate
      opts={{ renderer: 'canvas' }}
    />
  );
}

function mergeDefaults(opt: EChartsOption): EChartsOption {
  return {
    backgroundColor: 'transparent',
    textStyle: { color: '#cbd5e1' },
    animation: false,
    grid: { left: 48, right: 16, top: 28, bottom: 32, ...((opt.grid as object) ?? {}) },
    tooltip: { trigger: 'axis', confine: true, ...((opt.tooltip as object) ?? {}) },
    ...opt,
  };
}

/**
 * Stride-based downsampling for display only. Raw values preserved.
 * Returns pairs [x, y] suitable for ECharts data arrays.
 */
export function downsamplePairs(
  x: Float64Array | Float32Array,
  y: Float64Array | Float32Array,
  target = 4000,
): [number, number][] {
  const n = Math.min(x.length, y.length);
  if (n <= target) {
    const out: [number, number][] = new Array(n);
    for (let i = 0; i < n; i++) out[i] = [x[i], y[i]];
    return out;
  }
  const stride = Math.ceil(n / target);
  const out: [number, number][] = [];
  for (let i = 0; i < n; i += stride) out.push([x[i], y[i]]);
  if (n > 0 && out[out.length - 1][0] !== x[n - 1]) out.push([x[n - 1], y[n - 1]]);
  return out;
}
