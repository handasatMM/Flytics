import type { NumericSeries, OverviewStats, RoleBounds } from '../../../flightdebrief/lib/apiTypes';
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

/** A crossing has to last this long to be worth a row — otherwise a single
 * noisy sample at the limit produces an event. */
const MIN_EXCEEDANCE_SEC = 1;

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

    const close = (endIdx: number) => {
      if (episodeStart < 0 || episodeKind === null) return;
      const startTime = timeSec[episodeStart]!;
      const endTime = timeSec[endIdx]!;
      const durationSec = endTime - startTime;
      if (durationSec >= MIN_EXCEEDANCE_SEC) {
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

      if (kind === null) { close(i > 0 ? i - 1 : 0); continue; }
      // A value that crosses the other limit starts a new, separate episode.
      if (episodeKind !== null && episodeKind !== kind) close(i - 1);
      if (episodeStart < 0) { episodeStart = i; episodeKind = kind; worst = v; }
      else if (kind === 'max' ? v > worst : v < worst) worst = v;
    }
    close(limit - 1);
  }

  rows.sort((a, b) => a.timeSec - b.timeSec);
  return rows;
}

/**
 * The event log.
 *
 * For סהרון this is the exceedances plus the engine start/stop transitions —
 * everything else שובל logs (link loss, comms events, flight-mode changes) has
 * no source column in this export, so inventing rows for it would be worse
 * than an honestly short log.
 */
const ENGINE_RUNNING_RPM = 500;

export function buildEventLog(
  seriesByRole: Record<string, NumericSeries>,
  timeSec: NumericSeries,
  exceedances: EventLogRow[],
): EventLogRow[] {
  const rows: EventLogRow[] = [...exceedances];
  const rpm = seriesByRole.rpm;

  if (rpm) {
    const limit = Math.min(rpm.length, timeSec.length);
    let running: boolean | null = null;
    for (let i = 0; i < limit; i++) {
      const v = rpm[i]!;
      if (!Number.isFinite(v)) continue;
      const isRunning = v >= ENGINE_RUNNING_RPM;
      if (running === null) { running = isRunning; continue; }
      if (isRunning === running) continue;
      running = isRunning;
      rows.push({
        timeSec: timeSec[i]!,
        label: isRunning ? 'התנעת מנוע' : 'כיבוי מנוע',
        severity: 'normal',
      });
    }
  }

  rows.sort((a, b) => a.timeSec - b.timeSec);
  return rows;
}
