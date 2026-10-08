import { decodeCsvToString, type CsvTextEncoding } from '../../lib/csv/encoding';
import { parseDsvToObjects } from '../../lib/csv/parseDsvText';
import { profileDataset, proposeMapping } from '../../lib/schema';
import type {
  FlightDebriefRole, ProfileCsvResponse, ProfiledColumn, SavedColumnMapping,
} from '../../flightdebrief/lib/apiTypes';
import { SAHRON_ROLES } from './schema/roles';
import { unitFromColumnName } from './schema/units';

/**
 * The column-admin screens, speaking סהרון's schema instead of שובל's.
 *
 * `POST /api/flightdebrief/profile` always answers with FLIGHTDEBRIEF_ROLES —
 * שובל's registry — whatever platform it was asked about. For סהרון that is
 * the wrong list in both directions: 23 of those roles are comms, link-loss
 * and flight-mode slots this source has no column for and never will, while
 * the engine, fuel-system, mass/balance and air-data columns it DOES carry
 * have no role to be wired to at all. An operator opening "מיפוי עמודות" for
 * סהרון was being asked to wire a שובל aircraft.
 *
 * It also reads the file by uploading it, which is the same round trip the
 * import path was taken off: a 100 MB export sent to the pod so the pod can
 * read its header row.
 *
 * Both are fixed here rather than in the backend, because after the import
 * moved into the browser the backend holds no סהרון schema knowledge at all —
 * it stores the column sample and the dictionaries, which are just blobs
 * keyed by column name. Duplicating the 44-role registry into Python so the
 * server could re-derive proposals it is no longer the one acting on would be
 * two sources of truth for no gain.
 */

/** Enough of the head to see the header row and a representative sample. */
const PROFILE_HEAD_BYTES = 4 * 1024 * 1024;
const SAMPLE_ROWS = 500;

/** The registry in the shape the mapping dialog consumes. */
export function sahronRolesForUi(): FlightDebriefRole[] {
  return SAHRON_ROLES.map((role) => ({
    id: role.id,
    label: role.label,
    dataType: role.dataType,
    required: role.required,
    unit: role.unit ?? null,
    description: role.description ?? null,
    synonyms: role.synonyms,
  }));
}

/**
 * Re-derives each column's proposed role using סהרון's registry.
 *
 * Applied to a saved sample as well as a freshly read one, because a sample
 * stored by the server carries proposals the server worked out from שובל's
 * roles. Re-deriving rather than trusting them is what stops the mapping
 * screen pre-filling a סהרון file with a שובל wiring.
 */
export function withSahronRoles(profile: ProfileCsvResponse): ProfileCsvResponse {
  const profiles = profile.columns.map((c) => ({
    name: c.name,
    sampleCount: c.nonNullCount,
    nonNullCount: c.nonNullCount,
    inferredType: c.inferredType as ColumnDataType,
    examples: c.examples,
    numericParseRate: c.inferredType === 'numeric' ? 1 : 0,
    timestampParseRate: c.inferredType === 'timestamp' ? 1 : 0,
    ...(c.numericRange ? { numericRange: c.numericRange } : {}),
    ...(c.uniqueValues !== null ? { uniqueValues: c.uniqueValues } : {}),
  }));
  const proposals = proposeMapping(profiles, SAHRON_ROLES);
  const byColumn = new Map(proposals.map((p) => [p.column, p]));

  return {
    ...profile,
    roles: sahronRolesForUi(),
    columns: profile.columns.map((c) => {
      const proposal = byColumn.get(c.name);
      return {
        ...c,
        proposedRoleId: proposal?.roleId ?? null,
        confidence: proposal?.confidence ?? 0,
      };
    }),
  };
}

type ColumnDataType = ReturnType<typeof profileDataset>[number]['inferredType'];

/**
 * Reads a סהרון CSV's columns in the browser.
 *
 * Only the head is read — the header row plus a sample — so picking a 100 MB
 * export costs a few megabytes of reading and no upload at all.
 */
