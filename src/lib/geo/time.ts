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
 * Datetimes return Unix seconds in UTC/local per `Date.parse`. The importer then shifts them to
 * elapsed-from-first-sample when values look like epoch timestamps so playback stays compact.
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
