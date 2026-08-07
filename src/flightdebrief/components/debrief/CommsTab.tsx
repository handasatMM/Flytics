import type { FlightDebriefBundle } from '../../lib/apiTypes';
import { findColumn } from '../../lib/columnLookup';

export type CommsSubTab = 'main' | 'secondary' | 'sat';

const SUB_TABS: { id: CommsSubTab; label: string }[] = [
  { id: 'main', label: 'ראשי' },
  { id: 'secondary', label: 'משני' },
  { id: 'sat', label: 'לוויני' },
];

// Which raw columns feed each sub-tab's stats — literal names from the
// customer's schema, looked up tolerant of whitespace/case via findColumn.
const SUB_TAB_COLUMNS: Record<CommsSubTab, { disconnect3m: string; rawConn: string; lossInc: string }> = {
  main: { disconnect3m: 'main comm loss more than 3m', rawConn: 'main communication', lossInc: 'main comm loss inc' },
  secondary: { disconnect3m: 'secondary comm loss more than 3m', rawConn: 'secondary communication', lossInc: 'secondary comm loss inc' },
  sat: { disconnect3m: 'sat link loss more than 3m', rawConn: 'satelite communication', lossInc: 'sat link loss inc' },
};

type Props = {
  flight: FlightDebriefBundle;
  commsSubTab: CommsSubTab;
  onSelectCommsSubTab: (tab: CommsSubTab) => void;
};

function isTrueValue(v: string | number | null): boolean {
  if (v === null) return false;
  if (typeof v === 'number') return v === 1;
  const s = v.trim().toLowerCase();
  return s === 'true' || s === '1';
}

/** Counts contiguous runs ("chunks") of TRUE in a per-row boolean column —
 * e.g. data sampled every second, so a 4-minute disconnect is ~240 TRUE rows
 * in a row but should count as ONE event, not 240. */
function countTrueChunks(values: (string | number | null)[]): number {
  let count = 0;
  let prev = false;
  for (const v of values) {
    const cur = isTrueValue(v);
    if (cur && !prev) count++;
    prev = cur;
  }
  return count;
}

/** Percentage of rows where the connection was OK (value 0) out of all valid
 * rows — 100% means every row was connected, 0% means every row failed. */
function percentPositive(values: (string | number | null)[]): number | null {
  const valid = values.filter((v) => v !== null && v !== '');
  if (valid.length === 0) return null;
  const trueCount = valid.filter(isTrueValue).length;
  return 100 - (trueCount / valid.length) * 100;
}

function avgFinite(values: (number | string | null)[] | undefined): number | null {
  if (!values) return null;
  const finite = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (finite.length === 0) return null;
  return finite.reduce((a, b) => a + b, 0) / finite.length;
}

/** `X loss inc` columns are a running counter that increments once per
 * failure event - the total count by end of flight is just its max value. */
function maxFinite(values: (number | string | null)[] | undefined): number | null {
  if (!values) return null;
  const finite = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (finite.length === 0) return null;
  return Math.max(...finite);
}

/** Red (0%) -> green (100%) gradient, matching the map's own signal coloring
 * in spirit: a fully-connected flight reads unambiguously good, a fully-down
 * one unambiguously bad. */
function gradientColor(pct: number): string {
  const clamped = Math.max(0, Math.min(100, pct));
  const hue = (clamped / 100) * 120;
  return `hsl(${hue}, 85%, 50%)`;
}

export function CommsTab({ flight, commsSubTab, onSelectCommsSubTab }: Props) {
  const columnsByName = flight.raw.columnsByName;
  const cfg = SUB_TAB_COLUMNS[commsSubTab];

  const disconnectCol = findColumn(columnsByName, cfg.disconnect3m);
  const rawConnCol = findColumn(columnsByName, cfg.rawConn);
  const lossIncCol = findColumn(columnsByName, cfg.lossInc);

  const longDisconnectCount = disconnectCol ? countTrueChunks(disconnectCol.values) : null;
  const connectionQualityPct = rawConnCol ? percentPositive(rawConnCol.values) : null;
  const totalLossEvents = maxFinite(lossIncCol?.values);

  const avgStrength = commsSubTab === 'main'
    ? avgFinite(findColumn(columnsByName, 'main communication reception strength')?.values)
    : null;
  const avgSatsStrong = commsSubTab === 'sat'
    ? avgFinite(findColumn(columnsByName, 'num of sat in strong connection')?.values)
    : null;

  return (
    <div>
      <div className="comms-subtabs">
        {SUB_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`comms-subtab-btn ${commsSubTab === t.id ? 'active' : ''}`}
            onClick={() => onSelectCommsSubTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="comms-subtab-hint">מפת הטיסה צבועה כעת לפי עוצמת הקישור {SUB_TABS.find((t) => t.id === commsSubTab)?.label}</div>

      <div className="debrief-stat-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)', marginTop: '0.5rem' }}>
        <StatTile
          label="ניתוקים ממושכים (מעל 3 דקות)"
          value={longDisconnectCount !== null ? `${longDisconnectCount}` : '—'}
          warn={!!longDisconnectCount}
        />
        <div className="debrief-stat-tile">
          <span className="debrief-stat-label">איכות קישור</span>
          <div
            className="debrief-stat-value"
            style={connectionQualityPct !== null ? { color: gradientColor(connectionQualityPct) } : undefined}
          >
            {connectionQualityPct !== null ? `${connectionQualityPct.toFixed(1)}%` : '—'}
          </div>
          <div className="debrief-stat-hint" style={{ color: '#64748b' }}>אחוז השורות בהן הקישור תקין (ערך 0), מתוך כלל השורות בקובץ</div>
        </div>
      </div>

      {(totalLossEvents !== null || avgStrength !== null || avgSatsStrong !== null) && (
        <div className="debrief-stat-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
          {totalLossEvents !== null && <StatTile label="סה״כ אירועי ניתוק (כל משך)" value={`${totalLossEvents}`} />}
          {avgStrength !== null && <StatTile label="עוצמת קליטה ממוצעת" value={avgStrength.toFixed(1)} />}
          {avgSatsStrong !== null && <StatTile label="ממוצע לוויינים בקישור חזק" value={avgSatsStrong.toFixed(1)} />}
        </div>
      )}
    </div>
  );
}

function StatTile({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="debrief-stat-tile" style={warn ? { borderColor: '#e74c3c' } : undefined}>
      <span className="debrief-stat-label">{label}</span>
      <div className="debrief-stat-value" style={warn ? { color: '#e74c3c' } : undefined}>{value}</div>
    </div>
  );
}
