/**
 * Which of the aircraft's two antennas is live, from the `antSelectInd`
 * column.
 *
 * The source carries the two words "Up" and "Down", but not dependably in one
 * casing — this is a status string written by equipment, not a controlled
 * vocabulary, so it is matched case-insensitively and with surrounding
 * whitespace stripped. A value that is neither is NOT coerced into one: it
 * returns null, which the 3D view draws as "neither antenna lit" and the
 * ribbon chart draws in grey. Guessing would silently show a confident green
 * antenna for a value nobody has seen before.
 *
 * "Up" and "Down" name the antenna's position on the airframe, not a state —
 * Up is the blade on top of the fuselage, Down the one underneath. Both exist
 * at all times; the column says which one is transmitting.
 */
export type AntennaSelection = 'up' | 'down';

/** The spellings seen in the field, plus the obvious positional synonyms.
 * Anything else is left unrecognised on purpose. */
const UP_WORDS = new Set(['up', 'u', 'top', 'upper']);
const DOWN_WORDS = new Set(['down', 'd', 'bottom', 'bot', 'lower', 'under']);

export function parseAntennaSelection(raw: string | null | undefined): AntennaSelection | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  if (key === '') return null;
  if (UP_WORDS.has(key)) return 'up';
  if (DOWN_WORDS.has(key)) return 'down';
  return null;
}

/** For labels and tooltips — the raw value is kept for display elsewhere, so
 * this is only used where a normalised name is wanted. */
export function antennaSelectionLabel(sel: AntennaSelection | null): string {
  if (sel === 'up') return 'Top antenna';
  if (sel === 'down') return 'Bottom antenna';
  return 'Unknown';
}

/* ---- Colours ----------------------------------------------------------
 * Green means "this is the one transmitting". The idle antenna is a dull
 * grey, NOT red: it is not faulty and nothing is wrong with it, it simply is
 * not the selected one, and a red mark on healthy hardware is a false alarm.
 * Both antennas stay visible either way, so the switch reads as the beam
 * moving from one to the other rather than as hardware appearing and
 * disappearing. */
export const ANTENNA_ACTIVE_COLOR = '#2ecc71';
export const ANTENNA_IDLE_COLOR = '#49586b';
/** Only the live antenna glows; the idle one is lit by the scene alone. */
export const ANTENNA_ACTIVE_EMISSIVE = 0.85;
export const ANTENNA_IDLE_EMISSIVE = 0;
