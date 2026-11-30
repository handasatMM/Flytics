import { useMemo } from 'react';
import type { SupernovaDataset } from '../../lib/types';
import { isAbsoluteEpochSeconds } from '../../../lib/geo/time';
import { buildInsightsPayload, useMlInsightsQuery, type MlInsightsState } from '../../../lib/ml/insights';

export type SupernovaMlSignal = 'signalQuality' | 'downloadMbps' | 'latencyMs';

/**
 * Candidate predictors for supernova's link metrics. These are the platform
 * and environment columns only: the other link metrics (latency, download,
 * ping drop, …) are outcomes of the same link, not causes, so they stay out.
 * The schema has no attitude, so course and climb angle are the derived
 * course-over-ground and climb angle.
 */
export const SUPERNOVA_ML_FEATURES: Record<string, { label: string; unit: string }> = {
  altitude: { label: 'Altitude', unit: '' },
  horizontalSpeedKmh: { label: 'Horizontal speed', unit: 'km/h' },
  verticalSpeedKmh: { label: 'Vertical speed', unit: 'km/h' },
  climbAngle: { label: 'Climb angle', unit: 'deg' },
  course: { label: 'Course', unit: 'deg' },
  gpsSatellitesCount: { label: 'GPS satellites', unit: '' },
  sigmaM: { label: 'Sigma', unit: 'm' },
  hourOfDay: { label: 'Time of day', unit: 'h' },
  obstructions: { label: 'Obstructions', unit: '' },
};

/** Correlated predictors are scored together; climb angle is derived from the two speeds. */
export const SUPERNOVA_FEATURE_GROUPS: Record<string, string[]> = {
  Altitude: ['altitude'],
  'Speed & climb': ['horizontalSpeedKmh', 'verticalSpeedKmh', 'climbAngle'],
  Course: ['course'],
  'GNSS quality': ['gpsSatellitesCount', 'sigmaM'],
  'Time of day': ['hourOfDay'],
  Obstructions: ['obstructions'],
};

export const SUPERNOVA_CIRCULAR_FEATURES: Record<string, number> = { course: 360, hourOfDay: 24 };

/**
 * Local clock hour (0–24) per row. Absolute timestamps are parsed as local
 * wall-clock time (src/lib/geo/time.ts), so one UTC offset taken at the
 * first absolute sample recovers the logged clock. A DST change inside a
 * recording shifts the rest of that recording by an hour, which this
 * feature tolerates. Files with only elapsed time come back all-NaN, and the
 * backend drops the column.
 */
function localHourOfDay(timeSec: Float64Array): Float32Array {
  const out = new Float32Array(timeSec.length).fill(NaN);
  let ref = NaN;
  for (let i = 0; i < timeSec.length; i++) {
    if (isAbsoluteEpochSeconds(timeSec[i])) { ref = timeSec[i]; break; }
  }
  if (!Number.isFinite(ref)) return out;
  const offsetSec = -new Date(ref * 1000).getTimezoneOffset() * 60;
  for (let i = 0; i < timeSec.length; i++) {
    const t = timeSec[i];
    if (!isAbsoluteEpochSeconds(t)) continue;
    const secOfDay = (((t + offsetSec) % 86400) + 86400) % 86400;
    out[i] = secOfDay / 3600;
  }
  return out;
}

function signalColumn(a: SupernovaDataset, signal: SupernovaMlSignal): Float32Array {
  if (signal === 'downloadMbps') return a.raw.downloadMbps;
  if (signal === 'latencyMs') return a.raw.latencyMs;
  return a.raw.signalQuality;
}

/**
 * Supernova's "ML insights (beta)": the same backend model as satcom's
 * (POST /mlapi/supernova/insights), explaining the selected link metric
 * from altitude, speed and climb, course, GNSS quality and time of day.
 * Rows are block-sampled and tagged per tail, so with two or more tails
 * loaded the fit is scored across tails.
 */
export function useSupernovaMlInsights(
  aircraftList: SupernovaDataset[],
  signal: SupernovaMlSignal,
  enabled: boolean,
  includeObstructions: boolean,
): MlInsightsState {
  const request = useMemo(() => {
    if (!enabled || aircraftList.length === 0) return null;
    const flights = aircraftList.map((a) => {
      const features: Record<string, ArrayLike<number>> = {
        altitude: a.raw.altitude,
        horizontalSpeedKmh: a.raw.horizontalSpeedKmh,
        verticalSpeedKmh: a.raw.verticalSpeedKmh,
        climbAngle: a.derived.pitchDeg,
        course: a.derived.headingDeg,
        gpsSatellitesCount: a.raw.gpsSatellitesCount,
        sigmaM: a.raw.sigmaM,
        hourOfDay: localHourOfDay(a.raw.timeSec),
      };
      if (includeObstructions) features.obstructions = a.raw.obstructions;
      return { features, target: signalColumn(a, signal) };
    });
    return buildInsightsPayload(flights, {
      featureGroups: SUPERNOVA_FEATURE_GROUPS,
      circularFeatures: SUPERNOVA_CIRCULAR_FEATURES,
    });
  }, [aircraftList, signal, enabled, includeObstructions]);

  return useMlInsightsQuery('/mlapi/supernova/insights', request);
}
