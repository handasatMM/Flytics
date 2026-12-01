import { useEffect } from 'react';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import {
  resolveDropEvents,
  useMlInsightsQuery,
  type MlInsightsRequest,
  type MlInsightsState,
} from './insights';

/**
 * One model run per module, shared by everything that shows its output: the
 * Insights section, the Disconnections tab and the map. A runner component
 * mounted at the module root (SatcomMlRunner / SupernovaMlRunner) owns the
 * request and publishes the outcome here, so nothing runs twice and the map
 * layer works with the analysis panel closed.
 */

/** An unexplained drop, resolved to an aircraft, a time span and a map position. */
export type MlDropEvent = {
  id: string;
  aircraftId: string;
  aircraftLabel: string;
  startIdx: number;
  endIdx: number;
  peakIdx: number;
  startSec: number;
  endSec: number;
  peakSec: number;
  lat: number;
  lon: number;
  altitude: number;
  expected: number;
  actual: number;
  /** How far the signal fell short of the model's expectation at the peak (positive = worse). */
  shortfall: number;
  meanShortfall: number;
};

export type MlModuleState = {
  state: MlInsightsState;
  events: MlDropEvent[];
  /** The signal the current result explains. */
  signalKey: string;
  publish: (state: MlInsightsState, events: MlDropEvent[], signalKey: string) => void;
};

export type MlStore = UseBoundStore<StoreApi<MlModuleState>>;

export function createMlStore(): MlStore {
  return create<MlModuleState>((set) => ({
    state: { status: 'idle' },
    events: [],
    signalKey: '',
    publish: (state, events, signalKey) => set({ state, events, signalKey }),
  }));
}

/** What the runner needs from an aircraft to place a drop on the map and the timeline. */
export type MlTrackAccess = {
  id: string;
  label: string;
  timeSec: ArrayLike<number>;
  lat: ArrayLike<number>;
  lon: ArrayLike<number>;
  altitude: ArrayLike<number>;
};

/**
 * Runs `request` against `endpoint` and publishes the state and the resolved
 * drops to `store`. `tracks[i]` must describe the flight that `request` was
 * built from at index i.
 */
export function useMlRunner(
  endpoint: string,
  store: MlStore,
  request: MlInsightsRequest | null,
  tracks: MlTrackAccess[],
  signalKey: string,
): void {
  const state = useMlInsightsQuery(endpoint, request);

  useEffect(() => {
    if (state.status !== 'ready' || !request) {
      store.getState().publish(state, [], signalKey);
      return;
    }
    const events: MlDropEvent[] = [];
    for (const ref of resolveDropEvents(state.result, request.rows)) {
      const t = tracks[ref.flightIndex];
      if (!t) continue;
      events.push({
        id: `${t.id}:${ref.startIdx}`,
        aircraftId: t.id,
        aircraftLabel: t.label,
        startIdx: ref.startIdx,
        endIdx: ref.endIdx,
        peakIdx: ref.peakIdx,
        startSec: t.timeSec[ref.startIdx],
        endSec: t.timeSec[ref.endIdx],
        peakSec: t.timeSec[ref.peakIdx],
        lat: t.lat[ref.peakIdx],
        lon: t.lon[ref.peakIdx],
        altitude: t.altitude[ref.peakIdx],
        expected: ref.expected,
        actual: ref.actual,
        shortfall: ref.shortfall,
        meanShortfall: ref.meanShortfall,
      });
    }
    events.sort((a, b) => a.startSec - b.startSec);
    store.getState().publish(state, events, signalKey);
    // tracks/signalKey belong to the same render as `request`; `state` changes
    // only when a request resolves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, store]);
}
