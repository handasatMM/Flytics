/// <reference lib="webworker" />
import * as XLSX from 'xlsx';
import { parseDsvToObjects, type CsvObjectRow, type CsvTable } from '../lib/csv/parseDsvText';
import { parseTsToSeconds } from '../lib/geo/time';
import { decodeCsvToString, type CsvTextEncoding } from '../lib/csv/encoding';
import { parseNumericCell } from '../lib/csv/parseNumber';
import { firstLineOf, hasTelemetryLines, looksLikeLogText, parseTelemetryLog } from '../lib/csv/parseTelemetryLog';

/**
 * Two-phase CSV/Excel worker.
 *
 * Text encoding:
 *   Excel / regional Windows often saves CSV as Windows-1255 (Hebrew) or
 *   Windows-1252, while the browser assumes UTF-8 if we pass a File directly
 *   to a naive parser. We read the file as bytes, decode with `TextDecoder`
 *   (auto-detect or user override), then parse with `parseDsvToObjects` (in-repo, no `d3-dsv` / `Buffer`).
 *
 * Excel (.xlsx/.xls/.xlsm):
 *   Parsed with SheetJS (`xlsx`, installed from SheetJS's own CDN — the
 *   registry npm build lags their security fixes) with `raw: false`, which
 *   yields each cell's *formatted display text* (e.g. a date-formatted cell
 *   becomes the same string Excel shows on screen), not the underlying
 *   serial number/float. That means every downstream parser here — written
 *   for CSV text — works unchanged on Excel-derived cells too, since a cell
 *   formatted as a date and a CSV column of date strings look identical by
 *   the time they reach `parseNumericCell`/`parseTsToSeconds`. Every sheet
 *   in the workbook is concatenated into one table (one dataset per file,
 *   not per sheet) — see `parseExcelToTable`.
 *
 * Terminal logs (tcp_server.log and the like):
 *   A text file is a log when it is named like one, opens with a timestamped
 *   line, or carries telemetry lines — see `readLogTable`. A log is never
 *   handed to the CSV parser: one with no telemetry in it is an error naming
 *   its first line, not a mapping dialog full of fragments of log lines.
 *   Only the telemetry lines become rows — see lib/csv/parseTelemetryLog.ts.
 *
 * Phase 1 — 'profile':
 *   Reads the first N rows, emits the header and a sample of rows
 *   so the main thread can profile columns and show the mapping UI.
 *
 * Phase 2 — 'parse':
 *   Parses the full file. Uses a `ParserMapping` provided by the caller.
 */

export type ParserMapping = {
  coreByRole: Record<string, string | null>;
  // Storage kind per core role — driven by the caller's own role registry (satellite-comms
  // or Supernova) rather than hardcoded here, so this worker serves any app's schema.
  // 'TimeSec' parses hh:mm:ss/ISO/epoch text via `parseTsToSeconds`; everything else is a
  // plain numeric or string column.
  coreRoleStorage: Record<string, 'Float64' | 'Float32' | 'string' | 'TimeSec'>;
  extras: Array<{ column: string; storage: 'Float64' | 'string'; label?: string }>;
  timestampRoleId: string;
};

type ProfileMsg = { type: 'profile'; file: File; id: string; sampleRows: number; encoding: CsvTextEncoding };
type ParseMsg = { type: 'parse'; file: File; id: string; mapping: ParserMapping; encoding: CsvTextEncoding };
type InMsg = ProfileMsg | ParseMsg;

const PROGRESS_INTERVAL = 10_000;
/** First bytes read for column profiling (headers + ~sample rows) without loading entire file. */
const PROFILE_HEAD_BYTES = 4 * 1024 * 1024;

/**
 * A log is read whole while profiling (its columns are whatever its lines
 * carry), so the table is kept for the parse step of the same import instead
 * of reading and decoding the file a second time. Keyed by import id; taken
 * out when used.
 */
const logTables = new Map<string, CsvTable>();

type Row = Record<string, string>;
type DsvResult = CsvTable;

function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

function firstContentLine(s: string): string {
  for (const line of s.split(/\r\n|\r|\n/)) {
    if (line.trim() !== '') return line;
  }
  return '';
}

