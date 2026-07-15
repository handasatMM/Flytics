import { computeBbox } from '../../lib/geo/distance';
import type { FlightDebriefDataset, FlightDebriefRawColumns, PlatformType } from './types';

/**
 * Deterministic demo flights so the search screen has real content to filter
 * over before any CSV has been uploaded. Seeded PRNG keeps values stable
 * across reloads (useful for screenshots/tests). Swap out once real flights
 * are uploaded — this is display-only seed data, not a fixture the app depends on.
 */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PALETTE = [
  '#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c',
];

type Seed = {
  tailNumber: string;
  sortieId: string;
  platformType: PlatformType;
  date: string;
  seed: number;
  startLat: number;
  startLon: number;
  headingDeg: number;
  durationMin: number;
};

const SEEDS: Seed[] = [
  { tailNumber: '4X-345', sortieId: 'S-1042', platformType: 'fixedWing', date: '2026-06-20', seed: 101, startLat: 32.01, startLon: 34.79, headingDeg: 20, durationMin: 95 },
  { tailNumber: '4X-212', sortieId: 'S-1043', platformType: 'rotary', date: '2026-06-25', seed: 202, startLat: 31.25, startLon: 34.45, headingDeg: -40, durationMin: 55 },
  { tailNumber: '4X-560', sortieId: 'S-1044', platformType: 'jet', date: '2026-07-01', seed: 303, startLat: 32.81, startLon: 35.0, headingDeg: 80, durationMin: 70 },
  { tailNumber: '4X-891', sortieId: 'S-1045', platformType: 'fixedWing', date: '2026-07-05', seed: 404, startLat: 31.6, startLon: 34.9, headingDeg: -100, durationMin: 120 },
  { tailNumber: '4X-104', sortieId: 'S-1046', platformType: 'rotary', date: '2026-07-10', seed: 505, startLat: 32.3, startLon: 34.6, headingDeg: 150, durationMin: 40 },
  { tailNumber: '4X-733', sortieId: 'S-1047', platformType: 'jet', date: '2026-07-14', seed: 606, startLat: 31.9, startLon: 35.15, headingDeg: -15, durationMin: 85 },
];

export function generateDemoFlights(): FlightDebriefDataset[] {
  return SEEDS.map((s, i) => buildFlight(s, PALETTE[i % PALETTE.length]));
}

/**
 * Scatters `count` non-overlapping [start, len] windows across [0, n), with `len`
 * an absolute sample count (not a fraction of n) — so a "short" dip stays short
 * regardless of how long the flight is.
 */
function scatterWindows(
  rand: () => number, n: number, count: number, minLen: number, maxLen: number,
): { start: number; len: number }[] {
  const windows: { start: number; len: number }[] = [];
  let attempts = 0;
  while (windows.length < count && attempts < count * 20) {
    attempts++;
    const len = Math.max(1, Math.round(minLen + rand() * (maxLen - minLen)));
    const start = Math.floor(rand() * Math.max(1, n - len));
    const overlaps = windows.some((w) => start < w.start + w.len + 5 && start + len + 5 > w.start);
    if (!overlaps) windows.push({ start, len });
  }
  return windows;
}

