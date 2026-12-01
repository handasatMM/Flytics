import { create } from 'zustand';
import type { SupernovaDataset } from '../../lib/types';
import type { DisconnectComparison } from '../../../lib/analysis/disconnections';

// Distinct, map-readable palette — same approach as the satellite-comms app.
const PALETTE = [
  '#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6',
  '#1abc9c', '#e67e22', '#34495e', '#d35400', '#16a085',
];

type State = {
  aircraft: Record<string, SupernovaDataset>;
  order: string[];                    // insertion order → stable rendering
  visible: Record<string, boolean>;
  selectedId: string | null;
  hoveredId: string | null;
  dialogPinned: boolean;
  dialogCollapsed: boolean;
  /** Per-entity time filter — elapsed seconds since THIS entity's own start. Defaults
   * to [0, duration], i.e. the whole recording. */
  windowStartSec: Record<string, number>;
  windowEndSec: Record<string, number>;
  /** Fully independent per-entity playback — mirrors the satellite-comms app's model. */
  playbackSec: Record<string, number>;
  playingMap: Record<string, boolean>;
  speedMap: Record<string, number>;
  /** Disconnection rule — shared across every loaded entity. */
  disconnectFieldKey: string;
  disconnectComparison: DisconnectComparison;
  disconnectThreshold: number;
  showDisconnections: boolean;
  /** Amber map markers for the model's unexplained drops (src/lib/ml/store.ts). */
  showUnexplainedDrops: boolean;
  /** Geospatial obstruction clustering (backend/ml DBSCAN) — off by default,
   * so the map makes no ML request for it unless asked. */
  showObstructionClusters: boolean;
  obstructionClusterEpsMeters: number;
  obstructionClusterMinSamples: number;
  /** Bad-link/GPS-not-ready marker layer — flags points with low signal quality
   * (<40%) or a false GPS-ready flag, deduplicated by distance. Rule-based,
   * unlike the DBSCAN-driven obstruction clusters above. */
  showBadLinkAreas: boolean;
  badLinkAreaRadiusKm: number;
};

type Actions = {
  addAircraft: (d: SupernovaDataset) => void;
  removeAircraft: (id: string) => void;
  clearAll: () => void;
  setVisible: (id: string, v: boolean) => void;
  select: (id: string | null) => void;
  hover: (id: string | null) => void;
  setDialogPinned: (p: boolean) => void;
  setDialogCollapsed: (c: boolean) => void;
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
  setDisconnectFieldKey: (key: string) => void;
  setDisconnectComparison: (c: DisconnectComparison) => void;
  setDisconnectThreshold: (v: number) => void;
  setShowDisconnections: (v: boolean) => void;
  setShowUnexplainedDrops: (v: boolean) => void;
  setShowObstructionClusters: (v: boolean) => void;
  setObstructionClusterEpsMeters: (v: number) => void;
  setObstructionClusterMinSamples: (v: number) => void;
  setShowBadLinkAreas: (v: boolean) => void;
  setBadLinkAreaRadiusKm: (v: number) => void;
};

