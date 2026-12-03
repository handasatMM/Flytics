import { create } from 'zustand';
import type { AircraftDataset, SatelliteConfig, AltitudeSource } from '../../lib/types';
import type { DisconnectComparison } from '../../lib/analysis/disconnections';
import { roleColumnNamesOf, setRoleColumnNames } from '../../lib/analysis/fields';

// Distinct, map-readable palette (PRD §5.4 — each aircraft gets a distinct color).
const PALETTE = [
  '#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6',
  '#1abc9c', '#e67e22', '#34495e', '#d35400', '#16a085',
];

type State = {
  aircraft: Record<string, AircraftDataset>;
  order: string[];                    // insertion order → stable rendering
  visible: Record<string, boolean>;
  selectedId: string | null;
  hoveredId: string | null;
  dialogPinned: boolean;
  /** When pinned: tabs/body hidden until expanded again (toggle via aircraft marker click). */
  dialogCollapsed: boolean;
  satellite: SatelliteConfig;
  altitudeSource: AltitudeSource;
  /**
   * ONE timeline for every loaded flight: a single clock in absolute time
   * (`clockSec`, the same seconds as `raw.timeSec`), one play state, one
   * speed and one time filter [`filterStartSec`, `filterEndSec`]. Moving it
   * moves every plane to the same timestamp; a plane with no data at that
   * moment (before its first row, after its last, or outside the filter) is
   * hidden. `rangeStartSec`/`rangeEndSec` span all loaded flights.
   */
  clockSec: number;
  playing: boolean;
  speed: number;
  rangeStartSec: number;
  rangeEndSec: number;
  filterStartSec: number;
  filterEndSec: number;
  /** The filter is the whole range (and grows when another file is added). */
  filterIsFull: boolean;
  /**
   * The shared timeline seen from each flight — elapsed seconds since THAT
   * flight's own first row — which is what the map, 3D view, charts and
   * telemetry read. Derived from the fields above on every change; never set
   * on their own. A flight's window is the filter clipped to its own data, so
   * outside it (or before/after its data) the flight is hidden.
   */
  windowStartSec: Record<string, number>;
  windowEndSec: Record<string, number>;
  playbackSec: Record<string, number>;
  playingMap: Record<string, boolean>;
  speedMap: Record<string, number>;
  /**
   * Sat-com disconnection rule — shared across every loaded flight (PRD ask: "the same
   * for all flights at the same time"). A flight is "disconnected" wherever its own
   * `disconnectFieldKey` value goes below/above `disconnectThreshold` (per
   * `disconnectComparison`). `showDisconnections` toggles the red map markers on/off.
   */
  disconnectFieldKey: string;
  disconnectComparison: DisconnectComparison;
  disconnectThreshold: number;
  showDisconnections: boolean;
  /** Amber map markers for the model's unexplained drops (src/lib/ml/store.ts). */
  showUnexplainedDrops: boolean;
};

type Actions = {
  addAircraft: (d: AircraftDataset) => void;
  removeAircraft: (id: string) => void;
  clearAll: () => void;
  setVisible: (id: string, v: boolean) => void;
  select: (id: string | null) => void;
  hover: (id: string | null) => void;
  setDialogPinned: (p: boolean) => void;
  setDialogCollapsed: (c: boolean) => void;
  setSatellite: (s: Partial<SatelliteConfig>) => void;
  setAltitudeSource: (a: AltitudeSource) => void;
  nextColor: () => string;
  setAircraftWindow: (id: string, startSec: number, endSec: number) => void;
  resetAircraftWindow: (id: string) => void;
  setAircraftPlayback: (id: string, elapsedSec: number) => void;
  playAircraft: (id: string) => void;
  pauseAircraft: (id: string) => void;
  toggleAircraftPlaying: (id: string) => void;
  setAircraftSpeed: (id: string, speed: number) => void;
  stepAircraft: (id: string, deltaSec: number) => void;
  playAll: () => void;
  pauseAll: () => void;
  setAllSpeed: (speed: number) => void;
  stepAll: (deltaSec: number) => void;
  /** The shared clock, in absolute seconds; kept inside the time filter. */
  setClock: (absSec: number) => void;
  /** The shared time filter, in absolute seconds. */
  setFilter: (startAbsSec: number, endAbsSec: number) => void;
  resetFilter: () => void;
  setDisconnectFieldKey: (key: string) => void;
  setDisconnectComparison: (c: DisconnectComparison) => void;
  setDisconnectThreshold: (v: number) => void;
  setShowDisconnections: (v: boolean) => void;
  setShowUnexplainedDrops: (v: boolean) => void;
};

