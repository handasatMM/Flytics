import { vec3 } from 'gl-matrix';
import type { SatelliteConfig } from '../types';
import { angleBetweenDeg, deg2rad, RAD2DEG, transformBodyToWorld } from './rotation';

/**
 * Roll-adjusted aircraft → satellite angle.
 *
 * Implementation steps (PRD §7.4):
 *   (a) world-space line of sight from aircraft to satellite
 *   (b) aircraft body→world orientation matrix from heading, pitch, roll
 *   (c) antenna body-frame pointing vector → world
 *   (d) angular separation between v_ant_world and v_los
 *
 * Coordinate simplification for an operational line-of-sight display:
 *   • Aircraft position uses a local ENU frame anchored at the aircraft lat/lon.
 *     In that frame the aircraft is at origin.
 *   • The satellite direction in ENU is computed from standard geostationary-slot
 *     geometry using the observer latitude and the longitude difference.
 *
 * This avoids a full WGS84 ECEF transform on every row (400 MB performance concern)
 * while still producing physically meaningful roll sensitivity — the whole point of
 * the PRD enhancement. If higher precision is ever needed, swap the satellite-vector
 * computation below for a full ECEF pair without touching the calling code.
 */

const EARTH_RADIUS_KM = 6378.137;

function latLonAltToEcefKm(latDeg: number, lonDeg: number, altKm: number, out: vec3): vec3 {
  const φ = deg2rad(latDeg);
  const λ = deg2rad(lonDeg);
  const r = EARTH_RADIUS_KM + altKm;
  out[0] = r * Math.cos(φ) * Math.cos(λ);
  out[1] = r * Math.cos(φ) * Math.sin(λ);
  out[2] = r * Math.sin(φ);
  return out;
}

/** Rotate ECEF displacement into observer-local ENU (East, North, Up). */
function ecefDeltaToEnu(deltaEcef: vec3, obsLatDeg: number, obsLonDeg: number, out: vec3): vec3 {
  const φ = deg2rad(obsLatDeg);
  const λ = deg2rad(obsLonDeg);
  const dx = deltaEcef[0], dy = deltaEcef[1], dz = deltaEcef[2];
  out[0] = -Math.sin(λ) * dx + Math.cos(λ) * dy;
  out[1] = -Math.sin(φ) * Math.cos(λ) * dx - Math.sin(φ) * Math.sin(λ) * dy + Math.cos(φ) * dz;
  out[2] = Math.cos(φ) * Math.cos(λ) * dx + Math.cos(φ) * Math.sin(λ) * dy + Math.sin(φ) * dz;
  return out;
}

/**
 * Unit vector ENU from observer toward a fixed ground station (WGS-like spherical Earth).
 */
export function geoGroundStationUnitEnu(
  obsLatDeg: number,
  obsLonDeg: number,
  obsAltKm: number,
  stationLatDeg: number,
  stationLonDeg: number,
  stationAltKm: number,
  out: vec3 = vec3.create(),
): vec3 {
  if (
    !Number.isFinite(obsLatDeg) ||
    !Number.isFinite(obsLonDeg) ||
    !Number.isFinite(obsAltKm) ||
    !Number.isFinite(stationLatDeg) ||
    !Number.isFinite(stationLonDeg) ||
    !Number.isFinite(stationAltKm)
  ) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 1;
    return out;
  }
  const obs = vec3.create();
  const sta = vec3.create();
  latLonAltToEcefKm(obsLatDeg, obsLonDeg, obsAltKm, obs);
  latLonAltToEcefKm(stationLatDeg, stationLonDeg, stationAltKm, sta);
  const los = vec3.create();
  vec3.subtract(los, sta, obs);
  ecefDeltaToEnu(los, obsLatDeg, obsLonDeg, out);
  const len = vec3.length(out);
  if (Number.isFinite(len) && len > 1e-12) {
    vec3.scale(out, out, 1 / len);
  } else {
    out[0] = 0;
    out[1] = 0;
    out[2] = 1;
  }
  return out;
}

/**
 * Unit vector in the observer's ENU frame pointing toward a geostationary satellite
 * at `satLonDeg`, from an observer at (`obsLatDeg`, `obsLonDeg`, `obsAltKm`).
 *
 * Closed-form from observer-centric spherical earth geometry. Suitable for display.
 */
