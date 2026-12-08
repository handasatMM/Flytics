import { useMemo } from 'react';
import type { AircraftDataset } from '../../lib/types';
import { binnedAggregate, concatFinite, findPeak, pearson, summary } from '../../lib/analysis/stats';
import { useAnalysisStore } from '../../features/analysis/store';
import { MlInsightsBlock } from './MlInsightsBlock';
import { roleLabel } from '../../lib/analysis/fields';

type Props = { aircraftList: AircraftDataset[]; onOpenDisconnections?: () => void };

type Insight = { title: string; value: string; detail: string; tone: 'good' | 'warn' | 'bad' | 'neutral' };

/**
 * The Insights section at the top of the analysis panel. The model-based
 * ranking leads (MlInsightsBlock). Under it are plain-language rule-based
 * checks, kept intentionally simple so the reasoning is traceable; they
 * also cover for the model when the ML service is unavailable.
 */
export function InsightsCards({ aircraftList, onOpenDisconnections }: Props) {
  const signal = useAnalysisStore((s) => s.signal);

  const insights = useMemo<Insight[]>(() => {
    if (aircraftList.length === 0) return [];

    const out: Insight[] = [];
    const rollName = roleLabel('roll', 'roll');
    const RollName = roleLabel('roll', 'Roll');
    const roll = concatFinite(aircraftList.map((a) => a.raw.roll));
    const absRoll = new Float64Array(roll.length);
    for (let i = 0; i < roll.length; i++) absRoll[i] = Math.abs(roll[i]);
    const sig = concatFinite(aircraftList.map((a) => a.raw[signal as 'uavEsNo']));

    // (1) Optimal roll window
    const bins = binnedAggregate(roll, sig, { min: -45, max: 45, binCount: 45 });
    const { peak, leftEdge, rightEdge } = findPeak(bins);
    if (peak && leftEdge !== null && rightEdge !== null) {
      out.push({
        title: `Optimal ${rollName} window`,
        value: `${leftEdge.toFixed(1)}° → ${rightEdge.toFixed(1)}°`,
        detail: `Peak at ${peak.binCenter.toFixed(1)}° · mean ${peak.mean.toFixed(2)} dB · stays within 3 dB across ${(rightEdge - leftEdge).toFixed(0)}° span`,
        tone: 'good',
      });
    }

    // (2) Penalty from steep bank
    const lowRoll: number[] = [];
    const hiRoll: number[] = [];
    for (let i = 0; i < sig.length; i++) {
      const r = absRoll[i], v = sig[i];
      if (!Number.isFinite(r) || !Number.isFinite(v)) continue;
      if (r < 10) lowRoll.push(v);
      else if (r >= 25) hiRoll.push(v);
    }
    if (lowRoll.length > 50 && hiRoll.length > 50) {
      const mLow = summary(lowRoll).mean;
      const mHi = summary(hiRoll).mean;
      const delta = mHi - mLow;
      out.push({
        title: 'Bank-angle penalty',
        value: `${delta >= 0 ? '+' : ''}${delta.toFixed(2)} dB`,
        detail: `|${rollName}| ≥ 25° (${hiRoll.length.toLocaleString()} samples) vs |${rollName}| < 10° (${lowRoll.length.toLocaleString()}). Negative = steep banks cost signal.`,
        tone: delta < -1 ? 'bad' : delta < -0.25 ? 'warn' : 'good',
      });
    }

    // (3) |roll| ↔ signal correlation
    const r = pearson(absRoll, sig);
    if (Number.isFinite(r)) {
      out.push({
        title: `|${RollName}| ↔ signal correlation`,
        value: r.toFixed(3),
        detail: Math.abs(r) < 0.1
          ? `No linear relationship — ${rollName} is not a major driver.`
          : r < 0
            ? 'Negative: steeper bank → lower signal.'
            : `Positive: ${rollName} and signal trend together (check for pointing bias).`,
        tone: r < -0.3 ? 'bad' : r < -0.1 ? 'warn' : 'neutral',
      });
    }

    // (4) Time outside 3 dB band
    if (peak && leftEdge !== null && rightEdge !== null) {
      let inBand = 0, total = 0;
      for (let i = 0; i < roll.length; i++) {
        const rv = roll[i], sv = sig[i];
        if (!Number.isFinite(rv) || !Number.isFinite(sv)) continue;
        total++;
        if (rv >= leftEdge && rv < rightEdge) inBand++;
      }
      const pct = total > 0 ? (inBand / total) * 100 : NaN;
      out.push({
        title: `Time in optimal ${rollName} band`,
        value: `${pct.toFixed(1)}%`,
        detail: `${inBand.toLocaleString()} of ${total.toLocaleString()} samples were inside the 3 dB peak envelope.`,
        tone: pct > 70 ? 'good' : pct > 40 ? 'warn' : 'bad',
      });
    }

    // (5) Worst flight by mean signal
    if (aircraftList.length >= 2) {
      const perAircraft = aircraftList.map((a) => ({
        label: a.label,
        mean: summary(a.raw[signal as 'uavEsNo']).mean,
      })).filter((x) => Number.isFinite(x.mean));
      if (perAircraft.length >= 2) {
        perAircraft.sort((a, b) => a.mean - b.mean);
        const worst = perAircraft[0];
        const best = perAircraft[perAircraft.length - 1];
        out.push({
          title: 'Signal spread across flights',
          value: `${(best.mean - worst.mean).toFixed(2)} dB`,
          detail: `Best: ${best.label} (${best.mean.toFixed(2)}) · Worst: ${worst.label} (${worst.mean.toFixed(2)})`,
          tone: best.mean - worst.mean > 3 ? 'warn' : 'neutral',
        });
      }
    }

    return out;
  }, [aircraftList, signal]);

  return (
    <>
      <MlInsightsBlock onOpenDisconnections={onOpenDisconnections} />
      {insights.length > 0 && (
        <>
          <div className="insights-subhead">Rule-based checks</div>
          <div className="insights-grid">
            {insights.map((ins) => (
              <div key={ins.title} className={`insight-card tone-${ins.tone}`}>
                <div className="insight-title">{ins.title}</div>
                <div className="insight-value">{ins.value}</div>
                <div className="insight-detail">{ins.detail}</div>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
