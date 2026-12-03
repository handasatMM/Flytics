import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The personal dashboard panel's width, set by dragging its edge toward the
 * map (more room for graphs, less map). Remembered per browser. null is the
 * default (half the screen); a double click on the edge toggles between
 * nearly the full width and that default.
 */

const STORAGE_KEY = 'flytics.flightdebrief.dashboardPanelWidth';
const MIN_WIDTH = 360;
/** Room left for the map at the widest, in px. */
const MAP_MARGIN = 40;

function readStored(): number | null {
  try {
    const v = Number(localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(v) && v >= MIN_WIDTH ? v : null;
  } catch {
    return null;
  }
}

function store(v: number | null) {
  try {
    if (v === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, String(Math.round(v)));
  } catch { /* storage unavailable: the width just isn't remembered */ }
}

export function useDashboardPanelWidth(areaRef: React.RefObject<HTMLElement>, panelRef: React.RefObject<HTMLElement>) {
  const [width, setWidth] = useState<number | null>(readStored);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; w: number; id: number } | null>(null);

  const maxWidth = () => (areaRef.current?.clientWidth ?? window.innerWidth) - MAP_MARGIN;
  const clamp = (w: number) => Math.max(MIN_WIDTH, Math.min(maxWidth(), w));

  useEffect(() => { store(width); }, [width]);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !panelRef.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, w: panelRef.current.getBoundingClientRect().width, id: e.pointerId };
    setDragging(true);
  }, [panelRef]);

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    // The panel is anchored on the right (RTL), so moving left widens it.
    setWidth(clamp(d.w + (d.x - e.clientX)));
  }, []);

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (!drag.current || drag.current.id !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
  }, []);

  const onDoubleClick = useCallback(() => {
    setWidth((w) => (w !== null && w >= maxWidth() - 4 ? null : maxWidth()));
  }, []);

  return {
    width, dragging,
    handleProps: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onDoubleClick },
  };
}
