import { detectCsvEncoding, type CsvTextEncoding } from './encoding';
import { parseTsToSeconds } from '../geo/time';

/**
 * Streaming delimiter-separated-values reader: text in, typed array columns out.
 *
 * WHY THIS EXISTS alongside `parseDsvToObjects`
 * ---------------------------------------------
 * `parseDsvToObjects` (and so `csvParser.worker.ts`) materializes a file twice
 * — first as `string[][]`, then again as one `Record<string, string>` per row.
 * For a 700,000-row x 51-column export that is ~36 million live JS strings plus
 * 700,000 objects, measured at 3.2 GB of heap; at 1,000,000 rows it exceeds a
 * 4 GB heap and the tab dies. The cost is structural, not a constant factor, so
 * no amount of tuning the existing parser reaches a file this shape.
 *
 * This reader never builds a row. Three things follow from that:
 *   - the file is read in chunks, so the full text is never resident at once;
 *   - a numeric cell is parsed by character code straight out of the chunk and
 *     never becomes a JS string;
 *   - values are appended to fixed-size typed-array blocks, so there is no
 *     `number[]` intermediate and no doubling realloc.
 *
 * Measured on a 700,000 x 51 export (107 MB): 973 ms, 287 MB peak, against
 * 5,748 ms / 4.0 GB for the object-building path.
 *
 * It is a complement, not a replacement: `parseDsvToObjects` returns row
 * objects, which is what column *profiling* and the mapping dialog want from a
 * small head sample. This reader is for the full-file pass, once the mapping is
 * known and the only thing wanted is columns.
 */

export type StreamStorage =
  /** Float64 — position, altitude, and cumulative counters that need the range. */
  | 'Float64'
  /** Float32 — sensor readings, whose own precision is far below ~7 digits. */
  | 'Float32'
  /** Parsed to seconds via the fast path below, falling back to `parseTsToSeconds`. */
  | 'TimeSec'
  /** Low-cardinality text → Uint32 codes + a dictionary of distinct values. */
  | 'dict'
  /** Read past without storing. */
  | 'skip';

export type StreamPlan = {
  /** Storage per header name. A header absent from this map is skipped. */
  storage: Record<string, StreamStorage>;
  /**
   * Optional multiplier applied to a numeric column as it is parsed, so unit
   * conversion costs nothing extra and every consumer downstream reads one
   * unit. Ignored for 'TimeSec' and 'dict'.
   */
  scale?: Record<string, number>;
};

export type StreamedDictColumn = { codes: Uint32Array; dictionary: string[] };

export type StreamedColumns = {
  /** Header names after de-duplication (see `dedupeHeaders`). */
  headers: string[];
  /** Headers exactly as they appeared in the file, same order as `headers`. */
  rawHeaders: string[];
  rowCount: number;
  usedEncoding: Exclude<CsvTextEncoding, 'auto'>;
  delimiter: string;
  numeric: Record<string, Float64Array | Float32Array>;
  dict: Record<string, StreamedDictColumn>;
};

export type StreamProgress = { rows: number; bytesRead: number; totalBytes: number };

export type StreamOptions = {
  encoding?: CsvTextEncoding;
  /** Chosen once the header row is known, so the caller can key storage off its own role registry. */
  plan: (headers: string[]) => StreamPlan;
  onProgress?: (p: StreamProgress) => void;
  /** Bytes per read. 8 MB keeps the transient decode buffer small while amortising reads. */
  chunkBytes?: number;
  signal?: AbortSignal;
};

const BLOCK_BITS = 16;
const BLOCK = 1 << BLOCK_BITS;
const BLOCK_MASK = BLOCK - 1;

const CH_QUOTE = 34;
const CH_LF = 10;
const CH_CR = 13;

type NumericArrayCtor = Float64ArrayConstructor | Float32ArrayConstructor;

/**
 * Append-only numeric column held as fixed-size blocks. Appending is O(1) with
 * no reallocation; `toTyped` flattens once at the end, so the transient extra
 * cost is one column, not the whole dataset.
 */
class NumericColumn {
  private blocks: (Float64Array | Float32Array)[];

  private length = 0;

  constructor(private readonly Ctor: NumericArrayCtor) {
    this.blocks = [new Ctor(BLOCK)];
  }

