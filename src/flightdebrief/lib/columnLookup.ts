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

/**
 * The raw column feeding a mapped role, or null if that role isn't wired.
 *
 * The comms tab and the comms map used to look their columns up by literal
 * English name ('main communication', 'sat quality', ...), taken from the
 * sample schema. Against any source whose columns are named differently every
 * lookup missed and the tab rendered blank — while the mapping screen said the
 * fields were wired, because nothing here consulted the mapping at all.
 *
 * Resolving through `meta.mapping.roleByColumn` is what makes those screens
 * obey the wiring the operator actually configured.
 */
export function columnForRole(
  flight: { raw: { columnsByName: Record<string, FlightDebriefColumnEntry> }; meta: { mapping?: unknown } },
  roleId: string,
): FlightDebriefColumnEntry | null {
  const mapping = flight.meta.mapping as { roleByColumn?: Record<string, string> } | undefined;
  const roleByColumn = mapping?.roleByColumn;
  if (roleByColumn) {
    for (const [column, id] of Object.entries(roleByColumn)) {
      if (id === roleId) return flight.raw.columnsByName[column] ?? null;
    }
  }
  // Demo flights carry no mapping and expose columns keyed by role id already.
  return flight.raw.columnsByName[roleId] ?? null;
}
