/**
 * Parse numeric cells from CSV / Excel→CSV, including:
 * - US / EU groupings: 1,234.56  and 1.234,56
 * - Comma decimals: 32,11
 * - Degree annotations: 12,3°  12.3 deg  (deg)  {deg}
 * - DMS:  32°7'8.2"N  32,07°7'8,2"
 * - Compass suffix: 32,5N  45.0W  (E/N positive, S/W negative for lat/lon)
 * - Strips mojibake (U+FFFD) and stray `?` in corrupted exports
 */

const MOJIBAKE = /[\uFFFD?]+/g;
const DEG_GLYPHS = /[°\u00B0\u00BA\u02DA\u2218]/g;

function stripAllWhitespace(s: string): string {
  return s.replace(/[\s\u00a0\u202f\u2007\u2003]/g, '');
}

function applyLocaleNumberRules(s0: string): number {
  let s = s0;
  if (s === '' || /^#/.test(s)) return NaN;
  if (/^nan$/i.test(s) || s === '-' || s === ',') return NaN;

  const negParens = /^\((.*)\)$/.exec(s);
  if (negParens) s = `-${negParens[1]}`;

  if (/^[+-]?(?:\d+\.?\d*|\d*\.?\d+)[eE][+-]?\d+$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }

  const commaI = s.indexOf(',');
  const dotI = s.indexOf('.');

  if (commaI >= 0 && dotI >= 0) {
    if (commaI > dotI) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (commaI >= 0) {
    const parts = s.split(',');
    if (parts.length > 2) {
      s = s.replace(/,/g, '');
    } else if (parts.length === 2) {
      const [a, b] = parts;
      if (!/^\d+$/.test(a) || !/^\d+$/.test(b)) {
        s = `${a}.${b}`;
      } else if (b.length === 3 && a.length >= 1 && a.length <= 3) {
        if (a.length === 1 && a !== '0') s = a + b;
        else s = `${a}.${b}`;
      } else {
        s = `${a}.${b}`;
      }
    }
  } else if (dotI >= 0) {
    const parts = s.split('.');
    if (parts.length > 2) {
      s = parts.slice(0, -1).join('') + '.' + parts[parts.length - 1];
    }
  }

  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/**
 * DMS to decimal degrees. Fails (null) if the string does not look like DMS.
 */
function tryParseDmsToDecimal(s0: string): number | null {
  const t = s0.replace(/[\s\u00a0\u202f]+/g, ' ').trim();
  if (!/°/.test(t)) return null;
  // One line: d° m[′'] [s["″]]? [NSEW]?
  const dmsRe =
    /^([+-]?\d{1,3}(?:[.,]\d+)?)\s*°\s*(\d{1,2}(?:[.,]\d+)?)(?:\s*[''′\u2019\u2032]\s*(\d{1,2}(?:[.,]\d+)?))?(?:\s*["\u201D\u2033″]?\s*)?([NSEWnsew])?$/i;
  const m = t.match(dmsRe);
  if (!m) return null;

  const dTok = m[1] ?? '';
  const minTok = m[2] ?? '0';
  const secTok = m[3] ?? '';
  const d = applyLocaleNumberRules(stripAllWhitespace(dTok.replace(MOJIBAKE, '')));
  const min = applyLocaleNumberRules(stripAllWhitespace(minTok.replace(MOJIBAKE, '')));
  const sec = secTok !== ''
    ? applyLocaleNumberRules(stripAllWhitespace(secTok.replace(MOJIBAKE, '')))
    : 0;
  if (!Number.isFinite(d) || !Number.isFinite(min) || !Number.isFinite(sec)) return null;
  if (min >= 60 || sec >= 60) return null;

  let v = Math.abs(d) + min / 60 + sec / 3600;
  if (d < 0) v = -v;
  const letter = m[4];
  if (letter) {
    const u = letter.toUpperCase();
    if (u === 'S' || u === 'W') v = -Math.abs(v);
  }
  return v;
}

/**
 * Trailing N/S/E/W: S and W make the numeric magnitude negative.
 * The numeric part may include an optional `°` before the letter, e.g. `12,3°N`.
 */
function extractHemisphereSign(s0: string): { text: string; sign: 1 | -1 } {
  const s = s0.trim().replace(/[\s\u00a0]+/g, ' ');
  const m = s.match(/^(.*\d)\s*°?\s*([NSEWnsew])$/i);
  if (!m) return { text: s0.trim(), sign: 1 };
  const ch = m[2].toUpperCase();
  const before = m[1].trim();
  if (before === '') return { text: s0.trim(), sign: 1 };
  if (ch === 'S' || ch === 'W') return { text: before, sign: -1 };
  return { text: before, sign: 1 };
}

export function parseNumericCell(raw: string): number {
  const s0 = String(raw).trim();
  if (s0 === '' || /^#/.test(s0)) return NaN;

  const dms = tryParseDmsToDecimal(s0);
  if (dms !== null && Number.isFinite(dms)) return dms;

  const workIn = s0.replace(MOJIBAKE, '');
  const { text: noHemi, sign: hem } = extractHemisphereSign(workIn);
  const work = stripAllWhitespace(
    noHemi
      .replace(MOJIBAKE, '')
      .replace(DEG_GLYPHS, '')
      .replace(/\(deg(rees?)?\)/gi, '')
      .replace(/\{deg(rees?)?\}/gi, '')
      .replace(/\bdeg(rees?)?\b/gi, ''),
  );

  const n = applyLocaleNumberRules(work);
  if (!Number.isFinite(n)) return NaN;
  return n * hem;
}
