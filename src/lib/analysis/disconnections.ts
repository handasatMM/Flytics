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
 * Run-length-encodes a chosen parameter against a threshold: one event per contiguous
 * "bad" segment (at its first sample), not one per raw row — a sustained dropout is a
 * single disconnection, not hundreds of overlapping dots.
 *
 * Takes plain arrays (not an app-specific dataset type) so it's reusable across schemas
 * (satellite-comms, Supernova, …) — the caller resolves `values` via its own field
 * registry before calling.
 */
export function computeDisconnectionEvents(
  values: Float32Array | Float64Array,
  lat: Float64Array,
  lon: Float64Array,
  timeSec: Float64Array,
  comparison: DisconnectComparison,
  threshold: number,
): DisconnectionEvent[] {
  if (!Number.isFinite(threshold)) return [];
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
