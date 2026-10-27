import type { ModuleId } from '../lib/auth';

/** Calls behind the module lock, the "מנהל" panel and the owner's access
 * dashboard. The server decides everything; these only carry the answers. */

export type EnterResult = { granted: boolean; reason: string | null; platforms: string[] };

async function json<T>(res: Response, fallback: string): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error?.message ?? `${fallback} (${res.status})`);
  }
  return (await res.json()) as T;
}

export async function enterModule(module: ModuleId, platform?: string): Promise<EnterResult> {
  try {
    const res = await fetch('/api/flightdebrief/access/enter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ module, platform }),
    });
    return await json<EnterResult>(res, 'בדיקת ההרשאה נכשלה');
  } catch {
    // Locked by default: an unreachable backend is not a reason to let anyone in.
    return { granted: false, reason: 'unreachable', platforms: [] };
  }
}

export type Attempt = { ts: number; granted: boolean };
export type TriedPerson = {
  identifier: string; name: string | null; lastTs: number;
  attempts: Record<string, Attempt>; holds: string[];
};
export type Grantee = {
  identifier: string; displayName: string | null;
  user: { scope: string; grantedBy: string }[]; admin: string[];
};
export type ManageData = { module: string; scopes: string[]; tried: TriedPerson[]; grantees: Grantee[] };

export async function fetchManage(module: ModuleId): Promise<ManageData> {
  const res = await fetch(`/api/flightdebrief/access/manage?module=${module}`, { credentials: 'same-origin' });
  return json<ManageData>(res, 'טעינת ההרשאות נכשלה');
}

export async function setUserRights(
  identifier: string, add: string[], remove: string[], displayName?: string | null,
): Promise<void> {
  const res = await fetch('/api/flightdebrief/access/user', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ identifier, add, remove, displayName }),
  });
  await json(res, 'שמירת ההרשאה נכשלה');
}

export type LogEntry = {
  ts: number; module: string; platform: string | null; granted: boolean;
  identifier: string | null; name: string | null; reason: string | null;
  claims: Record<string, unknown>;
};

export async function fetchEntryLog(module: string | null, limit = 500, offset = 0) {
  const q = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (module) q.set('module', module);
  const res = await fetch(`/api/flightdebrief/access/log?${q}`, { credentials: 'same-origin' });
  return json<{ total: number; entries: LogEntry[] }>(res, 'טעינת יומן הכניסות נכשלה');
}

export type EntryStats = {
  total: number; granted: number; denied: number; people: number; deniedPeople: number;
  perModule: Record<string, number>; deniedPerModule: Record<string, number>;
  days: number; series: ({ day: string } & Record<string, number | string>)[];
};

export async function fetchEntryStats(days = 30): Promise<EntryStats> {
  const res = await fetch(`/api/flightdebrief/access/stats?days=${days}`, { credentials: 'same-origin' });
  return json<EntryStats>(res, 'טעינת הנתונים נכשלה');
}

export const MODULE_LABELS: Record<string, string> = {
  satcom: 'תקשורת לווין',
  supernova: 'Supernova',
  groundcom: 'תקשורת קרקעית',
  flightdebrief: 'תחקור טיסה',
};

export const FD_PLATFORM_LABELS: Record<string, string> = {
  kokhav: 'כוכב',
  shoval: 'שובל',
  zeek: 'זיק',
  saharon: 'סהרון',
};

export function scopeLabel(scope: string): string {
  const [m, p] = scope.split(':');
  return p ? `${MODULE_LABELS[m] ?? m} · ${FD_PLATFORM_LABELS[p] ?? p}` : (MODULE_LABELS[m] ?? m);
}

export function formatTs(ts: number): string {
  return new Date(ts * 1000).toLocaleString('he-IL');
}
