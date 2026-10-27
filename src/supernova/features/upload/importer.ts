import type { ExtraColumn } from '../../../lib/types';
import type {
  SupernovaDataset, SupernovaDerivedColumns, SupernovaImportProgress, SupernovaRawColumns,
} from '../../lib/types';
import { computeBbox } from '../../../lib/geo/distance';
import { isAbsoluteEpochSeconds, parseTsToSeconds, sanitizeMonotonicTimeSec } from '../../../lib/geo/time';
import { profileDataset, proposeMapping, type ColumnProfile, type AutoMapProposal } from '../../../lib/schema';
import type { ConfirmedMapping } from '../../../lib/schema';
import type { CsvTextEncoding } from '../../../lib/csv/encoding';
import { useSupernovaStore } from '../aircraft/store';
import { SUPERNOVA_ROLES } from '../../lib/schema/roles';
import { resolveTailValues, groupRowsByTail } from '../../lib/schema/tailSplit';
import { isExcelFile, readWorkbook, mergeSheetsToCsvFile, type ExcelSheetInfo } from '../../lib/excel/parseWorkbook';

import CsvWorker from '../../../workers/csvParser.worker?worker';

export type ImportListener = (p: SupernovaImportProgress) => void;

export type MappingResolver = (info: {
  fileName: string;
  headers: string[];
  profiles: ColumnProfile[];
  proposals: AutoMapProposal[];
  sampleRows: Record<string, string>[];
}) => Promise<ConfirmedMapping | null>;

/**
 * Sheet resolver — called when an Excel workbook has more than one sheet.
 * Returns the ordered list of sheet names to merge, or null to cancel.
 */
export type SheetResolver = (info: {
  fileName: string;
  sheets: ExcelSheetInfo[];
}) => Promise<string[] | null>;

const SAMPLE_ROWS = 500;

// Storage kind per core role — 'TimeSec' parses `time` (hh:mm:ss) via `parseTsToSeconds`;
// `date` stays a plain string (dd/mm/yyyy) and is combined with `time` below.
const CORE_ROLE_STORAGE: Record<string, 'Float64' | 'Float32' | 'string' | 'TimeSec'> = {
  date: 'string',
  time: 'TimeSec',
  lat: 'Float64',
  lon: 'Float64',
  terminalId: 'string',
  downloadMbps: 'Float32',
  uploadMbps: 'Float32',
  latencyMs: 'Float32',
  pingDropRate: 'Float32',
  signalQuality: 'Float32',
  uptimeSec: 'Float32',
  obstructions: 'Float32',
  softwareVersion: 'string',
  ipv4: 'string',
  warnings: 'string',
  telemetryId: 'string',
  tailNumber: 'string',
  altitude: 'Float64',
  horizontalSpeedKmh: 'Float32',
  verticalSpeedKmh: 'Float32',
  gpsSatellitesCount: 'Float32',
  gpsReady: 'string',
  gpsEnabled: 'string',
  gpsTime: 'Float32',
  sigmaM: 'Float32',
  source: 'string',
};

