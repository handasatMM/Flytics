import { create } from 'zustand';
import type { AircraftDataset } from '../../lib/types';

/**
 * Shared simulation clock for all aircraft (PRD §5.4).
 *
 * `timeSec` is elapsed seconds since a shared playback origin — NOT an absolute epoch
 * instant. Each flight keeps its own absolute `raw.timeSec` (for chart axes and the
 * telemetry readout); consumers that need "where is this aircraft right now" compute
 * `aircraft.raw.timeSec[0] + timeSec`. That's what lets flights recorded on different
 * days/times play back concurrently instead of only overlapping when their real
 * calendar timestamps happen to coincide.
 *
 * `fleetMinSec` / `fleetMaxSec` span 0 .. the longest loaded flight's own duration.
 * `minTimeSec` / `maxTimeSec` are the user's playback window — clamped inside the fleet
 * span so you can focus on a segment before pressing Play. A flight shorter than the
 * current elapsed position is simply out of range (hidden / frozen at its last sample)
 * until scrubbed back within its own duration.
 */

type State = {
  timeSec: number;
  /** 0 .. the longest loaded flight's own duration (elapsed seconds, not absolute). */
  fleetMinSec: number;
  fleetMaxSec: number;
  /** Playback / scrub window within [fleetMinSec, fleetMaxSec]. */
  minTimeSec: number;
  maxTimeSec: number;
  speed: number;
  playing: boolean;
};

type Actions = {
  applyFleetBounds: (fleetMin: number, fleetMax: number) => void;
  setPlaybackWindow: (absMin: number, absMax: number) => void;
  resetPlaybackWindow: () => void;
  resetTimeline: () => void;
  setTime: (t: number) => void;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  setSpeed: (s: number) => void;
  step: (deltaSec: number) => void;
};

export const useSimStore = create<State & Actions>((set, get) => ({
  timeSec: 0,
  fleetMinSec: 0,
  fleetMaxSec: 0,
  minTimeSec: 0,
  maxTimeSec: 0,
  speed: 1,
  playing: false,

  applyFleetBounds: (fMin, fMax) => {
    if (!Number.isFinite(fMin) || !Number.isFinite(fMax) || !(fMax > fMin)) {
      set({
        fleetMinSec: 0,
        fleetMaxSec: 0,
        minTimeSec: 0,
        maxTimeSec: 0,
        timeSec: 0,
        playing: false,
      });
      return;
    }
    set((s) => {
      const hadFleet = s.fleetMaxSec > s.fleetMinSec;
      const wasFullSpan = !hadFleet || (
        Math.abs(s.minTimeSec - s.fleetMinSec) < 1e-9 &&
        Math.abs(s.maxTimeSec - s.fleetMaxSec) < 1e-9
      );
      let playMin = s.minTimeSec;
      let playMax = s.maxTimeSec;
      if (!hadFleet || wasFullSpan) {
        playMin = fMin;
        playMax = fMax;
      } else {
        playMin = Math.min(Math.max(playMin, fMin), fMax);
        playMax = Math.min(Math.max(playMax, fMin), fMax);
        if (playMin > playMax) {
          playMin = fMin;
          playMax = fMax;
        }
      }
      const timeSec = Math.min(Math.max(s.timeSec, playMin), playMax);
      return {
        fleetMinSec: fMin,
        fleetMaxSec: fMax,
        minTimeSec: playMin,
        maxTimeSec: playMax,
        timeSec,
      };
    });
  },

  setPlaybackWindow: (absMin, absMax) => {
    const { fleetMinSec: f0, fleetMaxSec: f1, timeSec } = get();
    if (!(f1 > f0)) return;
    let a = Math.min(Math.max(absMin, f0), f1);
    let b = Math.min(Math.max(absMax, f0), f1);
    if (a > b) [a, b] = [b, a];
    const minDur = 1e-3;
    if (b - a < minDur) {
      b = Math.min(f1, a + minDur);
      if (b - a < minDur) a = Math.max(f0, b - minDur);
    }
    const nt = Math.min(Math.max(timeSec, a), b);
    set({ minTimeSec: a, maxTimeSec: b, timeSec: nt, playing: false });
  },

  resetPlaybackWindow: () => {
    const { fleetMinSec: f0, fleetMaxSec: f1, timeSec } = get();
    if (!(f1 > f0)) return;
    const nt = Math.min(Math.max(timeSec, f0), f1);
    set({ minTimeSec: f0, maxTimeSec: f1, timeSec: nt });
  },

  resetTimeline: () => set({
    timeSec: 0,
    fleetMinSec: 0,
    fleetMaxSec: 0,
    minTimeSec: 0,
    maxTimeSec: 0,
    playing: false,
  }),

  setTime: (t) => {
    const { minTimeSec, maxTimeSec } = get();
    const clamped = Math.min(Math.max(t, minTimeSec), maxTimeSec);
    set({ timeSec: clamped });
  },
  play: () => set({ playing: true }),
  pause: () => set({ playing: false }),
  toggle: () => set((s) => ({ playing: !s.playing })),
  setSpeed: (sp) => set({ speed: sp }),
  step: (deltaSec) => {
    const { timeSec, minTimeSec, maxTimeSec } = get();
    const nt = Math.min(Math.max(timeSec + deltaSec, minTimeSec), maxTimeSec);
    set({ timeSec: nt });
  },
}));

/**
 * Recompute the shared elapsed-time span from loaded aircraft and apply it to the
 * timeline. The span is 0 .. the longest flight's own duration (not an absolute-time
 * union) so flights recorded at completely different real times still play back
 * together, each starting from its own t=0.
 * Keeps imports one-way (aircraft store may call this without sim importing aircraft).
 */
export function syncSimTimelineFromFleet(
  order: string[],
  aircraft: Record<string, AircraftDataset>,
): void {
  let maxDuration = -Infinity;
  for (const id of order) {
    const a = aircraft[id];
    if (!a) continue;
    const t0 = a.raw.timeSec[0];
    const t1 = a.raw.timeSec[a.raw.timeSec.length - 1];
    if (Number.isFinite(t0) && Number.isFinite(t1)) {
      maxDuration = Math.max(maxDuration, t1 - t0);
    }
  }
  if (!Number.isFinite(maxDuration) || !(maxDuration > 0)) {
    useSimStore.getState().resetTimeline();
    return;
  }
  useSimStore.getState().applyFleetBounds(0, maxDuration);
}

/**
 * requestAnimationFrame driver. Call once in App.tsx; advances timeSec when playing.
 */
export function startSimulationLoop(): () => void {
  let last = performance.now();
  let raf = 0;
  const step = (now: number) => {
    const dtMs = now - last;
    last = now;
    const s = useSimStore.getState();
    if (s.playing) {
      const nt = s.timeSec + (dtMs / 1000) * s.speed;
      if (nt >= s.maxTimeSec) {
        useSimStore.setState({ timeSec: s.maxTimeSec, playing: false });
      } else {
        useSimStore.setState({ timeSec: nt });
      }
    }
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return () => cancelAnimationFrame(raf);
}
