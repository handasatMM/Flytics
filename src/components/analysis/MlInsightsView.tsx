import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { EChartsOption } from 'echarts';
import { LogoLoaderInline } from '../LogoLoader';
import { StaticChart } from '../charts/base';
import type { MlGroupImportance, MlInsightsResult, MlInsightsState, MlPdpPoint } from '../../lib/ml/insights';

type FeatureInfo = { label: string; unit: string };

type Props = {
  state: MlInsightsState;
  /** Label of the signal being explained, e.g. "UAV Es/No". */
  signalLabel: string;
  describeFeature: (key: string) => FeatureInfo;
  /** Extra controls in the header (e.g. supernova's "include obstructions"). */
  controls?: ReactNode;
  /** Shown under the ranking, e.g. the unexplained-drops summary. */
  summary?: ReactNode;
};

const MAX_GROUPS_SHOWN = 6;
const LOW_FIT_R2 = 0.2;

/**
 * The model-based part of each module's Insights section: what drives the
 * signal, how well the model fits, and the response curve of the selected
 * group. Shared by satcom and supernova. The module wrappers
 * (MlInsightsBlock.tsx) read the module's shared model result
 * (src/lib/ml/store.ts).
 */
export function MlInsightsView({ state, signalLabel, describeFeature, controls, summary }: Props) {
  const groups = state.status === 'ready' ? groupRows(state.result).slice(0, MAX_GROUPS_SHOWN) : [];
  const [activeGroup, setActiveGroup] = useState<string | null>(null);

  // Default to the top-ranked group that has a partial-dependence curve.
  useEffect(() => {
    if (state.status !== 'ready') return;
    const first = groupRows(state.result).find((g) => leadFeature(g, state.result) !== null);
    setActiveGroup(first ? first.group : null);
  }, [state]);

  const activeRow = groups.find((g) => g.group === activeGroup) ?? null;
  const activeFeature = state.status === 'ready' && activeRow ? leadFeature(activeRow, state.result) : null;
  const activePdp: MlPdpPoint[] =
    state.status === 'ready' && activeFeature ? state.result.partialDependence[activeFeature] ?? [] : [];

  const pdpOption = useMemo<EChartsOption>(() => {
    if (!activeFeature || activePdp.length === 0) return {};
    const { label, unit } = describeFeature(activeFeature);
    return {
      grid: { left: 56, right: 16, top: 16, bottom: 40 },
      xAxis: {
        type: 'value',
        name: `${label}${unit ? ` (${unit})` : ''}`,
        nameLocation: 'middle',
        nameGap: 28,
        nameTextStyle: { color: '#94a3b8' },
        // The axis ends sit on raw grid values (e.g. a 5th percentile) and
        // collide with the nearest tick, so only regular ticks are labelled,
        // rounded so no float noise like -28.451999999999998 shows.
        axisLabel: {
          color: '#94a3b8', showMinLabel: false, showMaxLabel: false,
          formatter: (v: number) => String(Math.round(v * 100) / 100),
        },
        splitLine: { lineStyle: { color: '#1f2937' } },
        min: 'dataMin',
        max: 'dataMax',
      },
      yAxis: {
        type: 'value',
        name: `predicted ${signalLabel}`,
        nameLocation: 'middle',
        nameGap: 44,
        nameTextStyle: { color: '#94a3b8' },
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: '#1f2937' } },
        scale: true,
      },
      series: [{
        type: 'line',
        data: activePdp.map((p) => [p.x, p.y]),
        showSymbol: false,
        lineStyle: { color: '#4ade80', width: 2.5 },
        areaStyle: { color: 'rgba(74, 222, 128, 0.12)' },
      }],
    } as EChartsOption;
  }, [activeFeature, activePdp, describeFeature, signalLabel]);

  const maxImportance = Math.max(1e-9, ...groups.map((g) => g.importanceMean));

  if (state.status === 'idle') return null;

  // Below zero the model predicts worse than the plain average on unseen
  // data, so its ranking and curves describe noise. Say so instead of
  // narrating them.
  const noSignal = state.status === 'ready' && state.result.rSquared != null && state.result.rSquared < 0;

  return (
    <div className="ml-insights-section">
      <div className="ml-insights-header">
        <span className="ml-insights-title">What drives {signalLabel}</span>
        {controls}
        {state.status === 'ready' && <FitBadge result={state.result} />}
      </div>

      {state.status === 'loading' && (
        <div className="ml-insights-status">
          <LogoLoaderInline label={`Training the model on ${state.sampling.sentRows.toLocaleString()} rows…`} />
        </div>
      )}

      {state.status === 'error' && (
        <div className="ml-insights-status ml-insights-status-error">
          The model-based ranking is unavailable ({state.message}). The rule-based checks below are unaffected.
        </div>
      )}

      {state.status === 'ready' && groups.length === 0 && (
        <div className="ml-insights-status">
          Not enough usable rows ({state.result.sampleCount.toLocaleString()}) to train a model.
        </div>
      )}

      {state.status === 'ready' && groups.length > 0 && (
        <>
          {noSignal && (
            <p className="ml-insights-nosignal">
              These inputs don't predict {signalLabel}: on data the model never saw it does worse than the plain
              average (R² {state.status === 'ready' ? state.result.rSquared?.toFixed(2) : ''}), so the ranking and
              curve below carry no signal. Whatever drives {signalLabel} here isn't among these inputs.
            </p>
          )}
          <div className={`ml-importance-bars${noSignal ? ' ml-importance-bars-weak' : ''}`}>
            {groups.map((g) => {
              const isActive = g.group === activeGroup;
              const memberLabels = g.features.map((f) => describeFeature(f).label);
              const label = g.features.length === 1 ? memberLabels[0] : g.group;
              return (
                <button
                  key={g.group}
                  type="button"
                  className={`ml-importance-bar-row ${isActive ? 'active' : ''}`}
                  onClick={() => setActiveGroup(g.group)}
                  title={importanceTooltip(g, state.result, describeFeature)}
                >
                  <span className="ml-importance-bar-label">
                    {label}
                    {g.features.length > 1 && <span className="ml-importance-bar-members"> ×{g.features.length}</span>}
                  </span>
                  <span className="ml-importance-bar-track">
                    <span
                      className="ml-importance-bar-fill"
                      style={{ width: `${Math.max(4, (Math.max(0, g.importanceMean) / maxImportance) * 100)}%` }}
                    />
                  </span>
                </button>
              );
            })}
          </div>

          <p className="ml-insights-footnote">
            Importance = drop in held-out R² when a column is shuffled. Correlated columns (×n) are shuffled
            together as one group, so they don't split credit. Hover a row for its members.
            {state.sampling.sentRows < state.sampling.totalRows && (
              <>
                {' '}Trained on {state.sampling.sentRows.toLocaleString()} of {state.sampling.totalRows.toLocaleString()} rows
                (contiguous blocks, spread evenly through each flight).
              </>
            )}
            {(state.result.droppedFeatures?.length ?? 0) > 0 && (
              <> Not in these files: {state.result.droppedFeatures!.map((f) => describeFeature(f).label).join(', ')}.</>
            )}
          </p>

          {summary}

          {noSignal ? null : activeFeature && activePdp.length > 0 ? (
            <>
              <StaticChart option={pdpOption} height={200} />
              <p className="ml-insights-narrative">
                {activeRow && activeRow.importanceMean < Math.max(0.01, 0.05 * maxImportance)
                  ? `${describeFeature(activeFeature).label} barely moves the prediction (ΔR² ${activeRow.importanceMean.toFixed(3)}), so the shape of this curve is mostly noise.`
                  : describeFeatureRelationship(
                    describeFeature(activeFeature).label,
                    describeFeature(activeFeature).unit,
                    activePdp,
                  )}
              </p>
            </>
          ) : (
            activeRow && (
              <p className="ml-insights-narrative">
                Response curves are computed for the top-ranked groups only.
              </p>
            )
          )}
        </>
      )}
    </div>
  );
}

