import type {
  ApiErrorBody, DemoFlightsResponse, FlightDebriefBundle, FlightDebriefRole, ImportFlightsResponse,
  ProfileCsvResponse, SavedColumnMapping, SavedColumnDisplayNames, SavedColumnThresholds, RoleBounds,
  SavedColumnCodebook, FlightSearchFilters, FlightSearchResponse, DbConfig,
} from './apiTypes';
import type { CsvTextEncoding } from '../../lib/csv/encoding';
import type { ReportPayload } from './pdfExport';
import type { PlatformType } from './types';
import { DEFAULT_PLATFORM } from './platformIds';
import { toCsvFile } from './excelToCsv';
import { invalidateCodebook } from './columnCodebook';
import { invalidateColumnDisplayNames } from './columnDisplayNames';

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
  /** Lets the loading screen ask the server which stage this import is in. */
  loadId?: string,
): Promise<ImportFlightsResponse> {
  const formData = new FormData();
  // Excel workbooks are converted to CSV here rather than server-side — see
  // excelToCsv.ts. A non-Excel file passes through untouched.
  formData.append('file', await toCsvFile(file));
  formData.append('encoding', encoding);
  if (platformType) formData.append('platformType', platformType);
  if (mapping) formData.append('mapping', JSON.stringify(mapping));
  if (loadId) formData.append('loadId', loadId);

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
  platform: PlatformType = DEFAULT_PLATFORM,
): Promise<ProfileCsvResponse> {
  const formData = new FormData();
  // Same conversion as the import path, so the mapping screen profiles the
  // real columns of a workbook rather than its container bytes.
  formData.append('file', await toCsvFile(file));
  formData.append('encoding', encoding);
  formData.append('platform', platform);

  const res = await fetch('/api/flightdebrief/profile', { method: 'POST', body: formData });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to read the file (${res.status}).`));
  }
  return res.json() as Promise<ProfileCsvResponse>;
}

/** Every role the app can consume, in registry order — one fixed app-wide
 * list, independent of platform (unlike the mapping/names/thresholds/
 * codebook stores, which are all per-platform). Also embedded in a profile
 * response's own `roles` field; this is for screens (the codebook admin tab)
 * that want the role list without first profiling a file. */
export async function fetchRoles(): Promise<FlightDebriefRole[]> {
  const res = await fetch('/api/flightdebrief/roles');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to load the role list (${res.status}).`));
  }
  const body = (await res.json()) as { roles: FlightDebriefRole[] };
  return body.roles;
}

/** The saved column mapping for one platform, or null if none has been saved yet. */
export async function fetchColumnMapping(platform: PlatformType): Promise<SavedColumnMapping | null> {
  const res = await fetch(`/api/flightdebrief/column-mapping?platform=${platform}`);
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
  mapping: Pick<SavedColumnMapping, 'roleByColumn' | 'ignoredColumns' | 'altitudeUnitByRole'>,
  platform: PlatformType,
): Promise<SavedColumnMapping> {
  const res = await fetch('/api/flightdebrief/column-mapping', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...mapping, platform }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to save the column mapping (${res.status}).`));
  }
  const body = (await res.json()) as { mapping: SavedColumnMapping };
  return body.mapping;
}

/** Forgets the saved wiring for one platform, so the next upload asks again. */
export async function clearColumnMapping(platform: PlatformType): Promise<void> {
  const res = await fetch(`/api/flightdebrief/column-mapping?platform=${platform}`, { method: 'DELETE' });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to clear the column mapping (${res.status}).`));
  }
}

/** Admin-side fetch (full shape, for the "שמות בעברית" editor) — see
 * columnDisplayNames.ts for the lighter cached fetch every display surface
 * actually reads from. */
export async function fetchColumnDisplayNamesAdmin(platform: PlatformType): Promise<SavedColumnDisplayNames> {
  const res = await fetch(`/api/flightdebrief/column-display-names?platform=${platform}`);
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to load the column display names (${res.status}).`));
  }
  const body = (await res.json()) as { names: SavedColumnDisplayNames };
  // Same reasoning as saveColumnCodebook below: the cached copy the display
  // layer holds has to be dropped, or the rename never reaches the app.
  invalidateColumnDisplayNames(platform);
  return body.names;
}

export async function saveColumnDisplayNames(
  labelByColumn: Record<string, string>,
  platform: PlatformType,
): Promise<SavedColumnDisplayNames> {
  const res = await fetch('/api/flightdebrief/column-display-names', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ labelByColumn, platform }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to save the column display names (${res.status}).`));
  }
  const body = (await res.json()) as { names: SavedColumnDisplayNames };
  return body.names;
}

