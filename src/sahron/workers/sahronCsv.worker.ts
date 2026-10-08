/// <reference lib="webworker" />
import { decodeCsvToString, type CsvTextEncoding } from '../../lib/csv/encoding';
import { parseDsvToObjects, type CsvObjectRow } from '../../lib/csv/parseDsvText';
import { streamDsvToColumns } from '../../lib/csv/streamDsvToColumns';
import type { RoleBounds } from '../../flightdebrief/lib/apiTypes';
import { buildSahronFlights, sahronStoragePlan } from '../lib/buildFlights';
import type { SahronFlightBundle } from '../lib/types';

/**
 * סהרון's import worker.
 *
 * Deliberately thin: every decision lives in the pure modules it calls
 * (streamDsvToColumns, buildSahronFlights), which is what lets the whole
 * pipeline be tested in Node without a browser or a bundler. This file only
 * moves messages and chooses which phase to run.
 *
 * Two phases, matching the pattern csvParser.worker.ts already established:
 *
 *   'profile' — decode the head only, return the header row and a sample of
 *               rows so the main thread can profile columns, auto-map, and (if
 *               needed) put the mapping dialog up. Reads a few megabytes, not
 *               the file.
 *
 *   'build'   — stream the whole file into typed arrays, split it into sorties
 *               and build one bundle per sortie. All of it off the main
 *               thread, so a 700,000-row file never blocks a frame.
 */

/** Enough of the head to profile from without reading the file. */
const PROFILE_HEAD_BYTES = 4 * 1024 * 1024;

type ProfileMsg = {
  type: 'profile';
  id: string;
  file: File;
  encoding: CsvTextEncoding;
  sampleRows: number;
};

type BuildMsg = {
  type: 'build';
  id: string;
  file: File;
  encoding: CsvTextEncoding;
  /** Source column -> role id, already resolved on the main thread. */
  roleByColumn: Record<string, string>;
  /** Columns to keep as dictionary-encoded text rather than numbers. */
  textColumns: string[];
  thresholdsByRole: Record<string, RoleBounds>;
};

type InMsg = ProfileMsg | BuildMsg;

export type SahronWorkerOut =
  | { type: 'profile_done'; id: string; headers: string[]; sampleRows: CsvObjectRow[] }
  | { type: 'progress'; id: string; rows: number; bytesRead: number; totalBytes: number }
  | { type: 'done'; id: string; flights: SahronFlightBundle[]; rowCount: number }
  | { type: 'error'; id: string; message: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;

function post(message: SahronWorkerOut, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) scope.postMessage(message, transfer);
  else scope.postMessage(message);
}

async function handleProfile(msg: ProfileMsg): Promise<void> {
  const { file, id, encoding, sampleRows } = msg;
  const head = await file.slice(0, Math.min(PROFILE_HEAD_BYTES, file.size)).arrayBuffer();
  const { text } = decodeCsvToString(head, encoding);
  // The last line of a sliced head is almost certainly cut mid-row; dropping it
  // keeps a truncated row out of the profile, where it would skew the inferred
  // type of whichever column it happened to end in.
  const lastBreak = text.lastIndexOf('\n');
  const whole = lastBreak > 0 ? text.slice(0, lastBreak) : text;
  const table = parseDsvToObjects(whole, pickDelimiterFrom(whole));
  const headers = table.columns?.length
    ? table.columns
    : (table[0] ? Object.keys(table[0]) : []);

  if (headers.length === 0) {
    post({ type: 'error', id, message: 'לא נמצאה שורת כותרות — האם זהו קובץ CSV תקין?' });
    return;
  }
  if (table.length === 0) {
    post({ type: 'error', id, message: 'לא נמצאו שורות נתונים בקובץ.' });
    return;
  }
  post({ type: 'profile_done', id, headers, sampleRows: table.slice(0, sampleRows) });
}

/** Same rule the streaming reader uses, applied to the profile head. */
function pickDelimiterFrom(text: string): string {
  const line = text.split(/\r\n|\r|\n/).find((l) => l.trim() !== '') ?? '';
  const comma = (line.match(/,/g) ?? []).length;
  const semi = (line.match(/;/g) ?? []).length;
  const tab = (line.match(/\t/g) ?? []).length;
  if (tab >= comma && tab >= semi && tab > 0) return '\t';
  if (semi > comma) return ';';
  return ',';
}

/**
 * Every distinct ArrayBuffer the built flights reference, so they can be
 * transferred rather than copied.
 *
 * Collected by walking the result instead of by remembering what was
 * allocated, because the same buffer is reached several ways — a sortie's
 * `raw.lat`, the same column in `columnsByName`, and again in
 * `sahron.seriesByRole` are all views on one buffer, while `engineTempC` is
 * freshly allocated and belongs to no parsed column. Walking finds all of them
 * and the Set collapses the duplicates, so each buffer is transferred once.
 */
function collectBuffers(flights: SahronFlightBundle[]): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  const visit = (value: unknown): void => {
    if (value instanceof Float64Array || value instanceof Float32Array
      || value instanceof Uint32Array) {
      buffers.add(value.buffer as ArrayBuffer);
      return;
    }
    if (Array.isArray(value)) {
      // Plain arrays here are strings or [number, number] pairs — nothing with
      // a buffer underneath, and walking 700k of them would cost more than the
      // copy it is trying to avoid.
      return;
    }
    if (value && typeof value === 'object') {
      for (const inner of Object.values(value)) visit(inner);
    }
  };
  for (const flight of flights) {
    visit(flight.raw);
    visit(flight.sahron.seriesByRole);
  }
  return [...buffers];
}

async function handleBuild(msg: BuildMsg): Promise<void> {
  const { file, id, encoding, roleByColumn, textColumns, thresholdsByRole } = msg;
  const textSet = new Set(textColumns);

  const parsed = await streamDsvToColumns(file, {
    encoding,
    plan: (headers) => sahronStoragePlan(headers, roleByColumn, (h) => textSet.has(h)),
    onProgress: ({ rows, bytesRead, totalBytes }) => {
      post({ type: 'progress', id, rows, bytesRead, totalBytes });
    },
  });

  const flights = buildSahronFlights(parsed, {
    fileName: file.name,
    roleByColumn,
    thresholdsByRole,
  });

  post({ type: 'done', id, flights, rowCount: parsed.rowCount }, collectBuffers(flights));
}

scope.onmessage = (event: MessageEvent<InMsg>) => {
  const msg = event.data;
  const run = msg.type === 'profile' ? handleProfile(msg) : handleBuild(msg);
  run.catch((error: unknown) => {
    post({
      type: 'error',
      id: msg.id,
      message: error instanceof Error ? error.message : String(error),
    });
  });
};
