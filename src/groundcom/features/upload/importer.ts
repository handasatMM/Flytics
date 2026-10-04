import type { GroundComDataset, GroundComDerivedColumns, GroundComRawColumns, ImportProgress, ExtraColumn } from '../../lib/types';
import { useGroundComStore } from '../aircraft/store';
import { computeBbox } from '../../../lib/geo/distance';
import { sanitizeMonotonicTimeSec } from '../../../lib/geo/time';
import { profileDataset, proposeMapping, type ColumnProfile, type AutoMapProposal } from '../../../lib/schema';
import type { ConfirmedMapping } from '../../../lib/schema';
import type { CsvTextEncoding } from '../../../lib/csv/encoding';
import { GROUNDCOM_ROLES } from '../../lib/schema/roles';
import { shortestAngleDiffDeg } from '../../../lib/math/interpolate';
import { computeAntennaDeltas } from '../../lib/analysis/mismatch';

import CsvWorker from '../../../workers/csvParser.worker?worker';

export type ImportListener = (p: ImportProgress) => void;

export type MappingResolver = (info: {
  fileName: string;
  headers: string[];
  profiles: ColumnProfile[];
  proposals: AutoMapProposal[];
  sampleRows: Record<string, string>[];
}) => Promise<ConfirmedMapping | null>;

const SAMPLE_ROWS = 500;

// Storage kind per core role, passed to the (schema-agnostic) CSV worker so it
// knows how to grow each column. 'TimeSec' parses the ts column via
// `parseTsToSeconds`; 'string' keeps the raw text (gndStationCmd, e.g. "Gnd2").
const CORE_ROLE_STORAGE: Record<string, 'Float64' | 'Float32' | 'string' | 'TimeSec'> = {
  ts: 'TimeSec',
  lat: 'Float64',
  lon: 'Float64',
  altitude: 'Float64',
  heading: 'Float32',
  pitch: 'Float32',
  roll: 'Float32',
  gndStationCmd: 'string',
  antSelectInd: 'string',
  gndAntennaElevation: 'Float32',
  gndAntennaAzimuth: 'Float32',
  adtAntennaElevationCmd: 'Float32',
  adtAntennaAzimuthInd: 'Float32',
};

export function startImport(
  file: File,
  labelHint: string,
  onProgress: ImportListener,
  resolveMapping: MappingResolver,
  options?: { csvEncoding?: CsvTextEncoding },
): Promise<string | null> {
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
        const proposals = proposeMapping(profiles, GROUNDCOM_ROLES);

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

        const coreByRole: Record<string, string | null> = Object.fromEntries(
          Object.keys(CORE_ROLE_STORAGE).map((k) => [k, null]),
        );
        for (const [col, rid] of Object.entries(confirmed.roleByColumn)) {
          if (rid in coreByRole) coreByRole[rid] = col;
        }

        worker.postMessage({
          type: 'parse', file, id,
          mapping: {
            coreByRole, coreRoleStorage: CORE_ROLE_STORAGE, extras: confirmed.extras, timestampRoleId: 'ts',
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
          normalizeEpochTimestampUnits(raw.timeSec);
          sanitizeMonotonicTimeSec(raw.timeSec);
          if (!Number.isFinite(raw.timeSec[0])) {
            throw new Error('Invalid timestamps — check the Time column mapping and CSV number format.');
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

    function finishWithRawColumns(raw: GroundComRawColumns) {
      onProgress({ kind: 'deriving', fileName: file.name });
      const store = useGroundComStore.getState();
      const bbox = computeBbox(raw.lat, raw.lon);
      const durationSec = raw.timeSec[raw.timeSec.length - 1] - raw.timeSec[0];
      const derived = computeDerived(raw);

      const dataset: GroundComDataset = {
        id,
        label: labelHint || file.name.replace(/\.[^.]+$/, ''),
        color: store.nextColor(),
        raw,
        derived,
        meta: {
          fileName: file.name,
          rowCount: raw.timeSec.length,
          durationSec,
          loadedAt: Date.now(),
          bbox,
          mapping: confirmedForMeta ? {
            roleByColumn: confirmedForMeta.roleByColumn,
            extraColumns: confirmedForMeta.extras.map(e => e.column),
          } : undefined,
        },
      };

      store.addAircraft(dataset);
      onProgress({ kind: 'done', fileName: file.name, aircraftId: id });
      stopWorker();
      resolve(id);
    }
  });
}

function normalizeEpochTimestampUnits(t: Float64Array): void {
  const UNIX_YEAR_2000_SEC = 946684800;
  if (t.length === 0) return;
  let first = NaN;
  for (let i = 0; i < t.length; i++) {
    if (Number.isFinite(t[i])) {
      first = t[i];
      break;
    }
  }
  if (!Number.isFinite(first)) return;

  if (first <= 1e12) return;

  const scaledFirst = first / 1000;
  if (scaledFirst < UNIX_YEAR_2000_SEC) return;

  for (let i = 0; i < t.length; i++) {
    if (Number.isFinite(t[i])) t[i] = t[i] / 1000;
  }
}

function assembleRawColumns(
  core: Record<string, Float64Array | Float32Array | string[]>,
  extras: Record<string, { kind: 'numeric' | 'string'; label: string; values: Float64Array | string[] }>,
): GroundComRawColumns {
  const timeSec = core.ts as Float64Array;
  const n = timeSec.length;
  const asF64 = (v: unknown): Float64Array =>
    v instanceof Float64Array ? v : new Float64Array(n).fill(NaN);
  const asF32 = (v: unknown): Float32Array =>
    v instanceof Float32Array ? v : new Float32Array(n).fill(NaN);
  const asStrArr = (v: unknown): string[] =>
    Array.isArray(v) ? (v as string[]) : new Array<string>(n).fill('');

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
    heading: asF32(core.heading),
    pitch: asF32(core.pitch),
    roll: asF32(core.roll),
    gndStationCmd: asStrArr(core.gndStationCmd),
    antSelectInd: asStrArr(core.antSelectInd),
    gndAntennaElevation: asF32(core.gndAntennaElevation),
    gndAntennaAzimuth: asF32(core.gndAntennaAzimuth),
    adtAntennaElevationCmd: asF32(core.adtAntennaElevationCmd),
    adtAntennaAzimuthInd: asF32(core.adtAntennaAzimuthInd),
    extras: extrasTyped,
  };
}

function computeDerived(raw: GroundComRawColumns): GroundComDerivedColumns {
  const n = raw.timeSec.length;
  const headingRateDegPerSec = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (i === 0) {
      headingRateDegPerSec[i] = 0;
    } else {
      const dt = raw.timeSec[i] - raw.timeSec[i - 1];
      headingRateDegPerSec[i] = dt <= 0
        ? 0
        : shortestAngleDiffDeg(raw.heading[i - 1], raw.heading[i]) / dt;
    }
  }
  return { headingRateDegPerSec, ...computeAntennaDeltas(raw) };
}
