import { useEffect, useRef, useState } from 'react';
import { useSupernovaStore } from '../aircraft/store';
import { computeDisconnectionEvents } from '../../../lib/analysis/disconnections';

// The `obstructions` column is a flag/count (0 = clear); any positive value
// is treated as an obstruction event, reusing the same run-length-encoding
// kernel the red disconnection dots already use.
const OBSTRUCTION_THRESHOLD = 0.5;
const DEBOUNCE_MS = 200;

export type ObstructionCluster = {
  id: number;
  centerLat: number;
  centerLon: number;
  pointCount: number;
  radiusMeters: number;
  meanSeverity: number | null;
};

export type ObstructionClustersState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; clusters: ObstructionCluster[]; noiseCount: number; totalPoints: number };

/**
 * Flattens every currently-visible entity's obstruction events (lat/lon +
 * severity) and sends them to the ML backend's DBSCAN clustering endpoint —
 * surfaces recurring physical "problem zones" across the loaded fleet,
 * instead of only per-entity dots (DisconnectionLayer.tsx).
 *
 * Scoping note: only reflects whatever entities are currently loaded in this
 * browser session — there's no persistence layer, so this is "recurring
 * across what's loaded now," not "recurring across the fleet's full history."
 */
export function useObstructionClusters(
  enabled: boolean,
  epsMeters: number,
  minSamples: number,
): ObstructionClustersState {
  const order = useSupernovaStore((s) => s.order);
  const aircraft = useSupernovaStore((s) => s.aircraft);
  const visible = useSupernovaStore((s) => s.visible);
  const [state, setState] = useState<ObstructionClustersState>({ status: 'idle' });
  const reqIdRef = useRef(0);

  useEffect(() => {
    if (!enabled) {
      setState({ status: 'idle' });
      return;
    }

    const points: { lat: number; lon: number; severity: number }[] = [];
    for (const id of order) {
      const a = aircraft[id];
      if (!a || visible[id] === false) continue;
      const events = computeDisconnectionEvents(
        a.raw.obstructions, a.raw.lat, a.raw.lon, a.raw.timeSec, 'above', OBSTRUCTION_THRESHOLD,
      );
      for (const ev of events) points.push({ lat: ev.lat, lon: ev.lon, severity: ev.value });
    }

    if (points.length === 0) {
      setState({ status: 'ready', clusters: [], noiseCount: 0, totalPoints: 0 });
      return;
    }

    const reqId = ++reqIdRef.current;
    const controller = new AbortController();

    const t = window.setTimeout(() => {
      setState({ status: 'loading' });
      fetch('/mlapi/supernova/obstruction-clusters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ points, epsMeters, minSamples }),
        signal: controller.signal,
      })
        .then((res) => {
          if (!res.ok) throw new Error(`ML backend returned ${res.status}`);
          return res.json() as Promise<{ clusters: ObstructionCluster[]; noiseCount: number; totalPoints: number }>;
        })
        .then((result) => {
          if (reqIdRef.current !== reqId) return; // superseded by a newer request
          setState({ status: 'ready', ...result });
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted || reqIdRef.current !== reqId) return;
          setState({ status: 'error', message: err instanceof Error ? err.message : String(err) });
        });
    }, DEBOUNCE_MS); // debounce eps/minSamples slider drags, same pattern as the relationship explorer

    return () => {
      window.clearTimeout(t);
      controller.abort();
    };
  }, [enabled, order, aircraft, visible, epsMeters, minSamples]);

  return state;
}
