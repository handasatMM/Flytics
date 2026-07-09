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
  // Active metric for the optimal-roll / binning visual. Lets users switch
  // between UAV Es/No (link up) and GDT Es/No (link down) without rebuilding
  // the entire panel.
  signal: 'uavEsNo' | 'gdtEsNo' | 'gdtRssi';
  // Whether to treat all loaded aircraft as one dataset or compare per-aircraft.
  mode: 'fleet' | 'per-aircraft';
  // User-selected X/Y keys for the configurable regression chart. Keys match
  // `AnalysisSeriesDef.key` (core field keys or `extra:<column>`).
  regressionX: string;
  regressionY: string;
  /** Keys included in the Pearson correlation matrix (core + extra:*). */
  correlationMatrixKeys: string[];
};

type Actions = {
  setOpen: (v: boolean) => void;
  setSignal: (s: State['signal']) => void;
  setMode: (m: State['mode']) => void;
  setRegressionX: (k: string) => void;
  setRegressionY: (k: string) => void;
  setCorrelationMatrixKeys: (keys: string[]) => void;
  toggleCorrelationMatrixKey: (key: string, enabled: boolean) => void;
};

export const useAnalysisStore = create<State & Actions>((set) => ({
  open: false,
  signal: 'uavEsNo',
  mode: 'fleet',
  // Sensible defaults for an RF-aware audience: antenna RX elevation is one
  // of the strongest drivers of UAV Es/No, so it's a good first regression.
  regressionX: 'antRxElev',
  regressionY: 'uavEsNo',
  correlationMatrixKeys: [...DEFAULT_CORRELATION_MATRIX_KEYS],
  setOpen: (v) => set({ open: v }),
  setSignal: (signal) => set({ signal }),
  setMode: (mode) => set({ mode }),
  setRegressionX: (regressionX) => set({ regressionX }),
  setRegressionY: (regressionY) => set({ regressionY }),
  setCorrelationMatrixKeys: (keys) => set({ correlationMatrixKeys: [...keys] }),
  toggleCorrelationMatrixKey: (key, enabled) =>
    set((s) => {
      const cur = new Set(s.correlationMatrixKeys);
      if (enabled) cur.add(key);
      else cur.delete(key);
      return { correlationMatrixKeys: [...cur] };
    }),
}));
