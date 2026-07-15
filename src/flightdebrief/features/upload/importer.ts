import type { ExtraColumn } from '../../../lib/types';
import type {
  FlightDebriefDataset, FlightDebriefImportProgress, FlightDebriefRawColumns, PlatformType,
} from '../../lib/types';
import { computeBbox } from '../../../lib/geo/distance';
import { sanitizeMonotonicTimeSec } from '../../../lib/geo/time';
import { profileDataset, proposeMapping, type ColumnProfile, type AutoMapProposal } from '../../../lib/schema';
import type { ConfirmedMapping } from '../../../lib/schema';
import type { CsvTextEncoding } from '../../../lib/csv/encoding';
import { useFlightDebriefStore } from '../aircraft/store';
import { FLIGHTDEBRIEF_ROLES } from '../../lib/schema/roles';

import CsvWorker from '../../../workers/csvParser.worker?worker';

export type ImportListener = (p: FlightDebriefImportProgress) => void;

export type MappingResolver = (info: {
  fileName: string;
  headers: string[];
  profiles: ColumnProfile[];
  proposals: AutoMapProposal[];
  sampleRows: Record<string, string>[];
}) => Promise<ConfirmedMapping | null>;

const SAMPLE_ROWS = 500;

const CORE_ROLE_STORAGE: Record<string, 'Float64' | 'Float32' | 'string' | 'TimeSec'> = {
  date: 'string',
  time: 'TimeSec',
  lat: 'Float64',
  lon: 'Float64',
  altitude: 'Float64',
  speedKmh: 'Float32',
  fuelPercent: 'Float32',
  batteryVoltage: 'Float32',
  engineTempC: 'Float32',
  channel1Quality: 'Float32',
  channel2Quality: 'Float32',
  channel3Quality: 'Float32',
  gpsBlocked: 'string',
  gpsSatellites: 'Float32',
  tailNumber: 'string',
  sortieId: 'string',
  platformType: 'string',
  component1Fault: 'string',
  component2Fault: 'string',
  component3Fault: 'string',
  component4Fault: 'string',
  fuelCapacityLiters: 'Float32',
};

export function startFlightDebriefImport(
  file: File,
  labelHint: string,
  onProgress: ImportListener,
  resolveMapping: MappingResolver,
  options?: { csvEncoding?: CsvTextEncoding },
): Promise<string[] | null> {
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
        const proposals = proposeMapping(profiles, FLIGHTDEBRIEF_ROLES);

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
          const raw = assembleRawColumns(msg.coreColumns, msg.extras);
          if (raw.timeSec.length === 0) throw new Error('No rows parsed.');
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

    function finishWithRawColumns(raw: FlightDebriefRawColumns) {
      const store = useFlightDebriefStore.getState();
      const parts = splitByTailNumber(raw);
      const flightIds: string[] = [];

      for (const part of parts) {
        const bbox = computeBbox(part.raw.lat, part.raw.lon);
        const durationSec = part.raw.timeSec[part.raw.timeSec.length - 1] - part.raw.timeSec[0];
        const flightId = crypto.randomUUID();
        const tailNumber = part.tail ?? mostCommon(part.raw.tailNumber) ?? '—';
        const sortieId = mostCommon(part.raw.sortieId) ?? '—';
        const platformType = normalizePlatformType(mostCommon(part.raw.platformType));
        const date = epochSecToIsoDate(part.raw.timeSec[0]);
        const label = tailNumber !== '—'
          ? `${labelHint || file.name.replace(/\.[^.]+$/, '')} — ${tailNumber}`
          : (labelHint || file.name.replace(/\.[^.]+$/, ''));

        const dataset: FlightDebriefDataset = {
          id: flightId,
          label,
          color: store.nextColor(),
          raw: part.raw,
          meta: {
            fileName: file.name,
            rowCount: part.raw.timeSec.length,
            durationSec,
            loadedAt: Date.now(),
            bbox,
            tailNumber,
            sortieId,
            platformType,
            date,
            mapping: confirmedForMeta ? {
              roleByColumn: confirmedForMeta.roleByColumn,
              extraColumns: confirmedForMeta.extras.map((e) => e.column),
            } : undefined,
          },
        };
        store.addFlight(dataset);
        flightIds.push(flightId);
      }

      onProgress({ kind: 'done', fileName: file.name, flightIds });
      stopWorker();
      resolve(flightIds);
    }
  });
}

/** Parses dd/mm/yyyy (or dd-mm-yyyy) as a local midnight, in epoch seconds. */
function parseDateDdMmYyyyToMidnightEpochSec(dateStr: string): number {
  const m = dateStr.trim().match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (!m) return NaN;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  const d = new Date(year, month - 1, day, 0, 0, 0, 0);
  const ms = d.getTime();
  return Number.isFinite(ms) ? ms / 1000 : NaN;
}