export const useAircraftStore = create<State & Actions>((set, get) => ({
  aircraft: {},
  order: [],
  visible: {},
  selectedId: null,
  hoveredId: null,
  dialogPinned: false,
  dialogCollapsed: false,
  satellite: {
    linkTarget: 'orbit',
    longitudeDeg: 0,
    latitudeDeg: 0,
    altitudeKm: 35786,
    antennaBody: [0, 0, 1], // +Z (through aircraft top)
  },
  altitudeSource: 'auto',
  clockSec: 0,
  playing: false,
  speed: 1,
  rangeStartSec: 0,
  rangeEndSec: 0,
  filterStartSec: 0,
  filterEndSec: 0,
  filterIsFull: true,
  windowStartSec: {},
  windowEndSec: {},
  playbackSec: {},
  playingMap: {},
  speedMap: {},
  disconnectFieldKey: 'uavEsNo',
  disconnectComparison: 'below',
  disconnectThreshold: 5,
  showDisconnections: true,
  showUnexplainedDrops: true,

  addAircraft: (d) => set((s) => {
    const aircraft = { ...s.aircraft, [d.id]: d };
    const order = s.order.includes(d.id) ? s.order : [...s.order, d.id];
    const first = s.order.length === 0;
    const [rangeStartSec, rangeEndSec] = dataRange(aircraft, order);
    const keepFull = first || s.filterIsFull;
    const filterStartSec = keepFull ? rangeStartSec : s.filterStartSec;
    const filterEndSec = keepFull ? rangeEndSec : s.filterEndSec;
    // The first flight starts the clock at its first row; later ones join the
    // clock where it already is.
    const clockSec = first ? rangeStartSec : s.clockSec;
    return {
      aircraft,
      order,
      visible: { ...s.visible, [d.id]: true },
      selectedId: s.selectedId ?? d.id,
      rangeStartSec, rangeEndSec, filterStartSec, filterEndSec,
      filterIsFull: keepFull,
      ...shared(aircraft, order, clockSec, filterStartSec, filterEndSec, s.playing, s.speed),
    };
  }),

  removeAircraft: (id) => {
    set((s) => {
      const { [id]: _, ...rest } = s.aircraft;
      const { [id]: __, ...restVis } = s.visible;
      const order = s.order.filter(x => x !== id);
      const [rangeStartSec, rangeEndSec] = dataRange(rest, order);
      const filterStartSec = s.filterIsFull ? rangeStartSec : Math.max(s.filterStartSec, rangeStartSec);
      const filterEndSec = s.filterIsFull ? rangeEndSec : Math.min(s.filterEndSec, rangeEndSec);
      return {
        aircraft: rest,
        order,
        visible: restVis,
        selectedId: s.selectedId === id ? (order[0] ?? null) : s.selectedId,
        hoveredId: s.hoveredId === id ? null : s.hoveredId,
        rangeStartSec, rangeEndSec, filterStartSec, filterEndSec,
        ...shared(rest, order, s.clockSec, filterStartSec, filterEndSec, s.playing && order.length > 0, s.speed),
      };
    });
  },

  clearAll: () => {
    set({
      aircraft: {}, order: [], visible: {}, selectedId: null, hoveredId: null,
      dialogPinned: false, dialogCollapsed: false,
      clockSec: 0, playing: false, rangeStartSec: 0, rangeEndSec: 0,
      filterStartSec: 0, filterEndSec: 0, filterIsFull: true,
      windowStartSec: {}, windowEndSec: {},
      playbackSec: {}, playingMap: {}, speedMap: {},
    });
  },

  setVisible: (id, v) => set((s) => ({ visible: { ...s.visible, [id]: v } })),
  select: (id) => set({ selectedId: id }),
  hover: (id) => set({ hoveredId: id }),
  setDialogPinned: (p) => set((s) => ({
    dialogPinned: p,
    ...(p ? {} : { dialogCollapsed: false }),
  })),
  setDialogCollapsed: (c) => set({ dialogCollapsed: c }),
  setSatellite: (s) => set((st) => ({ satellite: { ...st.satellite, ...s } })),
  setAltitudeSource: (a) => set({ altitudeSource: a }),
  // Past the hand-picked palette (a multi-tail file can hold any number of
  // aircraft), hues are spread by the golden angle so neighbours stay distinct.
  nextColor: () => {
    const n = get().order.length;
    if (n < PALETTE.length) return PALETTE[n];
    return `hsl(${Math.round((n * 137.508) % 360)}, 70%, 55%)`;
  },

  setDisconnectFieldKey: (key) => set({ disconnectFieldKey: key }),
  setDisconnectComparison: (c) => set({ disconnectComparison: c }),
  setDisconnectThreshold: (v) => set({ disconnectThreshold: v }),
  setShowDisconnections: (v) => set({ showDisconnections: v }),
  setShowUnexplainedDrops: (v) => set({ showUnexplainedDrops: v }),

  // The per-flight actions take a flight's own elapsed seconds (what its
  // charts work in) and move the ONE shared timeline.
  setAircraftWindow: (id, startSec, endSec) => {
    const a = get().aircraft[id];
    if (a) get().setFilter(a.raw.timeSec[0] + startSec, a.raw.timeSec[0] + endSec);
  },
  resetAircraftWindow: () => get().resetFilter(),
  setAircraftPlayback: (id, elapsedSec) => {
    const a = get().aircraft[id];
    if (a) get().setClock(a.raw.timeSec[0] + elapsedSec);
  },
  playAircraft: () => get().playAll(),
  pauseAircraft: () => get().pauseAll(),
  toggleAircraftPlaying: () => (get().playing ? get().pauseAll() : get().playAll()),
  setAircraftSpeed: (_id, speed) => get().setAllSpeed(speed),
  stepAircraft: (_id, deltaSec) => get().stepAll(deltaSec),

  playAll: () => set((s) => {
    if (s.order.length === 0) return {};
    // Playing from the end starts again from the beginning of the filter.
    const clockSec = s.clockSec >= s.filterEndSec ? s.filterStartSec : s.clockSec;
    return shared(s.aircraft, s.order, clockSec, s.filterStartSec, s.filterEndSec, true, s.speed);
  }),
  pauseAll: () => set((s) => shared(s.aircraft, s.order, s.clockSec, s.filterStartSec, s.filterEndSec, false, s.speed)),
  setAllSpeed: (speed) => set((s) => shared(s.aircraft, s.order, s.clockSec, s.filterStartSec, s.filterEndSec, s.playing, speed)),
  stepAll: (deltaSec) => get().setClock(get().clockSec + deltaSec),

  setClock: (absSec) => set((s) => {
    if (!Number.isFinite(absSec)) return {};
    const clockSec = Math.min(Math.max(absSec, s.filterStartSec), s.filterEndSec);
    return { clockSec, playbackSec: playbackFor(s.aircraft, s.order, clockSec) };
  }),

  setFilter: (startAbsSec, endAbsSec) => set((s) => {
    if (!Number.isFinite(startAbsSec) || !Number.isFinite(endAbsSec)) return {};
    let start = Math.min(Math.max(startAbsSec, s.rangeStartSec), s.rangeEndSec);
    let end = Math.min(Math.max(endAbsSec, s.rangeStartSec), s.rangeEndSec);
    if (start > end) [start, end] = [end, start];
    if (end - start < 1e-3) end = Math.min(s.rangeEndSec, start + 1e-3);
    const filterIsFull = start <= s.rangeStartSec && end >= s.rangeEndSec;
    return {
      filterStartSec: start, filterEndSec: end, filterIsFull,
      ...shared(s.aircraft, s.order, s.clockSec, start, end, s.playing, s.speed),
    };
  }),

  resetFilter: () => set((s) => ({
    filterStartSec: s.rangeStartSec, filterEndSec: s.rangeEndSec, filterIsFull: true,
    ...shared(s.aircraft, s.order, s.clockSec, s.rangeStartSec, s.rangeEndSec, s.playing, s.speed),
  })),
}));