/** Admin-configured min/max limits per role — see column_thresholds_store.py
 * and the "מיפוי עמודות" tab's min/max fields. */
export async function fetchColumnThresholds(platform: PlatformType): Promise<SavedColumnThresholds> {
  const res = await fetch(`/api/flightdebrief/column-thresholds?platform=${platform}`);
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to load the column thresholds (${res.status}).`));
  }
  const body = (await res.json()) as { thresholds: SavedColumnThresholds };
  return body.thresholds;
}

export async function saveColumnThresholds(
  thresholdsByRole: Record<string, RoleBounds>,
  platform: PlatformType,
): Promise<SavedColumnThresholds> {
  const res = await fetch('/api/flightdebrief/column-thresholds', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ thresholdsByRole, platform }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to save the column thresholds (${res.status}).`));
  }
  const body = (await res.json()) as { thresholds: SavedColumnThresholds };
  return body.thresholds;
}

/** Admin read of the codebook (see lib/columnCodebook.ts for the cached
 * runtime read every non-admin screen uses instead). */
export async function fetchColumnCodebookAdmin(platform: PlatformType): Promise<SavedColumnCodebook> {
  const res = await fetch(`/api/flightdebrief/column-codebook?platform=${platform}`);
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to load the codebook (${res.status}).`));
  }
  const body = (await res.json()) as { codebook: SavedColumnCodebook };
  return body.codebook;
}

export async function saveColumnCodebook(
  labelsByColumn: Record<string, Record<string, string>>,
  platform: PlatformType,
): Promise<SavedColumnCodebook> {
  const res = await fetch('/api/flightdebrief/column-codebook', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ labelsByColumn, platform }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to save the codebook (${res.status}).`));
  }
  const body = (await res.json()) as { codebook: SavedColumnCodebook };
  // The display layer memoises this per platform for the life of the page, and
  // the admin screen is a client-side route — so without dropping it here the
  // app would go on showing the labels it read before the edit.
  invalidateCodebook(platform);
  return body.codebook;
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
    // Array.from, because this is the one field in the payload that can be a
    // TYPED array. JSON.stringify serialises a Float64Array as an object —
    // {"0": 1234.5} — not as [1234.5], and the report reads it positionally
    // (pdf_report.py's `.get("timeSec", [None])[0]`), where a dict keyed by
    // the string "0" raises KeyError and the whole request 500s. שובל never
    // hit it because its series arrive from JSON as plain arrays; סהרון's are
    // typed arrays straight from the reader, so for סהרון the PDF button
    // simply failed.
    raw: { timeSec: Array.from(flight.raw.timeSec.slice(0, 1)) },
    stats: {
      overview: flight.stats.overview,
      comms: flight.stats.comms,
      battery: flight.stats.battery,
      fuelEngine: flight.stats.fuelEngine,
      eventLog: flight.stats.eventLog,
      exceedances: flight.stats.exceedances,
    },
  };

  const res = await fetch('/api/flightdebrief/report-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      flight: forReport, images: payload.images, dashboard: payload.dashboard, chapters: payload.chapters,
      chartTitles: payload.chartTitles,
      sections: payload.sections,
    }),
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
  /** Lets the loading screen ask the server which stage this load is in. */
  loadId?: string,
): Promise<FlightDebriefBundle[]> {
  const res = await fetch('/api/flightdebrief/db/load', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tailNumber, sessionNumber, platformType, loadId }),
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

/** Which basemap the PDF report should use: "offline", or a configured WMS
 * base layer's name — independent of whatever's toggled on screen. */
export async function fetchReportMapSource(): Promise<string> {
  const res = await fetch('/api/flightdebrief/report-map-source');
  if (!res.ok) throw new Error(await parseErrorMessage(res, `Failed to load the report map setting (${res.status}).`));
  return (await res.json()).source as string;
}

