import { useMemo } from 'react';
import { computeFuelEngineStats, computeFuelConsumptionSeries } from '../../lib/fuelEngineStats';
import { StaticChart, downsamplePairs } from '../../../components/charts/base';
import type { FlightDebriefDataset } from '../../lib/types';

type Props = {
  flight: FlightDebriefDataset;
};

export function FuelEngineTab({ flight }: Props) {
  const stats = useMemo(() => computeFuelEngineStats(flight), [flight]);
  const consumption = useMemo(() => computeFuelConsumptionSeries(flight), [flight]);

  return (
    <div>
      <div className="debrief-stat-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
        <Tile label="כמות דלק בנחיתה" value={`${stats.fuelAtLandingL.toFixed(0)} L`} />
        <Tile label="כמות דלק בהמראה" value={`${stats.fuelAtTakeoffL.toFixed(0)} L`} />
      </div>

      <div className="debrief-inline-chart-title">חום מנוע לאורך זמן</div>
      <StaticChart
        height={140}
        option={{
          xAxis: { type: 'time' },
          yAxis: { type: 'value', name: '°C' },
          series: [{
            type: 'line', showSymbol: false, smooth: true,
            lineStyle: { color: '#e67e22' },
            areaStyle: { color: 'rgba(230,126,34,.15)' },
            data: downsamplePairs(
              Float64Array.from(flight.raw.timeSec, (t) => t * 1000),
              flight.raw.engineTempC,
            ),
          }],
        }}
      />

      <div className="debrief-inline-chart-title">צריכת דלק לאורך זמן</div>
      <StaticChart
        height={140}
        option={{
          xAxis: { type: 'time' },
          yAxis: { type: 'value', name: 'L/hr' },
          series: [{
            type: 'line', showSymbol: false, smooth: true,
            lineStyle: { color: '#e67e22' },
            areaStyle: { color: 'rgba(230,126,34,.15)' },
            data: consumption,
          }],
        }}
      />
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="debrief-stat-tile">
      <span className="debrief-stat-label">{label}</span>
      <div className="debrief-stat-value">{value}</div>
    </div>
  );
}
