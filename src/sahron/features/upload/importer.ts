import type { CsvObjectRow } from '../../../lib/csv/parseDsvText';
import type { CsvTextEncoding } from '../../../lib/csv/encoding';
import {
  missingRequired, profileDataset, proposeMapping,
  type AutoMapProposal, type ColumnProfile,
} from '../../../lib/schema';
import { fetchColumnMapping, fetchColumnThresholds } from '../../../flightdebrief/lib/api';
import { toCsvFile } from '../../../flightdebrief/lib/excelToCsv';
import type { RoleBounds } from '../../../flightdebrief/lib/apiTypes';
import { SAHRON_ROLES } from '../../lib/schema/roles';
import { mergeSavedOverAuto } from '../../lib/resolveMapping';
import type { SahronFlightBundle } from '../../lib/types';
import {
  clearSahronImportProgress, setSahronImportProgress,
} from '../../lib/importProgress';
import type { SahronWorkerOut } from '../../workers/sahronCsv.worker';

import SahronWorker from '../../workers/sahronCsv.worker?worker';

/**
 * Imports a סהרון CSV entirely in the browser.
 *
 * The file is already in the page when the operator picks it. שובל's import
 * uploads it to the pod so the pod can parse it, compute stats and send the
 * result back — which for a 700,000-row export means ~100 MB up, a parse that
 * needs more memory than the pod is allowed, and a larger payload back down.
 * None of that is needed when the data never had to leave: this reads the file
 * where it already is.
 *
 * שובל is untouched by this. Its data lives in the datalake and genuinely has
 * to come through the pod — there is no file in the browser to read.
 */

const PROFILE_SAMPLE_ROWS = 500;

/** How the caller resolves a mapping that auto-matching could not complete —
 * normally by showing SchemaMappingDialog. Returning null cancels the import. */
export type SahronMappingResolver = (info: {
  fileName: string;
  headers: string[];
  profiles: ColumnProfile[];
  proposals: AutoMapProposal[];
  sampleRows: CsvObjectRow[];
}) => Promise<Record<string, string> | null>;

export type SahronImportResult = {
  flights: SahronFlightBundle[];
  rowCount: number;
  /** Where the column wiring came from, for the message after the import. */
  mappingSource: 'saved' | 'auto' | 'manual';
};

export type SahronImportOptions = {
  encoding?: CsvTextEncoding;
  resolveMapping?: SahronMappingResolver;
  signal?: AbortSignal;
};

/** A text column is kept as dictionary-encoded strings; everything else is
 * parsed as a number. Decided from the profile rather than guessed from the
 * name. */
function textColumnsFrom(profiles: ColumnProfile[]): string[] {
  return profiles
    .filter((p) => p.inferredType !== 'numeric' && p.numericParseRate < 0.5)
    .map((p) => p.name);
}

/** Drops any wiring that names a column this file does not have, so a mapping
 * saved against an older schema cannot silently claim a role. */
function restrictToHeaders(
  roleByColumn: Record<string, string>,
  headers: Set<string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [column, roleId] of Object.entries(roleByColumn)) {
    if (headers.has(column)) out[column] = roleId;
  }
  return out;
}

function coversRequiredRoles(roleByColumn: Record<string, string>): boolean {
  const mapped = new Set(Object.values(roleByColumn));
  return SAHRON_ROLES.every((role) => !role.required || mapped.has(role.id));
}

/**
 * Resolves the column wiring, preferring what an administrator configured.
 *
 * The order matters, and it is the opposite of the server's. The server treats
 * a saved mapping as final: if it does not cover the required roles the import
 * is refused outright, which is what made a schema change reject the file with
 * MISSING_REQUIRED_ROLES at any size, 30,000 rows or 700,000. Here a saved
 * mapping is still preferred — an operator's wiring should not be quietly
 * re-guessed — but one that no longer fits the file falls through to
 * auto-matching, and only if that also fails does the operator get asked. A
 * stale dictionary entry becomes a question, not a dead end.
 */
