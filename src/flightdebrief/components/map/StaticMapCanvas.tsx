import {
  Map as LeafletMap, TileLayer, LatLngBounds, Polyline, CircleMarker, LayerGroup,
} from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import type { FlightDebriefBundle, FlightDebriefColumnEntry } from '../../lib/apiTypes';
import { PHASE_COLORS } from '../../lib/flightPhases';
import { findColumn } from '../../lib/columnLookup';
import type { CommsSubTab } from '../debrief/CommsTab';

/**
 * Non-animated map for the Flight Debrief section: unlike the satcom/Supernova
 * maps, there is no playback cursor — a selected flight's whole route is drawn
 * at once. With no flight selected it's just the base map (matches the search
 * screen mockup, which shows no markers).
 */

const TILE_ENV = import.meta.env.VITE_TILE_URL as string | undefined;
const NATIVE_ZOOM_ENV = import.meta.env.VITE_TILE_MAX_NATIVE_ZOOM as string | undefined;

const DEFAULT_TILE_URL = '/tiles/{z}/{x}/{y}.png';
const DEFAULT_MIN_ZOOM = 1;
const DEFAULT_MAX_NATIVE_ZOOM = 9;
const DEFAULT_MAX_ZOOM = 18;

const BLANK_TILE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function resolveTileConfig(): { url: string | null; minZoom: number; maxZoom: number; maxNativeZoom?: number } {
  const raw = (TILE_ENV ?? '').trim();
  const overrideNative = NATIVE_ZOOM_ENV ? Number(NATIVE_ZOOM_ENV) : undefined;
  if (raw === 'none' || raw === 'graticule') return { url: null, minZoom: 0, maxZoom: 19 };
  if (raw.length > 0) return { url: raw, minZoom: 0, maxZoom: 19, maxNativeZoom: overrideNative };
  return {
    url: DEFAULT_TILE_URL,
    minZoom: DEFAULT_MIN_ZOOM,
    maxZoom: DEFAULT_MAX_ZOOM,
    maxNativeZoom: overrideNative ?? DEFAULT_MAX_NATIVE_ZOOM,
  };
}

// Default view: eastern Mediterranean, matching the search-screen mockup.
const DEFAULT_CENTER: [number, number] = [32.3, 33.5];
const DEFAULT_ZOOM = 6;

// A gap this long between two consecutive rows means the aircraft simply
// wasn't sending data - the row-to-row distance on the map is not a real
// flown path, so it must never render as a normal continuous trail.
const TIME_GAP_THRESHOLD_SEC = 3 * 60;