function FitBadge({ result }: { result: MlInsightsResult }) {
  if (result.rSquared == null) return null;
  const low = result.rSquared < LOW_FIT_R2;
  const folds = result.rSquaredCrossFlightFolds ?? [];
  const blocked = result.rSquaredBlocked;

  if (result.evaluation === 'crossFlight') {
    const range = folds.length > 1 ? ` (folds ${Math.min(...folds).toFixed(2)} to ${Math.max(...folds).toFixed(2)})` : '';
    return (
      <span
        className={`ml-insights-fit ${low ? 'ml-insights-fit-low' : ''}`}
        title={
          `Held-out R² with whole flights left out (${result.foldCount ?? folds.length} folds over ` +
          `${result.flightCount} flights)${range}: how well the model carries over to a flight it never saw.` +
          (blocked != null ? ` Within-recording blocked R²: ${blocked.toFixed(2)}.` : '') +
          (low ? ' Low fit: treat the ranking as weak evidence.' : '')
        }
      >
        cross-flight R² {result.rSquared.toFixed(2)} · {result.flightCount} flights
      </span>
    );
  }
  return (
    <span
      className={`ml-insights-fit ${low ? 'ml-insights-fit-low' : ''}`}
      title={
        'Held-out R² from blocked k-fold: contiguous stretches of the recording are held out in turn, ' +
        'with a gap so neighbouring rows don\'t leak. Load two or more flights for a cross-flight score.' +
        (low ? ' Low fit: treat the ranking as weak evidence.' : '')
      }
    >
      held-out R² {result.rSquared.toFixed(2)}
    </span>
  );
}

