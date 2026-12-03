import {
  Map as LeafletMap, TileLayer, LatLngBounds, Polyline, CircleMarker, LayerGroup,
} from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import type { FlightDebriefBundle, FlightDebriefColumnEntry } from '../../lib/apiTypes';
import { PHASE_COLORS } from '../../lib/flightPhases';
import {
  QUALITY_GOOD, QUALITY_MID, QUALITY_BAD, QUALITY_UNKNOWN, LINK_DEAD,
  SAT_CRITICAL, SAT_CRITICAL_RADIUS, SAT_CRITICAL_RING, SAT_CRITICAL_RING_WEIGHT,
  ROUTE_START, ROUTE_END, ROUTE_ENDPOINT_RADIUS, ROUTE_ENDPOINT_WEIGHT, ROUTE_ENDPOINT_CORE,
} from '../../lib/palette';
import { columnForRole } from '../../lib/columnLookup';
import type { CommsSubTab } from '../debrief/CommsTab';
import type { EventLogRow } from '../../lib/eventLog';
import { attachConfiguredMapLayers, type MapLayerHandle } from '../../../lib/mapWmsLayer';
import { attachMapRuler, isRulerActive } from './mapRuler';

/** The personal dashboard's time window greys the route outside it: drawn
 * over the coloured route, in its own pane so it never takes the mouse. */
const RANGE_MASK_PANE = 'debriefRangeMask';
/** Above the mask: the part inside the window, redrawn in its own colours so
 * a route that passes the same place twice is not hidden by the grey of the
 * other pass. */
const RANGE_ON_PANE = 'debriefRangeOn';
const RANGE_MASK_COLOR = '#3b4350';
const RANGE_MASK_WEIGHT = 6;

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

