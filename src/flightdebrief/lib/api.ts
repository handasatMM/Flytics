import type {
  ApiErrorBody, DemoFlightsResponse, FlightDebriefBundle, ImportFlightsResponse,
  ProfileCsvResponse, SavedColumnMapping,
  FlightSearchFilters, FlightSearchResponse, DbConfig, DbTestResult,
} from './apiTypes';
import type { CsvTextEncoding } from '../../lib/csv/encoding';
import type { ReportPayload } from './pdfExport';
import type { PlatformType } from './types';
import { toCsvFile } from './excelToCsv';

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as ApiErrorBody;
    return body?.error?.message ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * Uploads a CSV to the Flight Debrief backend, which parses it, computes every
 * stat, and returns one or more ready-to-render flight bundles (a CSV splits
 * into multiple flights if it has more than one distinct tail number).
 *
 * Calls a relative `/api/...` path, never a hardcoded host — in dev, Vite's
 * proxy forwards it to the backend service; in production, a same-origin
 * path-based route does the same, so this code doesn't need to know or care
 * where the backend actually lives.
 */
export async function importFlightsFromCsv(
  file: File,
  encoding: CsvTextEncoding = 'auto',
  platformType?: PlatformType,
  /** Explicit column wiring for this one import. Omit to use whatever mapping
   * is saved on the server, falling back to auto-matching if there is none. */
  mapping?: Pick<SavedColumnMapping, 'roleByColumn' | 'ignoredColumns'>,
): Promise<ImportFlightsResponse> {
  const formData = new FormData();
  // Excel workbooks are converted to CSV here rather than server-side — see
  // excelToCsv.ts. A non-Excel file passes through untouched.
  formData.append('file', await toCsvFile(file));
  formData.append('encoding', encoding);
  if (platformType) formData.append('platformType', platformType);
  if (mapping) formData.append('mapping', JSON.stringify(mapping));

  const res = await fetch('/api/flightdebrief/import', {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Upload failed (${res.status}).`));
  }

  return res.json() as Promise<ImportFlightsResponse>;
}

/**
 * Inspects a file without importing it: returns its real column names, each
 * one's detected type and sample values, the auto-proposed role for each, and
 * whatever mapping is already saved. This is what fills the mapping screen —
 * it deliberately does NOT parse the whole file, so opening the screen on a
 * large upload is cheap.
 */
export async function profileCsv(
  file: File,
  encoding: CsvTextEncoding = 'auto',
): Promise<ProfileCsvResponse> {
  const formData = new FormData();
  // Same conversion as the import path, so the mapping screen profiles the
  // real columns of a workbook rather than its container bytes.
  formData.append('file', await toCsvFile(file));
  formData.append('encoding', encoding);

  const res = await fetch('/api/flightdebrief/profile', { method: 'POST', body: formData });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to read the file (${res.status}).`));
  }
  return res.json() as Promise<ProfileCsvResponse>;
}

/** The saved column mapping, or null if none has been saved yet. */
export async function fetchColumnMapping(): Promise<SavedColumnMapping | null> {
  const res = await fetch('/api/flightdebrief/column-mapping');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to load the column mapping (${res.status}).`));
  }
  const body = (await res.json()) as { mapping: SavedColumnMapping | null };
  return body.mapping;
}

/**
 * Persists the wiring server-side so it only has to be done once. Rejected
 * (rather than silently repaired) if two columns claim the same role or a role
 * is unknown — see the backend's column_mapping_store.
 */
export async function saveColumnMapping(
  mapping: Pick<SavedColumnMapping, 'roleByColumn' | 'ignoredColumns'>,
): Promise<SavedColumnMapping> {
  const res = await fetch('/api/flightdebrief/column-mapping', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(mapping),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to save the column mapping (${res.status}).`));
  }
  const body = (await res.json()) as { mapping: SavedColumnMapping };
  return body.mapping;
}

/** Forgets the saved wiring, so the next upload asks again. */
export async function clearColumnMapping(): Promise<void> {
  const res = await fetch('/api/flightdebrief/column-mapping', { method: 'DELETE' });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to clear the column mapping (${res.status}).`));
  }
}

/**
 * Fetches the deterministically-seeded demo flights the search screen shows
 * before any CSV has been uploaded. Computed server-side (see the backend's
 * demo_flights.py) so demo and real-upload flights share identical stats math.
 */
export async function fetchDemoFlights(): Promise<DemoFlightsResponse> {
  const res = await fetch('/api/flightdebrief/demo');

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to load demo flights (${res.status}).`));
  }

  return res.json() as Promise<DemoFlightsResponse>;
}

/**
 * Requests the printable PDF report for one flight. The flight's full data is
 * already in the browser (from an import/demo response) and the map/charts
 * are captured client-side (see lib/pdfExport.ts) since the backend has no
 * renderer of its own — this just hands both over and gets the finished PDF back.
 */
