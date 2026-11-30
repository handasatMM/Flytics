import { useCallback } from 'react';
import type { SupernovaDataset } from '../../lib/types';
import { useSupernovaAnalysisStore } from '../../features/analysis/store';
import { SUPERNOVA_ML_FEATURES, useSupernovaMlInsights } from '../../features/analysis/useMlInsights';
import { MlInsightsView } from '../../../components/analysis/MlInsightsView';

type Props = { aircraftList: SupernovaDataset[] };

const SIGNAL_LABELS = {
  signalQuality: 'signal quality',
  downloadMbps: 'download',
  latencyMs: 'latency',
} as const;

/**
 * Multivariate counterpart to supernova's InsightsCards.tsx. Its altitude
 * bands and obstruction correlation look at one factor at a time; this model
 * looks at all of them together, using the shared ML insights view and
 * backend model from satcom.
 */
export function MlInsightsCards({ aircraftList }: Props) {
  const signal = useSupernovaAnalysisStore((s) => s.signal);
  const enabled = useSupernovaAnalysisStore((s) => s.mlInsightsEnabled);
  const setEnabled = useSupernovaAnalysisStore((s) => s.setMlInsightsEnabled);
  const includeObstructions = useSupernovaAnalysisStore((s) => s.mlIncludeObstructions);
  const setIncludeObstructions = useSupernovaAnalysisStore((s) => s.setMlIncludeObstructions);

  const state = useSupernovaMlInsights(aircraftList, signal, enabled, includeObstructions);

  const describeFeature = useCallback(
    (key: string) => SUPERNOVA_ML_FEATURES[key] ?? { label: key, unit: '' },
    [],
  );

  return (
    <MlInsightsView
      state={state}
      enabled={enabled}
      onToggle={setEnabled}
      signalLabel={SIGNAL_LABELS[signal]}
      describeFeature={describeFeature}
      controls={
        enabled && (
          <label
            className="ml-insights-toggle"
            title="Obstructions are largely a symptom of the link rather than an external cause. Included, they tend to dominate the ranking; compare with and without."
          >
            <input
              type="checkbox"
              checked={includeObstructions}
              onChange={(e) => setIncludeObstructions(e.target.checked)}
            />
            <span>Include obstructions</span>
          </label>
        )
      }
      intro={
        <>
          Trains a multivariate model (backend/ml) on altitude, speed and climb, course, GNSS quality and
          time of day, and ranks which ones actually drive {SIGNAL_LABELS[signal]}. With two or more
          tails loaded, the fit is scored on tails the model never saw. Opt in to run it.
        </>
      }
    />
  );
}
