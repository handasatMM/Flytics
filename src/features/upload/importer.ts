import type { AircraftDataset, RawColumns, SatelliteConfig, AltitudeSource, ImportProgress, ExtraColumn } from '../../lib/types';
import { useAircraftStore } from '../aircraft/store';
import { rollAdjustedSatAngleDeg } from '../../lib/math/satellite';
import { shortestAngleDiffDeg } from '../../lib/math/interpolate';
import { computeBbox } from '../../lib/geo/distance';
import { sanitizeMonotonicTimeSec } from '../../lib/geo/time';
import { profileDataset, proposeMapping, type ColumnProfile, type AutoMapProposal } from '../../lib/schema';
import type { ConfirmedMapping } from '../../lib/schema';
import type { CsvTextEncoding } from '../../lib/csv/encoding';

import CsvWorker from '../../workers/csvParser.worker?worker';

export type ImportListener = (p: ImportProgress) => void;

/**
 * Mapping resolver — called after profiling. Receives the profile and
 * auto-map proposal, returns a confirmed mapping (or null to cancel).
 * Wired to the SchemaMappingDialog in the UI layer.
 */
export type MappingResolver = (info: {
  fileName: string;
  headers: string[];
  profiles: ColumnProfile[];
  proposals: AutoMapProposal[];
  sampleRows: Record<string, string>[];
}) => Promise<ConfirmedMapping | null>;

const SAMPLE_ROWS = 500;

// Storage kind per core role, passed to the (schema-agnostic) CSV worker so it knows how
// to grow each column. 'TimeSec' parses the ts column via `parseTsToSeconds`.
const CORE_ROLE_STORAGE: Record<string, 'Float64' | 'Float32' | 'string' | 'TimeSec'> = {
  ts: 'TimeSec',
  lat: 'Float64',
  lon: 'Float64',
  heading: 'Float32',
  pitch: 'Float32',
  roll: 'Float32',
  gpsAlt: 'Float64',
  baroAlt: 'Float64',
  antMechAzimuth: 'Float32',
  antRxElevation: 'Float32',
  antTxElevation: 'Float32',
  uavEsNo: 'Float32',
  gdtEsNo: 'Float32',
  gdtRssi: 'Float32',
  inboundDataRate: 'string',
  tailId: 'string',
};

export function startImport(
  file: File,
  labelHint: string,
  onProgress: ImportListener,
  resolveMapping: MappingResolver,
  options?: {
    csvEncoding?: CsvTextEncoding;
    /** The platform's files carry many aircraft, told apart by the tailId column. */
    multiTail?: boolean;
  },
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
        const proposals = proposeMapping(profiles);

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

        const coreByRole: Record<string, string | null> = {
          ts: null, lat: null, lon: null, heading: null, pitch: null, roll: null,
          gpsAlt: null, baroAlt: null, antMechAzimuth: null, antRxElevation: null,
          antTxElevation: null, uavEsNo: null, gdtEsNo: null, gdtRssi: null,
          inboundDataRate: null, tailId: null,
        };
        for (const [col, rid] of Object.entries(confirmed.roleByColumn)) {
          if (rid in coreByRole) coreByRole[rid] = col;
        }
        if (options?.multiTail && !coreByRole.tailId) {
          const message = 'בפלטפורמה זו יש לשייך עמודה ל-Tail / terminal ID (למשל Terminal_Long_ID).';
          onProgress({ kind: 'error', fileName: file.name, message });
          stopWorker();
          reject(new Error(message));
          return;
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
          const tails = msg.coreColumns.tailId as string[] | undefined;
          const groups = tails && tails.some((t) => t.trim() !== '')
            ? splitByTail(raw, tails)
            : [{ tail: null, raw }];
          for (const g of groups) {
            sanitizeMonotonicTimeSec(g.raw.timeSec);
            if (!Number.isFinite(g.raw.timeSec[0])) {
              throw new Error('Invalid timestamps — check the Time column mapping and CSV number format.');
            }
          }
          finishWithGroups(groups);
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

    function finishWithGroups(groups: { tail: string | null; raw: RawColumns }[]) {
      onProgress({ kind: 'deriving', fileName: file.name });
      const ids = groups.map((g) => {
        const datasetId = groups.length === 1 ? id : crypto.randomUUID();
        addDataset(datasetId, g.raw, g.tail ?? (labelHint || file.name.replace(/\.[^.]+$/, '')));
        return datasetId;
      });
      onProgress({ kind: 'done', fileName: file.name, aircraftId: ids[0] });
      stopWorker();
      resolve(ids);
    }

    function addDataset(datasetId: string, raw: RawColumns, label: string) {
      const store = useAircraftStore.getState();
      const derived = computeDerived(raw, store.altitudeSource, store.satellite);
      const bbox = computeBbox(raw.lat, raw.lon);
      const durationSec = raw.timeSec[raw.timeSec.length - 1] - raw.timeSec[0];

      const dataset: AircraftDataset = {
        id: datasetId,
        label,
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
    }
  });
}

