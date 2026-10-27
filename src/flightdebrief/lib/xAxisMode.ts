import type { FlightDebriefBundle } from './apiTypes';
import { formatClockTime, formatTimestamp } from '../../lib/geo/time';
import { normalizePlatformId } from './platformIds';

/**
 * What a flight's samples are keyed by.
 *
 * שובל's rows carry a usable clock: every sample has its own timestamp, so
 * time is the natural axis and two points an hour apart sit an hour apart.
 *
 * סהרון's do not. Its GPS time advances once a second while packets arrive
 * about ten times faster, so roughly ten consecutive rows share one stamp.
 * Plotted against time those ten rows collapse onto a single x position —
 * nine of every ten samples land on top of each other, and any interval
 * derived from the stamp is quantised to whole seconds. The row's position in
 * the file is the only key that actually distinguishes one sample from the
 * next, so that is what סהרון is keyed by.
 *
 * This is about the DISPLAY axis and the ordering key. Elapsed-time
 * arithmetic — how long the sortie ran, litres per hour — still uses the real
 * clock, which is coarse but not wrong; see buildFlights.
 */
export type XAxisMode = 'time' | 'index';

export function xAxisModeFor(flight: Pick<FlightDebriefBundle, 'meta'>): XAxisMode {
  return normalizePlatformId(flight.meta.platformType) === 'saharon' ? 'index' : 'time';
}

/** A single x value, as it should read to an operator. */
export function formatXValue(mode: XAxisMode, value: number): string {
  if (!Number.isFinite(value)) return '';
  return mode === 'index'
    ? `שורה ${Math.round(value).toLocaleString('he-IL')}`
    : formatClockTime(value);
}

/** The same, for a tooltip header, where time mode wants the full stamp. */
export function formatXHeader(mode: XAxisMode, value: number): string {
  if (!Number.isFinite(value)) return '';
  return mode === 'index'
    ? `שורה ${Math.round(value).toLocaleString('he-IL')}`
    : formatTimestamp(value);
}

/** What to call the axis. */
export function xAxisLabel(mode: XAxisMode): string {
  return mode === 'index' ? 'שורה' : 'זמן';
}
