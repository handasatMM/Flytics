import { useCallback } from 'react';
import { useSupernovaAnalysisStore } from '../../features/analysis/store';
import { SUPERNOVA_ML_FEATURES, SUPERNOVA_SIGNALS, useSupernovaMlStore } from '../../features/analysis/useMlInsights';
import { MlInsightsView } from '../../../components/analysis/MlInsightsView';
import { UnexplainedDropsSummary } from '../../../components/analysis/UnexplainedDrops';

/**
 * The model-based part of supernova's Insights section. The model runs
 * automatically (SupernovaMlRunner, mounted in SupernovaApp) on every
 * visible tail. It ranks what drives the selected link metric across
 * altitude, speed and climb, course and GNSS quality, and flags unexplained
 * drops. The rule-based checks under it work even without the ML service.
 */
export function MlInsightsBlock({ onOpenDisconnections }: { onOpenDisconnections?: () => void }) {
  const state = useSupernovaMlStore((s) => s.state);
  const events = useSupernovaMlStore((s) => s.events);
  const signal = useSupernovaAnalysisStore((s) => s.signal);
  const includeObstructions = useSupernovaAnalysisStore((s) => s.mlIncludeObstructions);
  const setIncludeObstructions = useSupernovaAnalysisStore((s) => s.setMlIncludeObstructions);

  const describeFeature = useCallback(
    (key: string) => SUPERNOVA_ML_FEATURES[key] ?? { label: key, unit: '' },
    [],
  );

  return (
    <MlInsightsView
      state={state}
      signalLabel={SUPERNOVA_SIGNALS[signal].label.toLowerCase()}
      describeFeature={describeFeature}
      controls={
        <label
          className="ml-insights-toggle"
          title="Obstructions are largely a symptom of the link rather than an external cause. Included, they dominate the ranking and explain away obstruction-driven drops, so the drops left over are the ones obstructions don't account for."
        >
          <input type="checkbox" checked={includeObstructions} onChange={(e) => setIncludeObstructions(e.target.checked)} />
          <span>Include obstructions</span>
        </label>
      }
      summary={(
        <UnexplainedDropsSummary
          state={state}
          events={events}
          signal={{ ...SUPERNOVA_SIGNALS[signal], label: SUPERNOVA_SIGNALS[signal].label.toLowerCase() }}
          onOpen={onOpenDisconnections}
        />
      )}
    />
  );
}
