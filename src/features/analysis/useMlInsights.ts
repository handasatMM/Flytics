import { useMemo } from 'react';
import { useAircraftStore } from '../aircraft/store';
import { useAnalysisStore } from './store';
import { ANALYSIS_FIELDS, fieldByKey, fieldShown } from '../../lib/analysis/fields';
import { buildInsightsPayload } from '../../lib/ml/insights';
import { createMlStore, useMlRunner } from '../../lib/ml/store';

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

/** The satcom module's one shared model result (see src/lib/ml/store.ts). */
export const useSatcomMlStore = createMlStore();

/**
 * Mounted once in SatelliteCommsApp. Whenever the visible flights or the
 * analysis signal change, it sends the flight-dynamics columns to the ML
 * service (backend/ml) and publishes two things:
 *  - the model's ranking of what drives the signal (Insights section);
 *  - unexplained drops, i.e. stretches where the signal fell well short of
 *    what attitude, geometry and altitude predict (map layer and the
 *    Disconnections tab).
 * Rows are block-sampled and tagged with their flight (src/lib/ml/insights.ts),
 * so large files stay under the proxy's body limit and the fit is scored
 * across flights.
 */
export function SatcomMlRunner(): null {
  const aircraft = useAircraftStore((s) => s.aircraft);
  const order = useAircraftStore((s) => s.order);
  const visible = useAircraftStore((s) => s.visible);
  const signal = useAnalysisStore((s) => s.signal);

  const list = useMemo(
    () => order.map((id) => aircraft[id]).filter((a) => !!a && visible[a.id] !== false),
    [order, aircraft, visible],
  );

  const request = useMemo(() => {
    if (list.length === 0) return null;
    const signalField = fieldByKey(signal)!;
    const flights = list.map((a) => {
      const features: Record<string, Float32Array | Float64Array> = {};
      // Only the fields this platform has (platform2: not the built-in
      // columns its files lack); on platform1, all of them as before.
      for (const key of PREDICTOR_KEYS) {
        const f = fieldByKey(key)!;
        if (fieldShown(f)) features[key] = f.get(a);
      }
      return { features, target: signalField.get(a) };
    });
    return buildInsightsPayload(flights, {
      featureGroups: SATCOM_FEATURE_GROUPS,
      circularFeatures: SATCOM_CIRCULAR_FEATURES,
      events: { higherIsBetter: true }, // Es/No and RSSI: higher is better
    });
  }, [list, signal]);

  const tracks = useMemo(() => {
    const altitude = fieldByKey('altitude')!;
    return list.map((a) => ({
      id: a.id, label: a.label, timeSec: a.raw.timeSec, lat: a.raw.lat, lon: a.raw.lon, altitude: altitude.get(a),
    }));
  }, [list]);

  useMlRunner('/mlapi/satcom/insights', useSatcomMlStore, request, tracks, signal);
  return null;
}
