import type { Tower } from '../../lib/towersApi';

/**
 * The data's GndStationCmd column carries values like "Gnd2" (a non-numeric
 * prefix plus the station number), while a tower's admin-entered "number"
 * field is a plain integer — extracts the trailing digits so the two can be
 * matched regardless of the exact prefix wording.
 */
export function parseGndStationNumber(raw: string): number | null {
  const m = /(\d+)\s*$/.exec(raw.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

/** The tower currently linked per a raw GndStationCmd value, or null if it
 * doesn't resolve to any configured tower (unset, unrecognized prefix, or a
 * number nobody configured yet). */
export function resolveActiveTower(towers: Tower[], gndStationCmd: string | undefined): Tower | null {
  if (!gndStationCmd) return null;
  const n = parseGndStationNumber(gndStationCmd);
  if (n === null) return null;
  return towers.find((t) => t.number === n) ?? null;
}
