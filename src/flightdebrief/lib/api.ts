import type { ApiErrorBody, DemoFlightsResponse, FlightDebriefBundle, ImportFlightsResponse } from './apiTypes';
import type { CsvTextEncoding } from '../../lib/csv/encoding';
import type { ReportImages } from './pdfExport';
import type { PlatformType } from './types';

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
): Promise<ImportFlightsResponse> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('encoding', encoding);
  if (platformType) formData.append('platformType', platformType);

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
export async function downloadFlightReportPdf(flight: FlightDebriefBundle, images: ReportImages): Promise<Blob> {
  const res = await fetch('/api/flightdebrief/report-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ flight, images }),
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to generate report (${res.status}).`));
  }

  return res.blob();
}
