import type { ConfirmedMapping } from '../../../lib/schema';
import type { SupernovaRawColumns } from '../types';
import { exactRoleMatch, normalizeName } from '../../../lib/schema/roles';

/** Count distinct non-empty trimmed strings. */
export function distinctTailCount(values: string[]): number {
  const seen = new Set<string>();
  for (const v of values) {
    const k = (v ?? '').trim();
    if (k) seen.add(k);
  }
  return seen.size;
}

function tailNameScore(column: string): number {
  const exact = exactRoleMatch(column);
  if (exact === 'tailNumber') return 100;
  const key = normalizeName(column);
  if (key.includes('tailnumber') || key.includes('tailno')) return 90;
  if (key.includes('tail')) return 80;
  if (key.includes('aircraft') || key.includes('callsign') || key.includes('registration')) return 70;
  return 0;
}

/**
 * Resolve per-row tail values used for fleet splitting.
 *
 * Primary source is `raw.tailNumber` (populated when the column is mapped to
 * the Tail number role). When that array is empty/single-valued but the same
 * data was kept as an extra column — common when auto-map missed a
 * non-standard header — fall back to the best matching extra column instead
 * of silently treating a multi-tail file as one aircraft.
 */
export function resolveTailValues(
  raw: SupernovaRawColumns,
  mapping?: ConfirmedMapping,
): string[] {
  if (distinctTailCount(raw.tailNumber) >= 2) return raw.tailNumber;

  // Mapped to Tail number role but stored as extra (shouldn't happen after
  // validation, but cheap to check).
  if (mapping) {
    const mappedCol = Object.entries(mapping.roleByColumn)
      .find(([, rid]) => rid === 'tailNumber')?.[0];
    if (mappedCol) {
      const ex = raw.extras[mappedCol];
      if (ex?.kind === 'string' && distinctTailCount(ex.values) >= 2) {
        return ex.values;
      }
    }
  }

  let best: { values: string[]; score: number } | null = null;
  for (const [col, ex] of Object.entries(raw.extras)) {
    if (ex.kind !== 'string') continue;
    if (distinctTailCount(ex.values) < 2) continue;
    const score = tailNameScore(col);
    if (score <= 0) continue;
    if (!best || score > best.score) best = { values: ex.values, score };
  }

  return best?.values ?? raw.tailNumber;
}

/**
 * Group row indices by tail-number value. Empty / whitespace-only values are
 * skipped so a sparse tail column does not create extra splits. Map iteration
 * order follows first-seen tail order in the file.
 */
export function groupRowsByTail(tailNumber: string[]): Map<string, number[]> {
  const groups = new Map<string, number[]>();
  for (let i = 0; i < tailNumber.length; i++) {
    const key = (tailNumber[i] ?? '').trim();
    if (key === '') continue;
    let bucket = groups.get(key);
    if (!bucket) {
      bucket = [];
      groups.set(key, bucket);
    }
    bucket.push(i);
  }
  return groups;
}