/** First and last timestamp over every loaded flight. */
function dataRange(aircraft: Record<string, AircraftDataset>, order: string[]): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const id of order) {
    const t = aircraft[id]?.raw.timeSec;
    if (!t || t.length === 0) continue;
    lo = Math.min(lo, t[0]);
    hi = Math.max(hi, t[t.length - 1]);
  }
  return Number.isFinite(lo) ? [lo, hi] : [0, 0];
}

function playbackFor(aircraft: Record<string, AircraftDataset>, order: string[], clockSec: number) {
  const out: Record<string, number> = {};
  for (const id of order) {
    const a = aircraft[id];
    if (a) out[id] = clockSec - a.raw.timeSec[0];
  }
  return out;
}

/** The shared timeline as each flight sees it (see `playbackSec` in State). */
function shared(
  aircraft: Record<string, AircraftDataset>, order: string[],
  clockSec: number, filterStartSec: number, filterEndSec: number, playing: boolean, speed: number,
) {
  const clock = Math.min(Math.max(clockSec, filterStartSec), filterEndSec);
  const windowStartSec: Record<string, number> = {};
  const windowEndSec: Record<string, number> = {};
  const playingMap: Record<string, boolean> = {};
  const speedMap: Record<string, number> = {};
  for (const id of order) {
    const a = aircraft[id];
    if (!a) continue;
    const t0 = a.raw.timeSec[0];
    // The filter clipped to this flight's own data. When they do not meet,
    // start > end and the flight stays hidden for the whole filter.
    windowStartSec[id] = Math.max(0, filterStartSec - t0);
    windowEndSec[id] = Math.min(a.meta.durationSec, filterEndSec - t0);
    playingMap[id] = playing;
    speedMap[id] = speed;
  }
  return {
    clockSec: clock, playing, speed,
    playbackSec: playbackFor(aircraft, order, clock),
    windowStartSec, windowEndSec, playingMap, speedMap,
  };
}