export async function startSupernovaImport(
  inputFile: File,
  labelHint: string,
  onProgress: ImportListener,
  resolveMapping: MappingResolver,
  options?: { csvEncoding?: CsvTextEncoding; resolveSheets?: SheetResolver },
): Promise<string[] | null> {
  // Excel preflight (main thread). For .xlsx/.xls/.xlsm/.xlsb we parse the
  // workbook, let the user pick which sheets to merge (SheetMergeDialog),
  // then synthesize a CSV File so the rest of the pipeline (encoding,
  // profiling, mapping, tail-split) is completely unchanged below.
  let file = inputFile;
  if (isExcelFile(inputFile)) {
    onProgress({ kind: 'reading', fileName: inputFile.name });
    let parsed;
    try {
      parsed = await readWorkbook(inputFile);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      onProgress({ kind: 'error', fileName: inputFile.name, message });
      throw e;
    }
    if (parsed.sheets.length === 0) {
      const message = 'No sheets found in workbook.';
      onProgress({ kind: 'error', fileName: inputFile.name, message });
      throw new Error(message);
    }
    let selectedNames = parsed.sheets.map((s) => s.name);
    if (parsed.sheets.length > 1) {
      if (!options?.resolveSheets) {
        // No UI available — default to the first sheet so behavior is predictable.
        selectedNames = [parsed.sheets[0]!.name];
      } else {
        onProgress({ kind: 'awaiting_sheets', fileName: inputFile.name });
        const picked = await options.resolveSheets({
          fileName: inputFile.name,
          sheets: parsed.sheets,
        });
        if (!picked || picked.length === 0) {
          onProgress({ kind: 'cancelled', fileName: inputFile.name });
          return null;
        }
        selectedNames = picked;
      }
    }
    try {
      file = mergeSheetsToCsvFile(parsed.workbook, selectedNames, inputFile, parsed.sheets);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      onProgress({ kind: 'error', fileName: inputFile.name, message });
      throw e;
    }
  }

  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const encoding: CsvTextEncoding = options?.csvEncoding ?? 'auto';
    const worker = new CsvWorker();
    let confirmedForMeta: ConfirmedMapping | null = null;
    let workerActive = true;
    const stopWorker = () => { if (workerActive) { worker.terminate(); workerActive = false; } };

    onProgress({ kind: 'reading', fileName: file.name });

    worker.onmessage = async (ev: MessageEvent) => {
      const msg = ev.data;

      if (msg.type === 'profile_done') {
        onProgress({ kind: 'profiling', fileName: file.name });
        const profiles = profileDataset(msg.sampleRows, msg.headers);
        const proposals = proposeMapping(profiles, SUPERNOVA_ROLES);

        onProgress({ kind: 'awaiting_mapping', fileName: file.name });
        const confirmed = await resolveMapping({
          fileName: file.name,
          headers: msg.headers,
          profiles,
          proposals,
          sampleRows: msg.sampleRows,
        });

        if (!confirmed) {
          onProgress({ kind: 'cancelled', fileName: file.name });
          stopWorker();
          resolve(null);
          return;
        }
        confirmedForMeta = confirmed;

        const coreByRole: Record<string, string | null> = {};
        for (const roleId of Object.keys(CORE_ROLE_STORAGE)) coreByRole[roleId] = null;
        for (const [col, rid] of Object.entries(confirmed.roleByColumn)) {
          if (rid in coreByRole) coreByRole[rid] = col;
        }

        worker.postMessage({
          type: 'parse', file, id,
          mapping: {
            coreByRole, coreRoleStorage: CORE_ROLE_STORAGE, extras: confirmed.extras, timestampRoleId: 'time',
          },
          encoding,
        });
      } else if (msg.type === 'progress') {
        onProgress({
          kind: 'parsing', fileName: file.name,
          rows: msg.rows, bytesRead: msg.bytesRead, totalBytes: msg.totalBytes,
        });
      } else if (msg.type === 'done') {
        onProgress({ kind: 'validating', fileName: file.name });
        try {
          let raw = assembleRawColumns(msg.coreColumns, msg.extras);
          if (raw.timeSec.length === 0) throw new Error('No rows parsed.');
          // A single exported sheet is often newest-first; the monotonic clamp
          // below would then pin every row to the first time and the aircraft
          // would never move. (The two-sheet join sorts as part of the merge.)
          raw = sortByTime(raw);
          sanitizeMonotonicTimeSec(raw.timeSec);
          if (!Number.isFinite(raw.timeSec[0])) {
            throw new Error('Invalid Date/Time — check those column mappings and the dd/mm/yyyy + hh:mm:ss format.');
          }
          finishWithRawColumns(raw);
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          onProgress({ kind: 'error', fileName: file.name, message });
          stopWorker();
          reject(e);
        }
      } else if (msg.type === 'error') {
        onProgress({ kind: 'error', fileName: file.name, message: msg.message });
        stopWorker();
        reject(new Error(msg.message));
      }
    };

    worker.onerror = (err: ErrorEvent) => {
      onProgress({ kind: 'error', fileName: file.name, message: err.message });
      stopWorker();
      reject(err);
    };

    worker.postMessage({ type: 'profile', file, id, sampleRows: SAMPLE_ROWS, encoding });

    function finishWithRawColumns(raw: SupernovaRawColumns) {
      const store = useSupernovaStore.getState();
      const parts = splitByTailNumber(raw, confirmedForMeta ?? undefined);
      const aircraftIds: string[] = [];

      for (const part of parts) {
        const bbox = computeBbox(part.raw.lat, part.raw.lon);
        const durationSec = part.raw.timeSec[part.raw.timeSec.length - 1] - part.raw.timeSec[0];
        const aircraftId = crypto.randomUUID();
        const label = part.tail
          ? `${labelHint || file.name.replace(/\.[^.]+$/, '')} — ${part.tail}`
          : (labelHint || file.name.replace(/\.[^.]+$/, ''));

        const dataset: SupernovaDataset = {
          id: aircraftId,
          label,
          color: store.nextColor(),
          raw: part.raw,
          derived: computeSupernovaDerived(part.raw),
          meta: {
            fileName: file.name,
            rowCount: part.raw.timeSec.length,
            durationSec,
            loadedAt: Date.now(),
            bbox,
            tailNumber: part.tail ?? undefined,
            mapping: confirmedForMeta ? {
              roleByColumn: confirmedForMeta.roleByColumn,
              extraColumns: confirmedForMeta.extras.map(e => e.column),
            } : undefined,
          },
        };
        store.addAircraft(dataset);
        aircraftIds.push(aircraftId);
      }

      onProgress({ kind: 'done', fileName: file.name, aircraftIds });
      stopWorker();
      resolve(aircraftIds);
    }
  });
}

