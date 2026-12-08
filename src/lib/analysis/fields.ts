import type { AircraftDataset } from '../types';
import { platformColumnName, platformHasOwnNames } from '../satcomColumnNames';

/**
 * Shared registry of numeric fields available to cross-file analysis.
 *
 * Each entry knows how to extract a typed-array column from an aircraft
 * dataset. Used by the correlation matrix and the regression picker so they
 * always offer the same vocabulary.
 *
 * A field read from a file column is NAMED after that column — whatever the
 * loaded files call it (Terminal_Rx_EbNo, Roll_Angle, …) — and falls back to
 * the built-in name only when no loaded file has it. The names follow the
 * files on screen: the aircraft store updates them on every add/remove (see
 * setRoleColumnNames), so every picker, axis and caption reading `label`
 * shows the files' own words without each of them being changed.
 */

export type AnalysisField = {
  key: string;
  label: string;
  unit: string;
  get: (a: AircraftDataset) => Float32Array | Float64Array;
  /** The import role this field is read from, when it is a file column
   * (derived fields — turn rate, satellite angle, selected altitude — have none). */
  role?: string;
  /** A derived field read from these roles: offered only when one of them is. */
  needs?: string[];
};

/** role id → the column name the loaded files use for it. */
let roleColumnNames: Record<string, string> = {};

export function setRoleColumnNames(names: Record<string, string>): void {
  roleColumnNames = names;
}

/** The column this aircraft's file mapped to a role, or undefined. */
export function columnForRole(a: AircraftDataset, role: string): string | undefined {
  const byColumn = a.meta.mapping?.roleByColumn;
  if (!byColumn) return undefined;
  for (const [col, r] of Object.entries(byColumn)) if (r === role) return col;
  return undefined;
}

/** role id → column name, from the first loaded aircraft that has the role. */
export function roleColumnNamesOf(aircraft: AircraftDataset[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of aircraft) {
    for (const [col, role] of Object.entries(a.meta.mapping?.roleByColumn ?? {})) {
      if (!(role in out)) out[role] = col;
    }
  }
  return out;
}

function field(
  key: string, fallback: string, unit: string,
  get: AnalysisField['get'], role?: string, needs?: string[],
): AnalysisField {
  return {
    key, unit, get, role, needs,
    get label() { return (role && (roleColumnNames[role] || platformColumnName(role))) || fallback; },
  };
}

/**
 * A role's name for display. On a platform with its own column names
 * (platform2, see satcomColumnNames.ts) it is the loaded files' column, else
 * the platform's; on any other platform the given (built-in) name, unchanged.
 */
export function roleLabel(role: string, fallback: string): string {
  if (!platformHasOwnNames()) return fallback;
  return roleColumnNames[role] || platformColumnName(role) || fallback;
}

/**
 * Whether a role is offered in pickers and tables. On a platform with its
 * own column names, only the roles its files have: those the loaded files
 * map, or (nothing loaded yet) those the platform lists. Elsewhere, all.
 */
export function roleShown(role: string): boolean {
  if (!platformHasOwnNames()) return true;
  if (Object.keys(roleColumnNames).length > 0) return role in roleColumnNames;
  return platformColumnName(role) !== undefined;
}

/** A field read from a file column is shown when its role is; a derived one when
 * a column it is read from is (or always, when it needs none in particular). */
export function fieldShown(f: AnalysisField): boolean {
  if (f.needs) return f.needs.some(roleShown);
  return !f.role || roleShown(f.role);
}

export const ANALYSIS_FIELDS: AnalysisField[] = [
  field('roll',           'Roll',          'deg', (a) => a.raw.roll, 'roll'),
  field('pitch',          'Pitch',         'deg', (a) => a.raw.pitch, 'pitch'),
  field('heading',        'Heading',       'deg', (a) => a.raw.heading, 'heading'),
  field('turnRate',       'Turn rate',     '°/s', (a) => a.derived.headingRateDegPerSec),
  field('satAngle',       'Sat angle',     'deg', (a) => a.derived.satAngleDeg),
  field('antRxElev',      'Ant RX elev',   'deg', (a) => a.raw.antRxElevation, 'antRxElevation'),
  field('antTxElev',      'Ant TX elev',   'deg', (a) => a.raw.antTxElevation, 'antTxElevation'),
  field('antMechAzimuth', 'Ant azimuth',   'deg', (a) => a.raw.antMechAzimuth, 'antMechAzimuth'),
  field('baroAlt',        'Baro altitude', 'ft',  (a) => a.raw.baroAlt, 'baroAlt'),
  field('gpsAlt',         'GPS altitude',  'ft',  (a) => a.raw.gpsAlt, 'gpsAlt'),
  field('altitude',       'Selected alt',  'ft',  (a) => a.derived.selectedAltFt, undefined, ['gpsAlt', 'baroAlt']),
  field('uavEsNo',        'UAV Es/No',     'dB',  (a) => a.raw.uavEsNo, 'uavEsNo'),
  field('gdtEsNo',        'GDT Es/No',     'dB',  (a) => a.raw.gdtEsNo, 'gdtEsNo'),
  field('gdtRssi',        'GDT RSSI',      'dBm', (a) => a.raw.gdtRssi, 'gdtRssi'),
];

export function fieldByKey(key: string): AnalysisField | undefined {
  return ANALYSIS_FIELDS.find((f) => f.key === key);
}

/** Default Pearson matrix parameters (subset of `ANALYSIS_FIELDS` keys). */
export const DEFAULT_CORRELATION_MATRIX_KEYS: readonly string[] = [
  'roll', 'pitch', 'heading', 'turnRate',
  'satAngle', 'antRxElev', 'antTxElev', 'altitude',
  'uavEsNo', 'gdtEsNo', 'gdtRssi',
];
