import { StaticChart, downsamplePairs } from '../../../components/charts/base';
import { TIME_AXIS } from '../../lib/chartAxis';
import type { FlightDebriefBundle } from '../../lib/apiTypes';

type Props = {
  flight: FlightDebriefBundle;
};

export function FuelEngineTab({ flight }: Props) {
  const stats = flight.stats.fuelEngine;
  const consumption = flight.stats.fuelConsumptionSeries;

  return (
    <div>
      <div className="debrief-stat-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
        <Tile label="כמות דלק בנחיתה" value={`${stats.fuelAtLandingL.toFixed(0)} L`} />
        <Tile label="כמות דלק בהמראה" value={`${stats.fuelAtTakeoffL.toFixed(0)} L`} />
        {stats.avgEngineLoad !== undefined && (
          <Tile label="עומס מנוע ממוצע" value={`${stats.avgEngineLoad.toFixed(0)}%`} />
        )}
        {stats.avgFuelTemp !== undefined && (
          <Tile label="טמפרטורת דלק ממוצעת" value={`${stats.avgFuelTemp.toFixed(1)}°C`} />
        )}
      </div>

      <div className="debrief-inline-chart-title">חום מנוע לאורך זמן</div>
      <StaticChart
        height={140}
        option={{
          xAxis: TIME_AXIS,
          yAxis: { type: 'value', name: '°C' },
          series: [{
            type: 'line', showSymbol: false, smooth: true,
            lineStyle: { color: '#e67e22' },
            areaStyle: { color: 'rgba(230,126,34,.15)' },
            data: downsamplePairs(
              flight.raw.timeSec.map((t) => t * 1000),
              flight.raw.engineTempC,
            ),
          }],
        }}
      />

      <div className="debrief-inline-chart-title">צריכת דלק לאורך זמן</div>
      <StaticChart
        height={140}
        option={{
          xAxis: TIME_AXIS,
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