export async function profileSahronCsvLocally(
  file: File,
  encoding: CsvTextEncoding = 'auto',
  savedMapping: SavedColumnMapping | null = null,
): Promise<ProfileCsvResponse> {
  const head = await file.slice(0, Math.min(PROFILE_HEAD_BYTES, file.size)).arrayBuffer();
  const { text, usedEncoding } = decodeCsvToString(head, encoding);
  // The final line of a sliced head is almost certainly cut mid-row; dropping
  // it keeps a truncated value out of the type inference.
  const lastBreak = text.lastIndexOf('\n');
  const whole = lastBreak > 0 ? text.slice(0, lastBreak) : text;
  const table = parseDsvToObjects(whole, pickDelimiter(whole));

  const headers = table.columns?.length
    ? table.columns
    : (table[0] ? Object.keys(table[0]) : []);
  if (headers.length === 0) {
    throw new Error('לא נמצאה שורת כותרות — האם זהו קובץ CSV תקין?');
  }

  const profiles = profileDataset(table.slice(0, SAMPLE_ROWS), headers);
  const proposals = proposeMapping(profiles, SAHRON_ROLES);
  const byColumn = new Map(proposals.map((p) => [p.column, p]));

  const columns: ProfiledColumn[] = profiles.map((p) => {
    const proposal = byColumn.get(p.name);
    return {
      name: p.name,
      inferredType: p.inferredType,
      examples: p.examples,
      nonNullCount: p.nonNullCount,
      uniqueValues: p.uniqueValues ?? null,
      numericRange: p.numericRange ?? null,
      proposedRoleId: proposal?.roleId ?? null,
      confidence: proposal?.confidence ?? 0,
    };
  });

  return {
    fileName: file.name,
    encodingUsed: usedEncoding,
    rowCount: table.length,
    headers,
    columns,
    roles: sahronRolesForUi(),
    savedMapping,
  };
}

function pickDelimiter(text: string): string {
  const line = text.split(/\r\n|\r|\n/).find((l) => l.trim() !== '') ?? '';
  const comma = (line.match(/,/g) ?? []).length;
  const semi = (line.match(/;/g) ?? []).length;
  const tab = (line.match(/\t/g) ?? []).length;
  if (tab >= comma && tab >= semi && tab > 0) return '\t';
  if (semi > comma) return ';';
  return ',';
}

/**
 * A few-kilobyte CSV carrying only the header row and the sampled values.
 *
 * Posted to the existing profile endpoint purely so the sample is PERSISTED:
 * the dictionaries page reads the saved sample and never offers a re-read, so
 * without this an administrator would have to re-pick the file on every
 * visit. The server's own role proposals in the stored copy are irrelevant —
 * `withSahronRoles` re-derives them on the way back out — and the real file
 * still never leaves the browser.
 */
export function compactSampleCsv(profile: ProfileCsvResponse, rows = 20): File {
  const header = profile.headers.join(',');
  const lines: string[] = [header];
  for (let i = 0; i < rows; i++) {
    const cells = profile.headers.map((h) => {
      const column = profile.columns.find((c) => c.name === h);
      const value = column?.examples[i % Math.max(1, column.examples.length)] ?? '';
      return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
    });
    if (cells.some((c) => c !== '')) lines.push(cells.join(','));
  }
  return new File([lines.join('\n')], profile.fileName, { type: 'text/csv' });
}

/** The unit each mapped column declares, for display next to its role. */
export function unitNoteFor(column: string): string | null {
  const unit = unitFromColumnName(column);
  if (unit === null || unit === 'other') return null;
  const label: Record<string, string> = {
    radians: 'רדיאנים → מעלות',
    degrees: 'מעלות',
    meters: 'מטרים → רגל',
    feet: 'רגל',
    knots: 'קשר',
    metersPerSecond: 'מ/ש → קשר',
    radiansPerSecond: 'רד/ש → מעלות/ש',
    degreesPerSecond: 'מעלות/ש',
  };
  return label[unit] ?? null;
}
