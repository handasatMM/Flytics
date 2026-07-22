import type { FlightDebriefBundle } from '../../lib/apiTypes';
import type { ChartKind } from './chartKinds';

type Props = {
  flight: FlightDebriefBundle;
  activeChart: ChartKind;
  onToggleChart: (kind: ChartKind) => void;
};

function qualityClass(pct: number): string {
  if (pct >= 70) return 'quality-good';
  if (pct >= 40) return 'quality-mid';
  return 'quality-bad';
}

function linkDownClass(downPct: number): string {
  if (downPct === 0) return 'quality-good';
  if (downPct < 5) return 'quality-mid';
  return 'quality-bad';
}

export function CommsTab({ flight, activeChart, onToggleChart }: Props) {
  const stats = flight.stats.comms;

  return (
    <div>
      <div className="debrief-stat-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
        <StatTile
          label={`מספר ניתוקי תקשורת מעל ${10} שניות`}
          value={`${stats.sustainedDisconnectCount}`}
          sub={`זמן ניתוק ${formatDuration(stats.sustainedDisconnectTotalSec)}`}
        />
        <StatTile
          label="מספר ניתוקי תקשורת"
          value={`${stats.disconnectCount}`}
          sub={`זמן ניתוק ${formatDuration(stats.disconnectTotalSec)}`}
        />
        <StatTile label="מספר חסימות GPS" value={`${stats.gpsBlockedCount}`} warn={stats.gpsBlockedCount > 0} />
        <StatTile label="מספר לוויינים ממוצע" value={stats.avgSatellites.toFixed(0)} />
      </div>

      <div className="debrief-section-title">
        איכות ערוצי תקשורת <span className="debrief-section-hint">לחץ על הערוץ לפירוט נוסף</span>
      </div>
      <div className="debrief-channel-tiles">
        {(['channel1', 'channel2', 'channel3'] as const).map((ch, i) => {
          const pct = stats.channelAvgQuality[i];
          return (
            <div
              key={ch}
              className={`debrief-channel-tile ${qualityClass(pct)} ${activeChart === ch ? 'active' : ''}`}
              onClick={() => onToggleChart(activeChart === ch ? null : ch)}
              role="button"
            >
              <div className="debrief-channel-label">ערוץ {i + 1}</div>
              <div className="debrief-channel-value">{pct.toFixed(0)}%</div>
            </div>
          );
        })}
      </div>

      {stats.linkStats.length > 0 && (
        <>
          <div className="debrief-section-title">קישורים בוליאניים (תקין/כשל)</div>
          <div className="debrief-channel-tiles">
            {stats.linkStats.map((l) => (
              <div key={l.id} className={`debrief-channel-tile ${linkDownClass(l.downPct)}`}>
                <div className="debrief-channel-label">{l.label}</div>
                <div className="debrief-channel-value">{l.downPct.toFixed(1)}%</div>
                <div className="debrief-stat-hint" style={{ color: '#64748b' }}>{l.disconnectCount} ניתוקים</div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function StatTile({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) {
  return (
    <div className="debrief-stat-tile" style={warn ? { borderColor: '#e74c3c' } : undefined}>
      <span className="debrief-stat-label">{label}</span>
      <div className="debrief-stat-value" style={warn ? { color: '#e74c3c' } : undefined}>{value}</div>
      {sub && <div className="debrief-stat-hint" style={{ color: '#64748b' }}>{sub}</div>}
    </div>
  );
}

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.round(sec % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `00:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
