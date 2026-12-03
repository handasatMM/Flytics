import { Control, DomEvent, DomUtil, LayerGroup, Polyline, CircleMarker, Tooltip } from 'leaflet';
import type { LatLng, LeafletMouseEvent, Map as LeafletMap } from 'leaflet';

/**
 * A distance ruler for the debrief map. The ruler button turns measuring on;
 * each click adds a point, every leg shows its own length and the last point
 * the total, in km. A double click or Esc ends the measurement (it stays on
 * the map), the ✕ button clears it, and the ruler button again turns it off.
 *
 * While measuring, map clicks belong to the ruler — see isRulerActive, which
 * the map's own click-to-select-time checks first.
 */

const COLOR = '#facc15';
const active = new WeakSet<LeafletMap>();

export function isRulerActive(map: LeafletMap): boolean {
  return active.has(map);
}

function formatKm(meters: number): string {
  const km = meters / 1000;
  return `${km < 10 ? km.toFixed(2) : km.toFixed(1)} ק"מ`;
}

const RULER_ICON = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
<path d="M1.5 11.5l10-10 3 3-10 10z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>
<path d="M4.5 8.5l1.2 1.2M6.5 6.5l1.8 1.8M8.5 4.5l1.2 1.2M10.5 2.5l1.8 1.8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>
</svg>`;

export function attachMapRuler(map: LeafletMap): () => void {
  const layer = new LayerGroup().addTo(map);
  const preview = new LayerGroup().addTo(map);
  let points: LatLng[] = [];
  let measuring = false;

  const container = DomUtil.create('div', 'leaflet-bar map-ruler-control');
  const toggleBtn = DomUtil.create('a', 'map-ruler-btn', container) as HTMLAnchorElement;
  toggleBtn.href = '#';
  toggleBtn.title = 'מדידת מרחק';
  toggleBtn.innerHTML = RULER_ICON;
  const clearBtn = DomUtil.create('a', 'map-ruler-btn map-ruler-clear', container) as HTMLAnchorElement;
  clearBtn.href = '#';
  clearBtn.title = 'ניקוי המדידה';
  clearBtn.textContent = '✕';
  clearBtn.style.display = 'none';
  DomEvent.disableClickPropagation(container);
  DomEvent.disableScrollPropagation(container);

  const total = () => points.reduce((sum, p, i) => (i === 0 ? 0 : sum + map.distance(points[i - 1], p)), 0);

  const redraw = () => {
    layer.clearLayers();
    if (points.length >= 2) {
      new Polyline(points, { color: COLOR, weight: 3, dashArray: '6 6', interactive: false }).addTo(layer);
    }
    points.forEach((p, i) => {
      const dot = new CircleMarker(p, {
        radius: 4, color: '#111827', weight: 1.5, fillColor: COLOR, fillOpacity: 1, interactive: false,
      }).addTo(layer);
      if (i > 0) {
        const a = points[i - 1];
        new Tooltip({ permanent: true, direction: 'center', className: 'map-ruler-leg', interactive: false })
          .setLatLng([(a.lat + p.lat) / 2, (a.lng + p.lng) / 2])
          .setContent(formatKm(map.distance(a, p)))
          .addTo(layer);
      }
      if (i === points.length - 1 && points.length >= 2) {
        dot.bindTooltip(`סה"כ ${formatKm(total())}`, {
          permanent: true, direction: 'top', offset: [0, -6], className: 'map-ruler-total',
        }).openTooltip();
      }
    });
    clearBtn.style.display = points.length > 0 ? '' : 'none';
  };

  const onMove = (e: LeafletMouseEvent) => {
    preview.clearLayers();
    const last = points[points.length - 1];
    if (!measuring || !last) return;
    new Polyline([last, e.latlng], { color: COLOR, weight: 2, opacity: 0.7, dashArray: '4 6', interactive: false })
      .addTo(preview);
    new Tooltip({ permanent: true, direction: 'right', offset: [12, 0], className: 'map-ruler-leg', interactive: false })
      .setLatLng(e.latlng)
      .setContent(`${formatKm(map.distance(last, e.latlng))} · סה"כ ${formatKm(total() + map.distance(last, e.latlng))}`)
      .addTo(preview);
  };

  const onClick = (e: LeafletMouseEvent) => {
    if (!measuring) return;
    const last = points[points.length - 1];
    // The two clicks of a double click land on the same spot; keep one.
    if (last && map.latLngToContainerPoint(last).distanceTo(e.containerPoint) < 3) return;
    points.push(e.latlng);
    redraw();
  };

  const finish = () => {
    if (!measuring) return;
    measuring = false;
    active.delete(map);
    preview.clearLayers();
    map.doubleClickZoom.enable();
    map.getContainer().classList.remove('map-ruler-measuring');
    toggleBtn.classList.remove('active');
  };

  const start = () => {
    measuring = true;
    active.add(map);
    points = [];
    redraw();
    map.doubleClickZoom.disable();
    map.getContainer().classList.add('map-ruler-measuring');
    toggleBtn.classList.add('active');
  };

  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') finish(); };

  DomEvent.on(toggleBtn, 'click', (e) => {
    DomEvent.preventDefault(e);
    if (measuring) finish(); else start();
  });
  DomEvent.on(clearBtn, 'click', (e) => {
    DomEvent.preventDefault(e);
    points = [];
    preview.clearLayers();
    redraw();
  });

  map.on('click', onClick);
  map.on('dblclick', finish);
  map.on('mousemove', onMove);
  document.addEventListener('keydown', onKey);

  const control = new Control({ position: 'topleft' });
  control.onAdd = () => container;
  control.addTo(map);

  return () => {
    finish();
    document.removeEventListener('keydown', onKey);
    map.off('click', onClick);
    map.off('dblclick', finish);
    map.off('mousemove', onMove);
    control.remove();
    layer.remove();
    preview.remove();
  };
}
