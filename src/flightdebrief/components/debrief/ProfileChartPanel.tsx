import { useEffect, useMemo, useState } from 'react';
import { StaticChart, downsamplePairs } from '../../../components/charts/base';
import { ColumnPickerMulti } from './personalDashboard/cards/ColumnPicker';
import {
  avgMarkLine, axisBoundsFor, chartGrid, lineSeries, meanOf, multiSeriesTooltip,
  relativeAxis, seriesColor, timeAxis, TIME_SCALE, toRelativePairs, valueAxis,
  AXIS_LABEL_COLOR,
} from '../../lib/chartTheme';
import type { FlightDebriefBundle, NumericSeries } from '../../lib/apiTypes';
import type { ChartMetric } from './chartKinds';
import { displayName, fetchColumnDisplayNames, type ColumnDisplayNames } from '../../lib/columnDisplayNames';
import { xAxisModeFor } from '../../lib/xAxisMode';
import { DEFAULT_PLATFORM, normalizePlatformId } from '../../lib/platformIds';

/**
 * A metric that has its own stat tile, plus the series behind it.
 *
 * Most series are value arrays aligned to `raw.timeSec`. The consumption rate
 * is different — the backend derives it over a sliding window and hands back
 * ready-made `[timeMs, value]` pairs, which can be shorter than timeSec — so
 * a spec carries either `values` or `pairs`, never both.
 */
type BuiltInSeries = {
  metric: ChartMetric;
  name: string;
  unit: string;
  values?: NumericSeries;
  pairs?: [number, number][];
};

type Props = {
  flight: FlightDebriefBundle;
  /** Which tile-backed metrics are toggled on. */
  metrics: Set<ChartMetric>;
  onToggleMetric: (metric: ChartMetric) => void;
  /** Extra raw columns the user added on top of the tile metrics. */
  extraColumns: string[];
  onChangeExtraColumns: (columns: string[]) => void;
  altitudeSourceId?: string;
  onSelectAltitudeSource: (id: string) => void;
  /** Closes the panel outright, by clearing everything it is plotting. */
  onClose: () => void;
};

/**
 * The pop-out graph opened from the Flight Info tiles.
 *
 * Beyond the tile metrics it can plot any numeric column from the source file,
 * so a question the fixed tiles don't answer ("what was oil temperature doing
 * at that moment?") doesn't require rebuilding the flight in the personal
 * dashboard. Every series shares one time axis but gets its own value axis —
 * they're in unrelated units, and a shared axis would flatten whichever has
 * the smaller range into a straight line.
 */
