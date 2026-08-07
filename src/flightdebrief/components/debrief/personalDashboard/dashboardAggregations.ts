import type { FlightDebriefColumnEntry } from '../../../lib/apiTypes';

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

export function sumNumeric(col: FlightDebriefColumnEntry): number {
  return (col.values as (number | null)[]).reduce((acc: number, v) => (isFiniteNumber(v) ? acc + v : acc), 0);
}

export function average(col: FlightDebriefColumnEntry): number | null {
  const nums = (col.values as (number | null)[]).filter(isFiniteNumber);
  if (nums.length === 0) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

export function minValue(col: FlightDebriefColumnEntry): number | null {
  const nums = (col.values as (number | null)[]).filter(isFiniteNumber);
  if (nums.length === 0) return null;
  return Math.min(...nums);
}

export function maxValue(col: FlightDebriefColumnEntry): number | null {
  const nums = (col.values as (number | null)[]).filter(isFiniteNumber);
  if (nums.length === 0) return null;
  return Math.max(...nums);
}

export function lastDefined(col: FlightDebriefColumnEntry): number | string | null {
  const values = col.values;
  for (let i = values.length - 1; i >= 0; i--) {
    const v = values[i];
    if (col.kind === 'numeric' ? isFiniteNumber(v) : isNonEmptyString(v)) return v as number | string;
  }
  return null;
}

export function firstDefined(col: FlightDebriefColumnEntry): number | string | null {
  const values = col.values;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (col.kind === 'numeric' ? isFiniteNumber(v) : isNonEmptyString(v)) return v as number | string;
  }
  return null;
}

/** Counts rows in `col` whose value equals `matchValue` — e.g. column
 * "link1_loss_rpt", matchValue "1" -> how many rows are exactly 1. */
export function countMatching(col: FlightDebriefColumnEntry, matchValue: string): number {
  if (col.kind === 'numeric') {
    const target = Number(matchValue);
    if (!Number.isFinite(target)) return 0;
    return (col.values as (number | null)[]).filter((v) => isFiniteNumber(v) && v === target).length;
  }
  const target = matchValue.trim();
  return (col.values as string[]).filter((v) => typeof v === 'string' && v.trim() === target).length;
}