/**
 * Pick field delimiter from the first non-empty line (comma, semicolon, or tab).
 * Quoted delimiters in header names are rare for telemetry; raw counts are enough here.
 */
function pickDelimiter(line: string): string {
  const comma = (line.match(/,/g) ?? []).length;
  const semi = (line.match(/;/g) ?? []).length;
  const tab = (line.match(/\t/g) ?? []).length;
  if (tab >= comma && tab >= semi && tab > 0) return '\t';
  if (semi > comma) return ';';
  return ',';
}

function parseDsv(text: string): DsvResult {
  const t = stripBom(text);
  const delim = pickDelimiter(firstContentLine(t));
  return parseDsvToObjects(t, delim);
}

function isExcelFile(file: File): boolean {
  return /\.(xlsx|xlsm|xls)$/i.test(file.name);
}

/**
 * Reads every sheet in the workbook and concatenates their rows into one
 * table — a multi-sheet Excel file is treated as one dataset split across
 * tabs (e.g. one sheet per day), not as separate imports. Sheets are
 * expected to share the same columns; if they don't, the row set is the
 * union of every sheet's headers (first-seen order) and cells missing from
 * a given sheet default to '', so nothing throws on a ragged workbook.
 */
async function parseExcelToTable(file: File): Promise<CsvTable> {
  const buf = await file.arrayBuffer();
  const workbook = XLSX.read(buf, { type: 'array' });

  const columnOrder: string[] = [];
  const columnSet = new Set<string>();
  const perSheetRows: CsvObjectRow[][] = [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    // raw: false → each cell's formatted display text (see module docstring),
    // so it matches what the CSV-text parsers below already expect.
    const rows = XLSX.utils.sheet_to_json<CsvObjectRow>(sheet, { raw: false, defval: '' });
    if (rows.length === 0) continue;
    for (const key of Object.keys(rows[0]!)) {
      if (!columnSet.has(key)) {
        columnSet.add(key);
        columnOrder.push(key);
      }
    }
    perSheetRows.push(rows);
  }

  const data: CsvObjectRow[] = [];
  for (const rows of perSheetRows) {
    for (const row of rows) {
      const o: CsvObjectRow = {};
      for (const col of columnOrder) o[col] = row[col] ?? '';
      data.push(o);
    }
  }
  const out = data as CsvTable;
  out.columns = columnOrder;
  return out;
}

function isLogFileName(file: File): boolean {
  // tcp_server.log, a rotated tcp_server.log.1, or a copy saved as .log.txt
  return /\.log(\.\d+)?$/i.test(file.name) || /\.log\./i.test(file.name);
}

/**
 * The table for a log file, or null when the file is not a log (then it is a
 * CSV). `headText` is the decoded start of the file; `fullText` is called
 * only when the whole file is needed and the head is not already all of it.
 * Throws a message for the user when the file is a log but holds no rows.
 */
async function readLogTable(
  file: File, headText: string, fullText: () => Promise<string>,
  onProgress?: (fraction: number, rows: number) => void,
): Promise<CsvTable | null> {
  if (!isLogFileName(file) && !looksLikeLogText(headText) && !hasTelemetryLines(headText)) return null;
  onProgress?.(0, 0);
  // A log's first telemetry line can sit far into the file, and its columns
  // are whatever its lines carry, so a log is read whole.
  const text = file.size <= PROFILE_HEAD_BYTES ? headText : await fullText();
  const table = parseTelemetryLog(text, onProgress);
  if (table.length > 0) return table;
  if (hasTelemetryLines(text)) {
    throw new Error('בכל שורות הטלמטריה בקובץ המיקום הוא 0,0 (אין קליטת GPS) — אין מה להציג על המפה.');
  }
  throw new Error(
    'הקובץ נראה כמו קובץ לוג, אבל לא נמצאו בו שורות טלמטריה '
    + '(שורה שמתחילה בתאריך ושעה ואחריה שדות "שם: ערך" מופרדים ב-|). '
    // The quoted line is left-to-right inside a Hebrew message: isolate it.
    + '\nהשורה הראשונה בקובץ:\n'
    + `\u2066${firstLineOf(text)}\u2069`,
  );
}