function buildFlight(s: Seed, color: string): FlightDebriefDataset {
  const rand = mulberry32(s.seed);
  const stepSec = 5;
  const n = Math.round((s.durationMin * 60) / stepSec);

  const timeSec = new Float64Array(n);
  const lat = new Float64Array(n);
  const lon = new Float64Array(n);
  const altitude = new Float64Array(n);
  const speedKmh = new Float32Array(n);
  const fuelPercent = new Float32Array(n);
  const batteryVoltage = new Float32Array(n);
  const engineTempC = new Float32Array(n);
  const channel1Quality = new Float32Array(n);
  const channel2Quality = new Float32Array(n);
  const channel3Quality = new Float32Array(n);
  const gpsBlocked = new Array<string>(n);
  const gpsSatellites = new Float32Array(n);
  const tailNumber = new Array<string>(n).fill(s.tailNumber);
  const sortieId = new Array<string>(n).fill(s.sortieId);
  const platformType = new Array<string>(n).fill(s.platformType);
  const componentFaults: [Array<string>, Array<string>, Array<string>, Array<string>] = [
    new Array<string>(n).fill('false'), new Array<string>(n).fill('false'),
    new Array<string>(n).fill('false'), new Array<string>(n).fill('false'),
  ];
  const fuelCapacityLiters = new Float32Array(n);

  const dayStartSec = Date.parse(`${s.date}T08:00:00`) / 1000 + s.seed;
  const cruiseAlt = s.platformType === 'rotary' ? 3000 + rand() * 1500 : 18000 + rand() * 12000;
  const cruiseSpeed = s.platformType === 'rotary' ? 180 + rand() * 60 : s.platformType === 'jet' ? 750 + rand() * 150 : 350 + rand() * 100;
  const headingRad = (s.headingDeg * Math.PI) / 180;

  // Channel 1 is the primary, disconnect-prone link: many brief dips (1-2 samples,
  // i.e. 0-5s — under the 10s "sustained" bar) plus a few genuinely sustained ones
  // (4-7 samples, 15-30s). Channels 2/3 are steadier backup links.
  const ch1Dips = [
    ...scatterWindows(rand, n, 3, 4, 7),
    ...scatterWindows(rand, n, 16, 1, 2),
  ];
  const ch2Dips = scatterWindows(rand, n, 2, 1, 3);
  const gpsBlockWindows = scatterWindows(rand, n, 2, 2, 4);

  const inAnyWindow = (windows: { start: number; len: number }[], i: number) =>
    windows.some((w) => i >= w.start && i < w.start + w.len);

  // Roughly half the demo flights come back with one faulted component, so the
  // components tab isn't all-green across every seeded flight.
  const faultyComponentIdx = rand() < 0.5 ? Math.floor(rand() * 4) : -1;
  const faultWindow = faultyComponentIdx >= 0 ? scatterWindows(rand, n, 1, 3, 8)[0] : null;
  if (faultWindow) {
    for (let i = faultWindow.start; i < faultWindow.start + faultWindow.len; i++) {
      componentFaults[faultyComponentIdx][i] = 'true';
    }
  }

  const capacityL = s.platformType === 'rotary' ? 90 + rand() * 30 : 200 + rand() * 60;
  fuelCapacityLiters.fill(capacityL);
  const batterySagCenter = 0.65 + rand() * 0.15; // one brief under-load sag point per flight
  const fuelBurnRate = 55 + rand() * 15; // constant per flight — a jittery rate would swing wildly once charted as a derivative

  let curLat = s.startLat;
  let curLon = s.startLon;
  let fuel = 100;

  for (let i = 0; i < n; i++) {
    timeSec[i] = dayStartSec + i * stepSec;
    const t = i / n; // 0..1 progress through the flight
    const climbPhase = Math.min(1, t / 0.12);
    const descentPhase = Math.min(1, (1 - t) / 0.15);
    const phaseFactor = Math.min(climbPhase, descentPhase);

    altitude[i] = cruiseAlt * phaseFactor;
    const speed = cruiseSpeed * (0.3 + 0.7 * phaseFactor);
    speedKmh[i] = speed + (rand() - 0.5) * 8;

    const distKm = (speed * stepSec) / 3600;
    const degPerKm = 1 / 111.32;
    curLat += Math.cos(headingRad) * distKm * degPerKm + (rand() - 0.5) * 0.0006;
    curLon += Math.sin(headingRad) * distKm * degPerKm / Math.cos((curLat * Math.PI) / 180) + (rand() - 0.5) * 0.0006;
    lat[i] = curLat;
    lon[i] = curLon;

    fuel = Math.max(4, 100 - (t * fuelBurnRate));
    fuelPercent[i] = fuel;

    const sag = Math.exp(-((t - batterySagCenter) ** 2) / (2 * 0.04 ** 2)) * 2.6;
    batteryVoltage[i] = 28.2 - t * 15 - sag + (rand() - 0.5) * 0.2;
    engineTempC[i] = 78 + phaseFactor * 14 + (rand() - 0.5) * 3;

    channel1Quality[i] = inAnyWindow(ch1Dips, i) ? 10 + rand() * 25 : 70 + rand() * 25;
    channel2Quality[i] = inAnyWindow(ch2Dips, i) ? 30 + rand() * 20 : 82 + rand() * 15;
    channel3Quality[i] = 92 + rand() * 8;

    const inGpsBlock = inAnyWindow(gpsBlockWindows, i);
    gpsBlocked[i] = inGpsBlock ? 'true' : 'false';
    gpsSatellites[i] = inGpsBlock ? rand() * 2 : 7 + rand() * 5;
  }

  const raw: FlightDebriefRawColumns = {
    timeSec, lat, lon, altitude, speedKmh, fuelPercent, batteryVoltage, engineTempC,
    channel1Quality, channel2Quality, channel3Quality, gpsBlocked, gpsSatellites,
    tailNumber, sortieId, platformType,
    component1Fault: componentFaults[0], component2Fault: componentFaults[1],
    component3Fault: componentFaults[2], component4Fault: componentFaults[3],
    fuelCapacityLiters, extras: {},
  };

  return {
    id: `demo-${s.tailNumber}-${s.sortieId}`,
    label: `${s.sortieId} — ${s.tailNumber}`,
    color,
    raw,
    meta: {
      fileName: `${s.sortieId}.csv`,
      rowCount: n,
      durationSec: timeSec[n - 1] - timeSec[0],
      loadedAt: Date.now(),
      bbox: computeBbox(lat, lon),
      tailNumber: s.tailNumber,
      sortieId: s.sortieId,
      platformType: s.platformType,
      date: s.date,
    },
  };
}