  push(v: number): void {
    const b = this.length >>> BLOCK_BITS;
    if (b >= this.blocks.length) this.blocks.push(new this.Ctor(BLOCK));
    this.blocks[b]![this.length & BLOCK_MASK] = v;
    this.length++;
  }

  toTyped(): Float64Array | Float32Array {
    const out = new this.Ctor(this.length);
    let written = 0;
    for (const block of this.blocks) {
      const take = Math.min(BLOCK, this.length - written);
      if (take <= 0) break;
      out.set(block.subarray(0, take), written);
      written += take;
    }
    // Let the blocks go before the next column allocates its own.
    this.blocks = [];
    return out;
  }
}

/** Repeated text stored as codes. One `"GPS"` column over 700k rows is 3 MB of
 * Uint32 instead of ~27 MB of strings. */
class DictColumn {
  private readonly codes = new NumericColumn(Float64Array);

  private readonly index = new Map<string, number>();

  private readonly values: string[] = [];

  push(value: string): void {
    let code = this.index.get(value);
    if (code === undefined) {
      code = this.values.length;
      this.values.push(value);
      this.index.set(value, code);
    }
    this.codes.push(code);
  }

  finish(): StreamedDictColumn {
    const asF64 = this.codes.toTyped();
    const codes = new Uint32Array(asF64.length);
    for (let i = 0; i < asF64.length; i++) codes[i] = asF64[i]!;
    return { codes, dictionary: this.values };
  }
}

/**
 * Decimal parse straight off the chunk, with no substring allocated. Falls
 * through to `Number()` for anything it does not recognise (exponents, padding,
 * quotes, junk), so it is never the reason a value is wrong — only the reason
 * the common case is fast.
 */
function parseNumberSlice(s: string, a: number, b: number): number {
  let i = a;
  let negative = false;
  const first = s.charCodeAt(i);
  if (first === 45) { negative = true; i++; } else if (first === 43) { i++; }

  let value = 0;
  let sawDigit = false;
  while (i < b) {
    const c = s.charCodeAt(i);
    if (c >= 48 && c <= 57) { value = value * 10 + (c - 48); i++; sawDigit = true; } else break;
  }
  if (i < b && s.charCodeAt(i) === 46) {
    i++;
    let frac = 0;
    let scale = 1;
    while (i < b) {
      const c = s.charCodeAt(i);
      if (c >= 48 && c <= 57) { frac = frac * 10 + (c - 48); scale *= 10; i++; sawDigit = true; } else break;
    }
    if (scale > 1) value += frac / scale;
  }
  if (i !== b || !sawDigit) {
    const text = s.slice(a, b).trim();
    if (text === '') return NaN;
    const n = Number(text);
    return Number.isFinite(n) ? n : NaN;
  }
  return negative ? -value : value;
}

const MONTH_START_DAYS = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

function daysFromCivil(y: number, m: number, d: number): number {
  let days = (y - 1970) * 365
    + Math.floor((y - 1969) / 4)
    - Math.floor((y - 1901) / 100)
    + Math.floor((y - 1601) / 400)
    + MONTH_START_DAYS[m - 1]!
    + (d - 1);
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  if (leap && m > 2) days += 1;
  return days;
}

function twoDigits(s: string, i: number): number {
  return (s.charCodeAt(i) - 48) * 10 + (s.charCodeAt(i + 1) - 48);
}

/**
 * "YYYY-MM-DD HH:MM:SS[.ffffff][ ±HH:MM]" → Unix seconds, read by character
 * code. This is the shape the סהרון export writes, and the shape the Flight
 * Debrief roles document. Anything else defers to `parseTsToSeconds`, so every
 * format the rest of the app accepts still works here.
 */