export function resolveTileConfig(): { url: string | null; minZoom: number; maxZoom: number; maxNativeZoom?: number } {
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

// Hoverable dots drawn per flight-phase/mode segment. Beyond this the markers
// are visually indistinguishable but each still costs a Leaflet layer.
const MAX_DOTS_PER_SEGMENT = 1500;

// A gap this long between two consecutive rows means the aircraft simply
// wasn't sending data - the row-to-row distance on the map is not a real
// flown path, so it must never render as a normal continuous trail.
const TIME_GAP_THRESHOLD_SEC = 3 * 60;

// Dark grey rather than literal black - the map background (#10171f) is
// already near-black, so true #000000 would be almost invisible against it.
const TIME_GAP_LINE_COLOR = LINK_DEAD;

// The gap connector is drawn 2.5px wide, which is far too thin to hover on
// purpose. An invisible line of this weight is laid over the same two points
// to carry the tooltip, so the whole stretch answers the pointer rather than
// only the dots at either end of it.
const TIME_GAP_HIT_WEIGHT = 16;

// ---- Selected event-log marker ----

const EVENT_MARKER_COLOR = '#ff0000';
/** Big and unmistakable - this marks exactly where a chosen event happened,
 * distinct from every other dot on the map (2.5-6px elsewhere). */
const EVENT_MARKER_RADIUS = 11;
/** Panning to an event shouldn't zoom OUT if the operator is already closer
 * than this, but a flight fit to its full route (zoom 6-8 on a long flight)
 * is too far out to make a single point meaningful - this is the floor. */
const EVENT_PAN_MIN_ZOOM = 12;

// ---- Personal dashboard click-to-filter marker ----

// chartTheme.ts's SELECTION_COLOR. The matching line on the graphs is a white
// hairline rather than this blue - it has to sit quietly among the plotted
// series - but on the map the marker is a dot on a photographic basemap, where
// white would simply disappear.
const SELECTION_MARKER_COLOR = '#38bdf8';
const SELECTION_MARKER_RADIUS = 9;

function formatGapDuration(sec: number): string {
  const totalMin = Math.round(sec / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h} שעות ${m} דקות` : `${m} דקות`;
}

// ---- Communications-mode dot coloring ----

// See lib/palette.ts for why these four families are what they are, and for the
// measured separations between them.
const SIGNAL_GOOD = QUALITY_GOOD;
const SIGNAL_MID = QUALITY_MID;
const SIGNAL_BAD = QUALITY_BAD;
const SIGNAL_MUTED = QUALITY_UNKNOWN;
// Was '#8fa3ba' — too close to the map's own dark palette to read at a glance.
const SECONDARY_GRAY = '#22d3ee';
// More intense than SIGNAL_BAD — but only ΔE 8.9 from it under normal vision,
// which is not enough on its own: two reds a few steps apart are genuinely hard
// to separate. The dot is therefore also drawn larger and with a white ring
// (see the marker loop below), so "too few satellites" reads as a different
// CLASS of alert rather than a slightly different shade of the same one.
const SAT_COUNT_CRITICAL_THRESHOLD = 4;

/** channel3Quality is always a normalized 0/50/100 number by the time it
 * reaches here (see _quality_column in parse_flights_from_csv.py — text
 * "High"/"Medium"/"Low" and a signed -50/0/50 source are both converted to
 * this same 0-100 scale server-side), so it's bucketed the same way any
 * other quality percentage is, just with wide margins around the exact
 * three expected values rather than tight equality checks. */
function satQualityColor(q: number | null): { color: string; muted: boolean; label: string | null } {
  if (q === null) return { color: SIGNAL_MUTED, muted: true, label: null };
  if (q <= 25) return { color: SIGNAL_BAD, muted: false, label: 'נמוכה' };
  if (q <= 75) return { color: SIGNAL_MID, muted: false, label: 'בינונית' };
  return { color: SIGNAL_GOOD, muted: false, label: 'גבוהה' };
}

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
      <path d="M8 1 L11.5 9 L8 6.8 L4.5 9 Z" fill="#1e293b"/>
    </svg>
  </div>`;
}

type DotStyle = { color: string; muted: boolean; tooltipHtml: string | null; satCritical?: boolean };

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
  const { columnsByName, altitudeSeries, altitude: legacyAltitude } = flight.raw;
  // `altitude` is the legacy single field — when a source maps both it AND a
  // GPS altitude, `altitude` can be left holding a near-flat barometric or
  // ground-reference reading (this was showing "1 ft" for every point) while
  // the real data lands in `altitudeSeries` instead. Same fix already
  // applied on the backend (see primary_altitude() in
  // raw_columns_assembly.py) and in ProfileChartPanel.tsx: prefer the first
  // altitude series, which is GPS-first (GPS is the app-wide authoritative
  // height indicator), and only fall back to the legacy field when no series
  // exists at all.
  const altitude = altitudeSeries[0]?.values ?? legacyAltitude;
  const styles = new Map<number, DotStyle>();

  // Resolved through the configured role mapping, NOT by literal header name.
  // These were the sample schema's own English names; against any other source
  // every lookup missed, so the comms map drew every point in the muted colour
  // and the tab looked empty.
  const mainConn = columnForRole(flight, 'link1Loss');
  const strength = columnForRole(flight, 'channel1Quality');
  const secConn = columnForRole(flight, 'link2Loss');
  const satQuality = columnForRole(flight, 'channel3Quality');
  const satellites = columnForRole(flight, 'gpsSatellites');
  const upperAngle = columnForRole(flight, 'antennaAngleUpper');
  const underAngle = columnForRole(flight, 'antennaAngleLower');
  const onCol = columnForRole(flight, COMMS_ON_ROLE[mode]);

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
    const satQ = satQualityColor(numericValueAt(satQuality, i));
    const satCount = numericValueAt(satellites, i);

    let baseTooltip = `
      <div>עוצמת קליטה ראשית: ${s !== null ? s.toFixed(1) : '—'}</div>
      <div>גובה: ${Number.isFinite(alt) ? alt.toFixed(0) + ' ft' : '—'}</div>
      ${angleRowHtml('זווית אנטנה עליונה', numericValueAt(upperAngle, i))}
      ${angleRowHtml('זווית אנטנה תחתונה', numericValueAt(underAngle, i))}
    `;
    if (mode === 'sat') {
      baseTooltip = `
        <div>איכות לוויין: ${satQ.label ?? '—'}</div>
        <div>מספר לוויינים: ${satCount !== null ? satCount.toFixed(0) : '—'}</div>
      ` + baseTooltip;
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
      color = satQ.color;
      muted = satQ.muted;
    }

    // A channel switched off deliberately is not a fault, so it greys out
    // rather than colouring as bad quality. The tooltip still says so.
    const off = isKnownOff(onCol, i);
    if (off) {
      color = SIGNAL_MUTED;
      muted = true;
      baseTooltip = `<div>הערוץ כבוי</div>` + baseTooltip;
    }

    // Too few satellites wins over EVERYTHING above, including a channel that
    // is switched off. Satellite count is a navigation fact, not a link fact:
    // whether the satellite comms channel happens to be powered has no bearing
    // on a 2-satellite fix being dangerous. This used to lose to the "off"
    // branch, so a point reporting 2 satellites rendered in the same neutral
    // grey as "nothing to report" — the one state that most needed to shout.
    //
    // It is also NOT the same red as poor link quality: that red means the
    // link was bad, this one means the aircraft may not know where it is. The
    // two measure ΔE 8.9 apart under normal vision, which is not enough to
    // tell apart, so the marker is drawn larger and ringed as well (see the
    // dot loop) — the shape, not the hue, is what separates them.
    let satCritical = false;
    if (mode === 'sat' && satCount !== null && satCount < SAT_COUNT_CRITICAL_THRESHOLD) {
      color = SAT_CRITICAL;
      muted = false;
      satCritical = true;
    }

    styles.set(i, { color, muted, tooltipHtml: baseTooltip, satCritical });
  }

  return styles;
}

