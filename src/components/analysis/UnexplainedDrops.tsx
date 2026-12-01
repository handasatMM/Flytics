import { useMemo } from 'react';
import type { MlInsightsState } from '../../lib/ml/insights';
import type { MlDropEvent } from '../../lib/ml/store';
import { computeDisconnectionEvents, type DisconnectComparison } from '../../lib/analysis/disconnections';
import { formatTimestamp } from '../../lib/geo/time';

/**
 * The model's unexplained drops, shared by satcom and supernova. These are
 * stretches where the signal fell well short of what the model expected,
 * using out-of-fold predictions from models that never saw those rows
 * (backend/ml, `events`). They complement the rule-based disconnections: a
 * threshold rule counts every crossing, including the ones a steep turn fully
 * explains.
 */

type SignalInfo = { label: string; unit: string; higherIsBetter: boolean };

function fmt(v: number, unit: string): string {
  return `${v.toFixed(Math.abs(v) >= 100 ? 0 : 1)}${unit ? ' ' + unit : ''}`;
}

function duration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '—';
  if (sec < 90) return `${Math.round(sec)} s`;
  if (sec < 5400) return `${(sec / 60).toFixed(1)} min`;
  return `${(sec / 3600).toFixed(1)} h`;
}

/** One line for the Insights section, under the model's ranking. */
export function UnexplainedDropsSummary({
  state, events, signal, onOpen,
}: { state: MlInsightsState; events: MlDropEvent[]; signal: SignalInfo; onOpen?: () => void }) {
  if (state.status !== 'ready' || state.result.events === undefined) return null;
  if (events.length === 0) {
    return (
      <p className="ml-drops-summary ml-drops-none">
        No unexplained drops: every dip in {signal.label} is accounted for by the inputs above.
      </p>
    );
  }
  const flights = new Set(events.map((e) => e.aircraftId)).size;
  return (
    <p className="ml-drops-summary">
      <span className="ml-drops-dot" aria-hidden="true" />
      <span>
        <b>{events.length} unexplained drop{events.length > 1 ? 's' : ''}</b>
        {flights > 1 ? ` across ${flights} flights` : ''}: stretches where {signal.label} was
        {signal.higherIsBetter ? ' well below ' : ' well above '}what the model expected.
      </span>
      {onOpen && (
        <button type="button" className="ml-drops-link" onClick={onOpen}>View in Disconnections</button>
      )}
    </p>
  );
}

export type RuleSpan = { aircraftId: string; startSec: number; endSec: number };

/** Rule-based disconnection spans (same rule as the map's red dots), for the cross-check. */
export function ruleSpansFor<T extends { id: string; raw: { lat: Float64Array; lon: Float64Array; timeSec: Float64Array } }>(
  aircraftList: T[],
  valueGetter: (a: T) => Float32Array | Float64Array,
  comparison: DisconnectComparison,
  threshold: number,
): RuleSpan[] {
  const out: RuleSpan[] = [];
  for (const a of aircraftList) {
    for (const ev of computeDisconnectionEvents(valueGetter(a), a.raw.lat, a.raw.lon, a.raw.timeSec, comparison, threshold)) {
      out.push({ aircraftId: a.id, startSec: ev.timeSec, endSec: ev.endTimeSec });
    }
  }
  return out;
}

type SectionProps = {
  state: MlInsightsState;
  events: MlDropEvent[];
  signal: SignalInfo;
  /** Plain-language list of the model's inputs, e.g. "attitude, satellite geometry, altitude and antenna pointing". */
  inputsText: string;
  /** Rule-based disconnections of the same signal; omit when the rule watches a different field. */
  ruleSpans?: RuleSpan[];
  onShowOnMap?: (ev: MlDropEvent) => void;
};

/** The Disconnections tab's section on unexplained drops. */
export const UNEXPLAINED_DROPS_SECTION_ID = 'ml-unexplained-drops';

