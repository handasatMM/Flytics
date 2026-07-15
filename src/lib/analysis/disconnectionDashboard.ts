import { isAbsoluteEpochSeconds } from '../geo/time';

/** One detected disconnection, tagged with which aircraft it came from. */
export type DisconnectionDashboardEvent = {
  aircraftId: string;
  aircraftLabel: string;
  timeSec: number;
  durationSec: number;
  /** NaN when no altitude array was available for this aircraft. */
  altitude: number;
};

export type CountBucket = { label: string; count: number };

export type DisconnectionDashboardStats = {
  totalEvents: number;
  totalDisconnectedHours: number;
  longestDisconnectionSec: number;
  hasAbsoluteTime: boolean;
  hourly: { hour: number; count: number }[]; // always length 24
  durationBuckets: CountBucket[];
  altitudeBuckets: CountBucket[];
  altitudeKnownCount: number;
  totalFlightHours: number;
  disconnectionRatePerHour: number;
  mostAffectedHour: { hour: number; count: number } | null;
  typicalDurationBucket: CountBucket | null;
  mostAffectedAltitudeBucket: CountBucket | null;
  mostDisconnectionsAircraft: { label: string; count: number } | null;
  fewestDisconnectionsAircraft: { label: string; count: number } | null;
};

const DURATION_BUCKETS = [
  { label: '< 15 min', max: 15 * 60 },
  { label: '15 min – 1 hr', max: 60 * 60 },
  { label: '1 – 2 hrs', max: 2 * 60 * 60 },
  { label: '≥ 2 hrs', max: Infinity },
];

const ALTITUDE_BUCKETS = [
  { label: '< 5,000 ft', max: 5000 },
  { label: '5k – 10k ft', max: 10000 },
  { label: '10k – 20k ft', max: 20000 },
  { label: '20k – 30k ft', max: 30000 },
  { label: '≥ 30,000 ft', max: Infinity },
];

function bucketIndex(value: number, defs: { max: number }[]): number {
  for (let i = 0; i < defs.length; i++) if (value < defs[i].max) return i;
  return defs.length - 1;
}

function argmaxCount<T extends { count: number }>(items: T[]): T | null {
  let best: T | null = null;
  for (const it of items) if (!best || it.count > best.count) best = it;
  return best && best.count > 0 ? best : null;
}

/**
 * Aggregates already-detected disconnection events (see `computeDisconnectionEvents`,
 * called once per aircraft by the caller with whichever field/comparison/threshold the
 * user has configured) into the summary numbers and distributions the dashboard shows.
 *
 * Pure and app-agnostic: works identically for the satellite-comms and Supernova apps,
 * since by this point events have already been reduced to plain aircraftId/label/time/
 * duration/altitude values.
 */
export function buildDisconnectionDashboardStats(
  events: DisconnectionDashboardEvent[],
  aircraftMeta: { id: string; label: string }[],
  totalFlightSec: number,
): DisconnectionDashboardStats {
  const totalEvents = events.length;
  const totalDisconnectedSec = events.reduce((s, e) => s + e.durationSec, 0);
  const longestDisconnectionSec = events.reduce((m, e) => Math.max(m, e.durationSec), 0);

  const hasAbsoluteTime = totalEvents > 0 && events.every((e) => isAbsoluteEpochSeconds(e.timeSec));
  const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));
  if (hasAbsoluteTime) {
    for (const e of events) hourly[new Date(e.timeSec * 1000).getHours()].count++;
  }

  const durationBuckets = DURATION_BUCKETS.map((d) => ({ label: d.label, count: 0 }));
  for (const e of events) durationBuckets[bucketIndex(e.durationSec, DURATION_BUCKETS)].count++;

  const altitudeBuckets = ALTITUDE_BUCKETS.map((d) => ({ label: d.label, count: 0 }));
  let altitudeKnownCount = 0;
  for (const e of events) {
    if (!Number.isFinite(e.altitude)) continue;
    altitudeKnownCount++;
    altitudeBuckets[bucketIndex(e.altitude, ALTITUDE_BUCKETS)].count++;
  }

  const totalFlightHours = totalFlightSec / 3600;
  const disconnectionRatePerHour = totalFlightHours > 0 ? totalEvents / totalFlightHours : NaN;

  const perAircraftCount = new Map<string, number>();
  for (const m of aircraftMeta) perAircraftCount.set(m.id, 0);
  for (const e of events) perAircraftCount.set(e.aircraftId, (perAircraftCount.get(e.aircraftId) ?? 0) + 1);

  let mostDisconnectionsAircraft: { label: string; count: number } | null = null;
  let fewestDisconnectionsAircraft: { label: string; count: number } | null = null;
  for (const m of aircraftMeta) {
    const count = perAircraftCount.get(m.id) ?? 0;
    if (!mostDisconnectionsAircraft || count > mostDisconnectionsAircraft.count) {
      mostDisconnectionsAircraft = { label: m.label, count };
    }
    if (!fewestDisconnectionsAircraft || count < fewestDisconnectionsAircraft.count) {
      fewestDisconnectionsAircraft = { label: m.label, count };
    }
  }

  return {
    totalEvents,
    totalDisconnectedHours: totalDisconnectedSec / 3600,
    longestDisconnectionSec,
    hasAbsoluteTime,
    hourly,
    durationBuckets,
    altitudeBuckets,
    altitudeKnownCount,
    totalFlightHours,
    disconnectionRatePerHour,
    mostAffectedHour: hasAbsoluteTime ? argmaxCount(hourly) : null,
    typicalDurationBucket: argmaxCount(durationBuckets),
    mostAffectedAltitudeBucket: argmaxCount(altitudeBuckets),
    mostDisconnectionsAircraft,
    fewestDisconnectionsAircraft,
  };
}