// Raw 0/1 column backing each sub-tab's own connection state (1 = fail).
// This is deliberately the boolean connection column, not `sat quality`
// (which only says how good an already-live sat link is).
const COMMS_CONN_ROLE: Record<CommsSubTab, string> = {
  main: 'link1Loss',
  secondary: 'link2Loss',
  sat: 'satLinkLoss',
};

// Whether the channel was even switched on at that sample (see comms_stats.py
// for the same on/off-aware fix on the "איכות הקשר" percentage). The loss
// flag above reads "1" during a deliberate OFF period too — without this, a
// point where the channel was simply off is indistinguishable from one where
// it genuinely failed, both on the map and in the quality stat.
const COMMS_ON_ROLE: Record<CommsSubTab, string> = {
  main: 'mainCommOn',
  secondary: 'secondaryCommOn',
  sat: 'satCommOn',
};

/** True only when an "on" column is actually mapped AND says this sample was
 * off — distinguishing "known off" from "no on/off signal available", which
 * must fall through to the old loss-flag-only behavior unchanged. */
function isKnownOff(onCol: FlightDebriefColumnEntry | null, i: number): boolean {
  if (!onCol) return false;
  const raw = rawValueAt(onCol, i);
  if (raw === null) return false;
  const s = typeof raw === 'number' ? String(raw) : raw.trim().toLowerCase();
  if (s === '') return false;
  return !(s === '1' || s === 'true');
}

/** Per-sample dot colour for a comms sub-tab.
 *
 * Exported so the PDF draws the same colours the user was just looking at,
 * derived from the same thresholds rather than a second copy of the rules —
 * a duplicate would drift the moment either side changed. */
export function buildCommsDotColors(
  mode: CommsSubTab, validIdx: number[], flight: FlightDebriefBundle,
): Map<number, { color: string; muted: boolean }> {
  const out = new Map<number, { color: string; muted: boolean }>();
  for (const [i, style] of buildCommsDotStyles(mode, validIdx, flight)) {
    out.set(i, { color: style.color, muted: style.muted });
  }
  return out;
}

/** The route's colour segments: the reported flight-mode segments when the
 * source provides them, otherwise the derived climb/cruise/descent phases.
 * Shared with the PDF export for the same reason as the dot colours above. */
export function buildRouteSegments(
  flight: FlightDebriefBundle,
): { startIdx: number; endIdx: number; color: string }[] {
  const modeSegments = flight.stats.flightModeSegments;
  if (modeSegments && modeSegments.length > 0) {
    return modeSegments.map((s) => ({ startIdx: s.startIdx, endIdx: s.endIdx, color: s.colorHex }));
  }
  if (flight.stats.flightPhases.length > 0) {
    return flight.stats.flightPhases.map(
      (s) => ({ startIdx: s.startIdx, endIdx: s.endIdx, color: PHASE_COLORS[s.phase] }),
    );
  }
  // No phase information at all still means a flight that was flown. The
  // segments drive the polyline itself, not just its colouring, so returning
  // an empty list here drew NO TRAIL — only the start and end markers, on a
  // correctly-positioned map, which reads as "the aircraft did not move"
  // rather than as "the colouring is unavailable". One segment over the whole
  // route is the honest fallback.
  const lastIdx = Math.max(0, flight.raw.lat.length - 1);
  return [{ startIdx: 0, endIdx: lastIdx, color: PHASE_COLORS[1] }];
}

/** Indices where the active channel itself was down (raw value 1). These
 * points render as a real gap in the trail - same treatment as a timestamp
 * gap - since the currently-viewed channel had no signal there. */
