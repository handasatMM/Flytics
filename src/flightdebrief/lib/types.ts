import type { Bbox } from '../../lib/types';

export type PlatformType = 'fixedWing' | 'rotary' | 'jet' | 'sahron';

export const PLATFORM_LABELS: Record<PlatformType, string> = {
  fixedWing: 'כוכב',
  rotary: 'שובל',
  jet: 'זיק',
  sahron: 'סהרון',
};

/** Blank when the platform genuinely isn't known (no platform-type column in
 * the uploaded CSV, no explicit override) — a guessed default would read as
 * real data, so the backend sends `null` instead of picking one. */
export function platformLabel(p: PlatformType | null): string {
  return p ? PLATFORM_LABELS[p] : '';
}

export type FlightDebriefDatasetMeta = {
  fileName: string;
  rowCount: number;
  durationSec: number;
  loadedAt: number;
  bbox: Bbox;
  tailNumber: string;
  sortieId: string;
  platformType: PlatformType | null;
  /** Calendar date of the flight, yyyy-mm-dd, derived from the first valid row. */
  date: string;
  /** The database's true row count for this flight, when `rowCount` above
   * was capped by the configured row limit — null for a CSV upload, or when
   * the source is unknown/uncounted. Only shown in the header when it
   * differs from `rowCount`, i.e. the flight was actually truncated. */
  sourceTotalRowCount: number | null;
  /** The load stopped at its configured row cap, so this flight is a prefix of
   * itself. A flag rather than a total: knowing the real number would cost a
   * second full query over the flight, and what an operator has to act on is
   * that it was cut, not by how much. */
  truncated?: boolean;
  mapping?: {
    roleByColumn: Record<string, string>;
    extraColumns: string[];
  };
};
