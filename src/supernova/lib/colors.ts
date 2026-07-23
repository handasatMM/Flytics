import type { ColorBand } from '../../lib/types';

/**
 * Supernova-specific color bands (signal quality / latency / ping drop) —
 * kept separate from the shared `lib/colors/rules.ts` (satcom's PRD §9 roll
 * / antenna-elevation / Es-No bands), since these metrics don't exist on the
 * satcom side.
 */

export const COLORS = {
  green: '#27ae60',
  darkGreen: '#145a32',
  yellow: '#f1c40f',
  orange: '#e67e22',
  red: '#c0392b',
  gray: '#7f8c8d',
} as const;

function band(name: keyof typeof COLORS): ColorBand {
  return { name, hex: COLORS[name] };
}

/** Signal quality percentage — higher is better. */
export function signalQualityColor(pct: number): ColorBand {
  if (!Number.isFinite(pct)) return band('gray');
  if (pct < 40) return band('red');
  if (pct < 60) return band('orange');
  if (pct < 80) return band('yellow');
  return band('green');
}

/** Latency in ms — lower is better. */
export function latencyColor(ms: number): ColorBand {
  if (!Number.isFinite(ms)) return band('gray');
  if (ms > 200) return band('red');
  if (ms > 100) return band('orange');
  if (ms > 50) return band('yellow');
  return band('green');
}

/** Ping drop rate percentage — lower is better. */
export function pingDropColor(pct: number): ColorBand {
  if (!Number.isFinite(pct)) return band('gray');
  if (pct > 10) return band('red');
  if (pct > 5) return band('orange');
  if (pct > 1) return band('yellow');
  return band('green');
}

export function bandsForSignalQuality() {
  return [
    { min: 0, max: 40, color: COLORS.red, label: '< 40%' },
    { min: 40, max: 60, color: COLORS.orange, label: '40–60%' },
    { min: 60, max: 80, color: COLORS.yellow, label: '60–80%' },
    { min: 80, max: Infinity, color: COLORS.green, label: '≥ 80%' },
  ];
}

export function bandsForLatency() {
  return [
    { min: 0, max: 50, color: COLORS.green, label: '≤ 50 ms' },
    { min: 50, max: 100, color: COLORS.yellow, label: '50–100 ms' },
    { min: 100, max: 200, color: COLORS.orange, label: '100–200 ms' },
    { min: 200, max: Infinity, color: COLORS.red, label: '> 200 ms' },
  ];
}