export const useSupernovaStore = create<State & Actions>((set, get) => ({
  aircraft: {},
  order: [],
  visible: {},
  selectedId: null,
  hoveredId: null,
  dialogPinned: false,
  dialogCollapsed: false,
  windowStartSec: {},
  windowEndSec: {},
  playbackSec: {},
  playingMap: {},
  speedMap: {},
  disconnectFieldKey: 'signalQuality',
  disconnectComparison: 'below',
  disconnectThreshold: 70,
  showDisconnections: true,
  showUnexplainedDrops: true,
  showObstructionClusters: false,
  obstructionClusterEpsMeters: 500,
  obstructionClusterMinSamples: 5,
  showBadLinkAreas: false,
  badLinkAreaRadiusKm: 0.3,

  addAircraft: (d) => set((s) => ({
    aircraft: { ...s.aircraft, [d.id]: d },
    order: s.order.includes(d.id) ? s.order : [...s.order, d.id],
    visible: { ...s.visible, [d.id]: true },
    selectedId: s.selectedId ?? d.id,
    windowStartSec: { ...s.windowStartSec, [d.id]: 0 },
    windowEndSec: { ...s.windowEndSec, [d.id]: d.meta.durationSec },
    playbackSec: { ...s.playbackSec, [d.id]: 0 },
    playingMap: { ...s.playingMap, [d.id]: false },
    speedMap: { ...s.speedMap, [d.id]: 1 },
  })),

  removeAircraft: (id) => {
    set((s) => {
      const { [id]: _, ...rest } = s.aircraft;
      const { [id]: __, ...restVis } = s.visible;
      const { [id]: ___, ...restWinStart } = s.windowStartSec;
      const { [id]: ____, ...restWinEnd } = s.windowEndSec;
      const { [id]: _____, ...restPlayback } = s.playbackSec;
      const { [id]: ______, ...restPlaying } = s.playingMap;
      const { [id]: _______, ...restSpeed } = s.speedMap;
      return {
        aircraft: rest,
        order: s.order.filter(x => x !== id),
        visible: restVis,
        selectedId: s.selectedId === id ? (s.order.find(x => x !== id) ?? null) : s.selectedId,
        hoveredId: s.hoveredId === id ? null : s.hoveredId,
        windowStartSec: restWinStart,
        windowEndSec: restWinEnd,
        playbackSec: restPlayback,
        playingMap: restPlaying,
        speedMap: restSpeed,
      };
    });
  },

  clearAll: () => {
    set({
      aircraft: {}, order: [], visible: {}, selectedId: null, hoveredId: null,
      dialogPinned: false, dialogCollapsed: false,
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
  nextColor: () => PALETTE[get().order.length % PALETTE.length],

  setDisconnectFieldKey: (key) => set({ disconnectFieldKey: key }),
  setDisconnectComparison: (c) => set({ disconnectComparison: c }),
  setDisconnectThreshold: (v) => set({ disconnectThreshold: v }),
  setShowDisconnections: (v) => set({ showDisconnections: v }),
  setShowUnexplainedDrops: (v) => set({ showUnexplainedDrops: v }),
  setShowObstructionClusters: (v) => set({ showObstructionClusters: v }),
  setObstructionClusterEpsMeters: (v) => set({ obstructionClusterEpsMeters: v }),
  setObstructionClusterMinSamples: (v) => set({ obstructionClusterMinSamples: v }),
  setShowBadLinkAreas: (v) => set({ showBadLinkAreas: v }),
  setBadLinkAreaRadiusKm: (v) => set({ badLinkAreaRadiusKm: v }),

  setAircraftWindow: (id, startSec, endSec) => set((s) => {
    const a = s.aircraft[id];
    if (!a) return {};
    const duration = a.meta.durationSec;
    let start = Math.min(Math.max(startSec, 0), duration);
    let end = Math.min(Math.max(endSec, 0), duration);
    if (start > end) [start, end] = [end, start];
    const minDur = 1e-3;
    if (end - start < minDur) {
      end = Math.min(duration, start + minDur);
      if (end - start < minDur) start = Math.max(0, end - minDur);
    }
    const curPlayback = s.playbackSec[id] ?? 0;
    const clampedPlayback = Math.min(Math.max(curPlayback, start), end);
    return {
      windowStartSec: { ...s.windowStartSec, [id]: start },
      windowEndSec: { ...s.windowEndSec, [id]: end },
      playbackSec: { ...s.playbackSec, [id]: clampedPlayback },
    };
  }),

  resetAircraftWindow: (id) => set((s) => {
    const a = s.aircraft[id];
    if (!a) return {};
    return {
      windowStartSec: { ...s.windowStartSec, [id]: 0 },
      windowEndSec: { ...s.windowEndSec, [id]: a.meta.durationSec },
    };
  }),

  setAircraftPlayback: (id, elapsedSec) => set((s) => {
    const a = s.aircraft[id];
    if (!a) return {};
    const wStart = s.windowStartSec[id] ?? 0;
    const wEnd = s.windowEndSec[id] ?? a.meta.durationSec;
    const clamped = Math.min(Math.max(elapsedSec, wStart), wEnd);
    return { playbackSec: { ...s.playbackSec, [id]: clamped } };
  }),

  playAircraft: (id) => set((s) => ({ playingMap: { ...s.playingMap, [id]: true } })),
  pauseAircraft: (id) => set((s) => ({ playingMap: { ...s.playingMap, [id]: false } })),
  toggleAircraftPlaying: (id) => set((s) => ({
    playingMap: { ...s.playingMap, [id]: !s.playingMap[id] },
  })),
  setAircraftSpeed: (id, speed) => set((s) => ({ speedMap: { ...s.speedMap, [id]: speed } })),

  stepAircraft: (id, deltaSec) => set((s) => {
    const a = s.aircraft[id];
    if (!a) return {};
    const wStart = s.windowStartSec[id] ?? 0;
    const wEnd = s.windowEndSec[id] ?? a.meta.durationSec;
    const cur = s.playbackSec[id] ?? 0;
    const next = Math.min(Math.max(cur + deltaSec, wStart), wEnd);
    return { playbackSec: { ...s.playbackSec, [id]: next } };
  }),

  playAll: () => set((s) => {
    const next = { ...s.playingMap };
    for (const id of s.order) next[id] = true;
    return { playingMap: next };
  }),

  pauseAll: () => set((s) => {
    const next = { ...s.playingMap };
    for (const id of s.order) next[id] = false;
    return { playingMap: next };
  }),

  setAllSpeed: (speed) => set((s) => {
    const next = { ...s.speedMap };
    for (const id of s.order) next[id] = speed;
    return { speedMap: next };
  }),

  stepAll: (deltaSec) => set((s) => {
    const next = { ...s.playbackSec };
    for (const id of s.order) {
      const a = s.aircraft[id];
      if (!a) continue;
      const wStart = s.windowStartSec[id] ?? 0;
      const wEnd = s.windowEndSec[id] ?? a.meta.durationSec;
      const cur = next[id] ?? 0;
      next[id] = Math.min(Math.max(cur + deltaSec, wStart), wEnd);
    }
    return { playbackSec: next };
  }),
}));

/** Effective time-filter bounds for `id` (elapsed seconds since its own start). */
export function getSupernovaWindowBounds(id: string, durationSec: number): [number, number] {
  const { windowStartSec, windowEndSec } = useSupernovaStore.getState();
  const start = windowStartSec[id] ?? 0;
  const end = windowEndSec[id] ?? durationSec;
  return [start, end];
}

/**
 * requestAnimationFrame driver for independent per-entity playback — same model as
 * the satellite-comms app's `startAircraftPlaybackLoop`.
 */
export function startSupernovaPlaybackLoop(): () => void {
  let last = performance.now();
  let raf = 0;
  const step = (now: number) => {
    const dtSec = (now - last) / 1000;
    last = now;
    const s = useSupernovaStore.getState();
    let anyChanged = false;
    const nextPlayback = { ...s.playbackSec };
    const nextPlaying = { ...s.playingMap };
    for (const id of s.order) {
      if (!s.playingMap[id]) continue;
      const a = s.aircraft[id];
      if (!a) continue;
      const speed = s.speedMap[id] ?? 1;
      const wStart = s.windowStartSec[id] ?? 0;
      const wEnd = s.windowEndSec[id] ?? a.meta.durationSec;
      const cur = s.playbackSec[id] ?? 0;
      let nt = cur + dtSec * speed;
      if (nt >= wEnd) {
        nt = wEnd;
        nextPlaying[id] = false;
      }
      nextPlayback[id] = nt;
      anyChanged = true;
    }
    if (anyChanged) {
      useSupernovaStore.setState({ playbackSec: nextPlayback, playingMap: nextPlaying });
    }
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return () => cancelAnimationFrame(raf);
}
