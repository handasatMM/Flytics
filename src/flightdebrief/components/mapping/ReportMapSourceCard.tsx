import { useCallback, useEffect, useState } from 'react';
import { fetchReportMapSource, saveReportMapSource } from '../../lib/api';
import { fetchMapConfig } from '../../../lib/mapConfig';

/** Matches the literal label every MapCanvas passes attachConfiguredMapLayers
 * for its offline tiles (see StaticMapCanvas.tsx / the satcom + supernova
 * MapCanvas components) — the sentinel value this card saves for "offline"
 * has to be the same string the PDF export compares against. */
const OFFLINE_SOURCE = 'offline';
const OFFLINE_LABEL = 'מפה פשוטה (טעונה מראש)';

/**
 * Which basemap the flight-debrief PDF report uses — independent of whatever
 * an operator happens to have toggled in the on-screen layer switcher at the
 * moment they click "download PDF". Offline tiles by default; any configured
 * WMS *base* layer (see FLYTICS_WMS_LAYERS_JSON) can be picked instead once
 * one exists. Overlays are not offered here — they aren't a basemap, they
 * draw on top of one.
 */
export function ReportMapSourceCard() {
  const [source, setSource] = useState(OFFLINE_SOURCE);
  const [baseLayerNames, setBaseLayerNames] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    Promise.all([fetchReportMapSource(), fetchMapConfig()])
      .then(([savedSource, cfg]) => {
        setSource(savedSource);
        setBaseLayerNames(cfg.layers.filter((l) => l.role === 'base').map((l) => l.name));
        setLoaded(true);
      })
      .catch((e) => { setError(e instanceof Error ? e.message : String(e)); setLoaded(true); });
  }, []);

  const handleSave = useCallback(async () => {
    setBusy(true); setError(null); setSaved(false);
    try {
      setSource(await saveReportMapSource(source));
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [source]);

  return (
    <div className="db-card">
      <label className="db-field">
        <span className="db-label">
          מפת רקע לדוח
          <span className="db-hint"> · חלה רק על ה-PDF המודפס, ללא קשר למפה שמוצגת כרגע על המסך.</span>
        </span>
        <select
          className="db-input"
          value={source}
          disabled={!loaded}
          onChange={(e) => { setSource(e.target.value); setSaved(false); }}
        >
          <option value={OFFLINE_SOURCE}>{OFFLINE_LABEL}</option>
          {baseLayerNames.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        {loaded && baseLayerNames.length === 0 && (
          <span className="db-hint">לא הוגדרו שכבות מפה נוספות (FLYTICS_WMS_LAYERS_JSON) — האפשרות היחידה היא המפה הלא מקוונת.</span>
        )}
      </label>

      {error && <div className="dc-error">{error}</div>}
      {saved && !error && <div className="db-ok">ההגדרה נשמרה.</div>}

      <div className="dc-actions">
        <button type="button" className="dc-btn dc-btn-primary" onClick={handleSave} disabled={busy || !loaded}>
          {busy ? 'שומר…' : 'שמור הגדרות'}
        </button>
      </div>
    </div>
  );
}
