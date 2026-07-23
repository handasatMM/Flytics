/**
 * Excel (.xlsx / .xls / .xlsm) → CSV bridge, supernova-only.
 *
 * The CSV parser worker stays the source of truth for column profiling and
 * typed-array packing. To avoid a second parser implementation we read the
 * workbook on the main thread (Excel files are usually small enough that this
 * is fine), let the user pick which sheets to merge (SheetMergeDialog),
 * convert the merged sheet to a single CSV string, then wrap it in a File so
 * the existing import path (encoding detection, profiling, mapping dialog)
 * works unchanged.
 */

import * as XLSX from 'xlsx';
import {
  isTelemetryNavigationPair,
  joinSheetsByTimeProximity,
} from './mergeSheetsByTime';

export const EXCEL_EXTENSIONS = ['.xlsx', '.xls', '.xlsm', '.xlsb'] as const;

export type ExcelSheetInfo = {
  name: string;
  rowCount: number;
  columnCount: number;
  headers: string[];
};

export type ParsedWorkbook = {
  sheets: ExcelSheetInfo[];
  /** Original raw workbook so the merge step doesn't re-read the file. */
  workbook: XLSX.WorkBook;
};

export function isExcelFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return EXCEL_EXTENSIONS.some((ext) => name.endsWith(ext));
}

/** Read an Excel file once and return per-sheet metadata for the picker UI. */
export async function readWorkbook(file: File): Promise<ParsedWorkbook> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheets: ExcelSheetInfo[] = [];
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const range = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : null;
    const rowCount = range ? Math.max(0, range.e.r - range.s.r) : 0;
    const columnCount = range ? Math.max(0, range.e.c - range.s.c + 1) : 0;
    const headers = readSheetHeaders(ws);
    sheets.push({ name, rowCount, columnCount, headers });
  }
  return { sheets, workbook: wb };
}

/** First row of a sheet as the header list (trimmed strings, blanks dropped). */
function readSheetHeaders(ws: XLSX.WorkSheet): string[] {
  if (!ws['!ref']) return [];
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    blankrows: false,
    defval: '',
    raw: false,
  });
  const first = aoa[0] ?? [];
  return first.map((c) => String(c ?? '').trim());
}

/** Read all data rows from a worksheet as trimmed string cells. */
export function readSheetRows(ws: XLSX.WorkSheet): Record<string, string>[] {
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

/**
 * Merge selected sheets into one CSV string.
 *
 * - **Telemetry + Navigations (2 sheets):** join by time — each telemetry row gets
 *   navigation columns from the navigation row whose timestamp is closest; ties
 *   pick the latest navigation time.
 * - **Otherwise:** concatenate rows with a union of headers (legacy behaviour).
 */
export function mergeSheetsToCsvFile(
  wb: XLSX.WorkBook,
  selectedSheets: string[],
  originalFile: File,
  sheetInfos?: ExcelSheetInfo[],
): File {
  let headerOrder: string[] = [];
  let mergedRows: Record<string, string>[] = [];

  const pair =
    sheetInfos && selectedSheets.length === 2
      ? isTelemetryNavigationPair(sheetInfos, selectedSheets)
      : null;

  if (pair) {
    const joined = joinSheetsByTimeProximity(wb, pair.telemetry, pair.navigation);
    headerOrder = joined.headerOrder;
    mergedRows = joined.mergedRows;
  } else {
    const headerSet = new Set<string>();
    const sheetRows: Array<{ name: string; rows: Record<string, string>[] }> = [];

    for (const sheetName of selectedSheets) {
      const ws = wb.Sheets[sheetName];
      if (!ws) continue;
      const stringRows = readSheetRows(ws);
      for (const row of stringRows) {
        for (const key of Object.keys(row)) {
          if (!headerSet.has(key)) {
            headerSet.add(key);
            headerOrder.push(key);
          }
        }
      }
      sheetRows.push({ name: sheetName, rows: stringRows });
    }

    for (const sheet of sheetRows) {
      for (const row of sheet.rows) {
        const cells = headerOrder.map((h) => row[h] ?? '');
        if (cells.every((c) => c === '')) continue;
        mergedRows.push(
          Object.fromEntries(headerOrder.map((h, i) => [h, cells[i] ?? ''])),
        );
      }
    }
  }

  const lines: string[] = [csvJoin(headerOrder)];
  for (const row of mergedRows) {
    const cells = headerOrder.map((h) => row[h] ?? '');
    if (cells.every((c) => c === '')) continue;
    lines.push(csvJoin(cells));
  }
  const csv = lines.join('\r\n');

  // Excel cells are already decoded into JS strings (UTF-16). Writing UTF-8
  // with a BOM ensures the existing encoding-detection picks utf-8 and treats
  // any non-ASCII chars (e.g. Hebrew) correctly.
  const blob = new Blob([String.fromCharCode(0xfeff), csv], { type: 'text/csv;charset=utf-8' });
  return new File([blob], originalFile.name, {
    type: 'text/csv',
    lastModified: originalFile.lastModified,
  });
}

function csvJoin(cells: string[]): string {
  return cells.map(escapeCsvCell).join(',');
}

function escapeCsvCell(value: string): string {
  if (value === '') return '';
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}
