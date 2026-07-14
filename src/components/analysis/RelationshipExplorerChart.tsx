import { useEffect, useMemo, useRef, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { StaticChart, downsamplePairs } from '../charts/base';
import { concatFinite } from '../../lib/analysis/stats';
import RelationshipWorker from '../../workers/relationshipAnalysis.worker?worker';
import type { RelationshipResult } from '../../workers/relationshipAnalysis.worker';

export type GenericSeriesDef<T> = {
  key: string;
  label: string;
  unit: string;
  get: (a: T) => Float32Array | Float64Array;
};

type Props<T extends { label: string; color: string }> = {
  aircraftList: T[];
  seriesDefs: GenericSeriesDef<T>[];
  xKey: string;
  yKey: string;
  onXChange: (k: string) => void;
  onYChange: (k: string) => void;
  binCount: number;
  onBinCountChange: (n: number) => void;
};

/**
 * Generic X-vs-Y relationship explorer, reused by both the satellite-comms and
 * Supernova analysis dialogs. Split into three separately-readable panels
 * (rather than one overlaid chart) because a decision-making engineer needs to
 * answer three different questions, each best served by its own view:
 *   1. "How strong/what kind of relationship is this?" — the scorecard, with a
 *      plain-language verdict driving off Pearson r / Spearman ρ / distance
 *      correlation / mutual information.
 *   2. "What's the shape of the response, and how much does it vary?" — the
 *      trend chart: binned median with a p10-p90 band, a LOWESS smooth
 *      overlay, and a sample-count bar per bin so sparse bins aren't
 *      over-trusted.
 *   3. "What does the raw data actually look like?" — a downsampled,
 *      per-aircraft-colored scatter, so an engineer can spot whether one
 *      flight behaves differently from the rest or the whole fleet agrees.
 *
 * The heavier kernels (LOWESS, distance correlation, mutual information, and
 * the binning itself) run in a dedicated Web Worker so large fleets don't
 * stall the UI thread; only the resolved X/Y arrays cross over.
 */
export function RelationshipExplorerChart<T extends { label: string; color: string }>({
  aircraftList, seriesDefs, xKey, yKey, onXChange, onYChange, binCount, onBinCountChange,
}: Props<T>) {
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const [result, setResult] = useState<RelationshipResult | null>(null);
  const [computing, setComputing] = useState(false);

  useEffect(() => {
    const worker = new RelationshipWorker();
    workerRef.current = worker;
    worker.onmessage = (e: MessageEvent<RelationshipResult>) => {
      if (e.data.reqId !== reqIdRef.current) return; // superseded by a newer request
      setResult(e.data);
      setComputing(false);
    };
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const keySet = useMemo(() => new Set(seriesDefs.map((d) => d.key)), [seriesDefs]);

  useEffect(() => {
    if (seriesDefs.length === 0) return;
    if (!keySet.has(xKey)) onXChange(seriesDefs[0].key);
    if (!keySet.has(yKey)) {
      onYChange(seriesDefs.find((d) => d.key !== seriesDefs[0].key)?.key ?? seriesDefs[0].key);
    }
  }, [seriesDefs, keySet, xKey, yKey, onXChange, onYChange]);

  const xField = seriesDefs.find((d) => d.key === xKey) ?? seriesDefs[0];
  const yField = seriesDefs.find((d) => d.key === yKey) ?? seriesDefs.find((d) => d.key !== xField?.key) ?? seriesDefs[0];

  const xAll = useMemo(
    () => (xField ? concatFinite(aircraftList.map((a) => xField.get(a))) : new Float64Array(0)),
    [aircraftList, xField],
  );
  const yAll = useMemo(
    () => (yField ? concatFinite(aircraftList.map((a) => yField.get(a))) : new Float64Array(0)),
    [aircraftList, yField],
  );

  useEffect(() => {
    const worker = workerRef.current;
    if (!worker || xAll.length === 0 || yAll.length === 0) return;
    const reqId = ++reqIdRef.current;
    setComputing(true);
    const t = window.setTimeout(() => {
      worker.postMessage({ reqId, x: xAll, y: yAll, binCount });
    }, 120); // debounce bin-count slider drags
    return () => window.clearTimeout(t);
  }, [xAll, yAll, binCount]);

  const binLabels = useMemo(
    () => (result ? result.binLabels.map((v) => Number(v.toFixed(3))) : []),
    [result],
  );

  const trendOpt = useMemo<EChartsOption>(() => {
    if (!result || !xField || !yField) return {};
    const p10p90Gap = result.p10.map((p10, i) => {
      const p90 = result.p90[i];
      return p10 != null && p90 != null ? Math.max(0, p90 - p10) : null;
    });
    const maxN = Math.max(1, ...result.binN);

    return {
      legend: {
        data: ['Median', 'LOWESS', 'p10–p90 band', 'samples/bin'],
        textStyle: { color: '#cbd5e1' },
        right: 0, top: 0,
        itemWidth: 14, itemHeight: 10,
      },
      grid: { left: 64, right: 50, top: 34, bottom: 44 },
      xAxis: {
        type: 'category',
        data: binLabels,
        name: `${xField.label} (${xField.unit})`,
        nameLocation: 'middle',
        nameGap: 30,
        nameTextStyle: { color: '#94a3b8' },
        axisLabel: { color: '#94a3b8' },
        splitLine: { show: false },
      },
      yAxis: [
        {
          type: 'value',
          name: `${yField.label} (${yField.unit})`,
          nameLocation: 'middle',
          nameGap: 46,
          nameTextStyle: { color: '#94a3b8' },
          axisLabel: { color: '#94a3b8' },
          splitLine: { lineStyle: { color: '#1f2937' } },
        },
        {
          type: 'value',
          name: 'n',
          position: 'right',
          nameTextStyle: { color: '#475569' },
          max: maxN * 4, // keeps the sample-count bars short so they read as context, not the headline
          axisLabel: { color: '#475569', fontSize: 10 },
          splitLine: { show: false },
        },
      ],
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      series: [
        {
          name: 'samples/bin',
          type: 'bar',
          yAxisIndex: 1,
          data: result.binN,
          itemStyle: { color: '#334155', opacity: 0.6 },
          barWidth: '95%',
          z: 0,
        },
        {
          name: 'p10',
          type: 'line',
          yAxisIndex: 0,
          data: result.p10,
          stack: 'band',
          showSymbol: false,
          lineStyle: { opacity: 0 },
          silent: true,
          tooltip: { show: false },
          z: 1,
        },
        {
          name: 'p10–p90 band',
          type: 'line',
          yAxisIndex: 0,
          data: p10p90Gap,
          stack: 'band',
          showSymbol: false,
          lineStyle: { opacity: 0 },
          areaStyle: { color: 'rgba(52, 152, 219, 0.22)' },
          silent: true,
          z: 1,
        },
        {
          name: 'Median',
          type: 'line',
          yAxisIndex: 0,
          data: result.median,
          showSymbol: false,
          lineStyle: { color: '#f1c40f', width: 2.5 },
          z: 5,
        },
        {
          name: 'LOWESS',
          type: 'line',
          yAxisIndex: 0,
          data: result.lowessByBin,
          showSymbol: false,
          connectNulls: true,
          lineStyle: { color: '#4ade80', width: 2, type: 'dashed' },
          z: 6,
        },
      ],
    } as EChartsOption;
  }, [result, xField, yField, binLabels]);

  const scatterOpt = useMemo<EChartsOption>(() => {
    if (!xField || !yField) return {};

    const series: NonNullable<EChartsOption['series']> = aircraftList.map((a) => ({
      name: a.label,
      type: 'scatter',
      symbolSize: 3,
      data: downsamplePairs(xField.get(a), yField.get(a), 1500),
      itemStyle: { color: a.color, opacity: 0.45 },
    }));

    return {
      legend: {
        data: aircraftList.map((a) => a.label),
        textStyle: { color: '#cbd5e1' },
        right: 0, top: 0,
        type: 'scroll',
      },
      grid: { left: 64, right: 16, top: 34, bottom: 44 },
      xAxis: {
        type: 'value',
        name: `${xField.label} (${xField.unit})`,
        nameLocation: 'middle',
        nameGap: 30,
        nameTextStyle: { color: '#94a3b8' },
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: '#1f2937' } },
      },
      yAxis: {
        type: 'value',
        name: `${yField.label} (${yField.unit})`,
        nameLocation: 'middle',
        nameGap: 46,
        nameTextStyle: { color: '#94a3b8' },
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: '#1f2937' } },
      },
      tooltip: {
        trigger: 'item',
        formatter: (p: unknown) => {
          const pt = p as { seriesName?: string; value: [number, number] };
          const [xv, yv] = pt.value;
          return `${pt.seriesName ?? ''}<br/>${xField.label}: ${Number(xv).toFixed(2)} ${xField.unit}<br/>${yField.label}: ${Number(yv).toFixed(2)} ${yField.unit}`;
        },
      },
      series,
    } as EChartsOption;
  }, [aircraftList, xField, yField]);

  if (!xField || !yField) return null;

  const verdict = result ? buildVerdict(result, xField.label, yField.label) : null;

  return (
    <div className="relationship-wrap">
      <div className="relationship-controls">
        <label className="analysis-control">
          <span>X</span>
          <select value={xField.key} onChange={(e) => onXChange(e.target.value)}>
            {seriesDefs.map((f) => (
              <option key={f.key} value={f.key}>{f.label}{f.unit ? ` (${f.unit})` : ''}</option>
            ))}
          </select>
        </label>
        <span className="regression-arrow">→</span>
        <label className="analysis-control">
          <span>Y</span>
          <select value={yField.key} onChange={(e) => onYChange(e.target.value)}>
            {seriesDefs.map((f) => (
              <option key={f.key} value={f.key}>{f.label}{f.unit ? ` (${f.unit})` : ''}</option>
            ))}
          </select>
        </label>
        <label className="analysis-control">
          <span>Bins</span>
          <input
            type="range"
            min={10}
            max={60}
            step={1}
            value={binCount}
            onChange={(e) => onBinCountChange(Number(e.target.value))}
          />
          <span className="relationship-bin-count">{binCount}</span>
        </label>
        {computing && <span className="relationship-computing">computing…</span>}
      </div>

      {result && verdict && (
        <div className="relationship-panel">
          <div className="relationship-panel-title">1. Relationship strength</div>
          <div className="relationship-panel-caption">
            Pearson r is the linear-correlation strength; Spearman ρ also catches monotonic-but-curved
            relationships. Distance correlation and mutual information additionally catch non-monotonic
            shapes (lobes, oscillations) that both correlation coefficients can completely miss.
          </div>
          <div className="relationship-stats">
            <StatCard label="Pearson r" value={fmt(result.pearsonR)} sub={strengthLabel(result.pearsonR)} />
            <StatCard label="Spearman ρ" value={fmt(result.spearmanR)} sub={strengthLabel(result.spearmanR)} />
            <StatCard label="Distance corr." value={fmt(result.dCor)} sub={strengthLabel(result.dCor)} />
            <StatCard label="Mutual info" value={`${fmt(result.miBits)} bits`} />
            <StatCard label="n" value={result.n.toLocaleString()} />
          </div>
          <div className={`relationship-verdict tone-${verdict.tone}`}>{verdict.text}</div>
        </div>
      )}

      <div className="relationship-panel">
        <div className="relationship-panel-title">2. Response shape — binned trend</div>
        <div className="relationship-panel-caption">
          Yellow line = median Y per X bin; shaded band = p10-p90 spread within that bin (wide band = high
          scatter, not necessarily a weak relationship). Dashed green = LOWESS smooth trend. Gray bars
          (right axis) show samples per bin — treat thin bins with caution.
        </div>
        <StaticChart option={trendOpt} height={320} />
      </div>

      <div className="relationship-panel">
        <div className="relationship-panel-title">3. Raw data — per-aircraft scatter</div>
        <div className="relationship-panel-caption">
          Each color is one aircraft (downsampled for display; the stats above use every sample). Use
          this to sanity-check the trend above — e.g. spot whether one flight disagrees with the rest,
          or whether an apparent trend is really just one outlier flight.
        </div>
        <StaticChart option={scatterOpt} height={340} />
      </div>
    </div>
  );
}

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="relationship-stat-card">
      <div className="relationship-stat-label">{label}</div>
      <div className="relationship-stat-value">{value}</div>
      {sub && <div className="relationship-stat-sub">{sub}</div>}
    </div>
  );
}