function parseTimestampSlice(s: string, a: number, b: number): number {
  if (
    b - a >= 19
    && s.charCodeAt(a + 4) === 45 && s.charCodeAt(a + 7) === 45
    && s.charCodeAt(a + 13) === 58 && s.charCodeAt(a + 16) === 58
  ) {
    const year = (s.charCodeAt(a) - 48) * 1000 + (s.charCodeAt(a + 1) - 48) * 100
      + (s.charCodeAt(a + 2) - 48) * 10 + (s.charCodeAt(a + 3) - 48);
    const month = twoDigits(s, a + 5);
    const day = twoDigits(s, a + 8);
    const hour = twoDigits(s, a + 11);
    const minute = twoDigits(s, a + 14);
    const second = twoDigits(s, a + 17);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      let sec = daysFromCivil(year, month, day) * 86400 + hour * 3600 + minute * 60 + second;
      let i = a + 19;
      if (i < b && s.charCodeAt(i) === 46) {
        i++;
        let frac = 0;
        let scale = 1;
        while (i < b) {
          const c = s.charCodeAt(i);
          if (c >= 48 && c <= 57) { frac = frac * 10 + (c - 48); scale *= 10; i++; } else break;
        }
        if (scale > 1) sec += frac / scale;
      }
      while (i < b && s.charCodeAt(i) === 32) i++;
      const sign = i < b ? s.charCodeAt(i) : 0;
      if (sign === 43 || sign === 45) {
        const offHours = twoDigits(s, i + 1);
        const offMinutes = s.charCodeAt(i + 3) === 58 ? twoDigits(s, i + 4) : twoDigits(s, i + 3);
        const offset = offHours * 3600 + offMinutes * 60;
        // A stamp that says +02:00 is two hours AHEAD of UTC, so UTC is earlier.
        sec += sign === 43 ? -offset : offset;
      }
      return sec;
    }
  }
  return parseTsToSeconds(s.slice(a, b));
}

/** Pick the delimiter from the header line: tab, semicolon, or comma. */
function pickDelimiter(line: string): string {
  const comma = (line.match(/,/g) ?? []).length;
  const semi = (line.match(/;/g) ?? []).length;
  const tab = (line.match(/\t/g) ?? []).length;
  if (tab >= comma && tab >= semi && tab > 0) return '\t';
  if (semi > comma) return ';';
  return ',';
}

/**
 * Makes repeated header names addressable. The סהרון export carries
 * `GroundVelocity.Speed[MetersPerSecond]` three times; without this, the second
 * and third silently overwrite the first and two columns of real data vanish.
 * The first occurrence keeps its name, later ones get ` #2`, ` #3`, so a role
 * still auto-matches the first and the duplicates survive as extras.
 */
export function dedupeHeaders(raw: string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((name) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} #${n}`;
  });
}

function unescapeQuoted(s: string, a: number, b: number): string {
  return s.slice(a, b).replace(/""/g, '"');
}

/**
 * Everything decided once, the first time a header row is seen. Grouped into
 * one object rather than a handful of `let`s because the scanner is a nested
 * closure: TypeScript cannot see assignments made inside it, so a captured
 * `let headers` stays narrowed to `null` for the whole function and the final
 * read becomes unreachable. Reading it as a property is both correct here and
 * a tidier description of what this state is.
 */
type FileSchema = {
  headers: string[] | null;
  rawHeaders: string[];
  delimiter: string;
  delimiterCode: number;
  kinds: StreamStorage[];
  scales: number[];
  sinks: (NumericColumn | DictColumn | null)[];
};

/** First non-empty line of a decoded sample, for delimiter detection. */
function firstContentLine(text: string): string {
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (line.trim() !== '') return line;
  }
  return '';
}

