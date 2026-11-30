import { useMemo } from 'react';
import type { AircraftDataset } from '../../lib/types';
import { ANALYSIS_FIELDS } from '../../lib/analysis/fields';
import { buildInsightsPayload, useMlInsightsQuery, type MlInsightsState } from '../../lib/ml/insights';

export type {
  MlFeatureImportance,
  MlGroupImportance,
  MlInsightsResult,
  MlInsightsState,
  MlPdpPoint,
} from '../../lib/ml/insights';

const SIGNAL_KEYS = new Set(['uavEsNo', 'gdtEsNo', 'gdtRssi']);
const PREDICTOR_KEYS = ANALYSIS_FIELDS.map((f) => f.key).filter((k) => !SIGNAL_KEYS.has(k));

/**
 * Correlated predictors are scored as groups (shuffled together). Otherwise
 * they split credit, e.g. three altitude sources, or the RX/TX elevations
 * that move together. `satAngle` stays separate from attitude: its own score
 * reads as "what the roll-adjusted geometry adds beyond raw attitude".
 */
export const SATCOM_FEATURE_GROUPS: Record<string, string[]> = {
  Attitude: ['roll', 'pitch', 'turnRate'],
  Heading: ['heading'],
  'Sat geometry': ['satAngle'],
  Altitude: ['baroAlt', 'gpsAlt', 'altitude'],
  'Antenna pointing': ['antRxElev', 'antTxElev', 'antMechAzimuth'],
};

/** Angles in degrees: 359° and 0° are neighbours (expanded to sin/cos server-side). */
export const SATCOM_CIRCULAR_FEATURES: Record<string, number> = { heading: 360, antMechAzimuth: 360 };

/**
 * Sends the flight-dynamics columns and the selected signal to the ML
 * backend's insights endpoint (backend/ml). It returns a ranked, model-backed
 * explanation of what drives that signal: the multivariate counterpart to
 * InsightsCards.tsx's single hard-coded "roll vs. signal" heuristic.
 *
 * Rows are block-sampled and tagged with their flight (src/lib/ml/insights.ts),
 * so large files stay under the proxy's body limit and the fit is scored
 * across flights.
 *
 * Fetches only while `enabled` (the "ML insights (beta)" toggle) is on, so
 * by default the classical heuristic cards work with no network dependency.
 */
export function useMlInsights(
  aircraftList: AircraftDataset[],
  signalKey: 'uavEsNo' | 'gdtEsNo' | 'gdtRssi',
  enabled: boolean,
): MlInsightsState {
  const request = useMemo(() => {
    if (!enabled || aircraftList.length === 0) return null;
    const signalField = ANALYSIS_FIELDS.find((f) => f.key === signalKey)!;
    const flights = aircraftList.map((a) => {
      const features: Record<string, Float32Array | Float64Array> = {};
      for (const key of PREDICTOR_KEYS) {
        features[key] = ANALYSIS_FIELDS.find((f) => f.key === key)!.get(a);
      }
      return { features, target: signalField.get(a) };
    });
    return buildInsightsPayload(flights, {
      featureGroups: SATCOM_FEATURE_GROUPS,
      circularFeatures: SATCOM_CIRCULAR_FEATURES,
    });
  }, [aircraftList, signalKey, enabled]);

  return useMlInsightsQuery('/mlapi/satcom/insights', request);
}