/**
 * The date at the start of a cell, as a local midnight in epoch seconds.
 * Accepts dd/mm/yyyy, d/m/yy (Excel's displayed form), dd.mm.yyyy and
 * yyyy-mm-dd, with or without a time after it. Day-first unless the numbers
 * only make sense month-first (7/22/26).
 */
function parseDateToMidnightEpochSec(dateStr: string): number {
  const s = dateStr.trim();
  let year: number, month: number, day: number;
  let m = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})(?:$|[\sT])/);
  if (m) {
    year = Number(m[1]); month = Number(m[2]); day = Number(m[3]);
  } else {
    m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2}|\d{4})(?:$|[\sT])/);
    if (!m) return NaN;
    const a = Number(m[1]), b = Number(m[2]);
    year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    if (b > 12 && a <= 12) { month = a; day = b; } else { day = a; month = b; }
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) return NaN;
  const ms = new Date(year, month - 1, day, 0, 0, 0, 0).getTime();
  return Number.isFinite(ms) ? ms / 1000 : NaN;
}

/** Seconds-of-day from the time part of a date+time cell ("22/07/2026 14:03:05"). */
function timeOfDayInDateCell(dateStr: string): number {
  const m = dateStr.trim().match(/[\sT](\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?)/);
  return m ? parseTsToSeconds(m[1]) : NaN;
}

/** Rows in time order (stable; rows without a time keep their place at the end). */
function sortByTime(raw: SupernovaRawColumns): SupernovaRawColumns {
  const t = raw.timeSec;
  let sorted = true;
  for (let i = 1; i < t.length && sorted; i++) {
    if (Number.isFinite(t[i]) && Number.isFinite(t[i - 1]) && t[i] < t[i - 1]) sorted = false;
  }
  if (sorted) return raw;
  const idx = Array.from(t, (_, i) => i).sort((a, b) => {
    const fa = Number.isFinite(t[a]), fb = Number.isFinite(t[b]);
    if (fa && fb) return t[a] - t[b] || a - b;
    if (fa !== fb) return fa ? -1 : 1;
    return a - b;
  });
  return sliceRawColumns(raw, idx);
}

/**
 * This schema has no heading/pitch fields, so both are derived once at import time
 * (not per-frame) so the map icon can rotate and the 3D pose view has something
 * meaningful to show:
 *   - heading: course-over-ground bearing between consecutive valid lat/lon fixes.
 *   - pitch: climb/descent angle from vertical vs. horizontal speed, when both are
 *     present; 0 (level) otherwise. There's no roll data at all — level wings assumed.
 */
