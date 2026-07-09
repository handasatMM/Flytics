import type { RoleDataType } from './roles';
import { parseNumericCell } from '../csv/parseNumber';

/**
 * Column profile: what we know about a column after peeking at N rows.
 * This is purely descriptive — role assignment happens in automap.ts.
 */
export type ColumnProfile = {
  name: string;                // original header text
  sampleCount: number;         // number of rows inspected
  nonNullCount: number;
  inferredType: RoleDataType;
  numericRange?: { min: number; max: number };
  uniqueValues?: number;       // up to SAMPLE_UNIQUE_CAP
  examples: string[];          // first ~5 non-null values
  // Parse success rates help the UI explain why a type was chosen
  numericParseRate: number;    // 0..1
  timestampParseRate: number;  // 0..1
};

const SAMPLE_UNIQUE_CAP = 50;
const TIMESTAMP_RE = /^\d{1,3}:[0-5]?\d:[0-5]?\d(\.\d+)?$|^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/;

/** Attempt numeric parse — EU/US comma rules (same as CSV import worker). */
function tryParseNumeric(v: string): number | null {
  const s = v.trim();
  if (s === '') return null;
  const n = parseNumericCell(s);
  return Number.isFinite(n) ? n : null;
}

function tryParseTimestamp(v: string): boolean {
  return TIMESTAMP_RE.test(v.trim());
}

/**
 * Build a profile from a list of raw string values.
 * Call with ~500–2000 sample rows for reliable inference.
 */
export function profileColumn(name: string, values: string[]): ColumnProfile {
  let numericHits = 0;
  let timestampHits = 0;
  let nonNullCount = 0;
  let min = Infinity;
  let max = -Infinity;
  const unique = new Set<string>();
  const examples: string[] = [];

  for (const raw of values) {
    if (raw == null) continue;
    const trimmed = String(raw).trim();
    if (trimmed === '') continue;
    nonNullCount++;

    if (examples.length < 5) examples.push(trimmed);
    if (unique.size < SAMPLE_UNIQUE_CAP) unique.add(trimmed);

    const numeric = tryParseNumeric(trimmed);
    if (numeric !== null) {
      numericHits++;
      if (numeric < min) min = numeric;
      if (numeric > max) max = numeric;
    }
    if (tryParseTimestamp(trimmed)) timestampHits++;
  }

  const numericRate = nonNullCount > 0 ? numericHits / nonNullCount : 0;
  const timestampRate = nonNullCount > 0 ? timestampHits / nonNullCount : 0;

  // Type inference priority:
  //   1. Timestamp — high match rate AND the name looks time-ish, otherwise fall through
  //   2. Numeric — >95% numeric parse rate
  //   3. Categorical — low cardinality string
  //   4. Text — everything else
  let inferredType: RoleDataType;
  const nameLower = name.toLowerCase();
  const nameLooksTimey = /\bts\b|\btime\b|\bdate\b|timestamp/.test(nameLower);

  if (timestampRate >= 0.9 && nameLooksTimey) {
    inferredType = 'timestamp';
  } else if (numericRate >= 0.95) {
    // Heuristic: if a numeric column's name contains heading/yaw/azimuth/course,
    // treat as angle_deg so downstream code uses shortest-arc interpolation.
    if (/heading|yaw|azimuth|course|bearing/.test(nameLower)) {
      inferredType = 'angle_deg';
    } else {
      inferredType = 'numeric';
    }
  } else if (unique.size <= 20 && unique.size < nonNullCount * 0.1) {
    inferredType = 'categorical';
  } else if (numericRate >= 0.5) {
    // Mixed: still probably numeric with some noise. Flag as numeric but the
    // non-parseable rows will become NaN downstream.
    inferredType = 'numeric';
  } else {
    inferredType = 'text';
  }

  const profile: ColumnProfile = {
    name,
    sampleCount: values.length,
    nonNullCount,
    inferredType,
    examples,
    uniqueValues: unique.size,
    numericParseRate: numericRate,
    timestampParseRate: timestampRate,
  };
  if (numericHits > 0 && Number.isFinite(min) && Number.isFinite(max)) {
    profile.numericRange = { min, max };
  }
  return profile;
}

/**
 * Profile every column from a parsed sample (array of row objects, header→value).
 */
export function profileDataset(rows: Record<string, string>[], headers: string[]): ColumnProfile[] {
  const columns: Record<string, string[]> = {};
  for (const h of headers) columns[h] = [];
  for (const row of rows) {
    for (const h of headers) {
      columns[h].push(row[h] ?? '');
    }
  }
  return headers.map(h => profileColumn(h, columns[h]));
}
