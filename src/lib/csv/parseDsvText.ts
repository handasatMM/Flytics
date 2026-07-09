/**
 * Delimiter-separated values parse, ported from d3-dsv (ISC) `parseRows` with
 * no `new Function` / `eval` — in-repo so the worker has no `d3-dsv` import.
 *
 * https://github.com/d3/d3-dsv
 */

const QUOTE = 34; // "
const NEWLINE = 10;
const RETURN = 13;
const EOL: unique symbol = Symbol('eol');
const EOF: unique symbol = Symbol('eof');

export type CsvObjectRow = Record<string, string>;
export type CsvTable = CsvObjectRow[] & { columns?: string[] };

/** d3's parseRows (no `f` callback) → array of string rows. */
function parseRowsRaw(text: string, delimiter: string): string[][] {
  const DELIMITER = delimiter.charCodeAt(0);
  const rows: string[][] = [];
  let N = text.length;
  let I = 0;
  let t: string | typeof EOL | typeof EOF;
  let eof = N <= 0;
  let eol = false;
  if (N > 0 && text.charCodeAt(N - 1) === NEWLINE) N--;
  if (N > 0 && text.charCodeAt(N - 1) === RETURN) N--;

  function token(): string | typeof EOL | typeof EOF {
    if (eof) return EOF;
    if (eol) {
      eol = false;
      return EOL;
    }
    let i: number;
    const j = I;
    let c: number;
    if (text.charCodeAt(j) === QUOTE) {
      // d3-dsv: advance through a quoted field ("" = escaped ").
      // eslint-disable-next-line no-cond-assign, no-plusplus
      while (I++ < N && text.charCodeAt(I) !== QUOTE || text.charCodeAt(++I) === QUOTE);
      if ((i = I) >= N) eof = true;
      // eslint-disable-next-line no-cond-assign, no-plusplus
      else if ((c = text.charCodeAt(I++)) === NEWLINE) eol = true;
      else if (c === RETURN) {
        eol = true;
        if (I < N && text.charCodeAt(I) === NEWLINE) I++;
      }
      return text.slice(j + 1, i - 1).replace(/""/g, '"');
    }
    // eslint-disable-next-line no-cond-assign, no-constant-condition
    while (I < N) {
      // eslint-disable-next-line no-cond-assign, no-plusplus
      if ((c = text.charCodeAt((i = I++))) === NEWLINE) eol = true;
      else if (c === RETURN) {
        eol = true;
        if (I < N && text.charCodeAt(I) === NEWLINE) I++;
      } else if (c !== DELIMITER) continue;
      return text.slice(j, i);
    }
    eof = true;
    return text.slice(j, N);
  }

  // eslint-disable-next-line no-cond-assign, no-constant-condition
  while ((t = token()) !== EOF) {
    const row: string[] = [];
    // eslint-disable-next-line no-cond-assign, no-constant-condition
    while (t !== EOL && t !== EOF) {
      row.push(t as string);
      t = token();
    }
    rows.push(row);
  }
  return rows;
}

/**
 * First row = column names. RFC-style quoting; same delimiter for whole file.
 */
export function parseDsvToObjects(text: string, delimiter: string): CsvTable {
  const stringRows = parseRowsRaw(text, delimiter);
  if (stringRows.length === 0) {
    const out = [] as CsvTable;
    out.columns = [];
    return out;
  }
  const columns = stringRows[0]!.map((c) => c.trim());
  const data: CsvObjectRow[] = [];
  for (let r = 1; r < stringRows.length; r++) {
    const cells = stringRows[r]!;
    const o: CsvObjectRow = {};
    for (let c = 0; c < columns.length; c++) {
      o[columns[c]!] = cells[c] ?? '';
    }
    data.push(o);
  }
  const out = data as CsvTable;
  out.columns = columns;
  return out;
}