function computeSupernovaDerived(raw: SupernovaRawColumns): SupernovaDerivedColumns {
  const n = raw.timeSec.length;
  const headingDeg = new Float32Array(n);
  const pitchDeg = new Float32Array(n);

  let lastValidIdx = -1;
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(raw.lat[i]) || !Number.isFinite(raw.lon[i])) {
      headingDeg[i] = lastValidIdx >= 0 ? headingDeg[lastValidIdx] : 0;
      continue;
    }
    if (lastValidIdx < 0) {
      headingDeg[i] = 0;
    } else {
      headingDeg[i] = bearingDeg(
        raw.lat[lastValidIdx], raw.lon[lastValidIdx], raw.lat[i], raw.lon[i],
      );
    }
    lastValidIdx = i;
  }

  for (let i = 0; i < n; i++) {
    const h = raw.horizontalSpeedKmh[i];
    const v = raw.verticalSpeedKmh[i];
    pitchDeg[i] = (Number.isFinite(h) && Number.isFinite(v) && Math.abs(h) > 0.1)
      ? Math.atan2(v, h) * (180 / Math.PI)
      : 0;
  }

  return { headingDeg, pitchDeg };
}

/** Great-circle initial bearing from point 1 to point 2, in degrees [0, 360). */
function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const toDeg = 180 / Math.PI;
  const phi1 = lat1 * toRad;
  const phi2 = lat2 * toRad;
  const dLambda = (lon2 - lon1) * toRad;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const theta = Math.atan2(y, x);
  return (theta * toDeg + 360) % 360;
}

function assembleRawColumns(
  core: Record<string, Float64Array | Float32Array | string[]>,
  extras: Record<string, { kind: 'numeric' | 'string'; label: string; values: Float64Array | string[] }>,
): SupernovaRawColumns {
  const timeOfDaySec = core.time as Float64Array | undefined;
  const dateStrs = core.date as string[] | undefined;
  const n = (timeOfDaySec ?? dateStrs ?? core.lat ?? []).length;

  const asF64 = (v: unknown): Float64Array =>
    v instanceof Float64Array ? v : new Float64Array(n).fill(NaN);
  const asF32 = (v: unknown): Float32Array =>
    v instanceof Float32Array ? v : new Float32Array(n).fill(NaN);
  const asStrArr = (v: unknown): string[] =>
    Array.isArray(v) ? (v as string[]) : new Array<string>(n).fill('');

  // Combine Date + Time (seconds-of-day) into one absolute epoch-seconds
  // timeline for playback/charts. Files that don't split them that way still
  // get a moving timeline: a Time column that is already a full datetime is
  // used as is, a Date cell carrying its own time supplies it, and with no
  // usable date at all the time of day alone still orders the flight.
  const timeSec = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const tod = timeOfDaySec ? timeOfDaySec[i] : NaN;
    if (Number.isFinite(tod) && isAbsoluteEpochSeconds(tod)) { timeSec[i] = tod; continue; }
    const dateStr = dateStrs ? (dateStrs[i] ?? '') : '';
    const midnight = parseDateToMidnightEpochSec(dateStr);
    const t = Number.isFinite(tod) ? tod : timeOfDayInDateCell(dateStr);
    timeSec[i] = Number.isFinite(midnight)
      ? midnight + (Number.isFinite(t) ? t : 0)
      : t;
  }

  const extrasTyped: Record<string, ExtraColumn> = {};
  for (const [col, ex] of Object.entries(extras)) {
    extrasTyped[col] = ex.kind === 'numeric'
      ? { kind: 'numeric', label: ex.label, values: ex.values as Float64Array }
      : { kind: 'string', label: ex.label, values: ex.values as string[] };
  }

  return {
    timeSec,
    lat: asF64(core.lat),
    lon: asF64(core.lon),
    terminalId: asStrArr(core.terminalId),
    downloadMbps: asF32(core.downloadMbps),
    uploadMbps: asF32(core.uploadMbps),
    latencyMs: asF32(core.latencyMs),
    pingDropRate: asF32(core.pingDropRate),
    signalQuality: asF32(core.signalQuality),
    uptimeSec: asF32(core.uptimeSec),
    obstructions: asF32(core.obstructions),
    softwareVersion: asStrArr(core.softwareVersion),
    ipv4: asStrArr(core.ipv4),
    warnings: asStrArr(core.warnings),
    telemetryId: asStrArr(core.telemetryId),
    tailNumber: asStrArr(core.tailNumber),
    altitude: asF64(core.altitude),
    horizontalSpeedKmh: asF32(core.horizontalSpeedKmh),
    verticalSpeedKmh: asF32(core.verticalSpeedKmh),
    gpsSatellitesCount: asF32(core.gpsSatellitesCount),
    gpsReady: asStrArr(core.gpsReady),
    gpsEnabled: asStrArr(core.gpsEnabled),
    gpsTime: asF32(core.gpsTime),
    sigmaM: asF32(core.sigmaM),
    source: asStrArr(core.source),
    extras: extrasTyped,
  };
}

