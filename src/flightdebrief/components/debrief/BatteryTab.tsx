import { StaticChart, downsamplePairs } from '../../../components/charts/base';
import { TIME_AXIS } from '../../lib/chartAxis';
import type { FlightDebriefBundle } from '../../lib/apiTypes';

type Props = {
  flight: FlightDebriefBundle;
};

export function BatteryTab({ flight }: Props) {
  const stats = flight.stats.battery;

  if (!stats) {
    return <div className="debrief-tab-placeholder">אין נתוני סוללה בקובץ זה — בקרוב</div>;
  }

  return (
    <div>
      <div className="debrief-stat-grid">
        <Tile label="מתח מינימלי" value={`${stats.minV.toFixed(1)} V`} />
        <Tile label="מתח סופי" value={`${stats.finalV.toFixed(1)} V`} />
        <Tile label="מתח התחלתי" value={`${stats.initialV.toFixed(1)} V`} />
      </div>
      <div className="debrief-stat-grid" style={{ marginTop: 8 }}>
        <Tile label="ירידה במתח" value={`${stats.dropPct.toFixed(0)}% / ${stats.dropV.toFixed(1)} V`} full />
      </div>

      <div className="debrief-inline-chart-title">מתח סוללה לאורך זמן</div>
      <StaticChart
        height={160}
        option={{
          xAxis: TIME_AXIS,
          yAxis: { type: 'value' },
          series: [{
            type: 'line', showSymbol: false, smooth: true,
            lineStyle: { color: '#3498db' },
            areaStyle: { color: 'rgba(52,152,219,.15)' },
            data: downsamplePairs(
              flight.raw.timeSec.map((t) => t * 1000),
              flight.raw.batteryVoltage,
            ),
          }],
        }}
      />
    </div>
  );
}

function Tile({ label, value, full }: { label: string; value: string; full?: boolean }) {
  return (
    <div className="debrief-stat-tile" style={full ? { gridColumn: '1 / -1' } : undefined}>
      <span className="debrief-stat-label">{label}</span>
      <div className="debrief-stat-value">{value}</div>
    </div>
  );
}
