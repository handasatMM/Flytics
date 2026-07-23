import { useEffect, useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { SupernovaDataset } from '../../lib/types';
import { StaticChart, downsamplePairs } from '../../../components/charts/base';
import { linearRegression, concatFinite } from '../../../lib/analysis/stats';
import { useSupernovaAnalysisStore } from '../../features/analysis/store';
import { allSeriesDefs, resolveSeriesDef } from '../../lib/analysis/series';

type Props = { aircraftList: SupernovaDataset[] };

/**
 * User-configurable OLS regression over any two mapped/extra columns. Per-
 * aircraft scatter, fleet-wide OLS line — the supernova counterpart to
 * satcom's relationship explorer, but framed as a single fit rather than a
 * binned trend, since supernova operators mostly care about "does X predict
 * Y" for link-health metrics (obstructions → signal quality, etc.).
 */
export function RegressionChart({ aircraftList }: Props) {
  const xKey = useSupernovaAnalysisStore((s) => s.regressionX);
  const yKey = useSupernovaAnalysisStore((s) => s.regressionY);
  const setX = useSupernovaAnalysisStore((s) => s.setRegressionX);
  const setY = useSupernovaAnalysisStore((s) => s.setRegressionY);

  const defs = useMemo(() => allSeriesDefs(aircraftList), [aircraftList]);
  const keySet = useMemo(() => new Set(defs.map((d) => d.key)), [defs]);

  useEffect(() => {
    if (defs.length === 0) return;
    let nx = xKey;
    let ny = yKey;
    if (!keySet.has(nx)) nx = keySet.has('obstructions') ? 'obstructions' : defs[0]!.key;
    if (!keySet.has(ny)) {
      ny = keySet.has('signalQuality') ? 'signalQuality' : defs.find((d) => d.key !== nx)?.key ?? defs[0]!.key;
    }
    if (nx === ny && defs.length > 1) {
      ny = defs.find((d) => d.key !== nx)?.key ?? ny;
    }
    if (nx !== xKey) setX(nx);
    if (ny !== yKey) setY(ny);
  }, [defs, keySet, xKey, yKey, setX, setY]);

  const xField = resolveSeriesDef(keySet.has(xKey) ? xKey : defs[0]?.key ?? '', aircraftList);
  const yField = resolveSeriesDef(keySet.has(yKey) ? yKey : defs[0]?.key ?? '', aircraftList);

  const coreDefs = defs.filter((d) => !d.key.startsWith('extra:'));
  const extraDefs = defs.filter((d) => d.key.startsWith('extra:'));

  const opt = useMemo<EChartsOption>(() => {
    if (!xField || !yField) return {};
    const xf = xField;
    const yf = yField;

    const series: NonNullable<EChartsOption['series']> = aircraftList.map((a) => ({
      name: a.label,
      type: 'scatter',
      symbolSize: 3,
      data: downsamplePairs(xf.get(a), yf.get(a), 1500),
      itemStyle: { color: a.color, opacity: 0.45 },
    }));

    const xAll = concatFinite(aircraftList.map((a) => xf.get(a)));
    const yAll = concatFinite(aircraftList.map((a) => yf.get(a)));
    const fit = linearRegression(xAll, yAll);

    if (Number.isFinite(fit.slope) && Number.isFinite(fit.intercept)) {
      series.push({
        name: 'OLS fit',
        type: 'line',
        showSymbol: false,
        data: [
          [fit.xMin, fit.slope * fit.xMin + fit.intercept],
          [fit.xMax, fit.slope * fit.xMax + fit.intercept],
        ],
        lineStyle: { color: '#f1c40f', width: 2, type: 'dashed' },
        itemStyle: { color: '#f1c40f' },
        z: 5,
      });
    }

    const slopeStr = Number.isFinite(fit.slope)
      ? (Math.abs(fit.slope) < 0.01 || Math.abs(fit.slope) >= 1000
          ? fit.slope.toExponential(2)
          : fit.slope.toFixed(3))
      : '—';

    return {
      title: {
        text: `${yField.label} vs ${xField.label}`,
        subtext: Number.isFinite(fit.slope)
          ? `slope = ${slopeStr} ${yField.unit}/${xField.unit} · intercept = ${fit.intercept.toFixed(2)} ${yField.unit} · r² = ${fit.r2.toFixed(3)} · n = ${fit.n.toLocaleString()}`
          : 'insufficient paired data',
        left: 0,
        textStyle: { color: '#cbd5e1', fontSize: 13 },
        subtextStyle: { color: '#94a3b8', fontSize: 11 },
      },
      legend: {
        data: [...aircraftList.map((a) => a.label), 'OLS fit'],
        textStyle: { color: '#cbd5e1' },
        right: 0, top: 0,
        type: 'scroll',
      },
      xAxis: {
        type: 'value',
        name: `${xField.label} (${xField.unit})`,
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: '#1f2937' } },
      },
      yAxis: {
        type: 'value',
        name: `${yField.label} (${yField.unit})`,
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: '#1f2937' } },
      },
      grid: { left: 54, right: 16, top: 56, bottom: 40 },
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

  return (
    <div className="regression-wrap">
      <div className="regression-controls">
        <label className="analysis-control">
          <span>X (independent)</span>
          <select value={keySet.has(xKey) ? xKey : defs[0]?.key ?? ''} onChange={(e) => setX(e.target.value)}>
            <optgroup label="Mapped telemetry">
              {coreDefs.map((f) => (
                <option key={f.key} value={f.key}>{f.label} ({f.unit})</option>
              ))}
            </optgroup>
            {extraDefs.length > 0 && (
              <optgroup label="Numeric extras">
                {extraDefs.map((f) => (
                  <option key={f.key} value={f.key}>{f.label}{f.unit ? ` (${f.unit})` : ''}</option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <span className="regression-arrow">→</span>
        <label className="analysis-control">
          <span>Y (dependent)</span>
          <select value={keySet.has(yKey) ? yKey : defs[0]?.key ?? ''} onChange={(e) => setY(e.target.value)}>
            <optgroup label="Mapped telemetry">
              {coreDefs.map((f) => (
                <option key={f.key} value={f.key}>{f.label} ({f.unit})</option>
              ))}
            </optgroup>
            {extraDefs.length > 0 && (
              <optgroup label="Numeric extras">
                {extraDefs.map((f) => (
                  <option key={f.key} value={f.key}>{f.label}{f.unit ? ` (${f.unit})` : ''}</option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        {xKey === yKey && (
          <span className="regression-warn">
            X and Y are the same field — r² will be 1.
          </span>
        )}
      </div>
      <StaticChart option={opt} height={340} />
    </div>
  );
}
