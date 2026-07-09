/**
 * CSV text encodings common for Excel regional exports (e.g. Hebrew / EU Windows).
 * Browsers decode `File` as UTF-8 by default; legacy encodings need TextDecoder.
 *
 * @see https://encoding.spec.whatwg.org/
 */
export type CsvTextEncoding =
  | 'auto'
  | 'utf-8'
  | 'windows-1255'
  | 'windows-1252'
  | 'iso-8859-8';

const CANDIDATES: Exclude<CsvTextEncoding, 'auto'>[] = [
  'utf-8',
  'windows-1255',
  'windows-1252',
  'iso-8859-8',
];

/** Count Unicode replacement characters (mojibake signal). */
function countReplacement(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) === 0xfffd) n++;
  }
  return n;
}

/**
 * Heuristic: pick the label that decodes a sample with the fewest U+FFFD.
 * Ties lean toward utf-8, then windows-1255 (common for IL Excel CSV).
 */
export function detectCsvEncoding(sampleBytes: ArrayBuffer): Exclude<CsvTextEncoding, 'auto'> {
  const u8 = new Uint8Array(sampleBytes);
  if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) {
    return 'utf-8';
  }
  if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) return 'utf-8';
  if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) return 'utf-8';

  const preference: Record<Exclude<CsvTextEncoding, 'auto'>, number> = {
    'utf-8': 0,
    'windows-1255': 3,
    'windows-1252': 1,
    'iso-8859-8': 2,
  };

  let best: Exclude<CsvTextEncoding, 'auto'> = 'utf-8';
  let bestScore = Infinity;

  for (const label of CANDIDATES) {
    try {
      const dec = new TextDecoder(label, { fatal: false });
      const text = dec.decode(u8);
      const rep = countReplacement(text);
      const nonPrint = text.match(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g)?.length ?? 0;
      const score = rep * 1000 + nonPrint * 2 - preference[label] * 0.01;
      if (score < bestScore) {
        bestScore = score;
        best = label;
      }
    } catch {
      /* try next */
    }
  }
  return best;
}

/**
 * `encoding === 'auto'` → detect from the first 64k of the buffer, then decode all bytes.
 * Strips a UTF-8 BOM from the resulting string if present.
 */
export function decodeCsvToString(
  bytes: ArrayBuffer,
  encoding: CsvTextEncoding,
): { text: string; usedEncoding: Exclude<CsvTextEncoding, 'auto'> } {
  const sample = bytes.byteLength > 65536 ? bytes.slice(0, 65536) : bytes;
  const enc: Exclude<CsvTextEncoding, 'auto'> = encoding === 'auto'
    ? detectCsvEncoding(sample)
    : encoding;

  const dec = new TextDecoder(enc, { fatal: false });
  let text = dec.decode(bytes);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return { text, usedEncoding: enc };
}