export function UnexplainedDropsSection({ state, events, signal, inputsText, ruleSpans, onShowOnMap }: SectionProps) {
  const overlap = useMemo(() => {
    if (!ruleSpans) return null;
    const hit = ruleSpans.filter((r) => events.some((e) => e.aircraftId === r.aircraftId && e.startSec <= r.endSec && e.endSec >= r.startSec)).length;
    return { total: ruleSpans.length, hit };
  }, [ruleSpans, events]);

  const totals = useMemo(() => {
    const shortfalls = events.map((e) => e.shortfall).sort((a, b) => a - b);
    return {
      duration: events.reduce((s, e) => s + Math.max(0, e.endSec - e.startSec), 0),
      median: shortfalls.length ? shortfalls[Math.floor(shortfalls.length / 2)] : NaN,
      flights: new Set(events.map((e) => e.aircraftId)).size,
    };
  }, [events]);

  const direction = signal.higherIsBetter ? 'below' : 'above';

  return (
    <div className="analysis-section ml-drops-section" id={UNEXPLAINED_DROPS_SECTION_ID}>
      <div className="analysis-section-header">Unexplained drops (model)</div>
      <div className="analysis-section-body">
        <p className="analysis-note">
          Stretches where {signal.label} was well {direction} what the model expected from {inputsText}.
          Each row's expectation comes from a model that never saw it (another flight, or another part of
          the recording). A stretch counts when it stands out from that flight's own noise and is a material
          share of its normal range. These are the drops flight dynamics don't explain: look for obstruction,
          interference, equipment or the ground side.
        </p>

        {state.status === 'loading' && <p className="analysis-note">The model is running…</p>}
        {state.status === 'error' && (
          <p className="analysis-note">Unavailable: the ML service didn't answer ({state.message}).</p>
        )}
        {state.status === 'ready' && state.result.events === undefined && (
          <p className="analysis-note">This ML service version doesn't report unexplained drops.</p>
        )}

        {state.status === 'ready' && state.result.events !== undefined && (
          <>
            <div className="disconnect-tiles">
              <div className="disconnect-tile"><div className="disconnect-tile-label">Unexplained drops</div><div className="disconnect-tile-value">{events.length}</div></div>
              <div className="disconnect-tile"><div className="disconnect-tile-label">Total duration</div><div className="disconnect-tile-value">{duration(totals.duration)}</div></div>
              <div className="disconnect-tile"><div className="disconnect-tile-label">Median shortfall</div><div className="disconnect-tile-value">{Number.isFinite(totals.median) ? fmt(totals.median, signal.unit) : '—'}</div></div>
              <div className="disconnect-tile"><div className="disconnect-tile-label">Flights affected</div><div className="disconnect-tile-value">{totals.flights}</div></div>
            </div>

            {overlap && overlap.total > 0 && (
              <p className="analysis-note">
                Of the {overlap.total} rule-based disconnection{overlap.total > 1 ? 's' : ''} above, {overlap.hit} overlap
                an unexplained drop. The other {overlap.total - overlap.hit} were within what the model expected from
                its inputs, or too small or brief to stand out from the flight's normal variation.
              </p>
            )}

            {events.length === 0 ? (
              <p className="analysis-note">No unexplained drops: every dip is accounted for by the model's inputs.</p>
            ) : (
              <div className="fleet-table-wrap">
                <table className="fleet-table ml-drops-table">
                  <thead>
                    <tr>
                      <th>Aircraft</th><th>Start</th><th>Duration</th><th>Expected</th><th>Actual</th>
                      <th>{signal.higherIsBetter ? 'Short by' : 'Over by'}</th>{onShowOnMap && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {events.map((e) => (
                      <tr key={e.id}>
                        <td className="fleet-id">{e.aircraftLabel}</td>
                        <td>{formatTimestamp(e.startSec)}</td>
                        <td>{duration(e.endSec - e.startSec)}</td>
                        <td>{fmt(e.expected, signal.unit)}</td>
                        <td>{fmt(e.actual, signal.unit)}</td>
                        <td className="ml-drops-short">{fmt(e.shortfall, signal.unit)}</td>
                        {onShowOnMap && (
                          <td><button type="button" className="ml-drops-link" onClick={() => onShowOnMap(e)}>Show on map</button></td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
