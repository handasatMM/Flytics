/**
 * Satcom's rule for holes in the data: rows further apart than this are two
 * separate stretches, not one movement between them.
 *
 * A platform2 terminal log has a row every ~20 s, with gaps of hours or weeks
 * between sessions (the terminal was off). Blending across such a gap made
 * the plane fly a straight line for days through places it never was, with
 * a heading and roll made up between two unrelated rows. Inside a gap the
 * plane now holds its last row until the next row's timestamp, and the trail
 * is not drawn across it. Same threshold as Flight Debrief's map.
 */
export const MAX_INTERP_GAP_SEC = 3 * 60;

const breaksCache = new WeakMap<Float64Array, Int32Array>();

/** Indices of the rows that start a new stretch (row 0 excluded), ascending.
 * Computed once per time column. */
export function gapBreaks(timeSec: Float64Array): Int32Array {
  let b = breaksCache.get(timeSec);
  if (!b) {
    const out: number[] = [];
    for (let i = 1; i < timeSec.length; i++) {
      if (timeSec[i] - timeSec[i - 1] > MAX_INTERP_GAP_SEC) out.push(i);
    }
    b = Int32Array.from(out);
    breaksCache.set(timeSec, b);
  }
  return b;
}
