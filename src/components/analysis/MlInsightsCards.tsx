import { useCallback } from 'react';
import type { AircraftDataset } from '../../lib/types';
import { fieldByKey } from '../../lib/analysis/fields';
import { useAnalysisStore } from '../../features/analysis/store';
import { useMlInsights } from '../../features/analysis/useMlInsights';
import { MlInsightsView } from './MlInsightsView';

type Props = { aircraftList: AircraftDataset[] };

/**
 * Multivariate counterpart to InsightsCards.tsx. Instead of a single
 * hard-coded "roll vs. signal" heuristic, it trains a model (backend/ml) on
 * every candidate flight-dynamics column and ranks the groups that actually
 * drive the selected signal. Off by default (see mlInsightsEnabled in the
 * analysis store), so the panel has no network dependency unless a user opts
 * in, and the classical heuristic cards above keep working even if this
 * call fails.
 */
export function MlInsightsCards({ aircraftList }: Props) {
  const signal = useAnalysisStore((s) => s.signal);
  const enabled = useAnalysisStore((s) => s.mlInsightsEnabled);
  const setEnabled = useAnalysisStore((s) => s.setMlInsightsEnabled);
  const state = useMlInsights(aircraftList, signal, enabled);

  const describeFeature = useCallback((key: string) => {
    const field = fieldByKey(key);
    return { label: field?.label ?? key, unit: field?.unit ?? '' };
  }, []);

  const signalLabel = fieldByKey(signal)?.label ?? signal;

  return (
    <MlInsightsView
      state={state}
      enabled={enabled}
      onToggle={setEnabled}
      signalLabel={signalLabel}
      describeFeature={describeFeature}
      intro={
        <>
          Trains a multivariate model (backend/ml) on the attitude, geometry, altitude and antenna
          columns and ranks which ones actually drive {signalLabel}. It's a broader, learned
          alternative to the roll-only heuristic above. With two or more flights loaded, the fit is
          scored on flights the model never saw. Opt in to run it.
        </>
      }
    />
  );
}
