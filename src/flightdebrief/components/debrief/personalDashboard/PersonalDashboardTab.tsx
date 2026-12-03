import { useEffect, useState } from 'react';
import type { FlightDebriefBundle } from '../../../lib/apiTypes';
import type { DashboardCard, DashboardCardType, DashboardLayoutItem, DashboardPreset } from './dashboardTypes';
import { createDefaultCard, nextLayoutItem } from './dashboardTypes';
import { loadStorage, saveStorage } from './dashboardPresetsStorage';
import { DashboardToolbar } from './DashboardToolbar';
import { DashboardGrid } from './DashboardGrid';
import { fetchColumnDisplayNames, type ColumnDisplayNames } from '../../../lib/columnDisplayNames';
import { fetchCodebook, type Codebook } from '../../../lib/columnCodebook';
import { xAxisModeFor } from '../../../lib/xAxisMode';
import { DEFAULT_PLATFORM, normalizePlatformId } from '../../../lib/platformIds';

type Props = {
  flight: FlightDebriefBundle;
  /** The dashboard-wide selected instant — owned by FlightDebriefView since
   * both this tab's own graphs AND the always-visible map can set it. */
  selectedTimeSec: number | null;
  onSelectTime: (t: number) => void;
  onClearSelectedTime: () => void;
  /** The dashboard's one time window (toolbar slider, every graph's x axis,
   * and the map, which greys the route outside it) — owned by
   * FlightDebriefView because the map uses it too. null = whole flight. */
  rangeSec: readonly [number, number] | null;
  onRangeChange: (range: readonly [number, number] | null) => void;
};

function isDirty(preset: DashboardPreset | null, cards: DashboardCard[], layout: DashboardLayoutItem[]): boolean {
  if (!preset) return cards.length > 0;
  return JSON.stringify(preset.cards) !== JSON.stringify(cards) || JSON.stringify(preset.layout) !== JSON.stringify(layout);
}

// Computed once, synchronously, as the initial state below - not in a
// useEffect - so the very first render already has the restored canvas.
// Restoring via an effect would mean an initial empty render followed by a
// state update, and critically would race the auto-save effect (which runs
// on every `cards`/`layout` change): that effect could fire first with the
// still-empty initial state and overwrite the saved draft with nothing.
function loadInitialState() {
  const storage = loadStorage();
  const active = storage.presets.find((p) => p.id === storage.lastActivePresetId) ?? null;
  return {
    presets: storage.presets,
    activePresetId: active?.id ?? null,
    // The draft (whatever was on screen last, saved or not) always wins over
    // the preset's own last-saved cards/layout - it's a superset that also
    // covers "had a preset open with unsaved edits, switched tabs".
    cards: storage.draft?.cards ?? active?.cards ?? [],
    layout: storage.draft?.layout ?? active?.layout ?? [],
  };
}