/** Group rows from the response; older backends only send per-feature importances. */
function groupRows(result: MlInsightsResult): MlGroupImportance[] {
  if (result.groupImportances && result.groupImportances.length > 0) return result.groupImportances;
  return result.importances.map((imp) => ({ group: imp.feature, features: [imp.feature], ...imp }));
}

/** The group member the backend drew a response curve for, if any. */
function leadFeature(group: MlGroupImportance, result: MlInsightsResult): string | null {
  return group.features.find((f) => (result.partialDependence[f]?.length ?? 0) > 0) ?? null;
}

function importanceTooltip(
  group: MlGroupImportance,
  result: MlInsightsResult,
  describeFeature: (key: string) => FeatureInfo,
): string {
  const head = `${group.group}: ΔR² ${group.importanceMean.toFixed(3)} ± ${group.importanceStd.toFixed(3)}`;
  if (group.features.length === 1) return head;
  const byFeature = new Map(result.importances.map((i) => [i.feature, i.importanceMean]));
  const members = group.features
    .map((f) => `  ${describeFeature(f).label}: ${(byFeature.get(f) ?? 0).toFixed(3)} alone`)
    .join('\n');
  return `${head}\n${members}`;
}

/**
 * Plain-language read of a partial-dependence curve's shape. This is the ML
 * equivalent of the hand-written "Optimal roll window"/"Bank-angle penalty"
 * copy in InsightsCards.tsx, generalized to whichever feature the model
 * ranks highest instead of being hard-coded to roll.
 */
/** A label inside a sentence: lower-cased, except a file's own column name
 * (Pitch_Angle, Terminal_Rx_Ebno), which is shown exactly as written. */
function inSentence(label: string): string {
  return label.includes('_') ? label : label.toLowerCase();
}

export function describeFeatureRelationship(label: string, unit: string, pdp: MlPdpPoint[]): string {
  if (pdp.length < 3) return `${label} is a top-ranked driver, but there weren't enough points to characterize its shape.`;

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
    return `${label} peaks in effect around ${pdp[maxIdx].x.toFixed(1)}${unitSuffix}. Predicted signal drops off on both sides of that window.`;
  }

  const firstY = ys[0];
  const lastY = ys[ys.length - 1];
  if (lastY - firstY > range * 0.5) {
    return `Higher ${inSentence(label)} is associated with higher predicted signal, a fairly steady upward trend across its range.`;
  }
  if (firstY - lastY > range * 0.5) {
    return `Higher ${inSentence(label)} is associated with lower predicted signal, a fairly steady downward trend across its range.`;
  }
  return `${label} has a measurable but irregular effect on the signal, with no simple monotonic or peaked trend.`;
}
