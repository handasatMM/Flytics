import { useCallback, useEffect, useState } from 'react';
import { fetchTowers, saveTowers } from '../lib/towersApi';

/** A row being edited — every field is a free-text string so the user can
 * type a partial/invalid value mid-edit; parsed and validated only on save. */
type TowerRow = { key: number; number: string; name: string; lat: string; lon: string };

let nextKey = 1;
function emptyRow(): TowerRow {
  return { key: nextKey++, number: '', name: '', lat: '', lon: '' };
}

/**
 * A lat/lon field accepts either plain decimal degrees ("31.5") or
 * degrees,minutes,seconds written with commas instead of °'" symbols
 * ("44,33,22" = 44°33'22"), converted to decimal degrees for storage. DMS
 * is how coordinates are commonly written in this domain, and the admin
 * kept typing it into a form that only understood plain decimals.
 * Returns null when the input matches neither shape.
 */
function parseCoordinate(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  const dms = /^(-?\d+)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)$/.exec(s);
  if (dms) {
    const deg = Number(dms[1]);
    const min = Number(dms[2]);
    const sec = Number(dms[3]);
    const sign = deg < 0 ? -1 : 1;
    return sign * (Math.abs(deg) + min / 60 + sec / 3600);
  }
  return null;
}

/**
 * Admin-configured ground towers — entered once, reused every groundcom
 * session (unlike the flightdebrief column mapping, which is deliberately
 * per-upload). Shown on the groundcom map at all times, and matched against
 * a flight's GndStationCmd value (e.g. "Gnd2" -> tower number 2) to draw the
 * active link line and the 3D antenna-angle arrows.
 */
export function TowersCard() {
  const [rows, setRows] = useState<TowerRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetchTowers()
      .then((saved) => {
        setRows(saved.towers.map((t) => ({
          key: nextKey++, number: String(t.number), name: t.name, lat: String(t.lat), lon: String(t.lon),
        })));
        setLoaded(true);
      })
      .catch((e) => { setError(e instanceof Error ? e.message : String(e)); setLoaded(true); });
  }, []);

  const updateRow = (key: number, field: keyof Omit<TowerRow, 'key'>, value: string) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
    setSaved(false);
  };

  const removeRow = (key: number) => {
    setRows((prev) => prev.filter((r) => r.key !== key));
    setSaved(false);
  };

  const addRow = () => {
    setRows((prev) => [...prev, emptyRow()]);
    setSaved(false);
  };

  const handleSave = useCallback(async () => {
    setError(null);
    // Blank rows (never filled in after "הוסף מגדל") are dropped silently
    // rather than blocking the save on them.
    const nonEmpty = rows.filter((r) => r.number.trim() || r.name.trim() || r.lat.trim() || r.lon.trim());

    const parsed: { number: number; name: string; lat: number; lon: number }[] = [];
    const seen = new Set<number>();
    for (const r of nonEmpty) {
      const number = Number(r.number);
      const lat = parseCoordinate(r.lat);
      const lon = parseCoordinate(r.lon);
      if (!Number.isInteger(number)) { setError(`מספר מגדל לא תקין: "${r.number}"`); return; }
      if (!r.name.trim()) { setError(`מגדל ${r.number} חסר שם.`); return; }
      if (lat === null || lat < -90 || lat > 90) {
        setError(`קו רוחב לא תקין למגדל ${r.number} — הזן מספר עשרוני (31.5) או מעלות,דקות,שניות (31,30,0).`);
        return;
      }
      if (lon === null || lon < -180 || lon > 180) {
        setError(`קו אורך לא תקין למגדל ${r.number} — הזן מספר עשרוני (34.9) או מעלות,דקות,שניות (34,54,0).`);
        return;
      }
      if (seen.has(number)) { setError(`מספר מגדל ${number} מופיע יותר מפעם אחת.`); return; }
      seen.add(number);
      parsed.push({ number, name: r.name.trim(), lat, lon });
    }

    setBusy(true);
    try {
      const result = await saveTowers(parsed);
      setRows(result.towers.map((t) => ({
        key: nextKey++, number: String(t.number), name: t.name, lat: String(t.lat), lon: String(t.lon),
      })));
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [rows]);

  return (
    <div className="db-card">
      <p className="db-hint">
        רשימת תחנות הקרקע (מגדלים) המוצגות תמיד על המפה במודול "תקשורת קרקעית", ומותאמות לעמודת
        GndStationCmd בנתוני הגיחה (למשל "Gnd2" מתאים למספר מגדל 2).
        <br />
        קו רוחב/אורך: מספר עשרוני (31.5) או מעלות,דקות,שניות (31,30,0) — שתי הצורות מתקבלות.
      </p>

      <table className="cm-table">
        <thead>
          <tr>
            <th style={{ width: '14%' }}>מספר מגדל</th>
            <th style={{ width: '36%' }}>שם מגדל</th>
            <th style={{ width: '20%' }}>קו רוחב</th>
            <th style={{ width: '20%' }}>קו אורך</th>
            <th style={{ width: '10%' }} />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td><input className="db-input" dir="ltr" value={r.number} disabled={!loaded} onChange={(e) => updateRow(r.key, 'number', e.target.value)} /></td>
              <td><input className="db-input" dir="rtl" value={r.name} disabled={!loaded} onChange={(e) => updateRow(r.key, 'name', e.target.value)} /></td>
              <td><input className="db-input" dir="ltr" placeholder="31.5 או 31,30,0" value={r.lat} disabled={!loaded} onChange={(e) => updateRow(r.key, 'lat', e.target.value)} /></td>
              <td><input className="db-input" dir="ltr" placeholder="34.9 או 34,54,0" value={r.lon} disabled={!loaded} onChange={(e) => updateRow(r.key, 'lon', e.target.value)} /></td>
              <td><button type="button" className="dc-btn dc-btn-ghost" onClick={() => removeRow(r.key)} disabled={!loaded}>הסר</button></td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="dc-actions">
        <button type="button" className="dc-btn" onClick={addRow} disabled={!loaded}>הוסף מגדל</button>
      </div>

      {error && <div className="dc-error">{error}</div>}
      {saved && !error && <div className="db-ok">רשימת המגדלים נשמרה.</div>}

      <div className="dc-actions">
        <button type="button" className="dc-btn dc-btn-primary" onClick={handleSave} disabled={busy || !loaded}>
          {busy ? 'שומר…' : 'שמור מגדלים'}
        </button>
      </div>
    </div>
  );
}