function tryHeaderRowOnly(text: string): string[] {
  const rows = parseDsv(text);
  if (rows.columns && rows.columns.length) return rows.columns;
  if (rows.length) return Object.keys(rows[0]!);
  return [];
}

function parseNumberSafe(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v !== 'string') return NaN;
  return parseNumericCell(v);
}

class Growable {
  arr: number[] = [];
  push(v: number) { this.arr.push(v); }
  toFloat64() { return Float64Array.from(this.arr); }
  toFloat32() { return Float32Array.from(this.arr); }
}

function processDataRows(
  rows: Row[],
  mapping: ParserMapping,
  coreGrow: Record<string, Growable | string[]>,
  extraGrow: Record<string, Growable | string[]>,
  w: DedicatedWorkerGlobalScope,
  id: string,
  bytesRead: number,
  totalBytes: number,
) {
  let rowCount = 0;
  const BATCH = 8_000;
  for (let o = 0; o < rows.length; o += BATCH) {
    const end = Math.min(o + BATCH, rows.length);
    for (let i = o; i < end; i++) {
      const row = rows[i];
      for (const [roleId, storage] of Object.entries(mapping.coreRoleStorage)) {
        const col = mapping.coreByRole[roleId];
        if (storage === 'TimeSec') {
          const tsStr = col ? (row[col] ?? '') : '';
          (coreGrow[roleId] as Growable).push(parseTsToSeconds(tsStr));
        } else if (storage === 'string') {
          (coreGrow[roleId] as string[]).push(col ? (row[col] ?? '') : '');
        } else {
          const n = col ? parseNumberSafe(row[col]) : NaN;
          (coreGrow[roleId] as Growable).push(n);
        }
      }
      for (const e of mapping.extras) {
        if (e.storage === 'string') {
          (extraGrow[e.column] as string[]).push(row[e.column] ?? '');
        } else {
          (extraGrow[e.column] as Growable).push(parseNumberSafe(row[e.column]));
        }
      }
      rowCount++;
    }
    if (rowCount % PROGRESS_INTERVAL < 1000 || rowCount < 1000) {
      w.postMessage({
        type: 'progress', id, rows: rowCount, bytesRead, totalBytes,
      });
    }
  }
  return rowCount;
}

async function handleProfile(msg: ProfileMsg) {
  const { file, id, sampleRows, encoding } = msg;
  const w = self as DedicatedWorkerGlobalScope;
  try {
    let headers: string[];
    let sampleData: CsvObjectRow[];
    // A log's fields are fixed, so the importer maps them itself instead of
    // asking the user in the column window.
    let isLog = false;

    if (isExcelFile(file)) {
      // Binary/zip format — can't byte-slice a "head" the way CSV does, so
      // profiling reads (and parses) the whole workbook. Excel files are
      // rarely as large as raw multi-GB CSV telemetry logs, so this is fine.
      const table = await parseExcelToTable(file);
      headers = table.columns?.length ? table.columns : (table[0] ? Object.keys(table[0]) : []);
      sampleData = table.slice(0, sampleRows);
    } else {
      const n = Math.min(PROFILE_HEAD_BYTES, file.size);
      const headBuf = await file.slice(0, n).arrayBuffer();
      const { text } = decodeCsvToString(headBuf, encoding);

      const logTable = await readLogTable(
        file, text, async () => decodeCsvToString(await file.arrayBuffer(), encoding).text,
        (fraction, rows) => w.postMessage({ type: 'log_progress', id, fraction, rows }),
      );
      isLog = logTable !== null;
      if (logTable) logTables.set(id, logTable);
      const records = logTable ?? parseDsv(text);
      headers = records.columns?.length
        ? records.columns
        : (records[0] ? Object.keys(records[0]!) : tryHeaderRowOnly(text));
      sampleData = records.slice(0, sampleRows);
    }

    if (headers.length === 0) {
      w.postMessage({ type: 'error', id, message: 'No headers found — is this a valid CSV/Excel file?' });
      return;
    }
    if (sampleData.length === 0) {
      w.postMessage({ type: 'error', id, message: 'No data rows found in the sample (file may be header-only).' });
      return;
    }
    w.postMessage({
      type: 'profile_done', id, headers, sampleRows: sampleData, isLog,
    });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    w.postMessage({ type: 'error', id, message: m || 'File profile failed' });
  }
}

