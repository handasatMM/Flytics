/**
 * The flight-debrief colour system.
 *
 * Four things get coloured in this module and they must never be mistaken for
 * one another, so each is assigned by the JOB it does rather than by taste:
 *
 *   1. FLIGHT MODE        identity  - which mode, no ordering  -> categorical
 *   2. LINK QUALITY       state     - good / medium / bad      -> status
 *   3. NO LINK AT ALL     absence   - nothing was recorded     -> achromatic
 *   4. TOO FEW SATELLITES alert     - outranks "bad quality"   -> status + shape
 *
 * They used to collide outright: the flight-mode palette opened with #2ecc71,
 * #f1c40f, #e74c3c and the link-quality scale used #2ecc71, #eab308, #ef4444 —
 * the same green, yellow and red, so "flight mode 1" and "good signal" were
 * literally the same colour. Status hues are the ones that cannot move (green/
 * yellow/red is a convention nobody should have to learn), so flight mode is
 * what moved: it now opens on blue.
 *
 * Every value below was checked with the data-viz validator against this app's
 * dark surface (#10171f), not picked by eye:
 *
 *   FLIGHT_MODE_SERIES        all checks pass (adjacent pairs)
 *   FLIGHT_MODE_SERIES[0..2]  all checks pass under all-pairs, which is what a
 *                             map of scattered points needs — hence the phase
 *                             colours, of which there are exactly three, use them
 *   QUALITY_*                 passes contrast and normal-vision separation
 *                             (worst pair ΔE 27.6) but red↔green measures ΔE 4.1
 *                             under deuteranopia — inherent to a traffic light,
 *                             so quality is never conveyed by colour alone: the
 *                             tooltip always names it in words
 *   SAT_CRITICAL vs QUALITY_BAD   ΔE 8.9 under NORMAL vision — two reds cannot be
 *                             told apart by hue, which is why the low-satellite
 *                             marker is also drawn larger and ringed
 */

/* ---- 1. Flight mode: categorical (identity) --------------------------------
 * Fixed order, never cycled for meaning — slot N is simply the Nth distinct
 * mode value seen in the flight. Deliberately opens on blue so the first mode
 * can never be confused with "good signal". Must stay in step with the backend
 * (flight_mode_segments.py's _PALETTE), which is what actually assigns them. */
export const FLIGHT_MODE_SERIES = [
  '#3987e5', // blue
  '#d95926', // orange
  '#199e70', // aqua
  '#c98500', // yellow
  '#d55181', // magenta
  '#9085e9', // violet
  '#e66767', // red
  '#008300', // green
] as const;

/* ---- 2. Link quality: status (state) ---------------------------------------
 * Reserved. Nothing else in the app may use these three — a status colour that
 * also means "series 4" stops meaning anything. */
export const QUALITY_GOOD = '#0ca30c';
export const QUALITY_MID = '#fab219';
export const QUALITY_BAD = '#d03b3b';

/* ---- 3. Absence: achromatic -------------------------------------------------
 * No hue at all, which is precisely why these are safe: nothing with a colour
 * can be confused with them.
 *   UNKNOWN  the channel reported nothing, or is switched off
 *   DEAD     no data at all for a stretch — the map's gap connector */
export const QUALITY_UNKNOWN = '#4b5d76';
export const LINK_DEAD = '#3a3a3a';

/* ---- 4. Too few satellites: alert ------------------------------------------
 * A navigation-accuracy problem, not a link problem, and more urgent than
 * QUALITY_BAD — but only ΔE 8.9 away from it under normal vision, so the hue
 * does not carry that on its own. The marker's size and ring below are what
 * actually make it read as a different class of alert. */
export const SAT_CRITICAL = '#ff1111';
/** More than twice the ordinary dot (2.5) and ringed in white. This is what
 * actually separates "the aircraft may not know where it is" from "the link
 * was poor" — the two reds are only ΔE 8.9 apart under normal vision, so the
 * hue cannot carry it. The ring also keeps the mark readable on a light
 * basemap, where a bare red dot sinks into the terrain. */
export const SAT_CRITICAL_RADIUS = 6;
export const SAT_CRITICAL_RING = '#ffffff';
export const SAT_CRITICAL_RING_WEIGHT = 2;

/* ---- 5. Route endpoints: landmarks, not readings ---------------------------
 * Takeoff and landing mark PLACES on the route — they answer "where did this
 * begin and end", never "how was it going". They keep the conventional green
 * and red because that convention is worth more here than hue purity (the
 * landing page's own chart legend teaches it), but that leaves a problem: a
 * red, white-ringed, radius-6 disc is EXACTLY what SAT_CRITICAL is, so on the
 * satellite tab the landing marker and a low-satellite alert were the same
 * mark in two reds nobody can tell apart.
 *
 * So the endpoints are drawn INVERTED instead: white core, coloured ring.
 *   alert    = colour inside, white outside
 *   landmark = white inside, colour outside
 * Disc versus donut survives greyscale, every form of colour blindness and a
 * zoomed-out map, none of which a difference between two reds does. A white
 * core also keeps both legible on a satellite or WMS basemap, where the
 * surface under the mark is not a colour we control. */
export const ROUTE_START = '#2ecc71';
export const ROUTE_END = '#e74c3c';
export const ROUTE_ENDPOINT_RADIUS = 7;
export const ROUTE_ENDPOINT_WEIGHT = 3;
export const ROUTE_ENDPOINT_CORE = '#ffffff';
