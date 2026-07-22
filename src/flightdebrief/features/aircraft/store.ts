import { create } from 'zustand';
import type { FlightDebriefBundle } from '../../lib/apiTypes';

type State = {
  flights: Record<string, FlightDebriefBundle>;
  order: string[];
  selectedId: string | null;
};

type Actions = {
  addFlight: (d: FlightDebriefBundle) => void;
  removeFlight: (id: string) => void;
  select: (id: string | null) => void;
};

export const useFlightDebriefStore = create<State & Actions>((set) => ({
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
}));
