/**
 * Excel (.xlsx / .xls / .xlsm / .xlsb) → CSV bridge for Flight Debrief.
 *
 * The Flight Debrief backend only speaks CSV — it decodes the upload as text
 * and splits on a delimiter. Handed a real workbook it doesn't error: it reads
 * the ZIP container's header bytes as a column name and reports a one-column
 * file, which is far worse than a refusal. So the conversion happens here,
 * before the bytes ever leave the browser.
 *
 * Converting client-side rather than adding a Python Excel parser keeps the
 * backend single-format and adds no dependency to the offline bundle or the
 * container image — `xlsx` is already bundled for Supernova.
 *
 * This is deliberately simpler than Supernova's bridge (which offers a
 * sheet-merge dialog): a flight export is one table, so this takes the single
 * sheet with data and names it in the returned file so the mapping screen can
 * show which sheet was read.
 */

import * as XLSX from 'xlsx';

export const EXCEL_EXTENSIONS = ['.xlsx', '.xls', '.xlsm', '.xlsb'] as const;

export function isExcelFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return EXCEL_EXTENSIONS.some((ext) => name.endsWith(ext));
}

/**
 * Returns a CSV `File` for an Excel upload, or the original file untouched if
 * it isn't Excel — so callers can pipe every upload through this
 * unconditionally and can't forget to.
 */
export async function toCsvFile(file: File): Promise<File> {
  if (!isExcelFile(file)) return file;

  const buffer = await file.arrayBuffer();
  // `cellDates` makes SheetJS hand back real Dates for date-formatted cells
  // instead of Excel's serial day numbers. Without it a timestamp column
  // arrives as e.g. "46205.26" — which parses as a plain number and silently
  // produces a flight starting in 1970.
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });

  const sheetName = pickSheetName(workbook);
  if (!sheetName) {
    throw new Error('הקובץ לא מכיל גיליון עם נתונים.');
  }

  const sheet = workbook.Sheets[sheetName];
  stringifyDateCells(sheet);
  const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false });

  const base = file.name.replace(/\.[^.]+$/, '');
  const label = workbook.SheetNames.length > 1 ? `${base} (${sheetName}).csv` : `${base}.csv`;
  return new File([csv], label, { type: 'text/csv' });
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/**
 * Rewrites every date cell as an unambiguous `yyyy-mm-dd hh:mm:ss.mmm` string,
 * in place, before the sheet is serialized.
 *
 * Necessary because `sheet_to_csv` renders a date cell through the number
 * format the cell carries, and the `dateNF` option only fills in for cells
 * that have none. A timestamp column saved with Excel's default short-date
 * format therefore serialized as "7/2/26" — the time silently discarded,
 * every row collapsing to midnight, and the flight coming out with a duration
 * of zero. Formatting the cells ourselves removes the dependency on whatever
 * format the authoring machine happened to apply.
 *
 * Reads the Date through its UTC getters, which is what actually round-trips
 * the value: an Excel serial datetime carries no timezone, and SheetJS
 * materializes it as the instant whose *UTC* components equal the naive
 * wall-clock in the file. Verified against a known serial — 46205.25, i.e.
 * 2026-07-02 06:00:00 — which reads back as 06:00 via UTC getters and 09:00
 * via local ones on a UTC+3 machine. Local getters would therefore shift every
 * timestamp in the flight by the viewer's own offset.
 */
function stringifyDateCells(sheet: XLSX.WorkSheet): void {
  for (const address of Object.keys(sheet)) {
    if (address.startsWith('!')) continue;
    const cell = sheet[address] as XLSX.CellObject;
    if (cell?.t !== 'd' || !(cell.v instanceof Date)) continue;
    const d = cell.v;
    cell.t = 's';
    cell.v = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} `
      + `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
      + `.${pad(d.getUTCMilliseconds(), 3)}`;
    // Drop the numeric format and any cached render so neither can override
    // the string we just set.
    delete cell.z;
    delete cell.w;
  }
}

/** The sheet holding the flight table: the one with the most rows. Picking by
 * size rather than by position handles workbooks that lead with a cover or
 * legend sheet, which would otherwise be imported as the whole flight. */
function pickSheetName(workbook: XLSX.WorkBook): string | null {
  let best: string | null = null;
  let bestRows = 0;
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet || !sheet['!ref']) continue;
    const rows = XLSX.utils.decode_range(sheet['!ref']).e.r;
    // A header row alone isn't data.
    if (rows >= 1 && rows > bestRows) {
      bestRows = rows;
      best = name;
    }
  }
  return best;
}
