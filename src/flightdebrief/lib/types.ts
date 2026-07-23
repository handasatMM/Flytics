import type { Bbox } from '../../lib/types';

export type PlatformType = 'fixedWing' | 'rotary' | 'jet';

export const PLATFORM_LABELS: Record<PlatformType, string> = {
  fixedWing: 'כוכב',
  rotary: 'שובל',
  jet: 'זיק',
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
  mapping?: {
    roleByColumn: Record<string, string>;
    extraColumns: string[];
  };
};