export function ProfileChartPanel({
  flight, metrics, onToggleMetric, extraColumns, onChangeExtraColumns,
  altitudeSourceId, onSelectAltitudeSource, onClose,
}: Props) {
  const [pickerOpen, setPickerOpen] = useState(false);
  // Not persisted: this is a way of looking at the chart for a moment, not a
  // property of the flight.
  const [relative, setRelative] = useState(false);
  const [names, setNames] = useState<ColumnDisplayNames>({});
  useEffect(() => {
    fetchColumnDisplayNames(normalizePlatformId(flight.meta.platformType) ?? DEFAULT_PLATFORM).then(setNames);
  }, [flight.meta.platformType]);

  const altitudeValues = flight.raw.altitudeSeries.find((s) => s.id === altitudeSourceId)?.values
    ?? flight.raw.altitude;

  // A translated column name (see "תרגום שמות עמודות") replaces a built-in
  // metric's fixed Hebrew name wherever the admin bothered to set one — the
  // whole point of the translation is that it's what the operator actually
  // calls that reading. Resolved via the SAME mapping this specific flight
  // was parsed with (flight.meta.mapping), not a fresh fetch of whatever the
  // platform's mapping happens to be right now, so a chart never disagrees
  // with the file it was actually built from. Only altitude/speed/battery
  // resolve to exactly one source column each; fuel level can come from
  // either of two roles depending on the file (see fuel_liters in
  // fuel_engine_stats.py) and fuel RATE isn't a column at all — it's a
  // derived series — so both keep their fixed names.
  const roleByColumn = flight.meta.mapping?.roleByColumn ?? {};
  const columnByRole: Record<string, string> = {};
  for (const [column, roleId] of Object.entries(roleByColumn)) columnByRole[roleId] = column;
  const titleFor = (roleId: string, fixedName: string): string => {
    const column = columnByRole[roleId];
    return column && names[column] ? names[column] : fixedName;
  };
  const altitudeRoleId = altitudeSourceId === 'gps' ? 'altitudeGps' : 'altitude';

  const builtIns: BuiltInSeries[] = [
    { metric: 'altitude', name: titleFor(altitudeRoleId, 'גובה'), unit: 'ft', values: altitudeValues },
    { metric: 'speed', name: titleFor('speedKmh', 'מהירות'), unit: 'קשר', values: flight.raw.speedKmh },
    { metric: 'battery', name: titleFor('batteryVoltage', 'מתח'), unit: 'V', values: flight.raw.batteryVoltage },
    { metric: 'fuel', name: 'מפלס דלק', unit: 'L', values: flight.raw.fuelLiters },
    {
      metric: 'fuelRate',
      name: 'קצב צריכת דלק',
      unit: 'L/h',
      pairs: flight.stats.fuelConsumptionSeries,
    },
  ];

  const active = builtIns.filter((s) => metrics.has(s.metric));

  // Only numeric columns can be plotted; the picker filters to those, and this
  // guard keeps a stale saved selection from producing an empty series.
  const plottableExtras = extraColumns.filter(
    (col) => flight.raw.columnsByName[col]?.kind === 'numeric',
  );

  const xMode = xAxisModeFor(flight);

  const option = useMemo(() => {
    // The annotation is needed because `timeSec` is now a union of array kinds
    // (see NumericSeries) and `Float64Array.from` cannot infer the element type
    // across it.
    const times = Float64Array.from(flight.raw.timeSec as ArrayLike<number>, (t: number) => t * TIME_SCALE);

    // Normalized to [timeMs, value] pairs here so everything downstream —
    // axes, tooltip, average line — treats every series identically regardless
    // of which form it arrived in.
    const specs: { name: string; unit?: string; data: [number, number][]; values?: NumericSeries }[] = [
      ...active.map((s) => ({
        name: s.name,
        unit: s.unit,
        data: s.pairs ?? downsamplePairs(times, s.values ?? []),
        values: s.values,
      })),
      ...plottableExtras.map((col) => {
        const values = flight.raw.columnsByName[col].values as number[];
        return { name: displayName(names, col), unit: undefined, data: downsamplePairs(times, values), values };
      }),
    ];

    const unitByName: Record<string, string | undefined> = {};
    for (const s of specs) unitByName[s.name] = s.unit;

    // Relative mode collapses the stack of per-series axes into one. That is
    // the real gain, not just a rescale: with its own axis per series, two
    // traces can be made to cross anywhere at all by the independent scaling,
    // so where they meet means nothing. On a shared 0..100 axis the comparison
    // is between shapes, and the tooltip still reports the real numbers.
    const yAxis = relative ? [relativeAxis()] : specs.map((s, i) => valueAxis({
      name: s.unit,
      nameTextStyle: { color: AXIS_LABEL_COLOR, fontSize: 9 },
      position: i % 2 === 0 ? 'left' : 'right',
      offset: Math.floor(i / 2) * 46,
      // Voltage and most engine readings never approach zero; a zero-based
      // axis would compress the whole trace into a flat line at the top.
      scale: true,
      // ...except where that zoom would magnify float noise on a series that
      // barely moves — then take explicit padded bounds instead.
      ...axisBoundsFor(s.values ?? s.data.map(([, y]) => y)),
    }));

    const series = specs.map((s, i) => ({
      ...lineSeries({
        name: s.name,
        color: seriesColor(i),
        data: (relative ? toRelativePairs(s.data) : s.data) as [number, number][],
        yAxisIndex: relative ? 0 : i,
      }),
      // Only meaningful with one series on screen — with several, a stack of
      // dashed lines is noise rather than a reference. Averaged over the
      // plotted points when the raw values aren't separately available.
      // Suppressed in relative mode, where it would be drawn at a real value
      // against an axis that no longer carries real values.
      ...(specs.length === 1 && !relative
        ? { markLine: avgMarkLine(meanOf(s.values ?? s.data.map(([, y]) => y))) }
        : {}),
    }));

    const legendRows = specs.length > 1 ? 1 : 0;
    return {
      grid: chartGrid(legendRows),
      xAxis: timeAxis(xMode),
      yAxis: yAxis.length ? yAxis : [valueAxis()],
      tooltip: multiSeriesTooltip(unitByName, xMode),
      ...(legendRows
        ? { legend: { data: specs.map((s) => s.name), bottom: 2, textStyle: { color: AXIS_LABEL_COLOR, fontSize: 10 } } }
        : {}),
      series,
    };
  }, [flight, active, plottableExtras, names, relative, xMode]);

  const title = [...active.map((s) => s.name), ...plottableExtras.map((c) => displayName(names, c))].join(' · ') || 'גרף';
  const totalSeries = active.length + plottableExtras.length;

  return (
    <div className="debrief-chart-popout">
      <div className="debrief-chart-popout-head">
        <span className="debrief-chart-popout-title">{title}</span>
        <button
          type="button"
          className={`debrief-chart-add-btn ${pickerOpen ? 'active' : ''}`}
          onClick={() => setPickerOpen((v) => !v)}
        >
          {pickerOpen ? 'סגור' : '+ הוסף עמודה'}
        </button>
        <button
          type="button"
          className={`debrief-chart-rel-btn ${relative ? 'active' : ''}`}
          onClick={() => setRelative((v) => !v)}
          aria-pressed={relative}
          title={relative
            ? 'הצג ערכים אמיתיים'
            : 'הצג יחסית — כל סדרה מתוחה לטווח שלה, כדי שסדרות בסדרי גודל שונים ייראו יחד'}
        >
          יחסי
        </button>
        <button
          type="button"
          className="debrief-chart-close-btn"
          onClick={onClose}
          title="סגור את הגרף"
          aria-label="סגור את הגרף"
        >
          ×
        </button>
      </div>

      {pickerOpen && (
        <div className="debrief-chart-picker">
          <ColumnPickerMulti
            columnsByName={flight.raw.columnsByName}
            displayNames={names}
            values={extraColumns}
            onChange={onChangeExtraColumns}
            kindFilter="numeric"
          />
        </div>
      )}

      {/* One chip per plotted series, so anything on the chart can be removed
          from the chart — including the tile-driven metrics, which otherwise
          could only be turned off by finding their tile again. */}
      {totalSeries > 0 && (
        <div className="debrief-chart-chips">
          {active.map((s, i) => (
            <button
              key={s.metric}
              type="button"
              className="debrief-chart-chip"
              onClick={() => onToggleMetric(s.metric)}
              title="הסר מהגרף"
            >
              <span className="debrief-chart-chip-dot" style={{ background: seriesColor(i) }} />
              {s.name} ×
            </button>
          ))}
          {plottableExtras.map((col, i) => (
            <button
              key={col}
              type="button"
              className="debrief-chart-chip"
              onClick={() => onChangeExtraColumns(extraColumns.filter((c) => c !== col))}
              title="הסר מהגרף"
            >
              <span
                className="debrief-chart-chip-dot"
                style={{ background: seriesColor(active.length + i) }}
              />
              {displayName(names, col)} ×
            </button>
          ))}
        </div>
      )}

      {metrics.has('altitude') && flight.raw.altitudeSeries.length > 1 && (
        <div className="debrief-channel-tiles" style={{ marginBottom: 6 }}>
          {flight.raw.altitudeSeries.map((s) => (
            <div
              key={s.id}
              className={`debrief-channel-tile ${altitudeSourceId === s.id ? 'active' : ''}`}
              onClick={() => onSelectAltitudeSource(s.id)}
              role="button"
            >
              <div className="debrief-channel-label">{s.label}</div>
            </div>
          ))}
        </div>
      )}

      <StaticChart height={320} option={option} notMerge />
    </div>
  );
}