function epochSecToIsoDate(sec: number): string {
  if (!Number.isFinite(sec)) return '—';
  const d = new Date(sec * 1000);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function mostCommon(values: string[]): string | null {
  const counts = new Map<string, number>();
  for (const v of values) {
    const t = v?.trim();
    if (!t) continue;
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [v, c] of counts) {
    if (c > bestCount) { best = v; bestCount = c; }
  }
  return best;
}

function normalizePlatformType(raw: string | null): PlatformType {
  const s = (raw ?? '').toLowerCase();
  if (/rotor|heli|רוטור|מסוק|רחפן/.test(s)) return 'rotary';
  if (/jet|סילון/.test(s)) return 'jet';
  return 'fixedWing';
}

function assembleRawColumns(
  core: Record<string, Float64Array | Float32Array | string[]>,
  extras: Record<string, { kind: 'numeric' | 'string'; label: string; values: Float64Array | string[] }>,
): FlightDebriefRawColumns {
  const timeOfDaySec = core.time as Float64Array;
  const dateStrs = core.date as string[];
  const n = timeOfDaySec.length;

  const asF64 = (v: unknown): Float64Array =>
    v instanceof Float64Array ? v : new Float64Array(n).fill(NaN);
  const asF32 = (v: unknown): Float32Array =>
    v instanceof Float32Array ? v : new Float32Array(n).fill(NaN);
  const asStrArr = (v: unknown): string[] =>
    Array.isArray(v) ? (v as string[]) : new Array<string>(n).fill('');

  const timeSec = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const midnight = parseDateDdMmYyyyToMidnightEpochSec(dateStrs[i] ?? '');
    const tod = timeOfDaySec[i];
    timeSec[i] = Number.isFinite(midnight) ? midnight + (Number.isFinite(tod) ? tod : 0) : NaN;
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
    altitude: asF64(core.altitude),
    speedKmh: asF32(core.speedKmh),
    fuelPercent: asF32(core.fuelPercent),
    batteryVoltage: asF32(core.batteryVoltage),
    engineTempC: asF32(core.engineTempC),
    channel1Quality: asF32(core.channel1Quality),
    channel2Quality: asF32(core.channel2Quality),
    channel3Quality: asF32(core.channel3Quality),
    gpsBlocked: asStrArr(core.gpsBlocked),
    gpsSatellites: asF32(core.gpsSatellites),
    tailNumber: asStrArr(core.tailNumber),
    sortieId: asStrArr(core.sortieId),
    platformType: asStrArr(core.platformType),
    component1Fault: asStrArr(core.component1Fault),
    component2Fault: asStrArr(core.component2Fault),
    component3Fault: asStrArr(core.component3Fault),
    component4Fault: asStrArr(core.component4Fault),
    fuelCapacityLiters: asF32(core.fuelCapacityLiters),
    extras: extrasTyped,
  };
}

/**
 * When the Tail number column has more than one distinct value, splits one parsed
 * file into one dataset per tail — each becomes its own flight record.
 */
function splitByTailNumber(raw: FlightDebriefRawColumns): { tail: string | null; raw: FlightDebriefRawColumns }[] {
  const tails = raw.tailNumber;
  const distinct = new Set(tails.map((t) => t.trim()).filter((t) => t !== ''));
  if (distinct.size <= 1) return [{ tail: null, raw }];

  const indicesByTail = new Map<string, number[]>();
  for (let i = 0; i < tails.length; i++) {
    const t = tails[i]?.trim() ?? '';
    if (!t) continue;
    if (!indicesByTail.has(t)) indicesByTail.set(t, []);
    indicesByTail.get(t)!.push(i);
  }

  const results: { tail: string | null; raw: FlightDebriefRawColumns }[] = [];
  for (const [tail, indices] of indicesByTail) {
    results.push({ tail, raw: sliceRawColumns(raw, indices) });
  }
  return results;
}

function sliceRawColumns(raw: FlightDebriefRawColumns, indices: number[]): FlightDebriefRawColumns {
  const pick = <T,>(arr: T[]): T[] => indices.map((i) => arr[i]);
  const pickF64 = (arr: Float64Array): Float64Array => Float64Array.from(indices, (i) => arr[i]);
  const pickF32 = (arr: Float32Array): Float32Array => Float32Array.from(indices, (i) => arr[i]);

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
    altitude: pickF64(raw.altitude),
    speedKmh: pickF32(raw.speedKmh),
    fuelPercent: pickF32(raw.fuelPercent),
    batteryVoltage: pickF32(raw.batteryVoltage),
    engineTempC: pickF32(raw.engineTempC),
    channel1Quality: pickF32(raw.channel1Quality),
    channel2Quality: pickF32(raw.channel2Quality),
    channel3Quality: pickF32(raw.channel3Quality),
    gpsBlocked: pick(raw.gpsBlocked),
    gpsSatellites: pickF32(raw.gpsSatellites),
    tailNumber: pick(raw.tailNumber),
    sortieId: pick(raw.sortieId),
    platformType: pick(raw.platformType),
    component1Fault: pick(raw.component1Fault),
    component2Fault: pick(raw.component2Fault),
    component3Fault: pick(raw.component3Fault),
    component4Fault: pick(raw.component4Fault),
    fuelCapacityLiters: pickF32(raw.fuelCapacityLiters),
    extras,
  };
}
