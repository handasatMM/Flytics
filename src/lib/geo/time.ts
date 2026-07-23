import { parseNumericCell } from '../csv/parseNumber';

function partSeconds(p: string): number {
  return parseNumericCell(p);
}

/**
 * Calendar date/time → Unix seconds (UTC-aware via Date.parse).
 * Supports ISO (`2024-01-15T10:30:00`, `2024-01-15 10:30:00`, trailing Z / offset).
 */
function tryParseAbsoluteDateTimeUnixSeconds(s: string): number {
  const t = s.trim();
  if (!t) return NaN;

  const hasDateHint =
    /\d{4}-\d{2}-\d{2}/.test(t) ||
    /\d{4}\/\d{2}\/\d{2}/.test(t) ||
    /\d{2}\/\d{2}\/\d{4}/.test(t);

  // ISO requires a date portion — avoid treating bare clock times as dates.
  if (!hasDateHint && !/[Tt]\s*\d/.test(t)) return NaN;

  let normalized = t.replace(/^(\d{4}-\d{2}-\d{2})(?:\s+|T)(.+)$/, '$1T$2');
  normalized = normalized.replace(
    /^(\d{4}\/\d{2}\/\d{2})(?:\s+|T)(.+)$/,
    (_, d: string, rest: string) => `${d.replace(/\//g, '-')}T${rest}`,
  );
  // dd/mm/yyyy (common in regional CSV) → ISO date before Date.parse
  normalized = normalized.replace(
    /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+|T)(.+)$/,
    (_, day, month, year, rest) => `${year}-${month}-${day}T${rest}`,
  );

  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms)) return NaN;
  return ms / 1000;
}

/**
 * Parse hh:mm:ss (or h:mm:ss, mm:ss, seconds), numeric epoch seconds, or calendar datetime → seconds.
 *
 * Datetimes return Unix seconds in UTC/local per `Date.parse`. These stay absolute — the importer
 * only rescales ms→s units, it never re-zeroes to elapsed-from-first-sample, so the timeline and
 * charts can show the real calendar timestamp from the file.
 *
 * Uses `parseNumericCell` for colon fragments so EU/IL comma decimals work (same as lat/lon).
 */
export function parseTsToSeconds(ts: string): number {
  if (typeof ts !== 'string') return NaN;
  const s = ts.trim();
  if (s === '') return NaN;

  const absolute = tryParseAbsoluteDateTimeUnixSeconds(s);
  if (Number.isFinite(absolute)) return absolute;

  if (!s.includes(':')) {
    const n = partSeconds(s);
    return Number.isFinite(n) ? n : NaN;
  }
  const parts = s.split(':');
  if (parts.length === 2) {
    const m = partSeconds(parts[0]);
    const sec = partSeconds(parts[1]);
    if (!Number.isFinite(m) || !Number.isFinite(sec)) return NaN;
    return m * 60 + sec;
  }
  if (parts.length === 3) {
    const h = partSeconds(parts[0]);
    const m = partSeconds(parts[1]);
    const sec = partSeconds(parts[2]);
    if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(sec)) return NaN;
    return h * 3600 + m * 60 + sec;
  }
  return NaN;
}

/**
 * Combine a separate date string + time-of-day string → Unix seconds. Used by
 * the supernova Excel sheet-merge feature (lib/excel/mergeSheetsByTime.ts) to
 * get a comparable timestamp per row straight from raw sheet cells, before
 * those cells ever reach the schema-mapping pipeline.
 */
export function parseDateAndTimeToSeconds(dateStr: string, timeStr: string): number {
  const d = (dateStr ?? '').trim();
  const t = (timeStr ?? '').trim();
  if (!d && !t) return NaN;
  if (d && t) {
    const combined = `${d} ${t}`;
    const abs = tryParseAbsoluteDateTimeUnixSeconds(combined);
    if (Number.isFinite(abs)) return abs;
    return tryParseAbsoluteDateTimeUnixSeconds(`${d}T${t}`);
  }
  if (t) return parseTsToSeconds(t);
  return tryParseAbsoluteDateTimeUnixSeconds(d);
}

/** Inverse: seconds → hh:mm:ss for display. */
export function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '--:--:--';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

const UNIX_YEAR_2000_SEC = 946684800;

/** True when `sec` looks like a real epoch timestamp rather than a bare elapsed/duration value. */
export function isAbsoluteEpochSeconds(sec: number): boolean {
  return Number.isFinite(sec) && sec >= UNIX_YEAR_2000_SEC;
}

/** Full calendar date-time (local) for absolute epoch seconds. */
export function formatAbsoluteTimestamp(sec: number): string {
  if (!Number.isFinite(sec)) return '--';
  const d = new Date(sec * 1000);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Clock-of-day only (HH:MM:SS) — compact axis ticks for absolute timestamps. */
export function formatClockTime(sec: number): string {
  if (!Number.isFinite(sec)) return '--:--:--';
  const d = new Date(sec * 1000);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Formats a timeline value for display: full calendar date-time when the file provided a real
 * absolute timestamp, otherwise falls back to elapsed hh:mm:ss (bare elapsed-seconds or
 * wall-clock-only columns with no date info).
 */
export function formatTimestamp(sec: number): string {
  return isAbsoluteEpochSeconds(sec) ? formatAbsoluteTimestamp(sec) : formatSeconds(sec);
}

/** Local wall-clock string for an `<input type="datetime-local">` from absolute epoch seconds. */
export function toDatetimeLocalValue(sec: number): string {
  if (!Number.isFinite(sec)) return '';
  const d = new Date(sec * 1000);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Inverse of `toDatetimeLocalValue` — parses its value (local wall-clock, no timezone) back to epoch seconds. */
export function fromDatetimeLocalValue(value: string): number {
  if (!value) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms / 1000 : NaN;
}

/**
 * Forward-fill NaN timestamps and keep the series monotonic so playback interpolation
 * (binary search over timeSec) never produces NaN alpha from a bad/missing timestamp
 * row. Shared by every importer (satellite-comms, Supernova, …) since it's pure
 * housekeeping with no app-specific schema knowledge.
 */
export function sanitizeMonotonicTimeSec(t: Float64Array): void {
  if (t.length === 0) return;
  let last = Number.isFinite(t[0]) ? t[0] : 0;
  for (let i = 0; i < t.length; i++) {
    if (!Number.isFinite(t[i])) t[i] = last;
    else last = t[i];
  }
  for (let i = 1; i < t.length; i++) {
    if (t[i] < t[i - 1]) t[i] = t[i - 1];
  }
}
