import { mat3, vec3 } from 'gl-matrix';

/**
 * Angle convention (DOCUMENTED ONCE — used everywhere):
 *   • All inputs are DEGREES.
 *   • Heading (yaw)  = rotation about Z (world up), clockwise when viewed from above,
 *                      0° = North, 90° = East. Converted to CCW-positive radians
 *                      about +Z by negating.
 *   • Pitch          = rotation about body Y (nose-up positive), radians.
 *   • Roll           = rotation about body X (right-wing-down positive), radians.
 *
 * World frame: East-North-Up (ENU) local tangent plane at the aircraft lat/lon.
 *   +X = East, +Y = North, +Z = Up.
 *
 * Body frame: +X forward (nose), +Y left wing, +Z up through canopy.
 *   Antenna default body vector is +Z (straight up through the aircraft top).
 *
 * Body→World matrix (PRD §7.5):  R = Rz(heading) · Ry(pitch) · Rx(roll)
 * Applied as R · v_body to obtain v_world.
 */

const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export function deg2rad(d: number): number { return d * DEG2RAD; }

/** Build body→world rotation matrix. Inputs in degrees. */
export function bodyToWorldMatrix(
  headingDeg: number,
  pitchDeg: number,
  rollDeg: number,
  out: mat3 = mat3.create(),
): mat3 {
  // Heading is compass clockwise; rotation about +Z (ENU up) is counter-clockwise when
  // viewed from above, so we negate to align "increasing heading" with "clockwise turn".
  const yaw = -deg2rad(headingDeg);
  const pitch = deg2rad(pitchDeg);
  const roll = deg2rad(rollDeg);

  const cy = Math.cos(yaw),  sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll),  sr = Math.sin(roll);

  // Rz(yaw) · Ry(pitch) · Rx(roll), column-major for gl-matrix.
  // Derived symbolically; see unit test fixtures in scripts/ if you extract them.
  out[0] = cy * cp;
  out[1] = sy * cp;
  out[2] = -sp;

  out[3] = cy * sp * sr - sy * cr;
  out[4] = sy * sp * sr + cy * cr;
  out[5] = cp * sr;

  out[6] = cy * sp * cr + sy * sr;
  out[7] = sy * sp * cr - cy * sr;
  out[8] = cp * cr;

  return out;
}

/** Transform a body-frame vector to world (ENU) frame. */
export function transformBodyToWorld(
  vBody: vec3,
  headingDeg: number,
  pitchDeg: number,
  rollDeg: number,
  out: vec3 = vec3.create(),
): vec3 {
  const R = bodyToWorldMatrix(headingDeg, pitchDeg, rollDeg);
  vec3.transformMat3(out, vBody, R);
  return out;
}

/** Angular separation between two vectors in degrees. */
export function angleBetweenDeg(a: vec3, b: vec3): number {
  const la = vec3.length(a);
  const lb = vec3.length(b);
  if (la === 0 || lb === 0) return NaN;
  let d = vec3.dot(a, b) / (la * lb);
  // Clamp to handle floating-point drift outside [-1, 1].
  if (d > 1) d = 1;
  if (d < -1) d = -1;
  return Math.acos(d) * RAD2DEG;
}
