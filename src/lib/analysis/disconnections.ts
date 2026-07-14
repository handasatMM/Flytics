import type { AircraftDataset } from '../types';
import { fieldByKey } from './fields';

export type DisconnectComparison = 'below' | 'above';

export type DisconnectionEvent = {
  /** Row index in the flight's own raw arrays where the disconnection run starts. */
  index: number;
  /** Absolute (or elapsed, if the file has no calendar date) seconds. */
  timeSec: number;
  lat: number;
  lon: number;
  /** The chosen parameter's value at the start of the run. */
  value: number;
};

/**
 * Run-length-encodes a flight's chosen parameter against a threshold: one event per
 * contiguous "bad" segment (at its first sample), not one per raw row — a sustained
 * dropout is a single disconnection, not hundreds of overlapping dots.
 */
export function computeDisconnectionEvents(
  aircraft: AircraftDataset,
  fieldKey: string,
  comparison: DisconnectComparison,
  threshold: number,
): DisconnectionEvent[] {
  const field = fieldByKey(fieldKey);
  if (!field || !Number.isFinite(threshold)) return [];

  const values = field.get(aircraft);
  const { lat, lon, timeSec } = aircraft.raw;
  const n = values.length;
  const events: DisconnectionEvent[] = [];
  let inRun = false;
  let recordedThisRun = false;

  for (let i = 0; i < n; i++) {
    const v = values[i];
    const isBad = Number.isFinite(v) && (comparison === 'below' ? v < threshold : v > threshold);
    if (isBad) {
      if (!inRun) {
        inRun = true;
        recordedThisRun = false;
      }
      // Record at the first row in this run that also has a valid position — a bad
      // sample with a missing lat/lon shouldn't suppress the whole run's marker.
      if (!recordedThisRun && Number.isFinite(lat[i]) && Number.isFinite(lon[i])) {
        events.push({ index: i, timeSec: timeSec[i], lat: lat[i], lon: lon[i], value: v });
        recordedThisRun = true;
      }
    } else {
      inRun = false;
    }
  }
  return events;
}
