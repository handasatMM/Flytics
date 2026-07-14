import { useEffect, useState } from 'react';
import { useSupernovaStore, getSupernovaWindowBounds } from '../aircraft/store';
import { lerpPosition, sampleScalar } from '../../../lib/math/interpolate';

export type LiveExtraValue =
  | { kind: 'numeric'; label: string; value: number }
  | { kind: 'string'; label: string; value: string };

export type LiveSample = {
  t: number;
  i: number;
  lat: number;
  lon: number;
  terminalId: string;
  downloadMbps: number;
  uploadMbps: number;
  latencyMs: number;
  pingDropRate: number;
  signalQuality: number;
  uptimeSec: number;
  obstructions: number;
  softwareVersion: string;
  ipv4: string;
  warnings: string;
  telemetryId: string;
  tailNumber: string;
  altitude: number;
  horizontalSpeedKmh: number;
  verticalSpeedKmh: number;
  gpsSatellitesCount: number;
  gpsReady: string;
  gpsEnabled: string;
  gpsTime: number;
  sigmaM: number;
  source: string;
  inRange: boolean;
  extras: Record<string, LiveExtraValue>;
};

/**
 * Returns the interpolated telemetry snapshot for `aircraftId` at its own current
 * (independent) playback position — mirrors the satellite-comms app's useLiveSample.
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
        const acStore = useSupernovaStore.getState();
        const a = acStore.aircraft[aircraftId];
        if (!a) { setSample(null); }
        else {
          const t0 = a.raw.timeSec[0];
          const t1 = a.raw.timeSec[a.raw.timeSec.length - 1];
          const elapsed = acStore.playbackSec[aircraftId] ?? 0;
          const t = t0 + elapsed;
          const [wStart, wEnd] = getSupernovaWindowBounds(aircraftId, t1 - t0);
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
            terminalId: a.raw.terminalId[i] ?? '',
            downloadMbps: sampleScalar(a.raw.downloadMbps, i, alpha),
            uploadMbps: sampleScalar(a.raw.uploadMbps, i, alpha),
            latencyMs: sampleScalar(a.raw.latencyMs, i, alpha),
            pingDropRate: sampleScalar(a.raw.pingDropRate, i, alpha),
            signalQuality: sampleScalar(a.raw.signalQuality, i, alpha),
            uptimeSec: sampleScalar(a.raw.uptimeSec, i, alpha),
            obstructions: sampleScalar(a.raw.obstructions, i, alpha),
            softwareVersion: a.raw.softwareVersion[i] ?? '',
            ipv4: a.raw.ipv4[i] ?? '',
            warnings: a.raw.warnings[i] ?? '',
            telemetryId: a.raw.telemetryId[i] ?? '',
            tailNumber: a.raw.tailNumber[i] ?? '',
            altitude: sampleScalar(a.raw.altitude, i, alpha),
            horizontalSpeedKmh: sampleScalar(a.raw.horizontalSpeedKmh, i, alpha),
            verticalSpeedKmh: sampleScalar(a.raw.verticalSpeedKmh, i, alpha),
            gpsSatellitesCount: sampleScalar(a.raw.gpsSatellitesCount, i, alpha),
            gpsReady: a.raw.gpsReady[i] ?? '',
            gpsEnabled: a.raw.gpsEnabled[i] ?? '',
            gpsTime: sampleScalar(a.raw.gpsTime, i, alpha),
            sigmaM: sampleScalar(a.raw.sigmaM, i, alpha),
            source: a.raw.source[i] ?? '',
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
