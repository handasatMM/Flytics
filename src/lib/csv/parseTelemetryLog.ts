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
 *
 * Deliberately loose about everything around the pairs: the timestamp may sit
 * in brackets or use another date order, the level may be `- DEBUG -` or
 * `[DEBUG]`, pairs may be split by `|` or `;` and written `Key: v` or
 * `Key=v`. A line is telemetry when it starts with a date-time and carries at
 * least three pairs — nothing else in a log or a CSV looks like that.
 */

/** A date and time at the start of a line, in the orders logs actually use. */
const LINE_TS = /^\s*\[?\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})[ T]+(\d{1,2}:\d{2}:\d{2})(?:[,.](\d+))?/;
/** The last `Key: value` / `Key=value` in a segment — the first pair shares
 * its segment with the line's prefix, so it is matched from the end. */
const PAIR_AT_END = /([A-Za-z][\w./-]*)\s*[:=]\s*([^:=]*?)\s*$/;
const PAIR_WHOLE = /^\s*([A-Za-z][\w./ -]*?)\s*[:=]\s*(.*?)\s*$/;
/** A data line carries at least this many pairs. */
const MIN_PAIRS = 3;

export const LOG_TIMESTAMP_COLUMN = 'Timestamp';

function isoTimestamp(date: string, time: string, frac: string | undefined): string {
  const parts = date.split(/[-/.]/);
  // yyyy-mm-dd stays; dd/mm/yyyy (the Israeli order) is turned around.
  const [y, m, d] = parts[0]!.length === 4 ? parts : [parts[2]!, parts[1]!, parts[0]!];
  const iso = `${y}-${m!.padStart(2, '0')}-${d!.padStart(2, '0')} ${time.padStart(8, '0')}`;
  return frac ? `${iso}.${frac}` : iso;
}

function telemetryPairs(line: string): { ts: string; pairs: [string, string][] } | null {
  const t = LINE_TS.exec(line);
  if (!t) return null;
  const rest = line.slice(t[0].length);
  const sep = rest.includes('|') ? '|' : ';';
  const parts = rest.split(sep);
  if (parts.length < MIN_PAIRS) return null;
  const pairs: [string, string][] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = (i === 0 ? PAIR_AT_END : PAIR_WHOLE).exec(parts[i]!);
    if (!p) {
      // A trailing empty segment ("… | ") is not a malformed pair.
      if (i === parts.length - 1 && parts[i]!.trim() === '') continue;
      return null;
    }
    pairs.push([p[1]!.trim(), p[2]!]);
  }
  return pairs.length >= MIN_PAIRS ? { ts: isoTimestamp(t[1]!, t[2]!, t[3]), pairs } : null;
}

/** Each line, with the offset just past it (for progress). */
function* linesWithEnd(text: string): Generator<[string, number]> {
  let start = 0;
  while (start < text.length) {
    let end = text.indexOf('\n', start);
    if (end < 0) end = text.length;
    yield [text.charCodeAt(end - 1) === 13 ? text.slice(start, end - 1) : text.slice(start, end), end];
    start = end + 1;
  }
}

function* lines(text: string): Generator<string> {
  for (const [line] of linesWithEnd(text)) yield line;
}

/** How often, at most, a long read reports its progress. */
const PROGRESS_MS = 50;

/** True when the text holds telemetry lines, wherever they first appear. */
export function hasTelemetryLines(text: string): boolean {
  for (const line of lines(text)) if (telemetryPairs(line)) return true;
  return false;
}

/**
 * True when the text reads as a log rather than a CSV: its first line starts
 * with a date-time. A CSV's first line is its header, which never does — even
 * when every data row below it starts with a timestamp. Used to refuse
 * falling back to CSV when a log has no telemetry lines.
 */
export function looksLikeLogText(text: string): boolean {
  return LINE_TS.test(firstLineOf(text));
}

/** The file's first non-empty line, shortened — quoted in error messages so
 * an unrecognised format can be seen and supported. */
export function firstLineOf(text: string): string {
  for (const line of lines(text)) {
    const t = line.trim();
    if (t) return t.length > 160 ? `${t.slice(0, 160)}…` : t;
  }
  return '';
}

/**
 * One row per telemetry line. Columns are the union of every line's keys in
 * first-seen order. Lines within a degree of 0,0 are dropped: that is the
 * terminal without a GPS fix (0.0, or a few thousandths either side whatever
 * GPS_Status says), and on the map it would pull the trail to the Gulf of
 * Guinea.
 *
 * `onProgress` is told how far through the text the reading is (0–1) and how
 * many rows it has so far — at most every PROGRESS_MS, so a big log does not
 * flood the caller.
 */