async function resolveRoleByColumn(
  headers: string[],
  profiles: ColumnProfile[],
  proposals: AutoMapProposal[],
  fileName: string,
  sampleRows: CsvObjectRow[],
  resolveMapping: SahronMappingResolver | undefined,
): Promise<{ roleByColumn: Record<string, string>; source: 'saved' | 'auto' | 'manual' } | null> {
  const headerSet = new Set(headers);

  const auto: Record<string, string> = {};
  for (const proposal of proposals) {
    if (proposal.roleId) auto[proposal.column] = proposal.roleId;
  }

  const saved = await fetchColumnMapping('saharon').catch(() => null);
  const savedWiring = saved ? restrictToHeaders(saved.roleByColumn, headerSet) : {};

  if (Object.keys(savedWiring).length > 0) {
    const merged = mergeSavedOverAuto(
      auto, savedWiring, saved?.ignoredColumns ?? [],
      new Set(SAHRON_ROLES.map((r) => r.id)),
    );
    if (coversRequiredRoles(merged)) return { roleByColumn: merged, source: 'saved' };
  }

  if (coversRequiredRoles(auto)) return { roleByColumn: auto, source: 'auto' };

  if (!resolveMapping) {
    const missing = missingRequired(proposals, SAHRON_ROLES).map((r) => r.label);
    throw new Error(`לא נמצאו עמודות לתפקידים נדרשים: ${missing.join(', ')}`);
  }
  const manual = await resolveMapping({ fileName, headers, profiles, proposals, sampleRows });
  if (!manual) return null;
  return { roleByColumn: restrictToHeaders(manual, headerSet), source: 'manual' };
}

/** One request/response exchange with the worker. */
function once<T extends SahronWorkerOut['type']>(
  worker: Worker,
  id: string,
  want: T,
  onProgress?: (message: Extract<SahronWorkerOut, { type: 'progress' }>) => void,
): Promise<Extract<SahronWorkerOut, { type: T }>> {
  return new Promise((resolve, reject) => {
    const handle = (event: MessageEvent<SahronWorkerOut>) => {
      const message = event.data;
      if (message.id !== id) return;
      if (message.type === 'progress') { onProgress?.(message); return; }
      worker.removeEventListener('message', handle);
      worker.removeEventListener('error', fail);
      if (message.type === 'error') { reject(new Error(message.message)); return; }
      if (message.type === want) {
        resolve(message as Extract<SahronWorkerOut, { type: T }>);
        return;
      }
      reject(new Error(`הודעה לא צפויה מה-worker: ${message.type}`));
    };
    const fail = () => {
      worker.removeEventListener('message', handle);
      worker.removeEventListener('error', fail);
      reject(new Error('תהליך הקריאה של הקובץ נכשל.'));
    };
    worker.addEventListener('message', handle);
    worker.addEventListener('error', fail);
  });
}

export async function importSahronCsv(
  original: File,
  options: SahronImportOptions = {},
): Promise<SahronImportResult | null> {
  const encoding = options.encoding ?? 'auto';
  // A workbook is converted to CSV text here, exactly as the upload path did
  // (see excelToCsv.ts) — the streaming reader speaks text, and handed a ZIP
  // container it would read the archive header as a column name rather than
  // failing. A plain CSV passes through untouched, so this costs nothing in
  // the normal case. Excel is also inherently bounded to about a million rows,
  // so there is no streaming story to lose by materialising one.
  const file = await toCsvFile(original);
  const worker = new SahronWorker();

  try {
    // Phase 1 — head only, to profile and decide the wiring.
    const profileId = crypto.randomUUID();
    worker.postMessage({
      type: 'profile', id: profileId, file, encoding, sampleRows: PROFILE_SAMPLE_ROWS,
    });
    const profiled = await once(worker, profileId, 'profile_done');

    const profiles = profileDataset(profiled.sampleRows, profiled.headers);
    const proposals = proposeMapping(profiles, SAHRON_ROLES);
    const resolved = await resolveRoleByColumn(
      profiled.headers, profiles, proposals, file.name, profiled.sampleRows,
      options.resolveMapping,
    );
    // The operator closed the mapping dialog; not an error.
    if (!resolved) return null;

    // Limits are small JSON and still belong to the administrator, so they are
    // fetched rather than reinvented client-side.
    const thresholds = await fetchColumnThresholds('saharon')
      .then((t) => t.thresholdsByRole)
      .catch(() => ({} as Record<string, RoleBounds>));

    // Phase 2 — the whole file.
    const buildId = crypto.randomUUID();
    setSahronImportProgress({ phase: 'reading', rows: 0, bytesRead: 0, totalBytes: file.size });
    worker.postMessage({
      type: 'build',
      id: buildId,
      file,
      encoding,
      roleByColumn: resolved.roleByColumn,
      textColumns: textColumnsFrom(profiles),
      thresholdsByRole: thresholds,
    });
    const done = await once(worker, buildId, 'done', ({ rows, bytesRead, totalBytes }) => {
      // The last chunk having been read means the reader has moved on to
      // splitting and the stats, which is a different thing to be waiting for.
      const phase = bytesRead >= totalBytes ? 'building' : 'reading';
      setSahronImportProgress({ phase, rows, bytesRead, totalBytes });
    });

    return {
      flights: done.flights,
      rowCount: done.rowCount,
      mappingSource: resolved.source,
    };
  } finally {
    clearSahronImportProgress();
    worker.terminate();
  }
}
