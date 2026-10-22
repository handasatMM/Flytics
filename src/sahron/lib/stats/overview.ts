import type { NumericSeries, OverviewStats, RoleBounds } from '../../../flightdebrief/lib/apiTypes';
import type { VerticalProfile } from '../types';
import type { EventLogRow } from '../../../flightdebrief/lib/eventLog';
import { haversineKm } from '../../../lib/geo/distance';
import { SAHRON_ROLES } from '../schema/roles';
import { extent, firstFinite, lastFinite, mean } from './kernels';
import { timeOfMax } from './analysis';

/**
 * A single great-circle step longer than this is a GPS glitch, not travel: at
 * 4 Hz sampling it would imply thousands of knots. Dropping the step keeps one
 * bad fix from adding hundreds of kilometres to the total.
 */
const MAX_STEP_KM = 2;

/** Great-circle path length, glitch-filtered. */
export function routeDistanceKm(lat: NumericSeries, lon: NumericSeries): number {
  const rows = Math.min(lat.length, lon.length);
  let total = 0;
  let previousLat = NaN;
  let previousLon = NaN;
  for (let i = 0; i < rows; i++) {
    const la = lat[i]!;
    const lo = lon[i]!;
    if (!Number.isFinite(la) || !Number.isFinite(lo)) continue;
    if (Number.isFinite(previousLat)) {
      const step = haversineKm(previousLat, previousLon, la, lo);
      if (step <= MAX_STEP_KM) total += step;
    }
    previousLat = la;
    previousLon = lo;
  }
  return total;
}

/**
 * The "נתוני גיחה" tile values for a סהרון flight.
 *
 * `windowFromWow` is false and `takeoffDurationSec` is null because the סהרון
 * export has no weight-on-wheels column — the UI renders a dash for the latter
 * rather than a zero, so the absence reads as absence. `disconnectCount` is 0
 * for the same reason: there are no link columns to count disconnects from.
 */
export function buildOverview(
  seriesByRole: Record<string, NumericSeries>,
  /** The row key — the only key this platform uses. See xAxisMode.ts. */
  axisSec: NumericSeries,
  rowCount: number,
  exceedanceCount: number,
): OverviewStats {
  // A span of ROWS, not of seconds. The UI labels it as rows for this
  // platform rather than formatting it as a clock (see FlightDebriefView).
  const first = firstFinite(axisSec);
  const last = lastFinite(axisSec);
  const durationSec = Number.isFinite(first) && Number.isFinite(last) ? last - first : 0;

  const altitude = seriesByRole.altitude ?? seriesByRole.altitudeGps;
  const altitudeExtent = extent(altitude);
  const speed = seriesByRole.groundSpeed;
  const speedExtent = extent(speed);
  const battery = mean(seriesByRole.busVoltage);

  const lat = seriesByRole.lat;
  const lon = seriesByRole.lon;
  const distanceKm = lat && lon ? routeDistanceKm(lat, lon) : 0;

  // Fuel is reported in kilograms by this source, with a separate cumulative
  // litres counter. `fuelUsedL` is the counter's own delta — no kg-to-litre
  // conversion is attempted, because that needs a density this module has no
  // source for and a guess would read as a measurement.
  const counterFirst = firstFinite(seriesByRole.fuelUsedTotal);
  const counterLast = lastFinite(seriesByRole.fuelUsedTotal);
  const fuelUsedL = Number.isFinite(counterFirst) && Number.isFinite(counterLast)
    ? counterLast - counterFirst
    : null;
  // Deliberately absent: a per-hour rate needs elapsed hours, and this
  // platform is keyed by rows. Reporting litres-per-row as though it were
  // litres-per-hour would be a number an operator could plan against and be
  // wrong by whatever the sample rate happens to be.

  return {
    durationSec,
    windowFromWow: false,
    takeoffTimeSec: firstFinite(axisSec) || 0,
    landingTimeSec: lastFinite(axisSec) || 0,
    takeoffDurationSec: null,
    distanceKm,
    distanceSource: 'computed',
    maxAltitudeFt: Number.isFinite(altitudeExtent.max) ? altitudeExtent.max : 0,
    maxAltitudeTimeSec: timeOfMax(altitude, axisSec),
    maxSpeedKmh: Number.isFinite(speedExtent.max) ? speedExtent.max : 0,
    maxSpeedTimeSec: timeOfMax(speed, axisSec),
    avgGroundSpeedKmh: Number.isFinite(speedExtent.mean) ? speedExtent.mean : null,
    avgBatteryV: Number.isFinite(battery) ? battery : null,
    fuelUsedL,
    avgFuelConsumptionLph: null,
    fuelAtLandingL: null,
    fuelAtTakeoffL: null,
    disconnectCount: 0,
    exceedanceCount,
    rowCount,
  };
}

