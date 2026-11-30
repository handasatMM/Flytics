import { create } from 'zustand';

/**
 * Tiny UI store for Supernova's Analysis panel — mirrors the satellite-comms
 * app's `features/analysis/store.ts`, kept as a separate store so opening the
 * panel doesn't re-render the map/3D/playback surfaces.
 */

const DEFAULT_CORRELATION_MATRIX_KEYS = [
  'downloadMbps', 'uploadMbps', 'latencyMs', 'pingDropRate',
  'signalQuality', 'altitude', 'horizontalSpeedKmh', 'gpsSatellitesCount',
];

type State = {
  open: boolean;
  relationshipX: string;
  relationshipY: string;
  relationshipBinCount: number;
  correlationMatrixKeys: string[];
  /** Active metric for InsightsCards / SignalQualityBinsChart. */
  signal: 'signalQuality' | 'downloadMbps' | 'latencyMs';
  /** X/Y for RegressionChart's user-configurable OLS fit. */
  regressionX: string;
  regressionY: string;
  /** "ML insights (beta)" toggle. Off by default, like satcom's, so the panel
   * has no network dependency until a user opts in. */
  mlInsightsEnabled: boolean;
  /** Whether `obstructions` is offered to the model as a predictor. Off by
   * default: it is largely a symptom of the link rather than an external
   * cause, and it tends to dominate the ranking when included. */
  mlIncludeObstructions: boolean;
};

type Actions = {
  setOpen: (v: boolean) => void;
  setRelationshipX: (k: string) => void;
  setRelationshipY: (k: string) => void;
  setRelationshipBinCount: (n: number) => void;
  setCorrelationMatrixKeys: (keys: string[]) => void;
  toggleCorrelationMatrixKey: (key: string, enabled: boolean) => void;
  setSignal: (s: State['signal']) => void;
  setRegressionX: (k: string) => void;
  setRegressionY: (k: string) => void;
  setMlInsightsEnabled: (v: boolean) => void;
  setMlIncludeObstructions: (v: boolean) => void;
};

export const useSupernovaAnalysisStore = create<State & Actions>((set) => ({
  open: false,
  relationshipX: 'latencyMs',
  relationshipY: 'signalQuality',
  relationshipBinCount: 30,
  correlationMatrixKeys: [...DEFAULT_CORRELATION_MATRIX_KEYS],
  signal: 'signalQuality',
  regressionX: 'obstructions',
  regressionY: 'signalQuality',
  mlInsightsEnabled: false,
  mlIncludeObstructions: false,
  setOpen: (v) => set({ open: v }),
  setRelationshipX: (relationshipX) => set({ relationshipX }),
  setRelationshipY: (relationshipY) => set({ relationshipY }),
  setRelationshipBinCount: (relationshipBinCount) => set({ relationshipBinCount }),
  setCorrelationMatrixKeys: (keys) => set({ correlationMatrixKeys: [...keys] }),
  toggleCorrelationMatrixKey: (key, enabled) =>
    set((s) => {
      const cur = new Set(s.correlationMatrixKeys);
      if (enabled) cur.add(key);
      else cur.delete(key);
      return { correlationMatrixKeys: [...cur] };
    }),
  setSignal: (signal) => set({ signal }),
  setRegressionX: (regressionX) => set({ regressionX }),
  setRegressionY: (regressionY) => set({ regressionY }),
  setMlInsightsEnabled: (mlInsightsEnabled) => set({ mlInsightsEnabled }),
  setMlIncludeObstructions: (mlIncludeObstructions) => set({ mlIncludeObstructions }),
}));

export { DEFAULT_CORRELATION_MATRIX_KEYS };