/**
 * A tail id as text. Excel may hand a long numeric id back in scientific
 * notation ("2.95000000089670E+13"), which would otherwise split one aircraft
 * into several; those are expanded to their integer digits.
 */
function normalizeTail(v: string): string {
  const t = v.trim();
  if (/^[+-]?\d+(\.\d+)?e[+-]?\d+$/i.test(t)) {
    const n = Number(t);
    if (Number.isFinite(n) && Number.isInteger(n)) return BigInt(n).toString();
  }
  return t.replace(/\.0+$/, '');
}

/**
 * One file → one RawColumns per tail id, each in time order. Rows without a
 * tail id are dropped: they cannot be placed on any aircraft's trail.
 */
export function splitByTail(raw: RawColumns, tails: string[]): { tail: string; raw: RawColumns }[] {
  const byTail = new Map<string, number[]>();
  for (let i = 0; i < tails.length; i++) {
    const tail = normalizeTail(tails[i] ?? '');
    if (!tail) continue;
    let idx = byTail.get(tail);
    if (!idx) byTail.set(tail, (idx = []));
    idx.push(i);
  }

  const out: { tail: string; raw: RawColumns }[] = [];
  for (const [tail, idx] of byTail) {
    // NaN timestamps sort last; sanitizeMonotonicTimeSec forward-fills them afterwards.
    idx.sort((a, b) => {
      const ta = raw.timeSec[a], tb = raw.timeSec[b];
      if (!Number.isFinite(ta)) return Number.isFinite(tb) ? 1 : a - b;
      if (!Number.isFinite(tb)) return -1;
      return ta - tb || a - b;
    });
    const f64 = (src: Float64Array) => Float64Array.from(idx, (i) => src[i]);
    const f32 = (src: Float32Array) => Float32Array.from(idx, (i) => src[i]);
    const extras: Record<string, ExtraColumn> = {};
    for (const [col, ex] of Object.entries(raw.extras)) {
      extras[col] = ex.kind === 'numeric'
        ? { ...ex, values: f64(ex.values) }
        : { ...ex, values: idx.map((i) => ex.values[i]) };
    }
    out.push({
      tail,
      raw: {
        timeSec: f64(raw.timeSec),
        lat: f64(raw.lat),
        lon: f64(raw.lon),
        baroAlt: f64(raw.baroAlt),
        gpsAlt: f64(raw.gpsAlt),
        roll: f32(raw.roll),
        pitch: f32(raw.pitch),
        heading: f32(raw.heading),
        antMechAzimuth: f32(raw.antMechAzimuth),
        antRxElevation: f32(raw.antRxElevation),
        antTxElevation: f32(raw.antTxElevation),
        uavEsNo: f32(raw.uavEsNo),
        gdtEsNo: f32(raw.gdtEsNo),
        gdtRssi: f32(raw.gdtRssi),
        inboundDataRate: idx.map((i) => raw.inboundDataRate[i]),
        extras,
      },
    });
  }
  return out;
}

