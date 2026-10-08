import type {
  AltitudeSeries, BatteryStats, CommsStats, FlightDebriefColumnEntry,
  FlightDebriefRawSeries, RoleBounds,
} from '../../flightdebrief/lib/apiTypes';
import type { StreamedColumns } from '../../lib/csv/streamDsvToColumns';
import { computeBbox } from '../../lib/geo/distance';
import { CONVERSION_FACTOR, SAHRON_ROLES, sahronRole } from './schema/roles';
import { splitSorties, type SortieRange, type SplitOptions } from './splitSorties';
import type { SahronAnalysis, SahronFlightBundle } from './types';
import {
  cylinderBalance, fuelBudget, groupStats, massBalance, verticalProfile, windAnalysis,
} from './stats/analysis';
import { buildEventLog, buildExceedances, buildOverview } from './stats/overview';
import { extent, firstFinite, lastFinite } from './stats/kernels';

/** Everything the streaming reader produces is a typed array, and slicing a
 * sortie out of one is a zero-copy `subarray` — which is the whole reason a
 * multi-sortie file costs no more memory than a single-sortie one. */
type TypedSeries = Float64Array | Float32Array;

export type BuildOptions = {
  fileName: string;
  /** Source column name -> role id. From auto-matching or the mapping dialog. */
  roleByColumn: Record<string, string>;
  /** Admin-configured limits, role id -> bounds. Absent means no limits set. */
  thresholdsByRole?: Record<string, RoleBounds>;
  split?: SplitOptions;
  /** Injected so a test can produce stable ids. */
  makeId?: () => string;
  now?: () => number;
};

/** Charts get a few thousand points regardless of row count, so the pairs
 * array stays small even when the flight does not. */
const FUEL_SERIES_TARGET = 4000;

/** No comms columns exist in this export, so these are structurally present
 * and semantically empty. The comms tab is hidden for סהרון rather than shown
 * full of zeros — see FlightDebriefView's platform-aware tab list. */
const EMPTY_COMMS: CommsStats = {
  main: { sustainedDisconnectCount: 0, qualityPct: null, totalDisconnectEvents: null, avgStrength: 0 },
  secondary: { sustainedDisconnectCount: 0, qualityPct: null, totalDisconnectEvents: null, avgStrength: 0 },
  sat: { sustainedDisconnectCount: 0, qualityPct: null, totalDisconnectEvents: null, avgStrength: 0, avgSatellites: 0 },
};

function sliceSeries(series: TypedSeries, range: SortieRange): TypedSeries {
  return series.subarray(range.startIdx, range.endIdx);
}

/** yyyy-mm-dd of a Unix-seconds timestamp, in UTC — the stamps carry an
 * explicit offset and are normalised to UTC when parsed, so reading them back
 * in local time would shift the date near midnight. */
function isoDate(timeSec: number): string {
  if (!Number.isFinite(timeSec)) return '';
  return new Date(timeSec * 1000).toISOString().slice(0, 10);
}

function clockLabel(timeSec: number): string {
  if (!Number.isFinite(timeSec)) return '';
  return new Date(timeSec * 1000).toISOString().slice(11, 16);
}

function batteryStats(voltage: TypedSeries | undefined): BatteryStats | null {
  if (!voltage) return null;
  const e = extent(voltage);
  if (e.n === 0) return null;
  const initialV = firstFinite(voltage);
  const finalV = lastFinite(voltage);
  const dropV = initialV - finalV;
  return {
    initialV,
    finalV,
    minV: e.min,
    maxV: e.max,
    avgV: e.mean,
    dropV,
    dropPct: initialV !== 0 ? (dropV / initialV) * 100 : 0,
  };
}

/**
 * The hottest cylinder at each instant, which is what a single "engine
 * temperature" reading should mean on a multi-cylinder engine: the limiting
 * cylinder is the one that matters, and averaging the three would hide exactly
 * the cylinder that is running away.
 */
function hottestCylinder(seriesByRole: Record<string, TypedSeries>, rows: number): Float32Array | null {
  const present = ['cht1', 'cht2', 'cht3']
    .map((id) => seriesByRole[id])
    .filter((s): s is TypedSeries => s !== undefined);
  if (present.length === 0) return null;
  const out = new Float32Array(rows);
  for (let i = 0; i < rows; i++) {
    let hottest = -Infinity;
    for (const series of present) {
      const v = series[i]!;
      if (Number.isFinite(v) && v > hottest) hottest = v;
    }
    out[i] = hottest === -Infinity ? NaN : hottest;
  }
  return out;
}

