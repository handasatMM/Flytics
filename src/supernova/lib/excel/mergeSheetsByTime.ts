import * as XLSX from 'xlsx';
import { parseDateAndTimeToSeconds, parseTsToSeconds } from '../../../lib/geo/time';
import { exactRoleMatch, normalizeName } from '../../../lib/schema/roles';
import { SUPERNOVA_ROLES } from '../schema/roles';
import type { ExcelSheetInfo } from './parseWorkbook';

/**
 * GPS position is authoritative on the Navigation tab — when both tabs carry
 * a lat/lon-like column, the merge below keeps Navigation's copy under the
 * plain header name (so the auto-mapper's exact-match pass picks it) and
 * demotes Telemetry's copy instead of the other way around.
 */
function isPositionColumn(header: string): boolean {
  const roleId = exactRoleMatch(header, SUPERNOVA_ROLES);
  return roleId === 'lat' || roleId === 'lon';
}

function readSheetRows(ws: XLSX.WorkSheet): Record<string, string>[] {
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, {
    defval: '',
    blankrows: false,
    raw: false,
  });
  return rows.map((r) => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(r)) {
      out[String(k).trim()] = v == null ? '' : String(v);
    }
    return out;
  });
}

export type SheetRole = 'telemetry' | 'navigation' | 'other';

export type DateTimeColumns = {
  dateCol: string | null;
  timeCol: string | null;
  singleCol: string | null;
};

/** Classify workbook tabs (Telemetry vs Navigations naming). */
export function classifySheetRole(name: string, headers: string[]): SheetRole {
  const n = normalizeName(name);
  if (/telemetry|telemetr|modem|linkdata/.test(n)) return 'telemetry';
  if (/navigation|navigations|navtrack|route/.test(n)) return 'navigation';

  const norms = headers.map((h) => normalizeName(h));
  const telScore = norms.filter((h) =>
    /download|upload|latency|signal|ping|obstruction|terminal|telemetry|ipv4|uptime/.test(h),
  ).length;
  const navScore = norms.filter((h) =>
    /latitude|longitude|heading|altitude|speed|course|bearing|track/.test(h),
  ).length;
  if (telScore >= 2 && telScore >= navScore) return 'telemetry';
  if (navScore >= 2 && navScore > telScore) return 'navigation';
  return 'other';
}

export function findDateTimeColumns(headers: string[]): DateTimeColumns {
  let dateCol: string | null = null;
  let timeCol: string | null = null;
  let singleCol: string | null = null;
  for (const h of headers) {
    const k = normalizeName(h);
    if (!dateCol && (k === 'date' || k.includes('flightdate'))) dateCol = h;
    else if (!timeCol && (k === 'time' || k.includes('timeofday') || k === 'timestamp')) timeCol = h;
    else if (!singleCol && (k.includes('datetime') || k === 'ts')) singleCol = h;
  }
  return { dateCol, timeCol, singleCol };
}

export function rowTimeSec(row: Record<string, string>, cols: DateTimeColumns): number {
  if (cols.singleCol) {
    const v = row[cols.singleCol] ?? '';
    return parseTsToSeconds(v);
  }
  return parseDateAndTimeToSeconds(row[cols.dateCol ?? ''] ?? '', row[cols.timeCol ?? ''] ?? '');
}

/**
 * Among navigation rows, pick the one whose time is closest to `telemetrySec`.
 * If several are equally close, use the navigation row with the **latest** time
 * (max time among ties), per product requirement.
 */
export function pickClosestNavigationRow(
  navTimes: Float64Array,
  navRows: Record<string, string>[],
  telemetrySec: number,
): Record<string, string> | null {
  if (navRows.length === 0 || !Number.isFinite(telemetrySec)) return null;

  let bestDist = Infinity;
  let bestIdx = 0;
  for (let i = 0; i < navTimes.length; i++) {
    const t = navTimes[i];
    if (!Number.isFinite(t)) continue;
    const dist = Math.abs(t - telemetrySec);
    if (dist < bestDist - 1e-6) {
      bestDist = dist;
      bestIdx = i;
    } else if (Math.abs(dist - bestDist) <= 1e-6 && t > navTimes[bestIdx]) {
      bestIdx = i;
    }
  }
  return navRows[bestIdx] ?? null;
}

const NAV_SKIP_KEYS = new Set(['date', 'time', 'timestamp', 'datetime']);

