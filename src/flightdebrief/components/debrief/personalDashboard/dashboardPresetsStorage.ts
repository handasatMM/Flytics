import type { DashboardCard, DashboardLayoutItem, DashboardPreset } from './dashboardTypes';

// v2: Sum/Count card types were folded into KPI's aggregation options -
// bumped so any v1 presets with a now-nonexistent 'sum'/'count' card type
// are cleanly discarded rather than rendering broken cards.
const STORAGE_KEY = 'flytics.flightdebrief.personalDashboard.v2';

export type DashboardDraft = { cards: DashboardCard[]; layout: DashboardLayoutItem[] };

type DashboardStorageV2 = {
  version: 2;
  presets: DashboardPreset[];
  lastActivePresetId: string | null;
  // The live working canvas, auto-saved on every change - independent of
  // named presets, so switching tabs (which unmounts this component) or
  // reloading never loses in-progress work that was never explicitly saved.
  draft?: DashboardDraft | null;
};

function emptyStorage(): DashboardStorageV2 {
  return { version: 2, presets: [], lastActivePresetId: null, draft: null };
}

export function loadStorage(): DashboardStorageV2 {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyStorage();
    const parsed = JSON.parse(raw);
    if (parsed && parsed.version === 2 && Array.isArray(parsed.presets)) {
      return parsed as DashboardStorageV2;
    }
    return emptyStorage();
  } catch {
    return emptyStorage();
  }
}

export function saveStorage(storage: DashboardStorageV2): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(storage));
}

export function listPresetNames(storage: DashboardStorageV2): string[] {
  return storage.presets.map((p) => p.name);
}