function fmt(v: number): string {
  return Number.isFinite(v) ? v.toFixed(3) : '—';
}

function strengthLabel(v: number): string {
  const a = Math.abs(v);
  if (!Number.isFinite(a)) return '—';
  if (a < 0.1) return 'negligible';
  if (a < 0.3) return 'weak';
  if (a < 0.5) return 'moderate';
  if (a < 0.7) return 'strong';
  return 'very strong';
}

type Verdict = { text: string; tone: 'good' | 'warn' | 'bad' | 'neutral' };

/**
 * Plain-language read of the four headline numbers, so a decision-maker
 * doesn't have to mentally reconcile four coefficients on every pair they try.
 */
function buildVerdict(result: RelationshipResult, xLabel: string, yLabel: string): Verdict {
  const { pearsonR: r, spearmanR: rho, dCor } = result;
  if (!Number.isFinite(r) || !Number.isFinite(rho) || !Number.isFinite(dCor)) {
    return { text: 'Not enough paired data to assess this relationship.', tone: 'neutral' };
  }
  const absR = Math.abs(r);
  const absRho = Math.abs(rho);
  const monotonicMax = Math.max(absR, absRho);
  const direction = Math.abs(rho) >= Math.abs(r) ? rho : r;
  const dir = direction >= 0 ? 'increases' : 'decreases';

  if (dCor > 0.25 && dCor - monotonicMax > 0.15) {
    return {
      text: `Distance correlation (${dCor.toFixed(2)}) is notably higher than Pearson/Spearman — this looks like a non-monotonic relationship (e.g. a lobe or oscillation) that a linear or rank correlation would miss. Look at the binned trend and raw scatter directly rather than trusting a single coefficient.`,
      tone: 'warn',
    };
  }
  if (monotonicMax >= 0.5) {
    const nonlinearNote = Math.abs(absRho - absR) > 0.15
      ? ' The Pearson/Spearman gap suggests the relationship is monotonic but curved, not straight-line — consider the binned trend shape (panel 2) over a linear fit.'
      : '';
    return {
      text: `Strong relationship: as ${xLabel} ${dir}, ${yLabel} tends to ${direction >= 0 ? 'increase' : 'decrease'} (Pearson r = ${r.toFixed(2)}, Spearman ρ = ${rho.toFixed(2)}). ${xLabel} looks like a meaningful driver of ${yLabel}.${nonlinearNote}`,
      tone: 'good',
    };
  }
  if (monotonicMax >= 0.3) {
    return {
      text: `Moderate relationship (Pearson r = ${r.toFixed(2)}, Spearman ρ = ${rho.toFixed(2)}) — ${xLabel} has some influence on ${yLabel}, but other factors likely dominate.`,
      tone: 'neutral',
    };
  }
  return {
    text: `Weak or no relationship detected (Pearson r = ${r.toFixed(2)}, Spearman ρ = ${rho.toFixed(2)}, distance corr. = ${dCor.toFixed(2)}) — ${xLabel} does not appear to meaningfully drive ${yLabel} over this dataset.`,
    tone: 'neutral',
  };
}
