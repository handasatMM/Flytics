export type DisconnectComparison = 'below' | 'belowOrEqual' | 'equals' | 'notEquals' | 'aboveOrEqual' | 'above';

/** Options for the "Disconnect if" select, in the order they are shown. */
export const DISCONNECT_COMPARISONS: { value: DisconnectComparison; label: string }[] = [
  { value: 'below', label: 'below (<)' },
  { value: 'belowOrEqual', label: 'at or below (≤)' },
  { value: 'equals', label: 'equals (=)' },
  { value: 'notEquals', label: 'not equal (≠)' },
  { value: 'aboveOrEqual', label: 'at or above (≥)' },
  { value: 'above', label: 'above (>)' },
];

/**
 * Whether one sample breaks the rule. Equality allows for float noise (a
 * logged 2.1 is rarely exactly 2.1), scaled to the threshold's size.
 */
export function isDisconnected(v: number, comparison: DisconnectComparison, threshold: number): boolean {
  const eq = Math.abs(v - threshold) <= 1e-9 * Math.max(1, Math.abs(threshold));
  switch (comparison) {
    case 'below': return v < threshold && !eq;
    case 'belowOrEqual': return v < threshold || eq;
    case 'equals': return eq;
    case 'notEquals': return !eq;
    case 'aboveOrEqual': return v > threshold || eq;
    case 'above': return v > threshold && !eq;
  }
}

export type DisconnectionEvent = {
  /** Row index in the flight's own raw arrays where the disconnection run starts. */
  index: number;
  /** Absolute (or elapsed, if the file has no calendar date) seconds. */
  timeSec: number;
  /** Timestamp of the run's last bad sample — equals `timeSec` for a single-sample event. */
  endTimeSec: number;
  lat: number;
  lon: number;
  /** The chosen parameter's value at the start of the run. */
  value: number;
  /** Altitude at the recorded sample, if an altitude array was supplied — NaN otherwise. */
  altitude: number;
};

/**
 * Run-length-encodes a chosen parameter against a threshold: one event per contiguous
 * "bad" segment (at its first sample), not one per raw row — a sustained dropout is a
 * single disconnection, not hundreds of overlapping dots.
 *
 * Takes plain arrays (not an app-specific dataset type) so it's reusable across schemas
 * (satellite-comms, Supernova, …) — the caller resolves `values` (and, optionally,
 * `altitude`) via its own field registry before calling.
 */
export function computeDisconnectionEvents(
  values: Float32Array | Float64Array,
  lat: Float64Array,
  lon: Float64Array,
  timeSec: Float64Array,
  comparison: DisconnectComparison,
  threshold: number,
  altitude?: Float32Array | Float64Array,
): DisconnectionEvent[] {
  if (!Number.isFinite(threshold)) return [];
  const n = values.length;
  const events: DisconnectionEvent[] = [];
  let inRun = false;
  let recordedThisRun = false;
  let current: DisconnectionEvent | null = null;

  for (let i = 0; i < n; i++) {
    const v = values[i];
    const isBad = Number.isFinite(v) && isDisconnected(v, comparison, threshold);
    if (isBad) {
      if (!inRun) {
        inRun = true;
        recordedThisRun = false;
        current = null;
      }
      // Record at the first row in this run that also has a valid position — a bad
      // sample with a missing lat/lon shouldn't suppress the whole run's marker.
      if (!recordedThisRun && Number.isFinite(lat[i]) && Number.isFinite(lon[i])) {
        current = {
          index: i,
          timeSec: timeSec[i],
          endTimeSec: timeSec[i],
          lat: lat[i],
          lon: lon[i],
          value: v,
          altitude: altitude ? altitude[i] : NaN,
        };
        events.push(current);
        recordedThisRun = true;
      }
      if (current && Number.isFinite(timeSec[i])) current.endTimeSec = timeSec[i];
    } else {
      inRun = false;
      current = null;
    }
  }
  return events;
}