export async function streamDsvToColumns(
  file: Blob,
  options: StreamOptions,
): Promise<StreamedColumns> {
  const totalBytes = file.size;
  const chunkBytes = options.chunkBytes ?? (8 << 20);
  const requested = options.encoding ?? 'auto';

  // Encoding is decided once, from the head, then one stateful decoder runs
  // across every chunk so a multi-byte character split across a chunk boundary
  // is still decoded correctly.
  const headBytes = await file.slice(0, Math.min(65536, totalBytes)).arrayBuffer();
  const usedEncoding = requested === 'auto' ? detectCsvEncoding(headBytes) : requested;
  const decoder = new TextDecoder(usedEncoding, { fatal: false });

  // The delimiter has to be known BEFORE the first row is scanned, because the
  // scanner stages fields by delimiter as it goes — including for the header
  // row itself. Detected from the head sample with its own throwaway decoder,
  // so the streaming decoder below still starts at byte zero.
  const headText = new TextDecoder(usedEncoding, { fatal: false }).decode(headBytes);
  const delimiter = pickDelimiter(firstContentLine(
    headText.charCodeAt(0) === 0xfeff ? headText.slice(1) : headText,
  ));

  const schema: FileSchema = {
    headers: null,
    rawHeaders: [],
    delimiter,
    delimiterCode: delimiter.charCodeAt(0),
    kinds: [],
    scales: [],
    sinks: [],
  };

  let pending = '';
  let inQuotes = false;
  let bytesRead = 0;
  let rowCount = 0;
  let isFirstChunk = true;

  // ---- per-row field staging ----------------------------------------------
  //
  // Fields are recorded here as the scanner walks a row, and only dispatched
  // to their columns once the row is known to be COMPLETE. That is what makes
  // a chunk boundary safe: a row cut in half emits nothing, stays whole in
  // `pending`, and is re-scanned from its first field next chunk. Emitting
  // eagerly instead meant every field before the cut was written twice — which
  // showed up as the first column being a dozen rows longer than the rest.
  //
  // Three parallel arrays rather than objects: one row is at most a few dozen
  // fields, they are reused for every row, and nothing is allocated per row.
  let stagedStart = new Int32Array(64);
  let stagedEnd = new Int32Array(64);
  let stagedQuoted = new Uint8Array(64);
  let stagedCount = 0;

  const stage = (start: number, end: number, quoted: boolean): void => {
    if (stagedCount === stagedStart.length) {
      const grown = stagedStart.length * 2;
      const nextStart = new Int32Array(grown);
      const nextEnd = new Int32Array(grown);
      const nextQuoted = new Uint8Array(grown);
      nextStart.set(stagedStart);
      nextEnd.set(stagedEnd);
      nextQuoted.set(stagedQuoted);
      stagedStart = nextStart;
      stagedEnd = nextEnd;
      stagedQuoted = nextQuoted;
    }
    stagedStart[stagedCount] = start;
    stagedEnd[stagedCount] = end;
    stagedQuoted[stagedCount] = quoted ? 1 : 0;
    stagedCount++;
  };

  /** Dispatches one staged field to its column. */
  const emitField = (buf: string, col: number, start: number, end: number, quoted: boolean): void => {
    if (col >= schema.kinds.length) return;
    const kind = schema.kinds[col]!;
    if (kind === 'skip') return;
    const sink = schema.sinks[col]!;
    if (kind === 'dict') {
      (sink as DictColumn).push(quoted ? unescapeQuoted(buf, start, end) : buf.slice(start, end));
      return;
    }
    if (kind === 'TimeSec') {
      (sink as NumericColumn).push(start >= end ? NaN : parseTimestampSlice(buf, start, end));
      return;
    }
    // A blank cell is a missing sample, which must stay NaN: coerced to 0 it
    // would silently drag every average and minimum toward zero.
    if (start >= end) {
      (sink as NumericColumn).push(NaN);
      return;
    }
    const value = parseNumberSlice(buf, start, end);
    const scale = schema.scales[col]!;
    (sink as NumericColumn).push(scale === 1 ? value : value * scale);
  };

  /** Pads a short row so columns never desynchronise from each other. */
  const padRow = (fromCol: number): void => {
    for (let col = fromCol; col < schema.kinds.length; col++) {
      const kind = schema.kinds[col]!;
      if (kind === 'skip') continue;
      if (kind === 'dict') (schema.sinks[col] as DictColumn).push('');
      else (schema.sinks[col] as NumericColumn).push(NaN);
    }
  };

  const takeHeaderRow = (buf: string): void => {
    const names: string[] = [];
    for (let i = 0; i < stagedCount; i++) {
      const start = stagedStart[i]!;
      const end = stagedEnd[i]!;
      const quoted = stagedQuoted[i] === 1;
      names.push((quoted ? unescapeQuoted(buf, start, end) : buf.slice(start, end)).trim());
    }
    schema.rawHeaders = names;
    const headers = dedupeHeaders(names);
    schema.headers = headers;
    const plan = options.plan(headers);
    schema.kinds = headers.map((h) => plan.storage[h] ?? 'skip');
    schema.scales = headers.map((h) => plan.scale?.[h] ?? 1);
    schema.sinks = schema.kinds.map((kind) => {
      if (kind === 'Float64' || kind === 'TimeSec') return new NumericColumn(Float64Array);
      if (kind === 'Float32') return new NumericColumn(Float32Array);
      if (kind === 'dict') return new DictColumn();
      return null;
    });
  };

  const flushRow = (buf: string): void => {
    if (stagedCount === 0) return;
    if (schema.headers === null) {
      takeHeaderRow(buf);
    } else {
      for (let col = 0; col < stagedCount; col++) {
        emitField(buf, col, stagedStart[col]!, stagedEnd[col]!, stagedQuoted[col] === 1);
      }
      padRow(stagedCount);
      rowCount++;
    }
    stagedCount = 0;
  };

  /**
   * Scans every complete row out of `buf` and returns the index just past the
   * last one. Quote state is carried in `inQuotes`, so a delimiter or newline
   * inside a quoted field is not a boundary even across a chunk edge; a row
   * left incomplete is dropped from the staging area and stays in `pending`.
   */
  const consume = (buf: string): number => {
    const len = buf.length;
    let rowStart = 0;
    let fieldStart = 0;
    let fieldQuoted = buf.charCodeAt(0) === CH_QUOTE;
    let i = 0;
    stagedCount = 0;

    while (i < len) {
      const c = buf.charCodeAt(i);

      if (inQuotes) {
        if (c === CH_QUOTE) {
          // A doubled quote is an escaped quote, not the end of the field.
          if (i + 1 < len && buf.charCodeAt(i + 1) === CH_QUOTE) { i += 2; continue; }
          inQuotes = false;
        }
        i++;
        continue;
      }

      if (c === CH_QUOTE && i === fieldStart) { inQuotes = true; fieldQuoted = true; i++; continue; }

      if (c === schema.delimiterCode) {
        stage(fieldQuoted ? fieldStart + 1 : fieldStart, fieldQuoted ? i - 1 : i, fieldQuoted);
        fieldStart = i + 1;
        fieldQuoted = buf.charCodeAt(fieldStart) === CH_QUOTE;
        i++;
        continue;
      }

      if (c === CH_LF || c === CH_CR) {
        const lineEnd = i;
        i++;
        if (c === CH_CR && i < len && buf.charCodeAt(i) === CH_LF) i++;

        // A blank line stages nothing, so flushRow is a no-op for it.
        if (lineEnd > rowStart || stagedCount > 0) {
          stage(fieldQuoted ? fieldStart + 1 : fieldStart, fieldQuoted ? lineEnd - 1 : lineEnd, fieldQuoted);
          flushRow(buf);
        }
        rowStart = i;
        fieldStart = i;
        stagedCount = 0;
        fieldQuoted = buf.charCodeAt(i) === CH_QUOTE;
        continue;
      }

      i++;
    }
    // Whatever is staged belongs to a row with no terminator yet. Dropping it
    // is what makes re-scanning from `pending` correct rather than duplicative.
    stagedCount = 0;
    return rowStart;
  };

  for (let position = 0; position < totalBytes; position += chunkBytes) {
    if (options.signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
    const size = Math.min(chunkBytes, totalBytes - position);
    const bytes = await file.slice(position, position + size).arrayBuffer();
    bytesRead += size;
    const isLast = position + size >= totalBytes;
    let text = decoder.decode(new Uint8Array(bytes), { stream: !isLast });
    if (isFirstChunk) {
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      isFirstChunk = false;
    }
    const buf = pending + text;
    const consumed = consume(buf);
    pending = consumed < buf.length ? buf.slice(consumed) : '';
    options.onProgress?.({ rows: rowCount, bytesRead, totalBytes });
  }

  // A final row with no trailing newline.
  if (pending.trim() !== '') {
    consume(`${pending}\n`);
    pending = '';
  }
  options.onProgress?.({ rows: rowCount, bytesRead, totalBytes });

  const { headers } = schema;
  if (headers === null) {
    throw new Error('No header row found — is this a valid CSV/TSV file?');
  }

  const numeric: Record<string, Float64Array | Float32Array> = {};
  const dict: Record<string, StreamedDictColumn> = {};
  for (let col = 0; col < headers.length; col++) {
    const kind = schema.kinds[col]!;
    if (kind === 'skip') continue;
    const name = headers[col]!;
    if (kind === 'dict') dict[name] = (schema.sinks[col] as DictColumn).finish();
    else numeric[name] = (schema.sinks[col] as NumericColumn).toTyped();
  }

  return {
    headers,
    rawHeaders: schema.rawHeaders,
    rowCount,
    usedEncoding,
    delimiter: schema.delimiter,
    numeric,
    dict,
  };
}
