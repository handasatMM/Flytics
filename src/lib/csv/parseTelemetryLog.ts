import type { CsvObjectRow, CsvTable } from './parseDsvText';

/**
 * Reads a terminal-server text log (the NMS `tcp_server.log`) into the same
 * table a CSV or Excel file becomes, so the rest of the import — profiling,
 * the mapping dialog, the split per Terminal_Long_ID — runs unchanged.
 *
 * Only the telemetry lines are data:
 *
 *   2026-04-04 16:34:41,185 - DEBUG - nms_build_telemetry: Terminal_Long_ID: 295… | Location_Lat: 31.2 | …
 *
 * Each becomes one row: the line's own timestamp as `Timestamp`, plus every
 * `Key: value` pair. Everything else in the log (logins, opcode warnings,
 * connection notices) is skipped. The field names are the ones the platform's
 * Excel export already uses, so the role synonyms match them as they are.
 */

/** `2026-03-31 15:16:53,840 - INFO - …` — Python logging's default layout. */
const LOG_PREFIX = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[,.]\d+)?\s+-\s+[A-Z]+\s+-\s/;
const LINE_HEAD = /^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2})(?:[,.](\d+))?\s+-\s+\w+\s+-\s+[^:|]*?:\s+(.*)$/;
const PAIR = /^\s*([A-Za-z][\w./ -]*?)\s*:\s*(.*?)\s*$/;
/** A data line carries at least this many `Key: value` pairs. */
const MIN_PAIRS = 3;

export const LOG_TIMESTAMP_COLUMN = 'Timestamp';

function telemetryPairs(line: string): { ts: string; pairs: [string, string][] } | null {
  const m = LINE_HEAD.exec(line);
  if (!m) return null;
  const parts = m[3]!.split('|');
  if (parts.length < MIN_PAIRS) return null;
  const pairs: [string, string][] = [];
  for (const part of parts) {
    const p = PAIR.exec(part);
    if (!p) return null;
    pairs.push([p[1]!, p[2]!]);
  }
  // Python logging writes milliseconds after a comma; Date.parse wants a dot.
  return { ts: m[2] ? `${m[1]}.${m[2]}` : m[1]!, pairs };
}

/**
 * True when the text is a log rather than a CSV — judged by its first line,
 * since a log can run hundreds of kilobytes of connection noise before its
 * first telemetry line, and a CSV header never looks like a log line.
 */
export function looksLikeTelemetryLog(text: string): boolean {
  const start = text.search(/\S/);
  return start >= 0 && LOG_PREFIX.test(text.slice(start, start + 200));
}

/**
 * One row per telemetry line. Columns are the union of every line's keys in
 * first-seen order. Lines within a degree of 0,0 are dropped: that is the
 * terminal without a GPS fix (0.0, or a few thousandths either side whatever
 * GPS_Status says), and on the map it would pull the trail to the Gulf of
 * Guinea.
 */
export function parseTelemetryLog(text: string): CsvTable {
  const columns: string[] = [LOG_TIMESTAMP_COLUMN];
  const seen = new Set(columns);
  const rows: CsvObjectRow[] = [];

  for (const line of text.split(/\r\n|\r|\n/)) {
    const t = telemetryPairs(line);
    if (!t) continue;
    const row: CsvObjectRow = { [LOG_TIMESTAMP_COLUMN]: t.ts };
    for (const [k, v] of t.pairs) {
      row[k] = v;
      if (!seen.has(k)) { seen.add(k); columns.push(k); }
    }
    if (isNoFix(row)) continue;
    rows.push(row);
  }

  const out = rows.map((r) => {
    const o: CsvObjectRow = {};
    for (const c of columns) o[c] = r[c] ?? '';
    return o;
  }) as CsvTable;
  out.columns = columns;
  return out;
}

function isNoFix(row: CsvObjectRow): boolean {
  const lat = row.Location_Lat?.trim(), lon = row.Location_Long?.trim();
  return !!lat && !!lon && Math.abs(Number(lat)) < 1 && Math.abs(Number(lon)) < 1;
}