/**
 * Both in ROWS, because סהרון is keyed by row position (see xAxisMode.ts).
 *
 * These were seconds once, and silently became rows when the key changed —
 * at which point "must last one second" meant "must last one sample" and the
 * noise filter vanished. A reading hovering at its limit with ordinary sensor
 * noise then crossed back and forth and opened a new episode every few rows:
 * a single four-minute oil-temperature excursion produced over forty event-log
 * entries.
 *
 * MERGE_GAP_ROWS is the hysteresis: a dip back inside the limit shorter than
 * this does not end the episode. MIN_EXCEEDANCE_ROWS discards anything too
 * brief to be more than one noisy sample. At the source's ~10 rows per second
 * these are roughly five seconds and one second.
 */
const MERGE_GAP_ROWS = 50;
const MIN_EXCEEDANCE_ROWS = 10;

/**
 * Admin-configured min/max limits, turned into one event per EPISODE.
 *
 * Per-sample rows would be unusable here: a limit crossed for a minute at 4 Hz
 * is 240 samples, and a 700,000-row file could produce more rows than a human
 * could ever read. Each contiguous run outside the limit becomes a single row
 * carrying its duration instead.
 */
export function buildExceedances(
  seriesByRole: Record<string, NumericSeries>,
  timeSec: NumericSeries,
  thresholdsByRole: Record<string, RoleBounds>,
): EventLogRow[] {
  const rows: EventLogRow[] = [];

  for (const [roleId, bounds] of Object.entries(thresholdsByRole)) {
    const series = seriesByRole[roleId];
    if (!series) continue;
    const role = SAHRON_ROLES.find((r) => r.id === roleId);
    if (!role) continue;
    const hasMin = bounds.min !== null && Number.isFinite(bounds.min);
    const hasMax = bounds.max !== null && Number.isFinite(bounds.max);
    if (!hasMin && !hasMax) continue;

    const limit = Math.min(series.length, timeSec.length);
    let episodeStart = -1;
    let episodeKind: 'min' | 'max' | null = null;
    let worst = NaN;
    let lastOutside = -1;

    const close = (endIdx: number) => {
      if (episodeStart < 0 || episodeKind === null) return;
      const startTime = timeSec[episodeStart]!;
      const endTime = timeSec[endIdx]!;
      const durationSec = endTime - startTime;
      if (endIdx - episodeStart + 1 >= MIN_EXCEEDANCE_ROWS) {
        const bound = episodeKind === 'max' ? bounds.max : bounds.min;
        const unit = role.unit ? ` ${role.unit}` : '';
        const direction = episodeKind === 'max' ? 'מעל ' : 'מתחת ל-';
        rows.push({
          timeSec: startTime,
          durationSec,
          label: `${role.label}: ${direction}${bound}${unit} (שיא ${worst.toFixed(1)}${unit})`,
          severity: 'critical',
        });
      }
      episodeStart = -1;
      episodeKind = null;
      worst = NaN;
    };

    for (let i = 0; i < limit; i++) {
      const v = series[i]!;
      if (!Number.isFinite(v)) continue;
      const overMax = hasMax && v > bounds.max!;
      const underMin = hasMin && v < bounds.min!;
      const kind: 'min' | 'max' | null = overMax ? 'max' : underMin ? 'min' : null;

      if (kind === null) {
        // Back inside the limit — but only a sustained return ends the
        // episode. A momentary dip is noise around the threshold, not a new
        // event.
        if (episodeStart >= 0 && i - lastOutside > MERGE_GAP_ROWS) close(lastOutside);
        continue;
      }
      // A value that crosses the OTHER limit is a genuinely different event.
      if (episodeKind !== null && episodeKind !== kind) close(lastOutside);
      if (episodeStart < 0) { episodeStart = i; episodeKind = kind; worst = v; }
      else if (kind === 'max' ? v > worst : v < worst) worst = v;
      lastOutside = i;
    }
    if (episodeStart >= 0) close(lastOutside);
  }

  rows.sort((a, b) => a.timeSec - b.timeSec);
  return rows;
}

/**
 * The event log.
 *
 * Everything here is derived from columns this export really carries:
 * exceedances, the engine start/stop transitions, takeoff and landing (from
 * airspeed), each sustained climb or descent (from the vertical profile), and
 * the sortie's peaks. What שובל logs beyond that — link loss, comms events,
 * flight-mode changes — has no source column here, and inventing rows for it
 * would be worse than an honestly shorter log.
 *
 * Every position is a row index and every span a count of rows: סהרון is keyed
 * by row (see xAxisMode.ts), so that is the axis an operator reads them against.
 */
