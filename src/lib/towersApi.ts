/**
 * Ground-tower list — admin-configured once, reused by the groundcom module's
 * map and 3D view every session. Lives here (not under src/flightdebrief/)
 * because towers aren't a flightdebrief concept, even though the route
 * happens to be served by that backend process (see towers_route.py) — every
 * route this backend has ever served follows the /api/flightdebrief/* naming
 * convention, and it's the same process/PVC either way.
 *
 * Calls a relative `/api/...` path, never a hardcoded host — reachable from
 * any page in the SPA (one flat, unscoped `/api/` proxy in both dev and
 * production), same reasoning as src/flightdebrief/lib/api.ts.
 */

export type Tower = {
  /** Matched against a flight's GndStationCmd value (e.g. "Gnd2" -> 2). */
  number: number;
  name: string;
  lat: number;
  lon: number;
};

export type SavedTowers = {
  version: number;
  updatedAt: number | null;
  towers: Tower[];
};

type ApiErrorBody = { error?: { message?: string } };

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as ApiErrorBody;
    return body?.error?.message ?? fallback;
  } catch {
    return fallback;
  }
}

export async function fetchTowers(): Promise<SavedTowers> {
  const res = await fetch('/api/flightdebrief/towers');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to load the tower list (${res.status}).`));
  }
  const body = (await res.json()) as { towers: SavedTowers };
  return body.towers;
}

export async function saveTowers(towers: Tower[]): Promise<SavedTowers> {
  const res = await fetch('/api/flightdebrief/towers', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ towers }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, `Failed to save the tower list (${res.status}).`));
  }
  const body = (await res.json()) as { towers: SavedTowers };
  return body.towers;
}
