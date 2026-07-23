import { create } from 'zustand';

/**
 * Tiny UI store for the Analysis panel.
 *
 * Kept separate from aircraft + sim stores so opening/closing the panel doesn't
 * trigger re-renders on the map, 3D scene, or playback toolbar.
 */

import { DEFAULT_CORRELATION_MATRIX_KEYS } from '../../lib/analysis/fields';

type State = {
  open: boolean;
  // Active metric for the insight cards. Lets users switch between UAV Es/No
  // (link up) and GDT Es/No (link down) without rebuilding the whole panel.
  signal: 'uavEsNo' | 'gdtEsNo' | 'gdtRssi';
  // User-selected X/Y keys for the relationship explorer. Keys match
  // `AnalysisSeriesDef.key` (core field keys or `extra:<column>`).
  relationshipX: string;
  relationshipY: string;
  /** Bin count for the relationship explorer's binned stats / density grid. */
  relationshipBinCount: number;
  /** Keys included in the Pearson correlation matrix (core + extra:*). */
  correlationMatrixKeys: string[];
  /** "ML insights (beta)" toggle — off by default so the panel has zero network
   * dependency until a user opts in; the classical heuristic cards always work. */
  mlInsightsEnabled: boolean;
};

type Actions = {
  setOpen: (v: boolean) => void;
  setSignal: (s: State['signal']) => void;
  setRelationshipX: (k: string) => void;
  setRelationshipY: (k: string) => void;
  setRelationshipBinCount: (n: number) => void;
  setCorrelationMatrixKeys: (keys: string[]) => void;
  toggleCorrelationMatrixKey: (key: string, enabled: boolean) => void;
  setMlInsightsEnabled: (v: boolean) => void;
};

export const useAnalysisStore = create<State & Actions>((set) => ({
  open: false,
  signal: 'uavEsNo',
  // Sensible defaults for an RF-aware audience: antenna RX elevation is one
  // of the strongest drivers of UAV Es/No, so it's a good first relationship.
  relationshipX: 'antRxElev',
  relationshipY: 'uavEsNo',
  relationshipBinCount: 30,
  correlationMatrixKeys: [...DEFAULT_CORRELATION_MATRIX_KEYS],
  mlInsightsEnabled: false,
  setOpen: (v) => set({ open: v }),
  setSignal: (signal) => set({ signal }),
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
  setMlInsightsEnabled: (v) => set({ mlInsightsEnabled: v }),
}));