export function PersonalDashboardTab({
  flight, selectedTimeSec, onSelectTime, onClearSelectedTime, rangeSec, onRangeChange: setRangeSec,
}: Props) {
  const [initial] = useState(loadInitialState);
  const [presets, setPresets] = useState<DashboardPreset[]>(initial.presets);
  const [activePresetId, setActivePresetId] = useState<string | null>(initial.activePresetId);
  const [cards, setCards] = useState<DashboardCard[]>(initial.cards);
  const [layout, setLayout] = useState<DashboardLayoutItem[]>(initial.layout);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [displayNames, setDisplayNames] = useState<ColumnDisplayNames>({});
  const [codebook, setCodebook] = useState<Codebook>({});
  useEffect(() => {
    const platform = normalizePlatformId(flight.meta.platformType) ?? DEFAULT_PLATFORM;
    fetchColumnDisplayNames(platform).then(setDisplayNames);
    fetchCodebook(platform).then(setCodebook);
  }, [flight.meta.platformType]);

  // Auto-save the live canvas on every change, independent of the named
  // preset flow below - this is what makes switching tabs (which unmounts
  // this whole component) and coming back restore exactly what was there.
  useEffect(() => {
    const storage = loadStorage();
    saveStorage({ ...storage, draft: { cards, layout } });
  }, [cards, layout]);

  const activePreset = presets.find((p) => p.id === activePresetId) ?? null;
  const dirty = isDirty(activePreset, cards, layout);

  const persist = (nextPresets: DashboardPreset[], nextActiveId: string | null) => {
    setPresets(nextPresets);
    saveStorage({ version: 2, presets: nextPresets, lastActivePresetId: nextActiveId, draft: { cards, layout } });
  };

  const handleAddCard = (type: DashboardCardType) => {
    const card = createDefaultCard(type);
    setCards((prev) => [...prev, card]);
    setLayout((prev) => [...prev, nextLayoutItem(card.id, type, prev)]);
    setEditingId(card.id);
  };

  const handleRemoveCard = (id: string) => {
    setCards((prev) => prev.filter((c) => c.id !== id));
    setLayout((prev) => prev.filter((l) => l.i !== id));
    if (editingId === id) setEditingId(null);
  };

  const handleCardChange = (card: DashboardCard) => {
    setCards((prev) => prev.map((c) => (c.id === card.id ? card : c)));
  };

  const confirmDiscardIfDirty = () => {
    if (!dirty) return true;
    return window.confirm('יש שינויים שלא נשמרו — לעבור בכל זאת?');
  };

  const handleSelectPreset = (id: string | null) => {
    if (!confirmDiscardIfDirty()) return;
    if (id === null) {
      setActivePresetId(null);
      setCards([]);
      setLayout([]);
      saveStorage({ version: 2, presets, lastActivePresetId: null, draft: { cards: [], layout: [] } });
      return;
    }
    const preset = presets.find((p) => p.id === id);
    if (!preset) return;
    setActivePresetId(preset.id);
    setCards(preset.cards);
    setLayout(preset.layout);
    saveStorage({ version: 2, presets, lastActivePresetId: preset.id, draft: { cards: preset.cards, layout: preset.layout } });
  };

  const handleSave = () => {
    if (!activePreset) return;
    const updated: DashboardPreset = { ...activePreset, cards, layout, updatedAt: Date.now() };
    persist(presets.map((p) => (p.id === updated.id ? updated : p)), updated.id);
  };

  const handleSaveAs = (name: string) => {
    const now = Date.now();
    const preset: DashboardPreset = { id: crypto.randomUUID(), name, cards, layout, createdAt: now, updatedAt: now };
    persist([...presets, preset], preset.id);
    setActivePresetId(preset.id);
  };

  const handleRename = (name: string) => {
    if (!activePreset) return;
    const updated: DashboardPreset = { ...activePreset, name, updatedAt: Date.now() };
    persist(presets.map((p) => (p.id === updated.id ? updated : p)), updated.id);
  };

  const handleDelete = () => {
    if (!activePreset) return;
    if (!window.confirm(`למחוק את הפריסט "${activePreset.name}"?`)) return;
    persist(presets.filter((p) => p.id !== activePreset.id), null);
    setActivePresetId(null);
    setCards([]);
    setLayout([]);
  };

  return (
    <div className="dashboard-tab-root">
      <DashboardToolbar
        onAddCard={handleAddCard}
        presets={presets}
        activePresetId={activePresetId}
        dirty={dirty}
        onSelectPreset={handleSelectPreset}
        onSave={handleSave}
        onSaveAs={handleSaveAs}
        onRename={handleRename}
        onDelete={handleDelete}
        selectedTimeSec={selectedTimeSec}
        onClearSelectedTime={onClearSelectedTime}
        flightMinSec={flight.raw.timeSec[0] ?? 0}
        flightMaxSec={flight.raw.timeSec[flight.raw.timeSec.length - 1] ?? 0}
        xMode={xAxisModeFor(flight)}
        rangeSec={rangeSec}
        onRangeChange={setRangeSec}
      />
      <DashboardGrid
        cards={cards}
        xMode={xAxisModeFor(flight)}
        layout={layout}
        timeSec={flight.raw.timeSec}
        columnsByName={flight.raw.columnsByName}
        displayNames={displayNames}
        codebook={codebook}
        editingId={editingId}
        onToggleEdit={(id) => setEditingId((cur) => (cur === id ? null : id))}
        onCardChange={handleCardChange}
        onRemoveCard={handleRemoveCard}
        onLayoutChange={setLayout}
        selectedTimeSec={selectedTimeSec}
        rangeSec={rangeSec}
        onSelectTime={onSelectTime}
        onRangeChange={setRangeSec}
      />
    </div>
  );
}
