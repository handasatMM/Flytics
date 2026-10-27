/**
 * The satcom module's platforms — fixed ids, owner-editable display names, and
 * the data format that decides how a platform's files are read. Saved
 * server-side (app/lib/satcom_platforms_store.py) so a rename holds for everyone.
 */

export type SatcomPlatformFormat = 'single' | 'multiTail';

export type SatcomPlatform = {
  id: string;
  name: string;
  format: SatcomPlatformFormat;
};

export const SATCOM_FORMAT_LABELS: Record<SatcomPlatformFormat, string> = {
  single: 'מטוס אחד לקובץ (כמו platform1)',
  multiTail: 'כמה מטוסים בקובץ לפי Terminal_Long_ID (כמו platform2)',
};

// Used only when the backend cannot be reached, so the module still opens.
const FALLBACK: SatcomPlatform[] = [
  { id: 'platform1', name: 'platform1', format: 'single' },
  { id: 'platform2', name: 'platform2', format: 'multiTail' },
];

const URL = '/api/flightdebrief/satcom/platforms';

export async function fetchSatcomPlatforms(): Promise<SatcomPlatform[]> {
  try {
    const res = await fetch(URL, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return FALLBACK;
    const body = (await res.json()) as { platforms?: SatcomPlatform[] };
    return Array.isArray(body.platforms) && body.platforms.length ? body.platforms : FALLBACK;
  } catch {
    return FALLBACK;
  }
}

export async function saveSatcomPlatforms(platforms: SatcomPlatform[]): Promise<SatcomPlatform[]> {
  const res = await fetch(URL, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ platforms }),
  });
  if (!res.ok) {
    let message = `שמירת הפלטפורמות נכשלה (${res.status}).`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) message = body.error.message;
    } catch { /* keep the generic message */ }
    throw new Error(message);
  }
  return ((await res.json()) as { platforms: SatcomPlatform[] }).platforms;
}