export function buildCommsBlankSet(mode: CommsSubTab, validIdx: number[], flight: FlightDebriefBundle): Set<number> {
  const conn = columnForRole(flight, COMMS_CONN_ROLE[mode]);
  const on = columnForRole(flight, COMMS_ON_ROLE[mode]);
  const blank = new Set<number>();
  for (const i of validIdx) {
    // A deliberately-off point is a real GPS fix with nothing to say about
    // this channel — shown (see buildCommsDotStyles' muted-grey override
    // below), not treated as a gap the way a genuine failure is. Only blank
    // it when the channel was actually meant to be live.
    if (isFailValue(rawValueAt(conn, i)) && !isKnownOff(on, i)) blank.add(i);
  }
  return blank;
}

type Props = {
  flight?: FlightDebriefBundle | null;
  /** When set, every dot on the map is colored by that comm channel's
   * signal/quality instead of flight-phase, with a tailored hover tooltip. */
  commsMode?: CommsSubTab | null;
  /** The event-log row currently selected in EventLogTab, or null/undefined
   * for none. Draws a large red marker at its location (nearest valid fix by
   * timestamp) and pans the map there; a durationSec event also highlights
   * the trail across that time window. */
  selectedEvent?: EventLogRow | null;
  /** Hands the live Leaflet instance out (and `null` on unmount).
   * The PDF export needs it to project lat/lon to pixels so it can draw the
   * route onto its own capture — screenshotting Leaflet's SVG overlay was
   * unreliable and produced a wrong trail. `layers` is the matching handle
   * onto the configured basemaps, so the PDF export can temporarily force a
   * specific one (see mapWmsLayer.ts's MapLayerHandle). */
  onMapReady?: (map: LeafletMap | null, layers: MapLayerHandle | null) => void;
  /** The personal dashboard's selected instant (from clicking a graph or the
   * map itself) — draws a marker at that time's nearest fix. Null/undefined
   * draws nothing. */
  selectedTimeSec?: number | null;
  /** A flight-mode value picked in the "מצבי טיסה" legend, or null. The
   * stretches of route flown in that mode are drawn with a glow beneath them
   * so the mode's position in the flight is visible on the map, not only on
   * the bar. */
  highlightedMode?: number | null;
  /** When given, clicking anywhere on the map resolves to the geographically
   * nearest real fix and reports ITS timestamp — the map's half of the
   * personal dashboard's click-to-filter. Undefined leaves the map exactly as
   * inert to clicks as it always was (used on every tab but the dashboard). */
  onSelectTime?: (timeSec: number) => void;
  /** The personal dashboard's time window [startSec, endSec], or null. The
   * route outside it is drawn grey; null leaves the route as it is. */
  timeRangeSec?: readonly [number, number] | null;
};

