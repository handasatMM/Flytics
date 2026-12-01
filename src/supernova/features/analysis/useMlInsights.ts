import { useMemo } from 'react';
import { useSupernovaStore } from '../aircraft/store';
import { useSupernovaAnalysisStore } from './store';
import type { SupernovaDataset } from '../../lib/types';
import { buildInsightsPayload } from '../../../lib/ml/insights';
import { createMlStore, useMlRunner } from '../../../lib/ml/store';

export type SupernovaMlSignal = 'signalQuality' | 'downloadMbps' | 'latencyMs';

/**
 * Candidate predictors for supernova's link metrics. These are the platform
 * and environment columns only: the other link metrics (latency, download,
 * ping drop, …) are outcomes of the same link, not causes, so they stay out.
 * The schema has no attitude, so course and climb angle are the derived
 * course-over-ground and climb angle.
 *
 * Time of day is deliberately not a predictor. Tails flying the same mission
 * timeline cross the same places at the same clock times, so time of day
 * stands in for location. That makes the ranking misleading, and it
 * "explains away" exactly the drops this model is meant to flag. On the demo
 * fleet it hid all six obstructed passes. The cost: real hour-of-day
 * congestion effects on download and latency aren't modelled.
 */
export const SUPERNOVA_ML_FEATURES: Record<string, { label: string; unit: string }> = {
  altitude: { label: 'Altitude', unit: '' },
  horizontalSpeedKmh: { label: 'Horizontal speed', unit: 'km/h' },
  verticalSpeedKmh: { label: 'Vertical speed', unit: 'km/h' },
  climbAngle: { label: 'Climb angle', unit: 'deg' },
  course: { label: 'Course', unit: 'deg' },
  gpsSatellitesCount: { label: 'GPS satellites', unit: '' },
  sigmaM: { label: 'Sigma', unit: 'm' },
  obstructions: { label: 'Obstructions', unit: '' },
};

/** Correlated predictors are scored together; climb angle is derived from the two speeds. */
export const SUPERNOVA_FEATURE_GROUPS: Record<string, string[]> = {
  Altitude: ['altitude'],
  'Speed & climb': ['horizontalSpeedKmh', 'verticalSpeedKmh', 'climbAngle'],
  Course: ['course'],
  'GNSS quality': ['gpsSatellitesCount', 'sigmaM'],
  Obstructions: ['obstructions'],
};

export const SUPERNOVA_CIRCULAR_FEATURES: Record<string, number> = { course: 360 };

export const SUPERNOVA_SIGNALS: Record<SupernovaMlSignal, { label: string; unit: string; higherIsBetter: boolean }> = {
  signalQuality: { label: 'Signal quality', unit: '%', higherIsBetter: true },
  downloadMbps: { label: 'Download', unit: 'Mbps', higherIsBetter: true },
  latencyMs: { label: 'Latency', unit: 'ms', higherIsBetter: false },
};

function signalColumn(a: SupernovaDataset, signal: SupernovaMlSignal): Float32Array {
  if (signal === 'downloadMbps') return a.raw.downloadMbps;
  if (signal === 'latencyMs') return a.raw.latencyMs;
  return a.raw.signalQuality;
}

/** The supernova module's one shared model result (see src/lib/ml/store.ts). */
export const useSupernovaMlStore = createMlStore();

/**
 * Mounted once in SupernovaApp. The same backend model as satcom's
 * (POST /mlapi/supernova/insights) explains the selected link metric from
 * altitude, speed and climb, course and GNSS quality, plus obstructions if
 * the user includes them. It also flags unexplained drops: stretches where
 * the metric is well worse than those inputs predict. Rows are tagged per
 * tail, so with two or more tails loaded everything is scored across tails.
 */
export function SupernovaMlRunner(): null {
  const aircraft = useSupernovaStore((s) => s.aircraft);
  const order = useSupernovaStore((s) => s.order);
  const visible = useSupernovaStore((s) => s.visible);
  const signal = useSupernovaAnalysisStore((s) => s.signal);
  const includeObstructions = useSupernovaAnalysisStore((s) => s.mlIncludeObstructions);

  const list = useMemo(
    () => order.map((id) => aircraft[id]).filter((a) => !!a && visible[a.id] !== false),
    [order, aircraft, visible],
  );

  const request = useMemo(() => {
    if (list.length === 0) return null;
    const flights = list.map((a) => {
      const features: Record<string, ArrayLike<number>> = {
        altitude: a.raw.altitude,
        horizontalSpeedKmh: a.raw.horizontalSpeedKmh,
        verticalSpeedKmh: a.raw.verticalSpeedKmh,
        climbAngle: a.derived.pitchDeg,
        course: a.derived.headingDeg,
        gpsSatellitesCount: a.raw.gpsSatellitesCount,
        sigmaM: a.raw.sigmaM,
      };
      if (includeObstructions) features.obstructions = a.raw.obstructions;
      return { features, target: signalColumn(a, signal) };
    });
    return buildInsightsPayload(flights, {
      featureGroups: SUPERNOVA_FEATURE_GROUPS,
      circularFeatures: SUPERNOVA_CIRCULAR_FEATURES,
      events: { higherIsBetter: SUPERNOVA_SIGNALS[signal].higherIsBetter },
    });
  }, [list, signal, includeObstructions]);

  const tracks = useMemo(
    () => list.map((a) => ({
      id: a.id, label: a.label, timeSec: a.raw.timeSec, lat: a.raw.lat, lon: a.raw.lon, altitude: a.raw.altitude,
    })),
    [list],
  );

  useMlRunner('/mlapi/supernova/insights', useSupernovaMlStore, request, tracks, signal);
  return null;
}
