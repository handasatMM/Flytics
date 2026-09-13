import { create } from 'zustand';
import { DEFAULT_CORRELATION_MATRIX_KEYS } from '../../lib/analysis/fields';

/**
 * Tiny UI store for the Analysis panel — forked from the base app's
 * features/analysis/store.ts. No `signal`/`mlInsightsEnabled` fields: this
 * module has no continuous link-quality metric to optimize against (no
 * Es/No-style signal), and there's no /mlapi/groundcom/* backend endpoint to
 * opt into yet — the ML insights card is skipped entirely rather than
 * pointed at a route that doesn't exist.
 */

type State = {
  open: boolean;
  relationshipX: string;
  relationshipY: string;
  relationshipBinCount: number;
  correlationMatrixKeys: string[];
};

type Actions = {
  setOpen: (v: boolean) => void;
  setRelationshipX: (k: string) => void;
  setRelationshipY: (k: string) => void;
  setRelationshipBinCount: (n: number) => void;
  setCorrelationMatrixKeys: (keys: string[]) => void;
  toggleCorrelationMatrixKey: (key: string, enabled: boolean) => void;
};

export const useGroundComAnalysisStore = create<State & Actions>((set) => ({
  open: false,
  // The most immediately interesting pairing for this module: does the
  // aircraft's own roll correlate with how far its commanded antenna angle
  // drifts from the tower's measured one.
  relationshipX: 'roll',
  relationshipY: 'elevationDeltaDeg',
  relationshipBinCount: 30,
  correlationMatrixKeys: [...DEFAULT_CORRELATION_MATRIX_KEYS],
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
}));