export async function downloadFlightReportPdf(flight: FlightDebriefBundle, payload: ReportPayload): Promise<Blob> {
  // Only what the document actually reads. The report needs `meta`, a handful
  // of `stats`, and the first timestamp — every time-series in `raw` is already
  // represented by a rendered image. Posting the whole bundle meant uploading
  // the entire flight back to the server that just sent it: measured at 37.8 MB
  // for a 60k-row flight, against 0.41 MB of actual images. That round trip,
  // not the pictures, was the payload.
  const forReport = {
    id: flight.id,
    label: flight.label,
    meta: flight.meta,
    raw: { timeSec: flight.raw.timeSec.slice(0, 1) },
    stats: {
      overview: flight.stats.overview,
      comms: flight.stats.comms,
      battery: flight.stats.battery,
      components: flight.stats.components,
      fuelEngine: flight.stats.fuelEngine,
      eventLog: flight.stats.eventLog,
    },
  };

  const res = await fetch('/api/flightdebrief/report-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ flight: forReport, images: payload.images, dashboard: payload.dashboard }),
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to generate report (${res.status}).`));
  }

  return res.blob();
}

// --------------------------------------------------------------------------
// Database-backed search and load. The load endpoint returns exactly the same
// bundle shape as a CSV import, so the debrief view can't tell them apart.
// --------------------------------------------------------------------------

/** Query 1: candidate flights matching the filter. */
export async function searchFlights(filters: FlightSearchFilters): Promise<FlightSearchResponse> {
  const res = await fetch('/api/flightdebrief/db/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(filters),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `Search failed (${res.status}).`));
  return res.json() as Promise<FlightSearchResponse>;
}

/** Query 2: one flight's full telemetry, already built into a bundle.
 *
 * `platformType` is the selection from the search filters. It is carried over
 * purely so the debrief header can name the aircraft: a database flight has no
 * platform column, so the header was blank even though the mandatory filter
 * that found the flight already said which platform it was. */
export async function loadFlightFromDb(
  tailNumber: string,
  sessionNumber: string,
  platformType?: PlatformType,
): Promise<FlightDebriefBundle[]> {
  const res = await fetch('/api/flightdebrief/db/load', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tailNumber, sessionNumber, platformType }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `Failed to load the flight (${res.status}).`));
  const body = (await res.json()) as { flights: FlightDebriefBundle[] };
  return body.flights;
}

export async function fetchDbConfig(): Promise<DbConfig> {
  const res = await fetch('/api/flightdebrief/db-config');
  if (!res.ok) throw new Error(await parseErrorMessage(res, `Failed to load DB settings (${res.status}).`));
  return (await res.json()).config as DbConfig;
}

/** Saves connection settings. Password fields left at their masked value are
 * preserved server-side rather than overwritten with the mask. */
export async function saveDbConfig(config: Partial<DbConfig>): Promise<DbConfig> {
  const res = await fetch('/api/flightdebrief/db-config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `Failed to save DB settings (${res.status}).`));
  return (await res.json()).config as DbConfig;
}

/** Runs the search SQL for real and reports what came back — proves the whole
 * chain (driver, credentials, SQL, result column names) from the admin page. */
export async function testDbConnection(
  args: Partial<FlightSearchFilters> & {
    query: 'search' | 'load';
    tailNumber?: string;
    sessionNumber?: string;
  },
): Promise<DbTestResult> {
  const res = await fetch('/api/flightdebrief/db/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `Test failed (${res.status}).`));
  return res.json() as Promise<DbTestResult>;
}

/**
 * Reads a few rows of one real flight from the database and profiles its
 * columns — the database-side equivalent of `profileCsv`, feeding the same
 * mapping screen. This is what makes the one-to-one wiring cover both sources:
 * an uploaded file and a database flight are mapped with the identical saved
 * mapping, so whichever a flight came from, the app reads the same fields.
 */
export async function profileFromDb(
  tailNumber: string,
  sessionNumber: string,
): Promise<ProfileCsvResponse> {
  const res = await fetch('/api/flightdebrief/db/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tailNumber, sessionNumber }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to read columns from the database (${res.status}).`));
  }
  return res.json() as Promise<ProfileCsvResponse>;
}


/** Which build the running backend is. Shown in the admin page so "is that fix
 * deployed?" is answerable at a glance instead of by inspection. */
export async function fetchBuildInfo(): Promise<string> {
  try {
    const res = await fetch('/api/flightdebrief/build');
    if (!res.ok) return 'unknown';
    return ((await res.json()) as { build?: string }).build ?? 'unknown';
  } catch {
    return 'unknown';
  }
}
