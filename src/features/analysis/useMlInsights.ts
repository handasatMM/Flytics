import { useEffect, useRef, useState } from 'react';
import type { AircraftDataset } from '../../lib/types';
import { ANALYSIS_FIELDS } from '../../lib/analysis/fields';
import { concatFinite } from '../../lib/analysis/stats';

const SIGNAL_KEYS = new Set(['uavEsNo', 'gdtEsNo', 'gdtRssi']);
const PREDICTOR_KEYS = ANALYSIS_FIELDS.map((f) => f.key).filter((k) => !SIGNAL_KEYS.has(k));

export type MlFeatureImportance = { feature: string; importanceMean: number; importanceStd: number };
export type MlPdpPoint = { x: number; y: number };
export type MlInsightsResult = {
  sampleCount: number;
  rSquared: number | null;
  importances: MlFeatureImportance[];
  partialDependence: Record<string, MlPdpPoint[]>;
};

export type MlInsightsState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; result: MlInsightsResult };

/**
 * POSTs the concatenated flight-dynamics columns + the selected signal to the
 * ML backend's insights endpoint (backend/ml) and returns a ranked,
 * model-backed explanation of what drives that signal — the multivariate
 * counterpart to InsightsCards.tsx's single hard-coded "roll vs. signal"
 * heuristic.
 *
 * Only fetches while `enabled` (the "ML insights (beta)" toggle) is on, so
 * the classical heuristic cards keep working with zero network dependency
 * by default.
 */
export function useMlInsights(
  aircraftList: AircraftDataset[],
  signalKey: 'uavEsNo' | 'gdtEsNo' | 'gdtRssi',
  enabled: boolean,
): MlInsightsState {
  const [state, setState] = useState<MlInsightsState>({ status: 'idle' });
  const reqIdRef = useRef(0);

  useEffect(() => {
    if (!enabled || aircraftList.length === 0) {
      setState({ status: 'idle' });
      return;
    }

    const reqId = ++reqIdRef.current;
    const controller = new AbortController();
    setState({ status: 'loading' });

    const features: Record<string, number[]> = {};
    for (const key of PREDICTOR_KEYS) {
      const field = ANALYSIS_FIELDS.find((f) => f.key === key)!;
      // JSON.stringify already turns NaN/Infinity into `null` (JS spec behavior),
      // matching what the backend's `to_float_array` expects for missing values.
      features[key] = Array.from(concatFinite(aircraftList.map((a) => field.get(a))));
    }
    const signalField = ANALYSIS_FIELDS.find((f) => f.key === signalKey)!;
    const target = Array.from(concatFinite(aircraftList.map((a) => signalField.get(a))));

    fetch('/mlapi/satcom/insights', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ features, target }),
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) throw new Error(`ML backend returned ${res.status}`);
        return res.json() as Promise<MlInsightsResult>;
      })
      .then((result) => {
        if (reqIdRef.current !== reqId) return; // superseded by a newer request
        setState({ status: 'ready', result });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || reqIdRef.current !== reqId) return;
        setState({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      });

    return () => controller.abort();
  }, [aircraftList, signalKey, enabled]);

  return state;
}
