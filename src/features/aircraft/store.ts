import { create } from 'zustand';
import type { AircraftDataset, SatelliteConfig, AltitudeSource } from '../../lib/types';
import { syncSimTimelineFromFleet, useSimStore } from '../simulation/store';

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

  addAircraft: (d) => set((s) => ({
    aircraft: { ...s.aircraft, [d.id]: d },
    order: s.order.includes(d.id) ? s.order : [...s.order, d.id],
    visible: { ...s.visible, [d.id]: true },
    selectedId: s.selectedId ?? d.id,
  })),

  removeAircraft: (id) => {
    set((s) => {
      const { [id]: _, ...rest } = s.aircraft;
      const { [id]: __, ...restVis } = s.visible;
      return {
        aircraft: rest,
        order: s.order.filter(x => x !== id),
        visible: restVis,
        selectedId: s.selectedId === id ? (s.order.find(x => x !== id) ?? null) : s.selectedId,
        hoveredId: s.hoveredId === id ? null : s.hoveredId,
      };
    });
    const st = get();
    syncSimTimelineFromFleet(st.order, st.aircraft);
  },

  clearAll: () => {
    set({
      aircraft: {}, order: [], visible: {}, selectedId: null, hoveredId: null,
      dialogPinned: false, dialogCollapsed: false,
    });
    useSimStore.getState().resetTimeline();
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
  nextColor: () => PALETTE[get().order.length % PALETTE.length],
}));