function formatGapDuration(sec: number): string {
  const totalMin = Math.round(sec / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h} שעות ${m} דקות` : `${m} דקות`;
}

// ---- Communications-mode dot coloring ----

const SIGNAL_GOOD = '#2ecc71';
const SIGNAL_MID = '#eab308';
const SIGNAL_BAD = '#ef4444';
const SIGNAL_MUTED = '#4b5d76';
const SECONDARY_GRAY = '#8fa3ba';

function isFailValue(raw: number | string | null | undefined): boolean {
  if (raw === null || raw === undefined) return false;
  if (typeof raw === 'number') return raw === 1;
  const s = raw.trim().toLowerCase();
  return s === '1' || s === 'true';
}

function numericValueAt(col: FlightDebriefColumnEntry | null, i: number): number | null {
  if (!col || col.kind !== 'numeric') return null;
  const v = (col.values as (number | null)[])[i];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function rawValueAt(col: FlightDebriefColumnEntry | null, i: number): number | string | null {
  if (!col) return null;
  return col.values[i] as number | string | null;
}

function tertileThresholds(values: number[]): [number, number] {
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return [pick(1 / 3), pick(2 / 3)];
}

function angleRowHtml(label: string, angleDeg: number | null): string {
  if (angleDeg === null) return `<div>${label}: —</div>`;
  return `<div style="display:flex;align-items:center;gap:4px;margin-top:2px">
    <span>${label}: ${angleDeg.toFixed(0)}°</span>
    <svg width="13" height="13" viewBox="0 0 16 16" style="transform:rotate(${angleDeg}deg)">
      <path d="M8 1 L11.5 9 L8 6.8 L4.5 9 Z" fill="#e2e8f0"/>
    </svg>
  </div>`;
}

type DotStyle = { color: string; muted: boolean; tooltipHtml: string | null };

/** One dot style + tooltip per valid sample, tailored to whichever comms
 * sub-tab is active. Colors always come from real per-point values - a
 * point with no relevant data (disconnected, or the column itself missing)
 * gets the muted color rather than a fabricated guess.
 *
 * The tooltip's base content (main reception strength, altitude, both
 * antenna angles) is identical across all three sub-tabs - only the dot
 * COLOR and, on the satellite tab, one extra line (sat quality) differ. */
function buildCommsDotStyles(
  mode: CommsSubTab,
  validIdx: number[],
  flight: FlightDebriefBundle,
): Map<number, DotStyle> {
  const { columnsByName, altitude } = flight.raw;
  const styles = new Map<number, DotStyle>();

  const mainConn = findColumn(columnsByName, 'main communication');
  const strength = findColumn(columnsByName, 'main communication reception strength');
  const upperAngle = findColumn(columnsByName, 'main comm angle antenna upper antenna angle');
  const underAngle = findColumn(columnsByName, 'main comm angle antenna under antenna angle');
  const secConn = findColumn(columnsByName, 'secondary communication');
  const satQuality = findColumn(columnsByName, 'sat quality');

  const connectedStrengths = validIdx
    .filter((i) => !isFailValue(rawValueAt(mainConn, i)))
    .map((i) => numericValueAt(strength, i))
    .filter((v): v is number => v !== null);
  const [lowCut, highCut] = connectedStrengths.length >= 3
    ? tertileThresholds(connectedStrengths)
    : [-Infinity, Infinity];

  for (const i of validIdx) {
    const mainFailed = isFailValue(rawValueAt(mainConn, i));
    const s = numericValueAt(strength, i);
    const alt = altitude[i];
    const satRaw = rawValueAt(satQuality, i);
    const satText = typeof satRaw === 'string' && satRaw.trim() ? satRaw : '—';

    let baseTooltip = `
      <div>עוצמת קליטה ראשית: ${s !== null ? s.toFixed(1) : '—'}</div>
      <div>גובה: ${Number.isFinite(alt) ? alt.toFixed(0) + ' ft' : '—'}</div>
      ${angleRowHtml('זווית אנטנה עליונה', numericValueAt(upperAngle, i))}
      ${angleRowHtml('זווית אנטנה תחתונה', numericValueAt(underAngle, i))}
    `;
    if (mode === 'sat') {
      baseTooltip = `<div>איכות לוויין: ${satText}</div>` + baseTooltip;
    }

    let color: string;
    let muted: boolean;
    if (mode === 'main') {
      muted = mainFailed || s === null;
      color = muted ? SIGNAL_MUTED : s! <= lowCut ? SIGNAL_BAD : s! <= highCut ? SIGNAL_MID : SIGNAL_GOOD;
    } else if (mode === 'secondary') {
      const secFailed = isFailValue(rawValueAt(secConn, i));
      muted = secFailed;
      color = secFailed ? SIGNAL_MUTED : SECONDARY_GRAY;
    } else {
      const q = typeof satRaw === 'string' ? satRaw.trim().toLowerCase() : '';
      color = q === 'high' ? SIGNAL_GOOD : q === 'medium' ? SIGNAL_MID : q === 'low' ? SIGNAL_BAD : SIGNAL_MUTED;
      muted = color === SIGNAL_MUTED;
    }

    styles.set(i, { color, muted, tooltipHtml: baseTooltip });
  }

  return styles;
}

// Raw 0/1 column backing each sub-tab's own connection state (1 = fail).
// This is deliberately the boolean connection column, not `sat quality`
// (which only says how good an already-live sat link is).
const COMMS_RAW_CONN_COLUMN: Record<CommsSubTab, string> = {
  main: 'main communication',
  secondary: 'secondary communication',
  sat: 'satelite communication',
};

/** Indices where the active channel itself was down (raw value 1). These
 * points render as a real gap in the trail - same treatment as a timestamp
 * gap - since the currently-viewed channel had no signal there. */
function buildCommsBlankSet(mode: CommsSubTab, validIdx: number[], flight: FlightDebriefBundle): Set<number> {
  const conn = findColumn(flight.raw.columnsByName, COMMS_RAW_CONN_COLUMN[mode]);
  const blank = new Set<number>();
  for (const i of validIdx) {
    if (isFailValue(rawValueAt(conn, i))) blank.add(i);
  }
  return blank;
}

type Props = {
  flight?: FlightDebriefBundle | null;
  /** When set, every dot on the map is colored by that comm channel's
   * signal/quality instead of flight-phase, with a tailored hover tooltip. */
  commsMode?: CommsSubTab | null;
};

export function StaticMapCanvas({ flight, commsMode = null }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const routeLayerRef = useRef<LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const { url, minZoom, maxZoom, maxNativeZoom } = resolveTileConfig();

    const map = new LeafletMap(containerRef.current, {
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      minZoom,
      maxZoom,
      worldCopyJump: true,
      zoomControl: true,
      attributionControl: false,
      // No canvas renderer here (unlike the live-playback maps): this map only ever
      // draws a few dozen phase segments, and Leaflet's canvas renderer can fire a
      // queued rAF redraw against a torn-down context when this map unmounts right as
      // another StaticMapCanvas mounts (search screen -> debrief view). SVG avoids it.
    });
    map.getContainer().style.background = '#10171f';

    if (url) {
      new TileLayer(url, {
        minZoom, maxZoom, maxNativeZoom,
        attribution: '', errorTileUrl: BLANK_TILE, crossOrigin: false, noWrap: false,
      }).addTo(map);
    }

    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    routeLayerRef.current?.remove();
    routeLayerRef.current = null;

    if (!flight) return;
    const { lat, lon, timeSec } = flight.raw;
    // Real reported flight-mode segments (dynamically colored by the backend)
    // take priority over the guessed climb/cruise/descent phases when present.
    // In comms mode, the whole route is treated as one segment - color comes
    // from the per-point comms style instead of flight phase.
    const modeSegments = flight.stats.flightModeSegments;
    const segments = commsMode
      ? [{ startIdx: 0, endIdx: lat.length - 1, color: '' }]
      : modeSegments && modeSegments.length > 0
        ? modeSegments.map((s) => ({ startIdx: s.startIdx, endIdx: s.endIdx, color: s.colorHex }))
        : flight.stats.flightPhases.map((s) => ({ startIdx: s.startIdx, endIdx: s.endIdx, color: PHASE_COLORS[s.phase] }));
    const validIdx: number[] = [];
    for (let i = 0; i < lat.length; i++) {
      if (Number.isFinite(lat[i]) && Number.isFinite(lon[i])) validIdx.push(i);
    }
    if (validIdx.length === 0) return;

    const commsDotStyles = commsMode ? buildCommsDotStyles(commsMode, validIdx, flight) : null;
    // Points where the currently-viewed channel itself was down (raw value 1)
    // are dropped from the rendered trail entirely - real lat/lon exists, but
    // showing a dot/line there would misrepresent that channel as having data.
    const commsBlankIdx = commsMode ? buildCommsBlankSet(commsMode, validIdx, flight) : null;
    const renderIdx = commsBlankIdx ? validIdx.filter((i) => !commsBlankIdx.has(i)) : validIdx;
    const posInValidIdx = new Map<number, number>();
    validIdx.forEach((idx, pos) => posInValidIdx.set(idx, pos));

    // Consecutive rendered samples whose timestamps jump by more than the
    // threshold, OR that have one or more comms-blanked samples removed
    // between them, are not a real flown path across that stretch: no line
    // is drawn across it, just a gap in the trail. Only a genuine timestamp
    // gap gets an explanatory tooltip on its bounding dots.
    const gapBreakAfter = new Set<number>();
    const gapDurationByIdx = new Map<number, number>();
    for (let k = 0; k < renderIdx.length - 1; k++) {
      const a = renderIdx[k];
      const b = renderIdx[k + 1];
      const adjacentInValidIdx = (posInValidIdx.get(b)! - posInValidIdx.get(a)!) === 1;
      const timeGap = timeSec[b] - timeSec[a] > TIME_GAP_THRESHOLD_SEC;
      if (!adjacentInValidIdx || timeGap) {
        gapBreakAfter.add(a);
        if (timeGap) {
          const dur = timeSec[b] - timeSec[a];
          gapDurationByIdx.set(a, dur);
          gapDurationByIdx.set(b, dur);
        }
      }
    }

    const group = new LayerGroup().addTo(map);

    // Trail + one real dot per sample, placed at the exact reported lat/lon -
    // never interpolated or decoratively spaced. Each segment's own points
    // are further split into separate connecting lines at every gap
    // boundary, so the line itself never bridges a stretch with no real
    // data (only the dots either side of a gap render).
    for (const seg of segments) {
      const segIdx = renderIdx.filter((i) => i >= seg.startIdx && i <= seg.endIdx);
      if (segIdx.length === 0) continue;
      let runStart = 0;
      for (let k = 0; k < segIdx.length; k++) {
        if (gapBreakAfter.has(segIdx[k]) || k === segIdx.length - 1) {
          const run = segIdx.slice(runStart, k + 1);
          if (run.length >= 2) {
            const pts = run.map((i): [number, number] => [lat[i], lon[i]]);
            new Polyline(pts, {
              color: commsMode ? '#3a4a60' : seg.color, weight: commsMode ? 1.5 : 2.5, opacity: 0.85, lineCap: 'round', interactive: false,
            }).addTo(group);
          }
          runStart = k + 1;
        }
      }
      for (const i of segIdx) {
        const gapDuration = gapDurationByIdx.get(i);
        const commsStyle = commsDotStyles?.get(i);
        const color = commsStyle ? commsStyle.color : seg.color;
        const dot = new CircleMarker([lat[i], lon[i]], {
          radius: commsStyle?.muted ? 1.8 : 2.5, weight: 0, color, fillColor: color, fillOpacity: commsStyle?.muted ? 0.6 : 1,
          interactive: gapDuration !== undefined || !!commsStyle?.tooltipHtml,
        }).addTo(group);
        if (gapDuration !== undefined) {
          dot.bindTooltip(`אין נתונים במשך ${formatGapDuration(gapDuration)}`, { sticky: true });
        } else if (commsStyle?.tooltipHtml) {
          dot.bindTooltip(commsStyle.tooltipHtml, { sticky: true, direction: 'top' });
        }
      }
    }

    const allPts = validIdx.map((i): [number, number] => [lat[i], lon[i]]);
    new CircleMarker(allPts[0], {
      radius: 6, color: '#ffffff', weight: 2, fillColor: '#2ecc71', fillOpacity: 1,
    }).addTo(group);
    new CircleMarker(allPts[allPts.length - 1], {
      radius: 6, color: '#ffffff', weight: 2, fillColor: '#e74c3c', fillOpacity: 1,
    }).addTo(group);

    routeLayerRef.current = group;

    const bounds = new LatLngBounds(allPts);
    // animate: false — an animated fitBounds can still be mid-transition when this view
    // unmounts (e.g. clicking "back" right after selecting a flight), and Leaflet's
    // zoom-transition-end callback then fires against an already torn-down map.
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [48, 48], animate: false });
  }, [flight, commsMode]);

  return (
    <div className="map-root">
      <div ref={containerRef} className="map-container" />
    </div>
  );
}