export function parseTelemetryLog(
  text: string,
  onProgress?: (fraction: number, rows: number) => void,
): CsvTable {
  const columns: string[] = [LOG_TIMESTAMP_COLUMN];
  const seen = new Set(columns);
  const rows: CsvObjectRow[] = [];
  let lastReport = Date.now();
  let lineNo = 0;

  for (const [line, end] of linesWithEnd(text)) {
    if (onProgress && (++lineNo & 255) === 0) {
      const now = Date.now();
      if (now - lastReport >= PROGRESS_MS) { lastReport = now; onProgress(end / text.length, rows.length); }
    }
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

  onProgress?.(1, rows.length);
  correctReversedMount(rows);

  const out = rows.map((r) => {
    const o: CsvObjectRow = {};
    for (const c of columns) o[c] = r[c] ?? '';
    return o;
  }) as CsvTable;
  out.columns = columns;
  return out;
}

/**
 * The platform2 terminals are mounted facing the tail: their Yaw_Angle is
 * 180° from where the aircraft points, and Roll_Angle / Pitch_Angle have the
 * wrong sign (a 180° turn about the vertical axis flips both). Measured on
 * tcp_server.log: yaw+180 matches the direction of travel on 99% of straight
 * legs, and the bank opposes the turn on 98% of turning samples. Left as is,
 * the plane on the map flies tail-first and leans out of its turns.
 *
 * Decided per terminal from its own track — yaw against the direction it
 * actually moves — so a terminal mounted the right way round, or a later NMS
 * that corrects this itself, is left alone. A terminal that never flies
 * straight long enough to tell follows the other terminals in the file, and
 * with no evidence at all the known mounting (reversed) is assumed.
 */
const YAW = 'Yaw_Angle', ROLL = 'Roll_Angle', PITCH = 'Pitch_Angle';
/** Straight-leg samples a terminal needs before its own track decides. */
const MIN_EVIDENCE = 10;

function correctReversedMount(rows: CsvObjectRow[]): void {
  if (rows.length === 0 || !(YAW in rows[0]!)) return;
  const byTerminal = new Map<string, CsvObjectRow[]>();
  for (const r of rows) {
    const id = r.Terminal_Long_ID ?? '';
    let list = byTerminal.get(id);
    if (!list) byTerminal.set(id, (list = []));
    list.push(r);
  }

  const votes = new Map<string, { reversed: number; forward: number }>();
  let fileReversed = 0, fileForward = 0;
  for (const [id, list] of byTerminal) {
    const v = mountVotes(list);
    votes.set(id, v);
    fileReversed += v.reversed; fileForward += v.forward;
  }
  const fileSaysReversed = fileReversed + fileForward < MIN_EVIDENCE || fileReversed >= fileForward;

  for (const [id, list] of byTerminal) {
    const v = votes.get(id)!;
    const reversed = v.reversed + v.forward >= MIN_EVIDENCE ? v.reversed > v.forward : fileSaysReversed;
    if (!reversed) continue;
    for (const r of list) {
      r[YAW] = mapNumber(r[YAW], (y) => wrap180(y + 180));
      if (ROLL in r) r[ROLL] = mapNumber(r[ROLL], (x) => -x);
      if (PITCH in r) r[PITCH] = mapNumber(r[PITCH], (x) => -x);
    }
  }
}

/** Straight, flying legs where the yaw agrees with the direction of travel
 * as read (`forward`) or turned around (`reversed`). */
function mountVotes(list: CsvObjectRow[]): { reversed: number; forward: number } {
  let reversed = 0, forward = 0;
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1]!, b = list[i]!;
    const dt = (Date.parse(b[LOG_TIMESTAMP_COLUMN]!.replace(' ', 'T')) - Date.parse(a[LOG_TIMESTAMP_COLUMN]!.replace(' ', 'T'))) / 1000;
    if (!(dt > 0 && dt <= 30)) continue;
    const lat1 = Number(a.Location_Lat), lon1 = Number(a.Location_Long);
    const lat2 = Number(b.Location_Lat), lon2 = Number(b.Location_Long);
    const ya = Number(a[YAW]), yb = Number(b[YAW]);
    if (![lat1, lon1, lat2, lon2, ya, yb].every(Number.isFinite)) continue;
    const dN = (lat2 - lat1) * 111_320;
    const dE = (lon2 - lon1) * 111_320 * Math.cos((lat1 * Math.PI) / 180);
    const speed = Math.hypot(dN, dE) / dt;
    // Flying (not parked, not a position jump) and not mid-turn.
    if (speed < 15 || speed > 150) continue;
    const turn = wrap180(yb - ya);
    if (Math.abs(turn) > 40) continue;
    const course = (Math.atan2(dE, dN) * 180) / Math.PI;
    const err = Math.abs(wrap180(ya + turn / 2 - course));
    if (err < 60) forward++;
    else if (err > 120) reversed++;
  }
  return { reversed, forward };
}

function wrap180(deg: number): number {
  return ((((deg + 180) % 360) + 360) % 360) - 180;
}

function mapNumber(v: string | undefined, f: (x: number) => number): string {
  const s = v?.trim();
  if (!s) return v ?? '';
  const n = Number(s);
  return Number.isFinite(n) ? String(Math.round(f(n) * 1000) / 1000) : v!;
}

function isNoFix(row: CsvObjectRow): boolean {
  const lat = row.Location_Lat?.trim(), lon = row.Location_Long?.trim();
  return !!lat && !!lon && Math.abs(Number(lat)) < 1 && Math.abs(Number(lon)) < 1;
}
