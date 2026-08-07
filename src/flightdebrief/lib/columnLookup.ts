import type { FlightDebriefColumnEntry } from './apiTypes';

/** Collapses internal whitespace, trims, and lowercases - real CSV headers
 * can carry stray double spaces or trailing spaces that shouldn't matter
 * when looking a column up by its documented name. */
function normalize(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Finds a raw column by name, tolerant of whitespace/case differences
 * between the documented column name and however it actually appears in a
 * given customer's file. Returns null if no column matches. */
export function findColumn(
  columnsByName: Record<string, FlightDebriefColumnEntry>,
  wantedName: string,
): FlightDebriefColumnEntry | null {
  if (columnsByName[wantedName]) return columnsByName[wantedName];
  const target = normalize(wantedName);
  for (const key of Object.keys(columnsByName)) {
    if (normalize(key) === target) return columnsByName[key];
  }
  return null;
}
