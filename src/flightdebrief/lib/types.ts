import type { Bbox } from '../../lib/types';

export type PlatformType = 'fixedWing' | 'rotary' | 'jet';

export const PLATFORM_LABELS: Record<PlatformType, string> = {
  fixedWing: 'כנף קבועה',
  rotary: 'רוטור',
  jet: 'סילון',
};

export type FlightDebriefDatasetMeta = {
  fileName: string;
  rowCount: number;
  durationSec: number;
  loadedAt: number;
  bbox: Bbox;
  tailNumber: string;
  sortieId: string;
  platformType: PlatformType;
  /** Calendar date of the flight, yyyy-mm-dd, derived from the first valid row. */
  date: string;
  mapping?: {
    roleByColumn: Record<string, string>;
    extraColumns: string[];
  };
};