/** Fuel burn as [timeMs, L/h] pairs, matching the shape שובל's backend sends.
 * This source reports flow directly, so unlike שובל (which differentiates a
 * tank level) it needs no derivative — only L/min to L/h and thinning. */
function fuelRatePairs(flow: TypedSeries | undefined, timeSec: TypedSeries): [number, number][] {
  if (!flow) return [];
  const n = Math.min(flow.length, timeSec.length);
  if (n === 0) return [];
  const stride = Math.max(1, Math.ceil(n / FUEL_SERIES_TARGET));
  const out: [number, number][] = [];
  for (let i = 0; i < n; i += stride) {
    const rate = flow[i]!;
    const t = timeSec[i]!;
    if (!Number.isFinite(rate) || !Number.isFinite(t)) continue;
    out.push([t * 1000, rate * 60]);
  }
  return out;
}

/**
 * Turns one parsed file into one bundle per sortie.
 *
 * Pure: no DOM, no worker, no network — so it runs identically inside the
 * worker and inside a Node test.
 */
export function buildSahronFlights(
  parsed: StreamedColumns,
  options: BuildOptions,
): SahronFlightBundle[] {
  const makeId = options.makeId ?? (() => crypto.randomUUID());
  const now = options.now ?? (() => Date.now());
  const thresholdsByRole = options.thresholdsByRole ?? {};

  // role id -> the whole file's column, before splitting.
  const wholeFileByRole: Record<string, TypedSeries> = {};
  for (const [column, roleId] of Object.entries(options.roleByColumn)) {
    const series = parsed.numeric[column];
    if (series) wholeFileByRole[roleId] = series;
  }

  const timeSec = wholeFileByRole.timestamp;
  if (!timeSec) {
    throw new Error('לא נמצאה עמודת חותמת זמן — לא ניתן לפצל את הקובץ לגיחות.');
  }

  const extraColumns = parsed.headers.filter((h) => !(h in options.roleByColumn));
  const ranges = splitSorties(timeSec, options.split);
  if (ranges.length === 0) {
    throw new Error('לא נמצאה גיחה בקובץ — כל קטע היה קצר מדי או חסר חותמות זמן.');
  }

  return ranges.map((range, index) => {
    const rows = range.endIdx - range.startIdx;

    const seriesByRole: Record<string, TypedSeries> = {};
    for (const [roleId, series] of Object.entries(wholeFileByRole)) {
      seriesByRole[roleId] = sliceSeries(series, range);
    }
    const time = seriesByRole.timestamp!;

    // Every column, mapped or not, so the personal dashboard's picker sees the
    // whole file rather than only what happens to have a role.
    const columnsByName: Record<string, FlightDebriefColumnEntry> = {};
    for (const header of parsed.headers) {
      const roleId = options.roleByColumn[header];
      const role = roleId ? sahronRole(roleId) : undefined;
      const label = role?.label ?? header;
      const numeric = parsed.numeric[header];
      if (numeric) {
        columnsByName[header] = { kind: 'numeric', label, values: sliceSeries(numeric, range) };
        continue;
      }
      const dict = parsed.dict[header];
      if (dict) {
        // Expanded back to strings because that is what the dashboard's table
        // and KPI cards consume. It is affordable precisely because the column
        // is low-cardinality: every row points at one of a handful of interned
        // strings, so the cost is one pointer per row, not one string per row.
        const values: string[] = new Array(rows);
        for (let i = 0; i < rows; i++) {
          values[i] = dict.dictionary[dict.codes[range.startIdx + i]!] ?? '';
        }
        columnsByName[header] = { kind: 'string', label, values };
      }
    }

    const altitudeSeries: AltitudeSeries[] = [];
    if (seriesByRole.altitudeGps && extent(seriesByRole.altitudeGps).n > 0) {
      altitudeSeries.push({ id: 'gps', label: 'גובה GPS', values: seriesByRole.altitudeGps });
    }
    if (seriesByRole.altitude && extent(seriesByRole.altitude).n > 0) {
      altitudeSeries.push({ id: 'altitude', label: 'גובה ברומטרי', values: seriesByRole.altitude });
    }
    const primaryAltitude = altitudeSeries[0]?.values ?? new Float64Array(0);

    const engineTempC = hottestCylinder(seriesByRole, rows);
    const empty = new Float64Array(0);

    const raw: FlightDebriefRawSeries = {
      timeSec: time,
      lat: seriesByRole.lat ?? empty,
      lon: seriesByRole.lon ?? empty,
      altitude: primaryAltitude,
      altitudeSeries,
      speedKmh: seriesByRole.groundSpeed ?? empty,
      // No litres-remaining column exists: this source reports fuel as a mass
      // in kilograms plus a cumulative litres counter. Converting kg to litres
      // needs a fuel density that is not in the file, and a guessed density
      // would read as a measurement — so this stays empty and the fuel tab
      // shows the real figures in their real units instead.
      fuelLiters: empty,
      batteryVoltage: seriesByRole.busVoltage ?? empty,
      engineTempC: engineTempC ?? empty,
      channel1Quality: empty,
      channel2Quality: empty,
      channel3Quality: empty,
      columnsByName,
    };

    const exceedances = buildExceedances(seriesByRole, time, thresholdsByRole);
    const overview = buildOverview(seriesByRole, time, rows, exceedances.length);
    const eventLog = buildEventLog(seriesByRole, time, exceedances);

    const analysis: SahronAnalysis = {
      groups: groupStats(seriesByRole),
      cylinders: cylinderBalance(seriesByRole, time),
      fuelBudget: fuelBudget(seriesByRole, time),
      massBalance: massBalance(seriesByRole),
      wind: windAnalysis(seriesByRole),
      verticalProfile: verticalProfile(seriesByRole, time),
      seriesByRole,
    };

    const lat = seriesByRole.lat;
    const lon = seriesByRole.lon;
    const bbox = lat && lon
      ? computeBbox(
        lat instanceof Float64Array ? lat : Float64Array.from(lat),
        lon instanceof Float64Array ? lon : Float64Array.from(lon),
      )
      : { minLat: 0, maxLat: 0, minLon: 0, maxLon: 0 };

    const date = isoDate(range.startTimeSec);
    const sortieId = ranges.length > 1 ? String(index + 1) : '';

    return {
      id: makeId(),
      label: ranges.length > 1
        ? `${date} ${clockLabel(range.startTimeSec)} (גיחה ${index + 1} מתוך ${ranges.length})`
        : `${date} ${clockLabel(range.startTimeSec)}`,
      meta: {
        fileName: options.fileName,
        rowCount: rows,
        durationSec: overview.durationSec,
        loadedAt: now(),
        bbox,
        tailNumber: '',
        sortieId,
        platformType: 'sahron',
        date,
        sourceTotalRowCount: null,
        mapping: { roleByColumn: options.roleByColumn, extraColumns },
      },
      raw,
      stats: {
        overview,
        // Left empty deliberately: this field's labels are the generic
        // "מצב טיסה 1/2/3", which would be actively wrong for a climb. The
        // climb/cruise/descent breakdown lives in `sahron.verticalProfile`
        // with its own names, shown in the air-data tab.
        flightPhases: [],
        flightModeSegments: null,
        eventLog,
        exceedances,
        comms: EMPTY_COMMS,
        battery: batteryStats(seriesByRole.busVoltage),
        // No tank-capacity column in this export; the real fuel figures are in
        // `sahron.fuelBudget`, in the units the source actually reports.
        fuelEngine: { capacityL: 0, fuelAtTakeoffL: 0, fuelAtLandingL: 0 },
        fuelConsumptionSeries: fuelRatePairs(seriesByRole.fuelFlow, time),
      },
      sahron: analysis,
    };
  });
}

/** The storage plan the streaming reader needs, derived from the role wiring.
 * Shared by the worker and by tests so both parse a file the same way. */
export function sahronStoragePlan(
  headers: string[],
  roleByColumn: Record<string, string>,
  isTextColumn: (header: string) => boolean,
): { storage: Record<string, 'Float64' | 'Float32' | 'TimeSec' | 'dict'>; scale: Record<string, number> } {
  const storage: Record<string, 'Float64' | 'Float32' | 'TimeSec' | 'dict'> = {};
  const scale: Record<string, number> = {};
  for (const header of headers) {
    const roleId = roleByColumn[header];
    const role = roleId ? sahronRole(roleId) : undefined;
    if (role) {
      storage[header] = role.dataType === 'timestamp'
        ? 'TimeSec'
        : role.storage === 'Float64' ? 'Float64' : 'Float32';
      if (role.convert) scale[header] = CONVERSION_FACTOR[role.convert];
      continue;
    }
    // Unmapped columns are still kept, so a personal dashboard can chart them.
    storage[header] = isTextColumn(header) ? 'dict' : 'Float64';
  }
  return { storage, scale };
}

export { SAHRON_ROLES };