function mergeNavColumns(
  telemetryRow: Record<string, string>,
  navRow: Record<string, string> | null,
  telemetryHeaders: string[],
  navHeaders: string[],
): Record<string, string> {
  const navNorm = new Set(navHeaders.map((h) => normalizeName(h)));
  const out: Record<string, string> = {};
  for (const h of telemetryHeaders) {
    const nk = normalizeName(h);
    const outKey = navNorm.has(nk) && isPositionColumn(h) ? `Tel ${h}` : h;
    out[outKey] = telemetryRow[h] ?? '';
  }
  if (!navRow) return out;

  const telNorm = new Set(telemetryHeaders.map((h) => normalizeName(h)));
  for (const h of navHeaders) {
    const nk = normalizeName(h);
    if (NAV_SKIP_KEYS.has(nk)) continue;
    const collides = telNorm.has(nk);
    const outKey = collides ? (isPositionColumn(h) ? h : `Nav ${h}`) : h;
    out[outKey] = navRow[h] ?? '';
  }
  return out;
}

export function isTelemetryNavigationPair(
  sheets: ExcelSheetInfo[],
  selectedNames: string[],
): { telemetry: string; navigation: string } | null {
  if (selectedNames.length !== 2) return null;
  const byName = new Map(sheets.map((s) => [s.name, s]));
  const roles = selectedNames.map((name) => ({
    name,
    role: classifySheetRole(name, byName.get(name)?.headers ?? []),
  }));
  const tel = roles.find((r) => r.role === 'telemetry');
  const nav = roles.find((r) => r.role === 'navigation');
  if (tel && nav) return { telemetry: tel.name, navigation: nav.name };

  // Fallback: two sheets with date+time but disjoint column families → join anyway.
  if (roles.every((r) => r.role === 'other')) {
    const [a, b] = selectedNames;
    const ha = byName.get(a!)?.headers ?? [];
    const hb = byName.get(b!)?.headers ?? [];
    const aTel = classifySheetRole('', ha) === 'telemetry';
    const bTel = classifySheetRole('', hb) === 'telemetry';
    if (aTel && !bTel) return { telemetry: a!, navigation: b! };
    if (bTel && !aTel) return { telemetry: b!, navigation: a! };
  }
  return null;
}

/**
 * One output row per telemetry sample; navigation fields come from the closest
 * navigation timestamp (max time on ties).
 */
export function joinSheetsByTimeProximity(
  wb: XLSX.WorkBook,
  telemetrySheet: string,
  navigationSheet: string,
): { headerOrder: string[]; mergedRows: Record<string, string>[] } {
  const telWs = wb.Sheets[telemetrySheet];
  const navWs = wb.Sheets[navigationSheet];
  if (!telWs || !navWs) {
    return { headerOrder: [], mergedRows: [] };
  }

  const telemetryRows = readSheetRows(telWs);
  const navigationRows = readSheetRows(navWs);
  if (telemetryRows.length === 0) {
    return { headerOrder: [], mergedRows: [] };
  }

  const telHeaders = Object.keys(telemetryRows[0]!);
  const navHeaders = navigationRows.length > 0 ? Object.keys(navigationRows[0]!) : [];
  const telDt = findDateTimeColumns(telHeaders);
  const navDt = findDateTimeColumns(navHeaders);

  const navTimes = new Float64Array(navigationRows.length);
  for (let i = 0; i < navigationRows.length; i++) {
    navTimes[i] = rowTimeSec(navigationRows[i]!, navDt);
  }

  const headerSet = new Set<string>();
  const headerOrder: string[] = [];
  const pushHeader = (h: string) => {
    if (!headerSet.has(h)) {
      headerSet.add(h);
      headerOrder.push(h);
    }
  };

  const navHeaderNorms = new Set(navHeaders.map((h) => normalizeName(h)));
  for (const h of telHeaders) {
    const nk = normalizeName(h);
    pushHeader(navHeaderNorms.has(nk) && isPositionColumn(h) ? `Tel ${h}` : h);
  }
  for (const h of navHeaders) {
    const nk = normalizeName(h);
    if (NAV_SKIP_KEYS.has(nk)) continue;
    const telHas = telHeaders.some((th) => normalizeName(th) === nk);
    pushHeader(telHas ? (isPositionColumn(h) ? h : `Nav ${h}`) : h);
  }

  const indexed = telemetryRows.map((row, i) => ({
    row,
    t: rowTimeSec(row, telDt),
    i,
  }));
  indexed.sort((a, b) => {
    if (Number.isFinite(a.t) && Number.isFinite(b.t)) return a.t - b.t;
    if (Number.isFinite(a.t)) return -1;
    if (Number.isFinite(b.t)) return 1;
    return a.i - b.i;
  });

  const mergedRows: Record<string, string>[] = [];
  for (const { row, t } of indexed) {
    const navRow = pickClosestNavigationRow(navTimes, navigationRows, t);
    const merged = mergeNavColumns(row, navRow, telHeaders, navHeaders);
    if (Object.values(merged).every((v) => v === '')) continue;
    mergedRows.push(merged);
  }

  return { headerOrder, mergedRows };
}
