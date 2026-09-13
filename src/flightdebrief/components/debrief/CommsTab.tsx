import type { CommsChannelStats, FlightDebriefBundle } from '../../lib/apiTypes';

export type CommsSubTab = 'main' | 'secondary' | 'sat';

const SUB_TABS: { id: CommsSubTab; label: string }[] = [
  { id: 'main', label: 'ראשי' },
  { id: 'secondary', label: 'משני' },
  { id: 'sat', label: 'לוויני' },
];

type Props = {
  flight: FlightDebriefBundle;
  commsSubTab: CommsSubTab;
  onSelectCommsSubTab: (tab: CommsSubTab) => void;
};

/** Red (0%) -> green (100%) gradient, matching the map's own signal coloring
 * in spirit: a fully-connected flight reads unambiguously good, a fully-down
 * one unambiguously bad. */
function gradientColor(pct: number): string {
  const clamped = Math.max(0, Math.min(100, pct));
  const hue = (clamped / 100) * 120;
  return `hsl(${hue}, 85%, 50%)`;
}

export function CommsTab({ flight, commsSubTab, onSelectCommsSubTab }: Props) {
  // These values now come straight from the backend's comms_stats.py — the
  // single source of truth also used by the PDF, instead of being
  // recomputed here (which used to disagree with the PDF and, for "איכות
  // הקשר", was outright wrong: a double-negation bug displayed an
  // 80%-healthy link as 20%).
  const channel: CommsChannelStats = flight.stats.comms[commsSubTab];
  const avgSatellites = commsSubTab === 'sat' ? flight.stats.comms.sat.avgSatellites : null;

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
          value={`${channel.sustainedDisconnectCount}`}
          warn={channel.sustainedDisconnectCount > 0}
        />
        <div className="debrief-stat-tile">
          <span className="debrief-stat-label">איכות הקשר</span>
          <div
            className="debrief-stat-value"
            style={channel.qualityPct !== null ? { color: gradientColor(channel.qualityPct) } : undefined}
          >
            {channel.qualityPct !== null ? `${channel.qualityPct.toFixed(1)}%` : '—'}
          </div>
          <div className="debrief-stat-hint" style={{ color: '#64748b' }}>אחוז הזמן בו הקישור היה תקין</div>
        </div>
      </div>

      <div className="debrief-stat-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
        <StatTile
          label="סה״כ אירועי ניתוק תקשורת"
          value={channel.totalDisconnectEvents !== null ? `${channel.totalDisconnectEvents}` : '—'}
        />
        <StatTile label="עוצמת תקשורת ממוצעת" value={channel.avgStrength.toFixed(1)} />
        {avgSatellites !== null && <StatTile label="מספר לווינים ממוצע" value={avgSatellites.toFixed(1)} />}
      </div>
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
