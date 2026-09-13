import { useMemo } from 'react';
import type { GroundComDataset } from '../../lib/types';
import { binnedAggregate, concatFinite, findPeak, pearson, summary } from '../../../lib/analysis/stats';

type Props = { aircraftList: GroundComDataset[] };

type Insight = { title: string; value: string; detail: string; tone: 'good' | 'warn' | 'bad' | 'neutral' };

/**
 * Plain-language derived insights at the top of the analysis panel — forked
 * from the base app's InsightsCards.tsx, rebuilt around antenna-pointing
 * mismatch (derived.elevationDeltaDeg — how far apart the tower's measured
 * angle and the aircraft's commanded angle report themselves) instead of a
 * dB signal-quality metric, since this module has no such metric. Lower
 * mismatch is "good" throughout, the opposite sign convention from satcom's
 * higher-signal-is-good cards — call sites here account for that directly
 * rather than reusing satcom's tone logic unchanged.
 */
export function InsightsCards({ aircraftList }: Props) {
  const insights = useMemo<Insight[]>(() => {
    if (aircraftList.length === 0) return [];

    const out: Insight[] = [];
    const roll = concatFinite(aircraftList.map((a) => a.raw.roll));
    const absRoll = new Float64Array(roll.length);
    for (let i = 0; i < roll.length; i++) absRoll[i] = Math.abs(roll[i]);
    const mismatch = concatFinite(aircraftList.map((a) => a.derived.elevationDeltaDeg));

    // (0) Headline: overall pointing accuracy across the fleet.
    const overall = summary(mismatch);
    if (overall.n > 0) {
      out.push({
        title: 'Average antenna elevation mismatch',
        value: `${overall.mean.toFixed(2)}°`,
        detail: `Across ${overall.n.toLocaleString()} samples · median ${overall.p50.toFixed(2)}° · p95 ${overall.p95.toFixed(2)}°`,
        tone: overall.mean < 3 ? 'good' : overall.mean < 8 ? 'warn' : 'bad',
      });
    }

    // (1) Best-alignment roll window — bins roll against -mismatch, so
    // findPeak's own "find the maximum" logic locates the roll range where
    // mismatch is LOWEST (best), not highest.
    const negMismatch = new Float64Array(mismatch.length);
    for (let i = 0; i < mismatch.length; i++) negMismatch[i] = -mismatch[i];
    const bins = binnedAggregate(roll, negMismatch, { min: -45, max: 45, binCount: 45 });
    const { peak, leftEdge, rightEdge } = findPeak(bins);
    if (peak && leftEdge !== null && rightEdge !== null) {
      out.push({
        title: 'Best-aligned roll window',
        value: `${leftEdge.toFixed(1)}° → ${rightEdge.toFixed(1)}°`,
        detail: `Lowest mismatch (${(-peak.mean).toFixed(2)}°) centered at ${peak.binCenter.toFixed(1)}° roll, `
          + `holding within 3° of that minimum across a ${(rightEdge - leftEdge).toFixed(0)}° span`,
        tone: 'good',
      });
    }

    // (2) Penalty from steep bank — positive delta means mismatch gets WORSE
    // at high roll (bad), opposite sign convention from satcom's dB version.
    const lowRoll: number[] = [];
    const hiRoll: number[] = [];
    for (let i = 0; i < mismatch.length; i++) {
      const r = absRoll[i], v = mismatch[i];
      if (!Number.isFinite(r) || !Number.isFinite(v)) continue;
      if (r < 10) lowRoll.push(v);
      else if (r >= 25) hiRoll.push(v);
    }
    if (lowRoll.length > 50 && hiRoll.length > 50) {
      const mLow = summary(lowRoll).mean;
      const mHi = summary(hiRoll).mean;
      const delta = mHi - mLow;
      out.push({
        title: 'Bank-angle mismatch penalty',
        value: `${delta >= 0 ? '+' : ''}${delta.toFixed(2)}°`,
        detail: `|roll| ≥ 25° (${hiRoll.length.toLocaleString()} samples) vs |roll| < 10° (${lowRoll.length.toLocaleString()}). Positive = steep banks widen the pointing gap.`,
        tone: delta > 1 ? 'bad' : delta > 0.25 ? 'warn' : 'good',
      });
    }

    // (3) |roll| ↔ mismatch correlation.
    const r = pearson(absRoll, mismatch);
    if (Number.isFinite(r)) {
      out.push({
        title: '|Roll| ↔ mismatch correlation',
        value: r.toFixed(3),
        detail: Math.abs(r) < 0.1
          ? 'No linear relationship — roll is not a major driver of the pointing gap.'
          : r > 0
            ? 'Positive: steeper bank → wider pointing gap.'
            : 'Negative: steeper bank trends toward tighter alignment (unusual — worth a closer look).',
        tone: r > 0.3 ? 'bad' : r > 0.1 ? 'warn' : 'neutral',
      });
    }

    // (4) Time inside the best-aligned roll band.
    if (peak && leftEdge !== null && rightEdge !== null) {
      let inBand = 0, total = 0;
      for (let i = 0; i < roll.length; i++) {
        const rv = roll[i], mv = mismatch[i];
        if (!Number.isFinite(rv) || !Number.isFinite(mv)) continue;
        total++;
        if (rv >= leftEdge && rv < rightEdge) inBand++;
      }
      const pct = total > 0 ? (inBand / total) * 100 : NaN;
      out.push({
        title: 'Time in best-aligned roll band',
        value: `${pct.toFixed(1)}%`,
        detail: `${inBand.toLocaleString()} of ${total.toLocaleString()} samples were inside that low-mismatch roll range.`,
        tone: pct > 70 ? 'good' : pct > 40 ? 'warn' : 'bad',
      });
    }

    // (5) Worst flight by mean mismatch.
    if (aircraftList.length >= 2) {
      const perAircraft = aircraftList.map((a) => ({
        label: a.label,
        mean: summary(a.derived.elevationDeltaDeg).mean,
      })).filter((x) => Number.isFinite(x.mean));
      if (perAircraft.length >= 2) {
        perAircraft.sort((a, b) => a.mean - b.mean);
        const best = perAircraft[0];
        const worst = perAircraft[perAircraft.length - 1];
        out.push({
          title: 'Mismatch spread across flights',
          value: `${(worst.mean - best.mean).toFixed(2)}°`,
          detail: `Best: ${best.label} (${best.mean.toFixed(2)}°) · Worst: ${worst.label} (${worst.mean.toFixed(2)}°)`,
          tone: worst.mean - best.mean > 3 ? 'warn' : 'neutral',
        });
      }
    }

    return out;
  }, [aircraftList]);

  if (insights.length === 0) return null;

  return (
    <div className="insights-grid">
      {insights.map((ins) => (
        <div key={ins.title} className={`insight-card tone-${ins.tone}`}>
          <div className="insight-title">{ins.title}</div>
          <div className="insight-value">{ins.value}</div>
          <div className="insight-detail">{ins.detail}</div>
        </div>
      ))}
    </div>
  );
}
