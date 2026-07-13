import { useEffect, useState } from 'react';
import { useAircraftStore } from '../aircraft/store';
import { useSimStore } from './store';
import { lerpPosition, sampleAngle, sampleScalar } from '../../lib/math/interpolate';

export type LiveExtraValue =
  | { kind: 'numeric'; label: string; value: number }
  | { kind: 'string'; label: string; value: string };

export type LiveSample = {
  t: number;
  i: number;
  lat: number;
  lon: number;
  baroAlt: number;
  gpsAlt: number;
  selectedAltFt: number;
  roll: number;
  pitch: number;
  heading: number;
  antMechAzimuth: number;
  antRxElevation: number;
  antTxElevation: number;
  uavEsNo: number;
  gdtEsNo: number;
  gdtRssi: number;
  inboundDataRate: string;
  satAngleDeg: number;
  headingRateDegPerSec: number;
  inRange: boolean;
  // Extras: one entry per user-kept extra column, preserving original header as key
  extras: Record<string, LiveExtraValue>;
};

/**
 * Returns the interpolated telemetry snapshot for `aircraftId` at the current sim time.
 * Updates at ~15 Hz to keep React reconciliation cost bounded for panels showing many
 * fields. For smooth visual animation (map icons, 3D), subscribe to the sim clock
 * imperatively via getState() inside requestAnimationFrame instead.
 */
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
        const a = useAircraftStore.getState().aircraft[aircraftId];
        const sim = useSimStore.getState();
        if (!a) { setSample(null); }
        else {
          // sim.timeSec is elapsed since a shared playback origin, not this
          // aircraft's own absolute time — anchor it to this flight's own start
          // so flights recorded on different days still play back together.
          const t = a.raw.timeSec[0] + sim.timeSec;
          const t0 = a.raw.timeSec[0];
          const t1 = a.raw.timeSec[a.raw.timeSec.length - 1];
          const inRange = t >= t0 && t <= t1;
          const { i, alpha } = lerpPosition(a.raw.timeSec, t);

          // Sample extras at the same interpolation index
          const extras: Record<string, LiveExtraValue> = {};
          for (const [col, ex] of Object.entries(a.raw.extras)) {
            if (ex.kind === 'numeric') {
              extras[col] = {
                kind: 'numeric',
                label: ex.label,
                value: sampleScalar(ex.values, i, alpha),
              };
            } else {
              extras[col] = {
                kind: 'string',
                label: ex.label,
                value: ex.values[i] ?? '',
              };
            }
          }

          setSample({
            t,
            i,
            lat: sampleScalar(a.raw.lat, i, alpha),
            lon: sampleScalar(a.raw.lon, i, alpha),
            baroAlt: sampleScalar(a.raw.baroAlt, i, alpha),
            gpsAlt: sampleScalar(a.raw.gpsAlt, i, alpha),
            selectedAltFt: sampleScalar(a.derived.selectedAltFt, i, alpha),
            roll: sampleScalar(a.raw.roll, i, alpha),
            pitch: sampleScalar(a.raw.pitch, i, alpha),
            heading: sampleAngle(a.raw.heading, i, alpha),
            antMechAzimuth: sampleScalar(a.raw.antMechAzimuth, i, alpha),
            antRxElevation: sampleScalar(a.raw.antRxElevation, i, alpha),
            antTxElevation: sampleScalar(a.raw.antTxElevation, i, alpha),
            uavEsNo: sampleScalar(a.raw.uavEsNo, i, alpha),
            gdtEsNo: sampleScalar(a.raw.gdtEsNo, i, alpha),
            gdtRssi: sampleScalar(a.raw.gdtRssi, i, alpha),
            inboundDataRate: a.raw.inboundDataRate[i] ?? '',
            satAngleDeg: sampleScalar(a.derived.satAngleDeg, i, alpha),
            headingRateDegPerSec: sampleScalar(a.derived.headingRateDegPerSec, i, alpha),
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
