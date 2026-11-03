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

/** One visit: everything one person did within an hour of their first entry. */
export type SessionEntry = {
  ts: number; lastTs: number; identifier: string | null; name: string | null;
  modules: string[]; entries: number; granted: number; denied: number;
  reason: string | null; claims: Record<string, unknown>;
};

/** "sessions" groups entries into visits; "all" is every single entry. */
export type LogView = 'sessions' | 'all';

export async function fetchEntryLog(
  view: LogView, module: string | null, limit = 200, offset = 0,
): Promise<{ total: number; entries: (LogEntry | SessionEntry)[] }> {
  const q = new URLSearchParams({ view, limit: String(limit), offset: String(offset) });
  if (module) q.set('module', module);
  const res = await fetch(`/api/flightdebrief/access/log?${q}`, { credentials: 'same-origin' });
  return json(res, 'טעינת יומן הכניסות נכשלה');
}

export type EntryStats = {
  total: number; granted: number; denied: number; people: number; deniedPeople: number;
  perModule: Record<string, number>; deniedPerModule: Record<string, number>;
  days: number; series: ({ day: string } & Record<string, number | string>)[];
};

export async function fetchEntryStats(days: number, view: LogView): Promise<EntryStats> {
  const res = await fetch(`/api/flightdebrief/access/stats?days=${days}&view=${view}`, { credentials: 'same-origin' });
  return json<EntryStats>(res, 'טעינת הנתונים נכשלה');
}

// --- Owner: names and password accounts ---------------------------------------

export async function setPersonName(identifier: string, name: string): Promise<void> {
  const res = await fetch('/api/flightdebrief/auth/names', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ identifier, name }),
  });
  await json(res, 'שמירת השם נכשלה');
}

export type LocalAccount = {
  username: string; identifier: string;
  createdAt: number | null; createdBy: string | null; passwordSetAt: number | null;
};
export type LocalAccounts = { accounts: LocalAccount[]; minPassword: number };

const ACCOUNTS = '/api/flightdebrief/auth/local-accounts';

export async function fetchLocalAccounts(): Promise<LocalAccounts> {
  return json(await fetch(ACCOUNTS, { credentials: 'same-origin' }), 'טעינת החשבונות נכשלה');
}

export async function createLocalAccount(username: string, password: string): Promise<LocalAccounts> {
  const res = await fetch(ACCOUNTS, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ username, password }),
  });
  return json(res, 'יצירת החשבון נכשלה');
}

export async function resetLocalPassword(username: string, password: string): Promise<LocalAccounts> {
  const res = await fetch(`${ACCOUNTS}/${encodeURIComponent(username)}/password`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ password }),
  });
  return json(res, 'איפוס הסיסמה נכשל');
}

export async function deleteLocalAccount(username: string): Promise<LocalAccounts> {
  const res = await fetch(`${ACCOUNTS}/${encodeURIComponent(username)}`, {
    method: 'DELETE', credentials: 'same-origin',
  });
  return json(res, 'מחיקת החשבון נכשלה');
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
