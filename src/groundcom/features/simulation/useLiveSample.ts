import { useEffect, useState } from 'react';
import { useGroundComStore, getAircraftWindowBounds } from '../aircraft/store';
import { lerpPosition, sampleAngle, sampleScalar } from '../../../lib/math/interpolate';

export type LiveExtraValue =
  | { kind: 'numeric'; label: string; value: number }
  | { kind: 'string'; label: string; value: string };

export type LiveSample = {
  t: number;
  i: number;
  lat: number;
  lon: number;
  altitude: number;
  roll: number;
  pitch: number;
  heading: number;
  gndStationCmd: string;
  antSelectInd: string;
  gndAntennaElevation: number;
  gndAntennaAzimuth: number;
  adtAntennaElevationCmd: number;
  adtAntennaAzimuthInd: number;
  /** Analog of the base app's satAngleDeg — see GroundComDerivedColumns. */
  headingRateDegPerSec: number;
  elevationDeltaDeg: number;
  azimuthDeltaDeg: number;
  inRange: boolean;
  extras: Record<string, LiveExtraValue>;
};

/** Forked from the base app's useLiveSample.ts against this module's own
 * store/schema — see there for the ~15Hz sampling-rate rationale. */
export function useLiveSample(aircraftId: string | null, hz = 15): LiveSample | null {
  const [sample, setSample] = useState<LiveSample | null>(null);

  useEffect(() => {
    if (!aircraftId) { setSample(null); return; }
    const interval = 1000 / hz;
    let last = 0;
    let raf = 0;
    const tick = (now: number) => {
      if (now - last >= interval) {
        last = now;
        const acStore = useGroundComStore.getState();
        const a = acStore.aircraft[aircraftId];
        if (!a) { setSample(null); }
        else {
          const t0 = a.raw.timeSec[0];
          const t1 = a.raw.timeSec[a.raw.timeSec.length - 1];
          const elapsed = acStore.playbackSec[aircraftId] ?? 0;
          const t = t0 + elapsed;
          const [wStart, wEnd] = getAircraftWindowBounds(aircraftId, t1 - t0);
          const inRange = elapsed >= wStart && elapsed <= wEnd;
          const { i, alpha } = lerpPosition(a.raw.timeSec, t);

          const extras: Record<string, LiveExtraValue> = {};
          for (const [col, ex] of Object.entries(a.raw.extras)) {
            if (ex.kind === 'numeric') {
              extras[col] = { kind: 'numeric', label: ex.label, value: sampleScalar(ex.values, i, alpha) };
            } else {
              extras[col] = { kind: 'string', label: ex.label, value: ex.values[i] ?? '' };
            }
          }

          setSample({
            t,
            i,
            lat: sampleScalar(a.raw.lat, i, alpha),
            lon: sampleScalar(a.raw.lon, i, alpha),
            altitude: sampleScalar(a.raw.altitude, i, alpha),
            roll: sampleScalar(a.raw.roll, i, alpha),
            pitch: sampleScalar(a.raw.pitch, i, alpha),
            heading: sampleAngle(a.raw.heading, i, alpha),
            gndStationCmd: a.raw.gndStationCmd[i] ?? '',
            antSelectInd: a.raw.antSelectInd[i] ?? '',
            gndAntennaElevation: sampleScalar(a.raw.gndAntennaElevation, i, alpha),
            gndAntennaAzimuth: sampleAngle(a.raw.gndAntennaAzimuth, i, alpha),
            adtAntennaElevationCmd: sampleScalar(a.raw.adtAntennaElevationCmd, i, alpha),
            adtAntennaAzimuthInd: sampleAngle(a.raw.adtAntennaAzimuthInd, i, alpha),
            headingRateDegPerSec: sampleScalar(a.derived.headingRateDegPerSec, i, alpha),
            elevationDeltaDeg: sampleScalar(a.derived.elevationDeltaDeg, i, alpha),
            azimuthDeltaDeg: sampleScalar(a.derived.azimuthDeltaDeg, i, alpha),
            inRange,
            extras,
          });
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [aircraftId, hz]);

  return sample;
}
