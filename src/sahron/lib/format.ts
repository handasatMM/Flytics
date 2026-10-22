/** A number, or an em-dash when there is genuinely nothing to show. A missing
 * reading must never render as 0 — that reads as a measurement of zero. */
export function fmt(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toFixed(digits);
}

export function fmtInt(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return Math.round(value).toLocaleString('he-IL');
}

/**
 * A span of rows, with its share of the sortie.
 *
 * סהרון is keyed by row, not by clock (see xAxisMode.ts), so a phase's length is
 * a count of rows. Printing it as hours and minutes would read a row count as
 * elapsed time; the share of the whole sortie is what an operator can compare.
 */
export function fmtRows(rows: number | null | undefined, totalRows?: number): string {
  if (rows === null || rows === undefined || !Number.isFinite(rows)) return '—';
  const count = `${fmtInt(rows)} שורות`;
  if (!totalRows) return count;
  return `${count} · ${Math.round((100 * rows) / totalRows)}%`;
}
