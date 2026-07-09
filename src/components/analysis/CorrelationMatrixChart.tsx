import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { AircraftDataset } from '../../lib/types';
import { StaticChart } from '../charts/base';
import { pearson, concatFinite } from '../../lib/analysis/stats';
import { DEFAULT_CORRELATION_MATRIX_KEYS } from '../../lib/analysis/fields';
import { allSeriesDefs } from '../../lib/analysis/series';
import { useAnalysisStore } from '../../features/analysis/store';

type Props = { aircraftList: AircraftDataset[] };

/**
 * Pairwise Pearson correlation heatmap over selected quantitative features.
 */
export function CorrelationMatrixChart({ aircraftList }: Props) {
  const correlationKeys = useAnalysisStore((s) => s.correlationMatrixKeys);
  const toggleKey = useAnalysisStore((s) => s.toggleCorrelationMatrixKey);
  const setCorrelationKeys = useAnalysisStore((s) => s.setCorrelationMatrixKeys);

  const defsByKey = useMemo(() => {
    const defs = allSeriesDefs(aircraftList);
    return new Map(defs.map((d) => [d.key, d]));
  }, [aircraftList]);

  const FEATURES = useMemo(() => {
    return correlationKeys.filter((k) => defsByKey.has(k)).map((k) => defsByKey.get(k)!);
  }, [correlationKeys, defsByKey]);

  const opt = useMemo<EChartsOption>(() => {
    if (FEATURES.length < 2) return {};

    const combined = FEATURES.map((f) => concatFinite(aircraftList.map((a) => f.get(a))));
    const labels = FEATURES.map((f) => f.label);
    const n = FEATURES.length;

    const data: [number, number, number][] = [];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const r = i === j ? 1 : pearson(combined[i], combined[j]);
        data.push([j, n - 1 - i, Number.isFinite(r) ? r : 0]);
      }
    }

    return {
      title: {
        text: 'Correlation matrix (Pearson r)',
        subtext: 'Blue = positive, red = negative. Fleet-combined.',
        left: 0,
        textStyle: { color: '#cbd5e1', fontSize: 13 },
        subtextStyle: { color: '#94a3b8', fontSize: 11 },
      },
      tooltip: {
        position: 'top',
        formatter: (p: unknown) => {
          const val = (p as { value: [number, number, number] }).value;
          const [xi, yi, r] = val;
          return `${labels[n - 1 - yi]} ↔ ${labels[xi]}<br/>r = ${Number(r).toFixed(3)}`;
        },
      },
      grid: { left: 110, right: 60, top: 54, bottom: 80 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: { color: '#cbd5e1', rotate: 40, fontSize: 11 },
        splitArea: { show: true },
      },
      yAxis: {
        type: 'category',
        data: [...labels].reverse(),
        axisLabel: { color: '#cbd5e1', fontSize: 11 },
        splitArea: { show: true },
      },
      visualMap: {
        min: -1, max: 1,
        calculable: true,
        orient: 'vertical',
        right: 0, top: 'center',
        textStyle: { color: '#94a3b8' },
        inRange: {
          color: ['#c0392b', '#1b2533', '#3498db'],
        },
      },
      series: [{
        type: 'heatmap',
        data,
        label: {
          show: true,
          formatter: (p: unknown) => ((p as { value: [number, number, number] }).value[2] as number).toFixed(2),
          color: '#e2e8f0',
          fontSize: 10,
        },
        emphasis: { itemStyle: { shadowBlur: 8, shadowColor: 'rgba(0,0,0,0.6)' } },
      }],
    };
  }, [aircraftList, FEATURES]);

  const defs = useMemo(() => allSeriesDefs(aircraftList), [aircraftList]);
  const coreDefs = defs.filter((d) => !d.key.startsWith('extra:'));
  const extraDefs = defs.filter((d) => d.key.startsWith('extra:'));

  return (
    <div className="correlation-matrix-wrap">
      <div className="correlation-matrix-controls">
        <span className="correlation-matrix-controls-label">Parameters</span>
        <button
          type="button"
          className="sd-btn sd-btn-ghost correlation-matrix-reset"
          onClick={() => setCorrelationKeys([...DEFAULT_CORRELATION_MATRIX_KEYS])}
          title="Restore default matrix columns"
        >
          Reset defaults
        </button>
        <div className="correlation-matrix-checkboxes">
          <div className="correlation-matrix-group">
            <div className="correlation-matrix-group-title">Mapped telemetry</div>
            <div className="correlation-matrix-group-grid">
              {coreDefs.map((d) => (
                <label key={d.key} className="correlation-matrix-check">
                  <input
                    type="checkbox"
                    checked={correlationKeys.includes(d.key)}
                    onChange={(e) => toggleKey(d.key, e.target.checked)}
                  />
                  <span>{d.label}{d.unit ? ` (${d.unit})` : ''}</span>
                </label>
              ))}
            </div>
          </div>
          {extraDefs.length > 0 && (
            <div className="correlation-matrix-group">
              <div className="correlation-matrix-group-title">Numeric extras</div>
              <div className="correlation-matrix-group-grid">
                {extraDefs.map((d) => (
                  <label key={d.key} className="correlation-matrix-check">
                    <input
                      type="checkbox"
                      checked={correlationKeys.includes(d.key)}
                      onChange={(e) => toggleKey(d.key, e.target.checked)}
                    />
                    <span>{d.label}{d.unit ? ` (${d.unit})` : ''}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      {FEATURES.length < 2 ? (
        <div className="analysis-note correlation-matrix-too-few">
          Select at least two parameters above to render the matrix.
        </div>
      ) : (
        <StaticChart option={opt} height={520} />
      )}
    </div>
  );
}
