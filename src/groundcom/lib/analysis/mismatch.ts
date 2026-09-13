import { shortestAngleDiffDeg } from '../../../lib/math/interpolate';
import type { GroundComDerivedColumns, GroundComRawColumns } from '../types';

/** Per-row |elevation delta| and shortest-path |azimuth delta| between the
 * ground tower's measured antenna angle and the aircraft's own commanded
 * angle — see GroundComDerivedColumns' doc comment for why this is a plain
 * reported-value delta rather than true line-of-sight geometry. */
export function computeAntennaDeltas(
  raw: Pick<GroundComRawColumns, 'gndAntennaElevation' | 'gndAntennaAzimuth' | 'adtAntennaElevationCmd' | 'adtAntennaAzimuthInd'>,
): Pick<GroundComDerivedColumns, 'elevationDeltaDeg' | 'azimuthDeltaDeg'> {
  const n = raw.gndAntennaElevation.length;
  const elevationDeltaDeg = new Float64Array(n);
  const azimuthDeltaDeg = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const gEl = raw.gndAntennaElevation[i];
    const aEl = raw.adtAntennaElevationCmd[i];
    elevationDeltaDeg[i] = Number.isFinite(gEl) && Number.isFinite(aEl) ? Math.abs(gEl - aEl) : NaN;

    const gAz = raw.gndAntennaAzimuth[i];
    const aAz = raw.adtAntennaAzimuthInd[i];
    azimuthDeltaDeg[i] = Number.isFinite(gAz) && Number.isFinite(aAz)
      ? Math.abs(shortestAngleDiffDeg(gAz, aAz))
      : NaN;
  }
  return { elevationDeltaDeg, azimuthDeltaDeg };
}
