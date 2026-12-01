import { useCallback } from 'react';
import { fieldByKey } from '../../lib/analysis/fields';
import { useAnalysisStore } from '../../features/analysis/store';
import { useSatcomMlStore } from '../../features/analysis/useMlInsights';
import { MlInsightsView } from './MlInsightsView';
import { UnexplainedDropsSummary } from './UnexplainedDrops';

/**
 * The model-based part of satcom's Insights section. The model runs
 * automatically (SatcomMlRunner, mounted in SatelliteCommsApp) on every
 * visible flight: no opt-in. It ranks what drives the selected signal across
 * attitude, satellite geometry, altitude and antenna pointing, and flags
 * unexplained drops. If the ML service is unavailable, only this block says
 * so; the rule-based checks under it work regardless.
 */
export function MlInsightsBlock({ onOpenDisconnections }: { onOpenDisconnections?: () => void }) {
  const state = useSatcomMlStore((s) => s.state);
  const events = useSatcomMlStore((s) => s.events);
  const signal = useAnalysisStore((s) => s.signal);

  const describeFeature = useCallback((key: string) => {
    const field = fieldByKey(key);
    return { label: field?.label ?? key, unit: field?.unit ?? '' };
  }, []);

  const field = fieldByKey(signal);
  const signalInfo = { label: field?.label ?? signal, unit: field?.unit ?? '', higherIsBetter: true };

  return (
    <MlInsightsView
      state={state}
      signalLabel={signalInfo.label}
      describeFeature={describeFeature}
      summary={<UnexplainedDropsSummary state={state} events={events} signal={signalInfo} onOpen={onOpenDisconnections} />}
    />
  );
}