async function handleParse(msg: ParseMsg) {
  const { file, id, mapping, encoding } = msg;
  const w = self as DedicatedWorkerGlobalScope;
  const totalBytes = file.size;

  const coreGrow: Record<string, Growable | string[]> = {};
  for (const [roleId, storage] of Object.entries(mapping.coreRoleStorage)) {
    coreGrow[roleId] = storage === 'string' ? [] : new Growable();
  }
  const extraGrow: Record<string, Growable | string[]> = {};
  for (const e of mapping.extras) {
    extraGrow[e.column] = e.storage === 'string' ? [] : new Growable();
  }

  let bytesRead = 0;

  try {
    let records: DsvResult;
    const cachedLog = logTables.get(id);
    logTables.delete(id);
    if (cachedLog) {
      records = cachedLog;
      bytesRead = totalBytes;
    } else if (isExcelFile(file)) {
      records = await parseExcelToTable(file);
      bytesRead = totalBytes;
    } else {
      const buf = await file.arrayBuffer();
      const { text } = decodeCsvToString(buf, encoding);
      bytesRead = totalBytes;
      records = await readLogTable(file, text, async () => text) ?? parseDsv(text);
    }
    if (records.length === 0) {
      const message = isExcelFile(file)
        ? 'No rows found in the workbook (check it has a header row and at least one data row on some sheet).'
        : 'No rows found in CSV (try another encoding or check the file is valid CSV).';
      w.postMessage({ type: 'error', id, message });
      return;
    }
    const fields = (records.columns && records.columns.length)
      ? records.columns
      : Object.keys(records[0]!);
    const missing: string[] = [];
    for (const col of Object.values(mapping.coreByRole)) {
      if (col && !fields.includes(col)) missing.push(col);
    }
    for (const e of mapping.extras) {
      if (!fields.includes(e.column)) missing.push(e.column);
    }
    if (missing.length > 0) {
      w.postMessage({
        type: 'error', id,
        message: `Mapped columns not found in file: ${missing.join(', ')}`,
      });
      return;
    }

    const rowCount = processDataRows(
      records,
      mapping,
      coreGrow,
      extraGrow,
      w,
      id,
      bytesRead,
      totalBytes,
    );

    const coreColumns: Record<string, Float64Array | Float32Array | string[]> = {};
    for (const [roleId, storage] of Object.entries(mapping.coreRoleStorage)) {
      const g = coreGrow[roleId];
      if (storage === 'string') coreColumns[roleId] = g as string[];
      else if (storage === 'Float32') coreColumns[roleId] = (g as Growable).toFloat32();
      else coreColumns[roleId] = (g as Growable).toFloat64();
    }

    const extras: Record<string, { kind: 'numeric' | 'string'; label: string; values: Float64Array | string[] }> = {};
    for (const e of mapping.extras) {
      const g = extraGrow[e.column];
      extras[e.column] = e.storage === 'string'
        ? { kind: 'string', label: e.label ?? e.column, values: g as string[] }
        : { kind: 'numeric', label: e.label ?? e.column, values: (g as Growable).toFloat64() };
    }

    const transfer: ArrayBuffer[] = [];
    for (const v of Object.values(coreColumns)) {
      if (v instanceof Float32Array || v instanceof Float64Array) transfer.push(v.buffer as ArrayBuffer);
    }
    for (const v of Object.values(extras)) {
      if (v.values instanceof Float64Array) transfer.push(v.values.buffer as ArrayBuffer);
    }

    w.postMessage(
      { type: 'done', id, coreColumns, extras, rowCount },
      transfer,
    );
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    w.postMessage({ type: 'error', id, message: m || 'Failed to read file' });
  }
}

self.onmessage = (ev: MessageEvent<InMsg>) => {
  const msg = ev.data;
  if (msg.type === 'profile') void handleProfile(msg);
  else if (msg.type === 'parse') void handleParse(msg);
};