/**
 * If timestamps look like Unix epoch milliseconds, rescale to seconds. Keeps the timeline
 * absolute (playback, charts, and the scrub bar all show the real calendar timestamp) rather
 * than re-zeroing to elapsed-from-first-sample. Wall-clock-only values (hh:mm:ss …) are left as-is.
 *
 * Threshold uses ~year 2000 in Unix seconds so legacy logs (bare elapsed seconds) stay untouched.
 */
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

  if (first <= 1e12) return; // already seconds (or a non-epoch elapsed/wall-clock value)

  const scaledFirst = first / 1000;
  if (scaledFirst < UNIX_YEAR_2000_SEC) return; // not epoch-like; leave units untouched

  for (let i = 0; i < t.length; i++) {
    if (Number.isFinite(t[i])) t[i] = t[i] / 1000;
  }
}

function assembleRawColumns(
  core: Record<string, Float64Array | Float32Array | string[]>,
  extras: Record<string, { kind: 'numeric' | 'string'; label: string; values: Float64Array | string[] }>,
): RawColumns {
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
    baroAlt: asF64(core.baroAlt),
    gpsAlt: asF64(core.gpsAlt),
    roll: asF32(core.roll),
    pitch: asF32(core.pitch),
    heading: asF32(core.heading),
    antMechAzimuth: asF32(core.antMechAzimuth),
    antRxElevation: asF32(core.antRxElevation),
    antTxElevation: asF32(core.antTxElevation),
    uavEsNo: asF32(core.uavEsNo),
    gdtEsNo: asF32(core.gdtEsNo),
    gdtRssi: asF32(core.gdtRssi),
    inboundDataRate: asStrArr(core.inboundDataRate),
    extras: extrasTyped,
  };
}

export function computeDerived(
  raw: RawColumns,
  altitudeSource: AltitudeSource,
  sat: SatelliteConfig,
) {
  const n = raw.timeSec.length;
  const selectedAltFt = new Float64Array(n);
  const satAngleDeg = new Float32Array(n);
  const headingRateDegPerSec = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const gps = raw.gpsAlt[i];
    const baro = raw.baroAlt[i];
    let alt: number;
    if (altitudeSource === 'baro') alt = Number.isFinite(baro) ? baro : gps;
    else if (altitudeSource === 'gps') alt = Number.isFinite(gps) ? gps : baro;
    else alt = Number.isFinite(gps) ? gps : baro;
    selectedAltFt[i] = alt;

    const altKm = Number.isFinite(alt) ? alt * 0.0003048 : 0;
    satAngleDeg[i] = rollAdjustedSatAngleDeg(
      raw.lat[i], raw.lon[i], altKm,
      raw.heading[i], raw.pitch[i], raw.roll[i],
      sat,
    );

    if (i === 0) {
      headingRateDegPerSec[i] = 0;
    } else {
      const dt = raw.timeSec[i] - raw.timeSec[i - 1];
      if (dt <= 0) headingRateDegPerSec[i] = 0;
      else headingRateDegPerSec[i] = shortestAngleDiffDeg(raw.heading[i - 1], raw.heading[i]) / dt;
    }
  }

  return { selectedAltFt, satAngleDeg, headingRateDegPerSec };
}

export function recomputeAllDerived() {
  const store = useAircraftStore.getState();
  for (const id of store.order) {
    const a = store.aircraft[id];
    if (!a) continue;
    const derived = computeDerived(a.raw, store.altitudeSource, store.satellite);
    useAircraftStore.setState((s) => ({
      aircraft: { ...s.aircraft, [id]: { ...s.aircraft[id], derived } },
    }));
  }
}
