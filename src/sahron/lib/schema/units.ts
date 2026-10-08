import type { SahronRoleSpec } from './roles';

/**
 * Deciding a column's unit from the column, not from the role.
 *
 * The first version of this module declared each conversion on the ROLE —
 * `heading` is radians, `lat` is degrees — which only held because the one
 * schema sample it was built from happened to be spelled that way. A unit is
 * a property of the column, and this source says so explicitly: every column
 * carries its unit in brackets, `Position.Lat[Radians]`,
 * `Data.TAS[MetersPerSecond]`, `Position.Alt[Meters]`.
 *
 * Getting this wrong is not a cosmetic error. Latitude left in radians is
 * still a numerically valid latitude, so nothing rejects it: the flight
 * imports, the trail draws, the map fits bounds to it, and the aircraft
 * appears in the Gulf of Guinea with its distance under-reported by 98%. The
 * failure is silent, which is exactly why the unit is read rather than
 * assumed.
 */

/** The unit annotations this schema uses, normalised. */
export type SourceUnit =
  | 'radians' | 'degrees'
  | 'meters' | 'feet'
  | 'knots' | 'metersPerSecond'
  | 'radiansPerSecond' | 'degreesPerSecond'
  | 'other';

const UNIT_BY_ANNOTATION: Record<string, SourceUnit> = {
  radians: 'radians',
  radian: 'radians',
  rad: 'radians',
  degrees: 'degrees',
  degree: 'degrees',
  deg: 'degrees',
  meters: 'meters',
  metres: 'meters',
  meter: 'meters',
  metre: 'meters',
  m: 'meters',
  feet: 'feet',
  foot: 'feet',
  ft: 'feet',
  knots: 'knots',
  knot: 'knots',
  kt: 'knots',
  kts: 'knots',
  meterspersecond: 'metersPerSecond',
  metrespersecond: 'metersPerSecond',
  ms: 'metersPerSecond',
  radianspersecond: 'radiansPerSecond',
  degreespersecond: 'degreesPerSecond',
};

/**
 * The unit a column's name declares, or null when it declares none.
 *
 * Reads the LAST bracketed group, because the names nest:
 * `FuelPumpsPowerStatus.Bus24VFeedPumpRevBC[Volt]` has a bracket-free prefix
 * that itself contains digits and capitals.
 */
export function unitFromColumnName(column: string): SourceUnit | null {
  const matches = column.match(/\[([^\]]+)\]/g);
  if (!matches || matches.length === 0) return null;
  const last = matches[matches.length - 1]!;
  const key = last.slice(1, -1).toLowerCase().replace(/[^a-z]/g, '');
  return UNIT_BY_ANNOTATION[key] ?? 'other';
}

const RAD_TO_DEG = 180 / Math.PI;
const M_TO_FT = 3.280839895013123;
const MS_TO_KNOTS = 1.9438444924406046;

/**
 * Multiplier taking a column from the unit it declares to the unit its role
 * advertises. 1 when they already agree, or when nothing can be established.
 *
 * Falls back to the role's own `convert` ONLY when the column carries no
 * annotation at all — an annotated column is always believed over the role's
 * default, which is the whole point.
 */
export function conversionFactor(role: SahronRoleSpec, column: string): number {
  const sourceUnit = unitFromColumnName(column);

  if (sourceUnit === null || sourceUnit === 'other') {
    // Unannotated: the role's declared default is the best guess available.
    if (role.convert === 'radToDeg') return RAD_TO_DEG;
    if (role.convert === 'mToFt') return M_TO_FT;
    if (role.convert === 'msToKnots') return MS_TO_KNOTS;
    return 1;
  }

  switch (role.unit) {
    case 'deg':
      if (sourceUnit === 'radians') return RAD_TO_DEG;
      return 1;
    case 'deg/s':
      if (sourceUnit === 'radiansPerSecond' || sourceUnit === 'radians') return RAD_TO_DEG;
      return 1;
    case 'ft':
      if (sourceUnit === 'meters') return M_TO_FT;
      return 1;
    case 'kt':
      if (sourceUnit === 'metersPerSecond') return MS_TO_KNOTS;
      return 1;
    default:
      return 1;
  }
}

/**
 * Latitude and longitude, checked against their own values.
 *
 * The annotation handles a correctly-labelled file. This is the backstop for
 * one that is not: an export whose position columns are unannotated, or
 * mislabelled, or renamed by hand on the way through a spreadsheet. Every
 * latitude on Earth fits in ±90°, and every latitude in radians fits in
 * ±1.5708 — so a column confined to ±1.5708 is either radians, or a track
 * that never leaves a 1.57° band around the equator off the coast of West
 * Africa. For this platform the second reading is not a real possibility.
 *
 * Deliberately conservative: it reports what it found and lets the caller
 * decide, rather than silently rescaling. A wrong guess here moves an
 * aircraft across the planet.
 */
export type PositionUnitVerdict = {
  looksLikeRadians: boolean;
  latMin: number;
  latMax: number;
  lonMin: number;
  lonMax: number;
  /** Non-null when the data contradicts what the column names declared. */
  disagreesWithAnnotation: 'annotated-degrees-but-looks-radian' | 'annotated-radians-but-looks-degree' | null;
};

const HALF_PI = Math.PI / 2;

export function inspectPositionUnits(
  lat: ArrayLike<number>,
  lon: ArrayLike<number>,
  latColumn: string,
  lonColumn: string,
): PositionUnitVerdict {
  let latMin = Infinity;
  let latMax = -Infinity;
  let lonMin = Infinity;
  let lonMax = -Infinity;
  const n = Math.min(lat.length, lon.length);
  for (let i = 0; i < n; i++) {
    const la = lat[i]!;
    const lo = lon[i]!;
    if (Number.isFinite(la)) { if (la < latMin) latMin = la; if (la > latMax) latMax = la; }
    if (Number.isFinite(lo)) { if (lo < lonMin) lonMin = lo; if (lo > lonMax) lonMax = lo; }
  }
  if (!Number.isFinite(latMin)) {
    return { looksLikeRadians: false, latMin: NaN, latMax: NaN, lonMin: NaN, lonMax: NaN, disagreesWithAnnotation: null };
  }

  // A degree-valued track is only confined to this band if it genuinely flies
  // within ~1.57 degrees of both the equator and the prime meridian.
  const looksLikeRadians = Math.abs(latMin) <= HALF_PI && Math.abs(latMax) <= HALF_PI
    && Math.abs(lonMin) <= Math.PI && Math.abs(lonMax) <= Math.PI;

  const annotated = unitFromColumnName(latColumn) ?? unitFromColumnName(lonColumn);
  let disagrees: PositionUnitVerdict['disagreesWithAnnotation'] = null;
  if (annotated === 'degrees' && looksLikeRadians) disagrees = 'annotated-degrees-but-looks-radian';
  if (annotated === 'radians' && !looksLikeRadians) disagrees = 'annotated-radians-but-looks-degree';

  return { looksLikeRadians, latMin, latMax, lonMin, lonMax, disagreesWithAnnotation: disagrees };
}
