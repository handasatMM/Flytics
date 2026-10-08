import type { NumericSeries } from '../../flightdebrief/lib/apiTypes';

/**
 * Cutting a continuous recording into separate sorties.
 *
 * A סהרון export is one file per recorder session, not one file per flight: a
 * 700,000-row export at 4 Hz spans about 48 hours, which is a week of flying
 * rather than one sortie. Loading it as a single "flight" would make every
 * number in the debrief meaningless — a 48-hour duration, a distance summing
 * several missions, a maximum altitude from whichever day happened to be
 * highest.
 *
 * The cut is made on time gaps, because that is what the data actually
 * records: the recorder stops between sorties, so successive samples jump by
 * minutes or hours instead of a quarter of a second.
 */

export type SortieRange = {
  /** Inclusive. */
  startIdx: number;
  /** Exclusive, so `end - start` is the row count. */
  endIdx: number;
  startTimeSec: number;
  endTimeSec: number;
};

export type SplitOptions = {
  /** A jump at least this long starts a new sortie. */
  gapSec?: number;
  /** Ranges shorter than this in wall-clock time are discarded. */
  minDurationSec?: number;
  /** Ranges with fewer rows than this are discarded. */
  minRows?: number;
};

/**
 * Five minutes. Comfortably longer than any in-flight telemetry dropout, and
 * comfortably shorter than a turnaround between sorties.
 */
const DEFAULT_GAP_SEC = 300;
/** Below a minute there is nothing to debrief — it is a recorder blip. */
const DEFAULT_MIN_DURATION_SEC = 60;
const DEFAULT_MIN_ROWS = 100;

export function splitSorties(
  timeSec: NumericSeries,
  options: SplitOptions = {},
): SortieRange[] {
  const gapSec = options.gapSec ?? DEFAULT_GAP_SEC;
  const minDurationSec = options.minDurationSec ?? DEFAULT_MIN_DURATION_SEC;
  const minRows = options.minRows ?? DEFAULT_MIN_ROWS;

  const n = timeSec.length;
  if (n === 0) return [];

  const ranges: SortieRange[] = [];
  let startIdx = -1;
  let previousTime = NaN;
  let previousIdx = -1;

  const close = (endIdxExclusive: number) => {
    if (startIdx < 0 || previousIdx < startIdx) return;
    ranges.push({
      startIdx,
      endIdx: endIdxExclusive,
      startTimeSec: timeSec[startIdx]!,
      endTimeSec: timeSec[previousIdx]!,
    });
  };

  for (let i = 0; i < n; i++) {
    const t = timeSec[i]!;
    // A row with no timestamp cannot be placed in a sortie; it is skipped
    // rather than treated as time zero, which would look like a huge gap.
    if (!Number.isFinite(t)) continue;

    if (startIdx < 0) {
      startIdx = i;
    } else if (t - previousTime >= gapSec) {
      close(previousIdx + 1);
      startIdx = i;
    }
    previousTime = t;
    previousIdx = i;
  }
  close(previousIdx + 1);

  return ranges.filter((r) => (
    r.endIdx - r.startIdx >= minRows
    && r.endTimeSec - r.startTimeSec >= minDurationSec
  ));
}
