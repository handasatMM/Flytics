import { useEffect, useMemo, useState } from 'react';
import { LogoLoaderInline } from '../LogoLoader';
import type { EChartsOption } from 'echarts';
import type { AircraftDataset } from '../../lib/types';
import { fieldByKey } from '../../lib/analysis/fields';
import { useAnalysisStore } from '../../features/analysis/store';
import { useMlInsights, type MlPdpPoint } from '../../features/analysis/useMlInsights';
import { StaticChart } from '../charts/base';

type Props = { aircraftList: AircraftDataset[] };

const TOP_N_SHOWN = 4;

/**
 * Multivariate counterpart to InsightsCards.tsx: instead of a single
 * hard-coded "roll vs. signal" heuristic, this trains a model (backend/ml)
 * against every candidate flight-dynamics column and ranks whichever one(s)
 * actually drive the selected signal. Off by default (see mlInsightsEnabled
 * in the analysis store) so the panel has zero network dependency unless a
 * user opts in, and the classical heuristic cards above always keep working
 * even if this call fails.
 */
export function MlInsightsCards({ aircraftList }: Props) {
  const signal = useAnalysisStore((s) => s.signal);
  const enabled = useAnalysisStore((s) => s.mlInsightsEnabled);
  const setEnabled = useAnalysisStore((s) => s.setMlInsightsEnabled);

  const state = useMlInsights(aircraftList, signal, enabled);
  const [activeFeature, setActiveFeature] = useState<string | null>(null);

  const topImportances = state.status === 'ready' ? state.result.importances.slice(0, TOP_N_SHOWN) : [];

  // Default the PDP tab to the top-ranked feature whenever a new result comes in.
  useEffect(() => {
    if (state.status === 'ready' && state.result.importances.length > 0) {
      setActiveFeature(state.result.importances[0].feature);
    }
  }, [state]);

  const activePdp: MlPdpPoint[] =
    state.status === 'ready' && activeFeature ? state.result.partialDependence[activeFeature] ?? [] : [];

  const pdpOption = useMemo<EChartsOption>(() => {
    if (!activeFeature || activePdp.length === 0) return {};
    const field = fieldByKey(activeFeature);
    const label = field?.label ?? activeFeature;
    const unit = field?.unit ?? '';
    return {
      grid: { left: 56, right: 16, top: 16, bottom: 40 },
      xAxis: {
        type: 'value',
        name: `${label}${unit ? ` (${unit})` : ''}`,
        nameLocation: 'middle',
        nameGap: 28,
        nameTextStyle: { color: '#94a3b8' },
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: '#1f2937' } },
      },
      yAxis: {
        type: 'value',
        name: 'predicted signal',
        nameLocation: 'middle',
        nameGap: 44,
        nameTextStyle: { color: '#94a3b8' },
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: '#1f2937' } },
      },
      series: [{
        type: 'line',
        data: activePdp.map((p) => [p.x, p.y]),
        showSymbol: false,
        lineStyle: { color: '#4ade80', width: 2.5 },
        areaStyle: { color: 'rgba(74, 222, 128, 0.12)' },
      }],
    } as EChartsOption;
  }, [activeFeature, activePdp]);

  const maxImportance = Math.max(1e-9, ...topImportances.map((i) => i.importanceMean));

  return (
    <div className="ml-insights-section">
      <div className="ml-insights-header">
        <label className="ml-insights-toggle">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span>ML insights (beta)</span>
        </label>
        {state.status === 'ready' && state.result.rSquared != null && (
          <span className="ml-insights-fit" title="Held-out R² on a time-contiguous test split — how well the model actually predicts the signal, not just how it ranks features.">
            model fit R² {state.result.rSquared.toFixed(2)}
          </span>
        )}
      </div>

      {!enabled && (
        <p className="analysis-note">
          Trains a multivariate model (backend/ml) against every mapped flight-dynamics column and
          ranks which one(s) actually drive {fieldByKey(signal)?.label ?? signal} — a broader,
          learned alternative to the roll-only heuristic above. Opt in to run it.
        </p>
      )}

      {enabled && state.status === 'loading' && (
        <div className="ml-insights-status"><LogoLoaderInline label="Training model…" /></div>
      )}

      {enabled && state.status === 'error' && (
        <div className="ml-insights-status ml-insights-status-error">
          ML insights unavailable ({state.message}) — the heuristic cards above are unaffected.
        </div>
      )}

      {enabled && state.status === 'ready' && topImportances.length === 0 && (
        <div className="ml-insights-status">
          Not enough overlapping data across the mapped columns ({state.result.sampleCount.toLocaleString()} usable
          rows) to train a model.
        </div>
      )}

      {enabled && state.status === 'ready' && topImportances.length > 0 && (
        <>
          <div className="ml-importance-bars">
            {topImportances.map((imp) => {
              const field = fieldByKey(imp.feature);
              const label = field?.label ?? imp.feature;
              const isActive = imp.feature === activeFeature;
              return (
                <button
                  key={imp.feature}
                  type="button"
                  className={`ml-importance-bar-row ${isActive ? 'active' : ''}`}
                  onClick={() => setActiveFeature(imp.feature)}
                >
                  <span className="ml-importance-bar-label">{label}</span>
                  <span className="ml-importance-bar-track">
                    <span
                      className="ml-importance-bar-fill"
                      style={{ width: `${Math.max(4, (imp.importanceMean / maxImportance) * 100)}%` }}
                    />
                  </span>
                </button>
              );
            })}
          </div>

          {activeFeature && activePdp.length > 0 && (
            <>
              <StaticChart option={pdpOption} height={200} />
              <p className="ml-insights-narrative">
                {describeFeatureRelationship(
                  fieldByKey(activeFeature)?.label ?? activeFeature,
                  fieldByKey(activeFeature)?.unit ?? '',
                  activePdp,
                )}
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Plain-language read of a partial-dependence curve's shape — the ML
 * equivalent of the hand-written "Optimal roll window"/"Bank-angle penalty"
 * copy in InsightsCards.tsx, generalized to whichever feature the model
 * actually ranks highest instead of being hard-coded to roll.
 */
function describeFeatureRelationship(label: string, unit: string, pdp: MlPdpPoint[]): string {
  if (pdp.length < 3) return `${label} is the top-ranked driver, but there weren't enough points to characterize its shape.`;

  const ys = pdp.map((p) => p.y);
  const maxY = Math.max(...ys);
  const minY = Math.min(...ys);
  const range = maxY - minY;
  if (range < 1e-6) return `${label} doesn't meaningfully move the signal across its observed range.`;

  const maxIdx = ys.indexOf(maxY);
  const isInteriorPeak =
    maxIdx > 0 && maxIdx < ys.length - 1 &&
    maxY - ys[0] > range * 0.15 &&
    maxY - ys[ys.length - 1] > range * 0.15;

  const unitSuffix = unit ? ` ${unit}` : '';
  if (isInteriorPeak) {
    return `${label} peaks in effect around ${pdp[maxIdx].x.toFixed(1)}${unitSuffix} — predicted signal drops off on both sides of that window.`;
  }

  const firstY = ys[0];
  const lastY = ys[ys.length - 1];
  if (lastY - firstY > range * 0.5) {
    return `Higher ${label.toLowerCase()} is associated with higher signal — a fairly steady upward trend across its range.`;
  }
  if (firstY - lastY > range * 0.5) {
    return `Higher ${label.toLowerCase()} is associated with lower signal — a fairly steady downward trend across its range.`;
  }
  return `${label} has a measurable but irregular effect on signal — no simple monotonic or peaked trend.`;
}