export function StaticMapCanvas({
  flight, commsMode = null, selectedEvent = null, onMapReady, selectedTimeSec = null, onSelectTime,
  highlightedMode = null, timeRangeSec = null,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const routeLayerRef = useRef<LayerGroup | null>(null);
  const eventLayerRef = useRef<LayerGroup | null>(null);
  const selectionLayerRef = useRef<LayerGroup | null>(null);
  const rangeMaskLayerRef = useRef<LayerGroup | null>(null);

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

    const offlineLayer = url
      ? new TileLayer(url, {
        minZoom, maxZoom, maxNativeZoom,
        attribution: '', errorTileUrl: BLANK_TILE, crossOrigin: false, noWrap: false,
      }).addTo(map)
      : null;

    // The map itself is usable immediately — callers needing `map` (e.g. to
    // project lat/lon) shouldn't wait on the WMS config fetch. `layers`
    // follows a moment later once attachConfiguredMapLayers resolves; called
    // a second time rather than delaying the first so mapInstanceRef is
    // never stale for longer than it has to be.
    let cancelled = false;
    mapRef.current = map;
    const maskPane = map.createPane(RANGE_MASK_PANE);
    maskPane.style.zIndex = '450';
    maskPane.style.pointerEvents = 'none';
    const onPane = map.createPane(RANGE_ON_PANE);
    onPane.style.zIndex = '460';
    onPane.style.pointerEvents = 'none';
    const detachRuler = attachMapRuler(map);
    onMapReady?.(map, null);
    attachConfiguredMapLayers(map, offlineLayer, 'מפה פשוטה').then((layers) => {
      if (!cancelled) onMapReady?.(map, layers);
    });

    return () => {
      cancelled = true;
      detachRuler();
      onMapReady?.(null, null);
      map.remove();
      mapRef.current = null;
    };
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
    const segments = commsMode
      ? [{ startIdx: 0, endIdx: lat.length - 1, color: '' }]
      : buildRouteSegments(flight);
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
    // between them, are not a real flown path across that stretch: the normal
    // colored trail never bridges it. A genuine timestamp gap (not a
    // comms-blank one - that's a different, deliberate omission) instead gets
    // its own short straight-line connector in a dedicated gap color, drawn
    // separately below, plus an explanatory tooltip on its bounding dots.
    const gapBreakAfter = new Set<number>();
    const gapDurationByIdx = new Map<number, number>();
    const timeGapPairs: [number, number][] = [];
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
          timeGapPairs.push([a, b]);
        }
      }
    }

    const group = new LayerGroup().addTo(map);

    // Trail + one real dot per sample, placed at the exact reported lat/lon -
    // never interpolated or decoratively spaced. Each segment's own points
    // are further split into separate connecting lines at every gap
    // boundary, so the line itself never bridges a stretch with no real
    // data (only the dots either side of a gap render).
    // Which index ranges belong to the highlighted mode. Resolved from the
    // backend's own mode segments rather than re-derived here, so the glow
    // covers exactly the stretches the legend and the bar are describing.
    const glowRanges = highlightedMode === null || commsMode
      ? []
      : (flight.stats.flightModeSegments ?? [])
          .filter((m) => m.value === highlightedMode)
          .map((m) => ({ startIdx: m.startIdx, endIdx: m.endIdx }));
    const inGlow = (i: number) => glowRanges.some((r) => i >= r.startIdx && i <= r.endIdx);

    for (const seg of segments) {
      const segIdx = renderIdx.filter((i) => i >= seg.startIdx && i <= seg.endIdx);
      if (segIdx.length === 0) continue;
      let runStart = 0;
      for (let k = 0; k < segIdx.length; k++) {
        if (gapBreakAfter.has(segIdx[k]) || k === segIdx.length - 1) {
          const run = segIdx.slice(runStart, k + 1);
          if (run.length >= 2) {
            const pts = run.map((i): [number, number] => [lat[i], lon[i]]);
            const lit = glowRanges.length > 0 && inGlow(run[0]);
            if (lit) {
              // Two wide, faint strokes under the trail rather than one: the
              // outer one spreads the halo, the inner one keeps it bright
              // next to the line, which is what reads as a glow rather than
              // as a second thicker route.
              for (const [weight, opacity] of [[16, 0.18], [9, 0.3]] as const) {
                new Polyline(pts, {
                  color: seg.color, weight, opacity,
                  lineCap: 'round', lineJoin: 'round', interactive: false,
                }).addTo(group);
              }
            }
            new Polyline(pts, {
              color: commsMode ? '#3a4a60' : seg.color,
              weight: commsMode ? 1.5 : lit ? 4 : 2.5,
              // Everything that is NOT the chosen mode recedes, so the glow
              // is a contrast and not just an addition.
              opacity: glowRanges.length > 0 && !lit ? 0.3 : 0.85,
              lineCap: 'round',
              interactive: false,
            }).addTo(group);
          }
          runStart = k + 1;
        }
      }
      // One Leaflet layer per sample is what made a long flight's map crawl:
      // a 50,000-row flight created 50,000 interactive CircleMarkers, each with
      // its own DOM node and event handlers, and every pan or zoom had to
      // touch all of them. The trail itself stays at full resolution — it is a
      // handful of Polylines and costs nothing — so the flown path is still
      // drawn from every real fix; only the hoverable dots are thinned.
      //
      // Dots that carry meaning are kept regardless of the stride: the samples
      // either side of a data gap, and (in comms mode) any point whose colour
      // differs from its neighbour, so a brief signal drop is never thinned
      // away. At these densities the dots overlap into a solid line anyway.
      const dotStride = Math.max(1, Math.ceil(segIdx.length / MAX_DOTS_PER_SEGMENT));
      for (let k = 0; k < segIdx.length; k++) {
        const i = segIdx[k];
        const gapDuration = gapDurationByIdx.get(i);
        const commsStyle = commsDotStyles?.get(i);
        if (dotStride > 1) {
          const prevStyle = k > 0 ? commsDotStyles?.get(segIdx[k - 1]) : undefined;
          const colourChanged = !!commsStyle && !!prevStyle && commsStyle.color !== prevStyle.color;
          const isEdge = k === 0 || k === segIdx.length - 1;
          const keep = k % dotStride === 0 || gapDuration !== undefined || colourChanged || isEdge;
          if (!keep) continue;
        }
        const color = commsStyle ? commsStyle.color : seg.color;
        // A low-satellite fix is drawn as a larger ringed dot, not merely a
        // redder one: it has to out-rank "poor link quality", and hue alone
        // cannot carry that between two reds. The ring also keeps it readable
        // on a light basemap, where a bare red dot can sink into the terrain.
        const critical = commsStyle?.satCritical === true;
        const dot = new CircleMarker([lat[i], lon[i]], {
          radius: critical ? SAT_CRITICAL_RADIUS : commsStyle?.muted ? 1.8 : 2.5,
          weight: critical ? SAT_CRITICAL_RING_WEIGHT : 0,
          color: critical ? SAT_CRITICAL_RING : color,
          fillColor: color,
          fillOpacity: commsStyle?.muted ? 0.6 : 1,
          interactive: gapDuration !== undefined || !!commsStyle?.tooltipHtml,
        }).addTo(group);
        if (gapDuration !== undefined) {
          dot.bindTooltip(`אין נתונים במשך ${formatGapDuration(gapDuration)}`, { sticky: true });
        } else if (commsStyle?.tooltipHtml) {
          // `direction: 'top'` was fighting `sticky: true` — that combination
          // is meant for a tooltip anchored to a fixed point, and Leaflet's
          // offset math for it doesn't apply cleanly to one that's supposed
          // to follow the cursor, which is what made it sit visibly left of
          // the actual pointer. Leaving direction unset lets Leaflet pick
          // sticky-appropriate positioning on its own.
          dot.bindTooltip(commsStyle.tooltipHtml, { sticky: true });
        }
      }
    }

    // A genuine timestamp gap (>3min) gets its own straight connector in a
    // dedicated dark-grey color, instead of just a break in the trail - drawn
    // once per gap here, independent of the segment loop above, so it's never
    // duplicated or skipped at a flight-phase/mode boundary.
    for (const [a, b] of timeGapPairs) {
      const pts: [number, number][] = [[lat[a], lon[a]], [lat[b], lon[b]]];
      new Polyline(pts, {
        color: TIME_GAP_LINE_COLOR, weight: commsMode ? 1.5 : 2.5, opacity: 0.85, lineCap: 'round', interactive: false,
      }).addTo(group);
      // The explanation used to live only on the dots bounding the gap, so
      // hovering the stretch between them - the part that actually looks
      // wrong, and the part an operator reaches for - said nothing at all.
      // A wide, all-but-invisible line over the same two points gives the
      // whole connector a hit area without changing how it looks. Opacity is
      // a hair above zero rather than zero: an unpainted stroke is not
      // reliably hit-tested.
      new Polyline(pts, {
        color: TIME_GAP_LINE_COLOR, weight: TIME_GAP_HIT_WEIGHT, opacity: 0.01,
        lineCap: 'round', interactive: true,
      })
        .bindTooltip(`אין נתונים במשך ${formatGapDuration(timeSec[b] - timeSec[a])}`, { sticky: true })
        .addTo(group);
    }

    // Takeoff and landing are drawn as donuts — white core, coloured ring —
    // and not as coloured discs. These used to be `radius: 6, color: #ffffff,
    // weight: 2` with a green/red fill, which is character-for-character the
    // low-satellite alert's mark: on the satellite tab the landing marker and
    // a 2-satellite warning were the same disc in two indistinguishable reds.
    // Inverting figure and ground separates a place from a reading in a way
    // that holds up in greyscale and under colour blindness. See palette.ts.
    const allPts = validIdx.map((i): [number, number] => [lat[i], lon[i]]);
    const endpoint = (at: [number, number], ring: string) =>
      new CircleMarker(at, {
        radius: ROUTE_ENDPOINT_RADIUS,
        color: ring,
        weight: ROUTE_ENDPOINT_WEIGHT,
        fillColor: ROUTE_ENDPOINT_CORE,
        fillOpacity: 1,
      }).addTo(group);
    endpoint(allPts[0], ROUTE_START);
    endpoint(allPts[allPts.length - 1], ROUTE_END);

    routeLayerRef.current = group;

    const bounds = new LatLngBounds(allPts);
    // animate: false — an animated fitBounds can still be mid-transition when this view
    // unmounts (e.g. clicking "back" right after selecting a flight), and Leaflet's
    // zoom-transition-end callback then fires against an already torn-down map.
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [48, 48], animate: false });
    // highlightedMode belongs here: the route is drawn inside this effect, so
    // leaving it out meant picking a flight mode changed the prop, re-rendered
    // the component, and redrew nothing - the trail on screen was still the
    // one built on the previous pass.
  }, [flight, commsMode, highlightedMode]);

  // Selected event-log row: a big marker at its nearest valid fix by
  // timestamp, plus (for a durationSec event) the trail across that window
  // highlighted in the same colour. Kept in its own layer group, separate
  // from the route above, so selecting/deselecting an event never has to
  // rebuild the whole route.
  useEffect(() => {
    const map = mapRef.current;
    eventLayerRef.current?.remove();
    eventLayerRef.current = null;
    if (!map || !flight || !selectedEvent) return;

    const { lat, lon, timeSec } = flight.raw;
    const startT = selectedEvent.timeSec;
    const endT = selectedEvent.durationSec != null ? startT + selectedEvent.durationSec : startT;

    // Single pass: the nearest valid fix to the event's start time (the
    // marker location) and every valid fix whose own timestamp falls inside
    // the event's window (the highlighted trail, when it has a duration).
    let markerIdx: number | null = null;
    let bestDiff = Infinity;
    const rangeIdx: number[] = [];
    for (let i = 0; i < timeSec.length; i++) {
      if (!Number.isFinite(lat[i]) || !Number.isFinite(lon[i])) continue;
      const diff = Math.abs(timeSec[i] - startT);
      if (diff < bestDiff) { bestDiff = diff; markerIdx = i; }
      if (timeSec[i] >= startT && timeSec[i] <= endT) rangeIdx.push(i);
    }
    // No valid fix anywhere on this flight - nothing to place a marker at.
    if (markerIdx === null) return;

    const group = new LayerGroup().addTo(map);
    if (rangeIdx.length >= 2) {
      const pts = rangeIdx.map((i): [number, number] => [lat[i], lon[i]]);
      new Polyline(pts, {
        color: EVENT_MARKER_COLOR, weight: 4, opacity: 0.85, lineCap: 'round', interactive: false,
      }).addTo(group);
    }

    const markerLatLng: [number, number] = [lat[markerIdx], lon[markerIdx]];
    new CircleMarker(markerLatLng, {
      radius: EVENT_MARKER_RADIUS, color: '#ffffff', weight: 2, fillColor: EVENT_MARKER_COLOR, fillOpacity: 1,
    }).addTo(group).bindTooltip(selectedEvent.label, { direction: 'top', offset: [0, -EVENT_MARKER_RADIUS] });

    eventLayerRef.current = group;
    // Pans to it; only zooms IN, never out, so a marker on an already-close
    // view doesn't yank the operator back out to a fixed zoom level.
    map.setView(markerLatLng, Math.max(map.getZoom(), EVENT_PAN_MIN_ZOOM), { animate: true });
  }, [flight, selectedEvent]);

  // Personal dashboard click-to-filter, map half: clicking anywhere resolves
  // to the geographically nearest real fix (not the nearest to the click in
  // time — the operator is pointing at a place on the route) and reports
  // that fix's own timestamp. Most dots are non-interactive (see the perf
  // note above the route-drawing loop), so this listens on the map itself
  // rather than requiring a click to land exactly on a rendered dot.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flight || !onSelectTime) return;
    const { lat, lon, timeSec } = flight.raw;

    const handleClick = (e: { latlng: { distanceTo: (p: [number, number]) => number } }) => {
      // While the ruler is measuring, clicks are its points, not a time pick.
      if (isRulerActive(map)) return;
      let bestIdx = -1;
      let bestDist = Infinity;
      for (let i = 0; i < lat.length; i++) {
        if (!Number.isFinite(lat[i]) || !Number.isFinite(lon[i])) continue;
        const dist = e.latlng.distanceTo([lat[i], lon[i]]);
        if (dist < bestDist) { bestDist = dist; bestIdx = i; }
      }
      if (bestIdx >= 0) onSelectTime(timeSec[bestIdx]);
    };
    map.on('click', handleClick);
    return () => { map.off('click', handleClick); };
  }, [flight, onSelectTime]);

  // Personal dashboard click-to-filter, marker half: a marker at the fix
  // nearest the selected instant — same blue as the matching line drawn on
  // every dashboard graph. Deliberately does not pan/zoom on its own (unlike
  // the event marker above): this fires on every graph click too, and the
  // clicked point is generally already on screen.
  useEffect(() => {
    const map = mapRef.current;
    selectionLayerRef.current?.remove();
    selectionLayerRef.current = null;
    if (!map || !flight || selectedTimeSec === null) return;

    const { lat, lon, timeSec } = flight.raw;
    let markerIdx: number | null = null;
    let bestDiff = Infinity;
    for (let i = 0; i < timeSec.length; i++) {
      if (!Number.isFinite(lat[i]) || !Number.isFinite(lon[i])) continue;
      const diff = Math.abs(timeSec[i] - selectedTimeSec);
      if (diff < bestDiff) { bestDiff = diff; markerIdx = i; }
    }
    if (markerIdx === null) return;

    const group = new LayerGroup().addTo(map);
    new CircleMarker([lat[markerIdx], lon[markerIdx]], {
      radius: SELECTION_MARKER_RADIUS, color: '#ffffff', weight: 2,
      fillColor: SELECTION_MARKER_COLOR, fillOpacity: 1,
    }).addTo(group);
    selectionLayerRef.current = group;
  }, [flight, selectedTimeSec]);

  // The dashboard's time window: every stretch of route outside it is
  // overdrawn in grey. Its own layer, so moving the window (which happens on
  // every frame of a graph drag) never rebuilds the route itself.
  useEffect(() => {
    const map = mapRef.current;
    rangeMaskLayerRef.current?.remove();
    rangeMaskLayerRef.current = null;
    if (!map || !flight || !timeRangeSec) return;
    const { lat, lon, timeSec } = flight.raw;
    const [lo, hi] = timeRangeSec;
    const group = new LayerGroup().addTo(map);
    let run: [number, number][] = [];
    const flush = () => {
      if (run.length >= 2) {
        new Polyline(run, {
          pane: RANGE_MASK_PANE, color: RANGE_MASK_COLOR, weight: RANGE_MASK_WEIGHT,
          opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false,
        }).addTo(group);
      } else if (run.length === 1) {
        new CircleMarker(run[0], {
          pane: RANGE_MASK_PANE, radius: RANGE_MASK_WEIGHT / 2, weight: 0,
          fillColor: RANGE_MASK_COLOR, fillOpacity: 1, interactive: false,
        }).addTo(group);
      }
      run = [];
    };
    for (let i = 0; i < lat.length; i++) {
      const outside = timeSec[i] < lo || timeSec[i] > hi;
      if (outside && Number.isFinite(lat[i]) && Number.isFinite(lon[i])) run.push([lat[i], lon[i]]);
      else flush();
    }
    flush();

    // The window's own stretch, in the route's colours, over the grey. Cut
    // at data gaps and at colour changes, like the route itself.
    const colorAt = new Array<string>(lat.length);
    for (const seg of buildRouteSegments(flight)) {
      for (let i = seg.startIdx; i <= seg.endIdx && i < lat.length; i++) colorAt[i] = seg.color;
    }
    let on: [number, number][] = [];
    let onColor = '';
    let prevT = NaN;
    const flushOn = () => {
      if (on.length >= 2) {
        new Polyline(on, {
          pane: RANGE_ON_PANE, color: onColor || PHASE_COLORS[1], weight: 3,
          opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false,
        }).addTo(group);
      }
      on = [];
    };
    for (let i = 0; i < lat.length; i++) {
      const inside = timeSec[i] >= lo && timeSec[i] <= hi && Number.isFinite(lat[i]) && Number.isFinite(lon[i]);
      if (!inside) { flushOn(); prevT = NaN; continue; }
      const c = colorAt[i] ?? '';
      if (on.length > 0 && (c !== onColor || timeSec[i] - prevT > TIME_GAP_THRESHOLD_SEC)) {
        const last = on[on.length - 1];
        const gap = timeSec[i] - prevT > TIME_GAP_THRESHOLD_SEC;
        flushOn();
        // A colour change continues from the same point; a gap does not.
        if (!gap) on.push(last);
      }
      onColor = c;
      on.push([lat[i], lon[i]]);
      prevT = timeSec[i];
    }
    flushOn();
    rangeMaskLayerRef.current = group;
  }, [flight, timeRangeSec]);

  return (
    <div className="map-root">
      <div ref={containerRef} className="map-container" />
    </div>
  );
}