export function geoSatUnitEnu(
  obsLatDeg: number,
  obsLonDeg: number,
  obsAltKm: number,
  sat: SatelliteConfig,
  out: vec3 = vec3.create(),
): vec3 {
  if (!Number.isFinite(obsLatDeg) || !Number.isFinite(obsLonDeg) || !Number.isFinite(obsAltKm)) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 1;
    return out;
  }
  const lat = deg2rad(obsLatDeg);
  const dLon = deg2rad(sat.longitudeDeg - obsLonDeg);

  const rObs = EARTH_RADIUS_KM + obsAltKm;
  const rSat = EARTH_RADIUS_KM + sat.altitudeKm;

  // Position of the satellite in ECEF (equatorial slot).
  const satEcef: vec3 = vec3.fromValues(
    rSat * Math.cos(dLon),
    rSat * Math.sin(dLon),
    0,
  );
  // Observer in ECEF, rotated so observer longitude is reference (x-axis).
  const obsEcef: vec3 = vec3.fromValues(
    rObs * Math.cos(lat),
    0,
    rObs * Math.sin(lat),
  );
  const los: vec3 = vec3.create();
  vec3.subtract(los, satEcef, obsEcef);

  // Rotate ECEF-LoS into local ENU at observer (longitude already aligned).
  //   E = LoS_y
  //   N = -sin(lat) * LoS_x + cos(lat) * LoS_z
  //   U =  cos(lat) * LoS_x + sin(lat) * LoS_z
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  out[0] = los[1];
  out[1] = -sinLat * los[0] + cosLat * los[2];
  out[2] = cosLat * los[0] + sinLat * los[2];
  const len = vec3.length(out);
  if (Number.isFinite(len) && len > 1e-12) {
    vec3.scale(out, out, 1 / len);
  } else {
    // Degenerate line-of-sight (or NaN inputs) — avoid vec3.normalize NaNs.
    out[0] = 0;
    out[1] = 0;
    out[2] = 1;
  }
  return out;
}

/** Dispatch LOS geometry for GEO orbit vs ground communications site. */
export function geoLinkUnitEnu(
  obsLatDeg: number,
  obsLonDeg: number,
  obsAltKm: number,
  sat: SatelliteConfig,
  out: vec3 = vec3.create(),
): vec3 {
  if (sat.linkTarget === 'ground') {
    return geoGroundStationUnitEnu(
      obsLatDeg,
      obsLonDeg,
      obsAltKm,
      sat.latitudeDeg,
      sat.longitudeDeg,
      sat.altitudeKm,
      out,
    );
  }
  return geoSatUnitEnu(obsLatDeg, obsLonDeg, obsAltKm, sat, out);
}

/**
 * Unit vector in ENU (East, North, Up) for a world/compass-relative
 * elevation+azimuth pair — elevation measured up from the local horizontal,
 * azimuth measured clockwise from true north. Used by groundcom's tower and
 * aircraft antenna-angle arrows (src/groundcom/components/three/Tower3DPreview.tsx),
 * which — unlike this file's other helpers — start from a directly reported
 * pointing angle rather than deriving one from two positions.
 */
export function enuFromElevationAzimuthDeg(
  elevationDeg: number,
  azimuthDeg: number,
  out: vec3 = vec3.create(),
): vec3 {
  if (!Number.isFinite(elevationDeg) || !Number.isFinite(azimuthDeg)) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 1;
    return out;
  }
  const el = deg2rad(elevationDeg);
  const az = deg2rad(azimuthDeg);
  const cosEl = Math.cos(el);
  out[0] = cosEl * Math.sin(az); // East
  out[1] = cosEl * Math.cos(az); // North
  out[2] = Math.sin(el);         // Up
  return out;
}

/** Effective antenna pointing direction in ENU after body→world rotation. */
export function antennaEnu(
  headingDeg: number,
  pitchDeg: number,
  rollDeg: number,
  antennaBody: [number, number, number],
  out: vec3 = vec3.create(),
): vec3 {
  const v = vec3.fromValues(antennaBody[0], antennaBody[1], antennaBody[2]);
  transformBodyToWorld(v, headingDeg, pitchDeg, rollDeg, out);
  vec3.normalize(out, out);
  return out;
}

/**
 * Final metric shown in the UI: angular separation (deg) between the roll-rotated
 * antenna boresight and the satellite line-of-sight. Smaller is better alignment.
 */
export function rollAdjustedSatAngleDeg(
  latDeg: number,
  lonDeg: number,
  altKm: number,
  headingDeg: number,
  pitchDeg: number,
  rollDeg: number,
  sat: SatelliteConfig,
): number {
  const vSat = geoLinkUnitEnu(latDeg, lonDeg, altKm, sat);
  const vAnt = antennaEnu(headingDeg, pitchDeg, rollDeg, sat.antennaBody);
  return angleBetweenDeg(vAnt, vSat);
}

/** Elevation (deg) of the link direction above local horizon (GEO sat or ground site). */
export function satElevationDeg(
  latDeg: number,
  lonDeg: number,
  altKm: number,
  sat: SatelliteConfig,
): number {
  const vSat = geoLinkUnitEnu(latDeg, lonDeg, altKm, sat);
  // Elevation = asin(Up component) in ENU.
  return Math.asin(Math.max(-1, Math.min(1, vSat[2]))) * RAD2DEG;
}