const ENGINE_RUNNING_RPM = 500;

/** Airborne above this airspeed, back on the ground below the lower figure —
 * the gap keeps a gusty rotation or a fast taxi from flickering in and out. */
const AIRBORNE_KT = 40;
const ON_GROUND_KT = 30;
/** Rows a speed must hold before the change of state counts. */
const STATE_HOLD_ROWS = 50;

/** A climb or descent becomes an event only when it is a real change of
 * level, not a correction: this many feet, held over this many rows. */
const LEVEL_CHANGE_MIN_FT = 400;
const LEVEL_CHANGE_MIN_ROWS = 300;

const ft = (v: number) => `${Math.round(v).toLocaleString('he-IL')} ft`;

function argExtreme(values: NumericSeries | undefined, limit: number, pick: (v: number) => number): number {
  if (!values) return -1;
  let best = -1;
  let bestValue = -Infinity;
  for (let i = 0; i < Math.min(limit, values.length); i++) {
    const v = values[i]!;
    if (!Number.isFinite(v)) continue;
    const score = pick(v);
    if (score > bestValue) { bestValue = score; best = i; }
  }
  return best;
}

export function buildEventLog(
  seriesByRole: Record<string, NumericSeries>,
  timeSec: NumericSeries,
  exceedances: EventLogRow[],
  vertical: VerticalProfile | null = null,
): EventLogRow[] {
  const rows: EventLogRow[] = [...exceedances];
  const limit = timeSec.length;
  const at = (i: number) => timeSec[i]!;

  // Engine start / stop.
  const rpm = seriesByRole.rpm;
  if (rpm) {
    let running: boolean | null = null;
    for (let i = 0; i < Math.min(rpm.length, limit); i++) {
      const v = rpm[i]!;
      if (!Number.isFinite(v)) continue;
      const isRunning = v >= ENGINE_RUNNING_RPM;
      if (running === null) { running = isRunning; continue; }
      if (isRunning === running) continue;
      running = isRunning;
      rows.push({ timeSec: at(i), label: isRunning ? 'התנעת מנוע' : 'כיבוי מנוע', severity: 'normal' });
    }
  }

  // Takeoff / landing, from airspeed (ground speed when there is no IAS).
  const speed = seriesByRole.ias ?? seriesByRole.groundSpeed;
  if (speed) {
    let airborne = false;
    let candidate = -1;
    for (let i = 0; i < Math.min(speed.length, limit); i++) {
      const v = speed[i]!;
      if (!Number.isFinite(v)) continue;
      const crossing = airborne ? v < ON_GROUND_KT : v >= AIRBORNE_KT;
      if (!crossing) { candidate = -1; continue; }
      if (candidate < 0) candidate = i;
      if (i - candidate + 1 < STATE_HOLD_ROWS) continue;
      airborne = !airborne;
      rows.push({ timeSec: at(candidate), label: airborne ? 'המראה' : 'נחיתה', severity: 'normal' });
      candidate = -1;
    }
  }

  // Each real change of level, with where it started and ended.
  const altitude = seriesByRole.altitude ?? seriesByRole.altitudeGps;
  if (vertical && altitude) {
    for (const seg of vertical.segments) {
      if (seg.phase === 'cruise') continue;
      const from = altitude[seg.startIdx]!;
      const to = altitude[seg.endIdx]!;
      const spanRows = seg.endIdx - seg.startIdx + 1;
      if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
      if (Math.abs(to - from) < LEVEL_CHANGE_MIN_FT || spanRows < LEVEL_CHANGE_MIN_ROWS) continue;
      rows.push({
        timeSec: seg.startTimeSec,
        durationSec: seg.endTimeSec - seg.startTimeSec,
        label: `${seg.phase === 'climb' ? 'נסיקה' : 'הנמכה'} מ-${ft(from)} ל-${ft(to)}`,
        severity: 'normal',
      });
    }
  }

  // The sortie's peaks.
  const peak = (values: NumericSeries | undefined, label: (v: number) => string, pick = (v: number) => v) => {
    const i = argExtreme(values, limit, pick);
    if (i >= 0) rows.push({ timeSec: at(i), label: label(values![i]!), severity: 'normal' });
  };
  peak(altitude, (v) => `גובה מרבי ${ft(v)}`);
  peak(seriesByRole.ias, (v) => `מהירות אוויר מרבית ${v.toFixed(1)} kt`);
  peak(seriesByRole.roll, (v) => `זווית גלגול מרבית ${Math.abs(v).toFixed(1)}°`, Math.abs);

  rows.sort((a, b) => a.timeSec - b.timeSec);
  return rows;
}