export async function saveReportMapSource(source: string): Promise<string> {
  const res = await fetch('/api/flightdebrief/report-map-source', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `Failed to save the report map setting (${res.status}).`));
  return (await res.json()).source as string;
}

/**
 * Whether the startup splash animation should play. Read once by the app shell
 * on boot; an operator toggles it from the admin page.
 *
 * Deliberately never throws: the splash is decoration, so a backend that is
 * slow, down, or serving an older build without this route must not be able to
 * stop the app from starting. A failed read falls back to "off" — a missing
 * animation is a far smaller surprise than a boot that hangs on it.
 */
export async function fetchSplashEnabled(): Promise<boolean> {
  try {
    // The app shell holds an opaque cover until this resolves, so an
    // unreachable backend would otherwise stall the boot behind fetch's own
    // (very long) default timeout. Capping it here keeps that guarantee with
    // the function that makes it rather than leaving it to every caller.
    const res = await fetch('/api/flightdebrief/splash', { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return false;
    return ((await res.json()) as { enabled: boolean }).enabled === true;
  } catch {
    return false;
  }
}

/**
 * Where the landing page's support link points, or "" when an operator has not
 * set one (in which case the footer shows no link at all rather than a dead
 * one). Never throws, for the same reason fetchSplashEnabled does not: the
 * landing page must render whatever the backend is doing.
 */
export async function fetchSupportLink(): Promise<string> {
  try {
    const res = await fetch('/api/flightdebrief/support-link', { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return '';
    const body = (await res.json()) as { url?: string };
    return typeof body.url === 'string' ? body.url : '';
  } catch {
    return '';
  }
}

export async function saveSupportLink(url: string): Promise<string> {
  const res = await fetch('/api/flightdebrief/support-link', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `Failed to save the support link (${res.status}).`));
  return ((await res.json()) as { url: string }).url;
}

export async function saveSplashEnabled(enabled: boolean): Promise<boolean> {
  const res = await fetch('/api/flightdebrief/splash', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, `Failed to save the splash setting (${res.status}).`));
  return ((await res.json()) as { enabled: boolean }).enabled;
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
  platform: PlatformType = DEFAULT_PLATFORM,
): Promise<ProfileCsvResponse> {
  const res = await fetch('/api/flightdebrief/db/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // `platformType`, not `platform` — matches db_route.py's own existing
    // field name for this concept on /db/search and /db/load.
    body: JSON.stringify({ tailNumber, sessionNumber, platformType: platform }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to read columns from the database (${res.status}).`));
  }
  return res.json() as Promise<ProfileCsvResponse>;
}

/**
 * The column sample saved by the last profileFromDb call for one platform, or
 * null if columns have never been read yet. Reading columns is meant to be a
 * one-time action — both the "שמות בעברית" and "מיפוי עמודות" admin tabs
 * start from this on mount instead of each requiring their own fresh
 * database read.
 */
export async function fetchSavedProfileSample(platform: PlatformType): Promise<ProfileCsvResponse | null> {
  const res = await fetch(`/api/flightdebrief/db/profile-sample?platform=${platform}`);
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to load the saved column sample (${res.status}).`));
  }
  const body = (await res.json()) as { profile: ProfileCsvResponse | null };
  return body.profile;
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

/** What the server says it is doing right now, or null when it has nothing to
 * say — the poll arrived before the first stage was recorded, the load is
 * finished, or it landed on a different replica. Null is a normal answer and
 * the caller must render it as "no stage known", never as a guess. */
export type LoadProgress = {
  stage: 'query' | 'parse' | 'stats' | 'sending' | null;
  rowsFetched: number | null;
  elapsedSec: number;
};

export async function fetchLoadProgress(loadId: string): Promise<LoadProgress | null> {
  try {
    const res = await fetch(`/api/flightdebrief/db/load-progress?id=${encodeURIComponent(loadId)}`);
    if (!res.ok) return null;
    const body = (await res.json()) as { progress: LoadProgress | null };
    return body.progress;
  } catch {
    // A failed poll is not a failed load. Report nothing and let the next one
    // try again.
    return null;
  }
}