/** Effective time-filter bounds for `id` (elapsed seconds since its own start), defaulting
 * to the whole flight [0, duration] if not yet customized. */
export function getAircraftWindowBounds(id: string, durationSec: number): [number, number] {
  const { windowStartSec, windowEndSec } = useAircraftStore.getState();
  const start = windowStartSec[id] ?? 0;
  const end = windowEndSec[id] ?? durationSec;
  return [start, end];
}

/**
 * requestAnimationFrame driver for the shared timeline. Call once in the app.
 * Advances the one clock at the one speed while playing, and stops at the end
 * of the time filter.
 */
export function startAircraftPlaybackLoop(): () => void {
  let last = performance.now();
  let raf = 0;
  const step = (now: number) => {
    const dtSec = (now - last) / 1000;
    last = now;
    const s = useAircraftStore.getState();
    if (s.playing && s.order.length > 0) {
      const clockSec = s.clockSec + dtSec * s.speed;
      if (clockSec >= s.filterEndSec) {
        s.setClock(s.filterEndSec);
        s.pauseAll();
      } else {
        useAircraftStore.setState({ clockSec, playbackSec: playbackFor(s.aircraft, s.order, clockSec) });
      }
    }
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return () => cancelAnimationFrame(raf);
}

// The analysis fields are named after the loaded files' own columns
// (lib/analysis/fields.ts): refreshed whenever the set of files changes,
// before any component re-renders with the new set.
useAircraftStore.subscribe((s, prev) => {
  if (s.order === prev.order && s.aircraft === prev.aircraft) return;
  setRoleColumnNames(roleColumnNamesOf(s.order.map((id) => s.aircraft[id]).filter(Boolean)));
});
