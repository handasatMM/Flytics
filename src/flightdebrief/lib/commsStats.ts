import { computeDisconnectionEvents } from '../../lib/analysis/disconnections';
import { DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD, SUSTAINED_DISCONNECT_SEC } from './commsConfig';
import type { FlightDebriefDataset } from './types';

export type CommsStats = {
  disconnectCount: number;
  disconnectTotalSec: number;
  sustainedDisconnectCount: number;
  sustainedDisconnectTotalSec: number;
  gpsBlockedCount: number;
  avgSatellites: number;
  channelAvgQuality: [number, number, number];
};

const TRUTHY = new Set(['true', '1', 'yes']);

export function computeCommsStats(flight: FlightDebriefDataset): CommsStats {
  const { lat, lon, timeSec, channel1Quality, channel2Quality, channel3Quality, gpsBlocked, gpsSatellites } = flight.raw;

  const disconnects = computeDisconnectionEvents(channel1Quality, lat, lon, timeSec, DISCONNECT_COMPARISON, DISCONNECT_THRESHOLD);
  const durations = disconnects.map((e) => e.endTimeSec - e.timeSec);
  const sustained = durations.filter((d) => d >= SUSTAINED_DISCONNECT_SEC);

  let gpsBlockedCount = 0;
  let wasBlocked = false;
  for (const flag of gpsBlocked) {
    const isBlocked = TRUTHY.has((flag ?? '').trim().toLowerCase());
    if (isBlocked && !wasBlocked) gpsBlockedCount++;
    wasBlocked = isBlocked;
  }

  const avg = (arr: Float32Array) => {
    let sum = 0, count = 0;
    for (let i = 0; i < arr.length; i++) {
      if (Number.isFinite(arr[i])) { sum += arr[i]; count++; }
    }
    return count > 0 ? sum / count : 0;
  };

  return {
    disconnectCount: disconnects.length,
    disconnectTotalSec: durations.reduce((a, b) => a + b, 0),
    sustainedDisconnectCount: sustained.length,
    sustainedDisconnectTotalSec: sustained.reduce((a, b) => a + b, 0),
    gpsBlockedCount,
    avgSatellites: avg(gpsSatellites),
    channelAvgQuality: [avg(channel1Quality), avg(channel2Quality), avg(channel3Quality)],
  };
}
