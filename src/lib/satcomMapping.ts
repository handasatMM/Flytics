import type { ColumnProfile, ConfirmedMapping, RoleDataType } from './schema';
import { ROLES, validateMapping } from './schema';

/**
 * A satcom platform's saved column connection ("חיבור"): the column window's
 * answer, kept on the server per platform so a file is mapped once and every
 * later upload of that platform's files is read the same way without asking.
 * Only the module's managers save it (see satcom_route.py).
 */

/** Per column: a role id, 'extra' (kept under its own name) or 'ignore'. */
export type MappingChoices = Record<string, string>;

/** What the column window needs to show a column without the file at hand. */
export type SavedColumn = {
  name: string;
  inferredType: RoleDataType;
  examples: string[];
  numericRange?: { min: number; max: number };
};

export type SavedMapping = {
  columns: SavedColumn[];
  choices: MappingChoices;
  updatedAt?: number | null;
  updatedBy?: string | null;
};

const url = (platform: string) => `/api/flightdebrief/satcom/mapping?platform=${encodeURIComponent(platform)}`;

/** The saved connection, or null when there is none (or it cannot be read —
 * the upload then simply behaves as it did before connections existed). */
export async function fetchSatcomMapping(platform: string): Promise<SavedMapping | null> {
  try {
    const res = await fetch(url(platform), { credentials: 'same-origin', signal: AbortSignal.timeout(20000) });
    if (!res.ok) return null;
    const body = (await res.json()) as { mapping?: SavedMapping | null };
    return body.mapping ?? null;
  } catch {
    return null;
  }
}

export async function saveSatcomMapping(platform: string, mapping: SavedMapping): Promise<SavedMapping> {
  const res = await fetch(url(platform), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ mapping: { columns: mapping.columns, choices: mapping.choices } }),
  });
  if (!res.ok) {
    let message = `שמירת החיבור נכשלה (${res.status}).`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) message = body.error.message;
    } catch { /* keep the generic message */ }
    throw new Error(message);
  }
  return ((await res.json()) as { mapping: SavedMapping }).mapping;
}

export function columnsFromProfiles(profiles: ColumnProfile[]): SavedColumn[] {
  return profiles.map((p) => ({
    name: p.name,
    inferredType: p.inferredType,
    examples: p.examples.slice(0, 5),
    ...(p.numericRange ? { numericRange: p.numericRange } : {}),
  }));
}

/** Enough of a ColumnProfile for the column window, rebuilt from a saved column. */
export function profilesFromColumns(columns: SavedColumn[]): ColumnProfile[] {
  return columns.map((c) => ({
    name: c.name,
    sampleCount: c.examples.length,
    nonNullCount: c.examples.length,
    inferredType: c.inferredType,
    numericRange: c.numericRange,
    examples: c.examples,
    numericParseRate: c.inferredType === 'numeric' || c.inferredType === 'angle_deg' ? 1 : 0,
    timestampParseRate: c.inferredType === 'timestamp' ? 1 : 0,
  }));
}

/** The column window's choices turned into the mapping the parser reads. */
export function mappingFromChoices(
  headers: string[], choices: MappingChoices, profiles: ColumnProfile[],
): ConfirmedMapping {
  const roleByColumn: Record<string, string> = {};
  const extras: ConfirmedMapping['extras'] = [];
  for (const col of headers) {
    const choice = choices[col] ?? 'extra';
    if (choice === 'ignore') continue;
    if (choice === 'extra') {
      const t = profiles.find((p) => p.name === col)?.inferredType;
      extras.push({ column: col, storage: t === 'numeric' || t === 'angle_deg' ? 'Float64' : 'string', label: col });
    } else {
      roleByColumn[col] = choice;
    }
  }
  return { roleByColumn, extras };
}

/**
 * The saved connection applied to a new file, or null when it does not fit —
 * a column it needs (time, latitude, longitude, and the terminal ID on a
 * multi-aircraft platform) is not in this file. A column the connection has
 * never seen is kept as an extra, under its own name.
 */
export function applySavedMapping(
  saved: SavedMapping, headers: string[], profiles: ColumnProfile[], multiTail: boolean,
): ConfirmedMapping | null {
  const mapping = mappingFromChoices(headers, saved.choices, profiles);
  if (!validateMapping(mapping, ROLES).ok) return null;
  if (multiTail && !Object.values(mapping.roleByColumn).includes('tailId')) return null;
  return mapping;
}

/** Saved choices merged over a new file's own columns: what the column window
 * opens with when a manager edits the connection on a file. */
export function initialChoicesFor(
  headers: string[], saved: SavedMapping | null, proposed: MappingChoices,
): MappingChoices {
  const out: MappingChoices = {};
  const taken = new Set<string>();
  for (const col of headers) {
    const c = saved?.choices[col];
    if (c) { out[col] = c; if (c !== 'extra' && c !== 'ignore') taken.add(c); }
  }
  // A column the connection has not seen takes its proposed role only if the
  // connection has not already given that role to another column.
  for (const col of headers) {
    if (out[col]) continue;
    const p = proposed[col] ?? 'extra';
    out[col] = p !== 'extra' && p !== 'ignore' && taken.has(p) ? 'extra' : p;
    if (out[col] !== 'extra' && out[col] !== 'ignore') taken.add(out[col]);
  }
  return out;
}
