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
  | 'iso-8859-8'
  | 'utf-16le'
  | 'utf-16be';

/** The single-byte guesses; UTF-16 is recognised by its bytes, not scored. */
const CANDIDATES = [
  'utf-8',
  'windows-1255',
  'windows-1252',
  'iso-8859-8',
] as const;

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
  // UTF-16 is what Windows tools (PowerShell redirects, Notepad's "Unicode")
  // save a copied log as. Read as UTF-8 every other byte is a NUL, and nothing
  // in the file matches anything.
  if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) return 'utf-16le';
  if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) return 'utf-16be';
  const nul = utf16WithoutBom(u8);
  if (nul) return nul;

  const preference: Record<(typeof CANDIDATES)[number], number> = {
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

/** ASCII-range text in UTF-16 without a BOM: NULs on one side of each byte pair. */
function utf16WithoutBom(u8: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const n = Math.min(u8.length - (u8.length % 2), 4096);
  if (n < 8) return null;
  let evenNul = 0, oddNul = 0;
  for (let i = 0; i < n; i += 2) {
    if (u8[i] === 0) evenNul++;
    if (u8[i + 1] === 0) oddNul++;
  }
  const pairs = n / 2;
  if (oddNul > pairs * 0.4 && evenNul < pairs * 0.05) return 'utf-16le';
  if (evenNul > pairs * 0.4 && oddNul < pairs * 0.05) return 'utf-16be';
  return null;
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
