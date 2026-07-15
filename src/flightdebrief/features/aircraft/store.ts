import { create } from 'zustand';
import type { FlightDebriefDataset } from '../../lib/types';

const PALETTE = [
  '#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6',
  '#1abc9c', '#e67e22', '#34495e', '#d35400', '#16a085',
];

type State = {
  flights: Record<string, FlightDebriefDataset>;
  order: string[];
  selectedId: string | null;
};

type Actions = {
  addFlight: (d: FlightDebriefDataset) => void;
  removeFlight: (id: string) => void;
  select: (id: string | null) => void;
  nextColor: () => string;
};

export const useFlightDebriefStore = create<State & Actions>((set, get) => ({
  flights: {},
  order: [],
  selectedId: null,

  addFlight: (d) => set((s) => ({
    flights: { ...s.flights, [d.id]: d },
    order: s.order.includes(d.id) ? s.order : [...s.order, d.id],
  })),

  removeFlight: (id) => set((s) => {
    const { [id]: _, ...rest } = s.flights;
    return {
      flights: rest,
      order: s.order.filter((x) => x !== id),
      selectedId: s.selectedId === id ? null : s.selectedId,
    };
  }),

  select: (id) => set({ selectedId: id }),
  nextColor: () => PALETTE[get().order.length % PALETTE.length],
}));
