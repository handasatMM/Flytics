import type { ColorBand } from '../types';

/**
 * PRD §9 color rules — centralized.
 *
 * Boundary convention (PRD §9 callout): lower-bound INCLUSIVE, upper-bound EXCLUSIVE.
 * A value exactly on a threshold belongs to the HIGHER band. This convention is used
 * everywhere: chart threshold bands, table badges, legends.
 *
 * Example for roll: `|x| ∈ [0, 15)` is green, `[15, 25)` is yellow, `[25, ∞)` is red.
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

// PRD §9: roll colored by absolute magnitude.
export function rollColor(rollDeg: number): ColorBand {
  if (!Number.isFinite(rollDeg)) return band('gray');
  const abs = Math.abs(rollDeg);
  if (abs < 15) return band('green');
  if (abs < 25) return band('yellow');
  return band('red');
}

// PRD §9: antenna RX/TX elevation.
// NOTE: the PRD wrote "x < 30" as green. This is preserved verbatim. The convention
// treats upper bounds as exclusive — so 30 itself falls into orange band.
export function antennaElevationColor(deg: number): ColorBand {
  if (!Number.isFinite(deg)) return band('gray');
  if (deg < 30) return band('green');
  if (deg < 50) return band('orange');
  if (deg < 70) return band('yellow');
  return band('red');
}

// PRD §9: Es/No bands.
export function esNoColor(db: number): ColorBand {
  if (!Number.isFinite(db)) return band('gray');
  if (db < 2) return band('red');        // "-2 < x < 2" → below 2 is red
  if (db < 5) return band('yellow');
  if (db < 7) return band('orange');
  if (db < 9) return band('green');
  return band('darkGreen');
}

// Threshold breakpoints exported for ECharts visualMap configuration.
export const BREAKPOINTS = {
  rollAbs: [0, 15, 25],
  antElev: [0, 30, 50, 70],
  esNo: [-Infinity, 2, 5, 7, 9],
} as const;

export function bandsForEsNo() {
  return [
    { min: -Infinity, max: 2, color: COLORS.red, label: '< 2 dB' },
    { min: 2, max: 5, color: COLORS.yellow, label: '2–5 dB' },
    { min: 5, max: 7, color: COLORS.orange, label: '5–7 dB' },
    { min: 7, max: 9, color: COLORS.green, label: '7–9 dB' },
    { min: 9, max: Infinity, color: COLORS.darkGreen, label: '≥ 9 dB' },
  ];
}

export function bandsForAntennaElevation() {
  return [
    { min: 0, max: 30, color: COLORS.green, label: '< 30°' },
    { min: 30, max: 50, color: COLORS.orange, label: '30–50°' },
    { min: 50, max: 70, color: COLORS.yellow, label: '50–70°' },
    { min: 70, max: Infinity, color: COLORS.red, label: '≥ 70°' },
  ];
}

export function bandsForRoll() {
  return [
    { min: 0, max: 15, color: COLORS.green, label: '|roll| < 15°' },
    { min: 15, max: 25, color: COLORS.yellow, label: '15° ≤ |roll| < 25°' },
    { min: 25, max: Infinity, color: COLORS.red, label: '|roll| ≥ 25°' },
  ];
}