/**
 * When the Tail number column has more than one distinct value, splits one parsed
 * file into one dataset per tail (each becomes its own "aircraft" with its own
 * trajectory/timeline) — rows keep their original order within each tail's group.
 *
 * Tail values are resolved via `resolveTailValues`, which falls back to a
 * plausible tail-like extra column (scored by header name) when the Tail
 * number role itself wasn't mapped — a file with a non-standard tail-number
 * header would otherwise silently import as a single aircraft.
 */
function splitByTailNumber(
  raw: SupernovaRawColumns,
  mapping?: ConfirmedMapping,
): { tail: string | null; raw: SupernovaRawColumns }[] {
  const tails = resolveTailValues(raw, mapping);
  const indicesByTail = groupRowsByTail(tails);
  if (indicesByTail.size <= 1) return [{ tail: null, raw }];

  const results: { tail: string | null; raw: SupernovaRawColumns }[] = [];
  for (const [tail, indices] of indicesByTail) {
    results.push({ tail, raw: sliceRawColumns(raw, indices) });
  }
  return results;
}

function sliceRawColumns(raw: SupernovaRawColumns, indices: number[]): SupernovaRawColumns {
  const pick = <T,>(arr: T[]): T[] => indices.map(i => arr[i]);
  const pickF64 = (arr: Float64Array): Float64Array => Float64Array.from(indices, i => arr[i]);
  const pickF32 = (arr: Float32Array): Float32Array => Float32Array.from(indices, i => arr[i]);

  const extras: Record<string, ExtraColumn> = {};
  for (const [col, ex] of Object.entries(raw.extras)) {
    extras[col] = ex.kind === 'numeric'
      ? { kind: 'numeric', label: ex.label, values: pickF64(ex.values), unit: ex.unit }
      : { kind: 'string', label: ex.label, values: pick(ex.values) };
  }

  return {
    timeSec: pickF64(raw.timeSec),
    lat: pickF64(raw.lat),
    lon: pickF64(raw.lon),
    terminalId: pick(raw.terminalId),
    downloadMbps: pickF32(raw.downloadMbps),
    uploadMbps: pickF32(raw.uploadMbps),
    latencyMs: pickF32(raw.latencyMs),
    pingDropRate: pickF32(raw.pingDropRate),
    signalQuality: pickF32(raw.signalQuality),
    uptimeSec: pickF32(raw.uptimeSec),
    obstructions: pickF32(raw.obstructions),
    softwareVersion: pick(raw.softwareVersion),
    ipv4: pick(raw.ipv4),
    warnings: pick(raw.warnings),
    telemetryId: pick(raw.telemetryId),
    tailNumber: pick(raw.tailNumber),
    altitude: pickF64(raw.altitude),
    horizontalSpeedKmh: pickF32(raw.horizontalSpeedKmh),
    verticalSpeedKmh: pickF32(raw.verticalSpeedKmh),
    gpsSatellitesCount: pickF32(raw.gpsSatellitesCount),
    gpsReady: pick(raw.gpsReady),
    gpsEnabled: pick(raw.gpsEnabled),
    gpsTime: pickF32(raw.gpsTime),
    sigmaM: pickF32(raw.sigmaM),
    source: pick(raw.source),
    extras,
  };
}
